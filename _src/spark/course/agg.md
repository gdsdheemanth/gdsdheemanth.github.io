This section is for engineers who can already write DataFrame transformations and read a physical plan, and who now want to know exactly what Spark does when a query says `GROUP BY` or `OVER (...)`. It assumes [Joins: semantics and API](#joins) (you know what a shuffle boundary looks like in `explain()`), [DataFrames: the structured API](#df) (columns, expressions, `groupBy`) and the idea from [Shuffle internals](#shuffle) that every wide operation writes map output files and fetches them on the reduce side. Most analytical interview questions are one of two things: an aggregation (count, sum, distinct, subtotals) or a window function (rank, running total, previous row), so this is one of the highest-value sections for a Data Engineer interview.

**What you will be able to do afterwards**

- Explain two-phase aggregation, say which operator (`HashAggregate`, `ObjectHashAggregate`, `SortAggregate`) a plan will use and why, and predict which aggregations are cheap and which are risky.
- Reason about distinct counts, `rollup`, `cube`, `GROUPING SETS`, `pivot` and `collect_list`, including the `Expand` operator behind them and the memory risks they carry.
- Describe how a window function executes (shuffle, sort, stream), choose between `ROWS` and `RANGE` frames, and avoid the default-frame bugs that appear in code reviews.
- Write the classic patterns from memory and explain their cost: top-N per group, latest record per key, sessions, streaks, year-over-year comparisons, percentiles.

**The mental model.** An aggregation **collapses** rows: all rows with the same key become one row, so Spark can shrink the data *before* the shuffle by combining rows inside each input task. A window function **keeps** every row and attaches a value computed from its neighbours, so there is nothing to shrink: all rows of a window partition must travel to the same task, be sorted, and be scanned in order. That one difference explains almost everything below: aggregations are usually cheap because partial results are small; windows are usually more expensive because the full data moves and is buffered; and both go wrong when one key owns most of the rows.

[[fig:twoPhaseAgg]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Aggregation

Aggregation is the most common wide transformation. The first topic follows one `groupBy` from the logical plan to the physical operators and shows why the shuffle that comes out of it is small. The second covers the aggregations that are *not* small or simple: distinct counts, subtotals with `rollup` and `cube`, pivots and collected lists, each of which changes the plan in a way you should recognise on sight.

### Two-phase aggregation and the three aggregate operators

::: plain
Imagine counting votes from 200 polling stations. Each station first counts its own ballots into a short tally sheet, then only the sheets travel to the central office, where they are added together. Nobody ships 10 million ballot papers; they ship 200 sheets of a few lines each. Spark does exactly this: every task tallies its own rows first, and only the tallies cross the network.
:::

**What the query looks like.** A typical aggregation is `orders.groupBy("country", F.to_date("ts").alias("d")).agg(F.count("*").alias("orders"), F.sum("amount").alias("revenue"), F.countDistinct("user_id").alias("buyers"))`. Several aggregates in one `agg()` call are computed in **one pass** over the data: Spark keeps one *aggregation buffer* per group holding the running state of every function (a count, a sum, a distinct set) and updates all of them as each row arrives. Aliases name the output columns; without them you get awkward names such as `sum(amount)` that break later SQL. Putting several aggregates in one `agg()` is always better than several separate `groupBy` calls, because separate calls would scan and shuffle the data once each.

**Why two phases.** Many aggregate functions are *decomposable*: the result for a union of groups can be computed from partial results of the parts. A sum is the sum of partial sums, a count is the sum of partial counts, an average is a (sum, count) pair. Spark exploits this by splitting every aggregate into two plan nodes around one shuffle:

1. **Partial aggregation** inside each input task: the task builds a hash table from grouping key to buffer and folds each of its rows into it. When it has seen all its rows it emits one row per distinct key it saw.
2. **Exchange**: the partial rows are hash-partitioned by the grouping key (`Exchange hashpartitioning(keys, N)`) and shuffled. This is the same mechanism covered in [Shuffle internals](#shuffle); only the small partial rows go through it.
3. **Final aggregation**: each reduce task merges the partial buffers it receives for its keys and evaluates the final expression (for an average, sum divided by count).

The consequence is that the shuffle volume of a decomposable aggregation is bounded by *number of input tasks × number of distinct keys per task*, not by the number of rows. Ten billion rows with 5,000 distinct countries per day shuffle a few million partial rows, not ten billion. This is the same idea as the `combiner` in MapReduce and the map-side combine of `reduceByKey` in the RDD API; it is also why `groupByKey` on RDDs is discouraged and a DataFrame `groupBy` is not (see [RDDs and the core API](#rdd)).

A real plan shows the split. With AQE off to keep it short:

```text
HashAggregate(keys=[country], functions=[sum(amount)])
+- Exchange hashpartitioning(country, 4), ENSURE_REQUIREMENTS
   +- HashAggregate(keys=[country], functions=[partial_sum(amount)])
      +- Project [country, amount]
         +- Scan ExistingRDD[country, city, amount, channel, user]
```

The lower node is the partial phase (`partial_sum`), the upper node the final phase. Read plans from the bottom: scan, project (column pruning), partial aggregate, exchange, final aggregate.

**Which operator runs the aggregation.** Spark has three physical aggregation operators, and the planner (`AggUtils` and the `Aggregation` strategy in the planner) picks one per aggregate:

| Operator | Used when | How it works | Failure mode |
|---|---|---|---|
| `HashAggregate` | Every aggregate buffer field is a fixed-width mutable type (sum, count, min, max, avg over numeric types) | Hash map of key to a fixed-size buffer kept in Tungsten binary format, generated code per query | Hash map too large: spills sorted runs and merges (sort-based fallback) |
| `ObjectHashAggregate` | Functions with a typed, object-valued buffer (`collect_list`, `collect_set`, `percentile_approx`) | Hash map whose values are JVM objects | Falls back to sorting after 128 keys per task by default, and a single huge object can exhaust memory |
| `SortAggregate` | Neither of the above applies, or `ObjectHashAggregate` is switched off | Sort by grouping key, then aggregate each run of equal keys | Needs a full sort, but uses little memory |

[[fig:agg_choose]]

`HashAggregate` is by far the fastest: its buffer is a few fixed-width columns inside an `UnsafeRow`, and the generated code updates it in place (see [Tungsten, code generation and columnar execution](#tungsten)). For small key counts the generated code also uses a fast first-level hash map (`spark.sql.codegen.aggregate.map.twolevel.enabled`, default `true`) in front of the general map. `ObjectHashAggregate` exists because functions like `collect_list` hold a growing Java object that cannot live in a fixed-width row. Its threshold `spark.sql.objectHashAggregate.sortBased.fallbackThreshold` (default `128`) bounds the number of keys held in the in-memory map before it switches to sorting; this is why `collect_list` can behave very differently on a handful of keys and on millions. The switch `spark.sql.execution.useObjectHashAggregateExec` defaults to `true`.

**Why `collect_list` is not cheap.** Its partial result is the list itself. Partial aggregation shrinks nothing (every row still ends up inside some list), the shuffle moves roughly all values, and the final phase builds one list per key in one task's memory. A skewed key makes one list gigabytes long. Use it only when the output genuinely needs the collection, and keep it off keys with unbounded group size. Compare `groupBy().sum()` (one small value per key per input task) with `groupBy().agg(collect_list(...))` (the whole column).

> **Pitfall:** Under ANSI mode, which is the default from Spark 4.0 (`spark.sql.ansi.enabled`), integer `sum` over large data can raise an overflow error instead of silently wrapping around. Use `try_sum` or cast to `decimal`/`double` if values can be huge, and expect division by zero to raise too.

> **Tip:** `count(*)` counts rows, `count(col)` counts non-null values of `col`, and `count(DISTINCT col)` counts distinct non-null values. When a question says "how many users had a null email", `count(*) - count(email)` is the fast answer.

::: deeper
**What the planner actually does.** For a plain aggregate `AggUtils.planAggregateWithoutDistinct` creates the two aggregate nodes: a `Partial` mode node and a `Final` mode node, with the required child distribution `ClusteredDistribution(groupingKeys)` between them, which the planner satisfies by inserting an `Exchange`. If the aggregate has no grouping keys (a global `agg(sum(x))`) the final phase requires `AllTuples`, so the exchange is `SinglePartition`: the partial rows from all tasks meet in one task. That final task is small (one row per input task), which is why global aggregates scale, unlike a global window.

**Memory and spill in `HashAggregateExec`.** The generated code asks the task's memory manager for pages for the hash map. When it cannot get more, it sorts the map's contents by key into an `UnsafeKVExternalSorter` and spills; once the input is exhausted it merges the spilled runs and the remaining map using the sort-based path. In the UI this shows up as "Spill (Memory)" and "Spill (Disk)" on the stage and as spill size metrics on the aggregate node. High-cardinality group keys with a big buffer (many aggregates) are the usual cause. Fixes, in order: reduce cardinality or the number of aggregates, raise `spark.sql.shuffle.partitions` so each reduce task has fewer keys, then give tasks more memory (see [Memory management](#memory)).

> **Interview:** "A groupBy job is slow and one task in the final stage takes ten times longer. What do you check?" A senior answer: open the stage's task metrics and compare shuffle read size and duration per task. If one task reads far more, one key is hot (skew): look at the key distribution, confirm whether the aggregate is decomposable (a `sum` of a hot key is still one small partial per input task, so the skew is in the number of partial rows, which is bounded; a `collect_list` of the hot key is not bounded and is the real problem). Fix by removing the unbounded aggregate, pre-aggregating on a salted key and merging the salted results in a second step, or enabling AQE skew handling where the operator supports it (joins do; aggregations do not split a key). Also check spill on that task; if the hash map spills, more partitions or fewer aggregates help.
:::

::: check
?? Why is `groupBy().sum()` cheap but `groupBy().agg(collect_list(...))` risky?
Sum is partially aggregated before the shuffle, so one small value per key per partition moves. `collect_list`'s partial result grows with every row, and a hot key's list must fit in one task's memory.

?? In a plan you see `HashAggregate(functions=[partial_sum(x)])` below an `Exchange`. What does `partial_` tell you, and how many rows does that exchange carry at most?
It is the map-side phase that folds each input task's rows into per-key buffers. The exchange carries at most one row per distinct key per input task, not one per input row.

?? When is `ObjectHashAggregate` chosen instead of `HashAggregate`, and what happens after 128 keys?
When a function uses an object-valued buffer (`collect_list`, `collect_set`, `percentile_approx`). After `spark.sql.objectHashAggregate.sortBased.fallbackThreshold` (128) keys it falls back to sort-based aggregation.
:::

::: resources
- Docs: [GROUP BY (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-groupby.html) · official reference for `GROUP BY`, `FILTER`, `GROUPING SETS`, `ROLLUP` and `CUBE`
- Repo: [AggUtils.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/aggregate/AggUtils.scala) · how partial and final aggregate nodes are planned
- Docs: [HashAggregateExec](https://books.japila.pl/spark-sql-internals/physical-operators/HashAggregateExec/) · Jacek Laskowski on the operator and its fallback
- Docs: [ObjectHashAggregateExec](https://books.japila.pl/spark-sql-internals/physical-operators/ObjectHashAggregateExec/) · the object-state variant
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · original design of the DataFrame/SQL engine
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · every aggregate function with its arguments
:::

### Distinct counts, subtotals, pivots and collected lists

::: plain
Counting distinct customers is like asking a crowd of people "how many different people are here" when each person may have walked past you many times: you cannot count as you go, you need a list of names you have already seen. Subtotals are like a restaurant bill that shows the total per table, then per floor, then for the whole building: the same data summed at several levels. Both are more work than a simple total, and Spark pays for them in extra rows or extra memory.
:::

**The three kinds of "count".** `count("*")` counts every row. `count(col)` counts rows where `col` is not null. `countDistinct(col)` (SQL `count(DISTINCT col)`) counts distinct non-null values. Their cost differs enormously. The first two are decomposable (partial counts add up). The third is not: you cannot add the distinct counts of two partitions, because the same value may appear in both, so exact distinct needs every distinct value to meet its twins in one place.

**How Spark runs one exact distinct.** A single `count(DISTINCT a)` with grouping key `k` is planned as two aggregations with two exchanges (the plan is the same with or without an extra `sum`): first a `HashAggregate(keys=[k, a])` with no functions, which removes duplicates and has its own partial phase and `Exchange hashpartitioning(k, a)`, then the aggregation by `k` with `count(distinct a)`. No `Expand` appears yet. The shuffle after the first step carries one row per distinct `(k, a)` pair per task, which can be huge when `a` has high cardinality.

**Several distinct columns need `Expand`.** With `countDistinct("a")` and `countDistinct("b")` in the same query the two de-duplications need different keys, so the rule `RewriteDistinctAggregates` uses an `Expand` operator: each input row is copied once per distinct column, the columns that copy does not use are set to null, and each copy is tagged with a group id (`gid`). A first aggregation de-duplicates on `(k, a, b, gid)`, and the final aggregation uses `count(a) FILTER (WHERE gid = 1)` and `count(b) FILTER (WHERE gid = 2)`. The plan for two distinct columns on a tiny DataFrame shows `Expand [[k, null, 1], [null, ts, 2]]` followed by two `HashAggregate`s around an `Exchange hashpartitioning(k, ts, gid)`.

[[fig:agg_distinct]]

So three `countDistinct` columns multiply the row count by three before any aggregation, and the data size by roughly the same factor. If a dashboard query suddenly became ten times slower after someone added two more distinct metrics, this is the reason.

**Approximate distinct.** `approx_count_distinct(col, rsd)` uses **HyperLogLog++**. Its buffer is a fixed-size array of small registers, so it is decomposable: partial sketches are merged by taking the maximum per register. `rsd` is the maximum relative standard deviation allowed; the default is `0.05` (5 percent), and smaller values need quadratically more registers. Accuracy is the price; memory and shuffle volume are tiny. If you need to merge distinct counts across several time windows (daily unique users into weekly unique users), Spark also has the sketch functions `hll_sketch_agg` and `hll_union_agg`, which store and merge the sketches themselves. Do not add up daily exact distinct counts to get weekly uniques: users active on two days are counted twice.

> **Pitfall:** Windowed `count(DISTINCT x) OVER (...)` is rejected by Spark (`DISTINCT_WINDOW_FUNCTION_UNSUPPORTED`). A cumulative distinct count therefore uses `size(collect_set(x)).over(w.rowsBetween(W.unboundedPreceding, W.currentRow))`, which keeps a growing set per row and is only usable for small cardinalities, or sketches. The set is rebuilt for each row of a sliding frame, so cost grows quickly with frame length.

**Subtotals: `rollup`, `cube`, `GROUPING SETS`.** They compute several groupings in one pass over the data.

- `rollup("country", "city")` produces the hierarchy: `(country, city)`, `(country)`, `()`. N columns give N+1 grouping sets.
- `cube("country", "channel")` produces every subset: `(country, channel)`, `(country)`, `(channel)`, `()`. N columns give 2^N sets.
- `GROUPING SETS ((a, b), (a), ())` in SQL lets you list exactly the sets you want. `rollup` and `cube` are shorthand for common lists of sets.

All three are implemented with an `Expand` operator again: each row is copied once per grouping set with the columns not in that set replaced by null and a `spark_grouping_id` column added, and then one ordinary aggregation runs with `(keys..., spark_grouping_id)` as its key. A `cube` over five columns multiplies the input by 32 before the aggregation. A null in the output can mean a real null in the data or a rolled-up level, so use `grouping(col)` (one column) or `grouping_id()` (bit mask over all grouping columns) to tell them apart. For two columns, `grouping_id` is 0 for the finest level, 1 when the last column is rolled up and 3 when both are.

```python
(orders.rollup("country", "city")
       .agg(F.sum("amount").alias("rev"), F.grouping_id().alias("gid"))
       .orderBy("gid", "country", "city").show())
# IN/Delhi 5 gid 0 | IN/Pune 30 gid 0 | US/NYC 7 gid 0
# IN/NULL 35 gid 1 | US/NULL 7 gid 1  | NULL/NULL 42 gid 3
```

**Pivot and unpivot.** `groupBy("product").pivot("month", months).agg(F.sum("amount"))` turns the distinct values of `month` into columns. Without the `values` list Spark first runs an extra job to find the distinct pivot values (sorted, failing above `spark.sql.pivotMaxValues`, default `10000`), then runs the real aggregation. Passing the list saves that job and fixes the output schema, which matters for downstream code and for tables whose schema must not change when a new month appears. Pivot is implemented as a normal aggregation with a special `PivotFirst` aggregate, so it is cheap when the number of pivot values is small; it is a trap when it produces thousands of columns, because every row now carries that many cells and plans, codegen and `select` lists grow with them. `unpivot("product", months, "month", "amount")` (`DataFrame.unpivot`, available from Spark 3.4, `melt` is its alias) reverses the operation. Missing combinations stay as nulls after the pivot; `unpivot` brings them back as rows with a null amount, so filter them out if you do not want them.

**Collections: `collect_list`, `collect_set`, `array_agg`.** These gather the values of a group into an array. Four facts matter for interviews:

- The order of elements is **not guaranteed**, because rows reach the final task in whatever order the shuffle fetches blocks arrive. If order matters, sort afterwards (`array_sort`), or aggregate pairs `struct(ts, value)` and sort the array of structs.
- `collect_set` removes duplicates; `collect_list` keeps them. Both skip nulls.
- `array_agg` is the SQL-standard spelling of `collect_list`; its plan shows `collect_list`. The `IGNORE NULLS` and `RESPECT NULLS` modifiers on `array_agg` exist in the current source (`CollectList` has an `ignoreNulls` flag, and the parser accepts `(IGNORE | RESPECT) NULLS` on function calls); this page does not state the release that introduced them, so check the release notes before relying on them on older versions.
- The whole group must fit in memory in one task, which is the root cause of many `OutOfMemoryError`s in the final stage of an aggregation.

For "the latest value per key" prefer `max_by(value, ts)` over `collect_list` plus sorting: it keeps one value per key (a fixed-size buffer), so it is cheap and decomposable. `min_by`, `any_value` and `mode` (most frequent value) are similar one-value aggregates.

::: deeper
**What `RewriteDistinctAggregates` really does.** The rule only fires when there are distinct aggregates. With exactly one distinct column set (even next to a `sum`) and no `FILTER` clause, the rule leaves the plan alone and the aggregation strategy builds the two-exchange shape described above (the source comment says so: "aggregation strategy can handle queries with a single distinct group without filter clause"). With two or more distinct column sets, or a distinct aggregate with a `FILTER` clause, the rule produces `Expand`. The source is in `catalyst/optimizer/RewriteDistinctAggregates.scala`; its header comment has worked examples of exactly the plan shape above and is worth reading before an interview that asks about distinct performance.

**Reducing the `Expand` cost.** Four practical options, in order of preference. (1) Use `approx_count_distinct` where 1 to 5 percent error is acceptable. (2) Compute each distinct metric in a separate aggregation and join the small results; each runs without `Expand`, and the joins are over one row per key. (3) Pre-aggregate with `groupBy(k, a).agg(...)` yourself when the distinct column has low cardinality per key. (4) For cumulative or windowed distinct counts, store HLL sketches (`hll_sketch_agg`) per bucket and merge them with `hll_union_agg`.

> **Interview:** "Why did adding two `countDistinct` columns make the query much slower, and what would you do?" A strong answer: "Each distinct column needs a different de-duplication key, so the optimizer adds an `Expand` that copies every row once per distinct column and tags it with a group id. The shuffle carries roughly N times the data. I would first ask whether exact answers are required; if not, switch to `approx_count_distinct` with an `rsd` I can justify, or sketches if I need to merge across periods. If exactness matters I would compute each distinct count in its own query and join the one-row-per-key results, and I would check in the SQL tab that the aggregate after `Expand` is not spilling."
:::

::: check
?? Three `countDistinct` columns made a query much slower. Why?
Spark adds an `Expand` operator that duplicates each row once per distinct column before aggregating, multiplying the data. Use approximate distinct counts or compute them separately.

?? What does `pivot("month", values)` save compared with `pivot("month")`, and what does `grouping_id()` tell you?
It skips the extra job that scans the data to find the distinct values, and fixes the output schema. `grouping_id()` is a bit mask saying which grouping columns were rolled up in a row, so you can tell a rolled-up null from a real null.

?? Why is `collect_list` order not reliable, and how do you get a deterministic order?
Elements arrive in shuffle-fetch order. Collect `struct(ts, value)` and `array_sort` it, or use a window with an explicit order.
:::

::: resources
- Docs: [GROUP BY (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-groupby.html) · rollup, cube, grouping sets and the `FILTER` clause
- Docs: [PIVOT clause](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-pivot.html) · SQL pivot with explicit value list
- Docs: [UNPIVOT clause](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-unpivot.html) · reverse of pivot, null handling options
- Repo: [RewriteDistinctAggregates.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/RewriteDistinctAggregates.scala) · the rule behind `Expand`, with worked plan examples in its comments
- Paper: [HyperLogLog in Practice (HLL++)](https://research.google/pubs/hyperloglog-in-practice-algorithmic-engineering-of-a-state-of-the-art-cardinality-estimation-algorithm/) · the algorithm behind `approx_count_distinct`
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `approx_count_distinct`, `hll_sketch_agg`, `max_by`, `collect_set`
:::

## Window functions

A window function computes a value for each row from a related group of rows, without collapsing them. The two topics here split the subject cleanly: first how Spark *executes* a window (the shuffle, the sort, the operator and its buffers), which determines cost, and then the *semantics* (ranking functions, analytic functions and frames), which determine correctness. Most window bugs in production are semantic (the wrong default frame), and most window performance problems are physical (one huge partition), so you need both.

### How a window function runs: partition, order, buffer

::: plain
A window function is like a teacher writing next to each pupil's name the pupil's rank in their own class, plus how far they are from the previous pupil. Pupils are not merged into one line per class, as `groupBy` would do; each pupil keeps their row and gets extra columns. To do that the teacher must first gather each class together (partition), line them up by score (order), and then walk down the line.
:::

**The specification.** A window is defined by `Window.partitionBy(keys).orderBy(cols)` plus an optional frame. `partitionBy` splits rows into independent groups; `orderBy` orders rows inside each group; the **frame** says which rows around the current one the function can see. A function is then applied with `.over(window)`. Ranking functions (`row_number`, `rank`) and offset functions (`lag`, `lead`) need an order; aggregate functions (`sum`, `avg`, `count`, `min`, `max`, `collect_list`) work over the frame.

**What Spark does.** The `WindowExec` operator has two requirements on its child, and the planner adds nodes to meet them:

1. **Distribution**: rows with the same `partitionBy` keys must be in the same partition. The planner inserts `Exchange hashpartitioning(partition keys, N)`.
2. **Ordering**: within a partition, rows must be sorted by the partition keys then the order columns, so a `Sort` follows the exchange.

`WindowExec` then streams through each sorted partition. It collects the rows of one window partition (one distinct key combination) into a buffer, and for each row evaluates every window function over its frame using a *window function frame* object. This is why a window query shows `Exchange`, `Sort`, `Window` in that order in the plan.

[[fig:windowFrame]]

[[fig:agg_windowexec]]

**Cost model.** Unlike aggregation there is no partial phase: every row of every column that is needed later crosses the shuffle, then is sorted, then is buffered. Sorting costs about N log N per task, and the buffering means memory proportional to the largest window partition. A window over a 1 TB table moves close to 1 TB; a `groupBy` over the same table might move a few megabytes.

**Different specs, different shuffles.** If two window expressions have the same `partitionBy` and `orderBy`, Spark evaluates them in a single `WindowExec`. If they differ, the plan contains one shuffle and sort per distinct spec: for example, a query with `sum(x) OVER (PARTITION BY k ORDER BY ts)` and `row_number() OVER (PARTITION BY x ORDER BY ts)`, produces two `Exchange hashpartitioning` and two `Sort` nodes. Define one `Window` object per spec and compute all the columns that share it together.

**No `partitionBy` means no parallelism.** `Window.orderBy("ts")` with no partition key puts every row in one window partition, so the requirement becomes `AllTuples` and the plan shows `Exchange SinglePartition`. One task sorts and scans the whole dataset, and Spark logs a warning that all data is being moved to a single partition. For a small table that is fine; for a large one it is the classic out-of-memory or hours-long single task. Fix it by finding a natural partition key (user, day, device), or by replacing the window with a different technique (a global running total can be computed per partition first, then offset by the totals of earlier partitions).

**Memory and spill.** `WindowExec` holds the rows of the current window partition in an `ExternalAppendOnlyUnsafeRowArray`. It keeps them in memory up to `spark.sql.windowExec.buffer.in.memory.threshold` (default `4096` rows). Beyond that it switches to a buffer backed by an `UnsafeExternalSorter` that can spill pages to disk, and `spark.sql.windowExec.buffer.spill.threshold` (default `2147483647`, so effectively "only when memory is short") forces a spill by row count. A hot partition key therefore has two symptoms in the UI: one straggler task with a far larger shuffle read than the others, and large "Spill (Disk)" on that task. See [Memory management](#memory) for how spill is accounted and [Skew and straggler tasks](#skew) for the general cure.

> **Pitfall:** A window without `orderBy` computes over the **whole partition**, not a running frame. Adding `orderBy` silently changes the meaning of `sum`, `avg`, `first`, `last` and `collect_list` to running versions. Always state the frame explicitly when the result depends on it.

> **Tip:** The cheapest top-N per group is not a full window result. For `row_number() <= N`, `rank() <= N` and `dense_rank() <= N` filters Spark inserts a `WindowGroupLimit` operator before and after the exchange (`spark.sql.optimizer.windowGroupLimitThreshold`, default `1000`, since 3.5.0, SPARK-37099), so each partition keeps only the top rows per key before the shuffle. The plan shows a `WindowGroupLimit` in `Partial` mode below the `Exchange` and one in `Final` mode above it.

::: deeper
**Frame implementations.** `WindowExec` chooses a `WindowFunctionFrame` per frame specification: `UnboundedWindowFunctionFrame` (whole partition, computed once per partition and reused for every row), `UnboundedPrecedingWindowFunctionFrame` (frame grows from the first row: running aggregates update incrementally as the frame end advances), `UnboundedFollowingWindowFunctionFrame` (shrinks towards the end), `SlidingWindowFunctionFrame` (both bounds are offsets: a moving window) and `OffsetWindowFunctionFrame` (`lag`, `lead`, `nth_value`-style functions that read one specific row). The practical consequence is that the whole-partition and growing frames are linear in the partition size, while a sliding frame recomputes its aggregate over the frame rows for each output row, so its cost grows with the frame width. A 7-row moving average is fine; a 100,000-row moving frame is not.

**Where skew hurts.** AQE's skew join handling does not apply to windows: a key cannot be split without changing the result, because the function needs all rows of the partition together. The standard remedies are to reduce the work per hot key (filter before the window, pre-aggregate, push a top-N limit with `WindowGroupLimit`), change the key (partition by `user_id, day` instead of `user_id` when the logic allows it), or replace the window by an aggregation that is decomposable (`max_by`, `min_by` or `groupBy(...).agg(...)`).

> **Interview:** "Why is a window with no `partitionBy` dangerous and how would you rewrite a global running total on a billion rows?" A good answer: "No partition key means one window partition, so every row goes to one task which sorts and scans everything: no parallelism and likely OOM or heavy spill. For a global running total I would first aggregate per bucket (for example per day) in parallel, take a small window over the per-bucket totals to get each bucket's starting offset, then join the offset back and run the running sum inside each bucket, which is parallel across buckets."
:::

::: check
?? How does Spark execute a window function, and why do different specs cost more?
It shuffles by the partition key and sorts by the order key, then streams through rows; each distinct partition/order spec needs its own shuffle and sort.

?? Why does a window without `partitionBy` move all data to one partition, and what does the plan show?
With no partition key every row belongs to one window, so the required distribution is all tuples: `Exchange SinglePartition`, one task does everything, and Spark warns about it.

?? What is `WindowGroupLimit` and which filters trigger it?
An optimizer-inserted operator that keeps only the top rows per key before and after the shuffle when the query filters on `row_number`, `rank` or `dense_rank` with a small limit.
:::

::: resources
- Docs: [Window functions (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · official reference for the SQL syntax, frames and the function list
- Docs: [pyspark.sql.Window](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/window.html) · `partitionBy`, `orderBy`, `rowsBetween`, `rangeBetween`, constants
- Docs: [The Internals of Spark SQL: window functions](https://books.japila.pl/spark-sql-internals/window-functions/) · Jacek Laskowski on window specs, frames and `WindowExec`
- Repo: [WindowExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/window/WindowExec.scala) · the operator and its buffer handling
- Blog: [Introducing Window Functions in Spark SQL](https://www.databricks.com/blog/2015/07/15/introducing-window-functions-in-spark-sql.html) · the original Databricks write-up of the feature
- Docs: [SPARK-37099](https://issues.apache.org/jira/browse/SPARK-37099) · "Introduce a rank-based filter to optimize top-k computation", fixed in 3.5.0, the `WindowGroupLimit` optimization
:::

### Ranking, analytic functions and frames

::: plain
Ranking is a leaderboard: who is first, second, third, and what happens when two people tie. Analytic functions let a row peek at its neighbours: "what was the previous reading?". The frame is the set of rows the function is allowed to see: only the row itself, the last seven rows, everything so far, or the whole group. Most bugs happen because people think they chose one of these and the default quietly chose another.
:::

**Ranking functions.** They take no argument and use the order of the window:

| Function | Values for scores 100, 100, 90 | Meaning |
|---|---|---|
| `row_number()` | 1, 2, 3 | Unique sequence; ties broken arbitrarily unless you add a tiebreaker column |
| `rank()` | 1, 1, 3 | Ties share a rank, then a gap |
| `dense_rank()` | 1, 1, 2 | Ties share a rank, no gap |
| `percent_rank()` | 0.0, 0.0, 1.0 | (rank - 1) / (rows - 1), in the range 0 to 1 |
| `ntile(n)` | e.g. 1, 1, 2 for n=2 | Splits the ordered partition into n buckets of near-equal size |

Choose by meaning. "Exactly one row per user" needs `row_number() = 1` with a deterministic tiebreaker in the `orderBy` (a second column such as an ingest id), otherwise reruns can pick different rows. "The top 2 products, ties included" is `dense_rank() <= 2` (or `rank() <= 2` if ties should consume ranks). Note that with 50, 50, 40, 30, `row_number` gives 1, 2, 3, 4, `rank` gives 1, 1, 3, 4 and `dense_rank` gives 1, 1, 2, 3.

**Analytic (offset) functions.** `lag(col, n, default)` reads the value `n` rows before in the window order (default `n=1`), `lead` reads ahead. They are the building block for differences, change detection, "time since previous event" and sessionization. `first(col, ignorenulls=True)` and `last(col, ignorenulls=True)` return the first or last value in the **frame**, optionally skipping nulls; they are the standard way to forward-fill missing values (`last(x, True)` over a frame ending at the current row). `nth_value(col, n)` returns the n-th row of the frame. These functions use the frame, except `lag` and `lead`, which ignore it and look purely at the row offset.

**Frames: `ROWS` versus `RANGE`.** A frame is `rowsBetween(start, end)` or `rangeBetween(start, end)`, with bounds that are `Window.unboundedPreceding`, `Window.currentRow`, `Window.unboundedFollowing` or integer offsets (negative before, positive after).

- `ROWS` counts **physical rows**. `rowsBetween(-6, 0)` is the current row and the six rows before it in the order, whatever their values.
- `RANGE` works on the **value** of the order column. `rangeBetween(-6, 0)` over an integer day number includes every row whose order value is between `current - 6` and `current`. It needs exactly one numeric (or date-like) order expression when you use value offsets, and it handles missing days and ties correctly: a 7-day window over data with gaps is a RANGE frame, not a 7-row ROWS frame.

On the values 1, 2, 4, 5 ordered ascending, compare a sum over offsets (-2, 0). The `ROWS` frame gives 1, 3, 7, 11 (the two previous rows whatever their value). The `RANGE` frame gives 1, 3, 6, 9 (only rows whose value is within 2 of the current one, so for 4 it sees 2 and 4 but not 1).

**Default frame: the source of a classic bug.** If the window has **no** `orderBy`, the default frame is the whole partition. If it has an `orderBy` and no explicit frame, the default is `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`: a running frame, and by value rather than by row. The consequences:

- `last("x")` over `partitionBy("k").orderBy("ts")` returns the *current* row's value (the frame ends there), not the last in the partition. Use `rowsBetween(W.unboundedPreceding, W.unboundedFollowing)` for the whole partition.
- Rows with the same order value are **peers**: they all fall inside each other's frame, so a running `sum` gives tied rows the same total. A strict row-by-row running total needs `rowsBetween(W.unboundedPreceding, W.currentRow)` and a tiebreaker.

```python
w = W.partitionBy("k").orderBy(F.desc("x"))              # x = 100, 100, 90
e.select("ts", "x",
  F.sum("x").over(w).alias("range_sum"),                  # 200, 200, 290  (peers share)
  F.sum("x").over(w.rowsBetween(W.unboundedPreceding, W.currentRow)).alias("rows_sum"),  # 100, 200, 290
  F.last("x").over(w).alias("last"))                      # 100, 100, 90   (current row, not the partition's last)
```

**Running totals, moving averages, cumulative distinct.** A running total is `sum` over `rowsBetween(unboundedPreceding, currentRow)`. A moving average is `avg` over a fixed rows frame such as `rowsBetween(-6, 0)` (or a `RANGE` frame when days can be missing). Cumulative distinct counts need `size(collect_set(...))` over a running frame or HLL sketches, since `count(DISTINCT ...)` is not allowed over a window.

::: deeper
**Why Spark defaults to `RANGE`.** The SQL standard defines the default frame with an `ORDER BY` as `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, and Spark follows it. This is also the behaviour of PostgreSQL and most engines, so a query that is wrong in Spark is usually wrong everywhere. The explain output shows it: `sum(x) OVER (ORDER BY ts ASC NULLS FIRST RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`.

**Null ordering.** Ascending order puts nulls first by default in Spark (`NULLS FIRST`), descending puts them last (`NULLS LAST`), as the plans show. For `row_number() ... ORDER BY updated_at DESC` this means rows with a null timestamp rank last, which is usually what you want, but `ORDER BY updated_at ASC` makes nulls come first. State `asc_nulls_last()` or `desc_nulls_first()` when it matters.

**Range frames over timestamps.** Spark requires value offsets for `RANGE` to match the order column type; for a timestamp order column the usual trick is to order by `col.cast("long")` (seconds since epoch) and use second offsets (a 1-hour window is `rangeBetween(-3600, 0)`). Cast to a day number for day windows.

> **Interview:** "A dashboard shows the same running total twice on consecutive rows. Why, and how do you fix it?" A good answer: "The window has an `orderBy` but no explicit frame, so Spark uses the default `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. The two rows have the same order value, so they are peers and both include each other. For a strict running total I specify `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` and add a tiebreaker column to the order so the result is deterministic. If the business meaning is 'total by day' then peers sharing a value is actually correct, so I would first confirm what the report should show."
:::

::: check
?? A running total over `orderBy("day")` shows the same value on two rows with the same day. Why?
The default ordered frame is `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, so rows with equal `day` are peers and both include each other. Use a ROWS frame (and a tie-breaking sort column) for a strict running total.

?? Values 50, 50, 40, 30: what do `row_number`, `rank` and `dense_rank` return?
`row_number` 1, 2, 3, 4; `rank` 1, 1, 3, 4; `dense_rank` 1, 1, 2, 3.

?? `last("x")` over a window ordered by time returns the current row's value. Why?
With an `orderBy` the default frame ends at the current row; specify an unbounded-following frame to see the whole partition.
:::

::: resources
- Docs: [Window functions (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · frame syntax, defaults and every ranking and analytic function
- Docs: [pyspark.sql.Window](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/window.html) · `Window.unboundedPreceding`, `currentRow`, `rowsBetween`, `rangeBetween`
- Docs: [The Internals of Spark SQL: window functions](https://books.japila.pl/spark-sql-internals/window-functions/) · window specs and frame types explained from the source
- Blog: [Introducing Window Functions in Spark SQL](https://www.databricks.com/blog/2015/07/15/introducing-window-functions-in-spark-sql.html) · worked ranking and frame examples
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `lag`, `lead`, `nth_value`, `ntile`, `percent_rank`
:::

## Classic patterns

Interviewers rarely ask you to define a window function; they ask you to *use* one on a small story: the best three products per category, the latest address per customer, consecutive login days, user sessions. The topic below gives each pattern with its reasoning and its cost in Spark, so that you can write it quickly and explain why it scales or does not.

### Top-N, latest record, streaks, sessions and period comparisons

::: plain
These patterns are recipes. "Top N per group" is a league table per division. "Latest per key" is keeping only the newest letter from each sender. "Streaks" are runs of consecutive days on a calendar. "Sessions" are bursts of activity separated by long silences. Each one is a window function or an aggregation with a small trick that you should remember once.
:::

**Top N per group.** Rank inside each group and filter: `row_number().over(Window.partitionBy("category").orderBy(F.desc("revenue")))` and then `filter("r <= 3")`. Use `rank` or `dense_rank` when ties must all be kept; use `row_number` with a tiebreaker when you need exactly N rows. Spark pushes the small limit into the plan as `WindowGroupLimit`, so each task keeps only its top rows before the shuffle.

**Latest record per key (deduplication).** `row_number()` over `partitionBy("customer_id").orderBy(F.desc("updated_at"), F.desc("ingest_id"))`, keep `rn = 1` and drop the helper column. The second sort column is the tiebreaker that makes the result repeatable when two changes share a timestamp. If you only need one or two columns of the latest row, `groupBy("customer_id").agg(F.max_by("email", "updated_at"))` needs no window, no sort and has a fixed-size buffer, so it is cheaper and decomposable; the window version is right when you need the whole row.

**Gaps and islands (consecutive streaks).** Deduplicate to one row per user and day. Within each user number the rows in date order. For consecutive days the date advances by one exactly as `row_number` does, so `date - row_number` is the same anchor date for the whole streak and jumps when a day is missing. Group by user and anchor.

[[fig:agg_islands]]

**Sessionization.** A new session starts when the gap to the previous event exceeds a timeout (30 minutes below). Step 1: `lag` gives the previous timestamp; mark `1` for a new session (first event or large gap). Step 2: a running `sum` of the marks over the same window gives a session id. Both steps use one window spec, so there is a single shuffle and sort.

```python
w = W.partitionBy("user").orderBy("ts")
s = (clicks.withColumn("new", F.when(F.lag("ts").over(w).isNull() | ((F.col("ts") - F.lag("ts").over(w)) > 1800), 1).otherwise(0))
           .withColumn("sid", F.sum("new").over(w)))          # ts 0,100,2000,2100,5000 -> sid 1,1,2,2,3
d = logins.select("user", F.to_date("ts").alias("day")).distinct()
w2 = W.partitionBy("user").orderBy("day")                      # streaks: 11-01..03 and 11-07..08
streaks = (d.withColumn("grp", F.date_sub("day", F.row_number().over(w2)))
            .groupBy("user", "grp").agg(F.count("*").alias("len"), F.min("day").alias("start")))
```

The `sum` over `w` uses the default `RANGE` frame, which is fine here because timestamps in one user's order are distinct; with ties, add a tiebreaker or an explicit `rowsBetween`. For simple batch cases the built-in `session_window("t", "30 minutes")` inside `groupBy` computes sessions without any window code; on a batch DataFrame it returns one row per session with the window start and end. It is also the form to use in streaming, where it needs a watermark (see the Structured Streaming sections).

**Year-over-year and period comparisons.** Aggregate to the period first (month), then compare each period with the previous one. `lag(revenue, 12)` over a window ordered by month works only if every month exists exactly once; a missing month shifts the comparison to the wrong month. The robust forms are a self-join on `add_months(month, 12)` or a join to a calendar table so that every period is present.

::: deeper
**Pattern costs.** Top-N and latest-per-key shuffle all rows unless `WindowGroupLimit` applies (it applies to `rank`-family filters with a small limit, not to `lag` or running sums); `max_by` avoids the shuffle of whole rows because only the partial (value, ordering) pair moves. Sessionization and islands shuffle everything by user, so they inherit the skew of the busiest user: bots and test accounts are the usual hot keys, so filter or cap them first.

**Median and percentiles at scale.** An exact median needs the values sorted per group, which means keeping them. `percentile(col, p)` is exact but its buffer holds a map from each distinct value to its count, so memory grows with the number of distinct values in the group. `percentile_approx(col, p, accuracy)` (alias `approx_percentile`) uses a quantile sketch of the Greenwald-Khanna family; `accuracy` defaults to `10000` and the relative error is `1/accuracy`. `median(col)` exists in Spark 3.4 and later. The approximate answer lies within the declared error but need not equal the exact value, so quote it as approximate. Both are typed aggregates, so they plan as `ObjectHashAggregate`.

**`QUALIFY`.** SQL lets you filter on a window result without a subquery. The `QUALIFY` clause is in the current parser grammar; on older versions check the release notes. In the DataFrame API you always use the two-step form.

```sql
SELECT * FROM e
QUALIFY row_number() OVER (PARTITION BY k ORDER BY ts DESC) = 1
```

> **Interview:** "Give the latest row per customer from a 2 TB change table, and say how you would make it cheaper." A good answer: "Window `row_number()` over `partitionBy(customer_id)` ordered by `updated_at DESC` and an ingest id tiebreaker, filtered to 1. That shuffles and sorts 2 TB, so I would cut it: project only needed columns first, use `max_by` per column if few are needed (fixed-size buffers, partial aggregation), and pre-filter to recently changed keys if the table is incremental. I would check the group-limit node is in the plan, and look for skewed customers (test or system accounts) as the hot key."
:::

::: check
?? Write the idea behind gaps-and-islands for consecutive days.
Deduplicate to one row per user and day, subtract the `row_number` from the date to get an anchor that is constant within a streak, then group by user and anchor.

?? Why is `lag(revenue, 12)` risky for year-over-year, and what is the safe alternative?
It assumes every month exists exactly once, so a missing month compares the wrong periods. Join to a calendar or self-join on `add_months(month, 12)`.

?? Why choose `percentile_approx` over an exact median for a large table?
Exact needs all the group's values or distinct counts in memory; the sketch uses bounded memory with a known relative error (`1/accuracy`).
:::

::: resources
- Course: [StrataScratch](https://www.stratascratch.com/) · practice these patterns on real interview-style problems
- Docs: [Window functions (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · `lag`, `row_number`, frames used in every pattern above
- Docs: [GROUP BY (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-groupby.html) · aggregates such as `max_by` and `percentile_approx` appear in the function list
- Paper: [Space-efficient online computation of quantile summaries](https://dl.acm.org/doi/10.1145/375663.375670) · Greenwald and Khanna, the family behind `percentile_approx`
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · `session_window`, `percentile_approx`, `median`, `max_by`
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Two-phase aggregation | Partial `HashAggregate`, `Exchange`, final `HashAggregate`; shuffle carries one row per key per task |
| Operator choice | Fixed-width buffer: `HashAggregate`; `collect_list`, `percentile_approx`: `ObjectHashAggregate` (sort fallback after 128 keys); else `SortAggregate` |
| `count` variants | `count(*)` rows, `count(col)` non-null, `countDistinct` exact and costly, `approx_count_distinct` HLL++ (default rsd 0.05) |
| Several distinct columns | `Expand` copies every row once per column |
| `rollup` / `cube` | N+1 and 2^N grouping sets via `Expand`; `grouping_id()` marks rolled-up columns |
| `pivot` | Pass the value list to skip an extra job; many values mean many columns |
| `collect_list` / `collect_set` | Unordered, whole group in one task's memory; prefer `max_by` for one value |
| Window execution | `Exchange` by partition key, `Sort`, `WindowExec`; one shuffle per distinct spec |
| No `partitionBy` | `Exchange SinglePartition`: one task does everything |
| Default frame | No `orderBy`: whole partition. With `orderBy`: `RANGE UNBOUNDED PRECEDING..CURRENT ROW`, peers included |
| ROWS vs RANGE | ROWS counts physical rows; RANGE uses the order value (gaps and ties by value) |
| Ranking | Values 100, 100, 90: `row_number` 1,2,3; `rank` 1,1,3; `dense_rank` 1,1,2 |
| `WindowGroupLimit` | Pushes `row_number/rank/dense_rank <= N` below the shuffle (threshold 1000) |
| Window buffer | In memory to 4096 rows, then spill-capable buffer; hot key means straggler and spill |
| Distinct over a window | Not supported; use `size(collect_set)` or sketches |
| Streaks / sessions | `date - row_number` anchor; `lag` plus running `sum`, or `session_window` |
| Percentiles | `percentile_approx` (accuracy 10000) vs exact `percentile` |

### Practice

::: try
**1. Predict the plan.** `df.groupBy("k").agg(F.sum("x"), F.collect_list("y"))`. Which aggregate operator runs, and which function sets the cost of the shuffle?
:::

?? Answer to 1
`collect_list` has an object-valued buffer, so the planner uses `ObjectHashAggregate` for the aggregate (it also holds the `sum`), and falls back to sorting after 128 keys per task. The shuffle volume is set by `collect_list`: its partial result is every `y` value, so almost all rows cross the network.

::: try
**2. Fix the tie bug.** A report shows a running revenue total that gives two orders placed at the same second the same total. Name the cause and the fix.
:::

?? Answer to 2
The window has an `orderBy` and the default `RANGE` frame, so equal timestamps are peers. Use `rowsBetween(Window.unboundedPreceding, Window.currentRow)` and add a unique tiebreaker such as the order id to the sort.

::: try
**3. Interview task.** For a 5 TB event table with columns `user_id`, `ts`, `page`, return each user's sessions (30 minutes of inactivity) with start, end and event count. State the plan, the risks and how you would verify it.
:::

?? A solution to 3
Use `lag` over `partitionBy(user_id).orderBy(ts)`, flag a new session when the previous timestamp is null or more than 1,800 seconds earlier, take a running `sum` of the flags as `session_id`, then `groupBy(user_id, session_id)` with `min(ts)`, `max(ts)` and `count(*)`. One window spec means one shuffle and sort. The risks are hot users (bots, test accounts), which create one huge window partition and a straggler task with spill, so filter or cap them first; and ties in `ts`, so add a tiebreaker. Verify in the SQL tab: one `Exchange hashpartitioning(user_id)` and one `Sort`, even task durations, no heavy spill; check a few users by hand. `session_window` in a plain `groupBy` is an equally valid answer in batch.

::: try
**4. Cheaper distincts.** A dashboard query computes four `countDistinct` columns by day over 2 billion rows and takes 40 minutes. Propose two changes and the trade-off of each.
:::

?? Answer to 4
Four distinct columns make `Expand` copy every row four times. Option one: `approx_count_distinct` with a stated `rsd`, which trades exactness for tiny memory and a smaller shuffle. Option two: compute each distinct count in its own aggregation and join the four one-row-per-day results, which keeps exactness at the price of four scans (cache or share the source) and extra joins.

### What comes next

You can now write the aggregations and windows that most analytical questions use. The next section, [Spark SQL language and catalogs](#sql), moves from the DataFrame style used here to the SQL language itself: common table expressions, subqueries, set operations, views, temp views and the catalog and table abstractions that sit behind a `FROM` clause.
