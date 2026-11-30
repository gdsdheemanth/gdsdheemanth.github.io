/* shufflefail section diagrams */
Object.assign(FIGS, {
shufflefail_timeline: { t: "One incident, five symptoms", cap: "The first event (a memory spike) is the cause. Everything after it is a consequence. The log's last line names the final abort, which is the least useful place to start; read the timeline from the left.",
  svg: S("sft1", 250, "Timeline of a shuffle failure incident",
    B(10, 30, 138, 66, "pr", ["02:10 Cause", "skewed task spills", "38 GB"]) +
    A("sft1", "M148 63 L166 63") +
    B(168, 30, 138, 66, "pr", ["02:41 Executor lost", "container killed", "exit code 137"]) +
    A("sft1", "M306 63 L324 63") +
    B(326, 30, 138, 66, "fill", ["02:41 Files gone", "shuffle output of", "executor 7 lost"]) +
    A("sft1", "M464 63 L482 63") +
    B(484, 30, 138, 66, "ka", ["02:43 FetchFailed", "reduce stage 14", "cannot read blocks"]) +
    A("sft1", "M622 63 L640 63") +
    B(642, 30, 108, 66, "st", ["03:12 Abort", "4 attempts", "of stage 14"]) +
    T(10, 142, "Look here first: the earliest executor loss and its reason", "b") +
    A("sft1", "M80 128 L80 98", "acc") +
    A("sft1", "M237 128 L237 98", "acc") +
    T(10, 168, "What the final log line says: \"Job aborted ... failed the maximum allowable number of times\"", "sm") +
    T(10, 190, "What it hides: a data skew in the map stage, not the network and not the reduce stage", "sm") +
    T(10, 222, "Each retry repeats the chain until spark.stage.maxConsecutiveAttempts (4) is reached.", "sm")
  ) },

shufflefail_recovery: { t: "How the DAGScheduler recovers from a fetch failure", cap: "A fetch failure marks the reduce stage attempt failed without counting against task failures, unregisters the lost map outputs, re-runs only the missing map partitions and starts a new reduce attempt. Four consecutive failed attempts abort the job.",
  svg: S("sfr1", 330, "Stage retry after a fetch failure",
    B(10, 20, 170, 56, "sp", ["Reduce stage 14", "attempt 0 running"]) +
    A("sfr1", "M180 48 L212 48") +
    B(214, 20, 170, 56, "ka", ["FetchFailed", "map output lost"]) +
    A("sfr1", "M384 48 L416 48") +
    B(418, 20, 332, 56, "box", ["DAGScheduler", "zombie task set, not counted in maxFailures"]) +
    A("sfr1", "M584 76 L584 110") +
    B(418, 112, 332, 56, "fill", ["Unregister lost outputs", "executor (or host) in MapOutputTracker"]) +
    A("sfr1", "M584 168 L584 202") +
    B(418, 204, 332, 56, "okf", ["Resubmit map stage 13", "only missing partitions run"]) +
    A("sfr1", "M418 232 L300 232") +
    B(130, 204, 170, 56, "sp", ["Reduce stage 14", "attempt 1 starts"]) +
    A("sfr1", "M300 204 L300 78", "dash") +
    T(292, 150, "fails again: repeat", "sm", "end") +
    T(292, 168, "(abort after 4 in a row)", "sm", "end") +
    T(10, 300, "Counter: spark.stage.maxConsecutiveAttempts = 4; a successful attempt resets it.", "sm")
  ) },

shufflefail_survive: { t: "Where shuffle files live, and what survives", cap: "Executor-local files die with the executor. The external shuffle service survives executor exits but not node loss. Decommissioning copies blocks away during a warning window. A remote shuffle service keeps data off the executors entirely.",
  svg: S("sfs1", 330, "Comparison of shuffle durability options",
    B(10, 14, 175, 44, "box", ["Executor-local", "default"]) +
    B(200, 14, 175, 44, "sp", ["External service", "YARN, standalone"]) +
    B(390, 14, 175, 44, "ka", ["Decommission", "Kubernetes, spot"]) +
    B(580, 14, 170, 44, "pr", ["Remote service", "Celeborn, Uniffle"]) +
    B(10, 68, 175, 50, "fill", ["Files on", "executor disk"], false) +
    B(200, 68, 175, 50, "fill", ["Files on", "node, daemon serves"], false) +
    B(390, 68, 175, 50, "fill", ["Blocks copied to", "peers or fallback"], false) +
    B(580, 68, 170, 50, "fill", ["Files on", "dedicated servers"], false) +
    B(10, 128, 175, 44, "st", ["Executor exit:", "lost"], false) +
    B(200, 128, 175, 44, "okf", ["Executor exit:", "survives"], false) +
    B(390, 128, 175, 44, "okf", ["Executor exit:", "survives"], false) +
    B(580, 128, 170, 44, "okf", ["Executor exit:", "survives"], false) +
    B(10, 182, 175, 44, "st", ["Node loss:", "lost"], false) +
    B(200, 182, 175, 44, "st", ["Node loss:", "lost"], false) +
    B(390, 182, 175, 44, "fill", ["Node loss:", "if warned in time"], false) +
    B(580, 182, 170, 44, "okf", ["Node loss:", "survives, if replicated"], false) +
    B(10, 236, 175, 44, "box", ["Cost:", "none"], false) +
    B(200, 236, 175, 44, "box", ["Cost:", "daemon per node"], false) +
    B(390, 236, 175, 44, "box", ["Cost:", "copy time, storage"], false) +
    B(580, 236, 170, 44, "box", ["Cost:", "extra cluster"], false) +
    T(10, 308, "Shuffle tracking (dynamic allocation) keeps executors alive while they hold live shuffle data.", "sm")
  ) }
});
