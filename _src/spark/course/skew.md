This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What skew looks like

::: plain
Skew means one or a few partitions hold far more data than the rest. Because a stage ends only when its last task ends, one partition with 40% of the data makes the whole cluster wait for one core. It is the most common cause of "the job is stuck at 199/200 tasks".
:::

[[fig:uiStage]]

In the stage page's **Summary Metrics**, compare the quantiles:

| Metric | Min | 25th | Median | 75th | Max |
|---|---|---|---|---|---|
| Duration | 2 s | 4 s | 5 s | 6 s | **48 min** |
| Shuffle read size | 40 MB | 60 MB | 70 MB | 80 MB | **38 GB** |
| Spill (disk) | 0 | 0 | 0 | 0 | **22 GB** |

The maximum is hundreds of times the median while the 75th percentile is normal: classic skew. Sort the task table by shuffle read size to find the task, then find the key:

```python
(df.groupBy("customer_id").count()
   .orderBy(F.desc("count")).show(10))
```

Very often the hot "key" is not a real customer at all but `null`, `-1`, `""` or `"unknown"`: missing values that all hash to the same partition.

### Fix 1: let AQE split it (joins)

With AQE on, a join partition larger than 5× the median and larger than 256 MB is split into several tasks, and the matching data on the other side is replicated to each. Check the final plan for `isSkewJoin=true`. If skew is real but below the defaults, lower `spark.sql.adaptive.skewJoin.skewedPartitionFactor` and `skewedPartitionThresholdInBytes`. AQE does **not** split skewed aggregations or windows.

### Fix 2: avoid the shuffle (broadcast)

If the other side is small enough, broadcast it. With no shuffle of the large side there is no skewed partition at all:

```python
events.join(F.broadcast(countries), "country_code")
```

### Fix 3: handle nulls and junk keys

```python
known = events.filter(F.col("user_id").isNotNull())
unknown = events.filter(F.col("user_id").isNull())
result = known.join(users, "user_id", "left").unionByName(
         unknown.withColumn("name", F.lit(None).cast("string")), allowMissingColumns=True)
```

For inner joins, simply filter null keys out first; they can never match anyway.

### Fix 4: salting a join

[[fig:salting]]

Add a random **salt** to the skewed side and replicate the other side once per salt value, then join on (key, salt):

```python
N = 16
big = events.withColumn("salt", (F.rand() * N).cast("int"))
small = (customers
         .withColumn("salt", F.explode(F.sequence(F.lit(0), F.lit(N - 1)))))
joined = big.join(small, ["customer_id", "salt"]).drop("salt")
```

The hot key's rows now spread across 16 tasks. The cost is that the other side grows 16×, so salt **only the hot keys** when the other side is large:

```python
hot = ["C123", "C456"]
is_hot = F.col("customer_id").isin(hot)
big = events.withColumn("salt", F.when(is_hot, (F.rand() * N).cast("int")).otherwise(F.lit(0)))
small = (customers.filter(is_hot)
           .withColumn("salt", F.explode(F.sequence(F.lit(0), F.lit(N - 1))))
         .unionByName(customers.filter(~is_hot).withColumn("salt", F.lit(0))))
joined = big.join(small, ["customer_id", "salt"]).drop("salt")
```

Only the hot customers are replicated N times; every other row joins on salt 0 as before.

### Fix 5: two-phase aggregation (groupBy and windows)

Salting also fixes skewed aggregations, without replicating anything:

```python
N = 32
partial = (events.withColumn("salt", (F.rand() * N).cast("int"))
           .groupBy("page", "salt").agg(F.count("*").alias("c"), F.sum("ms").alias("ms")))
final = partial.groupBy("page").agg(F.sum("c").alias("views"), F.sum("ms").alias("total_ms"))
```

This works for any aggregate that can be combined (sum, count, min, max, and averages via sum and count). Exact distinct counts need care: salt by hashing the distinct column instead of `rand()` so the same value always lands in the same sub-group.

### Fix 6: isolate hot keys

Process the few hot keys separately (often with a broadcast join or a different algorithm) and everything else normally, then union. This is the most surgical fix and easy to explain.

### Skew in writes and in streaming

