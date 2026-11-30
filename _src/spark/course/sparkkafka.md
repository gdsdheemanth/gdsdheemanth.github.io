This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How Spark reads Kafka

::: plain
Spark's Kafka source is not a normal Kafka consumer group member. For each micro-batch the driver decides an **offset range per Kafka partition** (for example partition 3: [1,200,000, 1,450,000)), records it in the checkpoint, and creates **one Spark task per offset range** by default. Each task uses a Kafka consumer (cached per executor between batches) to read exactly that range. Spark tracks offsets in its own **checkpoint**, not in Kafka's `__consumer_offsets`, because exactly-once replay needs the offsets to be committed together with the batch's results and state.
:::

[[fig:sparkKafka]]

```python
raw = (spark.readStream.format("kafka")
       .option("kafka.bootstrap.servers", "b1:9092,b2:9092")
       .option("subscribe", "orders")                    # or subscribePattern / assign
       .option("startingOffsets", "latest")              # only for the very first run
       .option("maxOffsetsPerTrigger", 5_000_000)        # bound each batch
       .option("minPartitions", 96)                      # split big ranges into more tasks
       .option("failOnDataLoss", "true")
       .option("includeHeaders", "true")
       .option("kafka.security.protocol", "SASL_SSL")    # any kafka.* option goes to the consumer
       .load())
```

You need the connector package matching your Spark and Scala versions, for example `--packages org.apache.spark:spark-sql-kafka-0-10_2.13:4.3.0`. Without it you get `Failed to find data source: kafka`.

### The record schema

| Column | Type | Notes |
|---|---|---|
| `key`, `value` | binary | Must be cast or deserialized |
| `topic`, `partition`, `offset` | string, int, long | Useful for lineage and dedup |
| `timestamp`, `timestampType` | timestamp, int | Producer or broker time |
| `headers` | array of (key, value) | Only with `includeHeaders=true` |

### Deserializing

```python
from pyspark.sql.avro.functions import from_avro

json_df = raw.select(F.from_json(F.col("value").cast("string"), "order_id LONG, amount DOUBLE, ts TIMESTAMP").alias("o"), "partition", "offset").select("o.*", "partition", "offset")

# Confluent Schema Registry Avro: 1 magic byte + 4-byte schema id before the Avro body
avro_body = F.expr("substring(value, 6, length(value) - 5)")
avro_df = raw.select(from_avro(avro_body, order_avro_schema_json).alias("o")).select("o.*")
```

Plain `from_avro` expects raw Avro bytes, so Schema Registry-framed messages must have the 5-byte header stripped (as above, using a known reader schema), or be decoded with a registry-aware library. Protobuf messages use `from_protobuf` with a descriptor file. `from_json` turns unparseable records into nulls rather than failing, which is what makes dead-letter routing possible.

### Starting offsets and the checkpoint

`startingOffsets` (`latest` by default for streaming, `earliest` for batch), `startingOffsetsByTimestamp` and `startingTimestamp` apply **only to the first run of a query**. After that the checkpoint decides. Deleting the checkpoint resets the query to `startingOffsets`, which either skips data or reprocesses it.

### Parallelism

Read parallelism equals the number of Kafka partitions unless `minPartitions` asks for more tasks, in which case large offset ranges are split. Downstream parallelism after a shuffle is `spark.sql.shuffle.partitions`. If a few Kafka partitions are much busier than others (bad producer keys), their tasks lag; `minPartitions` helps by splitting their ranges.

### Data loss detection

If offsets the query expected no longer exist (retention deleted them during an outage, or the topic was deleted and recreated), the query fails by default (`failOnDataLoss=true`). Setting it to `false` makes Spark skip the missing range and continue, which is only acceptable if you consciously accept the gap or backfill it from elsewhere.

### Rate control

Without limits, a query restarting after an outage tries to read the whole backlog in one batch. `maxOffsetsPerTrigger` caps the records per batch (split across partitions proportionally to their lag); `minOffsetsPerTrigger` with `maxTriggerDelay` waits for a minimum amount of data so batches are not wastefully tiny.

### Monitoring lag

Because Spark does not commit offsets to a Kafka consumer group, tools like `kafka-consumer-groups.sh` or Burrow see nothing. Options:

- use the source metrics in query progress: `minOffsetsBehindLatest`, `maxOffsetsBehindLatest`, `avgOffsetsBehindLatest`;
- or, purely for external monitoring, commit the processed offsets to a Kafka group from a `StreamingQueryListener` (Spark still uses its checkpoint for correctness).

### New partitions and topics

With `subscribe` or `subscribePattern`, partitions added to a topic (or new topics matching the pattern) are discovered and read from the earliest offset. With `assign`, only the listed partitions are read.

### Writing to Kafka

```python
out = (orders.select(F.col("order_id").cast("string").alias("key"),
                     F.to_json(F.struct("*")).alias("value"))
       .writeStream.format("kafka")
       .option("kafka.bootstrap.servers", "b1:9092")
       .option("topic", "orders-enriched")
       .option("kafka.acks", "all")
       .option("checkpointLocation", "s3://chk/orders_enriched/")
       .start())
```

