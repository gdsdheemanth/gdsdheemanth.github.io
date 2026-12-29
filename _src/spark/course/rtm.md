This section is for engineers who run Structured Streaming on Kafka and are asked whether Spark can serve latency-sensitive work such as fraud checks, personalization and operational alerting. It assumes [Streaming fundamentals](#ssbasics) (micro-batches, triggers, output modes), [Stateful processing](#stateful) and [State store internals](#statestore) (keyed state in RocksDB), [Event time, watermarks and windows](#eventtime), and [Checkpointing, fault tolerance and exactly-once](#ft) (offset log, commit log, replay). Senior interviews like this topic because the right answer is a trade-off, not a slogan.

**What you will be able to do afterwards**

- Explain, step by step, why a micro-batch query cannot go below a latency floor however small the batches are, and what Project Lightspeed and Real-Time Mode (RTM) changed about the execution model.
- Write and start an RTM query, and name the start-time checks that reject a wrong trigger, output mode, source, sink or operator.
- State exactly what RTM supports in Spark 4.3 (stateless and stateful), what it does not, and which parts are still limited.
- Size a cluster for RTM in task slots, and explain why a batch duration is a checkpoint interval and not a latency target.
- Describe the guarantees honestly (exactly-once processing, at-least-once Kafka sink) and choose between micro-batch, RTM, continuous processing, Flink and Kafka Streams.

**The mental model.** A micro-batch query is a loop: decide what to read, plan it, launch tasks, run them, commit. The loop body has a fixed cost, so latency is roughly "wait for the next trigger, plus the loop". RTM turns the loop inside out. The loop still exists, but each iteration lasts minutes instead of milliseconds, and during an iteration the tasks are already running and push each record through the operators and out to the sink the moment it arrives. The slow bookkeeping (offsets, state commit) happens once at the end of the long iteration, off the path of any single record.

[[fig:rtm]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From micro-batch to Real-Time Mode

The first two topics explain the problem and the design. The first covers where micro-batch latency comes from, what Project Lightspeed set out to fix and what the older continuous processing mode tried before. The second covers how RTM actually runs a query inside Spark, one long batch at a time. Read them in order: the design only makes sense once the cost it removes is clear.

### Why micro-batch has a latency floor

::: plain
Think of a bus that must be dispatched, fuelled, checked and logged before every trip, even if only one passenger is waiting. A bus that leaves every minute is useless for someone who needs to be across town in ten seconds, and making the trips shorter does not help, because the dispatch routine takes the same time whatever the load. A micro-batch trigger is that routine. Real-Time Mode is a shuttle that keeps running on a loop, so a passenger steps on the moment they arrive.
:::

**What happens in every micro-batch.** Each batch of a micro-batch query (see [Streaming fundamentals](#ssbasics)) runs the same fixed sequence, whatever its size:

1. The driver asks each source for the latest available offsets and writes the planned range to the **offset log** in the checkpoint location, so the batch can be replayed after a crash.
2. The driver builds the logical and physical plan for this batch, resolves the incremental plan with the new offsets and generates code.
3. The scheduler serializes tasks and sends them to executors; the executors deserialize them, open their sources and start reading.
4. The tasks run. For a batch of a few records this is the only step that depends on data volume, and it is tiny.
5. For stateful queries, each task commits its state store version (a changelog or snapshot upload to the checkpoint, see [State store internals](#statestore)).
6. The driver writes the **commit log** entry, then the next trigger fires.

Steps 1, 2, 3, 5 and 6 are fixed costs. The log writes go to durable storage (HDFS, an S3-compatible store), and every one of them is a network round trip. Together they usually cost hundreds of milliseconds and often seconds. That is the **latency floor**: a record that arrives just after a batch was planned waits for the rest of that batch and then for the next whole loop.

**Shrinking the batch does not help.** If you set a very short processing-time trigger, batches become tiny but the fixed cost per batch stays constant. Below a certain size the fixed cost dominates, the loop falls behind the trigger and end-to-end latency rises, because every batch now queues behind the previous one. The floor is a property of the execution model, not of tuning.

> **Pitfall:** A short `processingTime` trigger is not a way to get low latency. The Spark documentation puts the micro-batch floor at about 100 ms for the best case, and that is for a trivial stateless pipeline on a healthy cluster. Checkpoint storage with high write latency moves it far higher.

**Project Lightspeed.** In 2022 Databricks announced Project Lightspeed, an initiative to make Structured Streaming faster and simpler to run. The announcement groups its requirements into four categories: **predictable low latency**, **enhanced functionality** (new operators and APIs), **ecosystem support** (connectors) and **simpler deployment, operations, monitoring and troubleshooting**. Real-Time Mode, delivered in Spark 4.1, is the latency half of that programme.

**Continuous processing, the earlier attempt.** Spark 2.3 added an experimental **continuous processing** mode, enabled with `trigger(continuous="1 second")`. Its tasks were also long-running, with epoch markers for checkpointing, and it reached latencies of about a millisecond. It never became mainstream: it supported only map-like operations (projections, selections, simple UDFs, `union`), no aggregations, no joins and no stateful processing; it had few sources and sinks; and it offered only at-least-once delivery. The Spark documentation still marks it experimental and recommends RTM for new low-latency work. The `trigger(continuous=...)` argument is still present on the PySpark `DataStreamWriter` in 4.3.0, next to `realTime`.

::: deeper
**Why the fixed cost is hard to remove.** The offset log, commit log and state commit are what make a micro-batch query recoverable and exactly-once with respect to state ([Checkpointing, fault tolerance and exactly-once](#ft)). Engineers tried to cut the cost inside the micro-batch model: **asynchronous progress tracking** moves offset and commit writes off the critical path. It cuts latency, but the planning and scheduling steps remain, and the record still waits for a batch to be cut. RTM goes after the other costs by changing the model instead.

**The design trade-off.** In a micro-batch engine the batch boundary gives you a consistent cut for free: offsets, state and sink commit all line up there. A continuous engine has no natural cut, so it needs a marker protocol. Continuous processing used epoch markers injected at the source and propagated through the tasks, with an `EpochCoordinator` on the driver collecting commits; its configs (for example `spark.sql.streaming.continuous.epochBacklogQueueSize`, default 10000, still present in `SET -v` on 4.3.0) belong to that design. RTM does not copy it: it keeps the micro-batch commit protocol and simply makes each batch long.

> **Interview:** "Why not just make the trigger interval 10 ms?" A model answer: "Per-batch overhead is fixed: offset log write, planning, task serialization and launch, state commit and commit log write. At 10 ms the overhead is larger than the interval, so batches queue and latency grows. To go lower you must stop paying that overhead per record, which means keeping tasks alive across batches. That is what continuous processing tried and what Real-Time Mode does with a long batch."
:::

::: check
?? Name three fixed per-batch costs that set the micro-batch latency floor.
Writing the offset log, planning and scheduling the batch (task serialization and launch), and committing state and the commit log. Any three of these steps.

?? Why does continuous processing not solve the problem for most real pipelines?
It supports only map-like operations, has few sources and sinks, and gives at-least-once delivery. No aggregations, joins or stateful processing, and it stayed experimental.

?? Why does a tiny trigger interval make latency worse once it drops below the per-batch overhead?
Batches take longer than the interval, so each waits for the previous one, and queueing delay adds to the latency.
:::

::: resources
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · official guide; has the latency comparison of micro-batch, RTM and continuous processing and the support lists
- Blog: [Project Lightspeed](https://www.databricks.com/blog/2022/06/28/project-lightspeed-faster-and-simpler-stream-processing-with-apache-spark.html) · the 2022 announcement and its four goals
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the SIGMOD 2018 paper, including the discussion of continuous processing
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · triggers and the micro-batch model
:::

### How Real-Time Mode runs a query

::: plain
Instead of calling a taxi for every passenger, RTM hires a driver for a long shift. The driver, one per Kafka partition, stays at the stop and takes each passenger to the destination as soon as they appear. The dispatcher only checks in at the end of the shift: it records how far the driver got, so that if the driver is replaced mid-shift the next driver can pick up from the last recorded point.
:::

**The idea.** RTM runs the usual micro-batch machinery (the `MicroBatchExecution` loop, offset log, commit log) but each batch is **long-running**. The documentation describes one long-running task per input partition. Records flow through the pipeline without waiting for a batch boundary, and each task writes to the sink as it goes. The trigger duration therefore acts mainly as a **checkpoint interval**, the time between two commits of offsets and state, not as the latency target for records that are driven by input.

[[fig:rtm_arch]]

**One batch, step by step.**

1. At the start of the batch the driver does the usual planning once: reads the next offsets, writes the offset log, plans the query and launches the tasks.
2. Each task attaches to its Kafka partition (a fixed one-to-one mapping between topic partitions and reader tasks) and starts reading continuously.
3. Each record read is pushed through the whole operator chain (parse, filter, project, write) and handed to the sink immediately. No stage waits for a batch to end.
4. When the configured duration elapses, the tasks stop at a consistent point, offsets are committed after the records have been written to the sink, and state (for stateful queries) is checkpointed.
5. The next long batch starts. The planning and commit gap between two batches is the only moment when no data moves.

**Why this works with the existing recovery design.** Offsets and state are committed at batch boundaries exactly as in micro-batch mode, so the checkpoint format and the recovery procedure are the familiar ones: after a failure, Spark restarts from the last committed offsets and state. What is new is that a batch can fail after part of its output was already written, so the sink may see records again after recovery. That is the origin of the delivery guarantee covered in the last topic.

**The trigger duration trade-off.** The duration is bounded below by `spark.sql.streaming.realTimeMode.minBatchDuration`, default `5000` ms (5 seconds). On Spark 4.3.0 `SET -v` shows it and describes it as the minimum long-running batch duration. The trigger itself defaults to 5 minutes when no duration is given in the Scala and Java API.

| Setting | Effect |
|---|---|
| Shorter batch | Finer recovery (less to reprocess), but more commit and planning gaps, so p99 latency can rise |
| Longer batch | Less overhead and fewer gaps, but more data reprocessed after a failure |

**Latency in practice.** The documentation describes RTM as millisecond-scale, roughly the time to process and ship one record, often a few milliseconds, against about 100 ms for micro-batch and about 1 ms for continuous processing. Two things can still wait for a batch boundary: watermark advancement, and processing-time timers on idle partitions. If the stream is quiet, those fire when the batch completes, not on a background clock.

> **Tip:** Treat latency as a budget with three parts: time on the Kafka broker, time in the Spark task chain, and the commit gap between long batches. RTM shrinks the middle part. Producer batching (`linger.ms`) and consumer fetch settings can still dominate what you measure.

::: deeper
**Where the code lives.** On Spark 4.3 the trigger is `Trigger.RealTime` (a `RealTimeTrigger` in the streaming `Trigger` classes). Sources opt in by implementing a `SupportsRealTimeMode` interface; `MicroBatchExecution` reports whether new data is available while a long batch runs; the `UnsupportedOperationChecker` applies extra RTM constraints at start (`checkAdditionalRealTimeModeConstraints`); and an **allowlist** (`RealTimeModeAllowlist`) lists the operators and sinks accepted, with a physical scan node (`RealTimeStreamScanExec`) reading the source. The feature was filed as SPARK-53736. This is the reason for the hard, fail-at-start behavior: anything not on the allowlist is rejected with the error class `OPERATOR_OR_SINK_NOT_IN_ALLOWLIST` instead of running with weaker semantics. `spark.sql.streaming.realTimeMode.allowlistCheck` (default `true`) switches the check off, and the documentation says that is not recommended.

**Start-time checks, observed.** On Spark 4.3.0 a trigger shorter than the minimum is rejected when the query starts:

```text
[INVALID_STREAMING_REAL_TIME_MODE_TRIGGER_INTERVAL] The real-time trigger interval is set to
1000 ms. This is less than the 5000 ms minimum specified by
spark.sql.streaming.realTimeMode.minBatchDuration. SQLSTATE: 22023
```

The same family of checks rejects non-`update` output modes (`STREAMING_REAL_TIME_MODE.OUTPUT_MODE_NOT_SUPPORTED`), unsupported sources and sinks (`INPUT_STREAM_NOT_SUPPORTED`, `SINK_NOT_SUPPORTED`) and incompatible SQL configurations (`SQL_CONFIGURATION_NOT_SUPPORTED`).

**Asynchronous progress tracking.** For stateless RTM queries the documentation says asynchronous progress tracking is used automatically, with the checkpoint interval fixed at 0 (every batch). Stateful queries commit synchronously and must not set `asyncProgressTrackingEnabled` to `true`. Adaptive Query Execution is also not supported in RTM.

> **Interview:** "RTM processes records continuously. How is it still fault tolerant?" A model answer: "It keeps the micro-batch commit protocol. Each long batch has an offset-log entry before it and a commit after it, and state is checkpointed at the boundary. On failure Spark replays from the last committed offsets and state. The difference is that output may already have been written for the failed batch, so processing is exactly-once but sinks see at-least-once unless they are idempotent or transactional."
:::

::: check
?? What does the RTM trigger duration control?
The batch length, which is the checkpoint interval (how often offsets and state are committed). It is not the latency of individual records.

?? What is the minimum accepted duration and what happens if you set less?
`spark.sql.streaming.realTimeMode.minBatchDuration`, 5000 ms by default. A shorter trigger fails at start with `INVALID_STREAMING_REAL_TIME_MODE_TRIGGER_INTERVAL`.

?? Why can a record written in a failed RTM batch appear twice downstream?
The sink gets records during the batch, but offsets commit only at its end. After a failure, the batch is replayed from the last committed offsets.
:::

::: resources
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · official guide: trigger syntax, requirements checked at start, configs and error classes
- Blog: [Breaking the microbatch barrier](https://www.databricks.com/blog/breaking-microbatch-barrier-architecture-apache-spark-real-time-mode) · architecture: longer epochs with continuous flow, concurrent stage scheduling, non-blocking operators
- Docs: [The Internals of Spark Structured Streaming: Real-Time Mode](https://books.japila.pl/spark-structured-streaming-internals/real-time-mode/) · classes and constraints (`RealTimeTrigger`, `SupportsRealTimeMode`, `UnsupportedOperationChecker`)
- Repo: [Spark source, streaming sql module](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming) · `MicroBatchExecution` and the streaming execution classes
:::

## Using Real-Time Mode

With the design in place, the next three topics are practical. They cover how to write and start a query and what is in scope, how stateful queries work and why they need concurrent stages, and what the guarantees and sizing rules mean when you decide between RTM and its alternatives.

### Enabling RTM and what is supported

::: plain
RTM is a switch on the trigger, but it comes with a strict gate. Think of a fast lane on a motorway that only lets certain vehicles in: if your query uses something the fast lane does not allow, Spark turns you away at the entrance instead of letting you in and slowing everyone down.
:::

**Turning it on.** You do not rewrite the query. You change the trigger, set the output mode to `update` and provide a checkpoint location. In Python the duration is required; in Scala and Java `Trigger.RealTime()` also accepts no argument and uses a 5-minute default.

```python
(df.writeStream.format("kafka")
   .option("kafka.bootstrap.servers", "broker:9092").option("topic", "large-payments")
   .option("checkpointLocation", "/chk/large_payments")
   .outputMode("update")
   .trigger(realTime="5 minutes")   # needs spark-sql-kafka-0-10 on the classpath
   .start())
```

The Scala and Java forms are `Trigger.RealTime()`, `Trigger.RealTime("5 minutes")`, `Trigger.RealTime(300000)` (milliseconds), `Trigger.RealTime(5, TimeUnit.MINUTES)` and a Scala `Duration`. The `trigger` method of the PySpark `DataStreamWriter` on 4.3.0 has a `realTime` argument beside `processingTime`, `once`, `continuous` and `availableNow`. Month-based intervals are rejected, and the duration must be positive and at least the minimum.

**Which release added what.**

| Release | RTM feature (from the official docs and release notes) |
|---|---|
| Spark 4.1.0 | Real-Time Mode introduced for stateless queries (SPARK-53736) |
| Spark 4.3.0 | Stateful operators: deduplication, aggregation, JVM `transformWithState` |

The Scala and Java trigger came first; the `realTime` argument is present on the PySpark `DataStreamWriter` in 4.3.0, with Python `transformWithState` not supported (see below).

**Stateless queries that are supported.** Projections (`select`, `selectExpr`, `withColumn`, `drop`, typed `map` and `flatMap`), selections (`filter`, `where`), expressions that compile to projections including `from_json`, `to_json` and scalar UDFs, generators such as `explode`, `union` of different streaming sources, and **stream-static joins** where the static side is wrapped in `broadcast(...)`. Reusing the same source DataFrame in a union fails with `IDENTICAL_SOURCES_IN_UNION_NOT_SUPPORTED`, and a stateful operator before a union fails with `STATEFUL_OPERATORS_BEFORE_UNION_NOT_SUPPORTED`.

**Sources and sinks.**

| Kind | Supported | Not supported |
|---|---|---|
| Source | Kafka (one reader task per topic partition; `minPartitions` is not supported) | Every other source, including `rate` and file sources |
| Sink | Kafka, foreach (`ForeachWriter`), console and memory (development) | `foreachBatch` and every other sink |

`foreachBatch` is excluded because it hands a whole micro-batch to your code as a DataFrame, which contradicts a design that never materializes a batch. The same reason is behind the "no `Sink` support, row-by-row output" note in the internals documentation: the generic `Sink` API is batch-shaped.

**Not supported at all.** Stream-stream joins, `flatMapGroupsWithState`, session-window aggregation, `dropDuplicatesWithinWatermark` (listed as supported only from Spark 4.4.0), distinct aggregates (also a general streaming restriction), range partitioning (`repartitionByRange`, or sorts that plan to a range shuffle; plain `repartition` is fine), Adaptive Query Execution, and the Python `transformWithState` and `transformWithStateInPandas` APIs. Everything outside the allowlist fails with `OPERATOR_OR_SINK_NOT_IN_ALLOWLIST`.

> **Pitfall:** Because Kafka is the only source, a Delta or Iceberg table as input, or a table sink as output, is not an RTM design. Typical RTM jobs go Kafka to Kafka (or Kafka to a service through `foreach`). Write the lakehouse leg as a separate micro-batch query on the output topic; see the lakehouse section of the [Data Engineering course](index.html#lakehouse).

::: deeper
**Soft defaults and hard rejections.** RTM sets defaults only when you have not set the config, and rejects explicit values that conflict. Soft defaults: `spark.sql.streaming.stateStore.providerClass` to `RocksDBStateStoreProvider`, `spark.sql.streaming.stateStore.checkpointFormatVersion` to `2`, `spark.sql.streaming.stateStore.rocksdb.changelogCheckpointing.enabled` to `true`, and `spark.sql.execution.sortBeforeRepartition` to `false`. Rejected with `SQL_CONFIGURATION_NOT_SUPPORTED`: a state provider other than RocksDB, a checkpoint format version below 2 and `sortBeforeRepartition=true`. Checkpoint format v1 is refused (`CHECKPOINT_FORMAT_V1_NOT_SUPPORTED`) unless `spark.sql.streaming.realTimeMode.dangerouslyAllowCheckpointV1.enabled` (default `false`) is set, and the name says what it risks: state loss. The safe move is a fresh checkpoint location.

**Why only Kafka.** A source must implement the real-time reader interface, hold a long-lived reader per partition and report availability without a batch boundary. Kafka's partition and offset model maps cleanly onto this. The docs say the support lists grow over time, so check the guide for your version rather than relying on a table from an earlier release.

**Python.** The Python trigger exists, but with the limits above: no Python `transformWithState`, and Python UDFs and `foreach` writers run through the usual Python worker path, so measure latency with your real functions. The [PySpark runtime and environment](#pyruntime) matters here: a Python UDF adds serialization to every row.

**Scale limits to state in an interview.** RTM is new. Stream-stream joins are not available, so pipelines that enrich one event stream with another cannot use it yet. Workaround: join against a broadcast static table, or move the join out of the RTM job.

> **Interview:** "A teammate wants RTM for a Kafka to Delta pipeline. What do you say?" A model answer: "Delta is not a supported sink, and `foreachBatch` is not available. RTM suits Kafka to Kafka or to a service. If latency of seconds is acceptable, keep micro-batch into Delta. If sub-second matters, run RTM to an output topic and a separate micro-batch job from that topic to Delta."
:::

::: check
?? Which output mode and which checkpoint setting does RTM require?
Update output mode, and `checkpointLocation` must be set.

?? A query reads from a Delta table and has a RTM trigger. What happens?
It fails at start. Kafka is the only supported source in Spark 4.3, and other sources are rejected with `STREAMING_REAL_TIME_MODE.INPUT_STREAM_NOT_SUPPORTED`.

?? Why must the static side of a stream-static join be broadcast in RTM?
The RTM rules require the static side to use `broadcast(...)`, so the static table is shipped to every task and the join stays inside the continuous task chain.
:::

::: resources
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · the authoritative support list for the version you run
- Docs: [PySpark DataStreamWriter.trigger](https://spark.apache.org/docs/latest/api/python/reference/pyspark.ss/api/pyspark.sql.streaming.DataStreamWriter.trigger.html) · the `realTime` argument
- Docs: [Structured Streaming and Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source and sink options
- Docs: [The Internals of Spark Structured Streaming: Real-Time Mode](https://books.japila.pl/spark-structured-streaming-internals/real-time-mode/) · constraints enforced at start
:::

### Stateful RTM and the pipelined shuffle

::: plain
A stateless query is a conveyor belt: each item passes straight through. A stateful one is a sorting station: items for the same customer must meet at the same worker, who keeps a running tally. In classic Spark that means the first crew must finish all their items before the second crew starts. RTM puts both crews to work at once and lets items travel between them as they are ready.
:::

**The problem.** A streaming aggregation, a `dropDuplicates` or a `transformWithState` processor needs all rows for the same key on the same task, so the plan contains a shuffle (an `Exchange`, see [Shuffle internals](#shuffle)). In an ordinary Spark job the shuffle is a **stage boundary**: the reduce stage starts only after every map task has written its output. That is a barrier, and a barrier is exactly what RTM wants to avoid.

**What Spark 4.3 changed underneath.** The architecture article describes three ideas; two apply here.

1. **Concurrent stage scheduling.** The scheduler ([Execution model and scheduling](#sched)) launches the producer and consumer stages of the shuffle at the same time instead of waiting for stage 1 to complete.
2. **A pipelined (streaming) shuffle.** Producer tasks push rows to the consumer tasks as they are produced, and the consumer tasks process them on arrival. Operators such as group-by are reworked to minimize buffering and emit results continuously instead of waiting for all input.

Together they remove the stage barrier within a long batch. Barriers remain only at batch boundaries, where recovery bookkeeping and task rescheduling happen.

[[fig:rtm_stateful]]

**What is supported (Spark 4.3.0).**

| Feature | Notes |
|---|---|
| `dropDuplicates` | Supported. `dropDuplicatesWithinWatermark` is not in 4.3.0 (the docs list it from Spark 4.4.0) |
| `groupBy(...).agg(...)`, SQL `GROUP BY`, `window(...)` | Supported. Distinct aggregates are not |
| `withWatermark` | Supported; drops late input and evicts closed-window state. Output mode is always `update` |
| `transformWithState` | JVM only (Scala and Java): value, list and map state; processing-time TTL (needs `TimeMode.ProcessingTime`); processing-time and event-time timers (event-time needs a watermark); optional initial state |
| State store | RocksDB with checkpoint format v2 and changelog checkpointing, applied as soft defaults |

**Behavior differences you must know.** In RTM `handleInputRows` of a `transformWithState` processor runs once **per non-late row**, whereas in micro-batch mode it runs once per key per batch, with the rows of that key. A processor written for batch semantics (for example one that assumes an iterator of several rows) must work in both modes if you plan to resume a checkpoint in either. Timers and TTL cleanup are driven by input arrival or batch completion; there is no background polling, so an idle partition can delay them until the batch ends. Using initial state means a finite bootstrap batch with a regular shuffle runs before the long-running batch begins.

**Compatibility.** A checkpoint from a compatible query can be resumed in micro-batch or RTM mode only if it uses RocksDB with checkpoint format v2 (see [State store internals](#statestore) for those). That is one reason the format defaults are fixed for RTM.

> **Tip:** The release material for 4.3 talks about stateful latency in the range of a hundred milliseconds. Do not promise a number to a stakeholder from that. Measure p50 and p99 on your cluster with your keys, state size and Kafka settings, and test during a state-heavy peak.

::: deeper
**Slot arithmetic.** Tasks are long-lived and each holds a core for the whole batch. A stateless query needs one core per Kafka partition: 10 partitions need at least 10 cores. A stateful query needs cores for **both** stages together: source tasks plus stateful tasks (`spark.sql.shuffle.partitions` of them by default). With 10 Kafka partitions and 5 shuffle partitions, plan for at least 15 cores. If slots are short, concurrent stages cannot all start and the query cannot make progress the way a normal job would, where waiting stages simply take turns. The documentation advises one real-time query per cluster for this reason, since other queries compete for held slots.

> **Pitfall:** Leaving `spark.sql.shuffle.partitions` at 200 for a 10-partition topic would require 210 slots. Set it deliberately for RTM queries, and remember that state is partitioned by it (changing it needs a new checkpoint, see [State store internals](#statestore)).

**Watermarks and latency.** The watermark advances at batch boundaries, so windowed results that depend on the watermark (closing a window) can wait until the end of a batch. Updates inside open windows are emitted as records arrive, which is why update mode is the only mode: it emits changed rows instead of finalized ones.

**Failure modes.** If an executor with a stateful task is lost mid-batch, the batch fails and is replayed from the last committed offsets and state, as in micro-batch mode, including re-emitted output. Recovery is at batch granularity: the replay starts from the last commit, unlike the stored map outputs of an ordinary shuffle described in [Shuffle internals](#shuffle).

> **Interview:** "Why could RTM not do stateful queries in 4.1?" A model answer: "Stateful operators need a shuffle, and shuffles are stage boundaries. Until the scheduler could run producer and consumer stages concurrently and stream rows through the shuffle, a stateful query would have blocked on the barrier and lost the low latency. Spark 4.3 brought concurrent stage scheduling and a streaming shuffle, so aggregation, deduplication and JVM `transformWithState` became possible."
:::

::: check
?? Why does a stateful RTM query need more cores than a stateless one?
Source and stateful stages run concurrently, so slots are needed for both: Kafka partitions plus shuffle partitions.

?? How many cores for 10 Kafka partitions and 5 shuffle partitions?
At least 15.

?? How does `handleInputRows` differ between RTM and micro-batch?
In RTM it runs once per non-late row. In micro-batch it runs once per key per batch with that key's rows.
:::

::: resources
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · stateful support list, `transformWithState` notes and slot sizing
- Blog: [Breaking the microbatch barrier](https://www.databricks.com/blog/breaking-microbatch-barrier-architecture-apache-spark-real-time-mode) · concurrent stage scheduling and non-blocking operators
- Docs: [Spark 4.3.0 release notes](https://spark.apache.org/releases/spark-release-4-3-0.html) · the release that added stateful RTM
- Repo: [SPARK-53736 on JIRA](https://issues.apache.org/jira/browse/SPARK-53736) · the original Real-Time Mode issue
:::

### Guarantees, sizing and choosing an engine

::: plain
RTM promises that Spark counts each record once in its own books, but it cannot reach into the shop on the other side of the counter and stop it giving the same customer two receipts. What the customer ends up with depends on what the shop does with duplicates.
:::

**What is guaranteed.**

- **Processing** of state is **exactly-once**, as in micro-batch mode: after a failure, offsets and state roll back to the last commit together.
- **Delivery** depends on the sink. Offsets are committed at the end of each batch, after records have been written to the sink, so a failure mid-batch can write some records twice after replay. The built-in Kafka sink is **at-least-once**, and no exactly-once sink ships with RTM. Idempotent or transactional sinks (for example a `foreach` writer that upserts by a deterministic key) can reach exactly-once outcomes.

> **Pitfall:** A Kafka to Kafka RTM pipeline is not exactly-once end to end. Downstream consumers must deduplicate, for example on an event id carried in the record.

**Sizing checklist.**

1. One core per input partition (add shuffle partitions for stateful queries).
2. Dedicate the cluster: a single RTM query per cluster, because tasks hold their slots for the whole batch.
3. Choose the batch duration: start with the minimum recovery time you can accept, and watch p99 during commit gaps.
4. Set Kafka partitions for peak parallelism, since reader tasks are fixed to partitions and `minPartitions` is not available to split them.
5. Use RocksDB state, local SSD for state, and a fast checkpoint store, as the commit at the end of each batch still writes there.

**RTM versus the alternatives.**

| Need | Choose |
|---|---|
| Throughput, seconds to minutes of latency, any source or sink, `foreachBatch`, MERGE into tables | Micro-batch |
| Sub-second latency, Kafka in, Kafka or a service out, supported operators | Real-Time Mode |
| Millisecond latency for simple map-like jobs on a legacy setup | Continuous processing (experimental; prefer RTM) |
| Per-record event-time logic with rich timers, stream-stream joins, very low latency, many connectors | Flink |
| Lightweight processing embedded in a JVM service, no cluster | Kafka Streams |

**RTM versus Flink.** The reason to choose RTM is operational: one engine, one API, one set of skills and tooling for batch, micro-batch and low-latency streaming, with the same DataFrame code. Flink is built around continuous processing from the start. It offers a longer list of low-latency stateful features (joins between streams, per-record timers, connectors beyond Kafka) and a mature record-at-a-time runtime. The Databricks article charts RTM ahead of Flink on feature-engineering workloads but gives no numbers in the text, so treat that as a vendor claim and benchmark your own job. A fair interview answer: RTM narrows the gap for Kafka-centered stateless and aggregation workloads; Flink remains broader for complex event processing.

::: deeper
**Honest status.** RTM arrived in 4.1 for stateless queries and gained stateful operators in 4.3. The 4.3 documentation does not mark RTM experimental, but its scope is narrow and growing: one source, a short sink list, no stream-stream joins, no Python `transformWithState`, no AQE, update mode only. Plan on re-checking the guide at each upgrade, and write the allowlist errors into your runbook so a new operator in a PR is caught early by a start failure in staging.

**Monitoring.** Use the same progress reporting as other streaming queries ([Operating and tuning streaming queries](#ssops)). Watch batch duration against the trigger, the gap between batches, input rate per partition and p99 of your own end-to-end timestamp (event time to sink time). Spark's reported batch latency measures the batch, not a record, so you need an application timestamp to see record latency.

**Idempotent output.** Make the sink key deterministic: a record id carried in the Kafka key, or an upsert in the `foreach` writer. Use a table with a unique key. Where the final destination is a lakehouse table, apply MERGE in a separate micro-batch job from the output topic; see [index.html#lakehouse](index.html#lakehouse).

> **Interview:** "A payments team needs sub-second fraud scoring from Kafka with a sliding aggregate per account, and the platform is Spark. Do you recommend RTM?" A model answer: "On Spark 4.3 yes for the Kafka to Kafka path: update-mode aggregation or JVM `transformWithState` per account, with a broadcast static join for reference data. I would size cores as source partitions plus shuffle partitions, dedicate the cluster, make downstream consumers idempotent because the Kafka sink is at-least-once, and prove p99 with a load test. If we need stream-stream joins, Python state logic or a sink such as a table, I would say RTM does not cover it yet and consider Flink or a split design."
:::

::: check
?? Is Kafka to Kafka RTM exactly-once end to end?
No. Processing is exactly-once, but the Kafka sink is at-least-once, so consumers must deduplicate.

?? Why does the docs advice say one real-time query per cluster?
Tasks hold their slots for the whole batch, so additional queries compete for cores and can starve.

?? Name two reasons you might pick Flink over RTM today.
Stream-stream joins and per-record timers or richer low-latency stateful features, and a wider connector set.
:::

::: resources
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · guarantees, fault tolerance and sizing sections
- Blog: [Breaking the microbatch barrier](https://www.databricks.com/blog/breaking-microbatch-barrier-architecture-apache-spark-real-time-mode) · the vendor's comparison against Flink
- Docs: [Apache Flink documentation](https://nightlies.apache.org/flink/flink-docs-stable/) · the alternative engine
- Docs: [Kafka Streams documentation](https://kafka.apache.org/documentation/streams/) · the embedded-library option
:::

## Wrap-up

### Cheat sheet

| Item | Value |
|---|---|
| Micro-batch floor | Fixed per-batch cost (offset log, planning, scheduling, state and commit log); about 100 ms best case per the docs |
| Real-Time Mode introduced | Spark 4.1.0 (stateless), SPARK-53736 |
| Stateful RTM | Spark 4.3.0: `dropDuplicates`, aggregation, JVM `transformWithState` |
| Scala trigger | `Trigger.RealTime()` (5 minute default), `Trigger.RealTime("5 minutes")` |
| Python trigger | `.trigger(realTime="5 minutes")`, duration required |
| Minimum duration | `spark.sql.streaming.realTimeMode.minBatchDuration`, 5000 ms |
| Output mode | `update` only |
| Checkpoint | `checkpointLocation` required |
| Source | Kafka only, one reader task per partition, no `minPartitions` |
| Sinks | Kafka, foreach, console, memory; no `foreachBatch` |
| Duration meaning | Checkpoint interval, not the per-record latency |
| Slots | Partitions (+ shuffle partitions if stateful), e.g. 10 + 5 = 15 cores |
| Processing guarantee | Exactly-once for state |
| Delivery guarantee | Sink dependent; Kafka sink at-least-once |
| State store | RocksDB, checkpoint format v2 (soft defaults) |
| Not supported | Stream-stream joins, `flatMapGroupsWithState`, session windows, AQE, range partitioning, Python `transformWithState` |
| Start-time errors | `OPERATOR_OR_SINK_NOT_IN_ALLOWLIST`, `INPUT_STREAM_NOT_SUPPORTED`, `SINK_NOT_SUPPORTED` |
| Continuous processing | Spark 2.3, experimental, map-like only, at-least-once, superseded by RTM |

### Practice

::: try
**1. Explain why a 10 ms processing-time trigger does not give 10 ms latency, and what to change.**
:::

?? Answer to 1
Each batch pays a fixed cost: offset log write, planning, task serialization and launch, and commit log write (plus state commit if stateful). When that cost exceeds the interval, batches queue and latency rises. The fix is to stop paying the cost per record: use Real-Time Mode, where long-running tasks process records on arrival and commit once per long batch (5 seconds or more).

::: try
**2. A team starts an RTM query and gets `INVALID_STREAMING_REAL_TIME_MODE_TRIGGER_INTERVAL`. Which setting, and what is the fix?**
:::

?? Answer to 2
The trigger duration is below `spark.sql.streaming.realTimeMode.minBatchDuration` (5000 ms by default). Use a duration of at least 5 seconds. Choose it as a checkpoint interval: shorter means finer recovery but more commit gaps.

::: try
**3. Size a cluster for an RTM aggregation reading a 12-partition topic with `spark.sql.shuffle.partitions` set to 8, and say what else you decide.**
:::

?? Answer to 3
At least 20 cores (12 source tasks plus 8 stateful tasks), with the cluster dedicated to this one query. Also decide the batch duration (recovery against commit gaps), use RocksDB state with a fast checkpoint store, and make the downstream consumer idempotent because the Kafka sink is at-least-once.

::: try
**4. Production task: write a Kafka to Kafka RTM query that filters payments over 10000 and outputs JSON keyed by account.**
:::

?? A solution to 4
Needs `spark-sql-kafka-0-10` on the classpath; the snippet was compile-checked only, as no broker is available.

```python
from pyspark.sql import SparkSession, functions as F
spark = SparkSession.builder.getOrCreate()
schema = "account_id STRING, amount DOUBLE"
(spark.readStream.format("kafka")
    .option("kafka.bootstrap.servers", "broker:9092").option("subscribe", "payments").load()
    .select(F.from_json(F.col("value").cast("string"), schema).alias("p")).select("p.*")
    .filter("amount > 10000")
    .selectExpr("account_id AS key", "to_json(struct(*)) AS value")
  .writeStream.format("kafka")
    .option("kafka.bootstrap.servers", "broker:9092").option("topic", "large-payments")
    .option("checkpointLocation", "/chk/large_payments")
    .outputMode("update")
    .trigger(realTime="5 minutes")
    .start())
```

::: try
**5. Interview: a PM asks for exactly-once alerts at under 200 ms from a Kafka stream. What do you say?**
:::

?? Answer to 5
RTM can process Kafka input within the target if the operators are in the supported list, with sizing and a load test. Exactly-once end to end is not provided by the Kafka sink, which is at-least-once, so alerts must carry a deterministic id and the consumer or an idempotent `foreach` sink must deduplicate. If the design needs stream-stream joins or Python state logic, the answer is that RTM does not cover them yet.

### What comes next

The next section, [Operating and tuning streaming queries](#ssops), covers the day-to-day side of every streaming mode: reading progress metrics, backpressure and rate limits, state size and checkpoint growth, restarts and upgrades, and the tuning knobs for micro-batch queries. Several ideas from this section carry over there: batch duration against processing time, slot arithmetic and idempotent sinks.
