/* querypat section diagrams */
Object.assign(FIGS, {
querypat_levers: { t: "Four buckets of cost, in the order to attack them", cap: "A slow query is reviewed left to right. Each bucket has its own evidence in the plan or the UI, and its own family of rewrites.",
  svg: S("qpl1", 250, "Read, shuffle, compute and repeat as four ordered buckets of cost",
    B(20, 40, 160, 80, "sp", ["1. Read", "bytes from storage"], true) +
    A("qpl1", "M180 80 L205 80") +
    B(207, 40, 160, 80, "sp", ["2. Shuffle", "bytes over network"], true) +
    A("qpl1", "M367 80 L392 80") +
    B(394, 40, 160, 80, "sp", ["3. Compute", "CPU per row"], true) +
    A("qpl1", "M554 80 L579 80") +
    B(581, 40, 160, 80, "sp", ["4. Repeat", "same work twice"], true) +
    T(100, 145, "PartitionFilters", "mono", "middle") + T(100, 162, "PushedFilters, ReadSchema", "sm", "middle") +
    T(287, 145, "Exchange count", "mono", "middle") + T(287, 162, "semi join, one agg pass", "sm", "middle") +
    T(474, 145, "Python eval node", "mono", "middle") + T(474, 162, "built-ins, isEmpty", "sm", "middle") +
    T(661, 145, "ReusedExchange", "mono", "middle") + T(661, 162, "cache, write once", "sm", "middle") +
    T(380, 205, "Plan evidence on top, rewrite family below. Most wins sit on the left.", "sm", "middle")) },
querypat_prune: { t: "Three ways a scan skips data", cap: "Partition pruning drops whole directories from the path alone. Predicate pushdown skips row groups using min/max statistics. Column pruning decodes only the columns used. Filtering through a UDF or a cast keeps all three from helping.",
  svg: S("qpp1", 270, "Partition pruning, row group skipping and column pruning on a table",
    B(20, 30, 150, 40, "fill", ["event_date=11-02"], false) +
    B(20, 80, 150, 40, "okf", ["event_date=11-03"], true) +
    B(20, 130, 150, 40, "fill", ["event_date=11-04"], false) +
    T(95, 190, "1. PartitionFilters", "mono", "middle") + T(95, 208, "dirs skipped by name", "sm", "middle") +
    A("qpp1", "M170 100 L250 100") +
    B(252, 30, 220, 34, "fill", ["row group A: amount 1..90"], false) +
    B(252, 74, 220, 34, "okf", ["row group B: amount 80..400"], true) +
    B(252, 118, 220, 34, "fill", ["row group C: amount 5..60"], false) +
    T(362, 190, "2. PushedFilters: amount > 100", "mono", "middle") + T(362, 208, "min/max skips A and C", "sm", "middle") +
    A("qpp1", "M472 91 L550 91") +
    B(552, 40, 90, 34, "okf", ["user_id"], true) +
    B(552, 80, 90, 34, "okf", ["amount"], true) +
    B(648, 40, 96, 34, "fill", ["ua (unread)"], false) +
    B(648, 80, 96, 34, "fill", ["... 296 more"], false) +
    T(650, 190, "3. ReadSchema", "mono", "middle") + T(650, 208, "only used columns decoded", "sm", "middle") +
    T(380, 255, "A UDF or cast around the column leaves 2 and 3 empty: every row is decoded, then filtered.", "sm", "middle")) },
querypat_semi: { t: "Join plus distinct versus a semi join", cap: "Both plans answer which events belong to a user in the list. The inner join variant adds a hash exchange and two aggregates on top of the join. The semi join returns each event at most once and stops there.",
  svg: S("qps1", 270, "Plan comparison of inner join then distinct and left semi join",
    T(190, 24, "join, then distinct", "b", "middle") +
    B(100, 40, 180, 40, "sp", ["BroadcastHashJoin", "Inner"], false) +
    A("qps1", "M190 80 L190 100") +
    B(100, 102, 180, 36, "box", ["Project user_id"], false) +
    A("qps1", "M190 138 L190 156") +
    B(100, 158, 180, 36, "fill", ["HashAggregate (partial)"], false) +
    A("qps1", "M190 194 L190 212") +
    B(100, 214, 180, 36, "st", ["Exchange + HashAggregate"], true) +
    T(570, 24, "left_semi join", "b", "middle") +
    B(480, 40, 180, 40, "sp", ["BroadcastHashJoin", "LeftSemi"], false) +
    A("qps1", "M570 80 L570 100") +
    B(480, 102, 180, 36, "okf", ["each left row once"], true) +
    T(570, 170, "no extra Exchange", "sm", "middle") +
    T(570, 188, "no aggregate", "sm", "middle") +
    T(570, 206, "right columns not carried", "sm", "middle")) },
querypat_story: { t: "The shape of a performance story", cap: "Symptom, evidence, change, result and guardrail. Every number in the story should trace to a tool: the UI, the plan or a billing report.",
  svg: S("qpy1", 200, "Five-step performance story from symptom to guardrail",
    B(20, 50, 130, 70, "sp", ["Symptom", "SLA or user"], true) +
    A("qpy1", "M150 85 L165 85") +
    B(167, 50, 130, 70, "sp", ["Evidence", "UI, plan"], true) +
    A("qpy1", "M297 85 L312 85") +
    B(314, 50, 130, 70, "sp", ["Change", "one rewrite"], true) +
    A("qpy1", "M444 85 L459 85") +
    B(461, 50, 130, 70, "sp", ["Result", "before, after"], true) +
    A("qpy1", "M591 85 L606 85") +
    B(608, 50, 132, 70, "sp", ["Guardrail", "stops regress"], true) +
    T(380, 160, "One number points to the cause: bytes read, task skew, a Python node.", "sm", "middle")) }
});
