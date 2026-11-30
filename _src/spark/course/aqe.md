This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Planning with bad information

::: plain
Before a query runs, Spark must guess how big each intermediate result will be: after this filter, after that join. Guesses come from file sizes and rough selectivity rules, and they are often wrong by orders of magnitude. Wrong guesses cause the classic problems: 200 shuffle partitions for 2 TB (huge, spilling tasks), 200 partitions for 20 MB (overhead), sort-merge joins where a broadcast would do, and skewed partitions nobody planned for.
:::

**Adaptive Query Execution** (Spark 3.0, on by default since 3.2) fixes this by re-planning *during* execution, at the points where exact information becomes available.

### How it works

[[fig:aqe]]

AQE splits the physical plan into **query stages** at shuffle and broadcast exchanges. It runs the stages whose inputs are ready. When a shuffle map stage finishes, Spark knows the exact size of every shuffle partition it wrote. AQE then re-optimizes the remaining plan with those numbers, and repeats until the query is done.

You can see it in the plan: the root is `AdaptiveSparkPlan`. Before execution `isFinalPlan=false`; in the SQL tab after execution you see the final plan with `AQEShuffleRead` nodes (coalesced or skew-split partitions) and any strategy changes.

### Feature 1: coalescing shuffle partitions

After a shuffle, AQE merges adjacent small partitions until each is close to `spark.sql.adaptive.advisoryPartitionSizeInBytes` (64 MB by default). So a query that shuffles 3 GB with `spark.sql.shuffle.partitions=1000` runs about 48 reduce tasks instead of 1,000 tiny ones.

AQE can only **merge** partitions, never split them beyond the original count (except for skew). So the practical recipe is: set the initial number high (or set `spark.sql.adaptive.coalescePartitions.initialPartitionNum`), and let AQE shrink it.

### Feature 2: switching join strategies at runtime

If one side of a planned sort-merge join turns out, after its shuffle stage, to be smaller than `spark.sql.adaptive.autoBroadcastJoinThreshold` (which defaults to the normal broadcast threshold, 10 MB), AQE switches to a **broadcast hash join**. The other side's shuffle has already been written, so AQE reads it **locally** (each task reads the shuffle blocks on its own executor) instead of fetching over the network.

AQE can also convert a sort-merge join to a **shuffled hash join** when every partition of one side is smaller than `spark.sql.adaptive.maxShuffledHashJoinLocalMapThreshold` (0, meaning disabled, by default), saving the sort.

### Feature 3: handling skewed joins

A shuffle partition is treated as skewed if it is **larger than 5 × the median** partition size (`skewJoin.skewedPartitionFactor`) **and larger than 256 MB** (`skewJoin.skewedPartitionThresholdInBytes`). AQE splits it into several smaller tasks, each reading a slice of the skewed partition's map outputs, and **replicates** the matching partition from the other side to each of those tasks. The join result is unchanged, but the work for the hot key is spread out.

```python
spark.conf.set("spark.sql.adaptive.skewJoin.skewedPartitionFactor", "3")
spark.conf.set("spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes", "128m")
```

Lower these when skew is moderate but still painful. In the final plan the join shows `isSkewJoin=true` and an AQEShuffleRead node reports the skewed partitions it split.

### Feature 4: other runtime clean-ups

- **Empty relation propagation**: if a stage turns out to produce no rows, AQE removes the parts of the plan that depend on it (for example an inner join with an empty side).
- **Rebalancing writes**: the `REBALANCE` hint asks AQE to make output partitions roughly equal in size, splitting skewed ones, which gives evenly sized files.

### Limits you should state in an interview

- **Skew handling applies to joins (and rebalance) only.** A hot key in `groupBy` or a window still lands in one task. Fix it with two-phase aggregation or salting.
- **The first stage is not adaptive.** File scan partitioning comes from file sizes and `maxPartitionBytes` before any statistics exist.
- **It needs a shuffle or broadcast boundary** to learn anything. A narrow-only query has nothing to re-plan.
- **Stateful streaming** cannot use AQE, because state is partitioned by the fixed shuffle partition count. Spark 4.1 allows AQE for stateless streaming queries.

