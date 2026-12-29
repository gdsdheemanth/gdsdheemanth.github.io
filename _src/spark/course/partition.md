This section is for engineers who can read a physical plan and now need to control the three things that decide how a job behaves at run time: how many partitions there are and how big they are, which results are kept in memory, and when the plan is cut and its history forgotten. It assumes [Execution model and scheduling](#sched) (one task per partition, one stage per shuffle boundary), [Shuffle internals](#shuffle) (where partition counts after an exchange come from), [Adaptive Query Execution (AQE)](#aqe) (which coalesces and splits shuffle partitions at run time) and [Physical join strategies](#joinphys) (which depend on how both sides are partitioned). Senior interviews use this material to test whether a candidate can explain a slow stage, a wall of small files or an out-of-memory error by pointing at partition counts rather than at "more memory".

**What you will be able to do afterwards**

- Predict how many tasks a file scan produces from the file sizes, the cluster's core count and two settings, and change that number on purpose.
- Pick between `repartition(n)`, `repartition(col)`, `repartitionByRange`, `coalesce` and the SQL hints `REBALANCE`, `COALESCE`, `REPARTITION` and `REPARTITION_BY_RANGE`, and say which stage each one changes.
- Explain why `coalesce(1)` can make a whole aggregation single-threaded, and how many files a partitioned write really produces.
- Read static and dynamic partition pruning in a plan, and know what a filter must look like to prune anything.
- Use `cache`, `persist` and `CACHE TABLE` only where a result is reused, know what is stored and how it is invalidated, and choose between a cache, a local checkpoint and a reliable checkpoint.

**The mental model.** A partition is the unit that Spark schedules, retries, spills and writes. Everything in this section is about choosing that unit. *Reading* decides the partition count at the start of a job from byte sizes. *Exchanges* (repartition, shuffles) reset the count to a number you or AQE choose. *Writing* turns each partition into one or more files. *Caching* keeps finished partitions around so they are not computed twice, and *checkpointing* keeps them and also forgets how they were made. In every case the question to ask is the same: how many partitions, how large is each, and what happens to the one that is much bigger than the rest?

[[fig:partition_read]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Partitioning

Partitioning is decided at three moments: when files are read, when data is exchanged between stages, and when results are written. The first topic explains the read side, where Spark derives a partition count from bytes. The second covers the calls and hints that change the count in the middle of a plan and the cost of each. The third covers the output side: how partitions turn into files, and how directory partitioning lets a reader skip data again.

### How file scans become partitions

::: plain
Imagine moving house with a team of removal workers. You do not give each worker one box, because carrying a thousand tiny boxes one by one wastes more time on walking back and forth than on lifting. You also do not give one worker a whole wardrobe if it can be taken apart. Spark does the same with files: it cuts large files into pieces of a sensible size, stacks small files together so one worker handles many, and counts the walk to each file as extra weight.
:::

**What the scan does.** For file sources (Parquet, ORC, JSON, CSV, text, Avro) the scan operator `FileSourceScanExec` lists the files, turns each into one or more `PartitionedFile` splits, and packs those splits into `FilePartition`s with `FilePartition.getFilePartitions`. Each `FilePartition` becomes one task. The result is the partition count of the scan stage, and everything downstream that is narrow (filter, project, partial aggregate) inherits it.

**The sizing rule.** Two settings and the cluster size give the target split size:

| Setting | Default | Meaning |
|---|---|---|
| `spark.sql.files.maxPartitionBytes` | 128 MB | Upper bound for the bytes in one partition |
| `spark.sql.files.openCostInBytes` | 4 MB | Estimated cost of opening one file, added to every file when packing |
| `spark.sql.files.minPartitionNum` | unset (default parallelism) | Suggested minimum partition count |
| `spark.sql.files.maxPartitionNum` | unset | Suggested maximum; if the count would exceed it, the split size is raised |

The split size is `maxSplitBytes = min(maxPartitionBytes, max(openCostInBytes, bytesPerCore))`, where `bytesPerCore = (total file bytes + number of files x openCostInBytes) / minPartitionNum`, and `minPartitionNum` falls back to the default parallelism (the total number of cores of the application). Splittable files are cut at multiples of `maxSplitBytes`. The pieces are then sorted by size, largest first, and packed greedily: a new partition starts when the bytes already in it (each piece counted with its `openCostInBytes` added) plus the size of the next piece would exceed `maxSplitBytes` (`FilePartition.getFilePartitions`, "Next Fit Decreasing").

Two consequences matter in practice. First, the 128 MB default is only reached when the data is large relative to the cluster. With 10 GB of Parquet and 40 cores, `bytesPerCore` is 250 MB, the limit applies and you get about 80 tasks. With 200 cores, `bytesPerCore` is 51 MB and the scan uses about 200 smaller tasks, because Spark prefers to keep every core busy. Second, small files are cheap to schedule only up to a point: each file counts as at least 4 MB, so a thousand 100 KB files are packed roughly 30 to a partition, not 1,000 to one.

**Which files can be split.** Parquet and ORC split at row group or stripe boundaries, so one big file becomes many tasks. Plain text, CSV and JSON lines split at line boundaries when uncompressed. Compressed text splits only with a splittable codec (bzip2); a gzip or zstd text file is a single partition however large it is, so one 20 GB `.csv.gz` is read by one core. The fix is upstream: land data in a splittable format, or convert once and re-read.

**Observed on Spark 4.3.0 in local mode with 4 cores.** A directory of 8 Parquet files totalling 53 MB produced 4 scan partitions with the default 128 MB, 16 with `maxPartitionBytes` set to 4 MB, and 56 with 1 MB. Setting `spark.sql.files.minPartitionNum` to 16 on the defaults also gave 16 partitions. The default case shows the `bytesPerCore` term at work: 53 MB of data plus 8 x 4 MB of open cost, divided by 4 cores, is about 21 MB, well under 128 MB.

**Sizing for your workload.** Raise `maxPartitionBytes` (for example to 256 MB) when tasks are tiny, scheduling overhead dominates and the scan stage has thousands of tasks of a second each. Lower it when per-row work is heavy (JSON parsing, regular expressions, Python UDFs) or when decompressed rows are much larger than the file bytes, so each task stays well inside its share of executor memory (see [Memory management](#memory)). Remember that the byte size is *file* size, not in-memory size: a 128 MB Parquet split of highly compressed, low-cardinality columns can expand to several times that once decoded.

**Looking at partition sizes.** Skew and emptiness are visible in two lines:

```python
from pyspark.sql import functions as F
df.groupBy(F.spark_partition_id().alias("p")).count().orderBy("p").show()
print(df.rdd.glom().map(len).collect())   # rows per partition, small data only
```

`spark_partition_id()` is the SQL-side way and works on any DataFrame; `glom` is an RDD call that collects each partition into a list, so use it only on small data. On the test table above each of the 4 partitions held exactly 1,000,000 rows; `spark.range(100).repartition(4)` gave `[25, 26, 24, 25]`. In the Spark UI the same information is the Summary Metrics table of a stage: a maximum duration or input size far above the median is skew, and many tasks with zero records mean the count is too high.

::: deeper
**Why the formula includes bytes per core.** The rule predates DataFrames and exists so that small inputs do not produce one fat partition on a large cluster. It also explains a common surprise: the same query on the same files yields more tasks after you add executors. If the exact task count matters (for example to make the number of output files predictable), set it explicitly with `repartition` instead of relying on the read-side rule.

**Bucketed and partitioned sources.** For tables bucketed with `bucketBy`, the scan produces one partition per bucket when bucketing is usable (`spark.sql.sources.bucketing.enabled`, default true), ignoring the size rule, so that a join on the bucket column needs no exchange. For a directory-partitioned table the size rule applies to the files that survive pruning, so pruning also reduces the task count.

**Failure modes.** A large number of tiny files makes the driver slow before any task runs: listing is parallelised as a Spark job above `spark.sql.sources.parallelPartitionDiscovery.threshold` (default 32 paths), and every file becomes a `PartitionedFile` object held on the driver. On object stores the listing and per-file open latency dominate; the fix is compaction (see [Small files and output layout](#smallfiles)). Corrupt or deleted files fail the job unless `spark.sql.files.ignoreCorruptFiles` or `ignoreMissingFiles` (default false) is set, which hides data loss; prefer fixing the source.

**Version notes.** The Dataset V1 file scan described here is still the default for built-in file sources. Table formats such as Iceberg and Delta plan their own splits (Iceberg uses `read.split.target-size`, 128 MB by default), so for those tables the Spark settings above may not be the ones in effect; see the [lakehouse lesson](index.html#lakehouse).

> **Interview:** "Why does my job read 500 GB with only 40 tasks?" A strong answer: "First check the format. If the input is gzip-compressed text each file is one partition, so the task count equals the file count. If it is Parquet, the split size is `min(maxPartitionBytes, max(openCost, bytesPerCore))`, so I look at the number of files after pruning and the cluster's core count; a few huge files with unsplittable compression, or a `minPartitionNum` that is too low on a small cluster, would do it. The remedy is a splittable format, a smaller `maxPartitionBytes`, or an explicit `repartition` right after the scan if the scan itself is cheap."
:::

::: check
?? Roughly how many scan tasks does 10 GB of Parquet get with the default settings?
About 80 when the application has 80 or fewer cores, because the split size is capped at 128 MB. With more cores the split size shrinks to `bytesPerCore`, so for example 200 cores gives about 200 tasks of about 51 MB.

?? Why is a single 20 GB `.csv.gz` file slow to read, and what is the fix?
Gzip is not splittable, so the whole file is one partition read by one task. Convert it once into a splittable format such as Parquet, or have the producer write many smaller gzip files.

?? What does `openCostInBytes` do?
It adds a fixed 4 MB of cost to every file during packing and in the bytes-per-core calculation, so many small files are combined into a partition instead of each getting its own task.
:::

::: resources
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · maxPartitionBytes, openCostInBytes and the other file settings with their defaults
- Repo: [FilePartition.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/datasources/FilePartition.scala) · the packing and maxSplitBytes code
- Blog: [Spark Internals stories: Partitions, the grain of parallelism](https://vinodkc.github.io/sparklearning/partitioning/partitions_coalesce_repartition_pruning.html) · Vinod KC on partitions, coalesce, repartition and pruning
- Book: [The Internals of Spark SQL: FileSourceScanExec](https://books.japila.pl/spark-sql-internals/physical-operators/FileSourceScanExec/) · how a file scan is planned into partitions
:::

### Changing the count: repartition, range, coalesce and hints

::: plain
Suppose a warehouse has 200 trolleys of parcels and you now need to deliver to 10 towns. You can have everyone dump parcels into the right town's pile (a full reshuffle, expensive but even), or you can simply push neighbouring trolleys together to make 10 bigger trolleys (cheap, but the piles end up uneven and nobody new helps). Spark offers both, and the second one has a catch: the workers who were pushing trolleys are now the workers who do the next job too.
:::

**The four operations.**

| Call | Exchange? | Partitioner | What you get |
|---|---|---|---|
| `repartition(n)` | Yes | Round robin | `n` partitions of nearly equal size, rows placed with no regard to content |
| `repartition(col)` or `repartition(n, col)` | Yes | Hash (Murmur3 of the columns, modulo n) | All rows with the same key together; count is `n`, or `spark.sql.shuffle.partitions` when `n` is omitted |
| `repartitionByRange(n, col)` | Yes, plus a sampling job | Range | Contiguous, sorted key ranges of roughly equal row counts |
| `coalesce(n)` | No | None | Existing partitions merged; the count can only go down |

The Spark 4.3.0 plans confirm the details: `repartition(4)` shows `Exchange RoundRobinPartitioning(4), REPARTITION_BY_NUM`; `repartition("k")` shows `Exchange hashpartitioning(k, 8), REPARTITION_BY_COL` (with `spark.sql.shuffle.partitions` set to 8); `repartitionByRange(4, "k")` shows `Exchange rangepartitioning(k ASC NULLS FIRST, 4)`. `coalesce(100)` on a 4-partition input leaves 4 partitions, because it never creates new ones, while `repartition(100)` produces 100 (many of them empty on small data).

**Choosing.** Use `repartition(n)` to even out sizes or to set the parallelism of a stage that follows. Use `repartition(col)` when the next step needs equal keys together and you want the exchange to be reused: a following `groupBy(col)`, window `partitionBy(col)` or join on `col` then needs no second exchange, which `explain()` confirms by the absence of another `Exchange`. Use `repartitionByRange` when downstream consumers benefit from sorted ranges (writing files that data skipping or a sorted scan can exploit, or a sort-merge-like consumer). Use `coalesce(n)` to reduce the count cheaply when the data is already well spread, for example after a heavy filter that left most partitions nearly empty.

**Why `coalesce(1)` can make the whole upstream stage single-threaded.** `coalesce` is a narrow operation. It does not add a stage boundary, so its tasks run in the *same stage* as the operators before it, and the number of tasks in a stage is the number of partitions the stage outputs. With `coalesce(1)` that is one task, running everything the stage contains. If the preceding operator is a scan and a filter, those run in one task over all the data. If it is the final half of an aggregation, as in `df.groupBy("k").agg(...).coalesce(1).write...`, the plan is `Coalesce 1` over `HashAggregate` over `Exchange`: the shuffle read, the final aggregation and the write all execute in one task.

[[fig:coalesceRepartition]]

[[fig:partition_coalesce]]

> **Pitfall:** `coalesce(1)` (and any small `coalesce(n)` after expensive work) shrinks the parallelism of the work *before* it, not only the write. When you must produce one file, use `repartition(1)`. The plan then has `Exchange SinglePartition`: the aggregation keeps its 200 partitions and only the cheap final copy to a single task is serial.

**Hints in SQL.** The same operations exist as hints (plus `REBALANCE_BY_SIZE(size, ...)`, which takes an advisory partition size), which is useful for SQL-only pipelines, views and code that cannot be changed:

```sql
SELECT /*+ REPARTITION(400, event_date) */ * FROM events;
SELECT /*+ COALESCE(10) */ * FROM small_result;
SELECT /*+ REPARTITION_BY_RANGE(8, k) */ * FROM events;
SELECT /*+ REBALANCE(event_date) */ * FROM events;
```

On 4.3.0 the first three produce the same `Exchange` or `Coalesce` nodes as the DataFrame calls. `REBALANCE` is different: it is resolved by AQE, so with `spark.sql.adaptive.enabled` set to false it does nothing at all (the plan has no exchange), and with AQE on it creates an exchange whose partition sizes are fixed after the map stage has finished.

::: deeper
**How `REBALANCE` works.** `REBALANCE` adds a `RebalancePartitions` node. The AQE rule `CoalesceShufflePartitions` merges small partitions toward `spark.sql.adaptive.advisoryPartitionSizeInBytes` (64 MB), and `OptimizeSkewInRebalancePartitions` splits oversized ones, controlled by `spark.sql.adaptive.optimizeSkewsInRebalancePartitions.enabled` (default true). The effect is that the reducers get blocks of roughly the advisory size regardless of how the keys are distributed, which makes it the preferred hint before a write: it avoids both many tiny files and a few giant ones. `REBALANCE(col)` keeps equal keys together *when they fit*, but a hot key that exceeds the advisory size may be split across reducers, so do not rely on it where equal keys must be in one partition for correctness.

**Round robin and determinism.** `repartition(n)` assigns rows to partitions by position, starting from a per-task pseudo-random offset. If a map task is retried and rows arrive in a different order, the same row could land in a different partition, and a reducer that already finished would see inconsistent data. To prevent this Spark sorts the rows within each partition before round robin when `spark.sql.execution.sortBeforeRepartition` is true (the default). It costs a local sort; if the upstream is deterministic you still pay it. Hash and range partitioning are deterministic by value and need no sort.

**Range partitioning needs sampling.** `repartitionByRange` and `ORDER BY` first run a job that samples the key (`spark.sql.execution.rangeExchange.sampleSizePerPartition`, default 100 samples per partition) to pick boundaries, then shuffle. Two consequences: the input is computed (or read) twice unless it is cached, and heavily repeated keys produce uneven ranges, since equal keys can never be split across two ranges.

**Interaction with AQE.** An exchange created by `repartition(n)` with an explicit `n` is not coalesced by AQE, because the user asked for exactly that number; `repartition(col)` without `n` uses `spark.sql.shuffle.partitions` and *can* be coalesced and skew-adjusted. If you want AQE to choose the final count, omit `n` (or use `REBALANCE`); if you want a fixed count, give `n`. Exchanges requested by the planner (for aggregates and joins) are always eligible. See [Adaptive Query Execution](#aqe) and the sizing advice in [Shuffle internals](#shuffle).

**The partitioner is a contract.** When the planner sees that a child already satisfies the required distribution, it drops the exchange. `df.repartition("k").groupBy("k").count()` runs one exchange, not two. A different set of columns, a different `n`, or a hash partitioning produced by a *different function* (for example a bucketed table written by Hive's hash) breaks the match and the exchange comes back.

> **Interview:** "A job writes a single CSV from a large aggregation using `coalesce(1)` and has become very slow. Why, and what do you change?" Model answer: "`coalesce` is a narrow transformation, so it is folded into the stage that produces the data. The final aggregation, which was spread over the shuffle partitions, now runs in one task, so one core does all of it and its memory limits the whole stage. I replace it with `repartition(1)`, which adds an exchange: the aggregation keeps its parallelism and only the final copy is serial. If the result is very large I question whether one file is really needed, or write many files and merge them in a separate step."
:::

::: check
?? Which call shuffles, and which does not: `repartition(8)`, `coalesce(8)`, `repartition("k")`, `repartitionByRange(8, "k")`?
All except `coalesce(8)` shuffle. `coalesce` merges partitions inside the previous stage and can only reduce the count. `repartitionByRange` also runs a sampling job to choose boundaries.

?? What does the plan look like for `groupBy().agg().coalesce(1)`, and why is it slow?
`Coalesce 1` sits in the same stage as the final `HashAggregate`, so that stage has a single task and the aggregation is serial. `repartition(1)` places the single partition after an `Exchange SinglePartition`.

?? Why does `REBALANCE` do nothing when AQE is off?
It is implemented by AQE: the exchange is planned as a rebalance and its final partition sizes are set from runtime statistics. Without AQE there is no stage at which to measure them, so the hint is ignored.
:::

::: resources
- Docs: [Partitioning hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html#partitioning-hints) · COALESCE, REPARTITION, REPARTITION_BY_RANGE and REBALANCE with their forms
- Blog: [Spark Internals stories: Partitions, the grain of parallelism](https://vinodkc.github.io/sparklearning/partitioning/partitions_coalesce_repartition_pruning.html) · worked examples of coalesce versus repartition
- Docs: [Dataset.repartition API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.repartition.html) · semantics of the column and count arguments
- Docs: [Adaptive query execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · coalescing and skew settings that REBALANCE builds on
- Book: [The Internals of Spark SQL: RebalancePartitions](https://books.japila.pl/spark-sql-internals/logical-operators/RebalancePartitions/) · the logical operator behind the hint
:::

### Partitioned output and partition pruning

::: plain
A library with all its books on one huge shelf makes you search every book. A library sorted into rooms by year lets you walk straight into the right room. Writing data into one directory per date is the same idea: a reader that only wants last Tuesday never opens the other rooms. The price is paid by the people who stock the shelves: if every delivery person carries books from every year, each room ends up with a hundred thin deliveries instead of one tidy pile.
:::

**What `partitionBy` does.** `df.write.partitionBy("dt")` does not change how Spark partitions the DataFrame in memory. It only changes how each task *writes*: every task creates one directory per distinct `dt` value it holds, and one file in it. So the number of files is

**files = sum over write tasks of the number of distinct partition values in that task** (and more if a file reaches `spark.sql.files.maxRecordsPerFile`, default 0 = unlimited).

If the data arrives in 200 arbitrary partitions and holds 30 dates, up to 6,000 files are written, each with a few kilobytes of a date's rows. The plan has no signal for this; it is visible only in the output listing and as slow metadata operations on the next read. Measured on 4.3.0 with 8 upstream partitions and 30 dates, a plain `partitionBy("dt")` wrote 240 files; the fix below wrote 30.

```python
big.repartition("dt").write.partitionBy("dt").parquet(path)   # 30 files, one per date
spark.conf.set("spark.sql.files.maxRecordsPerFile", 1000)    # cap file size: 10 files for 10,000 rows
```

[[fig:partition_files]]

**Choosing the fix.** `repartition(partition_cols)` gives exactly one file per partition value, which is right when every date has a similar amount of data. When one date is much larger than the rest, that date becomes one huge task and one huge file; add a salt or combine `repartition(n, dt, expr)` with `maxRecordsPerFile` to split it. `REBALANCE(dt)` lets AQE size the reducers by bytes and split large ones, which is usually the most robust choice for production writes. Sorting within partitions (`sortWithinPartitions`) before writing improves compression and data skipping in the files but does not reduce the file count. Finally, `spark.sql.sources.partitionOverwriteMode` defaults to `STATIC`: an overwrite of a partitioned path deletes *all* existing partitions before writing. Set it to `dynamic` to replace only the partitions the new data touches, or use a table format with atomic partition replacement (see [Storage and table-format optimization](#storageopt)).

**Static partition pruning.** A filter that references only partition columns, such as `WHERE dt = '2026-11-13'`, is evaluated at planning time against the directory listing; the files of other directories are not even opened. In the plan it appears as `PartitionFilters: [isnotnull(dt), (dt = 7)]` on the `FileScan`, and the scan reports fewer files read. A filter on an ordinary column goes to `PushedFilters` instead: it can skip row groups through Parquet statistics but never whole directories. Pruning depends on the filter being *about the partition column*. If the partition column is derived from another one (`dt` from `event_ts`), a filter on `event_ts` does not prune, so queries must also constrain `dt` or the table must be declared with a generated partition column (a feature of table formats such as Delta; Iceberg has hidden partitioning).

**Dynamic partition pruning (DPP).** Often the date to read is not a literal but the result of a join, as in "sales for the days that the calendar table marks as holidays". The planner cannot prune at planning time, so it inserts a *pruning filter* whose values are computed at run time from the other side of the join. It requires: a partitioned table on one side joined on its partition column, a selective filter on the other side, and a way to get the filtering side's values cheaply. By default (`spark.sql.optimizer.dynamicPartitionPruning.enabled` true) Spark only does this when it can **reuse an existing broadcast** of the small side, `spark.sql.optimizer.dynamicPartitionPruning.reuseBroadcastOnly` being true. A trimmed plan from 4.3.0 with AQE off, joining a partitioned table to a broadcast `dim` filtered to one row:

```text
BroadcastHashJoin [cast(dt as bigint)], [dt], Inner, BuildRight
:- FileScan parquet [id,dt] ... PartitionFilters: [isnotnull(dt),
:     dynamicpruningexpression(cast(dt as bigint) IN dynamicpruning#4)]
:     +- SubqueryBroadcast dynamicpruning#4
+- ReusedExchange ... BroadcastExchange
```

The `SubqueryBroadcast` is the same broadcast that the join uses, computed once and probed twice: first to choose the directories, then to join.

::: deeper
**Where pruning is applied.** Static pruning is performed by `PruneFileSourcePartitions` on the catalog's partition values, and for Hive-style tables the pruning can be pushed into the metastore (`spark.sql.hive.metastorePartitionPruning`, default true) so that a table with a million partitions does not load them all. DPP is the rule `PartitionPruning`, which adds a `DynamicPruningSubquery` and later turns it into a `SubqueryBroadcastExec`. If the plan shows `dynamicpruningexpression(true)`, the rule considered pruning and decided against it, for example because the filtering side was not selective enough (`spark.sql.optimizer.dynamicPartitionPruning.fallbackFilterRatio`, default 0.5, is used when no broadcast can be reused) or because the join side had to be broadcast itself.

**Partition discovery cost.** Reading a path-based partitioned dataset requires listing every directory. For tens of thousands of partitions on an object store this takes minutes and runs on the driver, before any task. Registering the table in a catalog with stored partition metadata, or using a table format with manifests, avoids the listing. Also note `spark.sql.sources.partitionColumnTypeInference.enabled` (default true): a directory name like `dt=20261113` is inferred as an integer, which can surprise a join against a string column and adds casts to the plan, as in the DPP plan above.

**Choosing the partition column.** Pick low cardinality columns that queries filter on, normally date. Each distinct value costs at least one file per writer and one catalog entry, so partitioning by a column with a million values produces millions of tiny files. For high-cardinality access paths use bucketing, sorting and file statistics, or a table format's clustering, not directories. The Data Engineering course discusses [lakehouse layout](index.html#lakehouse).

> **Interview:** "A daily job writes 200 GB partitioned by date and the next day's readers are slow. What do you look at?" Model answer: "I count the files per partition. If the write used arbitrary upstream partitions, each task wrote a file into every date it touched, so one date may have hundreds of kilobyte-sized files. I would repartition or rebalance by the partition column before the write, set a records or bytes cap per file for large dates, and compact existing partitions in a separate job. For the read side I check that the queries filter on the partition column itself so `PartitionFilters` is populated, and that dynamic pruning applies for joins against a small filtered dimension."
:::

::: check
?? A job has 200 upstream partitions and writes 30 dates with `partitionBy`. How many files can result, and how do you reduce them?
Up to 6,000, one per task per date it holds. Repartition or rebalance by the partition column before writing so each date is handled by one task (30 files), and cap file size with `maxRecordsPerFile` for oversized dates.

?? How can you tell from `explain()` that a query pruned partitions?
The `FileScan` shows `PartitionFilters` with the predicate on the partition column; for dynamic pruning it contains a `dynamicpruningexpression` with a `SubqueryBroadcast` and usually a `ReusedExchange` of the broadcast join side.

?? Why does a filter on `event_ts` not prune a table partitioned by `dt`, even if `dt` is derived from it?
Pruning works on the partition column values stored in the directory names, and Spark does not know the relation between `event_ts` and `dt`. Filter on `dt` as well, or use a table format that knows the derivation.
:::

::: resources
- Docs: [Generic file source options and partition discovery](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html#partition-discovery) · directory layout, type inference and discovery
- Article: [Dynamic Partition Pruning in Apache Spark (SPARK-11150)](https://issues.apache.org/jira/browse/SPARK-11150) · the JIRA and design discussion behind DPP
- Book: [The Internals of Spark SQL: PartitionPruning](https://books.japila.pl/spark-sql-internals/logical-optimizations/PartitionPruning/) · the rule that inserts the pruning subquery
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · maxRecordsPerFile, openCostInBytes, adaptive settings
:::

## Caching

Partitioning decides how work is divided; caching decides which finished work is kept. A cached DataFrame stores its partitions, once computed, in executor memory (and disk), so that a second action reads them instead of recomputing the plan. The topic below covers what is stored, in which format and level, how a later query finds it, and the traps: laziness, invalidation and competition for memory.

### Caching DataFrames and tables

::: plain
A chef who needs a rich stock in five dishes does not simmer bones five times. The stock is made once and kept in the fridge. That only pays off if the stock is used more than once, and if the fridge has room: a fridge stuffed with things nobody will cook makes the cook throw out ingredients that were needed. Caching is that fridge, and it never knows if the farmer changed the recipe's ingredients overnight unless you tell it.
:::

**What happens when you call `cache()`.** `df.cache()` is `persist()` with the default storage level. It does not run anything: it registers the *analyzed logical plan* of `df` with the session's `CacheManager`, which wraps it in an `InMemoryRelation` that holds the cached data once it exists. Nothing is stored until an action runs the plan; the first action both computes the result and fills the cache partition by partition. On Spark 4.3.0 `df.cache()` reports the level as `Disk Memory Deserialized 1x Replicated` (that is `MEMORY_AND_DISK`) and `is_cached` is true before any data has been materialized. A common idiom is therefore `df.cache(); df.count()` to force the fill.

**Storage levels.** `persist(StorageLevel)` chooses where partitions live:

| Level | Where | Notes |
|---|---|---|
| `MEMORY_AND_DISK` (the DataFrame default) | Memory first, spill the rest to local disk | Safe default; reading from disk is still cheaper than recomputation for expensive plans |
| `MEMORY_ONLY` | Memory only | A partition that does not fit is dropped and recomputed from the plan when needed |
| `DISK_ONLY` | Local disk | For large, expensive intermediates when memory is tight |
| `*_2` variants | As above, two replicas | Faster recovery from an executor loss, doubles space |
| `OFF_HEAP` | Off-heap memory | Needs `spark.memory.offHeap.enabled`; see [Memory management](#memory) |

**Columnar, compressed format.** For DataFrames the cache is not a list of rows. The default `DefaultCachedBatchSerializer` (`spark.sql.cache.serializer`) groups rows into batches of `spark.sql.inMemoryColumnarStorage.batchSize` (10,000) and stores each column as a compressed byte array, using run-length, dictionary, delta and boolean bit-set encodings picked per column (`spark.sql.inMemoryColumnarStorage.compressed`, default true). Because each batch also keeps min and max statistics per column, a filter on a cached DataFrame can skip batches (`spark.sql.inMemoryColumnarStorage.partitionPruning`, default true), and a query that needs three columns reads only those three. A cached table therefore often takes less memory than the raw rows, though it is serialized, so a cache read costs more CPU than a fully in-memory deserialized object.

**How a later query uses the cache.** Matching happens on the plan, not on the variable. When a new query is analyzed, `CacheManager.useCachedData` replaces any sub-plan that is *semantically equal* to a cached plan with an `InMemoryRelation`. That is why `df2 = df.where(...)` also benefits from `df.cache()`: its plan contains `df`'s plan. On 4.3.0 a later `select("id")` on a cached filtered DataFrame shows:

```text
InMemoryTableScan [id]
   +- InMemoryRelation [id, k, pad], StorageLevel(disk, memory, deserialized, 1 replicas)
         +- *(1) Filter (isnotnull(k) AND (k < 5))
            +- FileScan parquet ...
```

The scan below `InMemoryRelation` is the plan that *would* run on a cache miss; it is not executed again while the cache holds. In the UI the SQL tab shows an `InMemoryTableScan` node, and the Storage tab lists the cached RDD with its size, level and the fraction cached.

**SQL and catalog commands.** `CACHE TABLE t` is **eager** by default and `CACHE LAZY TABLE t` is lazy, which differs from the DataFrame call; `UNCACHE TABLE t` and `df.unpersist()` release it, `spark.catalog.cacheTable`, `isCached` and `clearCache()` do the same through the catalog, and `CLEAR CACHE` empties everything in the session. `df.createOrReplaceTempView("e")` followed by `CACHE TABLE e` caches the view's plan. In tests on 4.3.0 `isCached("e")` was true after `CACHE LAZY TABLE` before any action, false after `UNCACHE`, and false after `clearCache()`.

**When the source changes.** A cache is a snapshot, but Spark invalidates it in some cases:

- A write through Spark to the same path or table (overwrite, insert) triggers `recacheByPath`, so on 4.3.0 a cached read of a path returned the new 20 rows after the same session overwrote it.
- Changes made *outside* the session are invisible. When extra Parquet files were copied into the directory, the cached DataFrame still counted 10 rows, and so did a freshly built DataFrame on the same path, since its plan matched the cache. `REFRESH TABLE t` or `spark.catalog.refreshByPath(path)` rebuilt it (30 rows).
- Streaming and long-running applications should not rely on a cache for data that other writers change; read it again or refresh on a schedule.

**When to cache.** Cache when the same expensive result is read at least twice, and the second read is more expensive than keeping it: a cleaned dataset feeding several aggregations; a training set used by many model iterations; a small lookup used in a loop. Do not cache a result that is read once, a result as cheap as re-reading the source, or something so large that it evicts everything else. A Parquet scan is already fast and columnar; caching a plain `read.parquet` often gains nothing.

> **Pitfall:** Caching a DataFrame and then reading only part of it with a `limit`, `take` or `show` fills only the partitions that were touched. The Storage tab then shows a low "fraction cached" and later full scans recompute the missing partitions every time. Force a complete materialization with `count()` (or a `noop` write) when you need it complete.

> **Tip:** Always `unpersist()` when the cached result is no longer needed. Cached blocks use storage memory, which execution can only borrow back by evicting blocks, so a forgotten cache quietly shrinks the memory available for shuffles and joins.

::: deeper
**Memory accounting.** Cached blocks live in the *storage* region of the unified memory manager. Execution (shuffle, joins, sorts) can evict cached blocks when it needs memory, down to the `spark.memory.storageFraction` threshold (0.5 of unified memory), but storage cannot evict execution. With `MEMORY_AND_DISK` an evicted block is written to local disk; with `MEMORY_ONLY` it is simply lost and recomputed on next use. Eviction is least-recently-used within the storage pool. A job that caches too much therefore shows rising GC time, disk spill in the cache and tasks that recompute partitions; the Storage tab (size in memory versus on disk) and the executors tab are the diagnostics. See [Memory management](#memory).

**Recomputation guarantees.** A lost cached block is not an error: the task recomputes it from the plan. This is what separates a cache from a checkpoint, which cuts the lineage. It also means that a cache over a *nondeterministic* plan (random values, `current_timestamp`, a non-idempotent UDF) can return different values after an executor loss; materialize and write such results instead.

**Cost of the cache itself.** Building the cache turns the plan into a columnar batch builder, which adds CPU and one copy of the data. For a plan with a single downstream use this is pure overhead. The plan underneath `InMemoryRelation` is also fixed once cached: later predicates cannot be pushed below it, only used to skip batches by their statistics.

**Version notes.** `DataFrame.cache()` keeps the `MEMORY_AND_DISK` default in Spark 4.3.0, as reported by `df.storageLevel`; the RDD API `rdd.cache()` is `MEMORY_ONLY`, a difference that catches people who mix the APIs.

> **Interview:** "When would you not cache, even though a DataFrame is used twice?" Model answer: "If the DataFrame is a cheap scan of columnar files, caching only adds a serialization pass and memory pressure; the second read is about as fast. If the DataFrame is large relative to storage memory the blocks get evicted and recomputed, so the cache costs more than it saves. If the source changes between uses, a stale cache gives wrong answers. And if the result is nondeterministic I would write it out instead, so repeated reads agree. I cache when an expensive, deterministic result is reused several times, I force it fully with `count()`, and I unpersist when I am done."
:::

::: check
?? Is `df.cache()` eager? And `CACHE TABLE t`?
`df.cache()` is lazy: the first action fills it. `CACHE TABLE t` is eager by default; `CACHE LAZY TABLE t` is the lazy form.

?? A cached DataFrame did not show new files added to its folder by another application. Why, and what fixes it?
The cache is a snapshot matched by plan, and only writes made through the same session invalidate it. Run `REFRESH TABLE` or `spark.catalog.refreshByPath`, or unpersist and rebuild.

?? What storage level does `df.cache()` use for a DataFrame, and what happens to a partition that does not fit?
`MEMORY_AND_DISK`. It spills to local disk; with `MEMORY_ONLY` it would be dropped and recomputed.
:::

::: resources
- Docs: [Caching data in memory](https://spark.apache.org/docs/latest/sql-performance-tuning.html#caching-data) · the cache settings and the CACHE TABLE behaviour
- Docs: [RDD persistence storage levels](https://spark.apache.org/docs/latest/rdd-programming-guide.html#rdd-persistence) · levels and the guidance on which to choose
- Book: [The Internals of Spark SQL: CacheManager](https://books.japila.pl/spark-sql-internals/CacheManager/) · how plans are registered and matched
- Repo: [InMemoryRelation.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/columnar/InMemoryRelation.scala) · the cached batch serializer and relation
- Docs: [CACHE TABLE](https://spark.apache.org/docs/latest/sql-ref-syntax-aux-cache-cache-table.html) · eager and lazy forms and storage level option
:::

## Checkpointing

Caching keeps data but remembers how it was made, so a lost block can be recomputed. Checkpointing keeps data and *forgets* how it was made: the plan and the lineage start again at the saved data. That is the right tool for a different problem, a plan that has become so long that planning or recovery itself is the bottleneck. The topic below covers the three variants, what is written where, and why iterative jobs need it.

### Reliable and local checkpoints, and cutting lineage

::: plain
A long recipe passed down by hand eventually becomes a page of crossings-out. Copying the current state onto a clean sheet, and throwing the old pages away, keeps the instructions short. A reliable checkpoint is a clean sheet filed in a safe cabinet that everyone can reach. A local checkpoint is a clean sheet kept in the cook's own apron pocket: quicker to make, gone if the cook leaves. In both cases nobody can see how the dish was first made, and nobody needs to.
:::

**The problem being solved.** Every transformation adds a node to the logical plan and a dependency to the RDD lineage. In an iterative job (graph algorithms, iterative refinement, a loop that feeds its output back as input, incremental feature building) both grow with each iteration. Three things degrade. Analysis and optimization of a tree with thousands of nodes takes seconds to minutes on the driver, and it is repeated for every action. Deep trees overflow the stack in recursive rules and in Java serialization of the lineage, giving `StackOverflowError`. And a failure late in the loop forces recomputation along the whole chain. On Spark 4.3.0, 30 chained `withColumn` calls produced an analyzed plan of about 3,000 characters while the optimized plan was 76 characters: the optimizer collapses the projections, but the analysis cost scales with the unoptimized tree.

**What `checkpoint()` does.** With a checkpoint directory set, `DataFrame.checkpoint()` runs the plan, writes each partition to files under `<checkpointDir>/<random id>/rdd-<n>/part-0000x`, and returns a **new DataFrame** whose plan is just a `Scan ExistingRDD` over those files. Use the returned DataFrame; the original is unchanged.

```python
spark.sparkContext.setCheckpointDir("hdfs:///tmp/ckpt")     # any Hadoop-compatible path
for i in range(30):
    state = step(state)
    if i % 10 == 9:
        state = state.checkpoint()      # eager: runs a job now, plan becomes Scan ExistingRDD
```

| | `cache()` / `persist()` | `localCheckpoint()` | `checkpoint()` |
|---|---|---|---|
| Stored | Executor memory and local disk | Executor storage (`MEMORY_AND_DISK` by default; `localCheckpoint(eager, storageLevel)` lets you choose) | Checkpoint directory on a shared file system |
| Lineage | Kept | Cut | Cut |
| Survives executor loss | Yes, by recomputing | No: lost blocks cannot be rebuilt | Yes |
| Survives application end | No | No | Files remain, but only the application itself can use them |
| Speed | Fast | Fast, no replication or network write | Slower: serialized and written with the file system's replication |

[[fig:partition_persist]]

**Eager or lazy.** Both `checkpoint(eager=True)` and `localCheckpoint(eager=True)` default to eager: the job runs immediately inside the call. With `eager=False` the data is written the first time an action runs the returned DataFrame, which suits cases where the checkpoint is a safety net that may not be used. The directory is not cleaned up by default: `spark.cleaner.referenceTracking.cleanCheckpoints` is false on 4.3.0, so old `rdd-<n>` folders accumulate until you delete them or enable the setting (it removes a checkpoint when its RDD is garbage-collected on the driver).

**Choosing.** Use `checkpoint()` when a failure would be expensive and executors are not stable: Kubernetes with spot nodes, a long loop, a result that feeds an hour of downstream work. Use `localCheckpoint()` when the point is only to cut the plan and a rare rerun is acceptable, for example short loops on stable executors; it avoids the cost of writing to HDFS or object storage. Neither is a data format. The files are in an internal serialized format that only the same application can load, so a result that other jobs or people must read belongs in a table or Parquet file. Writing to Parquet or a table format and reading back is often the better "checkpoint": it is visible, can be inspected and compacted, cuts the plan the same way, and survives the application.

> **Pitfall:** A reliable checkpoint on an object-store path is correct but slow, and its small `part-` files inherit the same partition count as the plan, so a checkpoint of 20,000 partitions writes 20,000 files each time. Coalesce or repartition to a sensible count before checkpointing.

> **Tip:** In a loop, checkpoint every N iterations rather than every one. Pick N from the point where plan or analysis time starts to grow noticeably (a few seconds per action is a good threshold), and `cache()` the state before the checkpoint if the same DataFrame is also read elsewhere.

::: deeper
**Where it lives in the code.** `Dataset.checkpoint` calls `checkpoint(eager, reliableCheckpoint = true, storageLevel = None)`, which executes the physical plan to an RDD, calls `RDD.checkpoint()` (or, for the local variant, optionally `persist` with the requested level and then `localCheckpoint()`), and if eager runs `doCheckpoint()` right away, which is the job that writes the data. The RDD side is `ReliableRDDCheckpointData`, which writes the partitions through `ReliableCheckpointRDD.writeRDDToCheckpointDirectory`, and `LocalRDDCheckpointData`, which persists with a disk-backed storage level (`MEMORY_AND_DISK` unless the RDD is already persisted or a level is passed) and uses `LocalCheckpointRDD` as the new parent. The lineage is replaced by a `CheckpointRDD`, the DAG shrinks to a single `RDD`, and `RDD.isCheckpointed` becomes true. The result is wrapped in a `LogicalRDD`, which is the `Scan ExistingRDD` in the plan, and which also keeps the output partitioning and ordering when known.

**Compression.** Reliable checkpoint blocks are compressed with the codec set in `spark.io.compression.codec` when `spark.checkpoint.compress` is true, which is its default on 4.3.0. The files can only be read by a Spark with the same setting, which matters only when moving a checkpoint directory between configurations (do not).

**Double computation.** An RDD checkpoint is performed by a *separate job* after the action that triggered it, so without a cache the lineage is evaluated twice: once for the action, once for the write. Spark's documentation recommends persisting an RDD before checkpointing it. Eager `Dataset.checkpoint` avoids a double run for its own result because the checkpoint job is the computation, but any other use of the *original* DataFrame still recomputes unless cached.

**Failure modes.** Executor loss after a local checkpoint removes blocks that cannot be recomputed, because the lineage is gone, and the job can fail. A missing or non-shared checkpoint directory fails with an error that the checkpoint directory is not set or not writable; set it before the first checkpoint and use a path all executors and the driver can reach. Nondeterministic plans are made stable by a checkpoint: the saved data is what every later action sees, which is a legitimate reason to checkpoint before a `rand()`-based split.

**Related, but different.** Structured Streaming also has "checkpoints" (offsets, state and commit logs stored in a checkpoint location). Those serve exactly-once recovery and are unrelated to `DataFrame.checkpoint`; see [Checkpointing, fault tolerance and exactly-once](#ft). RDD-level lineage and its limits are covered in [RDDs, lineage and the core abstractions](#rdd).

> **Interview:** "A graph job gets slower with every iteration and eventually throws `StackOverflowError`. Why, and how do you fix it?" Model answer: "Each iteration builds on the previous result, so the logical plan and the RDD lineage grow linearly. Analysis and optimization on the driver get slower, recursion in the planner or in lineage serialization eventually overflows the stack, and any failure recomputes the whole chain. I materialize and cut the history every few iterations with `checkpoint()` using a reliable directory, because executors on Kubernetes can disappear, and I use the returned DataFrame. If a rerun on loss is acceptable I would use `localCheckpoint()` for speed. I also cache the state if it is used twice, delete old checkpoint directories, and check the plan afterwards: it should start from `Scan ExistingRDD`."
:::

::: check
?? What does `df.checkpoint()` return and what does its plan look like?
A new DataFrame whose plan is a `Scan ExistingRDD` over the checkpoint files, so the previous plan and lineage are gone. The original DataFrame is not changed.

?? Why is `localCheckpoint()` faster, and what do you risk?
It stores blocks on executors without writing to a shared file system. If an executor holding blocks is lost, they cannot be recomputed because the lineage is cut, and the job can fail.

?? How does a checkpoint differ from a cache?
A cache keeps the lineage and can always recompute lost blocks; a checkpoint writes the data and discards the lineage. A cache also disappears with the application, while a reliable checkpoint's files stay on the file system (but only that application can use them).
:::

::: resources
- Docs: [RDD persistence and checkpointing](https://spark.apache.org/docs/latest/rdd-programming-guide.html#rdd-persistence) · storage levels and the checkpointing guidance
- Book: [The Internals of Spark Core: RDD checkpointing](https://books.japila.pl/apache-spark-internals/rdd/checkpointing/) · reliable and local checkpointing in the source
- Docs: [DataFrame.checkpoint](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.checkpoint.html) · the eager flag and return value
- Docs: [DataFrame.localCheckpoint](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.localCheckpoint.html) · the trade-off against reliable checkpointing
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · lineage, recovery and checkpointing for long lineage chains
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Scan partition size | `min(maxPartitionBytes 128 MB, max(openCost 4 MB, bytesPerCore))`; more cores can mean smaller splits |
| Small files | Each file costs at least `openCostInBytes` when packing, so many small files share a task |
| Unsplittable input | gzip or zstd text is one partition per file; use Parquet or ORC |
| `repartition(n)` | Exchange, round robin, even sizes; AQE keeps the explicit `n` |
| `repartition(col)` | Exchange, hash; default count is `spark.sql.shuffle.partitions`, AQE may coalesce |
| `repartitionByRange` | Exchange plus a sampling job; sorted, contiguous ranges |
| `coalesce(n)` | No exchange, only reduces; runs inside the previous stage |
| `coalesce(1)` | Makes that whole stage one task; use `repartition(1)` instead |
| `REBALANCE` hint | Needs AQE; sizes reducers by bytes and splits skewed ones; best before writes |
| Partition sizes | `spark_partition_id()` counts, `rdd.glom()` on small data, UI stage summary |
| Output file count | Write tasks x distinct partition values per task; repartition by the partition column first |
| Static pruning | Filter on the partition column; shows as `PartitionFilters` on the scan |
| Dynamic pruning | Join to a filtered small side, reused broadcast; shows `dynamicpruningexpression` and `SubqueryBroadcast` |
| `cache()` | Lazy, `MEMORY_AND_DISK`, columnar and compressed, matched by plan |
| `CACHE TABLE` | Eager unless `LAZY`; `UNCACHE TABLE`, `unpersist()` and `clearCache()` release it |
| Cache invalidation | Same-session writes refresh it; outside changes need `REFRESH TABLE` or `refreshByPath` |
| `checkpoint()` | Writes to the checkpoint dir, plan becomes `Scan ExistingRDD`, returns a new DataFrame |
| `localCheckpoint()` | Executor storage, fast, lost with the executor |
| Checkpoint cleanup | `cleanCheckpoints` is false by default; delete old directories |

### Practice

::: try
**1. Predict the task count.** A table is 600 GB of Parquet in 4,000 files, and the application has 300 cores. Estimate the scan partitions and say what you would change if per-row work is heavy.
:::

?? Answer to 1
Total bytes plus 4,000 x 4 MB is about 616 GB; divided by 300 cores that is about 2 GB per core, far above 128 MB, so the cap applies and the split size is 128 MB. Expect roughly 600 GB / 128 MB, about 4,700 to 5,000 tasks (files are cut at 128 MB and packed). For heavy per-row work lower `maxPartitionBytes`, for example to 64 MB, to get about 9,400 smaller tasks that finish evenly and fit memory comfortably.

::: try
**2. Fix the small files.** A job reads 200 partitions of events and runs `df.write.partitionBy("dt").parquet(out)` for 30 days of data, producing thousands of files. Write the corrected write and name two more options.
:::

?? A solution to 2
Use `df.repartition("dt").write.option("maxRecordsPerFile", 5000000).partitionBy("dt").mode("overwrite").parquet(out)`. Each date now goes to one task (30 files, more when a date has over 5 million rows). Alternatives: `df.repartition(...)` replaced by the SQL hint `REBALANCE(dt)` so AQE sizes reducers by bytes, or a separate compaction job (see [Small files and output layout](#smallfiles)). If the table is overwritten daily, also set `spark.sql.sources.partitionOverwriteMode` to `dynamic`.

::: try
**3. Diagnose a slow single task.** The UI shows a stage with one task running for an hour, while the rest of the job is idle. The code ends with `.groupBy("customer").agg(...).coalesce(1).write.csv(...)`. Explain and fix it, and say how you would verify.
:::

?? Answer to 3
`coalesce(1)` is folded into the stage with the final aggregation, so that stage has a single task that reads the whole shuffle output and aggregates it. Replace it with `repartition(1)` (or write many files and merge them elsewhere). Verify with `explain()`: the plan should show `Exchange SinglePartition` after the aggregate, and in the UI the aggregation stage should show many tasks with only a small final stage.

::: try
**4. Production task: an iterative job that degrades.** A loop of 200 iterations adds columns and joins to a DataFrame, and each iteration is slower than the last, ending in `StackOverflowError`. Propose a design that fixes it, including the caching and cleanup.
:::

?? Answer to 4
Set a checkpoint directory on a shared file system and replace the state with `state.checkpoint()` every 10 to 20 iterations, always using the returned DataFrame; the plan then restarts from `Scan ExistingRDD`. Repartition to a sensible count first so the checkpoint is not thousands of small files. If the state is used twice per iteration, `cache()` it and `unpersist()` the previous one after the new one is materialized. Delete old checkpoint folders or set `spark.cleaner.referenceTracking.cleanCheckpoints` to true. Use `localCheckpoint()` only if rerunning on executor loss is acceptable. Alternatively write each stage to a table and read it back if the intermediates should be inspectable.

::: try
**5. Stale cache.** A notebook caches a table read, a nightly job overwrites the table from another application, and the notebook still returns yesterday's numbers. Explain and fix it.
:::

?? Answer to 5
The cache is a snapshot matched by plan, and only writes made through the same session invalidate it. Another application's write is invisible. Run `spark.catalog.refreshTable` or `REFRESH TABLE` (or `refreshByPath` for a path), or unpersist and read again; for long-lived sessions refresh on a schedule or avoid caching mutable tables.

### What comes next

The next section, [Spark Connect architecture](#connect), moves from how one job runs to how clients talk to Spark: the client and server split, how a DataFrame call becomes a plan sent over gRPC, and what that split means for code that runs against a remote Spark server.
