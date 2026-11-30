This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why gotchas are asked

::: plain
Short trick questions check whether you know **exact semantics** rather than general ideas. They are quick to ask, easy to grade, and reveal whether someone has actually debugged Spark and Kafka. Most have a one-line answer plus a one-line reason; give both.
:::



### The families of gotchas

**Laziness and evaluation.**
- `cache()` does nothing until an action; `CACHE TABLE` is eager.
- Each action re-runs the full lineage unless cached.
- A UDF may run more than once per row (optimizer duplication, retries, speculation).

**Partitioning.**
- `coalesce(1)` collapses the upstream stage into one task; `repartition(1)` does not.
- After a `groupBy`, the partition count is `spark.sql.shuffle.partitions` (200), or fewer with AQE coalescing.
- A gzip file is one input split regardless of size.

**Ordering and determinism.**
- `orderBy` before a `groupBy` or join does not survive the shuffle.
- `dropDuplicates`, `first()`, `limit()` and `collect_list` order are not deterministic without explicit ordering.
- `monotonically_increasing_id()` is unique and increasing per partition but has gaps (partition id in the upper bits).

**SQL semantics.**
- `union` matches by position; `unionByName` by name.
- `x NOT IN (subquery containing NULL)` returns no rows.
- `count(*)` counts rows; `count(col)` skips nulls.
- The default window frame with `orderBy` ends at the current row.

**Joins.**
- Broadcast hints are ignored for the preserved side of outer joins and above 8 GB.
- Nulls never match in equi-joins; many nulls also cause skew.

**Accumulators.** Updates in transformations can be applied more than once.

**Streaming.**
- The shuffle partition count of a stateful query is fixed in its checkpoint.
- Deleting the checkpoint restarts from `startingOffsets` (skip or reprocess).
- Late data beyond the watermark is dropped.
- The Kafka sink is at-least-once.

**Kafka.**
- Adding partitions remaps keys and breaks per-key order for the transition.
- A slow consumer exceeding `max.poll.interval.ms` leaves the group and triggers a rebalance.
- In a consumer group, one partition has at most one consumer; share groups lift that.
- `acks=all` with `min.insync.replicas=1` can still lose data.
- Committed offsets expire after `offsets.retention.minutes` of group inactivity.

### A way to remember them

Most gotchas come from one of five root causes. If you understand these, you can derive the answers instead of memorizing them:

1. **Laziness**: nothing runs until an action, and actions recompute.
2. **Shuffles destroy order and placement**.
3. **Retries happen**, so non-idempotent or non-deterministic code misbehaves.
4. **Three-valued logic**: null is not a value you can compare.
5. **Offsets are the truth** in streaming: who stores them, and when they are committed, decides correctness.

### Check yourself

::: check
?? Which root cause explains "a UDF ran twice for one row"?
Retries and optimizer duplication: code can run more than once, so UDFs should be deterministic and side-effect free.

?? Which root cause explains "orderBy before groupBy has no effect on output order"?
Shuffles destroy order and placement.

?? Why does `NOT IN` with a null return nothing?
Three-valued logic: comparisons with null are unknown, so the NOT IN predicate is never true.

?? Why do duplicates appear after a streaming restart with a Kafka sink?
The last batch is replayed and the Kafka sink is at-least-once; offsets are the truth and the sink is not transactional.
:::

## Spark

The essentials of this area, one topic at a time.

### Why is a 10 GB gzip file read by one task?

Gzip is not splittable, so the whole file is one input split.

### Why does `coalesce(1)` before a write make the whole job slow?

It avoids a shuffle by merging partitions in the previous stage, which then runs as a single task.

### `cache()` then nothing happens: why?

Caching is lazy; data is cached only when an action reads it.

### How many partitions after a `groupBy`, with and without AQE?

`spark.sql.shuffle.partitions` (200) without AQE; with AQE, fewer if partitions are coalesced.

### Why can a UDF run twice for the same row?

The optimizer may duplicate deterministic expressions, and task retries or speculation re-run code. Mark it non-deterministic and avoid side effects.

### Why are `monotonically_increasing_id` values not consecutive?

The partition id is in the upper bits and the row number within the partition in the lower bits, so values are unique and increasing but have gaps.

### Which row does `dropDuplicates` keep?

An arbitrary one; use a window with an explicit order to choose.

### Does `orderBy` before `groupBy` or a write preserve order?

No; the shuffle for groupBy destroys it. Writes keep order within each output file only if each task's data is already sorted.

### `union` matches columns by position, not name

Use unionByName when column orders may differ.

### Why does `NOT IN` with a null in the subquery return nothing?

`x NOT IN (1, NULL)` evaluates to UNKNOWN for every x; use NOT EXISTS or a left anti join.

### `count(*)` vs `count(col)` with nulls

count(*) counts rows; count(col) skips nulls.

### Why can `limit`, `first` or `collect_list` order change between runs?

Without an explicit ordering, partition processing order is not deterministic.

### Why was my broadcast hint ignored (join type, size cap, AQE)?

The hinted side cannot be broadcast for that join type (for example the left side of a left outer join), or it exceeds the 8 GB limit.

### Why do accumulators double count?

Updates in transformations are re-applied when tasks or stages are retried or recomputed.

### Why is `df.count()` on Parquet fast but `df.filter(udf).count()` slow?

Plain counts can use file metadata and read no columns; a UDF filter must read and process every row in Python.

### Why did the job write 10,000 tiny files?

Many write tasks each wrote one file per partition value they held.

## Streaming and Kafka

The essentials of this area, one topic at a time.

### Can you change `spark.sql.shuffle.partitions` for a running stateful query?

No; the value is fixed in the checkpoint at the first run.

### Why did deleting the checkpoint reprocess or skip data?

The new query starts from `startingOffsets` (latest by default), so it skips data, or from earliest, so it reprocesses.

### Late data arrived after the watermark: where did it go?

Dropped by stateful operators and counted in `numRowsDroppedByWatermark`.

### Why does the Kafka sink produce duplicates after a restart?

The last batch is re-run and the Kafka sink is at-least-once.

### Why does adding a partition to a topic break per-key ordering?

`hash(key) % partitions` changes, so new records for a key may go to a different partition than older ones.

### Why does a consumer group rebalance when a consumer is just slow?

Exceeding max.poll.interval.ms makes it leave the group.

### Can two consumers in one group read the same partition (consumer groups vs share groups)?

Not in a consumer group; yes in a share group.

### `acks=all` with `min.insync.replicas=1`: is it durable?

No; if the ISR shrinks to the leader alone, acks=all is satisfied by one copy.

### Why did offsets reset to earliest after a long outage?

The group's committed offsets expired (`offsets.retention.minutes`) and `auto.offset.reset` applied.
