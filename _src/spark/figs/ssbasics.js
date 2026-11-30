/* ssbasics section diagrams */
Object.assign(FIGS, {
ssbasics_loop: { t: "One micro-batch, and what lands in the checkpoint", cap: "The driver asks every source for its latest offsets, logs the planned range before doing any work, runs the batch as ordinary Spark jobs (reading and writing state for stateful operators), writes to the sink and only then writes the commit entry. On restart, an offsets entry without a matching commits entry means the batch is replayed with the same range.",
  svg: S("ssb1", 310, "Micro-batch loop and checkpoint directory",
    B(10, 30, 120, 56, "box", ["1 Latest", "offsets"]) +
    A("ssb1", "M130 58 L150 58") +
    B(152, 30, 130, 56, "sp", ["2 Log range", "offsets/N"]) +
    A("ssb1", "M282 58 L302 58") +
    B(304, 30, 140, 56, "sp", ["3 Plan and run", "Spark jobs"]) +
    A("ssb1", "M444 58 L464 58") +
    B(466, 30, 120, 56, "box", ["4 Write", "to sink"]) +
    A("ssb1", "M586 58 L606 58") +
    B(608, 30, 142, 56, "okf", ["5 Log done", "commits/N"]) +
    A("ssb1", "M750 58 L750 100 L80 100 L80 120", "dash") +
    T(380, 114, "next trigger: batch N + 1", "sm", "middle") +
    B(10, 128, 740, 168, "fill", [], false) +
    T(24, 148, "checkpointLocation/", "mono") +
    B(24, 160, 160, 40, "box", ["metadata", "query id"]) +
    B(196, 160, 170, 40, "sp", ["offsets/0, 1, 2 ...", "planned ranges (WAL)"]) +
    B(378, 160, 170, 40, "okf", ["commits/0, 1, 2 ...", "finished batches"]) +
    B(560, 160, 180, 40, "st", ["sources/<name>/", "per-source state"]) +
    B(24, 214, 340, 66, "ka", ["state/<operator>/<partition>/", "versioned state-store snapshots and deltas", "(only for stateful queries)"]) +
    B(378, 214, 362, 66, "box", ["Restart rule", "offsets/N exists, commits/N missing:", "replay batch N with the same offsets"]) +
    A("ssb1", "M217 86 L217 160", "dash") +
    A("ssb1", "M678 86 L460 160", "dash")
  ) },

ssbasics_triggers: { t: "Four triggers on one timeline", cap: "The default trigger starts a batch as soon as the last one ends. A processing-time trigger waits for the next interval boundary. availableNow splits the backlog into batches, then stops the query. The realTime trigger runs long-lived batches in which records are processed as they arrive; its duration sets the length of each batch.",
  svg: S("ssb2", 300, "Trigger timelines",
    T(10, 36, "default", "b") +
    B(110, 18, 60, 28, "sp", ["b0"], false) + B(172, 18, 40, 28, "sp", ["b1"], false) + B(214, 18, 80, 28, "sp", ["b2"], false) + B(296, 18, 36, 28, "sp", ["b3"], false) + B(334, 18, 50, 28, "sp", ["b4"], false) +
    T(400, 36, "back to back; length follows data volume", "sm") +
    T(10, 96, "every 1 min", "b") +
    B(110, 78, 60, 28, "sp", ["b0"], false) + B(260, 78, 60, 28, "sp", ["b1"], false) + B(410, 78, 90, 28, "sp", ["b2 (slow)"], false) + B(560, 78, 60, 28, "sp", ["b3"], false) +
    A("ssb2", "M110 120 L260 120", "dash") + T(185, 134, "interval", "sm", "middle") +
    T(640, 96, "idle between ticks", "sm") +
    T(10, 176, "availableNow", "b") +
    B(110, 158, 70, 28, "okf", ["b0"], false) + B(182, 158, 70, 28, "okf", ["b1"], false) + B(254, 158, 70, 28, "okf", ["b2"], false) +
    T(340, 176, "stop: query terminates, checkpoint kept", "sm") +
    T(100, 205, "backlog split by maxFilesPerTrigger / maxOffsetsPerTrigger", "sm") +
    T(10, 256, "realTime", "b") +
    B(110, 238, 600, 28, "ka", ["one long-running batch, records flow through as they arrive"], false) +
    A("ssb2", "M110 282 L710 282", "dash") + T(410, 294, "a new batch starts when the duration ends", "sm", "middle")
  ) },

ssbasics_barriers: { t: "Checkpoint barriers in Flink", cap: "The coordinator injects a barrier into every source. An operator with several inputs waits until the barrier has arrived on all of them (alignment), snapshots its state asynchronously, then forwards the barrier. Records after the barrier belong to the next checkpoint. Spark's equivalent boundary is the batch: offsets and commits logs, not barriers inside the data.",
  svg: S("ssb3", 290, "Flink barrier alignment",
    B(10, 30, 110, 44, "box", ["Source A", "offset 710"]) +
    B(10, 130, 110, 44, "box", ["Source B", "offset 480"]) +
    A("ssb3", "M120 52 L260 82") + A("ssb3", "M120 152 L260 122") +
    T(150, 56, "| barrier n", "tK") +
    T(150, 160, "| barrier n", "tK") +
    B(262, 70, 170, 64, "sp", ["Operator", "keyed state"]) +
    A("ssb3", "M432 102 L520 102") +
    B(522, 70, 110, 64, "box", ["Sink", "pre-commit"]) +
    A("ssb3", "M347 134 L347 196", "dash") +
    A("ssb3", "M577 134 L577 196", "dash") +
    B(262, 198, 480, 40, "okf", ["Durable storage: offsets, operator state, pending sink transaction"], false) +
    T(450, 60, "1 align: buffer the early input", "sm") +
    T(450, 160, "2 snapshot async, forward barrier", "sm") +
    T(450, 262, "3 all acks received: checkpoint n complete, sinks commit", "sm") +
    B(640, 30, 112, 100, "fill", ["Coordinator", "triggers n,", "collects acks"])
  ) },
});
