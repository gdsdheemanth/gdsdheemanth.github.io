/* dataerr section diagrams */
Object.assign(FIGS, {
dataerr_where: { t: "Where each data failure surfaces", cap: "A query meets data problems at four points. Planning errors need no data at all. Scan errors depend on the files. Evaluation errors depend on values. Write errors depend on the target table. Silent bugs pass all four points and are only visible in the result.",
  svg: S("dae1", 330, "Four stages of a query with the errors each one raises and the silent bugs that pass through",
    B(20, 20, 160, 44, "sp", ["1. Analysis", "driver, no data read"], true) +
    B(205, 20, 160, 44, "sp", ["2. Scan", "executors read files"], true) +
    B(390, 20, 160, 44, "sp", ["3. Evaluation", "expressions per row"], true) +
    B(575, 20, 165, 44, "sp", ["4. Write", "table or files"], true) +
    A("dae1", "M180 42 L203 42") + A("dae1", "M365 42 L388 42") + A("dae1", "M550 42 L573 42") +
    B(20, 84, 160, 112, "box", ["UNRESOLVED_COLUMN", "AMBIGUOUS_REFERENCE", "unionByName", "column missing"]) +
    B(205, 84, 160, 112, "box", ["FAILED_READ_FILE", "type mismatch", "corrupt file", "file not found"]) +
    B(390, 84, 160, 112, "box", ["CAST_INVALID_INPUT", "DIVIDE_BY_ZERO", "ARITHMETIC_OVERFLOW", "CANNOT_PARSE_TIMESTAMP"]) +
    B(575, 84, 165, 112, "box", ["INCOMPATIBLE_DATA", "_FOR_TABLE", "INSERT_COLUMN_", "ARITY_MISMATCH"]) +
    A("dae1", "M100 64 L100 82") + A("dae1", "M285 64 L285 82") + A("dae1", "M470 64 L470 82") + A("dae1", "M657 64 L657 82") +
    T(20, 222, "Loud: the job stops and names the cause", "b") +
    B(20, 240, 720, 74, "fill", ["Silent: same four stages succeed, the result is wrong", "null keys dropped, duplicate keys multiplied, tied rows picked at random,", "ignored corrupt files, renamed column read as null, time zone shifted"]) +
    A("dae1", "M700 196 L700 238", "dash")
  ) },

dataerr_tz: { t: "One string, two session time zones", cap: "A timestamp string without a zone is read in the session time zone, so the same text becomes two different instants. The reverse also holds: one stored instant becomes different calendar dates depending on the zone used to display or truncate it.",
  svg: S("dae2", 320, "Same timestamp string cast under UTC and New York session time zones",
    B(20, 110, 170, 54, "box", ["'2026-03-08 12:00:00'", "no zone in the text"]) +
    A("dae2", "M190 125 L250 70") + A("dae2", "M190 150 L250 205") +
    B(252, 40, 190, 60, "sp", ["session UTC", "12:00 UTC"]) +
    B(252, 175, 190, 60, "st", ["session America/New_York", "12:00 EDT = 16:00 UTC"]) +
    A("dae2", "M442 70 L505 70") + A("dae2", "M442 205 L505 205") +
    B(507, 40, 233, 60, "okf", ["epoch 1772971200"]) +
    B(507, 175, 233, 60, "okf", ["epoch 1772985600"]) +
    T(623, 142, "4 hours apart: every join and", "sm", "middle") +
    T(623, 158, "dedup on this column differs", "sm", "middle") +
    B(20, 262, 720, 44, "fill", ["Reverse case: instant 02:00 UTC on 8 March is date 2026-03-08 in UTC but 2026-03-07 in New York"], false)
  ) },

dataerr_joins: { t: "How a join loses and multiplies rows", cap: "Top: keys 1, null and 2 joined to keys 1 and null. null never equals null, so an inner join keeps one row, a null-safe join keeps two, and a left join keeps all three. Bottom: a key that appears twice on one side and three times on the other produces six rows.",
  svg: S("dae3", 330, "Null keys dropped by inner join and duplicate keys multiplied",
    T(20, 22, "Nulls", "b") +
    B(20, 34, 110, 30, "box", ["L: 1, null, 2"]) + B(20, 70, 110, 30, "box", ["R: 1, null"]) +
    A("dae3", "M130 49 L200 49") + A("dae3", "M130 85 L200 85") +
    B(202, 34, 160, 66, "sp", ["a.k = b.k", "inner: 1 row", "left: 3 rows"]) +
    B(382, 34, 190, 66, "okf", ["a.k <=> b.k", "inner: 2 rows", "null matches null"]) +
    B(592, 34, 148, 66, "st", ["NOT IN (1, null)", "returns 0 rows"]) +
    T(20, 142, "Duplicates", "b") +
    B(20, 154, 160, 56, "box", ["L key 1 x 2 rows", "(1,a) (1,b)"]) +
    B(20, 218, 160, 56, "box", ["R key 1 x 3 rows", "(1,p) (1,q) (1,r)"]) +
    A("dae3", "M180 182 L270 220") + A("dae3", "M180 246 L270 232") +
    B(272, 190, 130, 62, "st", ["join on k", "2 x 3 = 6 rows"]) +
    A("dae3", "M402 221 L450 221") +
    B(452, 190, 288, 62, "fill", ["sum(amount) over the result", "counts each order 3 times"]) +
    T(380, 310, "Guards: count before and after, assert key uniqueness, use <=> or coalesce only on purpose", "sm", "middle")
  ) }
});
