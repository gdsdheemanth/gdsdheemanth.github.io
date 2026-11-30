/* sdp section diagrams */
Object.assign(FIGS, {
sdp_run: { t: "From project files to a running graph", cap: "spark-pipelines reads the spec, loads every library file so the decorators and SQL statements register definitions (nothing executes yet), resolves the dataset graph, then runs flows in dependency order. dry-run stops after validation; run goes on and writes data and checkpoints under storage.",
  svg: S("sdr1", 256, "Pipeline life cycle from spec to run",
    B(10, 40, 130, 56, "box", ["spark-pipeline.yml", "name, libraries, storage"]) +
    A("sdr1", "M140 68 L168 68") +
    B(170, 40, 140, 56, "sp", ["Load source files", "register definitions"]) +
    A("sdr1", "M310 68 L338 68") +
    B(340, 40, 140, 56, "sp", ["Resolve graph", "analysis, cycles"]) +
    A("sdr1", "M480 68 L508 68") +
    B(510, 40, 120, 56, "st", ["Run flows", "in dependency order"]) +
    A("sdr1", "M630 68 L648 68") +
    B(650, 40, 100, 56, "okf", ["Tables", "+ checkpoints"]) +
    A("sdr1", "M410 96 L410 140", "dash") +
    T(420, 124, "dry-run ends here: no data read or written", "sm") +
    B(340, 142, 140, 40, "fill", ["Errors reported", "syntax, analysis, cycle"]) +
    B(10, 140, 320, 100, "box", ["Refresh choices on run", "default: incremental update", "--refresh a,b: update only these", "--full-refresh a,b: clear and recompute", "--full-refresh-all: reset whole graph"]) +
    B(510, 140, 240, 90, "ka", ["Where it executes", "spark-submit based: YARN, Kubernetes,", "standalone or local", "or --remote sc://host:15002 (Connect)"])
  ) },

sdp_scd: { t: "The same change feed, applied as SCD Type 1 and Type 2", cap: "Events for key 1 arrive out of order: version 1, then 2, then a stale re-delivery of version 1. Sequencing by version makes the stale event lose. Type 1 keeps one current row. Type 2 keeps one row per version, closing the old row's validity range (__START_AT, __END_AT) when a newer one arrives.",
  svg: S("sds1", 300, "Auto CDC type 1 versus type 2",
    T(20, 22, "Change feed, in arrival order", "b") +
    B(20, 34, 150, 34, "ka", ["id=1 alice v1 UPSERT"]) +
    B(20, 74, 150, 34, "ka", ["id=1 alicia v2 UPSERT"]) +
    B(20, 114, 150, 34, "ka", ["id=2 bob v2 DELETE"]) +
    B(20, 154, 150, 34, "bad", ["id=1 alice v1 (stale)"]) +
    T(95, 210, "keys = id, sequence_by = version", "sm", "middle") +
    A("sds1", "M172 91 L250 70") +
    A("sds1", "M172 91 L250 190") +
    B(252, 34, 230, 20, "st", ["Type 1 target: latest row per key"], true) +
    B(252, 58, 230, 30, "okf", ["id=1  alicia  v2"]) +
    T(262, 106, "id=2 deleted; stale v1 discarded", "sm") +
    B(252, 150, 490, 20, "st", ["Type 2 target: one row per version, with validity range"], true) +
    B(252, 176, 240, 30, "fill", ["id=1 alice v1  START v1  END v2"]) +
    B(502, 176, 240, 30, "okf", ["id=1 alicia v2  START v2  END null"]) +
    T(252, 226, "Type 2 adds __START_AT and __END_AT; the open row has END null.", "sm") +
    T(252, 246, "track_history_column_list limits which column changes open a new version.", "sm") +
    T(252, 266, "Both need a streaming table on a catalog with row-level operations.", "sm")
  ) },

sdp_dstream: { t: "DStreams versus Structured Streaming", cap: "A DStream cuts the input into batch-interval slices and wraps each as an RDD; receivers hold incoming data in executor memory before it is cut. Structured Streaming plans one query over an unbounded table, so Catalyst, event time, watermarks and state store apply to every micro-batch.",
  svg: S("sdd1", 270, "DStream batches compared with a Structured Streaming plan",
    T(20, 22, "DStreams (legacy)", "b") +
    B(20, 34, 120, 50, "ka", ["Source", "socket, Kafka, files"]) +
    A("sdd1", "M140 59 L168 59") +
    B(170, 34, 150, 50, "box", ["Receiver on executor", "block interval slices"]) +
    A("sdd1", "M320 59 L348 59") +
    B(350, 34, 170, 50, "sp", ["Batch of RDDs", "one per batch interval"]) +
    A("sdd1", "M520 59 L548 59") +
    B(550, 34, 190, 50, "fill", ["RDD operations", "no Catalyst, processing time"]) +
    T(170, 104, "write-ahead log needed so received data survives executor loss", "sm") +
    T(20, 150, "Structured Streaming (current)", "b") +
    B(20, 162, 120, 50, "ka", ["Source", "offsets tracked"]) +
    A("sdd1", "M140 187 L168 187") +
    B(170, 162, 150, 50, "st", ["Unbounded table", "DataFrame query"]) +
    A("sdd1", "M320 187 L348 187") +
    B(350, 162, 170, 50, "sp", ["Catalyst plan", "per micro-batch"]) +
    A("sdd1", "M520 187 L548 187") +
    B(550, 162, 190, 50, "okf", ["Event time, watermark,", "state store, checkpoint"]) +
    T(170, 232, "no receiver for Kafka or files: offsets in the checkpoint give replay", "sm") +
    T(170, 252, "Spark's guide calls Spark Streaming the previous generation and a legacy project.", "sm")
  ) }
});
