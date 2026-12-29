This section follows one action from the moment it reaches the driver to the moment its last task finishes on an executor, and names every component on the way. It is written for a data engineer who already knows what a job, a stage and a task are, and who has read the [architecture](#arch), [RDD](#rdd) and [shuffle](#shuffle) sections. It assumes you have seen the Stages tab of the Spark UI. By the end you should be able to explain why one line of code produced five jobs, why a task ran twice, and why an executor disappeared.

**What you will be able to do afterwards**

- Walk through `DAGScheduler`, `TaskSchedulerImpl`, the scheduler backend and the executor `TaskRunner`, saying what each one owns and what it does not.
- Predict where a task will run (locality levels and delay scheduling) and tune `spark.locality.wait` and speculation for the storage you actually have.
- Share one application between several concurrent jobs with FAIR pools, and know when barrier mode, stage-level scheduling or pipelined stage groups apply.
- Explain retries precisely: task retries, stage retries, fetch failures, indeterminate stages (SPARK-23207) and why any write inside a task must be idempotent.
- Configure dynamic allocation and graceful decommissioning for YARN or Kubernetes, and read result-size, heartbeat and lost-executor errors.

**The big picture**

Scheduling in Spark is layered, and each layer works with a different unit.

| Layer | Component | Unit it reasons about | Decides |
|---|---|---|---|
| Job and stage | `DAGScheduler` | stages, shuffle outputs | which stage is runnable, what to rerun after a loss |
| Task set | `TaskSchedulerImpl`, `TaskSetManager` | tasks, locality, attempts | which task runs on which free core, retries, speculation |
| Resources | `SchedulerBackend` | executors and cores | which executors exist and which cores are free |
| Execution | `Executor`, `TaskRunner` | one task attempt | run it, report the result and the metrics |

[[fig:execModel]]

The lower layers know nothing about the higher ones. The `TaskScheduler` has no idea what a shuffle is; it sees task sets. The `DAGScheduler` has no idea which core a task runs on. This separation is why speculation, locality and fair sharing live in one place and stage recovery in another.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From action to task

An action calls `SparkContext.runJob`. From there the work crosses two schedulers and one RPC boundary before any user code runs. The first topic covers the stage layer, the second the task layer, and the third the ways an application shares or reshapes the cluster: pools, barriers, resource profiles and the new pipelined stage groups.

### The DAGScheduler: stages, parents and recovery

::: plain
Think of a kitchen that must serve a meal with several courses. The head chef (the `DAGScheduler`) reads the order, notices that the sauce cannot be started until the stock is ready, and groups the work into steps where each step can only begin once the earlier step's output is on the counter. The chef does not tell any cook which stove to use. That is the next layer's job.
:::

When `runJob` is called the driver posts a `JobSubmitted` event to the `DAGSchedulerEventProcessLoop`. All scheduling decisions happen on that single event-loop thread, which is why the `DAGScheduler` needs very little locking. The loop does four things.

1. **Build the stages.** `handleJobSubmitted` creates the final **`ResultStage`** for the last RDD, then walks the RDD lineage backwards. Narrow dependencies (map, filter, union, `coalesce` without shuffle) stay in the same stage. Every `ShuffleDependency` cuts the graph, and the RDD on the far side becomes the output of a **`ShuffleMapStage`**. A `ShuffleMapStage` writes shuffle files for later stages; a `ResultStage` runs the action's own function (collect, count, write) and returns or commits a result. Stages are cached by shuffle id, so two jobs over the same shuffled RDD share the same `ShuffleMapStage`.
2. **Find what is missing.** `submitStage` calls `getMissingParentStages`. A stage is submitted only when every parent shuffle already has all its map outputs registered with the `MapOutputTrackerMaster`. Missing parents are submitted first, recursively, and the child waits. A parent whose outputs already exist from an earlier job is not run again; the UI shows it as **skipped**. This is the reuse you see when two actions share an expensive join: the second job's stage list contains grey skipped stages.
3. **Compute preferred locations.** For each partition of the stage, `getPreferredLocs` asks the RDD for its locations: HDFS block hosts for a file scan, the executor that cached a partition for a cached RDD, the hosts holding the largest shuffle blocks for a reduce task. These become the hints the next layer uses for locality.
4. **Create tasks and hand them over.** `submitMissingTasks` serializes the stage's RDD and function once into a **task binary**, broadcasts it, builds one task per missing partition (`ShuffleMapTask` or `ResultTask`) and passes the set to `TaskScheduler.submitTasks` as a **`TaskSet`**.

Independent stages are submitted together, so the two sides of a join can run at the same time if the cluster has the cores. Dependencies, not submission order, decide what waits.

When a task finishes, the executor's status update reaches `TaskSchedulerImpl`, which tells the `DAGScheduler` through a `CompletionEvent`. For a map task the `MapStatus` (the executor's `BlockManagerId` and the size of each reduce block) is registered in the `MapOutputTrackerMaster`; when the last partition is registered the stage is done and the children are re-checked. For a result task the value goes to the `JobWaiter`, and for output-committing actions the **`OutputCommitCoordinator`** makes sure only one attempt per partition is allowed to commit.

**Failures at the stage level.** A task that cannot read a shuffle block from a lost executor does not fail like an ordinary task. It reports `FetchFailed`, and the `DAGScheduler` reacts: it marks that map output (and often every output on that executor or host) unavailable, schedules the map stage to run again for just the missing partitions, and resubmits the failed stage afterwards. This is a **stage attempt**. A stage may be attempted `spark.stage.maxConsecutiveAttempts` (4) times in a row before the job aborts. Fetch failures do not count towards `spark.task.maxFailures`. The shuffle section shows how these failures appear in the logs.

> **Pitfall:** Do not read "Stage 7 (retry 2)" as "some tasks failed twice". It means the whole stage was resubmitted after a lost shuffle output, and the cause is upstream: look for the first executor loss, not at the retried stage.

> **Tip:** When a job is slow but no task is slow, open the Jobs and Stages pages and count stage attempts and skipped stages. Slow jobs are often several jobs, or a stage that ran twice.

::: deeper
**Why the graph is cut at shuffles only.** Within a stage the tasks form a pipeline: `compute` of the last RDD pulls from the previous one through iterators, with no materialisation between steps. A shuffle breaks this because a reduce partition depends on every map partition, so the data must be written and fetched. The RDD paper (Zaharia et al., NSDI 2012) introduced this stage construction, and it has barely changed.

**Recovery cost.** Each stage has `numPartitions` tasks, one per missing partition. After a failure only the missing partitions of a map stage are rerun, because the tracker knows which map outputs survive. This is what makes lineage-based recovery cheap compared with rerunning a whole job.

