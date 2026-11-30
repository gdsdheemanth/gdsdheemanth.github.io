This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The ecosystem around the log

::: plain
Kafka the broker stores and serves logs. Four ecosystem pieces show up in designs and interviews: **Kafka Streams** for processing inside applications, **Kafka Connect** for moving data in and out, **Schema Registry** for data contracts, and neighbours such as **Flink** and managed services.
:::



### Kafka Streams

Kafka Streams is a **Java library**, not a cluster: you embed it in your service and run as many instances as you like. Instances with the same `application.id` divide the work, using Kafka's group protocol.

[[fig:kstreamsTopology]]

**Streams and tables.**

- A **KStream** is an unbounded sequence of events (every record matters).
- A **KTable** is a changelog: for each key, only the latest value matters. Reading a compacted topic as a KTable gives the current state per key.
- A **GlobalKTable** is fully replicated to every instance, so joins against it need no co-partitioning (good for small reference data).

**State.** Aggregations, joins and windows keep state in local **RocksDB stores**, each backed by a compacted **changelog topic** in Kafka. If an instance dies, another restores the store from the changelog. **Standby replicas** (`num.standby.replicas`) keep warm copies on other instances so failover does not wait for a full restore.

**Co-partitioning.** Joining two streams or tables requires both topics to have the same number of partitions and the same keying, so matching keys land in the same task. When you change the key (`selectKey`, `groupBy` on a new key), Streams writes through an internal **repartition topic**.

**Windows and time.** Tumbling, hopping (fixed-size, overlapping), sliding (defined by the time difference between records) and session windows, all by event time. **Grace periods** admit late records; **suppression** (`suppress(untilWindowCloses(...))`) emits only final results.

**Processor API and punctuators.** Below the DSL, the Processor API lets you write custom processors with direct state store access, and **punctuators** run code on a schedule by stream time or wall-clock time.

**Interactive queries.** An application can expose its local state stores (for example over REST), turning a Streams app into a queryable materialized view.

**Recent changes.** The new **Streams rebalance protocol** (KIP-1071: early access 4.1, GA with a limited feature set in 4.2) moves task assignment to the broker, like KIP-848 for consumers. Kafka 4.2 added **dead letter queue** support in exception handlers (KIP-1034), and 4.3 allows headers in state stores.

### Kafka Connect

Connect runs **connectors** on a cluster of **workers**:

- **Source connectors** pull from external systems into Kafka (databases via Debezium, files, SaaS APIs).
- **Sink connectors** push from Kafka to external systems (S3, Elasticsearch, warehouses, JDBC).
- Each connector is split into **tasks** distributed across workers. In distributed mode, configs, offsets and statuses live in Kafka topics, so the cluster is fault tolerant.
- **Converters** translate between Kafka bytes and Connect's data model (Avro, Protobuf, JSON Schema, JSON).
- **Single message transforms (SMTs)** make light per-record changes (rename fields, mask values, route to topics).
- **Error handling**: `errors.tolerance=all` with a dead letter queue topic lets sink connectors skip and record bad messages instead of stopping.
- **Exactly-once source connectors** (KIP-618, 3.3) write records and source offsets in one Kafka transaction.

**Debezium** is the standard CDC source: it takes an initial **snapshot** of tables, then reads the database's change log (MySQL binlog, PostgreSQL WAL logical replication, and others) and emits one event per row change with `before` and `after` images, the operation (`c`, `u`, `d`, `r` for snapshot reads) and source position metadata. Events are keyed by primary key, so changes to one row stay ordered in one partition.

**MirrorMaker 2**, built on Connect, replicates topics, consumer offsets (with translation) and configs between clusters for disaster recovery and migrations. MirrorMaker 1 was removed in Kafka 4.0.

### Schemas and Schema Registry

Producers and consumers are deployed independently, so the data format is a contract. A **Schema Registry** stores versioned schemas per **subject** (usually per topic value and key). Serializers register or look up the schema and prefix each message with a **magic byte and a 4-byte schema id**; deserializers fetch the schema by id.

**Compatibility modes** enforce safe evolution on registration:

| Mode | Guarantee | Allowed change (Avro example) |
|---|---|---|
| Backward (common default) | New consumers can read old data | Add fields with defaults, remove fields |
| Forward | Old consumers can read new data | Add fields, remove fields that had defaults |
| Full | Both | Add or remove fields with defaults |
| *_TRANSITIVE | Checked against all earlier versions, not just the latest | Same rules, stricter |

Practical rules: add optional fields with defaults, never change a field's type, never reuse a deleted field name (Avro) or field number (Protobuf).

### Neighbours

