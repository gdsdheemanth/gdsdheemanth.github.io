This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Streams fail slowly

::: plain
A batch job fails loudly and once. A streaming query degrades over days: batches get a little longer, state grows, lag creeps up, and one weekend it falls hopelessly behind or dies with an OOM. Operating streams well means watching the right numbers continuously.
:::

[[fig:uiStream]]

### Reading query progress

```python
p = query.lastProgress
p["inputRowsPerSecond"], p["processedRowsPerSecond"], p["batchDuration"]
p["durationMs"]          # {'addBatch': ..., 'getBatch': ..., 'latestOffset': ..., 'queryPlanning': ..., 'walCommit': ..., 'commitOffsets': ..., 'triggerExecution': ...}
p["stateOperators"]      # numRowsTotal, numRowsUpdated, memoryUsedBytes, numRowsDroppedByWatermark, ...
p["sources"][0]["metrics"]   # Kafka: minOffsetsBehindLatest, maxOffsetsBehindLatest, avgOffsetsBehindLatest
```

The key health rule: **processed rate must stay at or above input rate** over time. If `processedRowsPerSecond < inputRowsPerSecond` batch after batch, the backlog grows. `durationMs` tells you where batch time goes: `addBatch` is the actual processing and sink write; `walCommit` and `commitOffsets` are checkpoint writes (slow object stores show up here); `latestOffset` and `getBatch` are source overheads.

Push these to your monitoring system with a `StreamingQueryListener` (see the metrics lesson) and alert on: query terminated, processed < input for N minutes, offsets behind latest growing, state rows growing without plateau, batch duration above the trigger interval.

### Diagnosing "falling behind"

1. **Is input simply higher?** A traffic spike or backfill. Rate limits keep batches bounded while catching up.
2. **Is one operator slow?** Check the SQL tab for the batch's query: skewed tasks, a slow join, a UDF.
3. **Is state growing?** `numRowsTotal` rising and commit times rising: missing watermark or TTL; consider RocksDB.
4. **Is the sink slow?** Long `addBatch` with fast processing stages: the database or MERGE target is the bottleneck (unpruned MERGE, small files).
5. **Is the checkpoint slow?** High `walCommit`/`commitOffsets`: object store latency.

### Tuning knobs

**Rate limits.** Without limits, a query restarted after a long outage tries to process the entire backlog in one giant batch, which may never finish.

```python
(spark.readStream.format("kafka")
   .option("maxOffsetsPerTrigger", 2_000_000)     # cap per batch across partitions
   .option("minOffsetsPerTrigger", 100_000)       # wait for enough data to be efficient...
   .option("maxTriggerDelay", "2m")               # ...but not longer than this
   ...)
spark.readStream.format("json").option("maxFilesPerTrigger", 500)
```

**Shuffle partitions.** For stateful queries the count is fixed at the first start (it partitions the state), so choose it up front from expected state size and parallelism. Stateless queries can change it and, since 4.1, use AQE.

**Trigger interval.** If a batch takes longer than the interval, the next one starts late and latency grows. Keep typical batch duration comfortably below the interval, or use the default trigger.

**State store.** Use RocksDB with changelog checkpointing for large state.

**Isolation.** Several queries in one application share executors; FAIR scheduler pools stop one heavy query from starving others. Separate applications isolate failures and resources completely.

**Cost.** `Trigger.AvailableNow` on a schedule (hourly, every 15 minutes) gives incremental, exactly-once processing without an always-on cluster when minutes of latency are acceptable.

### Handling failures

- **Restart policy.** A streaming query stops on any uncaught exception. Run it under a supervisor (orchestrator, job scheduler, Kubernetes) that restarts with backoff and alerts after repeated failures.
- **Poison records.** Do not let one malformed message kill the query. Parse permissively, keep the raw payload, and route failures to a dead-letter table inside `foreachBatch`:

```python
def process(batch, batch_id):
    parsed = batch.select("value", F.from_json(F.col("value").cast("string"), schema).alias("e"))
    parsed.filter("e IS NULL").select("value").write.mode("append").saveAsTable("dlq.orders")
    parsed.filter("e IS NOT NULL").select("e.*").transform(upsert_into_silver)
```

