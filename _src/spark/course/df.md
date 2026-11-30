This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### A DataFrame is a plan, not data

::: plain
A DataFrame is a distributed table with a **schema** (column names and types). The important mental model: a DataFrame variable does not hold rows. It holds a **logical plan** describing how to compute rows. Every transformation returns a new DataFrame with a slightly bigger plan; only an action executes it.
:::

```python
from pyspark.sql import functions as F

orders = spark.read.parquet("s3://lake/orders/")            # plan: scan
big = orders.filter(F.col("amount") > 100)                  # plan: scan → filter
by_day = big.groupBy(F.to_date("ts").alias("d")).agg(F.sum("amount").alias("revenue"))
by_day.explain("formatted")                                 # still nothing executed
by_day.write.mode("overwrite").parquet("s3://lake/daily/")  # action: one job runs
```

Because the whole plan is known before execution, Catalyst can push the filter into the Parquet scan, read only the `amount` and `ts` columns, and aggregate partially before the shuffle.

### Reading data with a schema

```python
schema = "order_id BIGINT, user_id BIGINT, amount DECIMAL(12,2), ts TIMESTAMP, country STRING"
orders = (spark.read.format("csv")
          .option("header", "true")
          .option("mode", "PERMISSIVE")
          .schema(schema)
          .load("s3://landing/orders/2026-11-13/"))
```

Passing a schema avoids an extra job that scans files to infer types (CSV and JSON), and it prevents wrong guesses, such as an id column inferred as a double. Parquet and ORC store their schema, so they need no inference.

### Transformations you must know cold

```python
df = (orders
  .select("order_id", "user_id", "amount", "ts")                 # projection
  .withColumns({"day": F.to_date("ts"),                           # several columns at once (3.3+)
                "big": F.col("amount") > 100})
  .withColumnRenamed("amount", "amt")
  .filter(F.col("day") >= "2026-11-01")                          # same as where()
  .withColumn("tier", F.when(F.col("amt") > 500, "gold")
                       .when(F.col("amt") > 100, "silver")
                       .otherwise("bronze"))
  .dropDuplicates(["order_id"])                                  # keeps an arbitrary row per id
)
```

A few semantics that interviewers test:

- **Nulls in comparisons.** `F.col("country") != "US"` is *null* (not true) for rows where country is null, and filters drop null rows. Use `F.col("country").isNull() | (F.col("country") != "US")` or the null-safe `eqNullSafe` (`<=>` in SQL).
- **`union` matches by position.** If two DataFrames have the same columns in different orders, `union` silently mixes them. Use `unionByName`, optionally with `allowMissingColumns=True`.
- **`dropDuplicates(cols)` keeps an arbitrary row** for each key. If you need "latest per key", use a window with an explicit order (see the aggregations lesson).
- **`explode` drops rows** whose array is null or empty; `explode_outer` keeps them with a null element.
- **`orderBy` is a global sort** (a range shuffle); `sortWithinPartitions` sorts each partition locally and is far cheaper when you only need sorted files.

> **Pitfall:** Calling `withColumn` in a loop to add 300 columns creates a plan 300 projections deep. Analysis becomes very slow and can overflow the stack. Build the expressions in a list and use one `select(*exprs)` or `withColumns`.

### Actions and what they cost

| Action | What it does | Risk |
|---|---|---|
| `show(n)`, `take(n)`, `head` | Reads only as many partitions as needed for n rows | Cheap, but launches jobs |
| `count()` | Runs the whole plan to count rows | Re-runs everything unless cached |
| `collect()` | Brings every row to the driver | Driver out of memory |
| `toPandas()` | Same as collect, then builds a pandas DataFrame | Driver out of memory; enable Arrow |
| `toLocalIterator()` | Streams partitions to the driver one at a time | Slow, but bounded memory |
| `write...` | Runs the plan and writes files or a table | The normal way to finish a job |

`spark.driver.maxResultSize` (1g by default) aborts a collect that would bring too much data to the driver.

### Writing

```python
(df.repartition("day")                 # one task per day value, so few files per day
   .write.mode("overwrite")
   .partitionBy("day")
   .parquet("s3://lake/orders_clean/"))
```

