/* testing section diagrams */
Object.assign(FIGS, {
testing_pyramid: { t: "The test pyramid for a Spark job", cap: "Many fast unit tests on pure functions at the base, fewer integration tests on small realistic data above them, and a few staging comparisons at the top. Cost and run time grow upwards; the number of tests shrinks.",
  svg: S("tpy1", 270, "Test pyramid for Spark code",
    B(230, 14, 300, 50, "pr", ["Staging run", "sampled day, compared with last release"]) +
    B(150, 76, 460, 54, "st", ["Integration tests", "real formats, catalog, Kafka and MinIO containers"]) +
    B(70, 142, 620, 54, "sp", ["Unit tests in local mode", "pure DataFrame functions, 3 to 10 rows each, shared session"]) +
    B(70, 208, 620, 40, "okf", ["Pure Python tests, lint, types, schema contracts"], true) +
    T(722, 44, "few", "sm", "middle") + T(722, 108, "some", "sm", "middle") + T(722, 172, "many", "sm", "middle") +
    T(722, 232, "most", "sm", "middle")
  ) },

testing_boundary: { t: "Where the test boundary sits", cap: "The job reads and writes through a thin main. Everything between read and write is a chain of pure functions, each of which a test can call with a hand-built DataFrame and compare with expected rows.",
  svg: S("tbd1", 250, "I/O at the edges, pure functions in the middle",
    B(20, 30, 130, 56, "box", ["Read tables", "spark.table(...)"]) +
    A("tbd1", "M150 58 L200 58") +
    B(202, 30, 130, 56, "sp", ["dedupe(df)", "pure"]) +
    A("tbd1", "M332 58 L372 58") +
    B(374, 30, 130, 56, "sp", ["enrich(df, fx)", "pure"]) +
    A("tbd1", "M504 58 L544 58") +
    B(546, 30, 100, 56, "sp", ["flag(df)", "pure"]) +
    A("tbd1", "M646 58 L666 58") +
    B(668, 30, 78, 56, "box", ["Write", "table"]) +
    T(20, 20, "main(): thin wiring, covered by an integration test", "sm") +
    B(202, 140, 130, 50, "okf", ["Test", "3 rows in, 2 out"]) + A("tbd1", "M267 140 L267 88", "stc") +
    B(374, 140, 130, 50, "okf", ["Test", "null and tie cases"]) + A("tbd1", "M439 140 L439 88", "stc") +
    B(546, 140, 100, 50, "okf", ["Test", "edge cases"]) + A("tbd1", "M596 140 L596 88", "stc") +
    T(380, 222, "each test: createDataFrame, call function, assertDataFrameEqual", "sm", "middle")
  ) },

testing_stream: { t: "A deterministic streaming test", cap: "The test writes files into a temporary folder, starts the query with a memory sink, waits with processAllAvailable, asserts, then adds a second file to simulate the next micro-batch. The checkpoint lives in tmp_path too.",
  svg: S("tsm1", 280, "Streaming test with file source and memory sink",
    B(20, 40, 140, 56, "box", ["tmp_path/in", "file 1, then file 2"]) +
    A("tsm1", "M160 68 L206 68") +
    B(208, 40, 160, 56, "st", ["Streaming query", "dropDuplicates"]) +
    A("tsm1", "M368 68 L414 68") +
    B(416, 40, 140, 56, "fill", ["memory sink", "table dedup_out"]) +
    A("tsm1", "M556 68 L602 68") +
    B(604, 40, 140, 56, "okf", ["assert", "spark.table(...)"]) +
    B(208, 128, 160, 44, "box", ["tmp_path/chk", "offsets and state"]) + A("tsm1", "M288 128 L288 98", "dash") +
    B(300, 200, 280, 44, "pr", ["processAllAvailable()", "block until input is committed"]) +
    A("tsm1", "M440 200 L440 98", "kac") +
    T(20, 140, "1. write file 1", "sm") + T(20, 160, "2. start query, wait", "sm") + T(20, 180, "3. assert", "sm") + T(20, 200, "4. add file 2, wait, assert", "sm")
  ) }
});
