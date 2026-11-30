This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What is in this library

::: plain
Five long-form resources cover Spark internals far beyond the official docs. They differ a lot in depth, age and accuracy, so this page tells you what each one is good for, what to read first, and which details are out of date. Every topic in this guide also links to the matching chapter or page in its "Read more" box, so you can go from a lesson straight to the deeper reading.
:::

| Resource | Depth | Current to | Best use |
|---|---|---|---|
| **The Internals of Spark** (Jacek Laskowski): Core, SQL, Structured Streaming, PySpark, Spark Connect, Delta Lake, Kafka | class by class, very deep | Core and SQL: Spark 4.2; Streaming: 4.2 preview; Connect: 4.1; PySpark: 3.5; Kafka: 3.6 | the reference when you need exact behavior |
| **SparkInternals** (JerryLead, GitHub) | one job end to end, with excellent diagrams | Spark 1.0.2 (2014) | the mental model for RDD dependencies, stages, shuffle and broadcast |
| **Spark Internals: Learning Through Stories** (Vinod KC) | 62 readable story-style articles | modern (AQE, RocksDB state, Unity Catalog) | a second pass on each topic after this guide |
| **Spark internals deep dive** (DataVidhya DE system design course) | short summary | 2026 (Kafka and Airflow pages public; other deep dives premium) | interview framing and senior vs staff expectations |
| **Spark Succinctly**, ch. 4 (Syncfusion) | introductory | 2015, before Spark 2 | a first look at RDDs and pair operations, if you are new to them |

### A reading order that works

1. **Read this guide's lesson first.** It gives you the current behavior and the interview angle.
2. **Read the matching Vinod KC story.** Same topic from a different angle; a second explanation is what makes concepts stick.
3. **For RDDs, stages, shuffle and broadcast, read JerryLead chapters 2 to 4 and 7.** Its diagrams of how `cogroup`, `join`, `distinct`, `sortByKey` and `coalesce` move data are still the clearest available. Keep the "what changed" table below open while you read.
4. **Look things up in the Japila books** when an interviewer, or your own curiosity, asks "how exactly?": which writer, which rule, which threshold.
5. **Confirm defaults in the Spark source or docs.** Every book drifts; the code does not.

Use DataVidhya's page the week before an interview, to rehearse the senior-versus-staff framing. Read Spark Succinctly only if RDD basics are new to you, and skip its Java listings.

### Map from this guide to the deep reading

| Guide section | Read next |
|---|---|
| Spark architecture | JerryLead ch. 1 and 5; Vinod KC "The driver, the executors and how a job runs" |
| RDDs, lineage and core abstractions | JerryLead ch. 2; Japila Core: RDD, Dependency; Spark Succinctly ch. 4 |
| Execution model and scheduling | JerryLead ch. 3; Vinod KC "From one action to many tasks", "Locality and delay scheduling", "Scheduling pools"; Japila Core: DAGScheduler, TaskSetManager |
| Shuffle internals | JerryLead ch. 4; Vinod KC "The journey of a shuffle record", "Taming the shuffle"; Japila Core: SortShuffleManager, ExternalSorter, ShuffleBlockFetcherIterator |
| Memory management | Vinod KC "The two lives of Spark's memory"; Japila Core: UnifiedMemoryManager, TaskMemoryManager |
| Partitioning, caching and checkpointing | JerryLead ch. 6; Vinod KC "Cache wisely", "Partitions"; Japila Core: RDD checkpointing |
| Broadcast and accumulators | JerryLead ch. 7; Vinod KC "Shared state in a distributed job"; Japila Core: TorrentBroadcast, Accumulators |
| Catalyst, Spark SQL engine internals | Vinod KC analyzer, optimizer, physical planning, statistics, expressions, encoders, subqueries, window functions, EXPLAIN; Japila SQL: QueryExecution, Analyzer, SparkPlanner, EnsureRequirements |
| AQE, joins, skew | Vinod KC "AQE", "How Spark chooses a join", "The data skew story"; DataVidhya deep dive |
| Tungsten, GC, OOM | Vinod KC "Tungsten", "Garbage collection", "OOM field guide" |
| Structured Streaming | Vinod KC micro-batch engine, watermarks, exactly-once, RocksDB, Kafka source; Japila Structured Streaming book |
| Data system design | DataVidhya leveled expectations and common mistakes |

