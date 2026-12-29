This section is for engineers who can already tune Spark jobs and now face the interview format where the interviewer shows five lines of PySpark and asks: how many jobs, how many stages, how many tasks, what does the plan look like, what does it print, or does it fail? You cannot run the code, so you have to reason from rules. It assumes the sections that teach those rules: [Execution model and scheduling](#sched), [Catalyst and the optimizer](#catalyst), [Adaptive query execution](#aqe), [Physical join strategies](#joinphys) and [Reading the Spark UI](#ui). It does not re-teach them. It turns them into a procedure and checks every answer against a real run.

**What you will be able to do afterwards**

- Count the jobs, stages and tasks of a short program, including the hidden jobs that schema inference, sorting, `pivot` and broadcasts add.
- Predict the number of scan tasks, shuffle tasks and output files from file sizes and a few settings.
- Read an `explain()` plan bottom-up: find every Exchange, name the join strategy, spot pushed filters, an Expand node and the AQE wrappers.
- Predict the output of queries involving nulls, `NOT IN`, joins on null keys and window functions with ties.
- Predict which statements fail, with which error class, and whether the failure happens when the query is defined or when it runs.
- Give the answer in a fixed order, with the assumption stated, so that a wrong guess on one detail does not sink the whole answer.

**The mental model.** A question of this kind has three layers, and each layer has a short rule. The **work layer**: a job per action (plus hidden ones), a stage per Exchange plus one, a task per partition of the stage. The **plan layer**: the optimizer rewrites your code, so the plan you predict is the optimized one, read from the leaves up. The **value layer**: three-valued logic, ties in windows, and ANSI mode decide the output and the errors. A candidate who answers in that order, and says which settings the answer assumes, sounds like someone who has watched the UI many times.

[[fig:predict_counting]]

Every example below was run on PySpark 4.3.0 in `local[4]` mode with `spark.sql.shuffle.partitions=8`, `spark.sql.adaptive.enabled=false` unless AQE is the subject, and the UI disabled; the job, stage and task counts were read from the status tracker, so the numbers are reproducible. Counts on a real cluster change with the file layout and the number of cores, and the text says where. Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Counting the work

The first group is arithmetic. Jobs, stages and tasks follow from a handful of rules, and the rules fit on an index card. The skill is knowing the exceptions: the jobs nobody wrote, the stage that disappears, the task count that depends on file packing.

### Jobs, stages and tasks

::: plain
Think of a restaurant kitchen. Each order (action) is a **job**. A job is cut into **stages** at the points where the cooks must hand over everything and wait for a full tray before the next step (a shuffle). Inside a stage, every cook (task) does the same step on their own slice of the ingredients. Counting is easy once you know where the hand-overs are, and where the kitchen quietly sends someone to taste a sample before cooking starts.
:::

**The rules.**

| Unit | Rule | Common exceptions |
|---|---|---|
| Job | One per action (`count`, `collect`, `show`, `take`, `write`, `toPandas`, `foreach`) | Hidden jobs for schema inference, range sampling, `pivot`, broadcast builds; AQE splits a query into several jobs |
| Stage | One per Exchange in the plan, plus the final stage | Skipped stages when a shuffle output is reused; a single-partition input needs no Exchange |
| Task | One per partition of the stage | Scan tasks depend on file packing; post-shuffle tasks equal `spark.sql.shuffle.partitions` unless AQE coalesces them |

A **narrow** operation (`select`, `filter`, `withColumn`, `union`, `coalesce`) stays inside the current stage. A **wide** one (`groupBy`, `join` without broadcast, `distinct`, `repartition`, `orderBy`, window with `partitionBy`) adds an Exchange. The full story of how the scheduler cuts the graph is in [Execution model and scheduling](#sched).

**Worked example 1: schema inference.** A CSV folder with four files, a filter, a group, a sort and `show(3)`:

```python
df = spark.read.option("header", True).option("inferSchema", True).csv("/data/csv")
out = (df.filter("country = 'IN'").groupBy("city")
         .agg(F.sum("amount").alias("s")).orderBy(F.desc("s")))
out.show(3)
# 3 jobs: (1 stage, 1 task) (1 stage, 4 tasks) (2 stages: 4 tasks, 8 tasks)
```

The answer is **3 jobs, 4 stages, 17 tasks**. Job 0 reads the first line of the files (one task), job 1 scans every file to infer the types (one task per file), and job 2 is the query. The query has one Exchange (the `groupBy`), so two stages: scan plus partial aggregate with 4 tasks, final aggregate plus top-N with 8 tasks. With an explicit schema (`.schema("city int, amount int, country string")`) only the query job is left: **1 job, 2 stages, 12 tasks**. Reading CSV without a schema, even without `inferSchema`, still launches the one-task job (2 jobs for a `count()`), because the column names must come from somewhere. The sort adds **no** sampling job here: `orderBy` followed by `show(3)` is planned as a top-N (`TakeOrderedAndProject`), which keeps the best three rows per partition and merges them on the driver, so no range partitioning is needed.

**The hidden jobs, as observed on 4.3.0:**

| Code | Jobs | What each job was |
|---|---|---|
| `spark.read.parquet(p).count()` | 2 | 1 task reading the file footers for the schema; then 4 scan tasks plus 1 final task |
| `read.parquet(p).orderBy("amount").collect()` | 3 | footer job; **range-sampling job** (4 tasks); the sort (4 tasks, then 8 tasks) |
| `read.parquet(p).orderBy("amount").limit(5).collect()` | 2 | footer job; one stage of 4 tasks (top-N per partition) |
| `groupBy("city").pivot("country").sum("amount")` | 3 | footer job; **distinct-values job** (4, 8 and 1 tasks); the pivot itself (4, 8 and 8 tasks) |
| `groupBy("city").pivot("country", ["IN","US"]).sum("amount")` | 2 | footer job; the pivot, with no discovery job |

> **Tip:** Two quick tells in a code sample. A global `orderBy` that is **not** followed by `limit` or `show` costs a sampling job plus a full shuffle. A `pivot` without a value list costs a job that runs a distinct over the whole input. Pass the list.

**Worked example 2: the stage that vanished.** `read.parquet(p).coalesce(1).groupBy("city").count().collect()` ran as one job with **one stage and one task**. The `groupBy` normally needs an Exchange `hashpartitioning(city)`, but a single partition already satisfies every clustering requirement, so the planner inserts nothing. The price is that the whole scan now runs in one task. Compare `repartition(3).groupBy(...)`: three stages of 4, 3 and 8 tasks. The same effect explains why `coalesce(1)` before an expensive step is a classic performance trap: it drags the work above it into one task, while `repartition(1)` adds an Exchange and keeps the upstream parallel.

**Scan tasks.** The scan stage gets one task per **file partition**. Spark computes a target split size and packs files into partitions up to it: `maxSplitBytes = min(maxPartitionBytes, max(openCostInBytes, totalBytes / minPartitionNum))`, where `totalBytes` is the sum of every file size plus `openCostInBytes` per file,

with `spark.sql.files.maxPartitionBytes` = 128 MiB, `spark.sql.files.openCostInBytes` = 4 MiB, and `minPartitionNum` defaulting to the cluster's default parallelism. Four Parquet files of about 15 KB each gave **4 tasks** in `local[4]`: the charge of 4 MiB per file, divided over 4 slots, gave a target barely above one file. Setting `spark.sql.files.minPartitionNum=1` gave **1 task** (target 16 MiB, all four files packed). On a production cluster with hundreds of cores and big files the 128 MiB cap wins, and the quick estimate is total input divided by 128 MiB, rounded up per file for splittable formats. Gzip files and other unsplittable files are one task each whatever their size.

**Post-shuffle tasks.** After an Exchange the stage has `spark.sql.shuffle.partitions` tasks (default 200; 8 here), or the number given to `repartition(n)`. With AQE on, `AQEShuffleRead coalesced` merges small shuffle partitions toward `spark.sql.adaptive.advisoryPartitionSizeInBytes` (64 MiB by default), so a tiny aggregate that would have 8 tasks ran its final stage in **1 task**. Details are in [Adaptive query execution](#aqe).

**Output files.** A write produces one file per task that holds at least one row, and with `partitionBy` one per task per distinct partition value that task holds. On 4.3.0, data with 3 distinct values of `d`: `repartition(4).write.partitionBy("d")` produced **12 files** (4 tasks times 3 values), `repartition(4, "d")` produced **3**, and `coalesce(1)` produced **3**. With 200 tasks and 30 dates the worst case is 6,000 files, which is how small-file problems start (see [Small files and compaction](#smallfiles)).

> **Pitfall:** Do not answer "200" for the number of tasks after every shuffle. If AQE is on, say "up to 200, coalesced to far fewer for small data". If the interviewer states the data is small, the honest answer is a handful.

::: deeper
**Where the counts come from in the source.** `DAGScheduler.handleJobSubmitted` builds a `ResultStage` and calls `getMissingParentStages`, which walks the RDD dependencies and creates one `ShuffleMapStage` per `ShuffleDependency`. That is why "Exchanges plus one" works: each `ShuffleExchangeExec` creates one shuffle dependency. The number of tasks of a stage is the number of partitions of its last RDD. Skipped stages happen when a `ShuffleMapStage` already has all its map outputs registered (an earlier job in the same application ran it, or an AQE query stage completed), so the stage appears in the UI with its tasks greyed out.

**Why AQE multiplies jobs.** With AQE, `AdaptiveSparkPlanExec` materializes query stages one at a time: each `ShuffleQueryStage` or `BroadcastQueryStage` submits its own job, and the final result stage is a last job. A join query that is a single job with AQE off showed **5 jobs** with AQE on (two shuffle stages, the broadcast, a re-optimized shuffle and the result stage), most of them with stages marked skipped. A question that says "how many jobs" without stating AQE should be answered with the assumption spelled out: "one job per action when AQE is off; with AQE on, several, one per materialized query stage."

**Reading the numbers in the UI.** The Jobs tab lists every job with its stage and task counts, and the SQL tab groups the jobs of one query under one execution id; both are described in [Reading the Spark UI](#ui). Programmatically, `sc.setJobGroup(...)` followed by `sc.statusTracker().getJobIdsForGroup(...)` and `getStageInfo(id).numTasks` gives the same numbers, which is how the counts in this section were produced.

> **Interview:** "How many jobs does `spark.read.option('inferSchema', True).csv(p).filter(...).count()` run?" Model answer: "Two or three, depending on the version and header. One cheap job reads the first line, one scans all files to infer types, then the count itself. The count has a partial aggregate per scan task and a final aggregate in one task, so two stages. I would avoid `inferSchema` in production and pass a schema, which leaves exactly one job."
:::

::: check
?? A CSV read with a schema, a `filter` and a `groupBy().count().show()` on 4 files with 8 shuffle partitions and AQE off: jobs, stages, tasks?
1 job, 2 stages, 4 + 8 = 12 tasks. There is no schema job and the filter is narrow.

?? Why can `coalesce(1).groupBy(...)` run with no Exchange?
One partition already satisfies the clustering the aggregate needs, so the planner adds no shuffle, but the whole upstream stage now runs in one task.

?? How many files does `repartition(4).write.partitionBy("d")` write for 3 values of `d`?
Up to 4 x 3 = 12, because every task can hold every value. `repartition(4, "d")` gives 3.
:::

::: resources
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · the Jobs, Stages and SQL tabs where every count in this topic is visible
- Docs: [Performance tuning: file partitioning settings](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · maxPartitionBytes, openCostInBytes, minPartitionNum, shuffle partitions
- Repo: [FilePartition.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/datasources/FilePartition.scala) · the maxSplitBytes formula and the packing of files
- Repo: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · stage creation from shuffle dependencies
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · physical operators and AQE query stages
:::

### Reading explain() plans

::: plain
An `explain()` plan is the kitchen's prep list, printed with the last step on top. You read it from the bottom, where the raw ingredients are scanned, up to the top, where the finished dish leaves. Every time the list says "Exchange", all the cooks put their results on one big table and sort them into new trays: that is the expensive hand-over, and also the place where one stage ends and the next begins.
:::

**How to read one.** Start at the leaves (`FileScan`), follow the indentation upward, and mark three things: every `Exchange` (a shuffle, so a stage boundary), every `BroadcastExchange` (a small side collected and shipped, so a separate job), and the join node (its name is the strategy). The `*(n)` prefix is the whole-stage code generation id and is **not** the stage number: `*(1)` and `*(2)` can belong to the same stage or to different ones, and a node without the star, such as `Exchange` or `Sort` before a merge join, runs outside generated code. Plans print leaves last in the text but data flows from the leaves upward.

**Worked example 3: sort-merge join.** `big` has 100,000 rows with a key `k`, `small` has 1,000; the default broadcast threshold is disabled (`spark.sql.autoBroadcastJoinThreshold=-1`) and AQE is off:

```text
HashAggregate(keys=[v], functions=[count(1)])
+- Exchange hashpartitioning(v, 8)
   +- HashAggregate(keys=[v], functions=[partial_count(1)])
      +- SortMergeJoin [k], [k], Inner
         :- Sort [k ASC NULLS FIRST]
         :  +- Exchange hashpartitioning(k, 8)
         :     +- Filter isnotnull(k) ... FileScan parquet [k]
         +- Sort [k ASC NULLS FIRST]
            +- Exchange hashpartitioning(k, 8)
               +- Filter isnotnull(k) ... FileScan parquet [k,v]
```

Three Exchanges give **4 stages**: the two scans (4 tasks each) and the two shuffle-read stages (8 tasks each). Observed stage sizes were 4, 4, 8 and 8 tasks in one job. The inferred `isnotnull(k)` filters are free and are added because an equi-join can never match a null key. With the default threshold of 10 MiB restored, the same query became `BroadcastHashJoin ... BuildRight` with a `BroadcastExchange` over the small scan: the main job has **2 stages** (4 tasks, then 8 for the final aggregate) plus a separate broadcast job of 4 tasks, and the sort and both join-side Exchanges are gone.

**Predicting the join strategy.** Apply the rules of [Physical join strategies](#joinphys) in order:

| Condition | Strategy |
|---|---|
| Hint `broadcast`, `merge`, `shuffle_hash` or `shuffle_replicate_nl` on a side | The hint, if the join type allows it |
| Equi-join and one side estimated under 10 MiB (`spark.sql.autoBroadcastJoinThreshold`) and allowed as build side | `BroadcastHashJoin` |
| Equi-join, otherwise | `SortMergeJoin` (both sides shuffled and sorted) |
| No equality condition, one side small | `BroadcastNestedLoopJoin` |
| No equality condition, both big | `CartesianProduct` (inner only) or a nested loop that may be very slow |

> **Pitfall:** A hint on the wrong side is ignored, not an error. In a right outer join the right side is the preserved side and cannot be the build side, so `big.join(broadcast(small), "k", "right")` printed `RightOuter, BuildLeft`: Spark broadcast the **big** table because it was also under the threshold. The mirrored `left` join with the hint on the right side printed `BuildRight`, as expected. In an interview, check which side the join type lets you build.

**AQE nodes.** With AQE on, the plan printed before execution has `AdaptiveSparkPlan isFinalPlan=false` and shows the static choice; after the query has run it shows a **Final Plan** and the **Initial Plan**. Take a join where the static planner cannot broadcast (`autoBroadcastJoinThreshold=-1`), a filter shrinks one side, and `spark.sql.adaptive.autoBroadcastJoinThreshold=10k`:

```text
AdaptiveSparkPlan isFinalPlan=true
+- == Final Plan ==
   ResultQueryStage 4
   +- HashAggregate(keys=[v], functions=[count(1)])
      +- AQEShuffleRead coalesced
         +- ShuffleQueryStage 3
            +- Exchange hashpartitioning(v, 8)
               +- ... BroadcastHashJoin [k], [k], Inner, BuildRight
                  :- AQEShuffleRead local
                  :  +- ShuffleQueryStage 0   (Exchange on k, big side)
                  +- BroadcastQueryStage 2
                     +- BroadcastExchange ... +- ShuffleQueryStage 1
+- == Initial Plan ==   (SortMergeJoin with two Exchanges)
```

Read the wrappers like this. A `ShuffleQueryStage` or `BroadcastQueryStage` is a materialized stage whose real size is known. `AQEShuffleRead coalesced` merges small reducer partitions (the final aggregate ran in **1 task**, not 8). `AQEShuffleRead local` reads the shuffle files written on the same node, with no network, which is what lets AQE turn a sort-merge join into a broadcast join *after* the big side was already shuffled. The shuffle for the big side still ran: AQE saves the sort and the second shuffle, not the first. See [Adaptive query execution](#aqe) for skew-join splitting (`skew=true` on the join node) and the other rules.

**Pushed filters.** On a Parquet scan, `PushedFilters` lists the predicates handed to the reader for row-group skipping. The `Filter` node above the scan stays in the plan because pushdown is an optimization, not a guarantee. Observed on 4.3.0:

| Predicate on `amount` / `country` | `PushedFilters` |
|---|---|
| `amount > 50` | `IsNotNull(amount), GreaterThan(amount,50)` |
| `country like 'I%'` | `IsNotNull(country), StringStartsWith(country,I)` |
| `country = 'IN' or amount > 50` | `Or(EqualTo(country,IN),GreaterThan(amount,50))` |
| `amount + 1 > 50` | `IsNotNull(amount)` only: arithmetic on the column blocks the pushdown |
| `cast(amount as string) = '50'` | `IsNotNull(amount)` only: the cast blocks it |
| Python UDF in the filter | `PushedFilters: []`, a `BatchEvalPython` node below the `Filter` |

Rewrite the predicate so the bare column is on one side (`amount > 49`) to get the pushdown back. Partition columns work differently: they show under `PartitionFilters` and skip whole directories.

**Expand.** `groupBy("city").agg(countDistinct("amount"), countDistinct("country"), countDistinct(amount % 7))` printed an `Expand` with three projections tagged `gid` 1, 2 and 3, a first Exchange on `(city, amount, country, ..., gid)`, a de-duplicating aggregate, then a second Exchange on `city`. Each input row is copied once per distinct column, so the data entering the first shuffle is about **three times** the input, and the job has **3 stages**. Two distinct columns gave two projections. A rule of thumb for the interview: *k* different distinct aggregates on different columns multiply the shuffled rows by *k*; `approx_count_distinct` is a single ordinary aggregate and avoids the rewrite.

::: deeper
**Removing a shuffle and proving it.** A join output is already hash-partitioned by the join keys, so a following `groupBy` on the **same keys** needs no new Exchange: `big.join(small, "k").groupBy("k").count()` has two Exchanges (the two join inputs) and no third, while `groupBy("v")` has three. A broadcast join removes the join-side Exchanges altogether, and a bucketed table joined on its bucket column removes them without any broadcast (see [Physical join strategies](#joinphys)). The proof is `df.explain()` before and after, counting the lines that start with `Exchange`.

**The 1 GB broadcast.** The build side is collected to the **driver**, turned into a `HashedRelation` and shipped as a broadcast variable, so the cost is paid twice: driver memory while building, and a full copy in **every executor** that runs a join task. A 1 GB Parquet table is several GB as hashed rows, because columnar compression is lost and each row carries hash-table overhead. The relevant guards are `spark.sql.broadcastTimeout` (300 seconds) and the driver and executor memory sizes; Spark refuses to build a broadcast relation of 8 GB or more (the default of `spark.sql.maxBroadcastTableSize`, configurable since 4.1.0; a fixed limit before that). The right answer to "broadcast a 1 GB table?" is "no, check the executor memory first, and raise the threshold only for tables that fit with margin".

**Estimates can be wrong.** The 10 MiB comparison uses the optimizer's *estimated* size (file size on disk for a scan, statistics when `ANALYZE TABLE` ran, a guess after a join or UDF). A table that is 30 MB of compressed Parquet can be a few hundred MB uncompressed, and a filtered side can be tiny while the estimate still says large. This is exactly the gap AQE closes, because it uses real shuffle sizes. The details of statistics and cost are in [Catalyst optimizer and query planning](#catalyst).

> **Interview:** "A 2 TB table joins a 30 MB table. What strategy and how many stages?" Model answer: "Statically the 30 MB side is over the 10 MiB threshold, so a sort-merge join with both sides shuffled. With AQE the small side's shuffle shows its real size and AQE can switch to a broadcast join with local shuffle reads, but the big table has often been shuffled by then. I would hint `broadcast` on the small side, which gives one broadcast job plus a scan-join-partial-aggregate stage and a final stage: two stages in the main job, instead of four."
:::

::: check
?? Which node in a plan marks a stage boundary, and which marks a separate small job?
`Exchange` marks a stage boundary (a shuffle). `BroadcastExchange` is a separate job that collects the small side and ships it.

?? A filter `amount + 1 > 50` on a Parquet scan: is it in `PushedFilters`?
No, only `IsNotNull(amount)` is. Rewrite it as `amount > 49` to push it down.

?? How many Exchanges does `groupBy("k")` after an inner join on `k` add?
None. The join output is already hash-partitioned by `k`, so the aggregate reuses it.
:::

::: resources
- Docs: [EXPLAIN](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-explain.html) · modes (`simple`, `extended`, `codegen`, `cost`, `formatted`) and how to print the plan
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast threshold, join hints, AQE settings
- Repo: [AdaptiveSparkPlanExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/AdaptiveSparkPlanExec.scala) · where query stages are created, re-optimized and wrapped
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst design behind the plan you read
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · every physical operator that appears in a plan
:::

## Predicting values and failures

The second group is about what comes out: rows, and exceptions. These questions look unfair because the code is short and the answer is "nothing" or "an error". They are fair once you remember that SQL has three truth values and that Spark 4 runs with ANSI mode on.

### Output with nulls, joins and windows

::: plain
A null is an unknown, like a blank on a form. Asking "is the blank equal to 5?" has no answer, so the clerk does not tick yes or no; the row is simply not selected. Most surprises come from forgetting that the clerk treats "unknown" as "not selected", and that an unknown inside a list poisons every question about the whole list.
:::

**The rule.** Any comparison with null (`=`, `!=`, `<`, `IN`, `NOT IN`) yields **null**, and `WHERE`, `JOIN ... ON` and `HAVING` keep a row only when the condition is **true**. So a null is dropped by both `v = 1` and `v != 1`. Aggregates other than `count(*)` skip nulls. The full table is in the Spark [null semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) page; the traps interviewers use are below. The values are from a run with `a(x) = {1, 2, 3}`, `b(y) = {1, NULL}`, `n(v) = {1, NULL, 3}`.

```python
spark.sql("select * from a where x not in (select y from b)")        # no rows
spark.sql("select * from a where not exists (select 1 from b where b.y = a.x)")  # 2 and 3
spark.sql("select * from a where x in (1, null)")                    # 1
spark.sql("select * from a where x not in (1, null)")                # no rows
l.join(r, "k").count(), l.join(r, "k", "full").count(), l.join(r, l.k.eqNullSafe(r.k)).count()  # 1, 3, 2
n.select(F.count("*"), F.count("v"), F.avg("v"), F.sum("v"))         # 3, 2, 2.0, 4
```

Reasoning, line by line. **`NOT IN` with a null in the list or subquery returns nothing**, because `x NOT IN (1, NULL)` means `x != 1 AND x != NULL`, and the second term is never true. `NOT EXISTS` has no such trap and returns 2 and 3; it is the safe rewrite. **Joins on null keys**: `l` and `r` each hold keys `1` and `NULL`. The inner join matches only `1`, so 1 row. The full outer join keeps the unmatched null row of each side, so 3 rows. `eqNullSafe` (SQL `<=>`) treats two nulls as equal, so 2 rows. **Aggregates**: `count(*)` counts rows (3), `count(v)` counts non-null values (2), `avg` divides 4 by 2 not by 3, and `sum` over only nulls returns **NULL**, not 0 (`count(v)` there is 0). `collect_list` skips nulls and returned `[1, 3]`. **Filters**: `v != 1` kept 1 row (the 3), `v = null` kept 0, and `NOT (v <=> 1)` kept 2. **Sorting**: ascending puts nulls first and descending puts them last by default (`NULLS FIRST` and `NULLS LAST` override it).

> **Pitfall:** `df.filter(col("v") != 1)` does not return "everything except 1": it drops the nulls too. Interviewers love the follow-up "how do you keep them?" Answer: `col("v").isNull() | (col("v") != 1)` or `~col("v").eqNullSafe(1)`.

**Windows with ties.** The three ranking functions differ only on ties, and the default frame trips people up. For one group with values 10, 20, 20, 30 ordered by `v`:

```python
o = Window.partitionBy("g").orderBy("v")
w.select("v", F.row_number().over(o), F.rank().over(o), F.dense_rank().over(o),
         F.sum("v").over(o), F.sum("v").over(o.rowsBetween(Window.unboundedPreceding, 0)))
# v  row_number rank dense_rank sum_default sum_rows
# 10     1       1     1         10          10
# 20     2       2     2         50          30
# 20     3       2     2         50          50
# 30     4       4     3         80          80
```

`row_number` breaks ties arbitrarily but uniquely (which of the two 20s gets 2 is not defined unless the order has a tiebreaker). `rank` gives both 2 and then skips to 4; `dense_rank` gives 2 and 2 and then 3. The default frame when an `orderBy` is present is `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, which includes all **peers** (rows with the same ordering value), so the running sum shows 50 on both 20s; with `ROWS` it is 30 then 50. `last("v")` over the default frame returns the current peer, not the group's last value; to get 30 on every row you need `rowsBetween(unboundedPreceding, unboundedFollowing)`, which gave 30 on all four rows. `lag("v")` gave NULL, 10, 20, 20.

**Windows and the plan.** A window with `partitionBy(g)` adds `Exchange hashpartitioning(g, 8)` and a `Sort` on `(g, v)`: one stage boundary, and every row of a group lands in one task, so one hot key means one slow task. A window with no `partitionBy` moves everything to a single partition and Spark logs a warning about it.

::: deeper
**Why the three-valued logic is not an accident.** The optimizer relies on it. `Filter isnotnull(k)` is inferred above an equi-join because a null key can never be equal to anything, and the rule `NullPropagation` folds expressions such as `null + 1` to null at planning time. For `eqNullSafe` Spark still plans a `SortMergeJoin`, but it rewrites the keys to `coalesce(k, 0)` and `isnull(k)` and adds no `isnotnull` filter, which is why null-key rows survive.

**Join output surprises.** A left outer join followed by a `WHERE` on a right-side column silently becomes an inner join, because the null-padded rows fail the predicate; the optimizer even rewrites it (`EliminateOuterJoin`). Put the predicate in the `ON` clause to keep the outer semantics. `union` is positional (it matches columns by position, not by name) and keeps duplicates; `unionByName` matches names. `distinct` and `groupBy` treat nulls as one equal group, in contrast with `=`.

**Non-determinism.** `row_number()` over a non-unique ordering, `first()` and `last()` after a shuffle, `monotonically_increasing_id()` and `rand()` give different answers across runs or retries. The safe interview answer for "what does this print?" with such a function is "an arbitrary but valid result; add a tiebreaker column to make it deterministic". The deeper cases are in [Trick and gotcha questions](#gotchas).

> **Interview:** "A table has some null `status` values. `df.filter(status != 'done').count()` returns 700 while `df.count() - df.filter(status == 'done').count()` returns 900. Explain." Model answer: "The difference of 200 is the number of null `status` rows. `!=` and `=` both evaluate to null on them, so neither filter keeps them, but the subtraction counts them as 'not done'. To keep them in the first query, use `status <=> 'done'` negated or add `OR status IS NULL`."
:::

::: check
?? `a` has 1, 2, 3 and `b` has 1 and NULL. What does `select * from a where x not in (select y from b)` return?
No rows, because `x != NULL` is never true. `NOT EXISTS` returns 2 and 3.

?? Values 10, 20, 20, 30 ordered ascending: what do `rank` and `dense_rank` return for the last row?
`rank` returns 4 and `dense_rank` returns 3.

?? A full outer join of two tables that each have one null key and one matching key: how many rows?
3: the match, plus the null row of each side. An inner join returns 1.
:::

::: resources
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · comparison, logical operators, aggregates, IN and EXISTS with nulls
- Docs: [Window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · frames, RANGE versus ROWS, peers
- Docs: [Functions: ranking and analytic](https://spark.apache.org/docs/latest/sql-ref-functions-builtin.html) · row_number, rank, dense_rank, lag, last
- Repo: [Optimizer.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/Optimizer.scala) · NullPropagation, EliminateOuterJoin and the other rules named here
- Docs: [Joins](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · join types, and how each treats unmatched and null keys
:::

### Predicting errors: ANSI mode and analysis errors

::: plain
There are two kinds of "no". One comes from the receptionist before the work starts: "we do not have a column called that" (an analysis error, raised the moment you write the line). The other comes from the kitchen halfway through service: "this ingredient is rotten" (a runtime error, raised only when a cook actually touches the bad row). Knowing which one an example gives, and when, is half of the answer.
:::

**Two phases, two moments.** Analysis resolves names and types, and an `AnalysisException` is raised while the DataFrame is being built, before any job exists. A runtime error comes from a task and appears only when an action runs, wrapped by the scheduler. In PySpark the runtime error reaches you as the specific exception class (for example `NumberFormatException`), with an **error class** in brackets such as `CAST_INVALID_INPUT` that you can read with `e.getCondition()` (`e.getErrorClass()` on older versions). Error classes are stable and documented, so quoting one in an interview is a strong signal.

**ANSI mode.** `spark.sql.ansi.enabled` is **true by default on 4.3.0**, so invalid operations raise errors instead of returning null or wrapping around. Observed with it on and off:

| Expression | ANSI on (default) | ANSI off |
|---|---|---|
| `cast('abc' as int)` | `CAST_INVALID_INPUT` (NumberFormatException) | NULL |
| `1/0` | `DIVIDE_BY_ZERO` (ArithmeticException) | NULL |
| `2147483647 + 1` | `ARITHMETIC_OVERFLOW` | -2147483648 (wraps) |
| `array(1,2)[5]` | `INVALID_ARRAY_INDEX` | NULL |
| `to_date('2026-13-45')` | `CAST_INVALID_INPUT` (DateTimeException) | NULL |
| `cast('9999999999' as int)` | `CAST_INVALID_INPUT` | not run |
| `cast(1e20 as decimal(10,2))` | `NUMERIC_VALUE_OUT_OF_RANGE.WITH_SUGGESTION` | not run |
| `map(1,2)[5]` | NULL (a missing map key is not an error) | not run |

The tolerant escape hatches are the `try_` functions: `try_cast('abc' as int)` returned NULL and `try_divide(1, 0)` returned NULL, and `try_add`, `try_subtract`, `try_multiply`, `try_avg` and `try_element_at` exist for the same purpose. The error message names the matching `try_` function, which is how you recognise the fix.

```python
d = spark.createDataFrame([("1",), ("abc",)], "s string")
x = d.withColumn("i", F.col("s").cast("int"))   # no error: nothing has run
x.collect()          # NumberFormatException [CAST_INVALID_INPUT] The value 'abc' ... malformed
d.select("nope")     # AnalysisException [UNRESOLVED_COLUMN.WITH_SUGGESTION] ... Did you mean `s`?
a.join(a, a.k == a.k).select("v")   # AnalysisException [AMBIGUOUS_REFERENCE] Reference `v` is ambiguous
```

Three details decide the answer. **Timing**: the `cast` line succeeds, because the plan is only a plan; the exception appears at `collect()`. `d.select("nope")` fails immediately and the error even suggests the right column. **Which row**: the failing task is the one that holds `abc`; the other tasks may finish first, and the job aborts only after the failed task has used its retries (`spark.task.maxFailures` is 4 on a cluster, so the logs show four attempts, while local mode stops after one). A question that asks "which rows are processed before the error?" has no deterministic answer. **A self-join with a shared lineage**: both sides of `a.join(a, ...)` produce the same attribute ids, so a bare column name after the join is ambiguous; alias each side (`a.alias("l")`, `a.alias("r")`) and refer to `l.v`.

> **Pitfall:** Turning ANSI off to make an error go away hides bad data. A job that used to return NULLs for bad casts now fails loudly on 4.x. The migration answer is `try_cast` where bad input is expected, and a quarantine of the rows that fail, not `spark.sql.ansi.enabled=false` (see [Data, schema and correctness errors](#dataerr)).

::: deeper
**Where the exceptions come from.** Runtime errors are raised by `QueryExecutionErrors` helpers (for example `invalidInputInCastToNumberError`), thrown from generated code inside a task, and re-wrapped by the driver. Classic PySpark shows the query context (the line in your code where the cast was written) in the message, which is `DataFrameQueryContext`; with SQL text it points into the statement. The full list of error classes with their SQLSTATE codes is in the official error-conditions page, and many carry a sub-class such as `.WITH_SUGGESTION`.

**What stays null even with ANSI on.** Reading a missing key with `map(1,2)[5]`, arithmetic with a null operand, and the `try_` functions still give null. Parsing an invalid date string errors (`to_date('2026-13-45')` above), which can break pipelines that relied on lenient parsing. Reading data with a schema mismatch is a different mechanism (the file reader's mode: `PERMISSIVE`, `DROPMALFORMED` or `FAILFAST`), covered in [Data, schema and correctness errors](#dataerr).

**Spark Connect.** In classic mode an unresolved column fails at the line that builds the DataFrame. With [Spark Connect](#connect) the client sends a plan and analysis happens on the server, so some analysis errors only surface at the first action or when the schema is requested. In an interview, say which client the example assumes.

> **Interview:** "After upgrading from 3.x to 4.x a job that did `cast(price as int)` on dirty strings now fails. What happened and what do you do?" Model answer: "ANSI mode became the default in 4.0, so an invalid cast raises `CAST_INVALID_INPUT` instead of returning NULL. I would not switch ANSI off. I would use `try_cast` where bad input is expected, route the rows where the result is NULL but the input was not to a rejects table, and keep the strict cast where bad input is a bug."
:::

::: check
?? `df.withColumn("i", col("s").cast("int"))` with a bad string: when does the error appear?
Not on that line: the plan is lazy. It appears at the first action that evaluates the cast, as `CAST_INVALID_INPUT`.

?? On 4.3.0, what does `select 2147483647 + 1` do, and what with ANSI off?
Raises `ARITHMETIC_OVERFLOW`. With ANSI off it wraps to -2147483648.

?? `spark.read.csv(p).select("nope")` : analysis or runtime error?
Analysis (`UNRESOLVED_COLUMN.WITH_SUGGESTION`), raised before any task runs, in classic mode at the `select`.
:::

::: resources
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · the switch, the behaviour table and the `try_` functions
- Docs: [Error conditions and SQLSTATE](https://spark.apache.org/docs/latest/sql-error-conditions.html) · every error class named in this topic
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · the 4.0 change of the ANSI default
- Repo: [QueryExecutionErrors.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/errors/QueryExecutionErrors.scala) · where runtime errors are built
- Docs: [CSV data source options](https://spark.apache.org/docs/latest/sql-data-sources-csv.html) · PERMISSIVE, DROPMALFORMED and FAILFAST read modes for bad records
:::

## Answering well

The last group is about delivery. The rules above are only worth marks if they come out in a clear order, with the assumptions named. A fixed method also protects you when one detail is wrong.

### A method for "what will this do?" questions

::: plain
A good navigator does not announce "turn left"; they say "from here, with the bridge open, take the second left". The condition matters. The same holds for Spark: the right answer to "how many tasks?" always starts with "assuming AQE is off and 200 shuffle partitions". Say the conditions, then count, then say how you would check.
:::

**The six steps.** Use them in this order every time; it takes under a minute for a short program.

1. **State the assumptions.** Spark version, AQE on or off, `spark.sql.shuffle.partitions`, broadcast threshold, cluster cores, file layout. If the interviewer gives none, state the defaults (AQE on since 3.2, 200 partitions, 10 MiB, 128 MiB splits).
2. **Mark the actions and the hidden jobs.** Underline every action. Add a job for schema inference, `orderBy` without a limit, `pivot` without values, and for each materialized query stage if AQE is on.
3. **Sketch the plan.** Write the operators in order and put a bar at every wide step. Decide the join strategy here, and say the build side.
4. **Count the stages.** Exchanges plus one per job; remove stages the plan makes unnecessary (single partition, broadcast), and note stages that a second action will skip.
5. **Count the tasks.** Scan stage by files and splits, shuffle stages by the partition setting or `repartition(n)`, then AQE coalescing.
6. **Predict the values and the failures.** Nulls, ties, ANSI. Say whether an error is an analysis error (immediate) or a runtime error (at the action).

Then **close with the check**: "I would confirm in the Jobs tab, with `explain()`, or with `getJobIdsForGroup` and `getStageInfo`." That sentence shows you know the numbers are observable, which is more convincing than certainty.

**Worked answer.** `df = spark.range(1_000_000, numPartitions=6).withColumn("k", F.col("id") % 10)`, then `agg = df.groupBy("k").count()`, then `agg.collect()` and `agg.count()`, with AQE off and 8 shuffle partitions.

```text
Assumptions: AQE off, shuffle.partitions = 8, local mode, no caching.
Actions: collect, count -> 2 jobs, no hidden jobs (range needs no schema inference).
agg.collect(): scan+partial agg (6 tasks) | Exchange(k) | final agg (8 tasks)  -> 1 job, 2 stages, 14 tasks
agg.count():   the same two stages again + Exchange(single) + count (1 task)   -> 1 job, 3 stages, 15 tasks
Nothing is cached, so the second job recomputes everything. Total 2 jobs, 5 stages, 29 tasks.
Check: Jobs tab. If AQE were on, the final stage would coalesce to 1 task.
```

That is exactly what the status tracker reported: the first job had stages of 6 and 8 tasks and the second 6, 8 and 1. The point to say aloud is the last line of the middle block: with no `cache()` every action replays the lineage.

**The wrong answers people give, and the fix.**

| Wrong answer | Why it sounds right | Fix |
|---|---|---|
| "One job per transformation" | Each line looks like work | Jobs come from actions; transformations are a plan |
| "200 tasks after every shuffle" | The default is 200 | Say 200 with AQE off, far fewer after coalescing, or the stated setting |
| "Stages = operations" | Each box in the plan looks like a stage | Stages = Exchanges plus one; `*(n)` is a codegen id |
| "The broadcast hint always works" | Hints are described as commands | A hint on the preserved side of an outer join is ignored |
| "Filter is always pushed down" | Predicates look simple | Casts and arithmetic on the column block it; UDFs always do |
| "`!= x` keeps everything but x" | Natural reading | Nulls are dropped as well |
| "ANSI off is the fix for the error" | The message mentions it | Use `try_cast`; the error is telling you about bad data |

> **Tip:** When you are unsure between two numbers, give the range and the reason: "4 or 5 tasks, depending on whether the two small files get packed into one split". Interviewers mark reasoning, not luck.

::: deeper
**Why the method survives follow-up changes.** Interviewers like to change one condition and ask again: "now AQE is on", "now the table is bucketed", "now it is a left join". Each change maps to one step of the method. AQE changes steps 2, 4 and 5 (more jobs, skipped stages, coalesced tasks). A bucketed table changes step 3 (no Exchange on the join keys) and so step 4. A different join type changes the build-side choice in step 3. If you only memorized a result you would have to start over; with the method you re-run one step.

**Cached data and skipped stages.** `cache()` followed by two actions: the first job runs the whole lineage and fills the cache, the second job's scan reads the cached blocks and does not re-run the scan stage. A shuffle that has already been written is reused by later jobs in the same application as long as its map outputs exist: the UI shows the stage as skipped. So "two actions, same DataFrame" has three possible answers depending on `cache()`, on shuffle reuse and on AQE, and a complete answer names which one applies. See [Execution model and scheduling](#sched) for the lineage and the shuffle files.

**Doing it for real.** The fastest way to practise is to write the prediction as a comment, run the program with `spark.sql.adaptive.enabled` set explicitly, and compare with the Jobs tab. A tiny harness helps: `sc.setJobGroup(name, name)` before the action, then `sc.statusTracker().getJobIdsForGroup(name)` and `getStageInfo(id)` for `numTasks` and `numCompletedTasks`. A stage with tasks but zero completed was skipped.

> **Interview:** "Walk me through how you would find out why a job has 4,000 tasks in one stage." Model answer: "I would open the stage in the UI and see what feeds it. If it is a scan, 4,000 comes from file count and the split formula, so I would look at the number of input files and `maxPartitionBytes`; many small files means packing is not enough and I would compact. If it is after a shuffle, I would check `spark.sql.shuffle.partitions` and whether AQE coalescing is on. If it follows `repartition(n)`, the number is explicit. Then I would verify in the SQL tab by finding the Exchange or the scan node that feeds the stage."
:::

::: check
?? What is the first thing to say when asked "how many tasks will this stage have?"
The assumptions: AQE on or off, `spark.sql.shuffle.partitions`, and the input file layout. Then the count.

?? Two actions on the same uncached DataFrame: how does that change the answer?
Each action is its own job and recomputes the lineage (except shuffle outputs that are still available, which show as skipped stages). With `cache()` the second job skips the scan.

?? How do you read the real task counts of a job from code?
`sc.setJobGroup`, then `sc.statusTracker().getJobIdsForGroup(...)`, `getJobInfo(id).stageIds` and `getStageInfo(id).numTasks`.
:::

::: resources
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · jobs, stages, skipped stages and the SQL plan graph, to verify a prediction
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · status tracker, REST API and history server for checking counts
- Docs: [Adaptive query execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · settings that change jobs, stages and tasks
- Blog: [Adaptive Query Execution: Speeding Up Spark SQL at Runtime](https://www.databricks.com/blog/2020/05/29/adaptive-query-execution-speeding-up-spark-sql-at-runtime.html) · the runtime re-optimization behind the extra jobs
:::

## Wrap-up

### Cheat sheet

| Question | Answer to give |
|---|---|
| Jobs in a program | One per action, plus schema, sampling, pivot and broadcast jobs; more with AQE |
| Stages in a job | Exchanges plus one; a single-partition input needs no Exchange |
| Is `*(n)` the stage number? | No, it is a whole-stage codegen id |
| Scan tasks | Files packed into splits of `min(128 MiB, max(4 MiB, total / minPartitionNum))` |
| Tasks after a shuffle | `spark.sql.shuffle.partitions` (200), coalesced by AQE, or the `n` of `repartition(n)` |
| CSV without a schema | An extra job for the first line; with `inferSchema` one more scan job |
| Global `orderBy` without a limit | Range-sampling job plus a full shuffle; with `limit` or `show`, top-N and no sampling |
| `pivot` without values | Extra job running a distinct |
| Join strategy | Hint, else broadcast under 10 MiB, else sort-merge; nested loop without equality |
| Hint on the preserved side | Ignored; Spark may broadcast the other side |
| Pushed filter | Bare column against a literal; casts, arithmetic and UDFs block it |
| Many `countDistinct` columns | `Expand` multiplies rows by the number of distinct columns |
| Output files | Tasks times distinct partition values per task |
| `NOT IN` with a null | Returns no rows; use `NOT EXISTS` |
| `rank` versus `dense_rank` | `rank` skips after ties, `dense_rank` does not |
| Default window frame with `orderBy` | `RANGE` unbounded preceding to current row, so ties share a running total |
| ANSI default on 4.x | On: bad casts, overflow and divide by zero raise errors; use `try_` functions |
| Analysis versus runtime error | Analysis errors appear when the query is built, runtime errors at the action |

### Practice

::: try
Predict the jobs, stages and tasks of `spark.range(0, 100, numPartitions=5).repartition(3).groupBy((F.col("id") % 2).alias("p")).count().collect()` with AQE off and `spark.sql.shuffle.partitions=8`.
:::

?? Answer to 1
One job and three stages. Stage 1 has 5 tasks (the range), then the `repartition(3)` Exchange gives a stage of 3 tasks, then the `groupBy` Exchange gives a final stage of 8 tasks: 16 tasks. Same pattern as the 4, 3, 8 stages observed for `repartition(3).groupBy(...)` on four files. The `repartition` is a round-robin Exchange, and the aggregate needs a second, hash Exchange.

::: try
A query joins `orders` (2 TB) and `users` (30 MB, uncompressed 400 MB) on `user_id` and then groups by `user_id`. AQE is off. Predict the join strategy, count the Exchanges, and rewrite it so the plan has one Exchange fewer or none.
:::

?? A solution to 2
The static estimate is 30 MB, above 10 MiB, so a sort-merge join: Exchange on each side, then the `groupBy("user_id")` needs **no third Exchange** because the join output is already partitioned by `user_id` (two Exchanges, three stages including the final write or collect stage). Broadcasting 400 MB of expanded rows to every executor is risky, so first check executor memory. If it fits, hint the small side, which removes both join Exchanges but adds a `BroadcastExchange` job; the aggregate then needs its own Exchange, so the count is one Exchange plus a broadcast:

```python
res = orders.join(broadcast(users), "user_id").groupBy("user_id").count()
res.explain()   # one Exchange, a BroadcastExchange, BroadcastHashJoin BuildRight
```

::: try
Table `t(v)` holds 1, 2, NULL, 2. Give the row counts of `where v != 2`, `where v = null`, `where v is not distinct from 2` and `select count(v), count(*), count(distinct v)`.
:::

?? Answer to 3
`v != 2` keeps only the 1: 1 row. `v = null` keeps 0 rows. `v is not distinct from 2` is the null-safe equality and keeps the two 2s: 2 rows. The aggregate returns `count(v) = 3`, `count(*) = 4` and `count(distinct v) = 2`: distinct counts ignore nulls, as `count(v)` does.

::: try
Interview task: a nightly job writes `df.repartition(200).write.partitionBy("event_date").parquet(path)` for 30 days of data and produces 6,000 small files. Explain the number, give two fixes, and say how you would prove the fix.
:::

?? A solution to 4
Round-robin `repartition(200)` puts rows of every date into every task, so each of the 200 tasks writes a file per date: up to 200 x 30 = 6,000. Fix 1: `repartition("event_date")` (or `repartition(n, "event_date")`) so a date lives in one task, giving about 30 files, at the cost of skew if dates differ in size. Fix 2: keep the parallelism but bound the file count per date with `repartition(n, "event_date", F.floor(F.rand() * k))` or set `spark.sql.files.maxRecordsPerFile` to cap file size. Proof: count the files in the output folder before and after, check the `numFiles` and `numOutputRows` metrics of the write in the SQL tab, and compare the `Exchange` in `explain()`. On 4.3.0 the same pattern on three values gave 12, 3 and 3 files for `repartition(4)`, `repartition(4, "d")` and `coalesce(1)`. The long-term answer is in [Small files and output layout](#smallfiles).

### What comes next

The next section is [PySpark and SQL coding drills](#coding). It moves from predicting what code does to writing it under time pressure: dedup, top-N per group, sessionization, running totals and joins, each solved with the plan in mind so that you can say how many shuffles your answer costs.
