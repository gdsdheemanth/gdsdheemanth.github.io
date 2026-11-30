This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Catalyst below the four-phase diagram

::: plain
The Catalyst lesson explains the phases: parse, analyze, optimize, plan, generate code. This lesson opens each phase and names the machinery inside it, so you can answer follow-ups like "which rule pushed that filter?", "where did this Exchange come from?" or "why is there no codegen marker on this operator?".
:::



### QueryExecution: one object, many plans

Every DataFrame holds a `QueryExecution`. Its plans are computed lazily and cached:

| Plan | Produced by | What changes |
|---|---|---|
| `logical` | parser or DataFrame API | unresolved names, as written |
| `analyzed` | Analyzer | tables, columns, functions and types resolved |
| `withCachedData` | cache manager | subplans that match a cached DataFrame replaced by `InMemoryRelation` |
| `optimizedPlan` | Optimizer | rewritten by rule batches |
| `sparkPlan` | SparkPlanner | physical operators chosen |
| `executedPlan` | preparation rules (and AQE) | exchanges, sorts, codegen stages, reuse |
| `toRdd` | `executedPlan.execute()` | the RDD graph the DAGScheduler runs |

`df.explain("extended")` prints the parsed, analyzed, optimized and physical plans. `withCachedData` explains a common surprise: a cache is used only if a later query produces the **same analyzed subplan**, so a cache created on `df.filter(a).filter(b)` is not used by `df.filter(b).filter(a)`: the results are equal, but the analyzed trees differ.

### Rule executors

The Analyzer and the Optimizer are both `RuleExecutor`s: an ordered list of **batches**, each a list of rules with a strategy:

- **`Once`**: run the batch a single time.
- **`FixedPoint(n)`**: run the batch repeatedly until the plan stops changing or `n` iterations pass. The analyzer's limit is `spark.sql.analyzer.maxIterations` (100); a plan that never converges logs a warning or fails.

A rule is a partial function from plan to plan, applied with `transform` over the tree. Rules are small and composable: one rule pushes a filter one step down, and the fixed-point loop repeats it until the filter cannot move further.

#### Analyzer

| Rule | What it resolves | Typical error when it cannot |
|---|---|---|
| `ResolveRelations` | table and view names via the catalog | `TABLE_OR_VIEW_NOT_FOUND` |
| `ResolveReferences` | column names to attributes with unique ids | `UNRESOLVED_COLUMN` |
| `ResolveFunctions` | built-in, temporary and persistent functions | `UNRESOLVED_ROUTINE` |
| `ResolveAliases`, `ResolveSubquery` | auto-generated aliases; subquery plans | |
| Type coercion (`ImplicitTypeCasts` and related rules; an ANSI rule set when ANSI mode is on, the default since 4.0) | inserts casts so operator inputs match | `DATATYPE_MISMATCH` |

After the batches finish, `CheckAnalysis` walks the plan and raises the `AnalysisException` for anything still unresolved or invalid. These error classes are what you see in Spark 3.4+ and 4.x messages.

#### Optimizer

Rules you should be able to name with an example:

| Rule | Effect |
|---|---|
| `PushDownPredicates` | moves filters below projections, joins and unions, toward the scan |
| `ColumnPruning` | removes columns no operator needs, down to the scan |
| `CollapseProject`, `CombineFilters` | merge adjacent projections and filters |
| `ConstantFolding`, `NullPropagation`, `BooleanSimplification` | evaluate constant expressions at plan time |
| `InferFiltersFromConstraints` | adds `IS NOT NULL` and join-key filters derived from join conditions |
| `EliminateOuterJoin` | turns an outer join into an inner join when a later filter rejects the null-extended rows |
| `LimitPushDown` | pushes limits through unions and outer joins |
| `ReorderJoin` | puts joins with conditions first; cost-based reordering when CBO and join reorder are on |
| `OptimizeIn` | turns `IN` lists longer than `spark.sql.optimizer.inSetConversionThreshold` (10) into an `InSet` hash lookup |
| `RewritePredicateSubquery` | turns `IN` and `EXISTS` subqueries into semi and anti joins |

`EliminateOuterJoin` explains a classic interview trap: a `WHERE right.col = 'x'` after a `LEFT JOIN` silently makes it an inner join, and the optimizer rewrites it as one.

```python
spark.conf.set("spark.sql.planChangeLog.level", "WARN")   # log every rule that changed the plan
df = spark.table("orders").join(spark.table("customers"), "customer_id", "left") \
          .where("country = 'DE'")
df.explain("extended")   # the optimized plan shows an Inner join and pushed filters
```

