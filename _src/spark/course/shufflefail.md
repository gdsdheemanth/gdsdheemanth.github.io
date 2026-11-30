This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The failure chain

::: plain
Shuffle failures are rarely the root cause. They are usually the second or third event in a chain that starts with an executor dying. Learning to read the chain backwards is the key skill.
:::

[[fig:failureChain]]

A typical chain:

1. A task uses too much memory, or a spot node is reclaimed, or a disk fills up.
2. The executor dies: `ExecutorLostFailure`, container killed, exit code 137 or 143.
3. Its shuffle files disappear with it (unless an external shuffle service or a remote shuffle service holds them).
4. Reducers that need those files fail with `FetchFailedException` or `MetadataFetchFailedException: Missing an output location for shuffle N`.
5. The DAGScheduler re-runs the lost map tasks and retries the stage. If the cause persists, the same thing happens again, until `spark.stage.maxConsecutiveAttempts` (4) is reached and the job aborts.

So when you see fetch failures, look **earlier** in the timeline for executor losses and their reasons.

### Reading the errors

| Error | What it usually means |
|---|---|
| `FetchFailedException: Failed to connect to host:port` | The executor serving the block is gone or unreachable |
| `MetadataFetchFailedException: Missing an output location for shuffle` | Map output for a partition was lost and not yet recomputed |
| `ExecutorLostFailure (executor N exited caused by one of the running tasks)` | A task killed its executor, typically via memory |
| `ExecutorLostFailure ... Reason: Container marked as failed / Executor decommission` | Node or spot loss, preemption |
| `IOException: No space left on device` | Local disk full of shuffle or spill files |
| `Connection reset by peer`, timeouts | Overloaded or dead executor, long GC pauses, network trouble |
| `Job aborted due to stage failure: Task N in stage M failed 4 times` | Final abort; the cause is in the first failed attempt |

### Fixes by root cause

**Executors dying from memory.** Fix the memory problem first (see the OOM lesson): more partitions, skew fixes, overhead and Python memory budgets. Fetch failures then disappear.

**Executors removed by the platform** (spot, preemption, autoscaling):

- On YARN, run the **external shuffle service** so shuffle files survive executor exit.
- On Kubernetes, enable **graceful decommissioning** (`spark.decommission.enabled=true`, with shuffle and RDD block migration) so executors move their blocks before leaving, and use **shuffle tracking** with dynamic allocation.
- Consider a **remote shuffle service** (Apache Celeborn, Apache Uniffle) for heavy shuffles on elastic clusters.

**Disk full.** Shuffle and spill files live in `spark.local.dir` (or the container's local storage). Use bigger or more local disks (NVMe), spread across several volumes, reduce data before the shuffle, and fix skew that concentrates spill on one node.

**Transient network problems or GC pauses.** Increase `spark.shuffle.io.maxRetries` and `spark.shuffle.io.retryWait`, and `spark.network.timeout` (120 s), but treat this as a band-aid; long GC pauses need a memory fix.

**Overloaded shuffle servers.** Many reducers hammering one node: lower `spark.reducer.maxReqsInFlight` or `maxBlocksInFlightPerAddress`, and reduce the number of tiny blocks (fewer partitions on very large map stages, push-based shuffle).

**Bad nodes.** If failures cluster on one host, `spark.excludeOnFailure.enabled=true` stops scheduling there after repeated failures.

### Retry settings and why not to just raise them

`spark.task.maxFailures` (4) and `spark.stage.maxConsecutiveAttempts` (4) control how many times Spark retries. Raising them can get a flaky job through, but it hides the cause, multiplies cost and runtime, and turns a clear failure into a mysterious 5-hour job. Fix the chain's first link.

### A worked diagnosis

> **Example:** An illustrative case. A nightly join fails after 3 hours with `FetchFailedException` in stage 14. The Executors tab shows 11 executors lost with exit code 137. The stage page of the map stage (13) shows peak execution memory near the limit and huge spill on a handful of tasks; key counts show `customer_id = -1` has 31% of rows. Root cause: skewed placeholder keys overloaded a few executors until they were killed, taking shuffle output with them. Fix: route `-1` rows around the join (they never match), enable AQE skew handling for the remainder, and raise overhead for the pandas step. The job now finishes in 50 minutes.

### Check yourself

::: check
?? You see `FetchFailedException`. What do you look for next?
Earlier executor losses and their reasons (exit codes, OOM, decommission), since fetch failures are usually a symptom of lost executors.

?? How does Spark recover from a fetch failure?
It marks the lost map outputs as missing, re-runs the map tasks that produced them, and retries the reduce stage, up to the stage attempt limit.

?? How do you keep shuffle data when executors are removed on Kubernetes?
Enable graceful decommissioning with block migration and shuffle tracking, or use a remote shuffle service.

?? What causes `No space left on device` and how do you fix it?
Local disks filled with shuffle and spill files; use larger or more local disks, reduce shuffle data, and fix skew.

?? Why is raising `spark.task.maxFailures` a poor fix?
It hides the root cause and multiplies runtime and cost instead of fixing why tasks or executors fail.
:::

## Errors

The essentials of this area, one topic at a time.

### `FetchFailedException` and `MetadataFetchFailedException: Missing an output location for shuffle`

A reducer could not fetch shuffle data because the executor holding it died or became unreachable. Spark re-runs the lost map tasks; repeated fetch failures usually mean executors keep dying.

### `ExecutorLostFailure (executor N exited caused by one of the running tasks)`

An executor died, usually from a container kill or OOM. Check the executor logs and container exit code.

### `Connection reset by peer`, `Failed to connect to host`

Network-level failures, often a symptom of an overloaded or dead executor or shuffle service.

### `java.io.IOException: No space left on device` from shuffle or spill on local disk

Local disks filled with shuffle or spill files. Use larger local disks, more nodes, or reduce data before the shuffle.

### `Stage cancelled because SparkContext was shut down`

The driver stopped, typically after its own OOM or an earlier fatal error. Look for the first error in the driver log.

### `Job aborted due to stage failure: Task N in stage M failed 4 times`

A task failed `spark.task.maxFailures` times. The real cause is in the first failed attempt's error.

### Spot or preemptible node loss mid-job

Lost nodes take executors and shuffle files with them, causing fetch failures and recomputation.

## Root causes and fixes

The essentials of this area, one topic at a time.

### Executor died from OOM, so its shuffle files are gone: fix memory first

Fetch failures are often a downstream symptom; fixing the memory problem fixes them.

### External shuffle service or shuffle tracking so shuffle files survive executor loss

On YARN the external shuffle service keeps serving files after an executor exits.

### Graceful decommissioning with block migration on Kubernetes and spot

Migrate shuffle and cached blocks before a node is reclaimed.

### Increase `spark.shuffle.io.maxRetries`, `retryWait`, `spark.network.timeout` for transient network issues

Helps with brief network hiccups or GC pauses, not with dead executors.

### Local disk sizing and `spark.local.dir`

Point local directories at large, fast disks (NVMe) and spread them across several volumes.

### Retry knobs: `spark.task.maxFailures`, `spark.stage.maxConsecutiveAttempts`

Both default to 4. Raising them hides problems rather than fixing them.

### Excluding bad nodes: `spark.excludeOnFailure.*` (formerly called blacklisting)

Stops scheduling on executors or nodes that repeatedly fail tasks.
