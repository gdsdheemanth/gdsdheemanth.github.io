This section is for engineers who already read the Spark UI and now have to run Spark jobs as a service: someone must be told when a run is slow, a streaming query falls behind, or a cost doubles, and someone must explain last Tuesday's failure on Thursday. It assumes [Spark UI mastery](#ui) (stages, tasks, SQL tab, streaming tab), [Execution model and scheduling](#sched) (jobs, stages and tasks as the units that events describe) and [Streaming fundamentals](#ssbasics) for the progress-report fields used in the listener topic.

**What you will be able to do afterwards**

- Explain what an event log contains, how rolling and compaction work, which defaults changed in Spark 4.0, and size and secure a History Server.
- Pull stage, task and executor data from the REST API and build an automatic job-health report (skew, retries, GC) from it.
- Stand up the on-prem stack: Spark metrics sinks, Prometheus scraping, Grafana dashboards and Alertmanager rules, and choose a metrics namespace that survives across runs.
- Write `SparkListener`, `QueryExecutionListener` and `StreamingQueryListener` code that exports telemetry, and place OpenTelemetry in the picture honestly: what Spark does and does not emit.
- Turn on JSON logs, search them by their context fields, branch on error conditions instead of message text, and know when sparkMeasure, Dataflint or Sparklens earn their place.

**The mental model.** Spark records what it does on one internal stream: the **listener bus**, a queue of events such as "task 17 of stage 4 finished". Everything in this section is a consumer of that stream or of the gauges that Spark keeps beside it. The **event log** writes the stream to disk so that a finished application can be replayed. The **REST API** serves the live or replayed state as JSON. The **metrics system** samples gauges and counters on a timer and pushes them to sinks, or exposes them for a scraper. **Listeners** are your own code on the same bus. **Logs** carry the free-text side. None of these replaces the UI: the UI is for a person looking at one run, these are for machines looking at all runs.

[[fig:metrics_eventlog]]

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## After the job: event logs and the REST API

When a job has finished, the UI on port 4040 is gone with the driver. Two facilities fix that. The event log keeps the raw history on shared storage so a long-lived History Server can rebuild the UI; the REST API turns the same data into JSON so scripts can judge a run without a human. They share one data model, so what you learn about one transfers to the other.

### Event logs and the History Server

::: plain
An event log is the flight recorder of an application. The cockpit display (the live UI) disappears when the plane lands, but the recorder kept every reading. The History Server is the investigator's machine that plays the recording back and shows the cockpit as it was, hours or weeks later.
:::

**What it is.** With `spark.eventLog.enabled=true` the driver registers an `EventLoggingListener` on the listener bus. Every scheduler and SQL event (application start, job start and end, stage submitted and completed, task end with its metrics, executor added and removed, SQL execution start and end with the plan description, streaming query progress) is serialized as one JSON line and appended to a file under `spark.eventLog.dir`. The directory must be shared storage that the driver can write and the History Server can read: HDFS, MinIO or any S3-compatible bucket, or an NFS mount. The default is `file:///tmp/spark-events`, which on a cluster means a folder on the driver's machine that nobody else can see, so every production deployment sets this explicitly.

**Why the History Server exists.** The live UI keeps its data in the driver's heap and dies with the application. The **History Server** (`sbin/start-history-server.sh`, port 18080, `spark.history.fs.logDirectory` pointing at the same folder) lists every application found in that directory. When you open one it **replays** the log through the same status listeners the live UI uses, fills an `AppStatusStore`, and renders the familiar Jobs, Stages, SQL and Executors tabs. The same server answers `/api/v1/` for finished applications.

**Rolling event logs.** A single file per application is a problem for a streaming job that runs for months: the file grows without bound, every History Server refresh has to re-read it, and one corrupt tail can hide days of history. With rolling enabled the driver writes a **directory** `eventlog_v2_<appId>/` containing an `appstatus_<appId>` marker and a series of `events_<n>_<appId>` files; when the current file reaches `spark.eventLog.rolling.maxFileSize` a new one starts. On Spark 4.3.0 a plain local session with only `spark.eventLog.enabled` and `spark.eventLog.dir` set produced exactly this layout, with files named `events_1_<appId>.zstd`: rolling and zstd compression are both on by default now. In Spark 3.x both were off by default, which is why old runbooks still say "set `spark.eventLog.compress`".

| Setting | Meaning | Notes |
|---|---|---|
| `spark.eventLog.enabled` | Write the log at all | Default `false`; turn it on everywhere |
| `spark.eventLog.dir` | Where to write | Default `file:///tmp/spark-events`; use shared storage |
| `spark.eventLog.rolling.enabled` | One directory of rolled files | On by default in Spark 4 |
| `spark.eventLog.rolling.maxFileSize` | Size at which a new file starts | `128m` by default |
| `spark.eventLog.logStageExecutorMetrics` | Add per-stage peak executor memory metrics | Default `false`; worth enabling for memory tuning |
| `spark.history.fs.logDirectory` | Directory the server scans | Must equal the writers' `eventLog.dir` |
| `spark.history.store.path` | Keep parsed data on local disk | Default none (in memory); restarts reuse it |
| `spark.history.fs.cleaner.enabled` | Delete old logs | Default `false`; set it with `.maxAge` |
| `spark.history.fs.eventLog.rolling.maxFilesToRetain` | Keep only N rolled files per application | Triggers compaction of the rest |

