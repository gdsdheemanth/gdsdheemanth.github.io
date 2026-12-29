This section is for engineers who can already write DataFrame jobs and now need Spark SQL as a language, not just as a string passed to `spark.sql()`. It assumes [DataFrames and the Catalyst optimizer](#df) (SQL and the DataFrame API compile to the same logical plan), [Types, schemas and nulls](#types) and [Aggregations and window functions](#agg) (window frames and `GROUP BY` mechanics). Many senior data engineering interviews at product companies start with a SQL round, so half of this section is about what interviewers test and why the answers are what they are, and the other half is about the catalog and DDL machinery that decides where tables live and what a query is allowed to do to them.

**What you will be able to do afterwards**

- Write modern Spark SQL: recursive CTEs, pipe syntax (`|>`), `QUALIFY`, lateral column aliases, parameter markers and `IDENTIFIER()`, and know which release introduced each so you do not use a feature the cluster does not have.
- Explain the logical order of evaluation of a `SELECT`, three-valued logic with `NULL`, and the difference between `WHERE`, `HAVING` and `QUALIFY`, and use them to explain wrong results rather than guess.
- Rewrite correlated subqueries as joins or window functions, and say what the optimizer does with the original.
- Use SQL UDFs, SQL scripting, stored procedures and metric views, and decide when procedural SQL is the right tool.
- Resolve a name like `lake.sales.orders` to a catalog plugin, a table object and files, and choose between managed and external tables, data source tables and Hive SerDe tables.
- Keep the optimizer informed with `ANALYZE TABLE`, repair partitions, and expose Spark to BI tools through the Thrift server or Spark Connect.

**The mental model.** SQL text is only the front door. Spark parses it into an unresolved logical plan, the *analyzer* resolves every name against a **catalog** (this is where tables, views, functions and permissions come from), the *optimizer* rewrites the plan, and the same physical operators run as for a DataFrame job. So every question in this section has two halves: what the language promises (evaluation order, NULL rules, what a clause is allowed to see) and what the catalog and table format underneath can actually do (row-level `MERGE`, constraints, statistics, change feeds). When a query gives a wrong answer, the first half is usually at fault. When a statement is rejected, the second half is.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Writing queries

This group covers the language itself. The first topic is the everyday building blocks (what a view is, how CTEs and subqueries behave, how to pass values in safely). The second is the newer syntax that removes nested subqueries from common patterns. The third is the semantics layer that interviewers probe: evaluation order, NULLs and set operations.

### Views, CTEs, subqueries and parameters

::: plain
A temporary view is a sticky note on your desk: it names a question, lives only while you sit there, and holds no data of its own. A table is a filing cabinet entry that everyone can find later. A CTE is a note on a single page of a report: it names an intermediate result so the rest of that page reads clearly. A parameter marker is a blank on a form: the value goes in separately, so nobody can write an instruction into it.
:::

**Views and tables.** Spark has four things you can put in the `FROM` clause by name, and the differences matter in interviews.

| Object | Created by | Lives | Stores data? |
|---|---|---|---|
| Temporary view | `createOrReplaceTempView`, `CREATE TEMPORARY VIEW` | One `SparkSession` | No, just a stored query plan |
| Global temporary view | `createGlobalTempView`, `CREATE GLOBAL TEMPORARY VIEW` | The whole application, in the `global_temp` schema | No |
| Permanent view | `CREATE VIEW` | In the catalog, across applications | No, the query text is stored |
| Table | `CREATE TABLE`, `saveAsTable` | In the catalog; data in files | Yes, in the table's location |

A temporary view is just a name bound to a logical plan inside the session catalog. If you read it twice, the plan is inlined and executed twice; nothing is cached unless you call `cache()` or `CACHE TABLE`. A global temporary view must be referenced as `global_temp.name`; it is shared by every session of the same application (useful for a Thrift server where many JDBC sessions share one driver) and disappears when the application ends.

**CTEs.** `WITH name AS (SELECT ...)` gives a subquery a name. It is a readability tool first. Whether Spark computes a CTE once or once per reference is the optimizer's decision (the `InlineCTE` rule), so never rely on a CTE as an optimization fence or as a cache; if you need a result materialized, write it to a table or call `cache()`. Check `explain()` to see what happened.

**Recursive CTEs (Spark 4.1).** `WITH RECURSIVE` runs an *anchor* query once, then repeatedly runs a *recursive* member that reads the rows produced by the previous step, until a step returns no rows. This is how you walk an organization chart, a bill of materials or a graph of unknown depth in pure SQL. The members are joined by `UNION ALL`. Before 4.1 the same problem needed a driver-side loop of joins.

```sql
WITH RECURSIVE chain AS (
  SELECT id, manager_id, 1 AS depth FROM employees WHERE id = 3
  UNION ALL
  SELECT e.id, e.manager_id, c.depth + 1 FROM employees e JOIN chain c ON e.id = c.manager_id)
SELECT * FROM chain;
-- id=3 depth 1, id=2 depth 2, id=1 depth 3 (a three-person chain; the last manager_id is NULL)
```

> **Pitfall:** a recursive CTE over data with a cycle never ends. Carry a depth column and filter on it, or collect visited ids, and cap the number of steps. Each recursion step is a full job, so deep recursions are slow; use it for modest depths.

**Subqueries.** There are four shapes and each has its own rewrite.

- **Scalar subquery**: returns one row and one column, used as a value (`WHERE amount > (SELECT avg(amount) FROM t)`). More than one row is a runtime error.
- **`IN (subquery)`**: becomes a *left semi join*. `NOT IN` becomes a *null-aware left anti join*, which is more expensive and has the null trap described later.
- **`EXISTS (subquery)`**: becomes a left semi join; `NOT EXISTS` a left anti join, which ignores NULLs and is almost always what you meant by `NOT IN`.
- **Correlated subquery**: refers to a column of the outer query. The optimizer decorrelates it into a join (the rules `RewritePredicateSubquery` and `RewriteCorrelatedScalarSubquery`); some shapes are rejected with an analysis error rather than executed row by row.

Spark 4.1 added `IN` subquery support to the DataFrame API, so `df.where(col("id").isin(other_df))` style filters no longer need a detour through a temporary view.

**Parameter markers.** Never build SQL with f-strings. `spark.sql("... WHERE ts >= :since", args={"since": "2026-11-01"})` uses *named* markers; `?` with `args=[...]` uses *positional* ones. The values travel as typed literals, so quoting bugs and injection disappear, and the plan cache sees one query shape. A value cannot be an identifier, so `IDENTIFIER(:tbl)` (or `IDENTIFIER('db.' || :t)`) turns a string into a table, column or function name safely.

```python
spark.sql("SELECT id FROM IDENTIFIER(:tbl) WHERE country = :c",
          args={"tbl": "orders", "c": "IN"}).show()   # ids 1 and 2
```

**Lateral column aliases** (Spark 3.4) let a later item in the same `SELECT` list use an alias defined earlier: `SELECT price * qty AS gross, gross * 0.18 AS tax FROM t`. Name resolution prefers a real column over an alias, so a column with the same name wins silently.

::: deeper
**How views are resolved.** A temporary view stores an analyzed plan. A permanent view stores the SQL text and the current catalog and namespace at creation time (`spark.sql.legacy.storeAnalyzedPlanForView` is `false` by default, so the text is re-analyzed on each read). That is why a permanent view keeps working after you add columns to its base table, and why dropping a column it uses breaks it at query time rather than at drop time. Views also record SQL configs (such as ANSI mode) captured at creation, so a view behaves the same under different session settings.

**Decorrelation.** The classic problem is a correlated scalar subquery with an aggregate, such as "orders above the average for their country". The optimizer turns `amount > (SELECT avg(amount) FROM orders o2 WHERE o2.country = o.country)` into a join against a pre-aggregated `GROUP BY country` relation. The famous trap is the **COUNT bug**: a correlated `count(*)` returns 0 for no matches, but a join would return no row at all, so Spark has to add a compensating `coalesce`. When you see an odd extra left outer join in `explain()`, that is why.

**Parameter markers and the parser.** Named and positional markers are replaced after parsing, in the analyzer, not by string substitution, so a marker can appear wherever a literal can, but not where syntax is expected (a column list, a clause keyword). `IDENTIFIER()` exists precisely for the syntax slots.

> **Interview:** "How do you avoid SQL injection in a pipeline that builds queries from user input?" Model answer: use parameter markers (`:name` with `args=`) so values are bound as literals, and `IDENTIFIER(:tbl)` for names; for table names additionally validate against an allow-list, since identifiers are not escaped by being parameters. String-formatting SQL is the bug, not the quoting.
:::

::: check
?? Does a temporary view cache its result?
No. It stores a logical plan; every query that reads it re-executes the plan unless you `cache()` the view or table.

?? `NOT IN (subquery)` returns no rows, although the subquery obviously misses many ids. What is the likely cause?
The subquery returns at least one NULL, so `x NOT IN (...)` is UNKNOWN for every row. Use `NOT EXISTS` or filter the NULLs out.

?? What is `IDENTIFIER()` for, given that parameter markers already exist?
Markers bind values, not names. `IDENTIFIER(:tbl)` safely turns a string into a table, column or function name in places where only an identifier is legal.
:::

::: resources
- Docs: [SQL reference](https://spark.apache.org/docs/latest/sql-ref.html) · the official language reference, with every statement and function
- Docs: [SELECT (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select.html) · full `SELECT` grammar including CTEs, subqueries and set operations
- Repo: [Subquery rewrites in Catalyst](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/subquery.scala) · `RewritePredicateSubquery` and the correlated scalar rewrite, in source
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the original Catalyst paper
- Blog: [The Internals of Spark SQL: Logical optimizations](https://books.japila.pl/spark-sql-internals/logical-optimizations/) · every rule, including subquery decorrelation
:::

### Modern syntax: pipe, QUALIFY, ASOF, CHANGES

::: plain
Classic SQL is written inside out: the `SELECT` you read first runs last, and filtering a computed value means wrapping the query in another query. Pipe syntax is a conveyor belt: you start with a table and add one step after another, each step working on the output of the one above. `QUALIFY` is the small door in the wall that lets you filter on a window result without building an extra room.
:::

**Pipe syntax (Spark 4.0).** A query starts with `FROM` (or any query) and continues with `|>` operators, each reading the previous result:

- `|> WHERE`, `|> SELECT`, `|> EXTEND` (add columns, keep the rest), `|> SET` and `|> DROP` (change or remove columns)
- `|> AGGREGATE sum(x) AS s GROUP BY k` (aggregate, with the grouping columns in the output)
- `|> JOIN`, `|> ORDER BY`, `|> LIMIT`, `|> UNION ALL` and the other set operators

Pipe syntax is *not* a new engine; it parses into the same logical plan, so performance is identical. Its value is readability and composability: any prefix of a pipe query is itself a valid query, so you can debug it by deleting lines from the bottom, and filters after an aggregate or a window need no wrapping subquery. Aggregates are also allowed inside a pipe `SELECT` in recent releases (this page could not be checked against a primary source for the exact version).

**`QUALIFY` (Spark 4.2, SPARK-31561)** filters rows after window functions have been computed, exactly as `HAVING` does after aggregation. It removes the nested subquery from the classic "latest row per key" pattern.

```sql
FROM orders |> WHERE ts >= '2026-11-01' |> AGGREGATE sum(amount) AS revenue GROUP BY country |> ORDER BY revenue DESC;
-- IN 40.0, US 5.0
SELECT * FROM orders QUALIFY row_number() OVER (PARTITION BY country ORDER BY ts DESC, id DESC) = 1;
-- one row per country: the latest order of each
```

The tie-breaker `id DESC` in the window's `ORDER BY` is not decoration. If two rows tie on `ts`, `row_number()` still returns 1 for exactly one of them but *which one* is not defined, and may change between runs. Make the ordering total.

**Time-aware and top-K joins (`NEAREST BY` in 4.2, `ASOF JOIN` in 4.3).** Two joins exist because "the closest match" is a pattern every analytics team reimplements with a window and a self-join:

- `ASOF JOIN` (Spark 4.3, SPARK-58122) matches each left row with the most recent right row at or before it (a price as of a trade time, a user attribute as of an event). It is off by default: set `spark.sql.join.asofJoin.enabled=true`, otherwise the parser raises `UNSUPPORTED_FEATURE.ASOF_JOIN`. Only `INNER` and `LEFT OUTER` forms exist. [Joins: semantics and API](#joins) covers it in detail.
- A `NEAREST BY` top-K join (for each left row, up to K right rows ranked by a distance or similarity expression) was added in Spark 4.2 (SPIP SPARK-56395). The syntax in the JOIN reference is `{ APPROX | EXACT } NEAREST [ num_results ] BY { DISTANCE | SIMILARITY } ranking_expression`. On releases before 4.2, write it as a join plus `row_number()` and `QUALIFY`.

Both replace the hand-written window plus self-join. Check the exact clause syntax in the release's SQL reference before using them, since both are recent.

**Reshaping nested data.** `UNNEST` and `JSON_TABLE` (Spark 4.3) are table-valued constructs: `UNNEST` expands an array into rows in the standard SQL way (the long-standing `explode` and `LATERAL VIEW` do the same job), and `JSON_TABLE` turns a JSON document into relational rows and columns with path expressions, instead of a chain of `get_json_object` or `from_json` calls.

**Reading changes (`CHANGES` clause).** For tables whose catalog supports change tracking, the `CHANGES` clause reads row-level inserts, updates and deletes from a starting version (for example `SELECT * FROM t CHANGES FROM VERSION 5`; the clause came with the DataSource V2 change-data-capture API in Spark 4.2, SPARK-55948), in plain SQL. It is the SQL face of change data capture, and it depends on the table format and catalog: a plain Parquet table has no change history to read. See [Data sources, file formats and layout](#io) and the lakehouse notes in the [Data Engineering course](index.html#lakehouse) for how Delta and Iceberg track versions.

> **Tip:** version gates are the usual way this goes wrong. A notebook that uses `QUALIFY` or pipe aggregates works on your laptop (4.3) and fails on a cluster still on 3.5 with a parse error. Print `spark.version` in the first cell and keep a compatibility table for the platform you target.

::: deeper
**Pipe syntax in the parser.** Pipe operators are parsed in `AstBuilder` (the visitor over the ANTLR grammar in `SqlBaseParser.g4`) and each operator maps onto an existing logical operator: `|> WHERE` to `Filter`, `|> AGGREGATE` to `Aggregate`, `|> JOIN` to `Join`. This is why every optimizer rule works unchanged. The design is in the SPIP "SQL pipe syntax" (SPARK-49555), modeled on the Google "SQL Has Problems. We Can Fix Them: Pipe Syntax In SQL" paper (VLDB 2024).

**`QUALIFY` in the plan.** The analyzer plans `QUALIFY` as a `Filter` placed above the `Window` operator, so the predicate references the window expression's output attribute. This is why a `QUALIFY` clause must contain a window function (or reference an alias that does), and why it is cheaper than the subquery form only in text, not in work: the plan is the same.

**Top-1 patterns compared.** For "latest row per key", the alternatives have different costs. `row_number() ... = 1` shuffles all rows by key and sorts each partition (a full window). `max_by(col, ts)` with `GROUP BY` uses a partial aggregate and shuffles only one row per key per task, so it is usually much cheaper when you need a few columns of the latest row. A join back to `GROUP BY key, max(ts)` costs two passes and returns all ties. Pick `max_by` when it fits.

> **Interview:** "Latest record per user, and the table has 2 billion rows. How?" Model answer: first ask whether duplicates by timestamp are possible and which tie-break is correct. Then `max_by(struct(...), ts) GROUP BY user_id` when I need only some columns, because partial aggregation cuts the shuffle; a `row_number()` window with `QUALIFY` when I need the whole row or a top-N; and if the table is a lakehouse table with change tracking I would read only the changes since the last run instead of scanning all of it.
:::

::: check
?? Is a pipe-syntax query faster than the equivalent classic query?
No. It parses into the same logical operators and runs through the same optimizer; the gain is readability and easy debugging.

?? Why does `row_number() OVER (PARTITION BY k ORDER BY ts) = 1` sometimes return different rows on reruns?
Ties on `ts` are ordered arbitrarily. Add a unique tie-breaker column to the `ORDER BY`.

?? What does `ASOF JOIN` solve that an equality join cannot?
Matching each row with the latest row at or before its timestamp, instead of requiring an exact key match.
:::

::: resources
- Docs: [SQL pipe syntax](https://spark.apache.org/docs/latest/sql-pipe-syntax.html) · the operator list and examples
- Paper: [SQL Has Problems. We Can Fix Them: Pipe Syntax In SQL](https://research.google/pubs/sql-has-problems-we-can-fix-them-pipe-syntax-in-sql/) · the VLDB 2024 paper behind pipe syntax
- Repo: [SPARK-49555: SQL pipe syntax](https://issues.apache.org/jira/browse/SPARK-49555) · the umbrella JIRA with the design
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · what changed in each release, to confirm version gates
- Blog: [The Internals of Spark SQL: AstBuilder](https://books.japila.pl/spark-sql-internals/sql/AstBuilder/) · how SQL text becomes a logical plan
:::

### Evaluation order, NULLs and set operations

::: plain
Reading a SQL query is like reading a recipe in the wrong order. The sentence you read first (what to serve, the `SELECT`) happens near the end; the sentence you read second (where the ingredients come from, the `FROM`) happens first. Once you cook in the real order, most "why can't I use this here?" errors explain themselves. NULL is the empty plate: you do not know what should be on it, so every question about it is answered "unknown", not "no".
:::

[[fig:sql_order]]

**Logical order of evaluation.** The figure at the start of the section shows the order. The consequences are the classic interview questions:

| Question | Answer |
|---|---|
| Why does `WHERE row_number() OVER (...) = 1` fail? | Windows are computed after `WHERE`. Use a subquery or `QUALIFY`. |
| Can `WHERE` use a `SELECT` alias? | No: `SELECT` runs later. Repeat the expression, use a subquery or a CTE. (`ORDER BY` may use aliases, and Spark accepts them in `GROUP BY` as an extension.) |
| `WHERE` vs `HAVING`? | `WHERE` filters input rows before grouping and cannot hold an aggregate; `HAVING` filters groups after aggregation. Prefer `WHERE` for anything that does not need an aggregate: it shrinks data before the shuffle. |
| `HAVING` vs `QUALIFY`? | Same idea one step later: `QUALIFY` filters after window functions. |
| Is `DISTINCT` before or after `ORDER BY`? | Before. With `SELECT DISTINCT`, `ORDER BY` may use only selected columns. |

"Logical" matters: the optimizer reorders physical work freely (it pushes a `WHERE` below a join and a limit below a union) so long as the result equals the logical one. Evaluation order is a promise about meaning, not about execution.

**Three-valued logic.** A comparison with NULL is UNKNOWN, and `AND`, `OR` and `NOT` follow the three-valued truth tables (`FALSE AND UNKNOWN` is FALSE, `TRUE OR UNKNOWN` is TRUE, `NOT UNKNOWN` is UNKNOWN). `WHERE` and `ON` keep only rows whose predicate is TRUE, so UNKNOWN rows vanish, and `NOT (x = 1)` does not return the NULL rows that `x = 1` missed.

```sql
SELECT NULL = NULL AS eq, NULL <=> NULL AS nsafe, 1 IS DISTINCT FROM NULL AS d,
       2 NOT IN (1, NULL) AS notin, count(amount) AS cnt, count(*) AS star FROM orders;
-- eq=NULL  nsafe=true  d=true  notin=NULL  cnt=3  star=4   (orders has 4 rows, one amount is NULL)
```

Use `IS NOT DISTINCT FROM` or `<=>` to compare nullable keys (a join on `a <=> b` matches NULL with NULL, at the price of a plan that cannot use a plain hash equality unless the optimizer rewrites it). `count(*)` counts rows, `count(col)` skips NULLs, `avg` and `sum` skip NULLs, and `sum` of no rows is NULL, not 0. Sorting puts NULLs first for ascending order by default; `NULLS LAST` changes that.

**Set operations.**

| Operator | Result | Cost |
|---|---|---|
| `UNION ALL` | Concatenation, keeps duplicates | No shuffle |
| `UNION` (or `UNION DISTINCT`) | Concatenation then deduplication | A shuffle on all columns |
| `INTERSECT` | Rows in both, deduplicated | Rewritten to a left semi join plus distinct |
| `EXCEPT` | Rows in the left but not the right, deduplicated | Rewritten to a left anti join plus distinct |

In the DataFrame API `union` means `UNION ALL` (columns are matched by *position*; use `unionByName` to match by name). Set operators treat NULLs as equal to each other, unlike `=`. `INTERSECT ALL` and `EXCEPT ALL` keep duplicates by counting them.

**Rewriting correlated subqueries.** Interviewers ask for the join or window version of a correlated subquery because it shows you can reason about the plan. "Employees earning more than their department average": the correlated form is `WHERE salary > (SELECT avg(salary) FROM emp e2 WHERE e2.dept = e.dept)`; the window form is `SELECT * FROM (SELECT *, avg(salary) OVER (PARTITION BY dept) AS d FROM emp) WHERE salary > d`, which scans once; the join form joins a `GROUP BY dept` aggregate back. Spark does the join rewrite itself, but writing it explicitly is clearer and survives query shapes the decorrelator rejects.

> **Pitfall:** `NOT IN` with a nullable subquery column silently returns nothing, and the null-aware anti join it needs cannot be planned as an efficient hash join in all cases. Write `NOT EXISTS` unless you specifically want the NULL semantics.

::: deeper
**ANSI mode changes some answers.** In Spark 4.0 `spark.sql.ansi.enabled` is `true` by default (verified on 4.3.0). Overflow, invalid casts and division by zero now raise errors instead of returning NULL, so a query that used to "work" can fail on dirty data. `try_cast`, `try_divide` and the other `try_*` functions return NULL on error, which is the migration path. Null semantics themselves did not change.

**How NULLs reach the plan.** For `a = b` Spark's `EqualTo` returns null if either side is null. `EqualNullSafe` (`<=>`) is a separate expression; the join planner can use it as a join key but has to treat NULL specially, and because NULL keys all hash to the same value, a join on a very NULL-heavy column creates the same skew as any hot key (see [Joins](#joins)).

**`UNION` and column pruning.** The optimizer pushes projections and filters down through a union (`PushProjectionThroughUnion`, `PushPredicateThroughNonJoin`), so filtering a `UNION ALL` view is cheap. A `UNION` (distinct) becomes `Distinct(Union(...))`, an aggregate over all columns, which is why it is far more expensive than `UNION ALL` when you already know the inputs are disjoint.

> **Interview:** "A report shows 90 rows where the business says there are 100. The query uses `LEFT JOIN` then `WHERE right.status <> 'X'`." Model answer: the `WHERE` runs after the join, and for unmatched left rows `right.status` is NULL, so `NULL <> 'X'` is UNKNOWN and those rows are dropped, turning the left join into an inner join. Move the condition into the `ON` clause or write `status IS DISTINCT FROM 'X'` (or `coalesce`) in the `WHERE`.
:::

::: check
?? Name the logical order of a SELECT with a window function, a HAVING and a DISTINCT.
FROM/JOIN, WHERE, GROUP BY, HAVING, window functions, SELECT, DISTINCT, ORDER BY, LIMIT.

?? What do `count(*)`, `count(col)` and `sum(col)` return over an empty input?
0, 0 and NULL.

?? Why is `UNION ALL` followed by an explicit filter preferred over `UNION` when the sources are disjoint?
`UNION` adds a distinct (a full-width shuffle); `UNION ALL` is free and filters push through it.
:::

::: resources
- Docs: [SELECT (SQL reference)](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select.html) · clause order, `QUALIFY`, set operators
- Docs: [NULL semantics](https://spark.apache.org/docs/latest/sql-ref-null-semantics.html) · truth tables, null-safe comparison, joins and set operations
- Docs: [ANSI compliance](https://spark.apache.org/docs/latest/sql-ref-ansi-compliance.html) · ANSI mode behavior and the `try_*` functions
- Course: [DataLemur](https://datalemur.com/) · FAANG-style SQL questions to practice on
- Blog: [The Internals of Spark SQL: RewritePredicateSubquery](https://books.japila.pl/spark-sql-internals/logical-optimizations/RewritePredicateSubquery/) · how `IN` and `EXISTS` become semi and anti joins
:::

## Programmable SQL

Plain queries answer one question. Production SQL also needs reuse (functions), control flow (loops and conditions), maintenance operations and shared business definitions. Spark added each of these in the 4.x line, and together they let a team keep a surprising amount of logic in SQL without dropping into Python.

### SQL functions, scripting, procedures and metric views

::: plain
A SQL UDF is a recipe card with a name: anyone can say "use the tax recipe" and the cook (the optimizer) reads the card and folds its steps into the dish. A SQL script is a short kitchen routine written in the same language: set a counter, repeat a step, stop when done. A stored procedure is a named maintenance job the catalog offers ("compact this table"). A metric view is the company's agreed definition of "revenue", written once so no two dashboards invent their own.
:::

**SQL UDFs and table functions (Spark 4.0).** `CREATE FUNCTION tax(x DOUBLE) RETURNS DOUBLE RETURN x * 0.18` defines a function whose body is an expression or, for a table function, a query (`RETURNS TABLE (...) RETURN SELECT ...`). The body is plain SQL, so the optimizer **inlines** it into the calling query and can push filters, prune columns and generate code through it. Compare that with a Python UDF, which is a black box that ships rows to a Python worker and back (see [Python runtime and Arrow](#pyruntime)). Use a SQL UDF whenever the logic is expressible in SQL; reach for Python only when it is not. Functions can be temporary (session) or permanent (stored in the catalog, so every session and every tool sees them).

**SQL scripting (GA in Spark 4.1).** A script is a compound statement between `BEGIN` and `END` that can declare variables, branch with `IF` and `CASE`, loop with `WHILE`, `REPEAT`, `FOR` and `LOOP`, use `LEAVE` and `ITERATE`, and handle errors. Spark 4.2 added cursors so a script can iterate over a query result row by row. It runs in the driver: each SQL statement inside is an ordinary Spark job, and the control flow between them is interpreted by the driver. Scripting is enabled by default (`spark.sql.scripting.enabled` is `true` on 4.3.0).

```sql
BEGIN
  DECLARE n INT DEFAULT 0; DECLARE total INT DEFAULT 0;
  WHILE n < 4 DO SET n = n + 1; SET total = total + n; END WHILE;
  SELECT n, total;
END;
-- n=4, total=10
```

The classic use is an orchestration step that does not deserve a Python job: loop over a list of dates and run an `INSERT ... SELECT` for each, apply the same cleaning to several tables, or branch on the result of a count. It is the wrong tool for row-by-row processing of large data; a cursor loop is a sequence of driver-side steps, not a parallel computation.

> **Pitfall:** a script is not a transaction. If the third of five statements fails, the first two are already committed to their tables (unless each table format provides its own atomic operation). Design each step to be idempotent so you can rerun the script.

**Stored procedures (Spark 4.1).** The DataSource V2 catalog API gained a procedure interface, so a catalog can expose named procedures that you invoke with `CALL catalog.system.proc(...)`. Iceberg uses it for table maintenance (compaction, snapshot expiry, orphan-file removal): `CALL lake.system.rewrite_data_files(table => 'sales.orders')`. What procedures exist is decided by the catalog, not by Spark.

**Metric views (`CREATE VIEW ... WITH METRICS LANGUAGE YAML AS $$ ... $$`).** A metric view stores *measures* (aggregations such as revenue) and *dimensions* (the columns you may group by) as one governed definition. Consumers query it with the measure functions and choose the grouping at query time, so "revenue by country" and "revenue by month" always use the same rule for refunds and currency. It solves the old problem of many dashboards each carrying their own slightly different `SUM`.

**`SET PATH` and qualified built-ins (Spark 4.2).** Function names resolve through a search order, like a shell `PATH`. `SET PATH` lets you control which schemas are searched, and built-in functions can be written fully qualified (for example in the `system.builtin` namespace) so a user-defined function with the same name as a built-in cannot silently replace it. This matters for governance: a shared schema should not be able to redefine `sum`.

::: deeper
**Why SQL UDF inlining wins.** The analyzer replaces a call to a SQL function with its body (parameters substituted as expressions) before optimization. The result is an ordinary expression tree: constant folding, predicate pushdown to the scan and whole-stage code generation all apply. A Python UDF instead appears as `BatchEvalPython` or `ArrowEvalPython` in the plan, a barrier that prevents pushing filters across it and serializes every row. A pandas UDF reduces the cost with Arrow batches but not to zero.

**How scripting executes.** A script is parsed into a tree of statement executors (`SqlScriptingExecution` in the source) that the driver steps through. Variables live in a script-scoped frame; each embedded query runs through the normal `SparkSession.sql` path. Because the logic is on the driver, long loops with tiny statements are dominated by planning and job-submission latency (tens of milliseconds each), not by data work. If you find yourself writing a loop of thousands of iterations, restructure into a set-based statement.

**Stored procedures and catalogs.** A V2 catalog implements `ProcedureCatalog` and returns an `UnboundProcedure`, which Spark binds against the arguments, similar to function resolution. Procedures can accept named arguments, which is why the Iceberg calls use the `table => '...'` form. They run on the driver and typically launch Spark jobs themselves.

**Version notes.** SQL UDFs 4.0, pipe syntax 4.0, recursive CTEs and scripting GA 4.1, procedure API 4.1, metric views, cursors and `SET PATH` 4.2, `JSON_TABLE` 4.3. Verify against the migration guide for the exact cluster version, because these are recent.

> **Interview:** "When would you use SQL scripting rather than an Airflow DAG or a PySpark job?" Model answer: for a few dependent statements that belong with the data (a backfill over a list of dates, a conditional cleanup) and need no external dependencies, retries or scheduling. Anything with cross-system dependencies, backfills over hundreds of partitions that need parallel retries, SLAs or alerting belongs in the orchestrator; scripting has no scheduler and no per-step retry, and a failure mid-script leaves a partially applied state.
:::

::: check
?? Why is a SQL UDF usually faster than the same logic as a Python UDF?
It is inlined into the plan as ordinary expressions, so the optimizer can push filters and generate code through it; a Python UDF is an opaque step that moves rows to a Python worker and back.

?? Is a SQL script atomic?
No. Each statement is its own job and commits independently; make steps idempotent.

?? What problem do metric views address?
Multiple dashboards defining the same measure in slightly different ways; the view keeps measures and dimensions in one governed definition.
:::

::: resources
- Docs: [SQL scripting](https://spark.apache.org/docs/latest/sql-ref-scripting.html) · variables, control flow, handlers and cursors
- Docs: [CREATE FUNCTION](https://spark.apache.org/docs/latest/sql-ref-syntax-ddl-create-function.html) · SQL, Python and JVM function definitions
- Docs: [SQL reference](https://spark.apache.org/docs/latest/sql-ref.html) · includes `CALL`, `CREATE VIEW` and the 4.x additions
- Docs: [Iceberg Spark procedures](https://iceberg.apache.org/docs/latest/spark-procedures/) · the best-known user of the stored procedure API
- Docs: [Spark SQL migration guide](https://spark.apache.org/docs/latest/sql-migration-guide.html) · release-by-release behavior changes
:::

## Catalogs, tables and serving

The catalog decides what a name means and what you may do with it. The first topic follows a table name from the SQL text to files on disk and covers the DDL and row-level statements. The second is the older world, Hive, and the ways Spark serves SQL to other tools.

### Catalogs, tables and DDL

::: plain
A catalog is a library's card index. The card does not hold the book; it says what the book is called, which shelf it is on and what kind of binding it has. A managed table is a book the library owns: throw the card away and the book goes too. An external table is a book on loan that sits on someone else's shelf: throw the card away and the book stays where it was. Spark may use several libraries at once; you say which by putting the library's name first.
:::

[[fig:sql_catalog]]

**Catalogs and the three-level namespace.** Spark 3 introduced the **Catalog Plugin API** (DataSource V2). A table name has up to three parts: `catalog.schema.table`. Spark picks the catalog from the first part and looks the rest up inside it. If you write only `schema.table` or `table`, Spark uses the *current catalog* and *current namespace* (`USE CATALOG`, `USE schema`). A catalog is a class implementing `CatalogPlugin` (usually `TableCatalog`), registered with `spark.sql.catalog.<name>=<class>`, plus any options under `spark.sql.catalog.<name>.<option>`.

- The built-in **`spark_catalog`** is the session catalog. Its metadata lives in an in-memory catalog unless Hive support is enabled, in which case it is a Hive metastore client. `spark.sql.catalogImplementation` is `in-memory` by default (verified on PySpark 4.3.0) and becomes `hive` when you call `enableHiveSupport()`. It is a static setting: it is fixed when the session starts.
- Custom catalogs such as Iceberg's `SparkCatalog` (with `type` set to `hive`, `hadoop` or `rest`), Delta's catalog, Unity Catalog or a Glue-backed catalog plug in as extra named catalogs and are the way to use table formats with their own metadata.
- On Google Cloud, Dataproc Metastore is the managed Hive metastore, and BigLake metastore is the managed REST catalog for Iceberg.

**What a table is to Spark.** A table is a *name* in a catalog that maps to a **provider** (the file format or table format), a **schema**, optional **partitioning**, a **location** and properties. `CREATE TABLE t (...) USING parquet` creates a **data source table**: Spark's own readers and writers, with the Parquet fast paths. `CREATE TABLE ... STORED AS PARQUET` creates a **Hive SerDe table**, which uses Hive's serialization classes unless Spark converts it (`spark.sql.hive.convertMetastoreParquet` and its ORC counterpart exist for exactly this). With no `USING` clause, `spark.sql.sources.default` (`parquet`) is the provider; `spark.sql.legacy.createHiveTableByDefault` is `false`.

**Managed vs external.** A managed table's files live under `spark.sql.warehouse.dir` (default `spark-warehouse` under the working directory; point it at HDFS, MinIO or S3-compatible storage in production), and `DROP TABLE` deletes metadata *and* data. Adding `LOCATION` makes the table external and `DROP TABLE` removes only the metadata. For lakehouse formats the rules are the format's own.

```python
spark.sql("CREATE TABLE sales_m (id INT, country STRING, amount DOUBLE DEFAULT 0.0) USING parquet PARTITIONED BY (country)")
spark.sql("INSERT INTO sales_m (id, country) VALUES (1,'IN')")           # amount filled from DEFAULT
spark.sql("ANALYZE TABLE sales_m COMPUTE STATISTICS FOR COLUMNS id, amount")
spark.sql("DESCRIBE EXTENDED sales_m").show()   # shows Type MANAGED, Provider parquet and, after ANALYZE, a Statistics line with bytes and rows
```

Note that partition columns move to the end of the schema (`id, amount, country`), a Hive-era rule that surprises people who `INSERT ... SELECT *` with columns in another order.

**DDL options.** `PARTITIONED BY` creates directory partitions (Hive-style `country=IN/`); choose low-cardinality columns. `CLUSTERED BY (col) INTO n BUCKETS` buckets files by hash so joins and aggregations on that column can skip the shuffle (see [Joins](#joins)). **Default column values** (Spark 3.4) fill omitted columns on `INSERT`. **Generated columns** and **table constraints** (`CHECK`, `PRIMARY KEY` and `FOREIGN KEY` declarations; DataSource V2, Spark 4.1) depend on the table format: a constraint is enforced only if the connector implements it. Plain Parquet tables do not support them.

**Row-level statements.** `MERGE INTO`, `UPDATE` and `DELETE` need a table whose connector supports row-level operations: Delta Lake, Apache Iceberg and Apache Hudi do; a Parquet or ORC directory does not. On 4.3.0 `UPDATE` on a `USING parquet` table fails with `UNSUPPORTED_FEATURE.TABLE_OPERATION`. A typical upsert is `MERGE INTO silver.customers t USING updates s ON t.customer_id = s.customer_id WHEN MATCHED AND s.op = 'D' THEN DELETE WHEN MATCHED THEN UPDATE SET * WHEN NOT MATCHED AND s.op != 'D' THEN INSERT *`. Spark 4.2 adds `INSERT INTO ... REPLACE ON` and `REPLACE USING` (SPARK-56001) (replace the target rows that match, then insert) and `WITH SCHEMA EVOLUTION` (let new source columns extend the target schema; on `MERGE` since 4.0, SPARK-47627, and accepted on `INSERT` in the current grammar). See [Data sources, file formats and layout](#io) and the [Data Engineering lakehouse chapter](index.html#lakehouse) for how the formats implement this.

**Statistics.** The optimizer's choices (broadcast or not, join order) rest on size estimates. With no statistics it knows only file sizes and guesses selectivity. `ANALYZE TABLE t COMPUTE STATISTICS` records row count and size; `... FOR COLUMNS a, b` adds distinct counts, min, max, null counts and lengths; `spark.sql.statistics.histogram.enabled` (off by default) adds histograms. Join reordering needs `spark.sql.cbo.enabled=true` and `spark.sql.cbo.joinReorder.enabled=true`; both default to `false` (verified on 4.3.0). `spark.sql.autoBroadcastJoinThreshold` (10 MB by default) compares against these estimates. AQE corrects many mistakes at run time, but accurate statistics still help the first plan.

**Recovering partitions.** If a job writes files directly into `.../country=IN/` folders, a Hive-style partitioned table does not know about the new partitions until they are registered: queries silently miss the data. Run `MSCK REPAIR TABLE t` or `ALTER TABLE t RECOVER PARTITIONS` (it lists the folders and adds the missing ones). Writing through Spark (`INSERT`, `saveAsTable`) registers partitions for you. Delta and Iceberg avoid the problem because their own log, not a directory listing, is the source of truth.

> **Pitfall:** `DROP TABLE` on a managed table in a shared warehouse deletes data for everyone; and a `CREATE TABLE` without `LOCATION` pointing at a path that already has files creates a *managed* table in the default location, not a view of those files. Add `LOCATION` or use `CREATE EXTERNAL TABLE`.

::: deeper
**Resolution path.** `CatalogManager` keeps the registered plugins and the current catalog; the analyzer rule `ResolveCatalogs` and the `LookupCatalog` extractors split `a.b.c` into catalog and identifier. If the first part is not a registered catalog name, Spark treats the name as `schema.table` in the current catalog. `spark_catalog` is special: Delta and others replace it with a wrapper that delegates to the built-in session catalog (`DelegatingCatalogExtension`) so they can handle their own tables and pass the rest through.

**Row-level operations in V2.** For `MERGE`, `UPDATE` and `DELETE` Spark builds a plan in which the connector says how to rewrite: either rewrite whole groups of files that contain changed rows (copy-on-write) or write delete and update records (merge-on-read), via the `SupportsRowLevelOperations` interface and the `RowLevelOperation` it returns. Spark itself computes which rows change; the format decides the physical layout. That split explains why one `MERGE` text has very different costs on Delta, Iceberg and Hudi tables.

**Hive metastore and partition cost.** With a Hive metastore, partition pruning lists partitions through the metastore. `spark.sql.hive.metastorePartitionPruning` is `true` so predicates are pushed to the metastore rather than fetching every partition; even so, tables with millions of partitions make planning slow, which is a main reason lakehouse formats keep partition metadata in their own files.

**CBO limits.** Statistics go stale as data changes (`spark.sql.statistics.size.autoUpdate.enabled` is `false` by default), filters on non-analyzed columns fall back to default selectivity, and nested or computed columns have no statistics. This is why many teams leave CBO off and rely on AQE plus broadcast hints, and why analyzing the join keys of the biggest dimension tables is the highest-value subset.

> **Interview:** "Your daily job writes Parquet into `dt=...` folders. Next morning the dashboard shows yesterday as missing, although the files exist. Why, and what are the options?" Model answer: the table is a Hive-style partitioned table and the new partition was never registered in the catalog; reads use the catalog's partition list, not the folder. Short term, `MSCK REPAIR TABLE` or `ALTER TABLE ... ADD PARTITION` after the write. Better, write with `INSERT OVERWRITE` or `saveAsTable` through Spark so the commit registers the partition, or move to Iceberg or Delta where the table log makes the new files visible atomically, and where `MERGE` or `REPLACE ON` handles late data.
:::

::: check
?? What happens to files when you `DROP TABLE` a managed table and an external table?
Managed: metadata and files are deleted. External: only metadata is removed.

?? Why does `MERGE INTO` fail on a table created `USING parquet`?
The Parquet connector does not support row-level operations; use Delta, Iceberg or Hudi.

?? A query on a partitioned table misses yesterday's data although the folder exists. What do you run?
`MSCK REPAIR TABLE` (or `ALTER TABLE ... RECOVER PARTITIONS`) to register the partition in the catalog.
:::

::: resources
- Docs: [Data definition statements](https://spark.apache.org/docs/latest/sql-ref-syntax.html#ddl-statements) · every `CREATE`, `ALTER`, `DROP`, `ANALYZE` and `MSCK` form
- Article: [Spark Internals stories: What is a table to Spark?](https://vinodkc.github.io/sparklearning/catalog/what_is_a_table_to_spark.html) · Vinod KC on tables, providers and catalogs
- Article: [Spark Internals stories: Unity Catalog](https://vinodkc.github.io/sparklearning/catalog/unity_catalog.html) · Vinod KC on a three-level catalog in practice
- Docs: [The Internals of Spark SQL: Catalog Plugin API](https://books.japila.pl/spark-sql-internals/connector/catalog/) · `CatalogPlugin`, `TableCatalog` and the V2 interfaces
- Docs: [Iceberg Spark configuration](https://iceberg.apache.org/docs/latest/spark-configuration/) · how `spark.sql.catalog.<name>` is set up for Hive, Hadoop and REST catalogs
- Docs: [ANALYZE TABLE](https://spark.apache.org/docs/latest/sql-ref-syntax-aux-analyze-table.html) · table and column statistics
:::

### Hive and the distributed SQL engine

::: plain
Hive is the old library catalog that most big data tools still know how to read, so Spark can borrow its card index. The Thrift server is a reception desk: BI tools walk up, say what they want in a standard way (JDBC or ODBC), and the desk passes the request to Spark's workers and hands back the answer. Spark Connect is a newer, thinner desk that speaks a different language (gRPC) and works with more kinds of visitors.
:::

[[fig:sql_serve]]

**Hive metastore integration.** Calling `enableHiveSupport()` (or `--conf spark.sql.catalogImplementation=hive`) makes `spark_catalog` a client of a **Hive metastore**: a service over a relational database (PostgreSQL or MySQL in practice) that stores databases, tables, partitions and column statistics. Spark reads `hive-site.xml` from its conf directory to find it (`hive.metastore.uris` for a remote metastore). Spark bundles a Hive client; to talk to a different metastore version you set `spark.sql.hive.metastore.version` and `spark.sql.hive.metastore.jars`. Without Hive support the in-memory catalog lives and dies with the application, and managed table data goes to `spark.sql.warehouse.dir`; both are fixed at session creation.

**Hive SerDe tables vs data source tables.** Data source tables (`USING parquet`, `USING delta`) use Spark's readers. Hive SerDe tables (`STORED AS ...`, or tables created by Hive) go through Hive's serialization classes, which are slower and lack some Spark optimizations; for Parquet and ORC Spark converts them to its native readers by default. If the same metastore is shared with Hive or Trino, check which engine's metadata conventions you are writing.

**The Thrift JDBC/ODBC server.** `sbin/start-thriftserver.sh` starts a long-running Spark application that implements the HiveServer2 protocol (default port 10000, `hive.server2.thrift.port`). BI tools (Tableau, Superset, DBeaver) and `beeline` connect over JDBC or ODBC and run SQL. All sessions share one driver and one set of executors, so concurrent queries compete for the same resources; temporary views are per session, global temporary views are shared. Because results flow through the driver, huge result sets are a problem; `spark.sql.thriftServer.incrementalCollect` (default `false`) fetches results partition by partition to ease driver memory, at the cost of speed.

**The `spark-sql` CLI.** `bin/spark-sql` is a shell where each invocation is its own driver. It is a convenient way to test SQL against a metastore, and `spark-sql -f file.sql` runs a script, but it is not a service.

**Spark Connect JDBC driver (Spark 4.1).** Spark Connect splits the client from the driver: the client sends logical plans over gRPC to a Connect server, which runs them. Spark 4.1 added a JDBC driver that speaks this protocol. It is the newer alternative to the HiveServer2-compatible Thrift server: one protocol shared with the Python, Scala and other thin clients, which can be put behind ordinary HTTP/2 load balancers, instead of the older Hive protocol. On YARN or Kubernetes you run the Connect server as a normal Spark application.

> **Tip:** the Thrift server is a single point of failure and a shared driver. For many users, run several instances per team with `spark.scheduler.mode=FAIR` pools, or use a dedicated SQL engine (Trino) on the same lakehouse tables and keep Spark for ETL.

::: deeper
**Why the Thrift server is more than a wrapper.** `HiveThriftServer2` embeds a `SparkSQLCLIService` that creates one `SparkSession` per JDBC session sharing the same `SparkContext`. The UI tab "JDBC/ODBC Server" shows sessions and statements. A long statement ties up its driver thread and executors, so one runaway query can starve a dashboard; fair scheduler pools per user group are the standard mitigation.

**Metastore as a bottleneck.** Every table lookup, partition listing and statistics call is a metastore round trip over Thrift, backed by a database. Planning a query over a table with hundreds of thousands of partitions can take longer than running it. Lakehouse formats move this metadata into manifest files on object storage; see the [Data Engineering lakehouse chapter](index.html#lakehouse).

**Connect and catalogs.** With Spark Connect the catalog configuration lives on the *server*. A thin client cannot register a plugin class; the cluster operator decides which `spark.sql.catalog.*` entries exist. That is a governance benefit.

> **Interview:** "BI users complain the Thrift server is slow at 9 am. What do you check?" Model answer: first the JDBC/ODBC Server tab and the Executors tab to see whether queries are queued behind each other (one shared application), then result sizes (a `SELECT *` collected through the driver), the metastore latency during planning, and scheduler pools. Fixes: fair scheduler pools per team, dynamic allocation limits, caching or pre-aggregated tables for the dashboards, `incrementalCollect` for big extracts, and ultimately a serving engine built for concurrency for interactive dashboards.
:::

::: check
?? What decides whether Spark keeps table metadata in memory or in a Hive metastore?
`spark.sql.catalogImplementation`, set to `hive` by `enableHiveSupport()`; the default is `in-memory`, and it cannot change after the session starts.

?? Why do all JDBC users of one Thrift server affect each other?
They share one Spark application: one driver and one pool of executors.

?? What does the Spark Connect JDBC driver replace?
The HiveServer2-protocol route through the Thrift server, with the Spark Connect gRPC protocol.
:::

::: resources
- Docs: [Hive tables](https://spark.apache.org/docs/latest/sql-data-sources-hive-tables.html) · metastore connection, SerDe options and metastore version settings
- Docs: [Distributed SQL engine](https://spark.apache.org/docs/latest/sql-distributed-sql-engine.html) · the Thrift JDBC/ODBC server and the `spark-sql` CLI
- Docs: [The Internals of Spark SQL: Hive integration](https://books.japila.pl/spark-sql-internals/hive-integration/) · `HiveSessionCatalog`, SerDe tables and conversion rules
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · the client and server architecture
- Docs: [Spark Thrift server source](https://github.com/apache/spark/tree/master/sql/hive-thriftserver) · `HiveThriftServer2` and its session handling
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Temp view vs global vs table | Session-only plan, application-wide (`global_temp.`), persistent in the catalog; only tables hold data |
| Parameters | `:name` with `args={}` or `?` with a list; `IDENTIFIER(:tbl)` for names; never f-strings |
| Recursive CTE | `WITH RECURSIVE`, anchor `UNION ALL` recursive member, 4.1; guard against cycles |
| Subquery rewrites | `IN`/`EXISTS` become semi joins, `NOT EXISTS` an anti join, `NOT IN` a null-aware anti join |
| Pipe syntax | `FROM t \|> WHERE \|> AGGREGATE ... GROUP BY`, 4.0; same plan, easier to read |
| `QUALIFY` | Filter on window results (4.2); make the window `ORDER BY` total |
| Evaluation order | FROM/JOIN, WHERE, GROUP BY, HAVING, windows, SELECT, DISTINCT, ORDER BY, LIMIT |
| NULL | `=` gives UNKNOWN; compare with `<=>` or `IS NOT DISTINCT FROM`; `NOT IN` with a NULL returns nothing |
| Set operators | `UNION ALL` free; `UNION` shuffles; `INTERSECT`/`EXCEPT` use semi/anti joins; DataFrame `union` is `UNION ALL` |
| SQL UDFs | Inlined and optimized (4.0), unlike Python UDFs |
| SQL scripting | `BEGIN ... END`, driver-side control flow, GA 4.1, not atomic |
| Name resolution | `catalog.schema.table`; `spark.sql.catalog.<name>`; built-in `spark_catalog` |
| Managed vs external | `DROP` deletes data for managed tables only |
| Row-level DML | `MERGE`, `UPDATE`, `DELETE` need Delta, Iceberg or Hudi, not Parquet |
| Statistics | `ANALYZE TABLE ... FOR COLUMNS`; CBO and join reorder are off by default |
| Partitions | `MSCK REPAIR TABLE` after writing folders directly |
| Serving SQL | Thrift server (shared driver), `spark-sql` CLI, Spark Connect JDBC driver (4.1) |

### Practice

::: try
**1. Latest row.** Table `events(user_id, ts, payload)`. Return the latest event per user, in the pipe syntax and in the classic form with `QUALIFY`. State what must be true of the ordering so the result is deterministic.
:::

?? A solution to 1
Classic: `SELECT * FROM events QUALIFY row_number() OVER (PARTITION BY user_id ORDER BY ts DESC, event_id DESC) = 1`. Pipe: `FROM events |> SELECT *, row_number() OVER (PARTITION BY user_id ORDER BY ts DESC, event_id DESC) AS rn |> WHERE rn = 1 |> DROP rn`. The window ordering needs a unique tie-breaker (here `event_id`) or ties on `ts` give an arbitrary row. If only some columns are needed, `max_by(payload, ts) ... GROUP BY user_id` is cheaper.

::: try
**2. The vanishing rows.** `SELECT c.id FROM customers c WHERE c.id NOT IN (SELECT customer_id FROM orders)` returns nothing, although many customers have no orders. Explain and fix, then explain what changes in the plan.
:::

?? Answer to 2
`orders.customer_id` contains at least one NULL, so `c.id NOT IN (...)` is UNKNOWN for every row. Use `WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id)` or add `WHERE customer_id IS NOT NULL` to the subquery. The plan changes from a null-aware left anti join to an ordinary left anti join, which can use a hash join and be broadcast.

::: try
**3. Pick the table type.** A partner drops Parquet files into `s3a://landing/orders/dt=YYYY-MM-DD/` every night. You need SQL on them without moving the files, and you must not delete the partner's data by mistake. Which DDL do you write, and what must the job do after each delivery?
:::

?? A solution to 3
Create an *external* table: `CREATE TABLE landing.orders (...) USING parquet PARTITIONED BY (dt) LOCATION 's3a://landing/orders'`. `DROP TABLE` then removes only metadata. After each delivery run `MSCK REPAIR TABLE landing.orders` (or `ALTER TABLE ... ADD PARTITION (dt='...')`) so the new partition is registered, and run `ANALYZE TABLE` occasionally on the join keys.

::: try
**4. Production incident.** A nightly `MERGE INTO` into a table created with `USING parquet` was added to the pipeline and now fails in the test environment but "worked" in a notebook. The notebook used Spark 3.5 against a Delta table. Diagnose and propose a fix.
:::

?? A solution to 4
The notebook table was Delta, which supports row-level operations; the new table is plain Parquet and has no row-level connector, so Spark rejects `MERGE` with an unsupported table operation. Fix: create the target as Delta or Iceberg (or Hudi) and let that catalog own it. If the platform must stay on Parquet, rewrite the affected partitions with `INSERT OVERWRITE` using a dynamic partition overwrite, which is coarser and not atomic across partitions. Also confirm Spark versions: syntax such as `REPLACE ON` or `WITH SCHEMA EVOLUTION` needs 4.2.

### What comes next

Queries and tables are only as useful as the data underneath them. The next section, [Data sources, file formats and layout](#io), moves below the catalog to the files themselves: how Parquet, ORC, Avro, JSON and CSV are read and written, how partitioning and file sizing change performance, and how Spark talks to HDFS, MinIO and other object storage.
