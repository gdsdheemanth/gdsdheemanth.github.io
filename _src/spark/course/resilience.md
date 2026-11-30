This section is for engineers who already run Spark jobs in production and now want those jobs to survive the ordinary failures of a real platform: a task that dies, an executor that is lost, an orchestrator that retries, a person who re-runs yesterday's job by hand. It assumes [Execution model and scheduling](#sched) (tasks, stages and retries), [Reading and writing data](#io) (file formats and write modes), [Data, schema and correctness errors](#dataerr) (the wrong-results failures that a gate has to catch) and [Shuffle failures](#shufflefail) (how stage retries come about).

**What you will be able to do afterwards**

- Explain why every step of a pipeline must be safe to run twice, and make a batch job idempotent with partition-level overwrite, keyed `MERGE` or deterministic upserts.
- Describe what a Hadoop output committer does from task attempt to job commit, compare algorithm v1 and v2, say where `_SUCCESS` fits, and choose between file committers, cloud committers and table-format commits.
- Design restartable jobs, backfills and a late-data policy, and say how a Structured Streaming checkpoint differs from a batch watermark of processed data.
- Build a data quality gate (counts, nulls, duplicates, schema contract, freshness) that decides whether a run is published, and know when to use Deequ or Great Expectations.
- Place each retry at the right layer (task, stage, orchestrator, backfill), set the relevant Spark configs, and write alerts, runbooks and a blameless post-mortem.

**The mental model.** Failure is not an exception, it is a routine event, so a resilient pipeline is built from steps that can be repeated. Two properties carry almost all of the weight. **Idempotence** means that running a step again with the same input leaves the same final state. **Atomicity** means that a reader sees all of a run's output or none of it. Everything else in this section is machinery for achieving one of the two, for noticing when a run is wrong (quality gates, alerts) or for choosing who is allowed to repeat what (retry policy).

