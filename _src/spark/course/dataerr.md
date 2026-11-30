This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Loud failures and silent ones

::: plain
Data problems come in two kinds. **Loud** ones fail the job: a bad cast, a schema conflict, a corrupt file. They are annoying but safe. **Silent** ones succeed and produce wrong numbers: dropped rows, duplicates, shifted time zones. Those reach dashboards and decisions. A senior engineer designs pipelines so silent problems become loud.
:::



### Analysis errors

`AnalysisException` happens at planning time, before any data is read:

- `[UNRESOLVED_COLUMN.WITH_SUGGESTION] A column ... cannot be resolved`: typo, wrong case, or the column was renamed upstream.
- `[AMBIGUOUS_REFERENCE]`: after a join both sides have a column with that name. Join on a list of column names, or alias the DataFrames and select qualified columns.
- Schema mismatches in `unionByName`, `insertInto` or table writes.

### ANSI errors after upgrading to Spark 4

Because ANSI mode is on by default since Spark 4.0, these now fail instead of returning null or wrapping silently:

```text
[CAST_INVALID_INPUT] The value 'N/A' of the type "STRING" cannot be cast to "INT"
[DIVIDE_BY_ZERO] Division by zero. Use `try_divide` to tolerate divisor being 0
[ARITHMETIC_OVERFLOW] long overflow
```

Decide per case: clean the data, quarantine bad rows, or use `try_cast`, `try_divide`, `try_to_timestamp` when null is the correct answer. Each error names the expression and its position.

### Schema and file problems

- **`Parquet column cannot be converted`**: different files store the same column with different types (int vs long, or string vs decimal), often after an upstream change. Rewrite old files, cast on read with an explicit schema, or use a table format that manages schema evolution.
- **Corrupt or truncated files**: `spark.sql.files.ignoreCorruptFiles=true` (and `ignoreMissingFiles`) skip them. This keeps the job running but silently drops data, so log and alert when it happens.
- **Malformed CSV/JSON**: in `PERMISSIVE` mode, include a `_corrupt_record` column in the schema and route rows where it is not null to a quarantine table.

```python
schema = "id BIGINT, amount DOUBLE, _corrupt_record STRING"
raw = spark.read.schema(schema).option("mode", "PERMISSIVE").json(path).cache()
good = raw.filter(F.col("_corrupt_record").isNull()).drop("_corrupt_record")
bad = raw.filter(F.col("_corrupt_record").isNotNull())
bad.write.mode("append").json(quarantine_path)
```

(Spark requires caching before filtering on `_corrupt_record` alone, because it cannot be queried by itself from the raw source.)

- **Old dates**: Spark 3 switched to the Proleptic Gregorian calendar. Dates before 1582 (and some old timestamps) written by Spark 2 or legacy Hive may need `spark.sql.parquet.datetimeRebaseModeInRead` set to `LEGACY` or `CORRECTED`.

### Silent correctness bugs

| Bug | How it happens | How to catch it |
|---|---|---|
| Rows vanish | Inner join on keys with nulls or type mismatches | Compare row counts before and after joins |
| Rows multiply | Duplicate keys on both join sides | Assert key uniqueness on dimension tables |
| Results differ between runs | `row_number` without a total order, `first`, `limit`, `dropDuplicates` keeping an arbitrary row | Add deterministic tiebreakers |
| Sums differ slightly | Floating-point addition in a different order | Use DECIMAL for money |
| Columns become all null | Upstream renamed a field; a fixed schema reads it as missing | Schema checks at ingestion; null-rate alerts |
| Times shifted by hours | Session time zone differs between jobs | Set `spark.sql.session.timeZone` explicitly |
| Partitions overwritten | Static partition overwrite mode | Dynamic overwrite or table-format replace |

> **Tip:** Add three cheap checks to every important job: row counts against the previous run (with a tolerance), null rates on key columns, and uniqueness of primary keys. They catch most silent bugs before anyone else does.

### Check yourself

::: check
?? After a join, a report shows 18% fewer orders than the source. What do you suspect?
An inner join dropped rows whose keys were null, mismatched in type or format, or missing from the other table; compare counts per step and check unmatched keys.

?? Revenue doubled overnight with no business reason. What do you check first?
Duplicate keys in a joined table (many-to-many) and duplicate loads from a retried non-idempotent write.

?? How do you handle malformed JSON without failing or silently dropping it?
Read in PERMISSIVE mode with a `_corrupt_record` column, cache, and route corrupt rows to a quarantine location with alerts.

?? Why is `ignoreCorruptFiles=true` dangerous?
It silently skips data; without logging and alerts you will not know records are missing.

?? A Spark 4 upgrade fails with `CAST_INVALID_INPUT`. What are your options?
Clean or quarantine the bad values, or use `try_cast` where null is correct; disabling ANSI mode is only a temporary fallback.
:::

## Errors

The essentials of this area, one topic at a time.

### `AnalysisException`: unresolved column, ambiguous reference after join

Raised at planning time. Check spelling and case, and alias DataFrames before self-joins.

### `[CAST_INVALID_INPUT]`, `[DIVIDE_BY_ZERO]`, `[ARITHMETIC_OVERFLOW]` under ANSI mode

Bad data that used to become null now fails the job. Clean it or use `try_*` functions.

### Parquet schema mismatch: `Parquet column cannot be converted`

Files written with different types for the same column. Rewrite the old files, cast on read, or let a table format manage evolution.

### Corrupt or truncated files: `spark.sql.files.ignoreCorruptFiles`, `ignoreMissingFiles`

Skip unreadable files, but log and alert, because you are silently dropping data.

### Malformed CSV/JSON records and `_corrupt_record`

Route corrupt records to a quarantine table instead of failing or silently dropping them.

### Datetime rebase errors for old dates (Julian vs Proleptic Gregorian)

Spark 3 switched calendars; very old dates written by Spark 2 or Hive may need `spark.sql.parquet.datetimeRebaseModeInRead` settings.

### Time-zone bugs from session time zone vs data time zone

Timestamps parsed without a zone are interpreted in the session time zone; set it explicitly (usually UTC) on every job.

## Silent correctness bugs

The essentials of this area, one topic at a time.

### Nulls in join keys dropping rows

Rows silently disappear from inner joins; count before and after joins.

### Duplicate rows from many-to-many joins

Duplicate keys multiply rows; assert key uniqueness on dimension tables.

### Non-deterministic `row_number` without a total order

Ties in the ordering column make the chosen row differ between runs; add a tiebreaker.

### Floating-point aggregation order differences

Sums of doubles can differ slightly between runs because addition order changes; use decimals for money.

### Schema drift silently nulling columns

A renamed upstream field reads as null with a fixed schema; validate schemas at ingestion.

### INSERT OVERWRITE through PathOutputCommitProtocol used to append instead of replacing partitions (fixed in 4.2)

Check the migration notes for your version when overwrite behaviour matters.