> **Interview:** "What does the DAGScheduler do that the TaskScheduler does not?" A strong answer: it splits a job into stages at shuffle dependencies, keeps track of which shuffle outputs exist in the `MapOutputTracker`, submits a stage only when its parents are complete, skips stages whose output already exists, and reacts to fetch failures by resubmitting the parent stage's missing tasks. The `TaskScheduler` knows nothing of stages' meaning: it places and retries individual tasks of one set.
:::

::: check
?? Which RDD dependency makes the `DAGScheduler` start a new stage?
A `ShuffleDependency` (wide dependency). Narrow dependencies are pipelined inside a stage.

?? A job re-reads a shuffle that an earlier job already produced. What does the UI show for the map stage and why?
The stage appears as skipped, because the `MapOutputTracker` already holds all of its map outputs, so `getMissingParentStages` does not return it.

?? What is the difference between a task retry and a stage retry?
A task retry reruns one failed task attempt (up to `spark.task.maxFailures`). A stage retry follows a fetch failure: the `DAGScheduler` reruns the missing map tasks of the parent stage and then resubmits the failed stage (up to `spark.stage.maxConsecutiveAttempts`).
:::

::: resources
- Docs: [The Internals of Spark Core: DAGScheduler](https://books.japila.pl/apache-spark-internals/scheduler/DAGScheduler/) · event loop, stage creation and fetch-failure handling step by step
- Article: [SparkInternals ch. 3: Job physical plan](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/3-JobPhysicalPlan.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Article: [SparkInternals ch. 5: Architecture](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/5-Architecture.md) · JerryLead, written for Spark 1.0.2: ideas hold, some details changed
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · lineage, narrow and wide dependencies, stage construction
- Repo: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · `submitStage`, `handleTaskCompletion`, `FetchFailed` handling
- Docs: [Job scheduling](https://spark.apache.org/docs/latest/job-scheduling.html) · official overview of scheduling across and inside an application
:::

### Task sets, locality and speculation

::: plain
The `TaskScheduler` is the dispatcher. A stage arrives as a stack of work orders (the task set). Cooks (executor cores) call out "I am free". The dispatcher hands each free cook an order, preferring orders whose ingredients are already at that cook's station. If nobody with the right station is free it waits a moment, because walking across the kitchen costs more than a short wait, and only then gives the order to whoever is free. If one order is taking much longer than the rest, it may start a second copy elsewhere.
:::

**Components.** `TaskSchedulerImpl` is the only `TaskScheduler` implementation. For each submitted `TaskSet` it creates a **`TaskSetManager`** (one per stage attempt) and adds it to a scheduling pool tree (the root pool is FIFO or FAIR, see the next topic). The **`SchedulerBackend`** represents the cluster manager: `CoarseGrainedSchedulerBackend` for standalone, YARN and Kubernetes, `LocalSchedulerBackend` for local mode. It knows which executors are registered and how many cores each has free.

**Offers and launches.** The two meet through *resource offers*.

1. The backend builds a list of `WorkerOffer(executorId, host, freeCores)` and calls `TaskSchedulerImpl.resourceOffers`. Offers are triggered when tasks are submitted, when a task finishes, when an executor registers, and on a timer (`spark.scheduler.revive.interval`, 1 s).
2. `resourceOffers` shuffles the offers (to spread load), sorts the `TaskSetManagers` by the pool algorithm, and for each task set tries to fill every offer. Each task occupies `spark.task.cpus` cores (1 by default); the number of concurrent tasks on an executor is `floor(executor cores / spark.task.cpus)`.
3. The chosen tasks are returned as `TaskDescription`s. The backend serializes each one and sends a `LaunchTask` message to the executor.

**Locality.** For each task the `DAGScheduler` provided preferred locations. A `TaskSetManager` classifies a placement as one of these levels:

| Level | Meaning | Typical source |
|---|---|---|
| `PROCESS_LOCAL` | same executor JVM as the data | cached RDD partition or cached DataFrame block |
| `NODE_LOCAL` | same host | HDFS block on that datanode, shuffle block on another executor of the host |
| `NO_PREF` | no preference, always runs at once | `parallelize`, most object-store reads |
| `RACK_LOCAL` | same rack | HDFS with rack topology |
| `ANY` | anywhere | fallback |

[[fig:sched_locality]]

The scheduler uses **delay scheduling** (Zaharia et al., EuroSys 2010). It starts at the strictest level the task set still has candidates for. If no free core at that level appears within `spark.locality.wait` (3 s), it relaxes to the next level, and so on. Each level has its own key: `spark.locality.wait.process`, `.node` and `.rack` default to the general value. The clock restarts when a task is launched at a level, so a task set whose tasks keep finding local cores stays strict. Levels that cannot happen (no executor on a host that holds a block) are skipped.

On an HDFS cluster where executors run beside datanodes, locality is a large win. On object storage there is no preferred host, so tasks are `NO_PREF` and the setting is irrelevant. The real danger is the middle case: skew in cached data, or a cluster that has just scaled up, where `NODE_LOCAL` tasks wait three seconds apiece for a busy host. Look for stages whose task start times are spread in 3-second steps.

**Task failures and exclusion.** A failed task attempt is queued again, preferably on a different executor, until one task has failed `spark.task.maxFailures` times in a row (4 by default in cluster mode; local mode uses 1 unless you write `local[N,F]`). Then the task set fails and the job aborts with `Task N in stage M failed 4 times`. The most useful line is the first attempt's exception, not the abort message. With `spark.excludeOnFailure.enabled=true` (default false) executors and hosts that repeatedly fail tasks are excluded for a time (`spark.excludeOnFailure.timeout`, 1 h); a stage's task set aborts if every executor becomes excluded. The setting was previously called blacklisting.

```python
from pyspark import TaskContext
def flaky(it):
    tc = TaskContext.get()
    if tc.partitionId() == 1 and tc.attemptNumber() < 2:
        raise RuntimeError("boom")
    return [(tc.partitionId(), tc.attemptNumber())]
# master "local[4,3]": 4 threads, up to 3 failures per task
print(sc.parallelize(range(8), 4).mapPartitions(flaky).collect())
# [(0, 0), (1, 2), (2, 0), (3, 0)]  : partition 1 succeeded on its third attempt
```

**Speculation.** With `spark.speculation=true` (default false) the scheduler checks every `spark.speculation.interval` (100 ms). Once `spark.speculation.quantile` (0.9) of the stage's tasks are finished, any running task whose time exceeds `spark.speculation.multiplier` (3) times the median of the finished ones, and at least `spark.speculation.minTaskRuntime` (100 ms), is eligible, and a second attempt starts on another executor. The first attempt to finish wins and the other is killed. Since Spark 3.4 `spark.speculation.efficiency.enabled` (true) also checks whether a task is really inefficient by its data-processing rate before copying it, and `spark.speculation.task.duration.threshold` lets very small stages (no more tasks than the slots of one executor) speculate on an absolute time.

Speculation cures a **slow node** (failing disk, noisy neighbour, a GC storm). It cannot cure **skew**, because the copy reads the same oversized partition. It also means that the same partition is processed by two attempts at the same time.

> **Pitfall:** Speculation and retries make "run exactly once" false for task code. Output written through the Hadoop committer is protected by the `OutputCommitCoordinator`: only one attempt commits. A `foreachPartition` that calls an external API, inserts into a database or sends messages has no such protection, and a speculative or retried attempt will repeat the side effect unless the write is idempotent.

::: deeper
**Barrier tasks and speculation.** Speculation is not applied to barrier stages (next topic), because partial restarts would break the all-or-nothing contract.

**Launch costs.** Each launched task carries a serialized `TaskDescription` with added files and jars and properties, and the task binary is fetched once per executor through the broadcast mechanism. Many tiny tasks therefore pay deserialization and scheduling latency that dwarfs the useful work; a stage of 50,000 tasks of 20 ms each is bound by the driver's scheduling rate, not by cores. Fewer, larger partitions fix it.

**Registration wait.** When an application starts, `spark.scheduler.minRegisteredResourcesRatio` (0.8 on YARN and Kubernetes) and `spark.scheduler.maxRegisteredResourcesWaitingTime` (30 s) control how many executors must have registered before the first stage is scheduled. Without them the first stage would run on the first few executors to appear.

> **Interview:** "Speculative execution is on and a stage still has one straggler. Why?" Because speculation copies the task, not the data. If the straggler is an oversized partition (skew), the copy is equally slow. Speculation fixes node problems; skew needs repartitioning, salting or AQE skew-join handling. Also check `spark.speculation.quantile`: nothing is speculated until 90 percent of the tasks have finished.
:::

::: check
?? What are the locality levels and what happens when a preferred level has no free core?
`PROCESS_LOCAL`, `NODE_LOCAL`, `NO_PREF`, `RACK_LOCAL`, `ANY`. The scheduler waits `spark.locality.wait` (3 s) at a level before relaxing to the next, restarting the clock whenever it launches a task at a level.

?? Why does speculation not help with skewed partitions?
The speculative copy processes the same oversized partition, so it is no faster than the original.

?? A task has been retried four times and the job aborted. Where is the cause?
In the exception of the first failed attempt (stage task list or executor log). The abort message only reports that `spark.task.maxFailures` was reached.
:::

::: resources
- Docs: [Configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.locality.*`, `spark.speculation.*`, `spark.task.*`, exclusion settings
- Blog: [Spark Internals stories: Locality and delay scheduling](https://vinodkc.github.io/sparklearning/scheduler/locality_and_delay_scheduling.html) · Vinod KC, walk through of the level and wait logic
- Docs: [The Internals of Spark Core: TaskSetManager](https://books.japila.pl/apache-spark-internals/scheduler/TaskSetManager/) · locality levels, failure counting, speculation checks
- Paper: [Delay Scheduling (EuroSys 2010)](https://dl.acm.org/doi/10.1145/1755913.1755940) · the idea behind `spark.locality.wait`
- Repo: [TaskSchedulerImpl.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/TaskSchedulerImpl.scala) · `resourceOffers`, `submitTasks`
:::

### Sharing the cluster: pools, barriers, resource profiles and pipelined groups

::: plain
So far the cluster served one order at a time. Real kitchens also have to serve several tables at once without the banquet starving the lunch counter (pools), cook dishes where every chef must start together (barrier), use a special oven only for one dish (stage-level resources), and in Spark 4.3 pass plates along a conveyor so the next station starts before the first finishes (pipelined shuffle).
:::

**FIFO and FAIR inside one application.** Jobs submitted from different threads of the same `SparkContext` compete for the same executors. By default (`spark.scheduler.mode=FIFO`) the first job gets as many cores as it can use, then the second gets what is left, and so on. A long job can therefore make every later job wait. With `spark.scheduler.mode=FAIR` the root pool is a tree of **pools**. Each thread selects its pool with a thread-local property:

```python
sc.setLocalProperty("spark.scheduler.pool", "reports")   # jobs from this thread go to "reports"
```

and the pool properties live in an XML file named by `spark.scheduler.allocation.file` (or `fairscheduler.xml` on the classpath). Each `<pool name="...">` accepts three settings: `schedulingMode` (FIFO or FAIR inside the pool), `weight` (relative share, default 1) and `minShare` (cores the pool should get before weights are applied, default 0). Pools not in the file get FIFO, weight 1 and minShare 0. FAIR scheduling decides who receives each *freed* core; it never preempts running tasks, so a long-running task still holds its core until it ends.

> **Pitfall:** In PySpark a local property belongs to a JVM thread. Python threads are not guaranteed to map one-to-one onto JVM threads, so `setLocalProperty` and `setJobGroup` can leak between threads. The official guide recommends `pyspark.InheritableThread` for threads that must carry their own properties.

FAIR pools work between jobs of one application. Scheduling *across* applications is the cluster manager's job (YARN queues, Kubernetes quotas, the standalone scheduler), and dynamic allocation is how an idle application hands cores back.

**Barrier execution mode.** Some work, mainly distributed training, needs all of its tasks alive at once and able to wait for each other, which ordinary independent tasks cannot do. `rdd.barrier()` marks a stage as a barrier stage. The scheduler launches all of its tasks together or none at all, and the tasks can call `BarrierTaskContext.get().barrier()` to wait for the others or `allGather` to exchange small messages. If any task fails, the whole stage restarts. If the cluster cannot run that many tasks at once the job fails early (`spark.scheduler.barrier.maxConcurrentTasksCheck.*`). The sync timeout `spark.barrier.sync.timeout` defaults to 365 days. DataFrame code reaches the same mode through `mapInPandas(..., barrier=True)`.

```python
def f(it):
    c = BarrierTaskContext.get(); c.barrier()      # every task waits here
    yield (c.partitionId(), len(c.getTaskInfos()))
sc.parallelize(range(8), 4).barrier().mapPartitions(f).collect()   # [(0, 4), (1, 4), (2, 4), (3, 4)]
```

**Stage-level scheduling and resource profiles.** By default every stage in an application runs with the executor shape chosen at submission. A `ResourceProfile` lets a stage ask for different resources: executor cores, memory and custom resources such as GPUs, plus per-task requirements. In PySpark:

```python
from pyspark.resource import ResourceProfileBuilder, ExecutorResourceRequests, TaskResourceRequests
rp = (ResourceProfileBuilder().require(ExecutorResourceRequests().cores(2).resource("gpu", 1))
      .require(TaskResourceRequests().cpus(1).resource("gpu", 1)).build)
rdd.withResources(rp).map(infer)      # only this stage gets GPU executors
```

The profile applies to the stage that computes the RDD. Cluster-side the request needs a manager that can start executors with different shapes: on 4.3.0 local mode refuses with "ResourceProfiles are only supported on YARN and Kubernetes and Standalone with dynamic allocation enabled", so the example is a snippet, not something you can run on a laptop. Executors are created per profile, and the scheduler keeps separate pending-task and idle accounting for each. DataFrame `mapInPandas` and `mapInArrow` accept a `profile` argument for the same purpose.

**Concurrent pipelined stage groups and pipelined shuffle (Spark 4.3).** The normal model runs a consumer stage only after every producer task has finished. That is what gives shuffle its fault tolerance (the files are on disk) and its latency (the whole producer has to finish first). For low-latency stateful streaming, Spark 4.3 adds a second kind of shuffle. In the 4.3.0 jars, `PipelinedShuffleDependency` marks a dependency whose consumer may read while the producer is running, `PipelinedShuffleManager` implements it, and `spark.shuffle.manager.incremental` selects the implementation (default `streaming`). Regular shuffles keep using `spark.shuffle.manager`; the two coexist in one JVM, routed by dependency type. The `DAGScheduler` then submits the producer and consumer stages as one **group**, co-scheduling both, and rows travel over network buffers with back-pressure (`spark.shuffle.streaming.writerMaxMemory`, `readerMaxMemory`, `networkBufferSize`).

[[fig:sched_pipelined]]

The trade-off is the loss of the on-disk safety net, plus a new failure mode: if the group does not fit in the free slots of its resource profile it can never make progress, so `spark.scheduler.pipelinedGroup.slotCheck.enabled` fails the job up front with `CONCURRENT_SCHEDULER_INSUFFICIENT_SLOT` instead of deadlocking. This is the machinery under stateful Real-Time Mode (`trigger(realTime=...)`; the minimum batch duration key is `spark.sql.streaming.realTimeMode.minBatchDuration`, 5 s by default). The streaming section covers the engine; here it matters that these stages are long-lived and occupy slots for the whole batch.

::: deeper
**Pool tree.** `Pool` implements `Schedulable`; leaves are `TaskSetManager`s. The comparator for FIFO orders by job id and then stage id; for FAIR it first favours schedulables below their `minShare`, then those with the smallest running-tasks-to-weight ratio. This is why a `minShare` pool gets cores quickly after a burst, and why weights only matter when the cluster is saturated.

> **Interview:** "A shared notebook server runs ten analysts' queries in one Spark application; one analyst's 2-hour scan starves everyone. What do you change?" Set `spark.scheduler.mode=FAIR`, give each user or workload class a pool with a `minShare` and weight in `spark.scheduler.allocation.file`, set the pool per request thread (using `InheritableThread` in PySpark), and add dynamic allocation limits. Say plainly that FAIR does not preempt running tasks, so a very long task still holds its core; for hard isolation use separate applications with YARN or Kubernetes quotas.
:::

::: check
?? What does `spark.scheduler.mode=FAIR` change and what does it not change?
It makes concurrent jobs of one application share freed cores through pools with weights and minimum shares instead of queueing in submission order. It does not preempt running tasks and does not isolate separate applications.

?? Why does a barrier stage fail or wait when the cluster is too small?
All of its tasks must run at the same time. If the cluster cannot hold them all concurrently the check fails the job, and on a busy cluster the stage waits until enough cores are free.

?? Why does Spark 4.3 need a second shuffle manager for Real-Time Mode?
A regular shuffle makes the consumer wait for every producer task to write its files. A pipelined shuffle lets rows stream between co-scheduled stages with back-pressure, which removes that wait but requires both stages to hold slots at once.
:::

::: resources
- Docs: [Job scheduling](https://spark.apache.org/docs/latest/job-scheduling.html) · FIFO, FAIR pools, `fairscheduler.xml`, concurrent jobs in PySpark
- Blog: [Spark Internals stories: Scheduling pools and fair sharing](https://vinodkc.github.io/sparklearning/scheduler/scheduling_pools_and_fair_sharing.html) · Vinod KC, how the pool tree orders task sets
- Docs: [Configuration: barrier execution mode](https://spark.apache.org/docs/latest/configuration.html#barrier-execution-mode) · barrier timeout and related settings
- Spec: [SPARK-24374: SPIP: Support Barrier Execution Mode](https://issues.apache.org/jira/browse/SPARK-24374) · why barrier stages exist
- Spec: [SPARK-27495: Support stage level resource configuration](https://issues.apache.org/jira/browse/SPARK-27495) · the SPIP behind resource profiles
:::

## Reading what Spark really ran

The UI is the ground truth, but it only helps if you know what to expect. This group covers two things that surprise people when they compare their code with the Jobs tab: how many jobs a line of code creates, and what happens to results when a task or a stage runs more than once.

### Hidden jobs, indeterminate stages and idempotent tasks

::: plain
A recipe step that says "toast the bread" may secretly start with "go and buy bread", and a waiter who is told twice to bring the same dish may bring two. Spark behaves the same way. One line of code can start several small jobs before the main one, and a task may legitimately run more than once, so everything inside a task must cope with being repeated.
:::

**One line, several jobs.** A job starts at every action, and the engine itself uses actions internally. Common sources of extra jobs:

- **Schema inference.** `read.csv` or `read.json` with `inferSchema` scans data to find the types. With a header the first job reads the header line (one task), a second job scans the data.
- **Range-partition sampling.** A global sort (`orderBy`, `sort`) needs range boundaries, so Spark first samples every input partition in its own job and then runs the real shuffle. `orderBy(...).show(n)` or `limit(n)` is planned as a top-n and skips the sampling.
- **Broadcast collection.** The small side of a broadcast join is collected to the driver by a job, then shipped to executors. A slow small side can look like a slow join; `spark.sql.broadcastTimeout` is 300 s.
- **Adaptive execution.** With AQE each shuffle query stage is materialised by its own job and then the final plan runs as another one, so one query shows several jobs.
- **`limit`, `take`, `show` and `first`.** They scan a few partitions first and scale up (`spark.sql.limit.scaleUpFactor`, 4) across rounds, each round a job.
- **`cache().count()`.** Materialising a cache is itself a job.
- **File listing.** Reading a path with many files (`spark.sql.sources.parallelPartitionDiscovery.threshold`, 32 paths) lists them in a Spark job.

You can count them yourself by giving each action a job group and asking the status tracker:

```python
def njobs(label, fn):
    sc.setJobGroup(label, label); fn()
    return len(sc.statusTracker().getJobIdsForGroup(label))
# CSV with header, inferSchema            -> 2 jobs (header line, then data scan)
# df.orderBy("id").collect()              -> 3 jobs with AQE on, 2 with AQE off (sample, sort)
# big.groupBy("g").count().collect()      -> 2 jobs with AQE on (map query stage, then result)
```

These counts were taken on Spark 4.3.0 in local mode; do not rely on a mental count, look at the Jobs tab and the SQL tab together.

> **Tip:** When one query is slow, sort the Jobs tab by duration and read each job's description. A 40 s "sample" job usually means the input is slow to read and is being read twice.

**Why retries can be dangerous.** Recovery rests on one assumption: recomputing a partition yields the same data. For most transformations it does. For some, it does not, and Spark classifies RDDs by `DeterministicLevel`:

| Level | Meaning | Example |
|---|---|---|
| `DETERMINATE` | same rows in the same order on every recompute | a file scan, `map` over a determinate parent |
| `UNORDERED` | same rows, order may differ | the output of a shuffle read (fetch order varies) |
| `INDETERMINATE` | the rows themselves may differ | `rand()`, a non-deterministic UDF, a source that changes |

[[fig:sched_indeterminate]]

Round-robin `repartition(n)` places each row by its position in the input. Normally harmless, but the figure shows the failure. Suppose the upstream stage is a shuffle (order unspecified) and one of its map tasks is retried after an executor is lost. The retry may emit the rows in another order. Reducer 0, which already finished, holds rows chosen by the first order; reducer 1, rerun now, receives rows chosen by the second. Some rows now exist twice and others nowhere, and nothing raises an error. This is SPARK-23207, reported against `Dataset.repartition`.

Spark answers in two layers.

1. **Make the order deterministic where it can.** For `DataFrame.repartition(n)` the planner sorts rows locally before the round-robin deal when `spark.sql.execution.sortBeforeRepartition` is true (the default). The sort costs CPU but removes the order dependency.
2. **Roll back what cannot be made deterministic.** The `DAGScheduler` marks a stage whose output is order-sensitive on an unordered or indeterminate parent, or non-deterministic itself, as **indeterminate**. When such a map stage must be retried after a fetch failure, Spark does not rerun only the missing tasks. It reruns *all* tasks of that stage and rolls back the stages that already consumed its output (`rollbackSucceedingStagesForQuery` in the 4.3.0 `DAGScheduler`). If a downstream result stage has already completed partitions, they cannot be undone: the job aborts instead of returning mixed results. The 4.3.0 scheduler also aborts a stage when a task with indeterminate results from an old attempt succeeds after the stage was rerun.

The practical consequences are mostly about cost. A fetch failure in an indeterminate stage is much more expensive than in a determinate one, and a job can fail with a message that it cannot roll back completed result stages and asks you to re-run the query. Avoid the cause instead: keep non-deterministic expressions (`rand()`, `uuid()`, `monotonically_increasing_id()` combined with repartition) away from stages that feed order-sensitive shuffles, give any custom random generator a fixed seed per partition, and checkpoint to reliable storage before a risky `repartition` in long jobs.

**Side effects inside tasks.** A task attempt can run again because it failed, because its stage was resubmitted, because a speculative copy started, or because the node was lost after it finished (map outputs are rerun). Four consequences follow.

- **File output** written through Spark's commit protocol is safe: attempts write to a temporary location and the `OutputCommitCoordinator` allows one attempt per partition to commit. Writing files yourself from inside a task bypasses this.
- **Calls to external systems** from `foreach`, `foreachPartition` or a UDF (HTTP calls, database inserts, queue messages) can happen several times. Make them idempotent: upsert by a business key, send with an idempotency key, or write to a staging area and publish in a single atomic step from the driver. Table formats such as Iceberg and Delta already do the latter through an atomic metadata commit (see the [lakehouse](index.html#lakehouse) section of the data engineering course).
- **Accumulators** updated inside transformations can be counted more than once when a stage reruns; only updates made inside actions are applied exactly once. Use them for diagnostics, not for logic.
- **Time and randomness** inside a task (`current_timestamp()` inside a UDF, `random.random()`) make results differ between attempts. Evaluate them once on the driver, or seed from the partition id.

> **Pitfall:** "It worked in testing" proves little. Duplicate side effects only appear when something fails or when speculation fires, which is exactly when your pipeline is already under stress.

::: deeper
**Why sorting is not always possible.** The local sort before round-robin needs sortable columns. For data containing types that cannot be ordered (maps, for example) Spark cannot sort, so the stage stays order-sensitive and relies on the rollback layer. The sort and the rollback are separate mechanisms: the sort covers `DataFrame.repartition`, the rollback also covers RDD code.

**Hash partitioning is safe.** `repartition(n, col)` and `groupBy` assign rows by a function of the values, so any order produces the same placement. Only position-based dealing (round-robin, `repartition(n)` without columns, `coalesce(n, shuffle=true)`) depends on order.

> **Interview:** "Why could a retried `repartition(10)` duplicate rows, and how does Spark prevent it?" Round-robin placement depends on row order within the input partition. If a retried upstream task emits rows in a different order, reducers that already completed and reducers that rerun disagree on who holds each row, so rows are duplicated or lost silently. Spark sorts rows before the round-robin (`spark.sql.execution.sortBeforeRepartition`) and marks order-sensitive stages indeterminate, rerunning all tasks of such a stage and its consumers on a fetch failure, or failing the job when completed results cannot be rolled back. Add the engineering rule: tasks must be idempotent because Spark is allowed to run them more than once.
:::

::: check
?? Why does `df.orderBy("x").collect()` start more than one job?
A global sort needs range boundaries, so Spark first samples the input in a separate job; with AQE the shuffle query stage is also materialised as its own job before the final plan runs.

?? What goes wrong when a retried upstream task emits rows in a different order before a round-robin `repartition`?
Reducers that finished earlier and reducers that rerun now receive rows assigned by different orders, so some rows are duplicated and others lost, without any error. Spark sorts first and reruns whole indeterminate stages to avoid it.

?? A `foreachPartition` inserts rows into a database. Why can it create duplicates even if no task "fails"?
Speculative copies, stage resubmissions and map tasks rerun after an executor loss all execute the same partition again. The insert must be idempotent (keyed upsert or atomic publish).
:::

::: resources
- Spec: [SPARK-23207](https://issues.apache.org/jira/browse/SPARK-23207) · repartition correctness bug
- Blog: [Spark Internals stories: How Spark survives failure](https://vinodkc.github.io/sparklearning/fault-tolerance/lineage_and_fault_tolerance.html) · Vinod KC, lineage, retries and recomputation
- Spec: [SPARK-4879](https://issues.apache.org/jira/browse/SPARK-4879) · missing output partitions with speculative execution, the bug the `OutputCommitCoordinator` was added to fix
- Docs: [Accumulators in the RDD programming guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html#accumulators) · exactly-once only inside actions
- Repo: [RDD.scala, DeterministicLevel](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/rdd/RDD.scala) · where determinism is declared
:::

## Executors and tasks

Everything above ends in a message that tells an executor to run a task. This group looks at the receiving side: what happens inside an executor for each task, how results and blocks travel back, how the driver knows an executor is alive, and how an application grows and shrinks its pool of executors without losing data.

### Inside an executor: task lifecycle, results, blocks and heartbeats

::: plain
An executor is a worker with a workbench (memory), a locker (disk) and a phone line to the manager (the driver). A task arrives as a sealed instruction pack. The worker unpacks it, does the job, packs the result, and phones in a report. Every few seconds the worker also sends "still here, and here is what I am doing". If the manager hears nothing for two minutes, the worker is declared gone.
:::

**One task, step by step.** The `CoarseGrainedExecutorBackend` receives `LaunchTask`, deserializes the `TaskDescription` and hands it to `Executor.launchTask`, which runs a **`TaskRunner`** on a thread of the executor pool (named like `Executor task launch worker for task 12`). The runner:

1. Updates dependencies: downloads any new files or jars added with `addFile` or `addJar`.
2. Deserializes the task. The task binary (the serialized RDD graph and function) is fetched once through the broadcast mechanism and cached, then deserialized for each task. Its cost is the *executor deserialize time* in the UI.
3. Calls `task.run`, which sets up the `TaskContext`, the memory manager and metrics, then `runTask`: iterate the pipelined RDDs and write shuffle output (`ShuffleMapTask`) or evaluate the action's function (`ResultTask`). This is *executor run time*.
4. Serializes the result with its metrics and accumulator updates (*result serialization time*) and chooses how to return it.
5. Sends `StatusUpdate(taskId, FINISHED, bytes)` to the driver. The driver's `TaskResultGetter` decodes it, informs `TaskSetManager` and, through it, the `DAGScheduler`.

For Python UDFs the run step also feeds a Python worker through a socket, covered in the PySpark runtime section.

**How results come back.** A map task's result is only a small `MapStatus`; the data stays in shuffle files. A result task may return real data (collect, `take`). The executor picks one of three paths by size:

| Result size | Path |
|---|---|
| up to `spark.task.maxDirectResultSize` (1 MiB default, capped by `spark.rpc.message.maxSize`, 128 MiB) | sent inside the status update (`DirectTaskResult`) |
| larger | stored in the executor's block manager as a `taskresult_N` block, only its size is sent (`IndirectTaskResult`), and the driver fetches it |
| larger than `spark.driver.maxResultSize` | not stored; the driver rejects it and aborts the job |

The total across all tasks of one action is limited by **`spark.driver.maxResultSize`** (1g by default, 0 means unlimited). The driver adds each result's size as it arrives and aborts the job with "Total size of serialized results of N tasks is bigger than spark.driver.maxResultSize". This is a safety fence for the driver heap, since collecting 5 GB of serialized rows would also need that much driver memory on top of Python or Pandas copies. Raising the limit without raising `spark.driver.memory` just turns a clear error into a driver out-of-memory crash. Usually the right fix is not to collect at all: write to storage, aggregate first, or use `toLocalIterator`.

**The block manager.** Each executor and the driver run a **`BlockManager`**, the single storage layer for blocks held in memory or on disk. Block IDs show what a block is:

| Block ID | Content |
|---|---|
| `rdd_<rddId>_<partition>` | a cached or persisted partition |
| `shuffle_<shuffleId>_<mapId>_<reduceId>` | a shuffle block (stored as one `.data` file plus `.index` per map task) |
| `broadcast_<id>` and `broadcast_<id>_piece<n>` | a broadcast variable and its pieces |
| `taskresult_<taskId>` | a large task result |

The driver's **`BlockManagerMaster`** (backed by `BlockManagerMasterEndpoint`) holds the directory: which executor has which block and how much memory and disk each manager reports. Executors ask it where a block lives, report new blocks (cached RDD partitions, broadcasts) and ask it to delete blocks. Cleaning is driven by the `ContextCleaner`, which deletes shuffle files, broadcasts and cached data after their driver-side objects are garbage collected.

**Heartbeats.** Every `spark.executor.heartbeatInterval` (10 s) a heartbeat thread in each executor sends the driver's `HeartbeatReceiver` a message with the metrics of running tasks and the executor's `BlockManagerId`. The receiver records the time. A check runs every `spark.network.timeoutInterval` (60 s): an executor silent for more than `spark.network.timeout` (120 s) is declared lost ("Executor heartbeat timed out after N ms"), its tasks are rescheduled, and its shuffle outputs are removed from the tracker so that parents are rerun when needed. The interval must be much smaller than the timeout.

> **Pitfall:** A long full GC or a thrashing node stops the heartbeat thread as well. The driver declares a perfectly healthy but frozen executor dead, the executor then comes back and is told to re-register, and the stage retries. The cure is memory and GC tuning (see the memory section), not a longer timeout.

> **Tip:** The Executors tab shows GC time per executor. The UI highlights executors whose GC time is a large share of task time.

::: deeper
**Metrics you can trust.** The task table breaks time into scheduler delay (time between the driver deciding and the executor starting), deserialization, run time (including shuffle read wait and spill), GC time, result serialization and getting-result time. A task with large scheduler delay and short run time points to scheduling overhead; large "getting result" time points to big results fetched over `IndirectTaskResult`.

**Killing tasks.** When a speculative copy loses or a stage is cancelled the executor interrupts the task thread. User code that swallows `InterruptedException` or sits in a native call keeps running as a zombie, holding a core. `spark.task.reaper.enabled` (default false) turns on a monitor that logs, and optionally kills the executor (`spark.task.reaper.killTimeout`), if a killed task does not stop.

> **Interview:** "A job fails with 'Total size of serialized results is bigger than spark.driver.maxResultSize'. Should you raise it?" Not blindly. The limit protects the driver's heap from collecting more than it can hold, and serialized results are copied again when they become Python objects. First ask why that much data reaches the driver: replace `collect` with a write, aggregate before collecting, use `toLocalIterator`, or limit the output. Raise the setting only with a matching increase of `spark.driver.memory` and a known upper bound for the result.
:::

::: check
?? Where does a large task result go when it exceeds `spark.task.maxDirectResultSize`?
Into the executor's block manager as a `taskresult` block. Only its size travels in the status update, and the driver fetches the block.

?? Who tracks which executor holds which block?
The driver's `BlockManagerMaster` (the `BlockManagerMasterEndpoint`), updated by each executor's `BlockManager`.

?? An executor was healthy but is reported lost with "heartbeat timed out". What is the likely cause and the fix?
A long GC pause or overloaded node stopped its heartbeats for longer than `spark.network.timeout` (120 s). Fix the memory pressure and GC; raising the timeout only delays detection.
:::

::: resources
- Docs: [The Internals of Spark Core: TaskRunner](https://books.japila.pl/apache-spark-internals/executor/TaskRunner/) · the run path in the executor
- Docs: [The Internals of Apache Spark](https://books.japila.pl/apache-spark-internals/) · Jacek Laskowski, executor, storage and scheduler chapters
- Docs: [The Internals of Spark Core: BlockManager](https://books.japila.pl/apache-spark-internals/storage/BlockManager/) · block IDs, storage and master endpoint
- Docs: [Configuration: execution behavior](https://spark.apache.org/docs/latest/configuration.html#execution-behavior) · heartbeat, `spark.task.*`, result-size settings
- Repo: [Executor.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/executor/Executor.scala) · `TaskRunner.run` and result handling
:::

### Dynamic allocation and graceful decommissioning

::: plain
A restaurant that only ever has ten cooks wastes money at 3 pm and queues customers at 8 pm. Dynamic allocation hires extra cooks when orders pile up and sends idle ones home. The catch is that a cook who leaves takes their prepared ingredients (shuffle files and cached data) with them, so Spark either keeps the cooks who still hold needed ingredients, or lets leaving cooks hand their ingredients over first.
:::

With `spark.dynamicAllocation.enabled=true` the driver's `ExecutorAllocationManager` runs a loop (every 100 ms) that compares the number of executors it wants with the number it has.

**Scaling up.** The target is the number of executors needed to run all running plus pending tasks at once: `ceil(tasks / slots per executor)`, multiplied by `spark.dynamicAllocation.executorAllocationRatio` (1; use 0.5 or lower when stages have many very short tasks and full parallelism would over-request). When tasks have been pending for `spark.dynamicAllocation.schedulerBacklogTimeout` (1 s), the manager asks the cluster manager for more; it repeats every `sustainedSchedulerBacklogTimeout` (the same 1 s) while a backlog remains, each round asking for exponentially more (1, 2, 4, 8, ...), up to `spark.dynamicAllocation.maxExecutors` (infinity). The ramp is slow on purpose: stages that need only a few extra executors should not trigger a flood. `minExecutors` (0) is the floor; `initialExecutors` (defaults to the minimum) is the starting size, and starting at a realistic size avoids a slow first stage.

**Scaling down.** An executor with no running tasks for `spark.dynamicAllocation.executorIdleTimeout` (60 s) is a removal candidate. Two kinds of state change the answer.

- **Cached blocks.** `spark.dynamicAllocation.cachedExecutorIdleTimeout` defaults to infinity, so executors holding cached partitions are never removed. If you set a finite value, cached data on those executors is lost and recomputed from lineage later.
- **Shuffle files.** Shuffle output lives on the executor's disk, and reducers of later stages fetch it from there. Removing the executor would force the map stage to rerun. Spark offers four ways around this: an **external shuffle service** (`spark.shuffle.service.enabled`, run by the NodeManager on YARN) serves the files after the executor is gone; **shuffle tracking** (`spark.dynamicAllocation.shuffleTracking.enabled`, true by default) keeps an executor alive while the driver still considers its shuffles in use, and does not need a service, which is why dynamic allocation works out of the box on Kubernetes; **decommissioning with shuffle block migration** copies the blocks before exit; and an experimental reliable-storage shuffle plugin avoids local files altogether. The shuffle section covers the service.

[[fig:sched_dynalloc]]

> **Pitfall:** Shuffle tracking releases an executor only when the shuffle has been garbage collected on the driver, which needs the driver to drop its references to the DataFrame. A long-lived notebook variable or a big cached lineage can pin many executors indefinitely. `spark.dynamicAllocation.shuffleTracking.timeout` defaults to infinity; set a finite value if executors seem stuck after the work is done, accepting that old shuffle data is then recomputed if needed.

**Graceful decommissioning.** Executors also disappear when Spark did not choose it: a spot or preemptible node is reclaimed, a node is drained for maintenance, or dynamic allocation scales down. With `spark.decommission.enabled=true` the executor is told to leave, stops taking tasks, and migrates its blocks to other executors before exit, controlled by `spark.storage.decommission.enabled`, `spark.storage.decommission.shuffleBlocks.enabled` and `spark.storage.decommission.rddBlocks.enabled`. A `spark.storage.decommission.fallbackStorage.path` (for example an S3-compatible bucket such as MinIO) receives blocks that no peer can take, and is not cleaned by Spark unless `spark.storage.decommission.fallbackStorage.cleanUp` is true (default false), so use a lifecycle rule or TTL otherwise. `spark.executor.decommission.killInterval` and `forceKillTimeout` tell the executor how long it really has. `spark.stage.ignoreDecommissionFetchFailure` (true) stops fetch failures caused by a decommission from counting toward `spark.stage.maxConsecutiveAttempts`.

```properties
spark.dynamicAllocation.enabled=true
spark.dynamicAllocation.minExecutors=2
spark.dynamicAllocation.maxExecutors=100
spark.dynamicAllocation.executorIdleTimeout=60s
spark.decommission.enabled=true
spark.storage.decommission.enabled=true
spark.storage.decommission.shuffleBlocks.enabled=true
spark.storage.decommission.rddBlocks.enabled=true
```

On Google Cloud the managed equivalents are Dataproc autoscaling policies and, for batch work, Dataproc Serverless, which handle this scaling for you.

::: deeper
**Why the first stage can be slow.** With `initialExecutors` at 0, the first stage starts on whatever executors have registered, and the ramp 1, 2, 4, 8 takes seconds per round. For short pipelines (minutes) set `minExecutors` or `initialExecutors` to the size the first stage needs. The `spark.scheduler.minRegisteredResourcesRatio` wait applies on top.

**ExecutorMonitor.** It listens to scheduler events and tracks each executor's tasks, cached blocks and shuffles in use, and so decides whether an executor is idle, "cached idle" or "shuffle busy". A decision to remove is sent to the cluster manager with a kill request, or with a decommission request when decommissioning is enabled.

> **Interview:** "Your Kubernetes jobs lose executors on spot nodes and finish hours later than on stable nodes. What do you do?" Turn on dynamic allocation with shuffle tracking (default), enable `spark.decommission.enabled` plus block migration so a reclaimed node moves its shuffle and cached blocks to peers during the notice period, set a fallback storage path on object storage for blocks with no home, keep executors small enough that migration fits in the notice window, and for the heaviest shuffles consider a remote shuffle service so executors hold no shuffle state at all. Confirm in the UI by checking that stage retries and recomputed tasks drop.
:::

::: check
?? Why does dynamic allocation need an external shuffle service or shuffle tracking?
Removing an executor deletes the shuffle files it holds, so reducers would fail to fetch them. The service keeps serving the files, and tracking keeps the executor alive while its shuffles are still in use.

?? What is the default `cachedExecutorIdleTimeout` and what does that imply?
Infinity: executors holding cached blocks are never removed by idleness, so cached data pins executors until it is unpersisted.

?? How does graceful decommissioning differ from killing an executor?
The executor stops accepting tasks and migrates its shuffle and cached blocks to other executors (or fallback storage) before it exits, so nothing has to be recomputed.
:::

::: resources
- Docs: [Dynamic resource allocation](https://spark.apache.org/docs/latest/job-scheduling.html#dynamic-resource-allocation) · request and remove policies, shuffle handling, graceful decommission
- Docs: [The Internals of Spark Core: ExecutorAllocationManager](https://books.japila.pl/apache-spark-internals/dynamic-allocation/ExecutorAllocationManager/) · the scheduling loop and target calculation
- Spec: [SPARK-20624: Add better handling for node shutdown](https://issues.apache.org/jira/browse/SPARK-20624) · the umbrella issue behind decommissioning
- Docs: [Configuration: dynamic allocation](https://spark.apache.org/docs/latest/configuration.html#dynamic-allocation) · every `spark.dynamicAllocation.*` key with defaults
- Docs: [Running Spark on Kubernetes: dynamic allocation](https://spark.apache.org/docs/latest/running-on-kubernetes.html#dynamic-resource-allocation-and-external-shuffle-service) · shuffle tracking on Kubernetes
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Who cuts a job into stages? | `DAGScheduler`, at every `ShuffleDependency`; last stage is the `ResultStage` |
| What does a stage become? | A `TaskSet` with one task per missing partition, managed by a `TaskSetManager` |
| What owns executors and free cores? | `SchedulerBackend` (`CoarseGrainedSchedulerBackend` on YARN, Kubernetes, standalone) |
| Locality levels | `PROCESS_LOCAL`, `NODE_LOCAL`, `NO_PREF`, `RACK_LOCAL`, `ANY`; wait `spark.locality.wait` 3 s per level |
| Task retries | `spark.task.maxFailures` 4 (1 in plain local mode); the first attempt's exception is the cause |
| Stage retries | Fetch failure reruns missing map tasks; `spark.stage.maxConsecutiveAttempts` 4 |
| Exclusion | `spark.excludeOnFailure.enabled` false; timeout 1h |
| Speculation | `spark.speculation` false; quantile 0.9, multiplier 3, interval 100ms, minTaskRuntime 100ms |
| Speculation limits | Helps bad nodes, not skew; never applied to barrier stages |
| Scheduling inside an app | `spark.scheduler.mode` FIFO (default) or FAIR; pool via `spark.scheduler.pool` local property |
| Pool settings | `schedulingMode`, `weight` (1), `minShare` (0) in `spark.scheduler.allocation.file` |
| Barrier mode | `rdd.barrier()`, `BarrierTaskContext.barrier()`; all tasks start together, restart together |
| Stage-level scheduling | `ResourceProfile` and `withResources`; needs YARN, Kubernetes or standalone with dynamic allocation |
| Pipelined shuffle (4.3) | `spark.shuffle.manager.incremental` (`streaming`), co-scheduled groups, slot check |
| Round-robin repartition safety | `spark.sql.execution.sortBeforeRepartition` true; indeterminate stages rerun whole |
| Task result paths | Inline up to `spark.task.maxDirectResultSize` (1 MiB), else block manager; total capped by `spark.driver.maxResultSize` (1g) |
| Liveness | Heartbeat `spark.executor.heartbeatInterval` 10s; lost after `spark.network.timeout` 120s |
| Dynamic allocation | Backlog 1s, doubling rounds, idle 60s, `cachedExecutorIdleTimeout` infinity, shuffle tracking true |
| Decommissioning | `spark.decommission.enabled` false; block migration keys; `fallbackStorage.path` |

### Practice

::: try
**1. Count the jobs.** For `df = spark.read.option("header", True).option("inferSchema", True).csv(path)` followed by `df.orderBy("x").collect()`, predict the number of jobs with AQE on and off, then verify with job groups. Say what each job does.
:::

?? Answer to 1
The read runs two jobs (header line, then the type-inference scan). The sort then runs a sampling job for range boundaries and the sort itself: with AQE off that is two more (four in total); with AQE on the shuffle query stage is materialised separately, so expect one more. Check with `sc.setJobGroup` and `sc.statusTracker().getJobIdsForGroup`, and read the stage names in the UI.

::: try
**2. Pick the scheduler setting.** A shared notebook application serves ten analysts. One analyst's large scan blocks everyone's small queries. A second application job does `foreachPartition` HTTP posts to an API and sometimes creates duplicates. Name the setting or change for each.
:::

?? Answer to 2
For the first, `spark.scheduler.mode=FAIR` with a pool per analyst or workload class (weights, `minShare`) and the pool set per request thread, using `InheritableThread` in PySpark. For the second, the posts are repeated by retries or speculation; make them idempotent (idempotency key or keyed upsert) and do not rely on turning speculation off.

::: try
**3. Production incident.** On Kubernetes a nightly job fails with "Executor heartbeat timed out after 132000 ms" in the middle of a wide aggregation, then retries the stage and sometimes aborts after four stage attempts. Executors have 4 cores and 8 GB. Write the investigation.
:::

?? A solution to 3
Check the Executors tab and the lost executor's log for GC time and the last messages before silence; look at `kubectl describe pod` for OOMKilled (exit 137). A frozen JVM (long full GC) misses heartbeats, and an OOM-killed pod loses its shuffle files, which causes the fetch failures and stage retries. Fix the cause: look for skew and spill in the slow stage, raise `spark.executor.memoryOverhead`, use fewer cores per executor or smaller partitions, and keep `spark.executor.heartbeatInterval` at 10s with the default timeout rather than inflating it. If pods are being reclaimed instead, enable shuffle tracking and decommissioning.

::: try
**4. Design dynamic allocation.** A YARN cluster runs short interactive jobs (seconds) and nightly batches (hours) in one queue. Pick settings for each and explain the risk of each choice.
:::

?? A solution to 4
Interactive: enable dynamic allocation with an external shuffle service, `minExecutors` at the size one typical query needs, a lower `executorAllocationRatio` (for example 0.5) when tasks are very short, and an idle timeout of 60 s or less so the queue is freed. Batch: a larger `maxExecutors`, `initialExecutors` close to the first stage's needs, and a longer idle timeout. Risks: too low a minimum makes every query pay the ramp-up; unlimited `maxExecutors` lets one job drain the queue; cached tables keep their executors forever with the default `cachedExecutorIdleTimeout`, so unpersist or set it deliberately.

### What comes next

You now know how work is cut, placed, retried and scaled. The next section, [Catalyst optimizer and query planning](#catalyst), goes back up the stack to explain how a DataFrame or SQL query becomes the physical plan whose RDD graph the schedulers have been running here.
