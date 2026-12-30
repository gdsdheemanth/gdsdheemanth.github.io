/* io section diagrams */
Object.assign(FIGS, {
io_skip: { t: "What a filtered Parquet read skips, layer by layer", cap: "Each layer removes work before the next one starts: directories by partition values, row groups by footer min/max, pages and blocks by page indexes and bloom filters, and finally only the requested columns are decoded. Statistics skip data only when values are clustered, as in this table sorted by order_id.",
  svg: S("io1", 300, "Layers of skipping in a Parquet read",
    B(15, 16, 160, 50, "pr", ["1. Partition pruning", "directory names"]) +
    A("io1", "M175 41 L203 41") +
    B(205, 16, 160, 50, "sp", ["2. Footer statistics", "min / max per chunk"]) +
    A("io1", "M365 41 L393 41") +
    B(395, 16, 160, 50, "sp", ["3. Page index, bloom", "pages inside a group"]) +
    A("io1", "M555 41 L583 41") +
    B(585, 16, 160, 50, "okf", ["4. Decode batches", "needed columns only"]) +
    T(95, 86, "no listing, no open", "sm", "middle") +
    T(285, 86, "footer read once per file", "sm", "middle") +
    T(475, 86, "only if writer made them", "sm", "middle") +
    T(665, 86, "4096 rows per batch", "sm", "middle") +
    T(20, 126, "WHERE order_id = 1500000, one file, six row groups (stats of column order_id):", "b") +
    B(20, 142, 112, 54, "fill", ["Row group 0", "0 - 300k"]) +
    B(140, 142, 112, 54, "fill", ["Row group 1", "300k - 600k"]) +
    B(260, 142, 112, 54, "fill", ["Row group 2", "600k - 900k"]) +
    B(380, 142, 112, 54, "fill", ["Row group 3", "900k - 1.2M"]) +
    B(500, 142, 112, 54, "okf", ["Row group 4", "1.2M - 1.5M"]) +
    B(620, 142, 112, 54, "fill", ["Row group 5", "1.51M - 1.8M"]) +
    T(260, 218, "skipped: 1,500,000 is outside min/max", "sm", "middle") +
    A("io1", "M556 198 L556 236", "acc") +
    T(566, 232, "read this one", "sm") +
    T(676, 218, "skipped by stats or pages", "sm", "middle") +
    B(20, 244, 720, 40, "box", ["Unsorted data: every row group spans 0 - 1.8M, nothing can be skipped"], false)
  ) },

io_files: { t: "Why a partitioned write creates so many files", cap: "Each write task creates one file for every partition value it holds. With four tasks that each hold rows of all five days, you get 20 files. Repartitioning by the partition column first sends each day to one task and gives 5 files. Real jobs have hundreds of tasks and hundreds of days.",
  svg: S("io2", 290, "Write tasks by partition values, before and after repartition",
    T(200, 28, "df.write.partitionBy(day)", "b", "middle") +
    T(570, 28, "df.repartition(day).write.partitionBy(day)", "b", "middle") +
    (function(){ var s = ""; for (var g = 0; g < 2; g++) { var x0 = g ? 440 : 70;
        for (var c = 0; c < 5; c++) { s += T(x0 + c * 56 + 25, 54, "day " + (c + 1), "sm", "middle"); }
        for (var r = 0; r < 4; r++) {
          s += T(x0 - 8, 86 + r * 40, "task " + (r + 1), "sm", "end");
          for (var c2 = 0; c2 < 5; c2++) {
            var has = g === 0 || (c2 % 4) === r || (c2 === 4 && r === 0);
            s += B(x0 + c2 * 56, 66 + r * 40, 50, 30, has ? "sp" : "fill", [has ? "file" : "-"], false);
          }
        } }
      return s; })() +
    T(200, 252, "4 tasks x 5 days = 20 small files", "b", "middle") +
    T(570, 252, "one task per day = 5 files", "b", "middle") +
    A("io2", "M350 130 L398 130", "acc")
  ) },

io_jdbc: { t: "A partitioned JDBC read", cap: "Spark turns partitionColumn, the bounds and numPartitions into numPartitions range queries, one task and one database connection each. The bounds only set the stride: the first and last ranges are open-ended, so rows outside the bounds are still read.",
  svg: S("io3", 290, "JDBC read split into range queries",
    B(15, 100, 200, 70, "pr", ["Driver", "orders, order_id", "bounds 1..50M, 4 parts"]) +
    A("io3", "M215 120 L283 52") + A("io3", "M215 130 L283 112") + A("io3", "M215 142 L283 174") + A("io3", "M215 152 L283 234") +
    B(285, 24, 190, 56, "sp", ["Task 0, connection 1", "order_id < 12.5M"]) +
    B(285, 86, 190, 56, "sp", ["Task 1, connection 2", "12.5M to 25M"]) +
    B(285, 148, 190, 56, "sp", ["Task 2, connection 3", "25M to 37.5M"]) +
    B(285, 210, 190, 56, "sp", ["Task 3, connection 4", "order_id >= 37.5M"]) +
    A("io3", "M475 52 L548 120") + A("io3", "M475 114 L548 130") + A("io3", "M475 176 L548 148") + A("io3", "M475 238 L548 158") +
    B(550, 90, 190, 90, "ka", ["Database", "4 concurrent queries", "pushed filters in WHERE"]) +
    T(645, 204, "more partitions = more load", "sm", "middle") +
    T(645, 220, "on the database", "sm", "middle")
  ) },

io_dsv2: { t: "The DataSource V2 read path", cap: "At planning time the driver walks from the provider to a Scan and asks it for input partitions, offering filters and a column list on the way. Each partition is then read on an executor by a PartitionReader. Spark keeps a Filter above the scan for anything the source says it cannot fully apply.",
  svg: S("io4", 290, "DataSource V2 read path from TableProvider to PartitionReader",
    T(20, 22, "Driver, at planning time", "b") +
    B(15, 34, 138, 56, "pr", ["TableProvider", "getTable"]) +
    A("io4", "M153 62 L170 62") +
    B(172, 34, 138, 56, "pr", ["Table", "newScanBuilder"]) +
    A("io4", "M310 62 L327 62") +
    B(329, 34, 138, 56, "sp", ["ScanBuilder", "pushFilters, prune"]) +
    A("io4", "M467 62 L484 62") +
    B(486, 34, 120, 56, "pr", ["Scan", "toBatch"]) +
    A("io4", "M606 62 L623 62") +
    B(625, 34, 120, 56, "pr", ["Batch", "planInputPartitions"]) +
    A("io4", "M685 90 L685 148", "dash") +
    T(675, 124, "partitions + factory", "sm", "end") +
    T(20, 158, "Executors, one task per input partition", "b") +
    B(15, 170, 150, 56, "okf", ["InputPartition", "file range, key range"]) +
    A("io4", "M165 198 L202 198") +
    B(204, 170, 170, 56, "okf", ["PartitionReaderFactory", "createReader"]) +
    A("io4", "M374 198 L411 198") +
    B(413, 170, 150, 56, "okf", ["PartitionReader", "next / get"]) +
    A("io4", "M563 198 L600 198") +
    B(602, 170, 143, 56, "box", ["InternalRow", "or ColumnarBatch"]) +
    B(329, 238, 300, 40, "fill", ["Residual Filter stays above the scan"], false) +
    A("io4", "M398 90 L398 236", "dash")
  ) }
});
