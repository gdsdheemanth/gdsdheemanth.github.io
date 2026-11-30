This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The poll loop

```python
from confluent_kafka import Consumer
c = Consumer({"bootstrap.servers": "broker:9092", "group.id": "billing",
              "enable.auto.commit": False, "auto.offset.reset": "earliest"})
c.subscribe(["orders"])
while running:
    msgs = c.consume(num_messages=500, timeout=1.0)
    for m in msgs:
        process(m)                 # make this idempotent
    c.commit(asynchronous=False)   # commit after processing: at-least-once
```

A consumer repeatedly **polls**. Fetches wait until `fetch.min.bytes` is available or `fetch.max.wait.ms` (500 ms) passes; each poll returns up to `max.poll.records` (500 in the Java client). Two timeouts keep the group healthy:

- **Heartbeats** sent in the background prove the process is alive; missing them for `session.timeout.ms` removes the member.
- **`max.poll.interval.ms`** (5 minutes) bounds the time between polls; exceeding it means processing is stuck, and the member leaves the group, triggering a rebalance.

A `KafkaConsumer` is **not thread-safe**. Either run one consumer per thread, or poll in one thread and hand records to workers, which makes committing correctly much harder.

### Consumer groups

[[fig:kGroups]]

Members of a group divide the partitions: each partition is assigned to exactly one member, so parallelism is capped by the partition count, and extra members sit idle. A group's progress is the set of **committed offsets** per partition, stored in the compacted `__consumer_offsets` topic.

**Lag** for a partition is the log end offset minus the committed offset. Growing lag means the group is slower than producers.

### Offset commits and delivery semantics

| Commit strategy | Crash behaviour | Semantics |
|---|---|---|
| Commit **after** processing | Re-processes records since the last commit | At-least-once (duplicates possible) |
| Commit **before** processing | Skips records that were committed but not processed | At-most-once (loss possible) |
| Auto-commit (`enable.auto.commit=true`, every 5 s) | Either, depending on timing | Unpredictable for critical data |
| Offsets stored **with results** in one transaction (database) or Kafka transactions | Neither | Exactly-once |

For a database sink, the cleanest exactly-once pattern is to write results and the consumed offsets in the **same database transaction**, and on startup `seek()` to the stored offsets instead of using Kafka's committed offsets.

**`auto.offset.reset`** decides where to start when there is no committed offset or it no longer exists: `earliest`, `latest`, `none` (error), or since Kafka 4.0 `by_duration:<ISO-8601 duration>` (for example `by_duration:PT6H`, six hours back).

> **Pitfall:** Committed offsets of a group that has been empty for `offsets.retention.minutes` (7 days by default) are deleted. A service that is down for over a week restarts according to `auto.offset.reset`, which can mean silently skipping data (`latest`) or reprocessing everything (`earliest`).

### Rebalancing

When members join or leave, or subscriptions change, partitions are reassigned.

**Classic protocol, eager.** Every member revokes all its partitions, then the group leader computes a new assignment. The whole group stops consuming during the rebalance ("stop the world").

**Classic protocol, incremental cooperative** (KIP-429, Kafka 2.4, `CooperativeStickyAssignor`). Only partitions that must move are revoked, over two quick rounds; the rest keep processing.

**Static membership** (KIP-345, 2.4). With a stable `group.instance.id`, a member that restarts within the session timeout gets its partitions back with no rebalance, which is ideal for rolling deployments.

**New consumer rebalance protocol** (KIP-848, GA in Kafka 4.0, opt in with `group.protocol=consumer`). The **group coordinator on the broker** computes assignments and reconciles each member incrementally through heartbeats. There is no group-wide synchronization barrier, so rebalances are faster and far less disruptive. Session timeout and heartbeat interval are controlled by the broker in this mode. Kafka 4.3 starts logging a warning when the classic protocol is used, the first step toward deprecating it.

#### Rebalance storms

Repeated rebalances that stall consumption usually come from:

- processing a poll's batch taking longer than `max.poll.interval.ms` (fix: smaller `max.poll.records`, faster processing, or hand work off and use `pause()`/`resume()`);
- frequent restarts or autoscaling without static membership;
- long GC pauses or network trouble causing missed heartbeats.

### Share groups: queues on Kafka

[[fig:groups]]

**Share groups** (KIP-932: early access in 4.0, preview in 4.1, production-ready in 4.2) let many consumers read the **same partitions** cooperatively, like a work queue. Records are delivered to one consumer at a time under an **acquisition lock**, and acknowledged individually:

- **accept**: processed successfully;
- **release**: give it back for another attempt;
- **reject**: it can never be processed;
- **renew** (4.2): extend the lock for slow processing.

The broker tracks **delivery counts** and stops redelivering a record after a limit, which handles poison messages. Use share groups when you need more consumers than partitions and per-record work distribution without ordering; use consumer groups when per-partition order matters.

### Check yourself

