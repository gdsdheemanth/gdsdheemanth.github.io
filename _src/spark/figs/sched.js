/* sched section diagrams */
Object.assign(FIGS, {
sched_locality: { t: "Delay scheduling: how the wait steps through locality levels", cap: "A free core is offered to a task set. The task may only start at the strictest level it is still allowed to use; each level that finds no taker costs spark.locality.wait (3 s by default) before the next, looser level opens. A launch at a level restarts the clock, so a fast task set stays strict.",
  svg: S("slc1", 270, "Locality levels relax over time",
    T(20, 24, "Task T prefers data on executor E1 (host H1). Free cores keep arriving from other executors.", "sm") +
    B(20, 44, 160, 62, "okf", ["PROCESS_LOCAL", "only E1 may run T"]) +
    A("slc1", "M180 75 L206 75") + T(193, 66, "3 s", "sm", "middle") +
    B(208, 44, 160, 62, "sp", ["NODE_LOCAL", "any executor on H1"]) +
    A("slc1", "M368 75 L394 75") + T(381, 66, "3 s", "sm", "middle") +
    B(396, 44, 160, 62, "st", ["RACK_LOCAL", "any host in the rack"]) +
    A("slc1", "M556 75 L582 75") + T(569, 66, "3 s", "sm", "middle") +
    B(584, 44, 156, 62, "box", ["ANY", "any free core"]) +
    T(20, 142, "Timeline for one task with no free local core (all waits at the default)", "b") +
    '<line class="ln" x1="40" y1="190" x2="720" y2="190"/>' +
    B(40, 160, 150, 28, "okf", ["wait.process"], false) +
    B(190, 160, 150, 28, "sp", ["wait.node"], false) +
    B(340, 160, 150, 28, "st", ["wait.rack"], false) +
    B(490, 160, 230, 28, "box", ["launched at ANY"], false) +
    T(40, 208, "0 s", "sm", "middle") + T(190, 208, "3 s", "sm", "middle") + T(340, 208, "6 s", "sm", "middle") + T(490, 208, "9 s", "sm", "middle") +
    T(20, 238, "Each level reads its own key (spark.locality.wait.process, .node, .rack) and falls back to spark.locality.wait.", "sm") +
    T(20, 256, "With no locality at all (object storage), the preferred-location list is empty and tasks launch immediately.", "sm")
  ) },

sched_pipelined: { t: "Regular shuffle versus pipelined shuffle (Spark 4.3)", cap: "A regular shuffle makes the consumer stage wait until every producer task has finished and written its files. A pipelined shuffle dependency lets the consumer start while the producer is still running; rows travel over the network with back-pressure, so both stages must hold slots at once.",
  svg: S("spp1", 300, "Producer and consumer stages in sequence versus concurrently",
    T(20, 26, "Regular shuffle: files on disk, stages in sequence", "b") +
    B(150, 40, 200, 40, "sp", ["Producer stage", "writes shuffle files"]) +
    A("spp1", "M350 60 L388 60") + T(369, 52, "barrier", "sm", "middle") +
    B(390, 40, 200, 40, "st", ["Consumer stage", "fetches files"]) +
    T(600, 64, "latency = both stages", "sm") +
    T(20, 126, "Pipelined shuffle: rows streamed while the producer runs", "b") +
    B(150, 140, 440, 40, "sp", ["Producer stage (long-running tasks)"], true) +
    B(190, 196, 400, 40, "st", ["Consumer stage (starts at once)"], true) +
    A("spp1", "M250 180 L250 194", "stc") + A("spp1", "M360 180 L360 194", "stc") + A("spp1", "M470 180 L470 194", "stc") +
    T(600, 164, "TCP back-pressure", "sm") + T(600, 180, "slows the writer", "sm") +
    T(20, 266, "Both stages are co-scheduled as a group: a slot check fails the job if the group cannot fit at once.", "sm") +
    T(20, 284, "Used by stateful Real-Time Mode; the micro-batch engine still uses regular shuffles.", "sm")
  ) },

sched_indeterminate: { t: "Why a retried round-robin repartition can lose and duplicate rows", cap: "Round-robin placement depends on the order of rows inside the map task. If a retry emits the same rows in another order, a reducer that finished earlier and one that reruns now disagree about who holds which row. Sorting before the round-robin, or rerunning the whole stage, removes the disagreement.",
  svg: S("sin1", 330, "Row a duplicated and row b lost after a map task retry",
    B(20, 40, 200, 56, "sp", ["Map task, attempt 0", "emits a, b, c, d"]) +
    A("sin1", "M220 58 L296 58") +
    B(298, 36, 190, 40, "okf", ["Reducer 0 (done)", "got a, c"]) +
    A("sin1", "M220 80 L296 108", "dash") +
    B(298, 90, 190, 40, "fill", ["Reducer 1: output lost", "had b, d"], false) +
    T(508, 62, "round-robin: a to 0, b to 1, ...", "sm") +
    T(508, 114, "executor lost, must rerun", "sm") +
    B(20, 160, 200, 56, "sp", ["Map task, attempt 1", "emits b, a, c, d"]) +
    A("sin1", "M220 188 L296 188") +
    B(298, 168, 190, 40, "st", ["Reducer 1 (rerun)", "now gets a, d"]) +
    T(508, 192, "same task, new row order", "sm") +
    B(20, 240, 330, 44, "box", ["Final result: a counted twice, b never"], true) +
    B(380, 240, 360, 44, "okf", ["Fix: sort first, or rerun the whole stage"], true) +
    T(20, 312, "Marked INDETERMINATE: on a fetch failure Spark reruns every task of the stage and the stages that read it.", "sm")
  ) },

sched_dynalloc: { t: "Dynamic allocation: scale up, scale down, keep, decommission", cap: "Pending tasks make the driver ask for executors in doubling rounds. Idle executors are released after the idle timeout unless they hold cached blocks or shuffle data a later stage still needs. A removed or reclaimed executor can first move its blocks to peers when decommissioning is on.",
  svg: S("sda1", 320, "Executor requests, release rules and decommissioning",
    T(20, 24, "Scale up: pending tasks for 1 s, then rounds of +1, +2, +4, +8 ... up to maxExecutors", "b") +
    B(20, 38, 110, 40, "sp", ["+1"]) + A("sda1", "M130 58 L152 58") +
    B(154, 38, 110, 40, "sp", ["+2"]) + A("sda1", "M264 58 L286 58") +
    B(288, 38, 110, 40, "sp", ["+4"]) + A("sda1", "M398 58 L420 58") +
    B(422, 38, 110, 40, "sp", ["+8"]) +
    T(548, 62, "one round per second", "sm") +
    T(20, 120, "Scale down: an executor idle for 60 s is a candidate. Is it safe to drop?", "b") +
    B(20, 134, 220, 60, "okf", ["Nothing to lose", "released after idle timeout"]) +
    B(260, 134, 220, 60, "ka", ["Holds cached blocks", "kept: idle timeout infinity"]) +
    B(500, 134, 240, 60, "st", ["Holds live shuffle data", "kept by shuffle tracking, or ESS"]) +
    T(20, 232, "Leaving anyway (scale-down, spot reclaim, node drain): decommission", "b") +
    B(20, 246, 170, 54, "box", ["Stop new tasks", "executor told to leave"]) +
    A("sda1", "M190 273 L218 273") +
    B(220, 246, 250, 54, "sp", ["Migrate blocks to peers", "shuffle + RDD blocks, or fallback"]) +
    A("sda1", "M470 273 L498 273") +
    B(500, 246, 240, 54, "okf", ["Executor exits", "no recompute of lost files"])
  ) }
});
