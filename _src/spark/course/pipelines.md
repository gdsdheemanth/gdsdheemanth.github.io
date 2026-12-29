This section is for engineers who can already run a Structured Streaming query against Kafka and who now need to design the whole pipeline around it, the way a senior interview or a design review asks for it. It assumes [Kafka source and sink in Spark](#sparkkafka) (offsets, `maxOffsetsPerTrigger`, the offset and commit logs), [Fault tolerance and delivery semantics](#ft) (checkpoints, replay, idempotent sinks), [Event time, windows and watermarks](#eventtime) (lateness and watermarks) and [Kafka Streams and ksqlDB](#kstreams) (the alternative runtime). Table formats and system design are covered in the Data Engineering course, so this section links to [lakehouse formats](index.html#lakehouse) and [system design](index.html#design) instead of repeating them. [Spark Declarative Pipelines](#sdp) is the declarative way to express several of the patterns below.

**What you will be able to do afterwards**

- Draw and defend a reference architecture of Kafka, Spark, a lakehouse on MinIO or HDFS (Iceberg or Delta) and serving engines (Trino, ClickHouse, PostgreSQL), and say what each layer is allowed to assume about the one before it.
- Build the bronze, silver and gold layers with lossless ingest, in-batch and long-range deduplication, a quarantine path for bad records, stream-static enrichment and idempotent fan-out to several sinks.
- Move a database into the lake with Debezium and `foreachBatch` MERGE, including ordering, deletes, snapshots and the failure modes that corrupt tables quietly.
- Handle late events, replay and backfill without duplicates, and evolve schemas from producer to table without stopping the stream.
- Size Kafka partitions, Spark tasks, shuffle partitions, files and storage from one set of numbers, and monitor end-to-end freshness with a signal per hop.

**The mental model.** A streaming pipeline is a chain of *durable logs and tables*, each of which can be replayed to rebuild the next one. Kafka is the short-term log, bronze is the long-term log, silver is the cleaned table and gold is the business view. Spark is a stateless-looking worker between them whose only job is to read a range of the upstream layer and write it idempotently to the downstream layer. If every hop is idempotent and every layer can be rebuilt from the one before it, bugs, outages and schema changes become routine operations instead of incidents.

[[fig:medallion]]

[[fig:pipelines_arch]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From events to layered tables

The first two topics build the happy path. The reference architecture fixes what each layer stores and who is allowed to read it. The second topic then walks the moves that turn raw bytes into trustworthy rows: parse, validate, deduplicate, enrich and fan out.

The guiding rule is that each hop does one job and makes one promise. Bronze promises not to lose or alter anything. Silver promises typed, unique, valid rows. Gold promises numbers a business user can read. Mixing jobs across layers (for example, deduplicating inside the ingest job) is the usual reason a pipeline stops on bad data or cannot be replayed.

### The reference architecture and the medallion layers

::: plain
Think of a water system. Kafka is the pipe that brings water in fast but holds only a few days of it. Bronze is the reservoir that stores everything exactly as it arrived. Silver is the treatment plant that removes dirt and duplicates. Gold is the bottled water on the shelf, packaged for each customer. If the treatment plant is found to be faulty, you rerun it from the reservoir; you never ask the river to flow again.
:::

**What the pieces are, on open source and on-prem.** Producers (application services, Debezium connectors, file or API collectors) write to Kafka topics in a KRaft cluster. A Structured Streaming application on YARN or Kubernetes reads the topics and appends to Iceberg or Delta tables whose data files live on MinIO (S3-compatible) or HDFS, with a catalog (Hive Metastore, an Iceberg REST catalog or Nessie) holding table metadata. Trino queries the tables directly for ad hoc SQL. ClickHouse holds hot aggregates for dashboards. PostgreSQL holds small, key-addressed lookup data for applications. Airflow or a similar orchestrator runs the batch parts: compaction, correction jobs, backfills. The design pattern is covered at a higher level in [system design](index.html#design); the table-format mechanics are in [lakehouse formats](index.html#lakehouse).

**The three layers in detail.**

| Layer | Contents | Written by | Contract |
|---|---|---|---|
| Bronze | Raw `key` and `value` bytes (or JSON string) plus Kafka `topic`, `partition`, `offset`, `timestamp` and an ingest time | Spark streaming query, one per topic | Append-only, lossless, never fails on bad data |
| Silver | Parsed, typed, validated, deduplicated rows keyed by business identifiers | Spark streaming query reading bronze | Unique by event id or business key, schema enforced, bad rows in quarantine |
| Gold | Aggregates, wide denormalised tables, feature tables | Streaming or batch jobs reading silver | Stable names and definitions, documented grain |

Why have three layers when one job could do everything? Because they fail differently and are replayed differently. A parser bug found next month needs the raw bytes to re-parse; only bronze has them. A gold definition changes every quarter; it should be a cheap rebuild from silver, not a re-read from Kafka. Splitting also isolates risk: ingest has no business logic, so it almost never breaks, and its Kafka consumption keeps pace even while silver is being repaired.

**Why bronze is separate from Kafka.** Kafka retention is typically days, bounded by disk cost, and a consumer must be inside retention to read. Bronze costs object-store prices, keeps raw data for months or years, supports SQL, and carries the Kafka coordinates of every record, so you can trace any silver row back to the exact partition and offset it came from.

**Bronze ingest, kept deliberately simple.**

```python
bronze = (spark.readStream.format("kafka").option("subscribe", "orders")
          .option("kafka.bootstrap.servers", brokers).option("maxOffsetsPerTrigger", 5_000_000).load()
          .select("key", "value", "topic", "partition", "offset", "timestamp",
                  F.current_timestamp().alias("ingested_at")))
(bronze.writeStream.format("delta").option("checkpointLocation", chk + "bronze")
   .trigger(processingTime="1 minute").toTable("bronze.orders_raw"))
```

The snippet needs the `spark-sql-kafka-0-10` package and a Delta or Iceberg catalog, so it is syntax-checked only. For Iceberg, drop `.format("delta")`; `toTable` writes to whichever catalog the table name resolves to. Keep bronze free of parsing that can fail: a malformed message is just bytes to bronze, so the ingest never stops for bad data. Partition bronze by ingest date (for example `days(ingested_at)` in Iceberg), not by event time, because ingest time is always monotonic and every batch touches only today's partition.

**Gold and the serving layer.** Gold jobs are windowed aggregations with a watermark (see [Event time, windows and watermarks](#eventtime)) or periodic batch jobs. Which engine serves the result depends on the access pattern:

| Serving engine | Best for | How data gets there | Idempotency trick |
|---|---|---|---|
| Trino on the lakehouse tables | Ad hoc SQL, joins across tables, minutes of freshness | Nothing to copy; it reads Iceberg or Delta files | Table commits are atomic snapshots |
| ClickHouse | Sub-second dashboards on large aggregates | `foreachBatch` writes via JDBC or a Kafka-fed table | `ReplacingMergeTree` keyed by window and dimension, or insert deduplication tokens |
| PostgreSQL | Point lookups by key for an application | `foreachBatch` upsert with `INSERT ... ON CONFLICT DO UPDATE` | Primary key is the idempotency key |

> **Tip:** Treat serving stores as *rebuildable caches* of gold. If ClickHouse or PostgreSQL is lost, you re-run a batch from the gold table. Never make a serving store the only copy of anything.

**Fan-out to several sinks from one query.** One `foreachBatch` can write the same batch to the lake, to PostgreSQL and to a Kafka topic. Persist the batch DataFrame so it is computed once, write to each sink, then unpersist, and make each write idempotent keyed on `batch_id` or a natural key, because a crash between two sink writes replays the whole batch to all sinks. The alternative is one query per sink, each with its own checkpoint: slower (the source is read several times) but failures stay independent. Choose fan-out in one query when the sinks must stay in step; choose separate queries when one slow sink must not hold back the rest. See [Fault tolerance and delivery semantics](#ft) for why replays happen and why idempotence is the answer.

::: deeper
**Why one query per layer, not one giant query.** A single query that reads Kafka and writes bronze, silver and gold in one `foreachBatch` is tempting, but it ties three failure domains to one checkpoint. A schema bug in the silver logic fails the whole batch, bronze receives nothing, and Kafka offsets stop advancing. Bronze as its own query means consumption always continues. The cost is that silver reads bronze as a streaming *table* source, so its latency is the sum of two commit intervals.

**Streaming reads from Iceberg and Delta.** Silver reads bronze with `spark.readStream.table("bronze.orders_raw")`. Both table formats expose append-only commits as a stream of micro-batches. Iceberg's streaming read follows snapshots and, by default, fails if it meets an overwrite or delete snapshot, unless you set `streaming-skip-overwrite-snapshots` or `streaming-skip-delete-snapshots` to `true`; Delta behaves the same with `ignoreDeletes` and `ignoreChanges`. This matters for compaction: a maintenance job that rewrites data files produces replace-type snapshots, which Iceberg's streaming reader skips by design, but a deliberate bronze overwrite must be handled by recreating the downstream checkpoint.

**Small files.** A one-minute trigger writing to an object store creates one file per write task per batch. With 24 write tasks that is 24 files a minute, about 35,000 files a day per table. Query planning time, metadata size and `LIST` calls on MinIO all grow with file count. Compact on a schedule (Iceberg `CALL catalog.system.rewrite_data_files`, Delta `OPTIMIZE`) and expire old snapshots; schedule them as batch jobs on a different cluster slice so they do not compete with the stream. The longer discussion is in [lakehouse formats](index.html#lakehouse).

**Exactly-once at the table.** The checkpoint gives at-least-once planning with a replayable range; the table commit is what makes it effectively exactly once. Iceberg's Spark streaming sink records the query id and epoch id in the snapshot summary and skips an epoch it has already committed (an implementation detail of the sink, not a documented table property, so test it on the version you run); Delta's streaming sink uses an application id and batch id transaction record for the same purpose. For `foreachBatch` you get neither automatically: you own the idempotency.

**Medallion is a convention, not a feature.** Nothing in Spark knows about bronze or silver; they are naming and ownership rules. Some teams collapse bronze and silver for trusted internal topics with enforced schemas, and some add a "platinum" or feature layer. Adding a layer is justified when it has a different consumer, a different replay need or a different SLA, not for symmetry.

> **Interview:** "Design a pipeline from clickstream events to a dashboard with one minute freshness." A strong answer names the layers and what each promises, says bronze is lossless and append-only so ingest cannot break, uses `maxOffsetsPerTrigger` and a one-minute trigger, puts silver deduplication in an idempotent MERGE keyed by event id, writes the dashboard aggregate to ClickHouse with a key that makes retries harmless, and finishes with how it is monitored (consumer lag, batch duration, freshness of gold) and how it is rebuilt (replay from bronze). Mentioning that each hop can be re-run alone is what separates a senior answer.
:::

::: check
?? Why keep a bronze layer when Kafka already stores the events?
Kafka retention is limited; bronze keeps raw data indefinitely for replay, audits and rebuilding downstream tables after bugs, and it records topic, partition and offset for lineage.

?? Why is the bronze ingest query not allowed to parse or validate?
Parsing can fail on bad data, and a failing ingest stops consuming Kafka. Bronze stays lossless and simple so offsets always advance; parsing moves to silver, where failures go to quarantine.

?? When would you use one query per sink instead of fan-out inside one `foreachBatch`?
When one sink is slow or flaky and must not delay the others. Separate queries read the source several times and have separate checkpoints, but failures are independent.
:::

::: resources
- Blog: [Uber's Big Data Platform](https://www.uber.com/blog/uber-big-data-platform/) · Uber's description of ingestion, a data lake and layered tables at scale
- Blog: [Real-time exactly-once ad event processing](https://www.uber.com/blog/real-time-exactly-once-ad-event-processing/) · Uber's end-to-end exactly-once design with Kafka, Flink and Pinot (a different engine from Spark, useful for the idempotent-sink and replay ideas)
- Docs: [What is the medallion lakehouse architecture](https://www.databricks.com/glossary/medallion-architecture) · bronze, silver and gold definitions
- Docs: [Iceberg Spark structured streaming](https://iceberg.apache.org/docs/latest/spark-structured-streaming/) · streaming reads and writes, fanout, commit behaviour
- Docs: [Trino Iceberg connector](https://trino.io/docs/current/connector/iceberg.html) · querying the tables directly
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source options used by the ingest
:::

### Silver: parsing, deduplication, dead letters and enrichment

::: plain
Silver is the quality-control line in a factory. Every item from the reservoir is inspected: items that are broken go into a reject bin with a note saying why, items that arrived twice are thrown out once, and good items get the customer's details stamped on before they move on. The line must give the same result whether it runs once or is restarted halfway through.
:::

**One `foreachBatch`, four jobs.** The silver query reads bronze and uses `foreachBatch` so that it can run several writes and a MERGE in one place.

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

The snippet is syntax-checked only (it needs a table catalog). Read it as four steps: parse with an explicit schema, split good from bad, deduplicate inside the batch, and MERGE with "insert when not matched". `from_json` returns a null struct for unparseable text rather than failing, which is what makes the split possible. Run the same logic on a replayed batch and the MERGE finds every `event_id` already present and inserts nothing; that is the idempotence.

**Deduplication has three scopes.** Producers retry, so duplicates exist at three distances:

| Scope | Method | State or cost | Covers |
|---|---|---|---|
| Inside one batch | `dropDuplicates(["event_id"])` | None beyond the batch | Retries that arrive together |
| Within a time bound, stream to stream | `withWatermark` plus `dropDuplicatesWithinWatermark(["event_id"])` | State keyed by event id, expired by the watermark | Retries within the allowed delay, no table lookup |
| Across all history | MERGE with `WHEN NOT MATCHED` against the table | A join against the silver table, cost grows with table size unless pruned | Replays and late duplicates |

Use the middle method in a pure streaming dedup query (see [Stateful operators and state stores](#stateful) for the state it keeps) and the MERGE when the sink is a table and replays matter. A good production pattern uses both: the in-batch drop shrinks the MERGE source, and the MERGE is the final guarantee. Constrain the MERGE with a partition predicate on the target (for example only the last two days of `event_date`) so it does not scan the whole table.

> **Pitfall:** `dropDuplicates(["event_id"])` on a streaming DataFrame *without* a watermark keeps every id forever, so state grows without bound. Inside `foreachBatch` the DataFrame is a plain batch DataFrame, so the call is safe there, but then it only removes duplicates within that one batch.

**Dead-letter output.** A bad record is data too. Write it with the original bytes, the Kafka coordinates, the batch id and a reason, to a quarantine table (or a dead-letter Kafka topic when another team owns the fix). Three rules keep it useful: store the raw payload untouched so a fixed parser can reprocess it; record a machine-readable reason (`PARSE_ERROR`, `MISSING_KEY`, `BAD_ENUM`) so alerts can count by reason; and alert on the *rate* of quarantined rows, because a sudden jump means an upstream change, not random noise. Quarantine also needs a replay path: after the fix, a small batch job reads quarantined rows, runs them through the corrected logic and MERGEs them into silver.

**Enrichment.** Events usually carry ids; users want names and segments.

- **Stream-static join.** Join the batch to a dimension table read as a static table. Each micro-batch sees the dimension version current at the start of that batch. This suits slowly changing reference data (country codes, product catalogue).
- **Point-in-time correctness.** If a fact must carry the dimension value *as of the event time* (the customer's tier on the day of the order), keep the dimension as a Type 2 slowly changing dimension with `valid_from` and `valid_to` and join on key plus `event_time >= valid_from AND event_time < valid_to`. A plain latest-value join silently rewrites history on replay.
- **Fast-changing state** (current account balance, live inventory). A table snapshot is too stale. Use a stream-stream join (state held by Spark), or a per-batch lookup in a low-latency store such as PostgreSQL or Redis, batched with `mapPartitions` and a connection pool.

Missing dimension rows are the usual defect: an order arrives before its customer exists. Either left-join and keep the row with null attributes plus a `dim_missing` flag for a later repair job, or hold the row in a retry table. Never drop the fact.

::: deeper
**What `MERGE` costs.** On Iceberg `MERGE INTO` plans a join between the incoming rows and the target, then rewrites the affected files (copy-on-write) or writes delete files (merge-on-read, controlled by `write.merge.mode`). Insert-only MERGE (`WHEN NOT MATCHED` only) writes just new files, which is why it is far cheaper than update-heavy MERGE. Spark must also have the Iceberg SQL extensions enabled (`spark.sql.extensions=org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions`). If the target is partitioned by a column the MERGE condition does not constrain, every batch scans all partitions.

**Batch size and the MERGE.** One MERGE per batch means batch size trades latency against file count and merge overhead. A one-minute batch of 1.2 million rows merged into a table of billions needs a pruned join, or its time is dominated by the target scan, not the data. Add the partition predicate to the `ON` clause and cluster or sort the target by `event_id` hash bucket if lookups are slow.

**`from_json` schema choices.** `from_json` always needs an explicit schema (a `StructType` or a DDL string); it does not infer one. Mode matters: the default `PERMISSIVE` yields nulls for unparseable fields, so a record with *some* fields valid is not null and passes the `e IS NOT NULL` check. If required-field validity matters, test the required fields explicitly, as the `order_id` check above does.

**Idempotent PostgreSQL writes.** Inside `foreachBatch`, write with JDBC to a staging table, then run one `INSERT ... SELECT ... ON CONFLICT (key) DO UPDATE` and truncate staging, all in one transaction. A replayed batch rewrites the same keys to the same values. For exactly-once without natural keys, store the last `batch_id` per query in a control table in the same transaction and skip a batch whose id is not newer.

> **Interview:** "How do you make the sink idempotent and what if the same batch is retried after a partial write?" Answer: the checkpoint's offset log fixes the offset range of a batch, so a retry processes the same rows. The sink write is then keyed, either by MERGE on a unique event id or an upsert on a primary key, or by recording the batch id in the same transaction. Partial writes to several sinks are safe because every sink is idempotent, so the whole batch is simply run again. Add that `foreachBatch` gives at-least-once, not exactly-once, and the idempotent key is what upgrades it.
:::

::: check
?? How do you make a `foreachBatch` write to silver idempotent?
MERGE on a unique event id (insert when not matched), after deduplicating within the batch, so a replayed batch inserts nothing new.

?? Why does `from_json` plus `e IS NULL` not catch every bad record?
In permissive mode a record with some valid fields yields a non-null struct with null fields, so required fields such as `order_id` must be checked explicitly.

?? A fact needs the customer tier as it was on the order date. What join do you use?
Keep customers as a Type 2 slowly changing dimension and join on the customer key plus the validity range that contains the event time.
:::

::: resources
- Docs: [Structured Streaming programming guide: streaming deduplication](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#streaming-deduplication) · `dropDuplicates` and `dropDuplicatesWithinWatermark`
- Docs: [Using foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) · the idempotence warning and the fan-out pattern
- Docs: [Iceberg Spark writes: MERGE INTO](https://iceberg.apache.org/docs/latest/spark-writes/) · copy-on-write and merge-on-read behaviour
- Docs: [PostgreSQL INSERT ... ON CONFLICT](https://www.postgresql.org/docs/current/sql-insert.html) · the upsert used for serving lookups
- Book: [Delta Lake and Iceberg guides on japila](https://books.japila.pl/delta-lake-internals/) · how streaming sinks and MERGE are implemented
:::

## Changing data: CDC, late events and replay

Event streams only append. Real systems also update rows, deliver events late and need corrections months afterwards. These two topics cover the cases where the neat append-only picture breaks: a database that changes in place, and data that arrives, or must be recomputed, out of order.

### CDC from a database with Debezium

::: plain
Change data capture is a court reporter sitting next to a database. Instead of photographing the whole database every night, the reporter writes down every change as it happens, in order, with a page number. To rebuild the database in the lake you replay the transcript, and if two entries are about the same row, only the latest page number matters.
:::

**What Debezium does.** Debezium runs as a source connector inside Kafka Connect. It reads the database's own change log (the write-ahead log and a replication slot in PostgreSQL, the binlog in MySQL) and writes one Kafka topic per table, named `<topic.prefix>.<schema>.<table>`. The record key is the table's primary key, so all changes to one row go to one partition and stay in order. The value is an envelope:

| Field | Meaning |
|---|---|
| `op` | `c` create, `u` update, `d` delete, `r` read (a row copied during the initial snapshot) |
| `before` | The row before the change; for PostgreSQL it is complete only with `REPLICA IDENTITY FULL`, otherwise it carries just the key |
| `after` | The row after the change; null on delete |
| `source` | Database, table, `ts_ms`, and the log position (`lsn` for PostgreSQL, `file` and `pos` for MySQL) |
| `ts_ms` | When Debezium processed the event |

The connector first takes a snapshot of existing rows (`op = r`), then streams changes. After a delete it can emit a tombstone (a record with a null value) so that log compaction can drop the key; the sink should ignore tombstones.

**From envelope to table, step by step.**

1. Bronze stores the raw envelope as it arrived, exactly like any other topic.
2. In the silver `foreachBatch`, parse the envelope with an explicit schema. Compute the effective row (`after`, or `before` for a delete), the key and a monotonic **ordering column** from the log position.
3. **Reduce each batch to the latest change per key.** A one-minute batch may hold five updates to the same row; MERGE requires at most one source row per target row or it fails with an error about multiple matches.
4. MERGE into the target: delete when `op = 'd'`, update when matched and the incoming position is newer than the stored one, insert when not matched.

```python
w = Window.partitionBy("id").orderBy(F.col("pos").desc())
latest = b.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
```

On a test batch with five changes (rows 1 and 2, including a delete of row 1 at position 110) this prints on Spark 4.3.0:

```text
+---+---+------+-----+---+
| id| op|before|after|pos|
+---+---+------+-----+---+
|  1|  d|     b| NULL|110|
|  2|  u|     x|    y|103|
+---+---+------+-----+---+
```

Each key appears once, carrying its latest operation, so the following MERGE (`WHEN MATCHED AND s.op = 'd' THEN DELETE`, `WHEN MATCHED AND s.pos > t.pos THEN UPDATE SET *`, `WHEN NOT MATCHED AND s.op <> 'd' THEN INSERT *`) is deterministic. The `pos > t.pos` guard makes replays harmless: a replayed batch finds the stored position already equal or newer and does nothing.

> **Pitfall:** Do not order by `ts_ms` or by Kafka timestamp. Clocks can tie and skew. Order by the database log position (`lsn`, or binlog file plus offset), which is the database's own total order. Compare it as a number, not a string.

> **Pitfall:** An inactive PostgreSQL replication slot makes the server keep WAL files until the connector reads them. A stopped connector can fill the database disk. Monitor slot lag and the connector's status from the Connect REST API, and set Debezium heartbeats so the slot advances even for quiet tables.

**Deletes.** Decide deliberately. A hard delete in the lake loses history; a soft delete keeps the row with `is_deleted = true` and a `deleted_at`, which suits analytics and audit. Many teams keep a full history table (every change appended, an SCD Type 2 view) beside the current-state table.

**Schema changes** in the source flow through the connector (with the Avro or JSON schema in the registry) and into the table; the evolution topic below covers the mechanics.

**Declarative alternative.** [Spark Declarative Pipelines](#sdp) offer Auto CDC flows, which take the key and the sequencing column and maintain the target as SCD Type 1 or 2 without hand-written MERGE; read that section for what is available in the Spark version you run.

[[fig:cdcFlow]]

::: deeper
**Ordering and partitions.** Kafka guarantees order per partition only. Debezium keys by primary key, so one row's changes are in order, but changes to *different* rows can interleave across partitions. That is fine for a keyed MERGE. It is not fine for multi-table transactions: an order and its line items arrive on different topics and may be applied in different batches, so silver can briefly show an order without lines. Debezium can emit transaction boundary events; most pipelines accept eventual consistency and let gold jobs read only data older than a few minutes.

**Snapshot plus stream handover.** During the initial snapshot the connector reads rows while the database keeps changing. Debezium records the log position where the snapshot started and then streams from there, so changes made during the snapshot appear again as stream events. Because your MERGE is keyed and position-guarded, applying a snapshot row and a later update in either order converges to the right state. Incremental (signal-based) snapshots re-read a table in chunks without stopping the stream, useful for backfilling one table after a fix.

**Outbox pattern.** For events produced by services rather than raw table changes, services write an event row to an outbox table in the same transaction as the business change, and Debezium publishes the outbox rows. This avoids dual writes (database plus Kafka) that can disagree. The lake then ingests business events, not table internals.

**Flattening.** The `ExtractNewRecordState` single message transform flattens the envelope to just the row, optionally adding `__op` and `__source_ts_ms` fields. It is convenient but drops `before`; keep the full envelope in bronze regardless and flatten in silver so you can reprocess.

**Failure modes.** A connector restart replays from the last committed offset in Connect's own offsets topic, so events can repeat: this is why the position guard exists. Losing the replication slot or the retained binlog forces a new snapshot and a gap in the stream; compare row counts between source and silver on a schedule. Very wide tables with TOAST or large objects can produce `unavailable.value.placeholder` markers for unchanged large columns in PostgreSQL updates; the MERGE must keep the old value in that case rather than overwrite it.

> **Interview:** "Why must the CDC batch be reduced before MERGE, and what is the ordering key?" Answer: a batch can hold several changes to one key and MERGE needs one source row per target row; keeping the highest log position per key gives the final state. The ordering key is the database's log position, such as the PostgreSQL LSN, because timestamps can tie or skew. The MERGE also compares the position with the stored one so replays are no-ops.
:::

::: check
?? Why must a CDC batch be reduced to the latest change per key before MERGE?
A batch can contain several changes to the same row; MERGE with multiple matching source rows fails or applies changes in the wrong order.

?? Which field orders CDC events correctly, and why not the Kafka timestamp?
The database log position (LSN, or binlog file and offset). Timestamps can tie or skew; the log position is the database's own total order.

?? What can a stopped Debezium PostgreSQL connector do to the source database?
The replication slot keeps WAL until the connector reads it, so a long stop can fill the database disk. Monitor slot lag and use heartbeats.
:::

::: resources
- Docs: [Debezium PostgreSQL connector](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) · envelope, snapshots, replication slots, heartbeats
- Docs: [Debezium event flattening (ExtractNewRecordState)](https://debezium.io/documentation/reference/stable/transformations/event-flattening.html) · the flatten transform and its options
- Docs: [Debezium outbox event router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html) · the outbox pattern
- Docs: [Iceberg Spark writes: MERGE INTO](https://iceberg.apache.org/docs/latest/spark-writes/) · conditional MERGE clauses for deletes and updates
- Docs: [Delta Lake MERGE](https://docs.delta.io/latest/delta-update.html) · upsert and delete patterns, including the multiple-match error
:::

### Late data, replay and backfill

::: plain
A newspaper prints the morning edition at a fixed time. A late story is either squeezed into tomorrow's paper with a correction note, or the whole paper is reprinted from the archive. Streaming pipelines do the same: allow a limited wait, then correct afterwards. The archive, bronze, is what makes reprinting possible.
:::

**Three kinds of "late".** They need different fixes, so name them first.

| Case | Example | Fix |
|---|---|---|
| Late within the watermark | A mobile event arrives 5 minutes after its window | The watermark waits; the window is still open and updated |
| Late beyond the watermark | A device syncs after being offline for hours | Dropped by stateful operators; route to a correction path |
| Wrong or missing data | A parser bug, a bad deploy, a lost batch | Replay or backfill and rewrite the affected range |

**Choosing the watermark.** Measure it. Compute the distribution of `ingest_time - event_time` from bronze (p50, p99, p99.9) and set the watermark near the percentile your SLA needs. A watermark of 10 minutes means windows close 10 minutes after the latest event time seen and state is kept that long; it costs state size and output delay, not data loss in bronze. Details are in [Event time, windows and watermarks](#eventtime).

**The correction path.** Events later than the watermark are still in bronze. A scheduled batch job (hourly or daily) recomputes the last N days of silver aggregates or gold partitions from bronze and overwrites them atomically (Iceberg `INSERT OVERWRITE` by partition, or MERGE). The stream gives a fast, slightly incomplete answer; the batch job gives the final one. This is the lambda idea applied only to a thin recent slice, with the same transformation code shared between both paths so they cannot drift.

**Replay.** Choose the cheapest source that still has the data.

1. **Within Kafka retention.** Start a *new* query with a new checkpoint location and `startingOffsetsByTimestamp` (or `startingOffsets` as JSON) set to the start of the bad range, and write to the same tables idempotently (MERGE or partition overwrite). Never delete or edit the old checkpoint of a running query; run the repair beside it or after stopping it.
2. **Beyond retention.** Read bronze as a batch table filtered by ingest date or Kafka offsets, run the same transformation code, and write silver and gold for the affected range. This is why bronze keeps raw data.
3. **For a changed definition** (a new column in gold), rebuild gold from silver and leave bronze and silver alone.

[[fig:pipelines_replay]]

**Backfill without breaking the live stream.** Run it as a separate batch job on its own resources, write to a staging table or partition, validate counts and sums against the live table, then swap or MERGE in. Put the backfill on a lower fair-scheduler pool or a separate queue so it cannot starve the streaming query. Keep a runbook entry for the date range and the code version used.

> **Tip:** Make the transformation a plain function from DataFrame to DataFrame, used both in the streaming `foreachBatch` and in the backfill job. Then replay and live processing cannot diverge.

::: deeper
**State and replay.** A replay through a stateful operator with a *new* checkpoint starts with empty state, so deduplication or windowing across the start of the replayed range sees no history. Start the replay slightly earlier than the bad range (by at least the watermark) and write idempotently so the overlap is harmless. Changing the number of shuffle partitions of a stateful query is not possible on an existing checkpoint, so a replay with a different parallelism needs a new checkpoint anyway; see [Stateful operators and state stores](#stateful).

**Offsets by timestamp.** `startingOffsetsByTimestamp` resolves, per partition, the earliest offset whose Kafka timestamp is at or after the given time, so skewed producer clocks or `LogAppendTime` versus `CreateTime` topic settings change what "start at 10:00" means. Check `message.timestamp.type`. Options and the failure behaviour when no offset exists are in [Kafka source and sink in Spark](#sparkkafka).

**Order of operations in a repair.** Stop downstream consumers or pause the gold job, fix and deploy the code, run the replay into silver, verify, rebuild gold from the repaired silver, then resume. Resuming gold first writes new numbers on old, wrong silver.

**Late data in partitioned aggregates.** If gold is partitioned by event date, a late event rewrites an old partition. With Iceberg, rewrite only that partition (dynamic partition overwrite or MERGE with a partition predicate); with Delta, `replaceWhere`. A full-table rewrite per late event defeats the point.

**Compaction versus replay.** Compaction rewrites files while a replay may be MERGEing the same partition. Iceberg detects conflicting commits and retries or fails, so run maintenance and backfills in separate time windows or lock the partition via the orchestrator.

> **Interview:** "Kafka retention is 7 days and a bug has corrupted 30 days of silver. What do you do?" Answer: Kafka cannot help, bronze can. Fix the code, stop or pause the gold jobs, run a batch job from bronze over the 30 days using the shared transformation, write to silver by partition overwrite or MERGE so it is idempotent, validate row counts against bronze and source totals, rebuild gold from silver, resume streaming, and add a test for the bug. Mention doing it in daily slices to bound resources and so a failed slice can be re-run alone.
:::

::: check
?? Kafka retention is 7 days and you found a bug affecting the last 30 days. How do you fix the data?
Rebuild silver and gold for the affected period from bronze with the corrected logic, writing idempotently.

?? How do you choose a watermark?
Measure the distribution of ingest time minus event time in bronze and pick the percentile your accuracy SLA needs, accepting that larger values cost more state and delay output.

?? Why start a replay earlier than the bad range?
A new checkpoint has empty state, so deduplication and windows need history; starting earlier by at least the watermark rebuilds that state, and idempotent writes make the overlap harmless.
:::

::: resources
- Docs: [Handling late data and watermarking](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · what the watermark drops and when
- Docs: [Kafka source options: startingOffsetsByTimestamp](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · replay positions
- Docs: [Iceberg Spark writes: INSERT OVERWRITE](https://iceberg.apache.org/docs/latest/spark-writes/) · dynamic partition overwrite for corrections
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · prefix integrity, replay and code updates
:::

## Evolving and operating the pipeline

A pipeline that works on day one must keep working when producers add fields, traffic triples and someone asks why the dashboard is late. The last two topics cover change over time (schemas) and the numbers and signals that keep the whole chain healthy (sizing and freshness).

### Schema evolution from producer to table

::: plain
A schema is a form that every producer fills in. If someone adds a new box to the form, old readers must still make sense of new forms and new readers of old ones. Evolution rules are the agreement about which changes are allowed: adding an optional box is fine; renaming or deleting a box that others read is not.
:::

**Where schemas live at each hop.**

| Hop | What holds the schema | Typical change |
|---|---|---|
| Producer to Kafka | Schema Registry (Avro, Protobuf or JSON Schema) or a documented JSON contract | New optional field |
| Kafka to bronze | None: bronze stores the raw value | Nothing breaks |
| Bronze to silver | The explicit schema in `from_json` or `from_avro` | Silver must learn the new field |
| Silver table | Table metadata in Iceberg or Delta | `ADD COLUMN` |
| Gold and serving | SQL definitions, ClickHouse and PostgreSQL DDL | Extra column propagated deliberately |

**Registry compatibility.** A registry checks each new schema version against earlier ones. `BACKWARD` (the usual default) means consumers on the new schema can read data written with the previous one, so you may delete fields or add fields with defaults; upgrade consumers first. `FORWARD` means old consumers can read new data; upgrade producers first. `FULL` means both. The `_TRANSITIVE` variants check against all earlier versions, not only the latest. Pick the mode by who you can upgrade first: with many unknown consumers, favour `FULL_TRANSITIVE`-style rules and add only optional fields.

**Safe and unsafe changes.**

| Change | Safe? | Why |
|---|---|---|
| Add an optional field with a default | Yes | Old data reads with the default |
| Add a required field with no default | No | Old data has no value |
| Remove a field | Only if no reader needs it | Readers of the old schema lose it |
| Rename a field | No | It reads as a delete plus an add; use an alias or add the new field and keep the old for a period |
| Widen a type (int to long) | Usually | Narrowing or changing type class breaks readers and table columns |

**How a new column reaches the table.** Because bronze stores raw bytes, the stream never stops when a producer adds a field; the new field is simply unused. To adopt it, three things change together: the silver parsing schema, the silver table (`ALTER TABLE silver.orders ADD COLUMN coupon_code string`, a metadata-only operation in Iceberg and Delta) and any gold logic that should use it. Order matters. Alter the table first, then deploy the job that writes the column, then update readers. Old files have no value for the column and read back as null. Rows already in bronze can be re-parsed to fill the column historically through the backfill path.

**Letting tables adapt automatically.** Delta supports `mergeSchema` on write and an auto-merge setting that adds new columns found in the incoming DataFrame; Iceberg evolves through explicit `ALTER TABLE` and can accept new columns on write when the table property `write.spark.accept-any-schema` is set together with the `mergeSchema` write option. Automatic evolution is convenient for trusted internal topics and risky for open ones: a producer typo creates a permanent new column. Prefer explicit changes reviewed in code, and use automatic evolution only with an allow-list of columns.

> **Pitfall:** A stateful streaming query stores rows in the state store with the schema at the time. Changing the grouping key or value columns of a stateful operator is not compatible with an existing checkpoint; start a new query with a new checkpoint and replay from bronze.

::: deeper
**Why Iceberg renames are safe.** Iceberg tracks columns by unique field id, not by name or position. A rename changes only the name for that id, a drop removes the id, and adding a column creates a fresh id, so an old data file can never be misread as a different column. Parquet files written before the change stay valid. That makes `ALTER TABLE ... RENAME COLUMN` a metadata change in Iceberg and a safe one for existing files, although downstream SQL and serving stores still need the new name. Delta achieves renames through column mapping mode, which must be enabled on the table first. See [lakehouse formats](index.html#lakehouse).

**Avro in Spark.** `from_avro` needs the `spark-avro` package. Kafka messages written with the Confluent serializer start with a magic byte and a four-byte schema id before the Avro payload, so Spark must skip five bytes (or use a library that understands the wire format) and resolve the id through the registry; passing the raw `value` to a plain `from_avro` with a fixed schema fails or produces garbage. Reading with a fixed *reader* schema while writers evolve works only when the reader schema is compatible with each writer schema.

**Contracts at the boundary.** Compatibility checks in the registry fail the *producer* at publish time, which is where you want the failure. For JSON topics with no registry, add a schema contract test in the producer's CI and an alert on the rate of quarantined rows in silver (see the silver topic), which becomes the early warning for an unannounced change.

**Type drift.** A producer sends `"price": 12` for months and one day `"price": "12.0"`. A strict `from_json` schema yields null for that field. Quarantine rows where required typed fields are null after parsing, and keep the raw value so a repaired parser can reprocess them.

> **Interview:** "A producer team adds a field and renames another. How do you roll it out without downtime?" Answer: the rename is a breaking change, so split it. Add the new field as optional while keeping the old one, let the registry compatibility check pass, add the column to silver with `ADD COLUMN` before deploying the job that writes it, migrate readers to the new name, then remove the old field after all consumers are off it. Bronze never breaks because it stores raw bytes, and history is backfilled from bronze if needed.
:::

::: check
?? Which layer keeps working untouched when a producer adds a field, and why?
Bronze, because it stores raw bytes and does no parsing; the new field is simply ignored until silver adopts it.

?? In what order do you roll out a new column to silver?
Alter the table to add the column, deploy the job that writes it, then update readers; old rows read back as null and can be backfilled from bronze.

?? Why is renaming a field a breaking change even if both names are strings?
Consumers see a delete plus an add, so readers using the old name lose data; introduce the new field alongside the old one and remove the old later.
:::

::: resources
- Docs: [Schema evolution and compatibility (Confluent Schema Registry)](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html) · the compatibility modes and the upgrade order
- Docs: [Iceberg schema evolution](https://iceberg.apache.org/docs/latest/evolution/) · add, drop, rename and type promotion by field id
- Docs: [Delta Lake schema evolution](https://docs.delta.io/latest/delta-batch.html#schema-validation) · `mergeSchema` and validation rules
- Docs: [Debezium Avro serialization](https://debezium.io/documentation/reference/stable/configuration/avro.html) · registry integration for CDC topics
- Docs: [Spark Avro data source](https://spark.apache.org/docs/latest/sql-data-sources-avro.html) · `from_avro` and its options
:::

### Sizing the pieces together and monitoring end-to-end freshness

::: plain
A pipeline is a set of pipes joined end to end, and water flows only as fast as the narrowest pipe. Sizing means measuring each pipe's width at the same flow rate. Monitoring means putting a gauge at every joint, so when the tap runs slow you know which pipe is blocked.
:::

**A worked example.** Assumptions: 20,000 events per second, 1 KB average JSON record, Kafka compression about 3x, Parquet with zstd about 5x smaller than JSON, one-minute trigger, 7 days of Kafka retention, replication factor 3. These ratios are placeholders to be measured on the real data.

| Quantity | Calculation | Result |
|---|---|---|
| Ingress | 20,000 x 1 KB | about 20 MB/s, 1.7 TB a day uncompressed |
| Kafka storage | 1.7 TB / 3 x 7 days x 3 replicas | about 12 TB across the cluster |
| Records per batch | 20,000 x 60 s | 1.2 million records, about 1.2 GB |
| Kafka partitions | target 2 MB/s per partition on the consumer side, 20 / 2 | at least 10; choose 24 for growth and a divisible task count |
| Spark read tasks | one per partition, or more with `minPartitions` | 24 |
| Shuffle partitions (silver MERGE or aggregation) | 1.2 GB per batch, aim for 100 to 200 MB per task | 6 to 12 (not the default 200) |
| Bronze Parquet per batch | 1.2 GB / 5 | about 240 MB, about 10 MB per file over 24 tasks |
| Files per day, bronze | 1,440 batches x 24 files | about 35,000, compacted to about 1,400 files of 256 MB |
| Bronze growth | 240 MB x 1,440 | about 345 GB a day, about 10 TB a month |

Reading the table top-down shows where each decision bites. Kafka partitions set read parallelism and cannot be reduced later without recreating the topic; start with headroom. `spark.sql.shuffle.partitions` defaults to 200, which would make 6 MB tasks for this batch (see [Shuffle](#shuffle) for the sizing rule) and is fixed for the life of a stateful query's checkpoint, so choose it before first start. The trigger interval and `maxOffsetsPerTrigger` set batch size: a 5 million record cap is about four times the normal batch and protects the cluster after an outage, when the first batches would otherwise be enormous. Capacity for the stream must be enough to run a batch in well under the trigger interval (here, a 20 second run in a 60 second window is 33 percent utilisation, leaving room to catch up after a stall).

**Catching up after downtime.** If the pipeline is down one hour, 72 million records are waiting. At `maxOffsetsPerTrigger` of 5 million, the pipeline needs 15 batches, and each should finish faster than the interval to shrink the backlog. If a batch takes 60 seconds, it never catches up. This is why spare capacity and a catch-up cap are sizing inputs, not details.

**Serving sizes.** ClickHouse receives aggregates (rows per window and dimension), not raw events, so its volume is orders of magnitude lower; batch the inserts. PostgreSQL gets only the keys that changed; size its connection pool to the number of concurrent `foreachBatch` writers, not to the number of tasks.

[[fig:pipelines_fresh]]

**Freshness is a chain of signals.**

| Hop | Signal | Where to read it |
|---|---|---|
| Producer to Kafka | Producer error and retry rate, request latency | Client metrics |
| Kafka consumption | Lag in records: latest offset minus end offset | Streaming progress `sources[].latestOffset` versus `endOffset`, broker consumer-group metrics |
| Spark batch | `triggerExecution`, `addBatch`, input rate versus processed rate | `StreamingQueryProgress` and the Structured Streaming tab |
| Commit | Time since the last snapshot of each table | Table metadata (snapshot timestamp) |
| Serving | Age of the last successful sync | A heartbeat row written by the job |

The decisive metric is the one a business user sees: **freshness of gold**, defined as `now() - max(event_time)` of the newest row in the table (or in each key partition for a skewed stream). Add a *canary*: a synthetic event emitted every minute from a known producer, whose arrival in each layer is checked. The canary shows the whole chain is alive even when real traffic is low, where a lag metric alone reads zero. Alert on freshness against the budget in the figure (not on every individual hop), then use the per-hop signals to find the cause. Also alert on the other three silent failures: input rate far below normal (producers stopped), quarantine rate above normal (upstream change) and processed rate below input rate for several batches (falling behind). Dashboards for these are covered in [Monitoring and operating streaming queries](#ssops).

::: deeper
**Partition count versus tasks versus shuffle partitions.** Three numbers describe three stages of one batch. Read stage: tasks equal Kafka partitions unless `minPartitions` splits ranges. Shuffle stage: tasks equal `spark.sql.shuffle.partitions` (or AQE's coalesced count in batch jobs; streaming queries do not use AQE for stateful shuffles). Write stage: tasks equal the partitions of the DataFrame being written, producing that many files. A mismatch causes either idle cores (24 read tasks on 100 cores) or tiny files (200 shuffle tasks writing 6 MB each). Align the write partitioning explicitly with `coalesce` or a repartition for the sink when files are too small, and size executors so the read stage fills the cluster.

**Skew.** One hot Kafka key makes one partition, and so one task, much heavier. Salt hot keys downstream or choose a better partitioning key at the producer. For skewed MERGE keys, see [Data skew and how to fix it](#skew).

**Latency tiers.** A one-minute trigger gives minute-level freshness. Continuous low-latency needs [Real-time mode](#rtm) or Kafka Streams ([Kafka Streams and ksqlDB](#kstreams)); the lakehouse commit rate then becomes the limit, because each commit costs metadata work and files. Common practice is two tiers: a fast path straight to a serving store, and the lakehouse as the slower, authoritative path.

**Backpressure and cluster sharing.** Cap with `maxOffsetsPerTrigger`; run streaming and batch workloads on separate YARN queues or Kubernetes namespaces with resource quotas so a heavy backfill cannot starve the stream. Dynamic allocation is limited for streaming queries; plan fixed executors with headroom.

**Cost view.** Storage dominates long-term (bronze grows 345 GB a day in the example), so set lifecycle rules, move old bronze partitions to cheaper tiers, and expire Iceberg snapshots. Compute is paid every minute, so choose the largest trigger interval the business accepts. System-level cost and design trade-offs are discussed in [system design](index.html#design).

> **Interview:** "The dashboard is 20 minutes late. How do you find the cause?" Answer: walk the hops with a signal each. Check the canary to see which layer stopped receiving it. If Kafka lag is rising, check input rate versus processed rate and batch duration in the Spark UI; look for skew, spills or a slow sink. If lag is zero but the table snapshot is old, the commit is slow or failing (compaction conflict, catalog issue). If the table is fresh but the dashboard is not, check the serving sync job. State the fix you would apply for each case and the alert that would have caught it earlier.
:::

::: check
?? How would you pick the number of Kafka partitions for 20 MB/s of input?
Divide by the throughput a single consumer task can handle comfortably (for example 2 MB/s) to get a minimum, then add headroom, since partitions cannot be reduced later; 24 is a reasonable choice.

?? Why is lag alone a poor freshness alert?
Lag is zero when producers are silent or when the pipeline commits late; freshness of the gold table (now minus latest event time) plus a canary event catches both.

?? Why does the default of 200 shuffle partitions hurt a small streaming batch?
200 tasks over about 1 GB gives tiny tasks and many tiny output files, and the value is fixed for a stateful query once its checkpoint exists.
:::

::: resources
- Docs: [Monitoring streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · `StreamingQueryProgress` fields, input rate and latency
- Docs: [Kafka consumer lag and monitoring](https://kafka.apache.org/documentation/#monitoring) · broker and consumer metrics
- Docs: [Iceberg maintenance](https://iceberg.apache.org/docs/latest/maintenance/) · compaction and snapshot expiry
- Docs: [ClickHouse ReplacingMergeTree](https://clickhouse.com/docs/engines/table-engines/mergetree-family/replacingmergetree) · upsert-style tables for serving aggregates
- Docs: [Structured Streaming performance tips](https://spark.apache.org/docs/latest/streaming/performance-tips.html) · state store and shuffle partition guidance
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Layers | Bronze raw and lossless, silver typed and unique, gold business views; each rebuildable from the one before |
| Why bronze | Kafka retention is days; bronze keeps raw bytes, topic, partition and offset for months |
| Bronze rule | No parsing that can fail; partition by ingest date |
| Idempotent silver write | `foreachBatch` MERGE on a unique event id, `WHEN NOT MATCHED THEN INSERT` |
| Dedup scopes | In batch `dropDuplicates`; bounded stream `withWatermark` + `dropDuplicatesWithinWatermark`; all history MERGE |
| Bad records | Quarantine table or dead-letter topic with raw bytes, offset, batch id and reason; alert on rate |
| Enrichment | Stream-static join for slow dimensions; SCD Type 2 with validity range for point-in-time; stream-stream or lookup for fast-changing state |
| Fan-out | One `foreachBatch`: persist, write each sink idempotently, unpersist; or one query per sink for independence |
| CDC envelope | `op` c, u, d, r; `before`, `after`, `source` with log position |
| CDC ordering | Database log position (LSN or binlog file and offset), never wall-clock time |
| CDC batch rule | Keep the latest change per key, then MERGE with a `pos > stored pos` guard |
| Replication slot risk | A stopped connector keeps WAL growing; monitor slot lag, use heartbeats |
| Late data | Watermark from measured lateness; later events fixed by a correction batch from bronze |
| Replay | New checkpoint plus `startingOffsetsByTimestamp` inside retention; bronze batch rebuild beyond it |
| Schema rollout | Add optional field, alter table first, deploy writer, migrate readers, remove old field last |
| Registry modes | `BACKWARD` default: consumers upgrade first; `FORWARD`: producers first; `FULL` both |
| Sizing | Partitions by MB/s per task with headroom; shuffle partitions 100 to 200 MB each; files near 128 to 256 MB after compaction |
| Freshness | `now() - max(event_time)` of gold, plus a canary event; per-hop signals to diagnose |

### Practice

::: try
**1. Reduce a CDC batch.** A batch holds five Debezium changes to two rows (an insert, an update and a delete of row 1, an insert and an update of row 2). Write the PySpark that keeps one row per key, ordered by log position, and say which rows MERGE will insert, update and delete.
:::

?? A solution to 1
Use `row_number()` over `Window.partitionBy("id").orderBy(F.col("pos").desc())`, filter `rn = 1`. Row 1 keeps its delete event, so MERGE deletes it if present; row 2 keeps its update, so MERGE updates or inserts it.

```python
w = Window.partitionBy("id").orderBy(F.col("pos").desc())
latest = batch.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
```

::: try
**2. Size a pipeline.** A topic carries 5,000 events per second of 2 KB each. Pick the Kafka partition count, the trigger, the shuffle partitions for a one-minute trigger and the expected bronze file count per day, stating your assumptions.
:::

?? Answer to 2
Ingress is 10 MB/s, so at 2 MB/s per partition use at least 5, choose 12. A one-minute batch is 300,000 records or about 600 MB, so 3 to 6 shuffle partitions at 100 to 200 MB each. With 12 write tasks per batch there are 17,280 files a day before compaction (1,440 x 12); compact to roughly 128 to 256 MB files.

::: try
**3. Replay under retention.** Kafka keeps 7 days. A silver bug dropped orders with a null coupon code for 10 days. Write the plan to repair silver and gold.
:::

?? Answer to 3
Seven of the ten days are in Kafka, the rest only in bronze, so use bronze for all ten for one consistent path. Pause the gold job, fix the parser, run a batch job over bronze for the ten days in daily slices using the same transformation function, MERGE into silver by event id, verify counts against bronze, rebuild gold for those days from silver, resume gold, and add a test with a null coupon code.

::: try
**4. Production task: the dashboard is stale.** Gold freshness alert fires at 15 minutes. Consumer lag is zero, the silver query is running and the gold table's latest snapshot is 14 minutes old. What do you check next, and in what order?
:::

?? Answer to 4
Zero lag means ingest is fine. A running query with an old gold snapshot points to the hop between silver and gold: look at the gold job's last batches in the Structured Streaming tab (batch duration, any failed or stuck batch), the table commit history for conflicting commits from compaction, and watermark progress (a stalled watermark from an idle partition or a stalled source holds windows open and delays output). Then check the canary event in silver. Fix the blocked hop and tune the alert to name it.

### What comes next

The next section is [Spark 1.x and 2.x (2014 to 2019)](#v1v2), which steps back from pipelines to the engine's history: how the RDD API, the first SQL engine and the original streaming model led to the designs used in this section.
