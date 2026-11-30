This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Tune with evidence

::: plain
Most tuning advice online is a list of configs. Senior engineers tune differently: they measure, find the one stage that dominates, identify *why* it is slow, fix that cause, and measure again. Interviewers listen for this method more than for any specific setting.
:::

[[fig:tuningLoop]]

#### Step 1: baseline

Record wall-clock time, cost (instance hours), input and output sizes, and per-stage durations for a representative run. Without this you cannot prove an improvement, and you will not notice when a later change makes things worse.

#### Step 2: find the critical stage

Open the Spark UI, sort stages by duration, and take the longest. Then classify it using its task metrics:

| What you see in the stage | Bottleneck | Typical fix |
|---|---|---|
| Max task time ≫ median, shuffle read concentrated in few tasks | Skew | AQE skew join, salting, broadcast, hot-key isolation |
| Large spill on most tasks | Partitions too big | More partitions, AQE, filter or pre-aggregate earlier |
| High GC time on most tasks | Memory pressure | Smaller partitions, fewer cores per executor, avoid object-heavy code |
| Huge shuffle write relative to input | Too much data moved | Filter, project and pre-aggregate before the shuffle; broadcast |
| Many tasks lasting milliseconds, high scheduler delay | Too many partitions | Fewer partitions, larger files, AQE coalescing |
| Input read dominates, little compute | I/O bound | Column and partition pruning, better file layout, compaction |
| Executors idle, driver busy | Driver bound | Remove collects, driver loops and huge file listings |
| CPU busy in Python workers | UDF bound | Built-ins, pandas/Arrow UDFs |

#### Step 3: fix the cause, one change at a time

Data and query changes beat configuration changes by far: reading 10× less data is worth more than any memory setting. Change one thing, re-run, compare with the baseline.

#### Step 4: keep the gain

Add the result to a dashboard or a regression check, and write it up. Each successful round is an interview story.

### Sizing executors: a worked example

A cluster of **10 nodes, each with 16 cores and 64 GB RAM**:

