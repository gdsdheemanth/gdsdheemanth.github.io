This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The format

::: plain
The interviewer shows a few lines of PySpark and asks: how many jobs, how many stages, how many tasks, which join strategy, how many output files? You cannot run it, so you reason from rules. This lesson gives the rules and works through examples. Afterwards, practise by predicting first and checking in a local Spark UI.
:::



### The rules

**Jobs.** One per action (`count`, `collect`, `show`, `write`, `toPandas`), plus hidden ones:

- schema inference for CSV or JSON with `inferSchema` (or without a schema for JSON);
- a sampling job for a global `orderBy` / `repartitionByRange` (range boundaries);
- `pivot` without an explicit list of values (discovers distinct values);
- broadcast collection (shown as a separate job for the broadcast side);
- with AQE, query stages may appear as separate jobs in the UI;
- `show()` / `take()` may launch more than one job as they read more partitions until enough rows are found.

**Stages.** Within a job, one stage per shuffle boundary plus one: count the Exchanges. Narrow operations (filter, select, withColumn, union, coalesce) add none. Broadcast joins do not shuffle the big side.

**Tasks.**

- Scan stage: about total input bytes ÷ 128 MB (`maxPartitionBytes`), but small files are packed together (each charged 4 MB open cost), and unsplittable files are one task each.
- After a shuffle: `spark.sql.shuffle.partitions` (200), reduced by AQE coalescing toward 64 MB partitions.
- After `repartition(n)` / `coalesce(n)`: n.

**Join strategy.** Broadcast if one side is estimated under 10 MB and broadcastable for the join type (or hinted); otherwise sort-merge; nested loop if there is no equality condition. AQE may switch to broadcast at runtime.

**Files written.** Up to tasks × distinct partition values per task.

### Worked example 1

```python
df = spark.read.option("header", True).option("inferSchema", True).csv("s3://in/2026/")  # 40 GB, 400 files of 100 MB
out = df.filter("country = 'IN'").groupBy("city").agg(F.sum("amount"))
out.orderBy(F.desc("sum(amount)")).show(20)
```

- Jobs: one for **schema inference**; for `orderBy().show()`, Spark plans a TakeOrderedAndProject (top 20), so **no range-sampling job** is needed for this pattern, and the query runs as one job (with AQE, possibly shown as more than one). Total: about **2-3 jobs**.
- Stages for the query: scan + partial aggregate, then final aggregate after the Exchange (plus the top-N), so **2 stages**.
- Tasks: **400** scan tasks. Each 100 MB file fits in one 128 MB split, but two files (100 MB + 4 MB open cost each) do not fit together, so each file becomes one task; the simple "40 GB ÷ 128 MB ≈ 320" estimate is too low here. Then up to 200 aggregate tasks, coalesced by AQE to far fewer because a per-city aggregate is tiny.

> **Tip:** `orderBy(...).limit(n)` and `orderBy(...).show(n)` become a top-N (TakeOrdered) plan, which is cheap. A full `orderBy` written to storage needs the range-partitioning sample job and a full shuffle.

### Worked example 2

```python
orders = spark.table("orders")        # 2 TB Parquet
users = spark.table("users")          # 30 MB Parquet
res = orders.join(users, "user_id").groupBy("country").count()
res.write.mode("overwrite").parquet(out)
```

- Join: `users` is 30 MB on disk, above the 10 MB default threshold, so the static plan is a **sort-merge join** (both sides shuffled). With AQE, after the `users` shuffle stage completes and shows a small size, AQE may switch to a broadcast join, but the orders shuffle may already have run.
- Stages: scan orders → shuffle; scan users → shuffle; join + partial aggregate → shuffle; final aggregate + write: about **4 stages**.
- Better: raise the threshold or hint `broadcast(users)`. Then: scan orders + broadcast join + partial aggregate → shuffle → final aggregate + write: **2 stages** (plus a small job to build the broadcast).

### Worked example 3: files

```python
events.repartition(400).write.partitionBy("event_date").parquet(path)   # 30 days of data
```

Round-robin `repartition(400)` puts every date in every task, so up to **400 × 30 = 12,000 files**. `repartition("event_date")` would give about 30 (one per date, possibly with empty tasks).

### Worked example 4: plan shape

```python
df.groupBy("k").agg(F.countDistinct("a"), F.countDistinct("b"), F.countDistinct("c"))
```

Spark adds an **Expand** that triplicates each row (one copy per distinct column), aggregates on (k, group id, value), then combines. Expect roughly 3× the shuffle volume of a single distinct count. Approximate distinct counts avoid it.

### Check yourself

::: check
?? How many jobs does reading a CSV with inferSchema and then calling `count()` launch?
Two: one to infer the schema and one for the count.

?? Why might `orderBy(col).show(10)` not run a range-sampling job?
It is planned as a top-N (TakeOrdered) operation, which needs no global range partitioning.

?? A join of a 2 TB table with a 30 MB table runs as sort-merge. Why, and how do you change it?
30 MB exceeds the 10 MB broadcast threshold; raise the threshold or hint broadcast (AQE may also switch at runtime).

?? How many files does `repartition(200).write.partitionBy("day")` produce for 15 days?
Up to 200 × 15 = 3,000.

?? What does an Expand node in a plan tell you?
Rows are being duplicated per grouping set or per distinct aggregate, multiplying data before aggregation.
:::

## Drills

The essentials of this area, one topic at a time.

### Count the jobs triggered by a read with `inferSchema`, a `filter`, an `orderBy` and a `show`

Typically one job to infer the schema, one for range sampling for orderBy, and one or more for show (which may read incrementally more partitions). The filter adds none.

### Count stages for read, join, groupBy, write; mark every Exchange

Each shuffle adds a stage: both join inputs are shuffled (unless broadcast), then the groupBy shuffles again; AQE may change this.

### Number of tasks per stage from file sizes, `maxPartitionBytes` and shuffle partitions

Scan tasks ≈ total bytes / 128 MB (packed by open cost); post-shuffle tasks = shuffle partitions, reduced by AQE coalescing.

### Predict the join strategy for given table sizes and join types

Below 10 MB estimated (and allowed for the join type), broadcast; otherwise sort-merge; non-equi joins use nested loops.

### Predict whether a filter is pushed down to Parquet, and check `PushedFilters`

Simple comparisons on columns push down; filters on UDF results or casts do not.

### Predict the plan for three `countDistinct` columns (Expand)

Expand replicates each row three times, one per distinct column, then aggregates.

### Predict output file count for `partitionBy(date)` with 200 tasks

Up to 200 × number of dates if every task holds every date.

### Predict memory use of a broadcast of a 1 GB table (driver and executors)

Driver collects and builds it (several GB in memory as a hash relation) and each executor holds a deserialized copy.

### Rewrite a query to remove one shuffle and prove it with `explain`

For example broadcast a small side, or reuse an existing partitioning, and show one fewer Exchange.
