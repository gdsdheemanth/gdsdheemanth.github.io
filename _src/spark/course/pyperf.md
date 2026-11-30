This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Where PySpark pays extra

::: plain
A PySpark job that uses only DataFrame built-ins runs at the same speed as Scala: the Python code only builds the plan. PySpark-specific costs appear in four places, and each has a standard fix.
:::

[[fig:pyRuntime]]

### 1. Python code inside the query

Python UDFs, pandas UDFs and `mapInPandas`-style functions move every row between the JVM and Python workers. Ranked from slowest to fastest:

1. classic `@udf` with pickle (row batches, object conversion);
2. Arrow-optimized `@udf` (default from Spark 4.2): same code, Arrow transfer;
3. `@pandas_udf` and Arrow UDFs: vectorized work on whole batches;
4. built-in functions: no Python at all.

Measure before rewriting. The unified profiler shows exactly which UDF costs what:

```python
spark.conf.set("spark.sql.pyspark.udf.profiler", "perf")   # or "memory"
result.collect()
spark.profile.show(type="perf")
```

### 2. Moving data to and from pandas

`toPandas()` and `createDataFrame(pandas_df)` without Arrow convert row by row and are very slow. With `spark.sql.execution.arrow.pyspark.enabled=true` (the default since Spark 4.2; off by default in 3.x through 4.1) they transfer columnar batches; Spark 4.2 also cut the number of Py4J calls these conversions make. But Arrow does not change the fundamental limit: `toPandas()` still loads the entire result into driver memory, so aggregate or sample first.

### 3. The driver loop

Python makes it easy to write driver-side loops that launch many small Spark jobs:

```python
# Slow: one Spark job (or several) per customer
for cid in customer_ids:                     # 5,000 iterations
    spark.table("orders").filter(F.col("customer_id") == cid).agg(F.sum("amount")).collect()

# Fast: one distributed job
spark.table("orders").filter(F.col("customer_id").isin(customer_ids)) \
     .groupBy("customer_id").agg(F.sum("amount"))
```

When jobs are truly independent (for example writing 20 unrelated tables), submit them concurrently from a thread pool so they share the cluster instead of running one after another:

```python
from concurrent.futures import ThreadPoolExecutor
def build(t): spark.table(f"raw.{t}").transform(clean).write.mode("overwrite").saveAsTable(f"silver.{t}")
with ThreadPoolExecutor(max_workers=4) as pool:
    list(pool.map(build, tables))
```

Under Spark Connect every action is also a network round trip, which makes driver loops even more expensive.

### 4. Python memory

Python workers live outside the JVM heap. Without `spark.executor.pyspark.memory`, their memory comes out of the overhead budget, so pandas-heavy jobs are the most common source of "container killed for exceeding memory limits". Set `spark.executor.pyspark.memory` explicitly, keep Arrow batches moderate (`spark.sql.execution.arrow.maxRecordsPerBatch`, 10,000 by default), and avoid grouped pandas functions over huge groups.

### Broadcast variables vs broadcast joins

`sc.broadcast(python_dict)` ships a Python object to every executor for use inside UDFs. If what you are doing is a lookup, a **broadcast join** against a small DataFrame is usually better: it stays in the JVM, the optimizer understands it, and it works under Spark Connect (where `sc.broadcast` does not exist).

```python
codes = spark.createDataFrame(list(lookup.items()), "code STRING, name STRING")
df.join(F.broadcast(codes), "code", "left")
```

### Checklist for a slow PySpark job

- Are there Python UDFs? Can they become built-ins, SQL expressions or higher-order functions?
- If not, are they Arrow-based (pandas, Arrow, or Arrow-optimized UDFs)?
- Is any large result coming back to the driver (`collect`, `toPandas`)?
- Are there driver loops launching many jobs?
- Is Python memory budgeted (`pyspark.memory`, overhead)?
- Is Arrow enabled for pandas conversions?

### Check yourself

::: check
?? Is PySpark slower than Scala Spark?
Not for DataFrame built-ins, which run identically in the JVM; only Python code inside queries and driver-side Python add cost.

?? How do you find which UDF is slow?
Enable the UDF profiler (`spark.sql.pyspark.udf.profiler=perf` or `memory`), run the query, and view `spark.profile.show()`.

?? Why is a driver loop over 5,000 ids slow, and what replaces it?
Each iteration launches separate Spark jobs; replace it with one filtered, grouped query over all ids.

?? When would you use a thread pool on the driver?
To run independent Spark jobs concurrently so they share the cluster rather than running sequentially.

?? Why prefer a broadcast join over a Python broadcast variable for lookups?
It stays in the JVM, the optimizer understands it, there is no Python serialization, and it works with Spark Connect.
:::

## Topics

The essentials of this area, one topic at a time.

### Python-JVM serialization cost and Arrow batching

Moving rows between JVM and Python dominates UDF cost; Arrow batches make it much cheaper.

### `toPandas` and `createDataFrame(pandas_df)` with Arrow enabled; fewer Py4J calls (4.2)

With Arrow enabled these conversions are vectorized; Spark 4.2 further cuts Py4J round trips.

### Python worker memory and `spark.executor.pyspark.memory`

Set it so Python memory is budgeted explicitly instead of silently eating the overhead allowance.

### Broadcasting Python objects vs broadcast joins

`sc.broadcast(dict)` ships a Python object to workers for UDF use; a broadcast join keeps everything in the JVM and is usually better.

### Avoiding driver-side loops that launch many small jobs

A Python loop calling `count()` or writing per item launches one job per iteration; restructure into one distributed job.

### Thread pools on the driver for concurrent independent jobs

Independent jobs can be submitted from several driver threads so they run concurrently and use idle executors.

### Spark Connect overheads: round trips, local relation limits

Every action is a network round trip; batch work into fewer, larger operations.

### Profiling Python UDFs (see Profiling part)

Use the built-in UDF profiler to find slow Python code.
