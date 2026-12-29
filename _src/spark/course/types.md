This section is for engineers who already write DataFrame jobs and now need the type system and the built-in function library to be second nature, because that is where most silent data bugs live. It assumes [DataFrame API essentials](#df) (columns, expressions, `select`, `withColumn`, how the Catalyst optimizer treats built-in expressions versus opaque Python code). Joins come next in [Joins: semantics and API](#joins), and they lean on what you learn here: a join on a column of the wrong type is a type bug first and a performance bug second.

**What you will be able to do afterwards**

- Choose the right numeric, decimal, date and timestamp type for a column, predict what a `DECIMAL` multiplication returns, and explain why `TIMESTAMP` and `TIMESTAMP_NTZ` behave differently when two clusters disagree about the session time zone.
- Model nested data with `ARRAY`, `MAP`, `STRUCT` and `VARIANT`, and decide between a typed schema with `from_json` and a `VARIANT` column.
- Reach for the right built-in function (string, null, date, collection, JSON, higher-order, generator, sketch) before writing a UDF, and say why that is faster.
- Run on Spark 4 with ANSI mode on, read the error conditions it raises (`CAST_INVALID_INPUT`, `DIVIDE_BY_ZERO`, `ARITHMETIC_OVERFLOW`), and migrate a Spark 3 job without switching ANSI off.

**The mental model.** Every column has one static type, decided at analysis time, and every expression has rules for what it returns and what it does when input does not fit. Those rules are the contract. Before Spark 4 the contract for bad input was "return NULL and carry on"; from 4.0 it is "raise an error", and the `try_*` functions are the explicit way to say "NULL is fine here". Built-in functions are expressions in the Catalyst tree: the optimizer can push them down, fold constants and compile them into one generated Java method. A Python UDF is an opaque box. So the skill is knowing the library well enough that you rarely need the box.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The type system

Types decide three things at once: how many bytes a value takes, what operations are legal, and what happens at the edges (overflow, precision loss, time zone shifts, malformed text). The first topic covers numbers, the second covers time, and the third covers nested and semi-structured values together with the newer string and spatial types.

The common thread is that Spark types come from the SQL standard family, not from Python or Java. A Python `int` is unbounded; a Spark `INT` is 32 bits. A Python `datetime` without tzinfo is "naive"; a Spark `TIMESTAMP` is always an instant. When data crosses from Python into a DataFrame, Spark picks a type for it, and that pick is where the surprises begin.

### Numbers, decimals and overflow

::: plain
Integers are like a car odometer with a fixed number of wheels: after 999999 it rolls over to 000000, unless the dashboard is wired to shout. Doubles are like measuring with a ruler marked in binary fractions: close enough for a table, wrong by a hair for a bill. Decimals are like counting cents in a till: exact, but the till has a fixed number of slots.
:::

**The integer family.** `TINYINT` (1 byte), `SMALLINT` (2), `INT` (4), `BIGINT` (8), all signed. `INT` tops out at 2,147,483,647. A literal such as `3000000000` is parsed as `BIGINT` automatically. Under ANSI mode (the default since 4.0) arithmetic that overflows its type raises `ARITHMETIC_OVERFLOW`; before, it silently wrapped to a negative number. Casts that lose range raise `CAST_OVERFLOW`. `sum` over `INT` returns `BIGINT`, and `sum` over `BIGINT` can still overflow and raise.

**Floating point.** `FLOAT` (32 bit) and `DOUBLE` (64 bit) follow IEEE 754. `0.1D + 0.2D` is `0.30000000000000004`. Two consequences matter in distributed jobs. First, addition is not associative, so a sum computed with a different partition layout or a different shuffle fetch order can differ in the last digits; reruns do not reproduce bit for bit. Second, `NaN` is a value, not a null: Spark deliberately treats `NaN = NaN` as true and orders `NaN` above every other number, so grouping, joining and sorting on doubles are well defined. Never store money in a double.

**Decimals.** `DECIMAL(p, s)` has `p` total digits (at most 38) and `s` digits after the point; it is stored as an exact unscaled integer plus the scale. A bare decimal literal such as `0.1` is typed `DECIMAL(1,1)`, which is why `0.1 + 0.2` in SQL gives exactly `0.3` while `0.1D + 0.2D` does not. Arithmetic widens the result type by fixed rules (the `DecimalPrecision` analyzer rule): for multiplication the result is roughly `DECIMAL(p1 + p2 + 1, s1 + s2)`, and for division the scale grows to keep at least six fractional digits.

```sql
SELECT typeof(CAST(1 AS DECIMAL(10,2)) * CAST(1 AS DECIMAL(10,2))),   -- decimal(21,4)
       typeof(CAST(1 AS DECIMAL(10,2)) / CAST(3 AS DECIMAL(10,2))),   -- decimal(23,13)
       CAST(1 AS DECIMAL(38,10)) * CAST(1 AS DECIMAL(38,10));         -- 1.000000 (type decimal(38,6))
```

The last line shows the cap in action. The exact product would need `DECIMAL(77,20)`, which does not exist, so Spark cuts the scale from 20 to 6 (the setting `spark.sql.decimalOperations.allowPrecisionLoss`, true by default, controls this trade) rather than fail. A value that cannot fit at all, such as `CAST(100000 AS DECIMAL(5,0))`, raises `NUMERIC_VALUE_OUT_OF_RANGE` under ANSI mode and returns NULL with ANSI off.

**Choosing.** Counts, ids and surrogate keys: `BIGINT`. Measurements and ratios where tiny error is fine (sensor values, model scores): `DOUBLE`. Money and anything that must reconcile with a ledger: `DECIMAL(18,2)` or similar, sized with headroom for the sums you will compute. Do not let ids become doubles: an id column that passes through `DOUBLE` anywhere (for example a pandas DataFrame with missing ids, which turns the column into `float64`) loses the low digits of any id above 2^53.

> **Pitfall:** `DECIMAL` columns that grow through chained multiplications and divisions end up as odd types like `decimal(38,6)`. If a downstream table has `DECIMAL(18,2)`, cast the result back explicitly and round deliberately; do not rely on the store assignment to do it for you.

::: deeper
**Where the rules live.** Result types come from the `DecimalPrecision` rule in Catalyst's analyzer; the arithmetic itself is `Decimal` in `org.apache.spark.sql.types`, which keeps values up to 18 digits in a plain `long` (fast path) and falls back to `BigDecimal` above that. That is a real performance cliff: `DECIMAL(18,2)` aggregates much faster than `DECIMAL(38,10)`. Tungsten stores small decimals as a fixed-width long in `UnsafeRow`, larger ones as a variable-length byte array.

**Overflow inside aggregates.** `sum` and `avg` over decimals widen their buffer by 10 digits (up to 38). In ANSI mode a `sum` that exceeds the buffer raises; with ANSI off it returns NULL for that group, which looks like missing data. In 4.x the integer-typed `sum` raises `ARITHMETIC_OVERFLOW` for `BIGINT` overflow; `try_sum` and `try_avg` return NULL instead.

> **Interview:** "Why is `sum` over doubles not reproducible, and how would you make a financial total deterministic?" Model answer: floating-point addition is not associative, and Spark adds partial sums per partition then merges them, so a change in partition count, input split sizes or task completion order changes the grouping of additions and therefore the low bits. For money use `DECIMAL`, whose addition is exact and associative within its range. If you must sum doubles, round to a fixed scale at the end and compare with tolerance, or cast to decimal before aggregating.
:::

::: check
?? `SELECT 2147483647 + 1` returns -2147483648 on one cluster and fails on another. Why?
The first runs with ANSI mode off (Spark 3 default), where integer overflow wraps silently; the second has ANSI on (Spark 4 default) and raises `ARITHMETIC_OVERFLOW`. Use `try_add` where NULL is the intended answer.

?? Why does `SELECT 0.1 + 0.2` print `0.3` but `SELECT 0.1D + 0.2D` print `0.30000000000000004`?
Plain decimal literals are `DECIMAL`, which is exact. The `D` suffix makes them `DOUBLE`, which is binary floating point.

?? What type does `DECIMAL(38,10) * DECIMAL(38,10)` return and what is lost?
`DECIMAL(38,6)`. The exact scale would be 20 but the precision is capped at 38, so Spark reduces the scale to a minimum of 6 and rounds.
:::

::: resources
- Docs: [Data types](https://spark.apache.org/docs/latest/sql-ref-datatypes.html) · the type reference with ranges and the Python, Scala and Java mappings
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · overflow and cast behaviour under ANSI mode
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · every function with examples
- Repo: [Decimal.scala](https://github.com/apache/spark/blob/master/sql/api/src/main/scala/org/apache/spark/sql/types/Decimal.scala) · the long-or-BigDecimal implementation
- Docs: [Error conditions](https://spark.apache.org/docs/latest/sql-error-conditions.html) · every named error with its SQLSTATE
:::

### Dates, timestamps, time zones and intervals

::: plain
A `DATE` is a square on a wall calendar. A `TIMESTAMP` is a moment in time, like the instant a rocket lifts off, which every country writes down differently on its local clock. A `TIMESTAMP_NTZ` is the time you read on a clock in the room, with no idea which country the room is in. Most bugs come from treating a clock reading as a moment, or the reverse.
:::

**The four types.** `DATE` is a calendar day (days since 1970-01-01, stored as an `INT`). `TIMESTAMP`, also written `TIMESTAMP_LTZ` (local time zone), is an instant: internally a `LONG` of microseconds since the UTC epoch, with no zone attached. When it is displayed, parsed from text or truncated to a day, Spark applies the **session time zone**, `spark.sql.session.timeZone`, which defaults to the JVM's zone (and can be set per session). `TIMESTAMP_NTZ` (3.4+) is a wall-clock date and time stored as written with no zone, and it never shifts. `TIME(p)` (4.1+) is a time of day with no date, with precision `p` up to 6 digits in 4.1 and 9 (nanoseconds) in 4.3. The config `spark.sql.timestampType` (default `TIMESTAMP_LTZ`) decides what a bare `TIMESTAMP` means in DDL and casts.

**The bug everyone meets.** A string such as `2026-11-13 10:00:00` carries no zone. Cast to `TIMESTAMP` it is *interpreted* in the session zone, so it becomes a different instant per session. Run that string under three zones and compare `unix_timestamp`:

```text
session UTC            -> 1794564000
session Asia/Kolkata   -> 1794544200   (5.5 hours earlier instant)
session America/LA     -> 1794592800   (8 hours later instant)
TIMESTAMP_NTZ          -> stored as 10:00, never moves
```

[[fig:types_time]]

The data on disk is "correct" in each case; the *instants* differ. Parquet written with one session zone and read with another looks fine until a join on timestamps finds nothing. The fix is policy, not code: set `spark.sql.session.timeZone` to `UTC` in every job and in the cluster defaults, store event times as `TIMESTAMP`, and convert to a local zone only at the edge with `from_utc_timestamp(ts, 'Asia/Kolkata')` (and back with `to_utc_timestamp`). Note that `from_utc_timestamp` takes an instant and returns a value whose *displayed* wall clock is the local time, so its result is only meaningful for display or for bucketing by local day.

**When NTZ is the right type.** A store's opening time, a schedule entry "daily at 09:00 local", or data copied from a source system that had no zone. These are wall-clock facts: shifting them with the session zone would be wrong. `localtimestamp()` returns `TIMESTAMP_NTZ`; `current_timestamp()` returns `TIMESTAMP`.

**Daylight saving.** A local time may not exist (clocks jump forward from 02:00 to 03:00) or may exist twice (clocks fall back). Casting `2026-03-08 02:30:00` in `America/Los_Angeles` does not fail; Spark resolves the gap by moving forward to 03:30. Storing instants in UTC avoids the problem; storing local wall-clock strings does not.

**Intervals.** ANSI interval types (3.2+) are two separate families, as in the standard: year-month (`INTERVAL YEAR TO MONTH`) and day-time (`INTERVAL DAY TO SECOND`). `DATE '2026-01-02' - DATE '2026-01-01'` returns an `interval day`, and `DATE '2026-01-31' + INTERVAL '1' MONTH` returns `2026-02-28` (month arithmetic clamps to the last valid day). The older `CalendarIntervalType` mixes months, days and microseconds and cannot be stored in tables; use it only inside expressions such as `make_interval`.

**Pattern letters.** Parsing and formatting use `yyyy-MM-dd HH:mm:ss` style patterns, documented under datetime patterns: `yyyy` year, `MM` month (`mm` is minutes, a classic typo), `dd` day, `HH` 24-hour, `hh` 12-hour, `SSS` fraction, `XXX` offset. Since 3.0 Spark uses `java.time` and a strict parser, so an unparseable string raises `CANNOT_PARSE_TIMESTAMP` under ANSI mode; `try_to_timestamp` and `try_to_date` return NULL instead.

> **Tip:** Keep a shared helper that every job calls first, setting `spark.sql.session.timeZone` and `spark.sql.ansi.enabled` explicitly, so a cluster default can never change the meaning of your data.

::: deeper
**Internals.** `TimestampType` is a `Long` of microseconds; conversions between instants and local fields go through `DateTimeUtils` and `java.time.ZoneId` with a cached rules lookup. `date_trunc('day', ts)` truncates in the session zone, so the same instants bucket into different days under different zones; that is the number-one cause of "daily totals changed when we moved clusters".

**Parquet.** `spark.sql.parquet.outputTimestampType` defaults to `INT96`, a legacy non-standard type; prefer `TIMESTAMP_MICROS` for new tables so other engines (Trino, DuckDB) read the instants correctly. For `TIMESTAMP_NTZ`, Parquet uses `isAdjustedToUTC=false`, which is how the reader tells wall-clock from instant. Iceberg (`timestamp` and `timestamptz`) and Delta (`timestamp` and `timestamp_ntz`) keep the same distinction; see the lakehouse notes in [the Data Engineering course](index.html#lakehouse).

**Version notes.** `TIMESTAMP_NTZ` arrived in 3.4. `TIME` landed in 4.1 with microsecond precision and reached nanoseconds in 4.3, with companion types for nanosecond timestamps previewed in 4.3. The nanosecond timestamp types are a preview feature behind `spark.sql.timestampNanosTypes.enabled` (see the data types page), and support for TIME in individual functions is still being extended release by release (for example `time_bucket` and `width_bucket` gained TIME or nanosecond support in 4.4 according to their JIRA tickets), so check the release notes and config flags of your exact version before relying on them.

**Windows and bucketing (4.2).** `window(ts, '10 minutes')` creates tumbling or sliding groups and is the basis of streaming event-time windows. `time_bucket(INTERVAL '15' MINUTE, ts)` (4.2) buckets by any interval, with an optional origin; for a value at 10:47:12 and a 15 minute interval the bucket starts at `2026-11-13 10:45:00`.

> **Interview:** "Your daily revenue report changed after a cluster migration. Why?" Model answer: the old cluster's JVM zone differed from the new one's, so `to_date(ts)` or `date_trunc('day', ts)` cut days at different instants. Event times should be `TIMESTAMP` in UTC; business-day bucketing should be an explicit conversion with `from_utc_timestamp(ts, tz)` before truncating, and the session zone should be pinned in job config so it cannot drift.
:::

::: check
?? What is the physical difference between `TIMESTAMP` and `TIMESTAMP_NTZ`?
`TIMESTAMP` is an instant (UTC microseconds) displayed and parsed in the session zone. `TIMESTAMP_NTZ` is a wall-clock value with no zone that never shifts.

?? What does `from_utc_timestamp(ts, 'Asia/Kolkata')` do to `10:00 UTC`?
Returns a timestamp whose displayed wall clock is 15:30. It shifts the value by the zone offset, which is why it is for display or local-day bucketing, not for storage.

?? Why is `yyyy-mm-dd` a bug?
`mm` means minutes. Months are `MM`.
:::

::: resources
- Docs: [Datetime patterns](https://spark.apache.org/docs/latest/sql-ref-datetime-pattern.html) · every pattern letter for parsing and formatting
- Docs: [Data types](https://spark.apache.org/docs/latest/sql-ref-datatypes.html) · DATE, TIMESTAMP, TIMESTAMP_NTZ and interval definitions
- Docs: [Spark SQL reference: functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `date_trunc`, `from_utc_timestamp`, `time_bucket`
- Repo: [DateTimeUtils.scala](https://github.com/apache/spark/blob/master/sql/api/src/main/scala/org/apache/spark/sql/catalyst/util/SparkDateTimeUtils.scala) · microsecond and zone conversions
:::

### Nested and semi-structured data: arrays, maps, structs, VARIANT, collations

::: plain
A flat table is a spreadsheet. Nested types are a spreadsheet where a cell can hold a small list, a small dictionary or a small form with named fields. `VARIANT` is a sealed envelope that can hold any of those, opened cheaply when you need one page. A collation is the rule for how a librarian alphabetises: does "Delhi" sit next to "DELHI", does "resume" sit next to "résumé"?
:::

**The three nested types.** `ARRAY<T>` is an ordered list of one element type. `MAP<K,V>` is a set of key-value pairs with one key type and one value type (keys cannot be NULL and, by default, cannot be non-binary-collated strings: see `spark.sql.collation.allowInMapKeys`, default false). `STRUCT<a:T1, b:T2>` is a record with named, typed fields. They nest to any depth, and Parquet, ORC and Iceberg store them natively as repeated and group columns, so you do not have to flatten to keep column pruning. Access: `col.field` or `col['field']` for a struct, `col[0]` (0-based) or `element_at(col, 1)` (1-based) for an array, `col['key']` or `element_at(col, 'key')` for a map.

The index rules are a classic trap, and they changed with ANSI. Array subscripts `arr[i]` are 0-based and `element_at` is 1-based with negative indexes from the end. Out of range, under ANSI mode, `arr[5]` raises `INVALID_ARRAY_INDEX` and `element_at` raises `INVALID_ARRAY_INDEX_IN_ELEMENT_AT`; `try_element_at(arr, 5)` and `get(arr, 5)` return NULL. A *missing map key* still returns NULL for `map['k']`, and `try_element_at` is the version that makes the NULL explicit.

**Reading nested data efficiently.** Selecting `payload.device.os` from a Parquet struct column reads only that leaf; Spark prunes nested columns (`spark.sql.optimizer.nestedSchemaPruning.enabled`, default true). Selecting the whole struct and then a field defeats the pruning. See [DataFrame API essentials](#df) for how the optimizer pushes projections.

**JSON in strings.** The typed way is `from_json(col, schema)`: you supply a schema, get a `STRUCT`, and get nested pruning afterwards. `from_json` is lenient by default (mode `PERMISSIVE`): a field that does not match becomes NULL *even under ANSI mode*, so `from_json('{"a":"x"}', 'a INT')` returns `a = NULL`, not an error. Use the `FAILFAST` option when bad records must stop the job. `get_json_object(col, '$.a.b')` returns one path as a string but parses the entire document for every call; three calls on one column parse it three times.

**VARIANT (4.0, GA in 4.1).** Keeping JSON as a string re-parses it on every read, and forcing a fixed schema loses fields that appear later. `VARIANT` stores any JSON-shaped value in a binary encoding: a *value* part with type tags and offsets, and a *metadata* part with a dictionary of field names. You parse once with `parse_json`, then read paths without text parsing.

```sql
SELECT payload:device.os::string AS os,                      -- path, then cast
       variant_get(payload, '$.a.b[1]', 'int') AS second,    -- same idea, function form
       try_variant_get(payload, '$.os', 'int')  AS safe      -- NULL instead of INVALID_VARIANT_CAST
FROM raw_events;
```

`:` extracts a path, `::` casts it. `variant_get` raises `INVALID_VARIANT_CAST` when the value cannot become the requested type (casting `"x"` to `int` fails); `try_variant_get` returns NULL. `schema_of_variant(v)` shows the shape actually present, for example `OBJECT<a: BIGINT, b: ARRAY<DECIMAL(2,1)>>`. `variant_set` and `variant_insert` (both since 4.3.0) modify a variant: set a path to a new value, or insert only when the path is absent. A JSON `null` inside a variant is a real value: test it with `is_variant_null`, not `IS NULL`.

[[fig:types_variant]]

**Collations (4.0+).** A string column can carry a collation that defines comparison and ordering. The default is `UTF8_BINARY` (byte comparison, fastest). `UTF8_LCASE` compares case-insensitively; ICU collations such as `UNICODE_CI_AI` ignore case and accents (`'résumé' = 'RESUME'` is true), and locale-specific ones sort per language.

```sql
SELECT 'Delhi' = 'DELHI',                                   -- false (UTF8_BINARY)
       'Delhi' COLLATE UTF8_LCASE = 'DELHI',                -- true
       'résumé' COLLATE UNICODE_CI_AI = 'RESUME';           -- true
```

The collation travels with the column through `GROUP BY`, `JOIN`, `DISTINCT` and `ORDER BY`, so you stop wrapping every use in `lower()`, which also blocks index-like optimizations such as min/max pruning. Mixing two different explicit collations in one expression raises `COLLATION_MISMATCH.EXPLICIT`; the engine will not guess.

> **Pitfall:** Non-binary collations are slower than `UTF8_BINARY` and often disable data skipping and some pushdown. Use them on the columns that need them (names, emails, codes), not as a table-wide default.

::: deeper
**VARIANT internals.** The encoding is the open Parquet Variant spec (shared with Delta and Iceberg): primitives, short strings, objects with sorted field ids, arrays with offsets. Because field names live in a per-value metadata dictionary, a path lookup is a binary search over ids, then an offset jump; no text is scanned. `VariantVal` carries the two byte arrays. **Shredding** (4.1) stores frequently queried paths as separate typed Parquet columns beneath the variant group, so a filter on `payload:os` can use column statistics and read only that column, while the remainder stays in the binary value. Without shredding, VARIANT already beats string JSON on parse cost but still reads the whole blob.

**Geospatial (4.2).** Native `GEOMETRY` and `GEOGRAPHY` types (SPIP SPARK-51658, fix version 4.2.0) carry an SRID and hold values as WKB. In the current source the function surface is small: only `st_geomfromwkb`, `st_geogfromwkb`, `st_asbinary`, `st_setsrid` and `st_srid` are registered, with no distance or containment functions yet. In SQL the type must be declared with an explicit SRID or `ANY`, for example `GEOMETRY(4326)` (see the geospatial types page), so check the release notes of your exact version before designing around it. For heavy spatial work today, Apache Sedona remains the established option on top of Spark.

> **Interview:** "A JSON payload from a vendor changes shape monthly. How do you ingest it?" Model answer: land raw text, parse once with `parse_json` into a `VARIANT` column in the bronze table, extract the stable, frequently filtered fields into typed columns in silver, keep `schema_of_variant` as a drift monitor, and rely on shredding for the hot paths. Fixed-schema `from_json` would silently null new fields in PERMISSIVE mode.
:::

::: check
?? `arr[5]` on a three-element array returns NULL in Spark 3 and fails in Spark 4. Why, and what is the safe form?
ANSI mode makes out-of-range array access raise `INVALID_ARRAY_INDEX`. Use `try_element_at(arr, 6)` (1-based) or `get(arr, 5)` to return NULL.

?? Why is `get_json_object` three times in a select slower than one `from_json`?
Each call parses the whole JSON string. `from_json` parses once into a struct and later field access is free.

?? What does `'Delhi' COLLATE UTF8_LCASE = 'DELHI'` return, and what does it cost?
True. The comparison runs on lower-cased code points, which is slower than binary comparison and can limit pushdown.
:::

::: resources
- Docs: [Data types](https://spark.apache.org/docs/latest/sql-ref-datatypes.html) · ARRAY, MAP, STRUCT and VARIANT
- Spec: [Parquet Variant encoding](https://github.com/apache/parquet-format/blob/master/VariantEncoding.md) · the binary format and shredding
- Blog: [Introducing the Open Variant Data Type in Delta Lake and Apache Spark](https://www.databricks.com/blog/introducing-open-variant-data-type-delta-lake-and-apache-spark) · motivation and benchmarks
- Docs: [pyspark.sql.functions](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/functions.html) · `parse_json`, `variant_get`, `from_json`
:::

## The function library

Spark ships several hundred built-in functions. They are Catalyst expressions, so they are visible to the optimizer, generate Java code inside the whole-stage-codegen pipeline, and never cross the JVM-to-Python boundary. The two topics below split the library by what it works on: ordinary scalar values first (text, nulls, branches, dates, small collections and approximate aggregates), then nested data (JSON, lambdas over arrays, and generators that change the row count).

A working habit that pays off in interviews and on the job: before writing a UDF, search the [built-in function list](https://spark.apache.org/docs/latest/api/sql/index.html) for the verb you need. If it is there, you get speed, null semantics and ANSI behaviour for free.

### Scalar functions: text, nulls, branching, dates and approximations

::: plain
Think of the library as a well-stocked kitchen drawer. Strings are knives and scissors (cut, trim, replace), null handling is the oven glove (protects you from a hot spot), `CASE WHEN` is the recipe's "if the dough is sticky, add flour", date functions are the kitchen clock, and approximation functions are measuring by the cup instead of the gram: fast and good enough when exact is not needed.
:::

**Strings.** `substring(s, pos, len)` is 1-based, and position 0 behaves like 1 (`substring('Spark',0,2)` is `Sp`). `regexp_extract(s, pattern, group)` returns the empty string, not NULL, when the pattern does not match, which surprises people who test with `IS NULL`. `regexp_replace`, `split(s, regex, limit)`, `trim` / `ltrim` / `rtrim`, `lpad` / `rpad` (`lpad('7',3,'0')` is `007`) and `format_string('%05d', 42)` cover most cleaning. `concat` returns NULL if any argument is NULL, and so does `||`; `concat_ws(sep, ...)` skips NULLs, so `concat_ws('-','a',NULL,'c')` is `a-c`. Patterns are Java regex, and in Python the backslashes need doubling or raw strings.

**Nulls and NaN.** SQL uses three-valued logic: `NULL = NULL` is NULL (not true), `NULL AND false` is false, `NULL OR true` is true, and `1 NOT IN (2, NULL)` is NULL, so a `NOT IN` against a list or subquery that contains a NULL returns no rows at all. Null-safe equality is `<=>` (`col.eqNullSafe`). `coalesce(a, b, ...)` returns the first non-null, `nvl` and `ifnull` are the two-argument forms, `nullif(a, b)` returns NULL when equal (the standard way to avoid divide-by-zero: `x / nullif(y, 0)`), `isnull` and `isnotnull` test, and `nanvl(x, y)` replaces `NaN`. NaN is a floating-point value, not null: `isNull` does not catch it, and `NaN = NaN` is true in Spark, unlike most engines.

**Conditionals.** `CASE WHEN c1 THEN v1 WHEN c2 THEN v2 ELSE v3 END` and the DataFrame form `when(c1, v1).when(c2, v2).otherwise(v3)` evaluate top to bottom and return the first match. Without `otherwise`, unmatched rows get NULL. All branches must coerce to a common type; under ANSI, mixing a string and an int promotes the string side (the ANSI compliance page lists `Long` as the least common type of `Int` and `String`), so non-numeric text fails at run time with `CAST_INVALID_INPUT`. `CASE` evaluates branches lazily, so `CASE WHEN y = 0 THEN 0 ELSE x / y END` does not trip a divide by zero on the guarded rows.

**Core date functions.** `to_date(s, fmt)`, `to_timestamp(s, fmt)`, `date_format(ts, fmt)`, `date_add(d, n)`, `date_sub`, `datediff(end, start)` (days, end first), `months_between(a, b)`, `add_months`, `last_day`, `next_day`, `trunc` (date to month or year), `date_trunc(unit, ts)` (timestamp to any unit), `unix_timestamp`, `from_unixtime`, `current_date`, `current_timestamp`. Two quirks: `months_between` returns a fraction and treats last days of months as aligned (`months_between(DATE'2026-03-31', DATE'2026-02-28')` is `1.0`), and `date_add(DATE'2026-01-31', 1)` is `2026-02-01` as expected while month arithmetic clamps. Under ANSI mode unparseable input raises `CANNOT_PARSE_TIMESTAMP` or `CAST_INVALID_INPUT`; use `try_to_timestamp`, `try_to_date` or `try_cast` where NULL is the right answer. `window(ts, '10 minutes')` and `time_bucket` (4.2) bucket timestamps by interval; `from_utc_timestamp` converts for display (see the time topic above).

**Collection basics.** `size(arr_or_map)`, `element_at`, `slice(arr, start, len)` (1-based), `array_sort` and `sort_array(arr, asc)`, `map_keys`, `map_values`. A behaviour to know: `size(NULL)` returns `-1` in legacy mode (`spark.sql.legacy.sizeOfNull`) and NULL with ANSI on, so handle NULL before testing `size(x) > 0`.

**Approximations.** Exact `count(DISTINCT x)` and exact percentiles need a shuffle that keeps every distinct value. Sketches keep a small fixed summary and merge cheaply across partitions: `approx_count_distinct(x, rsd)` (HyperLogLog++, default relative error 0.05), `percentile_approx(x, p, accuracy)` (default accuracy 10000), and `approx_top_k(col, k)` for heavy hitters. Spark also exposes the Apache DataSketches families directly: HLL (`hll_sketch_agg`, `hll_union`, `hll_sketch_estimate`), Theta (set operations, intersections and differences, which HLL cannot do), KLL (quantiles) and top-k. All of these return estimates with a small, documented error bound in constant memory, rather than exact answers.

> **Pitfall:** `NOT IN (subquery)` with a possible NULL in the subquery returns nothing; use `NOT EXISTS` or filter the NULLs out. This one reaches production often enough to be a standard interview question, and it comes back in [Joins: semantics and API](#joins).

> **Tip:** Store the *sketch*, not the number, in daily aggregate tables (`hll_sketch_agg` as binary). You can then union days with `hll_union_agg` to get a rolling 7-day or 30-day distinct count without rereading raw events.

::: deeper
**Why built-ins beat UDFs.** Built-ins participate in constant folding, predicate pushdown (a `substring` or `date_trunc` filter on a partition column can be evaluated early), and whole-stage code generation. A Python UDF forces rows through Arrow or pickle to a Python worker (see [PySpark runtime internals](#pyruntime)) and blocks pushdown past it. If you must write one, prefer a Pandas or Arrow UDF over a row UDF, and consider a SQL expression in `expr()` first.

**Approximate functions in the plan.** `approx_count_distinct` becomes `HyperLogLogPlusPlus` with partial and final aggregation modes, so only tiny sketch buffers travel through the shuffle. `percentile_approx` uses the Greenwald-Khanna style `QuantileSummaries`; its error is bounded by `1/accuracy` of the rank, not of the value. KLL, HLL and Theta sketches come from the Apache DataSketches library and use its binary formats, so sketches built in Spark can be read by other DataSketches users.

**`try_` family.** `try_add`, `try_subtract`, `try_multiply`, `try_divide`, `try_cast`, `try_to_number`, `try_to_timestamp`, `try_element_at`, `try_sum`, `try_avg` and `try_variant_get` all return NULL where their plain forms would raise. `try_to_number('12,345.6','999,999.9')` gives `12345.6`, while `to_number('abc','999')` raises `INVALID_FORMAT.MISMATCH_INPUT`.

> **Interview:** "Count daily distinct users, but product also wants weekly and monthly numbers. How?" Model answer: do not rerun `count(DISTINCT)` on raw events for each window. Build a daily table of HLL sketches (`hll_sketch_agg(user_id)`) and merge them with `hll_union_agg` for any range; accept about 1 to 2 percent error at the default lg-k, and use Theta sketches if you also need intersections such as users active in both weeks.
:::

::: check
?? `SELECT concat('a', NULL)` returns what, and how do you get `a`?
NULL. Use `concat_ws('', 'a', NULL)` or `coalesce(col, '')` around the argument.

?? `WHERE id NOT IN (SELECT id FROM t)` returns no rows although some ids are missing from `t`. Why?
`t.id` contains a NULL, so `x NOT IN (..., NULL)` evaluates to NULL for every non-matching x. Filter NULLs from the subquery or use `NOT EXISTS`.

?? Why store HLL sketches instead of daily distinct counts?
Distinct counts cannot be added across days (users repeat); sketches can be merged, giving correct rolling distinct counts.
:::

::: resources
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · every function with examples
- Docs: [pyspark.sql.functions](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/functions.html) · the Python signatures
- Docs: [Datetime patterns](https://spark.apache.org/docs/latest/sql-ref-datetime-pattern.html) · letters used by `to_date`, `date_format`
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · three-valued logic in Spark SQL
- Docs: [Apache DataSketches](https://datasketches.apache.org/docs/Architecture/MajorSketchFamilies.html) · the HLL, Theta, KLL families Spark exposes
- Paper: [HyperLogLog in Practice](https://research.google/pubs/hyperloglog-in-practice-algorithmic-engineering-of-a-state-of-the-art-cardinality-estimation-algorithm/) · the HLL++ algorithm behind `approx_count_distinct`
:::

### Nested data functions: JSON, higher-order functions and generators

::: plain
A parcel arrives holding several smaller boxes. You can unpack it onto the table one box per row (a generator), or reach in and relabel everything in place without unpacking (a higher-order function). Unpacking costs rows; reaching in costs nothing extra. JSON functions are the customs form: they translate the sender's free-form note into fields you can use.
:::

**JSON functions.** `from_json(col, schema, options)` parses a string into a `STRUCT`, `ARRAY` or `MAP`; the schema is DDL text (`'a INT, b STRING'`) or a `StructType`. `to_json(struct)` goes the other way. `schema_of_json('{"a":1}')` infers a schema from one sample (`STRUCT<a: BIGINT>`), handy for writing the DDL once, not for production inference on changing data. `get_json_object(col, '$.a.b')` extracts one path as a string, `json_tuple(col, 'a', 'b')` extracts several top-level keys in one parse, and `JSON_TABLE` (4.3) turns an array of JSON objects into relational rows with typed `COLUMNS (a INT PATH '$.a')`, (see the `JSON_TABLE` page of the SQL reference for the version it needs). For options, `mode` is `PERMISSIVE` (default) or `FAILFAST` (`from_json` rejects `DROPMALFORMED`, which only the file readers accept); `columnNameOfCorruptRecord` keeps the raw text of bad rows.

**Higher-order functions.** These take a lambda: `transform(arr, x -> expr)` maps, `filter(arr, x -> cond)` selects, `exists(arr, x -> cond)` and `forall` test, `aggregate(arr, zero, (acc, x) -> acc + x [, finish])` folds, `zip_with(a, b, (x, y) -> ...)` combines two arrays, and `map_filter`, `transform_keys`, `transform_values` work on maps. The Python API takes Python lambdas, but they are only *translated* into expression trees at definition time; no Python runs on the executors.

```python
df.select(
  F.transform("prices", lambda p: p * 1.18).alias("with_tax"),
  F.filter("items", lambda i: i["qty"] > 0).alias("in_stock"),
  F.aggregate("prices", F.lit(0.0), lambda acc, p: acc + p).alias("total"),
  F.exists("tags", lambda t: t == "vip").alias("is_vip"))
```

On a small input the SQL forms give: `transform(array(1,2,3), x -> x*2)` gives `[2, 4, 6]`, `aggregate(array(1,2,3), 0, (a,x) -> a+x)` gives 6, `zip_with(array(1,2), array(3,4), (a,b) -> a+b)` gives `[4, 6]`, and `map_filter(map('a',1,'b',2), (k,v) -> v>1)` gives `{b: 2}`.

**Other array and map functions.** `array_contains`, `array_distinct`, `array_union`, `array_intersect`, `array_except`, `array_join`, `array_position`, `flatten` (one level), `sequence`, `arrays_zip(a, b)` (array of structs), `map_from_entries`, `map_from_arrays`, `map_concat`, `map_entries`. Two rules: they treat NULL elements consistently (a NULL element is a value), and set functions like `array_distinct` use the type's equality, so `NaN` equals `NaN`.

**Generators change the row count.** A generator produces zero or more rows per input row.

| Function | Output per input row | Empty or NULL input |
|---|---|---|
| `explode(arr)` / `explode(map)` | one row per element (`col`) or entry (`key`, `value`) | row dropped |
| `explode_outer` | same | one row with NULL |
| `posexplode` | adds `pos`, 0-based | dropped (`posexplode_outer` keeps) |
| `inline(arr_of_structs)` | struct fields become columns | dropped (`inline_outer` keeps) |
| `stack(n, k1, v1, k2, v2, ...)` | n rows from the given values (unpivot) | n/a |
| `json_tuple(json, k1, k2)` | one row, one column per key | NULLs |

[[fig:types_generate]]

In SQL the classic syntax is `FROM t LATERAL VIEW explode(tags) x AS tag`; the standard form `FROM t, LATERAL explode(tags) AS x(tag)` also works in 4.x and permits correlated subqueries. In the plan a generator appears as a `Generate` operator. `explode` is the right tool when you want one row per element downstream (counting tags, joining each element). It is the wrong tool when you only need a per-row answer from the array: exploding then `groupBy(id)` to regroup adds a shuffle and breaks ordering, while `aggregate` or `exists` answers in place.

> **Pitfall:** Spark allows only one generator in a `select` clause. To pair elements of two arrays, `arrays_zip` them first and then `inline` or `explode` the zipped array once; two separate lateral views give a cross product.

::: deeper
**Why lambdas are fast.** `LambdaFunction` and `NamedLambdaVariable` are Catalyst expressions. `ArrayTransform`, `ArrayFilter`, `ArrayAggregate` and friends loop over an `ArrayData` inside generated code (or interpreted, for the complex ones), calling the lambda body per element without boxing in the common cases. No serialization to Python happens, which is why they beat a Python UDF by a wide margin. Caveat: very large arrays are still materialised per row, so keep arrays bounded.

**`from_json` internals.** `JsonToStructs` uses Jackson to parse into `InternalRow` using the schema, applies the corrupt-record column when present, and in PERMISSIVE mode nulls fields that fail to convert. Schema inference over many files (`spark.read.json`) is a separate full scan; give an explicit schema for production loads, which also removes inference drift. `schema_of_json` requires a foldable literal sample, so you cannot pass a column.

> **Interview:** "You have an `orders` table with an array of line items. Find orders where any item is out of stock, and compute each order's total." Model answer: use higher-order functions, no explode: `exists(items, i -> i.stock = 0)` for the flag and `aggregate(items, 0D, (acc, i) -> acc + i.price * i.qty)` for the total. That is a single pass per row, no shuffle, no regroup. Explode only if you need to join each line item to another table.
:::

::: check
?? What is the difference between `explode` and `explode_outer`?
`explode` drops rows whose array or map is NULL or empty. `explode_outer` keeps them with a NULL value.

?? Why is `transform(arr, x -> x * 1.18)` faster than a Python UDF doing the same?
It runs as a Catalyst expression in the JVM (generated code), with no row serialization to Python and full optimizer visibility.

?? A `from_json` column suddenly contains NULL fields after the source added a new type. What happened and how do you catch it?
PERMISSIVE mode nulls fields that do not match the schema. Add a corrupt-record column or use `FAILFAST`, and monitor null rates or use VARIANT with `schema_of_variant`.
:::

::: resources
- Docs: [LATERAL VIEW clause](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-lateral-view.html) · Hive-style generator syntax
- Docs: [pyspark.sql.functions](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/functions.html) · `explode`, `transform`, `aggregate`, `from_json`
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · SQL signatures and examples for every function
- Blog: [Working with Nested Data Using Higher Order Functions in SQL on Databricks](https://www.databricks.com/blog/2017/05/24/working-with-nested-data-using-higher-order-functions-in-sql-on-databricks.html) · the introduction of the lambda syntax for higher-order functions, with examples
- Repo: [higherOrderFunctions.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/expressions/higherOrderFunctions.scala) · `ArrayTransform` and friends
:::

## ANSI SQL mode

Everything above has a second face: what the engine does when a value does not fit its type or an expression cannot be computed. Since Spark 4.0 the answer is an error with a named condition, not a silent NULL. This last topic collects those rules, the migration path from Spark 3, and the store assignment policy that guards inserts.

### What ANSI mode changes and how to migrate

::: plain
Imagine a bank clerk who, when handed a cheque with illegible digits, used to quietly write "0" and file it. ANSI mode replaces that clerk with one who stops and says "this cheque is unreadable". Your daily error count goes up for a week, and the books are right forever after.
:::

**What changed.** `spark.sql.ansi.enabled` became `true` by default in Spark 4.0 (it was `false` through 3.5). In ANSI mode Spark follows the SQL standard for the cases where legacy Spark was permissive:

| Situation | ANSI off (Spark 3 default) | ANSI on (Spark 4 default) |
|---|---|---|
| `CAST('12a' AS INT)` | NULL | `CAST_INVALID_INPUT` |
| `CAST(1e10 AS INT)` | 2147483647 (saturates) | `CAST_OVERFLOW` |
| `2147483647 + 1` | -2147483648 (wraps) | `ARITHMETIC_OVERFLOW` |
| `10 / 0` | NULL | `DIVIDE_BY_ZERO` |
| `CAST(100000 AS DECIMAL(5,0))` | NULL | `NUMERIC_VALUE_OUT_OF_RANGE` |
| `arr[5]` out of range | NULL | `INVALID_ARRAY_INDEX` |
| `to_date('xx', 'dd/MM/yyyy')` | NULL | `CANNOT_PARSE_TIMESTAMP` |
| `INSERT` of a string into an INT column | refused too (`spark.sql.storeAssignmentPolicy` defaults to `ANSI` in 3.x as well) | `INCOMPATIBLE_DATA_FOR_TABLE.CANNOT_SAFELY_CAST` |

The table follows the ANSI compliance page and the error condition definitions in the Spark source; the last row is governed by the store assignment policy below, not by the ANSI flag.

```python
spark.sql("SELECT CAST('12a' AS INT)")   # fails: [CAST_INVALID_INPUT] ... Use try_cast ...
spark.sql("SELECT 10 / 0")               # fails: [DIVIDE_BY_ZERO] ... Use try_divide ...
spark.sql("SELECT try_cast('12a' AS INT), try_divide(10, 0)")   # NULL, NULL
```

[[fig:types_ansi]]

**Error conditions.** Every error has a stable, named condition (`CAST_INVALID_INPUT`), a SQLSTATE and a message that includes the failing expression and the exact fix ("Use `try_cast` to tolerate malformed input"). The complete list is on the error-conditions page. In logs and the Spark UI the failed task shows the condition first, so grepping for the name is how you find every instance across jobs. Python surfaces them as `pyspark.errors` exceptions that expose the condition name, so you can branch on it in tests.

**Store assignment and coercion.** Two separate rules matter.

- *Store assignment* (`spark.sql.storeAssignmentPolicy`, default `ANSI`; the alternatives `LEGACY` and `STRICT` are looser and stricter): when you `INSERT` into a typed table, Spark checks that the source type can be safely cast to the target type *at analysis time*. A string into an INT column is refused even if the value is `'5'` (and a value such as `3000000000` written into an `INT` column fails with `CAST_OVERFLOW_IN_TABLE_INSERT`). The legacy policy would coerce or wrap. Fix with an explicit `CAST` or `try_cast` in the select.
- *Implicit type coercion*: under ANSI, arithmetic and comparisons between mismatched types use the stricter "type precedence" list rather than Hive-style string coercion. `'1' + 1` still works (string to bigint) but `'1.5' + 1` fails with `CAST_INVALID_INPUT` because the string is cast to BIGINT, and `'abc' + 1` fails. Prefer explicit casts at boundaries, so you decide the target type instead of the engine.

**Migrating a Spark 3 job.** Do not set `spark.sql.ansi.enabled=false` and move on: that hides the problem you were about to fix. The steps that work:

1. Run the job on Spark 4 in a test environment with real (or sampled) production data, ANSI on.
2. For each failure, read the condition and expression. Decide whether the bad value is a data bug (fix upstream or quarantine), an expected dirty case (clean explicitly with `regexp_replace`, `nullif`), or truly "NULL is fine" (use `try_cast`, `try_divide`, `try_to_number`, `try_to_timestamp`, `try_element_at`).
3. Add a row-count or null-rate assertion where a `try_` function now produces NULL by design, so the NULLs are monitored.
4. Only as a temporary bridge for a legacy job you cannot fix yet, set `spark.sql.ansi.enabled=false` *for that job*, with a ticket and a date to remove it.

> **Pitfall:** `try_` functions do not make bad data disappear; they turn a loud failure into a silent NULL again. Use them where the NULL has a defined meaning, and count them.

> **Tip:** To find every affected expression before the cutover, run the old code against a copy of production in a Spark 4 session with ANSI on and `spark.sql.ansi.enabled` as the only difference; collect the distinct error conditions from the logs.

::: deeper
**Where ANSI is enforced.** The behaviour is a flag read by the expression itself (`evalMode` on `Cast`, `Add`, `Divide`, `GetArrayItem` and others: `ANSI`, `LEGACY`, `TRY`). `try_*` functions are implemented by rewriting to the same expression with `EvalMode.TRY`, which is why they cost the same as the plain form. Codegen emits a throw site per expression, and the error carries the SQL text context (the `QueryContext` that points at the offending part of the query), which is how the message can show the exact column or literal.

**Lazy evaluation matters.** In `CASE WHEN`, `coalesce` and `if`, branches are evaluated only when reached, so a guarded `x / y` does not raise on guarded rows. But the optimizer can reorder or push predicates in ways that evaluate an expression on rows you did not intend; if a `filter` is meant to protect a later cast, put the cast inside the same `CASE` or use `try_cast`.

**Version notes.** ANSI mode was opt-in from 3.0, gained `try_*` functions and error classes in 3.2 to 3.4, and became the default in 4.0. CSV and JSON readers have their own `PERMISSIVE` mode that nulls bad fields at parse time regardless of the flag.

> **Interview:** "What broke when you upgraded to Spark 4?" Model answer: ANSI mode turned silent NULLs and wrapped integers into errors. I found the affected expressions from the error conditions (`CAST_INVALID_INPUT`, `DIVIDE_BY_ZERO`, `ARITHMETIC_OVERFLOW`), classified each as a data defect, an expected dirty case or an acceptable NULL, fixed them with explicit cleaning or `try_*` functions, added null-rate monitors where NULL is intentional, and kept ANSI on. A blanket `ansi.enabled=false` is a short-term bridge, not a fix.
:::

::: check
?? After upgrading to Spark 4 a job fails with `CAST_INVALID_INPUT`. What do you do?
Read the expression named in the error, inspect the offending values, then clean or quarantine them, or use `try_cast` where NULL is the defined answer. Turning ANSI off is only a temporary fallback.

?? `INSERT INTO t SELECT '5'` into an `INT` column fails under ANSI store assignment although the value is valid. Why, and what is the fix?
Store assignment checks types, not values: string to int is not a safe implicit conversion. Use `CAST(col AS INT)` or `try_cast` in the select.

?? How do you make `x / y` return NULL when `y` is zero?
Either `try_divide(x, y)` or `x / nullif(y, 0)`. Both state the intent explicitly.
:::

::: resources
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · the full list of behaviours, casts and store assignment rules
- Docs: [Error conditions](https://spark.apache.org/docs/latest/sql-error-conditions.html) · every named error, SQLSTATE and message
- Docs: [Migration guide: Spark SQL upgrading](https://spark.apache.org/docs/latest/sql-migration-guide.html) · the 3.5 to 4.0 notes on ANSI
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · every `try_*` function listed
- Repo: [Cast.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/expressions/Cast.scala) · `EvalMode` ANSI, LEGACY and TRY
:::

## Wrap-up

### Cheat sheet

| Topic | Rule to remember |
|---|---|
| Integer overflow | `INT` is 32 bits; ANSI raises `ARITHMETIC_OVERFLOW`, legacy wraps. `try_add` returns NULL |
| Floating point | `DOUBLE` sums are not reproducible across partitionings; never use for money |
| `DECIMAL(p,s)` | Exact, max 38 digits; `*` and `/` widen the type, scale is cut (min 6) when capped at 38 |
| `TIMESTAMP` | An instant (UTC microseconds), parsed and shown in `spark.sql.session.timeZone`; pin the zone to UTC |
| `TIMESTAMP_NTZ` | Wall clock with no zone, never shifts; `localtimestamp()` returns it |
| `TIME(p)` | Time of day, 4.1+, nanoseconds in 4.3; check your build before relying on it |
| Intervals | Year-month and day-time are separate ANSI types; month arithmetic clamps to month end |
| Arrays | `arr[i]` is 0-based, `element_at` is 1-based; out of range raises under ANSI, `try_element_at` gives NULL |
| `from_json` | PERMISSIVE nulls mismatched fields silently; use `FAILFAST` or a corrupt-record column |
| `VARIANT` | Parse once with `parse_json`; read with `:` paths or `variant_get`; `try_variant_get` returns NULL |
| Collation | `UTF8_LCASE`, `UNICODE_CI_AI` compare loosely; slower than binary, mixing explicit ones fails |
| NULL logic | `NULL = NULL` is NULL; `NOT IN` with a NULL returns nothing; `<=>` is null-safe equality |
| `concat` vs `concat_ws` | `concat` returns NULL if any input is; `concat_ws` skips NULLs |
| Higher-order functions | `transform`, `filter`, `exists`, `aggregate` run in the JVM, no explode and regroup |
| Generators | `explode` drops empty/NULL, `explode_outer` keeps them; one generator per `select` |
| Sketches | HLL, Theta, KLL, `approx_top_k`: store sketches, merge for rolling windows |
| ANSI mode | Default since 4.0; errors instead of NULL; `try_*` means NULL on purpose |
| Store assignment | `INSERT` checks types, not values: cast string to int explicitly |
| Migration | Fix or quarantine bad data, use `try_*` where NULL is meant, keep ANSI on |

### Practice

::: try
**1. Time zone audit.** A job writes `to_date(ts_str)` daily totals. On cluster A (JVM zone UTC) and cluster B (zone Asia/Kolkata) the 1 November total differs by about 4 percent. Explain the cause and give the fix.
:::

?? Answer to 1
`ts_str` has no zone, so it is parsed in each cluster's session zone and becomes a different instant; the days are then cut at different instants, so events near midnight land on different dates. Pin `spark.sql.session.timeZone` to UTC in job config, parse with an explicit zone or source-system rule, store `TIMESTAMP`, and derive business days with `to_date(from_utc_timestamp(ts, 'Asia/Kolkata'))`.

::: try
**2. Migration task.** After moving to Spark 4, an ingestion job fails on a CSV with an amount column containing `12.50`, `1,200.00`, `oops` and empty cells. Rewrite it so good rows load into `DECIMAL(12,2)` and bad rows go to a quarantine table.
:::

?? A solution to 2

```python
d = raw.withColumn("amt_d", F.expr("try_to_number(amt, '9,999.99')"))
good = d.filter("amt_d IS NOT NULL").select("id", F.col("amt_d").cast("decimal(12,2)").alias("amt"))
bad  = d.filter("amt IS NOT NULL AND amt_d IS NULL")   # unparseable text only; true blanks handled separately
```

The intent is that `12.50` and `1200.00` load and `oops` is isolated; test the format string on your own sample first. Count the quarantined rows and alert above a threshold, so the `try_` function does not hide a data problem.

::: try
**3. No explode.** Given `orders(id, items ARRAY<STRUCT<price, qty, stock>>)`, return each order's total and whether any item is out of stock, with no shuffle.
:::

?? A solution to 3

```python
o.select("id", F.exists("items", lambda i: i.stock == 0).alias("oos"),
         F.aggregate("items", F.lit(0.0), lambda a, i: a + i.price * i.qty).alias("total"))
```

The plan has no `Exchange`, because every function works inside one row.

::: try
**4. Interview: dashboard counts.** "Daily, weekly and monthly distinct active users must be fast and cheap on 5 TB of events per day. Design it, and say how a `NOT IN` bug could corrupt the list of inactive users."
:::

?? Answer to 4
Aggregate raw events once per day into `hll_sketch_agg(user_id)` stored as binary, keyed by date. Weekly and monthly numbers merge daily sketches with `hll_union_agg`, at roughly 1 to 2 percent error and tiny storage; use Theta sketches if you need overlaps such as retained users. For inactive users use `NOT EXISTS` or an anti join: with `NOT IN`, one NULL `user_id` in the active list makes the predicate NULL for everyone and returns no inactive users.

### What comes next

Types and functions give you correct values per row. The next step is combining rows from different tables, where key types, NULLs and `NaN`, collations and duplicate keys decide whether the result is right, and where the physical join strategy decides whether it is fast. Continue with [Joins: semantics and API](#joins).