**Compaction.** For long applications the History Server can **compact** old rolled files: it rewrites them without events that no longer affect the UI (for example task events of finished jobs whose stages are already summarised). The documentation is explicit that compaction is lossy, so you cannot recover discarded events afterwards. Use it for streaming queries that must stay inspectable, not for batch jobs whose full history you may want for a post-mortem.

> **Pitfall:** An unwritable or missing `spark.eventLog.dir` does not always stop the job. Depending on the setup it fails at start or silently produces no history. Check the first few lines of the driver log for `EventLoggingListener`, and test a trivial job on every new cluster profile.

> **Tip:** Treat the event log directory as a product: one bucket or HDFS path per environment, a lifecycle rule or cleaner so it does not grow forever, read access for the History Server only, and an alert when the newest file is older than your longest expected run.

::: deeper
**Size and cost of replay.** Event logs scale with the number of tasks, not with data volume. A job with 200,000 tasks and rich SQL metrics writes hundreds of megabytes of JSON before compression. The History Server's replay uses `spark.history.fs.numReplayThreads` (default 25% of cores) and keeps results in memory unless `spark.history.store.path` is set. With a store path it persists the parsed application to a local disk store (a key-value database) and reuses it after a restart, so a restart no longer re-parses every log. Give the server heap through `SPARK_DAEMON_MEMORY` (default `1g`, too small for big applications) and `spark.history.ui.maxApplications` to bound what is listed.

**Listing is not loading.** The provider scans the directory on an interval (`spark.history.fs.update.interval`), builds a lightweight listing, and only loads an application fully on first open. That is why the application list is fast and the first click on a big application is slow. A running application appears as incomplete until its `appstatus` marker or final event marks it finished; if the driver is killed with `kill -9` the application stays "incomplete" until the server's inprogress cleanup treats it as abandoned.

**Security.** The History Server enforces the same access-control lists as the live UI when `spark.history.ui.acls.enable=true`: only the owner and the users in `spark.history.ui.admin.acls` may open an application. Event logs include SQL text, file paths and sometimes literal values, so reading rights to the bucket are reading rights to your queries. Keep the History Server behind your normal single sign-on proxy.

**Version note.** On Spark 4.x event logging is enabled with compression and rolling by default when you turn logging on; check the migration guide for the exact set of changed defaults before relying on old tuning notes, and set the values explicitly in your platform's default `spark-defaults.conf` so behaviour does not depend on the version.

> **Interview:** "A job from last week is slow now and the app is gone. What do you do?" Model answer: "Open the History Server for both runs and compare the SQL tab plans, the stage summaries and the shuffle and spill metrics. If more than a UI comparison is needed, I read the task quantiles from the REST API for both runs and diff the median and max per stage. That tells me whether the data grew (all tasks slower, bigger input), skewed (max far above median) or the cluster changed (more executor loss, longer scheduling delay). This only works because event logging is enabled by default in our platform config; I would also check the log was not compacted if it was a streaming query."
:::

::: check
?? Why do rolling event logs help a streaming application?
A single file would grow without bound and each History Server refresh would have to re-read it. Rolling writes a directory of size-capped files, and compaction can discard events that no longer matter.

?? A finished application does not appear in the History Server. Name three causes.
The writer's `spark.eventLog.dir` differs from the server's `spark.history.fs.logDirectory`; the driver could not write the log (permissions or missing directory); the application is still listed as incomplete because the driver was killed before it wrote its final event, or the scan interval has not yet picked it up.

?? What do you gain from `spark.history.store.path`?
The server stores the parsed application on local disk, so restarts reuse it instead of re-reading every log, and memory use drops.
:::

