This section is for engineers who can already write a Structured Streaming query and now have to keep one alive for months. It assumes [Structured Streaming basics](#ssbasics) (micro-batches, triggers, checkpoints), [Stateful streaming](#stateful) and [The state store](#statestore) (why state grows and how it is stored) and [Fault tolerance and delivery guarantees](#ft) (offset log, commit log, replay). A streaming query that works on day one is the easy half. The hard half is noticing, long before users do, that it is slowly losing, and knowing which lever to pull when it does.

**What you will be able to do afterwards**

- Read a `StreamingQueryProgress` report field by field and say whether the query is healthy, falling behind, or leaking state, and which phase of the batch is responsible.
- Wire a `StreamingQueryListener` and the built-in metrics into alerts that fire on trends, not on single noisy batches.
- Choose rate limits, trigger settings, shuffle partitions, state store provider and scheduler pools for a new query, and say which of those choices can never be changed after the first run.
- Design the failure path: restart policy, dead-letter output for poison records, handling of source schema changes and lost Kafka offsets, and a recovery plan for a damaged checkpoint.
- Upgrade Spark or change a query without destroying its checkpoint, and know which changes the checkpoint tolerates.

**The mental model.** A streaming query is a control loop with a queue in front of it. Data arrives at some *input rate*; each micro-batch drains what has accumulated at some *processing rate*. As long as the processing rate stays above the input rate, the queue stays short and latency is about one batch. When it drops below, the queue grows without bound and nothing in Spark will tell you unless you look. Everything in this section is either a way to **see the queue** (progress reports, the UI, listeners, source lag), a way to **change the drain rate or the batch size** (rate limits, partitions, state store, parallelism), or a way to **survive when the loop breaks** (restarts, dead letters, checkpoints, upgrades).

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Seeing what the query is doing

A stream degrades slowly: batches get a little longer, state grows, lag creeps up, and one weekend the query is hours behind or dies with an out-of-memory error. Unlike a batch job, there is no final exit code to inspect. The two topics below cover the instruments Spark gives you: the per-batch progress report (and the Structured Streaming tab built from it), and the listener hook that pushes the same data to your own monitoring. The second topic also turns the numbers into a repeatable diagnosis for the most common complaint, "the stream is falling behind".

### Reading a progress report

::: plain
Think of the dashboard of a delivery van that makes the same round every few seconds. After each round it prints a slip: how many parcels were waiting, how many it delivered, how long each leg took. One slip means little. A stack of slips shows whether the van is keeping up. Spark prints exactly such a slip after every micro-batch, and keeps the last hundred.
:::

After every micro-batch, `MicroBatchExecution` hands its timing and counters to a `ProgressReporter`, which builds a `StreamingQueryProgress`. `query.lastProgress` returns the newest one as a dictionary (or `None` before the first batch), and `query.recentProgress` returns up to the last `spark.sql.streaming.numRecentProgressUpdates` reports (default `100`). The same reports feed the log line "Streaming query made progress", the Structured Streaming tab of the Spark UI and any registered listener, so there is only one source of truth.

[[fig:uiStream]]

The top-level fields answer the first question, "am I keeping up?":

| Field | Meaning | How to read it |
| --- | --- | --- |
| `numInputRows` | Rows read from all sources in this batch | Size of the batch |
| `inputRowsPerSecond` | Rows arriving per second, measured since the previous trigger started | The *arrival* rate |
| `processedRowsPerSecond` | `numInputRows` divided by the time the batch took | The *drain* rate |
| `batchDuration` | Milliseconds from trigger start to batch end | Compare with the trigger interval |
| `batchId` | Monotonic batch number | A gap or reset means a restart from a new checkpoint |

The health rule is one comparison: **`processedRowsPerSecond` must stay at or above `inputRowsPerSecond` over time**. A single batch below is noise (a slow task, a cold cache). Many consecutive batches below mean the backlog grows every batch. The processing rate describes *busy* time only; the useful second alarm is `batchDuration` approaching the trigger interval, which means no idle time is left.

```python
q = (spark.readStream.format("rate").option("rowsPerSecond", 200).load()
     .withWatermark("timestamp", "10 seconds")
     .groupBy(F.window("timestamp", "5 seconds")).count()
     .writeStream.format("memory").queryName("m").outputMode("update").start())
p = [x for x in q.recentProgress if x["numInputRows"]][-1]   # last batch that had data
print(p["numInputRows"], round(p["processedRowsPerSecond"]))  # 200 697
print(p["durationMs"])
# {'addBatch': 124, 'commitOffsets': 58, 'getBatch': 0, 'latestOffset': 0,
#  'queryPlanning': 9, 'triggerExecution': 287, 'walCommit': 96}
```

The `durationMs` map says *where the time went*, and it is the fastest way to localise a problem. The phases run in order inside one trigger:

| Key | What happens | Slow means |
| --- | --- | --- |
| `latestOffset` | Ask each source for its newest offset (and apply rate limits) | Source metadata calls are slow: Kafka admin latency, a huge file listing |
| `walCommit` | Write the planned offset range to the offset log in the checkpoint | Checkpoint store latency (an object store with slow small writes) |
| `queryPlanning` | Build the physical plan for this batch | Rarely large; seconds suggest a very wide plan or many columns |
| `getBatch` | Build the source's DataFrame for the offset range | Small normally; large for file sources with huge listings |
| `addBatch` | Run the job: read, process, write to the sink | The real work: tasks, shuffles, state, the sink |
| `commitOffsets` | Write the commit log entry | Same checkpoint latency as `walCommit` |
| `triggerExecution` | Total of the above | Equals `batchDuration` |

On a local run all of these are tens of milliseconds and `addBatch` dominates, which is the healthy shape. If `walCommit` plus `commitOffsets` take a third of the batch, no amount of executor tuning will help: the checkpoint location is slow (see the asynchronous progress tracking discussion in [The state store](#statestore)).

[[fig:ssops_progress]]

The state part answers the second question, "is state under control?". `stateOperators` holds one entry per stateful operator, and the fields to watch are `numRowsTotal` (all keys held), `numRowsUpdated`, `numRowsRemoved`, `memoryUsedBytes`, `numRowsDroppedByWatermark` (rows discarded as too late) and, on the RocksDB provider, extra values under `customMetrics`. With a correct watermark, `numRowsTotal` plateaus: new keys arrive, old ones are evicted. A line that only ever rises is a leak, usually a missing watermark, a watermark that cannot advance (one idle partition holds it back), or an unbounded key such as a session id with no timeout. A growing `numRowsDroppedByWatermark` means late data is being lost silently.

The third question, "how far behind is the source?", is answered per source in `sources[i]`: `startOffset`, `endOffset` and `latestOffset` show the batch's range against the newest data, and `numInputRows` and the two rates are repeated per source. For the Kafka source, `sources[i].metrics` additionally carries `minOffsetsBehindLatest`, `maxOffsetsBehindLatest` and `avgOffsetsBehindLatest`, which are the streaming equivalent of consumer lag: how many offsets the end of this batch is behind the newest record, summarised across partitions. The maximum is the number to alert on, because one stuck partition hides inside an average.

> **Pitfall:** `lastProgress` is `None` until the first batch finishes, and with `noDataMicroBatches` enabled (the default, needed so watermarks and state timeouts advance) many reports describe batches with zero rows. Filter on `numInputRows > 0` when you want throughput, and remember that idle reports still carry valid state and watermark values.

::: deeper
**Where the numbers come from.** `ProgressReporter` brackets each phase with a timer; row counts come from the `numOutputRows` metrics of the source scan nodes of the executed plan, so a source read twice in one plan (a self-join of one stream) can report more input rows than it delivered. The rates divide by wall-clock windows, so the first batch after a start reports odd rates.

**Idle queries.** When a source has no data, the engine still emits a progress event every `spark.sql.streaming.noDataProgressEventInterval` (default `10000ms`); listeners receive it as `onQueryIdle`. With `spark.sql.streaming.noDataMicroBatches.enabled` (default `true`) a stateful query runs an *empty* batch after each data batch so the watermark can move and state can be evicted, which is why a healthy windowed query shows alternating batches with and without rows.

**Metrics outside Spark.** `spark.sql.streaming.metricsEnabled` (default `false`) registers Dropwizard gauges per active query that any Spark metrics sink can export. See [Metrics, logs and monitoring](#metrics).

> **Interview:** "How do you know a streaming query is healthy?" A senior answer: "I watch three things from the progress reports, not CPU. First, processed rate against input rate and batch duration against the trigger interval, over many batches, to see whether the queue is draining. Second, state: `numRowsTotal` and `memoryUsedBytes` should plateau with a watermark, and `numRowsDroppedByWatermark` tells me about lost late data. Third, source lag: for Kafka the `maxOffsetsBehindLatest` metric, because it catches one stuck partition that the average hides. I alert on trends over several batches and on query termination, and I use `durationMs` to decide whether the problem is processing, the sink or the checkpoint store."
:::

::: check
?? A query shows `inputRowsPerSecond` 5,000 and `processedRowsPerSecond` 4,100 for the last 40 batches. What is happening and what is the first thing to check?
The backlog is growing by roughly 900 rows per second. Check `durationMs` to see which phase grew (usually `addBatch`), then the SQL tab for skew, a slow join or a slow sink.

?? `walCommit` and `commitOffsets` together take 40 percent of every batch. Will adding executors help?
No. Those are small writes to the checkpoint location, so latency of the checkpoint store is the bottleneck; use a faster store or fewer, larger batches.

?? Why can `lastProgress` show `numInputRows` of zero while the query is perfectly healthy?
Empty batches run so that watermarks advance and state is evicted (and idle events are emitted periodically), so many reports legitimately carry no input rows.
:::

::: resources
- Docs: [Monitoring streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · official guide to `lastProgress`, `recentProgress`, the UI and listeners
- Docs: [Spark web UI: Structured Streaming tab](https://spark.apache.org/docs/latest/web-ui.html#structured-streaming-tab) · what each chart on the tab means
- Book: [The Internals of Spark Structured Streaming: ProgressReporter](https://books.japila.pl/spark-structured-streaming-internals/ProgressReporter/) · how the phases are timed and reported
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source options; the `minOffsetsBehindLatest`, `maxOffsetsBehindLatest` and `avgOffsetsBehindLatest` metrics are defined in the Kafka source code (`KafkaMicroBatchStream`), not on this page
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the design, including monitoring and operations
:::

### Listeners, alerts and diagnosing a lagging stream

::: plain
Reading slips by hand does not scale: you want the van to radio the depot when it is late. A listener is that radio: Spark calls your code when a query starts, finishes a batch, goes idle or dies. The diagnosis list is the depot's checklist for when the radio says "late".
:::

`StreamingQueryListener` is registered on the session: `spark.streams.addListener(listener)`. It has four callbacks, delivered asynchronously through a listener bus on a separate thread so a slow listener cannot stall batches (it can, however, drop events if its queue overflows).

| Callback | Event carries | Typical use |
| --- | --- | --- |
| `onQueryStarted` | `id`, `runId`, `name`, timestamp | Register the query in an inventory, reset counters |
| `onQueryProgress` | The `StreamingQueryProgress` | Emit rates, durations, state and lag metrics |
| `onQueryIdle` | `id`, `runId`, timestamp | Heartbeat: the query is alive but has nothing to do |
| `onQueryTerminated` | `id`, `runId`, optional exception text | Page on failure, trigger a restart |

```python
class Alert(StreamingQueryListener):
    def onQueryStarted(self, e): pass
    def onQueryProgress(self, e):
        p = e.progress
        print(p.batchId, p.numInputRows, round(p.processedRowsPerSecond), p.batchDuration)
    def onQueryIdle(self, e): pass
    def onQueryTerminated(self, e):
        if e.exception: print("FAILED", e.exception[:60])
spark.streams.addListener(Alert())
```

The listener sees every query of the session, so key your metrics by `name` (always call `.queryName(...)`, otherwise the name is empty and dashboards cannot tell queries apart) and `runId`, which changes on every restart while `id` stays tied to the checkpoint. The `onQueryTerminated` event carries the exception *message* only when the query failed; a normal `stop()` delivers no exception. Treat it as one signal among several: if the whole driver dies, no event is delivered, so you also need an external check (the orchestrator noticing the application exited, or an alert on "no progress events for N minutes").

**What to alert on.** Good alerts are about trends, with a window long enough to ignore one slow batch:

| Alert | Condition | Why |
| --- | --- | --- |
| Query down | `onQueryTerminated` with exception, or no progress or idle event for 3x the trigger interval | Failure or a hung driver |
| Falling behind | `processedRowsPerSecond < inputRowsPerSecond` for N consecutive batches | Queue growing |
| No idle time | `batchDuration` above 80 to 90 percent of the trigger interval | Next stall becomes lag |
| Lag | `maxOffsetsBehindLatest` rising for N batches | Source backlog, one slow partition |
| State leak | `numRowsTotal` or `memoryUsedBytes` rising with no plateau | Missing watermark or timeout |
| Data loss | `numRowsDroppedByWatermark` rate above a threshold | Watermark too tight for real lateness |

**Diagnosing "falling behind".** Work down the list; each step uses a number you already collect.

1. **Is the input simply higher?** A spike or backfill is not a defect; rate limits (next topic) keep batches bounded while it drains.
2. **Which phase grew?** Compare `durationMs` with a normal day: `addBatch` is real work, `walCommit` or `commitOffsets` is the checkpoint store.
3. **Is it one stage inside `addBatch`?** Open the SQL tab for that batch: skew (see [Data skew](#skew)), a slow join, a Python UDF, a bad partition count.
4. **Is state growing?** Rising `numRowsTotal` and `commitTimeMs` mean each batch pays more; fix the watermark first, then consider RocksDB.
5. **Is the sink slow?** Fast stages but a long `addBatch` tail: row-by-row database inserts, a full-scan `MERGE`, or small files (see [Small files](#smallfiles)).
6. **Is the source parallelism enough?** A Kafka topic with 6 partitions cannot use 60 cores; check `maxOffsetsBehindLatest` per partition.

> **Pitfall:** Alerting on a daily average of `processedRowsPerSecond`: empty batches and good hours hide real degradation. Use per-batch values over a sliding window and exclude `numInputRows == 0`.

::: deeper
**Delivery semantics.** Events are queued and delivered in order to each listener on its own thread. A listener that blocks (a slow HTTP call) lets the queue fill, after which events are dropped with a warning in the driver log, so keep callbacks cheap. A Python listener runs in the driver's Python process behind a Py4J callback server and stops working if that process dies; for the highest-value alerts also use the Dropwizard metrics. `Dataset.observe(name, *aggs)` adds your own data-quality aggregates to `progress.observedMetrics` at no extra pass over the data.

**Event-time lag is not offset lag.** `maxOffsetsBehindLatest` counts unread records; the watermark delay (`now - eventTime.watermark`) says how old finalised data is. A quiet source with an idle partition can show zero offset lag and a large watermark delay. Alert on both.

> **Interview:** "A Kafka-to-Delta stream used to finish batches in 20 seconds and now takes 3 minutes. Walk me through it." A strong answer: "I compare `durationMs` with last week to localise the phase. If `addBatch` grew, I open the SQL tab for a slow batch and check task skew, spill and the sink stage. If the sink dominates I look for a `MERGE` scanning the whole table or small-file growth. If `walCommit` grew, the checkpoint store is slow. I check `numRowsTotal` for state growth and `maxOffsetsBehindLatest` per partition for a stuck partition. Only then do I touch resources, and I add a rate limit so a catch-up cannot produce one giant batch."
:::

::: check
?? Why should every production streaming query call `.queryName(...)`?
The name identifies the query in the UI, progress events, listener callbacks and Dropwizard metrics; without it, dashboards and alerts cannot tell queries apart (only the opaque `id` and `runId` differ).

?? The driver process is killed by the OOM killer. Will `onQueryTerminated` fire?
No. The listener lives in the dead process, so you need an external signal: the scheduler noticing the exit, or an alert on missing progress or idle events.

?? Offset lag is zero but the watermark is two hours old. What kind of problem is this?
A watermark held back by an idle or slow partition or a source with old event times, not a throughput problem; the query is keeping up but event time is not advancing.
:::

::: resources
- Docs: [Monitoring streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · asynchronous listener API and reporting metrics with Dropwizard
- Book: [The Internals of Spark Structured Streaming: StreamingQueryListener](https://books.japila.pl/spark-structured-streaming-internals/monitoring/StreamingQueryListener/) · the callbacks, events and how the bus delivers them
- Docs: [Spark monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · metrics sinks that export the Dropwizard gauges
- Docs: [Spark web UI: Structured Streaming tab](https://spark.apache.org/docs/latest/web-ui.html#structured-streaming-tab) · the charts built from the same progress events
:::

## Tuning a long-running query

Tuning a stream differs from a batch job: the target is a rate and a latency, and several choices are frozen into the checkpoint by the first run, so a wrong guess costs a state rebuild. The first topic covers the knobs that shape each batch (rate limits, trigger, shuffle partitions); the second covers the resources around the query (state store, isolation between queries, and when not to run continuously at all).

### Rate limits, triggers and shuffle partitions

::: plain
A bakery oven bakes one tray at a time. If a thousand orders pile up overnight and the baker tries to load all of them in one go, nothing comes out until the end and the oven may break. A sensible baker loads trays of fixed size, so bread keeps coming out while the pile shrinks. Rate limits are the tray size, and the trigger is how soon the baker starts the next tray.
:::

A micro-batch normally takes *everything* that is available between the last committed offset and the newest one. In steady state that is a few seconds of data. After an outage or a first start with `startingOffsets=earliest`, it is hours or days in one batch: tasks spill, executors fail, and the retry repeats the *same* oversized range, so the query never recovers. A rate limit turns the backlog into many ordinary batches, each of which commits and can be monitored, so progress is visible and the failure unit is small.

[[fig:ssops_tune]]

| Source | Option | Meaning |
| --- | --- | --- |
| Kafka | `maxOffsetsPerTrigger` | Cap on offsets (records) read in one batch, split proportionally across topic partitions |
| Kafka | `minOffsetsPerTrigger` | Do not run a batch until at least this many offsets are available |
| Kafka | `maxTriggerDelay` | With `minOffsetsPerTrigger`, run anyway after this long (default `15m`) |
| File sources | `maxFilesPerTrigger` | Cap on new files per batch (no cap by default) |
| File sources | `maxBytesPerTrigger` | Cap on total bytes of new files per batch (no cap by default; set only one of the two; a batch always reads at least one file) |

```python
(spark.readStream.format("kafka")
   .option("subscribe", "orders")
   .option("maxOffsetsPerTrigger", 2_000_000)   # catch-up batches are at most 2M records
   .option("minOffsetsPerTrigger", 100_000)     # in steady state, wait for a worthwhile batch...
   .option("maxTriggerDelay", "2m")             # ...but never delay results more than 2 minutes
   .load())
```

This snippet needs the `spark-sql-kafka-0-10` package on the classpath, so it was syntax-checked only. Size `maxOffsetsPerTrigger` from throughput, not from taste: a batch should take roughly a third to a half of the trigger interval at the cap, so measure `processedRowsPerSecond` on a normal batch and multiply by the interval. Setting it far below real throughput *causes* lag; setting it far above defeats the purpose. The min and max pair is a latency-for-efficiency trade: many tiny batches pay the fixed per-batch cost (planning, two checkpoint writes, task launch) for little data, and `minOffsetsPerTrigger` lets a quiet topic accumulate a useful batch while `maxTriggerDelay` bounds the added latency.

> **Pitfall:** Rate limits do not change correctness but they do interact with event-time logic. A stateful query catching up on a backlog can see its watermark advance on fast partitions and drop records from slower ones as late. Test the catch-up path, not only the steady state.

**The trigger.** The default trigger starts the next batch as soon as the previous one commits, which gives the lowest latency the cluster can deliver. `trigger(processingTime="30 seconds")` starts batches on a fixed cadence: an early finish waits, a long batch is followed immediately by the next, never overlapping. A `batchDuration` close to the interval leaves no slack. Choose the interval from the freshness the business needs, then size the cluster so typical batch time is well under it; a longer interval also means fewer commits and bigger sink files.

**Shuffle partitions.** Every stateful operator shuffles by key, and `spark.sql.shuffle.partitions` (default `200`) at the **first start** decides how many state partitions exist. That number is written into the checkpoint's state layout, and a restart keeps using it whatever the configuration now says; changing it needs a new checkpoint and a rebuild of state (see [Stateful streaming](#stateful)). So decide up front: each state partition is a unit of parallelism, a state store instance and, on RocksDB, a local database, so far too many partitions mean tiny stores and many files, and far too few mean large per-partition state that cannot parallelise. A common starting point is two to three times the number of cores, with headroom for growth, because you cannot grow later without rebuilding. *Stateless* queries have no such constraint: the setting can change between restarts, and on 4.3.0 `spark.sql.adaptive.streaming.stateless.enabled` (default `true`) lets adaptive execution coalesce shuffle partitions in a stateless query, as [Adaptive Query Execution](#aqe) does for batch. Stateful shuffles are not re-planned.

::: deeper
**How the limit is applied.** For Kafka, `KafkaMicroBatchStream.latestOffset` takes the previous end offsets, fetches the newest offsets, and when `maxOffsetsPerTrigger` is set it calls `rateLimit` to compute an end offset per partition that spreads the allowed total proportionally to each partition's available lag, so a partition with more backlog receives more of the budget. With `minOffsetsPerTrigger` it returns *no new offsets* until the minimum is met or `maxTriggerDelay` passes, and the engine then skips the batch (the query is idle, which is what the `onQueryIdle` event reports). The engine persists the chosen range in the offset log *before* running the batch, which is why a failed batch is retried with the same range rather than re-sliced.

**Identity options.** Rate options can change on any restart because the checkpoint stores offsets, not options. Options that define identity cannot: `startingOffsets` applies only to a brand-new query and is ignored when a checkpoint exists, and the topics and sink location are bound to the checkpoint.

**The latency floor.** End-to-end latency is roughly the wait for the trigger plus batch duration plus any watermark delay. Shrinking the trigger below batch duration changes nothing, and when the fixed per-batch cost (planning, two checkpoint writes, task launch) is the floor, micro-batch mode cannot go lower; that is the case for [Real-Time Mode](#rtm).

> **Interview:** "Your streaming job was down for a day. After restart it never completes its first batch. What do you do?" Model answer: "The first batch is trying to process a full day of data, so tasks spill or executors fail, and every retry repeats the same range because the range is in the offset log. I set `maxOffsetsPerTrigger` (or `maxFilesPerTrigger` for files) so the backlog is read in bounded batches, sized from the measured processing rate, and let it drain. The batch already recorded in the offset log keeps its range until it commits, so the first stuck batch may need to be cleared by a restart with a limit that is applied from the next planned batch. I also check that the watermark logic survives catching up, and I remove the limit or raise it afterwards so steady-state latency is not capped."
:::

::: check
?? A stateful query was started with the default 200 shuffle partitions. You now want 400. What happens if you set the config and restart?
Nothing changes: the stored state layout wins and the query keeps 200 state partitions. Changing it requires a new checkpoint and rebuilding state from the source.

?? What do `minOffsetsPerTrigger` and `maxTriggerDelay` do together?
A batch waits until the minimum number of offsets is available, but runs anyway once the maximum delay passes, trading a little latency for larger, more efficient batches.

?? Trigger interval is 60 seconds and `batchDuration` is 58 seconds on average. Why is that a problem even though the batches finish?
There is almost no idle time left, so any slow batch pushes the next one late, latency grows and the query cannot absorb a spike without falling behind.
:::

::: resources
- Docs: [Performance tips](https://spark.apache.org/docs/latest/streaming/performance-tips.html) · official guidance for tuning streaming queries
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · `maxOffsetsPerTrigger`, `minOffsetsPerTrigger`, `maxTriggerDelay` and `startingOffsets`
- Docs: [Structured Streaming programming guide: triggers](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#triggers) · processing-time, available-now and continuous triggers
- Book: [The Internals of Spark Structured Streaming: Triggers](https://books.japila.pl/spark-structured-streaming-internals/Trigger/) · how `TriggerExecutor` schedules batches
:::

### State store, isolation and running on a schedule

::: plain
A restaurant kitchen can be one big room where every cook shares the same stoves, or several rooms with their own. Sharing saves equipment but one messy cook slows everyone; separate rooms cost more but a fire stays in one room. Streaming queries have the same choice. And a restaurant that only needs to serve lunch does not keep the stoves on all night: that is the "run on a schedule" option.
:::

**State store provider.** The default provider, `HDFSBackedStateStoreProvider` (the value of `spark.sql.streaming.stateStore.providerClass` on 4.3.0), keeps every state partition's key-value map as an in-memory hash map on the executor JVM heap and writes delta and snapshot files to the checkpoint. That is fast for small state and disastrous for large state: garbage collection pauses grow with the live set. The alternative is `org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider`, which keeps state in an embedded RocksDB instance in native memory and on executor-local disk, so the size of state is bounded by local disk, GC pressure drops and state per task can be far larger. Enable it with `spark.sql.streaming.stateStore.providerClass` and add `spark.sql.streaming.stateStore.rocksdb.changelogCheckpointing.enabled=true` so a commit uploads a small changelog of changes instead of a full snapshot, which keeps commit time (`commitTimeMs`) low. Details are in [The state store](#statestore); the operational signals are:

| Symptom in progress | Action |
| --- | --- |
| `numRowsTotal` rising without limit | Fix the watermark or add a timeout: a design bug, not a tuning problem |
| `memoryUsedBytes` large, long GC pauses (see [Garbage collection](#gc)) | Switch to the RocksDB provider |
| `commitTimeMs` large and growing | Changelog checkpointing; faster checkpoint store |
| Skewed tasks in the stateful stage | Salt or pre-aggregate the key; state partitions cannot be rebalanced |

> **Pitfall:** Switching `providerClass` on an existing query is not a tuning change. The on-disk state format differs, so the old checkpoint cannot be read by the other provider. Decide before the first production run, or plan a new checkpoint and a backfill.

**One query or many.** Two designs for "read once, write to three places":

| Design | How | Strengths | Weaknesses |
| --- | --- | --- | --- |
| One query, `foreachBatch` with several writes | One source read, then writes in the function | One checkpoint, one read of Kafka, consistent batch boundaries | All sinks share one failure domain; a slow sink slows all; writes are not atomic across sinks, so each must be idempotent on `batch_id` |
| Separate queries per sink | Each `writeStream` has its own checkpoint | Independent failure, speed and restart; can be paused or backfilled separately | Source is read once per query; more checkpoints and UI entries to operate |

Choose separate queries when sinks differ in speed or reliability (a data lake write and a call to an external API), and one query when they are cheap and must see identical batches. Several queries in one application share executors, and by default Spark's scheduler is FIFO, so a heavy query's jobs can starve a light one. Set `spark.scheduler.mode=FAIR`, define pools in a fair scheduler file, and give each query's thread a pool with `sc.setLocalProperty("spark.scheduler.pool", "light")` *before* calling `start()` . Pools share executors fairly but do not isolate memory, a crash of the driver, or a leaking state store; for strong isolation run separate applications (separate drivers, YARN queues or Kubernetes namespaces with quotas).

[[fig:ssops_isolation]]

**Running on a schedule.** `trigger(availableNow=True)` runs the query as a finite job: it processes all data that is available when it starts, splitting the work into several batches according to the source rate limits, commits, and stops. Launched hourly or every 15 minutes by an orchestrator, it gives incremental processing with exactly-once bookkeeping from the checkpoint, but no always-on cluster; the cost is paid only while it runs. The price is latency (minutes, not seconds) and startup overhead per run. It also suits *backfill* (one first run catches up through rate-limited batches) and tests. The older `trigger(once=True)` runs one single batch and is deprecated; prefer `availableNow`, which respects `maxOffsetsPerTrigger` and `maxFilesPerTrigger` and so never builds one giant batch. Orchestration of these runs belongs to your scheduler; see the [Data Engineering course on orchestration](index.html#design).

::: deeper
**Why the pool is set before `start()`.** A query runs on its own thread created by `start()`, and local properties are inherited at thread creation, so setting the pool afterwards has no effect on a running query.

**State and executors.** Stores are cached on the executor across batches (`loadedMapCacheHitCount` shows reuse) and reloaded from the checkpoint when tasks move, so losing executors means reloading state. That is why long-running stateful queries usually run with a fixed executor count.

**Sink cost.** A `MERGE` that scans the entire target each batch is the most common cause of a stream that slows as the table grows; make the match condition prune partitions (see the [lakehouse section](index.html#lakehouse)).

> **Interview:** "Why would you run a Structured Streaming job with `availableNow` instead of a normal batch job or a continuous stream?" Model answer: "Against a plain batch job it keeps the checkpoint: offsets and state make the run incremental and exactly-once without me tracking watermarks of 'last processed' by hand, and it handles late data and schema through the same code as a live stream. Against a continuous stream it releases the cluster between runs, so I pay for minutes per run instead of 24 hours a day, at the cost of minutes of latency. Rate limits split a large first run into bounded batches, so backfills and daily catch-up use the same job."
:::

::: check
?? Why can you not switch an existing stateful query from the default state store provider to RocksDB by changing one config?
The two providers store state in different formats in the checkpoint, so the existing state cannot be read; it needs a new checkpoint and a rebuild.

?? Two queries in one application share the cluster and one keeps starving the other. What do you configure?
`spark.scheduler.mode=FAIR`, pools in a fair scheduler file, and `spark.scheduler.pool` set per query thread before `start()`; for hard isolation use separate applications.

?? Why prefer `availableNow` over the deprecated `once` trigger?
`availableNow` splits the available data into several batches using the source rate limits, while `once` forces one single batch that may be too large.
:::

::: resources
- Docs: [Performance tips](https://spark.apache.org/docs/latest/streaming/performance-tips.html) · state store provider choice and RocksDB guidance
- Docs: [Spark job scheduling: fair scheduler pools](https://spark.apache.org/docs/latest/job-scheduling.html#scheduling-within-an-application) · `spark.scheduler.mode`, pool files and `spark.scheduler.pool`
- Docs: [Structured Streaming programming guide: triggers](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#triggers) · `availableNow` semantics
- Repo: [apache/spark](https://github.com/apache/spark) · state store provider sources under `sql/core`
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · state store and RocksDB provider pages
:::

## When the query breaks

Every long-running query will meet bad input, a lost broker, an upgrade and a human error. The design question is not whether it fails but whether it fails *loudly, small and recoverably*. The first topic covers the loop around the query (restart, dead letters, source surprises). The second covers the checkpoint, the one artefact whose loss or misuse turns a restart into a rebuild.

### Restarts, poison records and source surprises

::: plain
A conveyor belt at a sorting depot keeps moving; when one parcel is torn open and unreadable, a good depot lifts it onto a side shelf with a note and carries on, instead of stopping the whole line. And when the line does stop, a supervisor restarts it and phones the manager if it keeps stopping. Those are the two habits here: a side shelf for bad records and a supervisor for the line.
:::

A streaming query stops on the first uncaught exception in any task that exhausts its retries (`spark.task.maxFailures`, default `4`), in the driver, or in a sink. `query.awaitTermination()` then raises a `StreamingQueryException` carrying the cause, `query.exception()` returns it, and `onQueryTerminated` fires. Spark itself does **not** restart the query; it is a library inside your application. So the restart policy lives outside it:

- **Supervisor.** A scheduler, `systemd`, a Kubernetes `Deployment` or `Job`, a YARN application with application-level retries, or an orchestrator DAG that restarts the application with exponential backoff and a cap. Restart from the *same checkpoint path* so the query resumes where the commit log stopped.
- **Distinguish transient from permanent failure.** A broker timeout or a briefly unavailable sink deserves a retry. A schema mismatch, a corrupt state file or the same record failing repeatedly does not: after N restarts inside a window, stop restarting and page a person, because a crash loop re-reads and re-fails the same batch forever.
- **Idempotent output.** A restart can replay the last batch (offset log written, commit log not). Sinks must tolerate that: file sink and Delta handle it themselves, while `foreachBatch` code and external databases need upserts keyed on a business key or on `batch_id` (see [Fault tolerance and delivery guarantees](#ft)).
- **Never swallow errors in the driver.** A `try/except` around `awaitTermination` that logs and exits cleanly looks like a normal stop to the scheduler; re-raise.

**Poison records.** One malformed message must not stop the pipeline. Spark's `from_json` returns nulls for fields that fail to parse in its default permissive mode, which is quiet (`from_avro` defaults to `FAILFAST` and throws instead, unless `mode` is set to `PERMISSIVE`); the discipline is to make failure *visible and routed*. Parse permissively, keep the original payload, and split each micro-batch inside `foreachBatch`.

[[fig:ssops_failure]]

```python
def process(batch, batch_id):
    p = batch.select("value", F.from_json("value", "id INT, amt INT, _bad STRING",
                      {"columnNameOfCorruptRecord": "_bad"}).alias("e"))
    p.filter("e._bad IS NOT NULL").select("value").write.mode("append").json(dlq_path)
    p.filter("e._bad IS NULL").select("e.id", "e.amt").write.mode("append").json(ok_path)
```

Run on a text stream with `{"id":1,"amt":5}`, `{bad` and `{"id":2,"amt":7}`, this wrote one record to the dead-letter path and two to the good path. Two details matter. First, `from_json` on an unparseable string in the default permissive mode returns a **struct whose fields are all null, not a null struct**, so the common check `e IS NULL` lets every bad record through as an empty row; the corrupt-record column (a string field in the schema, named with `columnNameOfCorruptRecord`) is what marks failure reliably. Second, keep the raw `value` plus useful context (topic, partition, offset, timestamp, batch id, parser error) in the dead-letter output so records can be inspected and replayed later; a dead-letter table nobody reads is only a slower way to lose data, so alert on its row rate.

> **Pitfall:** Two writes in one `foreachBatch` function are not atomic, and the function may run twice for the same `batch_id` after a failure. Make each write idempotent (overwrite by partition, `MERGE` on key, or Delta's `txnAppId` and `txnVersion` write options) or you will duplicate rows on retries.

**Source surprises.**

| Surprise | What happens | Defence |
| --- | --- | --- |
| Producer adds a field | A fixed schema silently ignores it | Alert on schema-registry changes; plan the rollout |
| Producer renames or retypes a field | Field becomes null, or the record fails to parse | Registry with backward/forward compatibility rules; parse-failure rate alerts |
| Kafka retention deletes offsets the query has not read | The query fails with a data-loss error, because `failOnDataLoss` defaults to `true` | Alert on lag against retention; set `false` only if gaps are acceptable, and record that decision |

::: deeper
**What counts as a failure.** A *deterministic* bad record (a UDF that throws on one value) fails every task retry in milliseconds and kills the query, while a transient fault (a lost executor) is absorbed. Catch deterministic errors in your own code and route them.

**One run per checkpoint.** If a supervisor starts a second copy while the first is alive, both write to the same logs. `spark.sql.streaming.stopActiveRunOnRestart` (default `true`) only protects within one application; the supervisor must guarantee a single instance.

> **Interview:** "How do you handle a poison message in a Kafka-to-lake stream?" Model answer: "I never let parsing decide whether the query lives. I parse permissively with a corrupt-record column, and inside `foreachBatch` I split each batch: good rows go to the main table, bad rows go to a dead-letter table with the raw payload and Kafka coordinates. Both writes are idempotent on batch id, because the function can re-run. I alert on the dead-letter rate and on schema-registry changes, and I run the application under a supervisor that restarts with backoff and pages after repeated failures, because a crash loop on a deterministic error must not retry forever."
:::

::: check
?? Why does `filter("e IS NULL")` miss bad JSON after `from_json` in permissive mode?
`from_json` returns a struct with all-null fields rather than a null struct, so the check never matches; use a corrupt-record column and test that instead.

?? A query fails with a data-loss error after a long outage. What happened and what are the options?
Kafka retention removed offsets the checkpoint still needed. Either restore the gap from another source and restart, or set `failOnDataLoss` to `false` and accept the gap, recording the decision.

?? Why does a try/except that logs the error around `awaitTermination` and then exits cleanly harm operations?
The scheduler sees a successful exit and never restarts or alerts; re-raise so failure is visible.
:::

::: resources
- Docs: [Structured Streaming programming guide: fault tolerance and recovery](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) · restart from the same checkpoint
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · `failOnDataLoss` and `startingOffsets`
- Docs: [`foreachBatch` and idempotent writes](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) · batch id and exactly-once caveats
- Book: [Kafka: The Definitive Guide](https://www.confluent.io/resources/kafka-the-definitive-guide-v2/) · the chapter on exactly-once semantics
:::

### Checkpoints, changing a query and upgrading Spark

::: plain
A checkpoint is the query's save-game file. Load the same save with the same game and you carry on where you stopped. Load it into a different game, or a much newer version of the game that changed how saves work, and you may find the save is unusable. Most of this topic is knowing which edits to the game still accept the old save.
:::

The checkpoint directory is the query's identity. It holds `metadata` (the query id), `offsets/` (one file per planned batch: the range to read, plus the watermark and the state shuffle partition count), `commits/` (one marker per finished batch), `sources/` (per-source metadata, for example file source listings) and `state/` (the state store files, per operator and partition). On restart the engine finds the newest offset file, checks whether a matching commit exists, replays the batch if not, and otherwise plans the next one. Everything the query *remembers* is here; everything in your *code and options* is not, so a changed query has to be compatible with the stored data.

**What you may change between restarts.** The streaming guide's recovery-semantics section lists the cases; in practice they fall into three groups.

| Change | Outcome |
| --- | --- |
| Rate limits, trigger interval, scheduler pool, executor count, Spark configs that do not alter layout | Allowed: checkpoint stores offsets, not options |
| Adding or tightening a filter, changing projection or UDF logic in a stateless part | Allowed, but the new logic only applies from the first new batch; old output is not recomputed |
| Changing the number or type of input sources, the subscribed topics, or sink type or location | Generally not allowed or only for specific source-sink pairs; use a new checkpoint |
| Changing stateful logic (grouping keys, aggregates, join keys, state schema, watermark column) | Not allowed: Spark validates the state schema (`spark.sql.streaming.stateStore.stateSchemaCheck`, default `true`) and fails fast rather than reading incompatible state |
| Changing `spark.sql.shuffle.partitions` for a stateful query, or the state store provider | Ignored or fails: the stored layout wins |

The practical rule: **if the change alters what is in state or where data comes from or goes, the old checkpoint cannot be reused**; plan a new checkpoint, a replay window long enough to rebuild state (at least the watermark horizon plus the largest window), and a way to avoid double output (write to a new table and swap, or deduplicate by key). To inspect what state contains before and after a change, read it with the state data source described in [The state store](#statestore).

**Upgrading Spark.** Checkpoints written by an older Spark generally can be read by a newer one; downgrading after the new version has written to the checkpoint is not something to rely on. The migration guide is the authority on state-format, default and config changes that affect streaming. A safe process: copy the checkpoint, run the upgraded query against the copy with a test sink on a recent slice, compare outputs, then cut over, keeping the original checkpoint as a rollback for the old version.

**Corruption and recovery.** Damaged checkpoints are rare and nearly always caused by something external: a partial copy, two writers on one path, an object store with eventual listing, or someone deleting files by hand. Options, in order of preference:

1. **Restore a backup or object-store version.** Versioning on the checkpoint bucket, or a periodic copy, turns corruption into a rollback; the query replays from the older commit and the sink must be idempotent.
2. **Start a new checkpoint from known offsets.** For Kafka set `startingOffsets` as JSON per partition (or use `startingTimestamp`), read the sink to find the last committed point, start a bit earlier, and reconcile by deduplicating the overlap. State is lost, so a stateful query also needs a replay window to rebuild it, during which outputs for open windows are incomplete.

Hand-editing log files is a last resort; a wrong edit breaks exactly-once silently.

> **Pitfall:** Deleting a checkpoint to "fix" a failing query also deletes the memory of what was read. If the source still has data you need and the sink already has rows, you now either skip data or duplicate it. Decide on purpose, using offsets and sink contents, not by reflex.

::: deeper
> **Interview:** "You must change the aggregation of a long-running stateful stream. How?" Model answer: "A different aggregation means a different state schema, so the old checkpoint cannot be reused and Spark's state schema check will refuse to start. I deploy the new query with a fresh checkpoint writing to a new table, backfill by starting it from offsets early enough to cover the longest window and watermark, validate against the old output, then switch consumers and retire the old query. For everything else (limits, trigger, filters) I restart on the same checkpoint."
:::

::: check
?? Name three changes that are safe on an existing checkpoint and two that are not.
Safe: rate limits, trigger interval, a stateless filter or projection tweak. Unsafe: grouping keys or aggregate functions of a stateful operator, the state shuffle partition count or the number of input sources.

?? Why is the offset log written before the batch runs?
So a restart replays the same range, which is what makes recovery deterministic and exactly-once possible with an idempotent sink.

?? Before upgrading Spark with a stateful query, what two documents or steps do you rely on?
The migration guide for state or default changes, and a rehearsal on a copy of the checkpoint against a test sink.
:::

::: resources
- Docs: [Structured Streaming migration guide](https://spark.apache.org/docs/latest/streaming/ss-migration-guide.html) · version-to-version changes that affect existing queries
- Docs: [Recovery semantics after changes in a streaming query](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovery-semantics-after-changes-in-a-streaming-query) · which changes a checkpoint tolerates
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · checkpoint layout, offset and commit logs, state store sources
- Repo: [apache/spark](https://github.com/apache/spark) · `MicroBatchExecution` and the state store sources
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
| --- | --- |
| Is the query keeping up? | `processedRowsPerSecond` at or above `inputRowsPerSecond` over many batches; `batchDuration` well under the trigger |
| Where did batch time go? | `durationMs`: `addBatch` is work; `walCommit` and `commitOffsets` are checkpoint writes |
| Is state leaking? | `numRowsTotal` and `memoryUsedBytes` must plateau; check the watermark |
| Is late data lost? | `numRowsDroppedByWatermark` |
| Kafka lag? | `maxOffsetsBehindLatest` in `sources[i].metrics` |
| Progress history | `lastProgress`, `recentProgress` (`spark.sql.streaming.numRecentProgressUpdates`, default 100) |
| Alerting hook | `StreamingQueryListener`; name every query; add an external heartbeat |
| Bound a catch-up batch | `maxOffsetsPerTrigger`, `maxFilesPerTrigger` |
| Batch efficiency vs latency | `minOffsetsPerTrigger` with `maxTriggerDelay` |
| Frozen at first start | State shuffle partitions, state store provider, topics and sink |
| Large state | RocksDB provider with changelog checkpointing |
| Fair sharing of executors | `spark.scheduler.mode=FAIR`, pool set before `start()` |
| Cheap incremental job | `trigger(availableNow=True)` on a schedule |
| Poison records | Corrupt-record column, split in `foreachBatch`, dead-letter output |
| Restart policy | Supervisor with backoff and a failure cap; same checkpoint path |
| Upgrade safely | Migration guide, rehearse on a checkpoint copy |

### Practice

::: try
**1.** A query shows `inputRowsPerSecond` 8,000, `processedRowsPerSecond` 6,500, `batchDuration` 55 s on a 60 s trigger, and `numRowsTotal` flat. List the first three checks.
:::
?? Answer to 1
The backlog grows by about 1,500 rows per second and there is no idle time left. State is not the cause (flat). Check `durationMs` for the growing phase, then the SQL tab for skew or a slow join, then the sink stage; add a rate limit so catch-up batches stay bounded.

::: try
**2.** Design the failure path for a Kafka to Delta stream that must not stop on malformed JSON and must not duplicate rows after a restart.
:::
?? A solution to 2
Parse with a corrupt-record column in `foreachBatch`, as in the snippet in the poison-records topic: bad rows go to a dead-letter table with the raw payload and Kafka coordinates, good rows are written with `MERGE` on the business key (or Delta `txnAppId` and `txnVersion`) so a replayed batch is harmless. Run under a supervisor with backoff and a failure cap, alert on the dead-letter rate and on `maxOffsetsBehindLatest`.

::: try
**3.** Production task: a stateful aggregation was started with the default 200 shuffle partitions and now needs 600 because state per partition is too large. What do you do?
:::
?? Answer to 3
The stored layout wins, so the setting is ignored on the old checkpoint. Start the new query with 600 partitions on a fresh checkpoint writing to a new table, rewind the source far enough to cover the longest window plus the watermark, compare with the old output, switch consumers, retire the old query. Consider RocksDB at the same time, since the provider also cannot change in place.

### What comes next

The next section is [Declarative Pipelines and CDC](#sdp), which moves from operating individual queries to declaring whole pipelines and change data capture flows on top of the streaming engine you now know how to run.
