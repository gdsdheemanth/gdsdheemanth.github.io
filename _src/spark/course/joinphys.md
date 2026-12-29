This section is for engineers who already write DataFrame joins and now need to know what Spark actually runs when it executes one. It assumes the plan vocabulary from [Query plans and the Spark UI](#plan), the cost-based and rule-based rewrites from [Catalyst](#catalyst), the exchange and stage mechanics from [Shuffle](#shuffle) and the memory model from [Memory management](#memory). A join is where those four ideas meet: the optimizer picks an algorithm, the algorithm decides what crosses the network, and the memory model decides whether it survives.

**What you will be able to do afterwards**

- Name the five physical join operators, draw the data movement of each, and say which one a given query will get and why.
- Read a join node in `explain()` or the SQL tab (build side, join type, whether an `Exchange` sits underneath) and tell whether it is the right choice.
- Predict which side may be broadcast for each join type, and explain why a hint was ignored.
- Fix a slow join with the right tool: a hint, a threshold, pre-aggregation, a bucket key, a storage-partitioned layout, or a runtime filter.
- Answer the interview questions on thresholds, limits, outer-join rules and `preferSortMergeJoin` with numbers and mechanism.

**The mental model.** Every equi-join needs matching keys to meet on the same machine. There are only three ways to arrange that: copy the small table everywhere (broadcast), move both tables so equal keys land together (shuffle, then hash or sort), or discover that the data already sits that way (bucketing, storage-partitioned join). Everything else in this section is the cost of each arrangement and the rules the planner uses to pick one. Joins with no equality condition have no key to arrange around, so Spark falls back to comparing pairs, which is why they are the usual cause of jobs that never finish.

[[fig:joins]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The algorithms

Spark has five physical join families. Three serve equality joins and differ in what they move: broadcast hash join moves the small table, shuffle hash join and sort-merge join move both tables. One serves joins without equality, and one avoids the movement altogether because the storage layout already did the work. This group explains each operator from the inside, so that a node name in a plan tells you the memory profile, the network cost and the failure mode before you open a single metric.

### Broadcast hash join

::: plain
A broadcast hash join is like handing every waiter a copy of the menu instead of sending every diner to one central counter. The small table is copied to everyone who does the work, so the big table never has to move.
:::

The operator is `BroadcastHashJoinExec`. Its two children are the streamed side (the large table, read where it already sits) and a `BroadcastExchangeExec` over the build side. The sequence is:

1. The build side is executed as an ordinary job and its rows are collected **to the driver**.
2. The driver turns them into a `HashedRelation`: a `LongHashedRelation` when the single join key is an integral type, otherwise an `UnsafeHashedRelation` keyed by the binary row. Both live in Tungsten memory, not as Java objects.
3. The relation is broadcast with the torrent-style broadcast mechanism: executors fetch blocks from the driver and from each other, so the driver does not serve N full copies.
4. Each task of the streamed side reads its own partition, probes the local hash table per row, and emits matches. The streamed side is not shuffled, not sorted and not repartitioned. Its partitioning and any sort order it had survive the join.

That last point is the real prize. Skew on the big side is harmless, because rows are never grouped by key, and the stage boundary below the join disappears. In `explain()` you see no `Exchange` under the large side:

```python
a = spark.range(1_000_000)
b = spark.range(100).withColumnRenamed("id", "k")
a.join(b, a.id == b.k).explain()
# BroadcastHashJoin [id#0L], [k#3L], Inner, BuildRight, false, false
# :  +- Range (0, 1000000, ...)
# +- BroadcastExchange HashedRelationBroadcastMode(...)
#       +- Range (0, 100, ...)
```

`BuildRight` names the broadcast side. The planner picks it automatically when the build side's estimated size is under `spark.sql.autoBroadcastJoinThreshold` (default 10 MB on Spark 4.3.0), or when you ask with the `BROADCAST` hint or `F.broadcast(df)`. The estimate comes from file sizes and table statistics, so a 9 MB Parquet file that expands to 200 MB of rows can still pass the test.

Three limits bound a broadcast, and they fail differently:

| Limit | Value | How it fails |
|---|---|---|
| Cap on one broadcast | `spark.sql.maxBroadcastTableSize`, 8 GB by default (since 4.1.0; before that a fixed 8 GB), plus a row cap of 512 million rows (about 341 million for keys that are not a single long) | Job fails with a message that the table is larger than the cap |
| Collection to the driver | Driver heap, and `spark.driver.maxResultSize` for the collected bytes | Driver OOM or a result-size error before any executor starts joining |
| Build time | `spark.sql.broadcastTimeout`, 300 s | Timeout error while waiting for the broadcast future |
| Per-executor copy | Execution memory of each executor | Executor OOM, often only on the nodes hosting several tasks at once |

> **Pitfall:** The threshold compares against the *estimated* size of the plan, which is the size on disk or in statistics, not the size of the hashed relation. A hash table over wide rows is commonly several times larger than its Parquet bytes. A threshold of 1 GB is not "1 GB of memory"; it can mean several GB on the driver and on every executor.

> **Tip:** Make the small side small before raising any threshold. Filter its rows and prune its columns first: `dim.filter(...).select("store_id", "region")`. The optimizer re-estimates after the filter, and the result often drops under the default.

[[fig:joinphys_move]]

::: deeper
**Which side can be built.** A broadcast only works when the join can still produce every required row while seeing the build side whole on every task and the streamed side in pieces. That makes the preserved side of an outer join impossible to broadcast: if the left side of a left outer join were split across tasks and copied, a left row with no match would be emitted once per task or not at all. The rule is simple to state and a favourite interview question:

| Join type | Broadcastable side |
|---|---|
| Inner | Either |
| Left outer, left semi, left anti | Right only |
| Right outer | Left only |
| Full outer | Neither for broadcast hash join (plans use sort-merge) |

On Spark 4.3.0 a hint on the wrong side is silently dropped and the plan falls back to sort-merge. Broadcasting the right table of a right outer join gives `SortMergeJoin ... RightOuter` with two `Exchange` nodes, and the same for `F.broadcast` on either side of a full outer join.

**Where AQE changes the picture.** With adaptive execution on, a sort-merge join planned from a bad estimate is re-planned at the stage boundary once the real shuffle size of a side is known. `spark.sql.adaptive.autoBroadcastJoinThreshold` is unset by default on 4.3.0, so the static threshold applies at runtime too. The conversion cannot undo the map-side shuffle that already ran for the large side; the local shuffle reader at least avoids fetching it over the network. Planning a broadcast up front is cheaper than discovering one late.

**Failure shapes in the UI.** A broadcast that is too big usually shows as a long-running first job before the join stage, with the driver heap climbing in GC logs. A broadcast timeout shows as a job whose SQL-tab node `BroadcastExchange` has a data size and build time metric that dwarfs everything else: the build side was itself an expensive subquery. Raise the timeout only after you know why the build is slow.

> **Interview:** "Why would you not just set the threshold to 2 GB?" A strong answer: the threshold governs estimated bytes, but the cost is paid in the hashed form, which is several times larger, on the driver (collect, build, serialize) and on every executor (deserialize, hold during the whole stage). Beyond memory there is the 8 GB default cap (`spark.sql.maxBroadcastTableSize`), the 300-second build timeout and extra GC pressure on executors that also need execution memory for the large side. I would filter and project the dimension, check the estimate with `explain("cost")`, hint broadcast for a specific query rather than raise it globally, and rely on AQE for runtime conversion.
:::

::: check
?? Why is a broadcast hash join cheaper than a sort-merge join?
The large side is neither shuffled nor sorted. Each task probes an in-memory hash table of the small side against its existing partition, so the stage boundary and the network transfer of the large table vanish.

?? Which side can be broadcast in a right outer join, and what happens if you hint the other?
Only the left side. A hint on the preserved right side is ignored and Spark plans a sort-merge join instead.

?? Name two limits that apply even when the threshold is raised.
The cap on a single broadcast (8 GB by default), and the driver and executor memory needed to hold the hashed relation. The 300-second `spark.sql.broadcastTimeout` also applies to building it.
:::

::: resources
- Docs: [Join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints) · official reference for BROADCAST, MERGE, SHUFFLE_HASH and SHUFFLE_REPLICATE_NL
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast threshold and AQE settings
- Repo: [BroadcastHashJoinExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/joins/BroadcastHashJoinExec.scala) · the operator, build side and streamed side
- Repo: [BroadcastExchangeExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/exchange/BroadcastExchangeExec.scala) · collection, 8 GB check and timeout
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · where join selection lives in the planner
:::

### Shuffle hash join and sort-merge join

::: plain
When neither table is small enough to copy, both must be sorted into the same piles. Picture two decks of cards: you deal each deck into 200 piles by suit and rank, and then every pile is handled by one person. Shuffle hash join lets that person build an index from one pile and look cards up. Sort-merge join has them sort both piles and walk down them together.
:::

Both operators start identically: each side passes through an `Exchange hashpartitioning(key, N)` (N is `spark.sql.shuffle.partitions`, 200 by default, or whatever AQE coalesces it to), so that equal keys from both tables meet in the same reduce task. That is the full shuffle machinery from [Shuffle](#shuffle): map-side write, shuffle files, reduce-side fetch. What differs is the work each reduce task does afterwards.

**Sort-merge join** (`SortMergeJoinExec`). Each task sorts both of its partitions by the key, using the same `UnsafeExternalSorter` that powers `ORDER BY`, then advances two cursors. With sorted inputs the merge is a single linear pass: equal keys produce the cross product of the matching run on each side, and the smaller key's cursor advances. Memory use is bounded because a sorter that fills its pages spills sorted runs to disk and merges them, so only the current run of duplicate keys on one side has to be buffered. This is why sort-merge is the default for two large tables: it degrades slowly instead of failing. It supports every join type and needs only that the key type is orderable.

**Shuffle hash join** (`ShuffledHashJoinExec`). Each task builds a `HashedRelation` from its partition of the build side and streams the other side through it. There is no sort, which saves CPU, and for a one-sided small input it can be markedly faster. The price is that the whole build partition must fit in memory as a hash table. If it does not, there is no spill path in the operator: the task fails with an out-of-memory error. Skew makes this worse, since one hot key puts a huge group in one task.

The planner therefore only picks shuffle hash join when it is confident, or when you insist:

- `spark.sql.join.preferSortMergeJoin` is `true` by default. Setting it to `false` lets the planner choose shuffle hash join when one side is both small enough to build a local hash map (estimated per-partition size under the broadcast threshold times the partition count) and at least `spark.sql.shuffledHashJoinFactor` (3) times smaller than the other.
- The `SHUFFLE_HASH` hint requests it explicitly, and the build side is the hinted one.
- With AQE, `spark.sql.adaptive.maxShuffledHashJoinLocalMapThreshold` (default 0, meaning off) allows converting a sort-merge join to shuffle hash join when the largest post-shuffle partition is below the value.

Both operators produce a plan with an `Exchange` under each side. A tell-tale difference in `explain()`:

```text
ShuffledHashJoin [id#0L], [k#3L], Inner, BuildRight      SortMergeJoin [id#0L], [k#3L], Inner
:- Exchange hashpartitioning(id#0L, 200)                 :- Sort [id#0L ASC ...]
+- Exchange hashpartitioning(k#3L, 200)                  :  +- Exchange hashpartitioning(id#0L, 200)
                                                         +- Sort [k#3L ASC ...]
```

(Left: `hint("shuffle_hash")`. Right: `hint("merge")` or the default; the `Sort` nodes sit above the exchanges and are only present when the input is not already sorted.)

> **Pitfall:** Forcing `SHUFFLE_HASH` because it "is faster than sort-merge" on a benchmark and then running it on production data with a skewed key is a classic way to turn a slow job into a failing one. Sort-merge spills; hash does not.

> **Tip:** The honest signals for shuffle hash join are a clearly smaller build side whose per-partition size is a fraction of executor execution memory, and a sort that dominates the stage in the UI. Without both, stay with sort-merge.

::: deeper
**Why the build side matters.** Sort-merge treats both sides symmetrically. Shuffle hash join does not: it hashes the build side and streams the other, so choosing the smaller side as build is the difference between a modest hash table and an OOM. The planner picks build side by estimated size, honouring join-type rules (a left outer join builds the right side, since the left must be streamed to preserve its rows). Hints name the build side directly.

**Reading skew.** In a sort-merge join the Spark UI shows the tail: one task of the join stage with a shuffle read size and spill far larger than the median. Skewed-join handling in AQE splits such a partition on one side and replicates the other side's matching rows (the shuffle reader in the final plan is marked as skew-handling). On Spark 4.3.0 the rule (`OptimizeSkewedJoin`) matches sort-merge joins and shuffle hash joins, and also the streamed side of a broadcast hash join when the local shuffle reader is disabled. The full treatment is in [Adaptive Query Execution](#aqe).

**Memory accounting.** The hash table of a shuffle hash join and the sorter of a sort-merge join both draw from execution memory under the unified model in [Memory management](#memory), and they compete with other consumers in the same executor. Spilled bytes appear on the stage page as "Spill (memory)" and "Spill (disk)".

> **Interview:** "Sort-merge join is the default. When would you override it with a shuffle hash join, and what is the risk?" A strong answer: when one side is much smaller than the other but too large to broadcast, and its per-partition share fits easily in execution memory, since removing the sort on both sides saves CPU. The operator has no spill path, so skew or a mis-estimated size turns into task OOMs. I would apply the `SHUFFLE_HASH` hint to a specific join after confirming partition sizes in the UI, and prefer AQE's runtime conversion when the sizes are only known after the shuffle.
:::

::: check
?? Why does Spark prefer sort-merge join to shuffle hash join by default?
Sort-merge can spill to disk and handles any size, while shuffle hash join has no spill path and fails with an out-of-memory error when a partition's hash table does not fit.

?? What do the two shuffle-based joins have in common and where do they differ?
Both hash-partition and shuffle both sides by the join key. They differ in the reduce task: shuffle hash builds a hash table from one side and probes it, while sort-merge sorts both sides and merges.

?? Which settings make the planner more likely to choose shuffle hash join?
`spark.sql.join.preferSortMergeJoin=false` together with a small enough build side (at least `spark.sql.shuffledHashJoinFactor` times smaller), the `SHUFFLE_HASH` hint, or AQE's `maxShuffledHashJoinLocalMapThreshold`.
:::

::: resources
- Repo: [SortMergeJoinExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/joins/SortMergeJoinExec.scala) · the merge loop and buffered duplicate runs
- Repo: [ShuffledHashJoinExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/joins/ShuffledHashJoinExec.scala) · build side and hashed relation
- Docs: [Adaptive query execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · runtime join conversion and skew handling
- Book: [The Internals of Spark SQL: SortMergeJoinExec](https://books.japila.pl/spark-sql-internals/physical-operators/SortMergeJoinExec/) · operator walkthrough
:::

### Joins without equality: nested loops and Cartesian products

::: plain
If the rule is "match when the two numbers are within five of each other", there is no key to sort or file by. The only honest way is to take every card from one deck and compare it with every card of the other. That is cheap for twenty cards and impossible for twenty million.
:::

Hash and sort need a key: something where equal values mean "these two rows match". A condition like `a.ts BETWEEN b.start AND b.end`, `a.x < b.y`, or `a.name LIKE b.pattern` offers none, so Spark has two fallbacks, both quadratic in the number of pairs.

- **`BroadcastNestedLoopJoinExec` (BNLJ).** One side is broadcast, and for every row of the streamed side the operator loops over all build rows and evaluates the condition. The streamed side is not shuffled, so the cost is the pair count divided across all tasks. It supports every join type, with extra bookkeeping for outer joins (a set of matched build rows must be tracked across tasks). Spark 4.3.0 plans it for `a.id < b.k` with the small side broadcast: `BroadcastNestedLoopJoin BuildRight, Inner, (id#0L < k#3L)`. A plain `crossJoin` with one small side also gets BNLJ with join type `Cross`.
- **`CartesianProductExec`.** When neither side is small enough to broadcast, both sides' partitions are combined pairwise: with p and q partitions you get p times q tasks, each reading one partition from each side. It requires `spark.sql.crossJoin.enabled`, which is `true` by default on 4.3.0, so an accidental cross join no longer raises an error; you find it in the plan. The `SHUFFLE_REPLICATE_NL` hint requests this operator even when an equality exists, and the plan shows `CartesianProduct (id#0L = k#3L)`: the equality is just a filter on the product.

A very common production mistake is writing a join whose condition contains an `OR` or a function wrapped around a key, which removes the equi-join keys from the optimizer's view. `a.id = b.id OR a.alt_id = b.id` becomes a nested loop join with a huge pair count. The fix is to rewrite it as a union of two equi-joins, or to compute a normalized key on each side first.

**Turning a range into an equi-join.** The standard technique is to give both sides a coarse bucket key so each row only meets candidates in the same bucket. For event timestamps joined to sessions shorter than an hour, bucket by hour, explode each session into the hours it touches, and keep the exact range condition as a residual filter:

```python
ev = events.withColumn("hr", F.date_trunc("hour", "ts"))
se = sessions.withColumn("hr", F.explode(F.sequence(
        F.date_trunc("hour", "start"), F.date_trunc("hour", "end"), F.expr("INTERVAL 1 HOUR"))))
joined = ev.join(se, (ev.hr == se.hr) & (ev.ts >= se.start) & (ev.ts < se.end))
# one matching row for an event at 10:30 and a session 10:10 to 11:20
```

The join now has an equality (`hr`), so it becomes a hash or sort-merge join, and the range predicate runs only among rows that share an hour. The bucket width is a trade-off: wide buckets leave many candidates per key, narrow buckets multiply the exploded side. A sensible width is the typical interval length, so each interval spans one or two buckets.

[[fig:joinphys_pick]]

::: deeper
**Why the bucket trick is correct.** Every pair that satisfies the range condition must share at least one bucket, because an event inside a session has an hour that the session's sequence of hours covers. Duplicates cannot arise for one session and one event since the event has exactly one hour value. If events could themselves be intervals, both sides need exploding and you must deduplicate pairs that match in several buckets, for example by keeping only the bucket where the overlap starts.

**Skew in range joins.** A popular bucket (the Monday-morning hour) concentrates both sides on one task. Choose finer buckets for dense periods or add a second bucket dimension such as the customer or device id, which also makes selectivity higher. For the common point-in-time case (the latest right-side row at or before each left-side time), Spark 4.3 also has `ASOF JOIN` behind `spark.sql.join.asofJoin.enabled` (default `false`), planned as a `SortMergeAsOfJoin`; see [Joins: semantics and API](#joins).

**Other approaches.** A sort-based sweep can be written with window functions (previous-event lookups with `last(..., ignorenulls=True)` over an ordered window), which is the usual way to do "latest value at or before time t". For small build tables a broadcast nested loop join with a selective condition is acceptable, and the UI will show the join's `number of output rows` against the pair count. Spark 4.3.0 has no built-in range-join or point-in-time join operator, so these patterns remain the standard tools.

> **Interview:** "A job joins 50 million events to 2 million intervals on `ts BETWEEN start AND end` and never finishes. What happened and what do you do?" A strong answer: with no equality key the plan is a broadcast nested loop or Cartesian product, so work is the product of the two sizes. I would confirm in `explain()`, then add a coarse bucket key (time bucket, plus device id if available) to both sides, explode the interval side across the buckets it touches, join on bucket and re-apply the exact range predicate. That turns the join into an equi-join that scales, at the cost of duplicating interval rows across a few buckets.
:::

::: check
?? Why does `a.x < b.y` produce a nested loop join?
There is no equality, so nothing to hash or sort on. Spark must evaluate the condition for every pair of rows, broadcasting one side if it is small.

?? What is the difference between BroadcastNestedLoopJoin and CartesianProduct?
BNLJ broadcasts one side and streams the other without a shuffle. CartesianProduct pairs partitions of both sides in p times q tasks and is used when neither side can be broadcast.

?? How do you speed up an interval-overlap join?
Add a coarse bucket key to both sides, explode intervals across the buckets they cover, equi-join on the bucket and keep the exact range condition as a filter.
:::

::: resources
- Repo: [CartesianProductExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/joins/CartesianProductExec.scala) · pairwise partition combination
- Docs: [SQL reference: JOIN](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · join types and syntax
- Book: [The Internals of Spark SQL: JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the strategy that picks BNLJ or Cartesian as the last resort
- Blog: [Spark Internals stories: Join without pain](https://vinodkc.github.io/sparklearning/joins/join_optimization_patterns.html) · join optimisation patterns: broadcast, shuffled hash, bucketing, AQE conversion, skew, partition pruning
:::

## Choosing and avoiding the shuffle

The first group described what each algorithm does once chosen. This group is about the choice itself and about the techniques that make the expensive choices unnecessary: prefer a broadcast when you can, remove the shuffle when the layout allows, and shrink the inputs before the join runs. Most real join tuning is not about picking an exotic algorithm but about giving the planner a smaller, better-arranged problem.

### How the planner chooses

::: plain
Think of a dispatcher assigning trucks. If you named a truck, it goes. Otherwise the dispatcher asks: is the load small enough for a van? Does the route allow it? If nothing special fits, the big truck with the safe, slow route gets sent. Join selection works through the same short list, in a fixed order.
:::

Physical planning turns the optimized logical `Join` into a physical operator in the `JoinSelection` strategy. The order matters because earlier rules shadow later ones. For an equi-join (the condition yields join keys):

1. **Hints.** A join hint on a side requests an algorithm. `BROADCAST` (aliases `BROADCASTJOIN`, `MAPJOIN`), `MERGE` (aliases `SHUFFLE_MERGE`, `MERGEJOIN`), `SHUFFLE_HASH` and `SHUFFLE_REPLICATE_NL` are tried in that order of precedence when both sides carry hints. A hint is honoured only if the join type permits it (the broadcastable-side table above); otherwise the planner moves on as if the hint were absent.
2. **Broadcast by size.** If a side's estimated size is at or under `spark.sql.autoBroadcastJoinThreshold` and that side can be built for this join type, use `BroadcastHashJoinExec`. When both qualify, the smaller wins.
3. **Shuffle hash.** If `preferSortMergeJoin` is false, or a hint demanded it, and a build side is small enough per partition, use `ShuffledHashJoinExec`.
4. **Sort-merge.** If the keys are orderable, use `SortMergeJoinExec`.
5. **Fallback.** With no equi-join keys, `BroadcastNestedLoopJoinExec` if either side may be broadcast, otherwise `CartesianProductExec` for inner-like joins, otherwise nested loop over a forced broadcast.

The size estimates come from the logical plan statistics. Without table statistics, file-based sources report file sizes, and each operator above (filter, project, aggregate) scales the estimate by a rule of thumb. With `ANALYZE TABLE ... COMPUTE STATISTICS` and column statistics, and with `spark.sql.cbo.enabled`, the estimates sharpen. If a filter's selectivity is unknown, Spark does not shrink the estimate much, so a dimension filtered down to 5 MB can still look like 500 MB to the planner and miss the broadcast. A hint overrides that.

Hints in practice use either the DataFrame API or SQL comments, and an invalid one is ignored rather than failing:

```python
fact.join(dim.hint("broadcast"), "k")                      # same as F.broadcast(dim)
spark.sql("SELECT /*+ MERGE(f, d) */ * FROM f JOIN d USING (k)")
# a hint on the preserved side of an outer join is dropped:
a.join(F.broadcast(b), a.id == b.k, "right").explain()    # SortMergeJoin ... RightOuter
```

At runtime, **AQE** can overrule the static choice using real statistics from completed shuffle stages. It converts a sort-merge join to a broadcast hash join when a side turns out under the threshold, optionally to shuffle hash join when partitions are small (`maxShuffledHashJoinLocalMapThreshold`, off at 0), coalesces small post-shuffle partitions and splits skewed ones. These conversions are visible in the final plan in the SQL tab as `AdaptiveSparkPlan isFinalPlan=true`.

> **Pitfall:** Hints are per join and per table alias or name. `F.broadcast(df)` on a DataFrame that was later aliased or joined away can lose its hint; check the final `explain()` rather than trusting the call site.

> **Tip:** Hints are an escape hatch, not a design. If you repeatedly need `BROADCAST` on a dimension, fix the cause (stale or missing statistics, a filter the optimizer cannot estimate) or raise the threshold so the planner does it consistently.

::: deeper
**The settings interviewers probe.** The table lists the defaults confirmed on 4.3.0.

| Setting | Default | What it does |
|---|---|---|
| `spark.sql.autoBroadcastJoinThreshold` | 10 MB | Static ceiling on a broadcast side's estimated size; `-1` disables auto-broadcast |
| `spark.sql.adaptive.autoBroadcastJoinThreshold` | unset (falls back to the static value) | Runtime ceiling used by AQE after shuffle statistics exist |
| `spark.sql.broadcastTimeout` | 300 s | Wait time for the broadcast to be built |
| `spark.sql.join.preferSortMergeJoin` | true | When false, the planner may choose shuffle hash join |
| `spark.sql.shuffledHashJoinFactor` | 3 | How many times smaller the build side must be |
| `spark.sql.adaptive.maxShuffledHashJoinLocalMapThreshold` | 0 (off) | AQE may convert to shuffle hash join under this per-partition size |
| `spark.sql.crossJoin.enabled` | true | Whether implicit Cartesian products are allowed |
| `spark.sql.bucketing.coalesceBucketsInJoin.enabled` | false | Join bucketed tables whose bucket counts differ by an integral factor |
| `spark.sql.optimizer.dynamicPartitionPruning.enabled` | true | Dynamic partition pruning |

**Statistics as the real input.** Because step 2 depends on the estimate, the number you want to know is what the planner believes, not the file size. `df.explain("cost")` prints `sizeInBytes` per node. Join order decisions (with CBO on) and broadcast decisions both read it; see [Catalyst](#catalyst) for how statistics flow.

**Null-aware and semi joins.** Left semi and left anti joins (`EXISTS`, `IN`, `NOT EXISTS`) are physical join types with the same operators, and only the right side can be built. `NOT IN` has three-valued-logic subtleties, so its planning is special-cased and can degrade to a nested loop if the optimizer cannot prove the build side has no nulls; prefer `NOT EXISTS` with an equality when you can.

> **Interview:** "Walk me through how Spark picks a join strategy and why your hint was ignored." A strong answer: hints first, but only if the join type allows that side to be built, for example never the left side of a left outer join or either side of a full outer join. Then size-based broadcast using the estimated size against the threshold, then shuffle hash only when `preferSortMergeJoin` is off or hinted, then sort-merge for orderable keys, and nested loop or Cartesian when there are no equi-keys. AQE can later convert a sort-merge to a broadcast once real sizes are known. I debug with `explain("cost")` to see the estimate the planner used.
:::

::: check
?? In what order does Spark consider join strategies?
Valid hints, then broadcast by size, then shuffle hash (if allowed), then sort-merge, and for joins with no equality keys broadcast nested loop or Cartesian product.

?? A dimension filtered down to a few MB still did not broadcast. Why, and what are two fixes?
The planner's estimate did not shrink enough after the filter (missing statistics or an inestimable predicate). Add a `BROADCAST` hint, or gather statistics and let AQE convert at runtime.

?? What does AQE add to join selection?
It re-plans using real shuffle statistics: sort-merge to broadcast hash when a side is small, optionally to shuffle hash, plus skew splitting and partition coalescing.
:::

::: resources
- Docs: [Join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints) · the official hint reference and precedence
- Book: [The Internals of Spark SQL: JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the strategy rule by rule
- Book: [The Internals of Spark SQL: join strategy hints](https://books.japila.pl/spark-sql-internals/hints/join-strategy-hints/) · how hints are resolved in the plan
- Blog: [Spark Internals stories: How Spark chooses a join](https://vinodkc.github.io/sparklearning/joins/how_spark_chooses_a_join.html) · the selection path with worked examples
- Repo: [SparkStrategies.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/SparkStrategies.scala) · `JoinSelection` source
:::

### Joins without a shuffle: bucketing and storage-partitioned joins

::: plain
If two shelves of files were already sorted into the same numbered drawers by customer, a clerk can open drawer 7 of each shelf and match them directly. Nobody has to move anything. Bucketing and storage-partitioned joins are agreements about drawers, made at write time so that the join is cheap at read time.
:::

A shuffle exists to co-locate equal keys. If the *storage layout* already did that, the planner can see it as a property of the scan (its output partitioning) and skip the `Exchange`. Spark has two mechanisms, for two kinds of table.

**Bucketed tables (the built-in file sources).** A table written with `bucketBy(n, col)` hashes the column into n buckets with Spark's own hash function and writes each bucket as separate files, optionally sorted within a bucket by `sortBy`. A join between two tables bucketed on the join key with the *same bucket count* reads bucket i of each side together, with no `Exchange` on either side. Bucketing needs a catalog table (`saveAsTable`), not a plain path. With `spark.sql.sources.bucketing.enabled` (true) the planner uses the layout.

```python
for n in ("a", "b"):
    spark.range(1_000_000).write.bucketBy(8, "id").sortBy("id").saveAsTable(n)
spark.table("a").join(spark.table("b"), "id").explain()
# SortMergeJoin [id], [id], Inner
# :- Sort [id ASC ...]  +- FileScan parquet a[...] Bucketed: true
# +- Sort [id ASC ...]  +- FileScan parquet b[...] Bucketed: true      (no Exchange)
```

(Run with `spark.sql.autoBroadcastJoinThreshold=-1` to keep the demo from broadcasting.) The `Sort` nodes remain in that run because each bucket was written as several files; a bucket with one sorted file per bucket lets the sort disappear as well. The `Bucketed: true` flag on the scan is the proof. A join against a table with a different layout, or with bucket counts that differ, falls back to shuffling unless `spark.sql.bucketing.coalesceBucketsInJoin.enabled` is turned on and the counts differ by an integral factor.

Bucketing pays off when the same big table is joined, grouped or windowed on the same key many times, because the up-front write cost is amortised. It is a poor fit when the data is queried by many different keys, when the key is skewed (one bucket holds the hot key), or when many small writers produce thousands of tiny files (up to writers times buckets).

**Storage-partitioned join (SPJ).** For DataSource V2 tables such as Iceberg, the connector reports how its data is partitioned through the V2 partitioning interfaces, and Spark treats that as a `KeyGroupedPartitioning`. When both sides are partitioned compatibly on the join keys (same transform, like `bucket(16, customer_id)`, and matching partition values), the planner reuses that partitioning and joins group to group without an exchange. This is the modern, portable form of bucketing: it works over table formats and transforms (`bucket`, `years`, `days`, `identity`) instead of Spark's file-level convention.

The relevant settings, with their defaults on 4.3.0:

| Setting | Default | Purpose |
|---|---|---|
| `spark.sql.sources.v2.bucketing.enabled` | true | Allow SPJ at all |
| `spark.sql.sources.v2.bucketing.pushPartValues.enabled` | true | Handle sides whose partition values differ by padding the missing ones with empty partitions |
| `spark.sql.sources.v2.bucketing.partiallyClusteredDistribution.enabled` | false | Split a skewed partition on one side and replicate the matching partition of the other |

> **Pitfall:** SPJ only applies when the connector reports its partitioning, both tables use a compatible transform and the join (or aggregation) is on the partition columns. A table partitioned by `days(ts)` joined on `customer_id` is not co-partitioned for that join. Always confirm by looking for the absence of an `Exchange` below the join.

> **Tip:** Choose the transform for the join you care about most, and pick the bucket count as a power of two that is a multiple of the other table's count, so compatibility holds when one table is later rewritten with more buckets. See the lakehouse notes in the [Data Engineering course](index.html#lakehouse) for table-format layout.

::: deeper
**Why `Exchange` disappears.** Each physical operator declares `requiredChildDistribution` (a join requires `ClusteredDistribution(keys)` on each side) and each child reports `outputPartitioning`. The `EnsureRequirements` rule inserts an `Exchange` only where the child's partitioning does not *satisfy* the requirement. A bucketed scan reports `HashPartitioning` on the bucket columns with the bucket count as the number of partitions, which satisfies the requirement, so nothing is inserted. For SPJ, the scan reports `KeyGroupedPartitioning`; extra rules reconcile the partition values on both sides.

**Fragile points.** Bucketed layouts break silently when someone casts the join column, joins on an expression of it, or uses a different bucket count: the plan quietly returns to full shuffles and nobody sees a failure, only a slower job. Add a plan assertion in tests for hot pipelines. For SPJ, new data written by a different engine with a different partition spec produces incompatible partitioning.

**Hive-style bucketing is not the same.** Hive uses a different hash function, so tables written by Hive are not co-bucketed with tables written by Spark, even when the counts match.

> **Interview:** "How do you avoid shuffles for a join between two huge tables joined daily on `customer_id`?" A strong answer: arrange for the layout to co-locate the key at write time. For Iceberg with Spark, partition both tables with the same `bucket(N, customer_id)` transform so the storage-partitioned join applies; for classic Spark tables, bucket both on the key with the same bucket count and sort within buckets. Then verify in `explain()` that no `Exchange` sits under the join. The trade-offs are write complexity, small-file risk, and dependence on both tables staying aligned.
:::

::: check
?? What must be true for two bucketed Spark tables to join without a shuffle?
Both are catalog tables bucketed on the join key with the same bucket count (or counts differing by an integral factor with coalescing enabled), and bucketing support is on.

?? How does a storage-partitioned join differ from a bucketed join?
It uses the partitioning reported by a DataSource V2 table (for example Iceberg bucket transforms) as `KeyGroupedPartitioning` rather than Spark's file-source bucket convention, so it works across table formats.

?? How do you confirm a join skipped the shuffle?
There is no `Exchange` under either side of the join node in `explain()`; bucketed scans also show `Bucketed: true`.
:::

::: resources
- Docs: [Storage partition join](https://spark.apache.org/docs/latest/sql-performance-tuning.html#storage-partition-join) · official explanation and configuration
- Book: [The Internals of Spark SQL: storage-partitioned joins](https://books.japila.pl/spark-sql-internals/storage-partitioned-joins/) · KeyGroupedPartitioning and the rules involved
- Book: [The Internals of Spark SQL: bucketing](https://books.japila.pl/spark-sql-internals/bucketing/) · bucketed tables, bucket pruning and the join rules
- Docs: [Iceberg partitioning and bucket transforms](https://iceberg.apache.org/docs/latest/partitioning/) · the transforms SPJ relies on
- Repo: [EnsureRequirements.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/exchange/EnsureRequirements.scala) · where an Exchange is added or skipped
:::

### Runtime filters and shrinking the inputs

::: plain
The cheapest row to join is one you never read. Before checking everyone against a guest list, you can cross out the names that obviously are not invited, or rule out whole buildings that nobody on the list lives in. Runtime filters do that for joins while the query is running.
:::

When the planner cannot avoid a join, it can make the big side smaller. Spark has two runtime mechanisms that use the result of the small, filtered side to prune the big side, plus plain query-shaping techniques that work in any version.

**Dynamic partition pruning (DPP).** Take a star schema: a fact table partitioned by `date_key` joined to a dimension filtered by `year = 2025`. Static partition pruning cannot help, because the filter is on the dimension, not on a fact partition column. DPP inserts a `DynamicPruningSubquery` on the fact scan: the filtered dimension is evaluated first, its distinct join-key values are collected, and the fact scan reads only the partitions whose `date_key` is in that set. With `spark.sql.optimizer.dynamicPartitionPruning.reuseBroadcastOnly` (true) it is applied when the dimension side is already being broadcast, so the pruning list costs nothing extra: the same broadcast result feeds the scan. It needs a partitioned fact table, a join on the partition column, and a selective filter on the other side.

**Runtime bloom filters.** For tables that are not partitioned on the join key, the optimizer can inject a bloom filter: a compact bitset built from the join keys of the small, filtered side. The big side applies `might_contain` on the filter immediately after its scan, so non-matching rows are discarded before the shuffle. A bloom filter has false positives but never false negatives, so the join result stays correct; surviving false positives are removed by the join itself. In a plan it looks like this, trimmed:

```text
SortMergeJoin [id], [id], Inner
:- Filter (id < 5 AND might_contain(Subquery scalar-subquery#47, xxhash64(id, 42)))
:     :  +- Subquery scalar-subquery#47
:     :     +- ObjectHashAggregate [bloom_filter_agg(xxhash64(id, 42), 1000000, 8388608, ...)]
:     +- FileScan parquet a[id, v]
+- Exchange hashpartitioning(id, 8)
```

The injection is guarded by thresholds, because building the filter has a cost. On 4.3.0 `spark.sql.optimizer.runtime.bloomFilter.enabled` is true, the creation side must be at most `creationSideThreshold` (10 MB) and the big side's scan at least `applicationSideScanSizeThreshold` (10 GB), with `expectedNumItems` defaulting to 1,000,000. For a small demo the application threshold must be lowered before the filter appears.

[[fig:joinphys_rtf]]

**Pre-aggregate before the join.** Spark does not push an aggregate below a join on its own. If the question is total spend per customer, aggregate the 2-billion-row fact table to one row per customer (20 million rows) *before* joining customer attributes. The join then processes the small result, and the shuffle moved by the aggregate is far smaller than the one the join would have needed. The same idea applies on both sides: group the many side down to the join grain, and do not join a many-to-many pair just to aggregate afterwards.

**Shape the inputs.** Select only the needed columns before the join so shuffle rows are narrow, filter early (and make filters pushdown-friendly so they reach the scan), and remove join keys that are null if they cannot match, since all null keys in an inner join land on one reduce task in a skewed key distribution. Check the SQL tab afterwards: the join's `number of output rows` should be close to what you expected, and the shuffle write size on each side should have dropped.

> **Pitfall:** DPP and bloom filters are optimizer decisions, not guarantees. A non-selective dimension filter, a fact table not partitioned on the join key or a join on a derived expression produces no pruning. Look for `dynamicpruningexpression` on the scan or `might_contain` in the plan before assuming they fired.

> **Tip:** Think "what does the join output as a fraction of its input". If the output is tiny, a runtime filter or an earlier semi-join (`left_semi` on the filtered keys) removes most of the input cheaply; if the output is larger than the input, the join is multiplying rows and you should check key uniqueness.

::: deeper
**DPP with and without broadcast.** When `reuseBroadcastOnly` is true, the pruning subquery piggybacks on the broadcast exchange of the dimension: the `SubqueryBroadcastExec` reads keys from the same `BroadcastExchange` the join uses. If the dimension is not broadcast, the setting keeps DPP off for that join, because running the dimension twice would cost more than it saves. Setting it to false permits a separate pruning subquery in that case, at the price of evaluating the dimension twice. DPP and AQE work independently of each other: it is an optimizer rule (`PartitionPruning`), not a runtime re-plan.

**Bloom filters versus DPP.** DPP removes whole partitions or files before they are read; the bloom filter removes rows only after they are decoded, so it saves shuffle and downstream CPU but not scan I/O. Combine them: DPP for I/O, bloom for shuffle volume. Both rely on the other side being selective.

**Cost accounting.** A bloom filter needs a scan of the creation side first, so the creation-side threshold ensures it is built from a small input, and the 10 GB application-side threshold ensures there is enough shuffle to be saved to justify the extra scan. Tuning these numbers changes when the optimizer considers the trade worthwhile.

> **Interview:** "A star-schema query joins a 5 TB fact table to a filtered dimension and is slower than expected. What do you look for?" A strong answer: first whether the fact table is partitioned on the join key and whether `dynamicpruningexpression` appears on the scan, since that is the cheapest win. If not partitioned, whether a bloom filter was injected, and if the thresholds blocked it. Then whether the dimension broadcast (no `Exchange` under the fact side), whether the join output is far smaller than the scan, and whether pre-aggregating or projecting columns before the join would shrink the shuffle. Finally I would check skew on the join key in the UI.
:::

::: check
?? What does dynamic partition pruning do and what does it need?
It evaluates the filtered dimension first and prunes the fact table's partitions at runtime. It needs the fact table partitioned on the join column, a join on that column and a selective filter on the other side.

?? How does a runtime bloom filter differ from DPP?
It prunes rows rather than partitions, after the scan and before the shuffle, so it saves shuffle and CPU but not read I/O. It works on non-partitioned data.

?? Why aggregate before joining?
It reduces the rows the join must shuffle and process to the join grain, so a billion-row fact table joined to a customer table becomes a join of one row per customer.
:::

::: resources
- Book: [The Internals of Spark SQL: dynamic partition pruning](https://books.japila.pl/spark-sql-internals/dynamic-partition-pruning/) · the DPP rule and its subquery
- Blog: [Spark Internals stories: Join without pain](https://vinodkc.github.io/sparklearning/joins/join_optimization_patterns.html) · join patterns including bucketing, AQE conversion, skew handling and partition pruning
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · adaptive execution and join settings
- Repo: [InjectRuntimeFilter.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/InjectRuntimeFilter.scala) · where bloom filters are injected
- Docs: [SPARK-11150: Dynamic partition pruning](https://issues.apache.org/jira/browse/SPARK-11150) · the original design discussion

:::

## Wrap-up

### Cheat sheet

| Situation | What to do or remember |
|---|---|
| Large table joined to small dimension | Broadcast hash join; filter and project the dimension first |
| Auto-broadcast limit | `spark.sql.autoBroadcastJoinThreshold`, 10 MB; estimate, not hashed size |
| Limits of a broadcast | 8 GB default cap, driver and executor memory, 300 s `broadcastTimeout` |
| Left outer join | Only the right side can be broadcast |
| Right outer join | Only the left side can be broadcast |
| Full outer join | No broadcast; sort-merge or shuffle hash |
| Two large tables | Sort-merge join: shuffle, sort, merge; spills |
| Shuffle hash join | No sort but no spill path; build side must fit per partition |
| Allowing shuffle hash | `preferSortMergeJoin=false` plus a build side 3 times smaller, or the hint |
| No equality condition | Broadcast nested loop or Cartesian product; add an equi-key |
| Interval overlap | Bucket key plus exploded ranges plus residual range filter |
| Choice order | Hints, broadcast by size, shuffle hash, sort-merge, nested loop |
| AQE | Converts to broadcast or shuffle hash with real statistics, splits skew |
| Co-bucketed tables | Same bucket count on the join key, no Exchange; `Bucketed: true` |
| Storage-partitioned join | DSv2 tables with compatible partitioning, no Exchange |
| Star schema | DPP prunes fact partitions via the filtered dimension |
| Non-partitioned big side | Runtime bloom filter, thresholds 10 MB and 10 GB |
| Many-to-one totals | Pre-aggregate the many side before joining |

### Practice

::: try
Create two `spark.range` DataFrames of very different sizes and print `explain()` for an inner join with no hint, with `hint("merge")`, with `hint("shuffle_hash")` and with a join condition `a.id < b.k`. Name the operator and the build side in each case.
:::

?? Answer to 1
The unhinted join broadcasts the small side (`BroadcastHashJoin ... BuildRight`). `merge` gives `SortMergeJoin` with an `Exchange` under each side. `shuffle_hash` gives `ShuffledHashJoin ... BuildRight` with the same two exchanges and no `Sort`. The `<` condition has no keys, so it is `BroadcastNestedLoopJoin BuildRight` with the small side broadcast.

::: try
Given `small` (30 MB) and `big` (200 GB), predict the plan for `big.join(F.broadcast(small), "k", "left")` and for `F.broadcast(big).join(small, "k", "left")`, and say why they differ.
:::

?? Answer to 2
The first broadcasts `small`: it is the right, non-preserved side of a left outer join, so `BroadcastHashJoin ... BuildRight` is valid. In the second the hint is on `big`, the left side, which a left outer join must preserve; the hint is ignored and the plan shows a `SortMergeJoin ... LeftOuter` with an `Exchange` under each side.

::: try
Production task: a nightly job joins 4 billion clickstream rows to 300 million sessions and takes three hours, with one task running far longer than the rest. List the checks and changes you would make, in order.
:::

?? A solution to 3
1. Open the SQL tab and find the join node: confirm it is a sort-merge join and read the shuffle read size distribution of the join stage (median versus max).
2. If one task dominates, check key skew (counts per key, null keys) and rely on AQE skew handling, isolate hot keys or salt them; see [Adaptive Query Execution](#aqe).
3. Shrink inputs: select only needed columns, filter early, pre-aggregate clicks to the session grain if only totals are needed.
4. Check statistics and `explain("cost")`; if one side is small after filtering, hint broadcast.
5. If this is a daily join on the same key, align the storage: bucket or partition both tables on the join key (bucketed tables or SPJ) and confirm the Exchange is gone.
6. Re-measure: spill, shuffle bytes and the longest task duration.

::: try
Two Iceberg tables are partitioned by `days(ts)` but are joined daily on `account_id`. A colleague suggests enabling storage-partitioned join. What do you tell them and what would you change?
:::

?? Answer to 4
SPJ needs both tables partitioned compatibly on the join keys, and `days(ts)` does not co-locate `account_id`, so enabling the setting will not remove the shuffle. Add a `bucket(N, account_id)` partition transform to both tables with compatible bucket counts (keeping the day partitioning if needed), rewrite the data, and confirm that `explain()` shows no `Exchange` under the join. Weigh this against the small-file and rewrite cost.

::: try
Turn a join of `events(ts)` against `windows(start, end)` that currently shows `BroadcastNestedLoopJoin` into an equi-join, and state its two costs.
:::

?? A solution to 5
Add `hr = date_trunc('hour', ts)` to events; explode windows to one row per hour from `date_trunc('hour', start)` to `date_trunc('hour', end)`; join on `hr` plus the exact predicate `ts >= start AND ts < end`. Costs: the windows table grows by the average number of hours each window spans, and a hot hour concentrates work on one reduce task unless a second key (device or account) is added.

### What comes next

Joins are decided by how data is arranged, and arranging it is the job of [Partitioning, caching and checkpointing](#partition): the next section shows how partition counts, partitioners, `repartition` versus `coalesce`, and cached or checkpointed datasets decide the shuffles and recomputation that every join in this section pays for.
