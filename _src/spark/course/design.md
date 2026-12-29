This section is for engineers who can build and tune Spark and Kafka pipelines and now face the round where nothing is given except one sentence: "design real-time ads attribution", "move our PostgreSQL data into the lake", "catch fraud in under a second". It assumes the build sections it points to: [Reference pipelines on Kafka, Spark and a lakehouse](#pipelines), [Kafka operations](#kops), [Checkpointing, fault tolerance and exactly-once](#ft), [The Kafka source and sink in Spark](#sparkkafka), [Table formats and storage optimization](#storageopt) and [The tuning method](#method). It does not re-teach them. It teaches what the round scores, a fixed sequence of steps that keeps you on time, the arithmetic that turns "a lot of events" into partitions and terabytes, and four complete worked designs. The Data Engineering course covers the general version of this round in [system design](index.html#design); this section is the Spark and Kafka version.

**What you will be able to do afterwards**

- Run a 45 to 60 minute design round with a time budget per step, and say what artefact each step should leave on the whiteboard.
- Turn a vague volume ("100 million users") into events per second, bytes per day, Kafka partitions, Spark tasks, files and terabytes per year, and write the assumptions next to every number.
- Draw and defend four reference designs on open source and on-prem parts: real-time clickstream analytics, exact ad attribution, CDC from PostgreSQL into an Iceberg lakehouse, and a low-latency fraud and alerting path.
- Design a daily batch with late data and backfills, and show why it is safe to re-run.
- State the trade-offs (latency against cost, completeness against state size, provisional against exact) in one sentence each, instead of naming tools.

**The mental model.** A design answer is a chain of promises. Kafka promises an ordered, replayable log. Bronze promises to keep everything. Silver promises typed and unique rows. Gold promises numbers a business user can read. Each hop can fail, so each hop also needs a way to be run again without changing the result. Interviewers score whether you can say, at every box on the board, what it promises, how big it is and how it recovers. The tools matter much less than that.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The method

The two topics in this group are the same for every prompt. The first is the shape of the round and the answer, the second is the arithmetic. Practise them until they take no thought, because on the day all your attention should go to the specific problem.

### What the round looks for and the answer framework

::: plain
A design round is a guided tour of a building you are drawing while you walk. The interviewer wants to see that you ask who will live in it before you pick the walls, that you check the floor can carry the weight, and that you know where the exits are when something burns. A beautiful building that nobody asked for, or one with no exits, fails. A plain building with a stated reason for every wall passes.
:::

**What is scored.** Interviewers fill in a rubric after the round. The lines that matter for a data system prompt are:

| Line | What a strong answer shows | What a weak answer shows |
|---|---|---|
| Problem framing | Questions on consumers, freshness, correctness and volume before any box is drawn | Starts drawing Kafka and Spark in the first minute |
| Quantitative sense | Numbers with stated assumptions, used to choose sizes | "It will scale", or numbers that never influence a decision |
| Architecture | Each box has a job and a promise; the data path is traceable end to end | A list of tools with no flow |
| Correctness | Names the delivery guarantee at each hop, dedup keys, late data policy | "Exactly-once" as a slogan |
| Failure and operations | Replay, backfill, quality checks, monitoring, on-call signals | Only the happy path |
| Trade-offs | Names the alternative and the reason it lost | One option presented as obvious |

A correct design delivered silently scores lower than a simpler design explained well. The rubric rewards visible reasoning.

**The eight steps.** The framework below extends the six steps most candidates know with two that senior candidates add: a separate processing step (so batch against streaming is a decision, not a habit) and an explicit trade-offs step at the end.

| Step | Minutes | What to produce on the board |
|---|---|---|
| 1. Requirements | 5 | Consumers, freshness SLA, correctness (exact or approximate), volume, retention, access patterns |
| 2. Numbers | 5 | Events per second (average and peak), bytes per day, storage per year, partitions, cluster size |
| 3. Architecture | 8 | Boxes and arrows from source to serving, each labelled with its promise |
| 4. Data model | 5 to 7 | Tables with grain, keys, partitioning and clustering; topic keys |
| 5. Processing | 10 to 12 | Batch, micro-batch or streaming and why; the hardest part (dedup, late data, joins, state) |
| 6. Failure handling | 5 | Crash, replay, outage longer than retention, bad records, backfill |
| 7. Operations | 3 | Lag and freshness alerts, data quality checks, cost, evolution |
| 8. Trade-offs | 2 | Two or three decisions, the alternative, why it lost, when you would switch |

**Step 5 in detail: batch, micro-batch or streaming.** The freshness answer decides this, not taste.

| Required freshness | Fit | Why |
|---|---|---|
| Hours to a day | Scheduled batch (Airflow plus Spark) | Simplest, cheapest, easiest to backfill |
| One to a few minutes | Structured Streaming micro-batch | One engine for batch and stream; batches amortise commit cost |
| Under a second, decisions per event | [Real-Time Mode](#rtm), Kafka Streams ([Kafka Streams and ksqlDB](#kstreams)) or Flink | Micro-batch has a latency floor from planning and commit |
| Mixed | Two tiers: a fast path to a serving store, and an exact path through the lakehouse | Money and official metrics need reproducible recomputation |

[[fig:sparkKafka]]

**Reusable building blocks.** These recur in every design, so name them quickly instead of re-deriving them.

- **Ingestion:** Kafka with a good key (the entity whose order matters), idempotent producers, `acks=all`, replication factor 3 and `min.insync.replicas=2`. Debezium for databases.
- **Processing:** micro-batch for throughput, Real-Time Mode or Flink for sub-second, daily batch for exact recomputation.
- **Storage:** bronze, silver and gold in Iceberg or Delta on MinIO or HDFS, partitioned by date and clustered by the common filter.
- **Serving:** Trino over the lakehouse for analysts; ClickHouse, Apache Pinot or Apache Druid for slice-and-dice dashboards; PostgreSQL or Redis for key lookups.
- **Correctness:** idempotent writes, dedup by event id, watermarks from measured lateness, a replay path from bronze.
- **Operations:** consumer lag, freshness of gold, data quality checks, cost per pipeline. *On Google Cloud* the managed equivalents are Pub/Sub or Managed Kafka, Dataproc and BigQuery.

> **Pitfall:** Spending 25 minutes on requirements and boxes and none on failure handling. Interviewers weigh failure handling heavily at senior level. Keep the clock on the board and move on when a step has produced its artefact.

::: deeper
**Depth calibration.** The same prompt is graded differently by level. A mid-level answer has a working happy path. A senior answer adds the delivery guarantee at each hop, a replay path and numbers that drove choices. A staff answer adds system-level consequences: how the design is operated by a team, what it costs per month, how it evolves when the schema, volume or ownership changes, and which decision is hardest to reverse (partition count and key choice are the usual answers, because neither can be changed without recreating the topic, see [Choosing the partition count](#kops)).

> **Interview:** "How do you approach an open-ended design question?" Model answer: "I spend five minutes on requirements, ending with a one-sentence contract the design must satisfy. Then I size the system with stated assumptions, because partitions, files and storage follow from those numbers. I draw the data path with the promise of each hop, pick batch, micro-batch or streaming from the freshness requirement, and put most of the remaining time on the hardest part: usually duplicates and late data, a join, or a hot key. I finish with failure handling (replay from checkpoints, rebuild from bronze, a backfill path), the alerts I would page on, and the two decisions I would revisit as volume grows."
:::

::: check
?? What should you produce in the first five minutes of a design round?
A one-sentence contract: consumers, freshness, correctness need, volume and retention, plus the assumptions you will use if the interviewer does not specify them.

?? Why does the framework put processing after the architecture?
The data path should be visible first. Batch, micro-batch or streaming is then chosen per hop from the freshness requirement, and the hardest part (dedup, late data, joins, state) gets the most time.

?? Why keep an exact daily batch next to a real-time path?
Real-time numbers are provisional (late data, approximations); money and official metrics need reproducible recomputation from bronze.
:::

::: resources
- Article: [Spark internals deep dive: leveled expectations](https://datavidhya.com/learn/de-system-design/technology-deep-dives/spark-internals/) · DataVidhya: senior versus staff answers
- Book: [System Design Interview, Vol. 1 and 2](https://bytebytego.com/) · Alex Xu, the standard answer framework for general system design
- Book: [Designing Data-Intensive Applications](https://dataintensive.net/) · Kleppmann, logs, replication, stream processing and correctness
- Article: [Kafka design: persistence, replication and delivery semantics](https://kafka.apache.org/documentation/#design) · why the log is the backbone of these designs
- Docs: [Data Engineering course: system design](index.html#design) · the general round, trade-offs and warehouse side
:::

### Back-of-envelope sizing

::: plain
Sizing is estimating how many trucks you need before you build the road. You do not need the exact weight of every parcel. You need the order of magnitude, the busiest hour rather than the average, and a note of every assumption so the interviewer can correct one and you can recompute in seconds.
:::

**The chain of numbers.** Every design starts from the same chain. Write it as a column on the board and fill it in as the prompt allows.

1. **Events per day**: users times events per user, or a quoted rate times 86,400 seconds.
2. **Average events per second**: events per day divided by 86,400. Round: 1 billion a day is about 11,500 per second.
3. **Peak events per second**: average times a peak factor, usually 2 to 5 for consumer traffic. Systems are sized for peak, not average.
4. **Bytes per event**: JSON clickstream events are roughly 500 to 1,000 bytes, payment events 1 to 2 KB, CDC row changes 1 to 3 KB with the envelope.
5. **Throughput**: events per second times bytes, as MB per second, for average and peak.
6. **Storage**: bytes per day times retention times replicas, divided by the compression ratio.
7. **Parallelism**: Kafka partitions, Spark read tasks, shuffle partitions and output files, all from the throughput.

**Ratios to use, and to say are placeholders.** Kafka compression about 3 times on JSON (see [Sizing the pieces together](#pipelines)), Parquet with zstd about 5 times smaller than JSON, 2 MB per second per consumer partition for a task doing parsing and a state update, 100 to 200 MB per shuffle task, a few hundred MB per output file. The pipelines section measured exactly these on a worked example, so the same numbers stay consistent across the course. Always add "measured on the real data" as the way these would be confirmed.

**A worked chain.** A site with 50 million daily active users and 40 events per user per day.

| Quantity | Calculation | Result |
|---|---|---|
| Events per day | 50 million x 40 | 2 billion |
| Average rate | 2 billion / 86,400 | about 23,000 per second |
| Peak rate | x 3 | about 70,000 per second |
| Average throughput | 23,000 x 600 bytes | about 14 MB/s |
| Peak throughput | 70,000 x 600 bytes | about 42 MB/s |
| Raw JSON per day | 2 billion x 600 bytes | about 1.2 TB |
| Kafka partitions | 42 MB/s peak at 2 MB/s per partition = 21, then growth | 48 (twice the need, divisible by 6 brokers and by 12 consumers) |
| Kafka disk | 1.2 TB / 3 compression x 7 days x 3 replicas | about 8.4 TB |
| Bronze Parquet per day | 1.2 TB / 5 | about 240 GB, about 87 TB a year |
| Records per one-minute batch | 23,000 x 60 | 1.4 million, about 830 MB (about 2.5 GB at peak) |
| Shuffle partitions | 2.5 GB at peak / about 100 MB | 24 |

Read the table the way an interviewer does: every row after the second changes a decision. The peak rate sets the partitions, the retention sets the Kafka disk, the daily Parquet volume sets the lifecycle policy, and the batch size sets the shuffle partition count, which is fixed for the life of a stateful query's checkpoint.

> **Pitfall:** Quoting the average rate when the question is about capacity. A cluster sized for 23,000 events per second falls over at the evening peak of 70,000 and never catches up afterwards.

::: deeper
**Storage per year is a cost number.** 87 TB of bronze a year is a hardware order on-prem. Say how it shrinks: compaction to 256 MB files, partition-level retention of bronze after 90 days with raw data moved to cheaper disks, and snapshot expiry in Iceberg. Silver and gold are usually an order of magnitude smaller than bronze, because they hold deduplicated or aggregated rows.

**State size is a number too.** For a stateful design, estimate keys times bytes per key times retention: 10 million active sessions at 200 bytes of state is about 2 GB, which fits comfortably in RocksDB state across the executors, while a 1 billion key dedup over a 7-day watermark does not, and needs a shorter watermark or a different design (see [Stateful processing](#stateful)).

> **Interview:** "Estimate the infrastructure for 300,000 events per second at 500 bytes." Model answer: "That is 150 MB per second, about 13 TB a day raw. Kafka at 3 times compression is about 4.3 TB a day, and with 7 days of retention at replication factor 3 about 90 TB of broker disk. For partitions I would assume 2 MB per second per consumer task, so 75 as a floor, and choose 144 for growth and divisibility. Bronze Parquet at 5 times is about 2.6 TB a day. All of these are placeholders until measured on real data."
:::

::: check
?? Why size for peak rate rather than average?
Capacity must cover the busiest period and still recover from backlog; a system sized for the average falls behind at peak and never catches up.

?? 300,000 events per second at 500 bytes: raw volume per day?
150 MB per second, about 13 TB per day before compression.

?? Which sizing number is hardest to change later, and why?
The Kafka partition count (it cannot be reduced, and increasing it moves keys between partitions) and the shuffle partition count of a stateful query (fixed by its checkpoint).
:::

::: resources
- Docs: [Kafka operations: hardware and capacity](https://kafka.apache.org/documentation/#hwandos) · disks, network and page cache for sizing
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · `spark.sql.shuffle.partitions` and adaptive coalescing of shuffle partitions
- Blog: [Meta engineering blog](https://engineering.fb.com/) · scale numbers and capacity planning stories
- Blog: [Netflix Tech Blog](https://netflixtechblog.com/) · data platform and streaming scale stories
:::

## Worked designs

Each design below follows the eight steps and uses the numbers method from the previous group. They are written as a candidate would speak them: contract first, then numbers, architecture, data model, the hard part, failures and trade-offs. The first two are streaming analytics with different correctness demands, the third moves a database, the fourth is the fast path for decisions, and the fifth is the batch that sits under all of them.

### Real-time clickstream analytics and exact ad attribution

::: plain
Think of a shop with a people counter at the door and a till at the exit. The door counter gives a quick, slightly rough picture all day: how many people, which aisles. The till receipts are counted at night and are exact, because that is where the money is. Two prompts, "clickstream dashboards" and "ad billing", differ in exactly this: how rough the quick picture may be, and how exact the nightly count must be.
:::

**Prompt A: clickstream analytics.** *Contract:* a large website; product teams see page views, sessions and funnels per minute; analysts can query raw events for a year; approximate is acceptable on the dashboard, no event may be lost in storage. *Numbers:* the chain from the sizing topic: 23,000 events per second average, 70,000 at peak, about 42 MB per second at peak, 48 partitions, about 240 GB of bronze Parquet a day.

[[fig:design_clickstream]]

**Architecture.** Web and mobile collectors write JSON to a Kafka topic `clicks`, keyed by a hash of the session id so one session stays ordered in one partition, with idempotent producers, `acks=all`, replication factor 3 and `min.insync.replicas=2`. Three Structured Streaming queries run on Kubernetes or YARN, one per layer, so a bug in silver cannot stop bronze (see [The reference architecture](#pipelines)):

1. **Bronze:** read Kafka, append raw bytes plus topic, partition, offset and timestamp to an Iceberg table on MinIO or HDFS, partitioned by event date. Nothing is parsed. This is the replay source.
2. **Silver:** parse with an explicit schema, drop duplicates by event id inside a watermark, route bad records to a dead-letter table, enrich with a small dimension table.
3. **Gold:** one-minute windows per page and country, plus sessionisation with a gap of 30 minutes, written by `foreachBatch` as an upsert keyed by window and dimensions. A copy goes to ClickHouse for dashboards; Trino queries the Iceberg tables for ad hoc analysis.

**Data model.** `bronze.clicks_raw(kafka_topic, partition, offset, ts, payload)` partitioned by date; `silver.clicks(event_id, user_hash, session_id, page, ts, ...)` partitioned by date and sorted by page; `gold.page_minute(minute, page, country, views, users_approx)`. Use approximate distinct counts (HyperLogLog sketches) for users, because exact distinct over a day is state-heavy.

**Prompt B: ad click attribution with exact billing.** *Contract:* impressions and clicks from ad servers; attribute each click to the impression it came from within one hour; advertisers see spend and click-through within one minute; billing needs exact deduplicated daily counts; a 7-day correction window. *Numbers:* 500,000 impressions and 5,000 clicks per second at peak, about 400 bytes each: about 200 MB per second, roughly 17 TB a day raw and about 6 TB compressed at 3 times. At about 5 MB per second per consumer task that is 40 partitions at the floor; use 48 to 80 for impressions and fewer for clicks.

[[fig:adsDesign]]

1. Ad servers produce to `impressions` and `clicks`, both keyed by `impression_id` (a click carries the id of its impression), so the pair meets in one partition.
2. **Bronze ingest:** both topics to append-only bronze tables, partitioned by event date and hour.
3. **Attribution:** a stream-stream join with a 2-hour watermark on impressions and a 3-hour watermark on clicks, on `impression_id` with `click_ts BETWEEN imp_ts AND imp_ts + 1 hour`. Deduplicate both sides with `dropDuplicatesWithinWatermark` on their event ids first, so a producer retry cannot double a click.
4. **Dashboard aggregates:** one-minute windows per advertiser and campaign, written in update mode through `foreachBatch` upserts to the serving store and to a gold table.
5. **Billing:** a daily batch recomputes exact counts from bronze for the previous day plus a lookback for late data. It is the system of record for money; the streaming numbers are labelled provisional.

**The deep dive: exactly-once counts.** State the three conditions from [what each sink guarantees](#ft): a replayable source (Kafka offsets), deterministic processing with checkpointed offsets and state, and an idempotent or transactional sink. In this design the sinks are Iceberg or Delta (atomic commits that skip replayed epochs) and keyed upserts (`MERGE` on click id, or an upsert on window and campaign), so a replayed batch overwrites its own results. The Kafka sink is at-least-once, so any topic written back needs a stable id for downstream dedup (see [The Kafka sink](#sparkkafka)).

**Failures.** A Spark crash replays from the checkpoint. An outage longer than Kafka retention is recovered from bronze (read the bronze table as a stream or batch and reprocess). Bad records go to quarantine with a reason. Alert on consumer lag, state size, rows dropped as late, and the difference between streaming and daily billing numbers above a threshold, which is the end-to-end correctness check.

**Trade-offs to state.** Watermark length against completeness and state size (a 2-hour watermark on 500,000 events per second is a lot of state; join state is the cost of the attribution window). Provisional real-time numbers against exact daily billing: a deliberate Lambda-like split chosen because money needs reproducibility. Spark against Flink: Spark gives one engine for batch and streaming and one skill set; Flink or Real-Time Mode would be chosen if attribution had to be sub-second.

> **Pitfall:** Claiming "exactly-once" for the dashboard and the invoice in the same breath. The dashboard is exactly-once only if its sink is idempotent; the invoice is exact because it is recomputed from immutable bronze, a different mechanism with a different failure story.

::: deeper
**Stream-stream join state.** Each side buffers rows until the watermark passes the point where a match is still possible. With a one-hour click window and a 2-hour impression watermark, impression state holds roughly 3 to 4 hours of events at peak (impressions are kept until the click watermark passes their one-hour match window), about 2 to 3 TB at 500,000 per second if full 400-byte rows are kept, which is why the join key and a narrow column set matter: store only the id, timestamp, and the columns needed downstream, and read the rest from silver afterwards (see [Stateful processing](#stateful) and [State store internals](#statestore)). Interviewers often probe here; offer the reduction before they ask.

> **Interview:** "Design real-time ads attribution with exact billing." Model answer: "Contract first: one-minute dashboards, exact daily billing, a 7-day correction window. Numbers: about 200 MB per second at peak, 17 TB a day raw, so 48 to 80 partitions keyed by impression id. Bronze lands raw events; a stream-stream join with watermarks does the attribution after event-id dedup; dashboards read one-minute aggregates upserted by window and campaign, so replays overwrite. Billing is a daily batch over bronze, the system of record, and I alert when streaming and billing totals diverge. The trade-off is watermark length against state size, and I would move to Real-Time Mode or Flink only if attribution had to be sub-second."
:::

::: check
?? Why key both impressions and clicks by impression id?
A click and its impression then land in the same partition, which keeps the join local to a partition's state and keeps per-impression order.

?? How are streaming dashboard numbers made safe to replay?
Write them as upserts keyed by window and dimensions, so rewriting a batch replaces values instead of adding them.

?? What happens to a click that arrives after the watermark?
It is dropped from the streaming join, but it is in bronze, so the daily billing job counts it.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · windows, watermarks, joins and output modes
- Docs: [Trino Iceberg connector](https://trino.io/docs/current/connector/iceberg.html) · ad hoc SQL over the lakehouse tables
- Blog: [Uber engineering blog](https://www.uber.com/blog/engineering/) · real-time analytics and ingestion platforms at scale
- Blog: [LinkedIn engineering blog](https://engineering.linkedin.com/blog) · Kafka-based pipelines and stream processing in production
- Docs: [ClickHouse ReplacingMergeTree](https://clickhouse.com/docs/engines/table-engines/mergetree-family/replacingmergetree) · upsert-style tables for serving aggregates
:::

### CDC from PostgreSQL into a lakehouse

::: plain
The database is a ledger that is being rewritten all day, and the lake wants a copy for analysts. Photocopying the whole ledger every hour is slow and puts load on the clerks. Instead, ask the clerk for the carbon copy of every entry as it is written (the change log) and apply those entries, in order, to the lake's own copy. The hard parts are the first full copy, entries that arrive out of step, and crossed-out lines (deletes).
:::

**Contract.** An orders database in PostgreSQL (primary keys, about 400 tables, a few very busy ones). Analysts need a current copy of each table in the lake within 5 minutes, deletes included, with no measurable load on the OLTP primary, plus history for audits.

**Numbers.** Assume 4,000 row changes per second on average, 15,000 at peak, 2 KB per change event with the Debezium envelope: about 8 MB per second average, 30 MB per second at peak, about 690 GB a day raw. Kafka at 3 times compression and 7 days of retention at replication factor 3 is about 4.8 TB. Partitions are chosen per table: the busiest table at 10 MB per second needs 5 at the floor, so 12 with headroom, and small tables get 3. The lakehouse side is smaller than the event log, because the silver table holds one row per key (for example 500 million order rows at about 150 bytes in Parquet, about 75 GB), while the change history is the large table.

[[fig:design_cdc]]

**Architecture.**

1. **Capture:** Debezium as a Kafka Connect source connector reads PostgreSQL through a logical replication slot (the write-ahead log), takes a consistent snapshot of existing rows (`op = r`), then streams changes. One topic per table, keyed by primary key, so changes to one row stay ordered ([CDC with Debezium](#pipelines)).
2. **Bronze change log:** a Structured Streaming query appends every envelope to an Iceberg table with the topic, partition and offset. This is the audit history and the replay source.
3. **Silver current state:** a second query uses `foreachBatch`: parse the envelope with an explicit schema, keep the latest event per key within the batch by a monotonic ordering column (the log sequence number), then `MERGE` into the target: delete when `op = 'd'`, update when matched and the incoming position is newer than the stored one, insert when not matched.
4. **Serving:** Trino reads silver and bronze through the Iceberg catalog. Gold marts are built by scheduled batch from silver.

**Data model.** `bronze.orders_changes(pk, op, before, after, lsn, ts_ms, kafka_offset)` partitioned by day; `silver.orders(order_id PK, ..., lsn, deleted_flag?)` with a hidden `lsn` column used for conflict resolution. Iceberg merge-on-read (`write.merge.mode` set to `merge-on-read`) writes small delete files for the many point updates of a busy table, with compaction scheduled afterwards; copy-on-write rewrites whole files and suits tables updated rarely (see [Row-level changes](#storageopt)).

**The hard parts.**

| Problem | Why it happens | Design answer |
|---|---|---|
| Initial snapshot meets live changes | Snapshot rows (`op = r`) and live changes overlap in time | The ordering column decides: a row is replaced only by a newer position; snapshot rows carry the snapshot position |
| Out-of-order across rows | Order holds per partition, not across keys | Fine for a keyed MERGE; unsafe for cross-table consistency, so do not promise it |
| Deletes | A removed row has no later event | Honour `op = 'd'`; ignore tombstone records; keep deleted keys in a retention table if audits need them |
| Replay of a batch | Crash between commit and offset log | MERGE with a position guard is idempotent: replaying changes nothing |
| Schema change in the source | A column is added or renamed | Schema registry with compatibility rules; bronze keeps the raw payload; silver evolves explicitly |
| Replication slot lag | A stopped connector makes PostgreSQL retain WAL | Alert on slot lag and connector status; cap retained WAL with `max_slot_wal_keep_size` |

**Failure handling.** If the connector dies, Kafka keeps what was written and the slot keeps what was not read; restart resumes from the stored offset. If the slot is lost, a new snapshot is taken and silver is reconciled by the position guard, with a row-count and checksum comparison against PostgreSQL by key range to prove it. If silver is corrupted, rebuild from bronze: replay changes in position order through the same MERGE logic.

**Trade-offs.** Merge-on-read gives faster writes and slower reads until compaction; copy-on-write the opposite. A bronze change log doubles storage but makes audits and rebuilds possible. Per-table topics keep ordering simple but make 400 small topics; a few partitions each keeps the broker partition count manageable. Log-based CDC is preferred over polling because polling misses deletes and intermediate updates, and queries the primary.

> **Pitfall:** An inactive replication slot makes PostgreSQL keep WAL files until the connector reads them, which can fill the database disk. The slot is an operational risk owned by the pipeline.

::: deeper
**`REPLICA IDENTITY`.** For PostgreSQL the `before` image is complete only with `REPLICA IDENTITY FULL`; otherwise updates and deletes carry just the key. If analysts need the old values, pay the extra WAL volume on the busy tables only, not everywhere.

> **Interview:** "How do you keep a lakehouse table in sync with PostgreSQL without hurting the primary?" Model answer: "Log-based CDC: Debezium reads the write-ahead log through a replication slot, so the primary does no extra queries. Events go to Kafka keyed by primary key. A streaming job appends them to a bronze change table and a second job MERGEs the latest event per key into silver, guarded by the log position so replays and the initial snapshot are harmless. I would watch replication slot lag because a stalled connector fills the WAL disk, run compaction outside MERGE windows, and prove consistency with periodic row counts and checksums per key range."
:::

::: check
?? Why guard the MERGE with the log position?
It makes replays and snapshot overlap harmless: an older event never overwrites a newer row, so applying the same batch twice changes nothing.

?? Why is polling a poor CDC mechanism?
It queries the primary, and misses deletes and intermediate updates between polls; log-based capture sees every committed change without extra load.

?? What can fill the PostgreSQL disk in a CDC setup?
An inactive replication slot: the server retains WAL until the connector consumes it.
:::

::: resources
- Docs: [Debezium PostgreSQL connector](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) · slots, snapshots, `REPLICA IDENTITY`, event format
- Blog: [DBLog: a generic change-data-capture framework](https://netflixtechblog.com/dblog-a-generic-change-data-capture-framework-69351fb9099b) · Netflix, chunked snapshots interleaved with log events
- Docs: [Iceberg Spark writes: MERGE INTO](https://iceberg.apache.org/docs/latest/spark-writes/#merge-into) · row-level writes and merge modes
- Docs: [Iceberg maintenance](https://iceberg.apache.org/docs/latest/maintenance/) · compaction and snapshot expiry
- Paper: [Kafka: a distributed messaging system for log processing](https://www.microsoft.com/en-us/research/wp-content/uploads/2017/09/Kafka.pdf) · the original design paper
:::

### Fraud and alerting with low latency

::: plain
A bank teller who sees a card used in two cities within a minute does not wait for the nightly report. The decision has to happen while the customer is still at the till, using what this card did a few seconds ago. A fast path answers "approve or decline" in milliseconds; a slow, careful path later reviews, trains and audits. Designing both, and keeping their definitions of "suspicious" identical, is the whole task.
:::

**Contract.** Card payment events; a decision (approve, review, decline) within 300 ms at the 99th percentile, measured from the payment service publishing the event to the decision being readable; features such as transactions per card in the last minute and hour; every decision auditable; models retrained weekly from the same features. *Numbers:* 3,000 events per second average, 10,000 at peak, 1 KB each: about 10 MB per second at peak, about 260 GB a day raw. Key by card id, 24 partitions. State: 50 million active cards at about 300 bytes of counters is 15 GB, spread across executors.

[[fig:design_fraud]]

**Processing choice.** A micro-batch query has a latency floor from planning, task launch and commit, so a 300 ms p99 budget points at [Real-Time Mode](#rtm), Kafka Streams ([Kafka Streams and ksqlDB](#kstreams)) or Flink. Real-Time Mode keeps one engine with the rest of the stack: it reads Kafka, writes Kafka, and runs stateless operators (Spark 4.1) and stateful ones such as deduplication, aggregation and JVM `transformWithState` (Spark 4.3). Before promising an operator, check the supported table in the RTM section: `foreachBatch`, `dropDuplicatesWithinWatermark` and Python `transformWithState` are not available there.

**Architecture.**

1. **Payment service** publishes to `payments` keyed by card id, then waits on `decisions`, or treats a missing decision as a timeout with a safe default (decline above an amount, approve below).
2. **Fast path:** an RTM query reads `payments`, updates per-card counters and last location in keyed state, applies rules and a model score, and writes `decisions` and `alerts` to Kafka. One reader task per partition; the cluster must have enough task slots for all tasks to run at once, because RTM tasks run for the whole long batch.
3. **Slow path:** ordinary micro-batch queries append `payments` and `decisions` to Iceberg bronze and silver for audit, case review and training.
4. **Alerts:** a consumer turns `alerts` into notifications and case-management tickets; a small PostgreSQL table holds case state.
5. **Rules and models:** versioned artefacts with an id stamped on every decision, rolled out to a share of traffic first.

**Latency budget (p99).** Producer and broker 20 ms; RTM read, state update and rules 30 to 60 ms; model scoring 50 ms; Kafka write and consumer fetch 20 ms; payment service overhead 50 ms. That leaves slack under 300 ms. Any hop that calls an external service (a model server, a risk database) gets a hard timeout, and the design states what happens on timeout.

**Correctness.** Delivery is at-least-once on the fast path: RTM processes each record effectively once for state, but the Kafka sink can publish a decision twice after a restart. Put a `decision_id` (derived from the payment id and rule version) on every record and let the payment service ignore repeats. The batch duration in RTM is a checkpoint interval, not a latency target: after a crash, work since the last checkpoint is redone, which is acceptable because decisions are idempotent by id. Late and out-of-order events: per-card order holds within a partition, and the rules should tolerate small clock skew.

**Online and offline consistency.** Use one feature definition in the RTM query and the batch job, and compare logged online features with offline recomputation from bronze nightly.

**Failure handling.** If the RTM query dies, the payment service falls back to the default policy within its timeout, and the query restarts from its checkpoint; recovery time includes state load from RocksDB checkpoints, so keep state compact and test restart time. If Kafka partitions are skewed (one merchant or card is hot), the hot partition's task becomes the latency tail; monitor per-partition lag and p99 and key by card, not by merchant. If a model is bad, roll back by version id.

**Trade-offs.** Real-Time Mode against Flink or Kafka Streams: one engine and one skill set against a longer track record for sub-100 ms stateful work; choose by the latency number and the team. Fast path simple, slow path rich: the fast path should hold only features computable from a few seconds to an hour of per-card state, and heavier features (graph, network, merchant history) are precomputed in batch and read as a lookup. Cost: RTM holds task slots permanently, whereas micro-batch can share a cluster.

> **Pitfall:** Treating the Kafka sink as exactly-once. It is at-least-once; without a decision id on the record and a deduping consumer, a restart can double a decline notification.

::: deeper
**Why micro-batch cannot reach this.** Each micro-batch plans the query, launches tasks, reads a bounded range, commits offsets and state, then waits for the next trigger. Even with tiny batches, p99 latency is bounded by trigger wait plus that loop, and shrinking batches raises commit overhead. Real-Time Mode keeps tasks running and pushes records through as they arrive, committing offsets and state once per long batch. The RTM section covers the supported operators, the start-time checks and sizing in task slots.

> **Interview:** "Design fraud detection on payments with sub-second decisions." Model answer: "Contract: p99 under 300 ms, per-card velocity features, auditable decisions. Payments go to Kafka keyed by card id. Micro-batch cannot meet that latency, so the fast path is a Real-Time Mode query (or Kafka Streams or Flink) holding per-card state in RocksDB, applying rules and a model score and writing decisions to Kafka. The Kafka sink is at-least-once, so every decision has an id and the consumer ignores repeats. A slow path in micro-batch lands everything in Iceberg for audit and training, using the same feature code, and a nightly job compares online and offline features. The payment service has a timeout and a safe default if the fast path is down."
:::

::: check
?? Why is micro-batch Structured Streaming a poor fit for a 300 ms p99?
Every batch pays for planning, task launch and commit, and waits for the trigger; that loop sets a latency floor that smaller batches do not remove.

?? Where do duplicate decisions come from, and how are they handled?
The Kafka sink is at-least-once, so a restart can republish a batch; a stable decision id lets the consumer ignore repeats.

?? How do you prevent training and serving features from diverging?
Use one feature definition in both paths and compare logged online features to offline recomputation from bronze on a schedule.
:::

::: resources
- Docs: [Real-Time Mode in Structured Streaming (SPARK-53736)](https://issues.apache.org/jira/browse/SPARK-53736) · the implementation issue for Real-Time Mode (stateless support, fixed in Spark 4.1.0)
- Docs: [Kafka Streams documentation](https://kafka.apache.org/documentation/streams/) · the alternative for in-service stateful processing
- Blog: [LinkedIn engineering blog](https://engineering.linkedin.com/blog) · stream processing and trust and safety systems
- Blog: [Uber engineering blog](https://www.uber.com/blog/engineering/) · real-time decision platforms and feature pipelines
:::

### A daily batch with late data and backfills

::: plain
The nightly close in a shop: count the till, reconcile the stock, publish yesterday's figures. A good close can be done again for any past day and gives the same figures, and when a delivery note turns up three days late, the shop reopens those days and recounts them, rather than adding the note to today's total.
:::

**Contract.** Daily business metrics (orders, revenue, active users) per country and product, published by 06:00 for the previous day; source events arrive up to 3 days late; finance can ask for a recompute of any day in the last 90 days and the change must be explainable. *Numbers:* 1 TB of silver Parquet per day, a 20-node Spark cluster, daily job of about 15 to 25 minutes; the gold table is a few GB a year. A 30-day backfill is 30 independent daily runs, so 8 hours at 16 minutes each in sequence, or about 2 hours with 4 in parallel on a separate queue.

**Architecture.** Airflow (or another scheduler) runs one DAG per day with the day as its logical date: wait for the day's silver partitions and a data quality gate, run Spark to compute the day, write to the gold table, run checks, publish. Spark runs on Kubernetes or YARN; storage is Iceberg or Delta on MinIO or HDFS; Trino serves the result.

**What makes it idempotent.** A run for date D reads a fixed input (the D partition plus its late window, pinned by table snapshot or by a processing-time filter) and replaces exactly the D partition of the output atomically. In Iceberg that is a dynamic partition overwrite (`overwritePartitions` in the DataFrame v2 writer, or `INSERT OVERWRITE` with dynamic partition overwrite mode); in Delta it is `replaceWhere` on the date predicate. Never append: a retry would double the numbers. Never write to the final location from tasks directly; the atomic table commit is the publish step ([Table formats and storage optimization](#storageopt)).

**Late data.** Choose one of three, and say why:

| Strategy | How | Cost | Use when |
|---|---|---|---|
| Lookback recompute | Each night rerun days D-1 to D-3 | 3 extra daily runs | Late arrivals are bounded and common |
| Event-time reprocess on arrival | A job finds partitions that received new late rows and reruns only those | Needs change tracking (snapshots or an ingest log) | Late data is rare but unbounded |
| Correction table | Late rows go to an adjustments table added at query time | Query complexity | Finance wants an audit trail of changes |

The lookback recompute is the default answer: simple and idempotent. State the window and what happens beyond it (a manual backfill after review).

**Backfills.** A backfill is the same job run for old dates, so the design must make that safe: parameters only from the logical date, no reading of "now", no dependency on yesterday's output unless declared. Run backfills in a separate Airflow pool and a separate YARN queue or Kubernetes namespace with a cap, so they cannot starve the daily SLA. Backfill in date order only when days depend on each other (running totals); otherwise parallelise. If the logic changed, write the new output to a staging table, compare it to the old (row counts, sums per key, top differences), then swap or overwrite once approved.

**Data quality.** Gate before publish: non-empty input, row-count within a tolerance of the previous days, unique keys, no negative revenue, null rate per column, and reconciliation to a source of truth (the payment ledger). A failed gate stops publication and pages the owner; the previous day's data stays visible.

**Failure handling.** A task retry is safe because the write is an atomic partition replace. A cluster outage during the nightly run leaves yesterday's gold intact. If input is missing, the sensor waits and the SLA alert fires at 05:00, one hour ahead of the deadline, not at 06:00.

> **Pitfall:** A job that reads `current_date()` inside the transformation. Rerunning it for an old day silently uses today's date and corrupts the backfill. Pass the logical date in as a parameter.

::: deeper
**Pinning input.** For a reproducible rerun, read the input table at a fixed snapshot (`VERSION AS OF` or `TIMESTAMP AS OF` on Iceberg or Delta) or filter on an ingest timestamp less than a cut-off. Without a pin, a rerun a week later includes late rows that the first run did not, which is correct for a correction but must be intentional.

> **Interview:** "A source system sends corrections up to three days late. How does the daily pipeline stay correct?" Model answer: "Each run is a pure function of its logical date and a pinned input snapshot, and it replaces exactly its date partition atomically, so it is safe to retry. Each night the job recomputes the last three days, which absorbs the late data. Beyond three days a manual backfill runs in a separate queue, writes to staging first and is diffed against the current table before it replaces anything. Quality gates block publication on count or reconciliation failures, and an SLA alert fires an hour before the deadline."
:::

::: check
?? Why must a daily job never append to its output on retry?
A retry would add the same rows again; replacing the date partition atomically makes the run idempotent.

?? What is the simplest sound answer to late data?
A lookback recompute: rerun the last N days each night, where N covers the lateness bound.

?? Why pass the logical date into a job rather than reading the current date?
A backfill reruns old dates, and a job that reads "now" would compute them with today's date.
:::

::: resources
- Docs: [Airflow DAG runs and backfill](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html) · logical dates, catchup and backfill
- Docs: [Iceberg Spark writes: INSERT OVERWRITE and overwritePartitions](https://iceberg.apache.org/docs/latest/spark-writes/#insert-overwrite) · dynamic and static overwrite
- Docs: [Delta Lake selective overwrite](https://docs.delta.io/latest/delta-batch.html#selectively-overwrite-data-with-delta-lake) · `replaceWhere` on a predicate
- Blog: [Netflix Tech Blog](https://netflixtechblog.com/) · data quality and incremental processing at scale
- Docs: [Data Engineering course: orchestration](index.html#design) · scheduling, idempotency and backfill patterns in general
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Round structure | Requirements 5, numbers 5, architecture 8, model 5 to 7, processing 10 to 12, failures 5, operations 3, trade-offs 2 minutes |
| Contract | One sentence: consumers, freshness, correctness, volume, retention |
| Sizing chain | Events per day, average rate, peak (x2 to 5), bytes, MB per second, storage, partitions |
| Handy ratios | Kafka compression about 3x, Parquet zstd about 5x on JSON, about 2 MB/s per partition task, 100 to 200 MB per shuffle task |
| Partitions | Peak throughput over per-task throughput, with growth and divisibility; cannot be reduced |
| Choosing engine | Hours: batch; minutes: micro-batch; sub-second: Real-Time Mode, Kafka Streams or Flink |
| Exactly-once | Replayable source, checkpointed deterministic processing, idempotent or transactional sink |
| Kafka sink | At-least-once: add a stable id and dedupe downstream |
| Dashboards vs billing | Provisional streaming numbers, exact recompute from bronze for money |
| CDC | Log-based, keyed by primary key, MERGE guarded by log position, watch slot lag |
| Backfill | Pure function of date and pinned input, atomic partition replace, separate queue |
| Trade-offs | Name the alternative, why it lost, when to switch |

### Practice

::: try
**1. Size it.** A game studio sends 150 million events a day at 800 bytes each. Give the average and peak rate (peak factor 4), throughput, Kafka partitions and 30-day Kafka disk at replication factor 3 and 3x compression.
:::

?? A solution to 1
150 million / 86,400 is about 1,740 events per second, peak about 7,000. At 800 bytes that is 1.4 MB per second average and 5.6 MB per second at peak. At 2 MB per second per partition the floor is 3; choose 12 for growth and consumer parallelism. Raw per day is 120 GB, compressed about 40 GB; 40 GB x 30 days x 3 replicas is about 3.6 TB.

::: try
**2. Production task.** A CDC pipeline has been healthy for months. One morning PostgreSQL alerts on disk space at 92 percent, and the silver table shows a freshness of 14 hours. Find the cause and fix it in order.
:::

?? A solution to 2
Check the replication slot lag and the Debezium connector status in the Connect REST API: a failed or paused connector leaves the slot inactive, so PostgreSQL retains WAL. Fix the connector error (for example a schema change it could not parse), restart it so it consumes and releases WAL, and confirm slot lag shrinks. Then check Kafka lag and the silver MERGE job for the backlog, expect catch-up limited by `maxOffsetsPerTrigger`, and verify counts by key range. Prevent a repeat with alerts on slot lag in bytes and on connector state, and a cap with `max_slot_wal_keep_size`.

::: try
**3. Backfill.** Revenue logic changed and finance wants the last 60 days recomputed. Describe the run so the daily SLA is not affected and the change is reviewable.
:::

?? A solution to 3
Run the new logic for each date as an independent run with the date as a parameter, in a separate pool and queue with 4 parallel runs, writing to a staging table. Diff staging against current gold per day (row counts, revenue sums, top differences by country and product) and review. When approved, replace the date partitions atomically (dynamic overwrite or `replaceWhere`), keep the old snapshots for rollback until the retention window passes, and record the change in the changelog.

### What comes next

The design round tests how you structure and size a whole system. The next section, [Data modeling for data engineering interviews](#modeling), goes deeper on the data model step: grain, keys, slowly changing dimensions, event and fact tables, and how a table layout follows from the queries it must serve.
