/* kstreams section diagrams */
Object.assign(FIGS, {
kstreams_connect: { t: "Connect and Debezium end to end", cap: "A Debezium source task reads the database log and writes keyed change events to a topic. Source offsets and connector configs live in Kafka topics, so another worker can take over a task. A sink connector reads the topic with an ordinary consumer group.",
  svg: S("ksc1", 270, "Database log read by a Debezium task on a Connect worker, writing to Kafka, read by a sink task",
    B(10, 20, 120, 70, "box", ["Database", "tables"]) +
    B(10, 120, 120, 70, "pr", ["Binlog / WAL", "commit order"]) +
    B(180, 60, 170, 130, "fill", []) + T(265, 80, "Connect worker 1", "b", "middle") +
    B(195, 95, 140, 40, "sp", ["Debezium task"]) + B(195, 140, 140, 40, "box", ["SMT, converter"]) +
    B(400, 20, 160, 70, "ka", ["orders topic", "key = primary key"]) +
    B(400, 120, 160, 70, "ka", ["offsets, config,", "status topics"]) +
    B(610, 60, 140, 70, "okf", ["Sink task", "(worker 2)"]) +
    B(610, 160, 140, 50, "box", ["Warehouse /", "lakehouse"]) +
    A("ksc1", "M70 120 L70 92", "ln") + A("ksc1", "M130 155 L193 125", "kac") +
    A("ksc1", "M335 115 L398 65", "kac") + A("ksc1", "M335 165 L398 155", "dash") +
    A("ksc1", "M560 55 L608 85", "kac") + A("ksc1", "M680 130 L680 158", "ln") +
    T(380, 230, "snapshot (op r), then log events (c, u, d); positions saved in the offsets topic", "sm", "middle") +
    T(380, 250, "a failed worker's tasks restart elsewhere from the saved offset", "sm", "middle")
  ) },
kstreams_wire: { t: "Schema Registry wire format and compatibility", cap: "Each message starts with a zero magic byte and a 4-byte schema id. The consumer fetches the schema once from the registry. Compatibility rules decide which side may upgrade first.",
  svg: S("ksw1", 270, "Message layout with magic byte, schema id and payload, registry lookup, and upgrade order",
    B(10, 20, 60, 44, "pr", ["0x00", "magic"]) + B(70, 20, 110, 44, "sp", ["schema id", "4 bytes"]) + B(180, 20, 240, 44, "box", ["payload (Avro, Protobuf, JSON)"]) +
    T(10, 86, "message value in the topic", "sm") +
    B(480, 10, 270, 64, "okf", ["Schema Registry", "subject orders-value: v1, v2, v3"]) +
    A("ksw1", "M125 66 L125 112 L600 112 L600 76", "dash") + T(360, 105, "consumer: id 42 -> schema (cached)", "sm", "middle") +
    B(10, 140, 360, 110, "fill", []) + T(190, 160, "BACKWARD (default)", "b", "middle") +
    T(24, 184, "new schema reads old data", "sm") + T(24, 204, "add field with default, delete field", "sm") + T(24, 224, "upgrade consumers first", "tA") +
    B(390, 140, 360, 110, "fill", []) + T(570, 160, "FORWARD", "b", "middle") +
    T(404, 184, "old schema reads new data", "sm") + T(404, 204, "add field, delete field with default", "sm") + T(404, 224, "upgrade producers first", "tK")
  ) },
kstreams_state: { t: "State store, changelog and standby", cap: "Each task writes to a local RocksDB store and to its compacted changelog topic. A standby replica on another instance reads the changelog continuously, so a failed task resumes there; without one the changelog is replayed in full.",
  svg: S("kss1", 270, "Instance A with task, RocksDB and changelog topic, instance B with standby store",
    B(10, 40, 130, 60, "ka", ["input topic", "partition 0"]) +
    B(200, 20, 250, 150, "fill", []) + T(325, 40, "Instance A", "b", "middle") +
    B(215, 55, 110, 50, "sp", ["Task 0", "process"]) + B(340, 55, 95, 50, "st", ["RocksDB", "store"]) +
    B(215, 120, 220, 36, "box", ["record cache, flush on commit"]) +
    B(520, 20, 230, 70, "ka", ["changelog topic", "app-store-changelog (compacted)"]) +
    B(520, 130, 230, 100, "fill", []) + T(635, 150, "Instance B", "b", "middle") +
    B(540, 165, 190, 50, "okf", ["Standby store", "(warm copy)"]) +
    A("kss1", "M140 70 L213 80", "kac") + A("kss1", "M325 80 L338 80", "ln") +
    A("kss1", "M435 70 L518 55", "kac") + A("kss1", "M635 92 L635 128", "dash") +
    T(200, 205, "failure: B promoted, replays only the lag", "sm") +
    T(200, 225, "no standby: full changelog replay first", "sm") +
    T(200, 250, "output and offsets commit with the changelog write (EOS v2)", "sm")
  ) },
kstreams_compare: { t: "Where each engine runs and keeps progress", cap: "Kafka Streams runs inside the application and stores progress in Kafka. Flink runs on its own cluster with checkpoints. Spark runs micro-batches on a cluster with a checkpoint directory.",
  svg: S("ksx1", 270, "Three engines compared by deployment, state and delivery",
    B(10, 15, 235, 60, "ka", ["Kafka Streams", "library in your service"]) +
    B(10, 85, 235, 55, "box", ["state: RocksDB + changelog"]) +
    B(10, 150, 235, 55, "box", ["EOS: Kafka transactions"]) +
    T(127, 232, "record by record", "sm", "middle") +
    B(262, 15, 235, 60, "pr", ["Apache Flink", "JobManager + TaskManagers"]) +
    B(262, 85, 235, 55, "box", ["state: heap or RocksDB"]) +
    B(262, 150, 235, 55, "box", ["EOS: checkpoint + 2PC sink"]) +
    T(380, 232, "record by record", "sm", "middle") +
    B(515, 15, 235, 60, "sp", ["Spark Structured Streaming", "driver + executors"]) +
    B(515, 85, 235, 55, "box", ["state: store provider + checkpoint"]) +
    B(515, 150, 235, 55, "box", ["EOS: replay + idempotent sink"]) +
    T(633, 232, "micro-batch (or real-time mode)", "sm", "middle")
  ) }
});
