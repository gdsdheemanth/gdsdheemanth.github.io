/* rtm section diagrams */
Object.assign(FIGS, {
rtm_floor: { t: "Where micro-batch latency goes", cap: "Every micro-batch repeats the same fixed steps around a small amount of real work, so shrinking the batch cannot take latency below the sum of those steps. Real-Time Mode pays them once per long batch and keeps the tasks running in between.",
  svg: S("rtf1", 270, "Micro-batch cycles versus one long real-time batch",
    T(20, 26, "Micro-batch: every cycle repeats the fixed steps", "b") +
    (function(){ var s = "", xs = [20, 270, 520];
      xs.forEach(function(x){
        s += B(x, 40, 62, 44, "box", ["offsets", "log"], false) + B(x + 64, 40, 62, 44, "box", ["plan +", "schedule"], false) +
             B(x + 128, 40, 40, 44, "okf", ["work"], false) + B(x + 170, 40, 62, 44, "box", ["commit", "log"], false); });
      return s; })() +
    T(20, 112, "Latency of a record is at least one full cycle: hundreds of milliseconds to seconds", "sm") +
    T(20, 150, "Real-Time Mode: tasks stay up, records flow as they arrive", "b") +
    B(20, 164, 700, 36, "st", ["Long-running batch: one task per input partition, each record processed and written on arrival"], false) +
    B(20, 214, 150, 36, "box", ["offsets + planning"], false) + T(180, 237, "once per batch, before it starts", "sm") +
    B(470, 214, 250, 36, "box", ["commit offsets and state"], false) + T(462, 237, "once, at the end", "sm", "end")
  ) },
rtm_arch: { t: "A Real-Time Mode query inside one batch", cap: "The driver plans the batch once. Executors run one long-lived task per Kafka partition, and each task pushes every record through the whole operator chain to the sink as soon as it reads it. Offsets (and state, for stateful queries) are committed only at the batch boundary, which is why the trigger duration works as a checkpoint interval and not as the latency target.",
  svg: S("rta1", 310, "Real-Time Mode tasks and epoch boundary",
    B(250, 14, 260, 40, "sp", ["Driver: plans batch, tracks epoch"]) +
    B(20, 100, 110, 36, "ka", ["Kafka P0"], false) + B(20, 146, 110, 36, "ka", ["Kafka P1"], false) + B(20, 192, 110, 36, "ka", ["Kafka P2"], false) +
    (function(){ var s = "", ys = [100, 146, 192];
      ys.forEach(function(y, i){ s += A("rta1", "M130 " + (y + 18) + " L190 " + (y + 18)) + B(192, y, 330, 36, "st", ["task " + i + ": read, filter, map, write"], false) + A("rta1", "M522 " + (y + 18) + " L582 " + (y + 18)); });
      return s; })() +
    B(584, 100, 156, 128, "ka", ["Sink", "Kafka, foreach,", "console, memory"]) +
    A("rta1", "M380 54 L380 98", "dash") + T(390, 80, "assign tasks once", "sm") +
    T(192, 252, "tasks never stop between records", "sm") +
    '<path class="dash" d="M552 90 L552 240"/>' +
    B(250, 264, 330, 34, "box", ["End of batch: commit offsets (and state)"], false) +
    A("rta1", "M552 242 L552 262", "dash")
  ) },
rtm_stateful: { t: "Stateful Real-Time Mode with a pipelined shuffle", cap: "In a stateful query both stages run at the same time. Source tasks push rows through the shuffle to the stateful tasks as they are produced, instead of the second stage waiting for the first to finish. Task slots are therefore needed for both stages together.",
  svg: S("rts1", 260, "Concurrent stages with a streaming shuffle",
    T(20, 22, "Stage 1: source tasks", "b") + T(400, 22, "Stage 2: stateful tasks (spark.sql.shuffle.partitions)", "b") +
    B(20, 34, 100, 30, "ka", ["Kafka P0"], false) + B(20, 78, 100, 30, "ka", ["Kafka P1"], false) + B(20, 122, 100, 30, "ka", ["Kafka P2"], false) +
    B(150, 34, 130, 30, "st", ["read, parse"], false) + B(150, 78, 130, 30, "st", ["read, parse"], false) + B(150, 122, 130, 30, "st", ["read, parse"], false) +
    A("rts1", "M120 49 L148 49") + A("rts1", "M120 93 L148 93") + A("rts1", "M120 137 L148 137") +
    A("rts1", "M280 49 L398 49", "acc") + A("rts1", "M280 49 L398 93", "acc") + A("rts1", "M280 93 L398 56", "acc") + A("rts1", "M280 93 L398 100", "acc") + A("rts1", "M280 137 L398 100", "acc") + A("rts1", "M280 137 L398 137", "acc") +
    B(400, 34, 150, 44, "sp", ["agg / dedup task", "RocksDB state"], false) + B(400, 94, 150, 44, "sp", ["agg / dedup task", "RocksDB state"], false) +
    A("rts1", "M550 56 L610 90") + A("rts1", "M550 116 L610 100") +
    B(612, 66, 128, 50, "ka", ["Sink", "Kafka / foreach"]) +
    T(340, 170, "rows stream across, no wait for stage 1 to finish", "sm", "middle") +
    B(20, 190, 720, 52, "box", ["Slots needed = source partitions + shuffle partitions", "10 Kafka partitions and 5 shuffle partitions need at least 15 cores"])
  ) }
});
