This section is for engineers who can already build with Spark and Kafka and now have to defend a choice out loud: "why Spark and not Flink?", "why Iceberg and not Delta?", "why Kafka and not RabbitMQ?". It assumes the technical sections behind each pair: [Streaming fundamentals](#ssbasics), [Real-Time Mode and low-latency streaming](#rtm), [Kafka architecture fundamentals](#kbasics), [Kafka Streams, Connect and the ecosystem](#kstreams), [Data sources, file formats and layout](#io), [Storage and table-format optimization](#storageopt) and [Deployment and cluster managers](#deploy). It does not re-teach them. It teaches how to turn what you know into a trade-off an interviewer can score. It also pairs with [Spark conceptual question bank](#qspark), which covers single-tool questions.

**What you will be able to do afterwards**

- Answer any "X or Y?" question with the same five steps: requirements, deciding dimensions, placement of each option, a pick, and what would change the pick.
- Place Spark, Flink, Kafka Streams and Beam on latency, state, deployment and ecosystem, and explain micro-batch, Real-Time Mode and continuous processing as three points on one latency ladder.
- Say when Trino, DuckDB or Polars beat Spark for SQL and single-node work, and when DataFrame, SQL or RDD is the right API.
- Compare Kafka with Pulsar, RabbitMQ and Redpanda on the log-versus-queue distinction, storage design and operations.
- Compare Parquet, ORC and Avro, and Iceberg, Delta and Hudi, on layout, metadata and write path.
- Choose between YARN and Kubernetes, between ETL, ELT and CDC, and between orchestrators, with reasons tied to the team and the workload.

**The mental model.** A comparison question is a probe for judgement, not for a winner. Every tool is a bundle of design decisions made for a particular workload, and each decision costs something somewhere else. A log-based broker keeps data and so costs disk; a queue-based broker deletes data and so cannot replay. A record-at-a-time engine gives low latency and so needs more machinery for batch work. A strong answer names the decision behind each difference, so that the same reasoning carries over to a pair the interviewer invents on the spot.

[[fig:compare_frame]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more. The tables are written to be reproduced from memory on a whiteboard; the prose beneath them is what you say while drawing.

## The answering method

Everything else in this section is content. This group is the method that turns content into a scored answer, so it comes first. Read it once, then reread it after the pair-specific topics, because the examples will make the steps concrete.

### How to answer "why X and not Y?"

::: plain
Asking "hammer or screwdriver?" has no answer until you say what is being fixed. A comparison question is the same: the interviewer is checking whether you ask what the job is, know what each tool was built for, and can say what you give up. Naming a favourite tool is the weakest possible answer; naming the deciding requirement is the strongest.
:::

Interviewers use comparison questions for three reasons. They reveal whether you have used the tools or only read about them, because experience shows in the *costs* you mention. They reveal judgement, because real decisions are constrained by teams, budgets and existing systems rather than by feature lists. And they are hard to memorise: the pair changes, so only a method generalises.

**The five steps.**

1. **Pin the requirement.** Ask one or two clarifying questions or state your assumptions: data volume, latency target, who consumes the result, how long the data must be kept, team skills, what already runs. "It depends" without these is a non-answer; "it depends on latency and replay, and I will assume sub-second and yes" is a strong start.
2. **Name two to four deciding dimensions.** Pick the dimensions on which the options actually differ for this requirement. For engines: latency, state size, batch-and-stream reuse, operating cost. For brokers: replay, ordering, routing, throughput. Do not list ten; the interviewer remembers the dimensions you chose.
3. **Place each option on those dimensions**, in a sentence each, naming the mechanism that causes the position. "Flink is lower latency because it processes one record at a time with long-running tasks" is a placement; "Flink is faster" is not.
4. **Pick, and say why in one sentence** that points back to the requirement.
5. **State what would change your mind.** This is the senior signal: "If the team already ran Spark and 200 ms were acceptable I would stay on Spark." It shows the pick is a function of the inputs, not a preference.

**Dimensions that recur.** Most pairs in data engineering reduce to a handful of axes, and having them ready speeds step 2.

| Axis | The question behind it |
|---|---|
| Latency and throughput | How fast must one result appear, and how many records per second must flow? |
| State and correctness | Is there keyed state, event-time logic, exactly-once need? |
| Data model | Log (replayable), queue (consumed once), table (queryable), file (immutable)? |
| Ecosystem and integration | Which engines, languages, catalogs, connectors and managed services work with it? |
| Operations | Who runs it, how does it fail, how does it scale, how does it upgrade? |
| Cost | Compute, storage, licences, and the engineering time to keep it running |
| Team fit | What the team already knows and what is already deployed |

> **Tip:** Say the *cost* of your pick before the interviewer asks. "Kafka gives us replay, and the price is that we run a stateful cluster and partition counts are hard to change later" lands better than a clean list of benefits.

> **Pitfall:** Three habits lose points. Declaring a winner before knowing the requirement. Comparing a feature list from marketing material instead of mechanisms. And describing tools by a limitation that was true years ago ("Spark cannot do real-time", "Kafka needs ZooKeeper") when current releases changed it. Anchor on the current version and say it: Kafka 4.x runs on KRaft only, and Spark 4.3 has Real-Time Mode.

**A worked example, start to finish.** Question: "We need to count card transactions per account over the last ten minutes and block suspicious ones. Spark or Flink?" Requirement: a decision per event within a few hundred milliseconds, keyed state per account, Kafka in and out. Dimensions: latency, per-key state and timers, operational reuse. Placement: micro-batch Spark pays a fixed cost per batch, so it cannot reliably go under about a second; Spark Real-Time Mode removes that cost for Kafka-in, Kafka-out queries with supported stateful operators; Flink was built for per-record processing and has the broadest set of timers and joins. Pick: if the platform is already Spark and the logic fits RTM's supported operators, Spark Real-Time Mode, because it keeps one engine; otherwise Flink. What would change it: stream-stream joins, per-record timers or non-Kafka connectors push toward Flink; a 5-second budget would make plain micro-batch enough. That is about 45 seconds spoken, and every sentence is a claim the interviewer can probe.

::: deeper
> **Interview:** "Why Kafka and not just a database table as a queue?" Model answer: "It depends on volume, fan-out and replay. For a few hundred jobs a minute a table with `SELECT ... FOR UPDATE SKIP LOCKED` is simple, transactional with the business data and needs nothing new. Kafka wins once there are many independent consumers, sustained high throughput, replay for backfills, or ordering per key at scale, because it is built as an append-only partitioned log where reads do not delete anything. The price is another stateful system to run, at-least-once consumers that need idempotent handlers, and a dual-write problem between the database and the topic, which is why I would write the event through an outbox or CDC. If load stayed small I would keep the table."
:::

::: check
?? What are the five steps of a comparison answer?
Pin the requirement, name two to four deciding dimensions, place each option on them with the mechanism behind its position, pick for the requirement, and say what would change the pick.

?? Why is "it depends" alone a weak answer?
It names no dependency and no mechanism. A strong answer says what it depends on, assumes a value for it and shows how the pick moves if the value changes.

?? Name three recurring dimensions for comparing data systems.
Latency and throughput, state and correctness needs, data model (log, queue, table, file), ecosystem fit, operations, cost and team fit; any three with a reason.
:::

::: resources
- Book: Designing Data-Intensive Applications · chapters 10 to 12 (batch processing, stream processing, the future of data systems): the standard source for the trade-offs behind every pair in this section
- Book: Streaming Systems · Akidau et al.: the vocabulary of event time, windows, watermarks and triggers that separates stream engines
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · why Spark chose micro-batch and what it traded away
- Docs: [Kafka documentation: design](https://kafka.apache.org/documentation/#design) · the reasoning behind log-based storage, written by the project
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · the official statement of what RTM supports
:::

## Processing engines and SQL engines

The first pairs interviewers reach for are the processing engines. They look like a list of products but are really a question about *latency model and state*. The three topics here cover streaming engines and execution modes, then SQL engines and single-node engines, then the choice of API inside Spark itself.

### Spark, Flink, Kafka Streams and Beam, and the latency ladder

::: plain
Imagine three kitchens. Spark works in trays: it collects a tray of orders, cooks them together and sends the tray out, which is efficient at scale but means you wait for the tray. Flink has a cook per station who handles each order the moment it arrives. Kafka Streams is a cook built into the restaurant's own counter, with no separate kitchen. Beam is not a kitchen at all; it is a recipe format that several kitchens can follow.
:::

**Spark Structured Streaming** treats a stream as an unbounded table and runs it as a sequence of small batch jobs. Each trigger plans a batch, launches tasks, writes to the checkpoint and commits ([Streaming fundamentals](#ssbasics)). The consequences all follow from that design: the same DataFrame code serves batch, streaming and backfills; throughput is high because overhead amortises over a batch; failure recovery reuses batch retry; and latency has a floor of about 100 ms for the best case, usually seconds ([Real-Time Mode and low-latency streaming](#rtm)).

**Flink** runs a continuous topology of long-running operators and pushes each record through them as it arrives. Fault tolerance uses **barriers**: markers injected into the stream that trigger a consistent snapshot of operator state without stopping the flow, and the snapshot (a checkpoint, or a user-triggered savepoint) is stored durably. Keyed state lives on the heap or in embedded RocksDB, which supports incremental checkpoints. Flink exposes low-level primitives (per-key timers, process functions, broadcast state, many join types) that Spark offers more narrowly. It also has a batch execution mode for bounded inputs, but its home is streaming.

**Kafka Streams** is a Java library, not a cluster ([Kafka Streams, Connect and the ecosystem](#kstreams)). You embed it in a service; copies of the application share an `application.id` and divide the input partitions. State is local RocksDB backed by compacted changelog topics, with optional standby replicas. Exactly-once (`processing.guarantee=exactly_once_v2`) uses Kafka transactions and covers the Kafka-to-Kafka path only. It is the right tool when the logic is a service-sized transformation of topics and no one wants to run a cluster; the DSL reads from and writes to Kafka only, and scale is bounded by partition count.

**Apache Beam** is a programming model and API, not an engine. A pipeline written once runs on a *runner*: Flink, Spark, Google Cloud Dataflow and others. Its value is the model (windows, triggers, watermarks, accumulation modes, the subject of *Streaming Systems*) and portability across runners. Its cost is a lowest-common-denominator API and an extra layer to debug; behaviour and performance depend on the runner. On Google Cloud, Dataflow is the managed Beam runner.

| | Spark | Flink | Kafka Streams | Beam |
|---|---|---|---|---|
| Execution model | Micro-batch loop; Real-Time Mode with long-running tasks | Continuous, record at a time | Continuous inside your JVM app | Depends on the runner |
| Typical latency | Seconds; about 100 ms best case micro-batch; millisecond scale in RTM | Milliseconds | Milliseconds | Runner-dependent |
| State | State store (RocksDB), `transformWithState` | Keyed state on heap or RocksDB, timers, savepoints | RocksDB plus changelog topics | Runner-dependent |
| Inputs and outputs | Many sources and sinks, lakehouse tables | Many connectors | Kafka only (DSL) | Many I/O connectors |
| Batch and stream reuse | Same API and engine | Same API family, separate execution modes | Streaming only | One model, many runners |
| Operations | A cluster (YARN, Kubernetes) | A cluster, more engine-specific knowledge | None beyond your service | The runner's cluster or service |
| Sweet spot | Lakehouse ETL, unified batch and streaming, ML features | Complex low-latency event processing | Kafka-to-Kafka microservices | Portability, Dataflow users |

**Micro-batch, Real-Time Mode and continuous processing** are three answers to one question: how long does a record wait? They sit on a ladder.

[[fig:compare_ladder]]

Micro-batch pays a fixed per-batch cost (offset log, planning, task launch, state commit, commit log), so shrinking the trigger does not help below the overhead. **Real-Time Mode (RTM)** keeps the micro-batch commit protocol but makes each batch long: one task per Kafka partition stays alive and pushes records through the operators as they arrive, and the trigger duration becomes a checkpoint interval. **Continuous processing** (experimental since Spark 2.3) also used long-running tasks, reached about one millisecond, but supports only map-like operations and gives at-least-once delivery, so new low-latency work should use RTM. The choice rule from [Real-Time Mode and low-latency streaming](#rtm): throughput, any sink and `foreachBatch` mean micro-batch; sub-second Kafka-to-Kafka means RTM; rich timers, stream-stream joins and many connectors at very low latency mean Flink; a lightweight embedded Kafka job means Kafka Streams.

> **Pitfall:** Choosing the engine from latency alone. Many "real-time" requirements are satisfied by a one-minute micro-batch into a table. Ask what a person or downstream system does with the answer and how stale it may be before paying for per-record processing.

::: deeper
**Why the engines differ at the checkpoint.** Spark's consistent cut is the batch boundary: offsets, state and sink commit line up there for free, which is why micro-batch recovery is simple ([Checkpointing, fault tolerance and exactly-once](#ft)). A continuous engine has no natural boundary, so Flink injects barriers and each operator snapshots when the barrier passes (the Chandy-Lamport idea applied to a dataflow); continuous processing in Spark used epoch markers with an `EpochCoordinator` on the driver. RTM avoids a new protocol by keeping the long batch as the boundary, which is also why a failed RTM batch can leave records already written to the sink: processing is exactly-once with respect to state, and the Kafka sink is at-least-once unless writes are idempotent.

**What RTM does not yet cover.** As documented for Spark 4.3, RTM reads only from Kafka, writes to Kafka, `foreach`, console and memory sinks, rejects `foreachBatch` and every other sink, supports only update output mode, does not run Adaptive Query Execution, and needs a dedicated cluster for one query because tasks hold their slots for the whole batch. These limits are the honest reason Flink still wins some comparisons.

> **Interview:** "We already run Spark for the lakehouse. A new use case needs 300 ms fraud scoring from Kafka. Do we adopt Flink?" Model answer: "The deciding dimensions are the latency floor, the operators needed and the cost of a second engine. Plain micro-batch cannot reliably hit 300 ms, so I would check whether the logic fits Real-Time Mode: Kafka in and out, update-mode aggregation or per-key `transformWithState`. If it does, I would pilot RTM on a dedicated cluster because it keeps one API, one deployment and one skill set. If the scoring needs stream-stream joins, per-record timers or non-Kafka connectors, Flink is justified despite the second platform to run. In both cases the Kafka sink is at-least-once, so the consumer must dedupe on a transaction id. I would decide with a benchmark on the real job, not on vendor charts."
:::

::: check
?? Why can a 10 ms micro-batch trigger not deliver 10 ms latency?
Each batch carries a fixed overhead (offset log, planning, task launch, state and commit writes) larger than the interval, so batches queue and latency grows.

?? What does Real-Time Mode change, and what does it keep?
It keeps the micro-batch offset and commit protocol but runs long-lived tasks that push each record through immediately; the trigger becomes a checkpoint interval, not a latency target.

?? When would you choose Kafka Streams over Spark?
When the job is a Kafka-to-Kafka transformation embedded in a service, no cluster is wanted, and scale up to the partition count is enough.
:::

::: resources
- Docs: [Real-Time Mode](https://spark.apache.org/docs/latest/streaming/real-time-mode.html) · supported sources, sinks and operators, and the latency comparison
- Docs: [Kafka Streams documentation](https://kafka.apache.org/43/streams/) · architecture, state, exactly-once
- Docs: [Apache Flink documentation](https://nightlies.apache.org/flink/flink-docs-stable/) · checkpoints, state backends, timers
- Docs: [Apache Beam programming guide](https://beam.apache.org/documentation/programming-guide/) · the model and runners
- Paper: [Lightweight Asynchronous Snapshots for Distributed Dataflows](https://arxiv.org/abs/1506.08603) · the barrier snapshot algorithm behind Flink checkpoints
- Blog: [Breaking the microbatch barrier](https://www.databricks.com/blog/breaking-microbatch-barrier-architecture-apache-spark-real-time-mode) · RTM architecture from the vendor; treat comparisons as vendor claims
:::

### Spark, Trino and DuckDB for SQL, and DataFrame, SQL or RDD

::: plain
Moving house needs a removal lorry, a van or a cargo train, and nobody argues about which vehicle is "best". A lorry (a single-node engine such as DuckDB) is quick and cheap when everything fits in it. A fleet of vans doing a short sprint (Trino) suits many small, fast trips between places. A freight train (Spark) is slower to start but carries enormous loads and keeps going if a wagon breaks.
:::

**Spark SQL** plans a query with Catalyst, runs it as stages of tasks over shuffles and writes intermediate data to local disk, so a stage that fails is retried without restarting the whole job ([Catalyst optimizer and query planning](#catalyst), [Spark SQL language and catalogs](#sql)). It spills to disk when memory runs out, scales to very large joins and sorts, and the same engine runs Python, Scala, ML and streaming code. The price is start-up time (a driver, executors, a scheduler), so a query that Trino answers in a second can take several seconds on Spark.

**Trino** (and its relative Presto, from which it forked) is a distributed SQL engine built for interactive queries. Coordinator and workers run a long-lived service, so there is no per-query start-up, and operators exchange data in a pipelined, in-memory way. Connectors let one query join a Hive or Iceberg table, a relational database and Kafka (federation). Historically a failing worker failed the query, and memory limits per query were the main constraint, which makes Trino a poor fit for multi-hour ETL; recent Trino releases offer an optional fault-tolerant execution mode that spools intermediate data to an exchange store, which narrows but does not remove the gap. Trino has no ML or UDF-heavy Python story comparable with Spark.

**DuckDB and Polars** run inside one process on one machine. DuckDB is an embedded analytical SQL engine with vectorised, columnar execution; it reads Parquet directly and can spill to disk. Polars is a DataFrame library with a lazy query optimiser and a multi-threaded engine. There is no network, no serialisation between nodes and no scheduler, so for data that fits on one large machine they are often faster and always simpler than Spark. Pandas has the same shape but typically needs the data in memory and runs single-threaded, so it hits limits earlier. The limit is the machine: no scale-out, and a failed process restarts from the beginning.

**Managed warehouses** such as BigQuery on Google Cloud (or Snowflake elsewhere) take the cluster away entirely: you pay per query or per compute credit and give up control over execution, custom code and open file formats. They win when the team is small and the work is SQL; Spark wins when transformations are code, when ML is in the pipeline or when data must stay in open formats on your own storage.

| | Spark SQL | Trino | DuckDB / Polars | Managed warehouse |
|---|---|---|---|---|
| Scale | Very large, scale-out | Large, scale-out, memory-bound | One machine | Managed, elastic |
| Start-up latency | Seconds (executors) | Sub-second (resident service) | Milliseconds (in-process) | Low |
| Failure model | Task and stage retry, lineage | Query restarts (optional fault-tolerant mode) | Process restarts | Provider's problem |
| Strongest at | Heavy ETL, ML, code, streaming | Interactive and federated SQL | Local analytics, tests, small to medium data | SQL with no operations |
| You operate | A platform or cluster | A cluster | Nothing | Nothing, but you pay by usage |

**The decision rule.** Start from where the data and the work are. If it fits on one machine and the job is a batch, use the single-node engine; it removes cost and complexity. If humans run ad-hoc SQL across many sources and need answers in seconds, Trino. If the job is a long, shuffle-heavy transformation, feeds machine learning or must tolerate failure over hours, Spark. In practice a lakehouse uses several: Spark writes Iceberg or Delta tables, Trino or a warehouse serves dashboards, and DuckDB serves tests and laptops.

**DataFrame, SQL or RDD inside Spark.** This is a smaller comparison with a crisp answer. DataFrame code and SQL text compile to the same logical plan, pass through the same Catalyst rules and run on the same Tungsten execution, so performance is equal and the choice is about readability and testing: SQL for set-based logic that analysts also read, DataFrame code for programmatic composition and unit tests ([DataFrame API essentials](#df)). An **RDD** bypasses the optimiser: Spark sees an opaque function over Python or JVM objects, so it cannot prune columns, push filters or choose join strategies, and PySpark RDD lambdas run in Python workers with serialisation on every record ([RDDs, lineage and the core abstractions](#rdd)). RDDs are for the rare cases that need a custom partitioner, unstructured data or low-level control; otherwise stay in DataFrames. Typed `Dataset` exists only in Scala and Java.

> **Pitfall:** "We have 200 GB, so we need Spark" is not a reason. A modern single node reads 200 GB of Parquet with column pruning, touching a fraction of it. Ask how much of the data the query actually reads, how often it runs and how much growth is expected.

::: deeper
**Why the failure model matters more than the benchmark.** A pipelined MPP engine keeps intermediate results in memory and streams them between stages, which is fast but ties a query to every worker staying alive. Spark materialises shuffle output as files, which costs I/O but lets a lost task be recomputed from its map outputs or lineage. This is the same trade as in [Shuffle internals](#shuffle) seen from the comparison side: speed against restartability.

> **Interview:** "Why would you not just use DuckDB for our nightly 300 GB aggregation?" Model answer: "If the data lives in Parquet with partition and column pruning, and the query reads, say, 30 GB, one big machine with DuckDB is very likely faster and cheaper than a cluster, and I would test it first. I would choose Spark if the job joins several large tables whose shuffle does not fit in one node's memory and disk, if it must complete despite node loss, if the code includes Python UDFs or ML, or if many pipelines share the platform. The deciding facts are the bytes the query reads, the shuffle size and the failure tolerance, so I would measure those before choosing."
:::

::: check
?? Why does Trino often answer a short query faster than Spark?
Trino is a resident service with pipelined in-memory exchange, so there is no per-query driver and executor start-up; Spark launches a scheduler and executors for each application.

?? Why is a Spark job on DataFrame code no faster than the same job in SQL?
Both compile to the same Catalyst logical plan and the same physical execution, so the choice is about readability and testing.

?? Name two reasons to pick Spark over DuckDB despite DuckDB's speed.
Data and shuffles larger than one machine, and the need to survive node loss or to run Python, ML and streaming code in the same engine; shared multi-team platform is a third.
:::

::: resources
- Docs: [DuckDB documentation](https://duckdb.org/docs/) · out-of-memory processing, Parquet and the in-process model
- Docs: [Trino documentation: fault-tolerant execution](https://trino.io/docs/current/admin/fault-tolerant-execution.html) · how Trino spools intermediate data to survive failures
- Docs: [Spark SQL, DataFrames and Datasets guide](https://spark.apache.org/docs/latest/sql-programming-guide.html) · one engine behind SQL and DataFrame code
- Paper: [Spark SQL: Relational Data Processing in Spark](https://people.csail.mit.edu/matei/papers/2015/sigmod_spark_sql.pdf) · Catalyst and the DataFrame API
- Docs: [Polars user guide](https://docs.pola.rs/) · lazy evaluation and the query optimiser
:::

### Kafka, Pulsar, RabbitMQ and Redpanda

::: plain
A newspaper archive keeps every issue on a shelf. Anyone can walk in, start at last Tuesday and read forward at their own pace; the archive never throws an issue away because someone read it. A post office counter works differently: letters are handed to a person and once delivered they are gone. Kafka is the archive, RabbitMQ is the post office, and Pulsar and Redpanda are different buildings for the archive idea.
:::

The first split is the **data model**, and it decides most of the comparison.

- **A log** (Kafka, Pulsar, Redpanda, RabbitMQ Streams) appends records to ordered, partitioned storage. Consumers track their own position, so many independent consumers read the same data, replay from any offset inside retention, and read in order per partition ([Kafka architecture fundamentals](#kbasics)).
- **A queue** (classic RabbitMQ queues) holds messages until a consumer acknowledges them, then removes them. It excels at routing, per-message acknowledgement, priorities, redelivery and work distribution to competing workers, but old messages are gone and fan-out means one queue per consumer.

**Kafka** stores each partition as segment files on broker disks, replicates them across brokers with an in-sync replica set, and since 4.0 uses KRaft controllers instead of ZooKeeper ([Kafka release history](#kver)). Throughput comes from sequential appends, batching, compression and the page cache. Its ecosystem is the widest: Connect, Schema Registry, Kafka Streams, Spark and Flink connectors ([Kafka Streams, Connect and the ecosystem](#kstreams)). Costs: brokers hold both compute and storage, so scaling storage means scaling brokers (tiered storage, KIP-405, offloads old segments to remote storage); partition counts are hard to reduce; and per-message acknowledgement is not the native model, although share groups (KIP-932) add queue-like consumption.

**Apache Pulsar** separates **serving from storage**: stateless brokers handle clients, while Apache BookKeeper nodes (bookies) store data in ledgers. Topics are split into segments spread across bookies, so adding storage does not require moving partition data between brokers and brokers can be added or replaced quickly. Pulsar has built-in multi-tenancy (tenants and namespaces), geo-replication and subscription types that give both stream semantics (exclusive, failover) and queue semantics (shared, key-shared). The cost is two systems to run (brokers and bookies, plus a metadata store) and a smaller connector and skills ecosystem than Kafka.

**Redpanda** implements the Kafka protocol in C++ as a single binary with its own Raft-based replication and no JVM. Existing Kafka clients work unchanged, and the pitch is simpler operations and lower tail latency per node. Costs to weigh: it is a different codebase, so edge-case behaviour and tooling can differ from Apache Kafka, features follow the Kafka protocol with some lag, and its licence is not Apache 2.0, so check it against company policy. Kafka Streams and Connect work against it as Kafka-compatible clients, but you should verify transactions and the specific features you rely on.

**RabbitMQ** implements AMQP 0-9-1 and other protocols with exchanges, bindings and queues. Producers publish to an exchange (direct, topic, fanout or headers), which routes to queues; consumers acknowledge each message and unacknowledged messages are redelivered. It is excellent for task queues, request routing and moderate volumes. It also offers a **stream** queue type, a replicated append-only log with non-destructive reads, which narrows the replay gap but with a much smaller ecosystem for stream processing.

| | Kafka | Pulsar | Redpanda | RabbitMQ |
|---|---|---|---|---|
| Core model | Partitioned replicated log | Log in BookKeeper, stateless brokers | Kafka-protocol log, Raft, one binary | Exchanges and queues (plus streams) |
| Replay | Yes, within retention | Yes (cursor reset, retention) | Yes | Not for classic queues; yes for streams |
| Ordering | Per partition | Per partition or per key (key-shared) | Per partition | Per queue, weakened by competing consumers and redelivery |
| Per-message routing and ack | Limited (offset commits; share groups) | Yes (shared subscriptions) | As Kafka | Native |
| Stream processing ecosystem | Largest (Streams, Spark, Flink, Connect) | Connectors and Flink or Spark | Kafka's, via compatibility | Small |
| Operations | Brokers, KRaft controllers | Brokers, bookies, metadata store | One binary per node | Single node or clustered nodes |

Managed cloud logs such as Kinesis or Google Pub/Sub are the same idea with the cluster hidden: Pub/Sub on Google Cloud uses per-message acknowledgement and optional ordering keys, trading control and raw throughput for no operations.

**The decision rule.** Need many consumers, replay, high throughput and a stream-processing ecosystem: Kafka (or a Kafka-compatible service). Need competing workers, flexible routing, priorities or per-message retry at moderate volume: RabbitMQ. Need multi-tenancy, geo-replication and independent storage scaling, and the team accepts a second system: Pulsar. Want Kafka's API with simpler operation and the licence is acceptable: Redpanda.

> **Pitfall:** Quoting "ordering" as a plus without its scope. Kafka orders per partition, not per topic; RabbitMQ orders per queue until a consumer rejects or several consumers compete. Say the scope every time.

> **Tip:** The log-versus-queue split is the fastest answer to "Kafka or RabbitMQ?": ask whether more than one team will read the same events or replay them. If yes, log; if each message is one unit of work for one worker, queue.

::: deeper
> **Interview:** "Why Kafka and not RabbitMQ for order events?" Model answer: "Several teams consume the same order events (billing, search, analytics), and new consumers must backfill from history. That is a log use case: Kafka retains events, each consumer group tracks its own offset, and order is preserved per order id by keying on it. RabbitMQ would need a queue per consumer and would lose messages after acknowledgement unless I used streams. If the requirement were a pool of workers sending emails with retries, priorities and dead-letter handling, RabbitMQ is the simpler fit. The price of Kafka is a stateful cluster to operate and idempotent consumers, because delivery is at-least-once."
:::

::: check
?? What is the key difference between a log and a queue for consumers?
In a log, consumers keep their own offset and data stays until retention expires, so many readers can replay; in a queue, an acknowledged message is removed, so reading consumes it.

?? What does Pulsar separate that Kafka couples?
Serving (stateless brokers) from storage (BookKeeper bookies); in Kafka a broker both serves and stores the partitions it leads.

?? Why can Kafka not scale a consumer group past its partition count?
Each partition is read by one consumer in a group at a time, so extra consumers sit idle; a RabbitMQ queue has no such limit.
:::

::: resources
- Docs: [Apache Kafka documentation](https://kafka.apache.org/documentation/) · design, replication, KRaft
- Docs: [Apache Pulsar concepts and architecture](https://pulsar.apache.org/docs/next/concepts-architecture-overview/) · brokers, bookies and subscriptions
- Docs: [RabbitMQ tutorials and concepts](https://www.rabbitmq.com/tutorials) · exchanges, queues and acknowledgements
- Docs: [Redpanda documentation](https://docs.redpanda.com/) · Kafka API compatibility and architecture
- Spec: [KIP-932: Queues for Kafka](https://cwiki.apache.org/confluence/display/KAFKA/KIP-932%3A+Queues+for+Kafka) · share groups for queue-style consumption
- Spec: [KIP-405: Kafka tiered storage](https://cwiki.apache.org/confluence/display/KAFKA/KIP-405%3A+Kafka+Tiered+Storage) · remote storage for old segments
:::

## Storage and platform

The last pairs concern what sits under the engines: the file and table formats that hold the data, the cluster manager that runs the jobs and the pipeline style that moves data in. They are compared on layout and operations rather than speed, because the differences show up in maintenance and failure more than in benchmarks.

### File formats and table formats

::: plain
A file format is how a book is printed: columns of a ledger together on one page (Parquet, ORC) or one letter per envelope (Avro). A table format is the library catalogue on top: it records which books are on which shelf and which edition is current, so two readers never see a half-shelved delivery. You choose the printing for how the data is read, and the catalogue for how it is changed.
:::

**File formats.** **Parquet** and **ORC** are columnar: the values of one column are stored together, compressed with dictionary and run-length encoding, and carry min/max statistics per row group or stripe so scans can skip data ([Data sources, file formats and layout](#io)). **Avro** is row-oriented: each record is stored whole, the schema travels with the file, and well-defined evolution rules (add a field with a default) make it the usual format for Kafka payloads and write-heavy landing zones, normally with a schema registry. **JSON and CSV** are text, human-readable, large, slow to parse and carry no types or statistics, so they suit interchange and debugging only.

| | Parquet | ORC | Avro | JSON / CSV |
|---|---|---|---|---|
| Layout | Columnar: row groups, column chunks, pages | Columnar: stripes | Row, blocks with a sync marker | Row, text |
| Skipping | Footer min/max, dictionary, optional bloom filters | Built-in indexes and bloom filters | None | None |
| Schema | In the footer; matched by name | In the file | In the file header; rich evolution rules | None (inferred) |
| Best for | General analytics; widest engine support | Hive-centred estates | Messaging, row-at-a-time writes | Interchange, debugging |
| Spark default | Yes (snappy codec) | Supported | Supported (external module `spark-avro`) | Supported |

Parquet versus ORC is a close call that rarely decides on speed. Parquet has the widest support across Spark, Trino, DuckDB, Polars and the table formats, so it is the default answer. ORC is first-class in the Hive world and carries its own indexes. The honest answer to "which is faster" is "depends on the engine and the query; I pick the one my engines and table format support best".

**Table formats.** Delta Lake, Apache Iceberg and Apache Hudi each add an ACID, versioned table on top of Parquet files by keeping metadata about which files make up each version ([Storage and table-format optimization](#storageopt); the lakehouse concepts are in the [Data Engineering course](index.html#lakehouse)).

[[fig:compare_stack]]

| | Delta Lake | Apache Iceberg | Apache Hudi |
|---|---|---|---|
| Version list | `_delta_log/` JSON commits plus Parquet checkpoints | Metadata file, manifest list, manifests | `.hoodie` timeline of instants |
| Atomic commit | Create the next numbered file (put-if-absent) | Swap the catalog pointer to a new metadata file | Complete an instant |
| Partitioning | Directory partitions, clustering | Hidden partitioning with transforms; partition evolution | Directory partitions, file groups |
| Row-level changes | Copy-on-write; deletion vectors | Copy-on-write; position and equality delete files | Copy-on-write or merge-on-read tables with log files |
| Strength | Tight Spark integration | Engine-neutral, catalog-driven, evolution | Record-level upserts, incremental pulls |
| Pick when | Spark-centred stack, or Databricks | Many engines share the tables, evolving layout | Heavy upserts and change feeds |

The deciding questions are **who else reads the table** (Iceberg's catalog-based commit is designed for several engines to write and read, which is why the REST catalog matters), **how the table changes** (mostly appends, frequent small updates or a stream of upserts) and **what the platform already uses**. All three need maintenance: compaction, snapshot expiry and file cleanup, or the metadata they keep to make planning cheap becomes the problem ([Small files and output layout](#smallfiles)).

> **Pitfall:** A table format does not fix a bad layout. Poor partitioning or thousands of tiny files are just as slow in Delta or Iceberg as in plain Parquet; the format only makes them describable.

::: deeper
> **Interview:** "Why Iceberg and not Delta?" Model answer: "I would ask which engines write and read. If Spark and Trino and Flink all share tables, Iceberg's catalog-based atomic commit, hidden partitioning and partition evolution make it the neutral choice, and a REST catalog lets engines stay decoupled. If the stack is Spark on Databricks, Delta's integration and tooling win and the extra neutrality is unused. Either way I still need compaction and snapshot expiry. Hudi is my pick only when the workload is mostly record-level upserts with incremental consumers, since that is what it was designed for. I would also check that the catalog and every engine's version support the features I rely on, because support differs by engine."
:::

::: check
?? Why is Avro the usual format for Kafka messages and Parquet for the lake?
Avro is row-oriented with a compact schema and clear evolution rules, ideal for writing and sending whole records; Parquet is columnar with statistics, ideal for scanning a few columns.

?? What does a table format add on top of Parquet files?
A transactional metadata layer: versions, atomic commits, schema and partition information, statistics and row-level changes, so readers see consistent snapshots.

?? Which question decides Iceberg versus Delta first?
Which engines must read and write the table; many engines favour Iceberg, a Spark and Databricks estate favours Delta.
:::

::: resources
- Docs: [Parquet file format](https://parquet.apache.org/docs/file-format/) · row groups, pages and statistics
- Docs: [Apache ORC specification](https://orc.apache.org/specification/) · stripes, indexes and bloom filters
- Docs: [Apache Avro specification](https://avro.apache.org/docs/current/specification/) · schemas and resolution rules
- Docs: [Apache Iceberg table spec](https://iceberg.apache.org/spec/) · metadata tree and commit protocol
- Docs: [Delta Lake protocol](https://github.com/delta-io/delta/blob/master/PROTOCOL.md) · the transaction log specification
- Docs: [Apache Hudi documentation](https://hudi.apache.org/docs/overview) · table types, timeline and indexes
:::

### YARN or Kubernetes, and ETL, ELT and CDC

::: plain
Renting a flat in a managed block (YARN) means the building already has lifts, caretakers and rules for who gets which floor, but you live by the block's rules. Building on shared land with a standard kit (Kubernetes) means you bring your own walls in a container and can put anything on the plot, but you assemble the services yourself. Pipeline style is a separate choice: clean the groceries before they enter the house (ETL), put everything in the pantry and cook when needed (ELT), or have a courier report every change in the shop as it happens (CDC).
:::

**YARN versus Kubernetes.** YARN is the Hadoop resource manager: a ResourceManager grants containers, NodeManagers start and police them, and an ApplicationMaster negotiates for each application ([Deployment and cluster managers](#deploy)). It is mature for batch, has hierarchical queues with capacity or fair scheduling, can run an external shuffle service per node (a NodeManager auxiliary service, which must be configured) so dynamic allocation is supported, and sits next to HDFS for data locality. Its weakness is the shared environment: Python and library dependencies must be shipped or installed per cluster, and it serves little beyond the Hadoop family. On **Kubernetes** the driver creates executor pods through the API server; each application brings its own container image, so dependency drift disappears; the cluster is shared with services and other workloads; and quotas, namespaces and priority classes provide isolation. The costs: no external shuffle service, so dynamic allocation needs shuffle tracking or a remote shuffle service; default pod scheduling is not batch-aware (Volcano or YuniKorn add gang scheduling); pods stuck in `Pending` are silent; and spot nodes need decommissioning configured.

| | YARN | Kubernetes |
|---|---|---|
| Fits | Existing Hadoop estates with HDFS | Shared container platforms, mixed workloads |
| Dependencies | Shipped per job or installed on nodes | Container image per job |
| Multi-tenancy | Hierarchical queues (capacity, fair) | Namespaces, quotas, priority classes |
| Dynamic allocation | External shuffle service | Shuffle tracking or remote shuffle service; decommissioning |
| Submitting | `spark-submit --master yarn` | `spark-submit` to the API server, or an operator with `SparkApplication` |
| Typical pain | Container killed for memory, old Python | Pods `Pending`, `OOMKilled` (exit 137), no shuffle service |

Serverless Spark (for example Google Cloud's managed Spark offerings) removes the cluster decision: you submit a job and pay for what it uses, with less control over tuning, networking and versions. The decision rule: follow the estate. A large HDFS-based Hadoop platform stays on YARN unless there is a reason to move; a company standardising on containers uses Kubernetes; a small team with bursty jobs and no platform engineers uses the managed option. Migration from YARN to Kubernetes is usually driven by image-based reproducibility and platform consolidation, not performance.

**ETL, ELT and CDC.** In **ETL** data is transformed before it reaches its destination, usually on an external engine such as Spark, so only clean, modelled data lands in the serving store. In **ELT** raw data is loaded first and transformed inside the destination with SQL, which keeps history and lets models be rebuilt cheaply; it fits warehouses and lakehouses where storage and compute are cheap and separable. With open table formats the line blurs: Spark landing raw Iceberg tables and then transforming them in layers is ELT done on a lakehouse. **CDC** (change data capture) is a way of *extracting*, not a third philosophy: it reads a database's transaction log and emits each insert, update and delete as an event, typically through Debezium on Kafka Connect, so downstream tables follow the source with seconds of delay and without querying production tables ([Kafka Streams, Connect and the ecosystem](#kstreams)). Batch extracts re-read tables on a schedule, miss intermediate changes and put load on the source; CDC costs a connector to operate and an upsert path (`MERGE`) on the target.

**Orchestrators.** Airflow models work as DAGs of tasks with a scheduler, is the most widely deployed and has the largest operator library. Dagster models data assets and their dependencies, so lineage, freshness and typed inputs are first-class. Cloud-native orchestrators remove the scheduler operation at the cost of portability. Choose by what the team reasons about: tasks and schedules (Airflow) or datasets and their freshness (Dagster); orchestration in detail is in the [Data Engineering course](index.html#design).

> **Pitfall:** Treating ETL versus ELT as a tool choice. It is a question of *where the transformation runs and whether raw data is kept*. Interviewers want the consequence: ELT keeps raw history for reprocessing; ETL reduces what is stored and can protect sensitive fields before landing.

::: deeper
**Why Spark on Kubernetes needs a shuffle story.** On YARN the NodeManager's shuffle service outlives executors, so removing an idle executor does not lose its map output. Kubernetes has no such per-node service, so Spark either keeps executors alive while their shuffle data may be needed (shuffle tracking, `spark.dynamicAllocation.shuffleTracking.enabled`) or migrates blocks on shutdown (`spark.decommission.enabled`), or moves shuffle off the node. This is the main technical cost to name when comparing the two.

> **Interview:** "We are on YARN. Should we move Spark to Kubernetes?" Model answer: "Not for speed; the engine is the same. The reasons would be dependency isolation through images, a single platform for services and data jobs, and elasticity. The costs are the missing external shuffle service, so I would need shuffle tracking or a remote shuffle service, batch-aware scheduling, and rebuilding queue-based tenancy with namespaces and quotas. If our estate is HDFS-based with stable queues and few dependency problems, I would stay on YARN and move when the Hadoop platform is retired. I would pilot one shuffle-heavy job on Kubernetes first and compare failure behaviour, not just runtime."
:::

::: check
?? Name two things Kubernetes gives Spark that YARN does not, and one cost.
Image-based dependencies and a shared platform with other workloads; the cost is no external shuffle service, so dynamic allocation needs shuffle tracking, decommissioning or a remote shuffle service.

?? What does CDC change compared with a nightly batch extract?
It reads the database log, so every change arrives within seconds including intermediate updates and deletes, without querying production tables, at the price of running a connector and merging changes downstream.

?? ETL or ELT when raw history must be kept for reprocessing?
ELT: load raw data first and transform inside the lakehouse or warehouse, so models can be rebuilt from the raw layer.
:::

::: resources
- Docs: [Running Spark on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · the YARN model and settings
- Docs: [Running Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · pods, templates, dynamic allocation
- Docs: [Debezium documentation](https://debezium.io/documentation/) · log-based CDC connectors
- Docs: [Airflow concepts](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/index.html) · DAGs and tasks
- Docs: [Dagster concepts: software-defined assets](https://docs.dagster.io/getting-started/concepts) · asset-centred orchestration
- Docs: [Apache YuniKorn](https://yunikorn.apache.org/) · batch scheduling for Spark on Kubernetes
:::

## Wrap-up

### Cheat sheet

| Pair | The one-line answer |
|---|---|
| Any comparison | Requirement, two to four dimensions, placement with mechanism, pick, what would change it |
| Spark vs Flink | Micro-batch and unified batch against record-at-a-time and richer timers; RTM narrows the gap for Kafka-in, Kafka-out |
| Spark vs Kafka Streams | Cluster and many sources against a library, Kafka only, scale up to partition count |
| Beam | A model and API; behaviour depends on the runner |
| Micro-batch, RTM, continuous | Seconds and any sink; sub-second Kafka path; experimental, map-like, at-least-once |
| Spark vs Trino | Restartable heavy ETL and ML against interactive, federated SQL |
| Spark vs DuckDB / Polars | One machine, no overhead, against scale-out and node-loss tolerance |
| DataFrame vs SQL vs RDD | DataFrame and SQL share one plan; RDD skips the optimiser |
| Kafka vs RabbitMQ | Replayable log for many readers against a queue that deletes on ack and routes |
| Kafka vs Pulsar | Coupled brokers and storage against stateless brokers plus BookKeeper |
| Redpanda | Kafka API in one C++ binary; verify features and licence |
| Parquet vs ORC vs Avro | Columnar default; columnar in Hive; row format for messages |
| Iceberg vs Delta vs Hudi | Engine neutrality; Spark integration; record-level upserts |
| YARN vs Kubernetes | Hadoop estate and shuffle service against images, shared platform and shuffle tracking |
| ETL vs ELT vs CDC | Transform before load; load raw then transform; capture the database log |
| Airflow vs Dagster | Tasks and schedules against assets and freshness |

### Practice

::: try
**1. Rehearse the method.** Answer aloud in 60 seconds: "Why would you use Kafka Streams instead of Spark for an enrichment service?" Use the five steps and say what would change your pick.
:::

?? A solution to 1
Requirement: stateless-to-lightly-stateful enrichment, Kafka in and out, deployed as a service by a team without a data platform. Dimensions: operations, latency, scale. Kafka Streams is a library, so no cluster, millisecond latency and exactly-once within Kafka; Spark adds a cluster and an engine for a job that needs neither. Pick Kafka Streams. It would change if the job reads files or tables, needs lakehouse sinks, joins very large state beyond what partitions allow, or the team already runs Spark with Real-Time Mode.

::: try
**2. Pick a table format.** A company has Spark batch, Trino dashboards and a Flink job that all need the same orders table, updated hourly with late corrections. Choose and justify in four sentences, including maintenance.
:::

?? A solution to 2
Iceberg, because several engines write and read the table and its catalog-based atomic commit and hidden partitioning avoid coupling to one engine; corrections use `MERGE` with merge-on-read or copy-on-write depending on how many files each correction touches. Maintenance is required either way: scheduled compaction, snapshot expiry and orphan file cleanup. I would change the choice to Delta if the platform were Spark and Databricks only.

::: try
**3. Defend a size decision.** A teammate wants a 40-node Spark cluster for a nightly job that reads 40 GB of Parquet and joins it to a 5 GB table. What do you measure before agreeing?
:::

?? An answer to 3
Measure the bytes actually read after pruning, the shuffle size, and the runtime of the same query on one large machine with DuckDB or Polars. If the working set and shuffle fit one node and an hour-long rerun after failure is acceptable, a single machine is cheaper and simpler. Otherwise, run on Spark with a modest cluster and AQE. Also ask about growth, concurrency with other jobs and whether Python or ML steps follow.

::: try
**4. Production decision.** An interviewer asks: "Our fraud model must score card transactions in under 500 ms; we run Spark and Kafka. What do you recommend, and what do you check first?"
:::

?? A solution to 4
Recommend testing Spark Real-Time Mode first if the pipeline is Kafka to Kafka with supported operators, because it avoids a second engine, with a dedicated cluster sized in task slots per Kafka partition. Check the operator list against the documented allowlist, the batch duration (checkpoint interval) and whether the sink side can dedupe, since the Kafka sink is at-least-once. If the logic needs stream-stream joins, per-record timers or non-Kafka connectors, propose Flink and state the cost of running it. Validate with a p99 latency test on real traffic.

### What comes next

The next section, [Know the interview loop](#loops), moves from content to process: how the rounds are structured, what each round scores and how to prepare for each. Use this section's method there, because every design and tooling round contains at least one "why this and not that?" moment.
