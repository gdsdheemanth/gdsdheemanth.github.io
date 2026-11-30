/* incidents section diagrams */
Object.assign(FIGS, {
incidents_triage: { t: "Triage: which shape is the incident?", cap: "Classify the incident into slow, dead, wrong or costly in the first minute. The shape tells you which evidence to open first, and in every case compare with a last good run.",
  svg: S("inc1", 300, "Incident triage by shape",
    B(280, 14, 200, 44, "pr", ["Incident reported", "compare with a good run"]) +
    A("inc1", "M330 58 L110 100", "dash") + A("inc1", "M360 58 L290 100", "dash") + A("inc1", "M400 58 L470 100", "dash") + A("inc1", "M430 58 L650 100", "dash") +
    B(20, 102, 180, 44, "sp", ["Slow", "finishes late"]) +
    B(210, 102, 160, 44, "st", ["Dead", "fails or hangs"]) +
    B(380, 102, 180, 44, "ka", ["Wrong", "succeeds, bad data"]) +
    B(570, 102, 170, 44, "box", ["Costly", "on time, higher bill"]) +
    A("inc1", "M110 146 L110 174") + A("inc1", "M290 146 L290 174") + A("inc1", "M470 146 L470 174") + A("inc1", "M655 146 L655 174") +
    B(20, 176, 180, 60, "fill", ["Stages tab", "task quantiles, SQL plan"]) +
    B(210, 176, 160, 60, "fill", ["Logs, exit codes", "thread dump"]) +
    B(380, 176, 180, 60, "fill", ["Row counts per step", "keys, determinism"]) +
    B(570, 176, 170, 60, "fill", ["Utilisation", "spill, executor shape"]) +
    T(380, 266, "then: fix now (smallest reversible change), prevent (structure plus alert)", "sm", "middle")
  ) },

incidents_slow: { t: "Slow job: reading the evidence", cap: "Same code, slower run. Check in order: did the plan change, did input grow, is one task the long pole, did the cluster change. Each branch names the fix.",
  svg: S("inc2", 320, "Decision path for a slow job",
    B(270, 12, 220, 44, "pr", ["Which stage grew?", "diff good and bad run"]) +
    A("inc2", "M380 56 L380 82") +
    B(250, 84, 260, 44, "sp", ["SQL tab: plan changed?", "join strategy, extra Exchange"]) +
    A("inc2", "M250 106 L130 106 L130 150") + T(190, 98, "yes", "sm", "middle") +
    B(20, 152, 220, 52, "okf", ["Broadcast flipped to", "sort-merge: hint or stats"]) +
    A("inc2", "M380 128 L380 150") + T(396, 144, "no", "sm") +
    B(270, 152, 220, 44, "sp", ["Input bytes grew?", "task count changed?"]) +
    A("inc2", "M490 178 L518 178") + T(504, 170, "yes", "sm", "middle") +
    B(520, 152, 220, 52, "okf", ["Partitions too big or", "small files: tune, compact"]) +
    A("inc2", "M380 196 L380 224") + T(396, 214, "no", "sm") +
    B(130, 226, 220, 44, "sp", ["Max task much above", "median? skew"]) +
    B(410, 226, 220, 44, "sp", ["Scheduler delay, GC,", "fetch wait: cluster"]) +
    A("inc2", "M380 196 L240 226", "dash") + A("inc2", "M380 196 L520 226", "dash") +
    B(130, 280, 220, 32, "okf", ["AQE skew, broadcast, salt"], false) +
    B(410, 280, 220, 32, "okf", ["executors, disks, neighbours"], false) +
    A("inc2", "M240 270 L240 280") + A("inc2", "M520 270 L520 280")
  ) },

incidents_stream: { t: "Streaming lag and Kafka retention", cap: "A query falls behind when processed rate stays below input rate. If lag grows past topic retention, the oldest unread offsets are deleted and the checkpoint points at data that no longer exists.",
  svg: S("inc3", 290, "Kafka log with retention and consumer position",
    T(20, 30, "Kafka partition log (offsets grow to the right)", "b") +
    B(20, 44, 130, 48, "fill", ["deleted by", "retention"]) +
    B(150, 44, 380, 48, "box", ["retained log"]) +
    B(530, 44, 210, 48, "sp", ["new records"]) +
    A("inc3", "M85 150 L85 94", "dash") +
    T(20, 172, "checkpoint offset", "sm") + T(20, 188, "(query was down)", "sm") +
    A("inc3", "M300 150 L300 94") + T(300, 172, "earliest available offset", "sm", "middle") +
    A("inc3", "M630 150 L630 94") + T(630, 172, "latest offset", "sm", "middle") +
    T(20, 220, "Checkpoint offset below earliest: failOnDataLoss error. Backfill, or accept the gap.", "sm") +
    B(20, 236, 220, 40, "okf", ["input rate > processed rate"], false) +
    A("inc3", "M240 256 L290 256") +
    B(292, 236, 220, 40, "okf", ["lag grows: alert early"], false) +
    A("inc3", "M512 256 L560 256") +
    B(562, 236, 178, 40, "okf", ["lag nears retention"], false)
  ) }
});
