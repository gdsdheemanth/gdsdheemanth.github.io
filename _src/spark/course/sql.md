This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### One engine, two front ends

::: plain
Spark SQL and the DataFrame API compile to the same logical plans and run through the same optimizer, so neither is faster. Choose by readability and team habits. You can mix them freely:
:::

```python
orders.createOrReplaceTempView("orders")
top = spark.sql("""
  SELECT country, sum(amount) AS revenue
  FROM orders WHERE ts >= :since
  GROUP BY country ORDER BY revenue DESC LIMIT 10""", args={"since": "2026-11-01"})
```

Named parameter markers (`:since`, Spark 3.4+) are substituted safely, which avoids SQL injection and quoting bugs. `IDENTIFIER(:tbl)` does the same for table names.

### How SQL is evaluated

Interviewers often test the **logical order** in which a SELECT is evaluated, because it explains many errors:

1. `FROM` and `JOIN`
2. `WHERE`
3. `GROUP BY`
4. `HAVING`
5. window functions
6. `SELECT` (expressions and aliases)
7. `DISTINCT`
8. `ORDER BY`
9. `LIMIT` / `OFFSET`

So you cannot filter on a window function in `WHERE` (it does not exist yet); you need a subquery or `QUALIFY`. `HAVING` filters groups after aggregation, `WHERE` filters rows before it.

**NULL and three-valued logic.** Any comparison with NULL is UNKNOWN, and `WHERE` keeps only TRUE rows. `NULL = NULL` is UNKNOWN; `NULL IS NOT DISTINCT FROM NULL` (or `<=>`) is TRUE. `count(col)` skips nulls, `count(*)` does not. `NOT IN (subquery)` returns nothing if the subquery yields a null.

### Modern Spark SQL syntax

```sql
-- Recursive CTE (4.1): walk an org chart
WITH RECURSIVE chain AS (
  SELECT id, manager_id, 1 AS depth FROM employees WHERE id = 42
  UNION ALL
  SELECT e.id, e.manager_id, c.depth + 1 FROM employees e JOIN chain c ON e.id = c.manager_id
)
SELECT * FROM chain;

-- Pipe syntax (4.0): read top to bottom
FROM orders
|> WHERE ts >= DATE'2026-11-01'
|> AGGREGATE sum(amount) AS revenue GROUP BY country
|> ORDER BY revenue DESC;

-- QUALIFY (4.2): filter on a window result
SELECT * FROM orders
QUALIFY row_number() OVER (PARTITION BY user_id ORDER BY ts DESC) = 1;
```

Other recent additions worth knowing by name: lateral column aliases (reuse an alias later in the same SELECT, 3.4), `ASOF JOIN` and `JSON_TABLE` (4.3), the `CHANGES` clause for reading row-level changes between table versions (4.2), metric views (4.2), and SQL scripting with variables, loops and cursors (GA in 4.1, cursors in 4.2).

```sql
BEGIN
  DECLARE d DATE DEFAULT DATE'2026-11-01';
  WHILE d <= DATE'2026-11-07' DO
    INSERT INTO daily_summary SELECT d, count(*) FROM events WHERE event_date = d;
    SET d = d + INTERVAL 1 DAY;
  END WHILE;
END;
```

### Catalogs, databases and tables

Spark resolves names through **catalogs**. The built-in session catalog (`spark_catalog`) is backed by a Hive metastore when Hive support is enabled, or by an in-memory catalog otherwise. DataSource V2 lets you plug in more catalogs, each configured with `spark.sql.catalog.<name>`:

```python
spark.conf.set("spark.sql.catalog.lake", "org.apache.iceberg.spark.SparkCatalog")
spark.conf.set("spark.sql.catalog.lake.type", "rest")
spark.sql("SELECT * FROM lake.sales.orders")   # catalog.schema.table
```

- **Temporary views** live only in the current session. **Global temporary views** live in the `global_temp` schema for the whole application.
- **Managed tables**: Spark owns the data; `DROP TABLE` deletes files. **External tables**: you own the location; `DROP TABLE` removes only metadata.
- `CREATE TABLE t (...) USING parquet PARTITIONED BY (day)` creates a data source table read by Spark's native readers. `STORED AS PARQUET` creates a Hive SerDe table, read by Hive's slower code paths unless converted.

