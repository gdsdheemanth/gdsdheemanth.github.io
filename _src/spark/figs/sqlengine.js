/* sqlengine section diagrams */
Object.assign(FIGS, {
sqlengine_qe: { t: "One QueryExecution, seven lazy products", cap: "Each box is a lazy value of QueryExecution. Each arrow is one component: RuleExecutors (Analyzer, SparkOptimizer, the preparation rules), a cache lookup, or a strategy list (SparkPlanner). Nothing runs until an action asks for toRdd.",
  svg: S("sqe1", 250, "QueryExecution plans and the component that produces each one",
    B(4, 30, 92, 50, "box", ["logical", "as written"]) +
    B(114, 30, 92, 50, "box", ["analyzed", "resolved"]) +
    B(224, 30, 92, 50, "fill", ["withCached", "Data"]) +
    B(334, 30, 92, 50, "sp", ["optimized", "Plan"]) +
    B(444, 30, 92, 50, "ka", ["sparkPlan", "physical"]) +
    B(554, 30, 92, 50, "ka", ["executed", "Plan"]) +
    B(664, 30, 92, 50, "okf", ["toRdd", "RDD graph"]) +
    A("sqe1", "M96 55 L114 55") + A("sqe1", "M206 55 L224 55") + A("sqe1", "M316 55 L334 55") +
    A("sqe1", "M426 55 L444 55") + A("sqe1", "M536 55 L554 55") + A("sqe1", "M646 55 L664 55") +
    B(55, 120, 104, 40, "pr", ["Analyzer"]) +
    B(165, 120, 104, 40, "pr", ["CacheManager"]) +
    B(275, 120, 104, 40, "pr", ["SparkOptimizer"]) +
    B(385, 120, 104, 40, "pr", ["SparkPlanner"]) +
    B(495, 120, 104, 40, "pr", ["preparations"]) +
    B(605, 120, 104, 40, "pr", ["execute()"]) +
    A("sqe1", "M107 120 L107 82", "dash") + A("sqe1", "M217 120 L217 82", "dash") +
    A("sqe1", "M327 120 L327 82", "dash") + A("sqe1", "M437 120 L437 82", "dash") +
    A("sqe1", "M547 120 L547 82", "dash") + A("sqe1", "M657 120 L657 82", "dash") +
    T(107, 182, "RuleExecutor", "sm", "middle") + T(107, 198, "batches", "sm", "middle") +
    T(217, 182, "same-plan", "sm", "middle") + T(217, 198, "lookup", "sm", "middle") +
    T(327, 182, "RuleExecutor", "sm", "middle") + T(327, 198, "batches", "sm", "middle") +
    T(437, 182, "strategy list,", "sm", "middle") + T(437, 198, "first plan wins", "sm", "middle") +
    T(547, 182, "ordered rule", "sm", "middle") + T(547, 198, "list", "sm", "middle") +
    T(657, 182, "operators", "sm", "middle") + T(657, 198, "become RDDs", "sm", "middle") +
    T(380, 232, "explain(\"extended\") prints the first, second, fourth and sixth plan", "sm", "middle")
  ) },

sqlengine_prep: { t: "Where EnsureRequirements puts Exchange and Sort", cap: "A SortMergeJoinExec declares what it needs from both children. The rule compares that with each child's outputPartitioning and outputOrdering and adds an Exchange or a Sort only where the child falls short. A child that is already clustered and sorted gets neither.",
  svg: S("sqp1", 330, "SortMergeJoin requirements and the inserted Exchange and Sort",
    B(130, 14, 260, 50, "ka", ["SortMergeJoinExec [k]", "needs: clustered(k) + sorted(k)"]) +
    B(30, 100, 190, 36, "sp", ["SortExec k", "inserted"]) +
    B(300, 100, 190, 36, "sp", ["SortExec k", "inserted"]) +
    B(30, 160, 190, 36, "sp", ["ShuffleExchangeExec", "hashpartitioning(k, 200)"]) +
    B(300, 160, 190, 36, "sp", ["ShuffleExchangeExec", "hashpartitioning(k, 200)"]) +
    B(30, 222, 190, 36, "box", ["Scan a", "partitioning unknown"]) +
    B(300, 222, 190, 36, "box", ["Scan b", "partitioning unknown"]) +
    A("sqp1", "M125 100 L220 66") + A("sqp1", "M395 100 L300 66") +
    A("sqp1", "M125 160 L125 138") + A("sqp1", "M395 160 L395 138") +
    A("sqp1", "M125 222 L125 198") + A("sqp1", "M395 222 L395 198") +
    T(260, 292, "Child already hash-partitioned and sorted on k: nothing inserted", "sm", "middle") +
    T(260, 312, "(bucketed tables, a previous join or aggregate on the same key)", "sm", "middle") +
    B(540, 14, 210, 28, "pr", ["InsertAdaptiveSparkPlan"]) +
    B(540, 50, 210, 28, "pr", ["PlanSubqueries"]) +
    B(540, 86, 210, 28, "sp", ["EnsureRequirements"], true) +
    B(540, 122, 210, 28, "pr", ["RemoveRedundantSorts"]) +
    B(540, 158, 210, 28, "pr", ["CollapseCodegenStages"]) +
    B(540, 194, 210, 28, "pr", ["ReuseExchangeAndSubquery"]) +
    T(645, 246, "preparation rules, in", "sm", "middle") + T(645, 262, "roughly this order", "sm", "middle")
  ) },

sqlengine_codegen: { t: "From expression tree to one fused loop", cap: "eval walks the tree with a virtual call per node and per row. doGenCode makes each node emit a Java snippet; produce and consume chain the operators, and Janino compiles the result into one class whose (simplified here) loop has no per-node calls.",
  svg: S("sqc1", 290, "Interpreted evaluation compared with generated code",
    T(110, 20, "Interpreted: eval(row)", "b", "middle") +
    B(65, 34, 90, 32, "sp", ["GreaterThan"]) +
    B(10, 96, 90, 32, "sp", ["Add"]) +
    B(130, 96, 90, 32, "fill", ["Literal 5"]) +
    B(10, 152, 90, 44, "sp", ["Multiply", "id * 2"]) +
    B(130, 158, 90, 32, "fill", ["Literal 1"]) +
    A("sqc1", "M95 66 L60 96") + A("sqc1", "M125 66 L170 96") + A("sqc1", "M40 128 L40 152") + A("sqc1", "M80 128 L160 158") +
    T(110, 214, "virtual call at every node,", "sm", "middle") + T(110, 230, "for every row", "sm", "middle") +
    A("sqc1", "M235 110 L290 110", "acc") + T(262, 98, "doGenCode", "sm", "middle") +
    T(520, 20, "Generated: one class per stage", "b", "middle") +
    B(295, 34, 450, 160, "box", []) +
    T(310, 56, "while (range_nextIndex < range_end) {", "mono") +
    T(330, 76, "long v = id * 2 + 1;", "mono") +
    T(330, 96, "if (!(v > 5)) continue;", "mono") +
    T(330, 116, "rowWriter.write(0, v);", "mono") +
    T(330, 136, "append(row);", "mono") +
    T(310, 156, "}", "mono") +
    T(310, 182, "Range.produce > Filter.consume > Project.consume", "sm") +
    A("sqc1", "M520 194 L520 224", "acc") + T(530, 214, "Janino compiles at runtime", "sm") +
    B(395, 228, 250, 36, "okf", ["GeneratedIteratorForCodegenStage1"]) +
    T(520, 284, "*(1) in explain output", "sm", "middle")
  ) },

sqlengine_rewrites: { t: "Subqueries and windows rewritten into operators", cap: "Catalyst turns subquery syntax into joins and aggregates before planning. The window rewrite adds a Partial limit before the shuffle and a Final one after it, so top-N queries move far fewer rows.",
  svg: S("sqr1", 300, "Logical rewrites for subqueries and top-N window queries",
    B(10, 12, 270, 36, "box", ["x IN (SELECT ...), EXISTS"]) + A("sqr1", "M280 30 L340 30", "acc") + B(342, 12, 190, 36, "sp", ["Join LeftSemi"]) +
    B(10, 62, 270, 36, "box", ["NOT EXISTS"]) + A("sqr1", "M280 80 L340 80", "acc") + B(342, 62, 190, 36, "sp", ["Join LeftAnti"]) +
    B(10, 112, 270, 36, "box", ["x NOT IN (SELECT y ...)"]) + A("sqr1", "M280 130 L340 130", "acc") + B(342, 112, 190, 36, "sp", ["LeftAnti, null-aware"]) +
    B(10, 162, 270, 36, "box", ["correlated scalar subquery"]) + A("sqr1", "M280 180 L340 180", "acc") + B(342, 162, 190, 36, "sp", ["Aggregate + LeftOuter join"]) +
    B(10, 212, 270, 36, "box", ["uncorrelated scalar subquery"]) + A("sqr1", "M280 230 L340 230", "acc") + B(342, 212, 190, 36, "ka", ["ScalarSubquery job"]) +
    T(640, 22, "row_number() <= N", "b", "middle") +
    B(560, 34, 160, 34, "sp", ["WindowGroupLimit", "Final"]) +
    B(560, 82, 160, 34, "sp", ["Sort"]) +
    B(560, 130, 160, 34, "ka", ["Exchange"]) +
    B(560, 178, 160, 34, "sp", ["WindowGroupLimit", "Partial"]) +
    B(560, 226, 160, 34, "box", ["Sort, scan"]) +
    A("sqr1", "M640 226 L640 214") + A("sqr1", "M640 178 L640 166") + A("sqr1", "M640 130 L640 118") + A("sqr1", "M640 82 L640 70") +
    T(380, 284, "Window (not drawn) sits above the Final limit", "sm", "middle")
  ) }
});
