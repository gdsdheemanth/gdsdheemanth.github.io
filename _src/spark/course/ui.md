This section is for engineers who can write and run Spark jobs and now need to diagnose them from the web UI alone, which is exactly what a senior interview screenshot question tests. It assumes [Execution model and scheduling](#sched) (jobs, stages and tasks), [Shuffle internals](#shuffle) (what Shuffle Write, Spill and Fetch Wait mean), [Memory management](#memory) and [JVM and garbage collection tuning](#gc) (what GC time and spill measure) and [Adaptive Query Execution (AQE)](#aqe) (the final adaptive plan shown in the SQL tab). The next section, [Monitoring, metrics and history](#metrics), covers the same numbers as time series outside the UI.

**What you will be able to do afterwards**

- Find the one slow job, stage and task group in a large application by following the drill-down Jobs, Stages, Tasks, and say which of the five usual problems (skew, spill, GC, tiny tasks, row explosion) the numbers show.
- Decompose a task's duration into scheduler delay, deserialization, fetch wait, compute, GC, spill and result handling, and know which fix each large slice points to.
- Read the SQL tab as an annotated physical plan: rows per operator, scan sizes, exchange data sizes, the final adaptive plan, and which join strategy really ran.
- Use the Executors, Storage, Environment and Structured Streaming tabs for what only they can show, and keep the UI available after the application ends with event logs and the History Server.
- Pull the same numbers from the REST API when a screenshot is not enough.

**The mental model.** The UI is a set of views over one event stream. The driver emits events (job start, stage submitted, task end with its metrics, SQL execution start and end, executor added), and a listener folds them into an in-memory store that the web server renders. The same events, written to an event log, let the History Server rebuild the identical store later. Every page is therefore a different aggregation of the same task metrics: the Jobs tab groups tasks by job, the Stages tab by stage and executor, the Executors tab by executor, and the SQL tab by physical operator. Reading well means picking the aggregation that matches your question, and trusting the *shape* of a distribution (quantiles) more than any single number.

[[fig:ui_map]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Reading the UI top-down

A cluster running a hundred jobs produces thousands of numbers. The only way to stay oriented is a fixed order of questions, and the UI is organised to support it. The first two topics walk that order: first the lifecycle and navigation of the UI (where it lives, how long it remembers, how to see it after the fact), then the Jobs and Stages pages where the task-level evidence is.

### How the UI is served, kept and replayed

::: plain
The Spark UI is the flight recorder and dashboard of one application. While the application flies, the dashboard is live on the driver. When it lands, the dashboard is switched off unless someone saved the recording. The event log is that recording, and the History Server is the playback room.
:::

**Where it lives.** Each driver starts a Jetty web server on `spark.ui.port` (default 4040). If the port is taken, because another application runs on the same host, Spark tries 4041, 4042 and so on, which is why a laptop with three shells shows three UIs on three ports. On YARN the ResourceManager proxies the driver UI through its "ApplicationMaster" link; on Kubernetes you reach it with `kubectl port-forward` to the driver pod or an ingress. `spark.ui.enabled` (default true) turns it off entirely, which some platforms do for short batch jobs.

**What it remembers.** The store is bounded so a long-running application does not run the driver out of memory. Old entries are garbage collected once these counts are exceeded:

| Setting | Default | What it bounds |
|---|---|---|
| `spark.ui.retainedJobs` | 1000 | Jobs kept in the UI and status APIs |
| `spark.ui.retainedStages` | 1000 | Stages kept |
| `spark.ui.retainedTasks` | 100000 | Tasks kept per stage |
| `spark.sql.ui.retainedExecutions` | 1000 | SQL executions kept in the SQL tab |
| `spark.ui.timeline.tasks.maximum` | 1000 | Tasks drawn in the event timeline |

A streaming query that runs for months submits a job per micro-batch, so its early jobs vanish from the live UI. That is normal: the Structured Streaming tab keeps its own bounded history (`spark.sql.streaming.ui.retainedProgressUpdates` 100 and `spark.sql.streaming.ui.retainedQueries` 100). A stage with a million tasks only shows the last 100,000 in the task table, so a quantile table computed on a retained subset can differ from the truth for huge stages.

**Seeing it after the fact.** When the application stops, port 4040 closes. To keep the UI, enable the event log before the application starts, and run the History Server over the same directory:

```properties
spark.eventLog.enabled           true
spark.eventLog.dir               hdfs:///spark-logs
spark.history.fs.logDirectory    hdfs:///spark-logs
```

Start the server with `./sbin/start-history-server.sh`; it serves on port 18080 by default and lists completed and incomplete applications. The event log is JSON, one event per line, compressed by default (`spark.eventLog.compress` is true) and rolled into multiple files by default (`spark.eventLog.rolling.enabled` is true), so a long streaming application does not produce one unbounded file. The log directory must be on storage the History Server can read (HDFS, an S3-compatible bucket such as MinIO, or a shared volume on Kubernetes). Managed platforms (on Google Cloud, Dataproc's Persistent History Server) provide this for you.

> **Pitfall:** Event logging cannot be turned on after the fact. If the application ran without `spark.eventLog.enabled`, there is nothing to replay once the driver exits. Make it a platform default in `spark-defaults.conf`, not a per-job choice.

**The REST API.** Everything the UI shows is also served as JSON under `/api/v1`, on the live driver and on the History Server. The task-metric quantiles of a stage, the same numbers as the Summary Metrics table, come from one call:

```python
base = spark.sparkContext.uiWebUrl + "/api/v1/applications/" + spark.sparkContext.applicationId
q = f"{base}/stages/{stage_id}/0/taskSummary?quantiles=0.25,0.5,0.75,1.0"
summary = json.load(urllib.request.urlopen(q))
print(summary["duration"])     # [12.0, 58.0, 60.0, 60.0]  ms at each requested quantile
```

On Spark 4.3.0 the summary object has one list per metric, for example `duration`, `schedulerDelay`, `executorDeserializeTime`, `jvmGcTime`, `memoryBytesSpilled`, `diskBytesSpilled`, `peakExecutionMemory`, `resultSize`, plus nested `shuffleReadMetrics` (`readBytes`, `readRecords`, `fetchWaitTime`, `remoteBytesRead`, `remoteBytesReadToDisk`) and `shuffleWriteMetrics`. The `0` in the path is the stage attempt. This is the foundation for automated checks, covered in [Monitoring, metrics and history](#metrics).

::: deeper
**The status store.** Inside the driver, `AppStatusListener` receives every `SparkListenerEvent` and writes `JobData`, `StageData`, `TaskData`, `ExecutorSummary` and SQL execution records into an `ElementTrackingStore`, a key-value store that by default lives in memory (`InMemoryStore`) and trims itself by the retained counts above. `SparkUI` and the REST resources read only from this store. The History Server runs the same listener over the replayed event log, so the two views agree by construction. For very large logs, the History Server can keep its store on disk with `spark.history.store.path` (a local directory; the disk backend is RocksDB, and LevelDB is deprecated) instead of the heap, which is how it serves applications with hundreds of thousands of tasks without out-of-memory errors. The Spark 4.2 release notes list History Server scalability work, a modernized UI with dark mode and a searchable, zoomable, side-by-side SQL plan visualization (SPARK-55760), and a Spark Connect tab in the History Server.

**Kill buttons and metrics endpoints.** `spark.ui.killEnabled` (default true) allows killing jobs and stages from the UI. `spark.ui.prometheus.enabled` (default true) exposes executor metrics at `/metrics/executors/prometheus` on the driver, which lets a Prometheus server scrape an application without a sink configuration.

> **Interview:** "Our job finished and the UI is gone. How do you debug it?" A senior answer: if event logging was on, open the History Server and read the same Jobs, Stages and SQL pages; if it was not, I only have executor and driver logs, so the first fix is to enable `spark.eventLog.enabled` for the platform, and the second is to reproduce on a sample with the live UI. I also mention that the History Server shows `.inprogress` logs for crashed applications, which usually contain the failing stage.
:::

::: check
?? Which port serves the live UI, and what happens if it is busy?
`spark.ui.port`, default 4040. If another application holds it, Spark tries 4041, 4042 and so on.

?? An application ran last night without event logs. Can the History Server show it?
No. The event log is the only input to the History Server, and it must be enabled before the application starts.

?? Where can you get the task-metric quantiles without opening a browser?
The REST API: `/api/v1/applications/<id>/stages/<stageId>/<attempt>/taskSummary?quantiles=...`, on the driver or the History Server.
:::

::: resources
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · official, every tab explained
- Docs: [Monitoring and Instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · event logs, History Server, REST API, metrics system
- Docs: [Configuration: Spark UI](https://spark.apache.org/docs/latest/configuration.html#spark-ui) · every `spark.ui.*` setting with defaults
- Blog: [Spark Internals stories: Reading the Spark UI](https://vinodkc.github.io/sparklearning/ui-metrics/reading_the_spark_ui.html) · Vinod KC
- Docs: [Spark 4.2.0 release notes](https://spark.apache.org/releases/spark-release-4-2-0.html) · the web UI modernization and History Server changes
- Repo: [AppStatusListener.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/status/AppStatusListener.scala) · the listener that builds the store
:::

### Jobs and Stages: the page where the evidence is

::: plain
Think of an application as a long delivery round. The Jobs tab is the day's route list: which deliveries took longest and where the van sat idle. The Stages tab is one stop opened up: how long each parcel took, so you can see whether one parcel was enormous or whether every parcel was slow.
:::

[[fig:uiJob]]

**The Jobs tab.** Each action (`count`, `collect`, `write`, a `show`) submits one or more jobs. The table lists duration, stages and tasks as `succeeded/total`, and links failed jobs to the failing stage. The **event timeline** draws two things on one axis: executors being added and removed, and the jobs as bars. It answers questions about the *application* rather than a query:

- Gaps with no job running mean the driver was working: planning a huge query, listing thousands of files, running Python code or `collect`-ing results. Idle time between jobs is never an executor problem.
- Executors appearing late show dynamic allocation ramping up or a slow cluster manager; executors vanishing in the middle show idle timeout, preemption or a crash.
- Many short jobs in a row usually mean a loop of actions (a `count` per iteration, a `toPandas` inside a `for`). The fix is in the code, not in configs.

A **skipped stage** in a job's stage list means its shuffle output already existed from an earlier job, so Spark reused it. That is healthy and a useful hint that a plan re-used an exchange or a cached shuffle.

**The Stages tab.** The all-stages table is sorted by stage id; sort it by Duration and open the slowest. The stage page has five parts, in the order to read them:

1. **DAG visualization.** The operators in this stage (scan, filter, exchange read, hash aggregate). It tells you which part of the query this stage is, and links back to the SQL tab for the plan node.
2. **Summary Metrics for N Completed Tasks.** Min, 25th percentile, median, 75th and max across tasks for duration, scheduler delay, task deserialization time, GC time, result serialization time, getting result time, peak execution memory, spill (memory), spill (disk), input size and records, shuffle read size, records and fetch wait time, and shuffle write size and records. This table is the diagnosis: look at the ratio of Max to 75th percentile in each row, not at the absolute values.
3. **Aggregated Metrics by Executor.** The same totals per executor. One executor far slower than the rest suggests a bad node or a noisy neighbour; uneven input across executors suggests locality problems.
4. **Tasks.** One row per attempt with executor, host, locality level, duration, GC, errors and optional extra columns ("Show Additional Metrics"). Sort by duration or shuffle read to find outliers; read the error column of failed attempts first.
5. **Locality level summary.** How many tasks ran `PROCESS_LOCAL`, `NODE_LOCAL`, `RACK_LOCAL` or `ANY`, relevant for HDFS scans where moving the task to the data is the whole point.

[[fig:ui_tasktime]]

**What each task metric means.** The duration of a task is wall time as the driver sees it, and the other columns slice it up, as the figure shows. Scheduler delay is the time between the driver deciding to run the task and the task starting, covering serialization of the task and network. Task deserialization time is the executor unpacking the closure, broadcast references and the plan. Executor run time contains everything the task did: reading input, fetching shuffle blocks (the **Fetch Wait Time** is the part spent blocked on remote data), computing, JVM garbage collection, and spilling. Result serialization and getting result time are the cost of shipping output back to the driver. **Peak execution memory** is the largest memory used by the internal data structures of shuffles, aggregations and joins in one task. **Spill (Memory)** is the size of the data in memory when it was spilled, in deserialized form, and **Spill (Disk)** is the size it took on disk, serialized and compressed; the first is nearly always larger than the second.

| Pattern in the stage page | Diagnosis | Next step |
|---|---|---|
| Max far above 75th percentile for duration and shuffle read | Skew | [Data skew: detection and fixes](#skew) |
| Spill (Disk) on most tasks | Partitions too large for execution memory | More partitions or more memory per task |
| GC time a large fraction of duration | Memory pressure | [JVM and garbage collection tuning](#gc) |
| Thousands of tasks lasting milliseconds, visible scheduler delay | Too many partitions | Coalesce, AQE partition coalescing |
| Large task deserialization time | Huge closure or large broadcast shipped per task | Broadcast variables, smaller captured state |
| Large result size or getting result time | Too much returned to the driver | Write instead of `collect` |
| Shuffle write much larger than input | Rows multiplied before the shuffle | Fix the join or `explode` |

[[fig:uiStage]]

> **Tip:** Sort the task table by "Shuffle Read Size / Records" descending before anything else. In a skewed stage the first row is the outlier and its executor, host and attempt tell you whether it is a data problem (the same partition is large on retry) or a machine problem (the same host is slow for every stage).

::: deeper
**Quantiles hide shape, and map-side combine hides skew.** A stage with 2,000 tasks and a 40-minute maximum against a 30-second median is skew; but the quantile table cannot tell a single outlier from five hundred slow tasks. Use the task table or the REST `taskList` sorted by duration to count how many tasks are slow. Also remember where skew becomes visible: a `groupBy().count()` aggregates within each map task before the shuffle (partial aggregation), so a hot key is reduced to one row per map task and the reduce side looks balanced. Skew shows up reliably on joins, on `groupBy` with collections (`collect_list`), on windows and on `distinct` after an explode, where all rows of a key must meet.

**Speculation and retries in the table.** With `spark.speculation` on, a slow task gets a second attempt on another executor. The table then shows two attempts for the same index, and the loser is marked killed. Large numbers of speculative copies are a sign that tasks are slow for reasons other than the node, such as skew, in which case speculation only adds load. Failed attempts with `FetchFailed` errors mean a reduce task could not fetch a map output (a lost executor or disk), after which Spark resubmits the earlier stage; the Stages tab then shows the same stage with attempt 1 or 2 and the Jobs tab shows non-zero failed stage counts even though the job eventually succeeded, see [Shuffle internals](#shuffle).

> **Interview:** "A stage has 200 tasks. The median is 20 seconds and the max is 25 minutes. What do you check and in what order?" A senior answer: confirm it is one task or a handful by sorting the task table; check whether the slow task also has the largest Shuffle Read Size and Records (data skew) or the same input size but long GC or a slow host (machine problem); open the SQL tab for the join or aggregation in that stage to find the key; and then pick the fix, which is AQE skew join if the join is a sort-merge join, salting or a broadcast of the smaller side otherwise, and a pre-aggregation if it is a `groupBy` with collections.
:::

::: check
?? Why can a hot key in `df.groupBy("k").count()` look balanced in the stage page?
Partial aggregation inside each map task collapses a hot key to one row per map task, so reduce tasks receive balanced shuffle data. Skew appears on joins and on aggregates that cannot be partially combined.

?? What is the difference between Spill (Memory) and Spill (Disk)?
Memory is the deserialized size of the data when it was spilled, Disk is the serialized and compressed size on disk. Memory is usually larger.

?? The Jobs timeline shows long gaps between jobs. Which side is busy?
The driver: planning, file listing, Python code between actions or collecting results.
:::

::: resources
- Docs: [Web UI: Jobs and Stages tabs](https://spark.apache.org/docs/latest/web-ui.html) · the metric definitions used in this topic
- Blog: [Understanding your Spark application through visualization](https://www.databricks.com/blog/2015/06/22/understanding-your-spark-application-through-visualization.html) · Databricks, the original tour of the timeline and DAG views
- Docs: [REST API](https://spark.apache.org/docs/latest/monitoring.html#rest-api) · stage, task and executor endpoints, including `taskSummary`
- Repo: [TaskMetrics.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/executor/TaskMetrics.scala) · where every per-task metric is defined
- Docs: [Tuning: level of parallelism](https://spark.apache.org/docs/latest/tuning.html#level-of-parallelism) · the guidance behind the tiny-task and big-partition rows
:::

## Query, memory and streaming views

The Stages tab says *that* something is slow. These pages say *what the engine was doing*. The SQL tab ties the time back to one operator of the physical plan, the Executors, Storage and Environment tabs explain the machines and settings underneath it, and the Structured Streaming tab replaces the job view for long-running queries where "slow" means "falling behind".

### The SQL tab: the plan with runtime numbers

::: plain
The physical plan from `explain()` is the architect's drawing. The SQL tab is the same drawing after the building was finished, with the actual measurements written on every wall: how many rows went through, how big the pipes were, how long each room took.
:::

[[fig:uiSql]]

Every DataFrame or SQL action appears as a row in the **SQL / DataFrame** tab with its description, duration and the job ids it submitted. Opening one shows the **physical plan as a graph**. Each node is a physical operator, annotated with metrics updated as tasks finish (and live while the query runs). The useful ones, by operator:

| Operator | Metrics worth reading | What they tell you |
|---|---|---|
| Scan (parquet, orc, table) | number of output rows, size of files read, number of files read, scan time, metadata time | Whether pruning and pushdown worked; too many files read points at small files or missing partition filters |
| Filter | number of output rows | Compare with the rows entering: a filter that removes almost nothing was not selective, or ran too late |
| Exchange (shuffle) | data size, shuffle records written, records read, fetch wait time | The real cost of the shuffle in bytes and rows |
| BroadcastExchange | data size, time to collect, time to build, time to broadcast | Whether a broadcast side was bigger than expected |
| HashAggregate | number of output rows, peak memory, spill size | Whether aggregation spilled; output rows against input show the reduction achieved |
| Sort | sort time, peak memory, spill size | Whether a sort spilled |
| Joins (SortMergeJoin, BroadcastHashJoin) | number of output rows | The row explosion check: output far above both inputs means duplicate keys |
| AQEShuffleRead | number of partitions, partition data size, coalesced and skewed partitions | What AQE did to the shuffle |

Operators fused by whole-stage code generation are drawn inside a `WholeStageCodegen (n)` box that carries one duration for the whole fused pipeline, since individual operators no longer have separate time; see [Tungsten, code generation and columnar execution](#tungsten). Below the graph a **Details** section prints the parsed, analyzed, optimized and physical plans as text.

**What this tab finds that no other tab does.**

- A join producing, say, 50 times more rows than either input: the join key is not unique on both sides. Compare the join node's output rows with the two scan or exchange row counts feeding it.
- A scan reading far more files or bytes than expected: partition filters did not apply (a function on the partition column) or the file layout cannot be pruned, see [Small files and output layout](#smallfiles).
- The join strategy that actually ran. With AQE on, the plan shown is `AdaptiveSparkPlan`; while the query runs it says `isFinalPlan=false` and the graph updates as stages complete; at the end `isFinalPlan=true` shows what really executed. A sort-merge join in the initial plan can appear as a broadcast hash join in the final one, and the shuffle read node reports how many partitions were coalesced or split for skew. See [Adaptive Query Execution (AQE)](#aqe) and [Physical join strategies](#joinphys).
- Where the time went across stages: node durations and the job ids on the page link each operator to the stage that ran it.

> **Tip:** Dark mode, search and zoom came with the Spark 4.2 UI work: the 4.2 release notes describe a "searchable, zoomable, side-by-side SQL plan visualization". Side-by-side comparison is the quickest way to compare a slow run with a good one, or a plan before and after a config change.

::: deeper
**How the numbers get there.** Each physical operator creates `SQLMetric` accumulators (`numOutputRows`, `scanTime`, `spillSize`, `dataSize`) when planned. Tasks update them, executors send the values to the driver in task-end events, and the SQL listener (`SQLAppStatusListener`) aggregates them per execution. That is why SQL metrics are accumulators with the usual caveat: a re-executed or speculative task can add its contribution twice in some cases, so treat very small differences between counts with suspicion, and why they survive in the event log and show identically in the History Server.

**Lazy things the tab can hide.** A cached DataFrame scan shows as `InMemoryTableScan`; the first execution that materialises the cache is where its cost shows up, and later queries show reads from memory. Python UDF evaluation appears as `BatchEvalPython` or `ArrowEvalPython` nodes, which are the places to look when a PySpark job is slower than its SQL plan suggests, see [UDFs, pandas and Arrow in PySpark](#udf). Sub-queries and broadcast exchanges that run before the main plan show up as their own jobs, which is why one SQL execution can list several job ids.

> **Interview:** "A job joins two tables of 10 million rows and takes hours. What do you look at in the UI?" A senior answer: the SQL tab, comparing the join's output rows with its two inputs. If the output is hundreds of millions, the key is duplicated on both sides and the fix is deduplication or an aggregate before the join. If the output is about 10 million, I go to the stage page and check for a skewed shuffle read. I also check the final adaptive plan to see whether AQE broadcast or split anything, and the scan nodes for files read.
:::

::: check
?? What does `isFinalPlan=false` in the SQL tab mean?
The query is still running and AQE has not finished re-planning; the graph updates as stages complete, and `isFinalPlan=true` is the executed plan.

?? A filter node shows output rows nearly equal to its input. What do you conclude?
The predicate was not selective, or it ran after the expensive operator instead of being pushed to the scan.

?? Why is one SQL execution listed with several job ids?
Broadcast exchanges, subqueries and AQE query stages run as separate jobs inside the same execution.
:::

::: resources
- Docs: [Web UI: SQL tab](https://spark.apache.org/docs/latest/web-ui.html#sql-tab) · the metrics shown per operator
- Book: [The Internals of Spark SQL: SQLMetric](https://books.japila.pl/spark-sql-internals/SQLMetric/) · how operator metrics are created and aggregated
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the plan that the tab visualises
- Repo: [SQLAppStatusListener.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/ui/SQLAppStatusListener.scala) · folds metric updates per execution
- Docs: [Spark 4.2.0 release notes](https://spark.apache.org/releases/spark-release-4-2-0.html) · SPARK-55760, searchable side-by-side plan view
:::

### Executors, Storage and Environment

::: plain
If the SQL tab is the plan, these three tabs are the staff room, the pantry and the rulebook. Executors tells you whether the workers are healthy and evenly loaded, Storage tells you what is actually in the pantry (cache), and Environment shows the rulebook the application really followed, which is often not the one you wrote.
:::

[[fig:uiExec]]

**Executors tab.** One row per executor plus the driver, with a totals row. The columns that matter: storage memory used and total, cores, **active, failed, complete and total tasks**, **task time with GC time in brackets**, input, shuffle read and shuffle write, and links to **stdout, stderr** and, for a running executor, **Thread Dump**, **Heap Histogram** and **Flame Graph** (documented on the Web UI page). Read it for five things:

1. **Uneven load.** Total tasks or task time very different across executors means imbalanced partitions, locality waits or a slow node. Compare shuffle read between executors for skew.
2. **One bad node.** Failed tasks concentrated on one executor, or one host, suggest a disk or network fault. With excludeOnFailure enabled, Spark stops scheduling on such nodes; the tab shows them as excluded.
3. **GC share.** Task time with a GC figure above roughly a tenth of it (the colour highlights turn red when GC is a large share) means memory pressure. See [JVM and garbage collection tuning](#gc).
4. **Executors dying.** Executors added and removed repeatedly, with the removal reasons shown in the Jobs timeline, point to container kills for exceeding memory overhead on YARN or Kubernetes (OOMKilled), see [Memory management](#memory).
5. **Where a stuck task is.** A thread dump from a live executor shows what each thread of a running task is blocked on (shuffle fetch, a lock, a slow external call, a UDF). Two or three dumps a few seconds apart tell you whether it is stuck or just slow. The flame graph aggregates repeated samples into one picture of where the CPU time goes.

**Storage tab.** It lists each cached RDD or DataFrame with its storage level, cached partitions, **fraction cached**, size in memory, and size on disk. "Fraction cached 40%" means 60% of the partitions were evicted or never fit, so each later action recomputes them. A level of `MEMORY_AND_DISK` shows the rest as size on disk. The tab is empty until a cached dataset has actually been materialised by an action; calling `cache()` alone does nothing visible. A cache that is large, fully materialised and used once is a waste of storage memory that also competes with execution memory, see [Partitioning, caching and checkpointing](#partition).

**Environment tab.** It prints the runtime information (Java and Scala versions), the **Spark properties** that were set, the resource profiles, Hadoop and system properties, and the classpath entries. It reports the values the application *started with*. Use it when a config "does not work", because the usual causes are visible there: the setting was applied after the session started (static configs cannot change at runtime), a typo in the key, a value overridden by `spark-submit` flags or the platform's defaults, or a different `spark-defaults.conf` on the cluster than on your laptop. Sensitive values matching `spark.redaction.regex` are redacted. Runtime SQL configs set with `spark.conf.set` do not all appear here; check them with `spark.conf.get` or the SQL tab's plan behaviour.

> **Pitfall:** Setting `spark.executor.memory` or `spark.sql.shuffle.partitions` inside the notebook cell after the session exists has no effect for static settings and only affects later queries for SQL ones. The Environment tab is the fastest way to prove which value the executors really got.

::: deeper
**Failure modes visible only here.** (a) An executor with *active tasks* greater than zero for a very long time and zero GC is usually blocked on I/O or a lock: take thread dumps. (b) Executors with *0 task time* in a running stage are idle: either no more tasks (the stage has fewer tasks than cores), locality wait (`spark.locality.wait`, default 3s, makes the scheduler wait for a preferred node) or the driver is behind on scheduling. (c) A steadily rising "storage memory used" with falling cached fraction is a cache churning against execution memory. (d) A single executor reading all the input suggests a non-splittable file (gzip) or a single large file.

> **Interview:** "A config change had no effect. What is your process?" A senior answer: open the Environment tab and search for the key; if absent or different, find which layer overrode it (submit flag, `spark-defaults.conf`, `SparkSession.builder` after context start, platform default). If it is a SQL config, confirm it with `spark.conf.get` in the same session and in the plan (for example `shuffle.partitions` shows in the number of exchange partitions). I also check that it is not a static config, which cannot change after start.
:::

::: check
?? What does a cached DataFrame showing "Fraction cached 35%" mean?
Only 35% of its partitions are held in memory; the rest were evicted or never fit, so later reads recompute them or read them from disk.

?? Which tab tells you whether a setting actually applied?
Environment, for the settings the application started with; runtime SQL configs are checked with `spark.conf.get`.

?? One executor shows most failed tasks. What next?
Check its logs and host for disk or network faults, enable excludeOnFailure so the scheduler avoids it, and see whether the node is also slow in other stages.
:::

::: resources
- Docs: [Web UI: Executors and Storage tabs](https://spark.apache.org/docs/latest/web-ui.html#executors-tab) · column definitions, thread dump and flame graph links
- Docs: [Configuration: Spark properties](https://spark.apache.org/docs/latest/configuration.html#viewing-spark-properties) · how the Environment tab relates to the config layers
- Docs: [Monitoring: executor metrics](https://spark.apache.org/docs/latest/monitoring.html#executor-metrics) · peak JVM and process-tree memory metrics
- Book: [The Internals of Apache Spark: Web UI](https://books.japila.pl/apache-spark-internals/webui/) · how the UI tabs are built from the status store
- Docs: [Tuning: memory management overview](https://spark.apache.org/docs/latest/tuning.html#memory-management-overview) · the storage and execution regions
:::

### The Structured Streaming tab

::: plain
A batch job is a trip with an end. A streaming query is a conveyor belt that never stops, so the question changes from "how long did it take" to "is the belt keeping up with the boxes arriving". The streaming tab is the belt's speedometer and the pile-up gauge.
:::

[[fig:uiStream]]

The **Structured Streaming** tab appears once a query has started. Its first page lists active and completed queries with their id, name, status, start time, duration and the latest input and process rates. Opening a query shows **Streaming Query Statistics** graphs over its recent micro-batches:

- **Input Rate**: the aggregate rate, across all sources, of data arriving.
- **Process Rate**: the aggregate rate at which Spark is processing it.
- **Batch Duration**: the processing time of each micro-batch.
- **Operation Duration**: the time spent in phases such as `addBatch` (the actual job), `getBatch`, `queryPlanning`, `walCommit` and `latestOffset`, in milliseconds.
- **Aggregated Number Of Total State Rows** and the companion graphs for updated rows, state memory used, and rows dropped by the watermark, for stateful queries.

**Reading it.** The rule: **process rate at or above input rate means the query keeps up**. If process rate sits below input rate for long, the lag grows without bound, since every batch takes longer than the data that arrived while it ran. Then the batch duration graph climbs batch after batch (each batch contains more data than the last). The remedy depends on the phase list. A long `addBatch` is ordinary compute: scale, tune shuffle partitions (the default of 200 for state stores is also the number of state partitions fixed at the first run), or fix a skew. A long `walCommit` or `latestOffset` is checkpoint-store or source latency (slow object store, Kafka metadata). Many tiny batches with `queryPlanning` dominating suggest planning overhead on a very frequent trigger.

**State.** For `dropDuplicates`, windowed aggregations and stream-stream joins, total state rows should plateau. A graph that rises forever means the watermark is missing or too long, a key space that never expires, or a unique key in `dropDuplicates` with no watermark column. State memory used rising with state rows flat means large values per key. Both show here before an executor runs out of memory, which is the point of watching the tab.

> **Pitfall:** The tab keeps only the most recent progress updates (`spark.sql.streaming.ui.retainedProgressUpdates`, default 100) and queries (`spark.sql.streaming.ui.retainedQueries`, default 100), and the numbers are those of the last micro-batches. A trend over days needs the metrics system or `StreamingQueryListener`, covered in [Monitoring, metrics and history](#metrics).

**The Connect tab and modern pages.** Applications served by Spark Connect expose their sessions in a Connect tab (user, IP, operations) on the live UI, and the Spark 4.2 release notes list making that tab available in the History Server. Session and operation lists are the place to find which remote client submitted a runaway query; see [Spark Connect](#connect).

::: deeper
**Where the data comes from.** Each micro-batch ends with a `StreamingQueryProgress` object (the same one `query.lastProgress` returns), with `inputRowsPerSecond`, `processedRowsPerSecond`, `durationMs` per phase, `stateOperators` (`numRowsTotal`, `numRowsUpdated`, `memoryUsedBytes`, `numRowsDroppedByWatermark`) and per-source `startOffset`/`endOffset`/`numInputRows`. A listener publishes them to the status store that the tab reads, so the UI graphs and a custom `StreamingQueryListener` see exactly the same data.

**Why process rate can mislead.** The process rate is rows divided by the batch's processing time, so a trigger interval longer than the processing time makes the *input* rate low and the query look healthy because it sleeps between batches. The honest signal is the gap between the trigger interval and batch duration: if batch duration reaches the trigger interval, there is no slack left. For a Kafka source also compare the `endOffset` with the latest broker offsets (the progress object offers `latestOffset` for some sources) to see actual lag, since input rate only says what Spark consumed, not what is waiting.

**Admission control.** Rates are bounded by source options such as `maxOffsetsPerTrigger` for Kafka and `maxFilesPerTrigger` for files. If these are set too low, the process rate will equal them and the query will fall behind a faster producer with perfectly healthy compute: raise the limit or look at the Kafka-side lag.

> **Interview:** "A streaming query's batch duration keeps growing. What do you check?" A senior answer: first whether process rate is below input rate (a capacity problem) or whether the growth tracks state rows (a state problem: missing watermark or unbounded keys). Then the operation-duration breakdown to see which phase grows; then the stage page of the micro-batch's job for skew or spill; finally admission limits like `maxOffsetsPerTrigger`, and the Kafka consumer lag outside Spark.
:::

::: check
?? Process rate is below input rate for an hour. What happens?
The query falls behind: each batch is larger than the last, so batch duration keeps growing and end-to-end latency rises until you add capacity or remove the bottleneck.

?? State rows grow without bound in a deduplicating query. Likely cause?
No watermark on the event-time column used in `dropDuplicates`, so old keys are never evicted.

?? Why is the streaming tab insufficient for a week-long trend?
It keeps only the latest 100 progress updates by default; use `StreamingQueryListener` or the metrics system for long-term series.
:::

::: resources
- Docs: [Web UI: Structured Streaming tab](https://spark.apache.org/docs/latest/web-ui.html#structured-streaming-tab) · input rate, process rate, batch and operation duration, state rows
- Docs: [Structured Streaming: Monitoring Streaming Queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · `lastProgress`, listeners and the progress schema
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · SIGMOD 2018, the design behind micro-batch progress
- Docs: [Spark 4.2.0 release notes](https://spark.apache.org/releases/spark-release-4-2-0.html) · Spark Connect tab in the History Server
- Repo: [StreamingQueryProgress.scala](https://github.com/apache/spark/blob/master/sql/api/src/main/scala/org/apache/spark/sql/streaming/progress.scala) · fields behind the graphs
:::

## From screenshot to diagnosis

The tabs are reference material. An interview, or a 3 a.m. incident, gives you one or two screens and asks for a cause. This last topic turns the metrics into a repeatable procedure and a catalogue of the patterns that account for most real problems.

### Diagnosis patterns: from shape to cause

::: plain
A doctor does not read every number in a blood test; she looks for the few that are out of range and knows which illness each combination suggests. The Spark UI has the same structure: a handful of shapes (one huge task, everything spilling, thousands of slivers) each map to one family of causes and one family of cures.
:::

[[fig:ui_decide]]

**Step zero: find the right stage.** Open the Jobs tab, then the slowest job, then sort its stages by duration. Most applications spend most of their time in one or two stages. Ignore everything else. If the slow part is a gap between jobs, no stage is to blame: the driver is, see the last pattern below.

**Step one: shape of the task durations.** On the stage page, compare Max with the 75th percentile and the median in the Summary Metrics table, then check the task count against the cores available.

[[fig:ui_shapes]]

**The patterns, with the evidence and the fix.**

| Pattern | Evidence in the UI | Usual cause | First fixes |
|---|---|---|---|
| One long task | Duration and Shuffle Read Size/Records of the max task far above the 75th percentile | Hot key, empty or null key bucket, one huge non-splittable file | AQE skew join, salting, broadcast the small side, pre-aggregate, split the file ([Data skew](#skew)) |
| All tasks slow, GC high | GC time is a large share of duration in every quantile | Too little execution memory per task, big objects, wide rows | Fewer cores per executor, more memory, fewer or more compact columns ([GC tuning](#gc)) |
| High spill | Spill (Memory) and Spill (Disk) non-zero on many tasks | Partitions too big for the per-task execution memory | More shuffle partitions, more memory per task, filter earlier |
| Tiny tasks | Thousands of tasks of milliseconds, scheduler delay comparable to duration | Too many partitions, many small input files | Coalesce, fewer shuffle partitions, AQE coalescing, compact files ([Small files](#smallfiles)) |
| Huge shuffle write | Shuffle Write many times Input; large Exchange data size in the SQL tab | Missing filter before the join, bad join order, exploding join or `explode` | Filter and project earlier, aggregate before joining, fix join keys |
| Row explosion after a join | Join node's output rows far above both inputs in the SQL tab | Duplicate keys on both sides, accidental cross join | Deduplicate, aggregate to key grain first, add the missing join condition |
| Idle executors | Executors with zero active tasks while a job is running; few tasks in the stage | Too few partitions, a driver-bound step, a single large non-splittable file, locality wait | More partitions, parallelise the read, check `spark.locality.wait` |
| Long gaps between jobs | Empty stretches in the Jobs event timeline | Planning a huge query, listing files, Python or `collect` on the driver | Cache the plan with a checkpoint, reduce partitions listed, move work out of the driver |
| Slow fetch | Fetch Wait Time dominates the shuffle read stage | Overloaded shuffle host, network, too many small blocks | Fewer map or reduce partitions, check hosts ([Shuffle internals](#shuffle)) |

**Combining evidence.** A single symptom is ambiguous, so confirm with a second tab before acting. Spill plus a huge shuffle write is rarely a memory problem; it is the volume that needs shrinking. GC plus idle executors on the same host points to a single overloaded node. Tiny tasks plus a slow scan are a small-file problem upstream, which no shuffle setting will cure. A long task plus a normal shuffle read, with the same input size as its peers, is a machine or I/O problem and not skew: look at its executor on the Executors tab and the other stages it ran.

> **Tip:** Change one thing and compare the same quantile row afterwards. Median unchanged but max reduced is a skew fix; median and max both halved is a throughput change; spill gone with duration unchanged means the spill was not the bottleneck.

::: deeper
**Reading one case end to end.** A nightly job joins `events` (2 billion rows) to `users` (50 million) and takes five hours. The Jobs tab shows one job. The slowest stage has 400 tasks, median 90 seconds, max 3 hours. The max task's Shuffle Read Size is 30 GB against a median of 500 MB. In the SQL tab the sort-merge join's output is the size of `events`, so the key is not duplicating rows. The skewed key is a placeholder user id that stands for anonymous traffic. AQE skew handling would split it, but the final plan shows no skewed partitions because `spark.sql.adaptive.skewJoin.enabled` was overridden to false by a platform default, which the Environment tab proves. Turning it back on, or isolating the placeholder key, ends the straggler. Every step used one tab and one number.

**Failure modes that look like performance problems.** A stage that appears slow because of repeated stage attempts (the same stage listed with attempts 0, 1 and 2) is a fetch-failure loop, a stability problem in the cluster rather than in the query. Tasks that are slow only on the first stage after executors join are warming JIT, loading broadcast data or pulling dependencies; they look like skew and are not. A stage "stuck" at N-1 of N tasks is one straggler (take a thread dump) or one speculative copy waiting, not a global slowdown.

**Where the UI stops.** It does not show per-line Python cost, per-key sizes, or why a plan was chosen. For keys, aggregate the data (`groupBy(key).count()` ordered descending) and compare with the task that held the most records. For the plan, use `explain("formatted")` and, for statistics, the cost-based optimizer inputs in [Catalyst](#catalyst). For continuous tracking across runs, export the REST or listener data, see [Monitoring, metrics and history](#metrics).

> **Interview:** "I show you a stage with 200 tasks, 199 of them done in 30 seconds and one still running after 40 minutes. Walk me through it." A senior answer: state the hypotheses in order of likelihood (key skew, a huge input file, a bad host), name the evidence for each (shuffle read records of the straggler, its input size and split count, its executor's other tasks), state what I would do for each (AQE skew join or salting; repartition or split the file; exclude the node), and finish by saying how I would verify the fix: same stage, max close to 75th percentile.
:::

::: check
?? Shuffle write is 40x the stage's input. Which tabs do you check, and for what?
SQL tab for an exploding join or an `explode` that multiplies rows and for filters that did not prune; the stage page for confirmation in shuffle records.

?? How do you tell tiny tasks from a slow cluster?
Tiny tasks show thousands of tasks lasting milliseconds with scheduler delay comparable to task duration; the cluster is fine, the stage simply has too many partitions.

?? Executors are idle while a job runs. Name three causes.
Too few tasks for the cores, a driver-bound step such as planning or collecting, and locality waits; also a single non-splittable input file.
:::

::: resources
- Blog: [Understanding your Spark application through visualization](https://www.databricks.com/blog/2015/06/22/understanding-your-spark-application-through-visualization.html) · Databricks
- Blog: [Spark Internals stories: Reading the Spark UI](https://vinodkc.github.io/sparklearning/ui-metrics/reading_the_spark_ui.html) · Vinod KC, worked readings of UI screens
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · parallelism, serialization and memory, the fixes behind the table
- Docs: [SQL performance tuning: adaptive query execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · skew join and coalescing settings
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · official, every tab explained
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Live UI address | Driver, `spark.ui.port` 4040, then 4041 and up if busy |
| Keep the UI after exit | `spark.eventLog.enabled=true`, `spark.eventLog.dir`, History Server on 18080 over `spark.history.fs.logDirectory` |
| Retention limits | `spark.ui.retainedJobs` 1000, `retainedStages` 1000, `retainedTasks` 100000, `spark.sql.ui.retainedExecutions` 1000 |
| Same data as JSON | `/api/v1/applications/<id>/stages/<id>/<attempt>/taskSummary?quantiles=...` |
| Which tab first | Jobs, then Stages sorted by duration, then the task table |
| Skew signature | Max duration and Shuffle Read Records far above the 75th percentile |
| Spill (Memory) vs (Disk) | Deserialized size in memory vs serialized size on disk |
| GC signature | GC time a large share of task duration across quantiles |
| Tiny task signature | Thousands of millisecond tasks, scheduler delay visible |
| Row explosion | SQL tab join output rows far above both inputs |
| Final plan with AQE | `AdaptiveSparkPlan isFinalPlan=true` in the SQL tab |
| Cache health | Storage tab, fraction cached and size on disk |
| What config applied | Environment tab (start-up values); `spark.conf.get` for SQL configs |
| Stuck task | Executors tab, Thread Dump, Flame Graph on a live executor |
| Streaming health | Process rate at or above input rate; state rows plateau |
| Streaming history | Last 100 progress updates and queries by default |
| Map-side combine caveat | A partially aggregated `groupBy().count()` hides skew until the join or collection |
| Gaps between jobs | Driver work: planning, listing, Python, `collect` |
| Spark 4.2 UI | Dark mode, searchable zoomable side-by-side SQL plans, Connect tab in the History Server |

### Practice

::: try
**1. Name the problem.** A stage has 4,000 tasks, a median duration of 40 ms, a 75th percentile of 60 ms, and scheduler delay of about 30 ms. Shuffle Read per task is 200 KB. What is wrong and what do you change?
:::

?? Answer to 1
Too many partitions: tasks are shorter than the overhead of scheduling them. With about 800 MB shuffled in total, around 8 partitions of 100 MB or AQE coalescing is enough. Lower `spark.sql.shuffle.partitions` or rely on `spark.sql.adaptive.coalescePartitions.enabled`, which is on by default in 4.3.0.

::: try
**2. Prove the config.** You set `spark.sql.shuffle.partitions=2000` in a notebook and the job still shows 200 tasks in the reduce stage. List the checks in order.
:::

?? Answer to 2
Confirm the value with `spark.conf.get` in the same session; open the Environment tab for the start-up value and any platform override; check whether AQE coalescing reduced the tasks (the SQL tab shows the shuffle read node with coalesced partitions); and check that the stage is not an RDD stage using `spark.default.parallelism` instead.

::: try
**3. Read the application.** The Jobs timeline shows 20 minutes of executors idle between two jobs, then a 2-minute job. What do you look at?
:::

?? Answer to 3
Driver work between actions: planning time of a large query (SQL tab shows the execution start), file listing of a table with many partitions, Python code or `toPandas` between actions. Take a driver thread dump or read the driver log timestamps; fix by reducing partitions listed, caching or materialising intermediate results, and moving computation off the driver.

::: try
**4. Production task.** A streaming query's batch duration grows from 20 s to 90 s over a day on a 60 s trigger, and state rows climb linearly. Write the diagnosis and fix.
:::

?? A solution to 4
State rows rising linearly means keys are never evicted: check for a missing or overly long watermark on the aggregation or `dropDuplicates` column. As state grows, state-store reads and the shuffle for each batch grow, which lengthens the batch. Fix: add or shorten the watermark, include the event-time column in the dedup key, verify with the streaming tab that total state rows plateau and process rate exceeds input rate, and size state-store partitions for the real key space before the next fresh start.

### What comes next

The UI shows one application at a time, and only while it exists. The next section, [Monitoring, metrics and history](#metrics), turns the same numbers into durable monitoring: the metrics system and sinks, the REST API and listeners, Prometheus scraping, History Server operations and alerting on the signals this section taught you to read by eye.
