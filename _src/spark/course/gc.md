This section is for engineers who already write DataFrame jobs, can read the Spark UI and have met executor memory regions in [Memory management](#memory) and Tungsten's binary rows in [Tungsten and whole-stage code generation](#tungsten). It assumes you know what a task, a stage and a skewed partition are (see [Skew](#skew) and [Spark UI](#ui)). It covers the part of the stack that those sections leave to the JVM: how the garbage collector behaves inside an executor, how to prove that it is the bottleneck, and what to change, in the right order.

**What you will be able to do afterwards**

- Explain why a Spark executor can be "out of memory" while the cluster looks idle, and tell a GC problem from a skew problem, a shuffle problem and a container-limit kill.
- Read the GC time share in the Executors tab, the stage page and the REST API, and turn an executor GC log into a diagnosis (young pauses, humongous allocations, concurrent cycles, full collections).
- Capture a heap dump on `OutOfMemoryError` and know which objects to look for in it.
- Apply the fixes in order of payoff: smaller tasks, fix skew, fewer cores per executor, fewer objects, off-heap execution memory, executor sizing, and only then collector flags for G1, ZGC or Shenandoah.
- Answer the interview question "your job spends 40% of its time in GC; what do you do?" with a method rather than a list of flags.

**The mental model.** A JVM garbage collector's work is proportional to how many objects are alive and how fast new ones are created. Spark makes both numbers large: each task holds hash tables, sort buffers, deserialized rows and user objects, and every core runs a task at the same time inside one shared heap. When the live set approaches the heap size, the collector runs again and again and frees little. Tasks pause, heartbeats arrive late, shuffle fetches time out, and finally the JVM throws `OutOfMemoryError`. Every fix in this section does one of three things: put less live data in the heap, put it in fewer objects, or move it out of the heap the collector scans.

[[fig:gc_heap]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Finding GC trouble

Tuning without measurement wastes days. The two topics below explain what GC pressure physically is inside an executor and how to see it in the UI, in logs and in a heap dump, before anything is changed.

### Why GC becomes a problem in a Spark executor

::: plain
Think of a restaurant kitchen with one cleaner. While cooks produce a few dirty plates, the cleaner keeps up unnoticed. When cooks pile up plates faster than the cleaner can wash them, and the counter is nearly full of plates still in use, the cleaner runs back and forth washing almost nothing new, and the cooks stop cooking because there is no free counter. The JVM garbage collector is the cleaner, and Spark has 4 to 16 cooks (task threads) per kitchen.
:::

**What the collector does.** Spark executors are JVM processes. Java code never frees memory itself: the **garbage collector** (GC) finds objects that nothing references any more and reclaims their space. Modern collectors are generational. New objects go into a **young generation**, which is collected often and cheaply because most objects die young. Objects that survive several young collections are promoted into the **old generation**, which is collected rarely and expensively because it needs a full reachability trace. Collection needs **stop-the-world pauses** for at least some phases; during a pause no task thread makes progress.

**Why Spark is hard on a collector.** Four properties combine:

1. **Many tasks, one heap.** An executor with 8 cores runs 8 tasks in one heap. A GC pause stops all of them, and one task's allocation spike evicts the others' headroom.
2. **Big, long-lived structures.** A hash aggregation, a hash join build side, a sort buffer and a cached block are all large and live for the whole task. They get promoted to the old generation and stay there. Their cost is the **marking** work: the collector must trace every object in them.
3. **Per-row churn.** Code that creates an object per row (RDD lambdas, Python-to-JVM conversion, UDFs returning case classes, `collect_list`) makes the young generation fill many times per second. With millions of rows per task this is millions of allocations.
4. **Large arrays.** Serialized shuffle buffers, broadcast blocks and wide rows are single big arrays. In G1 an array of at least half a region is a *humongous object* allocated straight into the old generation, which is hard on the collector (more in the tuning topic).

**What the symptoms look like.** The progression is predictable:

| Stage | What you observe |
|---|---|
| Mild | GC Time is 3 to 8% of task time; nothing to do |
| Pressure | GC Time above about 10%; tasks slower than their input size explains; young pauses of hundreds of milliseconds |
| Thrashing | Full GCs that reclaim little (heap 95% full before and after); executors look alive but make no progress |
| Secondary failures | `ExecutorLostFailure` with "heartbeat timed out" (a pause longer than the heartbeat tolerance), `FetchFailedException` on the reduce side because the serving executor was paused, speculative tasks launched for "slow" tasks |
| Death | `java.lang.OutOfMemoryError: Java heap space` or, with the Parallel collector, `GC overhead limit exceeded` |

An executor keeps sending a heartbeat to the driver every `spark.executor.heartbeatInterval` (10 s by default), and the driver treats the executor as lost when it has heard nothing for `spark.network.timeout` (120 s by default). Heartbeats are sent from a thread inside the same JVM, so a long full GC delays them. The same JVM serves shuffle blocks to other executors unless an external shuffle service is used, so a pause here also appears on remote executors as slow or failed fetches (see [Shuffle](#shuffle)). A job can therefore die on an executor other than the one that is struggling.

**Where the memory goes in the heap.** With the defaults of the unified memory manager covered in [Memory management](#memory), usable heap is split into a 300 MB reserved slice, the **unified region** (`spark.memory.fraction`, 0.6, of heap minus reserved) shared by execution and storage, and **user memory** for everything else. Only the unified region is accounted and spillable: Spark spills sort and aggregation buffers to disk when execution memory is exhausted. User memory is not accounted at all, so a UDF that builds a list of a million objects uses heap Spark does not know about and cannot spill. That is why GC trouble and `OutOfMemoryError` frequently come from user code and from structures like `collect_list`, not from the "big" operators.

> **Tip:** A quick sanity formula for pressure: concurrent tasks times the memory each one holds. If an executor has 8 cores and a 16 GB heap, each task has roughly 16 GB × 0.6 ÷ 8 ≈ 1.2 GB of execution memory on average. A task that needs more must spill; a task that allocates more outside the unified region fights the collector.

::: deeper
**Young generation and survivors.** G1 and the older Parallel collector both use an eden space plus two survivor spaces. A row object created in a task lives in eden; if the task finishes a batch before the next young collection, the object dies for free (collection cost depends on survivors, not on garbage). Objects that are still referenced during a young collection are copied to a survivor space, and after enough survivals (the tenuring threshold) promoted. Tungsten and whole-stage code generation (see [Tungsten and whole-stage code generation](#tungsten)) work largely by avoiding the promoted case: rows live in `UnsafeRow` byte pages, not as one Java object per field, so there is little to trace.

**Why `ObjectHashAggregate` is GC-heavy.** Aggregates that have a fixed-width buffer (sum, count, min) use `HashAggregateExec`, which keeps its state as binary rows. Aggregates with a variable object buffer (`collect_list`, `collect_set`, `percentile_approx`) plan to `ObjectHashAggregateExec` on Spark 4.3.0: its state is real JVM objects in a hash map, which the collector must trace. It switches to a sort-based fallback after a number of keys to bound memory, but a handful of keys with huge lists (the skewed case) never triggers that fallback, and the lists simply fill the heap. A measured example: `collect_list` of 2 million short strings into four keys on `local[4]` with a 1,200 MB heap finished with about 15% of the stage's task time in GC; the same job on 6 million rows and a 600 MB heap died with `OutOfMemoryError: Java heap space` after dozens of G1 cycles that included full collections reclaiming only 600M to 494M.

**Overhead outside the heap.** The heap is not the whole container. `spark.executor.memoryOverhead` (default 10% of executor memory, at least 384 MiB, set with `spark.executor.memoryOverheadFactor`) covers thread stacks, netty buffers, JVM metadata and, for PySpark, the Python workers unless `spark.executor.pyspark.memory` is set. YARN and Kubernetes kill a container whose total exceeds its limit, and that kill (exit code 143 or `OOMKilled`) is a different failure from a Java heap OOM: no GC log can show it. See [Out-of-memory errors](#oom) for telling them apart.

> **Interview:** "An executor was lost with a heartbeat timeout. Was it GC?" A senior answer: "Possibly, but I would check. A long stop-the-world pause stops the heartbeat thread, so I look at the executor's GC log for pauses near the lost time and at the GC time share in the Executors tab. If pauses are short, I look for the container being killed for memory overhead, a node failure, or network trouble, because those look the same from the driver. I would not just raise `spark.network.timeout`; that only hides the pause."
:::

::: check
?? Why can a GC pause on one executor cause failures on other executors?
The paused JVM also serves shuffle blocks, so remote reducers see slow or failed fetches (`FetchFailedException`), and its delayed heartbeat can make the driver declare it lost, which loses its shuffle files and forces stage retries.

?? A job fails with `OutOfMemoryError` in a UDF that builds a large list per row, even though execution memory was never full. Why?
User memory is outside the unified region, so Spark neither accounts nor spills it; the list grows straight in the heap and the collector cannot free it while it is live.

?? Why is a rate of 10% GC time treated as a threshold?
Above it, a tenth of CPU is spent not computing, and collection cost rises sharply as the live set approaches heap size, so the job tends to slide towards thrashing; the UI itself highlights the figure at that level.
:::

::: resources
- Docs: [Tuning Spark: garbage collection](https://spark.apache.org/docs/latest/tuning.html#garbage-collection-tuning) · official guide to measuring and tuning GC in Spark
- Docs: [Tuning Spark: memory management overview](https://spark.apache.org/docs/latest/tuning.html#memory-management-overview) · the unified region, user memory and what spills
- Docs: [Spark configuration: memory management](https://spark.apache.org/docs/latest/configuration.html#memory-management) · defaults for the memory fractions, off-heap and overhead settings
- Docs: [UnifiedMemoryManager](https://books.japila.pl/apache-spark-internals/memory/UnifiedMemoryManager/) · Jacek Laskowski on how execution and storage share the region
- Blog: [Tuning Java garbage collection for Spark](https://www.databricks.com/blog/2015/05/28/tuning-java-garbage-collection-for-spark-applications.html) · Databricks, young versus old generation sizing in Spark
- Docs: [Garbage collector tuning guide, JDK 21](https://docs.oracle.com/en/java/javase/21/gctuning/index.html) · the JVM side of generations, pauses and collectors
:::

### Diagnosing GC from the UI, logs and heap dumps

::: plain
A doctor does not prescribe before taking a temperature. The Spark UI gives the temperature (GC time as a share of task time), the GC log is the heart monitor trace (when each pause happened and how much it freed), and a heap dump is the scan after the fact (which objects were filling the heap when it died). Use them in that order.
:::

[[fig:uiExec]]

**Step 1: the GC Time column.** In the **Executors** tab, each executor row shows *Task Time (GC Time)*. The UI colours the value red when GC time exceeds 10% of task time, which is where the usual rule of thumb comes from. Look at the **totals row** first for a general level and at individual rows second: one executor far above the rest points to a skewed partition or a noisy node, all executors high points to a configuration or code problem. Note that in `local` mode the single driver-side executor row shows zero GC time in the REST executor summary, so measure there with the stage metrics below.

**Step 2: the stage page.** Open the slow stage and read the **Summary Metrics** quantiles for *GC Time* next to *Duration*, *Shuffle Spill (Memory)* and *Shuffle Spill (Disk)*. Interpretation:

| Pattern in the stage page | Meaning | First move |
|---|---|---|
| GC high at median and max | Memory pressure everywhere | More partitions, fewer cores per executor |
| GC high only at max (and Duration max far above median) | Skew: one task holds far more data | Fix the skew ([Skew](#skew), [AQE](#aqe)) |
| GC high, large spill | Tasks exceed execution memory and thrash while spilling | Smaller tasks, more memory per task |
| GC high, no spill, simple narrow stage | Object churn in user code or an RDD pipeline | Remove UDFs and RDD code, check Python conversion |
| GC low, executors still lost | Not a heap problem; check container overhead | See [Out-of-memory errors](#oom) |

The same numbers are in the REST API: `/api/v1/applications/<app-id>/stages` exposes `jvmGcTime` and `executorRunTime` per stage and the executors endpoint exposes `totalGCTime` and `totalDuration`. That is how to build an alert or a regression test: fail a benchmark if `jvmGcTime / executorRunTime` goes above a limit.

**Step 3: executor GC logs.** Java 17 and 21 (which Spark 4 runs on) use the unified logging flag `-Xlog`. Pass it through `spark.executor.extraJavaOptions` (and `spark.driver.extraJavaOptions` for the driver):

```text
--conf "spark.executor.extraJavaOptions=-Xlog:gc*:file=/tmp/gc-%p.log:time,uptime -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/tmp"
```

`%p` expands to the process id, which gives one file per executor JVM, and the `time,uptime` decorators let you match a pause to a task or a heartbeat failure. Write to a local path that survives the executor only if the container allows it: on Kubernetes use a volume (an `emptyDir` is lost with the pod), on YARN the container log directory `<LOG_DIR>` is the safe place. A trimmed excerpt, produced on Spark 4.3.0 with OpenJDK 21 and a deliberately small heap, shows the three lines that matter:

```text
GC(0)  Pause Young (Normal) (G1 Evacuation Pause) 34M->22M(258M) 1.652ms
GC(88) Pause Young (Concurrent Start) (G1 Humongous Allocation) 359M->359M(600M) 0.743ms
GC(53) Pause Full (G1 Compaction Pause) 600M->494M(600M) 80.908ms
```

Read each as *before -> after (heap size) pause time*. The first is healthy: a young collection that frees a third of what it scanned in under 2 ms. The second shows a **concurrent mark cycle started because of a humongous allocation**, and freed nothing: the heap is mostly old, live data. The third is the alarm: a **full collection** (stop-the-world compaction of the whole heap) that reclaims little from a nearly full heap. A log full of `Pause Full`, or heap-after values that creep upward across cycles, means the live set is simply too big for this heap.

**Step 4: the heap dump.** `-XX:+HeapDumpOnOutOfMemoryError` writes an `.hprof` file when the JVM throws a heap OOM; `-XX:HeapDumpPath` chooses the directory. Open it in Eclipse MAT or VisualVM and read the **dominator tree** sorted by retained size. In Spark the usual finds are: a huge `BytesToBytesMap` or `ObjectAggregationIterator` map (aggregation state), a single giant `byte[]` or `UnsafeRow` (a wide row or a big collected value), `CompactBuffer` or `ArrayBuffer` of user objects inside a UDF, or a broadcast variable bigger than expected.

> **Pitfall:** A heap dump of a multi-gigabyte executor needs that much disk and time, and the path must exist and be writable inside the container. Many "no dump found" incidents are a full or read-only `/tmp` in the pod. Point `HeapDumpPath` at a mounted volume.

> **Tip:** Sanity-check the diagnosis before changing anything: run the stage with twice the partitions and half the cores per executor and compare the GC share. If it drops sharply, the problem was per-task live data, and the real fix is a configuration, not a collector flag.

::: deeper
**Executor metrics.** Beyond task-level `jvmGcTime`, Spark can sample executor JVM metrics (heap, off-heap, `MinorGCCount`, `MinorGCTime`, `MajorGCCount`, `MajorGCTime`, on-heap execution and storage memory) with the `ExecutorMetricsPoller`. `spark.executor.metrics.pollingInterval` sets the sampling period, `spark.eventLog.logStageExecutorMetrics` writes peaks per stage into the event log, and the History Server and REST API expose them as `peakExecutorMetrics`. That is the way to see memory peaks of a finished application without having kept GC logs.

**Reading a cycle.** G1 logs, with `gc*`, concurrent phases (`Concurrent Mark Cycle`, `Concurrent Mark Abort`), `Pause Remark` and `Pause Cleanup`, and mixed collections (`Pause Young (Mixed)`) that reclaim old regions after marking. Two phrases signal trouble: **`To-space exhausted`** (evacuation had no free region to copy survivors into, which forces a full collection) and long gaps between a `Concurrent Start` and its `Cleanup` while the heap grows (marking is losing the race against allocation). Both indicate that marking started too late, which is what `InitiatingHeapOccupancyPercent` addresses (see the collector topic).

**Do not set the heap here.** `spark.executor.extraJavaOptions` is for logging and collector flags. Spark refuses `-Xmx` in it; the executor heap size is only `spark.executor.memory`. Spark also forbids setting Spark properties there. Do not add flags that duplicate what Spark already sets for Java 17 and later (the `--add-opens` module options), because a wrong flag prevents the JVM from starting and the symptom is executors that die instantly.

**Sampling a live executor.** Without restarting anything, `jcmd <pid> GC.heap_info`, `jcmd <pid> GC.class_histogram` and `jstat -gcutil <pid> 1s` show heap occupancy, the top classes by instance count and collection counts on a running executor. On YARN find the pid by running `jps` inside the container; on Kubernetes use `kubectl exec` into the pod. A class histogram dominated by `byte[]` points to buffers and rows, one dominated by `java.lang.String` or `scala.Tuple2` points to RDD or UDF code.

> **Interview:** "You see GC at 35% of task time on a join stage. Walk me through it." A senior answer: "First the stage page: is GC high across all tasks or only the slowest? Only the slowest means skew and I look at the key distribution and AQE skew-join. Across all tasks, I check spill and shuffle read per task: tasks that are too big for their share of memory. I raise `spark.sql.shuffle.partitions` or rely on AQE coalescing, drop cores per executor if memory per task is tight, and check whether the build side of the join could be broadcast or pruned of columns. If it is an RDD or UDF stage I look for per-row objects. Only if the profile is still bad do I turn on the GC log and test collector settings, one change at a time against the same input."
:::

::: check
?? GC time is high only on the slowest tasks of a stage. What does that suggest and what do you check next?
Skew: those tasks hold much more data. Check the per-task input or shuffle read size in the stage page and the key distribution, then use salting or AQE skew-join handling.

?? What does a `Pause Full (G1 Compaction Pause)` line with `600M->494M(600M)` tell you?
A full stop-the-world collection ran on a nearly full heap and freed only about a sixth of it, so the live set is almost the whole heap. More collection will not help; reduce live data or add heap.

?? Why might the heap dump file not appear after an `OutOfMemoryError`?
The `HeapDumpPath` directory is missing, not writable or full inside the container, or the container was killed for exceeding its memory limit before or while the dump was written.
:::

::: resources
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · REST API fields, executor metrics and the Executors tab
- Docs: [Spark internals stories: Garbage collection in Spark](https://vinodkc.github.io/sparklearning/tungsten/gc_tuning.html) · Vinod KC's walkthrough; check GC flags against your JDK
- Docs: [Unified logging with -Xlog, JDK 21](https://docs.oracle.com/en/java/javase/21/docs/specs/man/java.html#enable-logging-with-the-jvm-unified-logging-framework) · syntax for the log tags, levels and decorators
- Docs: [Eclipse Memory Analyzer (MAT)](https://eclipse.dev/mat/) · dominator tree and leak suspects for `.hprof` files
- Blog: [Tuning Java garbage collection for Spark](https://www.databricks.com/blog/2015/05/28/tuning-java-garbage-collection-for-spark-applications.html) · how to read GC statistics and what to change
:::

## Fixing it

The order of the fixes matters more than any single flag. The first topic removes live data and objects from the heap, which cures most incidents without touching the JVM. The next two choose a collector and an executor shape, which matter once the workload itself is sane.

### Reducing live data and object churn

::: plain
If the kitchen is drowning in plates, buying a faster cleaner helps a little, but serving smaller portions, using fewer disposable plates and moving some of the storage to a back room the cleaner never visits helps much more. In Spark the portions are partitions, the disposable plates are per-row objects, and the back room is off-heap memory.
:::

[[fig:gc_diag]]

**Fix 1: smaller tasks.** Each task's live data scales with its partition size. Halving the partition size roughly halves the hash table, the sort buffer and the cached block in that task's share of the heap, and shortens the object lifetime that the collector has to trace. Raise `spark.sql.shuffle.partitions`, repartition before a heavy stage, or let AQE coalesce small ones and split skewed ones (see [Partitioning](#partition) and [Adaptive query execution](#aqe)). A common target is 100 to 200 MB of shuffle data per partition. For a wide aggregation with big state objects, going lower can be right.

**Fix 2: remove skew.** One partition with 50 times the median rows needs 50 times the hash table. Its task triggers the GC storm while the other tasks are idle, which is the "high only on the slowest tasks" pattern. Salting, AQE skew-join handling and pre-aggregation are covered in [Skew](#skew). Pre-aggregating before `collect_list` or using a bounded structure (for example `approx_count_distinct` instead of `collect_set` then `size`) often removes the biggest object graph.

**Fix 3: fewer concurrent tasks per heap.** `spark.executor.cores` equals the number of tasks sharing one heap. Dropping from 8 to 4 cores per executor (with `spark.task.cpus` 1) doubles the average heap share of each task without buying memory. Parallelism per executor falls, so launch more executors to keep capacity; see the sizing topic.

**Fix 4: stay in DataFrames.** A DataFrame row in a shuffle, sort or aggregation is held as `UnsafeRow` bytes in Tungsten pages, and whole-stage code generation reads fields from those bytes without creating a Java object per row (see [Tungsten and whole-stage code generation](#tungsten)). An `RDD[Row]` or `RDD[Tuple]` does the opposite: every record is a separate object graph, with header and pointer overhead that often makes a record two to five times its serialized size. The same data held as an RDD of objects can fill a heap that a DataFrame of the same rows barely touches. The cached form is also different: `df.cache()` stores compressed columnar batches as a few large byte arrays, which the collector marks cheaply, whereas caching an RDD of objects keeps millions of live objects.

**Fix 5: keep user code light.** The danger spots are:

| Pattern | Why it hurts | Better |
|---|---|---|
| `collect_list` / `collect_set` over a hot key | `ObjectHashAggregate` holds the whole list as JVM objects | Pre-aggregate, window with limits, `approx_*` functions |
| Scala/Java UDF building a `Map` or `Seq` per row | Allocation per row, promoted if rows are slow to finish | Built-in or SQL higher-order functions; Spark SQL expressions are code-generated |
| Python UDF (row at a time) | Rows are serialized to Python and back; deserialized objects in the JVM and a Python worker both hold copies | Built-ins, then Arrow-based pandas UDFs; see [PySpark-specific performance](#pyperf) and [UDFs](#udf) |
| `toPandas()` / `collect()` of a big result | Everything lands in one driver heap | Write to storage, or aggregate first |
| Broadcasting a large table | The broadcast value is held on every executor's heap | Keep `spark.sql.autoBroadcastJoinThreshold` modest; check the actual size |

**Fix 6: Kryo for RDD code.** `spark.serializer=org.apache.spark.serializer.KryoSerializer` produces much more compact bytes than Java serialization and is faster. It applies to RDD shuffles, serialized caching (`MEMORY_ONLY_SER`) and broadcasts of arbitrary objects, so it reduces buffer sizes and young-generation pressure for RDD code. It does not matter for DataFrame shuffles, which use Tungsten's own row serializer. Register your classes and set `spark.kryo.registrationRequired=true` to catch unregistered classes (they otherwise carry the full class name per record). `spark.kryoserializer.buffer.max` (64m by default) bounds a single serialized object.

**Fix 7: move execution memory off-heap.** Set `spark.memory.offHeap.enabled=true` and `spark.memory.offHeap.size` (the default of the enabled flag is `false` and the size 0). Tungsten then allocates execution pages (sort and hash buffers, aggregation maps) outside the JVM heap with `Unsafe`, and the collector never scans them:

```properties
spark.memory.offHeap.enabled   true
spark.memory.offHeap.size      4g
spark.executor.memory          12g
```

The off-heap size is added on top of `spark.executor.memory` when Spark requests a YARN or Kubernetes container, so the container becomes about 4 GB larger (plus overhead). This helps when execution memory (sorts, joins, aggregations) is the main consumer; it does nothing for objects created in user code. Off-heap memory is also invisible to `-Xmx`, so a leak or over-allocation there ends in a container kill, not a Java OOM. Vectorized readers can use off-heap column vectors too (`spark.sql.columnVector.offheap.enabled`, `false` by default).

> **Pitfall:** Raising `spark.executor.memory` without changing anything else is the most common first move and the weakest. A bigger heap with the same task count and skew means a larger live set and longer full collections, so the job fails later rather than not at all. Reduce data per task first.

::: deeper
**Why partition counts beat flags.** The cost of a G1 young collection is proportional to the survivors that must be copied, and the cost of marking is proportional to the live old set. Both are functions of the task's working set. Reducing the working set by half reduces both costs by about half and, more importantly, keeps the old generation below the thresholds where concurrent marking can no longer keep up. No flag changes that relationship; flags change *when* work happens.

**Execution memory accounting and GC.** `UnifiedMemoryManager` accounts execution and storage memory per task, so a task asks for pages (`TaskMemoryManager.acquireExecutionMemory`) and spills the largest consumer when none are free. On-heap pages are `long[]` arrays allocated from the heap, so they are few, big objects: cheap to scan but humongous in G1 unless region size is large. Off-heap pages are raw addresses. Because the manager hands out pages in a fixed fraction of the heap, the other 40% (user memory, reserved) is where unbounded growth shows up as GC.

**Python and `spark.executor.pyspark.memory`.** In PySpark the Python workers run outside the JVM, so their memory is not GC pressure but container pressure. Set `spark.executor.pyspark.memory` and keep `spark.executor.memoryOverhead` large enough for them; the JVM heap and the Python process both draw from the same container. See [PySpark-specific performance](#pyperf).

**Lowering retained memory in caches.** Cached DataFrames use `MEMORY_AND_DISK` by default and a columnar layout with compression; a cache built from objects (RDD) has no such compaction. If cached data is the main resident set and GC is the issue, a serialized storage level (`MEMORY_ONLY_SER` or `MEMORY_AND_DISK_SER` for RDDs) turns millions of objects into a few byte arrays at the price of deserializing on read, and `spark.memory.storageFraction` (0.5) only protects storage from eviction, it does not size it. Also check whether the cache is needed at all.

**Tuning the unified fractions.** `spark.memory.fraction` (0.6) controls how much of the heap Spark manages. Lowering it leaves more room for user objects but gives tasks less buffer before spilling; raising it leaves less for UDF objects and risks heap OOMs there. Changing it is a second-order fix after partitions and skew.

> **Interview:** "Would you switch the serializer to Kryo to fix GC in a DataFrame job?" A senior answer: "No. DataFrame shuffles and caches already use Tungsten's binary row format, so Kryo does not touch the dominant allocations. It helps RDD and `MEMORY_ONLY_SER` code and broadcast of arbitrary objects. For a DataFrame job I would reduce partition size, remove the skew and object-heavy aggregates, and consider off-heap execution memory."
:::

::: check
?? Why does reducing `spark.executor.cores` often reduce GC time?
Fewer tasks share the heap, so each task gets a larger share of memory, producing less spilling and fewer long-lived structures competing for the same old generation.

?? Does Kryo help a DataFrame groupBy shuffle?
No. DataFrame shuffles serialize `UnsafeRow` data with Spark's own row serializer; Kryo only affects RDD shuffles, serialized RDD caching and broadcast of generic objects.

?? What changes in container size when `spark.memory.offHeap.size` is 4g and `spark.executor.memory` is 12g?
The request becomes the 12 GB heap plus 4 GB off-heap plus overhead, and a leak in off-heap memory shows up as a container kill, not a Java heap OOM.
:::

::: resources
- Docs: [Tuning Spark: garbage collection](https://spark.apache.org/docs/latest/tuning.html#garbage-collection-tuning) · cache sizing and data-structure advice from the official guide
- Docs: [Tuning Spark: data serialization](https://spark.apache.org/docs/latest/tuning.html#data-serialization) · Java versus Kryo and registration
- Docs: [Spark configuration: memory management](https://spark.apache.org/docs/latest/configuration.html#memory-management) · off-heap, fraction and storageFraction
- Blog: [Project Tungsten: bringing Spark closer to bare metal](https://www.databricks.com/blog/2015/04/28/project-tungsten-bringing-spark-closer-to-bare-metal.html) · why binary rows and off-heap pages avoid GC
- Docs: [TaskMemoryManager](https://books.japila.pl/apache-spark-internals/memory/TaskMemoryManager/) · page allocation and spilling
- Blog: [Tuning Java garbage collection for Spark](https://www.databricks.com/blog/2015/05/28/tuning-java-garbage-collection-for-spark-applications.html) · reducing allocation and sizing young generation
:::

### Choosing and tuning a collector

::: plain
Collectors are different cleaning policies. G1 cleans the dirtiest rooms first, a bit at a time, trying to stay under a pause budget. ZGC and Shenandoah clean almost entirely while the kitchen keeps working, so cooks rarely stop, but the cleaners need extra room and use more effort. Choose by what hurts: long pauses or raw throughput.
:::

**G1 is the default.** On server-class machines (two or more CPUs and a reasonable amount of memory) JDK 17 and 21 pick G1 ergonomically, and Spark 4 runs on those JDKs, so an unconfigured executor uses it. G1 splits the heap into equal **regions** (1 to 32 MB, a power of two chosen from heap size; the JVM on the test machine picked 2 MB with a 4 GB maximum heap), and treats some as eden and survivor, some as old. It tries to meet `-XX:MaxGCPauseMillis` (200 ms by default) by choosing how many regions to collect per pause. Collection works in cycles:

1. **Young collections**: stop-the-world, evacuate live objects out of eden and survivors.
2. **Concurrent marking** starts when old-generation occupancy reaches `InitiatingHeapOccupancyPercent` (IHOP, 45 by default), and finds which old regions are mostly garbage while tasks continue to run.
3. **Mixed collections** evacuate young regions plus the most garbage-rich old regions.
4. If allocation outruns marking and evacuation, G1 falls back to a **full collection**: a single stop-the-world compaction of the heap, the long pause that causes heartbeat and fetch trouble.

Two flags are worth knowing for Spark:

```properties
spark.executor.extraJavaOptions  -XX:InitiatingHeapOccupancyPercent=35 -XX:G1HeapRegionSize=16m
```

- **Lower IHOP (35, sometimes 30)**: starts marking earlier, so G1 has more time to finish before the heap fills. Use it when logs show `To-space exhausted` or full collections after a long concurrent cycle. The price is more concurrent work and slightly lower throughput.
- **Larger `G1HeapRegionSize` (16m or 32m)**: an object of at least half a region is **humongous** and is allocated directly in old space in contiguous regions; it is not copied and is only reclaimed at the end of marking or a full GC. Spark allocates many large arrays (shuffle buffers, big serialized values, Tungsten pages), so with 2 MB regions anything over 1 MB is humongous. Larger regions turn many of them into ordinary objects. The log signature is `Pause Young (Concurrent Start) (G1 Humongous Allocation)`, shown in the previous topic.

The other settings you may see recommended are `-XX:+UseG1GC` (already default, harmless), `-XX:ConcGCThreads` and `-XX:ParallelGCThreads` (only when many executors share a host and GC threads oversubscribe the cores), and `-XX:+ParallelRefProcEnabled`. Treat these as experiments, each measured on the same job and input.

**Low-pause collectors.** **ZGC** (`-XX:+UseZGC`) and **Shenandoah** (`-XX:+UseShenandoahGC`) do almost all marking and compaction concurrently with the application, so pauses stay in the low milliseconds even for very large heaps and do not grow with heap size. Their cost is **throughput and memory**: more CPU in barriers and background threads, and extra headroom needed so allocation does not outrun the concurrent cycle. ZGC became generational in JDK 21 (`-XX:+UseZGC -XX:+ZGenerational`, JEP 439), which fits the Spark pattern of many short-lived objects much better than the non-generational one; on the installed OpenJDK 21 the generational mode reports separate minor and major cycles. Shenandoah ships in most OpenJDK builds but not in every vendor build; the flag was accepted on the OpenJDK 21 used here, and a build without it refuses to start. Always check `java -XX:+PrintFlagsFinal -version`.

| Collector | Strength | Weakness | Reasonable for Spark when |
|---|---|---|---|
| G1 (default) | Balanced, well understood, best throughput of the concurrent collectors | Full GCs on overload, humongous object trouble, pause grows with live set | Almost always: executors of 4 to 32 GB |
| Parallel (`-XX:+UseParallelGC`) | Highest raw throughput on batch work | Long stop-the-world pauses with large old generations | Small heaps and pure batch where pauses are harmless; used in much older tuning advice |
| ZGC | Pauses in milliseconds regardless of heap size | Throughput cost, needs headroom, many tunables of its own | Very large heaps (tens of GB) or latency-sensitive streaming |
| Shenandoah | Low pauses, concurrent compaction | Throughput cost, not in every JDK build | Same as ZGC where the build includes it |

> **Tip:** Test a collector like any other experiment: same input, same cluster size, same executor shape, three runs per variant, and compare *wall time* and GC share. A collector that halves pauses but costs 15% throughput is a win only for streaming latency, not for a nightly batch.

> **Pitfall:** Flags copied from blog posts about JDK 8 do not all exist in 17 and 21. The old `-XX:+PrintGCDetails` and `-XX:+PrintGCTimeStamps` options are replaced by `-Xlog:gc*`; options unknown to the JVM make an executor fail at startup. Test any flag with a plain `java -XX:... -version` first. The Vinod KC article linked below is explicit: check GC flags against your JDK.

::: deeper
**What "G1 default" means for Spark's own settings.** Spark does not set a collector itself; the JVM chooses G1 when it detects a server-class machine. In a Kubernetes pod with a CPU limit below two cores or a tiny memory limit, the JVM may treat the container as non-server-class and select the Serial collector. If a small executor shows a `Serial` collector in its log (the `Using Serial` line at start-up), request at least two CPUs or set the collector explicitly. This is a frequent surprise on test clusters.

**Concurrent threads and cores.** G1 and the low-pause collectors run GC threads in parallel with task threads. On an executor that already uses every core for tasks, concurrent GC threads steal time from tasks, which is part of the throughput cost. On YARN, `spark.executor.cores` governs task threads only; JVM GC threads are free to use any core the container's CPU limit allows, so on a loaded node you see slower tasks and the GC time column rises even though collection pauses are short.

**Compressed oops boundary.** Below roughly 32 GB of heap the JVM can use compressed object pointers (4 bytes instead of 8), which reduces object size by a noticeable fraction and so reduces live-set size. A 40 GB heap can hold fewer objects than a 30 GB one. This is a quiet reason to prefer executors under about 32 GB; the boundary is JVM- and platform-dependent, so measure.

> **Interview:** "When would you move Spark executors off G1?" A senior answer: "Rarely, and only with measurements. If executors with 64 GB or more of heap show long stop-the-world pauses or full GCs in the logs even after the data per task is sane, I would test generational ZGC on JDK 21 and compare end-to-end time. For a streaming job whose latency target is tight I would also test it. For ordinary batch on 16 to 32 GB executors I would stay on G1, lower IHOP if marking starts too late, and raise the region size if the log shows humongous allocations."
:::

::: check
?? What does `InitiatingHeapOccupancyPercent` control and when do you lower it?
The old-generation occupancy at which G1 starts concurrent marking (default 45). Lower it when marking begins too late and the heap fills first, which shows as `To-space exhausted` or full collections.

?? What is a humongous object and why does it matter for Spark?
In G1 an object of at least half a region goes straight into old space in contiguous regions. Spark allocates many large arrays, so with small regions they can trigger early marking cycles and fragmentation; a larger `G1HeapRegionSize` helps.

?? What is the trade-off of using ZGC or Shenandoah?
Pauses become very short and do not grow with heap size, at the cost of throughput (barriers, background threads) and extra memory headroom.
:::

::: resources
- Docs: [Tuning Spark: garbage collection](https://spark.apache.org/docs/latest/tuning.html#garbage-collection-tuning) · G1 region size and young-generation advice from the Spark team
- Blog: [Tuning Java garbage collection for Spark](https://www.databricks.com/blog/2015/05/28/tuning-java-garbage-collection-for-spark-applications.html) · Databricks on G1 settings for Spark workloads
- Docs: [Garbage-First (G1) collector tuning, JDK 21](https://docs.oracle.com/en/java/javase/21/gctuning/garbage-first-garbage-collector-tuning.html) · IHOP, humongous objects, pause goals
- Spec: [JEP 439: Generational ZGC](https://openjdk.org/jeps/439) · design and flags of generational ZGC
- Docs: [Shenandoah GC wiki](https://wiki.openjdk.org/display/shenandoah) · design and tuning of Shenandoah
- Article: [Spark Internals stories: Garbage collection in Spark](https://vinodkc.github.io/sparklearning/tungsten/gc_tuning.html) · Vinod KC; check GC flags against your JDK
:::

### Executor sizing and heap size

::: plain
One enormous kitchen with sixteen cooks and one cleaner has long clean-up stops and loses all its work if it burns down. Four medium kitchens each run their own cleaning and a fire costs a quarter of the work. The price is that each kitchen needs its own pantry and its own door.
:::

[[fig:gc_size]]

**Why heap size matters for the collector.** Full-collection and marking time grow with the live set, and a bigger heap usually means a bigger live set. A 64 GB heap under pressure can pause for seconds in a full collection, long enough to lose heartbeats and fail fetches on other executors. The same node with four 16 GB executors has four independent heaps: pauses are shorter, they are not synchronized, and the loss of one executor costs a quarter of the work and a quarter of the shuffle files.

**What small executors cost.** Splitting is not free:

- **JVM and system overhead per executor**: the 300 MB reserved slice, per-executor metadata, memory overhead and more heartbeats and connections to the driver.
- **Broadcast and cache copies**: every executor holds its own copy of a broadcast table, so four executors hold four copies per node instead of one.
- **More shuffle connections and blocks served**, and more driver bookkeeping (task and executor state, UI events).
- **Less flexibility per task**: a task that needs 6 GB cannot borrow memory from a neighbouring executor.

**A workable method.**

1. Start from the task: what peak memory does one task need (stage page spill and GC hints)? Aim for several times that in execution memory share.
2. Choose cores per executor from 4 to 8 for DataFrame work (too many tasks per heap raises pressure and I/O contention; 1 core is wasteful in overhead).
3. Choose heap as the task need times cores, divided by the unified fraction, and keep it comfortably under about 32 GB so compressed pointers stay on.
4. Add overhead: at least 10%, more for PySpark, off-heap or heavy native libraries.
5. Check that executors fit the node (YARN `yarn.nodemanager.resource.memory-mb`, Kubernetes allocatable memory) with room for the OS and daemons, so you do not leave 10 to 20% of the node unused through rounding.

| Situation | Starting shape |
|---|---|
| General DataFrame ETL | 4 to 5 cores, 16 to 24 GB heap, 10% overhead |
| Heavy aggregation or joins with big state | Same cores but more heap, or fewer cores per executor, plus smaller partitions |
| PySpark with UDFs | Moderate heap, large `memoryOverhead` or `spark.executor.pyspark.memory` |
| Caching large datasets | Larger heap, serialized or columnar caching, check storage fraction |
| Huge broadcast tables | Fewer, larger executors, or avoid the broadcast |

On Kubernetes the same maths applies per pod. On Google Cloud, Dataproc exposes the same properties.

> **Pitfall:** Choosing "fat executors" to reduce shuffle files and broadcast copies is attractive and works for small heaps, but beyond about 32 GB it brings long pauses and large failure blast radius. If one more executor per node fixes the pauses, accept the cost.

::: deeper
**Shuffle service and executor loss.** With the external shuffle service or push-based shuffle (see [Shuffle](#shuffle)), losing an executor does not lose its shuffle files; with shuffle tracking on Kubernetes, executors that hold needed shuffle files cannot be removed by dynamic allocation. Smaller executors lose less on a crash, but only if shuffle files survive the executor.

**Dynamic allocation interplay.** Many small executors make dynamic allocation more granular, adding or removing capacity in smaller steps and wasting less memory on idle executors. With very large executors, one idle slot pins a huge allocation. See [Deployment](#deploy) for the allocation settings.

**Measuring the blast radius.** Compare the cost of a lost executor against the pause cost: a heap that takes 8 seconds to collect on a full GC pauses 16 tasks for that time; four heaps of 16 GB take a fraction each and only a quarter of tasks are stalled at once. Use the event log's per-stage `peakExecutorMetrics` to choose a heap that is close to actual peak plus a margin, not the largest that fits.

> **Interview:** "Why not run one big executor per node?" A senior answer: "A very large heap means long full-GC pauses that stall every task on it and can lose heartbeats, and one failure loses a lot of work and shuffle data. Several 16 to 32 GB executors with 4 to 5 cores keep pauses short, keep compressed pointers, and limit failures. The cost is more broadcast copies and overhead, so I weigh it against actual broadcast sizes and memory per task."
:::

::: check
?? Name two costs of splitting a node into many small executors.
More fixed overhead per executor and duplicated broadcast or cached data per executor; also more connections and driver bookkeeping.

?? Why do heaps over about 32 GB often hold less than expected?
The JVM can no longer use compressed object pointers (4 bytes), so every reference doubles in size and the same data takes more space.

?? What size and core count would you start with for a generic DataFrame ETL job?
Around 4 to 5 cores and 16 to 24 GB of heap per executor with at least 10% overhead, then adjust from the stage page's spill and GC metrics.
:::

::: resources
- Docs: [Spark on YARN: resource management](https://spark.apache.org/docs/latest/running-on-yarn.html#spark-properties) · memory overhead and container sizing on YARN
- Docs: [Spark on Kubernetes: resource requests](https://spark.apache.org/docs/latest/running-on-kubernetes.html#spark-properties) · executor memory, overhead and pod resources
- Docs: [Job scheduling: dynamic allocation](https://spark.apache.org/docs/latest/job-scheduling.html#dynamic-resource-allocation) · how executor size interacts with scaling
- Docs: [Spark configuration: application properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · `spark.executor.memory`, `cores`, overhead and PySpark memory
- Blog: [Tuning Java garbage collection for Spark](https://www.databricks.com/blog/2015/05/28/tuning-java-garbage-collection-for-spark-applications.html) · heap size and collection time
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| GC problem threshold | GC Time above about 10% of task time (the Executors tab highlights it) |
| Where to look | Executors tab, stage Summary Metrics (GC Time next to Duration and Spill), REST `jvmGcTime` and `totalGCTime` |
| High on few tasks / on all tasks | Skew / too much live data per task |
| GC log flag (Java 17, 21) | `-Xlog:gc*:file=/tmp/gc-%p.log:time,uptime` in `spark.executor.extraJavaOptions` |
| Heap dump | `-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=<mounted dir>`, analyse with Eclipse MAT |
| Not allowed in extraJavaOptions | `-Xmx`; use `spark.executor.memory` |
| Alarm line in a G1 log | `Pause Full` freeing little, or `To-space exhausted` |
| First fixes, in order | More partitions, fix skew, fewer cores per executor, fewer objects, off-heap, sizing, then flags |
| Unified region | `spark.memory.fraction` 0.6 of (heap minus 300 MB); `storageFraction` 0.5 |
| Heartbeat and timeout | `spark.executor.heartbeatInterval` 10s, `spark.network.timeout` 120s |
| Kryo | Helps RDD shuffles, serialized caches, broadcasts; not DataFrame shuffles |
| Off-heap execution memory | `spark.memory.offHeap.enabled` (false) and `spark.memory.offHeap.size`, added to the container |
| G1 defaults | `MaxGCPauseMillis` 200, IHOP 45, region 1 to 32 MB chosen from heap size |
| G1 knobs for Spark | Lower IHOP (35) for late marking, `G1HeapRegionSize` 16m or 32m for humongous objects |
| Low-pause collectors | `-XX:+UseZGC -XX:+ZGenerational` (JDK 21), `-XX:+UseShenandoahGC` where the build has it |
| Executor shape | 4 to 5 cores, 16 to 24 GB heap, under about 32 GB, overhead at least 10% |
| Container kill vs heap OOM | Kill (143, `OOMKilled`) means overhead or off-heap; heap OOM shows in the GC log |
| `ObjectHashAggregate` | `collect_list`, `collect_set` keep JVM objects; the usual hidden GC cost |

### Practice

::: try
**1. Read the log.** An executor GC log ends with repeated `Pause Full (G1 Compaction Pause) 7.9G->7.6G(8.0G)` lines and the Executors tab shows 40% GC time with `FetchFailedException` in a later stage. Explain what is happening and name the first three changes.
:::

?? Answer to 1
The live set fills the heap, so full collections free almost nothing and stall the JVM, which also serves shuffle blocks; remote reducers time out. First: reduce data per task (more shuffle partitions or AQE settings), check the stage page for skew, and lower cores per executor. Only then consider a larger heap, lower IHOP or another collector.

::: try
**2. Tell them apart.** Three incidents: (a) GC 3% but executors killed with exit code 143; (b) GC 30% on all tasks; (c) GC 30% on one task of a stage, with Duration 20 times the median. Name the likely cause of each.
:::

?? Answer to 2
(a) Container memory overhead or off-heap or Python memory exceeded the limit, so raise `memoryOverhead` and check `spark.executor.pyspark.memory`; (b) too much live data per task: partitions, cores, object-heavy code; (c) skew in one partition.

::: try
**3. Measure it.** On a local `SparkSession` with a 1 GB driver heap, run a `collect_list` aggregation over a few million rows grouped into four keys, then read `jvmGcTime` and `executorRunTime` for the stages from the REST API on the UI port. Compute the GC share.
:::

?? A solution to 3
Use `spark.range`, group by `id % 4`, collect the result, then fetch `/api/v1/applications/<id>/stages` and print `jvmGcTime / executorRunTime` per stage. On a laptop run with 2 million rows the share was about 10 to 15% for the aggregation stage. The exact value varies between runs; the point is the method.

::: try
**4. Production task.** A nightly job on 24 GB, 8-core executors shows 18% GC and occasional lost executors. Write the configuration you would try first, and explain what you would measure.
:::

?? A solution to 4
Keep the total core count but use 4-core executors and a heap near 16 to 20 GB so each task gets a larger share, raise the shuffle partitions, and enable GC logs and executor metrics for comparison:

```properties
spark.executor.cores            4
spark.executor.memory           16g
spark.executor.extraJavaOptions -Xlog:gc*:file=/tmp/gc-%p.log:time,uptime -XX:InitiatingHeapOccupancyPercent=35
```

Compare GC share, stage durations and lost executors over several runs on the same input before changing anything else.

### What comes next

GC trouble in PySpark often comes with a second memory consumer, the Python worker, and with serialization costs between JVM and Python. The next section, [PySpark-specific performance](#pyperf), covers Arrow, pandas UDFs, worker reuse and how to keep Python from becoming the bottleneck.
