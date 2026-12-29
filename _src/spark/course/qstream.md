This section is for engineers who can build and operate streaming pipelines and now have to explain them out loud to someone who is scoring the answer. It assumes the technical sections it points to: [Streaming fundamentals](#ssbasics), [Event time and watermarks](#eventtime), [Stateful processing](#stateful), [State store internals](#statestore), [Fault tolerance and exactly-once](#ft), [Real-Time Mode](#rtm), [Spark and Kafka together](#sparkkafka), and the Kafka sections [Replication, ISR and failure](#krepl), [Producers](#kprod), [Consumers and groups](#kcons), [Transactions](#ktxn) and [Failure modes](#kfail). It does not re-teach them; it teaches how the questions are asked and how to shape a 60 to 90 second answer.

**What you will be able to do afterwards**

- Explain end-to-end exactly-once in Structured Streaming as three cooperating parts and say where each can break.
- Answer watermark, output mode, state and stream-stream join questions with the right mechanism and failure mode.
- Diagnose a query that falls behind or a consumer group whose lag grows, in a fixed order of checks.
- Answer Kafka questions on ordering, durability, idempotence, transactions, rebalancing, KIP-848 and share groups with defaults attached.
- Choose between micro-batch, Real-Time Mode and Flink, and between at-least-once and exactly-once designs.

**The mental model.** Almost every streaming question reduces to three ideas: **offsets and replay** (where progress is recorded and what happens when a step is repeated), **state and its eviction** (what is remembered and when it is forgotten) and **time and lateness** (what a result means when data arrives out of order). Kafka questions add a fourth axis: **who owns a partition and who has acknowledged a record**. A strong answer names which of these ideas the question is really about in its first sentence. A weak answer lists features.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. Each topic also lists the most-asked questions of its type, with model answers at three depths: *junior* (correct and complete for a first job), *senior* (adds mechanism, defaults and trade-offs) and *staff* (adds system-level consequences, cost and operations).

## Structured Streaming questions

Structured Streaming questions come in three families. The first asks how correctness is guaranteed across failures (exactly-once, sinks, restarts). The second asks how time is handled (watermarks, output modes, joins). The third asks you to operate a live query: what is stored, what can change, and why it is slow. The three topics follow that order, and each later one leans on the replay story from the first.

### Exactly-once, checkpoints and foreachBatch

::: plain
Imagine a librarian who is copying pages of a book into a ledger. Before starting, the librarian writes on a card "tonight I will copy pages 40 to 60". After finishing and filing the copies, they tick the card. If the power fails halfway, the next librarian reads the card, sees pages 40 to 60 with no tick, and does exactly those pages again, replacing whatever was half-copied. Nothing is skipped and nothing is counted twice, provided that re-copying a page gives the same page.
:::

**How interviewers grade this type.** "How does Structured Streaming achieve exactly-once?" is the most common streaming question, and it is graded on whether you separate *processing* from *delivery*. Spark guarantees that each input record affects the result exactly once, as long as three conditions hold. A candidate who says "Spark has exactly-once" with no conditions loses points.

**The mechanism, in the order Spark does it.** For each micro-batch the driver (in `MicroBatchExecution`) asks every source for its newest offsets, then writes the planned offset range to `offsets/N` in the checkpoint *before* any task runs. Tasks read exactly that range, update state as a new version of the state store, and write to the sink. When the sink write has finished, the driver writes `commits/N`. On restart Spark compares the two logs. If `offsets/N` exists but `commits/N` does not, batch N was planned but not finished, so it is run again with the same offsets, the same starting state and the same `batch_id`. If both exist, the query moves on to N+1. Both logs are written by atomic rename, so a file either exists completely or not at all. The checkpoint, not the source, is the system of record: the Kafka source never commits offsets to a consumer group, and deleting the checkpoint resets progress to `startingOffsets`.

**The three conditions.**

| Condition | What it means | How it fails |
|---|---|---|
| Replayable source | The same offset range can be read twice and gives the same records | A topic whose retention deleted the range (`failOnDataLoss`), a source that cannot seek |
| Deterministic processing | Re-running the batch gives the same output | Non-deterministic UDFs, `rand()`, reading "now" or an external lookup that changed |
| Idempotent or transactional sink | A replayed write does not duplicate | The Kafka sink (at-least-once), a plain external append, a non-idempotent `foreachBatch` |

**Sinks, one by one.** The file sink and Delta are safe: the file sink records committed files in a manifest, and Delta commits are atomic and idempotent per query id and batch. The Kafka sink is at-least-once, so a replayed batch produces duplicate records; downstream consumers deduplicate on an event id. `foreachBatch` is the escape hatch: it hands you the micro-batch as a DataFrame and a `batch_id`, and it is only as exactly-once as the code you put in it. Because a replayed batch has the same `batch_id`, you make the write idempotent either by a `MERGE` on a unique key or by recording the processed `batch_id` in the same transaction as the write and skipping a batch you have already seen.

[[fig:qstream_replay]]

**Most-asked questions with model answers.**

**How does Structured Streaming achieve exactly-once end to end?**

- *Junior.* "It records the offsets of each batch before processing and marks the batch as committed after. If it crashes, it re-runs the batch from the same offsets. With a source that can be re-read and a sink that tolerates repeats, each record counts once."
- *Senior.* Add the files and the order: `offsets/N` before the batch, state version N written during, `commits/N` after the sink write; restart compares them. Name the three conditions and say Spark guarantees the *effect* is exactly-once, while the *execution* is at-least-once, because a batch may run twice. Say the Kafka sink is at-least-once.
- *Staff.* Add the failure window and its cost: the gap between the sink write and the commit marker is where a duplicate write can happen, which is why the sink must absorb replays. Add the operational consequences: the checkpoint must live on reliable shared storage, it is tied to the query's logic (see the restart topic), and recovery of a damaged checkpoint is a replay from a chosen offset into an idempotent sink. State that Real-Time Mode keeps exactly-once processing but its Kafka sink is still at-least-once.

**When do you use `foreachBatch`, and how do you make it idempotent?** When no built-in sink fits or one batch goes to several sinks. A replayed batch has the same `batch_id`, so every write inside must be idempotent: MERGE on a unique key, or record the `batch_id` in the same transaction as the write. Senior and staff add that a crash between two sinks replays both, that CDC merges must keep only the latest change per key and ignore older versions, and that the batch DataFrame should be cached when written more than once.

**Common ways candidates lose points.**

> **Pitfall:** Saying "exactly-once" without naming the sink. The follow-up "what if the sink is Kafka?" ends the answer.

> **Pitfall:** Calling `foreachBatch` "exactly-once". It is at-least-once execution; idempotence is your job.

::: deeper

> **Interview:** "Your query writes to Postgres in `foreachBatch` and the job died mid-batch. What is in Postgres?" Model answer: "Possibly part of batch N. On restart Spark replays N with the same `batch_id`, so the write must overwrite rather than append. I write with an upsert keyed on the primary key, or I write the batch and the `batch_id` in one transaction and skip the batch if the id is already recorded. Without that, batch N would appear twice. I would also test it by killing the query between the sink write and the commit."
:::

::: check
?? What is written to the checkpoint before a batch runs, and what after?
Before: the planned offset range in `offsets/N`. After the sink write: the commit marker `commits/N`. State versions are written during the batch.

?? Why is the Kafka sink at-least-once, and what do you do about it?
A replayed batch writes its records again and the sink cannot take them back. Give each record an event id and deduplicate downstream.

?? Name the three conditions for end-to-end exactly-once in Structured Streaming.
A replayable source, deterministic processing, and an idempotent or transactional sink.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · official, the reference for sources, sinks, output modes and fault tolerance
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source and sink options and the at-least-once sink note
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · SIGMOD 2018, the write-ahead log and replay design
- Repo: [MicroBatchExecution.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/runtime/MicroBatchExecution.scala) · the batch loop that writes offsets and commits
:::

### Watermarks, output modes and stream-stream joins

::: plain
A newspaper prints its Monday "letters page" once it is confident no more Monday letters will arrive. The editor's rule is "I close Monday when the newest postmark I have seen is two days past Monday". That rule is a watermark. Letters that still arrive after closing go in the bin. A longer grace period means a more complete page and a later print date; a shorter one means a faster page with more letters lost.
:::

**How interviewers grade this type.** These questions test whether you understand time as data. The common trap is describing the watermark as a clock. It is not: it is derived from the *data* (maximum event time seen so far, minus a delay you choose), so if no new data arrives the watermark does not move.

**Mechanism.** At the end of each batch Spark computes the maximum event time seen in the watermarked column and sets the watermark for the *next* batch to that maximum minus the delay (the commit log carries `nextBatchWatermarkMs`). A windowed aggregation keeps one state row per window. Once the watermark passes a window's end, that window can no longer change: in append mode it is emitted then, and its state is removed. A record for a window already evicted is dropped silently by the stateful operator; the metric is `numRowsDroppedByWatermark` in the state operator progress. A record that is late but still inside the delay is applied normally. With several inputs (a union or a join) the global watermark follows `spark.sql.streaming.multipleWatermarkPolicy`, which defaults to taking the minimum, so the slowest input holds it back.

**Output modes.**

| Mode | What is emitted | Aggregations | Notes |
|---|---|---|---|
| Append | Rows once, when final | Allowed only with a watermark on the grouping window | Latency is window length plus the delay |
| Update | Rows that changed in this batch | Allowed | Downstream sees early values that are later revised |
| Complete | The whole result table every batch | Aggregations only | State never shrinks; fine only for small key sets |

Without a watermark, an append-mode aggregation fails at `start()` with an "unsupported operation" analysis error, because Spark would never know a window was final. Stream-stream joins run in append mode, and the stream-static join is stateless.

**Stream-stream joins.** An event on one side may meet its partner minutes or hours later, so Spark buffers rows from both sides in state and probes the opposite buffer for each new row. For state to ever shrink it needs two things: a watermark on each input (so it knows how late each side can be) and a **time-range condition** in the join (for example, click time between impression time and impression time plus one hour). Together they say "a buffered impression older than the watermark minus one hour can never match again, so drop it". Without them the buffers grow forever, and the query keeps working until the executors or the state store run out of memory, which is why the failure is quiet. Outer joins emit the unmatched row with nulls only when the watermark proves no partner can still arrive, so a left outer result appears late, after the watermark passes the time bound.

**Most-asked questions with model answers.**

**Explain watermarks. What happens to data later than the watermark?**

- *Junior.* "The watermark is the latest event time seen minus a delay. Spark uses it to decide a window is finished and clean up its state. Records older than it can be dropped."
- *Senior.* Give the formula and the effect on append and update mode, name `numRowsDroppedByWatermark`, and say the delay is a trade-off between completeness, latency and state size. Say lateness within the delay is still applied, and that the guarantee is one-sided: Spark may keep data longer than the delay but never promises to *drop* by the delay exactly.
- *Staff.* Add how you choose the delay (a percentile of measured lateness, not a guess), how you handle data beyond it (a periodic batch correction or reprocessing from bronze), what a stalled input does to a multi-input watermark, and how an idle partition holds back the minimum.

**Why does a stream-stream join need watermarks and time bounds?** Because without them Spark must buffer every row forever. The watermark bounds lateness per side and the time-range condition bounds how far apart partners can be, so together they give a cleanup horizon. Senior and staff add that outer results appear late and that state is roughly arrival rate times the time bound times row size, on both sides.

**Common ways candidates lose points.**

> **Pitfall:** Describing the watermark as "processing time minus delay". It is derived from event time in the data and does not advance when the data stops.

> **Pitfall:** Saying late data is "reprocessed". Beyond the watermark it is dropped by the stateful operator and counted in the metric; recovery is a separate batch job.

::: deeper

> **Interview:** "A left outer stream-stream join emits nothing for 20 minutes after an unmatched event. Is that a bug?" Model answer: "No. Spark can only declare a row unmatched when the watermark proves no partner can still arrive, which means the watermark has to pass the row's time plus the join's time bound. If the delay is 10 minutes and the bound is 10 minutes, the null-extended row appears about 20 minutes later. I would check that both inputs have a watermark and that one idle input is not holding the global minimum back."
:::

::: check
?? What does the watermark equal after a batch, and when does it move?
The maximum event time seen minus the delay, applied to the next batch. It moves only when newer data arrives.

?? Why does append mode on a windowed aggregation require a watermark?
Spark must know when a window is final before it can emit it once and drop its state.

?? What two inputs let Spark clean stream-stream join state?
A watermark on each side and a time-range condition in the join.
:::

::: resources
- Docs: [Window operations on event time](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#window-operations-on-event-time) · watermarks, late data and the output modes
- Blog: [Event-time aggregation and watermarking](https://www.databricks.com/blog/2017/05/08/event-time-aggregation-watermarking-apache-sparks-structured-streaming.html) · Databricks, the original walkthrough
- Docs: [Spark 4.0.0 release notes](https://spark.apache.org/releases/spark-release-4-0-0.html) · `transformWithState` and its state-variable work (`dropDuplicatesWithinWatermark` itself arrived in 3.5.0)
- Paper: [The Dataflow Model](https://research.google/pubs/the-dataflow-model-a-practical-approach-to-balancing-correctness-latency-and-cost-in-massive-scale-unbounded-out-of-order-data-processing/) · the what, where, when, how framing behind watermarks
:::

### State, restarts and a query that falls behind

::: plain
A streaming query is a shop with a queue at the door. The shop keeps a ledger of regulars (state) and a diary of what it has served (checkpoint). If you rearrange the shop overnight, the diary still makes sense only if the ledger's layout is unchanged. And if customers arrive faster than the shop serves them, the queue grows, and nobody inside notices until the street is full.
:::

**How interviewers grade this type.** These are operations questions, and they are graded on process. For "the query is falling behind", the interviewer wants to hear a fixed order of checks and a number or metric at each step, not a list of tuning knobs. For "what can change between restarts", they want the rule behind the list: the checkpoint contains state laid out by the old query, so anything that changes the layout or meaning of state needs a new checkpoint.

**How state is stored, checkpointed and cleaned.** Each stateful operator keeps a key-value map split into one piece per shuffle partition, owned by a state store. The default provider holds the map in executor heap memory as a versioned map; the RocksDB provider keeps it in native memory and on local disk, so state can far exceed the heap and avoids long garbage-collection pauses. For each batch the store commits a new version, and the checkpoint receives either a delta file or, with RocksDB changelog checkpointing, a changelog of the writes, plus periodic snapshots. Recovery loads the newest snapshot and replays later deltas or changelogs to the needed version. Cleanup comes from the watermark (windows and join buffers), from time-to-live settings in `transformWithState`, or from your own logic; a background maintenance thread deletes old files. State that nothing cleans up grows without bound, and the usual cause is a missing watermark or a grouping key with unbounded cardinality such as a session id.

**What can change between restarts.**

| Change | Allowed with the same checkpoint? |
|---|---|
| Add or change a stateless filter, projection or sink-side logic | Yes |
| Rate limits such as `maxOffsetsPerTrigger`, trigger interval | Yes; the checkpoint stores offsets, not options |
| `startingOffsets` | Ignored; applies only to a brand-new query |
| Number of shuffle partitions for stateful operators | No effect; the stored value wins |
| Grouping keys, aggregation type, state schema, join conditions | No; needs a new checkpoint |
| Add or remove a stateful operator, change the topics read | No; needs a new checkpoint |

When a new checkpoint is needed, the plan is to start the new query at a chosen offset (usually from bronze or a timestamp), rebuild state by replaying enough history to cover the longest window, and write into an idempotent sink so the overlap is harmless. Upgrading Spark itself is usually fine within supported versions; read the migration guide for state format notes.

**Diagnosing a query that is falling behind.** The health rule is one comparison: `processedRowsPerSecond` must stay at or above `inputRowsPerSecond` over time. A single slow batch is noise; many consecutive batches below mean the backlog grows. Then follow the order below, using the progress report and the Spark UI.

1. Read `durationMs`: which step dominates. `addBatch` is processing, `latestOffset` is slow source metadata calls, `walCommit` and `commitOffsets` are checkpoint-store latency, and `queryPlanning` is planning overhead.
2. If `addBatch` dominates, open the batch's jobs: is one stage slow, and within it is one task much slower than the median (skew on the key), or are all tasks slow (not enough parallelism, or an expensive UDF)?
3. Check state: operator progress shows `numRowsTotal` and memory used by state; a growing total with a flat input rate means eviction is not working.
4. Check the sink: a slow `foreachBatch` MERGE or JDBC write usually shows as time inside `addBatch` with idle executors.
5. Only then scale: add executors, raise source parallelism (`minPartitions` for Kafka), set `maxOffsetsPerTrigger` so batches stay a predictable size, or fix the operator.

[[fig:qstream_lag]]

**Most-asked questions with model answers.**

**How is state stored, checkpointed and cleaned up?**

- *Junior.* "State is a key-value store per partition on the executors, backed up to the checkpoint each batch. Old state is removed using the watermark."
- *Senior.* Compare the heap provider and RocksDB, name deltas and snapshots versus changelog checkpointing, and say what drives cleanup. Add that the partition count is stored at the first run.
- *Staff.* Add recovery time (replay length from the last snapshot), the memory and disk sizing of RocksDB, snapshot lag as a health signal, and the offline rewrite of state when the partition count was chosen wrongly.

**Micro-batch, Real-Time Mode or Flink: when each?**

- *Junior.* "Micro-batch for most pipelines, Real-Time Mode when I need sub-second latency in Spark, Flink for heavy low-latency event processing."
- *Senior.* Micro-batch has a latency floor from the fixed cost of planning, two log writes and scheduling, so shrinking the batch does not help. Real-Time Mode keeps long-running tasks that read and process as data arrives, so latency is in milliseconds, while the batch duration is a checkpoint interval, not a latency target.
- *Staff.* Decide by requirements: second-level latency and throughput with one engine for batch and streaming stays on micro-batch; sub-second with the same DataFrame code fits Real-Time Mode, within its supported operator and sink list and at-least-once into Kafka; per-record timers, rich event-time logic and many low-latency connectors favour Flink; embedding in a service with no cluster favours Kafka Streams. Add the operational point: RTM needs task slots for every partition up front.

**Common ways candidates lose points.**

> **Pitfall:** Answering "falling behind" with "add more executors". Skew, a slow sink and checkpoint latency do not respond to more executors.

> **Pitfall:** Claiming you can change `spark.sql.shuffle.partitions` on a live stateful query.

::: deeper

> **Interview:** "Your stateful query was fine for months, then batches got slower every day. What do you check?" Model answer: "I compare input and processed rates, then read `durationMs` and the operator's `numRowsTotal`. A steadily growing state total at a flat input rate means state is not being evicted: a watermark missing on a new aggregation, a join without a time bound, or a key with unbounded cardinality. I would confirm in the state operator progress, fix the cleanup rule, and because that changes state semantics, redeploy with a new checkpoint replayed from bronze into an idempotent sink."
:::

::: check
?? Which comparison tells you a streaming query is falling behind?
`processedRowsPerSecond` below `inputRowsPerSecond` over many batches, with batch duration approaching the trigger interval.

?? You change `spark.sql.shuffle.partitions` and restart a stateful query on the same checkpoint. What happens?
The stored partition count wins and the new value is ignored. A different count needs a new checkpoint.

?? Why is Real-Time Mode's batch duration not a latency setting?
Tasks run continuously inside a long batch; the duration is how often progress is checkpointed.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · monitoring, the progress report and the restart rules
- Docs: [RocksDB state store implementation](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#rocksdb-state-store-implementation) · the RocksDB provider, memory management and changelog checkpointing
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · SIGMOD 2018, recovery and state design
- Repo: [StreamExecution.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/runtime/StreamExecution.scala) · query lifecycle and progress reporting
:::

## Kafka questions

Kafka questions are about promises: what the cluster promises about order and durability, what the producer promises about delivery, and what the consumer group promises about ownership. A good answer states the promise, the condition under which it holds and the setting that breaks it. The three topics below follow a record from the producer, through replication, to the consumer, then step back to cluster-level choices.

### Ordering, durability and producer guarantees

::: plain
Think of a courier company. Each van (partition) delivers its parcels in the order they were loaded, but two vans have no agreed order between them. A parcel counts as "accepted" only when the depot manager has seen copies safely stored in enough warehouses. A numbered receipt book stops the same parcel being booked twice if the clerk retries after a smudged stamp.
:::

**How interviewers grade this type.** "Does Kafka guarantee ordering?" and "can Kafka lose data?" are asked at every level, and both have a one-line wrong answer ("yes" and "no"). The grade comes from the conditions. For ordering: per partition only, from one producer, and the settings that keep it under retries.

**Ordering.** Kafka orders the records inside one partition and nothing more. The default partitioner maps a key to a partition with `murmur2(key) % numPartitions`, so all records of one key stay in one partition and keep their order, provided the partition count does not change. Ordering breaks in four ways: across partitions (no defined order at all); when partitions are added (the key mapping changes, so new records for a key may land elsewhere while old ones are still unread); when a producer retries with several requests in flight and no idempotence (a failed batch is retried after a later batch succeeded); and when a consumer processes records of one partition on several threads. With idempotence on (the default in current clients), up to five in-flight requests per connection keep per-partition order across retries, because the broker checks sequence numbers.

**Durability, step by step.** Each partition has one leader and followers that fetch from it. The **ISR** is the leader plus the followers that have fetched up to the leader's log end within `replica.lag.time.max.ms` (default 30 seconds). A record is **committed** when every ISR member has it, and the **high watermark** is the offset below which everything is committed; consumers only see records below it. With `acks=all` the leader answers the producer only after the record is committed, and `min.insync.replicas` sets the smallest ISR for which the leader accepts such writes. The standard safe setup is replication factor 3, `acks=all`, `min.insync.replicas=2`: one broker can fail with no loss and no loss of availability; if two fail, writes are refused (`NotEnoughReplicas`) rather than acknowledged with a single copy.

[[fig:qstream_acks]]

**How data is still lost.**

| Cause | Why |
|---|---|
| `acks=0` or `acks=1` | The leader acknowledges before followers have the record, then dies |
| `min.insync.replicas=1` with `acks=all` | The ISR can shrink to the leader alone, so "all" means one copy |
| `unclean.leader.election.enable=true` | An out-of-sync replica becomes leader and the committed tail is truncated away |
| A producer that ignores failures | Fire-and-forget `send()` with no callback check; delivery timeout expires silently |
| Retention shorter than consumer downtime | Segments are deleted before the group reads them |
| Consumer commits before processing | A crash then skips the uncommitted work |

**Idempotence and transactions.** An idempotent producer is assigned a producer id (PID) and attaches a sequence number per partition to each batch. The broker keeps the last sequences and drops a retried batch it has already written, so a retry cannot create a duplicate. It also detects a gap and reports out-of-order sequence. The guarantee covers one producer session and one partition; a restarted producer gets a new PID, so duplicates across restarts need transactions or application-level deduplication. A **transactional producer** adds a stable `transactional.id`. A transaction coordinator, the leader of a partition of `__transaction_state`, records the transaction's state; the producer writes records to its partitions immediately, labelled with the PID and an **epoch**. On commit the coordinator durably writes the decision (this is the moment the transaction is committed) and then writes **commit or abort markers** to every partition involved. Consumers with `isolation.level=read_committed` only read up to the **last stable offset (LSO)** and skip aborted records. The epoch fences zombies: a restarted producer with the same `transactional.id` gets a higher epoch, and the old instance's writes are rejected. Kafka transactions give atomic read-process-write between Kafka topics (the consumed offsets are committed in the same transaction); they do not cover writes to a database.

**Most-asked questions with model answers.**

**How does Kafka guarantee ordering? When does it break?**

- *Junior.* "Records in one partition are in the order they were written. Across partitions there is no order. To keep events of one user in order, use the user id as the key."
- *Senior.* Add the four breakages above and the two settings: idempotence on keeps order under retries with up to five in-flight requests; without it, set in-flight to one. Add that adding partitions remaps keys.
- *Staff.* Add the design consequence: choose the key as the unit of ordering, watch for hot keys that overload one partition, and size partitions once for growth. Say ordering across topics or entities needs a sequence number or a single partition, and that consumer-side parallelism must keep a key on one thread.

**ISR, high watermark, `acks=all` and `min.insync.replicas`: when can you lose data?**

- *Junior.* "Not for acknowledged writes if `acks=all` and replication factor is 3 with `min.insync.replicas=2`. With `acks=1` the leader can die before followers copy."
- *Senior.* Define ISR and high watermark in two sentences, then list the table above. Explain that leader epochs make a recovering follower truncate to the new leader's history rather than diverge.
- *Staff.* Add the availability trade-off: `min.insync.replicas=2` with factor 3 buys durability at the price of refusing writes when two replicas are down; unclean election trades the other way. Add monitoring: under-replicated and under-min-ISR partitions, and `OfflinePartitionsCount`.

**Common ways candidates lose points.**

> **Pitfall:** Saying `acks=all` alone is safe. With `min.insync.replicas=1` it can acknowledge on a single copy.

> **Pitfall:** Describing a transaction as locks and rollback. Data is written immediately; markers decide visibility.

::: deeper

**Why a hung transaction freezes readers.** The LSO cannot pass the first offset of an open transaction. A producer that crashed without ending its transaction leaves `read_committed` consumers stuck behind it until `transaction.timeout.ms` expires and the coordinator aborts it. KIP-890 strengthens server-side defenses by bumping the epoch for each transaction, closing a class of zombie-write races.

> **Interview:** "Producers write with `acks=all`, factor 3, `min.insync.replicas=2`. One broker is down and another is slow. What do clients see?" Model answer: "If the slow broker's follower falls out of the ISR, the ISR is just the leader, below the minimum, so the leader rejects `acks=all` writes with `NotEnoughReplicas`. The producer retries within `delivery.timeout.ms` and then surfaces an error to the callback. No acknowledged data is lost; availability is sacrificed for durability. Reads of committed data continue. The fix is to bring a replica back or find why the follower cannot keep up, not to lower the minimum."
:::

::: check
?? When is a record "committed" in Kafka?
When every member of the in-sync replica set has it; the high watermark moves past it and consumers can read it.

?? What does an idempotent producer use to drop duplicates?
Its producer id and a per-partition sequence number checked by the broker.

?? What does the epoch of a transactional producer protect against?
A zombie instance with the same `transactional.id`; writes carrying an older epoch are rejected.
:::

::: resources
- Docs: [Kafka design: replication and delivery semantics](https://kafka.apache.org/documentation/#design) · official, covers the ISR, the high watermark and exactly-once
- Spec: [KIP-98: Exactly Once Delivery and Transactional Messaging](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · the original design
- Spec: [KIP-890: Transactions Server-Side Defense](https://cwiki.apache.org/confluence/display/KAFKA/KIP-890%3A+Transactions+Server-Side+Defense) · the epoch bump per transaction
- Book: [Kafka: The Definitive Guide, 2nd ed.](https://www.oreilly.com/library/view/kafka-the-definitive/9781492043072/) · chapters on reliable delivery and exactly-once
- Course: [Confluent certification](https://www.confluent.io/certification/) · exam topics that mirror these questions
:::

### Consumers, rebalances, lag and poison messages

::: plain
A consumer group is a team of mail sorters, each given some of the sorting trays (partitions). A supervisor (the group coordinator) hands out trays. If a sorter leaves, the old way is to stop everyone, collect all the trays and hand them out again. The new way is to take only the empty-handed sorter's trays and give them to others while everyone else keeps working. The supervisor also needs to know each sorter is alive and is actually sorting, which are two different checks.
:::

**How interviewers grade this type.** These are the most operational Kafka questions, and they are graded on diagnosis order and on the vocabulary of the two clocks. Candidates who say "rebalances happen when consumers join or leave" and stop get a pass; candidates who name `session.timeout.ms` for crash detection and `max.poll.interval.ms` for stuck processing, and who know what changed with KIP-848, get the senior mark. For lag, the grade depends on whether you check per-partition lag before reaching for "add consumers".

**What triggers a rebalance.** A member joins, leaves or is declared dead; the subscription or partition count changes; a heartbeat is missed for `session.timeout.ms` (default 45 seconds); or the application does not call `poll()` again within `max.poll.interval.ms` (default 5 minutes), in which case the member leaves the group. The heartbeat thread detects dead processes; the poll interval detects alive-but-stuck processes. Reducing rebalances means removing causes: keep a loop's work under the poll interval by lowering `max.poll.records` (default 500) or moving slow work to a pool, use **static membership** (`group.instance.id`) so a restart within the session timeout does not trigger a rebalance at all, avoid long GC pauses, and prefer cooperative or KIP-848 protocols over the eager one.

**Eager, cooperative and KIP-848.** The classic eager protocol revokes every partition from every member, then reassigns ("stop the world"), and one member, the group leader, computes the assignment on the client side. The cooperative protocol revokes only partitions that must move, in two rounds. **KIP-848** (the `consumer` group protocol, selected with `group.protocol=consumer`) moves the assignment into the group coordinator on the broker. Each member heartbeats with its current state and receives its target assignment incrementally; the coordinator releases a partition from its old owner before giving it to the new one, so a partition is never owned by two members, and there is no global synchronization barrier. The effect is that a member joining or leaving does not pause the others, which matters most for large groups and rolling restarts.

**Offsets and the crash-before-commit case.** A consumer's position is stored as a committed offset in `__consumer_offsets`. If a consumer processes records and crashes before committing, its partitions move to another member, which resumes from the last committed offset and processes the same records again. That is **at-least-once**, and the cure is idempotent processing (a unique key, an upsert) or a transactional read-process-write. Committing *before* processing flips this to at-most-once: a crash loses the uncommitted work. Generation numbers (and member epochs under KIP-848) fence a zombie, so a consumer that was kicked out cannot commit over the new owner's work.

**Share groups (KIP-932).** A share group is queue-style consumption on a topic: records, not partitions, are the unit of ownership. Many consumers can read the same partition, and the number of consumers is not limited by the partition count. A fetched record is **acquired** under a lock with a timeout; the consumer then acknowledges it as accepted, released (returned for redelivery) or rejected (archived, not redelivered). The broker counts deliveries per record and stops redelivering after a limit. There is no ordering guarantee and no offset commit in the usual sense. Use it for independent work items such as jobs or notifications where per-record acknowledgement and more workers than partitions matter, and keep consumer groups when ordering or streaming semantics matter.

**Lag and poison messages.** Lag per partition is the log end offset minus the committed offset. Diagnose by comparing production and consumption rates, then asking whether lag is on all partitions (consumers too slow, or too few) or on a few (skewed keys, a stuck record). Check for rebalance loops in the logs (`max.poll.interval.ms` violations), processing time per record (external calls), consumer count versus partition count (extra consumers sit idle), and fetch settings. The fixes follow the cause: batch or parallelize external calls, add partitions and consumers, fix the key, lower `max.poll.records`, use static membership or KIP-848. A **poison message** is a record that always fails processing. Catch the error, write the record and the error details to a dead-letter topic, commit and continue; do not retry forever in place, because that blocks the partition. With share groups, reject the record or let the delivery count run out.

**Most-asked questions with model answers.**

**What triggers a consumer rebalance and how do you reduce them?**

- *Junior.* "Consumers joining or leaving, or a consumer being too slow. I reduce them by keeping processing fast and not restarting consumers often."
- *Senior.* Name the two clocks and defaults, `max.poll.records`, static membership, and the cooperative protocol. Explain that raising `session.timeout.ms` slows real failure detection.
- *Staff.* Add the cost model: eager rebalances pause the whole group, so a rolling restart of 50 pods multiplies the pauses; static membership plus KIP-848 removes most of that. Add monitoring for rebalance rate and the group state.

**Common ways candidates lose points.**

> **Pitfall:** Fixing a slow consumer by raising `max.poll.interval.ms` only. The consumer is still slow; the lag keeps growing and rebalances just become rarer.

> **Pitfall:** Adding consumers beyond the partition count in a consumer group. Extra members sit idle.

::: deeper

> **Interview:** "Lag on one partition keeps growing while the other 11 are at zero. What is it?" Model answer: "A single-partition problem: a hot key sending far more records to that partition, or one poison record being retried in place. I would compare the partition's produce rate with the others, look at the consumer's logs for the same offset repeating, and check whether the owning member is rebalancing. Adding consumers will not help because a partition has one owner in a consumer group. The fix is a better key, a dead-letter path for the bad record, or a share group if ordering is not required."
:::

::: check
?? Which two settings detect a dead consumer and a stuck consumer?
`session.timeout.ms` (heartbeat, crash) and `max.poll.interval.ms` (time between `poll()` calls, stuck processing).

?? What is the main behavioural change in KIP-848?
Assignment moves to the broker-side coordinator and is reconciled incrementally per member, with no group-wide stop-the-world step.

?? Why does a crash after processing but before commit cause duplicates and not loss?
The new owner resumes from the last committed offset, so already processed records are read again.
:::

::: resources
- Docs: [Kafka consumer configs](https://kafka.apache.org/documentation/#consumerconfigs) · defaults for the poll, session and group protocol settings
- Spec: [KIP-848: The Next Generation of the Consumer Rebalance Protocol](https://cwiki.apache.org/confluence/display/KAFKA/KIP-848%3A+The+Next+Generation+of+the+Consumer+Rebalance+Protocol) · design and rationale
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · share groups, acknowledgement and delivery counts
- Blog: [Cooperative rebalancing in the Kafka consumer](https://www.confluent.io/blog/cooperative-rebalancing-in-kafka-streams-consumer-ksqldb/) · Confluent, why incremental rebalancing matters
:::

### Partitions, TLS, compaction, KRaft and pipeline trade-offs

::: plain
Running a Kafka cluster is like planning a motorway. The number of lanes (partitions) is hard to change later and each lane has a cost. A toll booth with a security check (TLS) slows every car. A "last known state" board (compaction) only keeps the newest notice for each address. And the traffic control centre (the controller) used to be a separate building (ZooKeeper) and now sits inside the road authority itself (KRaft).
:::

**How interviewers grade this type.** These questions test judgement and whether you can reason from a mechanism to a number or a trade-off. They are graded on "why": why TLS reduces throughput, why partitions are nearly permanent, why ZooKeeper was removed. A one-line fact with no reason scores low.

**How many partitions.** Partitions are the unit of parallelism, replication and ordering. Take the target throughput and divide by the measured throughput of one partition on the producer side and of one consumer on the consumer side, take the larger result, and add headroom for growth and for the consumer count you may want later. Too few partitions limit throughput and consumer parallelism (only one consumer per partition in a group) and each partition has one leader on one broker. Too many cost open files, replication requests, longer leader election after a broker failure, and more metadata for the controller. Two facts make the choice nearly permanent: Kafka cannot reduce a topic's partition count, and adding partitions remaps keys, which breaks ordering for keyed data. A common practice is to over-provision modestly at creation instead of resizing later.

**Why TLS reduces broker throughput.** On a plaintext listener the broker can serve log data with `sendfile`, which copies file pages to the socket inside the kernel (zero-copy) without bringing them into the JVM. With TLS every byte must pass through the JVM's TLS engine to be encrypted in user space, so zero-copy is not possible, there are extra copies and CPU use rises. The answer is more cores per broker and benchmarking with the real listener configuration, not skipping encryption.

**Log compaction.** For topics with `cleanup.policy=compact`, a cleaner thread rewrites closed segments to keep only the latest record per key. Consumers reading from the start still see at least the last value for every key, plus possibly older ones until cleaning runs. A record with a null value is a **tombstone**: it deletes the key and is itself removed after `delete.retention.ms`. The active segment is never cleaned, so compaction lags behind writes by design. Use compaction for changelogs and "current state" topics (offsets, configs, CDC snapshots), and retention-based deletion for event streams. The cleaner's dedupe buffer limits how many keys it can process per pass.

**ZooKeeper and KRaft.** ZooKeeper was removed because it forced operators to run and secure a second distributed system, because controller failover had to reload all metadata from ZooKeeper (slow for large clusters), and because the metadata was propagated by controller pushes with its own consistency risks. In KRaft the cluster metadata is a log (`__cluster_metadata`) replicated by a Raft quorum of controller nodes. One controller is active; the others are hot standbys with the same log, so failover takes seconds. Brokers fetch the metadata log like any follower and apply it. The path was: KRaft introduced as early access, production-ready in 3.3, 3.9 as the last release with ZooKeeper (the bridge for migration) and 4.0 with ZooKeeper removed.

**Most-asked questions with model answers.**

**How do you choose the number of partitions?**

- *Junior.* "Based on the throughput I need and how many consumers I want. More partitions allow more parallel consumers."
- *Senior.* Give the formula (target over per-partition throughput, the larger of producer and consumer side, plus headroom), the permanent-ish nature (no decrease, key remapping) and the costs of too many.
- *Staff.* Add the operational cost model: recovery time scales with partitions per broker, controller metadata load, and that hot keys make partition count irrelevant. Suggest sizing for 12 to 18 months and using share groups or a downstream pool when workers outnumber partitions.

**Common ways candidates lose points.**

> **Pitfall:** Saying "more partitions is always better". Each partition has costs and the choice is hard to undo.

> **Pitfall:** Giving a vague "ZooKeeper was slow". Say two systems to operate and slow controller failover and metadata propagation.

::: deeper

> **Interview:** "Design the Kafka side of a clickstream pipeline that must survive a broker loss and be replayable for 7 days." Model answer: "Replication factor 3, `acks=all`, `min.insync.replicas=2`, idempotent producers, rack awareness so replicas sit in different racks, and retention of at least 7 days plus a safety margin and a separate bronze copy so replay does not depend on Kafka retention. Key by user id so per-user order holds, with partitions sized for peak throughput and growth. Spark reads with `maxOffsetsPerTrigger`, checkpoints offsets, and writes to an idempotent sink. I would alert on under-min-ISR partitions, consumer lag and the DLQ rate."
:::

::: check
?? Why can the number of partitions not simply be changed later?
Kafka cannot reduce partitions, and adding partitions remaps keys, which breaks per-key ordering.

?? Why does TLS reduce broker throughput?
Zero-copy `sendfile` cannot be used because data must be encrypted in user space, adding copies and CPU.

?? Where does exactly-once live in a Kafka to Spark to lakehouse pipeline?
In the sink: Spark replays batches from checkpointed offsets and an idempotent or transactional write makes replay harmless.
:::

::: resources
- Docs: [Kafka operations: hardware, OS and security](https://kafka.apache.org/documentation/#operations) · sizing, TLS and partition guidance
- Docs: [Kafka log compaction](https://kafka.apache.org/documentation/#compaction) · the cleaner, tombstones and guarantees
- Spec: [KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum](https://cwiki.apache.org/confluence/display/KAFKA/KIP-500%3A+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum) · the case for KRaft
- Blog: [How many partitions should a topic have?](https://www.confluent.io/blog/how-choose-number-topics-partitions-kafka-cluster/) · Confluent, the throughput formula and the costs
:::

## Wrap-up

### Cheat sheet

| Question | One-line answer |
|---|---|
| Exactly-once in Structured Streaming | Replayable source, offsets before and commit after each batch, idempotent or transactional sink |
| Watermark | Max event time seen minus the delay; applied to the next batch; moves only with new data |
| Stream-stream join cleanup | Watermark on each side plus a time-range condition |
| Restart rules | Stateless logic and rates change freely; keys, state schema, operators and shuffle partitions need a new checkpoint |
| Falling behind | Processed rate below input rate; read `durationMs`, then tasks, state, sink, then scale |
| Micro-batch vs Real-Time Mode vs Flink | Seconds and one engine; sub-second in Spark; rich timers and low-latency joins |
| Transactions | Coordinator, epoch fencing, commit markers, `read_committed` up to the LSO |
| Rebalance clocks | `session.timeout.ms` for crashes, `max.poll.interval.ms` for stuck consumers |
| KIP-848 | Broker-side coordinator, incremental reconciliation, no stop-the-world step |
| KRaft | Metadata as a Raft-replicated log; ZooKeeper removed in 4.0 |

### Practice

::: try
**1. The exactly-once drill.** Answer aloud in 90 seconds: "How does Structured Streaming achieve exactly-once from Kafka to Delta?" Include the order of the three writes, the three conditions and one failure window.
:::

?? Answer to 1
Offsets are written to `offsets/N` before the batch, tasks read exactly that range from Kafka, state is committed as a new version and the Delta write is made, then `commits/N` is written. On restart, a batch with offsets but no commit is re-run with the same offsets and `batch_id`. Conditions: a replayable source, deterministic processing and an idempotent or transactional sink (Delta commits are atomic and idempotent per query and batch). The failure window is between the sink write and the commit marker, where a duplicate write can occur, which Delta absorbs. Writing back to Kafka would be at-least-once.

::: try
**2. Watermark sizing.** A mobile app reports events with a median lateness of 20 seconds and a 99th percentile of 12 minutes. Dashboards need final five-minute counts within 20 minutes. Choose a delay and say what you do with the remaining late events.
:::

?? A solution to 2
A delay of about 12 to 15 minutes covers the 99th percentile and keeps a five-minute window final in roughly 17 to 20 minutes, inside the 20 minute budget. Use update mode to a dashboard sink for early numbers and append mode for the final table. Monitor `numRowsDroppedByWatermark`, and reconcile events later than the delay with a periodic batch job over bronze that corrects the final table with a MERGE.

::: try
**3. Diagnose a lagging pipeline.** A Spark query reads Kafka and merges into a table. Input is 20,000 rows per second, processed is 12,000, and `durationMs` shows `addBatch` at 90 percent of the batch time. Lag is on all partitions. Write your next four checks.
:::

?? A solution to 3
First open the batch's stages: one slow stage or all of them, and whether task times are uniform (not skew) or one task is far longer (skew). Second, check whether the time is inside the MERGE (executors idle while the sink works) and whether the target table has many small files or needs partition pruning in the merge condition. Third, check state size for a growing `numRowsTotal`. Fourth, only then scale executors or `minPartitions`, and set `maxOffsetsPerTrigger` to keep batch sizes stable while the query catches up.

### What comes next

The next section, [Trick and gotcha questions](#gotchas), collects the questions built to catch confident but wrong answers, many of which sit on the edges of streaming and Kafka: the shuffle partition count that cannot change, offsets that Spark does not commit, `acks=all` that is not safe on its own. Use it after this one as a check that your claims carry their conditions.
