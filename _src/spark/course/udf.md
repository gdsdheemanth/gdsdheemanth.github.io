This section is for engineers who write DataFrame jobs in PySpark and have started to put Python functions inside them: a `@udf` to clean a string, a pandas function to score a model, a per-customer fit. It assumes [PySpark runtime internals](#pyruntime) (the driver, the executor JVM and the Python worker processes), [Data types, complex types and functions](#types) (the built-in function library that should come before any UDF) and [Data sources, file formats and layout](#io) (predicate pushdown and column pruning in scans). It uses `explain()` output as evidence; the later [Catalyst optimizer and query planning](#catalyst) section teaches how to read every node.

**What you will be able to do afterwards**

- Explain exactly what happens to a row when a Python function runs inside a query: where the data goes, in what format, and what the optimizer loses.
- Pick the cheapest tool for a job from built-in functions, higher-order functions, JVM UDFs, Arrow-optimized UDFs, pandas and Arrow UDFs, grouped and map functions, UDTFs and the pandas API on Spark, and defend the choice with a plan or a profile.
- Write pandas UDFs with type hints in all their shapes (Series to Series, iterator of Series, Series to scalar), and know when each is right.
- Avoid the production failures of Python functions: a hot key that kills a worker, a "deterministic" function that runs twice, a timestamp that shifts by hours, an integer column that turns into floats.
- Read the Spark 4.x changes (Arrow on by default, Arrow UDFs, polymorphic UDTFs, the UDF profiler, experimental transpilation) and say honestly which are settled and which are not.

**The mental model.** A Spark query is compiled by Catalyst into JVM code that processes binary rows in tight loops. A Python function is a foreign process. For every batch of rows, the executor JVM has to serialize data, push it over a local socket to a Python worker, wait, then read results back and rebuild JVM rows. The optimizer sees only a box that takes columns and returns a column, so it cannot reorder, push down or fuse it. Everything in this section is a variation on two questions: how much data crosses the boundary and in what format (row by row with pickle, or columns with Arrow), and how much of the query the optimizer is still allowed to understand.

[[fig:udf_path]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The cost of crossing into Python

Before comparing UDF flavours, you need to be able to see the boundary in a plan and know what it costs. The first topic is about that boundary and the rule of thumb that follows from it: do not cross it unless you must. The second looks at row-at-a-time functions, the oldest and most common kind, and at the two traps that come with every Python function regardless of flavour: non-determinism and type conversion.

### The Python worker boundary and the built-in first rule

::: plain
Imagine a factory with a fast automatic assembly line (the JVM) and a skilled craftsman in the next building (the Python worker). Anything the line can do by itself is quick. Whenever a part needs the craftsman, someone must box up a batch of parts, carry them across, wait, and carry the results back, and while the part is next door the line cannot optimize what happens to it. You still need the craftsman for some jobs, but you ask first whether the line can do it.
:::

**What a Python function really is.** Spark executors are JVM processes. Python functions cannot run in the JVM, so each executor starts Python worker processes (through `PythonWorkerFactory`, which can reuse them between tasks) and talks to them over a local socket. When a plan contains a Python function, the planner rule `ExtractPythonUDFs` lifts it out of the expression tree into its own operator. You can see that operator in `explain()`: `BatchEvalPythonExec` for the classic pickle path, `ArrowEvalPythonExec` for Arrow-based paths, and others (`FlatMapGroupsInPandas`, `MapInPandas`, `AggregateInPandas`, `FlatMapCoGroupsInPandas`) for grouped and map functions. Everything above and below that node still runs in the JVM; the node itself is the border crossing.

```python
@F.udf("string")
def domain(e): return e.split("@")[1].lower() if e else None

df.withColumn("d", domain("email")).explain()
# *(2) Project [id, email, pythonUDF0#6 AS d#5]
# +- ArrowEvalPython [domain(email#3)#4], [pythonUDF0#6], 101
#    +- *(1) Project [id, concat(u, ..., @Example.com) AS email#3]
#
df.withColumn("d", F.lower(F.split("email", "@").getItem(1))).explain()
# *(1) Project [id, email, lower(split(email#3, @, -1)[1]) AS d#7]
# +- *(1) Project [id, concat(u, ..., @Example.com) AS email#3]
```

The built-in version is one `Project` inside the same whole-stage codegen stage `*(1)`. The UDF version splits the work into two stages-within-a-stage, `*(1)` and `*(2)`, because the Python operator is not code-generated; the `101` at the end of `ArrowEvalPython` is an internal eval-type code (101 is the Arrow-optimized row UDF, 200 is a scalar pandas UDF).

**What the optimizer loses.** A UDF is a black box with an input list and an output type, so Catalyst:

- cannot push a filter on its result into a scan (Parquet and Iceberg never see the condition, so every row group is read and every row crosses into Python);
- cannot fold constants through it, simplify it, or use its output for statistics or join strategy;
- cannot prune work: a UDF in a `select` is run for every row that reaches it, even if a later filter would discard the row (Spark will move cheap filters first, but it will not guess what your function does);
- cannot fuse it into whole-stage codegen, so the operators around it get a codegen boundary and a row-to-batch conversion.

On top of that sit the costs of the crossing itself: serializing every input value, copying through the socket, running interpreted Python (single-threaded per task, with the GIL), deserializing output, and extra memory held by the Python process outside the JVM heap.

**The rule: built-in first.** Before any UDF, ask whether Spark already has the operation. In order of preference:

1. **Built-in functions and SQL**: string, date, math, JSON, regex, array, map and struct functions cover most cleanups. `SHOW FUNCTIONS` lists about 590 on 4.3.0.
2. **`expr()` and SQL expressions** for anything easier to write in SQL (`CASE WHEN`, `try_cast`, `from_json`).
3. **Higher-order functions** for arrays and maps: `transform`, `filter`, `exists`, `forall`, `aggregate`, `zip_with`, `map_filter`. These take a lambda written as a Column expression, so the "function per element" is itself compiled in the JVM.
4. **A JVM UDF** when the logic genuinely needs custom code but must be fast (below).
5. **Only then a Python function**, and then the cheapest Python function that fits (next topics).

> **Tip:** Write the logic as built-in functions first even if it looks ugly; `F.when` chains and `regexp_extract` are usually quicker than the readable UDF and, being optimizer-visible, often enable pushdown. Wrap the ugly expression in a small Python helper that returns a Column, so readability costs nothing at runtime.

**JVM UDFs for hot paths.** If the function is hot and cannot be expressed in built-ins, write it in Scala or Java, package it in a jar and register it from Python: `spark.udf.registerJavaFunction(name, "com.acme.MyUdf", returnType)` (and `registerJavaUDAF` for aggregates). From then on it is called from SQL or `F.expr`, runs inside the executor JVM, and avoids the socket and the interpreter entirely. It remains a black box for pushdown, but it joins codegen-friendly execution. The price is a build and deployment step for a jar and a second language in the repository.

[[fig:udf_choose]]

> **Pitfall:** A filter on a UDF result is evaluated after the scan, and may be evaluated more than once. With `df.withColumn("d", f("x")).filter("d > 40")`, the optimizer inlines the alias into the filter, and the plan shows the function twice (once for the filter, once for the output column), each as its own `ArrowEvalPython` node. If the function is expensive, materialize first (write a staging table, or `cache()` after computing it once) or restructure so the UDF is computed in one place.

::: deeper
**The path inside the executor.** The task runs a Python runner (`PythonRunner` for pickle, `ArrowPythonRunner` for Arrow). A writer thread serializes input while the task thread reads results, so transfer overlaps with compute, but a slow function backs up the writer. The worker is a separate process, so its memory is invisible to JVM heap settings: on YARN and Kubernetes budget it with `spark.executor.pyspark.memory` and `spark.executor.memoryOverhead`, or the container is killed with no JVM error at all.

**Worker reuse.** `spark.python.worker.reuse` (true by default) keeps Python workers alive between tasks, so module-level state, such as a model loaded on first use, lives across tasks of an executor. A leaky function can therefore slowly eat executor memory.

**The UDF profiler.** Spark 4.0 added a unified profiler: set `spark.sql.pyspark.udf.profiler` to `perf` (cProfile) or `memory` (needs the `memory-profiler` package), run the query, then call `spark.profile.show(type="perf")` or `type="memory"`. It reports per-UDF function call counts and times, so you can see whether the cost is your logic or Spark's wrapping. In a 1,000-row test the profile listed 1,000 calls of my function and 1,000 profiler enter/exit calls, which also shows that the profiler itself adds overhead: use it on a sample, not in production.

**Experimental transpilation (4.3).** `spark.sql.experimental.optimizer.transpilePyUDFs` (false by default) asks Spark to rewrite simple Python UDFs into Catalyst expressions, for example `len(s)` into `length(s)`. Its documentation says it also needs ANSI mode (`spark.sql.ansi.enabled=true`); without it the transpiler falls back to interpreted Python and logs a warning. On Spark 4.3.0, with both options on, plans for `len`, `upper` and `x + 1` still showed `ArrowEvalPython`. Treat it as an experiment to watch, not something to plan on.

> **Interview:** "A job calling a UDF is slow. Walk me through what you check." Model answer: First I confirm in `explain()` that the function appears as `BatchEvalPython` or `ArrowEvalPython`, and check whether a built-in or higher-order function can replace it, because that also restores pushdown and codegen. If it must stay, I check it is vectorized (pandas or Arrow) or at least Arrow-optimized, that setup such as model loading is per partition rather than per row, that filters on the output are not duplicating the call, and that the executor has `spark.executor.pyspark.memory` and overhead set. I look at the stage in the UI for the CPU-versus-run-time gap, and use the UDF profiler on a sample to see where the Python time goes. Only if all that fails do I consider a JVM UDF.
:::

::: check
?? Why can a filter on a UDF's output not be pushed into the Parquet scan?
The UDF is opaque to Catalyst, so Spark cannot translate the condition into a source filter; every row must be read and sent to Python first.

?? In an `explain()` you see both `ArrowEvalPython` and a `*(1)` / `*(2)` codegen split. What does that tell you?
The Python operator is a codegen boundary and the data crosses to a worker there; the JVM operators around it are compiled separately, so the function is the cost centre.

?? When is a JVM UDF called from PySpark the right answer?
When the logic cannot be written as built-ins or higher-order functions and is hot enough that the worker round trip matters; it removes the Python process but costs a jar to build and ship.
:::

::: resources
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · the official guide to Arrow transfer, pandas UDFs and the grouped and map APIs
- Blog: [Spark Internals stories: The UDF tax](https://vinodkc.github.io/sparklearning/udfs/udf_tax.html) · what a Python UDF costs and why
- Blog: [Spark Internals stories: Arrow, the columnar fast lane](https://vinodkc.github.io/sparklearning/data-sources/arrow_columnar.html) · how Arrow changes the transfer
- Book: [The Internals of PySpark: Arrow optimization](https://books.japila.pl/pyspark-internals/arrow-optimization/) · the planner and runner classes behind it
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · `spark.executor.pyspark.memory`, `spark.python.worker.reuse` and the Python memory settings
:::

### Row-at-a-time UDFs, Arrow-optimized UDFs and the two Python traps

::: plain
A row-at-a-time UDF is like a clerk who reads one form, walks it to another office to be stamped, and walks back, form after form. The Arrow-optimized version gives the clerk the same job but hands over a stack of forms at a time in a neat folder, so the walking shrinks. Either way the clerk still stamps each form individually, and the questions of "will the stamp be the same if we repeat it?" and "did the form change shape on the way?" matter in both.
:::

**Classic `@udf`.** `F.udf(f, returnType)` wraps an ordinary Python function that receives one row's values as Python objects and returns one value. Rows are serialized with pickle in batches, sent to the worker, the function runs once per row in a Python loop, results are pickled back, and Spark converts them to JVM types. This is the slowest standard path: per-value type conversion on both sides plus one Python function call per row. Its virtue is that the code is trivial and null handling is explicit: a null arrives as `None`, so `e.split(...)` on a null throws and you must guard (`if e else None`).

**Arrow-optimized Python UDFs.** The same function body can transfer data as Arrow record batches instead of pickled rows. Arrow is a columnar, language-neutral in-memory format, so the JVM writes columns into a buffer, the worker reads them with little copying, and conversion is done in bulk. The function is still called once per row, so the gain is only the transfer and conversion, but that is often a large part of the cost. The details:

- Added in Spark 3.5 as opt-in with `useArrow=True` on the decorator (`@udf("string", useArrow=True)`) or `spark.sql.execution.pythonUDF.arrow.enabled`.
- On by default from 4.2; on 4.3.0 `spark.sql.execution.pythonUDF.arrow.enabled` is `true` and a plain `@udf` plans as `ArrowEvalPython`. `@udf(..., useArrow=False)` plans as `BatchEvalPython`, the pickle path.
- The setting only applies when the function takes at least one argument.
- `spark.sql.execution.pythonUDF.arrow.concurrency.level` (unset by default) lets Arrow-optimized UDFs run with concurrency, which helps when the function waits on I/O such as an HTTP call.

The row-logic UDFs sit between built-ins and vectorized UDFs on cost; the figure below places them on one scale.

[[fig:udfKinds]]

| API | Input to your function | Transfer | Typical use |
|---|---|---|---|
| `@udf` (classic, `useArrow=False`) | One row's values | Pickle, row batches | Last resort for row logic |
| `@udf` Arrow-optimized (default in 4.2) | One row's values | Arrow batches | Same code, faster transfer |
| `@pandas_udf` Series to Series | pandas Series per batch | Arrow | Vectorized column math |
| `@pandas_udf` Iterator of Series | Iterator of batches per partition | Arrow | Expensive setup once per partition (load a model) |
| `@pandas_udf` Series to scalar | Whole group's Series | Arrow | Custom aggregation with `groupBy().agg()` |
| Arrow UDF / UDTF (4.1) | PyArrow arrays | Arrow | Skip pandas conversion entirely |
| `mapInPandas` / `mapInArrow` | Iterator of DataFrames / RecordBatches per partition | Arrow | Row-count-changing per-partition logic |
| `groupBy().applyInPandas` | Whole group as one pandas DataFrame | Arrow | Per-group models, complex group logic |
| Python UDTF (3.5) | Arguments; yields many rows | Arrow / pickle | Table functions, polymorphic schemas |

**Determinism and side effects.** Spark assumes every function is deterministic: same input, same output, no effects. The optimizer is entitled to evaluate an expression more than once, to move it above or below another operator, to merge two identical calls into one, and to re-run a task after a failure or in a speculative copy. A function that calls `random`, reads the clock or calls an API therefore can return different values for the same row in two places of the same query, or call the API twice. The plan in the previous topic is the live example: the function appeared twice for one `filter` plus `withColumn`.

`F.udf(...).asNondeterministic()` marks the function so that Catalyst will not duplicate, reorder or eliminate it (`domain.deterministic` goes from `True` to `False` in 4.3.0). That fixes the optimizer duplication, but not task retries and speculation, which re-execute the function by design. For external calls, the real defence is idempotence: batch calls per partition (`mapInPandas`), use idempotency keys, add timeouts and retries with back-off inside the function, and make the sink write idempotent (see [Checkpointing, fault tolerance and exactly-once](#ft) for the same reasoning).

**Type conversion gotchas.** Data changes representation twice on the trip. The common surprises:

- **Timestamps** are converted using the session time zone (`spark.sql.session.timeZone`) when they move to pandas, so a timestamp shown in the worker follows the session zone, not the machine's zone. Mixing tz-aware and naive timestamps in pandas code, or comparing against `datetime.now()` on a worker in a different system zone, shifts results by hours.
- **Decimals** arrive as Python `Decimal` objects, which are exact but slow, and any step that turns them into floats loses precision beyond about 15 digits. Keep money in Spark decimals, avoid float conversions in pandas code, and convert explicitly.
- **Integers with nulls**: a pandas `int64` Series cannot hold nulls, so an integer column with a null becomes `float64` with `NaN`. Test on a batch containing nulls. The returned Series type must match the declared return type, or you get conversion errors or silent casts.
- **Nested types** (structs, arrays of structs, maps) are not supported equally on every path. Arrow-to-pandas conversion of structs yields dicts or `Row`-like objects depending on the path, and some combinations raise at runtime. Test with realistic schemas before trusting a UDF in production.
- With Arrow enabled, `spark.sql.execution.arrow.pyspark.fallback.enabled` (true by default) lets `toPandas` and `createDataFrame` fall back to the slow non-Arrow path on an unsupported type rather than failing. That is convenient, but it can silently turn a fast path into a slow one; set it false in tests to catch it.

> **Pitfall:** `spark.sql.execution.arrow.pyspark.enabled` controls Arrow for `toPandas()` and `createDataFrame(pandas_df)`, not for UDFs. It is true by default in 4.3.0 (off from 3.x through 4.1). Set it to `false` only to debug a conversion problem. Batch size is `spark.sql.execution.arrow.maxRecordsPerBatch`, described under pandas UDFs.

::: deeper
**What changed in 3.5.** The SPIP for Arrow-optimized Python UDFs (SPARK-40307) reused the pandas-UDF transfer machinery: the node becomes `ArrowEvalPythonExec` and the worker wraps your function in a per-row loop over Arrow arrays. Semantics should match, but null and type coercions follow Arrow conventions and some loose returns that pickle accepted (an `int` for a declared `double`) are checked more strictly. If a job breaks after the 4.2 default flip with a conversion error, `useArrow=False` on that function is the way back while you fix the type.

> **Interview:** "Your Python UDF calls a fraud-scoring API and sometimes the same customer is charged twice. Why, and how do you fix it?" Model answer: The function is a side effect inside a task, and Spark can run it more than once: the optimizer may duplicate the expression, tasks are retried after failures, and speculative attempts run in parallel. `asNondeterministic()` stops the optimizer duplication but not retries. I would move the call to a per-partition `mapInPandas` so calls are batched and I can add timeouts and back-off, send an idempotency key derived from the row so repeats are harmless, and keep the write downstream idempotent, for example a `MERGE` into a table keyed by the same id.
:::

::: check
?? Why mark a UDF with `asNondeterministic()`?
So the optimizer will not duplicate, reorder or reuse it, which otherwise could produce inconsistent values or repeated side effects. It does not stop task retries re-running it.

?? A plain `@udf` job was fast after upgrading to 4.2 without code changes. What changed?
Arrow-optimized Python UDFs became the default: data now moves as Arrow batches instead of pickled rows, though the function is still called once per row.

?? A pandas-based function returns 3.0 where the Spark column held integer 3 with some nulls. Why?
A pandas integer Series cannot hold nulls, so the column was converted to float64 with NaN; use a nullable dtype or handle nulls before the conversion.
:::

::: resources
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · the type-support and Arrow-optimized UDF sections
- Blog: [Spark Internals stories: The UDF tax](https://vinodkc.github.io/sparklearning/udfs/udf_tax.html) · per-row costs measured step by step
- Book: [The Internals of PySpark: Arrow optimization](https://books.japila.pl/pyspark-internals/arrow-optimization/) · `ArrowEvalPythonExec` and the runners
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · behaviour changes between versions, including Arrow defaults
:::

## Vectorized, grouped and table-valued functions

The first group was about per-row functions. This group is about functions that work on columns, groups and partitions, which is where Python is actually competitive with the JVM: pandas and PyArrow do their work in compiled code over whole arrays, so the interpreter cost is paid per batch, not per row. The three topics move from the smallest unit of work to the largest: a batch of one column, then a whole group or partition, then functions that return many rows.

### pandas UDFs and Arrow UDFs

::: plain
A vectorized UDF is a craftsman who is given a full crate of identical parts and a machine that processes the whole crate in one pass. The trip to the workshop costs the same, but the work per part becomes tiny. The iterator flavour is the same craftsman who stays at the bench for the whole shift, so tools and templates are set up once, not for every crate.
:::

**What a pandas UDF is.** A pandas UDF (also called a vectorized UDF) receives a `pandas.Series` holding one batch of a column and returns a Series of the same length. Spark sends batches over Arrow, so the data arrives as a pandas Series nearly without per-value conversion. They were introduced in Spark 2.3, and Spark 3.0 redesigned the API around Python type hints (the Databricks post linked below explains the motivation): the shape of the function is read from its annotations instead of from an enum. The kinds:

| Type hint | Name | Receives | Returns | Use |
|---|---|---|---|---|
| `(pd.Series) -> pd.Series` | Series to Series | one batch of each argument | Series, same length | Vectorized column math, string cleaning, model inference |
| `(Iterator[pd.Series]) -> Iterator[pd.Series]` | Iterator of Series | an iterator over batches for the partition | iterator of Series | Setup once per task (load a model, open a connection) |
| `(Iterator[Tuple[pd.Series, pd.Series]]) -> Iterator[pd.Series]` | Iterator of multiple Series | iterator of tuples, one Series per argument | iterator of Series | The same, with several input columns |
| `(pd.Series) -> float` (a scalar) | Series to scalar | the whole column of one group or window | one value | Custom aggregate in `groupBy().agg()` or over a `Window` |

Series to Series and iterator variants are used in `select`/`withColumn`; Series to scalar is used as an aggregate. Every batch must come back with the same number of rows as it went in (except in the aggregate form), or Spark raises an error about mismatched result length.

```python
@F.pandas_udf("double")
def fahrenheit(c: pd.Series) -> pd.Series:            # Series -> Series
    return c * 9 / 5 + 32

@F.pandas_udf("double")
def score(batches: Iterator[pd.Series]) -> Iterator[pd.Series]:
    model = load_model()                               # once per task, not per row
    for x in batches:
        yield pd.Series(model.predict(x.to_frame()))

@F.pandas_udf("double")
def mean_udf(v: pd.Series) -> float:                   # Series -> scalar (aggregate)
    return v.mean()
# df.groupBy("k").agg(mean_udf("id")) -> k=0: 4.0, k=1: 5.0 on ids 0..9
```

**Why the iterator form matters.** In the plain form, setup in the body runs once per batch: with 10,000 rows per batch, that is a lot of model loads. The iterator form wraps the whole task: code before the loop runs once, each `yield` returns one batch, and state (a cache, a connection pool) survives across batches.

**Batch sizing.** `spark.sql.execution.arrow.maxRecordsPerBatch` (default 10,000) caps the rows in one Arrow batch. Larger batches amortize overhead, but each batch (input and output copies) sits in worker memory at once, so wide rows can need a smaller value. 4.3.0 also has `spark.sql.execution.arrow.maxBytesPerBatch` (64 MB by default), a byte cap that protects against wide-row surprises.

**Arrow UDFs (4.1).** pandas UDFs force a conversion from Arrow to pandas and back. Arrow UDFs skip it: `@F.arrow_udf("long")` receives `pyarrow.Array` batches and returns a `pyarrow.Array`, so you can use `pyarrow.compute` kernels directly, keep nulls as real nulls (no `NaN` promotion), and avoid pandas altogether. In 4.3.0 `F.arrow_udf(f=None, returnType=None, functionType=None)` exists and a function `plus1(a: pa.Array) -> pa.Array` computing `pc.add(a, 1)` returned `1, 2, 3` over `range(3)`. Choose Arrow UDFs when your logic is expressible in `pyarrow.compute` or hands data to a library that speaks Arrow; choose pandas UDFs when you already have pandas code or need its richer API.

> **Tip:** Declare the return type exactly: a `float64` Series for `"double"` passes straight through, while an `int64` forces a cast and strings for a numeric type fail mid-job on the first bad batch. Test with nulls, empty input and the widest values you expect.

::: deeper
**Where the code lives.** The physical node for scalar pandas UDFs is `ArrowEvalPythonExec` (eval type 200 in my plan above); aggregate pandas UDFs run in `AggregateInPandasExec`; window pandas UDFs in `WindowInPandasExec`. On the Python side, `pyspark/worker.py` reads the Arrow stream, wraps your function with the conversion code, and writes the result batches back. `PandasUDFType` and `ArrowUDFType` enums still exist in 4.3.0 as the old style, but the type-hint style is the documented one and the enum style is on its way out.

**The aggregate and window forms.** A Series-to-scalar pandas UDF is Spark's way to write a custom aggregate without writing a JVM `Aggregator`. It cannot be partially aggregated (there is no combine step), so Spark must shuffle all rows of a group to one place and call the function once on the full Series. Because a built-in `sum` does map-side partial aggregation and the pandas version cannot, a pandas UDF aggregate moves much more data. If the aggregate can be written as a combination of built-ins (`sum`, `count`, `percentile_approx`, `collect_list` plus a higher-order function), do that instead.

> **Interview:** "You need to score every row with a 400 MB model. How do you do it in PySpark?" Model answer: Not a row-at-a-time UDF. I use an iterator-of-Series pandas UDF (or an Arrow UDF if the library takes Arrow) so the model loads once per task, and I keep the batch size so that batch plus model fit in the Python worker's memory, budgeted with `spark.executor.pyspark.memory` and overhead. I ship the model with `--files` or `--archives` instead of fetching it per task, reduce the number of partitions so it loads fewer times, and I verify with the UDF profiler on a sample. If the model is a JVM model I would call it natively, and if it is on a model server I would use `mapInPandas` with batched requests.
:::

::: check
?? When would you use an Iterator-of-Series pandas UDF instead of a plain Series one?
When there is expensive setup, such as loading a model, that should happen once per task rather than once per batch.

?? Why is a Series-to-scalar pandas UDF more expensive than the built-in aggregate with the same result?
It has no partial aggregation: all rows of each group are shuffled and handed to one Python call, while a built-in `sum` combines map-side and shuffles one partial value per group.

?? What does an Arrow UDF avoid compared with a pandas UDF?
The Arrow-to-pandas conversion in both directions; the function works on `pyarrow` arrays, keeps real nulls and can use `pyarrow.compute`.
:::

::: resources
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · pandas UDF and Arrow function guide with the type-hint forms
- Blog: [New pandas UDFs and Python type hints](https://www.databricks.com/blog/2020/05/20/new-pandas-udfs-and-python-type-hints-in-the-upcoming-release-of-apache-spark-3-0.html) · why the API was redesigned around hints
- Blog: [Spark Internals stories: Pandas UDFs](https://vinodkc.github.io/sparklearning/python/pandas_udfs.html) · walk-through of the execution path
- Book: [The Internals of PySpark: pandas UDFs](https://books.japila.pl/pyspark-internals/pandas-udfs/) · documents Spark 3.5 classes and eval types
- Docs: [pandas_udf API reference](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.functions.pandas_udf.html) · every signature and hint form
- Docs: [Apache Arrow columnar format](https://arrow.apache.org/docs/format/Columnar.html) · what a record batch is in memory
:::

### Grouped and map functions

::: plain
A grouped function is a consultant who is handed the full file of one customer and writes a report on it. A map function is a consultant who walks along one whole conveyor belt (a partition) and can drop or add items as they pass. A cogroup is a consultant handed the files from two departments for the same customer. The consultant has one desk, so a file that does not fit on it is a disaster.
:::

**The family.** These functions work on DataFrames rather than Series, and they can change the number of rows. In PySpark 4.3.0, the relevant methods are on `DataFrame` (`mapInPandas`, `mapInArrow`) and on `GroupedData` (`applyInPandas`, `applyInArrow`, `cogroup`, and the stateful `applyInPandasWithState`).

| Method | Unit of input | Output | Good for |
|---|---|---|---|
| `df.mapInPandas(f, schema)` | iterator of pandas DataFrames per partition | iterator of DataFrames, any row count | Filtering, enrichment and external calls in batches; model scoring with many columns |
| `df.mapInArrow(f, schema)` | iterator of `pyarrow.RecordBatch` | iterator of RecordBatches | The same without pandas |
| `df.groupBy(k).applyInPandas(f, schema)` | one pandas DataFrame per key | one DataFrame per key | Per-key models, per-key time-series work, algorithms that need the whole group |
| `df.groupBy(k).applyInArrow(f, schema)` | one `pyarrow.Table` per key | one Table per key | Same, with Arrow |
| `a.groupBy(k).cogroup(b.groupBy(k)).applyInPandas(f, schema)` | two DataFrames, same key | one DataFrame | Joined-by-key custom logic, as-of or fuzzy matching per key |

[[fig:udf_group]]

**How a grouped function runs.** `groupBy(k).applyInPandas(f, schema)` is a shuffle followed by a Python call. Spark hash-partitions by key (an `Exchange` appears in the plan), sorts rows so groups are contiguous, then for each key collects all rows into one Arrow stream, builds a pandas DataFrame, calls your function and converts the returned DataFrame back to rows, which must match the declared `schema` (a DDL string or `StructType`). The physical node is `FlatMapGroupsInPandasExec`; for cogroup it is `FlatMapCoGroupsInPandasExec`; for `mapInPandas` it is `MapInPandasExec`, with no shuffle at all because it works within the existing partitions.

```python
def fit(pdf: pd.DataFrame) -> pd.DataFrame:                  # one key, all its rows
    return pd.DataFrame({"k": [pdf.k.iloc[0]], "mx": [pdf.id.max()]})
df.groupBy("k").applyInPandas(fit, "k long, mx long")        # k=0, mx=8 / k=1, mx=9

def fita(t: pa.Table) -> pa.Table:                           # the Arrow flavour
    return pa.table({"k": [t["k"][0].as_py()], "n": [t.num_rows]})
df.groupBy("k").applyInArrow(fita, "k long, n long")         # n=5 for each key
```

**`mapInPandas` versus a UDF.** A scalar UDF returns one value per input row. `mapInPandas` receives an iterator of DataFrames, so it can drop rows, explode, emit several rows per input and keep state across batches. It is also the natural place to batch calls to an external service (one request per batch, not per row).

**The memory trap.** `applyInPandas` and `applyInArrow` give an entire group to a single Python process as a single object. If one store has 200 million rows, that group has to fit in one worker's memory, and that memory is outside the JVM heap. The usual symptoms are `Python worker exited unexpectedly` (crashed), a container killed by YARN or Kubernetes for exceeding memory limits, or a stage where every task finishes in seconds except one that runs for an hour or dies (skew). Cogroup is worse: both groups for the key must fit at once. Remedies, from cheapest to most work:

1. Aggregate in Spark first so the Python function sees summaries, not raw rows.
2. Split the big keys with a salt column (key plus random bucket), run the function per bucket and combine the partial results in a second step, which only works if the per-group computation is decomposable.
3. Use iterator-based grouped APIs: Spark 4.2 added iterator variants for grouped aggregation, so a function can consume the group as a stream of batches. Check `help()` for your exact version.
4. Give the worker memory: `spark.executor.pyspark.memory` plus `spark.executor.memoryOverhead`, with fewer cores per executor so fewer groups sit in memory at once.

> **Pitfall:** `applyInPandas` with millions of tiny groups is slow the other way: each group becomes a DataFrame and a Python call, so per-group overhead dominates. Group by a coarser key, or use `mapInPandas` if the logic does not need group boundaries.

::: deeper
**Skew and AQE do not help.** AQE's skew-join handling applies to joins; a grouped Python function's input is a plain hash exchange, so one hot key still lands in one task. Skew handling must be done in the data, with salting, as in [Data skew: detection and fixes](#skew), and OOM triage is in [Out-of-memory failures](#oom), where "Python worker exited unexpectedly" is one of the cases.

> **Interview:** "An `applyInPandas` job dies with 'Python worker exited unexpectedly' for one key only. Why and what do you do?" Model answer: That group is too large for one Python worker; the group is materialized as a pandas DataFrame outside the JVM heap, so the container or worker is killed even though the JVM looks healthy. I confirm by counting rows per key and checking the one failing task in the UI. Then I either aggregate in Spark first, salt the hot key and combine partial results, switch to an iterator-based API so the group is consumed in batches, or raise Python memory and reduce cores per executor. The structural fix is to stop needing the whole group in memory.
:::

::: check
?? An `applyInPandas` job dies with "Python worker exited unexpectedly" only for one key. Why, and how do you fix it?
That group is too large to fit in one Python worker's memory. Salt the key to split the group, pre-aggregate in Spark, use iterator APIs, or raise pyspark memory.

?? What can `mapInPandas` do that a scalar pandas UDF cannot?
Change the number of rows: it receives an iterator of DataFrames per partition and may emit any number of rows, so it can filter, explode, batch external calls and keep state across batches, with no shuffle.

?? Why does a cogroup worsen the memory risk compared with `applyInPandas`?
Both sides' rows for the key are materialized in the same worker at once, so the largest key's two groups must fit together.
:::

::: resources
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · grouped map, map and cogrouped map examples
- Blog: [Spark Internals stories: Pandas UDFs](https://vinodkc.github.io/sparklearning/python/pandas_udfs.html) · grouped and map execution
- Book: [The Internals of PySpark: pandas UDFs](https://books.japila.pl/pyspark-internals/pandas-udfs/) · `FlatMapGroupsInPandasExec` and the runners
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · `spark.executor.pyspark.memory` and overhead
:::

### Python table functions (UDTFs)

::: plain
A scalar function is a vending machine: one coin in, one item out. A table function is a kitchen order: one ticket in, any number of dishes out, and with the right setup the kitchen can read a whole stack of tickets and decide what menu to cook. Spark SQL calls the second kind a user-defined table function, and Python can now write them.
:::

**What a UDTF is.** A Python user-defined table function is a class whose `eval` method receives the arguments for one input row and **yields** zero or more output rows. It is used in the `FROM` clause (or as a DataFrame call), so it can fan out (split text into words, explode a structure, call a paginated API) or filter. It arrived in Spark 3.5, and unlike a scalar UDF it can declare its output schema, accept whole tables as arguments, and run setup and teardown.

```python
@udtf(returnType="word string, n int")
class Split:
    def eval(self, text: str):
        for i, w in enumerate(text.split()): yield w, i

spark.udtf.register("split_words", Split)
spark.sql("SELECT * FROM split_words('x y')")     # word=x n=0 / word=y n=1
Split(F.lit("a bb ccc"))                          # also callable directly
```

The class may also define `__init__` (called once per instance), `terminate` (called after the last row of an instance and able to yield final rows, useful for aggregates) and, since 4.0, `analyze`. Rows can be yielded as tuples, `Row`s or dicts, and `eval` may yield nothing.

**Polymorphic UDTFs with `analyze` (4.0).** A fixed `returnType` suits a function whose output shape is known. For one whose output depends on the input, Spark 4.0 added a static `analyze` method that runs on the driver at analysis time, receives descriptors of the arguments and returns an `AnalyzeResult`: the output schema, and optionally how a table argument must be partitioned and ordered. The classic example is a function that returns the input table's columns plus one, so it works on any table.

**Table arguments.** In SQL a whole table can be passed with `TABLE(t)` or `TABLE(SELECT ...)`. The function then sees each row of the input as the argument to `eval`. Since 4.0 the call may carry `PARTITION BY` and `ORDER BY` clauses so that each instance of the class receives one partition, in order. That is also how `terminate` becomes useful: it runs once per partition after the last row, which makes UDTFs a way to write per-group streaming logic. On Spark 4.3.0, a class whose `analyze` returned a schema and `partitionBy=[PartitioningColumn("k")]` produced one output row per partition from `terminate`, with each of the two partitions counting three rows.

**Arrow UDTFs (4.1).** `@F.arrow_udtf(returnType=...)` makes the same kind of function, with arguments as `pyarrow.Array` and rows yielded as `pyarrow` tables, which fits column-wise logic and avoids per-row conversion; in 4.3.0 a class yielding `pa.table({"x": a})` returned the expected rows. The same selection logic as for scalar functions applies: row-wise Python versus Arrow batches. `spark.sql.execution.pythonUDTF.arrow.enabled` (true in 4.3.0) controls Arrow-based execution of ordinary UDTFs.

**When UDTFs win.** Versus an RDD `flatMap`, a UDTF stays in the DataFrame API and SQL. Versus `mapInPandas`, it has a named schema, can be registered for SQL users and can take partitioned table arguments. Versus built-ins (`explode`, `posexplode`, `inline`), it is only needed when row generation has real logic. On Spark 4.3.0, passing the string `"int"` to `StructType().add(...)` inside `analyze` failed with `TABLE_VALUED_FUNCTION_FAILED_TO_ANALYZE_IN_PYTHON` (`CANNOT_PARSE_DATATYPE`); `IntegerType()` worked, so use type objects there.

::: deeper
> **Interview:** "When would you choose a UDTF over `mapInPandas` or `explode`?" Model answer: `explode` and `posexplode` first, whenever the fan-out is just splitting an existing array. A UDTF when each input produces a variable number of rows by real logic (parsing a nested payload, calling a paginated endpoint), especially if I want it callable from SQL with a named schema, and when the function should see a whole table partition by partition through `TABLE(...)` with `PARTITION BY`. `mapInPandas` when I want vectorized pandas batches and have no need for SQL registration.
:::

::: check
?? What does a polymorphic UDTF's `analyze` method do?
It is a static method run on the driver at analysis time that receives descriptors of the arguments and returns an `AnalyzeResult` with the output schema (and optional partitioning and ordering of a table argument), so one function can serve many input shapes. Added in 4.0.

?? How do you call a Python UDTF from SQL?
Register it with `spark.udtf.register("name", Cls)` and use it in `FROM`, for example `SELECT * FROM name(arg)`, or pass a table with `TABLE(t)`.

?? Why is `terminate` useful in a UDTF?
It runs once after the last row of an instance, so a UDTF can accumulate across the rows of a partition and emit a result at the end, like a per-partition aggregate.
:::

::: resources
- Docs: [Python UDTFs](https://spark.apache.org/docs/latest/api/python/tutorial/sql/python_udtf.html) · the official guide: `eval`, `analyze`, table arguments and partitioning
- Blog: [Spark Internals stories: User-defined table functions](https://vinodkc.github.io/sparklearning/udfs/udtfs.html) · how UDTFs execute
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · Arrow-based functions, including the UDTF notes
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · version notes for UDTF and Arrow changes
:::

## The pandas API on Spark

The functions above run pandas code inside Spark. The pandas API on Spark is the reverse: pandas-looking code that Spark runs for you. It is a different tool with a different set of traps.

### `pyspark.pandas` versus plain pandas

::: plain
Plain pandas is a workbench: everything is within reach, in one room. The pandas API on Spark is a remote-controlled warehouse that accepts the same spoken commands. Most commands work as you expect, but a few quietly mean "walk every aisle and bring everything back to the desk", and the shelves have no natural order unless someone labels every item.
:::

**What it is.** `import pyspark.pandas as ps` gives `ps.DataFrame` and `ps.Series` with pandas-style methods (`groupby`, `merge`, `value_counts`, `plot`). It is the former Koalas project, merged into PySpark in 3.2. Every call builds a Spark plan; nothing runs until an action or a display forces it, and the data lives in executors as a normal Spark DataFrame. It is meant to move existing pandas code to a cluster with few changes. You can move between the worlds with `psdf.to_spark()` / `sdf.pandas_api()`, and to real pandas with `to_pandas()`. A caveat on versions: the pandas API tracks specific pandas versions. In my environment, with pandas 3.1.1 and PySpark 4.3.0, `import pyspark.pandas` failed with an `ImportError` on a pandas internal, so pin a pandas version the Spark release supports (see the docs for your release) before relying on it.

**The index is the main cost.** Pandas has a row index, Spark has no row order. Any pandas-on-Spark frame needs an index column, and when you create one from a Spark DataFrame, Spark has to invent it. `compute.default_index_type` has three choices:

| Type | How it is built | Cost |
|---|---|---|
| `sequence` | 0, 1, 2 ... using a global window with no partitioning | Everything goes through one task: slow and can run out of memory on one executor |
| `distributed-sequence` | per-partition sequences, then offsets computed across partitions | Needs an extra pass over the data; consecutive, scalable (the default in 4.3.0) |
| `distributed` | `monotonically_increasing_id`, built in parallel | Cheapest; ids are unique and increasing but not consecutive and not deterministic |

Set `ps.set_option("compute.default_index_type", "distributed")` when you do not need consecutive values. Better still, make the index meaningful (`set_index("user_id")`) so it is stored data, not a generated one. The old advice that the default is `sequence` is out of date: on 4.3.0 `ps.get_option` returns `distributed-sequence` (checked in the package source).

**Operations that are expensive.** The API hides distribution, so some pandas habits become cluster-wide events:

- **`to_pandas()`, `.values`, `.to_numpy()`, `.tolist()`, iterating rows**: collect the whole frame to the driver. They warn you, but they will run.
- **Operations between different frames** (`psdf1["a"] + psdf2["b"]`) need a join on the index and are refused by default; `compute.ops_on_diff_frames=True` allows them, with a shuffle.
- **Sorting, `rank`, `cumsum`/`shift`/`diff` and `iloc` by position** need a global order, which means a sort and often a single-partition window, which can bring a stage down to one task.
- **`groupby().apply(f)` and `.apply` with an arbitrary function**: run the function through Spark's Python function machinery (it infers a return type by running your function on a sample unless you annotate it), so you get the memory and cost properties from the previous topics.
- **Display and `plot`**: they sample or take the top rows (`display.max_rows`, `plotting.max_rows`) to limit the cost.

**When to use it.** Use it to scale an existing pandas notebook quickly, when the team knows pandas, or for exploratory work on data that no longer fits one machine. For new production pipelines, DataFrames are the better choice: the plans are predictable, every operation maps to one Spark function you can find in `explain()`, no index is manufactured, and pushdown and AQE work cleanly. If you only need a single custom step to run in pandas, use `mapInPandas` or `applyInPandas`, which keep the surrounding pipeline in plain Spark.

::: deeper
**Under the hood.** A `ps.DataFrame` wraps a Spark DataFrame plus an "internal frame" that records which columns are index columns, their names and the column labels pandas expects. Methods translate to Spark column expressions where they can (`ps.Series.str.lower` becomes `lower`), and use pandas UDFs where they cannot, so a surprising share of the API is Arrow-based Python executing on workers. The type mapping in the earlier topics therefore applies: a timestamp shifts with the session zone and an integer column with nulls becomes float.

**Lazy but not always.** Many operations look lazy in the plan but trigger Spark jobs eagerly for metadata. `len(psdf)` is a count job, `psdf.head()` is a limited job, and boolean checks such as `if psser.any():` are actions. Putting a pandas-on-Spark call inside a Python loop is a loop of jobs.

**Choosing in an interview.** The senior answer names the trade-off: it is a migration and exploration tool that makes pandas code distributed, it hides shuffles and a manufactured index, and for pipelines you own, you write DataFrame code you can read in an `explain()`.

> **Interview:** "A teammate ports a pandas notebook to `pyspark.pandas` and the job is slower than on a laptop. Where do you look?" Model answer: First the index. A `sequence` index forces one-task global numbering, and even `distributed-sequence` adds an extra pass, so I set a meaningful `set_index` or the `distributed` type if order is not needed. Then I look for driver collections (`to_pandas`, `.values`, loops over rows), global-order operations (`sort_values`, `cumsum`, `shift`) that collapse to one partition, and frame-to-frame arithmetic that joins on the index. After that I check whether the heavy steps should be rewritten as DataFrame operations, because that gives me an `explain()` I can reason about.
:::

::: check
?? Which index type is the default in `pyspark.pandas` on 4.3.0, and when would you change it?
`distributed-sequence`, which gives consecutive values with an extra pass. Change to `distributed` when you do not need consecutive values, or avoid generated indexes by using a real column as the index.

?? Name two pandas-on-Spark operations that collect or serialize everything.
`to_pandas()` (and `.values`/`to_numpy()`) collects to the driver; global-order operations such as `sort_values`, `cumsum` or position-based `iloc` bring data into one ordered stream and may collapse to few tasks.

?? When would you choose DataFrames over the pandas API on Spark?
For new pipelines that need predictable plans, pushdown and AQE, and operations you can trace in `explain()`; the pandas API is best for scaling existing pandas code.
:::

::: resources
- Docs: [Pandas API on Spark](https://spark.apache.org/docs/latest/api/python/tutorial/pandas_on_spark/index.html) · official guide: options, best practices and type conversion
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · pandas API changes between releases
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · the Arrow transfer underneath the API
- Repo: [apache/spark: python/pyspark/pandas](https://github.com/apache/spark/tree/master/python/pyspark/pandas) · the implementation, including `config.py` with the options above
:::

## Wrap-up

### Cheat sheet

| Situation | What to use |
|---|---|
| String, date, JSON, array logic | Built-in and SQL functions; `transform`, `filter`, `aggregate` for arrays |
| Hot custom logic that needs speed | JVM UDF registered with `spark.udf.registerJavaFunction` |
| Simple per-row Python | `@udf`; Arrow-optimized by default in 4.2 (`useArrow=False` for pickle) |
| Vectorized column math | `@pandas_udf` Series to Series, or `@F.arrow_udf` for PyArrow arrays |
| Expensive setup (model, connection) | Iterator of Series pandas UDF, or `mapInPandas` |
| Custom aggregate | Series-to-scalar pandas UDF (no partial aggregation, heavier shuffle) |
| One model per key | `groupBy().applyInPandas` or `applyInArrow`; whole group must fit in a worker |
| Matching groups from two tables | `cogroup().applyInPandas`; both groups must fit |
| Change row count per partition | `mapInPandas` / `mapInArrow`, no shuffle |
| One input, many output rows | `explode` first; Python UDTF if logic is real (`analyze` for polymorphic output, 4.0) |
| Random, clock or API inside a function | `asNondeterministic()`, idempotent writes, per-partition batching |
| Plan shows `BatchEvalPython` / `ArrowEvalPython` | A Python boundary: pickle vs Arrow, codegen boundary, no pushdown |
| Filter on a UDF output | Evaluated after the scan; the function may appear twice in the plan |
| `spark.sql.execution.arrow.maxRecordsPerBatch` | 10,000 rows per Arrow batch (also `maxBytesPerBatch`, 64 MB) |
| Python memory | `spark.executor.pyspark.memory` plus `memoryOverhead` |
| Where the time goes | `spark.sql.pyspark.udf.profiler` = `perf` or `memory`, then `spark.profile.show()` |
| `pyspark.pandas` index | Default `distributed-sequence`; avoid `sequence`; prefer a real column |
| Transpilation (4.3) | Experimental, off, needs ANSI mode; do not rely on it |

### Practice

::: try
**1. Replace and check.** A job applies `@udf` to extract the domain from an email column, then filters `d == "example.com"`. Show how to rewrite it without Python and describe what changes in `explain()`.
:::

?? Answer to 1
Use `F.lower(F.split("email", "@").getItem(1))`. The plan loses the `ArrowEvalPython` node: the expression is a plain `Project` inside the same whole-stage codegen stage, and if the data came from Parquet the filter can participate in optimization and pushdown instead of running after a trip to Python.

::: try
**2. Per-partition setup.** You must score 500 million rows with a model that takes 20 seconds to load. Choose the Python function type, say where the load goes and name two settings you would check.
:::

?? Answer to 2
An iterator-of-Series pandas UDF (or `mapInPandas`) loading the model before the loop, so it loads once per task, not per batch. Check `spark.sql.execution.arrow.maxRecordsPerBatch` (batch plus model must fit in the worker) and `spark.executor.pyspark.memory` with `spark.executor.memoryOverhead`; also reduce the partition count so there are fewer model loads.

::: try
**3. Hot key production incident (interview task).** A nightly `groupBy("store").applyInPandas(fit, schema)` job started failing: 199 tasks finish in two minutes, the 200th dies with `Python worker exited unexpectedly`. Diagnose and give two fixes.
:::

?? A solution to 3
Diagnosis: one store holds most rows, so its entire group becomes one pandas DataFrame in one worker, outside the JVM heap. Confirm with `df.groupBy("store").count().orderBy(F.desc("count"))` and the task's input size in the UI. Fix 1: aggregate or pre-reduce in Spark so the function sees summaries. Fix 2: salt the hot key, fit per bucket and combine the results in a second step; or use the iterator form of grouped functions and give the workers more Python memory.

```python
top = df.groupBy("store").count().orderBy(F.desc("count")).limit(5)
salted = df.withColumn("salt", (F.rand() * 16).cast("int"))       # 16 buckets per store
partial = salted.groupBy("store", "salt").applyInPandas(fit, schema)
```

::: try
**4. Spot the duplicate call.** `df.withColumn("score", api_udf("id")).filter("score > 0.8")` calls an API twice per row. Why, and how do you stop it?
:::

?? Answer to 4
The optimizer inlines the alias into the filter, so the function is evaluated for the filter and again for the output column (two Python nodes in the plan). Compute the value once and break the plan: write it to a staging table or `cache()` and trigger it before filtering, mark the function `asNondeterministic()` so it is not duplicated, and make the API idempotent for retries.

### What comes next

Python functions are one of the ways a stage gets slow; the next section, [Execution model and scheduling](#sched), explains how a job is cut into stages and tasks and how those tasks reach the executors, which is the frame for understanding every Python node you saw in a plan here.
