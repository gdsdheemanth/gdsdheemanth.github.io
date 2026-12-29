This section is for engineers who can already write Spark SQL and DataFrame code and now face the coding round: a small schema on a shared screen, a question in two sentences, thirty to forty-five minutes, and follow-ups about nulls, ties and cost. It assumes the sections that teach the building blocks: [Aggregations and window functions](#agg) for frames and ranking functions, [Joins](#joins) for anti and semi joins, [Event time, windows and watermarks](#eventtime) and [Stateful processing](#stateful) for the streaming patterns, and [Predict jobs, stages, tasks and plans](#predict) for reading plans. The section after this one, [Data system design](#design), uses the same vocabulary at a larger scale.

**What you will be able to do afterwards**

- Run a coding round in a fixed order: restate, sketch, pick the pattern, write, test edge cases aloud, discuss cost.
- Solve top-N per group, second highest, latest record per key and deduplication with the right ranking function and a deterministic tiebreaker.
- Write running totals, moving averages, month-over-month growth and sliding-window counts, and say when a row frame is wrong and a range frame is right.
- Solve sessionization, consecutive-day streaks, interval overlaps and ordered funnels with `lag`, cumulative sums and conditional aggregation.
- Build an SCD Type 2 dimension, pivot and unpivot, anti-join "never" questions, and a salted join.
- Deduplicate a stream with a watermark and compute windowed counts that handle late data.
- State for each solution how many shuffles it costs and where it can skew.

**The mental model.** Nearly every coding question is one of about ten patterns wearing a business costume. The pattern is chosen by a few words in the question: "top", "latest", "running", "consecutive", "never", "history", "per window". Once the pattern is named, the solution is a template with two or three decisions: the partition key, the ordering with its tiebreaker, and the frame or the join type. The interviewer then probes the decisions: what happens on a tie, on a null, on a missing day, on a skewed key. A candidate who names the pattern, writes the template and volunteers those probes before being asked is scored as senior.

[[fig:coding_method]]

Every program below was run on PySpark 4.3.0 in `local[4]` mode on a tiny dataset, and the printed output is what it produced. Dataset sizes in the examples are deliberately three to eight rows, because that is what you will sketch on a whiteboard. Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Rounds and ranking

The first group covers the format of the round and the most frequent family of questions, those answered by ranking rows inside a group. If you only have an hour, this group gives the best return: roughly half of all data-engineering coding questions are a ranking window in disguise.

### How coding rounds work

::: plain
A coding round is a driving test, not a speed race. The examiner watches whether you check the mirrors (clarify the data), signal (say what you will do), and handle the unexpected junction (nulls, ties, skew). A correct query written in silence scores lower than a nearly correct query written while explaining each decision.
:::

**The format.** The usual shape is one or two problems per round, each given as a table or two with column names and a sentence or two of business context. You choose SQL or PySpark, or the interviewer names one. The first problem is usually a ranking or aggregation question; the second adds an ordering twist (sessions, streaks, previous row). The last ten minutes are a follow-up: "now the table has ten billion rows", "now it is a stream", "now a user can have two events at the same millisecond". Online platforms such as [StrataScratch](https://www.stratascratch.com/), [DataLemur](https://datalemur.com/) and [LeetCode Top SQL 50](https://leetcode.com/studyplan/top-sql-50/) mirror this format, which makes them good drill material; the patterns in this section cover the questions that recur there.

**The method.** Six steps, in this order, every time.

| Step | What you do | What it prevents |
|---|---|---|
| 1. Restate | Say the grain of each input table ("one row per order line"), what one output row means, how ties, nulls and duplicates are treated, the time zone for dates | Solving a different problem, wrong grain after a join |
| 2. Sketch | Write three or four input rows and the expected output rows | Off-by-one frames, wrong tie behaviour |
| 3. Choose the pattern | Name it: rank-and-filter, lag, cumulative sum, anti join, conditional aggregation, explode | Starting to type without a plan |
| 4. Write | Build in named steps (CTEs or intermediate DataFrames), one idea per step | Unreadable nested queries that cannot be debugged live |
| 5. Edge cases | Run the sketch mentally on empty input, null keys, ties, a single-row group, duplicate rows | The classic follow-up that breaks the answer |
| 6. Cost | Count shuffles, name the skew risk, check whether a window has a `partitionBy` | The "now it is a billion rows" follow-up |

**Choosing between SQL and DataFrame API.** Both compile to the same Catalyst plan, so the choice is about clarity. SQL is shorter for windows and CTEs; the DataFrame API is better when the column list is programmatic (a pivot over a list, a funnel over a list of steps). Say that in one sentence and move on. If the interviewer asks for both, write SQL first, then translate: window functions map one to one (`row_number() over (partition by a order by b)` is `F.row_number().over(Window.partitionBy("a").orderBy("b"))`). See [Aggregations and window functions](#agg) for the full function list.

**The cost conversation.** A window function with a `partitionBy` costs one shuffle (an Exchange hash-partitioned on the partition keys) and one sort inside each partition. A window with no `partitionBy` moves every row to a single task; Spark logs a warning about it, and on large data it is the first thing an interviewer checks. A `groupBy` costs one shuffle, reduced by partial aggregation on the map side. A self-join of a large table costs two shuffles unless one side is small enough to broadcast. Stating "one Exchange on `user_id`, then a sort per partition, no skew unless one user dominates" is a complete cost answer for most window problems. Reading the physical plan to confirm is covered in [Predict jobs, stages, tasks and plans](#predict).

> **Tip:** Name intermediate results as you type (`daily`, `ranked`, `flagged`). If an edge case breaks the answer, you can point at the one step that needs to change instead of rewriting everything.

> **Pitfall:** Starting from the first row of the example and coding to make that row pass. A sketch with only happy-path rows hides the tie, the null and the missing day. Add one deliberately nasty row before you write.

::: deeper
**Determinism is part of correctness.** `row_number()` over an ordering with ties picks an arbitrary row, and the arbitrary choice can differ between runs because the sort inside a partition is not stable with respect to input order after a shuffle. Always add a unique last column to the `ORDER BY`. The same applies to `first()` and `last()` aggregates, which depend on row order and are only deterministic after an explicit sort; prefer `min_by` and `max_by`, which state the ordering inside the call.

**Null semantics to say aloud.** `NULL = NULL` is not true, so a join on a null key never matches (see [Joins](#joins)); `NOT IN` against a set containing a null returns no rows; `count(col)` ignores nulls while `count(*)` does not; window `ORDER BY` puts nulls first for ascending order by default in Spark. These four facts cover most null follow-ups.

> **Interview:** "How do you approach a SQL coding question you have not seen?" Model answer: "I restate the grain and what one output row means, then draw three or four input rows and the expected output including one tie or null. I name the pattern, such as ranking within a group or a gaps-and-islands, and write it in named steps. Then I walk the sketch through the code, say what happens on empty input, ties and nulls, and finish by saying how many shuffles it costs and where it could skew." The signal is that the order is deliberate and the edge cases come before the interviewer asks.
:::

::: check
?? Why sketch input and output rows before writing code?
It fixes the grain and the tie, null and missing-day behaviour, and gives a test case to walk the code through. Most wrong answers come from solving the happy path only.

?? What does a window with no `partitionBy` do on large data?
All rows move to a single partition and one task sorts and evaluates them, so it is slow and can run out of memory. State it as the first cost risk.

?? Why add a unique column at the end of every window `ORDER BY`?
Ties otherwise leave the result arbitrary and possibly different between runs. A unique tiebreaker makes the answer deterministic.
:::

::: resources
- Course: [StrataScratch](https://www.stratascratch.com/) · company-tagged problems
- Course: [DataLemur](https://datalemur.com/) · FAANG SQL
- Course: [LeetCode Top SQL 50](https://leetcode.com/studyplan/top-sql-50/) · a compact set covering joins, windows and aggregation
- Docs: [Spark SQL window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · frames, ranking and analytic functions
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · comparison, `IN` and join behaviour with nulls
:::

### Top N per group, second highest and latest record

::: plain
Imagine a school with several classes, and the teacher wants the three best scores in each class, or the most recent homework each pupil handed in. You cannot sort the whole school once and cut; you have to sort inside each class and keep the first few. That is a ranking window: number the rows inside each group, then keep the small numbers.
:::

**The problem as asked.** "For each category, return the top 3 products by revenue." "Return the second highest salary in each department." "For each customer, return their latest record." These three are the same template: **aggregate if needed, number rows inside a partition, keep rows whose number meets a condition.**

**The template.** Three decisions:

1. The **partition key**: the group ("category", "department", "customer").
2. The **ordering**: what "top" or "latest" means, followed by a unique tiebreaker.
3. The **ranking function**, chosen by the tie rule the question implies.

| Function | Ties get | Gaps after ties | Use when |
|---|---|---|---|
| `row_number()` | different numbers (arbitrary unless tiebroken) | none | exactly N rows per group, or exactly one latest row |
| `rank()` | same number | yes (1, 1, 3) | "position in a competition" semantics |
| `dense_rank()` | same number | no (1, 1, 2) | "top N distinct values", second highest salary |

On a tiny table with revenue per product (toys: p1 70, p2 50, p3 30, p4 10; food: p5 40, p6 5), the top two per category by `dense_rank` is:

```python
rev = sales.groupBy("category", "product_id").agg(F.sum("amount").alias("revenue"))
w = W.partitionBy("category").orderBy(F.desc("revenue"))
top = rev.withColumn("r", F.dense_rank().over(w)).filter("r <= 2")
# toys: p1 (70, r=1), p2 (50, r=2)   food: p5 (40, r=1), p6 (5, r=2)
```

The SQL equivalent uses a subquery, because a window function cannot appear in `WHERE`. Spark 4.3.0 also accepts the `QUALIFY` clause, which filters on a window function directly:

```sql
SELECT * FROM rev
QUALIFY dense_rank() OVER (PARTITION BY category ORDER BY revenue DESC) <= 2
```

**Latest record per key.** Same template with `row_number()` and a descending timestamp. The tiebreaker matters here because two changes with the same timestamp are common in event data. On a table where customer 1 has two changes at exactly `2024-01-02 09:00:00` (change ids 2 and 3), ordering by `ts desc, change_id desc` returns the row with id 3 every time:

```python
w = W.partitionBy("cust").orderBy(F.desc("ts"), F.desc("change_id"))
latest = ch.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
```

A shorter alternative for "the value at the latest timestamp" is an aggregate: `F.max_by("val", "ts")` (SQL `max_by(val, ts)`). It needs no window, so it runs as a hash aggregate with map-side partial aggregation, which shuffles less data than a window. Its limit: it returns one column per call and has no tiebreak parameter, so for ties you order by a struct, `F.max_by("val", F.struct("ts", "change_id"))`.

**Second highest per department.** Use `dense_rank()` and filter `= 2`. With `row_number` a department with two equal top salaries would return a top salary as its "second". On the sample data (dept a: 10, 20, 30, 40; dept b: 5, 5, 9), the filter returns salary 30 for a and salary 5 twice for b, because both rows tie at rank 2. Say aloud that you would apply `distinct` if the question wants the salary value once, and that a department with a single salary value returns nothing.

**Cost.** Both the ranking window and the latest-record window cost one Exchange hash-partitioned on the partition key, followed by a sort by the order columns inside each partition. If the question aggregates first (top products by revenue), there is a first Exchange for the `groupBy` and a second for the window. The second Exchange cannot be reused, because rows hashed on (category, product) are not grouped by category alone. Skew appears when one category or customer holds most rows: that one task sorts everything.

> **Pitfall:** Using `LIMIT 3` after an `ORDER BY` returns three rows in total, not three per group. A "per group" question always needs a window or a lateral join, never a plain limit.

> **Tip:** For "top N" on data where N is small and the group is huge, say you would pre-filter. For example, take each partition's local top N first (a window or `groupBy` on a salted key), then rank the survivors. This cuts the shuffled data from every row to N rows per group per task.

::: deeper
**The `WindowGroupLimit` optimisation.** For a plan of the shape `Filter(rank <= N) over Window(rank)`, Catalyst's `InferWindowGroupLimit` rule inserts a `WindowGroupLimit` node on each side of the shuffle: a local one before the Exchange and a final one after. The local one discards rows that cannot reach the top N within their own input partition, so the Exchange moves far fewer rows. It applies to `rank`, `dense_rank` and `row_number` filtered with `<`, `<=` or `=`. It is controlled by `spark.sql.optimizer.windowGroupLimitThreshold` (an internal setting, default 1000: it is skipped if N exceeds that, and -1 disables the rule). You see it in `explain()` as `WindowGroupLimit [category], [revenue DESC], dense_rank(revenue), 2, Partial` and a `Final` twin after the Exchange. This is a concrete answer to "how would Spark process top-N per group over a billion rows?".

**Choosing between window and `max_by`.** `max_by` and `min_by` are the cheapest way to pick one row per key because the aggregate buffer holds one value pair per key per task and partial aggregation shrinks the shuffle to one row per key per map task. A window shuffles every row. When you need several columns from the latest row, `max_by` over a struct of the columns works and stays an aggregate: `F.max_by(F.struct("val", "city"), "ts")`, then expand with `select("latest.*")`.

**Ties and `NULL` ordering.** Descending order puts nulls last by default in Spark and ascending puts them first, so `ORDER BY revenue DESC` ranks a null revenue below real values, while `ORDER BY ts ASC` ranks a null timestamp first. Use `desc_nulls_last` or `asc_nulls_last` when the question treats missing values as worst.

**Median per group.** A median is a ranking problem in disguise, but Spark has direct functions: `F.median("sal")` (exact, buffers the group's values) and `F.percentile_approx("sal", 0.5)` (a sketch with bounded memory and an accuracy parameter, default 10000). On departments a (10, 20, 30, 40) and b (5, 5, 9), `median` returns 25.0 and 5.0, while `percentile_approx` returns 20 and 5: the approximate function returns an actual element of the data, not an interpolated value. At scale prefer the approximate one and say so.

> **Interview:** "Return the top 3 products per category, and tell me what changes with a billion rows." Model answer: "Aggregate to revenue per product, then `dense_rank` over category ordered by revenue descending with product id as tiebreaker, and keep rank at most 3. That is two Exchanges, one for the group-by and one for the window. With a billion rows the aggregation is cheap because of partial aggregation; the window shuffles only the aggregated rows, and Spark adds a partial group limit before the shuffle so each partition forwards at most three rows per category. The risk is one category dominating a partition; I would check the distribution and, if needed, salt the category for a first local top-N and rank the survivors."
:::

::: check
?? Which ranking function answers "second highest salary" when two people tie for the highest?
`dense_rank`: it gives the tied top salaries rank 1 and the next distinct value rank 2. `row_number` would call the second tied top salary "second", and `rank` would skip rank 2.

?? How do you pick the latest row per key without a window?
Use `max_by(value, ts)` as an aggregate, ordering by a struct such as `(ts, change_id)` to break ties. It uses map-side partial aggregation, so it shuffles less than a window.

?? Why can `ORDER BY ... LIMIT 3` not answer a top 3 per category question?
It limits the whole result, not each group. Per-group limits need a ranking window or a lateral join.
:::

::: resources
- Docs: [Spark SQL window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · ranking functions and frames
- Docs: [Window API in PySpark](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/window.html) · `partitionBy`, `orderBy`, `rowsBetween`, `rangeBetween`
- Docs: [QUALIFY clause](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-qualify.html) · filtering on window functions directly
- Repo: [InferWindowGroupLimit rule](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/InferWindowGroupLimit.scala) · the optimizer rule behind the partial and final group limit
- Course: [LeetCode Top SQL 50](https://leetcode.com/studyplan/top-sql-50/) · second highest salary and department top-three style problems
:::

## Order-based patterns

The second group is about rows that only make sense relative to their neighbours: the previous event, the running sum, the rows within the last seven days. Every solution here is built from the same three window ingredients: a partition key, an order, and a frame. The interviewer probes the frame.

### Running totals, moving averages and sliding windows

::: plain
A bank statement shows a running balance: after each transaction, everything so far. A seven-day average is a sliding magnifying glass that moves along the statement and always looks at the same width of calendar. If a day is missing, the glass should still be seven days wide, not seven entries wide.
:::

**The problems as asked.** "Running total of spend per user." "Seven-day moving average of daily spend per user." "Month-over-month growth per product." "For each event, how many events did the same user have in the previous hour?" All four are an aggregate or `lag` over an ordered frame inside a partition.

**Frames in one table.** A window frame says which rows around the current row feed the function. Spark has two kinds:

| Frame | Boundaries mean | Handles gaps? | Typical use |
|---|---|---|---|
| `rowsBetween(a, b)` | a number of **rows** before or after | No: counts rows, not time | Running total, "previous N rows" |
| `rangeBetween(a, b)` | a **value distance** on the single numeric or date-like order column | Yes: includes every row whose order value is within the distance | Seven calendar days, last hour |

The default frame when the window has an `orderBy` is `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, which treats rows with equal order values as peers and gives them the same running value. For a running total over rows where the order column can repeat, that default produces equal running totals for the tied rows. If the question wants one running figure per row, state `rowsBetween(unboundedPreceding, 0)` explicitly, and add a tiebreaker to the order.

**Running total and seven-day average.** Aggregate to one row per user per day first, then apply both frames. On user u1 with amounts 10 (Jan 1), 20 (Jan 2), 30 (Jan 5), 40 (Jan 9):

```python
w = W.partitionBy("user_id").orderBy("day")
d = (tx.withColumn("running", F.sum("amt").over(w.rowsBetween(W.unboundedPreceding, 0)))
       .withColumn("dnum", F.datediff("day", F.lit("1970-01-01").cast("date"))))
r = W.partitionBy("user_id").orderBy("dnum").rangeBetween(-6, 0)
d = d.withColumn("ma7", F.avg("amt").over(r))
# day    amt running ma7 (range)  ma7 (rowsBetween(-6, 0))
# Jan 1   10   10     10.0         10.0
# Jan 2   20   30     15.0         15.0
# Jan 5   30   60     20.0         20.0
# Jan 9   40  100     35.0         25.0
```

On Jan 9 the correct seven-day window covers Jan 3 to Jan 9 and contains only the Jan 5 and Jan 9 rows, so the average is (30 + 40) / 2 = 35. The row frame counts the last up-to-seven rows, reaches back to Jan 1 and returns 25. `rangeBetween` needs a numeric order expression, which is why the day is converted to a day number. A timestamp ordered by `cast("long")` works the same way in seconds, and Spark also accepts interval literals for range frames over dates and timestamps in SQL (`RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW`).

**Sliding-window counts per event.** "For each event, how many events did this user have in the last hour, including itself?" is a range frame on epoch seconds:

```python
w = W.partitionBy("u").orderBy(F.col("ts").cast("long")).rangeBetween(-3600, 0)
ev.withColumn("c60", F.count("*").over(w))
# events at 00:00, 00:20, 00:50, 02:00  ->  1, 2, 3, 1
```

At 02:00 the window reaches back to 01:00 and sees only itself. The same result for a table with hundreds of millions of rows costs one Exchange on `u`, one sort, and a per-partition frame evaluation that Spark slides forward incrementally (a "sliding" window frame removes rows that left and adds rows that entered), so the work is linear in the partition, not quadratic. This differs from `groupBy(window(...))`, which assigns each row to fixed buckets and answers a different question ("count per five-minute bucket"), not "the previous hour for each event".

**Month-over-month growth.** Aggregate to month, then `lag` over products ordered by month, then compute `(current - previous) / previous`. The first month of each product has no previous row, so `lag` returns null and the growth is null, which is usually right. The trap is a missing month: with revenue in Jan, Feb and Apr, the row for April has `lag` equal to February, so the "month-over-month" growth is really two months. For the sample p1 (Jan 100, Feb 150, Apr 120), the output is null, 0.5, then -0.2, where April is compared with February. State the fix: build a calendar of months (`sequence` and `explode`), left join the data, fill zero or leave null, and then apply `lag`.

```python
w = W.partitionBy("product").orderBy("month")
m.withColumn("mom", (F.col("rev") - F.lag("rev").over(w)) / F.lag("rev").over(w))
```

A division by zero returns null in Spark SQL by default when ANSI mode is off and raises an error when `spark.sql.ansi.enabled` is true (the default in Spark 4.0 and later), so a product with zero revenue last month needs `nullif(prev, 0)` or `try_divide`.

**Active in every month.** "Find users active in every month of the year" is a count-distinct compared with a total, not a window: `groupBy("u").agg(F.countDistinct("m"))` filtered against `df.select("m").distinct().count()`. Mention that the total must come from the calendar (twelve), not from the data, if the data may lack a month entirely.

> **Pitfall:** `rowsBetween(-6, 0)` for a "7-day average". It is correct only when every user has a row for every day. With gaps it spans more than seven days, silently.

> **Tip:** When the frame is a time distance, say "range frame on a day number" and give the reason in one sentence. That one sentence is what the interviewer is listening for.

::: deeper
**How frames execute.** The `Window` physical operator (`WindowExec`) processes one partition at a time in order. An unbounded-preceding frame keeps a running aggregation buffer (constant memory per row), a fixed-offset frame adds the entering row and removes the leaving one, and an unbounded-following frame buffers the whole partition and can spill. For "total per user on every row" the aggregate-then-join form is therefore the safer choice at scale.

**Range frames and ties.** Rows with equal order values are peers and all peers are inside the frame ending at "current row" for range frames. So `count(*) over (order by ts range between unbounded preceding and current row)` assigns the same count to two events with the same timestamp. For `rowsBetween`, ties are broken by whatever internal order the sort left, which is why the tiebreaker in the order is not optional.

**Time zones and date boundaries.** `to_date(ts)` uses the session time zone (`spark.sql.session.timeZone`). A user active at 23:30 UTC can fall on a different "day" depending on that setting. In an interview, say which zone you assume.

> **Interview:** "Why does your seven-day average give a different answer from mine?" Model answer: "Probably the frame. A row frame of six preceding rows plus the current one is seven rows, which equals seven days only when each day has exactly one row. I aggregate to one row per user per day, convert the date to a number, and use a range frame of minus six to zero, so a missing day shrinks the window instead of stretching it. If the business wants missing days counted as zero, I join to a calendar first and then it is also equal to a rows frame."
:::

::: check
?? A user has rows on days 1, 2, 5 and 9. What does `rowsBetween(-6, 0)` give for day 9 compared with a range frame of minus six to zero?
The row frame averages all four rows because it counts up to seven rows, not days. The range frame covers days 3 to 9 and only includes days 5 and 9.

?? What is the default frame when a window has an `orderBy` and no explicit frame?
`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, where rows with equal order values are peers and receive the same result.

?? Why does month-over-month growth need a calendar when months can be missing?
`lag` goes to the previous existing row, not the previous month, so a gap makes the comparison span more than one month.
:::

::: resources
- Docs: [Spark SQL window functions](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-window.html) · frame types and defaults
- Docs: [Window functions: Python reference](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/window.html) · frame builders for `rowsBetween` and `rangeBetween`
- Repo: [WindowExec](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/window/WindowExec.scala) · the physical window operator and its frame implementations
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · division by zero and `try_` functions
- Course: [DataLemur](https://datalemur.com/) · rolling average and month-over-month practice problems
:::

### Sessions, streaks, overlaps and funnels

::: plain
Think of a diary. A "session" is a stretch of pages written without a long break; a "streak" is a run of days with no skipped day; an "overlap" is two entries claiming the same hour; a "funnel" is how many people got through the first, second and third door in order. All four are answered by comparing each row with the row before it, then turning those comparisons into group labels.
:::

**The shared trick: mark, number, group.** Each of these problems looks like it needs a loop ("walk through events until the gap is large"). Spark has no loops over rows, so you convert the loop into three set operations:

1. **Mark** each row with a flag that says "a new group starts here" (using `lag` and a condition).
2. **Number** the groups with a running sum of the flag, which gives every row a group id.
3. **Group** by the id and aggregate.

The pattern costs one Exchange on the partition key (the user) and a sort, plus a second Exchange for the final `groupBy`, which Spark skips when it can reuse the partitioning of the window.

[[fig:coding_islands]]

**Sessionization.** "Group a user's clicks into sessions, where a new session starts after 30 minutes of inactivity." Flag a new session when there is no previous event or the gap to it exceeds 1800 seconds, number with a cumulative sum, then aggregate:

```python
w = W.partitionBy("user_id").orderBy("ts")
s = (cl.withColumn("prev", F.lag("ts").over(w))
       .withColumn("new", (F.col("prev").isNull() |
            (F.col("ts").cast("long") - F.col("prev").cast("long") > 1800)).cast("int"))
       .withColumn("sess", F.sum("new").over(w.rowsBetween(W.unboundedPreceding, 0))))
s.groupBy("user_id", "sess").agg(F.min("ts").alias("start"), F.count("*").alias("events"))
# u1 events at 10:00, 10:20, 11:00, 11:10 -> session 1 (10:00, 2 events), session 2 (11:00, 2 events)
```

Probe answers: a gap of exactly 30 minutes stays in the same session with `>` (use `>=` if the question says "at least 30 minutes"); the very first event has a null `lag`, which the `isNull()` branch handles; events with identical timestamps need a tiebreaker in the order so the gap is zero rather than arbitrary.

**Gaps and islands (consecutive days).** "For each user, find streaks of consecutive login days." Deduplicate to one row per user per day, number the days with `row_number()`, and subtract the number from the date. Consecutive days produce the same difference, because both date and number increase by one; any gap increases the date by more than the number, so the difference changes:

```sql
WITH d AS (SELECT DISTINCT user_id, day FROM logins),
g AS (SELECT user_id, day,
        date_sub(day, CAST(row_number() OVER (PARTITION BY user_id ORDER BY day) AS INT)) AS grp
      FROM d)
SELECT user_id, min(day) AS start_day, max(day) AS end_day, count(*) AS streak
FROM g GROUP BY user_id, grp
```

On logins Mar 1 (twice), Mar 2, Mar 3, Mar 7, Mar 8 for u1 and Mar 5 for u2 the result is u1 Mar 1 to Mar 3 (3 days), u1 Mar 7 to Mar 8 (2 days), u2 Mar 5 (1 day). The `DISTINCT` is essential: duplicate rows on a day would increase the number twice and break the streak. A "longest streak per user" is one more rank-and-filter on `streak`. The same idea handles integers (`id - row_number`) and months (`add_months`). The `lag` version of the same problem (flag a break when the day difference is not one, running-sum the flags) gives the same answer and generalises to "gap of up to two days" by changing the condition, which the subtract-row-number trick cannot do.

**Overlapping intervals.** "Find bookings of the same user that overlap." Order by start and compare each start with the maximum end of all earlier rows, not only the previous row, because an earlier long interval can cover several later short ones:

```python
w = W.partitionBy("user_id").orderBy("start").rowsBetween(W.unboundedPreceding, -1)
bk.withColumn("max_prev_end", F.max("end").over(w)).withColumn("overlaps", F.col("start") < F.col("max_prev_end"))
# (Jan 1 to 5) null; (Jan 3 to 4) true; (Jan 5 to 8) false; (Jan 10 to 12) false
```

The third booking starts on Jan 5, the day the first one ends, so `<` treats touching intervals as non-overlapping; use `<=` if the end is inclusive. Say the convention aloud. Merging overlapping intervals into one is the same trick as sessions: flag a new group when `start > max_prev_end`, then a running sum, then `min(start)` and `max(end)` per group.

**Funnels.** "Of the users who viewed a product, how many added to cart afterwards, and how many then purchased?" Compute the first time of each step per user with a conditional `min`, then count users by ordering conditions. This is one `groupBy` and no window:

```python
steps = e.groupBy("user_id").agg(*[F.min(F.when(F.col("event") == x, F.col("ts"))).alias("t_" + x)
                                  for x in ["view", "cart", "purchase"]])
steps.agg(F.count("t_view").alias("viewed"),
          F.count(F.when(F.col("t_cart") > F.col("t_view"), 1)).alias("carted"),
          F.count(F.when((F.col("t_purchase") > F.col("t_cart")) & (F.col("t_cart") > F.col("t_view")), 1)).alias("bought"))
# viewed 3, carted 2, bought 1
```

With four users (u1 view, cart, purchase; u2 view then purchase with no cart; u3 view, cart; u4 cart only) the counts are 3, 2 and 1: u2 is lost at the cart step, u4 never viewed. Using the first occurrence of each step is a choice; "first cart after the first view" would need a join or a window. State which one you chose.

> **Pitfall:** Forgetting to deduplicate before subtracting the row number in a streak query, or using `rank` where `row_number` is needed. Both produce wrong groups without any error.

> **Tip:** For "sessions", ask whether the gap rule is "more than" or "at least", and whether the session should have a maximum length. These two questions are the usual hidden requirements.

::: deeper
**Why the sessions are not streaming sessions.** The batch sessionization above reads all of a user's events at once. In a stream the same answer must be maintained incrementally, with state per user and a timeout; Spark's session windows (`F.session_window`) do this for aggregations, and `applyInPandasWithState` or `transformWithState` covers custom logic. See [Event time, windows and watermarks](#eventtime) and [Stateful processing](#stateful). In batch, `F.session_window("ts", "30 minutes")` also works as a grouping expression and replaces the lag-flag-sum pipeline, at the price of less control over edge rules.

**Cost and skew.** All four patterns partition by user and sort by time, so a bot user with fifty million events becomes one very slow task, visible as a single long task in the stage's task table. Mitigate by filtering bots, pre-aggregating to per-minute rows before the window, or using the streaming `session_window` on a salted key. See [Skew](#skew).

**Funnels with strict ordering.** The conditional-`min` funnel counts users whose first cart is after their first view, but a user who views, carts, views again, and purchases is handled as a view-cart-purchase success. If the question needs "the purchase must come within 24 hours of the cart", compare timestamps in the conditions. If it needs a strictly consecutive sequence (no other events between steps), use a window with `lead` and compare the next one or two events, or collect the ordered event names into an array with `collect_list` over an ordered window and search it with `array_position` or a regex over a joined string.

> **Interview:** "Sessionize clickstream data and explain how it scales." Model answer: "Partition by user and order by timestamp. `lag` gives the previous timestamp; a flag is one when there is no previous event or the gap exceeds thirty minutes; a running sum of the flag gives the session number; then I group by user and session number for start, end and count. It is one Exchange on user id plus a sort for the window, then a group-by that uses partial aggregation. The scaling risk is a heavy user in a single task, so I would drop known bots first and, for extreme cases, pre-aggregate to minute buckets before the window."
:::

::: check
?? How do you turn "start a new group when the gap is large" into Spark operations without a loop?
Flag the first row of each group with `lag` and a condition, then take a running sum of the flag ordered by time to get a group id, then group by that id.

?? Why does subtracting `row_number` from the date identify consecutive days?
Both increase by one for each consecutive day, so the difference is constant inside a streak and changes when a day is skipped. Duplicates must be removed first.

?? Why compare an interval's start with the maximum end of all previous rows instead of the previous row's end?
A long earlier interval can cover several later ones, so the previous row's end alone misses overlaps with rows further back.
:::

::: resources
- Docs: [Window API in PySpark](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/window.html) · `lag`, frames and ordering
- Docs: [session_window](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.functions.session_window.html) · built-in session grouping with a gap duration
- Course: [StrataScratch](https://www.stratascratch.com/) · company-tagged problems, including session and streak questions
- Course: [LeetCode Top SQL 50](https://leetcode.com/studyplan/top-sql-50/) · consecutive-days and funnel style problems
:::

## Dimensions, reshaping and streams

The last group covers the questions that go beyond a single window: keeping history in a dimension table, reshaping data, handling skew in a join, and doing the same dedup and counting patterns on an unbounded stream. These are the follow-up questions that decide a senior offer.

### SCD Type 2, pivot, anti joins and salting

::: plain
A dimension table is the company's address book. A Type 2 address book never erases an old address: it stamps the old line "valid until yesterday" and adds a new line "valid from today", so you can ask where a customer lived last March. Pivot and unpivot are turning a list into a spreadsheet and back, and a salted join is giving a crowded checkout queue several lanes.
:::

**SCD Type 2 from daily snapshots.** "Each day you receive a full snapshot of customers. Maintain a history table with start date, end date and a current flag." The logic has four cases when the snapshot is compared with the current rows by key:

| Case | Action |
|---|---|
| Key in both, tracked attributes differ | Close the current row (`end_date = today - 1`, `is_current = false`) and insert a new current row starting today |
| Key only in the snapshot | Insert a new current row |
| Key only in the dimension | Close it if deletions are tracked, otherwise leave it |
| Key in both, attributes equal | Do nothing |

Compare attributes through a hash of the tracked columns (`md5(concat_ws('||', ...))`) so the condition does not grow with the column count, and treat nulls explicitly, because `concat_ws` skips nulls and `a != b` is null when either side is null. In DataFrames, a full outer join of the snapshot with the current rows gives the three sets; the result is `history rows + closed rows + inserted rows`. On a dimension with customer 1 in Pune, customer 2 in Delhi, and a snapshot of 1 in Mumbai, 2 in Delhi, 3 in Goa:

```python
j = snap.alias("s").join(dim.filter("is_current").alias("d"), F.col("s.id") == F.col("d.id"), "full_outer")
changed = j.filter(F.col("s.id").isNotNull() & F.col("d.id").isNotNull() & (F.md5("s.city") != F.md5("d.city")))
# closed:   (1, Pune,   2024-01-01, 2024-01-31, false)
# inserted: (1, Mumbai, 2024-02-01, 9999-12-31, true)  and  (3, Goa, 2024-02-01, 9999-12-31, true)
# unchanged: (2, Delhi) stays current; the union of old history, closed rows and inserted rows is the new table
```

With a table format (Iceberg, Delta, Hudi) do it in one `MERGE INTO` using a staged source that contains each changed key twice, once with a null merge key (so it is inserted) and once with the real key (so it matches and closes the old row). The mechanics of `MERGE` are in the Data Engineering course on [lakehouse formats](index.html#lakehouse). Idempotence is the follow-up: rerunning the same day must not create duplicates, so the closing condition requires `is_current` and the insert is guarded by the key not already having a row starting today.

**Pivot and unpivot.** "Turn daily metrics into one column per day and back." `groupBy("u").pivot("day", ["mon", "tue"]).agg(F.sum("clicks"))` gives one row per user and one column per listed value; always pass the value list, otherwise Spark runs an extra job to find the distinct values (and fails past `spark.sql.pivotMaxValues`, default 10000). A user without a Tuesday row gets null in `tue`. To go back, `unpivot("u", ["mon", "tue"], "day", "clicks")` or `selectExpr("u", "stack(2, 'mon', mon, 'tue', tue) as (day, clicks)")` produce the same long form, and both keep the null row (`u2, tue, null`), so filter nulls if the original had no such row. Pivot costs one Exchange and a partial aggregation; unpivot is a narrow operation (an `Expand`).

**Anti join: "never" questions.** "Users who never ordered": `users.join(orders, "user_id", "left_anti")`. The `NOT IN` form is wrong when the subquery can contain a null: with orders for user 1 and one row with a null user, `NOT IN` returns no rows at all, while the anti join returns users 2 and 3. Use `NOT EXISTS` or `LEFT ANTI JOIN` and say why; the join semantics are in [Joins](#joins).

**Nested JSON.** "Aggregate the items array in a JSON column." Parse with `from_json` and an explicit schema, `explode` the array, then `groupBy("i.sku").sum("i.q")`. When the aggregate is per row (units per order) avoid the explode and the extra shuffle: `F.aggregate("items", F.lit(0), lambda a, x: a + x.q)` folds the array inside each row. `explode` drops empty arrays and nulls; `explode_outer` keeps them.

**Salted join.** "One key holds 60 percent of the rows; make the join finish." Add `salt = floor(rand() * N)` to the big side, replicate the small side N times with `explode(array(0..N-1))`, join on key and salt. The hot key is then spread over N tasks at the price of N copies of the small side. The first thing to say is that on Spark 4 adaptive query execution already splits skewed shuffle partitions in sort-merge joins (`spark.sql.adaptive.skewJoin.enabled`, default true), so you salt only when AQE cannot (aggregations, non-equi or outer-join sides it cannot split, or a broadcast that is too large). The diagnosis and all alternatives are in [Skew](#skew). On a toy table with six rows for key "hot" and one for "c", the salted join with N = 3 returns 7 rows, the same as the unsalted one.

**Word count.** The warm-up question: `df.select(F.explode(F.split("line", " ")).alias("w")).groupBy("w").count().orderBy(F.desc("count"))`. The RDD form is `flatMap(split).map(lambda x: (x, 1)).reduceByKey(add)`; both do a map-side combine, and `groupByKey` would not. On lines "a b a" and "b a" the result is a: 3, b: 2.

> **Pitfall:** Closing SCD2 rows on a date range that overlaps the new row (`end_date = today` instead of `today - 1`) makes point-in-time joins return two rows for one date. Fix the convention: `start <= d AND d <= end` with inclusive ends, or half-open intervals everywhere.

::: deeper
**Type 1, 2, 3 and 6.** Type 1 overwrites (no history), Type 2 adds a row per change, Type 3 adds a "previous value" column (one level of history), Type 6 combines 1, 2 and 3 (history rows plus the current value repeated on every row). Interviewers ask which you would choose: Type 2 for attributes that reports must see as they were (region, segment), Type 1 for corrections.

**Late and out-of-order snapshots.** If a snapshot for an earlier day arrives after a later one, closing and inserting by "today" corrupts the history. Process snapshots in order, or derive validity from an effective-date column inside the data and rebuild the affected range.

**Pivot internals.** `pivot` without values runs a `distinct` job first, visible as an extra job in the UI. A very wide pivot (thousands of columns) makes the plan large and slows Catalyst, so keep it narrow or leave the data long.

**Median and percentiles at scale** are covered under ranking: `percentile_approx` for scale, `median` when exact is required.

> **Interview:** "A hot key makes one task run for an hour. What do you do?" Model answer: "First confirm in the UI that one task dominates and which key. On Spark 4 the adaptive skew join handles sort-merge joins, so I check it is enabled and that the join type is eligible. If it is not enough I salt: random salt on the big side, replicate the small side across the salts, join on key and salt, and for aggregations do a two-stage aggregate, first by key and salt, then by key. The trade-off is N copies of the small side, so I pick N from the measured skew, not a round number."
:::

::: check
?? Why does `NOT IN` return nothing when the subquery has a null?
`x NOT IN (…, NULL)` evaluates to unknown for every non-matching value, so no row passes the filter. A left anti join or `NOT EXISTS` ignores the null.

?? Which cases must an SCD Type 2 load handle?
Changed key (close and insert), new key (insert), missing key (close if deletions are tracked), unchanged key (nothing), and it must be idempotent on rerun.

?? Why pass a value list to `pivot`?
Without it Spark runs an extra job to compute the distinct values and the output columns depend on the data.
:::

::: resources
- Docs: [Joins and null semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · `IN`, `NOT IN` and join keys with nulls
- Docs: [Pivot and unpivot in Spark SQL](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-pivot.html) · `PIVOT` clause and its value list
- Docs: [Delta Lake MERGE](https://docs.delta.io/latest/delta-update.html) · upsert patterns used for SCD2
- Docs: [Adaptive query execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html#adaptive-query-execution) · skew join handling
- Course: [DataLemur](https://datalemur.com/) · SQL practice that includes anti-join and history problems
:::

### Streaming dedup and windowed counts

::: plain
A stream is a conveyor belt that never stops. Deduplicating is a guard who remembers the tickets he has already seen, but he has a small notebook, so he only remembers tickets from the last hour. Windowed counts are tallying how many parcels passed in each five-minute slot, and closing the tally for a slot once nobody expects a late parcel.
:::

**The problems as asked.** "Remove duplicate events from a Kafka stream." "Count page views per five-minute window and handle late events." Both are the batch patterns above, with one new constraint: the state must be bounded, so each needs a **watermark**, the statement of how late an event may arrive. The theory is in [Event time, windows and watermarks](#eventtime) and [Stateful processing](#stateful).

**Dedup with a watermark.** `dropDuplicates(["event_id"])` without a watermark keeps every key forever, so state grows without bound. With a watermark on the event time, Spark can forget keys older than the watermark: `withWatermark("ts", "1 hour").dropDuplicatesWithinWatermark(["event_id"])`. The "within watermark" form compares only the key, so duplicates are detected even when their event times differ slightly (a retry has a new timestamp), as long as they arrive within the watermark delay; plain `dropDuplicates` with the event-time column in the key list requires identical timestamps. On a file source with events e1 (twice, one second apart) and e2 (twice, same instant) the output has five rows for seven inputs: one of each of e1 to e5.

**Windowed counts with late data.** Parse the value, set the watermark, group by `window(ts, '5 minutes')` and the key. In **append** mode a window is emitted once, when the watermark passes its end, so the result is final but delayed by the lateness allowance. In **update** mode a window row is emitted whenever its count changes, and the sink must upsert. Events later than the watermark are dropped silently for aggregations, which is the interview-worthy fact: late data past the allowance is lost, and the watermark delay is a latency versus completeness trade.

```python
cnt = (src.withWatermark("ts", "10 minutes")
          .groupBy(F.window("ts", "5 minutes"), "page").count())
cnt.writeStream.outputMode("append").format("memory").queryName("wc").trigger(availableNow=True).start()
# events 10:00, 10:00, 10:03 (page a), 10:06 (b), 10:12 (a), 10:30 (b), batch watermark 10:20
# emitted: (10:00-10:05, a, 4) (10:05-10:10, b, 1) (10:10-10:15, a, 1); the 10:30 window stays open
```

The count of 4 for the first window shows the undeduplicated input (e1 twice and e2 twice); applying the dedup first gives 2. The order matters: deduplicate, then aggregate, and put the watermark before both. For Kafka, the source options (`kafka.bootstrap.servers`, `subscribe`) need the `spark-sql-kafka-0-10` package; the code after `readStream` is identical, and the value is parsed with `from_json(col("value").cast("string"), schema)`. Output with `memory` is for tests only; production sinks are Kafka, files or a table format, with a checkpoint location (see [Stateful processing](#stateful)).

**Sliding and sessions in streams.** `window("ts", "10 minutes", "5 minutes")` creates overlapping windows, so each event is counted twice; `session_window("ts", "30 minutes")` ends a session after a 30-minute gap and merges sessions as late events bridge them. Both need a watermark for append output.

> **Pitfall:** Using `outputMode("append")` with an aggregation and no watermark fails at query start, because Spark cannot know when a group is final. Add the watermark or choose update or complete mode.

> **Tip:** Say the lateness allowance as a number and justify it ("p99 of arrival lag is four minutes, so ten minutes"), and that state size is roughly the number of open windows times keys.

::: deeper
**State and watermark mechanics.** The watermark is `max(event time seen) - delay`, computed per batch and applied from the next batch, so results trail by about one extra trigger. State for dedup holds the key and its event time; the state store (RocksDB if configured) evicts entries below the watermark. With several input streams the global watermark is the minimum by default (`spark.sql.streaming.multipleWatermarkPolicy`). Restart safety comes from the checkpoint; a changed grouping key or watermark column needs a new checkpoint.

**Exactly-once at the sink.** Dedup by event id protects against upstream duplicates; protection against Spark replays relies on idempotent or transactional sinks and the checkpointed offsets. They are different guarantees, and mixing them up is a common wrong answer.

> **Interview:** "How do you deduplicate a Kafka stream, and what does it cost?" Model answer: "Events carry an id. I set a watermark on event time and call `dropDuplicatesWithinWatermark` on the id, so state holds only ids from the last watermark delay and is evicted after that. The cost is state proportional to events per delay window, so I size the delay to the real retry window, put state on RocksDB if it is large, and accept that a duplicate arriving later than the delay is not removed. For end-to-end exactly-once I also need an idempotent sink."
:::

::: check
?? Why must a stream deduplication have a watermark?
Without one the state keeps every key forever and grows without bound; the watermark tells Spark when a key can be forgotten.

?? What happens to an event that arrives after the watermark passed its window?
It is dropped from the aggregation, so late data beyond the allowance is lost.

?? When does a window appear in append mode?
Once, after the watermark passes the end of the window.
:::

::: resources
- Docs: [Structured Streaming guide: handling late data and watermarking](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#handling-late-data-and-watermarking) · window, watermark and output modes
- Docs: [dropDuplicatesWithinWatermark](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrame.dropDuplicatesWithinWatermark.html) · streaming dedup API
- Docs: [Kafka integration guide](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · source options and schema of the Kafka source
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · the design behind watermarks and state
:::

## Wrap-up

### Cheat sheet

| Question wording | Pattern and key point |
|---|---|
| Top N per group | Aggregate, then `dense_rank` or `row_number` over partition, filter; tiebreaker |
| Second highest | `dense_rank = 2`, `distinct` if the value is wanted once |
| Latest row per key | `row_number` with unique tiebreaker, or `max_by(col, struct(ts, id))` |
| Running total | `rowsBetween(unboundedPreceding, 0)` on one row per day |
| N-day moving average | Range frame on a day number; row frames break with gaps |
| Previous value, MoM growth | `lag`; calendar join if periods can be missing |
| Sliding count in last hour | `rangeBetween(-3600, 0)` on epoch seconds |
| Sessions | `lag` gap flag, running sum, group by session id |
| Consecutive days | Distinct days, date minus `row_number`, group |
| Overlapping intervals | Compare start with `max(end)` of preceding rows |
| Funnel | Conditional `min` per step per user, count users with ordered times |
| Never / missing | `left_anti` join, never `NOT IN` with nullable columns |
| SCD Type 2 | Hash compare, close old row (`today - 1`), insert new row, idempotent |
| Pivot / unpivot | Pass the value list; `unpivot` or `stack`, null rows remain |
| Skewed join | AQE first; salt big side, replicate small side |
| Streaming dedup | Watermark plus `dropDuplicatesWithinWatermark` |
| Windowed streaming counts | Watermark, `window`, append emits after the watermark passes |
| Cost line | Exchange on partition key, sort per partition, window without `partitionBy` is one task |

### Practice

::: try
**1.** A table `orders(user_id, order_id, ts, amount)` has ties on `ts`. Return each user's second most recent order, one row per user, deterministically. Say what happens for users with one order.
:::

?? A solution to 1

```python
w = W.partitionBy("user_id").orderBy(F.desc("ts"), F.desc("order_id"))
second = orders.withColumn("rn", F.row_number().over(w)).filter("rn = 2").drop("rn")
```

`row_number` with `order_id` as tiebreaker gives a unique second row; users with one order are absent (use a left join back to the users if they must appear with nulls). One Exchange on `user_id` plus a sort.

::: try
**2.** Daily revenue is missing for some days. Produce a seven-calendar-day moving average with missing days counted as zero.
:::

?? A solution to 2

Build a calendar (`sequence(min_day, max_day)` then `explode`), left join the revenue, `coalesce(amt, 0)`, then average over `rowsBetween(-6, 0)`: with one row per day the row frame equals seven days. Alternative: keep gaps and use `rangeBetween(-6, 0)`, which averages only the present days.

::: try
**3.** Realistic task: a clickstream table has 2 billion events per day and a few bot users with tens of millions of events. Compute sessions with a 30-minute gap and the number of sessions per user per day, and say how you protect against the bots.
:::

?? A solution to 3

Use the lag, flag, running-sum pipeline partitioned by user. To protect the heavy users: filter known bots by an event-count threshold first (a cheap aggregate), pre-aggregate events to one row per user per minute with the min and max timestamp, then sessionize on the minute rows (a thousand-fold smaller for bots), and check in the UI that no single task dominates the window stage. Count sessions per day by the session start date.

::: try
**4.** Write the streaming query that deduplicates events by `event_id` and counts distinct pages per five-minute window. State the watermark you choose and the output mode.
:::

?? Answer to 4

Watermark 10 minutes on `ts`; `dropDuplicatesWithinWatermark(["event_id"])`, then `groupBy(window("ts", "5 minutes")).agg(F.approx_count_distinct("page"))`. `count_distinct` is not supported in streaming aggregations, so the approximate version (or a two-step dedup on `(window, page)` first) is the answer. Append mode emits each window once after the watermark passes it.

### What comes next

The next section, [Data system design](#design), moves from single queries to whole systems: the same questions about skew, state, late data and cost, asked about pipelines that span Kafka, Spark and a lakehouse.
