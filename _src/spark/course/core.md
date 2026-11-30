This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why go down to the classes

::: plain
Most interviews stop at "driver, executors, stages, tasks". Senior and staff loops at companies that run Spark at scale keep asking *and then what happens?* until you either name the mechanism or start guessing. This lesson follows one job through the Spark Core classes that do the work. Every name here is a real class in the Spark source, and the configuration defaults were checked against the current code.
:::

You do not need to memorize class names for their own sake. They let you explain behavior precisely: why a second action ran faster, why a broadcast join killed the driver, why disks filled up on a long-running job.

### 1. The RDD graph underneath every DataFrame

DataFrames compile to RDDs (the physical plan's `execute()` returns an `RDD[InternalRow]`), so the RDD machinery is what actually runs. An RDD is defined by five things: its partitions, a `compute` function, its dependencies, an optional partitioner and preferred locations. Dependencies decide where stages are cut.

[[fig:rddDeps]]

| Dependency | Child partition reads from | Example | Stage boundary? |
|---|---|---|---|
| `OneToOneDependency` | exactly one parent partition | `map`, `filter`, `mapPartitions` | no |
| `RangeDependency` | one partition from a range of the parent | `union` | no |
| Many-to-one (custom `NarrowDependency`) | a fixed group of parent partitions | `coalesce(n)` without shuffle | no |
| `ShuffleDependency` | potentially every parent partition | `groupByKey`, `reduceByKey`, `join` on unaligned inputs, `repartition` | yes |

A `ShuffleDependency` carries what the shuffle needs: the partitioner (how many reduce partitions and which key goes where), the serializer, an optional aggregator (for map-side combining) and a shuffle id that identifies the files on disk.

#### How records actually flow: the iterator chain

A task calls `iterator(partition)` on the last RDD of its stage. That method does one of three things:

1. If the RDD is persisted, it calls the BlockManager's `getOrElseUpdate`: return the cached block, or compute it and store it while iterating.
2. If the RDD was checkpointed, it reads the checkpoint files.
3. Otherwise it calls `compute(partition)`, which for a `MapPartitionsRDD` calls `iterator` on its parent and wraps the result with your function.

The result is a chain of nested iterators. When the last one asks for a record, the request travels down to the source, and one record travels back up through every function. Nothing is materialized between `map`, `filter` and `map` in the same stage; that is what **pipelining** means. Only a ShuffleDependency forces data to be written, because the next step needs records from all map tasks.

```python
rdd = (sc.parallelize(range(1_000_000), 8)
         .map(lambda x: (x % 100, 1))
         .reduceByKey(lambda a, b: a + b)
         .mapValues(lambda v: v * 2))
print(rdd.toDebugString().decode())
# (8) PythonRDD[...] ...
#  |  MapPartitionsRDD[...] ...
#  |  ShuffledRDD[...] ...            <- shuffle boundary
#  +-(8) PairwiseRDD[...] ...          <- indentation step = previous stage
#     |  PythonRDD[...] ...
#     |  ParallelCollectionRDD[...] ...
```

Each indentation step in `toDebugString` marks a shuffle dependency, and the number in parentheses is the partition count.

#### How pair operations are built

Knowing how the classic operations are composed lets you predict shuffles without running anything:

- `join` is `cogroup` followed by a per-key cross product of the two value lists. A `CoGroupedRDD` has a narrow dependency on any parent that already uses the same partitioner and a shuffle dependency on the others. So joining two RDDs that were both `partitionBy(100)`-ed with the same partitioner needs **no shuffle**.
- `distinct` is `map(x => (x, None)).reduceByKey(...)` then `map(_._1)`.
- `intersection` cogroups both sides and keeps keys with values on both.
- `sortByKey` builds a `RangePartitioner`, which first runs a **sampling job** to pick range boundaries. That is why `sortByKey` (and DataFrame global `orderBy`) shows an extra small job before the sort.
- `cartesian` creates m × n partitions, each pairing one partition from each side.
- `mapValues` and `filter` keep the partitioner; `map` drops it because it might change keys. Use `mapValues` after `partitionBy` if you want later joins to skip the shuffle.

> **Pitfall:** `groupByKey` has no map-side combine (`mapSideCombine = false`), so every value crosses the network. `reduceByKey` and `aggregateByKey` combine on the map side first.

### 2. Submitting a job: the class path

[[fig:jobSubmit]]

**On the driver**

1. **`SparkContext.runJob`.** Every action ends here. It calls `DAGScheduler.submitJob`, which posts a `JobSubmitted` event to the DAGScheduler's event loop, a single thread that handles every scheduling event in order (job submitted, task completed, executor lost). The calling thread waits on a `JobWaiter`.
2. **Stages.** Walking back from the final RDD, the DAGScheduler creates a `ShuffleMapStage` for every ShuffleDependency and a `ResultStage` for the action. Shuffle map stages are keyed by shuffle id and **reused across jobs**.
3. **`submitStage`** submits a stage only when all its parent stages have their output; otherwise it submits the missing parents first.
4. **`submitMissingTasks`** serializes the stage's RDD and function (or RDD and ShuffleDependency) once and **broadcasts** the bytes as the *task binary*. It then creates one `ShuffleMapTask` or `ResultTask` per missing partition. Each task holds only its partition, preferred locations and a reference to the task binary.
5. **`TaskSchedulerImpl`** wraps the tasks in a `TaskSet` and a `TaskSetManager`, which owns locality-aware task selection, retries (`spark.task.maxFailures`, 4) and speculation. TaskSetManagers live in a tree of pools ordered FIFO or FAIR.
6. **`CoarseGrainedSchedulerBackend`** knows the free cores of every executor. When cores free up, it makes *resource offers*; TaskSchedulerImpl answers with task descriptions, and the backend sends a `LaunchTask` message to each executor.

**On the executor**

7. **`CoarseGrainedExecutorBackend`** receives `LaunchTask` and calls `Executor.launchTask`, which runs a `TaskRunner` on a thread pool.
8. **`TaskRunner`** deserializes the task and task binary, runs it, serializes the result, and sends a status update with metrics and accumulator updates.

#### Skipped stages are free caching

Because shuffle map stages are reused and their output stays registered in the `MapOutputTracker`, a second action over the same lineage skips stages whose shuffle files still exist. The UI shows them as **skipped**. This is why `df.count()` followed by `df.write...` can be faster the second time even without `cache()`; it also explains why shuffle files stay on disk as long as the driver holds a reference to that lineage.

#### Task results: direct or indirect

| Result size per task | What happens |
|---|---|
| up to `spark.task.maxDirectResultSize` (1 MB) | sent inside the status update (also capped by `spark.rpc.message.maxSize`, 128 MiB) |
| larger | stored in the executor's BlockManager; the driver's `TaskResultGetter` fetches it |
| all results of a job above `spark.driver.maxResultSize` (1 GB) | the job is aborted with "Total size of serialized results ... is bigger than spark.driver.maxResultSize" |

#### Concurrent jobs: fair scheduler pools

Inside one application, jobs from different threads queue FIFO by default: a long job can starve a short one. Fair scheduling shares executors between pools:

```python
spark = (SparkSession.builder
         .config("spark.scheduler.mode", "FAIR")
         .config("spark.scheduler.allocation.file", "/path/fairscheduler.xml")
         .getOrCreate())
sc = spark.sparkContext
sc.setLocalProperty("spark.scheduler.pool", "dashboards")   # per thread
spark.table("events").groupBy("page").count().collect()
sc.setLocalProperty("spark.scheduler.pool", None)
```

The fair algorithm first serves pools below their `minShare`, then divides the rest by `weight`. This matters for notebook servers, API services built on one SparkSession, and several streaming queries in one application.

#### Two driver-side guards

- **`OutputCommitCoordinator`** authorizes only one attempt per partition to commit its output files, so speculative and retried attempts cannot both commit.
- **`HeartbeatReceiver`** expects a heartbeat every `spark.executor.heartbeatInterval` (10 s). After `spark.network.timeout` (120 s) without one, the executor is declared lost and its tasks are rescheduled. Long GC pauses are the usual reason a healthy-looking executor is marked lost.

### 3. Shuffle machinery

#### From hash shuffle to sort shuffle

Early Spark used **hash shuffle**: each map task wrote one file per reduce partition. With 1,000 map tasks and 1,000 reducers, that is a million files. `spark.shuffle.consolidateFiles` (0.8.1) let tasks that ran one after another on the same core append to a shared group of files, but file counts still grew with cores times reducers. **Sort-based shuffle** became the default in 1.2: each map task writes **one data file and one index file**. Hash shuffle was removed in 2.0. If you read older material (such as JerryLead's book), the write path it describes is this historical one.

#### Which writer runs

[[fig:shuffleWriters]]

`SortShuffleManager.registerShuffle` picks a writer once per shuffle:

1. **No map-side combine and at most 200 reduce partitions** (`spark.shuffle.sort.bypassMergeThreshold`): **BypassMergeSortShuffleWriter.** One temporary file per reduce partition, records written directly, files concatenated at the end. No sort, but many open files, so it is limited to small partition counts.
2. **No map-side combine, a serializer that supports relocating serialized records, and at most 16,777,216 partitions:** **UnsafeShuffleWriter.** Each record is serialized once into memory pages; only 8-byte pointers (partition id plus page address) are sorted, with radix sort by default. Records are never deserialized during the sort.
3. **Everything else:** **SortShuffleWriter** with an `ExternalSorter`, which can combine values per key on the map side.

DataFrame shuffles have no map-side combine (aggregation is done by the `HashAggregate` operators) and use `UnsafeRowSerializer`, which supports relocation. So DataFrame shuffles use the bypass writer up to 200 partitions and UnsafeShuffleWriter above that. SortShuffleWriter with combining is mostly an RDD-API path.

#### Aggregating in memory and spilling

[[fig:appendMap]]

RDD aggregations are built on **`AppendOnlyMap`**: an open-addressing hash table with quadratic probing that stores keys and values side by side in one array and doubles in size at 70% occupancy. Updates combine in place, so `reduceByKey` keeps one value per key.

The **`Spillable`** logic decides when to spill. Every 32 inserted records, it compares the map's estimated size with a threshold, which starts at 5 MB (`spark.shuffle.spill.initialMemoryThreshold`). Above the threshold it asks the task's memory manager for more execution memory; it spills only if it cannot get enough. A spill sorts the current contents by key hash and writes them to a file. `ExternalAppendOnlyMap` finally merges the in-memory map and all spill files with a min-heap, combining values for equal keys. `ExternalSorter` works the same way, ordered by partition id and key.

> **Tip:** "Spill (memory)" in the stage page is the in-memory size of data that was spilled, and "Spill (disk)" is its serialized size on disk. Large spill means each task's share of execution memory is too small for its partition: use more partitions or fewer cores per executor.

#### The reduce side

- **`MapOutputTracker`.** Each map task reports a `MapStatus` with the size of every reduce block. With more than 2,000 reduce partitions, Spark stores a `HighlyCompressedMapStatus` to save driver memory: the average size of non-empty blocks plus exact sizes only for blocks above `spark.shuffle.accurateBlockThreshold` (100 MB). AQE's partition coalescing and skew detection are computed from these sizes, which is why the threshold exists: averages would hide a skewed block.
- **`ShuffleBlockFetcherIterator`.** Reads local blocks directly and fetches remote blocks in batched requests of about `spark.reducer.maxSizeInFlight / 5` (48 MB / 5), so a reducer pulls from about five hosts in parallel. Blocks larger than `spark.network.maxRemoteBlockSizeFetchToMem` (200 MB) are streamed to disk instead of memory, which prevents one huge skewed block from causing an OOM.
- **`BlockStoreShuffleReader`.** For RDD shuffles, it combines fetched records with an `ExternalAppendOnlyMap` when there is an aggregator, and sorts with an `ExternalSorter` when a key ordering is needed.
- **Fetch failures.** A reducer that cannot fetch a block throws `FetchFailedException`. This is not counted as an ordinary task failure: the DAGScheduler unregisters the lost map outputs, re-runs the parent stage for the missing partitions, and then retries the reduce stage.

### 4. Storage, memory and cleanup

**`SparkEnv`** is the per-JVM registry that holds everything below: the RpcEnv, serializers, BlockManager, MapOutputTracker, ShuffleManager, MemoryManager, BroadcastManager and metrics system.

**The BlockManager family.** Every JVM has a `BlockManager` with a `MemoryStore` and a `DiskStore` (files under `spark.local.dir`, organized by `DiskBlockManager`). The driver's `BlockManagerMaster` knows which executor holds which block. Block ids name their contents:

| Block id | Holds |
|---|---|
| `rdd_7_3` | partition 3 of cached RDD 7 |
| `shuffle_2_15_7` | the block for reduce partition 7 written by map task 15 of shuffle 2 (on disk, a byte range of `shuffle_2_15_0.data` located through its `.index` file) |
| `broadcast_4_piece0` | first piece of broadcast 4 |

**Memory.** `UnifiedMemoryManager` (since 1.6) splits the unified region between execution and storage; execution can evict cached blocks down to `spark.memory.storageFraction`, but storage cannot evict execution memory. Inside a task, `TaskMemoryManager` hands out **pages** to `MemoryConsumer`s (sorters, hash maps). A 64-bit address packs a 13-bit page number and a 51-bit offset, so a task can address up to 8,192 pages, on-heap or off-heap.

**Fair share between tasks.** With N tasks running in an executor, each task can grow to at most 1/N of the execution pool and is guaranteed at least 1/(2N) before it must wait or spill. Doubling executor cores halves the memory each task can count on. This is the precise reason the common advice is "fewer cores per executor if tasks spill or OOM".

**Checkpoint flow.** `checkpoint()` only marks an RDD. After the next job completes, Spark launches a **separate job** that recomputes the RDD and writes it out, then replaces its lineage with a `ReliableCheckpointRDD`. Without `cache()` first, the RDD is computed twice. `DataFrame.checkpoint()` is eager by default, so it runs that job immediately.

**`ContextCleaner`.** Shuffle files, cached blocks and broadcast pieces are deleted when the driver no longer references the RDD, shuffle or broadcast **and** the driver JVM has garbage-collected that reference. The cleaner tracks weak references and sends cleanup messages. Because a driver with a big heap may rarely collect, Spark forces a driver GC every `spark.cleaner.periodicGC.interval` (30 minutes).

> **Example:** A streaming or long-running batch app fills executor disks with shuffle files even though old jobs finished long ago. Cause: shuffle files are only removed after driver GC of the shuffle reference. Fixes: avoid holding references to old DataFrames, lower `spark.cleaner.periodicGC.interval`, or restart the app periodically.

### 5. Broadcast and accumulators

[[fig:torrentBroadcast]]

**TorrentBroadcast**, the only implementation since HttpBroadcast was removed in 2.0, works like BitTorrent:

1. The driver serializes and compresses the value, cuts it into 4 MB pieces (`spark.broadcast.blockSize`) and stores the pieces in its BlockManager.
2. The first task on an executor that reads `broadcast.value` fetches the missing pieces **in random order**, from the driver or from any executor that already has them. Each piece received is reported to the driver's BlockManagerMaster, so the next executor can fetch it from a peer.
3. The executor reassembles the value once and caches it, so every task on that executor shares one copy.

This is why broadcasting is per executor, not per task, and why the driver's network link does not become the bottleneck with hundreds of executors.

**Broadcast joins** add one step in front: `BroadcastExchangeExec` first **collects the small side to the driver** and builds a hashed relation there, then broadcasts it. A broadcast join therefore needs driver memory for the whole build side, which is why a mis-estimated "small" table causes a driver OOM or a broadcast timeout.

**`AccumulatorV2`.** Each task gets a fresh copy (`copyAndReset`). Its updates travel back with the task's status update, and the driver merges them. Spark guarantees that each task's update is applied once only for accumulators updated inside **actions** (`foreach`, `foreachPartition`). Inside transformations, a retried task, a speculative copy or a recomputed stage can apply its updates again, so counts can be inflated.

```python
bad_rows = sc.accumulator(0)

def parse(line):
    global bad_rows
    try:
        return [int(line)]
    except ValueError:
        bad_rows += 1          # inside a transformation: may be counted twice on retries
        return []

ints = sc.textFile(path).flatMap(parse)
ints.count()
print(bad_rows.value)          # treat as approximate; for exact counts, count bad rows explicitly
```

### 6. Special scheduling modes

**Barrier execution mode (2.4).** Distributed training needs all workers to start together and synchronize. `rdd.barrier().mapPartitions(f)` launches all tasks of the stage at the same time or not at all, `BarrierTaskContext.get().barrier()` blocks until every task reaches it, and any task failure restarts the whole stage. It needs a free slot for every task at once and does not support dynamic allocation. TorchDistributor is built on it.

```python
from pyspark import BarrierTaskContext

def train(it):
    ctx = BarrierTaskContext.get()
    peers = [i.address for i in ctx.getTaskInfos()]   # addresses of all tasks in the stage
    ctx.barrier()                                       # everyone ready
    yield (ctx.partitionId(), len(peers))

sc.parallelize(range(4), 4).barrier().mapPartitions(train).collect()
```

**Stage-level scheduling (3.1).** A `ResourceProfile` attached with `rdd.withResources(profile)` lets one stage request different executor or task resources, such as GPUs for inference after a CPU-only preparation stage. It started on YARN and Kubernetes with dynamic allocation; later releases extended it to standalone mode and to task-only profiles without dynamic allocation.

**Plugins (3.0).** `spark.plugins` loads `SparkPlugin` classes whose `DriverPlugin` and `ExecutorPlugin` start with the application and with each executor: custom metrics, profiling agents, and accelerators such as the RAPIDS GPU plugin.

### 7. The control plane

- **RPC.** Driver and executors communicate through endpoints in an `RpcEnv` built on Netty (Akka was the transport until 1.6 and was removed in 2.0): `DriverEndpoint`, `HeartbeatReceiver`, `BlockManagerMaster`, `MapOutputTracker`, `OutputCommitCoordinator`.
- **Listener bus.** Scheduler events are posted asynchronously to `LiveListenerBus` queues (shared, appStatus, executorManagement, eventLog), each holding up to 10,000 events (`spark.scheduler.listenerbus.eventqueue.capacity`). A slow listener makes its queue drop events; the symptom is a UI that shows tasks still running after the job ended, or an event log with gaps. Look for "Dropping event from queue" in the driver log.
- **UI and REST API.** `AppStatusListener` maintains an in-memory store that the UI and `/api/v1` read. The History Server builds the same store by replaying event logs.
- **Metrics.** Sources (executor, JVM, shuffle, BlockManager) and sinks (JMX, Graphite, CSV, `PrometheusServlet` since 3.0) are configured with `metrics.properties` or `spark.metrics.conf.*`.

> **Interview:** "Walk me through what happens when I call `df.count()`." A strong answer in two minutes: Catalyst produces a physical plan whose `execute()` builds an RDD graph; `runJob` hands it to the DAGScheduler, which cuts stages at shuffle dependencies and broadcasts each stage's task binary; the TaskScheduler offers tasks to free cores with locality preference; executors run TaskRunners, which write shuffle files through one of the three shuffle writers and report MapStatus sizes; the next stage fetches blocks with ShuffleBlockFetcherIterator; partial counts come back as direct results and the driver sums them. Then offer to go deeper on whichever step they pick.

### Check yourself

::: check
?? What are the three kinds of narrow dependency, and which operations create each?
One-to-one (`map`, `filter`, `mapPartitions`), range (`union`) and many-to-one (`coalesce` without a shuffle). All three are pipelined inside a stage.

?? Why does a second action on the same DataFrame sometimes run faster even without `cache()`?
Its shuffle map stages are reused: their output is still registered in the MapOutputTracker, so the DAGScheduler skips them (shown as skipped stages) and only runs the stages after the last shuffle.

?? What is the task binary, and why is it broadcast?
The serialized RDD and function for a stage. It is serialized once per stage and broadcast so that each task only carries its partition and a reference, instead of reserializing the closure into every task.

?? Which shuffle writer does a DataFrame `groupBy` use with 1,000 shuffle partitions, and why?
UnsafeShuffleWriter. There is no map-side combine in the shuffle (aggregation is done by HashAggregate), the UnsafeRow serializer supports relocation, and 1,000 is above the 200-partition bypass threshold.

?? When does an aggregation map spill to disk?
Every 32 records it checks whether its estimated size exceeds its threshold (initially 5 MB); if so, it requests more execution memory, and spills sorted runs to disk only if it cannot get enough.

?? What is HighlyCompressedMapStatus, and why does `spark.shuffle.accurateBlockThreshold` exist?
For shuffles with more than 2,000 reduce partitions, map statuses store only the average block size, to save driver memory. Blocks larger than the threshold (100 MB) are recorded exactly so that skewed blocks are not hidden by the average, which AQE needs to detect skew.

?? With 8 tasks running on an executor, how much execution memory can one task count on?
At least 1/16 of the execution pool before it has to spill or wait, and at most 1/8.

?? Why can executor disks fill up with shuffle files in a long-running application?
Shuffle files are deleted by the ContextCleaner only after the driver JVM garbage-collects the shuffle reference. If the driver keeps references or rarely runs GC, files accumulate until the periodic GC (every 30 minutes by default) or longer.

?? How does TorrentBroadcast avoid making the driver a bottleneck?
The value is split into 4 MB pieces that executors fetch in random order from the driver or from peers that already have them, and each executor rebuilds the value once and shares it across its tasks.

?? Why can a broadcast join cause a driver OOM?
`BroadcastExchangeExec` collects the build side to the driver and builds the hashed relation there before broadcasting it, so the whole small side must fit in driver memory.

?? When are accumulator updates guaranteed to be applied exactly once?
Only for updates made inside actions. Updates inside transformations can be applied again when tasks are retried, speculated or recomputed.

?? What does barrier execution mode guarantee, and what does it not support?
All tasks of a barrier stage start together, can synchronize with `barrier()`, and the whole stage restarts if any task fails. It needs slots for all tasks at once and does not support dynamic allocation.
:::

## RDD graph: dependencies and the compute chain

The essentials of this area, one topic at a time.

### `Dependency` classes: `OneToOneDependency`, `RangeDependency`, `ShuffleDependency`

Narrow dependencies (subclasses of `NarrowDependency`) map each child partition to a fixed, small set of parent partitions: one-to-one for `map` and `filter`, ranges for `union`. A `ShuffleDependency` means any child partition may need data from every parent partition, so it carries a partitioner, a serializer, an optional aggregator and a shuffle id.

### `coalesce` without a shuffle is a many-to-one narrow dependency

`CoalescedRDD` groups several parent partitions into one child partition, preferring partitions on the same host, so no shuffle is needed. `coalesce(n, shuffle=True)`, which is what `repartition` does, inserts a ShuffleDependency instead.

### `iterator()` → `getOrCompute()` / `computeOrReadCheckpoint()` → `compute()`

A task calls `iterator` on the last RDD of its stage. If that RDD is persisted, the BlockManager returns the cached block or computes and stores it; if it is checkpointed, the checkpoint is read; otherwise `compute` runs, which calls `iterator` on the parent. This chain of nested iterators is how narrow transformations are pipelined.

### Pull-based pipelining inside a stage

Records flow one at a time through map, filter and map in the same thread, and nothing is written between them. A stage ends only where a ShuffleDependency forces map output to be written to disk.

### How pair operations are built: `cogroup`, `join`, `distinct`, `intersection`

`join` is `cogroup` followed by a per-key cross product. `cogroup` builds a `CoGroupedRDD` whose dependency on each parent is narrow when that parent already has the same partitioner and a shuffle otherwise. `distinct` is a `reduceByKey` on `(x, None)`; `intersection` is a cogroup that keeps keys present on both sides.

### `sortByKey` and `RangePartitioner` sampling

`sortByKey` first runs a small sampling job to choose range boundaries, which is why it launches an extra job before the shuffle. Each reducer then sorts its own key range, so the output is ordered across partitions.

### `cartesian` and `CartesianRDD`

Each child partition pairs one partition from each parent, giving m × n partitions with narrow dependencies on both sides. It is expensive because every pair of partitions must be read.

### Partitioner-aware operations skip shuffles

If both inputs of `join` or `cogroup` already share the same partitioner (for example after `partitionBy`), no shuffle is needed. `mapValues` and `filter` keep the partitioner; `map` drops it because it could change the keys.

### `toDebugString`: reading lineage

Prints the RDD lineage. Each indentation step marks a shuffle boundary, and the number in parentheses is the partition count.

### Why `groupByKey` has no map-side combine

Combining would not shrink the data, because every value is kept, and it would put every value into a map-side hash table and add GC pressure. So `groupByKey` ships every record and gathers values per key into a `CompactBuffer` on the reduce side.

## Job submission: from `runJob` to `TaskRunner`

The essentials of this area, one topic at a time.

### `SparkContext.runJob` → `DAGScheduler.submitJob`

Every action ends in `runJob`, which posts a `JobSubmitted` event to the DAGScheduler's single-threaded event loop and waits on a `JobWaiter` until every result partition is back.

### Stage creation: `ShuffleMapStage` and `ResultStage`

Walking back from the final RDD, each ShuffleDependency becomes a ShuffleMapStage, keyed by shuffle id and reused across jobs. The final stage is a ResultStage that runs the action's function on each partition. Missing parent stages are submitted first.

### Skipped stages: shuffle output reused across jobs

If a ShuffleMapStage's output is still registered in the MapOutputTracker from an earlier job, that stage is not re-run and shows as skipped in the UI. This is why a second action on the same DataFrame can be faster even without `cache()`.

### `submitMissingTasks` and the broadcast task binary

For each stage, the DAGScheduler serializes the RDD and the function (for a ShuffleMapStage, the RDD and its ShuffleDependency) once and broadcasts the bytes. Each task carries only its partition, locality preferences and a reference to that broadcast.

### `TaskSchedulerImpl`, `TaskSetManager` and the pool tree

Each stage attempt becomes a TaskSet managed by a TaskSetManager, which picks tasks by locality and tracks retries and speculation. TaskSetManagers sit in a tree of `Pool`s ordered FIFO (by job, then stage) or FAIR (by minimum share, then weight).

### Fair scheduler pools inside one application

Set `spark.scheduler.mode=FAIR`, define pools in the file named by `spark.scheduler.allocation.file`, and choose a pool per thread with `sc.setLocalProperty("spark.scheduler.pool", name)`. This lets concurrent jobs from notebooks, servers or several streaming queries share executors instead of queueing FIFO.

### `CoarseGrainedSchedulerBackend` and resource offers

The driver-side backend tracks free cores per executor. When cores free up it offers them to TaskSchedulerImpl, which returns task descriptions, and the backend sends `LaunchTask` messages to each executor's `CoarseGrainedExecutorBackend`.

### Executor side: `Executor.launchTask` → `TaskRunner`

Each task runs on a thread from the executor's pool: deserialize the task and task binary, run it, serialize the result, and send a status update with metrics and accumulator updates back to the driver.

### Task results: direct or indirect

Results up to `spark.task.maxDirectResultSize` (1 MB) travel inside the status update. Larger ones are stored in the executor's BlockManager and fetched by the driver's `TaskResultGetter`. If the results of one job together exceed `spark.driver.maxResultSize` (1 GB), the job is aborted.

### `OutputCommitCoordinator`: one committer per partition

When tasks write files, the driver lets only one attempt per partition commit its output, so speculative or retried attempts cannot both commit and duplicate data.

### `HeartbeatReceiver` and executor liveness

Executors send heartbeats every `spark.executor.heartbeatInterval` (10 s) with metrics for running tasks. If the driver hears nothing for `spark.network.timeout` (120 s), it marks the executor lost and reschedules its tasks.

## Shuffle machinery: writers, maps and fetchers

The essentials of this area, one topic at a time.

### Hash shuffle (before 1.2) and file consolidation

Each map task wrote one file per reducer, so M × R files: 1,000 × 1,000 is a million files. `spark.shuffle.consolidateFiles` (0.8.1) let tasks that ran one after another on the same core append to a shared group of R files. Sort-based shuffle became the default in 1.2, and hash shuffle was removed in 2.0.

### How `SortShuffleManager` chooses a writer

No map-side combine and at most `spark.shuffle.sort.bypassMergeThreshold` (200) reduce partitions: BypassMergeSortShuffleWriter. Otherwise, a serializer that can relocate serialized records, no map-side combine and at most 16,777,216 partitions: UnsafeShuffleWriter. Anything else, such as RDD `reduceByKey` with map-side combine: SortShuffleWriter.

### BypassMergeSortShuffleWriter

Opens one temporary file per reduce partition, writes each record straight to its file, then concatenates the files into one data file plus an index. There is no sorting, but each task holds R open files and buffers, which is why it is limited to few partitions.

### UnsafeShuffleWriter (serialized shuffle, once called tungsten-sort)

Serializes each record once into memory pages and sorts only 8-byte pointers that pack the partition id and the record's address, using radix sort by default. DataFrame shuffles above 200 partitions use it, because `UnsafeRowSerializer` supports relocation and the aggregation happens in SQL operators rather than in the shuffle.

### SortShuffleWriter and `ExternalSorter`

Inserts records into a `PartitionedAppendOnlyMap` when combining, or a `PartitionedPairBuffer` otherwise, sorts by partition id (and by key if required), spills sorted runs when memory runs out, and merges the runs into one output file.

### `AppendOnlyMap` and `ExternalAppendOnlyMap`

The in-memory hash map behind RDD aggregations: open addressing with quadratic probing, keys and values stored together in one array, doubling at a load factor of 0.7. The external version spills sorted runs to disk when it cannot get more memory and merges them with a heap at the end.

### `Spillable`: when exactly a collection spills

Every 32 records, it compares its estimated size with its threshold, which starts at `spark.shuffle.spill.initialMemoryThreshold` (5 MB). It first asks the task's memory manager for more execution memory and spills only if it cannot get enough.

### Map output metadata: `MapStatus` and `MapOutputTracker`

Each map task reports a MapStatus with the size of every reduce block. Above 2,000 partitions (`spark.shuffle.minNumPartitionsToHighlyCompress`), Spark keeps a `HighlyCompressedMapStatus`: the average block size plus exact sizes only for blocks over `spark.shuffle.accurateBlockThreshold` (100 MB). AQE's coalescing and skew detection are based on these sizes.

### Reduce side: `ShuffleBlockFetcherIterator`

Splits blocks into local, host-local and remote. Local blocks are read directly; remote blocks are fetched in requests of about `maxSizeInFlight / 5`, so a reducer pulls from roughly five hosts at once. Blocks larger than `spark.network.maxRemoteBlockSizeFetchToMem` (200 MB) are streamed to disk instead of memory.

### `BlockStoreShuffleReader`: aggregate and sort after fetching

For RDD shuffles, fetched records go through an ExternalAppendOnlyMap when there is an aggregator and through an ExternalSorter when a key ordering is required. SQL shuffles skip this: HashAggregate and Sort operators do that work on UnsafeRows.

### `FetchFailedException` → stage resubmission

A reducer that cannot fetch a block reports a fetch failure rather than an ordinary task failure. The DAGScheduler unregisters the lost map outputs, re-runs the parent ShuffleMapStage for the missing partitions, and then retries the reduce stage.

### Spark vs Hadoop MapReduce shuffle

MapReduce sorts map output before combining and merge-sorts on the reduce side, then calls `reduce` with all values of a key. Spark aggregates incrementally in hash maps as records are fetched, which is why its aggregation functions must be associative and commutative. Sort-based shuffle sorts by partition id, and by key only when the operation needs ordering.

## Storage, memory and cleanup classes

The essentials of this area, one topic at a time.

### `SparkEnv`: the per-JVM service registry

The driver and every executor hold one SparkEnv containing the RpcEnv, serializers, BlockManager, MapOutputTracker, ShuffleManager, MemoryManager, broadcast manager and metrics system. Most internal components are reached through it.

### The BlockManager family

Each JVM's `BlockManager` keeps blocks in a `MemoryStore` and a `DiskStore` (files under `spark.local.dir`, managed by `DiskBlockManager`) and serves them to other executors over Netty. The driver's `BlockManagerMaster` tracks which executor holds which block. Block ids say what they hold: `rdd_<rdd>_<partition>`, `shuffle_<shuffle>_<map>_<reduce>`, `broadcast_<id>_piece<n>`.

### Cache read path: `getOrElseUpdate`

On a cache hit, the block comes from memory, local disk or another executor. On a miss, the partition is computed and stored at the RDD's storage level while it is iterated. Spark 2.0 folded the old `CacheManager` into this BlockManager method.

### `UnifiedMemoryManager` and `TaskMemoryManager`

UnifiedMemoryManager (1.6+) splits the unified region between execution and storage, and execution can evict cached blocks down to the storage floor. Inside a task, TaskMemoryManager hands out memory pages to `MemoryConsumer`s such as sorters and hash maps, and asks other consumers in the same task to spill when it cannot satisfy a request.

### Fair share between running tasks: 1/2N to 1/N

With N active tasks in an executor, each task can grow to at most 1/N of the execution pool and is guaranteed at least 1/(2N) before it has to wait or spill. More cores per executor therefore means less memory per task.

### Tungsten page addressing

A 64-bit address packs a 13-bit page number and a 51-bit offset, so a task can address up to 8,192 pages, on-heap (long arrays) or off-heap (raw memory). `BytesToBytesMap` (hash aggregation) and `UnsafeExternalSorter` (sorting) are built on these pages.

### Checkpoint flow: why to cache before `checkpoint()`

`rdd.checkpoint()` only marks the RDD. After the next job finishes, Spark runs a separate job that recomputes the RDD and writes it to the checkpoint directory, then cuts its lineage. Without caching, the RDD is computed twice. `localCheckpoint()` writes to executor storage instead and does not survive executor loss.

### `ContextCleaner`: when shuffle files and broadcasts are deleted

The driver keeps weak references to RDDs, shuffles, broadcasts and accumulators. Once your code drops them and the driver JVM garbage-collects them, the cleaner deletes their blocks and shuffle files on executors. Because this depends on driver GC, Spark forces a driver GC every `spark.cleaner.periodicGC.interval` (30 min); a long-running app can fill local disks before then.

### Cache eviction never evicts the RDD being cached

When the MemoryStore needs room it evicts blocks in least-recently-used order, but never blocks of the same RDD it is caching, to avoid thrashing. Partitions that still do not fit are recomputed later (MEMORY_ONLY) or written to local disk (MEMORY_AND_DISK).

### `persist(DISK_ONLY)` vs `checkpoint()`

DISK_ONLY blocks live in the executor's BlockManager: they disappear when the executor or the application ends, and the lineage is kept for recomputation. A reliable checkpoint is written to HDFS or object storage, outlives the application and cuts the lineage.

## Shared variables and special scheduling modes

The essentials of this area, one topic at a time.

### TorrentBroadcast step by step

The driver serializes and compresses the value, cuts it into 4 MB pieces (`spark.broadcast.blockSize`) and stores them in its BlockManager. An executor that needs the value fetches the pieces in random order from the driver or from executors that already hold them, registers each piece so others can fetch it from it, then rebuilds the object once and caches it for all of its tasks.

### Why broadcast goes to executors, not tasks

A variable captured in a closure is serialized into every task. A broadcast is shipped once per executor and shared by all of its tasks, and fetching pieces from peers keeps the driver's network link from becoming the bottleneck.

### Broadcast joins use the same mechanism, through the driver

`BroadcastExchangeExec` collects the small side to the driver, builds a hashed relation there, then broadcasts it. That is why broadcast joins need driver memory, and why they fail with timeouts or driver OOM when the small side is not actually small.

### `HttpBroadcast` (removed in 2.0)

Early Spark served broadcast values from an HTTP server on the driver, so every executor downloaded the whole value from it. TorrentBroadcast became the default in 1.1.

### `AccumulatorV2` lifecycle

Each task gets a reset copy of the accumulator. Its updates travel back with the task's status update, and the driver merges them. For updates made inside actions, Spark applies each task's update only once even if the task is retried; inside transformations, retries and recomputation can apply an update several times.

### Barrier execution mode (2.4)

`rdd.barrier().mapPartitions(...)` launches all tasks of a stage together or not at all, and `BarrierTaskContext.barrier()` is a global synchronization point. If any task fails, the whole stage restarts. It was built for distributed training (TorchDistributor uses it), does not work with dynamic allocation, and needs a free slot for every task at once.

### Stage-level scheduling (3.1)

Attach a `ResourceProfile` to an RDD with `rdd.withResources(profile)` so one stage can request different executor or task resources, for example GPUs for training after a CPU-only ETL stage. It started on YARN and Kubernetes with dynamic allocation; later releases added standalone support and task-only profiles that work without dynamic allocation.

### Plugin framework (3.0): `spark.plugins`

A `SparkPlugin` provides a `DriverPlugin` and an `ExecutorPlugin` that start with the application and with every executor. Plugins are used for custom metrics, agents and accelerators such as the RAPIDS GPU plugin.

### You cannot broadcast an RDD or DataFrame directly

`sc.broadcast(rdd)` fails ("Can not directly broadcast RDDs"). Collect the small result to the driver first and broadcast that, or use a broadcast join. Older material that says broadcasting an RDD simply recomputes it on each executor is out of date.

## Control plane: RPC, listeners and status

The essentials of this area, one topic at a time.

### `RpcEnv` over Netty

The driver and executors talk through RPC endpoints such as `DriverEndpoint`, `HeartbeatReceiver`, `BlockManagerMaster`, `MapOutputTracker` and `OutputCommitCoordinator`. Netty RPC replaced Akka as the default in 1.6, and Akka was removed in 2.0. The same Netty transport carries shuffle and block transfers.

### `LiveListenerBus` and its queues

Scheduler events (job start, task end, executor added) are posted asynchronously to separate queues: shared, appStatus, executorManagement and eventLog. Each queue holds up to `spark.scheduler.listenerbus.eventqueue.capacity` (10,000) events. A slow listener makes its queue drop events, and the UI or event log then shows incomplete data; look for "Dropping event from queue" in driver logs.

### UI data path: `AppStatusListener` → `AppStatusStore`

The live UI and the REST API (`/api/v1`) read from an in-memory store that a listener keeps up to date. The History Server rebuilds the same store by replaying event logs through `ReplayListenerBus`.

### Metrics system: sources and sinks

Components register metric sources (executor, JVM, shuffle, BlockManager), and sinks such as JMX, CSV, Graphite or `PrometheusServlet` (3.0) export them. Configure them in `metrics.properties` or through `spark.metrics.conf.*` settings.

### Custom `SparkListener` for job telemetry

Register a JVM listener with `spark.extraListeners` to collect per-stage task metrics, skew or spill into your own monitoring. Keep it fast, because a slow listener can make its queue drop events.

### `spark-submit` and `SparkLauncher`

`spark-submit` resolves the main class or Python file, the master and the deploy mode, then starts the driver locally (client mode) or asks the cluster manager to start it (cluster mode). `SparkLauncher` does the same from code, for services that launch and monitor Spark applications.
