This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Join types by example

::: plain
Use two tiny tables to keep the semantics straight:
:::

```python
users  = spark.createDataFrame([(1, "Asha"), (2, "Ben"), (3, "Chen")], "uid INT, name STRING")
orders = spark.createDataFrame([(10, 1, 50), (11, 1, 20), (12, 4, 99)], "oid INT, uid INT, amt INT")
```

| Join | Rows returned |
|---|---|
| `inner` | Asha twice (orders 10, 11). Ben, Chen and order 12 disappear. |
| `left` | Asha twice, Ben with nulls, Chen with nulls. |
| `right` | Asha twice, plus order 12 with a null name. |
| `full` | Everything: Asha twice, Ben, Chen, and order 12. |
| `left_semi` | Asha **once**, with only the `users` columns. "Users who have an order." |
| `left_anti` | Ben and Chen. "Users with no order." |
| `cross` | 3 × 3 = 9 rows. |

```python
users.join(orders, "uid", "left_semi").show()   # who has ordered
users.join(orders, "uid", "left_anti").show()   # who has never ordered
```

**Semi and anti joins** are underused. A semi join never duplicates left rows, even if there are many matches, and it is how Spark executes `WHERE EXISTS` and `IN (subquery)`. An anti join is the safe way to say "not in": SQL's `NOT IN` returns no rows at all if the subquery contains a single null, because `x NOT IN (1, NULL)` evaluates to unknown.

### Writing join conditions safely

```python
# Joining on a column name list keeps one copy of the key column
a.join(b, ["uid", "day"], "inner")

# Joining on an expression keeps both copies; alias to avoid ambiguity later
a.alias("a").join(b.alias("b"), F.col("a.uid") == F.col("b.uid")).select("a.uid", "b.amt")

# Null-safe equality: null matches null
a.join(b, a["k"].eqNullSafe(b["k"]))
```

### The four ways joins go wrong

1. **Many-to-many explosions.** If a key appears 1,000 times on the left and 1,000 times on the right, the output has 1,000,000 rows for that key. Before joining, check key uniqueness: `df.groupBy("k").count().filter("count > 1")`. In the SQL tab of the UI, a join whose output rows dwarf both inputs is the giveaway.
2. **Null keys.** Rows with a null key never match in an equi-join, so they vanish from inner joins. A large number of null keys also hash to the same partition and create skew.
3. **Type mismatches.** Joining a string id to an integer id inserts a cast; `"007"` and `7` may or may not match depending on the cast direction, and the cast can block optimizations such as pushdown.
4. **Accidental Cartesian products.** A missing or always-true condition multiplies the tables. Since Spark 3.0, `spark.sql.crossJoin.enabled` is true by default, so Spark will not stop an implicit Cartesian product for you. Check plans for `CartesianProduct` or `BroadcastNestedLoopJoin`, and write `crossJoin` explicitly when you really mean it.

### Non-equi, range and point-in-time joins

Joins on inequalities, such as "the price in effect when the trade happened", cannot be hash-partitioned on the range alone, so Spark falls back to a nested-loop join, which compares every pair. Two ways to make them scale:

- **Add an equality key.** Bucket both sides by a coarse key (symbol and date, or a time bucket) and join on that key plus the range condition. Each task then compares only rows within its bucket.
- **Use ASOF JOIN** (Spark 4.3, enabled with `spark.sql.join.asofJoin.enabled`). It matches each left row to the latest right row at or before a time, executed with a sort-merge strategy.

Before 4.3 a common workaround is to union both sides, order by time within each key, and carry the last seen value forward with `last(..., ignorenulls=True)` over a window.

### Hints

Hints override the planner's strategy choice:

```python
from pyspark.sql.functions import broadcast
orders.join(broadcast(users), "uid")          # broadcast hash join
orders.hint("shuffle_hash").join(users, "uid")
spark.sql("SELECT /*+ MERGE(o) */ * FROM orders o JOIN users u ON o.uid = u.uid")
```