::: check
?? A topic has 12 partitions and the group has 16 consumers. What happens?
12 consumers each get one partition; 4 sit idle, because a partition goes to only one member of a consumer group.

?? What is the difference between `session.timeout.ms` and `max.poll.interval.ms`?
The first detects dead processes through missing heartbeats; the second detects stuck processing through too much time between polls. Exceeding either removes the member and triggers a rebalance.

?? Commit before or after processing: which gives at-least-once?
After processing; a crash then causes reprocessing (duplicates) rather than loss.

?? How does KIP-848 differ from the classic protocol?
The broker-side coordinator computes assignments and reconciles members incrementally without a group-wide barrier, so rebalances are faster and less disruptive.

?? How do you avoid rebalances during rolling restarts?
Use static membership with a stable `group.instance.id` (and cooperative or KIP-848 protocols).

?? When would you use a share group instead of a consumer group?
For queue-style work distribution needing more consumers than partitions, where ordering does not matter and per-record acknowledgement is useful.
:::

## Consumer basics

The essentials of this area, one topic at a time.

### Poll loop, fetch configs (`fetch.min.bytes`, `fetch.max.wait.ms`, `max.poll.records`)

Consumers call `poll()` in a loop. Fetches wait for `fetch.min.bytes` or `fetch.max.wait.ms` (500 ms); `poll()` returns up to `max.poll.records` (500).

### `max.poll.interval.ms` and `session.timeout.ms`; heartbeat thread

If `poll()` is not called within `max.poll.interval.ms` (5 minutes) the consumer is considered stuck and leaves the group. A background thread sends heartbeats so slow processing is not confused with a crash.

### Offset commits: auto vs manual, sync vs async, `__consumer_offsets`

Committed offsets are stored in the compacted `__consumer_offsets` topic. Auto-commit commits periodically, which can mark unprocessed records done if the consumer crashes.

### `auto.offset.reset`: earliest, latest, none, and duration-based (4.0)

What to do with no committed offset or an offset that no longer exists. Kafka 4.0 adds `by_duration:<ISO duration>` to start a fixed time back.

### `seek`, `seekToBeginning`, offsets for times

Reposition a consumer manually, for replay or to start from a timestamp.

### Consumer lag and how to measure it

Lag is the log end offset minus the committed offset per partition. Growing lag means consumers cannot keep up.

### Partitions vs consumers: at most one consumer per partition in a group; extra consumers sit idle

Parallelism within a group is capped by the partition count.

### `KafkaConsumer` is not thread-safe: one consumer per thread vs a poll thread feeding worker pools

Either run one consumer per thread, or poll in one thread and hand records to workers, which complicates offset commits.

### Gotcha: committed offsets expire (`offsets.retention.minutes`) independently of log retention

Offsets of an inactive group are deleted after 7 days by default; the group then restarts according to `auto.offset.reset`.

### Exactly-once consumption into an external store by saving offsets with the results in one transaction

Store the processed results and the offsets together in the database, and on restart seek to the stored offsets.

## Rebalancing

The essentials of this area, one topic at a time.

### Classic protocol: eager stop-the-world vs incremental cooperative (KIP-429)

Eager rebalancing revokes all partitions from everyone before reassigning. Cooperative rebalancing moves only the partitions that need to move.

### Assignors: range, round robin, sticky, cooperative sticky

Range assigns contiguous partitions per topic; round robin spreads them; sticky keeps previous assignments where possible.

### Static membership (`group.instance.id`) to avoid rebalances on restarts

A consumer with a static id can restart within the session timeout without triggering a rebalance (KIP-345, 2.4).

### New consumer rebalance protocol (KIP-848): server-side assignment, GA in 4.0, `group.protocol=consumer`; session timeout and heartbeat interval are then set on the broker

The group coordinator computes assignments and reconciles members incrementally, without a global synchronization barrier, so rebalances are faster and less disruptive.

### Classic protocol deprecation path (4.3 logs a warning)

Kafka 4.3 starts logging a message when the classic protocol is used, the first step toward deprecating it.

### Rebalance storms and their causes

Repeated rebalances from slow processing exceeding `max.poll.interval.ms`, frequent deployments or unstable networks stall consumption.

## Share groups (Queues for Kafka)

The essentials of this area, one topic at a time.

### KIP-932: cooperative consumption where many consumers share a partition

Share-group consumers fetch records from the same partitions, so you can scale consumers beyond the partition count.

### Per-record acknowledgement: accept, release, reject, renew (KIP-1222)

Each record is acknowledged individually: accept when processed, release to let another consumer retry, reject when it can never be processed, renew to extend the processing lock.

### Delivery counts and poison message handling

The broker counts delivery attempts and stops redelivering a record after a limit, preventing infinite retry loops.

### Production-ready in 4.2; extra tuning configs in 4.3

Early access in 4.0, preview in 4.1, production-ready in 4.2.

### When to use share groups vs consumer groups

Share groups suit work queues where order does not matter; consumer groups suit ordered processing per partition.
