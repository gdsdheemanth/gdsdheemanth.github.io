/* df section diagrams */
Object.assign(FIGS, {
df_plan: { t: "A DataFrame is a plan; an action runs it", cap: "Each transformation returns a new DataFrame holding a slightly bigger logical plan and runs nothing. Names and types are resolved as each step is built. An action asks Catalyst to optimize and plan the whole tree, then the scheduler runs one or more jobs.",
  svg: S("dfp1", 250, "Transformations build a plan, an action executes it",
    T(20, 22, "Transformations: build a logical plan, no job runs", "b") +
    B(20, 36, 120, 46, "box", ["read.parquet", "Scan"]) +
    A("dfp1", "M140 59 L168 59") +
    B(170, 36, 120, 46, "box", ["filter", "Filter"]) +
    A("dfp1", "M290 59 L318 59") +
    B(320, 36, 130, 46, "box", ["groupBy.agg", "Aggregate"]) +
    A("dfp1", "M450 59 L478 59") +
    B(480, 36, 130, 46, "box", ["select", "Project"]) +
    B(640, 36, 100, 46, "pr", ["action", "write / count"]) +
    A("dfp1", "M610 59 L638 59", "dash") +
    A("dfp1", "M690 82 L690 118", "acc") +
    T(20, 120, "Action: Catalyst plans the whole tree, then jobs run", "b") +
    B(20, 134, 130, 54, "sp", ["Analyzer", "done at each step"]) +
    A("dfp1", "M150 161 L178 161") +
    B(180, 134, 130, 54, "sp", ["Optimizer", "pushdown, pruning"]) +
    A("dfp1", "M310 161 L338 161") +
    B(340, 134, 130, 54, "sp", ["Physical plan", "pick join, exchange"]) +
    A("dfp1", "M470 161 L498 161") +
    B(500, 134, 240, 54, "okf", ["DAGScheduler", "stages, tasks, executors"]) +
    T(20, 220, "Filter and column pruning end up inside the scan: only the needed columns and row groups are read.", "sm")
  ) },

df_union: { t: "union by position versus unionByName", cap: "union lines columns up by position and only checks that types can be widened. With the same types in a different order it silently mixes columns; with different types Spark 4 (ANSI mode) fails at run time. unionByName matches names.",
  svg: S("dfu1", 250, "union versus unionByName",
    T(20, 20, "A has columns (id, name) and B has (name, id); both columns are strings", "sm") +
    B(20, 34, 160, 40, "box", ["A: id='1', name='x'"]) +
    B(20, 80, 160, 40, "box", ["B: name='y', id='2'"]) +
    A("dfu1", "M180 54 L300 70") +
    A("dfu1", "M180 100 L300 84") +
    B(302, 40, 240, 64, "st", ["A.union(B)  (by position)", "row 2: id='y', name='2'"]) +
    T(556, 76, "silently wrong", "sm") +
    B(20, 140, 160, 40, "box", ["A: id='1', name='x'"]) +
    B(20, 186, 160, 40, "box", ["B: name='y', id='2'"]) +
    A("dfu1", "M180 160 L300 176") +
    A("dfu1", "M180 206 L300 190") +
    B(302, 146, 240, 64, "okf", ["A.unionByName(B)", "row 2: id='2', name='y'"]) +
    T(302, 232, "allowMissingColumns=True fills columns missing on one side with null", "sm")
  ) },

df_session: { t: "What sessions share and what they own", cap: "newSession() shares the SparkContext, the cached data and the external catalog. SQL configuration, temporary views and registered functions belong to each session, so two users of one application do not see each other's settings.",
  svg: S("dfs1", 290, "Spark sessions and the shared context",
    B(20, 20, 330, 120, "sp", ["Session A  (getOrCreate)", "SQLConf: shuffle.partitions=200", "temp view: v", "registered UDFs"]) +
    B(410, 20, 330, 120, "sp", ["Session B  (newSession)", "SQLConf: shuffle.partitions=3", "no view v", "own UDFs"]) +
    A("dfs1", "M185 140 L185 176", "acc") +
    A("dfs1", "M575 140 L575 176", "acc") +
    B(20, 178, 720, 100, "okf", ["Shared: one SparkContext (one driver, one set of executors, one scheduler)", "Shared: cached data (CacheManager), the external catalog (metastore, tables)", "Shared: static config such as spark.executor.memory"])
  ) }
});
