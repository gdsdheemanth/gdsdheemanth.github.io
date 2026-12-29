This section is for engineers who already run, or are about to run, stateful Structured Streaming queries and want to know what happens to the state after the aggregation code has finished. It assumes [Stateful processing](#stateful) (aggregations, deduplication, stream-stream joins, watermarks and `transformWithState`), [Structured Streaming basics](#ssbasics) (micro-batches, checkpoints, progress reports) and [Memory management and the JVM](#memory) (heap, off-heap and executor memory). State is the part of a streaming job that grows, gets slow and fails in ways a batch job never does, so this section is where most streaming incidents are diagnosed.

**What you will be able to do afterwards**

- Explain what a state store is, how many of them a query has, which task touches which one, and why the partition count is fixed when the query first starts.
- Choose between the HDFS-backed and the RocksDB provider from state size, key count and latency needs, and configure the RocksDB provider with changelog checkpointing.
- Describe how a version of state is committed, what files appear in the checkpoint, how recovery replays them, and what maintenance, snapshot lag detection, row checksums and automatic snapshot repair do.
- Read a query's state with `spark.read.format("statestore")`, and read the state metrics in `lastProgress` to spot growth, skew and slow commits.
- Bound state with watermarks, TTL and incremental cleanup, and say what asynchronous progress tracking does and does not give you.

**The mental model.** A stateful operator is a function from (state at version N−1, new rows) to (state at version N, output rows). The state is a key-value map, and it is split into as many pieces as the operator has shuffle partitions. Each piece is owned by a **state store**: a versioned map that a task loads at the start of a batch, reads and writes while it processes rows, and commits at the end. Versions are durable: the checkpoint directory holds enough files to rebuild any retained version. Everything in this section is a consequence of that sentence: the choice of provider decides *where the map lives while a task runs*, the commit protocol decides *what is written to the checkpoint*, and maintenance decides *how long recovery takes*.

[[fig:stateStore]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## How state is organised and stored

The first two topics describe the shape of state. The first shows how a query's state is cut into stores, how a task uses one and how the layout is tied to the first run. The second compares the two built-in providers, which decide where the map lives while the task works.

### State stores, versions and partitions

::: plain
Think of a hotel with a fixed number of ledgers, one per floor. Each night one clerk takes a floor's ledger, enters the day's changes, signs and dates it, and puts it back. Yesterday's signed ledger is kept until today's is safely filed, so if the clerk falls ill halfway, the next clerk starts again from yesterday's page. The number of floors was decided on the day the hotel opened. Adding floors later would mean every guest's room number changes, so the hotel keeps the original count forever.
:::

**What a state store is.** In the Spark source a state store is an instance of `StateStore`, created by a `StateStoreProvider`, identified by `StateStoreId(checkpointRootLocation, operatorId, partitionId, storeName)`. It is a map from a key row to a value row (both `UnsafeRow` by default, see `spark.sql.streaming.stateStore.encodingFormat`, default `unsaferow`) with `get`, `put`, `remove`, `iterator` and `commit`. Stateful operators such as `StateStoreSaveExec` (aggregations), `StreamingDeduplicateExec`, `StreamingSymmetricHashJoinExec` (stream-stream joins) and the `transformWithState` operators each own their stores. A stream-stream join owns several, one per side and kind (keys-to-values and keys-with-index).

**The lifecycle of a store inside one micro-batch.** The operator runs through `StateStoreRDD`, an RDD with one partition per shuffle partition. For partition `p` in batch `N`:

1. The task asks the provider to **load** version `N − 1` of partition `p`. If the executor already holds that version in memory it reuses it, otherwise it rebuilds it from the checkpoint (next topic).
2. The operator reads and updates keys while it consumes the shuffled input rows.
3. At the end of the batch the task **commits**. Commit writes the change set to the checkpoint and produces version `N`.
4. The driver only marks the batch as complete in the commit log after every partition has committed. A task that failed mid-batch simply leaves version `N` uncommitted, and its retry loads `N − 1` again, so the state is never half-applied. With `spark.sql.streaming.stateStore.commitValidation.enabled` (default `true`) Spark also checks that every store instance of the batch really committed.

The `StateStoreCoordinator` runs on the driver. Executors report which store versions they hold, and the scheduler uses that to prefer the executor that already has partition `p` in memory (state-store-aware locality). This is why a stateful batch after a restart with fewer or different executors is slower than steady state: stores must be rebuilt from files.

**Why the partition count is fixed.** The operator requires its input to be hash-partitioned by the grouping key into `spark.sql.shuffle.partitions` partitions. The number that was in effect at the first start is written to the checkpoint (the `numPartitions` field of the state metadata, and in the offset log's batch metadata as `spark.sql.shuffle.partitions`). On every restart Spark uses the stored number, not the current setting. That is deliberate: a key's state lives in partition `hash(key) mod P`, and if `P` changed, the same key would route to a different partition and its state would appear lost. The consequences are practical:

| Situation | What happens |
|---|---|
| Change `spark.sql.shuffle.partitions` and restart with the same checkpoint | The stored value wins; the new setting is silently ignored for this query |
| Start with the default of 200 for a tiny query | 200 stores, 200 sets of files per version, 200 small tasks per batch, even if there are ten keys |
| Start with too few partitions for a large keyspace | Each store grows large; one slow store makes the whole batch wait |
| AQE | Adaptive query execution does not re-plan streaming micro-batches, so nothing coalesces the state exchange; the partition count is the stored one |

The remedy for a wrong count is a new checkpoint, which means replaying from a chosen offset and rebuilding state, or an offline rewrite of the state with a tool that reads the old state and writes a new partitioning. Treat the setting as a design decision made before the first deploy: size it for the **eventual** key count, and set it explicitly (`spark.sql.shuffle.partitions`, or a count that is a small multiple of the cores you expect).

> **Pitfall:** Tuning `spark.sql.shuffle.partitions` on a running query and seeing "nothing changed" is the classic symptom. The partition count in the Spark UI's SQL tab for the state exchange stays at the stored value.

> **Tip:** Run a trial query for a few batches with the planned partition count, then read the state with the state data source (a later topic) and check that the rows per `partition_id` are even and that each partition is a size one task and one cache can handle comfortably.

::: deeper
**State schema checks.** Besides the partition count, the checkpoint records the key and value schemas of every operator (`spark.sql.streaming.stateStore.stateSchemaCheck`, default `true`). If a restarted query would change an incompatible schema, such as a different grouping key type, Spark fails at start with a key-schema or value-schema incompatibility error (error class `STATE_STORE_KEY_SCHEMA_NOT_COMPATIBLE` and its value counterpart) instead of reading bytes with the wrong layout. Adding or removing a grouping column, or changing an aggregation list, is a state-incompatible change. The operator list is recorded too, so inserting a new stateful operator before an existing one shifts operator ids and usually breaks restore.

**Operator ids and the checkpoint layout.** State sits under `<checkpoint>/state/<operatorId>/<partitionId>/`, with a `_metadata` directory under each operator. An operator id comes from the plan position, not from a name you control. For this reason, query changes such as reordering stateful operators, or enabling a different join, need a new checkpoint. Several stateful operators in one query (`spark.sql.streaming.statefulOperator.allowMultiple`) each have their own directory.

**State store coordinator and preferred locations.** The preferred location is a hint, not a guarantee. After executor loss, dynamic allocation or a delay beyond `spark.locality.wait`, the task runs elsewhere and the provider loads the version from the checkpoint. That is functionally identical, only slower, and it is the first thing to rule out when "batch time doubled after a scale event".

**Not every operator has the same costs.** An aggregation touches one key per input row. A stream-stream join stores *every* row of both sides until the watermark and time-range condition says it can no longer match, so its state is proportional to rows, not keys. `dropDuplicates` stores one key per distinct id within the retention window. Estimate state as `keys × (key bytes + value bytes + overhead)` per retained window before choosing the provider.

> **Interview:** "Why does a streaming query ignore a new `spark.sql.shuffle.partitions` after a restart?" A strong answer: state is hash-partitioned by key into the partition count recorded at the first run, in the checkpoint. Changing the count would route a key to a different store than the one that holds its state, so Spark uses the stored number. To change it you start a new checkpoint (replay and rebuild state) or rewrite state offline, and so the count is chosen up front for the eventual key count.
:::

::: check
?? How many state stores does an aggregation in a query with 200 shuffle partitions have, and which task uses which?
Two hundred, one per shuffle partition. Task `p` of the `StateStoreRDD` in each batch loads version N−1 of store `p`, updates it, and commits version N.

?? A batch fails after 120 of 200 tasks committed their stores. What state does the retry see?
The batch is not recorded as complete, and every task loads version N−1 again and recommits N. The committed files of version N from the earlier attempt are overwritten or ignored, so state is never half-applied.

?? You raise `spark.sql.shuffle.partitions` from 200 to 800 and restart with the same checkpoint. What is the state partition count?
Still 200, the number recorded in the checkpoint. Changing it needs a new checkpoint or an offline state rewrite.
:::

::: resources
- Docs: [State store configuration](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#state-store) · the official reference for the provider settings and the stored partition rule
- Book: [The Internals of Spark Structured Streaming: stateful stream processing](https://books.japila.pl/spark-structured-streaming-internals/stateful-stream-processing/) · `StateStoreRDD`, `StateStoreCoordinator` and the stateful operators
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · checkpointing and the shuffle partition rule
- Repo: [Spark state package on GitHub](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/state) · `StateStore`, `StateStoreProvider`, `StateStoreConf`
:::

### HDFS-backed and RocksDB state stores

::: plain
The HDFS-backed store is a whiteboard in the room: instant to read and write, but limited by the size of the wall, and when the wall is full the whole room gets crowded and slow. The RocksDB store is a filing cabinet in the basement with a small desk drawer for the papers in use. It holds far more and it never crowds the room, but each lookup is slightly slower than glancing at the whiteboard.
:::

**The two providers.** The class is chosen with `spark.sql.streaming.stateStore.providerClass`. On Spark 4.3.0 the default is `org.apache.spark.sql.execution.streaming.state.HDFSBackedStateStoreProvider`, and the alternative that ships in the box is `org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider`. Because the setting is read when a query first starts, it must be set before the first run of a query and cannot simply be switched on an existing checkpoint (see "Go deeper").

```python
spark.conf.set("spark.sql.streaming.stateStore.providerClass",
  "org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider")
spark.conf.set("spark.sql.streaming.stateStore.rocksdb.changelogCheckpointing.enabled", "true")
```

[[fig:statestore_providers]]

**HDFS-backed provider.** Each store is a `java.util.concurrent.ConcurrentHashMap` of key rows to value rows on the executor heap, cached per version in a `loadedMaps` cache (the metrics `loadedMapCacheHitCount` and `loadedMapCacheMissCount` count its use). Reads and writes are plain map operations, so they are very fast and need no serialisation beyond the row format itself. At commit the store writes a **delta file** with the changes of the batch into the checkpoint (`<version>.delta`). The cost is memory: every key and value is a Java object, a 100-byte logical row can occupy several times that in the heap with `UnsafeRow` headers, map entries and references, and all of it is subject to garbage collection. State of a few hundred thousand small keys per executor is comfortable; tens of millions of keys on a shared heap turns into the long young and full GC pauses described in [Garbage collection and heap behaviour](#gc), and eventually `OutOfMemoryError`.

**RocksDB provider.** Each store is an embedded RocksDB instance (a log-structured merge-tree: a write buffer called the memtable, immutable sorted files called SST files, and a block cache) that lives in the executor's **local disk and off-heap memory**, not in the JVM heap. It is accessed through JNI, so the key and value rows are serialised to bytes on every operation. Benefits and costs side by side:

| Aspect | HDFS-backed | RocksDB |
|---|---|---|
| Where state lives | Executor JVM heap | Local disk plus off-heap block cache and memtables |
| Practical limit | Heap size, GC behaviour | Local disk, and cache size for hot keys |
| Per-key access | Hash map lookup | JNI call plus (de)serialisation; fast when cached |
| GC impact | Large (every row is a heap object) | Small (state is outside the heap) |
| Commit to checkpoint | Delta file of changed rows | Changelog file or incremental SST upload |
| Recovery | Snapshot plus deltas read into the heap | Snapshot or changelog replayed into local RocksDB |
| Good fit | Small state, lowest latency | Large state, many keys, long retention windows |

Because RocksDB state is not on the heap, **its memory is a separate budget**: the memtables and block cache come from native memory. It is therefore counted in the executor's overhead unless the memory manager is told about it. By default each store instance has its own cache. Two settings in the `spark.sql.streaming.stateStore.rocksdb.*` family are worth knowing: `boundedMemoryUsage` (share one bounded memory pool across all RocksDB instances on an executor) together with `maxMemoryUsageMB`, which turns "unbounded native memory growth" into a fixed budget, and `compactOnCommit` (force a compaction at each commit; slower, smaller files). Recent Spark versions account the RocksDB memory inside the unified memory manager (SPARK-53001, whose fix version JIRA lists as 4.2.0; on earlier releases it is a separate native budget), so the heap-versus-off-heap split described in [Memory management and the JVM](#memory) applies to it too. Real-Time Mode uses RocksDB as its provider by default (see [Real-time mode](#rtm)).

**Changelog checkpointing.** Without it, a RocksDB commit uploads the SST files that changed since the last upload (incremental checkpointing, with a full snapshot as the base). That costs time proportional to the files touched, and compaction can rewrite many of them. With `spark.sql.streaming.stateStore.rocksdb.changelogCheckpointing.enabled=true`, the commit writes only a **changelog**: a small file recording the puts and deletes of this batch, like the HDFS delta file. The expensive snapshot (a zip of the RocksDB files) is created in the background by the maintenance thread, on its own schedule, off the commit path. The result is a much shorter commit and therefore a shorter batch, and the first thing to enable on any RocksDB query. Running the same rate-source aggregation on Spark 4.3.0 with both providers shows the on-disk difference: the HDFS-backed run leaves `N.delta` files, the RocksDB run with changelog checkpointing leaves `N.changelog` files, in `state/0/<partition>/`.

> **Pitfall:** Enabling RocksDB on an existing checkpoint does not translate its state. A checkpoint written by one provider cannot be read by the other. Start the new provider with a new checkpoint (and replay from a chosen offset), or restart on the old provider.

> **Tip:** The reader decides nothing: `spark.read.format("statestore")` works on both providers and returns the same `key`, `value` and `partition_id` columns, so switching the provider does not change your debugging queries.

::: deeper
**RocksDB internals that show up in metrics.** `RocksDBStateStoreProvider` wraps a `RocksDB` class that handles `load(version)`, `put`, `get`, `commit`, and two steps that decide commit duration: flushing the memtable and uploading to the checkpoint file manager. The query progress contains per-store custom metrics named `rocksdb*`, for example `rocksdbReplayChangeLogLatencyMs` (time replaying changelogs during load), `rocksdbSaveZipFilesLatencyMs` (time uploading a snapshot), `rocksdbSstFileSize`, `rocksdbTotalBytesWritten`, `rocksdbTotalBytesWrittenByCompaction` and `rocksdbWriterStallLatencyMs`. A high write stall latency means RocksDB is throttling writes because compaction cannot keep up; a high compaction byte count relative to bytes written means write amplification, usually from many updates to the same keys.

**State store checkpoint ids.** A newer checkpoint format version (`spark.sql.streaming.stateStore.checkpointFormatVersion`, default `1` on 4.3.0) is a checkpoint-layout setting: it controls whether uploaded state files carry unique checkpoint ids (the exact switches are in the state store configuration docs). Treat the format version as a checkpoint-compatibility knob: do not change it on a live checkpoint.

**Key encoding.** With `spark.sql.streaming.stateStore.encodingFormat=unsaferow` the key and value are stored as `UnsafeRow` bytes. Operators like `transformWithState` and some aggregations use encoders that allow range scans or prefix scans in RocksDB (for timers and list state), which is possible only because RocksDB keeps keys sorted. This is one reason new stateful APIs are RocksDB-only: `transformWithState` requires the RocksDB provider.

**Sizing.** Estimate retained state as keys × (key bytes + value bytes + per-entry overhead), and compare it with the executor heap that is left after execution memory. The HDFS-backed store is fine while that figure is small and `memoryUsedBytes` stays modest. Move to RocksDB when it grows towards a large share of the heap, or when GC time per task starts to climb, rather than after the first executor loss.

> **Interview:** "Our stateful query has GC pauses and executors die with OOM. What do you change?" A strong answer: first confirm that state is the cause with `memoryUsedBytes`, `numRowsTotal` and GC time per task. If the state is legitimately large, switch to the RocksDB provider with changelog checkpointing so state leaves the heap and commits stay short, using a new checkpoint. If the state is large only because it never expires, fix the watermark or TTL first, because RocksDB hides unbounded growth for longer but does not stop it.
:::

::: check
?? Name two reasons a large HDFS-backed state store hurts a streaming job.
All state lives as objects on the executor heap, so it raises GC pause time and can cause OutOfMemoryError. Each batch also has to hold the full state map of each partition in memory.

?? What does changelog checkpointing change about a RocksDB commit?
The commit uploads only a small changelog of the batch's puts and deletes. The costly snapshot is uploaded by the background maintenance task, so commits and batches are faster.

?? Can you switch a running query from the HDFS-backed provider to RocksDB?
Not on the same checkpoint. The files are incompatible, so a new checkpoint and a replay from a chosen offset is needed.
:::

::: resources
- Docs: [State store configuration](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#state-store) · RocksDB settings and the changelog checkpointing description
- Book: [The Internals of Spark Structured Streaming: RocksDB state store](https://books.japila.pl/spark-structured-streaming-internals/rocksdb/) · `RocksDBStateStoreProvider` and `RocksDB` internals
- Blog: [Spark Internals stories: RocksDB in Structured Streaming](https://vinodkc.github.io/sparklearning/ss/rocksdb_structured_streaming_story.html) · a readable walk through the design
- Docs: [Structured Streaming state data source](https://spark.apache.org/docs/latest/streaming/structured-streaming-state-data-source.html) · read RocksDB or HDFS-backed state the same way
- Repo: [RocksDBStateStoreProvider.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/state/RocksDBStateStoreProvider.scala) · the provider source
:::

## Durability, recovery and watching state

State is only useful if it survives failures and can be understood while it runs. This group follows a version from the task's commit to the checkpoint, through background maintenance and back during recovery, and then shows how to read state and its metrics to see what the query is really doing.

### Commits, snapshots, maintenance and recovery

::: plain
Imagine keeping a diary by writing one page of changes each day, plus once in a while a full photocopy of the whole book. If the book is lost, you take the latest photocopy and replay the daily pages written after it. Without photocopies, you would replay years of pages. A clerk in the background makes the photocopies and throws away pages that are older than anyone will ever need. If the clerk falls behind, replaying gets slower every day.
:::

**What a commit writes.** The checkpoint is the durable record of every version of every store. For the HDFS-backed provider a commit writes `<version>.delta`, a file with the key-value changes of the batch (including deletions). For RocksDB with changelog checkpointing it writes `<version>.changelog`, with the same meaning. Without changelog checkpointing, RocksDB uploads the new or changed SST files together with a metadata file, which is heavier. Files are written through the checkpoint file manager (`spark.sql.streaming.checkpointFileManagerClass`), which relies on an atomic rename. On HDFS and most POSIX-like file systems that holds. On object stores without atomic rename it is a correctness question, not only a speed one, so use a store or file manager that provides it (see [Checkpointing, fault tolerance and exactly-once](#ft)).

**Snapshots.** A snapshot is the full content of a store at one version. The HDFS-backed provider folds deltas into a snapshot once at least `spark.sql.streaming.stateStore.minDeltasForSnapshot` (default `10`) deltas have accumulated since the last snapshot. RocksDB with changelog checkpointing uploads a snapshot in the background; without it, each commit is itself incremental over a snapshot base. Snapshots are written by the **maintenance** task, not by the task that processes rows, so the batch does not wait for them. That is the design point: commits stay small and constant-sized, and the expensive full copy is done off the critical path.

**Maintenance.** Each executor runs a pool of maintenance threads (`spark.sql.streaming.stateStore.numStateStoreMaintenanceThreads`, default the larger of 2 and a quarter of the executor's cores) that wake every `spark.sql.streaming.stateStore.maintenanceInterval` (default `60000ms`). For every store loaded on that executor, a thread does two jobs:

1. Upload a snapshot if enough changes have accumulated since the last one.
2. Delete files that are no longer needed. The retention window is `spark.sql.streaming.minBatchesToRetain` (default `100`): Spark keeps at least that many recent versions recoverable, plus the older snapshot those versions depend on. Cleanup per run can be capped with `spark.sql.streaming.stateStore.maxVersionsToDeletePerMaintenance` (default `-1`, no cap).

Maintenance is time-bounded too. `maintenanceProcessingTimeout` (30 s), `maintenanceShutdownTimeout` (5 minutes) and `maintenanceForceShutdownTimeout` (1 minute), all under `spark.sql.streaming.stateStore.`, bound how long a run may take and how long shutdown waits for it. These matter on big executors where a snapshot of a large store takes real time.

[[fig:statestore_timeline]]

**Recovery.** To load partition `p` at version `N`, the provider finds the newest snapshot at or before `N`, loads it, then replays every delta or changelog between the snapshot and `N`. Recovery time is therefore the snapshot size plus the number and size of the change files after it. It happens after executor loss, when locality is missed, after a restart (all stores), and for each store on its first use on a new executor. A healthy system has snapshots close to the head, so replay is a handful of small files. A system whose maintenance lags can have hundreds of deltas between snapshots, and every recovery crawls.

[[fig:statestore_maint]]

**Snapshot lag detection and forced upload.** Maintenance can fall behind: a store is large, the thread pool is busy, the checkpoint store is slow, or the executor is under heavy GC. The 4.3.0 jars include settings that make the lag visible and reactive. `spark.sql.streaming.stateStore.coordinatorReportSnapshotUploadLag` (default `true`) has stores report their latest snapshot version to the driver's coordinator, which can find stores whose snapshot is many versions behind. `snapshotLagReportInterval` (default 5 minutes) and `maxLaggingStoresToReport` (default `5`) control how often and how many lagging stores are logged, and `multiplierForMinVersionDiffToLog` (default `5`) scales how far behind a store must be before it is worth logging. `spark.sql.streaming.stateStore.forceSnapshotUploadOnLag` (default `true`) makes a lagging store upload a snapshot as part of its commit, which blocks that task briefly but bounds recovery cost. You see this in progress as `forceSnapshotCount` and in the per-partition `SnapshotLastUploaded.partition_N_default` metrics (`-1` means no snapshot has been uploaded yet).

**Row checksums and automatic snapshot repair.** Two settings address corruption of state files, a rare but real failure mode (a bad disk, a partial upload, a bug). `spark.sql.streaming.stateStore.rowChecksum.enabled` (default `false`) stores a checksum with every state row, and `rowChecksum.readVerificationRatio` (default `0`) sets the fraction of reads that are verified. A mismatch fails with an error that names the problem instead of silently producing wrong aggregates. Separately, `spark.sql.streaming.stateStore.autoSnapshotRepair.enabled` (default `true`) lets a store that fails to load a corrupt snapshot fall back to an earlier good snapshot and replay change files forward, up to `autoSnapshotRepair.maxChangeFileReplay` (default `500`) files, after `numFailuresBeforeActivating` (default `1`) failures. The `numSnapshotsAutoRepaired` metric counts how often that happened. Checksums for the checkpoint's own metadata files are governed separately by `spark.sql.streaming.checkpoint.fileChecksum.enabled` (default `true`).

| Mechanism | Setting (4.3.0 default) | What it protects |
|---|---|---|
| Delta or changelog per commit | always | Durable change set of each batch |
| Snapshot every N deltas | `minDeltasForSnapshot` (10) | Bounds recovery replay length |
| Background maintenance | `maintenanceInterval` (60 s), max(cores/4, 2) threads | Snapshots and cleanup off the batch path |
| Retention | `minBatchesToRetain` (100) | Versions kept recoverable |
| Lag detection and forced upload | `forceSnapshotUploadOnLag` (true) | Recovery time when maintenance falls behind |
| Row checksums | `rowChecksum.enabled` (false) | Detect corrupt state rows |
| Automatic snapshot repair | `autoSnapshotRepair.enabled` (true) | Recover from a corrupt snapshot |
| Checkpoint file checksums | `checkpoint.fileChecksum.enabled` (true) | Detect corrupt checkpoint files |

> **Pitfall:** Setting `minBatchesToRetain` high "for safety" keeps more versions and more files. On a query with thousands of partitions and tiny batches, the checkpoint directory becomes millions of small files, and listing it on every maintenance run gets slow on object stores. Keep the default unless there is a concrete reason.

> **Tip:** Watch `SnapshotLastUploaded` alongside batch duration. If new snapshots stop appearing for a partition while batches continue, the maintenance threads are stuck or too few. Fix that before the next restart, because a restart is when the cost is paid.

::: deeper
**Where this lives in the source.** `HDFSBackedStateStoreProvider` creates a store per task; its `commit()` writes the delta through `CheckpointFileManager`, and its maintenance path writes snapshots and cleans old files. `RocksDBStateStoreProvider` delegates to `RocksDB`, whose commit flushes and then uploads either a changelog or files through `RocksDBFileManager`. `StateStoreCoordinator` handles lag reports, and `AutoSnapshotLoader` (present in the 4.3.0 jars) implements the fall-back-and-replay path.

**The cost of recovery is the real SLA.** Failover time of a stateful query is dominated by loading state, not by the scheduler. It is roughly the time to read the snapshot, plus the time to replay change files, plus (RocksDB) the time to rebuild the local files. Large snapshots, slow checkpoint storage and executor churn each multiply it. Practical levers: keep maintenance healthy, use RocksDB with changelog checkpointing for large state, avoid needless executor churn (dynamic allocation removing executors that hold hot stores), and put the checkpoint on storage close to the executors.

**A trade-off worth stating.** More frequent snapshots mean faster recovery and more background I/O; fewer mean cheaper steady state and slower failover. The defaults (a snapshot after 10 versions, a maintenance wake-up every minute) assume ordinary batch intervals. A query with 100 ms batches produces about 600 versions a minute, far more than a once-a-minute pass could snapshot at every tenth version, which is why lag detection and forced upload exist.

**Atomicity.** The commit protocol relies on atomic file creation and on the driver's batch-level commit log. A task that the driver considers lost may still be writing the same version; the file for a version is either never referenced or identical on deterministic replay. This is why a checkpoint on a store without atomic rename is a correctness risk.

> **Interview:** "A stateful query takes 25 minutes to come back after a restart. Why, and how do you fix it?" A strong answer: recovery loads, for every state partition, the latest snapshot plus all change files after it. Long recovery means big snapshots, long change-file chains because maintenance lagged (check `SnapshotLastUploaded` and `forceSnapshotCount`), or slow checkpoint storage. Fixes: keep maintenance healthy and snapshots close, move large state to RocksDB with changelog checkpointing, shrink state with watermarks, add executors so loads run in parallel, and keep `minBatchesToRetain` reasonable.
:::

::: check
?? What does a commit write for the HDFS-backed provider, and how does a snapshot come about?
A delta file with the batch's changes. Background maintenance writes a snapshot after `minDeltasForSnapshot` (10) deltas and deletes versions outside `minBatchesToRetain`.

?? Why is state recovery slow when snapshot upload lags?
Recovery loads the newest snapshot and replays every change file after it. If the snapshot is old, the chain of files to replay is long for every partition.

?? What do row checksums and automatic snapshot repair each do?
Row checksums detect corrupted state rows when they are read (default off). Automatic snapshot repair lets a store that cannot load a corrupt snapshot fall back to an earlier snapshot and replay change files forward (default on).
:::

::: resources
- Docs: [State store configuration](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#state-store) · the documented provider and RocksDB settings
- Book: [The Internals of Spark Structured Streaming: RocksDB state store](https://books.japila.pl/spark-structured-streaming-internals/rocksdb/) · commit, changelog and snapshot flow
- Book: [The Internals of Spark Structured Streaming: stateful stream processing](https://books.japila.pl/spark-structured-streaming-internals/stateful-stream-processing/) · `StateStore`, `StateStoreProvider` and maintenance
- Blog: [Spark Internals stories: RocksDB in Structured Streaming](https://vinodkc.github.io/sparklearning/ss/rocksdb_structured_streaming_story.html) · a worked story of a RocksDB query
- Repo: [Spark state package](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/state) · `HDFSBackedStateStoreProvider`, `RocksDB`, `AutoSnapshotLoader`
:::

### Reading state and its metrics

::: plain
A hotel manager who wants to know why the ledgers are getting heavy does not guess: they open a ledger and count entries, and they look at the nightly summary sheet the clerks fill in. Spark gives you both. The state data source opens a ledger as a normal table. The progress report is the summary sheet, one line per operator per batch.
:::

**The state data source.** `spark.read.format("statestore")` reads the state of a query straight from its checkpoint as a DataFrame with `key`, `value` and `partition_id` columns (keys and values are structs matching the operator's schemas). `spark.read.format("state-metadata")` lists the stateful operators of the checkpoint: operator id, name, store name, partition count, and the minimum and maximum batch ids available. The documented reader options include `operatorId` (default `0`), `batchId` (default the latest committed), `storeName` for operators with several stores and `joinSide` for stream-stream joins; the docs page linked below lists the rest. It reads files, not the live in-memory map, so it sees committed versions only and also works on a copy of the checkpoint. On Spark 4.3.0, against the checkpoint of a four-partition `groupBy(k).count()` over the `rate` source with ten keys, both providers returned the same shape:

```python
state = spark.read.format("statestore").option("operatorId", 0).load(chk)
state.printSchema()   # key: struct<k:long>, value: struct<count:long>, partition_id: int
state.groupBy("partition_id").count().show()   # partition 0: 4 keys, 1: 4, 3: 2, 2: none
spark.read.format("state-metadata").load(chk).show()
# 0 | stateStoreSave | default | numPartitions=4 | minBatchId=0 | maxBatchId=6
```

That small experiment already shows what the reader is for. Ten keys landed in only three of four partitions, so one task had nothing to do; with real keys this is how **state skew** shows up (one `partition_id` with far more rows than the rest). Use it for four recurring questions: why is state big (count by key prefix or by `partition_id`), is the watermark evicting (the oldest window still present), why did a key never emit (is it in state at all, and with what value), and does the stored schema match what the code expects.

> **Pitfall:** The reader decodes keys and values with the operator's stored schema. It is also a batch job over potentially large files: filter early, and do not point it at the live checkpoint of a busy cluster without thinking about the I/O.

**Query progress metrics.** Every micro-batch writes a progress event, and the state part sits under `stateOperators`, one entry per stateful operator:

```python
for op in query.lastProgress["stateOperators"]:
    print(op["operatorName"], op["numRowsTotal"], op["numRowsUpdated"],
          op["memoryUsedBytes"], op["commitTimeMs"], op["customMetrics"])
```

| Metric | Meaning | What to look for |
|---|---|---|
| `numRowsTotal` | Rows in state across partitions | Steady growth without a plateau means nothing evicts |
| `numRowsUpdated` | Rows written this batch | The churn every commit pays for |
| `numRowsRemoved` | Rows evicted or deleted | Should balance growth once a watermark is in effect |
| `numRowsDroppedByWatermark` | Late input rows dropped | Non-zero means data older than the allowed lateness |
| `memoryUsedBytes` | Memory used by state (provider's estimate) | Heap pressure for HDFS-backed, cache use for RocksDB |
| `commitTimeMs`, `allUpdatesTimeMs`, `allRemovalsTimeMs` | Time in commit, updates, removals | Slow commits lengthen every batch |
| `numShufflePartitions`, `numStateStoreInstances` | Partition and store count | The fixed layout, not the current setting |
| `customMetrics` | Provider metrics: `loadedMapCacheHitCount`, `SnapshotLastUploaded.*`, `forceSnapshotCount`, `numSnapshotsAutoRepaired`, `stateOnCurrentVersionSizeBytes`, `rocksdb*` | Cache misses, lag, repair, RocksDB internals |

Reading them together gives patterns. Rising `numRowsTotal`, rising `memoryUsedBytes` and rising batch time with a flat input rate is unbounded state. High `commitTimeMs` with RocksDB and no changelog checkpointing points to heavy uploads. A high `loadedMapCacheMissCount` on the HDFS-backed provider means stores are being rebuilt from the checkpoint, usually after executor churn. High `rocksdbWriterStallLatencyMs` means compaction cannot keep up. `numRowsDroppedByWatermark` above zero means data arrives later than the watermark allows, a data-correctness signal rather than a performance one.

> **Tip:** The same numbers reach the Spark UI Structured Streaming tab and `StreamingQueryListener` events, which is where to send them to your metrics system, as covered in [Metrics, monitoring and alerting](#metrics).

::: deeper
**Reading change history.** The state reader can also start from a given snapshot version or read the change feed of a store, so you can see which keys changed between versions; these are documented options of the state data source, and they work from the same files recovery uses. For forensic questions ("when did this key last change") this is faster than replaying the source.

**Metrics that mislead.** `numRowsTotal` for a stream-stream join counts stored rows of both sides, so it is not a key count. `memoryUsedBytes` is the provider's estimate; for RocksDB the on-disk footprint is separate (`rocksdbSstFileSize`). Compare `stateOnCurrentVersionSizeBytes` over time for a trend in bytes.

**Skew is a state problem too.** One hot key (a null, a default tenant, a bot account) makes one store far larger than the rest, so that task is slower in every batch and its recovery is the slowest. Salting does not carry over from batch joins, because the per-key answer needs all rows in one place. Filter or isolate the hot key upstream, pre-aggregate, or change the key.

> **Interview:** "How would you debug a streaming aggregation whose state keeps growing?" A strong answer: look at `numRowsTotal` and `numRowsRemoved` to see whether anything is evicted, then use the state data source to see which keys and time buckets dominate and whether old windows remain. Check that a watermark is set on the event-time column and that it advances (a stalled input can hold the global watermark back). Fix the eviction rule, not the hardware.
:::

::: check
?? How do you see which keys dominate a query's state without touching the running query?
Read the checkpoint with `spark.read.format("statestore")` (optionally `operatorId`), group by key or `partition_id`, and look at the counts.

?? What does `numRowsDroppedByWatermark` tell you?
How many late input rows were dropped this batch because they were older than the watermark, a sign that data arrives later than the allowed lateness.

?? A RocksDB query shows slow commits. What do you check first?
Whether `rocksdb.changelogCheckpointing.enabled` is on, so that commits write changelogs and snapshots move to the background.
:::

::: resources
- Docs: [State data source](https://spark.apache.org/docs/latest/streaming/structured-streaming-state-data-source.html) · the options and output schemas of `statestore` and `state-metadata`
- Docs: [State store configuration](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#state-store) · the settings behind the metrics
- Book: [The Internals of Spark Structured Streaming: stateful stream processing](https://books.japila.pl/spark-structured-streaming-internals/stateful-stream-processing/) · what each operator reports
- Blog: [Spark Internals stories: RocksDB in Structured Streaming](https://vinodkc.github.io/sparklearning/ss/rocksdb_structured_streaming_story.html) · reading RocksDB metrics in practice
- Docs: [Monitoring streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · `lastProgress` and `StreamingQueryListener`
:::

## Keeping state bounded and the progress log fast

The last topic is the discipline that prevents most state incidents: make every piece of state expire. It also covers the settings that trade durability against latency in the progress log, which is the one other place a streaming batch spends time besides state commits.

### Bounding state and asynchronous progress tracking

::: plain
A filing cabinet that only ever receives folders will eventually fill the room. A sensible office writes a destruction date on every folder when it arrives, and a clerk shreds folders past that date as they pass. State needs the same rule: every key must carry some reason it can be forgotten. Separately, there is the office diary where each day's completion is recorded. Recording it in the background is quicker, but if the building burns down mid-day, the diary may not show exactly which day was last completed.
:::

**State only shrinks if something removes it.** The engine never guesses that a key is dead. Each stateful operator has its own eviction rule, and a query with no rule grows without bound:

| Operator | What bounds its state | Without it |
|---|---|---|
| Windowed aggregation in append or update mode | Watermark: a window's state is dropped once the watermark passes the window end | State per window forever |
| Aggregation with no window, `groupBy(user_id).count()` | Nothing: one row per key forever | Grows with the number of distinct keys |
| `dropDuplicates` on an id | Watermark on an event-time column that is part of the key, or `dropDuplicatesWithinWatermark` | Every id ever seen is kept |
| Stream-stream join | Watermarks on both inputs plus a time-range condition in the join | Every row of both sides is kept |
| `transformWithState` | Explicit `clear()`, timers and TTL on state variables | Whatever the code does not remove |
| `flatMapGroupsWithState` (older API) | Timeouts and `remove()` | Whatever the code does not remove |

**How watermark eviction works.** The watermark is `max(event time seen) − delay`, computed per micro-batch from the previous batch's data and applied in the next. An operator that evicts by watermark removes, at the end of the batch, every state entry whose key time lies at or below the watermark, and the `numRowsRemoved` metric counts them. Two consequences matter. First, eviction is **batch-end work**: a large backlog of expired keys is removed in one burst, which lengthens that batch's commit. Second, the global watermark is the minimum across input streams by default, so one idle or lagging input holds eviction back for the whole query.

**Incremental cleanup.** `spark.sql.streaming.statefulOperator.incrementalCleanupFactor` (default `0`; an internal setting added in Spark 4.3.0) addresses the burst. Its documentation in the source says: for a stateful operator that evicts by watermark, the number of eviction-eligible records to remove per input record processed, spreading the cost across the batch instead of paying it all at the end. When `0`, incremental cleanup is disabled and all eviction happens at batch end. When `k`, up to `k` eligible records are removed per input record, and leftovers are removed at batch end. It applies to modes that evict (append and update), has no effect in complete mode, and is read by the streaming aggregation and streaming `dropDuplicates` operators; `dropDuplicatesWithinWatermark` always evicts at batch end. The knob smooths batch time for queries whose state expires in large waves.

**TTL for `transformWithState`.** Arbitrary-state code is the easiest place to leak state, because nothing evicts for you. State variables (value, list and map state) can be created with a time-to-live, after which the entry is dropped by the engine. The TTL is set per variable as a duration, counted from the last write of that entry, and expired entries are removed by the engine rather than by your code, so they do not accumulate. Use TTL as the safety net, and explicit `clear()` or timers when the business rule is "end of session". Details of the API are in [Stateful processing](#stateful).

**Sizing and a plan.** Before shipping a stateful query, write down: the key (what is the cardinality?), the retention (how long can a key still matter?), and the eviction mechanism (which setting enforces that retention?). The steady-state size is roughly (new keys per unit time) × (retention) × (bytes per key). Check the answer with `numRowsTotal` during a soak test and with the state reader afterwards: the oldest entry in state should be about one retention period old, no more.

> **Pitfall:** A non-windowed `groupBy("user_id").count()` in update mode keeps one row per user forever. With hundreds of millions of users the state is the outage. Add a window and watermark, or aggregate such lifetime totals in batch or into a table (see the lakehouse notes in the [Data Engineering course](index.html#lakehouse)).

**Asynchronous progress tracking.** Besides state commits, every micro-batch writes to the **progress log**: the offset log (what range this batch will process) before the batch and the commit log (this batch is complete) after. Each is a small file write to the checkpoint, and on a slow store they dominate the latency of tiny batches. Setting the sink option `asyncProgressTrackingEnabled` to `true` writes these logs in the background, so the next batch need not wait for the previous batch's log writes, and `asyncProgressTrackingCheckpointIntervalMs` (default 1000 ms) controls how often the logs are written. The documentation attaches strong limits: it is supported for queries that are stateless and write to the Kafka sink, and it **gives up end-to-end exactly-once**, because if a failure happens before the background write finishes, the restarted query may use different offset ranges for a batch than the one that already wrote its output, so records may be duplicated. Treat it as a latency option for at-least-once pipelines, not a state feature. State commits themselves remain synchronous in open-source Spark: asynchronous state checkpointing, where the state upload overlaps the next batch, is offered by some vendor platforms rather than the open-source release.

::: deeper
**The global watermark and multiple stateful operators.** With a single watermark per query (the default policy takes the minimum of all input watermarks), eviction in every operator follows the slowest input. Chaining stateful operators (an aggregation then a join) is possible with `spark.sql.streaming.statefulOperator.allowMultiple`, but each operator evaluates eviction against its own watermark and the later operators' correctness depends on earlier ones propagating event-time columns correctly. The `spark.sql.streaming.statefulOperator.checkCorrectness.enabled` check validates this at planning time (the source marks it as removed in 5.0.0).

**Stuck watermarks.** If an input stops producing data, its watermark stops, the global minimum stops, and no state is evicted while memory grows. Symptoms: `numRowsRemoved` is zero for a long period, and `numRowsTotal` climbs. The fix is upstream (idle partitions, a dead source, a test generator with old timestamps), not in the state store. A watermark taken from a bad clock (event times in the far future) does the opposite and drops all subsequent real data as late, visible as large `numRowsDroppedByWatermark`.

**Why bound by event time and not by size.** An LRU-style cap would silently change query results, because evicting a key that is still live gives wrong answers (a duplicate passes, an aggregate resets). Spark chooses correctness: it evicts only when the watermark proves that no more input can affect the key. The price is that the user must state the lateness bound, and that state lives at least that long.

> **Interview:** "A dedup job on a Kafka topic uses `dropDuplicates(\"event_id\")` and slowly runs out of memory. What is wrong and how do you fix it?" A strong answer: with no watermark on an event-time column that is part of the dedup key, Spark must remember every id forever. Add a watermark and include the event-time column in the dropDuplicates key list, or use `dropDuplicatesWithinWatermark` when duplicates can differ slightly in timestamp. Choose the delay as the maximum duplicate delay you must catch. Move to RocksDB with changelog checkpointing if the retained window is still large, and enable incremental cleanup if batch time spikes when keys expire in waves.
:::

::: check
?? Which setting spreads watermark eviction across a batch, and what is its default?
`spark.sql.streaming.statefulOperator.incrementalCleanupFactor`, default `0` (disabled, all eviction at batch end). With `k`, up to `k` eligible records are removed per input record.

?? Why does one idle input stream cause state growth in a join?
The global watermark is the minimum across inputs. An idle input does not advance, so the watermark stalls and nothing is evicted.

?? What does asynchronous progress tracking give up?
End-to-end exactly-once: offsets and commits are written in the background, so after a failure a batch may be replayed with different offset ranges. It is documented only for stateless queries with the Kafka sink.
:::

::: resources
- Docs: [Handling late data and watermarking](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · the watermark rule per operator
- Docs: [State store configuration](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#state-store) · maintenance and state settings
- Docs: [Asynchronous progress tracking](https://spark.apache.org/docs/latest/streaming/performance-tips.html#asynchronous-progress-tracking) · the option and its limits
- Book: [The Internals of Spark Structured Streaming: stateful stream processing](https://books.japila.pl/spark-structured-streaming-internals/stateful-stream-processing/) · how each operator evicts
- Blog: [Spark Internals stories: RocksDB in Structured Streaming](https://vinodkc.github.io/sparklearning/ss/rocksdb_structured_streaming_story.html) · what large state looks like in practice
:::

## Wrap-up

### Cheat sheet

| Topic | Key point |
|---|---|
| State store | One versioned key-value map per operator per shuffle partition; loaded at batch start, committed at batch end |
| Partition count | Fixed in the checkpoint at first run; later `spark.sql.shuffle.partitions` changes are ignored |
| Default provider (4.3.0) | `HDFSBackedStateStoreProvider`: heap hash map plus delta and snapshot files |
| Large state | `RocksDBStateStoreProvider`: local disk and off-heap memory, set before the first run |
| Switching providers | Needs a new checkpoint; the files are incompatible |
| Changelog checkpointing | `rocksdb.changelogCheckpointing.enabled=true`: commit writes a small changelog, snapshots in the background |
| Delta to snapshot | `minDeltasForSnapshot` = 10 (HDFS-backed) |
| Maintenance | Every `maintenanceInterval` (60 s), max(cores/4, 2) threads; snapshots and deletes old versions |
| Retention | `minBatchesToRetain` = 100 versions |
| Recovery | Newest snapshot at or before the version, plus change files after it |
| Snapshot lag | `forceSnapshotUploadOnLag` (true) forces an upload; see `forceSnapshotCount` |
| Corruption | `rowChecksum.enabled` (false), `autoSnapshotRepair.enabled` (true) |
| Reading state | `spark.read.format("statestore")` and `"state-metadata"` |
| Metrics | `stateOperators`: `numRowsTotal`, `numRowsRemoved`, `memoryUsedBytes`, `commitTimeMs`, `customMetrics` |
| Bounding state | Watermarks, `dropDuplicatesWithinWatermark`, TTL, timers and explicit removal |
| Incremental cleanup | `incrementalCleanupFactor` (0): spread eviction over the batch |
| Async progress tracking | Faster offset and commit logs; stateless Kafka-sink queries only; at-least-once |

### Practice

::: try
**1. Compare the providers.** Run the same `rate`-source `groupBy(k).count()` with a checkpoint on each provider (with changelog checkpointing for RocksDB) and list the files under `state/0/<partition>/`. Then read the state of each with the state data source.
:::
?? A solution to 1
HDFS-backed state shows `<version>.delta` files (and `.snapshot` files once ten deltas accumulate); RocksDB with changelog checkpointing shows `<version>.changelog` files. Both read back identically:

```python
st = spark.read.format("statestore").load(chk)      # key, value, partition_id
st.groupBy("partition_id").count().show()           # same rows per partition on both providers
```

::: try
**2. Explain a restart.** After you raise `spark.sql.shuffle.partitions` from 200 to 400 and restart a stateful query on its old checkpoint, what changes?
:::
?? Answer to 2
Nothing. The 200 recorded in the checkpoint is used, because state is partitioned by it. Only a new checkpoint (or an offline rewrite of state) uses 400.

::: try
**3. Interview task: state keeps growing.** A sessionisation query on a 5 billion events per day topic has `numRowsTotal` rising 20 % a day and batches slowing. List your investigation steps and fixes in order.
:::
?? Answer to 3
Check `numRowsRemoved` and `numRowsDroppedByWatermark` in `stateOperators`. Read state with the state data source and look at the oldest entries and the heaviest keys. Verify a watermark exists on the event-time column and advances (look for an idle input). Add the missing watermark or TTL, or timers that clear sessions. If the retained window is legitimately large, move to RocksDB with changelog checkpointing under a new checkpoint, then tune `numRowsTotal` with a soak test.

::: try
**4. Production task: slow failover.** A query with large RocksDB state needs 20 minutes to recover. What do you inspect and change?
:::
?? Answer to 4
Inspect `SnapshotLastUploaded.*` and `forceSnapshotCount` (lagging snapshots), the checkpoint storage latency, and whether changelog checkpointing is on. Keep `forceSnapshotUploadOnLag` enabled, give maintenance enough threads and time, shrink state with watermarks and TTL, and avoid executor churn that forces stores to reload.

::: try
**5. Choose a provider.** Pick HDFS-backed or RocksDB for (a) a 50,000-key deduplication with a one-hour window and (b) 300 million sessions held for a day.
:::
?? Answer to 5
(a) HDFS-backed: the state is small, and heap lookups are fastest. (b) RocksDB with changelog checkpointing: the state is far larger than a comfortable heap share and would cause GC pressure and OOM.

### What comes next

State is only as good as the checkpoint that makes it durable. The next section, [Checkpointing, fault tolerance and exactly-once](#ft), covers the offset and commit logs, replay after failure, idempotent and transactional sinks, and what exactly-once means end to end.