`spark.sql.planChangeLog.level` logs each rule application with before and after plans, the quickest way to see which rule did what. `spark.sql.optimizer.excludedRules` disables rules by class name when you need to confirm an optimizer bug; rules required for correctness are never excluded.

**Extensions.** `spark.sql.extensions` loads `SparkSessionExtensions`, which can inject parser, analyzer, optimizer and planner rules. Delta Lake's `MERGE` support and Iceberg's SQL commands arrive this way.

### Physical planning

[[fig:sqlPrep]]

`SparkPlanner` applies **strategies** in order. Each strategy pattern-matches logical operators and returns physical operators:

| Strategy | Produces |
|---|---|
| `FileSourceStrategy`, `DataSourceV2Strategy` | `FileSourceScanExec` or `BatchScanExec`, with pushed filters and pruned columns |
| `Aggregation` | `HashAggregateExec`, `ObjectHashAggregateExec` or `SortAggregateExec`, usually as partial plus final pairs |
| `JoinSelection` | broadcast hash, shuffled hash, sort-merge, broadcast nested loop or cartesian |
| `Window`, `WindowGroupLimit` | `WindowExec`, and the top-N-per-group limit (3.5) |
| `InMemoryScans` | scans over cached data |
| `BasicOperators` | project, filter, sort, union, limit and the rest |

**Spark uses the first physical plan.** Strategies could return several candidates, but the query planner takes the first one; the Spark source itself notes that only one plan is ever returned. Cost-based thinking happens before (statistics feed the broadcast decision, CBO reorders joins) and after (AQE), not by comparing physical alternatives. Some articles say Spark scores multiple physical plans; it does not.

#### JoinSelection in order

1. Join hints (`BROADCAST`, `SHUFFLE_HASH`, `MERGE`, `SHUFFLE_REPLICATE_NL`), if the join type allows them.
2. Broadcast hash join if one side's estimated size is below `spark.sql.autoBroadcastJoinThreshold` (10 MB) and that side can be the build side for the join type.
3. Shuffled hash join if `spark.sql.join.preferSortMergeJoin` is false and one side is much smaller than the other.
4. Sort-merge join if the equi-join keys are sortable.
5. Without equi-join keys: broadcast nested loop join, or a cartesian product for inner joins.

#### Preparation rules: where Exchanges come from

Physical operators declare what they need from their children:

- `SortMergeJoinExec` requires both children **hash-clustered** on the join keys and **sorted** by them.
- A final `HashAggregateExec` requires its child clustered on the grouping keys.
- A global `SortExec` requires an **ordered** (range) distribution.

**`EnsureRequirements`** compares each requirement with the child's `outputPartitioning` and `outputOrdering` and inserts `ShuffleExchangeExec` and `SortExec` only where they do not match. That single rule explains:

- why two joins on the same key in a row need only one shuffle per side;
- why bucketed tables with matching bucket counts join without a shuffle;
- why storage-partitioned joins on DataSource V2 tables (for example Iceberg tables partitioned by the join key) can skip the exchange.

Then **`CollapseCodegenStages`** wraps chains of codegen-capable operators in `WholeStageCodegenExec` (the `*(n)` markers), and **`ReuseExchangeAndSubquery`** replaces duplicate exchanges and subqueries with `ReusedExchange`.

#### With AQE

When AQE is enabled, `InsertAdaptiveSparkPlan` wraps the plan in `AdaptiveSparkPlanExec`, and the preparation rules run per query stage as stages are created. `OptimizeSkewedJoin` is among them. After each stage finishes, runtime optimizer rules re-plan the stages that have not run yet, using real `MapStatus` sizes:

| Runtime rule | Effect |
|---|---|
| `CoalesceShufflePartitions` | merges small post-shuffle partitions toward `advisoryPartitionSizeInBytes` |
| `OptimizeShuffleWithLocalRead` | after a runtime switch to broadcast join, reads shuffle files from the local executor instead of over the network (`spark.sql.adaptive.localShuffleReader.enabled`) |
| `OptimizeSkewInRebalancePartitions` | splits skewed partitions created by `REBALANCE` hints |
| `PlanAdaptiveDynamicPruningFilters` | reuses broadcast results for dynamic partition pruning |

In the explain output, AQE plans show `AdaptiveSparkPlan isFinalPlan=false` before execution and `isFinalPlan=true` with `AQEShuffleRead` nodes after it.

### Expressions and code generation

Every computation on a column is an **expression tree**: `Add(AttributeReference(price), Literal(1))`. Each `Expression` knows its data type, nullability and whether it is deterministic. Optimizer rules rewrite these trees; `ConstantFolding` replaces any foldable subtree with a `Literal`.

