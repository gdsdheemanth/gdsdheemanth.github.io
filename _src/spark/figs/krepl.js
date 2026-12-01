/* krepl section diagrams */
Object.assign(FIGS, {
krepl_hw: { t: "LEO and high watermark across three replicas", cap: "The leader holds offsets 0 to 6, follower 1 holds 0 to 5 and follower 2 (out of the ISR) holds 0 to 3. With an ISR of leader plus follower 1 the high watermark is 6: offsets 0 to 5 are committed and visible to consumers, offset 6 is not.",
  svg: S("krh1", 260,"Log end offset and high watermark for leader and two followers",
    T(120, 24, "offsets 0 to 6, one box per record", "sm") +
    T(20, 62, "Leader", "b") + T(20, 122, "Follower 1", "b") + T(20, 182, "Follower 2", "b") +
    [0,1,2,3,4,5,6].map(function(i){ return B(120+i*50, 40, 44, 36, i<6 ? "okf" : "st", [String(i)]); }).join("") +
    [0,1,2,3,4,5].map(function(i){ return B(120+i*50, 100, 44, 36, "okf", [String(i)]); }).join("") +
    [0,1,2,3].map(function(i){ return B(120+i*50, 160, 44, 36, "okf", [String(i)]); }).join("") +
    '<path class="ln dash" d="M417 30 L417 215"/>' +
    T(417, 232, "HW = 6", "sm b", "middle") +
    T(477, 62, "LEO 7", "sm") + T(427, 122, "LEO 6", "sm") + T(327, 182, "LEO 4", "sm") +
    T(500, 122, "in ISR", "sm tK") + T(500, 182, "out of ISR (lagging)", "sm") +
    T(560, 232, "green = committed, below HW", "sm")
  ) },
krepl_epoch: { t: "Leader epochs and truncation", cap: "Broker A led epoch 0 and wrote offsets 5 and 6 that were never committed. Broker B, in the ISR, became leader at epoch 1 and wrote different records at 5 and 6. When A returns it asks B where epoch 0 ended, B answers 5, A truncates and refetches.",
  svg: S("kre1", 270, "Old leader truncates diverging records after a leader change",
    T(20, 30, "Broker A (old leader, epoch 0)", "b") +
    [0,1,2,3,4].map(function(i){ return B(20+i*56, 42, 50, 40, "okf", [String(i), "e0"]); }).join("") +
    B(300, 42, 50, 40, "st", ["5", "e0"]) + B(356, 42, 50, 40, "st", ["6", "e0"]) +
    T(20, 120, "Broker B (new leader, epoch 1)", "b") +
    [0,1,2,3,4].map(function(i){ return B(20+i*56, 132, 50, 40, "okf", [String(i), "e0"]); }).join("") +
    B(300, 132, 50, 40, "ka", ["5", "e1"]) + B(356, 132, 50, 40, "ka", ["6", "e1"]) +
    B(450, 40, 290, 46, "fill", ["1. A asks: where did epoch 0 end?", "(OffsetsForLeaderEpoch)"]) +
    B(450, 100, 290, 36, "fill", ["2. B answers: end offset 5"]) +
    B(450, 150, 290, 46, "okf", ["3. A truncates 5 and 6,", "then fetches B's 5 and 6"]) +
    A("kre1", "M328 84 L328 128", "dash") +
    T(20, 230, "Epoch + start offset pairs live in each partition's leader-epoch-checkpoint file", "sm") +
    T(20, 250, "Without epochs, a follower could keep records that merely share offsets with the new leader's", "sm")
  ) },
krepl_quorum: { t: "KRaft: controller quorum and brokers", cap: "One active controller appends metadata records to __cluster_metadata and the other voters fetch it. Brokers are observers: they fetch the same log into a local metadata cache and send heartbeats and partition changes (such as ISR updates) to the active controller.",
  svg: S("krq1", 290, "Controller quorum with active controller, voters and brokers",
    B(40, 20, 190, 60, "pr", ["Controller 1 (active)", "__cluster_metadata leader"]) +
    B(285, 20, 190, 60, "fill", ["Controller 2 (voter)", "follower of the log"]) +
    B(530, 20, 190, 60, "fill", ["Controller 3 (voter)", "follower of the log"]) +
    A("krq1", "M285 40 L232 40", "dash") +
    T(380, 104, "every voter fetches the metadata log from the active controller; a majority (2 of 3) commits a record", "sm", "middle") +
    B(20, 170, 160, 60, "ka", ["Broker 1", "metadata cache"]) +
    B(210, 170, 160, 60, "ka", ["Broker 2", "metadata cache"]) +
    B(400, 170, 160, 60, "ka", ["Broker 3", "metadata cache"]) +
    B(590, 170, 150, 60, "ka", ["Broker 4", "metadata cache"]) +
    A("krq1", "M100 168 L100 82") + A("krq1", "M290 168 L150 82") + A("krq1", "M480 168 L190 82") + A("krq1", "M665 168 L215 82") +
    T(380, 260, "brokers fetch metadata, send heartbeats and AlterPartition requests to the active controller", "sm", "middle")
  ) }
});
