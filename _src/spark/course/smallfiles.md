This section is for data engineers who have already met partitions and shuffles and now need to answer a very common interview and production question: why is this table slow to read, and why does its storage bill and metadata keep growing? It assumes you know how a shuffle moves rows between tasks (see [Shuffle internals](#shuffle)), how partitioned output directories look (see [Partitioning and parallelism](#partition)) and how AQE changes partition counts at run time (see [Adaptive Query Execution](#aqe)). Skew is the sibling problem: it is about uneven sizes inside a job, while this section is about uneven and tiny sizes in the output ([Data skew: detection and fixes](#skew)).

**What you will be able to do afterwards**

- Explain, with numbers, why 2 million files of 100 KB are far slower to query than the same bytes in a few hundred large files.
- Predict how many files a write will produce from the task count and the partition values per task, and say which of the four usual causes you are looking at.
- Fix a write with `repartition`, a bounded salt, `maxRecordsPerFile` or the `REBALANCE` hint, and justify a target file size.
- Choose and schedule compaction in Delta, Iceberg or Hudi, and explain why it is atomic and why it needs a clean-up step afterwards.
- Tune how Spark packs and lists many small files on the read side, and say where tuning stops helping.

**The big picture.** A file is not free. Every file has a fixed price (list it, open it, read its footer, schedule a task slot for it, record it in table metadata) and a variable price (the bytes). Small files make the fixed price dominate. The number of files is decided at write time by simple arithmetic: write tasks multiplied by the partition values each task holds. So the cheapest fix is always at write time, by shaping the shuffle that feeds the writer. What still lands small, from streaming or from other systems, is repaired by compaction, which rewrites many small files into few large ones as one atomic commit.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

[[fig:smallfiles_multiply]]

## Understanding the problem

The first group answers two questions: what does a small file actually cost, and where do they come from. The two are linked, because once you know the per-file costs you can see why a harmless-looking write setting (400 shuffle partitions) becomes a 12,000-file problem the moment a partition column is added.

Treat the numbers here as a way of thinking, not as constants. The exact cost of a file differs between HDFS, MinIO and other S3-compatible stores, but the shape never changes: fixed cost per file, repeated for every file, on the driver and on the executors.

### What a small file costs

::: plain
Think of a library that stores books as loose pages. Fetching one chapter means walking to the shelf, finding the folder, opening it and putting it back, once per page. The reading is quick, the walking is not. A file works the same way: every file has to be found, opened and closed, and a table of two million 100 KB files spends most of its life walking. The same 200 GB in 800 files of 250 MB is the same text bound into a few thick books.
:::

Every file read by Spark pays for the following, regardless of how many bytes it holds:

1. **Listing.** Before any task exists, the driver must discover the files. For a plain Parquet directory Spark builds an in-memory file index (`InMemoryFileIndex`) by listing every partition directory. With HDFS this is a call to the NameNode; with object stores each listing call returns a limited page of keys, so millions of files mean thousands of sequential round trips. Spark switches to a distributed listing job once there are more than `spark.sql.sources.parallelPartitionDiscovery.threshold` paths (default 32), using at most `spark.sql.sources.parallelPartitionDiscovery.parallelism` tasks (default 10000). That helps with many directories, but every file still has to be listed and its size recorded.
2. **Planning.** File metadata (path, size, partition values) is held on the driver and packed into read partitions. Millions of entries mean driver memory and driver time. This is why a query on such a table can sit for minutes with no tasks running: the cost is the driver planning, not the cluster scanning.
3. **Open and footer.** Parquet and ORC keep their schema and statistics in a footer at the end of the file. A reader opens the file, seeks to the end and reads the footer before it reads a single row. For a 100 KB file the footer read may be as costly as the data.
4. **Scheduling.** Each file adds work to some task. Tasks are cheap, but at hundreds of thousands per stage the scheduler, the UI and the event log all start to struggle.
5. **Storage metadata.** HDFS keeps every file and block as an object in NameNode memory; each costs on the order of 150 bytes, and the NameNode is a single machine. Object stores charge per request and rate-limit per key prefix. Table formats keep one metadata entry per file in manifests or the transaction log.
6. **Compression and statistics.** A Parquet file of a few rows cannot use dictionary or run-length encoding well, and each file carries its own min and max statistics. More, smaller files mean worse compression and weaker data skipping.

The result is the example from the introduction: 200 GB as 2 million files of 100 KB can take minutes of driver time before the first task and has tens of times more request overhead than 800 files of 250 MB, although both hold identical rows.

[[fig:smallfiles_cost]]

> **Pitfall:** A fast query on a small test partition says nothing about the production table. Listing and open costs grow linearly with file count, so measure file count and average file size (from the table's own metadata, or by listing the directory) before blaming the query.

> **Tip:** Quick health check: average file size per partition. If a daily partition holds 20 GB in 5,000 files, the average is 4 MB and compaction will pay off. If it holds 20 GB in 40 files, look elsewhere.

::: deeper
**Where the read-side cost shows up in the UI.** For a file-source scan the SQL tab shows `number of files read` and `size of files read` on the scan node, and the `metadata time` (listing and planning) and `scan time` entries. A scan with hundreds of thousands of files and a tiny size per file is the signature. The Jobs timeline shows a long gap before the first stage starts, which is driver-side listing.

**Why large files are not free either.** Files much larger than a few GB hurt in the other direction: a non-splittable codec (such as a gzip-compressed text file) forces one task to read the whole file, and rewriting or updating one huge file amplifies write cost. Parquet and ORC are splittable at row-group or stripe boundaries, so a 1 GB Parquet file still reads in parallel as long as it has several row groups. That is the reason for a range, not a single number: roughly 128 MB to 1 GB per file.

**The NameNode angle.** On HDFS the small-files problem is also a stability problem. Block and file objects live in NameNode heap, so tens of millions of tiny files raise heap use, slow restarts (the namespace image must be loaded) and slow block reports. Object stores avoid that, but exchange it for request latency in the tens of milliseconds and per-prefix request limits.

> **Interview:** "Why are small files a problem when the total data is the same?" A senior answer: "Cost is per file plus per byte. Per file we pay listing on the driver, an open and a footer read on an executor, a scheduling slot, and a metadata entry in the catalog or the NameNode. With small files the fixed part dominates, so the job is bound by metadata and latency, not by throughput. Compression and statistics also get worse. The fix is to control file count at write time and compact what remains."
:::

::: check
?? Name three costs that are paid per file regardless of its size.
Listing and planning on the driver, opening the file and reading its footer on an executor, and a metadata entry in the catalog, table log or NameNode. Scheduling a task slot is a fourth.

?? A query on a table with millions of files sits for minutes with no running tasks. Where is the time going?
Driver-side listing and planning of the files before tasks are created. The SQL scan node shows it as metadata time, and the cluster is idle.

?? Why is the target a range such as 128 MB to 1 GB rather than "as big as possible"?
Very large files limit read parallelism, make rewrites expensive and are bad for non-splittable codecs. The range amortizes per-file cost while keeping files splittable and cheap to rewrite.
:::

::: resources
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · file-source settings such as `maxPartitionBytes` and `openCostInBytes`
- Docs: [Parquet data source options](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html) · schema merging and footer behaviour
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · `InMemoryFileIndex` and the file scan
- Docs: [Apache Parquet file format](https://parquet.apache.org/docs/file-format/) · row groups and the footer
- Docs: [HDFS architecture guide](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HdfsDesign.html) · why the NameNode keeps all file metadata in memory
:::

### Where small files come from

::: plain
Imagine twelve people each preparing a tray of sandwiches for every one of thirty guests' tables: each person makes thirty small trays, so you end up with 360 trays instead of 30. Small files come from the same arithmetic. Many workers each write a little to many destinations. Add a schedule that fires every minute and the trays multiply all day long.
:::

For a batch write with `partitionBy`, each task writes its own file for each distinct partition value present in its rows. The estimate is:

**files ≈ number of write tasks × number of distinct partition values per task**

Four patterns create nearly every small-file problem:

| Cause | Mechanism | Example |
|---|---|---|
| Too many write tasks times partition values | Every task holds rows of every partition value, so each task opens one file per value | 400 shuffle partitions writing to 30 date partitions: up to 12,000 files |
| Streaming micro-batches | Each batch writes new files and never touches the old ones | 1-minute trigger and 200 shuffle partitions: up to 200 files per batch, 288,000 files a day |
| Over-partitioning on high-cardinality columns | A directory per value, with a tiny file in each | `partitionBy("user_id")`, hour and minute, or city for a global app |
| Upstream landing | The producer writes a file per event or per few seconds | An ingestion tool dropping JSON files, or a connector flushing every second |

On the experiment below, 40 tasks each holding all 10 values of a column wrote exactly 400 files, and the same data after `repartition("d")` wrote 10, the multiplication in action.

```text
naive write, 40 tasks x 10 values          400 files
repartition("d")                            10 files
repartition("d", salt of 3 values)          24 files (hash collisions, at most 30)
repartition("d") + maxRecordsPerFile 50k    40 files
coalesce(4) before the write                40 files (4 tasks x 10 values)
```

The last row is a classic trap: `coalesce` reduces task count but does nothing about values per task, so 4 tasks still write 40 files here.

> **Pitfall:** Stage and task counts say nothing about file counts when `partitionBy` is used. A job whose final stage has 200 tasks and writes to 365 date directories can produce up to 73,000 files.

> **Pitfall:** AQE does not rescue you automatically. It coalesces shuffle partitions based on size, but if no shuffle sits directly before the write (a pure map-side job, a `coalesce`, or data already partitioned arbitrarily), each task still writes a file for every partition value it holds.

> **Tip:** Over-partitioning is a design error, not a tuning problem. A good partition column has low cardinality (days, not seconds), each partition holds at least hundreds of MB, and queries filter on it. Prefer table-format clustering or Z-order for the rest (see the lakehouse section of the Data Engineering course, [lakehouse formats](index.html#lakehouse)).

::: deeper
**Streaming arithmetic.** A Structured Streaming file sink writes one file per task per partition value per micro-batch. The file count therefore grows with the number of batches, not with data volume: halving the trigger interval doubles files for the same bytes. Stateful queries make it worse because state aggregations commonly use `spark.sql.shuffle.partitions` (200 by default) tasks for the final stage. Options are a longer trigger, fewer partitions for the write stage, `coalesce` inside `foreachBatch` before the write, or writing to a table format and compacting it on a schedule (see [Structured Streaming operations](#ssops)).

**Upstream landing zones.** Raw landing from Kafka connectors, IoT gateways or application logs often arrives as one object per flush. These cannot be fixed at the Spark write; the answer is a bronze-to-silver job that reads the landing area in large batches and writes right-sized files. The landing area itself is a poor place to query.

**Why a failed or speculative task also matters.** Spark's file commit protocol writes each task's output under a temporary directory, then promotes files on commit. Retries and speculative copies write extra temporary files that are cleaned up; a crashed job can leave behind `_temporary` leftovers that count as clutter on a plain directory. Table formats ignore uncommitted files because only the log defines the table.

> **Interview:** "A daily job with `partitionBy('event_date')` suddenly writes 40,000 files. What changed?" Answer by arithmetic: files are write tasks times dates per task. A larger shuffle partition count, a backfill that spans many dates in one run, or removal of a repartition step each raises one factor. Ask for the stage task count and the number of distinct dates in the run, then fix by repartitioning on the partition column.
:::

::: check
?? Estimate files written by 300 tasks writing to 24 hourly partitions when every task has rows for every hour.
About 300 × 24 = 7,200 files.

?? A streaming job with a 1-minute trigger and 200 shuffle partitions writes to a file sink. How many files per day at worst?
200 files per batch × 1,440 batches a day = 288,000 files.

?? Why does `coalesce(4)` before a `partitionBy` write not guarantee four files?
It limits tasks to four, but each task writes one file per distinct partition value it holds, so the count is up to 4 times the number of values.
:::

::: resources
- Docs: [Spark SQL: generic file source options and partitioning](https://spark.apache.org/docs/latest/sql-data-sources-load-save-functions.html) · `partitionBy`, bucketing and save modes
- Docs: [Structured Streaming programming guide: file sink](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html) · sinks and output modes
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · `FileFormatWriter` and the commit protocol
- Docs: [Delta Lake: optimizations](https://docs.delta.io/latest/optimizations-oss.html) · compaction and optimized writes in Delta
:::

## Preventing small files at write time

Prevention is cheaper than repair: it costs one extra shuffle instead of a full rewrite of data already stored. The group covers how to shape the shuffle that feeds the writer, which knobs size the files, and what to do for streaming and for tables that handle this for you.

### Shaping the write: repartition, salting and maxRecordsPerFile

::: plain
Before the sandwich makers start, decide who makes which table's trays. If one person owns table 7 and makes all of its sandwiches, there is exactly one tray per table. Repartitioning by the partition column does that: it sends every row of one date to the same task first, so each task writes one file per date it owns instead of a sliver of every date.
:::

`df.repartition("event_date")` adds a hash shuffle on the partition column. Every row of one date lands in one task, so the task writes one file for that date. Across the earlier experiment this turned 400 files into 10.

```python
files_per_day = 8                                   # bounded salt: 8 files per date
(df.repartition("event_date", (F.rand() * files_per_day).cast("int"))
   .write.partitionBy("event_date")
   .option("maxRecordsPerFile", 10_000_000).parquet(path))
```

Plain `repartition("event_date")` has a limit: all rows of a date go to **one task**, so a date holding 50 GB becomes one 50 GB task writing one huge file, slow and prone to spill. The fix is a **bounded salt**: add a second repartition expression with a small random number, so each date is spread over a fixed handful of tasks. The count of files per date is at most the salt range (the result above was 24 rather than 30 because hash collisions leave some salt buckets empty or merged). Pick the salt range as total bytes per date divided by the target file size, for example 8 GB per day at 512 MB per file gives 16.

Then **`maxRecordsPerFile`** acts as a safety cap. The write option (or the session configuration `spark.sql.files.maxRecordsPerFile`, default 0, meaning unlimited) starts a new file whenever the current one reaches that many rows. It limits file size indirectly through rows, so it needs an estimate of bytes per row; on the experiment `repartition("d")` plus 50,000 records per file turned 10 big files into 40, four per value. It only splits, never merges, so it does not fix small files by itself.

**AQE and `REBALANCE`.** With adaptive execution enabled (the default), the `REBALANCE` hint asks Spark to produce evenly sized output partitions after a shuffle, and to split skewed ones:

```sql
INSERT OVERWRITE TABLE events PARTITION (event_date)
SELECT /*+ REBALANCE(event_date) */ * FROM staging_events;
-- plan: Exchange hashpartitioning(event_date, 50), REBALANCE_PARTITIONS_BY_COL
```

The plan on Spark 4.3.0 shows the exchange as `REBALANCE_PARTITIONS_BY_COL`. At run time AQE sizes the output partitions to `spark.sql.adaptive.advisoryPartitionSizeInBytes` (default 64 MB), splits oversized ones (`spark.sql.adaptive.optimizeSkewsInRebalancePartitions.enabled`, default true) and merges tiny ones (`spark.sql.adaptive.rebalancePartitionsSmallPartitionFactor`, default 0.2). The advisory size is the lever: with it set to 1 MB on the experiment the same data became 16 files instead of 10. Because the hint works at run time, you do not need to guess a salt range; that is its strength. The DataFrame equivalents are `df.hint("rebalance", "event_date")` and `df.hint("rebalance")`.

| Technique | Controls | Needs size guess | Fixes oversized partitions | Merges tiny ones |
|---|---|---|---|---|
| `repartition(col)` | Files per value (one) | No | No | Yes |
| `repartition(col, salt)` | Files per value (up to salt range) | Yes, the range | Yes | Partly |
| `maxRecordsPerFile` | Max rows per file | Rows per file | Yes | No |
| `REBALANCE` hint | Output partition size via AQE | No, uses advisory size | Yes | Yes |
| `coalesce(n)` | Number of tasks only | n | No | Partly |

> **Pitfall:** The target of 128 MB to 1 GB applies to the **compressed** file on disk, but `advisoryPartitionSizeInBytes` and AQE measure shuffle data, which is uncompressed and encoded differently. Parquet with dictionary encoding and compression often shrinks to a fraction of the shuffle size. Check actual file sizes after the first write and adjust the advisory size or salt range, not the theory.

> **Tip:** Prefer the `REBALANCE` hint for scheduled jobs whose volume varies from day to day, and a fixed salt when volume is stable and you want exact control or a Spark version without the hint for your write path.

::: deeper
**Why repartition before write is separate from the job's own shuffle.** The job's shuffle partitions are tuned for the computation (joins and aggregations). The writer needs a different layout: partitioned by the output column. When the final operator already shuffles on the partition column, Spark can reuse that distribution; otherwise the explicit repartition adds a second shuffle. The `spark.sql.optimizer.plannedWrite.enabled` setting (default true) lets the planner insert required sorting for dynamic partition writes into the plan instead of the writer, which avoids many open files per task at once. Without sorting by partition values, a task writing many values would have to keep many writers open, or close and reopen them. Spark's dynamic partition writer sorts each task's rows by partition values so only one file is open at a time.

**Streaming.** For streaming file sinks there is no `REBALANCE` for the sink directly; the common patterns are (1) a trigger interval of a few minutes instead of seconds, (2) `coalesce` or `repartition` inside `foreachBatch` before a batch write, accepting that the batch must be idempotent, and (3) writing to a table format, where optimized writes and scheduled compaction handle the rest. The deeper trade-off is latency against file count: every second you shave off the trigger interval costs files unless compaction runs.

**Bucketing is a different tool.** `bucketBy(n, col)` fixes the number of files per partition at `n` times the writer tasks and is meant for join and aggregation shuffle avoidance, not for file sizing. Used carelessly it adds to the file-count multiplication.

**Table-format write controls.** Iceberg has a target size for written files (`write.target-file-size-bytes`) and a distribution mode (`write.distribution-mode`) that decides whether the write shuffles by partition. Delta Lake offers an optimized-writes setting that shuffles before writing so files come out larger. Both play the role of the manual repartition above, applied inside the table writer. Check the docs of your version for names and defaults before relying on them.

> **Interview:** "A job writes one 40 GB partition per day and thousands of 2 MB files for small partitions. One setting won't do. What do you change?" Answer: "Use a size-based mechanism, not a fixed salt. Rebalance by the partition column so AQE splits the 40 GB partition and merges the tiny ones to the advisory size, and set `maxRecordsPerFile` as a cap. If the Spark version or write path does not support the hint, compute a per-date salt range from byte counts. Verify with file sizes after a run."
:::

::: check
?? How do you produce about four files per day when writing a large daily-partitioned table?
Repartition by the date column plus a salt with four values (or use `maxRecordsPerFile` or the `REBALANCE` hint) before writing.

?? Why is plain `repartition("event_date")` risky for a day with 50 GB of data?
All of that day's rows go to one task, which writes one huge file, runs slowly and may spill or fail. A bounded salt spreads the day over several tasks.

?? Does `maxRecordsPerFile` fix a table that already has too many small files?
No. It only splits files that are too large. Merging small files needs a repartition before the write or a compaction job.
:::

::: resources
- Docs: [Spark SQL performance tuning: coalescing post-shuffle partitions and REBALANCE](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · advisory partition size and the rebalance hint
- Docs: [Spark SQL hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · `REPARTITION`, `COALESCE` and `REBALANCE`
- Book: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · `RebalancePartitions` and the AQE rules
- Docs: [Iceberg: configuration of write properties](https://iceberg.apache.org/docs/latest/configuration/) · target file size and distribution mode
:::

### Compaction and table maintenance

::: plain
Even with careful prevention, small files still arrive, from a stream or from an upstream system. Compaction is the overnight clean-up crew: it gathers the loose pages of last night's data, binds them into thick books, swaps them onto the shelf in one move and throws out the old pages. The catalog notices only the swap, never a half-finished shelf.
:::

A **compaction job** reads a set of small files and writes them back as fewer, larger ones, without changing the table's rows. In a table format the replacement is a single atomic commit: the transaction log or manifest list now points at the new files and no longer at the old ones. Readers using the previous snapshot keep working on the old files until they finish; new readers see the new files. A plain Parquet directory has no such commit, so the equivalent is write to a new location, then rename or repoint, and any reader in the gap can see missing or duplicate files. That is one of the biggest reasons teams adopt a table format (see [lakehouse formats](index.html#lakehouse) for how the logs work).

```sql
-- Delta Lake: bin-pack small files, optionally limited to recent partitions
OPTIMIZE events WHERE event_date >= '2026-11-01';
OPTIMIZE events ZORDER BY (user_id);                -- also cluster by a column
-- Apache Iceberg: Spark procedure, with a target size option
CALL lake.system.rewrite_data_files(table => 'db.events',
  where => 'event_date >= "2026-11-01"',
  options => map('target-file-size-bytes', '536870912'));
```

These statements need Delta Lake or Iceberg on the classpath and a catalog configured; they are not part of core Spark. The table below compares what each format calls the operation.

| Format | Compaction | Layout options | Clean-up of replaced files |
|---|---|---|---|
| Delta Lake | `OPTIMIZE` (bin-packing), `ZORDER BY` for multi-column clustering | Optimized writes and auto compaction as table properties | `VACUUM` removes files older than the retention period |
| Apache Iceberg | `rewrite_data_files` procedure; strategies bin-pack and sort | Target file size and write distribution table properties | `expire_snapshots`, `remove_orphan_files`; also `rewrite_manifests` for metadata |
| Apache Hudi | Clustering (rewrites file layout) and compaction (merges log files in Merge-on-Read) | Inline or async services; file sizing at write | Cleaner service removes old file versions |

Compaction is only half of the story. The rewrite leaves the old files in storage, because older snapshots still reference them (this is what makes time travel and concurrent readers safe). Disk and object-store cost only fall when you **expire** old snapshots and delete the unreferenced files: `VACUUM` in Delta, `expire_snapshots` and `remove_orphan_files` in Iceberg, the cleaner in Hudi. Schedule both together.

Three operational rules cover most real setups:

1. **Compact recent partitions regularly, old ones rarely.** Streaming and daily loads write into the newest partitions, so compact those (every few hours for streams), and compact old partitions once, after the data stops changing. The `WHERE` clause in both statements above exists for this.
2. **Run it in off-peak or on separate compute.** Compaction reads and rewrites the whole partition, so it competes with jobs for I/O.
3. **Watch for conflicts.** A compaction commits against the snapshot it started from. If a writer changed the same files in the meantime, one of the commits fails or retries, depending on the format's isolation rules. Partition-scoped compaction minimises the overlap.

**Auto-optimize and optimized writes.** Many table formats and managed platforms can do part of this without a scheduled job: an optimized write adds a shuffle before the write so files come out right-sized, and auto compaction runs a small compaction after a write commits. They trade write latency for fewer files. They help most for streaming and many-small-writes patterns, and they do not replace scheduled compaction plus snapshot expiry.

> **Pitfall:** Running `OPTIMIZE` or `rewrite_data_files` without expiring snapshots after it increases storage use, because old and new copies of every compacted file now coexist.

> **Pitfall:** Z-order or sort compaction on a very wide set of partitions rewrites everything it touches. Scope it with `WHERE` and run it on partitions that have stopped changing.

> **Tip:** Track files per partition, average file size and the count of files under, say, 32 MB as table health metrics. Compact only when the numbers cross a threshold, instead of on a blind schedule.

::: deeper
**What rewrite does inside.** Iceberg's `rewrite_data_files` plans file groups (sets of files in the same partition that together reach about the target size), rewrites each group as an independent Spark job, and commits groups together or in batches. A failed group does not corrupt the table, because nothing is visible until commit. Delta's `OPTIMIZE` plans bin-packing in the same spirit and records the removed and added files as one log entry marked as not changing data, so streaming readers of the table can ignore it.

**Merge-on-read side effects.** Tables with delete files (Iceberg position deletes) or log files (Hudi MoR) accumulate a second kind of small file: deltas that must be applied at read time. Compaction in those tables also folds deletes into the data files, so it improves read speed twice. This is why rewrite options include a minimum number of delete files that triggers a rewrite.

**Hudi.** Hudi tackles small files at write time through file sizing (new inserts are routed to existing small files up to a configured size limit) and later through clustering, which rewrites layout and can sort data. Check `hoodie.clustering.*` and the Hudi file-sizing docs of your version before setting values.

**Cost of not compacting.** Besides slow reads, every future commit has to carry more metadata. Iceberg manifest lists and Delta checkpoint files grow with the file count, so planning gets slower on every query, not just on scans.

> **Interview:** "How would you design maintenance for a streaming table that receives a micro-batch every minute?" Answer: "Reduce creation first: a longer trigger and a smaller write parallelism. Then run partition-scoped compaction on the active partitions every few hours, a full compaction once a partition is closed, and expire snapshots and orphan files daily. Use a table format so compaction is atomic, make sure compaction and the stream do not conflict by scoping them to different partitions, and alert on average file size per partition."
:::

::: check
?? Why is compaction easier with a table format than with plain Parquet folders?
The rewrite is committed atomically in table metadata, so readers never see missing or duplicate files, and no directory swaps are needed.

?? After `OPTIMIZE`, the storage bill rose. Why?
The old small files are still referenced by earlier snapshots, so both copies exist until snapshots expire and `VACUUM` (or `expire_snapshots` and orphan-file removal) deletes the old ones.

?? Which partitions should a streaming table's frequent compaction target?
Only the recent, still-active partitions, with a partition filter in the statement. Old closed partitions are compacted once.
:::

::: resources
- Docs: [Delta Lake: optimizations](https://docs.delta.io/latest/optimizations-oss.html) · `OPTIMIZE`, Z-order and compaction in Delta
- Docs: [Iceberg: maintenance](https://iceberg.apache.org/docs/latest/maintenance/) · expire snapshots, remove orphan files, rewrite data and manifests
- Docs: [Iceberg: Spark procedures, rewrite_data_files](https://iceberg.apache.org/docs/latest/spark-procedures/) · strategies and options
- Docs: [Delta Lake: table utility commands (VACUUM)](https://docs.delta.io/latest/delta-utility.html) · retention and clean-up
- Docs: [Apache Hudi: clustering](https://hudi.apache.org/docs/clustering/) · rewriting file layout and sizes
- Docs: [Apache Hudi: file sizing](https://hudi.apache.org/docs/file_sizing/) · small-file handling at write time
:::

## Reading data that is already small

Sometimes the files exist and nobody can change them yet: a vendor feed, a legacy table, a backfill source. The last group covers what Spark does to cope on the read side and where that stops working.

### Reading many small files

::: plain
A delivery van that is allowed to carry a fixed load will not make one trip per envelope. A dispatcher bundles envelopes until the van is reasonably full, and counts each envelope as a little heavier than it looks, because picking it up takes time. Spark's file reader is that dispatcher: it bundles small files into one task and pretends each file is a few megabytes heavier than its real size.
:::

For file sources (Parquet, ORC, JSON, CSV and others) Spark does not create one task per file. It lists the files, splits each splittable file into chunks and then packs chunks into read partitions with a greedy "Next Fit Decreasing" approach (files sorted largest first, a partition closed when the next file would overflow it) in `FilePartition`. Three settings decide the packing:

| Setting | Default | Meaning |
|---|---|---|
| `spark.sql.files.maxPartitionBytes` | 128 MB | Upper bound of bytes in one read partition |
| `spark.sql.files.openCostInBytes` | 4 MB | Each file is counted as this many extra bytes, the estimated cost of opening it |
| `spark.sql.files.minPartitionNum` | unset (uses default parallelism) | Suggested minimum number of read partitions |
| `spark.sql.files.maxPartitionNum` | unset | Upper limit on read partitions; Spark rescales sizes if it would be exceeded |

The target size of a read partition is the smaller of `maxPartitionBytes` and `max(openCostInBytes, bytesPerCore)`, where `bytesPerCore` is the total bytes (including the open cost for each file) divided by the minimum partition count. Each file adds `openCostInBytes` to the running total, so tiny files fill a partition much faster than their size suggests. Take 1,000 files of 100 KB: counted at about 4.1 MB each, a 128 MB partition fits about 31 of them, which gives about 33 tasks instead of 1,000.

```python
# 400 small files of one dataset on Spark 4.3.0, local[4]
spark.read.parquet(path).rdd.getNumPartitions()        # 13   (default open cost 4 MB)
spark.conf.set("spark.sql.files.openCostInBytes", "0")  # 5    (files packed by size alone)
spark.conf.set("spark.sql.files.openCostInBytes", str(64 * 1024 * 1024))  # 200 (one file per task, split at the cap)
```

The trade-off is clear. A **larger open cost** gives more, smaller tasks: good when opening a file is genuinely expensive (remote storage, many footers) and you want parallel opening. A **smaller open cost** packs more files per task: fewer tasks, less scheduler overhead, but each task opens many files serially. The default of 4 MB suits most setups. If the files are tiny and the task count is already low, raising parallelism does not make opening cheaper in total; it just spreads it.

The second cost is **listing**. Packing happens after the driver has listed every file, so no setting here removes that work. For tables registered in a metastore with partition metadata, Spark can prune partitions before listing. For raw directories, the parallel-listing settings from earlier (`parallelPartitionDiscovery.threshold`, default 32 paths, and `parallelPartitionDiscovery.parallelism`, default 10000) turn the listing into a distributed job. Table formats go further: the file list, sizes and statistics are already in the table's metadata, so planning reads a few manifests or checkpoint files instead of listing directories, and column statistics let it skip files without opening them (see [lakehouse formats](index.html#lakehouse)).

> **Pitfall:** Setting `maxPartitionBytes` very high to "get fewer tasks" does not help if the real problem is millions of files, because the driver still lists and plans each one. It also removes splitting for big files and can cause memory pressure per task.

> **Pitfall:** A glob pattern that matches millions of paths can fail or stall on listing before any option is considered. Point the read at a table or a partition directory instead, and prune partitions with filters on the partition columns.

> **Tip:** Compare `number of files read` and `size of files read` on the scan node in the SQL tab. Divide size by files to get the real average file size, and see in the stage's task table whether tasks read many files or few.

::: deeper
**Why not simply fix this in the reader?** Packing reduces task count, but every packed file still needs its own open, footer read and (for object stores) at least one request. A task reading 31 files of 100 KB does 31 opens in sequence. Raising executors does not remove the per-file latency, it hides it with parallelism. Compaction removes the work itself.

**Not all formats pay equally.** Columnar formats pay a footer read per file. Text formats (CSV, JSON) have no footer but need schema inference, which scans files; with millions of small files, inference can dominate, so pass an explicit schema. Reading Parquet with `mergeSchema` on a huge number of files reads every footer, which is another reason to avoid it on small-file directories.

**Listing on object stores.** Eventual-consistency concerns are mostly historical now, but listing cost remains. Sharding the key space across prefixes helps object stores with per-prefix limits, which is one more argument against deep high-cardinality partitioning. For S3-compatible stores such as MinIO, the connector's listing settings (for the S3A connector, for example, a bulk listing mode) can help; check the connector documentation.

**Dynamic partition pruning and small files.** Pruning reduces the set of files before listing details matter, so a query with a selective partition filter on a heavily over-partitioned table may be fine while a full scan collapses. This explains why tables look healthy for daily dashboards and then fail on a monthly backfill.

> **Interview:** "A job reading a directory of 3 million small files is slow. What do you do?" Answer: "First confirm the cost is on the driver (long gap before the first stage, scan metadata time) or on the tasks (many files per task). Short term: an explicit schema, partition filters, and tuning `openCostInBytes` and `maxPartitionBytes` for sensible task counts. Real fix: a one-off compaction job that rewrites the data into 128 MB to 1 GB files in a table format, and a change upstream so it stops landing small. Tuning the reader only hides the problem."
:::

::: check
?? Why can a query on a table with millions of small files spend minutes before any task runs?
The driver must list and plan millions of files on the storage system before scheduling tasks.

?? What does `spark.sql.files.openCostInBytes` do, and what is its default?
It adds an estimated opening cost, 4 MB by default, to every file when Spark packs files into read partitions, so many small files do not all end up in one overloaded task.

?? Which read-side setting removes the driver listing cost for a directory of millions of files?
None. Settings only change packing and parallel listing. Compacting the files, or reading through a table format whose metadata lists the files, removes it.
:::

::: resources
- Docs: [Spark SQL performance tuning: other configuration options](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · `maxPartitionBytes`, `openCostInBytes`, `minPartitionNum`
- Book: [The Internals of Spark SQL: FilePartition](https://books.japila.pl/spark-sql-internals/) · how files are packed into read partitions
- Docs: [Iceberg: maintenance](https://iceberg.apache.org/docs/latest/maintenance/) · keeping metadata and file counts healthy
- Docs: [Delta Lake: optimizations](https://docs.delta.io/latest/optimizations-oss.html) · file layout optimisations that cut read cost
- Docs: [Hadoop S3A connector](https://hadoop.apache.org/docs/stable/hadoop-aws/tools/hadoop-aws/index.html) · listing and request settings for S3-compatible stores
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Files written by a `partitionBy` job | Write tasks × distinct partition values per task |
| 1-minute trigger, 200 partitions, file sink | Up to 288,000 files a day |
| Per-file costs | Listing, planning, open and footer, task slot, metadata entry |
| Target file size | About 128 MB to 1 GB compressed on disk |
| One file per date | `repartition("event_date")` before `partitionBy` |
| Several right-sized files per date | `repartition("event_date", salt)` with a bounded salt |
| Cap file size by rows | `maxRecordsPerFile` (option or `spark.sql.files.maxRecordsPerFile`, default 0 = off) |
| Size-based, no guessing | `/*+ REBALANCE(col) */` with AQE, sized by `advisoryPartitionSizeInBytes` (default 64 MB) |
| Does `coalesce(n)` bound files? | No, it bounds tasks; files are still tasks × values |
| Delta compaction | `OPTIMIZE ... WHERE ...`, then `VACUUM` |
| Iceberg compaction | `rewrite_data_files`, then `expire_snapshots` and `remove_orphan_files` |
| Hudi | Clustering and compaction services, cleaner |
| Why a table format helps | Atomic commit, file list in metadata, statistics for skipping |
| Read packing | `maxPartitionBytes` 128 MB, `openCostInBytes` 4 MB |
| Parallel listing | `parallelPartitionDiscovery.threshold` 32, `.parallelism` 10000 |
| Bad partition column | High cardinality: user id, minutes, city |

### Practice

::: try
**1.** A daily job runs with 400 shuffle partitions and writes `partitionBy("event_date")` for a 30-day backfill. Estimate the worst-case file count, then change the job so each date has one file.
:::

?? Answer to 1
Worst case 400 × 30 = 12,000 files, since every task may hold rows of every date. Add `df.repartition("event_date")` before the write so each date goes to one task, giving 30 files. If a day is large, add a bounded salt instead.

::: try
**2.** Each day holds about 24 GB after compression. Choose a salt range for a 512 MB target, write the code, and say how you would verify the result.
:::

?? A solution to 2

24 GB / 512 MB is about 48 files per day, so use a salt range of 48 (a little less after hash collisions). Verify by listing the output and checking the average and the 10th-percentile file size, then adjust.

```python
(df.repartition("event_date", (F.rand() * 48).cast("int"))
   .write.partitionBy("event_date").mode("overwrite").parquet(path))
```

::: try
**3.** Create a table of 400 files from a `partitionBy` write on `spark.range`, then reduce it to 10 files three different ways and compare.
:::

?? A solution to 3

`repartition("d")` gives 10 files; the `REBALANCE` hint gives 10 files with AQE on and more if the advisory size is lowered; reading the 400 files and rewriting with `repartition("d")` to a new path is a manual compaction. Compare by counting `*.parquet` files per directory.

```python
df.repartition("d").write.partitionBy("d").parquet(out)
spark.sql("SELECT /*+ REBALANCE(d) */ * FROM t").write.partitionBy("d").parquet(out2)
```

::: try
**4.** Interview task: "Our streaming job writes to Delta every minute and queries are slowing down." Give a plan covering prevention, repair and monitoring.
:::

?? Answer to 4
Prevention: lengthen the trigger if latency allows, reduce write-stage parallelism, enable optimized writes. Repair: run partition-scoped `OPTIMIZE` on recent partitions every few hours and a full one on closed partitions, then `VACUUM` after the retention period. Monitoring: files per partition, average file size and files under 32 MB per table, with an alert when they cross a threshold. Keep compaction and the stream on different partitions to limit commit conflicts.

::: try
**5.** A read of a raw directory with 3 million JSON files is slow even though tasks are short. Name what to check first and two actions.
:::

?? Answer to 5
Check the gap before the first stage and the scan's metadata time, which show driver listing and schema inference. Provide an explicit schema, filter on partition directories, and compact the data into large Parquet files in a table format.

### What comes next

Fewer, larger files remove one major source of slow reads. The next section, [Query and code optimization patterns](#querypat), moves from storage layout to the code itself: the recurring rewrites for joins, aggregations, filters and UDFs that make a query cheaper regardless of where its data lives.
