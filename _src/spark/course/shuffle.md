This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What a shuffle is

::: plain
A shuffle redistributes data so that all records with the same key end up in the same partition, which joins, aggregations, distinct, window functions and repartitioning all need. It is the most expensive operation in Spark because it combines serialization, local disk writes, network transfer and disk reads, and it is where most failures happen.
:::

[[fig:shuffle]]

### The map side: writing shuffle files

Each task in the stage before the shuffle (a **map task**) processes its input and, for every output record, computes the target **reduce partition** (for example `hash(key) % numPartitions`). Since Spark 1.2 the default is **sort-based shuffle**:

1. Records are buffered in memory, tagged with their target partition, and (when needed) partially aggregated (**map-side combine**).
2. When memory fills, the buffer is sorted by partition id and **spilled** to a temporary file on local disk.
3. At the end, all spills are merged into **one data file**, with records grouped by reduce partition, plus **one index file** recording where each partition's segment starts.

So each map task writes exactly two files regardless of the number of reducers. The older hash shuffle wrote one file per map task per reducer (M × R files), which overwhelmed file systems at scale.

Spark picks one of three writer implementations: `BypassMergeSortShuffleWriter` when there are few reducers (up to 200 by default) and no map-side aggregation; `UnsafeShuffleWriter`, which sorts serialized binary records by partition id without deserializing them; and the general `SortShuffleWriter` for everything else.

### The reduce side: fetching

Each task in the next stage (a **reduce task**) asks the driver's `MapOutputTracker` where the map outputs are, then fetches its own segment from **every** map task's output, from local disk if it is on the same executor and over the network otherwise. Fetching is parallel, with up to `spark.reducer.maxSizeInFlight` (48 MB) in flight per task. The fetched blocks are deserialized and merged (sorted for sort-merge joins, hashed for aggregations).

If there are M map tasks and R reduce tasks, there are M × R logical blocks. With 10,000 × 10,000 that is 100 million small blocks, which is why huge partition counts on both sides are slow even when total data is modest.

### When fetching fails

Shuffle files live on the executor's local disk (or are served by an external shuffle service). If that executor dies, the files are gone:

1. A reduce task fails with `FetchFailedException` (or `MetadataFetchFailedException: Missing an output location for shuffle`).
2. The DAGScheduler marks those map outputs as lost and **re-runs the map tasks** that produced them.
3. The reduce stage is retried.

Fetches are first retried `spark.shuffle.io.maxRetries` (3) times with `spark.shuffle.io.retryWait` between them, which covers brief network problems or GC pauses. Repeated fetch failures almost always mean executors are dying, usually from memory problems, so fix memory first.

### Shuffle services

