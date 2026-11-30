This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Three memory budgets, not one

::: plain
When people say "the executor ran out of memory" they can mean three different things, and each has a different fix:
:::

1. the **JVM heap** filled up (`java.lang.OutOfMemoryError`);
2. the **container** exceeded its limit and the cluster manager killed it (YARN "exceeding memory limits", Kubernetes `OOMKilled`, exit code 137);
3. a **Python worker** ran out of memory and crashed.

[[fig:memory]]

### The container

The cluster manager enforces a limit on the whole process tree:

```text
container = spark.executor.memory            (JVM heap)
          + spark.executor.memoryOverhead    (default max(384 MB, 10% of heap))
          + spark.executor.pyspark.memory    (if set)
          + spark.memory.offHeap.size        (if off-heap is enabled)
```

**Overhead** covers everything the JVM uses outside its heap: thread stacks, class metadata, Netty network buffers, memory-mapped files, and, if `spark.executor.pyspark.memory` is not set, the **Python worker processes**. That last point is why PySpark jobs so often get killed with a healthy heap.

### Inside the heap

Of the heap, Spark first sets aside **300 MB of reserved memory**. The rest is split by `spark.memory.fraction` (0.6):

- **Unified memory** (60% of heap minus 300 MB) is shared by:
  - **execution memory**: hash tables for joins and aggregations, sort buffers, shuffle buffers;
  - **storage memory**: cached blocks and broadcast variables.
- **User memory** (the remaining 40%): your own data structures, UDF objects in Scala/Java, and Spark's internal metadata.

**Worked example.** `spark.executor.memory=16g`: usable = 16,384 − 300 = 16,084 MB. Unified = 0.6 × 16,084 ≈ 9.65 GB; user ≈ 6.4 GB. Overhead = max(384 MB, 1.6 GB) = 1.6 GB, so the container requests about 17.6 GB. With 5 cores, the ~9.65 GB of unified memory is shared by up to 5 concurrent tasks, so each task can count on roughly 1.9 GB of execution memory when all are busy.

#### Borrowing between execution and storage

The boundary inside unified memory is soft:

- Execution can borrow free storage memory, and can **evict cached blocks** to reclaim memory down to `spark.memory.storageFraction` (0.5 of unified memory). Cached blocks below that line are protected.
- Storage can borrow free execution memory, but can never evict execution memory; it waits or drops its own blocks.

This design favours keeping running tasks alive over keeping caches warm. A practical consequence: heavy shuffles can silently evict your cache, and the Storage tab shows "fraction cached" below 100%.

### Per-task memory and spill

Execution memory is shared fairly among running tasks: with N active tasks, each gets between 1/(2N) and 1/N of the pool. When a task cannot get more, sorts and aggregations **spill** sorted runs to local disk and merge them later. Spill is slower but safe. A hash table that cannot spill (some build sides of hash joins, or very large single records) can still fail with OOM.

In the stage page, **Spill (memory)** is the in-memory size of data that was spilled and **Spill (disk)** is its serialized size on disk (usually much smaller). Spill on many tasks means partitions are too big: increase the number of partitions. Spill concentrated in a few tasks means skew.

### Driver memory

The driver holds query plans, task and stage metadata, map output statuses for every shuffle, results of `collect` and `toPandas`, and the **build side of broadcast joins** (it collects the small table and builds the hash relation before broadcasting it). Large broadcasts, huge numbers of tasks or files, and collects are the usual causes of driver OOM. `spark.driver.maxResultSize` (1g) protects against oversized collects.

### Streaming and Python

- The **RocksDB state store** keeps streaming state off the JVM heap on local disk with a memory cache; since Spark 4.1 its memory is accounted inside the unified memory manager, which makes it easier to bound.
- Python workers live outside the heap. Set `spark.executor.pyspark.memory` explicitly for pandas-heavy jobs, and reduce `spark.sql.execution.arrow.maxRecordsPerBatch` if batches are too big.

### A diagnosis table

