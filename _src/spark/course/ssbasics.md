This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The idea: a table that never stops growing

::: plain
Structured Streaming asks you to think of a stream as an **input table that keeps getting new rows**. You write an ordinary DataFrame query against it. Spark runs that query **incrementally**: each time new data arrives, it processes only the new rows and updates the result, as if it had re-run the query over everything seen so far.
:::

[[fig:ssTable]]

[[fig:ssModel]]

The payoff is that the same code works for batch and streaming, and the engine, not you, handles state, recovery and exactly-once bookkeeping.

### A complete first query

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
  .option("checkpointLocation", "s3://chk/clicks_per_page/")
  .trigger(processingTime="1 minute")
  .start("s3://lake/clicks_per_page/"))
```

The pieces: a **source** (`readStream`), transformations (normal DataFrame API), a **sink** (`writeStream`), an **output mode**, a **trigger**, and a **checkpoint location**. Every production query needs all six decided deliberately.

### Sources and sinks

| Sources | Notes |
|---|---|
| Kafka | The main production source; replayable by offset |
| Files (`readStream.parquet/json/csv`) | New files in a directory; `maxFilesPerTrigger`, `latestFirst`, `cleanSource` to archive or delete processed files |
| Table formats (Delta, Iceberg) | Read a table's new commits as a stream |
| Rate, socket | Testing only |
| Python data sources (4.0+) | Your own source written in Python |

| Sinks | Delivery |
|---|---|
| File sink (Parquet, etc.) | Exactly-once via its `_spark_metadata` log |
| Delta / Iceberg tables | Exactly-once via transactional commits |
| Kafka | At-least-once |
| `foreachBatch` | Each micro-batch as a normal DataFrame: any batch writer, MERGE, multiple sinks; as strong as you make it |
| `foreach` | Row-by-row writer you implement |
| Console, memory | Debugging and tests |

### Output modes

- **Append**: only rows that will never change again are written. For aggregations this requires a watermark, because Spark can only emit a window once it knows no more data will arrive for it.
- **Update**: rows that changed in this trigger are written. Good for dashboards and upserts; the sink must handle updates.
- **Complete**: the entire result table is rewritten every trigger. Only for small aggregate results.

### Triggers

| Trigger | Behaviour | Use |
|---|---|---|
| Default (none) | Next micro-batch starts as soon as the previous finishes | Lowest micro-batch latency |
| `processingTime="1 minute"` | Start a batch every minute | Predictable cost and file counts |
| `availableNow=True` | Process everything available now in several batches, then stop | Scheduled incremental jobs; replaces `once` |
| `realTime=...` (4.1+) | Real-Time Mode: long-running batches, continuous processing | Sub-second latency |
| `continuous` | Legacy experimental continuous processing | Avoid |

> **Tip:** `Trigger.AvailableNow` is one of the most useful patterns in practice: you keep streaming's exactly-once bookkeeping and incremental processing, but run it as a scheduled job (hourly, nightly) without paying for an always-on cluster.

### What happens in each micro-batch

1. Ask each source for its latest available offsets.
2. Write the offset range for this batch to the **offsets log** in the checkpoint (a write-ahead log).
3. Run the batch as a normal Spark job: the query over just the new data, plus stored **state** for stateful operators.
4. Write results to the sink.
5. Write an entry to the **commits log**.

If the query crashes anywhere in between, the restart reads the logs and re-runs the incomplete batch with exactly the same offsets. That is the foundation of exactly-once (covered in its own lesson).

### Event time vs processing time

**Event time** is when something happened (a timestamp inside the record). **Processing time** is when Spark sees it. Mobile apps buffer events offline, networks delay them, and consumers restart, so records arrive late and out of order. Correct analytics aggregate by event time and use **watermarks** to decide how long to wait for late data (next lesson).

### Managing running queries

```python
query.status          # is it active, waiting for data or processing?
query.lastProgress    # metrics of the last batch (rates, durations, state)
spark.streams.active  # all running queries in this session
query.stop()
spark.streams.awaitAnyTermination()
```

A query's **id** stays the same across restarts from the same checkpoint; its **runId** changes every start.

### Streaming engines compared

Structured Streaming pulls data at its own pace and controls batch size with rate limits (`maxOffsetsPerTrigger`, `maxFilesPerTrigger`) rather than reactive backpressure. Compared with **Flink**, which processes record by record with checkpoint barriers and very low latency, Spark trades some latency for throughput and a unified batch/stream API, a gap that Real-Time Mode narrows. **Kafka Streams** is a library inside your service, Kafka-to-Kafka only.

### Check yourself

::: check
?? What are the six decisions every streaming query needs?
Source, transformations, sink, output mode, trigger and checkpoint location.

?? Why does append mode require a watermark for a windowed aggregation?
Append writes a row only once it is final; without a watermark Spark never knows a window is complete, so it could never emit it.

?? When would you use `availableNow`?
For scheduled incremental processing: run, process everything new with exactly-once bookkeeping, and stop, without an always-on cluster.

?? What happens if the query crashes after writing to the sink but before writing the commit log?
On restart Spark re-runs that batch with the same offsets, so the sink receives it again; it must be idempotent or transactional to avoid duplicates.

?? Which sinks give exactly-once output out of the box?
The file sink (via its metadata log) and transactional table formats such as Delta and Iceberg; Kafka is at-least-once.
:::

## Model

The essentials of this area, one topic at a time.

### Stream as an unbounded table; incremental query execution

You write a normal DataFrame query over a table that keeps growing. Spark runs it incrementally, processing only new data each trigger and updating results.

### Sources: Kafka, files, rate, socket, Python data sources, table formats

Kafka and table formats (Delta, Iceberg) are the production sources. Socket and rate are for testing; files work for landing zones.

### Sinks: Kafka, files, `foreach`, `foreachBatch`, console, memory, tables

`foreachBatch` gives you each micro-batch as a normal DataFrame, so you can use any batch writer, including MERGE.

### Output modes: append, update, complete, and which operations allow which

Append writes only new final rows (aggregations need a watermark). Update writes changed rows. Complete rewrites the whole result each trigger, only practical for small aggregates.

### Triggers: default micro-batch, `processingTime`, `availableNow` (replaces `once`), `continuous` (legacy), `realTime` (4.1+)

Default starts the next batch as soon as the previous finishes. `processingTime='1 minute'` fixes the interval. `availableNow` processes everything available in several batches and then stops. `realTime` enables Real-Time Mode.

### Micro-batch execution loop: get offsets, plan batch, run, commit

Each trigger asks sources for new offsets, writes them to the offsets log, runs the batch as a normal Spark job, writes to the sink, and records a commit.

### `readStream`, `writeStream`, `start`, `awaitTermination`, `StreamingQuery` handle

`start()` returns a StreamingQuery you can monitor and stop; `awaitTermination()` blocks the driver until the query ends.

### `DataStreamReader.name()` stable source names and sink names (4.2)

Naming sources and sinks keeps their identity stable in the checkpoint when you change the query.

### File source options: `maxFilesPerTrigger`, `latestFirst`, `maxFileAge`, `cleanSource`; rate source for load tests

Limit files per batch, process newest first, ignore old files, and archive or delete processed files. The rate source generates rows at a fixed rate for testing.

### Managing queries: `spark.streams.active`, `awaitAnyTermination`, `stop`, query IDs vs run IDs

The query id stays the same across restarts from the same checkpoint; the run id changes on every start.

## Batch vs streaming

The essentials of this area, one topic at a time.

### Processing time vs event time vs ingestion time

Event time is when something happened; ingestion time is when the system received it; processing time is when it is computed. Correct analytics use event time.

### Latency vs throughput trade-offs

Smaller batches lower latency but add per-batch overhead; larger batches raise throughput and latency.

### Lambda vs Kappa architectures

Lambda runs separate batch and streaming paths and merges them; Kappa uses one streaming path and replays the log for reprocessing.

### When to choose Spark, Flink or Kafka Streams

Spark for unified batch and streaming on a lakehouse; Flink for complex low-latency stateful event processing; Kafka Streams for lightweight services that live inside an application.

### No reactive backpressure in Structured Streaming: rate limits per trigger instead (DStreams had `spark.streaming.backpressure.enabled`)

Structured Streaming pulls data at its own pace; you bound batch size with options such as `maxOffsetsPerTrigger` or `maxFilesPerTrigger`.

## Flink concepts interviewers compare against

The essentials of this area, one topic at a time.

### Checkpoint barriers and asynchronous snapshots (Chandy-Lamport style)

Flink injects barriers into the stream; when an operator has seen the barrier on all inputs it snapshots its state, producing a consistent global checkpoint without stopping processing.

### Keyed state, operator state and state backends

State is partitioned by key and stored in heap or RocksDB backends, similar to Spark's state store.

### Savepoints vs checkpoints for upgrades

Savepoints are manually triggered, portable snapshots used for upgrades and rescaling; checkpoints are automatic and for recovery.

### Event-time timers and per-record processing

Flink processes each record as it arrives and fires timers when the watermark passes, giving very low latency.

### Two-phase-commit sinks (TwoPhaseCommitSinkFunction) for end-to-end exactly-once

Sinks pre-commit during a checkpoint and commit when the checkpoint completes, coordinating with external transactions such as Kafka's.
