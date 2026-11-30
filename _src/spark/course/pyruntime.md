This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Two languages, two processes

::: plain
PySpark is a Python API over a JVM engine. Understanding where your code actually runs explains most PySpark performance questions.
:::

[[fig:pyRuntime]]

**On the driver.** Your Python program starts (or connects to) a JVM and talks to it through **Py4J**, a bridge that lets Python call Java methods. A Python `DataFrame` is only a handle to a JVM object. When you write `df.filter(F.col("x") > 0).groupBy("k").count()`, each call sends a tiny message to the JVM, which builds the plan there. No data passes through Python.

**On executors.** As long as your query uses built-in functions, executors run pure JVM code and Python is not involved at all. Python processes appear only when the plan contains Python code: a Python UDF, a pandas UDF, `mapInPandas`/`applyInPandas`, or RDD lambdas. Then each executor starts Python worker processes (forked from a `pyspark.daemon`), and for every batch of rows:

1. the JVM serializes rows and writes them to a local socket;
2. the Python worker deserializes them, runs your function, and serializes the results;
3. the JVM reads the results back into Spark's binary row format.

That round trip is why a Python UDF can be several times slower than the equivalent built-in function, and why the optimizer cannot push filters through it.

### Pickle vs Arrow

Classic Python UDFs move data with **pickle** in batches of rows. **Apache Arrow** moves data as columnar batches that both the JVM and Python can read with little or no conversion. pandas UDFs, Arrow UDFs, `toPandas()` with Arrow enabled, and (on by default since Spark 4.2) Arrow-optimized regular Python UDFs all use Arrow and are much faster.

```python
spark.conf.set("spark.sql.execution.arrow.pyspark.enabled", "true")   # default true since 4.2; needed on 3.x-4.1
pdf = df.limit(100_000).toPandas()     # columnar transfer instead of row-by-row pickling
```

### Memory: the part that surprises people

Python workers live **outside** the executor JVM heap. If you do not set `spark.executor.pyspark.memory`, their memory comes out of the executor's **overhead** allowance (by default the larger of 384 MB and 10% of the heap). A pandas UDF that builds a large DataFrame per group can therefore push the container over its limit and get it killed by YARN or Kubernetes, even though the JVM heap looks healthy. Setting `spark.executor.pyspark.memory` budgets Python memory explicitly and adds it to the container request.

`spark.python.worker.reuse` (on by default) keeps Python workers alive between tasks so they are not forked each time.

### Spark Connect: no JVM on the client

With **Spark Connect** the Python client builds unresolved plans and sends them over gRPC to a Spark server; results come back as Arrow batches. The client needs no Java at all; the `pyspark-client` package (Spark 4.0+) is about 1.5 MB. Practical differences: no `SparkContext` or RDD API on the client, analysis errors may appear later (when the plan is executed on the server), and every action is a network round trip.

```python
from pyspark.sql import SparkSession
spark = SparkSession.builder.remote("sc://spark-connect.internal:15002").getOrCreate()
```

### Shipping dependencies

Executors need the same Python packages as the driver.

- Pure-Python modules can be zipped and passed with `--py-files deps.zip` (or `spark.sparkContext.addPyFile`).
- Packages with native code (numpy, pyarrow, scikit-learn) need the whole environment shipped. Pack a virtual environment with **venv-pack** or a conda environment with **conda-pack**, ship it with `--archives env.tar.gz#environment`, and point executors at it with `PYSPARK_PYTHON=./environment/bin/python`. **PEX** files are another option.
- On managed platforms you usually install libraries on the cluster image or per job instead.

```text
spark-submit --archives pyspark_env.tar.gz#environment \
  --conf spark.executorEnv.PYSPARK_PYTHON=./environment/bin/python job.py
```

The driver and executors must run the same Python minor version, or Spark fails with an error that the worker has a different version from the driver.

### Versions to know (Spark 4.3)

Spark 4.3 runs on Java 17, 21 or 25 and Scala 2.13, and needs Python 3.11 or newer (3.10 was dropped in 4.3). Arrow features need PyArrow 15 or newer (since 4.1). SparkR is deprecated.

### Local mode for development

