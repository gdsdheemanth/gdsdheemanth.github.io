/* sparkkafka section diagrams */
Object.assign(FIGS, {
sparkkafka_plan: { t: "How the driver plans one micro-batch", cap: "At each trigger the driver reads the committed end offsets from the checkpoint, asks Kafka for the latest offsets, applies the rate limit, writes the planned ranges to the offset log, and only then creates tasks. minPartitions can split a range into several tasks.",
  svg: S("skp1", 290, "Planning a Kafka micro-batch",
    B(20, 30, 200, 70, "st", ["Checkpoint", "last batch ended at", "p0:1450  p1:1210  p2:900"]) +
    B(20, 130, 200, 70, "ka", ["Kafka brokers", "latest offsets", "p0:1900  p1:1260  p2:2400"]) +
    B(290, 70, 200, 100, "sp", ["Driver: plan batch", "lag = latest - last", "cap with maxOffsetsPerTrigger", "split by minPartitions"]) +
    B(560, 20, 190, 46, "okf", ["task 0: p0 [1450,1900)"]) +
    B(560, 76, 190, 46, "okf", ["task 1: p1 [1210,1260)"]) +
    B(560, 132, 190, 46, "okf", ["task 2: p2 [900,1650)"]) +
    B(560, 188, 190, 46, "okf", ["task 3: p2 [1650,2400)"]) +
    A("skp1", "M220 65 L288 100", "ln") + A("skp1", "M220 165 L288 140", "ln") +
    A("skp1", "M490 105 L558 44", "ln") + A("skp1", "M490 115 L558 98", "ln") +
    A("skp1", "M490 125 L558 154", "ln") + A("skp1", "M490 135 L558 210", "ln") +
    T(20, 240, "Step 1: write the planned ranges to the offset log (checkpoint). Step 2: run tasks. Step 3: write the commit log.", "sm") +
    T(20, 260, "A restart replays the planned ranges from the offset log, so the same batch reads the same records.", "sm") +
    T(20, 280, "Example above: maxOffsetsPerTrigger not binding; minPartitions split the large p2 range in two.", "sm")
  ) },
sparkkafka_offsets: { t: "Two places offsets can live", cap: "A consumer-group client stores progress in Kafka's __consumer_offsets topic. The Spark source stores progress in the checkpoint, next to state and sink commits, and never commits to Kafka.",
  svg: S("skp2", 250, "Offsets in the checkpoint versus consumer group",
    T(20, 24, "Ordinary consumer", "b tK") +
    B(20, 36, 150, 44, "sp", ["Application", "poll, process"]) +
    B(230, 36, 200, 44, "ka", ["__consumer_offsets", "group + topic + partition"]) +
    A("skp2", "M170 58 L228 58", "ln") + T(172, 50, "commit", "sm") +
    T(450, 54, "Lag tools read this topic.", "sm") +
    T(20, 120, "Spark Kafka source", "b tS") +
    B(20, 132, 150, 90, "sp", ["Driver and tasks", "consumers read", "explicit ranges"]) +
    B(230, 132, 200, 90, "st", ["Checkpoint directory", "offsets/  planned ranges", "commits/  finished batches", "state/  operator state"]) +
    B(500, 132, 240, 44, "ka", ["Kafka (read only)", "no group commit, ever"]) +
    A("skp2", "M170 170 L228 170", "ln") + A("skp2", "M95 222 L95 240 L720 240 L720 178", "dash") +
    T(500, 200, "kafka-consumer-groups.sh shows no", "sm") + T(500, 216, "group for this query.", "sm")
  ) },
sparkkafka_dedupe: { t: "From at-least-once to effectively-once", cap: "A failed batch is re-run with the same offset ranges and the same batch id. The Kafka sink publishes the records again, so a duplicate appears. A consumer or a foreachBatch writer that keys on a stable id (or on batchId) makes the replay harmless.",
  svg: S("skp3", 260, "Batch replay and deduplication",
    B(20, 30, 150, 50, "sp", ["Batch 7", "offsets p0 [100,200)"]) +
    B(230, 30, 170, 50, "okf", ["Run 1: writes 100 records"]) +
    B(230, 110, 170, 50, "st", ["Crash before commit log"]) +
    B(230, 190, 170, 50, "okf", ["Run 2: same ids"]) +
    B(470, 30, 270, 50, "ka", ["Output topic: 100 records"]) +
    B(470, 190, 270, 50, "ka", ["Output topic: 200 records, 100 pairs"]) +
    A("skp3", "M170 55 L228 55", "ln") + A("skp3", "M400 55 L468 55", "ln") +
    A("skp3", "M315 80 L315 108", "stc") + A("skp3", "M315 160 L315 188", "ln") +
    A("skp3", "M400 215 L468 215", "ln") +
    T(470, 106, "Dedupe on id, or merge with", "sm") + T(470, 122, "(batchId, row key) downstream,", "sm") +
    T(470, 138, "gives the same result as once.", "sm")
  ) }
});
