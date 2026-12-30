/* agg section diagrams */
Object.assign(FIGS, {
agg_choose: { t: "Which aggregate operator the planner picks", cap: "The planner looks at the aggregation buffer of each function. Fixed-width mutable buffers (sum, count, min, max, avg) get HashAggregate. Functions with object state (collect_list, collect_set, percentile_approx) get ObjectHashAggregate. Anything else, or ObjectHashAggregate switched off, gets SortAggregate.",
  svg: S("aggc1", 270, "Choosing between HashAggregate, ObjectHashAggregate and SortAggregate",
    B(20, 20, 170, 50, "box", ["Logical Aggregate", "keys + functions"]) +
    A("aggc1", "M190 45 L230 45") +
    B(230, 20, 220, 50, "pr", ["Buffer fixed-width?", "sum, count, min, max, avg"]) +
    A("aggc1", "M450 45 L500 45") + T(466, 38, "yes", "sm") +
    B(500, 20, 240, 50, "okf", ["HashAggregate", "UnsafeFixedWidthAggregationMap"]) +
    A("aggc1", "M340 70 L340 110") + T(350, 94, "no", "sm") +
    B(230, 110, 220, 50, "pr", ["Typed imperative aggregate?", "collect_list, percentile_approx"]) +
    A("aggc1", "M450 135 L500 135") + T(466, 128, "yes", "sm") +
    B(500, 110, 240, 50, "sp", ["ObjectHashAggregate", "sort-based after 128 keys"]) +
    A("aggc1", "M340 160 L340 200") + T(350, 184, "no", "sm") +
    B(230, 200, 220, 50, "fill", ["SortAggregate", "sort by key, one pass"]) +
    T(500, 190, "ObjectHashAggregate also needs", "sm") +
    T(500, 206, "useObjectHashAggregateExec=true;", "sm") +
    T(500, 222, "if false, SortAggregate is used", "sm")
  ) },

agg_distinct: { t: "Two count(DISTINCT) columns: the Expand operator", cap: "Expand copies every input row once per distinct column, nulling the other columns and tagging the copy with a group id. A first aggregation removes duplicates per (key, value, gid), then the final aggregation counts with FILTER on the gid. The data that reaches the shuffle is multiplied by the number of distinct columns.",
  svg: S("aggd1", 270, "Expand operator for multiple distinct aggregates",
    B(20, 40, 130, 70, "box", ["Input row", "k=1  a=x  b=y"]) +
    A("aggd1", "M150 75 L190 75") +
    B(190, 40, 150, 70, "sp", ["Expand", "one copy per", "distinct column"]) +
    A("aggd1", "M340 62 L390 48") + A("aggd1", "M340 88 L390 102") +
    B(390, 30, 190, 36, "fill", ["k=1 a=x b=null gid=1"]) +
    B(390, 84, 190, 36, "fill", ["k=1 a=null b=y gid=2"]) +
    A("aggd1", "M580 48 L620 70") + A("aggd1", "M580 102 L620 80") +
    B(620, 40, 120, 70, "sp", ["Dedupe by", "(k, a, b, gid)", "partial"]) +
    A("aggd1", "M680 110 L680 150 L620 150") +
    B(380, 130, 240, 40, "box", ["Exchange hash(k, a, b, gid)"]) +
    A("aggd1", "M380 150 L340 150") +
    B(20, 130, 320, 70, "okf", ["Final aggregates", "count(a) FILTER gid=1", "count(b) FILTER gid=2"]) +
    T(380, 200, "N distinct columns = N copies of every row", "sm") +
    T(380, 218, "before the first aggregation and the shuffle", "sm")
  ) },

agg_windowexec: { t: "How a window function executes", cap: "Spark shuffles by the partition key, sorts by partition key and order key, then WindowExec streams over each partition. The default ordered frame is RANGE, so a tied row (a peer of the current row) is included in the frame; an explicit ROWS frame stops at the physical row.",
  svg: S("aggw1", 290, "Window execution and the ROWS versus RANGE frame",
    B(20, 20, 150, 56, "box", ["Input tasks"]) +
    A("aggw1", "M170 48 L200 48") +
    B(200, 20, 190, 56, "sp", ["Exchange", "hash(partition key)"]) +
    A("aggw1", "M390 48 L420 48") +
    B(420, 20, 150, 56, "sp", ["Sort", "key, order cols"]) +
    A("aggw1", "M570 48 L600 48") +
    B(600, 20, 140, 56, "okf", ["WindowExec", "stream + frame"]) +
    T(60, 118, "One window partition after the sort, ORDER BY x DESC, current row = first row", "sm") +
    B(60, 130, 100, 40, "pr", ["x = 100"], true) +
    B(170, 130, 100, 40, "ka", ["x = 100"], false) +
    B(280, 130, 100, 40, "fill", ["x = 90"], false) +
    B(390, 130, 100, 40, "fill", ["x = 80"], false) +
    B(500, 130, 100, 40, "fill", ["x = 80"], false) +
    T(110, 184, "current", "sm", "middle") + T(220, 184, "peer", "sm", "middle") +
    A("aggw1", "M60 220 L160 220", "acc") + T(290, 224, "ROWS UNBOUNDED PRECEDING..CURRENT: sum = 100", "sm") +
    A("aggw1", "M60 252 L270 252", "kac") + T(290, 256, "RANGE (default with ORDER BY): peer included, sum = 200", "sm")
  ) },

agg_islands: { t: "Gaps and islands: date minus row number", cap: "Within one user, consecutive days advance by one just as row_number does, so day minus row_number stays constant inside a streak and jumps when a day is missing. Grouping by that anchor gives one group per streak.",
  svg: S("agga1", 250, "Gaps and islands anchor trick",
    B(20, 14, 130, 28, "box", ["day"], true) + B(160, 14, 110, 28, "box", ["row_number"], true) + B(280, 14, 160, 28, "box", ["day - row_number"], true) +
    (function(){ var d = ["11-01","11-02","11-03","11-07","11-08"], a = ["10-31","10-31","10-31","11-03","11-03"], s = "";
      for (var i = 0; i < 5; i++) { var c = i < 3 ? "okf" : "ka", y = 50 + i * 32;
        s += B(20, y, 130, 28, c, ["2026-" + d[i]], false) + B(160, y, 110, 28, c, [String(i + 1)], false) + B(280, y, 160, 28, c, ["2026-" + a[i]], false); }
      return s; })() +
    A("agga1", "M440 100 L500 100") + A("agga1", "M440 196 L500 196") +
    B(500, 66, 240, 64, "okf", ["Streak 1", "3 days from 2026-11-01"]) +
    B(500, 164, 240, 64, "ka", ["Streak 2", "2 days from 2026-11-07"]) +
    T(500, 148, "missing 11-04..11-06 changes the anchor", "sm")
  ) }
});
