This section is for you if you have a date in mind for a senior Data Engineer interview and need an order of attack. It assumes nothing about what you already know; it only assumes that you have used Spark or Kafka in some form and that you can spare roughly two hours on a weekday and four or five hours on a weekend day. It does not teach any Spark or Kafka itself. It tells you which section to read in which week, what to do with it, and how to know you are done. It follows the interview part, ending with [Behavioural stories](#stories), because the plan schedules all of it; read it before you start anything else.

**What you will be able to do afterwards**

- Say, for every one of the 12 weeks, which sections of this guide to work through, which skill you must have at the end, and which habit runs alongside.
- Study with a fixed loop (read, run, explain aloud, check, log) instead of passive reading, and judge when a topic is genuinely learned.
- Set up a practice environment (Python, Java, local Spark, an optional single-node Kafka) in about ten minutes.
- Compress the plan to 4 or 6 weeks, or stretch it to 16, without dropping the parts that decide interviews.
- Run the interview-mode habits from week 6 onwards: two coding problems a day, one timed system design a week, one data model and one rehearsed story a week.

**The big picture**

Senior interviews at product companies test three things in different proportions: whether you understand how the engine works inside (Spark's scheduler, shuffle, memory, Kafka's log and replication), whether you can diagnose and fix a broken pipeline from symptoms, and whether you can design a whole system and talk about it clearly. The plan therefore moves from *how things work* (weeks 1 to 4), to *how things break and get fast* (weeks 5 to 7), to *the streaming half* (weeks 8 to 11), and ends with *performance under pressure* (week 12). Three recurring habits run across those blocks so that coding speed, design fluency and storytelling are warm by the time you sit the interview, not started in the last week.

[[fig:plan_timeline]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. Because this section is a plan, its topics are working methods and week-by-week routes rather than engine internals.

## How to study

Most people fail a preparation plan not because the plan is wrong but because the way of studying is passive: they read, nod and move on, and discover in the interview that they cannot reconstruct a mechanism from memory. This group fixes the method first. One topic explains how the guide is laid out and what "ready" means; the other sets up your environment and your weekly rhythm.

### How to use this guide and what "ready" means

::: plain
Think of learning to cook from a restaurant's recipe book. Reading the recipe once tells you what the dish is; only cooking it, tasting it and then describing it to a friend tells you whether you could do it again. This guide gives you both the recipe (the lesson) and the tasting notes (the checklist of everything an interviewer might ask), and the plan is the cooking schedule.
:::

Every section of the guide has up to two layers. The **lesson** at the top teaches the section as one connected story: what the thing is, how it works inside, what it looks like in code and in the Spark UI, and where people go wrong. Longer sections are built from topics, each with the same shape: plain words, an explanation, a **Go deeper** block (closed by default) with internals and interview angles, a **Check yourself** block, and resources. The **topic checklist** lists every individual point an interviewer can probe, with a one or two sentence note and links to the best resources for that group of topics.

Work through a section in this order:

1. Read the lesson once, slowly, with a Spark session open (local mode is enough). Run the code snippets and look at the plan or UI each time the lesson mentions it.
2. Answer the **Check yourself** and **Test yourself** questions at the end out loud before opening the answers.
3. Go through the topic checklist. Tick a topic only when you can explain it in your own words for about a minute, including *why* it works that way.
4. Open one or two of the linked resources for anything that still feels thin.

[[fig:plan_loop]]

The loop in the figure is deliberately small. Step 2 matters because Spark and Kafka are systems you can observe: a claim such as "this join adds an exchange" is far easier to remember after you have seen `Exchange hashpartitioning` in your own `explain()` output. Step 3 matters because explaining aloud is the closest rehearsal of the interview that you can do alone. If you stumble, you have found the gap while it is cheap to fix. Step 5 turns each stumble into a line in a notes file; reviewing that file at the start of the next session is the whole spaced-repetition system you need.

**What "ready" looks like.** Interviewers at large product companies rarely ask for definitions. They ask you to reason: *why* did this job get slower, *what* happens if this executor dies mid-shuffle, *how* would you make this pipeline exactly-once. You are ready for a topic when you can:

- explain the mechanism step by step, not just name it;
- say what you would see in `explain()`, the Spark UI, or Kafka metrics when it goes wrong;
- give the fix and the trade-off of that fix;
- relate it to a real situation you have handled or rehearsed.

A useful self-test is the "why chain". Pick any claim ("a sort-merge join shuffles both sides") and ask yourself why three times in a row ("why both sides", "why sort", "why not broadcast"). If you can answer the third why with a number or a mechanism, you are ready. If you can only answer with a rule of thumb, you know the *what* but not the *why*, and that is the gap interviewers find.

> **Tip:** Switch to Checklist view (top bar, or the drawer on a phone) the week before an interview. It hides all lessons and notes so you can test yourself on titles alone.

> **Pitfall:** Ticking a topic because you have *read* it. Reading creates a feeling of familiarity that is easy to mistake for recall. Only the aloud-without-notes test counts.

::: deeper
**Why explaining aloud works.** Recall practice (retrieving an answer from memory) strengthens long-term memory far more than re-reading, and it also tells you accurately what you do not know. Rereading does the opposite: the text is in front of you, so everything feels known. Explaining aloud adds a second benefit that is specific to interviews: you practise producing a linear, structured answer in real time, which is a different skill from understanding. A good answer shape for any internals question is *what it is, why it exists, how it works in three or four steps, what goes wrong, how I would tell*. You can use that skeleton on almost every topic in this guide.

**Depth levels.** Each topic in the sidebar carries a level. If you are short of time, do a first pass on Core and Advanced topics only and return to Expert topics (for example, the `ShuffleBlockFetcherIterator` details or the Kafka controller quorum internals) in the last two weeks. Expert questions are mostly asked at staff level and in follow-ups, where one confident, correct sentence of internals is worth more than a long hedge.

**What is not in the plan.** The plan does not ask you to read the Spark or Kafka source cover to cover. The `library` section lists books and series for that; use them as second-pass reading after the lesson in the same week, not as a replacement.

> **Interview:** "How do you prepare for a technical round?" A strong answer is concrete: "I split preparation into mechanism, diagnosis and design. For mechanism I can narrate the path from an action to a running task and from a produce request to a replicated record. For diagnosis I keep a notes file of failures with cause, evidence and fix, so I can answer from the Spark UI rather than from memory. For design I do a timed 45 minute design each week and review it against the framework: requirements, sizing, architecture, data model, failures, trade-offs." The point is that you name a *system*, not a number of hours.
:::

::: check
?? What is the difference between the lesson and the topic checklist in each section?
The lesson teaches the section as a connected explanation with diagrams and code; the checklist lists every individual point you could be asked about, with a short note and resources, so you can track what you have covered.

?? When should you tick a topic as learned?
When you can explain it for about a minute without notes, including why it works that way, what it looks like when it goes wrong, and how you would fix it.

?? Why is running the code part of the loop and not an optional extra?
Because both engines are observable. Seeing the plan node, the UI stage or the log line that a lesson describes turns a remembered sentence into something you recognise, which is exactly what you need when an interviewer describes symptoms.
:::

::: resources
- Book: [Learning Spark, 2nd ed. (free PDF)](https://pages.databricks.com/rs/094-YMS-629/images/LearningSpark2.0.pdf) · Databricks; the gentlest complete introduction, good for week 1
- Book: *Spark: The Definitive Guide* by Chambers and Zaharia · reference-style, useful for weeks 1 to 4
- Article: [Tech Interview Handbook: study plans](https://www.techinterviewhandbook.org/coding-interview-study-plan/) · how to schedule coding practice
- Repo: [Data Engineer Handbook](https://github.com/DataExpert-io/data-engineer-handbook) · free curated resources
- Docs: [Spark Web UI](https://spark.apache.org/docs/latest/web-ui.html) · the page you will open in every week
:::

### Your practice environment and weekly rhythm

::: plain
A runner needs shoes and a route before a training plan means anything. Your shoes are a Python environment with a local Spark and, from week 10, a small Kafka broker on your laptop. Your route is the weekly rhythm: a fixed pattern of short weekday sessions and longer weekend sessions, so that what you do on a Tuesday is never a decision.
:::

**Environment.** You need a recent Python (Spark 4.3 needs 3.11 or newer; this guide's examples are checked on 3.12) and Java 17, 21 or 25 for Spark 4.3. Spark runs on the JVM, and PySpark is a Python client for it, so both must be present:

```text
python -m venv .venv && source .venv/bin/activate
pip install "pyspark==4.3.*" pandas pyarrow
```

```python
from pyspark.sql import SparkSession, Window, functions as F
spark = (SparkSession.builder
         .master("local[4]")
         .config("spark.sql.shuffle.partitions", "8")
         .getOrCreate())
print(spark.version, spark.sparkContext.uiWebUrl)   # open the UI URL in a browser
```

Running this prints `4.3.0` and a UI address such as `http://192.168.1.5:4040`. Open that address: it is the Spark UI of your own session, and you will use it every week. `local[4]` runs the driver and four executor threads in one JVM, which is enough to see stages, tasks and shuffles. Setting `spark.sql.shuffle.partitions` to 8 keeps toy jobs from creating the default 200 tiny post-shuffle partitions.

For streaming and Kafka practice, run a single-node Kafka 4.x broker in KRaft mode (the official Docker image `apache/kafka` works) and add the Kafka connector package when starting Spark:

```text
pyspark --packages org.apache.spark:spark-sql-kafka-0-10_2.13:4.3.0
```

> **Pitfall:** If you have several Pythons installed, Spark may start its Python workers with a different one than your driver. The failure is explicit: `PYTHON_VERSION_MISMATCH: Python in worker has different version: 3.14 than that in driver: 3.12`. Set `PYSPARK_PYTHON` to the interpreter of your virtual environment. The [PySpark runtime](#pyruntime) section explains why workers are separate Python processes.

> **Tip:** Keep a notes file of every error you hit while practising, with its cause and fix. Those become your incident stories.

**Weekly rhythm.** The plan assumes about 2 hours on each weekday and 4 to 5 hours on each weekend day, about 19 hours a week and roughly 230 hours over 12 weeks. A weekday session has a fixed shape, shown below: 20 minutes of review from your notes file, 60 minutes of new material (read, run, explain), 30 minutes on one drill (a coding problem from week 2 onwards), and 10 minutes to log gaps. Saturday is for the hardest topic of the week and, from week 6, the timed design. Sunday is for a mock, a story rehearsal and a review of the week.

[[fig:plan_week]]

The week ends with a rule from the plan itself: **finish every week by explaining that week's topics out loud without notes.** If a topic does not survive that test, it carries over into the next week's review slot, and the next block starts anyway. Do not let one hard topic stall the whole plan; the review slot exists for that.

**Pacing.** If you have less time, keep the order but skip the **Expert** level topics on a first pass (use the level filter in the sidebar), then return to them. If you have an interview in under four weeks, prioritise in this order: Spark internals and tuning, failures, streaming exactly-once and watermarks, Kafka replication and consumer groups, then the interview part.

| Time to interview | What to keep | What to defer |
|---|---|---|
| 12 weeks or more | Everything, in order | Nothing |
| 6 to 8 weeks | Two sections a day on weekdays; all failure and incident drills | Expert topics, `library`, `mllib` |
| 4 weeks | Scheduler, shuffle, memory, joins, skew, Spark UI; watermarks and exactly-once; Kafka replication and consumers; question banks | Release history, engineering practice, Kafka Streams |
| Under 2 weeks | Question banks, gotchas, one design a day, mocks | New topics: only patch gaps found by mocks |

::: deeper
**Why Java and Python versions matter.** Spark 4.3 runs on Java 17, 21 or 25 (Spark 4.0 documented 17 and 21) and Python 3.11 or newer; the JVM and the Python workers are separate processes that exchange data over a socket, and PySpark checks that the driver and worker Python have the same minor version. That is why the mismatch error above is raised by the worker and not by your own code. Pinning `pyspark==4.3.*` in the virtual environment avoids a second class of problem, where an older Spark install on `PATH` is used by mistake: check `spark.version` in the first line of every session.

**What local mode can and cannot show.** Local mode shows the DAG, stages, tasks, shuffle files, spills (with tiny memory settings), query plans, adaptive execution and streaming progress. It cannot show network shuffle fetch failures, executor loss, YARN or Kubernetes scheduling, or data skew at real scale. For those, the lessons give you the UI screenshots and log lines to recognise, and the [deployment](#deploy) section covers the cluster managers. If you have access to a real cluster at work, spend one weekend of weeks 5 to 7 reading real event logs and the History Server; nothing teaches the Spark UI faster.

**Single-node Kafka versus a real cluster.** A one-broker KRaft setup is enough for producers, consumers, consumer groups, offsets, compaction and the Spark source and sink. It cannot show real replication, ISR shrink or leader election. For those, run three containers (three brokers also acting as controllers) for one weekend in week 10, kill one broker and watch the leader change. Do not skip this: "what happens when a broker dies" is one of the most common Kafka questions, and answering it from observation is far more convincing.

> **Interview:** "Tell me about your learning habits for a fast-moving ecosystem." A model answer: "I keep a small lab I can break on purpose: local Spark for plans and the UI, a three-broker Kafka for failure behaviour. When a new release lands, I read the release notes and the SPIP or KIP behind each headline feature, reproduce the behaviour in the lab and write down the one-line trade-off. That keeps me reasoning from mechanisms instead of from blog posts."
:::

::: check
?? Which parts should you prioritise with less than four weeks left?
Spark internals and tuning, failure diagnosis, streaming exactly-once and watermarks, Kafka replication and consumer groups, then the interview question banks and design practice.

?? Your PySpark job fails immediately with a Python version mismatch between worker and driver. What do you do?
Set `PYSPARK_PYTHON` (and `PYSPARK_DRIVER_PYTHON` if needed) to the same virtual-environment interpreter, so the driver and the worker processes have the same minor version.

?? What does a standard weekday session look like in this plan?
About 2 hours: 20 minutes review from the notes file, 60 minutes new material, 30 minutes on one drill, 10 minutes logging gaps.
:::

::: resources
- Docs: [PySpark quickstart (DataFrame)](https://spark.apache.org/docs/latest/api/python/getting_started/quickstart_df.html) · first session in local mode
- Docs: [PySpark installation](https://spark.apache.org/docs/latest/api/python/getting_started/install.html) · supported Python and Java versions
- Docs: [Apache Kafka quickstart](https://kafka.apache.org/quickstart) · single-node KRaft broker in minutes
- Docs: [Spark Web UI](https://spark.apache.org/docs/latest/web-ui.html) · tabs and metrics explained
- Article: [Tech Interview Handbook: study plans](https://www.techinterviewhandbook.org/coding-interview-study-plan/) · how to pace coding practice
:::

## The 12 weeks

The plan has four blocks. Each block ends with a skill you can test, not a page count, because the skill is what the interviewer sees. Links in the lists point to the sections of this guide; inside a week, take them in the order given, since each leans on the one before.

### Weeks 1 to 4: Spark foundations and internals

::: plain
Before you can fix an engine you must be able to draw it. These four weeks are about building the drawing: what the driver, executors and cluster manager do, how a query becomes a plan, and how the plan becomes tasks. Think of learning a car: first where the engine, gearbox and wheels are, then how to drive, then what happens when you press the pedal.
:::

**Week 1: foundations, architecture, RDDs, PySpark runtime.** Read [Distributed data processing fundamentals](#dist), [Spark architecture](#arch), [RDDs](#rdd) and [PySpark runtime](#pyruntime). The goal: draw the driver, executors and cluster manager from memory and explain what happens when you call an action. Run small jobs in `local[*]` mode and watch them in the Spark UI. By the end you should be able to explain lazy evaluation (transformations build a plan, an action runs it), the difference between narrow and wide dependencies, and why PySpark code runs partly in the JVM and partly in Python worker processes.

**Week 2: DataFrame API, types, joins, aggregations and windows.** Read [df](#df), [types](#types), [joins](#joins) and [agg](#agg). The goal: write any transformation without looking up syntax. Solve each practice problem twice, once with the DataFrame API and once in SQL, because interviews allow either and the translation between them is itself a skill. The daily coding habit starts this week. A typical first problem is "top 2 values per group", which is a window function:

```python
w = Window.partitionBy("k").orderBy(F.desc("v"))
df.withColumn("rn", F.row_number().over(w)).filter("rn <= 2")
```

On a toy frame with groups `a` (10, 30, 20) and `b` (5, 7) this keeps `a: 30, 20` and `b: 7, 5`. After you solve it, ask the follow-up an interviewer would ask: what does it cost? (A shuffle by `k` and a sort within each partition.)

**Week 3: Spark SQL, file formats and layout, UDFs and Arrow.** Read [sql](#sql), [io](#io) and [udf](#udf). The goal: explain why Parquet plus partition pruning is fast, and when a Python UDF is the wrong choice and what to use instead. The Parquet answer has three parts you should be able to say in a breath: columnar layout means only needed columns are read, row-group statistics let the reader skip chunks, and partition directories let the planner skip whole folders. The UDF answer is that a row-at-a-time Python UDF pays serialisation and a context switch per row, so you prefer built-in functions first, then Arrow-based pandas UDFs, and only then plain UDFs. For table formats, link out to the Data Engineering course on the [lakehouse](index.html#lakehouse).

**Week 4: execution model, Catalyst, Tungsten, AQE.** Read [sched](#sched), [catalyst](#catalyst), [tungsten](#tungsten) and [aqe](#aqe). The goal: read any `explain()` output and name every node. From now on, run `explain` on every query you write. A small plan you should be able to narrate:

```text
AdaptiveSparkPlan isFinalPlan=false
+- HashAggregate(keys=[k], functions=[sum(v)])
   +- Exchange hashpartitioning(k, 8), ENSURE_REQUIREMENTS
      +- HashAggregate(keys=[k], functions=[partial_sum(v)])
         +- LocalTableScan [k, v]
```

Read it bottom up: scan, partial aggregation inside each partition (cheap, no network), an `Exchange` that moves rows with the same key together, the final aggregation. `AdaptiveSparkPlan isFinalPlan=false` means adaptive query execution may still change the plan at run time. Being able to say this out loud is the week-4 test.

> **Pitfall:** Skipping week 1 because "I use Spark daily". Daily use teaches the API, not the architecture. Interviewers at this level ask about the architecture first, and week 1 is the fastest week to close that gap.

::: deeper
**Why the order is foundations first.** Every later topic is a consequence of three facts from weeks 1 to 4: data lives in partitions, wide operations cause a shuffle, and the optimiser rewrites your code before running it. Shuffle tuning, skew, join selection and caching are all applications of those facts. If a later section feels like a list of unrelated tricks, go back and check that the week 1 to 4 explanations hold in your head.

**Pairing reading with the library.** The [Internals reading library](#library) lists deeper books and series. A good pairing is to read the Catalyst chapter of a deep-dive book *after* your own `explain(True)` session in week 4, so that the book explains something you have already seen. Reading it before leads to memorising rule names.

**Time guidance.** Week 1 is usually quick for people who already use Spark and slow for people who have only used notebooks. Week 4 is the other way around: it is dense. Give it the Saturday session and one weekday more if needed, borrowing from week 3's UDF material, which has the most overlap with the week 2 API work.

> **Interview:** "Walk me through what happens when I call `df.groupBy('k').sum('v').show()`." A model answer: "The driver builds a logical plan from the DataFrame calls; nothing runs yet. `show()` is an action, so Catalyst analyses, optimises and picks a physical plan: a partial `HashAggregate`, an `Exchange` hash partitioned on `k`, a final `HashAggregate`. The DAG scheduler cuts the plan at the exchange into two stages. The first stage runs one task per input partition, aggregates locally and writes shuffle files; the second runs one task per shuffle partition, fetches its blocks, merges and returns rows to the driver, which prints the first 20." Then name the config that sets the second stage's task count, `spark.sql.shuffle.partitions`, and that AQE can coalesce it.
:::

::: check
?? What do you need to be able to do at the end of week 4?
Read any `explain()` output and name every node, and say where the shuffle boundary is and why.

?? Why do you solve each week 2 problem in both the DataFrame API and SQL?
Interviews accept either, both compile to the same plan, and being able to translate between them shows you understand the plan, not just syntax.

?? What are the three reasons Parquet with partition pruning is fast?
Columnar reads fetch only the needed columns, row-group statistics let readers skip data, and partition directories let the planner skip whole folders.
:::

::: resources
- Book: [Learning Spark, 2nd ed. (free PDF)](https://pages.databricks.com/rs/094-YMS-629/images/LearningSpark2.0.pdf) · Databricks; chapters 2 to 7 map to weeks 1 to 3
- Book: *Spark: The Definitive Guide* by Chambers and Zaharia · reference for weeks 1 to 4
- Docs: [RDD programming guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · week 1 reading
- Docs: [Spark SQL guide](https://spark.apache.org/docs/latest/sql-programming-guide.html) · weeks 2 and 3
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst paper for week 4
- Paper: [Resilient Distributed Datasets](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · the original RDD paper
:::

### Weeks 5 to 7: performance and failures

::: plain
Once you know how the engine is built, the interview moves to how it behaves under stress. These three weeks are the garage: the engine is running badly, and you have to find out why using only the dashboard (the Spark UI), the logs and what you know of the internals, then fix it and say what the fix costs.
:::

**Week 5: shuffle, memory, physical joins, partitioning and caching, Spark Connect, deployment, Spark Core and Spark SQL engine internals.** Read [shuffle](#shuffle), [memory](#memory), [joinphys](#joinphys), [partition](#partition), [connect](#connect), [deploy](#deploy), [core](#core) and [sqlengine](#sqlengine). This is the heaviest week in the plan, with eight sections; spread them across the weekdays and keep the weekend for the two hardest (shuffle and memory). The goal: explain the executor memory layout and the shuffle down to files on disk, choose a join strategy for any pair of table sizes, and narrate the class path from an action to a running task. Use the Internals reading library for second-pass reading.

For joins, the table you should reproduce from memory is the decision rule: broadcast hash join when one side is small enough to ship to every executor (the default threshold `spark.sql.autoBroadcastJoinThreshold` is 10 MB); shuffled hash join when one side is much smaller per partition and can be hashed in memory; sort-merge join for two large sides (the default for large equi-joins); broadcast nested loop or cartesian for non-equi conditions with no keys. Add what AQE can change at run time: it can turn a sort-merge join into a broadcast join once the real size is known, and split skewed partitions.

**Week 6: tuning methodology, skew, small files, query patterns, GC, storage optimization.** Read [method](#method), [skew](#skew), [smallfiles](#smallfiles), [querypat](#querypat), [gc](#gc), [pyperf](#pyperf) and [storageopt](#storageopt). Add [testing](#testing) and [codeorg](#codeorg) from Engineering practice as lighter weekday reading, because testing and code layout come up in senior rounds. The goal: have three real or rehearsed optimization stories with before and after numbers. A story needs five parts: the symptom, the evidence (a UI screenshot or a metric), the root cause, the change, and the measured result. "I added a salt and the longest task fell from 40 minutes to 4" is a story; "I tuned partitions" is not.

The weekly timed design starts this week. Use the design framework in the Interview part: requirements, sizing, architecture, data model, failures, trade-offs. At this stage the design may be mostly batch; streaming appears in later weeks.

**Week 7: Spark UI, profiling, every failure section and the incident drills.** Read [ui](#ui), [metrics](#metrics), [profiling](#profiling), then the Failures group in order: [oom](#oom), [shufflefail](#shufflefail), [errorsmisc](#errorsmisc), [dataerr](#dataerr), [resilience](#resilience), and finish with [incidents](#incidents). The goal: for each common error, say the cause, how you confirm it in the UI or logs, the immediate fix and the prevention. Make a one-page table with those four columns; it is the most re-read page of the whole preparation. For example, an `OutOfMemoryError: Java heap space` on an executor has several different causes (a skewed partition, a large broadcast, too many cores per executor, a collect on the driver) and the UI evidence differs for each: that distinction is what a senior answer contains.

> **Tip:** From week 5, do the first ten minutes of every session as "name the symptom, name the likely cause" on a card from your notes file. It trains the diagnosis reflex that incident questions test.

::: deeper
**Why week 5 is the hinge.** Weeks 6 and 7 are applications of week 5. Skew is "one shuffle partition much larger than the rest"; a small-files problem is "too many output partitions"; most executor OOMs are "a memory region ran out" (execution memory for sorts and aggregation, storage memory for caches, or overhead outside the heap). If any of those sentences is not clear, the week 6 and 7 material will feel like a bag of fixes. The fix is to re-read the shuffle and memory lessons, not to push on.

**A tuning method, not a list of knobs.** The `method` section's loop is the one to internalise: measure (find the slow stage and the slowest tasks), form a hypothesis from the UI evidence, change exactly one thing, measure again, and keep or revert. Interviewers listen for this loop; candidates who list configs without a measurement step sound junior. The official [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) page covers serialisation, memory tuning and the level of parallelism and is worth a full read once in week 6.

**Failure drills.** In week 7, practise with the incident drills in the `incidents` section as if you were on call: read the symptom, say out loud which UI tab you would open first, what you would expect to see, and the fix. Time yourself at five minutes per drill. The point is a fast, ordered first response: stage page for skew, executors tab for memory and GC, the stage failure message for fetch failures.

**Common ordering mistake.** People often read failures before performance because errors feel urgent. Do not: most failures are the extreme end of a performance problem (an OOM is the skew story with a harder ending), so the performance reading makes the failure reading short.

> **Interview:** "A job that took 20 minutes yesterday takes 3 hours today. What do you do?" A model answer: "First, what changed: input volume, data distribution, code, cluster load, a Spark or library version. Then the Spark UI: which stage is slow, and in that stage compare median and maximum task time. If a few tasks dominate, it is skew, so I check the key distribution and whether AQE skew handling is on. If all tasks are uniformly slower, I check input size, shuffle spill and GC time, and executor loss or retries. If the stage is fine but the job is slow, I look for gaps between jobs, a driver-side `collect`, or a slow listing of many small files. I change one thing at a time and record before and after numbers."
:::

::: check
?? What is the goal of week 5?
Explain executor memory and the shuffle down to files on disk, choose a join strategy for any pair of table sizes, and narrate the path from an action to a running task.

?? What five parts make an optimization story convincing?
Symptom, evidence, root cause, the change, and the measured result with before and after numbers.

?? How do you tell skew from a uniformly slow stage in the Spark UI?
Compare median and maximum task duration (and input or shuffle read size) in the stage's summary metrics: a large gap means skew; similar values mean the whole stage is slow for another reason.
:::

::: resources
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · official; serialisation, memory and parallelism
- Book: *High Performance Spark, 2nd ed.* by Karau and Polak · the best single book for weeks 5 and 6
- Docs: [Performance tuning (SQL)](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast, AQE and skew configs
- Docs: [Spark Web UI](https://spark.apache.org/docs/latest/web-ui.html) · week 7 reading
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · History Server and metrics
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · Jacek Laskowski; week 5 second-pass reading
:::

### Weeks 8 to 11: streaming and Kafka

::: plain
The second half of a data engineer's world is data that never stops arriving. Streaming is a conveyor belt instead of a warehouse: you cannot wait for all the boxes, so you must decide when a result is final, what to remember in between, and what happens if the belt stops mid-shift. Kafka is the belt itself.
:::

**Week 8: streaming fundamentals, event time and watermarks, stateful processing, state store.** Read [ssbasics](#ssbasics), [eventtime](#eventtime), [stateful](#stateful) and [statestore](#statestore). The goal: explain watermarks with a timeline drawing and say exactly when state is dropped. The drawing has three marks: the maximum event time seen so far, the watermark (that maximum minus the allowed lateness), and a window whose end is older than the watermark, which can be finalised and have its state removed. Late rows older than the watermark are dropped for aggregation. The data modeling and story habits start this week.

**Week 9: exactly-once, Real-Time Mode, operating streams, Declarative Pipelines and CDC.** Read [ft](#ft), [rtm](#rtm), [ssops](#ssops) and [sdp](#sdp). The goal: walk through a crash in the middle of a micro-batch and show why the output is still correct. The walk-through uses three ideas: offsets are written to the checkpoint *before* the batch runs (so a restart replays the same range), the source is replayable, and the sink is idempotent or transactional (so a replayed batch does not duplicate output). If you can narrate the crash at each of the three points (before the offset log, after it but before the commit, after the commit), you have the topic.

**Week 10: Kafka architecture, storage, replication and KRaft, producers and consumers.** Read [kbasics](#kbasics), [kstorage](#kstorage), [krepl](#krepl), [kprod](#kprod) and [kcons](#kcons). The goal: explain when Kafka can lose or duplicate data, using `acks`, the in-sync replica set (ISR), the high watermark and offset commits. The short form: with `acks=all` and `min.insync.replicas` of 2 on a replication factor of 3, an acknowledged write is on at least two replicas; with `acks=1` a leader crash right after acknowledging can lose it. Duplicates come from producer retries without idempotence and from consumers that process before they commit. Run the three-broker experiment this week.

**Week 11: Kafka transactions, ecosystem, operations, failures; Spark with Kafka pipelines.** Read [ktxn](#ktxn), [kstreams](#kstreams), [kops](#kops), [kfail](#kfail), [sparkkafka](#sparkkafka) and [pipelines](#pipelines). The goal: design a Kafka-to-lakehouse pipeline end to end, including dead letters, replay and monitoring. Draw it as five boxes (sources, Kafka topics, Spark Structured Streaming, lakehouse table, consumers) and annotate each arrow with its delivery guarantee and each box with its failure and recovery story. For the table side, link to the Data Engineering course on the [lakehouse](index.html#lakehouse).

> **Pitfall:** Treating streaming and Kafka as separate subjects. Interview questions cross the line constantly ("what happens to my Spark stream if a Kafka broker restarts", "how are Kafka offsets stored by Spark"). The week 11 pipeline design is where the two halves join; do not skip it if you run short on time in week 10.

::: deeper
**Streaming is the part most candidates under-prepare.** Many people have years of batch experience and only light streaming exposure, so streaming questions separate candidates quickly. That is why four weeks are given to it, and why the weekly system design should become streaming-flavoured from week 8: a clickstream pipeline, a fraud detector, a change-data-capture replication. Each exercises watermarks, state, exactly-once and Kafka together.

**Failure first.** In both Kafka weeks, study every mechanism by asking "what is the failure it protects against?" The ISR exists for a failed replica, the high watermark for a failed leader, idempotence for retries, transactions for a crash between a read and a write, the checkpoint for a failed driver. A mechanism you can tie to a failure is a mechanism you can explain.

**What changed recently.** Streaming and Kafka both moved in the Spark 4 and Kafka 4 era: Kafka runs on KRaft without ZooKeeper, and Spark added Real-Time Mode and declarative pipelines. The `kver` and `v4` sections list what each release introduced; read them in week 12 so version questions do not surprise you, but learn the mechanism first.

> **Interview:** "Is Spark Structured Streaming exactly-once?" A model answer: "End to end exactly-once is a property of the whole pipeline, not of one component. Structured Streaming gives you the building blocks: a replayable source with offsets, a write-ahead offset log and commit log in the checkpoint, deterministic batches, and an idempotent or transactional sink. If the sink is a table format with atomic commits, or I deduplicate on a key, a replayed batch produces the same result. With a non-idempotent sink such as a plain REST call it is at-least-once, and I would add an idempotency key."
:::

::: check
?? When is state dropped in a watermarked aggregation?
When the watermark (max event time seen minus the allowed lateness) passes the end of the window; the window is finalised and its state removed, and later rows for it are dropped.

?? Name the three conditions that make a stream restart after a crash correct.
A replayable source, the offset range recorded in the checkpoint before the batch runs, and an idempotent or transactional sink.

?? In what two ways can a Kafka pipeline duplicate records?
Producer retries without idempotence, and consumers that process a record but crash before committing its offset.
:::

::: resources
- Book: *Stream Processing with Apache Spark* by Maas and Garillot · weeks 8 and 9 background
- Book: *Kafka: The Definitive Guide, 2nd ed.* · weeks 10 and 11 core reading
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/structured-streaming-programming-guide.html) · weeks 8 and 9
- Docs: [Structured Streaming + Kafka integration](https://spark.apache.org/docs/latest/structured-streaming-kafka-integration.html) · week 11
- Docs: [Apache Kafka documentation](https://kafka.apache.org/documentation/) · design, operations and configs
- Book: [The Internals of Spark Structured Streaming](https://books.japila.pl/spark-structured-streaming-internals/) · Jacek Laskowski
:::

### Week 12 and ongoing: interview mode

::: plain
By week 12 you know the material; what is left is performing under time pressure. Think of a pianist in the last week: no new pieces, only full run-throughs with an audience. Everything that runs alongside the plan, the coding problems, the designs and the stories, is that rehearsal, started early so it feels ordinary on the day.
:::

**Week 12: release history, question banks, gotchas, mock interviews.** Read [v1v2](#v1v2), [v3](#v3), [v4](#v4) and [kver](#kver) for the release history, then work through [qspark](#qspark), [qstream](#qstream), [gotchas](#gotchas), [predict](#predict), [coding](#coding), [design](#design), [modeling](#modeling), [product](#product), [compare](#compare), [loops](#loops) and [stories](#stories). Optional if time allows: [mllib](#mllib) and [security](#security). The goal: answer every question in the Interview part in under two minutes each, then do at least three timed mocks. Two minutes is long enough to give mechanism, evidence and trade-off, and short enough that an interviewer can interrupt with a follow-up. Record yourself or use a friend; the first recording is always uncomfortable and always instructive.

**Daily from week 2: two SQL or PySpark coding problems.** Consistency beats cramming. Time yourself at 15 to 20 minutes per problem and always discuss the cost of your solution: how many shuffles, what scales with data size, what would break at 100 times the volume. Keep a log of the patterns (top-N per group, sessionisation, gaps and islands, running totals, deduplication by latest row) and re-solve the ones that took longer than 20 minutes after a week.

**Weekly from week 6: one full system design, timed at 45 minutes.** Use the design framework in the Interview part: requirements, sizing, architecture, data model, failures, trade-offs. Spend the first five minutes on requirements and numbers (events per second, bytes per event, retention, latency target) because sizing is what turns a diagram into an argument. Link out to the Data Engineering course for the surrounding material on [system design](index.html#design) and orchestration.

**Weekly from week 8: one data modeling problem and one behavioural story rehearsed.** Modeling and behavioural rounds are often what decides the offer, and both improve quickly with practice. Pick a modeling problem (an events fact table with slowly changing dimensions, say) and say your grain, keys and partitioning choice aloud. Pick one story from your notes file and tell it in the situation, task, action, result shape in under two minutes.

> **Tip:** Do mocks in the same format as the real thing: no notes, a timer, a whiteboard or a plain text editor, and the interviewer, even if it is a friend reading questions from the guide, allowed to interrupt.

::: deeper
**Why habits start early.** A skill like writing a window function under a timer is learned by repetition, and repetition needs weeks. Starting the coding habit in week 2, design in week 6 and modeling in week 8 means each habit gets ten, six and four weeks of practice. Starting them all in week 12 gets you one week of each, which is not enough for any of them.

**How to use mocks.** A mock is only useful if you review it. Afterwards write down three things: the question you answered worst, the point where you lost the thread, and one sentence you would say differently. Feed those into the next week's notes file. Three mocks in the last week with review are better than six without.

**Adapting the plan.** If you are interviewing for a streaming-heavy role, move one weekend from week 5 (the lighter parts of connect and deploy) into week 9. If the role is batch and warehouse-heavy, spend week 9 on the lighter side of exactly-once and give the time to more joins, windows and modeling. If the company runs Kafka heavily, double week 10's cluster experiment. A plan is a default, not a contract.

> **Interview:** "How would you design a pipeline that ingests 50,000 events per second from mobile apps into an analytics table with five minute freshness?" A model answer starts with requirements and sizing (say 1 KB per event is about 50 MB per second raw, roughly 4 TB a day before compression), then Kafka as the buffer with partitions sized for throughput and key choice for ordering, Spark Structured Streaming with a watermark and a trigger around a minute, writes to an Iceberg or Delta table with compaction, a dead-letter topic for malformed events, and monitoring of consumer lag, batch duration and state size. You close with trade-offs: cost against freshness, and exactly-once through idempotent table commits.
:::

::: check
?? What is the goal of week 12?
Answer every question in the Interview part in under two minutes, then complete at least three timed mocks and review each.

?? Why do the three habits (coding, design, modeling and stories) start before week 12?
Each is a skill built by repetition; starting early gives weeks of practice instead of days, so it feels routine in the interview.

?? What should you always discuss after solving a coding problem?
Its cost: the number of shuffles, what grows with data size, and what breaks at 100 times the volume.
:::

::: resources
- Article: [Tech Interview Handbook: study plans](https://www.techinterviewhandbook.org/coding-interview-study-plan/) · scheduling coding practice
- Repo: [Data Engineer Handbook](https://github.com/DataExpert-io/data-engineer-handbook) · free curated resources
- Docs: [Spark release notes](https://spark.apache.org/releases/) · for the week 12 release history
- Docs: [Kafka downloads and release notes](https://kafka.apache.org/downloads) · Kafka version history
- Course: [Data Engineering course: system design](index.html#design) · design framework and practice
:::

## Wrap-up

### Cheat sheet

| Week | Focus and the skill you need at the end |
|---|---|
| 1 | Architecture, RDDs, PySpark runtime: draw driver, executors, cluster manager; explain an action |
| 2 | DataFrame API, types, joins, aggregations, windows: write any transformation, in API and SQL |
| 3 | Spark SQL, file formats, UDFs and Arrow: Parquet pruning; when not to use a Python UDF |
| 4 | Scheduler, Catalyst, Tungsten, AQE: name every node in an `explain()` |
| 5 | Shuffle, memory, joins, partitioning, Connect, deployment, internals: memory layout, shuffle files, join choice |
| 6 | Tuning, skew, small files, GC, storage: three optimization stories with numbers |
| 7 | Spark UI, profiling, failures, incidents: cause, evidence, fix, prevention per error |
| 8 | Event time, watermarks, state: explain when state is dropped |
| 9 | Exactly-once, Real-Time Mode, operations, declarative pipelines: narrate a mid-batch crash |
| 10 | Kafka architecture, replication, KRaft, producers, consumers: when it loses or duplicates data |
| 11 | Transactions, operations, failures, Spark with Kafka: design Kafka to lakehouse end to end |
| 12 | Release history, question banks, mocks: every answer under two minutes, three timed mocks |
| Daily from week 2 | Two SQL or PySpark problems, 15 to 20 minutes each, cost discussed |
| Weekly from week 6 | One full system design in 45 minutes |
| Weekly from week 8 | One data model and one behavioural story rehearsed |
| Every topic | Read, run, explain aloud, check yourself, log gaps; tick only after a one minute explanation |

### Practice

::: try
**1. Fit the plan to your date.** You have an interview in 6 weeks and have used Spark for two years but Kafka only as a consumer. Write the week-by-week schedule you would follow and say what you defer.
:::

?? A solution to 1
Weeks 1 and 2: skim [Spark architecture](#arch) and the DataFrame sections only for gaps, spending the time on the scheduler, Catalyst and AQE (weeks 3 to 4 of the plan). Weeks 3 and 4: shuffle, memory, joins, skew, the Spark UI and the failure sections. Week 5: Structured Streaming (event time, state, exactly-once) with the first Kafka architecture reading. Week 6: Kafka replication, producers, consumers, transactions, then question banks and mocks. Defer release history, engineering practice, `mllib`, `library` and Expert-level topics. Keep two coding problems a day throughout and one timed design a week from week 3, because Kafka is your weak area and the design rounds will probe it.

::: try
**2. Run the first drill.** Using the setup from this section, solve "top 2 values per key" for a small DataFrame and print the physical plan of a simple aggregation. Say what each plan node does.
:::

?? A solution to 2

```python
df = spark.createDataFrame([("a",10),("a",30),("a",20),("b",5),("b",7)], ["k","v"])
w = Window.partitionBy("k").orderBy(F.desc("v"))
df.withColumn("rn", F.row_number().over(w)).filter("rn <= 2").show()
df.groupBy("k").sum("v").explain()
```

The window result keeps `a: 30, 20` and `b: 7, 5`. The plan shows a partial `HashAggregate`, an `Exchange hashpartitioning(k, 8)` and a final `HashAggregate`: local aggregation, the shuffle that groups equal keys, then the merge. With the session configured as above the exchange has 8 partitions (AQE may later coalesce them).

::: try
**3. Diagnose from symptoms.** A nightly job went from 20 minutes to 3 hours after a change in the source data. List the first four things you check, in order, and what each tells you.
:::

?? Answer to 3
1) What changed: input volume, distribution, code, cluster. 2) Spark UI jobs and stages: which stage is slow. 3) In that stage, median against maximum task time and input size: a large gap means skew, a uniform slowdown means volume or resources. 4) Executors tab and stage metrics for spill, GC time and executor loss or retries. Then change one thing, measure, and record before and after.

::: try
**4. Rehearse an answer.** Set a two-minute timer and explain aloud how a Spark streaming query recovers from a crash in the middle of a micro-batch. Check yourself against the three conditions in week 9.
:::

?? Answer to 4
Source offsets for the batch are written to the checkpoint offset log before processing. On restart, Spark reads the last planned batch, finds no commit entry for it and re-runs exactly that offset range from the replayable source. Because the sink is idempotent or transactional, the replay overwrites or deduplicates instead of duplicating, so the output equals a run without a crash. State is restored from the last committed state store version.

### What comes next

This plan told you where to go and in what order. The first stop in week 1 is [Distributed data processing fundamentals](#dist), which explains why data is split into partitions and what a cluster actually does, the ground everything else in this guide stands on.
