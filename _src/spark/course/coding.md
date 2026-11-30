This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How coding rounds work

::: plain
Data engineering coding rounds give a small schema and ask for a query, usually in SQL or PySpark, with follow-ups about edge cases and performance. You are graded on correctness (including nulls, ties and duplicates), clarity, and whether you can explain the cost of what you wrote.
:::



### A method for every problem

1. **Restate and clarify**: grain of the input, what one output row means, how to treat ties, nulls and duplicates, time zone for dates.
2. **Sketch with a tiny example**: three or four rows, the expected output.
3. **Choose the pattern**: aggregation, window, self-join, anti-join, explode, gaps-and-islands.
4. **Write it**, naming intermediate steps.
5. **Test edge cases aloud**: empty input, nulls, ties, single-row groups.
6. **Discuss cost**: shuffles, skew risks, whether a window without partitioning would collapse to one task.

### Pattern 1: top N per group

```python
w = W.partitionBy("category").orderBy(F.desc("revenue"), F.asc("product_id"))
top3 = (sales.groupBy("category", "product_id").agg(F.sum("amount").alias("revenue"))
             .withColumn("r", F.dense_rank().over(w)).filter("r <= 3"))
```

Say which ranking you chose and why (dense_rank keeps ties; row_number gives exactly 3 rows per group).

### Pattern 2: latest record per key

```sql
SELECT * FROM changes
QUALIFY row_number() OVER (PARTITION BY customer_id ORDER BY updated_at DESC, change_id DESC) = 1
```

Always add a tiebreaker so the result is deterministic.

### Pattern 3: running totals and moving averages

```python
w = W.partitionBy("user_id").orderBy("day")
daily = (txns.groupBy("user_id", F.to_date("ts").alias("day")).agg(F.sum("amount").alias("amt"))
         .withColumn("running", F.sum("amt").over(w.rowsBetween(W.unboundedPreceding, 0)))
         .withColumn("dnum", F.datediff("day", F.lit("1970-01-01")))
         .withColumn("ma7", F.avg("amt").over(W.partitionBy("user_id").orderBy("dnum").rangeBetween(-6, 0))))
```

`rangeBetween` over a day number handles missing days correctly; `rowsBetween(-6, 0)` would silently span more than seven calendar days when days are missing.

### Pattern 4: sessionization

```python
w = W.partitionBy("user_id").orderBy("ts")
s = (clicks.withColumn("prev", F.lag("ts").over(w))
     .withColumn("new", (F.col("prev").isNull() |
                         (F.col("ts").cast("long") - F.col("prev").cast("long") > 1800)).cast("int"))
     .withColumn("session_no", F.sum("new").over(w.rowsBetween(W.unboundedPreceding, 0))))
sessions = s.groupBy("user_id", "session_no").agg(F.min("ts").alias("start"), F.max("ts").alias("end"), F.count("*").alias("events"))
```

### Pattern 5: gaps and islands (consecutive days)

```sql
WITH d AS (SELECT DISTINCT user_id, CAST(ts AS DATE) AS day FROM logins),
g AS (SELECT user_id, day, date_sub(day, CAST(row_number() OVER (PARTITION BY user_id ORDER BY day) AS INT)) AS grp FROM d)
SELECT user_id, min(day) AS start_day, count(*) AS streak FROM g GROUP BY user_id, grp
```

### Pattern 6: anti-join and "never"

```python
never_ordered = users.join(orders, "user_id", "left_anti")
```

Prefer this to `NOT IN`, which returns nothing if the subquery yields a null.

### Pattern 7: funnels

```python
steps = (events.groupBy("user_id").agg(
    F.min(F.when(F.col("event") == "view", F.col("ts"))).alias("t_view"),
    F.min(F.when(F.col("event") == "cart", F.col("ts"))).alias("t_cart"),
    F.min(F.when(F.col("event") == "purchase", F.col("ts"))).alias("t_buy")))
funnel = steps.agg(
    F.count("t_view").alias("viewed"),
    F.count(F.when(F.col("t_cart") > F.col("t_view"), 1)).alias("carted_after_view"),
    F.count(F.when((F.col("t_buy") > F.col("t_cart")) & (F.col("t_cart") > F.col("t_view")), 1)).alias("bought_in_order"))
```