Row-level operations (`MERGE INTO`, `UPDATE`, `DELETE`) work only on tables whose format supports them: Delta Lake, Apache Iceberg and Apache Hudi. Plain Parquet directories do not.

```sql
MERGE INTO silver.customers t
USING updates s ON t.customer_id = s.customer_id
WHEN MATCHED AND s.op = 'D' THEN DELETE
WHEN MATCHED THEN UPDATE SET *
WHEN NOT MATCHED AND s.op != 'D' THEN INSERT *;
```

### Statistics feed the optimizer

The optimizer's choices (broadcast or not, join order) depend on size estimates. Without statistics it only knows file sizes and guesses selectivity. Collect statistics on important tables:

```sql
ANALYZE TABLE sales.orders COMPUTE STATISTICS FOR COLUMNS user_id, country, amount;
DESCRIBE EXTENDED sales.orders;   -- shows the statistics
```

Cost-based join reordering also requires `spark.sql.cbo.enabled=true`, which is off by default. AQE corrects many bad estimates at runtime anyway.

### The distributed SQL engine

Spark can serve SQL to other tools: the **Thrift JDBC/ODBC server** (HiveServer2-compatible) lets BI tools connect over JDBC, and the `spark-sql` CLI runs queries interactively. Spark 4.1 added a JDBC driver for Spark Connect as a newer alternative.

### Check yourself

::: check
?? Why can't you write `WHERE row_number() OVER (...) = 1`?
Window functions are evaluated after WHERE, so the value does not exist yet at that point. Use a subquery or QUALIFY.

?? What does `NULL = NULL` return, and how do you compare nullable keys?
UNKNOWN (null). Use `IS NOT DISTINCT FROM` or the null-safe `<=>` operator.

?? What is the difference between a managed and an external table?
Dropping a managed table deletes its data; dropping an external table removes only metadata and leaves files in place.

?? Why might `MERGE INTO` fail on a table you created with `USING parquet`?
Plain Parquet tables do not support row-level operations; MERGE needs a table format such as Delta, Iceberg or Hudi.

?? How do statistics change query plans?
They give Catalyst accurate size and cardinality estimates, which decide broadcast joins and (with CBO enabled) join order.

?? Why use parameter markers instead of building SQL with f-strings?
They avoid injection and quoting bugs and let Spark treat values as typed literals.
:::

## Querying

The essentials of this area, one topic at a time.

### Temp views vs global temp views vs tables

`createOrReplaceTempView` is visible only in the current session. Global temp views live in the `global_temp` database for the application. Tables are stored in a catalog and persist.

### CTEs and recursive CTEs (4.1)

`WITH` names subqueries for readability. Recursive CTEs (4.1) walk hierarchies such as org charts or graph paths.

### Subqueries: scalar, IN, EXISTS, correlated; `IN` subquery DataFrame API (4.1)

Correlated subqueries are rewritten into joins by the optimizer. Spark 4.1 added a DataFrame API for IN subqueries.

### Parameterized queries with named and positional markers; `IDENTIFIER()` clause

`spark.sql('SELECT * FROM t WHERE id = :id', args={'id': 5})` avoids SQL injection; `IDENTIFIER(:tbl)` safely parameterizes a table name.

### SQL pipe syntax `|>` (4.0) with aggregates in pipe SELECT (4.2)

Write queries top to bottom: `FROM t |> WHERE x > 0 |> AGGREGATE sum(y) GROUP BY k`.

### `QUALIFY`, `ASOF JOIN`, `NEAREST BY` top-K join (4.2), `UNNEST`, `JSON_TABLE` (4.3)

Recent syntax that removes the need for nested subqueries in common patterns.

### Lateral column aliases

Reuse an alias defined earlier in the same SELECT list (3.4+).

### Change data capture reads with the `CHANGES` clause (4.2)

Read row-level inserts, updates and deletes between table versions, for tables whose catalog supports change tracking.

## SQL semantics interviewers test

The essentials of this area, one topic at a time.

### Logical order of evaluation: FROM/JOIN, WHERE, GROUP BY, HAVING, window functions, SELECT, DISTINCT, ORDER BY, LIMIT

Explains why you cannot use a window function in WHERE, or (usually) a SELECT alias in WHERE.

### Three-valued logic with NULL; `IS DISTINCT FROM` and `<=>`

