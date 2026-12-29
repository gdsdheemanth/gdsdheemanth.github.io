This section is for engineers who already write DataFrame code and who now need to be exact about joins: what each join type returns, which pitfalls change results without raising an error, and how to ask Spark for the strategy you want. It assumes [DataFrame API essentials](#df) (selecting, filtering, aliasing columns) and [Data types, complex types and functions](#types) (implicit casts and null behaviour). The physical algorithms behind a join, which decide how fast it runs, are in [Physical join strategies](#joinphys); this section is about what a join *means* and how to state it safely. Joins are the most common source of wrong numbers and of slow stages, and they are the most common topic in senior data engineering interviews, usually as a small puzzle whose answer is a precise semantic fact.

**What you will be able to do afterwards**

- State exactly which rows each of `inner`, `left`, `right`, `full`, `left_semi`, `left_anti` and `cross` returns, and choose semi and anti joins over `isin` and `NOT IN`.
- Write join conditions that avoid ambiguous columns, handle null keys deliberately, and survive self joins.
- Make a range or point-in-time lookup scale, using an equality bucket or `ASOF JOIN` (Spark 4.3, behind `spark.sql.join.asofJoin.enabled`).
- Spot the silent failures: duplicated keys, null keys, key type mismatches and accidental Cartesian products, from the plan and the SQL tab of the UI.
- Use `BROADCAST`, `MERGE`, `SHUFFLE_HASH` and `SHUFFLE_REPLICATE_NL` hints, and say when Spark ignores them.

**The mental model.** A join pairs rows of two tables whose keys satisfy a condition. Three questions fully describe it: *which pairs match* (the condition), *what happens to rows with no partner* (the join type) and *how many partners can a row have* (key uniqueness). Every bug in this section is a wrong answer to one of these, usually the third, because the data had duplicates nobody expected. The strategy Spark uses to find the pairs (broadcast, shuffle, sort, nested loop) changes the speed but never the result, with one exception: hints and casts can change which rows are *eligible* to match, so they get their own topic.

[[fig:joins_types]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Join semantics

A join type is a rule about unmatched rows. Spark has seven spellings of it and two families: the ones that combine columns of both sides (inner, outer, cross) and the ones that only *filter* the left side (semi and anti). The two topics below cover the rules first, then the practical matter of writing a condition so that the result has the columns you expect, including when you join a table to itself or let the right side look at the current left row.

### Join types, semi and anti joins

::: plain
Think of two guest lists at a wedding, the bride's and the groom's. An **inner** join is "guests on both lists". A **left** join is "everyone on the bride's list, with a note of who also appears on the groom's". A **semi** join is "bride's guests who are also on the groom's list", with no groom-side details, and a **anti** join is "bride's guests who are not on the groom's list". A **cross** join is a seating chart pairing every guest with every other.
:::

A join takes a left table `L`, a right table `R` and a condition, and decides which rows to emit. The names accepted by `DataFrame.join(other, on, how)` and by SQL are:

| `how` | Rows emitted | Columns |
|---|---|---|
| `inner` | Every matching pair | Both sides |
| `left` (`left_outer`) | Every left row; right columns null when no match | Both sides |
| `right` (`right_outer`) | Every right row; left columns null when no match | Both sides |
| `full` (`outer`, `full_outer`) | Matching pairs plus unmatched rows from both sides | Both sides |
| `left_semi` (`semi`) | Each left row **at most once**, if at least one match exists | Left only |
| `left_anti` (`anti`) | Each left row with **no** match | Left only |
| `cross` | Every pair, no condition needed | Both sides |

On the tables in the figure above (users 1, 2, 3 and orders for users 1, 1, 4) the row counts are inner 2, left 4, right 3, full 5, semi 1 and anti 2; these were run on PySpark 4.3.0. Notice that an outer join can *multiply* left rows: Asha appears twice in the left join because she has two orders. A semi join never does, however many matches exist, because it asks only "is there at least one?".

**Why semi and anti joins exist.** SQL's `WHERE EXISTS (subquery)` and `WHERE x IN (subquery)` mean "keep the left row if a match exists", and Spark's optimizer rewrites them into a left semi join. `NOT EXISTS` and `NOT IN` become a left anti join. Writing the join directly says the same thing without a subquery, and it beats the two alternatives people reach for from Python. Collecting keys to the driver and filtering with `isin` moves data through one machine and breaks when the list reaches thousands of values (the predicate becomes a huge expression tree). Joining normally and then `distinct()` pays for a wider shuffle and an extra aggregation. A semi join is a single join operator that stops at the first match for each left row.

```python
users.join(orders, "uid", "left_semi")   # users who have ordered: Asha, once
users.join(orders, "uid", "left_anti")   # users who never ordered: Ben, Chen
```

```sql
-- NOT IN with a null in the subquery returns nothing at all
SELECT name FROM u WHERE uid NOT IN (SELECT uid FROM o UNION ALL SELECT NULL);  -- 0 rows
SELECT name FROM u WHERE NOT EXISTS (SELECT 1 FROM o WHERE o.uid = u.uid);        -- Ben, Chen
```

The second pair is the classic trap, and the reason interviewers ask about anti joins. `x NOT IN (1, NULL)` expands to `x <> 1 AND x <> NULL`; the second term is *unknown* for every `x`, so the whole predicate is never true and every row is filtered out. `NOT EXISTS` and a left anti join do not have this problem because they test for the presence of a matching row, not for inequality to every value. Both were run on 4.3.0: the first returned zero rows, the second returned Ben and Chen.

**Cross joins.** `crossJoin` pairs every row with every row, so 1 million by 1 million rows is 10^12 output rows. It is useful for small lookups (a calendar of dates against a list of stores) and dangerous otherwise. Spark 3.0 and later keep `spark.sql.crossJoin.enabled` at `true`, so Spark no longer refuses a join with no usable condition; it simply plans it as a Cartesian product. An `inner` join whose condition is missing, or is always true, becomes one by accident. The plan shows `CartesianProduct` or `BroadcastNestedLoopJoin`, and the SQL tab shows output rows equal to the product of the input rows.

**Null-safe equality.** In an equi-join, `a.k = b.k` is *unknown* when either side is null, so null keys never match each other. If null is a legitimate key (for example "no region"), use `a["k"].eqNullSafe(b["k"])` in Python or `a.k <=> b.k` in SQL, which treats two nulls as equal. On two tables with a null key and a key of 1 on each side, the plain join returned 1 row and the null-safe join returned 2.

> **Pitfall:** A left join followed by a `WHERE` on a right-side column silently becomes an inner join. `WHERE o.amt > 10` removes the null-padded rows, because `NULL > 10` is unknown. Put the filter in the `ON` clause (or filter the right side first) if you want to keep unmatched left rows.

> **Tip:** To answer "which rows of A have no partner in B", use `left_anti` and read the count. To check a join did not multiply rows, compare the count to the left side's count after a `left` join: they should be equal if the right key is unique.

::: deeper
**Planner view.** After analysis, every join is a `Join(left, right, joinType, condition, hint)` node. `ExistenceJoin` is an internal type used when a subquery inside a `WHERE ... OR ...` needs a boolean flag instead of a filter; user-facing code never writes it. Semi and anti joins are implemented by the same physical operators as inner joins (`BroadcastHashJoinExec`, `SortMergeJoinExec`, `ShuffledHashJoinExec`) with the join type changing what the emit loop does: a semi join returns the left row after the first match and skips the rest, an anti join returns it only if the match set is empty. That is why they are cheap: no output row is ever built from the right side.

**Which side can be the build side.** A hash join builds a table from one side and streams the other. For a broadcast hash join the streamed side must be the one whose unmatched rows are preserved: for a left outer join the build side must be the right; for a right outer join, the left; for left semi and anti, the right (`canBuildBroadcastLeft` and `canBuildBroadcastRight` in the `joins.scala` optimizer file). A full outer join cannot use a broadcast hash join at all, only sort-merge or a shuffled hash join (since 3.1); and since 3.5 (SPARK-36612) a shuffled hash join may also build the preserved side of a left or right outer join. This is the origin of the broadcast rule "you cannot broadcast the preserved side of an outer join", which the hints topic returns to.

**Null semantics in outer joins.** For a null key on the preserved side, no partner exists, so the row is emitted with nulls on the other side. Under a shuffle, all null keys hash to the same partition, so an outer join over a column that is mostly null creates one huge task even though none of those rows can match. For an inner join Spark avoids this: the optimizer infers `isnotnull(key)` filters on both sides and pushes them below the exchange, which you can see in plans as `Filter isnotnull(uid)` above the scan.

**`NOT IN` has a special plan.** Because of the three-valued logic, `NOT IN` cannot be a plain anti join. Spark plans a null-aware anti join (`NOT IN` rewritten to `LeftAnti` with a null-aware flag, executed by a broadcast hash join variant when the subquery is small) and falls back to a nested-loop join otherwise. With a large subquery on the right this can be dramatically slower than `NOT EXISTS`, which is why the advice is to prefer `NOT EXISTS` unless you really want the null-propagating meaning.

> **Interview:** "Why is a left anti join better than `NOT IN`?" A strong answer: *They answer the same question when no nulls are involved, but not otherwise. `NOT IN` is three-valued: one null in the subquery makes every comparison unknown, so the query returns no rows. A left anti join and `NOT EXISTS` ask whether a matching row exists, which has no such trap. Physically, Spark plans the anti join as a regular join and can use broadcast hash or sort-merge, while `NOT IN` needs a special null-aware plan that falls back to a nested loop for large subqueries. And compared to collecting keys for `isin`, it never moves the key set through the driver.*
:::

::: check
?? A left join between users (3 rows) and orders returns 4 rows. A left semi join returns 1. Explain both numbers.
The left join emits one row per matching pair, plus null-padded rows for unmatched users, so a user with two orders appears twice. The semi join returns each left row at most once and only if a match exists, so only the matched user appears, once.

?? You write `users.join(orders, "uid", "left").where(orders.amt > 10)`. What join did you actually write?
An inner join in effect. Null-padded rows have `amt` null, the comparison is unknown, and the filter drops them. Move the condition into the join or filter `orders` first.

?? When would you deliberately use `eqNullSafe` in a join?
When null is a real, meaningful key value that should pair with other nulls (for example "unknown region" in two tables), since plain equality never matches null to null.
:::

::: resources
- Docs: [JOIN (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · every join type and its syntax, including semi, anti and cross
- Docs: [DataFrame.join](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.join.html) · the accepted `how` strings and the `on` forms
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · three-valued logic, `NOT IN` and `<=>`
- Docs: [The Internals of Spark SQL: Join operators](https://books.japila.pl/spark-sql-internals/physical-operators/) · Jacek Laskowski's tour of the join physical operators
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the Catalyst paper, join selection and rules
:::

### Join conditions, self joins and lateral joins

::: plain
When you glue two spreadsheets together, you have to say which column in sheet one lines up with which column in sheet two. If both sheets call that column "id", the result has two columns named "id", and when you later ask for "id" nobody knows which you mean. The cure is either to say "join on the shared name" so one copy is kept, or to give each sheet a nickname first. A **lateral** join is a spreadsheet where each row of sheet one is allowed to run its own small query against sheet two.
:::

DataFrame joins accept the condition in three forms, and they differ in which columns survive:

| Form | Example | Output columns |
|---|---|---|
| Column name | `a.join(b, "uid")` | Key column appears **once**, first |
| List of names | `a.join(b, ["uid", "day"])` | Each key column once |
| Expression | `a.join(b, a.uid == b.uid)` | **Both** `uid` columns kept |

With an expression condition the output has two columns called `uid`, and selecting `uid` later fails with `AMBIGUOUS_REFERENCE`. (On 4.3.0, `j.columns` printed `['uid', 'name', 'oid', 'uid', 'amt']` and `j.select("uid")` raised the error; joining on the name gave `['uid', 'name', 'oid', 'amt']`.) The name forms only work when the column has the same name on both sides and the condition is plain equality. For anything else, use an expression and disambiguate with aliases or by referring to the source DataFrame.

```python
j = a.alias("a").join(b.alias("b"), F.col("a.uid") == F.col("b.uid"), "left")
j.select("a.uid", F.col("b.amt"))              # explicit: no ambiguity
a.join(b, a["k"].eqNullSafe(b["k"]))           # null-safe key, expression form
```

**Self joins.** Joining a table to itself (an employee to their manager, an event to the previous event) needs aliases, because both sides have identical column names and, worse, identical *attribute ids*. Without `alias`, `df.join(df, df.mgr == df.id)` is ambiguous or trivially true. Spark rewrites a naive self join to give the right side new attribute ids, but the DataFrame-level `df["id"]` references can still resolve to the wrong side. The safe rule: alias both sides and refer to columns by `col("e.mgr")` and `col("m.id")`. On a three-row employee table the aliased left self join returned each employee with their manager's name, and null for the top manager.

**Lateral joins.** Normal joins treat both sides as independent. A **lateral subquery** on the right may reference columns of the left row, so it behaves like "for each left row, run this query":

```sql
SELECT u.name, t.tot
FROM u, LATERAL (SELECT sum(amt) AS tot FROM o WHERE o.uid = u.uid) t;   -- Asha 70, Ben NULL, Chen NULL
SELECT * FROM u LEFT JOIN LATERAL (SELECT oid FROM o WHERE o.uid = u.uid ORDER BY amt DESC LIMIT 1) t;
```

The second query shows the main use: "top N per left row" with `ORDER BY ... LIMIT` inside the lateral subquery, which a plain join cannot express without a window function. It was run on 4.3.0 and returned Asha with order 10 and null for the others. Spark's optimizer decorrelates lateral subqueries into ordinary joins and aggregates when it can, so they are not executed row by row. The DataFrame API has a `lateralJoin` method for the same idea.

**`LATERAL VIEW`** is the older Hive-style relative: `FROM t LATERAL VIEW explode(arr) x AS item` applies a table-generating function (`explode`, `posexplode`, `inline`, `stack`) to each row of `t` and joins the generated rows back to it. `LATERAL VIEW OUTER` keeps rows whose array is empty or null, like a left join; without `OUTER` they disappear. In DataFrame code `explode` in `select` plays the same role. Use the SQL `LATERAL` subquery for a correlated query, and `LATERAL VIEW` or `explode` when the right side is a function of one column.

> **Pitfall:** `df.join(df2, df.k == df2.k)` where `df2` was derived from `df` (for example `df2 = df.filter(...)`) can resolve both `k` references to the same attribute and produce a join that is always true. Alias both sides, or use the name form of the join.

> **Tip:** Prefer the name form `on="uid"` for plain equi-joins on same-named columns. It keeps the output schema clean and makes the null-key behaviour obvious. For anything else, alias first and select explicit columns, so the code survives a later schema change.

::: deeper
**How ambiguity is detected.** Columns in the analyzed plan are `AttributeReference`s with a name and an `exprId`. A join of `a` and `b` where both carry `uid` produces two attributes with different `exprId`s but the same name; resolving the string "uid" finds two candidates and raises `AMBIGUOUS_REFERENCE`. For a self join, the two inputs initially share *identical* `exprId`s; the analyzer rule `DeduplicateRelations` rewrites the right side with fresh ids so the plan is well formed. The DataFrame reference `df["id"]` carries its original id and metadata, which is why it can silently bind to the wrong side after dedup, and why the guidance is to alias.

**Using conditions inside the join vs after it.** For inner joins, a filter in `ON` and a filter in `WHERE` are equivalent and the optimizer pushes both down. For outer joins they are not: a predicate on the *preserved* side in `ON` does not remove rows (it only prevents them from matching), whereas in `WHERE` it removes them; a predicate on the null-supplying side in `WHERE` turns the outer join into an inner join, and Catalyst's `EliminateOuterJoin` rule notices this and does the conversion for you. Knowing this lets you predict plans: the optimizer converting your `LeftOuter` to `Inner` is the fingerprint of that pitfall.

**Lateral planning.** The analyzer resolves outer references inside the lateral subquery; the optimizer rules for correlated subqueries (`RewriteLateralSubquery`, `DecorrelateInnerQuery`) turn it into a join, with an extra aggregate or window for `LIMIT` cases. If decorrelation is not possible the query fails with an analysis error rather than falling back to a row-by-row loop. This differs from `explode` in `LATERAL VIEW`, which is a `Generate` operator running inside the left row's task with no join at all.

> **Interview:** "Two tables both have a column called `id`. After the join `select('id')` fails. Why, and how do you fix it?" A strong answer: *Joining on an expression keeps both columns, so the name is ambiguous. Either join on the name or a list of names, which keeps one copy and is only valid for equality on same-named columns, or alias the DataFrames and select `a.id` explicitly. For a self join I always alias, because Spark has to re-id one side and DataFrame column references can bind to the wrong side otherwise. I would also select an explicit column list after the join, so schema drift on either side does not silently change the output.*
:::

::: check
?? What is the difference between `a.join(b, "uid")` and `a.join(b, a.uid == b.uid)` in the output schema?
The name form keeps one `uid` column. The expression form keeps two columns named `uid`, which makes later references ambiguous.

?? What does a lateral subquery let you do that a normal join does not?
Reference columns of the current left row inside the right-hand subquery, for example the top order per user with `ORDER BY ... LIMIT 1`, without a window function.

?? What does `LATERAL VIEW OUTER explode(arr)` do differently from `LATERAL VIEW explode(arr)`?
It keeps rows whose array is empty or null, emitting a null for the exploded value; the plain form drops those rows.
:::

::: resources
- Docs: [Lateral subquery](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-lateral-subquery.html) · correlated right-hand side, with examples
- Docs: [LATERAL VIEW](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-lateral-view.html) · generators such as `explode`, and the `OUTER` variant
- Docs: [Spark SQL guide: Join strategy and tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · how the planner picks join algorithms
- Repo: [Analyzer.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/analysis/Analyzer.scala) · attribute resolution and `DeduplicateRelations`
:::

## Beyond equality: range and point-in-time joins

Everything so far matched keys with `=`. Many real questions are not equalities: "which price was in force when this trade happened", "which session does this click fall in", "which rows are within 5 minutes of each other". They are expressed as inequalities, and for an engine built on hashing and sorting by key, an inequality is a different and much more expensive problem. This group shows why, and the two ways out.

### Non-equi, range and ASOF joins

::: plain
Matching names on two lists is quick: sort both and walk down them together. Matching "every meeting that overlaps with a holiday" is not, because there is no single order that puts the answers next to each other, so you end up comparing every meeting with every holiday. The way out is to split the calendar into months first and compare only within a month, or, for "the latest price before this moment", to sort by time and walk both lists together once.
:::

Spark's fast join algorithms need an **equality on a key** so that rows that can match land together. A hash join looks a key up in a table. A sort-merge join sorts both sides by key and merges them. A shuffle co-locates equal keys in the same partition. A condition like `a.t >= b.start AND a.t < b.end` has no such key: any left row could match any right row, so Spark cannot partition the work and falls back to comparing pairs.

| Condition shape | Strategy Spark picks | Cost |
|---|---|---|
| Equality on some column(s), plus any extra condition | Broadcast hash, sort-merge or shuffled hash on the equality; the extra condition is evaluated on candidate pairs | Normal join cost |
| Only inequalities, one side small enough to broadcast | `BroadcastNestedLoopJoin` | Rows(L) x Rows(R) comparisons, no shuffle |
| Only inequalities, neither side broadcastable | `CartesianProduct` (inner joins) | Rows(L) x Rows(R) comparisons plus a shuffle |
| Outer join, only inequalities, large sides | `BroadcastNestedLoopJoin` as a last resort | Can run out of memory on the broadcast side |

The scale makes the problem obvious: a million events against a million intervals is 10^12 comparisons. On 4.3.0 a range condition `a >= b AND a < b + 3` over two `spark.range(1000)` tables planned as `BroadcastNestedLoopJoin BuildRight, Inner`, which is fine for 1,000 rows and fatal at a billion.

**Fix 1: add an equality bucket.** Give both sides a coarse key that every matching pair must share, join on that key plus the real range condition, and let the range condition filter the candidates inside each bucket.

- For "event within 5 minutes of another" use a time bucket of 5 minutes. An event near a bucket edge can match rows in the neighbouring bucket, so emit each row into its own bucket and the previous one (an array of two bucket ids, then `explode`) on one side only.
- For "which interval contains this timestamp", explode each interval into every bucket it overlaps (a one-hour bucket and a three-hour interval gives three rows), join the points on their single bucket, apply the real `start <= t < end` condition, and deduplicate if an interval can be matched via several buckets.
- Pick a bucket size close to the typical interval length. Too small makes long intervals explode into many rows; too large leaves big buckets that are still nested loops.

[[fig:joins_asof]]

**Fix 2: ASOF JOIN.** The most common range join is "for each event on the left, the latest row on the right at or before its time". Spark 4.3 adds this as SQL syntax, gated by `spark.sql.join.asofJoin.enabled` (default `false`; without it the parser reports `UNSUPPORTED_FEATURE.ASOF_JOIN`). With the flag on, it is planned as a `SortMergeAsOfJoin`:

```sql
SET spark.sql.join.asofJoin.enabled = true;
SELECT tr.t, q.qt, q.p
FROM tr LEFT ASOF JOIN q MATCH_CONDITION (tr.t >= q.qt) ON tr.s = q.s;
-- t=0: NULL (no earlier quote), t=5: quote t=1, t=12: quote t=10
```

`ON` gives the equality key (here the symbol), `MATCH_CONDITION` gives the ordering column and direction, and `LEFT ASOF JOIN` keeps left rows with no earlier match, padded with nulls; plain `ASOF JOIN` drops them. The result has at most one match per left row, so it can never multiply rows the way a range join does. Output above was run on PySpark 4.3.0.

> **Pitfall:** On Spark versions before 4.3, or with the flag off, the same query fails with a parse error, so do not assume `ASOF` exists in a shared cluster you do not control. Check `spark.version` and set the flag per session. This syntax was tested with `>=` in the match condition and the `LEFT` and plain forms; a `TOLERANCE` clause was not accepted by the 4.3.0 parser, so apply a maximum age as a filter on the result (`WHERE tr.t - q.qt <= 3` after an inner ASOF join is equivalent, because if the nearest earlier quote is too old, every other one is too).

> **Tip:** Before 4.3, the common workaround was to `union` both sides tagged by origin, order by time within each key, and carry the last seen right value forward with `last(value, ignorenulls=True)` over a window, then keep only the original left rows. That is also a single sort per key, so the cost is similar; ASOF is mainly clearer and lets the planner see the intent.

::: deeper
**Why nested loops are the fallback.** Spark's `JoinSelection` strategy first looks for equi-join keys (`ExtractEquiJoinKeys`). If it finds none, it tries `BroadcastNestedLoopJoinExec` when a side is small enough or hinted, then `CartesianProductExec` for inner-like joins, and finally `BroadcastNestedLoopJoinExec` again by broadcasting the smaller side regardless of size. That last step is how a range join on two large tables ends in an out-of-memory error on the driver or executors during broadcast, rather than in a graceful slow run. `spark.sql.autoBroadcastJoinThreshold` (default 10 MB) does not guard that last resort.

**Compound conditions.** When there *is* an equality key, `JoinSelection` uses it to partition and sort, and keeps the remaining predicate as the join's `condition` (visible in the plan as the join's extra filter). That is how `a.k = b.k AND a.t BETWEEN b.s AND b.e` stays efficient: only rows with equal `k` are compared. If `k` is heavily skewed, the nested comparison inside the hot key is quadratic, which is the situation the salting and skew-handling topics in [Data skew: detection and fixes](#skew) address.

**ASOF planning.** The logical plan carries a join type with a match condition; the physical operator sorts each side by the equality keys and then the ordering column and merges, remembering for each left row the latest right row seen so far. The explain output `SortMergeAsOfJoin [s], [s], [t], [qt], (t >= qt), (t - qt), Inner` shows the key columns, ordering columns, the condition and a distance expression. Because it is a sort-merge, it needs a shuffle by the equality key, and a hot key is a straggler as in any other sort-merge join. Do not rely on a specific tie-break rule when two right rows have the same timestamp; make the ordering unique if the result must be deterministic.

**Interval join libraries.** Range joins appear in genomics and geospatial work, where dedicated libraries (for example Databricks' range join optimization, or Apache Sedona for spatial joins) add interval-tree or spatial-index strategies on top of Spark. For ordinary data engineering, the bucketed equality join is the portable solution.

> **Interview:** "How would you join 2 billion trades to the price in force at the time of each trade?" A strong answer: *A plain `trade.t BETWEEN price.start AND price.end` has no equality key, so Spark would plan a nested loop or Cartesian product, which is quadratic. If I have Spark 4.3, I use `LEFT ASOF JOIN` with the symbol in `ON` and the time in `MATCH_CONDITION`: one shuffle by symbol, a sort by time and a merge, with at most one match per trade. On older versions I join on symbol plus a time bucket, or union the two tables, sort within symbol and forward-fill the price with `last(..., ignorenulls=True)` over a window. I would check the plan for `SortMergeAsOfJoin` or a sort-merge on the symbol, watch for a hot symbol in the stage's task-time distribution, and add a maximum age filter so stale prices become nulls instead of wrong answers.*
:::

::: check
?? Why can Spark not hash-partition a join whose only condition is `a.t >= b.start AND a.t < b.end`?
Hash partitioning needs equal keys to land in the same partition, and a range has no such key: any left row can match any right row, so Spark falls back to comparing pairs with a nested loop or Cartesian product.

?? What does `LEFT ASOF JOIN ... MATCH_CONDITION (l.t >= r.t) ON l.k = r.k` return for a left row earlier than every right row?
The left row with null right columns. At most one right row matches each left row, the latest one with `r.t <= l.t` for the same key.

?? You must join events to intervals and cannot use ASOF. Outline the bucketing approach.
Choose a bucket size near the interval length, explode each interval into every bucket it overlaps, give each event its own bucket, join on bucket plus the true range condition, then deduplicate if an interval can appear through more than one bucket.
:::

::: resources
- Docs: [JOIN (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-join.html) · the `ASOF` syntax is listed with the other join forms
- Docs: [ASOF JOIN](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-asof-join.html) · `MATCH_CONDITION`, the `LEFT` form and the `spark.sql.join.asofJoin.enabled` gate
- Docs: [Spark 4.x migration and release notes](https://spark.apache.org/releases/) · confirm what each release adds before relying on a feature
- Repo: [SparkStrategies.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/SparkStrategies.scala) · `JoinSelection`: how equi-joins and nested loops are chosen
- Docs: [Window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · `last(..., ignorenulls)` for the forward-fill workaround
- Docs: [The Internals of Spark SQL: JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the decision order, step by step
:::

## Silent failures and strategy hints

A join that errors is cheap: you see it and fix it. The expensive joins are those that run to completion and return a plausible, wrong or enormous result. This group lists the ways that happens and the tools you have to detect it, and then covers the hints that let you override the planner when you know something it does not.

### Pitfalls: duplicates, nulls and key types

::: plain
Imagine matching customers to their phone numbers. If one customer has three numbers, they appear three times; if two customers share a household phone with three family members each, you get nine rows for that one number. If a customer has no number written down, they are left out. And if one list writes numbers as text with leading zeros and another as plain digits, they might not line up, or they might line up in a way you did not intend.
:::

[[fig:joins_traps]]

**Duplicate keys multiply rows.** If key `k` appears `m` times on the left and `n` times on the right, an inner join emits `m x n` rows for it. A one-to-many join is fine; a many-to-many join is almost always a bug (a dimension table with two current rows per key, a dedup step that was skipped, a fan-out through two joins in a row). The output can be orders of magnitude larger than either input, and a single hot key can make one task emit most of the rows. Defences, in order of cost:

1. Check uniqueness of the side you expect to be unique before joining: `df.groupBy("k").count().filter("count > 1")`, or compare `count()` with `countDistinct("k")`.
2. After a left join to a dimension table, assert the row count equals the left row count. This is the single most effective data quality check on a join.
3. Deduplicate or aggregate one side first (`dropDuplicates(["k"])`, a window with `row_number() = 1`, or a `groupBy`), choosing the surviving row on purpose.
4. In the SQL tab of the Spark UI, a join node whose "number of output rows" is far above both inputs is the signature.

**Null keys never match.** `NULL = NULL` is unknown, so null-keyed rows are dropped from inner joins and null-padded in outer joins. This is correct SQL but it surprises people when a missing id means "unknown customer" and the rows silently vanish from a report. Decide explicitly: filter nulls out and count them, map null to a sentinel such as `-1` for a known "unknown" dimension row, or use `eqNullSafe`. Under a shuffle, all null keys also land in one partition, because their hash is the same; for an inner join Spark removes them first with an inferred `isnotnull` filter, but for an outer join over the preserved side it cannot, so a mostly-null key column makes one task slow.

**Type mismatches rewrite the join key.** Joining a `STRING` column to an `INT` column makes Spark insert implicit casts. On 4.3.0 the plan for `s.id` (string) against `n.id` (int) showed a sort-merge join on `cast(id as bigint)` for both sides, the exchange also on the cast, so the string `'007'` matched the integer 7:

```text
SortMergeJoin [cast(id#87 as bigint)], [cast(id#89 as bigint)], Inner
  Exchange hashpartitioning(cast(id#87 as bigint), 4)
```

Three things follow from a cast on a join key. First, the *meaning* of equality changes: `'007'`, `'7'` and `' 7'` may all become 7. Second, **ANSI mode** (default `true` in Spark 4.0 and later) makes invalid strings an error instead of a null: with a value `'abc'` in the string column the job failed with `CAST_INVALID_INPUT` inside the shuffle write, whereas with `spark.sql.ansi.enabled=false` it returned only the `'007'` row and silently turned `'abc'` into null. Third, a cast wrapped around a column can block predicate and partition pushdown, and prevent a bucketed or already-partitioned table from being reused, because the stored key type no longer matches the join key. Cast one side explicitly, to the *narrower stored type* where possible, and choose `try_cast` when bad values should become null on purpose.

> **Pitfall:** Joining on `decimal` against `double`, or `timestamp` against `string`, also casts, and comparing floating-point keys is rarely exact. Join on integer ids or normalized strings, not on computed doubles.

> **Pitfall:** A `join` with no condition, or one that refers only to columns of one side, is a Cartesian product. Spark 3.0 and later do not stop it (`spark.sql.crossJoin.enabled` is `true`). In a plan look for `CartesianProduct` and `BroadcastNestedLoopJoin`; write `crossJoin()` explicitly when you mean it, so a reviewer can tell.

> **Tip:** Before joining two large tables, count distinct keys on each side and measure the overlap (an inner join of the distinct keys). Zero overlap on the first test run usually means a type or format mismatch, not missing data.

::: deeper
**Where the casts come from.** Type coercion is done in the analyzer. In ANSI mode (`spark.sql.ansi.enabled=true`, default in 4.x) the rules are stricter: implicit casts between string and numeric types are allowed in comparisons but must succeed, which is why `'abc'` fails at runtime. In non-ANSI mode, `TypeCoercion` rules apply and failing casts yield null. The cast is a plain `Cast` expression in the join keys; for sort-merge it is evaluated on both sides before the exchange, so a wrong type costs CPU on every row and every shuffled row is the wider cast type (bigint versus int).

**Detecting explosions at runtime.** The Spark UI's SQL tab shows per-operator metrics. For `SortMergeJoin` and `ShuffledHashJoin` look at "number of output rows" against the inputs; for `BroadcastHashJoin` the same. For a hot key, the stage's task summary shows one task with a much larger Shuffle Read and a long duration while the median is tiny, the standard skew signature. An explosion also shows in spill: a join task that spills many gigabytes to disk from a modest input is often a many-to-many key. Prevent it with the uniqueness check; mitigate it with the skew-handling tools in [Data skew: detection and fixes](#skew) and AQE's skew-join splitting ([Adaptive Query Execution (AQE)](#aqe)), which splits large *partitions* of a shuffle but cannot fix a many-to-many join that is genuinely too large.

**Lineage of the DataFrame reference bug.** In `df.join(df.filter(...), df.k == df.k)` both sides share attribute ids and Spark may treat the condition as `k = k`, true for every non-null row. In recent Spark versions the analyzer detects some trivially true self-join conditions and fails the query with a message about ambiguous self-join, controlled by `spark.sql.analyzer.failAmbiguousSelfJoin`. Treat that error as a prompt to alias, not to disable the check.

> **Interview:** "A pipeline joins orders to customers and row counts went up 30 percent after a deploy. How do you debug it?" A strong answer: *A left join should preserve the left row count, so a rise means duplicate keys on the right side, a many-to-one that became many-to-many. I would group the customer table by key and count, find the duplicated keys, and check what changed upstream: a new current-row flag in a slowly changing dimension, a dedup step that was dropped, or a type or normalization change that made two keys equal. In the SQL tab the join node's output rows would be above its left input. The fix is to deduplicate with a deterministic rule such as the latest `updated_at`, and to add a row-count assertion after the join so it fails loudly next time.*
:::

::: check
?? Left table has key 7 on 1,000 rows and right table has key 7 on 1,000 rows. How many rows does an inner join emit for key 7?
1,000,000, because each left row pairs with each right row. Deduplicate or aggregate one side first.

?? Why can a mostly-null key column make an outer join slow even though nulls cannot match?
All null keys hash to the same shuffle partition, so one task receives all of them, and for the preserved side of an outer join Spark must keep those rows rather than filtering them early.

?? You join a string id to an integer id. List two ways this can go wrong on Spark 4.x.
The cast changes equality (`'007'` matches 7), and with ANSI mode an invalid string fails the job with a cast error; the cast on the key can also block pushdown and reuse of existing partitioning.
:::

::: resources
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · implicit cast rules and runtime cast errors
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · how nulls behave in comparisons and joins
- Talk: [Optimizing Apache Spark SQL joins (Databricks)](https://www.databricks.com/session_na20/optimizing-apache-spark-sql-joins) · Data + AI Summit session page on join strategies; the page itself is a video embed
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · broadcast threshold and AQE settings that interact with join keys
:::

### Join hints and choosing a strategy

::: plain
Normally a GPS picks your route from its map. A hint is you saying "take the ring road", because you know the main road is closed. The GPS follows the suggestion if it can, and ignores it when it is impossible, such as a route through a river, without telling you loudly. So you check the route it actually chose.
:::

Spark chooses a physical join algorithm from the join type, the condition and size estimates; [Physical join strategies](#joinphys) covers the algorithms. **Hints** let you override that choice per join. There are four strategy families and several accepted spellings:

| Hint | Aliases | Asks for |
|---|---|---|
| `BROADCAST` | `BROADCASTJOIN`, `MAPJOIN` | Broadcast hash join (or broadcast nested loop) with the hinted side as the build side |
| `MERGE` | `SHUFFLE_MERGE`, `MERGEJOIN` | Sort-merge join |
| `SHUFFLE_HASH` | | Shuffled hash join, hinted side as the build side |
| `SHUFFLE_REPLICATE_NL` | | Shuffle-and-replicate nested loop (a Cartesian-style product), inner-like joins only |

If hints on both sides ask for different strategies, Spark prefers them in this order: `BROADCAST`, then `MERGE`, then `SHUFFLE_HASH`, then `SHUFFLE_REPLICATE_NL`. If both sides carry the same hint, Spark picks the build side from size estimates. In the DataFrame API there are two spellings of the broadcast hint, and they are equivalent: both attach a broadcast hint to the plan node of that DataFrame, and both produced an identical `BroadcastHashJoin` on 4.3.0.

```python
from pyspark.sql.functions import broadcast
orders.join(broadcast(users), "uid")         # same plan as the next line
orders.join(users.hint("broadcast"), "uid")  # hint() also takes "merge", "shuffle_hash", ...
spark.sql("SELECT /*+ MERGE(o, u) */ * FROM o JOIN u ON o.uid = u.uid")
```

In SQL the hint is a comment right after `SELECT`, and the arguments are table names or aliases. In a DataFrame the hint attaches to the DataFrame it is called on, so `a.hint("shuffle_hash").join(b, "k")` targets `a`; in the plan it asked for `ShuffledHashJoin ... BuildLeft`.

**When a hint is ignored.** A hint is a request, not an order, and when Spark cannot honour it the only trace is a WARN line in the driver log (`Hint ... is not supported in the query`), not an error. Typical cases: you cannot broadcast the preserved side of an outer join (hinting the left side of a left outer join was ignored on 4.3.0, and Spark broadcast the smaller right side by size instead); a full outer join cannot use a broadcast hash join; a broadcast table exceeds the 8 GB default limit (`spark.sql.maxBroadcastTableSize`, a setting since 4.1; earlier versions hard-code 8 GB), or does not fit in driver or executor memory; `SHUFFLE_REPLICATE_NL` does not apply to the join type; or a `MERGE` hint is used with a non-equi condition, where no sort-merge is possible. Always read `explain()` and confirm the operator.

**When to hint at all.** Statistics for tables read from files are often missing or wrong, particularly after a filter or join that the size estimator cannot follow. Typical cases where a hint pays off:

- A dimension table of 200 MB after filters is estimated at 5 GB, so Spark chooses sort-merge and shuffles a huge fact table. Hint `BROADCAST` (and check the driver and executor memory).
- A join that Spark broadcast because of an underestimate keeps timing out with `spark.sql.broadcastTimeout` (default 300 seconds) or running out of memory. Hint `MERGE`, or lower `spark.sql.autoBroadcastJoinThreshold` (default 10 MB; `-1` disables automatic broadcast).
- One side is much smaller than the other but too big to broadcast, and sorting the large side is wasteful: `SHUFFLE_HASH` skips the sort and builds a hash table per partition, at the cost of memory.

> **Pitfall:** A hint is baked into the query text. A broadcast hint on a table that was small at launch becomes a driver and executor memory problem when the table grows to several gigabytes. Prefer fixing statistics (`ANALYZE TABLE ... COMPUTE STATISTICS`) and letting AQE choose, and keep hints for cases where you have measured a bad plan.

> **Tip:** With AQE on (default), Spark can switch a sort-merge join to a broadcast join at runtime when a shuffle stage's real output is small, so a hint is often unnecessary for joins after a selective filter. If you want to keep a sort-merge plan, hint `MERGE` and confirm in the final plan that AQE did not change it.

::: deeper
**Internals.** `functions.broadcast` and `DataFrame.hint` both wrap the plan in an `UnresolvedHint`, which `ResolveHints` turns into `ResolvedHint(child, HintInfo(strategy = Some(BROADCAST)))`. When the optimizer builds the `Join`, hints from each side are copied onto it as `JoinHint(leftHint, rightHint)`. `JoinSelection` in `SparkStrategies.scala` then checks, in order, the hint-driven builders (broadcast, then sort-merge, then shuffled hash, then shuffle-replicate nested loop), and only when no hint applies uses size-driven rules: broadcast if the estimated side size is at or under `spark.sql.autoBroadcastJoinThreshold`, shuffled hash if `spark.sql.join.preferSortMergeJoin` is `false` and the build side is small enough, otherwise sort-merge. That ordering is the source of the priority list above.

**Statistics matter more than hints.** The size estimate comes from catalog statistics, file sizes (for file sources) or plan-level propagation through filters and projections, which is crude: a selective filter does not reduce the estimate unless column statistics and the cost-based optimizer are enabled. This is why the same query can broadcast in a test and shuffle in production. AQE re-plans with measured shuffle output sizes, which fixes most of it, and skew handling and coalescing are described in [Adaptive Query Execution (AQE)](#aqe).

**Broadcast failure modes.** The driver collects the build side and distributes it as a `Broadcast`; a build side that is large in memory but small on disk (compressed Parquet) is the common surprise, as are wide or string-heavy tables. Symptoms: driver OutOfMemoryError, a task timeout waiting for the broadcast (`broadcastTimeout`), or the 8 GB error. Mitigations are a smaller build side (project only the needed columns before the join), a higher driver memory, or switching strategy. If a shuffled hash build side does not fit in memory per partition, tasks fail or spill, so size the partition count first.

> **Interview:** "A join is slow and the plan shows `SortMergeJoin` with a big shuffle. A colleague wants to add a broadcast hint. What do you check?" A strong answer: *First the size of the small side after filters and projection, in memory rather than on disk, and the driver and executor memory available for the broadcast. Then why Spark did not broadcast it: stale or missing statistics, or an estimate that does not account for the filter. If AQE is on I check whether the final plan already switched to broadcast at runtime. If the table is genuinely small and stable I add the hint and verify the plan, otherwise I fix the statistics so the choice stays correct as data grows. I would also check the join type: a hint on the preserved side of an outer join is silently ignored.*
:::

::: check
?? What is the difference between `broadcast(df)` and `df.hint("broadcast")`?
None: both attach the same broadcast hint to the DataFrame's plan, and `hint()` additionally accepts the other strategy names.

?? Name two reasons a broadcast hint can be ignored.
The hinted side is the preserved side of an outer join (or the join is full outer), or the table is larger than the 8 GB default broadcast limit; the join type must also allow the strategy.

?? Two sides carry different hints, `MERGE` on one and `BROADCAST` on the other. Which wins?
`BROADCAST`: the preference order is broadcast, then merge, then shuffle hash, then shuffle replicate nested loop.
:::

::: resources
- Docs: [Join strategy hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · every hint name, alias and the priority rules
- Docs: [Performance tuning: join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints-for-sql-queries) · hints and the configs they interact with
- Docs: [The Internals of Spark SQL: JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the order of strategy selection
- Repo: [SparkStrategies.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/SparkStrategies.scala) · `JoinSelection` source
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Keep only left rows that have a match | `left_semi` (never duplicates left rows) |
| Keep only left rows with no match | `left_anti` or `NOT EXISTS`; avoid `NOT IN` when nulls are possible |
| Outer join then `WHERE` on right column | Becomes inner; filter in `ON` instead |
| Joined on an expression, column is ambiguous | Alias both sides, or join on the name or list of names |
| Self join | Alias both sides and use `col("a.x")` |
| Null should match null | `eqNullSafe` or `<=>` |
| Null keys in inner and outer joins | Never match; dropped or null-padded |
| Row count rose after a left join | Duplicate keys on the right; check uniqueness, dedupe |
| Join with no condition | `CartesianProduct`; `spark.sql.crossJoin.enabled` is `true` since 3.0 |
| Range or inequality join, no equality key | Nested loop, quadratic; add a bucket key |
| Latest right row at or before a time | `ASOF JOIN` (4.3, `spark.sql.join.asofJoin.enabled`), else union and `last(ignorenulls)` |
| String key joined to integer key | Both cast to bigint; ANSI mode fails on bad strings |
| Force a broadcast | `broadcast(df)` or `df.hint("broadcast")` or `/*+ BROADCAST(t) */` |
| Hint priority | `BROADCAST`, `MERGE`, `SHUFFLE_HASH`, `SHUFFLE_REPLICATE_NL` |
| Hint on the preserved side of an outer join | Ignored; check `explain()` |
| Automatic broadcast threshold | `spark.sql.autoBroadcastJoinThreshold`, 10 MB by default |

### Practice

::: try
Using `users(uid, name)` and `orders(oid, uid, amt)` with the three-row sample, write the DataFrame code and SQL for "users who never ordered", and show why `NOT IN` fails if `orders.uid` contains a null.
:::

?? A solution to 1
Use an anti join or `NOT EXISTS`:

```python
users.join(orders, "uid", "left_anti")
spark.sql("SELECT name FROM u WHERE NOT EXISTS (SELECT 1 FROM o WHERE o.uid = u.uid)")
```

With a null in `orders.uid`, `uid NOT IN (SELECT uid FROM o)` evaluates to unknown for every user not matched, so zero rows come back; the two forms above still return Ben and Chen.

::: try
After a deploy, a left join of `events` (10 million rows) to `customers` outputs 13 million rows. Write the diagnostic query and the fix.
:::

?? A solution to 2
A left join preserves the left count unless the right key is duplicated. Find duplicates and keep one row per key deterministically:

```python
customers.groupBy("cid").count().filter("count > 1").show()
from pyspark.sql import Window, functions as F
w = Window.partitionBy("cid").orderBy(F.col("updated_at").desc())
latest = customers.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
events.join(latest, "cid", "left")
```

Then assert `joined.count() == events.count()` in the pipeline.

::: try
Predict the output of `users.join(orders, users.uid == orders.uid).select("uid")` and fix it two ways.
:::

?? Answer to 3
It fails with `AMBIGUOUS_REFERENCE`, because the expression join keeps two `uid` columns. Fix: join on the name (`users.join(orders, "uid")`) or alias and select `u.uid`.

::: try
Trades (`sym`, `t`, `qty`) must be priced with the latest quote (`sym`, `qt`, `p`) at or before each trade, only if the quote is at most 60 seconds old. Write it for Spark 4.3 and say how you would do it on 4.2.
:::

?? A solution to 4
On 4.3, with `spark.sql.join.asofJoin.enabled=true`:

```sql
SELECT tr.sym, tr.t, q.p
FROM tr ASOF JOIN q MATCH_CONDITION (tr.t >= q.qt) ON tr.sym = q.sym
WHERE tr.t - q.qt <= 60
```

An inner ASOF join drops trades with no earlier quote and the age filter drops stale ones (if the latest quote is too old, no earlier one is newer). On older versions, `union` both tables tagged by origin, window by `sym` ordered by time, carry the price forward with `last(p, ignorenulls=True)`, compute the quote age the same way, keep trade rows only, and filter on age.

### What comes next

You can now state precisely what a join returns and how to write it safely. The next section, [Aggregations and window functions](#agg), covers the other half of most analytical queries: `groupBy`, partial aggregation, window frames and ranking. Joins and aggregations together are where almost all shuffles come from, so the rest of the course on shuffles, skew and physical join strategies builds on both.
