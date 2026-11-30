This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### How Spark aggregates

```python
daily = (orders.groupBy("country", F.to_date("ts").alias("d"))
               .agg(F.count("*").alias("orders"),
                    F.sum("amount").alias("revenue"),
                    F.countDistinct("user_id").alias("buyers")))
```

Spark executes a `groupBy` in two phases around one shuffle:

1. **Partial aggregation** in every input task: each task builds a small hash table of (country, d) → running count and sum for its own rows.
2. **Exchange**: the partial results are hash-partitioned by the grouping key and shuffled.
3. **Final aggregation**: each task merges the partials for its keys.

[[fig:twoPhaseAgg]]

Because of step 1, only one row per key per input partition crosses the network. This is why `groupBy().agg()` is usually cheap, and why `collect_list` is not: the "partial result" is a list that keeps growing.

In the plan you will see `HashAggregate(keys=..., functions=[partial_sum(...)])`, then `Exchange hashpartitioning(...)`, then `HashAggregate(... functions=[sum(...)])`. If the hash table does not fit in memory, Spark spills and falls back to sort-based aggregation. Aggregates with object state such as `collect_list` use `ObjectHashAggregate`.

**Distinct counts** are expensive because exact distinct needs every distinct value to meet in one place. Several `countDistinct` columns in one query add an **Expand** operator that duplicates each row once per distinct column. When an approximation is acceptable, `approx_count_distinct(col, rsd=0.01)` uses HyperLogLog and needs a tiny fraction of the memory.

### Grouping sets, rollup and cube

```python
orders.rollup("country", "city").agg(F.sum("amount"))   # (country, city), (country), ()
orders.cube("country", "channel").agg(F.sum("amount"))  # every combination
```

`grouping_id()` tells you which columns were rolled up in a given output row. These are implemented with an Expand operator, so the data is multiplied by the number of grouping sets before aggregation.

### Pivot

```python
months = ["2026-09", "2026-10", "2026-11"]
wide = sales.groupBy("product").pivot("month", months).agg(F.sum("amount"))
long = wide.unpivot("product", months, "month", "amount")   # Spark 3.4+
```

Passing the list of pivot values avoids an extra job that would scan the data to discover them, and it fixes the output schema.

### Window functions

A window function computes a value for each row from a group of related rows, **without collapsing the rows**.

[[fig:windowFrame]]

```python
from pyspark.sql import Window as W
w = W.partitionBy("user_id").orderBy("ts")
events = (events
  .withColumn("n", F.row_number().over(w))
  .withColumn("prev_ts", F.lag("ts").over(w))
  .withColumn("running_spend", F.sum("amount").over(w.rowsBetween(W.unboundedPreceding, W.currentRow))))
```

How Spark runs it: shuffle by the partition key, sort each partition by the order key, then stream through the rows computing each function. Windows with **different** partition or order specs each need their own shuffle and sort, so group window expressions that share a spec.

#### Ranking

With values 100, 100, 90: `row_number` gives 1, 2, 3; `rank` gives 1, 1, 3; `dense_rank` gives 1, 1, 2. Pick by what the question means: "the top 2 products" with ties allowed is `dense_rank() <= 2`; "exactly one row per user" is `row_number() = 1` with a tiebreaker in the order.

#### Frames

The frame says which rows around the current row are included:

- `rowsBetween(-6, 0)`: the current row and the six physical rows before it.
- `rangeBetween(-6, 0)` over an integer day number: all rows whose order value is within 6 of the current value, which handles missing days and ties correctly.

> **Pitfall:** When a window has an `orderBy`, the **default frame** is from the start of the partition to the current row (a running frame). So `F.last("x").over(W.partitionBy("k").orderBy("ts"))` returns the *current* row's value, not the last in the partition. Specify `rowsBetween(W.unboundedPreceding, W.unboundedFollowing)` when you want the whole partition. The default ordered frame is also **RANGE**, not ROWS: rows with the same `orderBy` value are peers, so a running `sum` gives every tied row the same total. Use `rowsBetween(W.unboundedPreceding, W.currentRow)` for a strict row-by-row running total.

