This section is for readers who already run Structured Streaming queries and want to know what Spark now offers above a single query: a declarative way to define a whole graph of tables, built-in change data capture (CDC), and the old DStream API you may still meet in legacy code. It assumes the micro-batch model, checkpoints and triggers from [Structured Streaming basics](#ssbasics), the operational side from [Operating and tuning streaming queries](#ssops), and the idea of an incremental table from the lakehouse chapter of the Data Engineering course (`index.html#lakehouse`).

**What you will be able to do afterwards**

- Explain what Spark Declarative Pipelines (SDP) manages for you, and what it does not.
- Choose between a streaming table, a materialized view and a temporary view, and write each in Python and SQL.
- Read a pipeline project: the spec file, the `spark-pipelines` commands and the refresh options.
- Read row-level changes from a table with the `CHANGES` clause or the DataFrame `changes()` API.
- Define an Auto CDC flow for SCD Type 1 and Type 2, and explain how a sequencing column handles out-of-order events.
- Write the hand-made alternative (`foreachBatch` plus `MERGE INTO`) and its failure modes.
- Say why DStreams were replaced and how they differ from Structured Streaming.

**The big picture.** Until recently a Spark lakehouse pipeline was a set of scripts. Each edge between two tables was its own streaming query or batch job, with its own checkpoint folder, trigger, retry loop and entry in some scheduler. SDP moves that bookkeeping into Spark: you declare datasets and the queries that fill them, Spark infers the dependency graph and runs it. CDC is the second half of the story. Source databases emit inserts, updates and deletes, and applying them to a target in the right order is the classic place where hand-written pipelines go wrong. Spark 4.2 added a way to read row-level changes and a declarative way to apply them (SCD Type 1); 4.3 added history-preserving SCD Type 2. DStreams, the first streaming API, sit at the end as background: they are legacy, but they explain why Structured Streaming looks the way it does.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Declaring pipelines

A pipeline is a graph, so the first question is how you describe a graph without describing how to run it. The answer is to describe nodes (datasets) and the queries that fill them, and to let the references between queries form the edges. The first topic covers the vocabulary. The second covers the project that holds the definitions and the command line that runs it.

### Datasets, flows and the dependency graph

::: plain
Think of a spreadsheet. You write a formula in each cell that refers to other cells, and the spreadsheet works out the order of recalculation by itself. You never write "first compute cell B2, then C5". SDP does this for tables: you write the query that defines each table, and Spark works out what must run first.
:::

**The vocabulary.** The programming guide defines four concepts, and the whole API follows from them.

| Concept | What it is | How it is fed |
| --- | --- | --- |
| Flow | The unit of processing: reads a source, applies logic, writes into one target | Streaming or batch semantics |
| Streaming table | A table plus one or more streaming flows writing into it | Incrementally, only new data |
| Materialized view | A view precomputed into a table | Exactly one batch flow |
| Temporary view | A view scoped to one execution of the pipeline | Not published, used by other flows |

A **pipeline** is the unit of development and execution: a set of flows, streaming tables and materialized views. When you write `CREATE STREAMING TABLE target AS SELECT * FROM STREAM source`, SDP creates the table and, implicitly, a flow that reads new rows from `source` and writes them to `target`. Most datasets have one flow, so the flow stays invisible. The flow becomes visible when you want several sources feeding one table (fan-in), covered below.

**Python and SQL.** In Python the module is `pyspark.pipelines`, conventionally imported as `dp`. A function that returns a DataFrame, decorated with `@dp.table`, `@dp.materialized_view` or `@dp.temporary_view`, defines a dataset named after the function (or after the `name` argument). In SQL the same things are `CREATE STREAMING TABLE`, `CREATE MATERIALIZED VIEW` and `CREATE TEMPORARY VIEW`, with the `STREAM` keyword marking a streaming read.

```python
from pyspark import pipelines as dp
from pyspark.sql import functions as F

@dp.table                      # streaming table: the function does a streaming read
def orders_raw():
    return spark.readStream.format("rate").option("rowsPerSecond", 5).load()

@dp.temporary_view             # visible to other flows, never published
def orders_even():
    return spark.readStream.table("orders_raw").where("value % 2 = 0")

@dp.materialized_view          # batch read, result kept as a table
def order_counts():
    return spark.read.table("orders_raw").groupBy((F.col("value") % 3).alias("k")).count()
```

The decorated functions are not called by you. Spark imports the file, collects the definitions, then calls each function when it plans the graph. The `spark` session is available inside pipeline files without being created: the framework injects it, and assigning `spark = SparkSession.active()` yourself still works. Building your own session with `SparkSession.builder...getOrCreate()` is blocked, because it would mutate session configuration.

[[fig:sdpGraph]]

**Building the graph.** The edges come from the data you read. `spark.readStream.table("orders_raw")` inside `orders_even` makes `orders_even` depend on `orders_raw`; `FROM orders o JOIN customers c` in SQL does the same. Definition order inside a file does not matter, because the graph is resolved only after everything is registered. Spark then runs flows in dependency order and in parallel where branches are independent. A cycle is a validation error.

**Choosing the dataset type.** A streaming table is for data you want to process once and append: ingestion from Kafka or files, event cleaning, anything whose input only grows. It never recomputes old rows, which makes it cheap and also means a wrong row stays wrong until you full refresh. A materialized view is for derived results that may change retroactively, such as an aggregate over the whole table or a join to a dimension that is updated: the framework keeps it correct. A temporary view is for a shared intermediate step, like a cleaning rule that three tables use, without paying to store it.

> **Pitfall:** Pipeline code is evaluated several times, during planning and during runs. A dataset function must only build and return a DataFrame. Calling `collect()`, `count()`, `toPandas()`, `save()`, `saveAsTable()`, `start()` or `toTable()` inside it breaks this contract, and `PIVOT` is not supported in SDP SQL. If you create datasets in a `for` loop, the list you loop over must only ever grow.

> **Tip:** To feed one streaming table from several sources, create it with `dp.create_streaming_table("customers_us")` and attach `@dp.append_flow(target="customers_us")` functions, one per source. In SQL this is `CREATE FLOW ... AS INSERT INTO ... SELECT ... FROM STREAM(...)`. This is the documented way to feed one streaming table from several sources; an Auto CDC target cannot share its table this way.

::: deeper
**What "managed" means.** In a hand-written streaming job you choose `checkpointLocation`, the trigger and the restart policy for every query. In SDP the pipeline spec gives one `storage` directory and the framework keeps the checkpoints for the pipeline's streaming tables under it, so progress persists across runs without per-query configuration. Each `spark-pipelines run` is a bounded execution: it processes what is available, updates each dataset, and ends. Scheduling the next run is your orchestrator's job (see `index.html#design`), which makes SDP an incremental batch framework driven by streaming sources, not a long-lived server.

**Sinks.** Not every target is a table. `dp.create_sink(name=..., format="kafka", options={...})` defines an external destination, and an `@dp.append_flow(target="kafka_sink")` function writes a streaming DataFrame to it. The guide lists the limits: sinks are streaming-only, available only in the Python API, and append-only, and a full refresh resets checkpoints without cleaning results already written. For Kafka, build the `key` and `value` columns in the flow, as in any Kafka write.

**Failure modes.** A flow that reads a missing table or column fails at analysis, and a graph with a cycle fails validation; both are caught by `dry-run` before any data moves. A runtime failure is an ordinary Spark failure of that run; because streaming-table progress is checkpointed under `storage`, the next incremental run continues from the checkpoints rather than rebuilding.

**Relationship to Lakeflow Declarative Pipelines.** The programming model comes from Databricks' Delta Live Tables, now called Lakeflow Declarative Pipelines on Databricks. The open-source SDP keeps the concepts (streaming tables, materialized views, flows) and runs on any Spark cluster through the `spark-pipelines` CLI. The managed Databricks product adds its own runtime, monitoring and enhanced features; do not assume an option documented there exists in open-source Spark, and read the Spark programming guide for what the installed version supports. On Google Cloud, the nearest managed way to run this is to submit the CLI to Dataproc on Compute Engine or to a Kubernetes cluster.

> **Interview:** "Why use SDP instead of a set of structured streaming jobs?" A senior answer: the graph is the product. With separate jobs, dependency order, checkpoint layout, restarts and backfills live in scheduler config and in people's heads. SDP derives order and parallelism from the queries, owns the checkpoints, and offers refresh modes (incremental, selective, full) as first-class operations, so a backfill is a command and not a project. The trade-off is less control: one execution model, restricted code in dataset functions, and a framework that is still young, so I would pilot it on a bounded pipeline and keep latency-critical queries as plain Structured Streaming.
:::

::: check
?? What is the difference between a streaming table and a materialized view?
A streaming table is fed incrementally by one or more streaming flows and processes only new data. A materialized view has exactly one batch flow and is a precomputed result the framework keeps up to date, so it can reflect changes to old input.

?? How does SDP know which dataset to run first?
It infers the graph from what each definition reads (`readStream.table`, `spark.read.table`, `FROM` in SQL), resolves it after all definitions are registered, runs flows in dependency order and in parallel across independent branches, and rejects cycles.

?? Why must a dataset function avoid `count()` or `collect()`?
The code that defines a pipeline is evaluated several times during planning and runs. A dataset function must only return a DataFrame, so it must not trigger actions or write data.
:::

::: resources
- Docs: [Spark Declarative Pipelines guide](https://spark.apache.org/docs/latest/declarative-pipelines-programming-guide.html) · official
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · the engine underneath streaming tables
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · Auto CDC SCD Type 2
- Docs: [Spark Release 4.2.0](https://spark.apache.org/releases/spark-release-4-2-0.html) · CDC and SCD Type 1 Auto CDC
- Docs: [Lakeflow Declarative Pipelines on Databricks](https://docs.databricks.com/aws/en/dlt/) · the product SDP descends from
:::

### The project, the CLI and refreshes

::: plain
A pipeline project is like a build project: source files, a manifest, and a command that builds it. The manifest says where the files are and where to keep state, and the command can first do a "compile only" check before the real build.
:::

**The project.** A pipeline project is a folder of `.py` and `.sql` files plus a YAML spec, conventionally `spark-pipeline.yml` (or `.yaml`). The fields, from the guide:

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Name of the pipeline project |
| `libraries` | yes | Paths of the transformation files, for example a `glob` with `include: transformations/**` |
| `storage` | yes | Directory where checkpoints for the streaming tables are kept |
| `catalog`, `database` | no | Default target for outputs (`schema` works as an alias for `database`) |
| `configuration` | no | Map of Spark configuration properties |

`storage` is the one to think about: it must be durable and reachable from the driver and executors (HDFS, MinIO or another S3-compatible store, or a persistent volume on Kubernetes), because losing it loses the streaming progress of every table. Never point two pipelines at the same `storage`.

**The CLI.** `spark-pipelines` is built on `spark-submit`, so it accepts all `spark-submit` arguments except `--class` and works with every cluster manager: standalone, YARN, Kubernetes, or `--remote sc://host:15002` against a Spark Connect server. Three commands matter.

- `spark-pipelines init --name my_pipeline` generates a project directory with a spec file and example transformations. Delete the examples when you start your own.
- `spark-pipelines dry-run` executes a run that reads and writes no data but catches syntax errors, analysis errors (a table or column that does not exist) and graph errors such as cycles. It is the cheap check to run in CI on every change.
- `spark-pipelines run` launches an execution and monitors it until it completes. `--spec PATH` selects a spec; without it the CLI looks in the current and parent directories for `spark-pipeline.yml` or `.yaml`.

[[fig:sdp_run]]

**Refresh selection.** By default `run` does an incremental update: each streaming table continues from its checkpoint, and each materialized view is brought up to date. Three flags change that.

| Flag | Effect |
| --- | --- |
| `--refresh a,b` | Update only the listed datasets, keeping existing data |
| `--full-refresh a,b` | Clear data and checkpoints of the listed datasets, recompute from scratch |
| `--full-refresh-all` | Full reset and recompute of the whole graph |

`--full-refresh-all` cannot be combined with the other two; `--refresh` and `--full-refresh` can be used together. A full refresh of a streaming table replays its sources, so it only reproduces the table if the source still holds the history: a Kafka topic with expired retention, or a deleted landing folder, makes a full refresh lossy.

> **Pitfall:** Pipeline Python libraries need the `pipelines` extra (`pip install pyspark[pipelines]`). On a plain PySpark install the `spark-pipelines` script starts but fails to import a dependency such as `yaml`. Install the extra on the driver image, not only on a laptop.

> **Tip:** Run `dry-run` in CI and a `run` against a small copy of the sources in a staging catalog. Keep `storage` per environment so a staging run never touches production checkpoints.

::: deeper
**What a run does inside.** The CLI starts a Spark Connect style session, imports each library file in order so decorators and SQL statements register elements in a graph registry, then asks the server to analyse and execute the dataflow graph. The `pyspark.pipelines` package in the installed 4.3.0 wheel contains this machinery (`cli.py`, `api.py`, a graph element registry and a Spark Connect pipeline module), and its public Python API exports `table`, `materialized_view`, `temporary_view`, `append_flow`, `create_streaming_table`, `create_auto_cdc_flow` and `create_sink`. This is also why dataset code must be side-effect free: the same module can be imported more than once.

**Configuration scope.** `@dp.table(..., spark_conf={...})` and `create_auto_cdc_flow(..., spark_conf=...)` accept Spark properties applied while that flow runs, overriding pipeline-level and cluster-level values. This is the place for a per-flow `spark.sql.shuffle.partitions`, not the session builder. Table properties, `partition_cols`, `cluster_by`, `schema` and `format` are accepted by `@dp.table`, so the physical layout of a streaming table is declared with it.

**Retries.** Retry logic lives in the framework and in your orchestrator, not in the dataset code. Because progress is checkpointed per flow, re-running the same command after a failure is safe and continues where each flow stopped. What it does not protect against is a bad definition: a logic change that makes old checkpointed state incompatible needs a full refresh of that dataset, the same rule as for any streaming query (see [Operating and tuning streaming queries](#ssops)).

> **Interview:** "A bug in the silver table logic corrupted three days of rows. How do you fix it with SDP?" Fix the code, `dry-run`, then `spark-pipelines run --full-refresh silver_orders`, which clears that table and its checkpoint and recomputes from the source. Downstream materialized views refresh from the corrected table on the next run. First confirm the bronze source still holds three days of history (Kafka retention or retained files); if it does not, a full refresh would lose data and the fix must be a targeted correction instead.
:::

::: check
?? Which file configures a pipeline project and which fields are required?
`spark-pipeline.yml` (or `.yaml`): `name`, `libraries` and `storage` are required; `catalog`, `database` and `configuration` are optional.

?? What does `spark-pipelines dry-run` catch?
Syntax errors, analysis errors such as missing tables or columns, and graph validation errors such as cycles, without reading or writing data.

?? What is the difference between `--refresh` and `--full-refresh`?
`--refresh` updates the named datasets and keeps existing data; `--full-refresh` clears the data and checkpoints of the named datasets and recomputes them from scratch.
:::

::: resources
- Docs: [Declarative Pipelines guide: CLI and project spec](https://spark.apache.org/docs/latest/declarative-pipelines-programming-guide.html#the-spark-pipelines-command-line-interface) · init, run, dry-run, refresh flags
- Docs: [Submitting applications](https://spark.apache.org/docs/latest/submitting-applications.html) · the arguments the CLI inherits from spark-submit
- Docs: [Spark Connect overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) · what `--remote` talks to
- Repo: [pyspark/pipelines in the Spark source](https://github.com/apache/spark/tree/master/python/pyspark/pipelines) · decorators and CLI
:::

## Change data capture

A CDC feed is a log of what happened to rows in some source: insert this, update that, delete the other. A target table that must mirror the source has to apply that log in the right order, exactly once in effect, and survive duplicates and late events. The next three topics go from reading changes out of a table, to applying a feed declaratively, to the hand-written pattern that Auto CDC replaces.

### Reading row-level changes

::: plain
A bank statement lists every transaction, while a balance shows only where you ended up. Reading changes gives you the statement of a table: which rows were inserted, updated or deleted between two points, instead of just the latest rows.
:::

**What it is.** Spark 4.2 added a CDC reading API: a SQL `CHANGES` clause plus DataFrame, PySpark and Spark Connect equivalents. They return the row-level changes of a table over a version or timestamp range, in batch or as a stream. The 4.2 release notes list the pieces: a DSv2 CDC connector API with analyzer resolution and the SQL clause, the DataFrame and Connect APIs, PySpark `changes()`, an analyzer rule for batch post-processing, streaming row-level post-processing, and `netChanges` support for streaming reads.

**Where the changes come from.** Spark does not compute changes by itself. The table's catalog must implement the connector method `TableCatalog.loadChangelog()`, which is how the PySpark `DataFrameReader.changes()` docstring states the requirement. A format such as Iceberg or Delta can expose its change log through such a connector; a plain Parquet table cannot. So the first question when you plan a CDC read is whether the connector for your table format supports it, and the right place to look is that connector's own documentation.

```python
# Needs a catalog whose connector implements loadChangelog(); not runnable on plain Parquet.
changes = (spark.read
           .option("startingVersion", "10").option("endingVersion", "20")
           .changes("lakehouse.db.customers"))
```

The options select the range (`startingVersion` and `endingVersion` in the PySpark docstring example; timestamps can be used as well) and the processing mode. The result is an ordinary DataFrame, so every transformation, join and sink applies. The streaming equivalent feeds a pipeline with changes as they commit, which is the usual way to build a downstream table from an upstream lakehouse table without scanning it.

**Net changes versus every change.** Between version 10 and version 20 a row may have been inserted, updated three times and deleted. A feed of every change shows all five events, which is what an audit trail needs. A net view collapses them: the row never existed from the reader's point of view, or exists only in its final form. The `netChanges` streaming support in the release notes is about producing this collapsed view, which matters when the consumer only cares about the end state and you want to avoid applying churn.

> **Pitfall:** A CDC read is only as precise as the connector's change tracking. If the table format expires or compacts old snapshots, a `startingVersion` older than what is retained cannot be served, the same way an expired Kafka offset cannot. Pin the retention of your table's history to the longest consumer lag you accept.

::: deeper
**Two kinds of CDC, do not mix them up.** There are two sources of change feeds. The first is the log of an operational database captured by a tool such as Debezium, landing as events in Kafka with an operation code, a before and after image and a position (an LSN or binlog offset). The second is the change log of a lakehouse table itself, which is what `CHANGES` and `changes()` read. Auto CDC, in the next topic, consumes the first kind or any feed with a key, a sequence and optionally a delete marker. The two compose: a pipeline can ingest a Debezium topic into a bronze streaming table, apply it with Auto CDC into a silver table, and a downstream consumer can read silver's own changes with `changes()`.

**Why a post-processing rule exists.** A raw change log from a table format records physical row events: an update is often a delete of the old row plus an insert of the new one. The analyzer rules named in the release notes (batch and streaming "post-processing") turn that physical log into logical row-level changes, so the reader sees an update as an update. Without this step every consumer would have to re-implement pairing of deletes and inserts.

**Delivery guarantees.** Reading changes in a stream follows the usual Structured Streaming rules: offsets and progress are in the checkpoint, so restart resumes and processing is at-least-once into the sink unless the sink is idempotent. Applying changes with a keyed, sequenced upsert, as Auto CDC and `MERGE` do, makes redelivery harmless.

> **Interview:** "How do you propagate changes from table A to table B without rescanning A?" Read A's row-level changes (the `changes()` API or `CHANGES` clause, on a connector that supports it) from the last processed version, and apply them to B with a keyed `MERGE`, or an Auto CDC flow, ordered by a version column. Store the last processed version, or use a streaming read so the checkpoint does it. Mention that it depends on retained history and that deletes must be propagated explicitly.
:::

::: check
?? What must a table's catalog support for `spark.read.changes()` to work?
It must be a Data Source V2 table whose catalog implements `TableCatalog.loadChangelog()`.

?? Which Spark release introduced the `CHANGES` clause?
Spark 4.2, per its release notes, together with DataFrame, PySpark and Spark Connect APIs for reading row-level changes in batch and streaming.

?? Why can reading changes fail with an old starting version?
Change history is only available as long as the table format retains it, so a range older than the retained history cannot be served.
:::

::: resources
- Docs: [Spark Release 4.2.0](https://spark.apache.org/releases/spark-release-4-2-0.html) · the CDC reading and Auto CDC items
- Docs: [PySpark DataFrameReader.changes](https://spark.apache.org/docs/latest/api/python/reference/pyspark.sql/api/pyspark.sql.DataFrameReader.changes.html) · API reference
- Docs: [SPARK-55668 on JIRA](https://issues.apache.org/jira/browse/SPARK-55668) · umbrella issue for CDC
- Docs: [Debezium documentation](https://debezium.io/documentation/) · how operational databases produce change feeds
:::

### Auto CDC: SCD Type 1 and Type 2

::: plain
Imagine a contact book. Type 1 is erasing the old phone number and writing the new one: you only ever know the current number. Type 2 is crossing the old number out with the date and adding the new one below it: you can see what the number was last March. Auto CDC lets you pick which book you keep, and does the erasing and crossing out for you.
:::

**What Auto CDC does.** A change feed describes row events per key. Given a feed, a rule for identifying rows and an ordering rule, Auto CDC maintains a target streaming table that reflects the latest state of each key. For each key, the event with the highest sequence value wins; if no row exists the event inserts it, otherwise it overwrites the row. An event matching the delete condition removes the row. An event whose sequence is older than what has already been applied for its key is discarded, and a re-delivered event converges to the same result, so the source need not be sorted or deduplicated.

**The inputs.** Every flow needs three things.

| Input | Meaning |
| --- | --- |
| `keys` | Columns that identify a row across events (unqualified names, composite allowed) |
| `sequence_by` | Expression ordering events per key; highest value wins |
| `apply_as_deletes` | Optional boolean expression marking delete events |

Plus column selection (`column_list` or `except_column_list`, mutually exclusive) and `stored_as_scd_type`. Without a column list every source column lands in the target, including the operation column, so a feed with an `op` column normally drops it with `except_column_list=["op"]`.

**Requirements.** The guide is strict, and each rule maps to a named error.

- The target must be a streaming table with exactly one input flow; a second flow fails with `AUTOCDC_MULTIPLE_FLOWS_TO_TARGET`, so the fan-in pattern is not available.
- The source must be a streaming read.
- The target must support row-level operations, because Auto CDC applies each micro-batch with a `MERGE`. Its connector must implement the DSv2 `SupportsRowLevelOperations` interface. Spark's built-in file formats, Parquet included, do not, and the start fails with `AUTOCDC_TARGET_DOES_NOT_SUPPORT_MERGE`. Apache Iceberg is the usual choice.
- The catalog's metadata must survive between runs. The default session catalog keeps it only for the session, so a second run against it fails with `LOCATION_ALREADY_EXISTS`; use a persistent catalog.
- The sequencing expression must have an orderable type, never be null (`NULL_SEQUENCE` otherwise) and keep the same type across runs (a change fails with `SEQUENCING_TYPE_DRIFT` and needs a full refresh). Ties within a micro-batch break arbitrarily, so use an expression that is unique per event for a key.

[[fig:sdp_scd]]

**SCD Type 1.** The target holds one current row per key. History is lost by design. This is right for operational mirrors and lookup tables where nobody asks what a value used to be. Spark 4.2 shipped it.

**SCD Type 2.** The target keeps a row per version of each key, bounded by validity columns. Spark 4.3 adds it through Python, SQL and Spark Connect: each key's history is kept as versioned rows bounded by `__START_AT` and `__END_AT`, and the target must be in a catalog supporting DSv2 row-level operations, for example Iceberg. Type 2 is the right model for dimensions you need to join as of a date, such as a customer's region when the order was placed. In Python it is `stored_as_scd_type=2`, plus `track_history_column_list` or `track_history_except_column_list` to choose which columns open a new version when they change. In SQL it is `STORED AS SCD TYPE 2` with a `TRACK HISTORY ON` clause.

```python
from pyspark import pipelines as dp

dp.create_streaming_table("customers_history")
dp.create_auto_cdc_flow(
    target="customers_history", source="cdc_events",
    keys=["id"], sequence_by="version",
    apply_as_deletes="op = 'DELETE'", except_column_list=["op"],
    stored_as_scd_type=2,
)
```

The SQL form attaches the flow to a streaming table (SQL `AUTO CDC` flows are listed in the Spark 4.3.0 release notes, SPARK-57402). The clause order is fixed at the start: `FROM STREAM(source)` first, then `KEYS (...)`, then the rest in any order.

```sql
CREATE STREAMING TABLE customers;
CREATE FLOW customers_cdc AS AUTO CDC INTO customers
FROM STREAM(cdc_events)
KEYS (id)
APPLY AS DELETE WHEN op = 'DELETE'
SEQUENCE BY version
COLUMNS * EXCEPT (op);
```

> **Pitfall:** The key set is part of the flow's persisted state. Renaming, adding, removing or changing the type of a key column between runs fails with `AUTOCDC_INVALID_STATE.KEY_SCHEMA_DRIFT`; the fix is `spark-pipelines run --full-refresh <target>`, which needs the full change history to still exist at the source.

> **Tip:** Choose `sequence_by` from something the source guarantees to increase per key: a commit LSN, a version number or a commit timestamp. An ingestion timestamp is the wrong choice, because it orders events by arrival, which is the order you are trying to correct.

::: deeper
**Reserved columns.** Auto CDC owns the `__spark_autocdc_` prefix. It projects an internal `__spark_autocdc_metadata` column onto the target, and SCD Type 2 adds more, so a source column with that prefix fails when the flow is constructed. When you declare the target's schema separately, the declared schema must currently include the reserved metadata column because it must match the flow output exactly; the combined `CREATE STREAMING TABLE ... FLOW AUTO CDC` form infers it. Letting Auto CDC derive the schema avoids the problem. The 4.3 notes also describe validation of reserved columns, track-history columns and sequencing types at flow definition time.

**Why it is correct with late events.** The sequencing rule applies twice: within a micro-batch (events for a key are ordered by sequence before the merge) and against the state of earlier runs (an event older than the applied state for its key is dropped). That second part is why a stale re-delivery arriving in a later run still loses. The stored per-key sequence is the cost: Auto CDC needs state about the latest sequence seen for each key, kept in the target's metadata column.

**What it does not do.** Deletes are applied when they arrive; a late update with a lower sequence than the delete is dropped only if the delete's sequence is still remembered by the target. Hard-deleting a key and later re-inserting it needs a sequence that is higher than the delete's. Check what your connector does with delete markers before trusting resurrection behavior.

**Type 1 versus Type 2 trade-offs.** Type 2 targets grow with every tracked change, so cost is driven by how many columns you track: tracking a frequently updated `last_seen` column creates a version for every heartbeat. Use the track-history options to limit history to columns whose past values the business cares about.

> **Interview:** "Events from the source arrive out of order and with duplicates. How do you keep the target correct?" Key the target on the business key, order by a source-provided sequence (commit LSN or version), and apply with the rule that the highest sequence per key wins. In SDP that is `create_auto_cdc_flow` with `keys` and `sequence_by`, on a table format with row-level operations; by hand it is the dedupe-then-guarded-MERGE pattern. Late events lose because their sequence is lower than the applied state. I would say explicitly why arrival time is the wrong sequence and how deletes are carried as events.
:::

::: check
?? Which Spark release added SCD Type 2 to Auto CDC, and what columns bound each version?
Spark 4.3 (per its release notes). Each key's history is kept as versioned rows bounded by `__START_AT` and `__END_AT`.

?? Why does an Auto CDC target fail on plain Parquet?
Auto CDC applies micro-batches with `MERGE`, so the target connector must implement DSv2 `SupportsRowLevelOperations`. File formats such as Parquet do not, giving `AUTOCDC_TARGET_DOES_NOT_SUPPORT_MERGE`.

?? What happens to a stale event for key 1 that arrives after version 2 was applied?
It is discarded, because its sequence value is lower than the state already applied for that key.
:::

::: resources
- Docs: [Spark Release 4.3.0](https://spark.apache.org/releases/spark-release-4-3-0.html) · Auto CDC SCD Type 2
- Docs: [Declarative Pipelines guide: Auto CDC](https://spark.apache.org/docs/latest/declarative-pipelines-programming-guide.html#change-data-capture-cdc-with-auto-cdc) · keys, sequencing, requirements, how-tos
- Docs: [SPARK-56249 on JIRA](https://issues.apache.org/jira/browse/SPARK-56249) · Auto CDC in Declarative Pipelines
- Docs: [SPARK-58321 on JIRA](https://issues.apache.org/jira/browse/SPARK-58321) · SCD Type 2 end to end
- Book: [The Data Warehouse Toolkit, slowly changing dimensions](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/books/data-warehouse-dw-toolkit/) · the origin of SCD types
:::

### The hand-written alternative: foreachBatch and MERGE

::: plain
Before a dishwasher, you washed each plate yourself: wipe, rinse, dry, in the right order. `foreachBatch` plus `MERGE` is the hand-washing version of CDC. It works on any engine and any table with `MERGE`, but every step is yours to get right.
:::

**The pattern.** Structured Streaming's `foreachBatch` hands you each micro-batch as a normal DataFrame and a batch id. Inside you can run any batch code, including `MERGE INTO` on a lakehouse table. A correct CDC version has four steps.

1. **Deduplicate within the batch.** One micro-batch can contain several events for the same key. `MERGE` fails or misbehaves if multiple source rows match one target row, so keep only the latest event per key, using `row_number()` over a window ordered by the sequence column descending.
2. **Match on the key.**
3. **Guard with the sequence.** Only apply an update or delete if the incoming sequence is greater than the one stored in the target. This is what makes the job safe against late events and replays.
4. **Handle deletes** explicitly as a `WHEN MATCHED ... THEN DELETE` branch, and do not insert rows whose latest event is a delete.

```python
from pyspark.sql import Window as W, functions as F

def apply_cdc(batch, batch_id):
    w = W.partitionBy("customer_id").orderBy(F.desc("lsn"))
    batch.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn") \
         .createOrReplaceTempView("changes")
    batch.sparkSession.sql("""
      MERGE INTO silver.customers t USING changes s ON t.customer_id = s.customer_id
      WHEN MATCHED AND s.op = 'd' AND s.lsn > t.lsn THEN DELETE
      WHEN MATCHED AND s.lsn > t.lsn THEN UPDATE SET *
      WHEN NOT MATCHED AND s.op != 'd' THEN INSERT *""")

# stream.writeStream.foreachBatch(apply_cdc).option("checkpointLocation", "...").start()
```

The delete branch is guarded with the sequence as well. An unguarded `WHEN MATCHED AND s.op = 'd' THEN DELETE` would let a late delete remove a row that was re-inserted with a newer sequence.

**Why `foreachBatch` is at-least-once.** If the job fails after the `MERGE` commits but before the checkpoint records the batch, the batch is replayed on restart. The sequence guard makes the replay a no-op for updates, which is what turns at-least-once delivery into a correct end state. The `batch_id` argument can additionally be written to a small progress table, or passed as a transaction version to table formats that support idempotent writes, to skip replays outright.

**Comparing the options.**

| | Auto CDC | `foreachBatch` + `MERGE` |
| --- | --- | --- |
| Out-of-order handling | Built in via `sequence_by` | You write the dedupe and guard |
| SCD Type 2 | `stored_as_scd_type=2` (4.3) | Hand-written close-and-insert logic |
| Checkpoints and retries | Managed by the pipeline | You set the checkpoint, orchestrate restarts |
| Flexibility | Fixed semantics, one flow per target | Any logic: custom deletes, side effects, multi-table writes |
| Needs | Row-level-operations catalog, Spark 4.2 or newer | Any table format with `MERGE` |

> **Pitfall:** Dropping the in-batch dedupe is the most common bug. With two events for one key in a batch, `MERGE` raises an error about multiple source rows matching one target row, or, on engines that allow it, applies an arbitrary one.

::: deeper
**State is the real cost.** The guard `s.lsn > t.lsn` works only while the target row exists. If a delete removes the row, a late update with a lower sequence arrives and finds no match, so the `NOT MATCHED` branch inserts it again: a deleted row resurrects. Solutions are soft deletes (keep a tombstone with its sequence and filter it in views), a separate table of delete sequences per key, or a retention window beyond which late events are rejected. Auto CDC stores per-key sequence state for exactly this reason.

**Performance.** `MERGE` cost is dominated by finding target files that contain matching keys. Partition or cluster the target by the key (or a prefix) so the join touches few files, keep micro-batches large enough to amortize the rewrite (a trigger interval of tens of seconds, not hundreds of milliseconds), and compact small files regularly (see [Small files and storage layout](#smallfiles)).

**Multiple sinks and side effects.** `foreachBatch` can also write one batch to several tables or call external systems. That is its remaining advantage over SDP, where a flow has one target.

> **Interview:** "Implement CDC from a Kafka topic into a Delta or Iceberg table." Read the topic with Structured Streaming and parse the change event into key, operation, sequence and payload. In `foreachBatch`, dedupe by key keeping the highest sequence, then `MERGE`: delete when the event is a delete and its sequence is newer, update when matched and newer, insert when not matched and not a delete. State the guarantees: at-least-once delivery turned into an idempotent result by the sequence guard, and the resurrection edge case with a tombstone strategy. Then note that on Spark 4.2 and newer, Auto CDC covers this declaratively when the target has row-level operations.
:::

::: check
?? Why must you deduplicate a micro-batch before MERGE?
Several events for one key would match the same target row, which `MERGE` rejects or resolves arbitrarily. Keeping the latest event per key by sequence avoids it.

?? What does the `s.lsn > t.lsn` guard protect against?
Late or replayed events: a change older than what the target already holds is skipped, so restarts and out-of-order delivery do not overwrite newer data.

?? How can a deleted row come back in a hand-written CDC job?
A late update with a lower sequence finds no target row after the delete, so the not-matched branch inserts it. Tombstones or per-key delete sequences prevent this.
:::

::: resources
- Docs: [Structured Streaming: foreachBatch](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#using-foreach-and-foreachbatch) · the sink hook the pattern uses
- Docs: [Spark SQL MERGE INTO reference](https://spark.apache.org/docs/latest/sql-ref-syntax-dml-merge-into.html) · syntax and requirements
- Docs: [Spark Release 4.2.0](https://spark.apache.org/releases/spark-release-4-2-0.html) · where Auto CDC arrived
- Docs: [Declarative Pipelines guide: Auto CDC how-tos](https://spark.apache.org/docs/latest/declarative-pipelines-programming-guide.html#change-data-capture-cdc-with-auto-cdc) · the declarative replacement
:::

## Legacy DStreams

Spark Streaming with DStreams was the first streaming API in Spark. It is no longer developed, but you will meet it in older codebases, and its design explains choices in Structured Streaming. The topic below covers how it worked and why it was replaced.

### DStreams and receivers

::: plain
A DStream is a conveyor belt cut into fixed-length segments. Every few seconds, whatever has arrived is boxed up as one parcel and handed to an ordinary batch job. It works, but the belt knows only the clock on the wall, not when each item was made, and the first station that receives items must hold them safely until the parcel is cut.
:::

**What a DStream is.** Spark Streaming models a stream as a **Discretized Stream (DStream)**: a continuous sequence of RDDs, one per *batch interval*. You create a `StreamingContext` with that interval (say 5 seconds), define input DStreams and transformations (`map`, `filter`, `reduceByKey`, `window`), register output operations, and start it. For each interval Spark runs the RDD operations on the data that arrived in that slice. The idea comes from the 2013 SOSP paper *Discretized Streams*: treat a streaming computation as a series of small, deterministic batch jobs, so streaming inherits RDD fault tolerance by recomputing lost partitions from lineage, and recovery can be parallel across the cluster.

**Receivers.** Many inputs (sockets, some message systems) are read by a **receiver**, a long-running task occupying a core on an executor. The receiver collects records into blocks every *block interval*, stores them in executor memory and reports the blocks to the driver; the blocks of one batch interval become the partitions of that batch's RDD. Consequences follow directly.

- A receiver pins a core permanently. With N receivers you need more than N cores, or none remain for processing.
- Data held by a receiver and not yet processed lives in memory. Losing the executor can lose it unless the **write-ahead log** is enabled (`spark.streaming.receiver.writeAheadLog.enable`), which writes received data to a fault-tolerant file system such as HDFS, at the price of extra I/O.
- Guarantees depend on the receiver type and the output operation, so end-to-end exactly-once needed careful design. The Kafka direct approach (no receiver, offsets tracked per batch) improved this, and is the idea Structured Streaming later generalized.

[[fig:sdp_dstream]]

**Why they were replaced.** Spark's own streaming guide describes Spark Streaming as the previous generation of the engine: there are no longer updates, it is a legacy project, and Structured Streaming is the newer and easier engine to use. The practical differences are the reasons.

| | DStreams | Structured Streaming |
| --- | --- | --- |
| API | RDD-level functions | DataFrames and SQL, same as batch |
| Optimizer | None (no Catalyst) | Catalyst plans per micro-batch |
| Time | Processing time only | Event time, windows, watermarks |
| State | `updateStateByKey`, `mapWithState`, checkpointed | State store with checkpointed versions |
| Input durability | Receivers, write-ahead log | Replayable sources plus checkpointed offsets |
| End-to-end guarantees | Weaker, depends on receiver and output | Exactly-once with replayable source and idempotent sink |
| Maintenance | Legacy, no updates | Active |

> **Pitfall:** The batch interval must be longer than the average time to process a batch. Otherwise batches queue, scheduling delay grows without bound and memory eventually fills. The same applies to a micro-batch trigger in Structured Streaming.

::: deeper
**Fault tolerance in the paper.** The D-Streams paper argues for recomputation: a stream of immutable RDDs with lineage can be rebuilt after a node failure, and stragglers can be handled by speculation as in batch Spark. The latency floor is the batch interval plus scheduling. Structured Streaming kept the micro-batch core and its determinism argument, and replaced the API (an unbounded table instead of RDD sequences), added event time, and moved to a query planner. The Structured Streaming paper (SIGMOD 2018) gives the reasoning.

**Migration reading guide.** If you inherit a DStream job, map the concepts: the `StreamingContext` batch interval becomes a trigger interval; `updateStateByKey` becomes a `groupBy` aggregation or arbitrary stateful processing (see [Stateful processing](#stateful)); `window(...)` over processing time becomes `window(eventTimeColumn, ...)` with a watermark (see [Event time and watermarks](#eventtime)); the Kafka direct stream becomes `readStream.format("kafka")` with offsets in the checkpoint; the write-ahead log disappears because offsets in the checkpoint give replay. Checkpoints are not shared between the two APIs, so a migration is a cutover from a known offset, not an in-place upgrade.

**Operational signals.** In a DStream job the signs of trouble were rising scheduling delay and processing time near the batch interval; in Structured Streaming the equivalents are input rate versus processing rate and batch duration against the trigger (see [Operating and tuning streaming queries](#ssops)).

> **Interview:** "Why were DStreams replaced?" A senior answer: DStreams exposed RDDs with processing-time semantics only, so no event-time windows, no watermarks and no Catalyst optimization, and exactly-once needed careful receiver and sink design (reliable receivers, write-ahead logs). Structured Streaming keeps the micro-batch model and its recovery argument but presents a stream as an unbounded DataFrame, so the same optimizer, event-time model and state store as batch Spark apply, and replayable sources with checkpointed offsets replace receivers. The guide calls DStreams a legacy project with no further updates.
:::

::: check
?? What is a DStream?
A continuous sequence of RDDs, one per batch interval, produced by a `StreamingContext`.

?? Why do receivers need a write-ahead log?
Received data is held in executor memory until processed, so an executor failure loses it; the log writes it to fault-tolerant storage first.

?? Name three things Structured Streaming provides that DStreams lack.
Event-time windows with watermarks, Catalyst optimization through DataFrames and SQL, and replayable sources with checkpointed offsets for end-to-end guarantees.
:::

::: resources
- Paper: [Discretized Streams](https://people.csail.mit.edu/matei/papers/2013/sosp_spark_streaming.pdf) · SOSP 2013
- Docs: [Spark Streaming (DStreams) programming guide](https://spark.apache.org/docs/latest/streaming-programming-guide.html) · states it is the previous generation, a legacy project
- Paper: [Structured Streaming: A Declarative API for Real-Time Applications in Apache Spark](https://dl.acm.org/doi/10.1145/3183713.3190664) · SIGMOD 2018
- Docs: [Structured Streaming programming guide](https://spark.apache.org/docs/latest/streaming/index.html) · the replacement
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
| --- | --- |
| SDP | Declare datasets; Spark infers the graph, runs it in order and in parallel, manages checkpoints |
| Streaming table | Incremental, one or more streaming flows, `@dp.table` / `CREATE STREAMING TABLE` |
| Materialized view | One batch flow, precomputed result, `@dp.materialized_view` |
| Temporary view | Scoped to one run, not published, `@dp.temporary_view` |
| Fan-in | `create_streaming_table` plus several `@dp.append_flow` functions |
| Dataset code | Return a DataFrame only; no `collect`, `count`, `save`, `start`; `PIVOT` unsupported in SQL |
| Spec | `spark-pipeline.yml`: `name`, `libraries`, `storage` required; `catalog`, `database`, `configuration` optional |
| CLI | `init`, `dry-run` (validates, no data), `run`; built on spark-submit, `--remote` for Connect |
| Refresh | Default incremental; `--refresh`, `--full-refresh a,b`, `--full-refresh-all` |
| Reading changes | SQL `CHANGES` clause and `changes()` API (4.2); needs `loadChangelog()` in the catalog |
| Auto CDC inputs | `keys`, `sequence_by`, optional `apply_as_deletes`, column list, `stored_as_scd_type` |
| Auto CDC rules | Streaming source, streaming-table target, one flow, row-level-operations catalog |
| SCD Type 1 / 2 | 4.2 keeps latest row; 4.3 keeps versions with `__START_AT` and `__END_AT` |
| Out-of-order events | Highest sequence per key wins; stale and duplicate events are dropped |
| Hand-written CDC | Dedupe per key, `MERGE` guarded by sequence, explicit delete branch, mind resurrection |
| DStreams | RDDs per batch interval, receivers, write-ahead log; legacy, replaced by Structured Streaming |

### Practice

::: try
**1. Choose dataset types.** A pipeline ingests an `orders` Kafka topic, cleans it with a rule shared by three tables, and publishes daily revenue per country that must reflect corrected old orders. Which dataset type for each of the three pieces, and why?
:::
?? Answer to 1
Ingest into a streaming table (append-only input, processed once). Put the shared cleaning rule in a temporary view so it is defined once and not stored. Make daily revenue a materialized view, because a batch query over the full orders table keeps results right when old rows change.

::: try
**2. Write an Auto CDC flow.** The source `cdc_events(id, name, version, op)` can arrive out of order and `op = 'DELETE'` marks deletions. Keep full history of name changes. Write the Python.
:::
?? A solution to 2

```python
from pyspark import pipelines as dp

dp.create_streaming_table("customers_history")
dp.create_auto_cdc_flow(
    target="customers_history", source="cdc_events",
    keys=["id"], sequence_by="version",
    apply_as_deletes="op = 'DELETE'", except_column_list=["op"],
    stored_as_scd_type=2,
)
```

The target needs a catalog with row-level operations (for example Iceberg) and Spark 4.3. `version` is the sequence, so stale events lose.

::: try
**3. Production task.** A bug in the silver logic corrupted three days of rows in a pipeline whose bronze source is a Kafka topic with 7 days of retention. Describe the repair and the check you make first.
:::
?? Answer to 3
Check that bronze can supply the history (7 days of retention covers 3 days). Fix the code, `spark-pipelines dry-run`, then `spark-pipelines run --full-refresh silver`, which clears that table and its checkpoint and recomputes it; downstream materialized views refresh on the next run. With only 2 days of retention a full refresh would lose data and a targeted correction would be needed.

::: try
**4. Find the bug.** A `foreachBatch` MERGE deletes on `WHEN MATCHED AND s.op = 'd'` with no sequence guard, and a deleted customer reappears. Explain two bugs and fix them.
:::
?? Answer to 4
First, an unguarded delete lets a late delete remove a newer row; add `AND s.lsn > t.lsn`. Second, after a delete, a late update with a lower sequence finds no match and is inserted, resurrecting the row; keep a tombstone or per-key delete sequence, or reject events older than a retention window. Also dedupe each batch to the latest event per key before the MERGE.

::: try
**5. Interview.** Why would you still pick `foreachBatch` plus `MERGE` over Auto CDC?
:::
?? Answer to 5
When the target format lacks the DSv2 row-level operations Auto CDC needs, when the job runs on a Spark version older than 4.2, or when one batch must write several tables or trigger side effects, since an Auto CDC target takes exactly one flow.

### What comes next

CDC feeds usually arrive through Kafka, so the next section, [Kafka architecture fundamentals](#kbasics), turns to the broker side: topics, partitions, replication and the log structure that gives streaming engines the replayable source this section keeps relying on.