::: resources
- Docs: [Monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · official: event log, History Server and REST API settings
- Article: [Spark Internals stories: The event log](https://vinodkc.github.io/sparklearning/ui-metrics/event_log_and_history_server.html) · Vinod KC on how the log is written and replayed
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · reference for the `spark.eventLog.*` family
- Repo: [Apache Spark source, EventLoggingListener](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/EventLoggingListener.scala) · the writer side
- Repo: [Apache Spark source, FsHistoryProvider](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/deploy/history/FsHistoryProvider.scala) · listing, replay and compaction
:::

### The REST API and job-health reports

::: plain
The UI is a shop window; the REST API is the back door where the same stock is handed out as parcels you can count. You do not read the parcels yourself: a script opens each one and tells you which look wrong.
:::

**What it is.** The live UI (port 4040, 4041 and so on for further applications on the same host) and the History Server (port 18080) both serve JSON under `/api/v1/`. The responses are built from the same `AppStatusStore` that draws the UI, so numbers match what you see on screen. The core resources are applications, jobs, stages, tasks, executors, storage (cached RDDs), and SQL executions. A few calls cover most automation:

```text
GET /api/v1/applications
GET /api/v1/applications/{appId}/stages?status=complete
GET /api/v1/applications/{appId}/stages/{stageId}/{attempt}/taskSummary?quantiles=0.5,0.99
GET /api/v1/applications/{appId}/executors
```

On Spark 4.3.0 the first call returned the application id and name, the stage list returned one JSON object per stage with task counts, and `taskSummary` returned arrays with one value per requested quantile for `duration`, `executorRunTime`, `jvmGcTime`, `resultSize` and the shuffle and input metrics. All four calls worked against a local session without extra configuration.

**How to turn it into a health report.** The pattern is the same everywhere: for every finished application, list the stages, ask for `taskSummary` at the median and a high quantile, and compute ratios. A max-to-median ratio above about 10 for `duration` marks skew; a high `jvmGcTime` share of `executorRunTime` marks memory pressure; non-zero `numFailedTasks` or a stage with `attemptId` above zero marks fetch failures or instability. Store the result per job name and date so the next run can be compared with its own past rather than with a fixed limit.

| Question | Where to look in the API | Healthy sign |
|---|---|---|
| Skew in a stage | `taskSummary` quantiles of `duration` and shuffle read | Max within a few times the median |
| Memory pressure | `jvmGcTime` against `executorRunTime`, spill fields | GC well under 10% of run time |
| Instability | Failed or killed tasks, stage `attemptId`, executors removed | None, or rare |
| Data growth | Input and shuffle bytes per stage across days | Steady with the business |
| Wasted capacity | Executors idle time, `totalCores` against active tasks | Cores busy during stages |

> **Pitfall:** The History Server serves finished applications only after it has loaded them, so the first call for a big application can take long and time out. Build in retries and run reports after a delay rather than the moment a job ends. For a job that must be judged immediately, have the job itself call its own live API before it exits.

> **Tip:** The API does not need the driver to be reachable by scripts if you use the History Server: pointing every automation at `:18080` means jobs on YARN or Kubernetes (whose UI proxy changes every run) need no special handling.

::: deeper
**API shape.** Responses are generated by the `ApiRootResource` and its sub-resources in `org.apache.spark.status.api.v1`, which read through `AppStatusStore`. The `quantiles` parameter is computed over the tasks stored for the stage; for stages with more tasks than `spark.ui.retainedTasks` (default 100,000) the store keeps only a sample, so on huge stages the quantiles are approximate. The same retention rules (`spark.ui.retainedJobs`, `spark.ui.retainedStages`) apply to the live API. A long streaming application therefore shows only recent jobs.

**Executor memory metrics in Prometheus form.** When `spark.ui.prometheus.enabled=true`, the driver UI serves executor metrics in Prometheus text format at `/metrics/executors/prometheus`. On Spark 4.3.0 a local session returned lines such as `metrics_executor_JVMHeapMemory_bytes`, `metrics_executor_MinorGCCount_total` and `metrics_executor_totalCores`, each labelled with `application_id`, `application_name` and `executor_id`. This is the lowest-effort way to get executor memory and GC into Prometheus: it needs no `metrics.properties` and no sink class, only the UI port.

**Authentication and proxies.** When the UI is behind `spark.ui.filters` or the YARN proxy, scripts must send the same credentials. On Kubernetes without an ingress the driver UI is only reachable inside the cluster; most platforms therefore run the History Server as the one stable address.

> **Interview:** "How would you detect skew across every pipeline without opening the UI?" Model answer: "Every application writes an event log. A nightly job lists new applications on the History Server, reads `taskSummary` for each stage with quantiles 0.5 and 0.99, and writes the ratio into a table with the job name and date. An alert fires when a stage over a minimum duration has a ratio above a threshold, and the table also gives a trend. The same loop catches failed tasks and high GC with no extra instrumentation in the jobs."
:::

::: check
?? Which API call gives you data for a skew check, and what do you compare?
`.../stages/{id}/{attempt}/taskSummary?quantiles=0.5,0.99`: compare the high quantile (or max) of task duration or shuffle read against the median.

?? Why point automation at the History Server instead of the driver's port 4040?
The History Server has a stable address and also serves finished applications; the driver UI moves with every run and disappears when the application ends.

?? What is `/metrics/executors/prometheus` and what enables it?
A Prometheus-format endpoint on the driver UI with executor memory, GC and core metrics; it needs `spark.ui.prometheus.enabled=true`.
:::

::: resources
- Docs: [REST API reference](https://spark.apache.org/docs/latest/monitoring.html#rest-api) · endpoints, query parameters and the metric list
- Docs: [Web UI](https://spark.apache.org/docs/latest/web-ui.html) · what each UI field means, for reading the JSON
- Repo: [Spark REST resources](https://github.com/apache/spark/tree/master/core/src/main/scala/org/apache/spark/status/api/v1) · `ApiRootResource` and the resource classes
- Article: [The Internals of Spark Core: Metrics](https://books.japila.pl/apache-spark-internals/metrics/) · how the metrics system and its sources are wired
:::

## While the job runs: metrics, listeners and logs

History tells you what happened. Monitoring tells you what is happening, and it has to work without a person watching. This group covers the three live channels: numeric metrics that a time-series database stores, events that your own code receives, and log lines that a search platform indexes. The first channel is the on-prem stack most teams run (Prometheus, Grafana, Alertmanager); the second is how you add OpenTelemetry or lineage; the third is where errors arrive.

### The metrics system and the Prometheus and Grafana stack

::: plain
Think of the metrics system as the dashboard gauges of a car. Each part of Spark (the JVM, the scheduler, the block manager, each executor) is a **source** with gauges. A **sink** is the cable that carries the readings out to the garage's monitoring screen. Prometheus is the screen that records them every few seconds, Grafana draws them as graphs, and Alertmanager is the alarm that calls you when a reading stays red.
:::

**What it is.** Spark's metrics system is built on the Dropwizard (Codahale) metrics library and is configured by `conf/metrics.properties` or, equivalently, by Spark properties that start with `spark.metrics.conf.`. It has four ideas:

- **Instance**: the role that owns the metrics: `master`, `worker`, `driver`, `executor`, `applications` (standalone master only). Settings are written per instance or with `*` for all.
- **Source**: a producer of metrics inside an instance. On the driver these include `JvmSource` (heap, GC, threads), `DAGScheduler` (jobs, stages, message processing time), `BlockManager` (memory and disk used), `LiveListenerBus` (queue sizes, dropped events) and `ExecutorMetrics` (the memory metrics the REST API also shows; `spark.metrics.executorMetricsSource.enabled` is on by default). Executors add task counters, shuffle bytes, GC time and filesystem read and write bytes. Structured Streaming adds per-query gauges when `spark.sql.streaming.metricsEnabled=true`.
- **Sink**: where metrics go: `JmxSink`, `GraphiteSink`, `StatsdSink`, `CSVSink`, `Slf4jSink`, `GangliaSink` (needs an extra build) and `PrometheusServlet`.
- **Namespace**: the prefix of every metric name. By default it is the application id, which changes with every run; `spark.metrics.namespace` replaces it with a stable name such as the job name.

**Wiring the Prometheus servlet.** `PrometheusServlet` is the simplest sink because it needs no external agent: the driver's UI port serves the text format that Prometheus reads. The sink is enabled with properties, which can sit in `spark-defaults.conf` or on the `spark-submit` command line:

```properties
spark.ui.prometheus.enabled=true
spark.metrics.namespace=orders_daily
spark.metrics.conf.*.sink.prometheusServlet.class=org.apache.spark.metrics.sink.PrometheusServlet
spark.metrics.conf.*.sink.prometheusServlet.path=/metrics/prometheus
```

On Spark 4.3.0 these settings made the driver UI answer at `/metrics/prometheus` with names such as `metrics_orders_daily_driver_DAGScheduler_job_activeJobs_Value` (349 distinct series names in a bare local session with a streaming query), and at `/metrics/executors/prometheus` with `metrics_executor_JVMHeapMemory_bytes` and similar lines. Without `spark.metrics.namespace` the same names carried the application id (for example `metrics_local-1796071972858_driver_...`), so every run would create a new set of series.

| Sink | Direction | Good for | Watch out |
|---|---|---|---|
| `PrometheusServlet` | Pull from the driver UI port | Long-lived drivers, Kubernetes with pod discovery | Port moves per run on YARN; short jobs may end before a scrape |
| `JmxSink` | Pull through a JMX exporter agent | Teams with an existing JMX tool chain | Extra agent and config per JVM |
| `GraphiteSink` | Push on a period | Short batch jobs: data leaves before the job ends | Naming and storage design on the Graphite side |
| `StatsdSink` | Push over UDP | Existing StatsD relays | UDP loses data silently |
| `CSVSink` | Local files | Debugging only | Files on the executor disk |
| `Slf4jSink` | Into the log | Quick look without infrastructure | Noisy; logs are not a metrics store |

**Choosing pull or push.** Prometheus pulls, so it must know where to look. On Kubernetes this is easy: label driver pods and let pod discovery or a `PodMonitor` find them while they run. On YARN the driver lives on a node and port that change with each run, so a pure scrape model is awkward; teams use push sinks (Graphite or StatsD into a relay that Prometheus can read), a Pushgateway for batch results, or a service-discovery file written by the submit wrapper. Short jobs also have a timing problem: a 40-second batch can finish between two 30-second scrapes, so for batch use push, or write end-of-run figures to a table.

[[fig:metrics_stack]]

**What to put on the dashboard.** One Grafana board per pipeline family, with the same few panels:

- **Capacity and health**: executor count, active tasks against total cores, JVM heap used and GC time per executor, `LiveListenerBus` queue size and dropped events.
- **Work**: shuffle read and write bytes, spill, task failures, job and stage counts.
- **Streaming**: input rate against processing rate, batch duration, state rows, offsets behind the latest.
- **Freshness**: age of the newest output partition, written by the job itself as a metric.

**Alerting rules that pay off.** Alert on symptoms of user harm, not on every gauge. Promote a rule to a page only when someone can act on it:

| Signal | Rule shape | Why |
|---|---|---|
| Run duration | Over a multiple of its own seven-day median | Catches growth, skew and regressions |
| Streaming lag | Processing rate below input rate for N batches, or offsets behind | The query will never catch up |
| Executor loss | More than X removed per hour | Memory kills or reclaimed nodes |
| Dropped listener events | Above zero for a sustained time | The UI, event log and metrics are now wrong |
| Freshness | No new output beyond the expected cadence | Silent failure |

> **Pitfall:** Default namespaces and per-run labels create high-cardinality series. A fleet that runs 500 jobs a day with the application id in the metric name leaves 15,000 stale series families a month. Set `spark.metrics.namespace`, and keep the run id as a label only where you must compare two runs.

> **Tip:** Alert on the absence of data too. A crashed driver sends no metrics, so a rule that only checks values stays quiet. Use a freshness or "no samples for N minutes" rule per job.

::: deeper
**Where the code lives.** `MetricsSystem` (`org.apache.spark.metrics`) reads the configuration, instantiates sources and sinks by reflection from the `class` property and starts a reporter per sink on its configured period. The servlet sink does not push: it registers a handler on the UI's Jetty server, so it exists only while the UI exists and shares its authentication. That is why `spark.ui.enabled=false` also removes the endpoint.

**Metric naming.** Dropwizard names are dotted (`driver.DAGScheduler.job.activeJobs`); the servlet converts them to Prometheus form, and a gauge becomes two lines (`_Number` and `_Value`), while a timer or histogram expands into percentile and rate series (`_50thPercentile`, `_99thPercentile`, `_Count`, `_FifteenMinuteRate`). The executor endpoint instead uses Prometheus conventions (`_bytes`, `_total`, `_seconds_total`) and labels. Choose one family per dashboard and do not mix them.

**Executor metrics.** The executor samples JVM heap, off-heap, direct and mapped pools, process-tree memory (when `spark.executor.processTreeMetrics.enabled` is set) and GC counters on every executor heartbeat by default, or every `spark.executor.metrics.pollingInterval` milliseconds when that is set above its default of `0`. The heartbeat to the driver carries the peaks, and the driver keeps per-stage maxima that appear in the UI, the REST API and, with `spark.eventLog.logStageExecutorMetrics`, the event log. This is the data for choosing container memory sizes instead of guessing; see [Memory management](#memory).

**JMX route.** With `JmxSink` Spark registers its metrics as MBeans. A Prometheus JMX exporter running as a Java agent (`-javaagent:` through `spark.driver.extraJavaOptions` and `spark.executor.extraJavaOptions`) turns MBeans into scrape output, and also covers JVM internals Spark does not export. Rewrite rules in the exporter control names, which helps when many teams share one Prometheus.

> **Interview:** "Design monitoring for 300 daily Spark jobs on-prem." Model answer: "Event logs to HDFS or MinIO with a History Server for post-mortems. Metrics through the Prometheus servlet on Kubernetes (pod discovery) and push sinks on YARN, with a stable namespace per job so series do not multiply. Grafana boards per pipeline family and Alertmanager rules on duration against own history, streaming lag, executor loss and freshness. A nightly REST-API report covers skew and retries per stage. Alerts route to the owning team through labels from the submit wrapper, and every alert links to its run in the History Server."
:::

::: check
?? Why set `spark.metrics.namespace` for production jobs?
By default metric names contain the application id, which changes every run and creates endless new series; a stable namespace keeps one series per job.

?? Why can a pure Prometheus scrape miss a short batch job?
The driver, and its endpoint, can start and end between two scrapes; use a push sink or write end-of-run figures to a store.

?? What is the difference between `/metrics/prometheus` and `/metrics/executors/prometheus`?
The first is the `PrometheusServlet` sink serving Dropwizard metrics; the second is a UI endpoint for executor memory and GC metrics, enabled by `spark.ui.prometheus.enabled`.
:::

::: resources
- Docs: [Monitoring and instrumentation: Metrics](https://spark.apache.org/docs/latest/monitoring.html#metrics) · instances, sources, sinks and the full metric list
- Article: [The Internals of Spark Core: Metrics](https://books.japila.pl/apache-spark-internals/metrics/) · `MetricsSystem`, sources and sinks in the code
- Docs: [Prometheus overview](https://prometheus.io/docs/introduction/overview/) · pull model, alert rules, Pushgateway
- Repo: [Prometheus JMX exporter](https://github.com/prometheus/jmx_exporter) · the Java agent for MBeans
- Docs: [Grafana documentation](https://grafana.com/docs/grafana/latest/) · dashboards and alerting
- Repo: [Spark metrics source](https://github.com/apache/spark/tree/master/core/src/main/scala/org/apache/spark/metrics) · sinks and sources
:::

### Listeners, OpenTelemetry and custom telemetry

::: plain
A listener is a reporter you place at the door of the Spark newsroom. Whenever news happens (a job ends, a micro-batch finishes) it hears the announcement and can phone it in anywhere you like. The metrics system measures gauges on a timer; a listener sees each event as it happens, with its details.
:::

**Three listeners, three sources.** The table summarises what each one receives and what it is for.

| Listener | Language | Receives | Typical use |
|---|---|---|---|
| `SparkListener` | JVM (Scala, Java) | Application, job, stage, task, executor and block manager events | Cost per job, task skew, executor churn, custom audit |
| `QueryExecutionListener` | JVM | `onSuccess` and `onFailure` per DataFrame action with the `QueryExecution` and duration | Row counts, plan capture, lineage |
| `StreamingQueryListener` | Python and JVM | Query started, progress (per micro-batch), idle, terminated | Lag, rates, state size, failure alerts |

Register a JVM listener with `spark.extraListeners` (a class on the classpath, instantiated at startup) or `spark.sql.queryExecutionListeners` for the SQL one. A streaming listener is added in code with `spark.streams.addListener(...)` and works from Python:

[[fig:metrics_listeners]]

```python
from pyspark.sql.streaming import StreamingQueryListener
out = []
class L(StreamingQueryListener):
    def onQueryStarted(self, e): out.append("start")
    def onQueryProgress(self, e):
        p = e.progress
        out.append((p.name, p.numInputRows, p.durationMs.get("triggerExecution")))
    def onQueryIdle(self, e): pass
    def onQueryTerminated(self, e): out.append(("term", e.exception))
spark.streams.addListener(L())
# rate source, 1-second trigger: ['start', ('rt', 0, 219), ('rt', 50, 210), ('rt', 50, 158)]
```

On Spark 4.3.0 a `rate` source at 50 rows per second with a one-second trigger produced a start event and then one progress event per batch with the row count and the trigger execution time in milliseconds. In a real pipeline the callback would send values to your metrics client: `p.inputRowsPerSecond`, `p.processedRowsPerSecond`, the offsets in `p.sources`, and `p.stateOperators` (rows and memory), plus an alert when `onQueryTerminated` carries an exception.

**Where OpenTelemetry fits.** OpenTelemetry (OTel) is a vendor-neutral standard for metrics, traces and logs, with a Collector that receives, transforms and forwards telemetry. Spark has no built-in OpenTelemetry sink, so you connect it in one of three ways, from least to most effort:

1. **Collector scrapes Spark.** Run an OTel Collector with its Prometheus receiver pointed at the driver's `/metrics/prometheus` and `/metrics/executors/prometheus`, and export onward in OTLP or to Prometheus remote write. Spark is unchanged; you gain one pipeline for every service, including routing and filtering.
2. **Java agent on the JVMs.** Attach the OpenTelemetry Java agent (`-javaagent:` in `spark.driver.extraJavaOptions` and `spark.executor.extraJavaOptions`) for JVM and library instrumentation and trace context. Test the overhead and which libraries it instruments before enabling it fleet-wide.
3. **Your own listener.** A `SparkListener` or `StreamingQueryListener` that uses the OTel SDK to emit a span per job or stage and metrics per batch. This is the only route to Spark-semantic signals such as stage duration or lag as OTel data, and it is code you own and maintain.

The honest summary for an interview: OTel is the transport and data model, Spark's own metrics and events are the content, and the glue (Collector scrape, agent or listener) is something you build. **Lineage** works the same way: OpenLineage's Spark integration is a listener that emits dataset-level events from query plans.

> **Pitfall:** Listener callbacks run on Spark's own threads. A slow HTTP call in `onTaskEnd` or `onQueryProgress` blocks the queue behind it. The `LiveListenerBus` then fills and **drops events**, and the UI, the event log and the other listeners silently lose data. Hand the event to a bounded in-memory queue and return; send from another thread and drop your own telemetry first.

> **Tip:** A Python `StreamingQueryListener` runs in the driver's Python process and is called through Py4J or Spark Connect; keep it small and wrap the export in a try block so a telemetry failure never touches the query.

::: deeper
**The bus.** `LiveListenerBus` holds several named `AsyncEventQueue`s (`appStatus`, `eventLog`, `executorManagement`, `shared`). Your `spark.extraListeners` classes go to the shared queue. Each queue has a capacity (`spark.scheduler.listenerbus.eventqueue.capacity`, default 10,000) and drops events when full, logging a warning and counting drops in the `LiveListenerBus` metrics. Dropped events in the `appStatus` queue produce wrong UI numbers; in the `eventLog` queue they produce a damaged history. Monitoring the drop counter is therefore worth an alert.

**`QueryExecutionListener` limits.** It fires for actions run through the Dataset API and SQL, with the final `QueryExecution`, so you can read `executedPlan` metrics (rows output by an operator) as well as the duration. It does not see individual tasks, does not fire for RDD-only code, and its callbacks run synchronously on the thread that ran the action.

**Streaming progress fields.** `StreamingQueryProgress` carries `batchId`, `numInputRows`, `inputRowsPerSecond`, `processedRowsPerSecond`, `durationMs` (with `addBatch`, `triggerExecution`, `latestOffset` and more), `eventTime` (the watermark), `stateOperators` and `sources` with start and end offsets. What each field means and what to do when it grows is covered in [Operating and tuning streaming queries](#ssops).

> **Interview:** "Streaming query processed rate is under input rate. How would you have found out before users did?" Model answer: "A `StreamingQueryListener` forwards input and processed rates, batch duration and offsets behind to our metrics store per query name. The alert is processed below input for N consecutive batches, or batch duration above the trigger interval. The listener is tiny, hands data to a queue and never blocks the callback. The same listener alerts on `onQueryTerminated` with an exception so a dead query is not discovered by missing data."
:::

::: check
?? Why must listener callbacks return quickly?
They run on Spark threads fed by a bounded queue; slow callbacks fill it and Spark drops events, which corrupts the UI and event log.

?? Does Spark ship an OpenTelemetry sink?
No. You scrape the Prometheus endpoints with a Collector, attach the OTel Java agent, or write a listener that uses the OTel SDK.

?? Which listener gives per-batch lag metrics for streaming?
`StreamingQueryListener`, through the progress event.
:::

::: resources
- Docs: [Monitoring streaming queries](https://spark.apache.org/docs/latest/streaming/apis-on-dataframes-and-datasets.html#monitoring-streaming-queries) · progress, listeners and the dashboards
- Docs: [StreamingQueryListener API](https://spark.apache.org/docs/latest/api/python/reference/pyspark.ss/api/pyspark.sql.streaming.StreamingQueryListener.html) · Python callbacks
- Docs: [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/) · receivers, processors, exporters
- Docs: [OpenLineage Spark integration](https://openlineage.io/docs/integrations/spark/) · lineage through a listener
- Repo: [SparkListener source](https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/scheduler/SparkListener.scala) · event types and the interface
:::

### Logs, error conditions and third-party tools

::: plain
Metrics tell you that something is wrong; logs and errors tell you why. Free-text logs are like a shoebox of receipts, readable only by whoever stares at them. Structured logs are the same receipts filed in labelled folders: you ask for "everything from this error class" and get exactly that. Error conditions go one step further: each kind of mistake gets a fixed name, like a product code, so software can react without reading prose.
:::

**Structured logging.** Spark 4.0 added a JSON log layout. When `spark.log.structuredLogging.enabled=true` each log line is one JSON object with a timestamp, level, logger, message and a `context` map of fields (often called **MDC**, mapped diagnostic context, in log4j) carrying identifiers such as the error class. On Spark 4.3.0 an ANSI cast failure produced a line of this shape (shortened):

```text
{"ts": "2026-12-01 02:23:49.226", "level": "ERROR", "logger": "SQLQueryContextLogger",
 "msg": "[CAST_INVALID_INPUT] The value 'x' of the type \"STRING\" cannot be cast ... SQLSTATE: 22018",
 "context": {"errorClass": "CAST_INVALID_INPUT"}, "exception": {"class": "Py4JJavaError", ...}}
```

A log platform (Loki, Elasticsearch, OpenSearch or Splunk) can index these fields, so searches become filters on `context.errorClass`, `level` and `logger` instead of regular expressions on a message. The payoff is on executors: with logs from a few hundred containers, "all ERROR lines with this error class for this application" becomes a one-line query. Ship executor logs off the node (YARN log aggregation, a Kubernetes log agent) because containers disappear.

**Error conditions and SQLSTATE.** Spark 4 errors carry a stable **error condition** (formerly "error class"), a message built from a template and an optional five-character **SQLSTATE**. In Python every such error is a `PySparkException` and exposes `getCondition()` and `getSqlState()`:

```python
from pyspark.errors import PySparkException
try:
    spark.sql("SELECT CAST('x' AS INT)").collect()   # with ANSI mode on
except PySparkException as e:
    print(e.getCondition(), e.getSqlState())          # CAST_INVALID_INPUT 22018
```

The point is dependable control flow: send a bad-record failure to quarantine, retry on a transient condition, page on an infrastructure one, and never match on message text that changes between versions. The same name appears in the JSON log's `errorClass` field, so one alert rule can cover the exception in code and the line in the logs.

**Third-party tools.** Each one fills a gap the built-ins leave:

| Tool | What it does | Use it when |
|---|---|---|
| sparkMeasure | Collects stage and task metrics around a code block into DataFrames or a sink | Benchmarks, tests and CI performance checks |
| Dataflint | Adds a UI tab and heuristics (skew, small files, spill, idle cores) over the Spark UI data | Teams that want guided diagnosis without deep UI skills |
| Sparklens | Estimated how a job would scale with more executors from its event log | Historic reference; the project is old, so test it against your version first |
| History Server and REST analysis | Your own scripts over event logs | Fleet-wide reports and trends |

> **Pitfall:** JSON logging does not remove the need for levels. Setting executor logs to DEBUG with JSON on multiplies volume and cost. Keep INFO or WARN by default and raise the level for one application when investigating.

> **Tip:** Add your own context to logs (job name, run date, environment) so every line can be joined with the History Server link and the Prometheus labels.

::: deeper
**How the structured fields get there.** Spark 4's logging uses log4j2 with a JSON template layout, and Spark code tags values through `LogKey` and `MDC` helpers in `org.apache.spark.internal` instead of splicing them into message text. That is what lets a field such as the error class land in `context`.

**Error conditions in the source.** Conditions are defined in a JSON file in Spark's `common/utils` module, each with a message template, optional sub-conditions and a SQLSTATE. Python exceptions map to the JVM ones in `pyspark.errors`, and `getMessageParameters()` returns the placeholder values, for example the offending column name.

**Event log versus logs versus metrics.** Use each for what it is good at: metrics for "is it healthy now", event log and REST for "what did the run do", logs for "why did this task fail". A common production gap is joining them; solve it by putting the application id and job name on all three.

> **Interview:** "A pipeline fails with a cast error once a month. How do you make it self-healing?" Model answer: "Catch the `PySparkException`, branch on `getCondition()` (`CAST_INVALID_INPUT` here), and route the batch to a quarantine path while the job continues, instead of parsing messages. Better is to avoid the failure by parsing with `try_cast`, counting rejects as a metric and alerting on a reject ratio. JSON logs keep the original error class searchable for the owners."
:::

::: check
?? What does `getCondition()` return and why is it better than message matching?
The stable error condition name (such as `CAST_INVALID_INPUT`); it does not change when message wording changes.

?? How do you find all errors of one kind from one application across hundreds of executors?
Ship logs off the nodes with structured logging on, and filter on the context fields (error class, application) in the log platform.

?? When would you reach for sparkMeasure rather than the UI?
When you want numbers for a code block inside a test or benchmark and need them as data, not screenshots.
:::

::: resources
- Repo: [sparkMeasure](https://github.com/LucaCanali/sparkMeasure) · stage and task metrics around any block of code
- Repo: [Dataflint](https://github.com/dataflint/spark) · UI tab with performance heuristics
- Docs: [Error conditions and SQLSTATE](https://spark.apache.org/docs/latest/sql-error-conditions.html) · catalogue of condition names
- Docs: [PySparkException](https://spark.apache.org/docs/latest/api/python/reference/api/pyspark.errors.PySparkException.html) · `getCondition`, `getSqlState`, `getMessageParameters`
- Repo: [Sparklens](https://github.com/qubole/sparklens) · the older scalability estimator
- Docs: [Spark migration guide](https://spark.apache.org/docs/latest/core-migration-guide.html) · changed defaults and logging notes per release
:::

## Wrap-up

### Cheat sheet

| Need | Answer |
|---|---|
| See a finished application | `spark.eventLog.enabled` + `spark.eventLog.dir` on shared storage, History Server on 18080 |
| Event log layout | Rolling directory `eventlog_v2_<appId>/` with `events_<n>_<appId>` files; compressed by default on Spark 4 |
| Bound a long-running log | Rolling file size and History Server compaction (lossy) |
| History Server restarts slowly | `spark.history.store.path` to keep parsed data on disk |
| JSON for automation | `/api/v1/applications/...` on the UI or History Server |
| Skew from the API | `taskSummary?quantiles=0.5,0.99`: compare high quantile to median |
| Metrics sink config | `metrics.properties` or `spark.metrics.conf.*` |
| Prometheus from Spark | `PrometheusServlet` at `/metrics/prometheus`, plus `/metrics/executors/prometheus` with `spark.ui.prometheus.enabled` |
| Stable metric names | `spark.metrics.namespace` |
| Short batch jobs | Push sinks, or write run figures to a table |
| Streaming metrics | `StreamingQueryListener` progress, `spark.sql.streaming.metricsEnabled` |
| Per-job events | `SparkListener` via `spark.extraListeners`; `QueryExecutionListener` for actions |
| Do not block listeners | Hand work to a queue; dropped bus events corrupt UI and logs |
| OpenTelemetry | No built-in sink: Collector scrapes Prometheus endpoints, Java agent, or your own listener |
| Searchable logs | `spark.log.structuredLogging.enabled=true`, filter on context fields |
| React to errors | `PySparkException.getCondition()` and `getSqlState()` |
| Compare runs | Duration against own history, not a fixed limit |
| Alert on absence | Freshness or "no samples" rule per job |

### Practice

::: try
**1. Event log hygiene.** A platform team's jobs leave no usable history. List what you would check and set so every application is replayable a month later, on HDFS.
:::

?? Answer to 1
Enable `spark.eventLog.enabled=true` and set `spark.eventLog.dir` to an HDFS directory (not the default `file:///tmp/spark-events`) in the cluster's `spark-defaults.conf`. Point `spark.history.fs.logDirectory` of the History Server at the same path and confirm the right users have read and write rights. Keep rolling and compression on, set `spark.history.fs.cleaner.enabled` with a maximum age of at least 30 days, give the server enough `SPARK_DAEMON_MEMORY`, set `spark.history.store.path`, and run a test job to confirm it appears. Alert if the newest log is older than the longest expected run.

::: try
**2. Metrics without churn.** A job fleet exposes Prometheus metrics but Grafana queries are slow and series counts explode. Diagnose and fix.
:::

?? Answer to 2
Metric names contain the application id because the default namespace is the id, so each run creates a new series family. Set `spark.metrics.namespace` to the job name, keep only the series you chart, and use the executor endpoint's labels (`application_id`, `executor_id`) only where a per-run comparison is needed. Move short batch jobs to a push sink so data is not lost, and add rules that alert when a job stops reporting.

::: try
**3. Skew report.** Write the steps of a nightly job that finds skewed stages in yesterday's applications and posts the worst five to the owning team.
:::

?? Answer to 3
List applications from the History Server, filter by end time, and for each completed stage above a minimum duration request `taskSummary` with quantiles 0.5 and 0.99. Compute the high quantile divided by the median for `duration` (and shuffle read), rank by ratio times stage duration so small stages do not dominate, store rows with the job name and date, and send the top five with a link to the stage page. Add retries and a delay for slow History Server loads.

::: try
**4. Production task: streaming lag alert.** A Kafka-fed query sometimes falls hours behind with no alert. Design the telemetry and alert, and name what must not happen inside the callback.
:::

?? Answer to 4
Add a `StreamingQueryListener` that forwards input and processed rates, the `triggerExecution` duration and the source offsets per query name to the metrics store, and reports termination with its exception. Alert when processed rate is below input rate for several consecutive batches, when batch duration exceeds the trigger interval, or when no progress event arrives for a few intervals. The callback must not make blocking network calls: put events in a bounded queue and send from another thread, because a slow callback can cause dropped listener events and wrong UI and logs.

::: try
**5. Self-healing on bad data.** A job fails when a source sends an unparsable number. Make it continue and report the rejects.
:::

?? A solution to 5
Catch `PySparkException` and branch on `e.getCondition()` for known conditions such as `CAST_INVALID_INPUT`, quarantine the affected input and carry on. Prefer parsing with `try_cast`, count the nulls produced against the input count, emit the reject ratio as a metric and alert when it passes a threshold.

### What comes next

The next section, [Profiling CPU, memory and Python](#profiling), goes below the metrics: when a dashboard says an executor is slow or running out of memory, profilers show which function, which object or which Python UDF is responsible.
