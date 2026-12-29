This section is for engineers who can read an `explain()` output and now want to know which class produced each line of it. It assumes [Catalyst optimizer and query planning](#catalyst) (the parse, analyze, optimize, plan, execute pipeline and the optimizer rules by name), [Physical join strategies](#joinphys) (what the join operators do at run time) and [Adaptive Query Execution (AQE)](#aqe) (runtime re-planning). Senior interviews rarely stop at "Catalyst has four phases". They ask "which rule pushed that filter?", "where did this Exchange come from?" and "why is there no codegen marker on this operator?", and each of those has a short, exact answer in the source.

**What you will be able to do afterwards**

- Name the plans a `QueryExecution` holds, which component produces each one, and why a cached DataFrame is sometimes not used.
- Explain how a `RuleExecutor` runs batches, tell `Once` from `FixedPoint`, and find the rule that changed a plan with `spark.sql.planChangeLog.level`.
- Walk through `SparkPlanner` strategies, the `JoinSelection` decision order and the preparation rules (`EnsureRequirements`, `CollapseCodegenStages`, `ReuseExchangeAndSubquery`), and say how AQE re-runs them per query stage.
- Describe how expressions become Java source, when whole-stage codegen is skipped, and what an `ExpressionEncoder` does for typed Datasets.
- Say how Spark executes `IN` and `EXISTS` subqueries, scalar subqueries, window functions and the three aggregation operators.

**The mental model.** A query is a tree that is rewritten many times by small functions. Each function is a **rule**: it receives a tree and returns a tree, usually the same one with one pattern changed. Rules are grouped into **batches** that a **rule executor** runs in order. The same idea repeats at every level: the analyzer is a rule executor over logical plans, the optimizer is another, the planner is a list of **strategies** that turn logical operators into physical ones, the preparation step is a list of rules over physical plans, and an **expression** tree sits inside every operator. Knowing the engine means knowing which of these four lists a given change belongs to.

[[fig:sqlengine_qe]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Rules and plans

The first two topics cover the logical side. The first is the object that owns every plan of a query and the order in which they are produced. The second is the machinery that does the rewriting: rule executors, the analyzer and optimizer rule sets, and the ways to switch rules off or add your own. The [Catalyst section](#catalyst) already covers what the optimizer does for a query; this section stays on how the machinery is built.

### `QueryExecution`: one object, many plans

::: plain
A `QueryExecution` is like a document that goes through an office. It starts as a handwritten draft (the query as written), then gets proofread (names resolved), checked against the archive (cached results swapped in), edited for efficiency (optimized), turned into a work order (physical plan) and finally given to the workers (RDDs). Every stage keeps a copy, so you can ask to see any of them, and nothing is done until somebody actually needs the finished work.
:::

Every `Dataset` holds a `QueryExecution`. Its plans are `lazy val`s: each one is computed the first time it is asked for, from the one before it, and then cached on the object. That is why building a long chain of transformations is cheap and why most analysis errors appear when you call `df.filter(...)`, not at the later action: the analyzer runs eagerly for DataFrame API calls so that a misspelled column fails early.

| Plan | Produced by | What changes |
|---|---|---|
| `logical` | SQL parser or DataFrame API | unresolved names, exactly as written |
| `analyzed` | `Analyzer`, then `CheckAnalysis` | tables, columns, functions and types resolved |
| `withCachedData` | `CacheManager` | subplans equal to a cached plan replaced by `InMemoryRelation` |
| `optimizedPlan` | `SparkOptimizer` | rewritten by rule batches |
| `sparkPlan` | `SparkPlanner` | physical operators chosen |
| `executedPlan` | preparation rules, or AQE | exchanges, sorts, codegen stages, reuse |
| `toRdd` | `executedPlan.execute()` | the RDD graph the `DAGScheduler` runs |

`df.explain("extended")` prints the parsed, analyzed, optimized and physical plans. `explain("formatted")` prints the physical plan as a numbered tree with a details section, and `explain("codegen")` adds the generated Java. Which plan you read decides which question you can answer: to see which names were resolved, read the analyzed plan; to see whether a filter reached the scan, read the optimized plan and the scan's `PushedFilters`; to see shuffles, read the executed plan.

**`withCachedData`: how later queries use `cache()`.** After analysis, the `CacheManager` walks the plan and replaces every subtree that is **semantically equal** to a registered cached plan with an `InMemoryRelation`. The comparison is made on the analyzed tree. So a cache created on `df.filter(a).filter(b)` is not used by `df.filter(b).filter(a)`: the results are equal, but the analyzed trees differ, and the optimizer, which would normalize both with `CombineFilters`, runs later. A cache on `df` itself is used by every query that starts from the same `df`, however many operators sit above it. Dropping the cache (`unpersist`) removes the entry, and queries planned afterwards compute from the source again.

> **Pitfall:** `df.cache()` does nothing until an action runs, and the first action pays the full cost of filling it. Check for `InMemoryTableScan` in the physical plan to confirm a later query really reads from the cache. If it is missing, the analyzed plans do not match.

> **Tip:** Cache at the point where several queries share a common prefix, and build every consumer by calling methods on the cached DataFrame object. Rebuilding the same logic from the source table gives an equal-looking but separate plan that may not match.

::: deeper
**The class and its callers.** `QueryExecution` lives in `org.apache.spark.sql.execution`. Besides the plans in the table it holds a `QueryPlanningTracker`, which records time spent in each phase (`parsing`, `analysis`, `optimization`, `planning`) and the number of times each rule was effective. That tracker feeds the "Query planning" timing shown in the UI and the rule-level timing you can log. The `SparkSession` creates one `QueryExecution` per query through `sessionState.executePlan`, which is why per-session state such as configs and extensions applies to every plan.

**The analyzer runs early, the others run late.** For a DataFrame, the constructor of the `Dataset` forces `queryExecution.assertAnalyzed()`. This is the reason a bad column name fails at the line that wrote it. Optimization and planning stay lazy: they run on the first `explain`, action or `queryExecution.optimizedPlan` call.

**Cache matching is by canonicalized plan.** `CacheManager.useCachedData` compares plans with `sameResult`, which canonicalizes expression ids and ignores things that do not affect the result (such as aliases). Two queries over the same table that differ in a filter order, a projection order or a literal do not match. Reading from `spark.table("t")` twice gives plans with different expression ids, which canonicalization normalizes, so those do match.

**Observability.** `spark.sql.planChangeLog.level` (default `TRACE`, so effectively off at normal log levels) and `spark.sql.planChangeLog.rules` (a comma-separated list of rule names to log) are the quickest debugging tools in Catalyst. Set the level to `WARN` and the driver log prints each rule application with the plan before and after. Used together, they answer "which rule did that?" in one run.

```python
spark.conf.set("spark.sql.planChangeLog.level", "WARN")      # log every rule that changed the plan
spark.conf.set("spark.sql.planChangeLog.rules",
               "org.apache.spark.sql.catalyst.optimizer.PushDownPredicates")   # optional filter
```

> **Interview:** "I cached a DataFrame but the second query recomputes it. Why?" A strong answer: "Cache lookup happens on the analyzed plan, as `withCachedData`, by semantic equality of the trees. The second query built a different analyzed tree, for example through a different filter order, a re-read of the source or an extra projection under the cached part. I would check for `InMemoryTableScan` in `explain()`, then restructure so that both queries are built from the same cached DataFrame object."
:::

::: check
?? List the plans a `QueryExecution` holds, in order.
Logical (parsed), analyzed, `withCachedData`, `optimizedPlan`, `sparkPlan` (physical), `executedPlan` (prepared) and finally the RDD from `toRdd`.

?? A cache exists on `df.filter(a).filter(b)`. Will `df.filter(b).filter(a)` use it, and where is that decided?
No. Cache lookup is made on the analyzed plan in `withCachedData`, by plan equality. The two trees differ in filter order, even though the optimizer would later merge both with `CombineFilters`.

?? Why does a misspelled column fail at the line that wrote it, not at the action?
For DataFrame API calls the `Dataset` constructor asserts that the plan is analyzed, so the analyzer and `CheckAnalysis` run eagerly. Only optimization and planning are lazy.
:::

::: resources
- Docs: [The Internals of Spark SQL: QueryExecution](https://books.japila.pl/spark-sql-internals/QueryExecution/) · every plan, its phase and the preparation rules
- Docs: [The Internals of Spark SQL: Analyzer](https://books.japila.pl/spark-sql-internals/Analyzer/) · the first RuleExecutor in the chain
- Docs: [Spark SQL, DataFrames and Datasets Guide: caching data](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · cache behaviour and tuning options
- Repo: [QueryExecution.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/QueryExecution.scala) · the lazy vals and the list of preparation rules
- Repo: [CacheManager.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/CacheManager.scala) · how a cached plan is matched
:::

### Rule executors, the analyzer and the optimizer

::: plain
A rule executor is a checklist run by an editor. The editor reads the page, applies each rule on the list that fits, and starts again from the top if anything changed, until a full pass changes nothing or a time limit is reached. The editor has a first checklist for correctness (are all names real?), and a second one for polish (can anything be shorter or cheaper?). Rules are small; the result emerges from many passes.
:::

The analyzer and the optimizer are both `RuleExecutor`s (`org.apache.spark.sql.catalyst.rules.RuleExecutor`). A rule executor owns an ordered list of **batches**. Each batch has a name, a strategy and a list of rules:

- **`Once`**: run the batch a single time.
- **`FixedPoint(n)`**: run the batch repeatedly until the plan stops changing, or `n` iterations pass. The limits are `spark.sql.analyzer.maxIterations` (100) and `spark.sql.optimizer.maxIterations` (100). A batch that hits the limit without converging logs a warning, or fails if it is a batch that must converge.

A rule is a function from plan to plan, normally written as a `transform` over the tree with a pattern match. Rules are small and composable: one rule pushes a filter one step down, and the fixed-point loop applies it again until the filter cannot move further. Equality of the plan before and after tells the executor whether anything changed, which is why rules must be idempotent and must not produce a different but equal-looking tree on every pass.

#### The analyzer

The analyzer's main `Resolution` batch is a fixed-point batch of rules that resolve unknown things. One rule can enable another: a table must be resolved before its columns, and a view's columns before the query above it. That interdependence is why the batch is iterative.

| Rule | What it resolves | Error it leads to when it cannot |
|---|---|---|
| `ResolveRelations` | table and view names via the catalog | `TABLE_OR_VIEW_NOT_FOUND` |
| `ResolveReferences` | column names to attributes with unique expression ids | `UNRESOLVED_COLUMN` |
| `ResolveFunctions` | built-in, temporary and persistent functions | `UNRESOLVED_ROUTINE` |
| `ResolveAliases`, `ResolveSubquery` | generated aliases; subquery plans | |
| `ResolveGroupingAnalytics`, `ResolveAggregateFunctions` | `GROUPING SETS`, `ROLLUP`, `CUBE`; aggregates in `HAVING` and `ORDER BY` | |
| Type coercion (`ImplicitTypeCasts` and related rules; an ANSI rule set when ANSI mode is on, the default since 4.0) | inserts casts so operator inputs match | `DATATYPE_MISMATCH` |

After the batches finish, **`CheckAnalysis`** walks the plan once and raises the `AnalysisException` for anything unresolved or invalid. The error classes (`UNRESOLVED_COLUMN.WITH_SUGGESTION` and so on) are the stable names to search for in documentation. A separate configuration, `spark.sql.analyzer.singlePassResolver.enabled`, is `false` by default; the fixed-point analyzer described here is what runs.

#### The optimizer

`SparkOptimizer` extends the base `Optimizer` in catalyst with rules that need the session or the data sources. The base batches include `Finish Analysis`, `Union`, `Pullup Correlated Expressions`, `Subquery`, `Replace Operators`, `Aggregate`, `Infer Filters`, `Join Reorder`, `Eliminate Sorts`, `Distinct Aggregate Rewrite` and `RewriteSubquery`. `SparkOptimizer` adds `Optimize Metadata Only Query`, `PartitionPruning` (dynamic partition pruning), `InjectRuntimeFilter` (bloom filters and semi-join filters), `Pushdown Filters from PartitionPruning`, `Extract UDFs` and a `User Provided Optimizers` batch (more batches follow in current master, for example `MergeSubplans`). The [Catalyst section](#catalyst) explains what dynamic pruning and runtime filters do; here the point is only that they live in `SparkOptimizer` because they need the planner and the session.

Rules to be able to name, with an example of each:

| Rule | Effect |
|---|---|
| `PushDownPredicates` | moves filters below projections, joins and unions, toward the scan |
| `ColumnPruning` | removes columns no operator needs, down to the scan |
| `CollapseProject`, `CombineFilters` | merge adjacent projections and filters |
| `ConstantFolding`, `NullPropagation`, `BooleanSimplification` | evaluate constant expressions at plan time |
| `InferFiltersFromConstraints` | adds `IS NOT NULL` and join-key filters derived from join conditions |
| `EliminateOuterJoin` | turns an outer join into an inner join when a later filter rejects the null-extended rows |
| `LimitPushDown` | pushes limits through unions and outer joins |
| `ReorderJoin` | puts joins with conditions first; cost-based reordering (`CostBasedJoinReorder`) when CBO and join reorder are on |
| `OptimizeIn` | turns `IN` lists longer than `spark.sql.optimizer.inSetConversionThreshold` (10) into an `InSet` hash lookup |
| `RewritePredicateSubquery` | turns `IN` and `EXISTS` subqueries into semi and anti joins |

`EliminateOuterJoin` explains a classic interview trap: a `WHERE right.col = 'x'` after a `LEFT JOIN` silently makes it an inner join, and the optimizer rewrites it as one. On Spark 4.3.0 the optimized plan of this query shows exactly that, and the filters that came from `InferFiltersFromConstraints`:

```python
q = orders.join(customers, "cid", "left").where("country = 'DE'")
q.explain(True)   # Optimized Logical Plan, trimmed:
# Join Inner, (cid#0 = cid#2)
# :- Filter isnotnull(cid#0)
# +- Filter ((isnotnull(country#3) AND (country#3 = DE)) AND isnotnull(cid#2))
```

#### Excluding and injecting rules

`spark.sql.optimizer.excludedRules` takes a comma-separated list of rule class names and removes them from the optimizer, to confirm or work around an optimizer bug. Rules that are needed for correctness are protected: Spark logs that they cannot be excluded and keeps them. With `ConstantFolding` excluded on 4.3.0, `select id + (1 + 2)` keeps the literal expression in the optimized plan:

```python
spark.conf.set("spark.sql.optimizer.excludedRules",
               "org.apache.spark.sql.catalyst.optimizer.ConstantFolding")
spark.sql("select id+(1+2) x from a").explain(True)
# Optimized Logical Plan: Project [(id#0L + cast((1 + 2) as bigint)) AS x#8L]
```

**Extensions.** `spark.sql.extensions` names classes that configure `SparkSessionExtensions`. Through it a library can inject parser, analyzer (`injectResolutionRule`, `injectCheckRule`), optimizer (`injectOptimizerRule`) and planner (`injectPlannerStrategy`) rules, and columnar rules. Delta Lake's `MERGE` support and Iceberg's SQL commands (`CALL`, `ALTER TABLE ... WRITE ORDERED BY`) are delivered this way, which is why those libraries need the extension set at session creation.

::: deeper
**Why a fixed point, and when it fails.** Optimizer rules interact: pushing a filter below a join exposes a new column to prune, pruning exposes two adjacent projections to collapse, collapsing may expose a constant to fold. Instead of ordering rules by hand, Catalyst repeats a batch until nothing changes. A rule that rewrites a tree into an equal-but-different tree on every pass never converges; the executor stops at the limit, and the optimizer logs that the batch hit `maxIterations`. That warning in the driver log usually points to a rule bug or a pathological plan such as a very deep chain of unions or hundreds of `withColumn` calls.

**Cost of planning.** The plan is a tree, and each rule traverses all of it on every pass. Hundreds of nested `withColumn` calls, long `when` chains or thousands of union branches make analysis and optimization quadratic. The UI shows this as a long gap before the first job starts. The mitigations are a single `select` with many expressions (which `CollapseProject` would produce anyway), bounded unions and checkpointing the plan with `localCheckpoint` where a very long lineage is unavoidable.

**Where `Finish Analysis` fits.** The first optimizer batch, `Finish Analysis`, removes analysis-only nodes: `EliminateSubqueryAliases`, `ReplaceExpressions` (rewrites `nvl`, `ifnull` and friends into the primitives they stand for), `RewriteNonCorrelatedExists`, `ComputeCurrentTime` (so `current_timestamp()` has the same value across a query) and similar rules. Seeing `SubqueryAlias` in an analyzed plan but not in an optimized plan is this batch at work.

> **Interview:** "A teammate says the optimizer changed the join type in the plan. Is that possible, and how would you prove which rule did it?" A strong answer: "Yes. `EliminateOuterJoin` converts an outer join to an inner join when a filter above it rejects the null-extended rows, so a `WHERE` on the right side of a `LEFT JOIN` makes it inner. To prove it I would set `spark.sql.planChangeLog.level` to `WARN`, optionally with `planChangeLog.rules` naming the rule, and read the before and after plans in the driver log. As a cross-check I could exclude the rule through `spark.sql.optimizer.excludedRules`; the join stays left outer, and the results are the same because the filter still removes the null rows."
:::

::: check
?? What is the difference between a `Once` batch and a `FixedPoint` batch?
A `Once` batch runs its rules a single time. A `FixedPoint` batch repeats its rules until the plan stops changing or the iteration limit is reached (100 by default for the analyzer and the optimizer).

?? Which component raises `AnalysisException` for an unknown column, and when?
`CheckAnalysis`, after the analyzer's rule batches have run and the column is still unresolved.

?? Why does a filter on the right table after a `LEFT JOIN` turn it into an inner join?
A predicate like `right.col = 'x'` is never true for null-extended rows, so `EliminateOuterJoin` rewrites the outer join as an inner join.
:::

::: resources
- Docs: [The Internals of Spark SQL: RuleExecutor](https://books.japila.pl/spark-sql-internals/catalyst/RuleExecutor/) · batches, strategies and how rules are applied
- Docs: [The Internals of Spark SQL: SparkOptimizer](https://books.japila.pl/spark-sql-internals/SparkOptimizer/) · the session-aware optimizer and its extra batches
- Blog: [Spark Internals stories: The analyzer's resolution rules](https://vinodkc.github.io/sparklearning/catalyst/analyzer_rules.html) · Vinod KC, the resolution rules one by one
- Blog: [Spark Internals stories: The optimizer's rulebook](https://vinodkc.github.io/sparklearning/catalyst/optimizer_rules.html) · Vinod KC, the optimizer rules with examples
- Docs: [The Internals of Spark SQL: logical optimizations (every rule)](https://books.japila.pl/spark-sql-internals/logical-optimizations/) · the full list of optimizer rules
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the original Catalyst design
:::

## Physical planning and preparation

A logical plan says what to compute; a physical plan says which operators do it and how data moves between them. Two different mechanisms build it. **Strategies** choose operators, one logical node at a time. **Preparation rules** then fix up the result so that every operator gets the data layout it needs, and so that adjacent operators can be fused. Adaptive Query Execution repeats the second step, and part of the first, while the query runs. The two topics below take them in that order.

### `SparkPlanner`: strategies and `JoinSelection`

::: plain
Think of a builder with a catalog of fitting rules. For each part of the blueprint, the builder goes down the catalog and takes the first rule that matches: "a wall with a window uses the window kit", "a plain wall uses bricks". The builder never builds three houses and compares prices. Cheaper choices come from better blueprints (statistics, hints) and from a second inspection while the house is being built (AQE), not from comparing finished options.
:::

`SparkPlanner` extends `QueryPlanner` and holds an ordered list of **strategies**. A strategy is a function from a logical operator to a list of physical plans (an empty list means "not mine"). The planner tries each strategy on the root of the logical plan; where a strategy needs its children planned, it returns a `PlanLater` placeholder for each, and the planner fills those in by recursing. The result is a physical tree built top-down.

| Strategy | Produces |
|---|---|
| `LogicalQueryStageStrategy` | operators over finished AQE query stages |
| `PythonEvals` | `BatchEvalPython`, `ArrowEvalPython` and related Python UDF operators |
| `FileSourceStrategy`, `DataSourceV2Strategy` | `FileSourceScanExec` or `BatchScanExec`, with pushed filters and pruned columns |
| `SpecialLimits` | `TakeOrderedAndProjectExec` for `ORDER BY ... LIMIT` and similar |
| `Aggregation` | `HashAggregateExec`, `ObjectHashAggregateExec` or `SortAggregateExec`, usually as partial plus final pairs |
| `Window`, `WindowGroupLimit` | `WindowExec`, and the top-N-per-group limit |
| `JoinSelection` | broadcast hash, shuffled hash, sort-merge, broadcast nested loop or cartesian |
| `InMemoryScans` | scans over cached data |
| `BasicOperators` | project, filter, sort, union, limit and the rest |

Extensions add their own through `injectPlannerStrategy`, and those run first. That is how a connector can claim an operator (for example a custom scan or sink) before the built-ins see it.

**Spark uses the first physical plan.** A strategy may return several candidates, but `QueryExecution` calls `planner.plan(...).next()` and so takes the first plan the planner yields. Cost-based thinking happens before this point (statistics feed the broadcast decision, CBO reorders joins) and after it (AQE), not by comparing physical alternatives. Some articles say Spark scores multiple physical plans; it does not. A practical consequence: the order of strategies in the list and the order of checks inside a strategy are the whole decision procedure, so you can predict the plan by reading the code top to bottom.

#### `JoinSelection` in order

`JoinSelection` is the strategy that matters most in interviews. For an equi-join it checks, in this order:

1. **Join hints**, in priority order `BROADCAST` (aliases `BROADCASTJOIN`, `MAPJOIN`), `MERGE`, `SHUFFLE_HASH`, `SHUFFLE_REPLICATE_NL`, if the join type allows them. A hint is skipped when the join type cannot use it, for example a broadcast hint on the preserved side of an outer join.
2. **Broadcast hash join**, if one side's estimated size is below `spark.sql.autoBroadcastJoinThreshold` (10 MB) and that side can be the build side for the join type.
3. **Shuffled hash join**, if `spark.sql.join.preferSortMergeJoin` is `false` and one side is much smaller than the other and small enough to build a per-partition hash map.
4. **Sort-merge join**, if the join keys are sortable (this is the default outcome: `preferSortMergeJoin` is `true`).
5. **Without equi-join keys**: a broadcast nested loop join, or a cartesian product for inner joins.

Two details change what you see in plans. A broadcast needs a **size estimate**: for file sources it comes from the file listing, for tables from catalog statistics, for subplans from propagated estimates. When statistics are missing the estimate is the default size of the type, often large, so a join that would obviously fit shows as sort-merge. And the build side depends on the join type: a left outer join can only build on the right side (`BuildRight`), so a small left side cannot be broadcast there.

| Situation | Typical outcome |
|---|---|
| small right side with statistics, inner join | `BroadcastHashJoin ... BuildRight` |
| both sides large, sortable keys | `SortMergeJoin`, with `Exchange` and `Sort` under both sides |
| `a.x > b.y` only, one side small | `BroadcastNestedLoopJoin` |
| `a.x > b.y` only, both large | `CartesianProduct` for inner joins, otherwise broadcast nested loop anyway |
| hint present and legal | the hinted operator, ignoring the size threshold |

> **Pitfall:** A broadcast hint is not a guarantee. If the join type cannot build the hinted side, `JoinSelection` falls through to the next rule silently. Check the plan for `BroadcastHashJoin`, not just for the presence of a hint.

> **Tip:** When a join is slow, read it in three steps: which operator was chosen, which side is the build side, and which of the two things (hint, statistics, threshold) decided it. The [Physical join strategies](#joinphys) section covers what each operator does at run time; this topic covers why the planner picked it.

::: deeper
**`PlanLater` and the recursion.** `QueryPlanner.plan` applies every strategy to the logical node and collects the candidates. A candidate that contains `PlanLater(child)` placeholders is expanded by planning each child in turn and substituting the first result for the placeholder. The result is a stream of complete plans of which `QueryExecution` takes the head. `QueryPlanner` has a `prunePlans` hook meant to drop bad plans, but `SparkPlanner` implements it as a pass-through with a TODO about future plan-space exploration. This is the precise sense in which Spark has a "planner" but no "cost-based physical optimizer".

**Where cost still enters.** Statistics enter `JoinSelection` through `plan.stats.sizeInBytes`; the logical optimizer fills them from the catalog, from file sizes and from propagated estimates (`spark.sql.cbo.enabled`, default `false`, additionally enables row counts and column statistics and `CostBasedJoinReorder` when `spark.sql.cbo.joinReorder.enabled` is on). Without CBO, `sizeInBytes` is the only statistic that matters, and filters do not shrink it, which is why a heavily filtered large table is often not broadcast at planning time but is at run time under AQE, once the real size is known.

**Why `Aggregation` returns a pair.** For a grouped aggregate with mergeable functions, the `Aggregation` strategy (through `AggUtils`) builds a partial aggregate, an exchange-to-be and a final aggregate. The exchange is not added here; the final aggregate's `requiredChildDistribution` asks for clustering on the grouping keys, and `EnsureRequirements` inserts it later. Aggregates with `DISTINCT` get extra stages from the logical rewrite `RewriteDistinctAggregates` in `Distinct Aggregate Rewrite`.

> **Interview:** "Does Spark pick the cheapest of several physical plans?" A strong answer: "No. Strategies are tried in order, and the first physical plan is used. Cost enters before planning, as statistics for the broadcast threshold and as CBO join reordering in the optimizer, and after planning, as AQE re-planning with runtime statistics. If asked how a join type is chosen, I would give the `JoinSelection` order: hints, broadcast by size, shuffled hash if allowed, sort-merge, then nested loop or cartesian."
:::

::: check
?? Does Spark compare the cost of several physical plans and pick the cheapest?
No. Spark takes the first plan the strategies produce. Statistics influence decisions inside strategies (such as broadcasting) and CBO join reordering, and AQE re-plans at runtime, but physical alternatives are not scored.

?? A `BROADCAST` hint is on a small table that is the preserved side of a left outer join. What does `JoinSelection` do?
It cannot use that side as the build side for this join type, so it ignores the hint and moves down the order: broadcast by size on the other side, shuffled hash if allowed, then sort-merge. The plan shows no `BroadcastHashJoin` for that side.
:::

::: resources
- Docs: [The Internals of Spark SQL: SparkPlanner](https://books.japila.pl/spark-sql-internals/SparkPlanner/) · the strategy list and how QueryPlanner drives it
- Docs: [The Internals of Spark SQL: JoinSelection](https://books.japila.pl/spark-sql-internals/execution-planning-strategies/JoinSelection/) · the decision order in detail
- Blog: [Spark Internals stories: How Spark picks physical operators](https://vinodkc.github.io/sparklearning/catalyst/physical_planning_rules.html) · Vinod KC, strategy by strategy
- Blog: [Spark Internals stories: How Spark chooses a join](https://vinodkc.github.io/sparklearning/joins/how_spark_chooses_a_join.html) · Vinod KC, a worked decision tree
- Docs: [Join hints](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-select-hints.html) · hint names, aliases and priority
- Repo: [SparkStrategies.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/SparkStrategies.scala) · every strategy, including JoinSelection
:::

### Preparation rules: Exchange, Sort, codegen stages and AQE

::: plain
After the builder picks the parts, an inspector walks the site with a requirements sheet. A conveyor belt needs its input sorted by size; a packer needs boxes grouped by destination. Where the previous step already delivers that, nothing is added; where it does not, the inspector orders a sorting station or a regrouping station. At the end, the inspector knocks down walls between neighbouring workstations that can share a worker, and notices when two stations do identical work so one result can serve both.
:::

[[fig:sqlPrep]]

Physical operators declare what they need from their children:

- `SortMergeJoinExec` requires both children **clustered** on the join keys (rows with equal keys in the same partition) and **sorted** by them within each partition.
- A final `HashAggregateExec` requires its child clustered on the grouping keys.
- A global `SortExec` requires an **ordered** (range) distribution.
- `BroadcastHashJoinExec` requires a broadcast distribution on the build side.

Each operator also reports what it delivers: `outputPartitioning` and `outputOrdering`. **`EnsureRequirements`** compares each requirement with what the child delivers and inserts a `ShuffleExchangeExec` or a `SortExec` only where they do not match. In explain output, an inserted exchange is marked `ENSURE_REQUIREMENTS`, as opposed to `REPARTITION_BY_COL` or `REPARTITION_BY_NUM` for ones you asked for with `repartition`. That single rule explains:

- why two joins on the same key in a row need only one shuffle per side: the first join's output is already clustered on the key;
- why bucketed tables with matching bucket counts join without a shuffle;
- why storage-partitioned joins on DataSource V2 tables (for example Iceberg tables partitioned by the join key) can skip the exchange;
- why `repartition(col)` followed by `groupBy(col)` shuffles once, not twice;
- why a join between a side with 200 hash partitions and a side with 50 reshuffles the smaller to match, since the two must agree on partition count to be co-partitioned.

[[fig:sqlengine_prep]]

The main preparation rules run in roughly this order: `InsertAdaptiveSparkPlan` (when AQE applies), `PlanSubqueries`, `EnsureRequirements`, `RemoveRedundantSorts`, `ApplyColumnarRulesAndInsertTransitions`, `CollapseCodegenStages` and `ReuseExchangeAndSubquery`. The last two shape what you see in explain output.

**`CollapseCodegenStages`** wraps chains of operators that can generate code into a `WholeStageCodegenExec` and prefixes each member with `*(n)`, where `n` is the codegen stage id. Operators that cannot generate code (Python UDF operators, for example) break the chain, and each break shows as a `ColumnarToRow`, `InputAdapter` or a plain operator without a star. The next topic opens the generated code.

**`ReuseExchangeAndSubquery`** replaces a duplicate exchange or subquery with a `ReusedExchange` or `ReusedSubquery` node when two parts of the plan are equal. That is why a self-join of an aggregated table, or a CTE referenced twice, runs the shuffle once. Duplicates are found by canonicalized plan, and reuse is controlled by `spark.sql.exchange.reuse` and `spark.sql.execution.reuseSubquery` (both `true`).

#### With AQE

When AQE applies, `InsertAdaptiveSparkPlan` wraps the plan in an `AdaptiveSparkPlanExec`, and plans without any exchange or subquery run as they are. Inside, the plan is cut at exchanges into **query stages** (`ShuffleQueryStageExec`, `BroadcastQueryStageExec`). Stages whose inputs are ready are submitted. After each one finishes, its real size is known from the `MapStatus` data, and the not yet executed part of the logical plan is re-optimized and re-planned: the planner runs again on a plan in which finished stages appear as `LogicalQueryStage` nodes with real statistics (planned by `LogicalQueryStageStrategy`). The runtime rules are:

| Rule set or rule | Effect |
|---|---|
| `AQEOptimizer` batches (including `Propagate Empty Relations`, `Eliminate Limits`) | logical rewrites over finished stages, for example a join over an empty stage becomes empty |
| `OptimizeSkewedJoin` | splits skewed shuffle partitions of one join side and replicates the other side's matching partitions |
| `CoalesceShufflePartitions` | merges small post-shuffle partitions toward `spark.sql.adaptive.advisoryPartitionSizeInBytes` |
| `OptimizeShuffleWithLocalRead` | after a runtime switch to broadcast join, reads shuffle files from the local executor instead of over the network |
| `OptimizeSkewInRebalancePartitions` | splits skewed partitions created by `REBALANCE` hints |
| `PlanAdaptiveDynamicPruningFilters` | reuses broadcast results for dynamic partition pruning |
| `ReuseAdaptiveSubquery` | reuses subquery results across stages |

**Local shuffle read.** When AQE turns a sort-merge join into a broadcast join after the map side of the shuffle has already run, the shuffle files already exist on the executors. `OptimizeShuffleWithLocalRead` (`spark.sql.adaptive.localShuffleReader.enabled`, `true`) lets each reduce task read the map outputs on its own executor, which avoids the network fetch and, because the large side needs no repartitioning, avoids the redistribution cost. In the plan this shows as `AQEShuffleRead local`.

In explain output, AQE plans show `AdaptiveSparkPlan isFinalPlan=false` before execution and `isFinalPlan=true` with `AQEShuffleRead` nodes after it. The [AQE section](#aqe) covers the behaviour and tuning; this topic is about where the rules come from.

::: deeper
**Distribution classes.** Requirements are objects of the `Distribution` family: `UnspecifiedDistribution`, `AllTuples` (one partition), `ClusteredDistribution(keys)`, `OrderedDistribution(ordering)`, `BroadcastDistribution(mode)`. For storage-partitioned joins, a DataSource V2 scan can report a `KeyGroupedPartitioning`, which is what lets a join skip the exchange. A `Partitioning` can answer `satisfies(distribution)`. `HashPartitioning(exprs, n)` satisfies `ClusteredDistribution(keys)` when its expressions are a subset of the keys so a child hash-partitioned on `(a)` already satisfies a requirement to be clustered on `(a, b)`: all rows with equal `(a, b)` also share the same `a`, and therefore the same partition.

**Rule sets per stage.** In `AdaptiveSparkPlanExec` there are three rule lists. `queryStagePreparationRules` (including `EnsureRequirements`, `RemoveRedundantSorts` and `OptimizeSkewedJoin`) run whenever the plan is re-planned; stage creation then cuts at exchanges; `queryStageOptimizerRules` (skew handling, coalescing, local read) run on each stage before it executes; and `postStageCreationRules` handle final cleanup, including codegen collapsing and columnar transitions. Because codegen collapsing runs only after the stage structure is known, whole-stage codegen boundaries in AQE plans follow stage boundaries.

> **Interview:** "Where did this Exchange in my plan come from?" Answer with the mechanism: the operator above it (a sort-merge join, a final aggregate, a window) requires its child to be clustered on certain keys, and `EnsureRequirements` inserted a shuffle because the child's output partitioning did not satisfy it. Then say how you would remove it: broadcast the small side, bucket or partition both sides by the key, or reuse a partitioning that already exists.
:::

::: check
?? What does `EnsureRequirements` do?
It compares each operator's required child distribution and ordering with what the child provides, and inserts `ShuffleExchangeExec` and `SortExec` only where they do not match.

?? Why might an operator be missing the `*(n)` whole-stage codegen marker?
It does not support codegen (for example Python UDF evaluation), the schema has more than `spark.sql.codegen.maxFields` fields, or compilation failed and Spark fell back to interpreted execution.

?? What does `OptimizeShuffleWithLocalRead` do?
When AQE converts a sort-merge join into a broadcast join after the shuffle already ran, it lets each task read shuffle files from its own executor instead of fetching them over the network.
:::

::: resources
- Docs: [The Internals of Spark SQL: EnsureRequirements](https://books.japila.pl/spark-sql-internals/physical-optimizations/EnsureRequirements/) · distributions, partitionings and the inserted operators
- Docs: [The Internals of Spark SQL: CollapseCodegenStages](https://books.japila.pl/spark-sql-internals/physical-optimizations/CollapseCodegenStages/) · how codegen stages are formed
- Docs: [The Internals of Spark SQL: Adaptive Query Execution](https://books.japila.pl/spark-sql-internals/adaptive-query-execution/) · AdaptiveSparkPlanExec and its rule lists
- Docs: [The Internals of Spark SQL: physical optimizations (every rule)](https://books.japila.pl/spark-sql-internals/physical-optimizations/) · the full list of preparation rules
- Docs: [Spark SQL performance tuning: Adaptive Query Execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · the AQE configs and defaults
- Repo: [EnsureRequirements.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/exchange/EnsureRequirements.scala) · the rule itself
:::

## Expressions and operators at run time

The last two topics look inside the operators that do the work. The first is the layer below every operator: expression trees, the generated Java that replaces them, and the encoders that connect JVM objects to Spark's binary rows. The second is how three families of operators execute (subqueries, windows and aggregations), because each has a rewrite or a data-layout rule that an interviewer can ask about.

### Expressions, code generation and encoders

::: plain
An expression tree is a recipe card: "take the price, multiply by 1.2, add 1". Following the card step by step, for every one of a hundred million rows, with a glance at the card before each step, is the interpreted way. Code generation instead writes the whole recipe as one line of instructions for the cook, once, and then the cook runs it a hundred million times without looking at the card again. The compile step costs a moment up front, and pays off on large data.
:::

Every computation on a column is an **expression tree**: `Add(AttributeReference(price), Literal(1))`. `Expression` (in `org.apache.spark.sql.catalyst.expressions`) is the base class. Each node knows its children, its `dataType`, whether it is `nullable`, whether it is `deterministic` and whether it is `foldable` (computable without any input). Optimizer rules rewrite these trees: `ConstantFolding` replaces any foldable subtree with a `Literal`, `NullPropagation` shortcuts on null literals, and `BooleanSimplification` rewrites boolean logic. Operators such as `ProjectExec` and `FilterExec` are just holders of expression lists.

Each expression has two ways to run:

- **`eval(row)`**: interpret the tree for one `InternalRow`, with a virtual call at every node.
- **`doGenCode(ctx, ev)`**: emit Java source that computes the value inline, using a `CodegenContext` that tracks variable names, shared state and helper methods.

Whole-stage codegen asks every operator in a codegen stage to emit code, through two methods of `CodegenSupport`: `produce` (generate the loop that pulls input) and `consume` (generate what to do with each row). The chain is `Range.produce`, which generates the loop and calls `Filter.consume`, which generates the predicate and calls `Project.consume`, which generates the output write. The result is one Java class per stage (`GeneratedIteratorForCodegenStage1` and so on) with a tight loop, compiled by **Janino**, an embedded Java compiler, at run time. Compiled classes are cached, so repeated plans with the same generated source do not compile twice. Expressions with no code path mix in `CodegenFallback`, which calls `eval` from inside the generated code; they still work, only slower.

[[fig:sqlengine_codegen]]

You can see the generated code with `explain("codegen")`. On Spark 4.3.0 the first lines for a small query are:

```python
df = spark.range(10).selectExpr("id * 2 + 1 AS x").where("x > 5")
df.explain("codegen")
# Found 1 WholeStageCodegen subtrees.
# *(1) Project [((id#4L * 2) + 1) AS x#5L]
# +- *(1) Filter (((id#4L * 2) + 1) > 5)
#    +- *(1) Range (0, 10, step=1, splits=4)
# Generated code: public Object generate(Object[] references) { return new GeneratedIteratorForCodegenStage1(references); } ...
```

The header also shows `maxMethodCodeSize` and `maxConstantPoolSize` per stage, the two numbers that tell you how close a stage is to the JVM limits.

**What makes codegen fall back or stop**

| Condition | What happens |
|---|---|
| Compilation fails (for example a generated method that is too large) | with `spark.sql.codegen.fallback` (`true`), Spark logs a warning and runs the interpreted path for that plan |
| A compiled method exceeds `spark.sql.codegen.hugeMethodLimit` (65535 bytes of bytecode, the JVM's limit for one method) | whole-stage codegen is switched off for that stage |
| More than `spark.sql.codegen.maxFields` (100) fields in a stage's schema | whole-stage codegen is skipped for it |
| Operator does not support codegen: Python UDF evaluation (`BatchEvalPython`, `ArrowEvalPython`) and others | splits the plan into separate codegen stages around it |
| `spark.sql.codegen.wholeStage` set to `false` | no whole-stage codegen at all (a debugging switch) |

Long expressions are also split into helper methods once they pass `spark.sql.codegen.methodSplitThreshold` (1024), so that a single method stays below the JVM limits. For standalone projections and predicates outside whole-stage codegen, `spark.sql.codegen.factoryMode` (default `FALLBACK`) chooses codegen first and the interpreted path if generation fails.

**Encoders and `InternalRow`.** Spark's internal row format is `InternalRow`, most often the binary `UnsafeRow` (a null bitset, fixed 8-byte slots and a variable-length region, described in [Tungsten, code generation and columnar execution](#tungsten)). Typed Datasets in Scala and Java use an `ExpressionEncoder`: **serializer expressions** turn a JVM object into an `InternalRow` and **deserializer expressions** turn it back, and both are expression trees like any other. A typed lambda (`ds.map(o => ...)`) forces deserialize, call, serialize for every row, and the optimizer cannot see inside the lambda, so it cannot push filters through it or prune columns. A column expression (`ds.select($"price" * 2)`) stays in the tree and is optimized. PySpark has no encoders: Python code sees rows only through pickling or Arrow in UDFs, which is why the Python API has DataFrames but no typed Datasets.

**`Encoders.kryo` and `Encoders.bean` (Scala and Java).** When a type has no built-in encoder, `Encoders.kryo[T]` stores the whole object as one binary column. It works, but Catalyst cannot prune, filter or generate code on its fields, and the binary format cannot be queried in SQL. `Encoders.bean(classOf[T])` maps a Java bean to columns by its getters, so fields stay queryable. In Scala the encoder is resolved implicitly when the code compiles, so an unsupported type fails at compile time with "Unable to find encoder".

> **Pitfall:** A wide table (more than 100 columns) that goes through a long projection can lose whole-stage codegen silently. Look for operators without the `*(n)` marker in the plan and read the `maxFields` limit before raising it, since the limit exists to protect the JVM method size.

::: deeper
**Why it is faster.** Interpretation pays for a virtual call, a boxed value and a null check per node per row, and the JIT cannot inline across the tree. Generated code keeps values in local variables and registers, uses primitive types, and lets the JIT see a plain loop, which it can optimize as a loop. This is the Volcano-versus-fusion argument from the [Tungsten section](#tungsten). The cost is compile time and the risk of hitting JVM limits, which is why short queries on tiny data can gain little from codegen.

**Debugging a codegen failure.** A compile error shows in the driver log as a `CompileException` with the generated source and a line number. Typical causes are very large `CASE WHEN` chains, thousands of columns in one `select`, and deep nested struct expressions. With fallback on, the query succeeds with a warning and a slowdown; setting `spark.sql.codegen.fallback` to `false` turns it into a failure, which is useful in tests.

> **Interview:** "Why is `df.filter(col("x") > 5)` faster than `ds.filter(_.x > 5)` in Scala?" A strong answer: "The column version stays an expression tree. Catalyst can push it to the scan, prune columns and fuse it into a whole-stage codegen loop. The lambda is opaque: the encoder deserializes each row into an object, calls the function and serializes the result, and the optimizer cannot see inside it. Typed functions trade optimization for type safety. In PySpark the same loss appears with Python UDFs, which also leave the codegen stage and pay for Arrow or pickle transfer."
:::

::: check
?? Why does PySpark have no typed Datasets?
Typed Datasets depend on JVM encoders that convert objects to and from internal rows. Python code cannot use them; Python sees data only through pickled rows or Arrow batches in UDFs.

?? What is the difference between `eval` and `doGenCode`, and what happens to an expression that has no `doGenCode`?
`eval` interprets the expression for one row, with virtual calls at each node. `doGenCode` emits Java source that computes it inline. An expression without a code path uses `CodegenFallback`, which calls `eval` from the generated code, so it works but runs slower.
:::

::: resources
- Docs: [The Internals of Spark SQL: Expression](https://books.japila.pl/spark-sql-internals/expressions/Expression/) · properties and the eval and doGenCode contract
- Docs: [The Internals of Spark SQL: Whole-stage code generation](https://books.japila.pl/spark-sql-internals/whole-stage-code-generation/) · produce, consume and the generated class
- Docs: [The Internals of Spark SQL: ExpressionEncoder](https://books.japila.pl/spark-sql-internals/ExpressionEncoder/) · serializer and deserializer expressions
- Blog: [Spark Internals stories: Expressions all the way down](https://vinodkc.github.io/sparklearning/catalyst/expression_tree.html) · Vinod KC, expression trees in practice
- Blog: [Spark Internals stories: The encoder contract](https://vinodkc.github.io/sparklearning/catalyst/encoders_and_datasets.html) · Vinod KC, encoders and Datasets
- Blog: [Apache Spark as a Compiler: Joining a Billion Rows per Second on a Laptop](https://www.databricks.com/blog/2016/05/23/apache-spark-as-a-compiler-joining-a-billion-rows-per-second-on-a-laptop.html) · Databricks, the whole-stage codegen idea
:::

### Subqueries, windows and aggregation operators

::: plain
Three tasks that look simple on paper need a particular layout on the shop floor. A subquery is a question asked in the middle of another question, so the shop turns it into a lookup table and a join. A window function is a running total per customer, so all of one customer's orders must be on one desk, in order. An aggregation is tallying, and the tally sheet is usually a hash table; when it overflows the desk, the shop falls back to sorting and counting in sequence.
:::

[[fig:sqlengine_rewrites]]

**Subqueries.** `RewritePredicateSubquery` turns `IN (subquery)` and `EXISTS` into **left semi joins** and `NOT EXISTS` into a **left anti join**. A semi join returns each left row at most once if any match exists, with no duplication from multiple matches, which is the semantics `IN` needs. `NOT IN` is trickier: SQL's three-valued logic says that `x NOT IN (...)` is never true if the subquery returns any NULL, so `NOT IN` becomes a **null-aware** anti join. When both sides are non-nullable the rewrite simplifies to a plain anti join, as on this run on Spark 4.3.0 with `spark.range` tables:

```python
spark.sql("select * from a where id not in (select id from b)").explain()
# *(2) BroadcastHashJoin [id#0L], [id#1L], LeftAnti, BuildRight, false, false
# :- *(2) Range (0, 5, step=1, splits=4)
# +- BroadcastExchange HashedRelationBroadcastMode(...)
```

With nullable columns the rewrite must keep the NULL semantics, which limits the operator choices; a multi-column `NOT IN` is the case that tends to end up as an expensive nested loop. The practical advice is to use `NOT EXISTS`, which has simple semantics and always maps to a plain anti join, unless the NULL behaviour of `NOT IN` is what you need.

A **correlated scalar subquery** is decorrelated (`DecorrelateInnerQuery`, `RewriteCorrelatedScalarSubquery`) into an aggregate over the inner table plus a left outer join on the correlation keys. An **uncorrelated scalar subquery** becomes a `ScalarSubquery` expression that runs as its own job before the main query's stage, and its single value is substituted into the plan (the subquery must return one row at most, or the query fails). `spark.sql.execution.reuseSubquery` (`true`) runs identical subqueries once.

**The correlated COUNT bug.** For `(SELECT COUNT(*) FROM t WHERE t.k = outer.k)`, an outer row with no match in `t` must see `0`, but a left outer join would produce NULL for it. A naive decorrelation therefore changes the answer. Spark's rewrite adds explicit handling, a null-to-zero substitution for the count result, so that results stay correct. Other aggregates (`SUM`, `MAX`) correctly yield NULL on no match.

**Windows.** `WindowExec` needs every row of a window partition in one task, so its `requiredChildDistribution` is clustered on the `partitionBy` keys and its required ordering is partition keys plus order keys. `EnsureRequirements` adds the exchange and sort. `WindowExec` then reads one partition group at a time into an `ExternalAppendOnlyUnsafeRowArray`: up to `spark.sql.windowExec.buffer.in.memory.threshold` (4096) rows stay in memory, and beyond that rows go to a spillable buffer, with an upper row count `spark.sql.windowExec.buffer.spill.threshold` (default `Int.MaxValue`, so effectively memory-driven). Frame functions then run over the buffered rows. Without `partitionBy`, there is one partition: every row goes to one task, and Spark warns "No Partition Defined for Window operation!".

**`WindowGroupLimit`.** The common top-N-per-group pattern (`row_number()`, `rank()` or `dense_rank()` filtered with `<= N`) does not need to sort and shuffle every row. The rule `InferWindowGroupLimit` adds a limit per group, and the physical plan has two `WindowGroupLimit` operators: a `Partial` one before the shuffle that keeps the top N per group in each input partition, and a `Final` one after the sort. The Spark 3.5.0 release notes list it as "the group limit of Window for rank-based filter" (SPARK-37099). The limit applies only when N is at most `spark.sql.optimizer.windowGroupLimitThreshold` (1000). On 4.3.0:

```text
*(3) Project -> Filter (rn#5 <= 2)
+- Window [row_number() ...] 
   +- WindowGroupLimit [_w0#7L], [id#0L ASC NULLS FIRST], row_number(), 2, Final
      +- *(2) Sort [...]
         +- Exchange hashpartitioning(_w0#7L, 200), ENSURE_REQUIREMENTS
            +- WindowGroupLimit [...], row_number(), 2, Partial
               +- *(1) Sort [...]
```

**Aggregation operators.** Most aggregations run as a partial aggregate before the shuffle and a final one after it. `AggUtils` chooses the operator for each:

| Operator | Used when | Memory behaviour |
|---|---|---|
| `HashAggregateExec` | every aggregation buffer field is a fixed-width mutable type (sum, count, avg, min, max) | hash map of `UnsafeRow` buffers; when memory cannot grow, spills to a sorter and continues sort-based |
| `ObjectHashAggregateExec` | buffers hold objects: `collect_list`, `collect_set`, percentiles, most `TypedImperativeAggregate`s | hash map of objects; after `spark.sql.objectHashAggregate.sortBased.fallbackThreshold` (128) entries it falls back to sort-based aggregation |
| `SortAggregateExec` | fallback when neither hash variant applies | sorts by key and aggregates adjacent groups |

On 4.3.0 `select id%2 k, collect_list(id), sum(id) ... group by 1` plans as `ObjectHashAggregate` with `partial_collect_list` and `partial_sum`, because one object-typed function forces the object variant for the whole aggregate.

::: deeper
**Null-aware anti join details.** The single-column case is recognised by `ExtractSingleColumnNullAwareAntiJoin` and executed as a `BroadcastHashJoinExec` flagged as null-aware, which works only when the subquery side can be broadcast. For the general case Spark keeps the NULL semantics with a join condition of the form `isnull(a = b) OR a = b`, which no hash or sort join can evaluate, so the physical choice falls to nested-loop operators. This is the mechanism behind the folk advice "`NOT IN` is slow".

**Window frames.** `WindowExec` picks a frame implementation per window function: whole-partition frames (`UnboundedWindowFunctionFrame`), growing frames (`UnboundedPrecedingWindowFunctionFrame`) and sliding frames that add and subtract rows (`SlidingWindowFunctionFrame`). `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` is cheaper than a sliding frame because the aggregate state only grows. A window over a key with one hot value puts all its rows in one task; the UI shows a long task with large Spill (Disk).

**Sort-based fallback.** `TungstenAggregationIterator` (behind `HashAggregateExec`) switches to a sort-based path when it cannot get memory for the hash map, spilling the current map into an `UnsafeKVExternalSorter` and continuing. Spill from aggregation appears in the stage's Spill (Memory) and Spill (Disk) columns. The [Memory management](#memory) section covers the pools that decide when a task must give memory back.

> **Interview:** "`SELECT ... WHERE x NOT IN (SELECT y FROM t)` returns nothing, and `NOT EXISTS` returns rows. Why?" A strong answer: "`t.y` contains a NULL. For `NOT IN`, a NULL in the list makes the predicate unknown for every row, so no row passes. Spark implements these semantics with a null-aware anti join. `NOT EXISTS` compares with equality only and a NULL never matches, so unmatched rows survive. I would decide which semantics the business wants, then use `NOT EXISTS` for the usual one, or filter NULLs out of the subquery explicitly."
:::

::: check
?? How does Spark execute `WHERE x NOT IN (SELECT y FROM t)`, and why does a NULL in `y` matter?
As a null-aware anti join. If any `y` is NULL, `x NOT IN (...)` is never true, so the query returns no rows.

?? What does `WindowGroupLimit` change for top-N-per-group queries?
It keeps only the top N rows per group before the shuffle (a `Partial` limit) and again after it (a `Final` limit), so far fewer rows are shuffled and sorted.

?? Which aggregation operator does `collect_list` force, and what happens when its hash map grows?
`ObjectHashAggregateExec`, because the buffer holds objects. Past `spark.sql.objectHashAggregate.sortBased.fallbackThreshold` (128) entries it falls back to sort-based aggregation.
:::

::: resources
- Blog: [Spark Internals stories: Subqueries untangled](https://vinodkc.github.io/sparklearning/catalyst/subqueries_untangled.html) · Vinod KC, every subquery rewrite
- Docs: [The Internals of Spark SQL: subqueries](https://books.japila.pl/spark-sql-internals/subqueries/) · the subquery expressions and rules
- Blog: [Spark Internals stories: Window functions](https://vinodkc.github.io/sparklearning/catalyst/window_functions.html) · Vinod KC, planning and execution of windows
- Docs: [The Internals of Spark SQL: WindowExec](https://books.japila.pl/spark-sql-internals/physical-operators/WindowExec/) · buffering, frames and spill
- Blog: [Spark Internals stories: EXPLAIN yourself](https://vinodkc.github.io/sparklearning/catalyst/explain_output.html) · Vinod KC, reading explain output
- Docs: [Spark 3.5.0 release notes](https://spark.apache.org/releases/spark-release-3-5-0.html) · the window group limit entry (SPARK-37099)
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| Plans in a `QueryExecution`, in order | `logical`, `analyzed`, `withCachedData`, `optimizedPlan`, `sparkPlan`, `executedPlan`, `toRdd` |
| Who raises `AnalysisException` | `CheckAnalysis`, after the analyzer batches |
| Batch strategies | `Once` (one pass) and `FixedPoint(n)` (until no change; `spark.sql.analyzer.maxIterations` and `spark.sql.optimizer.maxIterations`, 100) |
| Why a cache is not used | `withCachedData` matches the analyzed plan; a different tree (filter order, extra projection) misses |
| Which rule did that | `spark.sql.planChangeLog.level=WARN`, optionally `spark.sql.planChangeLog.rules` |
| Disable an optimizer rule | `spark.sql.optimizer.excludedRules` (class names; correctness rules are kept) |
| Add custom rules | `spark.sql.extensions` with `SparkSessionExtensions` |
| Outer join became inner | `EliminateOuterJoin`: a filter rejects null-extended rows |
| Does Spark score physical plans | No: the first plan from the strategies is used |
| `JoinSelection` order | hints, broadcast by size (10 MB), shuffled hash if `preferSortMergeJoin` is false, sort-merge, then nested loop or cartesian |
| Source of Exchange and Sort | `EnsureRequirements`, from required versus provided distribution and ordering |
| Meaning of `*(n)` | `WholeStageCodegenExec` stage id, added by `CollapseCodegenStages` |
| No `*(n)` marker | Python UDF evaluation, more than `spark.sql.codegen.maxFields` (100) fields, a method over `spark.sql.codegen.hugeMethodLimit`, or compile failure |
| Duplicate exchange or subquery | `ReuseExchangeAndSubquery` gives `ReusedExchange` |
| Local read after runtime broadcast | `OptimizeShuffleWithLocalRead` (`spark.sql.adaptive.localShuffleReader.enabled`) |
| `IN` and `EXISTS`, `NOT EXISTS`, `NOT IN` | left semi join, left anti join, null-aware anti join |
| Window needs | shuffle on `partitionBy` keys plus sort; no `partitionBy` means one task |
| Top-N per group | `WindowGroupLimit` `Partial` and `Final` (limit up to `spark.sql.optimizer.windowGroupLimitThreshold`, 1000) |
| Aggregate operators | `HashAggregateExec`, `ObjectHashAggregateExec` (fallback threshold 128), `SortAggregateExec` |

### Practice

::: try
**1. Find the rule.** A query joins `orders` to `customers` with a `LEFT JOIN`, then filters `customers.country = 'DE'`. The physical plan shows a sort-merge inner join. Explain what happened and how you would prove it in the logs.
:::

?? Answer to 1
`EliminateOuterJoin` rewrote the left outer join as an inner join, because the filter on the right side is never true for null-extended rows. To prove it, set `spark.sql.planChangeLog.level` to `WARN` (optionally with `spark.sql.planChangeLog.rules` naming the rule) and read the before and after plans in the driver log. To keep outer semantics, move the filter into the join condition.

::: try
**2. Explain the Exchanges.** A plan shows two `Exchange hashpartitioning(customer_id, 200)` nodes under a sort-merge join, and one more `Exchange` above it before a `groupBy(customer_id)`. The team asks why the third one exists and how to remove it.
:::

?? Answer to 2
The first two come from `EnsureRequirements` because the join needs both children clustered on `customer_id`. If the join output keeps that clustering, the aggregate above it should not need a third one; an extra exchange means the aggregate keys differ (for example it groups by an expression or by a different column set) or the partition count differs. Check that the grouping keys match the join keys and the partitioning is the same, and then look at the plan again. Other fixes are to broadcast the small side or to bucket both tables on `customer_id` with equal bucket counts.

::: try
**3. Production task: top-N per group.** A job computes the latest 3 events per user with `row_number() over (partition by user_id order by ts desc)` and filters `rn <= 3`, on 4 billion rows. The stage shuffles almost all of the data. What do you check and change?
:::

?? A solution to 3
Check that the plan has `WindowGroupLimit` in `Partial` and `Final` modes around the exchange: it should be present from Spark 3.5 for `row_number`, `rank` and `dense_rank` with `rn <= N`, N at most 1000. If it is missing, the filter may be applied in a different query block, the filter may use a non-literal or a non-supported form, or the limit exceeds the threshold, so restructure the query so that the filter sits directly above the window. Then check the skew of `user_id` in the task time distribution, and consider pre-filtering to a recent time range so less data reaches the window at all.

::: try
**4. Interview: NOT IN returns nothing.** A report using `WHERE id NOT IN (SELECT id FROM blocked)` returns zero rows after a new load into `blocked`. Diagnose and fix.
:::

?? Answer to 4
The new load inserted a row with `id` NULL. `x NOT IN (...)` is then never true, and Spark implements that with a null-aware anti join, so nothing passes. Confirm with `SELECT count(*) FROM blocked WHERE id IS NULL`. Fix the data, or rewrite with `NOT EXISTS (SELECT 1 FROM blocked b WHERE b.id = t.id)`, which treats NULL as no match and plans as a plain left anti join.

### What comes next

You now know how a query becomes operators and Java code. The next section, [Curated internals reading library](#library), collects the books, source files, design documents and talks to read next, ordered by topic, so you can follow any of these mechanisms down to the Spark source.
