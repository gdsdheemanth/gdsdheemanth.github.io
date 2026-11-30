This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What an RDD really is

::: plain
A **Resilient Distributed Dataset** is Spark's original abstraction: an immutable collection split into partitions spread across the cluster. You rarely write RDD code today, but every DataFrame query is executed as RDDs, and interview questions about lineage, stages and fault tolerance are really questions about RDDs.
:::

An RDD is fully described by five properties:

1. a list of **partitions**;
2. a **compute function** that produces the data of one partition;
3. a list of **dependencies** on parent RDDs;
4. optionally a **partitioner** (for key-value RDDs, saying which key lives in which partition);
5. optionally **preferred locations** per partition (for data locality, for example the HDFS block hosts).

These five things are enough to rebuild any partition from scratch, which is the "resilient" part.

### Lineage and fault tolerance

Each transformation creates a new RDD that remembers its parent and the function applied. The chain is the **lineage**:

```python
rdd = spark.sparkContext.textFile("logs/*.txt")      # HadoopRDD
errors = rdd.filter(lambda l: "ERROR" in l)          # depends on rdd
pairs = errors.map(lambda l: (l.split()[1], 1))      # depends on errors
counts = pairs.reduceByKey(lambda a, b: a + b)       # shuffle dependency
print(counts.toDebugString().decode())                # prints the lineage
```

If an executor holding partition 7 of `errors` dies, Spark does not need a replica. It re-reads the input split for partition 7 and re-applies `filter`. Only the lost partitions are recomputed. The cost is that a very long lineage (for example an iterative algorithm running 100 rounds) can take a long time to recompute, and planning it can even overflow the stack. **Checkpointing** writes the data to reliable storage and cuts the lineage.

### Narrow and wide dependencies

[[fig:narrowWide]]

This is the single most important idea for understanding Spark performance.

- In a **narrow dependency** each child partition depends on a small, known set of parent partitions: `map`, `filter`, `flatMap`, `mapPartitions`, `union`, and `coalesce`. Spark runs a whole chain of narrow steps inside one task, row by row, without writing anything in between. This is called **pipelining**.
- In a **wide dependency** (also called a shuffle dependency) each child partition needs data from many or all parent partitions: `groupByKey`, `reduceByKey`, `join` (unless both sides share a partitioner), `distinct`, `repartition`, `sortByKey`. The data must be redistributed across the network.

Every wide dependency is a **stage boundary**: the stage before it must finish writing its shuffle files before the stage after it can start reading them.

### Transformations that matter in interviews

**`groupByKey` vs `reduceByKey`.** Both group by key, but `groupByKey` ships every single value across the network and then builds a list per key in memory, so a hot key can blow up a task. `reduceByKey` first combines values inside each map partition (a **map-side combine**), so only one partial result per key per partition is shuffled.

```python
pairs = sc.parallelize([("a", 1), ("b", 1), ("a", 1)] * 1_000_000, 8)
pairs.groupByKey().mapValues(sum)      # shuffles 3,000,000 values
pairs.reduceByKey(lambda x, y: x + y)  # shuffles at most 2 keys × 8 partitions
```

`aggregateByKey` and `combineByKey` generalise this when the result type differs from the value type, for example computing (sum, count) to get an average.

**`mapPartitions`** runs your function once per partition with an iterator. Use it to pay for expensive setup (opening a connection, loading a model) once per partition instead of once per row.

**`repartition` vs `coalesce`.** `repartition(n)` always shuffles and can increase or decrease the count. `coalesce(n)` merges existing partitions without a shuffle, so it can only decrease, and it is cheap, but the merged partitions may be uneven.

### Shared variables

Normally each task gets its own copy of every variable its closure references. Two special variable types exist.

**Broadcast variables** send a read-only value to each *executor* once, using a peer-to-peer (BitTorrent-like) protocol, instead of shipping it with every task:

```python
lookup = sc.broadcast({"US": "United States", "IN": "India"})
named = rdd.map(lambda r: (lookup.value.get(r[0]), r[1]))
lookup.unpersist()   # free executor memory when done
```

**Accumulators** let tasks add to a value that only the driver reads, for example counting bad records. The subtle part: Spark guarantees each task's update is applied exactly once only for updates made inside **actions** (such as `foreach`). Updates made inside **transformations** may be applied again when a task is retried, a stage is recomputed, or the RDD is evaluated twice because it was not cached.

> **Pitfall:** A closure that references a large object, or `self` inside a class method, serializes that whole object into every task. If the object cannot be serialized (a database connection, the SparkContext), you get `Task not serializable` or a `PicklingError` in Python. Create such objects inside `mapPartitions`.

### Persistence and checkpointing

`cache()` is shorthand for `persist()` with the default storage level. Levels choose memory, disk or both, serialized or deserialized, and whether to replicate each partition twice. Caching keeps lineage: if a cached partition is lost, Spark recomputes it.

`checkpoint()` writes the RDD to a reliable directory (`sc.setCheckpointDir`) and forgets the lineage. `localCheckpoint()` writes to executor storage instead, which is faster but lost if the executor dies.

### When to use RDDs today

Almost never for new code. RDD functions are opaque to the Catalyst optimizer, operate on Java or Python objects instead of Spark's compact binary rows, and are not available under Spark Connect. Reasons that remain: very low-level control over partitioning, or working with data that has no tabular shape. Even then, DataFrames with `mapInPandas` or `applyInPandas` usually cover the need.