> **Interview:** "We had 200 shuffle partitions and AQE, but the stage was still slow with a few huge tasks." Good answer: AQE only coalesces small partitions; it never splits large non-skew partitions, and skew splitting only applies to joins. Raise the initial partition count, check whether the slow stage is an aggregation (needs two-phase aggregation), and tune the skew thresholds if it is a join.

### Check yourself

::: check
?? What information does AQE have that the static planner does not?
Exact sizes of shuffle partitions (and broadcast sides) from stages that have already finished.

?? Why should you set a high initial number of shuffle partitions when AQE is on?
AQE can merge small partitions but not split normal large ones, so starting high lets it coalesce to the right size.

?? Which partitions does AQE treat as skewed by default, and what does it do with them?
Those larger than 5× the median and larger than 256 MB; it splits them into several tasks and replicates the matching partition of the other join side.

?? Will AQE fix a skewed `groupBy`?
No; skew splitting is for joins. Use two-phase (salted) aggregation or handle hot keys separately.

?? After AQE switches to a broadcast join, why is the already-shuffled side read locally?
Its shuffle output already exists on executors, so each task can read its local blocks instead of fetching across the network.

?? Where do you see what AQE actually did?
In the SQL tab's final plan after execution: AQEShuffleRead nodes, coalesced partition counts, skew markers and changed join operators.
:::

## How AQE works

The essentials of this area, one topic at a time.

### Query stages and re-optimization at shuffle and broadcast boundaries

AQE runs the plan stage by stage. When a shuffle or broadcast stage finishes, it re-plans the rest of the query with the real statistics.

### Runtime statistics from completed map stages

Map output sizes per shuffle partition are exact after the map stage, unlike compile-time estimates.

### `spark.sql.adaptive.enabled`

True by default since Spark 3.2.

### Reading `AdaptiveSparkPlan isFinalPlan=true` in the SQL tab

The SQL tab shows the final adaptive plan after the query runs, including which joins were switched and how partitions were coalesced.

## Features

The essentials of this area, one topic at a time.

### Coalescing post-shuffle partitions: `coalescePartitions.enabled`, `advisoryPartitionSizeInBytes` (64 MB default)

Merges adjacent small shuffle partitions until each reaches about the advisory size, so a high `spark.sql.shuffle.partitions` does not create thousands of tiny tasks.

### Switching sort-merge join to broadcast at runtime (`spark.sql.adaptive.autoBroadcastJoinThreshold`)

If one side is smaller than the threshold after filtering, AQE replaces the sort-merge join with a broadcast hash join and reads the other side's shuffle locally.

### Converting to shuffled hash join (`maxShuffledHashJoinLocalMapThreshold`)

When every partition of one side is below this size (0 by default, meaning off), AQE uses a shuffled hash join instead of sort-merge to skip sorting.

### Skew join handling: `skewJoin.enabled`, `skewedPartitionFactor`, `skewedPartitionThresholdInBytes`

A partition is skewed if it is larger than 5× the median (`skewedPartitionFactor` 5.0) and larger than 256 MB. AQE splits it into smaller tasks and replicates the matching partition of the other side.

### Rebalancing and splitting skewed partitions in writes with `REBALANCE` hints

The `REBALANCE` hint asks AQE to produce evenly sized output partitions, splitting skewed ones, which helps write files of even size.

### Optimizing empty relations and local shuffle reads

AQE removes parts of the plan that turn out to be empty and, after switching to a broadcast join, reads shuffle data locally instead of over the network.

## Limits

The essentials of this area, one topic at a time.

### Skew handling only applies to joins (and rebalance), not to aggregations

A hot key in `groupBy` or a window is still one task; use two-phase aggregation or salting.

### AQE cannot help the first stage reading files

The initial scan's partitioning comes from file sizes and `maxPartitionBytes`, decided before any statistics exist.

### When AQE decisions are wrong: bad stats, tiny advisory sizes, too few initial partitions

AQE can only merge partitions, never create more than the initial shuffle partition count, so start high (or set `coalescePartitions.initialPartitionNum`).

### Interaction with caching and with Structured Streaming (stateless only, 4.1+)

AQE is disabled for stateful streaming because state partitioning must stay fixed; Spark 4.1 allows it for stateless streaming queries.
