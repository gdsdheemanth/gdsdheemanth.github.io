This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Serialization errors

::: plain
Spark ships your functions to executors by serializing them, together with every variable they reference (the **closure**).
:::

**`Task not serializable` (Scala/Java)** and **`PicklingError` / "Could not serialize object" (Python)** mean the closure referenced something that cannot be serialized: a database client, a socket, a lock, a file handle, the SparkSession or SparkContext, or an object of a class that holds one of these.

```python
# Broken: the client is created on the driver and captured by the UDF
client = make_http_client()
lookup = F.udf(lambda x: client.get(x), "string")

# Fixed: create expensive or unserializable objects on the executor, once per partition
def enrich(batches):
    client = make_http_client()
    for pdf in batches:
        pdf["name"] = pdf["id"].map(client.get)
        yield pdf
out = df.mapInPandas(enrich, "id long, name string")
```

Also watch closures that accidentally capture `self` in a class method: the whole object (and everything it references) is serialized with every task.

**`Kryo serialization failed: Buffer overflow`** means a single object exceeded `spark.kryoserializer.buffer.max` (64m). Raise it, or avoid serializing giant objects (for example a huge collected list inside a broadcast).

In Spark 4.3 the Python client uses a restricted unpickler for security, which can reject unusual objects that older versions accepted.

### Broadcast and timeout errors

- **`Could not execute broadcast in 300 secs`.** Building the broadcast relation took longer than `spark.sql.broadcastTimeout`, usually because the "small" side is large or the query producing it is slow (it may include its own heavy joins). Better fixes than raising the timeout: stop broadcasting that side (lower the threshold or remove the hint), or materialize the small side first.
- **`Cannot broadcast the table that is larger than 8GB`.** A hard limit; use a shuffle join.
- **`Executor heartbeat timed out after ... ms`.** The driver did not hear from an executor within the network timeout (120 s). Usually long GC pauses or a dead or overloaded executor; fix the memory pressure.
- **RPC or ask timeouts.** Most default to `spark.network.timeout`. Raising it can paper over long pauses but rarely fixes anything.

### Driver and planning problems

- **`StackOverflowError` on the driver** while planning: the plan or lineage is too deep (an iterative loop adding to the same DataFrame, thousands of unions or `withColumn` calls). Checkpoint periodically, build expressions in one `select`, and union in balanced batches.
- **Very slow planning** before any job starts: the same causes, or listing millions of files.
- **`SparkContext was shut down`** in many places: a downstream symptom. Find the first error in the driver log, usually a driver OOM.
- **`Too large frame` / `Size exceeds Integer.MAX_VALUE`**: a single block (a partition being shuffled, cached or fetched) exceeded about 2 GB in a code path that cannot handle it. Use more partitions.
- **`Too many open files`**: extreme numbers of shuffle files or partitions exceeding the OS file-descriptor limit. Raise `ulimit -n` and avoid extreme partition counts.

### Environment and dependency errors

