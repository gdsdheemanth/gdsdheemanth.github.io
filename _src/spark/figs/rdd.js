/* rdd section diagrams */
Object.assign(FIGS, {
rdd_lineage: { t: "Lineage: how one lost partition is rebuilt", cap: "Each RDD records only its parents and the function applied. When the executor holding partition 2 of the filtered RDD dies, Spark replays the chain for that one partition (re-read split 2, then filter). The other partitions are untouched. The shuffle into reduceByKey is the stage boundary.",
  svg: S("rdl1", 330, "Lineage of an RDD with one lost partition recomputed",
    T(20, 22, "Stage 1: narrow steps, pipelined in one task per partition", "b tA") +
    T(530, 22, "Stage 2", "b tS") +
    B(20, 40, 150, 28, "fill", ["textFile (HadoopRDD)"], false) +
    B(230, 40, 120, 28, "fill", ["filter"], false) +
    B(410, 40, 120, 28, "fill", ["map to (k, 1)"], false) +
    (function(){ var s = "", i; for (i = 0; i < 3; i++) { var y = 84 + i * 50;
      s += B(40, y, 110, 34, "box", ["split " + i], false) + B(235, y, 110, 34, i === 2 ? "st" : "box", [i === 2 ? "P2 lost" : "P" + i], false) + B(415, y, 110, 34, "box", ["P" + i], false) +
        A("rdl1", "M150 " + (y + 17) + " L233 " + (y + 17)) + A("rdl1", "M345 " + (y + 17) + " L413 " + (y + 17)); }
      return s; })() +
    (function(){ var s = "", i, j; for (i = 0; i < 3; i++) { for (j = 0; j < 2; j++) { s += A("rdl1", "M525 " + (101 + i * 50) + " L628 " + (111 + j * 80), "dash"); } } return s; })() +
    B(630, 94, 110, 34, "pr", ["R0"], false) + B(630, 174, 110, 34, "pr", ["R1"], false) +
    T(570, 232, "shuffle: all-to-all", "sm", "middle") +
    A("rdl1", "M150 201 L233 201", "acc") +
    B(40, 258, 480, 44, "sp", ["Recovery: read split 2 again, re-apply filter", "only the lost partition, nothing replicated"]) +
    A("rdl1", "M290 258 L290 220", "acc") +
    T(630, 262, "reduceByKey", "b tS") + T(630, 280, "ShuffledRDD + combine", "sm")
  ) },

rdd_aggregate: { t: "groupByKey vs reduceByKey vs aggregateByKey", cap: "groupByKey sends every record over the network and builds the value list on the reducer. reduceByKey merges values inside each map partition first, so one partial result per key per partition crosses the wire. aggregateByKey does the same with a different accumulator type, here (sum, count) for an average.",
  svg: S("rda1", 360, "Map-side combine compared with plain grouping",
    T(20, 22, "groupByKey: 6 records shuffled", "b tK") +
    B(20, 34, 150, 44, "box", ["map task 0", "a1 a1 b1"]) + B(20, 88, 150, 44, "box", ["map task 1", "a1 b1 a1"]) +
    A("rda1", "M170 56 L330 56") + A("rda1", "M170 110 L330 110") +
    B(330, 34, 190, 98, "box", ["reduce task", "a: [1,1,1,1]  b: [1,1]", "whole list in memory"]) +
    A("rda1", "M520 83 L600 83") + B(600, 58, 140, 50, "fill", ["(a,4) (b,2)", "after sum"]) +
    T(20, 168, "reduceByKey: 4 records shuffled (one per key per partition)", "b tA") +
    B(20, 180, 150, 44, "sp", ["map task 0", "a1 a1 b1 -> a2 b1"]) + B(20, 234, 150, 44, "sp", ["map task 1", "a1 b1 a1 -> a2 b1"]) +
    A("rda1", "M170 202 L330 202") + A("rda1", "M170 256 L330 256") +
    B(330, 180, 190, 98, "sp", ["reduce task", "merge a2 + a2 = a4", "merge b1 + b1 = b2"]) +
    A("rda1", "M520 229 L600 229") + B(600, 204, 140, 50, "fill", ["(a,4) (b,2)", "no list ever built"]) +
    T(20, 306, "aggregateByKey(zero, seqOp, combOp): accumulator type differs from value type", "b tS") +
    B(20, 318, 260, 34, "box", ["seqOp in partition: (s, c) + v"], false) +
    A("rda1", "M280 335 L320 335") +
    B(320, 318, 200, 34, "box", ["combOp: add the pairs"], false) +
    A("rda1", "M520 335 L560 335") + B(560, 318, 180, 34, "fill", ["mapValues(s / c)"], false)
  ) },

rdd_broadcast: { t: "Closure shipping vs torrent broadcast", cap: "A value captured in a closure travels inside the serialized task, once per task. A broadcast value is cut into blocks (spark.broadcast.blockSize, 4m), stored in the driver's block manager, and each executor fetches blocks from the driver or from peers that already have them, then keeps one copy for all its tasks.",
  svg: S("rdb1", 330, "Closure copies per task compared with a broadcast fetched in blocks",
    T(20, 22, "Captured in the closure: one copy per task", "b tK") +
    B(20, 36, 110, 40, "pr", ["Driver", "100 MB value"]) +
    B(300, 36, 200, 30, "box", ["Executor 1: task a, task b"], false) +
    B(300, 76, 200, 30, "box", ["Executor 2: task c, task d"], false) +
    A("rdb1", "M130 48 L298 48") + A("rdb1", "M130 56 L298 90") +
    T(520, 56, "4 tasks = 4 x 100 MB sent", "sm") +
    T(520, 74, "large tasks log a size warning", "sm") + T(520, 90, "(over about 1000 KiB)", "sm") +
    T(20, 142, "Broadcast: blocks fetched peer to peer, one copy per executor", "b tA") +
    B(20, 160, 110, 70, "pr", ["Driver", "blocks b0 b1 b2", "b3 ... (4 MB)"]) +
    B(300, 160, 120, 40, "sp", ["Executor 1", "has b0 b2"]) +
    B(300, 214, 120, 40, "sp", ["Executor 2", "has b1 b3"]) +
    B(560, 160, 120, 40, "sp", ["Executor 3", "fetching ..."]) +
    A("rdb1", "M130 175 L298 175") + A("rdb1", "M130 215 L298 232") +
    A("rdb1", "M420 175 L558 175", "acc") + A("rdb1", "M420 232 L558 195", "acc") +
    T(440, 156, "peer fetch", "sm") +
    B(20, 268, 720, 40, "fill", ["Each executor assembles the blocks once, on first bc.value, then every task on it reads the same object"], false)
  ) },

rdd_persist: { t: "cache, checkpoint and localCheckpoint compared", cap: "cache keeps the blocks on executors and also keeps the lineage, so a lost block is recomputed. checkpoint writes the partitions to reliable storage and replaces the lineage with a read of those files. localCheckpoint truncates the lineage too but stores the data only on executor disks.",
  svg: S("rdp1", 320, "Where cached and checkpointed data live and what happens to lineage",
    B(20, 20, 220, 36, "pr", ["rdd.cache()"], true) +
    B(270, 20, 220, 36, "sp", ["rdd.checkpoint()"], true) +
    B(520, 20, 220, 36, "st", ["rdd.localCheckpoint()"], true) +
    B(20, 76, 220, 52, "box", ["Executor memory or disk", "storage level you choose"]) +
    B(270, 76, 220, 52, "box", ["Reliable directory", "HDFS or S3-compatible"]) +
    B(520, 76, 220, 52, "box", ["Executor local disk", "plus memory, no replica"]) +
    B(20, 148, 220, 52, "fill", ["Lineage kept", "lost block: recompute"]) +
    B(270, 148, 220, 52, "fill", ["Lineage cut", "reads ReliableCheckpointRDD"]) +
    B(520, 148, 220, 52, "fill", ["Lineage cut", "executor lost: job fails"]) +
    A("rdp1", "M130 56 L130 74") + A("rdp1", "M380 56 L380 74") + A("rdp1", "M630 56 L630 74") +
    A("rdp1", "M130 128 L130 146") + A("rdp1", "M380 128 L380 146") + A("rdp1", "M630 128 L630 146") +
    B(20, 222, 220, 78, "okf", ["Use: reused RDD", "or DataFrame in a loop", "free after unpersist"]) +
    B(270, 222, 220, 78, "okf", ["Use: very long lineage,", "iterative jobs, expensive", "shuffles. Cache it first"]) +
    B(520, 222, 220, 78, "okf", ["Use: truncate lineage fast", "on a stable cluster,", "no dynamic allocation"])
  ) }
});
