/* udf section diagrams */
Object.assign(FIGS, {
udf_path: { t: "One Python UDF: the trip out of the JVM and back", cap: "A built-in expression runs inside the executor JVM. A Python function makes a round trip over a local socket to a Python worker. The classic UDF pickles small row batches; the Arrow-optimized and pandas paths send columnar Arrow batches (10,000 rows by default) that the worker reads with little copying.",
  svg: S("udp1", 330, "Data path of built-in, classic and Arrow Python functions",
    B(20, 20, 330, 50, "okf", ["Built-in expression", "stays in the JVM: codegen, pushdown"]) +
    T(370, 50, "fastest", "sm") +
    B(20, 100, 150, 70, "sp", ["Executor JVM", "UnsafeRow data"]) +
    B(590, 100, 150, 70, "st", ["Python worker", "your function"]) +
    A("udp1", "M170 120 L588 120") +
    T(380, 112, "classic @udf: pickled rows in small batches", "sm", "middle") +
    A("udp1", "M588 152 L170 152") +
    T(380, 170, "results pickled back", "sm", "middle") +
    B(20, 200, 150, 70, "sp", ["Executor JVM", "UnsafeRow data"]) +
    B(590, 200, 150, 70, "st", ["Python worker", "pandas / Arrow"]) +
    A("udp1", "M170 222 L588 222", "acc") +
    T(380, 214, "Arrow batches: up to 10,000 rows, columnar", "sm", "middle") +
    A("udp1", "M588 254 L170 254", "acc") +
    T(380, 272, "Arrow batches back", "sm", "middle") +
    T(380, 310, "Same box on both sides; only the wire format and the unit of work (row or column) change", "sm", "middle")
  ) },

udf_choose: { t: "Choosing what to write", cap: "Walk down the list and stop at the first option that fits. Each step down costs more serialization and gives the optimizer less to work with.",
  svg: S("udc1", 320, "Decision path from built-in functions to grouped Python functions",
    B(20, 20, 220, 50, "okf", ["1. Built-in / SQL / higher-order", "no Python at all"]) +
    A("udc1", "M240 45 L280 45", "dash") +
    B(280, 20, 220, 50, "sp", ["2. JVM UDF (Scala / Java)", "registered and called from Python"]) +
    A("udc1", "M500 45 L540 45", "dash") +
    B(540, 20, 200, 50, "ka", ["3. pandas / Arrow UDF", "vectorized column logic"]) +
    A("udc1", "M640 70 L640 110", "dash") +
    B(540, 110, 200, 50, "st", ["4. Arrow-optimized @udf", "per-row logic, Arrow wire"]) +
    A("udc1", "M540 135 L500 135", "dash") +
    B(280, 110, 220, 50, "fill", ["5. Classic @udf", "only if nothing else fits"]) +
    T(20, 200, "Different shape of problem, not a ranking:", "b") +
    B(20, 214, 170, 60, "pr", ["Per-partition setup", "Iterator UDF / mapIn*"]) +
    B(205, 214, 170, 60, "pr", ["Whole group in one go", "applyInPandas/Arrow"]) +
    B(390, 214, 170, 60, "pr", ["Two tables per key", "cogroup().applyIn*"]) +
    B(575, 214, 165, 60, "pr", ["Many rows per input", "UDTF"]) +
    T(380, 304, "Arrow-based groups and UDTFs need the data to fit one worker; see the memory rules", "sm", "middle")
  ) },

udf_group: { t: "Where each grouped function sees data", cap: "mapInPandas sees batches of one partition, applyInPandas sees one whole group, cogroup sees the matching groups of two tables. The whole group or both groups must fit in the Python worker's memory, which sits outside the JVM heap.",
  svg: S("udg1", 300, "Grain of mapInPandas, applyInPandas and cogroup",
    T(20, 22, "mapInPandas / mapInArrow: one partition, streamed in batches", "b") +
    B(20, 34, 90, 36, "fill", ["batch 1"], false) + B(118, 34, 90, 36, "fill", ["batch 2"], false) + B(216, 34, 90, 36, "fill", ["batch 3"], false) +
    A("udg1", "M306 52 L380 52") + B(384, 34, 180, 36, "st", ["your function: iterator"], false) +
    T(580, 56, "any row count out", "sm") +
    T(20, 112, "groupBy().applyInPandas / applyInArrow: one whole group, after a shuffle", "b") +
    B(20, 124, 286, 36, "sp", ["all rows of key A: one pandas DataFrame"], false) +
    A("udg1", "M306 142 L380 142") + B(384, 124, 180, 36, "st", ["your function: 1 group"], false) +
    T(580, 146, "one result frame per key", "sm") +
    T(20, 202, "cogroup().applyInPandas: both sides for one key", "b") +
    B(20, 214, 140, 36, "sp", ["table 1, key A"], false) + B(166, 214, 140, 36, "ka", ["table 2, key A"], false) +
    A("udg1", "M306 232 L380 232") + B(384, 214, 180, 36, "st", ["your function: 2 frames"], false) +
    T(580, 236, "hot key = both must fit", "sm") +
    T(20, 284, "Shuffle by key (hash partitioning) happens before the two grouped forms, as in any wide operation", "sm")
  ) }
});
