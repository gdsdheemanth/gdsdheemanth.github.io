This section is for engineers who can already read a physical plan and a stage page and now have to deal with the thing that breaks pipelines most often in practice: the data itself. It assumes [Serialization, broadcast, timeout and driver errors](#errorsmisc) (how to read a stack trace and find the real cause) and the join semantics from [Joins: semantics and API](#joins). Types, ANSI mode and the file readers are explained from the ground up here, and the next section, [Designing jobs for failure](#resilience), builds the retry and recovery design on top of them.

**What you will be able to do afterwards**

- Place an error on the timeline of a query (planning, file scan, expression evaluation, write) and know from the error class which stage raised it and what to change.
- Explain what ANSI mode, on by default in Spark 4.x, changed: which bad values now fail the job, how each `try_*` function opts back into null, and why switching ANSI off is a last resort.
- Handle schema conflicts, corrupt files and malformed CSV or JSON records deliberately, with a quarantine path instead of a crash or a silent drop.
- Explain and test for the time-related bugs: session time zone, calendar rebase of very old dates, and instants versus wall-clock values.
- Recognise the silent correctness bugs (dropped and multiplied join rows, random winners among ties, drifting schemas, wrong overwrite behaviour) and add the cheap checks that turn them into loud failures.

**The mental model.** Data problems come in two kinds. **Loud** ones stop the job and name a cause: a bad cast, a column that does not exist, a corrupt file. They cost a pager call but the output is never wrong. **Silent** ones finish with status success and write numbers that are wrong: rows that vanished in a join, rows counted three times, a column that is null since last Tuesday. A senior engineer treats loud failures as the system working, and spends the design effort on making silent problems loud: count checks, uniqueness checks, null-rate checks and explicit schemas.

[[fig:dataerr_where]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Loud failures: errors you can read

Every error in Spark 4.x carries an **error class** in square brackets (for example `[CAST_INVALID_INPUT]`), a five-character SQLSTATE and, for SQL text, the line and position. The classes are documented, stable and can be read in code, so they are the right handle for alerts and for retry decisions. The three topics below follow the order in which a query meets trouble: first the planner and the arithmetic of ANSI mode, then the files, then dates and time zones, which sit between loud and silent because a wrong zone usually fails nothing.

### Analysis errors and ANSI mode

::: plain
Think of a form that is checked in two places. A clerk at the front desk (the analyzer) checks that every box refers to something that exists, before any paperwork is opened. Later a second clerk (the executor) checks each value as it is processed and refuses a form where someone wrote "N/A" in a number box. ANSI mode is the rule that the second clerk refuses the form, where the old rule was to quietly write a blank.
:::

**`AnalysisException`: planning-time errors.** The analyzer resolves every name and type in the query against the catalog and the child plans, and fails with an `AnalysisException` before a single task exists. That timing is useful: these errors appear immediately, even on a 20 TB table, and the stack trace is in the driver only. The common ones, as printed by Spark 4.3.0:

| Error class | Typical cause | Fix |
|---|---|---|
| `UNRESOLVED_COLUMN.WITH_SUGGESTION` | Typo, wrong case in a case-sensitive setup, a column renamed or dropped upstream. The message lists close matches ("Did you mean one of the following? `name`, `id`") | Fix the name; print `df.columns` to see the real schema |
| `AMBIGUOUS_REFERENCE` | After `a.join(b, a.id == b.id)` the result has two columns called `id`; selecting `"id"` is ambiguous | Join on the name (`join(b, "id")`), or alias both sides and select qualified columns |
| `UNRESOLVED_COLUMN_AMONG_FIELD_NAMES` | `unionByName` when one side lacks a column | Add the column, or pass `allowMissingColumns=True` knowing it fills nulls |
| `INCOMPATIBLE_DATA_FOR_TABLE.CANNOT_SAFELY_CAST` | `INSERT` of a string into an `INT` column | Cast explicitly with `try_cast` and handle the nulls |
| `INSERT_COLUMN_ARITY_MISMATCH.NOT_ENOUGH_DATA_COLUMNS` | Writing fewer columns than the table has | Name the target columns or supply them |

Column matching is case-insensitive by default (`spark.sql.caseSensitive` is `false`), so `Name` and `name` are the same column and a file with both is a different problem.

**ANSI mode: from silent to loud.** `spark.sql.ansi.enabled` is `true` by default since Spark 4.0 (the migration guide says so explicitly; set it to `false` or the environment variable `SPARK_ANSI_SQL_MODE=false` to restore the old behaviour). It makes expression evaluation follow the SQL standard: invalid input raises an error instead of returning null or wrapping. The same statements, run on Spark 4.3.0 with ANSI off and on:

```sql
SELECT cast('N/A' AS INT), 1/0, 2147483647 + 1;   -- ANSI off: NULL, NULL, -2147483648
SELECT cast('N/A' AS INT);   -- [CAST_INVALID_INPUT] The value 'N/A' of the type "STRING" cannot be cast to "INT" ...
SELECT 1/0;                  -- [DIVIDE_BY_ZERO] Division by zero. Use `try_divide` ...
SELECT 2147483647 + 1;       -- [ARITHMETIC_OVERFLOW] overflow. Use 'try_add' ...
SELECT try_cast('N/A' AS INT), try_divide(1, 0), try_to_timestamp('x'), try_add(9223372036854775807, 1);  -- all NULL
```

The error text names the exact expression and its position, and almost always the `try_*` function that returns null instead. Related classes follow the same pattern: `CAST_OVERFLOW` (`cast(300 AS TINYINT)`), `NUMERIC_VALUE_OUT_OF_RANGE` (a value that does not fit `DECIMAL(5,0)`; its sub-class names differ between releases), `INVALID_ARRAY_INDEX` (use `get()` or `try_element_at` for null) and `CANNOT_PARSE_TIMESTAMP`.

**How to respond to an ANSI error.** There are three honest options and one shortcut. (1) The value is bad: fix the source or filter it out. (2) The value is bad but the job must go on: quarantine the row (route rows where `try_cast(x AS INT) IS NULL AND x IS NOT NULL` to a rejects table) so the loss is visible and counted. (3) Null really is the right answer for that column: use `try_cast`, `try_divide` and friends, which makes the decision explicit in the code. The shortcut is `spark.sql.ansi.enabled=false` for the whole job. It restores the old behaviour including the silent wrap-around of integer overflow, so use it only as a time-boxed bridge after an upgrade, and never as a fix.

> **Pitfall:** `UNION` matches columns by **position** and coerces types. Unioning `(id INT, name STRING)` with `(name STRING, id INT)` fails under ANSI with `CAST_INVALID_INPUT` on the first string that is not a number. With ANSI off it succeeds and fills the columns with nulls. Use `unionByName` for anything that is not machine-generated with a fixed order.

::: deeper
**Where the code lives.** Name resolution is the rule batch `Analyzer` plus the checks in `CheckAnalysis`; the messages are built in `QueryCompilationErrors`. Runtime errors come from `QueryExecutionErrors` and are thrown inside generated code or interpreted expressions. ANSI behaviour is not a global flag read at runtime: `Cast`, `Add`, `Divide` and similar expressions carry an `EvalMode` (`LEGACY`, `ANSI` or `TRY`) fixed when the plan is analysed. That is why `try_cast` and `try_add` are not just wrappers: they are the same expression with `EvalMode.TRY`, which turns the failure branch into null at no extra planning cost.

**Reading errors programmatically.** Every PySpark exception from the JVM implements the `SparkThrowable` contract. On Spark 4.3.0, `e.getCondition()` returned `CAST_INVALID_INPUT`, `e.getSqlState()` returned `22018` and `e.getMessageParameters()` returned a dictionary with `expression`, `sourceType` and `targetType`. Alert on the condition, not on message text, which is reworded between releases. The full list is the error conditions reference linked below; it also gives the SQLSTATE class, where `22xxx` is "data exception" (bad data) and `42xxx` is a syntax or access rule violation (bad code).

**DataFrame errors point at the wrong line.** For DataFrame code the error context in the log shows the call site (`fragment: col`), which helps in Python where the stack trace goes through Py4J. With SQL text the caret under the expression is usually enough. In a long chain of transformations the error is raised at the action, not where the faulty expression was written, because planning is lazy until `collect`, `count` or a write. Add `df.explain()` or run `df.limit(1).collect()` after each step when bisecting.

**The self-join trap.** `a.join(a, a.id == a.id)` raises no error on 4.3.0: both sides resolve to the same attribute, the condition is trivially true and the result is a cross join. `spark.sql.analyzer.failAmbiguousSelfJoin` (default `true`) catches some such cases but not this one. Always give each side its own alias: `a.alias("l").join(a.alias("r"), F.col("l.id") == F.col("r.id"))`.

> **Interview:** "We upgraded to Spark 4 and a nightly job fails with `CAST_INVALID_INPUT`. What do you do?" A senior answer: read the error for the value and the expression to find the column and the source; recognise that ANSI mode (default since 4.0) turned a silent null into a failure and that the old output was therefore quietly wrong or at least unchecked; look at how many rows are affected with a `try_cast` count; then pick per column between fixing the source, quarantining rejects, or using `try_cast` where null is semantically right; set `spark.sql.ansi.enabled=false` only as a temporary, documented bridge with a ticket to remove it, because it also brings back integer wrap-around.
:::

::: check
?? A job that ran for years on Spark 3 now fails with `[DIVIDE_BY_ZERO]` on Spark 4. Was Spark 3 correct?
No. Spark 3 returned null for division by zero when ANSI was off, so the failure reveals zero divisors that were always there. Decide per metric whether null, zero or an error is right, and use `try_divide` or a `CASE` accordingly.

?? Why does a failing `AnalysisException` appear within seconds on a huge table, while `[CAST_INVALID_INPUT]` can take an hour?
Analysis happens on the driver against metadata before any task exists. A cast error needs the offending row, so it appears only when a task reaches it.

?? `df1.union(df2)` ran without error but the columns look scrambled. Why?
`union` matches columns by position, not by name. Use `unionByName`.
:::

::: resources
- Docs: [Error conditions reference](https://spark.apache.org/docs/latest/sql-error-conditions.html) · official list of every error class, message and SQLSTATE
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · behaviour changes by version, including ANSI mode on by default in 4.0
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · what ANSI mode changes, with the `try_*` functions and cast rules
- Docs: [PySpark errors and exceptions](https://spark.apache.org/docs/latest/api/python/reference/pyspark.errors.html) · the exception classes and `getCondition`
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · Analyzer, CheckAnalysis and expression evaluation modes
:::

### Schema, corrupt files and malformed records

::: plain
A warehouse receives pallets from many suppliers. Most pallets match the delivery note, but one supplier switched from counting in boxes to counting in crates, one pallet arrived crushed, and one has a few items that are the wrong shape. You can stop the whole line (fail), throw the crushed pallet away without telling anyone (ignore), or move the odd items to a bench for inspection (quarantine). Only the last keeps the line moving and the records honest.
:::

**Why types disagree.** Parquet and ORC files carry their own schema, written by whichever job produced them. A table directory therefore holds files from different eras. If an upstream change turned `id` from `INT` into `BIGINT`, or a string column into a decimal, old and new files disagree with each other and with the table or the reader's schema. Spark has to decide, per file, whether it can convert.

**What Spark 4.3.0 did in a controlled test.** Two partitions were written, one with `id INT` and one with `id BIGINT`:

| Read | Result |
|---|---|
| No schema given | Fails: `FAILED_READ_FILE.PARQUET_COLUMN_DATA_TYPE_MISMATCH`, "Expected Spark type int, actual Parquet type INT64", with the file path |
| `.schema("id long, d int")` | Works: the `INT` file is widened to `BIGINT` |
| `.schema("id int, d int")` | Fails with the same error: narrowing is not allowed |
| A third file with `id STRING` read as `long` | Fails, "Expected Spark type bigint, actual Parquet type BINARY" |
| `option("mergeSchema", "true")` | Fails: `CANNOT_MERGE_SCHEMAS` between `INT` and `BIGINT` |
| Vectorized reader off (`spark.sql.parquet.enableVectorizedReader=false`) | Still fails, but with the vaguer `FAILED_READ_FILE.NO_HINT` |

The rule: **widening is safe, narrowing and string-to-number are not**, and `mergeSchema` merges the set of columns, not conflicting types. The older message text "Parquet column cannot be converted" has been replaced by the `FAILED_READ_FILE.*` family, but the cause is the same. The practical remedies are: read with the widest type explicitly (`id long`), rewrite the old files once, cast after reading with `try_cast` if the stray file is text, or move to a table format (Iceberg, Delta) whose schema evolution is tracked in metadata, see [lakehouse formats](index.html#lakehouse) in the Data Engineering course. Keep the **file path** from the error: it names the exact file, so a data owner can fix or remove it.

**Corrupt and missing files.** A truncated Parquet file (no footer) or a file that is not Parquet at all fails the task with `FAILED_READ_FILE.NO_HINT` and the path. Two switches change this, both `false` by default:

- `spark.sql.files.ignoreCorruptFiles=true`: files that cannot be read are skipped, and rows read before the failure stay. On the test directory (five good rows plus a file containing the text "not parquet") the count went from an error to `5`.
- `spark.sql.files.ignoreMissingFiles=true`: files that were listed and then deleted before the task opened them are skipped. Without it the error is `FAILED_READ_FILE.FILE_NOT_EXIST`, which also says "invalidate the cache with `REFRESH TABLE`", because a stale file listing is the other common cause.

Both make a job succeed with less data than it should have. That is only acceptable when you also detect it: compare the row count with the source system's count, or list the skipped files (a task logs a warning with the path). Missing files during a long read normally mean a concurrent writer or compaction is running; the fix is to stop reading a directory that is being rewritten, or read a table-format snapshot.

**Malformed CSV and JSON records.** Text formats have no schema and no checksums, so the reader's `mode` option decides what a bad record means:

| `mode` | Behaviour on a bad record |
|---|---|
| `PERMISSIVE` (default) | Keep the record, set unparseable fields to null, and, if the schema has a corrupt-record column, store the raw text there |
| `DROPMALFORMED` | Silently discard the record |
| `FAILFAST` | Fail on the first bad record (`FAILED_READ_FILE.NO_HINT` with the cause below it) |

In a test with four JSON lines, one with `"id":"x"` where a number was expected, one truncated line `{bad json` and two good ones, `PERMISSIVE` returned all four rows: the wrong-type line kept its `amount` but got a null `id`, the broken line became all nulls, and each carried its raw text in `_corrupt_record`. `DROPMALFORMED` returned only the two good rows. The CSV reader also treats a row with the wrong number of fields as corrupt.

```python
schema = "id BIGINT, amount DOUBLE, _corrupt_record STRING"
raw = spark.read.schema(schema).option("mode", "PERMISSIVE").json(path).cache()
good = raw.filter("_corrupt_record IS NULL").drop("_corrupt_record")
bad = raw.filter("_corrupt_record IS NOT NULL")      # write these to a quarantine path
```

> **Pitfall:** In `PERMISSIVE` mode **without** a `_corrupt_record` column in the schema, bad records are not reported anywhere: the same four lines returned `id = null` and nulls with no trace. Always include the column (or set `columnNameOfCorruptRecord`) and always count it.

Spark refuses a query that touches only the corrupt-record column of a raw file: `UNSUPPORTED_FEATURE.QUERY_ONLY_CORRUPT_RECORD_COLUMN`, for example `.filter("_corrupt_record IS NOT NULL").count()` straight on the reader. The message itself gives the fix: cache or save the parsed result first, as above. The restriction exists because the raw-file scan prunes columns, and with only the corrupt column requested it would not parse anything.

::: deeper
**Where it happens.** File scans run through `FileScanRDD`; a failing file is wrapped by `FileDataSourceV2.attachFilePath`, which is why the file path is in every `FAILED_READ_FILE` message. `ignoreCorruptFiles` and `ignoreMissingFiles` are caught inside the iterator in `FileScanRDD` and apply per file, not per row group: a file corrupt in the middle contributes the batches already produced. For Parquet, the type check happens in the vectorized reader's update factory (`ParquetVectorUpdaterFactory`), which decides which Parquet physical and logical type pairs can be converted into the requested Spark type. Text records are parsed in `JacksonParser` for JSON and `UnivocityParser` for CSV and wrapped by `FailureSafeParser`, which implements the three modes.

**Reading old files that conflict.** When the conflict is in only some partitions, a safe pattern is to read with the widest schema and cast, adding a sanity pass: `df.filter("try_cast(id AS BIGINT) IS NULL AND id IS NOT NULL")` shows which values cannot be converted. When the data is Parquet written by many different jobs, a one-off job that reads each file group with its own schema and writes a normalised copy is cheaper than weeks of defensive casts.

**Counting what was skipped.** There is no built-in counter for skipped files. Production setups either (a) list the directory before the job and compare the expected file count with a `input_file_name()` distinct count after it, (b) wrap the read in a task that validates footers, or (c) avoid the switch and let the job fail with a retry, because for most data a failed night is cheaper than silently wrong numbers. Spark's own file-level checks also stop at the file: a Parquet file whose footer is intact but whose page is corrupted is only found when a task decodes that page.

> **Interview:** "A daily Parquet load fails because one file is corrupt. Should you set `ignoreCorruptFiles`?" A model answer: not as a standing setting. It trades a loud failure for a silent loss that nobody will notice until a report is wrong. First identify the file from the error, check whether it is a partial write (a producer crashed, or the file was read while still being written), and fix the producer so that files appear atomically (write to a temporary path and rename, or use a table format). If one-off skipping is needed to unblock the day, enable it for that run only, record the skipped file path, backfill it afterwards and compare row counts with the source.
:::

::: check
?? A new partition has `id` as BIGINT while the old ones are INT. The read fails. What is the smallest fix?
Read with an explicit schema using the wider type (`id long`). Widening works; narrowing does not.

?? Why must a `PERMISSIVE` CSV or JSON read include a corrupt-record column?
Without it, bad records become nulls with no trace. With it, the raw text is kept and can be quarantined and counted.

?? What is the danger of `spark.sql.files.ignoreCorruptFiles=true`?
The job succeeds with fewer rows. Without a count check or an alert, nobody knows data is missing.
:::

::: resources
- Docs: [Parquet files](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html) · schema merging, rebase and other Parquet options
- Docs: [JSON files](https://spark.apache.org/docs/latest/sql-data-sources-json.html) · `mode`, `columnNameOfCorruptRecord` and multi-line JSON
- Docs: [CSV files](https://spark.apache.org/docs/latest/sql-data-sources-csv.html) · the same parse modes for CSV
- Docs: [Generic file source options](https://spark.apache.org/docs/latest/sql-data-sources-generic-options.html) · `ignoreCorruptFiles`, `ignoreMissingFiles` and path filters
- Repo: [FileScanRDD.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/datasources/FileScanRDD.scala) · where skipped files are handled
:::

### Dates, calendars and time zones

::: plain
A timestamp without a zone is like a train departure written as "17:00" with no station. The same text means different moments in Mumbai and in New York. Spark has to pick a station when it reads the text, and it picks its own **session time zone**. A second, rarer trap is the calendar itself: dates before 1582 were counted with a different calendar by old systems, so "the same date" can mean a different day depending on who wrote the file.
:::

**Two kinds of time.** `TIMESTAMP` (the default type, also called `TIMESTAMP_LTZ`, with `spark.sql.timestampType=TIMESTAMP_LTZ`) stores an **instant**: microseconds since 1970-01-01 UTC. It has no zone of its own. Zones appear only when converting between an instant and text, a date, or fields such as hour: casts from strings, `to_date`, `date_trunc`, `hour()`, and display all use `spark.sql.session.timeZone`. `TIMESTAMP_NTZ` stores a **wall-clock value** with no instant meaning, and never changes when the zone changes. The session time zone defaults to the JVM time zone of the driver machine (it printed `Asia/Kolkata` on a laptop), which means the same job gives different answers on different machines unless it is set explicitly.

[[fig:dataerr_tz]]

**A real demonstration.** The string `'2026-03-08 12:00:00'` cast to a timestamp and read back as an epoch gave `1772971200` with the session set to `UTC` and `1772985600` with `America/New_York` (daylight time had just started, UTC-4): a four-hour difference from the same text. The reverse also holds for dates:

```sql
SET spark.sql.session.timeZone = America/New_York;
SELECT cast(timestamp'2026-03-08 02:00:00+00:00' AS date),   -- 2026-03-07: the evening before, in New York
       cast(timestamp'2026-03-08 12:00:00+00:00' AS string); -- 2026-03-08 08:00:00
```

So a "daily" aggregate grouped by `to_date(ts)` assigns events near midnight UTC to different days in different zones, and a join between two datasets that were each day-bucketed under different zones misses or duplicates events at the edges.

**A subtle trap in the client.** The session time zone is a server-side setting. When PySpark brings a timestamp to the driver with `collect()` or `toPandas()`, the Python side converts the instant to the **machine's** local zone for display. A job set to UTC and collected on a laptop in India showed `17:30` for a stored `12:00 UTC`. The data was right; only the display moved. Compare epoch values or cast to string inside Spark when verifying.

**Rules that avoid these bugs.** Set `spark.sql.session.timeZone` explicitly, normally to `UTC`, on every job, in the same place as the other defaults. Store event times as `TIMESTAMP` (instants) and convert to a local zone only at the reporting edge. Use `TIMESTAMP_NTZ` only for values that are genuinely local ("store opens at 09:00") and never mix the two types without `to_utc_timestamp` or `from_utc_timestamp` and a named zone. Parse text with an explicit zone in the pattern or use ISO strings with an offset. Name zones by region (`America/New_York`), not by abbreviation or fixed offset, because only a region carries daylight-saving rules.

**Old dates and the calendar.** Spark 3 switched to the **Proleptic Gregorian** calendar, the one the rest of modern systems use, applied backwards before 1582-10-15. Spark 2, Hive and older Parquet writers used a hybrid **Julian-then-Gregorian** calendar for those dates. The same label, say 1500-01-01, is a different physical day number in the two systems, differing by days (up to ten in the sixteenth century). For modern dates the two agree and nothing happens. Data with dates or timestamps before 1582 (placeholder dates like `0001-01-01`, historical records) is where it shows up.

The reader and writer each have a rebase setting with three values: `EXCEPTION` (fail on ancient values that are ambiguous), `CORRECTED` (take the stored number as Proleptic Gregorian, no shift) and `LEGACY` (rebase between the two calendars):

| Config | Value on 4.3.0 |
|---|---|
| `spark.sql.parquet.datetimeRebaseModeInRead` | `CORRECTED` |
| `spark.sql.parquet.datetimeRebaseModeInWrite` | `CORRECTED` |
| `spark.sql.parquet.int96RebaseModeInRead` (legacy INT96 timestamps) | `CORRECTED` |

With `datetimeRebaseModeInWrite=EXCEPTION`, writing `date'1500-01-01'` failed the task (`TASK_WRITE_FAILED`), which is the "loud" behaviour; with `LEGACY` the write succeeded and read back as the same date. Spark writes a marker in the Parquet footer when a file was rebased, so modern readers know how to treat it; files from Spark 2 or Hive carry no marker, and the default `CORRECTED` then reads the raw numbers as Proleptic dates, shifting ancient dates by a few days. If a downstream comparison of pre-1582 dates against a legacy system is off by days, this is the cause: set the read mode to `LEGACY` for that read.

::: deeper
**Where it lives.** Calendar conversion is in `RebaseDateTime` and the Parquet read and write paths (`ParquetVectorUpdaterFactory`, `ParquetWriteSupport`); the user-visible failure for the ambiguous case is a `SparkUpgradeException` with error class `INCONSISTENT_BEHAVIOR_CROSS_VERSION`. The calendar switch was SPARK-26651 and is described, with the date and timestamp types, in the Databricks post linked below.

**Parsing patterns.** Spark 3 also replaced `SimpleDateFormat` with `DateTimeFormatter`, which is stricter. `spark.sql.legacy.timeParserPolicy` default is `CORRECTED` since Spark 4.0 (it was `EXCEPTION`); a string that cannot be parsed raises `CANNOT_PARSE_TIMESTAMP` when ANSI is on and returns null when it is off, per the migration guide. `try_to_timestamp` is the explicit null-on-failure form.

**Daylight saving.** Local times that do not exist (the spring skip) or occur twice (the autumn repeat) are resolved by `java.time` rules, so converting an NTZ value to an instant in a named zone can shift by an hour at the transition. Another reason to store instants.

**`TIMESTAMP_NTZ` and files.** `spark.sql.parquet.inferTimestampNTZ.enabled` is `true` by default on 4.3.0: Parquet timestamps written as "not adjusted to UTC" are read as `TIMESTAMP_NTZ`. A type that changes between writer and reader is another source of schema conflict (topic above).

> **Interview:** "Two dashboards disagree on yesterday's revenue by 0.3%. Both read the same table." Model answer: suspect the day boundary. Check each query's `spark.sql.session.timeZone` and whether the day is computed with `to_date(ts)` in different zones; compare counts per UTC hour at the edge of the day. The fix is one definition: store UTC instants, convert once with an explicit zone at the reporting layer, and set the session time zone in a shared config so that no job depends on the machine it runs on.
:::

::: check
?? The same job gives different daily totals on two clusters. What is your first suspicion?
Different `spark.sql.session.timeZone`, defaulting to each driver's JVM zone, so day boundaries differ. Set it explicitly to UTC.

?? What is the difference between `TIMESTAMP` and `TIMESTAMP_NTZ`?
`TIMESTAMP` (LTZ) is an instant displayed in the session zone; `TIMESTAMP_NTZ` is a wall-clock value with no zone that never shifts.

?? When do the calendar rebase settings matter?
Only for dates and timestamps before 1582-10-15 written by Spark 2, Hive or other legacy writers, or when exchanging such values with legacy systems.
:::

::: resources
- Blog: [A comprehensive look at dates and timestamps in Spark 3.0](https://www.databricks.com/blog/2020/07/22/a-comprehensive-look-at-dates-and-timestamps-in-apache-spark-3-0.html) · types, calendars and time zones explained
- Docs: [Data types](https://spark.apache.org/docs/latest/sql-ref-datatypes.html) · `TIMESTAMP`, `TIMESTAMP_NTZ` and `DATE`
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · calendar and timestamp parser changes by version
- Docs: [Datetime patterns](https://spark.apache.org/docs/latest/sql-ref-datetime-pattern.html) · the pattern letters used in parsing and formatting
- Docs: [SPARK-26651](https://issues.apache.org/jira/browse/SPARK-26651) · the change to the Proleptic Gregorian calendar
:::

## Silent failures: wrong results with status success

Nothing below raises an error. Each bug is a correct execution of a query that does not mean what its author thought. They are found by comparison: against the previous run, against the source system, or between two paths that should agree. The two topics cover the bugs in joins, where row counts change, and the bugs in values and layout, where the rows are right and the numbers are not, followed by the habits that turn all of them into loud failures.

### Rows that vanish and rows that multiply

::: plain
Two clerks match customer cards against order slips. A slip with a blank customer field matches nothing, so it sits in a drawer unprocessed and nobody counts it. A customer who appears twice in the card index gets every one of their slips attached twice. The totals look plausible in both cases, which is why such errors survive for months.
:::

**Null keys never match.** In SQL, `NULL = NULL` is not true, it is unknown, and a join condition keeps a row only when it is true. So on an inner join every row whose key is null on either side disappears, and no error says so. Measured on Spark 4.3.0 with left keys `1, null, 2` and right keys `1, null`:

```python
l.join(r, "k").count()                 # 1  inner join: only k = 1 survives
l.join(r, l.k.eqNullSafe(r.k)).count() # 2  null-safe equality: null matches null
l.join(r, "k", "left").count()         # 3  left join: keeps all left rows, nulls on the right
```

The first count is what almost every pipeline wants for real keys. The point is to **know** the null rate of join keys. `eqNullSafe` (`<=>` in SQL) joins nulls with nulls, which is rarely the business intent: all unknown customers collapse into one giant group. Choose deliberately between dropping null keys, keeping them with a left join and handling them downstream, or replacing them with a sentinel that cannot clash with real keys.

**Type and format mismatches act like nulls.** A key stored as `'007'` on one side and `7` on the other, or as `STRING` with trailing spaces, or a `BIGINT` against a `DECIMAL`, either fails to match or is coerced in a way that changes equality. A join on a string key against an integer key makes Spark cast one side, and under ANSI a bad value raises instead of silently not matching. Normalise keys (trim, case, type) in one shared function and test unmatched counts.

**`NOT IN` and nulls.** `x NOT IN (subquery)` returns no rows at all when the subquery contains a single null, because `x <> NULL` is unknown for every x. On the same data, `a NOT IN (1, null)` over values `1, 2, null` returned `0` rows. `NOT EXISTS` or an anti join (`LEFT ANTI JOIN`) does what people expect and is the safe form. Spark has a special **null-aware anti join** path for the single-column `NOT IN` case, which keeps semantics correct but can be slow because it must broadcast and check for nulls; prefer `NOT EXISTS` for large inputs.

**Duplicate keys multiply rows.** An inner or left join on a key that is not unique on both sides produces the product of the matching rows: a key with 2 rows on the left and 3 on the right yields 6 rows, and an aggregate over the result counts each left row three times.

[[fig:dataerr_joins]]

The tell-tale is a revenue figure that jumps without a business cause, or a join result larger than either input. Typical roots: a "dimension" table that gained a second row per key (slowly changing dimensions without an `is_current` filter), a many-to-many bridge table, or the same file loaded twice. A reliable guard is to assert uniqueness on the side that must be unique and to compare `count(*)` before and after the join:

| Join | Expected row count | Alert when |
|---|---|---|
| fact LEFT JOIN dimension (key unique) | equals fact count | result count differs from fact count |
| fact INNER JOIN dimension | at most fact count | result is larger, or smaller than an agreed tolerance |
| fact JOIN fact on shared key | depends: review the key | never trusted without a uniqueness check |

> **Pitfall:** A `LEFT JOIN` followed by a filter on a right-side column in `WHERE` (`WHERE r.status = 'ok'`) removes the null-extended rows and turns the join into an inner join. Put such conditions in the `ON` clause when the left rows must be kept.

::: deeper
**How the planner treats nulls.** Equi-join keys are extracted by `ExtractEquiJoinKeys`; for a plain `=` the key expressions get a null filter pushed below the join (`isnotnull(k)`) by the optimizer rule `InferFiltersFromConstraints`, which also saves shuffle bytes. You can see it as `Filter isnotnull(k#3)` in the plan before the `Exchange`. Rows with null keys are removed **before** the shuffle, so they do not even travel. For null-safe equality the keys are compared with `<=>` semantics and nulls are kept. For skew, the opposite case matters: if a large share of rows have a null or default key, those rows all hash to one partition (see [Data skew: detection and fixes](#skew)); filtering or salting that key separately is the fix. Row-count assertions therefore also catch performance bugs.

**Detecting unintended explosions cheaply.** `df.groupBy(keys).count().filter("count > 1")` is an exact duplicate finder but costs a shuffle. For very large tables, `approx_count_distinct(key)` against `count(*)` gives a cheap estimate of duplication. Tools such as Deequ compute uniqueness and completeness metrics for exactly this purpose (see the checks topic below).

**Self-joins and window alternatives.** Many "join the table to itself" queries (latest row per key, previous value) are better written with a window function, which has no join key semantics to get wrong. The cost is a sort per key; the benefit is no row multiplication. If a self-join stays, alias both sides (see the self-join trap earlier).

**Idempotent loads.** Duplicates also come from the write side: a retried task or rerun job that appends the same rows twice looks identical to a many-to-many join in the totals. Overwrite by partition or `MERGE` on a key instead of append, see [Designing jobs for failure](#resilience).

> **Interview:** "A report shows 18% fewer orders than the source system. Walk me through it." A strong answer: compare counts step by step through the pipeline to find the step where rows are lost; at each join count rows with null, unmatched and mismatched-type keys; check for an inner join that should be a left join, a `WHERE` filter on a right-side column after a left join, a `NOT IN` against a nullable column, type or format mismatches in keys, and `ignoreCorruptFiles` or `DROPMALFORMED` on the read side. Then add a permanent reconciliation check (source count against target count with a tolerance) so the next loss alerts instead of being discovered.
:::

::: check
?? An inner join between two tables drops 4% of rows. Where do you look?
Null keys, keys with different types or formatting, and keys that exist only on one side. Count unmatched keys with a left anti join.

?? Revenue doubled after a dimension table was reloaded. Why?
Duplicate keys in the dimension multiplied the fact rows in the join. Assert key uniqueness and compare counts before and after.

?? Why can `x NOT IN (SELECT y ...)` return nothing?
If `y` contains a null the comparison is unknown for every row. Use `NOT EXISTS` or `LEFT ANTI JOIN`.
:::

::: resources
- Docs: [Joins and null semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · how nulls behave in comparisons, joins and `IN` subqueries
- Docs: [JOIN syntax](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · join types including semi and anti joins
- Docs: [Window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · the alternative to many self-joins
- Repo: [Deequ](https://github.com/awslabs/deequ) · data quality checks on Spark: completeness, uniqueness, size
- Book: [The Internals of Spark SQL: join planning](https://books.japila.pl/spark-sql-internals/) · key extraction and join selection
:::

### Wrong values: ties, floats, drift, overwrite and checks

::: plain
A teacher asks a class to line up by exam score and tells the first in line to hand out sweets. If two pupils tie, whoever happened to stand first gets the job today, and someone else tomorrow. Meanwhile the school office added a new column to the exam forms and the old forms still say "Math" where the new ones say "Maths", so some pupils have blanks in the report. Nothing is broken; the rules simply do not say enough.
:::

**Ties without a total order.** `row_number() OVER (PARTITION BY g ORDER BY ts)` assigns 1 to one row of each group, but when several rows share the smallest `ts`, **which** one gets 1 depends on the order the rows arrive in the window operator, and that order depends on partitioning, shuffle fetch order and task scheduling. The same input of three tied rows returned `a` when repartitioned to one partition and `c` with three:

```python
w = Window.partitionBy("g").orderBy("ts")                  # ties on ts: arbitrary winner
df.repartition(3).withColumn("rn", F.row_number().over(w)).filter("rn = 1")   # returned c; with 1 partition: a
w2 = Window.partitionBy("g").orderBy("ts", "id")           # total order: same answer every run
```

The same arbitrary choice hides in `first()`/`last()` without an order, `dropDuplicates(["k"])` (keeps some row per key), `limit` without `ORDER BY`, and `groupBy().agg(max_by...)` on ties. The fix is always a **total order**: add the tiebreaker column (a unique id, or a deterministic hash of the row), and for "latest row per key" order by the version column and then a stable id. The pitfall is worse in streaming or retried tasks, where a recomputed partition may choose differently from the first run, giving two different "truths" in one table.

**Floating-point sums.** Addition of doubles is not associative: `(a + b) + c` can differ from `a + (b + c)` in the last bits. A distributed sum adds partial results in the order the partitions finish, so the same 100,000 random doubles summed with 1, 3 and 7 partitions gave `50018362225.97423`, `50018362225.97382` and `50018362225.97376`: equal to about 12 significant digits and different after that. The difference is harmless for statistics and harmful in two places: equality checks between two systems (`==` on an aggregate), and money. For money use `DECIMAL(p,s)`, where Spark sums exactly (`0.1 + 0.2` as decimals is `0.3`, as doubles `0.30000000000000004`), and compare floats with a tolerance. Watch the precision: a decimal sum can overflow its type, which under ANSI is the loud `NUMERIC_VALUE_OUT_OF_RANGE`.

**Schema drift.** A producer renames `amount` to `amt` for new data. A job reading with a fixed schema `id INT, amount DOUBLE` runs fine on both days and returns `amount = null` for the new day: no error, no warning. Parquet and JSON readers look columns up by name; a name that is missing is a null, by design, because that is how added columns work. Inferred schemas fail the other way: reading without a schema returned both `amount` and `amt`, each half null. Guard against drift at ingestion: compare the file schema with the expected schema and fail or alert on any difference, check the **null rate** of each important column against its history (a column that was 0% null and is now 100% is drift), and keep schemas in a contract that producers must change through review. `NOT NULL` in a declared schema is not a guarantee on read; Spark treats it as a hint for optimisation.

**The overwrite bug that appended.** Overwriting a partitioned table should replace the rewritten partitions. In Spark 4.1.0 and 4.1.1, `INSERT OVERWRITE` in dynamic partition-overwrite mode could append to the partitions instead of replacing them when the job used the cloud committer protocol `PathOutputCommitProtocol` (Spark picks it automatically when the `spark-hadoop-cloud` module is on the classpath and the committer settings are empty; the JIRA report also mentions HDFS). A rerun of the job then doubled the data for that partition, with no error. The Spark 4.2.0 release notes list the fix (SPARK-56588, which JIRA also lists as fixed in 4.1.2 and 4.0.3; "Fix PathOutputCommitProtocol dynamic partition overwrite so INSERT OVERWRITE replaces rather than appends partitions"). The general lesson stands regardless of version: after changing the committer or upgrading, rerun a job on a copy and compare row counts, and prefer table formats whose overwrite is an atomic metadata operation (see [Data sources, file formats and layout](#io) for committers, and [lakehouse formats](index.html#lakehouse)).

**Make silent bugs loud.** Four cheap checks catch most of what this section describes, and they cost one extra aggregation each:

| Check | What it catches | How |
|---|---|---|
| Row count against the previous run or the source | Lost rows, duplicates, skipped files | Compare with a tolerance; fail outside it |
| Null rate on key and measure columns | Schema drift, unmatched joins, bad parses | `avg(CASE WHEN c IS NULL THEN 1 ELSE 0 END)`, alert on jumps |
| Uniqueness of primary keys | Duplicate loads, many-to-many joins | `count(*)` against `count(DISTINCT key)` |
| Rejected-record counter | `_corrupt_record`, ANSI quarantines, skipped files | Write rejects to a table and alert when count > 0 |

Run them **before publishing**: write to a staging location, check, then swap or commit. A check that runs after the dashboard has refreshed only documents the damage. Libraries such as Deequ (Spark, Scala) express these as declared constraints (completeness, uniqueness, size, ranges) and compute the metrics in one pass over the data.

::: deeper
**Why ordering is not stable.** After an `Exchange` the rows of a partition arrive from many map outputs in fetch order, which depends on network timing (see [Shuffle internals](#shuffle) for the fetch path). A `SortExec` sorts by the requested keys only, so tied rows keep whatever relative order they arrived in; there is no implicit second key. AQE, a changed partition count or a retried task can all change that arrival order, which is why a bug that "never happened before" appears after an unrelated tuning change.

**Floating-point and `sum` over decimals.** Decimal sums widen the precision (`sum` of `DECIMAL(10,2)` becomes `DECIMAL(20,2)`), so overflow needs 10^18 scale; the realistic decimal bug is `DECIMAL(p,s)` casts that round (`cast(x AS DECIMAL(10,2))` rounds half-up) or silently differ from the source system's rounding. Reconcile with the source on the sum, not only the count.

**Idempotency and exactly-once effects.** A write is safe to rerun when its result depends only on the input and its target is replaced, not appended. For file sinks that means deterministic output paths per partition or a table-format `MERGE`/`replaceWhere`-style overwrite; for streaming sinks it means the checkpointed batch id, covered in [Checkpointing, fault tolerance and exactly-once](#ft).

**A note on Deequ.** Deequ's published design (Schelter et al., VLDB 2018) computes data-quality metrics as incremental aggregates so that a check on tomorrow's data reuses yesterday's state; this also makes anomaly detection on metric history cheap. Expectations-style Python tools provide similar checks at a smaller scale. Either way, the metric history is what turns a one-off assertion into a regression alarm.

> **Interview:** "Our nightly totals changed by a few cents after a harmless refactor. Is that a bug?" A model answer: probably not a bug in logic but a change in floating-point summation order caused by different partitioning, so doubles are the real issue. Confirm by recomputing with `DECIMAL`, or compare with a tolerance. For money columns the proper fix is decimal types end to end, and reconciliation against the ledger with an exact comparison. Also verify that nothing else changed in the refactor: ties without a total order, or a join that now multiplies rows, can also move sums, but those change by whole rows, not by cents.
:::

::: check
?? A "latest record per key" job returns different rows on reruns. Why, and what is the fix?
Ties on the ordering column let the window or `dropDuplicates` pick an arbitrary row. Add a tiebreaker so the order is total.

?? Why is `sum` over doubles not reproducible across runs, and when does it matter?
Floating-point addition is not associative and partition results are combined in varying order. It matters for money and for exact equality checks; use `DECIMAL` and tolerances.

?? A column became 100% null after a producer deploy and nothing failed. What guards would have caught it?
A schema comparison at ingestion and a null-rate check against history, run before publishing.
:::

::: resources
- Repo: [Deequ](https://github.com/awslabs/deequ) · data quality checks on Spark
- Paper: [Automating large-scale data quality verification](https://www.vldb.org/pvldb/vol11/p1781-schelter.pdf) · the Deequ design: metrics, constraints, incremental computation
- Docs: [Spark 4.2.0 release notes](https://spark.apache.org/releases/spark-release-4-2-0.html) · lists the dynamic partition overwrite fix for `PathOutputCommitProtocol`
- Docs: [Spark SQL window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · ordering, frames and `row_number`
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · check it before upgrading when overwrite or cast behaviour matters
- Docs: [Error conditions reference](https://spark.apache.org/docs/latest/sql-error-conditions.html) · classes to alert on instead of message text
:::

## Wrap-up

### Cheat sheet

| Topic | What to remember |
|---|---|
| Error class | The text in `[BRACKETS]`; stable, documented, readable in PySpark with `getCondition()`; alert on it |
| `AnalysisException` | Raised on the driver before any task; names, types and column counts |
| `AMBIGUOUS_REFERENCE` | Join on the column name, or alias both sides; never `a.join(a, a.id == a.id)` |
| ANSI mode | `spark.sql.ansi.enabled` is `true` by default since 4.0; bad casts, divide by zero and overflow fail |
| `try_*` functions | `try_cast`, `try_divide`, `try_add`, `try_to_timestamp`: null on failure, chosen per expression |
| `UNION` | By position with type coercion; use `unionByName` |
| Parquet type conflict | Widening works (`INT` file read as `long`), narrowing fails; `mergeSchema` merges columns, not types |
| Corrupt and missing files | `spark.sql.files.ignoreCorruptFiles` and `ignoreMissingFiles` default `false`; enabling hides data loss |
| Malformed CSV/JSON | `PERMISSIVE` (default), `DROPMALFORMED`, `FAILFAST`; include `_corrupt_record` and cache before filtering on it |
| Session time zone | `spark.sql.session.timeZone` defaults to the driver JVM zone; set it to `UTC` on every job |
| `TIMESTAMP` vs `TIMESTAMP_NTZ` | Instant displayed in the session zone vs wall-clock value that never shifts |
| Calendar rebase | Only dates before 1582-10-15; `datetimeRebaseModeInRead` and `InWrite` are `CORRECTED` on 4.3.0 |
| Null join keys | Inner joins drop them; `<=>` matches them; `NOT IN` with a null returns nothing |
| Duplicate keys | Join multiplies rows (2 x 3 = 6); assert uniqueness and compare counts |
| `row_number` and ties | Add a tiebreaker column for a total order |
| Floating-point sums | Order-dependent beyond about 12 digits; `DECIMAL` for money |
| Schema drift | Renamed field reads as null under a fixed schema; compare schemas and null rates |
| Overwrite via `PathOutputCommitProtocol` | Bug in 4.1.0 and 4.1.1, fixed in 4.1.2 and 4.2.0 (SPARK-56588); verify counts after committer or version changes |
| Four cheap checks | Row count, null rate, key uniqueness, rejected-record count, run before publishing |

### Practice

::: try
**1. Make the bad record visible.** A JSON feed has lines with a wrong type and an occasional truncated line. Your job currently uses `.schema("id BIGINT, amount DOUBLE").json(path)` and nobody has noticed. Change the read so that bad records are kept, counted and stored for inspection.
:::

?? A solution to 1
Add `_corrupt_record STRING` to the schema, keep `mode` as `PERMISSIVE`, call `.cache()` on the DataFrame, split it with `filter("_corrupt_record IS NULL")` and `IS NOT NULL`, write the second part to a quarantine path and alert when its count is above zero. Without the extra column, bad lines silently become nulls.

::: try
**2. Which setting?** For each symptom give the first setting or function to look at: (a) after an upgrade `CAST_INVALID_INPUT` appears on a string column; (b) daily totals differ by a few thousand rows between two clusters; (c) a legacy Hive table shows dates before 1582 shifted by days; (d) a read fails with `FAILED_READ_FILE.PARQUET_COLUMN_DATA_TYPE_MISMATCH`.
:::

?? Answer to 2
(a) `try_cast` or cleaning the source; `spark.sql.ansi.enabled` only as a bridge. (b) `spark.sql.session.timeZone` on each cluster. (c) `spark.sql.parquet.datetimeRebaseModeInRead` set to `LEGACY` for that read. (d) The read schema: use the wider type, or find the odd file from the path in the message.

::: try
**3. Production incident.** Monday's revenue report is 11% higher than Friday's trend suggests, and the job log shows success. The only change last week was reloading the customer dimension. Find the cause and write the permanent fix.
:::

?? A solution to 3
Compare row counts before and after the customer join: if the result has more rows than the fact table, the reloaded dimension contains duplicate keys (for example two rows per customer after a slowly-changing update without the current-row filter), multiplying fact rows. Confirm with `groupBy("customer_id").count().filter("count > 1")` on the dimension. Fix the load (deduplicate, keep one current row per key) and add a permanent check: assert key uniqueness on the dimension and equality of fact count before and after the join, run before the report table is published.

::: try
**4. Deterministic latest row.** A table of events `(user_id, event_ts, event_id)` must keep the latest row per user. Some users have several events with the same `event_ts`. State the window specification that gives the same answer on every run, and say how you would test it.
:::

?? A solution to 4
Partition by `user_id` and order by `event_ts DESC, event_id DESC`, take `row_number() = 1`. The unique `event_id` makes the order total. To test, run the job twice with different `repartition` counts and with `spark.sql.shuffle.partitions` changed, and assert the outputs are equal; also assert `count(*) = count(DISTINCT user_id)` on the result.

### What comes next

Everything here assumed a single run where the cause could be found afterwards. Production jobs also get preempted executors, late files, retried tasks and reruns, and correctness then depends on the design: idempotent writes, safe retries, checkpoints, quarantine paths and reconciliation. The next section, [Designing jobs for failure](#resilience), turns the checks and the loud-versus-silent distinction from this section into a design for jobs that survive failures without corrupting their output.