Each expression has two ways to run:

- **`eval(row)`**: interpret the tree for one row, with virtual calls at every node.
- **`doGenCode(ctx, ev)`**: emit Java source that computes the value inline.

Whole-stage codegen asks every operator in a codegen stage to emit code (`produce` and `consume`) and every expression to emit its snippet, then compiles the result with **Janino** into one class per stage with a tight loop. Expressions with no code path use the `CodegenFallback` trait, which calls `eval` from inside the generated code; they still work, only slower.

What makes codegen fall back or stop:

- Compilation failure, for example a generated method exceeding the JVM's 64 KB bytecode limit. With `spark.sql.codegen.fallback` (true), Spark logs a warning and runs the interpreted path.
- More than `spark.sql.codegen.maxFields` (100) fields in a stage's schema: whole-stage codegen is skipped for it.
- Operators that do not support codegen, such as Python UDF evaluation (`BatchEvalPython`, `ArrowEvalPython`). They split the plan into separate codegen stages.

```python
df = spark.range(10).selectExpr("id * 2 + 1 AS x").where("x > 5")
df.explain("codegen")   # prints the generated Java for WholeStageCodegen (1)
```

**Encoders.** Typed Datasets in Scala and Java use an `ExpressionEncoder`: serializer expressions turn a JVM object into an `InternalRow` and deserializer expressions turn it back. A typed lambda (`ds.map(o => ...)`) forces deserialize, call, serialize for every row, and the optimizer cannot see inside it. PySpark has no encoders; Python code sees rows only through pickling or Arrow in UDFs, which is why the Python API has DataFrames but no typed Datasets.

### Subqueries, windows and aggregations

**Subqueries.** `RewritePredicateSubquery` turns `IN (subquery)` and `EXISTS` into left semi joins and `NOT EXISTS` into a left anti join. `NOT IN` becomes a **null-aware** anti join: if the subquery returns any NULL, `x NOT IN (...)` is never true, so no rows come back. A correlated scalar subquery becomes an aggregate plus a left outer join; an uncorrelated scalar subquery runs as its own job, and its single value is substituted into the main plan.

**Windows.** `WindowExec` needs every row of a window partition in one task, so the planner requires a shuffle on the `partitionBy` keys and a sort on partition plus order keys. Each partition's rows are buffered, spilling to disk above `spark.sql.windowExec.buffer.spill.threshold`. Without `partitionBy`, everything goes to one task, and Spark warns "No Partition Defined for Window operation!". Since 3.5, `WindowGroupLimit` handles the common top-N-per-group pattern (`row_number() ... <= N`) by keeping only the top N rows per group **before** the shuffle as well as after it.

**Aggregations.** Most aggregations run as a partial `HashAggregateExec` before the shuffle and a final one after. `HashAggregateExec` keeps fixed-width buffers in UnsafeRows; `ObjectHashAggregateExec` handles object buffers such as `collect_list` or `percentile`; `SortAggregateExec` is the fallback. When the hash map runs out of memory, hash aggregation sorts and spills what it has and continues as a sort-based aggregation.

> **Interview:** "Where did this Exchange in my plan come from?" Answer with the mechanism: the operator above it (a sort-merge join, a final aggregate, a window) requires its child to be clustered on certain keys, and `EnsureRequirements` inserted a shuffle because the child's output partitioning did not satisfy it. Then say how you would remove it: broadcast the small side, bucket or partition both sides by the key, or reuse a partitioning that already exists.

### Check yourself

::: check
?? List the plans a QueryExecution holds, in order.
Logical (parsed), analyzed, withCachedData, optimized, sparkPlan (physical), executedPlan (prepared), and finally the RDD from `toRdd`.

?? What is the difference between a `Once` batch and a `FixedPoint` batch?
A Once batch runs its rules a single time. A FixedPoint batch repeats its rules until the plan stops changing or the iteration limit (100 by default for the analyzer) is reached.

?? Which component raises AnalysisException for an unknown column, and when?
`CheckAnalysis`, after the analyzer's rule batches have run and the column is still unresolved.

?? Why does a filter on the right table after a LEFT JOIN turn it into an inner join?
A predicate like `right.col = 'x'` is never true for null-extended rows, so `EliminateOuterJoin` rewrites the outer join as an inner join.

?? Does Spark compare the cost of several physical plans and pick the cheapest?
No. Spark takes the first plan the strategies produce. Statistics influence decisions inside strategies (such as broadcasting) and CBO join reordering, and AQE re-plans at runtime, but physical alternatives are not scored.

