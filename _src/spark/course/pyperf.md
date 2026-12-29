This section is for engineers who already write PySpark DataFrame jobs and now need to explain why a Python job is slower or hungrier than its Scala twin, and what to do about it. It assumes [Execution model and scheduling](#sched) (jobs, stages, tasks and executors), [Tungsten, code generation and columnar execution](#tungsten) (binary rows in the JVM) and [JVM and garbage collection tuning](#gc) (heap against off-heap memory). The [UDF section](#udf), the [Spark Connect section](#connect) and the [profiling section](#profiling) cover the same ground from the feature side; this section is the cost side. Senior interviews ask it as "your PySpark job is slow or gets killed, walk me through it".

**What you will be able to do afterwards**

- Explain exactly which Python code runs where (driver, executor Python workers, the JVM) and what crosses the boundary between them, in what format and in what batch size.
- Rank pickled UDFs, Arrow-optimized UDFs, pandas UDFs and built-in functions by cost, read the matching node in `explain()`, and justify a rewrite.
- Move data between Spark and pandas with Arrow, and know the limits that Arrow does not remove (driver memory, `spark.driver.maxResultSize`).
- Budget Python memory with `spark.executor.pyspark.memory` and the overhead settings so containers are not killed.
- Replace driver-side loops with one distributed job, run truly independent jobs from a thread pool, and choose a broadcast join over a Python broadcast variable.
- Recognise what changes under Spark Connect and profile a slow Python UDF with the built-in profiler.

**The mental model.** A PySpark program is a *plan builder*. DataFrame calls on the driver create a logical plan in the JVM, and the JVM runs it; no Python executes per row. Python costs appear only in three places: **Python code inside the query** (UDFs and `mapInPandas`-style functions, where every batch of rows travels from the executor JVM to a Python worker process and back), **data pulled to or pushed from the driver** (`collect`, `toPandas`, `createDataFrame`), and **driver-side control flow** (loops, many small jobs, round trips). Each has a measurable cost and a standard fix. Everything below is a refinement of that one idea: keep work in the JVM, and when it must cross, make the crossing columnar, batched and budgeted.

[[fig:pyRuntime]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Crossing the JVM and Python boundary

The first two topics are about moving data between the two runtimes. Inside a query the crossing happens on executors, over a local socket, for every UDF. At the edges of a job it happens on the driver, through Py4J and Arrow, when you pull results into pandas or push a pandas frame into Spark.

Both follow the same rule. The cost of crossing is mostly *per batch and per object*, not per byte, so the fixes are the same: fewer crossings, larger batches, columnar formats, and doing the real work on the side that already holds the data.

### Python-JVM serialization cost and Arrow batching

::: plain
Think of two offices in the same building that speak different languages. The JVM office holds all the data. Each time a Python function needs a row, a translator packs the row into a box, carries it over, unpacks it, waits for the answer and carries the result back. Built-in functions never leave the JVM office. Arrow is a standard shipping container: one big crate of whole columns that both offices can open without translating.
:::

[[fig:pyperf_path]]

**What actually runs where.** An executor is a JVM. When a task contains a Python UDF, the executor starts (or reuses) a **Python worker** process, forked from a per-executor daemon (`pyspark.daemon`) and connected over a local socket. With `spark.python.worker.reuse=true`, the default, workers are kept for the next task instead of being forked again, which also keeps loaded modules and Python broadcast variables warm. There is one worker per concurrently running task, so an executor with 4 cores can have 4 Python processes alive at once. The Python function itself is serialized on the driver with cloudpickle and shipped inside the task.

**The four ways to run a Python function in a query,** from slowest to fastest:

| Option | Transfer format | Function called | Plan node | Typical use |
|---|---|---|---|---|
| Classic `@udf(useArrow=False)` | pickled rows, 100 per batch | once per row | `BatchEvalPython` | legacy code |
| Arrow-optimized `@udf` | Arrow batches | once per row | `ArrowEvalPython` | default for plain `@udf` since Spark 4.2 (SPARK-54555) |
| `@pandas_udf` or Arrow UDF | Arrow batches, 10,000 rows | once per batch, on a `Series` or Arrow array | `ArrowEvalPython` | vectorised numeric or library work |
| Built-in function or SQL expression | none | none, runs in the JVM | no Python node | everything that can be expressed |

**Why pickle is slow.** For every row the JVM must convert an internal `UnsafeRow` into a Java object, pickle it, write it to the socket, and the worker unpickles it into Python objects, calls the function, pickles the result, and the JVM reads and converts it back. The number of Python objects created is proportional to rows times columns, and the interpreter pays reference counting and allocation for each. The batch size for this path is `spark.sql.execution.python.udf.maxRecordsPerBatch`, 100 by default. Small batches mean many socket round trips and per-batch overhead dominates.

**Why Arrow is cheaper.** Arrow is a columnar, in-memory format with a defined byte layout. The JVM writes a batch of columns with the Arrow Java library; the worker reads it with PyArrow with no per-value parsing. For a pandas UDF the Arrow array becomes a pandas `Series` with little or no copying for numeric types, and the function runs once for the whole batch, so interpreter overhead per row disappears and NumPy or vectorised pandas code does the work. The batch size is `spark.sql.execution.arrow.maxRecordsPerBatch` (10,000 by default). Arrow-optimized `@udf` gets the cheaper transfer but still calls your Python function per row inside the worker, so its gain is smaller than a true vectorised function. The configuration `spark.sql.execution.pythonUDF.arrow.enabled` defaults to `true` since Spark 4.2 (SPARK-54555; it was `false` before), and `useArrow=False` on the decorator restores pickle for one function.

```python
f_pickle = udf(lambda v: v + 1, "long", useArrow=False)
f_arrow  = udf(lambda v: v + 1, "long", useArrow=True)
df.select(f_pickle("x")).explain()   # BatchEvalPython [<lambda>((id * 2))...]
df.select(f_arrow("x")).explain()    # ArrowEvalPython [<lambda>((id * 2))...]
```

On Spark 4.3.0 in `local[4]`, summing `x + 1` over 2 million rows took 1.58 s with the pickle UDF, 1.35 s with the Arrow-optimized UDF, 0.18 s with a pandas UDF and 0.14 s for the built-in expression. Absolute numbers depend on the machine; the shape does not. Arrow alone buys little when the function still runs per row; vectorising the function is what closes the gap, and removing the UDF closes the rest.

> **Pitfall:** An Arrow-optimized UDF is not a vectorized UDF. Switching the flag moves bytes faster but still calls Python once per row. If the loop body is pure arithmetic or string work, rewrite it with column expressions; if it needs a library, use `pandas_udf` so the library sees a whole column.

> **Tip:** Before writing any UDF, search the built-ins: `SHOW FUNCTIONS`, higher-order functions (`transform`, `filter`, `aggregate`) for arrays, `regexp_extract`, `from_json`, `pyspark.sql.functions` and `try_*` variants. The optimizer can see through all of them (pushdown, pruning, codegen); a UDF is an opaque black box to Catalyst and blocks predicate pushdown across it.

::: deeper
**Code paths.** On the JVM side, `BatchEvalPythonExec` and `ArrowEvalPythonExec` extend `EvalPythonExec`; the actual socket protocol lives in `BasePythonRunner` with subclasses such as `PythonRunner` (pickle) and `ArrowPythonRunner`. A writer thread feeds input rows to the worker while the task thread reads results, so the transfer is pipelined and a slow Python function back-pressures the JVM through socket buffers. The worker entry point is `python/pyspark/worker.py`, which reads the serialized function, the eval type and the input, and loops until it sees an end-of-data marker. `spark.sql.execution.python.udf.buffer.size` and `spark.sql.execution.pandas.udf.buffer.size` tune the socket buffer and fall back to `spark.buffer.size`.

**Optimizer interaction.** Python UDFs are opaque to Catalyst: no predicate pushdown through them and no whole-stage codegen across them (the Python node ends the codegen stage). Optimizer rules such as `ExtractPythonUDFs` pull UDF calls out of a projection into a separate evaluation node, and `ExtractPythonUDFFromJoinCondition` does the same for join conditions. Keep UDFs late in the plan after filters and projections have reduced the rows.

**Arrow transfer tuning.** `spark.sql.execution.arrow.maxRecordsPerBatch` trades memory for speed: bigger batches mean fewer crossings but a larger working set in both JVM and Python, and under wide rows you can hit memory limits long before 10,000 rows is small. `spark.sql.execution.arrow.compression.codec` (default `none`, with `zstd` and a level setting available) compresses Arrow IPC data; it helps only when the link is a network (Spark Connect), not a local socket. `spark.sql.execution.arrow.useLargeVarTypes` (default `false`) switches string and binary columns to large variable-width vectors for single batches whose string data exceeds 2 GiB. `spark.sql.execution.pythonUDF.arrow.concurrency.level` lets an Arrow-optimized UDF run on several threads inside the worker, useful only for I/O-bound functions such as calling an HTTP service, since the GIL blocks CPU-bound ones.

**Where the time goes.** In the Spark UI the stage containing a UDF shows long task durations with low CPU on the JVM side and no shuffle or GC to explain it. The SQL tab shows the `ArrowEvalPython` or `BatchEvalPython` node between a scan and the next operator. For a precise answer use the UDF profiler (see the profiling topic below) rather than guessing.

**Other families.** `mapInPandas` and `mapInArrow` run a function over an iterator of batches, so they can keep state per partition and avoid per-batch setup; `applyInPandas` after `groupBy` loads each whole group as one pandas frame (a memory risk for skewed keys); `pandas_udf` with iterator-of-series signatures lets you load a model once per task and reuse it across batches. See [UDFs](#udf) for the API surface.

> **Interview:** *"Why are Python UDFs slow, and how do you speed them up?"* A strong answer: every row crosses from the executor JVM to a Python worker and back, so the cost is serialization plus interpreter overhead per row, and the UDF is opaque to Catalyst. In order of preference: replace it with built-in functions or SQL; if it must be Python, use a pandas or Arrow UDF so data moves as Arrow batches and the function runs per batch; make sure expensive setup (model load, connection) happens once per task through iterator-style UDFs; reduce rows before the UDF with filters. Then prove it with the UDF profiler or a stage-time comparison rather than assuming.
:::

::: check
?? What is the difference between an Arrow-optimized `@udf` and a `@pandas_udf`?
Both transfer data as Arrow batches, but the Arrow-optimized `@udf` still calls the Python function once per row, while a `@pandas_udf` is called once per batch on a whole `Series`, so vectorised code does the work.

?? Why can a Python UDF slow down a query even if its body is trivial?
Each batch of rows is serialized, sent over a socket to a Python worker, deserialized, evaluated and returned, and the UDF blocks pushdown and whole-stage codegen; the fixed cost per row dwarfs a trivial function body.

?? How many Python worker processes can an executor with 4 cores have at once?
Up to four, one per concurrently running task, because each task that runs Python gets its own worker.
:::

::: resources
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · the official guide to Arrow batches, pandas UDFs and the related settings
- Docs: [PySpark debugging and profiling](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · profiling UDFs, remote debugging and traceback settings
- Blog: [Introducing Vectorized UDFs for PySpark](https://www.databricks.com/blog/2017/10/30/introducing-vectorized-udfs-for-pyspark.html) · the original motivation and benchmarks for pandas UDFs
- Docs: [Arrow columnar format](https://arrow.apache.org/docs/format/Columnar.html) · the byte layout that makes batch transfer cheap
- Repo: [pyspark/worker.py](https://github.com/apache/spark/blob/master/python/pyspark/worker.py) · the Python worker main loop
- Book: [PySpark Internals](https://books.japila.pl/pyspark-internals/) · runners, daemon and worker walk-through
:::

### `toPandas` and `createDataFrame(pandas_df)` with Arrow enabled

::: plain
Moving a table from Spark to pandas is like moving house. Without Arrow you carry each item out by hand, one at a time. With Arrow you pack everything in labelled crates by room and load the truck. It is far faster, but the truck still has to fit in the new house: the whole result must fit in the driver's memory.
:::

**What the calls do.** `df.toPandas()` is an action: it runs the query, brings every row to the driver and builds a pandas `DataFrame`. `spark.createDataFrame(pandas_df)` goes the other way: it turns a driver-local pandas frame into a distributed DataFrame. Both are driver-side operations, so the driver's Python process and the driver JVM both hold data.

**Without Arrow** both directions are row by row. `toPandas` collects rows as `Row` objects (a pickled transfer) and builds pandas columns from Python tuples; `createDataFrame` iterates the pandas rows in Python, converting each value. Both are CPU-bound in the Python interpreter and allocate a Python object per cell.

**With Arrow** (`spark.sql.execution.arrow.pyspark.enabled`, which is `true` by default since Spark 4.2 and was off by default before that), the executors write results as Arrow record batches, the driver receives them and PyArrow turns them into pandas columns directly. In the other direction, pandas is sliced into batches of `spark.sql.execution.arrow.maxRecordsPerBatch` rows, converted to Arrow and sent to the JVM. If a type is not supported, `spark.sql.execution.arrow.pyspark.fallback.enabled` (default `true`) makes Spark silently fall back to the slow path and emit a warning. A silent fallback hides a regression, so in CI set it to `false` to fail loudly.

```python
spark.conf.set("spark.sql.execution.arrow.pyspark.enabled", "true")
pdf = big.toPandas()            # 1M rows: 1.90 s without Arrow, 0.22 s with
sdf = spark.createDataFrame(pdf)  # 7.03 s without Arrow, 0.79 s with
```

The timings above are for a one-million-row, two-column frame on `local[4]`, Spark 4.3.0, with a `spark.range` column and a `rand()` column.

**Fewer round trips to the JVM.** The Python driver talks to the JVM through **Py4J**, a socket gateway where every JVM method call, attribute access or object creation is one network round trip. A conversion that issues many such calls (fetching schema, partition handles, batch metadata) pays latency each time; that is why trimming Py4J calls speeds up many small conversions even though the bulk data is already Arrow. If a job calls `toPandas()` on hundreds of tiny frames, the fixed per-call latency can matter more than the payload, which is a reason to batch work, not just to enable Arrow.

**What Arrow does not fix.**

| Limit | Why Arrow does not help | What to do |
|---|---|---|
| Driver memory | The full result still lands in one process, often twice (Arrow buffers plus pandas) | Aggregate, filter, `limit()` or sample first |
| `spark.driver.maxResultSize` | Caps the total serialized size of task results returned to the driver, still applies to collects | Reduce the result, not raise the cap |
| Column types | Some types (nested, certain decimals, UDTs) are not Arrow-supported or convert differently | Test the schema, disable fallback in CI |
| Single-threaded assembly | The driver builds the frame sequentially | Write to files and read in parallel when huge |

> **Pitfall:** `toPandas()` on a billion-row table is not "slow with Arrow", it is a driver out-of-memory. Arrow makes the transfer fast, which can make the crash arrive sooner.

> **Tip:** If the pandas step is a transformation (not a final report), do it where the data lives: `mapInPandas` or `applyInPandas` run it on executors in parallel. Use `toPandas` only for results that are small by construction, such as an aggregate, a sample or a plot.

::: deeper
**Self-destruct mode.** `spark.sql.execution.arrow.pyspark.selfDestruct.enabled` (experimental, default `false`) tells PyArrow to free each Arrow buffer as pandas takes ownership, which can lower the driver's peak memory during `toPandas()`; it is experimental, so test it before relying on it. Worth testing when a large but legitimate collect is near the limit.

**Why peak memory doubles.** During conversion the Arrow table and the pandas frame coexist, and strings (Arrow stores them contiguously, pandas stores Python objects) can grow substantially. A result that is 2 GB in Spark's serialized form can need several times that in pandas. Plan driver memory from the pandas size, not the Spark size, and see the [memory section](#memory) for how driver heap and Python process memory are accounted separately.

**`createDataFrame` paths.** In Spark Classic the Arrow path slices the pandas frame in the Python driver, serializes batches and parallelizes them into an RDD of Arrow batches, which the JVM converts to a DataFrame. Passing an explicit schema avoids inference over the first row or a sample and is faster and safer. Nested dicts and maps follow `spark.sql.execution.pandas.inferPandasDictAsMap` and `spark.sql.pyspark.inferNestedDictAsStruct.enabled` (both default `false`). Under Spark Connect the same call sends a local relation to the server (see the Connect topic).

**Struct and type conversion modes.** `spark.sql.execution.pandas.structHandlingMode` (default `legacy`) controls how struct columns are converted for `toPandas`; the alternatives give consistent behaviour with and without Arrow. `spark.sql.execution.pyspark.binaryAsBytes` (default `true`) maps `BinaryType` to Python `bytes` consistently. These settings matter in migrations, because type changes are a classic cause of "works with Arrow off, differs with it on".

> **Interview:** *"Your notebook runs `toPandas()` and the driver dies. What now?"* Say what happened: the whole result is materialised in driver memory (Arrow buffers plus pandas, plus the JVM copy), and `spark.driver.maxResultSize` may also fire first. Fix by reducing before collecting (aggregate, filter, sample, `limit`), pushing the pandas logic to executors with `applyInPandas` or `mapInPandas`, or writing the result to Parquet and reading it in chunks. Raising driver memory is the last resort, and the self-destruct option is a way to buy headroom. Confirm Arrow is on and fallback is not silently disabled.
:::

::: check
?? Why does Arrow speed up `toPandas()` and `createDataFrame(pdf)`?
It transfers columnar batches that become pandas columns directly, instead of converting each cell through Python objects row by row.

?? Does enabling Arrow let you `toPandas()` a table larger than driver memory?
No, the full result still has to fit in the driver (often twice over), and `spark.driver.maxResultSize` still applies; reduce the data first or process it on executors.

?? Why set `spark.sql.execution.arrow.pyspark.fallback.enabled=false` in tests?
Otherwise an unsupported type silently falls back to the slow row-by-row path; failing loudly exposes the regression.
:::

::: resources
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · Arrow-based conversion, supported types and fallback
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · `spark.driver.maxResultSize` and the application properties
- Docs: [Py4J](https://www.py4j.org/) · the gateway between the Python driver and the JVM
- Paper: [SPARK-22216: Improving PySpark/Pandas interoperability](https://issues.apache.org/jira/browse/SPARK-22216) · the umbrella issue that introduced Arrow to PySpark
- Docs: [Arrow Python (PyArrow) documentation](https://arrow.apache.org/docs/python/) · zero-copy conversion to pandas
:::

## Memory and shared data in Python workers

Python workers are separate operating system processes, and everything that makes them different from JVM tasks follows from that: their memory is outside the heap, each task has its own copy of whatever it loads, and the cluster manager sees them only as part of the container. The next two topics are the budget for that memory and the right way to share lookup data without multiplying it.

### Python worker memory and `spark.executor.pyspark.memory`

::: plain
An executor is a shipping container with a weight limit. The JVM heap is one crate, the JVM's off-heap needs are another, and the Python workers are a third that nobody weighed. If the container is only checked at the dock, one heavy Python crate gets the whole container rejected. `spark.executor.pyspark.memory` is the label that says how heavy the Python crate may be.
:::

[[fig:pyperf_mem]]

**How containers are sized.** On YARN and Kubernetes the executor runs inside a container whose limit is the sum of its pieces: `spark.executor.memory` (JVM heap), `spark.executor.memoryOverhead` (everything outside the heap that belongs to the JVM: thread stacks, Netty buffers, direct memory, JNI libraries) and, when set, `spark.executor.pyspark.memory`. The overhead default is 10% of executor memory with a 384 MiB minimum; for non-JVM jobs on Kubernetes the configuration docs give a larger default factor of 0.40, because Python needs room. The cluster manager enforces the total, not the parts. When it is exceeded, YARN kills the container ("Container killed by YARN for exceeding memory limits ... consider boosting spark.executor.memoryOverhead") and Kubernetes reports `OOMKilled` with exit code 137. In both cases the JVM never throws an `OutOfMemoryError`; the process simply disappears, which is the signature of an out-of-container kill rather than a heap problem.

**What `spark.executor.pyspark.memory` does.** If it is not set, Spark does not limit Python memory at all and the workers share the overhead allowance with the JVM's off-heap use. If it is set, two things change. First, on YARN and Kubernetes the amount is added to the container request, so the cluster reserves it. Second, each Python worker applies a limit on its address space (using Python's `resource` module, where available), so a runaway function gets a Python `MemoryError` inside the worker instead of taking down the whole container. A Python `MemoryError` is an ordinary task failure that Spark retries and reports with a traceback, which is far easier to diagnose than a vanished container.

**Sizing.** A Python worker exists per concurrently running task, so the budget is roughly: `cores / spark.task.cpus` workers, times the largest working set of one worker. The working set of a pandas UDF worker is the Arrow batch plus the pandas copy plus whatever the function builds, and for a grouped function (`applyInPandas`) it is the whole group. Typical starting points: a pandas-heavy executor with 4 cores gets 2 to 4 GiB of `spark.executor.pyspark.memory` in addition to a normal heap and overhead; a job with only built-ins needs none.

```properties
spark.executor.memory            8g
spark.executor.memoryOverhead    1g
spark.executor.pyspark.memory    3g      # container request = 8 + 1 + 3 = 12 GiB
spark.sql.execution.arrow.maxRecordsPerBatch   5000
```

> **Pitfall:** Raising only `spark.executor.memory` to cure "container killed" errors makes the container bigger but also gives the heap a larger share; if Python was the cause, the kill returns. Read the message: the failing process is the container, so size the non-heap parts first.

> **Tip:** Python memory is bounded by two levers you control: batch size (`maxRecordsPerBatch`, smaller for wide rows) and group size (avoid `applyInPandas` on skewed keys; salt the key or aggregate in the JVM first). Both lower the per-worker peak without extra hardware.

::: deeper
**Settings that look related.** `spark.python.worker.memory` (default `512m`) is the amount of memory a Python worker may use for aggregation in the RDD API before spilling to disk; it is not a hard limit and does not apply to DataFrame UDFs. `spark.python.worker.reuse` (default `true`) keeps workers across tasks; with reuse a leaked reference survives between tasks, so a growing cache or global in a UDF can bloat a long-lived worker. `spark.sql.planner.pythonExecution.memory` caps Python execution memory on the *driver* side (for example for Python-based analysis of data sources) and is separate from the executor setting. For idle workers, the `spark.python.worker.idleTimeoutSeconds` family of settings exists, and `spark.sql.execution.pyspark.udf.faulthandler.enabled` dumps Python tracebacks when a worker crashes or hangs.

**How an out-of-memory in Python shows up.** The task attempt either fails with a Python `MemoryError` (limit set, worker alive) or the executor is lost with exit code 137 or a YARN diagnostic (limit not set or a native allocation not covered by the address-space cap). In the Spark UI the signature of the second case is *Executors* tab entries removed with "Container killed" reasons, repeated stage retries and no GC pressure on the lost executors. The [OOM section](#oom) has the full decision tree; the Python-specific question is "is the lost memory inside a worker process?", answered by looking at what the failing stage contains (a UDF, `applyInPandas`, a huge Arrow batch).

**Memory multiplication.** Each worker holds its own copy of everything it loads: a model, a lookup dict, a broadcast variable. With 4 concurrent tasks, a 1 GiB model means 4 GiB of Python memory per executor, outside the heap. Iterator-style pandas UDFs load a model once per task rather than once per batch, but not once per executor; the next topic covers the alternatives.

**Off-heap interplay.** Arrow buffers on the JVM side are allocated off-heap (direct memory), which is charged to overhead, not to the heap. Large Arrow batches on wide rows therefore need *both* `memoryOverhead` and `pyspark.memory`. See [JVM and garbage collection tuning](#gc) for how direct memory is accounted.

> **Interview:** *"PySpark executors are being killed by YARN, but there are no Java OOMs. What do you check?"* Say that a kill with no Java `OutOfMemoryError` means the container limit was exceeded by something outside the heap, and in a PySpark job the first suspect is Python workers. Check whether `spark.executor.pyspark.memory` is set; if not, Python is eating the overhead allowance. Identify what the failing stage runs (pandas UDF, `applyInPandas` over a large group, large Arrow batches, a big object loaded per worker), reduce batch or group size, then set `spark.executor.pyspark.memory` and raise `memoryOverhead` so the request matches reality, and remember that each concurrent task has its own worker.
:::

::: check
?? Which processes does `spark.executor.pyspark.memory` budget, and where do they live?
The Python worker processes of an executor, which live outside the JVM heap and are added to the container request when the setting is used.

?? What happens to Python memory if `spark.executor.pyspark.memory` is not set?
Spark places no limit on it and the workers share the memory overhead allowance with the JVM's other off-heap use, so heavy Python work can get the container killed.

?? Why does a 1 GiB object loaded inside a UDF cost more than 1 GiB per executor?
Each concurrently running task has its own Python worker, and each worker loads its own copy.
:::

::: resources
- Docs: [Spark configuration: application properties](https://spark.apache.org/docs/latest/configuration.html) · `spark.executor.pyspark.memory`, `memoryOverhead` and `spark.python.worker.*`
- Docs: [Running Spark on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · how container limits are computed from the memory settings
- Docs: [Running Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · the non-JVM overhead factor and pod memory limits
- Repo: [PythonRunner.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/api/python/PythonRunner.scala) · where the Python memory limit is passed to workers
- Docs: [PySpark debugging and profiling](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · memory profiling and worker faulthandler options
:::

### Broadcasting Python objects vs broadcast joins

::: plain
A lookup table can be handed out in two ways. A Python broadcast variable is a photocopy of the whole booklet given to every worker *process*, who each keep it on their desk. A broadcast join gives each *office* one shared copy that the database engine itself knows how to search. The second is cheaper, safer and something the optimizer can plan around.
:::

**Two different mechanisms.**

| | `sc.broadcast(obj)` | Broadcast join (`broadcast(df)` or auto) |
|---|---|---|
| What is shipped | A pickled Python object | A DataFrame collected to the driver and turned into a hash relation |
| Where it lives | Each Python worker process, unpickled separately | Once per executor JVM, shared by all tasks |
| Used from | Inside UDFs or RDD functions | The join operator in the plan |
| Optimizer aware | No | Yes (statistics, AQE can switch to it) |
| Spark Connect | Not available (no `SparkContext`) | Works, it is just a plan |
| Memory cost | objects times concurrent workers | one structure per executor |

**How `sc.broadcast` works.** The driver pickles the object, splits it into blocks and publishes them through the same `TorrentBroadcast` mechanism as JVM broadcasts, so executors fetch blocks from the driver and from one another. Each Python worker that needs the value unpickles it the first time `.value` is read and keeps it as long as the worker lives, which with `spark.python.worker.reuse=true` means across tasks. Reading `.value` once outside a per-row function matters: touching it inside the function is cheap after the first read, but code that rebuilds a derived structure per row defeats the point.

**How a broadcast join works.** The small side is collected to the driver, built into a `HashedRelation`, broadcast to all executors, and each task probes it while streaming the large side, so the large table is not shuffled. Spark chooses it automatically when the estimated size is below `spark.sql.autoBroadcastJoinThreshold` (10 MiB by default), when AQE finds at runtime that a side is small, or when you force it with the `broadcast()` function or a `BROADCAST` hint. See [Joins](#joins) for the join strategies and why a hash join needs the small side to fit in memory.

```python
codes = spark.createDataFrame(list(lookup.items()), "code STRING, name STRING")
df.join(F.broadcast(codes), "code", "left").explain()
# BroadcastHashJoin [code], [code], LeftOuter, BuildRight
#   +- BroadcastExchange HashedRelationBroadcastMode(...)
```

The lookup that used to live in a UDF (`lambda c: lookup.get(c)`) becomes a left join, runs entirely in the JVM and no Python process starts at all.

> **Pitfall:** A broadcast variable that is "small" in the driver can be large when unpickled per worker, and the same object is duplicated for every concurrent task. A 400 MiB dict on a 6-core executor is 2.4 GiB of Python memory that nobody budgeted.

> **Tip:** A join does not fit every lookup. If the logic needs a model, a regex compiled once, or a non-tabular object, load it once per task inside an iterator-style pandas UDF (or `mapInPandas`) and keep the object local to the function, which is simpler than a broadcast variable and works under Connect.

::: deeper
**Size limits of the join.** The collected side must fit on the driver and in every executor, and building it takes time bounded by `spark.sql.broadcastTimeout` (300 seconds by default). A broadcast that is too large fails with "Cannot broadcast the table that is larger than ...". If the lookup is larger than a few hundred MiB, prefer a sort-merge or shuffled hash join (hints `MERGE` or `SHUFFLE_HASH`), or a bucketed table, instead of raising the threshold blindly; the [shuffle section](#shuffle) explains what that costs.

**Non-equi and null cases.** A UDF that does `dict.get` returns `None` for misses and treats nulls however Python does, whereas a left join with null keys follows SQL semantics (nulls never match with `=`); porting a lookup UDF to a join can silently change results for null or case-mismatched keys. Check with a small side-by-side test before replacing.

**Broadcast variables and workers.** `Broadcast.unpersist()` removes executor copies and `destroy()` removes the variable entirely; with reuse on, a Python worker may keep the unpickled object until the worker exits. Large pickles and many tiny broadcasts both hurt: the first fills memory, the second makes the driver a bottleneck for block fetches.

**Spark Connect.** Under Connect there is no `sc.broadcast` and no RDD API. Lookups become broadcast joins, or a small list is passed as a literal (`isin`, `create_map`, `F.lit`), or files are shipped with `spark.addArtifacts` and loaded in a UDF. The structured alternatives are what Connect-compatible code should use anyway.

> **Interview:** *"A UDF uses a 200 MB dictionary lookup. How would you redesign it?"* The answer: do not broadcast the dictionary to Python at all. Load the dictionary as a DataFrame and left join it with a broadcast hint when it fits (check the size and the null semantics), so the lookup runs in the JVM with one copy per executor and no Python process. If the dictionary is too big, use a shuffled join. If it must stay in Python (a model, not a table), load it once per task in an iterator pandas UDF, and set `spark.executor.pyspark.memory` for the per-worker copies.
:::

::: check
?? Why is a broadcast join usually better than a Python broadcast variable for lookups?
It stays in the JVM, is shared once per executor, is understood by the optimizer and works under Spark Connect, while a Python broadcast is unpickled per worker and used inside opaque UDFs.

?? What does a broadcast join do to the large table?
Nothing shuffles it; each task streams its partition and probes the broadcast hash relation.

?? When is a Python-side loaded object still reasonable?
When the object is not a table (a model, compiled regex), loaded once per task in an iterator-style pandas UDF.
:::

::: resources
- Docs: [RDD programming guide: broadcast variables](https://spark.apache.org/docs/latest/rdd-programming-guide.html#broadcast-variables) · the Python `sc.broadcast` API and its caveats
- Docs: [SQL performance tuning: join strategy hints](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints) · `BROADCAST` hints and the auto-broadcast threshold
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · `spark.sql.autoBroadcastJoinThreshold` and AQE
- Repo: [TorrentBroadcast.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/broadcast/TorrentBroadcast.scala) · how broadcast blocks are distributed
- Book: [The Internals of Spark SQL: broadcast joins](https://books.japila.pl/spark-sql-internals/) · physical operators for broadcast hash joins
:::

## Driver-side control flow and the client

The last group is about the program around the query. Python makes it easy to write control flow on the driver that launches work in tiny pieces, and Spark Connect makes every piece more expensive because the driver is now on the other side of a network. The fix is the same in both worlds: submit less, larger, and concurrent work.

### Driver loops and thread pools

::: plain
A loop over 5,000 customers that runs one query each is like phoning the warehouse 5,000 times to ask for one box, hanging up after each call. One call asking for all 5,000 boxes is faster. When the tasks really are unrelated, like writing 20 different tables, hire four assistants to phone at the same time.
:::

[[fig:pyperf_jobs]]

**What one small job costs.** Each action on the driver runs analysis, optimization, physical planning and code generation, then the scheduler creates a job, stages and tasks, ships the closure and collects the result. For a tiny query that fixed overhead (tens of milliseconds, more with a large plan or a remote catalog) dwarfs the work, and during it the executors are idle. On Spark 4.3.0 in `local[4]`, fifty `filter(cid == c).agg(sum)` actions over a cached 100,000-row table took 3.67 s; one `isin` plus `groupBy` query covering 200 customers took 0.41 s. The loop's cost grows with iterations; the single query's barely does.

**Restructure instead of looping.** The usual rewrites: turn the loop variable into a join key or a `groupBy` (`isin`, join against a small DataFrame of ids); replace per-item `count()` checks with one aggregation that computes all counts at once; avoid `collect()` inside the loop and any `.count()` used only to "see if anything happened"; and compute derived columns once and reuse them with `cache()` rather than recomputing the lineage per iteration.

**When the jobs are truly independent,** such as ingesting 20 unrelated tables, a thread pool lets several jobs run at once. A `SparkContext` is thread-safe: each thread submits its own jobs, and the scheduler interleaves their tasks onto the same executors. Threads here only wait on the JVM, so Python's GIL is not a bottleneck.

```python
from concurrent.futures import ThreadPoolExecutor
def build(t): spark.table(f"raw.{t}").transform(clean).write.mode("overwrite").saveAsTable(f"silver.{t}")
with ThreadPoolExecutor(max_workers=4) as pool:
    list(pool.map(build, tables))   # list() surfaces exceptions
```

On `local[4]`, eight single-partition jobs took 0.60 s one after another and 0.18 s with four threads.

> **Pitfall:** Threads do not create cores. If one job already fills the cluster (many tasks per executor core), more threads only add scheduling and planning work. Concurrency pays when jobs are small, narrow or end in a straggler tail that leaves slots idle.

> **Tip:** Cap `max_workers` by what the cluster can hold, not by what the table count suggests, and make failures visible: `pool.map` raises only when you consume the results.

::: deeper
**Scheduling between concurrent jobs.** Within one application the default `spark.scheduler.mode` is `FIFO`: the first job gets priority for slots, later jobs get leftovers. With `FAIR` and pools (`spark.scheduler.pool` as a thread-local property), concurrent jobs share slots round-robin so short jobs are not starved by long ones. See [Execution model and scheduling](#sched).

**Thread-local state.** Job group, description and scheduler pool are thread-local properties (`setJobGroup`, `setLocalProperty`); `pyspark.InheritableThread` propagates them to child threads, so plain `threading.Thread` can lose the job group that `cancelJobGroup` relies on. Give each pooled job a description so the UI's Jobs tab is readable.

**Dynamic allocation and concurrency.** With dynamic allocation, concurrent pending tasks raise the executor target, so a pool can scale the cluster up faster than serial jobs; it also means idle executors are released more slowly while jobs overlap.

**Correctness traps.** Concurrent writes to the same table or path, shared mutable Python state, temp views with the same name (session-scoped and shared by threads in one session) and non-thread-safe libraries are the usual bugs. On transactional table formats, concurrent commits to one table follow the table's conflict rules; see [lakehouse formats](index.html#lakehouse) in the Data Engineering course. For dependency-aware workflows beyond a pool, use an orchestrator (see the [system design material](index.html#design)).

> **Interview:** *"A nightly PySpark job loops over 3,000 partitions and runs a query for each. How do you speed it up?"* First remove the loop: express it as one query keyed by the partition value (group, join or window), so planning happens once and the cluster is full. If the work really is independent and different per item, use a bounded thread pool so jobs overlap, optionally with the FAIR scheduler, and keep an eye on driver memory, concurrent writes and executor saturation. Verify with the Jobs tab: a staircase of small sequential jobs becomes a few wide ones.
:::

::: check
?? Why is a driver loop launching one job per item slow?
Every action pays planning and scheduling overhead while the executors sit idle, so the cost scales with iterations instead of data.

?? When is a driver thread pool the right tool?
When the jobs are independent and small enough that one job does not fill the cluster, so overlapping them uses idle slots.

?? Does Python's GIL limit concurrent Spark jobs from threads?
Not much, because the threads mostly wait on the JVM; the real limits are cluster capacity and driver resources.
:::

::: resources
- Docs: [Job scheduling: scheduling within an application](https://spark.apache.org/docs/latest/job-scheduling.html#scheduling-within-an-application) · thread-safe submission, FIFO and FAIR pools
- Docs: [PySpark: InheritableThread](https://spark.apache.org/docs/latest/api/python/reference/api/pyspark.InheritableThread.html) · propagating job group properties to threads
- Repo: [DAGScheduler.scala](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/DAGScheduler.scala) · how concurrent jobs are queued and turned into stages
- Docs: [Spark configuration: scheduling](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.scheduler.mode`, `spark.task.cpus` and pool settings
- Book: [The Internals of Apache Spark: DAGScheduler](https://books.japila.pl/apache-spark-internals/scheduler/DAGScheduler/) · job submission walk-through
:::

### Spark Connect overheads and profiling Python UDFs

::: plain
With Spark Connect your Python program is no longer inside the Spark driver; it is a client that sends plans over a network and gets results back. Every question costs a round trip, and big uploads travel through a narrow pipe. Profiling is the stopwatch you attach to a Python function to see which line is slow before you rewrite anything.
:::

**What changes under Connect.** The client builds an unresolved plan locally and sends it over gRPC to the Spark Connect server, which runs the real driver. Results stream back as Arrow batches. Costs that were invisible become visible:

| Operation | Classic | Connect |
|---|---|---|
| Transformations | Py4J calls into the in-process JVM | local plan building, no server call |
| `df.columns`, `df.schema`, `explain` | immediate JVM call | analysis request to the server |
| Every action | in-process job | a network round trip plus streaming result |
| `createDataFrame(pandas_df)` | slices to the JVM | sends a local relation to the server |
| UDFs | pickled into the task | pickled into the plan, dependencies via `spark.addArtifacts` |
| `sc.broadcast`, RDDs | available | not available |

Consequences: driver loops with schema checks and small actions get slower (each is a request), so batch work and avoid `df.columns` or `count()` inside loops; send as little as possible from the client.

**Local relation limits.** `spark.sql.execution.arrow.localRelationThreshold` (48 MB by default) decides how Arrow data from the client becomes a DataFrame: below the threshold the server treats it as an in-driver collection, above it the Arrow batches are deserialized on executors. Large uploads also run into gRPC message limits, so do not push big pandas frames through the client; write them to storage and read them with Spark. `spark.sql.execution.arrow.compression.codec` can shrink Arrow payloads on the wire at the cost of CPU.

**Profiling Python UDFs.** The unified profiler is enabled with a session configuration and read back with `spark.profile`:

```python
spark.conf.set("spark.sql.pyspark.udf.profiler", "perf")   # or "memory"
df.select(f("id")).agg(F.sum("y")).collect()
spark.profile.show(type="perf")
```

On Spark 4.3.0 the `perf` output is a standard `cProfile` table per UDF (`Profile of UDF<id=...>`), listing calls, total time and the function lines. `memory` reports line-by-line memory and needs the `memory-profiler` package on the workers. Profile a *small* sample of data: the profiler adds work per call, and on a 20,000-row run the profiler's own overhead lines outweighed the function body, which means the profiler is for finding which UDF and which lines dominate, not for absolute timings.

> **Pitfall:** Profiling a full-size run, or comparing profiled times with unprofiled ones. Use the profile to rank functions, then time the rewrite without the profiler.

> **Tip:** Capture the evidence in order: Spark UI stage time, the `explain()` node (`BatchEvalPython` or `ArrowEvalPython`), then the profiler. Rewrite only the UDF that dominates.

::: deeper
**Connect internals.** The protocol is defined in protobuf (relations, commands, `ExecutePlan`, `AnalyzePlan`); results come back as streamed Arrow batches. Because the plan is sent, not executed, client-side code that depends on lazy per-call state does not exist; sessions are isolated on the server, and Python UDFs run in the server-side executors exactly as in Classic. Large `toPandas` results traverse the network twice: from executors to the Connect server, then to the client.

**Related debugging aids.** `spark.sql.pyspark.jvmStacktrace.enabled` shows the JVM stack trace with the Python error, and `spark.sql.execution.pyspark.udf.simplifiedTraceback.enabled` (default `true`) hides worker plumbing from Python tracebacks; see the debugging guide. See [Spark Connect](#connect) and [Profiling](#profiling) for the wider picture, and the [Spark UI](#ui) for the Jobs and SQL tabs.

> **Interview:** *"What is different about performance when you move a PySpark app to Spark Connect?"* The client is remote: each action, schema lookup and local-data upload is a network round trip, results stream back over gRPC as Arrow, and there is no `SparkContext`, so no `sc.broadcast` and no RDDs. So: fewer, bigger actions; no chatty loops; large local data goes through storage rather than `createDataFrame`; lookups become joins; and UDF dependencies are shipped with `addArtifacts`.
:::

::: check
?? Why does `df.columns` inside a loop get slower under Spark Connect?
Resolving the schema needs an analysis request to the server, so each call becomes a network round trip.

?? What does `spark.sql.execution.arrow.localRelationThreshold` control?
Whether Arrow data from the client is handled as a local collection on the driver (below 48 MB by default) or deserialized on executors.

?? How do you find which Python UDF is slow?
Set `spark.sql.pyspark.udf.profiler` to `perf` (or `memory`), run on a small sample and read `spark.profile.show(type="perf")`.
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · architecture, clients and what is not supported
- Docs: [PySpark debugging and profiling](https://spark.apache.org/docs/latest/api/python/development/debugging.html) · UDF profiling and debugging options for workers
- Paper: [SPARK-39375: Spark Connect SPIP](https://issues.apache.org/jira/browse/SPARK-39375) · the design proposal for the client-server split
- Docs: [Python user-defined functions in the SQL reference](https://spark.apache.org/docs/latest/sql-ref-functions-udf-scalar.html) · scalar UDF semantics
:::

## Wrap-up

### Cheat sheet

| Situation | What to do |
|---|---|
| DataFrame built-ins only | Same speed as Scala; nothing PySpark-specific to tune |
| Python UDF is slow | Replace with built-ins or SQL, else `pandas_udf`; filter rows before it |
| Reading a UDF plan | `BatchEvalPython` is pickle, `ArrowEvalPython` is Arrow |
| Arrow-optimized `@udf` | Faster transfer, still one call per row |
| `useArrow=False` | Falls back to pickle for one UDF |
| Batch sizes | 100 rows (pickle UDF), 10,000 (`arrow.maxRecordsPerBatch`) |
| `toPandas()` / `createDataFrame(pdf)` | Use Arrow; both still bound by driver memory |
| `toPandas()` too big | Aggregate, sample, `limit`, or move logic to `applyInPandas` |
| Silent Arrow fallback | Set `arrow.pyspark.fallback.enabled=false` in CI |
| Container killed, no Java OOM | Python workers: set `spark.executor.pyspark.memory`, raise overhead |
| Python memory per executor | One worker per running task, each with its own copy of loaded data |
| Lookup data | Broadcast join, not `sc.broadcast` |
| Driver loop over many items | One distributed query keyed by the item |
| Independent jobs | Bounded thread pool, FAIR scheduler if needed |
| Spark Connect | Round trip per action; no `sc.broadcast`; avoid chatty loops |
| Local data under Connect | Below 48 MB local relation threshold, else write to storage |
| Profiling | `spark.sql.pyspark.udf.profiler=perf`, `spark.profile.show()`, small sample |

### Practice

::: try
**1. A job calls `df.filter(...).toPandas()` on 300 million rows to compute a mean in pandas. The driver dies. Fix it.**
:::
?? Answer to 1
Compute the mean in Spark (`agg(F.avg(...))`) and bring back one row. If the pandas logic cannot be expressed that way, run it on executors with `applyInPandas` or `mapInPandas`, or aggregate first and `toPandas()` only a small result. Check that Arrow is enabled and that fallback is not silently masking a slow path.

::: try
**2. A pickled UDF `lambda s: s.strip().lower()` is the slowest stage in a pipeline. List the rewrites in order of preference.**
:::
?? Answer to 2
First, built-ins: `F.lower(F.trim("s"))`, which runs in the JVM with no Python worker. If the logic cannot be a built-in, a `pandas_udf` using `Series.str` so it runs per batch over Arrow. As a last step, keep the row-wise UDF but leave Arrow optimization on. Compare the stage times and check the plan node changes from `BatchEvalPython` to no Python node.

::: try
**3. A PySpark job on Kubernetes shows executors with `OOMKilled` and exit code 137, heap usage under 40%. The job uses `applyInPandas`. Diagnose and fix.**
:::
?? A solution to 3
The pod limit was exceeded by non-heap memory, and the Python workers are the likely owner. Check `spark.executor.pyspark.memory` and `memoryOverhead`; look for skewed groups, since `applyInPandas` loads one whole group per call. Reduce group size (salt or pre-aggregate), lower `arrow.maxRecordsPerBatch`, set `spark.executor.pyspark.memory` sized for cores times the worst-case group, and add it to the pod request; a Python `MemoryError` then fails one task with a traceback rather than killing the pod.

::: try
**4. Production task: a nightly script loops over 2,000 store ids, runs one query per store and appends to a results table. It takes 4 hours. Redesign it.**
:::
?? A solution to 4
Express it as one query: filter to the 2,000 ids (or join a small DataFrame of ids, broadcast), `groupBy("store_id")` and aggregate, then write once. Per-store Python logic that is truly custom goes into `applyInPandas` by store. If a few independent steps remain, run them from a bounded thread pool. Validate by comparing the Jobs tab (one wide job instead of a staircase), the output against the old results, and watching for skewed stores.

### What comes next

PySpark costs are about moving less data across runtimes and submitting work in fewer, larger pieces. The next step is the other half of job performance, what the job reads and writes: [Storage and table-format optimization](#storageopt) covers file sizes, partitioning layout and the table formats that decide how much data a query has to touch in the first place.