[[fig:resilience_layers]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Safe writes: repeatable and all-or-nothing

Spark retries tasks, the driver re-runs stages, speculation starts duplicate attempts, orchestrators re-run jobs and people re-run backfills. All of these are fine only if the output of a step ends in the same state however many times it ran and however far a failed run got. The two topics below build that guarantee from the outside in: first what a run is *responsible for* (so that repeating it replaces rather than adds), then how its output becomes visible (so that nobody reads half of it).

### Idempotent jobs: re-running gives the same result

::: plain
Think of painting a numbered parking bay. Painting bay 14 again leaves one bay 14. Adding a new bay each time you are told to "make a bay" leaves a car park full of copies. An idempotent job is the first kind: its instruction names *which* bay, so doing it twice, or five times after a power cut, still gives the same car park.
:::

**What it is.** A job is idempotent when running it again with the same input produces the same final state, whatever happened to earlier attempts. The test is simple: run it twice and compare. Most pipeline bugs of the kind "numbers doubled after the retry" are a plain `append` that was repeated.

**The unit of responsibility.** Every run must have a clear answer to "what does this run own?". For a daily batch it is the partition of that day. For an entity table it is the set of keys in the input. The write then *replaces* that unit instead of adding to it. There are four standard ways to do this, with different trade-offs:

| Technique | How it works | Good for | Watch out for |
|---|---|---|---|
| Partition overwrite (`partitionOverwriteMode=dynamic`) | Replaces only partitions that appear in the output | Date-partitioned file tables | Not atomic across partitions on file systems; the default mode is *static* |
| Table-format replace (`replaceWhere`, `INSERT OVERWRITE`, Iceberg dynamic overwrite) | One transactional commit swaps old files for new | Any lakehouse table | Needs a predicate that matches exactly what the run owns |
| `MERGE` on a unique key | Updates matches, inserts the rest | Entity tables, CDC, late corrections | Source must be unique on the key or the merge fails or duplicates |
| Upsert into an external system | `INSERT ... ON CONFLICT` or `PUT` keyed by a deterministic id | Databases and APIs | The id must come from the data, never from a counter or a timestamp taken at run time |

**Static versus dynamic overwrite.** Spark's `mode("overwrite")` on a partitioned file table is dangerous by default. With `spark.sql.sources.partitionOverwriteMode=static` (the default) it deletes *every* partition under the path before writing, so re-running one day removes all other days. With `dynamic` it replaces only the partitions present in the new data. On Spark 4.3.0:

```python
spark.conf.set("spark.sql.sources.partitionOverwriteMode", "dynamic")
def run(day):
    d = raw.filter(F.col("event_date") == day).groupBy("event_date").agg(F.sum("v").alias("total"))
    d.write.mode("overwrite").partitionBy("event_date").parquet(out)
# run("2026-11-12"); run("2026-11-13"); run("2026-11-13"); run("2026-11-13")
# partitions: event_date=2026-11-12 (total 3), event_date=2026-11-13 (total 7), no duplicates
# switch the mode to static and run("2026-11-13") again: only event_date=2026-11-13 remains
```

[[fig:resilience_overwrite]]

**Deterministic outputs.** Replacement only helps if the same input yields the same output. Sources of non-determinism that break idempotence are `current_timestamp()` stored as data, `uuid()` or `rand()` without a seed, `monotonically_increasing_id()` (depends on partitioning), reading "latest" of a mutable table instead of a pinned snapshot or date, and ordering-dependent logic such as `first()` without an `orderBy`. Derive ids by hashing business columns, take the processing time from the orchestrator's logical date (an argument), and read inputs by an explicit date or table version.

> **Pitfall:** The default `static` mode plus a one-day rerun on a date-partitioned path silently deletes the whole table history. The write succeeds and the job is green. Set `dynamic` mode for the session, or better, move the table to a format with transactional `replaceWhere` or `INSERT OVERWRITE`.

> **Tip:** Pass the date as a parameter and filter the *input* by it, and name the output by it. A job that has no hidden clock and no hidden "latest" is nearly idempotent by construction. See [Data Engineering: lakehouse formats](index.html#lakehouse) for transactional overwrite and merge.

::: deeper
**What dynamic overwrite does under the hood.** With dynamic overwrite, `SQLHadoopMapReduceCommitProtocol` (the default `spark.sql.sources.commitProtocolClass`) does not write into the table directory directly. Tasks write into a staging directory named `.spark-staging-<jobId>` under the target path, in `<partition>/part-...` layout. At job commit it computes the set of partitions that were written, deletes exactly those partition directories in the target, then renames each staged partition directory into place. Two consequences follow. A partition is replaced by delete-then-rename, so there is a short window where a reader can see the partition missing, and a crash between the two steps leaves a deleted partition and the staged data still in `.spark-staging-*`. And the rename step is cheap on HDFS and expensive on object stores, which is why cloud-native committers and table formats exist (next topic).

**Idempotence for streaming sinks.** Structured Streaming gives *exactly-once* for file sinks through a commit log in the sink's `_spark_metadata` directory, and *at-least-once* for most other sinks, which makes idempotence the sink's job. In `foreachBatch`, the function receives `(df, batch_id)`. A micro-batch that failed after the sink write but before the offset commit is replayed with the **same batch id and the same input**, so the write must be keyed by it: overwrite the partition named by `batch_id`, or use a merge on a key, or use the table format's idempotent-write options (Delta Lake accepts an application id and a version for exactly this purpose). Writing a plain `append` in `foreachBatch` gives duplicates after a restart. See [Fault tolerance and exactly-once](#ft) for the checkpoint protocol.

**`MERGE` is idempotent only when the source is.** Replaying the same change batch is safe when the merge matches on a key and the update overwrites with the batch's values. It is not safe for increments (`SET balance = balance + delta`), because applying a delta twice counts it twice. For counters, store the facts and recompute, or store the last applied batch id in the target and skip batches already applied.

**Spark-side duplicates are different.** A task that is retried or speculated produces the same rows twice *on the executor*, but only one attempt's output is committed, because the output committer commits a single attempt per task. This protects file outputs. It does *not* protect side effects performed inside the task (an HTTP call, an insert into a database in `foreachPartition`): those run once per attempt. Side effects must be keyed upserts, or must move to a post-commit step.

> **Interview:** "How do you make a daily Spark job idempotent?" A senior answer: "The run owns one date partition. I parameterize the job by logical date, filter the input by it, make the transformation deterministic (no wall clock or random ids in the data), and write with dynamic partition overwrite or a table-format `replaceWhere`, so a rerun replaces that day and nothing else. For entity tables I use `MERGE` on a unique key and check that the source is unique. For external sinks I use upserts keyed by a derived id. Then I test it by running the job twice and comparing the outputs, and I make downstream jobs read only committed data."
:::

::: check
?? Why is `mode("overwrite")` dangerous on a date-partitioned path by default?
`partitionOverwriteMode` defaults to `static`, which deletes all partitions under the path before writing, so rerunning one day removes every other day. Use `dynamic` or a transactional table format.

?? Name three ways a transformation can be non-deterministic and break idempotence.
Wall-clock values stored as data, unseeded `rand()` or `uuid()` (and `monotonically_increasing_id()`), reading a mutable "latest" instead of a pinned date or version, and order-dependent logic without `orderBy`.

?? A `foreachBatch` sink appends each micro-batch. What happens after a restart and how do you fix it?
A micro-batch that failed after the write but before the offset commit is replayed with the same `batch_id`, so appends duplicate. Key the write by `batch_id` (overwrite its partition) or merge on a unique key.
:::

::: resources
- Docs: [Spark SQL data sources: save modes](https://spark.apache.org/docs/latest/sql-data-sources-load-save-functions.html#save-modes) · overwrite, append and ignore semantics.
- Docs: [Structured Streaming: using foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) · the batch id and the idempotent-write recipe.
- Docs: [Spark SQL performance tuning and configuration](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · where session configs such as `spark.sql.sources.partitionOverwriteMode` are documented.
- Docs: [Delta Lake: selective overwrite with replaceWhere](https://docs.delta.io/latest/delta-batch.html#overwrite) · transactional, predicate-based replacement.
- Docs: [Apache Iceberg: dynamic overwrite and MERGE](https://iceberg.apache.org/docs/latest/spark-writes/) · the same guarantees in Iceberg.
- Book: [The Internals of Spark SQL: InsertIntoHadoopFsRelationCommand](https://books.japila.pl/spark-sql-internals/logical-operators/InsertIntoHadoopFsRelationCommand/) · where overwrite modes are applied during a file write.
:::

### Atomic outputs: output committers, `_SUCCESS` markers and table-format commits

::: plain
Imagine a shop window being re-dressed. If staff work in the window while the street watches, passers-by see half a display. If they build the new display in the back room and swap the whole thing in one move, nobody ever sees the mess. An output committer is the back room and the swap, and the `_SUCCESS` file is the sign on the door that says "finished".
:::

**What it is and why it exists.** A distributed write is many tasks writing many files, and any of those tasks can fail, be retried or run twice (speculation). The **output committer** is the protocol that makes the outcome well-defined: each task attempt writes to its own private location, exactly one attempt per task is *committed*, and the job as a whole is committed once, only after every task has committed. Spark delegates to Hadoop's `OutputCommitter` through a Spark class, `FileCommitProtocol`, whose default implementation for DataFrame writes is `SQLHadoopMapReduceCommitProtocol`.

**The steps of a file write.**

1. **Setup job.** The driver creates the staging area (`_temporary` under the output path for the Hadoop `FileOutputCommitter`).
2. **Setup task.** Each task attempt writes to a unique attempt directory such as `_temporary/<appAttempt>/_temporary/attempt_<id>/`. Two attempts of the same task never touch the same files.
3. **Task commit.** When a task attempt finishes, the driver (via the commit coordinator) allows *one* attempt per task to commit; the others are aborted and their directories discarded. This is what makes speculation safe.
4. **Job commit.** After all tasks are committed, the driver publishes the result and writes a **`_SUCCESS`** file in the output directory. Spark's setting for this is the Hadoop property `mapreduce.fileoutputcommitter.marksuccessfuljobs`, which is on unless it is switched off.
5. **Abort.** If the job fails, the driver aborts it and deletes the staging area.

**Algorithm v1 versus v2.** The Hadoop file committer has two algorithms, chosen by `mapreduce.fileoutputcommitter.algorithm.version` (set from Spark as `spark.hadoop.mapreduce.fileoutputcommitter.algorithm.version`; on Spark 4.3.0 the value in the Hadoop configuration is 1):

| | Algorithm v1 | Algorithm v2 |
|---|---|---|
| Task commit | Renames the attempt directory into the job staging area | Renames each file straight into the final output directory |
| Job commit | Single-threaded driver pass renames everything into the final location | Nothing left to move, only writes `_SUCCESS` |
| If the job fails midway | Final directory untouched, the job can be aborted cleanly | Files of committed tasks are already visible: partial output |
| Cost on HDFS | Two renames, both cheap (metadata) | One rename, cheaper at job commit |
| Cost on object stores | Rename is copy plus delete, serial at job commit: very slow | Same copy cost, moved into the tasks, and still not atomic |

Neither algorithm is safe on a plain object store, because object stores have no atomic directory rename. v2 is faster but gives up the property that matters most here: a failed or killed job can leave files from tasks that did commit. The Hadoop documentation itself warns about this, which is why v2 is not a good default when readers can look at the directory while the job runs.

[[fig:commitProtocols]]

**Cloud committers.** For S3 and S3-compatible stores such as MinIO, the S3A connector offers committers that avoid renames entirely. The **magic committer** has each task write its files as an S3 *multipart upload* but not complete it: the data is uploaded, yet invisible, and the pending upload metadata is saved. At job commit the driver completes all the pending uploads, so the objects appear with no copy. The **staging committers** (`directory` and `partitioned`) write task output to local disk, upload it at task commit as pending multipart uploads, and complete them at job commit. Enabling them in Spark needs the `spark-hadoop-cloud` module on the classpath and three settings:

```properties
spark.hadoop.fs.s3a.committer.name                   magic
spark.sql.sources.commitProtocolClass                org.apache.spark.internal.io.cloud.PathOutputCommitProtocol
spark.sql.parquet.output.committer.class             org.apache.spark.internal.io.cloud.BindingParquetOutputCommitter
```

These are the settings described in the Spark documentation on committing work into cloud storage; they need the cloud module, so they cannot be exercised with the plain PySpark wheel. Read the committer section of the Spark cloud-integration page for the exact list for your Hadoop version, and set the magic committer's enable flag if your Hadoop build requires it. On Google Cloud, Cloud Storage has the same problem (renames are copies), which is a strong argument for writing to Iceberg or Delta there rather than raw Parquet.

**Table-format commits.** Delta, Iceberg and Hudi sidestep the committer issue. Tasks write new data files that no reader knows about. The commit is **one atomic metadata operation**: Delta appends a JSON entry to its transaction log, Iceberg atomically swaps the table's metadata pointer. Readers see the old snapshot or the new one. Concurrent writers are detected by optimistic concurrency, and the files of a failed run are simply never referenced. This is the strongest guarantee and the default recommendation for anything that other jobs read.

**Partial writes and how to clean them.** A killed driver can leave `_temporary` directories, `.spark-staging-*` directories, or orphan files from aborted attempts. Rules that keep this safe:

- Readers must never start from "files exist in the folder". They start from `_SUCCESS`, from a table version, or from an orchestrator dependency.
- Treat `_temporary` and `.spark-staging-*` as garbage after the owning application has ended. Delete them in a maintenance job, only when no run with that output path is active.
- For table formats, use the format's own clean-up (`VACUUM` for Delta, `expire_snapshots` and `remove_orphan_files` for Iceberg), with a retention longer than the longest running reader or job.
- If `_SUCCESS` is your contract, delete it at the *start* of a rerun and let the job commit recreate it. A stale marker from yesterday's run makes a half-written folder look complete.

> **Pitfall:** `_SUCCESS` says only "the job commit ran". It says nothing about row counts or correctness, and with algorithm v2 a failed job has no marker but may leave visible files. Treat it as a completion signal, never as a quality signal.

::: deeper
**Internals.** `FileFormatWriter.write` creates the job via `FileCommitProtocol.instantiate` (class from `spark.sql.sources.commitProtocolClass`), calls `setupJob`, runs one write task per partition (each calling `setupTask`, writing through a `OutputWriter`, then `commitTask`) and finally `commitJob` with the collected `TaskCommitMessage`s. In `HadoopMapReduceCommitProtocol`, `newTaskTempFile` decides the attempt path and for dynamic partition overwrite uses the `.spark-staging-<jobId>` directory described earlier. `OutputCommitCoordinator` on the driver answers each task's `canCommit` request, granting it to exactly one attempt, which is the reason a speculative duplicate cannot corrupt the output.

**Failure modes that appear in logs.** `FileAlreadyExistsException` on a retry means a committer reused a path (often a custom committer without per-attempt directories). `Job aborted due to stage failure ... Task failed while writing rows` followed by `Failed to commit task` points at a task commit failure, usually rename or permission problems. A slow job commit with no running tasks in the UI (a long gap at the end of a job with tiny task time) is algorithm v1 renaming thousands of files on an object store, and is the textbook reason to move to a cloud committer or a table format. On HDFS, renames are metadata operations and this symptom does not appear.

**Cleanup safety on object stores.** Aborted multipart uploads cost money and are invisible in listings. Configure an S3 lifecycle rule that aborts incomplete multipart uploads after a few days, and use the S3A committer tools to clean up pending uploads of a failed job. MinIO supports multipart uploads in the same way.

**Visibility guarantees of file commits.** Even algorithm v1 is atomic only per directory rename. Writing to many partition directories means many renames, so there is no single instant at which the whole output appears; a reader listing during job commit can see some partitions new and some old. Only a table-format commit has a single linearization point, which is why "we have ordering problems between jobs" is usually answered with a table format and not with a faster committer.

> **Interview:** "Why not just use algorithm v2 for speed?" A senior answer: "v2 renames files into the final directory at task commit, so a job that fails or is killed after some tasks committed leaves partial output that readers can already see, and a retried job can mix old and new files. It is faster at job commit but gives up atomicity. On HDFS I stay on v1 (renames are cheap). On object stores the real fix is not v2 but a cloud committer such as the S3A magic committer, or better a table format whose commit is one atomic metadata write."
:::

::: check
?? What does a task commit achieve in the output committer protocol?
It promotes one attempt's private output; the commit coordinator grants the right to exactly one attempt per task, so retried or speculative duplicates cannot corrupt the output.

?? Why is algorithm v2 risky for readers?
It renames each task's files to the final directory at task commit, so a job that fails midway leaves visible partial output.

?? How does the S3A magic committer avoid renames?
Tasks upload files as pending multipart uploads; the driver completes them at job commit, so objects appear without any copy.

?? Is `_SUCCESS` a quality signal?
No. It only records that the job commit ran. Quality needs a gate, and visibility needs a table commit or an orchestrator dependency.
:::

::: resources
- Docs: [Committing work into cloud storage](https://spark.apache.org/docs/latest/cloud-integration.html#committing-work-into-cloud-storage-safely-and-fast) · the official Spark page on cloud committers and the settings they need.
- Docs: [Hadoop: S3A committers](https://hadoop.apache.org/docs/stable/hadoop-aws/tools/hadoop-aws/committers.html) · magic and staging committers explained, including failure and cleanup.
- Docs: [Hadoop: committer architecture](https://hadoop.apache.org/docs/stable/hadoop-aws/tools/hadoop-aws/committer_architecture.html) · the committer contract.
- Paper: [Delta Lake: high-performance ACID table storage over cloud object stores](https://www.vldb.org/pvldb/vol13/p3411-armbrust.pdf) · why a log-based commit is atomic on object stores.
- Spec: [Apache Iceberg table spec](https://iceberg.apache.org/spec/) · snapshots and the atomic metadata swap.
:::

## Running it for real: restarts, backfills, checks and retries

Safe writes make any single step repeatable. The next question is how a whole pipeline behaves over weeks: where it resumes after a failure, how it rebuilds history, how it avoids publishing wrong numbers, and which layer of the stack should retry what. The topics below move from state (what has been processed) to judgement (is the output right) to control (who retries) and finally to people (alerts, runbooks, post-mortems).

### Restartability, backfills and late-arriving data

::: plain
A night-shift cleaner works down a list of rooms and ticks each one off. If the alarm goes at room 40, the next shift starts at room 41 instead of room 1, and if someone reports that room 12 was missed, the cleaner can redo room 12 alone. A restartable pipeline keeps that list (what is done) and can redo any single room (any single date) on demand.
:::

**Three questions decide the design.** After a failure, where do I resume? When history must be rebuilt, how do I run a range? When data shows up late, what happens to numbers I already published?

**Resuming: what counts as "done".** There are three common ways to record progress, with very different failure behaviour:

| Method | How it works | Strength | Weakness |
|---|---|---|---|
| Partition-level completeness | Each run owns a date partition; "done" is a committed partition or table version for that date | Simple, rerunnable, no extra state | Needs a naming convention and a commit signal |
| High-water mark | A control table stores the last processed timestamp or id; next run reads newer data | Cheap incremental reads | Breaks on late data, on clock skew and when a run commits but fails to advance the mark |
| Streaming checkpoint | Spark stores offsets and state in the checkpoint folder | Exactly-once bookkeeping done for you | Tied to the query: change the query shape and the checkpoint may be unusable |

For batch work, partition-level completeness is the most robust: the unit of work, the unit of output and the unit of recovery are the same thing, a date. A high-water mark is fine for append-only sources with strictly ordered keys, but write the new mark *in the same transaction as the data* (or derive it from the data), otherwise a crash between the two steps loses or repeats a range.

**Multi-step pipelines.** Persist each step's output as a table or a committed partition, and let each step skip itself if its output for that date is already complete and its inputs have not changed. A failure in step 4 then reruns step 4 only. Avoid caching intermediate results only in memory (`cache()`) across steps that may be retried by an orchestrator: a retry is a new application and the cache is gone.

**Streaming restarts.** A Structured Streaming query keeps a checkpoint directory with the source offsets of each micro-batch (`offsets`), the record of batches that completed (`commits`), operator state (`state`) and query metadata. On restart Spark reads the last planned offsets and replays the last uncommitted batch, which together with an idempotent or transactional sink gives end-to-end exactly-once. Rules: never delete a checkpoint to "fix" a job unless you intend to reprocess from the configured start position; keep one checkpoint per query; keep it on reliable storage; and plan which source or state changes are compatible. [Fault tolerance and exactly-once](#ft) and [Streaming operations](#ssops) cover the protocol and the compatibility rules.

**Backfills.** A backfill is the normal job run for a historical range. It works when the job takes a date range as parameters, is idempotent per date, and reads inputs by date or version rather than "latest". Practical rules:

1. Run one task instance per date, in parallel but capped, so a 90-day backfill does not take the cluster or the source database down. In an orchestrator this is a concurrency limit on the pipeline.
2. Write each date with partition-level overwrite or a transactional replace, so the backfill can be interrupted and restarted.
3. For large rewrites, build the new data in a separate location or branch and swap it in once validated, so readers never see a half-backfilled history.
4. Decide up front what happens downstream. A rebuilt day changes every aggregate computed from it, so the dependent dates, dashboards and exports need to be rebuilt or marked stale.
5. Run the same quality gate on backfilled data as on daily data.

[[fig:resilience_backfill]]

**Late-arriving data.** Records can arrive after the day they belong to has been processed: mobile clients that are offline, partner files, replays. Keep two timestamps per record, the **event date** (when it happened) and the **ingestion date** (when it landed). Then there are three policies, which can be combined:

- **Trailing window.** Every daily run rebuilds the last N event dates (for example 3), so records up to N days late are absorbed with no special code. Cost is N times the compute, so choose N from the measured lateness distribution (for example the 99th percentile), not a guess.
- **Affected-partition reprocessing.** Read only newly ingested data, find which event dates it touches, and rebuild exactly those partitions. Cost follows the late volume, and this scales to long delays.
- **Correction path.** Beyond a cut-off, route late records to a corrections table and publish them as adjustments, or open a ticketed backfill. Published financial or contractual numbers often must not change silently.

Decide explicitly whether published numbers may change, and tell consumers. In streaming, the watermark of Structured Streaming plays the same role: it states how late data may be before it is dropped. [Event-time processing and watermarks](#eventtime) covers it.

> **Pitfall:** A high-water mark on *ingestion* time looks safe and breaks on late files that land with an older modified time than the mark, or on a run that committed data but failed before advancing the mark. Derive the mark from committed data, and prefer date partitions as the unit of progress.

::: deeper
**Checkpoint internals.** In a micro-batch query, the driver's `MicroBatchExecution` first writes the planned offset range of batch N to `offsets/N` (a write-ahead log), runs the batch, then writes `commits/N`. After a crash: if `offsets/N` exists but `commits/N` does not, batch N is rerun with the *same* offset range, so the output depends only on the checkpoint, not on what the source holds now. That is why sinks must treat a repeated batch id as a repeat. Rate-limited sources (`maxOffsetsPerTrigger`, `maxFilesPerTrigger`) store the chosen range, so a restart does not re-decide it.

**Why changing a query can break a checkpoint.** Stateful operators store state per operator id and schema. Changing the aggregation keys, adding a stateful operator, or reordering stateful operators can make old state unreadable or silently wrong. The structured streaming guide lists changes that are allowed and not allowed between restarts. The robust answer for an incompatible change is a new checkpoint plus a bounded replay from the source (or from a snapshot table) into a separate target, validated before switch-over.

**Backfill into a streaming table.** Backfilling a table that a stream also writes needs care: a plain overwrite can collide with the streaming commit. With table formats the usual pattern is to let the batch backfill write through the table's transaction (with conflict detection) and to pause or isolate the stream for the affected partitions, or to backfill a separate table and swap.

**Incremental reads from table formats.** Delta change data feed and Iceberg incremental snapshot reads turn "what is new" into a function of committed table versions, which solves most high-water-mark problems because the mark is the version, committed atomically with the data. Ask of any incremental scheme: if the job crashes at the worst moment, can it lose or repeat a range?

**Late data and idempotence together.** A trailing window works only because each daily run is idempotent per event date: rebuilding day D-1 on day D replaces it. If the job appended, a trailing window would multiply the data. This is why idempotence comes first in the section and every other technique assumes it.

> **Interview:** "A dashboard shows yesterday's numbers changing. How do you design for late data?" A senior answer: "I first measure lateness, event time against ingestion time, to see the distribution. Then I pick a policy: a trailing rebuild window sized to the 99th percentile for routine lateness, plus a corrections path or backfill for anything beyond it, and I agree with consumers which published numbers may change. Rebuilds are safe because each date is overwritten idempotently. In streaming I use a watermark for the same purpose, and I monitor the amount of data dropped as late so the cut-off is evidence-based."
:::

::: check
?? Why is "done" best defined per date partition in batch pipelines?
The unit of work, output and recovery are the same, so a rerun or backfill replaces exactly one unit and no extra state can go out of sync.

?? Why is a high-water mark risky?
Late data below the mark is skipped, and a crash between writing data and advancing the mark loses or repeats a range, unless the mark is committed atomically with the data.

?? Name the three late-data policies.
Trailing window rebuild, reprocessing only the affected event dates found from newly ingested data, and a correction path (adjustments or a ticketed backfill) beyond a cut-off.
:::

::: resources
- Docs: [Structured Streaming: recovering from failures with checkpointing](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#recovering-from-failures-with-checkpointing) · what the checkpoint holds and the rules for it.
- Docs: [Structured Streaming guide: handling late data and watermarking](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · watermark semantics.
- Docs: [Delta Lake: change data feed](https://docs.delta.io/latest/delta-change-data-feed.html) · incremental reads keyed by table version.
- Docs: [Apache Airflow: catchup and backfill](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html#catchup) · running a DAG over a past date range.
- Paper: [Structured Streaming: a declarative API for real-time applications in Apache Spark](https://people.eecs.berkeley.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the commit log and exactly-once design.
- Course: [Data Engineering course: orchestration and system design](index.html#design) · scheduling, backfills and dependencies in the wider platform.
:::

### Data quality gates

::: plain
A bakery checks each tray before it goes in the shop window: right count, no burnt loaves, label correct. It is much cheaper to throw away one bad tray in the kitchen than to apologise to the customers who bought it. A quality gate is that check, placed between "the job finished" and "the data is published".
:::

**What it is.** A data quality gate is a set of automatic assertions evaluated on a run's output, *before* it becomes visible to consumers. A passing run is published; a failing one stops, alerts and leaves the previous good state in place (or quarantines only the bad rows). Gates matter because many serious failures are not exceptions: the job succeeds and writes wrong data. [Data, schema and correctness errors](#dataerr) lists how those happen. Resilience means catching them where they can still be contained.

**What to check.** Choose a few checks per table that map to real failure modes:

| Class | Example checks | Catches |
|---|---|---|
| Volume | Row count within a band of the previous days or the same weekday last week; non-zero | Empty or doubled inputs, dropped partitions, a join that fans out |
| Completeness | Null rate of key columns below a threshold; all expected partitions or sources present | Broken upstream extract, renamed field |
| Uniqueness | Primary key unique; no duplicate natural keys | Re-run duplicates, join explosions |
| Validity | Values in a domain (status in a set, amounts non-negative, timestamps in range) | Bad parsing, unit changes |
| Referential | Foreign keys exist in the dimension; orphan rate below a limit | Late dimension loads |
| Schema contract | Column names, types, nullability match an agreed schema | Silent type changes, new or dropped columns |
| Freshness | Max event time close to now, or the source delivered by its deadline | Stalled upstream, a stuck stream |
| Distribution | Sum, mean or share of categories within learned bounds | Subtle logic errors, partial data |

**Cost and placement.** Every check is a Spark job, so compute all metrics in **one pass** over the output (one aggregation with many expressions) rather than one `count()` per check, and where possible reuse numbers the write already produced. Put the gate between write-to-staging and publish, as in the figure: the job writes to a location or table version that consumers do not read, runs the gate, and publishes only if it passes. Publishing is then a cheap atomic step (table commit, partition swap, pointer update).

[[fig:resilience_gate]]

A compact gate on Spark 4.3.0:

```python
m = out.agg(F.count("*").alias("rows"),
            F.sum(F.col("user_id").isNull().cast("int")).alias("null_users"),
            (F.count("*") - F.countDistinct("order_id")).alias("dup_orders")).first().asDict()
problems = [name for name, bad in [("null user_id", m["null_users"] > 0),
            ("duplicate order_id", m["dup_orders"] > 0),
            ("row count out of band", not 0.8 * yesterday <= m["rows"] <= 1.5 * yesterday)] if bad]
if problems: raise RuntimeError(f"quality gate failed: {problems}")
```

On a four-row test frame with one null `user_id` and one repeated `order_id`, `problems` is `['null user_id', 'duplicate order_id']` and the row count passes.

**Hard fail or quarantine.** A **blocking** gate stops the pipeline: right for key uniqueness, schema contract, zero rows and anything that would mislead consumers. A **quarantine** gate sends offending rows to a side table with a reason column and lets good rows through: right for record-level validity in high-volume event data, provided the quarantine volume is itself monitored and has an owner. Severity levels (block, warn, record) keep the gate from becoming noise that people learn to ignore.

**Schema contracts.** Read with an explicit schema and an error mode that fails on bad records (`mode="FAILFAST"` for CSV and JSON) rather than inferring and null-filling; compare the output schema to the contract before publishing; and let the table format enforce types and constraints on write (Delta supports `NOT NULL` and `CHECK` constraints, and both Delta and Iceberg reject writes whose schema does not match unless schema evolution is switched on).

**Tools.** **Deequ** (a Scala library from Amazon, running on Spark) expresses checks as code (`VerificationSuite`, `Check`), computes metrics in few passes, stores metrics in a repository over time and supports anomaly detection on those series. **Great Expectations** is a Python framework with named expectations grouped into suites, validation runs, data docs and integrations for orchestrators and Spark DataFrames. Both are optional: a handful of hand-written assertions covers most needs, and tools earn their keep when many tables and teams share the same checks and want history and reports.

> **Pitfall:** A gate that compares to *yesterday* will pass a slow decline forever and fire on every holiday. Compare with the same weekday, use a band wide enough for normal variation, and keep a longer-term baseline.

::: deeper
**Metric reuse.** Spark gives you counts for free: the write's task metrics report `numOutputRows` for the written files (visible in the SQL tab and via a `QueryExecutionListener`), so a row-count check does not need a second scan of the output. For table formats, row counts and min/max statistics are in the metadata and can be read without scanning data.

**Where gates fail.** Gates that run after publication are alarms, not protection. Gates that run on a sample can miss rare corruption. Gates whose thresholds are tuned until they never fire are decoration. Gates that check only the output miss errors that are consistent between input and output (a bad upstream). The strongest set combines input checks (is the source complete), transformation checks (row-count reconciliation across a join: rows in, rows out, rows rejected) and output checks.

**Reconciliation checks.** The most valuable invariant is conservation: every input record is either in the output, in the reject table or counted as filtered. `in = out + rejected + filtered` caught join explosions and silent drops (see [Joins](#joins) for the fan-out and key-type pitfalls) in many incident reports because it needs no domain knowledge.

**Gate in the orchestrator or in the job?** In the job, the gate has the DataFrame and can quarantine rows. As a separate orchestrator task it can be owned by a different team, rerun alone, and block downstream tasks cleanly, with the status visible as a task result. A common split: record-level validation inside the job, dataset-level gates as a following task that blocks publication.

> **Interview:** "A job succeeded but the revenue dashboard is wrong. How do you prevent a repeat?" A senior answer: "First find which class of failure it was, volume, duplicates, nulls, schema or logic, and add the cheapest check that would have caught it, evaluated before publication on a staging output, for example key uniqueness and a reconciliation of input to output rows. Blocking checks stop publication and alert; softer checks go to quarantine and a dashboard. The previous good version stays live, so consumers see stale but correct data instead of fresh and wrong data. I add the check to the pipeline, not as a one-off query, and I review its false-positive rate so people keep trusting the alert."
:::

::: check
?? Why compute all quality metrics in one aggregation?
Each separate check is another scan of the output; one aggregation with many expressions gives all metrics in a single pass.

?? When should a failed check quarantine rows rather than block the run?
For record-level validity problems in high-volume data where good rows are still correct to publish, as long as quarantine volume is monitored; blocking suits key uniqueness, schema contract and empty output.

?? Why is publishing after the gate cheap?
The data is already written to staging, so publishing is an atomic table commit or partition swap, not a rewrite.
:::

::: resources
- Repo: [Deequ](https://github.com/awslabs/deequ) · unit tests for data on Spark, with metrics repository and anomaly detection.
- Docs: [Great Expectations](https://docs.greatexpectations.io/) · expectation suites, validation and data docs.
- Paper: [Automating large-scale data quality verification](https://www.vldb.org/pvldb/vol11/p1781-schelter.pdf) · the design behind Deequ.
- Docs: [Delta Lake: constraints](https://docs.delta.io/latest/delta-constraints.html) · NOT NULL and CHECK constraints enforced on write.
- Docs: [Spark SQL: data source options (CSV parse modes)](https://spark.apache.org/docs/latest/sql-data-sources-csv.html) · PERMISSIVE, DROPMALFORMED and FAILFAST.
:::

### Retries at the right layer, alerting and post-mortems

::: plain
In a hospital, a nurse re-takes a reading that looked odd, a ward manager re-books a procedure that slipped, and the hospital board reviews a bad week. Each does the retry that suits their level, and nobody asks the board to re-take a temperature. Pipelines work the same way: tasks, stages, runs and teams each retry or review at their own level.
:::

**Retries inside Spark.** Spark has several automatic retry mechanisms, each with its own limit:

| Layer | Trigger | Setting (default) | Safe when |
|---|---|---|---|
| Task attempt | Task throws, executor lost during the task | `spark.task.maxFailures` (4; local mode runs with 1) | Tasks are deterministic and side-effect free |
| Stage attempt | `FetchFailedException`: shuffle output lost | `spark.stage.maxConsecutiveAttempts` (4) | Stages are deterministic, so recomputed map output equals the lost one |
| Speculative copy | Task much slower than its peers | `spark.speculation` (false), `spark.speculation.quantile` (0.9), `spark.speculation.multiplier` (3.0) | Output commit is one-attempt-wins, side effects are idempotent |
| Exclusion of bad nodes | Repeated failures on one executor or node | `spark.excludeOnFailure.enabled` (false) | Cluster has spare capacity |
| Application attempt (YARN) | Driver or AM dies | `spark.yarn.maxAppAttempts` | The whole application is idempotent |

```properties
spark.task.maxFailures                       4
spark.stage.maxConsecutiveAttempts           4
spark.speculation                            true      # off by default
spark.excludeOnFailure.enabled               true      # off by default
```

These are the values reported by Spark 4.3.0 for `TASK_MAX_FAILURES`, `STAGE_MAX_CONSECUTIVE_ATTEMPTS`, `SPECULATION_*` and the exclusion settings. When task retries run out, the stage fails, the job fails, and the application ends with an error. Task retries fix *transient* problems: a lost executor, a flaky network read, a temporary GC pause. They never fix deterministic ones: a bad record that throws, an out-of-memory task that needs more memory than any executor has, a missing input file. Retrying those four times wastes time, so such failures should be turned into immediate, readable errors where possible.

**Retries in the orchestrator.** The orchestrator retries the *whole application* (an Airflow task, Argo step or similar). In Airflow the relevant task settings are `retries`, `retry_delay`, `retry_exponential_backoff` with `max_retry_delay`, `execution_timeout` and `on_failure_callback`. A good policy:

- Retry only failures that are plausibly transient (cluster pre-emption, a source briefly unavailable), a small number of times with exponential backoff. Do not retry on data-quality failures: they will fail again and the delay hides a real problem.
- Set a timeout so a hung job fails instead of blocking the schedule, and choose it from the normal run time with margin.
- Make every task idempotent first. Orchestrator retries are *whole-run* repeats and are only safe because the writes replace rather than add.
- Let a quality gate fail the task cleanly with a distinct exception or exit code, so alerts can tell "infrastructure" from "data" failures.
- Limit concurrency of retries and backfills so a recovery does not become an overload.

**Pipeline-level recovery.** When retries are exhausted, a human (or a runbook automation) clears or re-runs the failed task, or backfills a range. This is the layer where idempotent, date-parameterized jobs pay off; compare it with the backfill rules earlier in this section.

**Alerting.** Alert on what the *user* experiences, not on every internal error. Four signals cover most pipelines: **success** (did the run finish), **freshness** (is the output newer than the agreed deadline, the SLA), **correctness** (a quality gate failed or the quarantine rate jumped) and **duration** (a run is far slower than usual, which often predicts a failure). Page a person only for conditions that need action now; everything else goes to a ticket or a dashboard. Retries should not page: alert after the *last* attempt fails or when the deadline is at risk. Every alert needs an owner, a severity and a link to its runbook; an alert nobody can act on trains people to ignore alerts.

**Runbooks.** A runbook is a short, tested procedure for one alert: what it means, how to check impact, the first three diagnostic steps (with the Spark UI pages and logs to open, see [Spark UI](#ui)), safe fixes (rerun the date, raise memory, skip a bad file), who to escalate to, and how to confirm recovery. Keep them next to the alert definition, and update them after every incident.

**Post-mortems.** After a significant failure, write a **blameless** post-mortem: it asks what let the failure happen and go unnoticed, not who made the mistake. A useful structure:

1. **Summary and impact**: who and what was affected, for how long, how many records or reports.
2. **Timeline**: from the first symptom to full recovery, with times for detection, diagnosis and fix.
3. **Root cause and contributing factors**: the technical cause and why safeguards did not stop it.
4. **Detection**: how it was noticed and why not earlier.
5. **What went well and what did not**.
6. **Action items**: specific, with an owner and a date, preferably changes to code, alerts or tests, not "be more careful".

Track the action items to completion; unfinished post-mortem actions are the main reason incidents repeat. The companion section [Incident drills: failure scenarios to rehearse](#incidents) practises this loop.

::: deeper
**How a stage retry actually works.** On a `FetchFailedException`, `DAGScheduler.handleTaskCompletion` marks the stage as failed with a fetch failure, removes the lost map outputs of that executor or host from `MapOutputTrackerMaster`, and resubmits the parent stage for the missing partitions, followed by the child stage. Fetch failures do not count against `spark.task.maxFailures` but against `spark.stage.maxConsecutiveAttempts`. This is safe only if the recomputed map output is equivalent. Non-deterministic stages (random sampling, `repartition` over unordered data) can recompute different rows, so Spark has logic to treat such stages as *indeterminate* and rerun downstream tasks too, which in the worst case aborts the job rather than produce inconsistent results. [Shuffle failures](#shufflefail) explains the trigger side.

**Speculation is a retry with a cost.** Speculation launches a second attempt of a slow task, and takes the first to finish. It helps with stragglers on bad hardware but hurts when the slowness is *data skew* (the copy is just as slow and doubles the work) and it requires idempotent side effects inside tasks. Writes through the output committer are safe; direct writes from `foreachPartition` are not unless they are keyed upserts.

**Retry budgets and cascades.** Retries multiply: three orchestrator retries around four task attempts around a client library that retries three times can mean 36 attempts against a struggling source. Give each layer an explicit budget, retry at one layer where possible, and add jitter to backoff.

**Application-level restarts.** Spark on YARN can start a new application attempt if the driver dies (`spark.yarn.maxAppAttempts`), which is only helpful for idempotent or streaming applications. On Kubernetes, restart of a failed driver is done by the operator or orchestrator that owns the pod, so the retry policy lives there. Streaming applications rely on the checkpoint for a correct restart; batch ones rely on idempotent outputs.

> **Interview:** "Spark already retries tasks, so why does the pipeline need orchestrator retries and idempotence?" A senior answer: "Spark retries cover transient task and fetch failures inside one application: four attempts per task, four stage attempts for shuffle loss. They cannot help when the driver dies, the cluster is pre-empted, a source is down for ten minutes, or the app hits a deterministic error. That is the orchestrator's layer: bounded retries with backoff and a timeout, only for transient causes. Because that retry reruns the whole job, the job must be idempotent, and the output must commit atomically, otherwise the retry duplicates or mixes data. Data-quality failures are not retried; they alert."
:::

::: check
?? What does `spark.task.maxFailures` cover and what does it not?
It bounds retries of a single task after exceptions or executor loss (4 on a cluster). It does not fix deterministic failures, and fetch failures are handled by stage retries and `spark.stage.maxConsecutiveAttempts`.

?? Why should data-quality failures not be retried automatically?
They are deterministic, so the retry fails again after a delay; they should alert the owner with the specific check that failed.

?? Give the sections of a blameless post-mortem.
Summary and impact, timeline, root cause and contributing factors, detection, what went well and badly, and owned action items with dates.
:::

::: resources
- Docs: [Spark configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · task failure, speculation and exclusion settings with defaults.
- Docs: [Spark on YARN: application attempts](https://spark.apache.org/docs/latest/running-on-yarn.html#spark-properties) · `spark.yarn.maxAppAttempts` and related.
- Docs: [Airflow: task retries and callbacks](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/tasks.html) · retries, backoff, timeouts and failure callbacks.
- Source: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · stage resubmission after fetch failures.
- Book: [Google SRE book: postmortem culture](https://sre.google/sre-book/postmortem-culture/) · the blameless post-mortem practice.
- Book: [The Internals of Apache Spark: TaskSetManager](https://books.japila.pl/apache-spark-internals/scheduler/TaskSetManager/) · where task failure counts are tracked.
:::

## Wrap-up

### Cheat sheet

| Topic | What to remember |
|---|---|
| Idempotence | Running twice gives the same final state; replace what a run owns, never append blindly |
| Unit of work | Usually one date partition or one key range; parameterize the job by it |
| Static overwrite | `spark.sql.sources.partitionOverwriteMode` default is `static`: deletes all partitions first |
| Dynamic overwrite | Replaces only partitions present in the output; delete-then-rename per partition, not atomic across partitions |
| Non-determinism | Wall clock, unseeded random ids, "latest" reads, unordered `first()` break reruns |
| Commit protocol | Attempt directory, one attempt per task commits, then job commit; `FileCommitProtocol` in Spark |
| Algorithm v1 | Task output renamed at job commit: safe, slow on object stores |
| Algorithm v2 | Task output renamed at task commit: faster, partial output visible after a failed job |
| Cloud committers | S3A magic and staging committers use multipart uploads completed at job commit; need `spark-hadoop-cloud` |
| Table-format commit | One atomic metadata write (Delta log, Iceberg pointer); strongest guarantee |
| `_SUCCESS` | Job commit ran; not a quality signal; delete it at the start of a rerun |
| Partial output | `_temporary` and `.spark-staging-*` leftovers; clean in maintenance, vacuum table formats |
| Streaming restart | Checkpoint (`offsets`, `commits`, state); same batch id replayed, so sinks must be idempotent |
| Backfill | Same job, historical range, one instance per date, capped concurrency, validate before swap |
| Late data | Trailing window, affected-partition rebuild or correction path; keep event date and ingestion date |
| Quality gate | One-pass metrics on staging output, then publish; block or quarantine by severity |
| Retries | Task (4), stage (4 consecutive), speculation (off), orchestrator (bounded, backoff, timeout) |
| Alerting | Success, freshness, correctness, duration; page only when action is needed; link a runbook |
| Post-mortem | Blameless: impact, timeline, root cause, detection, owned actions |

### Practice

::: try
**1.** A date-partitioned Parquet table holds 400 days. A one-day rerun with `mode("overwrite")` leaves only that day. Explain the cause, fix it in the job and say what you would change at platform level so it cannot recur.
:::

?? Answer to 1
The write used the default `spark.sql.sources.partitionOverwriteMode=static`, which deletes every partition under the path before writing. Set `dynamic` for the session (or per write) so only partitions in the output are replaced. At platform level move the table to Delta or Iceberg and use `replaceWhere` or dynamic overwrite as a single commit, restrict write modes on shared paths, and add a gate that fails if the number of partitions drops.

::: try
**2.** A job on S3-compatible storage spends 25 minutes after the last task finishes, with nothing running in the UI. Explain what is happening and give two fixes.
:::

?? Answer to 2
Job commit with algorithm v1 is renaming (copying and deleting) every task output file serially on the driver, and object stores have no cheap rename. Fixes: use the S3A magic or staging committer with the `PathOutputCommitProtocol` bindings so output is completed with multipart uploads at job commit, or write to Delta or Iceberg so the commit is one metadata write. Reducing the file count (fewer, larger output files) also shortens it.

::: try
**3.** Write a quality gate for an orders table that blocks publication on null `user_id`, duplicate `order_id` or a row count outside 80 to 150 percent of yesterday's, using one pass over the data.
:::

?? A solution to 3

```python
m = out.agg(F.count("*").alias("n"),
            F.sum(F.col("user_id").isNull().cast("int")).alias("nulls"),
            (F.count("*") - F.countDistinct("order_id")).alias("dups")).first()
ok = m.nulls == 0 and m.dups == 0 and 0.8 * yesterday <= m.n <= 1.5 * yesterday
if not ok: raise RuntimeError(f"gate failed: {m.asDict()}")
```

Run it on the staging output and publish (table commit or partition swap) only after it passes.

::: try
**4.** Interview task: the nightly pipeline failed at 02:10, was retried by the orchestrator at 02:25 and reported success, but the next morning order totals are 2x for one day. List the likely causes in order and how you would confirm and prevent each.
:::

?? Answer to 4
Most likely the write is an append, so the retry added a second copy: confirm by counting duplicate keys for that date and by checking the commit history or file timestamps; prevent with partition overwrite or `MERGE` on a unique key. Second, partial output from the first attempt stayed visible (algorithm v2 or a non-atomic path) and the retry wrote on top: confirm from file listings and `_temporary` leftovers; prevent with atomic commits. Third, a non-idempotent side effect (an upsert without a key). Add a uniqueness and row-count gate and make the orchestrator task idempotent before allowing retries.

::: try
**5.** Design the late-data policy for a mobile events table where 99 percent of events arrive within 2 days and the rest up to 3 weeks late, and finance reports must never change after day 5.
:::

?? Answer to 5
Daily run with a trailing window of 3 event dates (covers the 99th percentile with margin). Keep ingestion date and event date; a weekly job reads new ingestion partitions, finds affected event dates older than 3 days and rebuilds only those in the operational tables. For finance, freeze after day 5: later events go to an adjustments table with their own ingestion date, reported as corrections in the following period. Monitor the share of late data per day and the volume routed to adjustments.

### What comes next

The next section, [Incident drills: failure scenarios to rehearse](#incidents), turns this design thinking into practice: realistic failure scenarios (lost executors, skewed stages, bad data, failed commits) that you diagnose from symptoms to root cause and fix, using the idempotent, atomic and gated building blocks from this section as the recovery tools.
