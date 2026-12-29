This section is for engineers who finish a lesson in this course and want to read further: the long-form internals material that sits between the official documentation and the source code. It assumes you have met the main ideas already, mainly [Spark architecture and application lifecycle](#arch), [Execution model and scheduling](#sched), [Shuffle internals](#shuffle) and [Catalyst optimizer and query planning](#catalyst), and it follows [Spark Core engine internals: class by class](#core) and [Spark SQL engine internals: rules, strategies and expressions](#sqlengine), which are the course's own class-level tours. Senior interviews reward people who can say where a behavior comes from and how they know it, and this section is about building that habit with the right reading.

**What you will be able to do afterwards**

- Name the five long-form internals resources people actually use, say who wrote each one, which Spark version it describes and what it is still good for.
- Pick the right source for a question ("how does the scheduler pick a task?", "how does a streaming micro-batch commit?", "what should a staff answer cover?") instead of searching blindly.
- Spot the details in old material that no longer exist in Spark 4.x (hash shuffle, the static memory manager, Akka, HttpBroadcast, the RDD-first API) and name what replaced each.
- Settle a disagreement between two sources by reading the configuration definition, the class or the test in the Spark source, and by following a JIRA id.
- Follow a reading path that pairs each lesson of this course with exactly one deeper read.

**The mental model.** Every written source is a snapshot: the author understood one version of Spark, in one style, at one depth. The source code is the only thing that is always current, and the official docs are current but shallow. A good reader treats each resource as a lens with a known angle and age. Use a **modern guide** (this course) for current behavior, a **narrative** (stories, JerryLead) for the shape of the design, a **class-by-class reference** (the Japila books) for exact names and steps, an **interview summary** (DataVidhya) for framing, and the **source** to settle doubts. The library below is arranged that way.

[[fig:library_path]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The modern references

Two collections cover current Spark in depth: Jacek Laskowski's class-by-class books and Vinod KC's story-style articles. They answer the same questions in opposite styles, which is why the pair works so well. One tells you exactly which class does what; the other tells you why the design is shaped that way.

### The Internals of Spark: Jacek Laskowski's online books

::: plain
Think of a street atlas for a city you already live in. It does not tell you a story about the city; it tells you the name of every street, what joins to what and where each one starts. You do not read an atlas from page one. You look up the street you are standing on. The Japila books are an atlas of Spark's code: one page per class, each saying what the class is for, what it holds and who calls it.
:::

**What it is.** *The Internals of Spark* is a series of online books at books.japila.pl, written and maintained by Jacek Laskowski and published as static sites. The main books are *The Internals of Spark Core*, *The Internals of Spark SQL* and *The Internals of Spark Structured Streaming*. Smaller books in the same style cover PySpark, Spark Connect, Delta Lake and Apache Kafka (a Unity Catalog book exists in the series too). The series home, with the full list, is the "All books in the series" link below. As of November 2026 the Core book documents Spark 4.2; the SQL book documents 4.3; the Structured Streaming book documents 4.2 as a preview; the Spark Connect book documents 4.1; the PySpark book stays at 3.5; and the Kafka book documents 3.6, the ZooKeeper era.

**Why it is the top pick.** It is the only long-form resource kept in step with Spark releases, and its organization follows the code: nearly every page is named after a class or a configuration property. That makes it the closest thing to reading the source with a guide beside you. The right way to use it is as a reference. When this course says "the `DAGScheduler` registers the shuffle with the `MapOutputTrackerMaster`", the Japila page for each of those classes lists the fields, the methods and the call sites that make the sentence true.

**What the Spark Core book covers, part by part.**

| Area | Typical pages | What you learn there |
|---|---|---|
| Scheduling | `DAGScheduler`, `TaskSchedulerImpl`, `TaskSetManager`, `CoarseGrainedSchedulerBackend`, `MapOutputTracker` | How a job becomes stages, tasks and task sets; how offers are matched to tasks; how locality and failure counting work; how map output locations are tracked |
| Shuffle and storage | `SortShuffleManager`, its three writers, `ExternalSorter`, `ShuffleBlockFetcherIterator`, `BlockManager`, `DiskBlockManager` | Which writer is chosen and why; spill and merge; the fetch path and its limits; where blocks live in memory and on disk |
| Memory | `UnifiedMemoryManager`, `TaskMemoryManager`, `MemoryConsumer`, `UnsafeExternalSorter` | How execution and storage share a pool, how a task is limited, who must spill when memory runs out |
| Features | barrier execution, dynamic allocation, external shuffle service, push-based shuffle, speculative execution, stage-level scheduling, plugins | Each feature as a small cluster of classes and configuration properties |

The pairing with this course is direct: scheduling pages go with [Execution model and scheduling](#sched) and [Spark Core engine internals: class by class](#core), shuffle and storage pages with [Shuffle internals](#shuffle), and memory pages with [Memory management](#memory).

**What the Spark SQL book covers.** The path of a query: `QueryExecution` (the object that holds each phase of a plan), the `Analyzer` and its rule batches, `SparkOptimizer`, the `SparkPlanner` and its strategies, physical preparation rules such as `EnsureRequirements`, Adaptive Query Execution (`AdaptiveSparkPlanExec`), whole-stage code generation, and the connector APIs for data sources. It pairs with [Catalyst optimizer and query planning](#catalyst), [Spark SQL engine internals: rules, strategies and expressions](#sqlengine), [Adaptive Query Execution (AQE)](#aqe) and [Tungsten, code generation and columnar execution](#tungsten).

**What the Structured Streaming book covers.** Micro-batch execution (the loop that plans and runs each batch), the offset log and commit log, state stores, watermarks, output modes and the Kafka source. It pairs with the streaming part of this course, starting at [Streaming fundamentals](#ssbasics), and with [State store internals](#statestore).

**The smaller books.** The PySpark book explains how Python workers are launched and how data moves between the JVM and Python; it pairs with [PySpark runtime and environment](#pyruntime). The Spark Connect book follows the client-server protocol, and pairs with [Spark Connect architecture](#connect). The Delta Lake book describes the transaction log, which the Data Engineering course also covers in its lakehouse section (`index.html#lakehouse`). The Kafka book describes the broker internals of Kafka 3.6; pair it with [Kafka architecture fundamentals](#kbasics) and [Replication, durability and KRaft](#krepl), and read the KRaft parts of this course first, because the book predates Kafka 4.0, where ZooKeeper is gone.

**What is accurate and what has drifted.** The Core and SQL books are the most trustworthy for Spark 4.x class names and flows. The caveats are about version pinning, not about errors. The PySpark book at 3.5 predates the Arrow-by-default change for `toPandas` (on by default only since 4.2; off through 4.1) and newer UDF types, and the Kafka book at 3.6 describes a ZooKeeper-based controller, so replication and metadata chapters need a KRaft correction. A Japila page tells you what a class does at the version it documents. Before relying on a default, check the configuration entry in the source, which the last topic of this section explains.

> **Tip:** Use the search box on the site with a class or configuration name. Pages that mention a name are the quickest way to find every place where a setting has effect.

::: deeper
**How the books are produced.** The books are built with a static site generator from Markdown that lives in a public repository, so a page carries a "last updated" feel more than a version stamp. The practical consequence: a page can describe code that has since been refactored, because a class can be renamed in a release without the page being rewritten the same week. When a class name in the book does not exist in the source tree you are reading, search the repository history for the old name and the commit that moved it. The commit message usually carries a SPARK JIRA id, and the JIRA discussion explains the reason.

**How to read a class page.** Pages follow a stable layout: a one-line purpose, creation (who instantiates the class), important members, configuration properties that influence it, and logging settings (the books name the logger so you can raise it to `DEBUG` or `TRACE`). That last item is the most useful for investigations: when a scheduler decision looks odd, set the logger for `TaskSetManager` or `DAGScheduler` to `DEBUG` in `log4j2.properties`, rerun a small job and read what the class says it is doing. That turns a page of prose into evidence from your own cluster.

**Where it goes deeper than this course, and where it does not.** The books list members that this course skips, for example every `ShuffleWriteMetricsReporter` call and every internal listener event. The course goes deeper than the books on interview framing, failure diagnosis, tuning decisions and sizing; the books do not tell you what to do when a stage is slow.

**The Kafka book in a Spark job.** Interviewers sometimes ask how the Spark Kafka source maps Spark tasks to Kafka partitions. The Kafka book will not answer that; the Structured Streaming book's Kafka source pages and this course's [Kafka source and sink in Spark](#sparkkafka) will. Reading the broker book is for the other half: why a fetch of a partition is a sequential read from a log segment, and why that makes consumers cheap.

> **Interview:** "Where do you go when you need to know exactly how Spark does something?" A senior answer: "Release notes and the configuration docs first, to know what the intended behavior is. For mechanics I read the Japila book page for the class, because it is organized by class and I can jump from `DAGScheduler` to `TaskSetManager`. Then I confirm anything I plan to rely on in the source, since a book is pinned to a version. For example, I verified a default by finding its `ConfigBuilder` entry and its `.version(...)` tag, rather than trusting any write-up." That answer shows a process, not a bookmark.
:::

::: check
?? Which of the Japila books is closest to current for Spark 4.x, and which are pinned to older versions?
The Core book documents Spark 4.2, the SQL book 4.3, Structured Streaming 4.2 (as a preview) and Spark Connect 4.1. The PySpark book is at 3.5 and the Kafka book at 3.6, so both predate changes such as Arrow-by-default `toPandas` and KRaft-only Kafka 4.0.

?? You want to know which shuffle writer Spark picks for a `reduceByKey` on an RDD. Which book and which pages?
The Spark Core book: `SortShuffleManager` (where the writer is chosen) and then the page for the chosen writer, which is `SortShuffleWriter` because map-side combine rules out the other two.

?? Why is a Japila page not enough to confirm a configuration default?
A page describes the version the book documents and may lag a refactor. The default and its introducing version are in the `ConfigBuilder` entry in the source (core config package, `SQLConf`), or on the configuration page of the docs for your release.
:::

::: resources
- Docs: [The Internals of Spark Core](https://books.japila.pl/apache-spark-internals/) · scheduler, shuffle, storage and memory classes; documents Spark 4.2
- Docs: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · QueryExecution, Analyzer, SparkPlanner, AQE and codegen
- Docs: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · micro-batch engine, logs, state stores, watermarks
- Docs: [The Internals of PySpark](https://books.japila.pl/pyspark-internals/) · Python workers and the JVM bridge; pinned to 3.5
- Docs: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/) · the client-server protocol
- Docs: [The Internals of Delta Lake](https://books.japila.pl/delta-lake-internals/) · transaction log, commits and table features
- Docs: [The Internals of Apache Kafka](https://books.japila.pl/kafka-internals/) · broker internals, pinned to Kafka 3.6 (ZooKeeper era)
- Docs: [All books in the series](https://books.japila.pl) · the full list, including newer additions
:::

### Spark Internals: Learning Through Stories (Vinod KC)

::: plain
Atlas versus guidebook. Where the Japila books are an atlas, Vinod KC's articles are the walking tour: someone takes you through a record, a query or a failure from start to finish and explains why each stop is there. You do not look things up in a walking tour; you read it once, in order, and the layout of the city stays in your head.
:::

**What it is.** *Spark Internals: Learning Through Stories* is a set of 62 short articles by Vinod KC, published as a static site. Each article takes one idea (a driver talking to executors, a SQL string becoming a plan, an out-of-memory error) and follows it in a narrative style with small diagrams and worked examples. The set is modern: it covers Adaptive Query Execution, RocksDB state stores and Unity Catalog, which none of the older material even mentions. It is written for the Spark 3.x and 4.x era.

**Best for scheduling and execution.** From one action to many tasks; locality and delay scheduling; scheduling pools and fair sharing; dynamic allocation; the journey of a shuffle record. The five links in the resources block pick the best-known entries, starting with "The driver, the executors and how a job runs". These pair with [Spark architecture and application lifecycle](#arch), [Execution model and scheduling](#sched), [Shuffle internals](#shuffle) and [Deployment and cluster managers](#deploy).

**Best for the SQL engine.** The analyzer's rules, the optimizer rulebook, physical planning, statistics and the cost-based optimizer, expressions, encoders, subqueries, window functions and reading `EXPLAIN` output. "From SQL to a running plan: the Catalyst story" is the best single entry point, and "AQE: how Spark rewrites plans after the shuffle" is a clear companion to [Adaptive Query Execution (AQE)](#aqe). These pair with [Catalyst optimizer and query planning](#catalyst) and [Spark SQL engine internals: rules, strategies and expressions](#sqlengine).

**Best for data and streaming.** The Parquet read and write paths, the Delta transaction log and `MERGE`, the micro-batch engine ("Batch by batch: the micro-batch engine"), watermarks, exactly-once delivery, RocksDB state and the Kafka source. These pair with [Data sources, file formats and layout](#io), [Streaming fundamentals](#ssbasics), [Checkpointing, fault tolerance and exactly-once](#ft) and [Kafka source and sink in Spark](#sparkkafka).

**Memory and failures.** The OOM field guide ("Out of memory: a field guide to Spark OOM errors") is the most practical article in the set. It sorts out-of-memory errors by where they occur (driver, executor heap, off-heap, container limits) and pairs with [Memory management](#memory), [JVM and garbage collection tuning](#gc) and [Out-of-memory failures](#oom).

**How to use it.** Read the story after the matching lesson of this course, not before. The stories are written so that a second explanation of an idea you already half-know lands harder than a first explanation of something new. Skim the diagrams first, then the text, then close the page and explain the idea out loud.

**What is accurate and what needs checking.** The stories are broadly good, and many are excellent, but a systematic review of all 62 against the Spark source and docs found a set of statements that are wrong or have drifted. They are listed in full in the table below, because they are exactly the kind of "plausible but wrong" claim an interviewer may probe.

| Area | Claim to double-check | What the source or docs say |
|---|---|---|
| Config precedence | Command-line flags beat code (two stories) | Values set in code on `SparkConf`/the builder win, then `spark-submit` flags, then `spark-defaults.conf` |
| Arrow | Arrow for `toPandas` is on by default; batch size 4,096 | `spark.sql.execution.arrow.pyspark.enabled` is on by default only since 4.2 (off through 4.1); `maxRecordsPerBatch` is 10,000 |
| Python UDFs | UDFs are non-deterministic by default | Deterministic by default; `asNondeterministic()` opts out |
| Python UDTFs | Arrived in 3.3 | Arrived in 3.5, registered with `spark.udtf.register`; the static `analyze` method came in 4.0 |
| Kafka sink | Exactly-once | At-least-once |
| File sink | Exactly-once through deterministic file names | Exactly-once comes from the `_spark_metadata` log |
| Output modes | Complete mode is not usable with windowed aggregation | It works (it just never drops state) |
| Dynamic partition pruning | Needs AQE | It is an optimizer rule that works without AQE |
| AQE default | On for all of 3.x | On by default from 3.2 |
| `explain("formatted")` | Shows the UI's "rows output" metrics | It does not |
| Window default frame | Rows | An ordered window's default frame is RANGE, so tied rows are peers |
| Data sources | File sources use the V2 path | Built-in Parquet, ORC, CSV and JSON still use the V1 path by default; `pushFilters` returns the filters the source cannot handle |
| Kubernetes | `spark.kubernetes.executor.request.cores` is a divisor; a built-in external shuffle service exists | It is the pod CPU request; there is no built-in external shuffle service on Kubernetes (use shuffle tracking or decommissioning) |
| Small slips | Default codec is snappy; "hash shuffle" in the shuffle-tuning story; planner picks the best plan; final analyzer check; `-XX:+PrintGCDetails` | Default `spark.io.compression.codec` is lz4; that heading describes the bypass and serialized writers; the planner uses the first physical plan; the last analyzer check is `CheckAnalysis`; JDK 9+ replaced the flag with `-Xlog:gc*`; Unity Catalog also has an open-source server |

::: deeper
**Why narrative sources drift.** A story simplifies on purpose: it picks one path through the code. Statements like "the planner picks the cheapest plan" are easy to write and nearly right, which is the dangerous kind of wrong. The way to protect yourself is to check each *numeric default and each "always/never"* claim before repeating it. Those two kinds of claim account for almost every error in the table.

**How to check a claim in two minutes.** For a configuration: search the property name in the core config package or in `SQLConf`; the entry shows the default and a `.version(...)` tag. For a behavior: find the class, read the method the story names and look at the test suite beside it. For a version claim ("added in 3.3"): search JIRA for the feature name and read the fix version, or read the migration guide for the release.

**Streaming stories deserve extra care.** Delivery guarantees combine the source, the engine and the sink. Saying "exactly-once" without saying which sink and which output mode is the most common source of wrong statements, in articles and in interviews. The correct decomposition: the engine gives replayable sources plus idempotent or transactional sink commits; the Kafka sink is at-least-once because a retried batch can write duplicates, and the file sink is exactly-once because its `_spark_metadata` log records exactly which files belong to which batch. [Checkpointing, fault tolerance and exactly-once](#ft) walks through this.

> **Interview:** "A blog says the Kafka sink in Structured Streaming is exactly-once. Is that right?" Model answer: "No. The engine replays a failed batch from the checkpointed offsets, and the Kafka sink has no transaction tying a batch id to its writes, so a retry can duplicate records. The result is at-least-once. To get effectively-once downstream, either make consumers idempotent with a key, or write to a sink with batch-level commit such as the file sink with its metadata log or a Delta table." The answer names the mechanism, which is what separates it from memorizing a table.
:::

::: check
?? Which wins when the same setting is given in code, on `spark-submit` and in `spark-defaults.conf`?
The value in code, then the `spark-submit` flag, then `spark-defaults.conf`. Two stories in the set put the flag on top.

?? Which article would you read first when a job dies with an out-of-memory error, and what does it add to this course?
"Out of memory: a field guide to Spark OOM errors." It sorts errors by where they occur (driver, executor heap, off-heap, container limit), which complements [Out-of-memory failures](#oom).

?? What is the default `spark.io.compression.codec`, and what do the stories sometimes say?
lz4. Some stories say snappy.
:::

::: resources
- Blog: [Spark Internals: Learning Through Stories (index)](https://vinodkc.github.io/sparklearning/) · all 62 articles, by Vinod KC
- Blog: [The driver, the executors and how a job runs](https://vinodkc.github.io/sparklearning/execution/driver_executors_and_the_execution_model.html) · the execution model as a story; read after the architecture lesson
- Blog: [From SQL to a running plan: the Catalyst story](https://vinodkc.github.io/sparklearning/catalyst/from_sql_to_physical_plan.html) · parse, analyze, optimize, plan
- Blog: [AQE: how Spark rewrites plans after the shuffle](https://vinodkc.github.io/sparklearning/adaptive/aqe_rewriting_plans.html) · re-optimization from runtime statistics
- Blog: [Batch by batch: the micro-batch engine](https://vinodkc.github.io/sparklearning/ss/micro_batch_engine.html) · the streaming loop, offsets and commits
- Blog: [Out of memory: a field guide to Spark OOM errors](https://vinodkc.github.io/sparklearning/memory/oom_diagnosis.html) · the best practical article in the set
:::

## Older and shorter sources

Three resources are older or shorter than the books above, and each earns its place for a specific reason. JerryLead's walkthrough gives the clearest pictures of the original design. DataVidhya's page gives the interview framing. Spark Succinctly gives a gentle first look at RDDs. None of them describes Spark 4.x as it runs today, so the work for the reader is to know which ideas survive and which details were replaced.

### Spark Internals by JerryLead (GitHub, Spark 1.0.2)

::: plain
Imagine the exploded diagram in a repair manual for a 2014 engine. The newer engine has a different fuel system and a turbo, so you would not order parts from that manual. But the diagram still shows where the pistons sit, how the crankshaft turns and in what order things happen. That is JerryLead: the layout of one job from submission to result, drawn very clearly, for a version of Spark that has since changed many parts.
:::

**What it is.** *SparkInternals* is a GitHub repository by Lijie Xu (JerryLead) and collaborators, written in 2014 for Spark 1.0.2 and published in English, Chinese and Thai, as Markdown and as PDFs. It is a problem-driven walk through a single job. Each chapter starts from a question ("what is the logical plan of a job?", "how is a shuffle done?") and answers it with diagrams. The English files sit in `markdown/english`, and their headings show what each chapter gives you.

| Chapter | Main headings | What it teaches |
|---|---|---|
| 1 Overview | Deployment diagram; example Spark job; logical plan; physical plan; discussion | Which daemons run on which node; driver versus executor; where the driver lives under standalone and YARN; one example job traced end to end |
| 2 Job logical plan | A general logical plan; how to produce an RDD and which RDD to produce; how to build RDD relationships; typical dependencies; primitive transformations | How a transformation creates an RDD, and the dependency type behind `union`, `groupByKey`, `reduceByKey`, `distinct`, `cogroup`, `intersection`, `join`, `sortByKey`, `cartesian` and `coalesce` |
| 3 Job physical plan | A complex logical plan; execution of the physical plan; job creation; details in job submission; discussion | Why stages are cut at shuffle dependencies, how pipelining works inside a stage, how a job becomes stages and tasks |
| 4 Shuffle process | Hadoop versus Spark shuffle; shuffle write; shuffle read; shuffle read of typical transformations; `AppendOnlyMap` and `ExternalAppendOnlyMap` | How map output is written, how each of `reduceByKey`, `groupByKey`, `distinct`, `cogroup`, `join`, `sortByKey` and `coalesce` reads it, and the in-memory hash map with its spilling variant |
| 5 Architecture | Deployment diagram; job submission (logical plan, physical plan, task distribution); job reception; task execution; shuffle read | The message flow among driver, master, workers and executors, and how results come back |
| 6 Cache and checkpoint | `cache()`; checkpoint; discussion; example | How cached partitions are stored and read, why checkpoint launches a second job, why cache comes before checkpoint |
| 7 Broadcast | Why read-only; why broadcast to nodes but not tasks; how to use it; how it is implemented (`HttpBroadcast`, `TorrentBroadcast`) | The design reasons for broadcast variables and two implementations |

[[fig:rddDeps]]

**Why it is still worth reading.** Three things survive unchanged. First, **dependencies**: the split into narrow dependencies (pipelined inside one stage) and shuffle dependencies (a stage boundary), drawn per operator, is what Spark 4.x still does, and the figure above comes from this tradition. Second, **stage construction**: cut the lineage graph at every shuffle dependency and run earlier stages first. Third, **the shape of a shuffle**: the map side writes partitioned output and the reduce side pulls it. These ideas are the root of [RDDs, lineage and the core abstractions](#rdd) and [Execution model and scheduling](#sched), and the diagrams showing how `cogroup` and `join` choose a narrow or wide dependency (narrow when both sides share a partitioner) are the clearest available.

**What changed since 1.0.2.** This table is the main reason to keep the section open while reading.

| In JerryLead (1.0.2) | In Spark today |
|---|---|
| Hash-based shuffle, one file per map task per reducer; `spark.shuffle.consolidateFiles` | Sort-based shuffle (default since 1.2) with one data and one index file per map task; hash shuffle removed in 2.0 |
| `HttpBroadcast` served from the driver | `TorrentBroadcast` only (default since 1.1; `HttpBroadcast` removed in 2.0) |
| Akka actors and `spark.akka.frameSize` | Netty-based `RpcEnv` (default since 1.6; Akka removed in 2.0); `spark.rpc.message.maxSize` |
| `CacheManager` reads and stores cached partitions | `BlockManager.getOrElseUpdate` since 2.0 (SPARK-12817), now named `getOrElseUpdateRDDBlock` and called from `RDD.getOrCompute` |
| Static memory split: `spark.storage.memoryFraction`, `spark.shuffle.memoryFraction` | `UnifiedMemoryManager` (since 1.6) with `spark.memory.fraction`; the legacy static mode was removed in 3.0 |
| `SparkContext` as entry point, RDDs as main API | `SparkSession` (2.0), DataFrames and Spark SQL; Spark Connect clients have no RDD API at all |
| `spark.yarn.executor.memoryOverhead` | `spark.executor.memoryOverhead` (2.3) |
| "Broadcasting an RDD just recomputes it on each executor" | `sc.broadcast(rdd)` is rejected; collect first, or use a broadcast join |

**Reading each chapter well.** Read chapters 2 and 3 for the model. Read chapter 4 for data structures: `AppendOnlyMap` is an open-addressing hash map, and `ExternalAppendOnlyMap` adds spilling and a merge of sorted spill runs; both ideas live on inside `ExternalSorter` and the aggregation paths. Treat the write path in chapter 4 (hash shuffle with consolidation) as history. Read chapter 5 for the order of events at job time, translating class names as you go; comparing it with [Spark architecture and application lifecycle](#arch) is a good exercise. Read chapters 6 and 7 for design reasons: broadcast data is read-only so every executor can hold one copy safely without coordination, and it goes to executors rather than tasks because many tasks on one executor share it.

::: deeper
**The history behind the table.** Hash shuffle created M × R files. With 2,000 map tasks and 2,000 reducers that is 4 million files, each with its own write buffer. Consolidation reduced the count to cores × R, which was still too many. Sort-based shuffle became the default in 1.2 and is the only built-in implementation since hash shuffle was removed in 2.0. This history answers "why does Spark sort map output by partition id?" crisply. [Shuffle internals](#shuffle) covers the current writers and [Spark 1.x and 2.x (2014 to 2019)](#v1v2) places each replacement in time.

**Broadcast, then and now.** `HttpBroadcast` made every executor fetch the whole value from the driver over HTTP, which made the driver a bottleneck for large values. `TorrentBroadcast` splits the serialized value into blocks, stores them in the driver's block manager and lets executors fetch pieces from the driver *and from each other*, so load spreads. Chapter 7's statement that an RDD can be broadcast no longer holds.

**The cache and checkpoint lesson.** Chapter 6 explains that `checkpoint()` runs a second job after the first action to write the RDD to reliable storage; the RDD is recomputed unless it was cached first. That is still true for RDD checkpointing, which is why "cache, then checkpoint" has not changed. See [Partitioning, caching and checkpointing](#partition).

> **Interview:** "Why did Spark replace hash shuffle with sort-based shuffle?" Model answer: "Hash shuffle opened one file per reduce partition per map task, so M × R files and buffers. At a few thousand tasks that exhausts inodes and memory and turns disk access into random I/O. Sort-based shuffle has each map task write one data file ordered by partition id plus an index of offsets, so M data files and M index files. The extra sort is only on partition ids, and specialized writers (bypass for few partitions, serialized for relocatable serializers) avoid even that." The answer states the cost model, which is what the question probes.
:::

::: check
?? Which parts of JerryLead's material are still accurate for Spark 4.x?
The dependency model (narrow versus shuffle), stage construction at shuffle boundaries, the flow from submission to task result, and the cache-then-checkpoint reasoning. Class names and the shuffle write path have changed.

?? What replaced `HttpBroadcast`, Akka and `CacheManager`?
`TorrentBroadcast` (default since 1.1; `HttpBroadcast` removed in 2.0), the Netty-based `RpcEnv` (default since 1.6; Akka removed in 2.0) and `BlockManager.getOrElseUpdate` (since 2.0, now `getOrElseUpdateRDDBlock`).

?? Why does `checkpoint()` run a second job?
It writes the RDD to reliable storage after the first action has finished, by running a job that recomputes it, which is why you cache before checkpointing.
:::

::: resources
- Repo: [JerryLead/SparkInternals on GitHub](https://github.com/JerryLead/SparkInternals) · English, Chinese and Thai versions
- Repo: [Ch. 1 Overview](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/1-Overview.md) · deployment diagram and the example job
- Repo: [Ch. 2 Job logical plan](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/2-JobLogicalPlan.md) · how transformations build RDDs and dependencies
- Repo: [Ch. 3 Job physical plan](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/3-JobPhysicalPlan.md) · stages, pipelining and tasks
- Repo: [Ch. 4 Shuffle details](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/4-shuffleDetails.md) · read for the data structures; the write path is historical
- Repo: [Ch. 5 Architecture](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/5-Architecture.md) · driver, master, worker and executor message flow
- Repo: [Ch. 6 Cache and checkpoint](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/6-CacheAndCheckpoint.md) · why checkpoint runs a second job
- Repo: [Ch. 7 Broadcast](https://github.com/JerryLead/SparkInternals/blob/master/markdown/english/7-Broadcast.md) · read-only variables; `HttpBroadcast` versus `TorrentBroadcast`
- Repo: [PDF versions of every chapter](https://github.com/JerryLead/SparkInternals/tree/master/pdf) · the same chapters as PDFs, with the original figures
:::

### Spark internals deep dive (DataVidhya DE system design course)

::: plain
This is the cheat card you read in the corridor before the interview, not the textbook. It does not teach how the shuffle works; it tells you how much of it a senior engineer is expected to explain, what a staff engineer adds and which careless sentences lose points. Use it to calibrate, then go back to the real material to fill gaps.
:::

**What it is.** A short page (about seven minutes to read) from the data engineering system design course at DataVidhya. It summarizes the execution model, Catalyst, Tungsten, shuffle, skew and AQE in interview terms. The course has "technology deep dives" for several tools; only the Spark, Kafka and Airflow pages are public. The Flink, Delta Lake, Iceberg, Debezium, dbt, Snowflake and orchestrator pages are premium, so only their titles are visible without an account.

**Its most useful part: leveled expectations.** The page separates what a *senior* answer covers from what a *staff* answer adds, which is rare to see written down.

| Level | What the answer should contain |
|---|---|
| Senior | The execution model (driver, executors, stages, tasks), the role of Catalyst, why shuffles are expensive, and at least one skew mitigation; real debugging examples from the Spark UI are valued |
| Staff | Everything above plus designing cluster configurations per workload, comparing Spark with Flink, DuckDB or Snowflake for the problem at hand, discussing speculative execution, dynamic allocation, S3 commit protocols and cost |

Use the table as a self-test. After finishing a topic, ask whether you can give the senior answer without notes and whether you can add the staff layer, which [Tuning methodology and resource sizing](#method), [Data system design](#design) and [Technology comparison questions](#compare) work on.

**System design mistakes it warns about.** Saying "use Spark" without choosing between batch and streaming; ignoring shuffle cost in large-to-large joins; Python UDFs everywhere (each batch of rows crosses a process boundary, see [UDFs, pandas and Arrow in PySpark](#udf)); no partitioning strategy on write (see [Small files and output layout](#smallfiles)); and leaving `spark.sql.shuffle.partitions` at 200 whatever the data size (see [Shuffle internals](#shuffle) for sizing). Each is a one-sentence signal an interviewer notices in the first minutes.

**The sibling pages.** The Kafka deep dive covers partitioning, consumer groups, offsets, exactly-once and leveled expectations. The Airflow deep dive covers components, executors and TaskFlow. Both are public. The Kafka page pairs with [Kafka architecture fundamentals](#kbasics) and [Transactions and exactly-once semantics](#ktxn); the Airflow page with the orchestration material in the Data Engineering course (`index.html#design`).

**Caveats.** The page is a summary, so treat its numbers as illustrations: "10 to 100 times faster" figures are rough. The default `spark.sql.autoBroadcastJoinThreshold` is 10 MB; raising it to hundreds of MB works only if the driver and executors have memory to hold the table, and by default Spark refuses to broadcast a table above 8 GB (`spark.sql.maxBroadcastTableSize`). The Kafka page never mentions KRaft and shows replication factor 3 with `min.insync.replicas=2` as recommended settings; they are good production choices, not defaults. The Airflow page describes Airflow 2, so assets, DAG versioning and the API server that arrived in Airflow 3 are absent. Use this course's [Physical join strategies](#joinphys) and [Data skew: detection and fixes](#skew) for depth.

::: deeper
**What "evidence from the Spark UI" means in a senior answer.** A skew claim is credible only with numbers: the task-duration distribution on the stage page (median versus max), shuffle read size per task and the number of tasks that spilled. "One task read 4 GB while the median read 40 MB" is evidence; "I think the key is skewed" is a guess. [Data skew: detection and fixes](#skew) and [Spark UI mastery](#ui) show how to read it.

**What a staff-level comparison sounds like.** The comparison with Flink is about latency and state: Spark micro-batch (and Real-Time Mode, see [Real-Time Mode and low-latency streaming](#rtm)) versus Flink's record-at-a-time model. The comparison with DuckDB or a warehouse is about data size: if the data fits one machine's memory and disk, a single-node engine avoids the whole shuffle machinery. The comparison is a judgment backed by size and latency requirements, not a feature list.

**Speculation and commit protocols.** Speculative execution launches a duplicate of a slow task, which is safe only if task output is committed atomically; on object stores that depends on the committer in use. This is a typical staff-level aside. The course covers the mechanics in [Deployment and cluster managers](#deploy) and [Shuffle, executor-loss and task failures](#shufflefail).

> **Interview:** "Design a pipeline that joins a 5 TB fact table with a 2 TB dimension table daily." A senior-plus answer: "Neither side broadcasts, so it is a shuffle join, probably sort-merge. I would cut both sides with filters and column pruning before the exchange, partition the output by date, size shuffle partitions from the shuffled bytes (roughly 128 to 256 MB per partition) instead of leaving 200, enable AQE to coalesce partitions and split skewed ones, and check the Spark UI for max versus median task time. If one key dominates I would salt it. At staff level I would also ask whether either side can be pre-bucketed or laid out (Iceberg or Delta partitioning) so the shuffle disappears." It shows the cost model and the evidence.
:::

::: check
?? What does DataVidhya say separates a senior answer from a staff answer?
Senior: execution model, Catalyst, shuffle cost and one skew mitigation, with Spark UI debugging examples valued. Staff: also cluster design per workload, comparing Spark with Flink, DuckDB or Snowflake, and speculation, dynamic allocation, S3 commit protocols and cost.

?? Which DataVidhya deep dives are public?
Spark, Kafka and Airflow. The Flink, Delta Lake, Iceberg, Debezium, dbt, Snowflake and orchestrator pages are premium.

?? Name two things to correct when reading the Kafka deep dive in 2026.
It never mentions KRaft (Kafka 4.0 has no ZooKeeper), and replication factor 3 with `min.insync.replicas=2` are recommended settings, not defaults.
:::

::: resources
- Course: [Spark internals deep dive](https://datavidhya.com/learn/de-system-design/technology-deep-dives/spark-internals/) · DataVidhya; interview-level summary with senior versus staff expectations
- Course: [Kafka deep dive](https://datavidhya.com/learn/de-system-design/technology-deep-dives/kafka-deep-dive/) · DataVidhya; partitioning, groups, offsets, exactly-once; no KRaft
- Course: [Airflow deep dive](https://datavidhya.com/learn/de-system-design/technology-deep-dives/airflow-deep-dive/) · DataVidhya; components, executors and TaskFlow; Airflow 2
- Course: [Data engineering system design course](https://datavidhya.com/learn/de-system-design/) · DataVidhya; the full course, where most deep dives are premium
:::

### Spark Succinctly, chapter 4: Spark internals (Syncfusion, 2015)

::: plain
A first-year textbook from a few editions ago. It explains the basics gently and its worked examples are easy to follow, but a few statements have been corrected since and its code listings are not in modern style. Use it for a first walk through RDDs, then move on.
:::

**What it is.** *Spark Succinctly* is a free short ebook by Marko Švaljek, published by Syncfusion in 2015 in its "Succinctly" series. Chapter 4, "Spark internals", introduces RDDs, lazy evaluation, lineage, caching and storage levels, and pair RDD operations, with examples in Scala, Python and Java.

**What it is good for.** A gentle first pass on three things. First, transformations versus actions and why nothing runs until an action. Second, per-key aggregation: `combineByKey` for a per-key average (it makes the three functions explicit: create the combiner, merge a value, merge two combiners) and the difference between `groupByKey` and `reduceByKey`. Third, pair RDD joins, `union` and `subtractByKey`. If RDD basics are new to you, read it alongside [RDDs, lineage and the core abstractions](#rdd), then move on.

**What is outdated or wrong for modern Spark.** It predates Spark 2, so examples use Python 2 `print` statements and Java 7 style; Python 2 support was removed in Spark 3.1. Also:

| Statement or style in the book | Correct for Spark 4.x |
|---|---|
| Pair RDDs cannot spill to disk | Wrong even in 2015: aggregations have spilled since Spark 0.9 through `ExternalAppendOnlyMap` |
| `OFF_HEAP` storage is experimental | The RDD programming guide still labels `OFF_HEAP` "(experimental)" today; it also needs `spark.memory.offHeap.enabled` and a size |
| One `cache()` default | RDD `cache()` defaults to `MEMORY_ONLY`, but DataFrame `cache()` defaults to `MEMORY_AND_DISK` |
| `SparkContext` and RDDs as the entry point | `SparkSession`, DataFrames and Spark SQL; Spark Connect clients have no RDD API |
| Java listings | Several save results through the wrong variables, so do not copy them |

::: deeper
**The spill claim and why it matters.** An aggregation such as `reduceByKey` combines values in an in-memory hash map (`AppendOnlyMap`). When the map outgrows the task's execution memory, `ExternalAppendOnlyMap` writes it, sorted by key hash, to a spill file and starts a fresh map; at the end it merges all runs with a heap. A claim that these operations cannot spill leads to wrong sizing advice such as "all values of a key must fit in memory". The accurate version: the values of one key must fit only where the API materializes them (for example `groupByKey` builds one iterable per key), while aggregations spill. See [Shuffle internals](#shuffle) and [Memory management](#memory).

**How to read it today.** Read the chapter with the RDD programming guide open in a second tab. When the book shows an RDD call, find the same call in the guide to confirm the signature, then ask what the DataFrame equivalent would be; most pair operations have one (`groupBy().agg()`, joins), and the exercise shows which RDD ideas carry over (lineage, partitioners, combiners) and which are now handled by the optimizer. A good test of understanding is to rewrite the per-key average with `combineByKey` first, then with `groupBy().agg(avg(...))`, and to explain why the second needs no combiner functions from you.

**The two cache defaults.** RDD `cache()` equals `persist(MEMORY_ONLY)`: a partition that does not fit is not stored and is recomputed. DataFrame and Dataset `cache()` uses `MEMORY_AND_DISK`: partitions that do not fit go to disk. People trip over this when they move a job from RDDs to DataFrames. [Partitioning, caching and checkpointing](#partition) shows the storage levels.

> **Interview:** "Why is `groupByKey` discouraged compared with `reduceByKey` on RDDs?" Model answer: "`reduceByKey` combines values inside each map task before the shuffle, so far fewer records cross the network, and the aggregation can spill. `groupByKey` ships every record and builds one iterable per key on the reducer, so a hot key can exhaust memory. With DataFrames the optimizer applies partial aggregation to `groupBy().agg()`, so the distinction mostly disappears; it is an RDD API concern." Succinctly gives the first half; the current behavior comes from the main course.
:::

::: check
?? Is it true that pair RDDs cannot spill to disk?
No. Aggregations have spilled since Spark 0.9 through `ExternalAppendOnlyMap`.

?? What is the default storage level of `cache()` on an RDD and on a DataFrame?
`MEMORY_ONLY` for an RDD and `MEMORY_AND_DISK` for a DataFrame.

?? When is Spark Succinctly still worth opening?
For a first look at RDDs, lazy evaluation, lineage and pair RDD operations (`combineByKey`, `groupByKey` versus `reduceByKey`, joins), skipping its Java listings.
:::

::: resources
- Book: [Spark Succinctly: Spark internals (chapter 4)](https://www.syncfusion.com/succinctly-free-ebooks/spark/spark-internals) · Syncfusion, 2015; RDDs, lineage, caching and pair operations
- Book: [Spark Succinctly (whole book)](https://www.syncfusion.com/succinctly-free-ebooks/spark) · free ebook, written before Spark 2
- Docs: [RDD programming guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · the current statement of transformations, actions, persistence and shared variables
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · the design behind lineage and caching
- Docs: [RDD persistence levels](https://spark.apache.org/docs/latest/rdd-programming-guide.html#rdd-persistence) · the storage levels, including `OFF_HEAP`
:::

## Reading the source and a reading path

Books drift and the source does not, so the last skill is going to the source yourself. After that comes a plan that ties every resource above to the lessons of this course.

### Reading the Spark source and choosing a reading path

::: plain
When two guidebooks disagree about a street, you walk to the street. The Spark source is the street. You do not need to read all of it; you need to know four or five doors to knock on, and that the test suites beside each class show what the authors expected it to do.
:::

**Where the answers live.**

| Question | Where to look |
|---|---|
| What is the default of a core setting, and since when? | `core/src/main/scala/org/apache/spark/internal/config/package.scala`: each `ConfigBuilder` entry has a doc string, a default and a `.version(...)` |
| What is the default of a SQL setting? | `sql/catalyst/src/main/scala/org/apache/spark/sql/internal/SQLConf.scala`, same layout |
| How does a job get scheduled? | `DAGScheduler.handleJobSubmitted` |
| Which shuffle writer is used? | `SortShuffleManager.registerShuffle` |
| How does broadcast work? | `TorrentBroadcast` |
| What are the phases of a SQL query? | `QueryExecution` |
| Which physical strategies exist? | `SparkPlanner.strategies` |
| Which rules does AQE apply? | `AdaptiveSparkPlanExec` |

**Habits that make source reading cheap.** Start from a name you already know from a plan or the UI and search for it. Read the class comment before the code, because Spark classes usually document their purpose and their threading rules. Open the test suite next to the class (same name plus `Suite`): its test names are a list of edge cases, and each test is a runnable example. Follow SPARK JIRA ids in commit messages: the ticket holds the reason for a change, and a design document or SPIP when the change was large. Finally, confirm with a one-line experiment: `spark.conf.get("...")` or `SET -v` prints the effective value on your cluster.

> **Pitfall:** Reading `master` shows unreleased behavior. Switch to the tag of the release you run (for example the `v4.0.0` tag) before concluding anything about your cluster.

**Which source for which question.** The chart below turns the whole library into a lookup.

[[fig:library_which]]

**A reading path that works.** The steps below keep the order of the figure at the top of this section.

1. **Read this course's lesson first.** It gives current behavior and the interview angle.
2. **Read the matching Vinod KC story** for a second explanation from another angle. Keep the corrections table open.
3. **For RDDs, stages, shuffle and broadcast, read JerryLead chapters 2 to 4 and 7**, for the diagrams of how `cogroup`, `join`, `distinct`, `sortByKey` and `coalesce` move data. Keep the "what changed" table open.
4. **Look things up in the Japila books** when you need to know exactly which class, rule or threshold.
5. **Confirm defaults in the source or docs**, then run a tiny experiment.
6. **The week before an interview**, read the DataVidhya page to rehearse senior versus staff framing. Read Spark Succinctly only if RDD basics are new, and skip its Java listings.

**Which guide section pairs with which reading.**

| This course | Read next |
|---|---|
| [Spark architecture](#arch) | JerryLead ch. 1 and 5; Vinod KC "The driver, the executors and how a job runs" |
| [RDDs and lineage](#rdd) | JerryLead ch. 2; Japila Core: RDD, Dependency; Spark Succinctly ch. 4 |
| [Execution model and scheduling](#sched) | JerryLead ch. 3; Vinod KC "From one action to many tasks", "Locality and delay scheduling", "Scheduling pools"; Japila Core: DAGScheduler, TaskSetManager |
| [Shuffle internals](#shuffle) | JerryLead ch. 4; Vinod KC "The journey of a shuffle record", "Taming the shuffle"; Japila Core: SortShuffleManager, ExternalSorter, ShuffleBlockFetcherIterator |
| [Memory management](#memory) | Vinod KC "The two lives of Spark's memory"; Japila Core: UnifiedMemoryManager, TaskMemoryManager |
| [Partitioning, caching and checkpointing](#partition) | JerryLead ch. 6; Vinod KC "Cache wisely", "Partitions"; Japila Core: RDD checkpointing |
| Broadcast and accumulators | JerryLead ch. 7; Vinod KC "Shared state in a distributed job"; Japila Core: TorrentBroadcast, Accumulators |
| [Catalyst](#catalyst) and [SQL engine internals](#sqlengine) | Vinod KC analyzer, optimizer, physical planning, statistics, expressions, encoders, subqueries, window functions, EXPLAIN; Japila SQL: QueryExecution, Analyzer, SparkPlanner, EnsureRequirements |
| [AQE](#aqe), [joins](#joinphys), [skew](#skew) | Vinod KC "AQE", "How Spark chooses a join", "The data skew story"; DataVidhya deep dive |
| [Tungsten](#tungsten), [GC](#gc), [OOM](#oom) | Vinod KC "Tungsten", "Garbage collection", "OOM field guide" |
| [Structured Streaming](#ssbasics) | Vinod KC micro-batch engine, watermarks, exactly-once, RocksDB, Kafka source; Japila Structured Streaming |
| [Data system design](#design) | DataVidhya leveled expectations and common mistakes |

::: deeper
**Why defaults are the best first thing to verify.** Defaults change between releases and are the claim most often quoted from memory. Examples from this section: Arrow for `toPandas` flipped on only in 4.2; AQE was on by default from 3.2; the legacy static memory manager disappeared in 3.0. Each fact is a one-line change in a config entry, and each is a classic way for an answer to be dated.

**Design documents and papers.** SPARK JIRA tickets labelled SPIP hold the design of large features (search JIRA for the feature name plus SPIP). For concepts, the original papers (RDDs at NSDI 2012, Spark SQL at SIGMOD 2015, Structured Streaming at SIGMOD 2018) explain the "why" behind the design far better than any class page. [Spark 3.x (2020 to 2024)](#v3) and [Spark 4.x (2025 to now)](#v4) cite the tickets for the important changes.

**Version-pinned reading.** Every source in this section has a "current to" date. When a book and the source disagree, trust the source at your version tag. When a book is silent on something you see in a plan or the UI, search the source for the string; Spark prints most operator names and metric names from literals in the code.

> **Interview:** "How do you keep up with Spark internals?" A credible answer: "I read the release notes and migration guide for each version, use Jacek Laskowski's internals books when I need class-level depth, and go to the source when two sources disagree. A recent example: I confirmed a default by finding its `ConfigBuilder` entry and its version tag instead of trusting a blog post." One concrete verified example is what makes it credible.
:::

::: check
?? Where do you look to settle a disagreement about a configuration default?
The Spark source: the core config package or `SQLConf`, which list each setting's default and the version that introduced it, or the configuration page of the docs for the release you run.

?? Name three classes to start from for scheduling, shuffle writers and SQL phases.
`DAGScheduler.handleJobSubmitted`, `SortShuffleManager.registerShuffle` and `QueryExecution`.

?? Which resource would you read the week before an interview, and why?
The DataVidhya Spark page, to rehearse what a senior answer covers and what a staff answer adds.
:::

::: resources
- Repo: [Apache Spark on GitHub](https://github.com/apache/spark) · the source; switch to the tag of your release
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · defaults per release
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · behavior and default changes per version
- Docs: [JIRA: SPARK project](https://issues.apache.org/jira/projects/SPARK) · reasons behind a change, plus SPIPs for large designs
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · the original RDD design
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst design
:::

## Wrap-up

### Cheat sheet

| Need | Source |
|---|---|
| Current class-by-class detail | Japila books: Core (4.2), SQL (4.3), Streaming (4.2 preview), Connect (4.1) |
| PySpark or Kafka internals | Japila PySpark (3.5) and Kafka (3.6), with corrections for Arrow and KRaft |
| A narrative second explanation | Vinod KC stories (62 articles), after checking the corrections table |
| The design shape of a job | JerryLead chapters 2 to 4, 7 (Spark 1.0.2) |
| Why hash shuffle was replaced | JerryLead ch. 4 plus this course; sort-based default since 1.2, hash removed in 2.0 |
| Broadcast then and now | `HttpBroadcast` removed in 2.0; `TorrentBroadcast` default since 1.1 |
| Memory then and now | Static split removed in 3.0; `UnifiedMemoryManager` since 1.6 |
| Interview framing | DataVidhya page: senior versus staff |
| First look at RDDs | Spark Succinctly ch. 4, not its Java listings or spill claim |
| A default and its version | `ConfigBuilder` entry in the core config package or `SQLConf` |
| Config precedence | Code, then `spark-submit`, then `spark-defaults.conf` |
| Arrow for `toPandas` | On by default since 4.2, off through 4.1 |
| Kafka sink delivery | At-least-once |
| Default compression codec | lz4 |
| Why a behavior changed | The SPARK JIRA id in the commit message |

### Practice

::: try
**1. Audit a claim.** A blog says "Python UDFs are non-deterministic by default and the Kafka sink is exactly-once". Check both claims and write the corrected sentences with the source you used.
:::

?? Answer to 1
Python UDFs are deterministic by default and `asNondeterministic()` opts out. The Kafka sink is at-least-once because a retried batch can write duplicates. Sources: the PySpark UDF documentation and the Structured Streaming guide, confirmed in the Japila Structured Streaming book and the Kafka sink class.

::: try
**2. Translate old to new.** You read JerryLead chapter 5 and meet `CacheManager`, Akka and `HttpBroadcast`. Write the Spark 4.x equivalent of each and the release that changed it.
:::

?? A solution to 2
`BlockManager.getOrElseUpdate` (since 2.0, now `getOrElseUpdateRDDBlock`); the Netty-based `RpcEnv` (default since 1.6, Akka removed in 2.0); `TorrentBroadcast` (default since 1.1, `HttpBroadcast` removed in 2.0).

::: try
**3. Build a path.** You have two weeks before an interview and know the DataFrame API but not scheduling or shuffle. Choose six readings in order and give one reason for each.
:::

?? A solution to 3
This course's [Execution model and scheduling](#sched); Vinod KC "From one action to many tasks"; JerryLead ch. 3; this course's [Shuffle internals](#shuffle); Japila Core `SortShuffleManager` and its writers; and the DataVidhya page two days before. The order goes lesson, story, picture, lesson, class reference, calibration.

::: try
**4. Production task.** A teammate says `spark.sql.adaptive.enabled` defaults to false on your Spark 3.5 cluster because a story said AQE needed opt-in. Prove or disprove it with the source and one command.
:::

?? A solution to 4
AQE is on by default from 3.2. Find the `ConfigBuilder` entry in `SQLConf` at the `v3.5.0` tag and read its default and version, then run `spark.conf.get("spark.sql.adaptive.enabled")` on the cluster to confirm the effective value.

### What comes next

The next section, [Tuning methodology and resource sizing](#method), turns the understanding built here into practice: how to measure a job, change one thing at a time and size executors, cores and memory from evidence.
