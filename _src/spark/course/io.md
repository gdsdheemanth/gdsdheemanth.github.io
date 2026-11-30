This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why I/O dominates

::: plain
In most Spark jobs, reading and writing data takes more time than computing on it. The biggest wins therefore come from reading less: fewer files, fewer columns, fewer rows. Three mechanisms do that, and they all depend on how data is stored: **column pruning**, **predicate pushdown** with file statistics, and **partition pruning**.
:::



### Inside a Parquet file

[[fig:parquetLayout]]

A Parquet file is organised like this:

- The file is split into **row groups** (commonly 128 MB of uncompressed data each).
- Inside a row group, each column is stored as a **column chunk**, so all values of one column sit together.
- Each column chunk is made of **pages** (around 1 MB), the unit of encoding and compression.
- Values are first **encoded**, typically with a dictionary (store each distinct value once and replace values with small integer ids) and run-length encoding (store "the next 5,000 values are id 3"), then **compressed** with snappy, zstd or similar.
- The **footer** at the end holds the schema and, per row group and column, **statistics**: min, max and null count. Optional bloom filters can also be stored.

When Spark reads `SELECT amount FROM orders WHERE country = 'IN'`, it:

1. reads the footer;
2. reads only the `amount` and `country` column chunks (**column pruning**);
3. skips any row group whose `country` min/max shows it cannot contain `'IN'` (**predicate pushdown**);
4. decodes the remaining pages in batches with the **vectorized reader**.

Statistics only skip data if values are clustered. If `country` is randomly spread, every row group has min `'AE'` and max `'ZA'` and nothing is skipped. Sorting or clustering data by commonly filtered columns before writing makes skipping effective.

Two finer-grained skipping structures exist when the writer produced them: **page indexes** (per-page min/max, so a reader can skip pages inside a row group) and **bloom filters** (per column chunk, ideal for point lookups such as `WHERE user_id = 42` on unsorted, high-cardinality columns). Bloom filters are enabled per column at write time, for example `.option("parquet.bloom.filter.enabled#user_id", "true")`.

The vectorized reader fills batches of 4096 rows (`spark.sql.parquet.columnarReaderBatchSize`); nested columns are vectorized in current releases, and anything unsupported falls back to the slower row reader. Schema handling is name-based: Spark takes the schema from a single file unless you ask for `mergeSchema` (off by default, because it reads every footer).

> **Tip:** Check the scan node in `explain("formatted")`. `PushedFilters` lists filters handed to Parquet, `PartitionFilters` lists directory pruning, and `ReadSchema` shows the columns read. A filter wrapped in a UDF or a cast on the column will not appear there.

### Partitioned directories

```text
s3://lake/events/event_date=2026-11-12/part-00000.parquet
s3://lake/events/event_date=2026-11-13/part-00000.parquet
```

Writing with `partitionBy("event_date")` creates one directory per value. A query with `WHERE event_date = '2026-11-13'` reads one directory and never lists the rest. This is **partition pruning**, and it is the most effective optimization for time-based data.

Choose partition columns carefully:

- **Filter on it often.** Partitioning by a column nobody filters on only fragments files.
- **Low to moderate cardinality.** Dates are ideal. User ids, minutes or free text create millions of tiny directories.
- **Aim for large files per partition.** If a day has 2 GB, a few files of 256 MB-1 GB is ideal; 2,000 files of 1 MB is not.

> **Pitfall:** `WHERE to_date(event_ts) = '2026-11-13'` on a table partitioned by `event_date` does not prune, because the filter is not on the partition column. Filter on the partition column itself.

### Writing files of a sensible size

The number of files you write is roughly **number of write tasks × number of partition values each task holds**. A job with 400 shuffle partitions writing 30 days, where every task has rows from every day, writes about 12,000 files. Fix it by clustering rows of the same partition value into the same tasks first:

```python
(df.repartition("event_date")                       # all rows of a day in one task
   .write.partitionBy("event_date").mode("overwrite").parquet(path))

# Large days need several files: add a salt or cap records per file
(df.repartition("event_date", (F.rand() * 8).cast("int"))
   .write.option("maxRecordsPerFile", 5_000_000).partitionBy("event_date").parquet(path))
```

