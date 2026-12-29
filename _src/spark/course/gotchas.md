This section is for engineers who can already build and tune Spark jobs and now face the short, sharp questions that interviewers use to separate people who have read about Spark from people who have debugged it. It assumes the sections where each behaviour is explained: [Execution model and scheduling](#sched), [Partitioning, caching and checkpointing](#partition), [Joins: semantics and API](#joins), [Physical join strategies](#joinphys), [UDFs, pandas and Arrow in PySpark](#udf) and [Event time, watermarks and windows](#eventtime). It does not re-teach them. It collects the traps, one question at a time, with the answer people give, the answer that is true and the section to read when the reason is not obvious.

**What you will be able to do afterwards**

- Answer a trick question in two sentences: the verdict first, then the one-line reason.
- Name the wrong answer before the interviewer does, and say why it sounds plausible.
- Predict, without running anything, what a UDF, an accumulator, `cache()`, `coalesce(1)` or a broadcast hint will do.
- Explain null handling, ANSI mode errors and time zone behaviour precisely enough to survive follow-up questions.
- Recite the Streaming and Kafka traps that depend on offsets, checkpoints and the replication settings.

**The mental model.** Almost every gotcha comes from one of five root causes. **Laziness**: nothing runs until an action, and every action replays the lineage. **Shuffles destroy order and placement**: anything that depends on row order or on which task a row sat in is an accident. **Retries and re-evaluation happen**: code with side effects or randomness runs more than once. **Three-valued logic**: a null is not a value you can compare. **Offsets are the truth in streaming**: whoever stores the offsets and when they are committed decides correctness. A candidate who can name the root cause can derive the answer to a question they have never seen.

[[fig:gotchas_recompute]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. Inside the explanation every gotcha is written the same way: the **trick question**, the **wrong answer** that people give, the **right answer** with its reason, and a link to the section that teaches the mechanism. Every behaviour stated here was checked on PySpark 4.3.0 in local mode, so where a number appears it came from a real run.

## Execution traps

The first group covers what Spark does and when. Laziness, caching and accumulators decide how many times work runs. Non-determinism decides whether the answer is the same on the second run. Both groups of traps vanish once you remember that a DataFrame is a plan, not data.

### Laziness, actions and caching

::: plain
A DataFrame is a recipe card, not a cooked meal. Writing the recipe costs nothing; cooking happens only when someone orders (an action), and every new order cooks the dish again from the raw ingredients unless you keep a portion warm on the counter (a cache). The trick questions all come from forgetting that the kitchen is idle until the order arrives.
:::

**Trick: "You call `cache()` and the job does not get faster. Why?"** The wrong answer is "caching is broken" or "there is not enough memory". The right answer is that `cache()` only marks the plan for caching; it launches no job. On 4.3.0 a `cache()` call started zero jobs. Data enters the cache only when an action computes the partitions. The speed-up appears from the *second* action onwards, and only for the partitions the first action actually produced.

That last clause is the deeper trap. After `df.cache()` on an 8-partition DataFrame, `df.take(1)` left 1 of 8 partitions cached, and `df.show(1)` stayed at 1. Only `df.count()` filled all 8. A partial action caches a partial result, so the next full action recomputes the missing partitions. To fill the cache deliberately, run a cheap action that touches every partition, such as `count()`.

SQL has both flavours. `CACHE TABLE t` is eager: right after it ran, the table's partitions were in the cache. `CACHE LAZY TABLE t` cached nothing until a query read the table. The DataFrame `cache()` behaves like the lazy form. The default storage level for a DataFrame is memory and disk, shown as "Disk Memory Deserialized 1x Replicated", which is a different default from `RDD.cache()` (memory only).

**Trick: "Does a cache belong to the DataFrame variable?"** The wrong answer is yes. The cache manager matches on the analysed *plan*, so a second DataFrame built with an identical plan reads the same cached data. In the check, a separately built twin of a cached DataFrame ran its UDF zero extra times. The reverse also bites: a DataFrame whose plan differs in any way misses the cache. See [Partitioning, caching and checkpointing](#partition).

**Trick: "What does an action cost?"** The wrong answer is "it reads the result". The right answer is that every action replays the whole lineage from the sources. Two `collect()` calls over a UDF that bumps an accumulator produced 200 increments for 100 rows; the cached version produced 100 (see the figure above). This is also the answer to "why did my job read the file twice": two actions, two scans, unless cached.

**Trick: "`count()` or `collect()` to check the size?"** `count()` ships one number to the driver. `collect()` ships every row, is capped by `spark.driver.maxResultSize` (1 GB by default) and risks driver memory. Use `count()`, `take(n)` or `limit(n)` to look at data and never `len(df.collect())`.

**Trick: "Why is `count()` on Parquet fast but `count()` after a UDF filter slow?"** The wrong answer is "UDFs are slow". The precise answer: for a plain count the plan reads no columns at all (`ReadSchema: struct<>` in the scan), and the work is bounded by file metadata and row group counts. A Python UDF filter forces every row into the Python worker. On 4.3.0 the plan shows an `ArrowEvalPython` node between the scan and the aggregate. The mirror image also holds: `select(udf(x)).count()` evaluated the UDF **zero** times, because the optimiser pruned the unused column. A UDF that only exists to produce a side effect will silently never run.

**Trick: "Why did my accumulator double count?"** Accumulator updates inside transformations are applied once per *execution* of the task, and a second action, a recomputed stage or a speculative duplicate runs the task again. Only updates made inside actions (such as `foreach`) are guaranteed exactly once per successful task. One check surprised: a task attempt that failed mid-way and was retried did not add its partial count in PySpark (the final value stayed at 100 for 100 rows), because updates from a failed attempt are discarded. The double counting that interviewers mean comes from recomputation, so the fix is to cache, to use an action for the update, or to avoid accumulators for correctness.

> **Pitfall:** An accumulator used to "count bad rows" inside a `map` or UDF reports a number that depends on how many actions ran and whether a stage was recomputed. Treat it as a diagnostic, never as a figure that feeds a decision.

> **Tip:** When someone asks any "how many times does it run" question, answer in two steps: how many actions, and whether the plan is cached or the stage output is reusable. Then add that retries and speculation can run a task again.

::: deeper
**Where the cache lives.** `Dataset.cache()` calls `persist(MEMORY_AND_DISK)`, which registers the plan with `CacheManager`. The first time a query containing that plan executes, `InMemoryRelation` builds `CachedBatch` objects (columnar, compressed by default) as the partitions are computed, and the block manager stores them under RDD block ids. `InMemoryTableScan` then replaces the original subtree in later plans. `unpersist()` removes the blocks; `spark.catalog.clearCache()` removes all of them.

**Why a partial action caches a partial result.** Block storage is per partition, and `take(n)` launches tasks incrementally, stopping once enough rows exist, so untouched partitions store nothing. A cached block lost to eviction or a lost executor is recomputed from lineage silently.

> **Interview:** "A job reads the same table twice and a colleague proposes `cache()`. What do you check?" A senior answer: "First whether there really are two actions over the same plan; `explain` and the SQL tab show the two scans. `cache()` is lazy, so the first action pays the cost and a partial action such as `take` would cache only some partitions. I would size the cached data in the Storage tab, because a cache that spills or is evicted gives little benefit. If the DataFrame is reused only once downstream, caching just adds memory pressure. If the plan has a non-deterministic step, I would cache or checkpoint so the second action sees the same rows."
:::

::: check
?? After `df = spark.read.parquet(p).cache()` no job appears in the UI. Is that a bug?
No. `cache()` is lazy for DataFrames; no job runs until an action reads the data. `CACHE TABLE` in SQL is the eager form.

?? A cached DataFrame was only ever used with `show()`. Is it fully cached?
No. `show()` and `take()` compute only the partitions they need, so only those partitions are stored. A `count()` fills all of them.

?? An accumulator incremented in a `map` reads 200 for 100 input rows. Why?
Two actions replayed the lineage, so the task ran twice. Cache the data, move the update into an action, or stop using the accumulator for anything that must be exact.
:::

::: resources
- Docs: [RDD programming guide: accumulators and persistence](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · the official warning that updates inside transformations may apply more than once
- Docs: [Spark SQL performance tuning: caching data](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · `CACHE TABLE`, `spark.sql.inMemoryColumnarStorage` settings
- Docs: [CACHE TABLE statement](https://spark.apache.org/docs/latest/sql-ref-syntax-aux-cache-cache-table.html) · eager and `LAZY` forms
- Book: [The Internals of Spark SQL: CacheManager](https://books.japila.pl/spark-sql-internals/CacheManager/) · how plans are matched to cached data
- Repo: [CacheManager.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/CacheManager.scala) · the source of plan matching
:::

### Non-determinism, UDFs, order and duplicates

::: plain
Imagine asking ten clerks to each sort a pile of index cards, then tipping all the piles into one box. The clerks finished at different times, so the box order is whoever arrived first. Any question that starts "which row do I get" or "in what order" has the same answer unless you wrote the rule down: the order is an accident of timing.
:::

**Trick: "Can a UDF run twice for the same row?"** The wrong answer is "no, a UDF is applied once per row". On 4.3.0 a deterministic Python UDF used in a `select`, then filtered by two conditions and projected again, ran **144 times for 100 rows**: once in the filter and again in the final projection for the 44 rows that passed. The same UDF referenced in both a filter and a select ran **194** times. The optimiser treats a deterministic function as safe to re-evaluate, so it may move, push or duplicate the expression. Retries and speculative tasks add more executions.

The right fix is to say what the function is. Declaring it with `asNondeterministic()` stopped the duplicate evaluation in the first query (100 runs instead of 144), because the optimiser no longer re-evaluates or reorders a non-deterministic expression. Two separate calls to the UDF in one query still run twice (194), because they are two expressions. The durable answer: keep UDFs pure, avoid side effects, and when a result must be evaluated once, materialise it with `cache()`, a write, or `checkpoint()`.

**Trick: "Why are `monotonically_increasing_id` values not consecutive?"** The wrong answer is "it is a bug" or "rows were deleted". The 64-bit id packs the partition id in the upper bits (shifted by 33) and a row counter in the lower bits. With 3 partitions of 2 rows the ids were 0, 1, 8589934592, 8589934593, 17179869184, 17179869185. They are unique and increase within a partition and across partition order, but have gaps. It is also not stable if the partitioning changes. For consecutive numbers use `row_number()` over a window, accepting a single-partition sort when no partition key is given, or `zipWithIndex` on the RDD.

**Trick: "`dropDuplicates(['k'])` keeps the first row, right?"** The wrong answer is yes. The plan is an aggregation with `first(...)` over the other columns, and `first` is not ordered unless the input is ordered, which a shuffle destroys. On a four-row DataFrame, repartitioning by one column before deduplicating kept row `a` for key 1; repartitioning into three partitions kept row `d`. Related: `distinct()` and `dropDuplicates()` with no argument are the same operation over all columns; with a column subset you must decide which row survives, and the deterministic way is a window.

```python
w = Window.partitionBy("k").orderBy(F.col("ts").desc())
latest = df.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
```

**Trick: "Does `orderBy` before a `groupBy`, join or write keep its order?"** The wrong answer is yes, as in a database cursor. A shuffle redistributes rows by key and merges map outputs in fetch order. For an order-insensitive aggregate such as `sum`, the optimiser *removed* the sort from the plan entirely. For `collect_list` it kept a local sort, but the final list order still depends on how partial results are merged, so it is not guaranteed. Sort after the shuffle, or use `sort_array`, or an explicit window ordering.

**Trick: "Why can `limit`, `first` or `collect_list` change between runs?"** All three pick rows from whichever partition answers first. `limit(n)` takes rows from the first partitions it scans; `first` is an aggregate without ordering; `collect_list` appends in arrival order. Add an explicit `orderBy` (with a tie-breaker) before `limit`, or accept an arbitrary sample.

**Trick: "Does `rand()` change on every action?"** In the check, `rand()` and `uuid()` columns returned identical values over two actions of the same DataFrame, because the seed is fixed when the plan is analysed. They are stable only for that DataFrame object, and only as long as partitioning and task layout are the same, so do not rely on them for anything requiring a stable key.

> **Pitfall:** Using `monotonically_increasing_id()` as a join key between two DataFrames that were built separately. The ids depend on partition layout, so the two sides do not line up.

> **Tip:** Before you answer any "which one" question, ask yourself what defines the order. If nothing does, say "arbitrary" and then say what you would add (a window, a tie-breaker, a sort key).

::: deeper
**Why the optimiser may duplicate a UDF.** Rules such as `CollapseProject` and filter pushdown merge adjacent projections and filters. A deterministic expression is semantically safe to evaluate twice, so the rules do not protect against it unless the expression is marked expensive or non-deterministic. For Python UDFs, `ExtractPythonUDFs` turns each call into a `BatchEvalPython` or `ArrowEvalPython` node; if the same call appears in a filter and a projection above it, both are evaluated. `asNondeterministic()` changes the expression's `deterministic` flag, which many optimiser rules check before moving it. See [UDFs, pandas and Arrow in PySpark](#udf) and [Catalyst optimizer and query planning](#catalyst).

**`monotonically_increasing_id` internals.** The expression is `MonotonicallyIncreasingID`, a non-deterministic leaf that keeps a per-partition counter in its state and ORs it with `partitionIndex << 33`. That limits the layout to 2^31 partitions and 2^33 rows per partition.

> **Interview:** "How do you pick the latest record per key, deterministically?" A senior answer: "`dropDuplicates` is arbitrary because it is a `first` aggregate over unordered data, so I use `row_number()` over a window partitioned by the key and ordered by the event timestamp with a tie-breaker such as an ingest sequence, then keep rank 1. On skewed keys I would watch the window's single-key partitions, and in streaming I would use `dropDuplicates` with a watermark or `foreachBatch` with a merge into a table."
:::

::: check
?? Why does a UDF show 144 evaluations for 100 input rows?
The deterministic expression appeared in both a filter and a projection above it, so the optimiser evaluated it in each place. `asNondeterministic()` or caching removes the duplication.

?? What is in the upper bits of a `monotonically_increasing_id` value?
The partition id, shifted left by 33 bits; the lower bits are a per-partition row counter. Hence gaps between partitions.

?? You `orderBy("ts")` and then `groupBy("k").agg(collect_list("v"))`. Is the list sorted by ts?
Not guaranteed. The shuffle and the merge of partial results decide the order. Use a window or `sort_array` on a struct that includes the timestamp.
:::

::: resources
- Docs: [User-defined functions (Python)](https://spark.apache.org/docs/latest/sql-ref-functions-udf-scalar.html) · determinism and evaluation notes
- Docs: [PySpark `asNondeterministic`](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.functions.udf.html) · the flag used above
- Repo: [Optimizer.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/Optimizer.scala) · `CollapseProject` and the other rules that merge adjacent projections
- Repo: [MonotonicallyIncreasingID](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/expressions/MonotonicallyIncreasingID.scala) · the 33-bit partition shift
- Docs: [Window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · the deterministic alternative to `dropDuplicates`
:::

## Data semantics traps

The second group is about what the answer means rather than how it is computed: null logic, errors that ANSI mode now raises, set and join operators that match the wrong columns, and timestamps that print differently from the instant they hold.

### Nulls, ANSI mode and time zones

::: plain
A null is an unreadable label on a box: you do not know what is inside, so you cannot say it equals anything, not even another unreadable box. ANSI mode is the strict inspector who stops the line when a box is broken, instead of quietly waving it through. A time zone is just the clock on the wall of the room you read the label in; the instant is the same, the digits differ.
:::

**Trick: "Why does `x NOT IN (subquery)` return nothing?"** The wrong answer is "the subquery is empty" or "a bug in Spark". The right answer is three-valued logic. With `b = {2, NULL}` and `a = {1, 2, 3}`, `NOT IN` evaluated to unknown for every row of `a`, so the result was empty. Without the null it returned 1 and 3. `NOT EXISTS` and a `left_anti` join both returned 1 and 3, because they test for a match instead of comparing against null. Use them, or filter nulls out of the subquery.

```sql
SELECT x FROM a WHERE x NOT IN (SELECT y FROM b);          -- empty when b has a NULL
SELECT x FROM a WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.y = a.x);  -- 1, 3
```

**The truth table to memorise.** `NULL = NULL` is null; `NULL <=> NULL` is true (null-safe equality); `NULL AND FALSE` is false; `NULL OR TRUE` is true; `NOT NULL` is null; `1 IN (1, NULL)` is true; `1 NOT IN (2, NULL)` is null. A `WHERE` keeps a row only when the predicate is true, so unknown behaves like false in filters.

**Trick: "`count(*)` versus `count(col)`?"** On the column `a, b, null, a`: `count(*)` and `count(1)` returned 4, `count(col)` returned 3, `count(DISTINCT col)` returned 2. Aggregates skip nulls: over an empty input `sum`, `avg` and `max` returned null while `count` returned 0, and `sum` over `{2, null}` returned 2. `GROUP BY` and `DISTINCT` treat nulls as one group, unlike `=`.

**Trick: "Does `col != 'a'` keep the null rows?"** The wrong answer is yes. The filter kept only `'b'`; the null row disappeared. To keep it add `OR col IS NULL`, or use `NOT (col <=> 'a')`. Sort order is also defined: ascending puts nulls first and descending puts them last. `NaN` is different from null: in Spark `NaN = NaN` is true and NaN sorts above every number, which is not how Python or Java compare them.

**Trick: "Which rows does the default window frame include?"** With an `ORDER BY` the default frame is `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, so rows with equal order keys (peers) share one running total. On values `(1,10), (2,10), (2,5), (3,1)` the running sum gave 10, 25, 25, 26 with `RANGE`, but 10, 20, 25, 26 with an explicit `ROWS` frame, and `last(v)` returned the last *peer*, not the current row. Without an `ORDER BY` the frame is the whole partition and `sum(v) over ()` returned 3 on every row.

**Trick: "What does ANSI mode change?"** On 4.x `spark.sql.ansi.enabled` is `true` by default, so the old advice "bad input becomes null" is wrong for new code. The table shows what 4.3.0 raised and what it returned with ANSI off.

| Expression | ANSI on (default) | ANSI off |
|---|---|---|
| `1/0` | `DIVIDE_BY_ZERO` | null |
| `cast('abc' as int)` | `CAST_INVALID_INPUT` | null |
| `2147483647 + 1` | `ARITHMETIC_OVERFLOW` | -2147483648 |
| `cast(3000000000 as int)` | `CAST_OVERFLOW` | -1294967296 |
| `array(1,2)[5]` | `INVALID_ARRAY_INDEX` | null |
| `element_at(array(1,2), 5)` | `INVALID_ARRAY_INDEX_IN_ELEMENT_AT` | null |
| `to_date('2024-13-45')` | `CAST_INVALID_INPUT` | null |
| `cast(1e20 as decimal(10,2))` | `NUMERIC_VALUE_OUT_OF_RANGE` | null |
| `map(1,2)[3]` | null | null |
| `sqrt(-1)` | NaN | NaN |

The tolerant forms are `try_divide`, `try_cast`, `try_add`, `try_element_at` and `get`; on 4.3.0 the first four each returned null for the bad input above. The interview point: a pipeline that now fails on one malformed record was previously corrupting it silently. Quarantine bad rows deliberately with `try_cast` and a check, rather than turning ANSI off.

**Trick: "Why does the same timestamp show a different day?"** The wrong answer is "Spark stores a time zone with it". `TIMESTAMP` (the default, `spark.sql.timestampType` is `TIMESTAMP_LTZ`) is a UTC instant; the *session* time zone, `spark.sql.session.timeZone`, controls how it is displayed, how a string is parsed, and where `date` boundaries fall. The instant `2024-01-01 22:30:00 UTC` printed as `22:30` in UTC, `2024-01-02 04:00` in Asia/Kolkata and `14:30` in America/Los_Angeles; `unix_timestamp` stayed 1704148200 in all three. But `cast(t as date)` returned January 1st in UTC and January 2nd in Kolkata, so a daily rollup changes with the setting. Parsing a bare string is zone-dependent too: `unix_timestamp('2024-01-01 10:00:00')` differed by 19,800 seconds between UTC and Kolkata. `TIMESTAMP_NTZ` has no zone and is unaffected.

Two further traps. `collect()` in Python returns a *naive* `datetime` converted to the Python process's local zone, not the session zone: with the session on UTC and the process on Kolkata, the value came back as 04:00 on January 2nd. And a string drops the offset, so on a daylight saving change `cast('2024-03-10 02:30:00' as timestamp)` in America/Los_Angeles silently became 03:30, and the two instants `01:30 -07:00` and `01:30 -08:00` on 2024-11-03 both rendered as the text `01:30:00`. Store UTC, keep the session on UTC, and convert at the edge.

> **Pitfall:** Setting `spark.sql.session.timeZone` differently on the writer and the reader of a daily table. The same instants land in different date partitions.

::: deeper
> **Interview:** "A daily revenue report changed after a cluster move. Why?" A senior answer: "The session time zone default follows the JVM. A different node image or `user.timezone` moved `cast(ts as date)` boundaries. I would pin `spark.sql.session.timeZone` to UTC in the job, store instants as UTC, and derive the business date with an explicit zone conversion, `to_utc_timestamp` or `from_utc_timestamp`, in one place."
:::

::: check
?? `a` is `{1,2,3}` and `b` is `{2,NULL}`. What does `a.x NOT IN (SELECT y FROM b)` return, and what is the safe form?
No rows. Use `NOT EXISTS` or a `left_anti` join, which return 1 and 3.

?? What does `1/0` do on Spark 4 by default, and how do you get null instead for one expression?
It raises `DIVIDE_BY_ZERO` because ANSI mode is on. Use `try_divide(1, 0)`.

?? Which setting decides on which calendar day an instant falls?
`spark.sql.session.timeZone`. The stored instant is UTC; the session zone controls display, string parsing and date boundaries.
:::

::: resources
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · the full truth tables for comparison, `IN` and aggregates
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · the list of `try_*` functions and error behaviours
- Docs: [SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · documented behaviour changes
- Docs: [Data types](https://spark.apache.org/docs/latest/sql-ref-datatypes.html) · `TIMESTAMP` versus `TIMESTAMP_NTZ`
- Docs: [Datetime patterns](https://spark.apache.org/docs/latest/sql-ref-datetime-pattern.html) · parsing and formatting rules
:::

### Unions, joins and broadcast hints

::: plain
A union is stapling two stacks of forms together by page position, not by what the page headings say. A join is a matchmaking service that refuses to match anyone with no name, and a broadcast hint is a request to hand out copies of one list to every office, which the service may decline if the arrangement is not possible.
:::

**Trick: "Does `union` match columns by name?"** The wrong answer is yes, like SQL `UNION` in some tools. Spark's `union` matches by **position**. Two string DataFrames, `(id, name)` and `(name, id)`, unioned to a row `('y', '2')` under `id` and `name`: the values were swapped silently because the types agreed. `unionByName` returned the right row. Use `unionByName` (with `allowMissingColumns=True` when schemas drift) whenever the sources are not generated by the same code.

**Trick: "Do rows with null keys join?"** The wrong answer is yes, because null equals null in the data. An inner join on a nullable key matched one pair; the null keys never match. `eqNullSafe` (`<=>`) matched both pairs. In a full outer join with `USING`, the two null-key rows came out as two separate rows. The skew corollary: millions of null keys all hash to one partition, so `coalesce` them into a salt or filter them out before the join (see [Data skew: detection and fixes](#skew)).

**Trick: "Does a `WHERE` on the right table of a left join change the join?"** Yes, and this is the favourite. After `left join ... WHERE r.w IS NOT NULL` the plan showed an `Inner` sort-merge join: the optimiser noticed the predicate rejects the null-extended rows and rewrote the join type. A condition meant to restrict the right side belongs in the `ON` clause. Also: duplicate keys multiply rows (two matching rows on each side produced 4), joining on an expression keeps two `id` columns (use `USING` or a list of names to merge them), and an implicit cross join is allowed on 4.3.0 (`range(3) × range(2)` gave 6), so a missing condition runs rather than fails.

**Trick: "Why was my broadcast hint ignored?"** The wrong answer is "Spark has the final say, hints are only advice". It does say that, but the stronger answer is a table of which side is allowed. With AQE off and the size threshold set to -1 so that only the hint can cause a broadcast, 4.3.0 gave:

| Join type | Hint on left side | Hint on right side |
|---|---|---|
| inner | broadcast (BuildLeft) | broadcast (BuildRight) |
| left outer | sort-merge | broadcast |
| right outer | broadcast | sort-merge |
| full outer | sort-merge | sort-merge |
| left semi, left anti | sort-merge | broadcast |

The rule: you may broadcast only the side that is *not* preserved. If the hinted side is the preserved one, the hint is ignored and the join falls back to sort-merge, silently. A hint on a non-equi join produced `BroadcastNestedLoopJoin`, which has its own cost problem. A hint also overrides `spark.sql.autoBroadcastJoinThreshold`: with the threshold at -1 an inner join with a hint still broadcast.

**Trick: "What is the size limit?"** Two different numbers. The automatic threshold `spark.sql.autoBroadcastJoinThreshold` defaults to 10 MB (10485760 bytes) and applies to *estimated* statistics. A hint ignores that threshold, but a broadcast relation has a size cap of 8 GB by default (a fixed limit in earlier releases, configurable as `spark.sql.maxBroadcastTableSize` since 4.1.0), beyond which the query fails with a "cannot broadcast the table that is larger than 8 GB" error. And the driver must collect the table first, so a hinted 2 GB table can fail on driver memory long before 8 GB. With AQE the threshold is re-checked against the real size after the shuffle stage.

> **Pitfall:** Broadcasting the "small" table that is small only after filtering. If statistics are stale, the planner sees the unfiltered size and picks a sort-merge join; the hint, or `ANALYZE TABLE`, fixes it. AQE often rescues the case at run time.

::: deeper
**Where the hint is applied.** `JoinStrategyHint` markers (`BROADCAST`, `MERGE`, `SHUFFLE_HASH`, `SHUFFLE_REPLICATE_NL`) are attached to the logical plan. `JoinSelection` in the planner checks `canBroadcastBySize`, the hint, and `canBuildBroadcastLeft` / `canBuildBroadcastRight` for the join type, which encode the preserved-side rule above. If the hint cannot be honoured, planning continues with the next strategy.

See [Joins: semantics and API](#joins) and [Physical join strategies](#joinphys).

> **Interview:** "I hinted `broadcast(small)` on the left of a left join and nothing changed. Why?" A senior answer: "A left outer join preserves the left side, so Spark cannot broadcast it; the hint is dropped and the plan shows a sort-merge join. I would either put the small table on the right side of a left join, flip to a right join, or restructure the query. I would confirm with `explain()` and look at the build side in the join node."
:::

::: check
?? `union` of `(id, name)` and `(name, id)` string DataFrames: what happens?
Columns are matched by position, so values land under the wrong names with no error. Use `unionByName`.

?? You write `left join` and then `WHERE right.col IS NOT NULL`. What join runs?
An inner join. The optimiser rewrites the join type because the filter rejects null-extended rows.

?? Which side can you broadcast in a left outer join?
Only the right side. Hinting the preserved left side is ignored.
:::

::: resources
- Docs: [Join hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · `BROADCAST`, `MERGE`, `SHUFFLE_HASH` and when each applies
- Docs: [Performance tuning: join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast threshold and AQE
- Book: [The Internals of Spark SQL: JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the strategy order
- Repo: [BroadcastExchangeExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/exchange/BroadcastExchangeExec.scala) · the broadcast size cap check and driver collection
- Docs: [DataFrame.unionByName](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.unionByName.html) · `allowMissingColumns`
:::

## Layout and offset traps

The last group covers where data sits: partitions and files in batch jobs, and offsets and checkpoints in streaming. In both, the surprise is that the layout a job produces was decided by a default nobody looked at.

### Partitions, shuffles and file counts

::: plain
Think of checkout lanes. `coalesce(1)` closes seven lanes and sends everyone, including the people still shopping, to lane one. `repartition(1)` lets everyone shop in parallel and only funnels them through one lane at the till. Both end at one till; only one of them keeps the shoppers fast.
:::

**Trick: "`coalesce(1)` or `repartition(1)` before a write?"** The wrong answer is "coalesce, it avoids a shuffle so it is cheaper". The right answer: `coalesce` merges partitions *within the current stage*, so the whole upstream computation runs in one task. On 4.3.0 `coalesce(1)` before a write ran **one stage with one task**; `repartition(1)` ran a map stage of 8 tasks and a final stage of 1. If the upstream holds a join, a UDF or a heavy scan, `coalesce(1)` makes the entire job single-threaded. Use `coalesce` for a cheap final merge after the work is already small.

[[fig:gotchas_coalesce]]

Two more differences. `coalesce` can only reduce: on a 2-partition DataFrame `coalesce(10)` stayed at 2 while `repartition(10)` gave 10. And `repartition(n)` appears in the plan as `Exchange SinglePartition` or hash/round-robin partitioning, an explicit shuffle that AQE does not coalesce when the number was requested.

**Trick: "How many partitions after a `groupBy`?"** Without AQE: `spark.sql.shuffle.partitions`, 200 by default. With AQE (on by default): that number is the *initial* count, and the final plan showed `AQEShuffleRead coalesced`, with fewer, larger partitions. A small result therefore does not produce 200 tiny tasks, but the answer "200" is still the right starting point. See [Adaptive Query Execution (AQE)](#aqe).

**Trick: "Why is a 10 GB gzip file read by one task?"** The wrong answer is "too few executors". Gzip is not splittable, so one file is one input split. In the check, a roughly 8 MB CSV with `spark.sql.files.maxPartitionBytes` lowered to 256 KB became 32 partitions, while its gzipped copy (0.78 MB) stayed at 1. The default for `maxPartitionBytes` is 128 MB. Fix at the source: write splittable formats (Parquet, ORC), or bzip2, or split the data into many gzip files, or read once and `repartition`.

**Trick: "Why did the job write thousands of tiny files?"** Each write task writes one file per distinct partition value it holds. Eight tasks, each holding all ten values of `k`, wrote **80 files** with `partitionBy("k")`. `repartition("k")` before the write gave 10, and so did `coalesce(1)` (one task, ten directories). Bounding file size needs `spark.sql.files.maxRecordsPerFile`: a limit of 500 rows on 8,000 rows over 8 tasks gave 16 files. With a very high-cardinality `partitionBy`, the file count is tasks times values, so repartition by the partition columns first. See [Small files and output layout](#smallfiles).

**Trick: "`groupByKey` versus `reduceByKey`?"** The wrong answer is "groupByKey is just slower". `reduceByKey` combines values per key on the map side, so a shuffle carries one partial result per key per task, while `groupByKey` ships every value and a single key's value list must fit in one task's memory, which is how hot keys cause OOM. On 200,000 pairs over 10 keys the PySpark shuffle wrote 1,296 bytes for `reduceByKey` against 3,076 for `groupByKey`, a gap that grows with value size. The modern answer is to avoid both and use `groupBy().agg()`, where Catalyst plans a partial aggregate before the exchange and a final one after it.

> **Pitfall:** `repartition(n)` before a write to control file size and then a `partitionBy` on top. The `n` partitions each still write one file per value, so the file count is again n times values.

::: deeper
**Why `coalesce` is narrow.** `CoalescedRDD` groups parent partitions into fewer child partitions with no data movement, so one task pulls several parent partitions sequentially. The scheduler cannot split a stage in the middle of a narrow chain. `repartition` is `coalesce(n, shuffle = true)`, which inserts a shuffle with a round-robin start to spread rows evenly. A skewed `repartition(col)` by a column can instead produce hot partitions.

**AQE and requested partition counts.** AQE coalesces partitions from shuffles that were inserted by the planner, to reach `spark.sql.adaptive.advisoryPartitionSizeInBytes`. A shuffle you asked for with `repartition(n)` keeps its count; a plain `repartition(col)` without a number may be treated as flexible. Check the final plan to see which one applied.

> **Interview:** "A job has a 40-minute stage with one task running. What do you check?" A senior answer: "I first look at whether it is a single input split, an unsplittable gzip, or a `coalesce(1)` or a global sort collapsing parallelism, or a skewed key. The task counts per stage in the UI and the plan's `Coalesce` or `Exchange SinglePartition` nodes tell which. Then I fix the cause: splittable format, `repartition` instead of `coalesce`, or a salted key."
:::

::: check
?? Why does `coalesce(1)` before a heavy write run slowly?
It merges within the stage, so the whole upstream runs as one task. `repartition(1)` keeps the upstream parallel and adds a shuffle.

?? A job writes `partitionBy("date")` from 200 tasks and produces 40,000 files. Why, and what is the fix?
Each task wrote a file for every date it held. Repartition by `date` before the write, or cap file sizes with `maxRecordsPerFile`.

?? Why does `reduceByKey` beat `groupByKey`?
It combines on the map side, shrinking the shuffle, and never needs all values of a key in memory at once.
:::

::: resources
- Docs: [Performance tuning: coalescing post-shuffle partitions](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · AQE partition settings
- Docs: [RDD programming guide: shuffle operations](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · why `reduceByKey` and `groupByKey` differ
- Docs: [Performance tuning: tuning partitions](https://spark.apache.org/docs/latest/sql-performance-tuning.html#tuning-partitions) · `spark.sql.files.maxPartitionBytes` and related settings
- Book: [High Performance Spark: Working with key/value data](https://www.oreilly.com/library/view/high-performance-spark/9781491943199/) · the `groupByKey` memory argument
:::

### Streaming and Kafka gotchas

::: plain
A streaming job is a reader who keeps a bookmark. Anything that touches the bookmark (deleting it, changing the pages per sitting, adding pages in the middle of the book) changes what the reader sees next. Most streaming traps are bookmark traps.
:::

**Trick: "Can you change `spark.sql.shuffle.partitions` for a running stateful query?"** The wrong answer is yes, set it and restart. State is stored per shuffle partition and the count is recorded at the first run. A query started with 3 partitions and restarted from the same checkpoint with the setting at 7 still reported `numShufflePartitions` of 3. To change it you need a new checkpoint and a state rebuild, so choose a generous number up front. See [Checkpointing, fault tolerance and exactly-once](#ft).

**Trick: "What happens if you delete the checkpoint?"** The query is a new query. It restarts from `startingOffsets`: `latest` (the default for streams) skips everything that arrived while it was down, `earliest` reprocesses everything and the state starts empty. In the check, a file stream with a fresh checkpoint reprocessed all four rows from both files.

**Trick: "Late data arrived after the watermark: where did it go?"** Dropped, silently, by stateful operators. With a watermark at 12:20, a row stamped 11:00 was dropped and counted in `numRowsDroppedByWatermark` (1 in the check), which is the metric to alert on. See [Event time, watermarks and windows](#eventtime).

**Trick: "Why does the Kafka sink produce duplicates after a restart?"** The last micro-batch is replayed from the checkpoint, and the Spark Kafka sink is at-least-once. Make consumers idempotent, or write with a transactional design; see [Kafka source and sink in Spark](#sparkkafka).

**Trick: "Why did adding a partition break per-key ordering?"** The default partitioner computes a hash of the key modulo the partition count, so after the count changes new records for a key can go to a different partition than older ones, and cross-partition order is undefined. Choose the partition count with headroom, or migrate to a new topic.

**Trick: "Why did a consumer group rebalance when a consumer was only slow?"** A consumer that does not call `poll()` within `max.poll.interval.ms` (5 minutes by default) is removed from the group, even though its heartbeat thread is alive, and a rebalance follows. Lower `max.poll.records` or speed up processing. See [Consumers, groups and rebalancing](#kcons).

**Trick: "Can two consumers in one group read the same partition?"** In a classic consumer group, no: a partition has at most one owner per group, so extra consumers sit idle. Share groups (KIP-932) lift that limit, with per-record acknowledgement and no per-partition ordering guarantee.

**Trick: "`acks=all` with `min.insync.replicas=1`: durable?"** No. If the in-sync set has shrunk to the leader, `acks=all` is satisfied by one copy, and losing that broker loses acknowledged data. Durability needs replication factor 3, `min.insync.replicas=2` and `acks=all`. See [Replication, durability and KRaft](#krepl).

**Trick: "Offsets reset after a long outage?"** Committed offsets of an idle group expire after `offsets.retention.minutes` (7 days by default), and on the next start `auto.offset.reset` decides (`latest` by default, `earliest` if set). A Spark query reads offsets from its checkpoint instead, and fails with data loss if retention already deleted them, unless `failOnDataLoss` is false. See [Kafka failure scenarios and errors](#kfail).

::: deeper
**Why the checkpoint wins.** Spark's Kafka source records offsets in the offset log and does not rely on group commits, which is why changing `startingOffsets` has no effect on an existing checkpoint. Kafka's own design explains the retention and replication semantics behind several answers above.

**Offsets in two places.** A plain Kafka consumer commits offsets to the broker, where they are subject to `offsets.retention.minutes`. A Structured Streaming query keeps its own offsets in the checkpoint's offset log and commit log, so a restart replays exactly the batch that was planned but not committed. That replay is why sinks must be idempotent, and why a batch can repeat after a crash between the sink write and the commit. **Stateful change.** Because the partition count is baked into the stored state, the supported ways to change parallelism are a new checkpoint with a planned backfill, or choosing a high count at the start and letting it be shared across executors.

> **Interview:** "A stateful job needs more parallelism, what are the options?" A senior answer: "The state is bound to the shuffle partition count in the checkpoint, so I cannot just change the setting. I would plan a migration: read state with the state data source if available, or start a new checkpoint from a known offset and backfill, or use a larger count from the start. I would not delete the checkpoint without deciding what happens to the offsets."
:::

::: check
?? You restarted a stateful query with a different `spark.sql.shuffle.partitions`. What count does it use?
The one stored in the checkpoint from the first run.

?? Why does deleting a checkpoint cause either a gap or a replay?
The query restarts from `startingOffsets`: `latest` skips, `earliest` replays.

?? Is `acks=all` alone enough for durability?
No. With `min.insync.replicas=1` the leader alone can satisfy it. Pair it with replication factor 3 and `min.insync.replicas=2`.
:::

::: resources
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/structured-streaming-programming-guide.html) · checkpoints, watermarks and recovery rules
- Docs: [Kafka integration guide](https://spark.apache.org/docs/latest/structured-streaming-kafka-integration.html) · `startingOffsets`, `failOnDataLoss`, sink guarantees
- Docs: [Kafka design](https://kafka.apache.org/43/design/design/) · official
- Docs: [Kafka consumer configs](https://kafka.apache.org/documentation/#consumerconfigs) · `max.poll.interval.ms`, `auto.offset.reset`
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · share groups
:::

## Wrap-up

### Cheat sheet

| Gotcha | One-line answer |
|---|---|
| `cache()` did nothing | Lazy; an action fills it, and a partial action fills part |
| Two actions, double work | Every action replays the lineage unless cached |
| Accumulator double counts | Updates in transformations rerun with recomputation |
| UDF ran twice | Deterministic expressions can be duplicated; mark non-deterministic or cache |
| `monotonically_increasing_id` gaps | Partition id in the upper bits, shifted by 33 |
| `dropDuplicates` keeps which row | An arbitrary one; use `row_number` |
| `NOT IN` with a null | Unknown for every row; use `NOT EXISTS` or anti join |
| `count(*)` vs `count(col)` | Rows versus non-null values |
| ANSI mode | Errors by default on 4.x; use `try_*` for tolerance |
| Time zone | UTC instant, session zone decides display and date boundaries |
| `union` | By position; use `unionByName` |
| Null join keys | Never match; `<=>` does |
| Left join plus right filter | Becomes an inner join |
| Broadcast hint ignored | Preserved side cannot be broadcast |
| `coalesce(1)` | One task for the whole upstream stage |
| Gzip file | Not splittable, one task |
| Many small files | Tasks times partition values; repartition by the key |
| Checkpoint partition count | Fixed at first run |
| `acks=all`, ISR 1 | One copy can satisfy it |

### Practice

::: try
**1. Predict.** `df.cache(); df.show(5); df.count()`: when do the partitions enter the cache?
:::
?? Answer to 1
`cache()` runs nothing. `show(5)` computes and caches only the first partition(s) needed. `count()` computes the rest, so all partitions are cached after it.

::: try
**2. Fix.** A report lists customers with no orders using `WHERE id NOT IN (SELECT customer_id FROM orders)` and returns zero rows. Rewrite it and explain.
:::
?? A solution to 2
The subquery contains a null `customer_id`, so `NOT IN` is unknown for every row.

```sql
SELECT c.id FROM customers c
WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id)
```

::: try
**3. Diagnose.** A nightly job ends with `coalesce(1).write.parquet(...)` and now takes four hours. What happened and what do you change?
:::
?? Answer to 3
The whole upstream stage, including a join and a UDF, runs in one task. Replace it with `repartition(1)`, or write many files and compact afterwards.

::: try
**4. Production.** Daily totals differ between two clusters. Give three checks.
:::
?? Answer to 4
Compare `spark.sql.session.timeZone`, compare `spark.sql.ansi.enabled`, and check for non-deterministic `dropDuplicates` or `first` choices. Pin the time zone to UTC and make ordering explicit.

### What comes next

The next section, [Predict jobs, stages, tasks and plans](#predict), turns these semantics into counting exercises: given code, how many jobs, stages and tasks will Spark run.
