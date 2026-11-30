This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How conceptual questions are graded

::: plain
Interviewers grade Spark concept questions on four things, roughly in this order:
:::

1. **Correct mechanism**: you explain *how* it works, not just what it is called.
2. **Precision**: defaults, names and limits are right (200 shuffle partitions, 10 MB broadcast threshold, 128 MB file splits).
3. **Trade-offs**: when the thing helps and when it hurts.
4. **Experience**: a real example of seeing it in the UI or fixing it.

A strong answer is short and structured: one sentence of definition, a few sentences of mechanism, one trade-off, one example. Aim for about 60-90 seconds, then stop and let the interviewer dig.

### A worked answer: "What happens when you run `df.groupBy('k').count().write.parquet(p)`?"

> **Interview:** "The write is an action, so Spark runs a job. Catalyst first turns the logical plan into a physical plan: a file scan with column pruning, a partial HashAggregate in each scan task, an Exchange hash-partitioned on `k`, and a final HashAggregate. The DAGScheduler cuts the job into two stages at that Exchange. Stage 1 has one task per input split (about 128 MB each); each task scans, counts per key locally and writes shuffle files. Stage 2 has `spark.sql.shuffle.partitions` tasks (200 by default, coalesced by AQE); each fetches its key range from every map output, merges the partial counts and writes Parquet files. The map-side partial aggregation means only one row per key per input task crosses the network. If one key dominated, stage 2 would have a skewed task, and since this is an aggregation, AQE would not split it; I'd use two-phase aggregation."

Notice the structure: action → plan → stages → tasks per stage → what moves over the network → a failure mode and its fix.

### A worked answer: "How do you handle data skew?"

> **Interview:** "First I confirm it: in the stage page the max task duration and shuffle read are far above the 75th percentile, and a `groupBy(key).count()` shows the hot keys, often nulls or placeholders. Then I pick the cheapest fix that applies. Null or junk keys: filter or route them separately. Joins against a small table: broadcast it. Joins in general: AQE skew join splits partitions above 5× the median and 256 MB, and I can lower those thresholds. If that's not enough: salt the hot keys and replicate the other side for those keys only. For aggregations AQE doesn't help, so I use two-phase aggregation with a salt." Then close with your own real example and its numbers, for instance: "routing placeholder `-1` keys around a join took a job from 3 hours to 40 minutes."

### A worked answer: "Size the executors for this cluster"

Show the arithmetic aloud: reserve resources for the OS, choose cores per executor with a reason, divide memory, subtract overhead, count executors, then say how you would adjust from evidence (GC, spill, Python memory). The answer is less important than a clear, justified method.

### Questions to rehearse

The topic checklist below lists the core question bank with short model answers. Rehearse them in groups:

- **Execution model**: action to tasks; narrow vs wide; stages; lineage and recovery; deploy modes.
- **Optimizer**: Catalyst phases, codegen, AQE features and limits, join strategies and selection, DPP and bloom filters.
- **Memory and shuffle**: executor memory layout, spill, OOM types, shuffle files and fetch failures.
- **Performance**: skew, partition sizing, small files, caching decisions, reading plans.
- **Spark 4**: ANSI default, VARIANT, Spark Connect, Real-Time Mode, Declarative Pipelines.
- **Senior and staff**: multi-tenant platforms, upgrade programs, restartability, correctness under retries, choosing engines.

### Common ways candidates lose points

- Saying the cluster manager schedules tasks (the driver does).
- Saying "Spark processes data in memory" without mentioning shuffle files on disk.
- Claiming AQE fixes all skew (it splits skewed joins, not aggregations).
- Treating `coalesce` and `repartition` as interchangeable.
- Not knowing defaults (200 partitions, 10 MB broadcast, 128 MB splits, 0.6 memory fraction).
- Describing a fix without how they confirmed the problem.

### Check yourself

