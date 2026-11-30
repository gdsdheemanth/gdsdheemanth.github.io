This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Make code testable first

::: plain
The single biggest testing improvement is structural: separate **I/O** (reading and writing tables) from **transformations** (DataFrame in, DataFrame out). Pure transformations can be tested with tiny hand-built DataFrames in milliseconds of logic; the job's entry point just wires them together.
:::

```python
# transforms.py
from pyspark.sql import DataFrame, functions as F, Window as W

def latest_per_customer(df: DataFrame) -> DataFrame:
    w = W.partitionBy("customer_id").orderBy(F.desc("updated_at"), F.desc("change_id"))
    return df.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")

# job.py
def main(spark, day):
    src = spark.table("bronze.customers").filter(F.col("day") == day)
    latest_per_customer(src).write.mode("overwrite").saveAsTable("silver.customers")
```

### A shared SparkSession fixture

Starting Spark takes seconds, so create one session per test run:

```python
# conftest.py
import pytest
from pyspark.sql import SparkSession

@pytest.fixture(scope="session")
def spark():
    s = (SparkSession.builder.master("local[2]")
         .config("spark.sql.shuffle.partitions", "2")      # tiny data, few partitions
         .config("spark.sql.session.timeZone", "UTC")
         .getOrCreate())
    yield s
    s.stop()
```

### Assertions with readable diffs

`pyspark.testing` (Spark 3.5+) compares DataFrames and schemas with clear error messages:

```python
from pyspark.testing import assertDataFrameEqual, assertSchemaEqual
from transforms import latest_per_customer

def test_latest_per_customer(spark):
    src = spark.createDataFrame([
        ("c1", "2026-11-01", 1, "old"), ("c1", "2026-11-02", 2, "new"), ("c2", "2026-11-01", 3, "only"),
    ], "customer_id string, updated_at string, change_id int, name string")
    expected = spark.createDataFrame([
        ("c1", "2026-11-02", 2, "new"), ("c2", "2026-11-01", 3, "only"),
    ], src.schema)
    assertDataFrameEqual(latest_per_customer(src), expected)    # row order ignored by default
```

`assertDataFrameEqual` ignores row order by default and supports tolerances for floating-point columns (`rtol`, `atol`). The **chispa** library offers similar helpers for older Spark versions.

### What to test

- **Edge cases**: nulls in keys, empty inputs, duplicates, ties in ordering, time-zone boundaries, very long strings, unexpected enum values.
- **Schema contracts**: the output schema your consumers depend on (`assertSchemaEqual`).
- **Invariants** (property-style tests): output has no duplicate keys, row counts never increase after a filter, totals are preserved by a pivot and unpivot.
- **Golden files**: for complex transformations, a small stored input and expected output reviewed by a human.

### Testing streaming logic

Use a memory source and sink so tests run deterministically:

```python
def test_dedup_stream(spark, tmp_path):
    inp = tmp_path / "in"
    spark.createDataFrame([("e1", 1), ("e1", 1), ("e2", 5)], "event_id string, amount int") \
         .write.json(str(inp))                                     # controlled input files
    src = spark.readStream.schema("event_id string, amount int").json(str(inp))
    q = (src.dropDuplicates(["event_id"])
           .writeStream.format("memory").queryName("dedup_out").outputMode("append")
           .option("checkpointLocation", str(tmp_path / "chk")).start())
    q.processAllAvailable()        # block until all available input is processed
    assert sorted(r.event_id for r in spark.table("dedup_out").collect()) == ["e1", "e2"]
    q.stop()
```

Writing test files (or table versions) to a temporary directory and reading them as a stream means each test knows exactly which rows arrive; add more files between `processAllAvailable()` calls to simulate later batches. In Scala, `MemoryStream` lets you add batches programmatically.

### Integration tests and CI

- Run unit tests on every commit in CI with local mode.
- Run integration tests on small, realistic sample data in a real (or containerized) environment: real catalogs, real file formats, the same Spark version as production.
- If production uses **Spark Connect**, run tests against a local Connect server too; some APIs (RDDs, SparkContext) are unavailable there.
- Add **data contracts and schema checks** so a breaking schema change fails the build, not the dashboard.

### Check yourself

::: check
?? What code structure makes Spark jobs easy to test?
Separating I/O from pure DataFrame-in, DataFrame-out transformation functions.

?? Why use a session-scoped SparkSession fixture?
Starting Spark is slow; one shared session keeps the test suite fast.

?? What does `assertDataFrameEqual` do about row order and floats?
It ignores row order by default and accepts relative and absolute tolerances for floating-point comparisons.

?? How do you test a streaming query deterministically?
Feed controlled input (files, table versions, or MemoryStream in Scala), write to a memory sink, call processAllAvailable(), then assert on the result table.

?? Name three edge cases every transformation test suite should include.
Null keys, empty input, duplicates and ties in ordering (also time-zone boundaries).
:::

## Topics

The essentials of this area, one topic at a time.

### Structuring code as pure DataFrame-in, DataFrame-out functions

Functions without I/O are easy to test with small hand-built DataFrames.

### pytest fixtures for a shared local `SparkSession`

Create one session per test session (scope `session`) because starting Spark is slow.

### `pyspark.testing.assertDataFrameEqual` and `assertSchemaEqual` (3.5+)

Built-in assertions with readable diffs and options for row order and float tolerance.

### chispa for readable DataFrame diffs

A popular library for DataFrame equality checks in tests.

### Testing streaming logic with memory sources/sinks and `processAllAvailable`

Feed a MemoryStream, call `processAllAvailable()`, then assert on the memory sink table.

### Testing with Spark Connect locally

Run tests against a local Connect server to catch Connect-only incompatibilities.

### Property-based and golden-file tests for transformations

Generate random inputs to check invariants, or compare against stored expected outputs.

### Data contracts and schema tests in CI

Fail the build when a schema change breaks downstream expectations.
