This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why an optimizer at all

::: plain
You describe *what* you want; Catalyst decides *how* to compute it. Because DataFrame and SQL operations are declarative and their expressions are visible to Spark, Catalyst can reorder, combine and simplify them. That is the main reason DataFrame code is faster than equivalent RDD code.
:::

[[fig:catalyst]]

### The four phases

Take this query:

```python
q = (spark.table("orders")
     .join(spark.table("users"), "user_id")
     .filter(F.col("country") == "IN")
     .select("order_id", "amount", "name"))
```

**1. Parsing → unresolved logical plan.** A tree of operators (Project, Filter, Join, two relations) where names like `country` are just strings.

**2. Analysis → analyzed logical plan.** The Analyzer looks up `orders` and `users` in the catalog, resolves `country` to a specific column of `users`, checks types and resolves functions. Misspelled columns fail here with an `AnalysisException`.

**3. Logical optimization → optimized logical plan.** Rule batches rewrite the tree repeatedly until nothing changes:

- **Predicate pushdown:** the `country = 'IN'` filter moves below the join onto `users`, and then into the `users` scan.
- **Column pruning:** only `order_id`, `amount`, `user_id` are read from orders and `user_id`, `name`, `country` from users.
- **Constant folding, boolean simplification, combining filters and projections, null propagation.**
- `IsNotNull(user_id)` filters are inferred on both sides, because an inner join on a null key can never match.

**4. Physical planning → physical plan.** Strategies map logical operators to physical ones. The key decision here is the join algorithm: if the filtered `users` side is estimated under 10 MB, a **broadcast hash join**; otherwise **sort-merge join**. Then **whole-stage code generation** fuses chains of operators into compiled functions.

```python
q.explain(mode="extended")   # parsed, analyzed, optimized and physical plans
q.explain(mode="formatted")  # readable physical plan with node details
```

With AQE (on by default), the physical plan is only a starting point: Spark re-optimizes it at runtime after each shuffle, using real sizes.

### Reading a physical plan

```text
AdaptiveSparkPlan isFinalPlan=false
+- Project [order_id, amount, name]
   +- BroadcastHashJoin [user_id], [user_id], Inner, BuildRight
      :- Filter isnotnull(user_id)
      :  +- FileScan parquet orders [order_id,user_id,amount]
      :       PushedFilters: [IsNotNull(user_id)], ReadSchema: struct<order_id:bigint,user_id:bigint,amount:decimal(12,2)>
      +- BroadcastExchange HashedRelationBroadcastMode(...)
         +- Filter ((country = IN) AND isnotnull(user_id))
            +- FileScan parquet users [user_id,name,country]
                 PushedFilters: [EqualTo(country,IN), IsNotNull(user_id)]
```

What to check, from the leaves up:

- **FileScan**: `PushedFilters` (reached the source), `PartitionFilters` (directory pruning), `ReadSchema` (columns actually read).
- **Exchange**: every one is a shuffle and a stage boundary. `hashpartitioning(k, 200)` for joins and aggregations, `rangepartitioning` for global sorts, `SinglePartition` for operations that need all data in one place.
- **BroadcastExchange** vs **ShuffleExchange**: a broadcast avoids shuffling the large side.
- **HashAggregate pairs**: `partial_sum` before an Exchange and `sum` after it.
- **`*(n)` prefixes** in the text plan mark operators fused into whole-stage codegen stage n.
- **`AdaptiveSparkPlan isFinalPlan=false`** means you are seeing the initial plan. Look at the SQL tab after the query runs for the final one.

> **Tip:** Count the Exchanges. Most optimization work is removing one (broadcast, pre-partitioned data) or shrinking what goes into it (filter, project and pre-aggregate earlier).

### Runtime filtering: DPP and bloom filters

