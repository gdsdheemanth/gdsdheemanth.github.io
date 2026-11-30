This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How to answer "why X and not Y?"

::: plain
Comparison questions are not asking for a winner. They test whether you know what each tool is **designed for**, its **trade-offs**, and how requirements map to them. A good answer: name the deciding dimensions, place each option on them, then pick for the stated requirements and say what would change your mind.
:::



### Processing engines

| | Spark | Flink | Kafka Streams | Apache Beam |
|---|---|---|---|---|
| Model | Batch + micro-batch streaming (Real-Time Mode for low latency) | Record-at-a-time streaming, batch as bounded stream | Library inside a JVM app | API that runs on other engines (Dataflow, Flink, Spark) |
| Latency | Seconds (micro-batch); ms to ~100 ms (RTM, 4.3) | Milliseconds | Milliseconds | Depends on runner |
| State | State store (RocksDB) | Rich keyed state, timers, savepoints | Local RocksDB + changelog topics | Runner-dependent |
| Sweet spot | Lakehouse ETL, unified batch and streaming, ML | Complex low-latency event processing | Kafka-to-Kafka microservices | Portability, Google Cloud Dataflow |

### SQL engines

| | Spark SQL | Trino / Presto | Snowflake / BigQuery |
|---|---|---|---|
| Best at | Heavy ETL, complex transformations, ML, very large joins | Interactive federated SQL over many sources | Managed warehouse SQL with minimal tuning |
| Operations | You (or a platform) run clusters | You run clusters (or managed services) | Fully managed |
| Cost model | Compute you provision | Compute you provision | Per query / per credit |

### Single-node vs distributed

pandas, **Polars** and **DuckDB** on one machine are often faster than Spark for data that fits on it (up to tens of gigabytes, sometimes more), because there is no distribution overhead. Choose Spark when data or work exceeds one machine, when you need fault tolerance for long jobs, or when the pipeline must scale with growth.

### File formats

| | Parquet | ORC | Avro | JSON / CSV |
|---|---|---|---|---|
| Layout | Columnar | Columnar | Row | Row, text |
| Best for | Analytics everywhere | Analytics in Hive ecosystems | Messaging, write-heavy, schema evolution | Interchange, human-readable |
| Statistics / skipping | Yes | Yes | No | No |

### Table formats

| | Delta Lake | Apache Iceberg | Apache Hudi |
|---|---|---|---|
| Metadata | Transaction log + checkpoints | Snapshot metadata tree, manifests | Timeline, file groups, indexes |
| Strengths | Deep Spark and Databricks integration, deletion vectors, liquid clustering | Engine-neutral, hidden partitioning and partition evolution, REST catalogs | Record-level upserts, incremental queries |

### Messaging and streaming storage

| | Kafka | Kinesis | Google Pub/Sub | Pulsar | RabbitMQ |
|---|---|---|---|---|---|
| Model | Partitioned log, replay | Managed sharded log | Managed messaging, per-message acks | Log with separate storage (BookKeeper) | Broker with queues and routing |
| Ordering | Per partition | Per shard | Per ordering key | Per partition | Per queue |
| Replay | Within retention | Within retention | Limited (seek, retention) | Yes | Generally no |
| Operations | Self-run or managed | Fully managed | Fully managed | Self-run or managed | Self-run or managed |

### Execution modes and pipeline styles

- **Micro-batch vs Real-Time Mode vs continuous processing**: throughput and any sink, versus sub-second latency on supported operations, versus a legacy experimental mode.
- **Batch ELT vs streaming ETL vs CDC**: load raw then transform in the warehouse; transform in flight; capture database changes incrementally.
- **Orchestrators**: Airflow (task-centric, ubiquitous), Dagster (asset-centric, typed), cloud-native schedulers (less to run).
- **Cluster managers**: YARN (Hadoop estates), Kubernetes (shared cloud infrastructure), serverless Spark (no clusters, less control).

> **Interview:** Close comparison answers with the deciding requirement: "Given sub-second fraud scoring with complex per-user timers, I'd pick Flink; if the team already runs Spark for the lakehouse and 100 ms is enough, Spark 4.3 Real-Time Mode keeps one engine."

### Check yourself

::: check
?? When is DuckDB or Polars a better choice than Spark?
When data fits on one machine and you want low overhead and simplicity, roughly up to tens of gigabytes.

?? What is Iceberg's distinctive strength compared with Delta?
Engine neutrality with hidden partitioning, partition evolution and an open REST catalog protocol.

?? Kafka or RabbitMQ for an event log that several teams replay?
Kafka, because it retains a replayable, partitioned log for independent consumers; RabbitMQ removes messages once acknowledged.

?? How should you end a comparison answer?
With a choice tied to the stated requirements and what would change that choice.
:::

## Comparisons

The essentials of this area, one topic at a time.

### Spark vs Flink vs Kafka Streams vs Apache Beam

Spark: unified batch and streaming at scale. Flink: low-latency stateful streaming. Kafka Streams: a library inside services, Kafka-only. Beam: a portable API over runners.

### Spark vs Trino/Presto vs Snowflake/BigQuery for SQL analytics

Trino and warehouses excel at interactive SQL with no cluster tuning; Spark wins for heavy ETL, custom code and ML.

### Spark vs pandas, Polars and DuckDB for single-node data

Below tens of gigabytes, single-node engines are faster and simpler; Spark pays distributed overhead.

### Parquet vs ORC vs Avro vs JSON

Parquet and ORC are columnar for analytics; Avro is row-based for messaging and writes; JSON is readable but large and slow.

### Delta Lake vs Apache Iceberg vs Apache Hudi

All add ACID tables over files. Delta integrates deeply with Spark and Databricks; Iceberg is engine-neutral with hidden partitioning; Hudi focuses on upserts and incremental pulls.

### Kafka vs Kinesis vs Pulsar vs Google Pub/Sub vs RabbitMQ

Kafka: high-throughput replayable log. Kinesis and Pub/Sub: managed cloud equivalents with different scaling units. Pulsar: separated storage. RabbitMQ: a traditional broker for routing and per-message work queues.

### Micro-batch vs Real-Time Mode vs continuous processing

Micro-batch maximizes throughput; Real-Time Mode gives sub-second latency; legacy continuous mode was experimental and at-least-once.

### Batch ELT vs streaming ETL vs CDC

ELT loads raw data then transforms in the warehouse; streaming ETL transforms in flight; CDC captures database changes incrementally.

### Airflow vs Dagster vs cloud-native orchestrators

Airflow is task-centric and ubiquitous; Dagster is asset-centric with strong typing; cloud orchestrators reduce operations.

### YARN vs Kubernetes vs serverless Spark

YARN for Hadoop clusters; Kubernetes for shared cloud infrastructure; serverless for no cluster management at a cost premium.
