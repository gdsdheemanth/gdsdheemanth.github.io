This section is for data engineers who can already read a physical plan and want a repeatable way to make slow queries fast. It assumes the Catalyst and physical planning sections ([Catalyst](#catalyst), [Physical join strategies](#joinphys)), shuffle mechanics ([Shuffle](#shuffle)), caching and memory ([Memory](#memory)) and the small-files section before it ([Small files and output layout](#smallfiles)). It does not introduce new engine internals. It turns them into rewrites: the specific changes to a query or a job that remove work, with the reason each one works and the evidence you would show an interviewer.

**What you will be able to do afterwards**

- Review a slow query with a fixed order of questions: can it read less, shuffle less, compute less, or avoid recomputing?
- Confirm from the plan that partition pruning and filter pushdown happened, and recognise the patterns that quietly defeat them.
- Rewrite joins, deduplication, sorts and aggregations so that fewer bytes cross the network.
- Replace Python UDFs, driver-side loops and repeated actions with engine-native equivalents.
- Decide when caching, exchange reuse or an explicit broadcast is worth it, and when it only burns memory.
- Present an optimization as a short story with symptom, evidence, change and measured result.

**The big picture**

Every cost in a Spark job falls into one of four buckets, and they are ordered by how much they usually cost.

1. **Read**: bytes pulled from storage and decoded. A scan that skips 95 percent of the files makes everything downstream 20 times smaller.
2. **Shuffle**: bytes written to local disk, sent across the network and merged. One shuffle usually costs more than all the narrow work around it.
3. **Compute**: CPU spent per row, which is where Python UDFs, huge expressions and exact distinct counts hurt.
4. **Repeat**: the same work done twice because two actions share lineage that was never cached.

Work through them in that order. Most "clever" tuning (more executors, bigger shuffle partitions) lives at the end of the list; most wins live at the start.

[[fig:querypat_levers]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every rewrite in this section can be judged the same way: run `explain("formatted")` before and after and compare the scan line, the number of `Exchange` nodes and any `BatchEvalPython` or `ArrowEvalPython` node. If the plan did not change, the rewrite did nothing.

## Read less and shuffle less

The two biggest buckets are the ones Catalyst can help with, but only if the query is written so that the optimizer can see what you mean. This group covers the scan (what actually leaves storage) and the shuffles around joins, deduplication and sorts. In both cases the principle is to shrink data as early as possible: the cost of a later stage scales with what the earlier stage produced, so one filter placed before a join is worth more than any amount of tuning after it.

### Prune and push down at the scan

::: plain
Imagine looking for last Tuesday's receipts. If the receipts are filed in one drawer per day, you open one drawer and ignore the other 364. If the drawers are labelled in a code you cannot read, you open them all. Partition pruning and filter pushdown are the labels: they only work if you ask the question in the form the filing system understands.
:::

A file scan has three independent ways to skip data, and the plan shows each one separately on the `FileScan` line:

| Mechanism | What is skipped | Plan field | Needs |
|---|---|---|---|
| Partition pruning | Whole directories (`event_date=2026-11-03/`) | `PartitionFilters` | A filter on a partition column |
| Predicate pushdown | Row groups and stripes using min/max statistics, and rows inside them | `PushedFilters` (and `DataFilters`) | A filter on a data column that is a simple comparison |
| Column pruning | Columns never decoded | `ReadSchema` | Selecting only the columns used |

Partition pruning is decided at planning time from the directory names alone, so it costs almost nothing and also shrinks the number of tasks. Spark evaluates `PartitionFilters` against partition values, so any deterministic expression over partition columns works. On Spark 4.3.0 a filter such as `year(event_date) = 2026` on a partitioned `event_date` shows up under `PartitionFilters` and does prune. The trap is the opposite one: a filter on a different column that is merely correlated with the partition, such as `event_ts` when the table is partitioned by `event_date`. Spark cannot know that all timestamps in `event_date=2026-11-03` fall on that day, so it reads every directory. Always add the filter on the partition column itself, even when it looks redundant.

Predicate pushdown is different. Parquet and ORC keep min/max values per row group or stripe, and Spark translates simple conditions (column compared with a literal: `=`, `<`, `>`, `IN`, `IS NULL`, `AND`, `OR`) into source filters handed to the reader. Anything the translation cannot express, such as a Python UDF, a `cast` on the column, or a function wrapped around it, stays above the scan as an ordinary `Filter`. Data still passes through the reader, is decoded, and is dropped afterwards. That is the practical meaning of "keep filters pushable": compare a bare column to a literal of the column's own type.

```python
t = spark.read.parquet("ev")          # partitioned by event_date
t.filter("event_date = DATE'2026-11-03' and amount > 100").select("user_id").explain()
# FileScan parquet [user_id,amount,event_date] ...
#   PartitionFilters: [isnotnull(event_date), (event_date = 2026-11-03)],
#   PushedFilters: [IsNotNull(amount), GreaterThan(amount,100)],
#   ReadSchema: struct<user_id:bigint,amount:bigint>
```

Three things to read off this plan: the partition filter names the directory, the pushed filters name the statistics that can skip row groups, and `ReadSchema` lists two columns, not the whole table. The same check on a query that filters through a Python UDF shows `PushedFilters: []`, a `Filter` above the scan, and an `ArrowEvalPython` node, which is the real cost: every row of every selected column is decoded and shipped to Python.

> **Pitfall:** Caching a table and then filtering the cached DataFrame reads the whole cache. The in-memory columnar relation has no partition directories to prune. Filter first, then cache the narrowed result.

> **Tip:** Project early. In a 300-column table, a `select` of four columns before the join cuts scan bytes by far more than the filter does. Catalyst prunes columns for you across most operators, but not past an opaque boundary such as a UDF that takes the whole row, or `df.rdd`.

The second half of "reduce data early" is order of operations inside the query. Catalyst pushes simple filters through projections, joins and unions, but it will not rewrite your intent. Join the daily aggregate, not the raw events. Project the dimension table down to the key and the two columns you need before it is broadcast. Filter the fact table by the dimension attribute using a semi join (next topic) rather than joining all of the dimension's columns in just to filter.

[[fig:querypat_prune]]

::: deeper
**Where the pieces live.** Partition pruning is done by `PruneFileSourcePartitions` and `FileSourceStrategy` in the planner, which splits the filter list into partition filters, data filters that can be pushed, and filters that must stay above the scan. For Parquet, `ParquetFilters` converts Catalyst expressions into `FilterPredicate` objects. `spark.sql.parquet.filterPushdown` is `true` by default; ORC has its own switch. Dynamic partition pruning (`spark.sql.optimizer.dynamicPartitionPruning.enabled`, default `true`) extends the idea to joins: a selective filter on a small dimension is turned into a runtime filter on the fact table's partition column, so a join on `date_key` can prune fact partitions the static plan could not.

**Statistics only help when the data is laid out for them.** Row-group min/max skipping works only if values are clustered. A table written in random order has wide min/max ranges in every row group, so a point lookup cannot skip anything even though `PushedFilters` is populated. This is why sorting within partitions on the commonly filtered column (`sortWithinPartitions`, or Z-order and clustering features of Iceberg and Delta, see the [lakehouse section](index.html#lakehouse)) is part of the write design: you pay once at write time so every read can skip.

**Failure signature.** A suspicious job shows a scan stage with thousands of tasks and a large input size while the final output is tiny. In the SQL tab, open the scan node and compare "number of files read" and "size of files read" with the table totals; if they are close to the totals the filter did not prune. For nested columns, pushdown depends on the version and format settings, so verify with the plan instead of assuming.

> **Interview:** "How do you know a filter was pushed down?" Look at the `FileScan` line of `explain("formatted")`: a partition column filter appears in `PartitionFilters`, a data column filter in `PushedFilters`, and the scan metrics in the SQL tab show how many files and bytes were actually read. If the condition appears only in a `Filter` node above the scan, it was not pushed, usually because of a UDF, a cast, or an expression over the column instead of a comparison with a literal. The fix is to rewrite the condition as a bare comparison, and to add an explicit filter on the partition column when the real predicate is on a correlated column.
:::

::: check
?? A table is partitioned by `event_date`. A query filters `event_ts >= '2026-11-03' AND event_ts < '2026-11-04'`. Why does it read every directory, and what is the fix?
`event_ts` is a data column, so nothing in `PartitionFilters` can prune. Spark does not know the timestamps in a directory correspond to its date. Add `event_date = '2026-11-03'` as well; the timestamp predicate then still filters inside the surviving files.

?? `PushedFilters: []` appears next to a `Filter` node above the scan. What does that tell you?
The condition could not be translated into a source filter (typically a UDF, a cast or a function around the column), so all rows are decoded and filtered afterwards. Rewrite it as a comparison of the bare column with a literal.

?? Why does `spark.table("t").cache().filter(...)` read more than `spark.table("t").filter(...).cache()`?
The cached relation has no partition layout or file statistics, so it is scanned entirely; filtering before caching shrinks both the scan and the cache.
:::

::: resources
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · the official reference for caching, broadcast hints, AQE and join strategy configuration
- Docs: [Parquet files](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html) · schema merging, filter pushdown and Parquet configuration
- Docs: [Generic file source options](https://spark.apache.org/docs/latest/sql-data-sources-generic-options.html) · partition discovery and file-listing behaviour
- Book: [The Internals of Spark SQL, FileSourceStrategy](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/FileSourceStrategy/) · how filters are split into partition, data and residual filters
- Repo: [ParquetFilters.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/datasources/parquet/ParquetFilters.scala) · the Catalyst-to-Parquet predicate translation
:::

### Shuffle less in joins, deduplication and sorts

::: plain
A shuffle is a company-wide reorganisation: every team ships its papers to the team that owns each customer. If you only need to know "which customers exist in the VIP list", you do not need to ship every column of every paper. Send the keys, ask yes or no, and keep the paperwork where it is.
:::

Most avoidable shuffles come from five habits, each with a cheaper form.

**1. Filter and aggregate before joining.** A join shuffles (or broadcasts) both inputs. Reducing the input to the grain the output needs first, for example one row per `user_id` per day instead of raw events, can cut the shuffled bytes by orders of magnitude. If an aggregate is joined back to the same data for a ratio, ask whether a window function or a single `groupBy().agg()` produces the same answer from one pass.

**2. Use a semi join for "exists" questions.** A join followed by `distinct` shuffles to join, then shuffles again to deduplicate, and the join may multiply rows before they are removed. A `left_semi` join returns each left row at most once, never carries the right side's columns, and can be a broadcast hash join when the right side is small. An anti join (`left_anti`) does the same for "not in". Passing a collected list to `isin` instead is the driver-side version of this mistake: it works until the list is large, then plan size and driver memory blow up.

```python
vip = spark.range(50).withColumnRenamed("id", "user_id")
ev.join(vip, "user_id", "left_semi").explain()
# BroadcastHashJoin [user_id], [user_id], LeftSemi, BuildRight
ev.join(vip, "user_id").select(ev.user_id).distinct().explain()
# HashAggregate(keys=[user_id]) <- Exchange hashpartitioning(user_id) <- HashAggregate
#   <- Project <- BroadcastHashJoin ... Inner, BuildRight
```

On Spark 4.3.0 the inner join plus `distinct` adds an `Exchange` and two `HashAggregate` nodes on top of the same broadcast join. The semi join has none of them.

[[fig:querypat_semi]]

**3. Combine aggregations.** Three queries that each `groupBy("user_id")` and are joined back together read the source three times and shuffle three times. One `groupBy("user_id").agg(sum("amount"), count("*"), max("ts"))` does all of it in one pass with one partial aggregation, one exchange and one final aggregation. Use conditional aggregates (`sum(when(cond, x))` or `count_if`) for "per status" columns instead of one query per status.

**4. Dedupe on keys, and as early as you can.** `df.distinct()` compares every column, so an 80-column row is hashed and shuffled whole. `dropDuplicates(["event_id"])` partitions the shuffle on the key only, but it still carries the full row because it must pick which row survives (the plan shows `first(...)` aggregates for each other column). The cheapest form is to dedupe before widening: select the key plus the columns you need, deduplicate, then join the wide attributes back or ensure upstream enforces uniqueness. If you need the latest row per key, use a window with `row_number()` over `ORDER BY ts DESC` or `max_by`, because `dropDuplicates` keeps an arbitrary row.

**5. Sort only as much as you need.** `orderBy` on a large dataset is a range-partitioning shuffle (a sampling job to choose boundaries, then a full exchange), so it also adds an extra job. Cheaper forms:

| Need | Use | Plan |
|---|---|---|
| Top N rows | `orderBy(c).limit(n)` | `TakeOrderedAndProject`: each partition keeps its top N, only those are merged |
| Files sorted for min/max skipping or compression | `sortWithinPartitions(c)` | `Sort` with no `Exchange` |
| Global order of a whole output | `orderBy(c)` | Range `Exchange` then `Sort`; accept it |
| Order only inside each group | window with `orderBy` | One hash `Exchange`, then per-group sort |

> **Pitfall:** Sorting before a write rarely preserves order into the files unless you control the number of partitions. A global `orderBy` followed by a `repartition` loses the order. Use `repartitionByRange` or `sortWithinPartitions` after the final repartition when the layout matters.

> **Tip:** When joining a big table to a dimension, broadcast the dimension explicitly with `broadcast(dim)` (or a `BROADCAST` hint) after projecting and filtering it. The default `spark.sql.autoBroadcastJoinThreshold` is 10 MB of estimated size, and the estimate is poor when statistics are missing or the dimension comes through several transformations. The hint removes the guesswork, and with it the risk of an unexpected sort-merge join on a big table.

::: deeper
**Why semi joins can still be expensive.** A semi join is cheap when the right side is small enough to broadcast or when its keys are far fewer than the left rows. For two large sides it is a sort-merge or shuffled hash join with `LeftSemi` type, so both sides are still shuffled; the saving is that the right side is read only for its keys and the output never needs a dedupe. Projecting the right side to the key (and applying `distinct` on it if it has many duplicates) before the semi join reduces its shuffle.

**Null semantics.** `NOT IN (subquery)` has the three-valued-logic trap: a single `NULL` in the subquery makes the whole predicate unknown, so no rows qualify. Spark has to plan it with special null handling, which is slower and restricts the join strategies available, so a plain `NOT EXISTS` or an anti join on non-null keys is both safer and faster.

**Range partitioning and skew.** `orderBy` samples the data to find boundaries (that extra job appears in the UI before the sort stage). A single hot value larger than a partition ends up in one task because a key cannot be split; if the order key has a dominant value, sort on a compound key such as `(key, tie_breaker)`. For the broader skew toolbox, see [Skew](#skew).

**Dedupe correctness.** `dropDuplicates` is not deterministic in which row survives, and with changing input order the answer can differ between runs. For slowly-changing data, make the choice explicit with a window or `max_by(struct, ts)`. In Structured Streaming `dropDuplicates` keeps state per key, so a watermark column is needed to bound it.

> **Interview:** "A job joins orders to customers and then calls `distinct` on customer id. How would you improve it?" The join exists only to answer an "exists" question, so replace it with a `left_semi` join, which returns each order at most once, carries no customer columns and removes the second exchange. If the customer side is small, broadcast it after projecting it down to the key; if it is large, still project to the key and deduplicate that side first. Then confirm in the plan that `LeftSemi` appears and the aggregate over the join disappears.
:::

::: check
?? Why is `join(...).select(left.id).distinct()` usually worse than a `left_semi` join?
It shuffles for the join and again for the distinct, and the join can multiply rows before they are removed. A semi join returns each left row once with no extra exchange.

?? `orderBy("amount").limit(10)` versus a full `orderBy` followed by `write`. What does Spark do differently?
The first becomes `TakeOrderedAndProject`: each partition keeps its local top 10 and only those rows are merged, with no range shuffle. The second needs a sampling job and a full range exchange.

?? Three `groupBy("user_id")` aggregates are joined back together. What do you replace them with?
One `groupBy("user_id").agg(...)` with all the aggregates (using `count_if` or `sum(when(...))` for conditional ones), which reads and shuffles once.
:::

::: resources
- Docs: [Join hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · BROADCAST, MERGE, SHUFFLE_HASH hints and how they interact with statistics
- Docs: [Join in Spark SQL reference](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · semi, anti and the other join types
- Docs: [Performance tuning: join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast threshold and AQE join conversion
- Book: [The Internals of Spark SQL, JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the order in which the planner tries broadcast, shuffled hash and sort-merge
- Repo: [Apache Spark source, DataFrame API](https://github.com/apache/spark/blob/master/sql/api/src/main/scala/org/apache/spark/sql/Dataset.scala) · `dropDuplicates`, `sortWithinPartitions` and `isEmpty` definitions
:::

## Compute less and reuse what you computed

After the scan and the shuffles are as small as they can be, the remaining cost is CPU per row and work done more than once. This group covers the operations that are expensive per row (Python UDFs, exact distinct counts, early explodes, giant expressions), the actions that quietly trigger whole jobs, and the tools for not repeating work: caching, exchange reuse and broadcast.

### Cheaper expressions and fewer actions

::: plain
Compare a kitchen where each cook chops their own onions with a sharp knife, with one where every onion is sent to another building to be chopped by hand and sent back. A Python UDF is the second kitchen: the rows travel out of the engine, are processed, and come back. A built-in function is the first one. Likewise, asking "is the pot empty?" by emptying and weighing the whole pot is an action done the expensive way.
:::

**Replace Python UDFs with engine-native expressions.** A built-in or SQL expression runs inside the JVM, is visible to Catalyst (so it can be pushed down, constant-folded and fused into whole-stage code generation), and costs nothing per row for serialization. A Python UDF is opaque: Catalyst cannot see inside it, cannot push a filter that uses it, and each batch of rows is serialized to a Python worker and back. Prefer, in this order: a built-in function (`F.lower`, `F.regexp_extract`, `F.when`), a SQL expression through `F.expr`, a higher-order function over arrays (`transform`, `filter`, `aggregate`, `exists`, `zip_with`), and only then a vectorised UDF (`pandas_udf`, Arrow-backed), which processes a batch at a time. Plain row-at-a-time UDFs are the last resort. For the mechanics of the Python boundary see [Python runtime](#pyruntime) and the [UDF section](#udf).

```python
@F.udf("boolean")
def is_android(s): return s.startswith("and")
df.filter(is_android("ua")).explain()    # Filter pythonUDF0 <- ArrowEvalPython [is_android(ua)]
df.filter(F.col("ua").startswith("and")).explain()   # one Project, the filter folds into the scan stage
```

On Spark 4.3.0 the UDF version adds an `ArrowEvalPython` node with a separate `Filter` on its output. The built-in version has no Python node at all, and on a real file scan it also appears in `PushedFilters`.

**Avoid the actions that look harmless.** Every action re-executes the lineage from the source unless something was cached or written. Three common leaks:

- `if df.count() > 0` runs a complete aggregation job to ask a yes or no question. Use `df.isEmpty()`, which stops once it finds a row (equivalent to `limit(1)` and checking), and prefer no check at all when an empty write is harmless.
- `rows = df.collect()` followed by a Python loop moves the whole result to the driver, and every row is also a Python object. Express the loop body as a DataFrame operation; if you need Python per row, use `mapInPandas` or `foreachPartition` so the work stays on executors. Use `collect` only for results known to be small.
- A loop that calls `filter(date == d).write...` for each date launches one job per iteration, each with its own planning, listing and scheduling overhead. A single write with `partitionBy("event_date")` does it in one job.

**Explode late, aggregate approximately, build expressions once.**

- `explode` multiplies rows by the array length. Filter and project before exploding, and use higher-order functions (`filter`, `exists`, `aggregate`) when you only need a property of the array, so the rows never multiply.
- `approx_count_distinct` uses HyperLogLog++ with a configurable relative standard deviation (`rsd`, default 0.05) and a few kilobytes of state per group, whereas `countDistinct` must keep every distinct value and is rewritten into an extra aggregation stage. `percentile_approx` does the same for quantiles. On 1,000 rows with 50 true distinct users the approximate count returned 52, which is the expected kind of error; use it when the consumer tolerates a few percent. Where exact counts are required and the cardinality is huge, pre-aggregate distinct keys in a first `groupBy` and count in the second.
- Hundreds of chained `withColumn` calls each add a `Project` that the analyzer and optimizer must re-process, so planning time can grow faster than the data size, and a very deep plan can exhaust the driver. Build a list of `Column` expressions and apply it with one `select`, or use `withColumns` with a dict.
- In RDD code, `reduceByKey` combines values on the map side before the shuffle, while `groupByKey` ships every value and materialises each group in memory. Use `reduceByKey`, `aggregateByKey` or `combineByKey` for aggregations. In DataFrame code, the optimizer already does the map-side partial aggregate for you.

> **Pitfall:** A pandas UDF is not free either. It removes per-row serialization, but the data still leaves the JVM, and a UDF that keeps state per call or builds a Python object per row loses most of the gain. Always compare its plan and runtime against the built-in version before assuming the UDF is justified.

::: deeper
**What a Python UDF costs, structurally.** The plan node (`BatchEvalPython` for classic pickled UDFs, `ArrowEvalPython` for Arrow-based ones) buffers rows, sends them to the Python worker process over a local socket, and receives the results. The JVM side can no longer use whole-stage codegen across that node: the pipeline breaks into two codegen stages with the Python node between them, so even the neighbouring operators lose fusion. Spark also pushes UDF arguments only as far as the UDF, and projections of columns the UDF needs are still decoded in full. A filter built on a UDF runs after the scan, so it also loses `PushedFilters`.

**Why `distinct` aggregation is rewritten.** For `count(distinct x)` alongside other aggregates, Spark's `RewriteDistinctAggregates` rule expands each input row into several rows, one per aggregation group, and aggregates twice. That is why a query with `count(distinct a), count(distinct b)` is several times heavier than the same query with `approx_count_distinct`. Sketch-based alternatives, such as the built-in `hll_sketch_agg` and `kll_sketch_agg_*` functions (both present on 4.3.0), merge across partitions at a few kilobytes per group.

**Count-as-check variants.** Several other idioms trigger a full job: `len(df.collect())`, `df.rdd.isEmpty()` (works but is a Python round trip), `df.count() == 0` and `df.take(1)` inside a loop. The planner turns `limit(1)` into a `CollectLimit` that scans partitions incrementally, starting with one partition and scaling up, so on an unfiltered table it reads only a small part. On a heavily filtered query it can still scan everything before finding the first match, which is correct behaviour but means "isEmpty" is cheap only when the answer is usually "not empty".

**Plan size and driver pressure.** Each `withColumn` adds a node, and Catalyst rules run to a fixed point per batch, so cost grows with plan depth. Loops that union hundreds of DataFrames produce a plan with hundreds of children, and recursion over it can overflow the driver's stack. Build the union once with `functools.reduce` over a small list, or better, read the inputs as one DataFrame from a list of paths, or use `unionByName` in a reasonable batch size, and write intermediate results with `localCheckpoint` or to storage when a plan grows too large.

> **Interview:** "A job spends 70 percent of its time in a stage that has `ArrowEvalPython` in the plan. What do you do?" First read what the UDF does: usually it is a string or date manipulation that has a built-in or SQL equivalent, or a lookup that is a join. Rewrite it with built-ins or higher-order functions so the logic stays in the JVM, the filter can push down, and codegen is not broken. If it truly needs Python (a model, a library), switch to a `pandas_udf` or `mapInPandas` so the cost is per batch, tune `spark.sql.execution.arrow.maxRecordsPerBatch`, and make sure the heavy initialisation happens once per worker rather than per row. Validate with the plan and with before-and-after stage times in the UI.
:::

::: check
?? Why does a filter that uses a Python UDF prevent pushdown?
Catalyst cannot see inside the UDF, so it cannot translate it into a source filter. The filter runs above the scan on rows already decoded and, in the Python case, shipped to a worker.

?? What is wrong with `if df.count() > 0: df.write...`, and what replaces it?
It runs a full aggregation job just to test emptiness. `df.isEmpty()` stops when it finds a row; often the check is unnecessary because writing zero rows is harmless.

?? When would you choose `approx_count_distinct` over `countDistinct`, and what do you give up?
When the consumer tolerates a few percent of error, such as dashboards and monitoring. It uses a small fixed-size sketch and no extra expansion stage, at the price of exactness.
:::

::: resources
- Video: [Spark performance talks](https://www.youtube.com/@Databricks/search?query=performance%20tuning) · Databricks conference sessions on tuning and query rewrites
- Docs: [Built-in functions](https://spark.apache.org/docs/latest/api/sql/index.html) · searchable SQL function reference, including higher-order functions and sketches
- Docs: [Python UDFs in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/python_udtf.html) · Python user-defined table functions (UDTFs) guide; the PySpark UDF pages are linked from the UDF section
- Blog: [Working with nested data using higher-order functions in SQL](https://www.databricks.com/blog/2017/05/24/working-with-nested-data-using-higher-order-functions-in-sql-on-databricks.html) · how `transform` and `filter` replace explode-and-regroup
- Repo: [RewriteDistinctAggregates](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/RewriteDistinctAggregates.scala) · the rule behind the cost of `count(distinct)`
:::

### Caching, reuse and broadcast

::: plain
If you need the same ingredient for three dishes, you prepare it once and put it in the fridge. But a fridge is small: stock it with everything and there is no room left, and anything left for weeks goes stale. Caching a DataFrame is the fridge. Spark also has a smaller habit of its own: if one recipe asks for the same prepared ingredient twice, it makes it once.
:::

Spark evaluates lazily and has no memory of previous actions. A DataFrame is a recipe, so every action re-runs the recipe from the source, including its scans and shuffles. Reuse happens at three levels:

| Level | What is reused | Scope | You control it by |
|---|---|---|---|
| Exchange and subquery reuse | An identical shuffle or scalar subquery result | Inside one query | Writing the query so that duplicates are identical |
| `cache()` / `persist()` | Computed partitions held in memory or on disk | Across actions in one application | `df.cache()`, `unpersist()` |
| Written intermediate table | Materialised files | Across applications | Write once, read many (Parquet, Iceberg, Delta) |

**Exchange and subquery reuse.** When the same sub-plan appears twice in a query, Spark plans the second as a `ReusedExchange` that reads the first one's shuffle output. This is controlled by `spark.sql.exchange.reuse` and `spark.sql.execution.reuseSubquery`, both `true` by default. A common way to trigger it is to derive two results from one aggregated DataFrame and union or join them:

```python
a = t.groupBy("user_id").agg(F.sum("amount").alias("s"))
a.filter("s > 10").unionAll(a.filter("s <= 10")).explain()   # with AQE disabled to read the final plan
# Union
# :- ... Exchange hashpartitioning(user_id, 8) [plan_id=81]
# +- ... ReusedExchange [user_id, sum], Exchange hashpartitioning(user_id, 8) [plan_id=81]
```

The aggregation runs once; the second branch reads the same shuffle files. With AQE on, the initial plan printed by `explain()` does not show the reuse, because it is applied when query stages are created; read it from the SQL tab after the query ran, or disable AQE only for the check. Reuse needs canonically identical sub-plans: a different filter or an extra column below the exchange makes the two plans differ and each is computed separately.

**`cache()` and `persist()`.** Caching helps when the same DataFrame feeds several actions or several branches that cannot be turned into one plan. On Spark 4.3.0 `df.cache()` uses the storage level `Disk Memory Deserialized 1x Replicated`, that is `MEMORY_AND_DISK`. It is lazy: nothing is stored until an action runs, and a partial action such as `take(1)` caches only the partitions it touched. Rules of thumb:

- Cache **after** filtering and projecting, so what you hold is the narrow data.
- Cache only what is used at least twice, and **`unpersist()`** as soon as the last consumer finishes; Spark evicts least-recently-used blocks, but a stale cache still occupies storage memory that execution could otherwise borrow.
- Prefer writing to storage when the intermediate result is large, expensive, and reused across jobs or by restart: files are durable and survive executor loss, whereas cached blocks are recomputed from lineage if an executor dies.
- A cached DataFrame loses file-level layout, so later filters scan the cache entirely (see the first topic).

**Explicit broadcast.** `spark.sql.autoBroadcastJoinThreshold` defaults to 10 MB, based on estimated size from statistics. When the dimension is the result of filters, joins or a file source without column statistics, the estimate may be absent or far too high, and Spark falls back to a sort-merge join of two large inputs. `broadcast(dim)` or a `/*+ BROADCAST(dim) */` hint states the intent and skips the estimate. Pre-filter and project the dimension first so the broadcast is small; a broadcast must fit in driver memory (it is collected there first) and in every executor.

> **Pitfall:** Broadcasting a table that is actually large, because "it should be small", gives an out-of-memory error on the driver or executors, or very slow broadcasts. Check the size of the broadcast relation in the SQL tab (`data size` on the `BroadcastExchange` node) rather than trusting the table's row count.

::: deeper
**How the cache is stored.** `CacheManager` keys cached data by the canonicalised logical plan, so a different but equivalent DataFrame can hit the same cache. Data is held as `CachedBatch` columnar byte arrays; by default the in-memory columnar format is compressed, which usually makes the cached size smaller than the deserialized JVM objects but larger than the Parquet on disk. The size of the cache is visible in the Storage tab with the fraction cached; a fraction below 100 percent means some partitions did not fit and are either recomputed or read from disk depending on the level. Memory regions and eviction rules are covered in [Memory](#memory).

**Reuse and AQE.** With adaptive execution each exchange becomes a shuffle query stage, and `ReuseExchangeAndSubquery` runs on the final plan; the Spark UI shows "ReusedExchange" in the query plan graph and the reused stage appears as skipped. Because of AQE, the number of tasks in a reused stage can differ from the original after coalescing, but the data is the same.

**Cache pitfalls that show up in production.** A cached DataFrame built from a non-deterministic function such as `rand()` or `uuid()` can return different values after eviction and recomputation, a source of subtle bugs; for such data write the result or use `checkpoint`. Caching a DataFrame and then modifying the underlying table does not invalidate the cache automatically for all sources (use `spark.catalog.refreshTable` or `REFRESH TABLE`). And `cache()` on a very wide table that feeds only one action wastes memory and time, because the first action pays the cost of building the cache without any later benefit.

**Subquery and dynamic filter reuse.** Scalar subqueries that appear several times with identical text are computed once when `spark.sql.execution.reuseSubquery` is on. With dynamic partition pruning, the dimension side of the pruning filter can reuse the join's own broadcast exchange, so the dimension does not have to be built twice.

> **Interview:** "When would you cache, and when would you write to a table instead?" Cache when the same narrowed DataFrame is read by several actions in one application and fits in executor storage memory, and release it as soon as the last consumer is done. Write a table or files when the result is expensive, large, shared across jobs or needs to survive a failure, because cached blocks vanish with the executor and the application. Before either, check whether a single query shape lets Spark reuse the exchange for free, because that costs no memory at all.
:::

::: check
?? Where does `ReusedExchange` appear in a plan and what does it mean?
In a query where an identical shuffle occurs twice. The second occurrence reads the output of the first one instead of recomputing, which is controlled by `spark.sql.exchange.reuse` (default `true`).

?? You cache a DataFrame, then run one action on it and never touch it again. Is this good?
No. The first action pays to build the cache and no later action benefits; it also holds storage memory until `unpersist()`.

?? Why can an explicit `broadcast()` beat the automatic threshold?
The automatic decision depends on size estimates, which may be missing or too large for filtered or computed inputs. The hint states the intent, but the table must really be small.
:::

::: resources
- Docs: [Caching data](https://spark.apache.org/docs/latest/sql-performance-tuning.html#caching-data) · cache, uncache and the in-memory columnar settings
- Docs: [RDD persistence](https://spark.apache.org/docs/latest/rdd-programming-guide.html#rdd-persistence) · storage levels and which to choose
- Book: [The Internals of Spark SQL, CacheManager](https://books.japila.pl/spark-sql-internals/CacheManager/) · how cached plans are matched and invalidated
- Book: [The Internals of Spark SQL, ReuseExchangeAndSubquery](https://books.japila.pl/spark-sql-internals/physical-optimizations/ReuseExchangeAndSubquery/) · the rule that creates `ReusedExchange`
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst design behind the optimizer behaviour used throughout
:::

## Case studies to prepare

Interviewers do not ask for a list of tuning flags. They ask for a time you made something faster, and then probe each claim. A good story has the same five parts every time, and every number in it can be traced to something you looked at.

### Turning rewrites into interview stories

::: plain
A doctor does not say "I gave the patient medicine". They say what the symptom was, which test showed the cause, what they prescribed, and how the patient was afterwards. A performance story is the same: symptom, evidence, change, result, and what you would watch for next.
:::

The five parts:

1. **Symptom**: what the user or the SLA saw. "The nightly aggregate went from 40 to 170 minutes over three months" is a symptom; "the job was slow" is not.
2. **Evidence**: which tool showed where time went. Stage timeline and task-time distribution in the Spark UI, the SQL tab's scan and exchange metrics, `explain("formatted")`, shuffle read and spill figures, executor GC time. State the one number that pointed to the cause (for example one task running 40 times the median).
3. **Change**: the specific rewrite, tied to a mechanism from this section.
4. **Result**: before and after for runtime, bytes read or shuffled, and cost, measured on comparable data. Mention what you did to confirm results were identical.
5. **Follow-up**: a guardrail so it does not regress (a data quality check, a test on the plan, an alert on input size).

Five stories worth preparing, each mapped to a pattern here:

| Story | Symptom and evidence | Rewrite | Mechanism |
|---|---|---|---|
| Hours to minutes by fixing skew | One task far longer than the median in the stage page, large shuffle read on it, executor idle time | Salt the hot key, broadcast the small side, or let AQE skew join handle it ([Skew](#skew), [AQE](#aqe)) | Work spread across all cores instead of one |
| Join rewritten to broadcast after pre-filtering | Sort-merge join of a large fact table with a "small" dimension; exchange on both sides | Filter and project the dimension, add `broadcast()` | One shuffle removed; fact side no longer moves |
| Python UDF replaced by built-ins or a pandas UDF | `ArrowEvalPython` or `BatchEvalPython` in the plan, one slow stage, no pushed filter | Built-in or higher-order functions; pandas UDF if Python is needed | Codegen restored, filter pushed, no per-row serialization |
| Small-files compaction that fixed read times | Thousands of tiny input tasks, listing time, scheduling overhead dominating | Compaction job or table-format rewrite, right-sized output with `repartition` ([Small files](#smallfiles)) | Fewer tasks and file opens, larger sequential reads |
| Right-sizing a cluster | Low CPU and memory utilisation in executors, idle cores, over-provisioned memory | Smaller executors, dynamic allocation, tuned shuffle partitions; savings measured against the SLA | Pay for what the job actually uses |

[[fig:querypat_story]]

A published example of a story at scale is Meta's account of moving a 60 TB-plus production pipeline to Spark, which walks through the reliability and performance fixes the team had to make, and is a good model for how to structure the narrative and the numbers.

> **Tip:** Keep one story per category (read, shuffle, compute, repeat) so that whichever bucket the interviewer probes, you have a measured example. An honest story with a modest 2x win and a clear chain of evidence is stronger than a claimed 100x with no trace.

::: deeper
**Defending the numbers.** Expect follow-ups. "How did you know it was skew and not a slow node?" Task duration distribution, input size per task and the same task being slow on retry rule out hardware. "Was the output identical?" Compare row counts and a checksum of key columns, or diff the two outputs. "Was the comparison fair?" Run both versions on the same cluster shape, with cold caches (or both warm), at a similar time of day, and account for AQE changing partition counts between runs. "Does it still hold at 10x data?" Name what scales (shuffle bytes, state) and what does not.

**Cost framing.** For cost, translate the result into executor-hours: the sum of executor count times runtime. A job that halves its shuffle but needs more memory per executor may not save money. In a managed environment, name the unit you were billed in (vCPU hours, node hours or a platform-specific unit) and convert the result into it.

**Regression guards.** The most senior part of a story is what stops the problem from returning: a test that asserts a join strategy or the absence of a Python node in the plan, a size alert on a broadcast side, a partition-count check on written output, and a runbook entry describing which UI metric exposed the problem.

> **Interview:** "Tell me about the most impactful optimization you have made." Pick one, and follow the five parts in under two minutes (the numbers below are illustrative, not a real case): "The daily revenue job went from 95 to 14 minutes. The SQL tab showed the scan read 4.2 TB for a one-day report, and `PushedFilters` was empty. The filter used a Python UDF to detect mobile traffic, so nothing was pushed and every column was decoded. I replaced it with a regular expression on the user agent plus an explicit filter on the `event_date` partition column, projected six columns instead of 300, and the scan dropped to 310 GB. Results matched row for row. I added a plan assertion in CI that fails if a Python eval node appears in this query." Then stop, and let them probe.
:::

::: check
?? Name the five parts of a performance story.
Symptom, evidence, change, result, follow-up guardrail.

?? What evidence separates data skew from a slow node?
Skew shows large input and shuffle read on the slow task and the same task is slow when retried elsewhere; a slow node shows normal input sizes with a slow machine, and retries on another node are fast.

?? Why report executor-hours rather than only wall-clock time?
Cost scales with resources times time, so a faster job on a larger cluster can cost more. Executor-hours make the cost and the SLA comparable.
:::

::: resources
- Article: [Apache Spark @Scale: A 60 TB+ production use case](https://engineering.fb.com/2016/08/31/core-infra/apache-spark-scale-a-60-tb-production-use-case/) · Meta engineering, a real migration with the performance and reliability changes behind it
- Docs: [Monitoring and Instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · the UI tabs and metrics used as evidence
- Docs: [Tuning Spark](https://spark.apache.org/docs/latest/tuning.html) · data serialization, memory and parallelism basics
- Video: [Spark performance talks](https://www.youtube.com/@Databricks/search?query=performance%20tuning) · conference sessions with worked before-and-after cases
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · reference for the plan nodes mentioned in the evidence step
:::

## Wrap-up

### Cheat sheet

| Situation | Rewrite |
|---|---|
| Filter on a column correlated with the partition column | Add a filter on the partition column itself |
| Filter not in `PushedFilters` | Compare the bare column with a literal of its type; remove UDFs and casts |
| Reading 300 columns, using 4 | `select` early; check `ReadSchema` |
| Join then `distinct` to check existence | `left_semi` join (`left_anti` for "not in") |
| Small dimension, sort-merge join chosen | Filter, project, then `broadcast(dim)` |
| Several aggregations joined back | One `groupBy().agg(...)`; `count_if` for conditional counts |
| `distinct()` on a wide row | `dropDuplicates` on keys, or dedupe before widening |
| Need top N | `orderBy().limit(n)` (TakeOrdered) |
| Need sorted files, not global order | `sortWithinPartitions` |
| Python UDF in the plan | Built-ins, `F.expr`, higher-order functions, then pandas UDF |
| `df.count() > 0` as a check | `df.isEmpty()` |
| `collect()` then a Python loop | DataFrame ops, `mapInPandas` or `foreachPartition` |
| Loop of writes per date or key | One write with `partitionBy` |
| Exact distinct count on huge data | `approx_count_distinct` (default `rsd` 0.05) |
| Early `explode` | Filter first; use `transform`, `filter` and `exists` on arrays |
| Hundreds of `withColumn` calls | One `select` with a list of expressions |
| `groupByKey` in RDD code | `reduceByKey` or `aggregateByKey` |
| Same DataFrame feeds many actions | Cache after narrowing, `unpersist()` after; or write once |
| Identical shuffle twice in a query | Expect `ReusedExchange`; make branches canonically identical |
| Cached table is filtered later | Filter before caching |

### Practice

::: try
**1. Review a query.** A job runs `events.filter(F.year("event_ts") == 2026).join(users, "user_id").select("user_id").distinct()` on `events` partitioned by `event_date` (300 columns, 4 TB). Name every problem and give the rewrite.
:::

?? A solution to 1
Problems: the filter is on `event_ts`, not the partition column, so every directory is read; all 300 columns are projected until late; the join exists only to check existence and then `distinct` shuffles again. Rewrite with a partition filter, an early projection, and a semi join against the projected key:

```python
vip = users.select("user_id")
out = (events.filter("event_date >= '2026-01-01' AND event_date < '2027-01-01'")
       .select("user_id")
       .join(F.broadcast(vip), "user_id", "left_semi"))
```

::: try
**2. Spot the leak.** A pipeline calls `df.count()` to log the row count, `df.count() == 0` to guard the write, then writes `df` to Parquet and also to a second table. How many times is the lineage computed, and what do you change?
:::

?? Answer to 2
Four times: two counts and two writes, each re-running the full lineage if `df` is not cached. Cache `df` after narrowing (or write it once and read it back), derive the count from one action, check emptiness with `isEmpty()` or skip the guard, and `unpersist()` after the second write.

::: try
**3. UDF removal.** A UDF returns the first element of an array column that is greater than 100 (or null). Rewrite it without a UDF, and describe the plan change you expect.
:::

?? A solution to 3
Use a higher-order function: `F.get(F.filter("xs", lambda x: x > 100), 0)` returns the first matching element, or null when none matches. Do not use `element_at(..., 1)` or `[0]` here: on 4.3.0 ANSI mode is on by default and both raise an error on an empty result, while `get` returns null. The plan no longer contains a Python eval node, and the work stays inside generated code.

::: try
**4. Interview task.** Your nightly job's scan stage reads 3 TB and returns 40 GB after filters, and the final write is tiny. You have 10 minutes. List the first four things you check and the order.
:::

?? Answer to 4
First, `explain("formatted")` on the scan: are `PartitionFilters` and `PushedFilters` populated, and does `ReadSchema` list only needed columns? Second, the SQL tab scan metrics: files and bytes read against table totals. Third, whether any UDF or cast sits between the filter and the scan, which blocks pushdown. Fourth, the data layout: whether files are sorted or clustered on the filter column so min/max statistics can skip row groups, and whether small files dominate task counts. Only after these would you look at shuffle settings.

### What comes next

You now have the set of rewrites that remove work from a query before any engine tuning. The next section, [JVM and garbage collection tuning](#gc), covers what remains after that: how executors spend memory and time inside the JVM, how to read GC logs and the Spark UI's GC time, and which heap and collector settings are worth changing.
