This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why types matter more than they seem

::: plain
Most data bugs in production are type bugs: a timestamp interpreted in the wrong time zone, a decimal that overflowed, an id inferred as a floating-point number, or a string that failed to parse and silently became null. Spark 4 made many of these failures loud by turning on **ANSI mode** by default, so knowing the type system is now part of keeping jobs running.
:::



### Numbers

- `INT`, `BIGINT` and friends overflow. Under ANSI mode an overflow raises `ARITHMETIC_OVERFLOW` instead of silently wrapping around.
- `DOUBLE` and `FLOAT` are binary floating point: `0.1 + 0.2` is not exactly `0.3`, and summing doubles in a different order (which happens when partitions change) can give slightly different totals. Never use them for money.
- `DECIMAL(p, s)` stores exact values with up to 38 digits. Multiplying or dividing decimals increases the required precision; if it would exceed 38 digits Spark reduces scale or, under ANSI rules, may fail.

### Dates, timestamps and time zones

| Type | What it stores | Displayed as |
|---|---|---|
| `DATE` | A calendar day | `2026-11-13` |
| `TIMESTAMP` (LTZ) | An instant, internally UTC microseconds | Converted to `spark.sql.session.timeZone` |
| `TIMESTAMP_NTZ` (3.4+) | A wall-clock date-time with no zone | Exactly as stored |
| `TIME(p)` (4.1+) | A time of day; nanosecond precision from 4.3 | `14:30:00` |

The classic bug: a string like `"2026-11-13 10:00:00"` with no zone is parsed using the **session time zone**. If one job runs with `UTC` and another with `America/Los_Angeles`, the same string becomes two different instants. Set `spark.sql.session.timeZone` explicitly (usually `UTC`) for every job.

```python
spark.conf.set("spark.sql.session.timeZone", "UTC")
df = df.withColumn("ts", F.to_timestamp("ts_str", "yyyy-MM-dd HH:mm:ss"))
df = df.withColumn("local", F.from_utc_timestamp("ts", "Asia/Kolkata"))
```

### Complex types

Spark handles nested data natively, so you rarely need to flatten everything.

```python
events = spark.createDataFrame(
    [(1, ["a", "b"], {"os": "ios"}, ("Pune", "IN"))],
    "id INT, tags ARRAY<STRING>, attrs MAP<STRING,STRING>, city STRUCT<name:STRING, cc:STRING>")
events.select("id", F.explode("tags").alias("tag"),
              F.col("attrs")["os"].alias("os"),
              "city.name").show()
```

**Higher-order functions** process array elements inside the JVM without exploding and regrouping:

```python
df.select(
  F.transform("prices", lambda p: p * 1.18).alias("with_tax"),
  F.filter("items", lambda i: i["qty"] > 0).alias("in_stock"),
  F.aggregate("prices", F.lit(0.0), lambda acc, p: acc + p).alias("total"),
  F.exists("tags", lambda t: t == "vip").alias("is_vip"))
```

These are much faster than a Python UDF over the array, because the work stays in generated JVM code.

### Semi-structured data: JSON and VARIANT

JSON in a string column can be parsed with `from_json` and an explicit schema, which gives typed columns and pushes nothing unnecessary. `get_json_object(col, '$.a.b')` extracts one path as a string, but parses the whole JSON string every time you call it.

The **VARIANT** type (Spark 4.0, GA in 4.1) stores semi-structured values in an efficient binary encoding, so you parse once on ingest and then query paths cheaply:

```sql
CREATE TABLE raw_events (id BIGINT, payload VARIANT) USING delta;
INSERT INTO raw_events SELECT id, parse_json(json_str) FROM landing;
SELECT payload:device.os::string AS os, count(*) FROM raw_events GROUP BY 1;
```

Spark 4.1 adds **shredding** (storing frequently used fields as separate typed columns underneath) for faster reads, and 4.3 adds functions such as `variant_set` and `variant_insert` to modify variant values.

### Collations

Since 4.0, a string column can carry a **collation** that defines how it compares. With `UTF8_LCASE`, `'Delhi' = 'DELHI'` is true, and grouping or joining on the column ignores case, without wrapping every use in `lower()` (which also blocks some optimizations).

### The built-in function library

