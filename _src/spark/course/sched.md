This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### From one action to many tasks

::: plain
When you call an action, the driver runs a pipeline of components. Knowing each one by name lets you answer "walk me through what happens" with confidence.
:::

[[fig:execModel]]

1. **Planning.** Catalyst turns the DataFrame plan into a physical plan and finally into an RDD graph (covered in the Catalyst lesson).
2. **DAGScheduler.** Starting from the final RDD, it walks dependencies backwards and cuts the graph into **stages** at every shuffle dependency. Stages that produce shuffle output are **ShuffleMapStages**; the last stage, which runs the action, is the **ResultStage**. It submits a stage only when all its parent stages have produced their shuffle output, so independent stages can run at the same time.
3. **TaskScheduler.** Each stage becomes a **TaskSet** with one task per partition. The TaskScheduler offers tasks to free executor cores, preferring executors that already hold the data (locality), and retries failed tasks.
4. **Executors** deserialize each task, run it, write shuffle output or results, and report status and metrics back.

### Locality: run the task where the data is

Each task has preferred locations, for example the hosts that store its HDFS block or the executor that cached its partition. The scheduler tries locality levels in order:

| Level | Meaning |
|---|---|
| `PROCESS_LOCAL` | Data is cached in the same executor JVM |
| `NODE_LOCAL` | Data is on the same machine (local disk or another executor) |
| `RACK_LOCAL` | Same rack, one network hop |
| `ANY` | Anywhere |

It waits `spark.locality.wait` (3 s by default) at each level before relaxing to the next. On cloud object storage there is no locality at all, so long waits only add delay. When the UI shows many tasks at `ANY` with short durations, locality does not matter; when tasks wait seconds before starting, consider lowering the wait.

### Failures and retries

- A failed task is retried, on a different executor if possible, up to `spark.task.maxFailures` (4). If one task fails four times, the job is aborted with "Task N in stage M failed 4 times"; the real cause is in the first attempt's error.
- If a task cannot fetch shuffle data from a lost executor, it reports a **fetch failure**. The DAGScheduler then marks that map output as missing, re-runs the parent stage's tasks that produced it, and retries the current stage. A stage can be re-attempted up to `spark.stage.maxConsecutiveAttempts` (4) times.
- Executors or nodes that fail repeatedly can be excluded from scheduling with `spark.excludeOnFailure.enabled` (formerly called blacklisting).

#### Determinism matters for retries

Spark assumes that recomputing a partition produces the same data. That is not true for every operation. `repartition(n)` deals rows out round-robin based on their order within the input partition; if a retried upstream task produced rows in a different order, a downstream task could receive different rows than before, so some rows would be duplicated and others lost. This real correctness bug (SPARK-23207) was fixed by sorting rows before round-robin partitioning and by marking such stages **indeterminate**: when they must be retried, Spark re-runs all of their tasks and their downstream stages instead of only the missing ones.

> **Interview:** The same reasoning is why your own UDFs and writes should be deterministic and idempotent: tasks *will* run more than once.

### Speculative execution

With `spark.speculation=true` (off by default), once 90% of a stage's tasks have finished (`spark.speculation.quantile`), any task running more than 3 times longer than the median (`spark.speculation.multiplier`) gets a duplicate attempt on another executor, and whichever finishes first wins. It helps when a *node* is slow (a bad disk, a noisy neighbour). It does nothing for *skew*, because the copy processes the same oversized partition. It can be harmful when tasks write to external systems, since both attempts write.

### Scheduling inside an application

Within one application, jobs submitted from different threads run **FIFO** by default: the first job gets all resources it can use. With `spark.scheduler.mode=FAIR`, jobs share executors through **pools** with weights and minimum shares, which is useful when one application runs several streaming queries or serves concurrent users.

```python
spark.sparkContext.setLocalProperty("spark.scheduler.pool", "reports")
```

### Dynamic allocation

With `spark.dynamicAllocation.enabled=true`, Spark requests more executors when tasks are queued and releases executors that sit idle (`executorIdleTimeout`, 60 s by default). Two details matter:

- An executor that has written shuffle files cannot simply disappear, or reducers lose that data. On YARN an **external shuffle service** keeps serving the files; on Kubernetes **shuffle tracking** (`spark.dynamicAllocation.shuffleTracking.enabled`) keeps executors alive while their shuffle data is still needed.
- Executors that hold **cached** data are never removed by default (`cachedExecutorIdleTimeout` is infinite). If you set it, cached data can vanish and be silently recomputed later.

**Graceful decommissioning** (`spark.decommission.enabled`) lets an executor that is about to be removed, for example a spot instance receiving a termination notice, migrate its shuffle and cached blocks to other executors first.

### Special scheduling modes

- **Barrier execution** starts all tasks of a stage together and lets them synchronize; if one fails, all restart. Distributed deep-learning training needs this.
- **Stage-level scheduling** lets different stages request different resources, for example GPUs only for an inference stage.
- **Pipelined stage groups** (Spark 4.3) run a producer stage and its consumer stage at the same time, streaming shuffle data between them. This is what makes stateful Real-Time Mode possible.

### Counting jobs in a line of code

A single statement can launch several jobs, which surprises people reading the UI:

```python
df = spark.read.option("header", True).option("inferSchema", True).csv(path)  # job: infer schema
df.orderBy("amount").show()   # job: sample for range boundaries; job(s): run the sort and show
```

Schema inference scans data, a global sort samples data to compute range boundaries, and broadcast joins collect the small side. With AQE, each query stage can also appear as its own job.

### Check yourself

