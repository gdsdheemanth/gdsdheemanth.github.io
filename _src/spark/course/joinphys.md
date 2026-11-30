This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Five algorithms

::: plain
Spark has five physical ways to execute a join. Which one runs decides whether a join takes seconds or hours.
:::

[[fig:joins]]

#### Broadcast hash join (BHJ)

The driver collects the small side, builds a hash table from it, and broadcasts it to every executor. Each task of the large side then probes the local hash table for every row. **No shuffle of the large side**, which is why it is the fastest join.

- Chosen automatically when a side's estimated size is under `spark.sql.autoBroadcastJoinThreshold` (10 MB), or when hinted.
- Limits: the broadcast table must fit in driver memory (it is built there) and in each executor's memory, must be under the hard 8 GB limit, and must be built within `spark.sql.broadcastTimeout` (300 s).
- Only the non-preserved side can be broadcast: for a left outer join only the right side; for a right outer join only the left; a full outer join cannot use BHJ.

#### Shuffle hash join (SHJ)

Both sides are shuffled by the join key. Each task builds a hash table from its partition of the smaller side and probes it with the other side. There is no sort, so it is cheaper than sort-merge when the build side's partitions fit in memory. Spark prefers sort-merge by default (`spark.sql.join.preferSortMergeJoin=true`) because SHJ can run out of memory, but AQE can convert to SHJ when partitions are known to be small, and you can request it with the `SHUFFLE_HASH` hint.

#### Sort-merge join (SMJ)

Both sides are shuffled by key and sorted within each partition, then each task walks the two sorted streams together like merging two sorted lists. Sorting can spill to disk, so SMJ handles very large inputs without running out of memory. It is the default for joining two large tables.

#### Broadcast nested loop join (BNLJ) and Cartesian product

Without an equality condition (for example `a.ts BETWEEN b.start AND b.end`), there is nothing to hash or sort on. Spark compares every pair of rows: broadcasting one side if it is small (BNLJ) or computing a full Cartesian product. These are quadratic and the usual cause of joins that never finish.

#### Storage-partitioned join (SPJ)

If both tables are DataSource V2 tables (such as Iceberg) partitioned compatibly on the join key, Spark can join matching partitions directly **without shuffling either side**. This is the modern, more robust form of bucketed joins.

### How Spark chooses

In order:

1. A valid **hint** wins (`BROADCAST`, `MERGE`, `SHUFFLE_HASH`, `SHUFFLE_REPLICATE_NL`).
2. For an equi-join, if one side can be broadcast for this join type and is estimated under the threshold: **BHJ**.
3. Otherwise, if sort-merge is not preferred and a side is small enough to hash per partition: **SHJ**.
4. Otherwise, if the keys are sortable: **SMJ**.
5. Without an equality key: **BNLJ** if a side can be broadcast, else **Cartesian product**.

At runtime **AQE** can still change the decision: SMJ to BHJ when one side turns out small, SMJ to SHJ when partitions are small, and splitting skewed partitions.

### Practical tuning

**Raise the broadcast threshold carefully.** Many production jobs join a large fact table to dimensions of 50-500 MB. Raising `autoBroadcastJoinThreshold` to a few hundred MB removes those shuffles, but every executor must hold the table (in deserialized, hashed form, which is several times larger than the Parquet size) and so must the driver.

```python
spark.conf.set("spark.sql.autoBroadcastJoinThreshold", str(200 * 1024 * 1024))
facts.join(F.broadcast(dim_store), "store_id")   # or force it explicitly
```

**Make the small side small.** Filter and project a dimension before joining; often that alone makes it broadcastable.

**Pre-aggregate.** If you only need totals per customer, aggregate the 2-billion-row fact table to 20 million rows *before* joining customer attributes.

**Check for skew.** In an SMJ, a hot key makes one task process most of the data. AQE skew handling, salting or isolating hot keys (see the skew lesson) fix it.

**Use runtime filtering.** Dynamic partition pruning and runtime bloom filters (both on by default) reduce what the large side reads and shuffles when the other side is filtered.

**Turn range joins into equi-joins.** Add a coarse bucket key so each row only meets candidates in the same bucket:

