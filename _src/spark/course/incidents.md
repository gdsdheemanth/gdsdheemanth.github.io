This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How to answer an incident question

::: plain
Interviewers love "it's 3 a.m. and this job failed" questions because they show how you think. Use the same four-part structure every time:
:::

1. **Symptoms**: what exactly you observe (error, metric, duration, data).
2. **Confirm the cause**: the specific evidence you would check (Spark UI stage metrics, SQL tab, executor logs, exit codes, data counts) and what each would show.
3. **Fix now**: the change that gets today's run through safely.
4. **Prevent**: the structural fix, test or alert so it does not happen again.

Below are worked answers for the most common scenarios. Practise saying each one out loud in about two minutes.

### "The job that took 30 minutes now takes 4 hours"

- **Symptoms:** no failure, just slow. Compare with a good run (History Server).
- **Confirm:** Which stage grew? Input size grew proportionally (data growth) or not (something changed)? Stage quantiles: max ≫ median means new skew. SQL tab: did a broadcast join become a sort-merge join (a dimension grew past the threshold, or statistics changed)? Number of input files: small-file growth? Cluster: fewer executors, lost local SSDs, spot interruptions?
- **Fix now:** depends on cause: broadcast hint for the dimension, salting or AQE thresholds for skew, more shuffle partitions for growth, compaction for small files.
- **Prevent:** duration alerts against history, size-aware partition settings (AQE with a high initial count), regular compaction.

### "One task runs for an hour while the rest finish in a minute"

Skew. Confirm with stage quantiles and shuffle read by task, find the hot key with a `groupBy().count()`, check for null or placeholder keys. Fix with AQE skew join (joins), broadcast, salting, two-phase aggregation (groupBy) or hot-key isolation. Prevent with skew monitoring (max/median ratio alerts) and cleaning placeholder keys upstream.

### "Executors keep getting lost on a big join"

Look at exit codes and container messages. 137 / "exceeding memory limits" means overhead or Python memory: raise `memoryOverhead`, set `pyspark.memory`. Java heap OOM in tasks means oversized partitions or skew: more partitions, skew fixes. "No space left on device" means local disk: bigger disks, less shuffle data. Spot reclamation means decommissioning and shuffle services. Fetch failures follow from any of these.

### "Output has duplicates after a retry"

The write appends and a retry (task, job or orchestrator) wrote some data twice. Confirm by counting duplicates per run id or file timestamp. Fix the data (deduplicate the affected partitions) and make the write idempotent: dynamic partition overwrite, table-format replace, or MERGE on a unique key.

### "The job succeeded but row counts dropped 20%"

Compare counts step by step against the previous run. Usual causes: an inner join losing rows (null keys, key format change upstream, type mismatch), a filter on a column that is now null (upstream schema change), or skipped corrupt files. Fix the join or schema handling and backfill. Prevent with row-count and null-rate checks before publishing.

### "Driver OOM after a code change"

Look at what changed: a new `collect()`, `toPandas()`, a broadcast hint, or a loop building a huge plan. Remove the collect (write and read instead), drop the hint, or restructure the loop. Prevent with code review rules and driver memory alerts.

### "Same input, different results on reruns"

Non-determinism: `row_number()` without a unique ordering, `dropDuplicates` choosing arbitrary rows, `first()` without ordering, `limit` without `orderBy`, floating-point sums, or random or time-dependent UDFs. Add deterministic tiebreakers, use decimals, and mark random UDFs non-deterministic.

### "Stuck at 99%"

The last task never finishes. Check its input size (skew), take thread dumps (blocked on an external call, a lock, an infinite loop), and check whether speculation could help (bad node). Add timeouts to external calls.

### "The upgrade to Spark 4 broke jobs"

ANSI mode errors on dirty data (`CAST_INVALID_INPUT`, `DIVIDE_BY_ZERO`), removed Python 3.8 (and in 4.3, 3.10), JDK 17 requirement, Scala 2.13-only dependencies, Mesos removal, and changed defaults. Fix with `try_*` functions and data cleaning, rebuilt environments and dependencies, and run old and new versions side by side comparing outputs before switching.

### Streaming scenarios