::: check
?? What does the DAGScheduler do that the TaskScheduler does not?
It splits the job into stages at shuffle boundaries, tracks which shuffle outputs exist, submits stages when their parents are done, and handles fetch failures by re-running parent stages. The TaskScheduler only places and retries individual tasks.

?? A job fails with "Task 12 in stage 7 failed 4 times". Where do you look?
At the first failed attempt's exception in the stage's task list or executor logs; the abort message is just the result of hitting `spark.task.maxFailures`.

?? Why doesn't speculative execution fix skew?
The speculative copy processes the same oversized partition, so it is just as slow.

?? Why can a retried `repartition(n)` produce wrong results without special handling?
Round-robin placement depends on row order; if a retried upstream task emits rows in a different order, downstream partitions receive different rows. Spark sorts before round-robin and re-runs whole indeterminate stages to prevent duplicates and loss.

?? Why does dynamic allocation need an external shuffle service or shuffle tracking?
Removed executors would take their shuffle files with them; the service keeps serving files, and shuffle tracking keeps executors until their shuffle data is no longer needed.

?? When would you use the FAIR scheduler?
When one application runs several concurrent jobs, such as multiple streaming queries or a shared notebook server, so a large job does not starve others.
:::

## Schedulers

The essentials of this area, one topic at a time.

### DAGScheduler: builds stages from shuffle dependencies, submits missing parent stages

When a job is submitted, the DAGScheduler walks back from the final RDD, cuts stages at shuffle dependencies, and submits a stage only after its parent stages' shuffle outputs exist. It also handles fetch failures by resubmitting parent stages.

### ShuffleMapStage vs ResultStage

A ShuffleMapStage produces shuffle files for a later stage. A ResultStage runs the action itself, such as writing files or returning results to the driver.

### TaskScheduler and SchedulerBackend; task sets and task attempts

The TaskScheduler receives each stage as a TaskSet and assigns tasks to free executor slots offered by the SchedulerBackend, retrying failed attempts up to `spark.task.maxFailures` (4).

### Locality levels: PROCESS_LOCAL, NODE_LOCAL, RACK_LOCAL, ANY; `spark.locality.wait`

The scheduler prefers running a task where its data already is. It waits `spark.locality.wait` (3 s) at each level before relaxing to a less local one.

### FIFO vs FAIR scheduling and scheduler pools

Within one application, jobs run FIFO by default. FAIR mode shares executors between concurrent jobs (for example several streaming queries) using pools with weights.

### Speculative execution: `spark.speculation`, quantile and multiplier

Off by default. When enabled, once 90% of a stage's tasks have finished (`spark.speculation.quantile` = 0.9), any task running more than 3 times longer than the median (`spark.speculation.multiplier` = 3) gets a backup copy, and the first attempt to finish wins. It helps with bad nodes, not with skew.

### Barrier execution mode for ML workloads

All tasks in a barrier stage start together and can synchronize, as distributed training frameworks require. If one fails, all are restarted.

### Stage-level scheduling and resource profiles (GPUs)

Different stages can request different resources, for example GPUs only for the training stage.

### Concurrent pipelined stage groups and pipelined shuffle (4.3, powers stateful Real-Time Mode)

Spark 4.3 can run a producer and consumer stage at the same time, streaming shuffle data between them instead of waiting for the producer to finish.

### Counting jobs: hidden jobs from schema inference, `orderBy` range-partition sampling, broadcast collection and `cache().count()`

One line of code can launch several jobs: inferring a CSV schema, sampling to compute range boundaries for a global sort, and collecting the small side of a broadcast join each run their own job.

### Indeterminate stages: why a retried round-robin `repartition` could duplicate or lose rows (SPARK-23207) and how Spark now reruns the whole stage

Round-robin repartitioning depends on input order. If a retried upstream task produced rows in a different order, some downstream partitions could get rows twice and others none. Spark (since 2.3/2.4) sorts before round-robin and marks such stages indeterminate, rerunning all of their tasks on retry.

### Speculation and retries with non-idempotent side effects (external writes inside tasks)

A task may run more than once. Writing to an external system from inside `foreach` or a UDF can therefore produce duplicates unless the write is idempotent.

## Executors and tasks

The essentials of this area, one topic at a time.

### Task lifecycle: deserialization, run, result serialization, metrics

Each task deserializes its closure, runs, serializes its result, and reports metrics shown in the UI (deserialization time, GC time, result size).

### Task result size and `spark.driver.maxResultSize`

Results returned to the driver by all tasks of an action are capped at 1g by default; exceeding it aborts the job with a clear error.

### Block manager, block IDs, BlockManagerMaster

Every executor runs a BlockManager storing cached RDD blocks, broadcast pieces and shuffle data; the driver's BlockManagerMaster tracks where each block lives.

### Heartbeats and `spark.executor.heartbeatInterval`

Executors heartbeat every 10 s with metrics. If none arrive within `spark.network.timeout` (120 s), the driver declares the executor lost.

### Dynamic allocation: `spark.dynamicAllocation.*`, executor idle timeout, `cachedExecutorIdleTimeout`, shuffle tracking

Adds executors when tasks queue up and removes idle ones. Executors with cached data are kept forever by default (`cachedExecutorIdleTimeout` is infinity). Without an external shuffle service, shuffle tracking keeps executors whose shuffle files are still needed.

### Graceful decommissioning and shuffle/RDD block migration

With `spark.decommission.enabled`, an executor about to be removed (for example a spot node) migrates its shuffle and cached blocks to other executors first, avoiding recomputation.
