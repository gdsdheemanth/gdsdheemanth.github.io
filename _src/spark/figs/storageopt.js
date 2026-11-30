/* storageopt section diagrams */
Object.assign(FIGS, {
storageopt_layouts: { t: "Three ways to list the files of a table", cap: "Delta replays numbered JSON commits after the latest checkpoint. Iceberg walks a tree from the catalog pointer down to manifests. Hudi reads a timeline of instants and finds files through file groups. In all three the data files are plain Parquet.",
  svg: S("sol1", 330, "Delta, Iceberg and Hudi metadata layouts",
    T(110, 20, "Delta Lake", "b tA", "middle") +
    B(20, 34, 180, 34, "sp", ["_last_checkpoint"], false) +
    A("sol1", "M110 68 L110 90") +
    B(20, 92, 180, 34, "sp", ["checkpoint .parquet"], false) +
    A("sol1", "M110 126 L110 148") +
    B(20, 150, 180, 34, "fill", ["011.json, 012.json ..."], false) +
    A("sol1", "M110 184 L110 214") +
    B(20, 216, 180, 40, "okf", ["Parquet files", "add / remove"]) +
    T(380, 20, "Apache Iceberg", "b tK", "middle") +
    B(290, 34, 180, 34, "ka", ["Catalog pointer"], false) +
    A("sol1", "M380 68 L380 90") +
    B(290, 92, 180, 34, "ka", ["metadata.json"], false) +
    A("sol1", "M380 126 L380 148") +
    B(290, 150, 180, 34, "fill", ["manifest list"], false) +
    A("sol1", "M380 184 L380 198") +
    B(290, 200, 180, 30, "fill", ["manifests + stats"], false) +
    A("sol1", "M380 230 L380 246") +
    B(290, 248, 180, 40, "okf", ["Parquet files"], true) +
    T(650, 20, "Apache Hudi", "b tS", "middle") +
    B(560, 34, 180, 34, "st", [".hoodie timeline"], false) +
    A("sol1", "M650 68 L650 90") +
    B(560, 92, 180, 34, "fill", ["instants: req/inflight/done"], false) +
    A("sol1", "M650 126 L650 148") +
    B(560, 150, 180, 34, "st", ["file groups + index"], false) +
    A("sol1", "M650 184 L650 214") +
    B(560, 216, 180, 40, "okf", ["base + log files"]) +
    T(380, 320, "Atomic step: create next version | swap pointer | complete instant", "sm", "middle")
  ) },

storageopt_commit: { t: "Two writers race to commit version 13", cap: "Both writers read version 12 and write their data files. Only one can create 013.json. The loser reads the winning commit and checks whether it touched anything it read: blind appends retry at 014, a real overlap raises a conflict error, and the data files of a failed attempt stay unreferenced until VACUUM.",
  svg: S("soc1", 300, "Optimistic concurrency commit race",
    B(20, 20, 150, 44, "sp", ["Writer A", "read v12"]) +
    B(20, 150, 150, 44, "sp", ["Writer B", "read v12"]) +
    A("soc1", "M170 42 L230 42") +
    A("soc1", "M170 172 L230 172") +
    B(232, 20, 160, 44, "fill", ["write data files", "invisible to readers"]) +
    B(232, 150, 160, 44, "fill", ["write data files", "invisible to readers"]) +
    B(430, 84, 150, 46, "pr", ["_delta_log/", "013.json: one creator"]) +
    A("soc1", "M392 42 L430 98", "acc") +
    A("soc1", "M392 172 L430 118", "dash") +
    T(300, 100, "wins", "sm tA", "end") +
    B(610, 20, 130, 44, "okf", ["A committed", "v13"]) +
    A("soc1", "M580 98 L640 66", "acc") +
    B(610, 132, 130, 40, "box", ["B sees 013.json"]) +
    A("soc1", "M580 118 L640 140", "dash") +
    A("soc1", "M675 172 L675 196") +
    B(520, 200, 220, 36, "okf", ["no overlap: retry as v14"], false) +
    B(500, 246, 240, 36, "box", ["overlap: conflict exception"], false) +
    T(40, 250, "Failed attempt: files stay orphaned", "sm") +
    T(40, 268, "until VACUUM removes them", "sm")
  ) },

storageopt_cowmor: { t: "Copy-on-write against merge-on-read", cap: "To change one row, copy-on-write rewrites the whole file and swaps it in the file list. Merge-on-read leaves the file alone, records the deleted position in a small side file and adds a tiny file for the new row; readers combine them until compaction rewrites a clean file.",
  svg: S("soc2", 290, "Copy-on-write and merge-on-read update paths",
    T(190, 20, "Copy-on-write", "b tA", "middle") +
    B(20, 34, 150, 50, "fill", ["file-1.parquet", "1M rows"]) +
    A("soc2", "M170 59 L220 59") +
    B(222, 34, 150, 50, "sp", ["file-1b.parquet", "full rewrite"]) +
    T(190, 112, "remove file-1, add file-1b", "sm", "middle") +
    T(190, 130, "write cost = whole file", "sm", "middle") +
    T(190, 148, "read cost = lowest", "sm", "middle") +
    T(570, 20, "Merge-on-read", "b tK", "middle") +
    B(420, 34, 140, 50, "fill", ["file-1.parquet", "unchanged"]) +
    B(580, 34, 160, 50, "ka", ["delete file / vector", "row 7 deleted"]) +
    B(580, 98, 160, 36, "ka", ["new-row.parquet"], false) +
    A("soc2", "M560 59 L580 59") +
    T(570, 160, "write cost = changed rows", "sm", "middle") +
    T(570, 178, "read cost = apply deletes", "sm", "middle") +
    A("soc2", "M570 188 L570 214", "dash") +
    B(420, 216, 320, 40, "okf", ["compaction: clean rewrite, delete files gone"], false) +
    B(20, 216, 352, 40, "box", ["Few big batches: CoW. Small frequent: MoR"], false)
  ) },

storageopt_skip: { t: "Data skipping: layout decides what min/max can prove", cap: "Query: customer_id = 42. When every file spans all ids, min/max cannot exclude any of them. After clustering or Z-order by customer_id each file covers a narrow range and the planner opens only the file whose range contains 42.",
  svg: S("soc3", 280, "Files read before and after clustering",
    T(190, 20, "Unclustered", "b tA", "middle") +
    (function(){ var s = ""; for (var i = 0; i < 4; i++) { s += B(20 + i * 90, 34, 80, 50, "sp", ["file " + (i + 1), "1 - 9999"]); } return s; })() +
    T(190, 112, "42 is inside every range: read 4 of 4", "sm", "middle") +
    T(570, 20, "Clustered by customer_id", "b tK", "middle") +
    B(400, 34, 80, 50, "sp", ["file 1", "1 - 2499"]) +
    B(490, 34, 80, 50, "fill", ["file 2", "2500 - 4999"]) +
    B(580, 34, 80, 50, "fill", ["file 3", "5000 - 7499"]) +
    B(670, 34, 80, 50, "fill", ["file 4", "7500 - 9999"]) +
    T(570, 112, "42 is only in file 1: read 1 of 4", "sm", "middle") +
    B(20, 150, 340, 44, "box", ["Skip a file if the value is outside min..max"], false) +
    B(400, 150, 340, 44, "box", ["Z-order, clustering, sort order narrow ranges"], false) +
    B(20, 214, 720, 40, "okf", ["Plus a Parquet bloom filter for equality on high-cardinality columns"], false)
  ) }
});