With AQE on, the `REBALANCE` hint (`df.hint("rebalance", "event_date")`) asks Spark to produce evenly sized output partitions, splitting any that are too large.

**Overwrite semantics.** With the default `spark.sql.sources.partitionOverwriteMode=static`, `mode("overwrite")` on a partitioned path deletes every existing partition first. Set it to `dynamic` so only partitions present in the new data are replaced. This is what makes daily jobs idempotent.

### Bucketing

Bucketing (`bucketBy(64, "user_id").saveAsTable(...)`) pre-hashes rows into a fixed number of files per partition. Two tables bucketed the same way on the join key can be joined without shuffling either side. It works only through the catalog (`saveAsTable`), both sides must match, and it is fragile in practice. Table formats offer more robust versions, such as Iceberg's storage-partitioned joins.

### Row formats and text formats

- **Avro** is row-oriented with an embedded schema and well-defined schema evolution; ideal for Kafka messages and write-heavy landing data. Read it with `spark.read.format("avro")` or decode columns with `from_avro`.
- **Protobuf** is decoded with `from_protobuf` using a descriptor file.
- **CSV and JSON** are slow (text parsing, no statistics) and need schemas. The `mode` option controls bad records: `PERMISSIVE` keeps them with nulls and puts the raw text in `_corrupt_record`, `DROPMALFORMED` drops them, `FAILFAST` stops the job. `badRecordsPath` (on some platforms) saves them separately.
- **Compression and splitting.** Parquet compresses internally per page, so files stay splittable. A whole-file gzip CSV cannot be split: one task must read the entire file, whatever its size.

### Small files, listing and object stores

Every file costs a request to open and an entry to list. Spark packs small files into one task using `spark.sql.files.openCostInBytes` (4 MB), but listing millions of objects still runs on the driver (or a parallel listing job) and can take minutes. Table formats avoid listing by tracking files in metadata.

On S3, output must be committed without relying on rename. Spark 4.1 enables the S3A **magic committer** for all buckets by default, which writes data as multipart uploads and completes them only at job commit.

### Other sources

**JDBC.** Without partitioning options a JDBC read is one task on one connection:

```python
df = (spark.read.format("jdbc")
      .option("url", url).option("dbtable", "orders")
      .option("partitionColumn", "order_id").option("lowerBound", 1).option("upperBound", 50_000_000)
      .option("numPartitions", 16).option("fetchsize", 10_000)
      .load())
```

The bounds only decide how the range is split into 16 queries; rows outside them are still read by the first and last partition. Too many partitions can overload the database, and writes have the same problem: each partition opens its own connection.

**Generic file options** apply to all file sources: `recursiveFileLookup`, `pathGlobFilter`, `modifiedBefore` and `modifiedAfter`, `ignoreCorruptFiles` and `ignoreMissingFiles`. The hidden `_metadata` column exposes each row's file path, size and modification time.

**Python Data Source API** (Spark 4.0) lets you write a custom source or sink as Python classes, including streaming readers, with filter pushdown from 4.1.

### Check yourself

::: check
?? When does a Parquet bloom filter help, and when does it exist?
For point lookups on unsorted, high-cardinality columns, where min/max statistics cannot skip anything. It exists only if the writer was told to build it for that column.


?? What three mechanisms reduce the data a Parquet query reads?
Column pruning (read only needed column chunks), predicate pushdown using row-group statistics and bloom filters, and partition pruning of directories.

?? Why might predicate pushdown skip nothing even though the filter is very selective?
If values are not clustered, every row group's min/max range covers the value, so no row group can be skipped. Sort or cluster by the filter column.

?? A daily job writes 15,000 small files. How do you fix it?
Repartition by the partition column (plus a salt for big partitions) before writing, use the REBALANCE hint or maxRecordsPerFile, and compact existing files.

?? Why did `mode("overwrite")` delete partitions you did not intend to touch?
Static partition overwrite mode deletes all partitions; set partitionOverwriteMode to dynamic or use a V2 overwritePartitions write.

?? What do `lowerBound` and `upperBound` do in a JDBC read?
They only define how the column range is split across partitions; they do not filter rows.