1. Leave 1 core and about 8 GB per node for the operating system and node daemons: **15 cores, 56 GB** usable per node.
2. Choose **5 cores per executor** (a common starting point: enough parallelism per JVM, without the I/O contention and long GC pauses of very large executors). That gives **3 executors per node**.
3. Memory per executor: 56 / 3 ≈ 18.6 GB. Overhead takes about 10% of the heap (at least 384 MB), so set `--executor-memory 16g` (container ≈ 17.6 GB).
4. Executors: 3 × 10 = **30**, minus one if the driver (or YARN's ApplicationMaster) needs a slot: about **29 executors, 145 cores**.

```text
--num-executors 29 --executor-cores 5 --executor-memory 16g
```

Then adjust from evidence: high GC or OOM → fewer cores per executor (more memory per task) or more partitions; PySpark with pandas UDFs → set `spark.executor.pyspark.memory` and raise overhead.

> **Pitfall:** "One huge executor per node" (15 cores, 56 GB) gives long GC pauses and makes every failure expensive. "One core per executor" duplicates every broadcast and cached block 15 times per node and prevents tasks from sharing memory. Both extremes are worse than the middle.

### Configurations that matter most

| Setting | Default | When to change |
|---|---|---|
| `spark.sql.shuffle.partitions` | 200 | Almost always; size to ~100-200 MB per partition or set high with AQE |
| `spark.sql.files.maxPartitionBytes` | 128 MB | Lower for heavy per-row work, raise for tiny tasks |
| `spark.sql.autoBroadcastJoinThreshold` | 10 MB | Raise to a few hundred MB when dimensions are moderately sized and memory allows |
| `spark.sql.adaptive.enabled` | true | Keep on; tune skew thresholds with evidence |
| `spark.executor.memory` / `cores` / `memoryOverhead` | platform-specific | Shape executors as above |
| `spark.serializer` | Java | Kryo for RDD-heavy jobs |
| `spark.speculation` | false | Enable on clusters with flaky nodes, if writes are idempotent |
| `spark.dynamicAllocation.*` | off (platforms often enable) | Shared clusters and variable workloads |

### Case study

> **Example:** An illustrative case. A nightly job joining 3 TB of clickstream to a 400 MB product table took 3 hours 40 minutes. The SQL tab showed a sort-merge join with 200 shuffle partitions; the stage page showed 15 GB per task and heavy spill. Raising the broadcast threshold to 512 MB (after projecting the product table to the four needed columns, about 120 MB) removed the shuffle of the 3 TB side; raising shuffle partitions to 4,000 fixed the remaining aggregation's spill. Runtime fell to 38 minutes and cost by about 75%.

Tell stories in this shape: symptom, evidence, root cause, change, measured result.

### Check yourself

::: check
?? What are the four steps of the tuning method?
Baseline, find and classify the critical stage, fix the root cause one change at a time, then lock in and record the gain.

?? A stage shows spill on almost every task but no skew. What do you change?
Increase the number of partitions (or let AQE coalesce from a higher count) and reduce data before the shuffle.

?? Size executors for 20 nodes with 32 cores and 128 GB each.
Leave 1 core and ~8 GB per node: 31 cores, 120 GB. At 5 cores per executor, 6 executors per node (30 cores) with about 20 GB each, so ~18g heap plus overhead; about 119 executors after reserving one for the driver or ApplicationMaster.

?? Why is "fix the data before the configs" good advice?
Reading and shuffling less data (pruning, filtering, pre-aggregation, layout) reduces work by large factors; configs mostly redistribute the same work.

?? What makes a good optimization story in an interview?
A clear symptom, the evidence you gathered (UI, plans), the root cause, the specific change, and measured before-and-after time and cost.
:::

## Method

The essentials of this area, one topic at a time.

### Establish a baseline: wall time, cost, input/output sizes, stage times

Record these before changing anything, so you can prove an improvement and avoid regressions.

### Find the critical stage in the UI; classify it as CPU, I/O, shuffle, skew, spill, GC or driver bound

The longest stage dominates runtime. Its task metrics tell you which kind of problem it is, and each kind has a different fix.

### Change one thing at a time and record the result

Several simultaneous changes make it impossible to know what helped, and some changes interact badly.

### Fix the data and the query before touching configs

Filtering early, avoiding UDFs and fixing layout usually beat any config change by an order of magnitude.

## Executor sizing

The essentials of this area, one topic at a time.

### Worked example: nodes × cores × memory to executors per node, cores per executor, memory per executor

Example: 10 nodes with 16 cores and 64 GB. Leave 1 core and about 8 GB per node for the OS and daemons, so 15 cores and 56 GB. With 5 cores per executor that is 3 executors per node, about 18 GB each; subtract about 10% for overhead, so `--executor-memory 16g`, giving 30 executors (minus one if the driver also runs on the cluster).

### Why about 4-5 cores per executor is the usual starting point (HDFS throughput, GC)

Too many cores per executor causes I/O contention and long GC pauses on large heaps; too few wastes memory on per-executor overhead and broadcast copies.

### Fat vs tiny executors and their trade-offs

One huge executor per node has long GC and is a large failure unit; one-core executors duplicate every broadcast and cache many times and cannot share memory between tasks.

### Leaving room for OS, daemons and memory overhead

Requesting all node memory for heap leads to container kills or node instability.

### Driver sizing for jobs that broadcast or collect

The driver builds broadcast tables and receives results, so size it for those, not for the executors.

### Dynamic allocation vs fixed executors; min, max and initial executors

Dynamic allocation saves cost on shared clusters; set a sensible max to protect other workloads and a min to avoid slow ramp-up.

## Configs that matter most

The essentials of this area, one topic at a time.

### `spark.sql.shuffle.partitions` and AQE coalescing

The single most impactful setting for shuffle-heavy jobs; with AQE, start high and let it coalesce.

### `spark.sql.files.maxPartitionBytes`

Controls input task size; raise it for many tiny tasks, lower it for heavy per-row work.

### `spark.sql.autoBroadcastJoinThreshold`

10 MB default; raising it to a few hundred MB often removes shuffles, as long as driver and executor memory allow.

### `spark.executor.memory`, `memoryOverhead`, `cores`

The executor shape; overhead matters most for PySpark and off-heap-heavy jobs.

### `spark.serializer` = Kryo for RDD workloads

The default Java serializer is slow and verbose; Kryo is faster for RDD and shuffle of objects. DataFrames use their own binary encoding anyway.

### `spark.sql.adaptive.*` and `skewJoin.*`

Usually leave AQE on and adjust thresholds only with evidence from the UI.

### `spark.speculation` for stragglers

Worth enabling on clusters with flaky or heterogeneous nodes, but avoid it when tasks write to external systems non-idempotently.

### Per-write options taking precedence over session config (4.2)

From 4.2, options passed to a specific file write override the session-level setting.

### Static vs runtime settings

Core settings such as executor memory, cores and the master are read when the SparkContext starts; changing them later has no effect. Most `spark.sql.*` settings can change per session at runtime, and `spark.conf.isModifiable(key)` tells you which. Static SQL settings (catalog implementation, warehouse directory, extensions) are also fixed at startup.
