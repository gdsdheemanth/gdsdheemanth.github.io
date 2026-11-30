This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The cast: driver, executors, cluster manager

::: plain
Every Spark application has exactly one **driver** and some number of **executors**.
:::

- The **driver** is the process running your program. It holds the `SparkSession`, turns your DataFrame code into an execution plan, splits that plan into stages and tasks, decides which executor runs each task, and tracks progress. Results you `collect()` come back to it. If the driver dies, the application is over.
- **Executors** are JVM processes on worker machines. Each runs several tasks at the same time (one per core it was given), keeps cached data and shuffle files, and reports back to the driver.
- The **cluster manager** (YARN, Kubernetes or Spark's Standalone manager) only hands out resources: it starts the containers or pods that executors run in. It does not schedule Spark tasks; the driver does that itself once executors exist.

[[fig:clusterOverview]]

> **Interview:** A common trap is "the cluster manager schedules tasks". It does not. It allocates executors; the driver's DAGScheduler and TaskScheduler decide what each executor runs.

### What happens when you submit a job

```text
spark-submit \
  --master yarn --deploy-mode cluster \
  --num-executors 20 --executor-cores 5 --executor-memory 16g \
  --conf spark.sql.shuffle.partitions=400 \
  --py-files deps.zip  job.py --date 2026-11-13
```

1. `spark-submit` asks the cluster manager to start the driver (inside the cluster, because of `--deploy-mode cluster`).
2. The driver creates the `SparkSession` and requests executors (20 here, each with 5 cores and 16 GB heap).
3. Your code runs. Transformations such as `filter` or `join` only build a **logical plan**. Nothing is computed yet; this is **lazy evaluation**.
4. An **action** (`count`, `collect`, `write`, `show`) triggers a **job**. The driver optimizes the plan, cuts it into **stages** at every point where data must be shuffled between machines, and creates one **task** per partition in each stage.
5. Tasks are serialized and sent to executor cores. Executors read input, compute, write shuffle files or final output, and send status and metrics back.
6. When all stages finish the action returns. When your program ends (or calls `spark.stop()`), executors are released.

[[fig:execModel]]

### Client mode vs cluster mode

In **client mode** the driver runs where you launched the job: your laptop, a gateway node or a notebook server. You see output directly, which is convenient for interactive work, but the job depends on that machine staying connected, and all results travel to it over the network. In **cluster mode** the driver runs in a container inside the cluster, next to the executors. Production batch jobs use cluster mode; notebooks use client mode.

### SparkSession, SparkContext and configuration

`SparkSession` (Spark 2.0+) is the single entry point for DataFrames, SQL, catalogs and streaming. It wraps the older `SparkContext`, which is the low-level connection to the cluster used for RDDs and broadcast variables. Under Spark Connect there is no `SparkContext` on the client at all.

Configuration comes from three places. Values set explicitly in code win over `spark-submit --conf` flags, which win over `spark-defaults.conf`. A classic surprise: `SparkSession.builder.config(...).getOrCreate()` returns an *existing* session if one is already running, and many settings (anything about executors and memory) cannot change after the application starts. Check the **Environment** tab of the Spark UI to see what actually applied.

### Parallelism: cores, slots and waves

Each executor core is a **slot** that runs one task at a time. With 20 executors × 5 cores you have 100 slots. A stage with 1,000 tasks therefore runs in about 10 **waves**. Two consequences:

- If a stage has fewer tasks than slots (say 40 tasks on 100 slots), 60 cores sit idle. Increase the number of partitions.
- If the last wave has only a few tasks, or one task is much larger than others, the stage ends with most of the cluster idle. Even partition sizes matter as much as the count.

### The Spark ecosystem in one paragraph

Almost everything today is written against **Spark SQL / DataFrames**, which go through the Catalyst optimizer. **Structured Streaming** runs the same DataFrame queries incrementally over unbounded data (DStreams is the legacy API). **MLlib** (`pyspark.ml`) provides distributed feature engineering and models. **Pandas API on Spark** gives a pandas-like interface. **Spark Connect** separates a thin client from the cluster over gRPC. **Spark Declarative Pipelines** (4.1+) lets you declare tables and lets Spark run the dependency graph.

### Seeing it for yourself

```python
from pyspark.sql import functions as F
df = spark.range(0, 10_000_000).withColumn("k", F.col("id") % 100)
agg = df.groupBy("k").agg(F.sum("id").alias("s"))   # nothing runs yet
agg.explain("formatted")                            # look for Exchange
agg.count()                                         # an action: a job runs
```

Open the Spark UI (port 4040 by default), click the job, and you will see two stages: one that scans and partially aggregates, and one after the `Exchange` (shuffle) that finishes the aggregation.

### Check yourself

::: check
?? What does the cluster manager do, and what does it not do?
It allocates resources and starts executor containers or pods. It does not schedule Spark tasks; the driver's schedulers assign tasks to executors.

?? Why does nothing happen when you call `df.filter(...).join(...)`?
Transformations are lazy: they only build a logical plan. Execution starts only when an action such as `count` or `write` is called, which lets Spark optimize the whole query first.

?? When would you use client mode and when cluster mode?
Client mode for interactive work and notebooks, where you want output locally; cluster mode for production jobs so the driver runs inside the cluster and does not depend on the submitting machine.

?? You have 10 executors with 4 cores each and a stage with 25 tasks. How efficient is it?
There are 40 slots but only 25 tasks, so 15 cores are idle for the whole stage. Increase the partition count, for example to a multiple of 40.

?? A setting you passed with `.config()` seems to be ignored. Why might that be?
`getOrCreate()` may have returned an already-running session, and many settings (executor resources, memory) cannot change after the application starts. Check the Environment tab.

?? Where do results of `collect()` go, and what is the risk?
To the driver's memory; a large result can exceed `spark.driver.maxResultSize` or crash the driver with an out-of-memory error.
:::

## Components

The essentials of this area, one topic at a time.

### Driver: runs your program, builds the plan, schedules tasks

The driver runs your `main` program and the SparkSession. It turns DataFrame code into a plan, splits it into stages and tasks, sends tasks to executors and collects results and metrics. If the driver dies, the application dies.

### Executors: JVM processes that run tasks and hold cached data

Executors are JVMs launched on worker nodes for the lifetime of the application (or until dynamic allocation removes them). Each runs several tasks in parallel, one per core, stores cached blocks and shuffle files, and reports status to the driver.

### Cluster managers: Standalone, YARN, Kubernetes (Mesos removed in 4.0)

The cluster manager allocates resources for executors. YARN is common on Hadoop and EMR, Kubernetes on modern cloud platforms, Standalone for simple clusters. Mesos support was deprecated in 3.2 and removed in Spark 4.0.

### `SparkSession` vs `SparkContext`; `SparkConf` and precedence of settings

SparkSession (2.0+) is the entry point for DataFrames and SQL and wraps the lower-level SparkContext used for RDDs. Config precedence is: values set in code, then `spark-submit` flags, then `spark-defaults.conf`.

### Client vs cluster deploy mode and when each is used

In client mode the driver runs where you launched the job (your laptop, an edge node or a notebook), so you see output directly but the job dies if that machine disconnects. In cluster mode the driver runs inside the cluster, which is what production jobs use.

### Application → job → stage → task hierarchy

An application is one SparkSession. Each action creates a job, each job is split into stages at shuffle boundaries, and each stage runs one task per partition.

### Cores, slots and how many tasks run in parallel

Each executor core is a task slot. Total parallelism is executors × cores per executor (divided by `spark.task.cpus`). A stage with more tasks than slots runs in waves.

## Lifecycle of a job

The essentials of this area, one topic at a time.

### Lazy evaluation: transformations build a plan, actions trigger a job

Transformations such as `select` or `join` only record what to do. Nothing runs until an action such as `count`, `collect` or `write`, which lets Spark optimize the whole query before executing it.

### What an action does: DAG built, stages split at shuffles, tasks shipped

The action submits a job; the DAGScheduler builds stages from shuffle dependencies; the TaskScheduler sends serialized tasks to executors; results or files are produced, and metrics flow back to the driver.

### `spark-submit` options: `--master`, `--deploy-mode`, `--conf`, `--py-files`, `--archives`, `--packages`

`--master` picks the cluster manager, `--deploy-mode` client or cluster, `--conf` sets any config, `--py-files` ships Python modules, `--archives` ships packed environments, and `--packages` pulls Maven dependencies such as the Kafka connector.

### Driver to executor communication: RPC, heartbeats, block manager

The driver and executors talk over Netty RPC. Executors heartbeat every 10 s by default with metrics; the BlockManager on each node serves cached and shuffle blocks to other nodes.

### Application end: stopping the session, cleaning shuffle files

Calling `spark.stop()` releases executors. Shuffle files are cleaned when their shuffle is no longer referenced or when the application ends; long-running applications can accumulate shuffle data on local disks.

## Spark ecosystem map

The essentials of this area, one topic at a time.

### Spark SQL and DataFrames as the main API

Almost all modern Spark code uses DataFrames or SQL, which go through the Catalyst optimizer. Both compile to the same plans and perform the same.

### Structured Streaming (and legacy DStreams)

Structured Streaming runs the same DataFrame queries incrementally over unbounded data. DStreams is the older RDD-based streaming API, now legacy.

### MLlib (DataFrame-based) and Spark ML on Connect

`pyspark.ml` provides distributed feature engineering and classic ML algorithms as pipelines. Spark ML works over Spark Connect as of 4.1.

### GraphX / GraphFrames

GraphX is the Scala RDD-based graph API. GraphFrames provides DataFrame-based graph queries and algorithms usable from Python.

### Pandas API on Spark

`pyspark.pandas` offers a pandas-like API that runs distributed, useful for scaling existing pandas code.

### Spark Connect client-server model

A thin client sends unresolved plans over gRPC to a remote Spark server, separating your application from the cluster.

### Spark Declarative Pipelines (4.1+)

Define tables and views declaratively and let Spark work out dependencies, ordering, checkpoints and retries.