- **`Py4JJavaError`**: Python's wrapper around a JVM exception. The useful part is the `Caused by:` chain.
- **Python version mismatch**: "Python in worker has different version than that in driver". Make `PYSPARK_PYTHON` on executors match the driver's Python.
- **PyArrow too old**: Arrow features fail; Spark 4.1+ needs PyArrow 15 or newer.
- **`ClassNotFoundException`, `NoSuchMethodError`**: two versions of a library on the classpath (for example your Jackson vs Spark's). Shade your dependencies or align versions; avoid `userClassPathFirst` unless you understand the consequences.
- **`Failed to find data source: kafka`**: the `spark-sql-kafka-0-10_2.13` package is missing or built for a different Spark or Scala version. Add it with `--packages` matching your Spark version.

### A habit that saves hours

Always find the **first** error. Spark failures cascade: one OOM produces dozens of later errors (lost executors, fetch failures, cancelled stages, shut-down context). The first exception in time, in the first failed task attempt or the driver log, is almost always the real one.

### Check yourself

::: check
?? A PySpark UDF fails with a pickling error about a client object. How do you fix it?
Create the client inside the function on the executor, ideally once per partition with `mapPartitions` or `mapInPandas`, instead of capturing a driver-side object.

?? Broadcast timed out after 300 seconds. Is raising the timeout the right fix?
Usually not; the broadcast side is too large or slow to build. Stop broadcasting it, or materialize and shrink it first.

?? Planning takes 20 minutes and then the driver throws StackOverflowError. What is likely?
A very deep plan from iterative loops, many unions or chained withColumn calls; checkpoint and restructure the code.

?? What does `Failed to find data source: kafka` mean?
The Kafka connector package is not on the classpath or does not match the Spark and Scala versions.

?? Why look for the first error rather than the last?
Failures cascade; later errors (lost executors, fetch failures, shut-down context) are consequences of the first one.
:::

## Serialization

The essentials of this area, one topic at a time.

### `Task not serializable` from closures capturing non-serializable objects

A function references an object, such as a connection or the SparkContext, that cannot be serialized to executors. Create it inside the task.

### `PicklingError` / cloudpickle failures in PySpark UDFs (clients, connections, locks)

The Python equivalent: UDFs that capture clients or locks cannot be pickled. Initialize them lazily inside the function or per partition.

### `Kryo serialization failed: Buffer overflow` and `spark.kryoserializer.buffer.max`

An object exceeded the Kryo buffer (64m by default). Raise the limit or avoid serializing huge objects.

### Restricted unpickle serializer in the Python client (4.3)

Spark 4.3 restricts what the Python client will unpickle, a security hardening that can surface as errors for unusual objects.

## Broadcast and timeouts

The essentials of this area, one topic at a time.

### `Could not execute broadcast in 300 secs` and `spark.sql.broadcastTimeout`

Building the broadcast side took too long, usually because it is large or the query feeding it is slow. Disable the broadcast or speed up its input rather than only raising the timeout.

### `Cannot broadcast the table that is larger than 8GB`

A hard limit. Use a shuffle-based join.

### Heartbeat timeouts: `Executor heartbeat timed out after N ms`

The executor was too busy (often long GC) or unreachable to heartbeat. Fix memory pressure first.

### RPC timeouts and `spark.network.timeout`

The default for most network timeouts (120 s). Raise it for known long pauses, but find the cause.

## Driver and plan problems

The essentials of this area, one topic at a time.

### `StackOverflowError` from very long lineage or deeply nested plans

Recursive plan processing overflows the stack. Checkpoint to cut lineage, or simplify the plan.

### Slow planning from loops of `withColumn` or unions of hundreds of DataFrames

Analysis time grows with plan size. Build expressions in one `select` and union in a balanced way.

### Driver stuck listing millions of files

Object store listing is slow. Use table formats or partition filters so Spark does not list everything.

### `SparkContext was shut down` after driver OOM

Subsequent errors are noise; look for the first OOM in the driver log.

### `Too large frame` / `Size exceeds Integer.MAX_VALUE`: 2 GB block limits from oversized partitions

Some network and storage paths cannot handle single blocks over about 2 GB. Increase the number of partitions.

### `Too many open files` from shuffle with huge partition counts

Raise the OS file-descriptor limit and avoid extreme partition counts.

## Environment errors

The essentials of this area, one topic at a time.

### Py4J errors: `Py4JJavaError` wrapping a JVM exception (read the Caused by)

The Python traceback ends in Py4J; the meaningful error is the Java exception inside it.

### Python version mismatch between driver and workers

Raised when `PYSPARK_PYTHON` on executors differs from the driver's Python version.

### PyArrow version too old (minimum 15.0 since 4.1)

Arrow features fail to import or behave incorrectly with old PyArrow.

### `ClassNotFoundException` / `NoSuchMethodError` from dependency conflicts; shading

Two versions of a library on the classpath; shade your dependencies or align versions with Spark's.

### Missing connector packages (`--packages`) e.g. Kafka source not found

`Failed to find data source: kafka` means the `spark-sql-kafka-0-10` package is missing or for the wrong Scala or Spark version.