?? What does EnsureRequirements do?
It compares each operator's required child distribution and ordering with what the child provides, and inserts ShuffleExchangeExec and SortExec only where they do not match.

?? Why might an operator be missing the `*(n)` whole-stage codegen marker?
It does not support codegen (for example Python UDF evaluation), the schema has more than `spark.sql.codegen.maxFields` fields, or compilation failed and Spark fell back to interpreted execution.

?? What does OptimizeShuffleWithLocalRead do?
When AQE converts a sort-merge join into a broadcast join after the shuffle already ran, it lets each task read shuffle files from its own executor instead of fetching them over the network.

?? How does Spark execute `WHERE x NOT IN (SELECT y FROM t)`, and why does a NULL in `y` matter?
As a null-aware anti join. If any `y` is NULL, `x NOT IN (...)` is never true, so the query returns no rows.

?? What does WindowGroupLimit change for top-N-per-group queries?
It keeps only the top N rows per group before the shuffle, so far fewer rows are shuffled and sorted.

?? Why does PySpark have no typed Datasets?
Typed Datasets depend on JVM encoders that convert objects to and from internal rows. Python code cannot use them; Python sees data only through pickled rows or Arrow batches in UDFs.
:::

## QueryExecution and rule executors

The essentials of this area, one topic at a time.

### `QueryExecution` phases

Every DataFrame holds a QueryExecution whose plans are computed lazily: `logical` → `analyzed` → `withCachedData` → `optimizedPlan` → `sparkPlan` → `executedPlan` → `toRdd`. `df.explain("extended")` prints the main ones.

### `RuleExecutor`: batches, `Once` and `FixedPoint`

The analyzer and optimizer are rule executors: ordered batches of rules, each run once or repeatedly until the plan stops changing, up to an iteration limit (100 by default for the analyzer, `spark.sql.analyzer.maxIterations`).

### `withCachedData`: how later queries use `cache()`

After analysis, Spark's cache manager replaces any subplan that matches a cached plan with an `InMemoryRelation`. Matching is by plan, so a later query reuses the cache only if it produces the same analyzed subplan.

### Analyzer rules by name

`ResolveRelations` (tables and views), `ResolveReferences` (columns), `ResolveFunctions`, `ResolveAliases`, `ResolveSubquery`, and type coercion rules such as `ImplicitTypeCasts`. After the batches run, `CheckAnalysis` raises the AnalysisException you see for unresolved columns or type mismatches.

### Optimizer rules worth naming

`PushDownPredicates`, `ColumnPruning`, `CollapseProject`, `ConstantFolding`, `NullPropagation`, `BooleanSimplification`, `CombineFilters`, `InferFiltersFromConstraints`, `LimitPushDown`, `EliminateOuterJoin`, `ReorderJoin`, and `OptimizeIn`, which turns `IN` lists longer than `spark.sql.optimizer.inSetConversionThreshold` (10) into a hash-set lookup (`InSet`).

### Excluding and injecting rules

`spark.sql.optimizer.excludedRules` disables optimizer rules by class name, to debug or work around an optimizer bug (rules needed for correctness cannot be excluded). `spark.sql.extensions` loads `SparkSessionExtensions` that inject custom parser, analyzer, optimizer and planner rules; Delta Lake and Iceberg use this.

## Physical planning and preparation

The essentials of this area, one topic at a time.

### `SparkPlanner` strategies

Strategies turn logical operators into physical ones: `FileSourceStrategy` and `DataSourceV2Strategy` (scans with pushed-down filters), `Aggregation` (hash, object-hash or sort aggregate), `JoinSelection`, `Window` and `WindowGroupLimit`, `InMemoryScans`, `BasicOperators` and a few more.

### The planner takes the first plan, not the cheapest

Strategies can return several candidates, but Spark uses the first physical plan produced; the source still notes that only one plan is ever returned. Cost comes in earlier (statistics in the broadcast decision, CBO join reordering) and later (AQE), not by scoring alternative physical plans.

### `JoinSelection` decision order

Hints first. Then: broadcast hash join if one side is below `spark.sql.autoBroadcastJoinThreshold`; shuffled hash join if `spark.sql.join.preferSortMergeJoin` is false and one side is much smaller; sort-merge join when the equi-join keys are sortable; otherwise broadcast nested loop join or a cartesian product for non-equi joins.

### `EnsureRequirements`: where Exchanges and Sorts come from

Each operator declares the distribution and ordering it needs from its children, for example hash-clustered on the join keys. EnsureRequirements compares this with what the children already provide and inserts `ShuffleExchangeExec` and `SortExec` only where they do not match. That is why bucketed or already-partitioned inputs avoid a shuffle.