?? Why is a single 20 GB gzip CSV slow to read?
Gzip is not splittable, so one task reads the whole file; recompress or split it upstream, or repartition right after reading.
:::

## File formats

The essentials of this area, one topic at a time.

### Parquet internals: row groups, column chunks, pages, dictionary and RLE encoding, footer statistics

A Parquet file is split into row groups (often 128 MB); each holds one column chunk per column, made of pages. Columns are encoded (dictionary, run-length) then compressed, and the footer holds the schema and min/max statistics per chunk.

### Predicate pushdown and column pruning using Parquet min/max stats and bloom filters

Spark reads only the needed columns and skips row groups whose statistics show no match. Sorting data by a filter column makes skipping far more effective.

### Vectorized Parquet and ORC readers

Decode a batch of values per column at a time into columnar batches, which is much faster than row by row. Some nested types fall back to the slower path.

### ORC: stripes, indexes, bloom filters

Similar to Parquet: stripes with column streams, lightweight indexes and optional bloom filters. Common in Hive ecosystems.

### Avro: row format, schema evolution, `from_avro` / `to_avro`

Row-oriented binary format with an embedded schema, ideal for Kafka messages and write-heavy pipelines, poor for analytics.

### Protobuf: `from_protobuf` / `to_protobuf`

Decode and encode Protobuf messages (3.4+), for example from Kafka, using a descriptor file or compiled class.

### CSV and JSON: schema inference cost, `mode` (PERMISSIVE, DROPMALFORMED, FAILFAST), `_corrupt_record`, `badRecordsPath`

PERMISSIVE keeps bad rows with nulls and the raw text in `_corrupt_record`; DROPMALFORMED drops them; FAILFAST stops the job.

### Compression codecs: snappy, zstd, gzip, lz4; splittable vs not

Parquet compresses inside the file, so any codec stays splittable. A whole-file gzip CSV cannot be split, so one task must read it all.

### Gotcha: a single 10 GB gzip CSV is read by one task because gzip is not splittable

Fix by recompressing with a splittable layout, splitting the file upstream, or reading once and repartitioning before heavy work.

### Schema evolution and `mergeSchema`

Parquet can add columns over time; `mergeSchema=true` reconciles file schemas at a cost of reading all footers. Table formats handle evolution far better.

### Nested schema pruning, and what blocks pushdown (casts, UDFs, non-deterministic filters)

Spark can read only the nested fields used. Filters wrapped in casts or UDFs, or non-deterministic filters, cannot be pushed to the scan.

### File listing and partition discovery: InMemoryFileIndex, parallel listing, metastore partition pruning

Listing millions of files is slow on object stores and runs on the driver (or as a parallel job above a threshold). Catalog-managed partitions and table formats avoid listing.

### Page indexes (`ColumnIndex`, `OffsetIndex`) and Parquet bloom filters

Besides row-group min/max statistics, a writer can store per-page min/max (page indexes) and per-column bloom filters. Page indexes let the reader skip pages inside a row group; bloom filters answer "is this value definitely absent?" for point lookups on unsorted, high-cardinality columns (no false negatives, occasional false positives). Both exist only if the writer produced them; bloom filters are enabled per column with writer options such as `parquet.bloom.filter.enabled#user_id`.

### Vectorized Parquet reader: batch size and fallbacks

`spark.sql.parquet.enableVectorizedReader` (true) decodes column chunks into `ColumnarBatch`es of `spark.sql.parquet.columnarReaderBatchSize` (4096) rows. Nested columns can be vectorized too (`spark.sql.parquet.enableNestedColumnVectorizedReader`, added in 3.3, on by default in current releases); unsupported cases fall back to the slower row-based reader.

### Schema merging is off by default

Without a declared schema, Spark takes the schema from a single file. `mergeSchema` (read option, or `spark.sql.parquet.mergeSchema`, default false) reads every footer and unions the schemas, which can take minutes on large directories. Prefer a declared schema or a table format that stores the schema.

### Schema evolution in raw Parquet: what is safe

Parquet columns are matched by name. Adding a column is safe (old files read as null) and widening some types works, but a rename looks like a drop plus an add, and narrowing or changing types fails or returns nulls. Table formats handle renames with column mapping (Delta) or field ids (Iceberg).

### INT96 timestamps and datetime rebase settings

