/* codeorg section diagrams */
Object.assign(FIGS, {
codeorg_layout: { t: "From notebook to package", cap: "The notebook's single cell becomes a package. spark-submit starts a thin entry point; the entry point loads settings, builds the session and wires I/O around pure transforms. Tests import the same transforms without any job code.",
  svg: S("cl1", 290, "Package layout with thin entry point",
    B(20, 24, 150, 56, "pr", ["main.py", "spark-submit target"]) +
    A("cl1", "M170 52 L214 52") +
    B(216, 24, 170, 56, "sp", ["jobs/daily_orders.py", "args, session, wiring"]) +
    A("cl1", "M386 40 L440 40") + A("cl1", "M386 52 L440 92") + A("cl1", "M386 64 L440 150") +
    B(442, 22, 150, 40, "box", ["config.py", "typed Settings"]) +
    B(442, 74, 150, 40, "box", ["io/tables.py", "read, write, merge"]) +
    B(442, 126, 150, 40, "okf", ["transforms/", "pure, unit-tested"], true) +
    B(618, 22, 124, 40, "fill", ["conf/*.toml", "per environment"]) + A("cl1", "M592 42 L616 42") +
    B(618, 74, 124, 40, "fill", ["catalog, HDFS", "MinIO, Kafka"]) + A("cl1", "M592 94 L616 94") +
    B(20, 200, 366, 56, "st", ["tests/", "import transforms and config, no job code needed"]) +
    A("cl1", "M386 228 L516 228 L516 168", "stc") +
    T(380, 282, "dependencies and entry points are declared once in pyproject.toml", "sm", "middle")
  ) },

codeorg_ship: { t: "How code and Python packages reach the executors", cap: "CI builds a wheel for the code and a packed environment for third-party packages, and stores both in an artifact store. spark-submit hands them to the cluster, which unpacks the archive next to every driver and executor process.",
  svg: S("cs1", 300, "Shipping a wheel and a packed environment",
    B(16, 30, 150, 60, "pr", ["CI build", "wheel + env.tar.gz"]) +
    A("cs1", "M166 60 L206 60") +
    B(208, 30, 150, 60, "fill", ["Artifact store", "Nexus, MinIO, HDFS"]) +
    A("cs1", "M358 60 L398 60") +
    B(400, 30, 160, 60, "sp", ["spark-submit", "--py-files, --archives"]) +
    A("cs1", "M560 60 L596 60") +
    B(598, 30, 150, 60, "box", ["YARN or K8s", "cluster manager"]) +
    A("cs1", "M673 90 L673 130") +
    B(430, 134, 318, 140, "okf", [], false) +
    T(589, 156, "on each node, in the work directory", "b", "middle") +
    B(446, 168, 140, 44, "box", ["./environment/", "unpacked env.tar.gz"]) +
    B(598, 168, 138, 44, "box", ["code wheel", "on PYTHONPATH"]) +
    B(446, 222, 290, 44, "sp", ["Python workers run with", "PYSPARK_PYTHON=./environment/bin/python"]) +
    B(16, 134, 372, 140, "fill", []) +
    T(202, 156, "choose one way to ship dependencies", "b", "middle") +
    T(32, 184, "1  Image with everything baked in (Kubernetes)", "sm") +
    T(32, 208, "2  Packed env via --archives (YARN, K8s, standalone)", "sm") +
    T(32, 232, "3  --py-files for small pure-Python code only", "sm") +
    T(32, 256, "4  Same env pre-installed on every node (avoid)", "sm")
  ) },

codeorg_cicd: { t: "A CI/CD pipeline for a Spark job", cap: "Fast checks gate the pull request. After merge the pipeline builds the artifacts once, runs the slower tests, publishes immutable versions and moves a pointer in the orchestrator. Rollback moves the pointer back.",
  svg: S("cc1", 300, "CI/CD stages",
    B(16, 24, 140, 70, "st", ["Pull request", "lint, types,", "unit tests"]) +
    A("cc1", "M156 59 L190 59") +
    B(192, 24, 140, 70, "sp", ["Merge: build", "wheel, env,", "image, once"]) +
    A("cc1", "M332 59 L366 59") +
    B(368, 24, 140, 70, "sp", ["Integration", "small data,", "local or Kind"]) +
    A("cc1", "M508 59 L542 59") +
    B(544, 24, 200, 70, "pr", ["Staging run", "sample day, compare", "with last release"]) +
    A("cc1", "M644 94 L644 134") +
    B(544, 136, 200, 56, "okf", ["Publish version 1.8.2", "immutable in the store"]) +
    A("cc1", "M544 164 L452 164") +
    B(252, 136, 200, 56, "box", ["Orchestrator pointer", "job version = 1.8.2"]) +
    A("cc1", "M252 164 L160 164") +
    B(16, 136, 144, 56, "fill", ["Production", "next scheduled run"]) +
    A("cc1", "M352 192 L352 236 L100 236 L100 194", "dash") +
    T(226, 256, "rollback: set the pointer back to 1.8.1, nothing is rebuilt", "sm", "middle") +
    T(380, 288, "versions are never overwritten, so any past run can be reproduced", "sm", "middle")
  ) },

codeorg_orch: { t: "One run of a scheduled Spark job", cap: "The scheduler creates a run for a logical date, an executor starts the task, the task calls spark-submit and polls the cluster. Spark emits lineage events while it runs; Airflow adds the parent run so a lineage backend can link the two.",
  svg: S("co1", 304, "Airflow, Spark and lineage",
    B(16, 24, 130, 56, "pr", ["Scheduler", "run for ds=11-30"]) +
    A("co1", "M146 52 L186 52") +
    B(188, 24, 130, 56, "fill", ["Executor", "Local, Celery, K8s"]) +
    A("co1", "M318 52 L358 52") +
    B(360, 24, 150, 56, "sp", ["Task", "SparkSubmitOperator"]) +
    A("co1", "M510 52 L550 52") +
    B(552, 24, 190, 56, "box", ["Cluster", "YARN or Kubernetes"]) +
    A("co1", "M627 80 L627 130") +
    B(552, 132, 190, 56, "sp", ["Spark driver + executors", "writes ds partition"]) +
    A("co1", "M552 160 L470 160", "stc") +
    B(280, 132, 190, 56, "st", ["OpenLineage listener", "START, COMPLETE, FAIL"]) +
    A("co1", "M280 160 L200 160", "stc") +
    B(16, 132, 184, 56, "okf", ["Lineage backend", "Marquez, DataHub"]) +
    B(188, 206, 140, 44, "fill", ["Metadata DB", "run + task state"]) +
    A("co1", "M253 80 L253 204", "dash") +
    T(380, 274, "retry or backfill re-runs the same date and overwrites the same partition", "sm", "middle") +
    T(380, 294, "Airflow passes parent run and job name to Spark through spark.openlineage.* settings", "sm", "middle")
  ) },
});