**Dynamic partition pruning.** Consider a fact table partitioned by `date_key` joined to a small `dates` dimension filtered to "last week". At planning time Spark does not know which `date_key` values survive. With DPP, it first evaluates the dimension side, then uses the resulting keys as a partition filter on the fact table, reading only those partitions. You see it in the plan as `dynamicpruningexpression(...)` in the fact scan's `PartitionFilters`.

**Runtime bloom filters.** For shuffle joins where one side has a selective filter, Spark builds a bloom filter from that side's join keys and applies it to the other side *before* its shuffle, so far fewer rows are shuffled (`spark.sql.optimizer.runtime.bloomFilter.enabled`, on by default).

### Statistics and cost

Estimates start from file sizes and are adjusted by guessed selectivity, which can be badly wrong after filters and joins. Table and column statistics (`ANALYZE TABLE ... COMPUTE STATISTICS FOR COLUMNS ...`) make estimates better; `spark.sql.cbo.enabled=true` (off by default) uses them to reorder multi-way joins. `explain(mode="cost")` shows the estimates Catalyst used. In practice AQE's runtime statistics fix many bad estimates, which is why CBO is less critical than it once was.

### What blocks the optimizer

- **Python UDFs**: opaque, so no pushdown through them and no codegen around them.
- **Casts on columns in filters**: `CAST(id AS STRING) = '42'` may not push down; compare with the right type instead.
- **Non-deterministic expressions** (`rand()`, some UDFs): cannot be moved or duplicated.
- **Cached DataFrames**: the cache boundary stops pushdown into the original source, since Spark reads the cache instead.
- **Huge plans**: hundreds of `withColumn` calls or unions make analysis and optimization slow.

### Check yourself

::: check
?? Walk through Catalyst's phases for a filter on a joined table.
Parse to an unresolved plan, resolve names against the catalog, push the filter below the join and into the scan and prune columns, then choose physical operators (for example broadcast hash join) and generate code; AQE may re-plan at runtime.

?? Where in `explain` output do you confirm that a filter reached Parquet?
In the FileScan node's PushedFilters (and PartitionFilters for partition columns).

?? What does dynamic partition pruning do and when does it apply?
It uses join keys from a filtered dimension at runtime to prune partitions of a partitioned fact table in the same join.

?? Why can a query with a cached DataFrame read more data than the same query without caching?
The cache is a boundary: filters added later cannot be pushed into the original source, so the full cached data is scanned.

?? What does `isFinalPlan=false` mean?
It is AQE's initial plan; the final plan, after runtime re-optimization, is visible in the SQL tab once the query has run.

?? Name three things that prevent predicate pushdown.
Filters on UDF results, casts on the filtered column, non-deterministic expressions, and filters applied after a cache boundary.
:::

## Planning phases

The essentials of this area, one topic at a time.

### Parsing to an unresolved logical plan

SQL text or DataFrame calls become a tree of logical operators whose columns and tables are not yet verified.

### Analysis: resolving columns and tables against the catalog

The Analyzer looks up tables, resolves column names and types and functions. Errors here are AnalysisExceptions, such as an unresolved column.

### Logical optimization: rule batches run to fixed point

The Optimizer applies batches of rewrite rules repeatedly until the plan stops changing: pushing filters down, pruning columns, folding constants and simplifying expressions.

### Physical planning: strategies generate physical plans; cost and hints choose one

SparkPlanner strategies turn logical operators into physical ones, for example choosing a join algorithm based on hints and size estimates.

### Code generation and the final RDD DAG

Physical operators are fused into generated Java code per stage and executed as RDDs.

### `QueryExecution`: `logical`, `analyzed`, `optimizedPlan`, `sparkPlan`, `executedPlan`

Every DataFrame has a QueryExecution exposing each planning stage, which `explain(extended=True)` prints.

## Optimizer rules to know by name

The essentials of this area, one topic at a time.

### Predicate pushdown and `PushDownPredicates`

Moves filters as close to the data source as possible, ideally into the scan, so less data is read.

