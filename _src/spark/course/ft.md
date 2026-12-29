This section is for engineers who can already write a streaming query and now have to explain what happens when it dies. It assumes [Structured Streaming basics](#ssbasics) (micro-batches, triggers, output modes), [Stateful streaming operations](#stateful) and [State store internals](#statestore) (state is versioned per batch and lives in the checkpoint). "How do you get exactly-once?" is the most asked streaming interview question, and the senior answer is a precise protocol, not a slogan.

**What you will be able to do afterwards**

- Describe the checkpoint folder file by file (`metadata`, `offsets/`, `commits/`, `sources/`, `state/`) and read an `offsets/N` file.
- Walk through the five steps of a micro-batch and say exactly what Spark does after a crash at each point, including the one that sends a batch to the sink twice.
- Explain why the Kafka sink is at-least-once, why the file sink and Delta are effectively exactly-once, and how to make a `foreachBatch` write idempotent with the batch id.
- Decide which query changes survive a restart on the same checkpoint and which need a new one, and name the things that silently break replay (non-determinism, side effects, deleted source data).

**The mental model.** Structured Streaming does not promise that every step runs once. It promises that every micro-batch is *planned once and re-run identically*. The plan (the input offset range) is written to a durable log before any work starts, so a retry reads the same rows. Re-running the same rows through deterministic code with the same starting state gives the same output. Whether that output lands in the sink once or twice is then a property of the sink. So "exactly-once" is really "at-least-once execution plus an idempotent or transactional write".

[[fig:ft_protocol]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The checkpoint and the commit protocol

A checkpoint is the query's memory. Everything Spark needs to resume lives in one folder, and the rules for writing into it are what make recovery safe. The first topic explains what is in the folder and why each file exists. The second follows one micro-batch through its five steps and replays every possible crash. The third covers the practical side: which edits you may make to a query that already has a checkpoint, and what the folder costs on an object store.

### What lives in a checkpoint

::: plain
A checkpoint is the bookmark and the diary of a long-running reader. The bookmark says which pages were planned for the next sitting (offsets), the diary says which sittings were completed (commits), and the notebook on the side holds running tallies (state). If the reader falls asleep mid-chapter, the bookmark tells them exactly where to start the chapter again.
:::

You set the folder with `.option("checkpointLocation", path)` on the writer, or globally with `spark.sql.streaming.checkpointLocation` (undefined by default). Use a path on reliable storage (HDFS, MinIO or any S3-compatible store, or a POSIX volume on Kubernetes), never a local executor disk, because the driver may restart on another machine. One checkpoint belongs to exactly one query: sharing a folder between two queries corrupts both. Memory and console sinks work without one and use a temporary location, which is fine for experiments and wrong for anything you want to resume.

On Spark 4.3.0 a stateful query writes this layout (file names shown without the hidden `.N.crc` checksum companions that the local filesystem adds):

```text
chk/a/
  metadata        {"id":"7c2fad9f-..."}   query id, fixed for the life of the checkpoint
  offsets/0 1 2   write-ahead log: the planned input range of each batch
  commits/0 1 2   marker: batch N finished
  sources/0/      source-specific log (file source: files already seen)
  state/0/0/1.delta 2.delta ...   operator 0, shuffle partition 0, one file per version
```

What each part does:

| Path | Written | Holds | Needed for |
|---|---|---|---|
| `metadata` | once, at first start | the query `id` (the `runId` changes on every restart, the `id` does not) | recognising "this is the same query" |
| `offsets/N` | before batch N runs | first line `v1`, then a JSON line with `batchWatermarkMs`, `batchTimestampMs` and a pinned `conf` map, then one line per source with its end offset | replaying the batch exactly |
| `commits/N` | after batch N is fully done | `v1` and a JSON line with `nextBatchWatermarkMs` | knowing which batches are finished |
| `sources/<i>/` | by sources that need it | e.g. the file source's log of files seen | not re-reading files |
| `state/<op>/<partition>/` | during each batch | `N.delta` change files and periodic `.snapshot` files per stateful operator and shuffle partition | restoring aggregates, joins and dedup state |

Two details are easy to miss. First, the `offsets/N` file stores the batch timestamp and the watermark that the batch used, so a replay evaluates `current_timestamp()` and event-time windows with the same values as the first attempt. Second, it also pins a set of SQL confs (the state store provider class, `spark.sql.shuffle.partitions`, state format versions and others). That is why editing those settings on restart has no effect for an existing checkpoint: Spark reads the values the query started with, not the new ones. The offset for the Kafka source is a JSON map of topic, partition and next offset; for the rate source it is a single number.

[[fig:eosCheckpoint]]

The checkpoint, not the source, is the system of record for progress. The Kafka source does not use consumer-group commits to remember its position; it reads the position from `offsets/`. This is why deleting a checkpoint and restarting with `startingOffsets` unchanged either skips data (`latest`) or reprocesses it (`earliest`), and why state is lost with it.

::: deeper
**Who writes these files.** The driver does, from `MicroBatchExecution`, through a `CheckpointFileManager`. The offset log is an `OffsetSeqLog` and the commit log a `CommitLog`, both subclasses of `HDFSMetadataLog`, which writes each entry to a temporary file and then atomically renames it to its final name. The rename is the commit point: a reader either sees the whole `offsets/N` or none of it. State files are written by the executors, one per partition and version, through the same atomic-write rule; the driver learns that all partitions finished when the stage completes.

**Why two logs and not one.** `offsets/N` answers "what was this batch supposed to read", and has to exist before processing so the answer survives a crash mid-batch. `commits/N` answers "did the sink finish", and has to be written after. A single file written once cannot express both. The gap between them is the window in which replay is needed.

**Cleanup.** Spark keeps the most recent `spark.sql.streaming.minBatchesToRetain` batches (default 100) of logs and purges older entries, and state stores delete old delta and snapshot files in the background maintenance thread. Setting the retention far lower saves little space and removes the ability to inspect recent batches when debugging.

**Reading the files.** `offsets/N` is plain text, so `cat` shows the offset range of any batch. A common debugging move is to compare the end offsets of the last `offsets/` file with the topic's end offsets to measure lag by hand, or to find which batch contained a bad record.

**Async progress tracking.** The Structured Streaming performance tips page documents an option `asyncProgressTrackingEnabled` (default false, with `asyncProgressTrackingCheckpointIntervalMs`, default 1000) that checkpoints progress asynchronously to cut per-batch latency. Its documented limitations are that it supports only stateless queries with a Kafka sink and that it does not give end-to-end exactly-once, so treat it as a latency tool for use cases that tolerate duplicates.

> **Interview:** "What is in a checkpoint?" A good answer: the query id, a write-ahead offset log with one file per batch, a commit log with one marker per finished batch, source logs for sources that need them, and versioned state store files per operator and partition. Then add the key point: offsets are written before the batch and commits after, and the gap between them is what recovery uses.
:::

::: check
?? What is the difference between `offsets/N` and `commits/N`?
`offsets/N` is written before batch N runs and records its planned input range (a write-ahead log). `commits/N` is written after the sink write succeeded and marks the batch finished.

?? Why does changing `spark.sql.shuffle.partitions` on restart not change a stateful query that already has a checkpoint?
The offset log pins the confs the query started with, and state is laid out per shuffle partition, so Spark keeps the original value.

?? Where does the Kafka source remember its position?
In the checkpoint's `offsets/` files, not in Kafka consumer-group commits.
:::

::: resources
- Book: [The Internals of Spark Structured Streaming: offsets and metadata checkpointing](https://books.japila.pl/spark-structured-streaming-internals/offsets-and-metadata-checkpointing/) · how the offset and commit logs are written
- Docs: [Structured Streaming performance tips](https://spark.apache.org/docs/latest/streaming/performance-tips.html) · asynchronous progress tracking, its options and limitations
- Docs: [Miscellaneous notes](https://spark.apache.org/docs/latest/streaming/additional-information.html) · configs such as `spark.sql.shuffle.partitions` that cannot change after a query has run
- Repo: [MicroBatchExecution.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/runtime/MicroBatchExecution.scala) · the driver loop that writes the logs
- Repo: [HDFSMetadataLog.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/checkpointing/HDFSMetadataLog.scala) · atomic rename of each log entry
:::

### One batch, five steps, every crash

::: plain
A bank teller writes "about to move 50 from A to B" in a ledger before touching any account, does the move, then ticks the line as done. If the lights go out, the teller reads the ledger on return: an untick means "do this one again", and the ledger line says exactly what "this one" was. Doing it again is only harmless if the move itself can be repeated safely.
:::

Each micro-batch runs the same five steps, driven by `MicroBatchExecution`:

1. **Plan.** Spark asks each source for its latest available offset and decides the batch's range, for example Kafka partition 0 offsets [1200, 1450), limited by `maxOffsetsPerTrigger` if set.
2. **Log.** It writes the range to `offsets/N`. Only after this file exists does anything else happen. This is the write-ahead log.
3. **Process.** It reads exactly that range, runs the plan and updates state, producing state version N from version N-1.
4. **Write.** It hands the result to the sink.
5. **Commit.** It writes `commits/N`.

On restart Spark compares the two logs. The latest entry in `commits/` tells it which batch last finished; if `offsets/` has an entry newer than that, the batch was planned but not confirmed, and Spark re-runs it *with the recorded offsets*, not with fresh ones. That single rule gives every row of this table:

| Crash point | Files on disk | On restart | Sink sees |
|---|---|---|---|
| A: before `offsets/N` is written | `commits/N-1` | Batch N is planned afresh, possibly with a larger range | nothing yet |
| B: after `offsets/N`, before the sink finished | `offsets/N` | Re-run N with the same offsets; state reloads at version N-1 | batch N, possibly after a partial earlier write |
| C: sink write done, before `commits/N` | `offsets/N` | Re-run N with the same offsets | **batch N a second time** |
| D: after `commits/N` | `commits/N` | Plan batch N+1 | nothing repeated |

Row C is the whole reason this topic exists. Spark cannot tell B from C, because the sink write and the commit file are two separate effects with no transaction spanning both. It always re-runs. State is safe by construction: the re-run starts from state version N-1 and rewrites version N, so an aggregate is counted once. The sink is not covered by that argument, so it must tolerate the repeat. [Fault-tolerance semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) in the official guide states the same contract: replayable sources and idempotent sinks.

You can watch the replay. This stops a query, deletes the last commit file to imitate crash point C, restarts on the same checkpoint and prints the batch id that `foreachBatch` receives first:

```python
def fb(df, bid): seen.append((bid, df.count()))
start = lambda: (rate_agg.writeStream.outputMode("update").foreachBatch(fb)
    .option("checkpointLocation", "chk/a").start())
q = start(); time.sleep(5); q.stop()          # batches 0..4 commit
os.remove("chk/a/commits/4")                  # crash point C for batch 4
seen.clear(); q = start(); time.sleep(4); q.stop()
print(seen[0][0])                             # 4: replayed, offsets/4 unchanged
```

On Spark 4.3.0 the first batch id after the restart was 4 and the contents of `offsets/4` were byte-identical to before. Batch 4 reached `foreachBatch` twice in total, which is exactly the duplicate delivery that an idempotent write must absorb.

[[fig:ft_sinks]]

> **Pitfall:** A restart is not a resume from where the *process* stopped. It is a resume from where the *logs* say. Work done after the last durable log write (a partly written output file, a Kafka record already published) is simply forgotten by Spark and may reappear.

::: deeper
**Exactly-once state versus exactly-once output.** Interviewers often conflate the two. State updates are internally exactly-once because each version is a pure function of the previous version and the batch input, and files are named by version. Output is a side effect outside Spark's control. The phrase "end-to-end exactly-once" always needs the clause "when the sink is idempotent or transactional".

**What `batchTimestampMs` buys you.** Functions such as `current_timestamp()` are evaluated once per batch using the timestamp stored in `offsets/N`. A replay therefore sees the same value, so the common pattern of stamping rows with the processing time stays deterministic *across replays of the same batch*, though not across different batches.

**Partial failures inside step 3.** A task failure inside a batch (an executor lost, a fetch failure) is handled by ordinary Spark task retry inside the same batch and never touches the logs. Only a failure that stops the whole query (driver lost, an exception that exhausts retries) leads to the replay path. A half-finished state version from a failed attempt is never used, because the replay rewrites that version from N-1.

**Failure modes you will see.** If the checkpoint was written by a newer Spark version than the one reading it, the offset log's `v1` header and confs can fail the start with an incompatibility error; running a streaming job on a different Spark minor version than it was checkpointed with is a migration to plan, not an accident to hope through. If `offsets/N` is present but the source no longer has the range (Kafka retention expired during the outage), the Kafka source raises a data-loss error unless `failOnDataLoss` is turned off, and then replay is no longer faithful.

> **Interview:** "A query crashes in the middle of a batch. What happens?" Model answer: "The offset log already holds the planned range for that batch, and the commit log does not hold the batch. On restart Spark sees an offsets entry with no commit, reloads state at the previous version and re-runs the batch with the same offsets and the same recorded batch timestamp, so the computation is identical. The sink may have received part or all of the output the first time, so exactly-once output depends on the sink being idempotent or transactional. Kafka's sink is not, so a replay duplicates records."
:::

::: check
?? A query crashes after the sink write but before `commits/N` is written. What does the restart do?
It finds `offsets/N` without `commits/N`, reloads state at version N-1 and re-runs batch N with the recorded offsets. The sink receives batch N a second time.

?? Why can Spark not tell whether the sink had finished when the crash happened?
The sink write and the commit file are separate effects with no transaction across them, so Spark always re-runs the batch.

?? Does a replayed batch double-count an aggregate in state?
No. The replay starts from state version N-1 and rewrites version N, so state is updated once; only the sink output can be duplicated.
:::

::: resources
- Docs: [Fault-tolerance semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) · replayable sources, idempotent sinks, checkpoint for recovery
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://people.eecs.berkeley.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the write-ahead log and prefix-integrity design
- Article: [Spark Internals stories: Exactly once, for real](https://vinodkc.github.io/sparklearning/ss/exactly_once_delivery.html) · a worked walk-through of the delivery guarantee
- Repo: [MicroBatchExecution.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/runtime/MicroBatchExecution.scala) · `constructNextBatch` and `runBatch`
:::

### Changing a query, and checkpoints on object stores

::: plain
A checkpoint is the notebook of one specific recipe. You can swap the garnish (a filter, a log line) and keep using the notebook, but if you change what is being tallied (the grouping key, the aggregate), the old tallies no longer mean anything and you need a fresh notebook.
:::

Queries change: a bug is fixed, a column is added, a threshold moves. The rule of thumb is that a change is compatible when the data already in the checkpoint (offsets, state) still means the same thing for the new plan. The [recovery semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovery-semantics-after-changes-in-a-streaming-query) section of the guide is the authority; the table summarises it.

| Usually allowed | Not allowed (needs a new checkpoint) |
|---|---|
| Adding or changing filters, projections and other stateless transformations | Changing stateful operators, their grouping keys, aggregate functions or state schema |
| Changing the trigger interval | Changing `spark.sql.shuffle.partitions` for a stateful query (state is laid out per partition) |
| Changing sink options (within limits) | Changing the sink type in some directions, for example Kafka output to a file sink (the reverse, file sink to Kafka sink, is allowed and Kafka sees only the new data) |
| Changing `maxOffsetsPerTrigger` and other rate limits | Changing the number or type of input sources, or the topics or files a source subscribes to |

The guide marks many of these "depends on the exact change", so the safe habit is to test a change on a copy of the checkpoint (copy the folder, start the new code against the copy) before touching production. A mismatch surfaces at start as an error about the state schema, the number of partitions or the sink, not as silent wrong output. The dangerous ones are the *semantic* changes that compile and start fine: a changed filter on a stateful query keeps old state built under the old filter, and a changed UDF body is invisible to Spark.

**When you do need a new checkpoint**, treat it as a migration with three decisions:

1. **Where to start reading.** Pick `startingOffsets` deliberately (or a timestamp) so there is neither a gap nor a large overlap.
2. **What to do with state.** It is gone. Either rebuild it by reprocessing enough history to cover the longest window or key lifetime, or accept an approximate warm-up and document it.
3. **How to reconcile the sink.** Backfill a gap, or make the overlap harmless with an idempotent write or a deduplication step.

**Checkpoints on object stores.** Per batch a query writes `offsets/N`, `commits/N`, one or more state files per partition and, for the file sink, a `_spark_metadata` entry. Each is a small file written to a temp name and renamed. On HDFS a rename is a cheap metadata operation, but on S3-compatible stores a rename is a copy plus delete and listing may be slower, so the cost per batch is a fixed latency floor of tens to hundreds of milliseconds, regardless of data volume. Three habits help:

- Use a trigger interval that amortises it. A 200 ms floor is irrelevant at 30 s batches and dominant at 1 s batches.
- Prefer stores or filesystem connectors that offer atomic, rename-free file creation (the pluggable `CheckpointFileManager`, configurable through `spark.sql.streaming.checkpointFileManagerClass`, exists so a store can provide its own).
- Keep the checkpoint close to the compute where rename is cheap, for example HDFS or a fast volume, even when the data sink is object storage. See [lakehouse formats](index.html#lakehouse) for what the output side adds.

::: deeper
**Why state layout pins partitions.** Each stateful operator hashes keys into `spark.sql.shuffle.partitions` partitions and partition p always loads the state files for partition p. Changing the count would route a key to a different file than the one that holds its state. Since the value is pinned in the offset log's conf map, a restart with a new setting silently keeps the old one. Choose it high enough at first start, because it cannot be raised later without a new checkpoint (see [State store internals](#statestore)).

**Schema evolution inside state.** State rows are serialised as unsafe rows with a fixed schema. Adding a field to a state value, or changing a column type in an aggregate, makes old bytes unreadable and fails the query on start. Plan stateful schemas with room for growth, or write a migration that reprocesses from the source.

**Compatibility across Spark versions.** The guide and the release migration notes describe which checkpoint formats a newer Spark can read; across a major upgrade test restart on a copy of the checkpoint first, and keep the old checkpoint until the new query has run several batches.

> **Interview:** "Can I change the grouping key of a running aggregation?" Model answer: "No, not on the same checkpoint. State is keyed by the old grouping and partitioned by its hash, so the new plan cannot find or interpret it. I would start a new checkpoint, choose starting offsets to cover the longest window, write into an idempotent sink so the overlap with the old run collapses, and retire the old query once the new one has caught up."
:::

::: check
?? Name two changes allowed on an existing checkpoint and two that are not.
Allowed: changing a stateless filter or projection, changing the trigger interval. Not allowed: changing the grouping key or state schema of a stateful operator, changing `spark.sql.shuffle.partitions` for a stateful query.

?? What happens if you delete the checkpoint and restart?
The query forgets its progress and starts from `startingOffsets`, skipping or reprocessing data, and all state is lost.

?? Why does a checkpoint on S3-compatible storage add latency?
Each batch writes several small files through a temp file and a rename, and rename on an object store is a copy plus delete, giving a per-batch latency floor.
:::

::: resources
- Docs: [Recovery semantics after changes in a streaming query](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovery-semantics-after-changes-in-a-streaming-query) · which edits are allowed
- Docs: [Miscellaneous notes](https://spark.apache.org/docs/latest/streaming/additional-information.html) · `spark.sql.shuffle.partitions` and the state store provider class cannot change after the query has run
- Book: [Streaming state store internals](https://books.japila.pl/spark-structured-streaming-internals/) · state layout and providers
- Repo: [CheckpointFileManager.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/checkpointing/CheckpointFileManager.scala) · atomic file writes and the pluggable manager
:::

## Exactly-once at the sink

Spark gives you a replayable batch. This group is about the last hop, where that batch meets the outside world. The first topic compares the built-in sinks and states precisely which are exactly-once and why the Kafka sink is not. The second covers `foreachBatch`, the escape hatch for building your own exactly-once write with the batch id. The third lists what quietly breaks the guarantee and covers ordering and Delta as a streaming source.

### What each sink guarantees

::: plain
Imagine posting the same parcel twice by accident. A post office that logs every tracking number simply ignores the second copy (a transactional sink). A mail-sorting bin that stores each parcel under its tracking number just overwrites itself (an idempotent sink). A mailbox that only collects whatever is dropped in (Kafka) ends up with two parcels, and the recipient has to notice the duplicate.
:::

The previous topic established that sink writes can repeat. Three families of sink respond to a repeat in three different ways, shown in the figure above. The full condition for end-to-end exactly-once has three parts, and interviewers mark you down for missing any one:

1. **A replayable source**, so a batch can be read again with exactly the same input (Kafka offsets, files, table versions).
2. **Deterministic processing plus checkpointed progress and state**, so re-running the batch produces the same output.
3. **An idempotent or transactional sink**, so writing the same batch twice has the effect of writing it once.

Spark supplies the first two. The third is a property of the sink you choose.

| Sink | Guarantee | Why |
|---|---|---|
| File sink (parquet, orc, json, csv, text) | Exactly-once for readers that honour the log | Writes data files, then records them in `_spark_metadata/N`; a replayed batch rewrites the same list |
| Delta Lake | Exactly-once | Each batch is one atomic table commit; Delta also stores query id and batch version so a replay is skipped |
| Iceberg | Exactly-once for its streaming write | The commit is an atomic snapshot; the streaming write records the query id and epoch (batch) id in the snapshot summary and skips epochs it already committed |
| Kafka sink | **At-least-once** | Publishing records is not undone or deduplicated by a replay |
| `foreachBatch` | As safe as your code | You choose the write; you must make it idempotent |
| `foreach` (per row) | At-least-once unless you use `open(partitionId, epochId)` to dedupe | Side effects repeat on replay |
| Console, memory | Debugging only | Not fault tolerant in the sense of the guide |

**The file sink in detail.** Executors write data files; when a batch finishes the driver writes a metadata file `_spark_metadata/N` listing the files that belong to batch N. Spark readers of that folder (`spark.read.parquet(path)`) consult the log, so files left behind by a failed attempt, or by a replay that wrote different file names, are ignored. Exactly-once therefore holds for Spark readers. Other tools that simply list the folder (a Hive external table, a plain object listing) may see stray files and duplicates. If non-Spark consumers read the folder, prefer a table format.

**Why the Kafka sink is at-least-once.** The Kafka sink publishes records with a producer from each task, and Spark's batch commit is a separate step. There is no transaction that spans "records published" and `commits/N`. After crash point C the batch is published again, and consumers see every record twice. Producer-level idempotence (`enable.idempotence`) does not help: it deduplicates retries inside one producer session by producer id and sequence number, but a restarted query uses new producers with new ids, so duplicates across a replay pass straight through. The practical answers:

- **Deduplicate downstream.** Include a stable unique event id in each record and have consumers (or a downstream stream) drop repeats, for example with `dropDuplicatesWithinWatermark` on the id, or an upsert into a key-addressable store.
- **Make duplicates harmless by design.** Use the entity key as the Kafka record key and have consumers treat records as upserts (a compacted topic, or a table keyed by that id), so a repeat overwrites itself.
- **Use Kafka transactions yourself.** A transactional producer in `foreachBatch`, with the batch id stored with the transaction, is possible but is custom code and is bounded by how consumers read (`isolation.level=read_committed`). See [Kafka transactions and exactly-once](#ktxn) for the broker side.

**Delta and Iceberg.** Table formats make the commit itself atomic: either all files of a batch appear in the table or none do, and readers never see a half-written batch. A plain streaming write into Delta (`writeStream.format("delta")`) records the query id and batch id in the transaction log, so a replayed batch is recognised and skipped. That is the "transactional sink" row of the earlier figure. The cost is commit latency and small-file growth per batch (see [Small files and compaction](#smallfiles)).

> **Pitfall:** "The file sink is exactly-once, so the folder is safe to read with anything." It is exactly-once for readers that use the `_spark_metadata` log. A Hive table pointed at the folder, or a downstream tool that lists files, can read orphans.

> **Tip:** When choosing a sink for a new pipeline, prefer a table format over a bare file folder or Kafka. You get exactly-once commits, schema evolution, compaction and time travel for free, and the lakehouse articles in the [data engineering course](index.html#lakehouse) cover the details.

::: deeper
**Idempotent versus two-phase-commit sinks.** Two different ways to make a replay harmless, with different costs.

| | Idempotent sink | Two-phase-commit (transactional) sink |
|---|---|---|
| Idea | Writing the same batch again has no new effect (same key or same location) | Stage the output, commit it atomically only once per batch id |
| Spark's role | Calls the write again on replay | Asks the sink to commit with the batch id; sink skips known ids |
| Needs | A natural key, or a deterministic output location | Transactional support in the store and a place to store batch ids |
| Failure window | None, if keys and values are deterministic | Between "staged" and "committed": resolved by checking the stored id on replay |
| Visibility | Partial results can be visible during the write | Output becomes visible atomically |
| Examples | MERGE or upsert on a key, overwrite of a path named by batch id | Delta, Iceberg, the file sink with its metadata log |
| Cost | Key design, extra read-modify-write | Commit coordination, table format dependency |

Idempotent writes are simpler and work with any key-addressable store (a relational table with an upsert, a key-value store, an object path). They need deterministic content: if the replay changes values for the same key, you get the later value, not an error. Transactional sinks give atomic visibility but tie you to a format that can store and check batch ids.

**Delta's role in the replay.** On replay Delta's streaming writer reads the `txn` action for the query id from the table log. If the recorded batch version is greater than or equal to the replay's batch id, the commit is skipped. This is why you must not point two different queries at one table under the same application id: they would suppress each other's batches.

> **Interview:** "Is Structured Streaming exactly-once?" Model answer: "End to end it is exactly-once only when three things hold: the source is replayable, processing is deterministic with progress and state checkpointed, and the sink is idempotent or transactional. Spark itself is at-least-once in execution: a crash can re-run the last batch with identical offsets. The file sink and Delta absorb the repeat through their metadata or transaction log. The Kafka sink does not, so it is at-least-once, and I would give records a unique event id and deduplicate downstream or make the consumer an upsert."
:::

::: check
?? Is the Kafka sink exactly-once? What do you do about it?
No, it is at-least-once: a replayed batch publishes the same records again. Include a unique event id and deduplicate downstream, or write keyed records consumed as upserts.

?? Why is the file sink exactly-once only for Spark readers?
Readers that honour `_spark_metadata` see only files listed in committed batches; tools that list the folder directly can see files from failed or replayed attempts.

?? Why does Kafka producer idempotence not remove duplicates after a Spark replay?
Producer idempotence works within one producer session (producer id plus sequence number). A restarted query creates new producers, so republished records are new to the broker.
:::

::: resources
- Article: [Spark Internals stories: Exactly once, for real](https://vinodkc.github.io/sparklearning/ss/exactly_once_delivery.html) · the delivery guarantee walked through with sinks
- Docs: [Fault-tolerance semantics](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) · the official contract
- Docs: [Structured Streaming + Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · the Kafka sink and its at-least-once note
- Docs: [Delta Lake: table streaming reads and writes](https://docs.delta.io/latest/delta-streaming.html) · streaming into Delta and idempotent writes
- Repo: [Iceberg Spark streaming writes](https://iceberg.apache.org/docs/latest/spark-structured-streaming/) · the Iceberg streaming sink
:::

### foreachBatch and the batch id

::: plain
`foreachBatch` hands you each finished parcel of data plus a ticket number, and says "you decide where it goes". If you file the parcel in a drawer labelled with the ticket number, a second delivery of the same ticket lands in the same drawer and changes nothing. That is the whole trick.
:::

`foreachBatch(function)` calls your function once per micro-batch with two arguments: the micro-batch as an ordinary (non-streaming) DataFrame, and `batch_id`, a monotonically increasing number. The batch id is the key to exactness: it is read from the checkpoint, so a replayed batch arrives with the **same id and the same rows** as the first attempt. The official [foreach and foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) guide lists what it is for: reusing batch writers that streaming does not support directly (JDBC, MERGE, Elasticsearch), writing to multiple sinks, and applying extra DataFrame operations per batch. It provides at-least-once by default; you add the last mile.

There are three idempotent patterns, matched to figure above.

**1. Upsert by a unique key.** A MERGE keyed on a unique id is naturally idempotent: the replayed rows match existing keys and update them to the same values. It needs a table format with MERGE (Delta, Iceberg) or a database upsert. Deduplicate inside the batch first, because MERGE fails if two source rows match the same target row:

```python
def upsert(batch_df, batch_id):
    batch_df.dropDuplicates(["order_id"]).createOrReplaceTempView("updates")
    batch_df.sparkSession.sql("""
      MERGE INTO silver.orders t USING updates s ON t.order_id = s.order_id
      WHEN MATCHED THEN UPDATE SET * WHEN NOT MATCHED THEN INSERT *""")

(orders_stream.writeStream.foreachBatch(upsert)
   .option("checkpointLocation", "s3://chk/orders_silver/").start())
```

This needs a MERGE-capable table (Delta or Iceberg), so it is shown for syntax only.

**2. A location derived from the batch id.** Write the batch to a path or partition named by `batch_id` with overwrite semantics. A replay overwrites the same files with the same rows. Readers must read all `batch=` folders and must not read while a batch is mid-overwrite, so it suits staging areas more than live tables.

**3. A version guard.** Delta's writer takes the options `txnAppId` and `txnVersion`. Set the first to a stable identifier of the stream (a constant string, or the query id) and the second to the `batch_id`. Delta stores the pair in the log and ignores a later write with a pair it has already committed:

```python
def write_delta(batch_df, batch_id):
    (batch_df.write.format("delta").mode("append")
        .option("txnAppId", "orders_silver_v1")   # stable per query and table
        .option("txnVersion", batch_id)           # must increase per batch
        .save("/lake/silver/orders"))
```

This is how a batch that writes to *several* Delta tables becomes safe: give each write its own `txnAppId` (one per target table) and the same `txnVersion`. If the crash happened after table A was written but before table B, the replay skips A and writes B. The version must increase, so after starting a new checkpoint (batch ids restart at 0) use a new `txnAppId`, otherwise Delta would skip your first batches as already committed. The syntax is checked offline; running it needs the Delta package.

**Multiple sinks and caching.** Inside `foreachBatch` each write action re-evaluates the batch DataFrame unless you cache it. For two sinks call `batch_df.persist()` first and `unpersist()` at the end, so the source is read and the transformation run once, and so both writes see the same data.

> **Pitfall:** Writing "if batch_id was already written, skip" with a *separate* tracking table is not idempotent unless the tracking write and the data write commit atomically. A crash between them leaves the data written and the id untracked (duplicate on replay) or the id tracked and the data missing (lost batch). Put the id inside the same transaction as the data, as Delta's `txnVersion` does, or make the write a pure overwrite.

::: deeper
**What the function must not do.** The function runs on the driver and may be invoked again with the same batch. It must not read mutable external state that changes the content for the same batch id, must not increment counters elsewhere, and should not assume it runs once per id.

**Row-level alternative: `foreach`.** A `ForeachWriter` (or in Python a class with `open(partition_id, epoch_id)`, `process(row)`, `close(error)`) is called per row. `open` returns whether to process this partition and epoch, which is the hook for deduplication with a stored epoch id. It is finer-grained but slower and harder to make atomic than a batch-level write.

**Parallelism and write size.** The batch DataFrame keeps the shuffle partitioning of the plan. For a database sink, repartition to a small number before writing to bound connections, and prefer batch inserts or COPY-style loads. A batch can also be empty; check `batch_df.isEmpty()` before an expensive MERGE.

**Batch id after a new checkpoint.** Ids restart from zero with a new checkpoint. Any scheme that records "highest batch id seen" must incorporate the query id (the `id` in `metadata`) or a generation number, or it will skip real data after a migration.

> **Interview:** "How do you write an exactly-once MERGE with foreachBatch?" Model answer: "foreachBatch gives at-least-once with a stable batch id and stable rows on replay. I deduplicate the batch on the business key, then MERGE on that key, which is idempotent because a replay rewrites the same values. For plain appends into Delta I pass txnAppId and txnVersion equal to the batch id so Delta skips a repeated commit. For several tables I use one app id per table with the same batch id, and I persist the batch so the source is not recomputed."
:::

::: check
?? How do you make `foreachBatch` writes idempotent?
MERGE on a unique key, write to a location derived from the batch id with overwrite, or record the batch id with the data in one transaction (Delta `txnAppId` and `txnVersion`). Persist the batch when writing to several sinks.

?? Why must `txnVersion` be tied to the batch id rather than a timestamp?
The batch id is stable across replays (read from the checkpoint), so the repeated batch carries the same version and is skipped; a timestamp would differ and the batch would be written twice.

?? Why is checking a separate "processed batches" table not enough?
The data write and the tracking write are two commits; a crash between them causes a duplicate or a lost batch unless both happen atomically.
:::

::: resources
- Docs: [Using foreach and foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) · the official guide, including the exactly-once notes
- Docs: [Delta Lake: table streaming reads and writes](https://docs.delta.io/latest/delta-streaming.html) · idempotent writes in foreachBatch with `txnAppId` and `txnVersion`
- Article: [Spark Internals stories: Delta in motion](https://vinodkc.github.io/sparklearning/data-sources/delta_streaming.html) · Delta as a streaming source and sink
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · the sink and batch execution classes behind foreachBatch
:::

### What breaks exactly-once, ordering and Delta sources

::: plain
Replay only works if redoing the job gives the same answer. If the recipe says "add a random pinch of salt", the second cooking is a different dish, and the first dish is already on the table. Anything that depends on the weather, the clock or a friend's opinion belongs outside the recipe.
:::

**Things that break the guarantee**

- **Non-determinism.** `rand()`, `uuid()`, `current_timestamp()` as a *business* value, unordered `first()` or `collect_list`, lookups against a mutable table and calls to external services produce different rows on replay. The replayed batch then writes different values for the same keys, which an idempotent sink silently accepts (last write wins) and a transactional sink may reject or duplicate. Note the exception: `current_timestamp()` is pinned per batch through `batchTimestampMs`, so it is stable across replays of one batch (see above), but not across batches. For random ids use a seed derived from the row (a hash of business columns), not a fresh random number.
- **Side effects.** Emails, API calls, counters and writes inside `foreach` or `map` happen again on replay and also on task retries inside a batch. Move them after an idempotent write, or make them dedupe on the batch id.
- **A deleted or moved checkpoint.** Progress and state are lost; see the previous topic.
- **Source data that disappeared.** Kafka retention shorter than an outage, or files deleted before they were read, break the replayable-source assumption. Keep source retention longer than your longest plausible outage plus recovery time, and leave `failOnDataLoss` on so the query fails loudly instead of skipping.
- **Mutable inputs.** A static DataFrame joined to a stream that is reloaded between attempts changes results; version it or pin it (for example a Delta table version).

**Ordering guarantees.** Within one Kafka partition, offsets are ordered and a batch reads a contiguous range. But Spark processes partitions in parallel, so there is no global order across a batch, and across Kafka partitions there is no order at all. A downstream consumer of the output also sees whatever order the sink writes. If order per key matters (for example applying CDC events), restore it explicitly: keep the latest event per key inside each batch by a sequence number or event timestamp (`row_number()` over a window partitioned by key and ordered by sequence, take rank 1), and write with an upsert that only applies a row if its sequence is newer than the stored one. For Kafka output, use the entity key as the record key so one key lands in one partition, which preserves per-key order for consumers.

**Delta as a streaming source.** A Delta table is a replayable source: the offset is a table version plus an index inside it, so a restart resumes exactly. The source streams the files *added* by each commit. A commit that rewrites or removes files (UPDATE, MERGE, DELETE, overwrite) is not an append, so by default the stream fails. Two ways out, from the [Delta streaming docs](https://docs.delta.io/latest/delta-streaming.html):

| Need | Option |
|---|---|
| Ignore such commits, keep reading appends | `skipChangeCommits` (replaced the deprecated `ignoreChanges`, which could re-emit rewritten files) |
| Receive the row-level changes | Enable Change Data Feed (`delta.enableChangeDataFeed`) on the table and read with `readChangeFeed` |

The second is the right choice for propagating updates and deletes downstream: the change feed contains inserts, update pre and post images and deletes, with a commit version, so a downstream `foreachBatch` MERGE can apply them. Ignoring change commits silently drops updates, so it suits append-mostly sources.

[[fig:ft_foreachbatch]]

::: deeper
**Deterministic replay for state.** Stateful operators add one more requirement: the plan must produce the same state transitions. `mapGroupsWithState` and `flatMapGroupsWithState` functions that call the clock or an external service break it. Use event time passed in the data, or `GroupState` processing-time timeouts that Spark controls.

**Backfill collisions.** If a downstream stream reads a Delta table that also receives compaction (`OPTIMIZE`), compaction commits rewrite files but add no new data; the source ignores such "no data change" commits, which is why compaction does not break a stream while `UPDATE` does.

> **Interview:** "Your stream writes duplicates after a restart. How do you find out why?" Model answer: "Check the sink type first. A Kafka sink or a plain foreachBatch append is at-least-once, so a replay after crash point C is expected. Then check for non-determinism that changes rows between attempts, a deleted or reset checkpoint (the offset log restarted from `startingOffsets`), and two queries sharing one checkpoint or one `txnAppId`. The fix is an idempotent key or a transactional sink, plus a unique event id for downstream deduplication."
:::

::: check
?? Why does `rand()` in a streaming transformation break exactly-once, and how do you fix it?
A replay produces different values for the same input rows, so the sink receives different content for the same batch. Derive the value from the row (a hash of business columns) or seed it deterministically.

?? How do you restore per-key order downstream when Spark gives none across partitions?
Pick the latest event per key in each batch by a sequence number or event time, and write with an upsert that applies a row only if its sequence is newer than the stored one.

?? A Delta source stream fails after an UPDATE on the table. What are your options?
Use `skipChangeCommits` to skip commits that rewrite files (updates are then not seen), or enable Change Data Feed and read the row-level changes with `readChangeFeed`.
:::

::: resources
- Article: [Spark Internals stories: Delta in motion](https://vinodkc.github.io/sparklearning/data-sources/delta_streaming.html) · Delta streaming source and sink in practice
- Docs: [Delta Lake: table streaming reads and writes](https://docs.delta.io/latest/delta-streaming.html) · `skipChangeCommits`, Change Data Feed, `txnAppId`
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · semantics and supported sinks
- Docs: [Delta Lake change data feed](https://docs.delta.io/latest/delta-change-data-feed.html) · row-level changes for downstream merges
:::

## Wrap-up

### Cheat sheet

| Topic | What to remember |
|---|---|
| Exactly-once recipe | Replayable source + deterministic processing with checkpointed offsets and state + idempotent or transactional sink |
| Execution semantics | At-least-once execution of the last batch; exactly-once effect comes from the sink |
| `metadata` | Query `id`, fixed for the checkpoint's life |
| `offsets/N` | Write-ahead log: planned range per source, batch timestamp, watermark, pinned confs; written before processing |
| `commits/N` | Written after the sink write; marks batch N done |
| `state/<op>/<partition>/` | Versioned `N.delta` files and snapshots per stateful operator and partition |
| Recovery rule | `offsets/N` without `commits/N` means re-run N with the same offsets from state N-1 |
| Crash after sink, before commit | The sink receives batch N twice |
| Kafka sink | At-least-once; add a unique event id and deduplicate downstream or consume as upserts |
| File sink | Exactly-once for readers that honour `_spark_metadata` |
| Delta and Iceberg | Atomic commits that record query and batch ids; replay is skipped |
| `foreachBatch` | Stable batch id and rows on replay; make writes MERGE, path-per-batch or version-guarded |
| Delta writer options | `txnAppId` per stream and table, `txnVersion` = batch id; new app id after a new checkpoint |
| Multi-sink writes | `persist()` the batch; one idempotent write per sink |
| Pinned confs | `spark.sql.shuffle.partitions` and state settings stick to the checkpoint |
| Allowed changes | Stateless filters and projections, trigger interval, rate limits |
| Needs new checkpoint | Stateful operators, grouping keys, state schema, shuffle partitions for state |
| Breaks replay | Non-determinism, side effects, deleted checkpoint, expired source data |
| Ordering | None across partitions; keep latest per key by sequence and upsert conditionally |
| Delta as source | `skipChangeCommits` skips rewrites; Change Data Feed gives row-level changes |

### Practice

::: try
**1. Crash drill.** Start a `rate` source query with `foreachBatch` and a checkpoint, stop it after a few batches, delete the newest `commits/` file (and its `.crc` file) and restart. Which batch id does `foreachBatch` receive first, and what does that prove?
:::

?? Answer to 1
The first id after the restart equals the deleted commit's number, because `offsets/N` exists without `commits/N`. The offsets file is unchanged, so the batch is replayed with identical input. It proves the at-least-once execution that the sink must absorb.

::: try
**2. Duplicate hunt.** A pipeline reads Kafka, aggregates per minute and writes results back to Kafka. After a nightly deploy a downstream consumer reports a handful of doubled records. List the causes in order of likelihood and the fix.
:::

?? Answer to 2
Most likely the deploy stopped the query between the sink write and `commits/N`, so batch N was replayed and the at-least-once Kafka sink published it again. Less likely: the checkpoint was reset and `startingOffsets=earliest` reprocessed data, or two queries shared a checkpoint. Fix: give each record a stable unique id (for example a hash of key and window) and deduplicate downstream or consume as an upsert on that key.

::: try
**3. Idempotent write by batch id.** Write a `foreachBatch` function for a plain parquet target that survives replays without duplicates and without any table format, and check it by listing the output.
:::

?? A solution to 3

```python
def write(df, batch_id):
    df.write.mode("overwrite").parquet(f"out/batch={batch_id}")  # same id, same path
q = (rate_df.writeStream.foreachBatch(write)
       .option("checkpointLocation", "chk/b").start())
# Spark 4.3.0: out/ contains batch=0, batch=1, batch=2, batch=3, one folder per batch id
```

A replay of batch N overwrites `batch=N` with identical rows, so nothing is duplicated. Readers must read the whole `out/` tree and tolerate a folder being rewritten.

::: try
**4. Interview or production task.** You must migrate a stateful `groupBy("customer").count()` stream to `groupBy("customer", "region")` with no gap and no double counting in a Delta sink. Outline the cutover.
:::

?? Answer to 4
The state is keyed by the old grouping, so a new checkpoint is required. Start the new query on a new checkpoint, reading from offsets early enough to rebuild state for the longest window or key lifetime. Write to a new target (or a new `txnAppId` with an upsert keyed on customer and region), compare it with the old output, then switch consumers and retire the old query and checkpoint. Because the grouping changes, do not append into the old table: the new keys would sit beside the old totals.

### What comes next

The next section, [Real-Time Mode and low-latency streaming](#rtm), asks what happens when micro-batch latency is too high: it covers the mode aimed at lower latency and how it relates to the micro-batch behaviour and delivery guarantees you learned here.
