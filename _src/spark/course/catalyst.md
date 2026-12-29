This section is for engineers who write DataFrame and SQL jobs every day and want to know exactly what Spark does between the call to `show()` and the first task. It assumes [DataFrame API essentials](#df) and [Spark SQL language and catalogs](#sql) (you can write a join and register a table) and [Execution model and scheduling](#sched) (you know that a stage ends at a shuffle). It prepares the ground for [Tungsten, code generation and columnar execution](#tungsten), which explains what the final `*(n)` operators do, and for [Adaptive Query Execution (AQE)](#aqe), which changes the plan while the query runs. Senior interviews often start with "read this `explain` output aloud", and this section is how you learn to do that without guessing.

**What you will be able to do afterwards**

- Name the five trees a query becomes (`logical`, `analyzed`, `optimizedPlan`, `sparkPlan`, `executedPlan`), the component that produces each, and the failure you get when a phase goes wrong.
- Explain what a rule batch and "fixed point" mean, name the optimizer rules that matter in practice (pushdown, pruning, folding, join reordering, dynamic partition pruning, runtime bloom filters) and say what blocks each of them.
- Predict when Spark will and will not broadcast a join, why its size estimates are often wrong, and what `ANALYZE TABLE`, `spark.sql.cbo.enabled` and AQE each change.
- Read any physical plan node by node: scans and their pushed filters, exchanges, aggregate pairs, `Expand`, `Window`, `Sort`, `Generate` and Python UDF nodes, and the AQE wrappers.

**The mental model.** Every query is a **tree**, and Catalyst is a collection of **rules** that rewrite trees. A rule is a function from a plan tree to a plan tree; rules are grouped into batches, and a batch is run again and again until the tree stops changing. Parsing builds the first tree, the analyzer rules fill in what the names mean, the optimizer rules make the tree cheaper without changing its result, and the planner turns each logical operator into a physical one. Nothing in this pipeline looks at your data. It looks at the shape of the query, the schema, file sizes and, if you gathered them, statistics. That is why the same query can be fast on one table and slow on another, and why most tuning is about giving the planner better information or removing something that hides information from it.

[[fig:catalyst]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## From query text to a physical plan

The first two topics follow one query from text to an optimized tree. The first covers the pipeline as a whole: which component produces which plan, how the rule engine works and where `QueryExecution` exposes every stage. The second is a tour of the optimizer rules you should know by name, with the behaviours that stop them from firing.

### The pipeline: parse, analyze, optimize, plan, execute

::: plain
Think of a building project. The client writes a wish ("a kitchen with a window facing south"). The architect checks every word against reality ("which wall is south? is there a south wall?"), a cost engineer simplifies the drawing without changing the kitchen, and finally a contractor picks the actual materials and tools. Catalyst has the same roles: the parser writes down the wish, the analyzer checks it against the catalog, the optimizer simplifies it, and the planner chooses the concrete algorithms. Only then does any work start.
:::

[[fig:catalyst_pipeline]]

Take this query. Python code and SQL give the same trees, because the DataFrame API builds the same logical operators the parser would.

```python
q = (o.join(u, "user_id")                    # o: orders, u: users, both Parquet
       .filter(F.col("country") == "IN")
       .select("order_id", "amount", "name"))
q.explain(mode="extended")   # parsed, analyzed, optimized and physical plans
qe = q._jdf.queryExecution() # JVM object; qe.optimizedPlan(), qe.executedPlan() ...
```

`explain` takes five modes: `simple` (physical plan only), `extended` (all four plans), `codegen` (generated Java), `cost` (optimized plan with statistics) and `formatted` (physical plan as an outline plus a details section per node, the default in the SQL tab since `spark.sql.ui.explainMode` is `FORMATTED`). The phases in detail:

1. **Parsing** (`SparkSqlParser`, an ANTLR grammar) turns SQL text into an *unresolved logical plan*. The DataFrame API skips the grammar and builds the same tree directly. Names such as `country` and `orders` are still just strings, marked with a quote in plan output (`'Project ['order_id, 'amount, 'name]`). Syntax errors (`ParseException`) are raised here, immediately, even though the query has not run.
2. **Analysis** (`Analyzer`) is a set of rule batches that resolve every name and type. Rules such as `ResolveRelations` look up `orders` in the catalog, `ResolveReferences` binds `country` to the exact column of `users` and gives it an expression id (`country#13`), `ResolveFunctions` finds functions, and the type-coercion rules insert casts so that `bigint + int` becomes a legal expression. After the rules, `CheckAnalysis` walks the tree and raises `AnalysisException` for anything still unresolved: a misspelled column, an ambiguous reference, a missing table, a window function without ordering. In the DataFrame API this exception appears on the line that builds the plan, not at `show()`, because Spark analyzes eagerly.
3. **Logical optimization** (`SparkOptimizer`, extending the base `Optimizer`) rewrites the analyzed tree into a cheaper, equivalent one. The next topic is about its rules.
4. **Physical planning** (`SparkPlanner`) applies *strategies* (`FileSourceStrategy`, `DataSourceStrategy`, `Aggregation`, `JoinSelection`, `BasicOperators` and others). Each strategy pattern-matches logical operators and returns candidate physical operators. In practice the choice is not a global cost search: strategies are tried in order and decide with local rules, hints and size estimates. The best-known decision is `JoinSelection`: honour a join hint first, else broadcast a side whose estimated size is under `spark.sql.autoBroadcastJoinThreshold` (10 MB), else a shuffled hash join in the narrow cases where it applies, else sort-merge join (`spark.sql.join.preferSortMergeJoin` is true).
5. **Preparation** turns `sparkPlan` into `executedPlan` with a fixed list of physical rules: `InsertAdaptiveSparkPlan` (wrap in AQE), `PlanSubqueries`, `EnsureRequirements` (insert an `Exchange` or `Sort` wherever a child's partitioning or ordering does not satisfy its parent), `CollapseCodegenStages` (fuse operators into the `*(n)` groups that [Tungsten](#tungsten) generates code for) and `ReuseExchangeAndSubquery` (share identical exchanges).
6. **Execution**: `executedPlan.execute()` returns an `RDD[InternalRow]` whose lineage mirrors the plan, and the [DAGScheduler](#sched) cuts it into stages at each shuffle.

> **Tip:** Because every phase is lazy and cached on the DataFrame's `QueryExecution`, `explain` costs almost nothing and does not run the query. It does, however, reuse a cached plan: after changing a configuration, rebuild the DataFrame to see the new plan. On Spark 4.3.0 re-calling `explain` on the same DataFrame after setting `spark.sql.execution.replaceHashWithSortAgg` showed the old plan.

**The rule engine.** Everything between phases 2 and 5 is built from `TreeNode` (every plan and expression is an immutable tree with `transform` methods) and `RuleExecutor`. A `RuleExecutor` holds an ordered list of `Batch(name, strategy, rules...)`. The strategy is `Once` (apply the batch one time) or `FixedPoint(maxIterations)`: apply all rules of the batch in order, compare the resulting tree with the previous one, and repeat until nothing changes or `spark.sql.optimizer.maxIterations` (100) is reached. Fixed point matters because rules enable each other: pushing a filter below a join exposes a scan that column pruning can then trim; folding a constant may make a predicate `true`, which another rule then removes.

```text
Optimized Logical Plan                         Physical Plan (trimmed)
Project [order_id, amount, name]               AdaptiveSparkPlan isFinalPlan=false
+- Join Inner, (user_id = user_id)             +- Project [order_id, amount, name]
   :- Filter isnotnull(user_id)                   +- BroadcastHashJoin [user_id], [user_id], Inner, BuildRight
   :  +- Relation [order_id,user_id,amount]         :- Filter isnotnull(user_id)
   +- Project [user_id, name]                       :  +- FileScan parquet [order_id,user_id,amount] ...
      +- Filter (isnotnull(country)                 +- BroadcastExchange HashedRelationBroadcastMode(...)
         AND (country = IN)                            +- Project [user_id, name]
         AND isnotnull(user_id))                          +- Filter (isnotnull(country) AND (country = IN) ...
         +- Relation [user_id,name,country]                  +- FileScan parquet [user_id,name,country] ...
```

On Spark 4.3.0 the plans for this query show four things worth naming. The `country = 'IN'` filter, written after the join, has moved onto the users side. Each scan lists only the columns it needs. `isnotnull(user_id)` appears on both sides although nobody wrote it: an inner equi-join can never match a null key, so the optimizer infers the filter (`InferFiltersFromConstraints`) and the scan can skip null rows. And, because the filtered users side is estimated well under 10 MB, the join became a `BroadcastHashJoin` with `BuildRight` (the right side is the one that gets broadcast). The whole plan is wrapped in `AdaptiveSparkPlan isFinalPlan=false`: with AQE on, this is the *initial* plan, and Spark re-optimizes at runtime after each shuffle using real sizes.

> **Pitfall:** `DataFrame.explain()` in PySpark prints to the console and returns nothing, and it shows the plan *before* AQE has run. For the plan that actually executed, run the query and read the SQL tab, or call `explain` again after an action: on 4.3.0 the same DataFrame then prints `isFinalPlan=true` with a `Final Plan` and an `Initial Plan` section.

::: deeper
**Where the five plans live.** `QueryExecution` has lazy members `logical`, `analyzed`, `optimizedPlan`, `sparkPlan`, `executedPlan` (and `withCachedData`, the analyzed plan with cached subtrees swapped for `InMemoryRelation`, which is why a cached DataFrame becomes a boundary for pushdown). From PySpark only `explain` is public, but `df._jdf.queryExecution()` exposes the JVM object. On 4.3.0 `qe.optimizedPlan()` printed a `Project` logical node, `qe.sparkPlan()` a `ProjectExec`, and `qe.executedPlan()` an `AdaptiveSparkPlanExec`. Spark Connect clients cannot reach these internals; they get the plan text through `explain`.

**Why the logical and physical worlds are separate.** Logical operators say *what* (`Join`, `Aggregate`), physical operators say *how* (`SortMergeJoinExec`, `HashAggregateExec`). The split is what lets one logical `Join` become a broadcast, shuffled hash, sort-merge or nested-loop join depending on sizes and hints, and it is the core design idea of the SIGMOD 2015 paper: optimization is expressed as pattern-matching rules over trees in Scala, so users and data sources can add rules (`spark.experimental.extraOptimizations`, `SparkSessionExtensions`).

**Plan identity.** `#13` after a column name is an `ExprId`, unique per attribute instance, which is how the analyzer distinguishes the `user_id` of two different tables. Plans with the same shape but different ids are the same query for humans; Spark's `sameResult` check normalizes ids, which is how exchange reuse finds duplicates.

**Cost of planning.** Analysis and optimization run on the driver and are roughly proportional to tree size times rule count times fixed-point iterations. Hundreds of `withColumn` calls or a loop that unions thousands of DataFrames produce deep trees, and the driver can spend minutes in planning before a single task starts. The symptom is a long gap in the UI between submission and the first job, with a busy driver. Batch the work into one `select`, or break lineage with a write and re-read.

> **Interview:** "Walk me through what happens when I call `df.filter(...).join(...).show()`." A strong answer: "Calls only build an unresolved logical plan. The action triggers `QueryExecution`: the analyzer resolves names against the catalog and throws `AnalysisException` on bad ones, the optimizer runs rule batches to fixed point (pushdown, pruning, folding, inferred null filters), the planner's strategies pick physical operators, for example a broadcast hash join if a side is estimated under 10 MB, and preparation rules add exchanges, wrap the plan in AQE and fuse operators into codegen stages. Executing that plan gives an RDD graph that the DAG scheduler cuts into stages at each exchange. With AQE the plan is revisited after every shuffle using real statistics."
:::

::: check
?? Walk through Catalyst's phases for a filter on a joined table.
Parse to an unresolved plan, resolve names against the catalog, push the filter below the join and into the scan and prune columns, then choose physical operators (for example broadcast hash join) and generate code; AQE may re-plan at runtime.

?? A query has a misspelled column name. In which phase does it fail, and with which exception?
In analysis, with `AnalysisException`. In the DataFrame API it appears when the plan is built, before any action, because the analyzer runs eagerly.

?? What does `isFinalPlan=false` mean?
It is AQE's initial plan; the final plan, after runtime re-optimization, is visible in the SQL tab once the query has run (or by calling `explain` again after an action).
:::

::: resources
- Blog: [Deep Dive into Spark SQL's Catalyst Optimizer](https://www.databricks.com/blog/2015/04/13/deep-dive-into-spark-sqls-catalyst-optimizer.html) · Databricks, the original description of trees, rules and the four phases
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · SIGMOD 2015, section 4 describes Catalyst
- Blog: [Spark Internals stories: From SQL to a running plan](https://vinodkc.github.io/sparklearning/catalyst/from_sql_to_physical_plan.html) · Vinod KC
- Blog: [Spark Internals stories: The analyzer's resolution rules](https://vinodkc.github.io/sparklearning/catalyst/analyzer_rules.html) · Vinod KC
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · rule-by-rule reference
- Repo: [QueryExecution.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/QueryExecution.scala) · the five plans and the preparation rules
:::

### Optimizer rules to know by name

::: plain
A good editor does not change what you said, only how many words it takes to say it: delete the sentence you wrote twice, merge two short paragraphs, cut the quote you never use. Optimizer rules are those edits. They never change the answer, and they apply only when they can *prove* that the answer stays the same. That proof is exactly where they stop working: if Spark cannot see inside something, it cannot prove anything about it.
:::

The logical optimizer has well over a hundred rules. Fewer than twenty matter when you debug a slow query, and they fall into four families.

| Family | Rules | What they do |
|---|---|---|
| Move work toward the data | `PushDownPredicates` (including `PushPredicateThroughNonJoin` and through joins), `LimitPushDown`, `ColumnPruning`, nested schema pruning | Filters, limits and column lists travel down the tree until they reach the scan, so the source reads less |
| Simplify expressions | `ConstantFolding`, `NullPropagation`, `BooleanSimplification`, `OptimizeIn`, `SimplifyCasts`, `CombineFilters` | Evaluate or remove what is knowable at planning time |
| Merge operators | `CollapseProject`, `CombineFilters`, `RemoveRedundantSorts`, `EliminateSorts`, `RemoveNoopOperators` | Fewer nodes, fewer passes, fewer rows materialized |
| Change the plan's shape | `InferFiltersFromConstraints`, `EliminateOuterJoin`, `ReorderJoin`, `CostBasedJoinReorder`, `RewriteDistinctAggregates`, `PushDownJoinThroughUnion` | Add filters, downgrade joins, reorder joins, rewrite distinct aggregates |

[[fig:catalyst_rules]]

**Predicate pushdown.** A filter on the output of a join is moved below the join when it refers to one side only. Then it moves through projections and, if the scan supports it, into the scan: `PushedFilters` for the file format (Parquet row-group statistics and dictionary checks, ORC stripe statistics) and `PartitionFilters` for partition directories. Outer joins are the subtle case: a filter on the null-supplying side of a `LEFT JOIN` cannot be pushed below the join, because it would change which rows get null-extended. `EliminateOuterJoin` helps in reverse: if a later filter rejects null on the null-supplying side (`WHERE b.x = 1` after `a LEFT JOIN b`), the outer join is really an inner join, and the optimizer rewrites it, which then lets the filter push down.

**Column pruning** removes columns that no ancestor uses. For Parquet and ORC this means the scan's `ReadSchema` is only the needed columns, and with `spark.sql.optimizer.nestedSchemaPruning.enabled` (true) it can narrow to individual fields of a struct. `select("*")` followed by a narrow `select` still prunes, as long as nothing opaque sits in between.

**Constant folding, null propagation and boolean simplification.** `1 + 2 + id` becomes `id + 3`; `x = NULL` becomes `NULL`; `true AND x` becomes `x`; `WHERE 1 = 1` disappears. The usefulness is less in the saved arithmetic than in what folding unlocks: a filter that folds to `false` replaces the whole subtree with an empty relation, so no files are read. `OptimizeIn` turns an `IN` list longer than `spark.sql.optimizer.inSetConversionThreshold` (10) into a hash-set lookup (`InSet`).

**Combine and collapse.** Adjacent `Filter`s become one with `AND`; adjacent `Project`s become one, with the lower expressions inlined into the upper ones. By default Spark avoids this inlining when it would duplicate an expensive expression such as a UDF call used several times (`spark.sql.optimizer.avoidCollapseUDFWithExpensiveExpr` is true), because evaluating `f(x)` three times costs more than materializing it once.

**Join reordering and CBO.** `ReorderJoin` reorders inner joins by moving the ones that have a join condition ahead of cross products. `CostBasedJoinReorder` goes further and uses statistics to search for the order with the smallest intermediate results, using dynamic programming up to `spark.sql.cbo.joinReorder.dp.threshold` (12) tables. It only runs if `spark.sql.cbo.enabled` **and** `spark.sql.cbo.joinReorder.enabled` are true; both default to false on 4.3.0. The statistics topic below explains why that is a reasonable default.

**Excluding and watching rules.** `spark.sql.optimizer.excludedRules` takes a comma-separated list of fully qualified rule class names and skips them. It is a debugging tool: it tells you whether a rule caused a bad plan or a wrong result. Some rules are not excludable because correctness depends on them, and Spark logs a warning when it ignores such a request. `spark.sql.planChangeLog.level` and `spark.sql.planChangeLog.rules` log each plan change a chosen rule makes, which shows exactly which rule rewrote what. AQE has its own list, `spark.sql.adaptive.optimizer.excludedRules`.

```python
t = lambda: s.range(5).select((F.lit(1) + F.lit(2) + F.col("id")).alias("x")).filter(F.lit(1) == 1)
t().explain(mode="extended")       # Optimized: Project [(id + 3) AS x]      (no Filter left)
s.conf.set("spark.sql.optimizer.excludedRules",
  "org.apache.spark.sql.catalyst.optimizer.ConstantFolding,"
  "org.apache.spark.sql.catalyst.optimizer.BooleanSimplification")
t().explain(mode="extended")       # Optimized: Project [(cast((1 + 2) as bigint) + id) AS x]
```

On Spark 4.3.0 both rules together produce the second plan: the constant stayed unfolded. (The `Filter (1 = 1)` is gone in both cases, because other rules also remove always-true filters.)

**What blocks the optimizer.** All rules need to see expressions. These common situations hide them:

- **Python UDFs** are opaque: no pushdown through them and no codegen around them. A filter on a UDF result runs the UDF on every row first (the `ArrowEvalPython` node sits below the `Filter`). See [UDFs, pandas and Arrow in PySpark](#udf).
- **Casts on columns in filters**: `CAST(id AS STRING) = '42'` can prevent pushdown or partition pruning because the source sees a function of the column, not the column. Compare with the column's own type.
- **Non-deterministic expressions** (`rand()`, `monotonically_increasing_id()`, some UDFs) cannot be moved across operators, duplicated or removed, because the result would depend on where they are evaluated.
- **Cached DataFrames**: the cache boundary stops pushdown into the original source, since Spark reads the cached data instead. A filter added after `cache()` scans the cached relation.
- **Huge plans**: hundreds of `withColumn` calls or unions slow analysis and optimization themselves.

> **Pitfall:** Splitting logic across `.withColumn("flag", udf(...))` then `.filter("flag")` feels clean but forces the UDF to run on every row before any filter. Where possible, filter on native columns first and apply the UDF to what is left.

::: deeper
**Not every rule is a pure optimization.** Some rules exist to make the plan executable. `RewriteDistinctAggregates` replaces multiple `count(distinct ...)` with an `Expand` operator, a physical form with different cost characteristics (see the plan-reading topic). `ExtractPythonUDFs` splits Python UDFs out of expressions into dedicated nodes. `SparkOptimizer` adds batches on top of the generic `Optimizer`: `PruneFileSourcePartitions` (partition pruning for file tables), `V2ScanRelationPushDown` (DataSource V2 pushdown, covered in a later topic), the dynamic partition pruning rule `PartitionPruning` and the runtime filter rule `InjectRuntimeFilter`.

**Constraints inference** is the engine behind inferred `IsNotNull` filters. `QueryPlan.constraints` derives facts that must hold for every output row (for example `a = b AND a = 5` implies `b = 5`) and `InferFiltersFromConstraints` turns useful ones into filters. It can backfire: on very wide, deeply nested plans, constraint propagation is itself expensive. `spark.sql.constraintPropagation.enabled` (true) turns it off for such cases, at the price of fewer inferred filters.

**Correctness traps.** Rules must preserve semantics, including for nulls and ties. Famous examples are `NOT IN` with nulls (`NOT IN` against a subquery containing a null returns no rows, so Spark plans a slower null-aware anti join), `LIMIT` pushed through outer joins only when safe, and non-deterministic filters. When results differ between two runs of the same query, exclude suspect rules to bisect. A rule bug is rare but real; the JIRA history has several wrong-result fixes in `PushDownPredicates` variants.

**A newer, optional extension.** Spark 4.3.0 lists `spark.sql.experimental.optimizer.pyTranspilers` (default `catalyst`) and `spark.sql.experimental.optimizer.transpilePyUDFs` (default `false`). When enabled, Spark tries to translate simple Python UDFs into native Catalyst expressions so they become visible to the optimizer. Both are marked experimental; check the configuration documentation of your exact version before relying on them.

> **Interview:** "A filter you expected to see in `PushedFilters` is missing. What do you check?" Model answer: "First the column and expression: is the filter on the raw column, or on a cast, UDF or non-deterministic function? Then the source: pushdown only reaches sources that support it, and `spark.sql.parquet.filterPushdown` must be on. Then the plan position: a filter behind a cache boundary, an outer join's null-supplying side or an aggregate that it depends on cannot be pushed. I would run `explain(mode='formatted')`, look at the scan's `PushedFilters` and `PartitionFilters`, and if needed exclude a rule or turn on `planChangeLog` to see which rule touched the filter."
:::

::: check
?? Where in `explain` output do you confirm that a filter reached Parquet?
In the FileScan node's `PushedFilters` (and `PartitionFilters` for partition columns). The `Filter` node above the scan stays in the plan either way; it re-checks the rows.

?? Name three things that prevent predicate pushdown.
Filters on UDF results, casts on the filtered column, non-deterministic expressions, and filters applied after a cache boundary.

?? Why can a query with a cached DataFrame read more data than the same query without caching?
The cache is a boundary: filters added later cannot be pushed into the original source, so the full cached data is scanned.
:::

::: resources
- Book: [The Internals of Spark SQL: SparkOptimizer](https://books.japila.pl/spark-sql-internals/SparkOptimizer/) · the batches added on top of the base optimizer
- Blog: [Spark Internals stories: The optimizer's rulebook](https://vinodkc.github.io/sparklearning/catalyst/optimizer_rules.html) · Vinod KC
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · official, join strategy hints, broadcast threshold and AQE settings
- Repo: [Optimizer.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/Optimizer.scala) · the batch list, rule by rule
- Repo: [RuleExecutor.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/rules/RuleExecutor.scala) · Once and FixedPoint batches
:::

## Using runtime information and statistics

Static rules only know the query text and the schema. The next two topics cover the two ways Spark learns more: at runtime, where it uses real results of the cheap side of a join to shrink the expensive side (dynamic partition pruning and bloom filters), and at planning time, where it uses sizes and statistics, whose limits explain most "why did Spark pick that join" questions.

### Dynamic partition pruning and runtime bloom filters

::: plain
You are looking for a friend in a huge conference hall. Static pruning is walking only the rooms the programme says could matter. Dynamic pruning is first asking the front desk "which rooms are my friends' companies using today?" and then visiting only those. A runtime bloom filter is a short checklist handed to everyone at the door: "only people on this list go through to the next hall". Both ask a small, cheap question first so the expensive question touches less data.
:::

Star-schema queries have the shape "big fact table, join a small dimension, filter the dimension". The filter is on the dimension (`dates.week = 'last'`), so static rules cannot push it into the fact table: the fact scan has no filter of its own, and without help it reads every partition and relies on the join to throw rows away.

**Dynamic partition pruning (DPP)** fixes the case where the fact table is **partitioned by the join key** (for example `date_key`). The planner rewrites the plan so the fact scan carries a *dynamic pruning filter*: a subquery that evaluates the filtered dimension side and returns the set of keys, which the scan uses as a partition filter before listing and reading files. If the broadcast exchange for the dimension is going to exist anyway, the subquery reuses it, so the pruning is nearly free.

DPP applies when all of these hold: the fact side is a partitioned file source (or a DSv2 source that supports runtime filtering, `SupportsRuntimeV2Filtering`), the join is on the partition column itself, the dimension side has a filter that looks selective, and the estimated benefit beats the cost (`spark.sql.optimizer.dynamicPartitionPruning.enabled` true; `...useStats` true; `...fallbackFilterRatio` 0.5, the selectivity assumed when no statistics exist; `...reuseBroadcastOnly` true, so by default DPP is only used when the dimension side can be reused as a broadcast).

```text
FileScan parquet [v,p,dk] ..., PartitionFilters: [isnotnull(dk),
   dynamicpruningexpression(dk IN dynamicpruning#25)]
   +- SubqueryAdaptiveBroadcast dynamicpruning#25, [0], true, Project [cast(dk as int) AS dk, recent], [dk]
      +- AdaptiveSparkPlan ... Filter ((isnotnull(dk) AND (dk >= 18)) ...
```

On Spark 4.3.0 this appeared for a fact table partitioned by `dk` (20 partitions, 3 million rows) joined to a 20-row dimension filtered with `dk >= 18`. After the query ran, the final plan showed a `SubqueryBroadcast` with a `ReusedExchange` of the dimension's broadcast: the pruning subquery cost no extra scan. A bare boolean filter on the dimension (`WHERE recent`) produced no pruning filter in a test on 4.3.0, even with the same 3-million-row fact table: the predicate must look selective (a comparison, `IN`, a string match), and the estimated saving must beat the cost of the subquery.

> **Tip:** To check that DPP fired, look at the fact scan's `PartitionFilters` for `dynamicpruningexpression(...)`. To make it fire, keep the join key's type the same on both sides (a `bigint` dimension key against an `int` partition column adds casts that make matching harder), and filter the dimension with an explicit predicate.

**Runtime bloom filters** cover the case where the fact table is **not** partitioned by the join key and the join will be a shuffle join. If one side is small enough and has a selective filter, Spark first runs an aggregate over its join keys, `bloom_filter_agg`, which builds a bloom filter (a bit array that answers "definitely not present" or "maybe present"), and injects a `might_contain(<bloom filter>, key)` filter on the *other* side, below its shuffle. Rows that cannot match are dropped before they are serialized, written, sent and read. The false positives are harmless: the join still removes them.

The knobs, with their 4.3.0 defaults: `spark.sql.optimizer.runtime.bloomFilter.enabled` true; `...creationSideThreshold` 10 MB (the filtered small side must be at most this large); `...applicationSideScanSizeThreshold` 10 GB (the side that gets filtered must scan at least this much, otherwise it is not worth it); `...expectedNumItems` 1,000,000, `...numBits` 8,388,608 and `...maxNumBits` 67,108,864 (filter sizing); `spark.sql.optimizer.runtimeFilter.number.threshold` 10 (at most ten runtime filters per query). To see the plan in a test the thresholds had to be lowered (`applicationSideScanSizeThreshold` to 1 KB and broadcast disabled) because the tables were tiny; the plan then showed `might_contain(Subquery ..., xxhash64(user_id, 42))` inside a `Filter` *below* the `Exchange` of the big side, and an `ObjectHashAggregate` using `bloom_filter_agg` as the subquery.

[[fig:catalyst_runtime]]

| Technique | Needs | Removes | Visible in plan as |
|---|---|---|---|
| Static partition pruning | Filter on partition column in the query | Whole partitions, at planning time | `PartitionFilters` with literals |
| Dynamic partition pruning | Partitioned fact, join on partition column, selective dimension filter | Whole partitions, at runtime | `dynamicpruningexpression`, `SubqueryBroadcast` |
| Runtime bloom filter | Shuffle join, small filtered side, large other side | Rows, before the shuffle | `might_contain`, `bloom_filter_agg` |
| Broadcast join | One side under the broadcast threshold | The shuffle of the large side | `BroadcastExchange` |

> **Pitfall:** Neither technique helps if the dimension filter is not really selective, and both add work: DPP evaluates an extra subquery, the bloom filter an extra aggregate. They are default-on because the planner only injects them when its estimates say the saving is large, which is why wrong estimates (next topic) show up here as missing pruning.

::: deeper
**Where in the code.** `PartitionPruning` (a logical rule in `SparkOptimizer`) places a `DynamicPruningSubquery` on the fact scan. During physical preparation `PlanDynamicPruningFilters` turns it into either a `SubqueryBroadcastExec` that reuses an existing `BroadcastExchangeExec`, or, when reuse is not possible and `reuseBroadcastOnly` is off, a separate aggregate subquery. Under AQE the broadcast is not known at planning time, so the scan carries a `SubqueryAdaptiveBroadcast` placeholder (visible in the initial plan above), replaced after the dimension's stage finishes. `InjectRuntimeFilter` is the logical rule for bloom filters.

**Failure and cost modes.** A DPP subquery must finish before the fact scan can list files, so a slow dimension scan delays the whole stage; with a huge dimension the benefit analysis rejects pruning. Bloom filter bits are fixed-size: `expectedNumItems` far below the real key count raises the false-positive rate and the filter drops fewer rows, an effect you see only as a still-large Shuffle Write. Maximum bits cap the memory the filter uses on every executor.

**Lakehouse tables.** Iceberg and Delta tables are also pruned at runtime, through DSv2 runtime filtering, with their own file-level statistics; see the [lakehouse section of the data engineering course](index.html#lakehouse) for how partition evolution and file statistics interact with pruning. For non-partitioned or high-cardinality keys, data clustering and sorting by the join key helps min/max skipping more than DPP does.

> **Interview:** "Explain dynamic partition pruning and when it does not help." A good answer: "It is a runtime partition filter derived from the dimension side of a join. The planner adds a pruning subquery to the partitioned fact scan, ideally reusing the dimension's broadcast, so the fact table reads only partitions whose key survives the dimension filter. It needs the fact table partitioned by the join key and a selective-looking dimension filter. It does not help when the join key is not the partition column, when the filter keeps most of the dimension, or when estimates say the benefit is too small. For shuffle joins on non-partition keys Spark uses a runtime bloom filter instead, which removes rows rather than partitions."
:::

::: check
?? What does dynamic partition pruning do and when does it apply?
It uses join keys from a filtered dimension at runtime to prune partitions of a partitioned fact table in the same join. It needs the join key to be the fact table's partition column and a selective dimension filter.

?? How do you see in a plan that a bloom filter was injected, and what does it save?
A `Filter` with `might_contain(...)` on the large side below its `Exchange`, plus a `bloom_filter_agg` subquery over the small side. It saves serializing, shuffling and reading rows that cannot match.

?? Why might a star-schema query not get DPP even though the fact table is partitioned?
The join key is not the partition column (or a cast hides it), the dimension filter is not selective-looking, the fact table is too small for the estimated saving, or the dimension cannot be reused as a broadcast while `reuseBroadcastOnly` is true.
:::

::: resources
- Docs: [Performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · the official list of runtime-related SQL settings
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · pages on PartitionPruning and runtime filters
- Article: [SPARK-11150: Dynamic partition pruning](https://issues.apache.org/jira/browse/SPARK-11150) · the original design discussion
- Article: [SPARK-32268: Bloom Filter Join](https://issues.apache.org/jira/browse/SPARK-32268) · the runtime bloom filter design (fixed in 3.3.0)
- Repo: [InjectRuntimeFilter.scala](https://github.com/apache/spark/blob/master/sql/catalyst/src/main/scala/org/apache/spark/sql/catalyst/optimizer/InjectRuntimeFilter.scala) · the rule that builds the filter and its subquery
:::

### Statistics, cost and DataSource V2 pushdown

::: plain
The planner is a builder who must decide, before opening the boxes, whether a delivery fits through the door. With no labels, it weighs each box and guesses. A label ("48 tins, 12 kg") makes the guess far better, but labels go stale and need someone to write them. Statistics are the labels, and `ANALYZE TABLE` is the person writing them.
:::

Many physical choices are size questions: broadcast or shuffle, which side to build, whether DPP pays off. Catalyst answers with a `Statistics` object per plan node: `sizeInBytes` (always present) and, when known, `rowCount` and per-column statistics.

**Where estimates come from.** For a file-based table without statistics, a leaf's size is the sum of its file sizes. Operators above it adjust that number with *rules of thumb*: a filter without column statistics gets a default selectivity, a projection scales by column width, and a join with no row counts falls back to a very pessimistic product of the input sizes. On Spark 4.3.0, for a 441 KiB orders scan and a 12 KiB users scan, `explain(mode="cost")` reported a join estimate of 3.3 GiB. That number is about the Cartesian size, not about reality, and it is why the broadcast decision uses the *scan and filter* sizes of each side rather than the join's output.

**Table and column statistics.** `ANALYZE TABLE t COMPUTE STATISTICS` stores the table's size in bytes and row count; `COMPUTE STATISTICS FOR COLUMNS a, b` adds per-column distinct count (approximate, `spark.sql.statistics.ndv.maxError` 0.05), min, max, null count, average and maximum length, and, if `spark.sql.statistics.histogram.enabled` is true, equi-height histograms (`spark.sql.statistics.histogram.numBins` 254). The metastore keeps them. A table statistics refresh after writes is manual unless `spark.sql.statistics.size.autoUpdate.enabled` (false by default) keeps only the size current; row counts and column statistics go stale.

```python
s.sql("ANALYZE TABLE orders_t COMPUTE STATISTICS FOR COLUMNS user_id, amount")
s.conf.set("spark.sql.cbo.enabled", "true")
s.sql("SELECT * FROM orders_t WHERE amount > 100").explain(mode="cost")
# before ANALYZE:  Relation ..., Statistics(sizeInBytes=442.3 KiB)
# after ANALYZE:   Relation ..., Statistics(sizeInBytes=3.1 MiB, rowCount=1.00E+5)
#                  Filter ..., Statistics(sizeInBytes=954.9 KiB, rowCount=3.06E+4)
s.sql("DESCRIBE EXTENDED orders_t amount")   # min 0.0, max 144.0, num_nulls 0, distinct_count 94
```

Two details in that output matter. With row counts, the filter estimate (30,600 of 100,000 rows) matches the real fraction (30 of 97 values pass `id % 97 > 66`), because min, max and distinct count let Catalyst compute a selectivity. And the relation's `sizeInBytes` *grew* from 442 KiB to 3.1 MiB: once a row count is known, size is estimated as rows times the width of the decoded row, not the compressed bytes on disk. A well-compressed table is much larger once in memory, which is the size that matters for a broadcast (the broadcast hash table is held in executor memory).

**The cost-based optimizer.** With `spark.sql.cbo.enabled` true, the estimators use column statistics (selectivity from min, max, distinct count and histograms) and the join reorderer can search for cheaper orders. The knobs are `spark.sql.cbo.joinReorder.enabled`, `spark.sql.cbo.joinReorder.dp.threshold` (12), `spark.sql.cbo.joinReorder.card.weight` (0.7) and `spark.sql.cbo.starSchemaDetection` (false). CBO is off by default for three reasons: it needs statistics that someone must maintain, the estimates compound errors through joins, and AQE now repairs the most expensive mistakes at runtime using real shuffle sizes. Teams with stable, regularly analyzed warehouse tables and many-way joins still gain from it; for everyone else the first stop is AQE and join hints.

> **Pitfall:** Stale statistics are worse than none. After a table doubles in size, `rowCount` and column statistics from last month make Catalyst pick a broadcast that no longer fits, and the executor dies with an out-of-memory error. If you enable CBO, schedule `ANALYZE TABLE` after loads, or keep the checks in the pipeline.

**DataSource V2 pushdown.** Connectors that implement DSv2 can accept work from Catalyst so less data crosses the wire. Spark's `V2ScanRelationPushDown` rule offers the connector, in this order, `TABLESAMPLE` (`SupportsPushDownTableSample`), filters (`SupportsPushDownV2Filters`), joins (`SupportsPushDownJoin`), aggregates (`SupportsPushDownAggregates`) and limit, offset and top-N (`SupportsPushDownLimit`, `SupportsPushDownOffset`, `SupportsPushDownTopN`); required columns (`SupportsPushDownRequiredColumns`) are pruned at the end. All of those interfaces are present in the 4.3.0 jars. The built-in JDBC source accepts, with per-option switches defaulting to true, `pushDownPredicate`, `pushDownAggregate`, `pushDownLimit`, `pushDownOffset` and `pushDownTableSample`, so `SELECT max(x) FROM jdbc_table` runs in the database and returns one row. A connector may accept only part of what it is offered; Spark keeps a residual `Filter` or aggregate for whatever the source did not take, which is why the plan always shows the filter node even when `PushedFilters` is filled. Join pushdown is offered through the `SupportsPushDownJoin` interface; whether a given connector implements it, and which join types it accepts, is up to the connector.

::: deeper
**How selectivity is estimated.** `FilterEstimation` computes, for a predicate such as `amount > 100`, the fraction of rows that pass, using the column's min and max (uniform assumption) or a histogram (equi-height bins) for skewed data; for equality it uses `1 / distinctCount`. `JoinEstimation` estimates join cardinality as `rows(left) * rows(right) / max(ndv(left key), ndv(right key))`, the textbook formula, and propagates column statistics upward. Without CBO enabled these estimators are bypassed for filters and joins, which is why `explain(mode="cost")` without CBO prints only sizes. `spark.sql.cbo.planStats.enabled` (false) makes the logical plan fetch row counts and column statistics from the catalog even when CBO is off.

**Why broadcast decisions are wrong in both directions.** An underestimate (stale or missing statistics on a table that has grown, a filter assumed very selective) lets a too-large side be broadcast: driver and executor OOM, or a broadcast timeout. An overestimate (a compressed file source scaled up, a join output assumed huge) causes an unneeded shuffle join. AQE re-checks after the map stages finish with exact shuffle sizes, so a sort-merge join can become a broadcast join at runtime, but only for sides that pass through an exchange first. Explicit `broadcast()` hints (or `/*+ BROADCAST(t) */`) override estimates for the intent you know, which is the right tool when you know the data.

**Cost of statistics.** `ANALYZE ... FOR COLUMNS` scans the full table, so run it after loads rather than per query. For Iceberg and Delta tables, file-level statistics live in the table metadata and the formats have their own commands; see the [lakehouse section](index.html#lakehouse) of the data engineering course.

> **Interview:** "Why did Spark choose a sort-merge join when one side is small?" Model answer: "Join selection is based on estimated size of that side's scan after filters, against `spark.sql.autoBroadcastJoinThreshold` (10 MB). Common reasons: no statistics so the estimate is the file size, and it is above the threshold, or the filter's selectivity is unknown; a transformation hides the size (an aggregate or UDF on the small side); or the table is compressed on disk but the estimate is in-memory size. I would check `explain(mode='cost')`, run `ANALYZE TABLE` or add a `broadcast()` hint, and check whether AQE converts it at runtime. I would not just raise the threshold globally because that moves the risk to driver and executor memory."
:::

::: check
?? Why are Spark's size estimates often wrong, and which three tools fix that?
Without statistics Spark uses file sizes and default selectivity guesses, and errors compound through filters and joins. `ANALYZE TABLE` (plus CBO), explicit join hints and AQE's runtime statistics all correct it.

?? What does `explain(mode='cost')` show, and what changes once you run `ANALYZE TABLE ... FOR COLUMNS`?
The optimized plan annotated with `Statistics(sizeInBytes, rowCount)` per node. After the analyze, row counts appear and filter estimates use min, max and distinct count instead of a default guess.

?? Which parts of a query can a DSv2 connector take over?
Filters, column lists, aggregates, limit, offset and top-N, `TABLESAMPLE`, and joins, as far as the connector implements the corresponding `SupportsPushDown...` interfaces; Spark keeps a residual operator for what it did not accept.
:::

::: resources
- Docs: [ANALYZE TABLE](https://spark.apache.org/docs/latest/sql-ref-syntax-aux-analyze-table.html) · official syntax for table, column and partition statistics
- Blog: [Spark Internals stories: Statistics and the cost-based optimizer](https://vinodkc.github.io/sparklearning/catalyst/statistics_and_cbo.html) · Vinod KC
- Book: [The Internals of Spark SQL: cost-based optimization](https://books.japila.pl/spark-sql-internals/cost-based-optimization/) · estimators and join reordering
- Docs: [JDBC data sources](https://spark.apache.org/docs/latest/sql-data-sources-jdbc.html) · pushDown options for predicates, aggregates, limit, offset and TABLESAMPLE
- Repo: [V2ScanRelationPushDown.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/datasources/v2/V2ScanRelationPushDown.scala) · the order in which pushdowns are offered
:::

## Reading plans

### Reading a physical plan node by node

::: plain
A physical plan is a recipe card written bottom to top: the first thing that happens is at the deepest, most indented line, and each line above consumes what the line below it produces. You do not read it like prose, you read it like a call stack. A few node names (`Exchange`, `HashAggregate`, `Sort`) tell you where the expensive steps are, and the rest is detail.
:::

Read from the leaves up, and ask three questions of every node: *what does it read or produce*, *does it need a shuffle or a sort*, and *is it inside a codegen stage*. The Spark UI draws the same tree in the SQL tab, with row counts and time per node.

[[fig:uiSql]]

[[fig:catalyst_stages]]

```text
AdaptiveSparkPlan isFinalPlan=true
+- == Final Plan ==
   +- *(2) HashAggregate(keys=[k], functions=[sum(id)])
      +- AQEShuffleRead coalesced
         +- Exchange hashpartitioning(k, 8), ENSURE_REQUIREMENTS, [plan_id=343]
            +- *(1) HashAggregate(keys=[k], functions=[partial_sum(id)])
               +- *(1) Project [(id % 10) AS k, id]
                  +- *(1) Range (0, 1000000, step=1, splits=4)
+- == Initial Plan == ... (the same tree without the AQEShuffleRead and *(n) markers)
```

The tour below uses plans produced on Spark 4.3.0 with `spark.sql.shuffle.partitions=8` unless stated otherwise.

**Scans.** `FileScan parquet [cols]` lists the columns it reads (`ReadSchema` in the detailed view, which is the pruned schema), `PartitionFilters` (directory pruning, static or dynamic), `PushedFilters` (handed to the Parquet or ORC reader; row groups whose statistics rule them out are skipped) and `DataFilters` (all data-column filters, pushed or not). `Batched: true` means the vectorized reader is used and a `ColumnarToRow` node converts batches to rows for the next operator. A `Filter` node above a scan whose `PushedFilters` are filled is normal: sources only promise to skip *some* rows, so Spark re-applies the filter.

**Exchange.** Every `Exchange` is a shuffle and a stage boundary, so count them first. The partitioning says why:

| Exchange partitioning | Produced by | Notes |
|---|---|---|
| `hashpartitioning(k, N)` | `groupBy`, joins, window `partitionBy`, `repartition("k")` | The default workhorse; `ENSURE_REQUIREMENTS` means a parent operator demanded this distribution, `REPARTITION_BY_COL` or `REPARTITION_BY_NUM` that the user did |
| `rangepartitioning(k ASC, N)` | global `orderBy` | Spark first runs a sampling job to pick boundaries, so a global sort shows an extra small job |
| `RoundRobinPartitioning(N)` | `repartition(N)` | Even sizes, no key semantics |
| `SinglePartition` | global limit, window without `partitionBy`, final merge | All data goes to one task: a scalability warning |
| `BroadcastExchange` | broadcast joins | Collects a small side on the driver and ships it to every executor; no shuffle of the large side |

`coalesce(n)` appears as `Coalesce n`, a narrow operator with **no** `Exchange`, so it can leave partitions unbalanced.

**BroadcastExchange vs ShuffleExchange.** A `BroadcastHashJoin` has one `BroadcastExchange` child and the other side stays in place. A `SortMergeJoin` has an `Exchange` plus a `Sort` on both sides. When the same exchange appears twice, the second shows as `ReusedExchange`, which saves work.

**`*(n)` markers.** Operators that share a number are fused into one generated Java function, so rows flow through them without materializing between operators. Operators without the marker run as separate interpreted-style nodes (`Exchange`, `Sort` with spills, Python UDF nodes, and anything when `spark.sql.codegen.maxFields` or the method-size limit `spark.sql.codegen.hugeMethodLimit` is exceeded). The number is the codegen stage id, not the Spark stage id. See [Tungsten](#tungsten).

**AQE wrappers.** `AdaptiveSparkPlan isFinalPlan=false` is the plan before runtime re-optimization; `isFinalPlan=true` appears once its query stages finished and shows both the `Final Plan` and the `Initial Plan`. `AQEShuffleRead` replaces a plain shuffle reader and carries a mode: `coalesced` (many small partitions merged), `skewed` and `local`, per the [AQE](#aqe) section. Query stages that finished and were reused show as `ShuffleQueryStage` and `BroadcastQueryStage`.

**Aggregates.** A grouped aggregation is a **pair** around an `Exchange`: `HashAggregate(... partial_sum(id))` computes per-partition partial results, the exchange sends each key to one partition, and `HashAggregate(... sum(id))` merges them. The partial step is why `groupBy` shuffles far less than the input size. Hash aggregation keeps a hash map in managed memory (`HashAggregate`); if it runs out of memory, it spills the map and switches to a sort-based approach. `ObjectHashAggregate` is used for aggregates with object buffers (`collect_set`, `bloom_filter_agg`, `percentile_approx`), and it falls back to sort-based aggregation once the number of keys exceeds `spark.sql.objectHashAggregate.sortBased.fallbackThreshold` (128). `SortAggregate` is the pure sort-based form. The rule `ReplaceHashWithSortAgg` (`spark.sql.execution.replaceHashWithSortAgg`, true on 4.3.0) swaps a hash aggregate for a sort aggregate when its input is already sorted on the grouping keys, for example directly after a sort-merge join on the same key: the plan then shows a single `SortAggregate` over the join and the partial step is gone, saving the hash map's memory.

**Expand.** `Expand` emits several output rows per input row, one per projection in a list, and is the price of two features. Multiple distinct aggregates: `countDistinct(id)` and `countDistinct(id % 7)` in one query produced an `Expand` with **three** projections (one carries the plain aggregate input, one each for the two distinct columns, tagged by a `gid` column), so every input row became three rows, followed by two aggregation stages and two exchanges. `rollup("k")` produced an `Expand` with two projections (the group and the grand total) and a `spark_grouping_id` column; `cube` over *n* columns produces 2^n projections. So a query with `cube` over five columns multiplies the data thirty-two-fold before aggregation, which is why large `cube` or many `countDistinct`s are common sources of huge spill.

**Window.** A `Window` node needs its input partitioned by the `partitionBy` keys and sorted by partition and order keys, so you will see `Exchange hashpartitioning`, then `Sort`, then `Window`. Window expressions with the **same** specification are computed by one `Window` node (two functions over the same spec in one trial formed a single node). Windows with a different `partitionBy` each add another exchange plus sort; with the same `partitionBy` but a different `orderBy` they share the exchange but add another `Sort`, as the plan showed. A window with no `partitionBy` uses `SinglePartition`: everything goes to one task. See [Aggregations and window functions](#agg).

**Sort.** A global `orderBy` is `Sort [k ASC], true` over `Exchange rangepartitioning`, with the sampling job mentioned above. `sortWithinPartitions("k")` is `Sort [k ASC], false` with **no** exchange: far cheaper, and enough when you only need sorted output files. `orderBy(...).limit(n)` becomes `TakeOrderedAndProject(limit=n ...)`, which keeps only the top *n* per partition and avoids the full sort. The optimizer also removes sorts that cannot matter: The optimizer dropped an `orderBy("id")` over `spark.range`, whose output is already ordered by `id`.

**Generate.** `explode` and `posexplode` become `Generate explode(...)`, which emits zero or more rows per input row. It can multiply row counts, so check the cardinality of the exploded column before joining after it.

**Python UDF nodes.** On Spark 4.3.0 an ordinary `@udf` runs in an `ArrowEvalPython` node, because `spark.sql.execution.pythonUDF.arrow.enabled` is true; with `useArrow=False` the node is `BatchEvalPython` (pickled rows, the older and slower protocol). A `pandas_udf` is also `ArrowEvalPython`, distinguished only by the evaluation type number at the end of the node (101 for Arrow-optimized UDFs, 200 for scalar pandas UDFs in these plans). The node always splits the codegen stage: the operators below it are `*(1)`, the Python node has no marker, and the operators above are `*(2)`. A `Filter` that depends on the UDF output sits above the node, so the UDF runs on every row. See [UDFs, pandas and Arrow in PySpark](#udf) and [the Python runtime](#pyruntime) for the data path.

> **Tip:** Count the Exchanges. Most optimization work is removing one (broadcast, pre-partitioned or bucketed data) or shrinking what goes into it (filter, project and pre-aggregate earlier). Then look for `SinglePartition`, `Expand` and `Generate`, which multiply or concentrate data.

> **Pitfall:** `explain()` shows what the planner *intends*. Real cost shows up in the SQL tab (rows output, spill size, time per node) and in the stage metrics: a plan can look perfect and still run slowly because of skew, which only measured numbers reveal.

::: deeper
**Reading `formatted` mode.** `explain(mode="formatted")` prints an outline with numbered nodes `(1)`, `(2)` and a details section per node: `Output`, `Input`, `Condition`, `Keys`, `Functions`, `Aggregate Attributes` and, for scans, `PushedFilters` and `ReadSchema`, each on its own line. It is easier to read for wide plans than the text tree, and it is what the SQL tab shows by default. The numbers refer to nodes in the outline, not to stages.

**Fallback and spill in aggregation.** `HashAggregateExec` uses `UnsafeFixedWidthAggregationMap` (see [Tungsten](#tungsten)). When memory runs short it spills the map to disk sorted by key and switches to merging sorted runs, which is where the "Spill" columns in stage metrics come from. Many distinct keys or wide buffers make it slower, not wrong. A very long tail of single-row groups is the worst case. `ObjectHashAggregate` has the explicit key-count fallback described above.

**Subtle plan details.** `BuildRight` or `BuildLeft` after `BroadcastHashJoin` says which side is broadcast; a broadcast of the wrong, larger side is a sign of stale statistics. `Project` with `[cast(dk as int) AS dk ...]` says a cast was introduced, which can defeat partition pruning. `ColumnarToRow` and `RowToColumnar` nodes mark transitions between columnar and row operators and cost a copy each. `Subquery` and `ReusedSubquery` show scalar subqueries and their reuse. `plan_id` values tie `Exchange`s to the UI's nodes and let you match a log line to a node.

**Mapping a plan to the UI.** An `Exchange` is where the stage graph splits. Its `Shuffle Write` is visible in the map stage and `Shuffle Read` in the reduce stage; the SQL tab shows "number of partitions", "data size" and, with AQE, the coalesced partition count. A final stage that has *one* task and big input is the `SinglePartition` exchange. When a node's "time" is far above its peers, check whether it is a `SortMergeJoin` with skew or a `Window` with a hot key.

> **Interview:** "Here is an explain output with `Exchange hashpartitioning`, two `HashAggregate`s and a `SortMergeJoin`. What would you look at first?" Model answer: "I read from the leaves: what each scan pushes (`PartitionFilters`, `PushedFilters`, `ReadSchema`), then count exchanges, because each is a shuffle and a stage. The two `HashAggregate`s around the exchange are the partial and final stages of a group by. For the sort-merge join I ask whether one side is small enough to broadcast or hint, whether AQE could convert or skew-split it, and whether the join keys' types match to avoid casts. Then I confirm with the SQL tab's row counts and spill instead of trusting the plan alone."
:::

::: check
?? What does `*(2)` mean in front of an operator?
It is a whole-stage codegen id: operators sharing the number are compiled into one generated function. It is not the Spark stage id.

?? Why does a global `orderBy` run an extra small job before the sort?
`Exchange rangepartitioning` needs partition boundaries, so Spark samples the data to estimate them before the shuffle.

?? Why can two `countDistinct` columns in one query cost far more than the input size suggests?
It rewrites to an `Expand` that emits one row per distinct column per input row (here three times the data), with extra aggregation stages; large `cube` or `rollup` have the same effect.
:::

::: resources
- Docs: [EXPLAIN](https://spark.apache.org/docs/latest/sql-ref-syntax-qry-explain.html) · official, all explain modes
- Blog: [Spark Internals stories: EXPLAIN yourself](https://vinodkc.github.io/sparklearning/catalyst/explain_output.html) · Vinod KC
- Book: [The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · one page per physical operator
- Repo: [SparkStrategies.scala](https://github.com/apache/spark/blob/master/sql/core/src/main/scala/org/apache/spark/sql/execution/SparkStrategies.scala) · where logical operators map to physical ones
- Docs: [Web UI: SQL tab](https://spark.apache.org/docs/latest/web-ui.html#sql-tab) · reading the per-node metrics
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| The five plans | `logical`, `analyzed`, `optimizedPlan`, `sparkPlan`, `executedPlan` on `QueryExecution` |
| Which exception for a bad column | `AnalysisException`, from the analyzer, when the plan is built |
| Fixed point | Rule batch repeats until the tree is unchanged, at most `spark.sql.optimizer.maxIterations` (100) |
| `explain` modes | `simple`, `extended`, `codegen`, `cost`, `formatted` |
| Rule exclusion | `spark.sql.optimizer.excludedRules` (fully qualified class names); AQE: `spark.sql.adaptive.optimizer.excludedRules` |
| Log rule effects | `spark.sql.planChangeLog.level` with `spark.sql.planChangeLog.rules` |
| Broadcast threshold | `spark.sql.autoBroadcastJoinThreshold` 10 MB, applied to the estimated size of one side |
| Join choice order | Hint, broadcast by size, shuffled hash in some cases, sort-merge (`preferSortMergeJoin` true) |
| Pushdown check | Scan's `PushedFilters`, `PartitionFilters`, `ReadSchema` |
| Pushdown blockers | UDFs, casts on the column, non-deterministic expressions, cache boundary, outer-join null side |
| DPP | `spark.sql.optimizer.dynamicPartitionPruning.enabled` true; `dynamicpruningexpression` in `PartitionFilters` |
| Runtime bloom filter | `spark.sql.optimizer.runtime.bloomFilter.enabled` true; creation side up to 10 MB, application side scans at least 10 GB |
| CBO | `spark.sql.cbo.enabled` and `spark.sql.cbo.joinReorder.enabled`, both false; needs `ANALYZE TABLE` |
| Statistics command | `ANALYZE TABLE t COMPUTE STATISTICS FOR COLUMNS a, b`; histograms need `spark.sql.statistics.histogram.enabled` |
| DSv2 pushdown | Filters, columns, aggregates, limit, offset, top-N, `TABLESAMPLE`, joins, if the connector implements them |
| `*(n)` | Whole-stage codegen id, not the stage id |
| Exchange types | `hashpartitioning`, `rangepartitioning`, `RoundRobinPartitioning`, `SinglePartition`, plus `BroadcastExchange` |
| Aggregate shape | `HashAggregate partial_*` then `Exchange` then `HashAggregate`; `ReplaceHashWithSortAgg` (default true) when input is sorted |
| Row multipliers | `Expand` (multiple distinct, `rollup`, `cube` 2^n), `Generate` (explode) |
| Python UDF node | `ArrowEvalPython` by default on 4.3.0; `BatchEvalPython` with `useArrow=False` |

### Practice

::: try
**1. Prove where a filter goes.** Join two Parquet tables, filter on a column of the smaller one after the join, and print the `extended` plan. List which of the four plans first shows the filter below the join, and where `PushedFilters` appears.
:::

?? Answer to 1
The parsed and analyzed plans keep `Filter` above `Join`. The optimized logical plan has it on the smaller table's side (plus inferred `isnotnull(user_id)` on both sides) and the physical plan's `FileScan` lists it in `PushedFilters`. The `Filter` node stays above the scan in the physical plan as well, because sources may skip rows without promising to.

::: try
**2. Break and fix a rule.** Exclude `ConstantFolding` and `BooleanSimplification` with `spark.sql.optimizer.excludedRules` on a query containing `1 + 2` and `WHERE 1 = 1`. Compare optimized plans, then restore the setting. Why is this a debugging tool and not a tuning tool?
:::

?? Answer to 2
With the rules excluded, the optimized plan keeps `(cast((1 + 2) as bigint) + id)` instead of `id + 3`. It is a debugging tool because it removes correctness-preserving simplifications and shows whether a rule is responsible for a wrong or slow plan, but it leaves the plan strictly less optimized.

::: try
**3. Production incident.** A nightly job joins a 2 TB fact table, partitioned by `event_date`, with a 50 MB `dim_calendar` filtered to the last 7 days. The Spark UI shows the fact scan reading all 1,500 partitions. Write down your investigation and what you would change.
:::

?? A solution to 3
Check `explain(mode='formatted')`: does the fact scan have `dynamicpruningexpression(...)` in `PartitionFilters`? If not, check that the join key is the partition column itself with identical types (no cast around it), that the dimension filter is an explicit selective predicate, that `spark.sql.optimizer.dynamicPartitionPruning.enabled` is true, and that the 50 MB dimension can be a broadcast (above the 10 MB default threshold it needs a `broadcast()` hint, because `reuseBroadcastOnly` is true by default). Run `ANALYZE TABLE` so benefit estimates are credible. If you can compute the date range in the driver, the simplest fix is a literal predicate on `event_date`, which gives static pruning and removes the dependency on runtime behaviour.

::: try
**4. Explain the join choice.** `explain(mode='cost')` shows an estimated size of 5 GiB for the small side of a join that really holds 8 MB after filters, and Spark plans a sort-merge join. Name three reasons and a fix for each.
:::

?? Answer to 4
No column statistics, so the filter's selectivity is a default guess and the leaf size is the file size: run `ANALYZE TABLE ... FOR COLUMNS`. The table is compressed on disk and stored statistics make the in-memory size look larger, or the stats are stale: refresh them or add `broadcast()`. The side passes through an operator whose estimate is pessimistic (an aggregate, a join): rely on AQE, which can convert the join at runtime, or hint it.

::: try
**5. Read a plan.** A plan has `Expand` with 8 projections above a scan, then `HashAggregate`, `Exchange hashpartitioning`, `HashAggregate`. What query produced it and what is the main risk?
:::

?? Answer to 5
A `cube` over three columns (2^3 = 8 grouping sets) or a combination of `rollup` and distinct aggregates. Each input row is emitted eight times before the partial aggregation, so shuffle and spill grow with the multiplier. Pre-aggregate before the cube, reduce the number of dimensions, or compute only the grouping sets you need with `grouping sets`.

### What comes next

The optimizer decides *what* to run; the next section, [Tungsten, code generation and columnar execution](#tungsten), explains *how fast it runs*: the binary row format, off-heap memory, the `*(n)` whole-stage code generation you now know how to spot in a plan, and the vectorized readers behind `ColumnarToRow`.