### What changed since the older books

JerryLead (Spark 1.0.2) and Spark Succinctly (2015) explain designs that are still worth knowing, because interviewers ask *why* Spark works the way it does. But several details they describe no longer exist:

| In the older material | In Spark today |
|---|---|
| Hash-based shuffle, one file per map task per reducer; `spark.shuffle.consolidateFiles` | Sort-based shuffle (default since 1.2) with one data and one index file per map task; hash shuffle removed in 2.0 |
| `HttpBroadcast` served from the driver | `TorrentBroadcast` only (default since 1.1; HttpBroadcast removed in 2.0) |
| Akka actors and `spark.akka.frameSize` | Netty-based `RpcEnv` (default since 1.6; Akka removed in 2.0); `spark.rpc.message.maxSize` |
| `CacheManager` reads and stores cached partitions | `BlockManager.getOrElseUpdate` (since 2.0) |
| Static memory split: `spark.storage.memoryFraction`, `spark.shuffle.memoryFraction` | `UnifiedMemoryManager` (since 1.6) with `spark.memory.fraction`; the legacy static mode was removed in 3.0 |
| "Pair RDDs cannot spill to disk" (Spark Succinctly) | Wrong even then: aggregations have spilled since Spark 0.9 via ExternalAppendOnlyMap |
| `SparkContext` as the entry point, RDDs as the main API | `SparkSession` (2.0), DataFrames and Spark SQL; Spark Connect clients have no RDD API at all |
| `spark.yarn.executor.memoryOverhead` | `spark.executor.memoryOverhead` (2.3) |
| Python 2 examples | Python 3 only (Python 2 support removed in 3.1) |
| "Broadcasting an RDD just recomputes it on each executor" | `sc.broadcast(rdd)` is rejected; collect first, or use a broadcast join |

> **Tip:** When an interviewer asks "why does Spark use sort-based shuffle?", the old material gives you the answer: hash shuffle created M × R files, which overwhelmed file systems and memory buffers at scale. Knowing the history is a strength, as long as you also know what replaced it.

### Reading critically

All of these resources are useful, and none is perfect. Points worth double-checking that came up while reviewing them:

- **Vinod KC** (all 62 stories read). These statements disagree with the Spark source or docs:
  - *Config precedence:* values set in code beat `spark-submit` flags, which beat `spark-defaults.conf`; two stories put command-line flags on top.
  - *Arrow:* `spark.sql.execution.arrow.pyspark.enabled` is on by default only since 4.2 (off through 4.1). The pandas UDF batch size is 10,000 rows (`maxRecordsPerBatch`), not 4,096.
  - *UDFs:* Python UDFs are deterministic by default and `asNondeterministic()` opts out (one story says the reverse). Python UDTFs arrived in 3.5, not 3.3, and are registered with `spark.udtf.register`; `analyze` is a static method added in 4.0.
  - *Streaming:* the Kafka sink is at-least-once; the file sink's exactly-once comes from its `_spark_metadata` log, not from deterministic file names; Complete output mode does work with windowed aggregations (it just never drops state).
  - *Joins and plans:* dynamic partition pruning is an optimizer rule that works without AQE; AQE is on by default from 3.2, not all of 3.x; `explain("formatted")` does not show the UI's "rows output" metrics; an ordered window's default frame is RANGE, so tied rows are peers.
  - *Data sources:* built-in file sources (Parquet, ORC, CSV, JSON) still use the V1 path by default; `pushFilters` returns the filters the source cannot handle.
  - *Kubernetes:* `spark.kubernetes.executor.request.cores` is the pod CPU request, not a divisor, and there is no built-in external shuffle service on Kubernetes (use shuffle tracking or decommissioning).
  - *Smaller slips:* the default `spark.io.compression.codec` is lz4, not snappy; the "hash shuffle" heading in the shuffle-tuning story describes the bypass and serialized writers; the planner uses the first physical plan; the analyzer's final check is `CheckAnalysis`; JDK 9+ replaced `-XX:+PrintGCDetails` with `-Xlog:gc*`; Unity Catalog also has an open-source server.
