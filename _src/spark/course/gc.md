This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why GC shows up in Spark

::: plain
Executors are JVMs, and the JVM reclaims memory with a **garbage collector**. When the heap is nearly full of live objects, the collector runs constantly and frees little; tasks spend their time paused instead of computing, heartbeats are delayed, and eventually you get `OutOfMemoryError` or `GC overhead limit exceeded`. Long pauses can also make the driver think an executor died (heartbeat timeouts) or cause shuffle fetch timeouts.
:::



### Diagnosing it

- **Executors tab**: the "GC Time" column, highlighted when it is a large share of task time. As a rule of thumb, sustained GC above about 10% of task time is worth fixing.
- **Stage page**: the GC Time quantiles across tasks. GC high on all tasks means memory pressure everywhere; high on a few tasks usually means skew.
- **GC logs**: add JVM flags to executors and read pause times and heap occupancy.

```text
--conf "spark.executor.extraJavaOptions=-Xlog:gc*:file=/tmp/gc-%p.log:time,uptime -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/tmp"
```

A heap dump taken at an OutOfMemoryError, opened in a tool such as Eclipse MAT, shows which objects filled the heap: often a huge hash map from a join or aggregation, a giant row, or user objects inside a UDF.

### Reducing the pressure

GC work is proportional to the number of live objects and how fast they are created. The most effective fixes reduce both:

1. **Smaller tasks.** More partitions mean less data per task in memory at once. This fixes most GC problems.
2. **Fix skew.** One giant partition creates huge per-task hash tables.
3. **Fewer concurrent tasks per executor.** Lowering `spark.executor.cores` (or raising memory) gives each task a bigger share of the heap.
4. **Prefer DataFrames to RDDs.** DataFrames keep data as compact binary rows (and can use off-heap memory) rather than millions of Java or Python objects.
5. **Use Kryo for RDD code** (`spark.serializer=org.apache.spark.serializer.KryoSerializer`), which produces smaller serialized data than Java serialization.
6. **Avoid building large collections in UDFs** or `collect_list` over hot keys.
7. **Move execution memory off-heap** (`spark.memory.offHeap.enabled` with a size) so the collector does not scan it.

### Choosing and tuning the collector

Modern JVMs (Java 17 and 21, which Spark 4 runs on) use **G1** by default. G1 splits the heap into regions and collects the ones with the most garbage first, aiming for a pause-time target. Two settings sometimes help Spark:

- `-XX:InitiatingHeapOccupancyPercent` (lower, for example 35) starts concurrent marking earlier, so the heap does not fill before collection catches up.
- `-XX:G1HeapRegionSize` (larger, for example 16m or 32m) helps when large arrays ("humongous objects") are common.

**ZGC** and **Shenandoah** are low-pause collectors that keep pauses in the low milliseconds even on large heaps, at the cost of some throughput and extra memory. They are worth testing for executors with very large heaps or latency-sensitive streaming jobs.

> **Pitfall:** Tuning GC flags first is usually the wrong order. Most GC trouble disappears when tasks are smaller and skew is fixed; collector tuning is the last few percent.

### Executor size and GC

Very large heaps (for example 64 GB+) can mean long pauses and long full collections. Several medium executors (about 16 to 32 GB each) generally behave better than one huge executor per node, and failures cost less.

### Check yourself

::: check
?? What symptoms suggest GC problems in a Spark job?
High GC time in the Executors and stage pages, slow tasks, heartbeat or fetch timeouts, and eventually OutOfMemoryError or GC overhead limit exceeded.

?? GC time is high on only a few tasks. What does that suggest?
Skew: those tasks hold much more data than others.

?? What is the first fix to try for high GC across all tasks?
Increase the number of partitions (or reduce cores per executor) so each task holds less data in memory.

?? When would you consider ZGC instead of G1?
For executors with very large heaps or latency-sensitive workloads where long pauses hurt, accepting some throughput cost.

?? Why do DataFrames cause less GC than RDDs of objects?
They store rows as compact binary data (UnsafeRow) in managed pages, often off-heap, instead of creating millions of JVM objects.
:::

## Diagnosing

The essentials of this area, one topic at a time.

### GC time column in the Executors and stage pages; above about 10% of task time is a problem

High GC means the heap is under pressure from too much data per task or too many live objects.

### GC logs via `spark.executor.extraJavaOptions`

Add JVM unified logging flags (for example `-Xlog:gc*`) to see pause times and heap behaviour.

### Heap dumps on OOM: `-XX:+HeapDumpOnOutOfMemoryError`

Capture the heap at failure and analyze which objects dominate.

## Tuning

The essentials of this area, one topic at a time.

### G1GC as default; region size and `InitiatingHeapOccupancyPercent`

G1 is the default collector on modern JVMs. Starting concurrent marking earlier or using larger regions can help with large heaps and big objects.

### ZGC and Shenandoah on Java 17/21 for large heaps

Low-pause collectors keep pauses short even on very large heaps, at some throughput cost.

### Reducing object churn: DataFrames over RDDs, Kryo, avoid huge collections in UDFs

Fewer objects means less GC; Tungsten's binary rows avoid most per-row objects.

### Smaller executors to reduce heap size

Several medium executors often GC better than one huge one.

### Off-heap memory to move data out of the GC'd heap

Off-heap execution memory is invisible to the garbage collector.
