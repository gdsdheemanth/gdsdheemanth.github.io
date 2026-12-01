/* tungsten section diagrams */
Object.assign(FIGS, {
tungsten_sort: { t: "Cache-aware sort: pointer plus key prefix", cap: "The sorter keeps a compact array of 16-byte entries (an 8-byte record pointer and an 8-byte key prefix) separate from the records. Most comparisons read only the array, which streams through the CPU cache. Only equal prefixes force a visit to the full record.",
  svg: S("tgs1", 250, "Sort array of pointer and prefix entries next to a page of records",
    T(20, 22, "Sort array (contiguous, 16 bytes per record)", "b") +
    B(20, 34, 60, 44, "sp", ["ptr", "prefix"], false) +
    B(80, 34, 60, 44, "sp", ["ptr", "prefix"], false) +
    B(140, 34, 60, 44, "sp", ["ptr", "prefix"], false) +
    B(200, 34, 60, 44, "sp", ["ptr", "prefix"], false) +
    T(290, 62, "...", "b") +
    T(20, 170, "compare prefixes first: cache hits", "sm") +
    T(20, 188, "equal prefix: follow the pointer", "sm") +
    B(420, 34, 320, 44, "box", ["Memory pages (heap or off-heap)"]) +
    B(430, 130, 90, 46, "fill", ["row 7", "UnsafeRow"], false) +
    B(530, 130, 90, 46, "fill", ["row 2", "UnsafeRow"], false) +
    B(630, 130, 100, 46, "fill", ["row 9", "UnsafeRow"], false) +
    A("tgs1", "M110 78 L575 130", "dash") +
    A("tgs1", "M50 78 L480 130", "dash") +
    A("tgs1", "M230 78 L675 130", "dash") +
    T(380, 214, "Sorting moves only the small entries; the records never move.", "sm", "middle")
  ) },

tungsten_volcano: { t: "Volcano model versus a fused stage", cap: "In the iterator model every operator pulls one row from its child through a virtual call. Whole-stage codegen generates one loop for the stage, so a row flows from scan to aggregate through local variables.",
  svg: S("tgv1", 290, "Iterator model compared with whole-stage generated loop",
    T(20, 22, "Volcano: one next() call per row per operator", "b") +
    B(20, 34, 130, 36, "box", ["HashAggregate"]) +
    B(20, 100, 130, 36, "box", ["Project"]) +
    B(20, 166, 130, 36, "box", ["Filter"]) +
    B(20, 232, 130, 36, "box", ["Scan"]) +
    A("tgv1", "M50 72 L50 98") + A("tgv1", "M50 138 L50 164") + A("tgv1", "M50 204 L50 230") +
    A("tgv1", "M120 98 L120 72") + A("tgv1", "M120 164 L120 138") + A("tgv1", "M120 230 L120 204") +
    T(170, 140, "calls go down,", "sm") + T(170, 156, "rows come back up,", "sm") + T(170, 172, "each through a", "sm") + T(170, 188, "virtual call", "sm") +
    T(420, 22, "Whole-stage codegen: one generated loop", "b") +
    B(420, 34, 320, 220, "sp", []) +
    T(440, 62, "while (scan.hasNext()) {", "mono") +
    T(460, 88, "row = scan.next();", "mono") +
    T(460, 114, "if (!(amount > 100)) continue;", "mono") +
    T(460, 140, "key = country;", "mono") +
    T(460, 166, "map[key] += amount;", "mono") +
    T(440, 192, "}", "mono") +
    T(440, 224, "values stay in registers; JIT sees one loop", "sm")
  ) },

tungsten_codegen: { t: "From physical plan to running code", cap: "CollapseCodegenStages wraps supported operators in WholeStageCodegenExec. At execution the generated Java is compiled with Janino. If a stage breaks a limit, Spark falls back to interpreted execution for that subtree.",
  svg: S("tgc1", 230, "Codegen pipeline with fallback",
    B(20, 40, 150, 56, "box", ["Physical plan", "after planning"]) +
    A("tgc1", "M170 68 L206 68") +
    B(208, 40, 160, 56, "sp", ["CollapseCodegenStages", "adds *(n) stages"]) +
    A("tgc1", "M368 68 L404 68") +
    B(406, 40, 150, 56, "sp", ["Generate Java", "produce / consume"]) +
    A("tgc1", "M556 68 L592 68") +
    B(594, 40, 150, 56, "st", ["Janino compile", "one class per stage"]) +
    A("tgc1", "M670 96 L670 150", "dash") +
    T(680, 120, "too large", "sm") + T(680, 134, "or fails", "sm") +
    B(560, 152, 180, 56, "fill", ["Interpreted fallback", "for that subtree"]) +
    A("tgc1", "M668 96 L668 100", "dash") +
    B(20, 152, 330, 56, "box", ["Breaks a stage: Exchange, Window,", "Python eval, unsupported or very wide"]) +
    A("tgc1", "M350 180 L558 180", "dash") +
    T(450, 172, "stage ends here", "sm", "middle")
  ) },

tungsten_columnar: { t: "Where columnar data turns into rows", cap: "A vectorized scan produces ColumnarBatch objects. Row-based operators sit behind a ColumnarToRow node. A native engine extends the columnar region over more operators and converts back only where it must fall back to Spark.",
  svg: S("tgm1", 270, "Columnar batch path with and without a native engine",
    T(20, 22, "Plain Spark", "b") +
    B(20, 34, 150, 50, "okf", ["Parquet scan", "ColumnarBatch"]) +
    A("tgm1", "M170 59 L206 59") +
    B(208, 34, 140, 50, "fill", ["ColumnarToRow", "UnsafeRows"]) +
    A("tgm1", "M348 59 L384 59") +
    B(386, 34, 160, 50, "sp", ["Filter, Project, Agg", "generated code"]) +
    A("tgm1", "M546 59 L582 59") +
    B(584, 34, 156, 50, "box", ["Exchange", "row shuffle"]) +
    T(20, 128, "With a native engine (Gluten, Comet, Photon)", "b") +
    B(20, 140, 150, 50, "okf", ["Native scan", "ColumnarBatch"]) +
    A("tgm1", "M170 165 L206 165") +
    B(208, 140, 220, 50, "okf", ["Native filter, project, agg", "SIMD, no JVM objects"]) +
    A("tgm1", "M428 165 L464 165") +
    B(466, 140, 130, 50, "okf", ["Native exchange"]) +
    A("tgm1", "M596 165 L632 165") +
    B(634, 140, 106, 50, "fill", ["Spark", "fallback ops"]) +
    T(20, 226, "Unsupported operator: the plan converts back to rows there (ColumnarToRow) and Spark runs it.", "sm") +
    T(20, 246, "Conversions cost CPU, so the fewer boundaries, the bigger the gain.", "sm")
  ) }
});
