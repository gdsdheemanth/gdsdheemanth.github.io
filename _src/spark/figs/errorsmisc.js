/* errorsmisc section diagrams */
Object.assign(FIGS, {
errorsmisc_agreements: { t: "Four agreements between Spark processes", cap: "Every error in this section is one of four agreements breaking. The message names where the break was detected, which is often not where it was caused.",
  svg: S("em1", 210, "Four agreements and their typical errors",
    B(20, 20, 165, 50, "sp", ["What to run", "closures, UDFs"]) +
    B(205, 20, 165, 50, "st", ["Who is alive", "heartbeats, RPC"]) +
    B(390, 20, 165, 50, "ka", ["How big", "plans, blocks, files"]) +
    B(575, 20, 165, 50, "pr", ["Which software", "Python, Arrow, jars"]) +
    A("em1", "M102 70 L102 100") + A("em1", "M287 70 L287 100") + A("em1", "M472 70 L472 100") + A("em1", "M657 70 L657 100") +
    B(20, 102, 165, 84, "box", ["Task not serializable", "PicklingError", "Kryo Buffer overflow"], false) +
    B(205, 102, 165, 84, "box", ["Heartbeat timed out", "RPC ask timeout", "Broadcast timeout"], false) +
    B(390, 102, 165, 84, "box", ["StackOverflowError", "Too large frame", "Too many open files"], false) +
    B(575, 102, 165, 84, "box", ["Python version mismatch", "NoSuchMethodError", "Failed to find data source"], false)) },

errorsmisc_broadcast: { t: "What the broadcast timeout actually measures", cap: "spark.sql.broadcastTimeout (300 s) covers the whole broadcast future: running the small side, collecting it to the driver and building the relation. Distribution to executors is governed by other timers.",
  svg: S("em2", 250, "Broadcast stages and timeout span",
    B(20, 70, 150, 54, "sp", ["1. Run small side", "scan, joins, UDFs"]) +
    A("em2", "M170 97 L198 97") +
    B(200, 70, 150, 54, "sp", ["2. Collect", "to the driver"]) +
    A("em2", "M350 97 L378 97") +
    B(380, 70, 150, 54, "sp", ["3. Build relation", "HashedRelation"]) +
    A("em2", "M530 97 L558 97") +
    B(560, 70, 180, 54, "fill", ["4. Torrent broadcast", "executors fetch blocks"]) +
    "<path class=\"acc\" d=\"M20 54 L20 40 L530 40 L530 54\"/>" +
    T(275, 32, "spark.sql.broadcastTimeout: 300 s for steps 1 to 3", "tA", "middle") +
    B(20, 160, 320, 64, "box", ["Limits on the way", "driver.maxResultSize 1g, 8 GB relation cap, driver heap"], false) +
    B(380, 160, 360, 64, "box", ["Step 4 fails differently", "block fetch and network timeouts, not the 300 s message"], false)) },

errorsmisc_timers: { t: "Heartbeats and the silence timer", cap: "Executors report every 10 s. The driver removes an executor after 120 s of silence and cannot tell a GC pause from a dead process. The same 120 s is the default for several RPC and connection timeouts.",
  svg: S("em3", 280, "Executor heartbeat timeline and causes of silence",
    B(20, 40, 150, 54, "sp", ["Executor", "heartbeat every 10 s"]) +
    A("em3", "M170 67 L318 67", "stc") +
    B(320, 40, 170, 54, "st", ["Driver", "HeartbeatReceiver"]) +
    A("em3", "M490 67 L548 67", "dash") +
    T(520, 58, "no beat", "sm", "middle") +
    B(550, 40, 190, 54, "pr", ["120 s silent: executor", "removed, tasks rerun"]) +
    T(20, 140, "Why the executor was silent", "b") +
    B(20, 154, 170, 56, "box", ["Long GC pause", "heap too full"], false) +
    B(205, 154, 170, 56, "box", ["Container killed", "exit 137 or 143"], false) +
    B(390, 154, 170, 56, "box", ["CPU starved", "throttled cores"], false) +
    B(575, 154, 165, 56, "box", ["Node or network", "gone"], false) +
    T(20, 246, "Also default to spark.network.timeout: spark.rpc.askTimeout, spark.rpc.lookupTimeout, spark.shuffle.io.connectionTimeout", "sm")) },

errorsmisc_cascade: { t: "One failure, many messages", cap: "A single early failure produces a chain of later errors. Read the log in time order and start at the earliest one.",
  svg: S("em4", 180, "Error cascade from first error to context shut down",
    B(20, 50, 130, 60, "okf", ["First error", "OOM kill, pause"]) +
    A("em4", "M150 80 L178 80") +
    B(180, 50, 130, 60, "box", ["Executor lost", "heartbeat timeout"], false) +
    A("em4", "M310 80 L338 80") +
    B(340, 50, 130, 60, "box", ["Fetch failures", "stage retries"], false) +
    A("em4", "M470 80 L498 80") +
    B(500, 50, 120, 60, "box", ["Stages", "cancelled"], false) +
    A("em4", "M620 80 L638 80") +
    B(640, 50, 100, 60, "box", ["Context", "shut down"], false) +
    T(85, 140, "read here", "tA", "middle") +
    T(690, 140, "loudest, least useful", "sm", "middle")) }
});