- **Schema changes upstream.** A fixed schema ignores new fields and nulls renamed ones. Use a schema registry with compatibility rules and alert on parse-failure rates.
- **Upgrading Spark.** Checkpoints are generally forward-compatible, but read the Structured Streaming migration guide for state format changes before upgrading a stateful query.
- **Checkpoint problems.** If a checkpoint becomes unusable, start a new one from known offsets and reconcile the sink (deduplicate overlap, backfill gaps).

### Check yourself

::: check
?? What single comparison tells you a query is falling behind?
Processed rows per second staying below input rows per second over many batches (and offsets behind latest growing).

?? A query restarts after a 6-hour outage and its first batch never finishes. Why, and what is the fix?
Without rate limits it tries to process the whole backlog in one batch; set maxOffsetsPerTrigger (or maxFilesPerTrigger) so it catches up in bounded batches.

?? Batch duration is dominated by `walCommit` and `commitOffsets`. What does that suggest?
Checkpoint writes are slow, typically object store latency; consider a faster checkpoint store or async progress tracking where applicable.

?? How do you stop one malformed Kafka message from crashing a query?
Parse permissively, keep the raw value, and send unparseable records to a dead-letter table within foreachBatch.

?? When would you run a streaming query with `availableNow` instead of continuously?
When minutes of latency are acceptable and you want incremental exactly-once processing without paying for an always-on cluster.
:::

## Monitoring

The essentials of this area, one topic at a time.

### `lastProgress` / `recentProgress` fields: inputRowsPerSecond vs processedRowsPerSecond, batchDuration, durationMs breakdown

If processed rate stays below input rate, the query falls further behind each batch. `durationMs` shows whether time goes to getting offsets, the query itself or committing.

### Falling behind: processed rate below input rate

Fix by adding resources, reducing work per record, fixing skew or state growth, or rate-limiting deliberately.

### `StreamingQueryListener` with `onQueryProgress`, `onQueryIdle`, `onQueryTerminated`

Push progress to your monitoring system and alert when a query terminates or lags.

### State operator metrics: numRowsTotal, memoryUsedBytes, numRowsDroppedByWatermark

Steadily growing state rows mean state is not being evicted.

### Kafka source metrics in query progress: `minOffsetsBehindLatest`, `maxOffsetsBehindLatest`, `avgOffsetsBehindLatest`

How far behind the latest Kafka offsets the query is, per partition summary: the streaming equivalent of consumer lag.

## Tuning

The essentials of this area, one topic at a time.

### Rate limiting: `maxOffsetsPerTrigger`, `minOffsetsPerTrigger`, `maxTriggerDelay`, `maxFilesPerTrigger`

Cap batch sizes so a backlog does not create a giant batch, or wait for a minimum amount of data to make batches efficient.

### Shuffle partitions for stateful queries are fixed at first start; stateless queries can change them and use AQE (4.1)

Choose the stateful partition count carefully up front.

### Trigger interval vs batch duration

If batches take longer than the trigger interval, the next batch starts late; keep duration comfortably below the interval.

### RocksDB state store for large state

Moves state off the JVM heap, avoiding GC problems.

### Separate queries vs one query with many sinks; scheduler pools

Separate queries isolate failures and checkpoints; FAIR scheduler pools share executors between them.

### `Trigger.AvailableNow` for incremental batch jobs and cost savings

Run a streaming query on a schedule, process everything new, then stop, keeping exactly-once bookkeeping without an always-on cluster.

## Failure handling

The essentials of this area, one topic at a time.

### Query restarts and retry wrappers in orchestration

Streaming queries stop on errors; run them under a supervisor that restarts with backoff and alerts.

### Schema changes in the source

New fields are ignored with a fixed schema; incompatible changes break parsing. Use a schema registry and versioned schemas.

### Poison messages and dead-letter outputs in `foreachBatch`

Parse with `from_json` or `from_avro` in permissive mode and route failures to a quarantine table instead of crashing the query.

### Checkpoint corruption and recovery options

Rarely, a checkpoint becomes unusable; recovery means restarting from known offsets with a new checkpoint and reconciling the sink.

### Upgrading Spark versions with existing checkpoints

Checkpoints are generally forward-compatible, but read the streaming migration guide for state format changes.