Before writing any UDF, search the built-in functions. There are hundreds, covering strings (`regexp_extract`, `split`, `concat_ws`), dates (`date_trunc`, `datediff`, `months_between`, `date_format`), collections (`array_distinct`, `arrays_zip`, `map_from_entries`, `element_at`), JSON, hashing, and approximate statistics (`approx_count_distinct`, `percentile_approx`, HLL, KLL and Theta sketches, `approx_top_k`). Built-ins run in generated JVM code and are optimizer-friendly; a UDF is neither.

### ANSI mode and safe functions

With `spark.sql.ansi.enabled=true` (the default since 4.0):

```python
spark.sql("SELECT CAST('12a' AS INT)")   # fails: [CAST_INVALID_INPUT]
spark.sql("SELECT 10 / 0")               # fails: [DIVIDE_BY_ZERO]
spark.sql("SELECT try_cast('12a' AS INT), try_divide(10, 0)")   # both return NULL
```

The right migration strategy for Spark 3 jobs is not to turn ANSI off, but to find each failure, decide whether the bad data should be cleaned, quarantined or nulled, and use `try_*` functions where null is the correct answer. Silent nulls were hiding data quality problems all along.

> **Interview:** "What broke when you upgraded to Spark 4?" A strong answer mentions ANSI mode turning silent nulls into errors, how you found the affected expressions (error conditions name them), and how you fixed them with explicit cleaning or `try_*` functions.

### Check yourself

::: check
?? A job parses `"2026-03-08 02:30:00"` and different clusters produce different results. Why?
Strings without a zone are parsed in the session time zone, which differs between clusters (and that local time may not even exist on a daylight-saving transition day). Set `spark.sql.session.timeZone` explicitly.

?? When would you use `TIMESTAMP_NTZ` instead of `TIMESTAMP`?
When the value is a wall-clock time that must not shift with time zones, for example a store's local opening time or a date-time copied from a source system without zone information.

?? Why are higher-order functions faster than a Python UDF on arrays?
They run inside the JVM with code generation and no serialization to Python, and the optimizer understands them.

?? What problem does VARIANT solve compared with storing JSON strings?
It stores parsed semi-structured data in a binary form, so queries do not re-parse JSON text on every access, and it supports shredding for faster reads.

?? After upgrading to Spark 4 a job fails with `CAST_INVALID_INPUT`. What do you do?
Find the expression named in the error, inspect the bad values, then either clean or quarantine them, or use `try_cast` where null is acceptable. Disabling ANSI is only a temporary fallback.
:::

## Types

The essentials of this area, one topic at a time.

### Numeric types, `DecimalType` precision and scale, overflow behaviour

Integers overflow and, under ANSI mode, raise errors. `DecimalType(p, s)` holds exact values up to 38 digits; arithmetic can widen precision and fail if it would exceed 38.

### `DateType`, `TimestampType` (LTZ) vs `TimestampNTZType`; session time zone

`TIMESTAMP` (LTZ) stores an instant in UTC and displays it in `spark.sql.session.timeZone`. `TIMESTAMP_NTZ` (3.4+) stores a wall-clock time with no zone. Mixing them is a top source of off-by-hours bugs.

### `TIME` type (4.1+, nanosecond precision in 4.3) and nanosecond timestamp preview (4.3)

`TIME(p)` holds a time of day without a date. Spark 4.3 extends it to nanoseconds and previews nanosecond-precision timestamp types.

### `ArrayType`, `MapType`, `StructType`, nested schemas

Complex types let you keep nested JSON-like data without flattening. Access nested fields with dot notation and use `explode` or higher-order functions for arrays.

### `VARIANT` type for semi-structured data (4.0, GA in 4.1) and `variant_get`, `:` path syntax, `variant_set`/`variant_insert` (4.3)

VARIANT stores semi-structured data in an efficient binary encoding so you do not have to parse JSON strings on every query. Spark 4.1 adds shredding for faster reads.

### String collations (4.0+): case- and accent-insensitive comparison

Columns can declare a collation such as `UTF8_LCASE` so comparisons, grouping and joins ignore case without wrapping columns in `lower()`.

### Geospatial `GEOMETRY` / `GEOGRAPHY` types and `ST_*` functions (4.2)

Native spatial types with WKB/WKT conversion and standard spatial functions.

### Interval types (year-month, day-time)

