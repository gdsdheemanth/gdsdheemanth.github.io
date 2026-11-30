/* smallfiles section diagrams */
Object.assign(FIGS, {
smallfiles_multiply: { t: "Why a partitioned write multiplies files", cap: "Without a shuffle every task holds rows of every date, so each task opens one file per date. With repartition by the partition column each date lives in one task and gets one file. With a bounded salt each date gets a fixed handful of files.",
  svg: S("smf1", 330, "Files per partition value with and without repartition",
    T(20, 22, "Naive: 4 tasks x 3 dates = 12 files", "b") +
    (function(){ var s = ""; for (var i = 0; i < 4; i++) { s += B(20, 36 + i * 36, 70, 28, "sp", ["task " + i], false); for (var d = 0; d < 3; d++) { s += B(110 + d * 80, 36 + i * 36, 70, 28, "fill", ["d" + (d + 1) + ".parquet"], false); } } return s; })() +
    T(400, 22, "repartition(date): 3 files", "b") +
    (function(){ var s = ""; for (var d = 0; d < 3; d++) { s += B(400, 36 + d * 44, 70, 28, "sp", ["task " + d], false) + A("smf1", "M470 " + (50 + d * 44) + " L496 " + (50 + d * 44)) + B(498, 36 + d * 44, 90, 28, "okf", ["d" + (d + 1) + " 1 file"], false); } return s; })() +
    T(400, 190, "repartition(date, salt 0..2): 3 per date", "b") +
    B(400, 204, 70, 28, "sp", ["task a"], false) + B(400, 240, 70, 28, "sp", ["task b"], false) + B(400, 276, 70, 28, "sp", ["task c"], false) +
    A("smf1", "M470 218 L496 218") + A("smf1", "M470 254 L496 254") + A("smf1", "M470 290 L496 290") +
    B(498, 204, 120, 28, "okf", ["d1 part 0"], false) + B(498, 240, 120, 28, "okf", ["d1 part 1"], false) + B(498, 276, 120, 28, "okf", ["d1 part 2"], false) +
    T(630, 222, "same pattern", "sm") + T(630, 238, "for d2, d3", "sm")
  ) },

smallfiles_cost: { t: "Where the time goes when a table has many small files", cap: "Reading cost has a fixed part per file (list, open, footer, task slot) and a part that grows with bytes. For tiny files the fixed part dominates, and it is paid on the driver and on every task.",
  svg: S("smf2", 280, "Per-file fixed cost versus useful bytes",
    T(20, 22, "1,000 files of 100 KB", "b") +
    (function(){ var s = ""; for (var i = 0; i < 10; i++) { s += B(20 + i * 70, 34, 64, 22, "fill", ["list+open"], false) + B(20 + i * 70, 58, 64, 10, "okf", [""], false); } return s; })() +
    T(20, 96, "fixed cost is most of each file, repeated for every file: slow", "sm") +
    T(20, 130, "1 file of 100 MB (same bytes)", "b") +
    B(20, 142, 30, 22, "fill", ["open"], false) + B(52, 142, 660, 22, "okf", ["read useful bytes"], false) +
    T(20, 190, "Driver side", "b") +
    B(20, 200, 210, 40, "sp", ["List directories", "files, sizes (InMemoryFileIndex)"]) +
    A("smf2", "M230 220 L256 220") +
    B(258, 200, 210, 40, "sp", ["Pack into read tasks", "maxPartitionBytes, openCost"]) +
    A("smf2", "M468 220 L494 220") +
    B(496, 200, 220, 40, "sp", ["Executors open each file", "footer read per file"])
  ) },

smallfiles_fixpath: { t: "Prevent at write time, repair afterwards", cap: "Two lines of defence: shape the write so files come out right-sized, and compact whatever still lands small. Compaction in a table format is one atomic commit that readers never see half done.",
  svg: S("smf3", 300, "Write-time prevention and compaction loop",
    B(20, 40, 130, 56, "box", ["Source rows", "batch or stream"]) +
    A("smf3", "M150 68 L176 68") +
    B(178, 40, 200, 56, "sp", ["Shape the write", "repartition / REBALANCE", "maxRecordsPerFile"]) +
    A("smf3", "M378 68 L404 68") +
    B(406, 40, 150, 56, "okf", ["Table files", "mostly right-sized"]) +
    A("smf3", "M556 68 L582 68") +
    B(584, 40, 160, 56, "box", ["Readers", "plan + scan"]) +
    A("smf3", "M480 96 L480 150", "dash") +
    T(490, 128, "small files still land", "sm") +
    B(380, 152, 200, 56, "pr", ["Compaction job", "OPTIMIZE / rewrite_data_files"]) +
    A("smf3", "M380 180 L250 180") +
    B(60, 152, 190, 56, "sp", ["Atomic commit", "new files in, old files out"]) +
    A("smf3", "M155 152 L155 98", "dash") +
    T(165, 126, "metadata swap", "sm") +
    B(60, 232, 520, 40, "fill", ["Then expire old snapshots / VACUUM so the replaced files are deleted"], false)
  ) }
});
