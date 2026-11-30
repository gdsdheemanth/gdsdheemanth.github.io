/* connect section diagrams */
Object.assign(FIGS, {
connect_rpc: { t: "Client and server: who does what", cap: "The client only builds an unresolved plan and decodes results. Everything that needs the catalog, the optimizer or the cluster happens on the server, behind a small set of gRPC calls.",
  svg: S("cn1", 320, "Spark Connect client, gRPC calls and server components",
    T(110, 22, "Client process (no JVM)", "b", "middle") +
    B(20, 34, 180, 44, "box", ["Your code", "DataFrame API"]) +
    B(20, 98, 180, 44, "fill", ["Plan builder", "unresolved plan, protobuf"]) +
    B(20, 162, 180, 44, "fill", ["gRPC stub", "channel, retries, reattach"]) +
    B(20, 226, 180, 44, "box", ["Arrow decoder", "pandas / PyArrow / rows"]) +
    A("cn1", "M110 78 L110 96") + A("cn1", "M110 142 L110 160") +
    T(245, 150, "gRPC", "b", "middle") +
    A("cn1", "M200 184 L290 184", "acc") +
    T(245, 174, "ExecutePlan", "mono", "middle") +
    A("cn1", "M290 248 L200 248", "stc") +
    T(245, 266, "Arrow batches", "sm", "middle") +
    T(245, 202, "Analyze, Config", "sm", "middle") +
    T(245, 216, "Interrupt", "sm", "middle") +
    T(570, 22, "Spark Connect server (a Spark driver)", "b", "middle") +
    B(290, 34, 160, 44, "sp", ["SparkConnectService", "gRPC endpoint"]) +
    B(470, 34, 270, 44, "sp", ["SessionHolder per session", "own SparkSession, conf, temp views"]) +
    B(290, 98, 200, 44, "sp", ["ExecuteHolder per operation", "operation id, response buffer"]) +
    B(510, 98, 230, 44, "sp", ["Plan translation", "protobuf to Catalyst plan"]) +
    B(290, 162, 450, 44, "sp", ["Analyzer, optimizer, physical plan, DAGScheduler", "the normal Spark SQL engine"]) +
    B(290, 226, 450, 44, "okf", ["Executors", "YARN, Kubernetes or standalone"]) +
    A("cn1", "M370 78 L370 96") + A("cn1", "M490 120 L508 120") +
    A("cn1", "M620 142 L620 160") + A("cn1", "M515 206 L515 224") +
    T(380, 300, "Artifacts (JARs, Python files) upload through AddArtifacts and are scoped to the session", "sm", "middle")
  ) },

connect_reattach: { t: "Reattachable execution after a dropped stream", cap: "Each response carries an id. After a network failure the client reconnects with ReattachExecute and the last id it saw, and the server replays from its buffer instead of re-running the query.",
  svg: S("cn2", 330, "Sequence of ExecutePlan, a dropped connection and ReattachExecute",
    B(40, 14, 150, 34, "box", ["Client"]) + B(570, 14, 150, 34, "sp", ["Server"]) +
    A("cn2", "M115 48 L115 318", "dash") + A("cn2", "M645 48 L645 318", "dash") +
    A("cn2", "M115 74 L645 74", "acc") + T(380, 66, "ExecutePlan(session, operation_id = op-7)", "mono", "middle") +
    T(640, 92, "run starts, results buffered", "sm", "end") +
    A("cn2", "M645 112 L115 112", "stc") + T(380, 104, "response 1 (id r1)", "sm", "middle") +
    A("cn2", "M645 136 L115 136", "stc") + T(380, 128, "response 2 (id r2)", "sm", "middle") +
    A("cn2", "M645 160 L420 160", "stc") + T(380, 152, "response 3 (id r3)", "sm", "middle") +
    T(380, 182, "connection lost", "b", "middle") + T(380, 196, "(timeout or stream-duration limit)", "sm", "middle") +
    A("cn2", "M115 218 L645 218", "acc") + T(380, 210, "ReattachExecute(op-7, last_response_id = r2)", "mono", "middle") +
    A("cn2", "M645 244 L115 244", "stc") + T(380, 236, "replay from r3, then r4 ... result complete", "sm", "middle") +
    A("cn2", "M115 276 L645 276", "dash") + T(380, 268, "ReleaseExecute: free the server buffer", "sm", "middle") +
    T(380, 312, "Same operation id again after an ambiguous failure: the server does not run the plan twice", "sm", "middle")
  ) },

connect_sessions: { t: "Classic driver per application vs shared Connect server", cap: "Classic Spark ties each application to its own driver JVM. A Connect server hosts many sessions inside one driver, each isolated in conf and views, so clients stay thin and disposable.",
  svg: S("cn3", 290, "Classic applications versus clients sharing one Connect server",
    T(190, 20, "Classic: one driver JVM per application", "b", "middle") +
    B(20, 34, 150, 52, "box", ["App A", "driver JVM + deps"]) +
    B(20, 100, 150, 52, "box", ["App B", "driver JVM + deps"]) +
    B(20, 166, 150, 52, "box", ["App C", "driver JVM + deps"]) +
    A("cn3", "M170 60 L250 130") + A("cn3", "M170 126 L250 130") + A("cn3", "M170 192 L250 140") +
    B(252, 100, 140, 60, "okf", ["Executors", "per application"]) +
    T(190, 250, "crash or upgrade of Spark = every app", "sm", "middle") +
    T(570, 20, "Connect: thin clients, one server", "b", "middle") +
    B(420, 34, 130, 44, "fill", ["Notebook A", "Python, no JVM"]) +
    B(420, 94, 130, 44, "fill", ["Service B", "Python, no JVM"]) +
    B(420, 154, 130, 44, "fill", ["BI tool C", "JDBC driver"]) +
    A("cn3", "M550 56 L590 90", "acc") + A("cn3", "M550 116 L590 110", "acc") + A("cn3", "M550 176 L590 130", "acc") +
    B(592, 60, 150, 100, "sp", ["Connect server", "session A, B, C", "one driver JVM"]) +
    A("cn3", "M667 160 L667 188") +
    B(592, 190, 150, 40, "okf", ["Shared executors"]) +
    T(570, 250, "client upgrades are independent; a client crash ends only its session", "sm", "middle")
  ) },
connect_flow: { t: "Three places where Python runs", cap: "Plan building and result decoding happen in the client process. UDFs, mapInPandas and applyInPandas run in Python workers on the executors. foreach and foreachBatch run in a Python process on the server driver.",
  svg: S("cn4", 250, "Client, server driver and executor Python processes",
    B(20, 30, 210, 90, "box", ["Client process", "builds plans, decodes Arrow", "has: your closures, files"]) +
    B(275, 30, 210, 90, "sp", ["Server driver", "planner, scheduler", "foreach / foreachBatch Python"]) +
    B(530, 30, 210, 90, "okf", ["Executors", "Python workers", "UDFs, mapInPandas"]) +
    A("cn4", "M230 75 L273 75", "acc") + A("cn4", "M485 75 L528 75") +
    T(252, 66, "plan", "sm", "middle") +
    T(125, 150, "versions only need to match", "sm", "middle") + T(125, 166, "the protocol", "sm", "middle") +
    T(380, 150, "needs server Python env", "sm", "middle") + T(380, 166, "and your dependencies", "sm", "middle") +
    T(635, 150, "Python version and packages", "sm", "middle") + T(635, 166, "must match the pickled code", "sm", "middle") +
    T(380, 220, "Client-side objects cannot be used inside code that runs in the second and third box", "sm", "middle")
  ) }
});
