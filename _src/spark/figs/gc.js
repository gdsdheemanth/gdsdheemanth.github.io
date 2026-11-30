/* gc section diagrams */
Object.assign(FIGS, {
gc_heap: { t: "Where an executor's memory lives",
  cap: "The container holds the on-heap JVM heap (which the garbage collector scans), off-heap execution and storage memory (which it does not), and overhead for Python workers, thread stacks and native buffers.",
  svg: S("gch1", 330, "Executor container memory layout: JVM heap, off-heap memory, overhead",
    B(20, 20, 720, 290, "fill", [""], false) +
    T(30, 40, "Executor container (the size YARN or Kubernetes enforces)", "b") +
    B(36, 56, 440, 240, "box", [""], false) +
    T(46, 76, "JVM heap  (spark.executor.memory, scanned by the GC)", "b") +
    B(52, 90, 408, 44, "sp", ["Unified region: 60% of (heap - 300 MB)", "execution (shuffle, join, sort) + storage (cache)"]) +
    B(52, 142, 408, 32, "box", ["User memory: UDF objects, RDD records, metadata"]) +
    B(52, 182, 408, 28, "box", ["Reserved: 300 MB"]) +
    T(52, 232, "Young gen: short-lived row objects, die fast", "sm") +
    T(52, 250, "Old gen: hash maps, cached blocks, big collections", "sm") +
    T(52, 270, "Many live old objects = long marking and full GCs", "sm") +
    B(496, 56, 230, 74, "okf", ["Off-heap  (opt-in)", "spark.memory.offHeap.enabled", "spark.memory.offHeap.size"]) +
    T(500, 148, "Invisible to the collector.", "sm") +
    T(500, 164, "Holds execution pages (Tungsten),", "sm") +
    T(500, 180, "and storage if so configured.", "sm") +
    B(496, 200, 230, 96, "pr", ["Overhead", "spark.executor.memoryOverhead", "Python workers, thread stacks,", "netty buffers, JVM metadata"]) )
},
gc_diag: { t: "Reading the GC symptom",
  cap: "Start from the Spark UI: where the GC share is high decides whether to fix data layout, skew, task concurrency or the executor size before touching any JVM flag.",
  svg: S("gcd1", 300, "Decision flow from GC time symptom to fix",
    B(20, 20, 200, 44, "sp", ["GC Time / Duration", "above about 10%?"]) +
    A("gcd1", "M220 42 L260 42") +
    B(262, 20, 190, 44, "box", ["Stage page: GC quantiles", "all tasks or few?"]) +
    A("gcd1", "M357 64 L190 110") +
    A("gcd1", "M357 64 L570 110") +
    B(60, 112, 260, 56, "st", ["High on a few tasks", "Skew: salt, AQE skew join,", "split the hot key"]) +
    B(440, 112, 300, 56, "ka", ["High on all tasks", "Too much live data per task"]) +
    A("gcd1", "M590 168 L590 196") +
    B(440, 198, 300, 90, "okf", ["1 more partitions", "2 fewer cores per executor", "3 DataFrame, Kryo, no big UDF lists", "4 off-heap execution memory", "5 collector flags last"]) +
    B(60, 198, 260, 90, "box", ["Still pausing long on big heaps?", "Several 16 to 32 GB executors,", "test ZGC or Shenandoah,", "lower IHOP on G1"]) +
    A("gcd1", "M190 168 L190 196", "dash") )
},
gc_size: { t: "One huge executor versus several medium ones",
  cap: "Same node, same cores. A single 64 GB heap collects slowly and loses everything when it dies; four 16 GB heaps pause shorter and a loss costs a quarter of the work, but each pays its own overhead and cached copies.",
  svg: S("gcs1", 250, "Comparison of one large executor and four smaller executors on one node",
    T(190, 24, "One executor, 64 GB heap, 16 cores", "b", "middle") +
    B(40, 36, 300, 120, "ka", ["Heap 64 GB", "16 tasks share one heap", "full GC scans tens of GB", "one crash loses all 16 tasks"]) +
    T(570, 24, "Four executors, 16 GB heap, 4 cores", "b", "middle") +
    B(400, 36, 78, 120, "okf", ["16 GB", "4 tasks"]) +
    B(486, 36, 78, 120, "okf", ["16 GB", "4 tasks"]) +
    B(574, 36, 78, 120, "okf", ["16 GB", "4 tasks"]) +
    B(662, 36, 78, 120, "okf", ["16 GB", "4 tasks"]) +
    T(190, 186, "Pause: long, GC scales with live set", "sm", "middle") +
    T(570, 186, "Pause: short, each heap collects alone", "sm", "middle") +
    T(380, 220, "Trade-off: more JVM overhead, more broadcast and cache copies, more shuffle connections", "sm", "middle") )
}
});
