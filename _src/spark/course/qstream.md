This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What streaming interviews test

::: plain
Streaming questions separate senior candidates because they require reasoning about **time** and **failure** at once. Almost every question reduces to three ideas you must explain fluently:
:::

1. **Offsets and replay**: where progress is recorded and what happens when a step is repeated.
2. **State and its eviction**: what is remembered across records and when it is forgotten.
3. **Event time and lateness**: how results are defined when data arrives late or out of order.

### A worked answer: "How does Spark achieve exactly-once?"

> **Interview:** "Three ingredients. First, a replayable source such as Kafka, so a batch can be read again from the same offsets. Second, Spark's checkpoint: before running a micro-batch it writes the batch's offset range to the offsets log, updates state as a new version, and after the sink write records a commit. If it crashes in between, it re-runs exactly that batch with the same offsets and the same starting state. Third, the sink must make that replay harmless: the file sink and Delta are transactional, and with foreachBatch I MERGE on a unique key. The Kafka sink is only at-least-once, so for Kafka outputs I include an event id and deduplicate downstream."

### A worked answer: "Explain watermarks"

> **Interview:** "A watermark is the maximum event time seen so far minus a threshold I choose, say 10 minutes. It tells Spark when it can consider a window complete: once the watermark passes a window's end, that window is final. In append mode it is emitted then, and its state is dropped. Records older than the watermark are dropped by stateful operators, and I monitor that with numRowsDroppedByWatermark. The threshold trades completeness against latency and state size; I choose it from measured lateness and handle anything later with a batch correction."

### A worked answer: "Can Kafka lose data?"

> **Interview:** "With the right configuration, not for acknowledged writes. A write with acks=all is acknowledged only after all in-sync replicas have it, and with replication factor 3 and min.insync.replicas=2 it survives one broker failure; if the ISR drops below 2, writes are refused rather than risking loss. Data can be lost with acks=1 if the leader dies before followers copy, with min.insync.replicas=1, with unclean leader election, if consumers commit before processing, or if retention deletes data before it is read."

### A worked answer: "Consumer lag keeps growing. What do you do?"

Structure it as diagnosis, then fixes: compare produce and consume rates per partition (is it all partitions or a few, which suggests skew); check for rebalance loops (logs, `max.poll.interval.ms` violations); check processing time per record (external calls); check consumer count versus partitions. Fixes: batch external calls, add partitions and consumers, fix keys, use static membership or the new rebalance protocol, or switch work-queue use cases to share groups.

### Design-flavoured streaming questions

Expect "design a pipeline that…" questions mixing Kafka and Spark: clickstream aggregation, CDC to a lakehouse, fraud scoring, attribution joins. Use the pipeline patterns lesson: bronze ingest, silver with dedup and DLQ, idempotent MERGE, watermarks sized from data, replay from bronze, and the monitoring signals you would alert on.

### Questions to rehearse

The checklist below holds the full bank with short answers: exactly-once, watermarks, output modes, state, allowed query changes, foreachBatch idempotency, falling behind, stream-stream joins, micro-batch vs Real-Time Mode vs Flink; and on Kafka: ordering, durability, idempotence and transactions, rebalancing, KIP-848, share groups, partition counts, lag, poison messages, compaction, KRaft and pipeline semantics.

### Check yourself

::: check
?? What three ideas underlie almost every streaming question?
Offsets and replay, state and its eviction, and event time with lateness.

?? Give the three ingredients of exactly-once in Spark.
A replayable source, checkpointed offsets and state that allow exact replay, and an idempotent or transactional sink.

?? Name four ways Kafka can lose data.
acks=0 or 1 with a leader failure, min.insync.replicas=1, unclean leader election, consumers committing before processing, or retention deleting unread data.

?? How do you structure an answer to "consumer lag is growing"?
Diagnose first (rates per partition, rebalances, processing time, consumers versus partitions), then fix the identified cause.
:::

## Structured Streaming

The essentials of this area, one topic at a time.

### How does Structured Streaming achieve exactly-once end to end?

Replayable sources plus the offsets write-ahead log and commit log let Spark re-run a failed batch with identical input; deterministic processing and an idempotent or transactional sink make the replay harmless.

