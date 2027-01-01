/* procs: Processes and threads, original drawings */
Object.assign(FIGS, {
procs_states:{ t:"Process states and the moves between them", cap:"A process is either using a CPU (running), waiting for one (ready), or waiting for something else such as a disk read (blocked). After it exits it stays as a zombie until its parent collects the exit status.", svg:S("procs1", 270, "Process state diagram: new, ready, running, blocked, zombie, removed",
  B(20, 70, 110, 50, "box", ["New", "being created"]) +
  A("procs1", "M130 95 L220 95") + T(175, 86, "admitted", "sm", "middle") +
  B(220, 70, 120, 50, "sp", ["Ready", "in the run queue"]) +
  B(470, 70, 120, 50, "st", ["Running", "on a CPU"]) +
  A("procs1", "M340 82 L470 82") + T(405, 74, "dispatched", "sm", "middle") +
  A("procs1", "M470 108 L340 108") + T(405, 126, "preempted by timer", "sm", "middle") +
  B(640, 70, 100, 50, "ka", ["Zombie", "Z state"]) +
  A("procs1", "M590 95 L640 95") + T(615, 86, "exit", "sm", "middle") +
  B(345, 190, 130, 50, "fill", ["Blocked", "sleeping (S or D)"]) +
  A("procs1", "M525 120 L475 190") + T(540, 170, "waits for I/O or a lock", "sm") +
  A("procs1", "M360 190 L290 120") + T(325, 170, "event arrives", "sm", "end") +
  B(640, 190, 100, 50, "box", ["Removed", "after wait()"]) +
  A("procs1", "M690 120 L690 190") + T(700, 160, "reaps", "sm")) },

procs_fork:{ t:"fork, exec and wait", cap:"fork() makes a near-identical copy of the parent. The child usually calls exec() to become a different program (same PID, new memory image) and the parent waits for it to exit.", svg:S("procs2", 300, "Timeline of fork, exec, exit and wait between a parent and a child process",
  T(20, 22, "Parent process (pid 100)", "b") +
  B(20, 40, 160, 50, "sp", ["Runs normally", "calls fork()"]) +
  A("procs2", "M180 65 L260 65") +
  B(260, 40, 200, 50, "sp", ["waitpid(101)", "sleeps until child exits"]) +
  A("procs2", "M460 65 L580 65", "dash") +
  B(580, 40, 160, 50, "sp", ["Wakes up", "reads exit status"]) +
  T(20, 150, "Child process (pid 101)", "b") +
  B(230, 170, 130, 50, "st", ["Copy of parent", "fork() returns 0"]) +
  A("procs2", "M120 90 L260 170") + T(150, 140, "fork()", "sm") +
  A("procs2", "M360 195 L400 195") +
  B(400, 170, 160, 50, "st", ["exec(\"ls\")", "same pid, new program"]) +
  A("procs2", "M560 195 L600 195") +
  B(600, 170, 140, 50, "ka", ["exit(0)", "becomes a zombie"]) +
  A("procs2", "M690 170 L690 90", "dash") + T(700, 135, "status", "sm") +
  T(20, 255, "Right after fork the two processes share the same physical pages, marked read-only.", "sm") +
  T(20, 275, "The first write to a page makes the kernel copy that one page (copy-on-write).", "sm")) },

procs_threads:{ t:"What threads share and what they keep", cap:"Threads of one process share memory and open files, so sharing data is cheap and dangerous. Each thread has its own stack and registers. Separate processes share nothing unless they ask for it.", svg:S("procs3", 290, "One process with three threads sharing an address space, beside two separate processes",
  T(200, 22, "One process, three threads", "b", "middle") +
  B(20, 34, 360, 240, "box", []) +
  B(36, 48, 328, 70, "fill", ["Shared by all threads", "code, globals, heap, open files, PID, signal handlers"]) +
  B(36, 140, 100, 110, "sp", ["Thread 1", "own stack", "own registers"]) +
  B(150, 140, 100, 110, "sp", ["Thread 2", "own stack", "own registers"]) +
  B(264, 140, 100, 110, "sp", ["Thread 3", "own stack", "own registers"]) +
  T(570, 22, "Two processes", "b", "middle") +
  B(400, 34, 150, 240, "box", []) +
  B(410, 70, 130, 60, "fill", ["Address space", "code, heap, stack"]) +
  B(410, 140, 130, 50, "fill", ["Open files"]) +
  B(410, 200, 130, 50, "sp", ["Registers"]) +
  T(475, 58, "Process A", "b", "middle") +
  B(590, 34, 150, 240, "box", []) +
  B(600, 70, 130, 60, "fill", ["Address space", "code, heap, stack"]) +
  B(600, 140, 130, 50, "fill", ["Open files"]) +
  B(600, 200, 130, 50, "sp", ["Registers"]) +
  T(665, 58, "Process B", "b", "middle") +
  A("procs3", "M550 160 L590 160", "dash") + T(570, 150, "IPC", "sm", "middle")) },

procs_models:{ t:"How language tasks map onto OS threads", cap:"With 1:1, every thread in your code is a kernel thread. Goroutines and Java virtual threads are multiplexed over a few kernel threads (M:N). An event loop runs many coroutines on one thread.", svg:S("procs4", 260, "Three models: one to one, many to few, and event loop",
  T(20, 20, "1:1 (pthreads, Java platform threads, Python threads)", "sm") +
  B(20, 28, 200, 48, "sp", ["3 threads in your code"]) +
  A("procs4", "M220 52 L280 52") +
  B(280, 28, 200, 48, "st", ["3 kernel threads", "kernel schedules each"]) +
  A("procs4", "M480 52 L540 52") +
  B(540, 28, 200, 48, "fill", ["CPU cores"]) +
  T(20, 104, "M:N (Go goroutines, Java virtual threads)", "sm") +
  B(20, 112, 200, 48, "sp", ["100,000 goroutines", "or virtual threads"]) +
  A("procs4", "M220 136 L280 136") +
  B(280, 112, 200, 48, "st", ["A few carrier threads", "runtime multiplexes"]) +
  A("procs4", "M480 136 L540 136") +
  B(540, 112, 200, 48, "fill", ["CPU cores"]) +
  T(20, 188, "Event loop (Python asyncio, Node.js)", "sm") +
  B(20, 196, 200, 48, "sp", ["10,000 coroutines", "await at each pause"]) +
  A("procs4", "M220 220 L280 220") +
  B(280, 196, 200, 48, "st", ["1 thread", "the event loop"]) +
  A("procs4", "M480 220 L540 220") +
  B(540, 196, 200, 48, "fill", ["1 CPU core at a time"])) },
});
