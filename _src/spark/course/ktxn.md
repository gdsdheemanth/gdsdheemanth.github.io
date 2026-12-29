This section is for engineers who already know how a producer, a replicated partition and a consumer group behave (see [Producers, batching and delivery guarantees](#kprod), [Consumers, groups and rebalancing](#kcons) and [Replication and fault tolerance](#krepl)) and who now have to answer the hardest question in any Kafka interview: "Does Kafka really give exactly-once, and what exactly does that mean?" It assumes you know the idempotent producer, offsets and the high watermark. The answer has two halves: the mechanism inside Kafka, and the boundary where the mechanism stops.

**What you will be able to do afterwards**

- Explain what `transactional.id`, the transaction coordinator and the `__transaction_state` topic each do, and trace a transaction from `init_transactions` to the commit markers.
- Explain producer epochs and zombie fencing, and why KIP-890 bumps the epoch on every transaction.
- Describe what a `read_committed` consumer does: control markers, the last stable offset (LSO), the aborted-transaction index, and why one hung transaction can freeze a partition for readers.
- Write a correct consume-transform-produce loop with `send_offsets_to_transaction` and handle the three kinds of transaction error.
- State precisely where exactly-once stops (external databases, files, APIs) and which patterns extend it: idempotent sinks, offsets stored with results, two-phase commit.

**The mental model.** A Kafka transaction is not a database transaction. There are no locks and no rollback of data. Records are written to their partitions immediately and are simply *labelled* with a producer id and epoch. When the transaction ends, a small **control record** (a marker) is appended to every partition it touched, saying "commit" or "abort". Readers in `read_committed` mode use the markers to decide which labelled records to show. The coordinator, a broker role that keeps a durable state machine for each `transactional.id`, makes sure that either all markers say commit or all say abort. Atomicity comes from one durable decision in `__transaction_state`; visibility comes from markers; consumption of input is made part of the same decision by writing the consumer offsets as part of the transaction.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## How a transaction works inside Kafka

The first group builds the machinery in layers. First the producer and the coordinator: who decides, and where the decision is stored. Then epochs: how a restarted producer locks out its own ghost. Then markers and the LSO: how the decision becomes visible to readers. Together they explain every failure mode that shows up in production.

Keep one question in mind throughout: *what is the single moment at which the transaction becomes committed?* The answer (the coordinator durably writing PrepareCommit to `__transaction_state`) is the key to every interview follow-up.

### The transactional producer and the coordinator

::: plain
Think of a bank clerk who is told to move money between several accounts. Before starting, the clerk registers at the head office under a fixed staff number and says "I am starting a job". Every account touched is noted on a job sheet at head office. At the end the clerk says "finish", head office writes "decided: commit" on the sheet, and only then sends a stamp to each account saying "this job is final". If the clerk collapses halfway, head office can cancel the job from the sheet. The staff number is the `transactional.id`, head office is the transaction coordinator and the sheet is `__transaction_state`.
:::

[[fig:txn]]

A **transactional producer** is an idempotent producer (see [Producers, batching and delivery guarantees](#kprod)) with one extra setting: `transactional.id`, a string you choose that must be stable across restarts and unique per logical producer. Setting it implies `enable.idempotence=true`, `acks=all` and retries. The idempotent producer alone removes duplicates caused by retries *within one producer session*; the transactional id extends this across sessions and across partitions.

The API is five calls:

1. `init_transactions()` once at startup. The producer asks any broker for the coordinator of its `transactional.id` (a `FindCoordinator` request with key type TRANSACTION). The coordinator is the leader of the `__transaction_state` partition that the id hashes to (`hash(transactional.id) mod partition count`; on a 4.4.0 cluster the Java `hashCode` of `hang-1` modulo 50 was 18, and the broker leading partition 18 was the coordinator that `kafka-transactions.sh describe` reported). The coordinator returns a **producer id (PID)** and an **epoch**. If a transaction from a previous instance is still open, `init_transactions` aborts it (or waits for a prepared commit to finish) before returning.
2. `begin_transaction()` is purely local. Nothing is sent.
3. `produce(...)` as usual. The first time the producer writes to a new partition inside the transaction, it registers that partition with the coordinator (`AddPartitionsToTxn`) before sending data.
4. `send_offsets_to_transaction(...)`, covered in the consume-transform-produce topic.
5. `commit_transaction()` or `abort_transaction()`, which sends `EndTxn` to the coordinator and blocks until the transaction is complete.

The coordinator's state is the **transaction log**, the internal topic `__transaction_state`. Its defaults, taken from the broker source and docs:

| Setting | Default | Meaning |
|---|---|---|
| `transaction.state.log.num.partitions` | 50 | Fixed at creation; the hash of the id picks the partition |
| `transaction.state.log.replication.factor` | 3 | Copies of each state record |
| `transaction.state.log.min.isr` | 2 | A commit decision needs two in-sync replicas |
| `transaction.max.timeout.ms` (broker) | 900000 (15 min) | Upper limit on what a producer may ask for |
| `transaction.timeout.ms` (producer) | 60000 (1 min) | How long the coordinator waits for progress before aborting |
| `transactional.id.expiration.ms` | 604800000 (7 days) | Idle ids are forgotten |
| `transaction.abort.timed.out.transaction.cleanup.interval.ms` | 10000 | How often the coordinator looks for expired transactions |

The coordinator keeps one record per transactional id: the PID, the epoch, the state, the timeout and the set of partitions involved. The states form a small machine: `Empty` → `Ongoing` → `PrepareCommit` or `PrepareAbort` → `CompleteCommit` or `CompleteAbort` → (next transaction) `Ongoing`. Commit then runs as a short two-phase protocol of the coordinator's own:

1. The coordinator appends `PrepareCommit` to `__transaction_state` (replicated per `min.isr`). **This is the commit point.** From here the transaction will be committed even if the coordinator crashes, because the new coordinator replays the log and finishes the job.
2. The coordinator sends `WriteTxnMarkers` to the leader of every partition in the transaction, including the `__consumer_offsets` partition if offsets were sent.
3. When all markers are written, the coordinator appends `CompleteCommit` and the producer's `commit_transaction()` returns.

```python
from confluent_kafka import Producer
p = Producer({"bootstrap.servers": "broker:9092",
              "transactional.id": "orders-enricher-0",
              "transaction.timeout.ms": 30000})
p.init_transactions()          # fences older instances, aborts their open work
p.begin_transaction()
p.produce("orders-enriched", key=b"k1", value=b"v1")
p.commit_transaction()         # blocks until all markers are written
```

> **Tip:** Choose `transactional.id` so that each input partition (or each fixed set of input partitions) is always handled by the same id, for example `enricher-<partition>` or a StatefulSet pod name. A random id per run defeats fencing, because the old instance is never recognised as old.

> **Pitfall:** `commit_transaction()` is a blocking round trip to the coordinator plus marker writes to every partition involved. One transaction per record is slow: on a local three-broker 4.4.0 cluster (laptop, hardware unspecified) a single-record Java transaction took about 58 ms, against about 0.2 ms per record when 200 records shared one transaction. Batch many records per transaction (typically one per poll batch), at the price of higher end-to-end latency, because `read_committed` consumers see nothing until commit.

::: deeper
**Where the code lives.** On the broker, `TransactionCoordinator` handles the API requests, `TransactionStateManager` loads and caches the state of the `__transaction_state` partitions it leads, and `TransactionMarkerChannelManager` sends `WriteTxnMarkers` to partition leaders and retries until they acknowledge. On the client, `TransactionManager` inside the Java producer is a state machine (`UNINITIALIZED`, `INITIALIZING`, `READY`, `IN_TRANSACTION`, `COMMITTING_TRANSACTION`, `ABORTING_TRANSACTION`, `ABORTABLE_ERROR`, `FATAL_ERROR`). The Python client wraps librdkafka's equivalent.

**Coordinator failover.** When the leader of a `__transaction_state` partition moves, the new leader reloads the partition (the loading is bounded by `transaction.state.log.load.buffer.size`, 5 MB by default) and rebuilds the in-memory map. Transactions in `PrepareCommit` or `PrepareAbort` are completed by re-sending the markers; `Ongoing` transactions simply continue and their timeouts keep running. Because markers are idempotent, sending them twice is harmless.

**Log cleanup.** `__transaction_state` is a compacted topic. Records for ids idle longer than `transactional.id.expiration.ms` are tombstoned by a background task (`transaction.remove.expired.transaction.cleanup.interval.ms`, 1 hour by default), which is why an id unused for a week starts again from `Empty` with a new PID.

**Capacity.** The partition count of `__transaction_state` cannot be changed safely after creation, because the hash of each id to a partition would change and ids would land on a coordinator that has no record of them. Size it on day one, or leave the default.

**Failure modes you will meet:**
- `INVALID_TRANSACTION_TIMEOUT`: the producer asked for a `transaction.timeout.ms` larger than the broker's `transaction.max.timeout.ms`.
- `CONCURRENT_TRANSACTIONS`: the previous transaction for this id is still completing (markers in flight). The client retries internally.
- `COORDINATOR_NOT_AVAILABLE` or `NOT_COORDINATOR` during failover, retried by the client.
- Commit latency spikes when one partition leader is slow, since the coordinator must wait for every marker.

> **Interview:** "Where is a Kafka transaction's atomicity actually enforced?" Model answer: "In one durable write by the coordinator. Data records go to the partitions immediately, labelled with PID and epoch. When the producer calls commit, the coordinator appends PrepareCommit to `__transaction_state`, which is replicated with `min.isr` 2 by default. That append is the commit point. Everything after that, writing markers to each partition and the Complete record, is the coordinator completing a decision that is already made, and a new coordinator will redo it after a crash. So atomicity is one log append, visibility is markers, and nothing is ever rolled back physically: aborted records stay in the log until retention removes them."
:::

::: check
?? Which broker acts as the transaction coordinator for a given `transactional.id`?
The leader of the `__transaction_state` partition that the id hashes to, using `hash(id) mod transaction.state.log.num.partitions` (50 by default).

?? At which point is a transaction committed?
When the coordinator durably appends PrepareCommit to `__transaction_state`. Writing the markers afterwards is just completion of an already-made decision.

?? Why is one transaction per message a bad idea?
Each commit costs coordinator round trips and a marker write to every partition involved; batching many records per transaction amortises that, at the cost of latency.
:::

::: resources
- Blog: [Transactions in Apache Kafka](https://www.confluent.io/blog/transactions-apache-kafka/) · the original design walkthrough: coordinator, transaction log, two-phase commit
- Blog: [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/) · idempotence plus transactions, and what "exactly-once" claims
- Spec: [KIP-98](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · design doc: APIs, the log format, the state machine
- Docs: [The Internals of Apache Kafka: transactions](https://books.japila.pl/kafka-internals/transactions/) · documents Kafka 3.6; good for the class-level view
- Docs: [Kafka broker configuration](https://kafka.apache.org/43/configuration/broker-configs/) · the `transaction.*` settings above
- Repo: [apache/kafka transaction-coordinator](https://github.com/apache/kafka/tree/trunk/transaction-coordinator) · config classes and coordinator code
:::

### Epochs and zombie fencing

::: plain
Imagine a school that gives each teacher a numbered badge, and the badge number goes up by one each time the teacher is re-issued a badge. The gate only accepts the newest badge for a name. If a teacher is replaced, the old teacher may still be walking around with the old badge, but the gate no longer opens. That stale teacher is the zombie, the badge number is the epoch.
:::

A **zombie** is a producer instance that the rest of the system believes is dead but which is still running: a long GC pause, a network partition, a Kubernetes pod that was replaced before it fully stopped. In a consume-transform-produce app this is dangerous: the replacement and the zombie both read the same input and both write output. Without protection you get duplicates and, worse, two writers committing offsets for the same input.

The protection is the **producer epoch**, a 16-bit number attached to the PID. The coordinator stores `(transactional.id, PID, epoch)`. Every `init_transactions` for the same id keeps the PID and **increments the epoch**. Every request the producer sends carries its epoch: `AddPartitionsToTxn`, `Produce`, `EndTxn` and `TxnOffsetCommit`. The coordinator and the partition leaders compare it to the latest value they know and reject anything older: the coordinator answers `PRODUCER_FENCED`, while a partition leader answers a `Produce` with `INVALID_PRODUCER_EPOCH` (a comment in the broker's `ProducerAppendInfo` explains that since Kafka 2.7 the produce response uses `INVALID_PRODUCER_EPOCH` in place of `PRODUCER_FENCED`). In a run on a 4.4.0 cluster the Java zombie's `send()` future failed with `InvalidProducerEpochException` and the following `abortTransaction()` threw `ProducerFencedException`; both classes extend `ApplicationRecoverableException`. confluent-kafka for Python (librdkafka 2.16) raised a `KafkaException` whose `args[0]` was `KafkaError._FENCED` (code -144, "This instance has been fenced by a newer instance"), with `fatal()` true, `retriable()` false and `txn_requires_abort()` false; `abort_transaction()` and `begin_transaction()` on that producer raised the same error again.

Partition leaders enforce this independently, because each keeps a per-PID state in the producer state snapshot (`.snapshot` files next to the log segments): the latest epoch, the last sequence numbers and the open transaction's first offset. A zombie that skips the coordinator and writes directly to a partition is still rejected when its epoch is lower than the one the partition has seen.

Fencing handles two cases:

| Case | What happens |
|---|---|
| New instance starts while the old one is alive | `init_transactions` bumps the epoch; the old instance's next request fails with `PRODUCER_FENCED` or `INVALID_PRODUCER_EPOCH`; the application must stop that producer. |
| Old instance's delayed packets arrive late | The partition leader sees an old epoch and rejects them. |

The case that epoch bumping on `init_transactions` alone does **not** cover is a delayed message from the *same* epoch but an *earlier transaction*. That gap is what KIP-890 closes.

> **Pitfall:** A fenced producer is finished. Do not retry the same producer after `PRODUCER_FENCED`. Close it, and let the process exit or build a new producer, which will get an even higher epoch. Looping back into `begin_transaction` on a fenced producer just fails again.

[[fig:ktxn_epoch]]

::: deeper
**KIP-890 and hanging transactions.** The original design (KIP-98) bumped the epoch only at initialization. That left a window: a `Produce` or `AddPartitionsToTxn` request from transaction N can be delayed in the network or in a broker queue until after N has ended and N+1 has begun. The delayed write then lands in N+1 with a valid epoch and a valid PID. Its data becomes part of the wrong transaction, or it opens a transaction on a partition that the coordinator no longer tracks, so no marker is ever sent there. That is a **hanging transaction**: an open transaction on a partition that nothing will ever commit or abort. The LSO of that partition stops advancing, `read_committed` consumers stall, and compaction of that partition is blocked.

KIP-890 closes the gap in layers:
- **Broker verification.** Before writing transactional records for a partition, the broker verifies with the coordinator (`AddPartitionsToTxn` with a verify-only flag) that the partition really belongs to the ongoing transaction. This check is controlled by the broker config `transaction.partition.verification.enable`, default `true`.
- **Epoch bump per transaction.** The coordinator bumps the epoch at every commit or abort and returns the new epoch to the client in the `EndTxn` response, so each transaction is uniquely identified by `(PID, epoch)`. A delayed message from transaction N carries the old epoch and is fenced. The client no longer sends `AddPartitionsToTxn` itself: the broker adds the partition implicitly on the first `Produce` of the transaction.

The epoch bump is enabled by **transaction version 2** (TV2), a cluster-wide feature level named `transaction.version` and managed with the KRaft feature mechanism, so that a rolling upgrade can finish before it is switched on. In the Kafka source, `TransactionVersion` defines levels 0, 1 and 2, with level 2 described as "enables epoch bump per transaction and optimizations" and level 1 as flexible transactional state records. Clients must be new enough to speak the newer `EndTxn` and `Produce` versions. A `kafka-dump-log.sh` run on a 4.4.0 cluster (`kafka-features.sh describe` showed `transaction.version` finalized at 2) showed the Java 4.4 client's epoch rising with every transaction: data at epoch 0, the commit marker at epoch 1, the next transaction's data at epoch 1, and so on, with the base sequence restarting at 0 in each transaction. The same cluster with confluent-kafka 2.16 (librdkafka 2.16.0) kept `producerEpoch: 0` for all of its transactions, so that client had not adopted the per-transaction bump.

**Epoch exhaustion.** The epoch is a signed 16-bit value, so a bump on every transaction would run out after 32,767 transactions. The coordinator handles this by allocating a **new PID** when the epoch is about to overflow, and the client adopts it. This is invisible to applications but explains why a PID is not forever stable for a transactional id.

**KIP-360 background.** Before KIP-890, recovering from some errors (such as an `UNKNOWN_PRODUCER_ID` after log truncation or id expiry) required a fatal client restart. KIP-360 let the producer bump its epoch to recover safely, and the later error-classification work (KIP-1050, in the next group) builds on it.

> **Interview:** "A pod was replaced but the old one is only paused. What stops duplicates?" Model answer: "Fencing by epoch. The new pod calls `init_transactions` with the same `transactional.id`, so the coordinator keeps the PID, increments the epoch and aborts any transaction the old pod left open. When the old pod wakes up its requests carry the old epoch, and both the coordinator and the partition leaders reject them (`PRODUCER_FENCED` from the coordinator, `INVALID_PRODUCER_EPOCH` from partition leaders). That needs the id to be stable and tied to the input partitions, otherwise the new pod gets a different id and no one is fenced. KIP-890 additionally bumps the epoch per transaction, so even a delayed write from the same pod's previous transaction cannot be mistaken for part of the next one."
:::

::: check
?? What does `init_transactions` do to an older producer with the same `transactional.id`?
It bumps the epoch for that id and aborts the older instance's open transaction, so the older instance is fenced and gets a fencing error (`PRODUCER_FENCED` or `INVALID_PRODUCER_EPOCH`) on its next request.

?? Why is a random `transactional.id` per process start a bug?
A restarted instance gets a different id, so nothing fences the old instance and the old instance's open transaction is only cleaned up after the timeout.

?? What problem does bumping the epoch per transaction (KIP-890) fix?
Delayed writes from an earlier transaction could land in the next one or create hanging transactions; with a new epoch per transaction they carry an old epoch and are rejected.
:::

::: resources
- Spec: [KIP-890: Transactions Server-Side Defense](https://cwiki.apache.org/confluence/display/KAFKA/KIP-890%3A+Transactions+Server-Side+Defense) · hanging transactions, verification, epoch bump per transaction, transaction versions
- Blog: [Transactions in Apache Kafka](https://www.confluent.io/blog/transactions-apache-kafka/) · zombie fencing as first described
- Repo: [TransactionVersion.java](https://github.com/apache/kafka/blob/trunk/server-common/src/main/java/org/apache/kafka/server/common/TransactionVersion.java) · the `transaction.version` feature levels
- Docs: [Kafka producer configuration](https://kafka.apache.org/43/configuration/producer-configs/) · `transactional.id`, `transaction.timeout.ms`
:::

### Control markers, the LSO and read_committed

::: plain
Picture a shared notebook where several people write lines as they work. Some lines are in pencil because the writer might still cross them out. When a writer finishes, they add a note at the end of the notebook: "writer 7's lines are final" or "writer 7's lines are void". A careful reader only reads up to the first line whose writer has not finished yet, because everything after it might still change meaning. The note is the control marker, and that first unfinished line is the last stable offset.
:::

Data records of a transaction are appended to the partition log at once, interleaved with other producers' records. Each record batch carries the PID, the epoch and an `isTransactional` flag in its header. On commit or abort the partition leader appends a **control batch** containing one **control record**, the marker, with type COMMIT or ABORT, using the same PID and epoch. Control records occupy an offset like any other record, which is why a topic that has used transactions shows "gaps" in offsets: the committed offset of a consumer can point one past the last data record, at a marker. Consumers never see control records; the client library drops them.

What a consumer sees depends on `isolation.level`:

| Setting | Returned records | Upper bound |
|---|---|---|
| `read_uncommitted` (default) | everything, including data of open and aborted transactions | high watermark |
| `read_committed` | non-transactional records and records of committed transactions | **last stable offset (LSO)** |

The **LSO** is the smaller of the high watermark and the first offset of the earliest still-open transaction in the partition. The leader tracks open transactions through the producer state manager (`ProducerStateManager`), which remembers, per PID, the first offset of its current transaction. So the LSO is a moving fence: a fetch from a `read_committed` consumer returns data only below it. A fetch response also carries the list of **aborted transactions** in the fetched range as `(PID, firstOffset)` pairs, drawn from the per-segment **transaction index** (`.txnindex` files next to `.log` and `.index`). The client uses the list as follows: when it reaches the first offset of an aborted transaction, it starts skipping that PID's data batches until it meets that PID's ABORT marker. Commit markers need no special handling beyond being dropped.

The consequence: **ordering across transactions is by offset, not by commit time.** A transaction that begins early and commits late holds the LSO back, so a later transaction that already committed stays invisible until the earlier one finishes. `read_committed` consumers therefore see records in offset order, delayed. This keeps per-partition ordering intact.

[[fig:ktxn_lso]]

> **Pitfall:** A single transaction that stays open for a long time stalls all `read_committed` consumers of every partition it touched, even though other producers' data keeps arriving behind it. Consumer lag looks huge but the consumer is healthy. Compare the LSO with the high watermark and look for the oldest open transaction on the broker. The cure is short transactions and a realistic `transaction.timeout.ms`.

> **Tip:** Set `isolation.level=read_committed` on **every** consumer of a topic written transactionally unless you want to see aborted data. The default is `read_uncommitted`, and the surprise is silent: no error, just extra records.

How a record ends up in each state:

| Producer outcome | Data records | Markers | read_committed sees |
|---|---|---|---|
| `commit_transaction()` returns | stay in the log | COMMIT in each partition | yes |
| `abort_transaction()` | stay in the log | ABORT in each partition | no |
| Producer dies, timeout passes | stay in the log | ABORT written by the coordinator | no |
| Producer dies, new instance calls `init_transactions` | stay | ABORT written on init | no |

Aborted data is not deleted. It remains until normal retention or compaction removes the segments, and `read_uncommitted` readers (for example a debugging tool) can still read it. A run on a 4.4.0 cluster showed all of this on one partition: two committed transactions, one aborted and one still open, plus a plain record written after the open one. `read_uncommitted` returned offsets 0, 1, 3, 5, 7 and 8 (the markers took offsets 2, 4 and 6), while `read_committed` returned only 0, 1 and 5 and its end offset was 7, the LSO, against a high watermark of 9. The plain record at offset 8 stayed hidden until the open transaction committed. A transaction opened with `transaction.timeout.ms=10000` and then left idle showed `Ongoing` in `kafka-transactions.sh list` and `CompleteAbort` about 30 seconds later, with the epoch bumped.

::: deeper
**Compaction and transactions.** The log cleaner is transaction aware: it will not clean past the LSO, because records above it might be aborted, and it removes control markers only once they are old enough (`delete.retention.ms` governs marker retention, as for tombstones). A hanging transaction therefore blocks compaction of that partition's tail, one of the problems KIP-890 targets.

**Offsets in `__consumer_offsets`.** Offsets sent by `send_offsets_to_transaction` are also written as transactional records to the `__consumer_offsets` partition of that group and become visible when the marker arrives. Until then the group coordinator keeps them as *pending transactional offsets* and serves the previously committed offset to `OffsetFetch`. In recent versions a fetch of offsets can be answered with `UNSTABLE_OFFSET_COMMIT` while a transaction involving that partition is pending, and the consumer retries: this is why a consumer joining a group while a transaction is open may wait briefly.

**Cost on the read path.** `read_committed` adds an extra bookkeeping step per fetch (the aborted list), not a second read: the aborted-transactions index is small and the filtering is in memory. The visible cost is latency, equal to the time until the transaction commits.

**Control record anatomy.** Key = version and type (0 = ABORT, 1 = COMMIT); value = version and coordinator epoch. The coordinator epoch is there so that markers from an old coordinator generation can be told apart after a failover.

**Mixed workloads.** A partition can hold records from several transactional producers plus plain idempotent or non-idempotent ones. Non-transactional records are always visible to `read_committed` once below the LSO, so a plain write placed behind an open transaction is also held back. That surprises people who "only use transactions on one writer".

> **Interview:** "A read_committed consumer shows lag growing, but the consumer is fine and throughput on the topic is normal. What do you check?" Model answer: "The last stable offset. If one producer has an open transaction on that partition, the LSO sits at its first offset and nothing after it is deliverable even though the high watermark moves. I would compare the log end offset, high watermark and LSO per partition, find the producer's transactional id from broker tooling such as `kafka-transactions.sh list`, `describe` and `find-hanging`, and look for a hung or very long transaction. Usually the fix is a shorter `transaction.timeout.ms`, aborting the stuck transaction with the same tool, and fixing the application that holds transactions open."
:::

::: check
?? What is the last stable offset?
The lower of the high watermark and the first offset of the earliest open transaction in the partition; `read_committed` consumers read only below it.

?? Where do aborted records go?
Nowhere: they stay in the log with an ABORT marker after them, and `read_committed` consumers skip them using the aborted-transaction list in the fetch response.

?? Why can a plain, non-transactional write also be delayed for a `read_committed` reader?
It sits behind an open transaction's first offset, which is above the LSO, so it is not deliverable until that transaction completes.
:::

::: resources
- Blog: [Transactions in Apache Kafka](https://www.confluent.io/blog/transactions-apache-kafka/) · how readers filter with the transaction index
- Spec: [KIP-98](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · control batches, LSO and the aborted-transactions index
- Docs: [Kafka consumer configuration](https://kafka.apache.org/43/configuration/consumer-configs/) · `isolation.level`
- Docs: [The Internals of Apache Kafka: transactions](https://books.japila.pl/kafka-internals/transactions/) · markers and producer state
- Repo: [ProducerStateManager.java](https://github.com/apache/kafka/blob/trunk/storage/src/main/java/org/apache/kafka/storage/internals/log/ProducerStateManager.java) · per-PID transaction state on the leader
:::

## Using transactions, and where they end

The second group is the application side. First the canonical use, consume-transform-produce, which is what Kafka Streams automates. Then the failure handling that makes such a loop correct, and finally the boundary: what exactly-once means once a database, a file or an HTTP call is in the picture.

### Consume, transform, produce and Kafka Streams

::: plain
A relay runner takes a baton from one lane, runs, and hands a new baton to another lane. The runner must not hand over the new baton without also ticking "received" on the first lane, and must not tick "received" without handing over. Ticking and handing over become one single gesture, done under the same job sheet. That gesture is `send_offsets_to_transaction`.
:::

The canonical stream-processing loop reads from input topic(s), transforms, writes to output topic(s), and records progress. Failure analysis shows why plain Kafka cannot make it exactly-once:

- Write output, then commit input offsets: a crash between them reprocesses and **duplicates** output (at-least-once).
- Commit offsets, then write output: a crash between them **loses** output (at-most-once).
- The idempotent producer only dedupes retries inside one session; after a restart the new producer has a new PID and re-sends are not recognised.

The transactional version puts both writes in one transaction. The consumer must have `enable.auto.commit=false` (its own commits would bypass the transaction) and the application never calls `consumer.commit()`. After processing a batch:

```python
p.begin_transaction()
for m in msgs:
    p.produce("orders-enriched", key=m.key(), value=enrich(m.value()))
p.send_offsets_to_transaction(consumer.position(consumer.assignment()),
                              consumer.consumer_group_metadata())
p.commit_transaction()
```

`send_offsets_to_transaction(positions, group_metadata)` sends a `TxnOffsetCommit` to the **group coordinator** of the consumer group (not to the transaction coordinator) and registers the `__consumer_offsets` partition with the transaction coordinator. The offsets are *the next offsets to read*, which is what `consumer.position()` returns, last processed offset plus one. Passing the group *metadata* object, not just the group id, is deliberate (KIP-447): it carries the generation and member id, so the group coordinator can reject offsets from a member that has since been kicked out of the group by a rebalance. With that, the broker can fence zombies by **group generation**, and the producer no longer has to be one-per-input-partition.

Before KIP-447 the only way to prevent a zombie from committing offsets was to give every input partition its own transactional producer with its own `transactional.id`, because fencing worked only through the transactional id. A consumer instance owning 100 partitions needed 100 producers. With group metadata the app can use one producer per consumer instance, and rebalances are safe because stale generations are refused.

Where does the loop go wrong? Three rules:

1. **On abort, rewind the consumer.** `abort_transaction()` undoes the output and the offsets, but the consumer's in-memory position has already moved past the batch. Seek each partition back to its last committed offset (or recreate the consumer) before the next attempt. Otherwise the batch is silently skipped, which loses data.
2. **Do not open a transaction for an empty poll.** The Java client sends no `EndTxn` for a transaction in which nothing was sent (`TransactionManager` logs "Not sending EndTxn for completed transaction"), so an empty transaction costs little, but it also proves nothing: in a run on 4.4.0 a fenced zombie's empty begin and commit returned without error.
3. **Use `read_committed` on the input** if the input topic is itself written transactionally, so that the stage never processes aborted upstream data. Chains of such stages give exactly-once across the whole pipeline.

[[fig:ktxn_boundary]]

**Kafka Streams** does all of this for you. Setting `processing.guarantee=exactly_once_v2` makes each stream thread use one transactional producer for all the tasks it owns, and commit consumed offsets, state-store changelog writes and output records in a single transaction at every commit interval (`commit.interval.ms`, which drops to 100 ms when exactly-once is on, against 30 s for at-least-once). Local state (RocksDB) is rebuilt from the changelog topic, which is part of the same transaction, so a failed attempt's changelog writes are aborted and the store is consistent after restart. `exactly_once_v2` depends on KIP-447 and replaced the earlier one-producer-per-task modes (`exactly_once`, `exactly_once_beta`); current `StreamsConfig` accepts only `at_least_once` and `exactly_once_v2`. Brokers must support it, and Streams reads its inputs with `read_committed` under this setting. The wider Streams story is in [Kafka Streams, Connect and the ecosystem](#kstreams); end-to-end failure handling in [Fault tolerance in streaming](#ft).

> **Pitfall:** The throughput cost is real. A transaction every 100 ms means up to ten commit round trips per second per thread, and all output is delayed by up to the commit interval for `read_committed` consumers. Raising `commit.interval.ms` in a Streams app trades latency for fewer commits.

::: deeper
**What the broker checks.** On `TxnOffsetCommit` the group coordinator validates the generation and member id from the group metadata. If the member has left (for example after a rebalance) it replies with an error such as `ILLEGAL_GENERATION` or `FENCED_INSTANCE_ID` or `UNKNOWN_MEMBER_ID`, and the transaction must abort. This is the second line of defence: the transactional id fences the producer, the group generation fences the consumer.

**Rebalances.** If the group rebalances in the middle of a batch and the partitions move to another instance, the first instance's commit fails. The other instance resumes from the last committed offsets and reprocesses the batch, and the first instance's output was aborted. This is correct but wasteful. The cooperative protocol and the new consumer protocol (see [Consumers, groups and rebalancing](#kcons)) reduce how often it happens.

**Exactly-once semantic definition.** What is guaranteed is "effectively once": a record can be processed more than once, but the effects visible in Kafka (output records and committed offsets) appear exactly once, because every other attempt was aborted.

**Interaction with state.** A Streams app that reads from an external database inside the processor is not covered: reads are repeatable but side effects are not. Anything non-Kafka needs the next topic's patterns.

**Other users.** Kafka Connect supports exactly-once for **source** connectors (KIP-618): records and source offsets are written in one transaction. Sink connectors are exactly-once only when the target is idempotent or participates in the commit.

> **Interview:** "Walk me through making a consume-transform-produce app exactly-once." Model answer: "Make the producer transactional with a stable `transactional.id` per input partition set, set the consumer to `enable.auto.commit=false` and `isolation.level=read_committed`. Loop: poll a batch, `begin_transaction`, produce the results, `send_offsets_to_transaction` with the consumer's positions and its group metadata, `commit_transaction`. On any abort, seek the consumer back to the committed offsets. Zombies are fenced by epoch on the producer side and by group generation on the offsets side. Downstream readers use read_committed. Or I use Kafka Streams with `exactly_once_v2`, which does the same per thread. And I say clearly that this is exactly-once for Kafka-to-Kafka only."
:::

::: check
?? Why must the consumer in a transactional loop disable auto commit?
Auto commit would commit offsets outside the transaction, possibly before the output is committed, which breaks atomicity.

?? What does passing the consumer group metadata (KIP-447) add over passing a group id?
The generation and member id let the group coordinator reject offsets from a stale member, so zombies are fenced by group generation and one producer can serve several input partitions.

?? What must you do after an `abort_transaction()` in this loop?
Seek the consumer back to the last committed offsets, otherwise the aborted batch is skipped.
:::

::: resources
- Spec: [KIP-447: Producer scalability for exactly once semantics](https://cwiki.apache.org/confluence/display/KAFKA/KIP-447%3A+Producer+scalability+for+exactly+once+semantics) · group metadata and `exactly_once_v2`
- Docs: [Kafka Streams: processing guarantees](https://kafka.apache.org/43/streams/developer-guide/config-streams/#processing-guarantee) · `exactly_once_v2` and related settings
- Blog: [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/) · the consume-transform-produce argument
- Spec: [KIP-618: Exactly-once support for source connectors](https://cwiki.apache.org/confluence/display/KAFKA/KIP-618%3A+Exactly-Once+Support+for+Source+Connectors) · Connect source offsets in a transaction
- Docs: [Kafka design: message delivery semantics](https://kafka.apache.org/43/design/design/#message-delivery-semantics) · the official statement of the guarantees
:::

### Handling transaction errors

::: plain
When a delivery van fails, three things can be true: a red light (wait and go again), a flat tyre (drop this load and start a fresh trip with the same van), or a wrecked van (get a new van and a new driver). Using the wrong response wastes time or corrupts the load. Transaction errors fall into the same three bins, and the client library tells you which.
:::

A transactional client can fail in many ways, and early client versions made applications guess. The rule today, after KIP-1050 ("Consistent error handling for Transactions"), is to classify every error into a small set of categories, each with one prescribed reaction:

| Category | Meaning | What the application does |
|---|---|---|
| Retriable (refresh metadata and retry) | A transient condition, for example a coordinator move | Nothing; the producer retries internally and hides it |
| Abortable | This transaction cannot complete but the producer is healthy | Call `abort_transaction()`, rewind input, start a new transaction |
| Application-recoverable | The producer is unusable but the application can recover | Close the producer, clean up state, create a new producer (it will fence the old one) |
| Invalid configuration | A setting is wrong; retrying cannot help | Fix configuration and restart; the producer may simply be closed |

An error with no category should be treated as application-recoverable. `PRODUCER_FENCED` is the best-known application-recoverable error. In the Java client these map to exception types (`TransactionAbortableException`, `ApplicationRecoverableException`, `InvalidConfigurationException`); the KIP names them and says the Java classes group the errors. The Python client exposes the same distinction through `KafkaError` methods:

```python
from confluent_kafka import KafkaException
try:
    p.commit_transaction()
except KafkaException as e:
    err = e.args[0]
    if err.retriable():            p.commit_transaction()   # retry the call
    elif err.txn_requires_abort(): p.abort_transaction()    # then rewind, begin again
    else:                          raise                    # fatal: close, build a new producer
```

The three branches match the library's own contract (`retriable()`, `txn_requires_abort()`, otherwise fatal), checked against the installed client's `help()` text for `send_offsets_to_transaction`.

> **Pitfall:** Treating every exception as "abort and retry" works until the producer is fenced or fatal: abort on a fenced producer throws again, and the loop spins forever. Always branch on the category.

> **Pitfall:** `commit_transaction()` can fail with a timeout while the coordinator has in fact committed. Retrying the *same* call is the right reaction (it is idempotent for that transaction). Aborting after an ambiguous commit would contradict a decision the coordinator may already have made.

::: deeper
**Why the KIP was needed.** Before it, the same underlying condition could surface as different exceptions in different client paths (`ProducerFencedException`, `InvalidProducerEpochException`, `InvalidPidMappingException`, `UnknownProducerIdException`). Some were fatal in one flow and abortable in another, and Kafka Streams carried its own table to interpret them. KIP-890's TV2 made a few of them mean something stricter (for example `InvalidPidMappingException` becomes fatal, so the producer must be restarted), which made a single classification pressing. The KIP page for KIP-890 states it is consistent with the KIP-1050 decision.

**Timeouts.** Three clocks matter: `transaction.timeout.ms` (coordinator waits this long for the next transaction operation before aborting and bumping the epoch, which then fences your producer), `max.block.ms` (how long `begin`, `commit` and `produce` block in the client) and `delivery.timeout.ms` for individual records. If a long garbage collection exceeds the transaction timeout, the coordinator aborts for you and your next call fails as fenced or abortable. Size the transaction timeout well above the slowest batch, but below the stall you can tolerate on the LSO.

**Testing.** Kill the process between `produce` and `commit`; start a new instance with the same id; check with a `read_committed` consumer that the aborted batch is invisible and the batch is eventually committed once. Also pause the old instance (SIGSTOP), start a new one, then resume the old one and confirm it is fenced.

> **Interview:** "A transactional producer gets an exception on commit. What do you do?" Model answer: "It depends on the category. A retriable error is retried inside the client. An abortable error means this transaction failed but the producer is fine: abort, rewind the consumer to its committed offsets and retry the batch. A fatal or application-recoverable error such as being fenced means this producer is dead: close it and let a new instance take over, which bumps the epoch and aborts what is open. The ambiguous case is a timeout on commit: the commit might have happened, so I retry the commit call, I do not abort. And I keep processing idempotent anyway, because the same input can be re-read after any restart."
:::

::: check
?? Which error category means "close the producer and create a new one"?
Application-recoverable (and anything fatal such as `PRODUCER_FENCED`): the producer cannot be used again, but the application can recover by starting a new instance.

?? What should the code do on an abortable error?
Abort the transaction, rewind the consumer to the last committed offsets and begin a new transaction.

?? Why is aborting after a timed-out commit wrong?
The commit may already have been decided by the coordinator; the right reaction is to retry the commit call, which returns the outcome.
:::

::: resources
- Spec: [KIP-1050: Consistent error handling for Transactions](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1050%3A+Consistent+error+handling+for+Transactions) · the categories and exception classes
- Spec: [KIP-890: Transactions Server-Side Defense](https://cwiki.apache.org/confluence/display/KAFKA/KIP-890%3A+Transactions+Server-Side+Defense) · why some errors became fatal
- Docs: [KafkaProducer Javadoc](https://kafka.apache.org/43/javadoc/org/apache/kafka/clients/producer/KafkaProducer.html) · the documented exception behaviour of transactional methods
- Docs: [confluent-kafka Producer API](https://docs.confluent.io/platform/current/clients/confluent-kafka-python/html/index.html#confluent_kafka.Producer) · `init_transactions` and friends in Python
:::

### Where exactly-once stops

::: plain
A relay between two lanes can be perfectly synchronised, but if the final runner hands the baton to someone outside the stadium, nobody inside can check whether it arrived. The job sheet only covers lanes in the stadium. Kafka's transaction covers Kafka topics and Kafka offsets, and nothing else.
:::

Everything above guarantees atomicity of **Kafka writes**. The moment a stage touches anything else, Kafka cannot include that effect in its decision. Take a consumer that reads orders and inserts rows into PostgreSQL. Two orderings, both broken:

- Insert, then commit offsets: a crash in between means the batch is read again and inserted twice.
- Commit offsets, then insert: a crash in between means the batch is never inserted.

The transactional producer does not help because there is no Kafka output. Three patterns restore a correct end-to-end result, in increasing cost:

| Pattern | How it works | Cost and limits |
|---|---|---|
| **Idempotent sink** | Writes carry a unique key so a repeat is a no-op: `INSERT ... ON CONFLICT DO NOTHING`, upsert by business key, `MERGE` into an Iceberg or Delta table, a deterministic file name per batch | Cheap; needs a natural or derived key; the visible effect is "at-least-once delivery, exactly-once result" |
| **Offsets stored with results** | Disable Kafka offset commits; write results and the consumed offsets in one **database transaction**; on start, `seek()` to the stored offsets | Needs a transactional store; ties progress to the sink; rebalance listener must load offsets |
| **Two-phase commit with the sink** | The sink's pre-commit is done at the checkpoint, the final commit after the checkpoint completes (Flink's Kafka sink and file sinks) | Needs sink support and a coordinator; holds locks and transactions open between checkpoints |

The lakehouse formats give you the second pattern almost for free: an Iceberg or Delta commit is atomic and can carry the batch id or offsets as metadata, so a restarted job can see that the batch is already committed and skip it (see the lakehouse section of the Data Engineering course, [index.html#lakehouse](index.html#lakehouse), and [Fault tolerance in streaming](#ft)).

**Spark Structured Streaming** shows the boundary clearly. Its Kafka *source* does not commit offsets to Kafka: it stores them in its own checkpoint, and on restart replays from the checkpoint, so each micro-batch is exactly-once with respect to *its own state* provided the sink is idempotent or transactional. Its Kafka *sink* does not use Kafka transactions: a retried task can write the same records again, so the sink is **at-least-once**, and the standard remedy is a unique id in the record for downstream deduplication. Spark's file and Delta sinks reach exactly-once because they commit per batch id.

Kafka itself is moving to cover more of the boundary. **KIP-939** ("Support Participation in 2PC") adds a transaction mode in which an external system acts as coordinator: the producer prepares a Kafka transaction and an external coordinator decides to complete or abort it, so a database and Kafka can commit together. In the Kafka source this is the producer setting `transaction.two.phase.commit.enable` and the broker setting of the same name, default `false`; with it enabled, transactions started by that client never expire, and the client rejects an explicitly configured `transaction.timeout.ms`. Treat it as the building block for connectors that need to commit with an external database, not as a general replacement for idempotent sinks.

> **Pitfall:** Calling a pipeline "exactly-once" without naming the boundary. The honest claim is "exactly-once from topic to topic" or "exactly-once effect in table X because writes are keyed upserts". An interviewer will probe for it.

> **Tip:** Even in a fully transactional pipeline, put a unique event id in every record. It makes every later hop (database, search index, webhook) cheap to make idempotent, and it lets you deduplicate when a producer upstream is not transactional.

::: deeper
**Why not make Kafka distributed-transaction aware earlier?** Full XA across arbitrary systems needs every participant to support prepare, hold locks and recover in-doubt transactions; most sinks (object stores, REST APIs) cannot. Kafka's design bets on logs and idempotent consumers: a replayable log makes "do it again" cheap, so exactly-once becomes an application property. The claim in the Confluent article is the same: exactly-once is possible *within* Kafka because the system controls both input offsets and output.

**Read path.** A downstream consumer using the default `read_uncommitted` can read data that is later aborted, so its own sink may contain phantom results. Exactly-once on the write side is wasted if readers ignore it.

**The window Kafka cannot close.** With 2PC, an in-doubt transaction holds the LSO back until the external coordinator resolves it; a stuck coordinator becomes a stuck topic for `read_committed` readers. That is the price of atomicity across systems.

**Idempotence needs a key that is stable across retries.** Using a generated UUID at write time defeats it; derive the key from the input (topic, partition, offset) or from a business identity.

> **Interview:** "Is Kafka exactly-once?" Model answer: "Within Kafka, yes, for consume-transform-produce: idempotent and transactional producers make output and offset commits atomic, epochs fence zombies and read_committed hides aborted data. At the edge it stops, because Kafka cannot enrol a database or an API in its transaction. For those I make the sink idempotent with a unique key, or store offsets with the results in one database transaction, or use a sink that supports two-phase commit as Flink does. So the precise claim is exactly-once effects, built from at-least-once delivery plus idempotence or atomic commit."
:::

::: check
?? Are Kafka transactions enough for exactly-once into PostgreSQL?
No; the database write is outside the transaction. Use idempotent upserts keyed on a stable id, or store the offsets with the results in one database transaction.

?? Why is Spark's Kafka sink at-least-once?
It does not use Kafka transactions, so a retried task can write the same records again; downstream deduplication on a unique id is the usual remedy.

?? What does KIP-939 add?
A mode where an external coordinator can take part in a Kafka transaction (two-phase commit), so Kafka and an external system can commit or abort together.
:::

::: resources
- Blog: [Exactly-once semantics in Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/) · what is and is not claimed
- Spec: [KIP-939: Support Participation in 2PC](https://cwiki.apache.org/confluence/display/KAFKA/KIP-939%3A+Support+Participation+in+2PC) · external coordinators
- Docs: [Structured Streaming Kafka integration](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source offsets in checkpoints; sink semantics
- Docs: [Flink: Kafka sink delivery guarantees](https://nightlies.apache.org/flink/flink-docs-stable/docs/connectors/datastream/kafka/) · two-phase commit sink
- Spec: [KIP-98](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · original scope of the guarantee
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| `transactional.id` | Stable per logical producer; implies idempotence, `acks=all` |
| Coordinator | Leader of the `__transaction_state` partition the id hashes to |
| `__transaction_state` | 50 partitions, replication factor 3, min ISR 2 by default |
| Commit point | PrepareCommit durably written by the coordinator |
| Markers | COMMIT or ABORT control records written to every partition in the transaction |
| `transaction.timeout.ms` | Producer 60 s default; broker cap `transaction.max.timeout.ms` is 15 min |
| Epoch | Bumped on `init_transactions`; per transaction with KIP-890 TV2 |
| Zombie | Old instance; rejected with `PRODUCER_FENCED` (coordinator) or `INVALID_PRODUCER_EPOCH` (partition) |
| LSO | min(high watermark, first offset of earliest open transaction) |
| `isolation.level` | Default `read_uncommitted`; use `read_committed` to hide aborted data |
| Offsets in a transaction | `send_offsets_to_transaction(positions, group_metadata)`, auto commit off |
| After abort | Rewind the consumer to the committed offsets |
| Error categories | Retriable, abortable, application-recoverable, invalid configuration |
| `transaction.version` | Feature level; TV2 enables the epoch bump per transaction |
| Verification | `transaction.partition.verification.enable`, default true |
| Streams | `processing.guarantee=exactly_once_v2`, one producer per thread |
| Boundary | Kafka topics and Kafka offsets only |
| Beyond Kafka | Idempotent sink, offsets with results, two-phase commit (KIP-939, Flink) |

### Practice

::: try
**1. Predict the stall.** Producer A opens a transaction on partition 0 at offset 100 and goes quiet for 10 minutes (timeout is 15 min). Producer B writes and commits offsets 101 to 200 on the same partition. What do `read_committed` and `read_uncommitted` consumers see, and when does it change?
:::
?? Answer to 1
`read_uncommitted` sees offsets 100 to 200 at once (up to the high watermark). `read_committed` sees nothing from offset 100 up: the LSO is 100, so B's committed data is hidden. It unlocks when A commits, aborts, or the coordinator aborts it after the 15 minute timeout, at which point the LSO jumps forward to 201 and the consumer receives B's records.

::: try
**2. Fix the loop.** A consumer-transform-produce loop calls `consumer.commit()` after `commit_transaction()` and does not seek on abort. List the two bugs and the effect of each.
:::
?? Answer to 2
The separate `consumer.commit()` is outside the transaction, so a crash between the two calls duplicates output; offsets must go through `send_offsets_to_transaction` with auto commit off. Not seeking back on abort means the consumer's position already moved past the aborted batch, so the next transaction skips it and the data is lost.

::: try
**3. Design an interview answer.** A pipeline reads `payments` from Kafka and writes balances to PostgreSQL. Describe how to get an exactly-once effect without a Kafka output topic.
:::
?? A solution to 3
Disable auto commit. For each batch, open one database transaction, apply the updates as upserts keyed on a payment id (or insert with `ON CONFLICT DO NOTHING`), and in the same transaction write the batch's last offsets into an `offsets(topic, partition, next_offset)` table. Commit the database transaction. On startup and on partition assignment, read the stored offsets and `seek()` to them. A crash before the database commit replays the batch; a crash after it resumes after the batch. No Kafka transaction is needed because the database holds both effect and progress.

::: try
**4. Production incident.** A topic's consumers (read_committed) show growing lag while the log end offset moves normally. Which three checks do you run?
:::
?? Answer to 4
Compare high watermark and LSO per partition to see if the LSO is stuck; list open or hanging transactions for the topic (`kafka-transactions.sh find-hanging` and `describe`) to find the transactional id; check that producer's `transaction.timeout.ms` and logs for a hung process. Resolve by aborting the hanging transaction and shortening transactions or timeouts.

### What comes next

The next section, [Kafka Streams, Connect and the ecosystem](#kstreams), builds on exactly-once: Kafka Streams wraps the consume-transform-produce loop and its state stores in `exactly_once_v2`, and Kafka Connect moves data between Kafka and external systems, where the boundary from this section decides which connectors can be exactly-once.
