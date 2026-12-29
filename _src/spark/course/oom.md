This section is for engineers who run PySpark jobs on YARN or Kubernetes and have been paged by a job that "ran out of memory". It assumes [Memory management](#memory) (the unified memory pool, execution versus storage, off-heap), [GC tuning and heap sizing](#gc), [Profiling CPU, memory and Python](#profiling) and the Python execution model from [Python performance](#pyperf). Out-of-memory failures are the most common production incident in Spark, and a senior interview almost always asks how you would debug one.

**What you will be able to do afterwards**

- Classify any memory failure in two minutes as driver heap, driver result limit, executor heap, container kill or Python worker death, using the exact log text and exit codes.
- Explain what lives in the driver, what an executor heap is divided into, and what a container is made of, and do the arithmetic that shows which of them was too small.
- Pick the right fix for each class (change the data layout, change the query, change the resource request) and avoid the fixes that only hide the problem.
- Remove the largest self-inflicted source of Python memory trouble, a grouped pandas function that loads a whole group at once.

**The mental model.** A Spark application runs several processes, and each has its own memory limit. The driver is one JVM. Each executor is one JVM inside one container (a YARN container or a Kubernetes pod), and each concurrently running Python task adds one more process in the same container. "Out of memory" means one of those limits was hit, and **which limit decides everything**: the JVM throws `OutOfMemoryError` when its own heap is full, but the operating system or the cluster manager kills the whole process when the *total* memory of the container exceeds its request, even if the heap is half empty. The two failures look different in the logs, have different causes and need different fixes. The work in this section is to read the evidence, find the limit that was hit, and size the right thing.

[[fig:oomTree]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Finding the failing limit

Before changing any setting, find out which limit was hit. The first topic is the triage: where each failure is reported, what text it prints, and how to find the first error rather than the loud ones that follow it. The later topics then take the classes one at a time, driver, executor heap, container and Python.

### Triage: which memory ran out?

::: plain
A building has a fuse box with a separate fuse for each floor, and a main breaker for the whole building. A blown fuse means one floor drew too much power; a tripped main breaker means the total was too high even though no single floor was over its limit. "The power went out" tells you nothing until you look at which one tripped. Memory failures work the same way: the heap is one fuse, the container is the main breaker.
:::

**The five classes.** Every memory failure in Spark falls into one of these. The table is the whole triage; the rest of the section explains each row.

| Where | What you see | Where to look | Typical cause |
|---|---|---|---|
| Driver heap | `java.lang.OutOfMemoryError` in the driver log, then every later error says the SparkContext was shut down | Driver log (client mode: the submit console; cluster mode: the driver container log) | `collect`, `toPandas`, a large broadcast build, huge task or file counts |
| Driver result limit | `Total size of serialized results of N tasks (X) is bigger than spark.driver.maxResultSize` | Exception on the action in your code | A collect larger than the 1g safety limit |
| Executor heap | `java.lang.OutOfMemoryError: Java heap space` or `GC overhead limit exceeded` inside a failed task | Task failure reason in the stage page, executor `stderr` | Oversized partitions, skew, huge rows, big in-memory structures |
| Container kill | `Container killed by YARN for exceeding memory limits`; Kubernetes `OOMKilled`; exit code 137 | YARN NodeManager and ResourceManager diagnostics, `kubectl describe pod`, the Executors tab "lost executor" reason | Memory outside the heap: Python workers, Arrow buffers, off-heap, Netty, thread stacks |
| Python worker | `Python worker exited unexpectedly (crashed)`, often with a `java.io.EOFException` | Executor `stderr`, plus the container events if the kernel killed it | A grouped pandas function over a huge group, large Arrow batches, a native library |

**Reading the evidence in order.** Use this sequence every time, because each step rules out a class.

1. **Find the first error, not the last.** A driver OOM produces hundreds of follow-on lines ("SparkContext was shut down", "RpcEnv already stopped"). Scroll to the earliest `ERROR` or `Exception` in time order. In cluster mode, fetch the driver log from the cluster manager (`yarn logs -applicationId <id>` on YARN, `kubectl logs <driver-pod>` on Kubernetes).
2. **Did a task fail, or did an executor disappear?** A failed task has a reason in the stage page. An executor that vanished shows "ExecutorLostFailure" with the cluster manager's message. A Java exception in a task means the JVM survived long enough to report it, which means the **heap** limit was hit. An executor that disappears with no Java exception means the process was killed from outside, which means the **container** limit was hit.
3. **Check the exit code.** Exit code 137 is 128 plus signal 9: the process was killed with `SIGKILL`, normally by the kernel's out-of-memory killer or by a container runtime enforcing a memory limit. On Kubernetes, `kubectl describe pod` prints `Reason: OOMKilled` under "Last State". On YARN the NodeManager kills the container and says so in its diagnostics (exit 143 is a normal `SIGTERM` stop that YARN sends after it decides to kill).
4. **Count the failures.** If a handful of tasks out of thousands failed, one partition is far larger than the others (skew, see [Data skew](#skew)). If every task of one stage fails, partitions are too big for the memory share each task gets. If executors die at random times under a Python workload, suspect the Python side.
5. **Open the Spark UI.** The stage page's task table shows, per task, Duration, GC Time, Input Size, Shuffle Read Size and Spill. A failing task usually shows a very large input or shuffle read compared with the median. The Executors tab shows peak JVM heap, off-heap and (with process-tree metrics enabled) Python and total process memory. See [The Spark UI](#ui) and [Metrics and monitoring](#metrics).

> **Tip:** Turn on `spark.executor.processTreeMetrics.enabled` for PySpark jobs. It adds the resident memory of the executor's whole process tree (JVM plus Python workers) to the executor metrics, which is the number the container limit is compared with. Without it the UI reports only the JVM.

> **Pitfall:** Do not raise `spark.executor.memory` as the first reaction. If the failure is a container kill, a bigger heap makes the container request bigger and the heap *fills more*, so the gap to the limit can shrink. If the failure is skew, a bigger heap hides the problem until the hot key grows.

::: deeper
**Why the JVM can report and the container cannot.** When the heap is full, the JVM allocation path throws `OutOfMemoryError` in the thread that asked for memory. That thread is a task thread, so Spark catches it at the task boundary (`Executor.TaskRunner`), reports `TaskFailedReason` to the driver with the stack trace, and the executor usually keeps running. Spark treats an `OutOfMemoryError` as a fatal error in some code paths: `SparkUncaughtExceptionHandler` can exit the executor (exit code 52 is the one Spark uses for an OOM there). A process killed by `SIGKILL` has no chance to say anything, so the driver only learns that the executor's heartbeat and RPC connection stopped, then asks the cluster manager why and prints that answer.

**The retry loop.** A task that fails with a Java OOM counts toward `spark.task.maxFailures` (default 4) for that task, and after four failures the stage and the job abort. A container kill is similar in effect: the driver marks the executor lost and reschedules its running tasks elsewhere, and the loss is charged to the tasks that were running on it when the cause is the application (the details are in [Shuffle, executor-loss and task failures](#shufflefail)). The usual picture for a hot partition is therefore a loop: the same task lands on a fresh executor, exhausts it again, and the job spends minutes cycling through executors before it aborts.

> **Interview:** "A job fails with out-of-memory. What do you do?" A good answer starts with a question rather than a setting: "Where did it run out?" Then: "I check whether it is the driver or an executor from the first error in the logs; whether a task raised a Java exception, which means the heap limit, or the executor vanished with exit code 137 or a `Container killed` message, which means the container limit; and I look at the task table to see whether a few tasks are much bigger than the median, which means skew. Only then do I choose between changing the data layout, changing the query, or changing the memory request. Afterwards I add partition-size guards, a skew check and alerts on spill and GC time so the next one is found before it fails."
:::

::: check
?? Name three things that tell a heap OOM apart from a container kill.
A heap OOM prints a Java `OutOfMemoryError` stack trace in the task failure or driver log and the executor often survives. A container kill prints the cluster manager's message (`Container killed by YARN for exceeding memory limits`, `OOMKilled`) or exit code 137 and the executor disappears with no Java exception.

?? Why is the last error in a driver log usually the wrong one to investigate?
After the driver dies, every later component reports that the SparkContext or RPC environment was stopped. The earliest error in time order is the cause.

?? What does exit code 137 mean?
128 plus signal 9: the process was killed with `SIGKILL`, normally by the kernel out-of-memory killer or a container memory limit.
:::

::: resources
- Docs: [Tuning Spark: memory](https://spark.apache.org/docs/latest/tuning.html#memory-tuning) · how Spark divides the heap and how to estimate dataset size in memory
- Blog: [Spark Internals stories: A field guide to OOM errors](https://vinodkc.github.io/sparklearning/memory/oom_diagnosis.html) · a symptom-driven walk through the OOM classes
- Docs: [Monitoring: executor metrics](https://spark.apache.org/docs/latest/monitoring.html#executor-metrics) · the metrics, including process-tree memory, that the UI and REST API expose
- Docs: [Memory Management Overview in Tuning Spark](https://spark.apache.org/docs/latest/tuning.html#memory-management-overview) · the unified region and its fractions
- Repo: [UnifiedMemoryManager.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/memory/UnifiedMemoryManager.scala) · the execution and storage borrowing rules in code
:::

## Heap failures

Two JVMs can run out of heap: the driver and the executor. The causes differ because the two hold different things. The driver holds the control plane and whatever you pull to it; an executor holds one slice of the data per running task. Both topics start from what is stored where, because the fix follows from that.

### Driver OOM and the result size limit

::: plain
The driver is the project manager's desk, not the factory floor. It is supposed to hold the plan, the task list and the status board. Asking the desk to also hold every finished product ("collect everything to the driver") fills it up, and so does a task list so long (millions of tasks and files) that the paperwork itself no longer fits.
:::

[[fig:oom_driver]]

**What the driver holds.** The default is `spark.driver.memory` of 1g (confirmed on 4.3.0), which is small on purpose: the driver is meant to coordinate, not compute. These are the things that grow inside it, from the most common cause to the least.

| Item | Grows with | Typical trigger |
|---|---|---|
| Collected results | Result rows | `collect()`, `toPandas()`, `take` of a huge limit, `show` of wide rows |
| Broadcast build side | Size of the broadcast table **in memory** | A broadcast join or hint on a table larger than expected |
| Task and stage bookkeeping | Number of tasks and stages | 200,000-task stages, thousands of tiny stages |
| Map output statuses | Map tasks times reduce partitions | A shuffle with tens of thousands on each side |
| File listing and metadata | Number of files and partitions | Reading a path with millions of small files, a table with millions of partitions |
| UI and listener state | Number of jobs, stages, tasks, SQL executions retained | A long-running driver that submits thousands of queries |

**The result size limit is a guard, not a cause.** `spark.driver.maxResultSize` (default 1g, 0 means unlimited) caps the total serialized size of all task results of one action. When the sum passes it, Spark aborts the job with `Total size of serialized results of N tasks is bigger than spark.driver.maxResultSize`, which is deliberately a clean job failure rather than a driver crash. Raising it moves the failure from a clear message to a crash if the driver heap is not also raised. Raise it only when the result must come to the driver and you have also sized the heap for it. A deserialized result takes more memory than its serialized size, so the heap needs a multiple of the limit, not equal to it.

**Fixes for `collect` and `toPandas`.** In order of preference:

1. Do not bring the rows to the driver: write them to storage with `write` and let the next step read them.
2. Reduce first: aggregate, filter or sample in Spark and collect the small result.
3. Stream through the driver when the consumer is sequential: `toLocalIterator()` fetches one partition at a time, so the driver needs memory for the largest *partition* rather than the whole result.

```python
# Peak driver memory: the largest partition, not the whole result
for row in df.toLocalIterator():
    sink.write(row)
```

**Broadcast joins.** To broadcast a table, the driver first collects the whole small side from the executors, builds a hash relation, and only then ships it (`BroadcastExchangeExec`, see [Physical joins](#joinphys)). The size test that picked the broadcast (`spark.sql.autoBroadcastJoinThreshold`, 10 MB by default on 4.3.0) uses the *estimated* size, often derived from compressed file sizes, while the driver builds the relation from *decompressed, deserialized rows*. A table that is 10 MB of Parquet can be several hundred megabytes of rows. The fixes are to remove a manual `broadcast()` hint on a table that is not small, lower or disable the threshold (`-1`) for that job, select only the columns the join needs before broadcasting, or let the cost model use accurate statistics (`ANALYZE TABLE ... COMPUTE STATISTICS`). A timeout is a sibling symptom: building a large broadcast can exceed `spark.sql.broadcastTimeout` (300 seconds by default).

**Too many tasks and files.** Each task has a `TaskInfo` and metrics on the driver; each file has a listing entry and a `FileStatus`. Reading a million tiny files makes the driver list them all before any executor starts. Fix this at the source: compact files ([Small files](#smallfiles)), read fewer partitions (partition pruning), and avoid shuffles with absurd partition counts. A job whose stage has 200,000 tasks is a design problem, and a larger driver heap only postpones it.

> **Pitfall:** `spark.driver.memory` set inside the application after the JVM has started has no effect in client mode, because the driver JVM already exists. Set it with `--driver-memory` or `spark.driver.memory` in `spark-defaults.conf` or on the `spark-submit` command line. In cluster mode the setting is read when the driver container is launched, so setting it in the submit configuration works.

::: deeper
**Results travel two ways.** A task result smaller than `spark.task.maxDirectResultSize` (default 1 MiB) is sent back inside the task-finished RPC message. A larger result is stored in the executor's block manager and only a reference is sent (`IndirectTaskResult`); the driver then fetches it. Both count toward `maxResultSize` and both end up in driver memory when a `collect` merges them. `toPandas()` with Arrow enabled (`spark.sql.execution.arrow.pyspark.enabled`) is faster because it moves columnar batches, but it still materializes the whole result in the driver, first as Arrow batches and then as a pandas DataFrame, so the transient peak is larger than the final object.

**Map output statuses.** Every map task reports a `MapStatus` whose size is proportional to its number of reduce partitions. The `MapOutputTrackerMaster` keeps them all, and also serializes them for the executors, with a broadcast when large. Above a partition-count threshold Spark switches to `HighlyCompressedMapStatus`, which keeps an average block size and a bitmap of empty blocks, trading exact sizes for a smaller driver footprint. This is one reason a stage of 50,000 map tasks by 50,000 reduce partitions strains the driver: see [Shuffle internals](#shuffle) for the tracker.

**Listener and UI state.** The driver keeps jobs, stages, tasks and SQL executions for the UI, bounded by the `spark.ui.retained*` and `spark.sql.ui.retainedExecutions` settings. A driver that runs for weeks accumulates plans and listener events; lower these limits and take a heap dump (`-XX:+HeapDumpOnOutOfMemoryError` in `spark.driver.extraJavaOptions`, see [GC tuning and heap sizing](#gc)).

**Spark Connect.** With [Spark Connect](#connect) the Connect server hosts the driver, so a client that calls `toPandas()` fills the *server's* heap, shared by every client session. A bad query from one notebook can take down everyone on that server.

> **Interview:** "A job dies with driver OOM only when more data arrives. Where do you look?" "First the first error in the driver log and whether the stack is in collect, broadcast or listing. If it is `collect` or `toPandas`, I remove the collect or aggregate before it. If it is broadcast, I compare the table's in-memory size with the threshold and drop the hint or select fewer columns. If it is task metadata, I look at the partition and file counts in the UI. Raising `spark.driver.memory` is the last step, and I would still set `maxResultSize` explicitly so a bad query fails with a clear message."
:::

::: check
?? Why can a 10 MB Parquet table crash the driver when broadcast?
The threshold uses an estimated, usually compressed size, but the driver builds the hash relation from decompressed, deserialized rows, which can be tens of times larger.

?? What does `toLocalIterator` change about driver memory?
It fetches one partition at a time, so the driver needs memory for the largest partition instead of the whole result.

?? You raise `spark.driver.maxResultSize` to 8g and the job now crashes the driver. Why?
The limit was a guard that failed the job cleanly. Without a matching heap increase, the larger results exhaust the driver heap, and deserialized data is bigger than its serialized size.
:::

::: resources
- Docs: [Configuration: driver properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · `spark.driver.memory`, `spark.driver.maxResultSize` and their defaults
- Docs: [Performance tuning: broadcast thresholds](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · `autoBroadcastJoinThreshold` and join hints
- Book: [BroadcastExchangeExec in Spark SQL Internals](https://books.japila.pl/spark-sql-internals/physical-operators/BroadcastExchangeExec/) · how the driver collects and broadcasts the build side
- Repo: [MapStatus.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/MapStatus.scala) · `CompressedMapStatus` and `HighlyCompressedMapStatus`
:::

### Executor heap OOM and GC overhead

::: plain
An executor is a workshop with a fixed floor area, and several workers (task slots) share it. Each worker is handed one pallet (a partition). If a pallet is too big for the share of floor one worker gets, or one worker tries to unpack a crate far larger than the average, the floor is full. The remedies are smaller pallets, fewer workers on the same floor, or a bigger floor, in that order.
:::

**What an executor heap is.** With `spark.executor.memory` (default 1g) set to H, Spark takes 300 MiB as a reserved region and applies `spark.memory.fraction` (0.6) to the rest to form the unified region shared by execution (shuffles, joins, sorts, aggregations) and storage (cache, broadcast copies). The remaining 40% is "user memory" for everything else: your closures, UDF data structures, JVM objects created by library code, and deserialized records in flight. Execution can evict cached blocks down to `spark.memory.storageFraction` (0.5 of the unified region) but never the other way around. [Memory management](#memory) draws this layout in detail. The point for an OOM is that **each running task gets a share of the execution pool, bounded between 1/(2N) and 1/N of the pool for N active tasks**, so concurrency directly divides the memory a task can use.

**Worked example.** An executor with a 16g heap and 5 cores:

- Unified region: (16,384 MiB minus 300 MiB) times 0.6, about 9.4 GiB.
- With all 5 task slots busy, one task is guaranteed at least about 0.94 GiB and can use at most about 1.9 GiB, when the others are idle and nothing is cached.
- A partition whose in-memory form needs 3 GiB for a hash aggregation therefore cannot fit, even though the executor has 16g in total. Going from 5 cores to 2 raises the per-task ceiling to about 4.7 GiB without touching the heap. Doubling the heap with the same 5 cores raises it to about 3.8 GiB.

This is why "reduce cores per executor" is a legitimate memory fix: it raises memory per task without a larger request, at the price of lower parallelism per executor.

**Why one task can run out.** Spark operators spill to disk when they cannot get more execution memory, but several things cannot spill or cannot spill enough:

- **A single huge record or group.** An aggregation buffer for one key, such as `collect_list` or `collect_set` on a hot key, is one object that must fit in memory. Spilling moves *other* rows, not the buffer.
- **Hash join build side.** A shuffled hash join builds one in-memory `HashedRelation` for its partition and fails if it does not fit. Sort-merge join streams sorted data and spills, which is why it is the safe default (see [Physical joins](#joinphys)).
- **Wide rows and exploded arrays.** `explode` and `posexplode` multiply rows; a few rows with million-element arrays produce a partition far larger than the input suggested.
- **Skew.** One partition holds a hot key (see [Data skew](#skew)); that task's memory need is a multiple of its neighbours'.
- **Input decoding.** A Parquet file with huge row groups or very wide schemas needs a lot of decompression and decoding buffers per task.
- **Large broadcast values and closures.** Every executor keeps a deserialized copy of every broadcast it has used, and each task deserializes its closure.
- **User code.** A Scala or Java UDF that builds a map or list per row, or pulls a lookup file into memory in each task, uses user memory, which Spark does not manage at all.

**GC overhead limit exceeded.** The JVM throws this when it spends nearly all its time in garbage collection and recovers almost nothing (the limit is roughly 98% of time in GC and under 2% of heap freed). It is mostly raised by the Parallel collector; with G1, the default on the supported JDKs, the same situation tends to appear as `Java heap space` or as tasks with enormous "GC Time" in the stage table. Treat all of them as one thing: the live data set no longer fits, and the JVM is thrashing at the edge. See [GC tuning and heap sizing](#gc) for the collector settings. The fix is to reduce live data, not to tune the collector.

**Fixes, in order of preference.**

1. **Make partitions smaller.** More shuffle partitions (`spark.sql.shuffle.partitions`, default 200), or let AQE coalesce and split from a deliberately higher number ([Adaptive Query Execution](#aqe)); a smaller `spark.sql.files.maxPartitionBytes` (default 128 MiB) for scans; `repartition` before a heavy step. Aim for shuffle partitions of roughly 100 to 200 MiB of *serialized* data and check the largest, not the average, task in the UI.
2. **Fix skew** with the AQE skew-join split, salting or a broadcast of the small side ([Data skew](#skew)).
3. **Remove the memory-hungry operation.** Replace `collect_list` on a hot key with an aggregation that does not keep all values; select only the needed columns before a wide join; avoid exploding huge arrays before filtering.
4. **Give each task more memory**: fewer cores per executor, then a bigger heap.
5. **Do not cache what you do not reuse.** Cached blocks occupy storage memory that execution can reclaim, but an `MEMORY_ONLY` dataset that is too big is recomputed or evicted repeatedly, and deserialized caches inflate heap use.

> **Pitfall:** Raising the heap and the core count together keeps the per-task memory unchanged. A job that failed with 8 cores and 16g still fails with 16 cores and 32g. Compute heap per concurrent task, not heap per executor.

::: deeper
**How tasks wait for memory.** `TaskMemoryManager` gives each task a share from the `ExecutionMemoryPool`. When a memory consumer such as an `UnsafeExternalSorter` or a hash aggregation map asks for a page and the pool cannot grant it, the manager first asks the task's *own* consumers to spill (`MemoryConsumer.spill`), and only then, if the request still cannot be met, throws `SparkOutOfMemoryError` (a subclass of `OutOfMemoryError`) with a message such as `Unable to acquire N bytes of memory, got M`. If the task is below its fair-share minimum, it blocks and waits for other tasks to free memory instead of failing. This is the reason the first few tasks to start can use more than their share, while later ones wait, and why "got 0" in that message means the pool was fully taken by peers.

**Where the pages live.** Tungsten operators allocate memory in pages (see [Tungsten](#tungsten)). On-heap mode takes pages from the Java heap as `long[]` arrays, so they count against H and against GC. With `spark.memory.offHeap.enabled` and `spark.memory.offHeap.size` the same pages are allocated outside the heap, shrinking GC pressure but adding to the container, which leads straight to the next topic. The off-heap default on 4.3.0 is disabled with a size of 0.

> **Interview:** "Only 3 of 2,000 tasks fail with `Java heap space`. What is your first suspicion and how do you confirm it?" "Skew: those three tasks hold much more data than the median. I confirm in the stage page by sorting the task table by shuffle read size or input size and comparing the maximum with the median, and I look at the key distribution of the join or group key. If the maximum is ten times the median, adding memory only helps temporarily; I fix the skew with the AQE skew-join settings, salting or a broadcast. If all tasks fail, the partitions are simply too big for the per-task memory share, and I raise the partition count or reduce cores per executor."
:::

::: check
?? Only 3 of 2,000 tasks fail with `Java heap space`. What is the first suspicion?
Skew: those partitions are far larger than the rest.

?? Why does lowering cores per executor sometimes cure an executor OOM?
Fewer tasks share the same execution pool, so each task can use a larger share (between 1/(2N) and 1/N of the pool for N active tasks).

?? Why can `collect_list` kill a task even though other operators would simply spill?
The per-key buffer is one in-memory object. Spilling can move other rows to disk but cannot split a single aggregation buffer.
:::

::: resources
- Docs: [Tuning Spark: memory](https://spark.apache.org/docs/latest/tuning.html#memory-tuning) · how the unified region, reserved memory and user memory are computed
- Blog: [Spark Internals stories: A field guide to OOM errors](https://vinodkc.github.io/sparklearning/memory/oom_diagnosis.html) · executor-side causes with fixes
- Book: [UnifiedMemoryManager in The Internals of Apache Spark](https://books.japila.pl/apache-spark-internals/memory/UnifiedMemoryManager/) · the per-task fair-share rule
- Repo: [TaskMemoryManager.java](https://github.com/apache/spark/blob/master/core/src/main/java/org/apache/spark/memory/TaskMemoryManager.java) · page allocation, spill requests and the out-of-memory error
- Docs: [Tuning Spark: garbage collection](https://spark.apache.org/docs/latest/tuning.html#garbage-collection-tuning) · when GC is a symptom rather than a cause
:::

## Beyond the heap

The heap is only part of what an executor uses. The last two topics cover memory the JVM cannot see and the cluster manager enforces: the container limit, and the Python worker processes that PySpark adds to every executor.

### Container kills: overhead, YARN and Kubernetes

::: plain
Renting a storage unit: the contract lists one total size. The JVM heap is the shelving you bought inside the unit, but the unit also has to fit the forklift, the boxes still in the corridor and the rubbish bin. If the total goes over the contract size, the landlord does not ask which part overflowed, he empties the unit. That is a container kill, and the "forklift and corridor" are non-heap memory.
:::

[[fig:oom_container]]

**What the container request is made of.** The cluster manager grants a fixed amount of memory per executor, and the sum is the limit it enforces on the whole process tree:

`container limit = spark.executor.memory + memoryOverhead + spark.executor.pyspark.memory + spark.memory.offHeap.size`

- **`spark.executor.memory`**: the JVM heap (`-Xmx`).
- **`spark.executor.memoryOverhead`**: everything the JVM and its neighbours use outside the heap. The default is a factor of 0.1 of the executor memory with a minimum of 384 MiB. The configuration docs add one exception: on Kubernetes, non-JVM jobs (PySpark and SparkR) default to a factor of 0.4 instead, so a PySpark pod gets a larger overhead than the same job on YARN. It has to cover JVM metaspace, thread stacks, the code cache, direct byte buffers, Netty's network buffers, and, unless a separate Python budget is set, the Python worker processes.
- **`spark.executor.pyspark.memory`**: an explicit budget for Python, **unset by default**. When set, it is added to the container request and applied as a memory limit on each Python worker.
- **`spark.memory.offHeap.size`**: added when off-heap mode is enabled. The driver has the analogous `spark.driver.memoryOverhead`.

**Why PySpark hits this so often.** Each task that runs Python code has its own worker process, so an executor with 5 cores can have 5 Python workers alive at once. With a 16g heap the default overhead is about 1.6 GiB (on YARN, and on Kubernetes for JVM jobs; Kubernetes PySpark jobs default to about 6.4 GiB). Divide that by 5 workers and by the JVM's own non-heap needs (several hundred MiB), and each Python worker has well under 300 MiB before the kill. A pandas UDF that holds a 500 MiB Arrow batch and a pandas DataFrame made from it, or a worker that imports a few large libraries, goes past the limit while the JVM heap sits half empty. That is why the standard failure text reports physical memory used above the limit and suggests raising the overhead.

**Reading the numbers.** The YARN message `19.1 GB of 18 GB physical memory used` is the node manager's measurement of the resident memory of the container's process tree against the request (heap plus overhead, rounded up to the scheduler's allocation increment). It is not a heap number. The YARN node manager performs this check when `yarn.nodemanager.pmem-check-enabled` is true (the default), so disabling it is a cluster-wide policy change, not a fix, and the kernel will take over the job of killing the process. On Kubernetes the pod's memory limit is the cgroup limit, and the kernel kills the process that crosses it; `kubectl describe pod` shows `OOMKilled` and exit code 137. See [Deployment](#deploy) for how the two cluster managers translate requests into containers.

**Fixes.** Work out which non-heap consumer grew, then budget it explicitly.

1. **Give Python its own budget**: set `spark.executor.pyspark.memory` to the size one executor's Python workers need *in total*, so the request grows by that amount and the limit is visible. When it is set, a worker that exceeds it gets a Python `MemoryError` instead of a silent kill, which is easier to diagnose.
2. **Raise `spark.executor.memoryOverhead`** when the heap-external memory is JVM-side (Netty, direct buffers, off-heap). For pandas-heavy jobs, 20 to 25 percent of the heap is a common starting value, not a rule; size it from the process-tree metric in the UI.
3. **Shrink what goes to Python**: lower `spark.sql.execution.arrow.maxRecordsPerBatch` (default 10000 on 4.3.0) so each Arrow batch is smaller; `spark.sql.execution.arrow.maxBytesPerBatch` (default 64 MiB on 4.3.0) bounds a batch by bytes as well. Wide rows make a 10,000-row batch very large.
4. **Reduce concurrency**: fewer cores per executor means fewer Python workers sharing the same overhead.
5. **Fix the code that holds big Python objects**, for example a per-batch list that is never released.

```properties
# executor: 16g heap, 5 cores, Python workers budgeted separately
spark.executor.memory            16g
spark.executor.memoryOverhead    2g
spark.executor.pyspark.memory    3g
spark.executor.cores             5
# container request = 16g + 2g + 3g = 21g (before the cluster rounds it up)
```

> **Pitfall:** Raising `spark.executor.memoryOverhead` and `spark.executor.memory` by the same amount is not "a bigger executor": the request grows, fewer containers fit on each node, and the heap-external share is unchanged in proportion. Increase only the part that was too small.

::: deeper
**YARN versus Kubernetes enforcement.** On YARN, the NodeManager's `ContainersMonitor` polls the process tree on an interval and kills the container when physical (and, if enabled, virtual) memory passes the limit; the message is generated there and relayed to Spark through `YarnAllocator`, which prints the hint to raise `spark.executor.memoryOverhead`. On Kubernetes, enforcement is the kernel's cgroup limit and happens instantly at allocation time, with no polling and no message from Spark: Spark learns the pod terminated and reads the container status from the API server (`ExecutorPodsLifecycleManager`). That means peaks that last milliseconds can kill a pod but would pass a polling check on YARN.

**Memory that grows without a Python worker.** Several JVM-side consumers sit outside the heap: Netty's pooled direct buffers for shuffle fetches (bounded by settings such as `spark.reducer.maxSizeInFlight`, see [Shuffle internals](#shuffle)), parquet and ORC native decompression codecs, the `ByteBuffer`s of memory-mapped files, thread stacks (1 MiB by default for each of a few hundred threads) and, with off-heap mode, Tungsten pages. If the process-tree metric grows while the heap is flat and no Python is running, suspect those, and see the JVM's native memory tracking (`-XX:NativeMemoryTracking=summary` with `jcmd`).

**Process reuse and fragmentation.** Python workers are reused across tasks by default (`spark.python.worker.reuse`, true). A reused worker keeps whatever memory the previous task left allocated, so a worker's resident size can ratchet upward over a long executor lifetime even when no single task is large. Allocator fragmentation in glibc and long-lived caches in libraries add to this. Turning reuse off trades memory for the startup cost of a new interpreter per task, and is a diagnostic as much as a fix.

> **Interview:** "Executors are killed with `Container killed by YARN for exceeding memory limits` but the heap is fine. Why, and what do you change?" "The heap is only part of the container. The overhead, 10 percent of the heap with a 384 MiB minimum by default (40 percent for PySpark on Kubernetes), must also hold Python workers, Arrow buffers, Netty buffers and off-heap memory, and with PySpark it is shared by one worker per core. I confirm with the process-tree memory metrics, then budget Python explicitly with `spark.executor.pyspark.memory`, raise the overhead if the growth is JVM-side, lower the Arrow batch size and reduce cores per executor if workers are too many. I do not disable the node manager's memory check."
:::

::: check
?? A pandas UDF job gets containers killed while the heap is half empty. Name three fixes.
Set `spark.executor.pyspark.memory`, raise `spark.executor.memoryOverhead`, lower the Arrow batch size, reduce cores per executor, or split or pre-aggregate large groups.

?? What is the full container memory limit made of?
Executor heap plus memory overhead plus the PySpark memory budget (when set) plus the off-heap size (when enabled).

?? Why can the same job survive on YARN and be killed on Kubernetes?
YARN polls the process tree periodically and can miss short peaks; the Kubernetes cgroup limit is enforced by the kernel at allocation time.
:::

::: resources
- Docs: [Running on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · how executor memory, overhead and the container request relate
- Docs: [Running on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · pod memory, overhead and the non-JVM settings
- Docs: [Configuration: application properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · `memoryOverhead`, `pyspark.memory` and off-heap settings
- Repo: [YarnAllocator.scala](https://github.com/apache/spark/blob/master/resource-managers/yarn/src/main/scala/org/apache/spark/deploy/yarn/YarnAllocator.scala) · where the container request is computed and kill messages are interpreted
- Docs: [Configuration: memory management](https://spark.apache.org/docs/latest/configuration.html#memory-management) · the off-heap and fraction settings
:::

### Python worker memory and grouped pandas functions

::: plain
Imagine a translator who must read an entire book before saying a word. For a short story that works. For one enormous book, the translator's desk collapses. A grouped pandas function is that translator: the group is the book. If you let the translator read page by page and speak as they go, the desk only needs room for a few pages.
:::

[[fig:oom_group]]

**How Python gets its data.** Every Python UDF, pandas UDF and `applyInPandas` call runs in a separate worker process. The JVM sends rows over a socket, either as pickled rows (plain UDFs) or as Arrow record batches (pandas UDFs and Arrow-optimized functions). The worker turns them into pandas objects, runs your function and sends results back. See [Python performance](#pyperf) and [UDFs](#udf). What the worker holds in memory at once depends on the function type:

| Function | Unit held in the worker | Memory driver |
|---|---|---|
| Row UDF | One row (plus buffering) | Small unless rows are huge |
| Scalar pandas UDF, `mapInPandas` | One Arrow batch at a time | `maxRecordsPerBatch`, row width |
| `groupBy().applyInPandas` with a plain function | **The entire group** | Size of the biggest group |
| `groupBy().applyInPandas` with an iterator function | One batch at a time | Batch size, your own accumulations |
| `cogroup().applyInPandas` | Both sides of the group | Biggest co-group |

**Why grouped functions are the dangerous ones.** With the plain signature, Spark must give the function one `pandas.DataFrame` per group. All of that group's Arrow batches are therefore collected into a single pandas object, which is typically bigger than the Arrow form. If one key has 300 million rows, that single group cannot fit on any executor, and no setting helps except changing the problem. This is also the Python-side form of skew: the JVM spills and streams the surrounding data happily, but the group is held whole.

**Fixes, in order.**

1. **Pre-aggregate in Spark.** Many "pandas" computations are sums, counts or quantile-like summaries that Spark SQL expresses with `groupBy().agg`. These stay in the JVM and spill safely.
2. **Use the iterator form.** The `applyInPandas` API documents an iterator-of-DataFrame signature (listed in its docstring as added in 4.1.0 and installed on 4.3.0): the function receives batches of the group as an iterator and yields results, so memory is bounded by a batch plus whatever the function keeps.
3. **Split large groups and combine.** For a decomposable computation, add a salt column to split a hot key, compute a partial result per sub-group, then combine the partials. This works for sums, counts, mins and maxes and sketches; it does not work for functions that need all of a group at once.
4. **Set `spark.executor.pyspark.memory`** so a runaway worker fails with a Python `MemoryError` and a clear location, rather than a container kill that takes the whole executor and its running tasks down.
5. **Lower Arrow batch size** and reduce cores per executor, as in the container topic.

```python
from typing import Iterator
import pandas as pd

def per_group(batches: Iterator[pd.DataFrame]) -> Iterator[pd.DataFrame]:
    n = 0
    for pdf in batches:          # one Arrow batch at a time, not the whole group
        n += len(pdf)
    yield pd.DataFrame({"n": [n]})

df.groupBy("k").applyInPandas(per_group, "n long")
```

On 4.3.0 this returns one row per group with its count (for a 100,000-row input with three keys: 33,333, 33,333 and 33,334). The function must be annotated with the iterator types; an un-annotated function that is passed a plain iterator is treated as the single-DataFrame form and fails.

**Reading a Python worker crash.** `Python worker exited unexpectedly (crashed)` with a `java.io.EOFException` means the socket closed with no result: the process died. Three causes dominate: the kernel or container killed it for memory (confirm with the exit code and `dmesg` on the node or the pod events), a native extension crashed (a segmentation fault; the worker `stderr` or a core file shows it), or the function raised an error the worker could not report. If a Python `MemoryError` or `Traceback` appears in the stderr, you have a Python-level limit (`pyspark.memory`) rather than a kill. PySpark's own debugging guide describes how to attach a profiler and reproduce a worker failure locally.

::: deeper
**Worker-side buffering.** Rows move between the JVM and the worker through a buffered stream (`spark.sql.execution.pandas.udf.buffer.size` defaults to 65536 bytes on 4.3.0), and Arrow batches are built from up to `maxRecordsPerBatch` rows or the byte limit. A batch is therefore the minimum memory per worker, and the pandas conversion typically doubles it momentarily: the Arrow buffers and the pandas copy exist together. A grouped function with the plain signature has the *group* as its minimum.

**Where the limit is applied.** When `spark.executor.pyspark.memory` is set, the worker calls the operating system's resource limits (`resource.setrlimit` with `RLIMIT_AS`, on platforms that support it) to cap its address space, and the PySpark memory budget is added to the container request. The consequence is that Python raises `MemoryError` at the allocation that crossed the cap. The cap is on address space, so a library that reserves large virtual regions it does not use can hit it before resident memory is large. If the `resource` module is unavailable (Windows), the limit is not applied.

**Arrow-based alternatives.** `applyInArrow` accepts Arrow tables with the same shape of API and avoids the pandas copy; its docstring also documents an iterator-of-`RecordBatch` form to reduce OOM risk. `mapInArrow` and `mapInPandas` process one batch at a time by design and are the right default for row-wise transforms.

> **Interview:** "A pandas `applyInPandas` job fails on one key. What do you do?" "I confirm it is group size: the failing task has far more input than the median and the worker dies. I check whether the computation can be a built-in aggregate. If not, I switch to the iterator-of-DataFrame form so the group streams in batches, or I salt the key into sub-groups, compute partial results and combine them. I set `spark.executor.pyspark.memory` so a future runaway fails with a Python error instead of a container kill, and lower the Arrow batch size if the rows are wide."
:::

::: check
?? Why must `applyInPandas` with the plain signature hold a whole group in memory?
The function receives one `pandas.DataFrame` per group, so every batch of that group is gathered into one pandas object before it runs.

?? How does the iterator signature reduce memory?
The function receives the group as an iterator of batches and yields results, so only a batch plus the function's own state is in memory at once.

?? Why does salting only work for some grouped computations?
The partial results must be combinable. Sums, counts, mins, maxes and mergeable sketches are; a function needing all rows of the group at once (for example an exact median or a model fit) is not.
:::

::: resources
- Docs: [PySpark debugging](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · profiling and reproducing Python worker failures
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · batch sizing and the pandas function APIs
- Docs: [GroupedData.applyInPandas](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.GroupedData.applyInPandas.html) · plain and iterator signatures, and the stated OOM risk
- Repo: [PySpark worker.py](https://github.com/apache/spark/blob/master/python/pyspark/worker.py) · the worker loop and Arrow readers (the memory-limit set-up is in `worker_util.py`)
- Docs: [Configuration: PySpark properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · `spark.executor.pyspark.memory` and `spark.python.worker.reuse`
:::

## Wrap-up

### Cheat sheet

| Situation | What to remember |
|---|---|
| First question | Where did it run out: driver, executor heap, container or Python worker? |
| Java exception in a task | Heap limit hit; the JVM survived to report it |
| Executor vanished, exit 137, `OOMKilled`, `Container killed` | Container limit hit; the heap may be half empty |
| `Total size of serialized results ... maxResultSize` | A 1g guard stopped a collect; write or aggregate instead of raising it |
| Driver defaults (4.3.0) | `spark.driver.memory` 1g, `spark.driver.maxResultSize` 1g |
| Broadcast driver OOM | The driver builds the relation from decompressed rows; the 10 MB estimate can be wrong |
| Streaming a result | `toLocalIterator` needs memory for the largest partition only |
| Per-task memory | Unified pool divided between 1/(2N) and 1/N for N active tasks |
| 3 of 2,000 tasks fail | Skew; compare max with median in the task table |
| All tasks of a stage fail | Partitions too big: more partitions or fewer cores per executor |
| `GC overhead limit exceeded` | Live data does not fit; reduce data, do not tune the collector |
| Container limit | heap + memoryOverhead + pyspark.memory + off-heap size |
| Default overhead | 0.1 of heap, minimum 384 MiB (0.4 for non-JVM jobs on Kubernetes); shared by every Python worker |
| `spark.executor.pyspark.memory` | Unset by default; when set, budgeted and enforced per worker |
| Arrow settings | `maxRecordsPerBatch` 10000, `maxBytesPerBatch` 64 MiB |
| Python worker crash | Memory kill, native crash or unreportable error; check exit code and stderr |
| Grouped pandas on a huge key | Pre-aggregate, use the iterator signature or salt |
| Diagnostics | Process-tree metrics, heap dump on OOM, first error in the log |

### Practice

::: try
**1. Heap or container?** An executor log shows `Container killed by YARN for exceeding memory limits. 19.1 GB of 18 GB physical memory used`. The executor heap is 16g. State what the 18 GB is made of, which class of failure this is, and the first two things you change.
:::
?? Answer to 1
The 18 GB is the container request: 16g heap plus about 1.6g default overhead, rounded up by the scheduler. This is a container kill, not a heap OOM, because the JVM did not throw. First check the process-tree metrics for what grew (Python workers are the usual cause). Then set `spark.executor.pyspark.memory` for the Python budget and raise `spark.executor.memoryOverhead` if the growth is JVM-side, and consider fewer cores per executor and a lower Arrow batch size.

::: try
**2. Per-task memory.** An executor has a 12g heap and 6 cores. Roughly how much execution memory can one task count on, and what two changes raise it without raising the request?
:::
?? Answer to 2
Unified region is about (12,288 - 300) times 0.6, near 7.0 GiB. With 6 active tasks the guaranteed minimum is 1/12 of it, about 0.6 GiB, and the maximum is 1/6, about 1.2 GiB. Reducing the cores per executor to 3 raises the range, as does making partitions smaller by increasing the shuffle partition count; neither changes the request.

::: try
**3. Driver crash on a join.** A nightly job began failing with driver OOM after a dimension table grew. The plan shows a `BroadcastHashJoin`. Explain why and give three fixes.
:::
?? Answer to 3
The driver collects and builds the broadcast relation from decompressed rows, and the dimension is now larger in memory than the driver heap allows even though its estimated size passed the threshold. Fixes: remove a forced `broadcast()` hint or lower the threshold so the plan picks a sort-merge join, select only needed columns before the join, and refresh statistics so the size estimate is accurate. Raise the driver memory only after those.

::: try
**4. Production task: a failing grouped function.** `df.groupBy("store").applyInPandas(fit_model, schema)` fails for one store with 400 million rows; the executor dies with `Python worker exited unexpectedly`. Plan a fix that keeps the result correct.
:::
?? A solution to 4
Check first whether `fit_model` can be replaced by a built-in aggregate. If it computes sums and counts, rewrite it that way. If it needs the whole group, either train on a sample or on stratified sub-groups and combine the results, or switch to the iterator signature if the model can be fitted incrementally (for example `partial_fit`). Set `spark.executor.pyspark.memory` so a future failure is a Python `MemoryError`, and add an alert on the largest group size per run.

### What comes next

The next section, [Shuffle, executor-loss and task failures](#shufflefail), covers the failures that often follow an out-of-memory kill: fetch failures after an executor disappears, lost shuffle files and recomputation, task retries and the exclusion of bad nodes.
