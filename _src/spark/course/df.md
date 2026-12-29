This section is for engineers who have written Spark jobs but want the DataFrame API to be second nature, and who can say what each call costs. It assumes [PySpark runtime and environment](#pyruntime) (the driver is a Python process talking to a JVM through Py4J, so a DataFrame in Python is only a handle on the JVM side) and the basics from [Execution model and scheduling](#sched) (jobs, stages, tasks). Interview coding rounds assume you know this API without looking anything up, and good interviewers follow every answer with "and what does that do to the plan?"

**What you will be able to do afterwards**

- Explain why a DataFrame holds a plan and not rows, which calls are transformations and which are actions, and what each action costs.
- Read files with an explicit schema, know when inference is expensive or wrong, and pick the right parse mode.
- Write transformations that keep the plan shallow, handle nulls correctly, deduplicate, sort, union and explode without silent bugs.
- Return results safely (no driver out-of-memory) and write tables with the right mode, partitioning and writer (`DataFrameWriter` or `writeTo`).
- Say precisely how RDDs, DataFrames and typed Datasets differ, what a session shares, and read `explain()` output.

**The mental model.** A DataFrame is a **lazy description**: a tree of logical operators (scan, filter, project, aggregate) plus a schema. Python holds a thin wrapper around the JVM object that holds that tree. Transformations such as `filter` return a new wrapper with a slightly bigger tree and run nothing. Only an **action** (`count`, `collect`, `show`, `write`) hands the whole tree to Catalyst, which rewrites it, picks physical operators and lets the scheduler run jobs. Everything in this section is a consequence of that idea: why chains are cheap to build, why the same DataFrame computes twice if you use it twice, why plan depth matters, and why the API's few eager corners (schema inference, `count` on a cache, `sort` sampling) are where surprises hide.

[[fig:df_plan]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Getting data in

Every job starts by turning something (files, a table, a local list, a range) into a DataFrame. The first topic fixes the mental model of laziness and the entry points. The second goes into the part that bites in production: schemas, file formats, reader options and what happens when the data does not match the schema.

### A DataFrame is a plan, and the ways to create one

::: plain
Think of a DataFrame as a recipe card rather than a dish. Writing "chop, then fry, then plate" on the card costs nothing and cooks nothing. Only when a guest orders (an action) does the kitchen start, and because the kitchen sees the whole card it can reorder steps, for example chopping only the onions the dish actually uses. If two guests order the same dish, the kitchen cooks it twice unless you put one portion aside (cache).
:::

**What a DataFrame is.** A DataFrame is a distributed table with named, typed columns, backed by a **logical plan**. In Scala it is `Dataset[Row]`; in PySpark `pyspark.sql.DataFrame` forwards every call to that JVM object (in Spark Connect mode, covered in [PySpark runtime](#pyruntime), it holds an unresolved plan on the client instead). Each transformation produces a new immutable DataFrame whose plan has one more node. The schema is computed eagerly (the *analyzer* resolves column names and types as soon as you build the node, which is why a misspelled column fails on the line that uses it, not at the action), but no data moves.

**Why it is designed this way.** Seeing the whole query before executing it lets Catalyst push filters into the file scan, read only the needed columns, merge projections, choose a join strategy from statistics and, with [AQE](#aqe), re-plan at runtime. An eager API such as pandas cannot do any of that, because each call must produce data before the next call is seen.

**Transformations versus actions.** A transformation returns a DataFrame (`select`, `filter`, `join`, `groupBy().agg()`, `withColumn`). An action returns a value to Python or writes data (`count`, `collect`, `show`, `take`, `first`, `write.*`, `toPandas`). Two more rules matter in interviews:

- **Every action re-runs the plan from the sources** unless something was cached or checkpointed. `df.count()` followed by `df.write...` reads the input twice.
- **A few "transformations" run jobs.** Schema inference on CSV or JSON runs a job when the DataFrame is created, and `orderBy` samples the data to compute range boundaries (an extra small job when the sort runs), although neither is an action in the API.

**Creating DataFrames.** The entry points, from most to least common in production:

| Entry point | What happens | Use it for |
|---|---|---|
| `spark.read.format(f).options(...).schema(s).load(path)`, or shortcuts `.parquet()`, `.csv()`, `.json()`, `.orc()` | A file source `Scan` node; lists files lazily | Real data |
| `spark.table("db.t")` / `spark.read.table` | Looks the table up in the catalog; the format comes from table metadata | Tables in a metastore or an Iceberg/Delta catalog |
| `spark.sql("SELECT ...")` | Parses SQL into the same kind of plan; returns a DataFrame | SQL-first logic; the engine treats it exactly like the API |
| `spark.createDataFrame(data, schema)` | Local rows (a list of tuples, `Row`s, a pandas DataFrame) are serialized to the JVM and become a `LocalRelation` | Tests and small lookup tables |
| `spark.range(start, end, step, numPartitions)` | A `Range` node that generates ids on the executors; no input | Tests, benchmarks, id generation |

`createDataFrame` from a pandas DataFrame goes through Arrow when `spark.sql.execution.arrow.pyspark.enabled` is on (it is `true` by default since Spark 4.2 and `false` before that, so set it explicitly on 3.x and 4.0 and 4.1). The data still starts on the driver, so it is only for small inputs: a large pandas frame means the driver holds all of it.

```python
q = (spark.read.parquet("/data/orders")            # plan: Scan
       .filter(F.col("amount") > 100)               # plan: Scan -> Filter
       .groupBy((F.col("id") % 7).alias("k")).agg(F.sum("amount").alias("s")))
q.explain("formatted")                              # still no job
# (7) AdaptiveSparkPlan ... isFinalPlan=false
# (1) Scan parquet:  PushedFilters: [IsNotNull(amount), GreaterThan(amount,100)]
#                    ReadSchema: struct<id:bigint,amount:bigint>
# (5) Exchange  hashpartitioning(_groupingexpression, 200)
```

The plan shows the filter inside the scan (`PushedFilters`), only the two needed columns (`ReadSchema`), a partial `HashAggregate`, one `Exchange` (the shuffle) and a final `HashAggregate`. `isFinalPlan=false` is AQE saying it may still change the plan once shuffle statistics exist.

> **Pitfall:** Re-using a DataFrame variable does not reuse its result. A pipeline that builds `big` once and then calls `big.count()` and `big.write...` computes `big` twice, including the scan. Cache it, or write it once and read it back, when the plan is expensive and used more than once.

> **Tip:** `df.rdd`, `df.toPandas()` and Python UDFs all leave the optimized, columnar world. Stay in `pyspark.sql.functions` as long as you can.

::: deeper
**Where laziness lives in the source.** In classic mode, `Dataset` wraps a `QueryExecution` built from the logical plan. It exposes phases as lazy vals: `logical` (what you built), `analyzed` (after `Analyzer` resolves attributes), `optimizedPlan` (after `Optimizer` batches), `sparkPlan` and `executedPlan` (physical, after `QueryPlanner` strategies and `PrepareForExecution` rules such as `EnsureRequirements`, which inserts exchanges). `explain("extended")` prints all four. The details are in [Catalyst](#catalyst); for this section remember that the cost of building a plan is paid on the driver, in a single thread, and grows with plan size.

**Transformations that trigger jobs.** `orderBy` plans a `RangePartitioning`, whose boundaries come from `RangePartitioner.sketch`, a sampling job that runs when the physical plan executes (visible as an extra small job before the sort). `spark.read.csv(..., inferSchema=True)` runs a job at DataFrame creation time to scan and infer. `df.cache()` itself is lazy, but `count()` after it is the usual way to fill it.

**Spark Connect.** In Spark 4.x the Python client can run against a remote server (`SparkSession.builder.remote("sc://host:15002")`). The DataFrame is then a client-side plan serialized as protobuf; analysis happens lazily on the server. Practical effect: schema access (`df.columns`, `df.schema`) becomes a network round trip, and RDD APIs and `sparkContext` are not available. Everything else in this section behaves the same.

> **Interview:** "What does `spark.read.parquet(path).filter(...).select(...)` do when you run that line?" A model answer: nothing runs on the cluster except possibly listing files to find the schema. It builds a logical plan of Scan, Filter, Project and returns a new DataFrame. The analyzer has already resolved the columns, so a typo fails immediately, but no data is read. When an action is called Catalyst optimizes the tree (the filter and column list are pushed into the Parquet scan), plans physical operators and the scheduler runs one job. If I call two actions on the same DataFrame it runs the whole plan twice unless I cache it.
:::

::: check
?? `df2 = df.filter(...)` finishes instantly on a 5 TB table. Has Spark read any data?
No. It built a plan node; the file listing and column reading happen when an action runs. (Parquet footers may be read to get the schema, which is small.)

?? Name two operations that look like transformations but launch a job.
`inferSchema` on CSV or JSON (scans the data), and `orderBy` (samples the data to compute range-partition boundaries).

?? Why does `count()` then `write()` on the same DataFrame read the input twice?
Each action re-executes the lineage; Spark does not keep the result unless `cache`/`persist`/`checkpoint` is used.
:::

::: resources
- Docs: [PySpark DataFrame quickstart](https://spark.apache.org/docs/latest/api/python/getting_started/quickstart_df.html) · the official walkthrough of creating, selecting and viewing DataFrames
- Docs: [Spark SQL guide: Datasets and DataFrames](https://spark.apache.org/docs/latest/sql-programming-guide.html) · the reference for the DataFrame model, SQL and the data source APIs
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the DataFrame API and Catalyst, as designed
- Docs: [pyspark.sql.DataFrame API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/dataframe.html) · every method with its signature
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · Jacek Laskowski on QueryExecution and the phases of a query
:::

### Schemas, formats and reader options

::: plain
A schema is the form you give a data-entry clerk: it says which fields exist and what kind of value each takes. If you hand over the form, the clerk just types. If you say "work it out from the first few documents", the clerk reads a pile of paper first (slow) and may decide a phone number is a number and drop its leading zero (wrong). Binary formats such as Parquet carry the form with the data, so there is nothing to guess.
:::

**Where the schema comes from.** Parquet and ORC files store a schema in their footers, so Spark reads it (merging footers only if `mergeSchema` is on). Table formats (Iceberg, Delta) keep the schema in table metadata, see [lakehouse formats](index.html#lakehouse). CSV and JSON have no schema, so there are two choices: give one, or let Spark infer it. Inference (`inferSchema=true` for CSV; the default for JSON) reads the data in an extra job before your real job and decides each column's type from the values it sees. Costs and risks:

- **An extra scan** of all the files (JSON has a `samplingRatio` option to scan a fraction), which on object storage can double the read time.
- **Wrong guesses.** A column of ids like `007` becomes an integer; a column that is empty in the sample becomes string; an integer column that has one `1.5` far down becomes double; timestamps in a nonstandard format stay strings.
- **Instability.** A new file with different values changes the inferred type, and downstream code breaks without any code change.

Always pass a schema in production, either as a **DDL string** (`"id BIGINT, ts TIMESTAMP, amount DECIMAL(12,2)"`) or as a `StructType`. DDL strings are shorter; `StructType([StructField("id", LongType(), nullable=False), ...])` is needed for nested types built programmatically and for nullability control (on file sources Spark generally forces columns to nullable anyway, because it cannot guarantee the files).

```python
a = spark.read.option("header", True).csv(p)                          # all strings
b = spark.read.option("header", True).option("inferSchema", True).csv(p)   # id int, v double
c = spark.read.schema("id BIGINT, s STRING, v DECIMAL(5,2)").option("header", True).csv(p)
# a.dtypes -> [('id','string'), ('s','string'), ('v','string')]
# b.dtypes -> [('id','int'),    ('s','string'), ('v','double')]
# c.dtypes -> [('id','bigint'), ('s','string'), ('v','decimal(5,2)')]
```

Without options CSV gives you strings, with inference you get `int` and `double`, and with a schema you get exactly the types you meant (here `bigint` and an exact `decimal`, which inference can never produce).

**Reader options worth knowing.** The generic form is `spark.read.format(...).option(k, v).schema(s).load(path)`, and the shortcuts only call it. See [Generic load/save functions](https://spark.apache.org/docs/latest/sql-data-sources-load-save-functions.html) for the general mechanism.

| Option | Applies to | Meaning |
|---|---|---|
| `header`, `sep`, `quote`, `escape`, `multiLine` | CSV | Layout; `multiLine=true` makes files unsplittable, so one task per file |
| `mode` | CSV, JSON | `PERMISSIVE` (default: bad fields become null), `DROPMALFORMED` (drop the row), `FAILFAST` (fail the job) |
| `columnNameOfCorruptRecord` | CSV, JSON | In permissive mode, keeps the raw bad line in a string column (default name `_corrupt_record`); add it to your schema to use it |
| `mergeSchema` | Parquet, ORC | Union the schemas of all files instead of using one footer; costs a footer read of every file |
| `recursiveFileLookup`, `pathGlobFilter` | all file sources | Read nested directories or filter file names; disables partition discovery for recursive lookup |
| `timestampFormat`, `dateFormat` | CSV, JSON | Parse patterns (Java `DateTimeFormatter` style) |

A senior habit: read dirty landing data with `PERMISSIVE` plus a corrupt-record column, split good and bad rows, write the bad rows to a quarantine path and alert on their count. `FAILFAST` is right for contracts you control; `DROPMALFORMED` silently loses data and is rarely the right choice.

> **Pitfall:** Spark 4.x runs with ANSI mode on by default (`spark.sql.ansi.enabled` is `true` by default, checked on PySpark 4.3.0). Reading a column as string and casting it later with `CAST(x AS BIGINT)` now fails the job on a bad value such as `"x"` instead of returning null. Use `try_cast` when you want null for bad values, or give the reader a schema.

**Partitioned directories.** Paths like `/data/orders/day=2026-11-01/` are discovered automatically: `day` becomes a column and filters on it prune whole directories (partition pruning), so filter on the partition column, not on a derived expression of it.

::: deeper
**Case-insensitive resolution and duplicates.** `spark.sql.caseSensitive` is `false`, so columns `ID` and `id` clash when read from Parquet written by a case-sensitive writer. Spark raises a "duplicate column" error on ambiguous access; read with an explicit schema or rename upstream.

**Schema evolution on read.** With `mergeSchema` Spark merges Parquet footers by column name, widening only where Parquet allows; an `int` in one file and `string` in another fails the merge. Reading an evolved table with a *fixed* schema is cheaper and safer: missing columns come back null, extra columns are ignored. Lakehouse formats track field ids and avoid this class of problem.

**Splittability and file sizing.** Spark splits input files into partitions of up to `spark.sql.files.maxPartitionBytes` (128 MiB by default; `SET` shows `134217728b`) and packs small files together up to `spark.sql.files.openCostInBytes`. Gzip-compressed CSV and `multiLine` JSON are not splittable, so a single 20 GB gzip file is one task. Prefer Parquet or Snappy/zstd-compressed splittable formats.

**CSV column pruning.** `spark.sql.csv.parser.columnPruning.enabled` (default `true`) parses only the columns a query uses. It means a malformed value in an unused column does not trigger the corrupt-record handling, which can surprise people comparing `count()` with a full select.

**Arrow and `createDataFrame`.** With Arrow on, pandas data is sent in record batches (`spark.sql.execution.arrow.maxRecordsPerBatch`, 10,000 rows by default), and types are mapped by Arrow rather than guessed from Python objects row by row. Without Arrow, Spark infers types by sampling Python objects (`samplingRatio` argument) and pickles rows one by one, which is slow and sometimes wrong for mixed columns.

> **Interview:** "A nightly CSV load started failing after upstream added a value." A model answer: inference is the likely culprit. Pass an explicit DDL schema so types are stable, read in `PERMISSIVE` mode with `columnNameOfCorruptRecord`, route corrupt rows to a quarantine table and fail the job only when their share exceeds a threshold. Also convert to Parquet or an Iceberg table at ingestion so the typed schema is stored once and downstream jobs do not re-parse text.
:::

::: check
?? What does `inferSchema` cost on a large CSV, and what can go wrong with the result?
An extra full scan of the data (JSON can sample), and types can be wrong or unstable: leading zeros lost, empty columns typed as string, a stray decimal turning an integer column into double.

?? Which parse mode loses data silently?
`DROPMALFORMED`. `PERMISSIVE` keeps the row (bad fields null, raw text in the corrupt-record column) and `FAILFAST` aborts.

?? Why does a single gzip-compressed CSV give you one task?
Gzip cannot be split at arbitrary byte offsets, so a file is one partition regardless of its size. Convert to a splittable format or write many smaller files.
:::

::: resources
- Docs: [Generic load/save functions](https://spark.apache.org/docs/latest/sql-data-sources-load-save-functions.html) · format, options, save modes and reading files directly with SQL
- Docs: [CSV files](https://spark.apache.org/docs/latest/sql-data-sources-csv.html) · every CSV option, including parse modes
- Docs: [Parquet files](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html) · schema merging and partition discovery
- Docs: [Generic file source options](https://spark.apache.org/docs/latest/sql-data-sources-generic-options.html) · pathGlobFilter, recursiveFileLookup, ignoreCorruptFiles
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · the file source V1 and V2 readers
:::

## Shaping the data

Transformations are where most of the code lives, and where most silent bugs live. The first topic covers column-level work: projections, conditional logic, nulls, and the plan-depth trap behind long `withColumn` chains. The second covers row-level work: deduplication, sorting, unions, exploding arrays, sampling, and composing it all into readable pipelines.

### Columns, expressions and nulls

::: plain
Selecting and deriving columns is like editing a spreadsheet: keep these columns, add a formula column, rename another. Nulls are the blank cells. In a spreadsheet, "blank is not equal to X" feels true, but in SQL it is "unknown": a row whose answer is unknown is not shown by a filter that asks for rows where the answer is true. Most null bugs come from forgetting that "unknown" is a third value.
:::

**The column toolkit.** `col("a")` (or `df.a`, `df["a"]`) refers to a column; `lit(5)` wraps a constant; `expr("a + b * 2")` parses a SQL expression into a column; `when(cond, v).when(cond2, v2).otherwise(v3)` is SQL `CASE WHEN`. The projection family:

| Call | What it does | Notes |
|---|---|---|
| `select("a", F.col("b").alias("c"))` | Keep or compute exactly these columns | The workhorse; one `Project` node |
| `selectExpr("a", "b * 2 AS c")` | `select` with SQL strings | Convenient, not type-checked until analysis |
| `withColumn("c", expr)` | Add or replace one column | Adds a `Project` per call |
| `withColumns({"c": e1, "d": e2})` | Add or replace several at once (3.3+) | One `Project` for all |
| `withColumnRenamed("a", "x")` / `withColumnsRenamed({...})` | Rename without touching data | The map form is in 3.4+ |
| `drop("a", "b")` | Remove columns; silently ignores names that do not exist | Check names yourself in strict code |

`filter` and `where` are aliases and accept a column or a SQL string. Boolean operators in Python are `&`, `|` and `~` (not `and`, `or`, `not`), and each comparison needs parentheses because of Python operator precedence: `(F.col("a") > 1) & (F.col("b") < 5)`.

**Why a long `withColumn` chain hurts.** Every `withColumn` call wraps the previous plan in a new `Project` that re-lists all columns. Two hundred calls give a tree 200 projections deep; each call also runs the analyzer over the entire tree built so far, so the driver spends quadratic time (a local test on PySpark 4.3.0 with 200 columns took about 1.5 s with a `withColumn` loop and about 0.3 s with one `select` or `withColumns`, on a 10-row frame, with no data processed at all). With a few thousand columns or deeply nested expressions the analyzer or optimizer can hit a `StackOverflowError`, and the plan text in the UI becomes unreadable. The optimizer's `CollapseProject` rule merges adjacent projections later, but analysis cost has already been paid. The fix is mechanical:

```python
exprs = {f"c{i}": F.col("id") + i for i in range(200)}
wide = base.withColumns(exprs)                      # one Project (Spark 3.3+)
wide = base.select("*", *[e.alias(n) for n, e in exprs.items()])   # equivalent
```

**Null semantics.** SQL uses three-valued logic: a comparison involving null yields null, not true or false. `filter` keeps only rows where the predicate is true, so null rows disappear. Test results from a three-row table `(1,'US'), (2,'DE'), (3,null)`:

```python
t.filter(F.col("country") != "US").count()                 # 1  (DE only; the null row is dropped)
t.filter(~F.col("country").eqNullSafe("US")).count()       # 2  (DE and the null row)
t.select(F.col("country").eqNullSafe(None)).show()         # false, false, true
```

`eqNullSafe` (SQL `<=>`) treats two nulls as equal and null versus a value as false, so it never returns null. `col == None` is *null*, never true; use `isNull()` and `isNotNull()`. Other null-aware tools: `coalesce(a, b, lit(0))` returns the first non-null; `na.fill(0, subset=["amount"])` or a dict `{"amount": 0, "country": "n/a"}` fills by column (a fill value only applies to columns of a matching type); `na.drop(how="any" or "all", thresh=n, subset=[...])` drops rows; `na.replace("n/a", None)` replaces values and can create nulls. Aggregates (`sum`, `avg`, `count(col)`) ignore nulls; `count("*")` counts rows. Joins never match null keys with `==`; use `eqNullSafe` in a join condition when nulls should match, and `NOT IN` against a subquery containing null returns no rows at all, a classic gotcha.

> **Pitfall:** `F.when(cond, "x")` without `.otherwise(...)` returns null for non-matching rows. That is usually intended, but when the column is later compared with `!=`, those nulls drop out of the result.

::: deeper
**What `withColumn` does with names.** `withColumn("a", ...)` on an existing name *replaces* the column in place (same position); a new name is appended. Resolution is case-insensitive by default (`spark.sql.caseSensitive=false`), so `withColumn("ID", ...)` replaces `id`. `withColumnRenamed` on a name that does not exist is a silent no-op, a frequent source of "my rename did nothing" bugs.

**Plan depth and the analyzer.** Since Spark 3.x the analyzer is rule-based and iterates batches until a fixed point (`spark.sql.analyzer.maxIterations`, default 100). Very deep trees mostly hurt through repeated traversals and, in the optimizer, through `spark.sql.optimizer.maxIterations`. A common production symptom is a driver stuck in a single thread at 100% CPU before any job appears in the UI. Another is lineage in iterative algorithms (loops that reassign `df = df.withColumn(...)` or repeated joins), which grows the plan every iteration; truncating the plan with `df.checkpoint()` or by writing and re-reading is the standard cure.

**Null-aware predicates and pushdown.** Spark adds `IsNotNull(amount)` to scans next to your filter (visible in `PushedFilters` above) because a comparison like `amount > 100` implies non-null. The same inference lets the optimizer turn a left outer join into an inner join when a later filter rejects nulls from the nullable side (`EliminateOuterJoin`).

**ANSI mode (default in Spark 4.0).** Arithmetic overflow, invalid casts and division by zero now raise errors instead of returning null or wrapping. `try_cast`, `try_divide` and `try_add` return null on error. When migrating 3.x jobs, expect new `CAST_INVALID_INPUT` or `DIVIDE_BY_ZERO` failures that previously produced silent nulls; fix the data or use the `try_` functions deliberately rather than turning ANSI mode off.

> **Interview:** "Why did `filter(col('status') != 'cancelled')` drop rows with a null status, and how do you fix it?" A model answer: the comparison evaluates to null for null status, and filters keep only true. Either make intent explicit with `col('status').isNull() | (col('status') != 'cancelled')`, or use the null-safe form `~col('status').eqNullSafe('cancelled')`. I would also check whether null status should be treated as its own category earlier in the pipeline, for example with `coalesce(status, 'unknown')`, so downstream logic has no nulls to reason about.
:::

::: check
?? You add 300 derived columns with a `for` loop of `withColumn`. What happens and what is the fix?
The plan gets 300 stacked projections, analysis becomes slow (quadratic) and can overflow the stack. Build a dict or list of expressions and apply them with one `withColumns` or `select`.

?? What does `F.col("x") == None` return for every row?
Null, because a comparison with null is null. It matches nothing. Use `isNull()`, or `eqNullSafe(None)`.

?? What is the difference between `na.fill` and `coalesce`?
`na.fill` fills nulls per column by value (and only for columns of matching type); `coalesce` is an expression returning the first non-null of several columns or literals, so it can fall back to another column.
:::

::: resources
- Docs: [pyspark.sql.DataFrame API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/dataframe.html) · `select`, `withColumns`, `na`, `filter` and the rest, with signatures
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · the complete rules for nulls in comparisons, aggregates, joins and IN
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · what changes when `spark.sql.ansi.enabled` is on
- Docs: [pyspark.sql.functions](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/functions.html) · when, coalesce, expr, lit, try_cast
- Repo: [catalyst optimizer package, CollapseProject](https://github.com/apache/spark/tree/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer) · where adjacent projections are merged and outer joins are eliminated
:::

### Rows: dedupe, sort, union, explode, sample

::: plain
Row-level operations are like tidying a stack of forms. De-duplicating means throwing away copies, but you have to say which copy to keep, or the clerk keeps whichever is on top. Sorting everything into one global order means everyone has to agree on the order first (expensive); sorting each box separately is cheap. Stacking two piles of forms assumes the columns are in the same order unless you tell the clerk to match by field name.
:::

**Deduplication.** `distinct()` removes rows identical in every column. `dropDuplicates()` with no arguments is the same; `dropDuplicates(["k"])` keeps **one arbitrary row** per key (it plans a `First` aggregate, so which row survives depends on partition order and can change between runs). When you need "the latest row per key", use a window with an explicit order (`row_number() over (partition by k order by ts desc) = 1`, in the aggregation sections) or `max_by`. Both versions shuffle by the key. In streaming, `dropDuplicatesWithinWatermark` bounds the state it keeps.

**Sorting.** `orderBy`/`sort` produces a **total order**: Spark samples the data to pick range boundaries, shuffles with `RangePartitioning` and sorts each partition, so the output files are ordered end to end. This costs a sampling job plus a full shuffle. `sortWithinPartitions` sorts each existing partition locally and moves nothing: it is the right call before writing so that Parquet files carry tight min/max statistics (better data skipping) or when downstream only needs sorted partitions. Combine `repartition("k").sortWithinPartitions("k", "ts")` to get one clustered file set per key. A sort before `limit` becomes a top-N (`TakeOrderedAndProject`), which is cheap; a sort whose result is never used in a way that needs order (before a write to an unordered table) is wasted work. `limit(n)` without an `orderBy` returns arbitrary rows, and can differ between runs.

**Union.** `union` (alias `unionAll`; unlike SQL it does **not** remove duplicates) stacks DataFrames and matches columns **by position**. If the order differs and the types happen to line up, values land in the wrong columns without any error. If the types differ, ANSI mode in Spark 4 raises a cast error at run time, for example with `(int, string)` against `(string, int)`: `CAST_INVALID_INPUT ... cannot be cast to BIGINT`. `unionByName` matches by name and `allowMissingColumns=True` fills columns missing on either side with null, which is what you want when stacking snapshots from evolving schemas.

[[fig:df_union]]

**Exploding arrays and maps.** `explode(col)` creates one row per element and **drops rows whose array is null or empty** (in a local test with three input rows, one with `[]` and one with null, the result had 2 rows). `explode_outer` keeps them with a null element (4 rows in the same test). `posexplode` adds the element position as `pos`. `inline` explodes an array of structs into one column per field. For maps `explode` yields `key` and `value`. Exploding multiplies rows: a 1 billion row table with arrays of 20 elements becomes 20 billion rows, so filter first when you can.

```python
s.select(F.inline("xs")).show()      # xs: array<struct<a:int,b:string>>  ->  columns a, b
# |  a|  b|
# |  1|  p|
# |  2|  q|
```

**Sampling and limiting.** `sample(fraction, seed)` is a Bernoulli sample per row: the result size is approximately `fraction * n`, not exact, and it is deterministic only for a fixed seed *and* a fixed partitioning. `sample(withReplacement=True, ...)` uses a Poisson sample. `randomSplit([0.8, 0.2], seed)` produces disjoint pieces from one sorted pass (each row falls in exactly one split) and is what you use for train and test sets; cache the input first, because the split must see the same row order each time. `limit(n)` takes n rows (arbitrary unless sorted), `offset(n)` skips n rows (3.4+) and `tail(n)` returns the last n rows **to the driver** as a list (so it is an action and needs memory for n rows).

**Composing pipelines.** `df.transform(fn, *args)` calls `fn(df, *args)` and returns its result, which turns a pipeline into a chain of small, testable functions: `orders.transform(clean).transform(add_tiers, 500)`. It adds no cost; the plan is the same as writing the calls inline.

> **Pitfall:** `dropDuplicates(["order_id"])` on a table where duplicates differ in `updated_at` keeps *some* row, not the latest. Use a window ordered by `updated_at desc`.

> **Tip:** To deduplicate on full rows but keep the cheapest plan, `df.distinct()` and `df.dropDuplicates()` are identical in the optimizer. Use `dropDuplicates` with a subset only when the choice of surviving row does not matter.

::: deeper
**How `orderBy` really executes.** `Sort(global = true)` becomes `SortExec` above an `Exchange rangepartitioning(col, N)`. The exchange needs a `RangePartitioner`, which samples each input partition (about 20 samples per output partition by default, capped per partition) in a separate job to estimate quantiles, then shuffles. Skewed data (one hot key) yields one huge range, and ties cannot be split, so a single task can get most of the data: sort by a high-cardinality tie-breaker. With AQE, the number of reduce partitions after a range exchange can be coalesced, but skew join handling does not apply to sorts.

**`union` is cheap, but affects partitioning.** `Union` is a narrow operation: the output has the sum of the inputs' partitions, and no shuffle happens. Two inputs of 200 partitions give 400, and the partitioning guarantee (for example hash by key) is lost, so a later join or aggregate shuffles again. The optimizer flattens nested unions into a single `Union` node, but a loop that unions one DataFrame at a time builds a deep, left-nested plan with the same analysis cost as the `withColumn` loop. Collect the frames in a list and reduce once: `functools.reduce(DataFrame.unionByName, frames)` still nests, so for hundreds of inputs prefer reading them as one source (a path list) or using SQL `UNION ALL` over a view.

**Sampling traps.** `sample` evaluates a random number per row *per partition* seeded by `seed + partitionIndex`. Changing the number of partitions changes the sample even with the same seed, and a non-deterministic upstream (a shuffle without a sort) can make a retried task produce a different sample than the first attempt. For reproducible splits, write the data first, or sort on a stable key before sampling.

**Dedupe at scale.** `dropDuplicates` plans a hash aggregate: a partial aggregate on each map task (map-side combine), then a shuffle on the key. When duplicates are rare the partial step saves little. For incremental loads into Iceberg or Delta, do not dedupe by rewriting everything; use `MERGE INTO` with the key (see [lakehouse](index.html#lakehouse)).

> **Interview:** "You need the latest record per `customer_id` from a 4 TB change feed. How, and what does it cost?" A model answer: a window `row_number()` partitioned by `customer_id`, ordered by the change timestamp descending (with a deterministic tie-breaker such as an offset), then filter to 1. It shuffles by customer, sorts within each partition, and is skew-sensitive if one customer is hot. A cheaper form is `groupBy("customer_id").agg(F.max_by(F.struct("*"), "ts"))`, which does a partial aggregate before the shuffle and avoids a full sort. If it feeds a table, I would write it with `MERGE` so only changed keys are rewritten.
:::

::: check
?? `df.dropDuplicates(["id"])` keeps which row?
An arbitrary one per id (not necessarily the first or the latest). For a defined winner use a window with an explicit order, or `max_by`.

?? A table has columns `(id, name)` and another `(name, id)`. What does `union` do, and `unionByName`?
`union` lines columns up by position: with matching types it silently mixes ids and names, with mismatched types ANSI mode fails at run time. `unionByName` matches by name and produces the right result.

?? When would you use `sortWithinPartitions` instead of `orderBy`?
When you need sorted data inside each output file (for example, to improve Parquet min/max statistics) but not a global order. It does no shuffle.
:::

::: resources
- Docs: [pyspark.sql.DataFrame API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/dataframe.html) · `dropDuplicates`, `unionByName`, `sample`, `randomSplit`, `transform`, `offset`, `tail`
- Docs: [SQL built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `explode`, `posexplode`, `inline`, `max_by`, `try_cast`
- Docs: [Window functions (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · row_number and friends for latest-per-key
- Repo: [RangePartitioner.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/Partitioner.scala) · the sampling behind `orderBy`
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · Sort, Union and Aggregate physical operators
:::

## Output, engines and inspection

The last group is about what leaves the DataFrame world: results returned to Python, tables written to storage, and the choice of engine abstraction underneath. Then comes how you check your own work, with the plan and the schema.

### Actions, results and writing

::: plain
An action is the moment you ask for the dish. You can have it brought to your table (the driver), which works for a plate and fails for a banquet, or have the kitchen deliver it straight to a warehouse (a write). Writing is where mistakes are expensive, because a wrong mode can throw away yesterday's delivery, and a wrong column order can put the wrong food in the wrong box with no warning.
:::

**Actions that return data to the driver.** All of them execute the plan; what differs is how much data comes back.

| Action | What it does | Risk |
|---|---|---|
| `show(n)` | Runs `take(n)` and formats text | Cheap; truncates cells at 20 characters by default |
| `take(n)`, `head(n)`, `first()` | Scan partitions incrementally until n rows are found | Cheap for a plain scan; slow if a filter is rare or a sort sits underneath |
| `count()` | Runs the plan with a count aggregate | Re-runs everything unless cached |
| `collect()` | Every row to the driver as Python `Row`s | Driver out of memory, slow |
| `toPandas()` | `collect` plus conversion to a pandas DataFrame | Needs more than one copy in driver memory; Arrow helps |
| `toLocalIterator(prefetchPartitions=False)` | Streams one partition at a time | One job per partition, slow, but bounded memory |
| `tail(n)` | Last n rows to the driver | May read many partitions from the end backwards |
| `write...` | Runs the plan and writes output | The normal way to finish a job |

**Why `collect` and `toPandas` cause driver OOM.** Executors serialize their result partitions and send them to the driver, which first holds them as serialized bytes and then converts them into Python objects (or Arrow batches, then pandas blocks). The data exists several times in driver memory at once, so the driver needs a multiple of the result's size. The safeguard `spark.driver.maxResultSize` (a core setting, `1g` by default) aborts the job with "Total size of serialized results ... is bigger than spark.driver.maxResultSize" before memory runs out; setting it to `0` removes the guard, which is how clusters end up with a dead driver and a lost job. Typical fixes, in order: aggregate or filter first, `limit`, sample, write to storage and read only what you need, or iterate with `toLocalIterator`. With Arrow on (`spark.sql.execution.arrow.pyspark.enabled` is `true` by default since Spark 4.2), `toPandas` streams record batches, which cuts time and memory, but the final pandas frame still has to fit.

**Writing with `DataFrameWriter`.** The pattern is `df.write.format(...).mode(...).partitionBy(...).option(...).save(path)` or a shortcut (`.parquet`, `.saveAsTable`). See the [DataFrameWriter API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrameWriter.html).

| Mode | Behaviour when the target exists |
|---|---|
| `error` / `errorifexists` (default) | Fail |
| `append` | Add new files |
| `overwrite` | Replace the target (see below) |
| `ignore` | Do nothing, silently |

**Partition overwrite.** `spark.sql.sources.partitionOverwriteMode` is `STATIC` by default: `mode("overwrite")` on a partitioned path first deletes **everything** under the target. In a local test, a table with `day=d1` and `day=d2` overwritten with only `d2` rows left a path containing only `day=d2` in static mode, and both partitions (with `d2` replaced) in `dynamic` mode. Dynamic mode replaces only the partitions present in the new data, which is the usual intent for daily reloads. You can set it per write: `.option("partitionOverwriteMode", "dynamic")`.

**`partitionBy`, `bucketBy` and file counts.** `partitionBy("day")` writes a directory per value: good for pruning when the column has low cardinality (days, countries), harmful for high-cardinality columns (millions of tiny directories). Each task writes one file per partition value it holds, so 200 tasks and 365 days can produce up to 73,000 files. Control it with `repartition("day")` before the write (one task per day). `bucketBy(n, "key")` (with `sortBy`) pre-hashes data into n files so later joins on `key` skip a shuffle; it works only with `saveAsTable`, and only Spark reads that layout, so newer platforms often prefer Iceberg's hidden partitioning and sort order (see [lakehouse formats](index.html#lakehouse)).

**`saveAsTable`, `insertInto`, `writeTo`.** The three differ in how they match columns:

- `saveAsTable("db.t")` creates a table (or appends or overwrites, per mode) and matches existing columns **by name**.
- `insertInto("db.t")` writes into an existing table and matches columns **by position**, ignoring names. In a local test, a frame with columns `(b, a)` inserted into a table `(a, b)` of strings wrote `b`'s values into column `a` with no error. With mismatched types, ANSI mode may catch it (it raised `CANNOT_SAFELY_CAST` for a string into an int), but equal types give silent corruption. Select columns in the table's order first: `df.select(*spark.table("db.t").columns)`.
- `writeTo("catalog.db.t")` is the V2 writer (`DataFrameWriterV2`): `append()`, `overwritePartitions()` (replace only the partitions in the data), `overwrite(condition)`, `create()`, `createOrReplace()`, `replace()`, plus `partitionedBy`, `using` and `tableProperty`. Columns are matched by name, and V2 table sources such as Iceberg get atomic commits, so a failed `overwritePartitions` leaves the table unchanged.

```python
(df.repartition("day").write.mode("overwrite")
   .option("partitionOverwriteMode", "dynamic").partitionBy("day").parquet(path))
df.writeTo("lake.db.orders").overwritePartitions()   # atomic, by name, catalog table
```

> **Pitfall:** Plain Parquet writes are not transactional. A failed job leaves partial files, and an `overwrite` that fails after deleting leaves you with nothing. Use a table format (Iceberg, Delta) or write to a temporary path and then swap it in.

::: deeper
**Where a collected result travels.** Each task's result is serialized. Small results travel inside the task-completion message; larger ones (above `spark.task.maxDirectResultSize`) go through the block manager and the driver fetches them (`TaskResultGetter`, `IndirectTaskResult`). In PySpark the JVM then streams rows to the Python process over a local socket, so the Python heap is the next limit, separate from `spark.driver.memory`, which sizes the JVM.

**How a file write commits.** Tasks write into a `_temporary` area under the target; the Hadoop `FileOutputCommitter` moves files to the final path at job commit (Spark's side is `HadoopMapReduceCommitProtocol`). Algorithm version 1 does two renames and is safer but slow on object stores, where a rename is a copy plus a delete; version 2 does one rename and can leave partial output visible after a failure. Committers designed for object stores, and table formats, avoid the rename. Dynamic partition overwrite stages new partitions in a staging directory until commit.

**File layout and small files.** The output file count is roughly tasks times the partition values per task. AQE coalescing reduces shuffle partitions but not a bad `partitionBy` fan-out. The `REBALANCE` hint (`df.hint("rebalance")`, or `/*+ REBALANCE */` in SQL, with AQE) produces evenly sized partitions before a write. Aim for files of 128 to 512 MB and avoid streams of files below about 10 MB.

**Predicate overwrite.** Iceberg's `overwrite(condition)` and Delta's `replaceWhere` replace rows matching a predicate transactionally, which beats the static versus dynamic choice when the predicate is not exactly a partition. Check each format's documentation before relying on this.

> **Interview:** "A daily job overwrote a partitioned table with one day of data, and all older days disappeared. Why, and how do you prevent it?" A model answer: `partitionOverwriteMode` defaults to `STATIC`, so `overwrite` deleted the whole target before writing. Fix it by setting `dynamic` for that write or, better, by writing through `writeTo(...).overwritePartitions()` on an Iceberg or Delta table, which replaces only the partitions in the new data and does so atomically. Add a test that asserts partition counts after the load, and restore the lost days from table snapshots (time travel) or backups.
:::

::: check
?? `toPandas()` on a 50 GB DataFrame crashes the driver. What are three alternatives?
Aggregate or filter before collecting, sample or `limit`, write to storage and read slices, or process partitions in pieces with `toLocalIterator` or `mapInPandas`.

?? `insertInto` versus `saveAsTable` versus `writeTo`: how does each match columns?
`insertInto` by position, `saveAsTable` by name, `writeTo` (V2) by name. Reorder columns before `insertInto`.

?? What is the default `partitionOverwriteMode` and its consequence?
`STATIC`: `overwrite` on a partitioned target removes all existing partitions first. Use `dynamic` or `overwritePartitions()` to replace only the partitions present.
:::

::: resources
- Docs: [DataFrameWriter API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrameWriter.html) · modes, partitionBy, bucketBy, saveAsTable, insertInto
- Docs: [DataFrameWriterV2 API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrameWriterV2.html) · append, overwritePartitions, createOrReplace
- Docs: [PySpark Usage Guide for Pandas with Apache Arrow](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · Arrow-based `toPandas` and `createDataFrame`
- Docs: [Iceberg Spark writes](https://iceberg.apache.org/docs/latest/spark-writes/) · INSERT OVERWRITE, MERGE and DataFrameWriterV2 on Iceberg
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · `spark.driver.maxResultSize` and the other core settings
:::

### Datasets, RDDs, sessions and reading plans

::: plain
There are three ways to talk to the same engine. RDDs are like handing the kitchen a bag of unlabeled boxes and telling it what to do with each box in your own code. DataFrames are like handing over a labeled table and a request in a language the kitchen understands, so it can optimize. Typed Datasets are the labeled table plus a customs form: the compiler checks what you do with each item, but each item must be unpacked into an object to use it. A session is your own desk in the shared kitchen: your own settings and notes, shared stove.
:::

**RDD, DataFrame, Dataset.** An **RDD** is a distributed collection of opaque objects with a lineage; Spark knows nothing about their structure, so it cannot prune columns, push filters or use Tungsten's binary format (see [RDD fundamentals](#rdd)). A **DataFrame** is rows with a schema, optimized by Catalyst and executed on `UnsafeRow`s in generated code. A **Dataset[T]** (Scala and Java only) adds compile-time types: it is a DataFrame plus an **encoder** that converts between the binary row format and JVM objects of type `T`. A DataFrame is just `Dataset[Row]`. PySpark has only DataFrames, because Python has no static types, and `df.rdd` hands back an RDD of Python `Row`s, which leaves the optimized world. Use DataFrames and SQL by default; drop to RDDs only for logic that truly cannot be expressed (custom partitioners, low-level control), and expect the cost.

**The cost of typed lambdas.** A column expression such as `col("a") + 1` is a Catalyst tree that the optimizer can inspect, push into scans and compile into generated code. A typed lambda such as `ds.filter(o => o.amount > 100)` is an opaque JVM function: Spark must deserialize each row into an object, call the function, and serialize the result back, and it cannot push the filter into Parquet or prune columns, because it does not know which fields the lambda reads. The same applies to Python UDFs and `rdd.map`, with an extra round trip to a Python worker (see [PySpark runtime](#pyruntime)). The practical rule: use built-in functions, and where a custom function is unavoidable, a vectorized one.

**Sessions.** `SparkSession.builder.config(...).getOrCreate()` returns the active session if one exists. Core settings such as `spark.executor.memory` passed after the context exists are ignored, a classic notebook surprise. `spark.newSession()` creates another session that shares the `SparkContext` (executors and scheduler), the **cached data** and the external catalog, but has its own **SQL configuration, temporary views and registered functions**. In a local test, a temp view `v` was invisible from the second session, `s2.sparkContext is spark.sparkContext` was `True`, and setting `spark.sql.shuffle.partitions` in the second session left the first at `200`. This is how multi-tenant servers and notebooks isolate users on one context.

[[fig:df_session]]

**Reading the plan.** `df.explain(mode)` prints the plan without running it. The modes:

| Mode | Shows | Use it for |
|---|---|---|
| `simple` (default) | Physical plan | A quick look |
| `extended` | Parsed, analyzed, optimized logical, and physical plans | Seeing what the optimizer changed |
| `formatted` | Numbered operators plus a detail section per operator | Reading long plans; the best default |
| `cost` | Optimized logical plan with statistics (`sizeInBytes`, `rowCount`) | Checking what the join planner believes |
| `codegen` | The Java generated by whole-stage codegen | Diagnosing Tungsten problems |

Look for: `PushedFilters` and `ReadSchema` in the scan (pushdown and pruning), `Exchange` nodes (each is a shuffle), the join type (`BroadcastHashJoin`, `SortMergeJoin`), partial and final aggregate pairs, `*(n)` prefixes (whole-stage codegen) and `AdaptiveSparkPlan isFinalPlan=false` (not final until the query has run). Structure without a job: `df.schema`, `df.printSchema()`, `df.dtypes`, `df.columns` and `df.inputFiles()`, which lists the files a file-based DataFrame reads (an empty list for sources without files, as for a `range`). The SQL form is `EXPLAIN`; see [EXPLAIN (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-explain.html).

**`cache()` and `count()`.** `cache()` is lazy: it registers the plan with the `CacheManager` (default level `MEMORY_AND_DISK`; the plan shows `StorageLevel(disk, memory, deserialized, 1 replicas)`). The first action fills it, so `df.cache(); df.count()` is a common idiom to force materialization. Its pitfalls: `count()` on a plain scan may read **few or no columns** (column pruning), so it may not populate all the data you meant to cache; an action that touches every column, such as writing to the `noop` format (`df.write.format("noop").mode("overwrite").save()`), does. A cached plan is reused only by a query whose analyzed plan **matches** it, so rebuilding the DataFrame with a different expression does not hit the cache. Cached data lives in executor memory and spills; release it with `unpersist()`. For a hard lineage cut (long iterative plans), use `checkpoint()` or write to storage.

```python
c = spark.range(100).filter("id > 5").cache(); c.count(); c.explain()
# InMemoryTableScan [id]
#   +- InMemoryRelation [id], StorageLevel(disk, memory, deserialized, 1 replicas)
#         +- *(1) Filter (id > 5) -> *(1) Range (0, 100, step=1, splits=4)
```

> **Tip:** Make `explain("formatted")` a habit before running anything big. A missing `PushedFilters` entry, an unexpected `SortMergeJoin` for a small table or a `CartesianProduct` node is visible in a second and costs nothing to find.

::: deeper
**Encoders.** In Scala, `Encoder[T]` instances (`ExpressionEncoder`, derived from case classes) add `DeserializeToObject`, `SerializeFromObject` and `MapElements` nodes around typed operators like `map` and `filter(func)`; they are visible in `explain`. Rules such as `EliminateSerialization` and `CombineTypedFilters` avoid repeated conversion between adjacent typed operations, but an untyped `where("amount > 100")` is still cheaper because it needs no deserialization at all.

**`getOrCreate` rules.** In classic mode `getOrCreate()` reuses the existing context. In `spark-submit` jobs set core resources on the command line or in `spark-defaults.conf`, and SQL configs at runtime with `spark.conf.set`, which is session-scoped. In Scala, `SparkSession.getActiveSession` is thread-local while `getDefaultSession` is global (PySpark exposes `getActiveSession`); threaded code that uses `newSession()` should pass the session explicitly.

**Plan text is not a stable API.** The layout of `explain` output changes between releases (`formatted` mode arrived in 3.0, and details such as `plan_id` and `AdaptiveSparkPlan` annotations changed through 3.x and 4.x), so tests that pin plan strings are brittle. Assert on results and metrics, or on the presence of specific operators.

**Caching trade-offs.** Cached data competes with execution memory (see [Memory management](#memory)); a cache that does not fit spills to disk with `MEMORY_AND_DISK`, and a recomputed lost block costs the full lineage. Cache only data reused several times after an expensive step, and `unpersist` as soon as you are done.

> **Interview:** "Why is a Scala `Dataset.filter(_.amount > 100)` slower than `where("amount > 100")`, and what does that mean for PySpark?" A model answer: the lambda is opaque to Catalyst. Spark has to deserialize every row to an object to call it, cannot push the predicate into the Parquet scan, and cannot prune columns because it does not know which fields the lambda reads. The column expression is part of the plan, so it is pushed down and compiled into generated code. In PySpark the Python UDF case is worse, since rows also cross to a Python worker, so use built-in functions or a vectorized pandas UDF, and check `PushedFilters` in `explain` to confirm.
:::

::: check
?? Why do typed Dataset lambdas lose Catalyst optimizations?
They are opaque functions: Spark must deserialize rows to objects, cannot push filters or prune columns, and cannot generate code for the body.

?? Two sessions come from `newSession()`. What do they share and what is separate?
Shared: the SparkContext, cached data and external catalog. Separate: SQL configuration, temporary views and registered functions.

?? `df.cache(); df.count()` on a Parquet table seems not to fill the cache for all columns. Why?
`count()` may prune most or all columns, so the cache may be only partly populated. Use an action that reads every column (such as a `noop` write) when you need full materialization.
:::

::: resources
- Docs: [Spark SQL guide: Datasets and DataFrames](https://spark.apache.org/docs/latest/sql-programming-guide.html) · how Datasets, DataFrames and encoders relate
- Docs: [EXPLAIN (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-explain.html) · modes EXTENDED, CODEGEN, COST and FORMATTED
- Docs: [pyspark.sql.DataFrame.explain](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.explain.html) · modes and sample outputs
- Docs: [RDD programming guide: persistence](https://spark.apache.org/docs/latest/rdd-programming-guide.html#rdd-persistence) · storage levels and what cache does
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · CacheManager, SparkSession and encoders
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| DataFrame | A lazy logical plan plus schema; transformations extend it, actions run it |
| Re-use | Every action re-runs the lineage; cache, checkpoint or write when used twice |
| Jobs from transformations | CSV/JSON `inferSchema` and `orderBy` (range sampling) run a job early |
| Schema | Pass a DDL string or `StructType`; inference costs a scan and can guess wrong |
| Parse modes | `PERMISSIVE` (default, nulls), `DROPMALFORMED` (silent loss), `FAILFAST`; keep raw lines in `_corrupt_record` |
| Entry points | `read`, `table`, `sql`, `createDataFrame` (small, Arrow), `range` (tests) |
| Many columns | Use `withColumns` or one `select`, never a `withColumn` loop |
| Null logic | Comparison with null is null and filters drop it; use `isNull`, `eqNullSafe`, `coalesce` |
| ANSI (Spark 4) | Bad casts and overflow raise errors; use `try_cast` for null on failure |
| `dropDuplicates(cols)` | Keeps an arbitrary row; use a window or `max_by` for "latest" |
| `orderBy` vs `sortWithinPartitions` | Global order with sampling and shuffle vs local sort, no shuffle |
| `union` | By position, keeps duplicates; `unionByName(allowMissingColumns=True)` matches names |
| `explode` | Drops null or empty arrays; `explode_outer` keeps them; `posexplode`, `inline` |
| Sampling | `sample` is approximate; `randomSplit` for disjoint splits; `limit` without sort is arbitrary |
| Driver results | `collect`/`toPandas` bound by `spark.driver.maxResultSize` (1g) and driver memory |
| Write modes | `error` (default), `append`, `overwrite`, `ignore`; default overwrite is static |
| Dynamic overwrite | `partitionOverwriteMode=dynamic` or `writeTo(...).overwritePartitions()` |
| Column matching | `insertInto` by position; `saveAsTable` and `writeTo` by name |
| Typed lambdas | Opaque to Catalyst: no pushdown, no pruning, deserialization per row |
| Sessions | `newSession()` shares context, cache, catalog; owns SQL conf, temp views, UDFs |
| `explain` | Use `formatted`; check `PushedFilters`, `ReadSchema`, `Exchange` count, join type |

### Practice

::: try
**1. Plan versus data.** Without running anything, say what happens on the cluster at each line: `a = spark.read.parquet(p)`, `b = a.filter("x > 1").select("x", "y")`, `b.explain()`, `n = b.count()`, `b.write.parquet(q)`. How many times is the input scanned?
:::

?? Answer to 1
Line 1 only reads Parquet footers to get the schema. Line 2 builds plan nodes, nothing runs. `explain` prints the plan (the scan shows `PushedFilters` for `x > 1` and `ReadSchema` with only `x` and `y`) without a job. `count()` runs one job and `write` runs another, so the input is scanned twice. Caching `b` before both actions would scan it once (with the cost of memory).

::: try
**2. Fix the loop.** A job builds 400 features with `for c in cols: df = df.withColumn(c + "_z", (F.col(c) - mean[c]) / std[c])` and spends minutes in the driver before the first task starts. Rewrite it and explain.
:::

?? A solution to 2
Every `withColumn` adds a projection and re-analyzes the whole tree, so driver time grows quadratically. Build all expressions first and apply them once:

```python
df = df.withColumns({c + "_z": (F.col(c) - mean[c]) / std[c] for c in cols})
```

**3. Latest per key (interview).** A change feed has `(customer_id, ts, status)` with many rows per customer. Return the latest row per customer, safely handle null `status`, and say why `dropDuplicates(["customer_id"])` is wrong.

?? A solution to 3
`dropDuplicates` keeps an arbitrary row per key. Use a window ordered by `ts desc` with a tie-breaker (row_number = 1), or `groupBy("customer_id").agg(F.max_by(F.struct("ts", "status"), "ts"))` which pre-aggregates before the shuffle. Treat null `status` explicitly with `coalesce(status, 'unknown')` before any `!=` filter, and if one customer is very hot, check for skew in the stage's task durations.

::: try
**4. Production incident.** A daily job that writes the previous day with `df.write.mode("overwrite").partitionBy("day").parquet(path)` deleted a year of history this morning. Another job that does `df.write.insertInto("sales")` has been producing swapped `region` and `country` columns for weeks, with no errors. Explain both and give fixes.
:::

?? A solution to 4
Static partition overwrite (the default) deletes the whole target before writing, so only the new day remained. Use dynamic overwrite, or move the table to Iceberg or Delta and write with `writeTo("db.sales").overwritePartitions()`, then restore history from table snapshots or backups. `insertInto` matches by position, and both columns are strings, so ANSI casts did not complain. Reorder with `df.select(*spark.table("sales").columns)` or switch to `writeTo`/`saveAsTable`, and add a data test that checks each column's value domain after load.

### What comes next

Everything here treated columns as opaque values with a name. The next section, [Data types, complex types and functions](#types), looks inside them: numeric precision and decimals, dates and timestamps with time zones, strings, arrays, maps and structs, and the built-in function library you should reach for before writing any UDF.
