/* ktxn section diagrams */
Object.assign(FIGS, {
ktxn_epoch: { t: "Zombie fencing by epoch", cap: "Instance A runs with epoch 4. After a pause, instance B starts with the same transactional.id and init_transactions bumps the epoch to 5 and aborts A's open transaction. When A wakes up its requests carry epoch 4 and both the coordinator and the partition leader reject them with PRODUCER_FENCED.",
  svg: S("kxe1", 260, "Old producer with epoch 4 is rejected after a new one gets epoch 5",
    B(20, 30, 150, 46, "fill", ["Instance A", "epoch 4, paused"]) +
    B(20, 170, 150, 46, "ka", ["Instance B", "same transactional.id"]) +
    B(300, 100, 180, 56, "pr", ["Coordinator", "PID 12, epoch 5"]) +
    B(580, 30, 160, 46, "box", ["Partition leader", "last seen epoch 5"]) +
    B(580, 170, 160, 46, "okf", ["Log", "accepts epoch 5"]) +
    A("kxe1", "M170 190 L298 145", "acc") + T(150, 238, "1. init_transactions: bump to 5, abort A's open txn", "sm") +
    A("kxe1", "M170 50 L298 112", "dash") + T(20, 100, "2. A wakes: PRODUCER_FENCED", "sm tK") +
    A("kxe1", "M300 53 L578 53", "dash") + T(310, 66, "late Produce, epoch 4: rejected", "sm") +
    A("kxe1", "M170 200 L578 200", "acc") + T(330, 218, "3. B writes with epoch 5", "sm")
  ) },
ktxn_lso: { t: "Markers and the last stable offset", cap: "Transaction T1 (producer 7) is still open and holds offset 3. Offsets 4 and 5 belong to a committed transaction T2, but the LSO stays at 3, so read_committed consumers see offsets 0 to 2 only. Once T1 commits, the LSO moves to the high watermark.",
  svg: S("kxl1", 230, "Partition log with open transaction, markers and LSO",
    T(20, 24, "One partition, offsets 0 to 8 (left to right)", "sm") +
    B(20, 40, 70, 44, "okf", ["0", "plain"]) + B(96, 40, 70, 44, "okf", ["1", "T0 data"]) +
    B(172, 40, 70, 44, "okf", ["2", "T0 COMMIT"]) + B(248, 40, 70, 44, "st", ["3", "T1 data"]) +
    B(324, 40, 70, 44, "fill", ["4", "T2 data"]) + B(400, 40, 70, 44, "fill", ["5", "T2 COMMIT"]) +
    B(476, 40, 70, 44, "fill", ["6", "plain"]) + B(552, 40, 70, 44, "box", ["7", "T1 data"]) +
    '<path class="ln dash" d="M248 30 L248 150"/>' + T(248, 168, "LSO = 3 (first offset of open T1)", "sm b", "middle") +
    '<path class="ln dash" d="M628 30 L628 150"/>' + T(628, 168, "high watermark = 8", "sm b", "middle") +
    B(20, 100, 220, 36, "okf", ["read_committed returns 0 to 2"]) +
    B(260, 100, 360, 36, "st", ["blocked behind T1 although T2 is committed"]) +
    T(20, 205, "read_uncommitted returns everything up to the high watermark, including aborted data", "sm") +
    T(20, 222, "Control records (COMMIT, ABORT) take an offset but are never returned to the application", "sm")
  ) },
ktxn_boundary: { t: "Exactly-once inside Kafka, and its edge", cap: "Inside the dashed boundary the input offsets, the output records and the state changelog commit in one transaction. The write to an external database is outside it and needs an idempotent key, offsets stored with the result, or a two-phase commit.",
  svg: S("kxb1", 260, "Consume transform produce inside a transaction, external sink outside",
    '<rect class="ln dash" x="10" y="20" width="560" height="220" rx="12" fill="none"/>' +
    T(24, 40, "one Kafka transaction", "sm b") +
    B(30, 80, 120, 50, "box", ["Input topic", "read_committed"]) +
    B(210, 80, 130, 50, "fill", ["Transform", "consumer + producer"]) +
    B(400, 60, 150, 40, "okf", ["Output topic"]) +
    B(400, 120, 150, 40, "okf", ["__consumer_offsets"]) +
    B(400, 180, 150, 40, "okf", ["Changelog topic"]) +
    A("kxb1", "M150 105 L208 105", "acc") + A("kxb1", "M340 95 L398 80", "acc") +
    A("kxb1", "M340 105 L398 140", "acc") + A("kxb1", "M340 115 L398 198", "acc") +
    B(620, 90, 130, 56, "st", ["External DB / API", "not covered"]) +
    A("kxb1", "M550 80 L618 108", "dash") +
    T(685, 175, "idempotent key,", "sm", "middle") + T(685, 192, "offsets in the DB,", "sm", "middle") + T(685, 209, "or 2PC", "sm", "middle")
  ) }
});
