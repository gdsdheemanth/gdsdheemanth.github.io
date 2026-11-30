/* library section diagrams */
Object.assign(FIGS, {
library_path: { t: "A reading path through the library", cap: "Start with the course lesson, then a story for a second explanation, then JerryLead for the shape of RDD, stage, shuffle and broadcast, then a Japila class page for exact names, and finally the source to confirm defaults. DataVidhya is a pre-interview calibration; Spark Succinctly is only for RDD beginners.",
  svg: S("lib1", 250, "Reading path from course lesson to Spark source",
    B(10, 40, 130, 56, "sp", ["1. Course lesson", "current behavior"]) +
    A("lib1", "M140 68 L164 68") +
    B(166, 40, 130, 56, "box", ["2. Story", "Vinod KC"]) +
    A("lib1", "M296 68 L320 68") +
    B(322, 40, 130, 56, "st", ["3. Picture", "JerryLead ch. 2-4, 7"]) +
    A("lib1", "M452 68 L476 68") +
    B(478, 40, 130, 56, "ka", ["4. Class page", "Japila books"]) +
    A("lib1", "M608 68 L632 68") +
    B(634, 40, 116, 56, "okf", ["5. Source", "config + tests"]) +
    A("lib1", "M699 96 L699 140 L75 140 L75 100", "dash") +
    T(380, 134, "found a disagreement: go back, then check JIRA", "sm", "middle") +
    B(166, 170, 200, 56, "pr", ["Week before interview", "DataVidhya: senior vs staff"]) +
    B(400, 170, 220, 56, "fill", ["Only if RDDs are new", "Spark Succinctly ch. 4"])
  ) },
library_which: { t: "Which source for which question", cap: "Each question has a first read and a source to verify with. Narratives explain why, class pages say exactly which class and step, and the source settles defaults and versions.",
  svg: S("lib2", 330, "Questions mapped to first read and verification",
    T(20, 22, "Question", "b") + T(330, 22, "Read first", "b") + T(560, 22, "Verify with", "b") +
    B(20, 34, 290, 36, "box", ["Why was hash shuffle replaced?"], false) + B(330, 34, 210, 36, "st", ["JerryLead ch. 4"], false) + B(560, 34, 180, 36, "okf", ["Shuffle lesson"], false) +
    B(20, 76, 290, 36, "box", ["Which class picks the writer?"], false) + B(330, 76, 210, 36, "ka", ["Japila Core"], false) + B(560, 76, 180, 36, "okf", ["SortShuffleManager"], false) +
    B(20, 118, 290, 36, "box", ["How do SQL phases chain?"], false) + B(330, 118, 210, 36, "ka", ["Japila SQL; Vinod KC"], false) + B(560, 118, 180, 36, "okf", ["QueryExecution"], false) +
    B(20, 160, 290, 36, "box", ["Why did my job go OOM?"], false) + B(330, 160, 210, 36, "sp", ["Vinod KC OOM guide"], false) + B(560, 160, 180, 36, "okf", ["Memory lesson, UI"], false) +
    B(20, 202, 290, 36, "box", ["What is this setting's default?"], false) + B(330, 202, 210, 36, "pr", ["Config docs"], false) + B(560, 202, 180, 36, "okf", ["ConfigBuilder entry"], false) +
    B(20, 244, 290, 36, "box", ["What does a staff answer add?"], false) + B(330, 244, 210, 36, "pr", ["DataVidhya page"], false) + B(560, 244, 180, 36, "okf", ["Design lessons"], false) +
    B(20, 286, 290, 36, "box", ["How does streaming commit a batch?"], false) + B(330, 286, 210, 36, "ka", ["Japila Streaming"], false) + B(560, 286, 180, 36, "okf", ["Fault-tolerance lesson"], false)
  ) }
});
