/* joins section diagrams */
Object.assign(FIGS, {
joins_types: { t: "Six join types on the same two tables", cap: "Asha matches orders 10 and 11. Ben and Chen have no order, and order 12 belongs to a user who does not exist. The join type decides which of the unmatched rows survive and whether left rows can repeat.",
  svg: S("jt1", 310, "Two small tables and the output of each join type",
    T(80, 24, "users", "b tA", "middle") +
    T(680, 24, "orders", "b tS", "middle") +
    B(20, 34, 120, 28, "okf", ["uid 1  Asha"], false) +
    B(20, 70, 120, 28, "fill", ["uid 2  Ben"], false) +
    B(20, 106, 120, 28, "fill", ["uid 3  Chen"], false) +
    B(620, 34, 120, 28, "okf", ["oid 10  uid 1"], false) +
    B(620, 70, 120, 28, "okf", ["oid 11  uid 1"], false) +
    B(620, 106, 120, 28, "fill", ["oid 12  uid 4"], false) +
    A("jt1", "M140 48 L618 48") +
    A("jt1", "M140 52 L618 82") +
    T(380, 40, "ON users.uid = orders.uid", "sm", "middle") +
    T(380, 126, "Ben, Chen and order 12 have no partner", "sm", "middle") +
    B(20, 156, 224, 56, "sp", ["inner: 2 rows", "Asha x2"]) +
    B(268, 156, 224, 56, "sp", ["left: 4 rows", "Asha x2, Ben and Chen null-padded"]) +
    B(516, 156, 224, 56, "sp", ["right: 3 rows", "Asha x2, order 12 null name"]) +
    B(20, 224, 224, 56, "st", ["full: 5 rows", "all of the above together"]) +
    B(268, 224, 224, 56, "okf", ["left_semi: 1 row", "Asha once, users columns only"]) +
    B(516, 224, 224, 56, "okf", ["left_anti: 2 rows", "Ben, Chen, users columns only"])
  ) },

joins_traps: { t: "Three silent ways a join changes the row count", cap: "Duplicate keys multiply rows, null keys never match, and a type mismatch rewrites the join key with a cast on both sides. None of them raises an error, so check the Spark UI row counts and the plan.",
  svg: S("jtr1", 290, "Many-to-many explosion, null keys and type mismatch",
    B(8, 8, 240, 274, "fill", [""], false) +
    T(128, 32, "Many-to-many", "b tA", "middle") +
    B(24, 48, 96, 40, "box", ["left, k=7", "1,000 rows"]) +
    B(136, 48, 96, 40, "box", ["right, k=7", "1,000 rows"]) +
    A("jtr1", "M72 88 L110 132") +
    A("jtr1", "M184 88 L146 132") +
    B(48, 134, 160, 44, "ka", ["output, k=7", "1,000,000 rows"]) +
    T(128, 204, "every pair is emitted", "sm", "middle") +
    T(128, 224, "fix: dedupe or aggregate", "sm", "middle") +
    T(128, 244, "one side before the join", "sm", "middle") +
    B(260, 8, 240, 274, "fill", [""], false) +
    T(380, 32, "Null keys", "b tS", "middle") +
    B(276, 48, 96, 40, "box", ["left", "k = NULL"]) +
    B(388, 48, 96, 40, "box", ["right", "k = NULL"]) +
    T(380, 114, "NULL = NULL is unknown", "sm", "middle") +
    T(380, 132, "so no pair matches", "sm", "middle") +
    B(300, 148, 160, 44, "sp", ["inner: both rows vanish", "outer: padded with nulls"], false) +
    T(380, 220, "in a shuffle, all NULL keys", "sm", "middle") +
    T(380, 238, "also land in one partition", "sm", "middle") +
    T(380, 260, "fix: eqNullSafe or filter first", "sm", "middle") +
    B(512, 8, 240, 274, "fill", [""], false) +
    T(632, 32, "Type mismatch", "b tP", "middle") +
    B(528, 48, 96, 40, "box", ["id STRING", "'007', '7'"]) +
    B(640, 48, 96, 40, "box", ["id INT", "7"]) +
    A("jtr1", "M576 88 L576 112") +
    A("jtr1", "M688 88 L688 112") +
    B(528, 114, 208, 40, "pr", ["cast both sides", "to bigint"], false) +
    T(632, 182, "'007' and '7' both match 7", "sm", "middle") +
    T(632, 202, "cast on the column can block", "sm", "middle") +
    T(632, 220, "pushdown and bucket reuse", "sm", "middle") +
    T(632, 244, "fix: cast one side explicitly,", "sm", "middle") +
    T(632, 262, "keep the stored type", "sm", "middle")
  ) },

joins_asof: { t: "Range joins and ASOF: match each trade to the latest earlier quote", cap: "A plain range condition makes Spark compare many pairs. ASOF JOIN (Spark 4.3, behind spark.sql.join.asofJoin.enabled) keeps at most one match per left row: the closest right row at or before it. It is planned as a sort-merge on the equality key plus the ordering column. The quote at t=30 is in the future of every trade, so it is never chosen.",
  svg: S("jas1", 300, "Timeline of quotes and trades with ASOF matching",
    B(40, 36, 80, 40, "sp", ["quote", "t=1  p=10"]) +
    B(220, 36, 80, 40, "sp", ["quote", "t=10  p=11"]) +
    B(420, 36, 80, 40, "sp", ["quote", "t=20  p=12"]) +
    B(620, 36, 80, 40, "fill", ["quote", "t=30  p=13"]) +
    A("jas1", "M80 76 L80 120", "dash") +
    A("jas1", "M260 76 L260 120", "dash") +
    A("jas1", "M460 76 L460 120", "dash") +
    A("jas1", "M660 76 L660 120", "dash") +
    '<path class="ln" d="M30 130 L730 130"/>' +
    T(736, 134, "time", "sm") +
    B(120, 196, 80, 40, "st", ["trade", "t=5"]) +
    B(260, 196, 80, 40, "st", ["trade", "t=12"]) +
    B(520, 196, 80, 40, "st", ["trade", "t=25"]) +
    A("jas1", "M160 196 L160 168 L80 168 L80 136", "acc") +
    A("jas1", "M300 196 L300 168 L260 168 L260 136", "acc") +
    A("jas1", "M560 196 L560 168 L460 168 L460 136", "acc") +
    T(380, 266, "match: same symbol, quote time <= trade time, latest wins", "sm", "middle") +
    T(380, 286, "Plan: SortMergeAsOfJoin on (symbol), ordered by (time)", "mono", "middle")
  ) }
});
