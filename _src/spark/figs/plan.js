/* plan section diagrams */
Object.assign(FIGS, {
plan_timeline: { t: "The 12 weeks at a glance", cap: "Four blocks run in order. Three habits start on the way and never stop: two coding problems a day from week 2, one timed system design a week from week 6, and one data model plus one story a week from week 8.",
  svg: S("plt1", 290, "Twelve week timeline with three recurring habits",
    (function(){ var s = ""; for (var i = 0; i < 12; i++) { s += T(78 + i * 56, 24, "W" + (i + 1), "sm", "middle"); } return s; })() +
    B(50, 36, 224, 34, "sp", ["Foundations and internals"], true) +
    B(274, 74, 168, 34, "st", ["Performance, failures"], true) +
    B(442, 112, 224, 34, "ka", ["Streaming and Kafka"], true) +
    B(666, 150, 56, 34, "pr", ["Mocks"], true) +
    T(40, 60, "1-4", "sm", "end") + T(264, 98, "5-7", "sm", "end") + T(432, 136, "8-11", "sm", "end") + T(656, 174, "12", "sm", "end") +
    B(106, 196, 616, 24, "fill", ["Two coding problems a day (from week 2)"], false) +
    B(330, 224, 392, 24, "fill", ["One timed 45 minute design a week (from week 6)"], false) +
    B(442, 252, 280, 24, "fill", ["Data model + story a week (from week 8)"], false)
  ) },

plan_loop: { t: "The loop for every topic", cap: "A topic is done when you can explain it aloud for a minute, not when you have read it. Gaps found while explaining go into a notes file and come back in the next review slot.",
  svg: S("pll1", 230, "Five step study loop",
    B(24, 40, 120, 64, "box", ["1. Read", "the lesson"]) +
    A("pll1", "M144 72 L172 72") +
    B(172, 40, 120, 64, "sp", ["2. Run it", "plan + Spark UI"]) +
    A("pll1", "M292 72 L320 72") +
    B(320, 40, 120, 64, "st", ["3. Explain", "aloud, no notes"]) +
    A("pll1", "M440 72 L468 72") +
    B(468, 40, 120, 64, "ka", ["4. Check", "yourself"]) +
    A("pll1", "M588 72 L616 72") +
    B(616, 40, 120, 64, "pr", ["5. Log gaps", "notes file"]) +
    A("pll1", "M676 104 L676 150 L84 150 L84 106", "dash") +
    T(380, 142, "gap found: review it in the next session", "sm", "middle") +
    B(180, 170, 400, 40, "okf", ["Tick the topic only when step 3 holds for a minute"], false)
  ) },

plan_week: { t: "What a typical week costs", cap: "About 19 hours: five weekday sessions of 2 hours and two weekend sessions of 4 to 5 hours. A weekday splits into review, new material, one drill and a short log.",
  svg: S("plw1", 250, "Weekly time budget",
    B(20, 36, 76, 70, "box", ["Mon", "2 h"]) +
    B(96, 36, 76, 70, "box", ["Tue", "2 h"]) +
    B(172, 36, 76, 70, "box", ["Wed", "2 h"]) +
    B(248, 36, 76, 70, "box", ["Thu", "2 h"]) +
    B(324, 36, 76, 70, "box", ["Fri", "2 h"]) +
    B(400, 36, 160, 70, "sp", ["Sat 4 h", "hard topic + design"]) +
    B(560, 36, 180, 70, "st", ["Sun 5 h", "mock, story, review"]) +
    T(380, 26, "one week, width proportional to hours", "sm", "middle") +
    T(20, 146, "One weekday session (120 minutes)", "b") +
    B(20, 156, 120, 40, "fill", ["review 20"], false) +
    B(140, 156, 360, 40, "sp", ["new material 60"], false) +
    B(500, 156, 180, 40, "ka", ["drill 30"], false) +
    B(680, 156, 60, 40, "pr", ["log 10"], false) +
    T(380, 224, "The weekend hours total 9, so a week is about 19 hours and 12 weeks is about 230", "sm", "middle")
  ) }
});
