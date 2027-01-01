Object.assign(FIGS, {
sync_lostupdate:{ t:"A lost update", cap:"balance++ is three steps: load, add, store. If both threads load before either stores, one deposit vanishes. The final value is 11 instead of 12.", svg:S("sync1", 330, "Two threads interleave load, add and store on a shared balance and lose one update",
  B(20, 10, 200, 34, "fill", ["Thread A"]) + B(540, 10, 200, 34, "fill", ["Thread B"]) +
  B(290, 10, 180, 34, "sp", ["balance in memory"]) +
  B(20, 60, 200, 34, "box", ["1. load balance (10)"]) +
  B(540, 90, 200, 34, "box", ["2. load balance (10)"]) +
  B(20, 120, 200, 34, "box", ["3. add 1 (register = 11)"]) +
  B(540, 150, 200, 34, "box", ["4. add 1 (register = 11)"]) +
  B(20, 180, 200, 34, "st", ["5. store 11"]) +
  B(540, 210, 200, 34, "st", ["6. store 11"]) +
  A("sync1", "M220 197 L330 260") + A("sync1", "M540 227 L430 270") +
  B(290, 255, 180, 50, "pr", ["balance = 11", "should be 12"]) +
  T(380, 120, "time flows down", "sm", "middle")) },

sync_futex:{ t:"Mutex fast path and slow path with a futex", cap:"Uncontended lock and unlock are one atomic instruction each, with no system call. Only a contended lock sleeps in the kernel and is woken by the unlocker.", svg:S("sync2", 300, "Fast path uses an atomic compare and swap in user space, slow path uses futex wait and wake in the kernel",
  T(20, 22, "User space", "b") +
  B(20, 34, 220, 50, "sp", ["lock(): CAS 0 to 1", "succeeds: no syscall"]) +
  B(270, 34, 220, 50, "sp", ["lock(): CAS fails", "word is 1: held"]) +
  B(520, 34, 220, 50, "sp", ["unlock(): set 0", "if waiters: futex_wake"]) +
  A("sync2", "M380 84 L380 146") +
  T(392, 118, "futex_wait(word, 1)", "mono") +
  B(20, 100, 220, 40, "okf", ["critical section runs"]) +
  T(20, 168, "Kernel space", "b") +
  B(270, 150, 220, 54, "st", ["Queue keyed by the address", "thread sleeps, off the CPU"]) +
  A("sync2", "M490 177 L630 177 L630 90") +
  T(560, 168, "futex_wake", "mono", "middle") +
  B(20, 230, 720, 50, "fill", ["The kernel never looks at the lock value itself: user space owns the protocol,", "the kernel only parks and unparks threads waiting on an address."])) },

sync_deadlock:{ t:"A deadlock as a wait-for cycle", cap:"Each thread holds one lock and waits for the lock the other holds. A cycle in this graph means nobody can ever proceed.", svg:S("sync3", 250, "Thread 1 holds lock A and waits for lock B, thread 2 holds lock B and waits for lock A",
  B(60, 30, 170, 50, "fill", ["Thread 1"]) + B(530, 30, 170, 50, "fill", ["Thread 2"]) +
  B(60, 160, 170, 50, "sp", ["Lock A"]) + B(530, 160, 170, 50, "sp", ["Lock B"]) +
  A("sync3", "M145 160 L145 82", "acc") + T(155, 125, "held by", "sm") +
  A("sync3", "M230 55 L528 175", "stc") + T(320, 95, "waits for", "sm") +
  A("sync3", "M615 160 L615 82", "acc") + T(625, 125, "held by", "sm") +
  A("sync3", "M530 55 L232 175", "stc") + T(560, 95, "waits for", "sm", "start")) },

sync_boundedbuf:{ t:"Bounded buffer with two condition variables", cap:"Producers sleep on not_full when the ring is full; consumers sleep on not_empty when it is empty. Each side signals the other after changing the count.", svg:S("sync4", 260, "Producer writes into a four slot ring buffer and consumer reads from it, guarded by one mutex and two condition variables",
  B(20, 60, 150, 60, "fill", ["Producer", "put(v)"]) + B(590, 60, 150, 60, "fill", ["Consumer", "get()"]) +
  B(230, 50, 70, 40, "okf", ["7"]) + B(300, 50, 70, 40, "okf", ["8"]) + B(370, 50, 70, 40, "okf", ["9"]) + B(440, 50, 70, 40, "box", ["free"]) +
  T(475, 112, "tail: next write", "sm", "middle") +
  A("sync4", "M170 90 L228 72") + A("sync4", "M512 70 L588 90") +
  T(265, 40, "head: next read", "sm", "middle") +
  B(20, 150, 230, 44, "sp", ["not_full", "producers wait while count = 4"]) +
  B(510, 150, 230, 44, "sp", ["not_empty", "consumers wait while count = 0"]) +
  B(270, 150, 220, 44, "pr", ["one mutex", "guards buf, head, tail, count"]) +
  T(380, 228, "while (condition false) wait; never if", "sm", "middle")) },

sync_sb:{ t:"Store buffering: why both threads can read 0", cap:"Each CPU parks its store in a private buffer and reads the other variable from cache before the store is visible. Both reads can return 0.", svg:S("sync5", 300, "Two CPUs each write one variable then read the other, with private store buffers delaying visibility",
  B(20, 20, 200, 90, "fill", ["CPU 0", "x = 1", "r1 = y"]) + B(540, 20, 200, 90, "fill", ["CPU 1", "y = 1", "r2 = x"]) +
  B(20, 135, 200, 40, "st", ["store buffer: x = 1"]) + B(540, 135, 200, 40, "st", ["store buffer: y = 1"]) +
  A("sync5", "M120 110 L120 133") + A("sync5", "M640 110 L640 133") +
  B(270, 200, 220, 50, "sp", ["Shared memory", "x = 0, y = 0 (for now)"]) +
  A("sync5", "M220 160 L300 200") + A("sync5", "M540 160 L460 200") +
  T(380, 60, "r1 = 0 and r2 = 0", "b", "middle") + T(380, 80, "is a legal result", "sm", "middle") +
  T(380, 284, "Fix: a full barrier between the store and the load (seq_cst)", "sm", "middle")) },
});
