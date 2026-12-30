/* partition section diagrams */
Object.assign(FIGS, {
partition_read: { t: "From files to input partitions", cap: "Spark first sizes a split (at most 128 MB, smaller when there are many cores), then cuts splittable files at that size and packs small files together, charging each file a fixed 4 MB open cost. A gzip text file cannot be cut, so it becomes one partition however large it is.",
  svg: S("pr1", 330, "Files packed into input partitions",
    B(20, 14, 720, 46, "pr", ["maxSplitBytes = min(maxPartitionBytes, max(openCostInBytes, bytesPerCore))", "bytesPerCore = (total bytes + files x openCost) / default parallelism"]) +
    B(20, 90, 190, 50, "box", ["big.parquet", "300 MB, splittable"]) +
    B(20, 160, 190, 50, "box", ["20 files x 1 MB", "parquet, splittable"]) +
    B(20, 230, 190, 50, "box", ["logs.csv.gz", "300 MB, not splittable"]) +
    A("pr1", "M210 115 L310 115") +
    A("pr1", "M210 185 L310 185") +
    A("pr1", "M210 255 L310 255") +
    B(312, 90, 130, 50, "sp", ["Split at 128 MB"]) +
    B(312, 160, 130, 50, "sp", ["Pack by cost"]) +
    B(312, 230, 130, 50, "st", ["Cannot split"]) +
    A("pr1", "M442 115 L500 115") +
    A("pr1", "M442 185 L500 185") +
    A("pr1", "M442 255 L500 255") +
    B(502, 94, 70, 42, "okf", ["128 MB"], false) + B(578, 94, 70, 42, "okf", ["128 MB"], false) + B(654, 94, 86, 42, "okf", ["44 MB"], false) +
    B(502, 160, 238, 50, "okf", ["1 partition: 20 files, cost 100 MB"], false) +
    B(502, 230, 238, 50, "okf", ["1 partition: 300 MB, one task"], false) +
    T(380, 312, "Each box on the right is one task of the scan stage", "sm", "middle")
  ) },

partition_coalesce: { t: "coalesce(1) versus repartition(1) after an aggregation", cap: "coalesce merges partitions inside the previous stage, so the final aggregation runs in one task. repartition(1) adds an Exchange: the aggregation keeps its parallelism and only the output stage has one task.",
  svg: S("pc1", 300, "Stages and task counts for coalesce(1) and repartition(1)",
    T(20, 22, "df.groupBy(k).count().coalesce(1).write...", "mono") +
    B(20, 34, 220, 62, "sp", ["Stage 1: scan + partial agg", "200 tasks"]) +
    A("pc1", "M240 65 L290 65") + T(265, 56, "Exchange", "sm", "middle") +
    B(292, 34, 300, 62, "st", ["Stage 2: final agg + Coalesce 1 + write", "1 task does all of it"]) +
    T(20, 150, "df.groupBy(k).count().repartition(1).write...", "mono") +
    B(20, 162, 210, 62, "sp", ["Stage 1: scan + partial agg", "200 tasks"]) +
    A("pc1", "M230 193 L262 193") +
    B(264, 162, 190, 62, "sp", ["Stage 2: final agg", "200 tasks"]) +
    A("pc1", "M454 193 L486 193") +
    B(488, 162, 190, 62, "ka", ["Stage 3: write", "1 task, only the copy"]) +
    T(20, 262, "Both write one file. Only the second keeps the expensive work parallel.", "sm")
  ) },

partition_files: { t: "Why output file counts multiply", cap: "Each write task creates one file for every partition value it holds rows for. Eight arbitrary tasks that each see all 30 dates write up to 240 files; repartitioning by the partition column first sends each date to one task and writes 30.",
  svg: S("pf1", 320, "Write tasks by partition values, before and after repartition",
    T(20, 22, "Before: tasks hold mixed dates", "b") +
    (function(){ var s = ""; for (var r = 0; r < 4; r++) { s += T(20, 66 + r * 40, "task " + r, "sm"); for (var c = 0; c < 5; c++) { s += B(80 + c * 56, 46 + r * 40, 50, 30, "ka", ["d" + c], false); } } return s; })() +
    T(80, 218, "4 tasks x 5 dates = 20 small files", "sm") +
    T(400, 22, "After repartition(dt): each date in one task", "b") +
    (function(){ var s = ""; for (var r = 0; r < 4; r++) { s += T(400, 66 + r * 40, "task " + r, "sm"); for (var c = 0; c < 5; c++) { if (c % 4 === r || (r === 0 && c === 4)) { s += B(460 + c * 56, 46 + r * 40, 50, 30, "okf", ["d" + c], false); } } } return s; })() +
    T(460, 218, "5 dates = 5 files (task 0 writes two)", "sm") +
    B(20, 246, 720, 54, "fill", ["Files = write tasks x partition values per task. Fix it before the write, not after:", "repartition(dt), or REBALANCE(dt), or spark.sql.files.maxRecordsPerFile to cap size"])
  ) },

partition_persist: { t: "Persist, local checkpoint and reliable checkpoint", cap: "A cache keeps the full lineage and can always be recomputed. A local checkpoint stores blocks on executors and cuts the lineage. A reliable checkpoint writes files to a shared file system, cuts the lineage and survives executor loss.",
  svg: S("pp1", 330, "Where each persistence option stores data and what it does to lineage",
    B(20, 14, 226, 40, "sp", ["cache() / persist()"]) +
    B(266, 14, 226, 40, "ka", ["localCheckpoint()"]) +
    B(512, 14, 228, 40, "okf", ["checkpoint()"]) +
    B(20, 70, 226, 56, "box", ["Stored on executors", "memory, then local disk"]) +
    B(266, 70, 226, 56, "box", ["Stored on executors", "memory + disk, no replication"]) +
    B(512, 70, 228, 56, "box", ["Stored in checkpoint dir", "HDFS, S3 API, shared volume"]) +
    B(20, 142, 226, 56, "fill", ["Lineage kept", "plan still contains the source"]) +
    B(266, 142, 226, 56, "fill", ["Lineage cut", "plan starts at the stored RDD"]) +
    B(512, 142, 228, 56, "fill", ["Lineage cut", "plan starts at the stored RDD"]) +
    B(20, 214, 226, 56, "okf", ["Executor lost", "recompute from source"]) +
    B(266, 214, 226, 56, "st", ["Executor lost", "data gone, job can fail"]) +
    B(512, 214, 228, 56, "okf", ["Executor lost", "read back from files"]) +
    T(380, 304, "Checkpoint files are not deleted automatically unless cleanCheckpoints is enabled", "sm", "middle")
  ) }
});
