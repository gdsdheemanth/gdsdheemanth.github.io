This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Kafka is a distributed log

::: plain
Strip away the features and Kafka is one idea: an **append-only, ordered, durable log** that many producers write to and many consumers read from, each at their own pace. A message queue deletes a message once someone consumes it; Kafka keeps records for a configured retention period no matter who has read them, so any number of consumers can read the same data, re-read it after a bug fix, or join late and replay history.
:::

[[fig:kLog]]

### Topics, partitions and offsets

- A **topic** is a named stream, such as `orders`.
- Each topic is split into **partitions**, which are the unit of parallelism and of ordering. Each partition is a separate log.
- Every record in a partition gets a sequential **offset**. Offsets are per partition, so `orders/3:1042` and `orders/5:1042` are unrelated records.
- **Ordering is guaranteed only within a partition.** Records with the same key go to the same partition (by default `murmur2(key) % numPartitions`), so all events for one customer are ordered relative to each other; across partitions there is no order.

[[fig:kLogConsumer]]

### Records

A record has a **key** (optional, decides the partition and is used by compaction), a **value** (the payload, usually Avro, Protobuf or JSON bytes), **headers** (metadata such as trace ids or schema versions) and a **timestamp** (set by the producer, or by the broker at append time if the topic is configured that way).

### Brokers and replication

[[fig:kafkaArch]]

A Kafka cluster is a set of **brokers**. Each partition has a **replication factor** (typically 3): one replica is the **leader**, which handles all reads and writes for that partition, and the others are **followers** on other brokers that copy the leader's log. Leaders for different partitions are spread across brokers, so load is spread too. If a leader's broker fails, a follower that is fully caught up becomes the new leader.

Clients connect to any **bootstrap server**, fetch **metadata** (which broker leads which partition), and then talk directly to the right leaders. When leadership moves, clients get a retriable error, refresh metadata, and carry on.

### KRaft: metadata without ZooKeeper

Cluster metadata (topics, partitions, leaders, configs, ACLs) used to live in Apache ZooKeeper. Since **KRaft** became production-ready (3.3) and especially since **Kafka 4.0 removed ZooKeeper entirely**, metadata is stored in an internal log, `__cluster_metadata`, replicated with the Raft consensus protocol among a small set of **controllers**. One controller is active and writes changes; brokers follow the metadata log to keep their view up to date. Benefits: one system to run, faster controller failover, and support for far more partitions.

### Consumers and consumer groups

Consumers **pull** records by partition and offset. Consumers that share a `group.id` form a **consumer group** and divide the topic's partitions among themselves: each partition is read by exactly one member of the group. Different groups are independent and each sees every record. Progress is stored as **committed offsets** in the internal `__consumer_offsets` topic, so a restarted consumer continues where its group left off.

### Retention and compaction

Two cleanup policies:

- **Delete** (default): remove old data by time (`retention.ms`, 7 days by default) or total size (`retention.bytes`).
- **Compact**: keep at least the **latest record for each key**, removing older versions. A record with a null value (a **tombstone**) deletes the key. Compacted topics hold "current state" such as user profiles or Kafka Streams changelogs.

### Kafka compared with alternatives

| | Kafka | Traditional queue (RabbitMQ, SQS) | Kinesis / Pub/Sub | Pulsar |
|---|---|---|---|---|
| Model | Retained, replayable log | Messages removed when acknowledged | Managed log / managed messaging | Log with separate storage layer (BookKeeper) |
| Ordering | Per partition | Per queue (limited) | Per shard / per ordering key | Per partition |
| Replay | Yes, within retention | Generally no | Within retention | Yes |
| Scaling unit | Partitions | Queues and consumers | Shards / managed | Partitions, independent storage |

Since Kafka 4.2, **share groups** ("Queues for Kafka") also give Kafka queue-style consumption, where many consumers share partitions with per-record acknowledgement.

### Check yourself

::: check
?? What does Kafka guarantee about ordering?
Records are ordered within a partition; there is no ordering across partitions. Same-key records go to the same partition, so per-key order holds.

?? How is Kafka different from a traditional message queue?
It retains records for a configured period regardless of consumption, so many independent consumers can read and replay; queues remove messages once acknowledged.

?? What is the role of the KRaft controllers?
They store cluster metadata in a Raft-replicated log, elect partition leaders and propagate metadata changes to brokers, replacing ZooKeeper.

?? What does a tombstone do in a compacted topic?
A record with a null value marks the key for deletion; compaction eventually removes the key entirely after the tombstone retention period.

?? Two consumer groups read the same topic. Do they share records?
No; each group independently receives every record. Within one group, each partition goes to one member.
:::

## Concepts

The essentials of this area, one topic at a time.

### Log as the core abstraction; append-only, ordered, immutable

Kafka stores each partition as an append-only log. Records are never modified in place; consumers simply read from a position. This makes writes sequential and lets many consumers read independently.

### Topics, partitions, offsets; ordering only within a partition

A topic is split into partitions for parallelism. Each record gets an increasing offset within its partition, and order is guaranteed only within one partition.

### Brokers, cluster, bootstrap servers, metadata requests

Brokers store partitions and serve clients. Clients connect to any bootstrap server, fetch cluster metadata, and then talk directly to the leader of each partition.

### Producers, consumers, consumer groups

Producers append records; consumers read them. Consumers in the same group divide the partitions between them; separate groups each get all records.

### Partition leaders and followers

Each partition has one leader that handles reads and writes and followers that replicate it on other brokers.

### Record structure: key, value, headers, timestamp

The key decides the partition and is used by compaction; headers carry metadata such as trace ids; the timestamp is set by the producer or broker.

### Retention by time and size; log compaction

Old data is deleted by age or total size (delete policy), or compaction keeps only the latest record per key.

### KRaft: controller quorum and the `__cluster_metadata` log (ZooKeeper removed in 4.0)

Cluster metadata lives in a Raft-replicated log managed by a quorum of controllers. Kafka 4.0 runs only in KRaft mode.

### Kafka vs traditional queues (RabbitMQ, SQS) vs Pulsar vs Kinesis

Queues delete messages once consumed and route per message; Kafka retains a replayable log. Pulsar separates serving from storage; Kinesis is a managed AWS log service with shard limits.
