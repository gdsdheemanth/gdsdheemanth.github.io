This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How to use this guide

::: plain
Each section has two layers. The **lesson** at the top teaches the section as one connected story: what the thing is, how it works inside, what it looks like in code and in the Spark UI, and where people go wrong. The **topic checklist** below it lists every individual point an interviewer can probe, with a one or two sentence note and links to the best resources for that group of topics.
:::

Work through a section in this order:

1. Read the lesson once, slowly, with a Spark session open (local mode is enough). Run the code snippets and look at the plan or UI each time the lesson mentions it.
2. Answer the **Test yourself** questions at the end of the lesson out loud before opening the answers.
3. Go through the topic checklist. Tick a topic only when you can explain it in your own words for about a minute, including *why* it works that way.
4. Open one or two of the linked resources for anything that still feels thin.

> **Tip:** Switch to Checklist view (top bar, or the drawer on a phone) the week before an interview. It hides all lessons and notes so you can test yourself on titles alone.

### What "ready" looks like

Interviewers at large product companies rarely ask for definitions. They ask you to reason: *why* did this job get slower, *what* happens if this executor dies mid-shuffle, *how* would you make this pipeline exactly-once. You are ready for a topic when you can:

- explain the mechanism step by step, not just name it;
- say what you would see in `explain()`, the Spark UI, or Kafka metrics when it goes wrong;
- give the fix and the trade-off of that fix;
- relate it to a real situation you have handled or rehearsed.

### Setting up a practice environment

You need a Python 3.11+ environment with Java 17 or 21 for Spark 4.3:

```text
python -m venv .venv && source .venv/bin/activate
pip install "pyspark==4.3.*" pandas pyarrow
```

```python
from pyspark.sql import SparkSession, functions as F
spark = (SparkSession.builder
         .master("local[4]")
         .config("spark.sql.shuffle.partitions", "8")
         .getOrCreate())
print(spark.version, spark.sparkContext.uiWebUrl)   # open the UI URL in a browser
```

For streaming and Kafka practice, run a single-node Kafka 4.x broker in KRaft mode (the official Docker image `apache/kafka` works) and add the Kafka connector package when starting Spark:

```text
pyspark --packages org.apache.spark:spark-sql-kafka-0-10_2.13:4.3.0
```

> **Tip:** Keep a notes file of every error you hit while practising, with its cause and fix. Those become your incident stories.

### Pacing

The 12-week plan below assumes about 2 hours on weekdays and 4-5 hours at weekends. If you have less time, keep the order but skip the **Expert** level topics on a first pass (use the level filter in the sidebar), then return to them. If you have an interview in under four weeks, prioritise in this order: Spark internals and tuning, failures, streaming exactly-once and watermarks, Kafka replication and consumer groups, then the interview part.

### Check yourself

::: check
?? What is the difference between the lesson and the topic checklist in each section?
The lesson teaches the section as a connected explanation with diagrams and code; the checklist lists every individual point you could be asked about, with a short note and resources, so you can track what you have covered.

?? When should you tick a topic as learned?
When you can explain it for about a minute without notes, including why it works that way, what it looks like when it goes wrong, and how you would fix it.

?? Which parts should you prioritise with less than four weeks left?
Spark internals and tuning, failure diagnosis, streaming exactly-once and watermarks, Kafka replication and consumer groups, then the interview question banks and design practice.
:::

## Weeks 1 to 4: Spark foundations and internals

The essentials of this area, one topic at a time.

### Week 1: Foundations, architecture, RDDs, PySpark runtime

Goal: draw the driver, executors and cluster manager from memory and explain what happens when you call an action. Run small jobs in `local[*]` mode and watch them in the Spark UI.

### Week 2: DataFrame API, types, joins, aggregations and windows

Goal: write any transformation without looking up syntax. Solve each practice problem twice, once with the DataFrame API and once in SQL.

### Week 3: Spark SQL, file formats and layout, UDFs and Arrow

Goal: explain why Parquet plus partition pruning is fast, and when a Python UDF is the wrong choice and what to use instead.

### Week 4: Execution model, Catalyst, Tungsten, AQE

Goal: read any `explain()` output and name every node. From now on, run `explain` on every query you write.

## Weeks 5 to 7: performance and failures

The essentials of this area, one topic at a time.

### Week 5: Shuffle, memory, physical joins, partitioning and caching, Spark Connect, deployment, Spark Core and Spark SQL engine internals

Goal: explain the executor memory layout and the shuffle down to files on disk, choose a join strategy for any pair of table sizes, and narrate the class path from an action to a running task. Use the Internals reading library for second-pass reading.

### Week 6: Tuning methodology, skew, small files, query patterns, GC, storage optimization

Goal: have three real or rehearsed optimization stories with before and after numbers.

### Week 7: Spark UI, profiling, every failure section and the incident drills

Goal: for each common error, say the cause, how you confirm it in the UI or logs, the immediate fix and the prevention.

## Weeks 8 to 11: streaming and Kafka

The essentials of this area, one topic at a time.

### Week 8: Streaming fundamentals, event time and watermarks, stateful processing, state store

Goal: explain watermarks with a timeline drawing and say exactly when state is dropped.

### Week 9: Exactly-once, Real-Time Mode, operating streams, Declarative Pipelines and CDC

Goal: walk through a crash in the middle of a micro-batch and show why the output is still correct.

### Week 10: Kafka architecture, storage, replication and KRaft, producers and consumers

Goal: explain when Kafka can lose or duplicate data, using acks, ISR, the high watermark and offset commits.

### Week 11: Kafka transactions, ecosystem, operations, failures; Spark with Kafka pipelines

Goal: design a Kafka-to-lakehouse pipeline end to end, including dead letters, replay and monitoring.

## Week 12 and ongoing: interview mode

The essentials of this area, one topic at a time.

### Week 12: Release history, question banks, gotchas, mock interviews

Goal: answer every question in the Interview part in under two minutes each, then do at least three timed mocks.

### Daily from week 2: two SQL or PySpark coding problems

Consistency beats cramming. Time yourself at 15 to 20 minutes per problem and always discuss the cost of your solution.

### Weekly from week 6: one full system design, timed at 45 minutes

Use the design framework in the Interview part: requirements, sizing, architecture, data model, failures, trade-offs.

### Weekly from week 8: one data modeling problem and one behavioural story rehearsed

Modeling and behavioural rounds are often what decides the offer, and both improve quickly with practice.
