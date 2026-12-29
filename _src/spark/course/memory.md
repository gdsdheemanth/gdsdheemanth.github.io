This section is for engineers who can run Spark jobs and now want to stop guessing when an executor dies. It assumes [Execution model and scheduling](#sched) (tasks, slots and stages), [Tungsten, code generation and columnar execution](#tungsten) (pages, `UnsafeRow` and off-heap) and [Shuffle internals](#shuffle) (sort buffers, spill files and map output statuses). Every senior interview has an out-of-memory question, and the strong answer starts by asking which memory ran out: the JVM heap, the container, a Python worker or the driver.

**What you will be able to do afterwards**

- Draw the executor memory layout from memory and compute every region for a given `spark.executor.memory`, including the container size the cluster manager will request.
- Explain how execution and storage share the unified pool, who can evict whom, and how many bytes a single task can count on.
- Explain what spill is, why it is safe, which operators cannot spill, and read Spill (Memory) and Spill (Disk) in the Spark UI.
- Say what the driver keeps in memory and why broadcasts, collects and huge task counts break it.
- Turn an error message (`java.lang.OutOfMemoryError`, `Container killed by YARN`, `OOMKilled`, exit code 137) into the right setting to change.

**The mental model.** An executor is one operating-system process in a container, and it has three nested budgets. The outer budget is the **container**, enforced by YARN or Kubernetes from outside: exceed it and the process is killed with no stack trace. Inside it, the **JVM heap** is enforced by the JVM: exceed it and a task fails with `OutOfMemoryError`. Inside the heap, Spark runs its own accounting, the **unified memory manager**, which decides how much of the heap tasks may use for sorts, hash tables and caches. It never allocates anything itself; it only grants permission, and operators that are refused must spill. Python workers, Netty buffers and RocksDB sit outside the heap, so only the container limit sees them.

[[fig:memory]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Where executor memory goes

The first three topics build the layout from the outside in. First the container and the heap, then the unified pool inside the heap and the rules for sharing it, then the memory that lives outside the heap and is easy to forget.

### The container and the JVM heap

::: plain
Think of a hotel room booked by the cluster manager. The room has a fixed size no matter how you arrange the furniture. Part of the room is the main space where you work (the heap), part is a corridor for luggage and services (overhead), and if you bring a guest who works in a different language (Python), they need their own desk too. If everything together does not fit, the hotel evicts you without asking.
:::

**What the cluster manager enforces.** For each executor Spark asks YARN or Kubernetes for one container whose size is the sum of several settings:

```text
container = spark.executor.memory            (JVM heap, -Xmx)
          + spark.executor.memoryOverhead    (default max(384 MB, 10% of heap))
          + spark.executor.pyspark.memory    (only if set)
          + spark.memory.offHeap.size        (only if off-heap is enabled)
```

The heap is what you usually tune. **Overhead** is for everything the JVM uses outside the heap: thread stacks, class metadata, direct and NIO buffers, Netty network buffers, memory-mapped files, JIT code, and, unless `spark.executor.pyspark.memory` is set, the **Python worker processes**. The default is `spark.executor.memoryOverheadFactor` (0.10) times the heap, with a floor of 384 MB. The Spark docs note that on Kubernetes the factor defaults to 0.40 for non-JVM jobs such as PySpark, because the Python side is so large. `spark.executor.pyspark.memory` and `spark.memory.offHeap.size` are added on top, not carved out of overhead.

On YARN the sum is rounded up to a multiple of `yarn.scheduler.minimum-allocation-mb` and must fit under `yarn.scheduler.maximum-allocation-mb` and the node's `yarn.nodemanager.resource.memory-mb`. A common surprise is asking for `--executor-memory 20g` on a node cap of 20 GB: the request is 22 GB and is refused. On Kubernetes the pod's memory request and limit are both set to this sum, so the kernel's OOM killer, not Spark, ends the process when it is exceeded, and the pod shows `OOMKilled`.

**Why the container is killed while the heap looks fine.** The heap is only one term of the sum. A Python UDF holding a large pandas frame, a shuffle with many concurrent Netty connections, or thousands of threads can push the resident set size past the container limit while heap usage and GC look normal. The signature is an executor lost with `Container killed by YARN for exceeding memory limits` or exit code 137 and no `OutOfMemoryError` in the logs.

> **Tip:** Memory that the JVM does not manage is invisible in GC logs. When the heap looks healthy and containers die, raise `spark.executor.memoryOverhead` (and set `spark.executor.pyspark.memory` for Python) before touching the heap.

**Inside the heap.** From the heap, Spark first sets aside **300 MB of reserved memory** for its own internal objects (a heap smaller than 1.5 times that, 450 MB, is refused at startup). The remainder, "usable memory", is split by `spark.memory.fraction` (0.6):

- **Unified memory**: 60% of usable memory, shared by execution and storage (next topic).
- **User memory**: the other 40% and the reserved part. It holds your own data structures, objects created inside Scala or Java UDFs, and Spark's internal metadata. Spark does not account for it, so nothing stops you from filling it.

**Worked example.** `spark.executor.memory=16g`, 5 cores. Usable = 16,384 minus 300 = 16,084 MB. Unified = 0.6 times 16,084, about 9.65 GB; user about 6.4 GB. Overhead = max(384 MB, 1.6 GB) = 1.6 GB, so the container is about 17.6 GB, rounded up by the cluster manager. With 5 concurrent tasks, each can count on roughly 1.9 GB of execution memory when all are busy.

On Spark 4.3.0 with a 1 GB driver heap in local mode the executors REST endpoint reports 455,501,414 bytes (434 MB) of storage memory, which is (1,024 minus 300) times 0.6 as predicted. The JVM's own maximum heap is slightly below `-Xmx`, so real numbers can be a few percent off.

[[fig:memory_container]]

**Sizing guidance.**

| Situation | Move |
|---|---|
| JVM heap OOM, small tasks | More shuffle partitions, then more heap |
| Heap above about 32 GB | Prefer more, smaller executors: long GC pauses and no compressed oops |
| Many cores per executor | Fewer cores: each task gets a smaller share of the pool |
| PySpark job, container kills | Raise overhead or set `pyspark.memory` |

::: deeper
**Where the numbers come from in the source.** `UnifiedMemoryManager.getMaxMemory` computes `(systemMemory - reservedMemory) * memoryFraction`, with `systemMemory` from `Runtime.maxMemory` (or `spark.testing.memory`). The storage region size is `maxMemory * spark.memory.storageFraction`. If off-heap is enabled, a second pair of pools of size `spark.memory.offHeap.size` is created and split with the same storage fraction. `YarnAllocator` and `BasicExecutorFeatureStep` (Kubernetes) assemble the container request from `ResourceProfile` memory settings, which is why dynamic allocation with custom resource profiles can request different container sizes in one application.

**The legacy manager.** Before Spark 1.6 the boundaries were static (`spark.storage.memoryFraction`, `spark.shuffle.memoryFraction`). The old `StaticMemoryManager` was removed in Spark 3.0, so only the unified manager exists in 4.x and the legacy settings do nothing.

**Memory and cores.** Spark has no per-task memory limit, only a fairness rule (next topic). Setting `spark.executor.cores` higher shrinks the per-task share in the same ratio. A wide executor with 16 cores and 32 GB heap has the same 2 GB per task as 4 cores and 8 GB, but one shared JVM, one GC and one point of failure.

> **Interview:** "Executors keep getting killed, the heap is only 60% full and GC time is low. What do you do?" A strong answer: "Heap OOM would show as `OutOfMemoryError`, so this is the container limit. I look at the exit code (137, or YARN's 'exceeding memory limits' message). The container is heap plus overhead plus PySpark plus off-heap, so something outside the heap grew: Python workers, Netty buffers during a large fetch, or direct memory. For PySpark I set `spark.executor.pyspark.memory` so the budget is explicit and raise `memoryOverhead` to match; I also shrink Arrow batches and pandas group sizes. If the usage scales with concurrency, I lower cores per executor. Raising the heap is the last thing I do, because it makes the container bigger without changing what overflowed."
:::

::: check
?? Name the four components of an executor container's memory.
JVM heap, memory overhead, PySpark memory (if set) and off-heap memory (if enabled).

?? With a 10 GB heap and default settings, how much unified memory is there, and what is the container size before rounding?
0.6 times (10,240 minus 300) MB, about 5.96 GB. Overhead is max(384 MB, 1,024 MB) = 1,024 MB, so the container is about 11 GB.

?? Containers are killed with exit code 137 but heap and GC look normal. What is happening?
Memory outside the heap (Python workers, Netty or direct buffers, off-heap) exceeded the container limit. Raise `memoryOverhead`, set `spark.executor.pyspark.memory`, or reduce concurrency.
:::

::: resources
- Docs: [Tuning Spark: memory management](https://spark.apache.org/docs/latest/tuning.html#memory-management-overview) · official overview of unified memory, storage fraction and what is counted
- Docs: [Configuration: memory and overhead settings](https://spark.apache.org/docs/latest/configuration.html#application-properties) · defaults for memoryOverhead and its factor, pyspark.memory, off-heap
- Docs: [Running on YARN: memory configuration](https://spark.apache.org/docs/latest/running-on-yarn.html) · how the container request is built and rounded
- Blog: [Spark notes (Luca Canali)](https://github.com/LucaCanali/Miscellaneous/tree/master/Spark_Notes) · memory deep dives
- Book: [The Internals of Spark Core: UnifiedMemoryManager](https://books.japila.pl/apache-spark-internals/memory/UnifiedMemoryManager/) · the pools and acquire methods in source order
:::

### Unified memory: execution, storage and borrowing

::: plain
Imagine one shared kitchen counter. Cooks (running tasks) need counter space to chop and mix; the pantry shelf at one end (the cache) uses the same counter for stored dishes. When no one is cooking, the pantry may spread out. When a cook needs room, they can push the extra dishes off, but only down to a marked line near the pantry end. The pantry can never push a cook off the counter.
:::

**Two consumers, one pool.** Unified memory holds two kinds of data:

- **Execution memory** is working space for a running task: sort buffers, hash tables for joins and aggregations, shuffle write buffers. It is held only while the operator runs and is freed when the task ends.
- **Storage memory** holds data that outlives a task: blocks of cached RDDs and DataFrames (`persist`, `cache`), and broadcast variables, which each executor keeps as blocks in its block manager.

`spark.memory.storageFraction` (0.5) draws a line inside the pool: the first half is the region protected for storage. The boundary is **soft**:

1. If storage is not using its half, execution may use it. Free space is simply granted.
2. If execution is not using its half, cached data may grow into it.
3. When execution needs memory and storage has grown past the line, execution **evicts cached blocks** (least recently used first) until it has enough or storage is back at the line. Blocks of a `MEMORY_AND_DISK` level are written to disk; blocks of a `MEMORY_ONLY` level are dropped and recomputed later.
4. Storage never evicts execution memory. If execution holds the space, a new block waits or is not cached (for `MEMORY_AND_DISK` it goes to disk).

[[fig:memory_borrow]]

This is a deliberate trade: a running task failing is worse than a cache getting colder. Consequences you will see: a heavy shuffle silently evicts your cache, the Storage tab shows "Fraction Cached" below 100%, and the next action recomputes the lost partitions. If you cache a lot and also run big joins, either give the heap more room or accept spill.

**Fair sharing among tasks.** Execution memory is shared by the N tasks currently active in one executor. Each task is guaranteed at least 1/(2N) of the pool before it must spill, and may take up to 1/N. A task that asks for more than its cap blocks briefly, waiting for other tasks to release memory; if the grant still is not enough, its operator spills. The number of active tasks changes as tasks finish, so a lone straggler gets the whole pool, which is why a skewed task alone in an executor can run without spilling while the same task in a busy executor spills.

> **Pitfall:** Caching a huge DataFrame "to speed things up" in a job that also shuffles heavily often makes it slower: cached blocks above the protected line are evicted mid-job, then recomputed. Cache only data that is reused, and unpersist when finished.

**Sizing the per-task share.** For one executor, `unified / cores` is the average per-task share when all slots are busy. The 16 GB, 5-core example gives 9.65 GB / 5 = 1.9 GB. A task processes a partition; if that partition expands to more than the share in memory (rows are larger in memory than on disk, sometimes 2 to 5 times for Parquet), operators spill. The standard fix is more partitions rather than a bigger heap.

::: deeper
**Classes.** `UnifiedMemoryManager` extends `MemoryManager` and owns four pools, `ExecutionMemoryPool` and `StorageMemoryPool`, each on-heap and off-heap. `acquireExecutionMemory` first tries to shrink storage by asking `maybeGrowExecutionPool` to evict via `StorageMemoryPool.freeSpaceToShrinkPool`, which calls `MemoryStore.evictBlocksToFreeSpace`. Blocks being read by a running task are locked and cannot be evicted. `ExecutionMemoryPool.acquireMemory` implements the 1/(2N) to 1/N rule per task attempt, using `wait()` until another task releases memory. A task can request memory only through a `MemoryConsumer`, for example `ExternalSorter`, `UnsafeExternalSorter` or `BytesToBytesMap`, and the `TaskMemoryManager` tracks pages per consumer.

**Page-based allocation.** Tungsten operators (see [Tungsten](#tungsten)) acquire memory in pages. The page size defaults to a value derived from the pool size and core count, clamped between 1 MB and 64 MB (`spark.buffer.pageSize` overrides it). Pages are what `TaskMemoryManager` hands out and what spill frees.

**Off-heap mode.** With `spark.memory.offHeap.enabled=true`, execution and storage pools of `spark.memory.offHeap.size` are added, and Tungsten allocates pages in native memory via `sun.misc.Unsafe`, avoiding GC of those buffers. The size is added to the container request. It is usually worth it only for very large heaps where GC is the problem.

**Failure modes.** `Unable to acquire N bytes of memory, got 0` means a consumer could not spill enough: the memory is held by a consumer that cannot release it, usually a hash build side. A page-allocation error about a record that is too large points at a single huge row or array that cannot fit in one page.

> **Interview:** "How does Spark share memory between caching and shuffles, and what is `spark.memory.storageFraction` for?" A strong answer: "Both live in one unified pool, 60% of the heap minus 300 MB. The fraction sets a protected region for cached blocks, half the pool by default. Either side can borrow idle memory from the other. Execution can evict cached blocks above the protected region, never below it. Storage can never evict execution, because a running task has no way to give memory back except by spilling. So heavy shuffles can evict your cache but the cache cannot starve a shuffle. I would raise the fraction only for cache-heavy jobs with small shuffles."
:::

::: check
?? Can execution memory evict cached data? Can storage evict execution memory?
Execution can evict cached blocks above the storage fraction line; storage can never evict execution memory.

?? An executor has 8 GB of unified memory and 4 busy tasks. What is the minimum and maximum execution share per task?
At least 1/(2N) = 1 GB and at most 1/N = 2 GB, depending on what other tasks hold.

?? Why does the Storage tab show "Fraction Cached" below 100% after a heavy join?
The join's execution memory evicted cached blocks that were above the protected storage region.
:::

::: resources
- Docs: [Tuning Spark: memory management](https://spark.apache.org/docs/latest/tuning.html#memory-management-overview) · official explanation of eviction and storage fraction
- Article: [Spark Internals stories: The two lives of Spark's memory](https://vinodkc.github.io/sparklearning/memory/unified_memory_and_block_manager.html) · Vinod KC, how storage and execution share the block manager
- Book: [The Internals of Spark Core: UnifiedMemoryManager](https://books.japila.pl/apache-spark-internals/memory/UnifiedMemoryManager/) · acquire and evict paths
- Repo: [UnifiedMemoryManager.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/memory/UnifiedMemoryManager.scala) · the source of the pool sizing
- Spec: [SPARK-10000: Consolidate storage and execution memory management](https://issues.apache.org/jira/browse/SPARK-10000) · the design that replaced static fractions (fixed in 1.6.0)
:::

### Overhead, Python workers and streaming state

::: plain
Heap memory is the part of the building the JVM manages for you, with a caretaker (the garbage collector) who tidies up. Everything else is rented space around it: the loading dock (network buffers), the staircases (thread stacks), and the annexe where the Python workers sit. Nobody tidies the annexe, and the landlord (the cluster manager) counts all of it against your lease.
:::

**What sits outside the heap.**

| Consumer | Where it lives | Controlled by |
|---|---|---|
| Thread stacks, metaspace, JIT code | Overhead | `memoryOverhead`, JVM flags |
| Netty buffers for shuffle and RPC | Overhead (direct memory) | `memoryOverhead`, `spark.network.io.preferDirectBufs` |
| NIO and memory-mapped files | Overhead | `memoryOverhead` |
| Python workers | Separate processes, overhead unless set | `spark.executor.pyspark.memory` |
| Tungsten off-heap pages | Off-heap pools | `spark.memory.offHeap.enabled` and `size` |
| RocksDB state store | Native memory | RocksDB settings, state store memory manager |

**Python workers.** A PySpark job starts one Python daemon per executor, which forks a worker process for each task slot. The workers receive rows from the JVM over a socket (pickled, or as Arrow batches for pandas UDFs and Arrow-based APIs), run your code, and send results back. Their memory is not part of the heap at all. If `spark.executor.pyspark.memory` is not set, nothing limits them except the overhead budget, which is shared with the JVM's own off-heap needs and is only 10% of the heap by default. When it is set, it is added to the container request and is also applied as a limit to each Python worker, so a runaway worker fails with a Python `MemoryError` instead of getting the whole container killed. That is a clearer failure and a safer default for pandas-heavy jobs.

What fills Python memory: the Arrow batch (`spark.sql.execution.arrow.maxRecordsPerBatch`, default 10,000 rows; classic Python UDFs batch 100 rows by default through `spark.sql.execution.python.udf.maxRecordsPerBatch`), grouped pandas operations (`applyInPandas` materialises a whole group as one DataFrame, so a skewed group can exceed any limit), and objects your UDF caches. See [PySpark runtime and the Python-JVM bridge](#pyruntime) and [Python UDFs, pandas UDFs and Arrow](#udf) for the data path.

> **Pitfall:** A single `applyInPandas` or `groupBy().applyInPandas` group is loaded in one piece. Ten million rows in one key will not fit in a worker no matter how many partitions you configure. Fix the key skew, not the memory setting.

**Streaming state and RocksDB.** Structured Streaming keeps aggregation, join and deduplication state in a state store per partition. The default provider keeps all state in JVM heap maps, so state growth directly fills the heap and increases GC time. The RocksDB provider (`spark.sql.streaming.stateStore.providerClass` set to `org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider`) keeps state in native memory and on local disk, with changelog checkpoints to the checkpoint location. That moves state out of the heap, so it is no longer visible to GC, but it also moves it out of the unified manager's view unless the state store memory manager registers it. On Spark 4.3.0 the state store code includes a `RocksDBMemoryManager` that tracks memory per RocksDB instance and has an option for bounded memory (`boundedMemoryUsage`, `maxMemoryUsageMB` and related ratio options under the `spark.sql.streaming.stateStore.rocksdb.` prefix). Whether this memory is also counted inside the unified memory manager depends on the version, so check the release notes of the version you run before relying on it. Either way, RocksDB native memory counts against the container, so overhead must leave room for it. Streaming state is covered in the streaming sections of this course.

> **Tip:** For a streaming job with large state, size the container for heap plus RocksDB memory (block cache plus memtables for every state partition on that executor), and watch the state operator metrics in `StreamingQueryProgress`.

::: deeper
**Netty and direct memory.** The shuffle client and server allocate pooled direct buffers. With many concurrent fetches (large `spark.reducer.maxSizeInFlight`, many reducers, big blocks) the direct memory can spike. Netty's pooled allocator holds arenas per thread, so more cores means more arenas. Symptoms: container kills during the reduce side of a large shuffle, or `OutOfDirectMemoryError`. Fixes: more overhead, fewer cores, smaller in-flight limits, or `spark.network.io.preferDirectBufs=false` at a performance cost.

**Why overhead is a fraction by default.** Native memory use scales roughly with heap size and thread count, so a fixed 10% works for plain JVM jobs. It is wrong for Python, where the process memory is unrelated to the heap, which is why Kubernetes uses 0.40 for non-JVM jobs and why guides recommend setting `pyspark.memory` explicitly. On YARN the factor stays at 0.10 regardless of language, so PySpark jobs there need an explicit overhead.

**Off-heap pages and Arrow.** Arrow buffers used by the Python data path are allocated by the JVM through Arrow's own `BufferAllocator` in direct memory. They are short-lived (one batch) but count against direct memory and therefore overhead.

**Version notes.** Spark 4.0 requires Java 17 or later, which uses G1 by default; large humongous allocations (records or arrays above half a G1 region) can cause full GCs that look like memory problems.

> **Interview:** "A PySpark job with pandas UDFs is stable on small data and gets killed on large data. How do you size memory?" A strong answer: "The kills are container kills, because Python workers live outside the heap. I set `spark.executor.pyspark.memory` so each executor's Python budget is explicit, and the container request includes it. I reduce `spark.sql.execution.arrow.maxRecordsPerBatch` so a batch is smaller, check that no single group is huge if I use `applyInPandas`, and lower executor cores since workers run per slot. I would also ask whether the logic can be a built-in function, which avoids the Python process altogether."
:::

::: check
?? What lives in memory overhead, and why do PySpark jobs need more of it?
Thread stacks, metaspace, Netty and NIO buffers, and, unless `spark.executor.pyspark.memory` is set, the Python worker processes. Python memory is unrelated to heap size, so 10% is often too little.

?? What happens differently when `spark.executor.pyspark.memory` is set?
It is added to the container request and applied as a limit to Python workers, so overuse fails inside the worker instead of killing the whole container.

?? Why does moving streaming state to RocksDB not remove memory sizing work?
State leaves the heap but still uses native memory against the container limit, so overhead and RocksDB memory settings must be sized.
:::

::: resources
- Docs: [Configuration: PySpark and off-heap settings](https://spark.apache.org/docs/latest/configuration.html#application-properties) · memoryOverhead, pyspark.memory, offHeap
- Docs: [Structured Streaming: RocksDB state store implementation](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#rocksdb-state-store-implementation) · how the RocksDB provider keeps state outside the JVM heap
- Repo: [RocksDBMemoryManager.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/streaming/state/RocksDBMemoryManager.scala) · per-instance memory tracking
- Docs: [PySpark: Arrow optimization](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · batch size and memory notes for Arrow
:::

## When memory runs short

Memory limits are not failures by themselves. Spark is built so that executors under pressure slow down instead of dying, and the driver is the opposite: it has no spill. The next three topics follow what happens when memory runs out, in the executor first (spill), then in the driver, and then how to tell the cases apart from the symptoms.

### Spill: running out of execution memory

::: plain
You are sorting a huge pile of index cards on a small desk. When the desk is full, you sort what you have, tie the stack with a string and put it on the floor, then clear the desk and carry on. At the end you walk along the floor stacks and merge them. It takes longer, but you finish. The floor is the local disk, and "spill" is the name for the stacks.
:::

**Why spill exists.** Sorts, hash aggregations, shuffle writes and sort-merge joins hold their working data in execution memory. A task never gets more than its share (up to 1/N of the pool, see above). When an operator asks for more and the grant is too small, it must not fail: it writes what it holds to local disk in a form that can be merged later, frees the memory and continues. Spill therefore trades speed for survival.

**Which operators spill and how.**

| Operator | What is held | How it spills |
|---|---|---|
| Sort (`SortExec`, `UnsafeExternalSorter`) | Rows in Tungsten pages plus a pointer array | Writes a sorted run; final merge reads all runs |
| Shuffle write (map side) | Rows grouped by partition id | Sorted runs merged into one data file (see [Shuffle internals](#shuffle)) |
| Hash aggregate | Hash map of group keys and buffers | Falls back to sort-based aggregation of the remaining rows, spilling sorted runs |
| Sort-merge join | Buffered rows of the current key's matches on the right side | Spills the buffer when a key has many rows |
| Window | Buffered partition rows | Spills when the buffer exceeds its threshold |
| Hash join (shuffled hash) | The build-side hash table | **Does not spill**: runs out of memory |
| Broadcast hash join | Hash relation built on the driver, copied to each executor | **Does not spill** |

A hash table that cannot spill is the reason `ShuffledHashJoin` and large broadcasts end in OOM instead of a slow stage. Spark prefers sort-merge join by default for this reason (`spark.sql.join.preferSortMergeJoin`, true); see [Physical join strategies](#joinphys). `spark.shuffle.spill.numElementsForceSpillThreshold` forces a spill after a number of elements (default `Integer.MAX_VALUE`, so effectively memory-driven).

**Reading the numbers.** In the Stages tab, a stage shows two columns for a task or summary:

- **Spill (Memory)**: the size, in memory, of the data that was spilled. This is the deserialized, in-memory form, so it is large.
- **Spill (Disk)**: the bytes actually written, serialized and compressed, so it is smaller. The ratio between them is not a problem sign by itself; it tells you how much the data compresses.

Both are sums over all spills of the task. A task that spills twice, 300 MB each time, reports 600 MB.

Reproducing it on Spark 4.3.0 in local mode with a 1 GB driver heap (about 434 MB unified memory) and two cores:

```python
s = SparkSession.builder.master("local[2]").config("spark.driver.memory", "1g") \
      .config("spark.sql.shuffle.partitions", "2").config("spark.sql.adaptive.enabled", "false").getOrCreate()
df = s.range(0, 6_000_000, 1, 2).selectExpr("id", "cast(rand()*1e9 as long) k", "repeat('x', 40) p")
df.orderBy("k").write.format("noop").mode("overwrite").save()   # sort stage: Spill (Memory) 303 MB, Spill (Disk) 67 MB
```

The 303 MB and 67 MB came from the application's REST stage endpoint (`memoryBytesSpilled` and `diskBytesSpilled`) for the sort stage; the earlier stages spilled nothing. Two tasks each sorted a partition larger than their share of the pool, so each spilled, and the disk size is about a fifth of the memory size.

[[fig:memory_spill]]

**What spill tells you.** Spill is a symptom of tasks holding more data than their share. Read it together with the task distribution:

- Spill on **many** tasks: partitions are too large for the memory per core. Add partitions (`spark.sql.shuffle.partitions`, or let AQE coalesce and split), reduce cores per executor, or give the heap more room. Filter and project columns before the shuffle so rows are narrower.
- Spill on **a few** tasks, with long runtimes: skew. More partitions will not help because one key goes to one partition; use AQE skew-join handling, salting or isolate the hot key.
- Spill on a **map-side shuffle** stage: input split size and row width, not shuffle partition count, drive it. Check `spark.sql.files.maxPartitionBytes` (128 MB by default).

Small amounts of spill (a few hundred MB across a large stage) are harmless; heavy spill multiplies disk I/O and can dominate runtime. Disk full on `spark.local.dir` during spill produces failures that look like memory errors.

> **Tip:** Fix spill by changing the work per task, not the memory per task. Halving the partition size removes spill with no extra memory and often runs faster than a bigger heap, since GC pressure falls too.

::: deeper
**Code paths.** `UnsafeExternalSorter` is a `MemoryConsumer`: `insertRecord` calls `growPointerArrayIfNecessary` and `acquireNewPageIfNecessary`; if `TaskMemoryManager.acquireExecutionMemory` returns less than requested, `spill()` writes the in-memory sorter through `UnsafeSorterSpillWriter` to a temp file under `spark.local.dir`. `ExternalSorter` (used by `SortShuffleWriter` and RDD `sortByKey`) does the same for deserialized records, and `ExternalAppendOnlyMap` for map-side aggregation. Spills are written compressed when `spark.shuffle.spill.compress` is true (default). Task metrics `memoryBytesSpilled` and `diskBytesSpilled` are updated per spill and surface in the UI, the REST API and the event log.

**Hash aggregate fallback.** `HashAggregateExec` first uses a fast in-memory hash map (the generated `BytesToBytesMap`-based fast hash map, then a regular one). When the map cannot grow, it switches to a sort-based aggregation for the remaining input via `UnsafeKVExternalSorter`, spilling and merging sorted runs. This is why aggregations degrade smoothly while object-based aggregates (`collect_list` and typed aggregates) are more likely to OOM: their buffers are Java objects on the heap and cannot be spilled mid-group.

**Spill versus OOM.** If a consumer holds memory it cannot release (a build-side hash table, one huge row, a giant `collect_set` buffer for a single key), the pool cannot be satisfied and the task fails. The first sign is rising GC time, then `java.lang.OutOfMemoryError: Java heap space` or `Unable to acquire ... bytes of memory`. More memory helps only if the unspillable structure fits; otherwise reduce what is held per key.

**AQE and spill.** [Adaptive Query Execution (AQE)](#aqe) coalesces small shuffle partitions, which can make partitions larger and spill more if the advisory size (64 MB by default) is set too high for the executor memory per core. It can also split skewed partitions, which is the structural fix for skew-driven spill.

> **Interview:** "A stage shows 400 GB Spill (Memory) and 60 GB Spill (Disk). What does it mean and what do you do?" A strong answer: "Spill (Memory) is the in-memory size of data that was written out; Spill (Disk) is what actually hit the disk after serialization and compression, so the ratio is about 6 to 1 and that tells me how compressible it is. It means tasks needed more execution memory than their share. First I check whether it is spread evenly or concentrated in a few tasks in the task summary. Spread evenly means partitions are too big: raise partition count or reduce cores per executor. Concentrated means skew, so AQE skew handling or salting. I would also project columns before the shuffle. I would not simply raise executor memory, because the work per task is the real problem."
:::

::: check
?? What is the difference between Spill (Memory) and Spill (Disk)?
Spill (Memory) is the in-memory, deserialized size of data that was spilled; Spill (Disk) is the serialized, compressed size actually written to disk.

?? Which join builds cannot spill, and what is the consequence?
Hash tables of shuffled hash joins and broadcast hash joins. If they do not fit, the task fails with an out-of-memory error instead of slowing down.

?? Spill appears on 3 of 400 tasks, which run 10 times longer than the rest. What is wrong?
Data skew: a few keys produce oversized partitions. Use AQE skew handling, salting or a hot-key split, not more partitions.
:::

::: resources
- Docs: [Web UI: stage metrics](https://spark.apache.org/docs/latest/web-ui.html#stages-tab) · Spill (Memory) and Spill (Disk) columns and task summary
- Repo: [UnsafeExternalSorter.java](https://github.com/apache/spark/blob/master/core/src/main/java/org/apache/spark/util/collection/unsafe/sort/UnsafeExternalSorter.java) · the sorter and its spill logic
- Repo: [ExecutionMemoryPool.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/memory/ExecutionMemoryPool.scala) · the 1/(2N) to 1/N fairness rule
- Docs: [Monitoring: REST API](https://spark.apache.org/docs/latest/monitoring.html#rest-api) · stage and executor memory metrics as JSON
- Docs: [SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · shuffle partitions and AQE settings that change partition size
:::

### Driver memory

::: plain
The driver is the project manager: it never does the heavy lifting, but it holds the whole plan, a note about every task and every shuffle file, and whatever finished results people send back to it. A manager with ten tasks has a thin folder; a manager with a million tasks and a courier delivering a truckload of results needs a bigger office.
:::

**What the driver holds.**

- **Plans and metadata.** Logical and physical plans (plans of very wide or deeply iterative queries can be large), the DAG, stage and task bookkeeping, and listener data for the UI and event log. The UI keeps limited history (`spark.ui.retainedJobs` and `retainedStages` 1000, `retainedTasks` 100,000, `spark.sql.ui.retainedExecutions` 1024), so a long-running application, such as a streaming query, accumulates this.
- **Shuffle bookkeeping.** For every shuffle, a `MapStatus` per map task with compressed block sizes for every reducer. The state is on the order of map tasks times reduce partitions, so a 50,000 by 20,000 shuffle is a large structure. Large map output status arrays are broadcast to executors above `spark.shuffle.mapOutput.minSizeForBroadcast` (512k).
- **File listings and statistics.** Partition and file lists from the source, driver-side file index, and table statistics for planning. Millions of small files make this large before any task runs.
- **Collected results.** `collect()`, `take`, `toPandas()` and similar bring rows into driver memory. `spark.driver.maxResultSize` (1g by default, 0 means unlimited) aborts a job whose serialized results exceed it, which protects the driver but is a symptom of a design problem.
- **Broadcast build sides.** To broadcast a table, the driver first collects it from the executors, builds the hash relation (`HashedRelation`) in its own memory, then ships it in blocks (`spark.broadcast.blockSize`, 4m) to executors, which keep it as storage blocks. A table that fits under `spark.sql.autoBroadcastJoinThreshold` (10MB default) is cheap; a forced broadcast of a multi-GB table needs several times that size in the driver heap, because of the collected rows, the relation, and the serialized blocks.

**Settings.**

```properties
spark.driver.memory            4g     # heap, default 1g; must be set before the JVM starts (spark-submit, not in code in client mode)
spark.driver.memoryOverhead    1g     # default max(384 MB, 10% of driver memory), as for executors
spark.driver.maxResultSize     2g     # default 1g; a guard against huge collects, not a target
```

In client mode the driver JVM is already running when your code starts, so setting `spark.driver.memory` inside the `SparkSession.builder` has no effect; pass `--driver-memory` or set it in `spark-defaults.conf`. In cluster mode the driver is a container like any executor and follows the same container sums, including overhead.

**Tasks and partitions as a memory problem.** Every task adds scheduler state, every finished task adds metrics and a `MapStatus` entry, and every partition adds a block reference. Hundreds of thousands of tasks mean large memory use in the scheduler and slow UI. Typical causes are tiny input files (one task per file), a huge `spark.sql.shuffle.partitions`, and `repartition(100000)`. The fix is fewer, larger partitions (see [Choosing the partition count](#shuffle)), compaction of small files, and AQE coalescing.

> **Pitfall:** Raising `spark.driver.maxResultSize` makes a collect succeed but moves the failure to the driver heap. Write results to storage (`df.write`) and read them where needed instead of collecting.

::: deeper
**Broadcast timeline.** `BroadcastExchangeExec` runs a Spark job to collect the small side, builds the relation in a future with `spark.sql.broadcastTimeout` (300 seconds) and then calls `sparkContext.broadcast`, which stores the value on the driver's block manager and sends it to executors through `TorrentBroadcast` in `spark.broadcast.blockSize` pieces, BitTorrent style. A timeout here is often a slow collect or a driver in long GC, not a network problem. Increasing the threshold `spark.sql.autoBroadcastJoinThreshold` past what the driver can hold turns a planning optimisation into a driver OOM.

**Result transfer.** Task results larger than `spark.task.maxDirectResultSize` (default 1048576b) go through the block manager instead of the RPC, and the driver fetches them. `maxResultSize` is checked as results arrive, cancelling the job when the running total passes it. `toPandas` with Arrow (`spark.sql.execution.arrow.pyspark.enabled`) is faster, but the final pandas frame still has to fit in the driver's process memory, which for PySpark is outside the JVM heap and part of the driver container.

**Observing the driver.** The Executors tab shows the driver row with storage memory used and GC time. The `jmap -histo` of the driver process and GC logs reveal what dominates: `MapStatus` arrays, `SQLExecutionUIData` and `TaskUIData` for UI state, and broadcast `HashedRelation` objects. Setting `spark.ui.retainedTasks` and `spark.ui.retainedStages` lower shrinks UI state in long-running applications.

> **Interview:** "Your driver goes out of memory in a job that does nothing but joins and writes. Where would you look?" A strong answer: "With no collect, I look at three things. First, the number of tasks and files: a job reading a million small files has a huge listing and task state, so I compact files or raise `maxPartitionBytes`. Second, broadcasts: an oversized `autoBroadcastJoinThreshold` or a broadcast hint on a big table means the driver collects and builds the hash relation, so I lower the threshold or remove the hint. Third, shuffle shape: tens of thousands of map and reduce tasks produce a large map-output table, so I reduce partitions with AQE. I confirm with the driver's GC time and a heap histogram, then raise `spark.driver.memory` only to fit the real working set."
:::

::: check
?? Name four things the driver keeps in memory.
Plans and task metadata, map output statuses for every shuffle, collected results, and broadcast build sides while they are built and served.

?? Why does a broadcast join cause a driver OOM when the table is large?
The driver collects the table, builds the hash relation in its own heap, then splits it into blocks to send out. Several copies of the data coexist.

?? Setting `spark.driver.memory` in the builder has no effect in client mode. Why?
The driver JVM has already started when your code runs, so its heap size is fixed. Use `spark-submit --driver-memory` or `spark-defaults.conf`.
:::

::: resources
- Docs: [Configuration: application properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · driver memory, overhead and maxResultSize
- Docs: [SQL performance tuning: broadcast joins](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · autoBroadcastJoinThreshold and hints
- Repo: [BroadcastExchangeExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/exchange/BroadcastExchangeExec.scala) · how the driver collects and broadcasts
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · UI retention and event logs
:::

### Diagnosing out-of-memory failures

::: plain
A doctor does not treat "pain"; they ask where it hurts, since a headache and a sore knee have different causes. An out-of-memory failure is the same: the message, the exit code and the place it happened tell you which of the four memories (heap, container, Python, driver) is short, and each has its own medicine.
:::

**Start from the evidence.** Four clues narrow the cause quickly:

1. **Which process died**: an executor, the driver, or a Python worker. The Executors tab shows dead executors with a removal reason; the driver log shows `ExecutorLostFailure (executor N exited caused by one of the running tasks) Reason: ...`.
2. **The exact message**: `java.lang.OutOfMemoryError: Java heap space` is the heap; `GC overhead limit exceeded` is a heap that is nearly full of live data; `Direct buffer memory` points at Netty; `Container killed by YARN for exceeding memory limits` or Kubernetes `OOMKilled` (exit code 137) means the container limit; a Python `MemoryError` or a `Python worker exited unexpectedly` points to the worker.
3. **When it happens**: during a shuffle read (Netty and fetch), a sort or join (execution memory), a cache (storage), a `collect` or broadcast (driver), or a UDF (Python).
4. **How it is spread**: every task or only a few. Uniform failure means too much data per task for the memory; failure in a few means skew.

| Symptom | Likely cause | Fix |
|---|---|---|
| `OutOfMemoryError: Java heap space` in a task | Too much data per task, skew, large hash build side | More partitions, fix skew, fewer cores per executor, avoid broadcasting or hash-joining large tables |
| `GC overhead limit exceeded`, high GC time | Heap nearly full of live objects (caches, object aggregates, UDF structures) | Prefer DataFrames over RDDs, drop unneeded caches, smaller partitions, more heap |
| Container killed, exit 137, heap looks fine | Off-heap, Netty or Python memory above overhead | Raise `memoryOverhead`, set `pyspark.memory`, smaller Arrow batches, fewer cores |
| Driver `OutOfMemoryError` | Collect, large broadcast, huge task or file counts | Write instead of collect, lower broadcast threshold, fewer partitions and files, `--driver-memory` |
| Heavy spill, slow tasks | Partitions too large for the per-task share | More shuffle partitions, AQE, project columns early, fewer cores |
| `Unable to acquire ... bytes of memory` | An operator cannot spill (build side, giant record) | Avoid the structure: broadcast smaller side, split the hot key |
| `Fraction Cached` under 100% | Execution evicted cache | Cache less, raise memory, accept recompute |

**A worked investigation.** A nightly PySpark job on YARN with `--executor-memory 8g --executor-cores 4` loses executors in the final aggregation. The logs say `Container killed by YARN for exceeding memory limits. 9.3 GB of 9 GB physical memory used`. The reasoning: the container request is 8 GB heap plus max(384 MB, 0.8 GB) overhead, so 8.8 GB, rounded to 9 GB by the scheduler. The heap in the UI is only 5 GB used, so the heap is not the issue. The job has a pandas UDF; four workers at about 1 GB each plus Netty buffers fill the 0.8 GB overhead and more. The fix is `spark.executor.pyspark.memory=2g`, `spark.executor.memoryOverhead=1g`, so the container becomes about 11 GB. If the node cap is below that, drop cores from 4 to 3 and also lower `maxRecordsPerBatch`. The investigation changed settings by reading the sum, not by raising the heap.

> **Pitfall:** Doubling `spark.executor.memory` for every OOM is the most common wrong fix. It increases the container and can make bin-packing and scheduling worse, yet leaves Python and Netty untouched. Match the fix to the memory that overflowed.

> **Tip:** Turn on GC logging for a diagnosis run, for example `spark.executor.extraJavaOptions=-Xlog:gc*` on Java 17 and later, and watch executor memory over time in the Executors tab or a metrics sink (`spark.metrics.executorMetricsSource.enabled`). A sawtooth that never drops is a leak or live data; a spike at a stage start is the shuffle.

::: deeper
**Executor metrics.** Spark tracks executor-level memory metrics (JVM heap and off-heap used, direct and mapped pool use, and process tree memory when `spark.executor.processTreeMetrics.enabled` is true) and reports them through heartbeats. Peak values appear in the REST API under executor and stage `peakExecutorMetrics`. They tell you whether the process tree, not the heap, approached the container limit. These exist so that a killed container no longer leaves you guessing.

**Kubernetes specifics.** The kernel's cgroup OOM killer reacts to resident memory including page cache for memory-mapped files in some configurations. Shuffle files on `emptyDir` volumes backed by memory (`tmpfs`) count against the pod memory too, so a memory-backed `spark.local.dir` makes spill and shuffle data consume the container budget. Use disk-backed volumes for scratch space.

**Right-sizing executors.** A standard compromise is 4 to 5 cores per executor with 4 to 8 GB of heap per core. Fewer, larger executors waste less on per-JVM overhead, but a single GC pause or a lost executor costs more, and heaps above about 32 GB lose compressed object pointers. Review on a per-job basis: shuffle-heavy and skewed jobs want smaller per-core shares to be traded for more partitions, not more cores.

> **Interview:** "Give me your checklist for an out-of-memory failure in production." A strong answer: "I first identify which process and which memory, from the message and exit code. Driver or executor? Heap error or container kill? Then I look at where in the plan it happened and how it is spread across tasks. Uniform and during sort or join means partitions are too large for the memory per core, so I raise partitions or lower cores and project columns. A few tasks means skew, so AQE skew handling or salting. A container kill with a healthy heap means overhead, Python or Netty, so I set `pyspark.memory` and raise overhead. A driver failure means collect, a broadcast or too many tasks. I change one thing, rerun and compare spill, GC time and peak memory, rather than doubling memory."
:::

::: check
?? An executor is lost with exit code 137 and the heap was only 60% used. Which setting do you change first?
`spark.executor.memoryOverhead` (and `spark.executor.pyspark.memory` for PySpark), because the container limit, not the heap, was exceeded.

?? A job has `java.lang.OutOfMemoryError: Java heap space` in 3 tasks out of 2,000. What do you suspect?
Data skew in those tasks, such as a hot key; use AQE skew handling or salting rather than a larger heap.

?? Why can raising `spark.executor.memory` fail to fix an OOM?
The failing memory may be overhead, Python or the driver, none of which the heap setting changes, and the bigger container may be harder to schedule.
:::

::: resources
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · executors and stages tabs for memory and spill
- Docs: [Monitoring: executor metrics](https://spark.apache.org/docs/latest/monitoring.html#executor-metrics) · heap, off-heap and process tree memory metrics
- Blog: [Spark notes (Luca Canali)](https://github.com/LucaCanali/Miscellaneous/tree/master/Spark_Notes) · memory monitoring and executor metrics walk-throughs
- Docs: [Running Spark on Kubernetes: local storage](https://spark.apache.org/docs/latest/running-on-kubernetes.html#local-storage) · memory-backed scratch volumes and pod memory
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Container size | `spark.executor.memory` + `memoryOverhead` + `pyspark.memory` (if set) + `memory.offHeap.size` (if enabled) |
| Default overhead | max(384 MB, 10% of heap); Spark docs give 40% for non-JVM jobs on Kubernetes |
| Reserved memory | 300 MB; heap below 450 MB is refused |
| Unified memory | `spark.memory.fraction` (0.6) times (heap minus 300 MB) |
| User memory | The remaining 40%; unaccounted for by Spark |
| Storage protected region | `spark.memory.storageFraction` (0.5) of unified memory |
| Eviction rules | Execution evicts cache above the line; storage never evicts execution |
| Per-task execution share | Between 1/(2N) and 1/N of the pool for N active tasks |
| 16 GB heap example | Unified 9.65 GB, user 6.4 GB, container about 17.6 GB |
| Python memory | Outside the heap; set `spark.executor.pyspark.memory` to bound it |
| Arrow batch | `spark.sql.execution.arrow.maxRecordsPerBatch` 10,000 rows |
| Spill (Memory) | In-memory size of data that was spilled |
| Spill (Disk) | Serialized, compressed bytes written to disk |
| Cannot spill | Shuffled hash join and broadcast build tables, giant single records |
| Spill on many tasks | Partitions too large: add partitions or cut cores |
| Spill on few tasks | Skew: AQE skew handling or salting |
| Driver heap | `spark.driver.memory` 1g, set before the JVM starts in client mode |
| Collect guard | `spark.driver.maxResultSize` 1g |
| Broadcast limit | `spark.sql.autoBroadcastJoinThreshold` 10MB, timeout 300 seconds |
| Exit code 137 / OOMKilled | Container limit exceeded, not heap |

### Practice

::: try
**1. Compute the layout.** An executor has `spark.executor.memory=24g`, `spark.executor.cores=6`, default overhead and no PySpark or off-heap memory. Compute unified memory, user memory, the container size and the average execution memory per task.
:::

?? Answer to 1
Usable = 24,576 minus 300 = 24,276 MB. Unified = 0.6 times 24,276 = 14,566 MB (about 14.2 GB); user = about 9,710 MB (9.5 GB). Overhead = max(384 MB, 2,458 MB) = 2,458 MB, so the container is about 27,034 MB, about 26.4 GB. With 6 busy tasks, the average is 14,566 / 6 = 2,428 MB, about 2.4 GB each.

::: try
**2. Cache versus shuffle.** A job caches a 14 GB DataFrame (in-memory size) and then runs a large join. The executors have 20 GB of unified memory in total, and the cache is spread evenly across them. After the join, the Storage tab shows about 70% cached. Explain what happened and give two ways to fix it.
:::

?? Answer to 2
The protected storage region is only half of the unified pool, so with 20 GB in total, 10 GB is safe. Any cached data above that, plus anything stored in space borrowed from execution, can be evicted when the join needs memory. Here 14 GB is 4 GB above the 10 GB line, so up to 4 GB of blocks can be evicted (about 70% of the cache survives at worst, since cached data below the line is never evicted), and the next action recomputes the lost partitions. Fixes: use `MEMORY_AND_DISK` so evicted blocks go to disk rather than disappearing, give executors more heap or fewer cores, cache less (project columns before caching), or unpersist before the join.

::: try
**3. Reproduce spill.** On Spark 4.3.0 in local mode with `spark.driver.memory=1g`, sort six million rows so that the sort stage spills, and read the spill figures from the stage page or REST API. Then halve the partition size and observe the change.
:::

?? A solution to 3
Use the snippet in the spill topic (two partitions, AQE off, `orderBy` into the `noop` sink). The sort stage reports about 303 MB Spill (Memory) and 67 MB Spill (Disk). Raising the partition count (for example `spark.range(0, 6_000_000, 1, 8)` and `spark.sql.shuffle.partitions=8`) cuts the per-task data below the share of the pool, so spill falls sharply or disappears, with no extra memory.

::: try
**4. Production incident.** A PySpark job on YARN uses `--executor-memory 10g --executor-cores 5`. The final stage loses executors with `Container killed by YARN for exceeding memory limits`. The Executors tab shows heap used about 4 GB. The driver log shows no `OutOfMemoryError`. Diagnose it and propose settings, naming the container size you would request.
:::

?? A solution to 4
The container request is 10 GB plus max(384 MB, 1 GB) = 11 GB, and the heap is only 40% used, so the heap is not the problem: five Python workers (pandas UDFs or large Arrow batches) plus Netty buffers exceed the 1 GB overhead. Set `spark.executor.pyspark.memory=2g` (explicit and enforced per worker) and `spark.executor.memoryOverhead=1g`, lower `spark.sql.execution.arrow.maxRecordsPerBatch`, and check for a skewed `applyInPandas` group. The container becomes 10 + 1 + 2 = 13 GB; if the node cap blocks it, reduce the heap to 8g (the heap is underused) or the cores to 4.

::: try
**5. Driver OOM.** A join job with no collect fails in the driver with `OutOfMemoryError` right after planning, while reading a table of 2 million small files. List what you check and change.
:::

?? A solution to 5
Check the number of input files and tasks (2 million tasks of scheduler state, file listing and statistics), then any broadcast hint or very high `autoBroadcastJoinThreshold`. Compact the table into larger files (or use a lakehouse format with compaction, see [Data Engineering: lakehouse](index.html#lakehouse)), raise `spark.sql.files.maxPartitionBytes`, remove oversized broadcasts, and only then raise `--driver-memory`.

### What comes next

The next section, [Physical join strategies](#joinphys), builds on this one. Broadcast hash joins, shuffled hash joins and sort-merge joins differ most in how they use memory: which structures they build, which can spill and which cannot, and what that means for the driver. With the memory model from this section you can predict which strategy will fail first on a given dataset and choose the one that fits.
