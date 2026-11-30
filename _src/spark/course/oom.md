This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### First question: which memory?

::: plain
"The job failed with out-of-memory" is not a diagnosis. Find out **where** memory ran out, because each place has a different cause and fix.
:::

[[fig:oomTree]]

| Where | What you see | Most common causes |
|---|---|---|
| Driver heap | `java.lang.OutOfMemoryError` in the driver log; `SparkContext was shut down` | `collect`/`toPandas`, large broadcast, huge task or file counts |
| Driver result limit | `Total size of serialized results ... is bigger than spark.driver.maxResultSize` | A collect too large for the 1g safety limit |
| Executor heap | `OutOfMemoryError: Java heap space` or `GC overhead limit exceeded` in task errors | Oversized partitions, skew, explode, giant rows, collect_list on hot keys |
| Container | `Container killed by YARN for exceeding memory limits`; Kubernetes `OOMKilled`, exit code 137 | Overhead exceeded: Python workers, Arrow buffers, off-heap, Netty |
| Python worker | `Python worker exited unexpectedly (crashed)` | Grouped pandas UDF over a huge group, large Arrow batches |

### Driver OOM

**Symptoms.** The driver dies; every later error says the SparkContext was shut down. Look for the *first* error in the driver log.

**Causes and fixes.**

- `collect()` or `toPandas()` on a large result. Write it to storage instead, aggregate first, or use `toLocalIterator()` to stream partitions.
- Broadcast joins: the driver collects the small side and builds the hash relation. A "small" table that is 2 GB on disk can be many GB in memory. Lower `spark.sql.autoBroadcastJoinThreshold`, remove a forced broadcast hint, or project the table to fewer columns.
- Too many tasks or files: map statuses for a shuffle with 50,000 × 50,000 blocks, or listings of millions of files, live on the driver. Reduce partition counts and compact files.
- Raise `spark.driver.memory` only after removing the cause.

### Executor heap OOM

**Symptoms.** Tasks fail with `Java heap space` or `GC overhead limit exceeded`, often after a long GC-heavy struggle. If only some tasks fail, suspect skew; if all fail, partitions are simply too big.

**Fixes**, in order of preference:

1. **More, smaller partitions**: raise `spark.sql.shuffle.partitions` (or let AQE coalesce from a higher number) or lower `maxPartitionBytes`.
2. **Fix skew** (AQE skew join, salting, broadcast).
3. **Avoid memory-hungry operations**: `collect_list` over hot keys, exploding huge arrays, very wide rows, Scala/Java UDFs building big structures.
4. **Give each task more memory**: fewer cores per executor (fewer concurrent tasks sharing the heap) or a bigger heap.
5. **Do not cache what you do not reuse**; caches compete with execution memory.

### Container killed: the PySpark classic

```text
ExecutorLostFailure (executor 7 exited caused by one of the running tasks)
Reason: Container killed by YARN for exceeding physical memory limits. 19.1 GB of 18 GB physical memory used.
Consider boosting spark.executor.memoryOverhead.
```

The JVM heap may be fine. What exceeded the limit was memory **outside** the heap: Python worker processes (which come out of overhead unless `spark.executor.pyspark.memory` is set), Arrow buffers, off-heap allocations, or Netty network buffers.

**Fixes:** set `spark.executor.pyspark.memory` (which adds a dedicated Python budget to the container), raise `spark.executor.memoryOverhead` (for example to 20-25% of heap for pandas-heavy jobs), lower `spark.sql.execution.arrow.maxRecordsPerBatch`, and fix the code that holds big Python objects.

### Python worker crashes

`applyInPandas` and other grouped functions load a whole group into one Python process. If one key has 300 million rows, that group cannot fit anywhere.

```python
# Split each large group into sub-groups, process, then combine results
salted = df.withColumn("sub", (F.rand() * 16).cast("int"))
partial = salted.groupBy("store", "sub").applyInPandas(per_group_stats, schema)
final = partial.groupBy("store").agg(...)   # combine partial results
```

Other fixes: aggregate in Spark before the pandas function, use iterator-based grouped APIs (Spark 4.2), and set `spark.executor.pyspark.memory`.