- **External shuffle service (YARN).** A long-running process on each node serves shuffle files, so an executor can exit (dynamic allocation, failure) without its shuffle output being lost.
- **Shuffle tracking (Kubernetes).** No external service by default; instead Spark keeps executors alive while their shuffle data is still referenced.
- **Push-based shuffle** (Spark 3.2, from LinkedIn's Magnet, YARN only). Map tasks push their blocks to remote merger services that combine blocks for the same reduce partition into larger files. Reducers then read a few large sequential files instead of thousands of small random blocks.
- **Remote shuffle services** (Apache Celeborn, Apache Uniffle). Dedicated servers store shuffle data, so executors become stateless, which helps elastic and Kubernetes clusters and survives executor loss.

### Choosing the number of shuffle partitions

`spark.sql.shuffle.partitions` defaults to **200** for DataFrames. That is right for almost nobody:

- 2 TB shuffled into 200 partitions means 10 GB per task: long tasks, heavy spill, likely OOM.
- 50 MB shuffled into 200 partitions means 250 KB per task: scheduling overhead dominates.

Target roughly 100 to 200 MB of shuffle data per partition. For a 2 TB shuffle that is about 10,000 to 20,000 partitions. With AQE on, set a generous number and let it coalesce. Look at the stage's **Shuffle Write** size in the UI to know how much data actually moves.

### Making shuffles cheaper or avoiding them

1. **Shuffle less data.** Filter and project before the shuffle; pre-aggregate; drop unused columns.
2. **Avoid the shuffle.** Broadcast small join sides; reuse existing partitioning (joining two DataFrames already partitioned the same way, bucketed or storage-partitioned tables).
3. **Compress.** `spark.shuffle.compress` is on by default (lz4); zstd shrinks network and disk more at some CPU cost.
4. **Fast local disks.** Shuffle and spill files go to `spark.local.dir` (or container local storage). NVMe SSDs make a large difference; running out of space produces `No space left on device`.

### Check yourself

::: check
?? How many files does a map task write in sort-based shuffle, and what are they?
Two: one data file with records grouped by reduce partition, and one index file with the offset of each partition's segment.

?? What happens, step by step, when an executor holding shuffle output dies?
Reducers hit fetch failures; the DAGScheduler marks those map outputs lost, re-runs the map tasks that produced them, then retries the reduce stage.

?? Why is 10,000 map tasks × 10,000 reduce partitions slow even for modest data?
That creates 100 million small blocks to track and fetch, so per-block overhead dominates. Push-based or remote shuffle and fewer partitions help.

?? How do you choose `spark.sql.shuffle.partitions` for a 1.5 TB shuffle?
Target about 100-200 MB per partition, so roughly 7,500-15,000, or set it high and let AQE coalesce.

?? What does push-based shuffle change?
Map outputs are pushed to merger services and combined per reduce partition, so reducers read fewer, larger, sequential files.

?? Name two ways to avoid a shuffle in a join.
Broadcast the small side, or join tables already partitioned identically on the key (bucketing or storage-partitioned joins).
:::

## Map side

The essentials of this area, one topic at a time.

### Hash shuffle history and why sort-based shuffle replaced it

Early Spark wrote one file per map task per reducer (M × R files), overwhelming file systems. Sort-based shuffle (default since 1.2) writes one data file and one index file per map task.

### SortShuffleManager writers: BypassMergeSortShuffleWriter, UnsafeShuffleWriter (serialized), SortShuffleWriter

Bypass is used for few reducers without map-side aggregation; UnsafeShuffleWriter sorts serialized binary records by partition id; SortShuffleWriter handles map-side combining.

### Shuffle files: one data file and one index file per map task

The data file holds records grouped by reduce partition; the index file holds the offset where each partition starts.

### Spills during the map-side sort; `spark.shuffle.spill.compress`

If the in-memory sorter fills up, it spills sorted runs to disk and merges them at the end, which shows up as spill metrics.

### Map-side combine for aggregations

Partial aggregation before writing shuffle files so fewer records cross the network.

### `spark.shuffle.file.buffer` and `spark.shuffle.compress`

The per-file write buffer (32k default) and compression of shuffle output (on by default).

## Reduce side

The essentials of this area, one topic at a time.

### MapOutputTracker and map status

The driver tracks where each map task's output lives and its partition sizes; reducers ask it where to fetch from.

### Fetching blocks: `spark.reducer.maxSizeInFlight`, `maxReqsInFlight`, `maxBlocksInFlightPerAddress`

Reducers fetch from many executors in parallel, up to 48 MB in flight by default. Lowering these reduces pressure on overloaded shuffle servers.

### Fetch failures, retries (`spark.shuffle.io.maxRetries`, `retryWait`) and stage resubmission

Fetches are retried 3 times by default. A persistent failure becomes a FetchFailedException, and the DAGScheduler re-runs the map tasks whose output was lost.

### Shuffle checksums for diagnosing corruption

Spark writes checksums for shuffle blocks so corruption can be detected and attributed to disk or network issues.

## Shuffle services

The essentials of this area, one topic at a time.

### External shuffle service on YARN and why dynamic allocation needed it

A long-running service on each node serves shuffle files, so an executor can be removed without losing its shuffle output.

### Shuffle tracking on Kubernetes as an alternative

Kubernetes has no external shuffle service by default, so `spark.dynamicAllocation.shuffleTracking.enabled` keeps executors alive while their shuffle data is still referenced.

### Push-based shuffle (Magnet, 3.2): merged shuffle files and fewer small random reads

Map tasks push blocks to remote mergers that combine them per reduce partition, turning many small random reads into fewer large sequential ones. Developed at LinkedIn; available on YARN.

### Remote shuffle services: Apache Celeborn, Apache Uniffle

Store shuffle data on dedicated servers, decoupling it from executors; useful for elastic and Kubernetes clusters.

### Spark on Kubernetes shuffle storage and decommissioning

Shuffle files live on executor local volumes; decommissioning migrates them when pods are removed.

## Partition count

The essentials of this area, one topic at a time.

### `spark.sql.shuffle.partitions` (200 default) and why it is almost always wrong

200 is far too few for terabytes (huge partitions, spills, OOM) and too many for megabytes (scheduling overhead). Size it to the data.

### Rule of thumb: 100-200 MB per shuffle partition, or let AQE coalesce from a high number

Divide the largest shuffle stage's size by a target partition size, or set a high number and let AQE merge.

### `spark.default.parallelism` for RDD operations

Controls default partition counts for RDD shuffles; DataFrames use `spark.sql.shuffle.partitions` instead.
