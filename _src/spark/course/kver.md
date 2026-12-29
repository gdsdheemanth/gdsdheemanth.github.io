This section is for engineers who run Kafka today and need to place its features in time: which version introduced replication, the new consumer, exactly-once, cooperative rebalancing, KRaft, tiered storage, the new rebalance protocol and share groups, and what each change means for an upgrade. It assumes you have read the Kafka sections that teach the mechanisms: [replication and the ISR](#krepl), [consumers and groups](#kcons), [transactions and exactly-once](#ktxn), [storage and the log](#kstorage) and [operations](#kops). It stays a map: what arrived when, why, what to be careful about and where to read the detail. It follows the Spark equivalent, [Spark 4.x (2025 to now)](#v4), and the next section, [Testing PySpark code](#testing), returns to the Spark side.

**What you will be able to do afterwards**

- Place the headline Kafka features in the release that introduced them (0.8 replication, 0.9 security and the new consumer, 0.10 Streams and timestamps, 0.11 exactly-once, 2.4 rebalancing, 2.8 KRaft, 3.0 safe defaults, 3.3 KRaft production-ready, 3.6 tiered storage, 3.7 and 4.0 the new rebalance protocol, 4.x share groups) and say which problem each one solved.
- Explain the three generations of consumer rebalancing and why each one exists.
- Explain the path from ZooKeeper to KRaft and why 3.9 is the bridge release.
- Walk through an upgrade from 3.x to 4.x with a concrete checklist and say which defaults change under you.
- Answer "what changed between Kafka 0.8 and 4.x?" in two minutes.

**The mental model.** Kafka's history is a march from "fast but loose" to "strong and simple to run". Four themes recur. **Durability**: replication (0.8), then safe producer defaults (3.0). **Delivery guarantees**: idempotence and transactions (0.11), then cheaper exactly-once (2.5 and later) and a hardened transaction protocol (4.0). **Consumer stability**: the new consumer (0.9), cooperative rebalancing and static membership (2.4), broker-side assignment (KIP-848, 4.0), then queues (share groups, 4.2). **Operations**: ZooKeeper replaced by KRaft (2.8 early access, 3.3 production-ready, 4.0 only option) and storage decoupled from broker disks (tiered storage, 3.6 to 3.9). Every new mechanism arrived first as early access, then as a preview, then as production-ready, usually across two to four releases, so "introduced" and "ready to run in production" are different dates.

[[fig:kafkaTimeline]]

**A note on sources.** Every "release X introduced Y" statement here comes from the official upgrade notes on kafka.apache.org (the upgrade guide for each release), the release announcements, or the "released in" field of the KIP on the Kafka wiki. Where a KIP is mentioned, its number is given so you can read the design. The latest feature release at the time of writing is Kafka 4.4 (22 October 2026), with 4.3.x patch releases (4.3.2 on 23 October 2026) alongside it.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From a fast log to strong guarantees (0.8 to 0.11)

The first years of Kafka were about turning a fast log for LinkedIn activity data into something other companies could trust with money. Replication came first, because without it a broker failure lost data. Security and a modern consumer followed, and then the guarantees that make Kafka usable as a system of record: timestamps, idempotence and transactions.

The versions in this group are old, but interviewers still use them as vocabulary ("since 0.11 we have idempotent producers"), and many design choices you meet today (the `__consumer_offsets` topic, record batches, leader epochs) were made here. Read this group to understand why the later groups look the way they do.

### Origins, 0.8 replication and 0.9 security and the new consumer

::: plain
Kafka was built at LinkedIn around 2010 as a high-throughput log for activity data and then open-sourced through Apache. In its first form a partition lived on exactly one broker, like a single copy of a ledger kept in one drawer: fast, but if the drawer burned, the ledger was gone. Version 0.8 made photocopies in other drawers and agreed on who holds the master copy. Version 0.9 added locks on the drawers and a better way for several clerks to share the reading.
:::

**0.8 and intra-cluster replication.** Before 0.8 a topic partition existed on a single broker, so a broker failure lost its partitions and made them unavailable. Version 0.8 introduced replication inside the cluster: each partition has a leader and followers, followers fetch from the leader, and the set of followers that are caught up forms the in-sync replica set (ISR). A write acknowledged under `acks=all` is stored on every ISR member, and on leader failure a new leader is elected from the ISR. This is the model that [replication and the ISR](#krepl) teaches, and every later reliability feature builds on it. The same release line also gave topics a replication factor, which is why `replication.factor=3` is the standard advice today.

**0.9 and the new consumer.** The old consumer ("high-level consumer") talked to ZooKeeper for group membership (and for offsets, until 0.8.2 added the option of storing them in Kafka) and could not scale to many consumers because every rebalance ran through ZooKeeper watches. The new Java consumer in 0.9 moved group coordination to the brokers: one broker acts as the **group coordinator**, members send heartbeats to it, a member acts as the group leader and computes the assignment, and committed offsets are stored in an internal Kafka topic, `__consumer_offsets`, instead of ZooKeeper. This is the classic group protocol that [consumers and groups](#kcons) explains, and it was the only protocol until 4.0 added a second one.

**0.9 and security.** Before 0.9 any client that could reach a broker could read or write anything. The 0.9 release added encryption in transit with TLS, authentication with SASL, and authorization with ACLs (access control lists on topics, groups and clusters). It also added **quotas**, which let a broker throttle a client by produce or fetch rate so that one noisy application cannot starve the rest. Security and quotas are the reason multi-tenant Kafka clusters became possible; see [operations](#kops) for how they are managed today.

**0.9 and Kafka Connect.** Connect, the framework for moving data in and out of Kafka with pluggable source and sink connectors, also arrived in 0.9. It turned "write a custom producer for each database" into configuration, and it is the base for MirrorMaker 2 and, much later, exactly-once source connectors (3.3).

> **Tip:** When a question starts "since which version", say the feature, the version and the problem in one sentence: "0.8 added replication, so a broker failure no longer loses a partition". It sounds like understanding rather than memorisation.

> **Pitfall:** "Kafka 0.9 added exactly-once" is wrong, and so is "0.8 supports ACLs". Exactly-once is 0.11; security is 0.9. These two mix-ups are the most common in interviews.

::: deeper
**Why the broker-side coordinator mattered.** The old consumer made every member watch ZooKeeper paths and recompute assignment on each change, so a large group could trigger a storm of watches and a long, unstable rebalance. In the 0.9 design the work is divided: the coordinator tracks membership with heartbeats and a session timeout, and one member (the leader) runs the partition assignor locally. The brokers never need to understand an assignment strategy, which is why custom assignors are a client-side plug-in. This design is also the reason the eager rebalance (everyone stops, everyone rejoins) was so disruptive: the protocol had one round in which all members gave up all partitions. The next group traces how 2.4 and 4.0 changed that.

> **Interview:** "What did replication change in Kafka and what is the ISR?" Model answer: from 0.8 each partition has a leader and followers. The ISR is the set of replicas that are caught up within `replica.lag.time.max.ms`. With `acks=all` a write is acknowledged only after every ISR member has it, and with `min.insync.replicas` set the leader rejects writes when the ISR is too small, trading availability for durability. A new leader is chosen from the ISR, so no acknowledged write is lost unless unclean leader election is enabled.
:::

::: check
?? Which version introduced intra-cluster replication, and what was the consequence before it?
0.8; before it a partition lived on one broker, so a broker failure lost the partition's data and availability.

?? What moved from ZooKeeper to the brokers in the 0.9 consumer?
Group membership and coordination (the group coordinator) and offset storage (`__consumer_offsets`).

?? Name the three security features added in 0.9.
TLS encryption, SASL authentication and ACL authorization (plus client quotas in the same release).
:::

::: resources
- Docs: [Apache Kafka documentation: design and replication](https://kafka.apache.org/documentation/#replication) · the ISR and leader election model
- Docs: [Kafka security documentation](https://kafka.apache.org/documentation/#security) · TLS, SASL and ACLs
- Docs: [Kafka Improvement Proposals](https://cwiki.apache.org/confluence/display/KAFKA/Kafka+Improvement+Proposals) · KIP index with release versions
- Paper: [Kafka: a Distributed Messaging System for Log Processing](https://notes.stephenholiday.com/Kafka.pdf) · the original LinkedIn paper (NetDB 2011)
- Docs: [Kafka Connect documentation](https://kafka.apache.org/documentation/#connect) · the framework introduced in 0.9
:::

### 0.10 and 0.11: Streams, timestamps, idempotence and transactions

::: plain
Imagine a post office that at first just stamps parcels in the order they arrive. Version 0.10 added a date on every parcel and a small sorting machine anyone can bolt onto their own desk (Streams). Version 0.11 added a tracking number per sender so a re-sent parcel is recognised and discarded, and a way to hand over a whole bundle of parcels so that either all of them arrive or none do. That is idempotence and transactions.
:::

**0.10: message timestamps and Kafka Streams.** Version 0.10 added a timestamp to every message (KIP-32), set either by the producer (`CreateTime`) or by the broker on append (`LogAppendTime`) depending on `message.timestamp.type`. Timestamps made three things possible: retention based on the record timestamps instead of file modification times, time-based offset lookup (`offsetsForTimes`, which finds the first offset at or after a time), and event-time processing in stream processors. The same release introduced **Kafka Streams**, a stream processing library, not a cluster: you embed it in an ordinary Java application and it uses consumer groups for scaling and changelog topics for state. See [Kafka Streams](#kstreams) for how it works.

**0.11: idempotent producer.** Before 0.11 a producer retry after a timeout could write the same record twice, because the producer could not tell whether the first attempt had landed. The idempotent producer fixes this with a **producer id** (PID) assigned by the broker and a **sequence number** per partition. The broker keeps the last few sequence numbers per producer and partition and rejects duplicates, so retries are safe within one producer session. This gives exactly-once *writes* to a single partition for the life of that producer.

**0.11: transactions and exactly-once.** KIP-98 added transactions: a producer with a stable `transactional.id` writes to several partitions and commits consumed offsets (`sendOffsetsToTransaction`) in one atomic unit, coordinated by a **transaction coordinator** broker that logs state in the `__transaction_state` topic. Consumers using `isolation.level=read_committed` only see records of committed transactions, filtering aborted ones using control records and the last stable offset. This is the base of consume-transform-produce exactly-once, and of exactly-once in Kafka Streams. [Transactions and exactly-once](#ktxn) walks through the protocol step by step.

**0.11: record headers and message format v2.** Records gained **headers**, key-value metadata that travel with a record without being part of the payload (KIP-82), which is where trace ids and schema ids often live. The on-disk and on-wire format became **message format v2**, built around the *record batch*, with the batch carrying the producer id, epoch and base sequence needed for idempotence and transactions plus batch-level compression. Old formats v0 and v1 lived on for years and were only removed in 4.0.

**0.11: leader epochs.** KIP-101 added the **leader epoch**, a number incremented at every leader change, stored with the log. A follower that recovers asks the new leader for the end offset of its last epoch instead of truncating to the high watermark, which removes a class of divergence and data loss in the old protocol. See [replication and the ISR](#krepl).

> **Pitfall:** Idempotence alone is not exactly-once across a failure of the producer: a new producer instance gets a new PID and sequence space, so a replay after a crash can still duplicate. Transactions, with a stable `transactional.id` that fences zombies by epoch, are what extend the guarantee across restarts.

> **Tip:** The guarantees stack. `acks=all` gives durability, idempotence gives no duplicates from retries, transactions give atomic multi-partition writes plus offsets, and `read_committed` makes consumers honour them.

[[fig:kver_guarantees]]

::: deeper
**What the broker stores to deduplicate.** For each producer id and partition the broker keeps the sequence of recent batches (a window of the last five in-flight batches, matching the producer's `max.in.flight.requests.per.connection` limit of 5 for idempotence). A batch whose sequence is old is treated as a duplicate and acknowledged without being written again; a gap raises `OutOfOrderSequenceException`. This is why the idempotent producer needs `acks=all` and at most five in-flight requests per connection: relaxing either would break the ordering proof.

**Zombie fencing.** A `transactional.id` maps to one coordinator-held **producer epoch**. When a new producer calls `initTransactions` with the same id, the epoch is bumped and any old producer with a lower epoch is fenced (`ProducerFencedException`). This is how a restarted or partitioned worker is prevented from committing stale work. The cost in the first design was one producer per input partition in Streams, which later releases fixed (see the 2.x topic).

**Timestamps and retention.** With message format v1 and later, `log.retention.ms` is applied on the largest timestamp in a segment, so a producer with a wrong clock can keep a segment alive or make it expire early. Version 0.10.1 added a time index per segment, which is what makes `offsetsForTimes` an index lookup rather than a scan. Set `message.timestamp.type=LogAppendTime` on topics where producer clocks cannot be trusted.

> **Interview:** "How does Kafka give exactly-once?" Model answer: three layers. Idempotent producer (0.11): PID plus per-partition sequence number lets the broker drop retried duplicates. Transactions (0.11): a stable `transactional.id`, a coordinator and a transaction log make writes to many partitions and the consumer offset commit atomic; epochs fence zombies. Consumers use `read_committed` so aborted records are invisible. It is exactly-once for Kafka-to-Kafka processing; writing to an external system still needs an idempotent or transactional sink.
:::

::: check
?? Which version introduced exactly-once semantics, and which made idempotence the default?
0.11 introduced idempotence and transactions; 3.0 made idempotence and `acks=all` the default.

?? Why does idempotence not survive a producer restart?
The PID and sequence numbers belong to one producer session; a new instance gets a new PID. A stable `transactional.id` with epoch fencing is needed across restarts.

?? What does message format v2 change?
Records are grouped in record batches that carry the producer id, epoch, sequence and compression, and records can have headers.
:::

::: resources
- Spec: [KIP-98: Exactly Once Delivery and Transactional Messaging](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · the transactions design
- Spec: [KIP-32: Add timestamps to Kafka message](https://cwiki.apache.org/confluence/display/KAFKA/KIP-32+-+Add+timestamps+to+Kafka+message) · the 0.10 timestamp design
- Spec: [KIP-101: Alter Replication Protocol to use Leader Epoch rather than High Watermark for Truncation](https://cwiki.apache.org/confluence/display/KAFKA/KIP-101+-+Alter+Replication+Protocol+to+use+Leader+Epoch+rather+than+High+Watermark+for+Truncation) · leader epochs
- Blog: [Exactly-once Semantics are Possible: Here's How Kafka Does it](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/) · Confluent explanation of idempotence and transactions
- Docs: [Kafka Streams documentation](https://kafka.apache.org/documentation/streams/) · the library introduced in 0.10
:::

## Stability, safe defaults and a new control plane (1.x to 3.x)

After 0.11 the next release was 1.0, and from there Kafka stopped adding whole new subsystems every year and started removing the pain of running the old ones. Two kinds of pain dominated: consumer groups that stalled during rebalances, and a control plane that needed a second distributed system, ZooKeeper, next to every cluster. This group covers how each was addressed, and how the defaults were finally made safe.

The releases in this group are the ones senior interviews dwell on, because they explain the Kafka you operate today: why a rolling restart no longer freezes a group, why a new topic is safe from the first message, and why a three-node controller quorum replaced ZooKeeper.

### 2.4 to 2.6: cheaper rebalances and cheaper exactly-once

::: plain
A rebalance is the group re-dealing its cards. In the old way, every player put all cards on the table, waited, and then picked up a fresh hand, even if only one player left. Release 2.4 let players keep the cards that did not need to move (cooperative rebalancing) and gave each player a name tag so that stepping out for a minute did not trigger a new deal at all (static membership).
:::

**The problem with eager rebalancing.** In the classic protocol every rebalance is "stop the world": each member revokes all its partitions, rejoins, receives a new assignment and resumes. A group of 100 consumers with large state (Streams tasks, local caches) pays that cost every time one pod restarts. Kafka 2.4 delivered four changes that together attack it; see [consumers and groups](#kcons) for the mechanics.

- **Static membership (KIP-345).** A consumer sets a stable `group.instance.id`. If it disconnects and returns within `session.timeout.ms`, the coordinator treats it as the same member and keeps its assignment, with no rebalance on either the leave or the return. Rolling restarts of a deployment stop causing rebalances if the session timeout is longer than the restart time.
- **Incremental cooperative rebalancing (KIP-429).** A new assignor, `CooperativeStickyAssignor`, moves only the partitions that must move, in two rounds: first members give up the partitions that are leaving, then the freed partitions are handed to their new owners. Everyone else keeps processing throughout.
- **Follower fetching (KIP-392).** With `client.rack` set on the consumer and a rack-aware `replica.selector.class` on brokers, a consumer can fetch from the nearest replica instead of always the leader, which cuts cross-zone traffic cost. See [replication and the ISR](#krepl).
- **Sticky partitioner (KIP-480).** For records without a key, the producer sticks to one partition until a batch is full or `linger.ms` expires, instead of rotating partitions per record, which produces bigger batches and lower latency. Release 3.3 replaced it with a strictly uniform sticky partitioner (KIP-794) to fix skew under slow brokers, and 4.0 then removed the old `DefaultPartitioner` and `UniformStickyPartitioner` classes from the public API: the built-in behaviour is the default when no partitioner is set.

**2.5 and 2.6: scalable exactly-once.** The original transaction design (0.11) tied a transactional producer to the input partitions it read: Kafka Streams needed **one producer per task**, so a thread with many tasks held many producers, many connections and many transaction coordinator entries. KIP-447, delivered across 2.5 (brokers) and 2.6 (Streams), lets a producer commit offsets for a whole consumer group generation, so **one producer per stream thread** is enough. In Streams it is selected with `processing.guarantee=exactly_once_beta`, which needs brokers on 2.5 or newer and applies to Streams 2.6 to 2.8. In 3.0 the setting was renamed `exactly_once_v2` (KIP-732) and the older `exactly_once` was deprecated, so both names refer to the same lineage. Kafka 4.0 removed the old `exactly_once` mode, so `exactly_once_v2` is the one to use now. [Transactions and exactly-once](#ktxn) shows the full mechanism.

[[fig:kver_rebalance]]

> **Tip:** To use cooperative rebalancing on an existing group you must roll the change in two steps: first deploy consumers that list both `CooperativeStickyAssignor` and the old assignor in `partition.assignment.strategy`, then, once everyone is upgraded, remove the old one. Changing it in one step mixes protocols and fails.

> **Pitfall:** Static membership with a very long `session.timeout.ms` delays failure detection. If a member really dies, its partitions stay idle until the session times out, so choose the timeout as "longer than a restart, shorter than the lag you can tolerate".

::: deeper
**What "incremental" means in the protocol.** In the eager protocol, the JoinGroup response tells every member to drop everything. In cooperative mode, the first JoinGroup round carries each member's *current* ownership; the leader's assignor computes the target assignment but only revokes partitions whose owner changes; those members get a second rebalance round to release them; and then the freed partitions are assigned. The price is up to two rounds instead of one, the gain is that unchanged partitions never stop. The work lives in `ConsumerCoordinator` and the `ConsumerPartitionAssignor` interface on the client side, which is why a server upgrade was not required.

> **Interview:** "Our consumer group rebalances every time we deploy. What do you change?" Model answer: first check why: deployments, slow processing exceeding `max.poll.interval.ms`, or session timeouts. For deploys, set `group.instance.id` per pod and a session timeout longer than a pod restart so the coordinator keeps the assignment (KIP-345). Switch to `CooperativeStickyAssignor` so any remaining rebalance only moves the partitions that must move (KIP-429), with the two-step rolling change. If the cluster is on 4.0 or later, consider `group.protocol=consumer` (KIP-848), where assignment is incremental by design.
:::

::: check
?? What did Kafka 2.4 contribute to consumer stability?
Static membership and incremental cooperative rebalancing (plus follower fetching and the sticky partitioner).

?? What does KIP-447 change for Streams and how is it configured?
One transactional producer per stream thread instead of per task; `exactly_once_beta` in Streams 2.6 to 2.8 (with brokers on 2.5 or newer), renamed `exactly_once_v2` in 3.0 (KIP-732).

?? Why must you roll a switch to the cooperative assignor in two steps?
Members with different assignors cannot agree on one protocol; first list both assignors, then remove the eager one.
:::

::: resources
- Spec: [KIP-345: Static Membership](https://cwiki.apache.org/confluence/display/KAFKA/KIP-345%3A+Introduce+static+membership+protocol+to+reduce+consumer+rebalances) · stable member ids
- Spec: [KIP-429: Incremental Cooperative Rebalancing](https://cwiki.apache.org/confluence/display/KAFKA/KIP-429%3A+Kafka+Consumer+Incremental+Rebalance+Protocol) · the two-round protocol
- Spec: [KIP-447: Producer scalability for exactly once semantics](https://cwiki.apache.org/confluence/display/KAFKA/KIP-447%3A+Producer+scalability+for+exactly+once+semantics) · one producer per thread
- Blog: [Incremental Cooperative Rebalancing in Apache Kafka](https://www.confluent.io/blog/cooperative-rebalancing-in-kafka-streams-consumer-ksqldb/) · Confluent explanation
- Docs: [Consumer configs](https://kafka.apache.org/documentation/#consumerconfigs) · defaults for session, heartbeat and poll settings
:::

### KRaft, safe defaults and tiered storage (2.8 to 3.9)

::: plain
For ten years Kafka brokers needed a second system, ZooKeeper, to remember who is in charge and what topics exist, like a company that had to rent an outside office just to keep its org chart. KRaft moves the org chart inside Kafka itself, kept by a small elected committee of controllers using the same log-based design Kafka already uses for data. Tiered storage does the same for old data: it keeps the recent days on the brokers' own disks and moves older segments to cheap remote storage.
:::

**2.8 to 3.3: KRaft.** KIP-500 proposed removing ZooKeeper by storing cluster metadata in a Kafka topic, `__cluster_metadata`, replicated with the **KRaft** consensus protocol (a Raft variant) among a set of **controller** nodes. Release 2.8 shipped KRaft as **early access**: you could run a cluster without ZooKeeper but it was not supported for production. Release 3.3 declared KRaft **production-ready for new clusters** (KIP-833). Migration of existing ZooKeeper clusters came later through a dual-write migration mode, which is why "new clusters" was the careful wording. The benefits are concrete: metadata changes are an ordered log that brokers replay, controller failover is fast because standby controllers already hold the metadata, and the design removes the ZooKeeper metadata-loading bottleneck on controller failover. Operations are covered in [operations](#kops).

**3.0: safe producer defaults.** Before 3.0 the producer default was `acks=1` and idempotence off, so out of the box a retry could duplicate and a leader crash right after an acknowledgement could lose data. KIP-679 made **`acks=all` and `enable.idempotence=true` the defaults**, with the effect that a new producer is both durable (with a sensible `min.insync.replicas`) and free of retry duplicates. Release 3.0 also renamed Streams' `exactly_once_beta` to `exactly_once_v2` (KIP-732).

**3.3: other additions.** The same release carried the strictly uniform sticky partitioner (KIP-794) and exactly-once source connectors (KIP-618), so a Connect source connector can write records and its source offsets atomically instead of at-least-once.

**3.6 to 3.9: tiered storage.** KIP-405 introduced **tiered storage**: a topic with `remote.storage.enable=true` keeps only recent segments on local disks (set by `local.retention.ms`) and copies closed segments to a remote store through a plug-in interface (`RemoteStorageManager` and `RemoteLogMetadataManager`). Consumers read recent data locally and older data from remote storage transparently. It arrived as **early access in 3.6** and was declared **production-ready in 3.9**. The benefit is that long retention no longer requires adding brokers for disk, and broker replacement is quicker because there is less local data to copy. Details of segments and retention are in [storage and the log](#kstorage).

**3.7: the new rebalance protocol, early access.** KIP-848, a rewrite of the consumer group protocol with broker-side assignment, shipped as early access in 3.7. It became generally available in 4.0 (see the next topic).

**3.9: the bridge.** Kafka 3.9 was the last release to support ZooKeeper, and it is the recommended bridge: a ZooKeeper cluster is migrated to KRaft on 3.x, and only then upgraded to 4.0.

[[fig:kver_path]]

> **Pitfall:** "KRaft is production-ready since 3.3" applies to **new** clusters. Migrating a running ZooKeeper cluster uses the migration process documented for 3.x and requires being on a release that supports it; skip it and a direct jump to 4.0 is refused.

> **Tip:** Even after tiered storage, keep `local.retention` generous enough that most consumers never touch the remote tier; remote reads have much higher latency than local ones.

::: deeper
**What the controller quorum does.** In KRaft the active controller is the leader of the single-partition `__cluster_metadata` log. Every topic creation, leader change or ISR change is a record in it, committed by a majority of voters. Brokers are observers that fetch the log and apply it to their local metadata cache, so a broker restart replays a snapshot plus the tail instead of asking a controller for everything. Nodes run in a `process.roles` mode of `broker`, `controller` or both (combined mode, only sensible for small or development clusters).

**Tiered storage constraints.** Compacted topics are not supported by tiered storage, and it needs a plug-in implementation for your remote store (an S3-compatible store such as MinIO, HDFS or a cloud bucket). Check the current documentation for limits before planning a migration. The upgrade guide for 4.3.2 also records a critical tiered-storage fix (KAFKA-20732) for size-based retention after a leader election, which is a good argument for staying on the latest patch release of your line.

> **Interview:** "Why did Kafka remove ZooKeeper and how was it done safely?" Model answer: ZooKeeper was a second system to deploy, secure and size, it made controller failover slow because a new controller had to load all metadata, and it capped partition counts. KIP-500 stored metadata in a Raft-replicated Kafka log, which makes metadata changes an ordered stream brokers can replay. It rolled out through early access (2.8), production-ready for new clusters (3.3), a migration mode for existing clusters, 3.9 as the last ZooKeeper release and finally 4.0 as KRaft-only, so no cluster was forced to jump in one release.
:::

::: check
?? Which release made KRaft production-ready, and for which clusters?
3.3 (KIP-833), for new clusters; existing ZooKeeper clusters migrate on 3.x.

?? What changed in 3.0 for a producer that sets no configs?
`acks=all` and `enable.idempotence=true` became the defaults (KIP-679).

?? When did tiered storage arrive and when was it production-ready?
Early access in 3.6, production-ready in 3.9.
:::

::: resources
- Spec: [KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum](https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum) · the KRaft proposal
- Spec: [KIP-679: Producer will enable the strongest delivery guarantee by default](https://cwiki.apache.org/confluence/display/KAFKA/KIP-679%3A+Producer+will+enable+the+strongest+delivery+guarantee+by+default) · safe defaults
- Spec: [KIP-405: Kafka Tiered Storage](https://cwiki.apache.org/confluence/display/KAFKA/KIP-405%3A+Kafka+Tiered+Storage) · the tiered storage design
- Docs: [Kafka documentation: KRaft](https://kafka.apache.org/documentation/#kraft) · running and migrating KRaft clusters
- Docs: [Kafka documentation: tiered storage](https://kafka.apache.org/documentation/#tiered_storage) · configuration and limits
:::

## Kafka 4.x: one control plane, new protocols, queues

Kafka 4.0 is the first major release since 3.0 and the first built on one deliberate idea: finish the migrations that 3.x started, then remove the old paths. ZooKeeper, the oldest message formats and the oldest protocol versions all go, and the new consumer protocol and share groups take over the roles that the 0.9-era design could not fill. The releases after 4.0 are smaller, and mostly move early-access features to production-ready.

### 4.0 to 4.4 and the upgrade path

::: plain
Releases 3.x added the new rooms (KRaft, the new rebalance protocol, tiered storage) beside the old ones. Release 4.0 is the day the old rooms are locked: ZooKeeper is gone, ancient clients stop connecting, and the new consumer protocol is switched on. Releases 4.1 to 4.4 then furnish the new rooms: queues, a Streams rebalance protocol and operational polish.
:::

**4.0 (18 March 2025).** The upgrade guide and release announcement list the following headline changes.

- **KRaft only.** ZooKeeper mode is removed. Brokers upgrading to 4.0 must already run in KRaft mode, with software and metadata versions at least 3.3.x; clusters still on ZooKeeper must be migrated to KRaft first, and for clusters in KRaft mode older than 3.3.x the guide recommends upgrading to 3.9.x first.
- **KIP-848 GA.** The next-generation consumer rebalance protocol is generally available and is enabled on the server when the upgrade to 4.0 is finalized. Clients opt in with `group.protocol=consumer`. Once consumer groups use it, the cluster can only be downgraded to 3.4.1 or newer. A new group coordinator implementation ships with 4.0.
- **Share groups, early access.** Queues for Kafka (KIP-932) appear as early access.
- **Eligible Leader Replicas** (KIP-966 part 1): the controller tracks replicas that are outside the ISR but safe to elect without data loss, narrowing the cases where a partition goes offline. It is available in 4.0 but off by default (feature `eligible.leader.replicas.version`), and on by default on new clusters from 4.1.
- **Transactions server-side defense (KIP-890).** The producer epoch is bumped on every transaction when 4.0 clients are used, which closes a gap in which a delayed message from an earlier transaction could be accepted into a later one. It is enabled when the upgrade is finalized. See [transactions and exactly-once](#ktxn).
- **Java baselines.** Brokers, Connect and tools need Java 17; clients and Streams need Java 11. Scala 2.12 support is removed and logging moves from Log4j to Log4j2.
- **Removals.** Old protocol API versions (clients, including Connect and Streams, must be 2.1 or newer, and so must the brokers that new clients talk to), `log.message.format.version` and the old message formats v0 and v1, MirrorMaker 1 (use MirrorMaker 2), and many long-deprecated APIs such as `poll(long)` on the consumer.
- **New defaults (KIP-1030).** `linger.ms` goes from 0 to 5 ms, `num.recovery.threads.per.data.dir` from 1 to 2, `message.timestamp.after.max.ms` from `Long.MAX` to one hour, and the minimum `segment.bytes` becomes 1 MB. 

**4.1 (4 September 2025).** Share groups reach **preview**. The Streams rebalance protocol (KIP-1071), which extends KIP-848's broker-side assignment to Kafka Streams tasks, is **early access** and disabled by default. Transaction error handling becomes more consistent (KIP-1050), plugin metrics are added (KIP-877) and OAuth gains the jwt-bearer grant. The release notes also warn of a critical Streams memory leak in 4.1.0 (KAFKA-19748) fixed in 4.1.1, so go directly to 4.1.1 or later.

**4.2 (17 February 2026).** **Share groups are production-ready.** A share group lets many consumers cooperatively consume from the same topic without each partition being owned by exactly one member, with per-record acknowledgement and delivery-attempt counting, so Kafka can serve queue-like work (more consumers than partitions, a slow record retried without blocking others). Acknowledgements gain RENEW (KIP-1222) and lag metrics. The **Streams rebalance protocol** becomes production-ready for its core feature set, and Streams gains **dead letter queues** (KIP-1034). Java 25 is supported. Clusters with fewer than three brokers must set `share.coordinator.state.topic.replication.factor` and `share.coordinator.state.topic.min.isr` to 1 before using share groups, because the internal `__share_group_state` topic otherwise asks for three replicas (on a one-broker 4.4.0 test, auto-creation failed with `INVALID_REPLICATION_FACTOR` until both were set).

**4.3 (22 May 2026).** Operational polish and tiering. Cordoned log directories (KIP-1066) let you stop new partitions being placed on a disk that is being drained. A new dynamic broker config `follower.fetch.last.tiered.offset.enable` (default false) lets a fresh follower of a tiered-storage topic skip to the earliest offset not yet uploaded instead of re-fetching what is already remote (KIP-1023). Share groups get more configs (`share.delivery.count.limit`, `share.partition.max.record.locks`, `share.renew.acknowledge.enable`). Streams adds opt-in headers-aware state stores through `dsl.store.format`. OAuth client assertions are supported. `group.coordinator.rebalance.protocols` is deprecated and will be removed in 5.0, where protocols will be controlled only by feature versions (KIP-1237), and `kafka-streams-scala` is deprecated. Patch releases such as 4.3.2 carry fixes for critical Streams and tiered storage bugs, so run the newest patch of your line.

**4.4 (22 October 2026).** The release announcement counts 25 KIPs. Notable items from it and the 4.4 upgrade guide: dead-letter queues for share groups (KIP-1191, active once the `share.version` feature is upgraded to 2), static membership for the Streams rebalance protocol (KAFKA-20169, which needs brokers and clients on 4.4), delayed upload for tiered storage through `remote.copy.lag.ms` and `remote.copy.lag.bytes` (KIP-1241), unregistering KRaft controllers (KIP-1312), deprecation of `broker.id` in favour of `node.id` (KIP-1232), and `kafka-cluster.sh api-versions` replacing `kafka-broker-api-versions.sh` (KIP-1220). The upgrade rules are unchanged: KRaft only, software and metadata at least 3.3.x, finalize with `kafka-features.sh upgrade --release-version 4.4`.

| Release | Date | Headline |
|---|---|---|
| 4.0 | 18 Mar 2025 | KRaft only, KIP-848 GA, share groups early access, KIP-890, `linger.ms=5` |
| 4.1 | 4 Sep 2025 | Share groups preview, Streams rebalance protocol early access |
| 4.2 | 17 Feb 2026 | Share groups production-ready, Streams protocol production-ready (core), DLQs |
| 4.3 | 22 May 2026 | Cordoned log dirs, tiered follower fetch, more share group configs |
| 4.4 | 22 Oct 2026 | Share group DLQs, Streams protocol static membership, delayed tiered upload, `broker.id` deprecated |

**Upgrade checklist from 3.x.**

1. Be on KRaft at 3.3 or newer. If still on ZooKeeper, migrate on 3.9 first; there is no ZooKeeper path inside 4.x.
2. Upgrade clients first to 2.1 or newer, then check no code uses removed APIs or `log.message.format.version`.
3. Roll the brokers one at a time, verify behaviour, then finalize with `kafka-features.sh upgrade --release-version 4.x`. Finalizing is what turns on KIP-848 and KIP-890, and metadata downgrade is not supported across versions with metadata changes (the guide states this per release).
4. Review defaults: with `linger.ms=5` producers that relied on the default now batch slightly more and add up to 5 ms latency; check latency-sensitive paths. See [producers](#kprod).
5. Move consumers to `group.protocol=consumer` per group, and test session and heartbeat behaviour, which become broker-side group settings.

[[fig:kver_eras]]

> **Pitfall:** Unfinalized upgrades look fine but leave the new features off. If KIP-848 or KIP-890 "does nothing" after an upgrade, check the finalized feature level with `kafka-features.sh describe`.

::: deeper
**KIP-848 in one paragraph.** The group coordinator now runs the assignor on the broker. Each consumer sends a heartbeat that includes its subscription and current ownership; the coordinator replies with the target assignment for that member, revoking partitions one member at a time and assigning them only after the previous owner has acknowledged release. There is no group-wide barrier, no JoinGroup and SyncGroup, and no leader member, so a rebalance affects only the members whose partitions move. Session timeout and heartbeat interval become broker-side group configs rather than client settings. It was early access in 3.7 and GA in 4.0. The classic protocol still works. 4.3 deprecates the broker config `group.coordinator.rebalance.protocols` (KIP-1237), because in 5.0 protocols will be controlled only by feature versions (`group.version`, `streams.version`, `share.version`), so plan to move.

**Share groups versus consumer groups.** A consumer group gives each partition to one member and tracks one committed offset per partition, so parallelism is bounded by partition count and one slow record blocks everything behind it. A share group lets any member read any record in the share-partition: the broker acquires a batch for a consumer under a lock, the consumer acknowledges each record (accept, release or reject), and unacknowledged records return after the lock timeout, with a delivery count limit before a record is archived. Ordering across records is therefore not guaranteed. State lives in the internal `__share_group_state` topic.

> **Interview:** "We are on Kafka 3.6 with ZooKeeper. What is the path to 4.3?" Model answer: first upgrade to 3.9, the last release with ZooKeeper support, via a rolling upgrade. Run the ZooKeeper to KRaft migration on 3.9 using a controller quorum and the dual-write migration mode, then finalize and remove ZooKeeper. Upgrade clients to at least 2.1 and remove uses of removed APIs and formats. Then roll brokers to 4.3, finalize with `kafka-features.sh`, and move consumer groups to `group.protocol=consumer` gradually. Verify defaults like `linger.ms`, and stay on the latest 4.3 patch.
:::

::: check
?? Can you upgrade a ZooKeeper-based 3.6 cluster directly to 4.0?
No; migrate to KRaft on a 3.x release (3.9 is the last with ZooKeeper support) first, then upgrade to 4.0.

?? When did share groups become production-ready?
Kafka 4.2 (early access in 4.0, preview in 4.1).

?? Which producer default changed in 4.0?
`linger.ms` changed from 0 to 5 ms (KIP-1030).
:::

::: resources
- Blog: [Apache Kafka 4.0.0 release announcement](https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/) · official
- Blog: [Apache Kafka 4.2.0 release announcement](https://kafka.apache.org/blog/2026/02/17/apache-kafka-4.2.0-release-announcement/) · official
- Blog: [Apache Kafka 4.3.0 release announcement](https://kafka.apache.org/blog/2026/05/22/apache-kafka-4.3.0-release-announcement/) · official
- Blog: [Apache Kafka 4.4.0 release announcement](https://kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement/) · official, 25 KIPs
- Docs: [Kafka upgrade guide](https://kafka.apache.org/documentation/#upgrade) · per-release notes and upgrade steps
- Spec: [KIP-848: The Next Generation of the Consumer Rebalance Protocol](https://cwiki.apache.org/confluence/display/KAFKA/KIP-848%3A+The+Next+Generation+of+the+Consumer+Rebalance+Protocol) · broker-side assignment
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · share groups
:::

## Wrap-up

### Cheat sheet

| Version | Feature | Why it matters |
|---|---|---|
| 0.8 | Intra-cluster replication | A broker failure no longer loses a partition |
| 0.9 | New consumer, Connect, TLS/SASL/ACLs, quotas | Broker-coordinated groups, security, integration |
| 0.10 | Kafka Streams, timestamps | Library stream processing, time-based lookup |
| 0.11 | Idempotence, transactions, headers, format v2 | Exactly-once, leader epochs |
| 2.4 | Static membership, cooperative rebalancing, follower fetching, sticky partitioner | Fewer, cheaper rebalances |
| 2.5 to 2.6 | KIP-447 (brokers 2.5, Streams `exactly_once_beta` 2.6) | One producer per Streams thread |
| 2.8 | KRaft early access | First ZooKeeper-free clusters |
| 3.0 | `acks=all` and idempotence by default; `exactly_once_v2` | Safe defaults |
| 3.3 | KRaft production-ready (new clusters), uniform sticky partitioner, exactly-once source connectors | Production KRaft |
| 3.6 | Tiered storage early access | Retention beyond broker disks |
| 3.7 | KIP-848 early access | Broker-side assignment preview |
| 3.9 | Tiered storage production-ready, last ZooKeeper release | The bridge release |
| 4.0 | KRaft only, KIP-848 GA, KIP-890, old formats removed, `linger.ms=5` | The major cleanup |
| 4.1 | Share groups preview, Streams protocol early access | Queues arrive |
| 4.2 | Share groups production-ready, Streams protocol GA (core), DLQs | Kafka as a queue |
| 4.3 | Cordoned log dirs, tiered follower fetch | Operations polish |
| 4.4 | Share group DLQs, delayed tiered upload, Streams static membership | Queues and tiering mature |

### Practice

::: try
**1. Map the timeline.** Without looking back, write the release in which each of these first appeared: idempotent producer, static membership, KRaft early access, `acks=all` default, tiered storage production-ready, share groups production-ready.
:::
?? Answer to 1
0.11, 2.4, 2.8, 3.0, 3.9, 4.2.

::: try
**2. Plan an upgrade.** A cluster runs Kafka 3.5 on ZooKeeper with Java 11 brokers and some 1.x consumers. List the ordered steps to reach 4.3.
:::
?? A solution to 2
Upgrade brokers to 3.9 (rolling, Java 11 is fine there), migrate to KRaft on 3.9 and finalize, upgrade the 1.x clients to 2.1 or newer, move brokers to Java 17, roll brokers to 4.3, finalize with `kafka-features.sh upgrade --release-version 4.3`, and review changed defaults such as `linger.ms`.

::: try
**3. Production task.** Consumers in a group of 40 pods rebalance on every deployment and lag spikes for minutes. Propose three changes on a 3.8 cluster and one extra on 4.3, in order of effort.
:::
?? A solution to 3
On 3.8: set `group.instance.id` and a session timeout longer than a pod restart (KIP-345); switch to `CooperativeStickyAssignor` with the two-step roll (KIP-429); check `max.poll.interval.ms` against the slowest batch. On 4.3: move the group to `group.protocol=consumer` (KIP-848).

::: try
**4. Explain a default.** A team says latency rose by a few milliseconds after upgrading to 4.0 without touching producer configs. What changed and what do you do?
:::
?? Answer to 4
`linger.ms` default went from 0 to 5 ms (KIP-1030), trading a few ms for larger batches. For a latency-critical producer set `linger.ms=0` explicitly; otherwise keep the default.

### What comes next

The next section, [Testing PySpark code](#testing), returns to the Spark side of the course and shows how to unit-test transformations and streaming logic without a cluster. The Kafka mechanisms behind the releases above are taught in [replication](#krepl), [consumers](#kcons), [transactions](#ktxn), [storage](#kstorage) and [operations](#kops).