Write modes are `append`, `overwrite`, `ignore` and `error` (the default, `errorifexists`). With a partitioned target, `overwrite` deletes all existing partitions unless `spark.sql.sources.partitionOverwriteMode` is `dynamic`, in which case only partitions present in the new data are replaced. `insertInto` matches columns **by position**; `saveAsTable` and the V2 writer `writeTo("catalog.db.t").append()` / `.overwritePartitions()` match by name.

### Datasets, RDDs and DataFrames

In Scala and Java a `Dataset[T]` adds compile-time types on top of the same engine, converting rows to objects with **encoders**. Typed lambdas such as `ds.map(o => ...)` force deserialization and hide logic from the optimizer, so DataFrame (untyped) operations are usually faster. Python has no static types, so PySpark exposes only DataFrames, which are `Dataset[Row]` underneath.

### Reading the plan

```python
by_day.explain("formatted")
```

Things to look for, explained in depth in the Catalyst lesson:

- `FileScan parquet ... PushedFilters: [IsNotNull(amount), GreaterThan(amount,100)]` confirms the filter reached the scan.
- `ReadSchema: struct<amount:decimal(12,2),ts:timestamp>` confirms column pruning.
- `HashAggregate (partial)` → `Exchange hashpartitioning(d, 200)` → `HashAggregate (final)` shows the two-phase aggregation and one shuffle.

### Check yourself

::: check
?? Why does `df.filter(...).select(...)` return instantly even on terabytes of data?
Transformations only extend the logical plan; nothing executes until an action.

?? Your filter `col("status") != "cancelled"` dropped rows with a null status. Why, and how do you keep them?
Comparisons with null yield null, which the filter treats as false. Add `| col("status").isNull()` or use a null-safe comparison.

?? Two DataFrames with the same columns in a different order are combined with `union`. What happens?
Columns are matched by position, so values end up in the wrong columns, possibly with implicit casts. Use `unionByName`.

?? How do you add 200 derived columns efficiently?
Build a list of column expressions and apply them in a single `select` or `withColumns` call, instead of 200 `withColumn` calls.

?? Overwriting a partitioned table with one day of data deleted all other days. Why?
Static partition overwrite mode deletes all matching partitions before writing. Set `spark.sql.sources.partitionOverwriteMode=dynamic` or use `overwritePartitions()` on a V2 table.

?? What is the difference between `orderBy` and `sortWithinPartitions`?
`orderBy` produces a total order across all partitions using a range shuffle (and a sampling job); `sortWithinPartitions` sorts each partition locally with no shuffle.
:::

## Creating and reading

The essentials of this area, one topic at a time.

### `spark.read` with format, options, schema; `spark.createDataFrame` from lists, pandas, Arrow

`spark.read.format('parquet').option(...).load(path)` or shortcuts like `spark.read.parquet`. `createDataFrame` builds small DataFrames from local data; with Arrow enabled, conversion from pandas is fast.

### Explicit schemas with `StructType` / DDL strings vs `inferSchema` cost

Schema inference on CSV or JSON scans the data first (an extra job) and can guess wrong types. Pass a schema such as `'id BIGINT, ts TIMESTAMP, amount DECIMAL(10,2)'` in production.

### `spark.range`, `spark.table`, `spark.sql`

`spark.range(n)` creates a column of ids, handy for tests. `spark.table` reads a catalog table; `spark.sql` runs SQL and returns a DataFrame.

## Transformations

The essentials of this area, one topic at a time.

### `select`, `selectExpr`, `withColumn`, `withColumns`, `withColumnRenamed`, `drop`

Column-level transformations. `selectExpr` accepts SQL expressions as strings; `withColumns` (3.3+) adds several columns at once.

### Why chaining many `withColumn` calls bloats the plan; use `select` or `withColumns`

Every `withColumn` adds a projection to the logical plan. Hundreds of them, for example in a loop, make analysis slow and can cause StackOverflowError. Build all expressions and apply them in one `select`.

### `filter` / `where`, `when` / `otherwise`, `expr`, `lit`, `col`

`filter` and `where` are the same. `when(...).otherwise(...)` is SQL `CASE WHEN`. `lit` wraps a constant, `col` refers to a column, `expr` parses a SQL expression.

