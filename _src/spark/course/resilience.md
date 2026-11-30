This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Assume every step runs more than once

::: plain
Tasks are retried, stages are recomputed, speculative copies run, orchestrators retry whole jobs, and people re-run backfills. A pipeline is resilient when running any part of it again produces the same final state. Two properties make that true: **idempotent outputs** and **atomic commits**.
:::



### Idempotent outputs

An append is not idempotent: run it twice and you have duplicates. Overwriting exactly what a run is responsible for is:

```python
spark.conf.set("spark.sql.sources.partitionOverwriteMode", "dynamic")

def run(day):
    out = build_daily(spark.table("raw.events").filter(F.col("event_date") == day))
    (out.write.mode("overwrite")              # replaces only partition event_date=day
        .partitionBy("event_date").parquet("s3://lake/daily_metrics/"))
```

Running `run("2026-11-13")` once or five times leaves the same data. For tables keyed by entity rather than date, use `MERGE` on a unique key so replays update rather than duplicate. For external systems (APIs, databases), write with upserts keyed by a deterministic id.

### Atomic commits

Readers must never see half of a run's output.

[[fig:commitProtocols]]

- **Hadoop output committers.** Tasks write into temporary attempt directories; on commit, files are renamed into place. With **algorithm v1**, task output moves into a job-level temporary directory and is renamed into the final location only at job commit, which is safe but slow on object stores (renames are copies). **Algorithm v2** renames each task's files directly into the final location at task commit: faster, but a failed job can leave partial output visible.
- **S3A committers.** The **magic committer** (default for all S3 buckets since Spark 4.1) writes files as S3 multipart uploads that are completed only at job commit, so nothing is visible until then and no rename is needed.
- **Table formats.** Delta, Iceberg and Hudi write new files and then commit by atomically recording them in table metadata. This is the strongest option: readers see the old snapshot or the new one, never a mix, and concurrent writers are detected.

Downstream jobs should depend on a commit signal (a table version, an orchestrator dependency, or at minimum the `_SUCCESS` marker file), never on files appearing in a folder.

### Restartability and backfills

- **Parameterize by time.** Jobs that take a date (or time range) as input can rebuild any period on demand, which is what backfills and late-data fixes need.
- **Track progress at a coarse grain.** For multi-step pipelines, write intermediate results to tables and record which partitions are complete, so a failure on step 4 does not re-run steps 1 to 3.
- **Handle late data explicitly.** Either reprocess a trailing window (for example the last 3 days, every day), or route late records to a correction path. Decide whether published numbers may change.

### Data quality gates

Fail or quarantine **before** publishing, not after a dashboard shows nonsense:

```python
checks = {
    "row_count": out.count(),
    "null_user_ids": out.filter(F.col("user_id").isNull()).count(),
    "dup_order_ids": out.groupBy("order_id").count().filter("count > 1").count(),
}
assert checks["null_user_ids"] == 0 and checks["dup_order_ids"] == 0, checks
assert 0.8 * yesterday_count <= checks["row_count"] <= 1.5 * yesterday_count, checks
```

Libraries such as **Deequ** and **Great Expectations** make these declarative, and table formats support constraints. Publish only after checks pass, for example by writing to a staging table and swapping or committing afterwards.

### Retries at the right level

| Level | What retries | Requirement |
|---|---|---|
| Task (Spark) | Failed task attempts, up to `spark.task.maxFailures` | Deterministic tasks, no external side effects |
| Stage (Spark) | Re-run lost map output after fetch failures | Deterministic stages |
| Job (orchestrator, e.g. Airflow) | Whole run with backoff | Idempotent outputs |
| Pipeline (backfill) | Ranges of dates | Parameterized, idempotent jobs |

### When things fail anyway

Alert on what matters (SLA misses, failures, data-quality violations, freshness), keep runbooks for common failures, and write **blameless post-mortems**: timeline, impact, root cause, why detection took as long as it did, and concrete prevention items with owners.

### Check yourself

::: check
?? What makes a daily batch job idempotent?
It overwrites exactly the partitions or keys it is responsible for (dynamic partition overwrite, table-format replace, or MERGE on unique keys) instead of appending.

?? Compare output committer algorithm v1 and v2.
v1 moves task output into place only at job commit (safe, slow on object stores); v2 moves each task's output into place at task commit (faster, partial output visible if the job fails).

?? How does the S3A magic committer avoid renames?
It writes files as multipart uploads and completes them only at job commit, so data becomes visible atomically without copying.

?? Why should downstream jobs not start when files appear in a folder?
The upstream write may be incomplete; depend on a commit signal such as a table version or orchestrator dependency.

?? Where do Spark task retries stop being enough?
When failures are not transient or when external side effects are not idempotent; then the orchestrator must retry whole runs on idempotent outputs.
:::

## Topics

The essentials of this area, one topic at a time.

### Idempotent jobs: re-running gives the same result

Overwrite the exact partitions a run produces (dynamic partition overwrite or table-format replace) instead of appending, so retries do not duplicate data.

### Atomic outputs: output committers, staging plus rename, table-format commits

Readers should see all of a run's output or none of it. Table formats make each write a single atomic commit.

### File output committer algorithms v1 vs v2 and S3 magic committer

v1 renames task output into place at job commit (safe, slow on S3); v2 renames at task commit (faster, partial output visible on failure). The S3A magic committer writes directly with multipart uploads completed at commit.

### Partial writes and how to clean them; `_SUCCESS` markers

Downstream jobs should wait for a success marker or a table commit, never read a directory mid-write.

### Restartability: checkpoints, watermarks of processed data, partition-level reprocessing

Track what has been processed (for example by date partition) so a failed job resumes or reprocesses only what is needed.

### Backfills and late-arriving data

Design jobs parameterized by date so any period can be rebuilt, and decide how late data updates already published partitions.

### Data quality gates: row counts, null checks, schema contracts, Great Expectations / Deequ

Fail or quarantine before publishing bad data, not after a dashboard shows it.

### Retry policies in orchestrators (Airflow) vs Spark task retries

Spark retries tasks; the orchestrator retries whole runs. Both require idempotent outputs.

### Alerting and runbooks; post-mortem structure

Alert on SLA misses and data-quality failures; write blameless post-mortems with timeline, root cause and prevention.
