This section is for engineers who can already write a Structured Streaming query and who now need to know exactly how Spark talks to Kafka. It assumes [Fault tolerance and exactly-once](#ft) (checkpoints, offset log, commit log, replayable sources and idempotent sinks), [Kafka transactions and exactly-once](#ktxn) (what a transactional producer guarantees) and [Kafka consumers and consumer groups](#kcons) (offsets, commits, rebalances and lag). Interviewers use the Kafka connector to test whether you understand the checkpoint, because almost every surprising behaviour (no consumer group, lag that does not show up, duplicates in the output topic, a query that refuses to restart) comes from one design decision: Spark owns the offsets.

**What you will be able to do afterwards**

- Explain how one micro-batch is planned: which offsets the driver reads, how a range per Kafka partition becomes a task, and why a restart replays the same records.
- Choose and justify `startingOffsets`, `maxOffsetsPerTrigger`, `minPartitions`, `failOnDataLoss` and the other source options, and say which of them stop mattering once a checkpoint exists.
- Monitor lag for a query that never commits to Kafka, and run a bounded batch backfill from a topic.
- Decode JSON, Avro (with the Schema Registry wire format) and Protobuf without letting one bad record kill the stream.
- Write to Kafka, state why the sink is at-least-once, and design the pipeline so duplicates are harmless.
- Configure SASL and SSL for the connector and know which Kafka client settings Spark forbids.

**The mental model.** The Kafka source is a **replayable source with explicit offsets**. For each batch the driver decides "partition 3, offsets 1,200,000 up to 1,450,000", writes that decision to the checkpoint before any work starts, and tasks read exactly those ranges with plain Kafka consumers that never join a group. Because the range is fixed in the checkpoint, a re-run reads the same records, and that is the half of exactly-once that the source can offer. The other half belongs to the sink. The Kafka sink cannot make a replayed batch invisible, so it is at-least-once; effectively-once output needs an idempotent or transactional step after Spark, which is the subject of the third group below.

[[fig:sparkKafka]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The source: offsets, ranges and tasks

Reading is where the connector differs most from an ordinary Kafka client. The first topic covers what the source is, what a row looks like and where the progress is stored. The second covers how a batch is sized and split, and how the query reacts when the data it expected is gone.

### The Kafka source and where its offsets live

::: plain
An ordinary consumer is like a reader who leaves a bookmark with the librarian: the library (Kafka) remembers the page. Spark's source is like a reader who keeps the bookmark in their own notebook, written down before they start each chapter. The library never learns where they are, but they can always redo a chapter exactly, because the notebook says which pages it covered.
:::

**The package.** The Kafka source and sink are not part of the Spark distribution. You add `org.apache.spark:spark-sql-kafka-0-10_2.13:<spark version>` with `--packages` (or `spark.jars.packages`, or copy the jar and its dependencies into the image for an air-gapped cluster). The Scala suffix and Spark version must match your build; a missing package shows up as `Failed to find data source: kafka`, and a mismatch as `NoSuchMethodError` or `ClassNotFoundException` at start-up. The headers feature needs a Kafka client of 0.11.0.0 or later, which every current Spark ships.

**Choosing what to read.** Exactly one of three options selects the input, and you must also set `kafka.bootstrap.servers`:

| Option | Value | Behaviour |
|---|---|---|
| `subscribe` | comma-separated topics | Reads all partitions of those topics, including partitions added later |
| `subscribePattern` | Java regex | Same, and also picks up new topics that match |
| `assign` | JSON such as `{"orders":[0,1]}` | Reads exactly the listed partitions, never discovers more |

**The row schema.** Every record becomes one row:

| Column | Type | Notes |
|---|---|---|
| `key`, `value` | binary | Always raw bytes; the connector fixes the deserializer to `ByteArrayDeserializer` |
| `topic`, `partition`, `offset` | string, int, long | A unique, stable identity for the record; useful for lineage and deduplication |
| `timestamp`, `timestampType` | timestamp, int | Producer time or broker log-append time, depending on the topic's `message.timestamp.type` |
| `headers` | array of struct | Present only when `includeHeaders` is `true` |

**Where the offsets live.** Spark does not use Kafka's group management for this source. For every batch the driver:

1. reads from the checkpoint the offsets at which the previous batch ended;
2. asks Kafka for the current latest offsets of every partition;
3. applies the rate limit (next topic) and writes the planned ranges into the checkpoint's `offsets/` directory, one file per batch id;
4. runs the tasks, which read exactly those ranges;
5. after the sink has accepted the batch, writes a file with the same batch id into `commits/`.

If the application dies after step 3 and before step 5, the restart finds a planned batch with no commit and re-runs **that same plan**. This write-ahead pattern is explained in [Fault tolerance and exactly-once](#ft); here the point is that the offsets in the checkpoint and the results of the batch (output, state, commit) form one consistent unit. A group commit to Kafka could not be made part of that unit, which is why `enable.auto.commit` is on the forbidden list below.

[[fig:sparkkafka_offsets]]

> **Pitfall:** Because Spark never commits to Kafka, `kafka-consumer-groups.sh --describe` shows no group, or a group with no committed offsets, for your query. Lag dashboards that read `__consumer_offsets` (Burrow, Kafka Exporter, most vendor consoles) see nothing. See the Go deeper block for how to get lag instead.

**The group id.** The consumers still carry a `group.id`. Spark generates one per query in the form `<prefix>-<uuid>-<hash of the checkpoint path>`, with the prefix `spark-kafka-source` (change it with `groupIdPrefix`; batch reads use `spark-kafka-relation`). The executors' consumers append `-executor` to it (`KafkaSourceProvider.kafkaParamsForExecutors`), and the legacy driver consumer appends `-driver-<n>`. Setting `kafka.group.id` forces a fixed id and only logs a warning. The official guide calls it "use with caution": two queries, or a query and a batch job, sharing one id are likely to interfere with each other. Set it only when the cluster's authorisation is based on group names, and then give every query its own name. Because the executors read with `assign`, a consumer with this `group.id` is not a group member: in a test on a Kafka 4.4.0 broker, an `assign`-based consumer that set a `group.id` and never committed did not appear in `kafka-consumer-groups.sh --list`.

> **Tip:** The connector throws when you set `auto.offset.reset`, `key.deserializer`, `value.deserializer`, `enable.auto.commit` or `interceptor.classes` through the `kafka.` prefix, and also for the serializer settings on the sink (`KafkaSourceProvider` validation). A plain `group.id` is not in that list: `kafka.group.id` is accepted with a warning, as described above. Use `startingOffsets`, `groupIdPrefix` and plain casts instead of the forbidden ones. Operators can block further client settings cluster-wide with `spark.sql.kafka.disallowedOptions`, a static setting that takes names without the `kafka.` prefix.

::: deeper
**Where the code lives.** The micro-batch implementation is `KafkaMicroBatchStream` (a DataSource V2 `MicroBatchStream`) in `connector/kafka-0-10-sql`. Its `latestOffset` method asks `KafkaOffsetReader` for the latest offsets, applies the limits, and returns a `KafkaSourceOffset` holding a map from `TopicPartition` to offset. That map is what is serialised into the checkpoint's offset file as JSON, for example `{"orders":{"0":1450000,"1":1210}}`. `planInputPartitions` then asks `KafkaOffsetRangeCalculator` for the per-task ranges, and each task runs a `KafkaBatchPartitionReader` that polls a consumer for exactly `[from, until)`.

**Why one consumer per query is not the same as a group.** Each task builds a consumer with `assign` semantics (explicit partitions), seeks to the start offset, and stops at the end offset. There is no rebalance and no heartbeat protocol involved, which is why you can run 500 tasks over 100 partitions without any membership churn.

**Lag without a consumer group.** The source reports metrics in every progress event under `sources[].metrics`: `avgOffsetsBehindLatest`, `maxOffsetsBehindLatest` and `minOffsetsBehindLatest`, measured against the latest offsets at planning time. `StreamingQuery.lastProgress` and the `StreamingQueryListener` both expose them, as do the `startOffset`, `endOffset` and `latestOffset` strings of each source. Alert on `maxOffsetsBehindLatest` growing across several batches. If an external tool must see lag, a listener can commit the batch's `endOffset` to a Kafka group of your choice from `onQueryProgress` (for example with `confluent-kafka`'s `Consumer.commit`). That commit is for monitoring only: it is not atomic with the batch, it can lag the checkpoint, and Spark never reads it back, so correctness stays with the checkpoint.

**Deleting the checkpoint** resets the query to `startingOffsets`, as if it were new. With `latest` that skips everything produced while the query was down; with `earliest` it reprocesses the whole topic. Treat the topic list as part of the query's identity: the checkpoint's offset map is keyed by topic and partition.

> **Interview:** "Where does Spark store Kafka offsets and why not in the consumer group?" A senior answer: in the checkpoint, in the offset log before the batch runs and the commit log after it. Exactly-once replay needs the offsets to be committed atomically with the batch's results and state, and a commit to `__consumer_offsets` is a separate write that can fail independently. The cost is that group-based lag tools see nothing, so you monitor with the progress metrics instead, or mirror offsets to a group from a listener for dashboards only.
:::

::: check
?? Which three options select what a Kafka source reads, and how do they differ?
`subscribe` (topic list), `subscribePattern` (regex, also finds new matching topics) and `assign` (explicit JSON partitions, no discovery). Exactly one may be set.

?? A teammate runs `kafka-consumer-groups.sh --describe` and sees no group for your streaming query. Is the query broken?
No. The source tracks offsets in its checkpoint and never commits to Kafka. Use the `*OffsetsBehindLatest` metrics in the query progress.

?? Why is `enable.auto.commit` forbidden in the `kafka.` options?
Offsets must be committed together with the batch results in the checkpoint, so the source must never commit by itself.
:::

::: resources
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · the option tables, row schema and the list of settings that cannot be set
- Blog: [Spark Internals stories: Spark meets Kafka](https://vinodkc.github.io/sparklearning/ss/kafka_source.html) · walk-through of the source's planning and offsets
- Book: [The Internals of Spark Structured Streaming: Kafka data source](https://books.japila.pl/spark-structured-streaming-internals/kafka/) · class by class, from `KafkaSourceProvider` down
- Repo: [connector/kafka-0-10-sql in apache/spark](https://github.com/apache/spark/tree/master/connector/kafka-0-10-sql) · `KafkaMicroBatchStream`, `KafkaOffsetReader`, `KafkaOffsetRangeCalculator`
:::

### Starting points, rate limits, parallelism and data loss

::: plain
Think of a conveyor belt feeding a packing station. The belt is Kafka. The station can pack a fixed number of boxes per shift (rate limit), you can add or remove packers per belt section (parallelism), and if someone threw boxes off the belt before you got to them (retention), you either stop the shift to investigate or carry on and accept the gap (`failOnDataLoss`).
:::

**Where a new query starts.** The start position is decided only for the first run:

| Option | Meaning | Default |
|---|---|---|
| `startingOffsets` | `"earliest"`, `"latest"` or JSON per partition (`-2` is earliest, `-1` is latest) | `latest` for streaming, `earliest` for batch |
| `startingOffsetsByTimestamp` | JSON of a timestamp per partition; starts at the first offset whose timestamp is at or after it | none |
| `startingTimestamp` | one timestamp for every partition | none |
| `startingOffsetsByTimestampStrategy` | `error` or `latest`: what to do when Kafka has no offset for the timestamp | `error` |

Precedence is `startingTimestamp`, then `startingOffsetsByTimestamp`, then `startingOffsets`. Timestamp lookups use Kafka's time index, so they depend on record timestamps being sensible; a producer that sets odd client timestamps gives odd start offsets. For `assign`, the JSON form is `{"orders":{"0":23,"1":-2}}`. Once the checkpoint contains an offset file, all of these are ignored, and a query restarted from its checkpoint continues where the last committed batch ended. When you add a **new** topic or partition to a running query's input, the checkpoint has no entry for it, which is covered below.

**Rate control.** Without limits, the first batch after a long outage tries to read the entire backlog, which produces one huge batch, long shuffles, memory pressure and a long wait before any result. Three options shape each batch:

| Option | Meaning | Default |
|---|---|---|
| `maxOffsetsPerTrigger` | Upper bound on offsets per batch, across all partitions | none (unbounded) |
| `minOffsetsPerTrigger` | Do not run a batch until at least this many offsets are available | none |
| `maxTriggerDelay` | With `minOffsetsPerTrigger`, run anyway after this long | `15m` |

The limits count Kafka offsets, not records. On a plain topic the two are equal, but transaction markers and compaction use up offsets that are never delivered as rows: in a test on a Kafka 4.4.0 broker, two committed transactions (3 and 2 records) and one aborted transaction (3 records) left 5 visible `read_committed` records spread over offsets 0 to 10 (log end offset 11), because each commit or abort marker takes one offset and aborted records still occupy theirs. When the cap binds, Spark splits it across partitions **in proportion to their lag**, so a partition with 10 million unread records gets ten times the share of one with 1 million. A batch of 5 million with partitions that have 3, 1 and 1 million unread records reads 3, 1 and 1 million if the cap is 5 million, and 1.8, 0.6 and 0.6 million if it is 3 million. Pick a cap so that a batch finishes in well under the trigger interval at normal load, then use it to bound the catch-up case. `minOffsetsPerTrigger` suits expensive sinks (a small-file-sensitive table) where many tiny batches cost more than waiting; `maxTriggerDelay` keeps latency bounded when traffic is slow. These options apply to the micro-batch trigger. `Trigger.AvailableNow` also respects the cap by splitting the backlog into several batches.

**Parallelism.** By default the number of Spark tasks reading Kafka equals the number of partitions that have new data: one range per partition, one task per range. Two options change that:

- `minPartitions` is a hint for the **minimum** number of Spark partitions. The range calculator splits the biggest ranges, proportionally to their size, until the count is reached. Use it when a few hot partitions (skewed keys, or a topic with few partitions and big batches) would otherwise be read by single slow tasks.
- `maxRecordsPerPartition` splits any range larger than the given number of records, which bounds the work of one task directly.

Splitting costs something: several tasks read different slices of one Kafka partition, so the same partition is fetched through more consumers and connections. Reserve it for partitions that are actually slow. After the first shuffle, parallelism is governed by `spark.sql.shuffle.partitions` or AQE as usual, not by Kafka.

[[fig:sparkkafka_plan]]

**New partitions and topics.** With `subscribe`, the driver refreshes partition metadata for every batch, so partitions added later (an operator running `kafka-topics.sh --alter --partitions`) appear automatically and are read **from the earliest offset**. That is deliberate, since records already written to the new partition would otherwise be skipped, and `subscribePattern` does the same for topics created after the query started. With `assign`, nothing is discovered. Key-based ordering changes when partitions are added (the same key may map to a new partition), which matters for stateful logic, but that is a Kafka property, not a Spark one.

**Data loss.** At planning time the driver compares the offsets it expects to read with what the broker still has. If the earliest available offset is past the one the query wants (retention deleted it while the query was down) or the topic was deleted and recreated, the query fails with an error that mentions possible data loss. That is `failOnDataLoss=true`, the default. Setting it to `false` makes Spark log a warning, skip the gap and continue.

> **Pitfall:** Do not flip `failOnDataLoss` to `false` just to make a failing query start. Decide first whether the gap is acceptable. If it is not, restore from another copy or a backfill, then move the offsets. If retention is shorter than your longest tolerated outage, fix the retention or the alerting, not the flag. The official guide notes that the check can also be a false alarm, for example after a topic is deleted and recreated deliberately; that is the case for the flag.

::: deeper
**Proportional splitting in code.** In `KafkaMicroBatchStream.rateLimit` the limit is distributed by dividing each partition's lag by the total lag and multiplying by the cap. `KafkaOffsetRangeCalculator.getRanges` then applies `minPartitions`: if the number of non-empty ranges is below the hint, it splits the ranges whose size exceeds the average, giving each piece a share proportional to size. The ranges carry a preferred executor derived from a hash of topic and partition, so the same executor tends to read the same partition each batch and reuse its cached consumer.

**The consumer cache.** Executors keep a pool of Kafka consumers keyed by topic, partition and group id, and a separate cache of fetched data. `spark.kafka.consumer.cache.capacity` (64, a soft limit), `spark.kafka.consumer.cache.timeout` (5m) and `spark.kafka.consumer.fetchedData.cache.timeout` (5m) tune them. Raise the capacity when one executor reads more than 64 partitions at the same time, otherwise consumers are closed and recreated in each batch, which shows up as slow batches and repeated reconnects. The per-poll timeout is `kafkaConsumer.pollTimeoutMs` (default 120,000 ms, falling back to `spark.network.timeout`), and the driver's offset lookups retry `fetchOffset.numRetries` times (3) with `fetchOffset.retryIntervalMs` (10 ms) between attempts. `partition.metadata.cache.ttl.ms` (default `-1`, off) caches partition metadata on the driver for installations where planning is slow against a busy cluster.

**Passing client settings.** Any option that starts with `kafka.` is handed to the Kafka consumer (or, on the sink, the producer) with the prefix removed: `kafka.fetch.max.bytes`, `kafka.max.partition.fetch.bytes`, `kafka.request.timeout.ms`, `kafka.isolation.level`. The prefix `kafka.` also applies to the security settings in the last topic. `kafka.isolation.level=read_committed` makes the source read only committed transactional data, which is what a pipeline that follows a transactional producer should usually do; see [Kafka transactions and exactly-once](#ktxn). The driver's offset reader passes the same isolation level to its `ListOffsets` calls (`KafkaOffsetReaderAdmin`), so under `read_committed` the "latest" offset it plans against is the last stable offset, not the log end.

**Failure modes that look alike.** An `OffsetOutOfRange` or "partition offset was changed" message means the data-loss check fired. A batch that never ends with one slow task is almost always one hot Kafka partition, not Spark; look at the task's input record count in the Spark UI against its siblings. A query that is stuck at the planning step for a long time is waiting on the broker (metadata or offset fetch retries), which the driver log shows. Slow consumers on executors are tuned through `kafka.*` fetch sizes and by matching `minPartitions` to the executor core count.

> **Interview:** "Your streaming query was down for a weekend, the topic retention is 48 hours and it now fails on restart. What do you do?" A model answer: the failure is the data-loss check doing its job, because the offsets in the checkpoint were deleted by retention. First confirm the size of the gap from the earliest offsets in the topic and from the last committed offsets in the checkpoint. If the gap must be recovered, backfill it from the system of record or a replica topic, then restart with `failOnDataLoss=false` once, or start a fresh checkpoint with `startingOffsets` set past the gap. Afterwards fix the cause: longer retention than the longest outage, and an alert on `maxOffsetsBehindLatest`. Add a `maxOffsetsPerTrigger` so the catch-up batches stay bounded.
:::

::: check
?? When do `startingOffsets` and `startingTimestamp` take effect?
Only for the first run of a query. After a checkpoint exists, the offsets in the checkpoint decide and these options are ignored.

?? A query restarts after an outage with 40 million unread records and a cap of 4 million per trigger. What does the first batch do?
It reads 4 million records, spread across the partitions in proportion to their lag, and the remaining batches continue until the backlog is gone.

?? A partition is added to a topic the query reads with `subscribe`. What happens?
The next planned batch discovers it and reads it from the earliest offset. With `assign` it would be ignored.
:::

::: resources
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · start options, rate options, `minPartitions`, cache settings
- Book: [The Internals of Spark Structured Streaming: Kafka data source](https://books.japila.pl/spark-structured-streaming-internals/kafka/) · the offset reader and range calculator
- Docs: [Kafka documentation: consumer configs](https://kafka.apache.org/44/configuration/consumer-configs/) · the settings that pass through the `kafka.` prefix
- Repo: [KafkaOffsetRangeCalculator in apache/spark](https://github.com/apache/spark/blob/master/connector/kafka-0-10-sql/src/main/scala/org/apache/spark/sql/kafka010/KafkaOffsetRangeCalculator.scala) · how ranges are split
:::

## Decoding records

The source hands you bytes. Turning them into typed columns is a separate step that decides how the query behaves on bad data, so it deserves the same care as the offsets.

### Deserialising JSON, Avro and Protobuf safely

::: plain
Kafka is a postal service that delivers sealed envelopes without looking inside. Spark hands you the sealed envelopes. Opening them needs the right key (the schema). If a letter is in the wrong language you want it set aside in a tray, not a sorting office that stops working for everyone.
:::

**Text and JSON.** `col("value").cast("string")` gives the text. `from_json(col, schema)` parses it with an explicit schema (a DDL string or a `StructType`); never infer the schema from a stream, because an inferred schema changes with the data and cannot be fixed in the checkpoint. By default `from_json` is permissive: a record that does not parse yields a struct whose fields are all null instead of an exception (the struct itself is not null since Spark 3.0), and individual fields that do not fit their type become null. Add a `_corrupt_record STRING` field to the schema and the raw text of an unparseable record is placed there. That is what makes a dead-letter path possible, and it is also how silent data loss happens if nobody checks.

**Avro.** `from_avro(data, jsonFormatSchema, options)` lives in `pyspark.sql.avro.functions` and needs the `spark-avro` package (`org.apache.spark:spark-avro_2.13:<spark version>`). It expects **raw Avro binary** for one record and the schema as a JSON string. Its `mode` option is `FAILFAST` by default (a corrupt record throws and fails the task) or `PERMISSIVE` (a corrupt record becomes null, and the result schema is forced to be nullable). The `avroSchema` option lets you pass an evolved, compatible reader schema while the function argument remains the schema that wrote the data.

**The Schema Registry wire format.** Records produced by Confluent's serializers are not raw Avro. They start with one **magic byte** (`0`) and a **four-byte big-endian schema id**, then the Avro body. Open-source `from_avro` knows nothing about this prefix or about the registry, so there are three ways to cope:

| Approach | How | Limit |
|---|---|---|
| Strip five bytes, fixed schema | `substring(value, 6, length(value) - 5)` then `from_avro` with the schema you fetched once | Breaks as soon as a producer registers a new schema version |
| Decode in Python per id | `mapInPandas` or `foreachBatch` with `confluent-kafka`'s `SchemaRegistryClient` and `AvroDeserializer`, caching schemas by id | Python overhead per record; you must manage the cache |
| Registry-aware Spark library | A vendor or third-party extension that fetches the writer schema by id | Not part of Apache Spark; check its maintenance and licence |

For evolving topics a practical pattern is to read the schema id from bytes 2 to 5 with `conv(hex(substring(value, 2, 4)), 16, 10)`, group by id, and decode each group with its schema in `foreachBatch`. Ensure backward-compatible evolution on the registry side (see the compatibility modes in the registry docs) so a single reader schema keeps working.

```python
from pyspark.sql.avro.functions import from_avro
body = F.expr("substring(value, 6, length(value) - 5)")   # drop magic byte and schema id
orders = raw.select(from_avro(body, order_schema_json, {"mode": "PERMISSIVE"}).alias("o"))
```

**Protobuf.** `from_protobuf(data, messageName, descFilePath, options)` (package `spark-protobuf`) decodes a message type named in a compiled descriptor set file (`protoc --descriptor_set_out`) or in a Java class on the classpath. Its `mode` option is `FAILFAST` by default and accepts `PERMISSIVE` (all fields null for a corrupt record); `DROPMALFORMED` is not supported. Confluent's Protobuf serializer also adds the five-byte prefix, followed by a list of message indexes that identifies which message in the `.proto` file was written, so the strip-the-header trick needs one more step or a registry-aware decoder.

**Malformed records without killing the stream.** The robust pattern keeps the raw bytes next to the parsed value, parses permissively, and branches:

1. select `value`, `topic`, `partition`, `offset` and the parsed struct;
2. a record is bad when the raw value is not null but a mandatory field, or `_corrupt_record`, shows the parse failed (the struct itself is not null);
3. in `foreachBatch`, write good rows to the main table and bad rows, with their coordinates and the raw bytes, to a quarantine table or a dead-letter topic;
4. alert on the bad-row count, so a schema change by a producer is noticed in minutes.

> **Pitfall:** `FAILFAST` is safe only when you want one poison record to stop the pipeline. Because the batch is replayed on restart, the same record fails again immediately; the query cannot make progress until you fix the code, change the mode or skip the offset. A null value (a Kafka tombstone) is not malformed; it usually means "delete this key", so handle it explicitly.

::: deeper
**Why not infer.** `from_json` needs the schema at planning time, because the physical plan, state schema and sink schema depend on it. Streaming queries therefore require a fixed schema, and changing it means a new checkpoint for stateful queries. A common compromise is to parse the stable envelope fields and keep the volatile part as a string or a `VARIANT` column, a semi-structured type available in Spark 4 that can be parsed with `parse_json` and queried with path expressions, so producers can add fields without a code change.

**Decoding cost.** `from_json` and `from_avro` run inside the JVM as expressions, so they are code-generated and vectorised with the rest of the plan. Python decoders (`mapInPandas` with a registry client) cost a Python worker round trip per batch; keep them for the id-based cases where JVM decoding is not possible.

**Evolution and compatibility.** Avro can read old data with a newer schema when changes are backward compatible (added fields with defaults, removed fields). That is what `avroSchema` is for: the function receives the writer schema and the option the evolved reader schema. Protobuf evolution is tolerant of unknown fields by wire design, but Spark's descriptor is a snapshot; ship the descriptor file with the job (`--files`) and version it with the topic. A registry's compatibility mode (BACKWARD, FORWARD, FULL) should match how consumers are upgraded: with BACKWARD, upgrade consumers first.

**Key decoding.** Keys can be Avro as well; decode them with their own schema and keep both columns. Use the decoded key, not the Kafka partition, for deduplication, since producers can change partitioners.

> **Interview:** "How do you read Confluent Avro from Kafka in Spark?" A model answer: the value is not plain Avro; it has a five-byte header with a magic byte and a schema id. For a single stable schema I strip the header and call `from_avro` with the schema fetched from the registry at start-up, in permissive mode so bad records become null. For evolving schemas I extract the schema id, look up each distinct schema once (cached) and decode per group in `foreachBatch`, or use a registry-aware library. Bad records go to a dead-letter table with topic, partition, offset and raw bytes, and a metric alerts on their rate.
:::

::: check
?? Why does plain `from_avro` fail on a Confluent-serialised topic?
The payload begins with a magic byte and a four-byte schema id that are not part of Avro. Strip the five bytes or use a registry-aware decoder.

?? A `from_json` result has all fields null (or `_corrupt_record` set) for a row whose `value` is not null. What does that mean and what do you do?
The record did not parse with the schema. Route it, with its topic, partition, offset and raw bytes, to a quarantine sink and alert on the rate.

?? Which `mode` do `from_avro` and `from_protobuf` use by default, and why is that risky in production?
`FAILFAST`. One corrupt record fails the task, and replay after restart hits it again, so the query is stuck until fixed.
:::

::: resources
- Docs: [Avro data source](https://spark.apache.org/docs/latest/sql-data-sources-avro.html) · `from_avro`, `to_avro`, `mode` and `avroSchema`
- Docs: [Protobuf data source](https://spark.apache.org/docs/latest/sql-data-sources-protobuf.html) · `from_protobuf`, descriptor files and `mode`
- Docs: [Confluent Schema Registry wire format](https://docs.confluent.io/platform/current/schema-registry/fundamentals/serdes-develop/index.html#wire-format) · magic byte, schema id and the Protobuf message-index prefix
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · the source columns the decoders read
:::

## Writing, backfilling and securing

The last group covers the way out of Spark and the way in for bounded jobs: what the Kafka sink promises and how to build correctness around it, then batch reads for backfills and the security settings every production cluster needs.

### The Kafka sink: at-least-once and effectively-once

::: plain
The Kafka sink is like a courier who hands your parcels to a depot. If the courier's van breaks down halfway, the dispatcher sends a replacement who delivers the whole route again, because nobody knows which parcels already went. Receivers who check the parcel number do not mind; receivers who do not will end up with two of some parcels.
:::

**What the sink needs.** The DataFrame must have a `value` column (string or binary). Optional columns are `key` (a missing key means a null key), `headers` (an array of key and binary value, written when `includeHeaders` is set), `partition` (when absent or null the producer's partitioner chooses) and `topic`. The topic comes from either the `topic` option or a per-row `topic` column; the option wins if both exist, so a column cannot override it. Pass `kafka.bootstrap.servers` and any producer settings with the `kafka.` prefix: `kafka.acks`, `kafka.compression.type`, `kafka.linger.ms`, `kafka.batch.size`, `kafka.partitioner.class`. Serialisers are fixed (`ByteArraySerializer` or `StringSerializer`) and cannot be set. The Spark guide's own wording for delivery is that Kafka writes are **at-least-once**: some records may be duplicated, and if the write succeeds the output was written at least once.

**Why it is at-least-once.** A batch is a set of tasks, each of which creates a producer, sends its rows and flushes. The task can succeed while the batch later fails (another task fails, the driver dies before the commit log is written), and retries of a task send its rows again. The Kafka sink in Spark does not use Kafka transactions; the replayed batch writes to the same topic, and the first attempt's records are already visible. [Kafka transactions and exactly-once](#ktxn) explain what a transactional producer adds and why wiring it into a distributed engine with retries and speculative tasks is hard.

[[fig:sparkkafka_dedupe]]

**Getting effectively-once.** "Exactly-once" end to end is built from at-least-once delivery and an idempotent effect. The options, from simplest to strongest:

| Strategy | Where the dedupe happens | Notes |
|---|---|---|
| Stable unique id in every record | Downstream consumer or table (`MERGE`, upsert by key, `INSERT ... ON CONFLICT`) | Derive the id from the input (`topic`, `partition`, `offset`, or a business key), never from `uuid()` or the current time, since a replay would generate new ids |
| Idempotent producer | Inside Kafka, for retries within one producer session | `kafka.enable.idempotence=true` (the default in current Kafka clients) removes duplicates caused by producer retries, but not duplicates from a **re-run batch** that creates new producers |
| `foreachBatch` with `batchId` | Your own writer | Keep the `batchId` with the data (or in a side table) and skip or overwrite a batch you already wrote; Delta Lake offers `txnAppId` and `txnVersion` writer options for exactly this |
| Transactional produce from `foreachBatch` | A producer you manage | Possible with the Kafka client directly (a stable `transactional.id` per partition of work, offsets of the batch committed in the same transaction), but you own fencing and the state; use only when downstream truly requires read-committed isolation |
| Make Kafka the transport, a table the destination | Lakehouse commit | Often the best answer: write the final result to Iceberg or Delta in `foreachBatch` keyed by `batchId`, and treat Kafka output as notification only |

The batch id is stable across restarts because it is recorded in the checkpoint's offset log, and the same batch id always covers the same offset ranges (provided the source is replayable and the logic deterministic). That is the contract `foreachBatch` documents. The pitfall is non-determinism: if the transformation uses `rand()`, the current time or a lookup against a table that changed, the replay produces **different** records for the same batch id, and neither dedupe by id nor overwrite by batch is correct.

> **Pitfall:** Setting `kafka.acks=all` and `enable.idempotence` fixes loss and producer-retry duplicates. It does not fix batch replay. Teams often see duplicates after a restart in a pipeline with idempotence on, and then wrongly blame Kafka.

> **Tip:** Put the dedupe key in a header or in the record key, and make downstream consumers keep a bounded set of recently seen ids, or write into a keyed table. For a compacted topic, the key already gives last-write-wins semantics.

**Batch writes.** `df.write.format("kafka")` publishes a batch DataFrame with the same columns and options. Use it for replays and one-off republishing. A failed batch job simply runs again, so the same at-least-once rule holds.

::: deeper
**Producer lifecycle.** Executors cache producers per distinct producer configuration (`spark.kafka.producer.cache.timeout`, default 10m; evictor interval 1m). A change of security token creates a new producer, and a long idle period closes it. For high throughput, `kafka.linger.ms` and `kafka.batch.size` matter more than Spark settings, since each task's producer batches its rows;. With idempotence enabled, ordering within a partition is kept despite retries up to five in-flight requests.

**Ordering.** A single task writes its rows in order to each partition it targets, but different tasks write concurrently, and a replayed task may reorder relative to its first attempt. Consumers must not assume a global order across a Spark output; ordering per key holds only when one task owns a key (after a repartition by key) and the partitioner maps the key consistently.

**Delivery timeouts.** If the broker is slow, the producer raises timeouts (`delivery.timeout.ms`, `request.timeout.ms`). The task fails, Spark retries it up to `spark.task.maxFailures`, and the batch fails if the budget is exhausted. A failure that kills the batch after a partial write is exactly the case where records are duplicated, so monitor output topic duplicate rates after incidents.

> **Interview:** "Is the Kafka sink exactly-once? How do you make a Spark-to-Kafka pipeline exactly-once?" A model answer: no, the sink is at-least-once, because a batch can be replayed after partial writes and the sink does not use transactions. Exactly-once is an end-to-end property, so I make the effect idempotent: replayable source with offsets in the checkpoint, deterministic transformation, and a keyed or batch-id-aware destination. If the destination must be Kafka, I put a stable id in each record and deduplicate in the consumer, or write the result to a lakehouse table with a merge and use Kafka for notifications. Idempotent producers help with retries but not with batch replay.
:::

::: check
?? Why does the Kafka sink produce duplicates even with `enable.idempotence=true`?
Idempotence covers retries of one producer session. A re-run batch uses new producers, so the records written by the first attempt are written again.

?? How should a record's dedupe id be built in a Spark pipeline?
Deterministically from the input, such as topic, partition and offset or a business key. Not from `uuid()` or the clock, which change on replay.

?? Which column decides the topic when both the `topic` option and a `topic` column are present?
The `topic` option overrides the column.
:::

::: resources
- Docs: [Writing data to Kafka](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html#writing-data-to-kafka) · required columns, producer cache and the delivery statement
- Docs: [Structured Streaming programming guide: foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) · batch id and idempotent writes
- Docs: [Kafka documentation: producer configs](https://kafka.apache.org/44/configuration/producer-configs/) · acks, idempotence, linger and batch size
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://people.eecs.berkeley.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the exactly-once design behind replayable sources and idempotent sinks
:::

### Batch reads, backfills and security

::: plain
A batch read is taking a photocopy of a fixed stretch of a ledger instead of watching it live: you say from page 100 to page 900 and get the same pages every time. Security is the lock on the ledger room: the connector just passes your key to Kafka's own client, so the key has to be on every desk (the driver and every executor) that opens the door.
:::

**Batch reads.** `spark.read.format("kafka")` reads a fixed range as an ordinary DataFrame. The options are the same as the streaming source with batch-specific defaults: `startingOffsets` defaults to `earliest`, `endingOffsets` to `latest`, and both accept a JSON per partition. `endingOffsets` cannot use `-2` (earliest). Time-based bounds exist too: `startingTimestamp`, `startingOffsetsByTimestamp`, `endingTimestamp` and `endingOffsetsByTimestamp`, with the same precedence rule as the start options. A bounded range is deterministic, which makes batch reads ideal for backfills, reconciliation against another store, and tests.

A typical backfill procedure:

1. Decide the window in offsets or timestamps and record it with the job run.
2. Read with explicit bounds and `failOnDataLoss=true`, so missing data fails the job rather than shrinking the result.
3. Deduplicate and write to the destination with an idempotent `MERGE` or by overwriting the partition for the window, so a rerun gives the same table.
4. Use `minPartitions` or `maxRecordsPerPartition` for big windows: there is no checkpoint, but parallelism still follows the Kafka partition count.

If you want to **resume a stream after a backfill** without gaps or overlap, take the end offsets of the batch job and use them as `startingOffsets` of the new streaming query's first run, or run the backfill as `Trigger.AvailableNow` with a checkpoint, which splits the backlog into bounded batches and then stops.

**Security.** All Kafka client settings pass through the `kafka.` prefix, so a secured cluster needs the settings you would give any Kafka client:

```python
secured = (spark.readStream.format("kafka")
    .option("kafka.bootstrap.servers", "b1:9093")
    .option("kafka.security.protocol", "SASL_SSL")
    .option("kafka.sasl.mechanism", "SCRAM-SHA-512")
    .option("kafka.sasl.jaas.config", jaas_line)        # from a secret, not source control
    .option("kafka.ssl.truststore.location", "/etc/kafka/truststore.jks")
    .option("subscribe", "orders").load())
```

A few rules make this safe. Put the truststore, keystore and JAAS file on every node that runs a task, or ship them with `--files` and refer to relative paths; the JAAS file can be passed through `-Djava.security.auth.login.config` in both `--driver-java-options` and `spark.executor.extraJavaOptions`. Inline `kafka.sasl.jaas.config` avoids files but exposes the secret in the Spark configuration and in the UI, unless `spark.redaction.regex` hides it. Use TLS (`SASL_SSL` or `SSL`) outside tests, because `SASL_PLAINTEXT` sends credentials in clear text.

For long-running queries on Kerberised clusters, Spark can use **Kafka delegation tokens** (brokers 1.1.0 and later). Setting `spark.kafka.clusters.<cluster>.auth.bootstrap.servers` activates them, with settings such as `spark.kafka.clusters.<cluster>.security.protocol` (default `SASL_SSL`) and `spark.kafka.clusters.<cluster>.sasl.token.mechanism` (default `SCRAM-SHA-512`), and the driver obtains and renews tokens for executors so they need no keytab. Tokens are skipped when `spark.security.credentials.kafka.enabled` is `false`. Tokens for a proxy user need Kafka brokers 3.3.0 or later and a `CreateTokens` ACL for the real user, and the token is obtained once at start-up and not renewed (see the Caveats section of the integration guide).

::: deeper
**Which credentials the executor uses.** The documentation's order on executors is: a JAAS configuration if present, otherwise a delegation token matched to the bootstrap servers by `spark.kafka.clusters.<cluster>.target.bootstrap.servers.regex` (default `.*`), and otherwise an unsecured connection. A job that works on the driver but fails on executors almost always has the JAAS file or truststore missing on the worker nodes.

**Authorisation (ACLs).** The query's principal needs `READ` on the source topic (Kafka treats `DESCRIBE` as implied by `READ`, `WRITE` and `ALTER`; the driver's default admin-client offset fetching, used since Spark 3.4, needs only `DESCRIBE`, as the integration guide's offset-fetching section says). In a test on a Kafka 4.4.0 broker with the standard authorizer, an `assign`-based consumer with a `group.id` that never commits worked with `READ` and `DESCRIBE` on the topic and no group ACL, and a topic with only `DESCRIBE` returned `TOPIC_AUTHORIZATION_FAILED` on fetch. A group ACL therefore matters only where the cluster's own policy checks group names; then use `groupIdPrefix` with a prefixed ACL so every generated id is covered without opening all groups. The sink principal needs `WRITE` on the target topic (`DESCRIBE` comes with it, and the default idempotent producer needed no extra `IDEMPOTENT_WRITE` ACL in the test), plus `CREATE` if topics are auto-created: without it the test produce to a missing topic failed with `TOPIC_AUTHORIZATION_FAILED`, with it the topic was created.

**Where the connector's limits are.** Offsets are `long` values per partition in the checkpoint; the batch read has no checkpoint at all, so two runs with `endingOffsets=latest` read different data. A batch job that must be repeatable records its offsets. For Kafka 4.x clusters, which are KRaft only, the connector needs nothing special because it speaks the normal client protocol. The Spark master checked for this section bundles `kafka-clients` 3.9.2 (`kafka.version` in `pom.xml`), and the Kafka 4.0 upgrade notes say 4.x brokers accept clients 2.1 or newer, so confirm the client version bundled with your Spark release against that range.

> **Interview:** "A job must reprocess the last 3 days of a topic into a corrected table while the streaming job keeps running. How do you do it?" A model answer: run a separate batch query with `startingTimestamp` and `endingTimestamp` (or explicit offsets recorded at the start), `failOnDataLoss=true`, a fresh `kafka.group.id` or default generated one so nothing interferes with the live query, and an idempotent write (merge on the business key or overwrite by date partition). The streaming query keeps its own checkpoint and consumers; the two do not share offsets. Afterwards, reconcile counts per partition and day against the live table.
:::

::: check
?? What are the default `startingOffsets` and `endingOffsets` of a batch Kafka read?
`earliest` and `latest`. `endingOffsets` cannot be `earliest`.

?? A secured query works from the driver but fails on executors with an authentication error. What do you check?
Whether the JAAS configuration, keystore and truststore exist on the worker nodes (or are shipped with `--files`) and whether `spark.executor.extraJavaOptions` points to the JAAS file.

?? Why use `Trigger.AvailableNow` for a backlog instead of a plain batch read?
It keeps a checkpoint and processes the backlog in bounded batches (respecting `maxOffsetsPerTrigger`), then stops, so it can resume exactly where it ended.
:::

::: resources
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · batch options and the security section
- Docs: [Kafka documentation: security](https://kafka.apache.org/44/security/) · SASL mechanisms, SSL and ACLs
- Docs: [Kafka documentation: delegation tokens](https://kafka.apache.org/44/security/authentication-using-sasl/#authentication-using-delegation-tokens) · what Spark's token support builds on
- Book: [The Internals of Spark Structured Streaming: Kafka data source](https://books.japila.pl/spark-structured-streaming-internals/kafka/) · batch reader classes
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Package | `org.apache.spark:spark-sql-kafka-0-10_2.13:<spark version>`, via `--packages` or the image |
| Row schema | `key`, `value` (binary), `topic`, `partition`, `offset`, `timestamp`, `timestampType`, `headers` (with `includeHeaders`) |
| Choose input | exactly one of `subscribe`, `subscribePattern`, `assign` |
| Start position | `startingTimestamp` > `startingOffsetsByTimestamp` > `startingOffsets`; first run only |
| Defaults | `startingOffsets` `latest` (stream) or `earliest` (batch); `endingOffsets` `latest`; `failOnDataLoss` `true` |
| Where offsets live | Checkpoint `offsets/` before the batch, `commits/` after; never `__consumer_offsets` |
| Group id | generated per query, prefix `spark-kafka-source` (`groupIdPrefix`); `kafka.group.id` forces one |
| Forbidden settings | `auto.offset.reset`, (de)serialisers, `enable.auto.commit`, `interceptor.classes`; `kafka.group.id` is allowed with a warning |
| Rate limits | `maxOffsetsPerTrigger`, `minOffsetsPerTrigger`, `maxTriggerDelay` (15m) |
| Parallelism | one task per partition range; `minPartitions` or `maxRecordsPerPartition` split ranges |
| New partitions | discovered with `subscribe`/`subscribePattern`, read from earliest; not with `assign` |
| Lag | progress metrics `min/avg/maxOffsetsBehindLatest`; listener commit for external tools only |
| Consumer cache | `spark.kafka.consumer.cache.capacity` 64, `...cache.timeout` 5m |
| Avro / Protobuf | `from_avro`, `from_protobuf`; `mode` `FAILFAST` by default; strip Confluent's 5-byte prefix |
| Bad records | parse permissively, keep raw bytes, route `_corrupt_record` rows to a quarantine sink |
| Sink columns | `value` required; `key`, `headers`, `topic`, `partition` optional; `topic` option wins |
| Delivery | at-least-once; effectively-once needs stable ids, merge or `batchId` |
| Security | `kafka.security.protocol`, SASL and SSL options on every node; delegation tokens optional |

### Practice

::: try
**1. Plan a batch.** A topic has three partitions with 3, 1 and 1 million unread records. `maxOffsetsPerTrigger` is 3 million and `minPartitions` is unset. How many records does each task read in the next batch and how many tasks run?
:::

?? Answer to 1
The cap is split in proportion to lag: 1.8, 0.6 and 0.6 million records, in three tasks (one per partition). Setting `minPartitions=6` would split the larger ranges into more tasks.

::: try
**2. Explain the empty lag dashboard.** A Burrow dashboard shows nothing for a new Structured Streaming job, which is processing data fine. Explain why and give two ways to see lag.
:::

?? Answer to 2
The source keeps offsets in its checkpoint and never commits to a Kafka consumer group, so tools reading `__consumer_offsets` see no group. Use `maxOffsetsBehindLatest` from `lastProgress` or a `StreamingQueryListener`, or commit the batch's end offsets to a monitoring-only group from the listener.

::: try
**3. Decode safely.** Write the first step of a pipeline that parses JSON `order_id LONG, amount DOUBLE` from `value`, keeps good rows and sends bad ones, with their coordinates, to a quarantine table.
:::

?? A solution to 3
```python
parsed = raw.select(F.from_json(F.col("value").cast("string"), "order_id LONG, amount DOUBLE, _corrupt_record STRING").alias("o"),
                    "value", "topic", "partition", "offset")
good = parsed.where("o._corrupt_record IS NULL").select("o.order_id", "o.amount", "partition", "offset")
bad = parsed.where("o._corrupt_record IS NOT NULL").select("topic", "partition", "offset", "value")
```
Use `foreachBatch` so both are written in one batch function, and alert on the bad-row count.

::: try
**4. Production incident.** After a restart of a Spark-to-Kafka job, the downstream team reports duplicate events in the output topic. Idempotence is on and `acks=all`. Diagnose and propose a fix.
:::

?? A solution to 4
The batch that was in flight at the crash was replayed with new producers, so its records were published again: the sink is at-least-once and idempotence covers only one producer session. Fix by adding a deterministic unique id (for example input topic, partition and offset) to each record and deduplicating in the consumers, or by writing the output to a keyed table with a merge using the batch id. Also check the transformation for non-deterministic functions, which would make the replay differ from the first attempt.

### What comes next

Everything so far treats the connector as one stage. The next section, [End-to-end streaming pipeline patterns](#pipelines), assembles it into complete pipelines: bronze, silver and gold layers, dead-letter queues, idempotent merges with `foreachBatch`, schema evolution and the operational runbook around the source and sink options in this section.
