This section is for engineers who can run Kafka and write clients, and who now need to explain, in an interview or an incident channel, what broke, what the client saw and what to do next. It builds on [Replication, ISR and failure](#krepl) (the in-sync replica set, the high watermark and leader election), [Producer internals and tuning](#kprod), [Consumers, groups and offsets](#kcons), [Transactions and delivery guarantees](#ktxn) and [Kafka operations, security and sizing](#kops). Those sections explain how the machinery works when everything is healthy. This one walks through the same machinery when it is not: a broker or disk dies, producers time out, consumers fall out of their group, one bad record blocks a partition. It targets Kafka 4.x on KRaft, and configuration names and defaults were checked against the Kafka 4.4.0 documentation and source, and the failure behaviour described below was reproduced on a local three-broker Kafka 4.4.0 cluster (notes on what was run appear where a claim depends on it).

**What you will be able to do afterwards**

- Trace what happens, second by second, when a broker, a controller, a disk or a network link fails, and say which clients notice and why.
- Distinguish under-replicated, under-min-ISR and offline partitions, read the metrics and command-line tools that show each, and explain the trade-off each setting makes.
- List the ways Kafka loses or duplicates data (acks, `min.insync.replicas`, unclean election, retries, commit order) and say which setting closes which hole.
- Recognise every common producer and consumer exception by name, say whether it is retriable, and give the fix.
- Design retry topics, a dead-letter topic, idempotent consumers, an outbox and a backpressure loop, and defend the key and ordering choices behind them.
- Walk through a production incident in a structured order: symptom, metric, cause, immediate action, permanent fix.

**The mental model.** Every failure in Kafka is a failure of one of three promises. The cluster promises that a record acknowledged under `acks=all` survives as long as an in-sync replica survives; failures here show up as leader changes, shrinking ISRs and, in the worst case, offline partitions. The producer promises to deliver within `delivery.timeout.ms` or tell you; failures show up as exceptions in callbacks and futures. The consumer promises to keep making progress and to commit only what it processed; failures show up as rebalances, lag and replays. Kafka favours consistency of the log over availability whenever you let it (`min.insync.replicas`, no unclean election), and most incidents are the system refusing to lie. The skill is to know which promise broke, then read the right metric and the right exception.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Cluster failures

A Kafka cluster is built to lose a machine without losing data, and most of the time it does exactly that. The two topics below separate the failures that the cluster absorbs on its own (a broker, a controller, a disk, a network link) from the ones that cost data because a setting allowed it. Learn the first as a timeline with numbers, the second as a table of conditions.

### Broker, controller, disk and network failures

::: plain
A broker crash is a shop assistant who suddenly goes home sick. The manager (the controller) notices the empty till, tells another assistant who already has a copy of the same records to take over, and sends a note to every customer saying the new till is number two. Customers who were mid-purchase get told "wrong till, try again" and simply retry. Nothing is lost if the second assistant had the same records. Problems start only when no assistant has them.
:::

[[fig:kfail_timeline]]

**A broker crashes.** The broker stops responding. The controller learns this in KRaft because the broker's heartbeats stop; after `broker.session.timeout.ms` (default 9 seconds) without a heartbeat the controller fences the broker and removes it from every ISR it was in. For each partition the broker led, the controller picks a live member of the ISR as the new leader (the order is ISR first, then the eligible leader replicas described under Go deeper), bumps the leader epoch and publishes the change through the metadata log. Brokers apply it and the new leader starts accepting writes. In a 4.4.0 test, a leader killed with `kill -9` was replaced within about 10 seconds, and the ISR of a partition that had only followed the dead broker lost it about 9 seconds after the kill. Producers and consumers that still talk to the old leader get `NotLeaderOrFollowerException` (older name `NotLeaderForPartitionException`), which is retriable: the client refreshes its metadata and retries against the new leader. Partitions the broker only followed are now under-replicated until it returns or its replicas are moved. With replication factor 3 and `min.insync.replicas=2`, losing one broker loses no acknowledged data and does not block writes.

**Two of three replicas are down.** The ISR shrinks to one. That is below `min.insync.replicas=2`, so a write with `acks=all` fails with `NotEnoughReplicasException`; reads from the surviving leader continue. The exception is retriable, so a Java producer with default settings keeps retrying until `delivery.timeout.ms` runs out. In the 4.4.0 test (two of three brokers killed, `min.insync.replicas=2`) an `acks=all` write got `NotEnoughReplicasException`, an `acks=1` write succeeded, and a consumer read every acknowledged record. This is the cluster protecting durability: it refuses writes it could not make safe. The partition is *under min ISR* but still online.

**All replicas of a partition are down.** The partition is *offline*: no leader exists, so reads and writes cannot proceed. Clients keep refreshing metadata (`LeaderNotAvailableException` is retriable) and a producer finally fails its records with the delivery `TimeoutException` described below. With unclean election disabled (`unclean.leader.election.enable=false`, the default) the partition stays offline until a member of the last ISR returns (in 4.4 that means a member of the ISR or of the eligible leader replicas). In the 4.4.0 test, after all three replicas had failed, one out-of-sync replica came back alone and was not elected: `kafka-topics.sh --describe` showed `Leader: none` until a replica from the last ISR returned. Enabling unclean election restores availability from an out-of-sync replica and silently drops the records it never copied. In KRaft, turning the setting on for a topic does not elect anything at once: the broker documentation says a periodic task (every 5 minutes by default) triggers the election, and `kafka-leader-election.sh --election-type unclean` triggers it immediately (in the test it elected the out-of-sync broker straight away).

| State | Meaning | Reads | Writes with `acks=all` | Typical cause |
|---|---|---|---|---|
| Under-replicated | Fewer replicas in ISR than the replica count | Work | Work if ISR >= `min.insync.replicas` | One broker down or slow |
| Under min ISR | ISR smaller than `min.insync.replicas` | Work | Fail: `NotEnoughReplicasException` | Two of three brokers down |
| Offline | No leader at all | Fail | Fail | All ISR members down |

**Controller failover.** In KRaft the controllers form a Raft quorum and keep cluster metadata in the `__cluster_metadata` log. If the active controller dies, the remaining controllers elect a new leader (typically within seconds), and because the metadata is already replicated no state is lost. Existing partitions keep serving traffic during the gap; only metadata changes (leader elections, topic creation) wait. If the quorum loses its majority, metadata changes stop completely: brokers keep serving the leaders they already have, but a failed leader cannot be replaced. In the 4.4.0 test, with two of three dedicated controllers killed, `acks=all` writes and reads on partitions whose leaders were alive still worked, `kafka-topics.sh --describe` and `--create` hung, and a partition whose leader was killed afterwards stayed without a leader. Watch `ActiveControllerCount` (it must be exactly 1 across the controllers).

**Disk failure or full disk.** A broker with several directories in `log.dirs` (JBOD) marks a failed or full directory offline; partitions on it fail over to replicas on other brokers while the rest of the broker keeps working. A broker whose only log directory fails shuts down. The broker reports the failure to the controller, and if it cannot do that within `log.dir.failure.timeout.ms` (default 30 seconds) the broker shuts itself down. Replicas written to a bad directory raise `KafkaStorageException`, which clients see as a retriable error. Prevention is dull and effective: alert on disk usage well before 100 percent, size retention to the disk, and consider tiered storage (covered in [Kafka operations, security and sizing](#kops)) so old segments leave local disk.

**Network partition and split-brain.** A leader that cannot reach its followers stops advancing the high watermark for `acks=all` writes, because the ISR members are not fetching. After `replica.lag.time.max.ms` (default 30 seconds) it shrinks the ISR; if the ISR drops below `min.insync.replicas` its writes fail. Meanwhile the controller, on the majority side, elects a new leader with a higher epoch. When the old leader reconnects it learns the higher epoch, truncates its log to the point where it diverges and follows the new leader. Two leaders can never both commit, because a commit needs the ISR and a new ISR is only created by the controller.

> **Pitfall:** Disabling checks to "get writes flowing again" during an outage (lowering `min.insync.replicas` to 1, or enabling unclean election) trades an alert for silent data loss. Do it only as a conscious, time-boxed decision, and revert it.

> **Tip:** The three commands that answer "what is wrong right now" are `kafka-topics.sh --describe --under-replicated-partitions`, `--under-min-isr-partitions` and `--unavailable-partitions` (there is also `--at-min-isr-partitions`), each against a bootstrap server.

::: deeper
**Leader epochs and truncation.** Before leader epochs, a recovering replica truncated to its own high watermark, which could diverge from the new leader's log and corrupt replicas. KIP-101 replaced this: the follower asks the new leader for the end offset of its last known epoch and truncates exactly to that. Consumers can detect truncation too (KIP-320): a fetch carries the epoch the consumer last saw, and the broker answers with a divergence marker so the client resets to a valid position instead of reading wrong data. The mechanism is the same epoch idea that [Replication, ISR and failure](#krepl) develops.

**Eligible leader replicas (ELR).** Since Kafka 4.0 (KIP-966 part 1, on by default for new clusters from 4.1) the controller also records, per partition, the replicas that are not in the ISR but are known to hold every committed record. Because the high watermark cannot advance while the ISR is smaller than `min.insync.replicas`, such replicas are safe to elect. On a leader election the controller takes a member of the ISR first, then an unfenced ELR member, and last the last known leader if it is unfenced. `kafka-topics.sh --describe` now prints two more columns, `Elr` and `LastKnownElr`; with all replicas down, the 4.4.0 test printed `Leader: none  Replicas: 5,6,4  Isr:  Elr: 4,6  LastKnownElr: 4`. With ELR on, `min.insync.replicas` must be set at the cluster level (a broker-level value is removed), and changing it for a topic clears that topic's ELR state.

**Metrics that tell the story.**

| Metric (JMX) | Healthy value | Meaning when it moves |
|---|---|---|
| `UnderReplicatedPartitions` (`kafka.server:type=ReplicaManager`) | 0 | Some replica is behind or down |
| `UnderMinIsrPartitionCount` | 0 | Writes with `acks=all` are failing there |
| `OfflinePartitionsCount` (`kafka.controller:type=KafkaController`) | 0 | Partitions with no leader |
| `ActiveControllerCount` | 1 in total | 0 means no controller, more than 1 means a split |
| `IsrShrinksPerSec` / `IsrExpandsPerSec` | near 0 | Flapping means slow disks or network |

A spike of ISR shrinks followed by expands is the signature of a slow follower, not a dead one: the follower fell behind for `replica.lag.time.max.ms`, was removed, then caught up. Look at disk latency and network on that broker first.

> **Interview:** "A broker dies in a three-broker cluster with replication factor 3 and min.insync.replicas=2. Walk me through what the producer and consumer experience." Model answer: the controller stops getting the broker's heartbeats, fences it after the broker session timeout and elects new leaders from the ISR for the partitions it led. In that window clients get `NotLeaderOrFollowerException`, refresh metadata and retry, so producers see a short latency bump and nothing else, as long as `delivery.timeout.ms` is not exceeded. The ISR of each affected partition is now 2, which still satisfies the minimum, so `acks=all` writes continue and no acknowledged data is lost. Partitions are under-replicated until the broker returns; a second failure at that point would put partitions under min ISR and stop writes while keeping reads.
:::

::: check
?? With RF=3 and min.insync.replicas=2, what happens when one broker fails? Two?
One: leaders fail over to ISR members, no data is lost and writes continue. Two: affected partitions drop below min ISR, so acks=all writes fail with NotEnoughReplicasException while reads continue.

?? What makes split-brain (two leaders both committing) impossible?
A commit requires the ISR, and only the controller can change the ISR or elect a leader with a higher epoch; a stale leader that reconnects sees the higher epoch and truncates.

?? A broker has several log directories and one disk fails. What happens?
The broker marks that directory offline, partitions on it fail over to replicas on other brokers, and the rest of the broker keeps running; with a single directory the broker shuts down.
:::

::: resources
- Docs: [Kafka design: replication](https://kafka.apache.org/43/design/design/#replication) · leaders, ISR, high watermark and what "committed" means
- Docs: [Kafka operations: monitoring](https://kafka.apache.org/44/operations/monitoring/) · the JMX metrics for under-replicated, offline and controller state
- Spec: [KIP-101: Alter replication protocol to use leader epoch rather than high watermark for truncation](https://cwiki.apache.org/confluence/display/KAFKA/KIP-101+-+Alter+Replication+Protocol+to+use+Leader+Epoch+rather+than+High+Watermark+for+Truncation) · why epochs fix divergent logs
- Spec: [KIP-320: Allow fetchers to detect and handle log truncation](https://cwiki.apache.org/confluence/display/KAFKA/KIP-320%3A+Allow+fetchers+to+detect+and+handle+log+truncation) · the consumer-side check
- Spec: [KIP-112: Handle disk failure for JBOD](https://cwiki.apache.org/confluence/display/KAFKA/KIP-112%3A+Handle+disk+failure+for+JBOD) · offline log directories
:::

### Data loss and duplicate scenarios

::: plain
A bank teller writes your deposit in a notebook and says "done" before the copy in the vault is updated. If the teller then collapses, the notebook is gone and the vault never heard about it. You were told "done" and the money is missing. Each setting in this topic decides whether the teller must wait for the vault before saying "done".
:::

Loss and duplication are not random. Each has a specific recipe, and each recipe is closed by one setting. Knowing the recipes is the most reusable thing in this section, because interviewers ask it in many disguises.

**Recipe 1: `acks=1` and a leader crash.** With `acks=1` the leader acknowledges as soon as it has written the record to its own log. If it crashes before any follower fetched the record, a follower becomes leader without it, the old leader later truncates it, and the producer already believed it was delivered. Closed by `acks=all`.

**Recipe 2: `acks=all` with `min.insync.replicas=1`.** `acks=all` means "all replicas currently in the ISR". If the ISR has shrunk to the leader alone, the leader acknowledges alone, which is `acks=1` in disguise. Closed by `min.insync.replicas=2` with replication factor 3, so a write needs the leader and at least one follower.

**Recipe 3: unclean leader election.** When every ISR member is gone and `unclean.leader.election.enable=true`, an out-of-sync replica becomes leader. Every record it had not copied is lost, and consumers positioned beyond its end must reset. Closed by leaving it `false` (the default).

**Recipe 4: producer gives up.** A producer that exhausts `delivery.timeout.ms` fails the record to the callback. If the application ignores the failure (fire-and-forget `send()` with no callback check) the record is lost without any broker involvement. Closed by checking every result and failing loudly.

**Recipe 5: consumer commits before processing.** Committing the offset first and then processing is at-most-once: a crash between the two skips the record. Closed by committing after processing.

[[fig:kfail_loss]]

**Duplicates have their own recipes.**

| Recipe | Mechanism | Closed by |
|---|---|---|
| Producer retry without idempotence | The broker wrote the batch but the acknowledgement was lost, so the retry writes it again | `enable.idempotence=true` (default since 3.0) |
| Application re-send | The application restarts and re-sends what it was not sure about | Idempotent consumer or transactions |
| Commit after process, then crash | The record was processed but the offset was not committed, so it is read again | Idempotent processing, or transactions for Kafka-to-Kafka |
| Rebalance during processing | The partition moved while a batch was in flight; the new owner starts from the last commit | Commit on revoke, idempotent processing |
| Consumer group reset or offset reset | The committed offset was lost or reset to `earliest` | Monitoring, `auto.offset.reset=none` |

**Reordering.** Retries with more than one in-flight request per connection and idempotence off can reorder: batch 1 fails and is retried while batch 2 succeeds, so the log holds 2 then 1. With idempotence on, the broker tracks per-producer sequence numbers and keeps order for up to five in-flight requests, which is why the default of 5 is safe.

The safe baseline for a durable topic is therefore: replication factor 3, `min.insync.replicas=2`, `acks=all`, `enable.idempotence=true`, unclean election off, and a consumer that commits after processing and processes idempotently. Everything else in the section is about what to do when this baseline is under stress.

> **Pitfall:** `acks=all` alone is not a durability setting. Without `min.insync.replicas=2` it silently degrades to a single copy when followers fall out of the ISR.

::: deeper
**What the producer sequence check does.** An idempotent producer gets a producer id and an epoch from the broker and numbers every batch per partition. The broker keeps the last few sequence numbers per producer and partition. A repeat of a recent number is acknowledged without being written again; a number that skips ahead raises `OutOfOrderSequenceException`. After a long idle period, producer state may expire on the broker (`producer.id.expiration.ms`, default 86,400,000 ms, one day). An idempotent producer without a `transactional.id` recovers by itself from the resulting `UNKNOWN_PRODUCER_ID`: the client bumps its epoch, resets its sequence numbers and retries (see `TransactionManager.canRetry` in the 4.4.0 source). A transactional producer fails the batch with `UnknownProducerIdException` and the transaction must be aborted.

> **Interview:** "How would you configure Kafka so that an acknowledged record is never lost?" Model answer: replication factor 3 across racks, `min.insync.replicas=2`, producers with `acks=all` and idempotence on, unclean leader election off, and brokers that do not run with a single copy by accident. State the assumption: this survives the loss of one broker, not two simultaneous failures, and nothing protects against deleting the topic or retention removing data before a slow consumer reads it. Then add the consumer half: commit after processing and make processing idempotent.
:::

::: check
?? Why does acks=all with min.insync.replicas=1 still lose data?
If the ISR shrinks to the leader alone, the leader acknowledges alone, so one crash loses the record; min.insync.replicas=2 forces at least one follower to have it.

?? Name one cause of duplicates on the producer side and one on the consumer side.
Producer: a retry after a lost acknowledgement without idempotence. Consumer: commit after processing, then a crash before the commit lands.

?? What does unclean leader election trade, and what is the default?
Availability for durability: it lets an out-of-date replica lead and drops records it lacks. It is off by default.
:::

::: resources
- Docs: [Producer configs](https://kafka.apache.org/43/configuration/producer-configs/) · acks, retries, idempotence and in-flight settings with their defaults
- Docs: [Broker configs](https://kafka.apache.org/44/configuration/broker-configs/) · min.insync.replicas, unclean.leader.election.enable, retention
- Spec: [KIP-98: Exactly once delivery and transactional messaging](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · idempotent producer and sequence numbers
- Blog: [Kafka Inside Keystone Pipeline](https://netflixtechblog.com/kafka-inside-keystone-pipeline-dd5aeabaf6bb) · Netflix's account of running Kafka in its Keystone pipeline
:::

## Client errors

Clients are where cluster problems become visible, and where application bugs masquerade as cluster problems. The two topics below take the producer and the consumer in turn. For each exception the useful questions are always the same: is it retriable, who is at fault (cluster, client or data), and what does the fix cost.

### Producer errors

::: plain
Sending a record is like posting a parcel with a tracking number and a "deliver within two minutes or tell me" instruction. Most failures are the postal service re-routing (retry silently). Some are the parcel being too big for the slot (reject at once). A few are a second courier turning up with the same badge number, which means one of the two must stop (fencing).
:::

**The anatomy of a timeout.** A record sits in the producer's accumulator, travels in a request, and is acknowledged or fails. Several clocks run at once, and the error message tells you which one expired.

| Setting | Default | What it bounds |
|---|---|---|
| `max.block.ms` | 60000 | How long `send()` itself may block, waiting for metadata or for buffer space |
| `buffer.memory` | 33554432 (32 MiB) | Total memory for unsent batches |
| `request.timeout.ms` | 30000 | How long to wait for a response to one request before treating it as failed |
| `delivery.timeout.ms` | 120000 | Upper bound for the whole of `send()` to success or failure, including retries and time in the accumulator |
| `retries` | 2147483647 | Retry count; in practice `delivery.timeout.ms` is the real limit |
| `linger.ms` | 0 (Kafka 4.0 and later: 5) | How long a batch waits to fill |

The `delivery.timeout.ms` value must be at least `linger.ms + request.timeout.ms`: an explicitly configured smaller value makes the producer refuse to start, while with the default left in place the client raises the effective value to that sum and logs a warning. When the clock runs out, the callback receives `TimeoutException: Expiring N record(s) for topic-partition: X ms has passed since batch creation`. That message means the records were not acknowledged in the delivery budget, and it says nothing about *why*. Look for broker unavailability, a leader election that took longer than expected, a congested network or a broker so slow that requests queue. A different message comes from `max.block.ms`: `Topic X not present in metadata after 60000 ms.` (with an unreachable bootstrap address and `max.block.ms=3000` the 4.4.0 client printed exactly this; the same text appears when the topic does not exist and auto-creation is off, and other waits use `Failed to update metadata after N ms.`). `Failed to allocate N bytes within the configured max blocking time M ms` means `buffer.memory` is full: the producer is faster than the brokers.

**The errors, grouped by what they tell you.**

| Error | Meaning | Retriable | Action |
|---|---|---|---|
| `NotLeaderOrFollowerException` | Leadership moved | Yes, automatic | None; metadata is refreshed |
| `NotEnoughReplicasException` | ISR below `min.insync.replicas` before the write | Yes | Restore replicas; do not lower durability casually |
| `NotEnoughReplicasAfterAppendException` | Written to the leader, but the ISR fell below the minimum before it was acknowledged | Yes | Retry is safe only with idempotence on, since the record may already be in the log |
| `RecordTooLargeException` | Record or batch exceeds a size limit | No | Shrink the record, use the claim-check pattern or raise limits consistently |
| `OutOfOrderSequenceException` | Sequence gap for an idempotent producer | No | Idempotent-only producer: the client bumps its epoch and the instance may continue, with a risk of reordering. Transactional producer: fatal, close it. Either way, investigate possible loss |
| `ProducerFencedException` | A newer producer with the same `transactional.id` exists | No | Close this instance; it is a zombie |
| `InvalidProducerEpochException` | A request carries an old producer epoch, typically a zombie after a newer instance called `initTransactions()` | No | Stop the work; the Javadoc says to call `abortTransaction()`, which in the test ended in `ProducerFencedException`, so then close it |
| `TimeoutException` (delivery) | `delivery.timeout.ms` expired | No (already gave up) | Check broker health, then decide whether to re-send |

**`RecordTooLargeException` and the size limits.** A size error can come from two places that must agree: the producer's `max.request.size` (default 1048576) and the broker's `message.max.bytes` (default 1048588) or the topic's `max.message.bytes` override. Raising only one produces a confusing partial failure: the producer accepts the record, the broker rejects it. The third setting that looks related, `replica.fetch.max.bytes` (default 1048576), is a soft limit like the consumer fetch sizes: the first batch of a fetch is returned even when it is larger, so followers keep replicating a larger record without a change. On the consumer side, `max.partition.fetch.bytes` and `fetch.max.bytes` are soft limits in the same way. Tested on 4.4.0 with a 2,000,000-byte record: with the default `max.request.size` the client failed it (`larger than 1048576, which is the value of the max.request.size configuration`); with only the producer limit raised the broker rejected it (`The request included a message larger than the max message size the server will accept`); with the producer limit and the topic's `max.message.bytes=3000000` raised it was written with `acks=all` and the ISR stayed full with `replica.fetch.max.bytes` left at its default. The sound fix for large payloads is the claim-check pattern: store the blob in object storage (MinIO or any S3-compatible store) and send only its location. Raising limits to many megabytes hurts memory use, replication and latency for everybody on the topic.

> **Pitfall:** Setting `retries=0` or a tiny `delivery.timeout.ms` to "fail fast" turns every leader election into a lost record. Leader changes take seconds; the default two-minute budget exists to ride them out.

> **Tip:** Always attach a callback (or check the future) and count failures per exception class. A producer without error accounting hides every problem in this table.

::: deeper
**Zombie fencing.** In transactions, `initTransactions()` bumps the epoch for a `transactional.id`. A producer holding an older epoch is rejected. On 4.4.0 with the default transaction protocol, the zombie's `send` failed with `InvalidProducerEpochException` (`attempted to produce with an old epoch`), its `commitTransaction()` threw the same exception, and `abortTransaction()` then threw `ProducerFencedException`. Neither is retried; the zombie must stop, and since a newer instance owns the work the safe response is to close the producer (and, in a consumer-process-produce loop, stop processing). KIP-890 (server-side defense) hardens the same area against hanging transactions; the details are in [Transactions and delivery guarantees](#ktxn).

**`OutOfOrderSequenceException` in practice.** It means the broker saw sequence N+2 without N+1 for that producer and partition. Real causes are the broker having lost the previous batch (for example after an unclean election, since the new leader never saw it), or producer state that expired while the producer was idle. The producer cannot assume anything about what was written. The `OutOfOrderSequenceException` Javadoc says an idempotent-only producer can continue on the same instance, at the risk of reordering, while for a transactional producer it is fatal and the producer must be closed. The safe handling is to create a new producer and reconcile with the sink if loss matters.

> **Interview:** "Your producer logs 'Expiring 120 record(s) ... 120000 ms has passed since batch creation'. What do you check?" Model answer: this is the delivery timeout, so the records were buffered or in flight for the whole two minutes without an acknowledgement. First the broker side: was there a leader election, is the partition under min ISR (that would also give NotEnoughReplicas in the logs), are brokers saturated on disk or network? Then the client side: is `buffer.memory` full and is the sender thread starved, is `request.timeout.ms` too small for the load? I would not raise the timeout until I knew why requests stall, because a longer timeout hides a stalled partition, and I would make sure the failed records go to a retry path instead of being dropped.
:::

::: check
?? What is the difference between a delivery TimeoutException and a metadata TimeoutException?
Delivery: records were not acknowledged within delivery.timeout.ms (message starts with Expiring N record(s)). Metadata: send() blocked past max.block.ms waiting for metadata or buffer space, usually unreachable brokers or a missing topic.

?? A producer gets ProducerFencedException. Should it retry?
No. A newer instance with the same transactional.id took over; this instance is a zombie and must close.

?? Why must max.request.size and message.max.bytes be changed together, and why is replica.fetch.max.bytes not part of that?
The record must pass the producer's check and be accepted by the broker, so raising only one just moves the failure. Followers fetch with a soft limit (the first batch is returned even if it is larger), so replication keeps working.
:::

::: resources
- Docs: [Producer configs](https://kafka.apache.org/43/configuration/producer-configs/) · `delivery.timeout.ms`, `request.timeout.ms`, `max.block.ms`, `buffer.memory` and their relationships
- Docs: [Kafka Java client: exceptions](https://kafka.apache.org/44/javadoc/org/apache/kafka/common/errors/package-summary.html) · the full list of error classes
- Spec: [KIP-91: Provide intuitive user timeouts in the producer](https://cwiki.apache.org/confluence/display/KAFKA/KIP-91+Provide+Intuitive+User+Timeouts+in+The+Producer) · why `delivery.timeout.ms` exists
- Spec: [KIP-890: Transactions server-side defense](https://cwiki.apache.org/confluence/display/KAFKA/KIP-890%3A+Transactions+Server-Side+Defense) · hanging transactions and epoch bumps
:::

### Consumer problems

::: plain
A consumer in a group is a worker with a pager. The pager (heartbeat) tells the manager the worker is alive, and a clock-in rule (`poll()`) says the worker must report back regularly. If the worker takes too long over one task, the manager gives the work to someone else and the worker's late report is refused. If this keeps happening, the whole team spends its time reshuffling instead of working.
:::

**Two clocks keep a member in the group.** Heartbeats come from a background thread and are governed by `session.timeout.ms` (45000 since Kafka 3.0) and `heartbeat.interval.ms` (3000). Progress is governed by `max.poll.interval.ms` (300000): if `poll()` is not called within it, the client leaves the group, even though heartbeats are fine. [Consumers, groups and offsets](#kcons) explains why they are separate; here the interest is in what happens when the second one expires.

**`CommitFailedException`.** A consumer processes a batch slower than `max.poll.interval.ms`, so the coordinator removes it and reassigns its partitions. When it finally commits, the commit carries an old generation and is rejected with `CommitFailedException` (in a rebalance in progress, `RebalanceInProgressException`). Another consumer is already reading those records from the last committed offset, so they will be processed twice. Tested on 4.4.0: with the classic protocol, `commitSync()` after a pause longer than `max.poll.interval.ms` threw `CommitFailedException`; the same pause with `group.protocol=consumer` did not make the commit fail in that run, so the eviction behaviour described here is the classic protocol's. The fixes, in order of preference: process each batch faster (batch the database calls), lower `max.poll.records` (default 500) so each poll is smaller, raise `max.poll.interval.ms` to match the slowest honest batch, or move the work to a worker pool and keep calling `poll()` with the partitions paused.

[[fig:kfail_storm]]

**Rebalance storms.** A rebalance pauses consumption for the group (fully in the eager classic protocol). If it pauses long enough that a member's next `poll()` is late, that member is evicted, which triggers another rebalance, which pauses everyone again. A storm shows up as `Revoking previously assigned partitions` and `Attempt to heartbeat failed since group is rebalancing` in the logs, flat throughput, and lag that grows although nothing is "down". Causes are slow batches, long garbage collection pauses, a fleet restarting in turn, and autoscaling that adds and removes members every few minutes. Remedies: static membership (`group.instance.id`) with a session timeout longer than a restart, the cooperative sticky assignor or the KIP-848 protocol so only moved partitions pause, and a fast poll loop.

**`OffsetOutOfRangeException`.** The requested position no longer exists in the log: retention deleted old segments while the group was away, the topic was recreated, or an unclean election truncated the log. `auto.offset.reset` decides what happens: `latest` (default) skips to the end and loses the gap, `earliest` replays everything the log still has, `none` throws. With `none` the consumer fails visibly, which is the right choice when skipping data is unacceptable: on 4.4.0 it threw `OffsetOutOfRangeException` for a position past the log end and `NoOffsetForPartitionException` when the group had no committed offset, while `latest` moved the out-of-range position to the log end.

**Poison pills.** A record that always fails, either in deserialization (`RecordDeserializationException` in the Java client, a subclass of `SerializationException` that carries the partition and offset, as the 4.4.0 test showed with an `IntegerDeserializer` reading text bytes) or in processing, blocks its partition if the loop retries forever. The consumer cannot get past it: it neither commits nor skips. The right design is to catch the failure, publish the record and error context to a dead-letter topic, commit and continue. For deserialization failures specifically, either wrap the deserializer so it returns a marker for bad bytes, or catch the exception and `seek()` past the offset it reports.

**Lag growing without bound.** Compare the produce rate to the consume rate per partition (`kafka-consumer-groups.sh --describe --group <g>` shows current offset, log end offset and lag per partition). Then decide which of four causes applies: slow processing (a database call per record), too few consumers for the partitions (a group cannot use more consumers than partitions), skew (one hot partition carries most of the traffic), or constant rebalances. Fixes map one to one: batch external calls, add consumers up to the partition count and then add partitions, fix the key distribution, stabilise the group.

**Commit order decides the delivery guarantee.**

| Order | Crash between the two steps | Guarantee |
|---|---|---|
| Commit, then process | Record skipped | At-most-once |
| Process, then commit | Record processed again | At-least-once |
| Process and commit atomically (transaction or idempotent sink) | Nothing lost or repeated in effect | Exactly-once effect |

> **Pitfall:** `enable.auto.commit=true` commits on a timer inside `poll()`, independent of whether the records have been processed. A crash after the commit but before processing loses records; hand off to threads and it gets worse. For anything that matters, commit manually after processing.

::: deeper
> **Interview:** "Lag on one consumer group grows steadily after a deploy, but CPU on the consumers is low. What do you do?" Model answer: low CPU with growing lag means the consumers are waiting, not computing, so look for blocking calls (a database or HTTP call per record) and for rebalances (check the group's state and the logs for revocations). `kafka-consumer-groups.sh --describe` tells whether lag is on all partitions (slow processing or a group-wide pause) or one (a hot key or a stuck poison record). If poll intervals are close to `max.poll.interval.ms`, I would reduce `max.poll.records`, batch the downstream calls and make the group stable with static membership; only then add partitions, since that is hard to undo and does not help skew.
:::

::: check
?? A consumer logs CommitFailedException after a slow batch. What happened and what follows?
It exceeded max.poll.interval.ms, left the group, and its partitions were reassigned; another consumer reprocesses those records, so processing must be idempotent.

?? What does auto.offset.reset=none do and when do you want it?
It makes the consumer throw when there is no valid committed offset instead of silently jumping to earliest or latest. Use it when skipping or replaying data would be a business error.

?? Why can a rebalance storm keep going even when no process is down?
Each rebalance pauses processing, which makes the next poll late, which gets another member evicted and triggers another rebalance.
:::

::: resources
- Blog: [Error handling patterns in Kafka](https://www.confluent.io/blog/error-handling-patterns-in-kafka/) · Confluent on retries, dead-letter topics and consumer error handling
- Docs: [Consumer configs](https://kafka.apache.org/44/configuration/consumer-configs/) · `session.timeout.ms`, `max.poll.interval.ms`, `max.poll.records`, `auto.offset.reset`
- Docs: [Kafka Java client: exceptions](https://kafka.apache.org/44/javadoc/org/apache/kafka/common/errors/package-summary.html) · `RecordDeserializationException`, `OffsetOutOfRangeException` and others
- Spec: [KIP-62: Allow consumer to send heartbeats from a background thread](https://cwiki.apache.org/confluence/display/KAFKA/KIP-62%3A+Allow+consumer+to+send+heartbeats+from+a+background+thread) · why two clocks exist
- Spec: [KIP-848: The Next Generation of the Consumer Rebalance Protocol](https://cwiki.apache.org/confluence/display/KAFKA/KIP-848%3A+The+Next+Generation+of+the+Consumer+Rebalance+Protocol) · broker-side assignment, no global barrier
:::

## Recovery patterns and incidents

Fixing a single exception is not enough; a pipeline needs a designed answer to "what happens to the record that cannot be processed" and "what happens when two systems must change together". The first topic covers failing records and redelivery; the second covers consistency between a database and Kafka, key and ordering design, the log as a system of record, and three incidents worked end to end.

### Retries, dead letters, idempotent consumers and backpressure

::: plain
A sorting office has a main belt. A parcel with a smudged address is not allowed to stop the belt: it goes into a "try again after lunch" tray, and if it fails again, into a "needs a human" box with a note saying what was wrong. Meanwhile the belt keeps moving. The retry tray and the box are the retry topics and the dead-letter topic.
:::

[[fig:retryDlq]]

**Why blocking is the default problem.** Within a partition Kafka delivers in order, and a consumer that retries a failing record in place stops that partition, and everything behind it, for as long as the failure lasts. For a transient failure (a downstream service down for a minute) that may be acceptable. For a permanent one (a record that can never parse) it is an outage caused by one message. The design question is therefore whether to preserve order or to keep moving.

**Failure classes drive the design.**

| Failure | Example | Handling |
|---|---|---|
| Permanent, data-related | Malformed JSON, schema violation, missing mandatory field | Straight to the dead-letter topic; retrying cannot help |
| Transient, dependency-related | Database timeout, 503 from a service | Retry later, a limited number of times |
| Programming error | Null pointer in the handler | Stop the consumer or dead-letter, then fix and replay |
| Poison for the whole partition | A record that crashes the process every time | Dead-letter after N attempts, tracked by a counter in a header |

**Retry topics.** On a transient failure, publish the record to a retry topic such as `orders-retry-1m`, with the original key, value and a header holding the attempt count and the first failure time. A retry consumer reads it, waits until the delay has elapsed (by `pause()`-ing the partition until the record's timestamp plus the delay, then resuming), and tries again. After the last tier (`orders-retry-10m`) the record goes to `orders-dlq`. The main topic never blocks. The price is that a retried record loses its order relative to records processed meanwhile, and that every tier is a topic to size and monitor.

**The dead-letter topic is a queue for humans and tools.** Put the original record, the topic, partition and offset, the exception class and message, a stack trace summary and a timestamp in headers. Alert on its rate, not only its existence: a steady trickle is data quality, a sudden burst is a deployment bug. Provide a replay tool that reads the DLQ and re-publishes selected records to the main topic after the fix.

```python
for msg in consumer:                      # confluent-kafka style poll loop, simplified
    try:
        handle(msg)
    except TransientError:
        producer.produce("orders-retry-1m", msg.key(), msg.value(), headers=hdrs(msg, attempt + 1))
    except Exception as e:                 # permanent or unknown
        producer.produce("orders-dlq", msg.key(), msg.value(), headers=err_hdrs(msg, e))
    consumer.commit(msg)                   # commit only after the record has a home
```

**Idempotent consumers make redelivery harmless.** Every mechanism so far (retries, rebalances, DLQ replays) is at-least-once, so the handler must tolerate seeing a record twice. Two techniques cover most cases. First, an upsert keyed by a business key: writing "order 42 is shipped" twice has the same effect as once. Second, a dedupe table of processed message ids (or `topic-partition-offset`) written in the *same database transaction* as the effect, so the effect and the "I did this" mark succeed or fail together. A dedupe store needs a retention period at least as long as the longest possible redelivery window.

**Backpressure with `pause()` and `resume()`.** When a downstream system is slow, stop fetching rather than buffering unbounded data in memory. Call `pause(partitions)` and keep calling `poll()`: a paused consumer returns no records but still counts as alive, so it stays in the group and does not trigger a rebalance. When the downstream recovers, call `resume(partitions)`. Combined with a bounded in-memory queue between the poll thread and worker threads, this gives the consumer a hard limit on memory and latency.

> **Pitfall:** Pausing by *not calling* `poll()` looks like backpressure but breaks the liveness contract: after `max.poll.interval.ms` the consumer is evicted and the group rebalances. Pause means "call poll and get nothing", not "stop polling".

> **Tip:** Keep the DLQ record byte-identical to the original and put diagnostics in headers. A replay then needs no transformation, and the same schema registry subject still applies.

::: deeper
**What the commit means here.** The commit after publishing to a retry topic or DLQ is correct only if that publish was acknowledged. Use `acks=all`, flush or wait on the result, then commit, otherwise a crash in between loses the failed record twice over: it is neither in the retry topic nor re-read from the main topic. For stronger guarantees wrap "produce to retry topic and commit the offset" in a transaction ([Transactions and delivery guarantees](#ktxn)).

**Kafka Connect** has the same pattern built in: `errors.tolerance=all` skips failing records, `errors.deadletterqueue.topic.name` sends them to a DLQ topic, and `errors.deadletterqueue.context.headers.enable=true` adds the failure context in headers. This works for sink connectors; source connectors have no DLQ.

> **Interview:** "A single malformed message is blocking a partition. Describe the permanent fix." Model answer: in the short term, identify the offset from the exception (the deserialization exception carries the partition and offset), seek past it and save the bytes for analysis. The permanent fix is a consumer that separates failure types: permanent failures go to a dead-letter topic with the original record and diagnostic headers, transient ones go through retry topics with bounded attempts, and the offset is committed only after the record has a durable home. Pair that with an alert on DLQ rate, a replay tool and idempotent handlers, since replays and retries are at-least-once.
:::

::: check
?? How do you stop one bad record from blocking a partition?
Catch the failure, send the record with error context to a dead-letter topic, commit, and continue.

?? Why does a paused consumer keep calling poll()?
Polling is the liveness signal; without it the consumer exceeds max.poll.interval.ms and is evicted. A paused consumer polls but receives no records.

?? What price do retry topics have?
Retried records lose their order relative to others, and each retry tier is another topic to size and monitor.
:::

::: resources
- Blog: [Error handling patterns in Kafka](https://www.confluent.io/blog/error-handling-patterns-in-kafka/) · retry topics, dead-letter queues and when to stop the consumer
- Docs: [Kafka Connect: error handling and dead letter queues](https://kafka.apache.org/44/kafka-connect/user-guide/#error-reporting-in-connect) · the `errors.*` settings
- Docs: [Consumer configs](https://kafka.apache.org/44/configuration/consumer-configs/) · polling, commit and reset settings
- Repo: [apache/kafka consumer client](https://github.com/apache/kafka/tree/trunk/clients/src/main/java/org/apache/kafka/clients/consumer) · `KafkaConsumer.pause` and `resume`
:::

### Outbox, keys, ordering and incident walkthroughs

::: plain
Imagine a shop that must both update its stock book and phone the warehouse. If the phone call succeeds and the shop then burns down before writing the book, the two disagree. The outbox is a rule: first write both the stock change and a "to phone" note in the same book in one go, and have a clerk read the notes and make the calls. The calls may repeat, but they never go missing.
:::

[[fig:kfail_outbox]]

**The dual-write problem and the outbox.** A service that writes to its database and then to Kafka has no transaction spanning both. If it crashes between them, or Kafka is unavailable, the database and the topic disagree. Writing Kafka first has the mirror problem. The outbox pattern avoids it: in one database transaction the service writes the business change and a row in an `outbox` table. A separate process publishes the rows to Kafka and marks them done. The usual publisher is change data capture, for example Debezium reading the database's transaction log (Debezium ships an outbox event router for this), which avoids polling queries. Delivery to Kafka is at-least-once, so consumers must be idempotent, and the outbox row id doubles as the dedupe key. See the [Data Engineering design section](index.html#design) for the broader treatment of consistency between stores.

**Hot partitions and re-keying.** A key picks a partition by hashing, so one dominant key (one very large customer, a null-defaulted `"unknown"` key) sends most traffic to one partition: one broker disk, one consumer, rising lag on that partition only. Detect it by comparing per-partition produce rates and per-partition lag. Fixes:

| Fix | Effect | Cost |
|---|---|---|
| Add a sub-key (`customer-42:shard-3`) | Spreads the key over several partitions | Order only within a sub-key |
| Salt the key randomly for the hot key only | Even spread | No order for that key; consumers must re-aggregate |
| Custom partitioner | Dedicated partitions for known heavy keys | Code to maintain |

Adding partitions to the topic does not move existing keys' history, and changes where a key hashes for new records, which breaks per-key ordering across the change.

**Ordering designs.** Kafka orders per partition. A *global* order needs one partition, which caps throughput at one consumer and one broker's disk per topic. *Per-key* order needs the producer to send all records of an entity to one partition and the consumer to process one partition sequentially. Most systems only need the second, and the design question is what the key is: the entity whose events must be ordered (order id, account id), not an attribute that merely balances load. Combine this with idempotent producers and `max.in.flight.requests.per.connection` of at most 5, otherwise retries break the very order the key was chosen for.

**Event sourcing and CQRS.** With *event sourcing* the log of state changes is the system of record: current state is derived by folding events. With *CQRS* writes and reads use different models: services build their own read models by consuming the topic, and rebuild them by replaying from the start. Kafka suits this when retention is long or infinite (compaction keeps the latest value per key; tiered storage keeps full history cheaply). The failure modes are the ones in this section: a poison event blocks every read model that consumes it, a schema change breaks old events, and an accidental retention setting destroys the "source of truth". Treat retention on such topics like a database backup policy.

**Incident 1: writes failing with `NotEnoughReplicasException`.** `UnderMinIsrPartitionCount` is above 0 and one broker is down. A rolling upgrade restarted the next broker before the first had rejoined the ISR, so two of three replicas were gone. Bring the broker back, do not lower `min.insync.replicas`, and wait for `UnderReplicatedPartitions` to reach 0 between restarts in future.

**Incident 2: lag climbs after a deploy while CPU is low.** The logs are full of `Revoking previously assigned partitions`. The new version makes one HTTP call per record, so a batch takes longer than `max.poll.interval.ms` and members are evicted in a storm. Reduce `max.poll.records`, batch the calls, use static membership and alert on rebalance rate.

**Incident 3: lag on one partition only.** The consumer logs the same deserialization error at the same offset. A producer shipped an incompatible schema. Seek past (or dead-letter) the record, keep the bytes, enforce compatibility in the registry and add a DLQ path.

::: deeper
**A structured way to answer incident questions.** Interviewers reward order. State the symptom in the client's words (an exception name or a lag graph), name the first metric you open (under-min-ISR, offline partitions, rebalance rate, per-partition lag), give the cause as a mechanism rather than a guess, name the *safe* immediate action and what you would refuse to do (lower durability, enable unclean election, reset offsets without a plan), then the permanent fix and the alert that would have caught it.

> **Interview:** "How do you keep a database and Kafka consistent when a service must update both?" Model answer: do not dual-write. Use the outbox pattern: write the business change and an outbox row in one local transaction, and publish the outbox with change data capture such as Debezium so Kafka eventually receives every committed change. Delivery is at-least-once, so consumers deduplicate on the outbox id or are idempotent by design. If the source of truth is Kafka itself, the reverse also works: consume the topic and apply to the database idempotently or transactionally. Name the trade-off: eventual consistency between the two, with a small lag.
:::

::: check
?? Why is writing to a database and then to Kafka from one service risky, and what fixes it?
It is a dual write that can succeed on one side and fail on the other; the outbox pattern writes both changes in one database transaction and publishes via CDC.

?? One partition has all the lag while others are fine. Name two possible causes and the first check.
A hot key or a poison record stuck on that partition. Compare per-partition produce rates and look at the consumer log for a repeating error at one offset.

?? What does global ordering cost?
It requires a single partition, so throughput is limited to one broker's and one consumer's capacity; most systems need only per-key order.
:::

::: resources
- Blog: [Kafka Inside Keystone Pipeline](https://netflixtechblog.com/kafka-inside-keystone-pipeline-dd5aeabaf6bb) · Netflix's account of running Kafka in its Keystone pipeline
- Blog: [Error handling patterns in Kafka](https://www.confluent.io/blog/error-handling-patterns-in-kafka/) · retry and dead-letter patterns in practice
- Docs: [Debezium outbox event router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html) · CDC publishing of outbox rows
- Article: [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html) · the pattern and its trade-offs
- Docs: [Kafka design: replication](https://kafka.apache.org/43/design/design/#replication) · what survives a failure and what does not
:::

## Wrap-up

### Cheat sheet

| Situation | What to remember |
|---|---|
| One broker dies (RF=3, min ISR 2) | Leaders fail over from the ISR; clients retry `NotLeaderOrFollowerException`; no loss, writes continue |
| ISR below `min.insync.replicas` | `NotEnoughReplicasException` for `acks=all`; reads continue; restore replicas |
| All ISR members down | Partition offline; stays offline unless unclean election is enabled (loses data) |
| Controller dies (KRaft) | Another controller takes over in seconds; metadata is already replicated |
| Disk or log directory fails | Directory goes offline, partitions fail over; single-directory broker shuts down |
| Durable baseline | RF 3, `min.insync.replicas=2`, `acks=all`, idempotence on, unclean election off |
| `acks=1` loss | Leader acknowledges, crashes before followers copy; new leader lacks the record |
| `Expiring N record(s)` | `delivery.timeout.ms` (default 120000) expired; look at broker health first |
| `RecordTooLargeException` | Align `max.request.size` with `message.max.bytes` (or the topic's `max.message.bytes`); followers cope because fetch limits are soft; or claim-check |
| `OutOfOrderSequenceException` | Idempotent producer sequence gap; transactional producers must close, investigate loss |
| `ProducerFencedException`, `InvalidProducerEpochException` | Newer instance with same `transactional.id`; stop and close this one |
| `CommitFailedException` | Exceeded `max.poll.interval.ms`; partitions reassigned; records reprocessed |
| `OffsetOutOfRangeException` | Offset deleted by retention; `auto.offset.reset` decides, `none` fails loudly |
| Poison pill | Catch, publish to dead-letter topic with context headers, commit, continue |
| Commit order | Commit before process is at-most-once; after process is at-least-once |
| Dual write | Outbox table plus CDC; consumers idempotent |
| Hot partition | Sub-key or salt the hot key; accept weaker per-key order |
| Ordering | Global needs one partition; design for per-key order |

### Practice

::: try
**1. Predict the outcome.** A topic has RF=3, `min.insync.replicas=2`, producers use `acks=all`. Brokers 2 and 3 fail while broker 1 stays up and is the leader of partition 0. State what producers and consumers of partition 0 experience, then what changes if `min.insync.replicas` had been 1.
:::

?? Answer to 1
The ISR shrinks to broker 1 once the controller fences the two dead brokers, about `broker.session.timeout.ms` (9 seconds by default) after they stop heartbeating; `replica.lag.time.max.ms` (30 seconds by default) is the rule for followers that are alive but slow. Once it is below `min.insync.replicas=2`, producer writes fail with `NotEnoughReplicasException`, while consumers keep reading data up to the high watermark. With `min.insync.replicas=1`, writes would succeed and be acknowledged by broker 1 alone; if broker 1 then died and broker 2 came back with unclean election enabled, or if broker 1's disk was lost, those acknowledged records would be gone.

::: try
**2. Design a consumer.** Write the control flow (in words or pseudo-code) for a consumer that reads `orders`, calls a flaky inventory service, never blocks the partition, and never loses a record. Name the topics, headers, commit rule and what makes it safe on redelivery.
:::

?? A solution to 2
Poll a batch; for each record call the service. On success, write the result with an upsert keyed by order id. On a transient error, produce the record to `orders-retry-1m` with an `attempt` header and the original key; on a permanent error or after the last retry tier, produce it to `orders-dlq` with exception class, message, topic, partition and offset in headers. Wait for each produce to be acknowledged (`acks=all`), then commit the offset after the batch. Redelivery is safe because the write is an upsert; the DLQ is alerted on and has a replay tool.

::: try
**3. Diagnose from logs.** A service logs `CommitFailedException` every few minutes and `Revoking previously assigned partitions` right before it, lag is rising, CPU is 10 percent. The handler makes one REST call per record. Propose three changes in order and say what each fixes.
:::

?? A solution to 3
First lower `max.poll.records` or batch the REST calls so a poll cycle finishes well under `max.poll.interval.ms` (fixes the eviction at the cause). Second, enable static membership with `group.instance.id` and a session timeout above a restart, and switch to the cooperative sticky assignor so remaining rebalances pause only moved partitions (stops the storm from amplifying). Third, if processing must stay slow, hand records to a worker pool and `pause()` the partitions while calling `poll()`, so the consumer stays alive. Add an alert on rebalance rate and on lag that rises for consecutive intervals.

::: try
**4. Interview task.** A payment service writes to PostgreSQL and then publishes `PaymentCaptured` to Kafka. Twice a month the database has the payment and Kafka does not. Explain the cause, redesign the write path, and say what the consumers must now do.
:::

?? A solution to 4
The two writes are not atomic: a crash or a Kafka outage between them leaves the database ahead. Redesign with a transactional outbox: in one transaction update the payment and insert an outbox row (aggregate id, event type, payload); Debezium reads the database log and publishes the rows to Kafka with the aggregate id as the key, which preserves per-payment order. Delivery is at-least-once, so consumers must deduplicate by the event id or apply upserts. Alert on outbox rows older than a threshold, since that is the lag between commit and publish.

### What comes next

The next section, [Kafka source and sink in Spark](#sparkkafka), connects this world of offsets, failures and delivery semantics to Structured Streaming: how Spark reads and tracks offsets, what happens when a topic's data expires under a running query (`failOnDataLoss`) and how the Kafka sink behaves on retries and failures.
