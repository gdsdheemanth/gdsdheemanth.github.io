This section is for engineers who can read a physical plan and now want to know what Spark changes in that plan while the query is running. It assumes [Catalyst, the optimizer](#catalyst) (logical and physical plans, rules, `Exchange` operators), [Joins in depth](#joins) (broadcast, sort-merge and shuffled hash joins) and [Tungsten, code generation and columnar execution](#tungsten) (so the operator names in a final plan are familiar). Shuffle files and fetch mechanics are covered next in [Shuffle internals](#shuffle); here the shuffle is treated as a box that produces exact partition sizes.

**What you will be able to do afterwards**

- Explain how Adaptive Query Execution (AQE) cuts a plan into query stages, what it learns from a finished stage, and which rules re-plan the remainder.
- Read `AdaptiveSparkPlan`, `ShuffleQueryStage`, `AQEShuffleRead` (coalesced, local, skewed) and `SortMergeJoin(skew=true)` in `explain()` and in the SQL tab, and tell the initial plan from the final plan.
- Tune partition coalescing, runtime broadcast and shuffled-hash conversion, skew splitting and `REBALANCE` with the right `spark.sql.adaptive.*` settings, knowing each default.
- State precisely what AQE cannot do (aggregation skew, the first scan stage, fixed user partition counts, stateful streaming) and give the fix for each.

**The mental model.** A normal optimizer plans once, using estimates, and the plan never changes. Estimates for the output of a filter, a join or an aggregation are routinely wrong by large factors, and the cost of being wrong is paid in tasks: too many tiny ones, too few huge ones, a sort-merge join where a broadcast would have been free. AQE exploits one fact: a shuffle or broadcast is a **materialization point**. The map side must finish completely before the reduce side starts, so at that moment Spark knows the exact byte size of every reduce partition. AQE turns each such point into a re-planning opportunity. It runs the plan stage by stage, and after each stage re-optimizes what is left using real sizes instead of guesses.

[[fig:aqe]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The adaptive loop

Everything AQE does hangs on one mechanism: stages that report exact statistics, and a planner that is allowed to run again between stages. The first topic explains why static plans fail and how the loop works; the second shows how to see the result, because a feature that rewrites plans at runtime is only useful if you can read what it did.

### Why static plans fail and how AQE re-plans

::: plain
Planning a road trip from a paper map, you estimate that the motorway will take two hours and book the hotel for that evening. A satellite navigation system does the same plan but recalculates at every junction with live traffic. AQE is the satellite navigation for a query: the junctions are the shuffles, and the live traffic is the measured size of each partition.
:::

**The problem.** Before execution Catalyst has only the statistics it can get cheaply: file sizes, and row counts and column statistics if `ANALYZE TABLE` was run. It then applies selectivity rules (a filter keeps some fraction, a join multiplies cardinalities by a guessed factor). Through a few operators the error compounds. Four decisions depend on those estimates and go wrong in practice:

| Static decision | What goes wrong when the estimate is off |
|---|---|
| Number of shuffle partitions (`spark.sql.shuffle.partitions`, 200 by default) | 200 is far too few for terabytes (huge tasks that spill) and far too many for megabytes (scheduling overhead, thousands of tiny output files) |
| Join strategy | A table that is 5 MB after a selective filter is still planned as sort-merge because the estimate said 5 GB |
| Skew | The planner has no idea one key holds 40% of the rows |
| Empty inputs | A filter that removes everything is not known until it runs |

**How AQE works, step by step.** The operator that implements it is `AdaptiveSparkPlanExec`, which wraps the whole physical plan.

1. **Plan as usual.** Spark builds the normal physical plan, including `Exchange` operators wherever a shuffle is needed (`EnsureRequirements`).
2. **Create query stages.** Starting from the leaves, every `Exchange` (shuffle) and `BroadcastExchange` becomes a **query stage**: `ShuffleQueryStageExec` or `BroadcastQueryStageExec`. A query stage is a self-contained piece of plan that can be materialized (run to completion) on its own. The last piece, below the final output, is the result stage (`ResultQueryStage` in a 4.3.0 plan).
3. **Materialize in parallel.** All stages whose children are already materialized are submitted at the same time, so independent branches of a join still run concurrently.
4. **Collect statistics.** When a shuffle stage finishes, the driver holds a `MapOutputStatistics` object: the exact number of bytes in each reduce partition, summed over all map tasks. The stage also records its output row count from its metrics. A finished broadcast stage reports the size of the collected data.
5. **Re-optimize.** The finished stages are replaced in the *logical* plan by `LogicalQueryStage` leaves that carry the real statistics. Spark runs the adaptive logical optimizer (`AQEOptimizer`: for example `AQEPropagateEmptyRelation` and the join-demotion rule), plans again, and applies the physical stage rules. The new plan is adopted if its cost, measured by a cost evaluator that counts shuffles, is not worse than the current plan.
6. **Optimize each new stage.** Stage-level rules run on every stage that is about to start: `CoalesceShufflePartitions`, `OptimizeSkewedJoin`, `OptimizeShuffleWithLocalRead`, and `OptimizeSkewInRebalancePartitions`. These produce the `AQEShuffleRead` nodes you see in plans.
7. **Repeat** until no exchange is left, then run the final result stage and return rows.

Re-planning cost is small (planning the part of the tree that remains), so it is worth it for queries that run longer than a few seconds and negligible noise for those that do not.

> **Tip:** `spark.sql.adaptive.enabled` is `true` by default since Spark 3.2 (AQE was introduced in 3.0). Switching it off with `false` is the quickest way to prove or disprove that AQE changed a plan: compare the two `explain()` outputs and the stage and task counts in the UI.

[[fig:aqe_loop]]

::: deeper
**When AQE is not applied.** `InsertAdaptiveSparkPlan` wraps a plan only if it benefits: the plan contains an exchange or a subquery, or a user rule needs it. A query made only of narrow operators (scan, filter, project) has no materialization point and gets no `AdaptiveSparkPlan`. Streaming micro-batch plans are handled separately (see the limits topic), and plans that already have a user-specified exact layout keep it.

**Logical re-optimization and join selection.** Re-planning goes back to the logical plan on purpose. Catalyst's `JoinSelection` strategy picks broadcast hash join when the logical statistics of a side are below the threshold; with `LogicalQueryStage` carrying exact sizes, the very same strategy now chooses a broadcast. That is why AQE needs so little new join code: it feeds better numbers to the existing planner. In Spark 4.3 the adaptive rule formerly named `DynamicJoinSelection` was renamed `DemoteBroadcastHashJoin`; it only emits the `NO_BROADCAST_HASH` hint (it demotes a broadcast that real statistics show to be a poor choice). The selection of shuffled hash join moved to a separate physical rule, covered under join switches.

**Cost evaluator.** The default evaluator (`SimpleCostEvaluator`) counts the number of shuffles; in the installed 4.3.0 it can also count local sorts as a tiebreaker (`spark.sql.adaptive.costEvaluator.countLocalSort.enabled`). A new plan replaces the old one only if it is not more expensive, which protects against a re-plan that adds a shuffle. `spark.sql.adaptive.customCostEvaluatorClass` plugs in your own, and `spark.sql.adaptive.optimizer.excludedRules` switches off named adaptive logical rules, useful when a single rule misbehaves and you do not want to disable AQE altogether.

**Why statistics are exact.** Every map task reports a `MapStatus` with the compressed size of each of its output blocks. Summing column `r` over all map tasks gives the true size of reduce partition `r`. For jobs with more than 2,000 map outputs the per-block size is approximated (see [Shuffle internals](#shuffle)), which is accurate enough for every AQE decision. Row counts come from the stage's SQL metrics.

> **Interview:** "What does AQE do that the cost-based optimizer cannot?" Good answer: the cost-based optimizer plans once from table and column statistics that may be missing or stale and from selectivity guesses that compound error through operators. AQE waits until a shuffle or broadcast stage has actually finished and then uses the exact bytes and rows per partition, so it fixes the three decisions estimates get wrong most: number of reduce partitions, join strategy and skew. It does not replace statistics (partition pruning and join order are still planned statically) and it cannot help before the first exchange.
:::

::: check
?? What exactly makes AQE possible at a shuffle boundary?
The map side of a shuffle must finish before the reduce side starts, so the driver holds the exact size of every reduce partition. That is a safe point to re-plan the remaining operators.

?? Which component turns the optimized plan into stages, and which node types represent them in a plan?
`AdaptiveSparkPlanExec` cuts the plan at each `Exchange` and `BroadcastExchange`; the stages show as `ShuffleQueryStage`, `BroadcastQueryStage` and the final `ResultQueryStage`.

?? Does a plan of only filters and projections get an `AdaptiveSparkPlan`?
No. With no exchange or subquery there is no materialization point to learn from, so there is nothing to adapt.
:::

::: resources
- Docs: [AQE (official)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · the settings and a short description of each feature
- Blog: [Adaptive Query Execution: Speeding Up Spark SQL at Runtime](https://www.databricks.com/blog/2020/05/29/adaptive-query-execution-speeding-up-spark-sql-at-runtime.html) · the Databricks introduction with the three headline features
- Blog: [Spark Internals stories: AQE rewriting plans](https://vinodkc.github.io/sparklearning/adaptive/aqe_rewriting_plans.html) · walk-through of how plans are rewritten between stages
- Book: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · class-level description of the adaptive framework
- Article: [SPARK-31412: New Adaptive Query Execution in Spark SQL](https://issues.apache.org/jira/browse/SPARK-31412) · the umbrella JIRA of the Spark 3.0 implementation
- Repo: [spark/sql/core/.../execution/adaptive](https://github.com/apache/spark/tree/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive) · AdaptiveSparkPlanExec, the stage classes and the rules
:::

### Reading AQE in the plan and the UI

::: plain
A flight tracker shows the route you booked and the route the plane actually flew. AQE keeps both: the initial plan (what Catalyst proposed) and the final plan (what ran). The skill is comparing the two to see what changed and why.
:::

**Before and after.** Calling `explain()` before the query runs shows the root `AdaptiveSparkPlan isFinalPlan=false`, with the plan as it stands: nothing has been decided yet, so it looks like a normal plan with `Exchange` operators. After an action has run, `explain()` on the same DataFrame (or the SQL tab for that execution) shows `isFinalPlan=true` with two sections, **Final Plan** and **Initial Plan**. On Spark 4.3.0 a grouped count over `spark.range`, with 1,000 shuffle partitions, prints (trimmed):

```text
AdaptiveSparkPlan isFinalPlan=true
+- == Final Plan ==
   ResultQueryStage 2
   +- *(2) HashAggregate(keys=[k#17L], functions=[count(1)])
      +- AQEShuffleRead coalesced
         +- ShuffleQueryStage 0
            +- Exchange hashpartitioning(k#17L, 1000), ENSURE_REQUIREMENTS, ...
+- == Initial Plan ==
   HashAggregate(keys=[k#17L], functions=[count(1)])
   +- Exchange hashpartitioning(k#17L, 1000), ENSURE_REQUIREMENTS, ...
```

Notice what stays the same and what changes. The `Exchange` still says 1000, because that is how the map side partitioned its output; the **reduce side** is what changed, and it is expressed by the `AQEShuffleRead` node on top of the stage. The suffix tells you the kind of rewrite:

| Node in the final plan | Meaning |
|---|---|
| `AQEShuffleRead coalesced` | Adjacent reduce partitions were merged into fewer tasks |
| `AQEShuffleRead local` | Tasks read the map output stored on their own executor, with no partition-based fetch (after a broadcast conversion) |
| `AQEShuffleRead skewed` | The skewed side of a join was split by map-output ranges |
| `AQEShuffleRead` (plain) | Read unchanged, for example the replicated side of a skew join |
| `BroadcastHashJoin` where the initial plan had `SortMergeJoin` | Runtime join conversion |
| `SortMergeJoin(skew=true)` | The skew rule fired for that join |
| `EmptyRelation` | A subtree was proved empty and replaced |

**In the SQL tab.** The query page draws the plan graph and updates it while the query runs (AQE posts `SparkListenerSQLAdaptiveExecutionUpdate` events), so on a long query you can watch the plan change after each stage. Each `AQEShuffleRead` node carries metrics: `number of partitions` and `partition data size` for coalesced reads, and `number of skewed partitions` and `number of skewed partition splits` when skew was handled. In the Stages tab the reduce stage's **task count** is the number to compare against `spark.sql.shuffle.partitions`: if you configured 1,000 and the stage has 12 tasks, AQE merged the rest. A stage with fewer tasks than expected and long runtimes per task often means coalescing was too aggressive (see the tuning guidance in the next group).

> **Pitfall:** Stage IDs and counts do not line up with exchanges one to one. A reused exchange shows as a skipped stage, and AQE submits a separate job for each stage it materializes. When counting shuffles to explain a plan, count `ShuffleQueryStage` nodes in the final plan, not jobs in the Jobs tab.

::: deeper
**`explain()` modes.** `df.explain()` on an AQE plan prints the current state. `df.explain("formatted")` numbers the operators and prints their details below. The final plan is only available once the plan has executed; calling `explain` on a fresh DataFrame never triggers a job. The Spark History Server shows the final plan too, because the last SQL execution update is stored in the event log.

> **Interview:** "A query got faster after upgrading and you do not know why. How do you find out?" Good answer: compare the SQL tab plans, final against initial. Look for `AQEShuffleRead` nodes and changed join operators, compare reduce-stage task counts to `spark.sql.shuffle.partitions`, and re-run with `spark.sql.adaptive.enabled=false` to confirm AQE is the cause. For the individual rule, raise `spark.sql.planChangeLog.level` to see it fire.
:::

::: check
?? A final plan shows `Exchange hashpartitioning(k, 1000)` but the reduce stage has 12 tasks. Is that a bug?
No. The exchange records how the map side partitioned the data. `AQEShuffleRead coalesced` merged the 1,000 partitions into 12 tasks on the reduce side.

?? How do you tell the initial plan from the final plan?
`isFinalPlan=false` means the plan is still the initial proposal. After execution `isFinalPlan=true` and the printout has a Final Plan section and an Initial Plan section.

?? What does `AQEShuffleRead local` tell you?
Tasks read shuffle blocks from their own executor rather than fetching a reduce partition's blocks from every map output. It appears after a sort-merge join was converted to a broadcast join.
:::

::: resources
- Docs: [AQE (official)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · lists every `spark.sql.adaptive.*` setting
- Blog: [Spark Internals stories: AQE rewriting plans](https://vinodkc.github.io/sparklearning/adaptive/aqe_rewriting_plans.html) · plan snippets before and after rewriting
- Book: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · explains `AdaptiveSparkPlanExec` and the query stage nodes
- Docs: [Web UI: SQL tab](https://spark.apache.org/docs/latest/web-ui.html#sql-tab) · how the query graph and its metrics are displayed
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · behaviour changes of the adaptive rules between releases
:::

## Runtime optimizations

With statistics in hand, the stage rules do three kinds of work: they change the **number** of reduce tasks (coalescing), the **operator** that does the join (broadcast, shuffled hash, local reads, empty relations) and the **shape** of work inside a hot partition (skew splitting and rebalancing). The topics below follow that order, from the optimization that helps almost every query to the one that only matters when one key is far hotter than the rest. The settings named here all live under `spark.sql.adaptive.` unless written in full.

### Coalescing post-shuffle partitions

::: plain
Imagine a delivery depot that has set up 200 sorting bays for tomorrow, but only 30 parcels arrive. Sending a courier to each bay is wasteful. AQE looks at what actually arrived and tells neighbouring bays to share one courier until each courier has a decent load.
:::

**The problem it solves.** `spark.sql.shuffle.partitions` is one number for the whole application, but queries shuffle anything from kilobytes to terabytes. A value that suits the biggest job produces hundreds of empty or tiny tasks on small ones: scheduling overhead, many small output files, and a slow reduce stage even though nothing is heavy. A value that suits small jobs makes big jobs spill. Hand-tuning it per query is brittle, so AQE adjusts the reduce side after the fact.

**How it works.** `CoalesceShufflePartitions` takes the exact byte size of each reduce partition and greedily merges **adjacent** partitions, left to right, until adding the next one would exceed a target size. Each merged group becomes one task, described by a `CoalescedPartitionSpec(startReducerIndex, endReducerIndex)`. Every task reads its contiguous range of reduce partitions from every map output.

[[fig:aqe_coalesce]]

The settings that control the target:

| Setting | Default | Role |
|---|---|---|
| `coalescePartitions.enabled` | `true` | Master switch for coalescing (needs `adaptive.enabled`) |
| `advisoryPartitionSizeInBytes` | 64 MB (inherited from `adaptive.shuffle.targetPostShuffleInputSize`) | Target size of a coalesced partition; also the split target for skew and rebalance |
| `coalescePartitions.initialPartitionNum` | unset, so equals `spark.sql.shuffle.partitions` | Number of reduce partitions the map side creates; coalescing can only go down from here |
| `coalescePartitions.parallelismFirst` | `true` | Ignore the advisory size and compute a smaller target from the cluster's default parallelism, to avoid losing parallelism |
| `coalescePartitions.minPartitionSize` | 1 MB | Lower bound for the computed target when `parallelismFirst` is true |
| `coalescePartitions.maxReducerPartitionsPerTask` | no limit | Hard cap on how many reducer partitions one coalesced task may absorb |

**The `parallelismFirst` trap.** With the default `true`, the 64 MB advisory size is **not** the target. Spark computes roughly `total shuffle bytes / default parallelism`, caps it at the advisory size and floors it at `minPartitionSize`. For 3 GB of shuffle data on a cluster with 200 cores the target is about 15 MB, giving about 200 tasks, not the 48 tasks a 64 MB target would give. This is deliberate: it makes sure turning AQE on never reduces parallelism below what the cluster can use. The documentation recommends setting it to `false` on a busy, shared cluster, where many small tasks waste resources and 64 MB tasks are the better choice. Set `parallelismFirst=false` when several jobs share executors; keep the default for a job that owns the cluster and where wall-clock time matters more than cost.

**A measured effect.** The same grouped count with 1,000 shuffle partitions and 5,000 keys, written to Parquet on a `local[4]` session, writes 995 files with AQE off (one per non-empty reduce partition) and 1 file with AQE on:

```python
df = spark.range(0, 2_000_000).withColumn("k", F.col("id") % 5000).groupBy("k").count()
spark.conf.set("spark.sql.shuffle.partitions", "1000")
for aqe in ("false", "true"):
    spark.conf.set("spark.sql.adaptive.enabled", aqe)
    df.write.mode("overwrite").parquet("/tmp/out")   # files: 995 with AQE off, 1 with AQE on
```

> **Pitfall:** Coalescing is also a risk for writes. A job that deliberately produced 2,000 shuffle partitions to write 2,000 parallel files will now write fewer, larger files, and a final stage that is a single task writing everything. The cure is not to disable AQE but to be explicit with a hint or `repartition` at the right place (see the skew topic for `REBALANCE`).

> **Pitfall:** `df.repartition(200)` is not coalesced: the plan shows `REPARTITION_BY_NUM`, because the user asked for exactly 200. `df.repartition("k")` and `df.hint("rebalance")` are coalesced (on 4.3.0 the former shows `REPARTITION_BY_COL`, the latter `REBALANCE_PARTITIONS_BY_NONE`). Only shuffles Spark added itself (`ENSURE_REQUIREMENTS`) and these column-based or rebalance forms are candidates.

**Sizing recipe.** Set `spark.sql.shuffle.partitions` (or `initialPartitionNum`) to a **high** value, high enough that the biggest shuffle would still have partitions below the target size (for example 2,000 to 4,000 for multi-terabyte jobs), and let AQE merge. Starting too low cannot be repaired: coalescing never increases the partition count, and partitions over the target stay as they are unless they are skewed join partitions.

::: deeper
**Algorithm.** `ShufflePartitionsUtil.coalescePartitions` walks the partition sizes in order, keeping a running total; when the total plus the next partition exceeds the target, it closes the group. If several shuffles feed one operator (a join, or a union of shuffled inputs), the sizes at each reduce index are summed across all inputs so that the **same** partition ranges are used for every input. That is required for correctness: a join needs matching partitions on both sides. The consequence is that with several inputs the target applies to the sum.

**What AQE does not coalesce.** Exchanges required for a specific distribution that the user fixed (`REPARTITION_BY_NUM`) and any shuffle feeding a stateful streaming operator.

**Failure mode.** Reading the UI: a reduce stage with few tasks, each reading hundreds of MB and spilling (Spill (Disk) in the stage metrics), is the signature of too aggressive coalescing or too low an initial count. Lower `advisoryPartitionSizeInBytes` (and keep `parallelismFirst` consistent) or raise `initialPartitionNum`. The reverse symptom, thousands of 1 MB tasks even with AQE on, usually means `parallelismFirst` is true and the cluster has many cores, so the computed target is tiny.

> **Interview:** "We set `spark.sql.shuffle.partitions` to 2000 for a small query and AQE is on. Does it matter?" Good answer: mostly not. The map side still creates 2,000 reduce partitions, so there are 2,000 tiny blocks per map task to write and index, but the reduce side is coalesced into a handful of tasks. The cost that remains is on the map side: file and metadata overhead. The bigger risk is the opposite, setting it too low for a large job, because AQE cannot split non-skewed partitions.
:::

::: check
?? Why can AQE shrink the partition count but not grow it?
Coalescing merges adjacent reduce partitions, and the map side already wrote exactly `initialPartitionNum` blocks per map output. Only skew rules may split a partition, and only in joins and rebalance.

?? A job has 3 GB of shuffle data, 1,000 shuffle partitions and a 200-core cluster. About how many tasks does the reduce stage run by default, and how do you get about 48?
About 200, because `parallelismFirst=true` replaces the 64 MB target with roughly bytes divided by default parallelism. Set `coalescePartitions.parallelismFirst=false` to honour the 64 MB advisory size.

?? Does AQE coalesce `df.repartition(200)`?
No, the user asked for an exact count (`REPARTITION_BY_NUM`). `repartition("k")` or a `REBALANCE` hint can be coalesced.
:::

::: resources
- Docs: [Configuration: AQE settings](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · coalesce settings with defaults
- Blog: [Adaptive Query Execution: Speeding Up Spark SQL at Runtime](https://www.databricks.com/blog/2020/05/29/adaptive-query-execution-speeding-up-spark-sql-at-runtime.html) · the original coalescing motivation with a shuffle-partitions example
- Repo: [CoalesceShufflePartitions.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/CoalesceShufflePartitions.scala) · the rule
- Repo: [ShufflePartitionsUtil.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/ShufflePartitionsUtil.scala) · the greedy merge algorithm
- Book: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · coalescing within the adaptive framework
:::

### Join switches, local reads and empty relations

::: plain
A courier plans to meet a customer at a depot to swap two large crates. At the depot they discover one crate is actually an envelope. Instead of waiting for the sorting machinery, they simply hand the envelope to everyone who needs it. That is the runtime broadcast: the plan said "meet and sort", the measured size said "just carry it".
:::

**Sort-merge to broadcast.** The static planner uses sort-merge join when the estimated size of both sides exceeds `spark.sql.autoBroadcastJoinThreshold` (10 MB). After filters, aggregations or a selective join the real size is often far smaller than the estimate. After the shuffle stage of such a side finishes, AQE re-plans with the exact size, and if it is below `spark.sql.adaptive.autoBroadcastJoinThreshold` (undefined by default, in which case it equals `spark.sql.autoBroadcastJoinThreshold`) the join becomes a `BroadcastHashJoin`. Setting it to `-1` disables the runtime switch. On Spark 4.3.0, with the static threshold set to 1 MB, a 3-million-row table joined to a filtered 100,000-row table ends like this (trimmed):

```text
BroadcastHashJoin [k#1L], [k#4L], Inner, BuildRight, false, false
:- AQEShuffleRead local
:  +- ShuffleQueryStage 0
+- BroadcastQueryStage 2
   +- BroadcastExchange HashedRelationBroadcastMode(...)
      +- AQEShuffleRead local
         +- ShuffleQueryStage 1
```

The initial plan for the same query was `SortMergeJoin` with two sorts and two exchanges. Compare it carefully with a broadcast the planner would choose statically: **AQE does not save the shuffle write.** Both sides were already shuffled when AQE learned the sizes. What it saves is the sort of both sides, the network fetch of the big side's blocks, and the reduce-side skew problems. A statically planned broadcast avoids shuffling the big side at all, so it is still better when you know a table is small: use a `broadcast()` hint, or statistics, for dimension joins and treat AQE as the safety net.

**Local shuffle reads.** Once a join has become a broadcast join, the big side no longer needs to be partitioned by key; any task can join any rows with the broadcast table. `OptimizeShuffleWithLocalRead` therefore replaces the normal reduce-side read by a **local read**: each task reads the output of one map task, wherever it sits on disk, with a `PartialMapperPartitionSpec`, so data on the same executor is read without a network fetch and the task count follows the map task count. In the plan this is `AQEShuffleRead local` (both sides, as shown above). It is controlled by `localShuffleReader.enabled` (default `true`) and only used when no rule needs the shuffle partitioning.

**Sort-merge to shuffled hash join.** A shuffled hash join builds an in-memory hash table from one side's partition and probes it with the other, skipping the sort that sort-merge needs. It is faster when the build side's partitions are small, but it can run out of memory if they are not, so Spark's static planner prefers sort-merge (`spark.sql.join.preferSortMergeJoin`). At runtime the partition sizes are known, so AQE can make the safe choice. The conversion happens when every partition of the build side is no larger than `maxShuffledHashJoinLocalMapThreshold`, and that threshold is at least `advisoryPartitionSizeInBytes`. Its default is `0b`, so the conversion is **off by default**: set it to a value such as `64m` (equal to the advisory size) to enable it. On the installed Spark 4.3.0 an additional master switch, `convertSortMergeJoinToShuffledHashJoin.enabled` (default `true`), exists, with two refinements for looking through operators between the join and its shuffle: `lookThroughOperators.enabled` (`false`) and `minWideningFactor` (`1.0`).

**Empty relations.** If a stage turns out to produce zero rows, `AQEPropagateEmptyRelation` removes everything that cannot produce output without it. An inner join with an empty side becomes an `EmptyRelation`; the plan shows the dead subtree replaced and the other side's stage is never read. On 4.3.0 a join between a table filtered with `id < 0` and a dimension table has a final plan consisting of `EmptyRelation` over `Project`, where the initial plan had a full sort-merge join.

| Runtime change | Needs | Setting (default) |
|---|---|---|
| Broadcast hash join | Side below threshold after its shuffle | `adaptive.autoBroadcastJoinThreshold` (follows `autoBroadcastJoinThreshold`, 10 MB) |
| Local shuffle read | A conversion that removes the partitioning requirement | `adaptive.localShuffleReader.enabled` (`true`) |
| Shuffled hash join | All build partitions below the threshold | `adaptive.maxShuffledHashJoinLocalMapThreshold` (`0b`, off) |
| Empty relation | A finished stage with no rows | on whenever AQE is on |

> **Tip:** Because a runtime broadcast still collects the small side to the driver and sends it to every executor, the driver-side limits apply: `spark.sql.broadcastTimeout` (300 seconds) and the driver's memory. A threshold of several hundred MB will work until it takes the driver down.

::: deeper
**Where the decision is made.** After a stage completes, the new `LogicalQueryStage` carries `Statistics(sizeInBytes, rowCount)` from the runtime stats. `JoinSelection` picks `BroadcastHashJoin` when `canBroadcastBySize` holds, using the adaptive threshold when planning inside AQE. The static code path is the same, which is the reason the adaptive threshold exists separately: you may want a more conservative value at runtime than at planning time, or the reverse.

**Demotion.** In the other direction, a broadcast the static planner chose can be undone. If the runtime statistics show the broadcast side to be a poor fit (for example many empty partitions), the logical rule emits `NO_BROADCAST_HASH` so the plan reverts to a shuffle join. In 4.3 that rule is `DemoteBroadcastHashJoin`, and the shuffled-hash choice previously made by the same rule is now a physical rule behind `convertSortMergeJoinToShuffledHashJoin.enabled` (4.3 migration guide).

**Join types.** Broadcast needs a side that may be broadcast for that join type: the right side for left outer, left semi and left anti joins, the left side for right outer, either side for inner. A full outer join cannot be broadcast, so AQE leaves it as is.

> **Interview:** "AQE switched my sort-merge join to broadcast. Why is the job still shuffling the big table?" Good answer: because AQE learns the size only after the shuffle stage that produces the side has run, so both shuffles already happened. The saving is the sort and the network read, shown as `AQEShuffleRead local`. To avoid the big shuffle entirely, make the broadcast static with a `broadcast()` hint or accurate table statistics (`ANALYZE TABLE`), or restructure the filter so Catalyst's estimate is already small.
:::

::: check
?? What does AQE save when it converts a sort-merge join to a broadcast join at runtime, and what does it not save?
It saves the sorts, the network fetch of the large side (local reads) and reduce-side skew. It does not save the shuffle writes of either side, which already ran.

?? Why is the runtime shuffled hash join off by default?
`maxShuffledHashJoinLocalMapThreshold` defaults to `0b`, so no partition is ever small enough. A hash build can run out of memory, so Spark only converts when you declare the partition size you trust and that value is at least the advisory size.

?? What happens to the other side of an inner join when one side proves empty?
`AQEPropagateEmptyRelation` replaces the join with an `EmptyRelation`; the other side's remaining work is not executed.
:::

::: resources
- Docs: [Configuration: AQE settings](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · adaptive broadcast threshold and shuffled hash settings
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · the 4.3 rename of `DynamicJoinSelection` to `DemoteBroadcastHashJoin`
- Blog: [Adaptive Query Execution: Speeding Up Spark SQL at Runtime](https://www.databricks.com/blog/2020/05/29/adaptive-query-execution-speeding-up-spark-sql-at-runtime.html) · converting sort-merge to broadcast join, with local reads
- Repo: [OptimizeShuffleWithLocalRead.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/OptimizeShuffleWithLocalRead.scala) · the local-read rule
- Book: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · logical and physical adaptive rules
- Course: [Joins in depth](#joins) · static join strategy selection that AQE refines
:::

### Skew joins and REBALANCE

::: plain
A supermarket has twelve checkouts but one customer arrives with ten trolleys. Eleven checkouts finish quickly while the twelfth is busy for an hour. AQE notices the huge trolley load before checkout begins, divides it among three checkouts, and photocopies the shopping list so each checkout can match its share.
:::

**Why skew hurts.** A hash-partitioned join sends all rows with the same key to one reduce task. When one key (null, a default value, a bot account) holds a large share of the rows, that task reads and joins far more than the others. The stage lasts as long as its slowest task; the others sit idle, and the big task may spill or run out of memory. The Spark UI shows it as a Max task duration far above the median and a Max shuffle read size many times the median.

**How `OptimizeSkewedJoin` works.** For each sort-merge join whose inputs are materialized shuffle stages:

1. A reduce partition is **skewed** if its size exceeds `skewJoin.skewedPartitionFactor` (5.0) times the **median** partition size on that side **and** exceeds `skewJoin.skewedPartitionThresholdInBytes` (256 MB). Both conditions must hold, so a partition that is only large relative to a tiny median is left alone.
2. A skewed partition is split into several pieces, each a `PartialReducerPartitionSpec(reducerIndex, startMapIndex, endMapIndex)`. The split is by **ranges of map outputs**: slice one reads what map tasks 0 to 9 wrote for that reducer, slice two maps 10 to 19, and so on. The target size per slice is the advisory size (or the average non-skewed size if larger).
3. The **other** side's matching partition is **replicated**: every slice task reads the whole of it.
4. The join then runs per slice, and the union of the slices equals the original result.

[[fig:aqe_skew]]

The cost model follows directly. If the skewed side splits into *n* slices, the other side's partition is read *n* times, so the rule works best when the replicated side's partition is small relative to the skewed one. If **both** sides are skewed on the same partition, splitting both would produce *n × m* tasks; Spark does it, but it is the situation where salting beats AQE.

Skew is enabled by `skewJoin.enabled` (default `true`). In a test with eight shuffle partitions where 90% of the rows share key 0, lowering the thresholds makes the rule visible (the defaults need hundreds of MB):

```python
spark.conf.set("spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes", "1MB")
spark.conf.set("spark.sql.adaptive.skewJoin.skewedPartitionFactor", "2")
spark.conf.set("spark.sql.adaptive.advisoryPartitionSizeInBytes", "1MB")
# final plan on 4.3.0:  SortMergeJoin(skew=true) ... AQEShuffleRead skewed  (left)
#                                                ... AQEShuffleRead         (right, replicated)
```

**Which joins qualify.** Only a side whose rows can safely be matched against a replicated copy of the other side can be split: the left side for inner, cross, left outer, left semi and left anti joins, and the right side for inner, cross and right outer joins (so an inner join can have either side split). A full outer join is not handled. If splitting would require an extra shuffle (when the stage's output partitioning is needed again above the join), the rule skips the join unless `adaptive.forceOptimizeSkewedJoin` is `true` (default `false`).

**`REBALANCE` for writes.** The skew rule above only fires for joins. For writes, the SQL hint `REBALANCE` adds a shuffle that AQE then makes even. It is a rebalance shuffle: AQE coalesces small partitions and splits big ones towards the advisory size, so every output file is about the same size even when the data is skewed (`optimizeSkewsInRebalancePartitions.enabled`, default `true`).

```sql
INSERT OVERWRITE TABLE events_by_day
SELECT /*+ REBALANCE(day) */ * FROM staging_events   -- Exchange ... REBALANCE_PARTITIONS_BY_COL
```

Use `REBALANCE` instead of `repartition(n)` when writing a partitioned table: `repartition(n)` fixes the count and skewed keys still produce one huge file; `REBALANCE(col)` adapts to the real sizes. It has no effect without AQE. Small files and compaction strategies are covered in the [lakehouse](index.html#lakehouse) chapter of the Data Engineering course.

> **Tip:** Treat skew settings as a dial. If Max shuffle read is 3 to 4 times the median and the task takes minutes, lower the factor to 3 and the byte threshold to 128 MB. Both are SQL configs and can be set per session before the query.

::: deeper
**Median and thresholds.** The median is computed over the sizes of all reduce partitions of that side's stage, so on a heavily coalesced or mostly empty shuffle it can be very small and the factor alone would flag many partitions. That is why the absolute 256 MB threshold exists: it stops AQE from splitting partitions that are slow only in relative terms.

**Splitting granularity is limited by the map side.** A slice is a contiguous range of map outputs, so a partition made of a single giant map output block cannot be split further. The slice count cannot exceed the number of map tasks that contributed to that partition. With a tiny number of input splits, skew handling has little to work with.

**Aggregations are not covered.** A hot key in `groupBy` still lands in one task because the aggregation needs all rows for the key in one place after the shuffle. Map-side partial aggregation (`partial_count`) already reduces the data, so true aggregation skew is rarer than join skew; when it happens use two-stage aggregation with a salt column.

> **Interview:** "AQE skew join is enabled but one task still takes 40 minutes. What do you check?" Good answer: first whether the slow stage is a join at all (aggregation and window skew are untouched). Second, whether the largest partition exceeds both 256 MB and five times the median, and lower the thresholds if not. Third, whether the skewed side is the one that may be split for this join type. Fourth, whether the skew comes from a single map output or from nulls, which should be filtered or handled separately. If all fail, salt the key and replicate the small side manually.
:::

::: check
?? Which two conditions make a shuffle partition skewed by default?
It is larger than 5 times the median partition size (`skewedPartitionFactor`) and larger than 256 MB (`skewedPartitionThresholdInBytes`).

?? How does AQE keep the join result correct after splitting a skewed partition?
It splits only one side by ranges of map outputs and gives every slice the full matching partition of the other side, so each row of the split side meets every candidate match once.

?? When do you use `REBALANCE` rather than `repartition(n)`?
When writing: `REBALANCE` lets AQE size output partitions by the real data, splitting skewed ones and merging small ones, which gives even file sizes. `repartition(n)` fixes the count and keeps skew.
:::

::: resources
- Docs: [Configuration: AQE settings](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · skew join and rebalance settings
- Docs: [SQL hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · the REBALANCE, REPARTITION and join hints
- Blog: [Adaptive Query Execution: Speeding Up Spark SQL at Runtime](https://www.databricks.com/blog/2020/05/29/adaptive-query-execution-speeding-up-spark-sql-at-runtime.html) · dynamically handling skew joins
- Repo: [OptimizeSkewedJoin.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/OptimizeSkewedJoin.scala) · the skew rule
- Book: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · partition specs and skew handling
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst design that adaptive execution extends
:::

## Limits and failure modes

AQE is a safety net for estimates, not a replacement for good data layout. Knowing exactly where its reach ends is what separates "turn AQE on" from an answer a senior engineer gives. The single topic below lists the boundaries and shows how each failure looks in the plan or UI.

### What AQE cannot fix and how it goes wrong

::: plain
A satellite navigation system can only reroute at junctions. It cannot help while you are still on the driveway, and it cannot widen a single-lane bridge. AQE likewise only acts at shuffle and broadcast boundaries, and it can only rearrange the work it is given.
:::

**Hard limits.**

1. **The first stage is not adaptive.** A scan stage has no upstream shuffle to learn from. Its partitioning comes from file sizes, `spark.sql.files.maxPartitionBytes` (128 MB) and `openCostInBytes` before any statistics exist. Many small files or one huge unsplittable file (a gzip CSV) are fixed by file layout and compaction, see the [lakehouse chapter](index.html#lakehouse) and [Reading and writing data](#io).
2. **A narrow-only query has nothing to adapt.** With no `Exchange` and no broadcast there is no `AdaptiveSparkPlan`.
3. **Skew handling covers joins and rebalance, not aggregations or windows.** A hot key in `groupBy` or `window` still goes to one task. Use two-stage aggregation with a salt; see [Aggregations and windows](#agg).
4. **Splitting is limited.** AQE never splits a normal, non-skewed oversized partition, it never raises the partition count above `initialPartitionNum`, and a skewed partition can only be split by map-output ranges.
5. **Fixed user layouts stay.** `repartition(n)` is not coalesced; bucketed or already partitioned inputs keep their layout.
6. **Join order and pruning stay static.** AQE changes strategy per join, not the order of joins or which partitions are scanned (dynamic partition pruning is a separate feature).

**Interaction with caching.** `cache()` materializes the plan once. Later queries read it through `InMemoryTableScan`, which is a leaf in the final plan, so the cached part is not re-planned per query and its partitioning is whatever it was when it ran. On 4.3.0 the plan of a query over a cached grouped DataFrame is an `AdaptiveSparkPlan` whose leaf is the `InMemoryRelation`. Two consequences: a cached result with thousands of tiny partitions stays that way for every reader, and AQE cannot use the cache to learn exact sizes for downstream decisions beyond the relation statistics. Coalesce (or `REBALANCE`) before caching if the layout matters.

**Interaction with Structured Streaming.** Stateful streaming operators (aggregations with state, stream-stream joins, deduplication) store state keyed by the shuffle partition number, so the number of partitions must stay fixed across micro-batches and restarts. AQE would change that number, so it does not apply to them; changing `spark.sql.shuffle.partitions` on an existing checkpoint is not allowed for that reason. Since Spark 4.1 (SPARK-53941) AQE can apply to stateless streaming queries, controlled by the internal `spark.sql.adaptive.streaming.stateless.enabled` (default `true`); stateful queries still never get it. Inside `foreachBatch` the batch DataFrame operations use AQE normally.

**When AQE decisions are wrong.** The usual causes are in the table; each has a visible symptom.

| Symptom | Likely cause | Fix |
|---|---|---|
| Reduce stage with a few huge, spilling tasks | Initial partition count too low, or advisory size too large | Raise `initialPartitionNum` or `spark.sql.shuffle.partitions`; lower `advisoryPartitionSizeInBytes` |
| Thousands of tiny tasks despite AQE | `parallelismFirst=true` with many cores, or a user `repartition(n)` | Set `parallelismFirst=false`, or use column `repartition` / `REBALANCE` |
| One task still dominates after the join | Skew below the thresholds, wrong join type, or aggregation skew | Lower factor and threshold, or salt |
| Runtime broadcast fails or the driver stalls | Adaptive threshold too high; compressed size understates the hashed size | Lower `adaptive.autoBroadcastJoinThreshold` or set `-1` |
| Many small output files | Coalescing makes few partitions but the write is partitioned by column | `REBALANCE(col)` before the write |
| Plan not changing | Statistics already exact, or no exchange | Nothing to do; read the final plan |

::: deeper
**Statistics freshness.** AQE trusts the numbers from the map outputs, which are exact for sizes. Row counts and distinct counts below the stage are not re-estimated, so selectivity guesses on operators above the stage still compound. Nothing replaces `ANALYZE TABLE` for join ordering and for the static broadcast decision on the first stage.

**Design history.** Adaptive execution first appeared as SPARK-9850 (2015) and operated on whole stage boundaries inside the old shuffle code. The 3.0 implementation (SPARK-31412, building on the redesign of SPARK-23128) moved re-planning into the SQL planner as `AdaptiveSparkPlanExec` with query stages, which is why it can change joins and not only partition counts.

> **Interview:** "Is it safe to leave AQE on everywhere?" Good answer: yes for batch SQL and DataFrame work; it is on by default and the cost is small. Know the exceptions: it does not touch stateful streaming, it cannot fix first-stage scans or aggregation skew, and its choices depend on settings that interact (`initialPartitionNum`, `parallelismFirst`, advisory size). When a job misbehaves, compare initial and final plan, then turn AQE off for that query to see whether it is the cause. Do not read "AQE is on" as "skew and partitioning are solved".
:::

::: check
?? Why can AQE not help the first stage of a query?
There is no upstream shuffle to produce exact statistics; the scan's partitioning is decided from file sizes and `maxPartitionBytes` before execution.

?? A `groupBy` on a hot key is slow with AQE on. Why, and what next?
AQE's skew handling applies to joins and rebalance, not aggregations. Use a two-stage aggregation with a salt column, or process the hot keys separately.

?? Why is AQE not used for stateful streaming aggregations?
State is stored per shuffle partition number, so that number must not change between micro-batches; AQE would change it.
:::

::: resources
- Docs: [AQE (official)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · full setting list and defaults
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · AQE default change in 3.2 and the 4.3 join rule changes
- Article: [SPARK-23128: The basic framework for the new Adaptive Query Execution](https://issues.apache.org/jira/browse/SPARK-23128) · the design discussion before 3.0
- Article: [SPARK-9850: Adaptive execution in Spark](https://issues.apache.org/jira/browse/SPARK-9850) · the first adaptive execution proposal
- Repo: [SparkSessionExtensions.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/SparkSessionExtensions.scala) · injection points for query stage rules
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Is AQE on? | `spark.sql.adaptive.enabled`, `true` by default since 3.2 (introduced in 3.0) |
| What does it learn from? | Exact bytes per reduce partition and row counts of finished shuffle and broadcast stages |
| Plan markers | `AdaptiveSparkPlan isFinalPlan=true`, `ShuffleQueryStage`, `BroadcastQueryStage`, `ResultQueryStage` |
| Reduce-side rewrites | `AQEShuffleRead coalesced`, `local`, `skewed` |
| Coalesce target | `advisoryPartitionSizeInBytes` 64 MB, but `parallelismFirst=true` (default) computes a smaller one |
| Initial partition count | `coalescePartitions.initialPartitionNum`, unset so equals `spark.sql.shuffle.partitions` (200) |
| Coalesce bounds | `minPartitionSize` 1 MB, `maxReducerPartitionsPerTask` unlimited |
| Runtime broadcast | `adaptive.autoBroadcastJoinThreshold`, follows the static 10 MB; `-1` disables |
| Local shuffle read | `localShuffleReader.enabled` `true`; appears after a broadcast conversion |
| Shuffled hash join | `maxShuffledHashJoinLocalMapThreshold` `0b` (off); must be at least the advisory size |
| Skew test | Larger than 5 x median and larger than 256 MB (`skewedPartitionFactor`, `skewedPartitionThresholdInBytes`) |
| Skew fix | Split by map-output ranges, replicate the other side; joins only |
| Rebalance | `REBALANCE` hint, `optimizeSkewsInRebalancePartitions.enabled` `true`, small-piece factor 0.2 |
| Empty input | `AQEPropagateEmptyRelation` removes dependent subtrees |
| Not covered | First scan stage, aggregation skew, `repartition(n)`, stateful streaming |
| Diagnose | SQL tab final plan; reduce-stage task count vs shuffle partitions; `spark.sql.planChangeLog.level` |

### Practice

::: try
**1. Predict the plan.** A job sets `spark.sql.shuffle.partitions=1000` and groups 50 MB of data by a column on a 4-core local session. How many tasks does the reduce stage run with AQE on, and what appears in the plan?
:::

?? Answer to 1
A handful (one task for 50 MB), because the computed target is at least the 1 MB floor and the data is tiny. The final plan shows `Exchange hashpartitioning(..., 1000)` with `AQEShuffleRead coalesced` above its `ShuffleQueryStage`.

::: try
**2. Choose the settings.** A shared cluster runs many jobs; a nightly job shuffles about 6 TB and the reduce tasks spill. Which settings do you change, and to what?
:::

?? Answer to 2
Raise `spark.sql.shuffle.partitions` (or `initialPartitionNum`) so partitions are below the target, for example 4,000 to 8,000 for 6 TB; keep the advisory size at 64 MB or lower it to 128 MB-class sizes only if tasks still spill; set `parallelismFirst=false` so the 64 MB target is used on a shared cluster. Check the final plan and task counts afterwards.

::: try
**3. Production incident.** A join stage shows 399 tasks finishing in 40 seconds and one in 38 minutes. AQE is on and `isSkewJoin` never appears. List your checks in order.
:::

?? Answer to 3
(1) Confirm the slow stage is the join, not a later aggregation. (2) Read the largest shuffle read against the median in the stage summary; if it is under 256 MB or under 5 times the median, lower `skewedPartitionThresholdInBytes` and `skewedPartitionFactor`. (3) Check the join type allows splitting that side. (4) Check whether the heavy key is null or a default value; filter or process it separately. (5) If both sides are skewed or the plan is an aggregation, salt the key. (6) Verify with the final plan that `SortMergeJoin(skew=true)` appears and the task times flatten.

::: try
**4. Write evenly sized files.** A daily job writes a table partitioned by `day` from skewed data and leaves a few 4 GB files and many tiny ones. Fix it with one hint.
:::

?? A solution to 4
Add a rebalance on the partition column before the write:

```sql
INSERT OVERWRITE TABLE events SELECT /*+ REBALANCE(day) */ * FROM staging
```

AQE splits the skewed partitions toward the advisory size and merges the small ones, so output files are close to the target size.

### What comes next

Everything AQE measures comes out of the shuffle, and everything it re-plans is shaped by it. [Shuffle internals](#shuffle) opens that box: which writer runs, what files land on disk, how reducers fetch blocks, the shuffle service and push-based shuffle, and how to size partitions when the numbers in the UI look wrong.