### Pattern 8: SCD Type 2 from snapshots

1. Hash the tracked attributes of today's snapshot and of the current dimension rows.
2. Keys whose hash changed: close the current row (`end_date = today - 1`, `is_current = false`) and insert a new row starting today.
3. New keys: insert. Missing keys: close (if deletions are tracked).
4. With a table format, do it in one MERGE using a staged union of "rows to close" and "rows to insert".

### Pattern 9: overlapping intervals

```python
w = W.partitionBy("user_id").orderBy("start").rowsBetween(W.unboundedPreceding, -1)
overlaps = (bookings.withColumn("max_prev_end", F.max("end").over(w))
                    .filter(F.col("start") < F.col("max_prev_end")))
```

### Pattern 10: streaming dedup and windowed counts

```python
dedup = (events.withWatermark("ts", "1 hour").dropDuplicatesWithinWatermark(["event_id"]))
counts = (dedup.withWatermark("ts", "10 minutes")
          .groupBy(F.window("ts", "5 minutes"), "page").count())
```

### Check yourself

::: check
?? Why prefer `rangeBetween` over a day number for a 7-day moving average?
It covers seven calendar days even when some days have no rows; rowsBetween counts rows and can span a longer period.

?? What tiebreaker problem affects "latest record per key"?
Two records with the same timestamp make row_number pick arbitrarily; add a unique secondary ordering such as a change id.

?? Why use a left anti join for "users who never ordered"?
It is efficient and correct with nulls, unlike NOT IN.

?? Describe the gaps-and-islands trick.
Subtract the row number (in days) from each date per user; consecutive dates share the same result, so grouping by it yields streaks.

?? What edge cases should you state for any aggregation problem?
Empty input, null keys or values, duplicates, ties, and time-zone boundaries for date grouping.
:::

## Drills

The essentials of this area, one topic at a time.

### Top N items per category by revenue

Aggregate revenue per item, then `row_number()` over category ordered by revenue descending, filter ≤ N.

### Latest record per user (dedupe by timestamp)

`row_number()` over user ordered by timestamp descending with a tiebreaker; keep 1.

### Running total and 7-day moving average per user

Sum over unbounded preceding to current row; average over a range of 6 days before to current (use `rangeBetween` on a day number to handle gaps).

### Sessionize clickstream with a 30-minute inactivity gap

`lag` timestamp per user, flag a new session when the gap exceeds 30 minutes, cumulative sum of flags as session id.

### Consecutive login days (gaps and islands)

Dedupe to one row per user per day, subtract `row_number()` days from the date, group by user and that anchor date.

### Month-over-month growth per product

Aggregate by month, `lag` by one month per product, compute (current − previous) / previous.

### Find users active in every month of a year

Count distinct active months per user and compare with 12 (or the count of months in the data).

### Pivot daily metrics into columns and unpivot back

`groupBy(...).pivot('day', days).agg(...)`, then `unpivot` or `stack` to reverse.

### Explode and aggregate nested JSON arrays

`from_json` with a schema, `explode` the array, then aggregate; or use higher-order functions to avoid exploding.

### Build an SCD Type 2 table from daily snapshots

Compare each day's snapshot with the current rows by key and hash of attributes; close changed rows (set end date) and insert new versions with start dates.

### Join with a skewed key: implement salting

Add `salt = floor(rand() * N)` to the big side, explode the small side over 0..N−1, join on key and salt.

### Median per group at scale

`percentile_approx(col, 0.5)` or `median` per group.

### Detect overlapping time intervals per user

Order by start time and compare each start with the previous row's maximum end (`max(end)` over preceding rows).

### Second highest salary per department

`dense_rank()` over department by salary descending, keep rank 2.

### Word count and top words (RDD and DataFrame)

`split`, `explode`, `groupBy(word).count()`, order descending; RDD version with flatMap and reduceByKey.

### Funnel conversion rates between ordered events

Per user, find the first time of each step in order (conditional min), then count users reaching each step.

### Deduplicate a stream with a watermark

`withWatermark('ts', '1 hour').dropDuplicatesWithinWatermark(['event_id'])`.

### Windowed counts from Kafka with late data handling

Parse the value, `withWatermark`, `groupBy(window(ts, '5 minutes'), key).count()`, write in append or update mode.
