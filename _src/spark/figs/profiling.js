/* profiling section diagrams */
Object.assign(FIGS, {
profiling_ladder: { t: "From symptom to tool", cap: "Start with the Spark UI. Only the symptoms that the UI cannot explain move down to a profiler, and each symptom has one tool that fits.",
  svg: S("pfl1", 300, "Decision ladder from Spark UI symptom to profiling tool",
    B(20, 20, 200, 44, "sp", ["Spark UI and metrics", "which stage, which task"]) +
    A("pfl1", "M220 42 L270 42") +
    B(272, 20, 220, 44, "box", ["Data problem?", "skew, spill, GC, shuffle"]) +
    A("pfl1", "M492 42 L542 42", "dash") +
    B(544, 20, 196, 44, "okf", ["Fix it with the UI", "see skew, shuffle, gc"]) +
    T(20, 92, "JVM side: no data problem, the code inside the task is slow or stuck", "sm") +
    B(20, 100, 220, 56, "pr", ["CPU high, JVM code", "async-profiler or JFR"]) +
    B(270, 100, 220, 56, "pr", ["Task stuck, no progress", "2 or 3 thread dumps"]) +
    B(520, 100, 220, 56, "pr", ["Heap full or OOM", "heap dump, Eclipse MAT"]) +
    T(20, 186, "Python side", "sm") +
    B(20, 194, 220, 56, "st", ["Python UDF slow", "spark.profile perf"]) +
    B(270, 194, 220, 56, "st", ["Python memory grows", "memory profiler, memray"]) +
    B(520, 194, 220, 56, "st", ["Driver code slow", "cProfile or py-spy"]) +
    T(380, 280, "Profile one executor or one UDF at a time; whole-cluster profiling costs more than it teaches.", "sm", "middle")
  ) },

profiling_flame: { t: "Reading an executor flame graph", cap: "Each box is a stack frame; width is the share of samples that included it. Read from the bottom (callers) upward and look for the widest plateau, not the tallest tower.",
  svg: S("pff1", 300, "Flame graph structure with Spark specific towers",
    B(20, 238, 720, 30, "fill", ["Executor$TaskRunner.run   100% of samples"], false) +
    B(20, 204, 720, 30, "fill", ["ResultTask / ShuffleMapTask.runTask"], false) +
    B(20, 170, 520, 30, "sp", ["WholeStageCodegen ... processNext  (generated code)"], false) +
    B(544, 170, 196, 30, "st", ["PythonRunner  waiting"], false) +
    B(20, 136, 300, 30, "box", ["HashAggregate / Project"], false) +
    B(324, 136, 216, 30, "pr", ["UnsafeExternalSorter"], false) +
    B(20, 102, 200, 30, "okf", ["java.util.regex.Pattern"], false) +
    B(224, 102, 96, 30, "fill", ["Murmur3"], false) +
    B(324, 102, 216, 30, "pr", ["spill: writeSortedFile"], false) +
    B(20, 68, 130, 30, "okf", ["Matcher.find"], false) +
    T(40, 52, "wide plateau = hot path", "tA") +
    A("pff1", "M120 56 L120 66", "acc") +
    T(450, 90, "sorting and spilling", "sm", "middle") +
    T(642, 160, "time in Python workers", "sm", "middle") +
    T(380, 24, "samples taken about every 10 ms per thread; width = time", "sm", "middle")
  ) },

profiling_udf: { t: "Where each Python tool attaches", cap: "A Python UDF runs in a separate worker process fed with Arrow batches. The unified profiler wraps the UDF function inside that worker and ships the result back to the driver, keyed by UDF id.",
  svg: S("pfu1", 300, "Python UDF execution path and profiler attach points",
    B(20, 60, 190, 72, "sp", ["Executor JVM", "task thread", "serialize rows to Arrow"]) +
    A("pfu1", "M210 86 L290 86") +
    T(250, 76, "batches", "sm", "middle") +
    B(292, 30, 220, 130, "st", ["Python worker process", "call UDF per row or batch", "serialize result"]) +
    B(312, 124, 180, 26, "okf", ["cProfile around the UDF"], false) +
    A("pfu1", "M292 112 L210 112") +
    B(540, 60, 200, 72, "pr", ["Driver profile store", "spark.profile.show()", "spark.profile.dump(path)"]) +
    A("pfu1", "M512 124 L540 104", "dash") +
    T(380, 190, "Tools outside the UDF", "b", "middle") +
    B(20, 204, 220, 56, "box", ["Thread dump of JVM", "task waits in PythonRunner"]) +
    B(270, 204, 220, 56, "box", ["py-spy dump --pid", "attach to the worker pid"]) +
    B(520, 204, 220, 56, "box", ["memray, memory profiler", "heap growth in the worker"]) +
    A("pfu1", "M130 204 L130 134", "dash") +
    A("pfu1", "M380 204 L380 162", "dash") +
    A("pfu1", "M630 204 L440 162", "dash") +
    T(380, 286, "A slow UDF can be the worker (CPU), the batch size (overhead) or the JVM waiting for it (no data).", "sm", "middle")
  ) }
});