| Scenario | Confirm | Fix |
|---|---|---|
| Falling behind | Processed rate < input rate; batch duration rising; offsets behind latest growing | More resources, rate limits, fix slow operator or sink, fix skew |
| State grows without bound | State rows in progress metrics keep rising | Add or tighten watermark, TTL, eviction logic |
| Cannot restart after code change | Error about incompatible state or schema | Revert, or start a new checkpoint and backfill |
| Offsets out of range | Query was down longer than topic retention | Decide: `failOnDataLoss=false` and accept the gap, or backfill from the lake |
| Duplicates in sink | Kafka sink is at-least-once; batch re-run | Idempotent keys downstream, or a transactional/idempotent sink |
| Late data missing | `numRowsDroppedByWatermark` > 0 | Widen watermark, or add a late-data correction path |

### Check yourself

::: check
?? What are the four parts of a strong incident answer?
Symptoms, how you confirm the cause, the immediate fix, and the prevention.

?? A job slowed from 30 minutes to 4 hours with the same input size. Name three likely causes.
A join switched from broadcast to sort-merge, new skew, small-file growth, or a cluster change such as fewer executors or lost local disks.

?? How do you clean up after duplicates caused by a retried append?
Deduplicate or rebuild the affected partitions, then make the write idempotent with partition overwrite or MERGE.

?? A streaming query restarted after a week down and fails with offsets out of range. What are the options?
Accept the gap with failOnDataLoss=false (and document it) or backfill the missing period from another source such as the lakehouse bronze table.

?? Why might results differ between two runs on the same data?
Non-deterministic operations: unordered row_number or first, arbitrary dropDuplicates, limit without order, floating-point aggregation order, or random UDFs.
:::

## Batch scenarios

The essentials of this area, one topic at a time.

### A daily job that ran in 30 minutes now takes 4 hours

Compare input sizes and stage times with a good run; look for data growth, new skew, a changed join strategy (stats or broadcast), small-file growth, or a cluster change.

### Job fails only on month-end data volume

Partitions sized for normal days overflow memory; scale partitions with input size or let AQE coalesce from a higher number.

### One task runs for an hour while others finish in a minute

Skew. Find the hot key, then use AQE skew join, broadcast, salting or hot-key isolation.

### Executors keep getting lost on a large join

Usually container memory kills or disk full; check exit codes, raise overhead, add partitions or fix skew.

### Driver OOMs after a code change that added a `toPandas`

Remove the collect or aggregate first; reading a large DataFrame into pandas cannot scale.

### Output has duplicates after a retry

The write appends non-idempotently; switch to partition overwrite or a MERGE keyed on a unique id.

### Downstream readers slowed after a new partition column was added

Over-partitioning created many small files; revert or compact.

### Job succeeds but row count dropped 20%

Likely a join on null or changed keys, a filter on a new null, or schema drift; compare counts stage by stage.

### Cost doubled after migrating to a new cluster type

Compare utilization; the new shape may be over-provisioned or lost local SSDs used for shuffle.

### Upgrade from Spark 3.5 to 4.x broke jobs (ANSI mode, Python and Java versions)

ANSI errors on dirty data, removed Python 3.8, JDK 17 requirement and Scala 2.13 dependencies are the usual causes.

### Job stuck at 99%: the last task never finishes (skew, hung external call, speculation off)

Check that task's input size and thread dump; fix skew or add timeouts to external calls.

### A task hangs with no progress: take thread dumps from the Executors tab

The thread dump shows whether it is blocked on I/O, a lock or an infinite loop.

### Cached data disappears and recomputes because dynamic allocation removed executors

Set `cachedExecutorIdleTimeout` deliberately or avoid relying on cache across long idle gaps.

### Same job gives different results on reruns (non-deterministic ordering, `first`, `limit`, UDFs)

Add total orderings and deterministic tiebreakers; mark random UDFs as non-deterministic.

## Streaming scenarios

The essentials of this area, one topic at a time.

### Streaming query falls behind: batch duration grows over time

Compare input and processed rates, check state size growth and slowest operators; add resources, limit rate, or fix state growth.

### State store size grows without bound

A missing or too-late watermark, or keys that never expire; add a watermark, TTL or eviction logic.

### Query fails to restart after a code change

Changes to stateful operators or schema are incompatible with the checkpoint; check the allowed-changes rules.

### Kafka offsets out of range after retention deleted data

The query was down longer than topic retention; decide between `failOnDataLoss=false` and a backfill.

### Duplicate events in the sink after a failure

The sink is at-least-once (for example Kafka); add idempotent keys or dedupe downstream.

### Late data silently dropped

Records arrived after the watermark; measure dropped rows and widen the watermark if needed.
