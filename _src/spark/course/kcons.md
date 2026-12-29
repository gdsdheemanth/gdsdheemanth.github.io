This section is for engineers who can write a Kafka consumer but get surprised when a group stalls, replays data or sits idle, and who need to explain in an interview exactly what the client and the broker are doing. It builds on [Kafka basics](#kbasics) (partitions, offsets and the idea of a group), on [Replication, ISR and failure](#krepl) (what a committed record is) and on [Producer internals and tuning](#kprod) (the other end of the pipe). It targets Kafka 4.x, which runs on KRaft, and configuration names and defaults below were checked against the Kafka 4.4 documentation, and the group, rebalance and share-group behaviour was run against a Kafka 4.4.0 cluster.

**What you will be able to do afterwards**

- Trace one trip around the poll loop: fetch settings, `max.poll.records`, the two failure clocks (`session.timeout.ms` and `max.poll.interval.ms`) and what each one does when it fires.
- Choose a commit strategy for a delivery guarantee, explain `__consumer_offsets`, `auto.offset.reset`, offset expiry and `seek`, and design a consumer that stores offsets with its results.
- Measure and interpret consumer lag, and decide between one consumer per thread and a poll thread with workers.
- Compare eager, cooperative and KIP-848 rebalancing, pick an assignor, use static membership for rolling restarts and diagnose a rebalance storm.
- Explain share groups (KIP-932): per-record acknowledgement, locks, delivery counts, and when they beat a consumer group.

**The mental model.** A consumer group is a set of readers that agree, through a broker called the group coordinator, on who reads which partition. Each reader keeps a position per partition and reports it back as a committed offset, which lives in an internal Kafka topic. Membership is kept alive by two independent signals: a heartbeat that says "this process exists" and a poll call that says "this process is making progress". Everything that goes wrong in production is one of three things: the position is committed at the wrong moment (loss or duplicates), a signal is missed (a rebalance), or a rebalance is too expensive (a stall). The newer designs, the KIP-848 protocol and share groups, change who does the coordination and what a partition means, but the vocabulary stays the same.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The consumer and its offsets

The first three topics stay inside one group with stable membership. They cover what one consumer does on each loop, how its position is saved and what the saved position promises, and how the group as a whole is sized and watched. Rebalancing, the moment membership changes, is deliberately left to the next group.

### The poll loop, fetching and the two clocks

::: plain
A consumer is a clerk who keeps asking the warehouse "anything new for me?" The clerk does not leave the desk until there is a worthwhile load, or until half a second passes, and takes at most a fixed number of parcels per round. Two clocks watch the clerk. A short one checks that the clerk is still in the building (a heartbeat every few seconds). A long one checks that the clerk finishes each round of parcels in reasonable time. If either clock runs out, the manager reassigns the clerk's shelves to somebody else.
:::

[[fig:kcons_loop]]

**What one `poll()` does.** The consumer is a client-side state machine. When the application calls `poll()` (or `consume()` in the Python client), the client sends fetch requests to the leaders of the assigned partitions, receives batches, buffers them, and returns records to the caller. The fetch behaviour is controlled by a handful of settings:

| Config | Default | Effect |
|---|---|---|
| `fetch.min.bytes` | 1 | The broker holds a fetch until at least this much data is available |
| `fetch.max.wait.ms` | 500 | ...or until this much time has passed, whichever comes first |
| `fetch.max.bytes` | 50 MiB | Soft cap on one fetch response across all partitions |
| `max.partition.fetch.bytes` | 1 MiB | Soft cap per partition in one response |
| `max.poll.records` | 500 | How many records one `poll()` returns to the application |

The last row is the one people misread. `max.poll.records` does not change what is fetched from the broker: the consumer caches the records of each fetch and hands them out in slices. It controls how much work the application receives per loop, and therefore how long one loop can take. Raising `fetch.min.bytes` trades latency for throughput: fewer, larger responses, but a quiet topic then waits up to `fetch.max.wait.ms` before the first record arrives.

**The two clocks.** With the classic group protocol, a background heartbeat thread sends a heartbeat to the group coordinator every `heartbeat.interval.ms` (3 seconds by default). If the coordinator hears nothing for `session.timeout.ms` (45 seconds by default), it declares the member dead and starts a rebalance. This detects crashed processes, killed pods and partitioned networks. It cannot detect a process that is alive but not working, because the heartbeat thread is separate from the application thread. That is the job of the second clock: `max.poll.interval.ms` (5 minutes by default) is the longest allowed gap between two `poll()` calls. If the application thread is stuck in a slow database call or a deadlock, the client notices that `poll()` was not called in time, leaves the group, and its partitions move to other members. The slow consumer discovers this only later, when its next commit fails because it no longer owns the partition.

| | `session.timeout.ms` | `max.poll.interval.ms` |
|---|---|---|
| Detects | Dead process or network | Stuck or slow processing |
| Signal | Heartbeat from a background thread | Gap between `poll()` calls |
| Default | 45 s | 5 min |
| Typical remedy | Fix GC, network; raise modestly | Lower `max.poll.records`, speed up processing, move work to a pool |

> **Tip:** Keep `heartbeat.interval.ms` at no more than a third of `session.timeout.ms`. The broker also enforces `group.min.session.timeout.ms` (6 seconds) and `group.max.session.timeout.ms` (30 minutes); a client asking for a value outside that range is rejected.

```python
from confluent_kafka import Consumer
c = Consumer({"bootstrap.servers": "broker:9092", "group.id": "billing",
              "enable.auto.commit": False, "auto.offset.reset": "earliest"})
c.subscribe(["orders"])
while running:
    msgs = c.consume(num_messages=500, timeout=1.0)   # one trip around the loop
    for m in msgs:
        process(m)                 # idempotent: replays are possible
    c.commit(asynchronous=False)   # after processing: at-least-once
```

**Threading.** A Java `KafkaConsumer` is not thread-safe: every call must come from one thread (only `wakeup()` may be called from another). There are two sound designs. The simple one is one consumer per thread, each with its own partitions and its own commits, which keeps ordering and offsets straightforward and scales to the partition count. The second is one poll thread that hands records to a worker pool. It lets processing parallelism exceed the partition count, but the poll thread must `pause()` the partitions while workers are busy (so it keeps calling `poll()` and keeps the group membership alive), and offsets may be committed only up to the highest contiguous offset that workers have finished. Getting that wrong turns a fast pool into silent data loss.

::: deeper
**Where the code lives.** In the classic Java client the group logic is in `AbstractCoordinator` and `ConsumerCoordinator`, the heartbeat thread is an inner class of the coordinator, and fetching is done by the fetch buffer and fetch request manager that `poll()` drives. Kafka 4.x ships two consumer implementations behind the same `KafkaConsumer` facade: `ClassicKafkaConsumer`, used when `group.protocol=classic`, and `AsyncKafkaConsumer`, used with `group.protocol=consumer`. The async one runs a background thread that owns all network I/O and the group state machine, while the application thread only enqueues events and reads results, which removes the old problem of group work only progressing when the application calls `poll()`.

**Why the timeouts are separate.** Before the two clocks were split (KIP-62), heartbeats were sent from inside `poll()`. A consumer that needed 40 seconds to process a batch then had to set a session timeout above 40 seconds, which made real crashes slow to detect. The split lets the session timeout stay short for crash detection while `max.poll.interval.ms` is sized to the slowest legitimate batch.

**Static members and the poll interval.** The documentation notes that for a consumer with a non-null `group.instance.id` that reaches `max.poll.interval.ms`, partitions are not reassigned immediately; they wait for the session timeout. Static members therefore tolerate a stuck loop slightly longer.

**Fetch sessions.** A consumer fetching many partitions does not resend the full partition list on every request. Incremental fetch sessions (KIP-227) let the broker remember the set and return only partitions with new data, which is what keeps a consumer of thousands of partitions cheap on an idle topic.

> **Interview:** "A consumer keeps getting kicked out of the group during peak hours. How do you find the cause?" Model answer: check the consumer logs for the message that the member left because the time between polls exceeded `max.poll.interval.ms` (this is a processing problem) versus a session timeout or coordinator disconnect (this is a process, GC or network problem). If it is the poll interval, find what makes a batch slow: a downstream call, a lock, or simply 500 records at 2 seconds each. Fix it by lowering `max.poll.records`, speeding up the per-record work, or moving the work to a pool with `pause()` and `resume()`. Raising `max.poll.interval.ms` is a last resort, because it also delays detection of real hangs.
:::

::: check
?? Your batch takes 7 minutes and the default settings apply. What happens and how do you fix it?
The consumer exceeds `max.poll.interval.ms` (5 minutes), leaves the group, and its commit fails; the partitions are reassigned and the batch is processed again. Lower `max.poll.records`, speed up processing, or process in a worker pool while the poll thread keeps polling with `pause()`.

?? Does a larger `max.poll.records` fetch more data from the broker?
No. Fetch size is governed by `fetch.min.bytes`, `fetch.max.bytes` and `max.partition.fetch.bytes`; `max.poll.records` only limits how many already fetched records `poll()` returns.

?? Why can a deadlocked application thread not be detected by the heartbeat thread?
The heartbeat runs on its own thread and keeps reporting the process alive. Only the gap between `poll()` calls, bounded by `max.poll.interval.ms`, reveals that the application is not progressing.
:::

::: resources
- Docs: [Consumer configs](https://kafka.apache.org/43/configuration/consumer-configs/) · every setting above with its default
- Book: [The Internals of Apache Kafka: consumer groups](https://books.japila.pl/kafka-internals/consumer-groups/) · coordinator and consumer internals, documents Kafka 3.6
- Docs: [Consumer API design](https://kafka.apache.org/43/design/design/#consumer-position) · position, polling and the pull model
- Spec: [KIP-62: Allow consumer to send heartbeats from a background thread](https://cwiki.apache.org/confluence/display/KAFKA/KIP-62%3A+Allow+consumer+to+send+heartbeats+from+a+background+thread) · why there are two clocks
- Spec: [KIP-227: Incremental fetch requests](https://cwiki.apache.org/confluence/display/KAFKA/KIP-227%3A+Introduce+Incremental+FetchRequests+to+Increase+Partition+Scalability) · fetch sessions
:::

### Offsets, commits and delivery semantics

::: plain
A bookmark is only useful if you move it at the right time. Move it before reading the page and a power cut loses the page for good. Move it after reading and a power cut means you read the page twice. A commit is Kafka's bookmark, stored in Kafka itself, and every delivery guarantee is a rule about when to move it.
:::

[[fig:kcons_commit]]

**What a committed offset is.** A commit stores, for the tuple (group, topic, partition), the offset of the next record to read, together with metadata and a timestamp. The group coordinator writes it as a record into the internal `__consumer_offsets` topic, which is compacted so only the latest commit per key survives, and replicated like any topic. A restarted or re-assigned consumer asks the coordinator for the committed offset and resumes there. Committing is a request to the broker, not a local write, which is why its timing and cost matter.

**Choosing when to commit.**

| Strategy | Crash behaviour | Result |
|---|---|---|
| Commit after processing | Replays records since the last commit | At-least-once |
| Commit before processing | Skips records committed but not processed | At-most-once |
| `enable.auto.commit=true` (every `auto.commit.interval.ms`, 5 s) | Depends on timing | Roughly at-least-once, but the guarantee is vague |
| Offsets stored with the results in one transaction | Neither | Effectively exactly-once into that store |

Auto-commit is on by default and does its work inside `poll()`: when the interval has passed, the next `poll()` commits the offsets returned by the previous one. That is safe only if every record returned has been fully processed by the time `poll()` is called again. If processing is handed to another thread, auto-commit can mark records as done that are still in a queue, and a crash loses them. For anything that matters, turn auto-commit off and commit explicitly.

**Sync, async and the batch size.** `commitSync` blocks until the broker answers and retries retriable errors, so it is the right call at shutdown and when a rebalance is about to take partitions away. `commitAsync` returns immediately and reports through a callback; it does not retry, because a retry of an older commit could land after a newer one and move the position backwards. A common pattern is async commits in the loop and one sync commit in the `finally` block. Committing after every record is correct but expensive; committing after every batch gives a replay window of one batch.

**Where a consumer starts.** If the group has no committed offset for a partition, or the committed offset is out of range, `auto.offset.reset` decides: `latest` (the default), `earliest`, `none` (throw an exception), or (Java client) `by_duration:<ISO 8601 duration>` such as `by_duration:PT6H` for "six hours before now", which the documentation lists in Kafka 4.0 and later. `earliest` for a new group on a big topic means reprocessing history, so choose deliberately.

**Moving by hand.** `seek(partition, offset)`, `seekToBeginning` and `seekToEnd` reposition a consumer in code, and `offsetsForTimes` translates a timestamp into the first offset at or after it, which is how you replay "everything since 02:00". On the command line, `kafka-consumer-groups.sh --reset-offsets` does the same for a stopped group, and supports shifting by duration, to a datetime, or to a specific offset, with `--dry-run` to preview.

> **Pitfall:** Committed offsets expire independently of log retention. For a subscribed group, offsets are discarded when `offsets.retention.minutes` (10,080, seven days) has passed since the group became empty. A service that is down for a long weekend plus a few days restarts according to `auto.offset.reset`: `latest` silently skips the backlog, `earliest` replays everything. Alert on a group being empty rather than finding out afterwards.

**Exactly-once into an external store.** When the sink is a database, the strongest pattern does not use Kafka's offsets at all. Write the results and the consumed offsets in one database transaction. On startup, assign the partitions manually or in a rebalance listener, read the stored offsets, and `seek()` to them. A crash then either committed both the data and the position or neither. Kafka-to-Kafka pipelines get the equivalent through transactions, covered in [Transactions and exactly-once semantics](#ktxn).

::: deeper
**Commit protocol internals.** An offset commit is an `OffsetCommit` request to the coordinator, which appends to `__consumer_offsets` and answers once the write is replicated at the topic's `min.insync.replicas` settings. In the classic protocol the request carries the member's generation; a commit from a member of an old generation is rejected, which is how a consumer that was kicked out for slow processing learns it no longer owns the partition (`CommitFailedException`, or `RebalanceInProgressException` during a rebalance). With KIP-848 the equivalent check uses the member epoch.

**What to commit.** The offset to commit is the last processed offset plus one. Committing the last processed offset itself replays that record on every restart. Python and Java clients both commit "the position" by default when no explicit offsets are given, which is the offset after the last record returned by `poll()`, not the last record fully processed. Explicit offsets per partition are the correct tool for worker pools.

**Rebalance listeners.** `onPartitionsRevoked` is the last chance to commit work done for partitions that are about to leave (with eager rebalancing it fires for every partition), and `onPartitionsAssigned` is where a database-backed design seeks to its stored offsets. Under cooperative rebalancing only the moving partitions are revoked, and `onPartitionsLost` handles partitions that were taken without a chance to commit.

**Offsets and transactions.** A consumer reading transactional topics sets `isolation.level=read_committed` (the default is `read_uncommitted`) so `poll()` returns only committed transactional records, and a Kafka transaction can include the consumer's offsets with `sendOffsetsToTransaction`. That is the Kafka-native form of the "offsets with results" pattern.

> **Interview:** "How do you get exactly-once processing from a consumer?" Model answer: Kafka itself gives at-least-once with a manual commit after processing. To get effectively exactly-once, make the effect atomic with the position. For a database sink, store offsets in the same transaction as the output and seek to them on start. For Kafka output, use a transactional producer and send the consumed offsets inside the transaction. Where neither is possible, make the sink idempotent with a natural key so that replays are harmless. Auto-commit cannot provide any of this.
:::

::: check
?? Why is `commitAsync` not retried automatically?
A retried older commit could arrive after a newer one and move the committed position backwards. The usual pattern is async in the loop and a final sync commit at shutdown.

?? A group is down for 9 days and then restarts. What decides where it reads from?
Its offsets were deleted after `offsets.retention.minutes` (7 days) of the group being empty, so `auto.offset.reset` decides: `latest` skips the backlog, `earliest` replays the whole log, `none` fails.

?? What offset do you commit after processing the record at offset 41?
42, the offset of the next record to read.
:::

::: resources
- Docs: [Consumer configs](https://kafka.apache.org/43/configuration/consumer-configs/) · `enable.auto.commit`, `auto.offset.reset`, `isolation.level`
- Docs: [Broker configs](https://kafka.apache.org/43/configuration/broker-configs/) · `offsets.retention.minutes`
- Docs: [Message delivery semantics](https://kafka.apache.org/43/design/design/#message-delivery-semantics) · the official statement of what each guarantee means
- Docs: [KafkaConsumer Javadoc](https://kafka.apache.org/43/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html) · commit, seek, pause, wakeup and thread-safety rules
- Docs: [Managing consumer groups](https://kafka.apache.org/43/operations/basic-kafka-operations/#managing-consumer-groups) · `kafka-consumer-groups.sh` describe and reset
:::

### Groups, partitions and consumer lag

::: plain
A group is a team sharing a pile of numbered mailboxes. Each mailbox is handled by exactly one team member at a time, so a team larger than the number of mailboxes just has people standing around. Lag is the height of the unread mail in each mailbox, and it is the single number that tells you whether the team is keeping up.
:::

[[fig:kGroups]]

**How a group divides work.** Every consumer with the same `group.id` that subscribes to a topic joins one group. The group coordinator, a broker chosen by hashing the group id to a partition of `__consumer_offsets` (the leader of that partition is the coordinator), tracks membership and committed offsets. Partitions are divided so that each is owned by exactly one member. Three consequences follow, and interviewers like all of them:

- **Parallelism is capped by the partition count.** With 12 partitions, 12 members each own one; a 13th and beyond are idle standbys. They are not useless, because they take over when a member dies, but they add no throughput.
- **Different groups are independent.** Each group has its own committed offsets, so a billing group and an analytics group both read the full topic without affecting each other. This is the publish-subscribe half of Kafka; the queue half is one group.
- **Ordering holds within a partition.** A member sees a partition's records in offset order, so per-key order survives as long as key-to-partition mapping and ownership are stable.

A consumer can also skip groups entirely with manual `assign()`: it chooses its own partitions, there is no rebalancing and no membership, but it also gets no failover. Stream processors and some CDC tools use this.

**Lag.** For one partition, lag is the log end offset minus the committed offset (the committed offset is "next to read", so a fully caught-up group has lag 0). Group lag is the sum, and the useful view is per partition, because one hot or stuck partition hides inside a healthy-looking total.

```bash
kafka-consumer-groups.sh --bootstrap-server broker:9092 --describe --group billing
# GROUP    TOPIC   PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG  CONSUMER-ID  HOST  CLIENT-ID
```

The `--describe` output also shows which member owns each partition (the `CONSUMER-ID`, `HOST` and `CLIENT-ID` columns), and `--describe --state` and `--describe --members` show the group state (with the coordinator and assignment strategy) and the member list. For a group on the KIP-848 protocol, `--members --verbose` adds `CURRENT-EPOCH`, `CURRENT-ASSIGNMENT`, `TARGET-EPOCH` and `TARGET-ASSIGNMENT` columns, which makes a reconciliation in progress visible. In steady operation the same numbers come from client metrics (`records-lag-max` and `records-lag` per partition on the consumer) or from an exporter that reads the offsets topic and the log end offsets. The common alerting mistake is to alert on absolute lag. Lag of 100,000 records is nothing for a topic that receives 50,000 per second and a disaster for one that receives 10 per day. Alert on lag growing over time, or on lag expressed as time (lag divided by recent consumption rate), plus on groups that are empty.

**Reading lag correctly.** Growing lag means consumption is slower than production, but the cause differs:

| Pattern | Likely cause |
|---|---|
| All partitions growing evenly | Consumers too slow overall: scale out (up to the partition count) or speed up processing |
| One partition growing | Hot key, skew, or one slow or stuck member |
| Lag sawtooth that resets to zero | Batch consumers that catch up each run; usually fine |
| Lag stable but not zero | Normal under steady load; check time-lag instead |
| No movement at all, committed offsets static | Group stuck, empty, or rebalancing continuously |

**Sizing a group.** Pick the partition count from the peak throughput you need divided by what one consumer can sustain, then add headroom, because partitions are hard to change later (see the key mapping pitfall in [Kafka basics](#kbasics)). Fewer, larger consumers are usually more efficient than many tiny ones, because each consumer holds fetch buffers per partition (up to `max.partition.fetch.bytes` each) and each member adds heartbeat and rebalance work.

::: deeper
**Finding the coordinator.** The coordinator for a group is the leader of partition `abs(hash(group.id)) % offsets.topic.num.partitions` of `__consumer_offsets` (50 partitions by default). Losing that broker triggers a coordinator move: the new leader loads the group's state by replaying that partition, during which the group briefly cannot commit or rebalance. This is one reason `offsets.topic.replication.factor` defaults to 3 (a single-broker development cluster must lower it to 1), and why `__consumer_offsets` must be healthy for any group to work.

**Group states.** A classic group moves through Empty, PreparingRebalance, CompletingRebalance, Stable and Dead (the `GroupState` enum used by the tools also has `Assigning` and `Reconciling`, which belong to groups on the new protocol). `kafka-consumer-groups.sh --describe --state` shows it, and a group that never leaves PreparingRebalance is the signature of a member that never rejoins. A new group also waits `group.initial.rebalance.delay.ms` (3 seconds) for more members to join before the first rebalance, which avoids a flurry of rebalances while a fleet starts.

**Lag is relative to the committed offset, not the position.** A consumer may have fetched and processed far beyond what it has committed; lag computed from commits overstates delay by the commit lag. Client metrics measure from the consumer's position instead, which is why the two numbers can disagree. A group that processes but never commits shows large lag and no data loss until it restarts.

**Isolation level and lag.** A `read_committed` consumer cannot read past the last stable offset, which is held back by the oldest open transaction. A single hung producer transaction therefore stalls every read-committed group on that partition, and the stall looks like zero consumption with growing lag.

> **Interview:** "Lag on one partition keeps growing while the others are fine. What do you check?" Model answer: first which member owns that partition and whether it is healthy (`--describe` shows this), then whether the key distribution sends a hot key there, then the records themselves (a large or poison record that makes one consumer slow or retry forever), then whether the partition's leader broker is slow. If skew is the cause, the fix is a better key or a salted key and more partitions, not more consumers, because the single owner cannot be split.
:::

::: check
?? Why does adding consumers beyond the partition count not help throughput?
Each partition is owned by one member of a group, so extra members receive no partitions. They only serve as standbys.

?? Two applications must each process every record of a topic. How do you set that up?
Give each a different `group.id`. Groups track offsets independently.

?? Why is a fixed lag threshold a poor alert?
The same number of records means very different delays at different throughputs. Alert on lag growth or time-lag instead, and on empty groups.
:::

::: resources
- Docs: [Managing consumer groups](https://kafka.apache.org/43/operations/basic-kafka-operations/#managing-consumer-groups) · `--describe`, `--state`, `--members`, `--reset-offsets`
- Docs: [Consumer monitoring metrics](https://kafka.apache.org/43/operations/monitoring/#consumer-monitoring) · `records-lag-max` and fetch metrics
- Book: [The Internals of Apache Kafka: consumer groups](https://books.japila.pl/kafka-internals/consumer-groups/) · group states and coordinator, documents Kafka 3.6
- Docs: [Kafka consumer design](https://kafka.apache.org/43/design/design/#the-consumer) · pull model and group semantics
:::

## Rebalancing

A group is dynamic. Members join, crash, are redeployed or are autoscaled, and topics gain partitions. Each change forces a reassignment, called a rebalance, and the cost of that reassignment decides whether routine operations are invisible or cause minutes of stalled consumption. Two designs cover it today: the classic protocol, where the clients coordinate through a group leader, and the KIP-848 consumer protocol, where the broker does the coordinating.

### The classic protocol: eager, cooperative, assignors, static members

::: plain
Imagine a team where every chair swap means everyone stands up, puts down their work, and waits while one person redraws the seating chart. That is eager rebalancing. Cooperative rebalancing says only the people who actually change desks stand up. Static membership says a colleague who steps out for a coffee keeps their desk if they are back before the timer runs out.
:::

[[fig:kcons_rebalance]]

**The eager protocol.** A rebalance starts when a member joins, leaves or is declared dead, or when subscribed topics change. Every member sends `JoinGroup`. The coordinator picks one as group leader and gives it the member list and subscriptions; the leader computes the assignment with the configured assignor and returns it in `SyncGroup`. In the eager variant, every member must first revoke all its partitions (committing in `onPartitionsRevoked`) before rejoining. Nobody consumes between the revoke and the sync, even for partitions that end up with the same owner. The pause is as long as the slowest member needs to revoke and rejoin, and with a hundred members and heavy processing it reaches tens of seconds.

**Assignors** decide which member gets which partition, set with `partition.assignment.strategy`:

| Assignor | Behaviour | Note |
|---|---|---|
| `RangeAssignor` | Contiguous ranges per topic | Uneven when partition counts do not divide evenly; co-partitions topics so joins align |
| `RoundRobinAssignor` | Spreads all partitions in turn | Even, but moves many partitions on every change |
| `StickyAssignor` | Even, and keeps previous owners where possible | Fewer moves, still eager |
| `CooperativeStickyAssignor` | Sticky, with incremental revocation | Needed for cooperative rebalancing |

**Cooperative rebalancing** (KIP-429, Kafka 2.4) changes the rule: a member keeps its partitions through the first round and revokes only those the new assignment gives to someone else. A second round then hands the revoked partitions to their new owners. Partitions that did not move never stop being consumed. Enable it by listing `CooperativeStickyAssignor` in `partition.assignment.strategy`. The default list is `[RangeAssignor, CooperativeStickyAssignor]`, which still behaves eagerly (Range) until every member has dropped `RangeAssignor`; the documentation describes that as an upgrade with a single rolling bounce. A group configured with a different old assignor needs two steps, first adding the cooperative assignor alongside the old one, then removing the old one, because members must agree on a protocol they all support. A run with six partitions and a second member joining showed the difference: with `RangeAssignor` the first member revoked all six partitions and got three back, with `CooperativeStickyAssignor` it revoked only the three that moved, and the new member received them one heartbeat round later.

**Static membership** (KIP-345). A dynamic member gets a new identity every time it joins, so every restart is a leave plus a join, which is two rebalances. Setting a unique `group.instance.id` per instance makes the member static: when it restarts within `session.timeout.ms` and rejoins with the same id, it gets its old partitions back with no rebalance at all. The trade-off is slower detection of a really dead member, since its partitions stay parked until the session times out, so static membership usually comes with a larger session timeout. Rolling deployments, where each pod restarts in turn, are the use case; the instance id must be unique across live members, and two pods with the same id cause the older one to be fenced (a run showed it fail with `FencedInstanceIdException`). A run with a 30 s session timeout confirmed the main claim: a member stopped and restarted with the same `group.instance.id` after 5 s got its three partitions back, and the other member saw no rebalance callbacks.

> **Tip:** On Kubernetes, derive `group.instance.id` from the StatefulSet pod name so that a restarted pod comes back with the same identity.

**Rebalance storms.** A storm is a rebalance that triggers another. The usual causes:

1. Batches that exceed `max.poll.interval.ms`: the member leaves, rejoins, gets the same slow batch again and leaves again. Fix the processing time or lower `max.poll.records`.
2. Restarts or autoscaling without static membership, each causing two rebalances; a rolling restart of N pods costs 2N.
3. Heartbeats missed because of long GC pauses, CPU starvation or network blips, with a session timeout set too tight.
4. A flapping health check or an out-of-memory loop that keeps killing members.
5. Topic metadata changes, for example a regex subscription that matches new topics every few minutes.

The remedy list is the cause list read backwards: static membership, cooperative assignor, realistic timeouts, bounded batch time, and stable subscriptions.

::: deeper
**Generations and fencing.** Each completed rebalance increments the group's generation. Every commit, heartbeat and sync request carries the generation, and a request from an old generation is rejected with `ILLEGAL_GENERATION` or `REBALANCE_IN_PROGRESS`. That fencing is what stops a zombie member (one that was kicked out but is still running) from committing offsets over the new owner's work.

**Why the eager barrier is expensive.** The coordinator cannot complete a rebalance until every member has joined, so one member with a long `onPartitionsRevoked` (for example flushing a large buffer) holds the whole group. Cooperative rebalancing shrinks the barrier to the members that actually lose partitions, but still has one: both rounds run through `JoinGroup` and `SyncGroup`.

**Stateful clients.** Kafka Streams and consumers that keep local state pay much more for a partition move than for a pause, because state must be rebuilt. This is the main reason sticky assignment matters, and why cooperative rebalancing came from the Streams work (see the Confluent post below). Streams has its own assignor and warm-up replicas; see [Kafka Streams](#kstreams).

**Assignor choice for joins.** If two topics are consumed together and joined by key, they must be partitioned identically and their partitions with the same number must go to the same member. `RangeAssignor` does that by design; round robin and sticky assignors do not.

> **Interview:** "Rolling restart of a consumer fleet makes lag spike every time. Why, and how do you stop it?" Model answer: each restart removes a member and adds a new one, and with the eager protocol each of those is a stop-the-world rebalance, so the fleet is repeatedly paused. Use static membership with a stable `group.instance.id` and a session timeout longer than a restart, so a restarted instance reclaims its partitions without a rebalance, and move to the cooperative sticky assignor so the remaining rebalances only move what changed. The longer-term fix is the KIP-848 protocol.
:::

::: check
?? What is the difference between eager and cooperative rebalancing?
Eager revokes every partition from every member before reassigning, so the whole group pauses. Cooperative revokes only the partitions that move, in two rounds, so the rest continue consuming.

?? What does a static `group.instance.id` change, and what does it cost?
A restart within the session timeout reclaims the same partitions with no rebalance. It delays detection of a truly dead member until the session times out.

?? A consumer repeatedly joins and leaves with no crashes. What is the first thing to check?
Whether processing a batch exceeds `max.poll.interval.ms`, which makes the member leave on its own.
:::

::: resources
- Blog: [Incremental cooperative rebalancing](https://www.confluent.io/blog/cooperative-rebalancing-in-kafka-streams-consumer-ksqldb/) · Confluent on KIP-429 and why eager rebalancing hurts
- Spec: [KIP-429: Kafka Consumer Incremental Rebalance Protocol](https://cwiki.apache.org/confluence/display/KAFKA/KIP-429%3A+Kafka+Consumer+Incremental+Rebalance+Protocol) · design of the two-round revocation
- Spec: [KIP-345: Static membership](https://cwiki.apache.org/confluence/display/KAFKA/KIP-345%3A+Introduce+static+membership+protocol+to+reduce+consumer+rebalances) · `group.instance.id`
- Docs: [Consumer configs](https://kafka.apache.org/43/configuration/consumer-configs/) · `partition.assignment.strategy`, `group.instance.id`
- Book: [The Internals of Apache Kafka: consumer groups](https://books.japila.pl/kafka-internals/consumer-groups/) · JoinGroup and SyncGroup flow, documents Kafka 3.6
:::

### The KIP-848 consumer protocol and server-side assignment

::: plain
In the classic design the team elects a member to draw the seating chart, and nobody moves until the chart is final. KIP-848 gives the job to the office manager (the broker). The manager works out the new chart, and tells each person individually only what they must give up or pick up. People who are not affected carry on, and nobody waits for a meeting of the whole team.
:::

**Why a new protocol.** The classic protocol has three structural problems. Assignment runs in a client, so every client library needs its own assignor logic. A global barrier (`JoinGroup` then `SyncGroup`) means one slow member delays everyone. And the group leader client must know every member's subscription, which becomes heavy for large groups. KIP-848, "The Next Generation of the Consumer Rebalance Protocol", moves coordination to the broker and removes the barrier. It was announced as generally available in Kafka 4.0 and is enabled per consumer.

```properties
group.protocol=consumer
group.remote.assignor=uniform   # optional; default is the first entry of group.consumer.assignors
# session.timeout.ms and heartbeat.interval.ms are not supported with this protocol
```

**How it works.** The consumer sends a periodic `ConsumerGroupHeartbeat` request to the group coordinator. The first one joins the group; later ones carry the member's subscription, its currently owned partitions and its member epoch, and double as the liveness signal. The coordinator keeps, for the group, a group epoch (bumped whenever membership or subscriptions change) and, for each member, a target assignment computed on the broker by a server-side assignor. The coordinator then reconciles each member toward its target one heartbeat at a time:

1. The heartbeat response tells a member which partitions to revoke (those in its current set but not in its target).
2. The member revokes them, stops fetching, and reports its new owned set in the next heartbeat.
3. Only once a partition has been released does the coordinator let its new owner take it, so a partition is never owned by two members at once.
4. The member receives the new partitions in a later heartbeat response and starts fetching.

There is no moment at which everyone stops. A member whose target equals its current set never notices the rebalance, and consumption of unmoved partitions continues. Heartbeat and session timeouts are now broker settings that apply to the whole cluster: `group.consumer.heartbeat.interval.ms` (5 seconds by default) and `group.consumer.session.timeout.ms` (45 seconds). Per-consumer `session.timeout.ms` and `heartbeat.interval.ms` are not supported in this mode, which gives operators one place to set failure detection.

**Assignors.** The broker's `group.consumer.assignors` lists the built-in server-side assignors, `uniform` and `range`, with the first entry the default; a client may pick one with `group.remote.assignor`. The `uniform` assignor aims at balance while keeping existing assignments sticky. Custom client-side assignors from the classic protocol do not carry over, so a group that depends on a bespoke `ConsumerPartitionAssignor` must keep the classic protocol or rewrite it as a server-side assignor.

**Rolling out.** Both protocols can coexist in the broker (`group.coordinator.rebalance.protocols` defaults to `classic,consumer,streams`, a setting the documentation marks deprecated and to be removed in Kafka 5.0, after which feature versions managed with `kafka-features.sh` control it). Existing groups are migrated by restarting members with `group.protocol=consumer`: the group converts from classic to consumer when the first such member joins (online, only if its classic assignor does not embed custom metadata) or when it is empty (offline). The Kafka documentation (the consumer rebalance protocol page, following KIP-1274) expects `KafkaConsumer` to default to the new protocol in Kafka 5.0 and to drop the classic protocol on the client in 6.0, while brokers keep supporting it, so plan the migration.

> **Pitfall:** Do not copy classic settings into new consumers. `session.timeout.ms`, `heartbeat.interval.ms` and `partition.assignment.strategy` cannot be used under `group.protocol=consumer`: the Java consumer constructor throws a `ConfigException` (for example "session.timeout.ms cannot be set when group.protocol=CONSUMER"), which a run on 4.4.0 confirmed, and the documentation lists them as no longer usable. Check the broker values instead, and remember they apply to every group that uses the protocol.

::: deeper
**State on the broker.** The coordinator keeps group state, epochs and assignments in a state machine on top of `__consumer_offsets`, the same internal topic that holds commits. A coordinator failover replays this state, so a new coordinator resumes reconciliation from the last durable epoch. The coordinator runtime batches appends (`group.coordinator.append.linger.ms` controls how long it waits to batch), which is a throughput lever for clusters with many groups.

**Epoch fencing.** The member epoch plays the role of the classic generation. A heartbeat or commit with a stale epoch is fenced, so a member that lost its partitions while paused cannot commit over the new owner. The difference is granularity: epochs are per member and advance when that member's assignment changes, not for the whole group at once.

**Assignment cost.** Because the target is computed on the broker, assignor work scales with group size on the coordinator. Since Kafka 4.3 the interval between assignment updates for a group is a setting, `group.consumer.assignment.interval.ms` (1 second by default), with broker-side minimum and maximum bounds (`group.consumer.min.assignment.interval.ms`, 0 by default, and `group.consumer.max.assignment.interval.ms`, 15 seconds), so one huge group cannot monopolize the coordinator.

**What does not change.** One partition still has one owner in a group, commits still go to `__consumer_offsets`, and lag is read the same way. Ordering, offset semantics and rebalance listener callbacks (`onPartitionsRevoked`, `onPartitionsAssigned`, `onPartitionsLost`) keep their meaning, but the callbacks fire per member as that member's assignment changes, not in a synchronized wave.

> **Interview:** "What problem does KIP-848 solve and what do you give up?" Model answer: it removes the group-wide synchronization barrier and moves assignment to the broker, so rebalances become incremental and per-member, large groups and rolling restarts stop causing stalls, and every client gets the same assignor instead of reimplementing it. The costs are that custom client-side assignors are gone, failure-detection timeouts become broker-wide settings, and it needs brokers on a version that supports it. For a team already on cooperative sticky and static membership the gain is smaller, but for large or autoscaled groups it is substantial.
:::

::: check
?? Who computes assignments under KIP-848, and how do members learn them?
The group coordinator on the broker computes a target assignment with a server-side assignor and reconciles each member to it through its heartbeat responses.

?? Where do you set the session timeout for consumers using `group.protocol=consumer`?
On the broker, with `group.consumer.session.timeout.ms` (45 s default). The client `session.timeout.ms` is not supported in this mode.

?? Why can a partition never have two owners during a KIP-848 rebalance?
The coordinator releases it to the new owner only after the old owner has reported it revoked, and stale epochs are fenced.
:::

::: resources
- Spec: [KIP-848](https://cwiki.apache.org/confluence/display/KAFKA/KIP-848%3A+The+Next+Generation+of+the+Consumer+Rebalance+Protocol) · design doc: heartbeat RPC, epochs, reconciliation
- Docs: [Broker configs](https://kafka.apache.org/43/configuration/broker-configs/) · `group.consumer.*` settings and `group.coordinator.rebalance.protocols`
- Docs: [Consumer configs](https://kafka.apache.org/43/configuration/consumer-configs/) · `group.protocol`, `group.remote.assignor`
- Docs: [Kafka upgrade notes](https://kafka.apache.org/43/getting-started/upgrade/) · what each release changes for the group protocol
- Blog: [Incremental cooperative rebalancing](https://www.confluent.io/blog/cooperative-rebalancing-in-kafka-streams-consumer-ksqldb/) · the client-side step that preceded it
:::

## Queues on Kafka

### Share groups (KIP-932)

::: plain
A consumer group is a set of cashiers each with their own aisle: ordered, but a long queue in one aisle cannot be helped by the cashier next door. A share group is one shared line for all cashiers. Whoever is free takes the next customer and signals "done", "not me, give it to someone else" or "this order is broken". Order is lost, but every cashier stays busy.
:::

[[fig:groups]]

[[fig:kcons_share]]

**Why they exist.** A consumer group ties parallelism to partitions. If 6 partitions feed 40 slow workers (for example calls to a rate-limited API), only 6 workers work. Raising the partition count is a heavy, mostly irreversible change, and a single slow record blocks everything behind it in its partition. Teams therefore bolted on a separate queue system. KIP-932, "Queues for Kafka", adds share groups so that several consumers cooperatively read the same partitions with per-record acknowledgement. In this section's timeline it reached early access in Kafka 4.0, preview in 4.1 and production-ready in 4.2, with additional tuning configs in 4.3.

**The model.** A share group is a different kind of group with its own protocol. Its members are not assigned exclusive partitions. Instead, the broker tracks the state of records in each share-partition: a range of offsets that is in flight is tracked, and each record is in one of these states:

| State | Meaning |
|---|---|
| Available | Can be delivered to a member |
| Acquired | Delivered to one member, which holds a lock for a limited time |
| Acknowledged | Processed successfully, never delivered again |
| Archived | Gave up: rejected, or delivery attempts exhausted |

A member polls and receives records that move to Acquired for it; other members receive different records of the same partition. The member then acknowledges each record, in the Java `KafkaShareConsumer`, with one of:

- **accept**: processed, the record becomes Acknowledged;
- **release**: give it back; it becomes Available and another delivery is attempted;
- **reject**: it can never be processed; it becomes Archived;
- **renew**: extend the acquisition lock for slow processing (KIP-1222).

If a member does nothing before the lock expires, or dies, the record is released automatically and its delivery count is incremented. The lock duration is `group.share.record.lock.duration.ms` (30 seconds by default; the setting itself accepts 1 second to 1 hour, but the broker also enforces `group.share.min.record.lock.duration.ms` and `group.share.max.record.lock.duration.ms`, 15 and 60 seconds by default, so the effective range is 15 to 60 seconds unless those are changed), and the number of records one share-partition may have in flight is bounded by `group.share.partition.max.record.locks` (2,000 by default). Since Kafka 4.3 (KIP-1240) the lock duration, the delivery count limit and the lock cap can also be set per group with dynamic group configs named without the `group.` prefix (`share.record.lock.duration.ms`, `share.delivery.count.limit`, `share.partition.max.record.locks`), within the broker minimum and maximum.

**Poison messages.** Every delivery increments the record's delivery count. When the count reaches `group.share.delivery.count.limit` (5 by default, allowed 2 to 10), the record is archived instead of redelivered, so a record that crashes every worker does not retry forever. A run on 4.4.0 with explicit acknowledgement showed the effect: a record released on every delivery came back with `deliveryCount` 1, 2, 3, 4 and 5 and was not delivered a sixth time, and `kafka-share-groups.sh --describe` then reported the group's `START-OFFSET` and `LAG` per partition. In Kafka 4.2 and 4.3 what happens to it afterwards (a dead-letter topic, an alert) is the application's job, for example by rejecting explicitly after logging; share groups themselves do not write a dead-letter topic. Kafka 4.4 adds optional share group dead-letter queue support (KIP-1191, enabled through the `share.version` feature), where released-beyond-limit and rejected records become eligible for a configured DLQ topic.

**Share groups versus consumer groups.**

| | Consumer group | Share group |
|---|---|---|
| Parallelism | At most partitions | Independent of partition count |
| Ordering | Per partition | None guaranteed |
| Acknowledgement | Offset position per partition | Per record |
| Failure handling | Whole partition re-read from commit | Only unacknowledged records redelivered |
| Replay | Seek to any offset | Records are consumed once; no rewind |
| Use for | Event streams, stateful processing, ordered per key | Job queues, fan-out of slow independent tasks |

Use a consumer group when order per key, stateful processing or replay matters. Use a share group when tasks are independent, processing time varies, and you want to scale workers freely. The two read the same topic, so one topic can feed both a stream processor and a worker pool.

> **Pitfall:** Share groups give at-least-once delivery. A record whose lock expires while a slow worker is still processing it is delivered to someone else, so handlers must be idempotent, and long jobs should renew the lock or finish within `group.share.record.lock.duration.ms`.

::: deeper
**Where the state lives.** The state of each share-partition (which offsets are acknowledged, delivery counts) is kept by a share coordinator in an internal topic, and the share-partition leader holds the in-flight state in memory. Share groups depend on the `share.version` feature, managed with `kafka-features.sh`: on a cluster freshly formatted with the 4.4.0 storage tool, `kafka-features.sh describe` showed `share.version` finalized at 2 and share groups worked with no extra setting, while an upgraded cluster has to raise it. The `group.coordinator.rebalance.protocols` setting (default `classic,consumer,streams`, deprecated) accepts `share` as a value but the default list does not contain it. Share group members use their own heartbeat protocol with broker-side settings, for example `group.share.heartbeat.interval.ms` (5 seconds) and `group.share.session.timeout.ms` (45 seconds).

**Offsets are not a position.** A share group does not have a committed offset in the consumer sense, because records are acknowledged individually and out of order. The broker tracks a start offset plus a map of in-flight and finished records, which is why tools that show lag differ for share groups and why there is no `seek` for rewinding.

**Ordering.** Records from one partition can be handed to different members, and a released record is redelivered after later ones, so the order of processing is not the order of offsets. If order matters for a key, use a consumer group.

> **Interview:** "When would you choose a share group over adding partitions?" Model answer: when the bottleneck is worker concurrency, not data volume: slow, variable-duration, independent tasks such as calls to an external service or image jobs. More partitions raise broker-side cost and cannot be reduced, and one slow record still blocks its partition. A share group scales workers independently of partitions, redelivers just the failed record, and caps retries with the delivery count limit. Use a consumer group when per-key order, state or replay is required, since a share group offers neither.
:::

::: check
?? Name the four acknowledgement actions in a share group and what each does.
Accept marks it done; release makes it available for another attempt; reject archives it as unprocessable; renew extends the acquisition lock.

?? A record crashes every worker that receives it. How does a share group stop the loop?
Each delivery increments a count and, at `group.share.delivery.count.limit` (5 by default), the record is archived instead of redelivered.

?? Why can't a share group guarantee ordering?
Records of one partition are handed to different members concurrently and released records are redelivered later, so processing order differs from offset order.
:::

::: resources
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · design doc: states, locks, delivery count
- Docs: [Broker configs](https://kafka.apache.org/43/configuration/broker-configs/) · `group.share.*` settings
- Docs: [Kafka design: the share consumer](https://kafka.apache.org/43/design/design/#the-share-consumer) · share group semantics, and the `KafkaShareConsumer` Javadoc for the API
- Docs: [Kafka upgrade notes](https://kafka.apache.org/43/getting-started/upgrade/) · release status of share groups
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| `fetch.min.bytes` / `fetch.max.wait.ms` | 1 byte / 500 ms: broker answers on first data or after the wait |
| `max.poll.records` | 500; limits records per `poll()`, not fetch size |
| `session.timeout.ms` | 45 s, heartbeat-based death detection (classic) |
| `heartbeat.interval.ms` | 3 s; at most a third of the session timeout |
| `max.poll.interval.ms` | 5 min; gap between polls, catches stuck processing |
| Commit position | Last processed offset plus one |
| Commit after processing | At-least-once; before processing is at-most-once |
| `enable.auto.commit` | On by default, commits every 5 s inside `poll()`; unsafe with hand-off to workers |
| `auto.offset.reset` | `latest` default; `earliest`, `none`; Java client also `by_duration:PT6H` |
| `offsets.retention.minutes` | 7 days after a group is empty; then reset policy applies |
| Parallelism | At most one active member per partition per group |
| Lag | Log end offset minus committed offset; alert on growth or time-lag |
| Eager vs cooperative | Revoke everything vs revoke only moved partitions (`CooperativeStickyAssignor`) |
| Static membership | `group.instance.id` + longer session timeout: restarts without rebalance |
| KIP-848 | `group.protocol=consumer`, broker assigns, timeouts set on broker (45 s / 5 s) |
| Share group | Per-record ack, lock 30 s, delivery limit 5, no ordering |

### Practice

::: try
1. A consumer processes 500-record batches at 2 records per second and keeps leaving its group with the default timeouts. Calculate the batch time and give two different fixes.
:::

?? Answer to 1
A batch takes 500 / 2 = 250 seconds, close to `max.poll.interval.ms` (300 s), and any slowdown exceeds it. Fix one: lower `max.poll.records` to 100 (50 s per batch). Fix two: hand records to a worker pool while the poll thread keeps polling with `pause()` and `resume()`, committing only contiguous finished offsets.

::: try
2. Write a Python snippet using `confluent-kafka` that, for a group with no committed offset, starts reading 6 hours back, commits manually and does not auto-commit. Which config values do you use?
:::

?? A solution to 2

```python
import time
from confluent_kafka import Consumer, TopicPartition
c = Consumer({"bootstrap.servers": "broker:9092", "group.id": "replay",
              "enable.auto.commit": False})
since_ms = int((time.time() - 6 * 3600) * 1000)
parts = [TopicPartition("events", p, since_ms) for p in range(12)]
c.assign(c.offsets_for_times(parts, timeout=10))   # each partition starts at the first record 6 h ago
```

A partition with no record at or after the timestamp comes back from `offsets_for_times` with offset -1, which `assign` treats as the end of the log. The Java consumer in Kafka 4.x also accepts `auto.offset.reset=by_duration:PT6H`, which does the same for a group with no committed offset (a run on 4.4.0 returned only the record newer than the duration for `PT2S` and both records for `PT1H`). The Python client (`confluent-kafka` 2.16, built on librdkafka) rejects that value with `_INVALID_ARG`, so in Python look up the offsets with `offsets_for_times` and `assign` them explicitly, then call `c.commit()` after each processed batch.

::: try
3. Production task: a 40-pod service on Kubernetes causes a lag spike on every deployment. Propose a change set and the order you would apply it.
:::

?? A solution to 3
Step 1: set `group.instance.id` from the pod name and a session timeout longer than a pod restart. Step 2: switch to `CooperativeStickyAssignor` with the two-step rolling change. Step 3: bound batch time (`max.poll.records`) and add a rebalance listener that commits on revoke. Step 4: when brokers and clients support it, move to `group.protocol=consumer` and tune `group.consumer.session.timeout.ms` on the broker. Verify with group state and per-partition lag during the next deploy.

::: try
4. A queue-style workload of independent 10-second jobs runs on a topic with 8 partitions and needs 60 concurrent workers. Which group type fits, and which settings control retries?
:::

?? Answer to 4
A share group. Workers are independent of the 8 partitions; retries are bounded by `group.share.delivery.count.limit` (5 by default) and each job must finish within, or renew, the `group.share.record.lock.duration.ms` lock (30 s default).

### What comes next

Consumers and groups give at-least-once delivery by default. [Transactions and exactly-once semantics](#ktxn) shows how idempotent producers, transactions and `read_committed` consumers extend that into exactly-once processing between Kafka topics.
