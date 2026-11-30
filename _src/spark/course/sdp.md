This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### From scripts to declarations

::: plain
A typical lakehouse pipeline is a graph of tables: raw events feed a cleaned table, which feeds several aggregates. Written by hand, each edge is a streaming query or batch job with its own checkpoint location, trigger, retry logic and scheduling dependency. **Spark Declarative Pipelines (SDP)**, added in Spark 4.1 and derived from Databricks' Delta Live Tables (now Lakeflow Declarative Pipelines), lets you declare *what* each dataset contains and have Spark work out *how* to keep them up to date.
:::

[[fig:sdpGraph]]

### Datasets and flows

- **Streaming table**: a table fed incrementally by one or more streaming flows (append-style processing of new data).
- **Materialized view**: a table whose contents are defined by a batch query and kept up to date by the framework.
- **Temporary view**: an intermediate result used within the pipeline but not published.
- **Flow**: the query that moves data into a dataset.

Spark reads the definitions, infers the dependency graph from which datasets reference which, and runs flows in dependency order and in parallel where possible, managing checkpoints and retries itself.

```python
from pyspark import pipelines as dp
from pyspark.sql import functions as F

@dp.table          # streaming table fed by a streaming read
def orders_bronze():
    return (spark.readStream.format("kafka")
            .option("kafka.bootstrap.servers", "broker:9092").option("subscribe", "orders").load())

@dp.materialized_view
def daily_revenue():
    return (spark.read.table("orders_silver")
            .groupBy(F.to_date("ts").alias("d")).agg(F.sum("amount").alias("revenue")))
```

The same can be written in SQL (`CREATE STREAMING TABLE ...`, `CREATE MATERIALIZED VIEW ...`). A project has a spec file (conventionally `spark-pipeline.yml`) and is managed with the **`spark-pipelines` CLI**: `init` scaffolds a project, `dry-run` validates the graph without running it, and `run` executes it. The CLI is built on `spark-submit`, so it works with any cluster manager.

> **Tip:** Check the Declarative Pipelines programming guide for the exact decorator names and options in your Spark version; this API is new and evolving with each quarterly release.

### Change data capture in Spark 4.2 and 4.3

CDC pipelines apply a stream of inserts, updates and deletes from a source system to a target table. Two additions matter:

- **Reading changes** (4.2): the SQL `CHANGES` clause and matching DataFrame and Connect APIs read row-level changes between versions of a table whose catalog tracks changes, in batch or streaming.
- **Auto CDC flows** in Declarative Pipelines: declare that a target should apply a change feed, with a key and a **sequencing column** that orders events (a commit timestamp or log sequence number). Spark 4.2 supports **SCD Type 1** (keep only the latest version of each row). Spark 4.3 adds **SCD Type 2** (keep full history with validity ranges), including SQL syntax such as `STORED AS SCD TYPE 2` and `TRACK HISTORY ON` columns; the target must be a table format that supports row-level operations, such as Iceberg.

The sequencing column is what makes CDC correct with out-of-order delivery: an older update arriving late must not overwrite a newer one.

### The hand-written equivalent

Before Auto CDC (and on platforms without it), the standard pattern is `foreachBatch` plus `MERGE`:

```python
from pyspark.sql import Window as W

def apply_cdc(batch, batch_id):
    w = W.partitionBy("customer_id").orderBy(F.desc("lsn"))
    latest = batch.withColumn("rn", F.row_number().over(w)).filter("rn = 1").drop("rn")
    latest.createOrReplaceTempView("changes")
    batch.sparkSession.sql("""
      MERGE INTO silver.customers t USING changes s ON t.customer_id = s.customer_id
      WHEN MATCHED AND s.op = 'd' THEN DELETE
      WHEN MATCHED AND s.lsn > t.lsn THEN UPDATE SET *
      WHEN NOT MATCHED AND s.op != 'd' THEN INSERT *""")
```

Being able to write and explain this is still expected in interviews: dedupe to the latest change per key in the batch, guard updates with the sequence number, and handle deletes.

### DStreams: the legacy API

Spark Streaming (DStreams) modelled a stream as a sequence of RDDs, one per batch interval. It had no event-time windows or watermarks, no Catalyst optimization, receivers that needed write-ahead logs to avoid data loss, and weaker end-to-end guarantees. It is legacy; know the differences in case an interviewer asks why Structured Streaming replaced it.

### Check yourself

::: check
?? What does Spark Declarative Pipelines manage for you?
The dependency graph between datasets, execution order and parallelism, checkpoints and retries, based on declared streaming tables, materialized views and flows.

?? What is the difference between a streaming table and a materialized view in SDP?
A streaming table is fed incrementally by streaming flows; a materialized view is defined by a batch query whose result the framework keeps up to date.

?? Why does a CDC flow need a sequencing column?
To order change events per key so a late-arriving older change does not overwrite a newer one.

?? What does SCD Type 2 keep that Type 1 does not?
Full history: each change creates a new row version with validity ranges instead of overwriting the old row.

?? Write the steps of a hand-written CDC MERGE in foreachBatch.
Keep the latest change per key in the batch by sequence number, then MERGE: delete on delete events, update when the incoming sequence is newer, insert when not matched.
:::

## Spark Declarative Pipelines (4.1)

The essentials of this area, one topic at a time.

### Defining datasets: streaming tables, materialized views, temporary views

You declare what each dataset contains (in Python or SQL); Spark decides how and when to update it.

### Flows and the dependency graph Spark builds and runs

Flows move data into datasets; Spark infers the graph from references and runs it in dependency order with parallelism.

### Pipeline project spec and the `spark-pipelines` CLI

A `spark-pipeline.yml` describes the project; `spark-pipelines init`, `run` and `dry-run` manage it, built on top of `spark-submit`.

### Checkpoints and retries managed by the framework

You do not manage checkpoint locations or restart logic per stream.

### Relationship to Databricks Lakeflow Declarative Pipelines (formerly DLT)

The open-source SDP comes from Databricks' Delta Live Tables, which Databricks now calls Lakeflow Declarative Pipelines.

## CDC

The essentials of this area, one topic at a time.

### Reading row-level changes with the SQL `CHANGES` clause and DataFrame API (4.2)

Query inserts, updates and deletes between versions of a table that supports change tracking, in batch or streaming.

### Auto CDC flows: SCD Type 1 (4.2) and SCD Type 2 with `STORED AS SCD TYPE 2` / `TRACK HISTORY ON` (4.3)

Declare that a target table should apply change events as overwrites (type 1) or keep full history with validity ranges (type 2).

### Out-of-order change events and sequencing columns

A sequencing column (for example a commit timestamp or LSN) tells Spark which change is latest when events arrive out of order.

### Hand-written alternative: `foreachBatch` + `MERGE INTO`

Before Auto CDC, the standard pattern was to dedupe each batch to the latest change per key and MERGE it into the target.

## Legacy DStreams

The essentials of this area, one topic at a time.

### DStreams and receivers: know the differences and why they were deprecated

DStreams model a stream as a sequence of RDDs, with no event-time support, no Catalyst optimization and weaker exactly-once guarantees. Receivers needed write-ahead logs to avoid data loss.

### Discretized Streams paper as background

The original Spark Streaming design: treat a stream as a series of small deterministic batch jobs.
