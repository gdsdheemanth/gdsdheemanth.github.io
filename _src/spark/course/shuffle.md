This section is for engineers who already write DataFrame jobs and can read a physical plan, and who now need to understand the single most expensive thing Spark does. It assumes [Execution model and scheduling](#sched) (stages are cut at shuffle boundaries), [Tungsten, code generation and columnar execution](#tungsten) (binary `UnsafeRow`s and managed memory) and [Adaptive Query Execution (AQE)](#aqe) (which re-plans using shuffle statistics). Shuffle is where most slow stages and most job failures come from, so senior interviews probe it down to the files on disk.

**What you will be able to do afterwards**

- Describe a shuffle end to end: which operator triggers it, which writer runs, what files land on local disk, how reducers find and fetch their blocks, and what happens when an executor disappears.
- Read the shuffle metrics in the Spark UI (Shuffle Write, Spill (Memory), Spill (Disk), Fetch Wait Time, Remote Bytes Read To Disk) and turn them into a diagnosis.
- Choose between the external shuffle service, shuffle tracking, decommissioning, push-based shuffle and a remote shuffle service (Celeborn, Uniffle) for a YARN or Kubernetes platform.
- Size `spark.sql.shuffle.partitions` from data volume, and know which `spark.shuffle.*` and `spark.reducer.*` settings are worth touching and which are not.

**The mental model.** A shuffle is a distributed **group by partition id**. Every map task (a task of the stage before the boundary) computes, for each output row, the number of the reduce partition it belongs to, and writes its rows to local disk grouped by that number. The driver records where each map output lives and how big each piece is. Every reduce task (a task of the stage after the boundary) then pulls its own piece from every map output and continues. Everything else in this section (writers, spills, trackers, fetch limits, shuffle services, checksums, partition counts) is a refinement of that one idea: write locally, record centrally, pull remotely.

[[fig:shuffle]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Writing shuffle output

The map side decides what a shuffle costs. It serializes every row, sorts or buckets it by target partition, possibly spills to disk, compresses it and writes it to local disk. The two topics below follow one map task from the moment the scheduler starts it to the moment it reports its output to the driver: first what is produced (the files and why they look the way they do), then how it is produced (the three writer implementations, spilling and map-side combine).

### What a shuffle is and what it leaves on disk

::: plain
A shuffle is like sorting the post in a big sorting office. Every collector (map task) empties their bag into one tray per destination town, and writes a label on the tray rack saying where each town's pile starts. Later, every delivery van (reduce task) visits every collector's rack and picks up only its own town's pile. Nobody delivers directly; everything goes through the trays, which is why it is slow, and why losing one collector's rack means that collector must sort their bag again.
:::

**Why it exists.** Narrow operations (`filter`, `select`, `withColumn`) work on each partition independently. Wide operations need all rows with the same key in the same place: `groupBy`, `join` (unless broadcast), `distinct`, window functions with `partitionBy`, `repartition`, `orderBy` (range partitioning) and set operations. Spark cannot know which partition holds a given key, so it must redistribute everything. In a DataFrame plan this appears as an `Exchange` operator; in the RDD world it is a `ShuffleDependency`. The [scheduler](#sched) cuts the job into stages exactly at these points: the stage before the exchange is a `ShuffleMapStage` made of `ShuffleMapTask`s, and the stage after reads the output.

A shuffle pays four costs at once: CPU to serialize and compress, local disk writes, network transfer, and disk reads plus deserialization on the other side. That is why "remove or shrink the shuffle" is usually the first tuning move.

**The life of one shuffle, step by step:**

1. The planner inserts `Exchange hashpartitioning(key, N)` (or `rangepartitioning`, `RoundRobinPartitioning`, `SinglePartition`) because the next operator requires a distribution the child does not provide.
2. At job submission the `DAGScheduler` registers the shuffle with the `ShuffleManager` (`registerShuffle`), which chooses a writer, and with the driver's `MapOutputTrackerMaster`, which allocates slots for M map outputs.
3. Each map task computes its rows, assigns each row a partition id (`Murmur3Hash(key) pmod N` for hash partitioning) and hands them to its shuffle writer.
4. The writer produces **one data file and one index file** per map task (plus a checksum file), then reports a `MapStatus` (location plus the size of each of the N blocks) to the driver.
5. When all map tasks have finished, the reduce stage starts. Reduce task `r` asks the tracker where the M outputs are, fetches block `r` from each of them, and merges the streams.

**History: why sort-based shuffle won.** The original **hash shuffle** gave each map task one open file per reduce partition: M × R files. With 2,000 map tasks and 2,000 reducers that is 4 million files, each with its own write buffer, which exhausted file handles, inodes and memory and turned the disk into a random-IO machine. Spark 0.8.1 added "consolidated files" (one file set per core rather than per task), which helped but did not fix the scaling. **Sort-based shuffle** became the default in 1.2: each map task sorts its records by partition id and writes them contiguously into a single file, with a small index of offsets. Hash shuffle was removed entirely in 2.0. Today `spark.shuffle.manager` defaults to `sort` and `SortShuffleManager` is the built-in implementation for regular shuffles (Spark 4.3 adds a separate pipelined manager for real-time streaming through `spark.shuffle.manager.incremental`).

| Design | Files per shuffle | Main problem |
|---|---|---|
| Hash shuffle (until 1.1 default, removed 2.0) | M × R | Too many files and buffers; random IO |
| Consolidated hash (0.8.1 option) | cores × R | Still R open files per core |
| Sort-based (default since 1.2) | 2 × M (+ M checksum files since 3.2) | Sort cost, mitigated by sorting only partition ids |

**Seeing the files.** Point `spark.local.dir` at a folder, run an aggregation, and look:

```python
spark = (SparkSession.builder.master("local[4]")
         .config("spark.local.dir", "/tmp/sparkcheck/shuffle/local")
         .config("spark.sql.shuffle.partitions", "8").getOrCreate())
df = spark.range(1_000_000).withColumn("k", F.col("id") % 100)
df.groupBy("k").agg(F.sum("id")).collect()
# shuffle_0_0_0.data  shuffle_0_0_0.index  shuffle_0_0_0.checksum.ADLER32
# ... the same three files for map tasks 1, 2 and 3
```

Four map tasks (one per `Range` split) produced four triples. The name is `shuffle_<shuffleId>_<mapId>_0`: the trailing `0` is a placeholder reduce id, because one file holds all reduce partitions. The index file of map task 3 was 72 bytes: nine big-endian longs, `(0, 189, 404, 555, 733, 921, 1042, 1229, 1390)`. With 8 reduce partitions the index holds N + 1 offsets, and block `r` is the byte range `[offset[r], offset[r+1])` of the data file. Block 0 is 189 bytes, block 1 is 215 bytes, and so on. Reading a block costs one index lookup and one seek.

[[fig:shuffle_write]]

**Where the files live.** Under each directory in `spark.local.dir` (default `/tmp`) the `DiskBlockManager` creates a `blockmgr-<uuid>` folder with `spark.diskStore.subDirectories` (64) hashed subfolders, so no single directory gets millions of entries. On YARN the NodeManager's `LOCAL_DIRS` override `spark.local.dir`; on Kubernetes, volumes whose names start with `spark-local-dir-` are used (an `emptyDir` by default, or a PVC). List several physical disks to spread the IO.

> **Pitfall:** Shuffle files are not deleted when a stage finishes. They stay until the driver garbage-collects the `ShuffleDependency` that produced them (the `ContextCleaner` then tells executors to delete them). A long-running driver that holds DataFrame references, or a notebook session running all day, can fill local disks with `No space left on device`. `spark.cleaner.periodicGC.interval` (30min) forces a driver GC so cleanup happens; Spark 4.1 also offers `spark.sql.classic.shuffleDependency.fileCleanup.enabled` and `spark.sql.connect.shuffleDependency.fileCleanup.enabled` (both false by default) to delete a query's shuffle files at the end of the execution.

> **Tip:** Shuffle files are also a free cache. If a later job reuses the same shuffle (same DataFrame, same plan), Spark skips the map stage: the UI shows it as "skipped". That is why the second `count()` on an aggregated DataFrame can be much faster without any `cache()`.

::: deeper
**The plug points.** `ShuffleManager` (trait in `org.apache.spark.shuffle`) has three important methods: `registerShuffle` (returns a `ShuffleHandle` that encodes the writer choice), `getWriter` (per map task) and `getReader` (per reduce task, for a range of partitions and optionally a range of map ids, which is how AQE reads skew-split partitions). Under it, Spark 3.0 added the `ShuffleDataIO` API (SPARK-25299) so storage can be swapped without replacing the whole manager: `spark.shuffle.sort.io.plugin.class` defaults to `org.apache.spark.shuffle.sort.io.LocalDiskShuffleDataIO`, and Kubernetes ships `KubernetesLocalDiskShuffleDataIO` for recovering shuffle data from reused PVCs. Remote shuffle services instead replace `spark.shuffle.manager` entirely.

**Map ids are task attempt ids.** Since Spark 3.0 the `mapId` in the file name is the unique task attempt id, not the partition index. Two attempts of the same map partition (a speculative copy, or a retry after fetch failure) therefore write different files, and the `MapStatus` that the driver accepts decides which one reducers read. Before that, attempts overwrote the same file name, and commit had to check for an existing complete output.

**Atomic commit.** The writer writes the data to a temporary file, then `IndexShuffleBlockResolver.writeMetadataFileAndCommit` writes the index (and checksums) to temporary files and renames them into place. A crash mid-write leaves only temp files that are never referenced, so a reducer never sees half an index.

**DataFrame specifics.** `ShuffleExchangeExec` computes the partition id itself and ships `(partitionId, UnsafeRow)` pairs with a pass-through partitioner, using `UnsafeRowSerializer`. Because the rows are already binary, the serializer simply copies bytes. Rows from `repartition(n)` (round robin) are locally sorted first (`spark.sql.execution.sortBeforeRepartition`, true) so a retried map task sends each row to the same reducer as before; otherwise a retry could duplicate or drop rows.

> **Interview:** "Walk me through what physically happens in a shuffle." A strong answer: "The planner inserts an Exchange, so the DAG scheduler cuts a stage boundary and registers a shuffle with the SortShuffleManager and the MapOutputTracker. Each map task computes a partition id per row, and its writer sorts or buckets records by partition id, spilling if memory runs out, and finally writes one data file grouped by reduce partition plus an index of N+1 offsets and a checksum file to local disk. It reports a MapStatus with block sizes to the driver. Reduce tasks ask the tracker for locations, fetch their block from every map output, locally or over Netty, with limits on bytes in flight, then aggregate or sort. If a fetch fails after retries, the scheduler reruns the lost map tasks and then the reduce stage. The costs are serialization, disk, network and M times R block overhead, so I first try to avoid or shrink the shuffle."
:::

::: check
?? How many files does a map task write in sort-based shuffle, and what are they?
Two essential ones, plus a checksum: one data file with records grouped by reduce partition, one index file with N + 1 offsets (where each partition's segment starts and ends), and since 3.2 a checksum file per map output.

?? Why did sort-based shuffle replace hash shuffle?
Hash shuffle wrote one file per map task per reducer (M × R files), exhausting file handles, buffers and inodes and causing random IO. Sort-based shuffle writes one data file and one index per map task by sorting records by partition id.

?? A stage shows as "skipped" in the UI. What does that mean for the shuffle?
Its map output already exists from an earlier job (the shuffle files are still registered), so Spark reuses them instead of recomputing the map stage.
:::

::: resources
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · every `spark.shuffle.*` setting with its default
- Docs: [The Internals of Apache Spark: shuffle](https://books.japila.pl/apache-spark-internals/shuffle/) · Jacek Laskowski's class-by-class tour
- Article: [SparkInternals ch. 4: Shuffle details](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/4-shuffleDetails.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Article: [Spark Internals stories: The journey of a shuffle record](https://vinodkc.github.io/sparklearning/shuffle/journey_of_a_shuffle_record.html) · Vinod KC, one record from map to reduce
- Repo: [ShuffleManager.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/shuffle/ShuffleManager.scala) · the plug-in interface
- Spec: [SPARK-25299: Use remote storage for persisting shuffle data](https://issues.apache.org/jira/browse/SPARK-25299) · the ShuffleDataIO API design
:::

### Shuffle writers, spills and map-side combine

::: plain
There are three ways to fill the trays in the sorting office. If there are only a few towns, a clerk keeps one bag open per town and drops each letter straight in (the bypass writer). If there are many towns, the clerk writes each letter's town number on a slip, sorts just the slips, and copies letters out in slip order (the serialized, or "unsafe", writer). If letters to the same address can be bundled before sending (several parcels for one house become one box), the clerk first bundles, then sorts (the general sort writer, with map-side combine). When the desk is full, the clerk boxes up a sorted pile and puts it on the floor (a spill), and merges all the piles at the end.
:::

`SortShuffleManager.registerShuffle` chooses the writer once per shuffle, using three facts about the `ShuffleDependency`: does it need **map-side combine** (an aggregator that merges values before writing), how many reduce partitions are there, and can the serializer **relocate** serialized records (move their bytes around without deserializing; true for Kryo and Spark SQL's `UnsafeRowSerializer`, false for Java serialization).

| Writer (handle) | Chosen when | How it works | Memory behaviour |
|---|---|---|---|
| `BypassMergeSortShuffleWriter` (`BypassMergeSortShuffleHandle`) | No map-side combine and R ≤ `spark.shuffle.sort.bypassMergeThreshold` (200) | One temporary file per reduce partition, written directly; then concatenated into one data file plus index. No sorting at all | R open writers with a `spark.shuffle.file.buffer` (32k) buffer each plus compression buffers; not tracked by the memory manager, never spills |
| `UnsafeShuffleWriter` (`SerializedShuffleHandle`) | No map-side combine, relocatable serializer, R ≤ 16,777,216 | Serializes each record into memory pages immediately; sorts an array of 8-byte pointers by partition id only; spills sorted runs; merges spill files | Pages and pointer array come from execution memory, on or off heap; spills when a page or array growth is refused |
| `SortShuffleWriter` (`BaseShuffleHandle`) | Everything else, in particular map-side combine | `ExternalSorter` holds deserialized objects in a hash map (combine) or buffer, sorts by partition (and key), spills, merge-sorts at the end | Estimated object sizes; spills when it cannot get more execution memory |

**Which one does my job use?** For DataFrame and SQL shuffles, partial aggregation is done by a separate operator *before* the exchange, and rows are serialized with `UnsafeRowSerializer`, so the dependency never has an aggregator. In practice that means: with 200 or fewer shuffle partitions a DataFrame shuffle uses the bypass writer; with more it uses `UnsafeShuffleWriter`. `SortShuffleWriter` shows up mainly with RDD `reduceByKey`, `aggregateByKey` and `combineByKey`, which ask for map-side combine.

**The bypass writer, step by step.** For each record it computes the partition id and appends the serialized record to that partition's `DiskBlockObjectWriter`. At the end it closes all R files, copies them in order into one data file (using NIO `transferTo` when possible) and writes the index from the file lengths. It is the fastest path for small R because nothing is sorted, but its memory grows with R: 200 partitions × (32 KB file buffer + a 32 KB lz4 block buffer) is about 12 MB per task, and 8 concurrent tasks per executor make that about 100 MB that the memory manager does not see. Above about 200 partitions the cost and the number of simultaneously open files make sorting the better deal, which is why the threshold exists.

**The serialized writer, step by step.** This is the Tungsten path (Spark 1.4, SPARK-7081) and the workhorse for large SQL shuffles:

1. Each record is serialized straight into a memory page allocated by the `TaskMemoryManager`.
2. A `PackedRecordPointer` (one `long`) is appended to an in-memory array: 24 bits of partition id, 13 bits of page number, 27 bits of offset in the page. The 24 bits are the reason for the 16,777,216-partition limit.
3. When the array or a page cannot grow, `ShuffleExternalSorter` sorts the pointer array by partition id (radix sort, `spark.shuffle.sort.useRadixSort` true, which needs extra room in the array) and writes the records in that order to a spill file, remembering where each partition's segment starts. The write buffer is `spark.shuffle.spill.diskWriteBufferSize` (1 MB).
4. At the end, the remaining in-memory records are written as the last run, and the runs are merged *partition by partition*: for partition 0 copy segment 0 of every spill file, then partition 1, and so on.
5. If the compression codec supports concatenating compressed streams (lz4, zstd, snappy) and encryption is off, the merge uses `transferTo` and never decompresses anything. Otherwise each segment is decompressed and recompressed.

Because only 8-byte pointers are sorted and records are never deserialized, this writer is cache friendly and garbage-free. It cannot do map-side combine, which is fine for SQL because the combine already happened upstream.

**The sort writer and map-side combine.** For `rdd.reduceByKey(add)`, `ExternalSorter` inserts each pair into a `PartitionedAppendOnlyMap` keyed by `(partitionId, key)`, merging values as they arrive, so 1 million `(word, 1)` pairs with 10,000 distinct words become 10,000 entries before anything is written. `groupByKey` cannot combine (it must ship every value), which is the classic reason to prefer `reduceByKey`. In DataFrames the same idea is the `partial_` aggregate below the exchange (the `explain()` of the earlier example, run with AQE off for a plain plan):

```text
*(2) HashAggregate(keys=[k#1L], functions=[sum(id#0L)])
+- Exchange hashpartitioning(k#1L, 8), ENSURE_REQUIREMENTS, [plan_id=19]
   +- *(1) HashAggregate(keys=[k#1L], functions=[partial_sum(id#0L)])
      +- *(1) Project [id#0L, (id#0L % 100) AS k#1L]
         +- *(1) Range (0, 1000000, step=1, splits=4)
```

That plan shuffles at most 100 rows per map task instead of 250,000: the whole data file of map task 3 was 1,390 bytes. Partial aggregation pays off when keys repeat within a partition. When almost every key is unique (grouping by a transaction id), it costs a hash map build per task and saves nothing.

**Spilling.** A spill happens when a writer asks for more execution memory and does not get it (see [Memory management](#memory) for how execution memory is shared between concurrent tasks). The UI shows two numbers per task and stage:

| Metric | Meaning | How to read it |
|---|---|---|
| Spill (Memory) | Size of the spilled data while it was in memory (deserialized or in pages) | Large values mean the task held far more than its memory share |
| Spill (Disk) | Bytes written to spill files, serialized and compressed | Usually much smaller than Spill (Memory); it is the real extra IO |
| Shuffle Write Size / Records | Final data file bytes and records | The amount reducers must fetch |

Spill files are compressed with `spark.io.compression.codec` when `spark.shuffle.spill.compress` is true (default); final map output is compressed when `spark.shuffle.compress` is true (default). The codec defaults to `lz4`; `zstd` (level `spark.io.compression.zstd.level`, default 1) typically produces noticeably smaller files for some more CPU, which pays off when network or disk is the bottleneck.

> **Pitfall:** Spill is a symptom, not a disease. A little spill on a few tasks is normal. Spill on every task means partitions are too large for the memory each task gets (raise the partition count or memory per core); heavy spill on a handful of tasks means skew (see [Data skew: detection and fixes](#skew)). Turning off spill compression to "speed it up" just moves the cost to disk IO.

> **Tip:** `spark.shuffle.file.buffer` (32k) and `spark.shuffle.unsafe.file.output.buffer` (32k) are the buffers in front of each output stream. Raising them to 1m is a common, safe tweak on spinning disks or busy shared disks: fewer, larger write calls. It multiplies by R for the bypass writer, so do not combine a large buffer with a high bypass threshold.

::: deeper
**Spill triggers in detail.** `ExternalSorter` and `ExternalAppendOnlyMap` extend `Spillable`. Every 32 inserted records they compare the estimated size of the collection (sampled by `SizeTracker`) with their current threshold, initially 5 MB, and try to acquire enough execution memory to double. If the grant falls short, they spill. Records are written in batches of `spark.shuffle.spill.batchSize` (10,000) so that a spill file can be read back one batch at a time. `spark.shuffle.spill.numElementsForceSpillThreshold` (Int.MaxValue, so effectively off) forces a spill after a fixed number of records and is only useful for testing. Another task in the same executor can also force a spill: when a task needs memory, the `TaskMemoryManager` asks other consumers (of the same task first) to spill.

**Why size estimation matters.** The sort writer holds Java objects whose real size is only estimated by sampling. Very skewed record sizes (a few huge arrays in a sea of small rows) fool the estimate, and the executor can run out of heap before the writer thinks it must spill. The serialized writer measures exact bytes, which is one reason SQL shuffles OOM less often than RDD shuffles of Python or Java objects.

**Writers and the `ShuffleWriteProcessor`.** In SQL, `ShuffleExchangeExec` creates the `ShuffleDependency` with a `ShuffleWriteProcessor` that wires SQL metrics (the "shuffle bytes written", "shuffle write time" and "number of partitions" you see in the SQL tab) into whichever writer runs. Shuffle write time measures time blocked on disk writes; if it is a big share of task time, look at disk throughput before CPU.

**Version notes.** Spark 3.2 added per-partition checksums to every writer (see the failure topic). Spark 4.x keeps the same three writers; what changed around them is on the read side and in the services: checksum-based detection of nondeterministic retries, RocksDB as the default recovery store of the external shuffle service (`spark.shuffle.service.db.backend`), and optional cleanup of shuffle files at the end of each query.

> **Interview:** "Your job has 5,000 shuffle partitions and the map stage spills 300 GB to memory and 40 GB to disk. Walk me through it." Model answer: "With 5,000 partitions and no aggregator this is the UnsafeShuffleWriter. Each task serializes rows into pages and sorts pointers by partition id; when it cannot get more execution memory it writes a sorted run. The 300 GB is the in-memory size of what was spilled and 40 GB the compressed bytes written, so we paid extra write and read IO of about 40 GB plus the merge. Spill in a map stage is driven by input split size per task, not by the shuffle partition count, so I would check input partition size (`spark.sql.files.maxPartitionBytes`), executor memory per core, and whether the rows are unexpectedly wide. Projecting columns before the exchange often removes most of it."
:::

::: check
?? A DataFrame `groupBy` runs with `spark.sql.shuffle.partitions=150`. Which shuffle writer runs and why?
`BypassMergeSortShuffleWriter`: SQL shuffles have no aggregator (partial aggregation is a separate operator before the exchange) and 150 ≤ `bypassMergeThreshold` (200), so Spark writes one temp file per partition and concatenates them without sorting.

?? Why can `UnsafeShuffleWriter` not be used with `reduceByKey`?
It never deserializes records, so it cannot merge values with an aggregator. Map-side combine needs `SortShuffleWriter`, which keeps objects in a `PartitionedAppendOnlyMap`.

?? What is the difference between Spill (Memory) and Spill (Disk)?
Spill (Memory) is the in-memory size of the data at the moment it was spilled; Spill (Disk) is the serialized, compressed size written to spill files. Disk is the actual extra IO.
:::

::: resources
- Docs: [The Internals of Spark Core: SortShuffleManager](https://books.japila.pl/apache-spark-internals/shuffle/SortShuffleManager/) · writer selection rules
- Repo: [UnsafeShuffleWriter.java](https://github.com/apache/spark/blob/master/core/src/main/java/org/apache/spark/shuffle/sort/UnsafeShuffleWriter.java) · spill merge with `transferTo`
- Repo: [PackedRecordPointer.java](https://github.com/apache/spark/blob/master/core/src/main/java/org/apache/spark/shuffle/sort/PackedRecordPointer.java) · the 24/13/27-bit layout
- Repo: [ExternalSorter.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/util/collection/ExternalSorter.scala) · the general sort writer and map-side combine
- Spec: [SPARK-7081: Faster sort-based shuffle path using binary processing cache-aware sort](https://issues.apache.org/jira/browse/SPARK-7081) · origin of the serialized writer
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · buffers, compression and thresholds
:::

## Reading shuffle output

Once every map task has written its files and reported a `MapStatus`, the reduce stage starts and the direction of work flips: R reduce tasks each pull one block from each of M map outputs. That is M × R logical blocks moving between machines, coordinated by a single tracker on the driver. The first topic follows a reduce task from "where is my data?" to the merged iterator it hands to the join or aggregate. The second covers what happens when a pull fails, which is the most common way a large Spark job dies.

### The MapOutputTracker and the fetch path

::: plain
The driver keeps a directory: for every collector, which building their trays are in and roughly how big each town's pile is. A delivery van first phones the directory, then plans its route: piles in its own building it simply picks up, piles in other buildings it requests a few at a time, so that it never has more parcels on the road than its trunk can hold. If a pile is enormous, it goes to the van's own warehouse first instead of into the trunk.
:::

**What the driver knows.** The `MapOutputTrackerMaster` holds, per shuffle, a `ShuffleStatus` with one `MapStatus` per map partition. A `MapStatus` contains the `BlockManagerId` (executor, host, port) where the output can be fetched (the executor itself, or the external shuffle service on that host), the map id, and the size of each of the R blocks. Sizes are compressed because there are M × R of them:

| Format | Used when | How sizes are stored | Consequence |
|---|---|---|---|
| `CompressedMapStatus` | R ≤ `spark.shuffle.minNumPartitionsToHighlyCompress` (2000) | One byte per block, on a log scale (base 1.1) | Every block size known within about 10 percent |
| `HighlyCompressedMapStatus` | R > 2000 | A bitmap of empty blocks, one average size for the non-empty ones, plus exact sizes for blocks above `spark.shuffle.accurateBlockThreshold` (100 MB) | Small blocks are averaged; only big blocks are exact |

These sizes are not just bookkeeping: AQE uses them to coalesce small partitions, split skewed ones and choose join strategies, and the fetcher uses them to budget memory.

**A reduce task, step by step.**

1. The task (in SQL, a `ShuffledRowRDD` partition) calls `ShuffleManager.getReader`, which builds a `BlockStoreShuffleReader`.
2. The executor's `MapOutputTrackerWorker` asks the driver for the shuffle's statuses (`GetMapOutputStatuses` RPC), unless it already has them cached. The driver serializes them once per shuffle (compressed with `spark.shuffle.mapStatus.compression.codec`, zstd) and, if the result exceeds `spark.shuffle.mapOutput.minSizeForBroadcast` (512k), ships them as a broadcast variable so thousands of executors do not each pull megabytes from the driver.
3. From the statuses the reader computes, for its partition range, the list of `(location, blockId, size)` triples and skips empty blocks.
4. `ShuffleBlockFetcherIterator` splits the list three ways: **local** blocks (same executor) read directly from disk; **host-local** blocks (another executor on the same machine) read directly from that executor's directory when `spark.shuffle.readHostLocalDisk` is true (default); **remote** blocks fetched over the network.
5. Remote blocks are grouped per address into fetch requests of at most `maxSizeInFlight / 5` bytes each (so data comes from at least five sources at a time) and randomized, so that all reducers do not hit the same map host first.
6. Requests are sent through the `NettyBlockTransferService` while three limits hold: total bytes in flight below `spark.reducer.maxSizeInFlight` (48m), requests in flight below `spark.reducer.maxReqsInFlight` (unlimited), blocks in flight to one address below `spark.reducer.maxBlocksInFlightPerAddress` (unlimited). On the serving side, the executor's block server or the external shuffle service streams the file segment, using zero-copy `sendfile` when encryption is off.
7. Fetched buffers go into a results queue. The task thread pulls them, wraps them in decompression and deserialization streams, and gets one iterator over all records. Time the task spends waiting on that queue is the **fetch wait time** metric in the UI.
8. The downstream operator consumes the iterator: a hash aggregate, the sort in a sort-merge join (via `UnsafeExternalSorter`, spilling if needed), or the hash build of a shuffled hash join.

[[fig:shuffle_fetch]]

A remote block larger than `spark.network.maxRemoteBlockSizeFetchToMem` (200m) is streamed into a temporary file instead of memory and shows up as **Remote Bytes Read To Disk**. Seeing that metric is itself a signal: some reduce blocks are over 200 MB, which usually means skew or too few partitions.

**Reading the read-side metrics.**

| UI metric | What it tells you |
|---|---|
| Shuffle Read Size / Records | Total input of the task (local plus remote) |
| Remote Bytes Read vs Local Bytes Read | How much crossed the network; with many executors almost everything is remote |
| Fetch wait time (Shuffle Read Fetch Wait Time or Shuffle Read Blocked Time, depending on the version) | Time blocked waiting for data. High values with low CPU mean slow or overloaded shuffle servers, network limits or GC on the serving side |
| Remote Bytes Read To Disk | Blocks above 200 MB streamed to disk; check skew |

**The M × R problem, worked through.** The number of blocks is the product of map tasks and reduce partitions, while the data volume is fixed. Take a 1 TB shuffle:

| Map tasks × reduce partitions | Blocks | Average block | What happens |
|---|---|---|---|
| 2,000 × 2,000 | 4 million | 250 KB | Comfortable: sequential-ish reads, modest metadata |
| 10,000 × 10,000 | 100 million | 10 KB | Each block is a tiny random read and part of an RPC; disks seek, servers queue requests, driver tracks 100 million sizes (highly compressed) |
| 50,000 × 1,000 | 50 million | 20 KB | Map side is the problem; fewer, larger input splits fix it |

On spinning disks, 100 million random 10 KB reads at roughly 100 to 200 seeks per second per disk is hours of pure seek time even spread over a thousand disks. Fewer, bigger blocks (fewer partitions on one or both sides, AQE coalescing, or push-based shuffle, which merges blocks per reducer) fix this, not more memory.

> **Pitfall:** Fetched data lives in Netty buffers, which by default are off-heap direct memory and are not part of the execution memory pool. Raising `spark.reducer.maxSizeInFlight` to 256m with 8 cores per executor can add 2 GB of off-heap usage, and the container is then killed for exceeding its memory limit (YARN "exceeding physical memory limits", Kubernetes `OOMKilled`, exit code 137). If you raise it, raise `spark.executor.memoryOverhead` too.

> **Tip:** When one overloaded node (or an external shuffle service with too little heap) makes every reducer stall, lowering `spark.reducer.maxBlocksInFlightPerAddress` (for example to a few hundred) and `spark.reducer.maxReqsInFlight` spreads the load and avoids connection storms. It reduces peak throughput, so use it as a stability fix, not a default.

::: deeper
**Why `HighlyCompressedMapStatus` can mislead AQE.** With more than 2,000 partitions, every non-empty block below 100 MB is reported as the *average* of the small blocks. A 90 MB block in a map output whose other blocks are 1 MB is reported as about 1 MB, so the reducer under-budgets memory and AQE's skew detection (which compares partition sizes with the median, thresholds in `spark.sql.adaptive.skewJoin.*`, default 256MB minimum) can miss moderate skew. `spark.shuffle.accurateBlockThreshold` lowers the exactness cut-off; `spark.shuffle.accurateBlockSkewedFactor` (default 5.0, matching the AQE skew factor; -1.0 disables it) also records exact sizes for blocks larger than that factor times the median block size. Both trade driver memory for accuracy.

**Epochs and cache invalidation.** Executors cache statuses. When the driver unregisters outputs (executor lost, fetch failure) it increments the tracker **epoch**; new tasks carry the epoch, and an executor that sees a newer epoch drops its cache and refetches. This is how reducers learn about re-run map tasks.

**Locality of reducers.** With `spark.shuffle.reduceLocality.enabled` (true), the scheduler prefers to run a reduce task on a host that holds a large fraction of its input. It only computes this when map and reduce counts are small enough that it is cheap, so it matters for small shuffles (a few hundred tasks), not big ones.

**AQE on the read path.** The reader can take a *range* of reduce partitions (coalesced partitions) and a *range of map ids* (skew-split partitions). When a coalesced range covers adjacent blocks of the same map output, Spark fetches them in one request (`spark.sql.adaptive.fetchShuffleBlocksInBatch`, true, requires a codec that supports concatenation). The `AQEShuffleRead local` mode (`spark.sql.adaptive.localShuffleReader.enabled`, true) reads map outputs on the executor that produced them when a join was converted to broadcast after the shuffle had already run, skipping the network.

**Old and new protocols.** Since 3.0 reducers ask with `FetchShuffleBlocks` (shuffle id, map ids, reduce ids), which supports batch fetch. `spark.shuffle.useOldFetchProtocol` (false) exists only to talk to an older external shuffle service during rolling upgrades.

> **Interview:** "A reduce stage has low CPU and most of its time is Fetch Wait. What do you check?" Model answer: "Fetch wait means the task is blocked on data, so the bottleneck is on the serving side or the network, not in my code. I check whether the map side produced tiny blocks (M times R too large, so random IO), whether one host or the external shuffle service is overloaded (look at the executors with highest shuffle read time and the NodeManager logs), whether executors serving data are in long GC pauses, and network saturation. Fixes, in order: fewer partitions or AQE coalescing so blocks get bigger, faster local disks, more threads or heap for the shuffle service, limiting blocks in flight per address, and on YARN push-based shuffle or a remote shuffle service to turn small random reads into large sequential ones."
:::

::: check
?? What does the driver store per map task, and how does that change above 2,000 reduce partitions?
A `MapStatus`: the block manager location plus the size of each reduce block. Up to 2,000 partitions each size is stored as one log-scale byte; above 2,000 Spark uses `HighlyCompressedMapStatus`, an empty-block bitmap and one average size, plus exact sizes only for blocks above 100 MB.

?? What does `spark.reducer.maxSizeInFlight` (48m) control, and what is the risk of raising it a lot?
The maximum bytes of remote blocks a reduce task has requested but not yet consumed. Raising it improves throughput on fast networks but uses more off-heap Netty memory per task, which can get containers killed for exceeding memory overhead.

?? Why is 10,000 map tasks × 10,000 reduce partitions slow even for a modest shuffle?
That is 100 million blocks; at 1 TB each is about 10 KB. Per-block overhead (random disk reads, RPCs, metadata) dominates. Fewer partitions, AQE coalescing, or push-based or remote shuffle make blocks bigger.
:::

::: resources
- Docs: [The Internals of Spark Core: ShuffleBlockFetcherIterator](https://books.japila.pl/apache-spark-internals/storage/ShuffleBlockFetcherIterator/) · the fetch loop and its limits
- Docs: [The Internals of Spark Core: MapOutputTracker](https://books.japila.pl/apache-spark-internals/scheduler/MapOutputTracker/) · master, worker and epochs
- Repo: [MapStatus.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/MapStatus.scala) · compressed and highly compressed formats
- Repo: [ShuffleBlockFetcherIterator.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/storage/ShuffleBlockFetcherIterator.scala) · local, host-local and remote fetch
- Docs: [Web UI: stage detail metrics](https://spark.apache.org/docs/latest/web-ui.html#stage-detail) · what each shuffle metric means
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · `spark.reducer.*` limits
:::

### Fetch failures, retries and checksums

::: plain
If a delivery van arrives at a building that has burned down, there is no point trying the same door forever. The van tries a few more times in case the door was just stuck, then reports to head office, which tells the collectors from that building to sort their bags again (they still have the original letters, the input data), and then sends the vans out again. If buildings keep burning down, head office eventually gives up on the whole delivery round. Checksums are the seals on each pile that let you tell whether a damaged parcel was damaged in the building or on the road.
:::

**Two different retry loops.** A failed fetch is handled at two levels, and confusing them is the most common misunderstanding:

| Level | Who retries | What is retried | Limits |
|---|---|---|---|
| Network retry | `RetryingBlockTransferor` inside the reduce task | The same fetch request, for IO-type errors (connection refused, timeout) | `spark.shuffle.io.maxRetries` (3) with `spark.shuffle.io.retryWait` (5s) between tries, so at most about 15 seconds of waiting |
| Stage retry | `DAGScheduler` on the driver | The lost **map tasks**, then the reduce tasks that did not finish | `spark.stage.maxConsecutiveAttempts` (4) consecutive failed attempts of a stage, then the job is aborted |

A `FetchFailed` task failure does **not** count toward `spark.task.maxFailures` (4): retrying the reduce task alone cannot help, because its input is gone.

**The sequence after an executor dies.**

1. An executor that holds map output dies: killed by YARN or Kubernetes for exceeding its memory limit, lost with its node, or preempted.
2. A reducer's fetch to that address fails. Netty retries 3 times, 5 seconds apart. If the executor really is gone, every retry fails.
3. The reduce task fails with `FetchFailedException` (message often "Failed to connect to host:port" or "Connection reset by peer"). If the driver had already unregistered the output, the task fails earlier with `MetadataFetchFailedException: Missing an output location for shuffle 3 partition 17`.
4. The `DAGScheduler` marks the reduce stage as failed for this attempt, unregisters the failed map output and, since its source is presumed lost, all outputs on that executor. With the external shuffle service in use it can drop all outputs of the host (`spark.files.fetchFailure.unRegisterOutputOnHost`, default false). It bumps the tracker epoch.
5. After a short delay (to batch up the flood of fetch failures that always arrives together), it logs "Resubmitting ShuffleMapStage 4 (...) and ResultStage 5 (...) due to fetch failure".
6. The map stage runs again, but only for the partitions whose output is now missing. They recompute from their own input: source files, an earlier shuffle that still exists, or a cache.
7. The reduce stage runs again for the partitions that did not complete. Tasks from the old attempt that are still running become "zombies": they may finish, but the scheduler no longer waits for them.
8. If the same stage fails 4 consecutive times, the job aborts: "has failed the maximum allowable number of times: 4".

[[fig:shuffle_fail]]

**What to do about it.** Repeated fetch failures are almost always a symptom of dying executors, not a network problem. Look for the *first* executor loss in the driver log and the executor's own log or `kubectl describe pod` output, then fix the cause:

| Root cause | Evidence | Fix |
|---|---|---|
| Container memory limit exceeded | Exit code 137, "OOMKilled", YARN "exceeding physical memory limits" | More `memoryOverhead`, fewer cores per executor, smaller partitions; see [Out-of-memory failures](#oom) |
| Long GC pauses on the serving executor | Fetch timeouts with `spark.network.timeout` (120s), GC time in the executor tab | Smaller partitions, fewer cached objects, G1 tuning |
| Disk full | `No space left on device` | Bigger or more local disks, clean old shuffles, compress |
| Executor removed by dynamic allocation or preemption | "Executor removed" without errors | External shuffle service, shuffle tracking or decommissioning (next topic) |
| Overloaded external shuffle service | NodeManager GC, slow responses, timeouts on port 7337 | More shuffle service heap and threads, fewer and larger blocks |

`spark.excludeOnFailure.application.fetchFailure.enabled` (false) can exclude an executor immediately on a fetch failure, useful on clusters with flaky nodes. The full playbook for these failures is in [Shuffle, executor-loss and task failures](#shufflefail).

**Corruption and checksums.** A different class of failure is data that arrives but is wrong: a bad disk sector or a faulty NIC flips bits, and decompression fails with an error such as "Stream is corrupted" or `FAILED_TO_UNCOMPRESS`. Since Spark 3.2 (SPARK-35275) every map task writes a checksum per reduce block (`spark.shuffle.checksum.enabled`, true; `spark.shuffle.checksum.algorithm`, ADLER32) into the `.checksum.ADLER32` file seen earlier. When a reducer detects corruption, it asks the serving side to diagnose: the server recomputes the checksum from the file on disk and compares it with the stored one and with the reducer's.

| Comparison result | Diagnosis | Meaning |
|---|---|---|
| File no longer matches stored checksum | Disk issue | The data was damaged at rest; re-run the map task |
| File matches, received data does not | Network issue | The data was damaged in transit; refetch |
| Everything matches | Checksum verify pass | The corruption is not in the shuffle bytes (look at codec or memory) |

The diagnosis is written to the reducer's log, which turns "random corruption errors" into an actionable hardware ticket. `spark.shuffle.detectCorrupt` (true) makes the reader treat a corrupt block as retryable: refetch once, then raise a fetch failure so the map output is regenerated.

> **Pitfall:** A fetch failure that recurs on a *different* executor every time, never the same one, points to memory pressure that kills executors in turn, not to a bad node. Adding retries (`maxRetries=10`) only makes the job fail more slowly.

::: deeper
**Indeterminate stages.** Re-running a map task is safe only if it produces the same rows in the same partitions. That holds for most plans, but not if a map stage's output depends on record order or randomness: `repartition(n)` without the local sort, `rand()` in a partition expression, sampling, a nondeterministic UDF, or reading a source that changed. Spark 3.0 (SPARK-23207 and follow-ups) marks such stages **indeterminate**: when one is retried, Spark reruns *all* of its tasks and rolls back every downstream stage, and if a result stage has already committed output it aborts the job rather than risk duplicates or lost rows. Spark 4.1 adds an order-independent checksum of each map output (`spark.sql.shuffle.orderIndependentChecksum.enabled`, true): the driver compares checksums of the original and re-run map outputs, and on a mismatch retries all tasks of the consumer stage (`spark.sql.shuffle.orderIndependentChecksum.enableFullRetryOnMismatch`, true) instead of silently mixing two versions of the data.

**What "presumed lost" means.** On a fetch failure the scheduler does not know whether only one file is bad or the whole executor is gone, so it is pessimistic: it treats the executor's outputs as lost. Without an external shuffle service that is correct (files die with the executor). With one, the files might still be readable, which is why host-level unregistering is an option rather than the default.

**Barrier and streaming jobs.** In barrier stages (used by distributed ML) a single failure restarts all tasks of the stage. In Structured Streaming a fetch failure fails the micro-batch's job; the query then restarts from its checkpoint and replays the batch, so idempotent sinks matter (see [Checkpointing, fault tolerance and exactly-once](#ft)).

**Logs to grep.** Driver: "Resubmitting", "Marking ... as failed due to a fetch failure", "Executor lost". Executor: "Error occurred while fetching", "Failed to connect to", "Connection reset". Shuffle service (NodeManager log on YARN): "Error opening block", "Timeout". On a corruption diagnosis the reducer logs the cause it got back from the server.

> **Interview:** "A nightly job fails with FetchFailedException after two hours. How do you approach it?" Model answer: "A fetch failure is a consequence. I find the first executor loss before it in the driver log and check why that executor died: container OOM kill, node loss, preemption or disk full. Most often it is memory overhead in a heavy shuffle or skewed reduce tasks, so I check the stage's task-size distribution and spill, fix skew, add partitions or overhead. If executors are removed on purpose by dynamic allocation, I make sure shuffle data outlives them through the external shuffle service, shuffle tracking or decommissioning. I would not raise maxRetries; that only delays the failure. If the error is corruption, the checksum diagnosis in the reducer log tells me disk or network, and that becomes an infrastructure ticket."
:::

::: check
?? What happens, step by step, when an executor holding shuffle output dies?
Reducers fail to fetch after `spark.shuffle.io.maxRetries` (3) retries `retryWait` (5s) apart and throw `FetchFailedException`. The DAGScheduler unregisters that executor's map outputs, resubmits the map stage for the missing partitions only, then retries the unfinished reduce tasks. After 4 consecutive failed attempts of a stage the job aborts.

?? Does a `FetchFailedException` count toward `spark.task.maxFailures`?
No. Retrying the reduce task alone cannot succeed because its input is missing, so the stage is retried instead, limited by `spark.stage.maxConsecutiveAttempts` (4).

?? A reducer reports corrupted shuffle data. How do checksums help?
Each map output has per-block checksums. The server recomputes the checksum from disk and compares it with the stored one and the reducer's, so the log says whether the data was damaged on disk or in transit (or neither).
:::

::: resources
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · `spark.shuffle.io.*`, checksum and detectCorrupt settings
- Spec: [SPARK-35275: Add checksum for shuffle blocks and diagnose corruption](https://issues.apache.org/jira/browse/SPARK-35275) · design of shuffle checksums
- Spec: [SPARK-23207: Shuffle+Repartition on a DataFrame could lead to incorrect answers](https://issues.apache.org/jira/browse/SPARK-23207) · the indeterminate-stage problem
- Repo: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · `handleTaskCompletion`, the FetchFailed branch
- Docs: [The Internals of Apache Spark: DAGScheduler](https://books.japila.pl/apache-spark-internals/scheduler/DAGScheduler/) · stage resubmission explained
:::

## Shuffle services and sizing

So far the shuffle files lived on the executor that wrote them, which ties the data's lifetime to the executor's. That is a problem for any cluster that wants to remove executors (dynamic allocation, preemptible or spot nodes, Kubernetes pod churn) and for very large shuffles, where millions of small random reads become the bottleneck. The first topic covers the family of answers, from the classic external shuffle service on YARN to push-based merging and fully disaggregated remote shuffle services. The second covers the one setting everyone must get right, the number of shuffle partitions, and the cheapest shuffle of all: the one you avoid.

### Shuffle services: external, push-based and remote

::: plain
Back in the sorting office: if each collector keeps their trays at their own desk, a collector cannot go home until every van has picked up. An **external shuffle service** is a caretaker in each building who keeps the trays after the collector leaves. **Push-based shuffle** is the caretaker also pre-sorting by town: collectors send their town piles to the caretaker responsible for that town, who stacks them into one big pile per town. A **remote shuffle service** moves all trays to a separate warehouse, so the offices can open and close freely.
:::

**The problem.** By default, shuffle files are served by the executor that wrote them. If the executor goes away, its map output is lost and must be recomputed (previous topic). Executors go away on purpose all the time: dynamic allocation (`spark.dynamicAllocation.enabled`) removes idle executors, YARN preempts containers, Kubernetes evicts pods and spot or preemptible nodes disappear. Four mechanisms keep shuffle data available beyond an executor's life.

**1. External shuffle service (ESS).** A long-running process per node that serves shuffle files on behalf of executors, on `spark.shuffle.service.port` (7337).

- On **YARN** it runs inside every NodeManager as an auxiliary service: add `spark_shuffle` to `yarn.nodemanager.aux-services`, set `yarn.nodemanager.aux-services.spark_shuffle.class` to `org.apache.spark.network.yarn.YarnShuffleService`, and put the `spark-<version>-yarn-shuffle.jar` on the NodeManager classpath. In standalone mode it runs inside each Worker.
- When an executor starts with `spark.shuffle.service.enabled=true`, it registers its local directories and shuffle manager with the local ESS (`spark.shuffle.registration.timeout` 5000ms, `maxAttempts` 3). `MapStatus` locations then point at the ESS, not the executor.
- The ESS (`ExternalBlockHandler`, `ExternalShuffleBlockResolver`) reads the same data and index files directly from disk. It keeps its registrations in a local database (`spark.shuffle.service.db.enabled` true, backend `ROCKSDB` in 4.x) so a NodeManager restart does not forget them, and deletes shuffle files when the application cleans a shuffle (`spark.shuffle.service.removeShuffle`, true).
- This is why dynamic allocation historically *required* the ESS: an idle executor can be removed while its shuffle output stays readable.

The cost: the ESS shares the NodeManager's JVM heap and threads, so a big cluster-wide shuffle can make NodeManagers slow or garbage-collect heavily, affecting every application on the node. Give the NodeManager more heap and watch its GC.

**2. Shuffle tracking (Kubernetes, also anywhere).** Spark on Kubernetes has no supported ESS. Since 3.0, `spark.dynamicAllocation.shuffleTracking.enabled` (true by default in 4.x) lets dynamic allocation work without one: the driver tracks which executors hold shuffle data that is still referenced and does not remove them, even when idle. `spark.dynamicAllocation.shuffleTracking.timeout` (default infinite) can force removal after a time, accepting recomputation if the data is needed again. The weakness is efficiency: a job with a long tail can hold dozens of idle executors only because they hold shuffle files.

**3. Decommissioning (Spark 3.1+).** With `spark.decommission.enabled` and `spark.storage.decommission.enabled` (both false by default), an executor that is told it is going away (Kubernetes pod deletion with a grace period, a YARN graceful decommission, a spot termination notice relayed to Spark) stops accepting tasks and **migrates** its shuffle blocks (`spark.storage.decommission.shuffleBlocks.enabled`, true, `maxThreads` 8) and cached RDD blocks to peer executors, then updates the map output locations. If no peer has room, `spark.storage.decommission.fallbackStorage.path` can point at a shared store such as HDFS or an S3-compatible bucket on MinIO. On Kubernetes, executors can also put local directories on PVCs (volumes named `spark-local-dir-*`) and, with `spark.shuffle.sort.io.plugin.class=org.apache.spark.shuffle.KubernetesLocalDiskShuffleDataIO`, a replacement executor that reuses the PVC recovers the shuffle files on it.

**4. Push-based shuffle (Magnet, Spark 3.2, YARN only).** Developed at LinkedIn (VLDB 2020 paper, SPARK-30602). It targets the M × R small-block problem, not only availability:

1. Before the map stage, the driver picks a set of **merger** locations: external shuffle services on cluster hosts (at least `spark.shuffle.push.mergersMinStaticThreshold`, 5, or `mergersMinThresholdRatio`, 0.05, of the needed count).
2. Each map task writes its normal data and index file. Then a `ShuffleBlockPusher` reads its blocks that are no larger than `spark.shuffle.push.maxBlockSizeToPush` (1m), batches them up to `spark.shuffle.push.maxBlockBatchSize` (3m) and pushes each to the merger responsible for that reduce partition, asynchronously, while the task slot is freed.
3. Each merger (`RemoteBlockPushResolver`) appends incoming blocks to **one merged file per reduce partition**, recording which map ids it merged (a bitmap) and chunk boundaries. Merging is best effort: blocks that collide, arrive too late or are too big are simply not merged.
4. When the map stage finishes, the driver waits up to `spark.shuffle.push.finalize.timeout` (10s) for pushes to complete (only when the shuffle is at least `spark.shuffle.push.minShuffleSizeToWait`, 500m), then finalizes: mergers stop accepting blocks and return a merge status per reduce partition.
5. Reduce tasks are preferably scheduled on the merger host. Each reads its merged file in large chunks, then fetches only the unmerged original blocks the normal way. If a merged chunk is unavailable or corrupt, it falls back to the original blocks.

Enable it with `spark.shuffle.push.enabled=true` on the client and `spark.shuffle.push.server.mergedShuffleFileManagerImpl=org.apache.spark.network.shuffle.RemoteBlockPushResolver` on the ESS (the default `NoOpMergedShuffleFileManager` disables it). The merged copy also acts as a second replica of the data, so losing a map executor often does not trigger a stage retry. The price is extra disk writes and space on the merger hosts.

**5. Remote shuffle services (Apache Celeborn, Apache Uniffle).** These replace Spark's shuffle storage entirely through `spark.shuffle.manager`. Map tasks push data over the network to dedicated shuffle servers, which group it by reduce partition in memory and flush large files to their own disks (Uniffle can also tier to HDFS). Reducers read one or a few large files per partition. Executors keep no shuffle state, so dynamic allocation, spot nodes and Kubernetes pods come and go freely, and compute and shuffle storage scale separately. Celeborn is configured with `spark.shuffle.manager=org.apache.spark.shuffle.celeborn.SparkShuffleManager` and `spark.shuffle.service.enabled=false`; Uniffle with `spark.shuffle.manager=org.apache.spark.shuffle.RssShuffleManager`. Both support replication of pushed data to a second server for availability.

[[fig:shuffle_services]]

| Option | Platform | Survives executor loss | Fixes small random reads | Extra infrastructure |
|---|---|---|---|---|
| Executor-served (default) | Any | No | No | None |
| External shuffle service | YARN, standalone | Yes (not node loss) | No | Aux service in every NodeManager |
| Shuffle tracking | Any, mainly Kubernetes | Keeps executors alive instead | No | None |
| Decommissioning | Kubernetes, YARN, standalone | Yes, if warned in time | No | Optional fallback storage |
| Push-based shuffle | YARN with ESS | Often (merged replica) | Yes | ESS with merge manager, disk space |
| Celeborn or Uniffle | Any, built for Kubernetes | Yes (with replication) | Yes | A separate cluster to run and monitor |

On Google Cloud, Dataproc's Enhanced Flexibility Mode serves a similar purpose: shuffle data is kept on primary workers so secondary (preemptible) workers can be removed safely.

> **Pitfall:** The ESS protects against executor loss, not node loss. If the whole machine dies, its shuffle files are gone with it and the map tasks run again. Only push-based merging (partially), replicated remote shuffle services or fallback storage protect against node loss.

::: deeper
**Why the ESS can read executor files.** Shuffle files use a fixed layout: the executor tells the ESS its local directories and the number of subdirectories, and the ESS computes the same hash-based path for a block id that the executor's `DiskBlockManager` used. This is also why mismatched Spark versions between the ESS and applications are usually tolerated: the on-disk format and the fetch protocol change rarely, and `spark.shuffle.useOldFetchProtocol` covers the one break (3.0).

**Push-based shuffle trade-offs.** The Magnet paper's key observation is that shuffle cost at LinkedIn's scale came from small random reads and from the many-to-many connection pattern, not from bytes. Pushing turns M × R random reads into roughly R sequential reads and moves work to the map side, where it overlaps with computation. It writes data twice (original plus merged), so it helps most for large shuffles with small blocks on spinning disks, and least for small shuffles or fast NVMe. Because mergers are ESS instances, push-based shuffle stays YARN-only in Spark 4.x.

**Remote shuffle service trade-offs.** Advantages: stateless executors, no stage retries from executor loss, large sequential IO, independent scaling, and better behaviour under skew (Celeborn splits an oversized partition file on the server). Costs: every byte crosses the network even when map and reduce run on the same host, an additional stateful cluster to operate and size (memory for buffering, fast disks), and a client jar that must match your Spark version. They are the common choice for Spark on Kubernetes at large scale.

**Decommissioning details.** The decommissioning executor first stops new tasks, then migrates blocks in parallel, and the driver updates `MapOutputTracker` locations as each block lands on a peer. If the node disappears before migration finishes, the remaining blocks are lost and the usual fetch-failure path applies. `spark.sql.shuffleDependency.skipMigration.enabled` (false) lets Spark Connect skip migrating shuffles of finished queries.

> **Interview:** "We are moving Spark from YARN to Kubernetes and want dynamic allocation. What happens to shuffle?" Model answer: "On YARN we relied on the external shuffle service in the NodeManager, which Kubernetes does not have. Shuffle tracking makes dynamic allocation correct but keeps executors alive while their shuffle data is referenced, so scale-down is slower. I would add graceful decommissioning so shuffle blocks migrate off pods being removed, with a fallback path on object storage, and put local dirs on fast disks. If we run large shuffles or spot nodes, I would evaluate Celeborn or Uniffle: executors become stateless and big shuffles turn into sequential reads, at the cost of running another cluster. Push-based shuffle is not an option there because it needs the YARN external shuffle service."
:::

::: check
?? Why did dynamic allocation on YARN need the external shuffle service?
Removing an idle executor would delete the shuffle files it wrote, forcing recomputation. The ESS serves those files after the executor is gone.

?? What does push-based shuffle change, and where can it run?
Map tasks push small blocks to merger services that combine them into one file per reduce partition, so reducers read a few large sequential chunks instead of many small random blocks. It needs the external shuffle service as merger, so YARN only.

?? On Kubernetes, how can dynamic allocation work without an external shuffle service?
Shuffle tracking keeps executors that hold referenced shuffle data alive; decommissioning migrates their blocks before removal; or a remote shuffle service (Celeborn, Uniffle) stores shuffle data off the executors.
:::

::: resources
- Paper: [Magnet: Push-based Shuffle Service for Large-scale Data Processing](https://www.vldb.org/pvldb/vol13/p3382-shen.pdf) · VLDB 2020, LinkedIn
- Docs: [The Internals of Spark Core: External shuffle service](https://books.japila.pl/apache-spark-internals/external-shuffle-service/) · registration and block resolution
- Docs: [The Internals of Spark Core: Push-based shuffle](https://books.japila.pl/apache-spark-internals/push-based-shuffle/) · pusher, merger and finalization
- Docs: [Running on YARN: configuring the external shuffle service](https://spark.apache.org/docs/latest/running-on-yarn.html#configuring-the-external-shuffle-service) · the yarn-site settings
- Docs: [Running on Kubernetes: local storage](https://spark.apache.org/docs/latest/running-on-kubernetes.html#local-storage) · `spark-local-dir-*` volumes and PVC reuse
- Docs: [Apache Celeborn](https://celeborn.apache.org/) · remote shuffle service
- Docs: [Apache Uniffle](https://uniffle.apache.org/) · remote shuffle service with tiered storage
:::

### Choosing the partition count and making shuffles cheaper

::: plain
Choosing the number of shuffle partitions is like choosing how many removal boxes to pack a house into. Too few, and each box is too heavy to lift (a task runs out of memory and spills). Too many, and you spend the whole day taping and labelling nearly empty boxes (scheduling and per-block overhead). The right number depends on how much stuff you have, not on a fixed default. And the cheapest move of all is to throw things away before packing.
:::

**Why 200 is almost always wrong.** `spark.sql.shuffle.partitions` defaults to **200** for every DataFrame shuffle, whatever the data size. Two examples show the two failure directions:

- 2 TB shuffled into 200 partitions is 10 GB per task: long tasks, heavy spill, likely OOM, and a stage that cannot use more than 200 cores.
- 50 MB shuffled into 200 partitions is 250 KB per task: each task takes milliseconds of work and tens of milliseconds of scheduling, and a write afterwards produces 200 tiny files (see [Small files and output layout](#smallfiles)).

**The sizing rule.** Target roughly **100 to 200 MB of shuffle data per partition**, measured as the stage's **Shuffle Write** size in the UI (compressed bytes; in memory they are often 2 to 4 times larger once decompressed and deserialized). Divide and round up:

| Shuffle Write of the largest stage | Partitions at about 150 MB | Notes |
|---|---|---|
| 50 MB | 1 (or a few) | Let AQE coalesce; parallelism is not the bottleneck |
| 30 GB | 200 | The default happens to fit |
| 1.5 TB | about 10,000 (range 7,500 to 15,000) | Above 2,000, so highly compressed map statuses apply |
| 2 TB | about 13,000 (range 10,000 to 20,000) | Consider push-based or remote shuffle if map tasks are also many |

Then check against memory. With 8 GB executors and 4 cores, the unified memory region is about `(8 GB - 300 MB) × spark.memory.fraction (0.6) ≈ 4.6 GB`, shared by 4 tasks, so a little over 1 GB each at most when nothing is cached (see [Memory management](#memory)). A 150 MB compressed partition expanding to 500 MB fits; a 1 GB one does not and will spill. Also make the count at least two or three times the total number of cores so every wave keeps all cores busy and stragglers do not dominate.

**Let AQE do most of the work.** With AQE on (the default since 3.2), set the partition count generously high for the largest stage and let Spark coalesce adjacent small partitions after the map stage, using the real `MapStatus` sizes. A tiny example shows the effect:

```python
spark.conf.set("spark.sql.shuffle.partitions", "2000")
agg = spark.range(1_000_000).groupBy((F.col("id") % 100).alias("k")).count()
agg.collect()
# final plan: AQEShuffleRead coalesced
#   <- Exchange hashpartitioning(_groupingexpression#14L, 2000)
# 2000 planned reduce partitions were read as 1 task
```

The relevant settings, all verified in 4.x:

| Setting | Default | Role |
|---|---|---|
| `spark.sql.adaptive.coalescePartitions.enabled` | true | Merge adjacent small shuffle partitions |
| `spark.sql.adaptive.advisoryPartitionSizeInBytes` | 64MB | Target size after coalescing (and for skew splits) |
| `spark.sql.adaptive.coalescePartitions.parallelismFirst` | true | Ignore the advisory size and keep at least default parallelism, using a minimum of 1MB |
| `spark.sql.adaptive.coalescePartitions.minPartitionSize` | 1MB | Smallest partition when parallelism comes first |
| `spark.sql.adaptive.coalescePartitions.initialPartitionNum` | unset (uses `spark.sql.shuffle.partitions`) | Starting count before coalescing |

> **Pitfall:** `parallelismFirst=true` is tuned for a dedicated cluster: it tries to keep every core busy, so it can produce many small partitions of a few MB. On a busy shared cluster set it to `false`, so the advisory size (raise it to 128 to 256 MB for large jobs) wins. AQE only **merges**; it never splits a partition except for skewed join sides, so a count that is too low is still too low.

**RDDs use a different knob.** `spark.default.parallelism` controls the default partition count for RDD operations such as `reduceByKey`, `join` and `parallelize` when no count is passed. It has no fixed default: in local mode it is the number of cores (4 for `local[4]`), on a cluster the total number of executor cores (at least 2). When it is not set, RDD shuffles use the largest partition count of their parents. DataFrames ignore it and use `spark.sql.shuffle.partitions`.

[[fig:shuffle_sizing]]

**Making shuffles cheaper or avoiding them**, in order of payoff:

1. **Shuffle less data.** Filter and project before the shuffle: every dropped column is dropped from every serialized row, and Catalyst pushes most of this for you if you do not block it (for example with a wide UDF). Pre-aggregate where the grain allows. Approximate functions (`approx_count_distinct`) shuffle sketches instead of keys.
2. **Avoid the shuffle.** Broadcast the small side of a join (`spark.sql.autoBroadcastJoinThreshold`, 10MB, or a `broadcast()` hint), and reuse existing partitioning: two DataFrames already hash-partitioned the same way on the join key, bucketed tables, or storage-partitioned joins on Iceberg and Delta tables partitioned by the key (see [Physical join strategies](#joinphys) and [Storage and table-format optimization](#storageopt)). One `repartition` on the key before several aggregations by the same key can replace several shuffles.
3. **Compress better.** `spark.shuffle.compress` is on by default with lz4; `spark.io.compression.codec=zstd` shrinks network and disk traffic more for some CPU.
4. **Fast, plentiful local disks.** Shuffle and spill files go to `spark.local.dir` (or YARN's local dirs, or `spark-local-dir-*` volumes on Kubernetes). Several NVMe SSDs make a large difference; too little space gives `No space left on device`.
5. **Right-size the blocks.** Avoid both huge map-task counts (merge small input files) and huge reduce counts, keeping M × R in the low millions.

> **Tip:** `repartition(n)` always shuffles; `coalesce(n)` only merges partitions without a shuffle and is the right tool to reduce file counts before a write, as long as the reduced parallelism does not slow the upstream computation (it collapses the whole preceding stage into n tasks).

::: deeper
**Where the 200 came from.** The default dates from Spark SQL's early days, when typical clusters were small and AQE did not exist. It is kept for compatibility: changing it would change the number of output files and task counts of every existing job. Treat it as "unset".

**Shuffle partitions decide output files.** If a job writes right after a shuffle, each reduce partition writes at least one file per table partition it touches. 2,000 shuffle partitions writing into 30 date partitions can create up to 60,000 files. AQE coalescing reduces this; `repartition` by the table partition columns before the write, or the table format's own write distribution (Iceberg's `write.distribution-mode`), controls it explicitly.

**Skew is a separate problem.** The sizing rule assumes uniform keys. With skew, the largest partition, not the average, decides runtime and memory. AQE splits skewed partitions only for joins (`spark.sql.adaptive.skewJoin.*`); for aggregations and windows you salt the key or pre-aggregate. Raising the partition count does not split a single hot key. See [Data skew: detection and fixes](#skew).

**Exchange reuse.** When the same subplan feeding an exchange appears twice in a query (a self-join, a CTE used twice), Catalyst replaces the second exchange with `ReusedExchange` and reads the first one's shuffle files. Writing the query so that both branches are truly identical (same columns, same filters) lets this kick in.

**A worked sizing example.** A daily job joins a 1.5 TB fact table with a 400 GB dimension, then aggregates. The UI shows Shuffle Write of 900 GB for the join stage (after column pruning) and 20 GB for the aggregation. With 100 executors × 5 cores = 500 cores, set `spark.sql.shuffle.partitions` around 6,000 (900 GB / 150 MB) so the join stage runs in about 12 waves, set `parallelismFirst=false` and an advisory size of 128 MB, and let AQE coalesce the aggregation stage down to about 160 partitions. Then check that M × R stays reasonable: if the scan produces 12,000 map tasks, 12,000 × 6,000 is 72 million blocks of about 12 KB, so raise `spark.sql.files.maxPartitionBytes` (128MB) to 512MB to cut map tasks to about 3,000.

> **Interview:** "How do you choose `spark.sql.shuffle.partitions` for a 1.5 TB shuffle?" Model answer: "I size from the Shuffle Write of the biggest stage, not from the input size, aiming at 100 to 200 MB per partition, so 7,500 to 15,000 here. I check it against memory per task and the core count, so each task's decompressed partition fits its share of execution memory and there are several waves. With AQE I set it on the high side and let coalescing shrink later stages, turning parallelismFirst off on a shared cluster. Then I look at map task count too, because M times R decides the number of blocks; and before any of that I try to shrink or remove the shuffle with pruning, pre-aggregation, broadcast or bucketed or storage-partitioned joins."
:::

::: check
?? How do you choose `spark.sql.shuffle.partitions` for a 1.5 TB shuffle?
Target about 100 to 200 MB per partition, so roughly 7,500 to 15,000, check it fits memory per task and the core count, or set it high and let AQE coalesce.

?? What is `spark.default.parallelism` for, and does it affect DataFrame shuffles?
It is the default partition count for RDD operations (`reduceByKey`, `join`, `parallelize`) when none is given; in local mode the core count, on clusters the total executor cores. DataFrame shuffles use `spark.sql.shuffle.partitions` instead.

?? Name two ways to avoid a shuffle in a join.
Broadcast the small side, or join tables already partitioned identically on the key (bucketing or storage-partitioned joins).
:::

::: resources
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · AQE coalescing, broadcast and partition settings
- Article: [Spark Internals stories: Taming the shuffle](https://vinodkc.github.io/sparklearning/shuffle/shuffle_tuning.html) · Vinod KC, practical shuffle tuning
- Docs: [Tuning Spark: level of parallelism](https://spark.apache.org/docs/latest/tuning.html#level-of-parallelism) · `spark.default.parallelism` and tasks per core
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · compression and local disk settings
- Blog: [Adaptive Query Execution: speeding up Spark SQL at runtime](https://www.databricks.com/blog/2020/05/29/adaptive-query-execution-speeding-up-spark-sql-at-runtime.html) · Databricks, why coalescing beats a fixed count
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Files per map task | One `.data`, one `.index` (N + 1 offsets), one `.checksum.ADLER32` |
| Writer for SQL shuffle, ≤ 200 partitions | `BypassMergeSortShuffleWriter` (`spark.shuffle.sort.bypassMergeThreshold` 200) |
| Writer for SQL shuffle, > 200 partitions | `UnsafeShuffleWriter` (serialized, sorts 8-byte pointers by partition id) |
| Writer with map-side combine (`reduceByKey`) | `SortShuffleWriter` with `ExternalSorter` |
| Write buffers | `spark.shuffle.file.buffer` 32k, `spark.shuffle.unsafe.file.output.buffer` 32k; 1m is a common tweak |
| Compression | `spark.shuffle.compress` and `spark.shuffle.spill.compress` true, codec `lz4`; `zstd` for smaller output |
| Bytes in flight per reduce task | `spark.reducer.maxSizeInFlight` 48m; requests of at most a fifth of that |
| Big remote blocks | Above `spark.network.maxRemoteBlockSizeFetchToMem` (200m) streamed to disk |
| Exact block sizes | Up to 2,000 partitions all (log scale); above, only blocks over 100 MB (`accurateBlockThreshold`) |
| Network retries | `spark.shuffle.io.maxRetries` 3, `spark.shuffle.io.retryWait` 5s |
| Stage retries | `spark.stage.maxConsecutiveAttempts` 4; fetch failures do not count toward `spark.task.maxFailures` |
| Checksums | `spark.shuffle.checksum.enabled` true, ADLER32; diagnose disk versus network |
| External shuffle service | `spark.shuffle.service.enabled`, port 7337, YARN aux service `spark_shuffle` |
| Kubernetes dynamic allocation | `spark.dynamicAllocation.shuffleTracking.enabled` (true), plus decommissioning |
| Push-based shuffle | `spark.shuffle.push.enabled=true` + `RemoteBlockPushResolver` on the ESS; YARN only |
| Remote shuffle | Celeborn `org.apache.spark.shuffle.celeborn.SparkShuffleManager`, Uniffle `RssShuffleManager` |
| Partition count | 100 to 200 MB of Shuffle Write per partition; default 200 is a placeholder |
| AQE coalescing | Advisory 64MB; set `parallelismFirst=false` on shared clusters |
| RDD default partitions | `spark.default.parallelism` (cores in local mode, total executor cores on a cluster) |

### Practice

::: try
**1. Read the files.** Run a `groupBy` with `spark.sql.shuffle.partitions=8` and `spark.local.dir` pointing at an empty folder, then find the shuffle files. How many triples do you expect, and how many bytes should each index file be?
:::

?? Answer to 1
One `.data`, `.index` and `.checksum.ADLER32` triple per map task (four for `spark.range` on `local[4]`). Each index holds 9 longs, so 72 bytes; the difference between consecutive offsets is the size of each reduce block.

::: try
**2. Pick the writer.** For each case name the shuffle writer: (a) DataFrame join with `spark.sql.shuffle.partitions=150`; (b) the same with 4,000; (c) `rdd.reduceByKey(add, 50)`; (d) `rdd.groupByKey(50)` with Java serialization.
:::

?? Answer to 2
(a) Bypass merge sort: no aggregator and 150 ≤ 200. (b) `UnsafeShuffleWriter`: no aggregator, relocatable `UnsafeRowSerializer`, more than 200 partitions. (c) `SortShuffleWriter`: map-side combine. (d) Bypass merge sort: no map-side combine and 50 ≤ 200 (above 200 it would be `SortShuffleWriter`, because Java serialization cannot relocate records).

::: try
**3. Production incident.** A 3-hour job on Kubernetes started failing nightly with `FetchFailedException: Failed to connect to ...` in stage 14, which is retried 4 times and aborts. Dynamic allocation is on, executors have 4 cores and 16 GB, and the cluster uses spot nodes. Write down your investigation and the changes you would propose.
:::

?? A solution to 3
Find the first executor loss before the failures in the driver log and check why it died (`kubectl describe pod`: OOMKilled with exit code 137, or the node was reclaimed). If OOM: inspect stage 14's task size distribution and spill; fix skew, raise partitions, raise `spark.executor.memoryOverhead`, consider fewer cores per executor. If spot reclamation or scale-down: enable `spark.decommission.enabled` and `spark.storage.decommission.enabled` with a `fallbackStorage.path` on object storage, keep shuffle tracking on, and for heavy shuffles evaluate Celeborn or Uniffle so executors hold no shuffle state. Do not just raise `spark.shuffle.io.maxRetries`.

::: try
**4. Size it.** The largest stage of a job shows Shuffle Write of 1.2 TB. The cluster has 400 cores. AQE is on. Choose `spark.sql.shuffle.partitions` and AQE settings, and say what you would check after the first run.
:::

?? A solution to 4
At about 150 MB per partition, 1.2 TB / 150 MB ≈ 8,000 partitions, which is 20 waves of 400 cores. Set `spark.sql.shuffle.partitions=8000`, `spark.sql.adaptive.coalescePartitions.parallelismFirst=false` and an advisory size of 128 to 256 MB so later, smaller stages coalesce. After the run check per-task spill, the max versus median task duration (skew), fetch wait time, Remote Bytes Read To Disk, and the number of map tasks (M × R blocks).

```properties
spark.sql.shuffle.partitions=8000
spark.sql.adaptive.coalescePartitions.parallelismFirst=false
spark.sql.adaptive.advisoryPartitionSizeInBytes=128m
spark.io.compression.codec=zstd
```

### What comes next

Every number in this section, from the 32 KB write buffers to the 48 MB in flight and the spills of the writers, is ultimately a question of how much memory a task gets and from which pool. The next section, [Memory management](#memory), opens up the unified memory manager: execution versus storage memory, how concurrent tasks share it, on-heap versus off-heap, and the overhead region where Netty buffers live and where so many container kills begin.
