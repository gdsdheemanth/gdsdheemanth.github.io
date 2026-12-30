/* aqe section diagrams */
Object.assign(FIGS, {
aqe_loop: { t: "The AQE re-planning loop", cap: "AQE cuts the physical plan into query stages at every Exchange, runs the stages whose inputs are ready, and uses the exact partition sizes of each finished stage to re-plan everything above it. The loop ends when no stage is left; the plan that actually ran is the final plan.",
  svg: S("aql1", 290, "AQE loop: create stages, run, collect statistics, re-optimize",
    B(20, 36, 160, 64, "box", ["Static plan", "sizes are guesses"]) +
    A("aql1", "M180 68 L198 68") +
    B(200, 36, 160, 64, "sp", ["Cut into stages", "at each Exchange"]) +
    A("aql1", "M360 68 L378 68") +
    B(380, 36, 160, 64, "sp", ["Run ready stages", "write map output"]) +
    A("aql1", "M540 68 L558 68") +
    B(560, 36, 180, 64, "okf", ["Stage finished", "exact bytes per", "reduce partition"]) +
    A("aql1", "M650 100 L650 148", "acc") +
    T(660, 130, "statistics", "sm") +
    B(560, 150, 180, 64, "fill", ["Re-optimize the", "logical plan above", "finished stages"]) +
    A("aql1", "M560 182 L542 182") +
    B(380, 150, 160, 64, "fill", ["Replan physical", "keep if cost is", "not worse"]) +
    A("aql1", "M460 150 L460 102", "dash") +
    T(470, 128, "more stages", "sm") +
    A("aql1", "M380 182 L362 182") +
    B(200, 150, 160, 64, "pr", ["Stage rules", "coalesce, skew,", "local read"]) +
    A("aql1", "M200 182 L182 182") +
    B(20, 150, 160, 64, "okf", ["Final plan", "isFinalPlan=true"]) +
    T(110, 240, "no stage left", "sm", "middle") +
    T(380, 274, "Shown in the SQL tab after the query ends: AQEShuffleRead, ShuffleQueryStage, changed join operators", "sm", "middle")
  ) },

aqe_coalesce: { t: "Coalescing post-shuffle partitions", cap: "The shuffle was planned with 12 reduce partitions, most of them tiny. AQE sees the real sizes and merges adjacent partitions up to the advisory size (64 MB by default; the picture assumes about 20 MB), so 4 tasks run instead of 12. Only neighbours merge, and the count can never grow above the planned number.",
  svg: S("aqc1", 290, "Coalescing small shuffle partitions into fewer tasks",
    T(20, 26, "As planned: spark.sql.shuffle.partitions = 12 reduce tasks", "b") +
    (function(){ var s = "", w = [8, 5, 3, 9, 4, 6, 2, 7, 5, 3, 8, 6]; for (var i = 0; i < 12; i++) { s += B(20 + i * 60, 40, 54, 44, "box", ["P" + i, w[i] + " MB"], false); } return s; })() +
    A("aqc1", "M380 90 L380 134", "acc") +
    T(392, 118, "measured map output sizes", "sm") +
    T(20, 156, "After AQE: adjacent partitions merged toward the advisory size", "b") +
    B(20, 170, 174, 48, "okf", ["Task 0: P0-P2", "16 MB"]) +
    B(200, 170, 174, 48, "okf", ["Task 1: P3-P5", "19 MB"]) +
    B(380, 170, 174, 48, "okf", ["Task 2: P6-P8", "14 MB"]) +
    B(560, 170, 174, 48, "okf", ["Task 3: P9-P11", "17 MB"]) +
    T(20, 248, "AQEShuffleRead coalesced: each task reads a contiguous range of reduce partitions from every map output.", "sm") +
    T(20, 270, "Sizes here are illustrative and small so the picture fits; in practice merging stops once a task reaches the target.", "sm")
  ) },

aqe_skew: { t: "Skew join: split the big side, replicate the other", cap: "Partition P2 of the left side is far above 5 times the median and above the byte threshold. AQE splits it by map-output ranges into three tasks. Each of those tasks reads the whole matching P2 of the right side, so the join result stays identical while the hot key is spread over three cores.",
  svg: S("aqs1", 300, "Skewed partition split into slices with the other side replicated",
    T(20, 24, "Left side, shuffle partition P2 (900 MB)", "b") +
    B(20, 36, 190, 44, "st", ["slice: map 0-9", "300 MB"]) +
    B(20, 90, 190, 44, "st", ["slice: map 10-19", "300 MB"]) +
    B(20, 144, 190, 44, "st", ["slice: map 20-29", "300 MB"]) +
    A("aqs1", "M210 58 L318 58") +
    A("aqs1", "M210 112 L318 112") +
    A("aqs1", "M210 166 L318 166") +
    B(320, 36, 150, 44, "okf", ["Task P2-a", "join slice"]) +
    B(320, 90, 150, 44, "okf", ["Task P2-b", "join slice"]) +
    B(320, 144, 150, 44, "okf", ["Task P2-c", "join slice"]) +
    T(580, 24, "Right side, P2 (20 MB)", "b") +
    B(570, 90, 170, 44, "sp", ["whole P2", "read by all 3 tasks"]) +
    A("aqs1", "M570 100 L472 58", "acc") +
    A("aqs1", "M570 112 L472 112", "acc") +
    A("aqs1", "M570 124 L472 166", "acc") +
    B(20, 214, 720, 36, "box", ["Other partitions (P0, P1, P3 ...) are not skewed: one task each, unchanged"]) +
    T(20, 278, "Plan: SortMergeJoin(skew=true) with AQEShuffleRead skewed on the split side", "sm")
  ) },
});
