Object.assign(FIGS, {
perf_use:{ t:"The USE method: a grid of resources and questions", cap:"For every resource ask the same three questions. The grid is the checklist: a few minutes filling it in tells you which row to dig into.", svg:S("perf1", 250, "A grid of CPU, memory, disk and network against utilisation, saturation and errors",
  B(20, 20, 130, 36, "fill", ["Resource"]) + B(160, 20, 190, 36, "sp", ["Utilisation", "how busy"]) + B(360, 20, 190, 36, "st", ["Saturation", "work waiting in a queue"]) + B(560, 20, 180, 36, "pr", ["Errors", "failed operations"]) +
  B(20, 62, 130, 42, "box", ["CPU"]) + B(160, 62, 190, 42, "box", ["per-CPU busy %"], false) + B(360, 62, 190, 42, "box", ["run queue, load, PSI"], false) + B(560, 62, 180, 42, "box", ["machine checks"], false) +
  B(20, 108, 130, 42, "box", ["Memory"]) + B(160, 108, 190, 42, "box", ["used vs available"], false) + B(360, 108, 190, 42, "box", ["swapping, reclaim, OOM"], false) + B(560, 108, 180, 42, "box", ["allocation failures"], false) +
  B(20, 154, 130, 42, "box", ["Disk"]) + B(160, 154, 190, 42, "box", ["device busy %"], false) + B(360, 154, 190, 42, "box", ["queue length, wait time"], false) + B(560, 154, 180, 42, "box", ["I/O errors in dmesg"], false) +
  B(20, 200, 130, 42, "box", ["Network"]) + B(160, 200, 190, 42, "box", ["bandwidth used"], false) + B(360, 200, 190, 42, "box", ["drops, overruns"], false) + B(560, 200, 180, 42, "box", ["retransmits, resets"], false)) },

perf_tools:{ t:"Where each tool looks", cap:"A program sits on top of layers. Each tool watches one layer: pick the layer you suspect, then the tool.", svg:S("perf2", 330, "Layers from application down to hardware with the tools that observe each layer",
  B(20, 20, 330, 44, "sp", ["Application", "language profilers, logs, metrics"]) +
  B(20, 72, 330, 44, "sp", ["System call interface", "strace, ltrace, bpftrace syscall probes"]) +
  B(20, 124, 330, 44, "st", ["File systems, VFS, page cache", "lsof, df, du, biosnoop, opensnoop"]) +
  B(20, 176, 330, 44, "st", ["Scheduler and memory manager", "top, pidstat, vmstat, perf, runqlat"]) +
  B(20, 228, 330, 44, "pr", ["Block layer and network stack", "iostat, ss, tcpretrans, biolatency"]) +
  B(20, 280, 330, 40, "okf", ["Devices and CPUs", "perf stat, dmesg, smartctl"]) +
  B(430, 20, 310, 70, "box", ["/proc and /sys", "counters the kernel keeps: most tools only read them"]) +
  B(430, 110, 310, 70, "box", ["perf_events", "sampling and hardware counters: perf"]) +
  B(430, 200, 310, 70, "box", ["eBPF", "safe programs on kernel events: bpftrace, BCC"]) +
  A("perf2", "M430 55 L352 150", "dash") + A("perf2", "M430 145 L352 200", "dash") + A("perf2", "M430 235 L352 250", "dash")) },

perf_flame:{ t:"Reading a flame graph", cap:"These are the real samples from the Python profiler in this topic (30 samples). Each box is a function; its width is the share of samples where it was on the stack; the bottom is the entry point, the top is where the CPU was. Look for wide boxes at the top.", svg:S("perf3", 230, "A flame graph of four functions with widths proportional to sample counts",
  B(20, 170, 720, 34, "fill", ["module  (30 samples, 100%)"]) +
  B(20, 132, 720, 34, "fill", ["work  (30)"]) +
  B(20, 94, 653, 34, "sp", ["slow_sum  (28 on stack, 93%)"]) +
  B(673, 94, 67, 34, "okf", ["fast_part"], false) +
  B(20, 56, 466, 34, "st", ["slow_sum itself  (20 samples, 67%)"]) +
  B(486, 56, 187, 34, "pr", ["parse  (8, 27%)"]) +
  T(20, 30, "top: where the CPU was", "sm") + T(20, 222, "bottom: callers", "sm") +
  T(740, 30, "width = time, not order left to right", "sm", "end")) },

perf_diskfull:{ t:"Disk full: the order of questions", cap:"Each test rules out one cause. The arrows show where you go next when the answer is yes.", svg:S("perf4", 300, "A decision flow for a full disk: blocks, inodes, hidden deleted files, big directories",
  B(280, 10, 200, 40, "sp", ["Writes fail: No space left"]) +
  B(60, 90, 200, 50, "box", ["df -h: Use% near 100?", "blocks are gone"]) +
  B(500, 90, 200, 50, "box", ["df -i: IUse% near 100?", "inodes are gone"]) +
  A("perf4", "M330 50 L190 90") + A("perf4", "M430 50 L570 90") +
  B(20, 190, 150, 50, "st", ["du -xh per directory", "find the big one"]) +
  B(200, 190, 150, 50, "pr", ["du much smaller than df", "deleted but still open"]) +
  A("perf4", "M130 140 L95 190") + A("perf4", "M190 140 L275 190") +
  B(200, 250, 150, 40, "okf", ["lsof +L1, restart"], false) + A("perf4", "M275 240 L275 250") +
  B(500, 190, 200, 50, "st", ["du --inodes per directory", "millions of tiny files"]) +
  A("perf4", "M600 140 L600 190") +
  B(500, 250, 200, 40, "okf", ["clean up or rebuild the fs"], false) + A("perf4", "M600 240 L600 250")) },
});
