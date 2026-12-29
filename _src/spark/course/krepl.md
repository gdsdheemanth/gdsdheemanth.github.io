This section is for engineers who can already draw a Kafka cluster and now have to answer the question that decides most Kafka interviews and most Kafka post-mortems: can Kafka lose data, and if so exactly when? It assumes the log, partition and broker model from [Kafka architecture and the log](#kbasics) and the segment and page-cache storage story from [Storage internals and performance design](#kstorage), because replication copies exactly those logs between brokers. The answers depend on a handful of settings and on what the cluster does in the seconds after a broker dies. The material targets Kafka 4.x, which runs only in KRaft mode: there is no ZooKeeper in this section except in the migration note.

**What you will be able to do afterwards**

- Explain fetch-based replication, the in-sync replica set (ISR), the log end offset (LEO) and the high watermark (HW), and trace one record until it becomes visible to consumers.
- Explain leader epochs and why a follower truncates its log after a leader change.
- Combine `acks`, `replication.factor`, `min.insync.replicas` and `unclean.leader.election.enable` into a configuration, and say which failures it survives and which it does not.
- Describe how the KRaft controller quorum stores cluster metadata, how brokers stay in step with it, and what a controller failure or a lost quorum means.
- Give the complete "can Kafka lose data?" answer, naming every path to loss on both the producer and the consumer side.

**The mental model.** Every partition is a log with one leader and several followers. Followers pull from the leader exactly like consumers do. The leader tracks which followers are "caught up" (the ISR) and declares a record committed once every ISR member has it. Only committed records are shown to consumers. When the leader dies, the controller promotes a member of the ISR, which by construction has every committed record. Data is lost only if you configure "committed" to mean "one copy", if you allow a non-ISR replica to lead, or if every replica fails together. The controller itself is a small Raft quorum that keeps the cluster metadata, including every partition's leader and ISR, in a replicated log.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Replication and the commit point

A partition is only as durable as the number of independent copies that must hold a record before the producer is told "done". The first three topics build that rule from the bottom: how copies are made (fetch-based replication and the ISR), what "committed" means (LEO, high watermark and leader epochs), and how the producer and the broker agree on the number of copies required (`acks`, `min.insync.replicas` and unclean election).

The topics are in dependency order. The ISR defines who counts, the high watermark defines what counts, and the write-side settings define how many have to count before an acknowledgement is sent.

### Leaders, followers and the in-sync replica set

::: plain
Think of a lecturer (the leader) and students (followers) copying the lecture notes. The lecturer is the only one who writes on the board, and students copy at their own pace. The "in-sync" students are the ones whose notebooks are at most a few seconds behind. A student who falls asleep for half a minute is struck off the list until they catch up, so the class is never held back by the slowest person for long.
:::

**Replication factor and roles.** A topic is created with a `replication.factor`, commonly 3. Each partition gets that many replicas on different brokers, listed in an ordered assignment. Exactly one replica is the **leader**; it handles every produce request and, by default, every fetch request for that partition. The others are **followers** and never serve clients by default (KIP-392 below is the exception for reads). Spreading leaders across brokers is what balances load: with many partitions, every broker leads some and follows others, as in the figure in [Kafka architecture and the log](#kbasics).

**Fetch-based replication.** Followers do not receive pushes. A follower runs fetcher threads (`num.replica.fetchers`, default 1 per source broker) that send the same `Fetch` request a consumer would send, naming the offset it wants next. The leader answers with a batch of records, waiting up to `replica.fetch.wait.max.ms` (500 ms) for at least `replica.fetch.min.bytes` (1 byte) when the follower is already caught up. The follower appends the bytes to its own log with the same offsets and sends the next fetch. Because the follower's next fetch offset is a statement of "I have everything before this", the leader learns each follower's progress from the fetch requests themselves. This pull design gives the leader one code path for consumers and followers and lets a slow follower fall behind without blocking anyone.

**The ISR.** The leader keeps a set of replicas called the **in-sync replicas**: itself plus every follower that is "caught up". A follower is caught up if it has fetched up to the leader's log end within `replica.lag.time.max.ms` (default 30000, 30 seconds). A follower that has not done so for that long is removed (ISR **shrink**) and re-added when it again reaches the leader's log end (ISR **expand**). The definition is time-based on purpose: an offset-based limit would remove perfectly healthy followers during a traffic burst, and an old setting that did this was removed for that reason.

The leader does not edit the ISR on its own. It sends an `AlterPartition` request to the active controller, which records the new ISR in the metadata log; only once the controller confirms does the leader use the new set. This makes the controller the single source of truth about who counts, and it is why a leader that is cut off from the controller cannot silently shrink or grow its ISR.

| Setting | Default | Meaning |
|---|---|---|
| `replication.factor` (topic creation) | cluster `default.replication.factor`, 1 | number of copies of each partition |
| `replica.lag.time.max.ms` | 30000 | how long a follower may be behind before leaving the ISR |
| `num.replica.fetchers` | 1 | fetcher threads per source broker on a follower |
| `replica.fetch.max.bytes` | 1048576 | per-partition cap on one replication fetch |

> **Tip:** A replication factor of 3 with a 2-broker outage tolerance is not what you get. RF=3 gives you three copies; whether you can lose one or two without data loss or an outage depends on `min.insync.replicas` and `acks`, covered below.

> **Pitfall:** A follower that flaps in and out of the ISR is a signal, not noise. Common causes are a saturated disk, a long GC pause, or a network path that cannot carry the replication volume. Watch the `UnderReplicatedPartitions` and `IsrShrinksPerSec` and `IsrExpandsPerSec` broker metrics, and alert on a sustained non-zero value for under-replicated partitions.

::: deeper
**Inside the broker.** Replication lives in `ReplicaManager` (partition state, `appendRecordsToLeader`, fetch handling), `Partition` (the ISR and high watermark logic for one partition) and `ReplicaFetcherThread` (the follower side). When a follower's fetch request arrives, the leader's `Partition` updates that replica's recorded log end offset and, if every ISR member's offset has moved, advances the high watermark. A delayed operation (the "purgatory") holds an `acks=all` produce request until the high watermark passes the request's last offset or the request times out; this is how a producer's acknowledgement is tied to replication progress without polling.

**Why shrink is based on the fetch time.** A follower is judged by when it last was caught up to the leader's end, not how far behind it is. One slow fetch does not evict it, but a follower that never reaches the leader's end within 30 seconds does. Raising `replica.lag.time.max.ms` makes the ISR steadier but lets a slow replica delay `acks=all` writes for longer before eviction; lowering it evicts faster and reduces tail latency at the cost of more shrink and expand traffic.

**The ISR change path.** `AlterPartition` was introduced by KIP-497 so that the controller, not each leader writing to ZooKeeper, owns ISR changes. In KRaft the request is a normal controller RPC, the result is a partition change record in the metadata log, and brokers learn the new ISR by reading that log (see the KRaft topic). The consequence for failure analysis: a leader that cannot reach the controller keeps its old ISR. It cannot drop a dead follower from the set, so an `acks=all` write waits for the dead follower and times out instead of being acknowledged by fewer copies. In a test on Kafka 4.4.0 with two of three combined controller and broker nodes killed, `acks=1` writes to the surviving leader succeeded but `acks=all` writes expired after the delivery timeout. The leader's fencing relies on the leader epoch (next topic).

> **Interview:** "What is the ISR and how do you get out of it?" A strong answer: the ISR is the leader plus the followers that are within `replica.lag.time.max.ms` of the leader's log end, maintained by the leader but committed by the controller through `AlterPartition`. A follower leaves when it stops fetching or falls behind for 30 seconds by default and rejoins by catching up. A shrinking ISR is the first signal of a sick broker or network, and combined with `min.insync.replicas` it controls whether writes still succeed.
:::

::: check
?? How does a follower get data, and how does the leader know how far each follower has got?
The follower sends Fetch requests like a consumer; the offset in each request tells the leader that the follower has everything before it.

?? A follower pauses for 40 seconds with default settings. What happens?
It is removed from the ISR after `replica.lag.time.max.ms` (30 s), the controller records the shrink via `AlterPartition`, and it is added back once it catches up to the leader's log end.

?? Who edits the ISR in KRaft?
The leader proposes the change with `AlterPartition`; the active controller commits it into the metadata log.
:::

::: resources
- Docs: [Kafka design: replication](https://kafka.apache.org/43/design/design/#replication) · the official replication design and the meaning of "committed"
- Docs: [Kafka broker configuration](https://kafka.apache.org/documentation/#brokerconfigs) · defaults for `replica.lag.time.max.ms` and the fetcher settings
- Spec: [KIP-497: Add inter-broker API to alter ISR](https://cwiki.apache.org/confluence/display/KAFKA/KIP-497%3A+Add+inter-broker+API+to+alter+ISR) · why the controller owns ISR changes
- Repo: [Apache Kafka source, ReplicaManager and Partition](https://github.com/apache/kafka/tree/trunk/core/src/main/scala/kafka/server) · the replication code paths
- Article: [Jepsen: Kafka](https://aphyr.com/posts/293-call-me-maybe-kafka) · classic data-loss analysis
:::

### The high watermark and leader epochs

::: plain
Picture two people taking minutes of the same meeting. A line in the minutes only becomes "official" once both have written it down, and the public may only read official lines. If the chair then leaves, the other person takes over with a complete official record. Any private extra notes the chair had written that never made it to the other person are simply dropped when the chair comes back. The meeting number (the epoch) lets everyone agree on which version of events counts.
:::

[[fig:replication]]

**LEO and HW.** Every replica has a **log end offset (LEO)**: the offset the next appended record will get. The leader's **high watermark (HW)** is the smallest LEO among the ISR members. All records below the HW are **committed**: every in-sync replica holds them, so any of them can become leader without losing them. **Consumers can only read up to the HW** (for `read_uncommitted`; with transactions the last stable offset can be lower still, see [Delivery guarantees and transactions](#ktxn)). This is the rule that stops a consumer from seeing a record that vanishes after a failover.

[[fig:krepl_hw]]

**How the HW moves.** The leader appends a produce request at its LEO. A follower's next fetch carries its new LEO, which lets the leader recompute the minimum across the ISR and advance the HW. The leader then returns the new HW inside its fetch responses, so a follower learns the HW one round later than the leader. The follower's own HW therefore trails the leader's by one fetch cycle. That lag is harmless for reads in the normal case, and it is the root of the historical truncation problems below.

**Why truncation is needed.** After a leader change, the new leader's log may be shorter than the old leader's log: the old leader may have appended records that no other ISR member copied. Those records were never committed, so no consumer saw them and no `acks=all` producer got an acknowledgement. When the old leader comes back as a follower, it must discard them, or it would hold records that the new leader does not have. The question is where its log stops matching the new leader's.

**Leader epochs (KIP-101).** Early Kafka answered that with the follower's own HW: truncate to your last known high watermark and refetch. Because the HW is learned one round late, a broker that crashed in the window between "leader committed" and "follower learned the HW" could truncate records that were in fact committed, or keep records that diverged. The fix is the **leader epoch**, a number that increases by one every time a new leader is elected for the partition. Each batch written to the log carries the epoch of the leader that wrote it, and each replica stores the pairs (epoch, first offset of that epoch) in a `leader-epoch-checkpoint` file in the partition directory.

[[fig:krepl_epoch]]

**The truncation protocol.** A follower that restarts, or becomes a follower after losing leadership, asks the new leader `OffsetsForLeaderEpoch`: "for my latest epoch E, where does epoch E end in your log?" The leader answers with the end offset of that epoch. The follower truncates its log to the lesser of its own end and that answer, then resumes fetching. With the epoch, a divergence is found exactly and by data, not by guessing from a possibly stale HW. The same check also happens inside normal fetching: a Fetch request names the last epoch the follower fetched, and from Fetch version 12 the leader can answer with a `DivergingEpoch` field (the largest epoch and its end offset such that later records diverge), so the follower can truncate without a separate request. Fetch requests also carry the leader epoch the follower believes is current, so a stale leader or a follower talking to a stale leader is rejected with a fencing error instead of silently accepted.

::: deeper
**Where it lives.** The epoch cache is `LeaderEpochFileCache` in the storage layer, persisted by `LeaderEpochCheckpointFile`. The leader epoch also appears in the metadata for each partition (the partition's `leaderEpoch`), in each record batch header, in fetch requests, and in consumer offset commits, which is how a consumer can detect that its committed offset points into a log that has since been truncated (KIP-320 added epoch-aware fencing and truncation detection for clients).

**The remaining edge: KIP-279.** KIP-101 still left a log-divergence case when leadership changed twice in quick succession, where a follower could end up with a log that differed from the leader's. KIP-279 tightened the epoch lookup so that the follower always converges. The design idea to remember is "use a monotonically increasing term per leader and ask the leader to resolve it", the same idea as the term in Raft.

**Why the HW stays conservative.** Because a follower learns the HW one fetch late, the HW on a follower is always at or behind the HW on the leader. If a follower becomes leader, it keeps that conservative HW until its own ISR members reach its LEO, and for a short window consumers cannot read past an HW that is lower than what the old leader exposed. This is not data loss; it is a brief stall.

**Observing it.** Under a failover, the broker log shows lines of the form `Truncating partition <topic-partition> with TruncationState(offset=N, ...) due to leader epoch and offset ...` from the replica fetcher, and the partition's new leader epoch. Metrics to watch: `LeaderCount`, `UnderReplicatedPartitions`, `UnderMinIsrPartitionCount` and `OfflinePartitionsCount`. A sustained non-zero `UnderMinIsrPartitionCount` means writes with `acks=all` are being rejected.

> **Interview:** "A follower restarts and has records the new leader does not. What happens?" It sends `OffsetsForLeaderEpoch` for its last epoch, learns where that epoch ended on the new leader, truncates its log to that offset and fetches the new leader's records. Those discarded records were above the old high watermark, so they were never committed and no acknowledged `acks=all` write is lost. Leader epochs replaced truncation to the (stale) high watermark, which could lose committed data or leave logs diverged.
:::

::: check
?? What are the LEO and the high watermark?
The LEO is a replica's next offset to write; the HW is the smallest LEO in the ISR, the commit point, and consumers read only below it.

?? Why does a follower learn the HW later than the leader?
The leader only sends the HW inside fetch responses, so a follower sees it one round after the leader advanced it.

?? Why was truncation to the high watermark unsafe, and what replaced it?
A stale HW could truncate committed records or keep diverged ones; leader epochs (KIP-101) let the follower ask the new leader where its epoch ended.
:::

::: resources
- Spec: [KIP-101: Alter replication protocol to use leader epoch rather than high watermark for truncation](https://cwiki.apache.org/confluence/display/KAFKA/KIP-101+-+Alter+Replication+Protocol+to+use+Leader+Epoch+rather+than+High+Watermark+for+Truncation) · the epoch design and the scenarios it fixes
- Spec: [KIP-279: Fix log divergence between leader and follower after fast leader fail over](https://cwiki.apache.org/confluence/display/KAFKA/KIP-279%3A+Fix+log+divergence+between+leader+and+follower+after+fast+leader+fail+over) · the double failover edge case
- Spec: [KIP-320: Allow fetchers to detect and handle log truncation](https://cwiki.apache.org/confluence/display/KAFKA/KIP-320%3A+Allow+fetchers+to+detect+and+handle+log+truncation) · client-side epoch fencing
- Docs: [Kafka design: replication](https://kafka.apache.org/43/design/design/#replication) · committed records and the leader election rules
- Blog: [Confluent, Hands-free Kafka replication](https://www.confluent.io/blog/hands-free-kafka-replication-a-lesson-in-operational-simplicity/) · how ISR and epochs behave in operations
:::

### acks, min.insync.replicas and unclean election

::: plain
A bank teller confirms a deposit once it is written in a number of branch ledgers. "acks" is how many ledgers the teller waits for before saying "done". "min.insync.replicas" is the rule that the branch refuses deposits when too few ledgers are reachable, rather than write into only one. "Unclean election" is the emergency rule that lets an out-of-date branch take over if every up-to-date one is gone, at the cost of forgetting recent deposits.
:::

**The producer side: `acks`.** The `acks` setting says when a produce request is considered successful.

| `acks` | Broker responds when | Loses acknowledged data if |
|---|---|---|
| `0` | never waits | anything fails, and the producer is never told |
| `1` | the leader has appended it | the leader fails before any follower fetched it |
| `all` (or `-1`) | every member of the current ISR has it | the ISR was only the leader (see below) and it fails |

`acks=all` is the producer default since Kafka 3.0, when idempotence also became on by default (KIP-679). Producer internals and retries are in [Producer internals and tuning](#kprod).

**The broker side: `min.insync.replicas`.** "All ISR members" can mean "one" when the ISR has shrunk to just the leader. The topic or broker setting `min.insync.replicas` (default 1) closes that gap: when `acks=all` is used and the ISR has fewer than that many members, the leader rejects the write with `NOT_ENOUGH_REPLICAS` (`NotEnoughReplicasException` in the Java client), or `NOT_ENOUGH_REPLICAS_AFTER_APPEND` when the check fails after the append. The producer retries or fails; the cluster refuses to accept data that sits on too few disks. Reads of already committed data continue. `acks=1` writes are still appended, but in Kafka 4.x the high watermark does not advance while the ISR is below `min.insync.replicas`, so those records are not committed and consumers cannot read them until the ISR recovers. In a test with RF=3 and `min.insync.replicas=2` and two brokers stopped, the producer got `NOT_ENOUGH_REPLICAS` for `acks=all`, an `acks=1` write returned an offset, and a consumer read only the records written before the failure.

The standard durable configuration is **RF=3, `min.insync.replicas=2`, producer `acks=all`**. Work through the failures:

| Failure (RF=3, min ISR=2, acks=all) | Result |
|---|---|
| one broker down | ISR shrinks to 2, writes still succeed, no loss |
| two brokers down | ISR is 1, writes rejected, reads of committed data continue, no loss |
| leader dies mid-write | unacknowledged write is retried against the new leader; with idempotence there is no duplicate |
| all three down, then one old follower returns first | partition offline until an ISR member (or, on 4.x with ELR, an eligible leader replica) returns, unless unclean election is on |

The trade-off is availability: with `min.insync.replicas=2`, two failures stop writes. Setting it equal to the RF (3) makes one failure stop writes, which is almost never the right choice.

**Unclean leader election.** When every ISR member is gone, the partition has no safe leader. With `unclean.leader.election.enable=false` (the default), the partition stays offline until an ISR member returns. With `true`, the controller may elect an out-of-sync replica, restoring availability but permanently losing the records it never received, and possibly diverging consumer offsets. The controller looks for leaderless partitions to elect this way every `unclean.leader.election.interval.ms` (5 minutes by default), so the election is not instant; `kafka-leader-election.sh --election-type UNCLEAN` forces it. In a test on 4.4.0 (RF=3, ISR reduced to the leader, three records written with `acks=all`, leader then stopped and an old follower started), the partition stayed `Leader: none` after the topic was set to `unclean.leader.election.enable=true` for the 30 seconds watched, and after the forced election the old follower led and the three acknowledged records were gone. It is a per-topic choice: a metrics topic may prefer availability, a payments topic never.

> **Pitfall:** `acks=all` with `min.insync.replicas=1` is the classic silent loss. During a broker outage the ISR shrinks to the leader, `acks=all` is satisfied by one copy, the producer sees success, and the next failure loses data.

> **Tip:** Set `min.insync.replicas` at topic creation, alongside RF, and enforce it with a topic policy such as `create.topic.policy.class.name` or with infrastructure-as-code. A cluster default of 1 is the most common production misconfiguration.

::: deeper
**Eligible Leader Replicas (KIP-966).** Without ELR, once the ISR falls below `min.insync.replicas`, the controller has no record of which dropped replicas still hold all committed data, so a full outage can force a choice between waiting and an unclean election. KIP-966 adds an ELR set: replicas that left the ISR but are known to contain every committed record, because the high watermark could not advance while they were out. After a full outage, the controller can elect from the ELR without losing committed data. In a test on 4.4.0 (RF=3, `min.insync.replicas=2`), after the followers were stopped one by one and then the leader, the partition showed `Leader: none`, `Elr: 11,12` and stayed offline when a broker outside the ELR came back; when the ELR member 11 returned it was elected leader and no committed record was lost. In an earlier run where every broker was killed with `kill -9`, the returning ELR member was removed from the ELR and the partition waited for the last leader instead, so clean shutdowns matter. The Kafka upgrade notes describe ELR (KIP-966 part 1) as part of the replication protocol in Kafka 4.0, and say it is enabled by default on new clusters from 4.1, in which case a broker-level `min.insync.replicas` must instead be set at cluster level. Check the upgrade notes and the ELR operations page for the exact version you run.

**The commit point and the loss window.** Acknowledged data is lost only when all replicas that held it are lost, or when a replica without it becomes leader. With RF=3 and `min.insync.replicas=2`, an acknowledged record sits on at least two brokers, so both must fail permanently (disk loss, not just a restart) before data is lost. Note the word "flushed": Kafka does not `fsync` per write by default, relying on replication instead (see [Storage internals and performance design](#kstorage)). A simultaneous power failure of every replica can therefore lose records still in page cache; spreading replicas across racks and power domains is the mitigation, not `flush.messages=1`.

**The full "can Kafka lose data?" answer.**

| Path to loss | Fix |
|---|---|
| `acks=0` or `acks=1` and the leader fails | `acks=all` |
| `acks=all` with `min.insync.replicas=1` or RF=1 | RF=3, min ISR 2 |
| unclean leader election enabled | keep it `false` for important topics |
| producer gives up (delivery timeout) and the app ignores the error | handle callback failures, retry and alert |
| all replicas fail together before durable | spread across racks; replicate across clusters for disasters |
| retention removes records a consumer had not read | monitor lag against retention |
| consumer commits offsets before processing | commit after processing, see [Delivery guarantees and transactions](#ktxn) |

**Related broker behaviour.** `NotEnoughReplicas` appears in producer logs. `UnderMinIsrPartitionCount` is the broker metric to alert on. `min.insync.replicas` applies only to `acks=all` writes; it does not stop an `acks=1` producer from writing to a lone leader, although those records stay uncommitted (invisible to consumers) while the ISR is below the minimum.

> **Interview:** "Design Kafka to never lose acknowledged data and explain the cost." RF=3 across three racks, `min.insync.replicas=2`, `acks=all` with idempotence, `unclean.leader.election.enable=false`, consumers that commit after processing. Cost: writes are rejected when two of three replicas are unavailable, latency equals the slower of the two in-sync followers, and storage is three copies. For a regional disaster, add a second cluster with replication, since in-cluster replication does not protect against losing the whole site.
:::

::: check
?? Why is `acks=all` alone not enough?
If the ISR shrinks to the leader, "all" is one copy; `min.insync.replicas` makes the broker reject writes when the ISR is too small.

?? With RF=3, min ISR 2, `acks=all`, how many broker failures can the cluster take with no data loss and no write outage?
One. With two down, writes are rejected but committed data is still safe.

?? What does unclean leader election trade?
It restores availability when no ISR member is alive but loses records the elected replica never received.
:::

::: resources
- Docs: [Kafka design: replication](https://kafka.apache.org/43/design/design/#replication) · availability versus durability and the quorum rules
- Docs: [Producer configs: acks](https://kafka.apache.org/43/configuration/producer-configs/) · the exact semantics
- Docs: [Topic configs](https://kafka.apache.org/documentation/#topicconfigs) · `min.insync.replicas` and `unclean.leader.election.enable`
- Spec: [KIP-966: Eligible Leader Replicas](https://cwiki.apache.org/confluence/display/KAFKA/KIP-966%3A+Eligible+Leader+Replicas) · safe election after the ISR shrinks
- Spec: [KIP-679: Producer will enable the strongest delivery guarantee by default](https://cwiki.apache.org/confluence/display/KAFKA/KIP-679%3A+Producer+will+enable+the+strongest+delivery+guarantee+by+default) · acks=all and idempotence as defaults
:::

## Placement and the control plane

The commit rules assume replicas fail independently, which depends on where they sit, and that someone decides who leads and who is in the ISR. The last two topics cover placement (rack awareness, preferred leaders and follower fetching) and the KRaft controller quorum that makes every leadership and ISR decision.

### Placement, preferred leaders and follower fetching

::: plain
If every copy of a document is stored in the same office, one fire destroys all of them. Putting copies in different buildings fixes that. The "preferred leader" is the person who is supposed to be on the front desk by default; after a crisis someone else covers, and later the preferred person is sent back so that the workload is shared fairly.
:::

**Rack awareness.** Setting `broker.rack` on each broker (a rack, or in a cloud deployment an availability zone) makes the replica assignment spread the copies of a partition across distinct racks when a topic is created or reassigned. With RF=3 over three zones, losing a zone loses one copy only, and the `min.insync.replicas=2` rule still holds.

**Preferred leader and imbalance.** The first replica in a partition's assignment is its **preferred leader**. After a restart, leadership moves to another replica and the first broker ends up leading too little. With `auto.leader.rebalance.enable=true` (default), the controller checks every `leader.imbalance.check.interval.seconds` (300) and runs a preferred leader election for partitions whose leader is not the preferred replica (at most 1000 partitions per round in the 4.4.0 controller). The old `leader.imbalance.per.broker.percentage` threshold existed only in ZooKeeper mode and was removed with it. The same can be started by hand with `kafka-leader-election.sh --election-type PREFERRED`. A preferred election only picks a replica that is in the ISR, so it is safe.

**Follower fetching (KIP-392).** By default every consumer reads from the leader, which in a multi-zone cluster means most reads cross zone boundaries, and cloud providers bill that traffic. With follower fetching a consumer sets `client.rack` and the brokers set `replica.selector.class=org.apache.kafka.common.replica.RackAwareReplicaSelector`; the leader then answers a fetch with a "preferred read replica" in the consumer's rack, and the consumer fetches from it. Writes still go to the leader. In a test on Kafka 4.4.0 with the leader on a broker in rack `r3`, a consumer with `client.rack=r1` logged `Updating preferred read replica for partition lag-0 to 11` (the broker in `r1`) after its first fetch from the leader. The follower serves data only up to its own high watermark, so a read from a follower can lag the leader's HW by a fetch cycle.

> **Pitfall:** Follower fetching adds end-to-end latency for consumers equal to the follower's HW delay, and it needs `broker.rack` set on all brokers. Without both sides configured, nothing changes and nothing warns you.

**A worked placement example.** Take six brokers in three zones, two per zone, and a topic with 6 partitions and RF=3. Rack-aware assignment places each partition's three replicas in three different zones, so every partition has one replica per zone and the loss of a whole zone leaves two replicas, which still satisfies `min.insync.replicas=2`. If the topic had been created before `broker.rack` was set, or on a cluster with only two racks and RF=3, two replicas would share a zone and a single zone failure could leave one copy. The check is cheap: `kafka-topics.sh --describe` lists the replica broker IDs of every partition, and mapping them to zones shows at once whether any partition has two replicas in one zone.

**Sizing the cost of follower fetching.** Suppose producers write 100 MB/s into a topic and three consumer groups each read all of it, from a three-zone cluster. Replication traffic is fixed by the design: each byte is copied to two followers in other zones. Without follower fetching, about two thirds of every consumer group's reads cross a zone boundary (the leader is in the consumer's zone only one time in three), so cross-zone consumer traffic is about 200 MB/s for the three groups. With the rack-aware selector that falls to roughly zero. Replication across zones remains, which is why the saving is real but not total.

::: deeper
**Rack-aware assignment.** The assignment algorithm interleaves racks so that replica 1, 2 and 3 of a partition land in different racks when the cluster has enough racks, and keeps the replica count per broker balanced. It does not rebalance existing partitions: after adding a rack, run `kafka-reassign-partitions.sh` (or an operator such as Cruise Control) to move data. Reassignment copies full logs and can saturate disks and network, so throttle it with the replication throttle settings.

**Leader balance versus data balance.** Preferred election fixes only who leads, not where data lives. A broker can lead its fair share and still hold too much data. Leader imbalance also shows up as one broker with disproportionate produce load and CPU.

**Controlled shutdown.** A broker asked to stop first tells the controller (controlled shutdown, described in the Kafka operations guide), which moves leadership of its partitions to other ISR members before the process exits. A rolling restart that waits for the ISR to refill between brokers causes no data loss and only short leader changes. A `kill -9` skips this and relies on the session timeout, so leadership moves later.

> **Interview:** "How do you reduce cross-AZ cost on Kafka?" Set `broker.rack` to the AZ, enable `RackAwareReplicaSelector` on brokers and `client.rack` on consumers so reads come from the same-zone follower (KIP-392); producers still cross zones to reach leaders and followers still replicate across zones, so the saving is on the consumer side, which is typically the larger fan-out.
:::

::: check
?? What is the preferred leader and who restores it?
The first replica in the assignment; the controller's auto leader rebalance (every 300 s by default) or `kafka-leader-election.sh` moves leadership back to it.

?? Which two settings enable follower fetching?
`replica.selector.class=RackAwareReplicaSelector` on brokers and `client.rack` on consumers (with `broker.rack` on brokers).

?? Does follower fetching change where producers write?
No. Producers always write to the leader.
:::

::: resources
- Spec: [KIP-392: Allow consumers to fetch from closest replica](https://cwiki.apache.org/confluence/display/KAFKA/KIP-392%3A+Allow+consumers+to+fetch+from+closest+replica) · the design and the preferred read replica
- Docs: [Kafka operations: balancing leadership](https://kafka.apache.org/43/operations/basic-kafka-operations/) · preferred election and the settings
- Docs: [Rack awareness](https://kafka.apache.org/43/operations/basic-kafka-operations/) · how `broker.rack` shapes assignment
- Repo: [Cruise Control for Apache Kafka](https://github.com/linkedin/cruise-control) · automated rebalancing
:::

### The KRaft controller quorum and metadata log

::: plain
A club keeps its official register of members and rules in a book. Three committee members each hold a copy, and one of them, the chair, is the only one allowed to write. A new entry counts only when at least two committee members have it, and if the chair disappears the remaining two vote a new chair in. Ordinary members (the brokers) do not vote but read the register so they know the current rules.
:::

[[fig:krepl_quorum]]

**What it replaces.** Before KRaft, cluster metadata lived in ZooKeeper and one broker acted as controller, reloading state from ZooKeeper after every election. KRaft (KIP-500) moves the metadata into Kafka itself. A small set of nodes form a **controller quorum** running a Raft-style consensus protocol (KIP-595) over a single-partition internal log, `__cluster_metadata`. Kafka 4.0 removed ZooKeeper entirely.

**Roles.** A node is configured with `process.roles`: `broker`, `controller` or both. Controller nodes are **voters**. One is elected **active controller**; it is the only one that appends to the metadata log. The other voters replicate it by fetching, exactly as followers replicate partitions. A record is committed when a majority of voters have it, so a quorum of 3 survives one failure and a quorum of 5 survives two. Brokers are **observers**: they fetch the same log but do not vote.

**What goes in the log.** Every change is a record: topic and partition creation, partition assignment, leader and ISR changes (the `AlterPartition` results above), broker registration, configuration, ACLs, feature levels and producer ID blocks. The active controller turns an event, for example a broker's session expiring, into records. Brokers apply the records they read to an in-memory **metadata cache** and act on them, for example becoming leader of a partition. Clients ask a broker for metadata and get the answer from that cache, so metadata requests do not touch the controller.

**Brokers and liveness.** A broker registers with the active controller and sends heartbeats every `broker.heartbeat.interval.ms` (2000). If the controller does not receive a heartbeat for `broker.session.timeout.ms` (9000), it fences the broker, removes it from ISRs and elects new leaders from the remaining ISR members. Leader election itself needs no extra communication round: the controller decides, writes a record, and brokers react when they read it.

**Snapshots.** An ever-growing metadata log would make restarts slow. Each node periodically writes a **snapshot** of the full metadata state at a given offset and then discards log segments before it. A snapshot is taken after `metadata.log.max.record.bytes.between.snapshots` bytes of new records (default 20971520, 20 MiB) or after `metadata.log.max.snapshot.interval.ms` (default 3600000, one hour). A restarting node loads the latest snapshot and replays the tail. A voter or broker that is too far behind to catch up from the log fetches a snapshot instead.

**Combined versus dedicated.** With `process.roles=broker,controller` one JVM runs both, which is convenient for development and small deployments, but a broker overload then also threatens the quorum, and the roles cannot be scaled or upgraded independently. Production clusters use three (or five) **dedicated** controller nodes and separate brokers. Controller nodes need little CPU and memory and a fast disk for `metadata.log.dir`.

| Setting | Default | Meaning |
|---|---|---|
| `process.roles` | none | `broker`, `controller` or both |
| `controller.quorum.bootstrap.servers` | empty | where nodes find the quorum (dynamic membership) |
| `controller.quorum.election.timeout.ms` | 1000 | wait before a voter starts an election |
| `controller.quorum.fetch.timeout.ms` | 2000 | no contact from the leader for this long triggers an election |
| `metadata.log.dir` | none | where the metadata log lives (falls back to `log.dirs`) |

> **Pitfall:** Quorum size is not "more is better". Every commit needs a majority acknowledgement, so 5 voters are slower than 3, and an even number gives no extra fault tolerance. If a majority of voters is lost, metadata cannot change: existing leaders keep serving committed data, but no topic can be created, no leader elected and no ISR changed until a majority returns, so writes that depend on an ISR change (`acks=all` with a dead follower) stall. Keep the voters on separate failure domains.

::: deeper
**Pre-vote (KIP-996).** In plain Raft a voter that cannot reach the leader increments its term and starts an election, and its higher term then forces the healthy leader to step down when the partition heals. KIP-996 adds a pre-vote phase: the candidate first asks whether a real election would win, without incrementing its term, so an isolated node cannot disrupt a healthy quorum. It is part of Kafka 4.0.

**Dynamic quorum (KIP-853).** The original KRaft quorum was fixed in a static `controller.quorum.voters` list, so replacing a controller needed a rolling restart of every node. KIP-853 lets voters be added and removed at runtime through the `kafka-metadata-quorum.sh` tool (`add-controller`, `remove-controller`), with the membership itself stored in the log. It is configured with `controller.quorum.bootstrap.servers` and a formatted storage directory (`kafka-storage.sh format` with `--standalone` for a single node start or `--initial-controllers` for a set). A cluster can be inspected with `kafka-metadata-quorum.sh describe --status` and `--replication`, which show the leader, epoch, high watermark and each voter's lag.

**Quorum epoch versus partition leader epoch.** The controller quorum has its own epoch (term) that rises with each election, separate from the leader epochs of data partitions. Mixing them up is a common interview error: the first fences stale controllers, the second fences stale partition leaders.

**ZooKeeper migration.** Migration from ZooKeeper to KRaft was possible on the 3.x line through the ZK-to-KRaft migration (KIP-866) and ends at 3.9, the last release that runs ZooKeeper. Kafka 4.0 cannot start with ZooKeeper, so a ZooKeeper cluster must be migrated on 3.9 (or an earlier supported 3.x) before it upgrades to 4.x. After migration, the metadata version and feature levels are managed with `kafka-features.sh`.

**Failure modes.** A controller failure causes a short pause for metadata changes while a new active controller is elected (seconds with the defaults); data traffic to existing leaders continues. A broker that cannot reach the active controller still serves reads of committed data and `acks=1` writes for its current leaderships but cannot change ISRs, so `acks=all` writes that need an ISR change stall, and it keeps its last view until fenced. A broker whose metadata cache is stale or that was fenced reports it in its logs and in the `MetadataLoader` metrics.

> **Interview:** "What happens when the active controller dies?" The other voters stop receiving its fetch responses, one starts an election after the timeout (pre-vote first, then a real vote), wins with a majority, and becomes active, with the whole committed log intact. Metadata changes pause for seconds; brokers keep serving existing partitions. Because the new controller already has the log, there is no state reload from an external store, which is the large improvement over ZooKeeper mode and why partition counts per cluster could grow.
:::

::: check
?? Which node writes to `__cluster_metadata`, and how many failures does a 3-voter quorum tolerate?
The active controller; one failure (a majority of 2 of 3 must be up).

?? How do brokers learn that a partition has a new leader?
They fetch the metadata log from the quorum and apply the partition change record to their local metadata cache.

?? What does pre-vote prevent?
An isolated voter bumping its term and forcing a healthy leader to step down when it reconnects.
:::

::: resources
- Spec: [KIP-500: Replace ZooKeeper](https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum) · design doc
- Docs: [KRaft operations](https://kafka.apache.org/43/operations/) · official operations guide
- Docs: [The Internals of Apache Kafka: KRaft](https://books.japila.pl/kafka-internals/kraft/) · documents Kafka 3.6
- Spec: [KIP-595: A Raft protocol for the metadata quorum](https://cwiki.apache.org/confluence/display/KAFKA/KIP-595%3A+A+Raft+Protocol+for+the+Metadata+Quorum) · the consensus protocol
- Spec: [KIP-996: Pre-Vote](https://cwiki.apache.org/confluence/display/KAFKA/KIP-996%3A+Pre-Vote) · isolated nodes and elections
- Spec: [KIP-853: KRaft Controller Membership Changes](https://cwiki.apache.org/confluence/display/KAFKA/KIP-853%3A+KRaft+Controller+Membership+Changes) · dynamic quorum
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Replication | followers pull with Fetch; one leader per partition, RF commonly 3 |
| ISR | leader plus followers within `replica.lag.time.max.ms` (30 s) of its end |
| ISR changes | leader sends `AlterPartition`; the controller commits it |
| LEO | next offset a replica will write |
| High watermark | minimum LEO in the ISR; the commit point; consumers read below it |
| Leader epoch | counter per partition leadership; used by followers to truncate exactly |
| `acks=all` | all current ISR members must have the record (default since 3.0) |
| `min.insync.replicas` | minimum ISR size for `acks=all` writes; default 1, use 2 with RF=3 |
| Durable config | RF=3, min ISR 2, acks=all, unclean election off |
| Unclean election | out-of-sync leader: availability gained, data lost; default off |
| ELR (KIP-966) | replicas outside the ISR known to hold committed data; in 4.0, default on new clusters from 4.1 |
| Preferred leader | first replica in the assignment; auto-rebalance every 300 s |
| Follower fetching | `client.rack` + `RackAwareReplicaSelector` (KIP-392) |
| KRaft | Raft quorum, `__cluster_metadata` log, one active controller |
| Quorum size | 3 tolerates 1 failure, 5 tolerates 2; dedicated nodes in production |
| Broker liveness | heartbeat every 2 s; fenced after 9 s without one |
| Snapshots | every 20 MiB of metadata or 1 hour |
| Pre-vote | KIP-996: isolated nodes cannot disrupt a healthy quorum |
| ZooKeeper | removed in 4.0; migrate on 3.9 or earlier first |

### Practice

::: try
1. A topic has RF=3, `min.insync.replicas=1` and a producer with `acks=all`. Describe a sequence of events that loses an acknowledged record, and the two settings that prevent it.
:::

?? Answer to 1
Two followers fall out of the ISR (slow disk, network), so the ISR is the leader alone. A write with `acks=all` is acknowledged by that single copy. The leader's broker then fails permanently. The record exists on no other replica; the partition either goes offline or an out-of-sync replica becomes leader (if unclean election is on), and the acknowledged record is gone. Setting `min.insync.replicas=2` makes the write fail while the ISR is one; keeping `unclean.leader.election.enable=false` stops a stale replica from leading.

::: try
2. Broker A leads partition P at epoch 4 and has appended offsets 100 and 101, but only offset 100 reached the follower B. The ISR is [A, B]. A loses its network, B is elected at epoch 5 and appends new records at 101 and 102. A returns. Explain what each broker holds and how they converge, and whether any `acks=all` producer lost data.
:::

?? Answer to 2
The high watermark was 101, so offset 101 on A was never committed (B did not have it) and no `acks=all` producer was acknowledged for it. When A returns as follower it sends `OffsetsForLeaderEpoch` for epoch 4. B answers that epoch 4 ends at 101. A truncates its record 101 (its own LEO was 102), then fetches B's new records 101 and 102 at epoch 5. No acknowledged data is lost; only the unacknowledged record on A is discarded, and the producer's retry (idempotent) places it again.

::: try
3. Design the Kafka topic and cluster settings for a payments topic in a three-zone on-prem cluster: replication, durability, locality and what you alert on.
:::

?? A solution to 3
RF=3 with `broker.rack` set per zone, `min.insync.replicas=2`, `unclean.leader.election.enable=false`, producers with `acks=all` and idempotence, consumers committing after processing with `client.rack` and `RackAwareReplicaSelector` to read in-zone. Three dedicated controller nodes in separate zones. Alert on `UnderMinIsrPartitionCount` greater than 0, sustained `UnderReplicatedPartitions`, `OfflinePartitionsCount` greater than 0, ISR shrink rate, and consumer lag against retention.

::: try
4. Using only commands on a running KRaft cluster, find out who the active controller is and whether the voters are caught up. Give the commands.
:::

?? A solution to 4

```bash
kafka-metadata-quorum.sh --bootstrap-server broker1:9092 describe --status
kafka-metadata-quorum.sh --bootstrap-server broker1:9092 describe --replication
```

`--status` shows the cluster ID, leader ID, leader epoch, high watermark, the maximum follower lag, the current voters and the observers; `--replication` prints one row per node with `NodeId`, `DirectoryId`, `LogEndOffset`, `Lag`, `LastFetchTimestamp`, `LastCaughtUpTimestamp` and `Status`, where `Status` is `Leader`, `Follower` or `Observer` (brokers are observers). In a local test, the new active controller was visible in `--status` within about two seconds of killing the old one.

### What comes next

The next section, [Producer internals and tuning](#kprod), moves to the client that makes these guarantees visible: how the producer batches and compresses records, how `acks`, retries and idempotence interact with the broker rules above, and how to tune throughput against latency.
