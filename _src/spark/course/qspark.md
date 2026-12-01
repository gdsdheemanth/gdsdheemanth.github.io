This section is for engineers who know Spark well enough to build and debug jobs and now have to say it out loud, under time pressure, to someone who is scoring the answer. It assumes the technical sections it points to: [Architecture and the driver/executor model](#arch), [Execution model and scheduling](#sched), [Shuffle internals](#shuffle), [Memory management](#memory), [Adaptive Query Execution (AQE)](#aqe) and [Catalyst](#catalyst). It does not re-teach them. It teaches how conceptual questions are asked, how they are graded and how to shape an answer so that the knowledge you already have is visible.

**What you will be able to do afterwards**

- Name the question type you are facing (definition, mechanism, comparison, diagnosis, sizing, design) and pick the answer shape that fits it.
- Give a 60 to 90 second answer to the classic Spark questions, then extend it to senior or staff depth when the interviewer probes.
- Avoid the specific wrong statements that cost points (the cluster manager schedules tasks, AQE fixes all skew, `coalesce` equals `repartition`).
- Answer version-awareness questions about Spark 4 without guessing at release details.
- Structure a staff-level design answer (multi-tenant platform, restartable job, upgrade program) so that the trade-offs, not the tool names, carry it.

**The mental model.** A conceptual question is a probe of how deep your model goes. The interviewer asks a short question, listens for the first sentence, then keeps pulling on whatever you mention. Each answer therefore has two jobs: be correct at the depth asked, and leave visible hooks (a default, a failure mode, a number you have seen) that invite a deeper question you can answer. Candidates fail either by staying shallow ("it is lazy and distributed") or by diving into internals nobody asked about and running out of time. The cure is one structure used everywhere: **claim, mechanism, trade-off, evidence**.

[[fig:qspark_rubric]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. Each topic also lists the most-asked questions of its type, with model answers at three depths: *junior* (correct and complete for a first job), *senior* (adds mechanism, defaults and trade-offs) and *staff* (adds system-level consequences, cost and operations).

## How answers are graded

Before any individual question, it pays to understand the scoring sheet. Interviewers at product companies fill in a rubric after the loop, and conceptual Spark questions feed two or three of its lines: technical depth, communication and, for senior roles, judgement. The two topics in this group cover the rubric itself and the execution-model questions that open almost every loop.

### The grading rubric and the answer frame

::: plain
Think of a driving test. The examiner does not only want to see you reach the end of the road. They watch whether you check mirrors, read signs and cope when a cyclist appears. A conceptual Spark answer is the same: the examiner watches how you get to the answer, and the probing follow-up is the cyclist.
:::

Interviewers grade a conceptual answer on four axes, and an answer can score well on one and badly on another.

| Axis | What the interviewer listens for | A weak signal | A strong signal |
|---|---|---|---|
| Mechanism | Do you explain how it works, step by step? | "Spark shuffles the data." | "Each map task writes one data file and one index file; reducers fetch their slice from every map output." |
| Precision | Are names, defaults and limits right? | "Roughly some hundreds of partitions." | "200 by default, `spark.sql.shuffle.partitions`, and AQE coalesces them." |
| Trade-off | Do you know when it helps and when it hurts? | "Always use broadcast joins." | "Broadcast avoids the shuffle but the table must fit on the driver and every executor." |
| Evidence | Have you seen it in a real system? | "I read that skew is bad." | "Max task time was 40 minutes against a 90 second median; salting the hot key brought the stage to 6 minutes." |

**The frame: claim, mechanism, trade-off, evidence.** Open with a one-sentence claim that answers the question directly. Spend three to five sentences on the mechanism. Add one trade-off or failure mode. Close with a short piece of evidence from your own work or, if you have none for this topic, a way you would verify it in the Spark UI. Stop there. The pause is intentional: it hands control to the interviewer, who will pick the thread they care about.

**Question types and what each one wants.**

- **Definition** ("What is a stage?"): claim and one mechanism sentence. Do not lecture. Graded mostly on precision.
- **Mechanism** ("What happens when you call an action?"): an ordered sequence. Graded on whether the order is right and whether you name the component responsible at each step.
- **Comparison** ("`repartition` vs `coalesce`"): a table in your head. State the axis of difference, then a case where each wins.
- **Diagnosis** ("A job is slow, what do you do?"): a method, not a guess. Graded on whether you look at evidence before changing anything.
- **Sizing** ("Size executors for this cluster"): arithmetic spoken aloud, assumptions stated, adjusted from evidence.
- **Design** ("Build a multi-tenant platform"): requirements first, then components, then failure modes and cost. Covered in the last group.

**Calibrating depth.** The interviewer's first follow-up tells you where you are. If the follow-up asks "why", you stayed too shallow. If it asks "can you give a concrete case", you were too abstract. If the interviewer says "let us move on", you were either complete or over-long; err on the side of stopping early. A useful habit is to answer at senior depth and name one staff-level consequence in a half sentence ("this is also why a shuffle-heavy job needs local disk sizing on Kubernetes"), so a deeper question is invited rather than forced.

> **Tip:** When you do not know a detail, say what you do know and how you would find out. "I do not remember the exact default; it is on the order of a hundred megabytes, and I would check `SET -v` or the tuning docs" scores better than a confident wrong number and far better than silence.

> **Pitfall:** Reciting a memorised paragraph. Interviewers ask follow-ups precisely to tell memorised answers from understood ones. Prefer a shorter answer you can extend over a long one you cannot.

::: deeper
**Reading the interviewer.** Most Spark loops run one of three formats. A *screening* round is 30 to 45 minutes of rapid-fire definitions and comparisons; breadth and precision matter, and long answers hurt. A *deep-dive* round picks one thing you mention (usually a past project) and descends: why that join, why that partition count, what the UI showed. Evidence and honesty matter most there. A *design* round gives an open problem; clarifying questions and trade-offs matter most. Prepare a different delivery for each: crisp in screening, narrative in deep-dive, structured in design.




> **Interview:** "How do you structure an answer to a technical question you are not sure about?" Model answer: "I state what I am confident of first, mark the boundary of what I know, and reason across it out loud. For example, on an unfamiliar join hint I would say the hint maps to a physical strategy in the planner, I would expect the plan to show the corresponding join node, and I would confirm with `explain()` rather than assume. That gives the interviewer my reasoning, which is what they are scoring, and it avoids a confident wrong claim."
:::

::: check
?? What are the four axes a conceptual Spark answer is graded on?
Mechanism, precision (names, defaults, limits), trade-offs, and evidence from real experience.

?? What is the answer frame and how long should a first answer be?
Claim, mechanism, trade-off, evidence, in about 60 to 90 seconds, then stop and let the interviewer pick the follow-up.

?? What should you do when you do not remember a default?
Say what you know, give the order of magnitude, and say how you would verify it (`SET -v`, the docs, the UI). Do not guess a precise wrong number.
:::

::: resources
- Book: [Learning Spark, 2nd ed. (free PDF)](https://pages.databricks.com/rs/094-YMS-629/images/LearningSpark2.0.pdf) · Databricks; the reference for the fundamentals most screening questions are drawn from
- Docs: [Spark overview](https://spark.apache.org/docs/latest/) · the vocabulary interviewers expect you to use exactly
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · the level of detail behind deep-dive follow-ups
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · official; the defaults you are expected to quote
- Book: [Designing Data-Intensive Applications](https://dataintensive.net/) · Kleppmann; the trade-off language behind staff-level answers
:::

### Execution model questions

::: plain
A restaurant has a head waiter (the driver) who reads the order, plans which dishes can be cooked in parallel and which must wait for another dish to finish, and hands tickets to cooks (executors). The building manager (the cluster manager) only decides how many kitchens you get. Most execution-model questions test whether you know who does which job.
:::

This is the question family that opens most loops: what happens on an action, what a stage is, how many tasks run, how Spark recovers. Each has a compact correct answer, and each has one popular wrong answer.

[[fig:qspark_action]]

**What happens when you call an action?** Build the answer along the chain in the figure.

- *Junior.* "Transformations are lazy and only build a plan. An action such as `count` or `write` triggers a job. Spark splits the job into stages at shuffle boundaries and each stage into one task per partition, and executors run the tasks."
- *Senior.* "The action makes the driver finish analysis and optimization in Catalyst, which produces a physical plan. The `DAGScheduler` cuts the job into stages at wide dependencies, the `TaskScheduler` offers tasks to executors with locality preference, and executors run them and report results and metrics back to the driver. The cluster manager is not involved in scheduling tasks: it only granted the executors. Between stages the map side writes shuffle files to local disk and the next stage reads them."
- *Staff.* Add the operational consequence: "so driver memory, scheduler delay and the number of tasks matter at scale, and a stage boundary is also where AQE can re-plan using real statistics."

**RDD vs DataFrame vs Dataset.** The one-line distinction: an RDD is a typed collection of opaque objects that Spark cannot look inside; a DataFrame is rows with a schema that Catalyst and Tungsten can optimize; a Dataset adds compile-time typing in Scala and Java, and in Python is just the DataFrame. Senior depth: DataFrames store rows in the compact binary `UnsafeRow` format, optimize with rules such as predicate pushdown, and run whole-stage generated code. Default to DataFrames and fall back to RDDs only for low-level control (custom partitioners, non-tabular data). A common trap is saying "Datasets are faster than DataFrames"; typed lambdas on a Dataset are opaque to the optimizer and can be slower.

**SparkSession vs SparkContext.** `SparkContext` is the core connection that creates RDDs and talks to the cluster; `SparkSession` (2.0 and later) is the unified entry point for SQL and DataFrames and wraps a context. With Spark Connect the client only has a session, with no direct `SparkContext` or RDD API.

**Lineage vs DAG.** Candidates blur these. Lineage is the chain of parent dependencies of a dataset: it records *how to recompute* a partition. The DAG is the *execution graph of stages* the scheduler builds from that lineage for one job. Lineage is a property of data; the DAG is a property of a job.

**Narrow vs wide.** In a narrow dependency each output partition depends on at most one input partition (`map`, `filter`, `union`), so tasks pipeline inside one stage with no data movement. A wide dependency needs data from many input partitions (`groupBy`, `join` on non-co-partitioned inputs, `distinct`, `repartition`) and forces a shuffle and a stage boundary. Name one subtle case: a join of two datasets already partitioned the same way is narrow.

**How does Spark recover a lost partition?** It recomputes it from lineage, running only the tasks needed. If the loss is shuffle output (an executor died), the scheduler detects it as a fetch failure and re-runs the map tasks whose output is missing, then retries the dependent stage. Staff-level extension: recomputation is cheap for narrow chains but expensive after a long lineage or an expensive shuffle, which is why long iterative jobs checkpoint, and why an external shuffle service or remote shuffle service changes what a lost executor costs.

**`repartition` vs `coalesce`.** `repartition(n)` always does a full shuffle and can increase or decrease partitions with even sizes; `coalesce(n)` merges existing partitions without a shuffle and can only decrease. The point that earns marks: `coalesce` narrows the *whole upstream stage* too. `df.filter(...).coalesce(1).write...` runs the filter in one task, killing parallelism, so when you need fewer output files from a heavy computation use `repartition` (or AQE rebalance), which keeps the computation parallel and shuffles only at the end.

**`cache` vs `persist` vs `checkpoint`.** `cache` is `persist` with the default storage level; `persist` lets you pick the level (memory, disk, serialized, replicated). Both keep the lineage, so lost cached blocks are recomputed. `checkpoint` writes to reliable storage and truncates lineage, which is the tool for very long lineages or iterative jobs, at the price of an extra write. The "when not to cache" answer: data used once, data larger than the memory you can spare, or data cheaper to recompute than to hold.

**Why are DataFrames faster than RDDs, and why are Python UDFs slow?** DataFrame operations are declarative, so Catalyst can push filters and prune columns, and Tungsten stores rows in binary form and generates fused code. A plain Python UDF is a black box to the optimizer and every row crosses between the JVM and a Python worker, paying serialization both ways. Vectorized UDFs (Arrow-based pandas UDFs) cut the per-row cost by moving batches, and built-in functions beat both.

**Client vs cluster deploy mode.** In client mode the driver runs on the machine that submitted the job; in cluster mode it runs inside the cluster. Production uses cluster mode so that the driver is close to the executors and survives the submitting machine; client mode suits notebooks and interactive shells.

**How many tasks run in a stage?** One per partition of the stage's input: file splits for a scan (about 128 MB each by default, via `spark.sql.files.maxPartitionBytes`), and `spark.sql.shuffle.partitions` after a shuffle (200 by default, adjusted by AQE). *Concurrent* tasks are limited by executors times cores per executor, so a 400-partition stage on 100 cores runs in about four waves.

> **Pitfall:** Saying "the cluster manager schedules the tasks". The driver's schedulers do; the cluster manager (YARN, Kubernetes, standalone) only allocates executor containers.

> **Pitfall:** Saying Spark "processes everything in memory". Narrow stages stream rows through memory, but every shuffle writes files to local disk, and that is where much of the cost and the failures come from.

::: deeper
**Where each answer lives in the course.** The action chain is covered in [Execution model and scheduling](#sched) (`DAGScheduler`, `TaskSetManager`, locality levels). The driver and executor roles are in [Architecture and the driver/executor model](#arch). RDDs, lineage and persistence are in [RDDs](#rdd). The shuffle files behind "lost shuffle output" are in [Shuffle internals](#shuffle). Rehearse each answer once against the section that teaches it, then drop the detail you do not need.

**Fetch failure vs task failure.** A task that throws is retried up to `spark.task.maxFailures` (4 by default). A fetch failure is different: the reducer could not read a map output, so the scheduler marks the map output lost and resubmits the *map* stage; those failures do not count toward the task limit, but the stage can only be attempted `spark.stage.maxConsecutiveAttempts` (4) times in a row before the job fails. Interviewers like this distinction because candidates who have only read about Spark miss it.



> **Interview:** "Why is `coalesce(1)` before a write dangerous?" Model answer: "`coalesce` does not insert a shuffle, so the reduction in partitions is pushed back through the stage: everything upstream, including the expensive filter or join output pipeline, runs in a single task on a single core. The job then takes as long as one core takes to process all the data, and one executor must hold it. If I need a single output file I either accept that cost on small data, or use `repartition(1)` so the computation stays parallel and only the final write is one task, and for table formats I prefer compaction jobs over forcing one file."
:::

::: check
?? Who schedules tasks in Spark, the cluster manager or the driver?
The driver (`DAGScheduler` then `TaskScheduler`). The cluster manager only allocates executors.

?? What is the difference between lineage and a DAG?
Lineage records how to recompute a dataset from its parents and is used for recovery. The DAG is the stage graph the scheduler builds for one job from that lineage.

?? Why can `coalesce(1)` be slower than `repartition(1)`?
`coalesce` creates no shuffle, so the whole upstream stage collapses into one task. `repartition` keeps upstream work parallel and shuffles to one partition at the end.
:::

::: resources
- Docs: [Cluster mode overview](https://spark.apache.org/docs/latest/cluster-overview.html) · driver, executors and cluster manager roles
- Docs: [RDD programming guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · lineage, persistence, shuffle operations
- Paper: [Resilient Distributed Datasets (NSDI 2012)](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · where lineage-based recovery was defined
- Book: [Learning Spark, 2nd ed. (free PDF)](https://pages.databricks.com/rs/094-YMS-629/images/LearningSpark2.0.pdf) · Databricks; chapters 2 to 4 cover these questions
- Docs: [Job scheduling](https://spark.apache.org/docs/latest/job-scheduling.html) · scheduling across and within applications
:::

## Optimizer, memory and performance

The second family of questions moves from "what is it" to "why is it built that way" and "what do you do when it is slow". Internals questions are graded on mechanism and precision; optimization questions are graded on method and evidence.

### Internals questions: Catalyst, joins, shuffle and memory

::: plain
Think of a travel agent. Catalyst is the agent who rewrites your itinerary ("you do not need the stopover in the second city") before booking. Adaptive execution is the agent who, once the first flight lands, changes the rest of the trip because they now know the real delays. Interviewers want to hear that you know both when the plan is made and when it can still change.
:::

These questions come from the engine's inner workings. You do not need source-code names for most of them, but a candidate who can name the stage of the process where a thing happens scores clearly higher.

**Walk through Catalyst's phases.**

- *Junior.* "Spark parses the SQL or DataFrame code, checks columns and types, optimizes the plan with rules like pushing filters down, then picks a physical plan and generates code."
- *Senior.* Name the four phases and give one rule for each: parsing to an unresolved logical plan; analysis, which resolves names and types against the catalog; logical optimization (predicate pushdown, column pruning, constant folding, join reordering); physical planning, which generates candidate plans and chooses join strategies using statistics, followed by code generation. Use a query to anchor it: for `SELECT a FROM t WHERE b > 5`, the filter moves into the scan and only column `a` and `b` are read.
- *Staff.* Add that cost-based decisions depend on statistics (so stale statistics produce bad join choices) and that AQE re-optimizes at runtime where statistics were missing.

**What is whole-stage code generation?** It fuses a pipeline of operators (scan, filter, project, hash aggregate) into one generated Java function per stage, so each row flows through a tight loop with values in CPU registers instead of through a virtual `next()` call per operator. Mention the limit: operators that cannot be generated, such as Python UDFs, break the fused region, and wide plans can exceed the JVM method size limit, in which case Spark falls back for that stage.

**Explain each AQE feature and when it triggers.** AQE re-plans after each shuffle stage finishes, using real partition sizes. Five answers to give, with their triggers:

| Feature | Trigger | Effect |
|---|---|---|
| Coalesce partitions | Many small shuffle partitions after a stage | Merges them toward the advisory size (64 MB default) |
| Skew join | A partition above 5 times the median and above 256 MB | Splits it into sub-partitions and replicates the other side's matching partition |
| Sort-merge to broadcast | A side turns out smaller than the broadcast threshold at runtime | Replaces the sort-merge join |
| Local shuffle read | The join strategy changed and no repartitioning is needed | Reads shuffle blocks on the same node, skipping the network |
| Empty relation propagation | A stage produced zero rows | Prunes dependent work |

The limit that interviewers probe: AQE splits skewed *joins*, not skewed aggregations, and needs a shuffle to get statistics from. Details are in [Adaptive Query Execution (AQE)](#aqe).

**Broadcast hash vs shuffle hash vs sort-merge join.** Broadcast hash sends the small side to every executor and builds a hash table, so the big side is never shuffled; the small side must fit under `spark.sql.autoBroadcastJoinThreshold` (10 MB default) and in memory everywhere. Shuffle hash join shuffles both sides, then builds a hash table per partition on the smaller side; it is fast when that partition fits in memory but cannot spill the build side easily. Sort-merge join shuffles and sorts both sides and merges; it is the default for large joins because sorting spills to disk safely. Say what you do in practice: look at the plan, and broadcast with a hint when you know a side is small. See [Physical joins](#joinphys).

**What happens in a shuffle, on disk?** Each map task partitions its output rows by target reduce partition and writes one data file plus one index file (offsets per partition) to local disk, spilling and merging if memory runs short. The driver's map output tracker records where each output lives. Each reduce task asks the tracker for locations, then fetches its slice of every map output over the network (in flight up to `spark.reducer.maxSizeInFlight`, 48 MB), merges and continues. Staff add: this is why executor loss mid-shuffle causes recomputation unless an external or remote shuffle service holds the files. See [Shuffle internals](#shuffle).

**Executor memory layout.** The container is JVM heap plus memory overhead plus PySpark worker memory plus any off-heap. Inside the heap: 300 MB is reserved; of the remainder `spark.memory.fraction` (0.6) forms the unified region shared by execution (shuffles, joins, sorts) and storage (cache), and the rest is user memory for data structures and UDF objects. Storage can be evicted down to `spark.memory.storageFraction` (0.5) of the unified region, while execution can borrow from storage but not be evicted by it. See [Memory management](#memory).

**What is dynamic partition pruning?** When a large partitioned fact table is joined to a small, filtered dimension, Spark runs the dimension's filter first and uses the resulting key set to skip fact partitions at runtime, which static pushdown cannot do because the filter is on the other table.

**How does Spark Connect differ from classic PySpark?** Classic PySpark drives a JVM driver in-process through Py4J. Spark Connect splits client and server: the client builds unresolved plans and sends them over gRPC to a remote server that analyzes and executes them. There is no client JVM, no RDD API and no `SparkContext`, schemas are resolved on the server when needed, and the client can be upgraded or crash independently of the cluster.

> **Pitfall:** Describing AQE as "dynamic query optimization" with no mechanism. Say what it observes (shuffle statistics) and what it changes (partition count, join strategy, skew handling).

> **Tip:** Anchor every internals answer on a plan you can recall: "In `explain()` you see an `Exchange hashpartitioning(k, 200)` between two `HashAggregate` nodes" is a concrete signal of mechanism.

::: deeper

**Common misunderstanding: broadcast threshold.** The threshold compares an *estimated* size, often from file statistics or table metadata, not the in-memory size after decompression. A compressed 8 MB Parquet table can expand well past 10 MB in memory, and a table with missing statistics may be broadcast (or not) unexpectedly. Check `explain()` rather than trusting the table size.


> **Interview:** "A sort-merge join is slow. How do you decide whether to change the join strategy?" Model answer: "I start with the plan and the stage page. If one side is small after filtering, I broadcast it, since that removes the shuffle of the large side. If both are large and one task dominates, it is skew, and I check whether AQE's skew-join split is firing before reaching for salting. If the tasks are uniform but the stage is long, the cost is the shuffle volume, so I look at pruning columns and filtering earlier, and at partition sizing. I do not change the strategy until I know which of the three cases it is."
:::

::: check
?? Name the five AQE features and what AQE needs in order to work.
Coalescing partitions, skew-join splitting, sort-merge to broadcast conversion, local shuffle reads and empty relation propagation. It needs shuffle statistics, so it acts at shuffle stage boundaries.

?? What is the layout of executor memory?
Container is heap plus overhead plus PySpark and off-heap memory. In the heap, 300 MB is reserved, 60 percent of the rest is unified execution and storage, and 40 percent is user memory.

?? How does a reduce task find its shuffle input?
It asks the driver's map output tracker for the locations and sizes of its slice of every map output, then fetches those slices from the executors or shuffle service that hold them.
:::

::: resources
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · phases, rules and physical operators in detail
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst design
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · official; AQE, join hints and broadcast settings with defaults
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · client and server architecture
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · memory management and tuning
:::

### Optimization and sizing questions

::: plain
A doctor does not prescribe before examining. "A job is slow" is a symptom, like "my stomach hurts": the right first move is a measurement, and an interviewer is checking whether you reach for the Spark UI before you reach for a config.
:::

Optimization questions are diagnosis or sizing questions in disguise. The rubric rewards a repeatable method: *observe* in the UI, *name the bottleneck class* (skew, shuffle volume, spill, small files, GC, wrong plan), *change one thing*, *measure again*.

[[fig:qspark_diagnose]]

**How do you find and fix data skew? Give four techniques.** Finding it: in the stage page the task duration or shuffle-read maximum is many times the median, and a `groupBy(key).count()` shows hot keys, which are often nulls or placeholder values such as `-1` or an empty string. Fixes, from cheapest: (1) filter or separate junk keys; (2) broadcast the small side so nothing is shuffled by the hot key; (3) let AQE skew-join split the oversized partitions (defaults: 5 times the median and 256 MB, both required); (4) salt the hot key and replicate the other side for it; for aggregations use two-phase aggregation with a salt, since AQE does not split aggregation skew. Explain the cost of salting (the other side grows) so it reads as a trade-off. See [Data skew](#skew).

**How do you choose `spark.sql.shuffle.partitions`?** The 200 default is a placeholder. Take the largest shuffle stage's Shuffle Write and divide by a target of about 100 to 200 MB per partition: 1.2 TB gives roughly 8,000 partitions. Alternatively set it high and let AQE coalesce toward its advisory size. Name the failure modes of each side: too few means huge tasks that spill and OOM; too many means scheduler overhead and tiny files.

**Size executors for 10 nodes of 16 cores and 64 GB.** Say the method aloud:

1. Reserve for the operating system and node daemons: 1 core and about 8 GB per node, leaving 15 cores and 56 GB.
2. Pick cores per executor: about 5, because many cores per executor contend on disk and HDFS throughput and amplify GC pressure, while one core per executor wastes memory on duplicated JVM overhead.
3. Executors per node: 15 / 5 = 3, so each gets about 18 GB of the 56 GB.
4. Subtract overhead (default 10 percent of executor memory, minimum 384 MB): heap of about 16 GB plus about 2 GB overhead.
5. Total: 30 executors minus one slot for the driver or application master, about 29.
6. Adjust from evidence: spill, GC time above a few percent of task time, or out-of-memory kills mean fewer cores or more memory per executor; PySpark workloads need extra `spark.executor.pyspark.memory` or overhead.

The numbers matter less than the reasoning, and "I would then adjust from the UI" is the closing sentence interviewers want. See [Tuning methodology](#method).

**How do you fix the small files problem?** Cause: too many shuffle partitions or too many writing tasks times the partitions in the table, so every task writes a tiny file into every directory. Fixes: repartition by the partition column before write, use AQE coalescing or `REBALANCE` hints to target file size, and compact in the table format (Iceberg or Delta compaction). Say why it hurts: metadata cost, listing time, and one task per tiny file on the read side. See [Small files](#smallfiles).

**A join between 2 TB and 50 GB tables is slow. What do you do?** A structured answer: look at the plan first; filter and project both sides before the join so less data shuffles; check whether the 50 GB side, after filters and column pruning, could be broadcast (unlikely above a few GB, but possible after filtering); check skew on the join key and AQE's skew handling; size shuffle partitions for 2 TB (around 10,000 to 20,000 at 100 to 200 MB); consider bucketing or storage-partitioned joins if the join recurs; and consider pre-aggregating the large side. Finish by saying you would change one lever at a time and compare runtime and shuffle bytes.

**How do you verify predicate pushdown from an explain plan?** In the `FileScan` node look at `PushedFilters` (filters handed to the Parquet or ORC reader), `PartitionFilters` (directories skipped) and `ReadSchema` (columns actually read). A filter missing there means the predicate was wrapped in a function or a UDF, or the types did not match.

**Describe an optimization you made, with numbers.** Use situation, evidence, change, result: "The nightly job ran 3 hours; the stage page showed one task at 2 hours 40 minutes against a 90-second median, caused by a `-1` placeholder key holding 30 percent of rows. Routing those rows around the join cut the job to 40 minutes and the cluster cost with it." Have two such stories ready, one skew and one shuffle or format related.

> **Pitfall:** Proposing a config change without naming the evidence. "I would raise executor memory" with no mention of spill, GC or the failing stage reads as guessing.

> **Tip:** When asked "when would you not cache", answer with three cases (used once, too big to hold, cheaper to recompute) and add that caching also takes unified memory away from execution.

::: deeper

**Partition sizing is a trade-off curve.** Smaller partitions raise scheduling and fetch-request overhead but make spill and skew less painful and give AQE more room to coalesce. Larger partitions reduce overhead but risk spill and OOM. Sizing to the *data* rather than to the *core count* is the senior answer; a staff answer adds that the number of waves (partitions divided by cores) should stay in a range where stragglers do not dominate.


> **Interview:** "How would you cut a daily 10 TB job from 4 hours to 1?" Model answer: "First find where the 4 hours go: per-stage time from the UI or event logs, usually two or three stages dominate. For each I classify the cost: scan volume (partition and column pruning, file format, compaction), shuffle volume (filter and project earlier, broadcast where one side is small, avoid recomputing the same shuffle), skew (AQE or salting), or spill (more partitions, more memory per core). I change the biggest stage first, one lever at a time, and keep a table of runtime and shuffle bytes per change. In a case like this, scan and shuffle volume usually give the largest gains, so I would check those before spending money on a bigger cluster."
:::

::: check
?? How do you size `spark.sql.shuffle.partitions`?
Largest shuffle stage's Shuffle Write divided by about 100 to 200 MB per partition, or set it high and let AQE coalesce.

?? Four ways to fix skew?
Isolate or filter junk keys, broadcast the small side, AQE skew join, and salting (or two-phase aggregation for aggregates).

?? How do you check that a filter was pushed down?
Read the `FileScan` node: `PushedFilters`, `PartitionFilters` and `ReadSchema`.
:::

::: resources
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · official; join hints, AQE, partition settings
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · memory and parallelism guidance
- Book: [Learning Spark, 2nd ed. (free PDF)](https://pages.databricks.com/rs/094-YMS-629/images/LearningSpark2.0.pdf) · Databricks; tuning chapter
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · the UI and metrics you cite as evidence
:::

## Version awareness and staff-level design

The last group covers the questions that separate a senior from a staff candidate. Version questions test whether you keep current; design questions test whether you can reason about a whole platform, not one job.

### Spark 4 version-awareness questions

::: plain
Version questions are the interviewer asking whether you still read the release notes. You are not expected to recite every feature, only to know the few changes that alter how you run jobs, and to say plainly when you are unsure of a detail.
:::

**What changed in Spark 4.0, and why does ANSI mode matter for migrations?** The headline items: ANSI SQL mode on by default, the `VARIANT` type, string collations, SQL scripting, Python data sources, `transformWithState` for arbitrary stateful streaming, and a modern platform baseline (JDK 17, Scala 2.13). The migration point is ANSI: under ANSI semantics invalid casts, arithmetic overflow and division by zero raise errors instead of silently returning null. A job that "worked" for years on dirty data can fail after the upgrade, so the answer includes how you handle it: find failing queries in testing, fix the data or use the `try_` functions (`try_cast`, `try_divide`) where nulls were intended, and only as a last resort turn `spark.sql.ansi.enabled` off to keep old behaviour during a staged migration.

**What is the `VARIANT` type for?** It stores semi-structured, JSON-like data in a binary format that Spark can navigate without reparsing text on every query, so it is much faster than a JSON string column and more flexible than a fixed schema. Use it when fields vary per record or the schema evolves often; keep hot, stable fields as typed columns.

**What is Real-Time Mode and how does it differ from micro-batch?** Micro-batch plans a batch, runs it and commits, so each trigger pays planning and commit overhead and latency is bounded below by that cycle. Real-Time Mode runs long-lived batches whose tasks process records continuously, cutting latency to milliseconds for stateless queries and about 100 ms for stateful ones in Spark 4.3. If asked for more detail than that, say so and describe the trade-off: lower latency costs more continuous resource use. See [Real-Time Mode](#rtm).

**What are Spark Declarative Pipelines?** A framework in which you declare streaming tables and materialized views and their queries, and Spark works out the dependency graph, ordering, checkpoints and retries, instead of you wiring jobs and schedulers by hand. See [Spark Declarative Pipelines](#sdp).

**Why do release questions come up at all?** Interviewers use them to tell candidates who operate Spark from those who only used it once. A good answer links a feature to a problem: `VARIANT` to semi-structured event payloads that used to be JSON strings, collations to correct case- and accent-insensitive comparisons without lowercasing columns, `transformWithState` to stateful streaming logic that earlier operators could not express, and Python data sources to reading custom systems without writing JVM code. Naming the problem each feature solves is stronger than listing features.

**What is the staff-level version answer?** Not a feature list but a policy: "I track the release notes and the migration guide, pin the Spark version per platform release, test jobs against the next version early with production-like data, and treat default changes (ANSI) as the real risk, not new features."

> **Pitfall:** Attributing a feature to a version you are unsure of. Say "in Spark 4 line" and name the doc you would check; a wrong release number is worse than a vague one.

::: deeper
**Why ANSI is a data-quality conversation.** Silent nulls hid bad data: a malformed date became null and flowed downstream. ANSI turns that into a visible failure at the earliest point. The staff-level framing is that the upgrade surfaces existing data bugs, so migration effort is dominated by triage of failing queries, not by API changes. Budget for it.



> **Interview:** "What would you check before upgrading to Spark 4?" Model answer: "The migration guide first. The breaking items are the default ANSI mode, which can turn silent nulls into errors, and the platform baseline: JDK 17 and Scala 2.13, which affect custom jars and UDF libraries. I would run the job inventory on the new version with production-like data, compare outputs and runtimes, fix ANSI failures with `try_` functions or by correcting the data, and roll out in waves with a rollback path."
:::

::: check
?? Why does ANSI mode matter for migrations?
It makes invalid casts, overflow and division by zero errors instead of nulls, so jobs on dirty data may start failing after the upgrade.

?? What is `VARIANT` for?
Semi-structured, JSON-like data in a binary format that is faster to query than JSON strings and does not need a fixed schema.

?? Real-Time Mode versus micro-batch in one sentence?
Real-Time Mode processes records continuously in long-running tasks with millisecond to about 100 ms latency, whereas micro-batch pays planning and commit overhead per batch.
:::

::: resources
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · official; the release notes to read before answering
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · behaviour changes between versions
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · what errors replace nulls
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · client and server model
:::

### Staff-level design questions

::: plain
A junior answer fixes one broken pipe. A staff answer designs the plumbing for a building so that a broken pipe in one apartment does not flood the others, and so the water bill can be split fairly. Design questions grade whether you think in constraints, failure and cost.
:::

[[fig:qspark_design]]

**The framework.** Work through the five steps in the figure, speaking them as you go: clarify requirements (scale, latency, tenants, correctness), state constraints and assumptions, propose the design, walk its failure modes, then cost and operations. Interviewers read the transitions as much as the content.

**Design a multi-tenant Spark platform.** Isolation: separate queues (YARN) or namespaces with resource quotas (Kubernetes), and for strict tenants separate clusters. Fairness: quotas and priority classes, dynamic allocation with maximum executors per tenant so one job cannot take the cluster. Data governance: catalog-based access control and audit (see [Security and governance](#security)). Cost attribution: tag every application with tenant and job, join resource usage (executor-hours from the event log or cluster metrics) to the tags, and report by tenant. Standards: shared logging, metrics and lineage so any team's failure is diagnosable. Failure modes: noisy neighbours on shared local disks, shuffle-heavy jobs filling node disks, and runaway jobs; mitigations are disk quotas, timeouts and quotas on executors.

**How would you make a 10 TB daily job restartable from the middle?** Split it into stages that each write an intermediate table, record completion per stage (and per partition), and make each write idempotent so a rerun replaces rather than duplicates. Then a failure at stage three reruns stages three onward only, and reruns of the same day produce the same result. Name the trade-off: intermediate writes cost storage and time, so place the boundaries after expensive shuffles, not everywhere.

**How do you guarantee correctness when a job is retried after a partial write?** Never blindly append. Use atomic commits from a table format (Iceberg or Delta), where a write becomes visible only when its commit succeeds, or overwrite exactly the partitions the run owns, keyed by run date. Retried tasks inside a job are safe because the output committer promotes only successful task attempts; retries of the whole job need the idempotent design above.

**Compare Spark's fault tolerance with MapReduce and with Flink.** MapReduce wrote every step to HDFS, which gave simple recovery at a heavy cost. Spark keeps pipelined work in memory and recovers by recomputing from lineage and reusing surviving shuffle files. Flink takes periodic consistent snapshots of operator state and, on failure, restores them and replays the source from the snapshot, which fits long-running low-latency state. (Spark Structured Streaming achieves a similar effect with checkpointed offsets and state.)

**Spark vs Trino, Flink or a warehouse.** Spark for large ETL, complex transformations, ML and unified batch plus streaming. Trino or a warehouse for interactive SQL with many concurrent users. Flink for low-latency stateful event processing. A good answer ends with "and the cost of two systems is real, so I prefer to reuse the engine the team already operates unless the workload clearly needs another."

**How do you roll out a major-version upgrade across hundreds of jobs?** Inventory jobs and owners, tier them by criticality, run each on the new version in shadow with production-like data, diff outputs and runtimes, fix breaking changes (ANSI errors, removed APIs), migrate in waves from low to high criticality with an easy rollback, and monitor runtime and cost for a few cycles. Staff-level point: automate the comparison, because manual review does not scale to hundreds of jobs.

> **Pitfall:** Jumping to tools ("Kubernetes, Ranger, Iceberg") before requirements. State requirements and constraints first; tools are the last sentence.

::: deeper
**Answer quality at staff level.** The strongest signal is naming what you would *not* build and why, such as skipping a separate cluster per tenant because the operations cost outweighs the isolation benefit for non-sensitive workloads. Second is describing how you would know the design works: the metrics, alerts and a game day for the failure modes you listed.

**Idempotency, precisely.** An idempotent write gives the same final state however many times it runs. Overwriting a deterministic partition is idempotent; appending is not; a merge keyed on a natural key is idempotent if the input is deterministic. Non-deterministic inputs (current timestamps, random ids) break idempotency, so pin them per run.


> **Interview:** "Design the restart and retry strategy for a nightly pipeline of five Spark jobs." Model answer: "Each job reads inputs by run date and writes its output as an atomic, overwrite-by-partition commit, so a rerun is safe. The orchestrator tracks per-job state and reruns only failed jobs and their dependants; each job also checks its inputs exist and are complete (row-count or marker check) before starting. For the expensive 10 TB job I add an intermediate table after the largest shuffle so a failure after it restarts from there. I set retries with backoff for infrastructure failures but alert after two attempts, because repeated failure usually means data or code, not infrastructure."
:::

::: check
?? What are the five steps of a design answer?
Clarify requirements, state constraints, propose the design, walk the failure modes, and cover cost and operations.

?? How do you make a retried write safe?
Use atomic commits or overwrite exactly the partitions the run owns, so a rerun replaces rather than appends.

?? How does Flink's fault tolerance differ from Spark's lineage recovery?
Flink restores periodic consistent snapshots of operator state and replays the source from them; Spark recomputes lost partitions from lineage and reuses surviving shuffle files.
:::

::: resources
- Book: [Designing Data-Intensive Applications](https://dataintensive.net/) · Kleppmann; batch, stream, fault tolerance and exactly-once reasoning
- Docs: [Running Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · quotas, namespaces and dynamic allocation
- Docs: [Job scheduling](https://spark.apache.org/docs/latest/job-scheduling.html) · fair scheduling and dynamic allocation
- Docs: [Flink stateful stream processing](https://nightlies.apache.org/flink/flink-docs-stable/docs/concepts/stateful-stream-processing/) · checkpoints and snapshots
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Answer frame | Claim, mechanism, trade-off, evidence; 60 to 90 seconds, then stop |
| Four rubric axes | Mechanism, precision, trade-offs, evidence |
| Who schedules tasks | The driver (`DAGScheduler`, `TaskScheduler`); the cluster manager only allocates executors |
| Lineage vs DAG | Lineage recovers data; the DAG is the stage graph of one job |
| Tasks in a stage | One per partition: file splits (128 MB) or `spark.sql.shuffle.partitions` (200) |
| `coalesce` vs `repartition` | No shuffle and decrease only, collapses upstream; versus full shuffle, any count |
| `cache` vs `checkpoint` | Keeps lineage in memory or disk; versus writes to reliable storage and truncates lineage |
| Broadcast threshold | `spark.sql.autoBroadcastJoinThreshold`, 10 MB, estimated size |
| Default join | Sort-merge: shuffle, sort, merge; spills safely |
| AQE features | Coalesce, skew join, to-broadcast, local read, empty relation |
| AQE skew rule | More than 5 times the median and above 256 MB |
| Memory layout | 300 MB reserved; 0.6 unified; 0.5 storage share; rest user memory |
| Partition sizing | 100 to 200 MB of Shuffle Write per partition |
| Executor sizing | Reserve 1 core and 8 GB per node; about 5 cores per executor |
| Pushdown check | `PushedFilters`, `PartitionFilters`, `ReadSchema` in `FileScan` |
| ANSI mode | Errors instead of nulls; use `try_` functions where nulls were intended |
| Idempotent retry | Atomic commit or overwrite the exact partitions of the run |

### Practice

::: try
**1. Answer aloud.** Set a 90 second timer and answer "What is the difference between a narrow and a wide transformation?" using the claim, mechanism, trade-off, evidence frame. Then add a hook that invites a question on shuffle files.
:::

?? Answer to 1
Claim: narrow means each output partition depends on one input partition, wide means it needs many. Mechanism: narrow steps like `filter` pipeline inside one stage; wide steps like `groupBy` force a shuffle, writing map output to local disk, and a stage boundary. Trade-off: shuffles cost disk, network and a barrier, so you filter and project before them. Evidence: a plan shows `Exchange` at each wide step. Hook: "and the shuffle files are why executor loss mid-job is expensive."

::: try
**2. Size it.** A cluster has 20 nodes with 32 cores and 128 GB each. Give your executor layout using the method in this section, and state what you would check after the first run.
:::

?? A solution to 2
Reserve 1 core and 8 GB per node: 31 cores and 120 GB. At 5 cores per executor, 6 executors per node (30 cores) with about 20 GB each. Subtract about 10 percent overhead: a heap of about 18 GB. That is 120 executors, minus one for the driver or application master. After the first run, check GC time as a share of task time, spill per task, and the task duration distribution; if spill or GC is high, reduce cores per executor or raise memory.

::: try
**3. Diagnose.** A join of a 2 TB table with a 50 GB table has one task running for 2 hours while the median is 3 minutes. Give your investigation and fixes in order.
:::

?? A solution to 3
Confirm skew in the stage page (max against median, shuffle read per task). Find the hot key with a `groupBy(key).count()`; if it is null or a placeholder, filter or route it separately. Check that AQE skew join is enabled and that the partition passes the 5 times median and 256 MB thresholds; lower them if justified. Broadcast the 50 GB side only if it shrinks enough after filtering. Otherwise salt the hot key, replicating the other side for it, and re-measure max against median.

::: try
**4. Design.** Your company has 40 teams sharing one Kubernetes cluster for Spark. Outline a platform design in the five-step frame, including cost attribution and a failure mode.
:::

?? A solution to 4
Requirements: tenants, SLAs, data sensitivity, budget. Constraints: shared disks and network. Design: namespace per team with resource quotas and priority classes, dynamic allocation with per-team executor caps, catalog-based access control, and mandatory tags on every application. Failure modes: noisy neighbours and shuffle files filling node disks, mitigated by local disk quotas and timeouts. Cost: join executor-hours to tags and report per team monthly. Operate: shared logging and metrics, alerts on quota exhaustion, and a game day for node loss.

### What comes next

Streaming and Kafka have their own question types, such as exactly-once, watermarks and consumer groups, and are covered in [Streaming and Kafka question bank](#qstream). Rehearse that bank with the same frame (claim, mechanism, trade-off, evidence) and the same habit of naming the evidence you would read in the UI.
