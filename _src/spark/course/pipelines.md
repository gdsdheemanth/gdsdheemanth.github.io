This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The reference architecture

::: plain
Most streaming designs at product companies are variations of one shape: events land in Kafka, Spark (or Flink) processes them, and results land in lakehouse tables and sometimes a low-latency serving store.
:::

[[fig:medallion]]

- **Bronze**: raw events exactly as received, plus Kafka metadata (topic, partition, offset, ingest time). Append-only, rarely changed. This is your long-term replayable log beyond Kafka's retention.
- **Silver**: parsed, typed, validated, deduplicated, conformed to business keys. Bad records go to a quarantine table.
- **Gold**: aggregates and business views for dashboards, features and exports.

### Pattern: ingest to bronze

```python
bronze = (spark.readStream.format("kafka").option("subscribe", "orders")
          .option("kafka.bootstrap.servers", brokers).option("maxOffsetsPerTrigger", 5_000_000).load()
          .select("key", "value", "topic", "partition", "offset", "timestamp",
                  F.current_timestamp().alias("ingested_at")))
(bronze.writeStream.format("delta").option("checkpointLocation", chk + "bronze")
   .trigger(processingTime="1 minute").toTable("bronze.orders_raw"))
```

Keep bronze simple and lossless: no parsing that can fail, so the ingest never stops for bad data.

### Pattern: bronze to silver with dedup, validation and DLQ

```python
def to_silver(batch, batch_id):
    parsed = batch.select(F.from_json(F.col("value").cast("string"), schema).alias("e"), "value", "offset")
    bad = parsed.filter("e IS NULL OR e.order_id IS NULL")
    bad.select("value", "offset", F.lit(batch_id).alias("batch_id")).write.mode("append").saveAsTable("quarantine.orders")
    good = (parsed.filter("e IS NOT NULL AND e.order_id IS NOT NULL").select("e.*")
            .dropDuplicates(["event_id"]))                      # producer retries within the batch
    good.createOrReplaceTempView("incoming")
    batch.sparkSession.sql("""
      MERGE INTO silver.orders t USING incoming s ON t.event_id = s.event_id
      WHEN NOT MATCHED THEN INSERT *""")                         # idempotent across replays

(spark.readStream.table("bronze.orders_raw").writeStream
   .foreachBatch(to_silver).option("checkpointLocation", chk + "silver").start())
```

The MERGE on `event_id` makes the write idempotent even if a batch is replayed; the in-batch `dropDuplicates` removes duplicates that arrive together. For long-range deduplication without a MERGE, use `withWatermark` plus `dropDuplicatesWithinWatermark`.

### Pattern: CDC into a lakehouse

[[fig:cdcFlow]]

Database → Debezium → Kafka (keyed by primary key) → Spark → MERGE into a Delta or Iceberg table:

1. Parse the Debezium envelope (`op`, `before`, `after`, source log position).
2. Within each batch, keep only the **latest change per key** by log position, because a batch can contain several changes to one row.
3. MERGE: delete when `op = 'd'`, update when the incoming log position is newer than the stored one, insert when not matched.
4. Handle schema changes upstream with registry compatibility rules and table schema evolution.

On Spark 4.2+ Declarative Pipelines, **Auto CDC** flows (SCD Type 1 in 4.2, SCD Type 2 in 4.3) express the same thing declaratively.

### Pattern: enrichment

Join events to dimension data:

- **Stream-static join** with a table-format dimension: each batch sees the latest dimension version. Good for slowly changing reference data.
- **Point-in-time correctness**: if the event must be joined to the dimension *as it was at event time*, keep the dimension as SCD Type 2 and join on key plus validity range.
- **Fast-changing state** (current account balance): stream-stream join or a lookup in a low-latency store.

### Pattern: aggregates for serving

Windowed aggregations with a watermark write to gold tables (append or MERGE in update mode) and, when dashboards need sub-minute freshness, to a serving store (Redis, Cassandra, Pinot, Druid) via `foreachBatch` upserts keyed by window and dimension.

### Late data, replay and backfill

- Choose the watermark from measured lateness; route events later than that to a correction path (a daily batch job recomputing recent partitions from silver).
- **Replay within Kafka retention**: start a new query (new checkpoint) with `startingOffsetsByTimestamp`, writing idempotently.
- **Replay beyond retention**: rebuild silver and gold from bronze, which is why bronze keeps raw data long-term.

### Sizing the pieces together

- Kafka partitions decide read parallelism (raise with `minPartitions`).
- `spark.sql.shuffle.partitions` decides aggregation and join parallelism, and for stateful queries is fixed at first start.
- Trigger interval and `maxOffsetsPerTrigger` decide batch size, latency and file counts.
- Table compaction keeps the many small files from frequent batches under control.

### Check yourself

::: check
?? Why keep a bronze layer when Kafka already stores the events?
Kafka retention is limited; bronze keeps raw data indefinitely for replay, audits and rebuilding downstream tables after bugs.

?? How do you make a foreachBatch write to silver idempotent?
MERGE on a unique event id (insert when not matched), after deduplicating within the batch.

?? Why must a CDC batch be reduced to the latest change per key before MERGE?
A batch can contain several changes to the same row; MERGE with multiple matching source rows fails or applies changes in the wrong order.

?? How would you enrich events with customer attributes as they were at event time?
Keep customers as an SCD Type 2 table and join on customer key plus the validity range containing the event time.

?? Kafka retention is 7 days and you found a bug affecting the last 30 days. How do you fix the data?
Rebuild silver and gold for the affected period from bronze with the corrected logic, writing idempotently.
:::

## Patterns

The essentials of this area, one topic at a time.

### Kafka to lakehouse bronze/silver/gold (medallion)

Bronze stores raw events as received; silver holds cleaned, deduplicated, typed data; gold holds business aggregates.

### CDC: Debezium to Kafka to Spark `foreachBatch` `MERGE` into Delta/Iceberg

Per batch, keep the latest change per primary key (by sequence number), then MERGE: delete on delete events, update or insert otherwise.

### Deduplicating with watermark plus event ID

`withWatermark` plus `dropDuplicatesWithinWatermark('event_id')` removes producer retries with bounded state.

### Late data handling and reprocessing windows

Choose a watermark that covers most lateness and send later data to a correction path or periodic batch reprocessing.

### Enrichment with stream-static joins and slowly changing dimensions

Join events to a dimension table that is refreshed per batch; for history, join on the effective date range.

### Fan-out to multiple sinks from one `foreachBatch`

Persist the batch DataFrame, write to each sink, then unpersist; make each write idempotent.

### Dead-letter outputs for bad records

Records failing parsing or validation go to a separate table or topic with the error reason.

### Backfill and replay from Kafka retention or from the lake

Replay from Kafka if within retention; otherwise rebuild from bronze tables, which act as a long-term log.

### Kafka partition count vs Spark task count vs shuffle partitions

Read parallelism follows Kafka partitions (or `minPartitions`); shuffle parallelism follows `spark.sql.shuffle.partitions`.

### Schema evolution flowing from producers to tables

Registry compatibility rules protect consumers; table formats with schema evolution absorb new columns.
