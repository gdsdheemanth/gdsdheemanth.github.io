This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why small files hurt

::: plain
Every file costs something regardless of its size: a listing entry, an open request, a footer read for Parquet, a task (or a slice of one) to read it, and metadata in the catalog or table log. With object stores, each of those is a network request with tens of milliseconds of latency and per-prefix rate limits. A table of 2 million 100 KB files is far slower to query than the same 200 GB in 800 files of 250 MB, and listing it can take minutes on the driver before any task starts.
:::



### How they are created

The number of files a write produces is roughly:

```text
files ≈ number of write tasks × number of distinct partition values per task
```

- **Over-parallel writes.** 400 shuffle partitions writing to 30 date partitions, with every task holding rows of every date: about 12,000 files.
- **Streaming.** A query with a 1-minute trigger and 200 shuffle partitions can write up to 200 files per batch, which is 288,000 files a day.
- **Over-partitioning.** Partitioning by a high-cardinality column (user id, hour and minute, city) creates huge numbers of directories, each with tiny files.
- **Upstream landing.** Ingestion tools that write one file per event or per few seconds.

### Fixing it at write time

**Cluster rows by the partition column before writing**, so each task holds only a few partition values:

```python
(df.repartition("event_date")
   .write.partitionBy("event_date").mode("overwrite").parquet(path))
```

If a single day is large, one task per day is too few. Add a bounded salt to get several right-sized files per day:

```python
files_per_day = 8
(df.repartition("event_date", (F.rand() * files_per_day).cast("int"))
   .write.partitionBy("event_date").option("maxRecordsPerFile", 10_000_000).parquet(path))
```

**With AQE**, the `REBALANCE` hint produces evenly sized output partitions and splits oversized ones automatically:

```sql
INSERT OVERWRITE TABLE events PARTITION (event_date)
SELECT /*+ REBALANCE(event_date) */ * FROM staging_events;
```

Aim for files between roughly 128 MB and 1 GB. Smaller wastes per-file overhead; much larger limits read parallelism and makes rewrites expensive.

### Fixing existing tables: compaction

Table formats rewrite small files into large ones without changing the table's contents, as an atomic commit that readers never see half done:

```sql
-- Delta Lake
OPTIMIZE events WHERE event_date >= '2026-11-01';
OPTIMIZE events ZORDER BY (user_id);               -- also cluster for data skipping

-- Apache Iceberg
CALL lake.system.rewrite_data_files(table => 'db.events', where => 'event_date >= "2026-11-01"');
```

Hudi offers clustering and compaction services for the same purpose. Many platforms also offer **optimized writes** (an extra shuffle before writing to produce right-sized files) and **auto-compaction** after writes. For streaming tables, schedule compaction of recent partitions regularly.

For plain Parquet directories without a table format, compaction means reading a partition, rewriting it with fewer files to a new location, and swapping it in carefully; this is one of the main reasons teams adopt a table format.

### Reading many small files

Spark packs many small files into one task using `spark.sql.files.openCostInBytes` (4 MB per file) together with `maxPartitionBytes`. That reduces the number of tasks, but listing and opening millions of files still costs time. Table formats avoid listing entirely because the table metadata already lists every data file with its statistics.

> **Interview:** "Our streaming job created millions of small files. What do you do?" Address both sides: reduce file creation (longer trigger, fewer shuffle partitions for the write, coalesce in `foreachBatch`, optimized writes), and fix the existing table with scheduled compaction, ideally in a table format so compaction is atomic.

### Check yourself

::: check
?? Estimate files written by 300 tasks writing to 24 hourly partitions when every task has rows for every hour.
About 300 × 24 = 7,200 files.

?? How do you produce about four files per day when writing a large daily-partitioned table?
Repartition by the date column plus a salt with four values (or use maxRecordsPerFile or the REBALANCE hint) before writing.

?? Why is compaction easier with a table format than with plain Parquet folders?
The rewrite is committed atomically in table metadata, so readers never see missing or duplicate files, and no directory swaps are needed.

?? What file size range should you aim for?
Roughly 128 MB to 1 GB per file.

?? Why can a query on a table with millions of small files spend minutes before any task runs?
The driver must list and plan millions of files on the object store before scheduling tasks.
:::

## Causes

The essentials of this area, one topic at a time.

### Too many write tasks × partition values

Each task writes at least one file per partition value it touches.

### Streaming micro-batches writing a file per partition per batch

A one-minute trigger with 200 shuffle partitions can write 288,000 files a day.

### Over-partitioning on high-cardinality columns

Partitioning by user id or minute creates huge numbers of directories and tiny files.

### Upstream systems landing tiny files

Ingestion tools often land one small file per event or per second.

## Fixes

The essentials of this area, one topic at a time.

### Repartition by the partition column before writing

Gathers each partition value into one task, so it writes one file (or a few) per value.

### Target 128 MB-1 GB files; `maxRecordsPerFile`

Large enough to amortize open and listing costs, small enough to parallelize reads.

### AQE coalescing and the `REBALANCE` hint

Let AQE produce evenly sized output partitions automatically.

### Compaction jobs: `OPTIMIZE` (Delta), `rewrite_data_files` (Iceberg), clustering (Hudi)

Periodically rewrite small files into large ones without changing table contents.

### Auto-optimize / optimized writes in table formats

Table formats can shuffle before writing to produce right-sized files automatically.

### Reading many small files: `openCostInBytes`, file listing parallelism

Spark packs many small files into one task using the open cost; very large file counts still make listing slow.
