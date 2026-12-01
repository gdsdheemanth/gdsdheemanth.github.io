/* kfail section diagrams */
Object.assign(FIGS, {
kfail_timeline: { t: "A broker crash, step by step", cap: "The controller fences the silent broker after broker.session.timeout.ms (9 s), elects a new leader from the ISR and publishes it in the metadata log. Clients see retriable errors, refresh metadata and continue; no acknowledged record is lost.",
  svg: S("kft1", 230, "Timeline of a broker crash from heartbeat loss to client retry",
    B(10, 30, 135, 80, "st", ["1. Broker dies", "heartbeats stop"]) +
    B(160, 30, 135, 80, "pr", ["2. Controller", "fences it after", "9 s (default)"]) +
    B(310, 30, 135, 80, "pr", ["3. New leader", "from the ISR,", "epoch + 1"]) +
    B(460, 30, 135, 80, "sp", ["4. Clients get", "NotLeaderOr-", "FollowerExc."]) +
    B(610, 30, 140, 80, "okf", ["5. Refresh", "metadata, retry", "on new leader"]) +
    A("kft1", "M145 70 L158 70", "kac") + A("kft1", "M295 70 L308 70", "kac") +
    A("kft1", "M445 70 L458 70", "kac") + A("kft1", "M595 70 L608 70", "kac") +
    B(160, 150, 285, 56, "fill", ["ISR shrinks 3 to 2: under-replicated,", "writes still pass min.insync.replicas=2"]) +
    B(470, 150, 280, 56, "fill", ["Old broker returns: truncates to the", "leader epoch, catches up, rejoins ISR"]) +
    A("kft1", "M227 112 L227 148", "ln") + A("kft1", "M610 112 L610 148", "ln")
  ) },
kfail_loss: { t: "Loss recipes and the setting that closes each", cap: "Each way of losing an acknowledged record has one cause and one fix. Durability needs all of them together: acks=all, min.insync.replicas=2, unclean election off, results checked and offsets committed after processing.",
  svg: S("kfl1", 260, "Four data loss recipes mapped to the setting that prevents them",
    B(10, 12, 300, 48, "st", ["acks=1, leader crashes before", "any follower copied the record"]) +
    B(10, 74, 300, 48, "st", ["acks=all but ISR shrank to the", "leader alone (min.insync.replicas=1)"]) +
    B(10, 136, 300, 48, "st", ["all ISR down, unclean election", "lets a stale replica lead"]) +
    B(10, 198, 300, 48, "st", ["offset committed before the", "record was processed, then crash"]) +
    B(470, 12, 280, 48, "okf", ["acks=all"]) +
    B(470, 74, 280, 48, "okf", ["min.insync.replicas=2 with RF 3"]) +
    B(470, 136, 280, 48, "okf", ["unclean.leader.election.enable=false"]) +
    B(470, 198, 280, 48, "okf", ["commit after processing"]) +
    A("kfl1", "M310 36 L468 36", "kac") + A("kfl1", "M310 98 L468 98", "kac") +
    A("kfl1", "M310 160 L468 160", "kac") + A("kfl1", "M310 222 L468 222", "kac") +
    T(390, 30, "closed by", "sm", "middle") + T(390, 92, "closed by", "sm", "middle") +
    T(390, 154, "closed by", "sm", "middle") + T(390, 216, "closed by", "sm", "middle")
  ) },
kfail_storm: { t: "A rebalance storm", cap: "A slow batch makes poll() late, the member is evicted and the group rebalances; the pause makes the next poll late too, so the loop feeds itself. Static membership, cooperative or KIP-848 rebalancing and a faster loop break it.",
  svg: S("kfs1", 240, "Cycle of slow batch, late poll, eviction, rebalance",
    B(10, 30, 160, 70, "sp", ["Slow batch", "or GC pause"]) +
    B(210, 30, 160, 70, "st", ["poll() later than", "max.poll.interval.ms"]) +
    B(410, 30, 160, 70, "st", ["Member evicted,", "CommitFailed-", "Exception"]) +
    B(600, 30, 150, 70, "st", ["Rebalance:", "group pauses"]) +
    A("kfs1", "M170 65 L208 65", "kac") + A("kfs1", "M370 65 L408 65", "kac") + A("kfs1", "M570 65 L598 65", "kac") +
    A("kfs1", "M675 102 L675 135 L90 135 L90 102", "stc") +
    T(380, 128, "the pause delays the next poll: the loop repeats", "sm", "middle") +
    B(10, 170, 740, 50, "okf", ["Breaks the loop: smaller max.poll.records, batched calls, group.instance.id,", "CooperativeStickyAssignor or the KIP-848 protocol, alert on rebalance rate"])
  ) },
kfail_outbox: { t: "The transactional outbox", cap: "The service writes the business row and an outbox row in one database transaction. A CDC connector reads the database log and publishes outbox rows to Kafka at least once; consumers deduplicate on the event id.",
  svg: S("kfo1", 250, "Service writes business and outbox rows in one transaction, CDC publishes to Kafka",
    B(10, 85, 110, 60, "sp", ["Service"]) +
    B(170, 25, 220, 180, "fill", []) +
    T(280, 46, "Database (one transaction)", "b", "middle") +
    B(190, 62, 180, 50, "box", ["orders row", "status = PAID"]) +
    B(190, 130, 180, 50, "ka", ["outbox row", "id, key, payload"]) +
    B(440, 85, 130, 60, "pr", ["CDC (Debezium)", "reads the log"]) +
    B(620, 85, 130, 60, "okf", ["Kafka topic", "key = aggregate id"]) +
    A("kfo1", "M120 115 L168 115", "acc") + A("kfo1", "M390 115 L438 115", "kac") + A("kfo1", "M570 115 L618 115", "kac") +
    T(690, 175, "at-least-once:", "sm", "middle") + T(690, 192, "consumers dedupe by id", "sm", "middle")
  ) }
});
