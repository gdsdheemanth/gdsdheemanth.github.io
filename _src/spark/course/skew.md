This section is for engineers who can read a stage page and a physical plan and who now have to answer the most common performance question in a Spark interview: "one task runs for an hour while the rest finish in seconds, what do you do?" It assumes [Tuning methodology and resource sizing](#method) (how to measure before changing anything), [Shuffle internals](#shuffle) (hash partitioning and shuffle blocks), [Adaptive Query Execution (AQE)](#aqe) (runtime re-planning from shuffle statistics) and [Physical join strategies](#joinphys) (broadcast and sort-merge joins). Skew is where all four meet: the symptom is in the UI, the cause is in the partitioning, and the fixes are a mix of planner features and manual rewrites.

**What you will be able to do afterwards**

- Recognise skew from the stage page quantiles, the task table and the event timeline, and tell it apart from a stage that is merely large.
- Find the hot keys with a count query and spot the hidden ones: `null`, empty strings, `-1`, `'unknown'`, a default tenant id.
- Pick the right fix in the right order: remove the shuffle (broadcast), let AQE split the partition, clean junk keys, isolate hot keys, salt a join, use two-phase aggregation, or change how the output is written.
- Explain why AQE's skew join handling cannot help a `groupBy` or a window, and what to do instead.
- Diagnose skew in streaming jobs: uneven Kafka partitions, hot keys in state stores and uneven micro-batch tasks.

**The mental model.** Spark assigns every row to a partition by a function of its key, usually `hash(key) pmod N`. The function is blind to how many rows each key has, so a key with 40% of the rows puts 40% of the data in one partition, and a partition is processed by exactly one task. A stage finishes when its last task finishes, so the duration of the stage is the duration of the biggest partition, no matter how many cores are idle. Every fix in this section does one of three things: avoid the shuffle that creates the partition, cut the big partition into several tasks, or change the key so the rows spread out in the first place.

[[fig:skew_timeline]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Finding skew

Skew is cheap to confirm and expensive to guess at. The two topics below cover the two places evidence lives: the Spark UI (which task, which stage) and the data itself (which key). The habit worth building is to confirm both before applying any fix, because every fix has a cost and the wrong one wastes a day.

### Reading skew in the Spark UI

::: plain
Imagine a moving company sending eight movers to empty eight rooms. Seven rooms hold a few boxes each. One room is a warehouse. The seven movers are done by lunch and stand around, while the eighth works until midnight. The job is done at midnight. Skew in Spark is exactly this: the work is not shared evenly, so the cluster's size stops mattering.
:::

**What the symptom looks like.** The classic report is "the stage is stuck at 199/200 tasks". The progress bar shows almost everything done, the executors page shows most cores idle, and one executor is busy. Three screens in the Spark UI give the evidence.

[[fig:uiStage]]

1. **Summary Metrics for Completed Tasks** (stage detail page). It lists the minimum, 25th percentile, median, 75th percentile and maximum of task duration, GC time, shuffle read size and spill. Skew shows as a maximum hundreds of times the median while the 75th percentile is normal:

| Metric | Min | 25th | Median | 75th | Max |
|---|---|---|---|---|---|
| Duration | 2 s | 4 s | 5 s | 6 s | **48 min** |
| Shuffle read size | 40 MB | 60 MB | 70 MB | 80 MB | **38 GB** |
| Spill (disk) | 0 | 0 | 0 | 0 | **22 GB** |

2. **The task table**, sorted by Shuffle Read Size or by Duration. The top row is the straggler. Note its host and whether it shows `Spill (Memory)` and `Spill (Disk)`. A skewed reduce task cannot fit its input in execution memory, so it sorts and spills, and that makes it slower still. The same task with large GC time is a sign the row objects or the aggregation buffers are too big for the heap.
3. **The event timeline** (expand "Event Timeline" on the stage page). Each task is a bar; skew is one very long bar while the other cores finish and go idle, which is the picture above.

**A large stage is not a skewed stage.** If every task reads 2 GB and takes 90 seconds, the stage is large: the fix is more partitions, more cores or less data. If the quantiles are tight, do not reach for salting. The tell-tale difference is the ratio of max to median. A ratio near 1 to 2 is balance; a ratio of 10 or more with a normal 75th percentile is skew. Between those, look at whether the max is explained by one big input split (an unsplittable gzip file, a huge Parquet row group) instead of a key, which is input skew and a different problem; see [Partitioning, caching and checkpointing](#partition).

**Where skew hides.** Skew appears at the stage after any operator that hashes on a key: the reduce side of a `groupBy`, a sort-merge join, a window with `partitionBy`, `distinct`, `repartition(col)`. A map-only stage (scan, filter, project) cannot be key-skewed, but it can have input skew. Reading the plan tells you which operator owns the slow stage: find the `Exchange hashpartitioning(key, ...)` just before it.

**Speculation does not help.** `spark.speculation` relaunches slow tasks on another executor, which works when one machine is sick. A skewed task is slow because of its data, so the copy reads the same oversized partition and is just as slow, while burning more cluster time.

::: deeper
**Why quantiles are the right tool.** The stage page computes the quantiles from `TaskMetrics` of finished tasks, so they only appear once enough tasks have completed. For a stage that is still running, open the **Tasks** table and sort live: the running straggler shows its shuffle read growing in the "Shuffle Read Size / Records" column. A task that is fetching shuffle blocks shows `Shuffle Read Blocked Time` and `Fetch Wait Time` when the data is on slow disks or the shuffle service is overloaded, which is a different diagnosis from skew.

**Records versus bytes.** The task table shows both size and records. A partition can be skewed in rows but not in bytes (millions of tiny rows) or in bytes but not rows (a few huge array or string values). Skew in bytes causes spill and OOM; skew in records causes long CPU time even with no spill. Fixes are the same, but the symptom column to look at differs.

**OOM as the first symptom.** Sometimes the job does not slow down, it dies: `java.lang.OutOfMemoryError` or `Container killed by YARN for exceeding memory limits` for the one task whose partition does not fit. Raising executor memory makes it survive but pays for every executor to be big. The correct reading is "one partition is huge", not "the executors are too small". See [Memory management](#memory) for what execution memory per task is (roughly the execution pool divided by the number of running tasks), which is why a single fat task fails even when the average one is tiny.

**Skew grows with scale and silently.** A job that ran in ten minutes on last quarter's data and one hour now may simply have one key that crossed a threshold. Keep a per-stage record of max-to-median duration for production jobs; the History Server exposes the same task metrics through its REST API, so a check can alert on a ratio.

> **Interview:** "How would you confirm a slow stage is skewed?" A senior answer: "I open the stage page and read the Summary Metrics. If max task duration and max shuffle read are far above the 75th percentile, it is skew, not size. I sort the task table by shuffle read to find the task, look for spill on it, then find the key by counting rows per key on the join or grouping column. I check for junk keys first because they are the cheapest to fix. I only pick a remedy after that, and I re-read the quantiles after the fix to prove the max came down."
:::

::: check
?? How do you tell a skewed stage from one that is simply large?
In a skewed stage the maximum task duration and shuffle read size are far above the median and 75th percentile while most tasks look normal. In a large stage all tasks are uniformly slow and the fix is more parallelism or less data.

?? Why does a skewed reduce task usually also show spill?
The task must hold its whole partition in execution memory to sort or aggregate it. Execution memory per task is roughly the pool divided by running tasks, so the oversized partition overflows and spills to disk, which makes the straggler even slower.

?? Why does speculative execution not rescue a skewed task?
The speculative copy reads the same oversized partition, so it is equally slow. Speculation helps against slow machines, not against slow data.
:::

::: resources
- Docs: [Stage page metrics](https://spark.apache.org/docs/latest/web-ui.html#stage-detail) · Summary Metrics, task table and event timeline
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · History Server and REST API with per-stage task metrics
- Blog: [Spark Internals stories: The data skew story](https://vinodkc.github.io/sparklearning/partitioning/data_skew_story.html) · Vinod KC, a worked story of finding skew
- Blog: [Spark internals deep dive: skew and AQE](https://datavidhya.com/learn/de-system-design/technology-deep-dives/spark-internals/) · DataVidhya, skew and AQE in the context of Spark internals
- Video: [Handling data skew talks](https://www.youtube.com/results?search_query=handling+data+skew+apache+spark+salting+data+ai+summit) · Data + AI Summit, search results for skew and salting talks
:::

### Finding the hot keys

::: plain
Knowing that one room is a warehouse is not enough; you need to know which room it is. Counting boxes per room tells you. Often the "room" turns out to be the label "unknown" that was stuck on every box nobody could identify.
:::

**The count query.** The UI says which task is slow, but the fix is about the key. Count rows per key on the join or grouping column and look at the top:

```python
(df.groupBy("customer_id").count()
   .orderBy(F.desc("count")).show(3))
# on a test table where 80% of rows carry customer 1:
# |  1|1600000|    <- 80% of 2,000,000 rows
# | 28|   2000|
# | 29|   2000|
```

Read it as a distribution, not a list. Divide the top count by the total (the hot key's share) and by the average rows per key. A key with 0.1% of rows is fine at 200 partitions (an even split would give each partition 0.5%); a key with 5% is not, because one partition then holds 5% of the data plus its fair share. As a rule of thumb, any key whose share is above `1 / numPartitions` is a candidate, and anything above a few times that is certain to dominate.

**Hidden hot keys.** The biggest key is very often not a real entity. Missing values pile up under one value that hashes to one partition:

- `null`: the grouping hashes null to a single partition, and in a join the null rows from the big side all land together even though null never matches.
- `''`, `'unknown'`, `'N/A'`, `'(not set)'`: placeholders written by upstream systems.
- `-1`, `0`, `'0000'`, `'default'`: sentinel ids and default tenants.
- A real but dominant entity: a bot, a test account, a house account that owns every anonymous event.

The right fix depends on what the key is. A junk key has no business in an equi-join: filter it out, or handle it separately. A real dominant key is business data and must be processed with salting or isolation.

**Estimating without a full scan.** On very large tables a full `groupBy` is itself expensive. Sample first: `df.sample(0.01).groupBy("k").count()` finds any key with a share above a few percent reliably. For Delta or Iceberg tables, column statistics sometimes show the most common value cheaply, but they are not a substitute for counting the real join input after filters.

**Skew can be created by the query.** The key distribution that matters is the one **at the shuffle**, after filters and joins above it. A join key looks fine in the source table and becomes skewed after an earlier join multiplies the hot key's rows, because a many-to-many match on the hot key explodes. Always count on the exact input of the slow stage.

> **Pitfall:** Seeing one hot key and salting it before checking whether it is `null`. Null never matches in an inner join, so filtering it out is free, while salting it adds complexity and still processes millions of useless rows.

::: deeper
**Why nulls land together.** Hash partitioning computes `Murmur3Hash(key) pmod N`. All nulls hash to the same value, so all null rows go to one partition, exactly like any other repeated key. For joins, `null = null` is not true under SQL equality, so the rows can be dropped before the shuffle in an inner join, a left semi join, and from the preserved side's matching in outer joins (they must still be kept as unmatched rows, but they need no shuffle partner). Spark does not do this automatically for every case, though the optimizer's `InferFiltersFromConstraints` rule adds `IS NOT NULL` filters for inner-join keys, which is why inner joins on nullable keys are usually already safe while outer joins are not.

**Outer joins and nulls.** For a left outer join with many null keys on the left, filtering them out would drop rows that must appear in the result. The pattern is to split the input in two:

The null rows are joined nowhere: the non-null rows join normally and the null rows get null right-side columns directly, then both parts are combined with `unionByName(..., allowMissingColumns=True)`, which fills any missing column with null. The null rows never enter the shuffle partition of any real key.


**Heavy hitters in streams.** On unbounded data the exact count per key is not feasible. `df.stat.freqItems` (approximate frequent items) on a sample, or `approx_count_distinct` for cardinality estimates, give an idea of the distribution without keeping every key.

> **Interview:** "The null key has 300 million rows in a join. What do you do?" A senior answer: "First ask what the join type is. For an inner join the null rows can never match, so I filter them before the shuffle. For a left outer join I keep them but do not shuffle them: split them off, add null columns for the right side and union. For other junk values like empty string or `-1`, I decide with the data owner whether they are real. I would also push the fix upstream, so the pipeline stops writing placeholders into a join key."
:::

::: check
?? A key's share of rows is 3% and there are 200 shuffle partitions. Is it a problem?
Yes. A fair share per partition is 0.5%, so the partition holding this key has at least 3% of the data, six times its fair share, and it becomes the straggler.

?? Name four kinds of hidden hot keys.
Null, empty string, sentinel numbers such as -1 or 0, and placeholders such as `'unknown'` or a default tenant, plus occasionally a real dominant account such as a bot.

?? Why can a join key look balanced in the source table and still be skewed in the stage?
Earlier filters and joins change the distribution; a many-to-many match on a hot key multiplies its rows, so the key must be counted on the exact input of the slow stage.
:::

::: resources
- Docs: [Stage page metrics](https://spark.apache.org/docs/latest/web-ui.html#stage-detail) · where the straggler task shows up
- Docs: [Optimizing skew join (AQE)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-skew-join) · the official description of skew join handling
- Docs: [Spark SQL null semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · why null never matches in an equi-join
- Blog: [Spark Internals stories: The data skew story](https://vinodkc.github.io/sparklearning/partitioning/data_skew_story.html) · Vinod KC, tracing a hot key to its source
:::

## Fixing skew in joins

Fixes fall in a fixed order of preference, and the order is about cost. Removing the shuffle costs nothing at runtime. Letting AQE split the partition costs a configuration check. Cleaning junk keys costs a filter. Salting and hot-key isolation cost extra code, extra data volume and maintenance, so they come last. The two topics below follow that order for joins: the fixes Spark applies for you, then the rewrites you apply yourself.

### Removing the shuffle and letting AQE split the partition

::: plain
If the warehouse room is the problem, there are two cheap options. If the other side of the deal is a small catalogue, hand every mover a copy and nobody needs to carry boxes between rooms (broadcast). Otherwise ask the foreman to split the warehouse into three rooms' worth of work for three movers, handing each of them a copy of the matching paperwork (AQE skew join).
:::

**Fix 1: broadcast the small side.** A skewed partition exists only because a shuffle sent all rows of a key to one task. A broadcast hash join never shuffles the big side: every task keeps its own input partition and probes an in-memory copy of the small table. The skew disappears because the partitioning of the big side does not depend on the key at all. Use `F.broadcast(small)` or the `BROADCAST` hint when the small side is at most a few hundred MB after filters and projections, remembering that the table is collected on the driver and sent to every executor. The default `spark.sql.autoBroadcastJoinThreshold` is `10MB`, which is conservative; raising it to 100 to 200 MB is a common and safe tuning step on clusters with at least 8 GB of heap per executor. See [Physical join strategies](#joinphys) for the planner side of this decision. In a skewed join, "can I broadcast?" is the first question to answer; it solves the problem completely rather than mitigating it.

**Fix 2: AQE skew join.** When the small side is too big to broadcast, AQE handles the common case on its own. The sequence inside Spark, once the map stage of a sort-merge join has finished:

1. AQE reads the size of every reduce partition of both join sides from the `MapOutputStatistics` of the shuffle.
2. A partition is **skewed** when its size is larger than `spark.sql.adaptive.skewJoin.skewedPartitionFactor` (default `5.0`) times the **median** partition size **and** larger than `spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes` (default `256MB`). Both conditions must hold, so a partition that is 100 times the median but only 40 MB is left alone.
3. A skewed partition is split into several smaller slices by grouping its map-output blocks, with a target slice size of `spark.sql.adaptive.advisoryPartitionSizeInBytes`.
4. The matching partition on the other side is read **once per slice**, so every slice of the hot partition joins against the full matching rows. The union of the slice results is exactly the original join result.
5. Other partitions are coalesced as usual, so the join runs as a mix of normal, coalesced and split tasks.

[[fig:skew_aqe]]

The feature is on by default (`spark.sql.adaptive.skewJoin.enabled=true`) whenever AQE is on. To check it fired, run an action and print the final plan with `explain()`. On Spark 4.3.0 with a table where one key holds 80% of the rows (settings lowered so a small test triggers it) the final plan reads:

```python
spark.conf.set("spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes", "1m")
spark.conf.set("spark.sql.adaptive.advisoryPartitionSizeInBytes", "1m")
j = big.join(dim, "k"); j.collect(); j.explain()
# AdaptiveSparkPlan isFinalPlan=true
#   SortMergeJoin(skew=true) [k#1L], [k#3L], Inner
#     AQEShuffleRead coalesced and skewed
#     AQEShuffleRead coalesced
```

`SortMergeJoin(skew=true)` and `AQEShuffleRead coalesced and skewed` are the confirmation. If skew is real but below the defaults (for example a 120 MB partition against a 15 MB median), lower the factor and the threshold; the cost of splitting too eagerly is more tasks that each re-read the other side.

**When AQE does not help.** The rule has limits that interviewers like to probe:

| Situation | Why AQE cannot split |
|---|---|
| `groupBy`, `distinct`, window functions | All rows of a key must be seen by one task to compute the result; there is no other side to replicate and no correct way to cut the key |
| Full outer join | Both sides need all rows of a key together to emit unmatched rows correctly, so neither side can be sliced |
| The skewed side is the one that must be fully read for the join type | For a left outer join only the left side can be split; for a right outer join only the right side |
| Skew in the map stage (input skew) | AQE reasons from shuffle statistics, so splitting an unsplittable file is out of reach |
| Extra shuffle would be needed | AQE avoids plans that add a shuffle for the split unless `spark.sql.adaptive.forceOptimizeSkewedJoin` (default `false`) is set |
| Structured Streaming queries | AQE does not apply to streaming micro-batches |

> **Pitfall:** Relying on AQE for a hot key whose matching rows on the other side are also huge. Every slice reads the full other-side partition, so a 10 GB matching partition read by 20 slices is 200 GB of reading. Splitting helps when the replicated side is much smaller than the skewed side.

::: deeper
**Where the code lives.** The rule is `OptimizeSkewedJoin` in `org.apache.spark.sql.execution.adaptive`, which works on the final stage inputs of a shuffled join and produces `ShufflePartitionSpec`s: a `PartialReducerPartitionSpec(reducerIndex, startMapIndex, endMapIndex, dataSize)` per slice of the skewed partition, and `CoalescedPartitionSpec` or a plain spec for the rest. A `PartialReducerPartitionSpec` reads only the shuffle blocks from a contiguous range of map outputs, which is why the split follows the map side and cannot divide a single huge map output. On the replicated side the same reducer index is read in full for each slice. The `AQEShuffleRead` node you see in the plan wraps these specs.

**Median, not mean.** The skew test uses the median partition size, so on a stage where most partitions are tiny because of over-partitioning, almost any decent-sized partition counts as skewed. This is why coalescing small partitions runs together with skew handling, and why the advisory size of 64 MB default (`spark.sql.adaptive.advisoryPartitionSizeInBytes` follows `spark.sql.adaptive.shuffle.targetPostShuffleInputSize`) matters for both.

**Slicing and the other side.** Cost of the optimization is read amplification on the other side. In a join of a 100 GB skewed side with a 5 GB other side where the hot key's partition is 50 GB, a 64 MB advisory size creates roughly 800 slices, each re-reading the hot key's matching rows from the other side. That is small if the matching other-side rows are a few MB, and ruinous if they are GBs. When the key is hot on both sides (a many-to-many join), no split is cheap, and the only real fixes are to change the query (aggregate first, join on a finer key) or to accept an expensive join.

**Broadcast side of AQE.** AQE can also turn a sort-merge join into a broadcast hash join at runtime if the actual size of one side after filters is below the broadcast threshold (`spark.sql.adaptive.autoBroadcastJoinThreshold`, which defaults to the value of `spark.sql.autoBroadcastJoinThreshold` when unset). That catches cases where the static estimate was too large. See [Adaptive Query Execution (AQE)](#aqe).

> **Interview:** "Why did AQE not fix my skewed join?" A senior answer: "I check three things in the final plan. Is the join a shuffled join at all, or did it become a broadcast join? Is the partition above both the 5x median factor and the 256 MB threshold? And is the skewed side the one that Spark is allowed to split for this join type? If the job is an aggregation or a window, AQE has no skew handling and I rewrite the query. If skew is real but below the defaults I lower the factor and the byte threshold, and if the other side of the hot key is also large I stop splitting and change the query."
:::

::: check
?? State the two conditions for AQE to treat a partition as skewed and their defaults.
The partition must be larger than `skewedPartitionFactor` (5.0) times the median partition size and larger than `skewedPartitionThresholdInBytes` (256MB).

?? Why is a broadcast join a complete fix for join skew, not just a mitigation?
It does not shuffle the big side, so no partition is built by hashing the key and the hot key stays spread across the big side's input partitions.

?? Give two cases AQE's skew join handling cannot fix.
Skewed `groupBy` or window functions (a key must stay whole), and full outer joins. Also input skew in a map stage and streaming queries.
:::

::: resources
- Docs: [Optimizing skew join (AQE)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-skew-join) · the skewJoin settings and defaults
- Docs: [Join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints-for-sql-queries) · BROADCAST and other hints
- Repo: [OptimizeSkewedJoin.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/adaptive/OptimizeSkewedJoin.scala) · the rule that creates the partial reducer specs
- Docs: [Spark internals deep dive: skew and AQE](https://datavidhya.com/learn/de-system-design/technology-deep-dives/spark-internals/) · DataVidhya, AQE and skew in context
- Book: [Mastering Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · Jacek Laskowski, how AQE rules and stages fit together
:::

### Salting, hot-key isolation and key redesign

::: plain
When neither a catalogue nor the foreman helps, you cut the warehouse's boxes into stickered batches yourself. Each box in the hot room gets a random sticker from 0 to 15, and the paperwork is copied 16 times, one set per sticker, so that each mover with sticker n gets only the n-th batch and the n-th paperwork set. The work is shared; the price is the copies of the paperwork.
:::

**Salting a join.** Add a random integer, the salt, in the range 0 to N-1 to the rows of the skewed side. Replicate each row of the other side N times, once for each salt value. Join on (key, salt) instead of key. Rows of the hot key are now spread over N hash values, so up to N tasks share its work, while every skewed row still finds its partner because the partner exists under every salt value. The diagram below shows the shape.

[[fig:salting]]

Salting everything is wasteful, because the other side grows N times. The refined version salts only the **hot keys**, so only a handful of rows get replicated and all other keys join under salt 0 exactly as before:

```python
N, hot = 16, ["C123"]
is_hot = F.col("customer_id").isin(hot)
big = events.withColumn("salt", F.when(is_hot, (F.rand() * N).cast("int")).otherwise(F.lit(0)))
small = (customers.filter(is_hot).withColumn("salt", F.explode(F.sequence(F.lit(0), F.lit(N - 1))))
         .unionByName(customers.filter(~is_hot).withColumn("salt", F.lit(0))))
joined = big.join(small, ["customer_id", "salt"]).drop("salt")
```

The hot customer's rows are now split over up to 16 hash partitions instead of one, and the result has the same rows as the plain join. Choosing N is a trade-off: N should be at least the hot key's size divided by the target partition size (a 10 GB hot key and a 128 MB target needs N of about 80), but the cost to the other side is the hot rows times N. If the other-side hot rows are few, large N is nearly free.

**Why `rand()` is safe for the big side.** The random salt is assigned once per row when the plan runs. If a task is retried, `rand()` with the default seed is re-evaluated, but because the salted side only needs rows to land somewhere in 0 to N-1, any assignment is correct, as the other side holds all N copies. Result correctness does not depend on the salt, only balance does. For deterministic reruns or exactly reproducible partitioning, derive the salt from another column, for example `pmod(hash(order_id), N)`.

**Isolating hot keys.** A more surgical approach with the same idea: split the big side into the hot keys and the rest. Join the rest normally. Join the hot keys with a broadcast join against the matching rows of the other side (usually few) or with a custom algorithm. Union the two results. No salt column, no N-fold replication, and the hot part uses a join that never shuffles. The costs are that the hot key list must be known (computed from the count query or a stats table), the plan reads the big input twice unless it is cached or the two filters are pushed to the scan, and the code has two branches to keep in sync. It is the best fix when there are a handful of stable hot keys, and salting is better when the list is long or changes daily.

**Cleaning junk keys.** The cheapest "fix" for a hot key that is junk is to remove it from the join. For an inner join filter `isNotNull` before the join (the optimizer's constraint inference often already adds it), and for outer joins split the null rows off and union them back as described above. Exclude `''` and `-1` the same way if the data owner confirms they are placeholders.

**Redesigning the key.** Sometimes the join key is the wrong grain. Joining on `country` when 70% of rows are one country skews by design; adding a second column (`country, user_bucket`) or joining on the surrogate id instead spreads the data. A composite key works if the other side carries all of its parts, and it costs nothing at runtime, so ask whether the business question really needs the coarse key before reaching for salt. Pre-aggregating the big side before the join (when only aggregates are needed) also shrinks the hot key to a single row per group.

| Fix | Cost | Best when |
|---|---|---|
| Broadcast | Driver and executor memory for the small side | Other side below a few hundred MB |
| AQE skew join | Re-reading the other side per slice | Joins with moderate skew and a smaller other side |
| Filter or split null keys | One extra filter, union for outer joins | The hot key is junk |
| Hot-key isolation | Two plan branches, a hot-key list | A few stable hot keys |
| Salting | Other side replicated N times (hot rows only if refined), extra column | Many or changing hot keys, both sides large |
| Better key or pre-aggregation | A change in the query's meaning or grain | The key is coarser than it needs to be |

> **Tip:** Write the hot key list as a small DataFrame computed from the count query and broadcast it in a left-anti or semi join, rather than hard-coding values. The job then adapts when a new hot key appears, and the isolation branch costs one broadcast.

::: deeper
**Skew on both sides.** Salting spreads the hot key's rows from the big side but still replicates the hot key's matching rows N times. If both sides are hot on the same key (a many-to-many on one key), the output itself is the product, and no salting avoids producing it. The pragmatic response is to ask whether the output is needed: aggregate one side first, use a semi join if only existence matters, or filter the key out and treat it with a separate query.

**Salting with a two-dimensional split.** For a hot key hot on both sides, a standard technique is to split both sides: salt the left rows into N buckets and the right rows into M buckets and join each (left bucket, right bucket) pair, which divides the work N times M ways with each row replicated at most M or N times. It is a last resort because the logic is intricate and the replication cost is multiplied.

**Salt granularity with partitions.** Salt values only help if (key, salt) hashes to different partitions. With `spark.sql.shuffle.partitions=200` and N=8, the hot key spreads over at most 8 partitions, and with a bad collision two salts may share a partition. Using N larger than the number of free cores buys nothing. Always verify in the stage page that max versus median improved after the change; if it did not, the salt is not reaching the shuffle (a common mistake is salting after the shuffle-producing operator).

**Skew hints in other engines.** Some commercial runtimes provide a skew hint (`SKEWED JOIN` or similar) that does the isolation automatically. Open-source Spark has no `skew` join hint among the documented join hints, so the isolation and salting patterns stay manual. Check `SHOW FUNCTIONS` or the join hint list in the docs before relying on a hint name from another vendor.

> **Interview:** "Walk me through salting." A senior answer: "A key with 40% of the rows lands in one partition. I add a salt column to the big side, a random int from 0 to N-1 for the hot keys and 0 for the rest. On the small side I explode the hot keys N times, one row per salt, and leave the others with salt 0. I join on key and salt, which spreads the hot key over N tasks, and I drop the salt after. The cost is N copies of the hot rows on the small side and a more complex plan, so I salt only the hot keys, pick N from the hot key size divided by the target partition size, and I use it only after broadcast, AQE and junk-key cleanup have been ruled out. I check the stage quantiles afterwards."
:::

::: check
?? Why does salting still produce correct join results when each big-side row gets a random salt?
The other side holds a copy of every hot row for every salt value 0 to N-1, so whichever salt a big row received, its match exists under the same (key, salt).

?? Why salt only the hot keys on a large join?
Replicating the whole other side N times multiplies its volume and shuffle. Replicating only hot rows keeps the cost small, while all other keys join under salt 0 unchanged.

?? When is isolating hot keys better than salting?
When there are only a few stable hot keys: they can be joined with a broadcast join and the rest with a normal join, with no salt column and no replication.
:::

::: resources
- Docs: [Optimizing skew join (AQE)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-skew-join) · try this before manual salting
- Blog: [Spark Internals stories: The data skew story](https://vinodkc.github.io/sparklearning/partitioning/data_skew_story.html) · Vinod KC, salting from a real case
- Video: [Handling data skew talks](https://www.youtube.com/results?search_query=handling+data+skew+apache+spark+salting+data+ai+summit) · Data + AI Summit, talks on salting and isolation
- Docs: [Pyspark `broadcast`](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.functions.broadcast.html) · the broadcast function
- Book: [Mastering Spark SQL: Join strategies](https://books.japila.pl/spark-sql-internals/joins/) · Jacek Laskowski, planner side
:::

## Skew beyond joins

AQE's skew handling is a join feature, so the other places a key can concentrate data need their own answers: aggregations, window functions and the write path.

### Skew in aggregations, windows and writes

::: plain
Counting votes by candidate is easy to share out unless one candidate gets 90% of the ballots. The fix is not to give one clerk the whole pile: let every clerk count the ballots of that candidate in their own bag, write down a subtotal, and then add up a short list of subtotals. For a job that needs all ballots in order, such as handing out running numbers, the pile cannot be split that way and you must change what is asked.
:::

**Two-phase aggregation.** A `groupBy` already does partial aggregation on the map side (the `HashAggregate(partial)` before the exchange), so each map task sends at most one row per key, and a hot key's data volume at the shuffle is small: rows per key times the number of map tasks. That is why many skewed aggregations are not a problem at all. Skew bites when the key has many distinct values inside the partial aggregation buffers (so map-side combine does not shrink it), when the aggregate cannot be partial (`collect_list`, exact `percentile`), or when there are very many map tasks. In those cases, salt both phases explicitly:

```python
N = 32
partial = (events.withColumn("salt", (F.rand() * N).cast("int"))
           .groupBy("page", "salt").agg(F.count("*").alias("c"), F.sum("ms").alias("ms")))
final = partial.groupBy("page").agg(F.sum("c").alias("views"), F.sum("ms").alias("total_ms"))
```

[[fig:skew_twophase]]

Phase one groups on (page, salt), so the hot page is spread over up to N tasks, and each emits one small row. Phase two groups on `page` alone and combines at most N rows per page. The totals match the unsalted `groupBy` exactly. This works for any aggregate that can be recombined: sum, count, min, max, and averages as sum and count divided at the end. It does not work directly for a median or an exact distinct count. For an exact `countDistinct`, salt by a hash of the distinct column instead of `rand()` (`pmod(hash(user_id), N)`), so the same value always goes to the same sub-group and cannot be counted twice; or use `approx_count_distinct`, which is already a mergeable sketch.

**Windows.** A window with `partitionBy(key)` must put every row of a key in one task, because the frame can reach any row in the partition. AQE cannot split it and salting does not preserve the semantics, since a running total or `row_number` needs the whole partition ordered. Options, from best to worst:

1. **Reduce the data first.** Filter junk keys, or aggregate to one row per (key, period) before the window, so the hot key's partition is small.
2. **Change the partitioning grain.** Partition by (key, day) or (key, month) if the business logic resets or can be stitched at that boundary, and fix up the first row of each period with a lag-carry or a small second pass.
3. **Replace the window with a join or an aggregation.** Ranking the top N per key can use a two-level approach: top N inside each (key, salt), then top N of those.
4. **Isolate the hot keys** and handle them with a dedicated plan, such as sorting the hot key's rows in a single dedicated stage with more memory.

**Skew in writes.** A write is skewed when one output partition value receives far more data than the others. `partitionBy("day")` with one huge day makes the task for that day write a giant file while others finish early, and `repartition("day")` before the write hashes the whole day to one task. Remedies:

```python
(df.hint("rebalance", "day")                       # AQE splits oversized partitions
   .write.option("maxRecordsPerFile", 1_000_000)   # cap rows per file
   .partitionBy("day").parquet(out))
```

- **`REBALANCE` hint** (`df.hint("rebalance", "day")` or `/*+ REBALANCE(day) */` in SQL) adds a `RebalancePartitions` node that hash-distributes by the columns and, with AQE, splits skewed output partitions and coalesces tiny ones (`spark.sql.adaptive.optimizeSkewsInRebalancePartitions.enabled` defaults to `true`).
- **Add a random part to the repartition**: `repartition(n, F.col("day"), (F.rand() * 8).cast("int"))` spreads a big day over 8 tasks, at the price of up to 8 files for every day, including tiny ones, so use it with the hot-key knowledge only.
- **`maxRecordsPerFile`** caps rows per file inside a task, so a task that holds a huge partition rolls to new files instead of one giant one; it keeps files in size but does not speed the single slow task up. On Spark 4.3.0, 100,000 rows written with `maxRecordsPerFile=30000` produced 4 files.

The trade-offs, file counts and target sizes are covered in [Small files and output layout](#smallfiles).

::: deeper
**Why map-side combine hides a lot of skew.** `HashAggregateExec` in partial mode keeps a hash map per task. For `count` and `sum` the hot key occupies one entry in each map task, so the shuffle for that key moves at most `numMapTasks` rows, not millions. Skew becomes real when the hash map has too many distinct keys to stay in memory or when the function is a collection aggregate. Always read the plan: `HashAggregate(keys=[page], functions=[partial_count(1)])` below an Exchange means the combine is already in place and manual salting buys little.

**Why a random salt on `groupBy` is not free.** The second phase shuffles the partial rows again. If the hot key had 1 billion rows and N=32, the second shuffle moves 32 rows for that key, which is nothing, but for N=10,000 over a million keys it moves 10 billion rows, which is worse than the skew. Keep N proportional to the actual imbalance, usually 8 to 64.

**Rebalance versus repartition.** `repartition(col)` is a hash exchange with the user-requested distribution: the plan must keep it. `REBALANCE` is a hint the optimizer is free to coalesce and split under AQE, which is why it is the recommended way to even out output before a write, and why `df.repartition(...)` after the hint's partitioning would defeat it.

**Skewed writes in table formats.** For Iceberg and Delta, the write distribution mode (hash, range or none) decides how tasks are assigned to partitions and files; a hot partition value without salting or `REBALANCE` creates the same slow task. Table properties and compaction jobs complement this and are covered in the Data Engineering course's [lakehouse topic](index.html#lakehouse).

> **Interview:** "AQE handles skewed joins; what about a skewed window function?" A senior answer: "AQE cannot split a window because every row of the key must be ordered together, so I shrink the problem instead. I filter out junk keys, pre-aggregate before the window where the logic allows, and partition by key plus a time bucket if the window can be stitched across the boundary. If it is a top-N or running-total problem I look for a two-level formulation. For the few real hot keys I isolate them and run them separately with more memory per task. I confirm with the stage quantiles that the max task came down."
:::

::: check
?? Why does a normal `groupBy(...).count()` often not suffer much from a hot key?
Map-side partial aggregation reduces each map task's rows for the hot key to one, so the shuffle for that key moves roughly one row per map task.

?? How do you make a salted two-phase aggregation correct?
Phase one groups by key and salt and computes recombinable partials (sum, count, min, max); phase two groups by key and merges them. Averages are sum and count divided at the end, and exact distinct counts need a salt derived from the distinct value's hash.

?? How do you avoid one giant output file for a hot partition value?
Use a `REBALANCE` hint or add a random component to the repartition so several tasks write that partition, and set `maxRecordsPerFile` to cap file size.
:::

::: resources
- Docs: [Optimizing skew join (AQE)](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-skew-join) · confirms what AQE covers and what it does not
- Docs: [Rebalancing partitions in AQE](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-skewed-partitions-in-rebalancepartitions) · REBALANCE and optimizeSkewsInRebalancePartitions
- Docs: [Partitioning hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · REPARTITION, COALESCE and REBALANCE hints
- Repo: [HashAggregateExec.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/aggregate/HashAggregateExec.scala) · the partial and final aggregate operators
- Blog: [Spark Internals stories: The data skew story](https://vinodkc.github.io/sparklearning/partitioning/data_skew_story.html) · Vinod KC
:::

## Skew in streaming

A streaming query has the same arithmetic as a batch job, with two differences: it runs forever, so a small imbalance becomes permanent lag, and AQE is not available to fix it. The fixes move upstream, to the Kafka producer, and to the state design.

### Uneven Kafka partitions, hot state and micro-batch tasks

::: plain
A conveyor belt with ten lanes and a sorter at the end of each lane works only if parcels are spread across the lanes. If the sender puts every parcel for one big shop in lane three, lane three's sorter falls behind while the others wait, and the backlog never clears. Keeping the lanes even is the sender's job; the sorters can only help by splitting a long lane between more workers.
:::

**Kafka partitions skew.** The default producer partitioner hashes the record key with murmur2 and takes the result modulo the partition count, so a hot key always lands in the same partition. A producer sending `null` keys spreads records over partitions, but keyed streams inherit the key distribution. Skew shows as one partition with a large and growing consumer lag, or a partition whose log is much larger on the brokers. The Spark Kafka source maps one Kafka topic partition's offset range to one Spark task by default, so the task for the hot partition reads far more per micro-batch and sets the batch duration. Fixes, in order: change the producer key to a finer one (for example `customer_id + ":" + (order_id % 8)`) when per-key ordering is not required across that grain, increase partitions only if the key hash will actually spread (more partitions does not help a single hot key), or split the work on the Spark side.

**`minPartitions` and rate limits.** The Kafka source option `minPartitions` tells Spark to split Kafka offset ranges into at least that many Spark partitions, so one big topic partition is read by several tasks in parallel. `maxOffsetsPerTrigger` caps the records per micro-batch across partitions so the hot one cannot make a batch unbounded.

```python
raw = (spark.readStream.format("kafka")
       .option("kafka.bootstrap.servers", "broker:9092").option("subscribe", "clicks")
       .option("minPartitions", 48).option("maxOffsetsPerTrigger", 5_000_000).load())
```

This snippet needs the `spark-sql-kafka-0-10` package on the classpath; it compiles as Python but was not run against a broker. The trade-off of `minPartitions` is that splitting a range breaks the one-consumer-per-partition reuse of Kafka consumers inside executors, so enable it only when skew is measured. Splitting by offset also means a task no longer sees all records of a Kafka partition in order, which matters only if the downstream logic relies on within-partition order without a key-based shuffle.

**Skewed state.** In a stateful operator (`groupBy` with a streaming aggregation, `dropDuplicates`, stream-stream joins, `flatMapGroupsWithState`) the state is partitioned by the grouping key with `spark.sql.shuffle.partitions` partitions, and each partition has its own state store instance in one task. A hot key makes one state store partition big: more memory, a bigger RocksDB instance, bigger checkpoint deltas and a slower commit. The signals are a micro-batch duration dominated by one task, uneven `numRowsTotal` and memory per state partition in `StreamingQueryProgress` (`stateOperators`), and long state commit times. The number of state partitions is fixed in the checkpoint for the life of the query, so changing `spark.sql.shuffle.partitions` needs a new checkpoint. Mitigate by reducing what a key holds: aggregate with bounded state, add a watermark and time bucket to the key so old state is cleared, pre-aggregate upstream, or split a hot key with a salt and merge periodically downstream. State internals are in [State store internals](#statestore) and the operators in [Stateful processing](#stateful).

> **Pitfall:** Trying to fix a lagging hot Kafka partition by adding executors. Only one task reads that partition, so extra cores sit idle. Check per-partition lag before scaling.

::: deeper
**No AQE in streaming.** Each micro-batch is planned once from static estimates, with no shuffle statistics feedback, so skew join splitting and coalescing never run. The knobs that remain are `minPartitions`, `maxOffsetsPerTrigger`, a lower per-key state, salting in the query and the producer's key design.

**Reading the signals.** Per micro-batch, `StreamingQueryProgress` gives `inputRowsPerSecond`, `processedRowsPerSecond`, `durationMs` and per-source `startOffset`/`endOffset`, from which per-partition offset deltas show which topic partition dominates a batch. In the stage page of a micro-batch the same quantile reading applies as in batch.

> **Interview:** "A streaming job's lag keeps growing though CPU is low. What do you check?" A senior answer: "Low average CPU with growing lag suggests one hot task. I compare per-partition lag in Kafka, look at the batch's stage quantiles, and read `stateOperators` progress for uneven state. If one Kafka partition is hot I fix the producer key, and use `minPartitions` to split ranges as a stopgap. If state is hot I bound it with a watermark or salt the key and merge downstream. Adding executors would not help because one task owns the hot partition."
:::

::: check
?? Why does adding executors not help a Spark streaming job reading one hot Kafka partition?
By default one Kafka partition's offset range is one Spark task, so extra cores sit idle; the partition must be split with `minPartitions` or the producer key must change.

?? What does `minPartitions` do on the Kafka source?
It makes Spark split Kafka offset ranges into at least that many Spark partitions so large partitions are read by several tasks.

?? How does skew show up in a stateful streaming query?
As one slow task in each micro-batch with a much larger state store partition, visible in the stage task table and in `stateOperators` metrics.
:::

::: resources
- Docs: [Kafka integration: minPartitions](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · minPartitions and maxOffsetsPerTrigger
- Docs: [Monitoring streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · StreamingQueryProgress
- Docs: [Kafka documentation: producer partitioning](https://kafka.apache.org/documentation/#producerconfigs_partitioner.class) · partitioner behaviour for keyed records
- Docs: [Handling data skew talks](https://www.youtube.com/results?search_query=handling+data+skew+apache+spark+salting+data+ai+summit) · Data + AI Summit, includes streaming skew talks
:::

## Wrap-up

### Cheat sheet

| Situation | Move |
|---|---|
| Max task far above median and p75 | Skew; find the key before choosing a fix |
| Max task uniformly near median | Large stage, not skew: more partitions or less data |
| Hot key in a join | Broadcast, then AQE skew join, then salting or isolation |
| Null, `''`, `-1`, `'unknown'` keys | Filter for inner joins; split and union for outer joins |
| AQE skew thresholds | Factor 5.0 times median and 256 MB; lower both for moderate skew |
| Final plan check | `SortMergeJoin(skew=true)` and `AQEShuffleRead coalesced and skewed` |
| Full outer join, `groupBy`, window | AQE does not split these |
| Skewed `groupBy` | Salt in phase one, regroup in phase two |
| Salting a join | Salt big side, explode other side N times, join on key and salt |
| Cost of salting | Other side replicated N times; salt hot keys only |
| Few stable hot keys | Isolate: broadcast the hot part, join the rest normally, union |
| Skewed window | Shrink data, change grain, or isolate hot keys |
| Giant output file for one partition value | `REBALANCE` hint, random part in repartition, `maxRecordsPerFile` |
| Hot Kafka partition | Fix the producer key; `minPartitions` to split ranges |
| Hot state in streaming | Bound state with a watermark, salt the key, or pre-aggregate |
| Speculative execution | Does not help; the copy reads the same big partition |

### Practice

::: try
**1.** A stage has 200 tasks. Median duration is 6 s and the 75th percentile is 8 s; the maximum is 31 min with 24 GB of shuffle read and 14 GB of disk spill. List the steps you take before changing any code.
:::

?? Answer to 1
Confirm skew from the ratio of max to median and the shuffle read, find the task and its host, and read the plan to learn which operator hashes the key. Count rows per key on the exact input of that stage, check for null and placeholder keys, and note the hot key's share. Only then choose a fix, starting with broadcast, AQE settings and junk-key filtering.

::: try
**2.** `orders` (2 TB) joins `customers` (400 MB, filtered to 60 MB) on `customer_id`. Customer `-1` holds 30% of orders. What is your plan?
:::

?? Answer to 2
`-1` is a placeholder, so first ask the owner and filter or split it: if the join is inner, filter it out; if left outer, join the rest and union the `-1` rows with null customer columns. The filtered `customers` side of 60 MB is broadcast-sized, so `F.broadcast(customers)` removes the shuffle entirely. AQE and salting are not needed.

::: try
**3.** Write a two-phase aggregation that computes `sum(amount)` and `count(*)` per `merchant` on a DataFrame `tx` where a few merchants are huge, and explain why it equals the plain `groupBy`.
:::

?? A solution to 3

```python
N = 32
partial = (tx.withColumn("salt", (F.rand() * N).cast("int"))
             .groupBy("merchant", "salt")
             .agg(F.sum("amount").alias("s"), F.count("*").alias("c")))
final = partial.groupBy("merchant").agg(F.sum("s").alias("amount"), F.sum("c").alias("n"))
```

Sum and count are associative, so summing the per-salt partials gives the same totals as one pass. The hot merchant is spread over up to 32 tasks in phase one.

::: try
**4.** A Structured Streaming job reading a 12-partition Kafka topic shows batch duration growing while average executor CPU stays under 20%. Diagnose and propose fixes.
:::

?? Answer to 4
Low CPU with long batches points to one slow task. Check per-partition lag and the stage task table: if one Kafka partition holds most of the records, the producer's key is skewed. Fix the key, or set `minPartitions` above 12 to split that offset range across tasks, and cap batches with `maxOffsetsPerTrigger`. If a stateful operator is involved, check state rows per partition and bound the hot key's state with a watermark or salt.

### What comes next

The next section is [Small files and output layout](#smallfiles). Skew in a write is one cause of a few giant files, and the opposite failure, millions of tiny files from too many partitions, has its own diagnosis and fixes, covered there together with target file sizes and compaction.
