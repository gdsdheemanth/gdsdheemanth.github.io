This section is for engineers who write PySpark every day and want to know what is really running when they do. It assumes [RDDs, lineage and the core abstractions](#rdd) (partitions, tasks and the driver and executor split) and the architecture section before it. Senior interviews like this area because almost every PySpark performance or memory question comes down to one fact: your Python code and Spark's engine are two different programs in two different languages, talking over a wire.

**What you will be able to do afterwards**

- Explain how a Python script starts a JVM, how a Python `DataFrame` is only a handle to a JVM object, and why a loop of tiny DataFrame calls is not free.
- Trace one task that contains a Python function: which processes exist on the executor, how rows travel (pickle or Arrow), where memory is accounted, and how to read this in a physical plan.
- Decide between a classic PySpark session and Spark Connect, and say what changes for your code.
- Ship a job's Python dependencies to every executor (`--py-files`, `--archives`, PEX or a baked image) and diagnose a driver and worker version mismatch.
- Choose sensible defaults for local mode, notebooks and `spark-submit` jobs.

**The mental model.** PySpark is a thin Python API over a JVM engine. Python never runs your query. It builds a description of the query by sending small messages to the JVM, and the JVM plans and runs it. Python code only runs on executors when your query contains Python code (a UDF, a pandas function, an RDD lambda); then each executor starts side processes that receive batches of data, run your function and send results back. Everything in this section is a detail of that picture: how the two ends find each other, how the data is encoded between them, what memory each side owns, and how the right Python gets onto every machine.

[[fig:pyRuntime]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Two runtimes, one job

A PySpark job is two programs joined by a bridge. The first topic is the driver side, where Python builds plans by calling into the JVM. The second is the executor side, where a Python function forces rows out of the JVM and into a worker process. The third is memory, because the worker lives outside the heap and is the usual reason PySpark containers get killed. The fourth is Spark Connect, which cuts the driver bridge entirely.

### The driver: Python talks to the JVM through Py4J

::: plain
Think of a remote control and a television. The remote (your Python program) has no picture inside it; it only sends short commands such as "volume up" or "change channel". The television (the JVM) does all the real work. If you press the button once a second, nobody notices; if you send ten thousand presses to build one scene, you will wait. A `DataFrame` in Python is the remote, not the picture.
:::

**How the two sides start.** There are two ways in, and both end with the same picture.

- **You run `python app.py` or open a notebook.** `SparkSession.builder.getOrCreate()` calls `launch_gateway` in `pyspark/java_gateway.py`. It starts a child process, `spark-submit pyspark-shell` (you can add arguments with `PYSPARK_SUBMIT_ARGS`), which runs a JVM whose main class is `PythonGatewayServer`. That JVM opens a Py4J `GatewayServer` on a random local port protected by a secret token, and writes the port and secret to a temporary connection-info file. Python reads the file and connects with `JavaGateway`.
- **You run `spark-submit app.py`.** Now the JVM starts first. Spark's `PythonRunner` (in `org.apache.spark.deploy`) starts your Python interpreter as a child process, with `pyspark.zip` and the Py4J zip on `PYTHONPATH`, and passes the gateway port and secret in the environment variables `PYSPARK_GATEWAY_PORT` and `PYSPARK_GATEWAY_SECRET`. Your script finds those variables and connects back. In cluster mode on YARN or Kubernetes this all happens inside the driver container, so the Python interpreter on the **driver** is the one on the cluster, not on your laptop.

[[fig:pyruntime_bridge]]

**What a call is.** Py4J is a socket protocol that lets Python invoke Java methods and hold references to Java objects. When Python holds a `JavaObject`, the real object stays in the JVM, registered in a table on the gateway server. The Python proxy is a numbered handle. When you write `df.filter(F.col("x") > 0)`, PySpark calls `df._jdf.filter(...)` over the socket; the JVM builds a new `Dataset` with a bigger logical plan and returns a new handle, which PySpark wraps in a new Python `DataFrame`. No row has moved. Transformations are cheap for this reason, and `df.explain()`, `df.schema` and `df.columns` are small calls to the JVM too (a schema is analysed in the JVM when you ask for it).

```python
df = spark.range(1_000_000).withColumn("x", F.col("id") % 7)
type(df._jdf).__name__                                  # 'JavaObject'
df._jdf.queryExecution().logical().getClass().getName() # '...catalyst.plans.logical.Project'
```

Those two lines are only to look inside; never use `_jdf` in real code, because it does not exist under Spark Connect and is not a public API.

**When data does cross.** Rows move between Python and the JVM driver in a small number of places: `collect()`, `take()`, `toPandas()` (from the JVM to Python), and `createDataFrame(local_data)` (from Python to the JVM). Everything else on the driver is plan building. This is why the first performance rule of PySpark is to stay in DataFrame expressions: a pipeline built from `F.col`, `F.when`, `F.window` and friends runs entirely in the JVM and never involves Python on an executor.

> **Pitfall:** Each Py4J call is a socket round trip, cheap on its own but not free. A loop that calls `withColumn` 300 times, or builds a plan by calling `df.columns` and `df.count()` repeatedly, spends real time in the bridge and builds a deep plan that Catalyst must analyse again at every step. Use one `select` with a list of expressions, or `withColumns` with a dict, and keep driver-side loops short.

**Where errors come from.** A failure in the JVM surfaces in Python as a `Py4JJavaError` wrapping a Java stack trace, or, for most analysis and SQL errors, as a PySpark exception such as `AnalysisException` carrying an error class (`UNRESOLVED_COLUMN.WITH_SUGGESTION`) and a Python-friendly message. The setting `spark.sql.pyspark.jvmStacktrace.enabled` (default `false`) controls whether the full JVM stack trace is appended; turn it on when the short message is not enough.

> **Tip:** `PYSPARK_DRIVER_PYTHON` chooses the interpreter for the driver and `PYSPARK_PYTHON` the one for executors (and for the driver too if the first is unset). They matter again in the packaging topic below; for now note that the bridge only needs the `pyspark` package and `py4j` on the driver's Python path, and that the pip-installed `pyspark` carries the Spark jars with it.

::: deeper
**Reference counting across the bridge.** The JVM must not free an object Python still points to, and Python must tell the JVM when it lets go. The gateway keeps referenced objects in a table keyed by id; when a Python `JavaObject` is garbage-collected, Py4J sends a small "release" message. Two consequences follow. Very large numbers of live proxies (for example, holding thousands of `DataFrame`s in a list) hold JVM memory on the driver, and a Python reference cycle can delay the release. Python-side garbage collection pauses are therefore also JVM-side memory retention.

**Failure and threads.** If the JVM dies (driver out of memory, killed by YARN), Python sees `Py4JNetworkError: Answer from Java side is empty`; read the driver container's `stderr`, not the Python traceback. Live `JavaObject` proxies pin JVM objects until Python garbage-collects them. **One gateway, many threads.** Python threads share one gateway but the JVM tracks them as separate threads. Since Spark 3.2 PySpark pins each Python thread to one JVM thread (`pyspark.InheritableThread` exists to propagate job properties such as job groups into child threads), which fixed an old bug where `setJobGroup` and local properties leaked between threads. If you run concurrent jobs from threads, use `InheritableThread` rather than bare `threading.Thread`.

> **Interview:** "Is PySpark slower than Scala Spark?" A strong answer: "For DataFrame and SQL code the difference is close to nothing, because Python only builds the plan through Py4J and the JVM runs the same optimised, code-generated plan. The cost appears when Python code has to run on executors: Python UDFs, RDD lambdas and pandas functions need a worker process and a serialization round trip per batch, and they block whole-stage code generation across the Python operator. So I keep logic in built-in functions, and where I need Python I prefer Arrow-based pandas or Arrow UDFs, and I check the plan for `BatchEvalPython` and `ArrowEvalPython`."
:::

::: check
?? What does `df.filter(...)` do in the Python process, and does it touch data?
It sends a method call over Py4J to the JVM, which builds a new `Dataset` with a bigger logical plan and returns a handle. No rows move and nothing is computed.

?? In `spark-submit app.py`, which process starts first and how does Python find the JVM?
The JVM starts first, and `PythonRunner` launches the Python interpreter with `PYSPARK_GATEWAY_PORT` and `PYSPARK_GATEWAY_SECRET` set. Your script connects back to the gateway with that port and secret.

?? Why is a loop of 300 `withColumn` calls a bad idea?
Each call is a Py4J round trip and a new analysed plan on the JVM, so analysis cost grows with plan depth. One `select` or `withColumns` builds one plan.
:::

::: resources
- Docs: [PySpark overview](https://spark.apache.org/docs/latest/api/python/index.html) · official entry to the Python API and tutorials
- Docs: [The Internals of PySpark: Py4JServer](https://books.japila.pl/pyspark-internals/Py4JServer/) · the JVM side of the gateway
- Blog: [Spark Internals stories: Two runtimes, one job](https://vinodkc.github.io/sparklearning/python/pyspark_bridge.html) · Vinod KC's walk through the bridge
- Book: [The Internals of PySpark](https://books.japila.pl/pyspark-internals/) · Jacek Laskowski's book on the Python integration
- Repo: [pyspark/java_gateway.py](https://github.com/apache/spark/blob/master/python/pyspark/java_gateway.py) · how the gateway is launched and authenticated
- Docs: [Py4J](https://www.py4j.org/) · the bridge library itself
:::

### The executor: Python workers and the data path

::: plain
Imagine a restaurant kitchen (the executor JVM) that is very fast with the dishes on its own menu (built-in functions). One day a customer asks for a dish only a visiting chef knows (your Python function). The kitchen cannot cook it, so it hands the ingredients through a hatch to the visitor, waits, and takes the plated result back. The hatch, the packing and unpacking, and the visitor's own pace are the extra cost. A dish on the menu never touches the hatch.
:::

**When Python runs on an executor at all.** A query made only of built-in functions never starts a Python process on an executor. Python appears when the physical plan contains one of these operators:

| Plan operator | Comes from | Moves data as |
|---|---|---|
| `BatchEvalPython` | Python UDF with Arrow turned off (`useArrow=False`) | pickled batches of rows |
| `ArrowEvalPython` | Arrow-optimised Python UDF, pandas UDF, Arrow UDF | Arrow record batches |
| `MapInPandas`, `MapInArrow` | `mapInPandas`, `mapInArrow` | Arrow batches |
| `FlatMapGroupsInPandas`, `FlatMapCoGroupsInPandas` | `applyInPandas`, `cogroup().applyInPandas` | Arrow, one group at a time |
| `AggregateInPandas`, `WindowInPandas` | grouped-aggregate pandas UDFs | Arrow |
| `PythonRDD` / `MapPartitionsRDD` of Python | RDD `map`, `flatMap`, `mapPartitions` | pickled batches |

You can see the boundary in a plan. In Spark 4.3 an ordinary `@udf` already uses Arrow, because `spark.sql.execution.pythonUDF.arrow.enabled` is `true` (it became the default in 4.2). Setting it to `false` gives the old pickle operator:

```text
*(2) Project [pythonUDF0#4L AS y#3L]
+- ArrowEvalPython [plus1((id#0L % 7))#2L], [pythonUDF0#4L], 101     <- default in 4.3
   +- *(1) Range (0, 1000000, step=1, splits=4)

+- BatchEvalPython [plus1(id#0L)#1L], [pythonUDF0#3L]                 <- Arrow turned off
```

Note the two stars: `*(1)` and `*(2)`. Each Python operator cuts the whole-stage code-generation pipeline in two, so Spark cannot fuse the rows before and after into one tight loop. That, plus the serialization, is the real cost of a Python function.

[[fig:pyruntime_worker]]

**What happens inside one task.** Follow a task whose plan contains `ArrowEvalPython`.

1. The task runs in a thread of the executor JVM. The first time any task on that executor needs Python, `PythonWorkerFactory` starts a **daemon**: a long-lived Python process running `pyspark.daemon`. It listens on a local socket.
2. For each task, the JVM asks the daemon for a worker. The daemon `fork`s a child (`pyspark.worker`) and hands it a socket. Forking is cheap because the daemon already has `pyspark` imported.
3. The JVM sends a header over the socket: Python version, task context, the cloudpickled function bytes, the argument offsets and the eval type (the `101` in the plan above is such a code). The worker checks that its Python minor version matches the driver's.
4. A **writer thread** in the JVM (`PythonRunner`) pulls rows from the upstream operator and writes them to the socket. The task thread meanwhile **reads** result bytes from the same socket. Writing and reading are on different threads because otherwise both sides could block waiting for each other with full buffers.
5. The worker reads a batch, calls your function, and writes the result batch back. For the Arrow path a batch holds up to `spark.sql.execution.arrow.maxRecordsPerBatch` rows (default `10000`) and is read by pandas or PyArrow with almost no copying.
6. At the end of the partition the worker returns normally. With `spark.python.worker.reuse` (default `true`) the worker goes back to an idle pool in the JVM and serves a later task that uses the same Python executable and environment variables; with `false` it exits and the daemon forks a new one for each task.

So a Python function does not cost "Python is slow" so much as: two copies of the data (once into Arrow or pickle format, once out), a context switch across a socket, a codegen boundary, and Python code running one interpreter thread per task. The optimizer also treats a Python UDF as a black box. It cannot push a filter that refers to the UDF's result below the UDF, cannot prune work inside it, and cannot constant-fold it; filters on ordinary columns can still be pushed below it. Consecutive UDFs on the same row batch are chained into one Python round trip.

**Pickle versus Arrow.** The old path pickles each row, a tuple of Python objects, into byte batches. The function receives one row's values at a time, so the Python interpreter does per-row work: unpack, call, re-pack. The Arrow path moves **columns**: the JVM builds an Arrow record batch (a contiguous buffer per column), the worker views it as a `pyarrow.RecordBatch` and turns it into pandas `Series` or Arrow arrays, and your function gets whole vectors. Numpy and pandas then do the arithmetic in C. The Arrow-optimised regular UDF still calls your function once per row, but the transfer is columnar, which is why it is faster than pickle for the same code; a real vectorised pandas UDF is faster again because the function itself is vectorised.

| Path | Transfer | Function call | Typical use |
|---|---|---|---|
| Pickle (`BatchEvalPython`) | row batches, pickled | once per row | legacy, `useArrow=False`, unsupported types |
| Arrow regular UDF | Arrow batches | once per row | default for `@udf` in 4.3 |
| pandas UDF / Arrow UDF | Arrow batches | once per batch | vectorised logic, ML inference, numpy |
| `toPandas()` with Arrow | Arrow batches | none | moving results to the driver |

The same Arrow switch controls driver-side conversion:

```python
spark.conf.get("spark.sql.execution.arrow.pyspark.enabled")   # 'true' by default in 4.3
pdf = df.limit(100_000).toPandas()     # columnar transfer instead of row-by-row pickling
```

> **Pitfall:** On Spark 3.x and early 4.x the Arrow settings are not on by default. If you maintain older clusters, set `spark.sql.execution.arrow.pyspark.enabled=true` yourself, and note that `spark.sql.execution.arrow.pyspark.fallbackEnabled` (default `true`) silently falls back to the slow path for unsupported types. A silent fallback is a classic reason a "fast" job is slow.

> **Tip:** Treat `maxRecordsPerBatch` as a memory dial and not a speed dial. Wide rows (arrays, long strings, image bytes) with 10,000 rows per batch can be hundreds of megabytes per batch in the worker. Lower it when pandas UDFs hit memory limits.

::: deeper
**The wire format.** The header and the data share one socket, framed with 4-byte lengths. The JVM serializes with `ArrowWriter` into `ArrowStreamWriter` and the worker reads with `pyarrow.ipc`. The pickle path uses `BatchedSerializer` or `AutoBatchedSerializer` (which grows the batch size while the batches stay small, doubling until a size limit). Functions are always shipped with `cloudpickle`, which serializes closures and lambdas by value; **data** pickling uses the standard `pickle`. This is why a UDF can capture a large local variable and break: the whole closure, including that variable, is pickled and sent for each task, and a broadcast variable is the right tool.

**The classes to know.** On the JVM side, `BasePythonRunner` (and `PythonRunner`, `ArrowPythonRunner`) owns the socket, writer thread and reader; `PythonWorkerFactory` owns daemon and idle workers; `ExtractPythonUDFs` is the Catalyst rule that pulls Python UDFs out of expressions into the `*EvalPython` operators. On the Python side, `pyspark/daemon.py` forks, and `pyspark/worker.py` has `main()` and one `read_udfs` branch per eval type.

**Settings worth knowing.** `spark.python.use.daemon` (default `true`) and `spark.python.worker.module` / `spark.python.daemon.module` control how workers are started. When a worker crashes with no traceback (a segfault in a C extension), set `spark.sql.execution.pyspark.udf.faulthandler.enabled` (default `false`) to get a Python traceback in the executor's `stderr`, where all worker `print` output also lands.

> **Interview:** "A Python UDF job is slow. How do you speed it up?" A strong answer: "First I check whether the logic can be built from built-in functions or Spark SQL expressions, because that removes Python from the executors entirely and keeps code generation and pushdown. If not, I look at the plan: `BatchEvalPython` means pickle, so I enable Arrow-optimised UDFs or switch to a pandas UDF so the function is vectorised and data moves as columnar batches. I also keep expensive initialisation (model load, connection) out of the per-row path by using an iterator-style pandas UDF or `mapInPandas`, tune `maxRecordsPerBatch` for memory, and check the UI for skew, since a few big partitions decide the stage time."
:::

::: check
?? A query uses only built-in functions. Do Python worker processes start on executors?
No. Built-in functions run entirely in the JVM. Python workers start only for Python UDFs, pandas or Arrow functions, or RDD lambdas.

?? Which plan operator tells you a UDF is using the pickle path, and which the Arrow path?
`BatchEvalPython` is pickle; `ArrowEvalPython` is Arrow. Both break whole-stage codegen into two pipelines.

?? What does `spark.python.worker.reuse` change, and what is its default?
It keeps Python workers alive and idle in a pool after a task so later tasks avoid forking and re-importing. Default `true`; `false` makes the daemon fork a new worker per task.
:::

::: resources
- Docs: [The Internals of PySpark: PythonRunner](https://books.japila.pl/pyspark-internals/PythonRunner/) · documents Spark 3.5, but the structure is the same in 4.x
- Docs: [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · pandas UDFs, `toPandas`, batch size, fallback
- Repo: [pyspark/worker.py](https://github.com/apache/spark/blob/master/python/pyspark/worker.py) · the worker main loop and per-eval-type readers
- Repo: [pyspark/daemon.py](https://github.com/apache/spark/blob/master/python/pyspark/daemon.py) · the forking daemon
- Blog: [Spark Internals stories: Two runtimes, one job](https://vinodkc.github.io/sparklearning/python/pyspark_bridge.html) · the same path told as a story
- Docs: [Configuration: runtime environment](https://spark.apache.org/docs/latest/configuration.html) · the `spark.python.*` and `spark.executor.pyspark.*` entries
:::

### Python memory: the process outside the heap

::: plain
A hotel has a room allowance per guest, and the executor JVM is the guest that booked. A Python worker is a plus-one who sneaked in. If nobody wrote the plus-one into the booking, the room still gets the same total space, so the guest's own luggage (the JVM heap) and the plus-one's compete for it. When the room is over capacity, the hotel (YARN or Kubernetes) does not negotiate; it evicts the whole party.
:::

**Where the memory is.** An executor container holds several things, and only some are the JVM heap.

| Region | Size setting | What lives there |
|---|---|---|
| JVM heap | `spark.executor.memory` | execution and storage memory, user objects |
| Memory overhead | `spark.executor.memoryOverhead` | JVM metaspace, thread stacks, Netty direct buffers, off-heap, and (if nothing else is set) **Python workers** |
| Python memory | `spark.executor.pyspark.memory` | Python workers: interpreter, pandas and Arrow buffers, your data structures |
| Off-heap | `spark.memory.offHeap.size` | Tungsten off-heap pages if enabled |

The container request on YARN or Kubernetes is the sum of those that apply. The overhead default is the larger of 384 MiB and `spark.executor.memoryOverheadFactor` (10%) of the heap. On Kubernetes, the factor for non-JVM jobs (PySpark and SparkR) defaults to `0.4`, since Python jobs need much more room outside the heap. If `spark.executor.pyspark.memory` is **not set**, Spark does not reserve anything for Python separately and does not limit it; Python workers simply take what they can from whatever the container has beyond the heap. When it **is** set, the amount is added to the container request, and on Linux the worker sets a per-process address-space limit (`RLIMIT_AS`) from it, so an over-allocation raises a Python `MemoryError` inside the worker instead of being killed by the container manager.

A worked example: an executor with `spark.executor.memory=8g` and four cores. Overhead is `max(384 MiB, 0.1 * 8 GiB)` = 819 MiB. Four tasks run in parallel and, with a pandas UDF, each has a worker holding its Arrow batches plus a pandas copy plus your function's temporaries. At 10,000 rows of 2 KB each a batch is about 20 MB, and pandas conversion plus function work often multiplies that by a factor of three to five, so roughly 100 MB per worker at the peak and 400 MB for four workers, plus the interpreter and imports (pandas, numpy, scikit-learn can take 200 to 500 MB each, per worker process). That already exceeds 819 MiB, and the JVM heap looks fine. The container is killed with exit code 137 or the YARN message "Container killed by YARN for exceeding memory limits", while the heap graph in the UI is half empty.

> **Pitfall:** A grouped pandas function (`applyInPandas`) loads **one whole group** into a pandas DataFrame in the worker. A skewed group of 5 GB needs that in Python memory plus conversion copies, no matter how large the JVM heap is. Fix the skew first, split the group (add a salt column), or write a function that works in chunks.

**Sizing rules that work in practice.**

1. Budget Python memory explicitly for any job with pandas or Arrow functions: set `spark.executor.pyspark.memory` to the peak per-executor Python usage (workers on all cores together), starting from 1 to 2 GB per core, and measure.
2. Lower `spark.executor.cores` if each worker needs a lot, because memory per executor is shared by one worker per concurrent task.
3. Lower `spark.sql.execution.arrow.maxRecordsPerBatch` for wide rows.
4. Do not raise `spark.executor.memory` as the fix: it makes the heap larger but leaves the Python side starved, and bigger heaps pay more garbage-collection cost.

`spark.python.worker.memory` (default `512m`) is a different thing: it is the amount of memory a Python worker uses for aggregation in RDD operations before it spills to disk. It does not limit the worker's total memory and does not apply to DataFrame or pandas functions.

::: deeper
**How the limit is enforced.** The JVM passes `spark.executor.pyspark.memory` to each worker through an environment variable; `worker.py` calls `resource.setrlimit(resource.RLIMIT_AS, ...)` on Linux, only when the platform has the `resource` module. On macOS and Windows the limit is not applied, so tests in local mode can pass where the cluster fails. The limit is on virtual address space, so native libraries that map large virtual regions without using them can hit it earlier than the resident size would suggest. A job that works with `pyspark.memory` unset and fails with it set has this signature.

> **Interview:** "Your PySpark executors keep getting killed with the heap half empty. What do you do?" A strong answer: "That points at memory outside the heap. In PySpark the Python workers count against the container but not the heap, so I check whether `spark.executor.pyspark.memory` is set; if not, I set it and raise the overhead budget for the container, then look at what the workers hold: pandas UDF batch size, group size in `applyInPandas`, and big captured variables. I reduce `maxRecordsPerBatch`, fix skew, cut cores per executor so fewer workers share the container, and verify with container metrics rather than the Spark UI, which shows only the heap."
:::

::: check
?? Executors are killed for exceeding memory limits but the JVM heap is only half full. What do you check first in a PySpark job?
Whether Python worker memory is the problem: `spark.executor.pyspark.memory` unset means workers eat the overhead allowance. Set it, enlarge the container, and reduce pandas batch or group sizes.

?? What is the default container overhead and how does Kubernetes change it for PySpark?
The larger of 384 MiB and 10% of the heap; for non-JVM jobs on Kubernetes the factor defaults to 0.4.

?? Does `spark.python.worker.memory` cap a Python worker's total memory?
No. It is how much memory a worker uses for RDD aggregation before spilling to disk (default 512m). The cap is `spark.executor.pyspark.memory`.
:::

::: resources
- Docs: [Configuration: application properties](https://spark.apache.org/docs/latest/configuration.html#application-properties) · `memoryOverhead`, `pyspark.memory`, `python.worker.memory`
- Docs: [Running on Kubernetes: memory overhead](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · the non-JVM overhead factor of 0.4
- Docs: [Running on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · container sizing and `yarn logs`
- Docs: [SPARK-25004](https://issues.apache.org/jira/browse/SPARK-25004) · added `spark.executor.pyspark.memory` (Spark 2.4) to set the worker's `RLIMIT_AS`
- Repo: [pyspark/worker.py](https://github.com/apache/spark/blob/master/python/pyspark/worker.py) · where the address-space limit is applied
:::

### Spark Connect: a Python client with no JVM

::: plain
In the classic design, every user who wants to use the television must carry a television with them, with its cables and power supply (a JVM in your process). Spark Connect is a universal remote that talks to one television in a shared room. The remote is tiny and can be written in any language, the television is upgraded by the building's staff, and if someone drops their remote, the television does not go dark.
:::

**What it is.** In **Spark Connect** (introduced in Spark 3.4, the client-server mode that became the main way to use Spark from Python in 4.x) the driver-side program is split in two. A **Connect server** is a Spark driver that exposes a gRPC service, by default on port `15002`. A **client** (Python, Scala, Java, Go, Rust, Swift) builds queries as unresolved logical plans in a protobuf format and sends them over gRPC. The server resolves and optimises them with Catalyst, runs them, and streams the results back as Arrow batches. The Python client contains no Py4J and no JVM.

| | Classic PySpark | Spark Connect |
|---|---|---|
| Driver JVM | in your process tree (Py4J) | in the server |
| Client install | full `pyspark` (jars included, hundreds of MB) | `pyspark-client` (a wheel of about 1.7 MB for 4.3.0) or `pyspark[connect]` |
| `df.filter(...)` | Py4J call, plan built in your JVM | protobuf message built in Python, sent at the next RPC |
| Analysis errors | at the call | often later, when the plan reaches the server |
| `SparkContext`, RDDs, `_jdf` | available | not available |
| Many users | one driver each | one server, sessions isolated per client |
| Upgrade | client and engine move together | server upgrades without touching clients (within compatibility rules) |

```python
from pyspark.sql import SparkSession
spark = SparkSession.builder.remote("sc://spark-connect.internal:15002").getOrCreate()
```

The connection string can carry settings after the host, such as `;token=...` and `;use_ssl=true`, and the environment variable `SPARK_REMOTE` supplies it without code changes. A server is started with `sbin/start-connect-server.sh` (or the `spark-connect-shell`), and in Spark 4.0 and later the full `pyspark` package can switch modes with `spark.api.mode=connect` (or `SPARK_API_MODE`), so the same program can run on either side.

**What does not change.** Your DataFrame and SQL code, and Python UDFs. A Python UDF is cloudpickled in the client, shipped to the server with the plan, and runs in Python workers on the executors exactly as described in the previous topics. Python functions still need the same dependencies and Python minor version on the executors as on the **client**, because the client's cloudpickle bytes are what the workers load.

**What changes in practice.**

- **Laziness.** The client holds only a plan. Calls that need a schema, like `df.columns`, `df.schema` or `df.printSchema()`, make an analysis RPC and can raise errors; plain transformations may not. A typo in a column name may only fail at `show()`.
- **Every action is a network round trip**, and result data travels as Arrow over gRPC. A `collect()` of a million rows is limited by the network, not by Py4J, and requests larger than `spark.connect.grpc.maxInboundMessageSize` fail (a large `createDataFrame` from local data is the usual way to hit it).
- **No `SparkContext`.** RDDs, broadcast variables and accumulators are not part of the Connect API. Use DataFrame operations, the `F.broadcast` join hint and SQL.
- **Dependencies.** `spark.addArtifacts("deps.zip", pyfile=True)` uploads a zip to the session so that UDFs can import it, and `archive=True` ships an archive (a packed environment) for the session; this is the Connect counterpart of `--py-files` and `--archives`.
- **Isolation.** User Python code does not run inside the server JVM, and each session has its own state (temp views, configs, UDFs), so one client's bad UDF cannot corrupt another's session. The server itself is still a single driver, so it is a shared point of failure and a capacity limit.

> **Pitfall:** A notebook cell that works in classic mode and fails under Connect usually touches the JVM directly: `spark.sparkContext`, `df.rdd`, `spark._jvm`, `spark._jsparkSession`, or a broadcast variable. Search for those before migrating.

::: deeper
**Design and history.** The SPIP is SPARK-39375 ("Spark Connect: a client and server interface for Apache Spark"). The motivation is the list of things the embedded-driver model makes hard: the driver and client share a JVM and its memory, upgrading the client forces upgrading the engine, language bindings must embed the JVM or use Py4J, and a long-running IDE or notebook process holds a full driver. Connect separates concerns by making the plan protobuf the API contract. The proto messages (`Relation`, `Expression`, `Command`, `Plan`) live in `sql/connect/common/src/main/protobuf`. The server side `SparkConnectService` holds per-session `SessionHolder`s and executes plans as Catalyst `LogicalPlan`s produced by `SparkConnectPlanner`.

**Version notes.** Spark 3.4 shipped the first Python and Scala clients. Spark 4.0 added the `pyspark-client` package and made Connect a first-class API with close to full DataFrame and SQL coverage. In 4.x, `spark.api.mode` lets the same code choose. Check the compatibility notes before mixing a 4.x client with an older server: the guarantees are about protocol compatibility, not about every new feature being present.

> **Interview:** "Why would you adopt Spark Connect?" A strong answer: "It decouples client from engine. Applications and notebooks become thin clients without a JVM or Py4J, the engine upgrades independently, many users share a managed server with isolated sessions, and the language bindings share one plan protocol. The cost is that RDD and `SparkContext` code stops working, errors can surface at execution instead of at the call, there is a network hop per action, and the server becomes a shared service I must size, secure and keep highly available. For batch jobs run by `spark-submit` I would still often use classic mode; for interactive and application use Connect fits better."
:::

::: check
?? What changes for your code under Spark Connect?
No `SparkContext`, RDDs, broadcast variables or `_jdf`; errors may appear only when the plan executes on the server; results arrive as Arrow over gRPC; there is no JVM on the client.

?? Do Python UDFs still work under Connect, and where do they run?
Yes. The client cloudpickles the function and the server runs it in Python workers on executors, so executors need compatible Python and packages.

?? How do you give a Connect session a zip of Python modules?
`spark.addArtifacts("deps.zip", pyfile=True)`; use `archive=True` for an archive such as a packed environment.
:::

::: resources
- Docs: [Spark Connect Overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · official guide: server, clients, connection string
- Docs: [SPARK-39375](https://issues.apache.org/jira/browse/SPARK-39375) · the Spark Connect SPIP
- Blog: [Introducing Spark Connect](https://www.databricks.com/blog/2022/07/07/introducing-spark-connect-the-power-of-apache-spark-everywhere.html) · motivation from the original authors
- Docs: [PySpark installation: Spark Connect](https://spark.apache.org/docs/latest/api/python/getting_started/install.html) · `pyspark[connect]` and `pyspark-client`
- Repo: [sql/connect protobuf](https://github.com/apache/spark/tree/master/sql/connect/common/src/main/protobuf/spark/connect) · the plan and command messages
:::

## Environment and packaging

The first half was about how the processes talk. The second half is about which Python they run. A PySpark job fails in production more often because an executor has a different Python, a missing package or an incompatible native wheel than because of any Spark setting. The two topics below cover shipping dependencies and keeping versions aligned, and then the day-to-day choices: installing, local mode, notebooks and `spark-submit`.

### Shipping dependencies and matching Python versions

::: plain
A travelling theatre company must make sure every venue has the same props. For a few paper programs (pure Python files) you simply mail a bundle ahead of time. For heavy stage machinery (numpy, pyarrow, compiled libraries) you cannot mail pieces; you ship a whole sealed truck with the machinery already assembled, and tell each venue "use the truck's tools, not the building's". If a venue insists on its own different tools, the show stops with a version error.
:::

**What an executor needs.** When a task with Python code arrives, the worker starts with `PYSPARK_PYTHON` (or `python3`) and a path that already contains `pyspark.zip` and `py4j`. Everything else your function imports must be importable on **every executor**: your own modules, third-party packages and their native libraries. Spark does not copy your virtual environment for you. There are four ways to provide it.

| Method | Good for | Limits |
|---|---|---|
| `--py-files deps.zip` (or `.py`, `.egg`) | your own pure-Python modules and small pure-Python libraries | zip files cannot load compiled extensions (`.so`), no dependency resolution |
| `--archives env.tar.gz#environment` | numpy, pandas, pyarrow, scikit-learn: a whole packed environment | archive must match executor OS, CPU and glibc; large archives cost start-up time per executor |
| PEX file (`--files app.pex`) | one self-contained executable with dependencies | built per platform; extra tooling |
| Baked image or cluster install | stable platforms; Kubernetes with a container image per version | slower iteration, each change needs an image build |

**Pure Python: `--py-files`.** Zip the package directory so the package folder sits at the root of the zip, then pass the zip. Spark adds it to the `sys.path` of every worker (`spark.sparkContext.addPyFile(...)` does the same at runtime, and `spark.submit.pyFiles` is the config form). The example below was run in local mode; the UDF imports `mylib` from the zip:

```python
spark.sparkContext.addPyFile("deps.zip")      # deps.zip contains mylib/__init__.py
@F.udf("long")
def d(v):
    from mylib import double                 # import inside the function: resolved on the worker
    return double(v)
spark.range(3).select(d("id")).collect()     # [Row(d(id)=0), Row(d(id)=2), Row(d(id)=4)]
```

[[fig:pyruntime_ship]]

**Native code: ship the environment.** Build the environment on a machine with the **same operating system, CPU architecture and glibc** as the cluster, then pack it. With conda that is `conda pack -n myenv -o env.tar.gz`; with a venv, `venv-pack -o env.tar.gz` (the venv must be created with the same Python install path as on the target, because a venv links back to its base interpreter and `venv-pack` rewrites this). Then ship and point executors at the interpreter inside:

```text
spark-submit --archives pyspark_env.tar.gz#environment \
  --conf spark.executorEnv.PYSPARK_PYTHON=./environment/bin/python job.py
```

The text after `#` is the directory name Spark unpacks the archive into, in each executor container's working directory (YARN, Kubernetes and standalone all support `--archives`). On YARN in cluster mode the **driver** runs in a container too, so the driver also needs `spark.yarn.appMasterEnv.PYSPARK_PYTHON=./environment/bin/python`. In client mode the driver runs where you submit, so give it the local interpreter (`PYSPARK_DRIVER_PYTHON`) and executors the shipped one.

> **Pitfall:** A tarball built on a laptop (macOS or Apple Silicon) and sent to Linux x86 executors fails with "cannot execute binary file" or import errors from wheels built for the wrong platform. Build the archive in CI on the target OS image.

**Versions must line up.** The Python minor version (3.11 versus 3.12) must be the same on the driver and in every worker, because pickled function bytes and bytecode are only compatible within a minor release. The worker checks this at the start of each task and raises the error condition `PYTHON_VERSION_MISMATCH`: "Python in worker has different version ... than that in driver ..., PySpark cannot run with different minor versions". The fix is to set the interpreter variables consistently, not to patch Spark:

- `PYSPARK_PYTHON` (or `spark.pyspark.python`) is the interpreter for executors, and for the driver unless overridden.
- `PYSPARK_DRIVER_PYTHON` (or `spark.pyspark.driver.python`) sets the driver separately. A notebook uses it: `PYSPARK_DRIVER_PYTHON=jupyter`.
- Libraries must match too: a different `pyarrow` major version between driver and executors causes subtle Arrow errors; `cloudpickle` is bundled with PySpark so that one is safe.

::: deeper
**Where the file goes.** For `--py-files`, YARN and Kubernetes distribute the files via the distributed cache or the driver's file server (`spark://` URLs served by the driver over Netty), and each executor adds them to `PYTHONPATH`. A file that changes between runs while an executor is long-lived (dynamic allocation) can be stale: the executor caches by name and timestamp. For `--archives`, the unpacking happens once per container, which is why many tiny executors multiply the network and disk cost; fewer, larger executors amortise it. Check the container's working directory with a debug UDF that prints `os.listdir(".")` when imports fail.

> **Interview:** "Your PySpark job imports pandas and a company library. It runs locally but fails on the cluster with `ModuleNotFoundError`. What do you do?" A strong answer: "Executors do not inherit my environment. For the pure-Python company library I ship a zip with `--py-files`. For pandas, which has native code, I build a conda-pack or venv-pack archive on the same OS and architecture as the cluster, ship it with `--archives env.tar.gz#environment`, and set `PYSPARK_PYTHON=./environment/bin/python` for executors and, in YARN cluster mode, the application master. I confirm driver and worker Python minor versions match, and for repeatable production runs I would bake the same environment into the container image, versioned with the job."
:::

::: check
?? How do you ship numpy and pyarrow to executors on YARN?
Pack the whole environment with venv-pack or conda-pack on the same OS and architecture, ship it with `--archives`, and set `PYSPARK_PYTHON` to the interpreter inside the unpacked archive, for executors and also for the application master in cluster mode.

?? Why can `--py-files` not carry a package with compiled extensions?
Zip imports cannot load `.so` files, and `--py-files` does no dependency resolution. Use a packed environment or an image.

?? Spark reports that the worker has a different Python version than the driver. What do you check?
`PYSPARK_PYTHON` and `PYSPARK_DRIVER_PYTHON` (or `spark.pyspark.python` and `spark.pyspark.driver.python`) so that driver and every executor use the same Python minor version.
:::

::: resources
- Docs: [Python package management](https://spark.apache.org/docs/latest/api/python/tutorial/python_packaging.html) · official guide to py-files, conda, venv and PEX
- Docs: [Getting started: installation](https://spark.apache.org/docs/latest/api/python/getting_started/install.html) · supported versions, extras and environment variables
- Docs: [Running on YARN: distributing archives](https://spark.apache.org/docs/latest/running-on-yarn.html) · `--archives`, `appMasterEnv`
- Docs: [Running on Kubernetes: dependency management](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · images and remote dependencies
- Repo: [conda-pack](https://github.com/conda/conda-pack) · packs a conda environment into a relocatable archive
- Repo: [venv-pack](https://github.com/jcrist/venv-pack) · the same for virtualenvs
:::

### Installing, local mode, notebooks and spark-submit

::: plain
There are three ways to drive a car: a driving lesson (a notebook, where you try things and get feedback), a test track with no traffic (local mode, where nothing can go wrong the way it does on a motorway), and a scheduled coach service (a `spark-submit` job, where it must run the same way every night without a driver watching). Each fits a stage of the work, and the mistake is using one for another's job.
:::

**Installing.** `pip install pyspark` installs the Python package **with Spark's jars inside** (about 480 MB unpacked for 4.3 in the checked environment), so it can run local mode on its own, given a Java runtime. Extras add Python dependencies for parts of the API: `pyspark[sql]` (pandas and pyarrow), `pyspark[pandas_on_spark]`, `pyspark[ml]` and `pyspark[mllib]`, `pyspark[connect]` (gRPC and Arrow for Spark Connect) and `pyspark[pipelines]` for declarative pipelines. `pyspark-client` is the thin pure-Python Connect client with no jars. conda users install `pyspark` from conda-forge. On a cluster you normally use the Spark distribution that the platform provides rather than the pip jars, and use the pip package only for IDE completion or tests; if both exist, make sure `SPARK_HOME` and the Python package come from the same version.

**Versions in Spark 4.3.** Java 17, 21 or 25 and Scala 2.13 on the JVM side, and Python 3.11 or newer (3.10 was dropped in 4.3). Arrow-based features need PyArrow 18 or newer (the minimum in the 4.3 packaging). SparkR is deprecated. Check the installation page for the matrix before an upgrade, and pin the Python minor version in your image.

**Local mode.** `master("local[*]")` runs the driver and a single executor inside one JVM, with one task thread per core (`local[4]` uses four). It is the right tool for unit tests and learning. Important: Python workers are still **separate processes** in local mode, so UDFs still cross the socket and Arrow path, and an experiment with a UDF in local mode shows the real serialization cost. What local mode hides:

- No network between tasks, so shuffle fetch failures and timeouts never happen.
- No separate executor memory, so a container kill for Python memory never occurs (and `RLIMIT_AS` is not applied on a Mac).
- Small data hides skew and spill.

> **Tip:** Set `spark.sql.shuffle.partitions` to a small number (4 to 8) and `spark.ui.enabled=false` in unit tests; the default of 200 shuffle partitions makes tiny tests slow, and test frameworks do not need the UI.

**Notebooks versus `spark-submit`.** A notebook (Jupyter, or a managed notebook service) is a long-lived **client-mode** driver: the session is alive between cells, state accumulates (cached data, temp views, defined UDFs), and with dynamic allocation executors come and go while you think. It is ideal for exploration and risky for production because the result depends on the order you ran cells in. In client mode executors must also connect back to the driver (`spark.driver.host`, `spark.driver.port`), which fails from a laptop behind NAT and is a common cause of "executors never register". A `spark-submit` job is packaged code with explicit arguments, a pinned environment and a clean start each run, so it can be reviewed, tested, retried and scheduled by Airflow or another orchestrator (see the [Data Engineering course on orchestration](index.html#design)). A good habit is to explore in a notebook, move the logic into a Python package with functions that take and return DataFrames, test the functions in local mode, and run the package with `spark-submit` in cluster mode.

::: deeper
**Client versus cluster mode for Python.** In client mode, your Python driver runs on the submitting machine, so its network location matters: executors must be able to connect back to the driver (`spark.driver.host` and `spark.driver.port`), which fails from a laptop behind NAT and is the cause of many "executors never register" notebook problems. Cluster mode runs the driver inside the cluster. YARN and Kubernetes support `--deploy-mode cluster` for Python applications; Standalone does not (see [Spark architecture](#arch)).

> **Interview:** "How do you structure a PySpark project so it is testable and deployable?" A strong answer: "Business logic goes in plain Python modules as functions from DataFrame to DataFrame, with no session created inside them. A thin entry point builds the session from config and calls them. Unit tests use one shared local-mode session with small data and `assertDataFrameEqual`; integration tests run on a small cluster. For deployment I build one artifact per version, a wheel or zip for my code plus a packed environment or image, submit it with `spark-submit` in cluster mode, pin the Python minor version, and let the orchestrator handle retries. Notebooks are for exploration only."
:::

::: check
?? What does `master("local[*]")` give you, and what does it hide?
One JVM that is both driver and executor with a task thread per core. It hides network, shuffle fetch, container memory limits and realistic skew, so performance must be tested on a real cluster. Python workers are still separate processes.

?? What is the difference between `pyspark` and `pyspark-client` on pip?
`pyspark` bundles Spark's jars and runs local or classic mode; `pyspark-client` is the thin Spark Connect client with no JVM and no jars.

?? Why prefer `spark-submit` over a notebook for production?
A submitted job starts clean, has explicit arguments and a pinned environment, and can be reviewed, tested and scheduled; a notebook's results depend on cell order and accumulated state.
:::

::: resources
- Docs: [Getting started: installation](https://spark.apache.org/docs/latest/api/python/getting_started/install.html) · pip, conda, extras, supported versions
- Docs: [Submitting applications](https://spark.apache.org/docs/latest/submitting-applications.html) · `spark-submit`, deploy modes, `--py-files`
- Docs: [Testing PySpark](https://spark.apache.org/docs/latest/api/python/getting_started/testing_pyspark.html) · `assertDataFrameEqual` and fixtures
- Docs: [PySpark overview](https://spark.apache.org/docs/latest/api/python/index.html) · API reference and user guides
- Book: [The Internals of PySpark](https://books.japila.pl/pyspark-internals/) · the Python launcher and runner classes
:::

## Wrap-up

### Cheat sheet

| Question | Answer |
|---|---|
| How does Python reach the JVM? | Py4J gateway (`PythonGatewayServer`) with a port and secret; a `DataFrame` holds a `_jdf` handle |
| Who starts first? | `python app.py`: Python launches `spark-submit pyspark-shell`; `spark-submit app.py`: the JVM launches Python via `PythonRunner` |
| When does data cross to Python on the driver? | `collect`, `toPandas`, `createDataFrame(local data)` only |
| When do Python workers run on executors? | Python UDF, pandas or Arrow UDF, `mapInPandas`, `applyInPandas`, RDD lambdas |
| Plan operators | `BatchEvalPython` (pickle), `ArrowEvalPython` (Arrow); each splits whole-stage codegen |
| Arrow settings | `spark.sql.execution.arrow.pyspark.enabled` `true`, `spark.sql.execution.pythonUDF.arrow.enabled` `true` (since 4.2), `maxRecordsPerBatch` 10000 |
| Worker process model | `pyspark.daemon` forks `pyspark.worker`; `spark.python.worker.reuse` `true` |
| Python memory | `spark.executor.pyspark.memory` (unset: comes out of overhead); overhead = max(384 MiB, 10%); 0.4 factor on Kubernetes for PySpark |
| `spark.python.worker.memory` | 512m, RDD aggregation spill threshold, not a cap |
| Container killed, heap half empty | Python worker memory; set pyspark memory, cut batch or group size, fewer cores |
| Spark Connect | gRPC on port 15002, plan protobuf, Arrow results, no JVM, no RDD or `SparkContext` |
| Install | `pyspark` (with jars), `pyspark[connect]`, `pyspark-client` (thin) |
| Pure Python dependencies | `--py-files deps.zip` or `addPyFile` |
| Native dependencies | `--archives env.tar.gz#environment` plus `PYSPARK_PYTHON=./environment/bin/python`; or PEX, or image |
| Interpreter settings | `PYSPARK_PYTHON`, `PYSPARK_DRIVER_PYTHON`, `spark.pyspark.python`, `spark.pyspark.driver.python` |
| Version rule | same Python minor on driver and workers (`PYTHON_VERSION_MISMATCH`) |
| Spark 4.3 platform | Java 17, 21 or 25; Scala 2.13; Python 3.11+; SparkR deprecated |
| Local mode | `local[*]`: one JVM, a thread per core, workers still separate processes |

### Practice

::: try
**1. See the boundary.** On `spark.range(1_000_000)` build the same `+ 1` column with a built-in expression, a regular `@udf`, a `pandas_udf`, and a `@udf` with `spark.sql.execution.pythonUDF.arrow.enabled` set to `false`. Run `explain()` on each. Which operators appear, and how many `*(n)` codegen stages?
:::

?? Answer to 1
Built-in: one `*(1) Project` over `Range`, one pipeline. Regular `@udf` and `pandas_udf` in 4.3: `ArrowEvalPython` between a `*(2) Project` and a `*(1) Range`. With Arrow turned off: `BatchEvalPython` in the same shape. Every Python operator cuts the pipeline into two codegen stages.

::: try
**2. Count the processes.** In local mode, write a UDF that returns `os.getpid()` and count distinct values over 8 partitions with `spark.python.worker.reuse` set to `false`. What do you expect, and what does reuse change?
:::

?? Answer to 2
Several distinct Python pids, separate from the driver's own pid (on `local[4]` with 8 partitions and reuse off, expect up to 8 distinct values). The UDF runs in worker processes, never in your own interpreter. With reuse on, idle workers are recycled across tasks, so the count is at most the number of concurrent tasks plus any earlier workers still pooled.

::: try
**3. Production incident.** A nightly job with `applyInPandas` on YARN with 8 GB executors starts dying with "Container killed by YARN for exceeding memory limits" after a data growth. The Spark UI shows heap use below 50%. Write the investigation and the fix.
:::

?? A solution to 3
The heap is fine, so the memory is in the Python workers. Check group-size skew in the stage's task metrics (one huge group is loaded fully into pandas, plus Arrow and conversion copies), whether `spark.executor.pyspark.memory` is set, and the cores per executor (one worker per concurrent task). Fix: set `spark.executor.pyspark.memory` (for example 2 to 3 GB for four cores) so it is added to the container request and a worker raises `MemoryError` instead of being killed, lower `maxRecordsPerBatch`, salt or split the large group, or rewrite the logic as a built-in aggregation. Do not simply raise `spark.executor.memory`.

::: try
**4. Packaging.** Your job imports `pandas` and an internal package `acme`. Write the submit command for YARN cluster mode so executors and the application master use the right Python.
:::

?? A solution to 4
Ship `acme` as a zip and pandas inside a packed environment built on the cluster's OS:

```text
spark-submit --master yarn --deploy-mode cluster \
  --archives pyspark_env.tar.gz#environment --py-files acme.zip \
  --conf spark.yarn.appMasterEnv.PYSPARK_PYTHON=./environment/bin/python \
  --conf spark.executorEnv.PYSPARK_PYTHON=./environment/bin/python job.py
```

### What comes next

The next section is [DataFrame API essentials](#df): now that you know the DataFrame is a plan built in the JVM and where Python can intrude, it covers how to express the transformations themselves so that they stay in the JVM.
