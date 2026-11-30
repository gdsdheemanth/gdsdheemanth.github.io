/* ft section diagrams */
Object.assign(FIGS, {
ft_protocol: { t: "The offset log and commit log protocol", cap: "Five steps per batch. The two log files are the only durable record of progress; the crash marks show which files exist at each failure point and what the restart does.",
  svg: S("ftp1", 300, "Micro-batch protocol with crash points",
    B(20, 30, 130, 50, "box", ["1 Plan batch N", "ask source"]) +
    A("ftp1", "M150 55 L172 55") +
    B(174, 30, 140, 50, "st", ["2 offsets/N", "write-ahead"]) +
    A("ftp1", "M314 55 L336 55") +
    B(338, 30, 130, 50, "sp", ["3 Process", "state vN"]) +
    A("ftp1", "M468 55 L490 55") +
    B(492, 30, 118, 50, "ka", ["4 Sink write"]) +
    A("ftp1", "M610 55 L632 55") +
    B(634, 30, 106, 50, "st", ["5 commits/N", "batch done"]) +
    T(244, 108, "A", "b tA", "middle") + T(402, 108, "B", "b tA", "middle") + T(551, 108, "C", "b tA", "middle") + T(687, 108, "D", "b tA", "middle") +
    A("ftp1", "M244 94 L244 84", "dash") + A("ftp1", "M402 94 L402 84", "dash") + A("ftp1", "M551 94 L551 84", "dash") + A("ftp1", "M687 94 L687 84", "dash") +
    B(20, 130, 170, 70, "fill", ["A: before offsets/N", "no trace; plan N again"]) +
    B(200, 130, 170, 70, "fill", ["B: after offsets/N", "re-run N, same range"]) +
    B(380, 130, 170, 70, "fill", ["C: sink done, no commit", "re-run N, sink sees N twice"]) +
    B(560, 130, 180, 70, "okf", ["D: after commits/N", "continue with N+1"]) +
    B(20, 222, 720, 52, "box", ["State store: version N is written in step 3 and is re-derived from version N-1 on replay", "so replaying N never double-counts an aggregate."])
  ) },

ft_sinks: { t: "A replayed batch meets three kinds of sink", cap: "On a replay after crash point C the same batch N arrives at the sink a second time. What happens next is decided by the sink, not by Spark.",
  svg: S("fts1", 310, "Replay versus sink type",
    B(20, 120, 130, 60, "st", ["Batch N", "same rows,", "same offsets"]) +
    A("fts1", "M150 150 L200 150 L200 56 L238 56", "stc") +
    A("fts1", "M150 150 L238 150", "stc") +
    A("fts1", "M150 150 L200 150 L200 244 L238 244", "stc") +
    B(240, 24, 220, 64, "ka", ["Kafka sink", "at-least-once", "no transaction"]) +
    B(240, 118, 220, 64, "okf", ["Idempotent sink", "same key or batch id", "overwrites itself"]) +
    B(240, 212, 220, 64, "okf", ["Transactional sink", "Delta, Iceberg, file log", "commit once or skip"]) +
    A("fts1", "M460 56 L500 56") + A("fts1", "M460 150 L500 150") + A("fts1", "M460 244 L500 244") +
    B(502, 24, 238, 64, "box", ["Duplicate records appear.", "Consumers dedupe on an event id."]) +
    B(502, 118, 238, 64, "box", ["Second write has no new effect.", "Costs: key design, upsert work."]) +
    B(502, 212, 238, 64, "box", ["Atomic visibility, no strays.", "Costs: table format, commit latency."])
  ) },

ft_foreachbatch: { t: "foreachBatch with a batch id", cap: "The batch id is stable across replays. Writing it into the same place, or recording it with the data, turns Spark's at-least-once call into an exactly-once effect.",
  svg: S("ftf1", 290, "foreachBatch idempotence patterns",
    B(20, 100, 150, 60, "st", ["foreachBatch", "(df, batch_id)"]) +
    A("ftf1", "M170 130 L214 130 L214 50 L250 50", "stc") +
    A("ftf1", "M170 130 L250 130", "stc") +
    A("ftf1", "M170 130 L214 130 L214 220 L250 220", "stc") +
    B(252, 20, 230, 60, "sp", ["Upsert by key", "MERGE on a unique id"]) +
    B(252, 100, 230, 60, "sp", ["Path per batch", "overwrite out/batch=ID"]) +
    B(252, 190, 230, 60, "sp", ["Version guard", "txnAppId + txnVersion"]) +
    A("ftf1", "M482 50 L520 50") + A("ftf1", "M482 130 L520 130") + A("ftf1", "M482 220 L520 220") +
    B(522, 20, 218, 60, "okf", ["Replay rewrites same rows", "needs key-addressable table"]) +
    B(522, 100, 218, 60, "okf", ["Replay replaces same files", "readers must read all parts"]) +
    B(522, 190, 218, 60, "okf", ["Replay is skipped", "Delta checks the pair"])
  ) },
});
