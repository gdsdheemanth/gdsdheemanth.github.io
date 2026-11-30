This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why decouple the client

::: plain
In classic Spark, your application *is* the driver: it runs a JVM, holds the SparkContext, and is tightly bound to the cluster's Spark version and dependencies. A crashing notebook takes the driver with it, upgrading Spark means upgrading every client, and a Python service cannot easily share a cluster with others.
:::

**Spark Connect** (introduced in 3.4, broadly complete in 4.0) splits this in two. A **thin client** builds query plans and a long-running **Spark Connect server** (which contains the real driver) executes them.

[[fig:connectArch]]

### How a query travels

1. Your code calls the normal DataFrame API. The client does not analyze anything; it encodes an **unresolved logical plan** as protocol buffers.
2. On an action, the client sends the plan to the server over **gRPC** (`ExecutePlan`).
3. The server's session analyzes, optimizes and runs the plan on the cluster like any other query.
4. Results stream back as **Arrow record batches**, which become pandas or PyArrow objects cheaply.

```python
from pyspark.sql import SparkSession, functions as F
spark = SparkSession.builder.remote("sc://connect.internal:15002/;token=...").getOrCreate()
df = spark.read.table("sales.orders").filter(F.col("amount") > 100)
print(df.groupBy("country").count().toPandas())
```

The client package `pyspark-client` (Spark 4.0+) is about 1.5 MB and needs no Java. Sessions are identified by a session id; each operation gets an **operation id** so long-running work can be **reattached** after a transient disconnect (idempotent `ExecutePlan`, 4.1). Spark 4.2 and 4.3 add a `GetStatus` API and REST endpoints to list and inspect sessions and operations, and a Spark Connect tab in the History Server.

### What changes for your code

- **No SparkContext, no RDDs.** `spark.sparkContext`, `df.rdd`, accumulators and `sc.broadcast` are unavailable. Spark 4.2 added some RDD-compatibility helpers (for example `zipWithIndex`, `toJSON`) but code built on RDDs must be rewritten with DataFrames, `mapInPandas` or `applyInPandas`.
- **Lazy analysis.** Because the client does not resolve names, a misspelled column may not fail where you wrote it but only when an action (or schema access) reaches the server. Calling `df.columns` or `df.schema` triggers an analysis round trip.
- **Round trips.** Every action, and every schema request, is a network call. Code that loops over many small actions becomes slow; batch work into fewer, larger queries.
- **Local data has size limits.** `spark.createDataFrame(pandas_df)` ships the data inside the request; large local datasets should be written to storage and read from there.
- **Streaming callbacks run on the server.** `foreach` and `foreachBatch` functions are serialized and executed in a Python process on the server side, so they cannot use client-side objects. The session handed to `foreachBatch` was corrected in Spark 4.3 (SPARK-44462).
- **Machine learning.** Spark ML pipelines work over Connect (GA in 4.1).

### Why platforms adopted it

- **Isolation.** Many users share one cluster without sharing a driver; a client crash does not kill the server.
- **Independent upgrades.** The protocol is versioned, so client and server versions can be upgraded separately within compatibility limits.
- **Any language.** Clients exist for Python, Scala and others, and the JDBC driver for Connect (4.1) serves BI tools.
- **Lighter clients.** Applications and notebooks no longer need a JVM or Spark's dependencies.

Many managed platforms (serverless notebooks and jobs) now run PySpark through Connect by default, so interviewers increasingly ask about these differences.

### Check yourself

::: check
?? What does a Spark Connect client send to the server?
An unresolved logical plan encoded as protocol buffers, over gRPC; results come back as Arrow batches.

?? Why might a typo in a column name only fail several lines later under Connect?
The client does not analyze plans; analysis happens on the server when an action or schema request sends the plan.

?? Your Connect job uses `df.rdd.map(...)`. What do you do?
Rewrite it with DataFrame functions or `mapInPandas`/`mapInArrow`, since the RDD API is not available under Connect.

?? Why is a loop that calls `count()` 1,000 times slower under Connect?
Every action is a network round trip to the server; restructure into one distributed query.

?? Where does a `foreachBatch` function run under Connect?
In a Python process on the server side, not in the client process.
:::

## Architecture

The essentials of this area, one topic at a time.

### Thin client builds unresolved plans as protobuf, sends over gRPC

The client never touches a JVM. It sends logical plans, and the server analyzes, optimizes and executes them.

### Server resolves, optimizes and executes; results stream back as Arrow batches

Results are returned as Arrow record batches, which convert efficiently to pandas or PyArrow.

### Sessions, operation IDs, reattachable execution and idempotent ExecutePlan (4.1)

Long operations survive transient network failures because the client can reattach to a running operation.

### Lightweight `pyspark-client` package with no JVM

Install only the client, about 1.5 MB, for applications that talk to a remote Spark server.

### Spark ML on Connect (GA in 4.1), Connect JDBC driver (4.1+)

Machine learning pipelines and JDBC access work over Connect.

### REST endpoints to inspect sessions and operations, GetStatus API (4.2-4.3)

Operational visibility into what is running on a Connect server.

## Behaviour differences vs classic

The essentials of this area, one topic at a time.

### No `SparkContext` or RDD API (partial RDD-compat APIs added in 4.2)

Code using `sc`, RDDs or accumulators must be rewritten for Connect.

### Lazy analysis: schema errors may surface later

The client does not analyze plans itself, so a typo in a column name may only fail when the plan is executed.

### `foreach` / `foreachBatch` functions run on the server side under Connect; the session passed to `foreachBatch` was fixed in 4.3 (SPARK-44462)

Your streaming callback runs in a Python process on the server, not in your client, so it cannot use client-side state.

### Client-side local relation size limits

Creating a DataFrame from large local data sends it inside the plan; there are size limits, so write large data to storage first.

### Upgrading clients and servers independently

Because the protocol is versioned, client and server upgrades can be decoupled within compatibility limits.