- **DataVidhya.** Only the Spark, Kafka and Airflow deep dives are public; the Flink, Delta Lake, Iceberg, Debezium, dbt, Snowflake and orchestrator pages are premium. The Kafka page never mentions KRaft and presents replication factor 3 and `min.insync.replicas=2` as settings to use, not defaults; the Airflow page describes Airflow 2. Speed-ups like "10 to 100 times" are rough illustrations. Raising `autoBroadcastJoinThreshold` to hundreds of MB works only if the driver and executors have memory for it, and Spark refuses to broadcast more than 8 GB.
- **Spark Succinctly.** Besides the spill claim, its Java listings save several results through the wrong variables, and `OFF_HEAP` is described as experimental.
- **JerryLead** (all seven chapters read). Correct for 1.0.2; use the table above for everything that changed. Its claim that broadcasting an RDD works is no longer true.
- **Japila books.** Accurate but pinned to versions: the PySpark book is at 3.5 and the Kafka book at 3.6, so check newer behavior (Arrow defaults, KRaft-only Kafka 4.0) elsewhere.

### Reading the Spark source yourself

The fastest way to settle a disagreement between sources:

- **Configuration defaults:** `core/src/main/scala/org/apache/spark/internal/config/package.scala` (core) and `sql/catalyst/src/main/scala/org/apache/spark/sql/internal/SQLConf.scala` (SQL). Each entry has its doc string, default and the version that introduced it.
- **Entry points:** `DAGScheduler.handleJobSubmitted` (scheduling), `SortShuffleManager.registerShuffle` (shuffle writers), `TorrentBroadcast` (broadcast), `QueryExecution` (SQL phases), `SparkPlanner.strategies` (physical planning), `AdaptiveSparkPlanExec` (AQE rules).
- **Test suites** next to each class are executable documentation of edge cases.
- **JIRA ids** (SPARK-12345) in commit messages explain why a behavior changed; the Release history part of this guide cites the important ones.

> **Interview:** "How do you keep up with Spark internals?" A credible answer: the release notes for each version, Jacek Laskowski's internals books for depth, and the source code when two sources disagree, plus one concrete example of a default you verified that way.

### Check yourself

::: check
?? Which resource documents current Spark (4.x) class by class?
Jacek Laskowski's "The Internals of Spark" books (Core, SQL, Structured Streaming and others); the Core book documents Spark 4.2.

?? JerryLead's shuffle chapter describes hash shuffle with file consolidation. What replaced it, and when?
Sort-based shuffle became the default in 1.2 (one data file and one index file per map task), and hash shuffle was removed in 2.0.

?? Is it true that pair RDDs cannot spill to disk?
No. Aggregations spill through ExternalAppendOnlyMap, and have since Spark 0.9.

?? What replaced HttpBroadcast and Akka in Spark 2.0?
TorrentBroadcast (default since 1.1) for broadcasts and the Netty-based RpcEnv (default since 1.6) for RPC.

?? What is the default `spark.io.compression.codec`?
lz4.

?? Since which Spark version is Arrow used by default for `toPandas()`?
Spark 4.2. Through 4.1, `spark.sql.execution.arrow.pyspark.enabled` defaulted to false.

?? Which comes first when the same setting is given in code, as a `spark-submit` flag and in `spark-defaults.conf`?
The value set in code, then the spark-submit flag, then spark-defaults.conf.

?? Where do you look to settle a disagreement about a configuration default?
In the Spark source: the core config package or SQLConf, which list each setting's default and the version that introduced it, or the configuration page of the docs for the release you run.

?? What does DataVidhya say separates a staff-level Spark answer from a senior one?
Senior: explain the execution model, Catalyst, shuffle cost and at least one skew fix with UI evidence. Staff: also size clusters per workload, compare Spark with alternatives such as Flink, DuckDB or a warehouse, and reason about speculation, object-store commit protocols and cost.
:::

## The Internals of Spark (Jacek Laskowski's online books)

