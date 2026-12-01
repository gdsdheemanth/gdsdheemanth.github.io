/* catalyst section diagrams */
Object.assign(FIGS, {
catalyst_pipeline: { t: "One query, five trees", cap: "Each phase turns one tree into the next. The Analyzer needs the catalog, the optimizer and planner use statistics and hints, and the prepared physical plan is what the scheduler finally turns into RDDs. Every tree is a field of QueryExecution.",
  svg: S("cap1", 290, "Catalyst phases from SQL text to RDDs",
    B(155, 10, 135, 40, "fill", ["Catalog", "tables, functions"], false) +
    A("cap1", "M222 50 L222 72", "dash") +
    B(440, 10, 285, 40, "fill", ["Statistics, hints, SQL confs"], false) +
    A("cap1", "M510 50 L510 72", "dash") +
    A("cap1", "M655 50 L655 72", "dash") +
    B(10, 74, 135, 56, "box", ["Parser", "SQL or DataFrame"]) +
    A("cap1", "M145 102 L155 102") +
    B(155, 74, 135, 56, "sp", ["Analyzer", "resolve names"]) +
    A("cap1", "M290 102 L300 102") +
    B(300, 74, 135, 56, "sp", ["SparkOptimizer", "rule batches"]) +
    A("cap1", "M435 102 L445 102") +
    B(445, 74, 135, 56, "sp", ["SparkPlanner", "strategies"]) +
    A("cap1", "M580 102 L590 102") +
    B(590, 74, 160, 56, "pr", ["Preparation", "AQE, codegen, reuse"]) +
    A("cap1", "M77 130 L77 168") +
    A("cap1", "M222 130 L222 168") +
    A("cap1", "M367 130 L367 168") +
    A("cap1", "M512 130 L512 168") +
    A("cap1", "M670 130 L670 168") +
    B(10, 170, 135, 56, "fill", ["Unresolved plan", "logical (parsed)"], false) +
    B(155, 170, 135, 56, "fill", ["Analyzed plan", "analyzed"], false) +
    B(300, 170, 135, 56, "fill", ["Optimized plan", "optimizedPlan"], false) +
    B(445, 170, 135, 56, "fill", ["Physical plan", "sparkPlan"], false) +
    B(590, 170, 160, 56, "okf", ["Executable plan", "executedPlan"], false) +
    A("cap1", "M670 226 L670 250", "acc") +
    T(380, 266, "executedPlan.execute() gives the RDD DAG; the DAGScheduler cuts it into stages at every Exchange", "sm", "middle") +
    T(86, 152, "text or API calls", "sm")
  ) },

catalyst_rules: { t: "What the optimizer did to the join query", cap: "Left: the analyzed plan, filter on top of the join. Right: after the rule batches. The filter sits on the users side, IsNotNull was inferred on both join keys, and each scan keeps only the columns it needs.",
  svg: S("car1", 330, "Plan tree before and after optimization",
    T(20, 18, "Analyzed logical plan", "b") +
    B(60, 28, 140, 34, "box", ["Project", "order_id, amount, name"]) +
    A("car1", "M130 62 L130 78") +
    B(60, 80, 140, 34, "box", ["Filter", "country = 'IN'"]) +
    A("car1", "M130 114 L130 130") +
    B(60, 132, 140, 34, "box", ["Join Inner", "user_id = user_id"]) +
    A("car1", "M95 166 L70 210") +
    A("car1", "M165 166 L190 210") +
    B(10, 212, 120, 50, "fill", ["Scan orders", "all 3 columns"], false) +
    B(140, 212, 120, 50, "fill", ["Scan users", "all 3 columns"], false) +
    A("car1", "M300 140 L372 140", "acc") +
    T(336, 126, "rule batches", "sm", "middle") +
    T(336, 160, "to fixed point", "sm", "middle") +
    T(395, 18, "Optimized logical plan", "b") +
    B(520, 28, 150, 34, "box", ["Project", "order_id, amount, name"]) +
    A("car1", "M595 62 L595 78") +
    B(520, 80, 150, 34, "box", ["Join Inner", "user_id = user_id"]) +
    A("car1", "M550 114 L480 148") +
    A("car1", "M640 114 L690 148") +
    B(395, 150, 170, 40, "sp", ["Filter", "isnotnull(user_id)"]) +
    B(600, 150, 150, 40, "sp", ["Project + Filter", "country = 'IN'"]) +
    A("car1", "M480 190 L480 212") +
    A("car1", "M675 190 L675 212") +
    B(395, 214, 170, 50, "okf", ["Scan orders", "3 columns, IsNotNull"], false) +
    B(600, 214, 150, 50, "okf", ["Scan users", "2 columns, pushed"], false) +
    T(380, 296, "PushDownPredicates moved the filter, InferFiltersFromConstraints added the null checks,", "sm", "middle") +
    T(380, 314, "ColumnPruning and CollapseProject trimmed the columns.", "sm", "middle")
  ) },

catalyst_runtime: { t: "Runtime filters: partitions pruned, rows dropped before the shuffle", cap: "Top: dynamic partition pruning turns the dimension filter into a partition filter on the fact scan. Bottom: a runtime bloom filter built from the small side removes non-matching rows before the big side is shuffled.",
  svg: S("cru1", 340, "Dynamic partition pruning and runtime bloom filter",
    T(20, 20, "Dynamic partition pruning", "b") +
    B(20, 34, 170, 50, "sp", ["Dimension scan", "dk >= 18"]) +
    A("cru1", "M190 59 L220 59") +
    B(222, 34, 190, 50, "pr", ["Broadcast of keys", "dk IN (18, 19)"]) +
    A("cru1", "M412 59 L440 59 L440 98", "dash") +
    (function(){ var s = ""; for (var i = 0; i < 20; i++) { s += B(436 + i * 15.5, 100, 14, 40, i >= 18 ? "okf" : "fill", [""], false); } return s; })() +
    T(436, 158, "fact partitions dk=0 ... dk=19: 2 of 20 directories read", "sm") +
    T(20, 118, "FileScan fact", "b") +
    T(20, 136, "PartitionFilters: dynamicpruningexpression(...)", "sm") +
    T(20, 174, "Runtime bloom filter", "b") +
    B(20, 188, 150, 44, "box", ["Scan big side", "100% of rows"]) +
    A("cru1", "M170 210 L200 210") +
    B(202, 188, 190, 44, "sp", ["Filter might_contain", "bloom bits, user_id"]) +
    A("cru1", "M392 210 L420 210") +
    B(422, 188, 140, 44, "st", ["Exchange", "fewer rows"]) +
    A("cru1", "M562 210 L590 210") +
    B(592, 188, 150, 44, "box", ["SortMergeJoin", ""]) +
    B(20, 270, 150, 44, "box", ["Scan small side", "country = 'IN'"]) +
    A("cru1", "M170 292 L200 292") +
    B(202, 270, 190, 44, "pr", ["bloom_filter_agg", "built before the scan"]) +
    A("cru1", "M297 270 L297 234", "acc") +
    T(310, 256, "subquery result", "sm") +
    A("cru1", "M392 292 L590 292 L650 292 L667 234", "dash") +
    T(480, 286, "small side also shuffled as usual", "sm")
  ) },

catalyst_stages: { t: "A grouped aggregate, read bottom up", cap: "One Exchange splits the plan into two stages. The partial aggregate runs inside stage 1 (marked *(1)); after the shuffle, AQE coalesces the small reduce partitions and the final aggregate runs in stage 2 (*(2)). The number inside parentheses is the whole-stage codegen id, not the Spark stage id.",
  svg: S("cst1", 264, "Annotated physical plan with Exchange as stage boundary",
    T(20, 22, "Stage with *(1): map side", "b") +
    B(20, 36, 120, 52, "fill", ["Range / FileScan", "leaf"], false) +
    A("cst1", "M140 62 L160 62") +
    B(162, 36, 120, 52, "fill", ["Project", "computes k"], false) +
    A("cst1", "M282 62 L302 62") +
    B(304, 36, 170, 52, "sp", ["HashAggregate", "partial_sum(id)"]) +
    A("cst1", "M474 62 L504 62") +
    B(506, 30, 234, 64, "st", ["Exchange hashpartitioning(k, 8)", "shuffle write, stage boundary"]) +
    A("cst1", "M623 94 L623 130", "acc") +
    T(20, 142, "Stage with *(2): reduce side", "b") +
    B(20, 156, 200, 52, "okf", ["AQEShuffleRead", "coalesced small partitions"]) +
    A("cst1", "M220 182 L250 182") +
    B(252, 156, 190, 52, "sp", ["HashAggregate", "sum(id)"]) +
    A("cst1", "M442 182 L472 182") +
    B(474, 156, 266, 52, "box", ["Result", "AdaptiveSparkPlan isFinalPlan=true"]) +
    T(20, 234, "ReplaceHashWithSortAgg: when the child is already sorted on k (for example after a sort-merge join on k),", "sm") + T(20, 250, "HashAggregate becomes SortAggregate.", "sm")
  ) }
});
