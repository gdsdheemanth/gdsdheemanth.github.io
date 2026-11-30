This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The question every streaming interview asks

::: plain
"How does Structured Streaming guarantee exactly-once?" The full answer has three parts, and missing any one of them is the usual mistake:
:::

1. **A replayable source**, so a batch can be read again with exactly the same input (Kafka offsets, files, table versions).
2. **Deterministic processing plus checkpointed progress and state**, so re-running a batch produces the same output.
3. **An idempotent or transactional sink**, so writing the same batch twice has the effect of writing it once.

Spark provides the first two. The third is a property of the sink you choose.

### The checkpoint directory

```text
s3://chk/orders_silver/
  metadata          # query id
  offsets/0 1 2 ... # write-ahead log: planned input range for each batch
  commits/0 1 2 ... # batch N fully done
  sources/          # source-specific metadata (e.g. file source's seen files)
  state/            # state store versions for stateful operators
```

### One micro-batch, step by step

[[fig:eosCheckpoint]]

1. Spark asks the source for available offsets and decides batch N's range, for example Kafka partition 0 offsets [1200, 1450).
2. It writes that range to `offsets/N` **before** processing. This is the write-ahead log.
3. It runs the batch: reads exactly that range, updates state to version N.
4. It writes results to the sink.
5. It writes `commits/N`.

#### What happens on a crash

| Crash point | On restart |
|---|---|
| Before `offsets/N` is written | Batch N is planned afresh; nothing was processed |
| After `offsets/N`, before the sink write | Batch N is re-run with the same offsets; output written once |
| After the sink write, before `commits/N` | Batch N is re-run with the same offsets; **the sink receives batch N again** |
| After `commits/N` | Continue with batch N+1 |

The third row is why the sink matters. Spark guarantees the replay uses identical input; only an idempotent or transactional sink turns that replay into exactly-once output.

### Sinks and their guarantees

- **File sink**: writes files, then records them in `_spark_metadata/N`. Spark readers of that directory only see files listed in the log, so files from a failed attempt are ignored. Exactly-once for Spark readers (other tools listing the folder may see stray files).
- **Delta Lake / Iceberg sinks**: each batch is a table commit; Delta also records the query id and batch id so a replayed batch is skipped. Exactly-once.
- **Kafka sink**: at-least-once. A replayed batch publishes the same records again. Consumers must deduplicate, using a unique event id.
- **`foreachBatch`**: you write each micro-batch with any batch API. It is exactly as safe as your code. Make it idempotent:

```python
def upsert(batch_df, batch_id):
    (batch_df.dropDuplicates(["order_id"])
       .createOrReplaceTempView("updates"))
    batch_df.sparkSession.sql("""
      MERGE INTO silver.orders t USING updates s ON t.order_id = s.order_id
      WHEN MATCHED THEN UPDATE SET * WHEN NOT MATCHED THEN INSERT *""")

(orders_stream.writeStream.foreachBatch(upsert)
   .option("checkpointLocation", "s3://chk/orders_silver/").start())
```

A MERGE keyed on a unique id is naturally idempotent. For appends, Delta's `txnAppId` and `txnVersion` write options (set to a stable query id and `batch_id`) make Delta skip a batch it has already committed. When writing one batch to several sinks, `persist()` the batch DataFrame first so it is not recomputed per sink, and make each write idempotent.

### Things that break the guarantee

- **Non-determinism**: `rand()`, `current_timestamp()`, calls to external services or mutable lookup tables can produce different output on replay.
- **Side effects in `foreach`** (sending emails, calling APIs) repeat on replay.
- **Deleting or moving the checkpoint**: the query loses its offsets and starts from `startingOffsets` again, either skipping data (latest) or reprocessing it (earliest).
- **Source data deleted before it was read** (Kafka retention shorter than an outage): the replayable-source assumption fails.

### Changing a query that has a checkpoint

Some changes are compatible with an existing checkpoint; others are not:

| Usually allowed | Not allowed (needs a new checkpoint) |
|---|---|
| Adding or changing filters, projections, stateless transformations | Changing stateful operators, their grouping keys or state schema |
| Changing the trigger interval | Changing shuffle partitions for a stateful query |
| Changing sink options (within limits) | Changing the number or type of sources in some cases |
| Changing `maxOffsetsPerTrigger` and other rate limits | Changing the sink type in incompatible ways |

