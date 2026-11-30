This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### A map of what can go wrong

::: plain
Kafka failures fall into three groups: the **cluster** (brokers, controllers, disks, network), the **producer** side, and the **consumer** side. For each, know what the client sees and what you do.
:::



### Cluster failures

**A broker crashes.** For every partition it led, the controller elects a new leader from the ISR (normally within seconds). Producers and consumers get retriable errors (`NotLeaderOrFollowerException`), refresh metadata and continue. Partitions it followed become under-replicated until it returns or replicas are reassigned. With RF=3 and `min.insync.replicas=2`, one broker loss causes no data loss and no write outage.

**Two of three replicas are down.** The ISR shrinks to 1, below `min.insync.replicas=2`: `acks=all` writes fail with `NotEnoughReplicasException` (protecting durability), reads continue.

**All replicas of a partition are down.** The partition is offline. With unclean election disabled (the default) it stays offline until an ISR member returns; enabling unclean election restores it from an out-of-date replica and loses data.

**Controller failover.** In KRaft another controller takes over within seconds; metadata is already replicated in the quorum.

**Disk failure or full disk.** The broker marks that log directory offline and the partitions on it fail over to other replicas. Prevent with disk alerts, retention sized to disk, and tiered storage.

**Network partition.** A leader cut off from its followers cannot advance the high watermark for `acks=all` writes; the controller elects a new leader on the majority side, and leader epochs make the old leader truncate when it rejoins.

### Producer-side errors

| Error | Meaning | Action |
|---|---|---|
| `TimeoutException: Expiring N record(s) ... delivery.timeout.ms` | Could not deliver in time | Check broker health and connectivity; size timeouts; alert |
| `NotLeaderOrFollowerException` | Leadership moved | Retried automatically |
| `NotEnoughReplicasException` | ISR below min.insync.replicas | Restore replicas; do not lower durability casually |
| `RecordTooLargeException` | Record over `max.request.size` / `message.max.bytes` | Claim-check pattern or raise limits consistently |
| `OutOfOrderSequenceException` | Sequence gap for an idempotent producer | Fatal for that producer; restart it and investigate |
| `ProducerFencedException` | A newer instance with the same transactional.id exists | Close this instance; it is a zombie |
| `BufferExhaustedException` / blocking `send()` | Accumulator full (`buffer.memory`) | Brokers too slow or producer too fast; tune or scale |

**Duplicates** come from retries without idempotence or application-level re-sends after a restart; **reordering** from retries with more than one in-flight request and idempotence off. Since 3.0 idempotence is on by default.

### Consumer-side errors

**`CommitFailedException`** after a long processing pause: the consumer exceeded `max.poll.interval.ms`, was removed from the group, and its partitions were reassigned, so its commit is rejected. Another consumer will reprocess those records. Fix: process faster, poll fewer records, or offload work and keep polling.

**Rebalance loops.** Each rebalance pauses work, which makes the next timeout more likely. Use static membership, cooperative or KIP-848 protocols, and keep the poll loop fast.

**`OffsetOutOfRangeException`.** The committed offset no longer exists (deleted by retention, or the topic was recreated). `auto.offset.reset` decides what happens; with `none` the consumer fails, which is the safest choice when skipping data is unacceptable.

**Poison pills.** A record that always fails deserialization or processing blocks its partition forever if the consumer keeps retrying. Catch the error, publish the record and error details to a dead-letter topic, commit, and move on.

**Lag growing without bound.** Compare consume rate to produce rate per partition. Causes: slow processing (database calls per record), too few partitions or consumers, skewed partitions, frequent rebalances. Fixes: batch external calls, add partitions and consumers, fix keys, stabilize the group.

### Patterns that make consumers resilient

[[fig:retryDlq]]

- **Retry topics and a dead letter queue.** On a transient failure, publish the record to `orders-retry-1m` (consumed with a delay), then `orders-retry-10m`, then `orders-dlq`, so the main topic never blocks. Accept that retried records lose their order relative to others.
- **Idempotent consumers.** Upsert by a business key, or record processed message ids, so redelivery has no effect.
- **The outbox pattern.** Writing to a database and to Kafka from the same service is a dual write that can half-fail. Instead, write the business change and an "outbox" row in one database transaction, and let CDC (Debezium) publish the outbox rows to Kafka.
- **Backpressure.** When downstream is slow, `pause()` the partitions and keep calling `poll()` (to stay in the group), then `resume()` when ready.
- **Ordering by design.** Choose keys so that only events that must be ordered share a partition; global ordering requires a single partition and caps throughput.
- **Event sourcing and CQRS.** Treat the topic as the system of record: services build their read models by consuming it and can rebuild them by replaying from the start (with compaction or tiered storage to keep history affordable).

