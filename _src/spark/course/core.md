This section is for engineers who can already read a physical plan and a Spark UI stage page and who now want to follow one job through the classes that actually run it. It assumes [Execution model and scheduling](#sched) (jobs, stages, tasks), [Shuffle internals](#shuffle) (what a shuffle leaves on disk), [Memory management](#memory) (the executor memory regions) and [Deployment and cluster managers](#deploy) (driver, executors, cluster manager). Here the same ideas are followed one level lower, by class name, because senior interviews keep asking "and then what happens?" until you name the mechanism or start guessing.

**What you will be able to do afterwards**

- Trace an action from `SparkContext.runJob` through the `DAGScheduler`, `TaskSchedulerImpl`, the scheduler backend and the executor's `TaskRunner`, and back with a result.
- Predict from a lineage which operations pipeline, which shuffle and which skip a shuffle, and read `toDebugString` to confirm it.
- Explain which shuffle writer runs, when an aggregation map spills, how reducers find blocks, and what a `FetchFailedException` triggers.
- Explain why disks fill with shuffle files, why a broadcast join can kill the driver, why accumulators over-count, and what the listener bus does when it is overloaded.

**The mental model.** Every DataFrame query ends as a graph of RDDs. A job is that graph cut into stages at shuffle boundaries. The `DAGScheduler` (one event-loop thread on the driver) decides *what* to run, the task scheduler decides *where and when*, and executors decide *how*: they run one task per core, one record at a time through nested iterators. Services shared by all of this (block storage, memory, shuffle tracking, RPC, listeners) live in one registry per JVM, `SparkEnv`.

[[fig:jobSubmit]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From lineage to running tasks

A Spark job has two halves. The first is a description: an RDD lineage, which says how each partition is derived from its parents. The second is the machinery that turns that description into tasks, places them on cores and collects results. The first topic covers the description and how a task reads it; the second covers the machinery.

Both topics use RDD terms because DataFrames compile to RDDs: a physical plan's `execute()` returns an `RDD[InternalRow]`, and from there the classes are the same. Reading the RDD layer is not a detour into legacy code; it is the layer where stage boundaries, shuffles and pipelining are actually decided.

### The RDD graph and the compute chain

::: plain
Think of an assembly line described by a recipe card. Each card says "to make part 3 of this product, take part 3 of the previous product and apply this step". Nobody builds anything while writing the cards. When an order arrives, one worker takes the last card, asks for its input, and the request walks back along the line until it reaches raw material. Then the parts come forward one by one, each passing through every step without being stacked in between. A step that needs parts from every earlier station, such as sorting all parts by colour, cannot be done in a single pass: it forces a pause where everything is put down and picked up again.
:::

An RDD is defined by five things: its partitions, a `compute` function that produces one partition, its dependencies on parent RDDs, an optional `Partitioner`, and preferred locations for each partition. Dependencies decide where stages are cut.

[[fig:rddDeps]]

| Dependency | Child partition reads from | Example | Stage boundary? |
|---|---|---|---|
| `OneToOneDependency` | exactly one parent partition | `map`, `filter`, `mapPartitions` | no |
| `RangeDependency` | one partition from a range of the parent | `union` | no |
| Many-to-one (custom `NarrowDependency`) | a fixed group of parent partitions | `coalesce(n)` without shuffle | no |
| `ShuffleDependency` | potentially every parent partition | `groupByKey`, `reduceByKey`, `join` on unaligned inputs, `repartition` | yes |

A `ShuffleDependency` carries everything the shuffle needs: the `Partitioner` (how many reduce partitions and which key goes where), the serializer, an optional `Aggregator` for map-side combining, a key ordering if the reduce side must sort, and a shuffle id that names the files on disk.

**`coalesce` is narrow.** `CoalescedRDD` groups several parent partitions into one child partition, preferring partitions that sit on the same host, so no data moves across the network. `coalesce(n, shuffle=True)`, which is what `repartition` calls, inserts a `ShuffleDependency` instead. That is why `coalesce` is the cheap way to reduce partitions and the way to merge small output files, while `repartition` is the way to rebalance.

**How a task reads the graph.** A task calls `iterator(partition)` on the last RDD of its stage. That method does one of three things:

1. If the RDD has a storage level, it goes through the BlockManager's `getOrElseUpdate`: return the cached block, or compute it and store it while iterating (`getOrCompute` in the RDD class).
2. If the RDD was checkpointed, `computeOrReadCheckpoint` reads the checkpoint files.
3. Otherwise it calls `compute(partition)`, which for a `MapPartitionsRDD` calls `iterator` on its parent and wraps the result with your function.

The result is a chain of nested iterators. The request travels down to the source; then records travel back up one at a time through every function. Nothing is materialized between `map`, `filter` and `map` in the same stage. This is **pull-based pipelining**: the consumer at the end of the chain drives the work, and memory use per record stays flat. Only a `ShuffleDependency` forces data to be written out, because the next stage needs records from all map tasks.

[[fig:core_pipeline]]

```python
rdd = (sc.parallelize(range(1_000_000), 8)
         .map(lambda x: (x % 100, 1))
         .reduceByKey(lambda a, b: a + b)
         .mapValues(lambda v: v * 2))
print(rdd.toDebugString().decode())
# (8) PythonRDD[5] at RDD at PythonRDD.scala:59 []
#  |  MapPartitionsRDD[4] at mapPartitions at PythonRDD.scala:197 []
#  |  ShuffledRDD[3] at partitionBy at ... []
#  +-(8) PairwiseRDD[2] at reduceByKey at ... []
#     |  PythonRDD[1] at reduceByKey at ... []
#     |  ParallelCollectionRDD[0] at readRDDFromFile at PythonRDD.scala:326 []
```

On Spark 4.3.0 each indentation step marks a shuffle dependency (the `+-` line), and the number in parentheses is the partition count of that stage's RDDs. Everything below the `+-` line runs in the map stage; everything above it runs after the shuffle. PySpark adds `PythonRDD` and `PairwiseRDD` wrappers because the Python functions run in separate worker processes.

**How the classic pair operations are built.** Knowing the composition lets you predict shuffles without running anything.

| Operation | Built from | Shuffle? |
|---|---|---|
| `join` | `cogroup`, then a per-key cross product of the two value lists | only for parents that do not share the partitioner |
| `cogroup` | `CoGroupedRDD`: narrow dependency on a parent with the same partitioner, shuffle dependency on the others | per parent |
| `distinct` | `map(x => (x, null))`, `reduceByKey`, then `map(_._1)` | yes, with map-side combine |
| `intersection` | cogroup of both sides, keep keys with values on both | yes |
| `sortByKey` | `RangePartitioner` plus a shuffle, then a sort inside each partition | yes, plus a sampling job |
| `cartesian` | `CartesianRDD`: m x n child partitions, each pairing one partition from each parent | no shuffle, but every pair of partitions is read |

**Partitioner-aware operations skip shuffles.** If both inputs of `join` or `cogroup` already share the same partitioner (for example both went through `partitionBy(100)` with the same `HashPartitioner`), the dependency on each is narrow and no data moves. `mapValues` and `filter` keep the partitioner; `map` drops it because it could change the keys. So after a `partitionBy`, use `mapValues` rather than `map` if later joins should stay shuffle-free.

> **Pitfall:** `groupByKey` has no map-side combine (`mapSideCombine = false`). Combining would not shrink anything, because every value is kept, and it would put every value into a map-side hash table and add GC pressure. So `groupByKey` ships every record and gathers the values per key into a `CompactBuffer` on the reduce side. Prefer `reduceByKey`, `aggregateByKey` or `combineByKey`, which combine on the map side first.

::: deeper
**The sampling job behind `sortByKey`.** A `RangePartitioner` must pick boundaries so that every range holds roughly the same number of records, and it cannot know the key distribution without looking. Its constructor therefore runs a small job: it samples a bounded number of keys per partition (reservoir sampling), collects the sketches on the driver, derives the boundaries, and, if a partition looks skewed, samples that partition again. The consequence is visible in the UI: a global sort launches one or more small jobs *before* the sort job itself. The same happens for a DataFrame `orderBy`, which uses range partitioning.

```python
sc.setJobGroup("g1", "sort")
r = sc.parallelize([(i % 50, i) for i in range(1000)], 4).sortByKey()
print(sc.statusTracker().getJobIdsForGroup("g1"))   # [3, 2]: two sampling jobs, no action yet
r.count()
print(sc.statusTracker().getJobIdsForGroup("g1"))   # [4, 3, 2]: the count is the third job
```

`sortByKey` is a transformation, but building it already ran two jobs on this data, so it is not fully lazy.

**Why the old `toDebugString` shows less than the UI.** `toDebugString` prints only the RDD lineage. It does not show cached state of other jobs, skipped stages or broadcast variables; use the UI's DAG visualization for those.

**`CartesianRDD` cost.** With m partitions on one side and n on the other, a cartesian product has m x n tasks, and each task re-reads a whole parent partition on each side. Cache the smaller side, or avoid the product with a broadcast join.

**Memory behaviour of the chain.** Because records stream through nested iterators, the only places memory grows in a stage are the endpoints: a cache that stores the partition, a sorter or aggregation map that must see all records of the partition, and the buffers of the shuffle writer. Operators that call `toList` or `mkString` inside `mapPartitions` break the streaming property and produce the classic "one huge partition" out-of-memory error.

> **Interview:** "Why is a chain of ten `map` and `filter` calls no slower than one?" A strong answer: they are all narrow dependencies, so Spark composes ten iterators inside one task. Each record is pulled through all ten functions in turn, nothing is written between them, and there is no scheduling cost per step. Cost scales with the work in the functions, not with their count, and only a shuffle dependency adds a stage, a disk write and a network read. In PySpark the extra cost is serialization between the JVM and the Python worker, which is paid once per stage rather than once per call when the functions are chained in the same worker.
:::

::: check
?? What are the three kinds of narrow dependency, and which operations create each?
One-to-one (`map`, `filter`, `mapPartitions`), range (`union`) and many-to-one (`coalesce` without a shuffle). All three are pipelined inside a stage.

?? What does `iterator()` do when the RDD is cached, checkpointed or neither?
Cached: `getOrElseUpdate` returns the block or computes and stores it. Checkpointed: the checkpoint files are read. Neither: `compute` runs, which calls `iterator` on the parent.

?? Why does `sortByKey` launch jobs before the sort, and why does `groupByKey` not combine on the map side?
`RangePartitioner` samples keys to choose balanced boundaries. `groupByKey` keeps every value, so combining would save nothing and only add GC pressure.
:::

::: resources
- Docs: [The Internals of Spark Core: Dependency](https://books.japila.pl/apache-spark-internals/rdd/Dependency/) · NarrowDependency, ShuffleDependency
- Docs: [The Internals of Spark Core: RDD](https://books.japila.pl/apache-spark-internals/rdd/) · RDD classes, partitioners, checkpointing
- Docs: [RDD programming guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · official
- Book: [SparkInternals ch. 2: Job logical plan](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/2-JobLogicalPlan.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · the original lineage and dependency design
:::

### Job submission: from `runJob` to `TaskRunner`

::: plain
Picture a restaurant. The waiter (your code) hands one order slip to the kitchen manager (`DAGScheduler`) and then waits. The manager reads the slip, splits it into courses that must come out in order (stages), and writes one ticket per plate (tasks). A dispatcher (`TaskSchedulerImpl`) watches which cooks (cores) are free and gives each ticket to the nearest cook who has the right ingredients. Cooks finish plates and call back; every callback goes onto the manager's single spike of paper, handled one at a time.
:::

Every action ends in `SparkContext.runJob`. The steps below are the whole path; the figure at the top of this section shows the same path.

**On the driver**

1. **`runJob` and the event loop.** `runJob` calls `DAGScheduler.submitJob`, which posts a `JobSubmitted` event to the DAGScheduler's event loop. That loop is a single thread that handles every scheduling event in order: job submitted, task completed, executor lost, stage failed. The calling thread waits on a `JobWaiter` until every result partition has arrived. Because one thread owns all scheduling state, the DAGScheduler needs no locks for it, and it also means that any slow handler delays every job.
2. **Stages.** Walking back from the final RDD, the DAGScheduler creates a `ShuffleMapStage` for each `ShuffleDependency` and a `ResultStage` for the action. Shuffle map stages are looked up by shuffle id and **reused across jobs**.
3. **`submitStage`.** A stage is submitted only when all its parent stages have their output. Otherwise `submitStage` recursively submits the missing parents first and parks the child as waiting.
4. **`submitMissingTasks`.** It serializes the stage's RDD and function (or, for a shuffle map stage, the RDD and its `ShuffleDependency`) once, and **broadcasts** the bytes as the *task binary*. Then it creates one `ShuffleMapTask` or `ResultTask` per missing partition. Each task carries only its partition, preferred locations and a reference to the broadcast.
5. **`TaskSchedulerImpl`.** It wraps the tasks in a `TaskSet` and a `TaskSetManager`. The manager owns locality-aware task selection, retries (`spark.task.maxFailures`, default 4) and speculation. TaskSetManagers hang in a tree of pools ordered FIFO or FAIR.
6. **`CoarseGrainedSchedulerBackend`.** It tracks free cores per executor. When cores free up, or new tasks arrive, it makes *resource offers*; `TaskSchedulerImpl` answers with task descriptions chosen by locality level (process-local, node-local, rack-local, any), and the backend sends one `LaunchTask` message per task to the right executor.

**On the executor**

7. **`CoarseGrainedExecutorBackend`** receives `LaunchTask` and calls `Executor.launchTask`, which runs a `TaskRunner` on a cached thread pool.
8. **`TaskRunner`** deserializes the task and fetches the broadcast task binary, runs it, serializes the result, and sends a status update that carries metrics and accumulator updates back to the driver. That update lands on the DAGScheduler's loop as a completion event.

[[fig:core_events]]

**Skipped stages are free caching.** Shuffle map stages are keyed by shuffle id and their output stays registered in the `MapOutputTracker`. A second action over the same lineage therefore finds the parent stage already complete and does not run it. On Spark 4.3.0 a second `count()` on a `reduceByKey` result shows the shuffle map stage with 4 tasks, 0 of them run this time, and only the result stage executes. The UI shows such stages as *skipped*. This is why `df.count()` followed by a write can be faster the second time even without `cache()`. It also explains why shuffle files stay on disk as long as the driver holds a reference to that lineage (see [Storage, memory and cleanup](#core)).

**Task results.** A result travels one of two ways, decided by size:

| Result size per task | What happens |
|---|---|
| up to `spark.task.maxDirectResultSize` (default 1 MB), also capped by `spark.rpc.message.maxSize` (default 128 MiB) | sent inside the status update as a direct result |
| larger | stored in the executor's BlockManager; only a pointer is sent, and the driver's `TaskResultGetter` fetches the block |
| total of all task results of a job above `spark.driver.maxResultSize` (default 1 GB) | the job is aborted with "Total size of serialized results ... is bigger than spark.driver.maxResultSize" |

> **Pitfall:** `collect()` on a large DataFrame fails on `spark.driver.maxResultSize` before it fails on driver heap. Raising the limit hides the problem; write the result to storage or aggregate further instead.

**Fair scheduler pools.** Inside one application, jobs submitted from different threads queue FIFO by default: a long job at the head can starve a short one behind it. With `spark.scheduler.mode=FAIR`, `TaskSetManager`s sit in named pools that share executors.

```python
spark = (SparkSession.builder
         .config("spark.scheduler.mode", "FAIR")
         .config("spark.scheduler.allocation.file", "/path/fairscheduler.xml")
         .getOrCreate())
sc = spark.sparkContext
sc.setLocalProperty("spark.scheduler.pool", "dashboards")   # per thread
spark.range(100).count()                                    # runs in pool "dashboards"
sc.setLocalProperty("spark.scheduler.pool", None)
```

The allocation file declares each pool, for example `<pool name="dashboards"><schedulingMode>FAIR</schedulingMode><weight>2</weight><minShare>2</minShare></pool>`. The FAIR comparator first serves pools that are below their `minShare`, then divides the rest in proportion to `weight`. Pool selection is a thread-local property, so notebook servers, API services built on one `SparkSession` and applications with several streaming queries must set it in each worker thread.

**Two driver-side guards.**

- **`OutputCommitCoordinator`** authorizes exactly one task attempt per partition to commit its output files, so a speculative copy and the original, or a retry after a lost executor, cannot both commit and duplicate data.
- **`HeartbeatReceiver`** expects a heartbeat from every executor every `spark.executor.heartbeatInterval` (default 10 s). After `spark.network.timeout` (default 120 s) without one, the executor is declared lost and its tasks are rescheduled. Long GC pauses are the usual reason a healthy-looking executor is marked lost.

::: deeper
**Event ordering and stage failure.** Task completion is not handled on the executor thread. Each `StatusUpdate` becomes a `CompletionEvent` on the DAGScheduler loop. For a `ShuffleMapTask`, the handler registers the `MapStatus` with the `MapOutputTracker`; when all partitions of the stage have registered, the stage is marked finished and any waiting child stages are submitted. For a `FetchFailed` result, the handler marks the map stage for resubmission, unregisters that executor's outputs, and the reduce stage is retried later. Stage retries are bounded by `spark.stage.maxConsecutiveAttempts` (default 4), which is separate from `spark.task.maxFailures`.

**Locality waits.** `TaskSetManager` prefers process-local, then node-local, then rack-local placements, and waits `spark.locality.wait` (3 s by default) at each level before relaxing. A job whose stage page shows many tasks at "ANY" locality with long scheduler delay usually has data on hosts that have no free cores.

**Task binary size.** The broadcast task binary contains the serialized closure. A closure that accidentally captures a large object (a big lookup dictionary, a whole class instance) inflates every stage's broadcast and slows job start. A warning about a task binary of a very large size in the driver log is the signal.

**Speculation.** With `spark.speculation=true`, `TaskSetManager` re-launches tasks that run much slower than the median of finished ones, once a quantile of the stage has completed. Both copies run; the first to finish wins and the other is killed. `OutputCommitCoordinator` is what keeps this safe for file output. Speculation does not help with data skew, because the copy gets the same large partition.

> **Interview:** "Walk me through what happens when I call `df.count()`." A strong two-minute answer: Catalyst produces a physical plan whose `execute()` builds an RDD graph. `runJob` hands it to the DAGScheduler, which cuts stages at shuffle dependencies, broadcasts each stage's task binary and creates one task per partition. The task scheduler offers tasks to free cores with locality preference, and executors run them as `TaskRunner`s. The map stage writes shuffle files and reports `MapStatus` sizes; the next stage fetches blocks and produces partial counts that come back as direct results, and the driver sums them. Then offer to go deeper on whichever step the interviewer picks.
:::

::: check
?? What is the task binary, and why is it broadcast?
The serialized RDD and function for a stage. It is serialized once per stage and broadcast so each task carries only its partition and a reference instead of a copy of the closure.

?? Why does a second action on the same lineage sometimes run faster without `cache()`?
Its shuffle map stages are reused: the output is still registered in the `MapOutputTracker`, so those stages are skipped and only the stages after the last shuffle run.

?? What happens if one task returns 5 MB, and if all results of a job add up to 3 GB?
The 5 MB result exceeds the 1 MB direct limit, so it is stored in the executor's BlockManager and fetched by the driver. A 3 GB total exceeds `spark.driver.maxResultSize` (1 GB) and aborts the job.
:::

::: resources
- Docs: [The Internals of Spark Core: DAGScheduler](https://books.japila.pl/apache-spark-internals/scheduler/DAGScheduler/) · stages, events, submission
- Docs: [The Internals of Spark Core: TaskSetManager](https://books.japila.pl/apache-spark-internals/scheduler/TaskSetManager/) · locality, retries, speculation
- Docs: [The Internals of Spark Core: CoarseGrainedSchedulerBackend](https://books.japila.pl/apache-spark-internals/scheduler/CoarseGrainedSchedulerBackend/) · resource offers and LaunchTask
- Docs: [The Internals of Spark Core: TaskRunner](https://books.japila.pl/apache-spark-internals/executor/TaskRunner/) · the executor side
- Docs: [Job scheduling: scheduling within an application](https://spark.apache.org/docs/latest/job-scheduling.html#scheduling-within-an-application) · official, fair pools
- Book: [SparkInternals ch. 3: Job physical plan](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/3-JobPhysicalPlan.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Book: [SparkInternals ch. 5: Architecture](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/5-Architecture.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Blog: [Spark Internals stories: From one action to many tasks](https://vinodkc.github.io/sparklearning/scheduler/from_action_to_tasks.html) · Vinod KC
- Blog: [Spark Internals stories: Scheduling pools and fair sharing](https://vinodkc.github.io/sparklearning/scheduler/scheduling_pools_and_fair_sharing.html) · Vinod KC
:::

## Shuffle, storage and memory

A shuffle is where Spark's pipelined, in-memory picture meets disks and networks, and it is where most of the interesting classes live. The first topic here follows records through the map-side writers, the in-memory aggregation structures and the reduce-side readers. The second topic covers the services that sit under them: block storage, the memory managers, checkpoints and the cleaner that deletes files.

This section stays at the level of "which class does what". For the files a shuffle leaves on disk, push-based shuffle, external shuffle services and tuning, see [Shuffle internals](#shuffle); for the memory regions and their configs, see [Memory management](#memory).

### Shuffle machinery: writers, maps and fetchers

::: plain
Imagine a mail room. In the oldest design, each clerk filled one envelope per destination and left every envelope on the shelf: with 1,000 clerks and 1,000 destinations, a million envelopes. The modern design gives each clerk one long tape with all destinations in order, plus a small index card saying where each destination's section starts. There are three ways to fill the tape: write straight into per-destination piles and glue them together (few destinations), pack sealed parcels and sort only the address labels (most cases), or combine the contents first and then sort (when the clerk can merge entries). Receivers read their section of every tape.
:::

**From hash shuffle to sort shuffle.** The early design wrote one file per (map task, reduce partition) pair, so 1,000 x 1,000 tasks gave a million files and filesystems and file handles collapsed. A consolidation option let tasks that ran back to back on the same core append to a shared group of files, but file counts still grew with cores times reducers. The design was replaced by sort-based shuffle, in which each map task writes **one data file and one index file**. On Spark 4.3.0 the consolidation setting no longer exists. Older material, including JerryLead's book, describes the historical write path; the ideas about aggregation and fetch still hold.

**Which writer runs.** `SortShuffleManager.registerShuffle` chooses a handle once per shuffle, and the handle decides the writer:

[[fig:shuffleWriters]]

| Condition | Writer | How it works |
|---|---|---|
| No map-side combine and at most `spark.shuffle.sort.bypassMergeThreshold` (default 200) reduce partitions | `BypassMergeSortShuffleWriter` | One temporary file per reduce partition, each record written straight to its file, files concatenated at the end. No sort, but one open file and buffer per partition per task. |
| No map-side combine, a serializer that supports relocation of serialized records, at most 16,777,216 partitions | `UnsafeShuffleWriter` | Each record is serialized once into memory pages. Only 8-byte pointers (partition id plus page address) are sorted, by radix sort unless `spark.shuffle.sort.useRadixSort` is false. Records are never deserialized while sorting. |
| Everything else | `SortShuffleWriter` with an `ExternalSorter` | Records go into a map (when combining) or buffer, are sorted by partition id and optionally key, spilled when memory is short, and merged into one file. |

DataFrame shuffles never combine inside the shuffle (aggregation is done by the `HashAggregate` operators before and after the exchange) and use `UnsafeRowSerializer`, which supports relocation. So DataFrame shuffles use the bypass writer up to 200 partitions and `UnsafeShuffleWriter` above that. `SortShuffleWriter` with combining is mostly an RDD-API path such as `reduceByKey`.

**Aggregating in memory and spilling.** RDD aggregations are built on `AppendOnlyMap`, an open-addressing hash table with quadratic probing that stores keys and values side by side in one array and doubles when it reaches 70% load. Updates are combined in place, so `reduceByKey` keeps exactly one value per key. In `ExternalSorter`, the same structure is wrapped as `PartitionedAppendOnlyMap` (when there is an aggregator) or `PartitionedPairBuffer` (when there is not), so entries are keyed by partition id as well.

[[fig:appendMap]]

The `Spillable` base class decides when to spill. After every 32 inserted records it compares the collection's estimated size with its current threshold, which starts at 5 MB (`spark.shuffle.spill.initialMemoryThreshold`). If the size is above the threshold it asks the task's memory manager for more execution memory, and spills only when it cannot get enough. A spill sorts the current contents (by key hash or partition id) and writes them to a temporary file. At the end `ExternalAppendOnlyMap` merges the in-memory map and all spill files with a min-heap, combining values for equal keys; `ExternalSorter` does the same ordered by partition id and key.

> **Tip:** "Spill (Memory)" on the stage page is the in-memory size of the data that was spilled, and "Spill (Disk)" is its serialized size on disk. Large spill means each task's share of execution memory is too small for its partition: use more partitions, fewer cores per executor, or more memory.

**The reduce side.** Four pieces cooperate:

- **`MapOutputTracker`.** Each map task finishes by reporting a `MapStatus`: where its output lives and the size of every reduce block. With more than 2,000 reduce partitions (`spark.shuffle.minNumPartitionsToHighlyCompress`), Spark stores a `HighlyCompressedMapStatus` to save driver memory: the average size of non-empty blocks, a bitmap of empty blocks, and exact sizes only for blocks above `spark.shuffle.accurateBlockThreshold` (default 100 MB). AQE's coalescing and skew detection use these sizes, which is why the exact-size threshold exists: an average would hide a skewed block.
- **`ShuffleBlockFetcherIterator`.** It splits the blocks of a reduce task into local, host-local and remote. Local blocks are read directly from disk. Remote blocks are requested in batches of about `spark.reducer.maxSizeInFlight / 5` (default 48 MB, so about 9.6 MB per request), which lets a reducer pull from roughly five hosts in parallel. Blocks larger than `spark.network.maxRemoteBlockSizeFetchToMem` are streamed to disk instead of memory, which stops one huge skewed block from causing an out-of-memory error.
- **`BlockStoreShuffleReader`.** For RDD shuffles it combines fetched records with an `ExternalAppendOnlyMap` when there is an aggregator and sorts them with an `ExternalSorter` when a key ordering is required. SQL shuffles skip this: `HashAggregate` and `Sort` operate on `UnsafeRow`s after the exchange.
- **Fetch failures.** A reducer that cannot fetch a block throws `FetchFailedException`. This is not an ordinary task failure: the `DAGScheduler` unregisters the lost map outputs, re-runs the parent `ShuffleMapStage` for the missing partitions, and then retries the reduce stage.

**Spark compared with Hadoop MapReduce.** MapReduce sorts the map output before combining it and merge-sorts on the reduce side, then calls `reduce` once per key with all values. Spark aggregates incrementally in hash maps as records arrive, which is why aggregation functions must be associative and commutative. Sort-based shuffle sorts by partition id, and by key only when the operation needs ordering.

::: deeper
**Why 200 is the bypass limit.** The bypass writer holds one open file and one buffer (`spark.shuffle.file.buffer`, default 32 KB) per reduce partition for each running map task. With 200 partitions and 8 tasks per executor that is 1,600 open files; with 5,000 partitions it would be 40,000. The limit is a compromise between skipping the sort for small fan-outs and protecting file handles.

**Why `UnsafeShuffleWriter` needs relocatable serialization.** It sorts pointers, not objects, and moves serialized bytes around when merging spills. That is only valid if the serialized form of one record does not depend on the records before it. `KryoSerializer` supports this when its auto-reset is on, `JavaSerializer` does not, and `UnsafeRowSerializer` always does. It also cannot combine, because combining needs deserialized values.

**Map-side combine versus not.** `reduceByKey` shrinks the data before it crosses the network: if a map task sees a key 10,000 times, one record is sent. `groupByKey` sends all 10,000. Combine only helps when keys repeat inside one partition. For high-cardinality keys, map-side combine adds hash-table cost for no reduction, and the aggregation hash map is the part that spills.

**What a fetch failure looks like in practice.** In the UI a stage shows "failed" with `FetchFailed(BlockManagerId ...)` as the reason, then the parent stage appears again as a new attempt with only the lost tasks. Causes: an executor was lost (OOM, preemption, node failure) and took its shuffle files with it, a disk filled, or the network timed out under load. Mitigations are an external shuffle service or shuffle tracking with decommissioning, covered in [Shuffle internals](#shuffle), and fewer, larger executors on flaky hosts.

**Map output sizes drive AQE.** Adaptive query execution reads the size of every reduce block from the registered map statuses after the map stage completes. Coalescing small partitions, splitting skewed ones and switching a sort-merge join to a broadcast join all rest on these numbers. See [Adaptive Query Execution (AQE)](#aqe).

> **Interview:** "Why does `reduceByKey` beat `groupByKey` followed by a sum?" A strong answer: `reduceByKey` sets an `Aggregator` on the `ShuffleDependency`, so `SortShuffleWriter` combines values per key in an `ExternalSorter` before writing, and the reducer merges partial results in an `ExternalAppendOnlyMap`. `groupByKey` sets no map-side combine, so every record is serialized, written, fetched and held in a `CompactBuffer`, and one hot key can overflow memory. In DataFrames the question disappears, because `groupBy().agg()` already does partial aggregation in `HashAggregate` before the exchange.
:::

::: check
?? Which shuffle writer does a DataFrame `groupBy` use with 1,000 shuffle partitions, and why?
`UnsafeShuffleWriter`. The shuffle itself does no combining (`HashAggregate` does), the `UnsafeRow` serializer supports relocation, and 1,000 is above the 200 bypass threshold.

?? When does an aggregation map spill to disk?
Every 32 records it compares its estimated size with a threshold (initially 5 MB). Above it, it requests more execution memory and spills a sorted run only if it cannot get enough.

?? What is `HighlyCompressedMapStatus`, and why does `spark.shuffle.accurateBlockThreshold` exist?
With more than 2,000 reduce partitions, a map status stores only the average block size plus exact sizes for blocks above the threshold (100 MB), so skewed blocks stay visible to AQE.
:::

::: resources
- Docs: [The Internals of Spark Core: SortShuffleManager](https://books.japila.pl/apache-spark-internals/shuffle/SortShuffleManager/) · writer selection
- Docs: [The Internals of Spark Core: ExternalSorter](https://books.japila.pl/apache-spark-internals/shuffle/ExternalSorter/) · spills and merge
- Docs: [The Internals of Spark Core: ExternalAppendOnlyMap](https://books.japila.pl/apache-spark-internals/shuffle/ExternalAppendOnlyMap/) · spillable aggregation map
- Docs: [The Internals of Spark Core: ShuffleBlockFetcherIterator](https://books.japila.pl/apache-spark-internals/storage/ShuffleBlockFetcherIterator/) · the fetch path
- Docs: [The Internals of Spark Core: MapStatus](https://books.japila.pl/apache-spark-internals/scheduler/MapStatus/) · block sizes the driver keeps
- Repo: [SortShuffleManager.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/shuffle/sort/SortShuffleManager.scala) · source: writer selection rules
- Book: [SparkInternals ch. 4: Shuffle details](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/4-shuffleDetails.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed; the hash shuffle write path is historical
- Blog: [Spark Internals stories: The journey of a shuffle record](https://vinodkc.github.io/sparklearning/shuffle/journey_of_a_shuffle_record.html) · Vinod KC
:::

### Storage, memory and cleanup classes

::: plain
Each executor is a small warehouse with a front office. `SparkEnv` is the front office's directory of services. The `BlockManager` is the warehouse clerk: everything stored is a numbered box, in the fast shelves (memory) or the basement (disk). The memory manager is the floor manager who decides how much shelf space goes to cooking (execution) and how much to storage, and who splits the cooking space fairly between the cooks working right now. A janitor (`ContextCleaner`) throws out boxes only after the driver has forgotten them and the driver's own garbage collection has noticed.
:::

**`SparkEnv`** is the per-JVM registry. The driver and every executor hold one, containing the `RpcEnv`, serializers, `BlockManager`, `MapOutputTracker`, `ShuffleManager`, `MemoryManager`, broadcast manager and metrics system. Most internal components reach each other through it.

**The BlockManager family.** Each JVM has a `BlockManager` with a `MemoryStore` and a `DiskStore` (files under `spark.local.dir`, organized by `DiskBlockManager`), and serves blocks to other executors over the same Netty transport as RPC. The driver's `BlockManagerMaster` knows which executor holds which block. Block ids name their content:

| Block id | Holds |
|---|---|
| `rdd_7_3` | partition 3 of cached RDD 7 |
| `shuffle_2_15_7` | the block for reduce partition 7 written by map task 15 of shuffle 2 (on disk, a byte range of `shuffle_2_15_0.data` found through its `.index` file) |
| `broadcast_4_piece0` | first piece of broadcast 4 |
| `taskresult_123` | an indirect task result waiting for the driver |

**The cache read path.** `RDD.iterator` calls `BlockManager.getOrElseUpdate`. On a hit, the block is read from memory, local disk or another executor. On a miss, the partition is computed and stored at the RDD's storage level while it is iterated. The old separate `CacheManager` class is gone from Spark 4.3.0; the logic lives in the BlockManager.

**Cache eviction never evicts the RDD being cached.** When the `MemoryStore` needs room it evicts blocks in least-recently-used order, but never blocks of the same RDD it is currently storing, to avoid thrashing (evicting partition 1 to store partition 2 and then recomputing partition 1). Partitions that still do not fit are recomputed on next use (`MEMORY_ONLY`) or written to local disk (`MEMORY_AND_DISK`).

**Memory managers.** `UnifiedMemoryManager` splits the unified region (`spark.memory.fraction` of the heap after the reserved part) between execution and storage. Execution may evict cached blocks down to the floor set by `spark.memory.storageFraction`; storage cannot evict execution memory. Inside a task, `TaskMemoryManager` hands out **pages** to `MemoryConsumer`s (sorters, hash maps, the shuffle writer) and asks other consumers of the same task to spill when it cannot satisfy a request.

[[fig:core_memory]]

**Fair share between running tasks.** With N tasks active in an executor, each task can grow to at most 1/N of the execution pool, and is guaranteed at least 1/(2N) before it must wait or spill. Doubling executor cores halves the memory each task can count on. This is the precise reason for the common advice "use fewer cores per executor if tasks spill or run out of memory".

**Tungsten pages.** A 64-bit address packs a 13-bit page number and a 51-bit offset, so a task can address up to 8,192 pages. Pages are `long` arrays on-heap or raw memory off-heap (`spark.memory.offHeap.enabled`). `BytesToBytesMap` (hash aggregation and hash joins) and `UnsafeExternalSorter` (sorting) are built on these pages. See [Tungsten, code generation and columnar execution](#tungsten).

**Checkpoint flow.** `rdd.checkpoint()` only marks the RDD. After the next job on it finishes, Spark launches a **separate job** that recomputes the RDD and writes it to the checkpoint directory, then replaces the lineage with a `ReliableCheckpointRDD`. Without `cache()` first, the RDD is computed twice. `DataFrame.checkpoint()` is eager by default (`eager=True`), so it runs that job immediately. `localCheckpoint()` writes to executor storage instead and does not survive executor loss.

| | `persist(DISK_ONLY)` | `checkpoint()` |
|---|---|---|
| Where | executor BlockManager, local disk | reliable storage (HDFS, S3-compatible store) |
| Lineage | kept, used for recomputation | cut |
| Survives executor loss | no | yes |
| Survives the application | no | yes, but Spark does not reuse it in another application |
| Cost | write during first compute | one extra job to recompute and write |

**`ContextCleaner`.** The driver keeps weak references to RDDs, shuffle dependencies, broadcasts and accumulators. When your code drops a reference and the driver JVM garbage-collects the object, the cleaner queues a clean task and tells the executors to delete the cached blocks, shuffle files and broadcast pieces. Because that depends on driver GC, and a driver with a big heap may rarely collect, Spark forces a driver GC every `spark.cleaner.periodicGC.interval` (default 30 minutes).

> **Example:** A long-running service or streaming application fills executor disks with shuffle files even though old jobs finished hours ago. Cause: shuffle files are removed only after the driver garbage-collects the shuffle reference, and something (a cached DataFrame, a list of results, a listener) still holds it. Fixes: drop references to old DataFrames, lower `spark.cleaner.periodicGC.interval`, or restart the application on a schedule.

::: deeper
**Why execution beats storage.** Evicting a cached block costs a recompute at worst, while failing an execution request fails or spills a task. The asymmetry is deliberate. The practical effect is that a cached dataset can be partly evicted while a heavy shuffle runs, and the Storage tab then shows a fraction cached below 100%.

**How `TaskMemoryManager` forces spills.** When a consumer asks for memory and the pool is short, the manager first tries to take from consumers that have already used more than they need, spilling the smallest consumer that frees enough, and spills the requester itself last. This is why a task that holds two big structures (a sorter and a hash map) can spill one because of the other.

**Off-heap and page tables.** With off-heap memory enabled, pages come from `Unsafe.allocateMemory` and bypass GC. The 13-bit page table is per task, so the 8,192-page limit is per task, not per executor. Page size defaults to a power of two derived from executor memory and cores.

**What a `FetchFailed` after a cleanup means.** If the driver cleaned a shuffle that a later action still needs (for instance through a stale reference reconstructed from lineage), the stage is recomputed from the start rather than failing. The cleaner affects cost, never correctness.

**Checkpoint directory hygiene.** Reliable checkpoint files are deleted by the cleaner only when `spark.cleaner.referenceTracking.cleanCheckpoints` is true; its default is false, so checkpoint folders usually need an external cleanup policy. Iterative algorithms (graph processing, long streaming lineages) checkpoint to cut lineage and stop the DAG from growing without bound.

> **Interview:** "A job caches a 40 GB DataFrame but the Storage tab shows only 60% cached, and tasks also spill. What is happening and what do you change?" A strong answer: execution and storage share the unified region and execution can evict cache, so a shuffle-heavy stage reclaimed shelf space; the uncached partitions are recomputed or read from disk. Check the storage level (use `MEMORY_AND_DISK` rather than relying on recompute), reduce cores per executor so each task's 1/N share grows, raise executor memory or partition count, and cache only what is read more than once.
:::

::: check
?? With 8 tasks running in an executor, how much execution memory can one task count on?
At least 1/16 of the execution pool before it has to spill or wait, and at most 1/8.

?? Why can executor disks fill with shuffle files in a long-running application?
The `ContextCleaner` deletes them only after the driver JVM garbage-collects the shuffle reference. If something keeps a reference, or the driver rarely collects, files accumulate until the periodic GC (30 minutes by default) or longer.

?? Why should you `cache()` before `checkpoint()`, and how does a checkpoint differ from `persist(DISK_ONLY)`?
The checkpoint job recomputes the RDD, so without a cache it is computed twice. A checkpoint is written to reliable storage and cuts lineage; `DISK_ONLY` blocks live in executors, vanish with them and keep the lineage.
:::

::: resources
- Docs: [The Internals of Spark Core: SparkEnv](https://books.japila.pl/apache-spark-internals/SparkEnv/) · the per-JVM registry
- Docs: [The Internals of Spark Core: BlockManager](https://books.japila.pl/apache-spark-internals/storage/BlockManager/) · block storage
- Docs: [The Internals of Spark Core: UnifiedMemoryManager](https://books.japila.pl/apache-spark-internals/memory/UnifiedMemoryManager/) · execution and storage regions
- Docs: [The Internals of Spark Core: TaskMemoryManager](https://books.japila.pl/apache-spark-internals/memory/TaskMemoryManager/) · pages and consumers
- Docs: [The Internals of Spark Core: ContextCleaner](https://books.japila.pl/apache-spark-internals/core/ContextCleaner/) · when files and broadcasts are deleted
- Docs: [The Internals of Spark Core: RDD checkpointing](https://books.japila.pl/apache-spark-internals/rdd/checkpointing/) · reliable and local checkpoints
- Book: [SparkInternals ch. 6: Cache and checkpoint](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/6-CacheAndCheckpoint.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Blog: [Spark Internals stories: The two lives of Spark's memory](https://vinodkc.github.io/sparklearning/memory/unified_memory_and_block_manager.html) · Vinod KC
:::

## Shared state and the control plane

Tasks are supposed to be independent, but real jobs need a few things that cross task boundaries: a read-only value every task can see, counters that flow back to the driver, and the occasional stage that must run all its tasks at once. The fifth topic covers those. The sixth covers the plumbing that connects driver and executors and feeds the UI, event log and metrics.

### Broadcast, accumulators and special scheduling modes

::: plain
A broadcast variable is a reference book left in every office: one copy per office, not one per employee, and offices photocopy it from each other instead of queueing at the head office. An accumulator is a tally sheet each employee fills in privately and hands back at the end of the task; the head office adds the sheets. If an employee redoes a task, the sheet may be handed in twice, unless the head office controls which sheet counts.
:::

**TorrentBroadcast** is the only broadcast implementation in Spark 4.3.0 (the older HTTP-based one is gone). It works like BitTorrent:

[[fig:torrentBroadcast]]

1. The driver serializes and compresses the value (`spark.broadcast.compress`, on by default), cuts it into pieces of `spark.broadcast.blockSize` (default 4 MB) and stores the pieces in its `BlockManager`.
2. The first task on an executor that reads `.value` fetches the missing pieces in **random order**, from the driver or from any executor that already has them. Each piece received is reported to the `BlockManagerMaster`, so the next executor can fetch it from a peer.
3. The executor reassembles the value once and caches it, so every task on that executor shares one copy.

Broadcast goes to executors, not tasks. A variable captured in a closure is serialized into every task; a broadcast ships once per executor, and peer-to-peer fetching keeps the driver's network link from becoming the bottleneck at hundreds of executors.

**Broadcast joins use the same mechanism, through the driver.** `BroadcastExchangeExec` first **collects the small side to the driver** and builds a hashed relation there, then broadcasts it. A broadcast join therefore needs driver memory for the whole build side. A table that is mis-estimated as small (default `spark.sql.autoBroadcastJoinThreshold` is 10 MB) can cause driver out-of-memory errors, or a timeout against `spark.sql.broadcastTimeout` (300 seconds).

> **Pitfall:** You cannot broadcast an RDD or DataFrame directly. On Spark 4.3.0, `sc.broadcast(rdd)` raises a `PicklingError` wrapping `RDD_TRANSFORM_ONLY_VALID_ON_DRIVER`. Collect the small result to the driver first and broadcast that, or use a broadcast join hint.

**`AccumulatorV2` lifecycle.** Each task receives a fresh, reset copy (`copyAndReset`). Its updates travel back with the task's status update and the driver merges them. Spark guarantees that a task's update is applied once only for accumulators updated inside **actions** such as `foreach`. Inside transformations, a retried task, a speculative copy or a recomputed stage can apply its updates again.

```python
acc = sc.accumulator(0)
def f(x):
    acc.add(1)            # inside a transformation
    return x

m = sc.parallelize(range(100), 4).map(f)
m.count(); m.count()      # two actions, nothing cached: the map runs twice
print(acc.value)          # 200, although there are only 100 rows
```

The same counter updated inside `foreach` on 100 rows reads 100. Treat accumulators in transformations as approximate diagnostics; compute exact counts with an explicit aggregation.

**Barrier execution mode.** Distributed training needs all workers to start together and synchronize. `rdd.barrier().mapPartitions(f)` launches all tasks of the stage at the same time or not at all; `BarrierTaskContext.get().barrier()` blocks until every task reaches it; any task failure restarts the whole stage. It needs a free slot for every task at once and does not combine with dynamic allocation. TorchDistributor is built on it. `RDD.barrier` is documented in the PySpark API as added in 2.4.0.

```python
from pyspark import BarrierTaskContext

def train(it):
    ctx = BarrierTaskContext.get()
    peers = [i.address for i in ctx.getTaskInfos()]   # addresses of all tasks in the stage
    ctx.barrier()                                       # every task waits here
    yield (ctx.partitionId(), len(peers))

sc.parallelize(range(4), 4).barrier().mapPartitions(train).collect()
# [(0, 4), (1, 4), (2, 4), (3, 4)]  (order may vary)
```

**Stage-level scheduling.** A `ResourceProfile` attached with `rdd.withResources(profile)` lets one stage request different executor or task resources, such as GPUs for training after a CPU-only preparation stage. The PySpark API documents `withResources` as added in 3.1.0. It started on YARN and Kubernetes with dynamic allocation; later releases extended it to standalone mode and to task-only profiles that do not need dynamic allocation.

**Plugins.** `spark.plugins` loads `SparkPlugin` classes whose `DriverPlugin` and `ExecutorPlugin` start with the application and with each executor, for custom metrics, profiling agents and accelerators such as the RAPIDS GPU plugin.

::: deeper
**Why pieces are fetched in random order.** If every executor fetched piece 0 first, all of them would hit the driver for the same piece at the same time. Random order spreads requests across pieces, so peers quickly hold different pieces and can serve each other.

**Driver cost of a broadcast join.** The build side is collected as `UnsafeRow`s, turned into a `HashedRelation`, serialized and cut into pieces. The driver therefore holds the data at least twice at peak. Driver memory, not the 10 MB threshold alone, is the real limit; when AQE converts a sort-merge join to a broadcast join at runtime, it uses the actual size, which avoids estimation errors.

**Closure capture versus broadcast.** A Python function that references a 200 MB dictionary pickles it into the task binary for every stage that uses it, and warns about a large task. Broadcasting it once and referencing `.value` inside the function ships it once per executor. Python workers deserialize the broadcast once per worker process, so with many worker processes per executor memory use multiplies.

**Accumulator guarantees in detail.** For actions, the `DAGScheduler` applies a result task's accumulator updates only once per partition, even if a speculative duplicate also finishes. For shuffle map tasks, updates are applied once per stage attempt, so a stage that reruns because of a fetch failure counts again. Hence "exactly once" holds for actions only.

**Barrier failure modes.** If the cluster cannot offer enough slots, the job waits and fails after repeated checks (`spark.scheduler.barrier.maxConcurrentTasksCheck.interval`), with an error that the barrier stage requires more slots than available. `ctx.barrier()` also times out (`spark.barrier.sync.timeout`) if a task never arrives.

> **Interview:** "Your job counts bad rows with an accumulator but the number changes between runs. Why, and what do you do?" A strong answer: the update sits inside a transformation, so task retries, speculative copies and recomputed stages (for example a second action without a cache) apply it again. Either move the counting into an action, use `foreach`, or compute the bad-row count as a real aggregation (`filter(...).count()`) over a cached or materialized result. Accumulators are fine for rough diagnostics, not for numbers that must reconcile.
:::

::: check
?? How does `TorrentBroadcast` avoid making the driver a bottleneck?
The value is split into 4 MB pieces that executors fetch in random order from the driver or from peers that already hold them; each executor rebuilds the value once and shares it across its tasks.

?? Why can a broadcast join cause a driver out-of-memory error?
`BroadcastExchangeExec` collects the build side to the driver and builds the hashed relation there before broadcasting, so the whole small side must fit in driver memory.

?? When are accumulator updates applied exactly once, and what does barrier mode guarantee?
Exactly once only for updates inside actions. Barrier mode starts all tasks of a stage together, offers `barrier()` as a synchronization point and restarts the whole stage on any failure.
:::

::: resources
- Docs: [The Internals of Spark Core: TorrentBroadcast](https://books.japila.pl/apache-spark-internals/broadcast-variables/TorrentBroadcast/) · piece-wise peer fetch
- Docs: [The Internals of Spark Core: Accumulators](https://books.japila.pl/apache-spark-internals/accumulators/) · AccumulatorV2
- Docs: [The Internals of Spark Core: Barrier execution mode](https://books.japila.pl/apache-spark-internals/barrier-execution-mode/) · all-or-nothing stages
- Docs: [The Internals of Spark Core: Stage-level scheduling](https://books.japila.pl/apache-spark-internals/stage-level-scheduling/) · ResourceProfile
- Docs: [The Internals of Spark Core: Plugin framework](https://books.japila.pl/apache-spark-internals/plugins/) · DriverPlugin and ExecutorPlugin
- Docs: [Configuration: stage-level scheduling overview](https://spark.apache.org/docs/latest/configuration.html#stage-level-scheduling-overview) · official
- Book: [SparkInternals ch. 7: Broadcast](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/7-Broadcast.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed; HttpBroadcast is gone
- Blog: [Spark Internals stories: Broadcast variables and accumulators](https://vinodkc.github.io/sparklearning/broadcast/broadcast_variables_and_accumulators.html) · Vinod KC
:::

### Control plane: RPC, listeners and status

::: plain
The control plane is the company's internal phone and notice board system. Driver and executors phone each other through a switchboard (`RpcEnv`). Every important event (a job started, a task ended, an executor joined) is also pinned to a notice board that several readers watch at once: the web UI, the event-log writer, the auto-scaler. Each reader has its own in-tray with limited room. A slow reader only loses its own notices.
:::

**RPC.** Driver and executors communicate through named endpoints in an `RpcEnv` built on Netty: `DriverEndpoint`, `HeartbeatReceiver`, `BlockManagerMaster`, `MapOutputTracker`, `OutputCommitCoordinator`. The Akka transport that earlier releases used is gone; the same Netty transport carries shuffle and block transfers. Messages above `spark.rpc.message.maxSize` (128 MiB) are rejected, which is why large task results and map statuses travel as blocks.

**The listener bus.** Scheduler events are posted asynchronously to `LiveListenerBus`, which keeps several named queues, each with its own thread: `shared` (user listeners), `appStatus` (UI data), `executorManagement` (dynamic allocation) and `eventLog`. Each queue holds up to `spark.scheduler.listenerbus.eventqueue.capacity` events (default 10,000). The producer never blocks: if a listener is slow and its queue is full, new events for that queue are dropped. The symptoms are a UI that shows tasks still running after the job ended, missing executors, or an event log with gaps that breaks the History Server. Search the driver log for "Dropping event from queue".

[[fig:core_listener]]

**UI and REST API.** `AppStatusListener` maintains the in-memory `AppStatusStore` that backs both the web UI and the `/api/v1` REST API. The History Server builds the same store by replaying an application's event log through `ReplayListenerBus`. `spark.ui.retained*` settings and similar limits bound how much history the live store keeps.

**Metrics.** Components register metric sources (executor, JVM, shuffle, BlockManager, and others), and sinks export them: JMX, Graphite, CSV and `PrometheusServlet`, all configured through `metrics.properties` or `spark.metrics.conf.*` settings.

**A custom listener for job telemetry.** Register a JVM `SparkListener` with `spark.extraListeners` to collect per-stage task metrics, skew or spill into your own monitoring. It runs on the shared queue, so it must be fast; hand work to your own thread if it does I/O.

**`spark-submit` and `SparkLauncher`.** `spark-submit` resolves the main class or Python file, the master and the deploy mode, then starts the driver locally (client mode) or asks the cluster manager to start it (cluster mode). `SparkLauncher`, in the `spark-launcher` module, does the same from code for services that launch and monitor Spark applications. See [Deployment and cluster managers](#deploy).

::: deeper
**Which events matter for debugging.** `SparkListenerJobStart`, `StageCompleted`, `TaskEnd` (with `TaskMetrics`: run time, GC time, spill, shuffle bytes, peak execution memory), `ExecutorAdded` and `ExecutorRemoved`, `BlockManagerAdded` and `SQLExecutionStart`. The SQL UI and `ExecutionListener` hooks use the same bus.

**Why the bus drops rather than blocks.** Blocking the DAGScheduler's event loop on a slow UI consumer would stall every job. The design trades completeness of monitoring data for scheduling throughput. A larger capacity only delays the problem; the fix is a faster listener, a lower event rate (fewer tiny tasks) or fewer registered listeners.

**Heartbeats and the status path.** Executors send heartbeats with accumulator and executor metrics every `spark.executor.heartbeatInterval`. The `HeartbeatReceiver` uses them for liveness, and the same payload feeds the UI's live task metrics. Raising `spark.network.timeout` hides a real GC problem; look at GC time in the executors page first.

**Event log cost.** `spark.eventLog.enabled=true` writes every event as JSON. Very large jobs with hundreds of thousands of tasks make large logs and slow History Server loads; rolling event logs and compaction exist for long-running applications, and are worth enabling for streaming.

> **Interview:** "The UI shows a job as running but the driver log says it finished. Why?" A strong answer: the UI is fed by the `appStatus` queue of `LiveListenerBus`. If a listener or heavy event rate filled that queue, `JobEnd` events were dropped, so the store never saw the end. Confirm with "Dropping event from queue" in the log, then raise the queue capacity as a stopgap, remove slow listeners, and reduce task counts. The job itself is unaffected because scheduling does not depend on listeners.
:::

::: check
?? What does `LiveListenerBus` do when one listener is slow?
Its own queue fills (default 10,000 events) and further events for that queue are dropped, with "Dropping event from queue" in the driver log; scheduling is not blocked.

?? Where does the data behind the live UI and the History Server come from?
Live: `AppStatusListener` keeps an in-memory `AppStatusStore` that the UI and `/api/v1` read. History Server: it replays the event log through `ReplayListenerBus` to build the same store.
:::

::: resources
- Docs: [The Internals of Spark Core: RPC](https://books.japila.pl/apache-spark-internals/rpc/) · RpcEnv and endpoints
- Docs: [The Internals of Spark Core: LiveListenerBus](https://books.japila.pl/apache-spark-internals/scheduler/LiveListenerBus/) · queues and dropping
- Docs: [The Internals of Spark Core: History Server](https://books.japila.pl/apache-spark-internals/history-server/) · event log replay
- Docs: [The Internals of Spark Core: Metrics](https://books.japila.pl/apache-spark-internals/metrics/) · sources and sinks
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · official
- Blog: [Spark Internals stories: The event log](https://vinodkc.github.io/sparklearning/ui-metrics/event_log_and_history_server.html) · Vinod KC
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| What decides a stage boundary? | A `ShuffleDependency`; narrow dependencies pipeline inside a stage |
| How does a task read its data? | `iterator()` returns the cached block, the checkpoint, or calls `compute()` on nested iterators |
| Which operations skip a shuffle? | Joins on RDDs with the same partitioner, `coalesce` without shuffle, `mapValues` and `filter` after `partitionBy` |
| Who schedules what? | `DAGScheduler`: stages, one event-loop thread. `TaskSetManager`: locality, retries. Backend: resource offers |
| What is the task binary? | Serialized RDD and function of a stage, broadcast once; tasks carry a partition and a reference |
| Why are stages skipped? | Shuffle map output is still registered in the `MapOutputTracker` |
| Result size limits | 1 MB direct (`spark.task.maxDirectResultSize`), larger via BlockManager, 1 GB total per job (`spark.driver.maxResultSize`) |
| When is an executor lost? | No heartbeat for `spark.network.timeout` (120 s); heartbeats every 10 s |
| Shuffle writer choice | No combine and 200 partitions or fewer: bypass. No combine, relocatable serializer: unsafe. Otherwise: sort writer |
| When does an aggregation map spill? | Checked every 32 records, starting at 5 MB, after asking for more execution memory |
| `HighlyCompressedMapStatus` | More than 2,000 reducers: average size plus exact sizes above 100 MB |
| Per-task memory share | Between 1/(2N) and 1/N of the execution pool for N running tasks |
| Why do shuffle files linger? | `ContextCleaner` waits for driver GC; periodic GC every 30 minutes |
| Cache then checkpoint | The checkpoint job recomputes the RDD; cache first to avoid computing twice |
| Broadcast flow | 4 MB pieces, random-order peer fetch, one copy per executor |
| Exact-once accumulators | Only inside actions |
| Barrier mode | All tasks together, `barrier()` sync, whole-stage restart, no dynamic allocation |
| Dropped listener events | Slow listener fills its queue (10,000); look for "Dropping event from queue" |

### Practice

::: try
**1. Predict the shuffles.** Build two pair RDDs with `parallelize`, `partitionBy(4)` and `cache()` both, then join them. Count `ShuffledRDD` in `toDebugString()`. Repeat after inserting `.map(lambda kv: kv)` on one side, then `.mapValues(lambda v: v)`. What do you expect each time?
:::

?? Answer to 1
On Spark 4.3.0 the co-partitioned join shows 2 `ShuffledRDD`s, which are the two `partitionBy` calls themselves, so the join adds none. With `map` the count becomes 3, because `map` drops the partitioner and the join re-shuffles that side. With `mapValues` it stays at 2, because `mapValues` keeps the partitioner.

::: try
**2. Count twice.** Put an accumulator update inside a `map`, run `count()` twice without caching, and read the accumulator. Then do the same update inside `foreach`. Explain both numbers.
:::

?? Answer to 2
The transformation version reads 200 for 100 rows: the uncached `map` ran again for the second action. The `foreach` version reads 100, because updates from actions are applied once per task.

::: try
**3. Spot the skipped stage.** Run `count()` twice on a `reduceByKey` result with 4 partitions and inspect `sc.statusTracker()` for the two jobs. What differs between the jobs' stages?
:::

?? Answer to 3
The first job has two stages with all tasks run. In the second job the shuffle map stage still lists 4 tasks but 0 completed, because its output is already registered (it is displayed as skipped in the UI); only the result stage runs.

::: try
**4. Production task.** A service that keeps one `SparkSession` for days has executor disks at 95% after a week, although each query finishes in minutes. List what you check and change, in order.
:::

?? Answer to 4
Shuffle files are removed by the `ContextCleaner` only after the driver garbage-collects the references. First check the Storage and Executors pages and the shuffle directories under `spark.local.dir` for growth. Find what holds references to old DataFrames or RDDs (caches, result lists, listeners, streaming lineage) and release them. Lower `spark.cleaner.periodicGC.interval` so the driver collects sooner, run the service on an external shuffle service or shuffle tracking so executors can be released, and restart the application on a schedule as a last resort. Alerting on local disk usage is the safety net.

::: try
**5. Interview.** In two minutes, explain what happens between `df.groupBy("k").count().collect()` and the first record reaching your Python variable, naming at least six classes.
:::

?? Answer to 5
Catalyst plans a `HashAggregate`, an `Exchange` and a second `HashAggregate`. The exchange's `execute()` builds a `ShuffledRowRDD`. `collect` calls `runJob`; the `DAGScheduler` posts `JobSubmitted`, creates a `ShuffleMapStage` and a `ResultStage`, broadcasts the task binary and creates tasks. `TaskSchedulerImpl` and the `CoarseGrainedSchedulerBackend` offer tasks to free cores and send `LaunchTask` to executors. A `TaskRunner` runs each map task through an `UnsafeShuffleWriter` (or bypass writer), and reports a `MapStatus`. Reduce tasks use `ShuffleBlockFetcherIterator` to fetch their blocks, run the final `HashAggregate` and return small direct results. The driver collects them and sends rows to Python.

### What comes next

Spark Core is the engine under every DataFrame, and the next section looks at how a query becomes RDDs: [Spark SQL engine internals: rules, strategies and expressions](#sqlengine) follows Catalyst's analyzer, optimizer rules, physical strategies and expressions, ending where this section began, at a physical plan that returns an RDD of rows.
