This section is for engineers who can write a DataFrame query and now want to know what physically happens when it runs. It builds on [Distributed data processing fundamentals](#dist), where partitions, shuffles and the cost of moving data were introduced, and it names the processes, queues and messages behind them. It is also the section that equips you for the most common whiteboard question in a Spark interview: "draw what happens when I run `spark-submit`."

**What you will be able to do afterwards**

- Draw the driver, executors and cluster manager, say exactly what each one does and does not do, and explain how this differs on YARN, Kubernetes and Standalone.
- Choose between client and cluster deploy mode, read a `spark-submit` command line and say where every flag takes effect.
- Explain the application, job, stage and task hierarchy, count slots and waves, and predict how many stages and tasks a query will produce.
- Follow one action from the Python call through the DAGScheduler and TaskScheduler to a running task, and describe how driver and executors talk to each other and clean up at the end.
- Place every part of the Spark ecosystem (SQL, Structured Streaming, MLlib, Pandas API, Spark Connect, Declarative Pipelines) on one map.

**The big picture**

A Spark application is a small distributed system with a very simple shape. One process, the **driver**, holds your program and all the decisions. Many processes, the **executors**, hold the data and do the work. A third party, the **cluster manager**, only lends out the machines. Everything else in this section is detail about those three roles: how they start, how they talk, how a query turns into work for them, and how they shut down.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Components

Spark is built from a handful of long-lived processes. This group names them, shows how a job reaches them (through a cluster manager and one of two deploy modes), and explains the configuration objects you use to control them. Knowing who is a separate process, and who merely lives inside another one, is what lets you reason about failures and memory later.

### Driver, executors and cluster managers

::: plain
Think of a building project. The **driver** is the site foreman: it has the blueprint, breaks it into jobs, hands jobs to workers and tracks progress. The **executors** are the workers: each has a few pairs of hands (cores) and a workbench (memory and disk). The **cluster manager** is the agency that supplies the workers and the site; once they arrive, it does not tell them what to build.
:::

Every Spark application has exactly one driver and a set of executors, which together are the **application**. Both are ordinary JVM processes (the driver also hosts a Python process when you use PySpark).

The **driver** runs your `main` program and owns the `SparkSession`. Inside it live the Catalyst optimizer, the `DAGScheduler`, the `TaskScheduler`, the web UI and the bookkeeping services that know where every cached block and shuffle file lives. It turns a DataFrame query into stages and tasks, sends tasks to executors and gathers results and metrics. Whatever you `collect()` lands in its memory. If the driver dies, the application is over, because no one else holds the plan.

**Executors** are JVMs started on worker machines, normally for the life of the application. Each executor runs tasks on a thread pool with one running task per core, stores cached partitions in memory or on disk, writes shuffle files to local disk, serves those files to other executors, and sends heartbeats and results to the driver. Executors do not know your whole query; they only know the task they were last given.

The **cluster manager** supplies machines. When the driver asks for executors it starts containers (or pods, or worker processes) that launch an executor JVM; those executors then connect back to the driver. After that, tasks flow driver to executor directly and the cluster manager is out of the loop for scheduling.

| Cluster manager | What it starts | Typical home | Notes |
|---|---|---|---|
| Standalone | `Master` and `Worker` daemons, then executors | small dedicated clusters, tests | simplest; no multi-tenant queues |
| YARN | an ApplicationMaster container, then executor containers | Hadoop and on-prem data platforms | queues, capacity and fair schedulers, Kerberos |
| Kubernetes | a driver pod, then executor pods | container platforms | master URL `k8s://https://host:port`; needs a container image |
| Local | threads in one JVM (`local[4]`) | tests and laptops | driver and executor are the same process |

Apache Mesos support was deprecated in Spark 3.2 and removed in Spark 4.0, so ignore older blog posts that list it as a fourth option. On Google Cloud the managed equivalent is Dataproc (YARN underneath) or Dataproc Serverless.

[[fig:clusterOverview]]

[[fig:arch_runtime]]

The second figure opens up the two JVMs. On the driver side your code goes through Catalyst, the DAGScheduler and the TaskScheduler, and a **SchedulerBackend** (for example `CoarseGrainedSchedulerBackend`) is the piece that actually talks to executors. Beside that chain sit the services that make Spark work as a system: the `BlockManagerMaster` (which executor holds which cached block), the `MapOutputTracker` (where each shuffle output is), the UI and event log, and the dynamic allocation manager. On the executor side a thread pool runs tasks, the `BlockManager` stores blocks and shuffle files, and a heartbeat thread keeps the driver informed.

> **Interview:** The classic trap is "the cluster manager schedules tasks". It does not. It allocates executors; the driver's DAGScheduler and TaskScheduler decide what each executor runs. If you say this correctly in the first minute, the rest of the whiteboard goes well.

> **Pitfall:** In PySpark the driver is not only a JVM. Your Python code runs in a Python process that sends commands to the driver JVM through a bridge (Py4J, or gRPC under Spark Connect). Python UDFs run in separate Python worker processes on the executors, so memory for them is outside the executor heap; remember that when you size `spark.executor.memoryOverhead`.

::: deeper
**Executor resources in practice.** On YARN and Kubernetes you request `--num-executors`, `--executor-cores` and `--executor-memory`. The container is larger than the heap you asked for: Spark adds `spark.executor.memoryOverhead` (default 10% of executor memory, at least 384 MiB) for off-heap buffers, Netty, Python workers and native libraries. When YARN or Kubernetes kills an executor for exceeding its container, the log message says so (`Container killed by YARN for exceeding memory limits` or `OOMKilled`), and the fix is usually more overhead, not more heap. The memory model is covered in detail in the section on memory and tuning.

**How the executors get started.** On YARN the driver (or ApplicationMaster) uses `YarnAllocator` to request containers, and each container runs `CoarseGrainedExecutorBackend`. On Kubernetes `KubernetesClusterSchedulerBackend` and `ExecutorPodsAllocator` create executor pods from a template and count them as they become ready. In Standalone the Master tells Workers to launch `ExecutorRunner` processes. In all cases the executor opens an RPC connection back to the driver and sends `RegisterExecutor`; only then does the driver count it as a slot provider.

**Executor size.** A fat executor (40 cores, 200 GB) means long garbage collection pauses; many tiny ones duplicate overhead and broadcast copies. About 4 to 5 cores per executor is the usual compromise; verify with the GC time column in the UI.

**Failure behaviour.** A lost executor is not fatal: the driver reschedules its tasks on others and recomputes any lost shuffle output from lineage. A lost driver is fatal. In cluster mode on YARN the ApplicationMaster can be restarted up to `spark.yarn.maxAppAttempts` times (the YARN setting `yarn.resourcemanager.am.max-attempts` is the ceiling), and in Standalone cluster mode `--supervise` restarts the driver; either way the restarted driver starts the job over, unless you built checkpointing into it (Structured Streaming does).

> **Interview:** "What happens if an executor dies mid-job?" Model answer: the driver sees the lost connection or missed heartbeats, marks the executor lost and reschedules its running tasks elsewhere. Shuffle files that lived on that executor's disk are gone unless an external shuffle service or a shuffle-aware store keeps them, so the stages that produced them are re-run from lineage. A task can fail `spark.task.maxFailures` (4) times before the stage, and with it the job, fails. The driver itself has no such safety net.
:::

::: check
?? What does the cluster manager do, and what does it not do?
It allocates resources and starts executor containers, pods or worker processes. It does not schedule Spark tasks; the driver's schedulers assign tasks to executors.

?? Which process holds the result of `df.collect()`, and what limits it?
The driver. The result must fit in driver memory and under `spark.driver.maxResultSize` (default 1g); otherwise the job fails or the driver runs out of memory.

?? Why does Spark 4.0 documentation list only Standalone, YARN and Kubernetes?
Mesos support was deprecated in 3.2 and removed in 4.0.
:::

::: resources
- Docs: [Cluster Mode Overview](https://spark.apache.org/docs/latest/cluster-overview.html) · official; the shortest authoritative description of the components
- Book: [SparkInternals ch. 1: Overview](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/1-Overview.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Blog: [Spark Internals stories: The driver, the executors and how a job runs](https://vinodkc.github.io/sparklearning/execution/driver_executors_and_the_execution_model.html) · Vinod KC
- Article: [Spark internals deep dive](https://datavidhya.com/learn/de-system-design/technology-deep-dives/spark-internals/) · DataVidhya, interview-oriented
- Docs: [Running Spark on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · ApplicationMaster, containers, memory overhead
- Docs: [Running Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · driver and executor pods, images, pod templates
:::

### Deploy modes and spark-submit

::: plain
Where does the foreman sit? In **client mode** the foreman works from your own office and phones the site all day: you see everything, but if your office loses power, the project stops. In **cluster mode** the foreman moves onto the building site and you just hand over the instructions and go home.
:::

`spark-submit` is the one launcher for all cluster managers. It packages your application, picks a cluster manager from `--master`, and decides where the driver runs from `--deploy-mode`.

[[fig:arch_modes]]

In **client mode** (the default) the driver is a child process of `spark-submit` on the machine you launched from: your laptop, an edge node or a notebook server. You see stdout and logs directly and can attach a debugger, which is why shells and notebooks always use it. The costs are that the job dies when that machine disconnects, that every `collect()` result and every broadcast variable leaves the driver across the network between your machine and the cluster, and that the executors must be able to connect back to the driver's host and ports. That last point is the usual client-mode failure on Kubernetes and behind firewalls: you must expose the driver (`spark.driver.host`, `spark.driver.port`, `spark.blockManager.port`) or run it inside the cluster network.

In **cluster mode** the cluster manager starts the driver inside the cluster, next to the executors. `spark-submit` can exit as soon as the application is accepted (on YARN it keeps polling the status unless `spark.yarn.submit.waitAppCompletion=false`). Logs live in the cluster's log system, so you read them through the UI, `yarn logs -applicationId` or `kubectl logs`. This is the mode for production batch jobs and for streaming queries that must outlive a laptop. Standalone cluster mode exists but PySpark applications cannot use it; Python on Standalone runs in client mode.

[[fig:arch_submit]]

The flags map onto the figure like this:

| Flag | Takes effect | What it does |
|---|---|---|
| `--master` | at submit | `yarn`, `k8s://https://host:443`, `spark://host:7077` or `local[N]` |
| `--deploy-mode` | at submit | `client` or `cluster` |
| `--conf k=v` | at submit | any Spark property; repeat the flag |
| `--driver-memory`, `--executor-memory`, `--executor-cores`, `--num-executors` | at submit | resource sizes (driver memory must be set before the JVM starts) |
| `--py-files` | shipped to driver and executors | `.py`, `.zip`, `.egg` modules added to the Python path |
| `--files` | shipped to the working directory | small side files such as configs |
| `--archives` | extracted on executors | a packed Python environment (`venv-pack` or `conda-pack` tarball, written `env.tar.gz#environment`) |
| `--packages`, `--repositories` | resolved at submit time | Maven coordinates, for example the Kafka connector; they and their dependencies are downloaded by the driver side |
| `--jars` | shipped | local jars for the driver and executor classpaths |
| `--properties-file` | at submit | alternative to `conf/spark-defaults.conf` |

A complete command for a production PySpark job, with what happens as you read it:

```bash
spark-submit --master yarn --deploy-mode cluster \
  --num-executors 20 --executor-cores 5 --executor-memory 16g \
  --conf spark.sql.shuffle.partitions=400 \
  --archives pyenv.tar.gz#env --conf spark.pyspark.python=./env/bin/python \
  --py-files deps.zip  job.py --date 2026-11-13
```

> **Pitfall:** Everything after the script name belongs to the script, not to Spark. `job.py --conf x=y` passes `--conf` to your own argument parser. Put all Spark flags before the script.

> **Tip:** Shipping dependencies by `--py-files` works for pure Python. Packages with compiled code (numpy, pandas, pyarrow) must match the executors' operating system and Python version; ship a packed environment with `--archives`, or use container images on Kubernetes.

::: deeper
**What `SparkSubmit` really does.** The shell script `spark-submit` calls `spark-class`, which launches `org.apache.spark.deploy.SparkSubmit`, which parses the arguments, merges `spark-defaults.conf`, and then picks a "child main class" by the pair (cluster manager, deploy mode). Client mode simply runs your main class (for PySpark `PythonRunner`) in the same JVM. YARN cluster mode runs `YarnClusterApplication`, which uploads your jars, `--py-files` and a zip of Spark's own jars to a staging directory on HDFS (`spark.yarn.archive` or `spark.yarn.jars` avoid re-uploading Spark itself every time), submits an application to the ResourceManager and asks it to launch `ApplicationMaster`, which then runs your main in a thread. Kubernetes cluster mode runs `KubernetesClientApplication`, which builds the driver pod specification and creates the pod through the API server. In both, `spark-submit` itself is only an API client.

**Application attempts.** On YARN each launch of the ApplicationMaster is an attempt. If the driver is killed (node failure, preemption) YARN starts a new attempt up to `spark.yarn.maxAppAttempts`. For batch jobs that write output, make writes idempotent, because the second attempt replays everything. On Kubernetes the equivalent is a restart policy of the orchestrator that submitted the job (Airflow, an operator) since a driver pod that exits is not restarted by Spark.

**Where each setting must be given.** Some properties are read before your code runs and are ignored if set in code in client mode: `spark.driver.memory` (the JVM is already started), `spark.driver.extraJavaOptions`, `spark.master` and `spark.submit.deployMode` themselves. Pass them with the command-line flag or in `spark-defaults.conf`. Properties that only affect planning, such as `spark.sql.shuffle.partitions`, can be changed any time in the session.

**Spark Connect changes the picture.** With Spark Connect the application code runs in a thin client and the driver is a long-running **Spark Connect server** (`sc://host:15002` by default). `--deploy-mode` is then a question about where you start the server, not your code. The client needs no JVM and no cluster access, which is why notebooks and services increasingly use it; the trade-off is that features needing a local `SparkContext` (RDD API, some `sc` calls) are not available on the client.

> **Interview:** "Why do production jobs use cluster mode?" Model answer: the driver is the single point of failure and does heavy work (plan building, result collection, broadcast), so it should sit inside the cluster network, near the executors, on a container the cluster manager can supervise and restart. Client mode ties the job to the lifetime and bandwidth of the submitting machine. I use client mode for notebooks and debugging, and I still submit those jobs from an edge node inside the network rather than from a laptop over a VPN.
:::

::: check
?? When would you use client mode and when cluster mode?
Client mode for interactive work and notebooks, where you want output locally; cluster mode for production jobs so the driver runs inside the cluster and does not depend on the submitting machine.

?? You submitted with `--conf spark.driver.memory=8g` inside the script via `.config()` in client mode and the driver still has 1 GB. Why?
The driver JVM already started before your code ran, so its memory could not be changed. Use `--driver-memory` (or `spark-defaults.conf`) at submit time.

?? What is the difference between `--py-files` and `--archives`?
`--py-files` adds Python modules (`.py`, `.zip`, `.egg`) to the path; it suits pure-Python code. `--archives` ships and unpacks a whole packed environment on executors, including compiled packages.
:::

::: resources
- Docs: [Submitting Applications](https://spark.apache.org/docs/latest/submitting-applications.html) · official; all flags and master URLs
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · every property with its default
- Repo: [SparkSubmit.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/deploy/SparkSubmit.scala) · launcher logic per cluster manager and deploy mode
- Docs: [Python package management](https://spark.apache.org/docs/latest/api/python/tutorial/python_packaging.html) · venv-pack, conda-pack, `--py-files`
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · client-server model and its limits
:::

### SparkSession, SparkContext and configuration

::: plain
`SparkContext` is the telephone line to the cluster: low level and only one per application. `SparkSession` is the front desk built on top of it: one entry point for DataFrames, SQL and settings. Settings come from three notice boards, and the one nearest to your code wins.
:::

`SparkContext` (since Spark 1.0) is the connection to the cluster. It starts the schedulers, registers the application with the cluster manager and is the entry point for RDDs, accumulators and broadcast variables. There is at most one active per JVM. `SparkSession` (since 2.0) wraps it and adds the `DataFrame` and SQL APIs, the catalog, the user-defined function registry and a session-level copy of the SQL configuration. You get the context from the session (`spark.sparkContext`).

Two consequences are worth knowing. First, one application can hold **several sessions**: `spark.newSession()` gives a session with its own temporary views, UDFs and SQL configuration that shares the same `SparkContext`, cached data and executors. Multi-user servers such as the Spark Thrift Server use this to isolate users cheaply. Second, under Spark Connect there is no `SparkContext` on the client at all; the session talks to a server that owns it.

Configuration has three layers, with an important detail on the top one:

1. `SparkConf` values (set in code with `builder.config(...)` or `SparkConf().set(...)`) have the highest precedence.
2. Flags given to `spark-submit` (`--conf`, `--executor-memory` and so on) come next.
3. `conf/spark-defaults.conf` supplies defaults for anything not set above.

A fourth source is the built-in default in the code, listed in the configuration docs. SQL settings are also **runtime-changeable per session** (`spark.conf.set("spark.sql.shuffle.partitions", ...)`), while core settings (executors, memory, cores) are fixed once the context exists.

The behaviour of `getOrCreate()` surprises many people, so check it once. This was run on PySpark 4.3.0 in local mode:

```python
spark = (SparkSession.builder.master("local[4]")
         .config("spark.sql.shuffle.partitions", "8").getOrCreate())
s2 = SparkSession.builder.config("spark.executor.memory", "8g") \
         .config("spark.sql.shuffle.partitions", "50").getOrCreate()
print(s2 is spark)                                  # True: same session returned
print(spark.conf.get("spark.sql.shuffle.partitions"))   # 50: SQL setting applied
print(spark.sparkContext.getConf().get("spark.executor.memory", "not set"))   # not set
spark.conf.set("spark.executor.memory", "8g")  # AnalysisException: CANNOT_MODIFY_CONFIG
```

So `getOrCreate()` returns the running session, applies SQL-level settings to it, and silently drops core settings. Spark also refuses to change a core setting at runtime through `spark.conf.set` and raises `CANNOT_MODIFY_CONFIG`. The **Environment** tab of the Spark UI (and `spark.sparkContext.getConf().getAll()`) shows what actually applied.

> **Pitfall:** In a notebook that already created a session, editing `.config("spark.executor.memory", ...)` in a later cell does nothing. Restart the kernel (or stop the session and recreate it), and set resource settings before the first session is created.

> **Tip:** Keep environment-specific settings in `spark-defaults.conf` or deployment tooling and put only job-specific ones in code. That keeps jobs portable and makes the precedence rules rarely matter.

::: deeper
**What is inside a session.** `SparkSession` holds a `SessionState` (the SQL conf, the catalog, the analyzer, optimizer and planner objects built for that session) and a `SharedState` (the `SparkContext`, the external catalog connection, the cache manager). `newSession()` creates a fresh `SessionState` over the same `SharedState`. A `cache()` is visible to every session, because the cache manager is shared, while a temp view is visible only to its own session (use `createGlobalTempView` for cross-session views in the `global_temp` database).

**Default values you should know by heart.** These are verified for 4.x: `spark.sql.shuffle.partitions` is 200 (with adaptive query execution on, which is the default, it is a starting point that AQE coalesces); `spark.sql.adaptive.enabled` is true; `spark.driver.maxResultSize` is 1g; `spark.executor.memory` and `spark.driver.memory` are 1g; `spark.task.cpus` is 1; `spark.executor.heartbeatInterval` is 10s; `spark.network.timeout` is 120s; `spark.dynamicAllocation.enabled` is false; `spark.default.parallelism` has no fixed default (for RDD shuffles it is the largest partition count among the parent RDDs; for `parallelize` it is the local core count in local mode and otherwise the total executor cores or 2, whichever is larger). In a plain local session `spark.conf.get` raises for the unset ones, and `SET -v` in Spark SQL lists the SQL ones with their documented defaults.

> **Interview:** "Where would you configure shuffle partitions and executor memory, and why different places?" Model answer: executor memory and cores are resource settings that the cluster manager needs before it can start containers, so they belong in `spark-submit` or defaults files. Shuffle partitions is a planning setting that is read when each query is planned, so I can set it in the session, even per query, and with AQE the exact value matters less because Spark merges small shuffle partitions at runtime.
:::

::: check
?? A setting you passed with `.config()` seems to be ignored. Why might that be?
`getOrCreate()` may have returned an already-running session, and core settings (executor resources, memory) cannot change after the application starts. Check the Environment tab.

?? What is the precedence between code, `spark-submit` flags and `spark-defaults.conf`?
Code (`SparkConf`/builder) wins over `spark-submit` flags, which win over `spark-defaults.conf`, which wins over built-in defaults.

?? Do two `SparkSession` objects in one application share cached data?
Yes if they come from `newSession()`: they share the `SparkContext` and cache but have separate temp views, UDFs and SQL configuration.
:::

::: resources
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · precedence, dynamic loading and all defaults
- Docs: [Spark SQL configuration properties](https://spark.apache.org/docs/latest/configuration.html#spark-sql) · SQL-level settings
- Book: [The Internals of Spark SQL: SparkSession](https://books.japila.pl/spark-sql-internals/SparkSession/) · Jacek Laskowski; SessionState and SharedState
- Docs: [PySpark SparkSession API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.SparkSession.html) · builder, newSession, conf
:::

## Lifecycle of a job

The first group named the processes. This group follows the work. A query is only a recipe until an action turns it into jobs, stages and tasks, and those tasks flow to executors as messages. Understanding this chain, and the units it produces, is what lets you read the Spark UI and predict what a query will cost before you run it.

### From action to tasks: jobs, stages, slots and waves

::: plain
Writing a DataFrame query is like writing a recipe: nothing cooks until someone says "serve". That call (an action) starts a **job**. The kitchen divides the recipe into **stages**, separated by moments when everything must be gathered and redistributed (a shuffle). Each stage is cut into many small **tasks**, one per slice of data, and the cooks (cores) pick up tasks as they become free.
:::

**Lazy evaluation.** Transformations (`select`, `filter`, `join`, `groupBy`) do not touch data. They only return a new DataFrame holding a bigger logical plan. This is deliberate: when you finally ask for a result, Catalyst sees the whole query and can push filters down, prune columns, reorder joins and pick physical strategies. An **action** (`count`, `collect`, `show`, `take`, `write`, `foreach`) is what makes Spark run the plan. A few operations look lazy but are not: `df.schema` of a file source may trigger a listing or schema read, `read` with schema inference scans files, and `cache()` itself is lazy while `count()` after it is the action that fills the cache.

**The hierarchy.** The four levels are:

| Level | Created by | Cut at | Parallel? |
|---|---|---|---|
| Application | one `SparkContext` (one `spark-submit`) | | runs on a fixed or dynamic set of executors |
| Job | each action | | several jobs can run concurrently from different threads |
| Stage | the DAGScheduler | each shuffle (wide) dependency | a stage runs only after its parent stages |
| Task | the TaskScheduler | one per partition of the stage | all tasks of a stage run in parallel on free slots |

**What an action does, step by step.**

1. The action asks the Catalyst-compiled physical plan to produce an RDD and calls `SparkContext.runJob` (through `SparkPlan.execute...` internally).
2. The `DAGScheduler` receives the job. Working backwards from the final RDD it looks at every dependency. A **narrow** dependency (map, filter) stays in the same stage and is **pipelined**: one task runs the whole chain per partition, without writing intermediates. A **shuffle** dependency ends a stage: a `ShuffleMapStage` writes shuffle files, and a `ResultStage` finishes the job.
3. Stages are submitted when their parents are done. Each submitted stage becomes a **TaskSet** with one task per partition (a `ShuffleMapTask` or `ResultTask`).
4. The `TaskScheduler` (`TaskSchedulerImpl`) holds the TaskSets, takes resource offers from executors (free cores), and matches tasks to cores, preferring executors that already hold the input (data locality).
5. Each task is serialized with its closure, shipped by the SchedulerBackend, deserialized by the executor and run on its thread pool. It reads its partition (from a file, a cache or shuffle blocks), runs the whole narrow chain, and writes either shuffle files or final output.
6. Status updates and metrics return to the driver, which marks tasks finished, submits the next stage and finally completes the job.

**Slots and waves.** A task occupies `spark.task.cpus` cores (default 1), so a **slot** is one core. Total slots are executors × cores per executor ÷ `spark.task.cpus`. If a stage has more tasks than slots, the tasks run in **waves**: with 20 executors × 5 cores = 100 slots, a stage with 1,000 tasks runs in about 10 waves.

[[fig:arch_hierarchy]]

Two practical consequences follow, and you should be able to state them in an interview:

- If a stage has fewer tasks than slots (40 tasks on 100 slots), 60 cores sit idle for the entire stage. More, smaller partitions use the cluster.
- A stage is only as fast as its slowest task, because the next stage needs all of its output. One skewed partition (a straggler) or a short final wave keeps most of the cluster idle. Even partition sizes matter as much as the count. A common target is partitions of roughly 100 to 200 MB at the point of a shuffle, and two to three tasks per core (the recommendation in the Tuning Spark guide).

You can see all this yourself. A `groupBy` followed by a `count` has two shuffles, so expect three stages in one job (adaptive execution switched off here so the job is not split into several):

```python
agg = (spark.range(0, 1_000_000).withColumn("k", F.col("id") % 100)
       .groupBy("k").agg(F.sum("id").alias("s")))          # lazy: no job yet
st = spark.sparkContext.statusTracker()
print(list(st.getJobIdsForGroup()))                       # []
agg.count()                                               # action: one job
# job 0 -> stage 0: 4 tasks (range scan + partial agg), stage 1: 8 tasks, stage 2: 1 task
```

Stage 0 has 4 tasks because `spark.range` ran with 4 partitions (local[4]); stage 1 has 8 because `spark.sql.shuffle.partitions` was set to 8; stage 2 is a single task for the final global count. With adaptive query execution on (the default), the same action can show up as three smaller jobs, because AQE materializes each shuffle stage first, looks at its real output size, and only then plans the rest. So "one action equals one job" is a good first approximation, not a law.

> **Pitfall:** `collect()` and `toPandas()` are actions that bring every row to the driver. A large result exceeds `spark.driver.maxResultSize` (default 1g) or crashes the driver with an out-of-memory error. Use `take`, `limit`, a write to storage or an aggregation first.

> **Pitfall:** Because everything is lazy, calling an action twice on the same DataFrame recomputes it twice, reading input twice. Cache only when a result is reused and expensive to rebuild.

::: deeper
**Where this lives in the source.** `DAGScheduler.handleJobSubmitted` creates the `ResultStage` and recursively finds missing parent stages with `getMissingParentStages`, which walks `ShuffleDependency` edges. `submitMissingTasks` creates the TaskSet and calls `taskScheduler.submitTasks`. `TaskSchedulerImpl` wraps each TaskSet in a `TaskSetManager`, which tracks failures, speculation and locality per task, and `resourceOffers` decides which task goes to which executor core. The event loop (`DAGSchedulerEventProcessLoop`) is single-threaded, which is why a very large number of tasks or listener work can make the driver the bottleneck.

**Locality levels.** The scheduler prefers `PROCESS_LOCAL` (data in the executor's memory), then `NODE_LOCAL` (same machine, for example an HDFS block), `RACK_LOCAL` and `ANY`. It will wait up to `spark.locality.wait` (3s) per level for a better slot before falling back. On object storage and under Kubernetes there is usually no locality to exploit, so lower values can help; verify with the Locality Level column in the stage page.

**Concurrent jobs.** Several threads in the same application can submit jobs at once. By default the scheduler is FIFO: earlier jobs get slots first. `spark.scheduler.mode=FAIR` with `spark.scheduler.allocation.file` defines pools with weights and minimum shares, so a long batch does not starve short interactive queries. This is the in-application scheduler; between applications it is the cluster manager that shares resources, and dynamic allocation (next topic) lets an application release idle executors.

**Failure handling.** A failed task is retried up to `spark.task.maxFailures` times (4). A fetch failure (a reduce task cannot read map output because the executor holding it is gone) fails the reduce stage, makes the DAGScheduler resubmit the parent `ShuffleMapStage` for the missing partitions only, and then retries. `spark.stage.maxConsecutiveAttempts` (4) bounds this. Speculation (`spark.speculation`, off by default) can launch a second copy of a straggler task and use whichever finishes first; it is safe for idempotent writes but be careful with non-idempotent side effects.

**AQE and stage boundaries.** With AQE, shuffle stages are query stages. After each completes, the driver can coalesce small partitions, split skewed ones and switch a sort-merge join to a broadcast join, so the actual number of tasks in later stages differs from `spark.sql.shuffle.partitions` and from the `explain()` you saw before running. Read the final plan in the SQL tab after execution.

> **Interview:** "What is the difference between a job, a stage and a task?" Model answer: a job is the unit of work triggered by one action; the DAGScheduler cuts it into stages at shuffle boundaries, so everything between shuffles is pipelined inside one stage; a stage is a set of identical tasks, one per partition, and a task is the smallest unit, running on one core for one partition. A stage cannot start until its parent stages finish, but tasks within a stage are independent. That is why the number of stages tracks the number of wide transformations, and the number of tasks tracks partitioning.
:::

::: check
?? Why does nothing happen when you call `df.filter(...).join(...)`?
Transformations are lazy: they only build a logical plan. Execution starts only when an action such as `count` or `write` is called, which lets Spark optimize the whole query first.

?? You have 10 executors with 4 cores each and a stage with 25 tasks. How efficient is it?
There are 40 slots but only 25 tasks, so 15 cores are idle for the whole stage. Increase the partition count, for example to a multiple of 40.

?? A query has two `groupBy` operations and one `join` of two large tables (both sides shuffled). How many shuffle-based stage boundaries should you expect?
Roughly four exchanges (one per groupBy, two for the join), so several stages; adaptive execution or a broadcast join can reduce the count, which `explain()` shows as fewer `Exchange` nodes.
:::

::: resources
- Docs: [Job scheduling](https://spark.apache.org/docs/latest/job-scheduling.html) · official; FIFO and FAIR pools, dynamic allocation
- Blog: [Spark Internals stories: From one action to many tasks](https://vinodkc.github.io/sparklearning/scheduler/from_action_to_tasks.html) · Vinod KC
- Book: [The Internals of Apache Spark: DAGScheduler](https://books.japila.pl/apache-spark-internals/scheduler/DAGScheduler/) · Jacek Laskowski
- Repo: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · the source, start at `handleJobSubmitted`
- Docs: [Spark UI web interface](https://spark.apache.org/docs/latest/web-ui.html) · jobs, stages, SQL tabs
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · narrow and wide dependencies, stage construction
:::

### Talking to each other: RPC, heartbeats, blocks and shutdown

::: plain
The foreman and the workers are on a radio network. The foreman sends task orders; workers send short "still alive and here is how I'm doing" pings every few seconds; and every worker keeps a shelf of finished parts that other workers can come and collect directly. When the project ends, the site is cleaned and the shelves are emptied.
:::

All communication between driver and executors uses Spark's own **RPC layer** (`RpcEnv`), implemented on Netty. Each process runs an `RpcEnv` that hosts named **endpoints**: the driver has `CoarseGrainedScheduler` (task launching and executor registration), `HeartbeatReceiver`, `BlockManagerMaster` and `MapOutputTracker`; each executor has `CoarseGrainedExecutorBackend`. There are two kinds of traffic: small control messages (launch task, task finished, register executor) and bulk data (shuffle blocks, broadcast pieces, large task results) that use a separate block transfer service.

Startup order, which also explains most startup failures:

1. The driver starts and opens its RPC port (`spark.driver.port`, random by default).
2. Executors start and connect to `spark.driver.host:port` (from the arguments the cluster manager passed in). If they cannot reach the driver they fail to register and you see executors that start and exit repeatedly. This is the usual cause of "client mode does not work" on firewalled networks.
3. Each executor sends `RegisterExecutor` with its cores and block manager id. The driver adds the cores to its pool of offers.
4. Tasks flow as `LaunchTask` messages carrying the serialized task. Large task binaries and broadcast variables are not sent inside the message; the driver puts them in its `BlockManager` and executors fetch them as blocks.

**Heartbeats.** Every `spark.executor.heartbeatInterval` (default 10s) each executor sends the driver a heartbeat with metrics for its running tasks (shown live in the UI) and block manager status. If the driver hears nothing for `spark.network.timeout` (default 120s) it declares the executor lost. If long GC pauses cause false "executor lost" events, tune garbage collection first and raise the timeout second.

**Block manager.** Every JVM, driver included, has a `BlockManager`: a key-value store of blocks held in memory and/or on disk. It holds cached partitions (`rdd_<id>_<partition>`), broadcast pieces, shuffle blocks and streamed task results. The `BlockManagerMaster` on the driver keeps the directory of which executor holds what, so a task can ask where a block lives and fetch it straight from the other executor. This peer-to-peer fetch is why the driver is not a data bottleneck for shuffles, only a metadata one.

**Results travel two ways.** A task result smaller than `spark.task.maxDirectResultSize` is sent directly in the status message; a larger one (up to `spark.driver.maxResultSize` in total) is stored in the executor's block manager and fetched by the driver. Writes to storage never come back to the driver at all, which is why you write rather than collect.

**Dynamic allocation.** With `spark.dynamicAllocation.enabled=true` the driver grows and shrinks the executor set to match the backlog of pending tasks: it asks for more executors when tasks queue up, and releases an executor idle for `spark.dynamicAllocation.executorIdleTimeout` (60s). Removing an executor must not destroy shuffle files that others still need, so you also need either an external shuffle service (typical on YARN) or shuffle tracking (`spark.dynamicAllocation.shuffleTracking.enabled`, on by default since Spark 3.4; typical on Kubernetes, where there is no external service by default), which keeps executors with live shuffle data alive until it is no longer needed.

**End of the application.** When your program finishes, or you call `spark.stop()`, the driver tells the cluster manager to release the executors, the UI stops and the event log is closed (so the History Server can show it later, if `spark.eventLog.enabled` is true). Always call `spark.stop()` in long-lived services; in a plain script the shutdown hook does it, but a notebook or a service that never exits otherwise keeps its executors reserved. Shuffle files are removed by the `ContextCleaner` when the shuffle's RDD is garbage collected on the driver (a periodic driver GC, `spark.cleaner.periodicGC.interval`, 30 minutes, triggers this), and at the latest when executors exit. In a long-running application, such as a streaming job or a notebook, shuffle data from old queries can therefore pile up on local disks until a driver GC runs.

> **Pitfall:** A driver with a tiny heap that runs for days but rarely triggers garbage collection never cleans up shuffle files for DataFrames it has already dropped. If local disks fill up on a long-running session, check the cleaner and release references to old DataFrames.

> **Tip:** Make shutdown explicit: wrap the job in `try/finally` and call `spark.stop()`, so executors and driver exit with a clean status and your orchestrator sees a correct exit code.

::: deeper
**Netty and the transport layer.** `TransportContext` builds the server and client used by both the RPC environment and the block transfer service, with `spark.rpc.io.*` and `spark.network.*` settings for thread counts and timeouts. RPC messages are Java-serialized (Kryo is for data, not RPC). Authentication (`spark.authenticate`) and encryption (`spark.network.crypto.enabled`) are off by default; on a shared cluster you want both, and on Kubernetes the secret is distributed through the cluster.

**Reading the failure signature.** "Executor lost, heartbeat timed out after 120000 ms" means the executor did not report in time: usually a long GC, a swapped-out node or the container being killed. "ExecutorLostFailure ... exited caused by one of the running tasks, Reason: Container killed by YARN for exceeding memory limits" means the process exceeded container memory, an overhead problem. "FetchFailed" in a stage with a lost executor points to missing shuffle output. These three explain a large share of production Spark incidents.

**Driver bottlenecks.** The driver is single-process and its scheduler loop is single-threaded. Tens of thousands of tasks per stage, tens of thousands of partitions in the file listing, many small jobs from many threads, or a heavy `collect` all show up as a slow driver: the UI has a gap before stages start, driver GC time is high. Fixes are fewer and larger partitions, more driver memory and cores, and the Spark Connect or job-splitting options for very many small queries.

**Shuffle service and decommissioning.** Spark 3.1 added graceful decommissioning of executors (`spark.decommission.enabled`) that can migrate shuffle and cached blocks to peers before shutdown (`spark.storage.decommission.*`); it is what makes spot or preemptible nodes tolerable on Kubernetes. Remote shuffle services and Kubernetes-native solutions (Apache Celeborn, Apache Uniffle) move shuffle data off the executors entirely, which is the other answer to the shuffle-versus-elasticity problem.

> **Interview:** "How does the driver know an executor is healthy, and what happens when one is not?" Model answer: executors send heartbeats every 10 seconds; the `HeartbeatReceiver` on the driver expires an executor that has not reported within `spark.network.timeout` (120 s) and `TaskSchedulerImpl` marks it lost. Its running tasks are rescheduled, and if it held shuffle output the corresponding map stage is partly recomputed. I would look at GC time and container-kill messages before blindly raising timeouts.
:::

::: check
?? Where do results of `collect()` go, and what is the risk?
To the driver's memory; a large result can exceed `spark.driver.maxResultSize` or crash the driver with an out-of-memory error.

?? How often do executors heartbeat and what decides they are dead?
Every 10 seconds by default (`spark.executor.heartbeatInterval`); the driver treats an executor as lost if it has heard nothing for `spark.network.timeout` (120 seconds by default).

?? Why does dynamic allocation need an external shuffle service or shuffle tracking?
Executors that are released would take their shuffle files with them. Either an external service serves those files, or shuffle tracking keeps executors with live shuffle data alive.
:::

::: resources
- Docs: [Cluster Mode Overview](https://spark.apache.org/docs/latest/cluster-overview.html) · glossary and the driver-to-executor description
- Docs: [Dynamic resource allocation](https://spark.apache.org/docs/latest/job-scheduling.html#dynamic-resource-allocation) · policies, shuffle tracking
- Book: [The Internals of Apache Spark: RpcEnv](https://books.japila.pl/apache-spark-internals/rpc/RpcEnv/) · Jacek Laskowski
- Book: [The Internals of Apache Spark: BlockManager](https://books.japila.pl/apache-spark-internals/storage/BlockManager/) · Jacek Laskowski
- Docs: [Configuration: network and scheduling](https://spark.apache.org/docs/latest/configuration.html#networking) · timeouts and ports
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · History Server, event logs, metrics
:::

## Spark ecosystem map

Everything above is the engine. This last group shows how the pieces people actually write against sit on top of it, and which of them are current. Almost all of them compile down to the same jobs, stages and tasks you just studied.

### The libraries on the engine

::: plain
The engine is a workshop; the libraries are the specialised benches built in it. Each has a different front door, but they all use the same tools in the back: the same driver, executors and shuffle.
:::

| Component | What it is | Notes |
|---|---|---|
| Spark SQL and DataFrames | the main API; Catalyst optimizer and Tungsten execution | SQL and DataFrame code compile to the same plan and perform the same; Python UDFs are the exception |
| Structured Streaming | the same DataFrame query run incrementally over unbounded data | micro-batch by default; DStreams is the legacy RDD-based API, in maintenance only |
| MLlib (`pyspark.ml`) | DataFrame-based pipelines, feature transformers, classic algorithms | the old RDD-based `spark.mllib` is in maintenance; Spark ML works over Spark Connect (listed in the Spark 4.0 release notes) |
| GraphX and GraphFrames | graph processing | GraphX is the Scala, RDD-based API; GraphFrames offers DataFrame-based queries and algorithms from Python as a separate package |
| Pandas API on Spark | `pyspark.pandas`, a pandas-like API that runs distributed | scale existing pandas code; remember data is partitioned and ordering is not free |
| Spark Connect | thin client and gRPC server | client sends unresolved logical plans; no JVM or `SparkContext` on the client |
| Spark Declarative Pipelines | declare tables and views, Spark runs the dependency graph (4.1+) | adds ordering, checkpoints and retries; used through the `spark-pipelines` command |

**Spark SQL and DataFrames** are where you should spend nearly all your effort. A DataFrame is a logical plan plus a schema; Catalyst rewrites it (pushdown, pruning, join reordering), the planner picks physical operators, and whole-stage code generation compiles pipelines of operators into tight JVM code. Because the optimizer sees column-level intent, a DataFrame or SQL query is usually much faster than the same logic written with raw RDDs. The next section, on RDDs and lineage, covers the layer underneath.

**Structured Streaming** treats a stream as a table that grows. You write the batch query; Spark repeatedly plans and runs it on newly arrived data, with checkpoints and state stores for exactly-once results. It reads from Kafka among other sources, which the later streaming and Kafka sections cover. DStreams predate DataFrames and offer no event-time or optimizer support; do not start new work on it.

**Spark Connect** (introduced in 3.4 and a first-class option in 4.x) splits the application from the driver. The client builds an unresolved plan as a protobuf message, sends it over gRPC to the server, and receives Arrow batches back. Upsides: client crashes and dependency conflicts no longer take the driver down, many languages and thin clients are possible, and several users can share a server. Downsides: the RDD API and `SparkContext`-level calls are unavailable and some APIs differ.

**Spark Declarative Pipelines**, new in 4.1, lets you declare datasets (materialized views, streaming tables) and their queries, and lets Spark determine the execution order, run flows, manage checkpoints and retry. It is the Spark-native version of the dependency graph that orchestrators draw by hand. For orchestration and the lakehouse formats Spark usually writes, see the [Data Engineering course](index.html#lakehouse).

> **Interview:** "Is the DataFrame API faster than SQL?" No: both build the same logical plan and go through Catalyst, so choose for readability. Pandas UDFs and Python UDFs are the slower exceptions because rows cross to Python workers; built-in functions stay inside the JVM.

::: deeper
**Where the pieces stop sharing.** `pyspark.ml` and Structured Streaming run on the same executors but use different drivers of work: ML algorithms are iterative (many jobs over cached data, so caching and partition count matter), streaming repeatedly runs short jobs with state stores kept in executor memory and checkpointed files. A cluster sized for batch ETL is therefore often wrongly sized for either.

**Pandas API on Spark in practice.** Operations that need global order or index alignment (`.iloc`, `.head` on unsorted data, `.reset_index`) trigger shuffles or pull data to the driver. The default index type (`compute.default_index_type`, sequence) is costly on large data; use `distributed` or `distributed-sequence` for scale. Treat it as a migration bridge; for new code prefer the native DataFrame API.

**Connect versus classic in 4.x.** PySpark 4.x can run in either mode (`SPARK_CONNECT_MODE_ENABLED`, `spark.api.mode`); check the migration guide for the current default of your release. Anything that uses `df.rdd`, `sc.parallelize` or broadcast via the context needs a classic session.

> **Interview:** "When would you choose Spark Connect?" Model answer: when many applications or notebooks share a cluster and I want isolation from the driver, when the client is not Python or Scala on the JVM, or when I want upgrades of the server not to force client upgrades. I would stay on classic mode for RDD-heavy code and for very low-latency use where an extra network hop matters.
:::

::: check
?? Which API do you use for new streaming work, DStreams or Structured Streaming?
Structured Streaming; DStreams is the legacy RDD-based API in maintenance only.

?? What does a Spark Connect client send to the cluster, and what is missing on the client?
It sends an unresolved logical plan over gRPC. There is no JVM and no `SparkContext` on the client, so RDD APIs are unavailable.

?? What does Spark Declarative Pipelines add on top of plain DataFrame code?
You declare tables and views, and Spark works out the dependency order, checkpointing and retries.
:::

::: resources
- Docs: [Spark documentation home](https://spark.apache.org/docs/latest/) · every component's guide
- Docs: [Spark SQL, DataFrames and Datasets Guide](https://spark.apache.org/docs/latest/sql-programming-guide.html) · the main API
- Docs: [Structured Streaming Programming Guide](https://spark.apache.org/docs/latest/streaming/index.html) · the streaming model
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · architecture and limits
- Paper: [Spark SQL: Relational Data Processing in Spark (SIGMOD 2015)](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · Catalyst and DataFrames
- Docs: [Pandas API on Spark](https://spark.apache.org/docs/latest/api/python/tutorial/pandas_on_spark/index.html) · migration notes
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Driver | one per application; plans, schedules, collects; its death ends the app |
| Executor | JVM on a worker; one running task per core; holds cache and shuffle files |
| Cluster manager | allocates executors only; never schedules tasks (Standalone, YARN, Kubernetes; Mesos removed in 4.0) |
| Client mode | driver on the submitting machine; for notebooks and debugging |
| Cluster mode | driver inside the cluster; for production jobs |
| `SparkSession` | entry point for DataFrames and SQL; wraps the one `SparkContext` |
| Config precedence | code, then `spark-submit`, then `spark-defaults.conf`, then built-in default |
| `getOrCreate()` | returns the running session; applies SQL conf, drops core conf |
| Lazy evaluation | transformations build a plan; an action (`count`, `write`, `collect`) runs it |
| Hierarchy | application, job (per action), stage (per shuffle), task (per partition) |
| Slots | executors x cores / `spark.task.cpus`; stage with more tasks than slots runs in waves |
| Idle cores | too few partitions, skew, a short last wave |
| Heartbeat | every 10 s; executor lost after 120 s (`spark.network.timeout`) |
| `collect()` | brings all rows to the driver; limited by `spark.driver.maxResultSize` (1g) |
| Dynamic allocation | needs external shuffle service or shuffle tracking |
| `spark-submit` flags | before the script; `--py-files` for modules, `--archives` for environments, `--packages` for Maven jars |
| Cleanup | `spark.stop()`; `ContextCleaner` removes shuffle files after driver GC |
| Spark Connect | thin client, gRPC, no `SparkContext` on the client |

### Practice

::: try
**1. Count the work.** A job has 20 executors with 5 cores each. Stage A has 1,000 tasks and stage B has 60 tasks. How many slots are there, how many waves does each stage run in, and what is wasted in stage B?
:::

?? Answer to 1

There are 100 slots. Stage A needs 10 waves. Stage B runs in one wave with 60 tasks, leaving 40 cores idle for its whole duration; if B is short this is fine, but if it is a long skew-prone stage, more partitions would use the cluster.

::: try
**2. Predict the stages.** For `df.groupBy("k").agg(F.sum("v")).filter("s > 10").count()` on a table with 8 partitions, with adaptive execution off and `spark.sql.shuffle.partitions=8`, how many stages and tasks do you expect, and how do you check?
:::

?? Answer to 2

The groupBy causes one exchange, so two stages: 8 scan and partial-aggregate tasks, then 8 final aggregate tasks; the filter is pipelined, and `count` adds a further exchange to one partition, giving a third stage of one task. Check with `explain()` (count the `Exchange` nodes) and the Stages tab of the UI.

::: try
**3. Which mode?** Your team runs a nightly job from Airflow and an analyst runs notebooks. For each, choose the deploy mode and name one setting that must be given at submit time, not in code.
:::

?? Answer to 3

The nightly job uses cluster mode on YARN or Kubernetes so the driver runs in the cluster and can be supervised. The notebook uses client mode, with the notebook server inside the cluster network. `--driver-memory` (and `--master`, `--deploy-mode`) must be set at submit time because the driver JVM is already running when code executes.

::: try
**4. Production incident.** A daily job that ran in 20 minutes now takes 2 hours. The UI shows one stage where 199 tasks finished in 30 seconds and one task has run for 90 minutes; executors show high GC time. Describe your diagnosis and a first fix.
:::

?? A solution to 4

One task is a straggler, so the stage ends when it does; with the other cores idle this is almost certainly data skew on one key, and the GC time on that executor shows its memory pressure. Confirm in the stage page (task summary: max versus median input and shuffle read size), find the hot key with a `groupBy(key).count()`, and fix it with AQE skew join handling (check `spark.sql.adaptive.skewJoin.enabled`), salting the key, or filtering out null or default keys. Do not just add executors: the idle slots were never the problem.

### What comes next

You now have the whole-system picture: who runs where, how a job is submitted, and how an action becomes tasks. The next section, [RDDs, lineage and the core abstractions](#rdd), goes one level down into the data structure that every DataFrame ultimately compiles to: partitions, dependencies, lineage, caching and the closures that tasks carry.
