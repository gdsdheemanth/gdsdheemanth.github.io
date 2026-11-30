This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Beyond the UI

::: plain
The UI is for humans looking at one application. Production needs data you can alert on, trend over months, and query after the fact: did today's run take longer than usual, which job's cost doubled, which streaming query is lagging. Spark offers five layers for this.
:::



### 1. Event logs and the History Server

With `spark.eventLog.enabled=true`, every application writes a log of scheduler and SQL events to `spark.eventLog.dir` (HDFS or object storage). The **History Server** replays these logs as a UI for finished applications. For long-running applications enable **rolling event logs** (`spark.eventLog.rolling.enabled`) so logs do not grow without limit.

### 2. The REST API

The live UI and the History Server expose JSON at `/api/v1/`:

```text
GET /api/v1/applications
GET /api/v1/applications/{appId}/stages?status=complete
GET /api/v1/applications/{appId}/stages/{stageId}/{attempt}/taskSummary?quantiles=0.5,0.75,0.99
GET /api/v1/applications/{appId}/executors
```

This is how platforms build automatic job-health reports, for example flagging stages where the max task time is 10× the median.

### 3. The metrics system

Spark's Dropwizard-based metrics system exports driver, executor, JVM and streaming metrics to **sinks** configured in `metrics.properties` (or `spark.metrics.conf.*` settings): JMX, Graphite, CSV, StatsD, and a Prometheus servlet. Spark 3.0+ also exposes executor metrics in Prometheus format at `/metrics/executors/prometheus` when `spark.ui.prometheus.enabled=true`. Typical dashboards track executor count, active tasks, JVM heap, GC time, shuffle bytes and, for streaming, input rate, processing rate and batch duration.

### 4. Listeners: telemetry in your own code

```python
from pyspark.sql.streaming import StreamingQueryListener

class LagListener(StreamingQueryListener):
    def onQueryStarted(self, e): pass
    def onQueryProgress(self, e):
        p = e.progress
        send_metric("stream.input_rps", p.inputRowsPerSecond, tags={"query": p.name})
        send_metric("stream.processed_rps", p.processedRowsPerSecond, tags={"query": p.name})
        send_metric("stream.batch_ms", p.durationMs.get("triggerExecution", 0), tags={"query": p.name})
    def onQueryIdle(self, e): pass
    def onQueryTerminated(self, e):
        if e.exception: alert(f"query {e.id} failed: {e.exception}")

spark.streams.addListener(LagListener())
```

`SparkListener` (JVM) receives job, stage, task and executor events; `QueryExecutionListener` receives each DataFrame action with its plan and duration. Lineage tools such as OpenLineage are implemented as listeners.

### 5. Logs and error conditions

Spark 4.0 added **structured logging**: with the JSON layout enabled, each log line is a JSON object with fields such as executor id, task id and stage id (MDC context), so log platforms can filter precisely. Errors now carry a stable **error condition** name and SQLSTATE; in Python you can branch on them instead of parsing messages:

```python
from pyspark.errors import PySparkException
try:
    spark.sql("SELECT CAST('x' AS INT)").collect()
except PySparkException as e:
    if e.getCondition() == "CAST_INVALID_INPUT":
        quarantine(...)
```

### Third-party helpers

- **sparkMeasure** collects stage and task metrics around a block of code, handy for benchmarks and tests.
- **Dataflint** adds a performance tab to the Spark UI with heuristics (skew, small files, spill).
- **Sparklens** (older) estimated how a job would scale with more executors.

### What to alert on

| Signal | Why |
|---|---|
| Job duration vs its own history | Catches data growth, skew and regressions |
| Job failure and retries | Retries hide flaky infrastructure until it gets worse |
| Output row counts and freshness | Silent data problems are worse than failures |
| Streaming: processed rate < input rate, offsets behind latest | Falling behind |
| Streaming: state rows growing without bound | Missing watermark or eviction |
| Executor loss rate | Memory problems or spot reclamation |

### Check yourself

::: check
?? How do you see the UI of an application that finished yesterday?
Enable event logs and open the application in the Spark History Server.

?? How would you automatically flag skewed stages across all jobs?
Read task summary quantiles through the REST API (or event logs) and alert when the max is far above the median.

?? What does a StreamingQueryListener give you?
Callbacks for query start, progress (per batch metrics), idle and termination, which you can forward to monitoring and alerting.

?? Why are error conditions better than matching error messages?
They are stable names with SQLSTATE codes, so code and alerts do not break when message text changes.

?? Name three signals worth alerting on for a batch pipeline.
Duration against history, failures and retries, and output row counts or data freshness.
:::

## Topics

The essentials of this area, one topic at a time.

### Event logs and the History Server; rolling event logs

With `spark.eventLog.enabled`, applications write event logs that the History Server replays as a UI after the job ends. Rolling logs keep long-running applications manageable.

### REST API for applications, stages and tasks

`/api/v1/applications/...` returns the same data as the UI as JSON, for automated analysis.

### Metrics system: sinks (Prometheus servlet, JMX, Graphite), sources, namespaces

Configured with `metrics.properties`; exports JVM, executor and streaming metrics to monitoring systems.

### SparkListener and QueryExecutionListener for custom telemetry

Listeners receive events such as job end or query execution, useful for lineage, cost tracking and alerting.

### StreamingQueryListener for streaming metrics

Receives progress events per micro-batch for dashboards and lag alerts.

### Structured logging in JSON (4.0) and searching logs by `MDC` fields

Spark 4.0 can write logs as JSON with fields such as executor and task id, making log search reliable.

### Error conditions with SQLSTATE and `PySparkException.getCondition()`

Errors carry stable names and SQLSTATE codes you can match in code instead of parsing messages.

### Third-party tools: sparkMeasure, Dataflint, Sparklens (legacy), Spark History Server analysis

Collect stage and task metrics programmatically or get performance hints in the UI.

### Event log defaults changed in Spark 4.0

`spark.eventLog.dir` defaults to `/tmp/spark-events`, so set it to shared storage. Since 4.0, event logs are compressed (`spark.eventLog.compress`, zstd codec) and rolled at 128 MB (`spark.eventLog.rolling.enabled`, `spark.eventLog.rolling.maxFileSize`) by default; in 3.x both were off. `spark.history.store.path` lets the History Server keep parsed logs on local disk so restarts do not re-parse everything.