### Explain watermarks; what happens to data later than the watermark?

The watermark is the max event time seen minus the allowed delay. State older than it is finalized and dropped; later records are dropped by stateful operators.

### Output modes and which work with aggregations and joins

Append needs a watermark for aggregations and emits final results; update emits changed rows; complete rewrites the full result. Stream-stream joins support append (and from 4.2 update for non-outer joins).

### How is state stored, checkpointed and cleaned up?

Per shuffle partition in a state store (in-memory or RocksDB), versioned per batch and backed up as snapshots and deltas or changelogs to the checkpoint. It is cleaned by watermarks, TTL or your own logic.

### What can and cannot change in a query between restarts?

Stateless changes like filters are fine; changing stateful operators, grouping keys, state schema, or shuffle partitions for stateful queries needs a new checkpoint.

### `foreachBatch`: when and how to make it idempotent

Use it to write to any batch sink or several sinks; dedupe with MERGE on unique keys or record the processed batch id.

### Your streaming query is falling behind. Diagnose it

Compare input and processed rates, check batch duration breakdown, state growth, skew and sink latency; scale out, limit rate, or fix the slow operator.

### Stream-stream join: why does it need watermarks and time bounds?

Without them Spark must buffer every row forever because any future row might match; watermarks and a time-range condition tell it when rows can be dropped.

### Micro-batch vs Real-Time Mode vs Flink: when each?

Micro-batch for throughput and second-level latency; Real-Time Mode for sub-second latency within Spark; Flink for complex low-latency event processing with rich timers.

## Kafka

The essentials of this area, one topic at a time.

### How does Kafka guarantee ordering? When does it break?

Order holds within a partition. It breaks across partitions, when partitions are added (keys remap), or with retries and more than one in-flight request without idempotence.

### ISR, high watermark and `acks=all` + `min.insync.replicas`: when can you lose data?

Acknowledged data is safe while at least min.insync.replicas copies exist. Loss happens with acks=1 or 0, min.insync.replicas=1, or unclean leader election.

### How do idempotent producers and transactions work?

Idempotence: producer id and sequence numbers let the broker drop duplicates. Transactions: a coordinator, epochs for fencing, and commit markers so read_committed consumers see all or nothing.

### What triggers a consumer rebalance? How do you reduce them?

Members joining or leaving, missed heartbeats, exceeding max.poll.interval.ms, or subscription changes. Use static membership, cooperative or KIP-848 protocols, and keep processing within the poll interval.

### KIP-848: what changed in the rebalance protocol?

Assignment moved to the broker-side group coordinator, reconciled incrementally per member without a global stop-the-world barrier.

### What are share groups and when would you use them?

Queue-style groups where consumers share partitions and acknowledge per record, for work queues that need more consumers than partitions and do not need ordering.

### How do you choose the number of partitions?

From target throughput divided by per-partition throughput, consumer parallelism and growth, while avoiding excessive counts.

### Consumer lag keeps growing. What do you check?

Consumer processing time, rebalances, partition skew, downstream bottlenecks, and whether consumers equal partitions.

### How do you handle poison messages?

Catch processing errors, send the record with error details to a dead-letter topic, commit and continue; with share groups, use reject and delivery counts.

### A consumer crashes after processing but before committing. What happens?

Its partitions move to another consumer, which reprocesses from the last committed offset, producing duplicates unless processing is idempotent.

### Why does enabling TLS reduce broker throughput?

Zero-copy sendfile is no longer possible because data must be encrypted in user space, adding copies and CPU.

### Log compaction: how and when?

Cleaner threads keep the latest record per key; use it for changelogs and current-state topics.

### Why did Kafka remove ZooKeeper? How does KRaft work?

Two systems to operate and slow metadata propagation. KRaft stores metadata in a Raft log replicated among controllers that brokers follow.

### At-least-once vs exactly-once trade-offs in a Kafka + Spark pipeline

Spark replays from offsets; with an idempotent lakehouse sink you get exactly-once results. Writing to Kafka is at-least-once, so consumers must dedupe.