- **Apache Flink** consumes and produces Kafka with exactly-once via two-phase commit sinks, and is the common choice for complex low-latency stateful processing.
- **ksqlDB** offers SQL over Kafka, built on Kafka Streams.
- **Managed Kafka** (Confluent Cloud, Amazon MSK, Aiven) removes broker operations; **Kafka-compatible** systems (Redpanda, WarpStream-style designs writing directly to object storage) change the storage architecture while keeping the protocol.

### Check yourself

::: check
?? What is the difference between a KStream, a KTable and a GlobalKTable?
A KStream is a sequence of events; a KTable keeps the latest value per key from a changelog; a GlobalKTable is a KTable fully replicated to every instance, so joins need no co-partitioning.

?? How does Kafka Streams recover state when an instance dies?
Another instance restores the RocksDB store from its compacted changelog topic, or takes over a standby replica that is already warm.

?? Why do Kafka Streams joins require co-partitioning?
Matching keys must be processed by the same task, which requires both inputs to have the same partition count and keying.

?? What does a Debezium change event contain?
Before and after images of the row, the operation type, and source metadata such as log position and timestamp, keyed by primary key.

?? What does backward compatibility allow?
New consumers can read data written with older schemas; for Avro you may add fields with defaults and remove fields.

?? How does a consumer know which schema to use for a message?
The message starts with a magic byte and a schema id; the deserializer fetches that schema from the registry.
:::

## Kafka Streams

The essentials of this area, one topic at a time.

### KStream vs KTable vs GlobalKTable

A KStream is a sequence of events; a KTable is a changelog where each key's latest value counts; a GlobalKTable is fully replicated to every instance for lookups without co-partitioning.

### Stateful operations, RocksDB state stores, changelog topics, standby replicas

State lives in local RocksDB stores backed by compacted changelog topics; standby replicas keep warm copies for fast failover.

### Repartition topics and co-partitioning requirements

Joins require both inputs to have the same number of partitions and the same keying; Streams creates repartition topics when keys change.

### Windowing, grace periods, suppression

Grace periods admit late records; suppression emits only final window results.

### Interactive queries

Query an application's local state stores directly, for example via a REST endpoint.

### Streams rebalance protocol (KIP-1071, GA with limited features in 4.2)

Moves task assignment for Streams to the broker, similar to KIP-848 for consumers.

### Processor API, topologies and punctuators

The low-level API for custom processors; punctuators run code on a schedule by stream time or wall-clock time.

### Window types: tumbling, hopping, sliding, session

Hopping windows are fixed-size and overlapping; sliding windows are defined by the time difference between records; session windows close after inactivity.

### Exception handlers and dead letter queues (KIP-1034)

Kafka 4.2 lets exception handlers send bad records to a dead-letter queue topic.

## Kafka Connect and CDC

The essentials of this area, one topic at a time.

### Source and sink connectors, workers, tasks, distributed mode

Connectors define what to copy; work is split into tasks run by a cluster of workers that store config and offsets in Kafka topics.

### Single message transforms (SMTs), converters

SMTs make light per-record changes; converters translate between Kafka bytes and Connect's data model (Avro, JSON, Protobuf).

### Error tolerance and DLQ topics in Connect

`errors.tolerance=all` with a DLQ topic lets sink connectors skip bad records instead of stopping.

### Exactly-once source connectors (KIP-618)

Since 3.3 source connectors can write records and their source offsets in one Kafka transaction.

### Debezium CDC: snapshotting, binlog/WAL reading, event structure, ordering

Debezium takes an initial snapshot, then streams changes from the database log as events with before and after images, ordered per key.

### MirrorMaker 2 for replication across clusters

Built on Connect: replicates topics, offsets and configs between clusters for disaster recovery or migration.

## Schemas

The essentials of this area, one topic at a time.

### Schema Registry, subjects and IDs in the wire format

Messages carry a magic byte and a 4-byte schema id; consumers fetch the schema from the registry by id.

### Avro vs Protobuf vs JSON Schema

Avro is compact with strong evolution rules; Protobuf is popular for services; JSON Schema is readable but larger.

### Compatibility modes: backward, forward, full, transitive

Backward means new readers can read old data; forward means old readers can read new data; full means both; transitive checks against all previous versions.

### Schema evolution rules in practice

Add optional fields with defaults; never change a field's type or reuse a removed field's name or number.

## Neighbours

The essentials of this area, one topic at a time.

### Apache Flink with Kafka for stateful low-latency processing

Flink's Kafka connector supports exactly-once with two-phase commit sinks.

### ksqlDB

SQL over Kafka streams built on Kafka Streams.

### Managed Kafka: Confluent Cloud, Amazon MSK, Aiven, Redpanda and WarpStream-style alternatives

Managed services remove broker operations; Kafka-compatible systems change the storage design, for example writing directly to object storage.
