/* resilience section diagrams */
Object.assign(FIGS, {
resilience_overwrite: { t: "Append, static overwrite and dynamic overwrite", cap: "The same re-run of day 13 against a table holding days 12 and 13. Append duplicates day 13. Static overwrite deletes every partition first, so day 12 is lost. Dynamic overwrite replaces only the partitions present in the new data.",
  svg: S("rso1", 262, "Three write modes on a partitioned table",
    T(20, 22, "Before the re-run: day 12, day 13", "b") +
    B(20, 34, 100, 34, "okf", ["day=12"], false) + B(130, 34, 100, 34, "okf", ["day=13"], false) +
    B(20, 90, 220, 48, "box", ["append", "re-run adds a second copy"]) +
    B(20, 100 + 48, 100, 34, "okf", ["day=12"], false) + B(130, 148, 50, 34, "ka", ["13a"], false) + B(190, 148, 50, 34, "st", ["13b"], false) +
    T(130, 205, "13a + 13b: duplicates", "sm", "middle") +
    B(270, 90, 220, 48, "box", ["static overwrite", "deletes all partitions first"]) +
    B(270, 148, 100, 34, "fill", ["day=12 gone"], false) + B(380, 148, 110, 34, "okf", ["day=13 new"], false) +
    T(380, 205, "history lost", "sm", "middle") +
    B(520, 90, 220, 48, "sp", ["dynamic overwrite", "replaces only day=13"]) +
    B(520, 148, 100, 34, "okf", ["day=12 kept"], false) + B(630, 148, 110, 34, "okf", ["day=13 new"], false) +
    T(630, 205, "same state every run", "sm", "middle") +
    A("rso1", "M130 68 L130 88", "dash") + A("rso1", "M380 68 L380 88", "dash") + A("rso1", "M630 68 L630 88", "dash") +
    T(380, 250, "partitionOverwriteMode = dynamic is a session setting; the default is static", "sm", "middle")
  ) },

resilience_gate: { t: "Write, check, then publish", cap: "The job writes to a staging location nobody reads. Quality checks run on the staged data. Only a passing run is published, by an atomic table commit or a partition swap. A failing run leaves production untouched and raises an alert.",
  svg: S("rsg1", 250, "Quality gate between staging and publication",
    B(20, 70, 130, 54, "box", ["Transform", "build the day"]) +
    A("rsg1", "M150 97 L190 97") +
    B(192, 70, 150, 54, "fill", ["Staging", "unreadable by users"]) +
    A("rsg1", "M342 97 L382 97") +
    B(384, 62, 160, 70, "pr", ["Gate", "rows, nulls, dupes", "schema, freshness"]) +
    A("rsg1", "M544 80 L596 56") + T(560, 60, "pass", "sm") +
    B(598, 30, 142, 54, "okf", ["Publish", "atomic commit"]) +
    A("rsg1", "M544 116 L596 150", "dash") + T(556, 152, "fail", "sm") +
    B(598, 124, 142, 54, "st", ["Stop and alert", "prod unchanged"]) +
    T(20, 190, "Quarantine variant: bad rows go to a side table, good rows continue", "sm") +
    T(20, 214, "Checks should read counts that were already computed (metrics), not re-scan the output", "sm")
  ) },

resilience_backfill: { t: "Daily run, trailing window and backfill", cap: "Every job takes a date range as a parameter. The daily run rebuilds a trailing window so late records are absorbed. A backfill is the same job called for a historical range, one partition per task instance.",
  svg: S("rsb1", 270, "Daily run with trailing window and backfill",
    T(20, 24, "event date", "b") +
    (function(){ var s = ""; for (var i = 0; i < 10; i++) { s += B(110 + i * 62, 8, 56, 26, i >= 7 ? "sp" : "okf", ["d" + (i + 1)], false); } return s; })() +
    B(110 + 7 * 62, 44, 3 * 62 - 6, 30, "box", ["trailing window: re-run d8..d10"], false) +
    T(20, 64, "daily run", "b") +
    T(20, 124, "backfill", "b") +
    B(110, 100, 3 * 62 - 6, 36, "ka", ["d1..d3"], false) + B(110 + 3 * 62, 100, 3 * 62 - 6, 36, "ka", ["d4..d6"], false) +
    T(500, 122, "one task instance per day, in parallel", "sm") +
    B(20, 168, 220, 70, "box", ["Late record, event d9", "arrives on d11"]) +
    A("rsb1", "M240 203 L300 203") +
    B(302, 168, 220, 70, "fill", ["Trailing window of 3 days", "d9 is rebuilt on d11"]) +
    A("rsb1", "M522 203 L560 203") +
    B(562, 168, 178, 70, "pr", ["Later than window", "route to correction", "or open a backfill"])
  ) },

resilience_layers: { t: "Who retries what", cap: "Each layer retries at its own grain and assumes the layer below has already given up. Safe retries need deterministic tasks at the bottom and idempotent outputs at the top.",
  svg: S("rsl1", 290, "Retry layers from task to pipeline",
    B(20, 14, 720, 56, "pr", ["Orchestrator: whole run (needs idempotent output)", "retries, retry_delay, backoff, timeout, alert after the last attempt"]) +
    B(60, 82, 640, 56, "sp", ["Spark stage (needs deterministic stages)", "fetch failure: re-run lost map outputs, spark.stage.maxConsecutiveAttempts"]) +
    B(100, 150, 560, 56, "box", ["Spark task attempt", "spark.task.maxFailures, optional speculation and exclusion"]) +
    B(140, 218, 480, 56, "okf", ["Output commit", "attempt directory, task commit, job commit, table commit"])
  ) }
});
