This section is for an engineer who already writes PySpark jobs and has been asked, in a review or an interview, "how do you test this?". It assumes the DataFrame API and lazy evaluation from the earlier sections, plus the basics of Structured Streaming (see [event time and watermarks](#eventtime)). It also assumes you have used pytest or at least `unittest` once.

**What you will be able to do afterwards**

- Split a job into I/O and pure DataFrame-in, DataFrame-out functions, so that nearly all logic runs in a unit test.
- Build a pytest setup with one shared local `SparkSession`, tuned so a suite of hundreds of tests finishes in a minute or two.
- Compare DataFrames and schemas with `pyspark.testing.assertDataFrameEqual` and `assertSchemaEqual`, choose the right options (row order, float tolerance, nullability) and read the diff when a test fails.
- Test a streaming query deterministically with files, a memory sink and `processAllAvailable()`.
- Add data quality checks, property-style invariants and golden files, and run integration tests, a Spark Connect variant and schema contracts in CI.
- Give a senior-level answer to "how do you test Spark code?" in two minutes.

**The big picture**

A Spark job is two different things glued together. One part talks to the outside world: it reads tables, writes tables, calls a catalog, reads a clock. The other part is a description of a computation: filters, joins, window functions, aggregations. The second part is just a function from DataFrames to DataFrames, and a function can be tested by giving it a handful of rows and checking what comes out. Everything in this section follows from that one observation. Tests that need the real world (real storage, real Kafka, real cluster) are fewer, slower and run less often. The classic "test pyramid" applies: many unit tests on pure functions, fewer integration tests on small realistic data, a few end-to-end runs in a staging environment.

[[fig:testing_pyramid]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Unit tests for transformations

The first group is about the layer where almost all value is: tests that run in local mode, on a few hand-written rows, in a fraction of a second each after a one-time startup cost. The three topics are code structure (what makes a job testable at all), the session fixture (how to keep the suite fast) and the assertions (how to compare results and read a failure).

Most of the effort is design, not tooling. A job written as one long script that reads a table, transforms it inline and writes to another table cannot be unit tested without a real catalog. A job written as small functions can be tested with nothing but `pip install pyspark pytest`.

### Making code testable: pure DataFrame functions

::: plain
Think of a kitchen. Buying ingredients and plating the dish are the parts that need a shop and a dining room. The recipe in the middle (chop, season, cook for ten minutes) can be practised in any kitchen with a few sample ingredients. Separate the recipe from the shopping and you can test the recipe anywhere. In Spark, "shopping" is reading and writing tables, and the "recipe" is a function that takes DataFrames and returns a DataFrame.
:::

A **pure transformation** is a Python function with DataFrames (and plain Python values such as a date or a config object) as arguments, a DataFrame as the return value, and no side effects: it does not read tables, write files, call `spark.sql("... FROM prod.table")`, or look at the clock. Because Spark evaluates lazily, such a function only builds a logical plan. Nothing runs until the test calls an action such as `collect()`, which is why a pure function is cheap to construct and easy to compose.

```python
# transforms.py: pure, no I/O
def latest_per_customer(df: DataFrame) -> DataFrame:
    w = W.partitionBy("customer_id").orderBy(F.desc("updated_at"), F.desc("change_id"))
    return df.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")

# job.py: thin wiring, tested only by an integration test
def main(spark, day):
    src = spark.table("bronze.customers").filter(F.col("day") == day)
    latest_per_customer(src).write.mode("overwrite").saveAsTable("silver.customers")
```

Design rules that keep functions testable:

- **Pass everything in.** A function that needs a date takes `as_of: date` as a parameter, rather than calling `current_date()` inside. The same goes for thresholds, lookup tables (pass the DataFrame) and feature flags. A test then controls every input.
- **Return, do not write.** The function returns the DataFrame; the caller decides where it goes. This also lets one function feed both a batch job and a `foreachBatch` handler.
- **Keep each function small and named after a business rule.** `dedupe_events`, `attach_fx_rate`, `flag_late_arrivals`. A 200-line function with eight joins can only be tested as a whole, and a failure then points at nothing.
- **Chain with `DataFrame.transform`.** `df.transform(dedupe).transform(attach_fx, rates)` reads top to bottom and lets each step be tested alone (see [DataFrame API](#df) for the chaining style).
- **Make the session an argument only when needed.** Most functions never need `spark`; the DataFrame already carries it (`df.sparkSession`). A function that creates a DataFrame (a calendar table, say) takes the session explicitly.

[[fig:testing_boundary]]

What stays in `main`: reading, writing, choosing partitions, calling the catalog, metrics. That code is a few lines and is exercised by the integration tests later in this section.

**What a unit test of a transformation should cover.** The happy path is the least interesting case. The cases that break production are:

| Case | Why it breaks |
|---|---|
| Null in a key or a measure | `NULL = NULL` is not true, so joins drop rows, `sum` skips nulls, and `NOT IN` returns nothing |
| Empty input | Window and aggregate code is often fine, but code that calls `first()` or `collect()[0]` fails |
| Duplicates and ties | Ranking with a non-unique order key is non-deterministic: `row_number` picks any of the tied rows |
| Boundaries | Time-zone midnight, month ends, the exact watermark, integer overflow, `0` and negative values |
| Unexpected categories | A new enum value, a mixed-case string, a trailing space |
| Schema drift | An extra column, a missing column, `int` that became `long` |

> **Pitfall:** Testing with the same logic that is being tested. If the expected DataFrame is produced by running a second copy of the transformation (or by `.collect()` and a Python re-implementation of the same bug), the test passes whatever the code does. Write expected rows by hand from the business rule, and keep them small enough to check by eye.

> **Tip:** Write the failing test from the bug report first. A production incident ("two rows with the same `updated_at` produced duplicates") becomes a three-row regression test, which is the cheapest documentation of a business rule.

::: deeper
**Why purity matters more in Spark than in ordinary Python.** A DataFrame is a handle on a logical plan, not data. A function that takes a DataFrame and returns one is therefore a *plan transformer*, and composing five of them still produces one plan that [Catalyst](#catalyst) optimises as a whole. Splitting code into functions has no runtime cost: the optimiser sees the same tree as if you had written one long chain. This is the answer to the common objection that "functions will make it slower".

**Non-determinism hides in the plan.** `current_timestamp()`, `rand()`, `monotonically_increasing_id()`, `row_number()` over a non-unique order and `first()` without an ordering all vary between runs. A test that passes ten times and fails the eleventh is almost always one of these. Remedies: inject the timestamp, seed `rand(seed)`, and make orderings total by adding a tie-breaker column (the example above uses `change_id`).

**Configuration is an input too.** `spark.sql.ansi.enabled`, `spark.sql.session.timeZone`, `spark.sql.legacy.*` flags and the shuffle partition count change results (ANSI mode makes invalid casts raise an error instead of returning null; Spark 4.0 turned ANSI mode on by default). Pin the settings that affect semantics in the test session to the values production uses, or a test passes locally and fails after deploy.

> **Interview:** "How do you structure a PySpark project so that it is testable?" Model answer: I keep I/O at the edges. Each job has a thin `main` that reads inputs, calls pure functions that take DataFrames and parameters and return a DataFrame, and writes the result. Business rules live in those functions, one rule per function, with the clock, thresholds and lookup data passed in. Unit tests build three to ten rows by hand, call the function in local mode and compare with an expected DataFrame. The wiring in `main` is covered by one integration test on a small realistic dataset. Because Spark is lazy, splitting into functions costs nothing at runtime: Catalyst sees one plan.
:::

::: check
?? What is a pure transformation in PySpark and why does it help testing?
A function that takes DataFrames and plain parameters and returns a DataFrame without reading, writing or looking at the clock. A test can then control every input with a few hand-built rows and check the output, with no catalog or storage.

?? Why does splitting a job into many small functions not make it slower?
DataFrames are lazy handles on a logical plan. Chained functions build one combined plan, which Catalyst optimises as a whole, exactly as if the code were written inline.

?? A test passes ten times and then fails once. Name two likely causes in a Spark transformation.
Non-deterministic plan elements: `row_number` or `first` over a non-unique ordering, `current_timestamp()`, `rand()` without a seed, or `monotonically_increasing_id()`. Fix by injecting values and adding a tie-breaker to orderings.
:::

::: resources
- Docs: [Testing PySpark](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · the official guide: unit test layout, the `pyspark.testing` helpers and pytest
- Docs: [pyspark.testing API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.testing.html) · reference for `assertDataFrameEqual` and `assertSchemaEqual`
- Docs: [DataFrame.transform](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.transform.html) · chaining functions of the form DataFrame to DataFrame
- Docs: [Spark SQL guide](https://spark.apache.org/docs/latest/sql-programming-guide.html) · the DataFrame model the functions build on
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · how logical plans are built lazily from chained calls
:::

### A shared local SparkSession with pytest

::: plain
Starting Spark is like warming up an oven: it takes a few seconds, but once hot it bakes each tray in moments. If every test warmed up its own oven, the suite would take an hour. A **fixture** is pytest's way of saying "prepare this once, hand it to every test that asks for it, and clean up at the end".
:::

A pytest **fixture** is a function marked `@pytest.fixture`. A test that names it as a parameter receives its return value. The **scope** decides how often it is rebuilt: `function` (default), `module`, or `session` (once per test run). Starting a `SparkSession` launches a JVM, a driver, an executor thread pool and a Hive-compatible metadata layer, which takes several seconds, so the session scope is the right choice. A fixture placed in `conftest.py` is found by every test under that folder without an import.

```python
# conftest.py
import pytest
from pyspark.sql import SparkSession

@pytest.fixture(scope="session")
def spark():
    s = (SparkSession.builder.master("local[2]").appName("unit-tests")
         .config("spark.sql.shuffle.partitions", "2")
         .config("spark.sql.session.timeZone", "UTC")
         .config("spark.ui.enabled", "false")
         .config("spark.sql.warehouse.dir", "/tmp/spark-test-warehouse")
         .getOrCreate())
    yield s
    s.stop()
```

Each setting earns its place:

| Setting | Why it is in a test session |
|---|---|
| `master("local[2]")` | Two task threads: enough to exercise shuffles and catch ordering bugs. `local[1]` can hide ordering bugs; `local[*]` makes runs differ between laptops and CI |
| `spark.sql.shuffle.partitions=2` | The default is 200, so a join on ten rows launches 200 tiny reduce tasks. Two partitions cut each shuffle from seconds to milliseconds |
| `spark.sql.session.timeZone=UTC` | Timestamps print and cast in the session zone, so a test written in one city fails in a CI container in another |
| `spark.ui.enabled=false` | No web server on port 4040, and no clash when two test processes run in parallel |
| `spark.sql.warehouse.dir` | Keeps `saveAsTable` output out of the project folder (point it at a temporary directory) |

Two more settings are worth knowing. Adaptive query execution (`spark.sql.adaptive.enabled`, on by default) re-plans stages at runtime and can coalesce the two shuffle partitions further; leave it at the production value unless a test inspects the physical plan (see [adaptive query execution](#aqe)). `spark.driver.bindAddress=127.0.0.1` fixes the common CI failure where the container's hostname does not resolve.

**Isolating tests that share one session.** One session means one catalog and one set of temporary views. Tests can therefore interfere: a view registered by one test is visible to the next. Rules that avoid this:

- Prefer passing DataFrames to functions over registering views. A test that never calls `createOrReplaceTempView` leaks nothing.
- When a test needs a view or a managed table, use a unique name (the test's name) and drop it in a `finally` block or in a function-scoped fixture that yields and then cleans up.
- Use pytest's built-in `tmp_path` fixture for any file the test writes; it gives each test its own directory and removes old ones automatically.
- Change a config inside a test only through a `try/finally` or a small fixture that restores it, because `spark.conf.set` affects every later test.

**Keeping the suite fast.** Local-mode Spark pays a fixed cost per *job*, around tens of milliseconds, mostly planning and task launch. A test that calls five actions pays five times, so call one action per test. Avoid `cache()` in tests, avoid `spark.range(1_000_000)` when ten rows prove the rule, and run suites in parallel with `pytest-xdist` only with one session per worker process (each worker gets its own JVM, so memory use multiplies and `spark.ui.enabled=false` matters).

> **Pitfall:** Creating the session at import time or inside each test and forgetting `getOrCreate()`. Two sessions in one process share one `SparkContext`, but conf set on one can leak into the other. Always go through the fixture.

> **Tip:** Set `PYSPARK_PYTHON` to the interpreter that runs pytest (in CI: `export PYSPARK_PYTHON=$(which python)`). If the driver and the Python workers use different interpreters, a UDF test fails with a version mismatch error that looks unrelated to your code.

::: deeper
**What `getOrCreate()` really does.** The builder looks for an active session in the Python process; if none exists it creates a `SparkContext` (a JVM gateway through Py4J), then a `SparkSession` on top of it. Config passed to the builder is applied to the context only when it creates one. If another test module created a session earlier with other options, later `.config(...)` calls change only *runtime* SQL configs and silently ignore static ones such as `spark.sql.warehouse.dir` and `spark.driver.memory`. That is why the session fixture belongs in one `conftest.py`, never repeated per module.

> **Interview:** "Your Spark test suite takes 25 minutes. How do you speed it up?" Model answer: First I measure where time goes (pytest `--durations=20`). Usual causes: a session created per test or per module instead of per run; the default 200 shuffle partitions on tiny data; several actions per test; large generated inputs; and the UI starting a server. I use one session-scoped fixture with `local[2]`, `shuffle.partitions=2` and the UI off, make tests build small inputs and call one action, and split pure Python logic out of DataFrame tests so it runs without a session at all. After that I run the suite in parallel with one session per worker.
:::

::: check
?? Why is the SparkSession fixture session-scoped?
Starting Spark takes seconds, and every test would pay it again with function scope. One shared session per run pays the cost once.

?? Why set `spark.sql.shuffle.partitions` to 2 in tests?
The default is 200, so every shuffle on a few rows launches 200 tiny tasks. Two partitions keep the shuffle path exercised while making each test finish in milliseconds.

?? One test registers a temp view called `orders`; a later test fails strangely. What happened and how do you avoid it?
The shared session keeps the view, so the next test sees it. Pass DataFrames instead of views, or use unique names and drop them in teardown.
:::

::: resources
- Docs: [Testing PySpark](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · the official unit test layout with a session fixture
- Docs: [pytest fixtures](https://docs.pytest.org/en/stable/how-to/fixtures.html) · scopes, `conftest.py`, yield fixtures and `tmp_path`
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · static versus runtime configs and `spark.ui.enabled`
- Docs: [SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · `spark.sql.shuffle.partitions` and adaptive execution
- Docs: [pytest-xdist](https://pytest-xdist.readthedocs.io/en/stable/) · running the suite on several worker processes
:::

### Asserting on DataFrames and schemas

::: plain
Comparing two tables by eye is how bugs slip through. An assertion helper is a strict colleague who lines the two tables up, ignores harmless differences (the order the rows were listed in, a rounding error in the tenth decimal) and shows you, in red, the rows that really differ.
:::

A DataFrame has no meaningful `==`: comparing two objects compares the handles, not the rows. A common but poor workaround is `df.collect() == [Row(...)]`, which breaks when row order changes (Spark gives no order guarantee without a sort), when a float is off by 1e-16, and it prints an unreadable list on failure. `pyspark.testing` (added in Spark 3.5) solves this with two functions:

- `assertDataFrameEqual(actual, expected, ...)` compares schemas and rows. It accepts Spark DataFrames, pandas and pandas-on-Spark DataFrames, and plain lists of `Row`, so an expected value can be written as `[Row(c="c1", n=2)]` without building a DataFrame.
- `assertSchemaEqual(actual, expected, ...)` compares two `StructType` objects, including nested struct, array and map element types.

On the installed Spark 4.3.0 the signature of `assertDataFrameEqual` has these options, with defaults:

| Option | Default | Effect |
|---|---|---|
| `checkRowOrder` | `False` | Rows are sorted before comparison; set `True` only when the test asserts an `ORDER BY` |
| `rtol`, `atol` | `1e-05`, `1e-08` | Relative and absolute tolerance for floating-point columns |
| `ignoreNullable` | `True` | `nullable` flags in the schema are not compared |
| `ignoreColumnOrder` | `False` | Compare columns by name, not by position, when `True` |
| `ignoreColumnName`, `ignoreColumnType` | `False` | Loosen the schema comparison (compare by position, or ignore types) |
| `maxErrors`, `showOnlyDiff`, `includeDiffRows` | none, `False`, `False` | Control how many differences are reported and how |

The defaults are sensible, and each has a known trap. The default float tolerance means `0.1 + 0.2` equals `0.3` (a check on 4.3.0 passes by default and fails with `rtol=0, atol=0`), which is what you want for computed doubles. The tolerance also applies to `decimal` columns, so for money pass `rtol=0, atol=0` to compare exactly. The default `ignoreNullable=True` means a column that became nullable in production does not fail the test; if nullability is part of the contract, use `assertSchemaEqual(..., ignoreNullable=False)` in a dedicated schema test. Because the default is *not* to check row order, a test of a sorted output must pass `checkRowOrder=True`, otherwise it passes even when the sort is missing.

**Reading a failure.** When rows differ, the error code is `DIFFERENT_ROWS`, with the percentage of mismatching rows and two blocks, `actual` and `expected`. Matching rows are printed in plain text and each mismatching row is marked with `!` and coloured red. When schemas differ the error is `DIFFERENT_SCHEMA` and shows a unified diff of the two schema strings with a `?` line pointing at the differing characters (for example `IntegerType` against `LongType`). Both are `PySparkAssertionError`, a subclass of `AssertionError`, so pytest reports them as ordinary failures.

**Test data builders.** Most of the effort in a test is building the input. A small helper keeps tests readable and keeps schema details in one place:

```python
def customers(spark, *rows):
    return spark.createDataFrame(list(rows), "customer_id string, updated_at string, change_id int, name string")

def test_latest_per_customer(spark):
    src = customers(spark, ("c1", "2026-11-01", 1, "old"), ("c1", "2026-11-02", 2, "new"), ("c2", "2026-11-01", 3, "only"))
    expected = customers(spark, ("c1", "2026-11-02", 2, "new"), ("c2", "2026-11-01", 3, "only"))
    assertDataFrameEqual(latest_per_customer(src), expected)   # row order ignored by default
```

Pass the schema as a DDL string rather than inferring it: inference turns an all-null column into a failure ("cannot determine type") and an integer literal into `bigint`, so the test would silently compare against the wrong type. When a table has fifty columns, a builder with defaults (`customer(spark, id="c1", name="x")`, each field defaulting to a harmless value) lets each test mention only the columns that matter to the rule. This is the "test data builder" pattern from object-oriented testing, and it keeps tests short as the schema grows.

**chispa.** The community library [chispa](https://github.com/MrPowers/chispa) predates `pyspark.testing` and offers `assert_df_equality`, `assert_column_equality` and `assert_approx_df_equality`, with coloured row diffs and flags such as `ignore_row_order`, `ignore_nullable` and `ignore_column_order`. On Spark 3.5 and later the built-in helpers cover the same ground without an extra dependency; chispa is still useful for its column-level assertion (compare two columns of one DataFrame, handy for testing a UDF) and on older Spark versions.

> **Pitfall:** Asserting only the row count or only that no exception was raised. A transformation that returns the right number of wrong rows passes. Always compare content, and keep the expected data small enough that every value is a deliberate choice.

> **Tip:** Test the schema separately from the data. A short test that calls `assertSchemaEqual(output.schema, EXPECTED_SCHEMA, ignoreNullable=False)` pins the contract downstream consumers rely on, and a failure message points straight at the changed column.

::: deeper
**How the comparison is implemented.** Both sides are collected to the driver: this is a test helper, so keep inputs tiny. The helper checks the schemas first, then, unless `checkRowOrder` is set, sorts the collected rows by their string form and compares row by row, treating two numbers as equal when `|a - b| <= atol + rtol * |b|`. Sorting by string form means a row order mismatch is ignored, but it also means the helper is not a performance tool. Collecting makes it unsuitable for million-row tables; for those compare aggregates (`count`, `sum`, a hash of sorted rows) or use `exceptAll` in both directions.

**`exceptAll` as a manual diff.** `actual.exceptAll(expected)` and `expected.exceptAll(actual)` return the extra and missing rows as DataFrames, counting duplicates (plain `except` / `subtract` removes duplicates, so it would hide a duplicated row). An empty result both ways means the two multisets are equal, and the rows left over are the diff. This works with no testing library and scales to larger data, at the price of a shuffle.

> **Interview:** "How do you compare DataFrames in a unit test?" Model answer: With `pyspark.testing.assertDataFrameEqual` (3.5+), which ignores row order by default, supports float tolerance and prints a readable diff of mismatching rows. I build input and expected data with hand-written rows and an explicit DDL schema, and add `checkRowOrder=True` only when the output is sorted by contract. Schemas get their own `assertSchemaEqual` test with `ignoreNullable=False` when nullability matters. For larger data I compare with `exceptAll` in both directions. I avoid `collect() == [...]`, because it depends on row order and gives poor failure output.
:::

::: check
?? Why is `df.collect() == [Row(...)]` a weak test?
Row order is not guaranteed without a sort, floating-point values may differ in tiny ways, and the failure message is hard to read. `assertDataFrameEqual` handles order, tolerance and diff output.

?? A test checks the output of an `ORDER BY` with `assertDataFrameEqual` and keeps passing after someone deletes the sort. Why?
The default is `checkRowOrder=False`, so rows are sorted before comparison. Pass `checkRowOrder=True` when order is part of the contract.

?? Why use `exceptAll` rather than `except` (`subtract`) to diff two DataFrames?
`exceptAll` respects duplicates, so a duplicated row shows up in the difference. `except` removes duplicates first and can hide exactly the bug being tested.
:::

::: resources
- Docs: [pyspark.testing API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.testing.html) · `assertDataFrameEqual`, `assertSchemaEqual` and their options
- Docs: [Testing PySpark](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · worked unit test with the built-in assertions
- Repo: [chispa](https://github.com/MrPowers/chispa) · DataFrame, column and approximate equality assertions with readable diffs
- Docs: [Spark SQL data types](https://spark.apache.org/docs/latest/sql-ref-datatypes.html) · nullability, decimal and NaN semantics that affect expected values
- Docs: [DataFrame.exceptAll](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.exceptAll.html) · multiset difference for manual diffs
:::

## Beyond unit tests

Unit tests on pure functions cover the logic. Three other kinds of risk remain: logic that only makes sense over time (streaming), data that is wrong even though the code is right (quality and contracts), and the glue between the job and its environment (catalogs, file formats, Spark versions, Spark Connect). The last group covers each, in that order.

### Testing streaming queries deterministically

::: plain
A streaming query is a conveyor belt that never stops, which is hard to inspect. For a test, you stop the belt: put exactly three boxes on it, let it run until they have all passed through, then look at what came out. The trick is to control what goes in and to know when "everything that was going to arrive has arrived".
:::

A streaming test needs three controlled pieces: an **input** whose contents the test decides, a **sink** the test can read, and a way to **wait** until the query has processed the input. Python has no `MemoryStream` source (the class exists in Spark's Scala test utilities, and a check of `pyspark.sql.streaming` on 4.3.0 finds no Python equivalent), so the usual recipe is files for input and the `memory` sink for output:

```python
def test_dedup_stream(spark, tmp_path):
    inp = str(tmp_path / "in")
    schema = "event_id string, amount int"
    spark.createDataFrame([("e1", 1), ("e1", 1), ("e2", 5)], schema).write.json(inp)
    src = spark.readStream.schema(schema).json(inp)
    q = (src.dropDuplicates(["event_id"]).writeStream.format("memory").queryName("dedup_out")
            .outputMode("append").option("checkpointLocation", str(tmp_path / "chk")).start())
    q.processAllAvailable()                       # blocks until all current input is processed
    assert sorted(r.event_id for r in spark.table("dedup_out").collect()) == ["e1", "e2"]
    spark.createDataFrame([("e3", 1), ("e1", 9)], schema).write.mode("append").json(inp)
    q.processAllAvailable()                       # second micro-batch: e1 is already seen
    assert sorted(r.event_id for r in spark.table("dedup_out").collect()) == ["e1", "e2", "e3"]
    q.stop()
```

[[fig:testing_stream]]

How each piece works:

- **File source as controlled input.** The `json` source (like `csv` and `parquet`) watches a folder and treats each new file as new data. The test decides what is in the folder, and adding a file between waits simulates a later micro-batch. A streaming file source needs an explicit schema, as above.
- **Memory sink.** `format("memory")` keeps the output in driver memory and registers it as a table named by `queryName`, which the test reads with `spark.table(...)`. It supports append and complete output modes (update mode as well, but then each batch's changes arrive as rows, which is harder to read). It is for tests and debugging only: it collects everything to the driver and has no fault tolerance.
- **`processAllAvailable()`.** It blocks until all the data that is available *at the time of the call* has been processed and committed to the sink. It is made for tests; the documentation says not to use it in production code. It returns immediately if nothing new is waiting.
- **Alternative: `trigger(availableNow=True)`.** The query processes everything currently available, in one or more batches, and then stops by itself; `q.awaitTermination()` then returns. This is a cleaner choice for tests that need the whole run to finish (for example a test of end-of-input behaviour), and it matches how many production jobs are scheduled.
- **`foreachBatch` handlers are plain functions** `(df, batch_id)`. Keep the body in a normal function and call it directly in a unit test with a static DataFrame and a batch id. Write that function so that re-running the same batch id produces the same result, which is also what makes it safe on restart (see [fault tolerance](#ft)).

> **Pitfall:** Asserting after `start()` without waiting. The query runs on a background thread, so an assertion straight after `start()` sees an empty table and the test is flaky or always fails. Always call `processAllAvailable()` (or wait for `availableNow` to finish) before reading the sink.

> **Pitfall:** Reusing a checkpoint folder or a `queryName` between tests. A checkpoint remembers which files were processed, so a new test starts with stale offsets; a duplicate query name in the same session raises an error. Use `tmp_path` for the checkpoint and a unique name per test, and stop the query in a `finally` block or a fixture, otherwise a failing assertion leaves a running query that disturbs later tests.

> **Tip:** Never use the real clock in streaming logic. Event-time windows and watermarks depend on the timestamps *in the data*; with explicit timestamps in the test rows, a test can advance the watermark by adding a file with a later event time, and assert that the old window has been emitted (append mode emits a window only after the watermark passes its end; see [event time and watermarks](#eventtime)).

::: deeper
**What `processAllAvailable()` waits for.** It returns once the data available when it was called has been processed and committed. Data that arrives *during* the wait can extend it. With a source that you cannot control (a live Kafka topic), the call may return before records you expect have been produced, or never return when records keep arriving, so tests that use Kafka as input produce a known number of records first and then wait. If it hangs, check `q.exception()` and `q.status`; a query that failed on the background thread surfaces the error on `processAllAvailable()`.

**State and shuffle partitions.** Stateful operators (aggregations, `dropDuplicates`, stream-stream joins) store state in as many partitions as `spark.sql.shuffle.partitions` had when the query first ran, and that number is recorded in the checkpoint. Changing it in a test that reuses a checkpoint has no effect, and it is a classic reason for different behaviour between a test and production. Fresh `tmp_path` checkpoints avoid it.

**Scala `MemoryStream`.** In Scala test code, `MemoryStream[Int]` (in `org.apache.spark.sql.execution.streaming`) lets the test call `addData(1, 2, 3)` and advance one micro-batch at a time, with `testStream` helpers asserting after each batch. Spark's own streaming test suites are built on it. Python projects approximate it with files, as above.

> **Interview:** "How do you test a streaming job without a Kafka cluster?" Model answer: I separate the logic into a function from streaming DataFrame to streaming DataFrame and unit test it on static data first. For the streaming specifics I use a file source in a temporary folder as controlled input, the memory sink with a unique query name, a fresh checkpoint per test, and `processAllAvailable()` to wait. I add files between waits to simulate later batches and move the watermark by putting later event times in the data. I also run an `availableNow` test for the run-to-completion path, and one integration test against a containerised Kafka for the source and sink wiring.
:::

::: check
?? Why must a streaming test call `processAllAvailable()` before asserting?
The query runs on a background thread, so right after `start()` the sink is still empty. `processAllAvailable()` blocks until the currently available input is processed and committed.

?? Why does a streaming test use `tmp_path` for the checkpoint?
The checkpoint stores processed offsets, state and the shuffle partition count. Reusing a folder across tests carries over old progress and state.

?? How can a test advance the watermark without sleeping?
Add a file whose rows carry a later event time. The watermark follows the maximum event time seen in the data, not the wall clock.
:::

::: resources
- Docs: [Structured Streaming Programming Guide](https://spark.apache.org/docs/latest/streaming/index.html) · sinks (including memory), output modes, triggers and `availableNow`
- Docs: [StreamingQuery.processAllAvailable](https://spark.apache.org/docs/latest/api/python/reference/pyspark.ss/api/pyspark.sql.streaming.StreamingQuery.processAllAvailable.html) · semantics and the production warning
- Docs: [Testing PySpark](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · the general unit test layout the streaming tests build on
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · MemorySink, MemoryStream and StreamExecution
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the model whose prefix-consistency makes batch and stream tests comparable
:::

### Data quality checks, property tests and golden files

::: plain
Unit tests check that the recipe is right. They cannot check that today's ingredients are fresh. Data quality checks are the inspector at the loading dock: a few fast rules ("no missing ids, no duplicate ids, amounts are not negative") that run on real data and stop the line when a rule fails. Property tests and golden files sit on the other side: instead of a few hand-picked examples, they check rules that must hold for any input, or compare against an answer a human approved.
:::

**Data quality checks** run in the job, against real data, every run. They answer questions unit tests cannot: did the upstream system send nulls where it never did before, did a join explode the row count, is the table empty because a source was late? A check is a small computation over a DataFrame that returns pass or fail. The cheap way is to compute all metrics in one pass:

```python
def quality_report(df, key):
    r = df.agg(F.count("*").alias("rows"),
               F.count_if(F.col(key).isNull()).alias("null_keys"),
               (F.count("*") - F.count_distinct(key)).alias("dup_keys")).first()
    return r.asDict()          # keys a, None, b -> {'rows': 3, 'null_keys': 1, 'dup_keys': 1}
```

Note that `count_distinct` ignores nulls, so a null key also shows up in `dup_keys` here; decide whether a null key is a validity or a uniqueness failure and test the rule with a null row. One `agg` means one scan, so adding five more metrics costs almost nothing extra. Typical check families:

| Family | Example | Action on failure |
|---|---|---|
| Completeness | row count above a floor, no nulls in required columns | Fail the job |
| Uniqueness | key is unique in the output | Fail the job |
| Validity | amount at least 0, status in an allowed set, dates in range | Quarantine bad rows, alert |
| Consistency | output rows equal input rows after a left join; totals match the source | Fail the job |
| Freshness | `max(event_time)` within the expected lag | Alert |
| Drift | null rate or mean differs strongly from yesterday | Alert |

Decide the *action* per check. A hard failure stops bad data before consumers read it, but a noisy rule that fails weekly teaches everyone to ignore it. Quarantine tables (write failing rows to a `_rejected` table with the reason) keep the pipeline moving while preserving evidence. Libraries such as Deequ (Scala, on Spark), Great Expectations and Soda package these rules with reports; the logic behind them is the aggregation above.

**Schema tests and data contracts.** A **data contract** is an agreed, versioned description of a table or topic: column names, types, nullability, allowed values, freshness and owner. It turns "someone changed a column" from a surprise in a dashboard into a failed build. In practice a contract is a schema file (a `StructType` in code, a JSON or YAML file, an Avro or Protobuf schema in a registry) plus tests: a unit test that `assertSchemaEqual`s each job's output against the contract, and a CI check that rejects a change that removes or retypes a column that a registered consumer uses. Additive changes (a new nullable column) are usually compatible; removing, renaming or narrowing a type is breaking. For Delta and Iceberg tables see the lakehouse chapter of the [data engineering course](index.html#lakehouse), which covers constraints and schema evolution at the storage layer.

**Property-based tests** state a rule that must hold for *every* input and let a generator try many. For a transformation the rules are called invariants: output keys are unique; a filter never increases row count; a dedupe never changes the set of distinct keys; a pivot followed by an unpivot preserves totals. The Python library Hypothesis generates and shrinks inputs automatically (`@given(st.lists(...))`); the same idea works with a seeded random generator, which has the advantage of being reproducible:

```python
import random

def test_latest_per_customer_keeps_one_row_per_key(spark):
    rng = random.Random(42)                                   # fixed seed: failures are reproducible
    for _ in range(5):
        rows = [(f"c{rng.randint(1, 4)}", f"2026-11-{rng.randint(1, 3):02d}", i, "n") for i in range(rng.randint(0, 12))]
        out = latest_per_customer(customers(spark, *rows))
        keys = {r[0] for r in rows}
        assert out.count() == len(keys)                       # one row per distinct key
        assert {r.customer_id for r in out.collect()} == keys # no key lost
```

Each iteration pays Spark's per-job cost, so run tens of examples in unit tests, not thousands. Generated tests find the cases you did not think of (empty input, all rows tied), which is exactly their value.

**Golden-file tests** store a small input and its approved output in the repository (CSV or JSON, a few dozen rows). The test runs the transformation on the input and compares with the file using `assertDataFrameEqual`. They suit complex logic (sessionisation, slowly changing dimensions) where writing expected rows in code is tedious and a reviewer wants to see the data. Rules: keep files tiny, store the schema alongside, regenerate through an explicit command (`--update-golden`) so that a change to the output appears as a reviewed diff in the pull request, never regenerate automatically on failure.

> **Pitfall:** Treating a golden file as proof. It records what the code produced when someone approved it, including any bug they missed. Review the diff of the file as carefully as code, and back it with hand-written tests for the rules that matter most.

> **Tip:** Check counts around joins. The cheapest and most valuable quality rule is "output rows equal input rows" (or the exact expected ratio) around every join that should not change cardinality. It catches duplicate keys on the dimension side, which silently multiply facts.

::: deeper
**Where to run checks.** Three options: inside the job before the final write (fails fast, costs an extra aggregation, and with a transactional table format the failing write is never committed); as a separate task after the write (consumers may have read the data already, unless the write goes to a staging table that is swapped in after the check, the "write-audit-publish" pattern); or continuously on a schedule for freshness and drift. Table formats make write-audit-publish natural with branches or staging snapshots (see the lakehouse chapter).

> **Interview:** "How would you make sure bad data does not reach the dashboards?" Model answer: Layers. Unit tests protect the logic. Contracts protect the interface: a schema test in CI and a registry check fail a breaking change before merge. At run time, the job computes quality metrics in one aggregation (completeness, uniqueness, validity, cardinality around joins), fails hard on the rules that make the data unusable and quarantines rows for softer rules. The job writes to a staging snapshot and publishes only after the checks pass. A scheduled monitor watches freshness and distribution drift and alerts an owner. Every rule has an owner and an action, otherwise it is ignored.
:::

::: check
?? Why compute all quality metrics in a single `agg`?
One aggregation is one scan of the data, so adding metrics costs almost nothing, whereas one query per rule scans the table many times.

?? What is a data contract, and which changes break it?
A versioned description of a dataset's schema and guarantees. Removing, renaming or narrowing the type of a column breaks it; adding a nullable column is normally compatible.

?? What does a property-based test check that a hand-written example does not?
A rule (invariant) that must hold for any input, such as unique keys after dedupe. Generated inputs find edge cases the author did not think of, and a fixed seed or shrinking makes failures reproducible.
:::

::: resources
- Repo: [Deequ](https://github.com/awslabs/deequ) · "unit tests for data": constraint checks computed as Spark aggregations
- Repo: [chispa](https://github.com/MrPowers/chispa) · assertion helpers that suit golden-file comparisons
- Docs: [Hypothesis](https://hypothesis.readthedocs.io/en/latest/) · property-based testing for Python: strategies, shrinking, reproducing failures
- Docs: [pyspark.testing API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.testing.html) · `assertSchemaEqual` for contract tests
- Docs: [Apache Iceberg branching and tagging](https://iceberg.apache.org/docs/latest/branching/) · staging snapshots for write-audit-publish
- Docs: [Delta Lake constraints](https://docs.delta.io/latest/delta-constraints.html) · NOT NULL and CHECK constraints enforced by the table
:::

### Integration tests, Spark Connect and CI

::: plain
Unit tests prove each part works on its own bench. Integration tests plug the parts into the real machine: real file formats, a real catalog, the same Spark version as production. CI is the robot that does both on every change, so nobody has to remember.
:::

An **integration test** runs a whole job, `main` included, against small but realistic data in an environment that mirrors production in the ways that matter: the same Spark and Python versions, the same table format and catalog type, the same connectors. It finds what unit tests cannot: a missing `--packages` jar, a Parquet or Iceberg type mismatch, a partition-overwrite mode that behaves differently on a real table, a serialization error that only appears when work is shipped to separate processes. Practical set-up:

- **Storage.** A temporary folder for Parquet; a Hadoop-type Iceberg or Delta table on local disk; MinIO in a container when the job uses an S3-compatible path.
- **Kafka.** A throwaway broker in a container (Testcontainers, or a KRaft image started by the CI job). Produce a known number of records, run the query with `availableNow`, assert on the output table. One such test checks the connector wiring; do not repeat logic tests here.
- **Data.** A sample of a few thousand rows, anonymised, stored in the repository or a test bucket, chosen to include the awkward cases that caused past incidents.
**Spark Connect locally.** In Spark Connect the client is a thin process that sends a plan over gRPC to a server that runs Spark (see [Spark Connect](#connect)). If production code runs through Connect, tests must too, because the API surface is different. On 4.3.0, with `grpcio`, `pandas` and `pyarrow` installed, `SparkSession.builder.remote("local[2]").getOrCreate()` starts a local server and returns a session from `pyspark.sql.connect.session`. In that session `sparkContext` raises `PySparkAttributeError` and `.rdd` raises `PySparkNotImplementedError`, so RDD code fails at once. A classic and a Connect session cannot live in the same process (the second request fails with `SESSION_ALREADY_EXIST`), so choose the mode per test run:

Make the fixture read an environment variable such as `TEST_CONNECT`: when it is `1`, build the session with `.remote("local[2]")`, otherwise with `.master("local[2]")`, and run the suite once per mode in CI.

`assertDataFrameEqual` works on both kinds of DataFrame. Put code that cannot run on Connect behind a marker (`@pytest.mark.classic_only`) and skip it in the Connect run.

**CI pipeline for a Spark project.** Order checks from cheap to expensive, so that most failures cost seconds:

1. Lint and type checks (`ruff`, `mypy`), no Spark needed.
2. Pure-Python unit tests with no session (UDF bodies, config parsing).
3. Spark unit tests in local mode, as above, with coverage.
4. Contract tests: the output schema of every job against its contract file, and a compatibility check against registered consumers.
5. Integration tests on containers (Kafka, MinIO, catalog), usually on merge to the main branch or nightly.
6. Deploy to staging and run the job on a day of sampled data, compare outputs against the last release (a regression check).

Practical rules: install the *same* `pyspark` version as production (pin it; a matrix of the old and next versions finds upgrade problems before the platform team does), install a matching JDK, cache the pip and Ivy (`spark.jars.packages`) downloads so the suite does not fetch jars on every run, and fail the build when the suite is slow (`--durations`) rather than letting it creep. Orchestration, packaging and deployment of the job itself are the next section.

> **Pitfall:** Testing against a different Spark version than production. A function that exists on the laptop's newer PySpark fails on the cluster, or a bug fixed in 4.x still bites on 3.5. The CI version is part of the contract.

> **Pitfall:** Integration tests that depend on shared, mutable environments (a staging Kafka topic, a shared database). They fail when two builds overlap. Create per-run resources with unique names and tear them down.

::: deeper
**Why Connect needs its own run.** In classic mode the Python client talks to the JVM through Py4J and has full access to internals; in Connect the client builds an unresolved logical plan (protobuf messages) and the server analyses it. Analysis errors therefore appear when the action runs or when the plan is first analysed, not always at the line that built the DataFrame, so a test that expects an error at a specific call can differ between modes. Differences listed in the Connect documentation (no RDD, no `SparkContext`, UDF and dependency shipping differences) are exactly what the second suite run finds.

> **Interview:** "Describe your CI for a Spark data pipeline." Model answer: Fast layers first: lint and types, then local-mode unit tests on pure functions with a shared session and tiny shuffle partitions, then schema contract tests. On merge, integration tests run the full job on a sample dataset with containerised Kafka and S3-compatible storage, using the production Spark version, and a Spark Connect run of the unit suite if we use Connect. A staging run compares output with the previous release on sampled data. Quality checks inside the job and a freshness monitor cover what tests cannot. Builds fail on contract violations, and slow or flaky tests are tracked as bugs.
:::

::: check
?? Why run the unit suite a second time against Spark Connect?
Connect lacks RDDs and `SparkContext` and differs in other API details, so code that passes in classic mode can fail there. A second run finds those differences before deployment.

?? Order these by cost: integration tests on containers, lint, local-mode Spark unit tests. Why?
Lint, then local-mode unit tests, then integration tests. CI should fail fast and cheaply, and run the slow, environment-heavy tests only when the cheap ones pass.

?? Why pin the PySpark version in CI to the production version?
APIs and behaviour change between releases. A test on a different version proves nothing about the cluster.
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · architecture, `remote()` sessions and API differences
- Docs: [Testing PySpark](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · official test examples, including `pyspark.testing`
- Docs: [Testcontainers for Python](https://testcontainers-python.readthedocs.io/en/latest/) · disposable Kafka and MinIO containers for integration tests
- Docs: [Spark submitting applications](https://spark.apache.org/docs/latest/submitting-applications.html) · `--packages` and dependency shipping that integration tests exercise
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/) · server, plan messages and session handling
:::

## Wrap-up

### Cheat sheet

| Need | Use |
|---|---|
| Make a job testable | Pure DataFrame-in, DataFrame-out functions; I/O only in a thin `main` |
| Chain functions | `df.transform(f, args)` |
| Shared session | `@pytest.fixture(scope="session")` in `conftest.py`, `local[2]` |
| Fast test config | `spark.sql.shuffle.partitions=2`, `spark.ui.enabled=false`, session time zone UTC |
| Compare DataFrames | `assertDataFrameEqual` (order ignored, `rtol=1e-05`, `atol=1e-08`) |
| Compare an ordered result | `assertDataFrameEqual(..., checkRowOrder=True)` |
| Compare schemas | `assertSchemaEqual(a, b, ignoreNullable=False)` for strict nullability |
| Build inputs | Builder helper with a DDL schema string, never inferred types |
| Exact multiset diff | `a.exceptAll(b)` and `b.exceptAll(a)` |
| Streaming test | File source in `tmp_path`, `memory` sink, unique `queryName`, `processAllAvailable()` |
| Run to completion | `trigger(availableNow=True)` then `awaitTermination()` |
| Quality metrics | One `agg` with `count_if`, `count_distinct`; fail, quarantine or alert per rule |
| Invariants | Seeded random inputs or Hypothesis; assert unique keys, preserved totals |
| Golden files | Tiny input and approved output, regenerate only by explicit command |
| Connect check | `SparkSession.builder.remote("local[2]")`; no `.rdd`, no `sparkContext` |
| CI order | Lint, pure Python, local Spark, contracts, integration, staging comparison |

### Practice

::: try
**1. Exact decimals.** Write the test for a function `add_total(df)` that adds `total = qty * price` (price is `decimal(10,2)`). Cover a null `qty` and make the comparison exact.
:::
?? A solution to 1
Build input with a DDL schema (`"qty int, price decimal(10,2)"`), include a row with `qty = None`, and write the expected rows by hand, with `total` null for that row. Call `assertDataFrameEqual(add_total(src), expected, rtol=0, atol=0)`: the tolerance applies to decimals as well, so setting it to zero makes money comparisons exact. Add `assertSchemaEqual` for the output type of `total` (qty times a `decimal(10,2)` yields a wider decimal).

::: try
**2. Flaky streaming test.** A teammate's streaming test passes locally and fails randomly in CI with an empty result table. List the likely causes and the fixes.
:::
?? Answer to 2
No wait after `start()` (call `processAllAvailable()`), a shared or reused checkpoint or `queryName`, a query left running by a previous failed test (stop in a fixture), and a timing-based `sleep`. Fix with `tmp_path` checkpoints, unique names, stopping queries in teardown, and waiting on the query rather than on the clock.

::: try
**3. Quality gate.** Write a quality function that fails a dedupe job when the output has duplicate keys, then say what else you would add before publishing a table.
:::
?? A solution to 3
Group by the key, keep groups with `count > 1`, and assert that the result `isEmpty()`, with the first few offending keys in the message.
Before publishing: null-key count, a row-count floor against yesterday, cardinality equal to the input around joins, freshness of `max(event_time)`, and a write to a staging snapshot that is published only when these pass.

::: try
**4. Slow, flaky suite.** Interview task: your team's Spark suite takes 30 minutes and fails randomly twice a week. Describe the plan to fix both problems.
:::
?? Answer to 4
Measure with `--durations`. For time: one session-scoped fixture, `local[2]`, two shuffle partitions, UI off, tiny inputs, one action per test, pure-Python logic tested without a session, then parallel workers with one session each. For flakiness: find non-determinism (ties in `row_number`, clocks, `rand`), shared session state (views, configs), shared checkpoints and sleeps; fix each root cause (tie-breakers, injected values, unique names, `processAllAvailable`) and track any quarantined test as a bug with an owner.

### What comes next

Testing proves a job's logic. The next section, [Code organization, CI/CD and orchestration](#codeorg), covers how to package that code, structure the repository, deploy it through a pipeline and schedule it, which is where these tests run on every change.