INT96 is the legacy timestamp encoding written by Hive, Impala and old Spark. Files from Spark 2.x or legacy Hive with dates before 1582 (or INT96 timestamps before 1900) may need `spark.sql.parquet.datetimeRebaseModeInRead` or `int96RebaseModeInRead` set to `LEGACY` or `CORRECTED`; otherwise Spark raises an error asking you to choose.

## Layout

The essentials of this area, one topic at a time.

### Hive-style partitioning and partition pruning

Directories like `date=2026-11-13/` let Spark skip whole folders when you filter on the partition column.

### Choosing partition columns: cardinality, query patterns, file counts

Partition by columns you filter on that have low-to-moderate cardinality (often date). Too many partitions creates millions of tiny files.

### Bucketing: when it removes shuffles, why it is rarely used outside Hive tables

Pre-hashing a table into N buckets lets joins and aggregations on the bucket key skip the shuffle, but both sides must match bucket specs and it only works through the catalog.

### Static vs dynamic partition overwrite (`spark.sql.sources.partitionOverwriteMode`)

STATIC (default) deletes every partition matching the static spec before writing, which can wipe a whole table. DYNAMIC replaces only the partitions present in the new data.

### Target file size, `maxRecordsPerFile`, and repartitioning before writes

Aim for files of roughly 128 MB to 1 GB. Repartition by the partition column before writing to get one or a few files per partition.

### Sorting within files for better skipping (Z-order, Hilbert, liquid clustering in table formats)

Clustering related values together makes min/max statistics narrow, so filters skip more data. Multi-dimensional curves help when you filter on several columns.

### `spark.sql.files.maxRecordsPerFile` (0 = unlimited)

Caps the rows each output file can hold, so one large write task produces several files instead of one huge file. A cheap guard against oversized files without changing the partition count.

## Generic file options and other formats

The essentials of this area, one topic at a time.

### `recursiveFileLookup`, `pathGlobFilter`, `modifiedBefore` / `modifiedAfter`

Read nested folders without partition discovery, filter file names by glob, or load only files modified in a time range.

### `ignoreCorruptFiles` and `ignoreMissingFiles`

Skip unreadable or deleted files instead of failing. Useful for messy landing zones, but it can hide data loss, so log it.

### File metadata: the hidden `_metadata` column and `input_file_name()`

`_metadata` exposes file path, name, size and modification time per row for lineage and debugging.

### Built-in XML source (4.0), text, `binaryFile` and image sources

XML became built-in in 4.0. `binaryFile` loads whole files as bytes, useful for images or PDFs.

## Other sources

The essentials of this area, one topic at a time.

### JDBC reads: `partitionColumn`, `lowerBound`, `upperBound`, `numPartitions`, `fetchsize`, pushdown

Without these options a JDBC read is one task over one connection. The bounds only decide partition strides; they do not filter rows.

### JDBC writes: `batchsize`, isolation level, and why parallel writes can overload a database

Each partition opens its own connection. Coalesce to a number of partitions the database can handle.

### Cloud object stores: S3A configs, S3 magic committer (default since 4.1), retries and throttling

Committers avoid slow and unsafe renames on S3. Throttling (503 Slow Down) appears with many small files or hot prefixes.

### Python Data Source API (4.0): writing custom batch and streaming sources in Python, filter pushdown (4.1)

Implement a reader or writer as Python classes and register it, without writing Scala.

### DataSource V2 API: `TableProvider` → `Table` → `ScanBuilder` → `Scan` → `PartitionReader`

A V2 connector negotiates at planning time. ScanBuilder mix-ins accept pushed filters, required columns, limits and aggregates; `pushFilters` returns the filters the source cannot fully handle, and Spark keeps those as a Filter above the scan. Writes go through `BatchWrite`: tasks return commit messages and the driver commits or aborts the whole write.

### Built-in file sources still use the V1 path

`spark.sql.sources.useV1SourceList` (avro, csv, json, kafka, orc, parquet, text by default) keeps these on the mature V1 `FileFormat` path, so a plain Parquet scan shows `FileSourceScanExec` rather than `BatchScanExec`. Catalog tables from V2 connectors such as Iceberg use `BatchScanExec`.
