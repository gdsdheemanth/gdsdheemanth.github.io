/* stateful section diagrams */
Object.assign(FIGS, {
stateful_ops: { t: "What each stateful operator keeps, and when it forgets", cap: "Every stateful design reduces to three answers: what is stored per key, what emits output, and what removes the state. Operators that have no eviction rule keep state for every key forever.",
  svg: S("sfo1", 330, "Table of stateful operators: state key, state value and eviction rule",
    B(20, 14, 150, 30, "pr", ["Operator"], true) +
    B(180, 14, 170, 30, "pr", ["State key"], true) +
    B(360, 14, 190, 30, "pr", ["State value"], true) +
    B(560, 14, 180, 30, "pr", ["Evicted when"], true) +
    B(20, 54, 150, 48, "sp", ["Windowed", "aggregation"]) +
    B(180, 54, 170, 48, "box", ["group keys + window"]) +
    B(360, 54, 190, 48, "box", ["running buffer (sum,", "count, ...)"]) +
    B(560, 54, 180, 48, "okf", ["watermark passes", "window end"]) +
    B(20, 110, 150, 48, "sp", ["dropDuplicates"]) +
    B(180, 110, 170, 48, "box", ["the dedup columns"]) +
    B(360, 110, 190, 48, "box", ["a marker (and its", "event time, if any)"]) +
    B(560, 110, 180, 48, "okf", ["watermark passes", "event time + delay"]) +
    B(20, 166, 150, 48, "sp", ["Stream-stream", "join"]) +
    B(180, 166, 170, 48, "box", ["join key, per side"]) +
    B(360, 166, 190, 48, "box", ["every buffered row", "of that side"]) +
    B(560, 166, 180, 48, "okf", ["watermark passes", "last possible match"]) +
    B(20, 222, 150, 48, "st", ["flatMapGroupsWith-", "State (legacy)"]) +
    B(180, 222, 170, 48, "box", ["the grouping key"]) +
    B(360, 222, 190, 48, "box", ["one state object", "you define"]) +
    B(560, 222, 180, 48, "okf", ["timeout, or your", "own remove()"]) +
    B(20, 278, 150, 48, "st", ["transformWithState"]) +
    B(180, 278, 170, 48, "box", ["the grouping key"]) +
    B(360, 278, 190, 48, "box", ["named Value, List,", "Map state variables"]) +
    B(560, 278, 180, 48, "okf", ["timer, TTL, or", "your own clear()"])
  ) },

stateful_joinwin: { t: "When a buffered impression can be forgotten", cap: "An impression at 10:00:10 can only match clicks up to 11:00:10. The join watermark is the minimum of the two input watermarks, so it sits behind the newest data of the slower side. Once it passes 11:00:10 the impression is dropped from state; in a left outer join it is emitted with null click columns at that moment.",
  svg: S("sfj1", 270, "Timeline showing the match window of an impression and its eviction by the watermark",
    A("sfj1", "M40 150 L735 150", "ln") +
    T(60, 176, "10:00", "sm", "middle") + T(380, 176, "11:00", "sm", "middle") + T(640, 176, "12:00", "sm", "middle") +
    B(60, 40, 150, 44, "sp", ["Impression a2", "its = 10:00:10"]) +
    A("sfj1", "M70 84 L70 142", "dash") +
    B(70, 108, 322, 26, "okf", ["clicks accepted: its .. its + 1 hour"], false) +
    A("sfj1", "M392 142 L392 70", "dash") +
    T(400, 62, "last possible match 11:00:10", "sm", "start") +
    A("sfj1", "M495 150 L495 110", "stc") +
    B(430, 70, 190, 38, "st", ["watermark = 11:20", "min(left, right)"]) +
    A("sfj1", "M495 184 L495 216", "acc") +
    B(300, 218, 440, 40, "box", ["11:20 > 11:00:10: emit (a2, NULL, NULL), drop a2 from state"], false) +
    B(60, 218, 220, 40, "ka", ["a3 (11:30) stays: still matchable"], false)
  ) },

stateful_tws: { t: "Anatomy of a transformWithState processor", cap: "For each grouping key the operator calls handleInputRows with that key's rows in the micro-batch. The processor reads and writes named state variables in the RocksDB-backed state store, registers timers, and returns output rows. When a timer expires, handleExpiredTimer runs for that key, with no input rows.",
  svg: S("sft1", 320, "transformWithState processor with state variables and timers",
    B(20, 30, 150, 56, "box", ["Input rows", "for key k, this batch"]) +
    A("sft1", "M170 58 L218 58") +
    B(220, 20, 250, 76, "sp", ["StatefulProcessor", "handleInputRows(key, rows, ...)", "handleExpiredTimer(key, ...)"]) +
    A("sft1", "M470 58 L528 58", "acc") +
    A("sft1", "M528 74 L470 74", "acc") +
    B(530, 14, 210, 128, "st", ["State store (RocksDB)", "ValueState: one value", "ListState: list of values", "MapState: key to value", "optional TTL per variable"]) +
    A("sft1", "M345 152 L345 98", "dash") +
    B(220, 152, 250, 56, "pr", ["Timers: (key, expiry ms)", "processing time or event time"]) +
    A("sft1", "M470 180 L520 180 L520 120", "dash") +
    T(355, 130, "timer fires: callback", "sm", "start") +
    A("sft1", "M196 96 L196 274", "acc") +
    B(20, 276, 220, 36, "okf", ["Output rows (0, 1 or many)"], false) +
    B(300, 276, 440, 36, "fill", ["Python: the worker talks to a JVM state server; state lives in the JVM"], false)
  ) },
});
