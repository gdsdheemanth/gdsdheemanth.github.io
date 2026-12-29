This section is for engineers who write PySpark every day and now meet a platform where `spark` is not a driver in their own process but a thin handle to a remote server. It assumes [Execution model and scheduling](#sched) (the driver turns a query into stages and tasks), [Catalyst and the query optimizer](#catalyst) (plans are trees that get analyzed, optimized and planned) and [Partitioning, caching and checkpointing](#partition) (cached data and temporary views live in a session). It also helps to know the DataFrame API from [DataFrames and the Spark SQL API](#df).

**What you will be able to do afterwards**

- Explain what a Spark Connect client actually sends, what the server does with it, and what comes back, naming the gRPC calls and the plan format.
- Describe sessions, operation ids and reattachable execution well enough to predict what happens when a network connection drops in the middle of a long query.
- Start a Connect server, point a `pyspark-client` or full PySpark client at it, and know which server settings limit message size, session lifetime and stream duration.
- Predict which classic PySpark code breaks under Connect (RDDs, `SparkContext`, accumulators, eager schema errors, large local data, `foreachBatch`) and rewrite it.
- Answer the interview question "what changes when we move from classic PySpark to Spark Connect?" with mechanisms rather than a list.

**The mental model.** In classic Spark your Python process starts a JVM, the JVM holds the `SparkContext` and the query planner, and Python talks to it through a local bridge (Py4J). Spark Connect cuts the line between the DataFrame API and the engine. The client keeps only the API: every `filter`, `join` or `groupBy` appends a node to an **unresolved logical plan**, a tree that mentions column names but has not looked them up anywhere. An action such as `collect()` serializes that tree as protocol buffers and sends it over gRPC to a **Spark Connect server**, which is an ordinary Spark driver with an extra gRPC service in front. The server resolves names, optimizes, plans, schedules and runs the query exactly as classic Spark does, and streams the result back as Arrow batches. Everything below the plan, from Catalyst to shuffles, is unchanged. Everything above it, from the process model to error timing, is different.

[[fig:connectArch]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The protocol and the server

The first two topics follow one query from the notebook to the cluster and back: what leaves the client and in what form, and how the server keeps track of who is asking and what is running. The key idea is that the protocol is small and declarative. The client describes *what* it wants as data (a plan), the server decides *how*, and a handful of other calls handle everything around that (configuration, schema questions, cancellation, file upload).

The third topic zooms out to the operator's view: running the server, how many clients share it, how to see what they are doing, and which settings protect it.

### A plan on the wire: client, protobuf and Arrow

::: plain
Classic Spark is like cooking in the restaurant kitchen: you stand next to the stove, you need the same equipment as the chefs, and if you faint the kitchen stops. Spark Connect is ordering from a menu through a hatch. You write down what you want on a ticket (the plan), pass it through, and plates come back. You never touch the stove, you do not need to know which model of oven they have, and several customers can use the same kitchen at once.
:::

**What the client contains.** Spark Connect was introduced in Spark 3.4 (SPIP SPARK-39375) and is much more complete in 4.x. The Python client is the `pyspark.sql.connect` package. In a full PySpark install it sits next to the classic implementation; in the `pyspark-client` package (Spark 4.0 and later) it is the only implementation, a package of under 2 MB (the 4.3.0 source package on PyPI is about 1.7 MB), with no JVM and no Spark jars. On Spark 4.3.0 `pyspark-client` requires Python 3.11 or newer. The client depends on `grpcio`, `protobuf`, `pandas` and `pyarrow`, not on Spark itself.

**What a DataFrame is on the client.** A Connect `DataFrame` holds a reference to a plan object and nothing else, no data and no schema. `spark.read.table("sales.orders")` creates a `Read` node, `.filter(...)` wraps it in a `Filter` node whose condition is an expression tree of `UnresolvedAttribute` and literals, and so on. These nodes are messages defined in `.proto` files under `sql/connect/common/src/main/protobuf/spark/connect` in the Spark source (`relations.proto`, `expressions.proto`, `commands.proto`, `base.proto`). The proto definitions, not the Python code, are the real contract: Scala, Java, Go, Rust and Swift clients exist because the same messages can be generated in any language.

**What crosses the wire.** The service is called `SparkConnectService` and its RPCs map to the verbs of a session. On 4.3.0 the Python gRPC stub exposes these:

| RPC | Purpose |
|---|---|
| `ExecutePlan` | Run a plan or a command and stream results back (server streaming) |
| `AnalyzePlan` | Ask questions about a plan without running it: schema, `explain` string, `isLocal`, tree string, input files |
| `Config` | Get and set session configuration |
| `AddArtifacts`, `ArtifactStatus` | Upload files (Python modules, JARs, small blobs) into the session |
| `Interrupt` | Cancel everything, one tag, or one operation id |
| `ReattachExecute`, `ReleaseExecute` | Resume or free a running operation (next topic) |
| `ReleaseSession`, `CloneSession` | End a session, or create one that starts as a copy |
| `FetchErrorDetails` | Pull the server-side stack trace of an earlier error |
| `GetStatus` | Ask about the state of operations (server side added in 4.2; REST endpoints for sessions and operations followed in 4.3) |

**What happens on one action, step by step.**

1. You call `df.groupBy("country").count().toPandas()`. The client walks its plan object and builds a protobuf `Plan` message. No data and no catalog access is involved.
2. The gRPC stub sends `ExecutePlan` with the session id, a user id, an operation id and the plan, over one HTTP/2 stream.
3. On the server `SparkConnectService` finds the `SessionHolder` for that session id (creating it on first use) and an `ExecuteHolder` for the operation, and starts it on a thread.
4. `SparkConnectPlanner` translates the proto tree into an ordinary Catalyst `LogicalPlan` (still unresolved) and hands it to the session's classic `SparkSession`. From here on it is the standard path: analysis against the catalog, optimization, physical planning, `DAGScheduler`, tasks on executors.
5. Results go back as a stream of `ExecutePlanResponse` messages. Row results are Arrow IPC batches, limited by `spark.sql.execution.arrow.maxRecordsPerBatch` (10,000 rows by default) and by size (`spark.connect.grpc.arrow.maxBatchSize`, 128 MiB by default, of which about 70% is used). Metrics, schema and observed-metric messages travel in the same stream.
6. The client decodes the Arrow batches into a `pyarrow.Table` and then into a pandas DataFrame, a list of `Row`s, or just a count.

Because plan translation is the only new step, the optimized plan and the physical plan of a Connect query are the same as for classic. `df.explain()` under Connect issues an `AnalyzePlan` call and prints the server's string.

[[fig:connect_rpc]]

```python
from pyspark.sql import SparkSession, functions as F
spark = SparkSession.builder.remote("sc://connect.internal:15002/;use_ssl=true").getOrCreate()
orders = spark.read.table("sales.orders").filter(F.col("amount") > 100)
print(orders.groupBy("country").count().toPandas())   # ExecutePlan; Arrow back
```

The connection string `sc://host:port/;key=value` carries options: `use_ssl`, `token` (sent as a bearer token in gRPC metadata), `user_id`, `session_id` and `user_agent`. The default server port is 15002. `SparkSession.builder.remote("local")` starts a throwaway local server in a subprocess, which is how the examples in this section were run on Spark 4.3.0. If the `SPARK_REMOTE` environment variable is set, a plain `SparkSession.builder.getOrCreate()` connects to it.

> **Tip:** Treat the client like a database driver. Anything that works through the plan and result stream works anywhere; anything that needs a handle to the JVM (`sparkContext`, `_jvm`, `_jdf`) does not exist.

> **Pitfall:** Connect over plain gRPC is unencrypted and the bearer token is only as safe as the channel. On a shared platform terminate TLS (`use_ssl=true`) or put the server behind a gateway that does, and do not log connection strings with tokens.

::: deeper
**Plan size and local data.** A plan is a message, and gRPC messages have limits. The server accepts inbound messages up to `spark.connect.grpc.maxInboundMessageSize` (128 MiB by default on 4.3.0) and refuses decompressed plans over `spark.connect.maxPlanSize` (an internal, static setting added in 4.1.0, 512 MiB by default). Local data is the usual way to hit this: `spark.createDataFrame(pandas_df)` has to embed the rows in the plan. Spark handles this in layers. Small local relations are embedded inline. When the Arrow-serialized data is bigger than `spark.sql.session.localRelationCacheThreshold` (1,048,576 bytes by default) the client uploads it to the server as cached blocks through the artifact channel and the plan carries only a hash. Large relations are split into chunks of `spark.sql.session.localRelationChunkSizeBytes` (16 MiB) or `spark.sql.session.localRelationChunkSizeRows` (10,000 rows). On 4.3.0 a 300,000-row pandas DataFrame goes through `createDataFrame(...).count()` without trouble. The rule for production is still the same: data that is more than tens of megabytes belongs in storage, not in a client process.

**Where the first analysis happens.** Constructing `df.select("x")` on the client performs no analysis. Properties that need a schema (`df.columns`, `df.schema`, `df.dtypes`) call `AnalyzePlan` with a schema request, so each is a round trip, and the client caches nothing across plan changes. Two consequences follow: a loop that asks for `df.columns` after every transformation costs a round trip per step, and errors for a bad plan appear at the first schema or action call, which the behaviour topic returns to.

**Arrow is the result path, but not the only one.** `collect()` and `toPandas()` use Arrow batches. A Connect `Row` returned by `collect()` is built on the client from those batches. Very large results should not come back to the client at all: write them to storage on the server side. `df.toLocalIterator()` still streams batches one at a time instead of holding the whole result, but all of it passes through the one gRPC stream.

**Why protobuf and gRPC.** The design goals in the SPIP were language independence, a stable versioned contract, streaming results and an implementation that proxies, load balancers and TLS already understand. HTTP/2 gives multiplexing and flow control; protobuf gives forward and backward compatible messages (unknown fields are ignored), which is what lets a newer client talk to a slightly older server for the features both know.

> **Interview:** "What does a Spark Connect client send and what does the server return?" A senior answer: "The client sends a protobuf-encoded unresolved logical plan, plus session and operation ids, with `ExecutePlan` over gRPC. The server translates it to a Catalyst plan, analyzes, optimizes and runs it like any Spark query, and streams the results back as Arrow batches. Schema questions and explain use `AnalyzePlan`, configuration uses `Config`, cancellation uses `Interrupt`. Because only the unresolved plan crosses the wire, the client needs no JVM, and a name resolution error can only appear when the server first sees the plan."
:::

::: check
?? Which component resolves column names under Spark Connect, and what is the consequence?
The server, in the analyzer, when the plan arrives. The client only builds an unresolved plan, so a misspelled column is not an error until an action or a schema request (`df.columns`, `df.schema`) sends the plan.

?? A Connect client calls `spark.createDataFrame(pdf)` with 2 GB of pandas data and fails. Why, and what is the fix?
The data has to travel through gRPC inside or alongside the plan, and it exceeds the message and plan limits (`spark.connect.grpc.maxInboundMessageSize`, `spark.connect.maxPlanSize`). Write the data to storage (Parquet, Iceberg) from where it already is and read it on the server.

?? Why does `df.explain()` print the same physical plan on Connect as on classic Spark?
It issues `AnalyzePlan`; the server translates the proto plan into the same Catalyst plan and plans it with the normal engine. Only the entry point changed.
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · official guide: architecture, connection strings, supported APIs, `pyspark-client`
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/overview/) · documents Spark 4.1: planner, service classes, protocol walkthrough
- Repo: [Spark Connect protobuf definitions](https://github.com/apache/spark/tree/master/sql/connect/common/src/main/protobuf/spark/connect) · the real contract: `base.proto`, `relations.proto`, `expressions.proto`
- Article: [SPARK-39375, SPIP: Spark Connect](https://issues.apache.org/jira/browse/SPARK-39375) · design rationale, goals and non-goals
- Blog: [Spark Connect available in Apache Spark 3.4](https://www.databricks.com/blog/2023/04/18/spark-connect-available-apache-spark.html) · the announcement and motivation
- Docs: [Protocol Buffers overview](https://protobuf.dev/overview/) · why unknown fields make the protocol evolvable
- Docs: [Apache Arrow columnar format](https://arrow.apache.org/docs/format/Columnar.html) · what the result batches look like
:::

### Sessions, operations and reattachable execution

::: plain
Think of a phone shop with a ticket system. Your session is your customer account: it remembers your settings and what you have in your basket. Every request you make gets its own ticket number (the operation id). If the line drops while the assistant is reading out the answer, you phone back, quote the ticket number and say "I heard up to sentence three", and the assistant carries on from sentence four. Nobody redoes the work.
:::

**Sessions.** Every client connection carries a **session id** (a UUID the client generates unless you pass `session_id` in the connection string) and a **user id**. The server keeps a `SessionHolder` per (user, session) pair inside `SparkConnectSessionManager`. A holder owns a *cloned* classic `SparkSession`, which means its own SQL configuration, its own temporary views and registered UDFs, its own current catalog and database, and its own artifacts (uploaded Python files and JARs), all sharing one `SparkContext` and therefore one set of executors. That is the isolation Connect gives: two notebooks can both create a view called `tmp` without clashing, and `SET spark.sql.shuffle.partitions=50` in one does not affect the other. It is isolation of state, not of resources; one session can still take all the cores unless the cluster manager or scheduler pools prevent it.

An idle session is cleaned up. On Spark 4.3.0 `spark.connect.session.manager.defaultSessionTimeout` is 3,600,000 ms, so one hour, and `ReleaseSession` ends one immediately. A client that reconnects with a session id the server no longer knows receives an error saying the session is invalid or closed; the client must create a new session, and anything session-scoped (views, cached data, UDFs) is gone. That is a common surprise when a notebook is left overnight.

**Operations.** Each `ExecutePlan` creates an operation with an **operation id**, a UUID again, generated by the client unless set. On the server an `ExecuteHolder` tracks the operation, runs it in an `ExecuteThreadRunner`, and writes the responses into a bounded `ExecuteResponseObserver` buffer. Because the operation has an id, other calls can refer to it: `Interrupt` by id, by tag, or all operations of the session, and `ReattachExecute` and `ReleaseExecute`.

**Reattachable execution.** A gRPC server stream is a single long-lived HTTP connection. Real networks, load balancers and proxies cut those: idle timeouts, rolling restarts of a gateway, laptop sleep. Without a recovery mechanism, a query that has run for 40 minutes would have to be run again because the client lost the last 2 seconds of its result stream. The protocol therefore separates the *operation* from the *stream that delivers its results*:

1. The client sends `ExecutePlan` marked reattachable, with an operation id.
2. The server runs the operation independently of the stream and buffers responses, each with a **response id**.
3. The client acknowledges what it has consumed; the server can then drop those responses from the buffer (`ReleaseExecute` with the last consumed id).
4. If the stream breaks, the client's retry logic calls `ReattachExecute` with the operation id and the id of the last response it processed. The server resumes sending from the next response.
5. When the result is complete the client sends a final `ReleaseExecute` so the server frees the buffer and the holder.

The server also ends streams on purpose: `spark.connect.execute.reattachable.senderMaxStreamDuration` (120,000 ms by default on 4.3.0) closes a stream after two minutes and the client reattaches transparently, so no single HTTP/2 stream lives longer than a proxy is likely to allow. Retries use exponential backoff with limits in the client's retry policy.

[[fig:connect_reattach]]

**Idempotent ExecutePlan (4.1).** Reattach covers a broken *stream*. It does not by itself cover the ambiguous case where the client sent `ExecutePlan`, the connection died, and the client cannot tell whether the server received it. Spark 4.1 made `ExecutePlan` idempotent for a given operation id: if the server already has that operation, the repeated request attaches to it instead of starting a second run. This matters for commands with side effects such as `INSERT` or `df.write.saveAsTable(...)`, which must not run twice because of a retry.

**Tags and cancellation.** Operations can carry **tags**, which gives job-group-like control from a client that has no `SparkContext`.

```python
spark.addTag("nightly")        # applies to operations started after this call
print(spark.getTags())         # {'nightly'}
spark.interruptTag("nightly")  # cancels every running operation with the tag
```

`spark.interruptAll()` and `spark.interruptOperation(op_id)` complete the set. Under the hood the server maps tags to Spark job tags and cancels the jobs.

> **Tip:** Give long jobs a tag per pipeline run. On timeout or user abort, call `interruptTag`. That is the Connect replacement for `sc.cancelJobGroup`.

> **Pitfall:** Killing the client process does not by itself cancel a query already running on the server, because the operation is independent of the stream. For critical jobs, cancel by tag or operation id and end the session explicitly with `spark.stop()`.

::: deeper
**State on the server is the cost of reattach.** The buffer in `ExecuteResponseObserver` holds results the client has not yet acknowledged. A client that disappears mid-stream leaves buffered Arrow batches on the driver heap until the operation is released or the session times out. Many slow or abandoned consumers can therefore pressure driver memory. The server bounds the buffer by retaining only a limited amount of unacknowledged data and by the stream-duration setting, and the 4.x series continued to tighten this. Watch driver memory on a shared Connect server as you would on a classic driver running `collect()` of a large result.

**What the client retry policy retries.** The Python client's retry policy (`DefaultPolicy` in `retries.py`) retries transient transport failures with exponential backoff (initial and maximum backoff, a multiplier, optional jitter and a maximum retry count), and the server can override the delay with a `retry_delay`; errors from the query itself (an `AnalysisException`, a task failure) are not retried because they arrive as an error status for the operation, not as a transport failure. The distinction to remember: *transport* errors are retried, *query* errors are reported.

**Error details.** Server exceptions cross the wire as gRPC status errors with enriched details. The client turns them into the usual PySpark exception classes (`AnalysisException`, `ParseException`, `PythonException`) with the error condition, message parameters and SQL state, which is why `e.getCondition()` works the same on Connect as on classic. The JVM stack trace is not part of every error message (the `FetchErrorDetails` RPC retrieves server-side details on demand); the full trace is always in the server driver log, so search it for the failing statement or the operation id.

**Session state and `CloneSession`.** `CloneSession` creates a new session whose configuration, temporary views and registered artifacts start as a copy of an existing one. Streaming uses the same idea: a query runs in a clone of the session that started it, and the `foreachBatch` fix on 4.3 (behaviour topic) binds the batch DataFrame to that clone.

**Observability.** The Spark UI on a Connect server has a Spark Connect tab that lists sessions and their operations with state, start time and the query text, similar to the JDBC/ODBC tab of the Thrift server. The 4.2 to 4.3 releases added the `GetStatus` RPC and REST endpoints to list sessions and operations programmatically; see the release notes linked in the resources for the exact paths on your version.

> **Interview:** "A 40-minute `INSERT` over Spark Connect hits a gateway timeout at minute 12. What happens?" A senior answer: "The operation runs on the server independently of the HTTP stream, so the query itself is not affected. The client sees a broken stream and calls `ReattachExecute` with the operation id and the last response id; the server resumes from its buffer. With idempotent `ExecutePlan` (4.1), even a retried initial request attaches to the existing operation instead of inserting twice. What could still go wrong is the session expiring (idle timeout, default one hour) or the server restarting, in which case the operation is lost and the job must be resubmitted."
:::

::: check
?? What is the difference between a session id and an operation id?
The session id identifies the client's server-side `SparkSession` (configuration, views, UDFs, artifacts). The operation id identifies one request such as one `ExecutePlan`, and is what `Interrupt`, `ReattachExecute` and `ReleaseExecute` refer to.

?? A notebook loses its connection for 30 seconds during `toPandas()`. Why does the query not restart?
The operation runs independent of the stream and buffers responses with ids. The client reattaches with `ReattachExecute` and the last response id it processed, and the server continues from the next response.

?? You come back to a notebook the next morning and `spark.table("tmp_view")` fails although the server is up. Why?
The idle session expired (`spark.connect.session.manager.defaultSessionTimeout`, one hour by default), so its temporary views and state were removed; the client has to start a new session and recreate them.
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · session behaviour and client options
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/overview/) · documents Spark 4.1: `SessionHolder`, `ExecuteHolder`, reattachable execution
- Repo: [Python client reattach logic](https://github.com/apache/spark/blob/master/python/pyspark/sql/connect/client/reattach.py) · `ExecutePlanResponseReattachableIterator`: the client half of reattach
- Repo: [base.proto](https://github.com/apache/spark/blob/master/sql/connect/common/src/main/protobuf/spark/connect/base.proto) · `ExecutePlanRequest`, `ReattachExecuteRequest`, `ReleaseExecuteRequest`, `GetStatusRequest`
- Docs: [gRPC core concepts](https://grpc.io/docs/what-is-grpc/core-concepts/) · server streaming, deadlines and status codes
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · Connect additions: status API, REST endpoints, fixes
:::

### Running a Connect server and sharing it

::: plain
A classic cluster is like a block of flats where every tenant brings their own boiler. A Connect server is a building with one shared boiler room and a caretaker: tenants talk to the caretaker through an intercom, and the building decides who gets how much hot water. Making the intercom work is easy. Making sure one tenant cannot drain the boiler is the real job.
:::

**Starting a server.** The server is Spark's own driver plus the Connect plugin. It ships in the normal Spark distribution (and in the `pyspark` wheel), so there is nothing extra to install on the server side. The launcher script `sbin/start-connect-server.sh` takes the usual `spark-submit` options, because it starts a `spark-submit` of `org.apache.spark.sql.connect.service.SparkConnectServer`.

```bash
sbin/start-connect-server.sh --master k8s://https://k8s.internal:6443 \
  --conf spark.connect.grpc.binding.port=15002 \
  --conf spark.sql.session.timeZone=UTC
```

The server is a long-running application: its driver lives as long as the server does, and executors are acquired from YARN, Kubernetes or standalone like for any other application, and can use dynamic allocation. `SparkSession.builder.remote("local")` and `--master local[*]` give the same server on one machine for development.

**Two deployment shapes.**

| Shape | How it works | Good for | Watch out for |
|---|---|---|---|
| Shared long-running server | One server application, many users and sessions | Interactive notebooks, BI, many small queries | Driver memory and CPU shared by everyone; one bad query can hurt others; session isolation is of state, not of resources |
| Server per user or per job | A server started per notebook, per team or per pipeline, often as a Kubernetes pod, and torn down afterwards | Strong isolation, batch jobs, different Spark versions per team | Cold start cost; more drivers to schedule; a gateway is needed to route clients |

Managed platforms mostly use the second shape behind the scenes (a gateway allocates you a server) while the client code stays identical.

[[fig:connect_sessions]]

**What the operator tunes.**

| Setting | Default on 4.3.0 | What it protects |
|---|---|---|
| `spark.connect.grpc.binding.port` | 15002 | Where clients connect |
| `spark.connect.grpc.maxInboundMessageSize` | 128 MiB | Largest gRPC message (plan plus embedded data) the server accepts |
| `spark.connect.maxPlanSize` | 512 MiB (internal, static, since 4.1.0) | Maximum size of a decompressed plan |
| `spark.connect.session.manager.defaultSessionTimeout` | 1 hour (3,600,000 ms) | How long an idle session's state is kept |
| `spark.connect.execute.reattachable.senderMaxStreamDuration` | 2 minutes (120,000 ms) | How long a single result stream stays open before the client must reattach |
| `spark.sql.session.localRelationCacheThreshold` | 1,048,576 bytes | When a client's local data is cached on the server instead of embedded in each plan |
| `spark.sql.execution.arrow.maxRecordsPerBatch` | 10,000 | Rows per Arrow batch sent back |

**Seeing what runs.** The Spark UI of a Connect server has a **Spark Connect** tab listing sessions and operations with their state and statement text; individual queries show up in the SQL tab as usual, so the stage and task metrics from the shuffle and memory sections are unchanged. Operations carry the session id and user id, so logs can be filtered by user. Spark 4.2 and 4.3 add a `GetStatus` RPC and REST endpoints for sessions and operations, so monitoring does not have to scrape HTML.

**Other clients and drivers.** Because the protocol is language neutral, there are several clients: the Python client, a Scala/JVM client (`spark-connect-client-jvm`), and community clients in Go, Rust and Swift. Spark 4.1 added a **Connect JDBC driver** so BI tools and generic JDBC applications can reach a Connect server. Spark ML on Connect is generally available from 4.1 (next section covers what that means).

**Security and multi-tenancy.** Connect is not a security boundary by itself. The server has no user management. It can require a shared bearer token (`spark.connect.authenticate.token`), but real authentication and authorization are expected at the edge (TLS and bearer tokens through a gateway or a gRPC interceptor) and in the data layer (catalog permissions, storage credentials). The server runs all sessions in one driver JVM, so a client that can run arbitrary Python UDFs or upload JARs can execute code in processes of the cluster. Treat artifact upload and UDFs as code execution rights, and restrict who may connect accordingly.

> **Tip:** For a platform team, a good default is a server per team or per environment, sized with enough driver memory for the largest `collect()` you tolerate, plus a short session timeout so abandoned notebooks release their state.

> **Pitfall:** Client libraries and UDF code run in different places. `pandas_udf` bodies and `foreachBatch` functions run in Python workers on the cluster, so the Python version and the packages on the executors, not on the client, must match what the function needs. Ship dependencies with `spark.addArtifacts(..., pyfile=True)` or bake them into the image.

::: deeper
**Server internals.** `SparkConnectServer` starts a `SparkSession`, then `SparkConnectService` (a gRPC `BindableService`) built on a shaded gRPC and Netty (the jar uses the `org.sparkproject.connect.grpc` package, which is why gRPC versions on your classpath cannot clash with it). Interceptors on the service handle things like session validation and, if you register them via `spark.connect.grpc.interceptor.classes`, your own authentication. The plugin mechanism (`spark.connect.extensions.relation.classes`, `.expression.classes`, `.command.classes`) lets a library add custom relations and expressions that clients send as `Any` messages, which is how projects extend the protocol without forking it.

**Resource sharing in one driver.** Every session on a server shares the driver's JVM heap, the `DAGScheduler` and the executors. Scheduling between sessions is whatever Spark scheduling gives you: the default FIFO scheduler lets a big job starve small ones, and the fair scheduler with pools (`spark.scheduler.mode=FAIR`, a pool per session or user) is the standard answer. Dynamic allocation reclaims idle executors between queries, but cached data and shuffle files from a session need shuffle tracking or an external shuffle service to survive (see [Shuffle internals](#shuffle)).

**Driver memory is the scarce thing.** A classic driver serves one application; a Connect driver serves everyone's plans, analysis, result buffers for reattach, broadcast variables staged on the driver and `collect()` results. Typical failure modes on shared servers are driver OOM from a few large `toPandas()` calls and long garbage collection pauses that make clients time out. Set per-user limits at the gateway, cap `spark.driver.maxResultSize`, and push big results to storage.

**Why server-per-job is popular.** It makes dependency conflicts, version skew and noisy neighbours disappear, at the cost of cold start. The Connect protocol is what makes it practical: because client code is identical whether the server is shared or private, a platform can move users between the two shapes without touching code.

> **Interview:** "Why would you not just put all your PySpark jobs on one shared Spark Connect server?" A senior answer: "Sessions isolate state (conf, views, UDFs) but not resources: one JVM driver, one scheduler, one heap. A big `collect()` or a runaway query hurts everyone, a driver crash kills every session, and arbitrary UDFs and artifacts run in shared processes. For interactive and BI use a shared server with fair scheduling pools, a result size cap and short session timeouts is fine. For production pipelines I prefer a server per job or per team, which also lets each pin its own Spark version."
:::

::: check
?? Which process hosts the `SparkSession` that actually plans your query under Spark Connect?
The Spark Connect server, which is an ordinary Spark driver; each client session maps to a cloned `SparkSession` inside it.

?? Two analysts share one Connect server. One of them runs a huge `toPandas()` and the other's queries start timing out. Which resource is shared and what do you change?
The driver (heap, CPU, scheduler). Cap result sizes (`spark.driver.maxResultSize`), enable FAIR scheduling pools, push big outputs to storage, or give each team its own server.

?? What are the two places where you would enforce security for Spark Connect?
At the edge (TLS plus authentication via a gateway or gRPC interceptor) and in the data layer (catalog and storage permissions), because the server itself has no user management (only an optional shared token) and UDFs and artifacts can run code.
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · starting the server, connection strings and client packages
- Docs: [Spark configuration: Spark Connect](https://spark.apache.org/docs/latest/configuration.html#spark-connect) · server properties with defaults
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/overview/) · documents Spark 4.1: server startup, interceptors and extensions
- Docs: [Job scheduling: fair scheduler pools](https://spark.apache.org/docs/latest/job-scheduling.html) · how to share one driver between users
- Repo: [sql/connect/server in the Spark source](https://github.com/apache/spark/tree/master/sql/connect/server) · `SparkConnectService`, `SparkConnectSessionManager`, `SparkConnectPlanner`
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · `GetStatus`, REST endpoints and other Connect changes
:::

## Living with Connect

Moving to Connect changes less than the architecture diagram suggests, because the DataFrame and SQL API is the same. What changes is everything that used to rely on the client *being* the driver. The first topic lists those behaviours with their causes, so that each one is predictable. The second looks at the version and ecosystem questions: how clients and servers are upgraded separately, what is covered (ML, streaming, JDBC) and how to migrate a code base.

### What changes in your code

::: plain
If classic Spark is driving your own car, Connect is booking a taxi with an app. The route and the engine are the same, but you cannot reach for the gearstick (RDDs, `SparkContext`), you only find out the address was wrong when the taxi arrives (lazy analysis), and every question to the driver costs a phone call (round trip). You also cannot hand the driver a heavy suitcase through the window (large local data) or give the taxi your own sat nav (client-side callbacks).
:::

**1. No JVM handle: `SparkContext`, RDDs, accumulators, broadcast.** Everything that needs the driver's JVM objects is absent. On Spark 4.3.0:

```python
spark = SparkSession.builder.remote("local[2]").getOrCreate()
df = spark.range(5).select((F.col("id") * 2).alias("x"))
df.rdd            # PySparkNotImplementedError: [NOT_IMPLEMENTED] rdd is not implemented.
spark.sparkContext  # PySparkAttributeError: [JVM_ATTRIBUTE_NOT_SUPPORTED] ... depends on the JVM
```

The replacement for RDD code is a DataFrame function, `mapInPandas` or `mapInArrow` (batch iterator in and out), `applyInPandas` for grouped logic, `pandas_udf` for column logic, or SQL. Spark 4.2 added a few RDD-compatibility helpers (see the release notes) but there is no general RDD API. Broadcast variables become broadcast joins (`F.broadcast`) and accumulators become either metrics returned from `mapInPandas`, observed metrics (`df.observe`) or a column you aggregate.

```python
def add_one(batches):                       # runs in Python workers on the cluster
    for pdf in batches:
        yield pdf.assign(x=pdf.x + 1)
print(df.mapInPandas(add_one, "x long").agg(F.sum("x")).collect())   # [Row(sum(x)=25)]
```

**2. Lazy analysis: errors arrive late.** The client builds plan nodes without looking anything up, so a wrong column is not an error where you wrote it. On 4.3.0:

```python
bad = df.select("y")            # no error: only a plan node was created
bad.collect()                   # AnalysisException, condition UNRESOLVED_COLUMN.WITH_SUGGESTION
```

In classic PySpark the same `select` raises immediately, because every transformation analyzes eagerly in the driver. Under Connect the exception appears at the first action or schema call, possibly many lines later, and the traceback points at the action, not at the faulty transformation. Two habits help: call `df.schema` (one cheap `AnalyzePlan`) after building a complex pipeline in tests to force analysis, and write column references as `F.col(...)` close to where they are used so the DataFrame-query context in the error message can name the fragment.

**3. Round trips.** Each action and each schema request is a network call to the server, and `df.columns` in a loop is one `AnalyzePlan` per iteration. The classic habit of "call `count()` on every intermediate DataFrame to debug" costs seconds each, on a remote server with 30 ms latency and a 100 ms analysis, and distorts timing. Batch the questions, cache schemas in variables and do not poll in tight loops.

**4. Local data limits.** Data created on the client (`createDataFrame(pandas_df)`, `spark.createDataFrame(list_of_rows)`) is serialized to Arrow and shipped to the server. It works for small and medium inputs: on 4.3.0 a 300,000-row pandas DataFrame goes through (the server caches local relations above `spark.sql.session.localRelationCacheThreshold`, 1 MiB by default, and chunks them), but the inbound limit of 128 MiB per gRPC message and the plan size limit still apply, and every action that uses the DataFrame re-sends the reference. Large inputs belong in files or tables.

**5. User code runs where the data is.** UDFs, `foreach`, `foreachBatch`, `mapInPandas` and `applyInPandas` functions are pickled on the client, uploaded as part of the plan or as artifacts, and executed in Python worker processes on the cluster (and for `foreach` and `foreachBatch`, in a Python process on the server). They cannot use client-side objects: closures over open file handles, locks, DataFrames or the client's `spark` object do not work, and their Python version and packages are those of the *server environment*. Mismatched Python versions between client and workers show up as pickling errors; ship modules with `spark.addArtifacts("mod.py", pyfile=True)`.

[[fig:connect_flow]]

**6. `foreachBatch` and streaming.** The streaming query runs on the server, and the function runs there too. On 4.3 the DataFrame handed to a Python `foreachBatch` function is bound to the streaming query's own cloned session, matching classic, controlled by `spark.sql.connect.streaming.foreachBatch.useClonedSession` (true by default; set to false to restore the previous behaviour). The fix is tracked as SPARK-44462.

Setting it to false keeps the earlier behaviour, in which the batch ran under the root session's configuration instead of the configuration the streaming engine pins on the clone.

**7. Smaller differences.** Connect has no `SparkContext`-level services: `sc.setLogLevel`, `SparkFiles` and `_jvm` or `_jsc` access are gone, and uploaded artifacts (`addArtifacts`) replace file distribution. Session SQL configuration works with `spark.conf.set`, as does `cache()`, `persist` and temporary views, which live in the server-side session. Error classes and messages are shared, so `e.getCondition()` works unchanged.

> **Tip:** Run your unit tests against a `remote("local")` session as well as a classic one for a week. Most breakages are RDD use, `_jvm` access and relying on eager errors, and tests find them before production does.

> **Pitfall:** A DataFrame operation that "works" on both modes can still differ in cost. A Python loop that builds a plan with thousands of `withColumn` calls is cheap to build on the client but produces a huge protobuf plan and a slow analysis on the server. Build wide plans with one `select` or `withColumns`.

::: deeper
**Why classic can be eager and Connect cannot.** In classic PySpark `df.select("y")` calls into the JVM, which creates a `Dataset` and analyzes it immediately (`Dataset.ofRows`), so errors are immediate. In Connect the equivalent would need a round trip per transformation, which defeats the design. The client is therefore deliberately lazy, and the server analyzes the whole plan at once. The upside is that a plan sent in one piece can be analyzed and optimized as a unit and costs one request.

**Where Python runs.** There are three kinds of Python process under Connect. The *client* process (your code), Python *workers* on executors (for UDFs, `mapInPandas` and so on, as in classic, created by `PythonRunner` through the daemon) and, for streaming callbacks, a Python process on the *server* driver. Version and dependency problems follow this map: client libraries matter only for building plans and decoding results; worker libraries matter for UDFs; server-side Python matters for `foreach` and `foreachBatch`.

**The UDF path.** A Python UDF is serialized with cloudpickle on the client, sent as a `CommonInlineUserDefinedFunction` expression inside the plan, and unpickled by the worker. Pickle compatibility between Python minor versions is not guaranteed, which is the main reason platforms pin one Python version for client and cluster. Arrow-optimized Python UDFs and pandas UDFs behave as in classic; see [Python UDFs and the Python runtime](#udf) for the cost model.

**What is still not available.** The RDD API, `SparkContext`, `sparkContext.parallelize`, accumulators, Py4J access and low-level JVM-bound APIs such as `df._jdf`. Features whose client API is incomplete in a given release are listed in the Spark Connect documentation's API compatibility notes and migration guide; check them for your version rather than assume parity.

> **Interview:** "What breaks when migrating a classic PySpark codebase to Spark Connect, and how do you find it?" A senior answer: "Three groups. Anything that needs the JVM: `sparkContext`, RDDs, accumulators, broadcast variables, `_jvm`; I rewrite to DataFrames, `mapInPandas` and broadcast joins. Anything that relied on eager analysis: error handling that expected `AnalysisException` at the transformation, now raised at the action; I force analysis with `df.schema` in tests. Anything that assumed a local driver: large local data, files on the client machine, callbacks that touch client state; I move data to storage and ship code as artifacts. To find them I run the test suite against `remote('local')` and grep for `.rdd`, `sparkContext` and `_jvm`."
:::

::: check
?? Under Spark Connect, `df.select("amount_usd")` runs without error although the column does not exist. Why, and where does the error appear?
The client only builds an unresolved plan node. The server analyzes the plan when an action or a schema request (`df.schema`, `df.columns`) sends it, so the `AnalysisException` appears there.

?? Your code uses `df.rdd.map(f)`. Name two replacements and when you pick each.
`mapInPandas` or `mapInArrow` when `f` works on batches or needs Python libraries; plain DataFrame functions or SQL expressions when the logic can be expressed that way, which is faster since it stays in the JVM.

?? Where does the function passed to `foreachBatch` execute under Connect, and what does 4.3 change?
In a Python process on the server. From 4.3 the DataFrame it receives is bound to the streaming query's cloned session (config `spark.sql.connect.streaming.foreachBatch.useClonedSession`), matching classic behaviour (SPARK-44462).
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · supported APIs and differences from classic
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · RDD-compatibility helpers, `foreachBatch` session fix, status API
- Docs: [PySpark migration guide](https://spark.apache.org/docs/latest/api/python/migration_guide/pyspark_upgrade.html) · behaviour changes between versions, including Connect-related ones
- Article: [SPARK-44462, foreachBatch session under Connect](https://issues.apache.org/jira/browse/SPARK-44462) · the issue behind the 4.3 fix
- Docs: [Python UDFs and pandas UDFs](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) · what runs in workers and how Arrow is used
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/overview/) · documents Spark 4.1: how plans, commands and UDFs are translated
:::

### Versions, compatibility and the wider ecosystem

::: plain
Connect is like a standard electrical socket. The plug (client) and the power station (server) can be replaced by different makers on different schedules as long as the socket shape stays compatible. The shape is the protobuf protocol, which grows only by adding things, so an older plug still fits a newer wall. What does not fit through the socket is anything that needed a wire into the engine itself.
:::

**Independent upgrades.** In classic Spark the application bundles its Spark version, so the cluster's version and the client's are the same thing by construction. With Connect the client only needs a protocol the server understands. Protobuf ignores unknown fields, so a client built for a newer protocol can still send plans that use only fields the older server knows, and the server can serve older clients. In practice the rule is: a client may use any feature up to the version of the server, not beyond it; the server does not need to be upgraded when a client library gets a bug fix. A platform can therefore upgrade the server (and its Spark version, Catalyst rules and performance fixes) without asking hundreds of notebook owners to change their environment. The limits are documented per release; new RPCs and new relation types need both sides to know them.

**Packages.** There are two ways to get the client:

| Package | Contents | When to use |
|---|---|---|
| `pyspark-client` | Connect client only, under 2 MB, no JVM, no Spark jars (Spark 4.0 and later; 4.3.0 needs Python 3.11 or newer) | Applications, services, notebooks and CI jobs that only talk to a remote server |
| `pyspark[connect]` | Full PySpark plus the extra dependencies for the Connect client (`grpcio`, `protobuf`, `pandas`, `pyarrow`) | Code that must run in both modes, tests, local development with `remote("local")` |

With full PySpark installed, `SparkSession.builder.remote(...)` or the `SPARK_REMOTE` environment variable picks the Connect implementation (`pyspark.sql.connect.session`), while the plain builder gives the classic one (`pyspark.sql.session`). Code written against the public `pyspark.sql.SparkSession` type works with both, which is how libraries stay portable. The `spark.api.mode` setting selects classic or Connect without code changes; check the documentation of your Spark version for how it behaves with a local master before relying on it in tests.

**What is covered on the server side.**

- **DataFrame and SQL**: the complete batch API, including joins, windows, UDFs (Python, pandas, Arrow) and table-valued functions.
- **Structured Streaming**: queries run on the server, owned by the session, and `spark.streams` lists them. `foreach` and `foreachBatch` are the delicate parts, as covered above.
- **Spark ML**: the DataFrame-based `pyspark.ml` API works over Connect and is generally available in 4.1. Models and transformers live on the server and are referenced by id from the client, with the server keeping a per-session ML cache (the `spark.connect.session.connectML.mlCache.*` settings control its memory and offloading).
- **JDBC**: the Connect JDBC driver (4.1) lets BI tools and generic JDBC programs connect to a Connect server.
- **Observability**: the Spark Connect tab, the SQL tab, the `GetStatus` RPC and REST endpoints (4.2 to 4.3).

**A migration path that works.**

1. Install the Connect client in a test environment and run the test suite against `remote("local")`. Fix `.rdd`, `sparkContext`, `_jvm`, accumulators and broadcast variables first; they fail loudly.
2. Fix eager-error assumptions: add `df.schema` checks where tests expect `AnalysisException` at a specific line.
3. Move large local data to storage, and ship Python modules with `addArtifacts` or bake them into the worker image.
4. Run a real pipeline against a staging server and compare the Spark UI of classic and Connect runs: the SQL tab and stage metrics should match, since the engine is the same.
5. Add timeouts, tags and retry handling for long operations, and set per-environment session timeouts.

> **Tip:** Keep the client package and the server version in one table in your platform's documentation and test the matrix in CI; surprises come from newer-client-older-server pairs.

> **Pitfall:** "It works in my notebook" now depends on the Spark version of a server you do not control. Features and bug fixes arrive when the platform upgrades the server, not when you upgrade a library, so pin and record the server's `spark.version` (`spark.version` works through `AnalyzePlan`) in job logs.

::: deeper
**Protocol evolution.** Protocol changes go through the Spark release process and are reviewed as SPIPs or normal JIRA issues. Fields are added, never reused; new RPCs are added for new capabilities (`CloneSession`, `GetStatus`).

**Why ML needed special treatment.** Classic `pyspark.ml` objects wrap JVM objects (`_java_obj`) that cannot exist on a JVM-free client. Connect ML represents an estimator or model as a small client object holding a server-side object id, with `fit` and `transform` as server calls and the fitted model staying on the server until it is released or the session ends. That is why the server keeps an ML cache with size and offloading controls, and why saving and loading a model are server-side operations to storage.

**Streaming and sessions.** A streaming query belongs to the session and outlives any single `ExecutePlan` stream; the client follows its progress and exceptions through the streaming query manager. Because the query is tied to its session, production streaming jobs should keep their session alive and always use a checkpoint location (see [Structured Streaming](#streaming)).

**Third-party clients.** The `.proto` files make clients in other languages straightforward, and the engine behind them is the same. A client does not need to implement the DataFrame API fully to be useful: a thin Go service that submits fixed SQL statements and reads Arrow results works with only `ExecutePlan` and `Config`.

> **Interview:** "Why have platforms made Spark Connect the default for PySpark?" A senior answer: "Three reasons. Isolation: a crash or memory leak in a notebook no longer kills a driver shared with others, and users get sessions rather than JVMs. Operability: the client is a small package without a JVM, the server can be upgraded and sized separately, and ops get one gateway to secure, observe and rate limit. Evolution: the protocol is versioned and language neutral, so notebooks, services, BI tools through JDBC and other languages share one engine. The price is losing RDDs and driver-level APIs, later error timing, round trips per action, and shared-driver capacity planning."
:::

::: check
?? Why can a newer `pyspark-client` usually talk to an older server for the features both support?
The protocol is protobuf: fields are only added, unknown fields are ignored, and new capabilities use new RPCs, so the client and server share the common subset; features beyond the server's version fail or are unavailable.

?? What is the difference between `pyspark-client` and `pyspark[connect]`?
`pyspark-client` is the JVM-free Connect client alone (under 2 MB). `pyspark[connect]` is the full PySpark (classic and Connect) with the Connect dependencies, suited to code and tests that run in both modes.

?? Why can Spark ML work over Connect when `_java_obj` cannot exist on the client?
Models and estimators stay on the server and the client holds an id, calling `fit` and `transform` remotely; the server keeps them in a per-session ML cache.
:::

::: resources
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · client packages, Spark ML and JDBC coverage
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · what changed for Connect in this release
- Book: [The Internals of Spark Connect](https://books.japila.pl/spark-connect-internals/overview/) · documents Spark 4.1: ML, extensions and server components
- Docs: [PySpark installation: Spark Connect](https://spark.apache.org/docs/latest/api/python/getting_started/install.html) · `pyspark-client` and the `connect` extra
- Repo: [Spark Connect JVM client](https://github.com/apache/spark/tree/master/sql/connect/client/jvm) · Scala client in the Spark source
- Docs: [Protobuf language guide: updating a message type](https://protobuf.dev/programming-guides/proto3/#updating) · the rules that make compatibility work
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Client | Builds an unresolved plan (protobuf), no JVM, no analysis |
| Transport | gRPC over HTTP/2, default port 15002, `sc://host:port/;use_ssl=true;token=...` |
| Results | Arrow batches (10,000 rows by default) decoded to pandas, PyArrow or `Row`s |
| Server | An ordinary Spark driver plus `SparkConnectService`; everything after plan translation is classic Spark |
| Session | One cloned `SparkSession` per session id: own conf, views, UDFs, artifacts; idle timeout 1 hour |
| Operation | Own id; target of `Interrupt`, `ReattachExecute`, `ReleaseExecute`; tags group them |
| Reattach | Responses have ids; reconnect with the last id; streams close every 2 minutes by design |
| Idempotent `ExecutePlan` | 4.1: a repeated request with the same operation id attaches instead of running twice |
| Limits | 128 MiB inbound message; plan size limit; local relations cached above 1 MiB |
| Lazy analysis | Bad column names fail at the action or at `df.schema` |
| Not available | `sparkContext`, RDD API, accumulators, `_jvm` (limited RDD helpers from 4.2) |
| User code | UDFs run in executor Python workers; `foreach`/`foreachBatch` run on the server |
| `foreachBatch` | 4.3: batch DataFrame bound to the query's cloned session (SPARK-44462) |
| Packages | `pyspark-client` (no JVM) or `pyspark[connect]` |
| Ecosystem | Spark ML GA on Connect in 4.1, Connect JDBC driver 4.1, `GetStatus` and REST endpoints 4.2 to 4.3 |
| Security | Edge TLS and tokens, catalog permissions; UDFs and artifacts are code execution |

### Practice

::: try
**1. Predict the failure.** A notebook runs `df = spark.table("t").select("amount_usd")` followed by 40 more transformations and a `show()`. On classic it fails at the first line; on Connect it fails at `show()`. Explain why, and add one line to make tests fail early.
:::

?? Answer to 1
The Connect client only appends unresolved plan nodes; the server analyzes the plan when `show()` sends it. Calling `df.schema` (an `AnalyzePlan` request) after building the pipeline forces analysis, so a unit test fails at that point.

::: try
**2. Port the code.** Rewrite `df.rdd.map(lambda r: (r.id, len(r.name))).toDF(["id","n"])` for Connect, and say which two Connect restrictions it avoids.
:::

?? Answer to 2
Use `df.select("id", F.length("name").alias("n"))`. It avoids the missing RDD API and keeps the work in the JVM instead of per-row Python. If the logic needs Python libraries, use `mapInPandas` with a batch function.

::: try
**3. Production task.** A shared Connect server's driver goes out of memory twice a week during business hours, and users report queries hanging first. Write a diagnosis and fix plan.
:::

?? A solution to 3
Check driver heap and GC in the Spark UI and logs at the time of failure, and the Spark Connect tab for the sessions and operations active then. Typical causes are a few large `collect()` or `toPandas()` calls, many abandoned sessions holding result buffers and cached data, and large local relations. Fixes: cap `spark.driver.maxResultSize`, shorten `spark.connect.session.manager.defaultSessionTimeout`, enable FAIR pools, move big outputs to storage, increase driver memory, and split heavy teams onto their own servers.

::: try
**4. Reason about a retry.** A pipeline runs `INSERT INTO sales SELECT ...` through Connect, and the client log shows a gateway reset 12 minutes in. Will rows be duplicated? What would make the job fail anyway?
:::

?? Answer to 4
No: the operation runs on the server independent of the stream, the client reattaches with the operation id and the last response id, and since 4.1 a repeated `ExecutePlan` with the same operation id attaches to the existing run. It fails only if the session or server is lost (idle timeout, restart), then the write may be partial or absent and the table format's commit semantics decide what is visible (see the lakehouse notes in the [Data Engineering course](index.html#lakehouse)).

### What comes next

This section showed how a client reaches a Spark driver. The next section, [Deployment and cluster managers](#deploy), covers where that driver and its executors actually live: `spark-submit`, client versus cluster mode, YARN, Kubernetes and standalone, and the resource settings that decide what a Connect server or a batch job gets from the cluster.