::: check
?? What four things are conceptual answers graded on?
Correct mechanism, precision of details and defaults, trade-offs, and real experience.

?? In the groupBy-count-write example, how many stages and why?
Two: one before and one after the Exchange created by the aggregation's shuffle.

?? What is the ideal length and structure of a first answer?
About 60-90 seconds: a one-sentence definition, the mechanism, a trade-off, and an example; then let the interviewer probe.

?? Name two common mistakes that cost points.
Claiming the cluster manager schedules tasks; claiming AQE fixes skew in aggregations (also confusing coalesce and repartition, or not knowing defaults).
:::

## Fundamentals

The essentials of this area, one topic at a time.

### What happens end to end when you call an action?

The driver turns the logical plan into an optimized physical plan, the DAGScheduler splits it into stages at shuffles, the TaskScheduler sends one task per partition to executors, and results or files are produced while metrics flow back.

### RDD vs DataFrame vs Dataset

RDDs are opaque objects with no optimizer; DataFrames have a schema and go through Catalyst and Tungsten; Datasets add compile-time types in Scala and Java. Use DataFrames unless you need low-level control.

### SparkSession vs SparkContext

SparkSession is the unified entry point for SQL and DataFrames (2.0+) and wraps SparkContext, the core connection used for RDDs. Spark Connect exposes only SparkSession.

### Lineage vs DAG: what is the difference?

Lineage is the chain of parent dependencies of an RDD, used to recompute lost data. The DAG is the execution graph of stages and tasks the scheduler builds for a job from that lineage.

### Narrow vs wide transformations, with examples

Narrow: map, filter, union, each output partition from one input partition, no shuffle. Wide: groupBy, join, distinct, repartition, which need a shuffle and start a new stage.

### How does Spark recover a lost partition?

It recomputes it from lineage, re-running only the needed tasks; lost shuffle output triggers re-running the corresponding map tasks.

### `repartition` vs `coalesce`; when does `coalesce` hurt?

repartition shuffles to any number; coalesce merges without a shuffle and only reduces. coalesce(1) collapses the upstream stage into one task, killing parallelism.

### `cache` vs `persist` vs `checkpoint`

cache is persist with the default level and keeps lineage; checkpoint writes to reliable storage and truncates lineage.

### Why are DataFrames faster than RDDs? Why are Python UDFs slow?

DataFrames get Catalyst optimization, binary rows and code generation. Python UDFs move rows between JVM and Python and are opaque to the optimizer.

### Client vs cluster deploy mode

The driver runs on the submitting machine in client mode and inside the cluster in cluster mode, which production uses.

### How many tasks run in a stage and what decides it?

One per partition: file splits for scans, `spark.sql.shuffle.partitions` (adjusted by AQE) after shuffles. Concurrency is limited by executors × cores.

## Internals

The essentials of this area, one topic at a time.

### Walk through Catalyst's phases with an example query

Parse to an unresolved plan, analyze against the catalog, apply rule-based optimizations such as predicate pushdown and column pruning, generate physical plans, choose join strategies, then code-generate.

### What is whole-stage code generation?

Fusing a pipeline of operators into one generated function per stage so rows stay in CPU registers instead of passing through iterator calls.

### Explain each AQE feature and when it triggers

After a shuffle stage: coalesce small partitions, split skewed join partitions, switch sort-merge to broadcast when a side is small, use local shuffle reads, and drop empty relations.

### Broadcast hash vs shuffle hash vs sort-merge join: how and when

Broadcast when one side is small; shuffle hash when partitions of one side fit in memory and sorting is costly; sort-merge for large tables, since it can spill.

### What happens in a shuffle, on disk, step by step?

Map tasks sort records by target partition and write a data and index file; reducers fetch their segment from every map output, merge and process it.

### Executor memory layout: heap, overhead, unified memory

Container equals heap plus overhead plus PySpark memory plus off-heap. Heap minus 300 MB reserved: 60% unified execution and storage memory, 40% user memory.