A hint is ignored if it cannot be honoured, for example a broadcast hint on the preserved side of an outer join (you cannot broadcast the left side of a left outer join) or on a table bigger than the 8 GB broadcast limit. How each strategy works internally is covered in the **Physical join strategies** lesson.

### Check yourself

::: check
?? What is the difference between a left semi join and an inner join followed by selecting the left columns?
The semi join returns each left row at most once and never adds right columns; the inner join duplicates left rows for every match.

?? Why is `NOT IN` dangerous, and what should you use instead?
If the subquery returns any null, `NOT IN` evaluates to unknown for every row and returns nothing. Use `NOT EXISTS` or a left anti join.

?? A join's output is 500× larger than either input. What happened?
Duplicate keys on both sides produced a many-to-many product. Check key uniqueness and deduplicate or aggregate one side first.

?? How would you join trades to the latest quote at or before each trade time?
Use ASOF JOIN in Spark 4.3, or before that bucket both sides by symbol and time window and join on bucket plus a range condition, or union and forward-fill with a window function.

?? When is a broadcast hint ignored?
When the hinted side cannot be broadcast for that join type (for example the left side of a left outer join), or it exceeds the broadcast size limit.
:::

## Join types

The essentials of this area, one topic at a time.

### inner, left, right, full outer

Inner keeps matching rows; left keeps all left rows with nulls when there is no match; full outer keeps everything from both sides.

### left semi and left anti (and why they beat `isin` / `not in` subqueries)

Semi join keeps left rows that have a match, without adding right columns or duplicating rows. Anti join keeps left rows with no match. Both are cleaner and faster than collecting keys for `isin`, and anti join avoids the `NOT IN` null trap.

### cross join and accidental Cartesian products

Every row paired with every row: 1M × 1M = 10^12 rows. A join condition that is always true or missing produces one by accident.

### Self joins and aliasing to avoid ambiguous columns

Join a DataFrame to itself with `df.alias('a').join(df.alias('b'), ...)` and refer to `col('a.x')`, or Spark cannot tell which column you mean.

### Null-safe equality `<=>` / `eqNullSafe`

Plain `=` never matches null to null. `<=>` treats two nulls as equal, which matters when null is a valid key.

### Non-equi and range joins (and their cost)

Joins on `<`, `>` or `BETWEEN` cannot use hash or sort-merge on the range alone, so Spark falls back to nested loops unless there is also an equality key. Add a bucketing key (for example a date) to make them efficient.

### ASOF JOIN for point-in-time lookups (4.3, behind `spark.sql.join.asofJoin.enabled`)

Matches each event to the most recent row at or before its time, for example a trade to the latest quote. Previously this needed a window or range-join workaround.

### Lateral joins and `LATERAL VIEW`

A lateral join lets the right side reference columns of the left row, for example to explode or call a table function per row.

## Practical pitfalls

The essentials of this area, one topic at a time.

### Duplicate column names after join; `join(on=[...])` vs expression joins

Joining on a list of column names keeps one copy of each key column; joining on an expression keeps both, leading to ambiguous column errors later.

### Join key type mismatch causing silent casts or empty results

Joining a string key to an integer key inserts casts, which can block optimizations and produce no matches when strings have leading zeros or spaces.

### Nulls in join keys never match in equi-joins

Rows with null keys are dropped from inner joins and get no match in outer joins. Large numbers of null keys also become a hot key during the shuffle.

### Exploding row counts from many-to-many keys

If both sides have duplicates for a key, the output has the product of the counts. Always check key uniqueness before joining.

### Join hints: `BROADCAST`, `MERGE`, `SHUFFLE_HASH`, `SHUFFLE_REPLICATE_NL`

Hints override the planner's choice of strategy: broadcast hash, sort-merge, shuffle hash or nested loop.

### `functions.broadcast(df)` vs `df.hint('broadcast')`

Both mark a DataFrame to be broadcast. They are equivalent; the hint form also accepts other strategies.
