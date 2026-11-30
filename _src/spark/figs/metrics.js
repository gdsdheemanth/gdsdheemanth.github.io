/* metrics section diagrams */
Object.assign(FIGS, {
metrics_eventlog: { t: "From a running job to the History Server", cap: "The driver's listener bus writes scheduler and SQL events to a rolling event log on shared storage. The History Server replays those files into the same UI and REST API as a live application, and can keep the parsed result on local disk.",
  svg: S("mev1", 270, "Event log write and History Server replay",
    B(20, 40, 150, 60, "pr", ["Driver", "LiveListenerBus"]) +
    A("mev1", "M170 70 L218 70") +
    B(220, 28, 190, 84, "sp", ["EventLoggingListener", "JSON lines, zstd", "rolls at 128m"]) +
    A("mev1", "M410 70 L458 70") +
    B(460, 20, 280, 100, "box", ["Shared storage (HDFS, MinIO)", "eventlog_v2_app-1/", "appstatus_app-1", "events_1_app-1.zstd, events_2 ..."]) +
    A("mev1", "M600 120 L600 156") +
    B(460, 158, 280, 54, "st", ["History Server", "FsHistoryProvider replays logs"]) +
    A("mev1", "M460 185 L420 185", "dash") +
    B(230, 158, 190, 54, "fill", ["history.store.path", "parsed store on disk"]) +
    A("mev1", "M460 205 L190 205 L190 232") +
    B(20, 234, 340, 30, "okf", ["UI of finished apps + /api/v1 JSON"], false) +
    T(560, 142, "compaction drops dead events", "sm", "end") +
    T(20, 140, "Live app serves the same UI and API on port 4040", "sm")
  ) },
metrics_stack: { t: "The on-prem metrics stack", cap: "Prometheus pulls from the driver's servlet endpoints (or from a JMX exporter), Grafana draws dashboards from it, and Alertmanager pages people. Push sinks (Graphite, StatsD) and an OpenTelemetry Collector are alternative routes to a store.",
  svg: S("mst1", 300, "Spark metrics to Prometheus, Grafana and Alertmanager",
    B(20, 24, 190, 140, "pr", ["Spark application", "driver and executors", "Dropwizard sources:", "JVM, DAGScheduler,", "BlockManager, executors"]) +
    A("mst1", "M210 50 L248 50") +
    B(250, 30, 190, 40, "sp", ["PrometheusServlet", "/metrics/prometheus"], false) +
    A("mst1", "M210 94 L248 94", "dash") +
    B(250, 76, 190, 40, "fill", ["JMX sink + exporter", "agent on the JVM"], false) +
    A("mst1", "M210 138 L248 138", "dash") +
    B(250, 122, 190, 40, "fill", ["Graphite / StatsD", "push sinks"], false) +
    A("mst1", "M440 50 L478 90") +
    A("mst1", "M440 96 L478 100", "dash") +
    B(480, 66, 150, 70, "st", ["Prometheus", "scrape, store, rules"]) +
    A("mst1", "M630 85 L668 62") +
    B(670, 30, 80, 44, "okf", ["Grafana"], true) +
    A("mst1", "M630 118 L668 128") +
    B(670, 100, 80, 44, "box", ["Alert-", "manager"], true) +
    A("mst1", "M115 164 L115 252 L248 252", "dash") +
    B(250, 230, 230, 44, "ka", ["OTel Collector", "prometheus receiver, OTLP out"], false) +
    A("mst1", "M480 252 L555 252 L555 138", "dash") +
    T(20, 196, "Solid: pull, Prometheus decides when", "sm") +
    T(20, 216, "Dashed: push sinks and optional routes", "sm")
  ) },
metrics_listeners: { t: "Where each listener gets its events", cap: "Three listener types hang off three different buses. Each callback runs on a Spark thread, so exporters must hand work to a queue and return fast.",
  svg: S("mli1", 300, "SparkListener, QueryExecutionListener and StreamingQueryListener sources",
    B(20, 24, 250, 62, "sp", ["SparkListener", "job, stage, task, executor events"]) +
    B(20, 110, 250, 62, "sp", ["QueryExecutionListener", "onSuccess / onFailure per action"]) +
    B(20, 196, 250, 62, "sp", ["StreamingQueryListener", "start, progress, idle, terminated"]) +
    A("mli1", "M270 55 L330 55") +
    A("mli1", "M270 141 L330 141") +
    A("mli1", "M270 227 L330 227") +
    B(332, 24, 200, 62, "box", ["LiveListenerBus", "async queues, drops if full"]) +
    B(332, 110, 200, 62, "box", ["QueryExecution", "after collect, write, count"]) +
    B(332, 196, 200, 62, "box", ["StreamExecution", "after every micro-batch"]) +
    A("mli1", "M532 55 L592 55") +
    A("mli1", "M532 141 L592 141") +
    A("mli1", "M532 227 L592 227") +
    B(594, 24, 150, 62, "okf", ["Cost, lineage", "task skew, retries"], false) +
    B(594, 110, 150, 62, "okf", ["Row counts, plan", "duration per action"], false) +
    B(594, 196, 150, 62, "okf", ["Lag, rates, state", "batch duration"], false)
  ) }
});