### `distinct`, `dropDuplicates`, `orderBy` vs `sortWithinPartitions`

`dropDuplicates(['k'])` deduplicates on chosen columns but keeps an arbitrary row per key. `orderBy` is a global sort with a range shuffle; `sortWithinPartitions` sorts each partition locally without a shuffle.

### `union` vs `unionByName(allowMissingColumns=True)`

`union` matches columns by position, a common silent bug when column orders differ. `unionByName` matches by name and can fill missing columns with nulls.

### `na.fill`, `na.drop`, `na.replace`, null semantics in comparisons

Any comparison with null returns null, which a filter treats as false, so `col != 'x'` silently drops nulls. Use `isNull`, `coalesce` or the null-safe `<=>` / `eqNullSafe`.

### `explode`, `posexplode`, `explode_outer`, `inline`

`explode` creates one row per array element and drops rows whose array is null or empty; `explode_outer` keeps them. `posexplode` adds the position; `inline` explodes an array of structs into columns.

### `sample`, `randomSplit`, `limit`, `offset`, `tail`

`sample(fraction)` is approximate and random per partition; pass a seed for repeatability. `limit` without an `orderBy` returns arbitrary rows.

### `DataFrame.transform` for composable pipelines

`df.transform(clean).transform(enrich)` chains functions that take and return a DataFrame, which keeps pipelines readable and testable.

## Actions and results

The essentials of this area, one topic at a time.

### `show`, `collect`, `take`, `head`, `first`, `count`, `toPandas`, `toLocalIterator`

Actions trigger jobs. `take(n)` and `show` read only as many partitions as needed. `toLocalIterator` streams partitions to the driver one at a time instead of all at once.

### Why `collect` and `toPandas` cause driver OOM

Both bring the entire result into driver memory, limited by `spark.driver.maxResultSize` (1g default) and driver heap. Aggregate, sample or write to storage instead.

### `write` with `mode`, `partitionBy`, `bucketBy`, `saveAsTable`, `insertInto`

Modes are append, overwrite, ignore and error (default). `insertInto` matches columns by position, unlike `saveAsTable`, which is a frequent source of scrambled columns.

### `writeTo` (DataFrameWriterV2): `append`, `overwritePartitions`, `createOrReplace`

The V2 writer for catalog tables (Iceberg, Delta) with clearer semantics, for example `overwritePartitions()` replaces only the partitions present in the data.

## Datasets, RDDs and sessions

The essentials of this area, one topic at a time.

### RDD vs DataFrame vs Dataset: when each is used and why

RDDs are untyped-to-Catalyst collections of objects. DataFrames are rows with a schema that Catalyst optimizes. Datasets (Scala/Java) add compile-time types over the same engine. Use DataFrames by default.

### Typed `Dataset[T]` and encoders exist only in Scala/Java; PySpark has DataFrames

Encoders convert between JVM objects and Spark's binary row format. Python has no static types, so PySpark exposes only DataFrames (which are `Dataset[Row]`).

### Cost of typed lambdas: deserialization and no Catalyst optimization inside them

A `map(x => ...)` on a Dataset must deserialize each row into an object and the optimizer cannot see inside the lambda, so it loses pushdown and codegen benefits.

### `SparkSession.builder.getOrCreate()`, `newSession()`, and what sessions share

`getOrCreate` returns the existing session if one exists, so config set later may be ignored. `newSession()` shares the SparkContext and cache but has its own SQL config, temp views and UDFs.

## Plan inspection

The essentials of this area, one topic at a time.

### `explain()` modes: simple, extended, codegen, cost, formatted

`explain('formatted')` gives a readable physical plan with operator details; `extended` shows every logical stage; `cost` adds statistics; `codegen` prints generated Java code.

### `df.schema`, `printSchema`, `dtypes`, `inputFiles`

Inspect structure without running a job (except when schema inference is needed).

### `df.cache()` + `count()` as a materialization trick and its pitfalls

A count forces the cache to fill, but `count` may not read every column, and the cached plan must match exactly to be reused. Prefer `checkpoint` or writing to storage when you need a hard boundary.
