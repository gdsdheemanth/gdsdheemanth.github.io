This section is for engineers who can already run Kafka as a producer-and-consumer pipe and now need to explain what surrounds the brokers: how data enters and leaves Kafka, how its format is controlled, and which engine processes it. It assumes [Kafka basics](#kbasics), [producers](#kprod), [consumers and groups](#kcons) and [transactions and exactly-once](#ktxn), and it refers to Spark Structured Streaming ([streaming basics](#ssbasics), [stateful processing](#stateful), [the state store](#statestore)) for the comparison at the end.

**What you will be able to do afterwards**

- Describe Kafka Connect (workers, connectors, tasks, converters, transforms, offsets, error handling) and trace a Debezium change from a database log to a topic, including snapshot, ordering and what a delete looks like.
- Explain the Schema Registry wire format, name the compatibility modes and decide whether a given schema change is safe and who must be upgraded first.
- Explain Kafka Streams as a library: streams versus tables, tasks and partitions, state stores with changelog topics and standby replicas, repartition topics, windows with grace, and what exactly-once means inside it.
- Say when to pick Kafka Streams, ksqlDB, Apache Flink or Spark Structured Streaming, with reasons tied to deployment, state, latency and delivery guarantees.

**The mental model.** The broker only stores and serves logs. Everything else is a client of that log. **Connect** is a managed set of clients that copy data between Kafka and other systems. **Schema Registry** is a small service that gives every message a versioned contract. **Kafka Streams** is a client library that turns a consumer, a producer and a local database into a processing application whose state is itself a Kafka topic. **ksqlDB** puts SQL on top of Kafka Streams. **Flink** and **Spark** are separate clusters that read Kafka as one of many sources. The same idea repeats in all of them: progress and state live in a log, so a crashed worker is replaced by replaying that log.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Moving data in and out, under a contract

A broker with no data in it is useless, and data with no agreed shape is a liability. The first two topics cover the two pieces that solve this. Kafka Connect, with Debezium as its best-known source, moves rows between databases and topics without application code. Schema Registry then makes sure that the bytes in those topics keep meaning the same thing as producers and consumers are deployed independently.

Both pieces are infrastructure that a data platform team runs once and many teams use. In interviews they appear as design questions ("how do you get the orders table into Kafka without dual writes?", "how do you change a field without breaking consumers?"), so the topics stress mechanism and failure behaviour over configuration lists.

### Kafka Connect and Debezium change data capture

::: plain
Think of a shipping depot with standard loading docks. Connect is the depot: you do not drive your own truck to every warehouse, you tell the depot "collect from this warehouse, deliver to that one" and it assigns drivers, remembers where each one stopped and sends someone else if a driver is sick. Debezium is a driver who reads the warehouse's own ledger of changes instead of counting the shelves again each morning.
:::

[[fig:kstreams_connect]]

**What Connect is.** Kafka Connect is a runtime shipped with Kafka for running **connectors**. A **source connector** reads an external system and writes records to topics. A **sink connector** reads topics and writes to an external system. You configure a connector with a JSON document sent to the Connect REST API; you write no code. A connector is split into **tasks** (`tasks.max` is the upper limit), and tasks run inside **workers**, which are plain JVM processes. In **distributed mode** several workers share the same `group.id`, and connectors and tasks are balanced across them. If a worker dies, its tasks are reassigned. **Standalone mode** is a single process for development.

**Where the state lives.** A distributed cluster has no database of its own. It stores connector configurations in `config.storage.topic`, source offsets in `offset.storage.topic` and statuses in `status.storage.topic`. All three are compacted topics (see [storage and retention](#kstorage)). A source offset is whatever the connector needs to resume, for example a binlog file and position. A sink connector does not use this: it commits ordinary consumer offsets for the group `connect-<connector name>`.

**Converters and transforms.** A **converter** translates between Connect's internal data model and the bytes in Kafka. Configured by `key.converter` and `value.converter`, typical choices are `JsonConverter`, `StringConverter` and, with Schema Registry, the Avro, Protobuf and JSON Schema converters. A **single message transform (SMT)** edits one record in flight, for example `ExtractField`, `ReplaceField`, `MaskField`, `RegexRouter` or `InsertField`. SMTs are for light work. Joins, aggregations and anything stateful belong in a stream processor.

**Errors.** For sink connectors, `errors.tolerance=none` (the default) stops the task on the first bad record. With `errors.tolerance=all` the record is skipped, and `errors.deadletterqueue.topic.name` sends it to a dead letter topic. `errors.deadletterqueue.context.headers.enable=true` adds headers saying why it failed. `errors.log.enable` and `errors.retry.timeout` control logging and retries of retriable failures. Tested on 4.4.0 with the bundled `FileStreamSinkConnector` in distributed mode: the three storage topics were created with `cleanup.policy=compact`, the sink's offsets appeared as consumer group `connect-<connector name>`, and with `errors.tolerance=all` a record that was not valid JSON went to the dead letter topic with `__connect.errors.*` headers (stage `VALUE_CONVERTER`, the topic, partition and offset) while the good records were written. The dead letter queue covers conversion and transformation errors, and errors in the sink's `put()` are covered only to the extent the connector reports them as such.

> **Pitfall:** `errors.tolerance=all` without a dead letter topic silently drops data. Always pair them and alert on the dead letter topic's growth.

**Debezium, step by step.** Debezium is a set of source connectors for databases (MySQL, PostgreSQL, SQL Server, Oracle, MongoDB and others) that implement **change data capture (CDC)**: reading the database's own transaction log instead of querying tables.

1. **Snapshot.** On first start, with `snapshot.mode=initial` (the default), the connector reads a consistent view of the tables and emits one event per row with operation `r` (read). If the offsets topic already shows a completed snapshot, it skips this.
2. **Streaming.** It then reads the log: the binlog for MySQL, the write-ahead log through logical decoding for PostgreSQL (the `pgoutput` plug-in is built in from PostgreSQL 10, using a replication slot and a publication). Each committed row change becomes one event.
3. **Event shape.** The value has an envelope with `before`, `after`, `source` (database, table, log position, transaction id, timestamp), `op` and `ts_ms`. `op` is `c` for create, `u` for update, `d` for delete and `r` for snapshot read. The key holds the primary key columns of the row.
4. **Ordering.** Records are keyed by primary key, so every change to one row goes to the same partition and a consumer sees them in commit order. There is no order guarantee across keys, and no cross-table ordering without extra design.
5. **Deletes.** A delete event (`op=d`, `after` null) is normally followed by a **tombstone** (same key, null value) so that log compaction can eventually remove the key.

> **Tip:** CDC avoids the **dual write** problem. If a service writes to its database and then to Kafka, a crash between the two leaves them disagreeing. Reading the database log makes the database the single source of truth, and Kafka a faithful copy. See the outbox pattern in [system design](index.html#design).

::: deeper
**Exactly-once source connectors (KIP-618).** Before KIP-618 a source task wrote records through a producer and, separately, committed its source offsets, so a crash between them replayed records: at-least-once. KIP-618 lets the worker write the records and the source offsets in one Kafka transaction (the mechanism of [transactions](#ktxn)). It needs `exactly.once.source.support` set to `enabled` (or `preparing` during a rolling upgrade) on every worker, and the connector must declare support. The connector property `exactly.once.support` can be `requested` or `required`, and `transaction.boundary` chooses whether a transaction covers a poll, an interval or a connector-defined boundary. Consumers of the topics must read with `isolation.level=read_committed` to benefit. The Kafka 3.3 release introduced this; the connector itself decides whether it can honour it, and Debezium's guarantee depends on the connector version in use.

**PostgreSQL replication slots.** A slot makes the database keep WAL files until the connector confirms it has read them. If the connector is down for days, or a slot is left behind after deleting the connector, WAL accumulates and can fill the database disk. Monitor slot lag, drop unused slots, and consider Debezium heartbeats on quiet databases so the slot position advances.

**Snapshot modes.** `initial` snapshots once. `always` snapshots at every start. `initial_only` snapshots and stops. `no_data` never snapshots: the connector continues from the stored log position, or, if none is stored, from the point where the replication slot was created (Debezium PostgreSQL connector documentation). `when_needed` re-snapshots if the saved position is no longer available in the log. Large tables lock or hold long transactions during a naive snapshot, so Debezium offers incremental snapshots that interleave chunked reads with the live stream.

**Schema changes at the source.** Debezium tracks table structure and emits events with the new shape after a DDL change. With Schema Registry the new shape is registered and must pass the subject's compatibility rule, which is why the next topic matters for CDC.

**Delivery, ordering and rebalances.** Connect source tasks default to at-least-once. Duplicates are possible after a crash, so downstream upserts keyed by primary key should be idempotent. Connect rebalances stop tasks briefly. The **incremental cooperative rebalancing** protocol (KIP-415) avoids stopping unaffected tasks.

**MirrorMaker 2.** MirrorMaker 2 is a set of Connect connectors (`MirrorSourceConnector`, `MirrorCheckpointConnector`, `MirrorHeartbeatConnector`) that replicate topics, translate consumer group offsets and sync topic configuration between clusters, for disaster recovery, migration and geo-local reads. Replicated topics are named `<source-cluster-alias>.<topic>` by default, which avoids loops in active-active setups. The three connector classes ship in `connect-mirror-4.4.0.jar` and appear in the REST endpoint `GET /connector-plugins` of a 4.4.0 worker. The old MirrorMaker 1 was removed in Kafka 4.0. Offsets differ between clusters, so a failover needs the translated checkpoints rather than copied numbers. See [replication](#krepl).

> **Interview:** "How do you load a table into Kafka and keep it current?" A senior answer: "Debezium on Connect. First it snapshots the table, then it reads the binlog or WAL, so Kafka sees every committed change in order per primary key, with before and after images. Delivery is at-least-once, so consumers upsert by key. I key topics by primary key, enable tombstones for compaction, monitor connector lag and, on PostgreSQL, replication slot lag. I register schemas with backward compatibility so a column addition does not break consumers."
:::

::: check
?? What does a Debezium update event contain, and how is it keyed?
An envelope with `before`, `after`, `source` metadata, `op=u` and a timestamp, keyed by the row's primary key so all changes to that row stay ordered in one partition.

?? Where does a distributed Connect cluster keep its state?
In three compacted Kafka topics: connector configs, source offsets and statuses. Sink connectors commit normal consumer group offsets.

?? Why is `errors.tolerance=all` dangerous on its own?
Bad records are skipped without trace. Set a dead letter topic with context headers and alert on it.
:::

::: resources
- Docs: [Kafka Connect](https://kafka.apache.org/43/kafka-connect/) · official guide: workers, connectors, converters, transforms, error handling, exactly-once sources
- Docs: [Debezium documentation](https://debezium.io/documentation/) · connector reference, event format, snapshots
- Docs: [Debezium PostgreSQL connector](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) · slots, plug-ins, snapshot modes, key and envelope structure
- Spec: [KIP-618: exactly-once support for source connectors](https://cwiki.apache.org/confluence/display/KAFKA/KIP-618%3A+Exactly-Once+Support+for+Source+Connectors) · transactions for source records and offsets
- Spec: [KIP-415: incremental cooperative rebalancing in Connect](https://cwiki.apache.org/confluence/display/KAFKA/KIP-415%3A+Incremental+Cooperative+Rebalancing+in+Kafka+Connect) · why a worker change no longer stops everything
- Course: [Confluent Developer courses](https://developer.confluent.io/courses/) · free courses on Connect, Streams, Schema Registry and more
:::

### Schema Registry and schema evolution

::: plain
A schema is the agreed form for a message, like the layout of a shipping label. If one warehouse adds a new box to the label, every scanner downstream must either ignore it or know a default. Schema Registry is the clerk who keeps every version of the label, hands out a number for each, and refuses to accept a new version that would make older scanners fail.
:::

[[fig:kstreams_wire]]

**Why a registry.** Kafka stores bytes and does not know their format. Producers and consumers are deployed by different teams on different days, so the format is a contract that must be versioned and enforced. Embedding the whole schema in each message wastes space, so a registry stores each schema once and messages carry a small reference.

**How it works.** The registry (Confluent's Schema Registry is the standard implementation; its own store is a Kafka topic) keeps schemas grouped by **subject**. By default the subject is `<topic>-value` and `<topic>-key` (the *TopicNameStrategy*). Each new version of a subject gets an incrementing version number, and each distinct schema gets a **global schema id**. The serializer on the producer side:

1. Looks up or registers the schema for the subject (the client caches the answer).
2. Writes one **magic byte** (0), then the 4-byte big-endian **schema id**, then the payload in the chosen format. Protobuf adds message index bytes. Confluent's documentation now also describes a second wire format that carries a schema GUID in a message header instead of in the payload prefix; the payload-prefix format described here is the long-standing one.
3. The consumer's deserializer reads the id, fetches the schema once from the registry, caches it and decodes the rest. The registry is therefore on the hot path only on a cache miss.

Other subject strategies exist: `RecordNameStrategy` (subject is the record type's full name) and `TopicRecordNameStrategy`. They allow several event types in one topic, which matters when order across types must be preserved.

**Formats compared.**

| Format | Strengths | Watch out for |
|---|---|---|
| Avro | Compact binary, no field tags in the payload, reader and writer schemas resolved at read time, strong evolution rules | Needs the writer schema to read; defaults are what makes changes safe |
| Protobuf | Compact, field numbers give stable identity, good for service APIs and many languages | Never reuse a field number; required semantics differ by version |
| JSON Schema | Human readable, easy to debug | Larger messages, looser evolution semantics |

**Compatibility modes.** The registry checks every new version against earlier ones before accepting it. Compatibility is set globally or per subject.

| Mode | Guarantee | Typical safe change (Avro) | Upgrade first |
|---|---|---|---|
| `BACKWARD` (the default) | New schema can read data written with the previous schema | Add a field with a default; remove a field | Consumers |
| `FORWARD` | Previous schema can read data written with the new schema | Add a field; remove a field that had a default | Producers |
| `FULL` | Both | Add or remove only fields with defaults | Any order |
| `*_TRANSITIVE` | Same check against all earlier versions, not only the latest | Same rules, stricter | As the base mode |
| `NONE` | No check | Anything | Coordinate by hand |

The "upgrade first" column follows from the guarantee. Under backward compatibility a new consumer must read old records still sitting in the topic, so consumers go first. Under forward compatibility an old consumer must read new records, so producers can go first.

**Rules in practice.** Add optional fields with a default. Do not change a field's type; add a new field and migrate. Do not rename a field without an alias. Never reuse a removed field's name (Avro) or number (Protobuf), because old data still carries the old meaning. Use enums with care: adding a symbol breaks readers that lack a default for unknown symbols.

> **Pitfall:** Plain `BACKWARD` only checks the previous version. A consumer that replays a topic from the beginning meets records written under every older version. If you replay or run long retention, use `BACKWARD_TRANSITIVE`.

::: deeper
**Reader and writer schemas.** Avro decoding takes two schemas: the one the data was written with (found by id) and the one the consumer's code expects. Resolution rules fill missing fields from defaults and skip fields the reader does not know. That is why "add with default" is safe for backward compatibility: the new reader meets old data lacking the field and fills the default.

**Auto-registration.** Serializers can register new schemas automatically (`auto.register.schemas`). Convenient in development, risky in production, where schemas should be registered through CI after a compatibility check so that a code deploy cannot change a contract. A common setup disables auto-registration and uses `use.latest.version` or a pinned id.

**Schemas and CDC.** Debezium emits an envelope schema per table. A column added at the source produces a new version of that envelope, and the registry decides whether it is accepted. An incompatible change makes the connector task fail rather than write data consumers cannot read, which is a feature.

**Evolving a breaking change.** Where compatibility cannot hold (changing a type), the pattern is to create a new topic or a new subject, dual-publish for a period, migrate consumers, then retire the old one. A transformation job (Connect SMT or Streams) can bridge the two.

> **Interview:** "A producer team wants to rename `customer_id` to `cust_id`. What do you do?" Model answer: "A rename looks like a remove plus an add, which breaks readers. Add `cust_id` with a default, have the producer write both fields, move consumers over, and only then drop the old field in a later version. In Avro, aliases can help the reader. Compatibility is set to backward transitive so replays are safe, and the check runs in CI before the producer deploys."
:::

::: check
?? What is in the first five bytes of a Schema Registry message?
One magic byte (0) followed by the 4-byte schema id; the rest is the payload. The consumer fetches the schema by id and caches it.

?? Under `BACKWARD` compatibility, who upgrades first, and why?
Consumers, because the new schema must read old data and old consumers may not understand new data.

?? Which schema change is safe in Avro under full compatibility?
Adding or removing a field that has a default value.
:::

::: resources
- Docs: [Schema evolution and compatibility](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html) · Confluent: modes, rules, upgrade order
- Docs: [Schema Registry overview](https://docs.confluent.io/platform/current/schema-registry/index.html) · subjects, ids, REST API
- Docs: [Wire format](https://docs.confluent.io/platform/current/schema-registry/fundamentals/serdes-develop/index.html#wire-format) · magic byte and schema id layout
- Spec: [Apache Avro specification: schema resolution](https://avro.apache.org/docs/current/specification/#schema-resolution) · exactly how reader and writer schemas are matched
- Docs: [Protocol Buffers: updating a message type](https://protobuf.dev/programming-guides/proto3/#updating) · field number rules
:::

## Kafka Streams: processing inside your application

Kafka Streams is a Java library, not a cluster. You add it as a dependency, write a topology, and run as many copies of your application as you like. Copies that share an `application.id` form one consumer group and divide the input partitions among themselves. There is nothing to deploy beyond the application itself, which is both its biggest strength (any team that can run a service can run a stream processor) and its main limit (Java and Kotlin only, Kafka as the only input and output for the DSL).

The two topics below cover the model first (streams, tables, tasks, state and recovery) and then the parts that make results correct: time, windows, late data, exactly-once and failure handling.

### Streams, tables, tasks and state stores

::: plain
A stream is the stack of every receipt a shop ever printed. A table is the ledger that says what each customer owes right now. Kafka Streams lets you move between the two: summing receipts gives the ledger, and every change to the ledger is itself a receipt. The ledger is kept in a small local database next to the worker, with a copy of every change written to Kafka, so a replacement worker can rebuild it.
:::

[[fig:kstreamsTopology]]

**Streams and tables.** A **KStream** is an unbounded sequence of independent events: every record matters, and two records with the same key are two facts. A **KTable** is a changelog view: for each key only the latest value matters, and a null value deletes the key. Reading a compacted topic as a KTable gives the current state per key. A **GlobalKTable** is loaded in full into every instance, so a join against it needs no co-partitioning, and it suits small reference data (countries, product catalogue). This duality is the core idea: aggregating a stream yields a table, and the changes of a table form a stream.

**Tasks and threads.** Kafka Streams splits the topology by input partition. A **task** processes one partition number of each co-partitioned input and owns the state for it. The number of tasks is the maximum partition count of the source topics, so that is also the ceiling of parallelism. Tasks are spread over **stream threads** (`num.stream.threads`, default 1) and over instances. Adding instances moves tasks, using the consumer group protocol described in [consumers and groups](#kcons).

**State stores.** Operations such as `count`, `aggregate`, `reduce`, joins and windows keep state in a **state store**, by default RocksDB on local disk (`state.dir`, default under the system temp directory, which is a pitfall in containers). An in-memory store is available. A record cache (`statestore.cache.max.bytes`, default 10 MiB across threads) merges updates to the same key before they are written and forwarded, so downstream sees fewer updates; it is flushed on every commit (`commit.interval.ms`, default 30 seconds, 100 ms under exactly-once).

[[fig:kstreams_state]]

**Changelog topics.** Every store has a **changelog topic** named `<application.id>-<store name>-changelog`, compacted, that receives each write. (Tested on 4.4.0: stores for windowed aggregations get `cleanup.policy=compact,delete` with a finite `retention.ms`, 86,760,000 ms for a 5-minute window with 1 minute grace, so old windows expire; the `suppress` buffer's changelog is plain `compact`.) The local store is a cache of that log. When a task moves to a new instance with no local files, it replays the changelog into a fresh RocksDB. That makes state restorable and the application elastic, but restore time grows with state size.

**Standby replicas.** With `num.standby.replicas` above 0 (default 0), other instances keep warm copies of a store by reading its changelog continuously. On failure the standby is promoted and processing resumes after a short catch-up instead of a full restore. Each standby needs disk and a connection to the changelog. A related mechanism, **warmup replicas** (`max.warmup.replicas`, default 2), builds the state on a new instance in the background before a task moves, until it is within `acceptable.recovery.lag` (default 10,000 offsets), so scaling out causes less downtime.

**Co-partitioning and repartition topics.** A join needs both inputs processed by the same task, so both topics must have the same number of partitions and the same partitioning of the key. If an operation can change the key (`selectKey`, `map`, `groupBy` on a new key), Streams marks the stream as needing repartitioning and, before the next stateful step, writes through an internal **repartition topic** and reads it back. This is an extra network hop and extra storage, which is why `mapValues` (key unchanged) is preferable to `map` when the key is not changing. Table-table **foreign-key joins** are the exception: they handle the key change internally.

> **Pitfall:** Changing a topology (adding or reordering stateful operators) can change the auto-generated names of stores and internal topics. The application then looks for state that does not exist. Name stateful operators explicitly (`Materialized.as("name")`, `Grouped.as`, `Named`) so upgrades keep their state.

```java
KStream<String, Order> orders = builder.stream("orders");
KTable<String, Long> perCustomer = orders
    .groupBy((k, v) -> v.customerId())          // key changes: repartition topic
    .count(Materialized.as("orders-per-customer"));
perCustomer.toStream().to("order-counts");
```

::: deeper
**Restore and consistency.** On restart a task compares local checkpoint offsets (the changelog position written to a checkpoint file) with the end of the changelog. If the local state is intact it replays only the gap. With exactly-once, state is not trusted after an unclean shutdown, so the store is wiped and rebuilt. Since Kafka 4.3.0, KIP-1035 ("StateStore managed changelog offsets") stores those changelog offsets inside each state store instead of in a per-task `.checkpoint` file; existing checkpoint files are migrated on first start, and downgrading from 4.3 to 4.2 or older needs special care (Streams upgrade guide).

**Interactive queries.** Local stores can be read directly. `KafkaStreams#store(StoreQueryParameters.fromNameAndType(...))` returns a read-only view; `queryMetadataForKey` tells you which instance holds a key so your own RPC or REST layer can forward the request. Streams provides the lookup, not the transport. Because stores are sharded, a query for one key goes to the instance that owns its partition, and during a rebalance a store can be briefly unavailable or stale (it can also serve from standbys if you allow stale reads).

**Processor API.** Beneath the DSL is the Processor API: you implement `Processor`, get a `ProcessorContext`, read and write stores, forward records downstream and register **punctuators** with `context.schedule(...)`. A punctuator runs either in stream time (advances only with data) or wall-clock time (advances with the clock, even without data). Use it for custom timeouts, batching or emitting from state on a schedule. In Kafka 4.3, header-aware stores (KIP-1271 for the Processor API and KIP-1285 for DSL operators, enabled with `dsl.store.format=HEADERS`) let stores hold record headers.

**Topology evolution.** `Topology#describe()` prints the sub-topologies, sources, processors, stores and internal topics, and is the way to review a change. Adding a stateful operator is generally safe with a new name; removing or reordering operators with auto-names is where state breaks. Reset an application's input position and internal topics with the application reset tool (`kafka-streams-application-reset`).

**The rebalance protocol.** The default Streams assignment runs inside a consumer group with a group leader client computing the assignment, with sticky and cooperative behaviour. KIP-1071 moves the assignment to the broker, as KIP-848 did for plain consumers. In the Kafka Streams upgrade guide it is early access in 4.1 (not for production) and general availability for a core feature set in 4.2; it is selected with `group.protocol=streams` and requires the feature enabled on the brokers. The default `group.protocol` remains `classic`. On a freshly formatted 4.4.0 cluster `kafka-features.sh describe` shows `streams.version` finalized at 1, and a small topology started with `group.protocol=streams` ran and appeared as type `streams` in `kafka-groups.sh --list` (tested).

> **Interview:** "A Streams instance dies holding 200 GB of state. What happens?" Model answer: "The group rebalances and its tasks go elsewhere. If a standby replica exists the task resumes after catching up the last changelog records. Without one the new owner replays the compacted changelog into RocksDB, which can take a long time, during which that partition is not processed. So I set `num.standby.replicas=1`, size disks for it, and rely on warmup replicas when scaling so the move happens after the state is ready."
:::

::: check
?? Why can a Streams application not have more active tasks than the partitions of its input?
A task owns one partition number of each co-partitioned input, so tasks are bounded by the largest partition count of the sources.

?? What is stored in a changelog topic, and how is it cleaned?
Every write to a state store, in a compacted topic, so only the latest value per key remains.

?? Why is `map` more expensive than `mapValues` before a join or aggregation?
`map` may change the key, so Streams adds a repartition topic before the next stateful step; `mapValues` keeps the key and partitioning.
:::

::: resources
- Docs: [Kafka Streams documentation](https://kafka.apache.org/43/streams/) · architecture, DSL, state, interactive queries
- Docs: [Streams architecture](https://kafka.apache.org/44/streams/architecture/) · tasks, threads, state and fault tolerance
- Docs: [Streams configuration](https://kafka.apache.org/44/streams/developer-guide/config-streams/) · standby replicas, warmup replicas, caches, commit interval
- Spec: [KIP-1071: Streams rebalance protocol](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1071%3A+Streams+Rebalance+Protocol) · broker-side assignment for Streams
- Book: [Kafka Streams in Action, 2nd ed.](https://www.manning.com/books/kafka-streams-in-action-second-edition) · Bill Bejeck
- Blog: [Streams and tables](https://www.confluent.io/blog/kafka-streams-tables-part-1-event-streaming/) · Confluent series on the stream-table duality
:::

### Time, windows, exactly-once and failures in Streams

::: plain
A stream processor counting "orders per hour" must decide when an hour is over. A late order that turns up five minutes after closing time either gets added to the old hour or is thrown away; a grace period is the shop's rule for how long it keeps the books open. Exactly-once is the promise that a crash during closing never leaves the books half-written.
:::

**Time.** Windows use the timestamp of each record, which is by default the producer's create time or the broker's log-append time depending on the topic setting (see [producers](#kprod)). A `TimestampExtractor` can read a timestamp from the payload. **Stream time** for a task is the largest timestamp it has seen so far; it never goes backwards and stops when no data arrives. Window closing is judged against stream time, not the clock.

**Window types.**

| Window | Shape | Use |
|---|---|---|
| Tumbling | Fixed size, no overlap, aligned to epoch | Hourly counts |
| Hopping | Fixed size, advances by a smaller step, so windows overlap | Moving averages |
| Sliding | Defined by a maximum time difference between records; a window exists only where records are | Join and aggregate "within 5 minutes" |
| Session | Dynamic, closes after an inactivity gap per key | User sessions |

**Grace and late data.** A window accepts a record while stream time is less than window end plus the **grace period**. After that, records for that window are dropped and counted in the `dropped-records` metric. The current factory methods make grace explicit: `TimeWindows.ofSizeAndGrace(size, grace)` or `ofSizeWithNoGrace(size)`, `SessionWindows.ofInactivityGapAndGrace(...)`, `SlidingWindows.ofTimeDifferenceAndGrace(...)`.

**Updates versus final results.** A windowed aggregation emits an updated result each time a record changes it (after cache flushes), so consumers see intermediate values. To emit one final result per window use `suppress(Suppressed.untilWindowCloses(BufferConfig.unbounded()))`, which buffers until window end plus grace has passed in stream time. The buffer is held in memory and backed by a changelog, so suppression with unbounded buffers can exhaust memory for many keys, and results are delayed by the grace period. If data stops arriving, stream time stops and the last windows are never emitted.

```java
orders.groupByKey(Grouped.with(Serdes.String(), Serdes.String()))
  .windowedBy(TimeWindows.ofSizeAndGrace(Duration.ofMinutes(5), Duration.ofMinutes(1)))
  .count()
  .suppress(Suppressed.untilWindowCloses(Suppressed.BufferConfig.unbounded()))
  .toStream((windowedKey, count) -> windowedKey.key())
  .to("orders-5min", Produced.with(Serdes.String(), Serdes.Long()));
```

The serdes are not optional decoration. With `groupByKey()` and only default serdes, the same topology on 4.4.0 failed with `ClassCastException: Windowed cannot be cast to String` as soon as `suppress` buffered its first record; passing `Grouped.with(Serdes.String(), Serdes.String())` to `groupByKey` gave the suppress buffer a windowed key serde, and the sink needs its own `Produced.with(...)` because the plain key (not the `Windowed` wrapper) is written.

**Exactly-once.** Setting `processing.guarantee=exactly_once_v2` (default `at_least_once`) makes each processing step a Kafka transaction ([transactions](#ktxn)) that writes the output records, the state-store changelog records and the consumed offsets together. If the application dies mid-way the transaction aborts, the changelog writes are invisible and the input is reprocessed from the last committed offsets, so results look as if each input was processed once. Consumers of the output topics must use `isolation.level=read_committed`. Exactly-once covers the Kafka-to-Kafka path only; a call to an external database or service from a processor can still run twice.

**Failure handling.** Three places can fail, each with its own handler.

| Failure | Handler | Choices |
|---|---|---|
| Deserialize a bad input record | Deserialization exception handler (`LogAndFailExceptionHandler` is the default) | Fail or continue (skip) |
| Exception in your processing code | Processing exception handler | Fail or continue |
| Produce a record fails | Production exception handler | Fail or continue |

Since Kafka 4.2 (KIP-1034, per the upgrade guide) these handlers can send the offending record to a **dead letter queue** topic through `errors.dead.letter.queue.topic.name`, so a poison record is kept for inspection instead of stopping the application or vanishing. The upgrade guide adds that a custom handler must build the DLQ records itself, so with one the setting may be ignored. A global-store and KTable processing handler arrived in 4.3 (KIP-1270).

> **Pitfall:** Choosing `CONTINUE` without a DLQ is silent data loss. Choosing `FAIL` on a poison record makes the application crash-loop on the same offset after every restart.

::: deeper
**Why EOS v2 scales.** The first design (`exactly_once` and `exactly_once_beta`, no longer accepted by current `StreamsConfig`) used one producer per task, so thousands of tasks meant thousands of producers and transactions. Version 2 (KIP-447) uses one transactional producer per stream thread; zombie fencing relies on the consumer group metadata passed to `sendOffsetsToTransaction`. It needs brokers 2.5 or newer. The commit interval falls to 100 ms because each commit is a transaction boundary: shorter interval means lower end-to-end latency for `read_committed` readers but more transaction overhead.

**Out-of-order and stream time.** Because stream time is per task, a partition that receives no data never advances, and windows on it stay open. Combined with suppression this is a common cause of "results stop arriving at night". Fixes include a heartbeat record, or wall-clock punctuation if some approximation is acceptable.

**Join windows.** Stream-stream joins need a `JoinWindows` bound and keep both sides in window stores, so state grows with the window. Stream-table joins are not time-bound: the stream side looks up the table's current value, which depends on arrival order across partitions, so results are not always reproducible after a replay.

**Poison pill diagnosis.** A crash loop shows the same `topic-partition@offset` in the exception on every restart. A DLQ handler or manually skipping the offset by resetting the group offset (with the application stopped) unblocks it.

> **Interview:** "Does Kafka Streams give exactly-once?" Model answer: "Yes within Kafka. With `exactly_once_v2` the output, the state changelog and the input offsets commit atomically in one transaction, and downstream readers use `read_committed`. Side effects outside Kafka, such as a REST call, are not covered, so those need idempotency keys. I would add that exactly-once adds commit latency and transaction overhead compared with at-least-once, so it is used when duplicates are not tolerable."
:::

::: check
?? What does the grace period of a window control?
How long after window end (in stream time) late records are still accepted into that window.

?? What does `suppress(untilWindowCloses(...))` change, and what is its risk?
It emits only the final result per window, at the cost of buffering state and delaying output until stream time passes the window end plus grace; idle partitions never close windows.

?? What does exactly-once in Kafka Streams cover and not cover?
It covers consume, state update and produce to Kafka as one atomic transaction; it does not cover external side effects.
:::

::: resources
- Docs: [Streams concepts: time, windowing, processing guarantees](https://kafka.apache.org/44/streams/core-concepts/) · stream time, out-of-order data, exactly-once
- Docs: [Streams upgrade guide](https://kafka.apache.org/44/streams/upgrade-guide/) · what changed in 4.0 to 4.4, including KIP-1071, KIP-1034 and KIP-1035
- Spec: [KIP-447: producer scalability for exactly-once](https://cwiki.apache.org/confluence/display/KAFKA/KIP-447%3A+Producer+scalability+for+exactly+once+semantics) · the EOS v2 design
- Spec: [KIP-1034: dead letter queue in Kafka Streams](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1034%3A+Dead+letter+queue+in+Kafka+Streams) · handler design
- Blog: [Crossing the streams: joins and time](https://www.confluent.io/blog/crossing-streams-joins-apache-kafka/) · join semantics in Streams
:::

## Choosing an engine

Kafka Streams is one answer to "how do I process this topic". The other common answers are a SQL layer on top of it, a dedicated stream-processing cluster, or Spark. The two topics below place them side by side so that the choice rests on deployment model, state, latency and delivery guarantees rather than on habit.

### ksqlDB and Apache Flink

::: plain
Kafka Streams is a tool you build into your own workshop. ksqlDB is the same tool with a counter where you write your order in SQL. Flink is a separate factory next door: it has its own staff and machines, takes much heavier jobs and runs them at a steady speed, but you have to run the factory.
:::

**ksqlDB.** ksqlDB is a server (or cluster) that accepts SQL statements and runs them as Kafka Streams applications. `CREATE STREAM` and `CREATE TABLE` declare a stream or table over a topic; `CREATE STREAM ... AS SELECT` and `CREATE TABLE ... AS SELECT` start **persistent queries** that run continuously and write results to a new topic. **Push queries** subscribe to a result and keep receiving updates; **pull queries** read the current value of a materialized table for a key, like a lookup. Under the hood it is the topology, state stores and changelogs described above, so it inherits the same behaviours: partition-bound parallelism, co-partitioning for joins, repartition topics. It also ships Connect integration for creating connectors from SQL. It is a good fit for quick filters, enrichments and materialized views by SQL-minded teams. It is less suited to custom logic, complex event processing or heavy state, where a Streams application or Flink gives more control.

**Apache Flink.** Flink is a distributed engine that runs jobs on its own cluster: a **JobManager** coordinates and **TaskManagers** run parallel tasks, deployed on Kubernetes, YARN or standalone. Kafka is one connector among many (files, databases, other queues). A job is a dataflow graph in the DataStream API, or SQL and the Table API. Several properties matter:

- **Parallelism is independent of the Kafka partition count.** Operators can scale separately and keyed state is divided into **key groups** and redistributed on rescale.
- **State backends.** State sits on the JVM heap or in embedded RocksDB, which supports **incremental checkpoints** so only changed files are uploaded to durable storage (HDFS or S3-compatible).
- **Checkpoints.** Barriers flow through the graph with the data and every operator snapshots its state when the barrier passes, giving a consistent snapshot without stopping the job. **Savepoints** are user-triggered snapshots used for upgrades and migration.
- **Event time and watermarks** drive windows, with rich support for lateness, side outputs for late data and complex event processing.

**Flink with Kafka and exactly-once.** The Kafka source stores partition offsets in Flink's checkpoint state, not in the consumer group; offsets are committed back to Kafka only so that lag monitors can see progress. The Kafka sink offers `DeliveryGuarantee.EXACTLY_ONCE` using Kafka transactions and a **two-phase commit**: records are written inside a transaction opened per checkpoint, the pre-commit happens when the checkpoint barrier arrives, and the transaction is committed once the whole checkpoint completes. If the job fails, uncommitted transactions are aborted and the job restarts from the last checkpoint.

```java
KafkaSink<String> sink = KafkaSink.<String>builder()
    .setBootstrapServers("broker:9092")
    .setRecordSerializer(KafkaRecordSerializationSchema.builder()
        .setTopic("results").setValueSerializationSchema(new SimpleStringSchema()).build())
    .setDeliveryGuarantee(DeliveryGuarantee.EXACTLY_ONCE)
    .setTransactionalIdPrefix("my-job")
    .build();
```

> **Pitfall:** With exactly-once output, results become visible to `read_committed` readers only when a checkpoint completes, so end-to-end latency is at least the checkpoint interval. Flink's transaction timeout must also exceed the longest checkpoint and restart time and stay below the broker's `transaction.max.timeout.ms`, or transactions are aborted and data is lost on recovery.

::: deeper
**Where Flink is stronger.** Lower and steadier latency per record (no micro-batches, no consumer-group rebalance stop-the-world as in classic Streams), very large state with incremental checkpoints, many sources and sinks beyond Kafka, mature event-time and CEP libraries, and a SQL layer that handles streaming joins, temporal joins and changelog (CDC) streams natively.

**Where Kafka Streams is stronger.** No cluster to run: scaling and deployment follow the service's normal pipeline (a Kubernetes Deployment, a rolling update). State recovery uses Kafka rather than a second storage system. Transactions are native, so exactly-once from Kafka to Kafka needs no extra component. It is the better choice when processing is part of one microservice and both input and output are Kafka.

**Operations differences.** A Streams app scales by adding instances up to the partition count and fails over through the group protocol and changelogs. A Flink job scales by changing parallelism through a savepoint and restart (or with an autoscaler on Kubernetes), and fails over through checkpoints. Observability, upgrades and capacity planning are cluster concerns with Flink and application concerns with Streams.

**Two-phase commit failure case.** If the job fails after pre-commit but before the commit finishes, Flink restores from the checkpoint and re-commits the pending transactions (this is why the `transactionalIdPrefix` must be unique per job and stable across restarts: it is how a restarted job finds and resolves its own pending transactions). A changed prefix leaves orphaned open transactions that block `read_committed` readers at the last stable offset until they time out.

> **Interview:** "Streams or Flink for a fraud-scoring pipeline with a 100 ms latency target and 500 GB of state?" Model answer: "I would lean to Flink: state this large benefits from incremental RocksDB checkpoints and rescaling by key groups, and it gives finer control of event time and late data. Kafka Streams can hold that state too, but restore times and rebalances become the operational risk even with standbys. If the logic were a simple enrichment inside an existing Java service, I would pick Streams for the simpler deployment."
:::

::: check
?? What is a pull query in ksqlDB?
A request for the current value of a materialized table by key, answered once, as opposed to a push query that streams updates.

?? Where does Flink store Kafka source offsets, and why does it still commit to Kafka?
In its checkpoints, which are the source of truth for recovery; the commit back to Kafka only exposes progress to lag monitoring.

?? Why does exactly-once output in Flink add latency?
Transactions commit only when a checkpoint completes, so readers see results at checkpoint granularity.
:::

::: resources
- Docs: [Flink Kafka connector](https://nightlies.apache.org/flink/flink-docs-stable/docs/connectors/datastream/kafka/) · source, sink, delivery guarantees and transactional ids
- Docs: [Flink checkpointing](https://nightlies.apache.org/flink/flink-docs-stable/docs/dev/datastream/fault-tolerance/checkpointing/) · barriers, intervals, exactly-once
- Docs: [Flink state backends](https://nightlies.apache.org/flink/flink-docs-stable/docs/ops/state/state_backends/) · heap versus RocksDB, incremental checkpoints
- Paper: [Lightweight asynchronous snapshots for distributed dataflows](https://arxiv.org/abs/1506.08603) · the checkpointing algorithm behind Flink
- Docs: [ksqlDB documentation](https://docs.ksqldb.io/) · persistent, push and pull queries
- Course: [Confluent Developer courses](https://developer.confluent.io/courses/) · free courses on ksqlDB, Flink and Kafka Streams
:::

### Kafka Streams, Flink and Spark Structured Streaming compared

::: plain
Three delivery companies serve the same city. One lends you a van to drive yourself (Kafka Streams), one runs a depot with its own fleet and keeps drivers moving constantly (Flink), and one sends out a truck every few seconds with a full load for everyone on the list (Spark). All three get the parcels there; the difference is who owns the vehicles and how soon each parcel leaves.
:::

[[fig:kstreams_compare]]

**Execution model.** Kafka Streams and Flink process **record by record**. Spark Structured Streaming runs by default as **micro-batches**: each trigger reads a range of offsets, plans a small batch job and commits the batch, with `trigger(availableNow=True)` giving a batch-style catch-up (see [streaming basics](#ssbasics)). Real-time mode, covered in [Real-Time Mode](#rtm), narrows the latency gap for suitable queries.

**Delivery guarantees compared.**

| Aspect | Kafka Streams | Flink | Spark Structured Streaming |
|---|---|---|---|
| Where progress is stored | Consumer offsets plus changelogs, in Kafka | Checkpoint (state and offsets) in durable storage | Checkpoint directory (offset log and state) |
| Exactly-once mechanism | Kafka transactions across output, changelog and offsets | Checkpoints plus two-phase commit sink | Replayable source with logged offsets plus idempotent or transactional sink |
| Kafka as sink | Exactly-once with transactions | Exactly-once with transactions | At-least-once; deduplicate by key or use `foreachBatch` with an idempotent write |
| Input and output | Kafka only (DSL) | Many sources and sinks | Many sources and sinks, plus lakehouse tables |
| Deployment | Library inside your app | Own cluster | Spark cluster (YARN, Kubernetes) |
| Languages | Java, Kotlin | Java, Scala, Python, SQL | Python, Scala, Java, SQL |

For Spark with Kafka, the offsets used are those in Spark's checkpoint, not the consumer group, which is why a Spark query ignores committed group offsets by default and why lag has to be computed from the checkpoint. [Spark with Kafka](#sparkkafka) covers the source and sink options, and [fault tolerance](#ft) explains the replay model.

**State.** Kafka Streams keeps state in local RocksDB with Kafka changelogs, Flink in a heap or RocksDB backend with checkpoints in object or file storage, and Spark in a state store provider (by default files on HDFS-compatible storage per micro-batch, or RocksDB) described in [the state store](#statestore). All three bound state with time: watermarks and grace periods.

**Choosing.** A short decision guide:

1. **Processing is a feature of one Kafka-in, Kafka-out service**, JVM team, modest state: Kafka Streams.
2. **SQL-first, simple stateless or lightly stateful logic on Kafka topics**, no custom code: ksqlDB.
3. **Low, steady latency, very large state, many sources, complex event time or CEP**: Flink.
4. **The platform already runs Spark, outputs are lakehouse tables, the same engine and code should serve batch and streaming, latency of seconds is acceptable**: Spark Structured Streaming, writing to Iceberg or Delta (see [lakehouse](index.html#lakehouse)).
5. **Just moving data in or out**: Connect, not a processing engine.

**Managed and compatible Kafka.** Running brokers can be handed to a service: Confluent Cloud, Aiven or, on Google Cloud, Managed Service for Apache Kafka. They remove broker and KRaft operations and often bundle Connect, Schema Registry and Flink or ksqlDB. **Kafka-compatible** systems such as Redpanda keep the Kafka protocol with a different broker implementation, and WarpStream-style designs write straight to object storage, trading latency for cost and operational simplicity. The client side described in this section (Connect, Streams, registry) works against them as long as the protocol features it needs (transactions, compaction, consumer groups) are supported, so check those first. Operating real clusters is the topic of [Kafka operations](#kops).

::: deeper
**Why Spark's Kafka sink is at-least-once.** A micro-batch can be replayed after a failure, and the Kafka sink writes without transactions, so a replayed batch writes its records again. Spark's guarantee is end-to-end exactly-once only for sinks that can deduplicate or commit atomically, which is why lakehouse formats with atomic commits are a natural target, and why writing to Kafka needs a key-based deduplication downstream.

**Latency versus throughput.** Per-record engines reach millisecond latencies but pay a per-record overhead. Micro-batching amortizes planning and I/O, giving high throughput at the price of the trigger interval as a latency floor. For transactions the same effect appears: Streams' 100 ms commit interval and Flink's checkpoint interval are the latency floor for `read_committed` consumers.

**Reprocessing.** Kafka Streams reprocesses by resetting the application (reset tool) and replaying from earliest, which works only as far as retention reaches. Flink reprocesses from a savepoint or from older offsets with a new job. Spark reprocesses by starting a new query with a new checkpoint or running a batch backfill over the lakehouse copy. In all cases, long retention or a lakehouse copy of the topic is what makes reprocessing possible.

> **Interview:** "We need to enrich click events with a user table and write the result to the warehouse. Which engine?" Model answer: "Depends on the destination and team. If the output is a lakehouse table and we already run Spark, Structured Streaming with a stream-static or stream-stream join and Delta or Iceberg as sink gives exactly-once through atomic commits and one codebase for batch and stream. If the output goes back to Kafka for services and latency is tens of milliseconds, I would use Kafka Streams, with the user table as a KTable or GlobalKTable. I would only add Flink if state size, event-time complexity or latency demands exceed those."
:::

::: check
?? Why can Spark's Kafka sink produce duplicates after a failure, while Kafka Streams' output does not?
Spark replays a failed micro-batch and its Kafka sink is not transactional, so records may be written twice; Streams commits output, changelog and offsets in one Kafka transaction.

?? Which engine would you choose for a Kafka-to-Kafka enrichment inside a Java microservice?
Kafka Streams, since it is a library with no cluster and has native transactions.

?? What sets the latency floor for exactly-once output in Streams and Flink?
The commit interval (100 ms default in Streams) and the checkpoint interval (Flink), because `read_committed` readers see data only after the transaction commits.
:::

::: resources
- Docs: [Structured Streaming and Kafka integration](https://spark.apache.org/docs/latest/streaming/structured-streaming-kafka-integration.html) · offsets, sink behaviour, options
- Docs: [Structured Streaming programming guide: fault tolerance](https://spark.apache.org/docs/latest/streaming/getting-started.html) · checkpoints and delivery semantics
- Paper: [Structured Streaming: a declarative API for real-time applications in Apache Spark](https://cs.stanford.edu/~matei/papers/2018/sigmod_structured_streaming.pdf) · SIGMOD 2018
- Paper: [Apache Flink: stream and batch processing in a single engine](https://asterios.katsifodimos.com/assets/publications/flink-deb.pdf) · the Flink design paper
- Blog: [Exactly-once semantics are possible](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/) · how Kafka transactions and Streams fit together
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Connect | Workers run connectors split into tasks; state lives in config, offset and status topics |
| Converter vs SMT | Converter changes bytes to data model; SMT edits one record |
| Connect errors | `errors.tolerance=all` plus a dead letter topic with context headers |
| Debezium | Snapshot (`r`), then log reading; `c`, `u`, `d`; `before` and `after`; keyed by primary key |
| Delete in CDC | Delete event then a tombstone for compaction |
| PostgreSQL slot | Keeps WAL until read; unused slots can fill the disk |
| Wire format | Magic byte 0, 4-byte schema id, payload |
| Default compatibility | `BACKWARD`; use `_TRANSITIVE` when replaying old data |
| Upgrade order | Backward: consumers first; forward: producers first |
| Safe schema change | Add a field with a default; never reuse names or numbers |
| KStream, KTable, GlobalKTable | Events; latest value per key; fully replicated table |
| Task | One partition of each co-partitioned input; bounds parallelism |
| State | RocksDB store plus compacted changelog; standbys for fast failover |
| Repartition topic | Added when the key may change before a stateful step |
| Grace and suppress | Grace admits late data; suppress emits final results; idle partitions stall |
| Streams EOS | `exactly_once_v2`: output, changelog and offsets in one transaction |
| Handlers and DLQ | Deserialization, processing, production handlers; DLQ since 4.2 |
| Flink exactly-once | Checkpoints plus two-phase commit; latency equals checkpoint interval |
| Spark with Kafka | Offsets in the Spark checkpoint; Kafka sink is at-least-once |

### Practice

::: try
Sketch the topology for "count orders per customer per 5 minutes, emit one final result, send bad records somewhere safe". List the internal topics Kafka Streams creates and the settings you would choose.
:::
?? A solution to 1
Source topic `orders` keyed by order id. `groupBy` customer id forces a repartition topic. A windowed `count` with `TimeWindows.ofSizeAndGrace(5 min, 1 min)` creates a window store and its compacted changelog. `suppress(untilWindowCloses(...))` adds a buffer with its own changelog. Output goes to `orders-5min`. Settings: `processing.guarantee=exactly_once_v2`, `num.standby.replicas=1`, a deserialization handler with a DLQ topic (Kafka 4.2 or later), named stores so upgrades keep state, and downstream readers with `read_committed`.

::: try
A column `phone` is added to the `customers` table that Debezium captures into a topic registered with `BACKWARD` compatibility, Avro. The connector task fails. Explain why this can happen and give two fixes.
:::
?? Answer to 2
The new Avro field was created without a default, so a new schema could not read old records and the registry rejected it. Fixes: make the column nullable with a default (a union with null and default null), or change the source column definition before capture. Another safe route is to set the subject to the compatibility the change actually satisfies after reviewing consumers, and register the new schema through CI before the DDL.

::: try
A Streams application restarts after a deploy and begins reprocessing from scratch, rebuilding state it already had. List the likely causes.
:::
?? Answer to 3
The topology changed and auto-generated store or internal-topic names changed, so the new version looks for state that does not exist; or `application.id` changed, which creates a new consumer group and new internal topics; or the state directory was on ephemeral storage (default `state.dir` under the temp folder) with no standby replicas, so the changelog had to be replayed. Fix with explicit operator names, a stable `application.id`, a persistent volume and standbys.

::: try
Design a pipeline that moves a PostgreSQL `orders` table into a lakehouse table with a one-minute delay. Choose components and say how you would handle updates, deletes, schema changes and duplicates.
:::
?? A solution to 4
Debezium PostgreSQL source on Connect writes to a topic keyed by order id, Avro with Schema Registry at `BACKWARD_TRANSITIVE`. A Spark Structured Streaming job (or a Connect sink) reads the topic and uses `foreachBatch` with a `MERGE` into an Iceberg or Delta table on the primary key: updates overwrite, `op=d` rows delete, and merging by key plus the source log position removes duplicates from at-least-once delivery. Schema additions pass the registry check and the table schema evolves; monitor connector lag and replication slot lag. See [lakehouse](index.html#lakehouse) for the table side.

### What comes next

Next is [Kafka operations, security and sizing](#kops): running brokers in production, authentication and authorization, quotas, monitoring, partition and capacity planning, and the tools used to rebalance and diagnose a cluster.
