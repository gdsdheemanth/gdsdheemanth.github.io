This section is for engineers who have used Kafka as a black box (a topic you write to and a consumer you read from) and who now need to draw the whole cluster on a whiteboard and explain, step by step, how one record gets from a producer to a consumer and what survives when a broker dies. It assumes the streaming ideas from [Structured Streaming basics](#ssbasics) (offsets and progress) and [Fault tolerance and recovery](#ft) (checkpoints and replay), because Kafka is the source and sink those sections lean on. It is the first section of the Apache Kafka part and everything later (storage, producers, consumers, delivery guarantees, operations) builds on the model below. The material targets Kafka 4.x, which runs only in KRaft mode: there is no ZooKeeper anywhere in this section.

**What you will be able to do afterwards**

- Explain the log abstraction and why Kafka is a retained, replayable log rather than a queue, and say exactly what ordering Kafka does and does not guarantee.
- Draw a cluster with brokers, partition leaders and followers, the in-sync replica set and the high watermark, and trace one record through produce, replicate, commit and fetch.
- Describe how consumer groups divide partitions, where progress is stored, and what changes with the new consumer group protocol (KIP-848) and share groups (KIP-932).
- Explain KRaft: the controller quorum, the `__cluster_metadata` log, how brokers learn about changes and what the failure of a controller means.
- Choose between the delete and compact cleanup policies, name the defaults that matter, and compare Kafka with RabbitMQ, SQS, Pulsar and Kinesis for a given workload.

**The mental model.** Kafka is a distributed commit log. A topic is split into partitions, and a partition is a single ordered, append-only sequence of records with consecutive numbers called offsets. A producer appends to the end of one partition, chosen by the record key. Several brokers hold copies of every partition; one copy, the leader, takes all reads and writes and the others (followers) copy it. A consumer is just a reader that remembers a position, an offset, in each partition it reads, and a consumer group is a set of readers that split the partitions between them. Records stay until retention removes them, whether or not anyone has read them. A small quorum of controllers keeps the cluster metadata (which broker leads which partition) in its own Raft-replicated log. Every later topic is a refinement of this picture.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The data model

Before any cluster appears, Kafka is a data structure and a few rules about who may touch it. The two topics below define that structure (log, topic, partition, offset, and the ordering promise that falls out of it) and then the actors around it: the record format, producers and the consumer groups that read it.

### The log, topics, partitions and offsets

::: plain
Picture a ledger book where entries are only ever added at the bottom and each line is numbered. Nobody erases or edits a line, and any reader can keep a finger on the line they last read and come back later. A topic is a whole shelf of such ledgers, one per partition, so many clerks can add and read in parallel. The numbering is only meaningful inside one ledger: line 42 of ledger 3 and line 42 of ledger 5 are unrelated entries.
:::

[[fig:kLog]]

**Why a log.** A log has the simplest possible write path: append at the end. Appends are sequential disk writes, which are fast on both spinning disks and SSDs, and the operating system page cache turns reads of recent data into memory reads. A log is also immutable, so any number of readers can read the same data at different positions without locks or copies. Jay Kreps' essay on the log (linked below) makes this argument: a log is a universal integration primitive, the point where many systems agree on one ordered history of events. The original 2011 Kafka paper (also linked) describes the log-per-partition design that Kafka built on it.

**The vocabulary.**

| Term | Meaning |
|---|---|
| Record | One entry in a log: key, value, headers, timestamp. Also called a message or event. |
| Topic | A named stream such as `orders`. A logical grouping, not a physical file. |
| Partition | One ordered log. A topic has one or more. The unit of parallelism, replication and ordering. |
| Offset | The sequential position of a record inside one partition. Never reused, never changed. |
| Segment | A file chunk of a partition on disk. Retention deletes whole segments. |

[[fig:kLogConsumer]]

**Ordering is per partition.** Kafka orders the records of one partition and nothing else. A topic with 12 partitions has 12 independent histories, and a consumer that reads all of them sees an interleaving that the cluster does not define. Two consequences follow. First, if events for one entity must be processed in order (all changes of one customer, all state transitions of one order), they must go to one partition, which is what the key is for. Second, the partition count caps the parallelism of a consumer group: a group can usefully have at most as many active consumers as there are partitions.

**Partition choice.** With a key, the producer's default partitioner computes `toPositive(murmur2(keyBytes)) % numPartitions` (the sign bit is masked off so the result is never negative). Records with the same key land in the same partition as long as the partition count does not change. Increasing a topic's partitions later changes the mapping for existing keys: new records for a key may go to a different partition than its old ones, and ordering for that key is broken across the change. For keyless records the default partitioner fills a batch for one partition before moving to the next (sticky partitioning, KIP-480 and its refinement KIP-794), which gives bigger batches than round-robin per record.

> **Pitfall:** Choose the partition count with growth in mind and treat it as nearly permanent. Adding partitions breaks the key-to-partition mapping, and Kafka cannot reduce a topic's partition count at all. A common sizing method is to take the target throughput divided by the measured throughput of one partition or one consumer, take the larger, and add headroom; tens to low hundreds of partitions per topic is typical.

**On disk.** A partition is a directory of segment files. Each segment is named by the offset of its first record and holds a `.log` file (the records), an `.index` file (offset to file position) and a `.timeindex` file (timestamp to offset). Only the newest segment, the active segment, receives appends. A segment is closed and a new one started when it reaches `segment.bytes` (default 1 GiB) or is older than `segment.ms` (default 7 days). The next section, [Storage internals and performance design](#kstorage), goes through this layout and why it is fast.

::: deeper
**Offsets, positions and three numbers.** A consumer tracks its position as the offset of the next record to read. Three offsets describe a partition: the log start offset (the earliest record still retained, which moves forward as retention deletes segments), the log end offset (the offset the next appended record will get) and, for consumers, the last stable offset and high watermark, which limit what may be read (see the replication topic). Asking for an offset below the log start offset or above the end raises an out-of-range error, and the consumer then follows `auto.offset.reset` (`latest` by default, or `earliest`, or `none` to raise an error).

**Records are stored in batches.** The wire and disk format (record batch version 2) groups records into a batch with one header holding the base offset, the producer id, producer epoch, base sequence number (used for idempotence and transactions), attributes (compression codec, timestamp type, transactional flag) and CRC. Each record inside stores only deltas for offset and timestamp, plus key, value and headers. Compression is applied to the whole batch, so larger batches compress better, and the broker normally stores and serves the batch as it received it without decompressing.

**Why not one giant partition?** A single partition has one leader, so its write and read throughput is limited to one broker's disk and network, and only one consumer of a group can read it. Too many partitions has costs too: more open file handles, more replication requests, more time for a leader election when a broker fails, and more metadata for the controller. Metadata scalability was a motivation for KRaft (see below).

> **Interview:** "Does Kafka guarantee message ordering?" A senior answer: only within a single partition, and only for the records a single producer sends in order. With the default producer settings (idempotence on, up to 5 in-flight requests) the broker keeps per-partition order even across retries. Across partitions there is no order. To process one entity in order, key by that entity so its events share a partition, never change the partition count of a keyed topic casually, and be aware that a consumer group processes partitions concurrently so cross-key order is not preserved either.
:::

::: check
?? Why can a consumer group not use more active consumers than the topic has partitions?
Within a group each partition is assigned to exactly one consumer, so extra consumers would have no partition to read and sit idle.

?? Two records have offset 500 in different partitions of the same topic. Are they related?
No. Offsets are numbered per partition, so only the pair (topic, partition, offset) identifies a record.

?? What happens to key ordering if you raise a topic from 6 to 12 partitions?
The default partitioner maps a key with `hash % numPartitions`, so keys can move to a different partition. New records for a key may go to a new partition while old ones stay, and ordering for that key is no longer preserved.
:::

::: resources
- Docs: [Kafka introduction](https://kafka.apache.org/43/getting-started/introduction/) · official, topics, partitions, producers and consumers in one page
- Book: [I Heart Logs](https://www.oreilly.com/library/view/i-heart-logs/9781491909379/) · Jay Kreps, the essay "The Log" expanded into a book
- Paper: [Kafka: a Distributed Messaging System for Log Processing](https://notes.stephenholiday.com/Kafka.pdf) · original 2011 paper
- Blog: [Kafka in a Nutshell](https://sookocheff.com/post/kafka/kafka-in-a-nutshell/) · Kevin Sookocheff
- Docs: [Topic configs](https://kafka.apache.org/43/configuration/topic-configs/) · defaults for retention, segments and cleanup
- Spec: [KIP-480: Sticky Partitioner](https://cwiki.apache.org/confluence/display/KAFKA/KIP-480%3A+Sticky+Partitioner) · why keyless records fill a batch per partition
:::

### Records, producers and consumer groups

::: plain
A record is a labelled envelope: the key is the address line, the value is the letter, headers are stamps on the outside, and the timestamp says when it was written. Producers are people dropping envelopes into one mailbox (a partition) chosen by the address line. Consumers are readers. If several readers share a reading list (a consumer group) they divide the mailboxes between them, so each mailbox has one reader at a time; a different team with its own list gets a full copy of everything.
:::

**The record.** A record has four parts. The **key** is optional bytes; it drives partition choice and is the identity used by log compaction. The **value** is the payload, usually Avro, Protobuf or JSON bytes (Kafka itself does not interpret it; a schema registry is a separate service). **Headers** are optional key-value pairs of metadata, such as a trace id or schema version, that travel with the record without being part of the payload. The **timestamp** is either the producer's `CreateTime` or the broker's `LogAppendTime`, chosen per topic by `message.timestamp.type` (default `CreateTime`). Event-time processing downstream, for example in [Event time, watermarks and windows](#eventtime), starts from this timestamp or from a field in the value.

**Producers.** A producer batches records per partition and sends a batch to that partition's leader. Batching is controlled by `batch.size` (default 16384 bytes) and `linger.ms` (how long to wait for a batch to fill); `compression.type` compresses a whole batch. Two settings decide safety. `acks` says how many replicas must confirm: `0` (do not wait), `1` (leader only) or `all` (every in-sync replica). Since Kafka 3.0 the producer defaults are `acks=all` and `enable.idempotence=true`, which makes retries safe and keeps per-partition order. Idempotence gives each batch a producer id and sequence number so the broker discards duplicates caused by a retry. The next sections go into producer internals and end-to-end delivery semantics; here it is enough to know that the producer, not the broker, picks the partition.

**Consumers pull.** Consumers fetch from the leader of each assigned partition, sending the offset they want and receiving a batch, with long polling when no data is ready. Pull has three advantages the Kafka design document calls out: a slow consumer cannot be overwhelmed by a fast producer, it simply falls behind and catches up, consumers choose their own position and so can rewind to replay, and fetching large batches is efficient.

**Consumer groups.** Every consumer has a `group.id`. The consumers sharing one id form a group, and the group divides the topic's partitions among its members so that each partition is read by exactly one member at a time. Different groups are independent: each receives every record and has its own position. That is how one `orders` topic feeds a billing service, a fraud detector and a data lake loader at once.

[[fig:kbasics_groups]]

**Where progress lives.** A consumer commits the offset of the next record it wants into the internal topic `__consumer_offsets`, keyed by (group, topic, partition). The topic is compacted, so only the latest commit per key is kept, and by default it has 50 partitions (`offsets.topic.num.partitions`) and replication factor 3. A broker acts as the **group coordinator** for each group (the leader of the `__consumer_offsets` partition that group id hashes to). After a restart, or after a partition moves to another consumer, the new reader asks for the committed offset and continues from it. Committed offsets of a group with no members are kept for 7 days by default (`offsets.retention.minutes`).

**Rebalancing.** When members join or leave, partitions are reassigned. With the classic protocol (`group.protocol=classic`), every member stops, sends its subscription, one member (the group leader) computes the assignment, and everyone resumes: a "stop the world" barrier. Heartbeats (`heartbeat.interval.ms`, `session.timeout.ms`) detect dead members, and `max.poll.interval.ms` detects a consumer that is alive but not polling. Cooperative assignors reduce the pause by moving only the partitions that must move.

> **Tip:** A consumer that spends longer than `max.poll.interval.ms` between `poll()` calls (default 5 minutes) is removed from the group and its partitions are rebalanced. Slow downstream calls inside the poll loop are the usual cause; cap `max.poll.records` or move the slow work off the polling thread.

::: deeper
**The new consumer protocol (KIP-848).** Kafka 4.0 made the next generation of the consumer group protocol generally available. With `group.protocol=consumer` on the client, the assignment is computed by the group coordinator on the broker, not by a client leader; members heartbeat to the coordinator and receive only their incremental changes, so there is no group-wide barrier and a member joining does not stop the others. Session timeout and heartbeat interval become broker-side group settings. The Kafka 4.0 upgrade notes say the protocol is enabled on the server once the upgrade to 4.0 is finalized, and that once groups use it the cluster can only be downgraded to 3.4.1 or newer. Clients opt in; the classic protocol keeps working.

**Share groups (KIP-932, "Queues for Kafka").** A consumer group gives each partition to one consumer. A **share group** lets many consumers read the same partitions concurrently. The broker hands records out with an acquisition lock and the consumer acknowledges each record (accept, release for redelivery, or reject), with a limit on delivery attempts. This gives queue semantics (work sharing, per-record acknowledgement, more consumers than partitions) on top of the same log, at the price of losing per-partition ordering guarantees. The Kafka upgrade notes describe it as a preview in 4.1 and production-ready in 4.2. The ordinary consumer group remains the right choice when order per key matters.

**Classic assignors.** `RangeAssignor`, `RoundRobinAssignor`, `StickyAssignor` and `CooperativeStickyAssignor` decide who gets what. Sticky variants keep existing assignments stable across rebalances. With the new protocol the broker-side assignors replace them.

**Static membership.** Setting `group.instance.id` makes a member's identity survive a restart within `session.timeout.ms`, so a rolling restart does not trigger a rebalance for each pod. This matters on Kubernetes.

> **Interview:** "A consumer group is lagging and adding consumers did not help. Why?" A strong answer: first check the partition count; with 8 partitions, the 9th consumer is idle. Then check whether lag is concentrated on a few partitions (hot key or skewed key distribution), whether rebalances keep interrupting processing (look at member churn, `max.poll.interval.ms`, long GC pauses), and whether the consumer's processing time per record, not Kafka, is the limit. Fixes are different for each: more partitions plus re-keying, static membership and the new protocol, or parallelising processing inside the consumer.
:::

::: check
?? Who chooses the partition for a record, the producer or the broker?
The producer, using the key (default `murmur2(key) % numPartitions`) or its sticky logic for keyless records. The broker only appends to the partition it receives.

?? Where does a consumer group store its progress, and what happens to it after restart?
As committed offsets in the compacted internal topic `__consumer_offsets`, keyed by group, topic and partition. After restart the consumer fetches the committed offset and resumes there; if none exists, `auto.offset.reset` decides.

?? How does a share group differ from a consumer group?
A consumer group assigns each partition to one consumer and acknowledges by offset. A share group lets several consumers read the same partition with per-record acknowledgement and redelivery, trading per-partition order for queue-style scaling.
:::

::: resources
- Docs: [Kafka design: consumers and message delivery](https://kafka.apache.org/43/design/design/) · pull model, group assignment, offsets
- Docs: [Producer configs](https://kafka.apache.org/43/configuration/producer-configs/) · acks, idempotence, batching
- Blog: [Kafka deep dive: partitions, consumer groups and exactly-once](https://datavidhya.com/learn/de-system-design/technology-deep-dives/kafka-deep-dive/) · DataVidhya, interview-oriented
- Spec: [KIP-848: The Next Generation of the Consumer Rebalance Protocol](https://cwiki.apache.org/confluence/display/KAFKA/KIP-848%3A+The+Next+Generation+of+the+Consumer+Rebalance+Protocol) · broker-side assignment
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · share groups
- Docs: [Upgrade notes](https://kafka.apache.org/43/getting-started/upgrade/) · release status of KIP-848 and KIP-932
:::

## The cluster

A single log is easy. The difficulty is keeping it available and consistent when machines fail. The next two topics cover the two replicated pieces of a Kafka cluster: the data plane (brokers holding replicated partitions, and the path a record takes through them) and the control plane (the KRaft controllers that decide which broker leads what).

### Brokers, replication and the path of a record

::: plain
A broker is a storage server. For safety, every ledger from the earlier analogy is photocopied onto two or three servers. One copy is the master: all new lines go to it first, and the other copies keep catching up by reading from it. A line counts as officially written only when all the copies that are keeping up have it. If the server holding the master burns down, one of the up-to-date copies is promoted.
:::

[[fig:kafkaArch]]

**Brokers and the cluster.** A Kafka cluster is a set of brokers, each a JVM process with a numeric `node.id` that stores partition replicas on local disks and serves client requests. Brokers are mostly interchangeable. A client starts with a **bootstrap server** list (`bootstrap.servers`, two or three addresses are enough), connects to any of them and sends a metadata request. The reply lists every broker (using its `advertised.listeners` address) and, for each partition of the requested topics, the leader and replicas. The client then opens connections directly to partition leaders. When leadership moves, the next request fails with a retriable error such as `NOT_LEADER_OR_FOLLOWER`, the client refreshes its metadata and retries.

**Replication.** Each partition has a **replication factor**: the number of copies. One replica is the **leader**; the others are **followers** on different brokers. Producers and consumers talk only to the leader (the exception is follower fetching, below). Followers run a fetcher that works exactly like a consumer: they fetch from the leader and append to their own log. Leadership is spread across brokers so load is balanced, and the broker setting `auto.leader.rebalance.enable` (on by default) moves leadership back to the preferred replica, the first one in the replica list, after failures. The broker-level default `default.replication.factor` is 1, so production topics must be created with 3 explicitly or through that setting.

**The in-sync replica set.** The leader tracks which followers are caught up. This set, the **ISR**, always includes the leader. A follower is dropped from the ISR if it has not fetched up to the leader's log end within `replica.lag.time.max.ms` (30 seconds by default), and rejoins when it catches up. The ISR is stored in cluster metadata.

**The commit point.** A record is **committed** when every replica in the ISR has it. The offset up to which records are committed is the **high watermark** (HW). Consumers may read only up to the high watermark, so no consumer ever sees a record that could vanish in a leader change. In Kafka 4.x the high watermark also stops advancing while the ISR is smaller than `min.insync.replicas` (the "strict min ISR" rule from the eligible-leader-replicas design), so records written to a lone leader in that state stay invisible to consumers until the ISR recovers. Meanwhile a record's journey is: the producer sends a batch to the leader, the leader appends it, followers fetch it, the leader advances the high watermark, and (with `acks=all`) the leader acknowledges the producer.

[[fig:kbasics_path]]

**The durability triangle.** Three settings work together.

| Setting | Where | What it controls |
|---|---|---|
| `acks=all` | producer | Wait until the ISR has the record (default since 3.0) |
| `min.insync.replicas` | topic, or cluster-wide default (1) | Minimum ISR size for an `acks=all` write to succeed; below it the producer gets `NOT_ENOUGH_REPLICAS` |
| replication factor | topic | How many copies exist at all |

The classic production choice is replication factor 3, `min.insync.replicas=2` and `acks=all`: a write survives the loss of any one broker, and if two brokers are lost the topic stops accepting writes instead of acknowledging data that sits on one machine. With the default `min.insync.replicas=1`, `acks=all` degrades to "leader only" when followers lag, which is a silent durability hole.

**Leader failure.** When a leader's broker fails, the active controller chooses a new leader from the ISR, publishes the change in the metadata log, and brokers and clients learn of it. Because the new leader was in the ISR it has every committed record. If no ISR member is available, `unclean.leader.election.enable` (default `false`) decides: with `false`, the partition stays offline until an in-sync replica returns (consistency over availability); with `true`, an out-of-sync replica may lead, which restores availability but can lose committed records. Since Kafka 4.0 a replica in the **eligible leader replica** (ELR) set, one that left the ISR but is known to hold every committed record, can also be elected, which the replication section explains.

```text
$ kafka-topics.sh --bootstrap-server broker1:9092 --describe --topic orders
Topic: orders  TopicId: W_FIej4KQQ67zX1pKZjBYA  PartitionCount: 4  ReplicationFactor: 3  Configs: min.insync.replicas=1
  Topic: orders  Partition: 0  Leader: 3  Replicas: 3,1,2  Isr: 3,1,2  Elr:  LastKnownElr:
  Topic: orders  Partition: 1  Leader: 1  Replicas: 1,2,3  Isr: 1,2  Elr:  LastKnownElr:
```

This output comes from a local three-broker Kafka 4.4.0 cluster, with columns separated by tabs in the real output (spaces here) and partitions 2 and 3 left out. Broker 3 had been stopped, so partition 1 lost broker 3 from its ISR. With `min.insync.replicas=2` writes to that partition still succeed, with 3 they would fail. The `Elr` and `LastKnownElr` columns (eligible leader replicas) are empty until the ISR falls below `min.insync.replicas`.

::: deeper
**Leader epochs and truncation.** Each leadership term has a **leader epoch**, stored with the records. A follower that was behind or ahead when leadership changed asks the new leader for the end offset of its last epoch and truncates its log to match, so replicas converge without losing committed data. This replaced truncation by high watermark alone, which could lose or diverge data in rare failure sequences (KIP-101).

**Follower fetching.** By default consumers read from the leader, which can mean cross-zone traffic. With KIP-392, a consumer sets `client.rack` and the brokers set `broker.rack` and `replica.selector.class=org.apache.kafka.common.replica.RackAwareReplicaSelector`, so the consumer reads from a replica in its own rack or zone. The consumer still sees only committed data.

**Rack awareness for placement.** `broker.rack` also makes the controller spread a partition's replicas over racks or zones, so the loss of a whole zone does not take out all copies.

**Transactions and the last stable offset.** For consumers with `isolation.level=read_committed` (default `read_uncommitted`), reads are limited to the last stable offset, which is the high watermark or the earliest still-open transaction, whichever is lower.

**Failure modes to recognise.** Under-replicated partitions (ISR smaller than the replica list) are the main health signal and point to a slow or dead broker, a network fault or a saturated disk. Offline partitions (no leader) mean clients get errors. A flapping ISR (members repeatedly dropping out and rejoining) usually means follower fetch is too slow for the produce rate or garbage collection pauses exceed the lag limit.

> **Interview:** "Producer uses acks=all. Can data still be lost?" A senior answer: yes, if `min.insync.replicas` is 1 and the ISR has shrunk to the leader alone, then `acks=all` means only the leader has it, and the leader's loss loses the record. Also yes if unclean leader election is enabled, or if the replicas share a failure domain. With replication factor 3, `min.insync.replicas=2`, `acks=all`, idempotence on and `unclean.leader.election.enable=false`, an acknowledged record survives any single broker failure. Durability is bounded by flush behaviour too: Kafka relies on replication rather than fsync per write, so a simultaneous power loss of all replicas can lose recent data.
:::

::: check
?? What is the high watermark and why does it matter to consumers?
It is the offset up to which all in-sync replicas have the data. Consumers read only below it, so they never see records that could be lost in a leader change.

?? With replication factor 3, `acks=all` and the default `min.insync.replicas=1`, two followers fall out of the ISR. What does an acknowledged write guarantee?
Only that the leader has it. The ISR is the leader alone, so `acks=all` is satisfied by one copy and loss of that broker loses the record.

?? Why does `unclean.leader.election.enable=false` favour consistency?
The controller will only elect a leader from the ISR, so the leader has all committed records. If the ISR is empty the partition waits instead of electing a lagging replica that would lose them.
:::

::: resources
- Docs: [Kafka design: replication](https://kafka.apache.org/43/design/design/) · ISR, commit point and leader election
- Repo: [Kafka source: ReplicaManager and Partition](https://github.com/apache/kafka) · `kafka.server.ReplicaManager`, `kafka.cluster.Partition`
- Spec: [KIP-392: Allow consumers to fetch from closest replica](https://cwiki.apache.org/confluence/display/KAFKA/KIP-392%3A+Allow+consumers+to+fetch+from+closest+replica) · follower fetching
- Docs: [Topic configs](https://kafka.apache.org/43/configuration/topic-configs/) · min.insync.replicas and unclean.leader.election.enable
- Blog: [Kafka in a Nutshell](https://sookocheff.com/post/kafka/kafka-in-a-nutshell/) · replication walkthrough
:::

### KRaft: the controller quorum and the metadata log

::: plain
Somebody has to keep the master address book: which topics exist, which server holds the master copy of each ledger, who is allowed to do what. Early Kafka kept that book in a separate service (ZooKeeper). KRaft puts it inside Kafka: a small committee of three or five servers keeps one shared minute book, agrees on every new entry by majority vote, and one chair writes. Everyone else just reads the minutes.
:::

**What the controllers do.** The metadata of a cluster (topics, partition assignments, leaders and ISRs, broker registrations, configs, ACLs, quotas, feature versions) is a single ordered stream of metadata records. In KRaft mode that stream is stored in an internal log, the `__cluster_metadata` topic (a single partition), and replicated among a set of **controllers** using a Raft-based protocol (KIP-595). The voters elect one **active controller**; it is the only one that appends to the log, for example when a broker registers, a topic is created, or a partition leader must change. The other voters replicate the log and are ready to take over. A majority of voters must acknowledge a record before it is committed, so a quorum of 3 tolerates 1 failed controller and a quorum of 5 tolerates 2.

**How brokers participate.** Brokers are not voters. Each broker registers with the active controller, sends heartbeats (a broker missing heartbeats past `broker.session.timeout.ms` is treated as offline) and fetches the metadata log, keeping an up-to-date in-memory metadata cache. That cache is what answers client metadata requests, so clients never talk to controllers.

[[fig:kbasics_kraft]]

**Roles and a minimal configuration.** One process can be a broker, a controller or both, set by `process.roles`. Combined mode (`broker,controller`) is convenient for development; larger production clusters run dedicated controllers on their own nodes so that heavy broker load cannot starve the quorum. Storage is formatted once with a cluster id before the first start.

```properties
# controller node
process.roles=controller
node.id=1
listeners=CONTROLLER://ctrl1:9093
controller.quorum.bootstrap.servers=ctrl1:9093,ctrl2:9093,ctrl3:9093
controller.listener.names=CONTROLLER
```

The `listeners` line is required: `kafka-storage.sh format` rejects a controller config without it.

**Why KRaft replaced ZooKeeper.** Before KRaft, Kafka needed a second distributed system with a different security model, operations and failure modes, and the controller had to load all cluster state from ZooKeeper when it failed over, which made recovery slow in clusters with many partitions. Storing metadata as a log that every broker follows makes controller failover fast (the new active controller already has the log) and removes the metadata ceiling on partitions per cluster. KIP-500 proposed it; KRaft was declared production-ready in Kafka 3.3 for new clusters, and Kafka 4.0 removed ZooKeeper mode entirely, so a ZooKeeper cluster must be migrated (through the 3.x migration path) before upgrading to 4.x. The 4.x upgrade notes also require software and metadata versions of at least 3.3.x before moving to 4.x.

::: deeper
**Static versus dynamic quorums.** The original KRaft quorum had a fixed voter list in `controller.quorum.voters`. KIP-853 added controller membership changes: with `controller.quorum.bootstrap.servers` the voter set is discovered and kept in the log, and voters can be added or removed at runtime. The 4.2 upgrade notes add `controller.quorum.auto.join.enable` (default `false`) for controllers to join automatically, and 4.3 allows dynamically changing configs for dynamic quorum controllers. The tool `kafka-metadata-quorum.sh describe --status` shows leader, epoch and voters.

**Snapshots and recovery.** The metadata log would grow forever, so controllers and brokers periodically write snapshots of the whole metadata state at a given offset and discard the log before it. A broker that is far behind or new loads the latest snapshot and then reads the log tail. A broker restart does not need to refetch everything.

**Feature versions.** Cluster-wide capabilities are gated by finalized feature levels stored in metadata, for example `metadata.version` and group or share versions. An upgrade is: replace binaries, then finalize the feature version. This is why the 4.1 notes talk about enabling share groups by upgrading `share.version`, and why a downgrade after finalizing a feature can be limited.

**What a lost quorum means.** If a majority of controllers is lost, metadata cannot change: no topics can be created, leaders cannot be re-elected, new brokers cannot register. Existing leaders keep answering requests, but only as long as nothing needs to change. In a test on a 4.4.0 cluster with two of three combined nodes killed, `acks=1` writes to the surviving leader were accepted but the high watermark could not advance (the ISR could not shrink without the controller), so consumers could not read them, and `acks=all` writes timed out. Any broker failure becomes a partition outage. Hence controller nodes belong on separate failure domains, and quorum size should be 3 or 5, not 2 or 4.

> **Interview:** "What changed when Kafka went from ZooKeeper to KRaft?" A senior answer: metadata moved from an external ZooKeeper ensemble into an internal Raft-replicated log, `__cluster_metadata`, owned by a controller quorum; brokers consume that log instead of receiving RPC pushes and ZooKeeper watches, so controller failover no longer reloads the world, partition limits rise, and there is one system to deploy, secure and monitor. In 4.0 ZooKeeper support was deleted, so any remaining ZooKeeper cluster must be migrated first. Operationally the new failure unit to watch is the controller quorum's majority.
:::

::: check
?? Do clients talk to the KRaft controllers?
No. Clients ask any broker for metadata; brokers hold a cache built from the `__cluster_metadata` log that they fetch from the controllers.

?? How many controller failures can a 5-voter quorum tolerate and why?
Two, because a majority (3 of 5) must remain to commit metadata records.

?? Why is combined broker and controller mode not recommended for large production clusters?
A busy broker can starve the controller process on the same node and one failure removes both roles; dedicated controllers isolate the control plane.
:::

::: resources
- Docs: [KRaft operations](https://kafka.apache.org/43/operations/kraft/) · quorum, roles, storage format and metadata tools
- Spec: [KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum](https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum) · the motivation and design
- Spec: [KIP-595: A Raft Protocol for the Metadata Quorum](https://cwiki.apache.org/confluence/display/KAFKA/KIP-595%3A+A+Raft+Protocol+for+the+Metadata+Quorum) · the replication protocol
- Spec: [KIP-853: KRaft Controller Membership Changes](https://cwiki.apache.org/confluence/display/KAFKA/KIP-853%3A+KRaft+Controller+Membership+Changes) · dynamic quorum
- Docs: [Upgrade notes](https://kafka.apache.org/43/getting-started/upgrade/) · ZooKeeper removal and KRaft requirements
:::

## Keeping data and choosing Kafka

The last two topics deal with what the log does over time and where Kafka fits among its neighbours. Retention decides how long the history lives and whether it is a time window or a table of latest values; the comparison topic turns the architecture into a decision.

### Retention and log compaction

::: plain
A ledger cannot grow forever, so there are two housekeeping rules. The first is "throw away the oldest pages after a week, or when the book gets too heavy". The second is for ledgers that act like a phone book: "keep only the latest entry for each name and tear out the superseded ones". Either way, throwing pages away has nothing to do with whether someone has read them.
:::

**Delete policy.** The default `cleanup.policy=delete` removes old data by time and size. `retention.ms` defaults to 604800000 (7 days) and `retention.bytes` to -1 (no size limit); if both are set, whichever limit is crossed first applies, and the size limit is per partition, not per topic. Deletion works on whole segments: a background task (every `log.retention.check.interval.ms`, 5 minutes by default) deletes a segment once its newest record is older than the retention time. The active segment follows the same rule, but while records keep arriving its newest record is always recent, so it is not deleted. Two consequences: data can live longer than `retention.ms` (a record waits until every record in its segment has expired, so on a low-volume topic whose segment is slow to roll it may be kept far longer than intended), and retention is by log age, not by consumer progress. A consumer that is down longer than the retention period finds its offset gone and falls back to `auto.offset.reset`.

**Compaction.** With `cleanup.policy=compact`, Kafka guarantees to keep at least the latest record for each key. A background cleaner works on the "dirty" part of the log (records written since the last clean), builds a map of key to latest offset, and rewrites segments without the superseded records. Offsets of surviving records do not change, so there are gaps, and ordering is preserved. Compaction is triggered when the dirty ratio exceeds `min.cleanable.dirty.ratio` (0.5 by default), and `min.compaction.lag.ms` and `max.compaction.lag.ms` bound how soon a record may be compacted or how long it may wait. The active segment is not compacted.

[[fig:kbasics_compact]]

**Tombstones.** A record with a key and a null value is a **tombstone**: it deletes the key. The cleaner keeps the tombstone for `delete.retention.ms` (default 86400000, 1 day) so that consumers reading from an older position can still see the delete, then removes it. A consumer that lags by more than that period may miss the delete marker and keep stale state.

**When to use which.** Use delete for event streams (clicks, payments, logs) where history is a time window. Use compact for changelogs and reference tables where the current value per key is what matters: a user profile topic, the state of a Kafka Streams table, or Kafka's own `__consumer_offsets`. Compaction needs a meaningful key on every record; keyless records cannot be compacted. A topic can use both (`cleanup.policy=compact,delete`): compaction keeps the latest per key and delete additionally drops anything older than the retention time.

```properties
cleanup.policy=compact
min.cleanable.dirty.ratio=0.5
delete.retention.ms=86400000
segment.ms=604800000
```

> **Pitfall:** A compacted topic is not a database. Compaction runs when the cleaner decides, so a consumer can read several old versions of a key before they disappear, and a deleted key remains visible until after the tombstone is compacted. Consumers must treat the topic as a stream of updates, apply them in order and handle null values.

::: deeper
**Time is based on record timestamps.** Time-based retention compares against the largest timestamp in a segment, so wrong or far-future producer timestamps (with `CreateTime`) can keep segments alive or delete them early. `LogAppendTime` makes the broker stamp records when appended, which avoids that at the cost of losing the producer's event time.

**Size of the cleaner map.** The cleaner holds a key-to-offset map in memory per cleaner thread (`log.cleaner.threads`, `log.cleaner.dedupe.buffer.size`). A topic with an enormous key cardinality needs a large buffer or compaction proceeds in several passes. Watch cleaner metrics and cleaner thread liveness: if the cleaner thread dies from a corrupt segment, compaction silently stops and the log grows.

**Retention is cheap, deletion is by file.** Because deletion drops whole files, it costs almost nothing, unlike per-record deletion in a database. That is why Kafka can keep terabytes with a short time window. Long retention is a storage and recovery-time question rather than a performance one, and tiered storage (a later section) addresses the cost.

**Compaction and replay.** A compacted topic read from the beginning gives a snapshot of the latest value per key plus whatever recent updates are not yet compacted. This is the basis of the "table" half of the stream-table duality used by Kafka Streams and Connect source offsets. Privacy deletions (GDPR style) on a delete-policy topic are not possible per record; the usual design is a compacted topic with tombstones or encryption keys per subject.

> **Interview:** "How do you keep 30 days of events but also a current-state view per customer?" A strong answer: two topics or two representations. The event topic uses delete with `retention.ms` set to 30 days; a derived topic, produced by a stream job, is compacted and keyed by customer id, holding the latest state. Consumers that need history read the first, consumers that bootstrap state read the second. Note that retention applies by segment, so verify actual retention by checking segment roll settings, and that for a compacted topic you need tombstones to remove customers.
:::

::: check
?? A topic has `retention.ms` of 7 days but records older than 10 days are still readable. Why might that happen?
Retention deletes whole segments, and only when the newest record in a segment has expired. If the segment holding the old records has not rolled (low traffic and a large `segment.bytes` or `segment.ms`) and still receives new records, the old records stay until it rolls and every record in it has expired.

?? What does a compacted topic guarantee about a key?
At least the latest value for each key is retained. Older values may be removed, offsets do not change, and a null value (tombstone) removes the key after `delete.retention.ms`.

?? Does Kafka delete records once a consumer group has read them?
No. Retention is independent of consumption; data stays until time or size limits (or compaction) remove it.
:::

::: resources
- Docs: [Kafka design: log compaction](https://kafka.apache.org/43/design/design/) · guarantees, tombstones, lag settings
- Docs: [Topic configs](https://kafka.apache.org/43/configuration/topic-configs/) · retention, segment and cleaner settings with defaults
- Blog: [Kafka in a Nutshell](https://sookocheff.com/post/kafka/kafka-in-a-nutshell/) · topics, partitions and replication overview (does not cover retention or compaction)
- Book: [I Heart Logs](https://www.oreilly.com/library/view/i-heart-logs/9781491909379/) · Jay Kreps, logs and tables
- Course: [Data Engineering course, Lakehouse](index.html#lakehouse) · lakehouse tables for long-term history: when to land Kafka data in Iceberg or Delta instead of keeping it in topics
:::

### Kafka compared with queues, Pulsar and Kinesis

::: plain
A queue is a ticket counter: take a ticket, get served, the ticket is thrown away. Kafka is a library of newspapers: each edition is kept on the shelf, anyone can read any edition at any time, and a reader's bookmark does not affect other readers. You choose the counter when each job must be done once by whoever is free; you choose the library when several teams need the same history.
:::

**The deciding difference** is what happens to a message after it is consumed. In a broker such as RabbitMQ or Amazon SQS, consumption is a delete: the broker tracks per-message state (ready, delivered, acknowledged), routes messages through exchanges or queues, and removes them when acknowledged. That gives flexible routing, priorities, per-message delays and dead-letter handling and simple work-queue semantics, but it cannot replay and the broker's cost grows with the number of unacknowledged messages. In Kafka the log is the state, consumers keep only an offset, and the broker's work per record is the same no matter how many groups read it.

| | Kafka | RabbitMQ / SQS | Pulsar | Kinesis Data Streams |
|---|---|---|---|---|
| Model | Retained partitioned log | Queue; message removed after acknowledgement | Topics with a separate storage layer (BookKeeper) | Managed partitioned log (shards) |
| Order | Per partition | Per queue (SQS FIFO per message group) | Per partition or key | Per shard |
| Replay | Yes, within retention | Generally no | Yes | Yes, within retention |
| Parallelism unit | Partition | Competing consumers on a queue | Partition, with shared subscriptions too | Shard |
| Routing | Topic and key only | Rich (exchanges, filters) | Topic, subscription types | Stream and partition key |
| Operations | Run brokers and controllers, or a managed service | Run the broker or use a managed service | Run brokers and BookKeeper | Fully managed, capacity per shard or on-demand |

**Where Pulsar differs.** Pulsar separates stateless serving brokers from the BookKeeper storage nodes, which lets storage and serving scale independently and makes topic ownership easy to move, at the cost of running two systems. It also offers queue-like shared subscriptions natively. Kafka couples a partition's data to the brokers that hold it, which makes a partition move a data copy, though tiered storage reduces that.

**Where Kinesis differs.** It is a managed log with the same replay ideas but with per-shard throughput limits and AWS-integrated operations; sizing is in shards rather than broker disks and there is no broker fleet to run. On Google Cloud the managed equivalents are Pub/Sub (a managed messaging service with per-message acknowledgement and retention-based replay) and Managed Service for Apache Kafka for the Kafka protocol itself.

**What Kafka is good at.** Several independent consumers of one stream; very high throughput with small, immutable records; replay after bugs; event sourcing and change data capture pipelines; stream processing with state recovered from topics; buffering between systems with different speeds. **What it is not good at.** Complex per-message routing, per-message TTL and priority, very large messages (the default `max.message.bytes` is about 1 MiB), and tiny low-volume workloads where operating a cluster costs more than the problem. With share groups (4.2) Kafka also covers the work-queue case, but not the routing features of a dedicated broker.

::: deeper
**Push versus pull.** Brokers like RabbitMQ push messages to consumers up to a prefetch limit; Kafka consumers pull. Pull gives natural back-pressure and batching, and push gives lower latency for sparse traffic. Kafka closes the gap with long polling.

**Delivery semantics differ.** Queues typically give at-least-once with acknowledgements and redelivery. Kafka gives at-least-once by default for consumers that commit after processing, and exactly-once between Kafka topics through idempotent producers, transactions and `read_committed`, covered in a later section.

**Cost model.** A queue stores only unprocessed messages, so storage tracks the backlog. Kafka stores the full retention window, so cost tracks throughput times retention times replication factor. Cheap object-store tiers and compaction are the levers.

> **Interview:** "When would you pick a queue over Kafka?" A senior answer: when the job is task distribution with per-message routing, priorities, delays and retries, with low or moderate volume and no need for replay or multiple independent readers. Pick Kafka when several consumers need the same ordered stream, when replay or reprocessing is a requirement, when volume is high, or when the stream is the integration backbone. Many platforms use both: Kafka for events, a queue for task execution. Mention that share groups narrow the gap if you are already running Kafka.
:::

::: check
?? Why can Kafka serve ten consumer groups cheaply while a queue cannot?
Kafka stores the log once and each group keeps only an offset, so extra groups add reads but no per-message state. A queue tracks acknowledgement state per message and removes it once consumed, so each independent consumer would need its own queue or copy.

?? Name two requirements that point to Kafka rather than SQS.
Replaying history after a bug fix, and several independent applications consuming the same ordered event stream at high throughput.

?? What is the main architectural difference between Kafka and Pulsar?
Pulsar separates stateless serving brokers from BookKeeper storage nodes, whereas Kafka brokers both serve and store the partition data (with optional tiered storage).
:::

::: resources
- Docs: [Kafka introduction](https://kafka.apache.org/43/getting-started/introduction/) · what Kafka is for, with use cases
- Paper: [Kafka: a Distributed Messaging System for Log Processing](https://notes.stephenholiday.com/Kafka.pdf) · why a log instead of a message queue
- Blog: [Kafka deep dive: partitions, consumer groups and exactly-once](https://datavidhya.com/learn/de-system-design/technology-deep-dives/kafka-deep-dive/) · interview-oriented comparison
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · queue semantics on Kafka
- Docs: [Data Engineering course, system design](index.html#design) · choosing messaging and streaming in a pipeline
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Log | Append-only, ordered, immutable; consumers keep a position, data stays until retention |
| Ordering | Only within a partition; same key goes to the same partition (`murmur2(key) % partitions`) |
| Partition count | Caps group parallelism; raising it remaps keys; cannot be reduced |
| Record | Key, value, headers, timestamp (`CreateTime` default or `LogAppendTime`); stored in batches |
| Producer defaults | `acks=all`, idempotence on (since 3.0); `batch.size` 16384 |
| Consumer group | One member per partition; own offsets per group in `__consumer_offsets` |
| New protocol | KIP-848 `group.protocol=consumer`, broker-side assignment, GA in 4.0 |
| Share groups | KIP-932, per-record acknowledgement; preview 4.1, production-ready 4.2 |
| Leader and followers | Clients use the leader; followers fetch like consumers |
| ISR and HW | ISR = caught-up replicas (`replica.lag.time.max.ms` 30 s); HW = committed offset, consumers read below it |
| Durability | RF 3, `min.insync.replicas=2`, `acks=all`, `unclean.leader.election.enable=false` |
| KRaft | Controller quorum, `__cluster_metadata`, brokers fetch it; ZooKeeper removed in 4.0 |
| Quorum size | 3 or 5 voters; majority needed to commit metadata |
| Delete policy | `retention.ms` 7 days, `retention.bytes` -1; whole segments, only once their newest record has expired |
| Compaction | Latest per key; tombstone kept `delete.retention.ms` (1 day); offsets unchanged |
| Kafka vs queue | Log retained and replayable versus per-message state removed on ack |

### Practice

::: try
**1. Whiteboard.** Draw a 3-broker cluster with one topic of 3 partitions and replication factor 3. Mark leaders, followers, the ISR and the high watermark, and trace one record with `acks=all`.
:::

?? Answer to 1
Spread leaders so each broker leads one partition (partition 0 on broker 1 with replicas 1,2,3, partition 1 on broker 2 with 2,3,1, partition 2 on broker 3 with 3,1,2). A producer sends a batch to the leader of the partition chosen by the key; the leader appends it and the two followers fetch it; once both have it the leader moves the high watermark past the record and acknowledges the producer; consumers then fetch up to the high watermark. Clients learn leaders through a metadata request to any bootstrap broker.

::: try
**2. Sizing.** An `orders` topic receives 60 MB/s. One partition handles about 10 MB/s on the producer side and one consumer processes about 5 MB/s. Choose a partition count and replication settings, and state what you would check before raising it later.
:::

?? A solution to 2
Consumers are the limit: 60 / 5 = 12 partitions minimum, so use about 16 to 24 for headroom and a multiple of the expected consumer count. Use replication factor 3, `min.insync.replicas=2`, `acks=all`. Before raising the count later, check whether consumers rely on key ordering, because adding partitions remaps keys; plan it as a migration to a new topic if order per key matters.

::: try
**3. Durability audit.** A topic has replication factor 3, producers use `acks=all`, and `min.insync.replicas` is unset. A broker disk failure lost a record that producers saw acknowledged. Explain how and fix it.
:::

?? A solution to 3
The default `min.insync.replicas` is 1, so when the followers fell behind and left the ISR, the leader alone satisfied `acks=all`. The leader's disk then failed before followers caught up. Set `min.insync.replicas=2`, make sure `unclean.leader.election.enable=false`, alert on under-replicated partitions and ISR shrink, and have producers handle `NOT_ENOUGH_REPLICAS` by retrying.

::: try
**4. Compaction design.** Design a topic that holds the latest address per customer and supports deleting a customer.
:::

?? A solution to 4
Key by customer id, set `cleanup.policy=compact`, and publish the address as the value. To delete a customer, publish a record with that key and a null value. Keep `delete.retention.ms` longer than the maximum time a consumer may be offline, so every reader sees the tombstone. New consumers read from the beginning to build the table.

```properties
cleanup.policy=compact
delete.retention.ms=86400000
min.cleanable.dirty.ratio=0.5
```

::: try
**5. Incident.** After a rolling restart of consumer pods, the group lagged for ten minutes. What do you check and change?
:::

?? A solution to 5
Each pod restart caused a rebalance; with the classic protocol every join or leave pauses the whole group. Check the group's rebalance count and member churn in the logs, and whether consumers exceeded `max.poll.interval.ms`. Fix with static membership (`group.instance.id` and a `session.timeout.ms` longer than a restart), the cooperative sticky assignor, or the KIP-848 consumer protocol so that members do not wait for a group-wide barrier.

### What comes next

This section explained what Kafka is and how a record moves through the cluster. The next section, [Storage internals and performance design](#kstorage), looks at why that design is fast: segment files and indexes, the page cache and zero-copy transfer, batching and compression, and the choices behind Kafka's throughput.