The essentials of this area, one topic at a time.

### Why it is the top pick

Kept current with Spark releases (the Spark Core book documents 4.2 as of its October 2026 update) and organized class by class, so it is the closest thing to reading the source with a guide. Use it as a reference to look things up, not to read cover to cover.

### Spark Core: scheduler pages

DAGScheduler, TaskSchedulerImpl, TaskSetManager, CoarseGrainedSchedulerBackend, MapOutputTracker. Pairs with the Execution model and Spark Core engine sections.

### Spark Core: shuffle and storage pages

SortShuffleManager and its three writers, ExternalSorter, ShuffleBlockFetcherIterator, BlockManager, DiskBlockManager. Pairs with Shuffle internals.

### Spark Core: memory pages

UnifiedMemoryManager, TaskMemoryManager, MemoryConsumer, UnsafeExternalSorter. Pairs with Memory management.

### Spark Core: feature pages

Barrier execution, dynamic allocation, external shuffle service, push-based shuffle, speculative execution, stage-level scheduling and plugins.

### The Internals of Spark SQL

QueryExecution, Analyzer, SparkOptimizer, SparkPlanner strategies, physical optimizations, AQE, whole-stage codegen and connectors. Pairs with the Catalyst and Spark SQL engine sections.

### The Internals of Spark Structured Streaming

Micro-batch execution, offset and commit logs, state stores, watermarks and the Kafka source. Pairs with the Structured Streaming part.

### Same series: PySpark, Spark Connect, Delta Lake, Unity Catalog, Kafka

Smaller books in the same style. Check each book's version before trusting a detail: as of November 2026 the SQL book documents Spark 4.2, Structured Streaming 4.2 (preview), Spark Connect 4.1, PySpark 3.5 (so it predates Arrow-by-default and newer UDF types) and Kafka 3.6 (the ZooKeeper era, before KRaft-only Kafka 4.0).

## Spark Internals by JerryLead (GitHub, Spark 1.0.2)

The essentials of this area, one topic at a time.

### What it is

A problem-driven walk through one job from creation to completion, with some of the clearest diagrams ever drawn of RDD dependencies, stage splitting and shuffle. Written in 2014 for Spark 1.0.2: the design ideas still hold; many implementation details have changed.

### Ch. 1 Overview and ch. 2 Job logical plan

The deployment diagram, how transformations create RDDs, and the dependency type behind union, groupByKey, reduceByKey, distinct, cogroup, intersection, join, sortByKey, cartesian and coalesce. Still accurate; pairs with RDDs and Spark Core engine internals.

### Ch. 3 Job physical plan

Why stages are cut at shuffle dependencies, pipelining within a stage and how tasks are generated. Still accurate.

### Ch. 4 Shuffle details

Hadoop versus Spark shuffle, hash shuffle with consolidation, AppendOnlyMap and ExternalAppendOnlyMap, and the shuffle read of each common operation. Read it for the data structures; the write path is historical, because sort-based shuffle replaced hash shuffle.

### Ch. 5 Architecture

Job submission, task distribution, task execution and result handling across the driver and executors. Class names have moved on (Akka is gone, CacheManager merged into BlockManager), but the flow is the same.

### Ch. 6 Cache and checkpoint

How cached partitions are read, why checkpoint launches a second job and why you cache before checkpointing. Still correct.

### Ch. 7 Broadcast

Why broadcast data is read-only and sent to executors rather than tasks; HttpBroadcast versus TorrentBroadcast. HttpBroadcast was removed in Spark 2.0.

### Details that changed after 1.x

Hash shuffle and `spark.shuffle.consolidateFiles`, Akka frame-size limits, CacheManager, the static memory manager (`spark.storage.memoryFraction`) and HttpBroadcast. The library lesson maps each one to its replacement.

## Spark Internals: Learning Through Stories (Vinod KC)

The essentials of this area, one topic at a time.

### What it is

62 short, story-style articles, from the driver and scheduler through Catalyst rules, AQE, Parquet and Delta Lake to Structured Streaming and Kafka. Modern (covers AQE, RocksDB state and Unity Catalog) and easy to read, which makes it a good second pass after this guide's lessons.

