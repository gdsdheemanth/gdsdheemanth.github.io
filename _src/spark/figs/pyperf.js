/* pyperf section diagrams */
Object.assign(FIGS, {
pyperf_path: { t: "Crossing the JVM to Python boundary", cap: "A Python UDF forces every row through a local socket between the executor JVM and a Python worker process. Classic UDFs send small pickled batches and run the function per row; Arrow transfers move columns in large batches, and a pandas UDF also runs the function once per batch.",
  svg: S("pyp1", 330, "JVM to Python worker data path, pickle versus Arrow",
    B(20, 40, 170, 56, "box", ["Executor JVM", "rows as UnsafeRow"]) +
    B(570, 40, 170, 56, "sp", ["Python worker", "runs the UDF"]) +
    T(380, 30, "local socket (same host)", "sm", "middle") +
    T(20, 128, "Classic pickle UDF", "b") +
    A("pyp1", "M190 150 L570 150", "acc") +
    B(230, 134, 40, 32, "fill", ["r"], false) + B(280, 134, 40, 32, "fill", ["r"], false) + B(330, 134, 40, 32, "fill", ["r"], false) +
    T(470, 128, "100 rows per batch", "sm") +
    A("pyp1", "M570 178 L190 178", "dash") +
    T(380, 196, "per row: unpickle, call, pickle", "sm", "middle") +
    T(20, 232, "Arrow UDF or pandas UDF", "b") +
    A("pyp1", "M190 252 L570 252", "stc") +
    B(260, 238, 200, 30, "okf", ["column batch, 10,000 rows"], false) +
    A("pyp1", "M570 282 L190 282", "dash") +
    T(380, 304, "pandas UDF: one call per batch; Arrow-optimized @udf still loops per row", "sm", "middle")
  ) },

pyperf_mem: { t: "Where Python memory lives in a container", cap: "The resource manager kills the container when the sum of all processes exceeds its limit. Python workers are separate processes, so they sit outside the JVM heap. Without spark.executor.pyspark.memory they compete with other off-heap users for the overhead allowance.",
  svg: S("pyp2", 330, "Executor container memory layout with Python workers",
    T(20, 30, "Default: Python shares the overhead allowance", "b") +
    B(20, 42, 330, 50, "sp", ["JVM heap", "spark.executor.memory"]) +
    B(350, 42, 230, 50, "fill", ["memoryOverhead", "off-heap, Netty, Python"]) +
    B(580, 42, 160, 50, "bad", ["Python grows", "kill at limit"], false) +
    T(20, 128, "Explicit: Python gets its own budget", "b") +
    B(20, 140, 300, 50, "sp", ["JVM heap", "spark.executor.memory"]) +
    B(320, 140, 140, 50, "fill", ["memoryOverhead", "JVM off-heap"]) +
    B(460, 140, 280, 50, "okf", ["spark.executor.pyspark.memory", "Python limit, added to request"]) +
    A("pyp2", "M20 214 L740 214", "dash") +
    T(380, 234, "container request = heap + overhead + pyspark.memory", "sm", "middle") +
    B(20, 256, 340, 50, "box", ["Python worker 1", "Arrow batch + pandas copy"]) +
    B(400, 256, 340, 50, "box", ["Python worker 2", "one per concurrent task"])
  ) },

pyperf_jobs: { t: "Driver loop versus thread pool", cap: "A plain loop submits one job at a time, so most executor cores sit idle between small stages. Threads submit independent jobs concurrently and the scheduler (FIFO or FAIR) shares the slots. The driver still plans every job; one bigger query avoids that cost altogether.",
  svg: S("pyp3", 290, "Sequential driver loop compared with concurrent threads",
    T(20, 30, "Loop: jobs run one after another", "b") +
    B(20, 42, 150, 34, "sp", ["job A"], false) + B(180, 42, 150, 34, "sp", ["job B"], false) +
    B(340, 42, 150, 34, "sp", ["job C"], false) + B(500, 42, 150, 34, "sp", ["job D"], false) +
    A("pyp3", "M20 94 L740 94", "dash") + T(740, 112, "time", "sm", "end") +
    T(20, 150, "Thread pool (4 threads): jobs overlap", "b") +
    B(20, 162, 150, 28, "okf", ["thread 1: job A"], false) +
    B(20, 194, 150, 28, "okf", ["thread 2: job B"], false) +
    B(20, 226, 150, 28, "okf", ["thread 3: job C"], false) +
    B(20, 258, 150, 28, "okf", ["thread 4: job D"], false) +
    A("pyp3", "M180 224 L360 224", "acc") +
    B(370, 190, 370, 66, "box", ["One SparkContext, one scheduler", "tasks of all four jobs share executor cores"])
  ) }
});