### How to answer in an interview

> **Interview:** "A job fails with OOM. What do you do?" Ask or determine **where**: driver, executor heap, container or Python. Then name the evidence (driver log vs task error vs container exit code 137), the root cause you expect for that place, the fix, and how you would prevent recurrence (partition sizing, skew detection, memory budgets in job templates, alerts on spill and GC).

### Check yourself

::: check
?? How do you tell a heap OOM from a container kill?
A heap OOM shows `java.lang.OutOfMemoryError` in the task or driver log; a container kill shows the cluster manager's message (exceeding memory limits, OOMKilled, exit code 137) and the executor is lost.

?? Only 3 of 2,000 tasks fail with `Java heap space`. What is your first suspicion?
Skew: those tasks process far more data than the others.

?? Why does a broadcast join sometimes crash the driver?
The driver collects the small side and builds the hash relation in its own memory before broadcasting; a table larger than expected in memory exhausts the driver heap.

?? A pandas UDF job gets containers killed. Name three fixes.
Set `spark.executor.pyspark.memory`, raise `spark.executor.memoryOverhead`, lower the Arrow batch size, and split or pre-aggregate large groups.

?? Why lower executor cores to fix an executor OOM?
Fewer tasks run concurrently in the same heap, so each gets a larger share of execution memory.
:::

## Driver OOM

The essentials of this area, one topic at a time.

### `java.lang.OutOfMemoryError` on the driver after `collect` or `toPandas`

The driver tried to hold the whole result. Write the result to storage, aggregate first, or use `toLocalIterator`.

### `Total size of serialized results of N tasks is bigger than spark.driver.maxResultSize`

A safety limit (1g) stopped a large collect before it crashed the driver. Raise it only if the result genuinely must come to the driver.

### Broadcasting a table too large for the driver

The driver collects the broadcast side before sending it. Lower the broadcast threshold or remove the broadcast hint.

### Too many partitions or files: task metadata and file listing on the driver

Hundreds of thousands of tasks or files consume driver memory for statuses and listings. Compact files and reduce partitions.

### Fixes: write instead of collect, increase driver memory, reduce partitions, avoid driver-side loops

Fix the cause first; raise `spark.driver.memory` only when the driver legitimately needs more.

## Executor OOM

The essentials of this area, one topic at a time.

### `OutOfMemoryError: Java heap space` in tasks

A task needed more execution memory than available, often while building a hash table or holding a huge row.

### `GC overhead limit exceeded`

The JVM spent almost all its time collecting garbage while freeing almost nothing, which is a heap-pressure OOM in disguise.

### Causes: huge partitions, skew, explode, wide rows, large broadcast, `collect_list` on hot keys

Almost always too much data in one task, or an operation that builds a big in-memory structure.

### Fixes: more partitions, fix skew, increase memory, reduce cores per executor, avoid caching too much

Fewer cores per executor gives each concurrent task more memory; more partitions makes each task smaller.

## Container and overhead kills

The essentials of this area, one topic at a time.

### `Container killed by YARN for exceeding memory limits. X GB of Y GB physical memory used`

Total process memory exceeded heap plus overhead. The heap may have been fine; something outside the heap grew.

### Kubernetes `OOMKilled` / exit code 137

The same problem on Kubernetes: the kernel killed the pod for exceeding its memory limit.

### Causes: off-heap use, Netty buffers, Python workers, Arrow buffers

PySpark jobs are especially prone because Python workers live outside the JVM heap.

### Fixes: raise `spark.executor.memoryOverhead`, set `spark.executor.pyspark.memory`, lower Arrow batch size

Budget non-heap memory explicitly and reduce the size of Arrow batches sent to Python.

## Python-side OOM

The essentials of this area, one topic at a time.

### Python worker crashes: `Python worker exited unexpectedly (crashed)`

The Python process died, often killed for memory, or crashed in native code.

### Grouped pandas UDF on a huge group

`applyInPandas` must hold an entire group in one worker; one hot key can exceed its memory.

### Fix: salt groups, use Iterator APIs (4.2), increase pyspark memory

Split large groups, use iterator-based grouped APIs that stream batches, or give Python more memory.
