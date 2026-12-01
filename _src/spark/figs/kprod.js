/* kprod section diagrams */
Object.assign(FIGS, {
kprod_accum: { t: "The record accumulator and the sender", cap: "send() appends records to per-partition batches in the accumulator. The sender thread drains every ready batch (full, lingered, flushed) and builds one request per leader broker, holding at most one batch per partition.",
  svg: S("kpa1", 260, "Accumulator with per-partition batches drained by the sender into one request per broker",
    B(10, 90, 120, 70, "sp", ["send()", "serialize,", "partition"]) +
    B(170, 15, 260, 215, "fill", []) +
    T(300, 36, "Record accumulator", "b", "middle") +
    T(182, 78, "orders-0", "sm") + B(250, 56, 80, 32, "ka", ["full"]) + B(338, 56, 80, 32, "box", ["open"]) +
    T(182, 123, "orders-1", "sm") + B(250, 101, 80, 32, "ka", ["lingered"]) +
    T(182, 168, "orders-2", "sm") + B(250, 146, 80, 32, "ka", ["full"]) +
    T(182, 213, "orders-3", "sm") + B(250, 191, 80, 32, "box", ["open"]) +
    B(480, 90, 100, 70, "pr", ["Sender", "thread"]) +
    B(630, 40, 120, 70, "okf", ["Broker 1", "one request:", "P0 + P1"]) +
    B(630, 150, 120, 70, "okf", ["Broker 2", "one request:", "P2"]) +
    A("kpa1", "M130 125 L168 125", "acc") + A("kpa1", "M430 125 L478 125", "kac") +
    A("kpa1", "M580 110 L628 85", "kac") + A("kpa1", "M580 140 L628 180", "kac") +
    T(300, 248, "ready: full, waited linger.ms, flush, pool exhausted", "sm", "middle")
  ) },
kprod_part: { t: "How the default partitioner chooses", cap: "A record with an explicit partition uses it; a record with a key goes to murmur2(key) modulo the partition count; a keyless record sticks to one partition until batch.size bytes were produced there, then moves on.",
  svg: S("kpp1", 250, "Default partitioner decision order",
    B(20, 95, 110, 56, "sp", ["Record", "key, value"]) +
    B(190, 15, 260, 52, "fill", ["1. partition given", "use it"]) +
    B(190, 99, 260, 52, "fill", ["2. key present", "murmur2(key) % numPartitions"]) +
    B(190, 183, 260, 52, "fill", ["3. no key", "uniform sticky partition"]) +
    B(520, 15, 220, 52, "okf", ["that partition"]) +
    B(520, 99, 220, 52, "okf", ["same key, same partition", "while N does not change"]) +
    B(520, 183, 220, 52, "okf", ["one partition until", "batch.size bytes, then next"]) +
    A("kpp1", "M130 115 L188 45", "acc") + A("kpp1", "M130 123 L188 125", "acc") + A("kpp1", "M130 131 L188 205", "acc") +
    A("kpp1", "M450 41 L518 41", "kac") + A("kpp1", "M450 125 L518 125", "kac") + A("kpp1", "M450 209 L518 209", "kac")
  ) },
kprod_timeline: { t: "One batch against delivery.timeout.ms", cap: "The delivery clock starts when the batch is created. Waiting in the accumulator, every request attempt (up to request.timeout.ms each) and every backoff all count against the same 120 second budget; when it runs out the records fail with a TimeoutException.",
  svg: S("kpt1", 210, "Timeline of batching, retries and backoff inside delivery.timeout.ms",
    T(40, 40, "send() returns", "sm") +
    B(40, 55, 72, 44, "st", ["in batch", "linger"]) +
    B(116, 55, 150, 44, "box", ["attempt 1", "no reply, 30 s"]) +
    B(270, 55, 18, 44, "fill", []) +
    B(292, 55, 150, 44, "box", ["attempt 2", "no reply, 30 s"]) +
    B(446, 55, 18, 44, "fill", []) +
    B(468, 55, 150, 44, "box", ["attempt 3", "no reply, 30 s"]) +
    B(622, 55, 98, 44, "box", ["attempt 4", "cut short"]) +
    T(279, 118, "backoff", "sm", "middle") + T(455, 118, "backoff", "sm", "middle") +
    '<path class="dash" d="M720 40 L720 140"/>' +
    T(720, 156, "120 s: TimeoutException", "sm b", "end") +
    '<path class="ln" d="M40 135 L720 135"/>' +
    T(40, 156, "delivery.timeout.ms budget, counted from batch creation", "sm") +
    T(40, 190, "A batch in flight at the deadline has an unknown outcome: the broker may have written it.", "sm")
  ) },
kprod_idem: { t: "Idempotent produce: a lost ack and a retry", cap: "The producer numbers batches per partition. The leader appends sequence 0 to 4, the ack is lost, the producer retries the same batch, and the leader recognises it from its last remembered batches, acknowledges and writes nothing. The next batch continues at sequence 5.",
  svg: S("kpi1", 260, "Producer retry de-duplicated by the leader using sequence numbers",
    B(20, 8, 130, 44, "sp", ["Producer", "PID 7, epoch 0"]) +
    B(560, 8, 170, 44, "ka", ["Partition leader", "keeps last 5 batches"]) +
    '<path class="ln" d="M85 54 L85 250"/><path class="ln" d="M645 54 L645 250"/>' +
    T(365, 82, "batch seq 0-4: appended", "sm", "middle") + A("kpi1", "M88 88 L642 88", "acc") +
    T(365, 120, "ack lost in the network", "sm tR", "middle") + A("kpi1", "M642 126 L88 126", "dash") +
    T(365, 156, "retry, same batch seq 0-4", "sm", "middle") + A("kpi1", "M88 162 L642 162", "acc") +
    T(365, 194, "duplicate: acked, nothing written", "sm", "middle") + A("kpi1", "M642 200 L88 200", "kac") +
    T(365, 228, "next batch seq 5-9: appended", "sm", "middle") + A("kpi1", "M88 234 L642 234", "acc")
  ) }
});
