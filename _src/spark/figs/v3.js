/* v3 section diagrams */
Object.assign(FIGS, {
v3_timeline: { t: "Spark 3.x release timeline", cap: "One or two headline features per release, taken from the official release notes. 3.0 and 3.2 are the engine releases (AQE introduced, then on by default); 3.1 and 3.3 make operations and streaming practical; 3.4 and 3.5 move Python and the client-server model forward.",
  svg: S("v3t1", 300, "Timeline of Spark releases 3.0 to 3.5 with headline features",
    (function(){
      var rel = [
        ["3.0", "Jun 2020", "AQE, DPP", "pandas UDF hints"],
        ["3.1", "Mar 2021", "Kubernetes GA", "decommissioning"],
        ["3.2", "Oct 2021", "AQE default", "pandas API, RocksDB"],
        ["3.3", "Jun 2022", "Runtime filters", "AvailableNow"],
        ["3.4", "Apr 2023", "Spark Connect", "parameterized SQL"],
        ["3.5", "Sep 2023", "Python UDTFs", "Arrow UDFs, testing"]
      ];
      var s = '<path class="ln" d="M20 150 L740 150"/>';
      rel.forEach(function(r, i){
        var x = 85 + i * 118, up = (i % 2 === 0), cls = i === 0 || i === 2 ? "sp" : (i < 4 ? "pr" : "st");
        s += B(x - 24, 138, 48, 24, "box", [r[0]]);
        if (up) { s += A("v3t1", "M" + x + " 138 L" + x + " 104", "ln") + B(x - 56, 38, 112, 66, cls, [r[2], r[3], r[1]]); }
        else { s += A("v3t1", "M" + x + " 162 L" + x + " 196", "ln") + B(x - 56, 196, 112, 66, cls, [r[2], r[3], r[1]]); }
      });
      s += T(380, 288, "Same colour: 3.0 and 3.2 engine, 3.1 and 3.3 operations and streaming, 3.4 and 3.5 Python and Connect", "sm", "middle");
      return s;
    })()
  ) },

v3_aqe: { t: "How AQE re-plans at a shuffle boundary", cap: "Adaptive execution cuts the plan into query stages at each shuffle or broadcast exchange. When a stage finishes, its real output sizes replace the estimates, and the rest of the plan is optimized again before the next stage starts.",
  svg: S("v3a1", 310, "Adaptive query execution loop between query stages",
    B(20, 40, 150, 60, "fill", ["Stage 1 runs", "map side writes", "shuffle files"]) +
    B(220, 40, 170, 60, "box", ["Exact statistics", "bytes per partition", "row counts"]) +
    B(440, 40, 150, 60, "sp", ["Re-optimize", "remaining plan", "logical and physical"]) +
    B(640, 40, 100, 60, "st", ["Stage 2", "runs the", "new plan"]) +
    A("v3a1", "M172 70 L218 70") + A("v3a1", "M392 70 L438 70") + A("v3a1", "M592 70 L638 70") +
    T(20, 140, "Three decisions it can make with the real numbers", "b") +
    B(20, 154, 230, 78, "okf", ["Coalesce partitions", "many tiny shuffle partitions", "merged toward the advisory size"]) +
    B(265, 154, 230, 78, "okf", ["Switch the join", "sort-merge to broadcast hash", "when one side turns out small"]) +
    B(510, 154, 230, 78, "okf", ["Split skewed partitions", "one huge partition becomes", "several tasks, other side copied"]) +
    A("v3a1", "M515 102 L515 150", "acc") +
    T(380, 266, "Enabled by default since 3.2 (spark.sql.adaptive.enabled). The plan printed before the run is only a starting point.", "sm", "middle")
  ) },

v3_connect: { t: "Classic driver versus Spark Connect", cap: "In the classic model the application and the driver share one JVM, so a crash or a heavy library affects the whole session. With Spark Connect the client only builds an unresolved plan and sends it over gRPC; the server analyzes, optimizes and runs it and streams Arrow batches back.",
  svg: S("v3c1", 300, "Classic Spark application compared with Spark Connect client and server",
    T(20, 22, "Classic (before 3.4)", "b") +
    B(20, 34, 330, 86, "fill", ["Your application process", "PySpark code, driver JVM and SparkContext together", "Py4J bridge between Python and JVM"]) +
    B(20, 140, 330, 40, "box", ["Executors on YARN or Kubernetes"]) +
    A("v3c1", "M185 122 L185 138") +
    T(410, 22, "Spark Connect (3.4 Python, 3.5 Scala and Go)", "b") +
    B(410, 34, 150, 60, "sp", ["Thin client", "Python, Scala, Go", "no JVM needed"]) +
    B(600, 34, 140, 60, "st", ["Connect server", "analyzes, optimizes", "and runs the plan"]) +
    A("v3c1", "M562 56 L598 56", "acc") + A("v3c1", "M598 76 L562 76", "ln") +
    T(580, 112, "gRPC: plan out, Arrow batches back", "sm", "middle") +
    B(600, 140, 140, 40, "box", ["Executors"]) +
    A("v3c1", "M670 96 L670 138") +
    T(20, 220, "Effect of the split", "b") +
    T(20, 244, "Client upgrades and crashes no longer touch the cluster; many light clients can share one server.", "sm") +
    T(20, 266, "The client has no RDD API and no direct SparkContext; everything goes through DataFrame and SQL plans.", "sm")
  ) }
});