`master("local[*]")` runs the driver and a single executor inside one JVM with one thread per core. It is perfect for unit tests and learning, but it hides real-world problems: there is no network between tasks, no separate executor memory, and data is usually too small to show skew. Always test performance on realistic data in a real cluster.

### Check yourself

::: check
?? A query uses only built-in functions. Do Python worker processes start on executors?
No. Built-in functions run entirely in the JVM; Python workers start only for Python UDFs, pandas or Arrow functions, or RDD lambdas.

?? Why is a Python UDF slower than a built-in function?
Rows must be serialized from the JVM to a Python process and back, the function runs in interpreted Python, and the optimizer cannot see inside it, so it cannot push filters through it or generate code around it.

?? Executors are being killed for exceeding memory limits, but the JVM heap is only half used. What could be happening in a PySpark job?
Python worker memory comes out of the overhead allowance when `spark.executor.pyspark.memory` is not set; large pandas UDF groups or Arrow batches can exceed it. Set pyspark memory or raise overhead, and reduce batch or group sizes.

?? How do you ship numpy and pyarrow to executors on YARN?
Pack the whole environment with venv-pack or conda-pack, ship it with `--archives`, and set `PYSPARK_PYTHON` to the interpreter inside the unpacked archive.

?? What changes for your code under Spark Connect?
No SparkContext or RDDs, errors may surface only at execution, results arrive as Arrow over gRPC, and there is no JVM on the client.
:::

## How PySpark works

The essentials of this area, one topic at a time.

### Driver side: Python process talks to the JVM through Py4J

Your Python program starts a JVM and calls into it through Py4J. A DataFrame in Python is a thin handle to a JVM object, so DataFrame calls are cheap, but many tiny calls in a loop add up.

### Executor side: Python worker processes (`pyspark.daemon`), forked per task or reused

When a stage needs Python code (UDFs, RDD lambdas, pandas functions), each executor starts Python worker processes from a daemon and streams rows to them through local sockets.

### Serialization between JVM and Python: pickle (cloudpickle) vs Arrow batches

Classic Python UDFs pickle rows one batch at a time. Arrow-based paths send columnar batches with almost no conversion cost, which is why pandas and Arrow UDFs are much faster.

### Why DataFrame operations run in the JVM and Python UDFs do not

Built-in functions compile into JVM code that Catalyst can optimize. A Python UDF is opaque: rows must leave the JVM, be converted, processed in Python and come back.

### `spark.python.worker.reuse`, `spark.executor.pyspark.memory`

Worker reuse (on by default) avoids forking a Python process per task. `spark.executor.pyspark.memory` caps Python memory per executor and is added to the container size; when unset, Python memory comes out of the overhead budget.

### Spark Connect as the alternative: a gRPC client with no local JVM (`pyspark-client` package)

With Spark Connect the Python client only builds plans and sends them over gRPC; there is no local JVM. The lightweight `pyspark-client` package (4.0+) is about 1.5 MB.

## Environment and packaging

The essentials of this area, one topic at a time.

### Installing PySpark: pip, conda, `pyspark[connect]`, `pyspark-client`

`pip install pyspark` includes Spark itself for local use. Extras such as `pyspark[connect]` add client dependencies; `pyspark-client` is the Connect-only client.

### Supported versions in Spark 4.3: Java 17/21/25, Scala 2.13, Python 3.11+ (3.10 dropped in 4.3); SparkR is deprecated

Check these against your platform before upgrading. Driver and executor Python versions must match.

### Shipping dependencies: `--py-files`, zip/egg, `--archives` with conda-pack, venv-pack or PEX

Pure-Python code can ship as zip files with `--py-files`. Packages with native code need a whole packed environment shipped with `--archives` and `PYSPARK_PYTHON` pointing inside it.

### `PYSPARK_PYTHON` and `PYSPARK_DRIVER_PYTHON`; driver/executor version mismatch errors

These choose the Python interpreter for executors and the driver. A mismatch raises an error saying the worker has a different Python version than the driver.

### Local mode (`local[*]`) for development and tests

Runs driver and executor in one JVM with one thread per core. Ideal for unit tests, but it hides network, memory and skew problems.

### Notebooks (Jupyter, Databricks) vs `spark-submit` jobs

Notebooks are interactive and run in client mode. Production jobs should be packaged code submitted to a scheduler, so they are versioned, tested and repeatable.
