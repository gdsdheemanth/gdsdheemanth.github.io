This section is for engineers who can already write and tune Spark jobs and now want to understand the layer underneath: the table format. It assumes you know how Parquet files and partitions work, how a shuffle behaves (see [Shuffle](#shuffle)) and how to read a plan, and it follows [PySpark-specific performance](#pyperf). At product companies most of the wins left after the engine is tuned come from the table: how files are laid out, how commits work, how updates are done and how old data is cleaned up. The broader lakehouse picture, catalogs and design trade-offs are covered in the Data Engineering course (`index.html#lakehouse`); this section stays on what matters for Spark performance and interview answers.

**What you will be able to do afterwards**

- Explain what Delta Lake, Apache Iceberg and Apache Hudi add on top of Parquet files, and draw the metadata structure of each.
- Read a Delta commit file and say what each action (`add`, `remove`, `metaData`, `protocol`, `commitInfo`, `txn`) does, and describe how checkpoints keep reads fast.
- Predict what happens when two writers commit at once: what retries, what fails, and what is left behind.
- Make a `MERGE INTO` prune the target instead of rewriting it, and choose between copy-on-write and merge-on-read.
- Lay out data so statistics skip files (clustering, Z-order, liquid clustering, sort orders, bloom filters), and know the limits of those statistics.
- Run maintenance (compaction, vacuum, snapshot expiry) with the right retention clocks, and answer the "GDPR delete" question correctly.
- Cut storage and read cost with codec choice, sort order, spot-tolerant design and materialized intermediates.

**The big picture.** A table format is a small, carefully ordered pile of metadata that says which Parquet files make up version N of a table. Everything useful follows from that one idea: a commit is the atomic act of publishing a new list, readers pick one list and see a consistent snapshot, per-file statistics in the list let the planner skip files without opening them, and deleting data means publishing a list without a file. The physical files are only removed later by maintenance. Keep that sentence in mind and most interview questions on this topic become short derivations.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Delta and Iceberg are separate packages and are not part of Spark itself. The SQL in this section needs the Delta or Iceberg Spark runtime on the classpath and its SQL extensions enabled. The plain-Parquet examples run on stock Spark 4.3.0.

## Table formats and commits

A directory of Parquet files is not a table. Readers can see half-written output, two writers can silently overwrite each other, there is no way to update one row, and every query starts by listing the directory. This group explains how the three formats fix that with metadata, and then looks at the most interview-relevant mechanism: how a commit works and what happens when writers collide.

### What a table format adds to Parquet

::: plain
Think of a library catalogue. The books (Parquet files) never move or change; the catalogue says which books are on the shelf today and which were there last Tuesday. To "change" the library you print a new catalogue page and swap it in with one atomic act. Anyone mid-search keeps reading the old page until they finish. A table format is that catalogue for your data files.
:::

All three formats store data in ordinary immutable Parquet files and add **metadata that lists exactly which files belong to each version** of the table. The metadata also carries the schema, partition information and per-file statistics. Parquet files are never modified in place: a change writes new files and publishes a new version that no longer lists the old ones. That one design gives you atomic commits, snapshot isolation for readers, time travel, planning without directory listing, and the foundation for row-level updates.

[[fig:tableFormat]]

[[fig:storageopt_layouts]]

The three metadata layouts differ in shape:

| | Delta Lake | Apache Iceberg | Apache Hudi |
|---|---|---|---|
| Version list lives in | `_delta_log/` numbered JSON commits plus Parquet checkpoints | A tree: metadata file, manifest list, manifests | A `.hoodie` timeline of instants |
| Atomic commit step | Create the next version file with put-if-absent | Swap the catalog pointer to a new metadata file | Complete an instant on the timeline |
| Per-file statistics | In each `add` action (JSON string) | In each manifest entry, plus partition summaries in the manifest list | In the metadata table and file footers |
| Partitioning | Directory partitions or clustering | Hidden partitioning with transforms, evolvable | Directory partitions; file groups |
| Strength | Tight Spark integration | Engine-neutral, catalog-driven, evolution | Upserts and incremental pulls |

The cost of this design is that the table is only as healthy as its maintenance. Every commit adds files and metadata; without compaction and cleanup, the thing that made planning cheap (a short file list) turns into the problem (millions of small files and long metadata).

> **Pitfall:** A table format does not make files "sorted" or "well sized". It makes them *describable*. A badly partitioned Delta table is just as slow as a badly partitioned Parquet directory, only with better history.

::: deeper
**Iceberg's tree and why it exists.** A table metadata file records the schema, the partition specs (all historical ones), sort orders, properties and the list of snapshots. Each snapshot points to a manifest list; the manifest list has one row per manifest with partition-value ranges, so a query can discard whole manifests before reading them; each manifest lists data files with column bounds, null counts and record counts. The tree means a planner reads a few small files to prune a table with millions of data files, and a commit rewrites only the top levels. The atomic step is the catalog's compare-and-swap on "current metadata file".

**Hudi's model.** The timeline is a log of instants, each moving through *requested*, *inflight* and *completed* states, for actions such as `commit`, `deltacommit`, `compaction`, `clean` and `rollback`. Data is grouped into **file groups**, each with a base file and, on merge-on-read tables, log files. An **index** maps a record key to its file group so that an upsert knows where each record lives; the index type is set with `hoodie.index.type` (the current Hudi configuration page lists SIMPLE as the default on Spark, with BLOOM, GLOBAL_BLOOM, GLOBAL_SIMPLE, BUCKET and others for different scale and latency needs). That key-to-file mapping is why Hudi started life as an upsert engine, whereas Delta and Iceberg started from consistent reads.

**Why Parquet stats are not enough.** Parquet footers already carry min/max per row group, but finding them means opening every file. Table formats hoist per-file statistics into metadata so the planner can skip a file without any I/O to it. Row-group statistics inside a file are still used afterwards.

> **Interview:** "What does a table format give you over Parquet in a directory?" A strong answer: metadata that enumerates the files of each version, which gives atomic commits and snapshot reads (no half-written output), concurrency control through an atomic publish step, time travel and rollback, listing-free planning with per-file statistics for skipping, row-level changes by publishing new file lists, and schema or partition evolution tracked in metadata. Then name the cost: small files, metadata growth and the maintenance jobs needed to pay for it.
:::

::: check
?? Why is "never modify a Parquet file in place" central to table formats?
Immutable files let readers keep using an old version safely while a writer publishes a new one. A commit is then just publishing a new list of files, which can be made atomic, and old versions stay readable until their files are cleaned up.

?? Where does the atomic step happen in Delta and in Iceberg?
In Delta the writer creates the next numbered file in `_delta_log` and only one writer can create a given version. In Iceberg the catalog swaps its pointer to the current metadata file.
:::

::: resources
- Docs: [Delta Lake documentation](https://docs.delta.io/latest/index.html) · the official reference for the log, table features and SQL commands
- Docs: [Apache Iceberg documentation](https://iceberg.apache.org/docs/latest/) · tables, partitioning, Spark procedures and configuration
- Docs: [Apache Hudi documentation](https://hudi.apache.org/docs/overview) · table types, timeline and indexes
- Paper: [Delta Lake: High-Performance ACID Table Storage](https://www.vldb.org/pvldb/vol13/p3411-armbrust.pdf) · VLDB 2020, the design of the log, checkpoints and the commit protocol
- Blog: [Spark Internals stories: Which files am I reading? (Delta snapshots)](https://vinodkc.github.io/sparklearning/data-sources/delta_snapshot_read_path.html) · Vinod KC, how a snapshot is resolved into a file list at read time
- Docs: [Iceberg: reliability](https://iceberg.apache.org/docs/latest/reliability/) · why Iceberg's metadata design avoids listing and rename atomicity problems
:::

### Inside the Delta log and checkpoints

::: plain
The Delta log is a ledger. Each numbered page records "these files were added, those were removed". To know the balance today you could read every page from the beginning, so every ten pages the clerk writes a summary page and notes its number on a sticky label (`_last_checkpoint`). A reader reads the label, the summary, and any pages after it.
:::

A Delta table is a directory with data files and a `_delta_log/` directory. Each commit creates a file named by its version, zero padded (`00000000000000000012.json`). The file is a list of **actions**, one JSON object per line:

| Action | Meaning |
|---|---|
| `add` | A data file is now part of the table, with partition values, size, modification time, a `dataChange` flag and a JSON string of statistics (record count, min, max, null counts) |
| `remove` | A data file is logically deleted as of this version; the physical file stays until VACUUM |
| `metaData` | Schema, partition columns, table properties and configuration; a new one replaces the old |
| `protocol` | The minimum reader and writer versions and the table features a client must support |
| `commitInfo` | Free-form audit data: operation name, parameters, user, metrics such as rows written |
| `txn` | An application id with a version number, used for idempotent writes (Structured Streaming's `foreachBatch` writers use it so a replayed micro-batch is not applied twice) |

```json
{"add":{"path":"country=IN/part-0007.snappy.parquet","partitionValues":{"country":"IN"},"size":134217728,"dataChange":true,"stats":"{\"numRecords\":1048576,\"minValues\":{\"order_id\":1},\"maxValues\":{\"order_id\":9999}}"}}
{"remove":{"path":"country=IN/part-0003.snappy.parquet","deletionTimestamp":1731400000000,"dataChange":true}}
```

The state of the table at version N is the result of replaying all actions from version 0 to N: the set of `add`s that have not been cancelled by a `remove`, plus the latest `metaData` and `protocol`. Replaying thousands of small JSON files on every query would be slow, so Delta writes a **checkpoint** (a Parquet file holding the whole replayed state) every 10 commits by default (`delta.checkpointInterval`). A small file `_delta_log/_last_checkpoint` points to the newest one. A reader reads that pointer, loads the checkpoint, lists only the JSON commits after it and replays those. The driver does this in a distributed way for big tables: the log itself is read as a DataFrame, which is why a snapshot of a table with millions of files can still be built quickly.

[[fig:storageopt_commit]]

**Data skipping statistics.** The statistics in each `add` action cover the first 32 columns of the table by default (`delta.dataSkippingNumIndexedCols`; `delta.dataSkippingStatsColumns` selects specific columns instead). Long strings are truncated in the min and max. A filter column in position 40 gets no file skipping at all, and wide tables silently lose the benefit. Either keep frequently filtered columns early in the schema, raise the setting, or list the columns explicitly.

> **Pitfall:** Collecting statistics costs write time and log size. Raising the number to cover a 300-column table makes every commit heavier. Index the columns you actually filter and join on.

::: deeper
**Table features and protocol.** The `protocol` action names the reader and writer versions and the *table features* the table uses, such as deletion vectors, column mapping or change data feed. A client that does not understand a required reader feature must refuse the table instead of returning wrong results. Enabling a feature on an existing table can therefore lock out older engines, which is a real migration concern: check which engines read the table (Trino, Flink, older Spark) before enabling.

**Column mapping.** With `delta.columnMapping.mode` set to `name` or `id`, the log keeps logical column names separate from physical Parquet column names, so renaming or dropping a column is a metadata-only change that does not rewrite data. Without it, renaming a column is not possible without rewriting the files.

**What the log gives time travel.** `VERSION AS OF n` replays the log to commit n and `TIMESTAMP AS OF t` finds the commit by its timestamp. This works while both the log files and the data files of that version still exist, which is why the two retention clocks (described under maintenance) matter.

**Failure view.** A writer that crashes after writing data files but before creating the commit file leaves orphan data files that no version references. They cost storage but cannot corrupt a reader. VACUUM later removes them once they are older than the retention period.

> **Interview:** "A Delta table with 50,000 commits opens slowly. Why, and what do you check?" Opening needs the latest checkpoint plus the commits after it. Check that checkpoints are being written (`_last_checkpoint` is recent), that the number of JSON files after the last checkpoint is small, and that log retention is cleaning old log files. Also check the number of live files: millions of small files make the checkpoint itself large, so compaction is the real fix.
:::

::: check
?? How does a reader of a Delta table find the current state without reading every commit file?
It reads `_last_checkpoint`, loads that Parquet checkpoint, and replays only the JSON commit files that came after it.

?? Your filter column is the 45th column of a wide Delta table and queries read every file. Why?
Statistics are collected only for the first 32 columns by default, so no min/max exists for that column and no file can be skipped. Reorder, raise `delta.dataSkippingNumIndexedCols` or name the columns explicitly.
:::

::: resources
- Blog: [Spark Internals stories: The Delta transaction log](https://vinodkc.github.io/sparklearning/data-sources/delta_lake_transaction_log.html) · Vinod KC, the actions and replay walked through step by step
- Blog: [Spark Internals stories: Deletion vectors, column mapping, liquid clustering](https://vinodkc.github.io/sparklearning/data-sources/delta_format_features.html) · Vinod KC, how table features change the read path
- Docs: [Delta Lake table properties](https://docs.delta.io/latest/table-properties.html) · official list of checkpoint, skipping and retention properties
- Paper: [Delta Lake VLDB paper](https://www.vldb.org/pvldb/vol13/p3411-armbrust.pdf) · section on the log and checkpoints
- Repo: [delta-io/delta protocol specification](https://github.com/delta-io/delta/blob/master/PROTOCOL.md) · the exact definition of every action
:::

### Concurrent writers and isolation

::: plain
Two people editing the same shared document offline, then both pressing save. If they edited different paragraphs, the second save can merge cleanly. If they rewrote the same paragraph, the second save is rejected and they must redo it. Optimistic concurrency works the same way: nobody locks anything, you check for clashes at the moment of saving.
:::

Table formats do not lock. They use **optimistic concurrency control**:

1. A writer reads the current version N and notes what it read (which files, which predicates).
2. It does its work and writes new data files. These are invisible; no log entry references them yet.
3. It tries to commit version N+1. The commit is atomic and exclusive: only one writer can create that version.
4. If another writer got N+1 first, the loser does not just fail. It reads the winning commits and checks whether they touched anything *this transaction depends on*. If not, it retries at N+2. If so, it raises a conflict error and the job must be rerun.

What conflicts in Delta:

| Winner did | Loser did | Result |
|---|---|---|
| Blind append | Blind append | Retried silently, both succeed |
| Appended rows matching the loser's read predicate | UPDATE / DELETE / MERGE | `ConcurrentAppendException` |
| Deleted a file the loser read | Read-modify-write on it | `ConcurrentDeleteReadException` |
| Deleted a file | Deleted the same file | `ConcurrentDeleteDeleteException` |
| Changed the schema or properties | Anything that read the schema | `MetadataChangedException` |

Two practical rules follow. First, **partition or cluster concurrent writers apart**: two MERGEs touching different partitions conflict only if their ON clause does not pin the partition, because the check uses the predicates the transaction read. Putting the partition column in the condition turns false conflicts into clean retries. Second, **make jobs idempotent**: a failed writer leaves unreferenced files, and the job should be safe to rerun (use `txn` application ids in streaming or overwrite by partition).

**Isolation levels.** Delta defines `Serializable` (all reads and writes behave as if serial) and the weaker `WriteSerializable`, which only guarantees that committed writes are serializable; some concurrent appends can reorder relative to reads, which allows more concurrency. In the open-source package `delta.isolationLevel` defaults to `Serializable` and `DeltaConfig.scala` accepts only that value; `WriteSerializable` is the level Databricks documents as the default for its own runtime, so check which one your platform uses. Iceberg exposes `serializable` (the default) and `snapshot` per operation (`write.delete.isolation-level`, `write.update.isolation-level`, `write.merge.isolation-level`) and retries failed commits (`commit.retry.num-retries`, default 4).

**Multi-cluster writes on object stores.** The commit needs *put-if-absent*: creating a version file must fail if it already exists. HDFS and many on-prem stores provide it; early S3 did not give a safe exclusive create. Delta therefore supports a coordinating LogStore, for example `S3DynamoDBLogStore`, which uses a DynamoDB table to arbitrate. Iceberg avoids the problem by delegating the atomic swap to the catalog (Hive Metastore, JDBC, REST). For an on-prem MinIO or HDFS deployment, check what the store and your Delta version guarantee before running writers from several clusters.

::: deeper
**Where the check happens.** Delta's `OptimisticTransaction` records `readPredicates`, `readFiles` and whether the transaction read the whole table. On a conflicting commit, `ConflictChecker` compares the winning commits' `add` and `remove` actions with those reads. Blind appends have an empty read set, which is why they can never conflict with each other. A `MERGE` always reads the target (to find matches), so it conflicts with any concurrent append that could match its condition.

**Why `WriteSerializable` exists (Databricks).** Under strict `Serializable`, an append that lands between a transaction's read and its commit can invalidate it even if its own writes are unaffected. `WriteSerializable` lets such transactions proceed, because the final table could be reached by *some* serial order of the writes. The price is that a reader might see a state that no serial execution of all operations would show.

**Operational symptom.** A nightly MERGE and an hourly compaction collide; OPTIMIZE rewrites files that the MERGE has read, so the MERGE fails with `ConcurrentDeleteReadException`. Fix by scheduling, or by partitioning both jobs so they touch disjoint files (compact only partitions the MERGE does not touch), or by enabling deletion vectors so compaction rewrites less.

> **Interview:** "Two Spark jobs both append to a Delta table at the same time. Is that safe? What if one is a MERGE?" Appends are safe: both write files, race for the next version, and the loser sees that the winner only added files that its blind append did not read, so it retries. A MERGE reads the target, so a concurrent append whose rows could match the merge condition raises a conflict. Reduce conflicts by putting the partition column in the merge condition and scheduling or isolating jobs by partition.
:::

::: check
?? Why can two blind appends never conflict?
They read nothing from the table, so there is nothing a winning commit could invalidate; the loser just retries at the next version.

?? What do you get when a compaction job and a MERGE touch the same files?
The one that commits second fails with a concurrent-modification exception (for example `ConcurrentDeleteReadException`) and must be rerun, which is why compaction is usually scheduled around, or scoped away from, active merge partitions.
:::

::: resources
- Docs: [Delta Lake: concurrency control](https://docs.delta.io/latest/concurrency-control.html) · the conflict matrix and isolation levels
- Docs: [Iceberg: reliability](https://iceberg.apache.org/docs/latest/reliability/) · atomic swaps, retries and isolation
- Paper: [Delta Lake: High-Performance ACID Table Storage](https://www.vldb.org/pvldb/vol13/p3411-armbrust.pdf) · the commit protocol and the S3 limitation
- Repo: [delta-io/delta protocol specification](https://github.com/delta-io/delta/blob/master/PROTOCOL.md) · how commits and conflicts are defined
- Docs: [Apache Iceberg documentation](https://iceberg.apache.org/docs/latest/) · commit retry and isolation table properties
:::

## Changing and laying out data

Once the metadata model is clear, the performance questions are about what a write costs and what a read skips. This group covers row-level changes (copy-on-write against merge-on-read, `MERGE INTO`, deletion vectors), then physical layout and data skipping, and then the maintenance and retention that keep the table fast and legal.

### Row-level changes: MERGE, copy-on-write and merge-on-read

::: plain
A printed book cannot have one word edited. Copy-on-write reprints the whole page every time one word changes: reading stays easy, writing is heavy. Merge-on-read slips a sticky note in saying "cross out word 7 on page 12"; writing is quick, and readers apply the notes as they read until someone reprints the clean page.
:::

Parquet files are immutable, so an `UPDATE`, `DELETE` or `MERGE` has to produce new files. There are two strategies, and which one a table uses is a property of the table.

**Copy-on-write (CoW).** Find every data file that contains an affected row, rewrite each of them in full with the change applied, and commit `remove` for the old files and `add` for the new ones. Reads are fastest because there is nothing extra to apply. Write cost is proportional to the *size of the files touched*, not the number of rows changed: updating one row in each of 5,000 files rewrites 5,000 files. Delta's `MERGE` runs in two passes: an inner join of source and target to find the touched files, and then a rewrite of those files with the matched and unmatched logic applied. That is why the first lever for any MERGE is to shrink the set of files in the first pass.

**Merge-on-read (MoR).** Write the change separately and combine at read time:

- Delta **deletion vectors** (`delta.enableDeletionVectors`) store the positions of deleted rows in a small side file attached to the data file. An update becomes a delete marker plus a new small data file with the new row.
- Iceberg writes **position delete files** (file path and row position) or **equality delete files** (rows matching column values), selected per operation by `write.delete.mode`, `write.update.mode` and `write.merge.mode` (`copy-on-write` or `merge-on-read`). Newer Iceberg format versions use binary deletion vectors instead of position delete files.
- Hudi merge-on-read tables write changes to **log files** next to the base file and merge them on read; a **compaction** instant folds logs into new base files.

Writes are cheap and proportional to the changed rows. Reads pay the cost of applying deletes until compaction rewrites the files. Delete files also have a cost for the reader's planning, since every scan task has to carry its relevant delete files.

[[fig:storageopt_cowmor]]

| | Copy-on-write | Merge-on-read |
|---|---|---|
| Write cost | Rewrites whole files | Small delete or log files |
| Read cost | Lowest | Applies deletes on the fly until compaction |
| Best for | Batch updates touching few files, read-heavy tables | Frequent small updates, CDC streams, GDPR deletes |
| Maintenance | Compact small files | Compact and purge delete files regularly |
| Reader compatibility | Anything that reads Parquet | Needs a reader that understands the feature |

**Optimizing `MERGE INTO`.** `MERGE` is the workhorse of CDC and upsert pipelines and the most common slow operation:

```sql
MERGE INTO silver.orders t
USING (SELECT * FROM updates WHERE order_date >= '2026-11-01') s
ON t.order_id = s.order_id AND t.order_date >= '2026-11-01'     -- prune the target
WHEN MATCHED THEN UPDATE SET *
WHEN NOT MATCHED THEN INSERT *;
```

On Spark 4.3.0 the SQL parser accepts this statement; execution needs a table format that implements it.

- **Prune the target.** Put a predicate on the target's partition or clustering column in the `ON` condition. Without it the first pass reads the whole target and the second can rewrite most of it.
- **Deduplicate the source** to one row per key before merging. Duplicate source keys either fail the merge (Delta raises an error when multiple source rows match one target row) or produce wrong results.
- **Make the source small and broadcastable.** The join that finds touched files is an ordinary Spark join; a broadcast hash join of the source avoids shuffling the target (see [Shuffle](#shuffle)).
- **Cluster the target by the merge key** so changed rows concentrate in few files.
- **Choose merge-on-read** (deletion vectors) when updates are small and frequent.
- **Avoid unconditional `WHEN NOT MATCHED BY SOURCE` deletes** on huge targets, since they force full scans.

> **Pitfall:** A merge that "only changes today's rows" can still rewrite the whole table if the `ON` clause does not mention the date. The engine cannot infer that old partitions are irrelevant; the condition has to say so.

::: deeper
**Delta MERGE internals.** The first pass joins source with target, selecting target files that have at least one match (`findTouchedFiles`). The second pass rewrites those files, tagging each output row as updated, deleted, inserted or copied. Files not touched are not read in the second pass. Unmatched-only (insert-only) merges can skip the rewrite and just append. With deletion vectors on, the second pass can write DV files and only the changed rows instead of full files.

**Iceberg equality against position deletes.** Position deletes are cheap to apply because they identify exact rows, but writing them needs a read of the target to learn positions. Equality deletes need no read at write time, so streaming writers (Flink) like them, but they are costly for readers since every data file must be checked against them. Compaction (`rewrite_data_files`, and `rewrite_position_delete_files`) is how both are folded back.

**Hudi's choice.** Table type is set at creation: `hoodie.datasource.write.table.type` is `COPY_ON_WRITE` or `MERGE_ON_READ`. Upserts need a record key and a precombine field (the tie-breaker when the batch has duplicate keys). Index lookup (bloom or otherwise) finds the file group for each key, which is the step to tune for large tables.

**Change data feed.** Delta's change data feed (`delta.enableChangeDataFeed`) records row-level changes with `_change_type` (insert, update_preimage, update_postimage, delete) so downstream jobs can consume only what changed. Iceberg offers changelog views through a procedure over snapshots. Both depend on retention: the feed is only available while the underlying files and log exist.

> **Interview:** "Our hourly MERGE takes 90 minutes on a 50 TB table and it only upserts a million rows. Fix it." Add the date or partition predicate to the `ON` condition so only recent files are read and rewritten, dedupe the source on the key and keep it small enough to broadcast, cluster the target by the key to concentrate matches, consider deletion vectors or merge-on-read to avoid rewriting whole files, and compact on a schedule so reads do not degrade. Verify with the Spark UI that the first pass reads a fraction of the table.
:::

::: check
?? Why does updating one row in each of 5,000 files make a copy-on-write MERGE slow?
It must rewrite all 5,000 files in full, so the cost scales with the bytes of files touched, not with rows changed.

?? What does a deletion vector store, and when is it applied?
A compact record of the row positions deleted in a data file, kept in a side file; readers apply it when scanning, and compaction or a purge later rewrites clean files.
:::

::: resources
- Blog: [Spark Internals stories: Delta UPDATE, DELETE and MERGE](https://vinodkc.github.io/sparklearning/data-sources/delta_dml_copy_on_write.html) · Vinod KC, the two-pass copy-on-write rewrite
- Blog: [Spark Internals stories: Deletion vectors, column mapping, liquid clustering](https://vinodkc.github.io/sparklearning/data-sources/delta_format_features.html) · Vinod KC, how deletion vectors are read and purged
- Docs: [Apache Iceberg documentation](https://iceberg.apache.org/docs/latest/) · see the configuration page for the write mode properties
- Docs: [Apache Hudi documentation](https://hudi.apache.org/docs/overview) · table types, compaction and indexing
- Docs: [Delta Lake table properties](https://docs.delta.io/latest/table-properties.html) · `delta.enableDeletionVectors`, `delta.enableChangeDataFeed`
:::

### Layout and data skipping

::: plain
A bookshop that shelves books in random order forces you to check every shelf. One that groups by author lets you walk straight to the right shelf, and the label on each shelf ("authors A to D") is the statistic that lets you skip the others. Data skipping only works if the shelves are sorted the same way you search.
:::

Per-file statistics are only useful when files have **narrow ranges** on the columns people filter on. If every file spans all countries and all dates, min/max says "might contain" for every file and nothing is skipped. Layout work is making ranges narrow.

[[fig:storageopt_skip]]

**Stats-based skipping.** The planner compares the query's predicates with each file's min, max and null count (from the Delta `add` action or Iceberg manifest) and drops files that cannot match. Spark then pushes the filter to Parquet, which skips *row groups* with the same idea (`spark.sql.parquet.filterPushdown`, true on Spark 4.3.0). Skipping is conservative: it can prove "no match" but never "match".

**Bloom filters.** Min/max cannot help with an equality lookup on a high-cardinality, unsorted column such as a user id or a trace id. Parquet supports **bloom filters** per column chunk: a bit-set that answers "definitely not here" or "maybe here". They are opt-in because they add file size. Spark passes Parquet options through the writer, and Parquet then writes filters for the named columns. Iceberg exposes them as table properties (`write.parquet.bloom-filter-enabled.column.<col>`) and Delta's OSS read path uses Parquet's own filter support; Delta's separate bloom-filter *index* is a Databricks feature, not part of the open-source package.

**Layout techniques:**

- **Partitioning** by a low-cardinality column (date) prunes whole directories but over-partitioning creates small files.
- **Sorting** within files makes ranges narrow on the leading sort column only.
- **Z-order** (`OPTIMIZE ... ZORDER BY (a, b)`) interleaves the bits of several columns so ranges are reasonably narrow on all of them. It rewrites the files in the optimized range each time, and gets less effective as the number of columns grows.
- **Liquid clustering** (Delta, `CLUSTER BY (cols)`) replaces partitioning and Z-order with clustering that is maintained incrementally; the clustering columns can be changed without rewriting the whole table. Iceberg's equivalent is a table **sort order** (`WRITE ORDERED BY`) plus `rewrite_data_files` with a sort or `zorder` strategy.
- **Hidden partitioning and partition evolution (Iceberg).** Partition columns are *transforms* of source columns (`days(ts)`, `bucket(16, id)`), so a query on `ts` prunes without anyone writing a derived `dt` column, and the partition spec can change (monthly to daily) without rewriting old data; each manifest keeps the spec it was written with.
- **Storage-partitioned joins (Iceberg and other V2 sources).** If two tables are bucketed or partitioned compatibly on the join key, Spark can join them without shuffling either side. On Spark 4.3.0, `spark.sql.sources.v2.bucketing.enabled` defaults to true, along with `spark.sql.sources.v2.bucketing.pushPartValues.enabled`, while `spark.sql.sources.v2.bucketing.partiallyClusteredDistribution.enabled` defaults to false and `spark.sql.requireAllClusterKeysForCoPartition` to true. The join key must match the partition transform on both sides.

```sql
CREATE TABLE lake.db.events (id BIGINT, ts TIMESTAMP, payload STRING)
USING iceberg
PARTITIONED BY (days(ts), bucket(16, id))
TBLPROPERTIES ('write.merge.mode'='merge-on-read', 'write.delete.mode'='merge-on-read');
```

The Spark SQL parser accepts this DDL; executing it needs the Iceberg runtime and a configured catalog.

Choose clustering columns from the filters and join keys that dominate the workload, and measure files scanned before and after (the Spark UI shows "number of files read" on the scan node, see [Spark UI mastery](#ui)).

> **Pitfall:** Z-ordering on six columns is not six times as good as sorting on one. Pick the two or three columns that really appear in filters, or the ranges stay wide on every column.

::: deeper
**Why small files kill skipping.** Statistics help per file, but each file costs an open, a footer read and a task. The target is files of a few hundred MB (Iceberg's `write.target-file-size-bytes` defaults to 512 MB; Delta's OPTIMIZE targets about 1 GB by default). Compaction before clustering gives clustering something worth ordering.

**Z-order versus Hilbert versus sort.** A linear sort is perfect for one column and useless for the second. Z-order (Morton) and Hilbert curves map multiple columns to one dimension while keeping nearby points nearby; Hilbert has better locality with fewer jumps but costs more to compute. Delta's liquid clustering uses Hilbert-curve based clustering.

**Where skipping fails.** Filters with functions on the column (`WHERE lower(name) = ...`), implicit casts, non-deterministic predicates and columns beyond the statistics limit do not use min/max. Null-heavy columns and string truncation reduce precision.

> **Interview:** "Queries filter on `customer_id` and `event_date`; the table is partitioned by `event_date` and still slow on customer lookups. What next?" Within each date partition files all span most customer ids, so min/max skips nothing. Cluster by `customer_id` inside partitions (Z-order or liquid clustering, or a sort order in Iceberg), compact first so files are right-sized, and add a Parquet bloom filter on `customer_id` for point lookups. Confirm with the scan metrics that files read drops.
:::

::: check
?? Why did adding Z-order not help a query on a column outside the Z-order columns?
Z-order narrows ranges only on the columns used; other columns keep wide ranges, so min/max cannot skip files for them.

?? What does hidden partitioning let you do that directory partitioning does not?
Filter on the real column (`ts`) while partitions are derived by transform, and change the partition scheme later without rewriting old data.
:::

::: resources
- Blog: [Spark Internals stories: OPTIMIZE, Z-order and VACUUM](https://vinodkc.github.io/sparklearning/data-sources/delta_optimize_and_vacuum.html) · Vinod KC, how compaction and Z-order rewrite files
- Docs: [Apache Iceberg documentation](https://iceberg.apache.org/docs/latest/) · partitioning, sort orders and Spark procedures
- Docs: [Delta Lake documentation](https://docs.delta.io/latest/index.html) · OPTIMIZE, Z-order and liquid clustering
- Docs: [Parquet configuration](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html#configuration) · filter pushdown and compression settings
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast and join settings
:::

### Maintenance, time travel and retention

::: plain
A filing cabinet keeps every old version of every document. Time travel is the right to pull out last month's version; vacuum is the shredder day. The longer the shredder waits, the further back you can look, and the more cabinet space you pay for. Deleting a person's record from the latest version does not shred the older copies.
:::

Every commit leaves files behind. Maintenance has three jobs: **compact** small files, **expire** old versions and **remove** unreferenced files.

```sql
OPTIMIZE orders WHERE order_date >= '2026-11-01' ZORDER BY (customer_id);   -- Delta compaction + clustering
VACUUM orders RETAIN 168 HOURS DRY RUN;                                     -- Delta: list what would be deleted
SELECT * FROM orders VERSION AS OF 120;                                     -- time travel (Delta)
SELECT * FROM orders TIMESTAMP AS OF '2026-11-12 00:00:00';
CALL lake.system.expire_snapshots(table => 'db.events', retain_last => 5);  -- Iceberg
```

On Spark 4.3.0 without Delta the parser rejects `OPTIMIZE`, `VACUUM ... DRY RUN`, `REORG` and `RESTORE`; they are Delta SQL extensions. `VERSION AS OF`, `TIMESTAMP AS OF` and `CALL` parse in core Spark and are executed by the table format.

**Two retention clocks (Delta).** `delta.deletedFileRetentionDuration` (default 1 week) says how long a *removed data file* must be kept before VACUUM may delete it. `delta.logRetentionDuration` (default 30 days) says how long *log history* is kept. Time travel to version V needs both V's log entries and the data files V references. A table vacuumed with defaults can therefore show a 10-day-old version in its history but fail to read it, because the files are gone. VACUUM refuses a retention shorter than the default unless `spark.databricks.delta.retentionDurationCheck.enabled` is set to false; the check exists because a long-running reader or writer may still be using files older than a short retention.

**Iceberg's equivalent.** `expire_snapshots` removes snapshots older than a cutoff while keeping a minimum number (`history.expire.max-snapshot-age-ms`, default 5 days, and `history.expire.min-snapshots-to-keep`), and deletes data files only referenced by expired snapshots. `remove_orphan_files` removes files that no snapshot ever referenced (failed writes), and `rewrite_manifests` repairs metadata layout.

**Rollback.** Because old versions are just older file lists, rollback is a metadata operation: `RESTORE TABLE ... TO VERSION AS OF n` in Delta and `rollback_to_snapshot` in Iceberg. It works only while the files still exist.

**GDPR-style deletes.** The legal requirement is that the data is *gone*, not just hidden:

1. `DELETE FROM orders WHERE customer_id = 42` publishes a new version without those rows. Old versions still list files containing them and time travel can still read them.
2. With copy-on-write, the rewritten files no longer have the rows, but the old files remain until retention allows removal. With deletion vectors, the rows are still physically in the data file until the file is rewritten (`REORG TABLE ... APPLY (PURGE)` in Delta, or compaction).
3. Run VACUUM (Delta) or expire snapshots and remove orphans (Iceberg) after the retention window, then verify no old file still contains the key.
4. Backups, logs and downstream copies are separate problems.

Set retention so it is shorter than the legal deadline, and automate the sequence.

> **Pitfall:** Setting `deletedFileRetentionDuration` to 0 and disabling the safety check to make VACUUM delete immediately can corrupt long-running readers and breaks streaming jobs that read older versions. Prefer a short but real retention.

::: deeper
**Compaction concurrency.** OPTIMIZE and `rewrite_data_files` write new files and commit like any writer, so they can conflict with updates (see the concurrency topic). Delta's OPTIMIZE is designed not to conflict with appends, since it only removes files with `dataChange=false`; with updates, it can.

**Log cleanup.** Old JSON commit files and checkpoints are deleted when older than `delta.logRetentionDuration` and after a checkpoint covers them, normally as a side effect of checkpoint creation. So retention is evaluated during writes, not on a timer.

**Streaming and retention.** A streaming reader that falls behind more than the log retention loses its position; Delta streams raise an error when the files for the version they need are gone. Size retention above your worst-case consumer outage.

**Metadata growth.** Iceberg's `rewrite_manifests` and snapshot expiry keep the tree shallow; Delta's checkpoints and log cleanup do the same. A table with hundreds of thousands of commits and no cleanup has slow planning even if the data is perfectly laid out.

> **Interview:** "A user asks to be forgotten; you ran DELETE. Are you done?" No. The DELETE hid the rows in the newest version, but older versions and files still contain them. After the retention period, VACUUM or snapshot expiry must remove the old files; with deletion vectors, purge or compact so the rows leave the data files too. Document the sequence, verify afterwards, and cover non-table copies.
:::

::: check
?? After DELETE and a default VACUUM the next day, is the data physically gone?
No. VACUUM keeps removed files younger than the 7-day `deletedFileRetentionDuration`, so the files remain until that period passes.

?? What is the difference between the two Delta retention properties?
`deletedFileRetentionDuration` protects removed data files from VACUUM; `logRetentionDuration` controls how long log history is kept. Time travel needs both.

?? Why run `VACUUM ... DRY RUN` first?
It lists the files that would be deleted, so you can check the retention and scope before anything is permanently removed.
:::

::: resources
- Blog: [Spark Internals stories: OPTIMIZE, Z-order and VACUUM](https://vinodkc.github.io/sparklearning/data-sources/delta_optimize_and_vacuum.html) · Vinod KC, what VACUUM deletes and why
- Docs: [Delta Lake table properties](https://docs.delta.io/latest/table-properties.html) · retention and checkpoint properties
- Docs: [Iceberg: reliability](https://iceberg.apache.org/docs/latest/reliability/) · snapshot expiry and maintenance context
- Docs: [Apache Iceberg documentation](https://iceberg.apache.org/docs/latest/) · the maintenance procedures
- Docs: [Delta Lake documentation](https://docs.delta.io/latest/index.html) · VACUUM, RESTORE and REORG reference
:::

## Cost

Table design decides the biggest part of the bill: bytes stored, bytes read and cluster time spent rewriting. Cheaper clusters matter less than fewer bytes.

### Compression, sort order, preemptible capacity and re-reads

::: plain
Packing a suitcase: folding clothes tighter (a stronger codec) takes more effort but fits more; grouping similar items together (sorting) packs best of all; and not unpacking the same bag every day (caching) saves the most time.
:::

**Codec.** Spark's Parquet default is `snappy` (`spark.sql.parquet.compression.codec`). `zstd` compresses noticeably better at modest CPU cost and has tunable levels; it usually wins for data that is stored long and read often, while snappy decompresses slightly faster and suits hot, short-lived intermediates. Iceberg's table property `write.parquet.compression-codec` selects it per table. Always measure on your own data:

```python
df.write.option("compression", "snappy").parquet(out)   # 75 MB on 2M rows with an md5 string column
df.write.option("compression", "zstd").parquet(out)     # 42 MB on the same data
df.sortWithinPartitions("country", "sku").write.option("compression", "zstd").parquet(out)  # 5.6 MB -> 2.4 MB on 3 small int columns
df.write.option("parquet.bloom.filter.enabled#sku", "true").parquet(out)   # bloom filter for one column
```

These writes were run on Spark 4.3.0 in local mode. The bloom filter option adds filter data to the file (about 1 MB on the 2M-row file above), so use it only for columns used in equality lookups.

**Sort keys and column order.** Parquet encodes with dictionaries and run-length encoding, so long runs of equal values compress very well. Sorting within files by low-cardinality columns first (country, then SKU) creates those runs and, as the example shows, can shrink a file by more than half on top of the codec. Random high-cardinality columns such as hashes or UUIDs do not compress whatever you do, so do not store them twice. Sort order also narrows min/max ranges for skipping.

**Preemptible capacity.** On Kubernetes or a shared YARN queue, cheap capacity can be taken away. Make jobs tolerate it: keep the driver on stable capacity and executors on preemptible nodes; turn on graceful decommissioning (`spark.decommission.enabled` and `spark.storage.decommission.enabled`, with block migration under `spark.storage.decommission.*`), or use dynamic allocation with `spark.dynamicAllocation.shuffleTracking.enabled`; keep stages short and idempotent so a lost executor costs a task, not an hour; write output with an atomic commit so retries are safe. On Google Cloud the managed equivalent is Spot VMs on GKE or Dataproc secondary workers.

**Avoiding re-reads.** If two or three downstream jobs reuse an expensive intermediate, persist it as a table (it survives restarts and is visible to others) rather than relying on `cache()`, which lives only as long as the application's executors. Use `cache()` inside one job that reuses a DataFrame several times (see [PySpark-specific performance](#pyperf)). Skip both for data read once; recomputing a cheap scan is faster than storing it.

> **Tip:** Compaction and snapshot expiry usually save more than any cluster change: fewer files means fewer tasks and fewer object-store requests, and expiring old snapshots frees the storage of rewritten files.

::: deeper
**Reading the saving honestly.** The size gap between snappy and zstd depends on the data: text and repetitive columns gain a lot, while already-dense numeric or hashed columns gain little. Compare bytes per row on a representative partition, not the whole table, and include read CPU in the comparison, because a smaller file that is slower to decode can raise cluster cost on read-heavy tables. Also check which engines read the files: any reader of the table must support the codec, which matters for older tools.

**Spot cost arithmetic.** Preemptible nodes are cheaper per hour but a job that restarts loses work. If a stage needs 40 minutes and executors are reclaimed on average every few hours, decommissioning or tracked shuffle files keep the loss small; if preemption comes every 15 minutes, move the long, shuffle-heavy stages to stable nodes and keep only short, stateless stages on preemptible ones.

**Where compression time goes.** Higher zstd levels slow writes much more than reads, so use a mid level for frequently rewritten tables and a high level for cold, compacted data. Compaction is the natural moment to recompress.

**Preemption failure modes.** The expensive case is losing an executor that holds shuffle output, which forces map stages to rerun. Decommissioning migrates blocks before shutdown; without it, shuffle tracking or an external shuffle service limits the damage (see [Shuffle](#shuffle)). Repeated stage retries in the UI are the sign preemption is hurting.

> **Interview:** "How would you cut the storage bill of a 2 PB lakehouse by 30 percent without changing queries?" Recompress cold partitions with zstd during compaction, sort within files to improve encoding, compact small files, expire old snapshots and remove orphan files, drop duplicated or never-read columns, and confirm the gain by comparing bytes per row before and after.
:::

::: check
?? Why does sorting within files shrink Parquet output?
Equal values sit next to each other, so dictionary and run-length encodings store them in far fewer bytes.

?? Cache or write a table: how do you decide?
Cache for reuse inside one running job; write a table when several jobs or restarts reuse the result.
:::

::: resources
- Docs: [Parquet configuration](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html#configuration) · codec and Parquet writer settings
- Docs: [Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · executors on preemptible nodes and decommissioning
- Docs: [Apache Iceberg documentation](https://iceberg.apache.org/docs/latest/) · `write.parquet.compression-codec` and file size properties
- Docs: [Delta Lake table properties](https://docs.delta.io/latest/table-properties.html) · file size and optimize properties
:::

## Wrap-up

### Cheat sheet

| Topic | Rule to remember |
|---|---|
| Table format | Metadata listing the Parquet files of each version; commit = atomic publish of a new list |
| Delta log | JSON commits of `add`, `remove`, `metaData`, `protocol`, `commitInfo`, `txn`; replay to get state |
| Checkpoint | Parquet snapshot every 10 commits; `_last_checkpoint` points to it |
| Iceberg tree | Metadata file, manifest list, manifests, data files; atomic swap in the catalog |
| Hudi | Timeline, file groups, record-key index; CoW or MoR table type |
| Concurrency | Optimistic: blind appends retry, real overlaps raise conflict exceptions |
| Isolation | Delta `Serializable` (open-source default; Databricks defaults to the weaker `WriteSerializable`); Iceberg `serializable` or `snapshot` |
| S3 writers | Need put-if-absent: a LogStore such as `S3DynamoDBLogStore`, or a catalog |
| CoW vs MoR | Rewrite files (fast read) vs delete files or vectors (fast write) |
| MERGE | Prune the target in `ON`, dedupe source, broadcast it, cluster by key |
| Skipping | Min/max per file, first 32 columns in Delta by default; needs clustering |
| Bloom filters | Parquet column option for equality lookups on high-cardinality columns |
| Clustering | Z-order, liquid clustering, Iceberg sort order and hidden partitioning |
| Retention | Delta: files 1 week, log 30 days; time travel needs both |
| GDPR | DELETE, then purge or compact, then VACUUM or expire after retention |
| Codec | Default snappy; zstd smaller at modest CPU; sort within files helps |
| Spot capacity | Decommissioning, shuffle tracking, idempotent stages |

### Practice

::: try
**1. Skipping.** A table partitioned by day has queries on `customer_id` that read every file in the day. Name three changes and how you would verify each.
:::

?? Answer to 1
Cluster by `customer_id` (Z-order, liquid clustering or a sort order), compact first so files are right sized, and add a Parquet bloom filter for point lookups. Verify with the scan node's "number of files read" and bytes read before and after.

::: try
**2. Conflicts.** An hourly MERGE fails now and then with `ConcurrentDeleteReadException`. Give the likely cause and two fixes.
:::

?? Answer to 2
A compaction or another update rewrote files the MERGE had read. Pin the partition in the MERGE condition and compact only other partitions, schedule the jobs apart, or use deletion vectors so rewrites are smaller.

::: try
**3. Time travel.** A user cannot query a version from 10 days ago on a table vacuumed daily with default settings. Explain and name the setting to change.
:::

?? Answer to 3
The log entries remain (30 days) but VACUUM deleted data files removed more than 7 days ago. Raise `delta.deletedFileRetentionDuration` to the time-travel window you need and accept the storage cost.

::: try
**4. Interview task.** Design the delete process for a "forget me" request on an Iceberg table that uses merge-on-read.
:::

?? A solution to 4
Run `DELETE`, then compact (`rewrite_data_files`) so delete files are applied and data files rewritten, expire snapshots older than the legal window, run `remove_orphan_files`, verify that old snapshots no longer return the key, and handle backups separately.

### What comes next

The next section is [Spark UI mastery](#ui). It shows how to read the scan metrics, stage timelines and SQL plans that prove whether the layout and maintenance choices from this section actually helped.
