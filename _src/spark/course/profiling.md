This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### When the UI is not enough

::: plain
The UI tells you *which* stage is slow and roughly why (skew, spill, GC). Profilers tell you *which code* inside a task is burning CPU or memory: a slow regular expression, an expensive UDF, a serializer, a lock. Use them when a stage is CPU-bound with no obvious data problem.
:::



### Profiling the JVM side

**Flame graphs with async-profiler.** async-profiler samples stack traces with very low overhead and produces flame graphs, where width means time spent. Attach it to an executor process, or start executors with it as a Java agent:

```text
--conf "spark.executor.extraJavaOptions=-agentpath:/opt/async-profiler/lib/libasyncProfiler.so=start,event=cpu,file=/tmp/exec-%p.html"
```

Reading the result: wide towers under `GeneratedClass...processNext` are your generated query code; wide towers in `java.util.regex` point to regex-heavy expressions; time in `UnsafeExternalSorter` or `ShuffleExternalSorter` means sorting and spilling; time in `PythonRunner` means waiting on Python workers.

**Java Flight Recorder (JFR)** is built into the JVM and records CPU samples, allocations, locks and GC with low overhead (`-XX:StartFlightRecording=...`); open the recording in JDK Mission Control.

**Thread dumps** from the Executors tab show what every thread is doing right now. Take two or three a few seconds apart for a stuck task: if the same frame appears every time (a socket read, a lock, a loop), that is where it is stuck.

**Heap dumps** at OOM (`-XX:+HeapDumpOnOutOfMemoryError`) analysed in Eclipse MAT show the objects filling the heap and what holds them.

### Profiling the Python side

Spark 4.0 unified Python UDF profiling:

```python
spark.conf.set("spark.sql.pyspark.udf.profiler", "perf")     # CPU, via cProfile
df.select(my_udf("x")).collect()
spark.profile.show(type="perf")       # per-UDF profile of where Python time went
spark.profile.dump("/tmp/profiles")   # save for later

spark.conf.set("spark.sql.pyspark.udf.profiler", "memory")   # line-by-line memory (needs memory-profiler)
```

Results are keyed by UDF id, so you can tell which of several UDFs is responsible. For code running on the **driver** (plan building, Python loops, pandas post-processing), use the usual Python tools: `cProfile`, **py-spy** (a sampling profiler you can attach to a running process without changing code), and **memray** for memory.

### Debugging, not just profiling

- **Read the Py4J error properly.** A `Py4JJavaError` (or `PySparkException`) in Python wraps the real JVM exception; scroll to `Caused by:`. Setting `spark.sql.pyspark.jvmStacktrace.enabled=true` shows the JVM stack trace together with the Python one.
- **Reproduce small.** Take a sample with the problematic keys (`df.filter(F.col("k").isin(bad_keys))`), run it in local mode, and debug normally.
- **Remote debugging.** The PySpark debugging guide shows how to attach a debugger to the driver and, with some setup, to executor-side Python workers.
- **Check the plan before profiling.** A profiler showing time in a sort may really be telling you that the plan has an unnecessary global sort.

### Check yourself

::: check
?? When would you reach for a profiler instead of the Spark UI?
When a stage is CPU-bound without obvious skew, spill or GC, and you need to know which code inside the tasks is expensive.

?? How do you find where a stuck task is blocked?
Take several thread dumps of its executor from the Executors tab and look for the frame that repeats.

?? How do you profile a slow Python UDF in Spark 4?
Set `spark.sql.pyspark.udf.profiler` to `perf` (or `memory`), run the query, and view the per-UDF results with `spark.profile.show()`.

?? What does a wide tower in `java.util.regex` in an executor flame graph suggest?
Regular-expression functions (such as `rlike` or `regexp_extract`) dominate CPU; simplify the patterns or use cheaper string functions.

?? A Python traceback ends in Py4J. Where is the real error?
In the wrapped Java exception's `Caused by:` section; enable `spark.sql.pyspark.jvmStacktrace.enabled` to see it fully.
:::

## JVM profiling

The essentials of this area, one topic at a time.

### async-profiler flame graphs on executors

Low-overhead sampling profiler that shows which JVM methods use CPU or allocate memory.

### Java Flight Recorder (JFR)

Built-in JVM profiling with low overhead, enabled through executor Java options.

### Thread dumps from the Executors tab for stuck tasks

Show exactly what a stuck task is doing, for example waiting on a network call or a lock.

### Heap dumps and analysis with Eclipse MAT

Find which objects fill the heap in an OOM.

## Python profiling

The essentials of this area, one topic at a time.

### Unified UDF profiler: `spark.sql.pyspark.udf.profiler` = perf or memory (4.0)

Profiles Python and pandas UDFs per UDF id, for CPU time or memory.

### `spark.profile.show()`, `spark.profile.dump()`

Show or save collected profiles from the session.

### Driver-side profiling with cProfile, py-spy, memray

For slow driver code such as loops building plans.

### Finding Python worker memory blowups in grouped pandas UDFs

Memory profiling shows which line allocates the most for a large group.

## Debugging

The essentials of this area, one topic at a time.

### Remote debugging PySpark driver and workers

Attach a debugger to the driver, or use the documented hooks to debug executor-side Python.

### Reproducing locally with sampled data

Reproduce logic bugs on a small sample in local mode before touching the cluster.

### Understanding Py4J and JVM stack traces in Python errors

A `Py4JJavaError` wraps the real JVM exception; read the `Caused by` section.

### `spark.sql.pyspark.jvmStacktrace.enabled`

Shows the JVM stack trace together with the Python one (off by default).
