/* statestore section diagrams */
Object.assign(FIGS, {
statestore_providers: { t: "Where a store lives: HDFS-backed versus RocksDB", cap: "Both providers write to the same checkpoint directory, but the working copy differs. The HDFS-backed provider keeps the whole partition map on the JVM heap. RocksDB keeps it in local files and off-heap memory, so the heap holds almost nothing.",
  svg: S("ssp1", 300, "HDFS-backed and RocksDB state store layouts",
    T(190, 24, "HDFS-backed provider", "b", "middle") +
    T(570, 24, "RocksDB provider", "b", "middle") +
    B(30, 40, 320, 110, "box", [""], false) + T(190, 58, "Executor JVM heap", "b", "middle") +
    B(50, 84, 280, 54, "sp", ["HashMap of rows", "one per partition, per version"]) +
    B(410, 40, 320, 40, "box", ["Executor JVM heap: almost no state"], false) +
    B(410, 90, 150, 60, "st", ["Off-heap", "memtable + cache"]) +
    B(580, 90, 150, 60, "fill", ["Local disk", "SST files"]) +
    A("ssp1", "M560 120 L578 120", "dash") +
    A("ssp1", "M190 150 L190 196") +
    A("ssp1", "M570 150 L570 196") +
    T(200, 182, "commit: delta file", "sm") +
    T(580, 182, "commit: changelog file", "sm") +
    B(30, 198, 700, 50, "okf", ["Checkpoint directory  state/operator/partition/", "N.delta  N.snapshot   |   N.changelog  snapshot zip"]) +
    T(380, 276, "Same layout for the reader: spark.read.format(\"statestore\")", "sm", "middle"))
},
statestore_timeline: { t: "Versions, snapshots and recovery", cap: "Each batch commits a small delta or changelog. A background maintenance task folds them into a snapshot and deletes versions older than the retained window. Recovery loads the newest snapshot at or before the needed version and replays only the files after it.",
  svg: S("sst1", 320, "State versions with snapshot and replay on recovery",
    A("sst1", "M20 120 L740 120", "ln") +
    (function(){ var s = ""; for (var i = 1; i <= 12; i++) { var x = 40 + (i - 1) * 56; s += B(x, 92, 46, 28, i === 10 ? "sp" : "fill", ["v" + i], false); } return s; })() +
    B(40 + 3 * 56 - 6, 150, 58, 30, "okf", ["snap"], false) +
    A("sst1", "M" + (40 + 3 * 56 + 23) + " 120 L" + (40 + 3 * 56 + 23) + " 150", "dash") +
    B(40 + 9 * 56 - 6, 150, 58, 30, "okf", ["snap"], false) +
    A("sst1", "M" + (40 + 9 * 56 + 23) + " 120 L" + (40 + 9 * 56 + 23) + " 150", "dash") +
    T(60, 80, "delta or changelog per batch", "sm") +
    T(300, 200, "maintenance writes snapshots every few versions", "sm") +
    B(40, 226, 224, 34, "box", ["old: removed by maintenance"], false) +
    B(400, 214, 330, 34, "sp", ["recovery of v11: load snap v10, replay v11"], false) +
    A("sst1", "M" + (40 + 9 * 56 + 23) + " 214 L" + (40 + 9 * 56 + 23) + " 182", "acc") +
    T(380, 290, "Without a recent snapshot, recovery would replay every file since the last one", "sm", "middle"))
},
statestore_maint: { t: "The maintenance loop on each executor", cap: "A background thread pool visits every store the executor has loaded. It uploads a snapshot when one is due or lagging, deletes versions that fell out of the retained window, and the lag is reported to the driver coordinator and in the batch metrics.",
  svg: S("ssm1", 250, "State store maintenance loop",
    B(20, 40, 150, 56, "sp", ["Maintenance timer", "every 60 s"]) +
    A("ssm1", "M170 68 L198 68") +
    B(200, 40, 160, 56, "box", ["For each store", "2 threads by default"]) +
    A("ssm1", "M360 68 L388 68") +
    B(390, 20, 170, 40, "fill", ["Snapshot due?", "or lagging"]) +
    B(390, 76, 170, 40, "fill", ["Old versions?", "past retention"]) +
    A("ssm1", "M560 40 L598 40") +
    A("ssm1", "M560 96 L598 96") +
    B(600, 20, 140, 40, "okf", ["Upload snapshot"], false) +
    B(600, 76, 140, 40, "okf", ["Delete old files"], false) +
    A("ssm1", "M670 60 L670 138", "dash") +
    B(390, 140, 350, 44, "st", ["Report snapshot lag to coordinator", "forced upload when it falls behind"]) +
    B(20, 140, 340, 44, "box", ["Metric: SnapshotLastUploaded.partition_N", "forceSnapshotCount in lastProgress"]) +
    A("ssm1", "M390 162 L362 162", "dash") +
    T(380, 220, "Reads and commits keep going while maintenance runs", "sm", "middle"))
}
});
