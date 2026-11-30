This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What the design round looks for

::: plain
A data system design round gives an open problem ("design real-time ads attribution") and 45-60 minutes. Interviewers look for: clarifying the problem before solving it, reasonable sizing, a coherent architecture, a data model, explicit handling of failures and late data, and honest trade-offs. A correct-but-silent design scores worse than a simpler design explained well.
:::



### A framework (and a time budget)

| Step | Minutes | What to produce |
|---|---|---|
| 1. Clarify requirements | 5 | Consumers, freshness SLA, correctness (exact vs approximate), volume, retention, access patterns |
| 2. Estimate scale | 5 | Events/s, bytes/day, storage/year, peak factor, partitions and cluster size |
| 3. High-level architecture | 10 | Boxes and arrows: sources, ingestion, processing, storage, serving |
| 4. Data model | 5-10 | Tables with grain, keys, partitioning and clustering |
| 5. Deep dive | 10-15 | The hardest part: dedup, late data, joins, exactly-once, skew |
| 6. Failures and operations | 5 | Replay, backfill, monitoring, data quality, cost |

### Worked example: real-time ad click attribution

**Requirements (after asking).** Impressions and clicks from ad servers; attribute each click to the impression it came from within 1 hour; advertisers see spend and click-through in dashboards within 1 minute; billing needs exact, deduplicated counts daily; 7-day lookback for corrections.

**Scale.** 500k impressions/s and 5k clicks/s at peak, about 400 bytes each: about 200 MB/s ingress, ~17 TB/day raw, ~4 TB/day compressed. Kafka partitions for impressions: if each consumer task handles ~5 MB/s, about 40-80 partitions; clicks fewer.

**Architecture.**

[[fig:adsDesign]]

1. Ad servers produce to Kafka topics `impressions` and `clicks`, keyed by `impression_id` (clicks carry the impression id), with idempotent producers, `acks=all`, RF=3, `min.insync.replicas=2`.
2. **Bronze ingest** (Spark Structured Streaming): both topics to append-only bronze tables, partitioned by event date and hour.
3. **Attribution** (Spark stream-stream join): impressions with a 2-hour watermark, clicks with a 3-hour watermark, joined on `impression_id` with `click_ts BETWEEN imp_ts AND imp_ts + 1 hour`; deduplicate both sides with `dropDuplicatesWithinWatermark` on their event ids.
4. **Aggregates for dashboards**: 1-minute windows per advertiser and campaign, written in update mode via `foreachBatch` upserts to a low-latency serving store and to a gold table.
5. **Billing**: a daily batch job recomputes exact counts from bronze for the previous day (plus a lookback for late data), which is the system of record for money; streaming numbers are labelled provisional.

**Data model.** `silver.impressions(impression_id PK, ad_id, campaign_id, advertiser_id, user_id_hash, ts, ...)` partitioned by date, clustered by advertiser; `silver.attributed_clicks(click_id PK, impression_id, ...)`; `gold.campaign_minute(advertiser_id, campaign_id, minute, impressions, clicks, spend)`.

**Deep dive: exactly-once counts.** Replay safety comes from Spark checkpoints plus idempotent writes (MERGE on click_id; upserts keyed by window and campaign in the serving store). Duplicates from producer retries are removed by event-id dedup. Late clicks after the watermark are dropped from the streaming path but counted by the daily billing job.

**Failures.** A Spark failure replays from checkpoints; a long outage beyond Kafka retention is recovered from bronze; bad records go to quarantine; alerts on lag, state size, dropped late rows, and discrepancies between streaming and daily billing numbers above a threshold.

**Trade-offs to state.** Watermark length versus completeness and state size; provisional real-time numbers versus exact daily billing (a Lambda-like split chosen deliberately for money); Spark vs Flink (Spark chosen for one engine across batch and streaming; Flink if sub-second attribution were needed).

### Reusable building blocks

- **Ingestion**: Kafka with good keys; CDC with Debezium for databases.
- **Processing**: micro-batch for throughput; Real-Time Mode or Flink for sub-second; daily batch for exact recomputation.
- **Storage**: bronze/silver/gold in a table format; partition by date, cluster by common filters.
- **Serving**: OLAP stores (Pinot, Druid, ClickHouse) for slice-and-dice dashboards; key-value stores (Redis, Cassandra, DynamoDB) for lookups; the warehouse for analysts.
- **Correctness**: idempotent writes, dedup by event id, watermarks from measured lateness, backfill paths.
- **Operations**: lag, freshness, data-quality checks, cost tags.

### Check yourself

::: check
?? What should you do in the first five minutes of a design round?
Clarify requirements: consumers, freshness, correctness needs, volumes, retention and access patterns.

?? Why might a design keep an exact daily batch alongside real-time aggregates?
Real-time results are provisional (late data, approximations); money and official metrics need exact, reproducible recomputation.

?? How do you make streaming aggregates safe to replay into a serving store?
Upsert keyed by window and dimensions, so rewriting a batch replaces values instead of adding them.

?? Estimate daily raw volume for 300k events/s at 500 bytes.
150 MB/s ≈ 13 TB per day before compression.

?? Name three failure scenarios your design should address explicitly.
Processing failure and replay, outage longer than Kafka retention (rebuild from bronze), late data beyond the watermark, and bad records.
:::

## Framework

The essentials of this area, one topic at a time.

### Clarify: sources, consumers, latency SLA, volume, correctness needs

Ask before drawing: who uses the output, how fresh it must be, how much data, and whether approximate or exact.

### Back-of-envelope: events per second, bytes per day, storage per year, partitions needed

Show the arithmetic, for example 100k events/s × 1 KB ≈ 100 MB/s ≈ 8.6 TB/day.

### Choose batch, micro-batch or streaming and justify

Match the latency SLA and cost; many 'real-time' requirements are satisfied by minutes.

### Data model and table layout (partitioning, clustering)

Define the grain of each table and how it is partitioned for the main queries.

### Failure modes, reprocessing, backfill, data quality

Explain what happens when each component fails, how you replay, and how bad data is caught.

### Monitoring, cost and evolution

Lag and freshness alerts, cost levers, and how schemas and requirements can change.

## Practice prompts

The essentials of this area, one topic at a time.

### Real-time clickstream analytics for a large website

Collectors to Kafka, streaming aggregation to a serving store plus raw data to a lakehouse; handle bots and late events.

### Ads impression and click attribution with exactly-once counting

Dedupe by event id, join clicks to impressions within a window, idempotent sinks; reconcile with batch.

### Fraud detection on payment events with sub-second latency

Low-latency stateful processing (Flink or Spark Real-Time Mode) with per-user features and a rules or model service.

### CDC from OLTP databases into a lakehouse

Debezium to Kafka, Spark MERGE into Delta or Iceberg, ordering by log position, schema evolution.

### Real-time leaderboard or trending topics

Windowed counts with approximate heavy hitters, results in a low-latency store such as Redis.

### Ride-sharing surge pricing pipeline

Geospatial bucketing of supply and demand events, short windows, and fast publication to the pricing service.

### IoT telemetry ingestion and alerting

High-throughput ingestion, per-device state, late and out-of-order data, alert deduplication.

### Daily batch pipeline for metrics with late data and backfills

Partitioned, idempotent jobs with lookback windows that reprocess recent days.

### Log aggregation and search at petabyte scale

Kafka buffering, compaction to columnar storage, retention tiers and an index for search.

### Feature store with online and offline consistency

One feature definition computed in batch and streaming, written to offline tables and an online key-value store.
