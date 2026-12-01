/* pipelines section diagrams */
Object.assign(FIGS, {
pipelines_arch: { t: "Reference architecture on open source parts", cap: "Sources feed Kafka, Spark moves data through bronze, silver and gold tables in an Iceberg or Delta lakehouse on MinIO or HDFS, and separate engines serve the gold layer. The lakehouse tables are the system of record; serving stores are rebuildable copies.",
  svg: S("pl1", 300, "Kafka to Spark to lakehouse to serving",
    B(10, 30, 120, 50, "box", ["App events"]) +
    B(10, 100, 120, 50, "box", ["Postgres / MySQL", "+ Debezium"]) +
    B(10, 170, 120, 50, "box", ["Files, APIs"]) +
    B(170, 70, 120, 110, "ka", ["Kafka", "topics, KRaft", "retention 7 d"]) +
    B(330, 70, 110, 110, "sp", ["Spark", "Structured", "Streaming", "on YARN or K8s"]) +
    B(480, 20, 110, 50, "fill", ["Bronze", "raw + offsets"]) +
    B(480, 90, 110, 50, "fill", ["Silver", "clean, deduped"]) +
    B(480, 160, 110, 50, "fill", ["Gold", "aggregates"]) +
    B(640, 20, 110, 50, "st", ["Trino", "ad hoc SQL"]) +
    B(640, 90, 110, 50, "st", ["ClickHouse", "dashboards"]) +
    B(640, 160, 110, 50, "st", ["PostgreSQL", "app lookups"]) +
    A("pl1", "M130 55 L168 105", "ln") + A("pl1", "M130 125 L168 125", "ln") + A("pl1", "M130 195 L168 145", "ln") +
    A("pl1", "M290 125 L328 125", "ln") +
    A("pl1", "M440 105 L478 50", "ln") + A("pl1", "M440 125 L478 115", "ln") + A("pl1", "M440 145 L478 180", "ln") +
    A("pl1", "M590 185 L638 115", "ln") + A("pl1", "M590 185 L638 185", "ln") + A("pl1", "M590 185 L638 50", "ln") +
    T(480, 235, "Lakehouse tables on MinIO or HDFS (Iceberg or Delta)", "sm") +
    T(10, 270, "Bad records go to a quarantine table from silver. Trino reads the tables directly; ClickHouse and PostgreSQL receive writes.", "sm") +
    T(10, 288, "Rebuild any layer by replaying from the layer before it.", "sm")
  ) },
pipelines_fresh: { t: "Where the end-to-end latency goes", cap: "Freshness is the sum of every hop, not the trigger interval alone. Each hop has its own signal, so a slow dashboard can be traced to one of them.",
  svg: S("pl2", 250, "End-to-end freshness budget",
    B(10, 30, 120, 56, "box", ["Event happens", "t0"]) +
    B(160, 30, 120, 56, "ka", ["Kafka append", "+ producer linger"]) +
    B(310, 30, 120, 56, "sp", ["Spark batch", "wait + run"]) +
    B(460, 30, 120, 56, "fill", ["Commit", "snapshot visible"]) +
    B(610, 30, 140, 56, "st", ["Serving", "cache or sync lag"]) +
    A("pl2", "M130 58 L158 58", "ln") + A("pl2", "M280 58 L308 58", "ln") + A("pl2", "M430 58 L458 58", "ln") + A("pl2", "M580 58 L608 58", "ln") +
    T(10, 120, "Signal:", "b") +
    T(160, 120, "consumer lag", "sm") + T(310, 120, "batchDuration,", "sm") + T(310, 136, "triggerExecution", "sm") + T(460, 120, "snapshot timestamp", "sm") + T(610, 120, "sync job age", "sm") +
    T(10, 160, "Example budget for a 1 minute trigger: producer 0.1 s, Kafka 0.1 s, wait for trigger up to 60 s,", "sm") +
    T(10, 180, "run 20 s, commit 3 s, serving sync 10 s. Worst case about 93 s, typical about 63 s.", "sm") +
    T(10, 215, "Measured freshness = now() minus max(event_time) in the gold table, alerted against the budget.", "sm")
  ) },
pipelines_replay: { t: "Three ways to fix wrong data", cap: "Pick the cheapest path that still has the data: replay from Kafka inside retention, otherwise rebuild from bronze, and for late events patch only the recent partitions.",
  svg: S("pl3", 260, "Replay and backfill paths",
    B(10, 20, 150, 50, "ka", ["Kafka", "retention 7 days"]) +
    B(10, 100, 150, 50, "fill", ["Bronze", "kept for months"]) +
    B(10, 180, 150, 50, "fill", ["Silver", "recent partitions"]) +
    B(260, 20, 190, 50, "sp", ["New query, new checkpoint", "startingOffsetsByTimestamp"]) +
    B(260, 100, 190, 50, "sp", ["Batch job from bronze", "same transform code"]) +
    B(260, 180, 190, 50, "sp", ["Daily correction job", "recompute last N days"]) +
    B(560, 100, 190, 50, "okf", ["Silver and gold", "MERGE or partition overwrite"]) +
    A("pl3", "M160 45 L258 45", "ln") + A("pl3", "M160 125 L258 125", "ln") + A("pl3", "M160 205 L258 205", "ln") +
    A("pl3", "M450 45 L558 110", "ln") + A("pl3", "M450 125 L558 125", "ln") + A("pl3", "M450 205 L558 140", "ln") +
    T(10, 252, "All three must write idempotently, so a retry or a rerun cannot duplicate rows.", "sm")
  ) }
});
