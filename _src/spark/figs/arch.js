/* arch section diagrams */
Object.assign(FIGS, {
arch_modes: { t: "Client mode and cluster mode", cap: "In client mode the driver is a process on the machine that ran spark-submit, so the job lives and dies with that machine and every result crosses the network to it. In cluster mode spark-submit only asks the cluster manager to start the driver inside the cluster and can exit; the driver then sits next to the executors.",
  svg: S("arm1", 330, "Client mode versus cluster mode",
    T(190, 22, "Client mode", "b", "middle") +
    T(570, 22, "Cluster mode", "b", "middle") +
    B(14, 40, 170, 150, "box", ["", ""]) + T(99, 62, "Your machine", "b", "middle") + T(99, 78, "gateway or notebook", "sm", "middle") +
    B(30, 96, 138, 40, "sp", ["Driver", "SparkSession"]) +
    B(30, 146, 138, 32, "fill", ["output on screen"], false) +
    B(214, 40, 156, 150, "box", ["", ""]) + T(292, 62, "Cluster workers", "b", "middle") +
    B(228, 96, 128, 34, "okf", ["Executor 1"], false) +
    B(228, 140, 128, 34, "okf", ["Executor 2"], false) +
    A("arm1", "M168 116 L226 113", "acc") +
    A("arm1", "M226 157 L168 125", "acc") +
    T(190, 214, "driver in client JVM or container", "sm", "middle") +
    T(190, 232, "laptop closes: job dies", "sm", "middle") +
    T(190, 250, "good for notebooks and debugging", "sm", "middle") +
    B(394, 40, 130, 100, "box", ["spark-submit", "client machine"]) +
    A("arm1", "M524 90 L560 90") +
    B(564, 40, 186, 250, "box", ["", ""]) + T(657, 62, "Cluster", "b", "middle") +
    B(578, 78, 158, 44, "sp", ["Driver container", "runs main()"]) +
    B(578, 138, 158, 34, "okf", ["Executor 1"], false) +
    B(578, 182, 158, 34, "okf", ["Executor 2"], false) +
    B(578, 226, 158, 34, "okf", ["Executor N"], false) +
    A("arm1", "M657 122 L657 136", "acc") +
    T(459, 170, "can exit once the", "sm", "middle") +
    T(459, 186, "driver is running", "sm", "middle") +
    T(459, 218, "production batch jobs", "sm", "middle") +
    T(459, 234, "YARN can retry the driver", "sm", "middle") +
    T(459, 250, "(Standalone: --supervise)", "sm", "middle")
  ) },

arch_runtime: { t: "Inside the driver and an executor", cap: "Your code calls DataFrame methods; an action reaches the DAGScheduler, which cuts the plan into stages and hands task sets to the TaskScheduler. A SchedulerBackend talks to the cluster manager and sends serialized tasks to executors over RPC. Executors run tasks on a thread pool, keep blocks in their BlockManager and send results, metrics and heartbeats back.",
  svg: S("arr1", 366, "Driver and executor internals",
    B(14, 30, 400, 296, "box", ["", ""]) +
    T(26, 50, "Driver JVM", "b") +
    B(30, 62, 180, 40, "sp", ["Your code", "DataFrame, SQL"]) +
    B(30, 118, 180, 40, "sp", ["Catalyst", "plan + physical plan"]) +
    B(30, 174, 180, 40, "sp", ["DAGScheduler", "stages at shuffles"]) +
    B(30, 230, 180, 40, "sp", ["TaskScheduler", "task sets, locality"]) +
    B(30, 280, 180, 36, "sp", ["SchedulerBackend", "offers, launch"]) +
    A("arr1", "M120 102 L120 116") +
    A("arr1", "M120 158 L120 172") +
    A("arr1", "M120 214 L120 228") +
    A("arr1", "M120 270 L120 278") +
    B(236, 62, 164, 40, "pr", ["BlockManagerMaster", "who holds which block"]) +
    B(236, 118, 164, 40, "pr", ["MapOutputTracker", "shuffle output locations"]) +
    B(236, 174, 164, 40, "pr", ["Web UI + event log", "listener bus"]) +
    B(236, 230, 164, 40, "pr", ["ExecutorAllocation", "dynamic allocation"]) +
    B(440, 30, 306, 296, "box", ["", ""]) +
    T(452, 50, "Executor JVM (one of many)", "b") +
    B(456, 62, 274, 44, "okf", ["Task thread pool", "one running task per core"]) +
    B(456, 122, 274, 44, "okf", ["BlockManager", "cache blocks + shuffle files"]) +
    B(456, 182, 274, 44, "okf", ["Heartbeater", "every 10 s: metrics"]) +
    B(456, 242, 274, 44, "fill", ["Local disks", "spill + shuffle data"]) +
    A("arr1", "M210 298 L432 298 L432 80 L454 80", "acc") +
    T(30, 346, "solid: launch task (serialized)", "sm") +
    A("arr1", "M456 204 L400 204", "dash") +
    A("arr1", "M456 144 L420 144 L420 90 L402 90", "dash") +
    T(250, 346, "dashed: status, results, block reports, heartbeats", "sm")
  ) },

arch_hierarchy: { t: "Application, job, stage, task and waves", cap: "One application contains one job per action. A job is cut into stages at shuffle boundaries and each stage runs one task per partition. With 4 slots a stage of 10 tasks runs in three waves; the last wave leaves slots idle, and the next stage cannot start until the whole stage is done.",
  svg: S("arh1", 330, "Hierarchy of application, job, stage and task with waves",
    B(14, 18, 150, 34, "pr", ["Application"], true) +
    B(14, 66, 150, 34, "sp", ["Job 0 = action 1"], true) +
    B(14, 114, 150, 34, "sp", ["Stage 0 (map side)"], true) +
    B(14, 162, 150, 34, "fill", ["Tasks: 1 per partition"], false) +
    A("arh1", "M89 52 L89 64") + A("arh1", "M89 100 L89 112") + A("arh1", "M89 148 L89 160") +
    T(14, 222, "Slots = executors x cores / task.cpus", "sm") +
    T(14, 240, "Here: 2 executors x 2 cores = 4 slots", "sm") +
    T(14, 258, "Stage 0 has 10 tasks, stage 1 has 3 tasks", "sm") +
    T(14, 276, "Stage 1 starts only when stage 0 is done", "sm") +
    T(14, 294, "(barrier at the shuffle)", "sm") +
    T(360, 30, "time", "sm") +
    A("arh1", "M200 36 L740 36") +
    T(186, 66, "slot 1", "sm", "end") + T(186, 106, "slot 2", "sm", "end") + T(186, 146, "slot 3", "sm", "end") + T(186, 186, "slot 4", "sm", "end") +
    B(196, 48, 70, 28, "sp", ["t0"], false) + B(270, 48, 70, 28, "sp", ["t4"], false) + B(344, 48, 70, 28, "sp", ["t8"], false) +
    B(196, 88, 70, 28, "sp", ["t1"], false) + B(270, 88, 70, 28, "sp", ["t5"], false) + B(344, 88, 70, 28, "sp", ["t9"], false) +
    B(196, 128, 70, 28, "sp", ["t2"], false) + B(270, 128, 70, 28, "sp", ["t6"], false) + T(380, 146, "idle", "sm", "middle") +
    B(196, 168, 70, 28, "sp", ["t3"], false) + B(270, 168, 70, 28, "sp", ["t7"], false) + T(380, 186, "idle", "sm", "middle") +
    T(230, 216, "wave 1", "sm", "middle") + T(304, 216, "wave 2", "sm", "middle") + T(378, 216, "wave 3", "sm", "middle") +
    A("arh1", "M420 112 L452 112", "dash") +
    T(436, 82, "shuffle", "sm", "middle") +
    B(458, 48, 70, 28, "st", ["s1 t0"], false) + B(458, 88, 70, 28, "st", ["s1 t1"], false) + B(458, 128, 70, 28, "st", ["s1 t2"], false) +
    T(493, 186, "slot 4 idle", "sm", "middle") +
    T(493, 216, "stage 1", "sm", "middle") +
    T(640, 70, "Idle slots: add partitions or", "sm", "middle") +
    T(640, 88, "split skewed ones. One slow task", "sm", "middle") +
    T(640, 106, "holds every slot of the stage", "sm", "middle") +
    T(640, 124, "until it ends (straggler).", "sm", "middle")
  ) },

arch_submit: { t: "From spark-submit to running executors", cap: "On YARN the ResourceManager starts an ApplicationMaster container that hosts the driver in cluster mode, and the driver asks for executor containers. On Kubernetes spark-submit creates a driver pod through the API server and the driver then requests executor pods itself. In both cases tasks flow driver to executor directly, never through the cluster manager.",
  svg: S("ars1", 340, "Submission flow on YARN and Kubernetes",
    T(14, 22, "YARN, cluster mode", "b") +
    B(14, 34, 110, 44, "box", ["spark-submit", "client"]) +
    B(150, 34, 130, 44, "pr", ["ResourceManager", "allocates"]) +
    B(306, 34, 150, 44, "sp", ["AM container", "runs the driver"]) +
    B(482, 34, 120, 44, "okf", ["NodeManager", "executor containers"]) +
    A("ars1", "M124 56 L148 56") + T(136, 46, "1", "sm", "middle") +
    A("ars1", "M280 56 L304 56") + T(292, 46, "2", "sm", "middle") +
    A("ars1", "M456 50 L480 50", "dash") + T(468, 46, "3", "sm", "middle") +
    A("ars1", "M380 78 L380 100 L240 100 L240 80", "dash") +
    T(310, 116, "driver asks the RM for executors", "sm", "middle") +
    A("ars1", "M531 78 L531 134 L420 134 L420 80", "acc") +
    T(614, 70, "executors register", "sm") + T(614, 86, "with the driver", "sm") +
    T(14, 168, "Kubernetes, cluster mode", "b") +
    B(14, 180, 110, 44, "box", ["spark-submit", "client"]) +
    B(150, 180, 130, 44, "pr", ["API server", "creates pods"]) +
    B(306, 180, 150, 44, "sp", ["Driver pod", "runs main()"]) +
    B(482, 180, 120, 44, "okf", ["Executor pods", "N pods"]) +
    A("ars1", "M124 202 L148 202") + T(136, 192, "1", "sm", "middle") +
    A("ars1", "M280 202 L304 202") + T(292, 192, "2", "sm", "middle") +
    A("ars1", "M456 202 L480 202", "dash") + T(468, 192, "3", "sm", "middle") +
    A("ars1", "M380 224 L380 262 L215 262 L215 226", "dash") +
    T(298, 278, "driver requests executor pods via the API server", "sm", "middle") +
    A("ars1", "M542 226 L542 300 L400 300 L400 226", "acc") +
    T(640, 250, "tasks and results", "sm", "middle") + T(640, 266, "go driver <-> executor", "sm", "middle") +
    T(640, 282, "directly", "sm", "middle") +
    T(14, 330, "Standalone is similar: the Master launches the driver (cluster mode) and Workers launch executors.", "sm")
  ) }
});