Comparisons with NULL return UNKNOWN, and WHERE keeps only TRUE. `IS DISTINCT FROM` compares with nulls treated as values.

### WHERE vs HAVING vs QUALIFY

WHERE filters rows before grouping, HAVING filters groups after aggregation, QUALIFY filters after window functions.

### UNION vs UNION ALL, INTERSECT, EXCEPT

UNION removes duplicates (a shuffle); UNION ALL does not. In the DataFrame API, `union` behaves like UNION ALL.

### Rewriting correlated subqueries as joins

Interviewers often ask for the join or window-function version of a correlated subquery, which is usually faster and clearer.

## Programmability

The essentials of this area, one topic at a time.

### SQL UDFs and table functions

Functions defined in SQL (4.0) are inlined and optimized, unlike Python UDFs.

### SQL scripting: variables, `IF`, loops, `BEGIN ... END` (GA in 4.1), cursors (4.2)

Procedural logic directly in SQL, enabled by default since 4.1.

### Stored procedures API for catalogs (4.1)

Catalogs can expose procedures callable with `CALL`, for example table maintenance in Iceberg.

### Metric views `CREATE VIEW ... WITH METRICS` (4.2)

Define governed business metrics once and query them consistently.

### `SET PATH` and qualified built-in names (4.2)

Control how unqualified function names resolve, like a search path.

## Catalogs and DDL

The essentials of this area, one topic at a time.

### Session catalog vs Hive metastore vs custom catalogs (Unity, Glue, Iceberg REST)

The session catalog uses the Hive metastore or an in-memory catalog. DataSource V2 catalogs plug in other systems and are configured with `spark.sql.catalog.<name>`.

### Three-level namespace: catalog.schema.table

Refer to tables fully qualified when several catalogs are configured.

### Managed vs external tables

Dropping a managed table deletes its data; dropping an external table only removes metadata.

### `CREATE TABLE ... USING`, `PARTITIONED BY`, `CLUSTERED BY`

`USING parquet` (or delta, iceberg) chooses the format; `PARTITIONED BY` sets directory partitioning; `CLUSTERED BY ... INTO n BUCKETS` sets bucketing.

### Default column values (3.4), generated columns, table constraints (DSv2, 4.1)

Column defaults are filled on insert; constraints such as CHECK are declared for DSv2 tables that support them.

### `MERGE INTO`, `UPDATE`, `DELETE` with DataSource V2 tables

Row-level operations work on table formats that support them (Delta, Iceberg, Hudi), not on plain Parquet directories.

### `INSERT INTO ... REPLACE ON/USING` and `WITH SCHEMA EVOLUTION` (4.2)

Replace matching rows on insert, and allow new columns to evolve the table schema.

### `ANALYZE TABLE ... COMPUTE STATISTICS` and why the optimizer needs it

Table and column statistics let Catalyst estimate sizes for broadcast decisions and join reordering. Without them, estimates come from file sizes only.

### `spark.sql.catalogImplementation`: in-memory unless Hive support is on

Without `enableHiveSupport()`, table metadata lives in an in-memory catalog that disappears with the application, and `spark.sql.warehouse.dir` (default `spark-warehouse` under the working directory) holds managed table data. Both are static settings fixed when the session starts.

### Recovering partitions: `MSCK REPAIR TABLE` / `ALTER TABLE ... RECOVER PARTITIONS`

When files are written straight into Hive-style partition folders, the metastore does not know about new partitions until they are added or repaired, so queries silently miss data. Delta and Iceberg avoid this because the table log, not directory listings, is the source of truth.

## Hive and the distributed SQL engine

The essentials of this area, one topic at a time.

### Hive metastore integration, `spark.sql.warehouse.dir`, Hive SerDe tables vs data source tables

With Hive support, Spark stores table metadata in a Hive metastore. Data source tables (`USING parquet`) use Spark's native readers; Hive SerDe tables (`STORED AS`) use Hive's, which are slower.

### Thrift JDBC/ODBC server and the `spark-sql` CLI

The Thrift server lets BI tools query Spark over JDBC/ODBC; the `spark-sql` CLI runs SQL interactively.

### Spark Connect JDBC driver as the newer alternative (4.1+)

A JDBC driver that speaks the Spark Connect protocol instead of HiveServer2.
