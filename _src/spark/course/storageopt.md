This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why table formats exist

::: plain
A directory of Parquet files is not a table. It has no atomic writes (readers can see half-written output), no safe concurrent writers, no row-level updates or deletes, no history, and it needs expensive listing to find its files. **Table formats** (Delta Lake, Apache Iceberg, Apache Hudi) add a metadata layer on top of Parquet files that fixes all of this. At product companies most Spark optimization work now happens at this layer.
:::

[[fig:tableFormat]]

### How they work, in one picture

All three keep data in ordinary Parquet files and add **metadata that lists exactly which files make up each version** of the table:

- **Delta Lake** writes a `_delta_log/` directory of numbered JSON commit files (`000…012.json`), each adding or removing data files, with periodic Parquet **checkpoints** summarising the log.
- **Iceberg** keeps a tree: a table **metadata file** points to a **manifest list** per snapshot, which points to **manifests**, which list data files with per-file statistics. A catalog stores the pointer to the current metadata file.
- **Hudi** keeps a **timeline** of actions and organises files into file groups, with indexes mapping record keys to files.

A write produces new data files, then **commits** by atomically adding a new log entry (Delta) or swapping the catalog pointer (Iceberg). Readers always see a complete snapshot. If two writers commit at once, **optimistic concurrency** detects the conflict; the loser retries or fails depending on whether their changes overlapped.

### Inside the Delta log

Each commit file holds **actions**: `add` (a data file with its partition values and min/max/null-count statistics for the first 32 columns by default), `remove` (a file logically deleted), `metaData` (schema and properties), `protocol` (the reader and writer features a client must support), `commitInfo` and `txn` (application ids for idempotent writes). Every 10 commits Delta writes a Parquet **checkpoint** of the whole state, and `_last_checkpoint` points to it, so readers load the checkpoint and replay only the newer JSON files.

A writer writes its data files first and then tries to create the next version file; only one writer can create each version. If another commit landed first, Delta checks for overlap: two blind appends simply retry, while a real conflict raises `ConcurrentAppendException`, `ConcurrentDeleteReadException` or similar, leaving the new files unreferenced until VACUUM. On S3, multi-cluster writers need a LogStore that guarantees exclusive commits (`S3DynamoDBLogStore`).

Newer **table features** change how files are read: **deletion vectors** mark deleted rows in a side file instead of rewriting the data file, and **column mapping** lets you rename or drop columns without rewriting data. Readers that do not understand a feature refuse the table rather than return wrong results.

### What this enables

**Row-level operations.** `MERGE INTO`, `UPDATE` and `DELETE`:

- **Copy-on-write**: rewrite every file that contains a changed row. Reads stay fast; writes are expensive for small scattered changes.
- **Merge-on-read**: write small delete files or **deletion vectors** that mark removed rows, and merge them at read time. Writes are cheap; reads pay a little until compaction.

**Time travel and rollback.**

```sql
SELECT * FROM orders VERSION AS OF 120;                      -- Delta
SELECT * FROM orders TIMESTAMP AS OF '2026-11-12 00:00:00';
SELECT * FROM lake.db.orders.snapshots;                       -- Iceberg metadata table
```

**Data skipping without listing.** Per-file min/max statistics in metadata let the planner skip files before opening them.

**Schema and partition evolution.** Add or rename columns safely. Iceberg's **hidden partitioning** derives partitions from transforms (`days(ts)`, `bucket(16, id)`), so queries filter on `ts` and still prune, and the partition scheme can change without rewriting old data.

**Change feeds.** Delta's change data feed and Iceberg's changelog views expose row-level changes for incremental downstream processing.

### Optimizing MERGE

`MERGE` is the workhorse of CDC and upsert pipelines and the most common slow operation:

```sql
MERGE INTO silver.orders t
USING (SELECT * FROM updates WHERE order_date >= '2026-11-01') s
ON t.order_id = s.order_id AND t.order_date >= '2026-11-01'     -- prune the target
WHEN MATCHED THEN UPDATE SET *
WHEN NOT MATCHED THEN INSERT *;
```

