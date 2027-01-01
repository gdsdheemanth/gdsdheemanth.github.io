(function(){
var CL = {A:"sp", B:"st", C:"ka", D:"pr", L:"st", M:"ka", H:"pr"};
function gantt(y, label, segs){
  var s = T(10, y + 25, label, "b"), x0 = 120, u = 38;
  segs.forEach(function(g){ s += B(x0 + g[1] * u, y, (g[2] - g[1]) * u - 2, 36, CL[g[0]], [g[0]]); });
  return s;
}
function units(y, label, str){
  var s = T(10, y + 25, label, "b"), x0 = 150, u = 48;
  for (var i = 0; i < str.length; i++) s += B(x0 + i * u, y, u - 2, 36, CL[str[i]], [str[i]]);
  return s;
}
var ax = "", k;
for (k = 0; k <= 16; k += 4) ax += T(120 + k * 38, 190, String(k), "sm", "middle");

Object.assign(FIGS, {
sched_gantt:{ t:"One workload, three schedules", cap:"A arrives at 0 and needs 7 units, B arrives at 2 and needs 4, C arrives at 4 and needs 1, D arrives at 5 and needs 4. The same jobs give very different waiting and response times.", svg:S("sched1", 215, "Gantt charts of FCFS, shortest remaining time first and round robin for four jobs",
  gantt(10, "FCFS", [["A",0,7],["B",7,11],["C",11,12],["D",12,16]]) +
  gantt(60, "SRTF", [["A",0,2],["B",2,4],["C",4,5],["B",5,7],["D",7,11],["A",11,16]]) +
  gantt(110, "RR q=2", [["A",0,2],["B",2,4],["A",4,6],["C",6,7],["B",7,9],["D",9,11],["A",11,13],["D",13,15],["A",15,16]]) +
  ax + T(740, 190, "time units", "sm", "end")) },

sched_mlfq:{ t:"A multilevel feedback queue", cap:"New and interactive tasks start at the top. Using a whole quantum moves a task down; blocking early keeps it where it is. A periodic boost lifts everything back to the top.", svg:S("sched2", 290, "Three queues with growing quanta, demotion arrows and a periodic boost",
  B(60, 20, 360, 60, "pr", ["Queue 0: quantum 2 ms", "highest priority, runs first"]) +
  B(60, 110, 360, 60, "sp", ["Queue 1: quantum 4 ms", "runs only if queue 0 is empty"]) +
  B(60, 200, 360, 60, "st", ["Queue 2: quantum 8 ms", "CPU hogs end up here"]) +
  A("sched2", "M240 80 L240 108") + A("sched2", "M240 170 L240 198") +
  T(255, 98, "used the full quantum", "sm") + T(255, 188, "used the full quantum", "sm") +
  A("sched2", "M420 230 L470 230 L470 50 L424 50", "acc") +
  T(480, 140, "boost every 20 ms:", "sm") + T(480, 158, "everything returns to queue 0", "sm") +
  B(560, 20, 180, 60, "okf", ["Editor, shell", "blocks early: stays here"])) },

sched_inversion:{ t:"Priority inversion and its fix", cap:"L holds the lock, H needs it, M does not. Without inheritance M runs ahead of H for six units; with inheritance L is lifted to H's priority and H finishes at t = 6 instead of 12.", svg:S("sched3", 195, "Two timelines of low, medium and high priority tasks with and without priority inheritance",
  T(10, 20, "Without priority inheritance", "b") + units(30, "t = 0..12", "LLLMMMMMMLHH") +
  T(10, 105, "With priority inheritance", "b") + units(115, "t = 0..12", "LLLLHHMMMMMM") +
  T(150, 178, "L = low (holds the lock)   M = medium   H = high (waits for the lock)", "sm")) },

sched_multicore:{ t:"Per-CPU run queues on a NUMA machine", cap:"Each CPU has its own run queue. The balancer moves tasks between queues, cheaply inside a node and reluctantly across nodes, because memory is closest to its own node.", svg:S("sched4", 300, "Two NUMA nodes each with two CPUs, run queues and local memory",
  B(20, 20, 345, 230, "box", []) + T(34, 42, "NUMA node 0", "b") +
  B(34, 56, 150, 60, "sp", ["CPU 0", "queue: T1 T2 T3"]) + B(200, 56, 150, 60, "sp", ["CPU 1", "queue: T4"]) +
  B(34, 150, 316, 40, "fill", ["Local memory bank 0"]) +
  A("sched4", "M109 116 L109 148") +
  B(395, 20, 345, 230, "box", []) + T(409, 42, "NUMA node 1", "b") +
  B(409, 56, 150, 60, "st", ["CPU 2", "queue: T5 T6"]) + B(575, 56, 150, 60, "st", ["CPU 3", "queue: empty"]) +
  B(409, 150, 316, 40, "fill", ["Local memory bank 1"]) +
  A("sched4", "M484 116 L484 148") +
  A("sched4", "M200 86 L186 86", "acc") + T(192, 132, "balance", "sm", "middle") +
  A("sched4", "M559 86 L575 86", "acc") +
  A("sched4", "M350 72 L405 72", "dash") +
  T(380, 270, "dashed arrow: slower cross-node migration and remote memory access", "sm", "middle")) }
});
})();