| Symptom | Likely cause | Fix |
|---|---|---|
| `OutOfMemoryError: Java heap space` in a task | Too much data per task, skew, large hash build side | More partitions, fix skew, fewer cores per executor, avoid broadcasting large tables |
| `GC overhead limit exceeded`, high GC time | Heap nearly full of live objects | Same as above; smaller heaps; prefer DataFrames over RDDs |
| Container killed, exit 137, heap looks fine | Off-heap, Netty or Python memory exceeded overhead | Raise `memoryOverhead`, set `pyspark.memory`, smaller Arrow batches |
| Driver OOM | collect/toPandas, big broadcast, huge task counts | Write instead of collect, lower broadcast threshold, fewer partitions/files |
| Heavy spill, slow tasks | Partitions too large | More shuffle partitions, AQE, filter earlier |

### Check yourself

::: check
?? Name the four components of an executor container's memory.
JVM heap, memory overhead, PySpark memory (if set) and off-heap memory (if enabled).

?? With a 10 GB heap and default settings, how much unified memory is there?
0.6 × (10,240 − 300) MB ≈ 5.96 GB, shared by execution and storage.

?? Can execution memory evict cached data? Can storage evict execution memory?
Execution can evict cached blocks above the storage fraction; storage can never evict execution memory.

?? A PySpark job's containers keep getting killed while GC and heap usage look normal. What is happening?
Python worker memory (or other non-heap memory) is exceeding the overhead budget. Set `spark.executor.pyspark.memory` or raise overhead, and reduce batch or group sizes.

?? What does spill tell you, and what do you do about it?
Tasks need more execution memory than they get; increase the number of partitions (or fix skew if spill is concentrated in a few tasks).

?? Why can a broadcast join cause a driver OOM?
The driver collects the small side and builds the hash relation in its own memory before broadcasting it.
:::

## Executor memory layout

The essentials of this area, one topic at a time.

### Container memory = heap (`spark.executor.memory`) + overhead (`memoryOverhead`, default max(384 MB, 10%)) + PySpark memory + off-heap

YARN and Kubernetes kill a container that exceeds this total, regardless of how much heap is free.

### Reserved memory (300 MB)

Fixed memory Spark keeps for its own internal objects; the fractions below apply to heap minus 300 MB.

### Unified memory: `spark.memory.fraction` (0.6) split into execution and storage

60% of (heap minus 300 MB) is shared by execution (shuffles, joins, sorts, aggregations) and storage (cache, broadcast).

### `spark.memory.storageFraction` (0.5) and borrowing between execution and storage

Either side can borrow free memory from the other. Execution can evict cached blocks down to the storage fraction; storage cannot evict execution memory.

### User memory: your objects, UDF data structures, metadata

The remaining 40% holds user data structures and Spark metadata. Large Python-side structures do not live here; they live in the Python worker.

### What lives in overhead: thread stacks, NIO buffers, Netty, Python workers when `pyspark.memory` is unset

Non-heap JVM memory plus, unless `spark.executor.pyspark.memory` is set, the Python worker processes.

### RocksDB state store memory now counted in unified memory (4.1)

In Spark 4.1 RocksDB state store memory is accounted in the unified memory manager, making streaming memory easier to bound.

## Driver memory

The essentials of this area, one topic at a time.

### What the driver holds: plans, task metadata, broadcast build side, collected results

The driver builds the broadcast relation before sending it, so a large broadcast needs driver memory too.

### `spark.driver.memory`, `spark.driver.maxResultSize`

Raise driver memory for large plans, many partitions or broadcasts; `maxResultSize` protects the driver from huge collects.

### Large numbers of tasks and partitions as a driver memory problem

Hundreds of thousands of tasks or files mean a lot of per-task state, map statuses and listing results on the driver.

## Spill

The essentials of this area, one topic at a time.

### When execution memory runs out: sort and aggregation spill to disk

Operators write sorted runs to local disk and merge them later, trading speed for not failing.

### Spill (memory) vs spill (disk) metrics and what they mean

Spill (memory) is the deserialized in-memory size of spilled data; spill (disk) is its serialized size on disk, usually much smaller.

### Why spill is a symptom of too-large partitions

Spill means each task handles more data than fits; more partitions (or fixing skew) usually removes it.