- Add a predicate on the target's partition or clustering column to the `ON` condition, so only relevant files are scanned and rewritten.
- Deduplicate the source to one row per key first; duplicate source keys either fail the merge or produce wrong results.
- Use merge-on-read (deletion vectors) for frequent small updates.
- Cluster the target by the merge key so changed rows are concentrated in few files.

### Layout: clustering and skipping

Statistics only skip files when values are clustered. **Z-ordering** and **Hilbert curves** interleave several columns so files have narrow ranges on all of them. **Liquid clustering** (Delta) and Iceberg **sort orders** keep tables clustered incrementally as data arrives, without fixed partition directories. Choose clustering columns from the most common filters.

### Maintenance

- **Compaction** (`OPTIMIZE`, `rewrite_data_files`) merges small files.
- **Vacuum / expire snapshots** physically deletes files no longer referenced by retained versions. Until you do, deleted data (for GDPR requests, for example) still exists in old files.
- **Retention** settings balance time-travel depth against storage cost. Delta has two clocks: `delta.deletedFileRetentionDuration` (1 week) protects removed data files from VACUUM, and `delta.logRetentionDuration` (30 days) controls how much log history is kept. Time travel needs both. VACUUM refuses a shorter retention unless you disable `spark.databricks.delta.retentionDurationCheck.enabled`; run it with `DRY RUN` first.
- **Manifest rewrite** (Iceberg) and log checkpoints keep metadata fast.

### Choosing between them

| | Delta Lake | Apache Iceberg | Apache Hudi |
|---|---|---|---|
| Strength | Deep Spark and Databricks integration | Engine-neutral, hidden partitioning, REST catalogs | Upserts and incremental processing |
| Metadata | JSON log + checkpoints | Metadata files, manifest lists, manifests | Timeline + file groups + indexes |
| Row-level changes | Copy-on-write, deletion vectors | Copy-on-write, merge-on-read delete files | Copy-on-write, merge-on-read |

In interviews, describe the trade-off rather than declaring a winner.

### Compression and cost

zstd compresses noticeably better than snappy at modest CPU cost, which pays off for data read many times or stored long term. Sorting by low-cardinality columns first produces long runs that encode compactly. Keeping files right-sized, compacting regularly and expiring old snapshots usually saves more money than any cluster change.

### Check yourself

::: check
?? Two Delta jobs append to the same table at the same moment. What happens?
Both write their data files, then race to create the next log version. One wins; the other sees that the winning commit was also a blind append, so it simply retries at the next version. Overlapping updates or deletes would instead fail with a concurrent-modification exception.

?? Why can time travel to a 10-day-old version fail on a table vacuumed with default settings?
VACUUM deletes data files removed more than 7 days ago (`deletedFileRetentionDuration`), so the old version's log entries may still exist but its files are gone.

?? What does a table format add on top of Parquet files?
Metadata listing the files of each version, giving atomic commits, concurrency control, row-level operations, time travel, schema evolution and listing-free planning.

?? Compare copy-on-write and merge-on-read.
Copy-on-write rewrites affected files on every change (fast reads, slow small writes); merge-on-read records deletes or changes separately and merges at read time (fast writes, slightly slower reads until compaction).

?? A MERGE scans the whole 50 TB target every hour. How do you fix it?
Add partition or clustering predicates on the target to the ON condition, dedupe the source, cluster the target by the key, and consider deletion vectors or merge-on-read.

?? After a GDPR delete, is the data gone from storage?
Not until old files are removed by vacuum or snapshot expiry; time-travel versions still reference them.

?? What is Iceberg hidden partitioning?
Partitions derived from column transforms such as days(ts), so queries filter on the original column, still prune, and the scheme can evolve without rewriting data.
:::

## Lakehouse tables

The essentials of this area, one topic at a time.

### Delta Lake: transaction log, checkpoints, `OPTIMIZE`, Z-order, liquid clustering, deletion vectors, change data feed

The `_delta_log` records every commit as JSON with periodic Parquet checkpoints. Deletion vectors mark deleted rows without rewriting files, and the change data feed exposes row-level changes.

### Apache Iceberg: metadata tree, manifests, hidden partitioning, partition evolution, storage-partitioned joins, row-level deletes (copy-on-write vs merge-on-read)

Metadata files point to manifest lists and manifests that track data files with statistics. Hidden partitioning derives partitions from column transforms, and the partition scheme can change without rewriting data.

