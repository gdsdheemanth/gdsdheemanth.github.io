/* ui section diagrams */
Object.assign(FIGS, {
ui_map: { t: "The Spark UI as a drill-down", cap: "Read top-down: the Jobs tab finds the slow job, the Stages tab finds the slow stage, the task table and its quantiles show the shape, and the side tabs (SQL, Executors, Storage, Environment, Streaming) explain why. A finished application is replayed from its event log by the History Server.",
  svg: S("uim1", 300, "Spark UI drill-down from jobs to tasks with side tabs",
    B(20, 30, 130, 54, "sp", ["Jobs", "which job?"]) +
    A("uim1", "M150 57 L186 57") +
    B(188, 30, 130, 54, "sp", ["Stages", "which stage?"]) +
    A("uim1", "M318 57 L354 57") +
    B(356, 30, 150, 54, "sp", ["Task table", "which tasks?"]) +
    A("uim1", "M506 57 L542 57") +
    B(544, 30, 196, 54, "okf", ["Shape of metrics", "skew, spill, GC, tiny"]) +
    T(380, 118, "then ask why, using the side tabs", "sm", "middle") +
    B(20, 130, 138, 54, "fill", ["SQL tab", "rows per operator"]) +
    B(168, 130, 138, 54, "fill", ["Executors", "GC, failures, dumps"]) +
    B(316, 130, 138, 54, "fill", ["Storage", "fraction cached"]) +
    B(464, 130, 138, 54, "fill", ["Environment", "configs in effect"]) +
    B(612, 130, 128, 54, "st", ["Streaming", "rates, state rows"]) +
    A("uim1", "M253 84 L253 128", "dash") +
    B(20, 222, 330, 56, "box", ["Live: driver port 4040", "gone when the application ends"]) +
    B(410, 222, 330, 56, "pr", ["Event log + History Server", "port 18080, replays the same pages"]) +
    A("uim1", "M350 250 L408 250", "dash")
  ) },

ui_tasktime: { t: "Where one task's time goes", cap: "The task table splits wall time into scheduler delay, deserialization, executor run time (which contains fetch wait, compute, GC and spill work) and result handling. A large slice in an unexpected place names the problem before any plan is read.",
  svg: S("uit1", 280, "Anatomy of one task duration bar",
    T(20, 26, "Time on the driver and network, outside the task", "sm") +
    B(20, 36, 90, 40, "box", ["Scheduler", "delay"]) +
    B(110, 36, 70, 40, "box", ["Deser."]) +
    B(180, 36, 400, 40, "sp", ["Executor run time"]) +
    B(580, 36, 70, 40, "box", ["Result", "serial."]) +
    B(650, 36, 90, 40, "box", ["Getting", "result"]) +
    A("uit1", "M180 82 L180 112", "dash") +
    A("uit1", "M580 82 L580 112", "dash") +
    B(20, 114, 130, 52, "okf", ["Fetch wait", "shuffle read"]) +
    B(150, 114, 190, 52, "okf", ["Compute", "CPU, input read"]) +
    B(340, 114, 110, 52, "ka", ["JVM GC", "jvmGcTime"]) +
    B(450, 114, 130, 52, "pr", ["Spill", "write and read"]) +
    T(20, 196, "Large scheduler delay or tiny tasks: too many partitions or a busy driver", "sm") +
    T(20, 216, "Large deserialization: heavy closure or broadcast shipped with each task", "sm") +
    T(20, 236, "Large GC: memory pressure.  Large fetch wait: network or overloaded shuffle host", "sm") +
    T(20, 256, "Large spill: partitions too big for execution memory.  Large getting result: collect() too big", "sm")
  ) },

ui_shapes: { t: "The shape of a stage's task durations", cap: "The same stage can look four ways, and the quantile row of the Summary Metrics table tells them apart: one extreme maximum is skew, uniformly tall bars with spill or GC are oversized partitions, a forest of slivers is too many partitions, and a handful of tall bars is too few partitions for the data.",
  svg: S("uis1", 300, "Four task duration shapes: healthy, skew, tiny, too few",
    (function(){
      var s = "", i, h, panels = [
        {x:20, n:"Healthy", c:"okf", hs:[60,64,58,62,66,60,63,59]},
        {x:210, n:"Skew", c:"ka", hs:[20,22,18,24,20,21,19,150]},
        {x:400, n:"Too many tiny", c:"box", hs:[6,5,7,6,5,6,7,5,6,5,7,6,5,6,7,5]},
        {x:590, n:"Too few, big", c:"pr", hs:[140,150,145,148]}
      ];
      panels.forEach(function(p){
        s += T(p.x + 75, 24, p.n, "b", "middle");
        s += '<line x1="' + p.x + '" y1="200" x2="' + (p.x + 150) + '" y2="200" class="ln"/>';
        var w = 140 / p.hs.length;
        for (i = 0; i < p.hs.length; i++) {
          s += B(p.x + 4 + i * w, 200 - p.hs[i], Math.max(w - 3, 3), p.hs[i], p.c, [], false);
        }
      });
      return s;
    })() +
    T(95, 224, "max close to median", "sm", "middle") +
    T(285, 224, "max 7x the median", "sm", "middle") +
    T(475, 224, "ms tasks, scheduler delay", "sm", "middle") +
    T(665, 224, "spill, GC, idle slots", "sm", "middle") +
    T(95, 244, "do nothing", "sm", "middle") +
    T(285, 244, "salting, AQE skew join", "sm", "middle") +
    T(475, 244, "fewer partitions, coalesce", "sm", "middle") +
    T(665, 244, "more partitions", "sm", "middle") +
    T(380, 286, "bar height = task duration within one stage", "sm", "middle")
  ) },

ui_decide: { t: "From the slowest stage to a cause", cap: "A decision path for the stage page: check the task count and durations first, then spill and GC, then shuffle volume against input, and only then read the plan in the SQL tab for the operator that multiplies or fails to prune rows.",
  svg: S("uid1", 312, "Decision path from slow stage to cause",
    B(20, 20, 190, 46, "sp", ["Slowest stage", "sort by duration"]) +
    A("uid1", "M210 43 L250 43") +
    B(252, 20, 220, 46, "box", ["Max much above 75th?", "duration, shuffle read"]) +
    A("uid1", "M472 43 L520 43") +
    B(522, 20, 218, 46, "ka", ["Skew", "one key or one file"]) +
    T(496, 36, "yes", "sm", "middle") +
    A("uid1", "M362 66 L362 98") +
    T(374, 86, "no", "sm") +
    B(252, 100, 220, 46, "box", ["Spill or GC on most?", "Spill (Disk), GC time"]) +
    A("uid1", "M472 123 L520 123") +
    B(522, 100, 218, 46, "pr", ["Big partitions", "more partitions, memory"]) +
    A("uid1", "M362 146 L362 178") +
    B(252, 180, 220, 46, "box", ["Thousands of ms tasks?", "scheduler delay"]) +
    A("uid1", "M472 203 L520 203") +
    B(522, 180, 218, 46, "fill", ["Too many partitions", "coalesce, AQE"]) +
    A("uid1", "M362 226 L362 252") +
    B(20, 254, 720, 46, "okf", ["Shuffle write far above input, or idle executors", "open the SQL tab: find the operator that multiplies rows or never prunes"])
  ) }
});
