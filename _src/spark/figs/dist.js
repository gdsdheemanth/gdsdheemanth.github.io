/* dist section diagrams */
Object.assign(FIGS, {
dist_mr: { t: "MapReduce chains versus one Spark DAG", cap: "Top: every MapReduce job ends by writing its output to replicated HDFS, and the next job reads it back. Bottom: Spark plans the whole graph, runs narrow steps together in memory and touches storage only at the start, at the end and at shuffles.",
  svg: S("dmr1", 300, "MapReduce disk round trips compared with a Spark pipeline",
    T(20, 22, "Hadoop MapReduce: 3 jobs, 4 trips through HDFS", "b") +
    B(20, 36, 110, 44, "fill", ["HDFS input"]) +
    A("dmr1", "M130 58 L158 58") +
    B(160, 36, 110, 44, "box", ["Job 1", "map + reduce"]) +
    A("dmr1", "M270 58 L298 58") +
    B(300, 36, 100, 44, "fill", ["HDFS x3"]) +
    A("dmr1", "M400 58 L428 58") +
    B(430, 36, 100, 44, "box", ["Job 2", "map + reduce"]) +
    A("dmr1", "M530 58 L558 58") +
    B(560, 36, 90, 44, "fill", ["HDFS x3"]) +
    A("dmr1", "M650 58 L668 58") +
    B(670, 36, 70, 44, "box", ["Job 3"]) +
    T(20, 108, "Each arrow into HDFS is a write of every replica plus a read back: the slow part for iterative work", "sm") +
    T(20, 150, "Spark: one plan, one DAG", "b") +
    B(20, 164, 110, 44, "fill", ["Storage input"]) +
    A("dmr1", "M130 186 L158 186") +
    B(160, 164, 250, 44, "sp", ["Stage 1: read, filter, map", "pipelined in memory"]) +
    A("dmr1", "M410 186 L438 186", "acc") +
    B(440, 164, 150, 44, "sp", ["Stage 2", "after the shuffle"]) +
    A("dmr1", "M590 186 L618 186") +
    B(620, 164, 120, 44, "fill", ["Storage output"]) +
    T(425, 232, "shuffle: local disk files plus network", "sm", "middle") +
    T(20, 262, "Lost partition? Re-run only the narrow steps that built it (lineage), no replicated copy needed.", "sm") +
    T(20, 282, "Spark still writes shuffle files to local disk; the saving is that nothing between stages goes to replicated storage.", "sm")
  ) },

dist_hdfs: { t: "HDFS: blocks, replicas and the NameNode", cap: "A file is cut into 128 MB blocks. The NameNode keeps only metadata (which blocks make up a file, which DataNodes hold each replica) in memory. With three replicas and rack awareness, one copy is on the writer's node and two are on another rack. A scheduler uses the replica list to place tasks next to their data.",
  svg: S("dhd1", 310, "HDFS NameNode and DataNode replica placement",
    B(250, 14, 260, 54, "pr", ["NameNode (metadata in RAM)", "file -> blocks -> DataNodes"]) +
    T(20, 30, "report.parquet", "mono") +
    T(20, 46, "= blk_1, blk_2, blk_3", "sm") +
    B(20, 110, 330, 140, "fill", [""]) +
    T(34, 130, "Rack 1", "b") +
    B(34, 140, 96, 50, "box", ["DataNode A", "blk_1  blk_3"]) +
    B(140, 140, 96, 50, "box", ["DataNode B", "blk_2"]) +
    B(246, 140, 96, 50, "box", ["DataNode C", "(no blocks)"]) +
    B(410, 110, 330, 140, "fill", [""]) +
    T(424, 130, "Rack 2", "b") +
    B(424, 140, 96, 50, "box", ["DataNode D", "blk_1  blk_2"]) +
    B(530, 140, 96, 50, "box", ["DataNode E", "blk_1  blk_3"]) +
    B(636, 140, 96, 50, "box", ["DataNode F", "blk_2  blk_3"]) +
    A("dhd1", "M380 68 L200 108", "dash") +
    A("dhd1", "M380 68 L560 108", "dash") +
    T(380, 100, "heartbeats + block reports", "sm", "middle") +
    T(20, 274, "Replica rule: first copy on the writer's node, second on another rack, third on a different node of that rack.", "sm") +
    T(20, 294, "Lose a node or a whole rack: the NameNode notices missed heartbeats and re-replicates the blocks that fell below 3.", "sm")
  ) },

dist_ring: { t: "Modulo hashing versus consistent hashing", cap: "With hash(key) mod n, going from 4 to 5 partitions changes the owner of about 4 keys in 5. On a hash ring each node owns the arc up to its position, so a new node takes keys only from its clockwise neighbour: about 1/n of the data moves.",
  svg: S("drg1", 300, "Key movement under modulo and consistent hashing",
    T(20, 22, "hash(key) mod n, n goes 4 to 5", "b") +
    B(20, 36, 330, 36, "fill", ["keys 0..19, owner = key mod 4"]) +
    (function(){ var s = ""; for (var i = 0; i < 20; i++) { s += B(20 + i * 16.5, 82, 15, 26, (i % 4 === i % 5) ? "okf" : "ka", [""], false); } return s; })() +
    T(20, 128, "Green = same owner after n=5, red = moved", "sm") +
    T(20, 146, "Only 4 of 20 keys stay (16 move); on a big", "sm") +
    T(20, 162, "key space the staying share tends to 1/5.", "sm") +
    T(20, 190, "Kafka: partitioner is murmur2(key) mod p,", "sm") +
    T(20, 206, "so adding partitions moves keys and breaks", "sm") +
    T(20, 222, "per-key ordering across the change.", "sm") +
    T(400, 22, "Consistent hashing: add node D", "b") +
    '<circle cx="560" cy="150" r="82" class="box"/>' +
    B(536, 56, 48, 26, "sp", ["A"], true) +
    B(626, 132, 48, 26, "sp", ["B"], true) +
    B(536, 218, 48, 26, "sp", ["C"], true) +
    B(446, 132, 48, 26, "okf", ["D new"], true) +
    T(560, 118, "key range A..B", "sm", "middle") +
    T(560, 186, "C..A, now split by D", "sm", "middle") +
    T(560, 288, "D takes part of one neighbour's arc only", "sm", "middle")
  ) },

dist_skew: { t: "Skew and salting", cap: "A hot key holding most of the rows to one reduce task, which sets the stage time. Salting appends a random suffix so the hot key splits across several tasks; a second small aggregation then merges the partial results. Broadcast joins avoid moving the large side at all.",
  svg: S("dsk1", 312, "Hot key on one partition and the salted version",
    T(20, 22, "Before: hash(key) puts the hot key on one task", "b") +
    B(20, 36, 170, 36, "sp", ["Task 0: other keys 12%"]) +
    B(20, 78, 170, 36, "ka", ["Task 1: key 'US' 58%"]) +
    B(20, 120, 170, 36, "sp", ["Task 2: other keys 15%"]) +
    B(20, 162, 170, 36, "sp", ["Task 3: other keys 15%"]) +
    T(210, 100, "stage waits for task 1", "sm") +
    T(20, 228, "Adding executors adds idle cores, not speed.", "sm") +
    T(400, 22, "After: group by (key, salt), then by key", "b") +
    B(400, 36, 170, 36, "sp", ["Task 0: 'US#0' + others"]) +
    B(400, 78, 170, 36, "okf", ["Task 1: 'US#1' 15%"]) +
    B(400, 120, 170, 36, "okf", ["Task 2: 'US#2' 15%"]) +
    B(400, 162, 170, 36, "okf", ["Task 3: 'US#3' 15%"]) +
    A("dsk1", "M572 98 L640 98 L640 210", "acc") +
    B(590, 212, 150, 40, "pr", ["Merge partials", "tiny, per key"]) +
    T(400, 228, "Salt count is a trade-off: more splits,", "sm") +
    T(400, 244, "more partial rows to merge.", "sm") +
    T(20, 280, "Measured locally: repartition by a 40%-hot key gave 12000 / 58000 / 15000 / 15000 rows;", "sm") + T(20, 296, "salting with 8 buckets gave 20402 / 34919 / 24057 / 20622.", "sm")
  ) }
});
