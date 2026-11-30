/* ssops section diagrams */
Object.assign(FIGS, {
ssops_progress: { t: "Where one micro-batch spends its time", cap: "Each trigger runs these phases in order and reports them in durationMs. addBatch is the real work. walCommit and commitOffsets are small writes to the checkpoint, so they grow when the checkpoint store is slow, not when the cluster is small.",
  svg: S("ssp1", 250, "Phases of one micro-batch with the durationMs key for each",
    B(20, 40, 100, 52, "box", ["latestOffset", "ask sources"]) +
    A("ssp1", "M120 66 L136 66") +
    B(138, 40, 100, 52, "ka", ["walCommit", "offset log"]) +
    A("ssp1", "M238 66 L254 66") +
    B(256, 40, 110, 52, "box", ["queryPlanning", "+ getBatch"]) +
    A("ssp1", "M366 66 L382 66") +
    B(384, 40, 190, 52, "sp", ["addBatch", "read, process, state, sink"]) +
    A("ssp1", "M574 66 L590 66") +
    B(592, 40, 148, 52, "ka", ["commitOffsets", "commit log"]) +
    T(20, 30, "triggerExecution = sum of all phases = batchDuration", "sm") +
    B(20, 130, 330, 54, "okf", ["Healthy: addBatch dominates", "slow means skew, join, state or sink"]) +
    B(390, 130, 350, 54, "fill", ["Slow checkpoint: both commits large", "more executors will not help"]) +
    A("ssp1", "M440 92 L440 120 L220 120 L220 128", "dash") +
    A("ssp1", "M666 92 L666 128", "dash") +
    T(20, 218, "Compare with a normal day, not with zero: the shape of the bar is the diagnosis.", "sm")
  ) },

ssops_tune: { t: "Catching up with and without a rate limit", cap: "After an outage the same backlog is read either as one giant batch that can fail and retry the same range forever, or as bounded batches that each commit and show progress. maxOffsetsPerTrigger is the tray size.",
  svg: S("sst1", 260, "Unbounded backlog batch versus rate-limited batches",
    T(20, 30, "No limit", "b") +
    B(20, 40, 52, 34, "box", ["steady"], false) +
    B(80, 40, 560, 34, "fill", ["one batch: the whole backlog"], false) +
    B(648, 40, 92, 34, "box", ["fails, retries", "same range"], false) +
    T(20, 112, "maxOffsetsPerTrigger", "b") +
    B(20, 122, 52, 34, "box", ["steady"], false) +
    (function(){ var s = ""; for (var i = 0; i < 9; i++) { s += B(80 + i * 62, 122, 56, 34, "okf", ["b" + (i + 1)], false); } return s; })() +
    B(648, 122, 92, 34, "box", ["steady again"], false) +
    A("sst1", "M20 200 L740 200", "ln") +
    T(20, 220, "time after restart", "sm") +
    T(300, 190, "each batch commits: progress is visible, failure unit is small", "sm") +
    T(20, 244, "Size the cap from measured processedRowsPerSecond x trigger interval.", "sm")
  ) },

ssops_isolation: { t: "One application, several queries: what is shared", cap: "Queries in one application share the driver and executors. FAIR pools divide executor time between them, but memory, the driver and failures are still shared. Separate applications are the hard isolation.",
  svg: S("ssi1", 280, "Two queries sharing executors through scheduler pools versus separate applications",
    B(20, 30, 350, 230, "box", [""], false) +
    T(36, 52, "One application (FAIR scheduler)", "b") +
    B(40, 70, 140, 44, "st", ["query A", "pool: heavy"]) +
    B(210, 70, 140, 44, "st", ["query B", "pool: light"]) +
    A("ssi1", "M110 114 L110 140 L190 140 L190 150") +
    A("ssi1", "M280 114 L280 140 L200 140 L200 150") +
    B(40, 152, 310, 40, "sp", ["shared executors and driver"]) +
    T(36, 218, "+ cheap, shares idle capacity", "tS") +
    T(36, 240, "- one OOM or driver crash stops both", "tR") +
    B(390, 30, 350, 230, "box", [""], false) +
    T(406, 52, "Separate applications", "b") +
    B(410, 70, 150, 44, "st", ["query A", "own driver"]) +
    B(580, 70, 150, 44, "st", ["query B", "own driver"]) +
    A("ssi1", "M485 114 L485 150") +
    A("ssi1", "M655 114 L655 150") +
    B(410, 152, 150, 40, "sp", ["executors A"]) +
    B(580, 152, 150, 40, "sp", ["executors B"]) +
    T(406, 218, "+ failures and memory isolated", "tS") +
    T(406, 240, "- more capacity idles, more to operate", "tR")
  ) },

ssops_failure: { t: "Routing bad records inside foreachBatch", cap: "Each micro-batch is split by whether the parse failed. Bad rows keep their raw payload in a dead-letter output, good rows go to the main table. Both writes must be idempotent because the function can run again for the same batch id.",
  svg: S("ssf1", 250, "foreachBatch splits a batch into good rows and dead-letter rows",
    B(20, 70, 120, 56, "ka", ["Kafka topic", "raw value"]) +
    A("ssf1", "M140 98 L166 98") +
    B(168, 70, 150, 56, "st", ["micro-batch", "batch_id = N"]) +
    A("ssf1", "M318 98 L344 98") +
    B(346, 70, 150, 56, "sp", ["from_json", "+ _bad column"]) +
    A("ssf1", "M496 84 L560 54") +
    A("ssf1", "M496 112 L560 150") +
    B(562, 30, 178, 52, "okf", ["_bad is null", "MERGE into silver"]) +
    B(562, 128, 178, 52, "fill", ["_bad is not null", "dead-letter table"]) +
    T(20, 214, "Alert on the dead-letter rate; keep topic, partition, offset and error next to the raw value.", "sm") +
    T(20, 234, "Replay of batch N must not duplicate rows: MERGE on key or txnAppId + txnVersion.", "sm")
  ) }
});
