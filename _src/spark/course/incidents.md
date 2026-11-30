This section is for engineers who can read the Spark UI and know the failure families, and who now have to use that knowledge under pressure, in an on-call night or in an interview. It assumes [Spark UI and event logs](#ui), [Out-of-memory errors](#oom), [Shuffle failures](#shufflefail), [Data skew](#skew), [Data and correctness errors](#dataerr) and [Designing jobs for failure](#resilience). Those sections teach each failure on its own. This one teaches the other half of the skill: starting from a vague symptom ("it is slow", "the numbers look wrong") and walking to a cause and a fix, with the evidence at each step.

**What you will be able to do afterwards**

- Answer any "the job broke" question in four parts (symptoms, confirm the cause, fix now, prevent) and say what evidence supports each claim.
- Triage a batch incident into slow, failed, wrong or expensive within a minute, and know which UI tab or log answers the next question.
- Walk through fourteen batch drills and six streaming drills, each with its signature in the UI, its usual root cause, a safe immediate fix and a structural prevention.
- Tell an interviewer when two symptoms share a cause (skew and hung tasks, retries and duplicates, upgrades and ANSI errors) and when they do not.

**The mental model.** Every incident has one of four shapes: **slow** (it finishes late), **dead** (it fails or hangs), **wrong** (it succeeds with bad data) or **costly** (it succeeds on time at twice the bill). The shape decides where to look first. Slow and hung jobs live in stage and task metrics. Dead jobs live in driver and executor logs and exit codes. Wrong results live in row counts and plans, not in the UI at all. Costly jobs live in utilisation. Within a shape, compare against a good run before theorising: the History Server keeps old runs, and the difference between a good and a bad run is the shortest path to the cause.

[[fig:incidents_triage]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Answering an incident question

Interviewers ask incident questions because they cannot be answered from memorised facts. They reveal whether you form a hypothesis, pick the cheapest evidence that separates it from the alternatives, and fix the problem without making things worse. The first topic is the method. The groups after it apply it to batch and streaming.

### A four-step method for any incident

::: plain
A doctor does not start treatment on hearing "I feel unwell". They ask what exactly hurts, run the cheapest test that separates the likely causes, treat what is wrong now, and then give advice so it does not return. An incident answer has the same four beats, and skipping any of them is how people sound like they are guessing.
:::

**Step 1: symptoms.** State what you observe in measurable terms: the error text, the duration against a baseline, the row count against yesterday, the metric that moved. "Slow" is not a symptom; "stage 7 took 3 hours, last week it took 6 minutes, input size is the same" is. Ask what changed: code, data volume, upstream schema, cluster shape, Spark version, a neighbour job on the same queue. Most incidents follow a change, and the change log is often faster than the UI.

**Step 2: confirm the cause.** Name the evidence and what each outcome would mean. This is the part that separates a senior answer from a list of tuning flags. A good confirm step is cheap and discriminating: it rules out at least one competing hypothesis. Typical sources, in rough order of cost:

| Evidence | Where | What it separates |
|---|---|---|
| Stage and task summary quantiles (min, median, max) | Stages tab | Skew (max far above median) from uniform slowness |
| Input size, shuffle read and spill per task | Stage detail | Oversized partitions from slow code |
| Scheduler delay, GC time, deserialisation time | Task table | Cluster pressure from real work |
| Plan and join strategy | SQL tab | A join that silently flipped from broadcast to sort-merge |
| Executor loss reason, exit code | Driver log, `Executors` tab, container status | Memory kill, disk full, node loss |
| Thread dump | Executors tab, `Thread Dump` link | Blocked on I/O, a lock or a loop |
| Row counts per step | A debug run or the plan metrics | Where rows were lost or duplicated |

See [Spark UI and event logs](#ui) and [Metrics, monitoring and listeners](#metrics) for how to read each of these.

**Step 3: fix now.** The goal is today's run finishing safely, not the best design. Prefer the smallest reversible change: a broadcast hint, a raised overhead, a rerun of one partition, a pinned older version of a setting. State the risk of the fix ("this costs more memory", "this reprocesses a day of data"). Never say "increase retries" as a fix; retries hide causes and multiply side effects.

**Step 4: prevent.** Name a structural change and a detection change. Structural: a fix in code or data (idempotent write, bounded partitions, watermark). Detection: the alert that would have caught it earlier (duration against history, max to median task ratio, row-count and null-rate checks before publishing, state size growth, consumer lag against retention). An incident that is fixed but not detectable will return.

> **Tip:** Say the four step names aloud as you answer. It keeps a two-minute answer organised and signals the structure to the interviewer. Practise each drill below in about two minutes.

::: deeper
**Compare before you theorise.** The single highest-value habit is diffing a good and a bad run. The History Server shows both; the event log (`spark.eventLog.enabled`, default `false`, so it must be switched on) is what makes the old run available. Compare stage count, task count, input bytes, shuffle bytes and per-stage duration. A stage that exists in both runs with a different task count points to partitioning or file layout changes. A stage that exists only in the bad run points to a plan change. Equal numbers with different duration point at the cluster.

**Separate the three clocks.** A task's time is split into scheduler delay (waiting for a slot), executor run time (which includes GC, deserialisation and shuffle fetch wait) and result serialisation. High scheduler delay with idle executors means the driver is the bottleneck (many tiny tasks, huge `collect`, driver GC). High GC share means memory pressure. High fetch wait means the shuffle is the problem (see [Shuffle failures](#shufflefail)). The Stages tab can colour these through the task timeline.

**Blast radius first.** Before an aggressive fix, check what else reads or depends on the output. A backfill of the affected partitions is cheaper than a rerun of everything. If downstream consumers already read bad data, the incident has two parts: fix the pipeline, and notify and repair consumers. Interviewers like candidates who mention the second part.

> **Interview:** "A job failed overnight. How do you approach it?" A strong answer: "First I establish what changed and what the failure looks like: error text, which stage, whether it is the first failure or a regression. Then I confirm the cause with the cheapest discriminating evidence, for example executor exit codes if tasks are lost, or task quantiles if one task is slow. I fix today's run with the smallest reversible change and say what that change risks. Then I add the structural fix and the alert that would have caught it earlier. I avoid raising retry counts, because that hides the cause and can duplicate side effects."
:::

::: check
?? Why is "the job is slow" not a good symptom statement?
It has no measurement. A usable symptom names the stage, the duration against a baseline and what else is unchanged (input size, plan), so the next evidence can discriminate between causes.

?? Name two pieces of evidence that separate skew from uniform slowness.
Task duration and shuffle-read quantiles with max far above the median, and a hot key found by counting rows per key.

?? Why should a fix-now step avoid raising retry counts?
Retries repeat the same failure and can duplicate side effects such as appended output; they hide the cause rather than remove it.
:::

::: resources
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · the tabs this method keeps returning to
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · event logs, History Server and REST API for diffing runs
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · the official list of levers after a cause is confirmed
- Blog: [Uber engineering blog](https://www.uber.com/blog/engineering/) · platform incident stories
- Video: [Spark troubleshooting talks](https://www.youtube.com/results?search_query=spark+troubleshooting+production+failures+data+ai+summit) · Data + AI Summit
:::

## Batch incident drills

Each topic below groups drills that share a signature. In each drill the order is the same: symptom, evidence, root cause, fix now, prevention. The detailed mechanics are in the failure sections; the drills link to them rather than repeat them.

### Slow, stuck and expensive jobs

::: plain
A delivery that is late can be late for different reasons: more parcels than usual, one enormous parcel blocking the belt, a van that took a different road, or a driver waiting outside a closed shop. The skill is looking at the belt, not guessing. This topic covers the incidents where nothing fails but time or money goes wrong.
:::

**Drill 1: a daily job went from 30 minutes to 4 hours.** *Symptom:* no error, one stage grew. *Evidence:* open the old and new run side by side. If input bytes grew roughly like duration, the cause is data growth and partitions that are now too big (spill appears). If input is the same, look at the SQL tab: a broadcast join that became a sort-merge join (a dimension crossed `spark.sql.autoBroadcastJoinThreshold`, default 10 MB, or table statistics were lost) adds a full shuffle of the big side. If max task time is far above the median, new skew. If the task count exploded, small files. If task count and bytes are the same, the cluster changed (fewer executors from a queue quota, lost local disks, a noisy neighbour). *Fix now:* a broadcast hint for the small side, a larger initial `spark.sql.shuffle.partitions` with AQE coalescing, or compaction of the input. *Prevent:* alert on duration against the trailing median, keep statistics fresh, and pin join intent with hints only where the size is guaranteed. See [Join strategies](#joinphys) and [AQE](#aqe).

[[fig:incidents_slow]]

**Drill 2: the job fails only at month end.** *Symptom:* works 29 days, fails with executor OOM or fetch failures on the busiest day. *Evidence:* the failing stage's input and shuffle bytes are several times the normal day; tasks spill heavily before dying. *Root cause:* a fixed partition count (200 by default for `spark.sql.shuffle.partitions`) sized for normal data, so each partition is several times larger. *Fix now:* raise the shuffle partition count for this run. *Prevent:* start high and let AQE coalesce, or derive the count from input size in the driver. See [Out-of-memory errors](#oom) and [Partitioning](#partition).

**Drill 3: one task runs for an hour while the rest finish in a minute.** *Evidence:* stage summary shows max duration and max shuffle read far above the 75th percentile. Find the hot key:

```python
df.groupBy("customer_id").count().orderBy("count", ascending=False).show(5)
```

A null, an empty string, `-1` or `unknown` at the top is a placeholder key, not a real customer. *Fix now:* filter or spread the placeholder, enable AQE skew join handling, broadcast the other side, or salt. *Prevent:* clean placeholders upstream and alert on the max to median ratio. See [Data skew](#skew).

**Drill 4: stuck at 99%, the last task never finishes.** Three different causes look identical in the progress bar. Check that task's input size first: large means skew (drill 3). If its input is ordinary, take thread dumps from the Executors tab, two a minute apart. A thread parked in a socket read or an HTTP client is a hung external call (a UDF calling a service without a timeout). A thread in the same user frame each time is a loop. A thread in shuffle fetch points at a bad node. Speculation (`spark.speculation`, default `false`) re-launches slow tasks on other executors, which helps a bad node and does nothing for skew or a hung call that hangs everywhere. *Fix now:* kill and rerun with timeouts on external calls. *Prevent:* timeouts and bounded retries inside UDFs, and batch lookups into joins.

**Drill 5: downstream readers slowed after a new partition column was added.** *Evidence:* the written table now has many more files per partition and each is tiny; readers' task counts jumped while bytes stayed flat. *Root cause:* a high-cardinality column (an id, a timestamp with seconds) multiplies directories by files per task. *Fix now:* revert the partition column or compact. *Prevent:* partition by low-cardinality columns, repartition by the partition column before write, and review layout changes. See [Small files](#smallfiles) and [Storage layout optimisation](#storageopt).

**Drill 6: cost doubled after moving to a new cluster type.** *Evidence:* compare executor utilisation, spill, shuffle fetch wait and runtime, not the bill. A shape with fewer cores per dollar, network disks instead of local SSDs for shuffle, or smaller memory per core turns spill into slow I/O. The job might also be running the same time on twice the executors because dynamic allocation scaled up for a skewed stage. *Fix now:* restore the old shape or resize executors to the memory per core the job needs. *Prevent:* benchmark a representative run before migration and track cost per run, not per hour.

> **Pitfall:** Raising `spark.sql.shuffle.partitions` to fix "everything is slow" often just makes more tiny tasks. Confirm which stage is slow and why before touching global settings.

::: deeper
**Why a broadcast join silently flips.** The planner decides from size estimates. File-source table statistics are only as good as the last `ANALYZE TABLE` and the catalog; a table recreated without statistics falls back to file size, and a dimension that grew a few megabytes crosses the threshold with no code change. AQE can convert a sort-merge join to a broadcast join at runtime when a shuffle stage's real output is small (see [AQE](#aqe)), which is why jobs on AQE tend to be less brittle here. When a plan flips, the SQL tab diff shows `BroadcastHashJoin` replaced by `SortMergeJoin` and an extra `Exchange` on the big side.

**Reading a thread dump.** The Executors tab `Thread Dump` link lists every thread. Look for the task thread (named `Executor task launch worker for task ...`). Take two dumps and compare: the same frame twice means stuck, a different frame means progress. Frames in `java.net.SocketInputStream`, `sun.nio.ch` or an HTTP client mean external waiting. Frames under `ShuffleBlockFetcherIterator` mean waiting on shuffle. For Python workers, the JVM dump only shows the task waiting on the Python process; use the Python profiler or `py-spy` on the worker.

**Dynamic allocation and cost.** With `spark.dynamicAllocation.enabled`, a skewed stage with a long tail keeps a few busy executors and releases the rest after `spark.dynamicAllocation.executorIdleTimeout` (default 60 seconds), so the long tail is cheap in cores but long in wall time. A cost jump after migration is more often shuffle spill to slow disks, or retries after spot loss, than the executor count itself.

> **Interview:** "A job went from 30 minutes to 4 hours overnight, same code. Go." A senior answer: "I diff the good and bad runs in the History Server. I check which stage grew, whether input bytes grew with it, the task quantiles for skew, and the SQL tab for a join strategy flip or lost statistics. Same bytes and plan but slower means a cluster or storage change, so I look at executor count, scheduler delay and fetch wait. I fix with the smallest change that matches the cause: a broadcast hint, more partitions, compaction. Then I add a duration alert against history and fresh statistics so the next flip is caught the same day."
:::

::: check
?? A stage that took 6 minutes now takes 3 hours with the same input bytes and the same task count. Name two places to look.
The SQL tab for a join strategy or plan change (even with equal bytes the plan can differ), and executor, disk and network health through scheduler delay, GC and fetch wait times.

?? How do you tell skew from a hung external call when the last task will not finish?
Compare that task's input size to the median (skew shows a large input), then take two thread dumps: the same frame in a socket or HTTP read means a hung call.

?? Why can adding a partition column slow readers even though the data is unchanged?
It multiplies directories and creates many small files, so readers launch more tasks and pay listing and open costs.
:::

::: resources
- Docs: [Spark UI: SQL tab and stage details](https://spark.apache.org/docs/latest/web-ui.html) · where plan flips and task quantiles show
- Docs: [SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast threshold, AQE, partitions
- Docs: [Configuration](https://spark.apache.org/docs/latest/configuration.html) · speculation and dynamic allocation settings
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · join selection and statistics
- Blog: [Databricks engineering blog](https://www.databricks.com/blog/category/engineering) · case studies on slow jobs and skew
:::

### Lost executors, memory and upgrade breakage

::: plain
When a job dies, the first question is "who died and why": the whole kitchen (driver) or one cook (an executor), and was it overwork, a full pantry, or the building being demolished. The exit code and the last log lines usually tell you, long before any theory does.
:::

**Drill 7: executors keep getting lost on a large join.** *Symptom:* `ExecutorLostFailure`, then `FetchFailedException`, then stage retries. *Evidence:* the cause is in the container, not in Spark's message. Check the exit code and the resource manager or pod status.

| Signal | Meaning | Usual fix |
|---|---|---|
| Exit code 137 or "killed by YARN for exceeding memory limits" or `OOMKilled` | Container exceeded its memory (overhead, off-heap, Python workers) | Raise `spark.executor.memoryOverhead`, set `spark.executor.pyspark.memory`, fewer cores per executor |
| `java.lang.OutOfMemoryError: Java heap space` in task logs | Heap too small for the partition or hash table | More partitions, fix skew, more `spark.executor.memory` |
| "No space left on device" | Local disk full from shuffle or spill | Larger or more disks, less shuffle, cleanup of stale directories |
| Node or pod reclaimed | Spot or preemption | Decommissioning and shuffle protection, see [Deployment](#deploy) |

The fetch failures that follow are a consequence, not the cause; read upward in the driver log to the first executor loss. See [Out-of-memory errors](#oom) and [Shuffle failures](#shufflefail).

**Drill 8: driver OOM after a code change added `toPandas`.** *Evidence:* the driver log shows `java.lang.OutOfMemoryError` or the driver container is killed; a `git diff` shows a new `collect()`, `toPandas()`, a broadcast of a large table, or a loop that grows the logical plan. *Root cause:* all rows land in one JVM (and then pandas). *Fix now:* aggregate or filter before collecting, write to storage and read in chunks, or use Arrow batches with a bounded result. *Prevent:* a code review rule for actions that return data, `spark.driver.maxResultSize` (default 1 GB) kept as a guard rather than raised, and driver memory alerts. See [Out-of-memory errors](#oom).

**Drill 9: cached data disappears and gets recomputed.** *Evidence:* the Storage tab shows a cached DataFrame with fewer cached partitions than before, and a stage that should read from memory recomputes from source. *Root cause:* dynamic allocation removed idle executors, and cached blocks lived on them. `spark.dynamicAllocation.cachedExecutorIdleTimeout` defaults to infinity, so a job that sets it lower, or a platform that overrides it, loses cache during idle gaps between phases. *Fix now:* leave the timeout at infinity for jobs that rely on cache, or write intermediate results to storage. *Prevent:* do not use `cache()` as durable storage; checkpoint or write what you cannot cheaply recompute.

**Drill 10: the Spark 3.5 to 4.x upgrade broke jobs.** *Symptoms and causes:*

- Errors such as `CAST_INVALID_INPUT` or `DIVIDE_BY_ZERO` on data that used to produce nulls. *Root cause:* `spark.sql.ansi.enabled` defaults to `true` in Spark 4.x, so invalid casts and arithmetic overflow fail instead of returning null.
- Import or startup errors from an unsupported Python or Java version, or Scala 2.12 libraries on the classpath. *Root cause:* Spark 4.x raised the minimum Java and Python versions and builds for Scala 2.13 only.
- Missing cluster manager support. *Root cause:* Mesos support was removed in Spark 4.0.

Check the migration guide for the target release for the exact minimum versions. *Fix now:* for dirty data use the `try_` variants that return null on failure, or clean at the boundary:

```python
from pyspark.sql import functions as F
df.select(F.expr("try_cast(raw AS INT)").alias("n"), F.try_divide("a", "b").alias("ratio"))
```

Setting `spark.sql.ansi.enabled=false` restores the old behaviour as a temporary bridge. *Prevent:* run old and new versions side by side on a sample and diff outputs, rebuild environments from lock files, and plan the ANSI cleanup instead of leaving the flag off indefinitely. See [Spark 4.x](#v4).

> **Pitfall:** Turning ANSI mode off to silence errors also silences real data bugs. Use it as a bridge, with a ticket to remove it.

::: deeper
**Reading exit codes.** Spark on YARN reports `Container killed by YARN for exceeding memory limits`; Kubernetes reports `OOMKilled` with exit code 137 in `kubectl describe pod`. A JVM `OutOfMemoryError` is different: the JVM threw it, the executor may log it and continue to die slowly or exit with code 52. Distinguish them because the fixes differ: the container limit is `memory + memoryOverhead (+ pyspark memory)`, while the heap limit is `spark.executor.memory` only. See [Memory management](#memory).

**Why the first loss matters.** Executors report shuffle blocks to the driver. When one disappears, every map output it held is invalidated, which triggers `FetchFailedException` in reducers, a stage resubmission and recomputation of the lost map tasks. If the cause persists (the same skewed partition kills each new executor), the stage fails after `spark.stage.maxConsecutiveAttempts` (default 4). The log of the first lost executor, not the last error, holds the cause.

**A silent driver hazard.** Very wide plans (loops that append `withColumn` hundreds of times, or `union` in a loop) make Catalyst analysis slow and large before any task runs. The symptom is a driver at high CPU and GC with no stage submitted. The fix is to build one projection with `select` or to checkpoint or write between iterations. See [Catalyst](#catalyst).

> **Interview:** "After a Spark 4 upgrade, jobs fail on bad data that used to pass. Why and what do you do?" Model answer: "ANSI mode is on by default in Spark 4.x, so invalid casts, divide by zero and overflow raise errors instead of returning null. I do not blanket disable it. I find the failing expressions from the error class, wrap the dirty-data ones in `try_cast`, `try_divide` and friends or clean the data at the boundary, and use `spark.sql.ansi.enabled=false` only as a time-boxed bridge for jobs I cannot fix immediately. I validate by running old and new Spark on the same sample and diffing outputs."
:::

::: check
?? An executor was killed with exit code 137. Is that a Java heap OOM?
No. It is the container exceeding its memory limit (heap plus overhead plus Python), killed by the OS or resource manager. Fix with overhead or Python memory settings and fewer cores per executor, not only heap.

?? Why does cached data vanish in a job that uses dynamic allocation?
Idle executors holding cached blocks are removed once `cachedExecutorIdleTimeout` expires (default infinity), so lowering it or an override loses the cache.

?? Which setting explains new `CAST_INVALID_INPUT` errors after moving to Spark 4.x, and what is the proper fix?
`spark.sql.ansi.enabled` is true by default. The proper fix is `try_` functions or cleaning the data; disabling ANSI is a temporary bridge.
:::

::: resources
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · ANSI default and behaviour changes
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · what fails under ANSI and the `try_` functions
- Docs: [Running on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · pod lifecycle and decommissioning
- Docs: [Configuration](https://spark.apache.org/docs/latest/configuration.html) · memory, dynamic allocation and driver result limits
- Book: [The Internals of Apache Spark](https://books.japila.pl/apache-spark-internals/) · executor loss handling and block manager
:::

### Wrong, duplicated and unstable results

::: plain
The most dangerous incident is the one where nothing fails. The job turns green, the dashboard loads, and the numbers are wrong. These incidents are found by comparing counts and keys, not by reading the Spark UI, so the habit is to measure the data at each step.
:::

**Drill 11: duplicates after a retry.** *Symptom:* a partition holds each row twice, found by a downstream check or a user. *Evidence:* group by a unique key and count per run id or file modification time; two write times for the same logical data confirm a repeated write. *Root cause:* an append that is not idempotent, retried by a task, the job or the orchestrator after a late failure. Task retries are protected by the commit protocol, but a rerun of the whole job is not. *Fix now:* identify the affected partitions, delete them, and reload. *Prevent:* make the write replace rather than add. Dynamic partition overwrite replaces only the partitions present in the output:

```python
spark.conf.set("spark.sql.sources.partitionOverwriteMode", "dynamic")
df.write.mode("overwrite").partitionBy("dt").parquet(path)
```

Table formats (Iceberg, Delta) add `MERGE` on a unique key and atomic replace, which also makes readers see either the old or the new state. See [Designing jobs for failure](#resilience) and the [lakehouse formats](index.html#lakehouse) in the Data Engineering course.

**Drill 12: the job succeeded but the row count dropped 20%.** *Evidence:* compare counts per step against the last good run (a counter after each major transformation, or the plan metrics in the SQL tab). The step where the ratio changes is the culprit. *Usual causes:* an inner join that lost rows because the key changed type or format (a string with leading zeros against an integer, a case change) or became null upstream; a filter on a column that is now null; a schema change upstream that made a column read as null; or files skipped because of `spark.sql.files.ignoreCorruptFiles` or a malformed-record mode that drops rows silently. *Fix now:* repair the join or schema handling and backfill. *Prevent:* publish only after checks pass: row counts within a tolerance of the trailing average, null rates per key column, and a join-match rate. See [Data and correctness errors](#dataerr) and [Errors and misc](#errorsmisc).

**Drill 13: the same job gives different results on reruns.** *Evidence:* run twice on a frozen input and diff; differing rows cluster in particular keys. *Root causes:* `row_number()` or `first()` over a non-unique ordering, `dropDuplicates` keeping an arbitrary row among duplicates, `limit` without `orderBy`, floating-point sums whose order depends on partitioning, and UDFs using randomness, time or external state. *Fix now:* add a deterministic tiebreaker to every ordering (a unique id as the last sort column), use decimals for money, and mark random UDFs non-deterministic so the optimizer does not duplicate them. *Prevent:* determinism tests that run twice and diff, and a review rule on `first`, `limit` and `dropDuplicates`.

**Drill 14: month-over-month totals disagree after a "harmless" refactor.** A good last drill because it teaches the method: take the two outputs, join them on the business key, and look at the rows that differ before theorising. Differences in a handful of keys suggest tie-breaking or late data; a uniform shift suggests a changed filter, a unit or time zone change, or a type promotion (an integer sum overflowing silently only when ANSI is off).

> **Tip:** Keep a "golden run": a small frozen sample whose output you can diff after every change to a job. It finds wrong-result incidents in code review rather than on the dashboard.

::: deeper
**Why task retries do not duplicate but job reruns do.** The file commit protocol writes task output to a temporary location and commits per task and then per job (`FileOutputCommitter`, with v1 or v2 algorithms, or the cloud-optimised committers on object stores). A failed task attempt's files are discarded, and a retry is safe. A job rerun starts a new commit sequence and appends beside the old files unless the write mode replaces them. On object stores without atomic rename, a job that died during commit can leave a partially visible output, which is a reason to use a table format with transactional commits.

**Speculation and side effects.** With speculation on, two attempts of a task can run, and only one commits, which is safe for Spark's own output but not for side effects such as an HTTP call or a database insert in `foreachPartition`. Make external writes idempotent with a deterministic key, or turn speculation off for the job.

**Non-determinism and retries interact.** If a stage is not deterministic (random sampling, unordered `limit` results used to partition data), a recomputed upstream stage after a fetch failure can produce different rows than the first attempt, and downstream stages that consumed part of the old output become inconsistent. Spark detects some cases (it marks `INDETERMINATE` stages and may fail rather than silently produce wrong results), but the better defence is deterministic transformations and sorting before partitioning by position.

> **Interview:** "Output has duplicates after a retry. How do you fix it and stop it recurring?" Model answer: "I confirm by counting rows per unique key per write time, which shows two writes. I delete and reload the affected partitions. To prevent it, I make the write idempotent: dynamic partition overwrite for file tables, or `MERGE` on the business key or an atomic replace for Iceberg and Delta, so a rerun yields the same state. I also add a uniqueness check on the key before publishing, and avoid non-idempotent side effects inside tasks."
:::

::: check
?? How do you find the step where a pipeline lost 20% of its rows?
Count rows after each major step and compare with the last good run; the first step where the ratio changes is the cause (usually a join on changed keys, a filter on a new null, or skipped corrupt files).

?? Why is `row_number() over (partition by k order by ts)` unstable across reruns, and how do you fix it?
Rows with equal `ts` have no defined order, so the winner varies with partitioning; add a unique column as the final sort key.

?? What makes a write safe to rerun?
It replaces instead of appends: dynamic partition overwrite, a table-format `MERGE` on a unique key, or an atomic replace.
:::

::: resources
- Docs: [Generic file source options](https://spark.apache.org/docs/latest/sql-data-sources-generic-options.html) · corrupt-file and missing-file handling
- Docs: [Writing to tables: save modes](https://spark.apache.org/docs/latest/sql-data-sources-load-save-functions.html) · overwrite and append semantics
- Docs: [Iceberg: Spark writes](https://iceberg.apache.org/docs/latest/spark-writes/) · MERGE, overwrite and atomic commits
- Blog: [Delta Lake: ACID transactions](https://delta.io/blog/) · idempotent and transactional writes
- Repo: [FileOutputCommitter](https://github.com/apache/hadoop/blob/trunk/hadoop-mapreduce-project/hadoop-mapreduce-client/hadoop-mapreduce-client-core/src/main/java/org/apache/hadoop/mapreduce/lib/output/FileOutputCommitter.java) · commit algorithm versions
:::

## Streaming incident drills

A streaming query never finishes, so incidents show up as drift (lag, state size) or as a failure on restart. Evidence comes from the query's progress events (`StreamingQueryProgress`: `inputRowsPerSecond`, `processedRowsPerSecond`, `batchDuration`, `stateOperators`, `eventTime.watermark`) and the Structured Streaming tab of the UI. The mechanics are in [Streaming fundamentals](#ssbasics), [Event time and watermarks](#eventtime), [Stateful operations](#stateful) and [State store internals](#statestore).

### Lag, state growth and restart failures

::: plain
A streaming job is a conveyor belt that never stops. Three things go wrong: the belt runs slower than the boxes arrive (lag), the warehouse at the end of the belt keeps filling because nothing is ever thrown away (state growth), and after a repair the belt will not start because the new machine does not fit the old tracks (restart failure).
:::

**Drill 15: the query falls behind and batch duration keeps growing.** *Symptom:* consumer lag on the Kafka topic rises, end-to-end latency grows. *Evidence:* in the progress events, `processedRowsPerSecond` stays below `inputRowsPerSecond` and `batchDuration` rises batch after batch. Then find which part of the batch grew: the operator durations in the SQL tab for the latest batch, the stage with the longest tail (skew on a hot key, or a hot Kafka partition), the state-store commit time in `stateOperators` custom metrics, or a slow sink. *Root causes:* real input growth beyond capacity; a stateful operator whose state grew so large each batch pays more to load and commit it (drill 16); skew; a slow sink (a database taking row-by-row inserts); or too few input partitions, because a Kafka source creates at least one task per topic partition and cannot parallelise beyond it. *Fix now:* add executors, cap each batch with `maxOffsetsPerTrigger` so batches stay bounded and recover predictably, or raise it deliberately to let large batches amortise overhead. *Prevent:* alert on `processedRowsPerSecond` below input for N batches and on consumer lag growth, load-test at peak plus headroom, and watch state size. See [Streaming operations](#ssops).

[[fig:incidents_stream]]

**Drill 16: state store size grows without bound.** *Symptom:* executor memory or RocksDB disk grows over days; batches slow, then OOM or disk full. *Evidence:* `stateOperators[*].numRowsTotal` and `memoryUsedBytes` in the progress events trend upward and never plateau. *Root cause:* state that nothing evicts: a streaming aggregation, `dropDuplicates` or stream-stream join without a watermark on event time; a watermark on the wrong column or with a very long delay; or `flatMapGroupsWithState` keys that never time out. *Fix now:* add or shorten the watermark (event time bounds define when state can be dropped), add timeouts to custom state, or move to the RocksDB provider for state larger than memory. *Prevent:* a dashboard of state rows and bytes per operator with a growth alert, and a design review that asks, for each stateful operator, "what removes a key?".

**Drill 17: the query will not restart after a code change.** *Symptom:* on start the query fails with an error about incompatible state schema or operator count. *Evidence:* the error names the state store or operator whose stored schema differs from the new plan. *Root cause:* the checkpoint stores state keyed by operator position and with a fixed schema. Adding, removing or reordering stateful operators, changing grouping keys or changing the types of state columns makes the stored state unreadable by the new plan. Changes that do not touch stateful operators (a new filter, a changed projection after the state) are generally allowed. *Fix now:* revert the change, or accept a fresh start: new checkpoint location and a backfill from the source or the lake for the period the state covered. *Prevent:* treat the checkpoint as part of the deployment, test upgrades by restoring a copy of the checkpoint, and read the official list of allowed changes before changing a stateful query. See [Fault tolerance](#ft) and the official [recovering from failures with checkpointing](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) notes.

> **Pitfall:** Deleting the checkpoint to "unstick" a query discards offsets and state together. The query restarts from the configured starting offsets, which may reprocess or skip data.

::: deeper
**What the progress numbers mean.** `inputRowsPerSecond` is the rate data arrived at the source during the batch interval; `processedRowsPerSecond` is rows divided by the time to process them. Equal values mean the query keeps up. A query using a processing-time trigger with duration `T` that regularly takes longer than `T` runs back to back with no idle time, and any further growth becomes lag. `batchDuration` also hides where time went; the `durationMs` map in the progress event breaks it into `addBatch`, `getBatch`, `latestOffset`, `queryPlanning`, `walCommit` and `commitOffsets`. A large `walCommit` or `commitOffsets` points to a slow checkpoint file system (an overloaded HDFS NameNode or a slow object store), a frequent cause of slowness that has nothing to do with Spark compute.

**State store mechanics behind the symptoms.** The default HDFS-backed provider keeps all state of a partition in executor memory as a hash map and writes delta files per batch with periodic snapshots (`spark.sql.streaming.stateStore.minDeltasForSnapshot`, default 10). It therefore costs heap proportional to state size and GC pressure, which is the usual path from state growth to OOM. The RocksDB provider keeps state in off-heap memory and local disk and is the usual choice for large state; it has its own memory and compaction behaviour to monitor. Either way, eviction is driven by the watermark: after each batch, keys whose event time falls below the watermark are removed.

**Version caution.** Newer releases added the `transformWithState` operator, state-store data sources for reading state, and state schema evolution support. Check the official release notes of the exact Spark version before assuming a given change (for example adding a column to state) is supported on restart.

> **Interview:** "A stateful streaming job's memory grows over weeks. What do you check?" Model answer: "The progress events: `numRowsTotal` and `memoryUsedBytes` per stateful operator. If they never plateau, something is not evicting. I check each operator for a watermark on the right event-time column, whether stream-stream join conditions bound time, and whether custom state sets timeouts. Fix: add or shorten the watermark, add timeouts, and move to RocksDB if state is legitimately large. I add an alert on state growth and review every new stateful operator by asking what removes a key."
:::

::: check
?? Which two progress metrics tell you a streaming query is falling behind?
`processedRowsPerSecond` consistently below `inputRowsPerSecond`, and `batchDuration` growing (plus rising source lag).

?? A new stateful aggregation was added to a running query and the restart fails. Why?
The checkpoint holds state for the old operator layout; the new plan expects state that is not in the checkpoint, so recovery is incompatible. Revert or use a new checkpoint with a backfill.

?? State grows forever in `dropDuplicates` on an event id. What is missing?
A watermark on event time (and `dropDuplicatesWithinWatermark` or including the event-time column) so old keys can be evicted.
:::

::: resources
- Docs: [Recovering from failures with checkpointing](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) · official guidance on checkpoints and allowed changes
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · progress reporting and monitoring queries
- Docs: [Structured Streaming: performance tips and state store](https://spark.apache.org/docs/latest/streaming/performance-tips.html) · RocksDB and state tuning
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · state stores, progress reporting and micro-batch execution
- Video: [Spark troubleshooting talks](https://www.youtube.com/results?search_query=spark+troubleshooting+production+failures+data+ai+summit) · Data + AI Summit
:::

### Kafka offsets, duplicates and late data

::: plain
A streaming job reading Kafka is a reader of a newspaper archive that throws out old issues on a schedule. If the reader is away longer than the archive keeps issues, the issues are gone. If the reader finished a page but fell asleep before ticking it off, they read it again on return. And a letter that arrives after the edition closed does not make it into that edition.
:::

**Drill 18: offsets out of range after the query was down.** *Symptom:* on restart the query fails with a message that the requested offsets are no longer available, or logs "data loss" warnings. *Evidence:* compare the checkpointed offsets (the latest file in `offsets/` of the checkpoint) with the topic's earliest offsets per partition; the checkpoint offset is below the earliest. *Root cause:* the downtime exceeded topic retention (`retention.ms` or size limits), or a topic was deleted and recreated, so the saved offsets point at data Kafka has removed. *Fix now:* decide consciously between two options. Set `failOnDataLoss` to `false` on the Kafka source to continue from the earliest available offset and accept the gap (document it, and tell consumers), or backfill the missing period from another copy (the lake's bronze table, a mirror cluster) and then let the stream continue. A topic that was recreated needs a new checkpoint. *Prevent:* alert on consumer lag as a fraction of retention (page when lag exceeds, say, half of retention), set retention with outage length in mind, and land raw events in a lakehouse table so recovery does not depend on retention. See [Spark and Kafka integration](#sparkkafka).

```python
# needs the spark-sql-kafka-0-10 package; syntax-checked only
df = (spark.readStream.format("kafka")
      .option("kafka.bootstrap.servers", "broker1:9092").option("subscribe", "events")
      .option("failOnDataLoss", "false").option("maxOffsetsPerTrigger", 500000).load())
```

**Drill 19: duplicate events in the sink after a failure.** *Evidence:* the same event id twice in the sink, with rows from one micro-batch repeated after a restart time. *Root cause:* Structured Streaming is exactly-once only when both ends cooperate. The checkpoint makes a batch replayable (the same offsets produce the same batch), but a sink that does not make the write atomic or idempotent sees the replay as new data. File sinks track committed batches and are effectively exactly-once; a Kafka sink is at-least-once, and arbitrary `foreachBatch` logic is at-least-once unless you make it idempotent. *Fix now:* deduplicate in the consumer or in a downstream merge, keyed on a stable event id. *Prevent:* in `foreachBatch` use the provided batch id for idempotent writes (`MERGE` on a key, or a transaction that records the batch id), and for Kafka output use the Kafka idempotent producer settings and consumers with `read_committed` only where the pipeline supports transactions. See [Fault tolerance](#ft) and [Kafka transactions](#ktxn).

**Drill 20: late data silently dropped.** *Symptom:* counts in the aggregated output are lower than counts in a raw archive, with no error. *Evidence:* in the progress events, `stateOperators[*].numRowsDroppedByWatermark` is above zero; the dropped rows are older than the watermark (max event time seen minus the delay). *Root cause:* the watermark delay is shorter than real lateness (mobile clients, retries, cross-region replication), so records arriving after the watermark passed their window are discarded by design. *Fix now:* widen the watermark delay, which costs more state and later results, or add a correction path: a periodic batch recompute from the raw archive for closed windows. *Prevent:* measure real lateness (a histogram of arrival time minus event time) before choosing the delay, alert on dropped rows, and keep the raw events. See [Event time and watermarks](#eventtime).

> **Tip:** Say "late data dropped" is a design trade-off, not a bug: lateness tolerance trades result latency and state size for completeness, and the choice should be made with data.

::: deeper
**Why replay is safe in the engine.** Each micro-batch is planned by writing its offset range to the checkpoint `offsets/` log before processing and recording completion in `commits/`. After a crash between the two, the same range is replayed, so the engine's own output stays consistent if the sink commits atomically per batch. The sink contract is what turns this into exactly-once end to end. A sink that appends row by row as it processes cannot tell a replay from new data.

**`failOnDataLoss` is not only for retention.** The option also triggers when topics are deleted and recreated, or when offsets are not found for transient reasons. The message states the condition; read it before choosing `false`. Disabling it without a plan trades a loud failure for silent loss.

**Watermarks are monotonic and global.** The watermark is computed from the maximum event time seen, minus the delay, and does not move backwards. With multiple input streams, the global policy (`spark.sql.streaming.multipleWatermarkPolicy`, default `min`) picks the slowest, so one stalled source holds back eviction and state grows, which connects drill 20 to drill 16. A source that goes idle (no data) can also stall the watermark and delay window results.

> **Interview:** "Your streaming job was down for three days and the Kafka retention is two. What happens and what do you do?" Model answer: "The checkpointed offsets point before the earliest available offset, so the query fails by default with a data-loss error. I choose between accepting the gap with `failOnDataLoss=false` and backfilling the missing day from the raw lake table. For a correctness-sensitive pipeline I backfill by a batch job over the lake for the missing range, then restart the stream from the earliest available offsets. Afterwards I alert on lag as a fraction of retention and keep a raw landing table so retention is no longer the recovery limit."
:::

::: check
?? A streaming query was down longer than topic retention. What are your two options?
Continue with `failOnDataLoss=false` and document the gap, or backfill the lost range from another copy (such as a bronze lake table) and then resume.

?? Why can a replayed micro-batch produce duplicates in a Kafka sink?
The checkpoint replays the same offsets after a failure, but the Kafka sink is at-least-once, so records already written are written again unless downstream is idempotent.

?? Which progress field shows rows lost to the watermark?
`numRowsDroppedByWatermark` in `stateOperators`.
:::

::: resources
- Docs: [Structured Streaming + Kafka integration](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · `failOnDataLoss`, offsets and `maxOffsetsPerTrigger`
- Docs: [Apache Kafka documentation: topic configs](https://kafka.apache.org/documentation/#topicconfigs) · retention settings that bound recovery
- Docs: [Recovering from failures with checkpointing](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) · what replay guarantees
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · exactly-once design and recovery
- Blog: [Uber engineering blog](https://www.uber.com/blog/engineering/) · platform incident stories
:::

## Wrap-up

### Cheat sheet

| Symptom | First evidence and usual cause |
|---|---|
| Slow with same input | Diff runs; SQL tab for join flip; task quantiles for skew; cluster change |
| Fails only on biggest day | Fixed partition count too low; spill then OOM; scale with input or AQE |
| One task far longer than the rest | Max vs median; hot or placeholder key; AQE skew, broadcast, salt |
| Stuck at 99% | Input size, then two thread dumps; hung call vs skew vs bad node |
| Executors lost | Exit code 137 is container memory; heap OOM; disk full; node reclaim |
| Driver OOM after change | New `collect` or `toPandas`; aggregate before collecting |
| Cache recomputes | Idle executors removed; `cachedExecutorIdleTimeout` |
| Upgrade errors on dirty data | ANSI mode default; `try_` functions, time-boxed bridge |
| Duplicates after rerun | Non-idempotent append; dynamic overwrite or MERGE |
| Row count dropped | Count per step; join keys, null filters, skipped files |
| Reruns differ | Unordered `first`, `limit`, `row_number`; add tiebreaker |
| Streaming lag | Processed below input rate; batch duration trend; sink, state, skew |
| State grows | `numRowsTotal` rising; missing watermark or timeout |
| Restart fails | Incompatible state; revert or new checkpoint with backfill |
| Offsets out of range | Downtime beyond retention; `failOnDataLoss` or backfill |
| Late data missing | `numRowsDroppedByWatermark`; widen watermark or correction path |

### Practice

::: try
**1. Say it aloud.** In two minutes, answer: "Yesterday's join stage took 5 minutes, today it takes 2 hours, and no code changed." Use the four steps.
:::

?? Answer to 1
Symptom: one stage, 24 times slower, input bytes unchanged. Confirm: diff the History Server runs, open the SQL tab to see whether `BroadcastHashJoin` became `SortMergeJoin` (statistics lost or a dimension past the broadcast threshold), then check task quantiles for skew and executor count for cluster change. Fix now: a broadcast hint on the small side or a temporary partition increase. Prevent: refresh statistics, alert on duration against the trailing median, and keep hints only where size is guaranteed.

::: try
**2. Streaming triage.** A query reads Kafka and aggregates per user over 1 hour windows. After two weeks, batch duration has doubled and executors hit OOM. Which metrics do you open and what two fixes do you propose?
:::

?? Answer to 2
Open `stateOperators` in the progress events for `numRowsTotal` and `memoryUsedBytes`, and compare input and processed rates. If state never plateaus, check the watermark column and delay and shorten the delay or add a watermark; move to RocksDB if state is legitimately large. Add a state-growth alert.

::: try
**3. Make it idempotent.** A nightly batch writes `append` to a date-partitioned Parquet table and the orchestrator retries on failure. Duplicates appeared. Change the write and name a downstream check.
:::

?? A solution to 3

```python
spark.conf.set("spark.sql.sources.partitionOverwriteMode", "dynamic")
df.write.mode("overwrite").partitionBy("dt").parquet(path)
```

Each rerun replaces only the partitions in its output. Add a uniqueness check on the business key per `dt` before publishing, and prefer an Iceberg or Delta `MERGE` when late corrections must update rows.

::: try
**4. Production incident.** After upgrading to Spark 4.x, a job fails with `CAST_INVALID_INPUT` on a column of user-entered ages. Write the immediate fix and the long-term fix, plus how you validate the upgrade.
:::

?? A solution to 4
Immediate: `try_cast` the column to int (nulls for invalid values) or set `spark.sql.ansi.enabled=false` for this job as a time-boxed bridge. Long term: validate ages at ingestion into a quarantine table, keep ANSI on, and add a data-quality check on null rate after the cast. Validate the upgrade by running 3.5 and 4.x on the same sample and diffing outputs and plans.

### What comes next

The failure sections end here. The next section, [Streaming fundamentals](#ssbasics), starts the streaming part of the course properly: the micro-batch model, sources, sinks, triggers and checkpoints, which are the pieces whose failure modes the streaming drills above relied on.