When you must start a new checkpoint, choose starting offsets deliberately and reconcile the sink (for example backfill a gap or deduplicate an overlap).

### Ordering

Spark processes partitions in parallel, so there is no global order across a batch, and across Kafka partitions there is no order at all. If order per key matters (for example applying CDC events), sort within the batch by a sequence number per key, or keep only the latest event per key before writing.

### Check yourself

::: check
?? What three conditions together give end-to-end exactly-once?
A replayable source, deterministic processing with checkpointed offsets and state, and an idempotent or transactional sink.

?? Why does Spark write `offsets/N` before processing batch N?
It is a write-ahead log: after a crash, Spark re-runs the batch with exactly the recorded offsets.

?? Is the Kafka sink exactly-once? What do you do about it?
No, it is at-least-once; include a unique event id and deduplicate downstream (or write to an idempotent store).

?? How do you make `foreachBatch` writes idempotent?
MERGE on a unique key, or record and skip already-written batch ids (Delta txnAppId and txnVersion), and persist the batch when writing to several sinks.

?? What happens if you delete the checkpoint and restart?
The query forgets its progress and starts from startingOffsets, skipping or reprocessing data, and any state is lost.

?? Can you change the grouping key of a stateful aggregation and keep the checkpoint?
No; state is keyed by the old grouping, so it needs a new checkpoint and a plan to rebuild or backfill.
:::

## Checkpoint anatomy

The essentials of this area, one topic at a time.

### `offsets/` write-ahead log, `commits/`, `metadata`, `sources/`, `state/`

`offsets/N` records the planned input range for batch N before it runs; `commits/N` marks it done; `metadata` holds the query id; `state/` holds operator state.

### Recovery: replay the last uncommitted batch from logged offsets

On restart Spark re-runs any batch with an offsets entry but no commit, using exactly the same offsets.

### Changes allowed across restarts vs changes that require a new checkpoint

Adding filters or changing a stateless projection is usually fine; changing stateful operators, their keys or schema, or the number of shuffle partitions for stateful queries is not.

### Checkpoint on object stores and its latency

Every batch writes several small files; on object stores this adds latency, which async checkpointing helps with.

## End-to-end guarantees

The essentials of this area, one topic at a time.

### Exactly-once requires: replayable source + deterministic processing + idempotent or transactional sink

Replayable sources allow re-running a batch, deterministic logic gives the same output, and the sink must absorb the repeat without duplicating it.

### Kafka sink is at-least-once; deduplicate downstream or use idempotent keys

A re-run batch may write the same records to Kafka again. Consumers should dedupe on a unique key.

### File sink exactly-once through its metadata log

The file sink records which files belong to each batch in `_spark_metadata`; readers that use it ignore partial or duplicate files.

### `foreachBatch` with `batchId` for idempotent upserts and multi-sink writes

Use the batch id to skip already-written batches, or write with MERGE keyed on a unique id. Cache the batch DataFrame if you write it to several sinks.

### Delta / Iceberg sinks and transactional commits (`txnAppId`, `txnVersion`)

Delta records the application id and batch version in its log so a repeated batch write is ignored.

### Non-deterministic logic breaking replay guarantees

`rand()`, current time or external lookups can produce different output on replay, breaking exactly-once.

### Idempotent sinks vs two-phase-commit transactional sinks: trade-offs

Idempotent sinks are simpler and work with any key-addressable store; 2PC sinks make output visible atomically but need transactional support and coordination.

### Ordering guarantees: none across partitions, and how to restore order per key downstream

Records are processed in parallel per partition; sort by event time per key in each batch or use sequence numbers if order matters.

### Delta as a streaming source: updates and deletes

A Delta source streams the files added by each commit. A commit that rewrites or removes files (UPDATE, MERGE, DELETE, overwrite) fails the stream by default. `skipChangeCommits` skips such commits (it replaced the deprecated `ignoreChanges`); to stream row-level changes, enable Change Data Feed (`delta.enableChangeDataFeed`) and read with `readChangeFeed`.

### Idempotent Delta writes from `foreachBatch`: `txnAppId` and `txnVersion`

Pass a stable application id and a monotonically increasing version (for example the query id and the batch id) as writer options. Delta records them as a `txn` action and ignores a later write with the same pair, so a retried batch that writes to one or more Delta tables does not duplicate data.
