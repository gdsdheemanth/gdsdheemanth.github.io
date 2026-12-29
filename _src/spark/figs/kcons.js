/* kcons section diagrams */
Object.assign(FIGS, {
kcons_loop: { t: "Two clocks on one consumer", cap: "The application thread calls poll(); the classic client's background heartbeat thread talks to the group coordinator. A dead process stops heartbeats (session.timeout.ms). A stuck application thread stops polling (max.poll.interval.ms) even though heartbeats continue.",
  svg: S("kcl1", 270, "Poll loop, heartbeat thread, session timeout and max poll interval",
    B(20, 40, 300, 150, "fill", [""]) + T(30, 58, "Consumer process", "b") +
    B(36, 74, 130, 44, "sp", ["Application thread", "poll() then process"]) +
    B(176, 74, 130, 44, "ka", ["Heartbeat thread", "every 3 s (classic)"]) +
    B(36, 136, 270, 40, "box", ["Fetcher and record buffer", "fetch.min.bytes, fetch.max.wait.ms"]) +
    B(470, 40, 270, 60, "st", ["Group coordinator (broker)", "owns membership and offsets"]) +
    B(470, 130, 270, 60, "pr", ["Partition leaders", "serve FetchRequests"]) +
    A("kcl1", "M306 96 L468 70", "kac") + A("kcl1", "M170 76 L170 62 L468 56", "ln") +
    A("kcl1", "M306 156 L468 156", "ln") +
    T(330, 94, "heartbeat", "sm", "start") + T(330, 172, "fetch", "sm") +
    T(20, 212, "No heartbeat for session.timeout.ms (45 s): process presumed dead, member removed.", "sm") +
    T(20, 232, "No poll() for max.poll.interval.ms (5 min): member leaves, partitions move, commits then fail.", "sm") +
    T(20, 252, "With group.protocol=consumer, session and heartbeat timing are broker-side group settings.", "sm")
  ) },
kcons_commit: { t: "Where the commit sits decides the guarantee", cap: "The same three steps in two orders. Commit after processing and a crash between steps replays records (at-least-once). Commit before processing and the same crash skips them (at-most-once).",
  svg: S("kcc1", 250, "Commit after versus before processing",
    T(20, 28, "Commit after processing", "b") +
    B(20, 40, 150, 40, "sp", ["poll: offsets 10-19"]) + B(200, 40, 150, 40, "okf", ["process 10-19"]) +
    B(380, 40, 150, 40, "ka", ["commit 20"]) + B(560, 40, 180, 40, "st", ["crash here: restart at 10"]) +
    A("kcc1", "M170 60 L198 60", "ln") + A("kcc1", "M350 60 L378 60", "ln") +
    T(20, 104, "Result: records 10-19 are processed again after a crash before the commit. Duplicates, no loss.", "sm") +
    T(20, 148, "Commit before processing", "b") +
    B(20, 160, 150, 40, "sp", ["poll: offsets 10-19"]) + B(200, 160, 150, 40, "ka", ["commit 20"]) +
    B(380, 160, 150, 40, "okf", ["process 10-19"]) + B(560, 160, 180, 40, "st", ["crash here: restart at 20"]) +
    A("kcc1", "M170 180 L198 180", "ln") + A("kcc1", "M350 180 L378 180", "ln") +
    T(20, 224, "Result: records 10-19 are never processed after a crash during processing. Loss, no duplicates.", "sm")
  ) },
kcons_rebalance: { t: "Three ways to move one partition", cap: "A fourth consumer joins a group of three. Eager: everyone revokes everything and waits at a barrier. Cooperative: only the moving partition is revoked, in a second round. KIP-848: the broker assigns and each member reconciles on its own heartbeat, with no barrier.",
  svg: S("kcr1", 290, "Timeline of consuming gaps for eager, cooperative and KIP-848 rebalances",
    T(20, 40, "Eager", "b") +
    B(150, 24, 190, 26, "okf", ["consuming P0 P1 P2"]) + B(340, 24, 180, 26, "st", ["revoke all, rejoin"]) + B(520, 24, 220, 26, "okf", ["consuming new assignment"]) +
    T(20, 108, "Cooperative", "b") +
    B(150, 92, 190, 26, "okf", ["consuming P0 P1 P2"]) + B(340, 92, 60, 26, "box", ["round 1"]) + B(400, 92, 120, 26, "okf", ["P0 P1 consume"]) + B(520, 92, 220, 26, "okf", ["round 2: P2 moves on"]) +
    T(20, 176, "KIP-848", "b") +
    B(150, 160, 590, 26, "okf", ["consuming; each member revokes and picks up only what changed, on its own heartbeat"]) +
    T(150, 240, "Eager: every member stops. Cooperative: only the moved partition stops, after a short extra round.", "sm") +
    T(150, 260, "KIP-848: the group coordinator computes the target and drives members toward it incrementally.", "sm")
  ) },
kcons_share: { t: "Consumer group versus share group on one partition", cap: "In a consumer group one member owns the partition and reads in order. In a share group several members acquire different records of the same partition, each under a lock, and acknowledge them one by one.",
  svg: S("kcs1", 280, "One partition read by a single owner or by several share-group members",
    T(20, 26, "Consumer group", "b") +
    [0,1,2,3,4,5,6,7].map(function(i){ return B(20+i*44, 36, 40, 34, "pr", [String(i)]); }).join("") +
    B(420, 30, 150, 46, "sp", ["Member A", "owns the partition"]) + A("kcs1", "M376 53 L418 53", "kac") +
    B(590, 30, 150, 46, "box", ["Member B: idle"]) +
    T(20, 120, "Share group (KIP-932)", "b") +
    B(20, 130, 40, 34, "okf", ["0"]) + B(64, 130, 40, 34, "okf", ["1"]) + B(108, 130, 40, 34, "sp", ["2"]) + B(152, 130, 40, 34, "sp", ["3"]) +
    B(196, 130, 40, 34, "st", ["4"]) + B(240, 130, 40, 34, "pr", ["5"]) + B(284, 130, 40, 34, "pr", ["6"]) + B(328, 130, 40, 34, "pr", ["7"]) +
    B(420, 120, 150, 30, "sp", ["Member A: locks 2, 3"]) + B(420, 156, 150, 30, "sp", ["Member B: lock 4"]) + B(590, 138, 150, 30, "sp", ["Member C: next free"]) +
    T(20, 206, "green: accepted   orange: acquired, lock held   purple: released   blue: available", "sm") +
    T(20, 226, "Lock expiry (30 s default) or release makes a record available again; each delivery increments a count.", "sm") +
    T(20, 246, "After the delivery count limit (5 default) the record is archived instead of redelivered.", "sm")
  ) }
});
