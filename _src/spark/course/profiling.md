This section is for engineers who can already read the Spark UI and want to go one level lower: from "this stage is slow" to "this line of code, this lock or this allocation is the reason". It assumes [Monitoring, metrics and history](#metrics) (stage and task metrics, the Executors tab, the history server), [Tungsten, code generation and columnar execution](#tungsten) (what generated code looks like in a stack trace) and [Python runtime and execution](#pyruntime) (the separate Python worker process and the JVM to Python hand-off). Senior interviews like this topic because it separates people who guess from people who measure: a good answer names the tool, the evidence it produces and the decision that follows.

**What you will be able to do afterwards**

- Decide in one minute whether a slow job needs a profiler at all, and pick the right one: async-profiler or JFR for CPU and allocation, thread dumps for stuck tasks, heap dumps for memory, the Spark profiler for Python UDFs, py-spy or cProfile for driver code.
- Attach async-profiler or JFR to an executor on YARN or Kubernetes, and read the resulting flame graph for Spark-specific patterns (generated code, regular expressions, sorting and spilling, waiting on Python).
- Take and read thread dumps and heap dumps, and explain why a heap dump must be planned before an out-of-memory failure, not after.
- Profile Python and pandas UDFs with `spark.sql.pyspark.udf.profiler`, read the per-UDF output, and find memory blow-ups in grouped pandas UDFs.
- Read a Python error that wraps a JVM exception, turn on the JVM stack trace, reproduce a failure on a small sample and attach a debugger when needed.

**The mental model.** The Spark UI measures at the level of stages and tasks: time, bytes, spill, garbage collection. A profiler measures at the level of stack frames: it asks "what is every thread doing right now?" many times a second and counts the answers. The UI therefore tells you *where* time goes in the plan, and a profiler tells you *why* inside a task. Because profiling is more expensive and slower to interpret than reading metrics, it is the second step, not the first: confirm there is no data problem (skew, spill, garbage collection, too many small tasks) in the UI, and only then profile. There are two worlds to profile, the JVM (executors and the driver) and Python (UDF workers and driver scripts), and they use different tools.

[[fig:profiling_ladder]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Finding the expensive code

This group covers the JVM side of CPU profiling. The first topic is the method: when a profiler is the right tool and how to take a sample that means something. The second is the two practical profilers, async-profiler and Java Flight Recorder, and how to attach them to executors that you do not control directly.

### When a profiler is the right tool

::: plain
The Spark UI is the dashboard of a car: it shows speed, fuel and engine temperature. A profiler is the mechanic's scanner plugged into the engine: it shows which cylinder is misfiring. You only plug it in once the dashboard has told you the engine, not the road, is the problem.
:::

**What the UI cannot tell you.** A stage's task table shows duration, input size, shuffle read and write, spill and GC time. When one of those is out of line, you already know the fix family: skew (see [Skew and straggler tasks](#skew)), spill (see [Memory management](#memory)), GC (see [Garbage collection](#gc)), small files or too many partitions. When none of them is, and the tasks are simply slow while using CPU, the time is spent in code: a regular expression, a serializer, a hash function, a user-defined function, a lock, a call to an external service. The UI has no column for that, which is the gap profilers fill.

**The sequence that avoids wasted effort.**

1. Find the slow stage in the UI and read its summary metrics, comparing the median and the maximum task. A large gap points to skew, not to slow code.
2. Check spill, GC time, shuffle fetch wait and input size per task. If any of these is high, fix it first.
3. Check the plan (the SQL tab, or `explain()`) for avoidable work: a sort the query never needed, a Python UDF that has a built-in equivalent, a Cartesian-style join. A profiler pointed at an unnecessary sort will faithfully tell you that sorting is slow.
4. Only then profile, and profile one thing: one executor for JVM code, one UDF for Python code. The goal is a hypothesis you can test, such as "28 percent of samples are in `java.util.regex`".

**Sampling, not tracing.** Both async-profiler and Java Flight Recorder are *sampling* profilers. Every few milliseconds they capture the stack of each running thread and count how often each frame appears. The width of a frame in the final picture is the share of samples that contained it. The advantage is low overhead, typically a few percent, so it is safe on a production executor. The cost is statistical noise: very short functions may never be sampled, and a profile of ten seconds gives rough numbers. Sample for long enough (30 to 60 seconds of steady work) and read the broad shapes, not single-digit percentages.

**Choosing what to sample.** A profile has a *mode*, and the mode decides which question it answers.

| Mode | Counts | Answers | Typical Spark use |
| --- | --- | --- | --- |
| CPU | Stacks of threads that are running on a core | Which code burns CPU? | Slow expression, serializer, hash, regex |
| Wall clock | Stacks of all threads, running or not | Where does a thread spend elapsed time? | Tasks that wait on I/O, locks, Python workers |
| Allocation | Stacks at object allocation | Who creates the garbage? | High GC time, memory pressure |
| Lock | Stacks of threads blocked on monitors | Which lock is contended? | Slow shared structure, many tasks per executor |

A CPU profile of a task that is mostly waiting looks almost empty, which is itself a finding: the task is not CPU-bound, so a wall-clock profile or a thread dump is the next step.

> **Pitfall:** Profiling a local-mode run and trusting it for the cluster. Local mode has no network shuffle, one JVM, different serializer and I/O paths. Profile an executor of the real job, or at least a representative slice of real data.

> **Tip:** Profile a task that is representative, not the longest one. The straggler is often a skew or data issue; the median task shows what the code costs in general.

::: deeper
**Safepoint bias and why async-profiler exists.** Older JVM profilers sampled threads only at *safepoints*, the places where the JVM can pause a thread safely (loop back-edges, method returns). Code between safepoints, such as a tight counted loop, is invisible, and the profile blames whatever happens to contain the next safepoint. async-profiler avoids this by using the operating system's signal mechanism (`perf_events`, or a timer signal) and the JVM's `AsyncGetCallTrace` interface to sample at arbitrary points, with native frames included. Java Flight Recorder is built into the JVM and samples without that bias for the common paths. This matters in Spark because the hot code is exactly tight generated loops, where a safepoint-biased profile is misleading.

**Why generated code shows up as `GeneratedClass`.** With whole-stage code generation (see [Tungsten, code generation and columnar execution](#tungsten)), a whole chain of operators is compiled into one class and one `processNext` method. A flame graph therefore shows a wide `GeneratedIteratorForCodegenStageN.processNext` tower, and the useful detail is in the frames *above* it: the called expressions, hash functions and library code. The source of the generated class can be printed with `EXPLAIN CODEGEN` or `df.explain("codegen")` to map a stage number to a plan fragment.

**Profiling overhead is never zero, and the Python profiler shows it.** On the Python side, `cProfile` instruments every call, so it distorts short functions heavily (the example later in this section shows the profiler's own `disable` call as a top entry). For the JVM side, a CPU profile at the default interval costs little, but allocation profiling and lock profiling cost more because they hook every allocation or contention event. Turn them on for a bounded time.

> **Interview:** "A job's stage is slow, no skew, no spill, GC is normal. What do you do?" Model answer: "First the plan: is the work needed, is there a UDF with a built-in equivalent, is something sorted that need not be? If the plan is right, I take a CPU profile of one executor under steady load with async-profiler, 30 to 60 seconds, and read the flame graph for the widest plateau under the generated code. If the time is not CPU, I switch to wall-clock mode or take two or three thread dumps to see what the threads are waiting on. I change one thing at a time and compare the stage duration and the share of samples before and after."
:::

::: check
?? Why profile after the UI, not instead of it?
The UI is cheap, always on, and finds the data problems (skew, spill, GC, small tasks) that have well-known fixes. A profiler is slower to read and only helps once those are ruled out and the time is genuinely inside code.

?? What is the difference between a CPU profile and a wall-clock profile, and when would you pick wall clock?
CPU mode counts only threads that are running on a core; wall-clock mode counts all threads including those blocked or waiting. Pick wall clock when tasks are slow but CPU use is low: waiting for I/O, a lock, an external service or a Python worker.
:::

::: resources
- Docs: [Spark monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · the web UI, metrics and REST API that come before any profiler
- Docs: [Spark tuning guide](https://spark.apache.org/docs/latest/tuning.html) · memory, serialization and GC advice that explains many profile shapes
- Article: [Brendan Gregg, flame graphs](https://www.brendangregg.com/flamegraphs.html) · the origin of the visualization and how to read it
- Book: [Jacek Laskowski, The Internals of Spark SQL](https://books.japila.pl/spark-sql-internals/) · maps plan nodes to the code that shows up in stacks
- Docs: [PySpark debugging and profiling](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · the official guide covering both profiling and debugging for PySpark
:::

### async-profiler and Java Flight Recorder on executors

::: plain
Imagine photographing a busy kitchen every ten milliseconds for a minute and then stacking the photos: the cook who appears in most photos is the one who is busiest. async-profiler and Java Flight Recorder do that for the threads of a JVM, and the stacked result is the flame graph.
:::

**async-profiler** is an open-source sampling profiler for Java that produces flame graphs and works through a native agent. You use it in one of two ways on a Spark cluster.

1. **At startup, as an agent.** Distribute the native library to every node (or mount it into the container image) and add it to the executor's JVM options. The profile is written when the executor exits, so this suits a repeatable test run rather than a live incident.
2. **On a live process, by pid.** Log in to the node (or `kubectl exec` into the executor pod), find the executor JVM's pid with `jps` or `ps`, and attach for a fixed duration. This is the right tool for a slow stage that is happening now.

```text
# at startup (spark-submit): one HTML flame graph per executor process
--conf "spark.executor.extraJavaOptions=-agentpath:/opt/async-profiler/lib/libasyncProfiler.so=start,event=cpu,file=/tmp/exec-%p.html"

# on a live executor, 60 seconds of CPU samples, then a flame graph
asprof -d 60 -e cpu -f /tmp/exec.html <executor-pid>
```

`event=cpu` samples running threads; `event=wall` samples every thread; `event=alloc` samples allocations; `event=lock` samples contended monitors. The output format follows the file extension (HTML flame graph, JFR file, collapsed stacks). Check the options of the version you install in its README, because the launcher name and a few flags have changed between releases (older builds ship a `profiler.sh` script instead of `asprof`).

**Reading a Spark flame graph.** The bottom of the graph is the thread's entry point (`Executor$TaskRunner.run`) and the top is the code that was actually executing. Look for the widest plateaus, not the tallest towers.

| What you see | What it means | Typical response |
| --- | --- | --- |
| Wide `GeneratedIteratorForCodegenStage...processNext`, then a wide expression frame above | Time in your query's compiled code, dominated by one expression | Simplify that expression; check the plan |
| Wide `java.util.regex` frames | `rlike`, `regexp_extract`, `regexp_replace` or `split` with a pattern dominate | Cheaper string functions, anchor patterns, avoid backtracking |
| `UnsafeExternalSorter`, `ShuffleExternalSorter`, `writeSortedFile` | Sorting and spilling | See [Shuffle internals](#shuffle) and [Memory management](#memory) |
| `PythonRunner`, `BasePythonRunner`, socket reads | The JVM is waiting for Python workers | Profile the UDF itself (next group), or replace it |
| `java.util.zip`, `LZ4`, `Zstd` | Compression and decompression of shuffle or file data | Check codec and block sizes |
| `Murmur3`, hash map put frames in generated code | Hashing for joins and aggregations | Often normal; check cardinality and partitioning |
| `GC` or `G1` threads wide | Collector doing the work, not your code | Switch to the GC section: allocation profile and heap sizing |
| `Unsafe.park`, `Object.wait`, `Thread.sleep` | Waiting, not working | Wall-clock mode or thread dumps |

[[fig:profiling_flame]]

**Java Flight Recorder (JFR)** is part of the JDK, needs no separate installation and has very low overhead because it records into thread-local buffers. It records far more than CPU samples: allocations, locks, GC phases, class loading, I/O events and JVM flags, in one `.jfr` file that you open in JDK Mission Control or read with the `jfr` command-line tool. It is the better choice when you need a broad picture of one executor (was GC the problem, what was the allocation rate, which locks contended) or when installing a native agent is not allowed.

Enable it with `spark.executor.extraJavaOptions=-XX:StartFlightRecording=filename=/tmp/exec-%p.jfr,duration=120s,settings=profile`. The `profile` setting is the more detailed of the two settings shipped with the JDK; `default` is lighter. On a live process, `jcmd <pid> JFR.start duration=60s filename=/tmp/x.jfr settings=profile` starts a recording without a restart.

**Getting the file back.** The profile is written on the executor's local disk, which disappears with the container. On Kubernetes, write to a mounted volume or copy the file out with `kubectl cp` before the pod ends; on YARN, write to a path outside the container directory or collect it from the NodeManager's log directory before log aggregation deletes it. `%p` in the file name inserts the process id, which keeps executors on one host from overwriting each other.

> **Pitfall:** Passing `spark.executor.extraJavaOptions` that replace instead of extend. The setting is not allowed to carry `-Xmx` (use `spark.executor.memory`), and on some cluster managers a second option string set elsewhere overrides the first. Check the executor's launch command in the Environment tab or the container log to confirm the agent flag arrived.

> **Tip:** On a long job, profile the executor that is running the slowest task *now*, found in the stage page's Executors summary. Attach for 60 seconds, detach, and compare with a profile of a fast executor if the two differ.

::: deeper
**What the agent is hooking.** async-profiler combines two mechanisms: a timer-driven signal (`SIGPROF` through `perf_events` or `itimer`) that interrupts each running thread and records its stack, and `AsyncGetCallTrace`, a JVM entry point that walks a Java stack from a signal handler without needing a safepoint. Because it also unwinds native frames, one picture can show Java, JNI and kernel time, which is how a compression library or a socket read appears with its true cost. Inlined frames are reconstructed from debug information; if the JVM was started without `-XX:+UnlockDiagnosticVMOptions -XX:+DebugNonSafepoints`, attribution inside a heavily inlined method can be coarse, and the async-profiler README recommends those flags for accurate line-level results.

**Container permissions.** On Kubernetes, the `perf_events` mode needs kernel permissions that a default pod does not have. When they are missing, async-profiler falls back to a timer-based mode with somewhat less precise results, or the attach fails with a message about perf events. Running the profiler with a relaxed `perf_event_paranoid` setting on a debug node is the usual fix; do not widen permissions for production pods just to profile once.

**Executor churn.** With dynamic allocation or short-lived executors, the process you want may be gone before you attach. For batch jobs the agent-at-startup route, writing to a persistent volume, is more reliable. For streaming jobs, long-lived executors make attach-by-pid easy.

**Comparing two profiles.** A single flame graph is a snapshot; the decision usually comes from a *difference*. Collapsed-stack output from async-profiler can be diffed with the standard flame-graph tooling to show which frames grew between two runs. This is the way to prove that a change (a rewritten expression, a config tweak) moved the CPU where you claimed.

> **Interview:** "How would you find out why an executor uses 100 percent CPU but the stage barely progresses?" Model answer: "Find the executor from the stage page, attach async-profiler in CPU mode for a minute, and read the flame graph. If the graph is dominated by one plateau under the generated code, that expression is the cost; if it is dominated by GC threads, the allocation profile and heap sizing are the next step; if time is in Python runner frames, the problem is in the Python workers and I profile the UDF there. I confirm the diagnosis by changing exactly that thing and re-profiling."
:::

::: check
?? Name two ways to run async-profiler against Spark executors and when each fits.
As an agent through `spark.executor.extraJavaOptions` (repeatable runs, profile written at exit), or attached by pid with `asprof` to a live executor (an incident happening now).

?? What does a very wide `processNext` frame in a flame graph tell you, and what do you look at next?
The query's whole-stage generated code dominates; the useful information is in the frames above it (the expression, hash or library call), plus the codegen output to map the stage to plan nodes.

?? When would you prefer JFR to async-profiler?
When native agents are not allowed, or when you want a broad record (CPU, allocation, locks, GC, I/O) from one built-in tool, opened later in JDK Mission Control.
:::

::: resources
- Repo: [async-profiler](https://github.com/async-profiler/async-profiler) · the sampling profiler, its modes and launcher options
- Docs: [JDK Flight Recorder guide](https://docs.oracle.com/en/java/javase/21/jfapi/why-use-jfr-api.html) · what JFR records and how to read it
- Docs: [Spark configuration: executor Java options](https://spark.apache.org/docs/latest/configuration.html) · `spark.executor.extraJavaOptions` and its limits
- Article: [Brendan Gregg, CPU flame graphs](https://www.brendangregg.com/FlameGraphs/cpuflamegraphs.html) · how to read width, height and color
- Repo: [Spark executor source (Executor.scala)](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/executor/Executor.scala) · the `TaskRunner.run` frame at the bottom of every graph
:::

## Stuck tasks and memory

Some problems are not about CPU at all. A task that never finishes, an executor that dies with an out-of-memory error, a heap that keeps growing: for these the useful evidence is a *snapshot*, either of what every thread is doing (a thread dump) or of what every object is (a heap dump). The two snapshots are cheap to take and decisive to read, but the heap dump has to be planned before the failure.

### Thread dumps and heap dumps

::: plain
A thread dump is a group photo of everyone in the building at one instant, with a note of what each person is doing: typing, waiting at the printer, asleep at a locked door. A heap dump is an inventory of everything in the building, with a note of who is holding each item. The first finds who is stuck; the second finds who is hoarding.
:::

**Thread dumps for stuck tasks.** In the Spark UI, the Executors tab has a *Thread Dump* link per executor (and for the driver). It captures the stack of every thread in that JVM. The threads that run tasks are named `Executor task launch worker for task ...` followed by the task id, which links a thread to a row in the stage page. The procedure for a task that appears hung:

1. From the stage page, note the executor and the task id of a running task with a very long duration.
2. Open that executor's thread dump and find the task's thread.
3. Take a second and a third dump 10 to 30 seconds apart.
4. Compare the top frames. A thread that is *moving* (different frames each time) is working slowly; a thread with the *same* frame every time is stuck there.

What the repeating frame means:

| Repeating top frame | Interpretation | Next step |
| --- | --- | --- |
| `SocketInputStream.read`, `sun.nio.ch...`, a JDBC or HTTP client | Blocked on a network call to an external system | Timeouts and retries on that client; the external system is the problem |
| `Object.wait`, `Unsafe.park` in `ShuffleBlockFetcherIterator` | Waiting for shuffle blocks from another executor | Fetch wait time; a lost or overloaded executor (see [Shuffle internals](#shuffle)) |
| `Unsafe.park` on a lock or `ConcurrentHashMap` | Lock contention or a deadlock | Check lock owners in the same dump; the dump lists "waiting on" and "locked" monitors |
| `PythonRunner`, reads on a socket | Waiting for the Python worker | Take a Python stack of the worker with py-spy (next group) |
| A regex or user function, loop frames | CPU spinning in user code | CPU profile instead; a thread dump only shows that it is there |
| `SortShuffleWriter`, `UnsafeExternalSorter` | Spilling or sorting a huge partition | Skew or too few partitions |

The Executors tab can also show a thread dump as a flame graph (see `spark.ui.threadDump.flamegraphEnabled`), and the page is gated by `spark.ui.threadDumpsEnabled`. From a shell, `jcmd <pid> Thread.print` gives the same information with lock details, and works when the UI is unreachable. One dump is a photograph; three dumps are evidence.

[[fig:profiling_udf]]

**Heap dumps for memory problems.** A heap dump is a file with every live object on the heap and the references between them. Open in **Eclipse MAT** (Memory Analyzer), it answers the only question that matters: *which objects retain the memory, and who holds them*. Reading it takes a short routine:

1. Open the dump and run the **Leak Suspects** report. It lists the biggest *retained* sets, with the reference chain from a GC root.
2. Open the **Dominator Tree**, sorted by retained size. The top entries are the objects whose removal would free the most memory.
3. For each suspect, use **Path to GC Roots (exclude weak references)** to see why it is still reachable.
4. Group by class (histogram) to spot patterns: millions of small `String`, `Row` or `HashMap$Node` objects often point to a collection built on the heap, such as `collect()` results, a broadcast table, a big per-key aggregate or a cache held in a user closure.

**Take the dump before the failure, automatically.** An executor that dies of `OutOfMemoryError` takes its heap with it. Add the options so the JVM writes a dump at the moment of failure:

```bash
--conf "spark.executor.extraJavaOptions=-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/mnt/dumps/%p.hprof"
# live executor: jcmd <pid> GC.heap_dump /mnt/dumps/live.hprof   (pauses the JVM while writing)
```

Heap dumps are as large as the heap (an 8 GB executor can write a dump of several GB), so write to a volume with room, and copy the file off the node. The next section, [Out-of-memory failures](#oom), builds on exactly this evidence.

> **Pitfall:** On YARN or Kubernetes, the most common executor death is not a Java `OutOfMemoryError`: the container manager kills the process for exceeding its memory limit (exit code 137 on Kubernetes, a "killed by YARN for exceeding memory limits" message on YARN). That is off-heap or Python growth, and a heap dump will not show it, because the JVM never saw an error. Use the memory UI metrics and the Python tools for that case.

> **Pitfall:** `jcmd GC.heap_dump` stops the JVM for the duration of the write, which can exceed the executor's heartbeat timeout. The driver may then declare the executor lost. Use it on an executor that you are prepared to lose, or increase `spark.executor.heartbeatInterval` and `spark.network.timeout` for the debugging session.

::: deeper
**How the Thread Dump page is produced.** The driver does not read the JVM itself. The UI asks the executor (via the scheduler backend) to run a thread dump on its side, and the executor uses the standard `ThreadMXBean` to collect stacks and monitor information, then returns them as part of an RPC reply. That is why the dump works only for a live executor and why a hung RPC layer can leave the page empty. The task reaper, `spark.task.reaper.threadDump` (default true), uses the same idea: when a killed task keeps running, the reaper logs a thread dump of that task's thread so the cause is visible in the executor log.

**Shallow size, retained size and dominators.** MAT shows two sizes. The *shallow size* is the memory of the object itself (a `HashMap` is a few dozen bytes); the *retained size* is what would be freed if the object were garbage, that is everything reachable only through it. The dominator tree is built from this idea: object A dominates B when every path from a GC root to B goes through A. A `HashMap` with a retained size of 3 GB is the answer, whatever its shallow size.

**What typical Spark heap dumps look like.** A broadcast variable that is too big shows as one huge `HashedRelation` or serialized byte array held by the `BlockManager`. A `collect()` on the driver shows a very large `Object[]` of `InternalRow` or `Row`. A leaking UDF closure shows a growing static `Map` in the user class. Unified-memory pages for execution (`MemoryBlock`) are allocated off-heap or as `long[]` pages and appear as a few very large arrays, which is the expected sign of sort and aggregation buffers, not a leak.

**Native memory is invisible to heap dumps.** Netty buffers, Arrow buffers, the Python workers and native libraries use memory outside the heap. If the heap dump looks innocent and the container is still killed, the overhead region is the suspect (`spark.executor.memoryOverhead`, `spark.executor.pyspark.memory`), and the right tools are the UI's memory metrics and, for Python, memray or the memory profiler.

> **Interview:** "A task has been running for an hour with no progress. How do you find out why?" Model answer: "I find the task's executor and thread name in the stage page, then take three thread dumps ten to thirty seconds apart from the Executors tab or `jcmd Thread.print`. If the top frame never changes, that is where it is blocked: a socket read points to an external call or a shuffle fetch, a park on a lock points to contention. If the frames change, the task is working, just slowly, and I switch to a CPU profile. I check the lock owners in the dump before blaming the thread I am looking at."
:::

::: check
?? How do you tell a stuck task from a slow one with thread dumps?
Take two or three dumps 10 to 30 seconds apart. The same top frame each time means stuck; changing frames mean it is moving, just slowly.

?? Why must a heap dump be configured before an out-of-memory failure?
The executor JVM exits when the error escapes, and the heap is gone with it. `-XX:+HeapDumpOnOutOfMemoryError` with a `HeapDumpPath` writes the dump at the moment of failure.

?? A container is killed for exceeding its memory limit but the heap dump looks normal. Why?
The growth is outside the heap (off-heap buffers, Python workers, native libraries), so the JVM never raised an error; look at overhead settings and Python memory instead.
:::

::: resources
- Docs: [Executors tab and thread dump](https://spark.apache.org/docs/latest/web-ui.html) · the Executors page and its Thread Dump link
- Docs: [Eclipse Memory Analyzer (MAT)](https://eclipse.dev/mat/) · Leak Suspects, Dominator Tree and Path to GC Roots
- Docs: [JDK troubleshooting guide](https://docs.oracle.com/en/java/javase/21/troubleshoot/) · `jcmd`, `jmap`, heap dump options and thread dump formats
- Docs: [Spark configuration: memory and heartbeat settings](https://spark.apache.org/docs/latest/configuration.html) · `spark.executor.memoryOverhead` and timeouts
- Repo: [Spark core Executor source](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/executor/Executor.scala) · the task reaper and the thread dump path
:::

## Python profiling and debugging

Python code is not visible in a JVM profiler: the CPU time of a UDF goes to a separate worker process, and the JVM only sees a thread waiting on a socket. Spark therefore ships its own profiler for UDFs, and the driver, being an ordinary Python process, uses ordinary Python tools. The last topic of the section is debugging: reading the errors that cross the Python and JVM boundary and reproducing a failure cheaply.

### Profiling Python UDFs and driver code

::: plain
Think of the Python worker as a subcontractor working in another building. The JVM hands over batches of rows and waits for results. A JVM profiler can only tell you "we are waiting for the subcontractor". To find out what the subcontractor is doing, you need a camera inside their building: the UDF profiler, which records each UDF's work and mails the report back.
:::

**The unified UDF profiler.** Spark's SQL profiler is switched on with one configuration, `spark.sql.pyspark.udf.profiler`, whose value is `perf` (CPU, built on `cProfile`) or `memory` (line-by-line memory); the current Spark source also accepts `sampling`, which this section does not cover. It is unset by default. While it is set, every Python UDF and pandas UDF that runs in the session is wrapped so that each call is profiled inside the worker, and the results are sent back to the driver, keyed by a UDF id, where `spark.profile` reads them.

```python
spark.conf.set("spark.sql.pyspark.udf.profiler", "perf")
df = spark.range(2000).select(slow("id").alias("a"), plus1("id").alias("b"))  # slow: row UDF, plus1: pandas UDF
df.collect()
spark.profile.show(type="perf")           # one block per UDF id
spark.profile.dump("/tmp/prof", type="perf")   # writes udf_1_perf.pstats, udf_2_perf.pstats
```

On Spark 4.3.0 with two partitions, the block for the row-at-a-time UDF reports 412,000 function calls in 0.072 seconds, with 2,000 calls of the UDF function itself, 2,000 of `sum` and 402,000 of the generator expression inside it. The block for the pandas UDF is nearly empty.

Reading it: the `ncalls` column is the number of UDF invocations, 2000 for the row UDF (once per row) and only 2 for the pandas UDF (once per Arrow batch, one per partition here). That difference is the whole point of vectorized UDFs, visible in two numbers. `tottime` is time spent inside a function itself and `cumtime` includes callees; the first line, `disable` of the profiler, is the profiler's own overhead, which is large here because the UDF body is tiny. Reading profiles of very cheap functions is mostly reading overhead, so profile a realistic amount of data and look at the functions whose `cumtime` is a meaningful share of the total.

**The `spark.profile` API.**

| Call | Does |
| --- | --- |
| `spark.profile.show(id=None, *, type=None)` | Prints the collected profile of one UDF id, or all of them |
| `spark.profile.dump(path, id=None, *, type=None)` | Saves one `.pstats` file per UDF under the path, for `pstats`, `snakeviz` or `gprof2dot` |
| `spark.profile.render(id, *, type=None, renderer=None)` | Renders one UDF's profile as a graphic or text |
| `spark.profile.clear(id=None, *, type=None)` | Discards collected profiles |

Profiles accumulate across actions in the session, so call `clear()` between experiments, and unset the configuration (`spark.conf.unset(...)`) when finished: every UDF call keeps paying the profiling overhead while it is set.

**Memory profiling.** With the value `memory`, the same machinery uses the `memory_profiler` library to record per-line memory use inside each UDF. The library must be installed on the Python the workers use. On Spark 4.3.0 without it the query still runs, a warning says to install `memory_profiler` in the cluster, and `spark.profile.show(type="memory")` prints nothing. Treat a missing report as a missing library, not as a clean bill of health.

**Grouped pandas UDFs and memory blow-ups.** `groupBy(...).applyInPandas(...)`, `applyInPandasWithState` and `cogroup` give the function one *whole group* as a pandas DataFrame. Memory use is therefore proportional to the *largest group*, not to the partition size, and a skewed key produces one worker that holds an entire huge group plus the copies pandas makes. Symptoms: executors killed for memory limits while the JVM heap looks fine (the memory is in the Python worker, outside the heap), and one task much slower than the rest. A step-by-step diagnosis:

1. In the stage page, compare the largest task input to the median: a skewed group size shows here.
2. Run the same UDF with `spark.sql.pyspark.udf.profiler=memory` on a sample that includes the largest key, and read the per-line increments to see which statement allocates (a `concat`, a `merge`, a copy of the group).
3. Reduce the group size (add a secondary key, pre-aggregate in Spark), process in chunks inside the UDF, or use a built-in aggregate. See [PySpark performance](#pyperf) and [UDFs and Pandas UDFs](#udf) for the alternatives.
4. Set the headroom explicitly: `spark.executor.pyspark.memory` caps and accounts for the worker memory, and `spark.executor.memoryOverhead` has to cover the remainder.

**Driver code and the JVM wait.** The profiler covers UDFs. Python code that runs on the *driver* (plan-building loops, `toPandas()` post-processing, pure Python orchestration) is profiled with normal tools: `cProfile` for a deterministic profile of a script, **py-spy** for a sampling profile or a stack dump of a *running* process without changing its code, and **memray** for allocation tracking. They attach to any Python process, including an executor-side worker, by pid.

```bash
py-spy dump --pid <python-worker-pid>        # where is this worker right now?
py-spy record -d 30 -o worker.svg --pid <pid> # 30-second flame graph of that worker
python -m memray run -o out.bin driver.py && python -m memray flamegraph out.bin
```

> **Pitfall:** Profiling the wrong layer. A UDF-heavy stage that shows `PythonRunner` in the JVM flame graph is waiting on workers; profiling the JVM further will not help. Likewise, a slow `toPandas()` is JVM and network time to collect and convert rows, which py-spy on the driver will show as one call.

> **Tip:** `py-spy dump` is the Python equivalent of a thread dump. Use it on a worker that seems stuck, found with `ps` as a child of the executor, to see the Python line it is on.

::: deeper
**How the worker profiler is installed.** When the profiler is enabled, the planner marks the Python UDF expression with a profiler flag, and the worker (`pyspark/worker.py`) wraps the UDF function with a profiler context before the first batch. At the end of the task the worker sends the collected statistics to the driver in the accumulator-style channel, where a `ProfilerCollector` merges the results across tasks for that UDF id. This is why one `show()` summarizes all partitions and why the result is keyed by UDF id: the same function used in two query positions is two ids.

**Why `ncalls` is the best number on the page.** Python UDF cost is per-call overhead (deserializing a row, calling the function, serializing the result) plus the body. With row UDFs the call count equals the row count, which is why a trivial UDF can dominate a stage. Vectorized UDFs and `mapInPandas` / `mapInArrow` amortize that overhead over a batch; their size is controlled by `spark.sql.execution.arrow.maxRecordsPerBatch`. Comparing `ncalls` across UDFs in one profile shows immediately whether a rewrite to a pandas UDF changed the call pattern.

**Python worker reuse and faulthandler.** Python workers are reused between tasks (`spark.python.worker.reuse`), so a memory leak in a UDF or in an imported library accumulates over many tasks in the same worker, which looks like slow growth over a long stage rather than one big spike. When a worker crashes natively (a segfault in a C extension), `spark.python.worker.faulthandler.enabled` and the SQL setting `spark.sql.execution.pyspark.udf.faulthandler.enabled` (default false) print the Python stack at the crash, which is otherwise a bare "Python worker exited unexpectedly".

> **Interview:** "A pandas UDF job is killed for exceeding memory limits but the JVM heap is small. How do you proceed?" Model answer: "The growth is in the Python worker, outside the heap, so the heap dump is useless. I look at the largest task input in the stage page to check for a skewed group, reproduce on a sample with the biggest key, run with the Spark UDF profiler set to memory to see which line allocates, and fix the shape: smaller groups through a salted or secondary key, chunking inside the function, or a built-in aggregate. I also set `spark.executor.pyspark.memory` and overhead explicitly so the limit is deliberate instead of accidental."
:::

::: check
?? How do you profile a slow Python UDF in Spark 4?
Set `spark.sql.pyspark.udf.profiler` to `perf` (or `memory`), run the query, and view per-UDF results with `spark.profile.show()` or save them with `spark.profile.dump(path)`.

?? What does `ncalls` tell you when you compare a row UDF with a pandas UDF?
The row UDF is called once per row and the pandas UDF once per batch; the difference in call counts shows the per-row overhead that vectorization removes.

?? Why can a grouped pandas UDF kill an executor with a healthy JVM heap?
The whole group is materialized as a pandas DataFrame in the Python worker, outside the JVM heap, so a large or skewed group exceeds the container limit without any Java error.
:::

::: resources
- Docs: [PySpark debugging and profiling](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · the official guide: UDF profiling, memory profiling and remote debugging
- Repo: [py-spy](https://github.com/benfred/py-spy) · sampling profiler and stack dump for running Python processes
- Repo: [memray](https://github.com/bloomberg/memray) · memory profiler with flame graphs for Python
- Docs: [Python profilers (cProfile and pstats)](https://docs.python.org/3/library/profile.html) · reading `tottime`, `cumtime` and `ncalls`
- Repo: [memory_profiler](https://github.com/pythonprofilers/memory_profiler) · the library behind the `memory` mode
- Docs: [Spark configuration: PySpark settings](https://spark.apache.org/docs/latest/configuration.html) · worker reuse, `spark.executor.pyspark.memory`
:::

### Debugging Python errors and reproducing locally

::: plain
A Python error from Spark is a letter that has been forwarded through three offices, each adding its own cover page. The real message is at the bottom of the pile. Debugging is learning to read past the cover pages, and, when that is not enough, to recreate the problem in your own office, small enough to poke at.
:::

**Where the errors come from.** A PySpark action travels from Python to the JVM through Py4J, runs on executors (the JVM and, for UDFs, a Python worker), and the failure travels back. Three different shapes result:

| Shape | Origin | What to read |
| --- | --- | --- |
| `AnalysisException`, `ParseException` and other `pyspark.errors` classes | The JVM planner rejected the query | The error class (for example `DIVIDE_BY_ZERO`, `UNRESOLVED_COLUMN`) and message; no executor is involved |
| `PythonException` | A UDF raised in the Python worker | The Python traceback inside the message: it names your function and line |
| `Py4JJavaError` | An unhandled JVM exception during a call not mapped to a PySpark class | The `Caused by:` chain at the bottom of the Java stack |

Spark converts most JVM exceptions to PySpark exception classes, so a plain `Py4JJavaError` is rarer than it used to be. In every case, read from the *bottom* up: the last `Caused by:` or the last line of the Python traceback is the root cause, and the first lines are the machinery that carried it.

**Stack traces, visible or hidden.** By default, PySpark shows a short error: the error class, the message and the SQL context. `spark.sql.pyspark.jvmStacktrace.enabled` (default false) appends the full JVM stack trace, which is what a Spark developer or a bug report needs. A second setting, `spark.sql.execution.pyspark.udf.simplifiedTraceback.enabled` (default true), trims the Python traceback of a failing UDF to your own code and hides Spark's internal frames. On Spark 4.3.0:

```python
spark.conf.set("spark.sql.pyspark.jvmStacktrace.enabled", "true")
spark.range(3).select(F.expr("1/(id-id)")).collect()
# ArithmeticException: [DIVIDE_BY_ZERO] Division by zero ...   (4 lines by default)
# with the flag: the same message followed by "JVM stacktrace:" and the
# org.apache.spark.SparkArithmeticException frames (about 78 lines in total)
```

For a UDF that raises in Python, the traceback of the user function is already part of the message, and the flag adds nothing: the failure is in Python, not in the JVM.

**Reproduce small, in local mode.** The cheapest debugger is a small input. A systematic way:

1. From the failing stage, get the partition or key that fails (the task page shows the failing task; the error often names the value).
2. Extract a sample that contains it, for example `df.filter(F.col("k").isin(bad_keys)).limit(1000)`, and save it as a Parquet file, so that it keeps the schema and types of the source.
3. Run the same code in local mode (`local[2]`) with that file. A logic bug, a null in an unexpected column, or a type mismatch now fails in seconds, under a normal debugger or `print`.
4. If it passes locally but fails on the cluster, the difference is environment: library versions on executors, memory, configuration, data volume, a different Python. Compare those, not the code.

For UDFs, move the function body into a plain Python function, test it on a handful of values without Spark, and only then register it. For data-dependent failures, ANSI-mode errors show the offending value in the message; `try_cast` and `try_divide` return NULL instead of failing, which is useful to *find* bad rows (`filter(col.isNull() & src.isNotNull())`) without killing the job.

**Remote debugging.** The PySpark debugging guide describes attaching an IDE debugger (PyCharm's `pydevd_pycharm.settrace` is the documented example) to the Python driver and, with a wrapper around the function, to the Python worker. The debugger connects *out* from the process to your IDE, so the IDE host must be reachable from the executor, which is easy in local mode and hard on a locked-down cluster. In practice, local reproduction covers most cases, and remote debugging is for the few that only occur on the cluster.

> **Pitfall:** Reading the first line of a long Java stack trace. The top lines are the thread's machinery (`Executor$TaskRunner`, `ThreadPoolExecutor`); the cause is in the deepest `Caused by:` and in the frames that mention your classes or `org.apache.spark.sql`.

> **Tip:** For executor-side failures, the executor `stderr` in the Executors tab (or in the Kubernetes pod log) has the full trace, including output of `print` and `logging` calls made in UDFs. Log a sample of the input values from inside the UDF at `WARNING` level when you need to see the data that broke it.

::: deeper
**How the Python error is rebuilt.** On the JVM side, errors carry an error class and a SQLSTATE (the error-class framework in `common/utils`), and the PySpark `captured` module (`pyspark/errors/exceptions/captured.py`) wraps a Py4J-raised Java exception into the matching Python class, reading the message and optionally the JVM stack from the Java object. That is also why the JVM stacktrace flag affects *only* what is appended to the message string at conversion time, with no change in how the job runs. For Spark Connect the same information arrives through gRPC error details and is rebuilt in `pyspark/errors/exceptions/connect.py`.

**Python errors and task retry.** A `PythonException` fails the task; Spark retries it up to `spark.task.maxFailures` times (default 4 on a cluster) on possibly different executors, and each attempt may raise a slightly different message. A deterministic bug fails all four, and the job aborts with the *last* failure in the driver error; the earlier attempts are visible in the stage's task table. A non-deterministic failure (a flaky external call, memory pressure) shows as failed attempts followed by a success, which is a signal to look at executor loss and resource limits rather than logic.

**Sampling for reproduction without bias.** `df.sample(0.01)` gives a random sample that may miss the failing record entirely. For logic bugs, filter on the failing key or value instead. For performance bugs where distribution matters, sample by key (`sampleBy`) or take the top skewed keys explicitly, so the reproduction keeps the shape that caused the problem.

> **Interview:** "A job fails with a Python traceback ending in a Py4J error that mentions a Java exception. Walk through your approach." Model answer: "I read from the bottom: the deepest `Caused by` is the root cause, and the error class (a name like `UNRESOLVED_COLUMN` or `DIVIDE_BY_ZERO`) tells me whether it is a planning or a runtime failure. If the message is not enough I set `spark.sql.pyspark.jvmStacktrace.enabled` to true to see the JVM frames. Then I reproduce on a filtered sample of the failing key in local mode, because that gives me a normal debugger. Only if it fails on the cluster alone do I compare environment (library versions, memory, config) and, as a last step, attach a remote debugger."
:::

::: check
?? A Python traceback ends in Py4J. Where is the real error?
In the wrapped Java exception's `Caused by:` section, read from the bottom; enable `spark.sql.pyspark.jvmStacktrace.enabled` to see the JVM stack trace with the Python one.

?? What does `spark.sql.execution.pyspark.udf.simplifiedTraceback.enabled` change?
It trims a failing UDF's Python traceback to the user code, hiding Spark's internal frames (default true).

?? How do you reproduce a data-dependent failure cheaply?
Filter to the failing key or value, save the sample with its schema to Parquet, and run the code in local mode under a normal debugger; if it then passes, compare the cluster environment.
:::

::: resources
- Docs: [PySpark debugging and profiling](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · remote debugging, error handling and profiling in the official guide
- Docs: [PySpark errors reference](https://spark.apache.org/docs/latest/api/python/reference/pyspark.errors.html) · the exception classes and their error conditions
- Docs: [Spark SQL error conditions](https://spark.apache.org/docs/latest/sql-error-conditions.html) · every error class and SQLSTATE
- Repo: [pyspark/errors/exceptions/captured.py](https://github.com/apache/spark/blob/master/python/pyspark/errors/exceptions/captured.py) · how JVM exceptions become Python ones
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · `spark.task.maxFailures` and the PySpark settings
:::

## Wrap-up

### Cheat sheet

| Situation | Tool or setting |
| --- | --- |
| Slow stage, no skew, spill or GC | CPU profile of one executor: async-profiler or JFR |
| Tasks slow but CPU low | Wall-clock profile (`event=wall`) or thread dumps |
| Task appears hung | 2 or 3 thread dumps (Executors tab or `jcmd <pid> Thread.print`), compare top frames |
| Many executors die with OutOfMemoryError | `-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=...`, open in Eclipse MAT |
| Container killed, heap looks fine | Off-heap or Python growth: memory overhead, `spark.executor.pyspark.memory`, memray |
| Attach async-profiler at startup | `-agentpath:...libasyncProfiler.so=start,event=cpu,file=/tmp/exec-%p.html` in `spark.executor.extraJavaOptions` |
| Attach async-profiler to a live JVM | `asprof -d 60 -e cpu -f out.html <pid>` |
| Record broad JVM events | `-XX:StartFlightRecording=filename=...,duration=120s,settings=profile` |
| Profile Python UDFs | `spark.sql.pyspark.udf.profiler=perf`, then `spark.profile.show()` or `.dump(path)` |
| Profile Python UDF memory | `spark.sql.pyspark.udf.profiler=memory` (needs `memory_profiler` on the workers) |
| Driver-side Python | `cProfile`, `py-spy dump` or `record`, `memray` |
| Python crash with no message | `spark.python.worker.faulthandler.enabled`, `spark.sql.execution.pyspark.udf.faulthandler.enabled` |
| See the JVM trace in Python errors | `spark.sql.pyspark.jvmStacktrace.enabled=true` (default false) |
| Hide Spark frames in UDF tracebacks | `spark.sql.execution.pyspark.udf.simplifiedTraceback.enabled` (default true) |
| Reproduce a failure | Filter to the failing key, save a sample to Parquet, run in `local[2]` |
| Wide `java.util.regex` plateau | Regex-heavy expression; cheaper functions or simpler patterns |
| `PythonRunner` wide in a JVM flame graph | JVM is waiting for Python workers; profile the UDF |

### Practice

::: try
**1. Reading a profile.** A stage of 400 tasks takes 18 minutes. The UI shows balanced task durations, no spill, GC at 2 percent of task time. A 60-second CPU profile of one executor shows 35 percent of samples in `java.util.regex` under `processNext`. State the diagnosis, the next two steps and how you prove the fix worked.
:::
?? Answer to 1
The cost is a regular expression evaluated per row (`rlike`, `regexp_extract` or `regexp_replace`). Next: find the expression in the plan (SQL tab, `explain("codegen")`) and replace it with a cheaper function (`startswith`, `contains`, `substring`) or anchor and simplify the pattern. To prove it, rerun and compare stage duration and the share of samples in `java.util.regex` in a fresh profile of the same length under a similar load.

::: try
**2. UDF call counts.** A profile shows `ncalls` of 50 million for a UDF and 400 for a second UDF over the same data. What does that say, and what would you change?
:::
?? Answer to 2
The first is a row-at-a-time Python UDF called once per row; the second is a vectorized (pandas or Arrow) UDF called once per batch. The first pays serialization and call overhead 50 million times. Rewrite it as a pandas UDF, or better, with built-in functions that stay in the JVM and never leave the plan.

::: try
**3. Hung task.** One task of a stage has been running for 40 minutes. Three thread dumps taken 20 seconds apart all show the same `SocketInputStream.read` frame under your own `HttpClient` code. What is wrong and what do you do?
:::
?? Answer to 3
The thread is blocked reading from a network call: an external service is slow or not answering, and the client has no (or a very long) read timeout. Set connect and read timeouts and a retry policy in the client, and consider batching calls per partition (`mapPartitions` with one client per partition) so one slow request does not hold a task indefinitely.

::: try
**4. Production incident.** Executors of a job using `applyInPandas` are killed every few minutes, the JVM heap usage is below 40 percent and no `OutOfMemoryError` appears in the logs. Describe the investigation you would run.
:::
?? A solution to 4
Check the cluster manager's message for the kill (container memory limit, not a Java error). In the stage page compare the largest task's input to the median to look for a skewed group. Reproduce on a sample that includes the biggest key with `spark.sql.pyspark.udf.profiler=memory` (after confirming `memory_profiler` is installed on the workers) to find the allocating line. Fix by shrinking the groups (secondary key, pre-aggregation) or chunking in the function, and set `spark.executor.pyspark.memory` and `spark.executor.memoryOverhead` explicitly so the limit is chosen, not accidental.

### What comes next

Profiling shows where time goes and snapshots show what is stuck; the next section turns to the failure that ends most jobs: [Out-of-memory failures](#oom) covers the driver and executor out-of-memory patterns, how to tell heap from off-heap and Python causes, and how to size and fix each one.