> **Pitfall:** A window with no `partitionBy` puts every row in one partition, so one task processes the entire dataset. Spark logs a warning about this; it does not scale.

### Patterns you will be asked to write

**Top N per group**

```python
w = W.partitionBy("category").orderBy(F.desc("revenue"))
top3 = items.withColumn("r", F.dense_rank().over(w)).filter("r <= 3")
```

**Latest record per key**

```python
w = W.partitionBy("customer_id").orderBy(F.desc("updated_at"), F.desc("ingest_id"))
latest = changes.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
```

**Sessionization** (new session after 30 minutes of inactivity)

```python
w = W.partitionBy("user_id").orderBy("ts")
s = (clicks
  .withColumn("gap", F.col("ts").cast("long") - F.lag("ts").over(w).cast("long"))
  .withColumn("new", F.when(F.col("gap").isNull() | (F.col("gap") > 1800), 1).otherwise(0))
  .withColumn("session_id", F.sum("new").over(w.rowsBetween(W.unboundedPreceding, 0))))
```

**Gaps and islands** (consecutive login days)

```python
d = logins.select("user_id", F.to_date("ts").alias("day")).distinct()
w = W.partitionBy("user_id").orderBy("day")
streaks = (d.withColumn("grp", F.date_sub("day", F.row_number().over(w)))
             .groupBy("user_id", "grp").agg(F.count("*").alias("len"), F.min("day").alias("start")))
```

Consecutive days minus their row number give the same anchor date, so each streak becomes one group.

**Filtering on a window with QUALIFY** (Spark 4.2 SQL):

```sql
SELECT * FROM changes
QUALIFY row_number() OVER (PARTITION BY customer_id ORDER BY updated_at DESC) = 1
```

### Check yourself

::: check
?? A running total over `orderBy("day")` shows the same value on two rows with the same day. Why?
The default ordered frame is RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW, so rows with equal `day` are peers and both include each other. Use a ROWS frame (and a tie-breaking sort column) for a strict running total.

?? Why is `groupBy().sum()` cheap but `groupBy().agg(collect_list(...))` risky?
Sum is partially aggregated before the shuffle, so one small value per key per partition moves. collect_list's partial result grows with every row, and a hot key's list must fit in one task's memory.

?? Values 50, 50, 40, 30: what do row_number, rank and dense_rank return?
row_number 1, 2, 3, 4; rank 1, 1, 3, 4; dense_rank 1, 1, 2, 3.

?? `last("x")` over a window ordered by time returns the current row's value. Why?
With an orderBy the default frame ends at the current row; specify an unbounded-following frame to see the whole partition.

?? How does Spark execute a window function, and why do different specs cost more?
It shuffles by the partition key and sorts by the order key, then streams through rows; each distinct partition/order spec needs its own shuffle and sort.

?? Write the idea behind gaps-and-islands for consecutive days.
Deduplicate to one row per user and day, subtract the row_number from the date to get an anchor that is constant within a streak, then group by user and anchor.

?? Three countDistinct columns made a query much slower. Why?
Spark adds an Expand operator that duplicates each row once per distinct column before aggregating, multiplying the data. Use approximate distinct counts or compute them separately.
:::

## Aggregation

The essentials of this area, one topic at a time.

### `groupBy().agg()`, multiple aggregations, aliases

`df.groupBy('k').agg(F.sum('x').alias('total'), F.countDistinct('u'))` computes several aggregates in one pass.

### `rollup`, `cube`, `GROUPING SETS`, `grouping_id`

Compute subtotals at several grouping levels in one query. `grouping_id` tells which columns were rolled up in a given row.

### `pivot` and `unpivot` / `melt`

`pivot('month', values)` turns rows into columns; pass the list of values to avoid an extra job that discovers them. `unpivot` (3.4) does the reverse.

### `collect_list`, `collect_set`, `array_agg` with `IGNORE NULLS` (4.2)

