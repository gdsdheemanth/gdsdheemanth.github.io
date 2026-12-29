This section is for engineers who can already write Spark jobs and read a plan, and who now have to make a slow or expensive job fast without guessing. It assumes the Spark UI and plan reading from [Spark SQL and the DataFrame API](#sql), the shuffle mechanics from [Shuffle internals](#shuffle), the memory model from [Memory management](#memory) and the way AQE re-plans at runtime from [Adaptive Query Execution](#aqe). It is the first section of the tuning part; the next one, [Data skew: detection and fixes](#skew), applies the method to its most common single cause.

**What you will be able to do afterwards**

- Run a tuning investigation as a loop: baseline, find the critical stage, name the bottleneck from task metrics, change one thing, measure, keep or revert.
- Read a stage page and decide whether the problem is skew, spill, garbage collection, shuffle volume, tiny tasks, input I/O, the driver or Python.
- Size executors from a node specification with explicit arithmetic, and defend the choice between fat, tiny and balanced executors.
- Choose between dynamic allocation and fixed executors, and size the driver for broadcasts and collects.
- Name the dozen configs that matter, their defaults on Spark 4.3, and which of them can be changed at runtime.
- Tell a tuning story in the shape interviewers listen for: symptom, evidence, root cause, change, measured result.

**The big picture**

A Spark job is a chain of stages, and the slowest stage sets the wall-clock time. Inside a stage, every task does the same work on a different slice of data, so the stage is as slow as its slowest task. Almost every performance problem is one of a small list of patterns visible in the task metrics: one task holds too much data (skew), all tasks hold too much (spill, GC), tasks are too small (scheduling overhead), the data volume itself is too large (shuffle or input), or the work is not on the executors at all (driver, Python). Configuration changes the shape of the machine that runs the work; data and query changes reduce the work itself. Tuning is the discipline of finding which of these it is before touching anything.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Method

This group is about process. The configs come later in the section on purpose: a reader who knows the knobs but not the method will turn them in random order, while a reader who knows the method can find the right knob in the documentation in a minute. The first topic covers measurement and discipline, the second covers diagnosis from the Spark UI.

### Measure first: the baseline and the tuning loop

::: plain
A doctor takes your temperature and history before prescribing anything. Tuning without a baseline is prescribing blind: you cannot tell whether the change helped, whether the job was just faster today because the cluster was quiet, or whether you made another stage slower. The loop is simple: measure, find the single biggest problem, change one thing, measure again.
:::

[[fig:tuningLoop]]

**What goes into a baseline.** Record, for a representative run on representative data: wall-clock time, cost (executor-hours, or the cloud bill), input and output bytes and rows, the per-stage durations from the Spark UI, shuffle read and write totals, spill, and GC time. Keep the SQL plan (`df.explain("formatted")`) and the configs actually in effect (the Environment tab, not the config file you believe was deployed). A single run is a sample, not a measurement: cluster neighbours, cold file caches and spot-instance loss vary run to run, so repeat at least twice or tune on a sample you can rerun cheaply and confirm on the full data at the end.

**Why the critical stage matters.** Stages that run one after another add up; stages that run in parallel overlap. Only the stages on the longest dependency chain, the critical path, matter for wall time. A stage that takes 10 minutes but runs alongside a 40-minute stage is not worth touching for latency (it may still matter for cost). The Jobs tab event timeline shows which stages overlap, and the stage list sorted by duration gives the first candidate.

**One change at a time.** Two changes made together hide each other: raising shuffle partitions and raising the broadcast threshold can both help, or one can help and one hurt by the same amount. Interactions are real: more executor cores change the memory per task and therefore the spill that a partition-count change was meant to fix. Change one thing, rerun, compare to baseline, record the numbers in a table, and then decide whether to keep it. If a change gives no measurable gain, revert it; configs accumulate like debt, and an unexplained `spark.*` line in a job script is a future outage.

**Fix the data and the query before the configs.** The order of leverage is:

1. **Read less.** Partition and column pruning, predicate pushdown, a better file layout, compaction of small files (see [Partitioning](#partition) and the lakehouse notes in the [Data Engineering course](index.html#lakehouse)).
2. **Move less.** Filter and project before joins and aggregations, pre-aggregate, broadcast the small side, avoid needless `distinct`, `repartition` and `orderBy`.
3. **Compute cheaper.** Built-in functions instead of Python UDFs (see [UDFs and Arrow](#udf)), fewer wide stages.
4. **Shape the machine.** Executor size, partition counts, memory fractions.

Each rung typically gives smaller gains than the one above it, and the first two rungs are also cheaper to maintain than a tuned config.

> **Pitfall:** Comparing a tuned run against an old baseline taken on different data or a different day proves nothing. Rerun the baseline on the same input, or tune on a fixed snapshot of the input.

> **Tip:** Keep a one-page tuning log: date, change, wall time, cost, key stage metrics, verdict. It becomes the raw material for interview stories and for the next engineer.

::: deeper
**The cost metric.** Wall time and cost pull in different directions. A job that finishes in 20 minutes on 400 cores costs about as much as one that takes 80 minutes on 100 cores if the work parallelises perfectly, but real jobs do not: shuffles and stragglers mean that adding cores shows diminishing returns, so cost per run usually rises with cluster size while wall time falls. Decide which you are optimising before you start. Batch pipelines with a deadline optimise cost subject to the deadline; interactive and streaming work optimise latency.

**Where the numbers come from.** The UI reads from the status store fed by `LiveListenerBus` events. The same data is available after the fact through the event log and the history server, and through the REST API under `/api/v1/applications/<id>/stages`, where the `taskSummary` endpoint of a stage gives the min, quartiles and max you need for classification without opening a browser. Scripting this turns a tuning loop into a reproducible benchmark.

**Benchmarks lie in predictable ways.** Local-mode runs hide network and shuffle cost; a warm OS page cache hides storage latency; a small sample hides skew because rare hot keys are absent; and adaptive execution (AQE) changes the plan between runs depending on the statistics it sees. Always confirm a change on full-size data before calling it done.

**Regression protection.** Persist the per-stage metrics of each production run (from the event log or the REST API) and alert when duration or shuffle volume moves by more than a threshold. A tuning gain that is not defended is lost at the next schema or data change.

> **Interview:** "How do you approach a slow Spark job?" A strong answer: "I never start from configs. I get a baseline for the run, open the Spark UI and sort stages by duration to find the critical one, and read its task summary to classify it: skew, spill, GC, too many tiny tasks, input bound, shuffle bound, driver or Python bound. Then I fix the cause at the highest rung I can: read or move less data first, then the query, then the cluster shape. I change one thing at a time and compare with the baseline. Last, I record the result and add a regression check." The answer shows method, not a list of settings.
:::

::: check
?? Why change one thing at a time?
Because interacting changes hide each other: you cannot tell which helped, and some combinations cancel or make things worse. A recorded single change can be kept or reverted on evidence.

?? A 10-minute stage runs in parallel with a 45-minute stage. Which do you tune to cut wall time?
The 45-minute one, because it is on the critical path. The 10-minute stage only matters for cost.

?? Why is the baseline taken on the same input as the tuned run?
Different data volume, skew or cache state changes the result on its own, so the comparison would measure the input rather than your change.
:::

::: resources
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · official guide to data serialization, memory tuning and parallelism
- Docs: [Optimize Databricks, Spark and Delta Lake workloads](https://www.databricks.com/discover/pages/optimize-data-workloads-guide) · Databricks guide
- Docs: [Monitoring and Instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · the web UI, history server, event log and REST API
- Docs: [Performance Tuning (Spark SQL)](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · caching, join hints, AQE and skew join settings
- Video: [Apache Spark Core: Deep Dive, Proper Optimization](https://www.youtube.com/results?search_query=Daniel+Tomes+Apache+Spark+Core+Deep+Dive+Proper+Optimization) · Daniel Tomes talk
:::

### Classify the critical stage from the UI

::: plain
A slow stage is a symptom, like a fever. Before choosing a treatment you read the chart: is one task far slower than the rest, are all tasks heavy, or are all tasks absurdly small? The pattern across the tasks of the stage names the disease.
:::

[[fig:method_classify]]

**Where to look.** Open the stage page for the slowest stage. Three places carry the evidence:

- **Summary Metrics for Completed Tasks**: min, 25th percentile, median, 75th percentile and max for Duration, GC Time, Scheduler Delay, Shuffle Read Size, Spill (memory and disk), Input Size and Peak Execution Memory. The gap between median and max is the single most useful number on the page.
- **Aggregated Metrics by Executor**: whether one executor is slow, or failing, or holds a hot partition.
- **Event timeline** (expand it): the coloured bars show how each task spent its time, split into scheduler delay, task deserialization, shuffle read, executor compute, shuffle write and result serialization. A task that is mostly shuffle read waits on the network or on a slow fetch; one that is mostly compute is CPU bound.

**The classification table.**

| What the stage shows | Bottleneck | First fix |
|---|---|---|
| Max duration or max shuffle read many times the median, a few long bars on the timeline | Skew | AQE skew join, broadcast the small side, salting or hot-key isolation (next section) |
| Spill (disk) on most tasks, high peak execution memory | Partitions too large for the memory per task | More partitions, filter or pre-aggregate earlier, fewer cores per executor |
| GC time above roughly 10% of task time on most tasks | Memory pressure, often object-heavy code | Smaller partitions, fewer cores per executor, avoid collections of objects and UDFs |
| Shuffle write much larger than the stage input | Too much data crosses the network | Filter and project before the exchange, pre-aggregate, broadcast |
| Thousands of tasks lasting tens of milliseconds, large scheduler delay | Too many tiny partitions | Fewer partitions, larger files, let AQE coalesce, compact the source |
| Input Size dominates time, little compute | Input I/O bound | Pruning, pushdown, better layout, compaction, a faster storage path |
| Executors idle between jobs, driver CPU busy | Driver bound | Remove `collect`, `toPandas` and driver loops, reduce file listing |
| Executor compute high but a `python` process is the hot one | Python UDF bound | Built-in functions, pandas or Arrow UDFs |

**Reading the SQL tab alongside.** The stage tells you where time goes; the SQL tab tells you which operator it belongs to. Open the query, and find the node whose metrics match: a sort-merge join with a huge "data size" on the exchange, a `FileScan` with "number of files read" in the hundreds of thousands, or a scan whose "files pruned" is zero when you expected partition pruning. The pairing of stage and operator turns "this stage is slow" into "this join is the wrong strategy".

> **Pitfall:** Judging by average task time. A stage with a 20 s median and a 20 minute max has a mean that looks harmless and a wall time that is the max. Always read the max against the median.

> **Pitfall:** Fixing the stage that is most visible instead of the critical one. A big but parallel stage is a cost problem; a modest stage that every later stage waits on is a latency problem.

::: deeper
**Scheduler delay and tiny tasks.** Each task costs a fixed overhead: the driver serialises and sends it, the executor deserialises it, and the result is reported back. If useful work per task is a few milliseconds, overhead dominates, and the UI shows large scheduler delay and task deserialization time. The cure is fewer, larger partitions; AQE's coalescing (see [Adaptive Query Execution](#aqe)) does this automatically for shuffle outputs, but not for input files, where the file layout and `spark.sql.files.maxPartitionBytes` decide.

**Spill means the working set exceeded execution memory.** Spill (memory) is the deserialised size of the data that was spilled and Spill (disk) is the serialized size written to disk (compressed when `spark.shuffle.spill.compress` is on); the first is usually the larger. Disk spill is not a failure but each spilled byte is written and read back, so a stage with spill on every task often runs two to several times slower than the same stage with enough memory. Compare the per-task data size (shuffle read size per task) with the execution memory per task, roughly `spark.memory.fraction` times the heap, minus reserved memory, divided by the cores per executor (see [Memory management](#memory)).

**GC time is a symptom, not the cause.** Long GC pauses usually come from large live sets of small objects: wide rows decoded to Java objects, large collections in a UDF, many cached deserialised records. Reducing partition size or cores per executor lowers the live set per JVM; moving work into built-in expressions keeps data in Tungsten's binary format, which the garbage collector does not need to trace.

**Stragglers that are not skew.** A single slow task with a normal data size is a slow node, a bad disk, a noisy neighbour or a stuck fetch. The Executors tab and the task's host show it. Speculative execution (a later topic) exists for this case and is the wrong tool for skew, because the duplicate copy of a skewed task has the same amount of data and is just as slow.

**Streaming differs.** For a streaming query the same method applies to a micro-batch, but the metrics of interest are in the Structured Streaming tab: input rate against processing rate, batch duration against the trigger interval, and the state operator's memory. A stage-level classification still works on the batch's jobs.

> **Interview:** "A stage has 200 tasks. 199 finish in 20 seconds and one takes 15 minutes. What is it, and what do you check?" "The median-to-max gap says one task has far more work: most likely skew on a join or aggregation key. I confirm by comparing the shuffle read size of that task with the median, and by finding the key (a `groupBy(key).count()` on the join input, sorted descending). If the sizes are equal and only the time differs, it is a slow executor and I look at the Executors tab and consider speculation. For skew I start with AQE skew join handling for sort-merge joins, broadcast if one side is small, and salting for aggregations."
:::

::: check
?? A stage's median task takes 20 s and the max takes 15 minutes, with shuffle read sizes of 80 MB and 9 GB respectively. What is the diagnosis?
Data skew: one partition holds over 100 times the median data. Look for the hot key, then use AQE skew join, broadcast or salting.

?? Almost every task spills to disk and none stands out. What do you change?
Make partitions smaller or give each task more memory: raise the partition count (or let AQE coalesce from a higher initial count), reduce data before the shuffle, or reduce cores per executor.

?? Thousands of tasks, each 30 ms, with large scheduler delay. What is the problem and the fix?
Too many tiny partitions, so per-task overhead dominates. Reduce partitions, compact small files, and let AQE coalesce shuffle partitions.
:::

::: resources
- Docs: [Monitoring and Instrumentation: web UI](https://spark.apache.org/docs/latest/web-ui.html) · what every tab and metric on the stage page means
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · memory tuning, GC and level of parallelism
- Docs: [Web UI: Stages tab and SQL tab](https://spark.apache.org/docs/latest/web-ui.html#stages-tab) · task summary metrics and the event timeline
- Repo: [AppStatusStore in Spark core](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/status/AppStatusStore.scala) · where the UI's task distributions are computed
:::

## Executor sizing

Sizing decides how many tasks run at once and how much memory each one gets. It is arithmetic first and measurement second: start from the node specification, derive a defensible shape, then adjust from the evidence in the UI. The first topic works through the executor; the second covers the driver and the question of how many executors to have at any moment.

### Sizing executors: nodes, cores, memory and overhead

::: plain
Think of a node as a warehouse floor and executors as work crews. One crew for the whole floor means one slow manager and a disaster if the crew is sent home; a crew of one person each means every crew needs its own copy of the blueprints. A handful of mid-size crews, with space left for the building's own staff, is the usual sweet spot.
:::

[[fig:method_node]]

**The recipe.** Start with a node of 16 cores and 64 GB, 10 nodes in total.

1. **Reserve for the node.** Leave 1 core and about 8 GB for the operating system, the node manager (YARN NodeManager or the Kubernetes kubelet) and any monitoring agents: 15 cores and 56 GB usable.
2. **Choose cores per executor.** Take 5, the usual starting point (reasons below). That gives 15 / 5 = 3 executors per node.
3. **Split the memory.** 56 / 3 is about 18.6 GB per executor slice. The container must hold the heap plus overhead, and the overhead default is the larger of 384 MB and 10% of the heap (`spark.executor.memoryOverheadFactor` is 0.1 on Spark 4.3, except 0.4 for non-JVM jobs such as PySpark on Kubernetes). Heap 16 GB plus 1.6 GB overhead is 17.6 GB, which fits in the slice with room to spare.
4. **Count executors.** 3 executors times 10 nodes is 30. If the driver or the YARN ApplicationMaster runs on the cluster and needs a slot, subtract one: about 29 executors and 145 task slots.

```text
--num-executors 29 --executor-cores 5 --executor-memory 16g
```

On Kubernetes the same arithmetic applies, with the node's allocatable resources (what the kubelet reports after its own reservations) in place of the raw hardware, and pod requests that must fit the node. On YARN the container ceiling is `yarn.scheduler.maximum-allocation-mb`, and a request above it is rejected, so check the cluster's limits first.

**Why about 5 cores per executor.** Three forces set the range:

- **Storage throughput.** Early guidance, still repeated, says an HDFS client saturates around five concurrent tasks per executor because one JVM's reads contend on a single set of DataNode connections. Measure rather than trust: on object storage and fast local disks the limit is higher.
- **Garbage collection.** All tasks of an executor share one heap. More concurrent tasks means a larger live set and longer pauses; heaps above roughly 32 GB also lose compressed object pointers in the JVM, wasting memory.
- **Overhead per executor.** Each JVM carries fixed costs: its overhead memory, copies of broadcast variables, cached blocks that are not shared, and one connection set to the shuffle service. Many tiny executors pay this many times.

**The memory per task is what you are really tuning.** Roughly, execution and storage memory is `spark.memory.fraction` (0.6) of the heap less 300 MB reserved, and tasks sharing an executor split it. A 16 GB heap gives about 9.4 GB of unified memory, so 5 concurrent tasks get roughly 1.9 GB each for execution. If a partition's working set is larger than that, it spills. Lowering cores per executor, or raising heap, raises the memory per task.

[[fig:method_container]]

| Shape | Strength | Weakness |
|---|---|---|
| Fat (15 cores, 56 GB) | Few JVMs, broadcasts stored once per node | Long GC pauses, I/O contention, a lost executor throws away a large share of the work, one slow task blocks many cores |
| Balanced (about 5 cores, 16 to 20 GB) | Moderate GC, small failure unit, good packing | Broadcast and cache copies per executor |
| Tiny (1 core, 3 GB) | Cheap failure unit | Duplicated broadcasts and caches, no memory sharing between tasks (one big task cannot borrow from idle neighbours), very high per-executor overhead |

> **Pitfall:** Giving a PySpark job the same heap-to-overhead ratio as a Scala job. Python workers run outside the JVM heap, so their memory comes from the overhead (or from `spark.executor.pyspark.memory` where set). If YARN or Kubernetes kills executors with exit code 143 or `OOMKilled` while the heap looks healthy, raise the overhead (a 20% to 40% share is not unusual for pandas UDF workloads) rather than the heap.

> **Tip:** Make the arithmetic explicit in the job's documentation: "node 16 cores and 64 GB, 15 cores and 56 GB usable, 3 executors of 5 cores and 16 GB". The next engineer can then change the numbers with the node type.

::: deeper
**Worked check for a bigger node.** For 20 nodes of 32 cores and 128 GB: reserve 1 core and 8 GB, leaving 31 cores and 120 GB. At 5 cores per executor that is 6 executors per node (30 cores, one core idle), 20 GB per slice, so an 18 GB heap (plus 1.8 GB overhead) fits. Total: 120 executors, 119 after reserving one for the driver or ApplicationMaster. The idle core is the price of whole executors; 4 cores per executor with 7 executors per node (28 cores) is the alternative if you prefer a smaller JVM.

**The container limit.** YARN and Kubernetes enforce the container or pod memory limit on the resident set of the whole process tree. The heap is capped by `-Xmx`, but direct buffers (Netty), the JVM's metaspace and thread stacks, off-heap memory (`spark.memory.offHeap.size`, which Spark adds to the request) and Python workers are not. Hence the overhead term. The heap that a container can use is a number you derive, not a number you request.

**Task slots versus cores.** The scheduler places `spark.executor.cores / spark.task.cpus` tasks at once on an executor (`spark.task.cpus` is 1). Raising `spark.task.cpus` is a way to give each task more CPU and, indirectly, more memory per task when you want fewer concurrent tasks without changing the executor shape, for instance for multi-threaded native code in a UDF.

**Why the 5-core folklore needs testing.** The original reasoning came from HDFS client throughput on spinning disks. On modern clusters with SSDs, local NVMe shuffle disks or object stores, the bottleneck moves to GC and memory per task, and 4 to 8 cores per executor are all reasonable. Treat 5 as a first guess and let the stage metrics (GC time, spill, task time distributions) move it.

**Tuning GC.** Spark 4 on a recent JDK defaults to the JVM's G1 collector on most setups; large heaps with many cores benefit from a reasonable `-XX:InitiatingHeapOccupancyPercent` and from keeping the heap below the sizes where pauses grow. The first fix is still structural (smaller partitions, fewer cores, fewer objects); collector flags come last. See [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html#garbage-collection-tuning) for the diagnosis steps.

> **Interview:** "Size executors for 20 nodes of 32 cores and 128 GB." "Reserve a core and about 8 GB per node for the OS and daemons, which leaves 31 cores and 120 GB. I would take 5 cores per executor, so 6 executors per node and 20 GB per slice. Heap about 18 GB plus 10% overhead fits in the slice, so about 119 to 120 executors. That is a starting point: I then read GC time and spill in the stage metrics and shift cores or memory per executor if they show pressure. For PySpark with pandas UDFs I would raise the overhead share."
:::

::: check
?? For 10 nodes with 16 cores and 64 GB each, give the executor shape.
Reserve 1 core and 8 GB per node: 15 cores, 56 GB. With 5 cores per executor that is 3 per node, about 18.6 GB each, so a 16 GB heap plus overhead. 30 executors, about 29 after one is reserved for the driver or ApplicationMaster.

?? Why not one executor per node using all cores?
A huge heap with many concurrent tasks means long GC pauses, I/O contention, and an expensive failure unit: losing that executor loses a large share of running tasks and cached data.

?? A PySpark job is killed by YARN with exit code 143 while the heap graph looks fine. What is wrong?
The container exceeded its limit because Python workers and off-heap buffers live outside the heap, in the overhead. Raise `spark.executor.memoryOverhead` (or set `spark.executor.pyspark.memory`).
:::

::: resources
- Docs: [Running on YARN: configuration](https://spark.apache.org/docs/latest/running-on-yarn.html#configuration) · executor and ApplicationMaster resource properties on YARN
- Docs: [Amazon EMR best practices](https://aws.github.io/aws-emr-best-practices/) · sizing guides (written for EMR, the arithmetic transfers to any YARN cluster)
- Docs: [Running on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · pod resources, overhead and executor requests
- Docs: [Spark configuration: application and memory properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · executor cores, memory, overhead and pyspark memory
- Docs: [The Internals of Spark Core: memory management](https://books.japila.pl/apache-spark-internals/memory/) · unified memory and per-task limits in the source
:::

### The driver and dynamic allocation

::: plain
The driver is the project manager: it keeps the plan, collects the reports and, when asked, holds the shared reference material. It does no heavy lifting but can still be overwhelmed by paperwork. Dynamic allocation is a staffing agency: it hires crews when there is a backlog and releases them when they sit idle, at the price of some hiring delay.
:::

**What the driver holds.** The driver runs the planner, the DAG and task schedulers, the UI's status store and all metadata about stages, tasks and shuffle map outputs. It also holds anything you bring back to it: `collect()` and `toPandas()` results, the build side of a broadcast join (collected on the driver, then sent to executors), accumulators and, for Python, the Py4J gateway. Its size is a function of those, not of the data volume.

| Driver load | What grows | Setting to check |
|---|---|---|
| Many tasks (hundreds of thousands) | Task and stage metadata, the UI store | `spark.driver.memory`, `spark.ui.retainedTasks`, fewer partitions |
| Broadcast join with a large build side | The collected table plus a serialised copy | `spark.driver.memory`, `spark.sql.autoBroadcastJoinThreshold` |
| `collect()`, `toPandas()` | The full result in memory | `spark.driver.maxResultSize` (1 GB default), `spark.driver.memory` |
| Huge file listings | File index for every partition | Partition layout, metadata caching |
| Many shuffle partitions times many map tasks | `MapStatus` for every map output | Fewer partitions, push-based shuffle |

The defaults are `spark.driver.memory` 1g and `spark.driver.maxResultSize` 1g. A rule of thumb for jobs that broadcast: the driver needs several times the size of the largest broadcast table (the rows are collected, serialised and held at once), so a 400 MB broadcast wants a driver of at least a few GB. In cluster mode the driver is itself a container and needs overhead just like an executor (`spark.driver.memoryOverhead`).

**Dynamic allocation.** With a fixed number of executors, a job that spends most of its time in a narrow stage keeps the whole cluster reserved. Dynamic allocation adds executors when tasks queue and removes them when they idle. The knobs and their defaults on Spark 4.3:

| Setting | Default | Meaning |
|---|---|---|
| `spark.dynamicAllocation.enabled` | false | Turn it on (many platforms do by default) |
| `minExecutors` | 0 | Floor the application never goes below |
| `initialExecutors` | value of `minExecutors` | How many to request at start |
| `maxExecutors` | unbounded | Ceiling; set it to protect other tenants |
| `schedulerBacklogTimeout` | 1s | How long tasks wait before more executors are requested, then ramping exponentially |
| `executorIdleTimeout` | 60s | Idle time before an executor is released |
| `shuffleTracking.enabled` | true | Keep executors that hold live shuffle data (no external shuffle service needed) |

The mechanism has two sides. Scale up: if tasks stay pending longer than the backlog timeout, the allocation manager asks for 1, then 2, 4, 8 more executors each round. Scale down: an executor idle for the idle timeout is removed, unless it holds cached blocks or, with shuffle tracking, shuffle data still needed by an active job. Removing an executor that holds shuffle files used to require an external shuffle service; shuffle tracking and, on Kubernetes, executor decommissioning replaced that requirement.

> **Pitfall:** Setting `maxExecutors` to a very large number "for flexibility" on a shared queue. The job will take what it can and starve others, and a surprise cost on a cloud bill follows. Always set a ceiling that matches the capacity you intend to use.

> **Tip:** For recurring pipelines with a known workload, a fixed number of executors gives repeatable timing and no ramp-up delay. Use dynamic allocation for shared clusters, interactive sessions and jobs whose parallelism varies strongly between stages.

::: deeper
**The allocation loop.** `ExecutorAllocationManager` runs a scheduled task every 100 ms, computes the target number of executors from pending and running tasks divided by task slots per executor, and asks the cluster manager (via `ExecutorAllocationClient`) for the difference. It tracks idle executors with timers and removes expired ones. Executors holding cached RDD blocks use `spark.dynamicAllocation.cachedExecutorIdleTimeout`, which has no timeout by default, so cached data keeps its executors alive. See the Internals of Spark Core chapter on dynamic resource allocation for the code path.

**Why shuffle data complicates scale-down.** A map output lives in the executor's local disk and is served by that executor (or by an external shuffle service). If the executor is removed, reducers that need its files trigger a `FetchFailedException`, and the map stage is recomputed. Shuffle tracking marks executors that hold needed shuffle blocks as non-removable until the shuffle is no longer referenced (garbage collected on the driver) or `shuffleTracking.timeout` passes (no timeout by default). The consequence: with a long-lived session that keeps references to old DataFrames, executors may never scale down. See [Shuffle internals](#shuffle) for the data these executors hold.

**Initial executors and the ramp.** The exponential ramp takes several seconds to reach a large target, which is noticeable on short jobs. Setting `minExecutors` or `initialExecutors` to a sensible fraction of the expected peak removes the ramp for the first stage while keeping the elasticity.

**Driver failure modes.** An out-of-memory error in the driver shows up as a lost application, `Total size of serialized results ... is bigger than spark.driver.maxResultSize` for oversize collects, or a broadcast failure. For the latter the message mentions the broadcast timeout or the driver memory. Two defensive habits: avoid `collect()` on anything that might grow, and project a broadcast side down to the needed columns before the join.

> **Interview:** "Dynamic allocation or fixed executors?" "It depends on the workload and the cluster. On a shared multi-tenant cluster, or when stages differ a lot in parallelism, dynamic allocation saves resources. I would set min to cover the ramp-up for the first stage, a max that matches the queue's share, and rely on shuffle tracking or decommissioning so scale-down does not destroy shuffle data. For a fixed, recurring batch job on a dedicated cluster, fixed executors give repeatable timings and avoid scaling churn."
:::

::: check
?? What does the driver need memory for, besides orchestration?
Collected results, the build side of broadcast joins, accumulators, and metadata for stages, tasks and shuffle map outputs.

?? Which settings bound how many executors dynamic allocation can use, and what are their defaults?
`minExecutors` (0), `initialExecutors` (the value of `minExecutors`) and `maxExecutors` (unbounded). Set a finite maximum on shared clusters.

?? Why can an executor fail to scale down even though it is idle?
It may hold cached blocks, or with shuffle tracking it holds shuffle data still referenced by the application, so it is kept alive.
:::

::: resources
- Docs: [Job Scheduling: dynamic resource allocation](https://spark.apache.org/docs/latest/job-scheduling.html#dynamic-resource-allocation) · the request and removal policies
- Blog: [Spark Internals stories: Dynamic allocation](https://vinodkc.github.io/sparklearning/execution/dynamic_allocation.html) · Vinod KC
- Docs: [The Internals of Spark Core: Dynamic resource allocation](https://books.japila.pl/apache-spark-internals/dynamic-allocation/) · ExecutorAllocationManager walkthrough
- Repo: [ExecutorAllocationManager.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/ExecutorAllocationManager.scala) · the allocation loop
- Docs: [Spark configuration: dynamic allocation](https://spark.apache.org/docs/latest/configuration.html#dynamic-allocation) · defaults and descriptions
:::

## Configs that matter most

Spark has hundreds of settings and a handful carry almost all of the value. They fall in three families: how work is cut into tasks (partitions), which strategy the planner picks (joins and AQE), and how the executor's resources are spent (memory, serialisation, stragglers). The first topic covers the SQL-side settings, the second the executor-side ones and the rules about when and where a setting takes effect.

### Partition, join and AQE settings

::: plain
These settings decide the size of the pieces and the route the data takes. Pieces that are too large overflow memory; pieces that are too small drown the scheduler in paperwork; a join strategy that ships a big table across the network when a small one could be handed out to everyone wastes the most expensive resource in the cluster.
:::

| Setting | Default on 4.3 | What it controls |
|---|---|---|
| `spark.sql.shuffle.partitions` | 200 | Partitions after a shuffle (joins, aggregations) |
| `spark.sql.files.maxPartitionBytes` | 128 MB | Target bytes per input partition for file sources |
| `spark.sql.files.openCostInBytes` | 4 MB | Estimated cost of opening a file, so small files are packed together |
| `spark.sql.autoBroadcastJoinThreshold` | 10 MB | Largest table the planner will broadcast on its own |
| `spark.sql.adaptive.enabled` | true | AQE re-optimises at runtime |
| `spark.sql.adaptive.advisoryPartitionSizeInBytes` | 64 MB | Target size when AQE coalesces or splits shuffle partitions |
| `spark.sql.adaptive.coalescePartitions.initialPartitionNum` | unset (uses shuffle partitions) | Starting partition count for coalescing |
| `spark.sql.adaptive.skewJoin.skewedPartitionFactor` | 5.0 | A partition is skewed if larger than this times the median... |
| `spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes` | 256 MB | ...and larger than this size |

**Shuffle partitions.** The default of 200 is a historical constant. It is wrong for both small and large jobs: 200 partitions of a 50 GB shuffle means 250 MB per task and spill, while 200 partitions of 20 MB is 200 tiny tasks. The target is partitions of roughly 100 to 200 MB of shuffle data (and at least as many partitions as cores). With AQE on, set the initial count high (for example `spark.sql.adaptive.coalescePartitions.initialPartitionNum`, or simply a large shuffle partitions value) and let coalescing merge small neighbours toward the 64 MB advisory size. Coalescing can only merge, never split, so a start that is too low stays too low, except for skewed join partitions that AQE splits separately. On Spark 4.3 a small aggregation with 2,000 requested partitions ends up with a single coalesced partition:

```text
AdaptiveSparkPlan isFinalPlan=true
+- ResultQueryStage 1
   +- *(2) HashAggregate(keys=[k#5L], functions=[count(1)])
      +- AQEShuffleRead coalesced
         +- ShuffleQueryStage 0
            +- Exchange hashpartitioning(k#5L, 2000), ENSURE_REQUIREMENTS
```

**Input partitions.** For file sources the partition size is computed from `maxPartitionBytes`, the total file sizes plus `openCostInBytes` per file, and the default parallelism. Many small files are packed into one partition up to the target size, but each file still costs an open and a read; a directory of 100,000 tiny files is slow whatever the setting, and compaction is the real fix. Lower `maxPartitionBytes` when per-row work is heavy and tasks are few; raise it when tasks are short and numerous.

**Broadcast threshold.** At 10 MB the planner is conservative. Raising it to a few hundred MB turns sort-merge joins into broadcast hash joins and removes the shuffle of the large side, often the biggest single win available. The limits are memory: the build side is collected to the driver, then held in every executor, and the threshold applies to the planner's size estimate, which can be wrong without statistics. With AQE, the broadcast decision can also be taken at runtime from actual shuffle sizes, so a join that looked too big at plan time can become a broadcast join. See [Physical join strategies](#joinphys) for the mechanics.

> **Pitfall:** Raising the broadcast threshold without raising driver memory. The build side is materialised on the driver first; an out-of-memory error on the driver after such a change is the classic symptom.

> **Tip:** Project the small side to only the needed columns and filter it before the join; the estimated size, and the broadcast, shrinks accordingly.

::: deeper
**How AQE decides.** After each shuffle map stage finishes, `AdaptiveSparkPlanExec` has exact partition sizes in the `MapOutputStatistics`. Rules then run on the remaining plan: `CoalesceShufflePartitions` merges adjacent partitions up to the advisory size (subject to `minPartitionSize`, 1 MB, and a minimum count), `OptimizeSkewedJoin` splits partitions above both the factor and the threshold, and the join-strategy rules can switch a sort-merge join to a broadcast hash join when one side is small enough at runtime. `OptimizeShuffleWithLocalRead` (the local shuffle reader, `spark.sql.adaptive.localShuffleReader.enabled`, on by default) avoids network reads when a join was converted to broadcast. The effect is visible in the SQL tab as `AQEShuffleRead` nodes with their `coalesced`, `skewed` or `local` annotations. See [Adaptive Query Execution](#aqe) for the full treatment.

**Skew settings.** The two skew conditions are conjunctive: a partition counts as skewed only if it exceeds the factor times the median partition size and the absolute threshold. The default 256 MB threshold means moderately uneven partitions are left alone. If the UI shows a long tail at, say, 100 MB against a 10 MB median, lower the threshold with evidence (and lower the advisory size accordingly). Skew handling splits one side of an inner or certain outer joins; it does not help aggregations, where salting is the tool. The next section covers this.

**Why not just set shuffle partitions to a huge number?** Each extra partition adds a task to schedule, a shuffle file index entry and a block to fetch. With M map tasks and R reduce partitions the number of fetched blocks is M times R, so 10,000 maps times 10,000 reducers is 100 million block requests. AQE reduces the cost after the fact, but the map side still writes and indexes all R segments. Start high enough to avoid spill, not arbitrarily high.

**Statistics matter.** The planner's broadcast decision uses `sizeInBytes` from table statistics (or file sizes for file sources, which are exact for plain scans but not after filters or joins). `ANALYZE TABLE ... COMPUTE STATISTICS` and column statistics improve estimates; with AQE, runtime statistics make up for missing ones.

> **Interview:** "How do you choose `spark.sql.shuffle.partitions`?" "I aim for 100 to 200 MB of shuffle data per partition, from the Shuffle Read size in the UI. With AQE on I set the initial value high enough that no task spills and let coalescing reduce it to the 64 MB advisory size. A fixed value that I tuned for last month's data volume goes stale; AQE makes the setting robust to growth."
:::

::: check
?? What does AQE do to a shuffle with 2,000 partitions of tiny data?
It reads the real map output sizes and coalesces adjacent partitions up to the advisory size (64 MB), so few tasks run instead of 2,000.

?? Why can raising `autoBroadcastJoinThreshold` cause a driver out-of-memory error?
The build side is collected to the driver before being broadcast, so a larger threshold needs more driver memory (and executor memory for each copy).

?? When is a partition treated as skewed by AQE?
When it is larger than `skewedPartitionFactor` (5.0) times the median partition size and larger than `skewedPartitionThresholdInBytes` (256 MB).
:::

::: resources
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · reference for every property and default
- Docs: [Performance Tuning (Spark SQL)](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast, partition and AQE settings with their meaning
- Docs: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · AQE rules and stages
- Repo: [CoalesceShufflePartitions.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/CoalesceShufflePartitions.scala) · the coalescing rule
- Video: [Apache Spark Core: Deep Dive, Proper Optimization](https://www.youtube.com/results?search_query=Daniel+Tomes+Apache+Spark+Core+Deep+Dive+Proper+Optimization) · Daniel Tomes talk on partition sizing
:::

### Executor settings, scope and precedence

::: plain
Some settings are the building's foundations and can only be chosen before the building goes up; others are furniture you can move any time. Knowing which is which saves hours of "I changed it and nothing happened". And when two settings say different things, the more specific one wins.
:::

**Executor shape.** `spark.executor.memory`, `spark.executor.cores` (1 on YARN, all the worker's cores on standalone), `spark.executor.memoryOverhead` (unset, so the max of 384 MB and 10% of the heap) and `spark.executor.instances` give the layout from the previous group. `spark.memory.fraction` (0.6) and `spark.memory.storageFraction` (0.5) divide the heap; change them only when the UI shows execution spill with unused storage or the reverse. See [Memory management](#memory).

**Serializer.** `spark.serializer` defaults to `org.apache.spark.serializer.JavaSerializer`. Kryo (`org.apache.spark.serializer.KryoSerializer`) is faster and more compact for RDD workloads and for shuffling or caching of arbitrary objects. DataFrame and Dataset operations use Spark's internal binary row format (Tungsten) for shuffle and cache, so the serializer setting affects them far less; it still applies to broadcast values, closures' data and RDD operations underneath. Setting `spark.kryo.registrationRequired` to true makes unregistered classes fail loudly instead of silently writing full class names.

**Speculation.** `spark.speculation` is false by default. When on, the scheduler launches a duplicate of a task that runs much longer than its peers; the first copy to finish wins. On Spark 4.3 a task is a candidate when at least 90% of the stage's tasks (`spark.speculation.quantile`, 0.9) have finished and it has run longer than 3 times the median (`spark.speculation.multiplier`, 3.0), checked every 100 ms (`spark.speculation.interval`). It helps against slow disks and noisy nodes and does nothing for skew, where the copy has the same data. Because two copies of a task can run at once, writes must be idempotent: the file commit protocol handles ordinary file output, but tasks that write to external systems directly must tolerate duplicates.

**Static and runtime settings.** Settings that shape the application (the master, executor memory and cores, `spark.driver.memory`, static SQL settings such as `spark.sql.warehouse.dir` and `spark.sql.extensions`) are read once when the SparkContext or session is created. Settings that affect planning and execution of queries (most of `spark.sql.*`) can change per session. Ask the session:

```python
spark.conf.isModifiable("spark.sql.shuffle.partitions")   # True
spark.conf.isModifiable("spark.sql.warehouse.dir")        # False
spark.conf.set("spark.executor.memory", "4g")             # AnalysisException: CANNOT_MODIFY_CONFIG
```

The order of precedence for any setting is: code that sets it on the `SparkConf` or builder, then `spark-submit` flags, then `spark-defaults.conf`. In practice, put the resource settings on `spark-submit` or in the deployment template, and query-level settings in the code or session, so that each lives in one place.

**Per-write options.** Options passed to a specific read or write take precedence over the session-level setting for that operation. On Spark 4.3 with `spark.sql.files.maxRecordsPerFile` set to 100 for the session, a write of 1,000 rows produces 10 files by default and 4 when the write passes `.option("maxRecordsPerFile", "250")`:

```python
spark.conf.set("spark.sql.files.maxRecordsPerFile", "100")
df.write.parquet(path)                                       # 10 files
df.write.option("maxRecordsPerFile", "250").parquet(path)    # 4 files
```

This lets one pipeline apply a house default and override it for a single table without touching global state.

> **Pitfall:** Setting `spark.executor.memory` in the notebook after the session already exists. It raises an error or is silently ignored depending on the entry point, and the running executors keep their old size. Restart the session with the setting in the builder or submit command.

> **Pitfall:** Enabling speculation to "fix" a slow stage without checking the cause. If the slow tasks are skewed, speculation doubles the work and does not shorten the stage.

::: deeper
**Where a setting is resolved.** Core settings live in `SparkConf` and are read by components when they are constructed; there is no notification when a conf changes later, which is why changes to the executor settings after startup have no effect. SQL settings live in `SQLConf`, which is per session and read when queries are planned and executed, so changing one affects subsequent queries of that session. Child sessions created with `newSession()` inherit a copy of the parent's values and change independently. Unknown keys under `spark.` produce a warning, not an error, so a typo in a config name is silently ignored; verify with the Environment tab or `SET -v`.

**Kryo trade-offs.** Kryo output depends on registered classes: unregistered classes are written with their full name, which wastes space, and registering many classes is tedious, so registration is often skipped. Kryo also needs classes to have usable constructors and does not support everything Java serialisation does. For DataFrame-only jobs the benefit is small; for RDD jobs that shuffle objects or cache them with a serialised storage level it can be large.

**Memory fractions.** Raising `spark.memory.fraction` shrinks user memory and the reserved space for your own objects, which risks OOM in UDFs that build large structures. Lowering `storageFraction` helps jobs that cache little, but since execution can evict storage down to the protected region only, the common reason to change it is a job that caches heavily and then spills execution data, the reverse of the usual case. Evidence from the Storage tab and spill metrics should drive both.

**Speculation and commit protocols.** Speculative tasks on file sinks write to separate attempt directories under the commit protocol, and only the committed attempt's files are promoted, so duplicates do not corrupt the output. Sinks that write directly (JDBC inserts, REST calls, Kafka producers inside `foreachPartition`) have no such protection: the same row can be sent twice. Make the sink idempotent or keep speculation off for such jobs.

> **Interview:** "A teammate says they set `spark.executor.memory` in the notebook but nothing changed. Why?" "Executor memory is a core, application-level setting that is read when the SparkContext starts and the executors are launched. After the session exists it cannot be changed (Spark raises `CANNOT_MODIFY_CONFIG` for such keys, and `spark.conf.isModifiable` returns false). It has to go into the builder before the session is created, the `spark-submit` command, or the cluster's configuration, and then the application restarted. SQL settings like shuffle partitions are different: they are per-session and can change at runtime."
:::

::: check
?? Which of these can be changed at runtime: `spark.sql.shuffle.partitions`, `spark.executor.memory`, `spark.sql.warehouse.dir`?
Only `spark.sql.shuffle.partitions`; the other two are fixed at startup. `spark.conf.isModifiable(key)` tells you.

?? When does Kryo help, and when does it hardly matter?
It helps RDD jobs that shuffle or cache arbitrary objects. DataFrame operations use Spark's own binary row format, so the serializer matters little.

?? Why can speculation be harmful?
It runs duplicate copies of slow tasks. For skewed tasks it does not shorten the stage, and for sinks that write directly to external systems duplicates can cause duplicate writes.
:::

::: resources
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · application, memory, scheduling and speculation properties
- Blog: [Spark Internals stories: SparkConf to code](https://vinodkc.github.io/sparklearning/config/sparkconf_configuration.html) · Vinod KC, how a config key becomes behaviour in the code
- Docs: [Tuning Spark: data serialization](https://spark.apache.org/docs/latest/tuning.html#data-serialization) · Java versus Kryo and registration
- Docs: [Submitting Applications](https://spark.apache.org/docs/latest/submitting-applications.html) · precedence of flags, code and defaults files
- Docs: [The Internals of Spark Core: memory management](https://books.japila.pl/apache-spark-internals/memory/) · unified memory regions
:::

## Wrap-up

### Cheat sheet

| Topic | What to remember |
|---|---|
| Method | Baseline, find the critical stage, classify, fix one cause, measure, record |
| Order of leverage | Read less, move less, compute cheaper, then shape the cluster |
| Critical stage | Only stages on the longest chain set wall time; parallel stages matter for cost |
| Skew signal | Max task far above median in time and shuffle read size |
| Spill signal | Disk spill on most tasks: partitions too big for the memory per task |
| Tiny-task signal | Thousands of short tasks and large scheduler delay: too many partitions |
| Node recipe | Reserve 1 core and 8 GB; about 5 cores per executor; split slice into heap and overhead |
| Overhead | max(384 MB, 10% of heap) by default; PySpark and off-heap need more |
| Executor shapes | Fat: long GC; tiny: duplicated broadcasts; balanced is the start |
| Driver | Holds collects, broadcast build sides and metadata; `driver.memory` 1g, `maxResultSize` 1g |
| Dynamic allocation | Default off; set max on shared clusters; shuffle tracking protects shuffle data |
| Shuffle partitions | Default 200; aim 100 to 200 MB per partition; start high with AQE |
| Input partitions | `maxPartitionBytes` 128 MB; compaction beats tuning for tiny files |
| Broadcast | Default 10 MB; raise with driver memory; project the small side |
| AQE skew | Factor 5.0 and 256 MB, both must hold |
| Serializer | Kryo for RDD workloads; DataFrames use Tungsten format |
| Speculation | Off; on 4.3 quantile 0.9 and multiplier 3.0; helps stragglers, not skew |
| Scope | Core settings fixed at startup; SQL settings per session; per-write options win |

### Practice

::: try
**1. Size the cluster.** You have 12 nodes with 24 cores and 96 GB each, YARN, and a PySpark job using pandas UDFs. Propose an executor shape and justify the overhead.
:::
?? Answer to 1
Reserve 1 core and 8 GB per node: 23 cores, 88 GB. At 5 cores per executor that is 4 executors per node (20 cores, 3 left idle); using 4 cores gives 5 executors and uses 20 cores too, so 5 cores with 4 executors is the simpler choice. Each slice is 22 GB. Because pandas UDF workers live outside the heap, give a larger overhead share: a 16 GB heap with `spark.executor.memoryOverhead=5g` (container 21 GB) fits. Total 48 executors, 47 after the ApplicationMaster. Verify with spill and container-kill evidence.

::: try
**2. Classify.** A stage has 400 tasks, median 40 s, max 41 s, spill (disk) of 3 GB per task, GC time 25% of task time. What do you change first?
:::
?? Answer to 2
No skew (median and max agree); partitions are too heavy for the memory per task. Raise the shuffle partition count (or the AQE initial count), reduce data before the shuffle, and consider fewer cores per executor. Re-measure spill and GC after each change.

::: try
**3. Tune from the UI.** Write the plan you would follow for a nightly job that went from 40 to 150 minutes after a data growth.
:::
?? A solution to 3
Compare the Spark UI of a good night with the slow night using the saved metrics. Find the stage whose duration grew most, read its summary metrics for skew, spill or shuffle growth, and open the SQL tab for the operator. Typical culprits: a broadcast that no longer fits so the join fell back to sort-merge, a hot key, or shuffle partitions tuned for the old volume. Fix the cause at the highest rung (query, data layout, then configs), change one thing, rerun, and record before and after.

::: try
**4. Per-write override.** A pipeline sets `spark.sql.files.maxRecordsPerFile` to 1,000,000 for every write, but one table needs 50,000. How do you do it without a global change?
:::
?? A solution to 4

```python
df.write.option("maxRecordsPerFile", "50000").parquet(path)
```

The write option takes precedence over the session value for that operation only.

::: try
**5. Interview story.** Tell the clickstream story in the right shape.
:::
?? Answer to 5
Symptom: a nightly join of 3 TB of clickstream with a 400 MB product table took 3 h 40 min. Evidence: SQL tab showed a sort-merge join with 200 shuffle partitions, stage page showed about 15 GB per task and heavy spill. Root cause: the large side was shuffled for a join that did not need it, and partitions were far too big. Change: project the product table to four columns (about 120 MB), raise the broadcast threshold to 512 MB, and raise shuffle partitions to 4,000 for the remaining aggregation. Result: 38 minutes and about 75% lower cost (an illustrative case).

### What comes next

The next section, [Data skew: detection and fixes](#skew), takes the first row of the classification table, the stage with one huge task, and shows how to find the hot key and fix it with AQE, broadcast, salting and hot-key isolation.
