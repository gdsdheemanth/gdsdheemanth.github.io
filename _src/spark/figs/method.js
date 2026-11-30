/* method section diagrams */
Object.assign(FIGS, {
method_classify: { t: "From a slow stage to its cause", cap: "Open the slowest stage, then read its task summary metrics. The pattern across tasks (one outlier, all tasks spilling, all tasks tiny) names the bottleneck, and each bottleneck has its own first fix.",
  svg: S("mc1", 330, "Decision chart from stage symptoms to bottleneck and fix",
    B(280, 10, 200, 40, "pr", ["Slowest stage", "Stages tab, sort by duration"]) +
    A("mc1", "M380 50 L380 66") +
    B(250, 68, 260, 40, "box", ["Task summary: min / median / max"]) +
    A("mc1", "M300 108 L120 136") +
    A("mc1", "M380 108 L380 136") +
    A("mc1", "M460 108 L640 136") +
    B(20, 138, 200, 44, "sp", ["Max far above median", "few tasks hold the data"]) +
    B(280, 138, 200, 44, "sp", ["All tasks similar,", "spill or GC time high"]) +
    B(540, 138, 200, 44, "sp", ["All tasks similar,", "tiny or idle"]) +
    A("mc1", "M120 182 L120 206") +
    A("mc1", "M380 182 L380 206") +
    A("mc1", "M640 182 L640 206") +
    B(20, 208, 200, 36, "okf", ["Skew"], true) +
    B(280, 208, 200, 36, "okf", ["Partitions too big / memory"], true) +
    B(540, 208, 200, 36, "okf", ["Tiny tasks / I/O / driver"], true) +
    T(120, 266, "AQE skew join, salting,", "sm", "middle") + T(120, 282, "broadcast, hot-key split", "sm", "middle") +
    T(380, 266, "more partitions, filter earlier,", "sm", "middle") + T(380, 282, "fewer cores per executor", "sm", "middle") +
    T(640, 266, "AQE coalesce, compact files,", "sm", "middle") + T(640, 282, "prune, remove collect", "sm", "middle")
  ) },

method_node: { t: "Packing one worker node", cap: "A 16-core, 64 GB node: one core and 8 GB stay with the operating system and node daemons, the remaining 15 cores form three 5-core executors, and each 18.6 GB slice is split into heap and overhead so the container fits.",
  svg: S("mn1", 290, "One node split into OS reserve and three executors",
    B(20, 20, 720, 250, "box", [""]) +
    T(34, 40, "Node: 16 cores, 64 GB", "b") +
    B(34, 56, 110, 200, "fill", ["OS + daemons", "1 core", "8 GB"]) +
    B(158, 56, 184, 200, "sp", [""]) + T(250, 84, "Executor 1", "b", "middle") + T(250, 102, "5 cores", "sm", "middle") +
    B(352, 56, 184, 200, "sp", [""]) + T(444, 84, "Executor 2", "b", "middle") + T(444, 102, "5 cores", "sm", "middle") +
    B(546, 56, 184, 200, "sp", [""]) + T(638, 84, "Executor 3", "b", "middle") + T(638, 102, "5 cores", "sm", "middle") +
    B(168, 130, 164, 80, "okf", ["heap 16 GB", "execution + storage"]) +
    B(168, 214, 164, 34, "pr", ["overhead 1.6 GB"]) +
    B(362, 130, 164, 80, "okf", ["heap 16 GB", "execution + storage"]) +
    B(362, 214, 164, 34, "pr", ["overhead 1.6 GB"]) +
    B(556, 130, 164, 80, "okf", ["heap 16 GB", "execution + storage"]) +
    B(556, 214, 164, 34, "pr", ["overhead 1.6 GB"])
  ) },

method_container: { t: "What one executor container is made of", cap: "The resource manager sizes the container as heap plus overhead. Python workers, Netty buffers and off-heap memory live in the overhead, which is why PySpark jobs are killed for memory even when the heap looks healthy.",
  svg: S("mk1", 250, "Executor container layout: heap and overhead",
    B(20, 20, 720, 40, "box", ["Container = executor.memory + memoryOverhead (+ pyspark.memory)"]) +
    B(20, 80, 470, 70, "okf", ["JVM heap: spark.executor.memory"]) +
    B(20, 156, 230, 56, "sp", ["Unified memory", "0.6 of (heap - 300 MB)"]) +
    B(260, 156, 230, 56, "fill", ["User memory + reserved", "your objects, UDF state"]) +
    B(500, 80, 240, 70, "pr", ["Overhead: max(384 MB, 10%)", "Netty, off-heap, metaspace"]) +
    B(500, 156, 240, 56, "ka", ["Python workers", "spark.executor.pyspark.memory"]) +
    T(380, 238, "If the sum exceeds the container, the node manager kills it (exit 143, OOMKilled)", "sm", "middle")
  ) }
});
