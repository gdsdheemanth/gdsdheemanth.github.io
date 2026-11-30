This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Partitions decide everything

::: plain
A partition is the unit of parallel work: one task processes one partition. The number and size of partitions therefore decide how many cores are used, how much memory each task needs, how long the slowest task takes, and how many files get written. Partition counts are set at three points.
:::



### 1. When reading files

For file sources, Spark packs file splits into partitions of up to `spark.sql.files.maxPartitionBytes` (128 MB). Each file also carries a fixed "cost" of `spark.sql.files.openCostInBytes` (4 MB) so that many tiny files are combined into one partition rather than each getting its own task. Splittable formats (Parquet, ORC, uncompressed or splittably compressed text) can be split inside a file; a gzip text file cannot.

So reading 64 GB of Parquet gives roughly 512 tasks. If per-row work is heavy (complex parsing, UDFs), lower `maxPartitionBytes` to get more, smaller tasks; if tasks are tiny, raise it.

### 2. After shuffles

After a shuffle the count is `spark.sql.shuffle.partitions` (200), which AQE may coalesce. See the shuffle lesson for sizing.

### 3. When you ask for it

| Call | Shuffle? | What you get |
|---|---|---|
| `repartition(n)` | Yes | n partitions, rows dealt out round-robin, evenly sized |
| `repartition(col)` / `repartition(n, col)` | Yes | Hash partitioned by col: all rows of a key together |
| `repartitionByRange(n, col)` | Yes (plus sampling) | Contiguous ranges of col, roughly equal sizes |
| `coalesce(n)` | No | Merges existing partitions; only reduces the count |

[[fig:coalesceRepartition]]

> **Pitfall:** `coalesce` avoids a shuffle by merging partitions *inside the previous stage*. So `df.groupBy(...).agg(...).coalesce(1).write...` makes the final aggregation stage run as a single task, not just the write. If you need one output file from heavy work, use `repartition(1)` so the expensive stage stays parallel and only the final write is single-threaded.

In SQL the same operations are hints:

```sql
SELECT /*+ REPARTITION(400, event_date) */ * FROM events;
SELECT /*+ COALESCE(10) */ * FROM small_result;
SELECT /*+ REBALANCE(event_date) */ * FROM events;   -- AQE evens out sizes
```

### Seeing partition sizes

```python
from pyspark.sql.functions import spark_partition_id
df.groupBy(spark_partition_id().alias("p")).count().orderBy(F.desc("count")).show(5)
print(df.rdd.getNumPartitions())
```

A partition far larger than the rest is skew. Hundreds of empty partitions mean the count is too high for the data.

### Partition pruning

Directory partitioning (`partitionBy("event_date")`) lets queries skip whole directories:

- **Static pruning**: a literal filter on the partition column, `WHERE event_date = '2026-11-13'`.
- **Dynamic pruning**: the values come from a join at runtime, for example joining to a dates dimension filtered to last week.

Filters must be on the partition column itself, not on an expression of another column.

### Caching

```python
features = expensive_pipeline(df).cache()
features.count()                     # materialize once
model_a = train(features); model_b = train(features)
features.unpersist()
```

