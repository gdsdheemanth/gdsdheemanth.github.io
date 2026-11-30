/* deploy section diagrams */
Object.assign(FIGS, {
deploy_yarn: { t: "A Spark application on YARN", cap: "The client submits to the ResourceManager, which starts the ApplicationMaster in a container. In cluster mode the driver lives inside it. The AM asks for executor containers, NodeManagers launch them, and the shuffle service in each NodeManager serves shuffle files.",
  svg: S("dpy1", 336, "Spark on YARN: client, ResourceManager, NodeManagers, ApplicationMaster, executors",
    B(20, 20, 130, 50, "box", ["spark-submit", "client"]) +
    A("dpy1", "M150 45 L230 45") +
    T(190, 36, "1. submit", "sm", "middle") +
    B(232, 20, 230, 50, "pr", ["ResourceManager", "scheduler + queues"]) +
    A("dpy1", "M300 70 L300 92 L130 92 L130 112", "dash") +
    T(140, 86, "2. launch AM container", "sm") +
    B(20, 114, 220, 190, "fill", [""], false) + T(130, 134, "NodeManager 1", "b", "middle") +
    B(36, 150, 188, 64, "sp", ["ApplicationMaster", "driver (cluster mode)"]) +
    B(36, 228, 188, 56, "ka", ["shuffle service", "aux service in NM"]) +
    B(270, 114, 220, 190, "fill", [""], false) + T(380, 134, "NodeManager 2", "b", "middle") +
    B(286, 150, 188, 64, "okf", ["Container", "executor + tasks"]) +
    B(286, 228, 188, 56, "ka", ["shuffle service", "aux service in NM"]) +
    B(520, 114, 220, 190, "fill", [""], false) + T(630, 134, "NodeManager 3", "b", "middle") +
    B(536, 150, 188, 64, "okf", ["Container", "executor + tasks"]) +
    B(536, 228, 188, 56, "ka", ["shuffle service", "aux service in NM"]) +
    A("dpy1", "M130 216 L130 222 L380 222 L380 216", "acc") +
    A("dpy1", "M380 222 L630 222 L630 216", "acc") +
    T(380, 324, "3. AM requests containers (blue), then executors talk to the driver. A NodeManager kills any container over its memory limit.", "sm", "middle")
  ) },

deploy_mem: { t: "One executor container: what the limit includes", cap: "The container or pod limit is heap plus overhead. Overhead covers JVM metadata, thread stacks, direct buffers, off-heap memory and, for PySpark, the Python workers. Exceeding the limit gets the process killed by YARN or by the kernel on Kubernetes.",
  svg: S("dpm1", 290, "Memory layout of an executor container",
    T(20, 22, "Request to the cluster manager = heap + overhead", "b") +
    B(20, 36, 360, 70, "sp", ["spark.executor.memory", "JVM heap: execution, storage, user objects"]) +
    B(380, 36, 100, 70, "ka", ["overhead", "max(10%,384m)"]) +
    B(480, 36, 120, 70, "pr", ["offHeap.size", "if enabled"]) +
    B(600, 36, 140, 70, "okf", ["pyspark.memory", "if set"]) +
    A("dpm1", "M20 126 L740 126", "dash") +
    T(380, 146, "container limit (YARN) or pod memory limit (Kubernetes)", "sm", "middle") +
    B(20, 170, 230, 100, "box", ["Inside the overhead slice", "metaspace, thread stacks,", "direct buffers, netty, native libs"]) +
    B(270, 170, 230, 100, "box", ["Python workers (PySpark)", "one process per task slot;", "not in the heap at all"]) +
    B(520, 170, 220, 100, "fill", ["Symptom when too small", "YARN: container killed", "K8s: OOMKilled, exit 137"])
  ) },

deploy_spot: { t: "Losing a spot node without losing the job", cap: "With decommissioning enabled, a reclaim notice becomes a signal to the executor. It stops taking tasks, copies its shuffle and cached blocks to surviving executors (or fallback storage), reports the move to the driver and exits. Without it the blocks are lost and stages are recomputed.",
  svg: S("dps1", 300, "Executor decommissioning on a spot node",
    B(20, 24, 150, 50, "box", ["Cloud reclaims", "spot node"]) +
    A("dps1", "M170 49 L200 49") +
    B(202, 24, 160, 50, "sp", ["Signal executor", "SIGPWR / pod delete"]) +
    A("dps1", "M362 49 L392 49") +
    B(394, 24, 170, 50, "sp", ["Stop new tasks", "tell driver: draining"]) +
    A("dps1", "M564 49 L594 49") +
    B(596, 24, 144, 50, "okf", ["Exit cleanly", "before kill timeout"]) +
    A("dps1", "M479 74 L479 120") +
    B(300, 122, 360, 56, "ka", ["Migrate blocks", "shuffle files and cached RDD blocks"]) +
    B(20, 200, 190, 70, "okf", ["Peer executor", "receives blocks"]) +
    B(235, 200, 220, 70, "fill", ["Fallback storage", "spark.storage.decommission.", "fallbackStorage.path"]) +
    B(490, 200, 250, 70, "pr", ["Driver (on-demand node)", "updates MapOutputTracker", "reducers fetch from new place"]) +
    A("dps1", "M440 178 L115 200", "acc") +
    A("dps1", "M480 178 L345 200", "dash") +
    A("dps1", "M560 178 L610 200", "acc")
  ) },
});
