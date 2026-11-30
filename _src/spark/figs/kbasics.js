/* kbasics section diagrams */
Object.assign(FIGS, {
kbasics_groups: { t: "One topic, two consumer groups", cap: "Inside a group each partition has exactly one reader, so a group cannot have more active consumers than partitions. A second group reads all partitions independently. Each group keeps its own committed offsets.",
  svg: S("kbg1", 300, "Partitions assigned to consumers in two consumer groups",
    T(20, 20, "Topic orders (4 partitions)", "b") +
    B(20, 30, 120, 44, "ka", ["P0", "offsets 0..1041"]) +
    B(20, 90, 120, 44, "ka", ["P1", "offsets 0..987"]) +
    B(20, 150, 120, 44, "ka", ["P2", "offsets 0..1210"]) +
    B(20, 210, 120, 44, "ka", ["P3", "offsets 0..1103"]) +
    T(330, 20, "Group billing", "b") +
    B(330, 50, 120, 60, "sp", ["Consumer C1", "P0 and P1"]) +
    B(330, 130, 120, 44, "sp", ["Consumer C2", "P2"]) +
    B(330, 190, 120, 44, "sp", ["Consumer C3", "P3"]) +
    A("kbg1", "M142 52 L328 70") +
    A("kbg1", "M142 112 L328 92") +
    A("kbg1", "M142 172 L328 152") +
    A("kbg1", "M142 232 L328 212") +
    T(570, 20, "Group audit", "b") +
    B(570, 150, 170, 62, "st", ["Consumer D1", "P0, P1, P2, P3"]) +
    A("kbg1", "M80 256 L80 282 L655 282 L655 214", "dash") +
    T(360, 276, "second group reads every partition independently", "sm", "middle") +
    B(570, 36, 170, 64, "fill", ["__consumer_offsets", "(group, topic, partition)", "to committed offset"]) +
    A("kbg1", "M452 80 L568 70", "dash")
  ) },

kbasics_path: { t: "The path of one record", cap: "The producer sends a batch to the partition leader. Followers fetch from the leader like any consumer. The record is committed when every in-sync replica has it; consumers only see records below the high watermark.",
  svg: S("kbp1", 300, "Record path from producer through leader and followers to consumer",
    B(20, 30, 110, 60, "pr", ["Producer", "batch, acks=all"]) +
    B(210, 30, 190, 60, "ka", ["Leader (broker 1)", "append to log"]) +
    A("kbp1", "M132 48 L208 48") +
    T(170, 40, "1", "sm", "middle") +
    A("kbp1", "M208 74 L132 74", "dash") +
    T(170, 88, "4 ack", "sm", "middle") +
    B(210, 150, 190, 46, "fill", ["Follower (broker 2)", "log end 8, in sync"]) +
    B(210, 210, 190, 46, "fill", ["Follower (broker 3)", "log end 6, in sync"]) +
    A("kbp1", "M300 150 L300 92", "dash") +
    T(310, 125, "2 fetch", "sm") +
    A("kbp1", "M402 233 L416 233 L416 110 L380 110 L380 92", "dash") +
    B(600, 30, 140, 60, "sp", ["Consumer", "fetch up to HW"]) +
    A("kbp1", "M402 60 L598 60") +
    T(500, 52, "5 read", "sm", "middle") +
    T(430, 126, "Leader log", "b") +
    (function(){ var s = ""; for (var i = 0; i < 8; i++) { s += B(430 + i * 38, 138, 38, 34, i < 6 ? "okf" : "fill", [String(i)], false); } return s; })() +
    A("kbp1", "M658 232 L658 176", "kac") +
    T(658, 250, "high watermark = 6", "sm", "middle") +
    A("kbp1", "M734 232 L734 176", "ln") +
    T(734, 268, "log end offset = 8", "sm", "end") +
    T(430, 200, "3 committed once all in-sync replicas have it", "sm") +
    T(430, 218, "(min.insync.replicas checked at write time)", "sm")
  ) },

kbasics_kraft: { t: "KRaft: controller quorum and metadata log", cap: "The active controller appends every metadata change to __cluster_metadata. Standby controllers replicate it through Raft. Brokers fetch the same log to keep their cache current, and clients ask any broker for metadata.",
  svg: S("kbk1", 310, "KRaft controller quorum with brokers following the metadata log",
    T(20, 22, "Controller quorum (3 or 5 voters)", "b") +
    B(20, 34, 200, 70, "pr", ["Controller 1 (active)", "leader of the Raft quorum", "writes metadata records"]) +
    B(280, 34, 200, 70, "fill", ["Controller 2", "standby voter", "replicates the log"]) +
    B(540, 34, 200, 70, "fill", ["Controller 3", "standby voter", "replicates the log"]) +
    A("kbk1", "M222 60 L278 60") +
    A("kbk1", "M482 60 L538 60", "dash") +
    B(20, 130, 720, 36, "box", ["__cluster_metadata: topics, partitions, leaders, ISR, configs, ACLs (snapshots + log)"], false) +
    A("kbk1", "M120 106 L120 128") +
    T(20, 198, "Brokers", "b") +
    B(20, 206, 160, 48, "ka", ["Broker 1", "metadata cache"]) +
    B(210, 206, 160, 48, "ka", ["Broker 2", "metadata cache"]) +
    B(400, 206, 160, 48, "ka", ["Broker 3", "metadata cache"]) +
    A("kbk1", "M100 204 L100 168", "kac") +
    A("kbk1", "M290 204 L290 168", "kac") +
    A("kbk1", "M480 204 L480 168", "kac") +
    T(600, 214, "Brokers fetch metadata", "sm") +
    T(600, 230, "records and heartbeat to", "sm") +
    T(600, 246, "the active controller", "sm") +
    B(20, 270, 540, 30, "fill", ["Clients: bootstrap to any broker, ask for metadata, then talk to partition leaders"], false)
  ) },

kbasics_compact: { t: "Log compaction keeps the latest record per key", cap: "The cleaner rewrites older segments and drops any record that has a newer record with the same key. Offsets of surviving records do not change. A null value is a tombstone and is removed itself after delete.retention.ms.",
  svg: S("kbc1", 280, "Partition log before and after compaction",
    T(20, 24, "Before compaction (offset: key = value)", "b") +
    (function(){ var k = ["A=v1","B=v1","A=v2","C=v1","B=v2","A=v3","C=null","D=v1"], s = ""; for (var i = 0; i < 8; i++) { s += B(24 + i * 88, 34, 84, 46, (i === 6 ? "sp" : "fill"), [String(i), k[i]], false); } return s; })() +
    A("kbc1", "M380 84 L380 150", "kac") +
    T(392, 120, "cleaner: keep newest record per key", "sm") +
    T(20, 142, "After compaction", "b") +
    B(112, 160, 84, 46, "okf", ["4", "B=v2"], false) +
    B(200, 160, 84, 46, "okf", ["5", "A=v3"], false) +
    B(288, 160, 84, 46, "sp", ["6", "C=null"], false) +
    B(376, 160, 84, 46, "okf", ["7", "D=v1"], false) +
    T(20, 190, "gaps", "sm") +
    T(20, 204, "remain", "sm") +
    T(20, 246, "Tombstone C=null is itself deleted after delete.retention.ms (default 1 day), so slow readers can still see the delete.", "sm") +
    T(20, 266, "Compaction never reorders records or renumbers offsets; the active segment is not compacted.", "sm")
  ) }
});
