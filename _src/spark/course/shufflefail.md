This section is for engineers who can run a Spark job on YARN or Kubernetes and now have to explain why one died at 3 a.m. It assumes [Shuffle](#shuffle) (map outputs, the `MapOutputTracker`, the fetch path and the shuffle services, which this section does not repeat), [Execution model and scheduling](#sched) (stages, task sets and retries) and [Out-of-memory failures](#oom) (why executors get killed). Senior interviews like this topic because the error you see is almost never the error that matters: the text says "fetch failed", the cause is a dead executor, and the cause of that is memory, a disk, a spot reclaim or a bad node.

**What you will be able to do afterwards**

- Read a failed job backwards: from the final `Job aborted` message to the first executor loss, and from there to the platform event or the memory problem behind it.
- Explain exactly how the `DAGScheduler` reacts to a fetch failure, which counters it increments, which limits end the job, and why `spark.task.maxFailures` is not the limit that usually matters.
- Choose between the external shuffle service, shuffle tracking, graceful decommissioning with block migration, and a remote shuffle service, for YARN, Kubernetes and spot capacity.
- Tune the retry, timeout, exclusion and local-disk settings that are worth touching, and refuse the ones that only hide the problem.

**The mental model.** Spark keeps two kinds of state that can disappear: **tasks** (cheap, recomputed from their input) and **shuffle files** (written to the local disk of an executor and needed later by another stage). Losing a task costs one retry. Losing shuffle files costs a re-run of the map tasks that wrote them, which can be a large part of an earlier stage, and the reduce stage that noticed the loss has to start again. So every failure in this section follows the same three beats: *something removes an executor, its shuffle files vanish with it, and the next stage trips over the hole*. The fixes are the same three beats in reverse: stop the executor dying, keep the files alive when it does, and make the retry cheap or bounded.

[[fig:failureChain]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Reading a failure backwards

Most failure reports start with the loudest line in the log, which is usually the last one. The two topics below teach you to ignore it. The first gives the vocabulary: the error messages, the order in which they appear and what each one proves. The second goes one link earlier in the chain, to the executor loss itself, and shows how to find out who or what removed the executor.

### The failure chain and its error messages

::: plain
Think of a relay race in which the runner who drops the baton is rarely the one who gets blamed. The reduce task that says "I cannot find my data" is the runner who saw the baton missing. The runner who dropped it, the executor that died, left the track earlier. The skill is to walk back along the track until you find the first runner who left.
:::

**What it is.** A shuffle failure is a *symptom* reported by a reduce task. The reduce task asks another executor (or a shuffle service) for a block, and the answer is a connection error, a timeout or "this block is not here". Spark wraps that in `FetchFailedException`. The cause is almost always something that happened to the *serving* side earlier.

A typical chain, in the order the events happen:

1. A task uses too much memory, or the platform reclaims a spot node, or a local disk fills up.
2. The executor process dies: Spark logs `ExecutorLostFailure`, YARN or Kubernetes reports a container exit code such as 137 or 143.
3. The shuffle files on that executor's local disk are gone for good, unless a shuffle service, a migrated copy or a remote shuffle service holds them.
4. A reduce task that needs those files fails with `FetchFailedException`, or with `MetadataFetchFailedException: Missing an output location for shuffle N` when the driver already knows the output is gone.
5. The `DAGScheduler` recomputes the lost map tasks and retries the reduce stage (the section "How Spark recovers" below explains how). If the cause is still there, step 1 repeats, until a limit is reached and the job aborts with `Job aborted due to stage failure`.

So when a job fails with fetch failures, look **earlier** in the timeline for executor losses and read their reasons.

[[fig:shufflefail_timeline]]

**The messages, and what each one proves.**

| Message | What it proves | Where to look next |
|---|---|---|
| `FetchFailedException: Failed to connect to host:port` | The serving executor or shuffle service was unreachable when the reduce task asked | Executors tab and driver log: when did that executor leave, and why? |
| `MetadataFetchFailedException: Missing an output location for shuffle N` | The driver's map-output registry has no entry for a map partition, so there was nothing to ask for | The same: an executor was removed and its outputs were unregistered |
| `ExecutorLostFailure (executor N exited caused by one of the running tasks)` | The executor ended while this task ran, and the scheduler judged the task responsible | The executor's last log lines, the container exit code and the YARN or pod events |
| `ExecutorLostFailure ... Reason: Executor decommission`, `Container ... was preempted`, `Container marked as failed` | The platform removed the executor | Spot reclaim, preemption, autoscaler scale-down, node drain |
| `Connection reset by peer`, `Connection timed out`, `Failed to connect to host` | A TCP-level failure, usually because the peer died or stopped responding, sometimes a long GC pause | The peer's logs around the same second |
| `java.io.IOException: No space left on device` | The local directories that hold shuffle and spill files are full | Disk usage per node, `spark.local.dir`, skewed spill |
| `Stage cancelled because SparkContext was shut down` | The driver is stopping (it was told to, or it died) | The first error in the driver log, not this line |
| `Job aborted due to stage failure: Task N in stage M failed 4 times` | One task failed `spark.task.maxFailures` times | The error of the first failed attempt, which is the real one |

> **Pitfall:** Searching the log for the last exception finds the abort message, which is the most generic line in the file. Find the **first** `ExecutorLostFailure`, `OutOfMemoryError` or `No space left on device`, then read upwards from there.

**Two messages that mislead.** `Stage cancelled because SparkContext was shut down` reads like a cause but is only an effect: something stopped the driver (an explicit `spark.stop()` in a `finally` block after an earlier exception, the driver's own OOM, a killed application master, a timeout in the scheduler that submitted the job). Likewise `failed 4 times` suggests four independent failures, while in practice it is usually the same deterministic error four times, such as a bad record, a missing file or an OOM on the same large partition. On Spark 4.3.0 a Python worker error in an RDD `map` reaches the driver as a `PythonException` that carries the worker traceback, so the Python line that raised is at the bottom of the text; the `Job aborted ... failed 4 times` wording is in the driver log and the Spark UI failure reason.

**A worked diagnosis.**

> **Example:** An illustrative case. A nightly join fails after three hours with `FetchFailedException` in stage 14. The Executors tab shows 11 executors lost, all with exit code 137. The stage page of the map stage (13) shows peak execution memory near the limit and huge spill on a handful of tasks, and a key count shows that `customer_id = -1` holds 31% of the rows. Root cause: skewed placeholder keys overloaded a few executors until the kernel killed them, and the shuffle output of those executors went with them. Fix: route the `-1` rows around the join (they never match anything), let AQE handle skew for the rest, and raise overhead for the pandas step. The job now finishes in 50 minutes. The fetch failures were never the problem to fix.

::: deeper
**Where the exceptions are raised.** `FetchFailedException` is created in `ShuffleBlockFetcherIterator` when a remote fetch fails after the transport layer's own retries are exhausted, when a block is corrupt, or when the iterator cannot find the block on a local read. It travels inside the task result as a `FetchFailed` task end reason, not as an ordinary exception, so the `TaskSetManager` handles it differently from user errors (see the next group). `MetadataFetchFailedException` is thrown by `MapOutputTracker.getMapSizesByExecutorId` on the reduce task when the driver's status for some map partition is empty, which is what happens after the driver has removed the outputs of a lost executor but before the map task has been re-run. Both end in the same reaction on the driver.

**Ordering evidence.** The reliable timeline lives in three places: the driver log (`ExecutorLostFailure`, `Lost executor N on host`, `Removing executor`), the Spark UI Executors tab (removed executors keep their "Removed" row and reason), and the cluster manager (`yarn logs -applicationId`, `kubectl describe pod`, `kubectl get events`). Compare timestamps: if the cluster manager shows the kill *before* the first fetch failure, the chain is confirmed.

**What the exit code tells you.** 137 is `128 + 9`, SIGKILL: the kernel OOM killer, YARN enforcing its physical-memory limit, or the kubelet's `OOMKilled`. 143 is `128 + 15`, SIGTERM: someone asked the process to stop, which is normal for dynamic-allocation scale-down, preemption or a deliberate decommission. Spark's own exit codes are 50 for an uncaught exception and 52 for a JVM `OutOfMemoryError` (`SparkExitCode`), which means the heap was exhausted rather than the container. Treat 143 as "who asked?" and 137 as "who ran out of what?".

> **Interview:** "A job fails with `FetchFailedException`. Walk me through it." Model answer: A fetch failure is reported by the *reader*, so I first find out why the *server* of that block went away. I take the timestamp of the first fetch failure and look for the earliest executor loss in the driver log and the cluster manager events, and read its reason: exit code 137 or `OOMKilled` means memory (then I follow the OOM playbook: skew, partitions, overhead, Python memory), 143 or "decommission" means the platform removed it (then I make shuffle data survive or the capacity stable), and `No space left on device` means local disk. Only after that do I consider transient network settings. I also check whether the retries are converging or repeating the same death, because repeated identical failures mean the cause is deterministic.
:::

::: check
?? You see `FetchFailedException`. What do you look for next?
Earlier executor losses and their reasons (exit codes, OOM, decommission, preemption). A fetch failure is usually a symptom of a lost executor, so the cause is in the timeline before it.

?? Why is `Job aborted due to stage failure: Task N in stage M failed 4 times` a poor place to start debugging?
It is the final, generic abort. The real cause is in the error of the first failed attempt, and four identical failures often mean one deterministic problem such as a skewed partition or a bad record.

?? What does exit code 137 suggest, and what does 143 suggest?
137 is SIGKILL, typically the OOM killer or a container limit enforced by YARN or the kubelet, so a memory problem. 143 is SIGTERM, a requested stop such as scale-down, preemption or decommission.
:::

::: resources
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · the official reference for `spark.shuffle.*` and `spark.reducer.*` settings
- Docs: [Configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.task.maxFailures`, `spark.stage.maxConsecutiveAttempts` and the exclusion settings
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · Executors tab, event logs and the REST API for finding the first lost executor
- Repo: [ShuffleBlockFetcherIterator.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/storage/ShuffleBlockFetcherIterator.scala) · where `FetchFailedException` is raised on the reduce side
- Book: [The Internals of Apache Spark, DAGScheduler](https://books.japila.pl/apache-spark-internals/scheduler/DAGScheduler/) · how fetch failures are handled on the driver
:::

### Executor loss: who removed it, and why

::: plain
When a worker vanishes from a factory floor you ask three questions: did the machine break (it crashed on its own), did the supervisor send it home (the platform removed it), or did it stop answering the phone (it was alive but unreachable)? The answers lead to completely different repairs, so you must not guess.
:::

**What it is.** The driver learns that an executor is gone in one of four ways, and each leaves a different fingerprint.

| How the driver notices | Typical cause | Fingerprint |
|---|---|---|
| The cluster manager reports the container or pod ended | Memory limit exceeded, node lost, preemption, scale-down | Exit code 137 or 143; `Container killed by YARN for exceeding physical memory limits`; pod `OOMKilled` or `Evicted` |
| The RPC connection to the executor drops | Executor JVM crashed or exited | `Executor self-exiting`, `Remote RPC client disassociated`, last log lines of the executor |
| No heartbeat within `spark.network.timeout` (default 120 s) | Long GC pause, swapped-out process, network partition, saturated CPU | `ExecutorLostFailure ... Reason: Executor heartbeat timed out after N ms` |
| The executor decommissions on request | Spot reclaim, node drain, dynamic-allocation or autoscaler decision | `Executor decommission`, `ExecutorDecommissionInfo` in the log |

Executors send a heartbeat to the driver every `spark.executor.heartbeatInterval` (10 s) with task metrics. The driver expires an executor that has been silent for `spark.network.timeout` (120 s by default). A GC pause longer than that, or a process starved by its cgroup CPU limit, therefore looks to the driver exactly like a dead executor: the executor is removed, its running tasks are rescheduled and its shuffle output is unregistered, even though the JVM may come back a minute later and find nobody talking to it.

**Why the distinction matters: what counts as a failure.** The `TaskSetManager` keeps a failure counter per task, and a task that reaches `spark.task.maxFailures` (default 4) aborts the stage and the job. Not every lost task increments it. An `ExecutorLostFailure` carries a flag saying whether the application itself caused the exit: when the platform or Spark took the executor away on purpose (preemption, decommission), the loss is *not* counted against the task. When the task is the likely culprit (memory kill, JVM crash), it is. This is why a cluster that merely scales down never aborts jobs by retries, while a task that kills its executor four times does.

**Spot and preemptible nodes.** A reclaimed node removes every executor on it at once, together with all their shuffle files, and typically after a short warning (about two minutes on common cloud providers) or none. The warning is precious only if Spark can use it: with graceful decommissioning enabled, executors copy their blocks to peers during the warning window (see "Keeping shuffle data alive"). Without it, the stage retry machinery pays the full price: re-running map tasks whose input may itself need recomputation if earlier shuffle outputs were lost too.

**Disk full as an executor loss.** `No space left on device` on a local disk shows up in two ways. Spark's shuffle writer throws `IOException` and the task fails (counted, so four of them abort the stage), or the node's disk pressure makes the kubelet evict the pod, which is a platform removal. In both cases the files in the executor's local directories are suspect. Local directories come from `spark.local.dir` on standalone, from the NodeManager's local dirs on YARN (which override `spark.local.dir`), and from volumes on Kubernetes: the default is an `emptyDir` on the node's ephemeral storage, so a pod that writes too much shuffle data is evicted when it exceeds its ephemeral-storage limit. Remedies: mount fast, large volumes (NVMe or a PVC), several directories so that I/O spreads, shrink data before the shuffle (filter and project early, partial aggregation), and fix skew that puts all the spill on one executor.

> **Tip:** Shuffle files stay on disk until the driver's `ContextCleaner` removes them after the `ShuffleDependency` is garbage-collected, or the application ends. A long-lived session that keeps references to old DataFrames (a notebook, a service) fills local disks even though no job is running. Drop references, or call `spark.catalog.clearCache()` for cached data, and watch the disk in long sessions.

::: deeper
**Unregistering is per executor or per host.** When the driver loses an executor it removes that executor's map outputs from the `MapOutputTrackerMaster` (the epoch counter increments so that executors drop their stale cached locations). With an external shuffle service, the files may still be readable even though the executor is gone, so on a fetch failure Spark can remove outputs for the whole host if `spark.files.fetchFailure.unRegisterOutputOnHost` is `true` (default `false`). Leave it off unless a host's shuffle service is really dying, because it forces far more recomputation.

**Zombie executors and long GC.** A heartbeat timeout does not kill the process. If the JVM was only paused, it may later try to report results of tasks the driver has already rescheduled. The driver ignores those results, which is why you sometimes see duplicate attempts of the same task in the logs. If this pattern repeats, treat it as a memory problem (a heap too large for G1's pause goals, or too small and thrashing) rather than raising the timeout; see [Garbage collection and memory tuning](#gc).

**Kubernetes specifics.** Executor pods are `Pod` objects owned by the driver. A pod deleted by the autoscaler, a drain or a spot reclaim goes through `Terminating` with a grace period (`spark.kubernetes.executor.terminationGracePeriodSeconds` exists for this), and `spark.kubernetes.executor.deleteOnTermination` controls whether finished pods are kept for debugging. Keep failed pods around while debugging (`kubectl describe pod` shows `OOMKilled`, `Evicted` and the last state) and clean them up afterwards.

> **Interview:** "Why did an executor disappear but tasks did not fail four times?" Model answer: Because the loss was not attributed to the task. The scheduler distinguishes losses caused by the application (a task that exhausts memory or crashes the JVM) from losses caused by the platform (preemption, decommission, scale-down). Only the first kind counts toward `spark.task.maxFailures`. A fetch failure is also not counted as a task failure; it feeds the stage-attempt counter instead, which is why a job can burn through several stage retries without any individual task reaching four failures.
:::

::: check
?? An executor is removed because of a 150-second GC pause. Which setting decided that, and what is the better fix?
`spark.network.timeout` (120 s): with no heartbeat for that long the driver removes the executor. The better fix is memory and GC tuning, not a longer timeout.

?? Why does a Kubernetes pod that writes lots of shuffle data die with no OOM message?
The default local directory is an `emptyDir` on the node's ephemeral storage, so exceeding the ephemeral-storage limit or filling the node disk gets the pod evicted. Use dedicated volumes and fewer or smaller spills.

?? Do all lost executors count toward `spark.task.maxFailures`?
No. Losses attributed to the application count; platform-initiated removals such as preemption or decommission do not.
:::

::: resources
- Docs: [Running Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · pod lifecycle, local directories and volumes, graceful decommission settings
- Docs: [Running Spark on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · container memory limits, local dirs and preemption behaviour
- Repo: [TaskSetManager.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/TaskSetManager.scala) · `handleFailedTask` decides whether a failure counts toward `maxFailures`
- Book: [The Internals of Apache Spark, TaskSetManager](https://books.japila.pl/apache-spark-internals/scheduler/TaskSetManager/) · per-task failure accounting and exclusion
:::

## How Spark recovers

Fetch failures are the one task failure that Spark handles with a whole-stage protocol instead of a simple retry, because the missing resource is not the task's own input but the *output of an earlier stage*. This group explains that protocol, its counters and its limits, so that you can predict how long a doomed job will keep trying and why.

### Fetch failures, stage retries and the limits that stop them

::: plain
A reduce task discovers that a pile of letters it was meant to collect is gone. It cannot fix that itself. It tells the dispatcher, who sends the original collectors back out to re-sort only the lost piles, and then restarts the delivery round. If the same piles keep disappearing, the dispatcher gives up after a fixed number of rounds.
:::

**What happens, step by step.** The mechanics live in `DAGScheduler.handleTaskCompletion`, case `FetchFailed`:

1. The reduce task throws `FetchFailedException`. The executor reports the task as ended with reason `FetchFailed(bmAddress, shuffleId, mapId, mapIndex, reduceId, message)`, naming exactly which map output could not be fetched and from where.
2. The `TaskSetManager` marks that task set as a **zombie**: it stops launching more tasks of this attempt, and the failure is *not* counted toward `spark.task.maxFailures`. Tasks already running are allowed to finish.
3. The `DAGScheduler` checks that the failure belongs to the *current* attempt of the stage; failures from older attempts are ignored (they are echoes of an event already handled).
4. It records the attempt id in the stage's set of failed attempts. If the number of **consecutive** failed attempts has reached `spark.stage.maxConsecutiveAttempts` (default 4), it aborts the stage and the job with a message that the stage "has failed the maximum allowable number of times".
5. Otherwise it marks the reduce stage as failed and adds the **map stage** that produced the missing data to the set of stages to resubmit.
6. It unregisters the lost output from the `MapOutputTrackerMaster`: that map partition, and, when the loss is from a lost executor, every output that executor held (or all outputs on the host when `unRegisterOutputOnHost` applies).
7. After a short delay (200 ms) it resubmits the map stage. Only the **missing partitions** run again, because the other map outputs are still registered and valid. Then it resubmits the reduce stage as a new attempt (`Stage 14 (attempt 1)` in the UI).

The cost of a fetch failure is therefore *the map tasks that were lost plus a restart of the reduce stage*. For a job whose map stage ran for two hours across 400 executors and lost one executor, only that executor's share is recomputed. If it lost half of them (a spot-market reclaim), half the map stage is recomputed, and the reduce stage restarts from zero.

[[fig:shufflefail_recovery]]

**Which limit stops the job?** Four counters are in play, and the common mistake is to raise the wrong one.

| Counter | Default | Counts what | Reset when |
|---|---|---|---|
| `spark.task.maxFailures` | 4 | Failures of one task attempt of ordinary kinds (exception, app-caused executor loss, kill by the app); fetch failures are excluded | Never inside a stage attempt; a new stage attempt starts fresh task sets |
| `spark.stage.maxConsecutiveAttempts` | 4 | Consecutive failed attempts of the same stage, mostly caused by fetch failures | An attempt of that stage completes successfully |
| `spark.stage.maxAttempts` | 2147483647 (effectively unlimited) | Total attempts of a stage; the default leaves it effectively unlimited, so the consecutive limit is the one that bites | Not applicable |
| `spark.shuffle.maxAttemptsOnNettyOOM` | 10 | Retries when the fetch failed only because Netty ran out of direct memory | Per fetch |

A job can therefore suffer many fetch failures in total without ever reaching four *consecutive* failed attempts of one stage, as long as some attempts in between succeed. Conversely, a deterministic cause that recurs on every attempt hits the limit after four tries and the job ends with the abort message.

**Decommission fetch failures.** A fetch failure that is caused by an executor that was *decommissioning* does not have to count toward the consecutive-attempts limit. `spark.stage.ignoreDecommissionFetchFailure` (default `true`) tells the scheduler to ignore such failures when counting, so a job on spot nodes that loses several nodes gracefully does not abort just because the retries piled up.

> **Pitfall:** Raising `spark.stage.maxConsecutiveAttempts` or `spark.task.maxFailures` until the job "passes" turns a clear failure into a mysterious five-hour job. The retries multiply cost and runtime, and the cause (a skewed key, a too-small overhead, a disk) remains. Raise them only to ride out a *known, bounded* instability, such as a short spot-capacity crunch, and set a plan to remove the cause.

::: deeper
**Why recovery is correct only for deterministic maps.** Recomputing a lost map task must reproduce the same bytes, otherwise reducers that already fetched part of the old output and reducers that fetch the new output see different data. Spark handles this by marking some stages **indeterminate**: those whose output order or content can change between runs, such as a `repartition` with round-robin partitioning of unordered input, or a map side that uses `rand()` or reads a non-deterministic source. When a fetch failure hits a reduce stage whose parent is indeterminate, the scheduler cannot reuse the old output partitions; it re-runs the *entire* map stage and rolls back the reduce stage, and for a result stage that has already produced output it can only abort the job with an error that mentions rolling back a result stage. SPARK-23207 is the best-known history of this problem (round-robin repartition could lead to incorrect answers after a retry). For production pipelines this has one practical consequence: avoid non-deterministic expressions upstream of a shuffle, or persist deterministic intermediate results, and when the UI shows a *whole* map stage recomputing after a single lost executor, indeterminacy is the first suspect.

**Block-level retries come first.** Before the `DAGScheduler` ever sees a fetch failure, the transport layer retries. A remote fetch is wrapped in `RetryingBlockTransferor`: on `IOException` it retries up to `spark.shuffle.io.maxRetries` (default 3) times, waiting `spark.shuffle.io.retryWait` (default 5 s) between tries. The connection timeout defaults to `spark.network.timeout` (120 s). That makes the worst-case stall for a *hanging* (not refusing) peer a few minutes per block, which is the real reason a job seems frozen before it fails: the reduce task is waiting on timeouts. A peer that refuses the connection immediately fails fast. Corrupt blocks are detected by checksums and `spark.shuffle.detectCorrupt` (default `true`); a corrupt block causes one retry, then a fetch failure. Those mechanics are in [Shuffle](#shuffle) and are not repeated here.

**Exclusion as a retry accelerator.** When one node keeps killing tasks, retries keep landing on it. The exclusion feature (the last topic of this section) stops that; the stage-level variant `spark.excludeOnFailure.stage.*` is the scoped version.

> **Interview:** "What happens after a fetch failure? Does Spark rerun the whole job?" Model answer: No. The reduce task reports `FetchFailed` with the exact map output it could not read. The `DAGScheduler` marks that reduce stage attempt as failed (not counting it toward the task failure limit), unregisters the lost outputs, recomputes only the missing map partitions of the parent stage, and then retries the reduce stage as a new attempt. Four consecutive failed attempts of the same stage abort the job, controlled by `spark.stage.maxConsecutiveAttempts`. The exception is indeterminate map stages, where Spark has to recompute the whole map stage because the old outputs cannot be trusted.
:::

::: check
?? How does Spark recover from a fetch failure?
It marks the lost map outputs as missing, re-runs only the map tasks that produced them, and retries the reduce stage as a new attempt, up to the consecutive stage-attempt limit.

?? Why do fetch failures not count toward `spark.task.maxFailures`?
The task did nothing wrong: the data it needed vanished. They are handled at stage level and counted by `spark.stage.maxConsecutiveAttempts` instead.

?? After a single lost executor, the UI shows the entire map stage re-running. What explains it?
The map stage is indeterminate (for example round-robin repartition or `rand()` upstream), so old outputs cannot be mixed with recomputed ones and the whole stage has to be redone.
:::

::: resources
- Repo: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · `handleTaskCompletion`, the `FetchFailed` case, stage resubmission and attempt counters
- Article: [SPARK-23207](https://issues.apache.org/jira/browse/SPARK-23207) · shuffle plus repartition giving incorrect results after retries, the origin of indeterminate-stage handling
- Book: [The Internals of Apache Spark, MapOutputTracker](https://books.japila.pl/apache-spark-internals/scheduler/MapOutputTracker/) · registering and unregistering map outputs
- Docs: [Configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.stage.maxConsecutiveAttempts` and friends
:::

## Hardening against failure

Recovery works, but it is slow. The two topics below make failures cheaper: first by keeping shuffle files alive when an executor goes away, then by tuning the retry, timeout and exclusion settings that decide how fast a bad situation is noticed and how widely it spreads.

### Keeping shuffle data alive

::: plain
If the only copy of the sorted letters sits in the collector's own rack, losing the collector loses the letters. You have four remedies: keep the rack in a building that outlives collectors (the external service), keep collectors employed until their letters are delivered (shuffle tracking), move the letters to a colleague's rack when the collector is leaving (decommissioning), or store the letters in a separate warehouse from the start (a remote shuffle service).
:::

[[fig:shufflefail_survive]]

**The four options, compared.**

| Option | Where shuffle files live | Survives executor exit | Survives node loss | Where it applies |
|---|---|---|---|---|
| Executor-local (default) | Executor's local disk, served by the executor | No | No | Everywhere; fine for stable clusters |
| **External shuffle service** | Same files, served by a long-lived daemon on each node | Yes | No | YARN (NodeManager aux service), standalone |
| **Shuffle tracking** plus **decommissioning** with block migration | Executor-local, but executors are kept alive while needed and copy blocks away before leaving | Yes (graceful exits) | Only if the warning time or fallback storage allows | Kubernetes, spot and elastic clusters |
| **Remote shuffle service** (Apache Celeborn, Apache Uniffle) | Dedicated servers that receive pushed shuffle data, often replicated | Yes | Yes, with replication | Very large or elastic platforms |

**External shuffle service (ESS).** Set `spark.shuffle.service.enabled=true`. On YARN the service runs inside each NodeManager as an auxiliary service; on a standalone cluster each worker runs it. Executors register their shuffle files with it, so after an executor exits, reducers still fetch from the service, and dynamic allocation can scale executors down without losing data. The service must be installed and versioned with the cluster, which is its operational cost, and it does not exist on Kubernetes. `spark.shuffle.service.removeShuffle` (default `true`) lets the driver tell the service to delete files of shuffles it no longer needs, so disks do not fill up with the files of dead executors.

**Shuffle tracking.** With `spark.dynamicAllocation.enabled=true` and no ESS, Spark needs another reason not to remove an executor that still holds shuffle data. `spark.dynamicAllocation.shuffleTracking.enabled` (default `true` on 4.3.0) makes the driver track which executors hold active shuffle outputs and keep them alive, until the shuffle is no longer referenced (garbage-collected on the driver) or `spark.dynamicAllocation.shuffleTracking.timeout` expires (default: no timeout). The price is idle executors held while their shuffle data is still potentially needed, which is why a notebook that keeps old DataFrames alive can pin a whole cluster.

**Graceful decommissioning and block migration.** The settings, which all exist on Spark 4.3.0:

```properties
spark.decommission.enabled=true
spark.storage.decommission.enabled=true
spark.storage.decommission.shuffleBlocks.enabled=true   # default true
spark.storage.decommission.rddBlocks.enabled=true       # default true
spark.storage.decommission.fallbackStorage.path=s3a://bucket/spark-fallback/   # any Hadoop-compatible path
```

When an executor receives the decommission signal (on Kubernetes the pod's pre-stop script sends `SIGPWR`, configured by `spark.executor.decommission.signal` and `spark.kubernetes.decommission.script`), it stops accepting new tasks, finishes or abandons running ones, and its `BlockManagerDecommissioner` copies its shuffle files, and optionally cached RDD blocks, to other executors using a small thread pool (`spark.storage.decommission.shuffleBlocks.maxThreads`, default 8). If no peer has room or time is short, blocks go to the **fallback storage** path on shared storage, from which reducers read directly. `spark.executor.decommission.forceKillTimeout` lets you cap how long the executor may take.

> **Tip:** Decommissioning only helps when the platform gives a warning. Match `spark.kubernetes.executor.terminationGracePeriodSeconds` and the cloud's spot notice to the amount of shuffle data per executor; copying 200 GB of shuffle files in a two-minute window does not work, and the fallback path (or a remote shuffle service) becomes the real safety net.

**Remote shuffle service.** Celeborn and Uniffle receive map outputs by push, merge them per partition on their own servers and serve reducers from there. Executors hold no shuffle state, so they can be killed, scaled in or spot-reclaimed freely, and reducers read one merged file per partition instead of fetching a block from every map output, which also removes the many-small-fetches problem. The costs are a new cluster to run and monitor, extra network hops, and a plugin on the Spark side (`spark.shuffle.manager` pointing at the service's client). On-prem, run Celeborn or Uniffle next to the Kubernetes or YARN cluster.

::: deeper
**Why shuffle tracking is a compromise.** The driver cannot know that no future stage will read a shuffle, only that no JVM reference to its `ShuffleDependency` exists any more. Garbage collection on the driver therefore decides when executors become removable; a driver under memory pressure collects less often, and executors idle longer. The timeout setting is the safety valve for sessions that hold references indefinitely.

**Migration is best-effort.** `BlockManagerDecommissioner` migrates files in the background and tracks failures per block (`spark.storage.decommission.maxReplicationFailuresPerBlock`, default 3, and a reattempt interval of 30 s). A node killed with no notice migrates nothing, so decommissioning does not replace a design that tolerates recompute; it reduces the *amount* of recompute. Cached blocks are only migrated when `spark.storage.decommission.rddBlocks.enabled` is on, and caching with replication or on a shared store avoids relying on it.

**Push-based shuffle.** `spark.shuffle.push.enabled` (default `false`) is a separate feature for YARN with the external shuffle service: map outputs are pushed to *merger* locations and merged per reduce partition, improving fetch efficiency and giving reducers a second place to read from. It requires ESS and is covered in [Shuffle](#shuffle). It is not a substitute for a remote shuffle service on Kubernetes.

> **Interview:** "How do you make Spark on spot instances reliable?" Model answer: First reduce what dies with the node: enable graceful decommissioning with shuffle block migration and a fallback storage path on shared storage, keep shuffle tracking on so dynamic allocation does not drop executors that hold live shuffle data, and cap per-executor shuffle size so migration fits in the warning window. Then reduce the cost when it dies anyway: keep the first stages cheap to recompute, avoid non-deterministic upstream operators so retries stay partial, and for heavy shuffles move the data off the executors altogether with Celeborn or Uniffle. Spot capacity for the driver is a bad idea; keep it on a stable node.
:::

::: check
?? How do you keep shuffle data when executors are removed on Kubernetes?
Enable graceful decommissioning with shuffle and RDD block migration (and a fallback storage path), keep shuffle tracking on with dynamic allocation, or use a remote shuffle service so executors hold no shuffle state.

?? Why does the external shuffle service not solve spot-node loss?
It runs on the same node as the executors, so when the node disappears the service and the files go with it. It only protects against the executor process exiting.

?? What is the downside of shuffle tracking?
Executors holding shuffle data are kept alive until the driver garbage-collects the shuffle (or a timeout), so long-lived sessions that keep references can pin resources.
:::

::: resources
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · shuffle service, push-based shuffle and checksum settings
- Docs: [Job scheduling: dynamic resource allocation](https://spark.apache.org/docs/latest/job-scheduling.html#dynamic-resource-allocation) · shuffle tracking and ESS as the two ways to scale down safely
- Article: [SPARK-20624: better handling for node shutdown](https://issues.apache.org/jira/browse/SPARK-20624) · the umbrella issue for decommissioning and block migration
- Repo: [Apache Celeborn](https://celeborn.apache.org/) · remote shuffle service for Spark and Flink
- Repo: [Apache Uniffle](https://uniffle.apache.org/) · remote shuffle service with a similar role
:::

### Retries, timeouts, disks and bad nodes

::: plain
Retry settings are how long you stay patient with a flaky colleague. A little patience rides out a short outage; unlimited patience means you wait all night for someone who will never come back. Exclusion is the rule "stop sending work to the desk that keeps failing".
:::

**The knobs that matter, with defaults.**

| Setting | Default | What it controls | Reach for it when |
|---|---|---|---|
| `spark.shuffle.io.maxRetries` | 3 | Transport-level retries of a block fetch on `IOException` | Brief network blips on a busy cluster |
| `spark.shuffle.io.retryWait` | 5 s | Wait between those retries | Together with the above, for GC or restart windows |
| `spark.network.timeout` | 120 s | Default for heartbeat expiry, connection and RPC timeouts | Only after fixing GC; raising it delays detection of real deaths |
| `spark.reducer.maxReqsInFlight`, `spark.reducer.maxBlocksInFlightPerAddress` | Unlimited (2147483647) | Limits on concurrent fetch requests and blocks per peer | One node is hammered by many reducers |
| `spark.task.maxFailures` | 4 | Failures of one task before the stage aborts | Almost never |
| `spark.stage.maxConsecutiveAttempts` | 4 | Consecutive failed attempts of one stage | Only for a known, bounded instability |
| `spark.excludeOnFailure.enabled` | not set (off) | Master switch for exclusion of executors and nodes | Failures cluster on certain hosts |
| `spark.local.dir` | `/tmp` (not used on YARN) | Where shuffle and spill files go | Disk too small or slow |

A conservative hardening profile for a platform with occasional flaps, written as properties:

```properties
spark.shuffle.io.maxRetries=6
spark.shuffle.io.retryWait=10s
spark.excludeOnFailure.enabled=true
spark.excludeOnFailure.application.fetchFailure.enabled=true
```

**Reading the network settings correctly.** A larger `maxRetries` times `retryWait` extends how long a reducer is patient with a peer that is restarting or paused. It does nothing for a peer that is gone for good. Doubling both can double the stall before a real failure is recognised, so raise them only after the executor logs show the peer *recovered*. If many reducers hit one node at once, lower `spark.reducer.maxBlocksInFlightPerAddress` or `maxReqsInFlight` instead; this spreads the load rather than waiting longer.

**Exclusion (formerly blacklisting).** With `spark.excludeOnFailure.enabled=true`, the scheduler stops placing tasks on an executor or node after repeated failures. The thresholds in 4.3.0: a task may not be retried on the same executor more than once (`task.maxTaskAttemptsPerExecutor` = 1) and at most twice on the same node (`task.maxTaskAttemptsPerNode` = 2); within a stage, an executor is excluded after 2 failed tasks (`stage.maxFailedTasksPerExecutor`) and a node after 2 excluded executors (`stage.maxFailedExecutorsPerNode`); the application-level counterparts (`application.maxFailedTasksPerExecutor`, `application.maxFailedExecutorsPerNode`) are also 2. `spark.excludeOnFailure.application.fetchFailure.enabled` (default `false`) also excludes a node when a fetch failure points at it, and `spark.excludeOnFailure.killExcludedExecutors` (default `false`) removes excluded executors so the cluster manager can replace them. The old `spark.blacklist.*` names were renamed to `spark.excludeOnFailure.*`.

> **Pitfall:** Exclusion can strangle a small cluster. With few nodes, excluding two of them leaves tasks unschedulable, and the job stalls until `spark.scheduler.excludeOnFailure.unschedulableTaskSetTimeout` (120 s) expires and aborts it. Turn it on for large or shared clusters with occasional bad hosts; on YARN also look at the cluster's own node-health and exclusion mechanisms, which act sooner.

**Local disks.** Size local storage as *peak shuffle written per node* plus *spill* plus headroom: look at the largest stage's Shuffle Write and Spill (Disk) in the UI and divide by the number of nodes. Use several directories on separate physical volumes (comma-separated in `spark.local.dir` or `SPARK_LOCAL_DIRS` on standalone, `yarn.nodemanager.local-dirs` on YARN, one volume per directory on Kubernetes) so that writers spread across disks. Remember that on Kubernetes you can set `spark.kubernetes.local.dirs.tmpfs=true` to put local directories in memory, which is fast but counts against the pod memory limit and can itself cause OOM kills.

::: deeper
**Speculation is not a failure fix.** `spark.speculation` (default `false`) launches duplicate copies of slow tasks. It helps a straggler on a sick node but it does not recover lost shuffle data, and for tasks that write to external systems it can create duplicate side effects. Treat it as a latency tool, not a reliability tool.

**Why exclusion thresholds are low.** A pattern like "one task, four attempts, four different executors" is a deterministic data problem, and excluding executors does not help. A pattern like "many tasks fail on host H and nowhere else" is a hardware, disk or network problem, and exclusion does. Read the failure distribution before deciding which setting you need.

> **Interview:** "A job keeps failing with `Connection reset by peer` during shuffle. Would you increase `spark.network.timeout`?" Model answer: Not first. I look at whether the *peers* are alive: if executors were killed, no timeout will help and the fix is memory or platform stability. If the peers are alive but paused by long GC, I fix GC, because a longer timeout delays detection and makes jobs hang. If they are alive and healthy but overloaded by fan-in, I reduce `maxBlocksInFlightPerAddress` or the number of tiny blocks. Only for short, known network blips would I raise `maxRetries` and `retryWait` modestly, and I would exclude a node that fails repeatedly.
:::

::: check
?? What causes `No space left on device` and how do you fix it?
Local disks filled with shuffle and spill files (or a pod exceeding ephemeral storage). Use larger or more local disks spread over several volumes, reduce data before the shuffle, fix skew, and drop references to old DataFrames in long sessions.

?? Why is raising `spark.task.maxFailures` a poor fix?
It hides the root cause and multiplies runtime and cost instead of fixing why tasks or executors fail.

?? When does exclusion help and when does it hurt?
It helps when failures cluster on a few hosts; it hurts small clusters, where excluding nodes can leave tasks unschedulable.
:::

::: resources
- Docs: [Configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.task.maxFailures`, `spark.excludeOnFailure.*` and speculation
- Docs: [Configuration: shuffle behavior](https://spark.apache.org/docs/latest/configuration.html#shuffle-behavior) · fetch limits and retries
- Docs: [Configuration: networking](https://spark.apache.org/docs/latest/configuration.html#networking) · `spark.network.timeout` and the settings that default to it
- Repo: [HealthTracker.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/HealthTracker.scala) · the implementation behind exclusion
:::

## Wrap-up

### Cheat sheet

| Situation | Action |
|---|---|
| `FetchFailedException` | Find the earlier executor loss and its reason; fix that |
| `MetadataFetchFailedException: Missing an output location` | The driver unregistered a lost executor's output; map tasks are being re-run |
| `ExecutorLostFailure`, exit 137 | SIGKILL: memory limit or OOM killer; follow the OOM playbook |
| `ExecutorLostFailure`, exit 143 or decommission | Platform removal; keep shuffle data alive or stabilise capacity |
| Heartbeat timed out | GC or CPU starvation; fix memory, not the timeout |
| `Connection reset by peer`, `Failed to connect` | Check whether the peer died first; then fan-in and retries |
| `No space left on device` | Bigger, faster, multiple local dirs; fewer shuffle bytes; fix skew |
| `Stage cancelled because SparkContext was shut down` | Effect only; find the first driver error |
| `Job aborted ... failed 4 times` | Read the first attempt's error |
| Whole map stage re-runs after one loss | Indeterminate stage upstream of the shuffle |
| YARN stability | External shuffle service |
| Kubernetes or spot stability | Decommissioning, block migration, fallback storage, shuffle tracking |
| Heavy shuffles on elastic clusters | Celeborn or Uniffle |
| Flaky network | `spark.shuffle.io.maxRetries`, `retryWait` (modestly) |
| One bad host | `spark.excludeOnFailure.enabled` |
| Retry limits | `maxFailures` 4, `maxConsecutiveAttempts` 4; do not just raise them |

### Practice

::: try
**1. Read the chain.** A driver log shows, in order: `FetchFailedException` in stage 14 at 02:43; `Lost executor 7 on 10.0.3.5: container killed, exit code 137` at 02:41; a task in stage 13 spilling 38 GB; `Job aborted ... Stage 14 has failed the maximum allowable number of times: 4` at 03:12. Which line is the root cause, and what are your first two actions?
:::

?? Answer to 1
The 137 loss at 02:41 plus the huge spill in stage 13: executor memory (probably skew in stage 13) is the cause, and the fetch failure is a symptom. First check the stage 13 task size distribution and key skew; then fix skew or partitions and raise memory overhead. Do not raise retry limits.

::: try
**2. Which counter?** For each case say which limit ends the job: (a) one task throws a `NullPointerException` four times; (b) stage 14 loses its inputs four times in a row; (c) pods are preempted ten times over a day while jobs finish.
:::

?? Answer to 2
(a) `spark.task.maxFailures`. (b) `spark.stage.maxConsecutiveAttempts`. (c) Neither: preemption is platform-initiated and not counted against tasks, and successful stage attempts reset the consecutive counter.

::: try
**3. Production incident.** A 3-hour job on Kubernetes with spot nodes started failing nightly with `FetchFailedException`, retried four times, then aborted. Dynamic allocation is on. Write your investigation and the changes you propose.
:::

?? A solution to 3
Find the first executor loss in the driver log and `kubectl describe pod` for the reason. If `OOMKilled` (137): inspect stage task sizes, spill and skew, raise partitions and `spark.executor.memoryOverhead`, consider fewer cores per executor. If node reclaim: enable the decommission settings with a fallback path, keep shuffle tracking on, cap shuffle size per executor, and evaluate Celeborn or Uniffle. If ephemeral-storage eviction: move local dirs to bigger volumes. Do not just raise `spark.shuffle.io.maxRetries`.

::: try
**4. Harden the config.** Write the decommissioning properties for a Kubernetes job on spot nodes that must survive node reclaim, and name one situation they still do not protect against.
:::

?? A solution to 4
Enable `spark.decommission.enabled`, `spark.storage.decommission.enabled` with shuffle and RDD block migration, and set a `fallbackStorage.path` on shared storage, while keeping shuffle tracking on. They do not protect against a node killed with no warning or one whose shuffle data is too large to migrate in the grace period.

### What comes next

You can now trace a fetch failure to an executor loss and make shuffle data survive it. The next section, [Serialization, broadcast, timeout and driver errors](#errorsmisc), covers the failures that originate on the driver and in the data path: serialization errors, broadcast limits, RPC and broadcast timeouts, and the driver running out of memory or dying, which is where the `SparkContext was shut down` message often begins.