ANSI interval types (3.2+) represent durations precisely, for example `INTERVAL '2' DAY`.

## Function library

The essentials of this area, one topic at a time.

### String functions: `substring`, `regexp_extract`, `regexp_replace`, `split`, `concat_ws`, `trim`, `lpad`, `format_string`, `try_*` variants

Cover parsing and cleaning without UDFs. Note that SQL `substring` is 1-indexed.

### Null handling: `coalesce`, `nvl`, `nullif`, `isNull`, `nanvl`; null vs NaN

`coalesce` returns the first non-null argument. NaN is a float value, not null: `nanvl` replaces NaN, and Spark treats NaN as equal to NaN in grouping and joins.

### Conditionals: `when` / `otherwise` and SQL `CASE WHEN`

Evaluated top to bottom; without `otherwise`, unmatched rows get null.

### Core date functions: `to_date`, `date_format`, `date_add`, `datediff`, `months_between`, `last_day`, `unix_timestamp`, `from_unixtime`, `current_timestamp`

Learn the pattern letters (`yyyy-MM-dd HH:mm:ss`). Under ANSI mode an unparseable date raises an error; use `try_to_timestamp` to get null instead.

### Collection basics: `size`, `element_at`, `slice`, `array_sort` / `sort_array`, `map_keys`, `map_values`

`element_at` is 1-indexed for arrays and works with keys for maps.

### Date/time: `date_trunc`, `window`, `to_timestamp`, `from_utc_timestamp`, `time_bucket` (4.2)

`date_trunc('hour', ts)` buckets timestamps; `window(ts, '10 minutes')` creates tumbling or sliding windows; `time_bucket` buckets by an arbitrary interval.

### JSON: `from_json`, `to_json`, `get_json_object`, `json_tuple`, `schema_of_json`, `JSON_TABLE` (4.3)

`from_json` with an explicit schema is the fast, typed way to parse JSON columns. `get_json_object` extracts one path as a string.

### Higher-order functions: `transform`, `filter`, `exists`, `aggregate`, `zip_with`, `map_filter`

Operate on array and map elements inside the JVM with lambdas, avoiding explode-then-regroup and Python UDFs.

### Array/map functions: `array_contains`, `array_distinct`, `flatten`, `map_from_entries`, `arrays_zip`

A large library for nested data; check it before writing a UDF.

### Sketches and approximations: `approx_count_distinct`, `percentile_approx`, HLL, KLL, Theta, `approx_top_k`

Approximate answers with bounded error and far less memory than exact distinct counts or percentiles. HLL sketches (3.5) can be stored and merged later for rolling distinct counts.

### `try_cast`, `try_divide`, `try_to_number` for safe ANSI-mode code

Return null instead of raising an error on bad input, so you can keep ANSI mode on and still handle dirty data explicitly.

### Generators: `explode`, `explode_outer`, `posexplode`, `inline`, `stack`, `json_tuple`, `LATERAL VIEW`

Generators turn one row into many and appear as a `Generate` operator in the plan. `explode` drops rows whose array is null or empty, `explode_outer` keeps them with a null; `posexplode` adds the position; `inline` expands an array of structs into columns; `stack(n, ...)` turns columns into rows (unpivot); `LATERAL VIEW` is the Hive SQL syntax for the same thing.

## ANSI SQL mode (default since 4.0)

The essentials of this area, one topic at a time.

### What changes: overflow, invalid cast and divide-by-zero raise errors instead of returning null

With `spark.sql.ansi.enabled=true` (default from 4.0), Spark follows the SQL standard and fails loudly instead of silently producing nulls or wrapped numbers.

### Error conditions you will see: `CAST_INVALID_INPUT`, `DIVIDE_BY_ZERO`, `ARITHMETIC_OVERFLOW`

Each error has a named condition and SQLSTATE, and the message points to the failing expression.

### Migrating 3.x jobs: `spark.sql.ansi.enabled`, `try_*` functions

Run the job with ANSI on in a test environment, fix each failure with `try_*` or explicit cleaning, and only disable ANSI as a temporary fallback.

### Store assignment policy and implicit type coercion rules

When inserting, ANSI store assignment refuses unsafe conversions such as string to int. ANSI mode also changes implicit casts in comparisons and arithmetic.
