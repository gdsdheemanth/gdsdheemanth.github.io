This section is for engineers who can already read a stack trace from a Spark job and now need to recognise the *other* errors that fill driver and executor logs: the ones that are not memory errors and not shuffle fetch failures. It assumes [Execution model and scheduling](#sched) (tasks, stages, the driver and executors), [Memory management](#memory) and [Out-of-memory errors](#oom) (driver and executor heap pressure), and [Shuffle, executor-loss and task failures](#shufflefail) (how a lost executor surfaces). It is also the natural companion to [Python and PySpark runtime internals](#pyruntime), because half of the errors below are about Python worker processes.

**What you will be able to do afterwards**

- Explain why a closure fails to serialize, in Scala (`Task not serializable`) and in Python (`PicklingError`), and restructure the code so heavy objects are created on the executor, once per partition.
- Say what each of the three timer families does (heartbeat, RPC and network, broadcast), which process watches which, and why raising a timeout is usually a bandage.
- Recognise errors that come from plan size (`StackOverflowError`, minutes of planning, a driver stuck listing files) and the size limits that sit behind `Too large frame` and `Too many open files`.
- Read a `Py4JJavaError`, a Python version mismatch, a PyArrow version error, a `NoSuchMethodError` and a missing Kafka connector, and name the first thing to check for each.
- Apply one habit to all of them: find the **first** error in time, not the loudest one.

**The mental model.** A Spark application is a set of separate processes that must agree on four things: *what to run* (closures and Python functions, shipped as bytes), *who is alive* (heartbeats and timeouts), *how big things may be* (plans, frames, blocks, files, broadcast tables), and *what software they run* (Python, Arrow, JVM libraries and connector jars). Every error in this section is one of those four agreements breaking. The error text names the layer where the break was *detected*, which is often far from where it was *caused*: a timeout means "I waited too long", not "the network is broken".

[[fig:errorsmisc_agreements]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Shipping code to executors

A Spark job is not run where you write it. The driver turns your functions into bytes, sends them to executors and the executors turn them back into code. If the bytes cannot be produced, or cannot be read back, the job fails before it does any work. The first topic covers the Scala and Python versions of that failure and the serializer used for data (Kryo); the second covers the broadcast, which is the one place Spark deliberately ships a big object to every executor.

### Closures, pickling and Kryo

::: plain
Imagine posting a recipe to a cook in another kitchen. You can post the recipe, but if the recipe says "use my own knife" you cannot post the knife. Spark posts your function together with every variable it mentions. A database connection, a socket or a lock is the knife: it is real, tied to your machine, and cannot travel. The fix is to tell the cook "use the knife in your own kitchen", which means creating the object on the executor.
:::

**What gets serialized.** A task is the unit Spark sends to an executor. For RDD code, and for the lambdas inside `map`, `filter`, `foreachPartition` and typed Dataset operations, the task carries the user function plus its **closure**: every driver-side variable the function refers to. Before sending, the driver calls the `ClosureCleaner` (which prunes unused outer references) and then checks that the result can be serialized with the Java serializer; if not, it throws `org.apache.spark.SparkException: Task not serializable` with a `Caused by: java.io.NotSerializableException: <class>` naming the first offender. In PySpark the function is serialized with **cloudpickle** instead, and the failure is `pickle.PicklingError: Could not serialize object: TypeError: cannot pickle '_thread.lock' object`. On Spark 4.3.0 a UDF that references a `threading.Lock` raises exactly that.

| Symptom | Layer | Typical culprit |
|---|---|---|
| `Task not serializable` + `NotSerializableException: com.acme.Client` | JVM closure check on the driver | A connection, client or logger captured by a lambda |
| `Task not serializable` naming your own class | JVM closure check | A lambda in a method of a class that is not `Serializable`: the lambda captures `this` |
| `PicklingError: Could not serialize object ...` | cloudpickle on the driver | Locks, sockets, DB connections, SparkSession or SparkContext referenced by a UDF |
| Works locally, fails on the cluster with an import error inside the UDF | Executor Python environment | A module present on the driver but not installed in the executors' Python |
| `Kryo serialization failed: Buffer overflow. Available: 0, required: N` | Kryo, during a shuffle, cache or broadcast of data | One record larger than `spark.kryoserializer.buffer.max` |

**Closure capture of `this`.** The most common Scala trap. Inside a method of a class, `rdd.map(x => x + offset)` where `offset` is a field really means `x + this.offset`, so the whole object, with everything it references, is serialized with *every task*. The fixes are to copy the field into a local `val` first, to make the class `Serializable` (only if it is cheap and holds no connections), or to move the logic into an `object` with no instance state. Python has the same trap: a method used as a UDF drags `self` along, and `self` often owns the client.

**The right pattern: build heavy objects on the executor.** Create the resource inside the task, once per partition rather than once per row, and close it when the partition ends.

```python
# Broken: the lock (like a client or connection) is captured by the UDF
lock = threading.Lock()
bad = F.udf(lambda x: str(lock) + str(x), "string")   # PicklingError on collect()

# Fixed: build the resource on the executor, once per partition
def enrich(batches):
    resource = make_client()           # created inside the worker process
    for pdf in batches:
        pdf["name"] = pdf["id"].map(resource.get)
        yield pdf
out = df.mapInPandas(enrich, "id long, name string")
```

`mapInPandas`, `mapInArrow` and `foreachPartition` all give you an iterator over a whole partition, so per-partition setup costs one connection per task, not one per row. For a Scala client that must exist once per executor JVM rather than once per task, a lazily initialised `object` (a singleton holder) is the usual form; it is never serialized because each JVM builds its own.

**Kryo and the data path.** Closures always use the Java serializer. `spark.serializer` controls *data*: shuffle blocks of RDD records, cached serialized RDDs and broadcast variables of RDDs. The default is `org.apache.spark.serializer.JavaSerializer`; `KryoSerializer` is faster and smaller but needs care. Kryo reuses an output buffer that starts at `spark.kryoserializer.buffer` (64k) and may grow up to `spark.kryoserializer.buffer.max` (64m). A single object whose serialized form exceeds the maximum fails with `Buffer overflow`. The advice is to raise the maximum (it must stay below 2048m) *only if the record is legitimately that large*; usually the real fix is to stop putting a giant list or array into one record. DataFrames and Datasets do not use Kryo for their rows at all: they use Tungsten's `UnsafeRow` binary format (see [Tungsten, code generation and columnar execution](#tungsten)), so Kryo errors mainly appear in RDD code, `Dataset.map` with `Encoders.kryo`, and broadcast variables built from RDD data.

> **Pitfall:** Do not "fix" `Task not serializable` by marking the class `Serializable` when the real object is a connection. It then fails later with a different error, or silently serializes a large object graph into every task.

> **Tip:** On the JVM, adding `-Dsun.io.serialization.extendedDebugInfo=true` to `spark.driver.extraJavaOptions` makes the `NotSerializableException` print the full chain of fields leading to the offending object, which is the quickest way to find *which* field of *which* object is responsible.

::: deeper
**Where the check happens.** `SparkContext.clean(f)` runs `ClosureCleaner.clean`, which walks the lambda's captured references, nulls out outer-class fields the lambda does not read (when it can prove that), and then calls `ensureSerializable`, which tries `SparkEnv.get.closureSerializer` on the function. That is why the failure is on the *driver*, immediately at the transformation call, before any task runs. A `Task not serializable` therefore never leaves a partial result behind.

**Restricted unpickling in the Python client.** PySpark 4.3.0 ships a `_RestrictedUnpickler` in `pyspark/serializers.py`. It subclasses `pickle.Unpickler` and overrides `find_class` so that only module and class names on an allowlist can be loaded; anything else raises `pickle.UnpicklingError: Unpickling <module>.<name> is not allowed`. The `CloudPickleSerializer` takes an optional `allowed_names` argument and uses the restricted unpickler when it is given. The reason is security: ordinary pickle executes arbitrary code while loading, so a process that unpickles bytes from a less trusted peer can be attacked. The consequence for users is that code which relies on exotic classes crossing a boundary guarded by the allowlist can fail with this message, and the answer is to exchange plain data (Arrow, JSON, built-in types) instead of arbitrary Python objects. Treat it as a hardening feature, not a bug.

> **Interview:** "A Scala job throws `Task not serializable` after you moved code into a class. What happened and how do you fix it?" A strong answer: a lambda inside an instance method referenced a field, so it captured `this`; the `ClosureCleaner` could not prune it, and the class (or one of its fields, for example a connection) is not `Serializable`. Fix by copying the needed field into a local `val`, or moving per-row logic to a standalone `object`, and creating connections inside `mapPartitions` or `foreachPartition`, once per partition. Add `extendedDebugInfo` to find the exact field. Mention that the same idea applies to PySpark, where cloudpickle fails on locks and sockets, and that making the class `Serializable` is the wrong fix for connections.
:::

::: check
?? A PySpark UDF raises `PicklingError ... cannot pickle '_thread.lock' object`. What does it mean and what is the fix?
The function references (directly or through `self`) an object that holds a lock, such as a client or connection created on the driver. Create it inside the function on the executor, preferably once per partition with `mapInPandas`, `mapInArrow` or `foreachPartition`.

?? Why does `Task not serializable` appear on the driver before any task runs, while `Kryo ... Buffer overflow` appears inside tasks?
The closure is checked by `ClosureCleaner.ensureSerializable` when the transformation is declared. Kryo is used on the data path (shuffle, cache, broadcast) and fails only when a task serializes a record larger than `spark.kryoserializer.buffer.max`.

?? A DataFrame job (no RDD code) shows a Kryo buffer overflow. Where would you look?
For an RDD conversion, an `Encoders.kryo` Dataset or a broadcast variable built from RDD data, because DataFrame rows use the Tungsten binary format rather than Kryo.
:::

::: resources
- Docs: [Tuning: data serialization](https://spark.apache.org/docs/latest/tuning.html#data-serialization) · Java versus Kryo, buffer settings and class registration
- Docs: [The Internals of Spark Core: Task not serializable](https://books.japila.pl/apache-spark-internals/tips-and-tricks/sparkexception-task-not-serializable/) · reproduction and fixes for the JVM error
- Blog: [Spark Internals stories: Bytes on the wire](https://vinodkc.github.io/sparklearning/serialization/bytes_on_the_wire.html) · how objects become bytes in tasks, shuffle and cache (Vinod KC)
- Docs: [RDD programming guide: understanding closures](https://spark.apache.org/docs/latest/rdd-programming-guide.html#understanding-closures-) · why a driver-side variable updated in a closure never changes
- Repo: [cloudpipe/cloudpickle](https://github.com/cloudpipe/cloudpickle) · the pickler PySpark uses for functions
- Repo: [EsotericSoftware/kryo](https://github.com/EsotericSoftware/kryo) · the Kryo library and its registration model
:::

### Broadcast failures and limits

::: plain
A broadcast is a photocopy of a small file handed to every worker so nobody has to queue at the original. Making the photocopy first requires gathering every page at one desk (the driver). If the file turns out to be a whole encyclopedia, or the pages are slow to arrive, the whole office waits at the copier until a manager gives up and shouts "timed out".
:::

**What a broadcast join does.** When the planner chooses a `BroadcastHashJoin` (because one side is estimated below `spark.sql.autoBroadcastJoinThreshold`, 10 MB by default, or because of a `broadcast()` hint), the small side is run as its own job and **collected to the driver**, converted into a hash relation, and then shipped to all executors as a `TorrentBroadcast` (pieces fetched from the driver and from each other). Every executor keeps the whole relation in memory. The probe side never shuffles. The pattern is covered from the planner's side in [Join strategies](#joins) and the physical operators in [Physical join algorithms](#joinphys); here the focus is what goes wrong.

**The three failure modes**

| Message | Cause | Better fix than raising a limit |
|---|---|---|
| `Could not execute broadcast in 300 secs. You can increase the timeout for broadcasts via spark.sql.broadcastTimeout or disable broadcast join by setting spark.sql.autoBroadcastJoinThreshold to -1 or remove the broadcast hint if it exists in your code` | Producing the small side plus collecting and building the relation took longer than `spark.sql.broadcastTimeout` (300 s) | Stop broadcasting it, or make its subquery cheaper, or materialize it first |
| `Cannot broadcast the table that is larger than 8GB` (a sibling message, `Cannot broadcast the table over N rows`, caps the row count) | A cap on the size of a broadcast relation in `BroadcastExchangeExec`: `spark.sql.maxBroadcastTableSize`, default 8 GiB, added in Spark 4.1.0 (earlier releases had the same 8 GB limit fixed in code) | Use a shuffle join (sort-merge or shuffled hash) |
| `Not enough memory to build and broadcast the table to all worker nodes` | The driver heap cannot hold the relation; the message suggests disabling broadcast, more driver memory, or the sort-merge hint | Same as above; raise `spark.driver.memory` only if the table is truly small |
| `Total size of serialized results of N tasks is bigger than spark.driver.maxResultSize` or a driver OOM while collecting | The collect step pulls every partition of the small side to the driver | Reduce what is broadcast (filter and project early) or do not broadcast |

**Why the timeout fires when the table "is small".** The 300 seconds is not the transfer time. It is the wall time of the whole broadcast future, and that includes *computing the small side*. A "small" side that is the result of a heavy aggregation, a join of its own, a slow JDBC read or a Python UDF can take minutes to produce, and it competes for the same executors as the rest of the query. The classic pattern: the optimizer estimated the side small from file sizes or a stale statistic, but it is actually the output of an expensive subquery; or the cluster is busy so the broadcast job sits in the queue. Look at the SQL tab: the `BroadcastExchange` node shows `data size`, `time to collect`, `time to build` and `time to broadcast`, and the broadcast job appears as a separate job in the Jobs tab.

[[fig:errorsmisc_broadcast]]

> **Pitfall:** A `broadcast()` hint is an instruction, not a suggestion. The planner will honour it even when the side is hundreds of gigabytes, producing the 8 GB error or a driver OOM instead of a slower, working shuffle join. Hints should be reviewed whenever the underlying table grows.

> **Tip:** Memory is needed twice. The driver holds the collected rows and the built relation, and *each* executor holds a full copy. A broadcast of 1 GB on 200 executors uses 200 GB of cluster memory and puts the driver under real pressure, so the practical ceiling is far below 8 GB. Treat a few hundred megabytes as a comfortable upper bound unless executors are large.

::: deeper
**Code path.** `BroadcastExchangeExec.doPrepare` starts the job asynchronously on a dedicated thread pool so several broadcasts of one query run concurrently with the rest of planning. It calls `executeCollectIterator` on the child, builds the relation with `HashedRelation`, checks the size against the 8 GB limit, and creates the broadcast with `sparkContext.broadcast`. The parent operator calls `doExecuteBroadcast`, which waits on that future for at most `spark.sql.broadcastTimeout`. On timeout the future is cancelled and the job group is cancelled, so the running tasks of the broadcast job stop.

**What the timeout does not cover.** The `TorrentBroadcast` fetch on executors is governed by RPC and block-fetch timeouts (`spark.network.timeout`, `spark.rpc.askTimeout`), not by `spark.sql.broadcastTimeout`. A broadcast that builds in time but is slow to distribute therefore surfaces as a block fetch failure or a task slowdown on the probe side, not as the 300-second message.

> **Interview:** "A nightly join started failing with `Could not execute broadcast in 300 secs`. Walk me through it." A strong answer: the number is the whole broadcast future, not just transfer, so first find out what the small side costs to produce (SQL tab, `BroadcastExchange` metrics, the separate broadcast job). Check whether a hint or a stale size estimate forces a broadcast of a side that has grown. Prefer removing the hint or materializing the side over raising the timeout; keep `spark.sql.broadcastTimeout` for known bounded delays. Mention the driver as the bottleneck (collect plus `maxResultSize`) and that every executor holds a full copy.
:::

::: check
?? Is `spark.sql.broadcastTimeout` a network transfer timeout?
No. It bounds the whole broadcast future: computing the small side, collecting it to the driver, building the hash relation and creating the broadcast. Slow computation of the small side is the usual cause.

?? A table is 6 GB. Why is broadcasting it a bad idea even though it is under 8 GB?
The driver must collect it and each executor stores a full copy, so memory and time cost scale with executor count; a shuffle join is safer.

?? What is the quickest way to stop a query from broadcasting at all?
Set `spark.sql.autoBroadcastJoinThreshold` to `-1` (and remove any `broadcast()` hint), or use a `MERGE`/`SHUFFLE_HASH` hint to request another strategy.
:::

::: resources
- Docs: [Performance tuning: broadcast](https://spark.apache.org/docs/latest/sql-performance-tuning.html#join-strategy-hints) · join strategy hints and the broadcast threshold
- Docs: [Configuration: runtime SQL options](https://spark.apache.org/docs/latest/configuration.html) · `spark.driver.maxResultSize` and related defaults
- Docs: [The Internals of Spark SQL: BroadcastExchangeExec](https://books.japila.pl/spark-sql-internals/physical-operators/BroadcastExchangeExec/) · the operator, its metrics and limits
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · the optimizer that picks the join strategy
:::

## Timeouts and size limits

Spark processes talk to each other all the time, and each conversation has a timer. When a timer fires, the log says "timed out", but the timer only tells you *that* a peer was silent, never *why*. This group covers the timer family that decides whether an executor is alive, and then the size limits (plans, frames, blocks and files) that produce errors which look unrelated to each other but share one idea: something grew past a number that was chosen when it was small.

### Heartbeats, RPC and network timeouts

::: plain
Think of a night watchman who phones the control room every ten seconds. If the control room hears nothing for two minutes it assumes the watchman is gone and sends a replacement. The watchman may have been asleep, in a tunnel without signal, or just too busy hauling something heavy to pick up the phone. The control room only knows he was silent. A long garbage-collection pause is the watchman stuck hauling.
:::

**The timers and who owns them.** Executors send a heartbeat to the driver every `spark.executor.heartbeatInterval` (10 s). The driver's `HeartbeatReceiver` records the time of the last heartbeat per executor and, periodically, removes any executor that has been silent for more than `spark.network.timeout` (120 s). The same `spark.network.timeout` is the default for several other waits, so one setting governs several symptoms:

| Setting | Default | What it bounds |
|---|---|---|
| `spark.executor.heartbeatInterval` | 10s | How often an executor reports to the driver; must be well below the network timeout |
| `spark.network.timeout` | 120s | Executor liveness at the driver; also the default for the three settings below |
| `spark.rpc.askTimeout` | `spark.network.timeout` | A request that expects a reply (for example registering a block manager) |
| `spark.rpc.lookupTimeout` | `spark.network.timeout` | Finding a named endpoint |
| `spark.shuffle.io.connectionTimeout` | `spark.network.timeout` | An idle network connection during shuffle or block fetch |
| `spark.sql.broadcastTimeout` | 300s | Independent: the broadcast future (previous topic) |

When the driver gives up on an executor it logs `Executor heartbeat timed out after N ms`, marks the executor lost, and reschedules its tasks. If the executor was only paused, it comes back, discovers that the driver no longer knows it, and shuts down. Cached blocks and shuffle files on it are gone unless an external shuffle service holds the shuffle files (see [Shuffle, executor-loss and task failures](#shufflefail)).

[[fig:errorsmisc_timers]]

**Why an executor misses heartbeats.** There are only a few real causes, in rough order of frequency:

1. **Long garbage-collection pauses.** A stop-the-world collection on a large, nearly full heap can last tens of seconds. The heartbeat thread is frozen with everything else. Look at the executor's GC Time column in the Stages tab and at GC logs; see [JVM garbage collection](#gc).
2. **Memory overcommit by the container.** The executor is killed by YARN or Kubernetes for exceeding memory (exit code 143 or 137, `OOMKilled`), so there is no heartbeat because there is no process. The cause is `memoryOverhead`, not the network; see [Out-of-memory errors](#oom).
3. **Starved CPU.** More tasks than cores, a noisy neighbour, a throttled Kubernetes CPU limit, or an executor running heavy Python workers on the same cores.
4. **A genuinely broken network** or a node that went away.

> **Pitfall:** Raising `spark.network.timeout` to 600s makes the message go away and makes *real* failures take ten minutes to detect, during which tasks of a dead executor sit idle. It is only right when you have measured a bounded pause (for example a known long JVM pause on very large heaps) and cannot remove it.

> **Tip:** If you do raise it, raise the whole family together and keep `spark.executor.heartbeatInterval` at a small fraction of it. The Spark configuration page says the interval should be significantly less than the network timeout. Because the other timeouts default to the network timeout, setting only that one is enough; setting `spark.rpc.askTimeout` alone to a bigger value would leave the executor liveness check unchanged.

::: deeper
**Code paths.** On the executor, a `Heartbeater` thread (`executor-heartbeater`) calls `reportHeartBeat`, which collects metrics for all running tasks (`TaskMetrics` and the executor metrics such as JVM heap and off-heap sizes) and sends `Heartbeat` to the driver's `HeartbeatReceiver`. The driver replies; if it does not know the executor's block manager it answers `reregisterBlockManager = true`. The same message is the way the Spark UI gets live task metrics, so a delayed heartbeat also shows as stale numbers for running tasks. On the driver, the `HeartbeatReceiver` runs `expireDeadHosts` on a timer, and for each timed-out executor calls the scheduler's `executorLost` with the reason `Executor heartbeat timed out after N ms` and asks the cluster manager to kill the executor (`killAndReplaceExecutor`).

**Driver-side pauses look the same from the other side.** A driver in a long GC pause cannot answer heartbeats or launch tasks. Executors then report `Driver ... disassociated` or ask timeouts, and tasks seem to hang. If many executors time out at the same time, suspect the driver (its heap, its GC log, a huge `collect()`) before suspecting all the executors at once.

> **Interview:** "Executors keep dying with `Executor heartbeat timed out`. Do you raise `spark.network.timeout`?" A strong answer: not first. The message is the driver's inference from silence. Find out whether the process paused or died: the executor's GC log and GC Time column for pauses, the cluster manager's reason for container kills (exit 137 or 143, OOMKilled), the driver's own health. Fix the cause (heap sizing or collector, `memoryOverhead`, fewer cores per executor, smaller partitions). Raise the timeout only for a measured, bounded pause, and raise the family consistently.
:::

::: check
?? Which process decides that an executor is dead, and what is the default silence it tolerates?
The driver's `HeartbeatReceiver`; it removes an executor with no heartbeat for `spark.network.timeout` (120 s). Executors send a heartbeat every `spark.executor.heartbeatInterval` (10 s).

?? Name two settings that default to `spark.network.timeout`.
Any two of `spark.rpc.askTimeout`, `spark.rpc.lookupTimeout` and `spark.shuffle.io.connectionTimeout`.

?? Executors time out in bursts on a 200 GB heap. What do you check first?
GC logs and the GC Time column for stop-the-world pauses; then container kills and `memoryOverhead`. Smaller heaps with more executors, or a better collector configuration, are the usual cure.
:::

::: resources
- Docs: [Configuration: networking](https://spark.apache.org/docs/latest/configuration.html#networking) · `spark.network.timeout`, RPC timeouts and their defaults
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · where executor metrics and GC times appear
- Docs: [The Internals of Spark Core: HeartbeatReceiver](https://books.japila.pl/apache-spark-internals/HeartbeatReceiver/) · the driver-side liveness check
- Docs: [Tuning: garbage collection](https://spark.apache.org/docs/latest/tuning.html#garbage-collection-tuning) · the usual root cause of missed heartbeats
:::

### Deep plans, big drivers and hard limits

::: plain
A driver is a project manager with a whiteboard. If the plan on the whiteboard grows to thousands of boxes, the manager spends all day redrawing it before any work starts, and eventually runs out of whiteboard (the stack). If one parcel is larger than the loading door (about 2 GB) it cannot be moved no matter how strong the movers are, and if a thousand movers each keep ten files open at once the building runs out of file drawers.
:::

**Plans that grow without bound.** Catalyst analyses and optimizes the whole logical plan tree on the driver, applying rule batches until the plan stops changing (up to `spark.sql.optimizer.maxIterations`, 100, and `spark.sql.analyzer.maxIterations`, 100). The cost of those rules grows with the number of nodes, and many rules are recursive tree transforms. Three patterns inflate the tree:

- **A loop that keeps adding to one DataFrame**: `for c in cols: df = df.withColumn(c, ...)`. Every call creates a new `Project` over the previous one, so the plan gets one node deeper per iteration. On Spark 4.3.0, 300 chained `withColumn` calls on a tiny DataFrame took about 3.2 s of driver time before any job ran, against about 0.5 s for the same 300 columns in one `select`. At thousands of columns this becomes minutes, or a `StackOverflowError` when a recursive rule exceeds the driver thread's stack.
- **Unions of hundreds of DataFrames**: `functools.reduce(DataFrame.union, dfs)` builds a left-deep tree whose depth is the number of inputs. Union them as a balanced tree, or better, read the files with one `spark.read` using a list of paths or a glob.
- **Iterative algorithms** (graph, ML, incremental update loops): each iteration extends the *lineage*, and the plan includes everything from the beginning. Cut it with a checkpoint.

```python
# One Project instead of 300 stacked ones: same columns, much cheaper to plan
df = spark.range(10).select("*", *[(F.col("id") + i).alias(f"c{i}") for i in range(300)])

# Truncate lineage inside an iterative loop (needs sc.setCheckpointDir for the reliable form)
df = df.checkpoint()          # writes data to the checkpoint dir, plan becomes a scan
df = df.localCheckpoint()     # keeps it on executors: faster, not fault tolerant
```

`DataFrame.checkpoint()` and `localCheckpoint()` both exist on 4.3.0 and return a DataFrame whose plan no longer contains the history. The reliable form is eager by default and needs a directory on shared storage (HDFS or an S3-compatible store); the local form skips the write and loses the data if the executor is lost, so it suits short loops. If the pattern cannot be restructured, `StackOverflowError` can also be postponed by raising the driver thread stack with `-Xss` in `spark.driver.extraJavaOptions`, but the cost of planning stays.

**Slow before the first job.** The Spark UI shows nothing for minutes, the driver CPU is at 100 %, a thread dump shows `Analyzer`, `Optimizer` or `InMemoryFileIndex`. Two causes dominate: plan size (above) and **file listing**. Reading a path with millions of files forces the driver to list every directory to build the file index. Spark parallelises listing with a distributed job once the number of paths exceeds `spark.sql.sources.parallelPartitionDiscovery.threshold` (32), but on an object store each listing call is a slow HTTP request. Cures: partition-pruning filters on partition columns so only needed directories are listed, fewer and larger files (see [Small files and the file layout](#smallfiles)), and a table format with a metadata layer (Iceberg, Delta) that reads a manifest instead of listing; see the lakehouse chapter of the [Data Engineering course](index.html#lakehouse).

**`SparkContext was shut down`.** This is a downstream message. When the driver JVM fails with an `OutOfMemoryError` (usually from a large `collect`, a broadcast, or an enormous plan), or a thread calls `sc.stop()`, every later action fails with `Cannot call methods on a stopped SparkContext` or `SparkContext was shut down`, and dozens of stages are reported as cancelled. Scroll up to the first exception. The cluster manager's own log tells you whether the driver container was killed (YARN diagnostics or `kubectl describe pod`).

**The 2 GB family.** Many internal byte buffers are indexed with a Java `int`, so a single block cannot exceed `Integer.MAX_VALUE` (about 2 GiB) in code paths that use a `ByteBuffer`. Typical messages: `java.lang.IllegalArgumentException: Size exceeds Integer.MAX_VALUE`, `Too large frame: N` from the network layer (a frame bigger than the transport permits), and `Total size of serialized results ... is bigger than spark.driver.maxResultSize`. The cause is almost always one **oversized partition**: a skewed key, a very large cached partition, a very wide `collect_list`, or a handful of files that cannot be split (gzip, a single huge JSON line). The fix is to produce more, smaller partitions (`repartition`, a higher `spark.sql.shuffle.partitions`, `maxPartitionBytes`) and to attack skew (see [Data skew](#skew)). Raising limits such as `spark.rpc.message.maxSize` (128 MiB) is for control messages and does not lift the block limit.

**`Too many open files`.** Each shuffle write opens file handles and each fetch uses connections. With very many partitions on one node, with a tiny `ulimit -n` (often 1024 by default on Linux), or with a leak in user code, the process hits the descriptor limit: `java.io.IOException: Too many open files` or `Cannot allocate memory`. Raise `ulimit -n` for the service account (systemd `LimitNOFILE`, YARN container limits, Kubernetes pod security or the container runtime), cut the partition count to something sensible, and make sure your own code closes the streams it opens.

> **Pitfall:** `localCheckpoint()` is not a safe default inside a long job on a cluster with dynamic allocation or spot nodes. The blocks live in executor storage; if the executor is removed, the plan can no longer be computed and the job fails. Use `checkpoint()` when the loop must survive executor loss.

::: deeper
**Why stack overflow rather than slowness.** Catalyst rules are mostly implemented with recursive `transform` over the tree (`TreeNode.transformDown`, `transformUp`, `mapChildren`). Depth equals recursion depth, so a plan thousands of levels deep exhausts the default JVM thread stack (about 1 MB on 64-bit Linux, driver `-Xss`). The stack trace is a wall of repeated `TreeNode` and rule frames; the repeated frames are the evidence that the plan, not your data, is the problem.

**The origin of the 2 GB limit.** Java arrays and `ByteBuffer`s are indexed by `int`. Spark's block manager, shuffle fetch, and several RPC paths assume a block fits in one buffer. SPARK-6235 tracks this effort ("Address various 2G limits") and the network layer already streams large remote blocks to disk instead of memory above `spark.network.maxRemoteBlockSizeFetchToMem` (200m), which removes some but not all cases. This is why very large partitions fail unpredictably: the same data may pass when read from disk and fail when cached or shuffled.

> **Interview:** "A job that loops 500 times adding columns takes 20 minutes before the first task starts. Why, and what do you change?" A strong answer: the delay is driver-side planning. Each `withColumn` adds a `Project` over the previous one, so the analyzer and optimizer process a 500-deep tree, repeatedly, and some rules are quadratic in depth. Build all expressions and apply them in a single `select`, or use `withColumns` for one batch; for iterative algorithms checkpoint every few iterations to truncate lineage; verify by timing `df.explain()` or looking at the driver thread dump. Mention `StackOverflowError` as the failure mode at larger depth.
:::

::: check
?? Why is 300 `withColumn` calls slower than one `select` with 300 columns, before any data is read?
Each call adds a new `Project` node, so analysis and optimization process a deeper tree, and recursive rules cost grows with depth. A single `select` produces one node.

?? What is the difference between `checkpoint()` and `localCheckpoint()`?
`checkpoint()` writes to the configured checkpoint directory on reliable storage and survives executor loss; `localCheckpoint()` keeps the data in executor storage, which is faster but is lost with the executor.

?? You see `SparkContext was shut down` in fifty places. Where is the real error?
Earlier in the driver log: usually a driver `OutOfMemoryError`, a container kill by the cluster manager or an explicit `stop()`. Everything after it is a consequence.
:::

::: resources
- Docs: [Error conditions reference](https://spark.apache.org/docs/latest/sql-error-conditions.html) · the named error classes and their SQLSTATEs
- Docs: [Configuration](https://spark.apache.org/docs/latest/configuration.html) · `spark.rpc.message.maxSize`, `spark.driver.maxResultSize` and file-handle related settings
- Docs: [The Internals of Spark SQL: Catalyst Rule Executor](https://books.japila.pl/spark-sql-internals/catalyst/RuleExecutor/) · how batches of rules run to a fixed point
- Article: [SPARK-6235: Address various 2G limits](https://issues.apache.org/jira/browse/SPARK-6235) · the umbrella issue behind the block-size limits
:::

## Environment and dependency errors

The last class of error has nothing to do with data or tuning: the processes agree on what to run and how long to wait, but they run different software. These errors appear at start-up or at the first use of a feature, and the message usually names the missing or mismatched piece exactly, once you find the first line of it.

### Python, Arrow and JVM dependency mismatches

::: plain
A relay team only works if every runner carries the same baton. The driver hands the baton (code, data in Arrow format, a library call) to executors; if the executor's Python is a different minor version, its PyArrow too old, or a library on the classpath a different version from what the code was compiled against, the baton does not fit and the handover fails at the first touch.
:::

**Reading a Python-side traceback.** A PySpark call crosses from Python through Py4J into the JVM. On Spark 4.3.0 most JVM exceptions are converted into Python exception classes in `pyspark.errors` (for example `AnalysisException` carries an error class and SQLSTATE such as `PATH_NOT_FOUND`, `SQLSTATE: 42K03`), and a failure inside a UDF arrives as `PythonException` with the Python traceback of the worker. Exceptions that are not converted arrive as `Py4JJavaError`: `An error occurred while calling o123.collectToPython.` followed by a Java stack. In every case read from the **bottom**: the line after the last `Caused by:` is the root cause. The top of the stack (`py4j.protocol`, `DataFrame.collect`) is only plumbing.

**The checks, one by one**

| Error | Meaning | First step |
|---|---|---|
| `[PYTHON_VERSION_MISMATCH] Python in worker has different version: X than that in driver: Y, PySpark cannot run with different minor versions` | Driver and worker Python differ in minor version (3.11 against 3.12), which breaks pickled code | Set `PYSPARK_PYTHON` (and `PYSPARK_DRIVER_PYTHON`) or `spark.pyspark.python` to the same interpreter on all nodes, or ship one environment as an archive |
| `ModuleNotFoundError` inside a UDF | Library installed on the driver only | Ship with `--py-files`, `spark.archives` (a packed conda or venv) or bake into the image |
| PyArrow errors when using `toPandas`, `mapInPandas`, Arrow UDFs or `createDataFrame(pandas)` | PyArrow missing or older than the minimum | Upgrade; the 4.3.0 code checks for 18.0.0 |
| `NoSuchMethodError`, `NoClassDefFoundError`, `ClassNotFoundException` | Two versions of a JVM library, or a missing jar | Align versions, shade, or find the jar that provides the class |
| `[KAFKA_DATA_SOURCE_NOT_ENABLED] Failed to find data source: kafka` | The connector jar is not on the classpath | Add the package that matches the Spark and Scala version |

**PyArrow.** Arrow-based features (`toPandas`, pandas UDFs, `mapInPandas`, `mapInArrow`, Arrow-optimised Python UDFs) need `pyarrow` in the driver and in every executor Python. The required minimum rises across Spark 4.x releases; the check in `pyspark.sql.pandas.utils.require_minimum_pyarrow_version` of 4.3.0 sets it to 18.0.0, and raises an `ImportError`-style error naming the minimum version and the one found. Pin PyArrow in the same environment file as PySpark, and pin it in the executor image too: a driver upgraded in a notebook while executors keep an old wheel is the classic cause.

**Classpath conflicts.** Spark's own jars (Jackson, Guava, Netty, Hadoop client, Protobuf, Avro and more) are on every driver and executor classpath. If your application jar brings a different version of the same library, whichever loads first wins, and the loser's missing method becomes `NoSuchMethodError`. Options, in order of preference:

1. **Align**: compile against the library versions Spark ships (`pyspark/jars` or `$SPARK_HOME/jars`) by marking them `provided`.
2. **Shade**: relocate your copy to another package with the Maven shade plugin or sbt-assembly's `ShadeRule.rename`, so both versions coexist.
3. **User classpath first**: `spark.driver.userClassPathFirst` and `spark.executor.userClassPathFirst` (both default `false`) put your jars first. They are blunt: they can break Spark itself, so use them only when shading is impossible and test carefully.

**The Kafka connector.** The Kafka source and sink are not inside the Spark distribution. The message above, with the error class `KAFKA_DATA_SOURCE_NOT_ENABLED`, means the `spark-sql-kafka-0-10` jar and its dependencies are missing. The coordinate must match the Spark version *and* Scala suffix; Spark 4.3.0 jars are built for Scala 2.13.

```bash
spark-submit --packages org.apache.spark:spark-sql-kafka-0-10_2.13:4.3.0 job.py
# or in code / spark-defaults: spark.jars.packages=org.apache.spark:spark-sql-kafka-0-10_2.13:4.3.0
```

`--packages` resolves from Maven Central (or `spark.jars.repositories`) at start-up, which fails on air-gapped clusters. On-prem, resolve once and place the jars on an internal repository or in the image, then use `--jars` or `spark.jars`.

> **Pitfall:** Setting `PYSPARK_PYTHON` only in your shell does not affect executors. On YARN and Kubernetes it must be visible to the executor containers (`spark.executorEnv.PYSPARK_PYTHON`, the image, or an archive with `--archives env.tar.gz#environment`).

::: deeper
**Where the mismatch is detected.** The Python worker (`pyspark/worker.py`) receives the driver's Python version in the task data and compares major and minor versions before unpickling anything; a difference raises the `PYTHON_VERSION_MISMATCH` error class, defined in `pyspark/errors/error-conditions.json`. The check exists because pickled bytecode is not portable between minor versions.

> **Interview:** "After a Spark upgrade, jobs fail with `NoSuchMethodError` on a Jackson method. Why, and how do you fix it without downgrading?" A strong answer: the application jar (or a connector uber-jar) bundles a Jackson version that clashes with the one in Spark's classpath, and the JVM loaded the other one first, so a method used at compile time does not exist at run time. Identify the owner with `-verbose:class` or `jar tf` and the dependency tree; then align versions with `provided` scope, or shade and relocate the library, and as a last resort use `userClassPathFirst`, understanding it can break Spark's own classes.
:::

::: check
?? A job works in a notebook but fails on the cluster with `PYTHON_VERSION_MISMATCH`. What is wrong?
The driver and executor Pythons differ in minor version. Point `PYSPARK_PYTHON` and `PYSPARK_DRIVER_PYTHON` (or `spark.pyspark.python`) to the same interpreter on every node, usually by shipping one packed environment.

?? What are the two version axes for the Kafka package coordinate?
The Spark version and the Scala binary version, for example `spark-sql-kafka-0-10_2.13:4.3.0` for Spark 4.3.0.

?? Which line of a long `Py4JJavaError` do you read first?
The last `Caused by:` at the bottom of the chain, which names the root exception.
:::

::: resources
- Docs: [Structured Streaming + Kafka: deploying](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html#deploying) · the package coordinates and `--packages` usage
- Docs: [Python package management](https://spark.apache.org/docs/latest/api/python/tutorial/python_packaging.html) · virtualenv, conda and PEX environments for executors
- Docs: [Submitting applications: advanced dependency management](https://spark.apache.org/docs/latest/submitting-applications.html#advanced-dependency-management) · `--jars`, `--packages`, `--py-files`, `--archives`
- Docs: [PySpark installation and dependencies](https://spark.apache.org/docs/latest/api/python/getting_started/install.html) · minimum versions of PyArrow, pandas and NumPy
- Docs: [Error conditions reference](https://spark.apache.org/docs/latest/sql-error-conditions.html) · named error classes such as `KAFKA_DATA_SOURCE_NOT_ENABLED`
:::

## Wrap-up

### The first-error habit

Failures cascade: one OOM kill produces lost executors, fetch failures, cancelled stages, a shut-down context, and sometimes a timeout from a peer that was waiting on the dead one. The error that matters is the **first in time** in the driver log or the first failed task attempt, and its `Caused by:` chain. Sort logs by timestamp, find the earliest `ERROR`, and ask which of the four agreements (code, liveness, size, software) it names.

[[fig:errorsmisc_cascade]]

### Cheat sheet

| Message or symptom | Usual cause and first move |
|---|---|
| `Task not serializable` | Closure captured `this` or a connection; copy fields to locals, create resources in `mapPartitions` |
| `PicklingError: Could not serialize object` | UDF references a lock, socket or client; create it inside the worker function |
| `Unpickling X is not allowed` | Restricted unpickler in the 4.3.0 Python client; exchange plain data, not arbitrary classes |
| Kryo `Buffer overflow` | A record bigger than `spark.kryoserializer.buffer.max` (64m); split the record, raise only if needed |
| `Could not execute broadcast in 300 secs` | The small side is slow or large; remove the hint, materialize first, then consider the timeout |
| `Cannot broadcast the table that is larger than 8GB` | Hard cap; use a shuffle join |
| `Executor heartbeat timed out after N ms` | Driver heard nothing for `spark.network.timeout` (120s); look for GC pauses and OOM kills |
| RPC ask or lookup timeout | Defaults to `spark.network.timeout`; look for an overloaded driver or executor |
| `StackOverflowError` while planning | Plan far too deep; one `select`, balanced unions, checkpoint in loops |
| Minutes before the first job | Plan size or file listing; prune partitions, compact files, use a table format |
| `SparkContext was shut down` | Symptom; find the first error (often driver OOM) |
| `Too large frame` or `Size exceeds Integer.MAX_VALUE` | A block over about 2 GB; more, smaller partitions; fix skew |
| `Too many open files` | Descriptor limit; raise `ulimit -n`, cut partition counts |
| `Py4JJavaError` | Read the last `Caused by:` |
| `PYTHON_VERSION_MISMATCH` | Same Python minor version on driver and executors |
| PyArrow errors | Upgrade; 4.3.0 requires 18.0.0 or newer |
| `NoSuchMethodError` | Two versions of a JVM library; align or shade |
| `KAFKA_DATA_SOURCE_NOT_ENABLED` | Add `spark-sql-kafka-0-10_2.13` for your Spark version |

### Practice

::: try
**1. Fix the UDF.** A PySpark UDF calls `requests.Session()` created at module level on the driver and fails with a pickling error on a cluster. Rewrite it so that one session is created per partition.
:::

?? A solution to 1
Move the session creation inside a function that receives an iterator, for example `mapInPandas`:

```python
def enrich(batches):
    session = requests.Session()
    for pdf in batches:
        pdf["status"] = pdf["url"].map(lambda u: session.get(u, timeout=5).status_code)
        yield pdf
out = df.mapInPandas(enrich, "url string, status int")
```

The session is created on the executor, once per task, and never serialized.

::: try
**2. Triage the timeout.** A nightly job loses executors with `Executor heartbeat timed out after 130451 ms`. A colleague proposes `spark.network.timeout=1200s`. Describe what you check and what you recommend.
:::

?? Answer to 2
Check why the executors were silent: GC Time and GC logs for long pauses, the cluster manager's reason for container kills (exit 137, OOMKilled), the driver's own GC and CPU, and whether many executors timed out together (suggesting the driver or the network). Fix the cause with heap and `memoryOverhead` sizing, fewer cores per executor or smaller partitions. A 1200 s timeout would hide the symptom and delay detection of real losses tenfold; accept a moderate increase only for a measured, bounded pause.

::: try
**3. Broadcast regression.** A join with a `broadcast()` hint worked for a year and now fails with `Cannot broadcast the table that is larger than 8GB` after the dimension table grew. What do you change, and how do you prevent a repeat?
:::

?? A solution to 3
Remove the hint (or switch to a `SHUFFLE_HASH` or `MERGE` hint) so the planner uses a shuffle join, and let AQE convert to a broadcast at runtime if the filtered side turns out small. To prevent a repeat, keep statistics current, prefer the threshold over hard-coded hints, alert on the `BroadcastExchange` data size metric, and review hints when a source table grows.

::: try
**4. Slow start.** A job that unions 600 daily DataFrames, each with 40 chained `withColumn` calls, shows nothing in the Spark UI for ten minutes and then dies with `StackOverflowError`. Plan the fix.
:::

?? A solution to 4
The cost is driver-side planning of a very deep tree. Read all days in one `spark.read` over a list of paths, so there is one scan instead of 600 branches; apply the transformations once to the combined DataFrame with a single `select` or `withColumns`; if unions are unavoidable, union in a balanced tree; and if the job is iterative, checkpoint every few steps. Confirm with a driver thread dump or timing `explain()` before and after.

### What comes next

Environment and plan errors are about the program and the platform. The next section, [Data, schema and correctness errors](#dataerr), turns to problems in the data itself: schema mismatches, type casts, null handling and results that are wrong without any error at all.