Gather values into arrays. Order is not guaranteed after a shuffle, and huge groups can exhaust memory.

### `count` vs `count(col)` vs `countDistinct` vs `approx_count_distinct`

`count(*)` counts rows; `count(col)` skips nulls; `countDistinct` is exact but expensive; `approx_count_distinct` uses HyperLogLog with a configurable error.

### Partial aggregation (map-side combine) and why it reduces shuffle

Spark aggregates within each input partition first, then shuffles the partial results, so only one row per key per partition crosses the network.

### Hash aggregate vs sort aggregate vs object hash aggregate

HashAggregate keeps a hash map of groups and is the fastest; it falls back to sorting when memory runs out. SortAggregate sorts by key first. ObjectHashAggregate handles aggregates with object state such as `collect_list`.

## Window functions

The essentials of this area, one topic at a time.

### `Window.partitionBy().orderBy()`

Defines groups of rows and their order. Each output row gets a value computed from its window without collapsing rows, unlike `groupBy`.

### Ranking: `row_number`, `rank`, `dense_rank`, `percent_rank`, `ntile`

With ties, `row_number` gives 1,2,3, `rank` gives 1,1,3 and `dense_rank` gives 1,1,2.

### Analytic: `lag`, `lead`, `first`, `last` with `ignorenulls`, `nth_value`

`lag(col, 1)` reads the previous row's value; used for differences, change detection and sessionization.

### Frames: `rowsBetween` vs `rangeBetween`, `unboundedPreceding`, `currentRow`

`rowsBetween(-6, 0)` covers the current row and six before it physically. `rangeBetween` uses the ordering value, so ties and gaps in dates are treated by value.

### Default frame behaviour with and without `orderBy` (a common bug)

With `orderBy`, the default frame is from the start of the partition to the current row (a running aggregate), so `last()` returns the current row. Without `orderBy`, the frame is the whole partition.

### Running totals, moving averages, cumulative distinct counts

Running total: `sum` over `rowsBetween(unboundedPreceding, currentRow)`. Moving average: a fixed rows frame. Cumulative distinct counts need `size(collect_set(...))` over a frame or HLL sketches.

### `QUALIFY` to filter on window results (4.2)

`SELECT ... QUALIFY row_number() OVER (...) = 1` filters on a window value without a subquery.

### Why a window without `partitionBy` moves all data to one partition

With no partition key every row belongs to one window, so Spark shuffles everything to a single task. Spark warns about this; it does not scale.

### The default ordered frame is RANGE, so ties are peers

With `orderBy` and no explicit frame, Spark uses `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. Rows with the same ordering value are peers and fall inside each other's frame, so a running sum gives tied rows the same total. Use `rowsBetween(Window.unboundedPreceding, Window.currentRow)` for a strict row-by-row running total.

### Window buffering and spill

WindowExec buffers each window partition's rows. Beyond `spark.sql.windowExec.buffer.in.memory.threshold` (4096 rows) it switches to a buffer that can spill to disk. One huge window partition (a skewed key, or no `partitionBy` at all) means one slow task with heavy spill.

## Classic patterns

The essentials of this area, one topic at a time.

### Top-N per group

`row_number()` over `partitionBy(group).orderBy(desc(metric))`, then filter `<= N`. Use `rank` if ties should all be kept.

### Latest record per key (deduplication)

`row_number()` over `partitionBy(key).orderBy(desc(updated_at))` and keep row 1. Add a tiebreaker column so the result is deterministic.

### Gaps and islands / consecutive streaks

Subtract `row_number()` from the date (or sequence); rows in the same streak share the same difference, so group by it.

### Sessionization with `lag` + cumulative sum, or `session_window`

Mark a new session when the gap from the previous event exceeds the timeout, take a running sum of the marks as the session id. In streaming or simple cases use `session_window`.

### Year-over-year and period comparisons

Aggregate per period, then `lag` by one period, or self-join on period minus one.

### Median and percentiles at scale

`percentile_approx` (or `median` in 3.4+) avoids sorting everything. Exact percentiles need a full sort per group.
