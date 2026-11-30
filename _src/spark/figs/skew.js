/* skew section diagrams */
Object.assign(FIGS, {
skew_timeline: { t: "One straggler holds the whole stage", cap: "Eight tasks run on four cores. Seven finish in seconds; the task that owns the hot key keeps running, so the next stage cannot start and three cores sit idle.",
  svg: S("skw1", 250, "Task timeline of a skewed stage",
    T(20, 30, "Core 1", "sm") + T(20, 64, "Core 2", "sm") + T(20, 98, "Core 3", "sm") + T(20, 132, "Core 4", "sm") +
    B(80, 16, 70, 24, "fill", ["t0"], false) + B(152, 16, 70, 24, "fill", ["t4"], false) +
    B(80, 50, 70, 24, "fill", ["t1"], false) + B(152, 50, 70, 24, "fill", ["t5"], false) +
    B(80, 84, 70, 24, "fill", ["t2"], false) + B(152, 84, 70, 24, "fill", ["t6"], false) +
    B(80, 118, 600, 24, "st", ["t3: hot key, 38 GB shuffle read, spills to disk"], false) +
    T(430, 56, "idle cores", "sm", "middle") + T(430, 90, "idle cores", "sm", "middle") +
    A("skw1", "M222 62 L650 62", "dash") + A("skw1", "M222 96 L650 96", "dash") +
    A("skw1", "M690 20 L690 150", "kac") +
    T(690, 168, "stage ends only here", "sm", "middle") +
    T(80, 196, "Median task 5 s, max task 48 min: the stage takes 48 min.", "b") +
    T(80, 218, "Fix the straggler, not the cluster size: more cores do not shorten t3.", "sm")
  ) },

skew_aqe: { t: "AQE splits a skewed join partition", cap: "After the map stage, AQE sees that one reduce partition is far above the median. It cuts the skewed side into slices by map-output ranges and joins each slice with a full copy of the matching partition from the other side.",
  svg: S("skw2", 270, "AQE skew join splitting",
    T(20, 24, "Before: one task per partition", "b") +
    B(20, 36, 70, 30, "box", ["P0"], false) + B(100, 36, 70, 30, "box", ["P1"], false) +
    B(180, 36, 330, 30, "st", ["P2: 5x the median and over 256 MB"], false) +
    B(520, 36, 70, 30, "box", ["P3"], false) +
    T(20, 100, "After: skewed partition read as slices", "b") +
    B(20, 112, 70, 30, "okf", ["P0"], false) + B(100, 112, 70, 30, "okf", ["P1"], false) +
    B(180, 112, 100, 30, "sp", ["P2 slice a"], false) + B(290, 112, 100, 30, "sp", ["P2 slice b"], false) +
    B(400, 112, 100, 30, "sp", ["P2 slice c"], false) + B(520, 112, 70, 30, "okf", ["P3"], false) +
    A("skw2", "M230 142 L230 176") + A("skw2", "M340 142 L340 176") + A("skw2", "M450 142 L450 176") +
    B(180, 178, 320, 30, "fill", ["other side P2, read once per slice"], false) +
    T(20, 236, "Slice size follows spark.sql.adaptive.advisoryPartitionSizeInBytes.", "sm") +
    T(20, 254, "Not applied to groupBy or window: nothing to replicate, the key must stay whole.", "sm")
  ) },

skew_twophase: { t: "Two-phase aggregation with a salt", cap: "Phase one groups by (key, salt), so the hot key is spread over several tasks and each emits one small partial row. Phase two groups by key only and combines a handful of partials per key.",
  svg: S("skw3", 260, "Two-phase salted aggregation",
    B(20, 30, 130, 120, "box", ["events", "page=A (hot)", "page=A", "page=A", "page=B"]) +
    A("skw3", "M150 90 L196 90") +
    B(198, 20, 150, 140, "sp", ["Phase 1", "groupBy(page, salt)", "(A,0) 1M", "(A,1) 1M", "(A,2) 1M", "(B,1) 3k"]) +
    A("skw3", "M348 90 L394 90") +
    T(371, 80, "shuffle", "sm", "middle") +
    B(396, 20, 150, 140, "sp", ["Phase 2", "groupBy(page)", "sums 3 partials", "A: 3M", "B: 3k"]) +
    A("skw3", "M546 90 L592 90") +
    B(594, 60, 146, 60, "okf", ["Result", "one row per page"]) +
    T(20, 196, "Shuffle 1 is balanced because (page, salt) has many distinct values.", "sm") +
    T(20, 216, "Shuffle 2 moves only partial rows: salt count x keys, not raw events.", "sm") +
    T(20, 236, "Only combinable aggregates work: sum, count, min, max, sum/count for avg.", "sm")
  ) }
});
