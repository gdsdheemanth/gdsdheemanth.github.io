This section is for engineers who write DataFrame jobs and now need to understand what happens between the storage system and the first operator: how files are laid out, which bytes Spark actually reads, how output is written and committed, and how non-file sources plug in. It assumes [Spark SQL language and catalogs](#sql) (tables, partitions and the catalog), the physical-plan reading skills from earlier sections, and the idea of a stage and a task. Most Spark time is I/O, and senior interviews separate candidates who say "use Parquet" from those who can explain why a query read 3 GB instead of 300 GB.

**What you will be able to do afterwards**

- Describe a Parquet file from footer to page, and explain which of column pruning, partition pruning, row-group statistics, page indexes and bloom filters applies to a given query, and why one may do nothing.
- Read `explain("formatted")` for a scan (`PushedFilters`, `PartitionFilters`, `ReadSchema`) and name what blocks pushdown.
- Choose formats and codecs (Parquet, ORC, Avro, Protobuf, CSV, JSON) and handle bad records, schema inference cost, schema evolution and legacy timestamps.
- Design partition columns, write files of a sensible size, pick the right partition overwrite mode, and decide when bucketing is worth it.
- Configure parallel JDBC reads and writes without hurting the database, understand committers on object stores, and write a custom source with the Python Data Source API or understand the DataSource V2 chain.

**The mental model.** Reading data is a funnel. Spark starts with everything under a path and applies cheap, coarse filters first: directory names (partition pruning), then file footers (row-group statistics), then finer structures (page indexes, bloom filters), then only the columns the query needs. Each layer works only if the writer prepared it: the data must be laid out in directories, clustered by the filter column, and written with statistics. Writing is the mirror image: the number and size of files is decided by how many tasks hold rows of each partition value. Everything below is a refinement of "read less on the way in, write well-shaped files on the way out".

[[fig:io_skip]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Columnar files and the read path

Most analytical data is stored in Parquet or ORC, and most tuning stories are about what these formats let Spark skip. The two topics here cover how a columnar file is organised and how Spark exploits that, then the row-oriented and text formats around it (Avro, Protobuf, CSV, JSON), compression and what happens when schemas drift.

### Inside a Parquet file and what Spark skips

::: plain
Think of a warehouse where every product type has its own aisle, and every aisle has a label at the door saying "SKUs 1200 to 1800 are in this section". A picker who needs one SKU and only the price tag does not walk the whole building: they skip aisles whose labels rule the SKU out, and they only visit the aisle holding price tags. Parquet is that warehouse. The footer at the end is the directory of labels.
:::

[[fig:parquetLayout]]

**Layout.** A Parquet file is split into **row groups** (the writer's `parquet.block.size`, 128 MB by default, measured on buffered data before compression). Inside a row group each column is a **column chunk**, so values of one column sit together, and a column chunk is split into **pages** (about 1 MB by default), the unit of encoding and compression. The **footer** at the end holds the schema, the location of every chunk and, per chunk, **statistics**: min, max and null count. Because the footer is at the end, a reader first seeks to the tail, then reads only the chunks it needs. Spark 4.3.0 ships Parquet 1.17.0, ORC 2.3.0 and Avro 1.12.1 (the `pom.xml` of the v4.3.0 tag).

**Encoding, then compression.** Values are encoded first. **Dictionary encoding** stores each distinct value once and replaces values by small integer ids; **run-length and bit-packing** then store runs of equal ids as "the next 5,000 values are id 3". Only after that are pages compressed (snappy by default for Parquet through `spark.sql.parquet.compression.codec`, zstd for ORC through `spark.sql.orc.compression.codec`). The writer falls back to plain encoding when a dictionary grows too large, which is why a nearly unique column such as `order_id` shows `PLAIN` in the footer while a country code compresses to almost nothing.

**The four things that reduce a read.**

| Mechanism | What it uses | Skips | Needs from the writer |
|---|---|---|---|
| Partition pruning | Directory names (`dt=2026-11-13`) | Whole directories, even their listing | `partitionBy` |
| Column pruning | Column chunk layout, `ReadSchema` | Columns not referenced | Nothing (columnar format) |
| Row-group statistics | Footer min/max/null count | Row groups that cannot match | Data clustered by the filter column |
| Page index, bloom filter | Per-page min/max, per-chunk bit set | Pages in a group, or a whole chunk for a missing value | Written explicitly (bloom) |

**What Spark does for `SELECT amount FROM orders WHERE order_id = 1500000`.** It lists files, builds file splits of up to `spark.sql.files.maxPartitionBytes` (128 MB), and for each split opens the footer, converts Spark's pushed `Filter`s into a Parquet predicate, discards row groups whose min/max exclude the value, reads the `order_id` and `amount` chunks of the survivors, and decodes them in batches. For a table written sorted by `order_id` with small row groups, the scan of that filter shows (the shape of the output, not a recorded run):

```text
PushedFilters: [IsNotNull(order_id), EqualTo(order_id,1500000)]
ReadSchema: struct<order_id:bigint,amount:bigint,meta:struct<a:bigint>>
```

The same filter written as `cast(order_id as string) = '1500000'` would leave only `PushedFilters: [IsNotNull(order_id)]`: the cast on the column makes the predicate un-pushable, so every row group is read. In a file sorted by `order_id` each row group covers a narrow, disjoint range, which is what lets a point filter skip all but one of them. Had the table been shuffled randomly, every group would span the full range.

[[fig:io_skip]]

> **Pitfall:** Statistics skip data only if values are clustered. A filter on `country` in a table where every row group holds every country skips nothing, however selective the filter. Sort or cluster by commonly filtered columns before writing.

**What blocks pushdown.** The scan only receives filters it understands: comparisons, `IN` (up to `spark.sql.parquet.pushdown.inFilterThreshold`, 10 by default), `IS NULL`, `AND`/`OR`/`NOT` of those, and string `startsWith`. A cast or function on the column, a UDF, a non-deterministic expression such as `rand()`, or a comparison between two columns stays above the scan as an ordinary `Filter`. Always put the transformation on the literal side (`order_id = CAST('1500000' AS BIGINT)`), not the column. **Nested schema pruning** (`spark.sql.optimizer.nestedSchemaPruning.enabled`, on) lets `select meta.a` read only the `a` sub-column of a struct, as the `ReadSchema` above shows. **ORC** is the same idea with different names: **stripes** instead of row groups, an index per stripe with min/max per 10,000 rows, and optional bloom filters through `orc.bloom.filter.columns`; it is common in Hive estates and has its own vectorized reader (`spark.sql.orc.enableVectorizedReader`).

::: deeper
**Page indexes and bloom filters.** Besides row-group statistics, Parquet writers can store a **ColumnIndex** (min/max per page) and an **OffsetIndex** (page byte locations), so a reader can skip pages inside a surviving row group; the Parquet library uses them when a predicate is pushed. A **bloom filter** is a per-column-chunk bit set that answers "is this value definitely absent?" with no false negatives and rare false positives. It helps point lookups (`user_id = 42`) on unsorted, high-cardinality columns where min/max is useless, and it exists only if the writer was told to build it for that column, for example `.option("parquet.bloom.filter.enabled#user_id", "true")` and `parquet.bloom.filter.expected.ndv#user_id` to size it. Bloom filters cost file size and write time, so enable them on one or two lookup columns, not everything.

**Vectorized reader.** `spark.sql.parquet.enableVectorizedReader` (true) decodes column chunks into `ColumnarBatch`es of `spark.sql.parquet.columnarReaderBatchSize` rows (4096 by default; raise it only with care, since it multiplies memory per column). Nested columns are vectorized as well (`spark.sql.parquet.enableNestedColumnVectorizedReader`, true), and cases the vectorized path cannot handle fall back to the slower row-based reader. In a plan, `Batched: true` on the scan and a `ColumnarToRow` node above it show the vectorized path; the batches feed whole-stage codegen from [Tungsten, code generation and columnar execution](#tungsten). Record-level filtering inside Parquet (`spark.sql.parquet.recordLevelFilter.enabled`) is off by default, because Spark re-applies the filter itself.

**Aggregate pushdown.** `spark.sql.parquet.aggregatePushdown` and `spark.sql.orc.aggregatePushdown` (both false by default) let `MIN`, `MAX` and `COUNT` without a `GROUP BY` be answered from footer statistics without reading data. They are off by default, and they only work when the footer statistics are present.

**Footers cost per file.** Spark reads the footer of every file it plans, in the task, so a million tiny files means a million footer reads. Column data is matched to the table schema by name; with a declared schema the footer's field types are checked against it.

> **Interview:** "A selective filter on a Parquet table is still slow. Why?" A senior answer walks the layers: check `PartitionFilters` and `PushedFilters` in the scan to see what was actually handed down; check whether the filter wraps the column in a cast or UDF; check whether the data is clustered on that column (min/max of each row group in the footer, or "number of files read" in the scan metrics); if it is a point lookup on a high-cardinality column, consider a bloom filter or a table format with data skipping; and check file counts, because thousands of small files make footer reads and task start-up dominate whatever is skipped.
:::

::: check
?? When does a Parquet bloom filter help, and when does it exist?
For point lookups on unsorted, high-cardinality columns, where min/max statistics cannot skip anything. It exists only if the writer was told to build it for that column.

?? What three mechanisms reduce the data a Parquet query reads?
Column pruning (read only needed column chunks), predicate pushdown using row-group statistics, page indexes and bloom filters, and partition pruning of directories.

?? Why might predicate pushdown skip nothing even though the filter is very selective?
If values are not clustered, every row group's min/max range covers the value, so no row group can be skipped. Sort or cluster by the filter column, or wrap nothing around the column so the filter is pushed at all.
:::

::: resources
- Docs: [Parquet files](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html) · official reference for options, merging and encryption
- Spec: [Apache Parquet documentation](https://parquet.apache.org/docs/) · format spec: pages, encodings, footer, bloom filters
- Blog: [Spark Internals stories: Inside a Parquet file](https://vinodkc.github.io/sparklearning/data-sources/inside_a_parquet_file.html) · Vinod KC, byte-level walk through a file
- Blog: [Spark Internals stories: How Spark reads Parquet](https://vinodkc.github.io/sparklearning/data-sources/spark_parquet_read_path.html) · Vinod KC, the read path inside Spark
- Book: [The Internals of Spark SQL: vectorized decoding](https://books.japila.pl/spark-sql-internals/vectorized-decoding/) · Jacek Laskowski on the columnar readers
:::

### Row and text formats, compression and schema drift

::: plain
Parquet is a filing cabinet organised by drawer, good for answering "what is the total in drawer 7?". Avro is a stack of self-describing letters: each message carries what it needs, ideal for sending one at a time. CSV and JSON are handwritten notes: anyone can read them, but nobody can skip to the right line without reading all of them, and every reader has to guess what the handwriting means.
:::

**Choosing a format.** Use Parquet (or ORC) for analytics and anything read more than once. Use **Avro** for Kafka payloads and write-heavy landing data: it is row-oriented, stores the writer's schema with the data and has well-defined schema evolution rules (add a field with a default, remove a field that had a default). Read files with `spark.read.format("avro")`, or decode a binary column with `from_avro` and encode with `to_avro`; for Kafka these functions take the schema as a JSON string and, with a schema registry, you strip the 5-byte header first. **Protobuf** messages are decoded with `from_protobuf` and `to_protobuf`, given a descriptor file (or a compiled Java class on the classpath) and the message name. Both functions come from Spark's external modules, so the `spark-avro` and `spark-protobuf` packages must be on the classpath. **CSV and JSON** are for ingestion boundaries only: no statistics, text parsing is CPU-heavy, and nothing is typed unless you say so. Spark 4 also has a built-in XML source (see the XML files page) that follows the same options pattern.

**Schema inference is a hidden job.** `inferSchema` on CSV and the default behaviour on JSON make Spark read the data an extra time just to decide types. On a large directory that doubles the I/O and can disagree between runs when new files arrive. For JSON the `samplingRatio` option limits it; for production, declare the schema (a `StructType` or DDL string). A declared schema also enables CSV column pruning (`spark.sql.csv.parser.columnPruning.enabled`, on) and filter pushdown into the parser (`spark.sql.csv.filterPushdown.enabled` and `spark.sql.json.filterPushdown.enabled`, both on), so only referenced fields are parsed.

**Bad records.** The `mode` option controls rows that do not parse. `PERMISSIVE` (the default) keeps the row with nulls in the failed fields and puts the raw line in the column named by `spark.sql.columnNameOfCorruptRecord` (`_corrupt_record`) if you included that column in the schema; `DROPMALFORMED` drops the row; `FAILFAST` aborts the job with a `MALFORMED_RECORD_IN_PARSING` error. Some platforms add `badRecordsPath` to write rejected rows to a side folder; open-source Spark relies on the corrupt-record column. Reading a three-line CSV where one `qty` is `oops`:

```python
sch = "id INT, qty INT, _corrupt_record STRING"
spark.read.schema(sch).option("header", "true").option("mode", "PERMISSIVE").csv(path).show()
# row 2 -> qty NULL, _corrupt_record "2,oops";  DROPMALFORMED keeps the 2 good rows;  FAILFAST raises
```

> **Pitfall:** If the file has a `_corrupt_record` column in the schema and you query only that column from the raw CSV or JSON, Spark refuses (the parse result is needed to fill it). Cache or write the parsed DataFrame first, then filter on `_corrupt_record`.

**Compression and splitting.** Splittable means a big file can be cut into byte ranges read by separate tasks. Parquet and ORC compress inside the file per page or stripe, so they are splittable with any codec. Plain text compressed as a whole is not: **gzip** is not splittable, **bzip2** is, **snappy**, **lz4** and **zstd** on raw text files are not splittable unless wrapped in a container format. So a single 10 GB `data.csv.gz` is read by one task, whatever the cluster size; recompress it into many files or to Parquet upstream, or read it once and `repartition` before heavy work. Codec choice trades speed against size: snappy and lz4 are fast with modest ratio, zstd gives much better ratio at similar speed and is a good default for cold data, gzip is slow and best avoided for new datasets.

| Codec | Speed | Ratio | Splittable as raw text | Typical use |
|---|---|---|---|---|
| snappy | fast | modest | no | Parquet default |
| lz4 | very fast | modest | no | shuffle, hot data |
| zstd | fast | high | no | cold or large Parquet and ORC |
| gzip | slow | high | no | legacy exports |

**Schema evolution.** Parquet columns are matched **by name**. Adding a column is safe (old files return null), and widening some types works, but a rename looks like a drop plus an add, and narrowing or changing a type fails or returns nulls. Without a declared schema Spark takes the schema from one file (Parquet does not read every footer by default). `mergeSchema` (a read option, or `spark.sql.parquet.mergeSchema`, default false; ORC has `spark.sql.orc.mergeSchema`) reads every footer and unions the schemas, which on a directory with many files can take minutes. Prefer a declared schema or a table format that stores schema centrally (see [lakehouse formats](index.html#lakehouse)): Delta and Iceberg handle renames with column mapping or field ids.

::: deeper
**INT96 and rebasing.** Spark writes timestamps as INT96 by default (`spark.sql.parquet.outputTimestampType` is `INT96` on 4.3.0), the legacy encoding Hive and Impala also used; the Parquet-native alternatives are `TIMESTAMP_MICROS` and `TIMESTAMP_MILLIS`, and for interoperability with other engines many teams set it to `TIMESTAMP_MICROS`. Old files (Spark 2.x, legacy Hive) used the Julian calendar before 1582 for dates, and INT96 timestamps before 1900 carry time-zone offsets. `spark.sql.parquet.datetimeRebaseModeInRead` and `int96RebaseModeInRead` choose `EXCEPTION`, `CORRECTED` (read the stored numbers as Proleptic Gregorian) or `LEGACY` (rebase); both default to `CORRECTED` in the current source, while the 3.x releases defaulted to `EXCEPTION`, which raised an error asking you to choose. The write-side equivalents are `datetimeRebaseModeInWrite` and `int96RebaseModeInWrite`. A Parquet timestamp column with `isAdjustedToUTC = false` is inferred as `TIMESTAMP_NTZ` (`spark.sql.parquet.inferTimestampNTZ.enabled`, on).

**Schema evolution in practice.** Safe changes: add a nullable column, widen numeric types that Parquet stores identically (read-time conversion is limited, and the vectorized reader fails with a column-conversion error on combinations it does not support). Unsafe: rename, reorder when reading by position (Spark reads Parquet by name, but CSV by position), change `int` to `string`. Parquet field ids (`spark.sql.parquet.fieldId.read.enabled`, false; writing is on) let engines match columns by id rather than name, which is how Iceberg survives renames in raw files.

**Avro and Protobuf in streams.** Avro files carry the schema, Avro Kafka payloads usually do not: with a schema registry the first bytes encode the schema id, so a plain `from_avro` on those bytes fails or returns garbage until the header is removed. Protobuf extensions in proto2 are supported only with `spark.sql.function.protobufExtensions.enabled` (false by default).

> **Interview:** "Why is reading one huge gzip CSV slow, and how would you fix it permanently?" Gzip is not splittable, so one task decompresses and parses the entire file serially while the other cores sit idle (visible as one long task in the stage). Fix at the source: have the producer write many smaller files, or Parquet; if the source is fixed, do a one-time conversion job (read, `repartition`, write Parquet with zstd) and let all downstream jobs read the Parquet.
:::

::: check
?? Why is a single 20 GB gzip CSV slow to read?
Gzip is not splittable, so one task reads the whole file; recompress or split it upstream, or repartition right after reading.

?? What does `mode` control when reading CSV, and what is `_corrupt_record`?
How malformed rows are handled: PERMISSIVE keeps them with nulls and the raw text in the corrupt-record column, DROPMALFORMED drops them, FAILFAST stops the job.

?? Is `mergeSchema` on by default, and what does it cost?
No, it is off. When on, Spark reads every file footer and unions the schemas, which is slow on large directories.
:::

::: resources
- Docs: [CSV files](https://spark.apache.org/docs/latest/sql-data-sources-csv.html) · options, modes and corrupt-record handling
- Blog: [Spark Internals stories: Parquet schema and evolution](https://vinodkc.github.io/sparklearning/data-sources/parquet_schema_and_evolution.html) · Vinod KC, what is safe to change
- Docs: [Avro data source guide](https://spark.apache.org/docs/latest/sql-data-sources-avro.html) · from_avro, to_avro and schema options
- Docs: [Protobuf data source guide](https://spark.apache.org/docs/latest/sql-data-sources-protobuf.html) · from_protobuf, to_protobuf and descriptors
:::

## Layout on storage

A format only lets Spark skip data that the layout kept apart. This group is about directories and files: how partition columns turn into folders and how Spark finds files, then how a write decides how many files and how big they are, what overwrite really deletes, and how output is committed.

### Partitioned directories, file discovery and bucketing

::: plain
A library shelves books by floor, then by subject. If you want a history book, you walk to the history shelf and ignore the other floors entirely. That is partition pruning: the folder name is the label, and Spark never opens the folders that cannot match. But if the library had one floor per book title, the signs alone would be bigger than the books, which is what happens when you partition by a high-cardinality column.
:::

**Hive-style partitioning.** `partitionBy("event_date")` writes one directory per value:

Paths look like `s3a://lake/events/event_date=2026-11-13/part-00000-....snappy.parquet`, one directory per value.

The column's value is stored in the path, not in the files. When you read the root path, Spark's **partition discovery** parses `name=value` segments and adds the columns back, inferring their types (`spark.sql.sources.partitionColumnTypeInference.enabled`, true; a column of integers becomes `int`, which surprises people with zero-padded codes such as `007`; turn it off or declare the schema). A filter such as `WHERE event_date = '2026-11-13'` becomes a `PartitionFilters` entry on the scan: Spark never lists the other directories' files, never opens their footers, and reads one directory. This is usually the single most effective optimisation for time-based data, and it is applied at planning time with literal values; filters that depend on another table's values are handled by dynamic partition pruning at run time (`spark.sql.optimizer.dynamicPartitionPruning.enabled`, on), covered with joins.

**Choosing partition columns.**

| Rule | Why |
|---|---|
| Filter on it in most queries | A column nobody filters on only fragments files |
| Low to moderate cardinality (days, regions) | User ids, minutes or free text create millions of directories |
| Each partition should hold roughly 256 MB to several GB | 2 GB per day as a few 256 MB to 1 GB files is healthy; 2,000 files of 1 MB is not |
| Prefer one level (date) over many | `year/month/day/hour` multiplies directories and listing calls |

> **Pitfall:** `WHERE to_date(event_ts) = '2026-11-13'` on a table partitioned by `event_date` does not prune, because the filter is not on the partition column. Filter on the partition column itself, or add `event_date` to the query.

**How Spark finds the files.** Before any task runs, the driver builds a file index (`InMemoryFileIndex`) by listing the root path and its sub-directories. Listing is a metadata operation: cheap on HDFS, a paginated HTTP call per prefix on object stores, so millions of files mean minutes of planning. When the number of paths to list exceeds `spark.sql.sources.parallelPartitionDiscovery.threshold` (32), Spark lists in a distributed job instead of from the driver alone, capped by `spark.sql.sources.parallelPartitionDiscovery.parallelism` (10,000). Directories and files starting with `_` or `.` are ignored by default (`spark.sql.files.ignoredPathSegmentRegex`, `^[._]`), which is how `_SUCCESS` and `_temporary` stay invisible. For a metastore table, partition pruning can be done by the catalog before listing (`spark.sql.hive.metastorePartitionPruning`, true), so only matching partition directories are listed. Table formats (Delta, Iceberg) avoid listing altogether by keeping the file list in metadata; see [lakehouse formats](index.html#lakehouse).

**Packing files into tasks.** For a plain file scan Spark computes a split size of `min(spark.sql.files.maxPartitionBytes, max(spark.sql.files.openCostInBytes, totalBytes / defaultParallelism))`. Defaults are 128 MB and 4 MB. Each file is charged its size plus the open cost, and small files are packed together into one task up to that size, so many tiny files cost tasks of mostly overhead rather than one task each, but still cost a listing entry and a footer read each. `spark.sql.files.minPartitionNum` and `maxPartitionNum` (both unset) give hints to raise or lower the number of read tasks.

**Bucketing.** `df.write.bucketBy(64, "user_id").sortBy("user_id").saveAsTable("t")` hashes rows into a fixed number of files per partition and records the spec in the catalog. A join or aggregation on the bucket key between tables bucketed the same way needs no exchange. Two tables bucketed into the same number of buckets on `id` and joined with broadcast disabled give a `SortMergeJoin` whose scans show `Bucketed: true`, with no `Exchange` on either side (a `Sort` remains for a table written without `sortBy`). Bucketing works only through the catalog (`saveAsTable`), both sides need compatible specs, the writer must produce exactly one file per bucket (so small data per bucket is wasteful), and it is fragile when table schemas change. That is why it is common in Hive-era warehouses and rare in new lakehouse code, where tables formats offer **storage-partitioned joins** (Iceberg and V2 sources with `spark.sql.sources.v2.bucketing.enabled`, true) and AQE handles skew and partition counts anyway.

::: deeper
**Directory explosion.** Each partition value is a directory, and each directory is at least one file. Partitioning a 10 GB table by `user_id` with 5 million users writes 5 million 2 KB files: listing, footer reads and task start-up dominate, and object stores throttle with `503 Slow Down` on hot prefixes. When a lookup column has high cardinality, cluster inside files with sorting or a table format's data skipping instead of partitioning.

**Invalid paths.** A directory like `tmp_backup/` under a table root is not `name=value`, so partition discovery fails; `spark.sql.files.ignoreInvalidPartitionPaths` (false) skips such paths instead. `recursiveFileLookup=true` (see the next topics) turns partition discovery off entirely.

**Metastore versus path-based.** For a Hive-compatible table Spark can rely on partitions registered in the metastore. Writing new directories to the path without `MSCK REPAIR TABLE` or `ALTER TABLE ... ADD PARTITION` leaves them invisible to catalog reads while path-based reads still see them.

> **Interview:** "When would you bucket a table in Spark?" Rarely. Only when two large tables are joined repeatedly on the same key in Hive-metastore tables, both can be written with the same bucket count, and the shuffle cost is higher than the cost of maintaining the layout. In a lakehouse, prefer partitioning by time, sort or cluster within files, and rely on broadcast joins, AQE skew handling or storage-partitioned joins.
:::

::: check
?? Why did `WHERE to_date(event_ts) = '2026-11-13'` read the whole table partitioned by `event_date`?
The filter is not on the partition column, so no `PartitionFilters` entry exists. Filter on `event_date` itself.

?? What is the cost of partitioning by `user_id`?
Millions of tiny directories and files: slow listing, many footer reads, small tasks and object-store throttling.

?? Why is bucketing rarely used outside Hive tables?
It needs `saveAsTable`, matching bucket specs on both sides and one file per bucket; table formats and AQE give more robust ways to avoid shuffles.
:::

::: resources
- Docs: [Partition discovery](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html#partition-discovery) · how name=value directories become columns
- Blog: [Spark Internals stories: Parquet layout and pruning](https://vinodkc.github.io/sparklearning/data-sources/parquet_layout_and_pruning.html) · Vinod KC on partitioning, sorting and pruning together
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · file-size and partition-count settings
- Docs: [Bucketed tables in the SQL reference](https://spark.apache.org/docs/latest/sql-ref-syntax-ddl-create-table-datasource.html) · CLUSTERED BY syntax for data source tables
:::

### Writing files of the right size and committing them

::: plain
Packing for a move, you want boxes that are full and about the same weight. Hundreds of half-empty envelopes mean endless trips to the truck, and one giant crate cannot be lifted by anyone. Writing files is the same: each task fills its own boxes, so the number of boxes depends on how many tasks hold items for each label.
:::

**How many files you get.** Every write task creates a new file for each distinct partition value present in its rows (for `partitionBy`), and a new file each time it reaches `spark.sql.files.maxRecordsPerFile` rows (0 means unlimited) or the `maxRecordsPerFile` write option. So files ≈ **write tasks × partition values per task**. A job with 400 shuffle partitions writing 30 days, where every task holds rows of every day, writes about 12,000 files. An illustrative case (100,000 rows, 10 partition values, 4 write tasks):

```python
ev.write.partitionBy("d").parquet(p)                                  # 40 files: 4 tasks x 10 values
ev.repartition("d").write.partitionBy("d").parquet(p)                 # 10 files: one task per value
ev.repartition("d").write.option("maxRecordsPerFile", 4000).partitionBy("d").parquet(p)   # 30 files
# big days: spread a day over several tasks with a salt, or let AQE rebalance:
ev.hint("rebalance", "d").write.partitionBy("d").parquet(p)
```

[[fig:io_files]]

The `repartition(col)` hash-partitions by the column, so one task owns each day (and a hash collision can put two days in one task, as in the figure). A heavy day then becomes one oversized task, which is why you either add a salt column (`repartition("d", (F.rand() * 8).cast("int"))`), cap rows per file, or use the `REBALANCE` hint: with AQE on it splits skewed partitions and merges small ones towards `spark.sql.adaptive.advisoryPartitionSizeInBytes`. Aim for files of roughly 128 MB to 1 GB. Smaller files hurt listing, footers and task overhead; larger files cannot be split further than row groups and make retries expensive. Compacting already-written small files is a separate rewrite job or a table-format `OPTIMIZE` / `rewrite_data_files`.

**Sorting inside files.** Statistics skip only clustered data, so sorting within each output file (`sortWithinPartitions("order_id")` after repartitioning) makes row-group min/max narrow on that column and lets filters skip most groups. Multi-column clustering is harder: sort by `(a, b)` helps `a` a lot and `b` little. Table formats offer **Z-order** and **Hilbert** curves and Iceberg-style or Delta **liquid clustering** to interleave several columns so that statistics stay selective on each; these are features of the table format, not of the raw Parquet writer.

**Overwrite semantics.** For a partitioned path or table, `spark.sql.sources.partitionOverwriteMode` decides what "overwrite" removes. **STATIC** (the default) deletes everything the write could touch first: with `mode("overwrite")` on a partitioned path, that is the whole table, then it writes the new partitions. **DYNAMIC** replaces only the partitions that appear in the new data. For example, overwrite a table with ten `d=` directories using rows for `d=3` only: static left one directory (`d=3`), dynamic left all ten, replacing only `d=3`. Dynamic mode is what makes daily or backfill jobs idempotent: rerunning a day replaces that day. Set it for one write as an option, `.option("partitionOverwriteMode", "dynamic")`, or per session. V2 table formats expose the same intention explicitly as `overwritePartitions()`.

> **Pitfall:** Static overwrite on a path with `mode("overwrite")` and a partial DataFrame silently deletes other partitions. Many incidents start with a backfill that overwrote only one day's data and wiped the rest. Use dynamic mode, or a table format with `MERGE` or `replaceWhere`.

::: deeper
**The commit protocol.** Tasks write to a temporary location (`_temporary/<attempt>/...`), and the driver renames or promotes their output at task commit and job commit. File sources use `SQLHadoopMapReduceCommitProtocol` (`spark.sql.sources.commitProtocolClass`) on top of a Hadoop `OutputCommitter`. The FileOutputCommitter has two algorithms (`mapreduce.fileoutputcommitter.algorithm.version`): v1 renames twice and is safest on failure; v2 renames task output straight into the destination at task commit, which is faster but leaves partial output visible if the job fails midway. On HDFS a rename is an atomic metadata operation. On an object store there is no rename: it is copy plus delete, slow, and not atomic, so a failure can leave half-committed output.

**Committers for object stores.** The remedy is a committer designed for the store. For S3-compatible storage (including MinIO) through S3A, the Hadoop S3A committers (`directory`, `partitioned`, `magic`) write data as multipart uploads and make it visible only at job commit by completing them, with no rename. They are wired into Spark by the `spark-hadoop-cloud` module, which provides `PathOutputCommitProtocol` and `BindingParquetOutputCommitter`: set `spark.hadoop.fs.s3a.committer.name`, `spark.sql.sources.commitProtocolClass=org.apache.spark.internal.io.cloud.PathOutputCommitProtocol` and `spark.sql.parquet.output.committer.class=org.apache.spark.internal.io.cloud.BindingParquetOutputCommitter` (the cloud-integration page lists these with the directory committer as its example). Do not assume your build has it enabled: print those settings on your cluster, and check the S3A committer documentation of your Hadoop version for the magic committer's extra requirements. Table formats sidestep the problem by committing through an atomic metadata swap. On Google Cloud, Cloud Storage with the Hadoop GCS connector uses its own committer guidance (the cloud-integration page links the manifest committer), and Dataproc is the managed Spark.

**Throttling and retries.** Object stores rate-limit per prefix; thousands of tasks writing many small files to one prefix produce 503 responses and retries that look like slow stages with many retried requests in logs. Fewer larger files and spread keys fix this better than raising retry counts.

**Empty and nested writes.** Writing a DataFrame with no rows still creates one task and, for self-describing formats, a metadata-only file so the schema stays readable; a schema with no columns is rejected.

> **Interview:** "A daily job writes 15,000 small files into a partitioned table. Walk me through the fix." Find why: write tasks times partition values (shuffle partitions of 200 or 2,000, each holding rows of every partition). Repartition by the partition columns (plus a salt for large partitions) before the write, or use `REBALANCE` so AQE sizes output partitions, set `maxRecordsPerFile` as a guard, and set dynamic overwrite so reruns are safe. Then schedule compaction for the existing small files and consider a table format that compacts and tracks files in metadata.
:::

::: check
?? A daily job writes 15,000 small files. How do you fix it?
Repartition by the partition column (plus a salt for big partitions) before writing, use the REBALANCE hint or maxRecordsPerFile, and compact existing files.

?? Why did `mode("overwrite")` delete partitions you did not intend to touch?
Static partition overwrite mode deletes all partitions; set partitionOverwriteMode to dynamic or use a V2 overwritePartitions write.

?? Why is `rename` a problem on an object store, and what replaces it?
There is no atomic rename (it is copy plus delete), so commits are slow and can be half-done; use an object-store committer such as the S3A committers or a table format.
:::

::: resources
- Blog: [Spark Internals stories: How Spark writes Parquet](https://vinodkc.github.io/sparklearning/data-sources/writing_parquet_with_spark.html) · Vinod KC on writer tasks, files and commit
- Docs: [Cloud integration](https://spark.apache.org/docs/latest/cloud-integration.html) · committers, rename costs and object-store settings
- Docs: [Hadoop S3A committers](https://hadoop.apache.org/docs/stable/hadoop-aws/tools/hadoop-aws/committers.html) · how magic and staging committers work
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · AQE and rebalance for output file sizes
:::

## Generic options and other sources

Everything so far assumed files in a directory tree. This group covers the options that shape which files are read and what Spark can tell you about them, then sources that are not plain files: relational databases over JDBC, and custom connectors through the Python Data Source API and the DataSource V2 interfaces.

### File options, metadata and JDBC

::: plain
A file source is a mail slot where you decide which letters to open: only some folders, only letters written this week, skipping any envelope that arrived torn. A JDBC source is a shop counter with a queue: ten people asking at once is fine, a thousand will make the shopkeeper close the door, and you must tell Spark how to split the shelves among the people who go in.
:::

**Generic file options** apply to all file sources (see the generic options page). `pathGlobFilter` filters by file name (`*.parquet`); `recursiveFileLookup=true` reads all files under nested folders but turns partition discovery off; `modifiedBefore` and `modifiedAfter` read only files modified in a time window, which is handy for incremental reads of a landing folder. `ignoreCorruptFiles` and `ignoreMissingFiles` (or the SQL configs `spark.sql.files.ignoreCorruptFiles` and `ignoreMissingFiles`, both false) skip unreadable files, or files deleted between listing and reading, instead of failing the job. They keep messy landing zones moving but hide data loss: log the skipped files and alert on them. Other file-based built-ins are `text` (one row per line), `binaryFile` (one row per file with `path`, `modificationTime`, `length` and `content` bytes, for images or PDFs), and the built-in `xml` source with `from_xml` for XML held in a column.

**File metadata.** Every file source exposes a hidden `_metadata` struct column that is not part of `select *` and must be requested by name. On 4.3.0 it holds `file_path`, `file_name`, `file_size`, `file_block_start`, `file_block_length` and `file_modification_time`. For example `.select("id", "_metadata.file_name", "_metadata.file_size")` on a CSV read returns the file name and size in bytes for every row (for a 22-byte `a.csv`, `a.csv` and `22`).

Use it for lineage, debugging "which file produced this row", and incremental ingestion. The older `input_file_name()` function still exists but returns only the path and depends on where in the plan it is evaluated.

**JDBC reads.** Without partitioning options a JDBC read is one task on one connection, whatever the table size. To parallelise, give `partitionColumn` (numeric, date or timestamp), `lowerBound`, `upperBound` and `numPartitions`. Spark computes a stride `(upper - lower) / numPartitions` and issues one query per partition with a range predicate; the first and last ranges are open-ended, so **rows outside the bounds are still read**. The bounds only decide how the work is split. Skewed or sparse ids give unbalanced partitions; for irregular data pass explicit `predicates` through `spark.read.jdbc(url, table, predicates=[...])`, one query each.

[[fig:io_jdbc]]

```python
df = (spark.read.format("jdbc")
      .option("url", url).option("dbtable", "orders")
      .option("partitionColumn", "order_id").option("lowerBound", 1).option("upperBound", 50_000_000)
      .option("numPartitions", 16).option("fetchsize", 10_000)
      .load())
```

`fetchsize` is how many rows the driver fetches per round trip; its default of 0 leaves it to the JDBC driver, whose own default is sometimes tiny (a handful of rows) and sometimes the whole result set in memory, so setting 1,000 to 10,000 is a common win. Spark pushes down predicates, aggregates, limit, offset and table sampling to the database (`pushDownPredicate`, `pushDownAggregate`, `pushDownLimit`, `pushDownOffset`, `pushDownTableSample`, all true by default). Use `query` instead of `dbtable` for a subquery (it cannot be combined with `partitionColumn`; wrap it in `dbtable` as a parenthesised alias for that).

**JDBC writes.** Each partition opens its own connection and inserts rows in batches of `batchsize` (default 1,000). `numPartitions` also caps concurrent connections on write: Spark coalesces to that many partitions. `isolationLevel` defaults to `READ_UNCOMMITTED` for writes. A wide stage with 500 partitions writing to a relational database means 500 connections and lock contention, so `coalesce` to a number the database tolerates. `truncate=true` with `mode("overwrite")` keeps the table definition instead of dropping it. Writes are not atomic across partitions: a failed job can leave a partial load, so write to a staging table and swap, or make writes idempotent with upserts.

::: deeper
**Where pushdown stops.** Spark pushes filters it can express in the database's SQL dialect; a UDF or unsupported expression runs in Spark after all matching rows have travelled over the wire. Check `PushedFilters` in the scan, and `PushedAggregates` or `PushedLimit` when enabled. For heavy joins, filter in the database (a view, or the `query` option) before reading.

**Credentials and drivers.** The JDBC driver jar must be on the driver and executor classpath (`--jars` or `--packages`); put secrets in the cluster's secret store, not in the URL in notebooks and logs.

**CDC instead of bulk JDBC.** Reading a production database with 16 parallel connections repeatedly is a load pattern DBAs dislike. For ongoing ingestion prefer change data capture into Kafka or files, then read those; see the [Kafka basics section](#kbasics) of this course and [data pipelines](index.html#design).

> **Interview:** "How do you read a 500 GB table from Postgres into Spark safely?" Pick an indexed numeric or timestamp column with reasonably even distribution for `partitionColumn`, set bounds from `SELECT min, max` so strides are balanced, choose `numPartitions` from what the database can serve concurrently (often 8 to 32, not hundreds), raise `fetchsize`, push filters and projections down, run against a read replica off-peak, and land the result as Parquet or a table format so later jobs never touch the source again.
:::

::: check
?? What do `lowerBound` and `upperBound` do in a JDBC read?
They only define how the column range is split across partitions; they do not filter rows.

?? Why can a parallel JDBC write overload a database?
Each partition opens its own connection and inserts in batches, so many partitions means many concurrent connections and lock contention; coalesce first.

?? What does `_metadata` give you?
A hidden column with each row's file path, name, size, block range and modification time, for lineage and debugging.
:::

::: resources
- Docs: [Generic file source options](https://spark.apache.org/docs/latest/sql-data-sources-generic-options.html) · recursiveFileLookup, globs, modified time filters, corrupt files
- Docs: [XML files](https://spark.apache.org/docs/latest/sql-data-sources-xml.html) · built-in XML source and options
- Docs: [JDBC to other databases](https://spark.apache.org/docs/latest/sql-data-sources-jdbc.html) · partitioning, fetchsize, batchsize, pushdown options
- Docs: [Cloud integration](https://spark.apache.org/docs/latest/cloud-integration.html) · S3A, committers and object-store behaviour
:::

### Python Data Source API and the DataSource V2 chain

::: plain
A connector is a translator between Spark and some system. In the old days you had to write that translator in Scala against Spark's internal interfaces. The V2 interfaces are a polite negotiation (here is my schema, what filters can you handle, how would you split yourself into pieces), and the Python Data Source API lets you write the translator in Python without touching Scala.
:::

**DataSource V2 (the connector API).** A V2 source is a chain of small interfaces. A `TableProvider` returns a `Table` (schema, partitioning, capabilities). For reads the table makes a `ScanBuilder`; mix-in interfaces let Spark offer **pushed filters**, a **required column list**, limits, aggregates and sampling at planning time. `pushFilters` returns the filters the source cannot fully handle, and Spark keeps those as a `Filter` above the scan. The builder produces a `Scan`; its `toBatch` gives a `Batch` that plans `InputPartition`s on the driver and a `PartitionReaderFactory`. On executors, one task per input partition creates a `PartitionReader` that returns `InternalRow`s (or `ColumnarBatch`es). Writes go through `BatchWrite`: each task returns a commit message and the driver commits or aborts the whole write. Catalog-managed tables from V2 connectors such as Iceberg show `BatchScanExec` in plans.

[[fig:io_dsv2]]

**Built-in file sources still take the V1 path.** `spark.sql.sources.useV1SourceList` is `avro,csv,json,kafka,orc,parquet,text` on 4.3.0, so a plain Parquet scan shows `FileSourceScanExec` (with `PartitionFilters` and `PushedFilters` as seen earlier) rather than `BatchScanExec`. V1 is the mature, heavily optimised path, so these sources stay on it; new connectors should be written against V2.

**Python Data Source API (4.0).** `pyspark.sql.datasource` lets you write a reader or writer as plain Python classes: a `DataSource` with a `name`, a `schema` and a `reader` (and `writer`, `streamReader`, `streamWriter`), a `DataSourceReader` with `partitions()` (optional, one partition per `InputPartition`) and `read(partition)` that yields tuples, `Row`s or Arrow batches. Register it with `spark.dataSource.register(cls)` and use it with `spark.read.format(name)`. The Python code runs in separate Python worker processes, so it is slower than JVM sources, and heavy lifting should be batched or vectorised; it is a good fit for REST APIs, internal systems and prototypes, and the docs include streaming readers (`DataSourceStreamReader`, `SimpleDataSourceStreamReader`).

**Filter pushdown for Python sources.** The reader can implement `pushFilters(filters)`, which receives `Filter` objects such as `EqualTo`, `GreaterThan` or `In` and returns the filters it did *not* handle. This is gated by `spark.sql.python.filterPushdown.enabled`, which is false by default: with it off, a reader that implements `pushFilters` fails at planning time with `DATA_SOURCE_PUSHDOWN_DISABLED`. On 4.3.0 with the setting on:

```python
class SquaresReader(DataSourceReader):
    def __init__(self, options): self.n = int(options.get("n", 5))
    def pushFilters(self, filters):
        for f in filters:
            print("offered:", type(f).__name__, f.attribute, f.value)   # EqualTo ('n',) 3
            yield f            # yielding it back = "not handled here", Spark re-applies it
    def read(self, partition):
        for i in range(self.n): yield (i, i * i)
```

The registration needs `class Squares(DataSource)` with `name()` returning `"squares"`, `schema()` returning `"n int, sq int"` and `reader()` returning the reader; `spark.read.format("squares").option("n", 5).load().filter("n = 3")` then printed the offered `EqualTo` filter and returned the row `(3, 9)`.

::: deeper
**What a good V2 source negotiates.** A source that accepts a pushed filter must apply it exactly, or return it as unhandled so Spark re-applies it; returning a filter as handled when the source applies it only approximately is the classic correctness bug. Column pruning is safe because the source only needs to return the columns it was asked for. Partition planning decides parallelism: too few `InputPartition`s underuse the cluster, too many make scheduling overhead dominate.

**Partitioning and distribution.** A V2 source can report how its data is partitioned (key-grouped partitioning), which lets Spark avoid exchanges when two sources are co-partitioned; the `spark.sql.sources.v2.bucketing.*` settings control that storage-partitioned join behaviour, and most are off by default.

**Failure and retry.** Readers run inside tasks, so they must be restartable and deterministic per partition (same input, same rows), or retries and speculative duplicates return different data. Writers must make commit idempotent: tasks can run more than once, and only the commit message of a successful attempt is used.

> **Interview:** "Why does Spark still show `FileScan parquet` instead of a `BatchScan` for Parquet?" Parquet, ORC, CSV, JSON, Avro, Kafka and text are in `useV1SourceList`: they keep the V1 `FileFormat` path, with its mature planning, metrics and optimisations, while the V2 API is used for catalog connectors such as Iceberg and for new sources. The two paths expose the same pushdowns in the plan (`PushedFilters`, `PartitionFilters` on V1; pushed predicates on `BatchScanExec`), so for diagnosing a slow scan you read whichever node is present.
:::

::: check
?? Why are pushed filters returned by `pushFilters`?
The source returns the filters it cannot fully handle, and Spark keeps those as a Filter above the scan, so correctness never depends on the source.

?? What does the Python Data Source API let you do?
Write batch and streaming readers and writers as Python classes and register them with `spark.dataSource.register`, with no Scala, at the cost of running in Python workers.
:::

::: resources
- Docs: [Python Data Source API](https://spark.apache.org/docs/latest/api/python/tutorial/sql/python_data_source.html) · tutorial for batch and streaming sources
- Blog: [Spark Internals stories: The DataSource V2 API](https://vinodkc.github.io/sparklearning/data-sources/datasource_v2.html) · Vinod KC on the interfaces
- Book: [The Internals of Spark SQL: Connector API (DataSource V2)](https://books.japila.pl/spark-sql-internals/connector/) · Jacek Laskowski on TableProvider, Scan and writes
- Docs: [Cloud integration](https://spark.apache.org/docs/latest/cloud-integration.html) · when your connector is an object store
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Parquet layout | Row groups (128 MB), column chunks, pages (~1 MB); footer holds schema and min/max |
| What reduces a read | Partition pruning, column pruning, footer statistics, page index and bloom filter |
| Pushdown fails when | The column is cast, wrapped in a UDF or non-deterministic; check `PushedFilters` |
| Stats only skip if | Data is clustered by the filter column; sort within files |
| Bloom filter | Per column, set at write time, helps point lookups on high-cardinality columns |
| Vectorized reader | 4096-row batches (`columnarReaderBatchSize`); falls back for unsupported types |
| Schema inference | Extra pass over CSV and JSON; declare schemas in production |
| Bad records | PERMISSIVE (`_corrupt_record`), DROPMALFORMED, FAILFAST |
| Gzip | Not splittable: one task per file |
| Schema merging | `mergeSchema` is off by default; reads every footer when on |
| Partitioning | Low-cardinality columns you filter on; big files per partition |
| Files written | write tasks × partition values per task; repartition or REBALANCE first |
| Overwrite | STATIC deletes all matching partitions; DYNAMIC replaces only those written |
| `maxRecordsPerFile` | 0 = unlimited; caps rows per file |
| Bucketing | Removes shuffles only for same-spec tables via the catalog; rarely worth it |
| JDBC read | `partitionColumn` + bounds + `numPartitions`; bounds do not filter |
| JDBC write | One connection per partition; coalesce; `batchsize` 1000 |
| Object stores | No atomic rename: use S3A committers or a table format |
| Python Data Source | `pyspark.sql.datasource`; pushdown gated by `spark.sql.python.filterPushdown.enabled` |
| V1 vs V2 | Built-in file sources use V1 (`FileSourceScanExec`); connectors use V2 (`BatchScanExec`) |

### Practice

::: try
**1. Explain the plan.** A table of 3 TB is Parquet, partitioned by `event_date`, and the query `WHERE event_date = '2026-11-13' AND user_id = 42` reads 400 GB. What do you check in the scan node, and what could cut this?
:::

?? Answer to 1
Check `PartitionFilters` (is `event_date` pruned to one directory, and how big is that directory) and `PushedFilters` (is `EqualTo(user_id,42)` there). If the day is 400 GB, row-group statistics are not helping because `user_id` is not clustered: sort within files by `user_id` when writing, or enable a bloom filter on `user_id`, or use a table format with data skipping. Also check file count in that partition and whether any cast or UDF wraps `user_id`.

::: try
**2. Fix the writer.** A job with `spark.sql.shuffle.partitions=2000` writes 60 days with `partitionBy("event_date")` and produces about 100,000 files of 3 MB. Write the corrected write.
:::

?? A solution to 2
Cluster each day's rows into few tasks, cap file size, and make reruns safe:

```python
(df.repartition("event_date")
   .write.option("maxRecordsPerFile", 5_000_000)
   .option("partitionOverwriteMode", "dynamic")
   .mode("overwrite").partitionBy("event_date").parquet(path))
```

Use `df.hint("rebalance", "event_date")` instead of `repartition` if some days are far larger than others and AQE is on, and run a one-time compaction for the existing small files.

::: try
**3. Production incident.** A nightly backfill job that was meant to reload one day deleted ten months of data in a partitioned Parquet table on MinIO. Explain the cause, the immediate recovery and the permanent fix.
:::

?? Answer to 3
The job used `mode("overwrite")` with `partitionOverwriteMode=static` (the default), so Spark deleted every partition before writing the one day. Recover from object-store versioning, backups or by recomputing from source; then set `partitionOverwriteMode=dynamic` for the write (or move to a table format with `replaceWhere`/`MERGE` and snapshots, which makes the delete reversible), add a guard such as a row-count check, and restrict delete permissions of the job's credentials.

::: try
**4. Read a database.** Design the JDBC read of a 200 GB `orders` table (ids 1 to 400 million, evenly spread) from a production replica that tolerates 12 concurrent connections.
:::

?? Answer to 4
`partitionColumn=order_id`, `lowerBound=1`, `upperBound=400000000`, `numPartitions=12` (stride about 33 million), `fetchsize` of 10,000, filters and projections pushed down, and write the result straight to Parquet so downstream jobs never read the database again. Remember the bounds do not filter: rows beyond them are still read by the first and last partitions.

### What comes next

You now know how data sits on storage and how Spark reads and writes it. The next section, [UDFs, pandas and Arrow in PySpark](#udf), looks at what happens when your own Python code runs inside those scans and plans: why a Python UDF breaks pushdown and codegen, how Arrow moves data between the JVM and Python workers in batches, and when pandas UDFs and the Python Data Source machinery make Python fast enough.
