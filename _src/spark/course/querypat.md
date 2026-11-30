This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The three levers

::: plain
Almost every query optimization does one of three things: **read less**, **shuffle less**, or **compute less**. When reviewing a slow query, go through them in that order, because reading dominates most jobs.
:::



### Read less

- **Project early.** Select only the columns you need as early as possible; with Parquet, unread columns cost nothing.
- **Filter on partition columns directly.** `WHERE event_date BETWEEN '2026-11-01' AND '2026-11-07'` prunes directories; `WHERE year(event_ts) = 2026` does not.
- **Keep filters pushable.** Compare columns to literals of the same type; avoid wrapping the column in UDFs or casts.
- **Do not defeat pruning with caches.** Caching a whole table and then filtering it reads the full cache.

```python
# Before: reads every column of a 300-column table, filter blocked by a UDF
df = spark.table("events")
out = df.filter(is_mobile_udf("user_agent")).select("user_id", "ts")

# After: reads three columns, filter on a built-in expression
out = (spark.table("events").select("user_id", "ts", "user_agent")
       .filter(F.lower("user_agent").rlike("android|iphone")).select("user_id", "ts"))
```

### Shuffle less

- **Filter and aggregate before joining.** Join the daily aggregate, not the raw events.
- **Broadcast small sides**, after projecting them to the needed columns.
- **Use semi and anti joins** instead of join-then-distinct or `isin` with a collected list.
- **Combine aggregations.** Compute several metrics in one `groupBy().agg(...)` instead of several queries joined back together.
- **Avoid unnecessary global sorts.** `orderBy` on a large result is a full range shuffle; often only sorting within files (`sortWithinPartitions`) or a top-N (`orderBy().limit()`, which Spark executes as a cheap TakeOrdered) is needed.
- **Dedupe on keys, not whole rows.** `distinct()` on 80 columns shuffles all 80; `dropDuplicates(["event_id"])` shuffles by one key (but still moves full rows), and deduplicating before widening is even better.

```python
# Before: three passes and two joins
a = df.groupBy("user_id").agg(F.sum("amount").alias("spend"))
b = df.groupBy("user_id").agg(F.count("*").alias("orders"))
out = a.join(b, "user_id")
# After: one pass
out = df.groupBy("user_id").agg(F.sum("amount").alias("spend"), F.count("*").alias("orders"))
```

### Compute less

- **Built-in functions instead of Python UDFs.** Native code, no serialization.
- **Approximate when allowed.** `approx_count_distinct`, `percentile_approx` and sketches use a fraction of the memory of exact versions.
- **Explode late.** Exploding an array multiplies rows; filter, or use higher-order functions, first.
- **Do not recompute.** Each action re-runs the whole lineage. If a DataFrame feeds several outputs, cache it (and unpersist afterwards) or write it once and read it back.
- **Keep plans small.** Build column expressions in a list and apply one `select`; avoid hundreds of chained `withColumn` or `union` calls.

### Patterns that look innocent

```python
if df.count() > 0:            # a full job just to check emptiness
    df.write...
# Prefer: if not df.isEmpty(): ...   (stops after finding one row)

for d in dates:               # one job per date: hundreds of small jobs
    spark.table("events").filter(F.col("event_date") == d).write...
# Prefer: one job writing all dates with partitionBy

rows = df.collect()           # bring everything to the driver to loop in Python
# Prefer: express the loop body as DataFrame operations or mapInPandas
```

### Reuse that Spark does for you

Within a single query Spark reuses identical sub-plans: if the same shuffle (or subquery) appears twice, the plan shows `ReusedExchange` and computes it once. Across separate actions it does not, which is why caching or writing intermediate results matters when one result feeds several outputs.

### Building a story

Interviewers will ask for an optimization you made. Prepare three, each with numbers: what the symptom was, what evidence you used (plan, UI metrics), the specific rewrite, and the before-and-after runtime and cost. "Moved a UDF filter to built-ins so the filter pushed into the scan; input read dropped from 4.2 TB to 310 GB and the job from 95 to 14 minutes" is the shape to aim for.

### Check yourself

::: check
?? A query filters on `year(event_ts) = 2026` on a table partitioned by `event_date`. Why is it slow?
The filter is not on the partition column, so no directories are pruned; filter on `event_date` directly.

?? How do you check emptiness without scanning a whole DataFrame?
Use `df.isEmpty()` (or `df.limit(1).count()`), which stops after finding a row, instead of `count()`.

?? Why is `orderBy(...).limit(10)` much cheaper than `orderBy(...)` followed by writing everything?
Spark executes the first as TakeOrdered: each partition keeps its local top 10 and only those are merged, with no full range shuffle.

?? Two aggregations of the same DataFrame are joined back together. How do you improve it?
Compute both metrics in one `groupBy().agg()` pass, removing a scan and a join.

?? What does `ReusedExchange` in a plan mean?
An identical shuffle appeared twice in the query and Spark computed it once and reused the result.
:::

## Reduce data early

The essentials of this area, one topic at a time.

### Filter and project before joins and aggregations

Less data into a shuffle means less network, memory and spill. Catalyst does much of this, but not across UDFs or cached boundaries.

### Partition and predicate pushdown: check `PushedFilters` and `PartitionFilters` in the plan

Confirm in the physical plan that your filters reached the scan.

### Avoid functions on partition columns that block pruning

`WHERE year(date_col) = 2026` may not prune; `WHERE date_col BETWEEN ...` does.

### Use semi joins instead of joins followed by distinct

A semi join returns each left row once without duplicating it.

## Avoid expensive operations

The essentials of this area, one topic at a time.

### Replace Python UDFs with built-ins, `expr`, or higher-order functions

Keeps work in the JVM with code generation and optimization.

### Avoid `collect`, `count` used as checks, and repeated actions on uncached data

Each action recomputes the whole lineage unless cached.

### Avoid `orderBy` on large data unless required; use `sortWithinPartitions`

A global sort is a full range shuffle; often only per-file ordering is needed.

### Avoid `distinct` on wide rows; dedupe on keys

Distinct shuffles every column; dropping duplicates on the key columns is far cheaper.

### Avoid exploding arrays early

Explode multiplies row counts; filter and aggregate before exploding when possible.

### Prefer `reduceByKey` over `groupByKey` in RDD code

Map-side combine reduces shuffle data.

### Use `approx_count_distinct` and sketches where exact is not required

Orders of magnitude less memory than exact distinct counts.

### Avoid wide `withColumn` loops; build expressions once

Keeps the plan small and planning fast.

## Reuse and caching

The essentials of this area, one topic at a time.

### Cache once, reuse many times; unpersist when done

Free memory as soon as a cached result is no longer needed.

### Exchange reuse and subquery reuse in plans

Spark reuses identical shuffle or subquery results within a query (`ReusedExchange` in the plan).

### Broadcast small dimension tables explicitly

An explicit `broadcast()` guarantees the strategy when statistics are missing.

## Case studies to prepare

The essentials of this area, one topic at a time.

### A job that went from hours to minutes by fixing skew

Describe the symptom in the UI, the hot key you found, the fix and the before and after numbers.

### A join rewritten to broadcast after pre-filtering

Show how filtering the dimension first made it small enough to broadcast.

### A Python UDF replaced by built-ins or pandas UDF

Quantify the CPU and wall-time savings.

### Small-files compaction that fixed downstream read times

Explain the file counts before and after and the read-time impact.

### Right-sizing a cluster to cut cost while keeping SLA

Show how you measured utilization and chose the new shape.