### Apache Hudi: copy-on-write vs merge-on-read, timeline, indexes

Copy-on-write rewrites files on update (fast reads); merge-on-read writes delta logs merged at read time (fast writes). Indexes map keys to files for efficient upserts.

### `MERGE INTO` performance: pruning the target, avoiding full rewrites

Add partition or clustering predicates to the merge condition so only relevant files are scanned and rewritten.

### Time travel, vacuum/expire snapshots, retention

Old versions stay readable until vacuumed or expired; retention balances recoverability against storage cost.

### Data skipping with stats and bloom filters

Per-file min/max statistics let readers skip files; clustering makes them selective.

### Concurrency control: optimistic concurrency, commit conflicts between concurrent writers, isolation levels

Writers commit by atomically adding a new log entry or metadata pointer; if another writer changed the same files first, the commit fails or retries.

### GDPR-style deletes in a lakehouse: row-level deletes, then vacuum to physically remove data

A DELETE only hides rows in new versions; old files still contain them until vacuumed or expired.

### Delta log actions: `add`, `remove`, `metaData`, `protocol`, `commitInfo`, `txn`

Each commit file is a list of actions: data files added (with partition values and per-file statistics) and logically removed, the schema and table properties, the minimum reader and writer protocol and table features, information about the operation, and application transaction ids used for idempotent writes. Replaying the actions up to version N gives the table at version N.

### Checkpoints every 10 commits and `_last_checkpoint`

Delta writes a Parquet checkpoint of the whole table state every 10 commits by default (`delta.checkpointInterval`). A reader finds the latest checkpoint through `_delta_log/_last_checkpoint` and replays only the JSON commits after it, so opening a table does not mean reading thousands of files.

### Optimistic concurrency: what conflicts and what retries

Writers write their data files first, then try to create the next log version; only one writer can create each version. If another commit landed first, Delta checks whether it touched what this transaction read: blind appends simply retry at the next version, while real conflicts raise `ConcurrentAppendException`, `ConcurrentDeleteReadException`, `ConcurrentDeleteDeleteException` or `MetadataChangedException`. Files from failed commits stay unreferenced until VACUUM deletes them.

### Multi-cluster writes on S3

Creating a log version must be atomic and exclusive. HDFS, ADLS and GCS provide this, but plain S3 PUTs historically did not, so concurrent writers from different clusters on S3 need a LogStore with mutual exclusion such as `S3DynamoDBLogStore`.

### Data skipping statistics cover the first 32 columns

Delta records min, max and null counts for the first 32 columns of each file (`delta.dataSkippingNumIndexedCols`). Keep frequently filtered columns early in the schema or raise the setting, and cluster the data so each file covers a narrow range.

### Deletion vectors and column mapping

Deletion vectors (`delta.enableDeletionVectors`) record deleted rows in a small side file instead of rewriting the data file (merge-on-read); `OPTIMIZE` or `REORG TABLE ... APPLY (PURGE)` later rewrites clean files. Column mapping (`delta.columnMapping.mode` = `name` or `id`) separates logical column names from physical Parquet names, so columns can be renamed or dropped without rewriting data. Both are table features: older readers that do not support them refuse to read the table.

### Two retention clocks: data files and log history

`delta.deletedFileRetentionDuration` (1 week) protects removed data files from VACUUM; `delta.logRetentionDuration` (30 days) controls how long log history is kept. Time travel needs both the log entries and the data files. VACUUM refuses a retention shorter than the default unless `spark.databricks.delta.retentionDurationCheck.enabled` is false; run `VACUUM ... DRY RUN` first.

## Cost

The essentials of this area, one topic at a time.

### Compression codec trade-offs (zstd vs snappy)

zstd compresses noticeably better at a modest CPU cost; snappy is faster to decompress. For cold storage zstd usually wins.

### Column ordering and sort keys for better compression

Sorting by low-cardinality columns first produces long runs that encode compactly.

### Spot instances and preemption-tolerant job design

Keep executors on spot, the driver on on-demand, and make stages restartable.

### Avoiding re-reads with caching or materialized intermediates

Persist expensive intermediates that several jobs reuse instead of recomputing them.
