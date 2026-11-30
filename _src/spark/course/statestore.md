This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Where state lives

::: plain
Every stateful operator (aggregation, deduplication, stream-stream join, transformWithState) keeps its state in a **state store**, one instance per shuffle partition of that operator. The task that processes partition 7 in batch N loads state partition 7 as of batch N−1, applies the batch's rows, and commits version N.
:::

[[fig:stateStore]]

Two consequences follow:

- **State is tied to the number of shuffle partitions**, recorded in the checkpoint at the query's first run. Changing `spark.sql.shuffle.partitions` later has no effect on that query; changing it requires a new checkpoint (or offline state repartitioning).
- **State is versioned per batch**, so a failed batch can be retried from the previous committed version.

### Two providers

**HDFS-backed state store** (the default `HDFSBackedStateStoreProvider`). Each partition's state is a hash map in executor JVM memory. Each batch writes a **delta file** of changes to the checkpoint location, and periodically a full **snapshot**. Simple and fast for small state, but all state lives on the JVM heap: millions of keys mean GC pauses and executor OOMs.

**RocksDB state store.** State lives in a RocksDB instance on the executor's local disk with an in-memory cache, so it can be far larger than the heap.

```python
spark.conf.set("spark.sql.streaming.stateStore.providerClass",
  "org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider")
spark.conf.set("spark.sql.streaming.stateStore.rocksdb.changelogCheckpointing.enabled", "true")
```

At commit, RocksDB either uploads changed files of a snapshot, or with **changelog checkpointing** uploads only a small changelog of the batch's changes and takes snapshots in the background, which makes commits much faster. Real-Time Mode uses RocksDB by default, and since Spark 4.1 RocksDB memory is accounted inside the unified memory manager.

### Recovery

When a task (or the whole query) restarts, the state for partition p at version N is rebuilt from the **latest snapshot** at or before N plus the **deltas or changelogs** after it. Long chains of deltas make recovery slow, which is why background **maintenance** creates snapshots and deletes old versions (`spark.sql.streaming.minBatchesToRetain`, 100 by default). Spark 4.1 and 4.2 added **snapshot lag detection** (and forced snapshot upload when a partition's snapshots fall behind), **checksums** on state files and rows to detect corruption, and **automatic snapshot repair**.

### Looking inside state

Spark 4.0 added the **state data source**, which reads a query's state from its checkpoint as an ordinary DataFrame. This is invaluable for debugging "why is state so big" or "why didn't this key emit":

```python
state = (spark.read.format("statestore")
         .option("operatorId", 0)            # which stateful operator
         .load("s3://chk/my_query/"))
state.groupBy("partition_id").count().orderBy(F.desc("count")).show()   # skewed state?

meta = spark.read.format("state-metadata").load("s3://chk/my_query/")
meta.show()     # operators, partitions, batch ranges
```

### Metrics to watch

Each batch's progress (`query.lastProgress["stateOperators"]`) reports per operator:

- `numRowsTotal`: keys currently in state. Steady growth without levelling off means state is never evicted.
- `numRowsUpdated`, `numRowsRemoved`: churn per batch.
- `memoryUsedBytes`: memory used by state.
- `numRowsDroppedByWatermark`: late rows dropped.
- `commitTimeMs` and custom metrics such as RocksDB flush and upload times: slow commits lengthen every batch.

### Keeping state bounded

State only shrinks when something removes it. Design every stateful query with one of:

- a **watermark** on aggregations, deduplication and joins;
- **TTL** on transformWithState variables;
- **timers** that clear state when a session or pattern ends;
- explicit `remove()` calls in your logic.

> **Pitfall:** A non-windowed `groupBy("user_id").count()` in update mode keeps one row per user forever. With 500 million users, state eventually takes the query down. Add a window and watermark, or compute such totals in batch.

### Check yourself

::: check
?? Why can you not change `spark.sql.shuffle.partitions` for a running stateful query?
State is partitioned by the original shuffle partition count recorded in the checkpoint; the query must keep using it.

?? When should you switch from the HDFS-backed store to RocksDB?
When state is large (millions of keys or many GB) and heap-resident state causes GC pressure or executor OOMs.

?? What does changelog checkpointing change?
Each commit uploads only a small changelog of the batch's changes instead of snapshot files, with snapshots taken in the background, so commits are faster.

?? How do you investigate a query whose state keeps growing?
Read state with the state data source to see which keys and partitions dominate, check numRowsTotal trends, and add or fix watermarks, TTL or timers.

?? How is state recovered after a failure?
From the latest snapshot at or before the needed version plus the deltas or changelogs written after it.
:::

## Topics

The essentials of this area, one topic at a time.

### HDFS-backed state store (in-memory maps + delta/snapshot files) vs RocksDB state store

The HDFS-backed provider keeps all state in executor JVM memory, which causes GC trouble with large state. The RocksDB provider keeps state on local disk with a memory cache, handling much larger state.

### `spark.sql.streaming.stateStore.providerClass`

Selects the provider; set it to the RocksDB provider class for large state. Real-Time Mode uses RocksDB by default.

### RocksDB changelog checkpointing and snapshot intervals

Instead of uploading full snapshots each batch, upload only a changelog of changes, with periodic snapshots; this cuts commit latency.

### State store maintenance, snapshot lag detection and forced snapshot upload (4.1-4.2)

Background maintenance creates snapshots and cleans old versions; newer versions detect partitions whose snapshots lag and force uploads.

### Row checksums and automatic snapshot repair (4.1-4.2)

Detect corrupted state rows and repair snapshots automatically.

### State partitions tied to `spark.sql.shuffle.partitions` at first start

The number of state partitions is fixed in the checkpoint at the first run; changing the setting later has no effect on that query.

### State data source reader: `spark.read.format('statestore')` and state metadata (4.0)

Read a query's state as a DataFrame from its checkpoint for debugging, and inspect operator metadata with `state-metadata`.

### State store metrics: rows, memory, commit time

Exposed in query progress; growing rows or commit time is an early warning.

### Async progress tracking (3.4) and asynchronous state checkpointing on some platforms

Async progress tracking writes the offsets and commit logs in the background so the next batch need not wait (option `asyncProgressTrackingEnabled`). The docs limit it to stateless queries with the Kafka sink, and it gives up end-to-end exactly-once because batch offset ranges can change after a failure. Asynchronous state checkpointing is offered by vendors such as Databricks rather than open-source Spark.

### Bounding state: watermarks, TTL, incremental cleanup for dropDuplicates (4.3)

State only shrinks when something removes it; design every stateful query with an eviction rule.

### Snapshots, deltas and maintenance settings

The HDFS-backed store writes a delta file per batch and folds deltas into a snapshot after `spark.sql.streaming.stateStore.minDeltasForSnapshot` (10) of them; a background maintenance task every `spark.sql.streaming.stateStore.maintenanceInterval` (60 s) creates snapshots and deletes old files. With RocksDB, changelog checkpointing (`spark.sql.streaming.stateStore.rocksdb.changelogCheckpointing.enabled`, 3.4) uploads only each batch's changes instead of a full snapshot every batch.