### Best for scheduling and execution

From one action to many tasks, locality and delay scheduling, scheduling pools and fair sharing, dynamic allocation, and the journey of a shuffle record.

### Best for the SQL engine

Analyzer rules, the optimizer rulebook, physical planning, statistics and CBO, expressions, encoders, subqueries, window functions and reading EXPLAIN output.

### Best for data and streaming

Parquet read and write paths, the Delta transaction log and MERGE, the micro-batch engine, watermarks, exactly-once delivery, RocksDB state and the Kafka source.

### Points to double-check while reading

After reading all 62 stories, these statements disagree with the Spark source or docs. Config precedence: code beats spark-submit flags, which beat spark-defaults.conf (two stories invert it). Arrow for `toPandas` is on by default only since 4.2. The Kafka sink is at-least-once, not exactly-once. Built-in file sources still run on the V1 path. Python UDFs are deterministic by default (`asNondeterministic()` opts out). Python UDTFs arrived in 3.5 and are registered with `spark.udtf.register`. Dynamic partition pruning does not need AQE, and AQE is on by default only from 3.2. An ordered window's default frame is RANGE, so ties are peers. Complete output mode works with windowed aggregations. The file sink's exactly-once comes from the `_spark_metadata` log. Kubernetes has no built-in external shuffle service (use shuffle tracking or decommissioning). The default `spark.io.compression.codec` is lz4, and the planner uses the first physical plan.

## Spark internals deep dive (DataVidhya DE system design course)

The essentials of this area, one topic at a time.

### What it is

A short (about 7 minutes), interview-oriented summary of the execution model, Catalyst, Tungsten, shuffle, skew and AQE, from a data engineering system design course with sibling deep dives on Kafka, Flink, Delta Lake, Iceberg and Airflow.

### Most useful part: leveled expectations

What a senior answer covers (execution model, Catalyst, shuffle cost, one skew fix backed by UI evidence) versus a staff answer (cluster sizing per workload, Spark versus Flink, DuckDB or a warehouse, speculation, object-store commit protocols, cost trade-offs).

### System design mistakes it warns about

Saying "use Spark" without choosing batch or streaming, ignoring shuffle cost in large-to-large joins, Python UDFs everywhere, no write partitioning strategy, and leaving shuffle partitions at 200.

### Caveats

Figures like "10 to 100 times faster" are rough. The broadcast threshold default is 10 MB; how high you can raise it depends on driver and executor memory, and Spark refuses to broadcast more than 8 GB. Use this guide's Physical join strategies and Data skew sections for depth.

### Sibling deep dives: only Kafka and Airflow are public

The Kafka page (partitioning, consumer groups, offsets, exactly-once, leveled expectations) and the Airflow page (components, executors, TaskFlow) are free to read; both are linked from the matching topics here. Read the Kafka page knowing it never mentions KRaft and shows replication factor 3 and `min.insync.replicas=2` as recommended settings, not defaults; the Airflow page describes Airflow 2 (assets, DAG versioning and the API server arrived in Airflow 3). The Flink, Delta Lake, Iceberg, Debezium, dbt, Snowflake and orchestrator pages are premium, so only their titles are public.

## Spark Succinctly, chapter 4: Spark internals (Syncfusion, 2015)

The essentials of this area, one topic at a time.

### What it is

A free short ebook by Marko Švaljek. Chapter 4 introduces RDDs, lazy evaluation, lineage, caching and storage levels, and pair RDD operations, with Scala, Python and Java examples.

### Good for

A gentle first pass on transformations versus actions, `combineByKey` for per-key averages, `groupByKey` versus `reduceByKey`, and pair RDD joins, `union` and `subtractByKey`.

### Outdated or wrong for modern Spark

It predates Spark 2 (Python 2 print statements, Java 7). Its claim that pair RDDs cannot spill to disk is wrong: aggregations have spilled since Spark 0.9 through ExternalAppendOnlyMap. RDD `cache()` defaults to MEMORY_ONLY, but DataFrame `cache()` defaults to MEMORY_AND_DISK, and OFF_HEAP is no longer experimental.