The DataFrame needs a `value` column (string or binary) and optionally `key`, `topic` (per-row topic), `partition` and `headers`. The Kafka sink is **at-least-once**: a batch re-run after a failure publishes its records again, so include a unique id for downstream deduplication. Batch jobs can write with `df.write.format("kafka")` and read fixed ranges with `spark.read.format("kafka")` plus `startingOffsets` and `endingOffsets` for backfills.

### Check yourself

::: check
?? Where does Spark store Kafka offsets, and why not in the consumer group?
In its checkpoint, so offsets are recorded together with the batch, state and commit log, which exactly-once replay requires.

?? A query was stopped for 10 days and topic retention is 7 days. What happens on restart?
The expected offsets are gone; with failOnDataLoss=true the query fails, and with false it skips the missing range.

?? How do you get more read parallelism than the number of Kafka partitions?
Set `minPartitions`, which splits large offset ranges into more Spark tasks.

?? Why do external lag tools show nothing for a Spark consumer?
Spark does not commit offsets to a Kafka group; use query progress metrics or commit offsets from a listener purely for monitoring.

?? How do you decode Schema Registry Avro with `from_avro`?
Strip the 5-byte header (magic byte plus schema id) and decode with the reader schema, or use a registry-aware decoder.

?? Is the Kafka sink exactly-once?
No, at-least-once; downstream consumers should deduplicate by a unique key.
:::

## Source

The essentials of this area, one topic at a time.

### Package `spark-sql-kafka-0-10` and matching Spark/Scala versions

Add `org.apache.spark:spark-sql-kafka-0-10_2.13:<spark version>` with `--packages`; mismatched versions cause class errors.

### Record schema: key, value, topic, partition, offset, timestamp, timestampType, headers

Key and value arrive as binary and must be cast or deserialized; headers appear only with `includeHeaders=true`.

### `subscribe`, `subscribePattern`, `assign`

Subscribe to named topics, a regex of topics, or specific partitions.

### `startingOffsets`, `endingOffsets`, `startingOffsetsByTimestamp`, `startingTimestamp`

Where a new query starts (latest by default for streaming). After the first run, the checkpoint decides and these are ignored.

### Offsets are tracked in Spark's checkpoint, not committed to Kafka; `kafka.group.id` caveats

Spark manages offsets itself for exactly-once replay. It uses a unique generated group id; setting `kafka.group.id` is possible but concurrent queries with the same id interfere.

### Monitoring lag when Spark does not commit offsets: progress metrics, or committing from a `StreamingQueryListener` for external lag tools

Lag tools that read committed group offsets see nothing; use the source metrics in query progress, or commit offsets yourself from a listener purely for monitoring.

### Adding Kafka partitions to a running query and how `subscribe` picks them up

With `subscribe`, newly added partitions are discovered and read from the earliest offset.

### `maxOffsetsPerTrigger`, `minOffsetsPerTrigger`, `maxTriggerDelay`

Cap records per batch to keep batches predictable; or wait for a minimum amount of data, up to a maximum delay.

### `minPartitions` to split Kafka partitions into more Spark tasks

By default one Spark task reads each Kafka partition's range; `minPartitions` splits large ranges for more parallelism.

### `failOnDataLoss` and what data loss means here

If offsets the query expected have been deleted by retention or a topic was recreated, the query fails by default. Setting it to false skips the gap, accepting loss.

### Consumer cache and `kafka.consumer.*` passthrough options

Executors cache Kafka consumers between batches; any `kafka.`-prefixed option is passed to the underlying consumer.

### Batch reads from Kafka for backfills

`spark.read.format('kafka')` with starting and ending offsets reads a fixed range as a batch job.

## Deserialization

The essentials of this area, one topic at a time.

### Casting key/value from binary

`col('value').cast('string')` for text or JSON payloads.

### `from_json` with explicit schemas

Parse JSON into typed columns; invalid records become null rather than failing.

### `from_avro` with Schema Registry wire format (strip the 5-byte header or use a registry-aware library)

Confluent-serialized Avro starts with a magic byte and 4-byte schema id that plain `from_avro` does not expect.

### `from_protobuf`

Decode Protobuf payloads with a descriptor file or message class.

### Handling malformed records without killing the stream

Keep the raw value, flag records whose parsed result is null, and route them to a quarantine sink.

## Sink

The essentials of this area, one topic at a time.

### Writing `key`, `value`, `topic`, `headers` columns

The DataFrame must have a `value` column (and optionally key, topic, partition, headers) as string or binary.

### At-least-once delivery and duplicate handling downstream

A re-run batch may write the same records again; include a unique id so consumers can dedupe.

### Producer configs through `kafka.*` options; idempotent producer

Pass producer settings such as `kafka.acks` or `kafka.compression.type`.

### Writing to Kafka from batch jobs

`df.write.format('kafka')` publishes a batch DataFrame, for example for backfills.