```python
# events(ts) joined to sessions(start, end) where start <= ts < end, sessions shorter than 1 hour
ev = events.withColumn("hr", F.date_trunc("hour", "ts"))
se = (sessions
      .withColumn("hr", F.explode(F.sequence(F.date_trunc("hour", "start"),
                                             F.date_trunc("hour", "end"), F.expr("INTERVAL 1 HOUR")))))
joined = ev.join(se, (ev.hr == se.hr) & (ev.ts >= se.start) & (ev.ts < se.end))
```

### Check yourself

::: check
?? Why is a broadcast hash join faster than a sort-merge join?
The large side is not shuffled or sorted; each task joins its local data against an in-memory hash table of the small side.

?? You hinted BROADCAST on the left side of a left outer join and Spark ignored it. Why?
In a left outer join every left row must be preserved, so only the right side can be broadcast.

?? When is shuffle hash join better than sort-merge join, and why isn't it the default?
When one side's partitions fit comfortably in memory, it avoids sorting; it is not the default because building hash tables can run out of memory, whereas sort-merge can spill.

?? Your join uses BroadcastNestedLoopJoin and never finishes. What is going on and how do you fix it?
The join has no equality condition, so every pair is compared. Add an equality key (for example a time bucket) so it can use hash or sort-merge, or use ASOF JOIN for point-in-time matches.

?? What are the risks of raising the broadcast threshold to 1 GB?
The table is collected and hashed on the driver and held in every executor, often several times its file size, risking driver and executor OOM and broadcast timeouts.

?? What is a storage-partitioned join?
A join between DSv2 tables partitioned compatibly on the join key, executed partition by partition with no shuffle.
:::

## Strategies

The essentials of this area, one topic at a time.

### Broadcast hash join: build side broadcast, no shuffle; `autoBroadcastJoinThreshold` (10 MB)

The small side is collected, built into a hash table and sent to every executor; the big side is joined in place without shuffling. The fastest join when one side is small.

### Shuffle hash join: both sides shuffled, hash table per partition

Both sides are shuffled by key; each task builds a hash table from its partition of the smaller side and probes it with the other side. No sort, but the build side must fit in memory per partition.

### Sort-merge join: both sides shuffled and sorted, merge; default for large equi-joins

Both sides are shuffled and sorted by key, then merged. It spills rather than fails, which makes it the safe default for two large tables.

### Broadcast nested loop join and Cartesian product for non-equi joins

Without an equality condition, Spark compares every pair of rows, broadcasting one side if it is small. Very expensive at scale.

### Storage-partitioned join for DSv2 tables (Iceberg) to avoid shuffles

If both tables are already partitioned compatibly on the join key, Spark can join partition to partition without shuffling.

### How the planner chooses: hints, then size estimates, then join type constraints

Hints win if valid. Otherwise Spark broadcasts if a side is under the threshold, prefers sort-merge for large equi-joins, and falls back to nested loops for non-equi joins.

## Optimizations

The essentials of this area, one topic at a time.

### Broadcast limits: 8 GB hard cap, driver memory, `spark.sql.broadcastTimeout`

A broadcast table cannot exceed 8 GB, must fit in driver and executor memory, and must be built within 300 s by default.

### Which side can be broadcast for each join type (e.g. not the left side of a left outer join)

For a left outer join only the right side can be broadcast; for a full outer join neither can, so a broadcast hint is ignored there.

### Dynamic partition pruning on star schemas

Filtering a small dimension prunes partitions of the large fact table at runtime.

### Runtime bloom filters to prune the probe side

A bloom filter of join keys from the filtered side removes non-matching rows from the other side before its shuffle.

### Bucketed joins without shuffle

Tables bucketed identically on the join key can be joined bucket to bucket.

### Pre-aggregating before joining

Aggregate the large side to the join grain first so the join processes far fewer rows.

### Range join optimization techniques for interval overlaps

Add a coarse bucket key (for example the hour) to both sides, explode ranges across buckets, and join on bucket plus range condition.

### Join settings interviewers probe

`spark.sql.adaptive.autoBroadcastJoinThreshold` (AQE's runtime broadcast threshold, defaulting to the static one); `spark.sql.join.preferSortMergeJoin` (true; false lets the planner choose a shuffled hash join when one side is much smaller); `spark.sql.bucketing.coalesceBucketsInJoin.enabled` (false; joins tables whose bucket counts differ by a whole factor without a shuffle); `spark.sql.optimizer.dynamicPartitionPruning.enabled` (true). Dynamic partition pruning is an optimizer rule and works with or without AQE.
