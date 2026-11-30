This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why micro-batches have a latency floor

::: plain
Every micro-batch pays fixed costs: fetching offsets, writing the offsets log, planning the batch, scheduling tasks on executors, and writing the commit log. Even when a batch contains a handful of records, these steps take hundreds of milliseconds to seconds. That is fine for dashboards refreshed every minute, but not for fraud checks, real-time personalization or operational alerting, which want answers in tens of milliseconds. Teams used to reach for Flink for those. **Real-Time Mode (RTM)**, introduced in Spark 4.1 and stateful from 4.3, closes much of that gap inside Spark.
:::

[[fig:rtm]]

### How Real-Time Mode works

RTM keeps the micro-batch structure for bookkeeping but changes what happens inside a batch:

- Batches become **long-running**: each lasts at least `spark.sql.streaming.realTimeMode.minBatchDuration` (5 seconds by default).
- During a batch, tasks run continuously and process each record **as soon as it arrives**, sending results to the sink immediately rather than at the end of the batch.
- Offsets and state are checkpointed **between** long batches, so fault tolerance works as before: after a failure, processing resumes from the last completed checkpoint.

For stateful queries, Spark 4.3 runs the producer and consumer stages of a shuffle **at the same time** (concurrent pipelined stage groups) and streams shuffle data between them, so records do not wait for a stage boundary.

### Using it

You keep the query the same and change the trigger. The output mode must be **update**, and a checkpoint location is required:

```python
q = (spark.readStream.format("kafka")
       .option("kafka.bootstrap.servers", "broker:9092").option("subscribe", "payments").load()
       .select(F.from_json(F.col("value").cast("string"), schema).alias("p")).select("p.*")
       .filter("amount > 10000")
       .selectExpr("CAST(account_id AS STRING) AS key", "to_json(struct(*)) AS value")
     .writeStream.format("kafka")
       .option("kafka.bootstrap.servers", "broker:9092").option("topic", "large-payments")
       .option("checkpointLocation", "s3://chk/large_payments/")
       .outputMode("update")
       .trigger(realTime="5 seconds")
       .start())
```

(The real-time trigger is available from PySpark since Spark 4.2; Scala and Java since 4.1.)

### What is supported

| Release | Supported in RTM |
|---|---|
| 4.1 | Stateless queries (map-like operations, filters, unions, stream-static joins) in Scala/Java; Kafka source; Kafka, foreach, console and memory sinks |
| 4.2 | Real-time trigger in PySpark |
| 4.3 | Stateful operators: streaming aggregation, `dropDuplicates`, and the JVM `transformWithState` API; RTM no longer marked experimental |

Not supported: `foreachBatch` (it needs a whole batch at once), output modes other than update, and sources or sinks without RTM support. Check the Real-Time Mode guide for the current list, since it grows each quarterly release.

### Guarantees and latency

- **Processing** is exactly-once with respect to state and offsets, as in micro-batch mode.
- **Delivery** depends on the sink: the Kafka sink is at-least-once, with or without RTM, so consumers should deduplicate.
- Latency: single-digit milliseconds are reported for simple stateless pipelines; Spark 4.3's release material describes stateful pipelines at roughly 100 ms end to end.

### Choosing between modes

| Need | Choose |
|---|---|
| Throughput, minutes or seconds of latency, any sink, `foreachBatch`, MERGE into tables | Micro-batch |
| Sub-second latency on supported operations, Kafka in and out | Real-Time Mode |
| Complex per-record event-time logic with rich timers, very low latency, mature ecosystem | Flink |
| Lightweight processing embedded in a JVM service | Kafka Streams |

The old **continuous processing** mode (Spark 2.3) also offered millisecond latency, but supported very few operations, was at-least-once only, and never left experimental status. RTM replaces it.

### Check yourself

::: check
?? Why can't micro-batch mode reach millisecond latency?
Every batch pays fixed costs for offsets, planning, scheduling and commit logging, which add hundreds of milliseconds to seconds.

?? How does Real-Time Mode keep fault tolerance while processing continuously?
It keeps long-running batches and checkpoints offsets and state between them; on failure it resumes from the last completed checkpoint.

?? Why isn't `foreachBatch` supported in RTM?
foreachBatch processes a complete batch as a DataFrame, which contradicts processing records continuously within a long-running batch.

?? Which output mode does RTM require?
Update mode.

?? What did Spark 4.3 add to RTM, and what engine change made it possible?
Stateful operators (aggregation, dropDuplicates, JVM transformWithState), enabled by pipelined shuffle and concurrent stage scheduling.

?? Is a Kafka-to-Kafka RTM pipeline exactly-once end to end?
Processing is exactly-once, but the Kafka sink is at-least-once, so consumers must deduplicate.
:::

## Topics

The essentials of this area, one topic at a time.

### Why micro-batch has a latency floor (planning, scheduling, commit per batch)

Every batch pays fixed costs, so even tiny batches take hundreds of milliseconds to seconds end to end.

### Project Lightspeed goals

Databricks' 2022 initiative to cut latency, add functionality and improve operability of Structured Streaming, which led to Real-Time Mode.

### Real-Time Mode (4.1): long-running batches, continuous data flow, `realTime` trigger, update mode

Tasks run for the whole long batch and process records as they arrive. You enable it by setting a real-time trigger; the rest of the query stays the same.

### 4.1 scope: stateless Scala queries; Kafka source; Kafka, foreach, console and memory sinks (no `foreachBatch`); update output mode only

`foreachBatch` is unsupported because it needs a whole batch at once.

### Minimum batch duration `spark.sql.streaming.realTimeMode.minBatchDuration` (5 s default)

The long batch length; shorter values fail at start.

### Guarantees: exactly-once processing, but end-to-end delivery depends on the sink (Kafka sink is at-least-once)

Same rule as micro-batch: idempotent or transactional sinks are needed for exactly-once output.

### PySpark RTM trigger support (4.2)

Python queries can use Real-Time Mode from 4.2.

### Stateful RTM in 4.3: aggregation, dropDuplicates, transformWithState, about 100 ms end-to-end

Spark 4.3 adds stateful operators, with the JVM transformWithState API; the Python transformWithState APIs are not yet supported in RTM.

### Pipelined shuffle and concurrent stage scheduling underneath (4.3)

Stateful queries need a shuffle; 4.3 lets both stages run together and stream shuffle data between them.

### Legacy continuous processing (2.3) and why it never became mainstream

The experimental continuous mode offered millisecond latency but supported very few operations and only at-least-once.

### Comparing to Flink for low-latency workloads

RTM narrows the gap; Flink still offers richer low-latency stateful features and event-time timers per record.
