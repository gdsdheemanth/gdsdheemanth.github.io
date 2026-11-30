/* core section diagrams */
Object.assign(FIGS, {
core_pipeline: { t: "One task, one stage: the pull chain", cap: "The task calls iterator on the last RDD of its stage. The call travels down the chain as nested iterators (top arrows); records then flow back up one at a time (bottom arrows), so map and filter never materialize anything. Only the ShuffleDependency at the stage edge writes data out.",
  svg: S("cp1", 330, "Nested iterators inside one stage",
    B(20, 20, 150, 50, "box", ["Task", "runs on one thread"]) +
    A("cp1", "M170 45 L206 45") +
    B(208, 20, 170, 50, "sp", ["RDD.iterator(split)", "last RDD of stage"]) +
    B(400, 8, 340, 74, "fill", ["Which path?", "1. persisted: BlockManager.getOrElseUpdate", "2. checkpointed: read checkpoint files", "3. else compute(split)"], true) +
    A("cp1", "M378 45 L398 45") +
    B(20, 130, 150, 54, "box", ["ShuffledRDD", "reads fetched blocks"]) +
    B(210, 130, 150, 54, "sp", ["filter", "MapPartitionsRDD"]) +
    B(400, 130, 150, 54, "sp", ["map", "MapPartitionsRDD"]) +
    B(590, 130, 150, 54, "box", ["Source RDD", "HadoopRDD or similar"]) +
    A("cp1", "M210 148 L172 148", "dash") +
    A("cp1", "M400 148 L362 148", "dash") +
    A("cp1", "M590 148 L552 148", "dash") +
    A("cp1", "M172 170 L208 170", "acc") +
    A("cp1", "M362 170 L398 170", "acc") +
    A("cp1", "M552 170 L588 170", "acc") +
    T(190, 124, "next()", "sm", "middle") +
    T(380, 124, "next()", "sm", "middle") +
    T(570, 124, "next()", "sm", "middle") +
    T(380, 208, "dashed: the request travels toward the source. Solid: one record travels back through every function.", "sm", "middle") +
    A("cp1", "M95 70 L95 128", "dash") +
    B(20, 236, 330, 70, "okf", ["Same stage, same thread", "no buffer between filter and map", "memory use stays flat per record"], true) +
    B(400, 236, 340, 70, "pr", ["Stage edge: ShuffleDependency", "map output must be written to disk,", "because the next stage reads all map tasks"], true)
  ) },

core_events: { t: "From action to task result: the scheduling loop", cap: "The calling thread only posts an event and waits. The DAGScheduler's single event loop builds stages, the task scheduler matches tasks to free cores, executors run them, and every status update comes back as another event on the same loop.",
  svg: S("ce1", 380, "Job submission and task completion loop",
    B(20, 20, 150, 54, "box", ["Action thread", "runJob, waits on JobWaiter"]) +
    A("ce1", "M170 47 L206 47") +
    B(208, 20, 200, 54, "sp", ["DAGScheduler event loop", "JobSubmitted: one thread"]) +
    A("ce1", "M408 47 L444 47") +
    B(446, 20, 294, 54, "sp", ["Stages and task binary", "ShuffleMapStage, ResultStage, broadcast"]) +
    A("ce1", "M593 74 L593 108") +
    B(446, 110, 294, 54, "st", ["TaskSchedulerImpl", "TaskSet, TaskSetManager, pool tree"]) +
    A("ce1", "M446 137 L410 137") +
    B(208, 110, 200, 54, "st", ["Scheduler backend", "free cores, resource offers"]) +
    A("ce1", "M308 164 L308 204") +
    T(318, 190, "LaunchTask over RPC", "sm") +
    B(208, 206, 200, 54, "okf", ["Executor", "launchTask: TaskRunner thread"]) +
    A("ce1", "M208 233 L172 233") +
    B(20, 206, 150, 54, "box", ["Task code", "deserialize, run, serialize"]) +
    A("ce1", "M95 260 L95 300 L208 300", "dash") +
    B(208, 280, 200, 40, "fill", ["StatusUpdate", "result, metrics, accumulators"]) +
    A("ce1", "M408 300 L752 300 L752 47 L742 47", "dash") +
    T(430, 292, "CompletionEvent: back to the event loop", "sm") +
    T(20, 350, "Direct result: inside the status update. Indirect: stored in the executor BlockManager and fetched by TaskResultGetter.", "sm")
  ) },

core_memory: { t: "Memory inside one executor", cap: "The unified region is shared by execution and storage with a movable boundary: execution may evict cached blocks, storage may not evict execution. Inside it, N running tasks each get between 1/(2N) and 1/N of the execution pool. Tungsten pages are addressed by a 64-bit value.",
  svg: S("cm1", 360, "Unified memory split, per task share and page address",
    T(20, 24, "Executor JVM heap (spark.memory.fraction of heap minus reserved)", "b") +
    B(20, 36, 720, 64, "box", [""]) +
    T(380, 54, "Unified region: execution and storage share one pool", "b", "middle") +
    B(30, 62, 390, 32, "sp", ["Execution: shuffle, joins, sorts, aggregations"], false) +
    B(430, 62, 300, 32, "okf", ["Storage: cached blocks, broadcast"], false) +
    A("cm1", "M425 80 L405 80", "acc") +
    T(380, 118, "execution can push the boundary left, evicting cached blocks down to the storage floor", "sm", "middle") +
    T(20, 150, "Execution pool with N = 4 running tasks", "b") +
    B(20, 160, 175, 40, "st", ["Task 1"], false) + B(205, 160, 175, 40, "st", ["Task 2"], false) +
    B(390, 160, 175, 40, "st", ["Task 3"], false) + B(575, 160, 165, 40, "st", ["Task 4"], false) +
    T(380, 222, "each task may grow to 1/N of the pool, and is guaranteed 1/(2N) before it must wait or spill", "sm", "middle") +
    T(20, 262, "Tungsten page address (64 bits)", "b") +
    B(20, 272, 120, 40, "pr", ["13 bits", "page number"]) +
    B(140, 272, 440, 40, "fill", ["51 bits: offset inside the page"], true) +
    T(600, 297, "up to 8,192 pages per task", "sm") +
    T(20, 342, "On-heap pages are long arrays; off-heap pages are raw memory. Sorters and hash maps ask TaskMemoryManager for pages.", "sm")
  ) },

core_listener: { t: "The control plane: events, queues and consumers", cap: "Scheduler components post events to LiveListenerBus. Each group of listeners has its own bounded queue and thread, so a slow consumer overflows only its own queue and drops events there.",
  svg: S("cl1", 330, "LiveListenerBus queues and listeners",
    B(20, 30, 170, 40, "sp", ["DAGScheduler"], false) +
    B(20, 90, 170, 40, "st", ["TaskSchedulerImpl"], false) +
    B(20, 150, 170, 40, "okf", ["Executor allocation"], false) +
    A("cl1", "M190 50 L250 100") + A("cl1", "M190 110 L250 110") + A("cl1", "M190 170 L250 125") +
    B(252, 70, 150, 80, "box", ["LiveListenerBus", "post() is async"]) +
    A("cl1", "M402 90 L450 52") + A("cl1", "M402 105 L450 110") + A("cl1", "M402 120 L450 170") + A("cl1", "M402 135 L450 230") +
    B(452, 30, 150, 40, "fill", ["appStatus queue"], false) +
    B(452, 90, 150, 40, "fill", ["eventLog queue"], false) +
    B(452, 150, 150, 40, "fill", ["executorManagement"], false) +
    B(452, 210, 150, 40, "fill", ["shared queue"], false) +
    A("cl1", "M602 50 L622 50") + A("cl1", "M602 110 L622 110") + A("cl1", "M602 170 L622 170") + A("cl1", "M602 230 L622 230") +
    B(624, 30, 116, 40, "pr", ["AppStatus"], false) +
    B(624, 90, 116, 40, "pr", ["EventLogging"], false) +
    B(624, 150, 116, 40, "pr", ["Allocation mgr"], false) +
    B(624, 210, 116, 40, "pr", ["Your listener"], false) +
    T(20, 290, "AppStatusListener fills the store behind the UI and /api/v1. EventLoggingListener writes the event log that the History Server replays.", "sm") +
    T(20, 310, "A full queue drops events and logs: Dropping event from queue ...", "sm")
  ) }
});
