This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The rule: built-in first

::: plain
Every Python function you run inside a query moves data out of the JVM and into Python worker processes, then back. The optimizer cannot see inside the function, so it cannot push filters through it, prune columns based on it, or fuse it into generated code. Before writing any UDF, check whether built-in functions, `expr()` SQL, or higher-order functions (`transform`, `filter`, `aggregate`) can do the job. They usually can.
:::

```python
# Avoid
@F.udf("string")
def domain(email): return email.split("@")[1].lower() if email else None

# Prefer
df.withColumn("domain", F.lower(F.split("email", "@").getItem(1)))
```

### The kinds of Python functions and what they cost

[[fig:udfKinds]]

| API | Input to your function | Transfer | Typical use |
|---|---|---|---|
| `@udf` (classic) | One row's values | Pickle, row batches | Last resort for row logic |
| `@udf(useArrow=True)` / Arrow-optimized (default in 4.2) | One row's values | Arrow batches | Same code, faster transfer |
| `@pandas_udf` Series → Series | pandas Series per batch | Arrow | Vectorized column math |
| `@pandas_udf` Iterator[Series] → Iterator[Series] | Iterator of batches per partition | Arrow | Expensive setup once per partition (load a model) |
| `@pandas_udf` Series → scalar | Whole group's Series | Arrow | Custom aggregation with `groupBy().agg()` |
| Arrow UDF / UDTF (4.1) | PyArrow arrays | Arrow | Skip pandas conversion entirely |
| `mapInPandas` / `mapInArrow` | Iterator of DataFrames / RecordBatches per partition | Arrow | Row-count-changing per-partition logic |
| `groupBy().applyInPandas` | Whole group as one pandas DataFrame | Arrow | Per-group models, complex group logic |
| Python UDTF (3.5) | Arguments; yields many rows | Arrow / pickle | Table functions, polymorphic schemas |

#### pandas UDF examples

```python
import pandas as pd

@F.pandas_udf("double")
def fahrenheit(c: pd.Series) -> pd.Series:
    return c * 9 / 5 + 32

@F.pandas_udf("double")
def score(batches):                      # Iterator[pd.Series] -> Iterator[pd.Series]
    model = load_model()                 # once per partition, not once per row
    for x in batches:
        yield pd.Series(model.predict(x.to_frame()))

def fit_group(pdf: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame({"store": [pdf.store.iloc[0]], "trend": [pdf.sales.diff().mean()]})

trends = sales.groupBy("store").applyInPandas(fit_group, "store string, trend double")
```

### The memory trap in grouped functions

`applyInPandas` hands **an entire group** to one Python process as one pandas DataFrame. If one store has 200 million rows, that group must fit in a single worker's memory, and it lives outside the JVM heap. The worker is killed, and you see `Python worker exited unexpectedly` or a container killed for exceeding memory. Fixes: split big groups with a salt and combine results afterwards, aggregate in Spark first, use the iterator-based grouped APIs (Spark 4.2 added iterator variants for grouped aggregation), and budget memory with `spark.executor.pyspark.memory`.

`spark.sql.execution.arrow.maxRecordsPerBatch` (10,000 by default) limits how many rows go into each Arrow batch for scalar pandas UDFs, which bounds memory per batch.

### Determinism and side effects

Spark assumes UDFs are deterministic. The optimizer may evaluate an expression more than once, and retries and speculative execution re-run tasks. A UDF that calls `random`, reads the current time, or calls an external API can therefore return different answers for the same row, or call the API twice.

```python
rand_udf = F.udf(lambda: random.random(), "double").asNondeterministic()
```

`asNondeterministic()` stops the optimizer from duplicating or reordering it. For external calls, batch them per partition with `mapInPandas`, add timeouts, and make the downstream write idempotent.

### Type mapping gotchas

- Timestamps are converted using the session time zone when moving to pandas.
- Decimals may become Python `Decimal` objects or lose precision, depending on the path.
- Integers with nulls become floats in pandas unless you use nullable dtypes.
- Some nested types are not supported by every Arrow path.

### New in Spark 4.x

- **Arrow-optimized Python UDFs are on by default** from 4.2, so classic `@udf` code transfers data with Arrow automatically.
- **Arrow UDFs and UDTFs** (4.1) receive PyArrow arrays directly.
- **Unified UDF profiler** (4.0): set `spark.sql.pyspark.udf.profiler` to `perf` or `memory`, run the query, then `spark.profile.show()` to see where Python time or memory went.
- **Experimental transpilation** (4.3): with `spark.sql.experimental.optimizer.transpilePyUDFs=true`, Spark can rewrite simple Python UDFs into native expressions (for example `len(s)` into `length(s)`), recovering native performance.

### Pandas API on Spark