### Check yourself

::: check
?? With RF=3 and min.insync.replicas=2, what happens when one broker fails? Two?
One: leaders fail over, no data loss, writes continue. Two: affected partitions drop below min ISR, so acks=all writes fail while reads continue.

?? A consumer logs CommitFailedException after a slow batch. What happened and what follows?
It exceeded max.poll.interval.ms, left the group, and its partitions were reassigned; another consumer reprocesses those records, so processing must be idempotent.

?? How do you stop one bad record from blocking a partition?
Catch the failure, send the record with error context to a dead-letter topic, commit, and continue.

?? Why is writing to a database and then to Kafka from one service risky, and what fixes it?
It is a dual write that can succeed on one side and fail on the other; the outbox pattern writes both changes in one database transaction and publishes via CDC.

?? What does OutOfOrderSequenceException indicate?
A gap in an idempotent producer's sequence numbers, meaning possible data loss; the producer must be restarted and the cause investigated.
:::

## Cluster failures

The essentials of this area, one topic at a time.

### Broker crash: leader election, ISR shrink, `NotLeaderOrFollowerException` retries

The controller elects new leaders from the ISR; clients get retriable errors, refresh metadata and continue.

### Controller failover in KRaft

Another controller in the quorum becomes active within seconds; metadata is already replicated.

### Disk full or failed log directory

The broker takes partitions on that directory offline; replicas elsewhere take over leadership.

### Network partition and split-brain prevention

A leader that loses contact cannot advance the high watermark without its ISR, and leader epochs prevent two leaders from both committing.

### Data loss scenarios: `acks=1` with leader crash, unclean election, `min.insync.replicas=1`

With `acks=1` a leader can acknowledge and crash before followers copy the record. Unclean election and an ISR of one also allow loss.

## Producer errors

The essentials of this area, one topic at a time.

### `TimeoutException: Expiring N record(s)` and `delivery.timeout.ms`

Records could not be delivered within the delivery timeout, usually because brokers were unreachable or slow.

### `RecordTooLargeException`

The record exceeds `max.request.size` or the broker or topic's `message.max.bytes`.

### `NotEnoughReplicasException` when ISR below min.insync.replicas

The broker refuses `acks=all` writes to protect durability; restore failed brokers.

### `ProducerFencedException` / `InvalidProducerEpochException` in transactions

A newer instance with the same transactional id took over; the old one must close.

### `OutOfOrderSequenceException`

The broker received a sequence gap from an idempotent producer, indicating possible data loss; the producer must be restarted.

### Duplicates from retries without idempotence; reordering with in-flight > 1

Enable idempotence (the default since 3.0).

## Consumer errors

The essentials of this area, one topic at a time.

### `CommitFailedException` after exceeding `max.poll.interval.ms`

The consumer was removed from the group for being too slow and its partitions were reassigned. Process faster, poll fewer records or raise the interval.

### Rebalance loops from slow processing

Each rebalance delays processing further, causing more timeouts; decouple processing or use static membership.

### `OffsetOutOfRangeException` after retention deletes data

The committed offset no longer exists; `auto.offset.reset` decides where to restart.

### Poison pill records and deserialization errors

A record that always fails blocks the partition; catch errors, send the record to a dead-letter topic and move on.

### Consumer lag growing without bound

Consumers are slower than producers; add partitions and consumers, speed up processing, or batch work.

### Duplicate processing from commit-after-process with crashes; lost messages from commit-before-process

Committing after processing is at-least-once; before processing is at-most-once. Exactly-once needs transactions or idempotent processing.

## Patterns

The essentials of this area, one topic at a time.

### Retry topics and dead letter queues

Send failed records to retry topics with delays, then to a DLQ after several attempts, without blocking the main topic.

### Idempotent consumers with dedupe keys

Track processed message ids (or use upserts) so redelivered records have no effect.

### Outbox pattern for database + Kafka consistency

Write the business change and an outbox row in one database transaction; CDC publishes the outbox to Kafka, avoiding dual writes.

### Backpressure and pause/resume

`pause()` partitions while downstream is slow and keep polling, so the consumer stays in the group.

### Hot partitions from skewed keys and how to re-key

A dominant key overloads one partition; add a sub-key or salt if strict per-key ordering is not required.

### Global ordering (single partition) vs per-key ordering designs

Total order needs one partition and limits throughput; most systems only need order per entity key.

### Event sourcing and CQRS with Kafka as the log of record

Store every state change as an event; build read models by consuming the log, and rebuild them by replaying it.