### Column pruning

Removes columns no later operator needs, so columnar sources read fewer columns.

### Constant folding and null propagation

Evaluates constant expressions once at planning time and simplifies expressions involving literal nulls.

### Combining filters and projections; collapsing projects

Merges adjacent filters and selects into single operators.

### Boolean simplification

Simplifies conditions such as `true AND x` to `x`.

### Join reordering (cost-based, with `spark.sql.cbo.enabled`)

With CBO enabled and table statistics available, Spark reorders multi-way inner joins to keep intermediate results small. CBO is off by default.

### Dynamic partition pruning (DPP)

When a partitioned fact table is joined to a filtered dimension, Spark uses the dimension's join keys at runtime to skip fact partitions.

### Runtime bloom filter joins (`spark.sql.optimizer.runtime.bloomFilter.enabled`)

Builds a bloom filter from the selective side of a shuffle join and applies it to the other side before the shuffle, cutting shuffle data. On by default.

### `ReplaceHashWithSortAgg` (on by default in 4.3)

Replaces a hash aggregate with a sort aggregate when the input is already sorted by the grouping keys, saving memory.

### Excluding rules with `spark.sql.optimizer.excludedRules`

Disables specific optimizer rules by name, mainly for debugging a bad plan.

## Statistics and cost

The essentials of this area, one topic at a time.

### Size-in-bytes estimates and why they are often wrong

Without statistics, sizes come from file sizes and guesses after filters, so a broadcast decision can be wrong in either direction. AQE corrects this at runtime.

### Table and column statistics, histograms

`ANALYZE TABLE t COMPUTE STATISTICS FOR COLUMNS ...` stores row counts, distinct counts, min, max, nulls and optional histograms.

### `explain(mode='cost')`

Shows the size and row-count estimates Catalyst used for each node.

### DataSource V2: pushdown of filters, aggregates, limits, joins (4.1) and TABLESAMPLE (4.2)

Connectors that implement DSv2 push work into the source, for example a JDBC source computing an aggregate in the database.

## Reading plans

The essentials of this area, one topic at a time.

### Exchange (hashpartitioning, rangepartitioning, SinglePartition, RoundRobin)

Every Exchange is a shuffle and a stage boundary. Count them to estimate cost.

### `*(n)` stage markers for whole-stage codegen

Operators prefixed with the same `*(n)` are fused into one generated function.

### BroadcastExchange vs ShuffleExchange

BroadcastExchange collects a small side and sends it to all executors; ShuffleExchange repartitions data across the cluster.

### AdaptiveSparkPlan, `isFinalPlan`, AQEShuffleRead

With AQE the plan is wrapped in AdaptiveSparkPlan; `isFinalPlan=false` means you are looking at the initial plan. AQEShuffleRead nodes show coalesced or split partitions.

### FileScan: PushedFilters, PartitionFilters, ReadSchema

Check these to confirm that filters reached the data source and that only needed columns are read.

### HashAggregate partial/final pairs around an Exchange, and fallback to sort-based aggregation under memory pressure

A `partial_` aggregate runs before the shuffle and a final aggregate after it. Under memory pressure, hash aggregation spills and falls back to sort-based aggregation.

### Expand operator: multiple `countDistinct` columns, `rollup`, `cube` and why they multiply rows

Expand duplicates each input row once per grouping set or distinct column, so several distinct counts in one query can multiply data volume.

### Window operator: needs a shuffle plus sort; windows with the same spec share one

Different partition or order specs each add a shuffle and sort, so group window expressions by spec.

### Sort: global `orderBy` uses range partitioning (an extra sampling job) vs `sortWithinPartitions`

A global sort samples the data to compute range boundaries, shuffles by range, then sorts each partition.

### Generate (explode) and BatchEvalPython / ArrowEvalPython nodes for Python UDFs

Generate marks explode; the Python nodes mark where rows leave the JVM for Python workers.