- **Writes**: one partition value (one huge day, one big customer) written by one task gives one giant file and a slow task. Repartition by the partition column plus a salt, use `maxRecordsPerFile`, or the `REBALANCE` hint with AQE.
- **Kafka**: if producers key by a skewed field, some Kafka partitions receive most data, and the Spark tasks reading them lag. Fix the key at the producer, or use `minPartitions` to split large offset ranges across more Spark tasks.
- **State**: in stateful streaming, a hot key accumulates a huge amount of state in one state store partition.

> **Interview:** Answer skew questions in this order: how you detected it (stage quantiles, key counts), then the cheapest fix that applies (filter junk keys, broadcast, AQE), then the heavier ones (salting, two-phase aggregation, hot-key isolation), naming the trade-off of each.

### Check yourself

::: check
?? How do you confirm a slow stage is skewed rather than just large?
The maximum task duration and shuffle read size are far above the median and 75th percentile, while most tasks are normal.

?? Why are null keys a common source of skew?
All nulls hash to the same partition, so millions of rows with missing keys land in one task.

?? Explain salting for a join and its cost.
Add a random salt 0..N-1 to the skewed side and replicate the other side N times with each salt, then join on key and salt; the hot key is spread over N tasks, but the replicated side grows N times.

?? How do you fix a skewed `groupBy` when AQE cannot?
Two-phase aggregation: aggregate by key and a salt, then aggregate the partial results by key.

?? Why doesn't speculative execution help with skew?
The speculative copy processes the same oversized partition and is just as slow.

?? Which fix would you try first for a skewed join against a 50 MB dimension table?
Broadcast the dimension, which removes the shuffle and therefore the skew.
:::

## Detecting skew

The essentials of this area, one topic at a time.

### Stage task-duration distribution: max far above median (Summary Metrics in stage page)

If the max task takes minutes while the 75th percentile takes seconds, the stage is skewed.

### Shuffle read size per task and spill concentrated in a few tasks

Skewed tasks read far more shuffle data and spill; sort the task table by shuffle read size.

### Finding hot keys: `groupBy(key).count().orderBy(desc)`

Run this on the join or grouping key to see the heaviest keys and their share of rows.

### Null or default keys (empty string, -1, 'unknown') as hidden hot keys

Missing values often collapse into one key and become the biggest partition.

## Fixes

The essentials of this area, one topic at a time.

### AQE skew join splitting (and its thresholds)

Works automatically for joins when a partition exceeds 5× the median and 256 MB; lower the thresholds if skew is moderate but still painful.

### Broadcast the small side to avoid the shuffle entirely

No shuffle means no skewed partition. Often the simplest fix when one side is small enough.

### Salting: add random salt to the skewed side, explode the other side by the salt range

Spreads a hot key over N tasks at the cost of replicating the other side N times. Salt only the hot keys to limit the replication.

### Two-phase aggregation: aggregate on (key, salt), then on key

For skewed `groupBy`: partial aggregation spreads the hot key, then a small second aggregation combines the partials.

### Isolate hot keys: process them separately and union

Handle the few hot keys with a broadcast join and the rest with a normal join, then union the results.

### Filter or handle null keys before joining

Null keys never match in an inner join, so filter them out first; in outer joins, split them off and union them back.

### Repartition by a better key or composite key

A higher-cardinality key spreads data more evenly.

### Skew in writes: `REBALANCE` hint, `maxRecordsPerFile`, distributing by partition column plus random

Writing a hot partition value from one task produces one huge file and a slow task; spread it across several tasks.

### Skew in `groupBy` and window functions, where AQE skew handling does not apply: two-phase aggregation or splitting hot keys

Windows over a hot key need a different approach, such as pre-aggregating or splitting the key by time.

## Skew in streaming

The essentials of this area, one topic at a time.

### Skewed Kafka partitions and producer key choice

If producers key by a skewed attribute, some Kafka partitions get most of the data and their Spark tasks lag.

### Skewed state in stateful operators

A hot key accumulates a huge amount of state in one state store partition.

### Uneven micro-batch tasks and `minPartitions`

`minPartitions` splits large Kafka offset ranges into several Spark tasks.