`import pyspark.pandas as ps` gives a pandas-like API that runs distributed. It is useful for scaling existing pandas code, but the pandas index has a cost: the default `sequence` index needs a global ordering step. Set `ps.set_option("compute.default_index_type", "distributed")` when you do not need consecutive index values, and remember that `to_pandas()` collects everything to the driver.

### Check yourself

::: check
?? Why can a filter on a UDF's output not be pushed into the Parquet scan?
The UDF is opaque to Catalyst, so Spark cannot translate the condition into a source filter; every row must be read and sent to Python first.

?? When would you use an Iterator-of-Series pandas UDF instead of a plain Series one?
When there is expensive setup, such as loading a model, that should happen once per partition rather than once per batch.

?? An `applyInPandas` job dies with "Python worker exited unexpectedly" only for one key. Why, and how do you fix it?
That group is too large to fit in one Python worker's memory. Salt the key to split the group, pre-aggregate in Spark, use iterator APIs, or raise pyspark memory.

?? Why mark a UDF with `asNondeterministic()`?
So the optimizer will not duplicate, reorder or reuse it, which otherwise could produce inconsistent values or repeated side effects.

?? Name three ways Spark 4.x made Python functions faster or more observable.
Arrow-optimized UDFs on by default (4.2), Arrow UDFs and UDTFs (4.1), the unified UDF profiler (4.0), and experimental UDF transpilation to native expressions (4.3).
:::

## UDF kinds

The essentials of this area, one topic at a time.

### Row-at-a-time Python `udf` and why it is slow (serialization, Python worker, no optimization)

Each row is serialized, sent to a Python worker, processed and returned. The optimizer cannot see inside, so no pushdown and no code generation.

### Arrow-optimized Python UDFs (3.5+, on by default in 4.2)

Same `@udf` code, but data moves in Arrow batches, cutting serialization cost substantially.

### pandas UDFs with type hints: Series to Series, Iterator of Series, Series to scalar

`@pandas_udf` functions receive pandas Series batches. Iterator variants let you load a model once per partition; Series-to-scalar works as an aggregate.

### Arrow UDFs and Arrow UDTFs (4.1): working on PyArrow data directly

Receive and return PyArrow arrays or tables without pandas conversion.

### Python UDTFs (3.5); polymorphic UDTFs with `analyze` (4.0)

Table functions return many rows per input and can take whole tables as `TABLE(...)` arguments. Register one with `spark.udtf.register(name, cls)`. Since 4.0, a static `analyze` method lets a polymorphic UDTF compute its output schema from the arguments, and table arguments accept `PARTITION BY` and `ORDER BY`.

### `applyInPandas`, `applyInArrow`, `mapInPandas`, `mapInArrow`, `cogroup().applyInPandas`

Grouped functions receive a whole group as a DataFrame; map functions receive an iterator of batches per partition; cogroup processes matching groups from two DataFrames.

### Scala/Java UDFs called from PySpark for hot paths

Register a JVM UDF and call it from Python to avoid Python workers entirely.

### Experimental UDF-to-Catalyst transpilation (4.3, `spark.sql.experimental.optimizer.transpilePyUDFs`)

Spark 4.3 can rewrite simple Python UDFs into native expressions (for example `len` to `length`), recovering native performance.

## Costs and choices

The essentials of this area, one topic at a time.

### UDFs are black boxes: no predicate pushdown, no codegen

A filter on a UDF result cannot be pushed into the scan, and the UDF breaks whole-stage code generation around it.

### Prefer built-in functions and higher-order functions first

The built-in library covers most string, date, JSON and array needs and runs inside the JVM.

### `spark.sql.execution.arrow.pyspark.enabled` and `maxRecordsPerBatch`

Enables Arrow for `toPandas` and `createDataFrame`: on by default since Spark 4.2, off by default in 3.x through 4.1. `spark.sql.execution.arrow.maxRecordsPerBatch` (10,000 default) bounds memory per batch, and `spark.sql.execution.arrow.pyspark.fallback.enabled` falls back to the slow path for unsupported types.

### Memory risk in grouped pandas UDFs: one whole group must fit in a worker

`applyInPandas` loads each group fully into one Python process; a hot key can crash the worker.

### Determinism: mark non-deterministic UDFs with `asNondeterministic()`

Otherwise the optimizer may call the UDF more than once per row or reorder it, giving inconsistent results.

### Arrow type mapping gotchas: timestamps, decimals, nested types

Timestamps convert using the session time zone, decimals may lose precision in pandas, and some nested types are unsupported.

## Pandas API on Spark

The essentials of this area, one topic at a time.

### `pyspark.pandas` vs plain pandas; default index types and their cost

The default `sequence` index needs a global ordering step; `distributed` indexes are cheaper but not consecutive.

### Operations that trigger shuffles or collect to driver

Sorting, some joins and certain conversions are expensive; `to_pandas()` collects everything to the driver.

### When to use it and when to use DataFrames instead

Good for scaling existing pandas code quickly; for new pipelines, DataFrames give you more control and predictable plans.
