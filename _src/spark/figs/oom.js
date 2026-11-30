/* oom section diagrams */
Object.assign(FIGS, {
oom_driver: { t: "What fills the driver heap", cap: "The driver is one JVM with 1g by default. Results, broadcast builds, task and map-output bookkeeping, file listings and UI state all grow inside the same heap.",
  svg: S("omd1", 270, "Items stored in the driver heap",
    B(20, 20, 160, 50, "sp", ["Executors", "task results"]) +
    A("omd1", "M180 45 L236 45") +
    B(240, 14, 490, 244, "box", [""]) +
    T(485, 36, "Driver JVM heap (spark.driver.memory, default 1g)", "b", "middle") +
    B(256, 50, 220, 44, "pr", ["collect / toPandas rows", "limit: maxResultSize 1g"]) +
    B(494, 50, 220, 44, "pr", ["Broadcast build side", "rows, not file size"]) +
    B(256, 106, 220, 44, "fill", ["TaskInfo per task", "MapStatus per map task"]) +
    B(494, 106, 220, 44, "fill", ["File listing", "FileStatus per file"]) +
    B(256, 162, 458, 44, "fill", ["UI store: jobs, stages, SQL executions, listeners"]) +
    T(485, 232, "Fix by removing the cause; raise the heap last", "sm", "middle") +
    B(20, 130, 160, 50, "okf", ["write / aggregate", "toLocalIterator"]) +
    A("omd1", "M180 155 L236 155", "dash")
  ) },
oom_container: { t: "What a container is made of", cap: "The cluster manager enforces one limit on the whole process tree. The JVM heap is only the first block; Python workers share the overhead unless pyspark.memory is set.",
  svg: S("omc1", 250, "Container memory layout",
    B(20, 40, 700, 150, "box", [""]) +
    T(370, 30, "Container limit = what YARN or Kubernetes enforces (kill at the edge)", "b", "middle") +
    B(32, 56, 300, 120, "sp", ["Executor heap", "spark.executor.memory", "execution + storage + user", "(OutOfMemoryError here)"]) +
    B(344, 56, 170, 120, "st", ["memoryOverhead", "0.1 x heap, min 384 MiB", "metaspace, stacks,", "Netty, direct buffers"]) +
    B(526, 56, 90, 120, "pr", ["pyspark", ".memory", "unset by", "default"]) +
    B(626, 56, 82, 120, "fill", ["off-heap", "size", "(if", "enabled)"]) +
    B(344, 200, 270, 36, "okf", ["N Python workers (one per busy core)"]) +
    A("omc1", "M470 200 L470 178", "dash") +
    T(110, 214, "Heap full: task error", "sm", "middle") +
    T(722, 214, "Over limit: kill", "sm", "end")
  ) },
oom_group: { t: "Grouped pandas: whole group versus batches", cap: "The plain applyInPandas signature gathers every Arrow batch of a group into one pandas DataFrame. The iterator signature sees one batch at a time.",
  svg: S("omg1", 250, "Plain versus iterator grouped pandas function",
    T(20, 22, "Plain signature: peak memory = whole group", "b") +
    B(20, 34, 90, 36, "sp", ["batch 1"]) + B(118, 34, 90, 36, "sp", ["batch 2"]) + B(216, 34, 90, 36, "sp", ["batch ... n"]) +
    A("omg1", "M306 52 L350 52") +
    B(354, 30, 220, 44, "pr", ["one pandas DataFrame", "all rows of the key"]) +
    A("omg1", "M574 52 L610 52") +
    B(614, 30, 126, 44, "st", ["Python OOM", "or container kill"]) +
    T(20, 128, "Iterator signature: peak memory = one batch + your state", "b") +
    B(20, 140, 90, 36, "sp", ["batch 1"]) + B(118, 140, 90, 36, "fill", ["batch 2"]) + B(216, 140, 90, 36, "fill", ["batch ... n"]) +
    A("omg1", "M110 158 L148 188", "dash") +
    B(120, 190, 220, 44, "okf", ["function loop", "one batch at a time"]) +
    A("omg1", "M340 212 L390 212") +
    B(394, 190, 200, 44, "okf", ["yield partial result", "memory released"]) +
    T(640, 214, "memory bounded", "sm", "middle")
  ) }
});