### Check yourself

::: check
?? What five properties define an RDD?
Partitions, a compute function per partition, dependencies on parent RDDs, an optional partitioner, and optional preferred locations.

?? How does Spark recover a lost partition, and when can this be slow?
It recomputes only the lost partitions by replaying the lineage from the nearest available data. It is slow when the lineage is long or includes expensive shuffles; checkpointing cuts it.

?? Why does a wide dependency create a new stage?
Each child partition needs data from many parent partitions, so all parent tasks must finish writing their shuffle output before any child task can read it.

?? Why is `reduceByKey` usually better than `groupByKey`?
It combines values on the map side before shuffling, so far less data crosses the network and no task has to hold every value of a hot key in memory.

?? Why can an accumulator count the same record twice?
Updates inside transformations are re-applied if the task is retried or the RDD is recomputed; only updates inside actions are guaranteed once per task.

?? What is the difference between `cache` and `checkpoint`?
Cache keeps data in memory or disk but keeps lineage for recovery; checkpoint writes to reliable storage and truncates the lineage.
:::

## RDD model

The essentials of this area, one topic at a time.

### Five properties: partitions, compute function, dependencies, partitioner, preferred locations

Every RDD knows its partitions, how to compute each one from its parents, which parents it depends on, an optional partitioner for key-value data, and preferred locations for data locality. These five properties are enough to recompute any lost partition.

### Lineage and recomputation of lost partitions

Lineage is the chain of transformations that produced an RDD. If a partition is lost, Spark recomputes just that partition from its parents instead of replicating data.

### Narrow vs wide dependencies, and why wide ones create stage boundaries

In a narrow dependency each child partition depends on a small, known set of parent partitions, so steps pipeline in one task. In a wide dependency each child needs data from all parents, which needs a shuffle and therefore a new stage.

### Transformations vs actions; lazy evaluation

Transformations return a new RDD and are lazy; actions return a value to the driver or write output and trigger execution.

### `map`, `flatMap`, `filter`, `mapPartitions`, `mapPartitionsWithIndex`

`map` is one-to-one, `flatMap` one-to-many, `filter` keeps matching elements. `mapPartitions` runs a function once per partition, which is how you amortize expensive setup such as opening a database connection.

### `reduceByKey` vs `groupByKey` vs `aggregateByKey` vs `combineByKey`

`groupByKey` ships every value across the network and can run out of memory on hot keys. `reduceByKey` combines values on the map side first, shuffling far less. `aggregateByKey` and `combineByKey` generalize this when the result type differs from the value type.

### `repartition`, `coalesce`, `partitionBy` with a `Partitioner`

`repartition(n)` does a full shuffle to n partitions. `coalesce(n)` merges partitions without a shuffle, only reducing the count. `partitionBy` places key-value pairs by a partitioner so later joins on the same key can avoid a shuffle.

### `zipWithIndex`, `sample`, `distinct`, `cartesian`

`zipWithIndex` assigns consecutive indexes (it runs an extra job to count partitions). `distinct` needs a shuffle. `cartesian` produces every pair and explodes in size.

### Pair RDD operations: `mapValues`, `sortByKey`, `join`, `cogroup`, `countByKey`, `foldByKey`

Operations on (key, value) RDDs. `mapValues` keeps the partitioner because keys do not change. `sortByKey` range-partitions and sorts. `cogroup` groups several RDDs by key and underlies joins. `countByKey` returns a map to the driver, so only use it with few keys.

## Shared variables

The essentials of this area, one topic at a time.

### Broadcast variables: how they are shipped (torrent broadcast), when to unpersist

A broadcast variable sends a read-only value to each executor once instead of with every task. Spark uses a BitTorrent-like protocol so executors fetch pieces from each other. Call `unpersist` or `destroy` when done to free memory.

### Accumulators: semantics, why updates in transformations can double count on retry

Accumulators let tasks add to a shared counter read on the driver. Spark guarantees each task's update is applied once only for updates inside actions; updates inside transformations can be applied again when a task or stage is retried or recomputed.

### Closures and what gets serialized to executors

Functions you pass to transformations are serialized with every variable they reference. Referencing a large object or `self` in a class can ship far more than intended.

### `Task not serializable` and how to fix it

Raised when a closure captures something that cannot be serialized, such as a database connection or SparkContext. Create the object inside `mapPartitions`, mark it transient (Scala), or pass only the plain values you need.

## Persistence

The essentials of this area, one topic at a time.

### `cache` vs `persist`; storage levels (MEMORY_ONLY, MEMORY_AND_DISK, _SER, DISK_ONLY, OFF_HEAP, replicated)

`cache()` is `persist()` with the default level. Levels choose memory, disk or both, serialized or not, and whether to keep two replicas. Serialized levels use less memory but cost CPU to read.

### `checkpoint` vs `localCheckpoint` and truncating long lineage

`checkpoint` writes data to reliable storage (HDFS or S3) and cuts the lineage, so failures do not trigger long recomputation. `localCheckpoint` writes to executor storage, which is faster but lost with the executor.

### When caching hurts (memory pressure, eviction, one-time use)

Caching something used once wastes memory and time. Large caches evict each other and squeeze execution memory, causing spills.

### When to drop down to RDDs today, and why you usually should not

RDDs bypass Catalyst and Tungsten, so they are slower and harder to optimize. Use them only for low-level control such as custom partitioning; Spark Connect does not support RDDs at all.
