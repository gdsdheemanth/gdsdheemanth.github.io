This section is for engineers who already write DataFrame jobs and now need the model behind Structured Streaming well enough to design, tune and defend a streaming pipeline in an interview. It assumes the batch engine from [Execution model and scheduling](#sched) (jobs, stages and tasks), the plan machinery from [Catalyst and the query lifecycle](#catalyst), and the Kafka basics in the Kafka part of this course. It also leans on the failure vocabulary from [Incident drills: failure scenarios to rehearse](#incidents), because most streaming incidents are failures of the loop described here.

**What you will be able to do afterwards**

- Explain the "unbounded table" model and say what incremental execution means for the plan, the state and the output.
- Name the six decisions every query needs (source, transformations, sink, output mode, trigger, checkpoint location) and choose each one for a given workload.
- Walk through one micro-batch and say what the offsets log, the commits log and the state store each guarantee, and what a restart does with them.
- Pick a trigger (default, `processingTime`, `availableNow`, `realTime`) and an output mode, and know which combinations Spark refuses.
- Place Structured Streaming against Lambda and Kappa designs, Flink and Kafka Streams, and explain Flink's barrier-based checkpoints well enough to compare them.

**The mental model.** A stream is a table that only ever gets appended to. A streaming query is an ordinary DataFrame query over that table. Spark does not re-run it over everything: each trigger it picks a slice of new input, plans the *incremental* version of the query for that slice, runs it as a normal batch job and merges the result into the sink. Three small pieces of durable state make this safe: a log of which input range each batch took, a log of which batches finished, and, for aggregations and joins, a versioned state store. Everything else (modes, triggers, sources, sinks) is a choice about how often to run the loop and where its edges are.

[[fig:ssTable]]

[[fig:ssModel]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The model and the loop

The first group is the core of the engine. It starts with the model and a complete first query, then turns to the edges of a query (sources and sinks), the two knobs that shape its behaviour (output mode and trigger), and finally the loop that runs underneath and the handle you use to manage it. By the end you should be able to read any streaming job and say what happens on every trigger.

### A stream as an unbounded table

::: plain
Think of a ledger that clerks keep adding lines to all day. A batch report is a clerk who sits down at closing time, reads the whole ledger and writes a summary. A streaming query is a clerk who keeps a running summary and, every few minutes, reads only the new lines and updates it. The summary looks identical; the work done is proportional to what is new.
:::

**What it is.** Structured Streaming treats a live data source as an **input table** whose rows only grow. You write a DataFrame or SQL query against it exactly as you would against a static table. Spark turns that logical query into an **incremental** one: for each trigger it plans the work needed to move the result from "everything up to offset N" to "everything up to offset M", reading only the rows between N and M plus whatever state the operators keep. The **result table** is conceptually the answer you would get by running the query on the whole input so far. What reaches the sink depends on the output mode (next topics).

**Why this design.** The older DStream API made you reason in terms of micro-batches of RDDs and left state, late data and recovery to you. Structured Streaming moved those into the engine: the same Catalyst optimiser and Tungsten execution as batch, the same DataFrame operators, and a checkpoint that makes restarts deterministic. The practical payoff is that most batch code ports with the source and sink swapped, and that you reason about *results* ("what is the count per window?") rather than about mechanics ("which RDD holds what?"). The SIGMOD 2018 paper lists the design goals: one API for batch and streaming, exactly-once prefix-consistent results, and operational features such as upgrades and rollbacks.

**A complete first query.** The pieces below are the six decisions. Each is a separate topic later in this section.

```python
from pyspark.sql import functions as F

events = (spark.readStream.format("kafka")
          .option("kafka.bootstrap.servers", "broker:9092")
          .option("subscribe", "clicks")
          .option("startingOffsets", "latest")
          .load())

clicks = (events
  .select(F.from_json(F.col("value").cast("string"),
          "user_id STRING, page STRING, ts TIMESTAMP").alias("e"))
  .select("e.*"))

per_page = (clicks
  .withWatermark("ts", "10 minutes")
  .groupBy(F.window("ts", "5 minutes"), "page")
  .count())

query = (per_page.writeStream
  .format("delta")                         # or parquet, kafka, foreachBatch...
  .outputMode("append")
  .option("checkpointLocation", "s3a://chk/clicks_per_page/")
  .trigger(processingTime="1 minute")
  .start("s3a://lake/clicks_per_page/"))
```

This snippet needs the `spark-sql-kafka-0-10` package and a broker, so it is only syntax-checked here. Read it as a checklist: a **source** (`readStream`), **transformations** (the normal DataFrame API), a **sink** (`writeStream.format`), an **output mode**, a **trigger** and a **checkpoint location**. A production query needs all six decided on purpose. The defaults (append mode where the plan allows it, a trigger that runs as fast as possible, no checkpoint at all for the console and memory sinks) are fine for demos and wrong for most production jobs.

**What changes in a plan.** The streaming plan shows `StreamingRelation` leaves where a batch plan shows scans, and stateful operators such as `StateStoreSave` and `StateStoreRestore` (or the newer transform-with-state operators) where a batch plan shows a plain aggregate. Several batch operations are refused on a stream because they cannot be computed incrementally: a global `sort` outside complete mode, `limit` in most positions, and actions such as `show()` or `count()` that need the whole input. Spark raises an `AnalysisException` at `start()` rather than failing later.

> **Pitfall:** Starting a streaming query does not block. `start()` returns a `StreamingQuery` and the work happens in the background on the driver's threads. A script that ends right after `start()` ends the application. Use `query.awaitTermination()` (or `spark.streams.awaitAnyTermination()` with several queries) to keep the driver alive.

::: deeper
**Incremental execution inside the engine.** A micro-batch query is represented by `MicroBatchExecution`. For every batch it takes the logical plan, replaces each `StreamingRelation` with a batch relation bound to the offset range chosen for this batch, runs the usual optimiser and planner on the result, and executes it as a normal job. Stateful operators carry the state across batches through the state store, keyed by the operator's grouping key; that is how a `count` can be correct without rereading history. Because the per-batch plan is just a batch plan, adaptive query execution and the other optimisations from [Adaptive Query Execution (AQE)](#aqe) apply to the micro-batch where the operators allow it, and the Spark UI shows each batch as ordinary jobs.

**Prefix integrity.** The guarantee in the SIGMOD paper is that the output is always equal to running the batch query on some *prefix* of the input. Two things make that hold: the planned offset range is written down before processing, and a source must be replayable, meaning it can return the same rows for the same range. That is why Kafka, files and table formats are fine as sources and a raw socket is not.

> **Interview:** "What is the core idea of Structured Streaming?" Model answer: "A stream is an unbounded table, and the query is a normal DataFrame query that the engine runs incrementally. Each trigger it plans work for only the new rows, using a state store for operators that need history, and writes the result according to the output mode. The offsets and commits logs in the checkpoint make each batch replayable, so the output equals the batch result for some prefix of the input. That prefix guarantee is the engine's contract; end-to-end exactly-once additionally needs an idempotent or transactional sink."
:::

::: check
?? What are the six decisions every streaming query needs?
Source, transformations, sink, output mode, trigger and checkpoint location.

?? Why can the same code often run as batch and as streaming?
Both use the same DataFrame operators and Catalyst planner. The streaming engine plans an incremental version of the query for each slice of new input and keeps state for operators that need history.

?? Why does a script that calls `start()` and nothing else exit immediately?
`start()` returns a `StreamingQuery` handle and the query runs in the background. Without `awaitTermination()` the driver reaches the end of the script and the application stops.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · the model, operations and guarantees in the official guide
- Docs: [Getting started](https://spark.apache.org/docs/latest/streaming/getting-started.html) · the word-count example that introduces the unbounded table
- Paper: [Structured Streaming (SIGMOD 2018)](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · design goals, prefix integrity and the execution model
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · class-level walk-through of `MicroBatchExecution` and friends
:::

### Sources and sinks

::: plain
A source is the loading dock where new goods arrive, and the dock must keep a numbered list so that if a delivery is mishandled, the same goods can be fetched again by number. A sink is the shop shelf you stock. A good shelf either accepts a stock-take by batch number (so stocking the same batch twice changes nothing) or lets you check it in as one unit that either happens fully or not at all.
:::

**Sources.** A source must be *replayable*: given an offset range, it returns the same rows again. That is what lets Spark recover a failed batch. The supported sources fall into three groups.

| Source | Offsets are | Notes |
|---|---|---|
| Kafka | topic, partition, offset | The main production source; needs the `spark-sql-kafka-0-10` package. |
| Files (`readStream.parquet/json/csv/orc/text/xml`) | the set of files seen so far | Needs an explicit schema (or schema inference turned on); watches a directory. |
| Table formats (Delta, Iceberg) | table snapshots or commits | Read a table's new commits as a stream; see [lakehouse formats](index.html#lakehouse). |
| Rate | a counter | Generates `timestamp` and `value` at `rowsPerSecond`; for load tests and demos. |
| Socket | none (not replayable) | Demos only. |
| Python data source | whatever your reader returns | Write a source in Python (a `DataSource` and a stream reader that reports offsets) when no connector exists. |

The installed `DataStreamReader` also has `table()` and `changes()` methods for reading a catalog table or its change feed as a stream, plus a `name()` method that gives a source a stable name (see the Go deeper block).

**File source options that matter.** `maxFilesPerTrigger` caps how many new files one batch takes, which bounds batch size and is the main rate-limiting lever for files. `latestFirst` processes the newest files first, useful when catching up a large backlog where recent data matters most. `maxFileAge` ignores files older than the threshold relative to the newest file seen. `cleanSource` set to `archive` or `delete` moves or removes files once processed, which keeps the directory listing short. A very large directory makes each listing slow, so archiving or partitioning the landing zone is a real operational concern.

**Sinks.** What you can promise about the output depends on the sink.

| Sink | Delivery | Notes |
|---|---|---|
| File sink (Parquet, ORC, JSON, CSV) | exactly-once | Tracks committed files in `_spark_metadata`; readers that honour it see only committed files. Append mode only. |
| Delta, Iceberg tables | exactly-once | Transactional commit per batch; see [lakehouse formats](index.html#lakehouse). |
| Kafka | at-least-once | Duplicates are possible after a retry; deduplicate downstream or use an idempotent key. |
| `foreachBatch` | as strong as you make it | Hands you each micro-batch as a normal DataFrame plus a `batch_id`. |
| `foreach` | as strong as you make it | A row-by-row writer with `open`, `process`, `close`. |
| Console, memory | none | Debugging and tests only. The memory sink collects results on the driver. |

**`foreachBatch` is the escape hatch.** It gives a stream access to every batch writer, to `MERGE`, to several sinks, and to custom side effects. Because a failed batch is replayed with the same `batch_id`, an idempotent write keyed by that id is safe. The short example below writes each batch to its own directory, so a replay overwrites exactly what the failed attempt left behind. It ran on PySpark 4.3.0 with the `rate` source.

```python
def write_batch(batch_df, batch_id):
    (batch_df.write.mode("overwrite")
        .parquet(f"out/ticks/batch_id={batch_id}"))   # replay overwrites

q = (spark.readStream.format("rate").option("rowsPerSecond", 50).load()
     .writeStream.foreachBatch(write_batch)
     .option("checkpointLocation", "chk/ticks")
     .trigger(processingTime="1 second").start())
```

> **Pitfall:** In `foreachBatch` the batch DataFrame is recomputed for every action. If you write it to two places, call `batch_df.persist()` first and `unpersist()` at the end, otherwise the source is read twice and non-deterministic columns (`rand()`, `current_timestamp()`) can differ between the copies.

> **Tip:** For a MERGE sink, deduplicate inside the batch first (keep the latest row per key), then `MERGE` on the key. The statement is idempotent on replay, and the source of duplicates (replays, Kafka retries) is absorbed.

::: deeper
**Source naming and evolution.** `DataStreamReader.name()` gives a streaming source a stable name; its docstring on 4.3.0 says it identifies the source in checkpoint metadata and enables stable checkpoint locations for source evolution. It is gated: with the default configuration, naming a source raises `STREAMING_QUERY_EVOLUTION_ERROR.SOURCE_NAMING_NOT_SUPPORTED` and tells you to set `spark.sql.streaming.queryEvolution.enableSourceEvolution` to `true`. Once the flag is on, **every** source in the query must be named, otherwise Spark raises `STREAMING_QUERY_EVOLUTION_ERROR.UNNAMED_STREAMING_SOURCES_WITH_ENFORCEMENT`. Named sources are stored under `sources/<name>/` in the checkpoint instead of positional numbers `sources/0`, `sources/1`. The reason is evolution: if you add, remove or reorder a source (a second Kafka topic, say), positional numbering would attach the old offsets to the wrong source. The `DataStreamWriter` on 4.3.0 has no equivalent `name()` method.

**How file discovery works.** `FileStreamSource` lists the input path each trigger, filters out files already recorded in its log under `sources/`, and orders what remains (oldest first unless `latestFirst`). The log grows with the number of files, which is why `maxFileAge`, `cleanSource` and compaction settings exist. On object stores listing cost matters; Spark's file source is not a notification-based source.

**The file sink's metadata log.** Data files plus `_spark_metadata` give exactly-once: a batch's files are listed in the log only after it commits. Reading the directory with a plain batch reader still works, and Spark's own readers consult the log, but other engines that just list the directory may see files from a batch that later failed.

**Kafka sink semantics.** Writing to Kafka uses the producer with retries. A retried send may duplicate a record, so the sink is at-least-once. If consumers need uniqueness, include a deterministic key and deduplicate downstream; the end-to-end story is in the exactly-once section.

> **Interview:** "Which sinks are exactly-once and why?" Model answer: "The file sink and transactional table formats. For files, Spark records the files of each batch in `_spark_metadata` only on commit, so a replayed batch overwrites rather than duplicates. For Delta and Iceberg, the batch is one atomic table commit, and the commit carries the batch id so a replay is detected. Kafka is at-least-once. `foreachBatch` is only as good as your write: key it by batch id or make it an idempotent MERGE."
:::

::: check
?? Why must a streaming source be replayable?
Recovery re-runs a failed batch with the same offset range. The source has to return the same rows for that range again, which is why Kafka, files and table formats work and a raw socket does not.

?? Which sinks give exactly-once output out of the box?
The file sink (via its `_spark_metadata` log) and transactional table formats such as Delta and Iceberg. Kafka is at-least-once. `foreachBatch` is as strong as the write you put in it.

?? You write each micro-batch to two tables in `foreachBatch`. What goes wrong without `persist()`?
Each write recomputes the batch DataFrame, so the source is read twice and non-deterministic expressions can produce different values in the two tables.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · input sources, output sinks and `foreachBatch` sections
- Docs: [Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source and sink options, offsets and the producer settings
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · `FileStreamSource`, `FileStreamSink`, `KafkaSource` and the `Sink` contracts
- Docs: [Python Data Source API](https://spark.apache.org/docs/latest/api/python/tutorial/sql/python_data_source.html) · writing a custom streaming source and sink in Python
:::

### Output modes and triggers

::: plain
Output mode answers "what do I hand over each time?": only the new finished lines, the lines that changed, or the whole ledger. The trigger answers "how often do I check for news?": constantly, on a fixed schedule, or once to clear the backlog and then go home.
:::

**Output modes.** The mode controls which rows of the result table are written to the sink at the end of each trigger.

| Mode | Writes each trigger | Allowed for | Typical sink |
|---|---|---|---|
| Append | Only rows that will never change again | Queries with no aggregation; aggregations only with a watermark (windowed, once the window closes) | Files, Delta, Kafka |
| Update | Rows that changed in this trigger | Aggregations; also non-aggregating queries (then it behaves like append) | Dashboards, upsert sinks, `foreachBatch` |
| Complete | The entire result table, every trigger | Aggregations only | Small summary tables |

Append for an aggregation needs a watermark because Spark must know when a window is final. Without one it never knows no more data will arrive for a window, so it cannot emit it. On 4.3.0, appending an aggregation without a watermark fails at `start()` with `STREAMING_OUTPUT_MODE.UNSUPPORTED_OPERATION` ("not supported for streaming aggregations without watermark"). Complete mode keeps the whole result in state forever and rewrites it each trigger, so it only suits aggregates with a small, bounded number of keys. Update mode with a watermark lets state for finished windows be dropped, as covered in [Event time, watermarks and windows](#eventtime).

**Triggers.** The trigger says when a micro-batch starts.

| Trigger | Behaviour | Use |
|---|---|---|
| Default | Next batch starts as soon as the previous one ends (and data exists) | Lowest micro-batch latency; can create many small files |
| `processingTime="1 minute"` | A batch per interval; a late batch starts right away, then the schedule resumes | Predictable cost and file counts |
| `availableNow=True` | Process everything available now, in as many batches as the rate limits imply, then stop | Scheduled incremental jobs; replaces `once` |
| `realTime="5 seconds"` | Long-running batches with records processed as they arrive | Sub-second latency use cases |
| `continuous="1 second"` | Legacy experimental continuous processing | Avoid |

[[fig:ssbasics_triggers]]

**`availableNow` is the pattern to know.** Run it from a scheduler (Airflow, a cron job, a Kubernetes CronJob). Each run reads what arrived since the last checkpoint, processes it with exactly-once bookkeeping and stops, so you pay for compute only while it runs, yet you keep incremental processing, schema checks and replay safety. The older `once` trigger took the whole backlog as a single batch, which can be too large; `availableNow` respects `maxFilesPerTrigger` and `maxOffsetsPerTrigger`, so the backlog is split. It also honours the rate limits on Kafka and file sources. The example runs on 4.3.0: 60 rows in 6 files with `maxFilesPerTrigger=2` and a grouped count.

```python
src = (spark.readStream.schema("id LONG, k LONG")
       .option("maxFilesPerTrigger", 2).json("data"))
q = (src.groupBy("k").count().writeStream.queryName("cnt")
     .format("memory").outputMode("update")
     .option("checkpointLocation", "chk1").trigger(availableNow=True).start())
q.awaitTermination()
# 3 batches, input rows per batch: [20, 19, 21]; each key ends at count 20
```

Update mode emitted nine result rows in total (three keys, once per batch) and the final count for every key was 20. Running the same query again with the same checkpoint and no new files processes nothing and stops.

> **Tip:** Use `availableNow` for anything that does not need results within seconds. Hourly or nightly is typical, and the cluster can be released between runs.

> **Pitfall:** Only one trigger can be set. A tiny `processingTime` interval does not give lower latency than the default trigger and mostly adds idle polling. If batches take longer than the interval, they run back to back and the lag grows; the fix is capacity, a lower rate limit or a larger interval, not a smaller interval.

::: deeper
**Real-Time Mode.** `trigger(realTime=...)` exists in the installed `DataStreamWriter.trigger` signature on 4.3.0, described as "a batch duration" for a real-time mode query. Unlike the default micro-batch trigger, which plans a batch, runs it to completion and plans the next, real-time mode keeps long-running tasks that read and process records as they arrive. It is intended for latencies in the sub-second range where micro-batch scheduling overhead is the bottleneck. Because it changes the execution model, it supports only a subset of sources, sinks, operators and output modes; read the current Real-Time Mode page of the programming guide before committing to it, and test the exact query you need.

**Continuous processing.** The older `continuous` trigger was an experimental design using long-running tasks and epoch markers, with at-least-once output and a limited operator set. It never became the mainstream path and is not recommended; the practical choices are micro-batch and, where it fits, real-time mode.

**What `availableNow` needs from a source.** The source must support the `SupportsTriggerAvailableNow` contract: at the start of the query it captures an end offset ("the latest at this moment") so that data arriving during the run does not extend it. File, Kafka and table-format sources implement it. A source that does not falls back with a warning to a single batch.

**Trigger drift.** A `processingTime` trigger fires on interval boundaries. If a batch overruns, the next one starts immediately and then the cadence returns to the boundaries; Spark does not run overlapping batches. Latency is therefore at least batch duration plus the wait for the boundary, which is why the `lastProgress` fields `triggerExecution` and `inputRowsPerSecond` versus `processedRowsPerSecond` are the first place to look when a query lags.

> **Interview:** "Hourly job, minutes of acceptable latency, one team owns a 24/7 cluster. What trigger?" Model answer: "`availableNow` on a schedule, with a rate limit such as `maxOffsetsPerTrigger` so a large backlog splits into bounded batches. It gives incremental processing and the same exactly-once recovery as a long-running query, and the cluster is only up while the job runs. A `processingTime` trigger on a permanent cluster is only justified when I need results in seconds or minutes continuously."
:::

::: check
?? Why does append mode require a watermark for a windowed aggregation?
Append writes a row only once it is final. Without a watermark Spark never knows a window is complete, so it could never emit it.

?? When would you use `availableNow`?
For scheduled incremental processing: run, process everything new with exactly-once bookkeeping, and stop, without an always-on cluster. It replaces `once` because it splits the backlog into several batches.

?? A query uses `processingTime="10 seconds"` but each batch takes 25 seconds. What happens, and what do you change?
Batches run back to back with no idle time and the lag grows. Add capacity, reduce the per-batch work or rate limit, or accept a larger interval; shrinking the interval changes nothing.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · output modes, triggers and supported combinations
- Blog: [Spark Internals stories: Trigger types](https://vinodkc.github.io/sparklearning/ss/trigger_types.html) · how each trigger drives the execution loop
- Book: [The Internals of Spark Structured Streaming: Trigger.AvailableNow](https://books.japila.pl/spark-structured-streaming-internals/SupportsTriggerAvailableNow/) · the source contract behind `availableNow`
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · limits and supported operations for the `realTime` trigger
:::

### The micro-batch loop and managing queries

::: plain
Picture a courier who, before leaving the depot, writes on a whiteboard "taking parcels 100 to 160". When back, they tick a second board "done". If the courier collapses midway, the replacement reads the boards: parcels 100 to 160 were announced but not ticked, so they take exactly those again. Nobody has to guess.
:::

**The loop, step by step.** The driver runs `MicroBatchExecution` on a dedicated thread. For each trigger:

1. Ask every source for its latest available offsets (for Kafka, the latest offset per partition, capped by `maxOffsetsPerTrigger`).
2. Write the planned offset range for this batch to the **offsets log** in the checkpoint (a write-ahead log), before processing anything.
3. Run the batch as a normal Spark job: the query over just the new data, plus the stored **state** for stateful operators, which is read from and committed to the state store.
4. Write results to the sink.
5. Write an entry to the **commits log**.

[[fig:ssbasics_loop]]

**Recovery rules.** On restart Spark reads the checkpoint. If the highest batch has an offsets entry but no commit entry, the batch was planned and maybe partly written: it is re-run with exactly the same offsets. If every planned batch has a commit, the next batch starts from the last committed end offsets. That determinism is why output is reproducible. A crash after the sink write but before the commit means the sink sees that batch twice, so the sink must be idempotent or transactional. The checkpoint also holds `metadata` (the query id), `sources/` (per-source state such as file logs) and `state/` (state-store files per operator and partition). On the run above, the checkpoint contained `commits`, `metadata`, `offsets`, `sources` and `state`, with entries `0`, `1` and `2` in `offsets` and `commits` for the three batches.

**The handle.** `readStream` builds a streaming DataFrame, `writeStream` builds a `DataStreamWriter`, and `start()` launches the query and returns a `StreamingQuery`.

| Call | What it tells you |
|---|---|
| `query.status` | Whether the trigger is active and whether data is available |
| `query.lastProgress`, `recentProgress` | Per-batch metrics: `batchId`, `numInputRows`, input and processed rows per second, `durationMs`, `stateOperators`, per-source offsets |
| `query.awaitTermination()` | Block until the query stops or fails; re-raises the failure |
| `query.stop()` | Stop the query; the checkpoint remains |
| `spark.streams.active` | Queries running in this session |
| `spark.streams.awaitAnyTermination()` | Block until any query terminates |

A query's `id` is stored in the checkpoint's `metadata` file and stays the same across restarts from that checkpoint; its `runId` changes on every start. On 4.3.0 a second run of the query above with the same checkpoint kept `id` and produced a different `runId`. Use `id` to correlate metrics across restarts and `runId` to tell one process lifetime from another.

> **Pitfall:** Two queries must never share a checkpoint location, and a query must not change in ways that invalidate its saved state (new grouping keys, a different number of shuffle partitions for a stateful operator). The first leads to corruption or errors, the second to failures on restart. Changing the query logic safely is covered in the checkpoint and recovery sections.

> **Tip:** When a query fails, `awaitTermination()` raises a `StreamingQueryException` with the cause. In a long-lived driver, wrap it and decide on a restart policy in an external supervisor (Kubernetes restarts the pod, the scheduler retries the job); an in-process retry loop around a half-broken session is hard to reason about.

::: deeper
**Why the write-ahead log comes first.** Logging the offsets before processing makes the batch boundary durable. If offsets were logged only after processing, a crash would lose the information needed to replay the same rows, and a restart might form different batches, breaking determinism for non-idempotent sinks. The offsets log is the "commit of intent"; the commits log is the "commit of completion".

**State and checkpoints.** For stateful operators, each batch writes a new version of its state (delta files, periodically compacted into snapshots) to the state store, and the version is tied to the batch id. On recovery Spark loads the version matching the last committed batch, so state and output stay aligned. The pluggable state store provider (the default is in-memory with HDFS-compatible files, RocksDB is the usual large-state choice) is covered in the state sections.

**Where the time goes.** `lastProgress.durationMs` splits a batch into phases such as `addBatch` (running the job), `getBatch`, `latestOffset`, `queryPlanning`, `walCommit` (writing the offsets log) and `commitOffsets`, plus `triggerExecution` as the total. Slow `walCommit` points at checkpoint storage latency (an object store without fast listing, for example); slow `latestOffset` points at the source; slow `addBatch` is the actual work. Compare `inputRowsPerSecond` (arrival) with `processedRowsPerSecond` (capacity): if arrival exceeds capacity the query falls behind.

**Failure modes you can name.** (1) Driver loss: the loop dies with the driver; a restart with the same checkpoint resumes. (2) Executor loss during a batch: normal task retry inside the batch; the loop does not notice. (3) Sink failure: the batch fails, the query stops with the exception, a restart replays it. (4) Checkpoint storage unavailable: the query fails because the WAL write fails. The logs, not the data, decide recovery, which is why the checkpoint location needs durable, consistent storage (HDFS or an S3-compatible store; the exactly-once section covers object-store consistency).

> **Interview:** "Walk me through what happens if the driver dies mid-batch." Model answer: "On restart Spark reads the checkpoint. The offsets log has an entry for batch N and the commits log does not, so batch N is re-planned with the same offset range, state is loaded at version N minus one, and the batch re-runs. Output is identical to the first attempt for deterministic logic. Whether the sink sees duplicates depends on how far the first attempt got, so the sink must be idempotent or transactional, which is true of the file sink and table formats, and is something I implement myself with a batch-id keyed write in `foreachBatch`."
:::

::: check
?? What happens if the query crashes after writing to the sink but before writing the commits log?
On restart Spark re-runs that batch with the same offsets, so the sink receives it again. The sink must be idempotent or transactional to avoid duplicates.

?? What is the difference between a query's `id` and its `runId`?
`id` is persistent across restarts from the same checkpoint. `runId` is new for every start of the query.

?? Why is the offsets log written before the batch runs?
So the batch boundary is durable. A restart can then replay exactly the same range instead of forming different batches.
:::

::: resources
- Blog: [Spark Internals stories: The micro-batch engine](https://vinodkc.github.io/sparklearning/ss/micro_batch_engine.html) · a readable tour of the execution loop
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · `MicroBatchExecution`, `OffsetSeqLog`, `CommitLog`
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · recovering from failures with checkpointing and monitoring queries
- Repo: [Spark source: sql/core/.../execution/streaming](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming) · the engine code
:::

## Streaming in context

The second group steps back. The first topic places streaming next to batch (time, latency, architectures) and next to the other engines you will be compared with. The second explains how Flink makes the same guarantees with a very different mechanism, because interviewers use that contrast to test whether you understand Spark's choices rather than just its API.

### Batch, streaming and where Spark fits

::: plain
Batch is a monthly bank statement: accurate, complete, but a month old. Streaming is the live balance in the app: instant, but it has to cope with a payment that shows up a day late. The real work in streaming is deciding how late is too late, and how much speed you will trade for cost.
:::

**Three clocks.** **Event time** is when something happened, stamped in the record by the device or service. **Ingestion time** is when the system first received it, for example the Kafka log append time. **Processing time** is when Spark computes it. Mobile apps buffer events offline, networks reorder messages and consumers restart, so event time and processing time drift apart by an unbounded and varying lag. Analytics that must reflect reality (sessions, per-hour revenue) aggregate by event time and use **watermarks** to bound how long to wait for late data; analytics that only care about freshness of the pipeline can use processing time. The mechanics are in [Event time, watermarks and windows](#eventtime).

**Latency versus throughput.** A micro-batch pays a fixed cost per trigger: planning, scheduling tasks, reading and writing the checkpoint logs and committing to the sink. Large batches amortise that cost and raise throughput but delay results; tiny batches lower latency, increase overhead and produce many small files (see [Small files and storage layout](#smallfiles)). The usual operating range for micro-batch is seconds to minutes; a sub-second target is where real-time mode, Flink or Kafka Streams enter the picture. Sink cost often dominates: a file sink with a one-second trigger makes thousands of tiny files, a Delta sink makes a commit per batch.

**Lambda and Kappa.** **Lambda** runs two paths: a batch layer that recomputes accurate results over all data and a speed layer that gives fast approximate ones, merged at query time. It works but means two codebases that must agree. **Kappa** keeps one streaming path and reprocesses by replaying the log from the beginning with the new code. Structured Streaming plus a lakehouse table is the pragmatic middle: one DataFrame codebase, streaming for incremental freshness, `availableNow` or ordinary batch for backfills against the same tables. Kappa's weak spot is the cost and retention of the log; Lambda's is duplicate logic.

**Choosing an engine.**

| Engine | Strong at | Trade-off |
|---|---|---|
| Spark Structured Streaming | Unified batch and streaming, lakehouse sinks, SQL, ML, large throughput | Micro-batch latency floor of roughly a second or more (real-time mode lowers it); fewer low-level state and timer primitives than Flink |
| Flink | Per-record processing, very low latency, rich state and timers, event-time control | Separate batch story and ecosystem; more operational knowledge to run |
| Kafka Streams | A library inside your service, no cluster, Kafka-to-Kafka with exactly-once | Only Kafka in and out; scale is tied to topic partitions |

**No reactive backpressure.** Structured Streaming pulls data at its own pace, so there is no push-back signal to the source. DStreams had `spark.streaming.backpressure.enabled`; Structured Streaming does not. Instead you bound each batch with rate limits: `maxOffsetsPerTrigger` for Kafka, `maxFilesPerTrigger` for files. If the query cannot keep up, lag accumulates in Kafka (visible as growing offsets behind) rather than overloading Spark, which is the intended design: the durable log is the buffer.

> **Pitfall:** Choosing the engine from latency alone. Many "real-time" requirements are satisfied by a one-minute micro-batch into a table. Ask what a human or downstream system does with the answer and how stale it may be before paying for per-record processing.

[[fig:ssbasics_barriers]]

::: deeper
**Why micro-batch was chosen.** The SIGMOD paper explains that the micro-batch model reuses the batch engine's fault tolerance and optimisations: a failed batch is just retried tasks, stragglers are handled by speculation, and the scheduler can use dynamic allocation between batches. The cost is the per-batch scheduling floor. Real-Time Mode attacks that floor by keeping tasks alive, trading simpler recovery for lower latency.

**Capacity planning.** For a Kafka source, steady-state batch size is `arrival rate x trigger interval`, capped by `maxOffsetsPerTrigger`. For the query to be stable, `processedRowsPerSecond` must exceed the arrival rate with headroom for spikes; otherwise batch duration grows past the trigger and lag compounds. After downtime, expect a catch-up burst: the first batches are limited by the rate limit, so set it to what the cluster can process within the trigger interval, not to "unlimited".

**State and time are the real limits.** Latency is rarely the hard problem. Unbounded state (no watermark, high-cardinality keys) and late-data policy are. Those, not the trigger, decide whether a long-running query survives a year in production.

**Table formats.** Streaming reads from Delta and Iceberg tables use snapshots rather than a message log, so replay depends on snapshot retention. Retention policy (log retention for Kafka, snapshot expiry for tables) bounds how far back a Kappa-style replay can go.

> **Interview:** "Spark Streaming, Flink or Kafka Streams for a new pipeline?" Model answer: "Start from requirements. If results can be seconds to minutes stale and the sink is a lakehouse table, Structured Streaming: one codebase for streaming and backfill, mature SQL and operations. If I need millisecond latency, custom timers or complex per-key event-time logic, Flink. If it is a Kafka-to-Kafka service owned by an application team and I do not want a cluster, Kafka Streams. I would also check team skills and the existing platform, since operating the engine is most of the cost."
:::

::: check
?? What is the difference between event time, ingestion time and processing time?
Event time is when the event happened (a field in the record), ingestion time is when the system received it, and processing time is when Spark computes it. Correct analytics use event time.

?? Why does Structured Streaming have no reactive backpressure, and what replaces it?
It pulls from replayable sources at its own pace, so there is no push to slow down. Per-trigger rate limits such as `maxOffsetsPerTrigger` and `maxFilesPerTrigger` bound batch size, and lag stays in the durable log.

?? Compare Lambda and Kappa.
Lambda keeps separate batch and speed layers and merges them; Kappa keeps one streaming path and reprocesses by replaying the log. A table format with streaming plus batch backfill is a common compromise.
:::

::: resources
- Paper: [Structured Streaming (SIGMOD 2018)](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · why micro-batch, and the comparison with other designs
- Book: Streaming Systems by Akidau, Chernyak and Lax · the standard text on event time, watermarks and triggers
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · rate limits and performance considerations
- Docs: [Kafka Streams](https://kafka.apache.org/documentation/streams/) · the library model to compare against
:::

### Flink concepts interviewers compare against

::: plain
Imagine a relay of workers passing parcels down a line. To take a consistent snapshot without stopping the line, the supervisor puts a coloured flag in each lane. When a worker sees the flag, they note down where they are and pass the flag on. Every parcel before the flag is counted in this snapshot; every parcel after it belongs to the next one.
:::

**Checkpoint barriers.** Flink's fault tolerance follows the Chandy-Lamport idea, adapted to dataflows (the paper "Lightweight Asynchronous Snapshots for Distributed Dataflows"). The coordinator injects a numbered **barrier** into every source. A barrier flows with the records. When an operator receives barrier *n* on an input it knows all earlier records on that input are in checkpoint *n*. If the operator has several inputs it **aligns**: it holds back the inputs whose barrier arrived early until the barrier arrives on all of them, then snapshots its state and forwards the barrier. Snapshots are written **asynchronously**, so processing continues while state is uploaded. When every operator and sink acknowledges, checkpoint *n* is complete. The snapshot contains source positions plus operator state, so a restart rewinds sources and restores state to a consistent global point.

**Spark's contrast.** Spark does not put markers inside the data. The batch itself is the unit: the offsets log marks what the batch will read, the commit log marks completion, and the state store versions line up with batch ids. Consistency comes from the batch boundary rather than from barriers flowing through operators, which is simpler but ties latency to batch scheduling.

**State.** Flink has **keyed state** (partitioned by key and scoped to the current key: value, list and map state) and **operator state** (per parallel instance, such as source offsets). It lives in a **state backend**: on the JVM heap for small state, or RocksDB for state larger than memory, with incremental checkpoints. Spark's state store is the closest relative: state partitioned by key per shuffle partition, backed by memory with files, or RocksDB. Both need a bounded key space or expiry, or state grows forever.

**Savepoints versus checkpoints.** **Checkpoints** are automatic, owned by Flink and used for failure recovery. **Savepoints** are triggered by you, are portable and are meant for planned changes: upgrading the application, changing parallelism (rescaling) or migrating clusters. Spark has no separate savepoint concept: the checkpoint directory is both, and changing the query is constrained by what the saved state and logs allow.

**Event-time timers and per-record processing.** Flink calls user code per record and lets that code register **timers** that fire when the watermark passes a time, which is how sessions, timeouts and custom windows work. This gives very low latency and fine control. Spark's closest equivalents are watermarks, windows, and the arbitrary stateful operators (`transformWithState`) that offer timers on top of micro-batches.

**Two-phase-commit sinks.** For end-to-end exactly-once into an external system, Flink's `TwoPhaseCommitSinkFunction` (the pattern, and its newer sink abstraction) works with checkpoints: while a checkpoint is in progress the sink writes into an open transaction and **pre-commits** it when the barrier arrives; once the whole checkpoint is complete, the sink **commits** the transaction. If a failure occurs after pre-commit, recovery can commit the saved transaction again. A Kafka sink uses Kafka transactions this way. The Spark analogue is idempotent writes keyed by batch id or a transactional table commit.

| Concern | Spark Structured Streaming | Flink |
|---|---|---|
| Consistency unit | Micro-batch (offsets and commits logs) | Checkpoint barriers through the dataflow |
| Processing | Batch of rows through planned jobs | Per record |
| Latency floor | Around a second; lower with real-time mode | Milliseconds |
| Upgrade state | Checkpoint directory, limited query changes | Savepoints, explicit rescaling |
| Exactly-once sink | Idempotent or transactional commit per batch | Two-phase commit on checkpoint completion |

::: deeper
**Alignment cost and unaligned checkpoints.** Aligned barriers can stall fast inputs while a slow one catches up, which under backpressure makes checkpoints slow. Flink's answer is **unaligned checkpoints**, where in-flight buffers become part of the snapshot so barriers overtake data, at the cost of larger snapshots. Spark has no equivalent because a batch is a closed set.

**Asynchronous snapshot mechanics.** The operator takes a cheap synchronous step (copy-on-write or snapshot of the state handle) then uploads in the background. RocksDB incremental checkpoints upload only new SST files. The checkpoint's duration and size are the first metrics to watch.

**Recovery scope.** Flink restarts the failed region and restores from the last complete checkpoint. Spark retries tasks inside a batch, and on driver failure replays one batch. Both rely on replayable sources.

> **Interview:** "How does Flink get exactly-once and how does Spark differ?" Model answer: "Flink injects checkpoint barriers into the stream; operators align barriers, snapshot state asynchronously and forward them, so each checkpoint is a consistent cut of offsets plus state. Sinks use two-phase commit tied to checkpoint completion. Spark instead defines a batch boundary: offsets are logged before the batch, the commit is logged after, state versions follow the batch id, and sinks are idempotent or transactional per batch. Both give exactly-once state; end-to-end depends on the sink. Flink wins on latency and state primitives, Spark on unified batch, SQL and lakehouse integration."
:::

::: check
?? What does a Flink checkpoint barrier do?
It marks the boundary between records that belong to checkpoint n and those after it. Operators align it across inputs, snapshot state asynchronously and forward it, producing a consistent snapshot without stopping processing.

?? How do savepoints differ from checkpoints?
Checkpoints are automatic and used for failure recovery. Savepoints are user-triggered, portable snapshots used for upgrades, rescaling and migration.

?? How does a two-phase-commit sink achieve end-to-end exactly-once?
It writes into an open transaction, pre-commits it when the checkpoint barrier arrives, and commits only after the whole checkpoint is complete. After a failure, a pre-committed transaction can be committed again on recovery.
:::

::: resources
- Docs: [Flink: stateful stream processing](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/stateful-stream-processing/) · state, checkpoints, barriers and savepoints in Flink's own words
- Paper: [Lightweight Asynchronous Snapshots for Distributed Dataflows](https://arxiv.org/abs/1506.08603) · the barrier snapshot algorithm
- Book: Streaming Systems by Akidau, Chernyak and Lax · timers, triggers and exactly-once from first principles
- Docs: [Flink checkpointing](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/fault-tolerance/checkpointing/) · configuration, unaligned checkpoints and savepoints
:::

## Wrap-up

### Cheat sheet

| Topic | What to remember |
|---|---|
| Model | A stream is an unbounded table; the query is incremental and the result equals batch over a prefix |
| Six decisions | Source, transformations, sink, output mode, trigger, checkpoint location |
| Sources | Must be replayable: Kafka, files, table formats; rate for load tests; socket for demos only |
| Sinks | File sink and table formats exactly-once; Kafka at-least-once; `foreachBatch` as strong as your write |
| `foreachBatch` | Gives `batch_df` and `batch_id`; persist before multiple writes; key writes by batch id |
| Append | Only final rows; aggregations need a watermark |
| Update | Changed rows only; good for upsert sinks |
| Complete | Whole result each trigger; small aggregates only |
| Default trigger | Next batch as soon as the last ends |
| `processingTime` | One batch per interval; overruns run back to back |
| `availableNow` | Process the backlog in rate-limited batches, then stop; replaces `once` |
| `realTime` | Long-running batches for sub-second latency; limited feature set |
| Loop | Offsets, offsets log, run, sink, commits log |
| Restart | Offsets without commit means replay the same range |
| Query handle | `status`, `lastProgress`, `awaitTermination`, `stop`; `id` stable, `runId` new each start |
| Source names | `name()` needs `spark.sql.streaming.queryEvolution.enableSourceEvolution`, then every source must be named |
| Backpressure | None; use `maxOffsetsPerTrigger` and `maxFilesPerTrigger` |
| Flink | Barriers, async snapshots, savepoints, timers, two-phase commit |

### Practice

::: try
**1. Decide.** A nightly job must load all new JSON files from a landing directory into a table and then stop. Which trigger and which file-source option do you use, and why?
:::
?? Answer to 1
`trigger(availableNow=True)` run by the scheduler, with `maxFilesPerTrigger` to split a large backlog into bounded batches, and a checkpoint location so each run continues where the last stopped. Add `cleanSource` (archive) if the directory listing grows large.

::: try
**2. Predict.** You write a windowed `count` with `outputMode("append")` and no watermark. What happens, and what are two fixes?
:::
?? Answer to 2
Spark rejects the query at `start()` with an unsupported output mode error for streaming aggregations without a watermark. Either add `withWatermark` on the event-time column so windows can be finalised, or use `update` (or `complete` for a small result) and accept that rows are revised.

::: try
**3. Make a sink idempotent.** Your `foreachBatch` appends each batch to a Parquet table, and after a driver restart the same rows appear twice. Fix it.
:::
?? A solution to 3

```python
def write_batch(batch_df, batch_id):
    (batch_df.write.mode("overwrite")
        .parquet(f"out/events/batch_id={batch_id}"))
```

A replayed batch has the same `batch_id`, so it overwrites exactly its own directory instead of adding duplicates. For a table with a key, deduplicate within the batch and `MERGE` on the key instead.

::: try
**4. Production task.** A Kafka-to-lakehouse query falls further behind each hour. `inputRowsPerSecond` is 12,000 and `processedRowsPerSecond` is 8,000, batches take longer than the trigger. List what you check and change.
:::
?? Answer to 4
Arrival exceeds capacity. Check `durationMs` to see where time goes (`addBatch` is the job, `walCommit` is checkpoint storage), the Spark UI for skew, spill and small tasks, and the sink commit time. Fix by adding executors or partitions, reducing per-batch work or expensive state, raising the interval so overhead is amortised, and setting `maxOffsetsPerTrigger` so catch-up batches stay within the trigger. Lag stays safe in Kafka while you do it.

::: try
**5. Explain.** An interviewer asks how Spark and Flink each recover from a crash without losing or double counting state. Answer in four sentences.
:::
?? Answer to 5
Spark logs the offset range before each batch and the completion after it, and keeps versioned state aligned to batch ids, so a restart replays the unfinished batch with the same input and state. Flink snapshots offsets and state at checkpoint barriers and restores both to the last complete checkpoint. Both rely on replayable sources. End-to-end exactly-once needs an idempotent or transactional sink: a batch-keyed write or table commit in Spark, two-phase commit in Flink.

### What comes next

The next section, [Event time, watermarks and windows](#eventtime), takes the "event time versus processing time" idea from this section and makes it precise: how watermarks decide when a window is final, how late data is treated, and how window types and state cleanup follow from it.