### `CollapseCodegenStages` and the `*(n)` markers

Groups adjacent operators that support code generation into a `WholeStageCodegenExec`; the `n` in `*(n)` in explain output is the codegen stage id. Operators without codegen support, such as Python UDF evaluation, break the chain.

### `ReuseExchangeAndSubquery`

When the same exchange or subquery appears twice in a plan, for example in a self-join or a repeated CTE, Spark computes it once; the plan shows `ReusedExchange`.

### AQE's own rule sets

Inside `AdaptiveSparkPlanExec`, preparation rules such as `EnsureRequirements` and `OptimizeSkewedJoin` run as query stages are created. After each stage finishes, runtime rules such as `CoalesceShufflePartitions`, `OptimizeShuffleWithLocalRead` and `OptimizeSkewInRebalancePartitions` re-plan the rest of the query from real sizes.

### Local shuffle read after a runtime switch to broadcast

When AQE turns a sort-merge join into a broadcast join after the shuffle has already run, `spark.sql.adaptive.localShuffleReader.enabled` (true) lets each task read the shuffle files on its own executor instead of fetching them over the network.

## Expressions and code generation

The essentials of this area, one topic at a time.

### Expression trees

Every column computation is a tree of `Expression` nodes (`Literal`, `AttributeReference`, `Add`, `Cast`, `If`, aggregate functions), each with a data type, nullability and determinism flag. Optimizer rules such as constant folding rewrite these trees.

### Interpreted `eval` vs generated `doGenCode`

Each expression can evaluate a row directly with `eval` or emit Java source with `doGenCode`. Expressions that cannot generate code mix in `CodegenFallback`, which calls `eval` from the generated code.

### Janino compiles the generated code at runtime

The Java source for each codegen stage is compiled with Janino and cached. If compilation fails, for example because a method is too large for the JVM, Spark falls back to the interpreted path when `spark.sql.codegen.fallback` is true. Whole-stage codegen is also skipped for very wide schemas, above `spark.sql.codegen.maxFields` (100).

### Seeing the generated code: `explain("codegen")`

Prints the Java source of each whole-stage codegen subtree. Use it to confirm which operators were fused and to spot fallback expressions.

### Encoders and `InternalRow`

Typed Datasets in Scala and Java use an `ExpressionEncoder` to convert JVM objects to and from Spark's internal binary rows. PySpark has no encoders: rows reach Python through pickling or Arrow, which is why the Python API has no typed Dataset.

### `Encoders.kryo` and `Encoders.bean` (Scala and Java)

When a type has no built-in encoder, `Encoders.kryo[T]` stores the whole object as one binary column. It works, but Catalyst cannot prune, filter or generate code on its fields. `Encoders.bean` maps Java beans to columns. In Scala the encoder is resolved implicitly when the code compiles, so an unsupported type fails at compile time with "Unable to find encoder".

## Subqueries, windows and aggregation operators

The essentials of this area, one topic at a time.

### `IN` and `EXISTS` subqueries become semi and anti joins

`RewritePredicateSubquery` turns `IN (subquery)` and `EXISTS` into left semi joins and `NOT EXISTS` into a left anti join. `NOT IN` becomes a null-aware anti join, which is why a single NULL in the subquery makes it return no rows.

### Scalar subqueries

A correlated scalar subquery is rewritten into an aggregate plus a left outer join. An uncorrelated one runs as a separate job, and its single value is substituted into the main plan.

### How `WindowExec` runs

All rows of a window partition must be in one task: Spark shuffles on the partition keys, sorts by partition and order keys, then buffers each partition (spilling if it is large). A window without `partitionBy` moves all data to a single task, and Spark logs a warning.

### `WindowGroupLimit` (3.5)

For top-N-per-group queries (`row_number`, `rank` or `dense_rank` filtered with `<= N`), Spark adds a per-group limit before the shuffle, so far fewer rows are shuffled and sorted.

### Aggregation operators: hash, object hash, sort

`HashAggregateExec` handles fixed-width buffers in UnsafeRows. `ObjectHashAggregateExec` handles object buffers such as `collect_list` or percentiles. `SortAggregateExec` is the fallback. Hash aggregation switches to sort-based aggregation when its map no longer fits in memory, which shows up as spill.

### Subquery reuse and the correlated COUNT bug

`spark.sql.execution.reuseSubquery` (true) runs identical subqueries once. When decorrelating `(SELECT COUNT(*) FROM t WHERE t.k = outer.k)`, the rewrite must return 0, not NULL, for outer rows without matches; Spark adds explicit handling for this classic "count bug".