- DataFrame caching is **lazy**; nothing is stored until an action reads the data. `CACHE TABLE t` in SQL is eager by default.
- The default level for DataFrames is `MEMORY_AND_DISK`: partitions that do not fit in memory go to local disk.
- Cached DataFrames are stored in a compressed **columnar** format, so later queries can read just the needed columns.
- A cache is matched by plan: a later query reuses it only if its plan contains the exact cached plan. It does **not** notice new data in the source; uncache or refresh after the source changes.
- Cache only what is reused, and unpersist it. Large caches compete with execution memory and can be evicted under pressure (check the Storage tab's "fraction cached").

### Checkpointing

Iterative algorithms that feed their output back as input (graph algorithms, iterative refinement) grow the plan and lineage on every iteration, eventually making planning very slow or causing `StackOverflowError`. Checkpointing materializes the data and cuts the plan:

```python
spark.sparkContext.setCheckpointDir("s3://bucket/checkpoints/")
for i in range(50):
    state = step(state)
    if i % 10 == 9:
        state = state.checkpoint()        # eager by default; truncates lineage
```

`localCheckpoint()` stores data on executors instead: faster, but lost if an executor dies.

### Check yourself

::: check
?? How many tasks will Spark use to read 10 GB of Parquet by default, roughly?
About 80, since files are packed into partitions of up to 128 MB.

?? Why can `coalesce(1)` make an aggregation slow?
It is merged into the previous stage, so the aggregation runs in one task. `repartition(1)` keeps upstream parallelism and adds a shuffle only for the final output.

?? What is the difference between `repartition(col)` and `repartitionByRange(col)`?
The first hash-partitions so equal keys are together but unordered; the second creates sorted, contiguous key ranges, which needs a sampling pass.

?? A cached DataFrame did not reflect new rows added to its source table. Why?
Caches are snapshots of the data at materialization time; they are not invalidated by source changes unless you refresh or uncache.

?? When should you checkpoint a DataFrame?
In iterative jobs where lineage and plan size grow each iteration, or to create a reliable boundary before a very expensive downstream computation.
:::

## Partitioning

The essentials of this area, one topic at a time.

### Input partitions from files: `spark.sql.files.maxPartitionBytes` (128 MB), `openCostInBytes`

File scans pack splits up to 128 MB per partition; `openCostInBytes` (4 MB) charges each file a fixed cost so many small files are packed together.

### `repartition(n)` vs `repartition(col)` vs `repartitionByRange` vs `coalesce`

`repartition(n)` round-robins into n partitions; `repartition(col)` hash-partitions by column; `repartitionByRange` range-partitions (with sampling); `coalesce(n)` merges partitions without a shuffle.

### Why `coalesce(1)` makes the whole upstream stage single-threaded

Because coalesce avoids a shuffle, it is pushed into the previous stage, which then runs as one task. Use `repartition(1)` to keep upstream work parallel.

### Partition pruning (static and dynamic)

Static pruning uses literal filters on partition columns; dynamic pruning uses values found at runtime from a join.

### Number of output files = number of write tasks × partition values they touch

If 200 tasks each contain rows for 30 dates, you get up to 6,000 files. Repartition by the partition column first.

### Checking partition sizes: `spark_partition_id()`, `glom`

`df.groupBy(spark_partition_id()).count()` shows row counts per partition, a quick skew check.

### Partitioning hints in SQL: `COALESCE`, `REPARTITION`, `REPARTITION_BY_RANGE`, `REBALANCE`

SQL equivalents of the DataFrame calls, for example `SELECT /*+ REPARTITION(200, date) */ ...`.

## Caching

The essentials of this area, one topic at a time.

### DataFrame cache is lazy and uses MEMORY_AND_DISK by default

`df.cache()` does nothing until an action reads the data; partitions that do not fit in memory go to disk.

### In-memory columnar cache format and its compression

Cached DataFrames are stored in a compressed columnar format, which supports column pruning on read.

### `CACHE TABLE`, `UNCACHE`, `spark.catalog.clearCache()`

SQL and catalog commands for managing cached tables. `CACHE TABLE` is eager by default.

### Cache invalidation when the source changes

A cached DataFrame does not see new data in the source. Refresh or uncache after the underlying table changes.

### When to cache: reused results after expensive work, iterative algorithms

Cache when the same expensive result is read at least twice; otherwise it only costs memory.

## Checkpointing

The essentials of this area, one topic at a time.

### Reliable checkpoint vs local checkpoint vs `DataFrame.checkpoint(eager)`

Reliable checkpoints go to `spark.sparkContext.setCheckpointDir`; local checkpoints stay on executors. Both truncate the plan.

### Breaking long lineage in loops to avoid StackOverflowError and huge plans

Iterative code that reuses its own output grows the plan each iteration; checkpoint every few iterations.

### Checkpoint compression (default on since 4.1)

`spark.checkpoint.compress` is true by default from 4.1.