### What is dynamic partition pruning?

Using filter results from a small joined table at runtime to skip partitions of a large partitioned table.

### How does Spark Connect differ from classic PySpark?

Connect sends unresolved plans over gRPC to a remote server, has no local JVM or RDD API, and resolves schemas lazily on the server.

## Optimization

The essentials of this area, one topic at a time.

### How do you find and fix data skew? Give four techniques

Find it via stage task quantiles and key counts. Fix with AQE skew join, broadcasting the small side, salting, two-phase aggregation, or isolating hot keys.

### How do you choose `spark.sql.shuffle.partitions`?

Divide the largest shuffle stage's data by a target of 100 to 200 MB per partition, or set it high and let AQE coalesce.

### Size executors for a 10-node cluster with 16 cores and 64 GB each

Reserve 1 core and about 8 GB per node; 5 cores per executor gives 3 per node with about 18 GB each, so roughly 16 GB heap plus overhead; about 29 executors after leaving room for the driver.

### How do you fix the small files problem?

Repartition by the partition column before writing, target large files with AQE or REBALANCE, and run compaction in the table format.

### A join between a 2 TB and a 50 GB table is slow. What do you do?

Check the plan and skew; filter and project both sides first; pre-aggregate if possible; consider bucketing or storage-partitioned joins; make sure AQE skew handling applies; tune shuffle partitions for 2 TB.

### Describe an optimization you made, with numbers

Use STAR: the symptom, the evidence from the UI, the change, and the before and after runtime and cost.

### When would you not cache?

When data is used once, does not fit in memory, or is cheap to recompute.

### How do you read an explain plan to verify pushdown?

Look at the FileScan node for PushedFilters, PartitionFilters and ReadSchema.

## Version awareness

The essentials of this area, one topic at a time.

### What changed in Spark 4.0 and why ANSI mode matters for migrations

ANSI by default, VARIANT, collations, SQL scripting, Python data sources, transformWithState, JDK 17 and Scala 2.13. ANSI turns silent nulls into errors, so dirty-data jobs can fail after upgrading.

### What is Real-Time Mode and how is it different from micro-batch?

Long-running batches whose tasks process records continuously, cutting latency to milliseconds (stateless) or about 100 ms (stateful in 4.3), versus per-batch planning and commit overhead in micro-batch.

### What are Spark Declarative Pipelines?

A framework where you declare streaming tables and materialized views and Spark manages the dependency graph, checkpoints and retries.

### What is the VARIANT type for?

Storing semi-structured JSON-like data in a binary format that queries much faster than parsing JSON strings.

## Senior and staff level

The essentials of this area, one topic at a time.

### Design a multi-tenant Spark platform: isolation, quotas, cost attribution

Separate clusters or queues per tenant, quotas and autoscaling limits, catalog-based access control, tagging for cost, and shared standards for logging and lineage.

### How would you make a 10 TB daily job restartable from the middle?

Split it into stages that write intermediate tables, track completion per partition, and make every write idempotent so failed parts can be rerun alone.

### Compare Spark's fault tolerance with MapReduce and with Flink

MapReduce persisted every step to HDFS. Spark recomputes from lineage and shuffle files. Flink takes periodic consistent snapshots of operator state and replays the source from the snapshot.

### When would you choose Spark over Trino, Flink or a cloud warehouse?

Spark for large ETL, complex transformations, ML and unified batch and streaming; Trino or a warehouse for interactive SQL; Flink for low-latency stateful event processing.

### How do you roll out a Spark major-version upgrade across hundreds of jobs?

Inventory and test jobs on the new version with production-like data, compare outputs, fix ANSI and API breaks, migrate in waves with rollback, and monitor runtime and cost.

### How do you guarantee correctness when a job is retried after a partial write?

Use atomic commits (table formats) or overwrite the exact partitions produced, and never append blindly.
