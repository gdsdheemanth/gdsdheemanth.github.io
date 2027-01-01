This section is about what goes wrong when more than one thread touches the same data, and about the tools that make it go right. It is written for a data engineer who already runs threaded systems every day (Spark executors, Kafka clients, a connection pool, a Python service with a thread pool) but has never had to say exactly why a counter loses updates or why two jobs froze each other. It assumes the earlier sections: you can read small C programs, you know what a process and a thread are, and you know the scheduler can stop a thread between any two instructions and run another one. That last fact is the root of everything below.

**What you will be able to do afterwards**

- Explain a race condition precisely (a read-modify-write that is not atomic), reproduce one in C, and fix it with a mutex or an atomic.
- Explain what compare-and-swap, a memory barrier and cache coherence do, and why a lock is built from them.
- Choose between a spinlock, a mutex, a semaphore, a condition variable and a readers-writer lock, and write a correct bounded buffer.
- State the four conditions for deadlock, prevent it with lock ordering, and run the Banker's algorithm by hand.
- Recognise livelock and starvation, and explain why `volatile` is not a synchronisation tool in C or in Java.
- Explain happens-before, and why code that works on an x86 laptop can break on an ARM server.
- Say what a lock-free stack is, what the ABA problem is, and where the Linux kernel uses RCU.
- Find races with ThreadSanitizer and with stress tests, and say honestly what these tools cannot prove.

**The big picture.** A thread is an independent flow of instructions that shares its process's memory with its siblings. The scheduler may pause it between any two machine instructions, and on a multi-core machine several threads run at the same instant. So any operation that takes more than one machine instruction (`count++` takes three) can be interleaved with another thread's operation on the same data, and the result depends on timing. The cure has two parts. **Atomicity** means an operation appears to happen all at once; **visibility and ordering** mean that what one thread wrote becomes seen by another in a predictable order. Hardware gives you atomic instructions (compare-and-swap) and barriers. The operating system turns them into locks that can also put a thread to sleep (futexes on Linux). Your program uses those locks to build safe data structures. The hard problems (deadlock, livelock, starvation, subtle reordering) are what you get when you combine these pieces carelessly.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every C program in this section compiles with `clang -Wall -O2 -o t t.c` on a Mac and with `gcc -Wall -O2 -pthread -o t t.c` on Linux. The numbers in the outputs come from an Apple Silicon Mac (8 cores, ARM64, clang 21); your counts will differ, and that is part of the lesson. Linux-only facts were checked on a real Ubuntu 24.04 machine (kernel 6.8, ARM64) where a tool was available, and the text says when something could not be run.

## Races and the building blocks of locking

This group starts with the bug itself, then works down to the hardware that can prevent it, and back up through the locks the operating system builds on top. You will reproduce a race on your own machine first, because a race you have watched lose money is much easier to remember than one you have only read about.

The order matters. Atomic instructions come before mutexes because a mutex is just an atomic instruction plus a decision about what to do when it fails: spin, or sleep. Semaphores, condition variables and readers-writer locks are then variations on that theme for different problems: signalling, waiting for a condition, and many readers with few writers.

[[fig:sync_lostupdate]]

### The critical-section problem, race conditions and atomicity

::: plain
Imagine two cashiers sharing one paper ledger. Each reads the balance (10), adds a deposit in their head (11), and writes the answer back. If both read before either writes, both write 11 and one deposit has vanished. Nobody did anything wrong individually; the mistake is that reading, adding and writing were three separate steps that could overlap. A **critical section** is the stretch of code that must not overlap with anyone else's, and **atomic** means "happens as one indivisible step".
:::

**The problem.** A **race condition** is a bug where the result depends on the relative timing of threads. The most common form is a **lost update**: a **read-modify-write** sequence (read a value, compute, write it back) that another thread interleaves with. A **data race** is the narrower, formal term in C, C++, Java and Go: two threads access the same memory location at the same time, at least one is writing, and there is no synchronisation between them. In C and C++ a data race is undefined behaviour, so the compiler is free to assume it never happens.

Here is what `balance = balance + 10` becomes on the machine. This is real output from `clang -O1 -S` on Apple Silicon (ARM64); x86-64 looks similar with different register names:

```text
adrp	x8, _balance@PAGE
ldr	w9, [x8, _balance@PAGEOFF]     ; load balance into a register
add	w9, w9, #10                    ; add 10 in the register
str	w9, [x8, _balance@PAGEOFF]     ; store the register back
```

Three instructions. The scheduler (or another core) can run between any two of them, exactly as in the figure.

**Reproducing it.** The program below starts four threads. Each adds 1 to three counters a million times: a plain `long`, a `_Atomic long` (C11 atomics, a single indivisible add), and a `long` guarded by a mutex.

```c
#include <pthread.h>
#include <stdio.h>
#include <stdatomic.h>

#define N 1000000
static long balance = 0;              /* plain shared variable */
static _Atomic long abalance = 0;     /* atomic version */
static long mbalance = 0;             /* protected by a mutex */
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;

static void *work(void *arg) {
    (void)arg;
    for (int i = 0; i < N; i++) {
        balance++;                              /* load, add, store */
        atomic_fetch_add(&abalance, 1);         /* one indivisible step */
        pthread_mutex_lock(&m);
        mbalance++;
        pthread_mutex_unlock(&m);
    }
    return NULL;
}

int main(void) {
    pthread_t t[4];
    for (int i = 0; i < 4; i++) pthread_create(&t[i], NULL, work, NULL);
    for (int i = 0; i < 4; i++) pthread_join(t[i], NULL);
    printf("expected %d\nplain    %ld\natomic   %ld\nmutex    %ld\n", 4 * N, balance, (long)abalance, mbalance);
    return 0;
}
// Output (one run; the plain number changes on every run):
// expected 4000000
// plain    3991842
// atomic   4000000
// mutex    4000000
```

About 8 000 updates vanished, and a second run lost a different number. The atomic and the mutex counters are exact. Notice how few updates were lost: most increments happened without any overlap, which is why races pass casual testing.

**The three requirements for a critical section.** Any solution must give **mutual exclusion** (at most one thread inside), **progress** (if nobody is inside, a thread that wants in is not blocked forever by threads that do not want in) and **bounded waiting** (a thread that wants in gets in eventually; nobody is overtaken forever). Locks are the standard way to get them. The lock protects **data**, not code: the right question is "which lock guards this variable?", and every access, read or write, must hold that same lock.

**The three fixes.**

| Fix | How | Use when |
|---|---|---|
| Mutex | `lock; count++; unlock` | Several variables must change together, or the section is long |
| Atomic operation | `atomic_fetch_add` | One variable, one simple operation |
| No sharing | Each thread keeps its own counter and the results are added at the end | You can restructure (the fastest option by far) |

The third option is the one data engineers already know: it is why Spark accumulators are merged per task and why `GROUP BY` partial aggregates are combined at the end. Sharing is what makes synchronisation necessary; avoid the sharing and there is nothing to synchronise.

> **Pitfall:** Small tests hide races. With two threads each adding `n` times, I ran the plain counter 200 times for each size and counted the runs that lost at least one update: 17 of 200 at n = 100, 143 at n = 1 000, and 200 of 200 at n = 10 000 and 100 000. A test that passes once proves nothing; a race that appears in 1 run in 10 000 in test will appear daily in production.

> **Pitfall:** "It is just an `int`, so reads and writes are atomic." On most hardware an aligned 32-bit load or store is indeed a single access, but `x++`, `x += y`, `if (x == 0) x = 1` and `check then act` sequences are not. The compiler and CPU may also reorder or cache plain accesses (see the memory model topic). Use `_Atomic` or a lock.

::: deeper
**Check-then-act and compound actions.** Races are not limited to counters. The classic shapes are: *check-then-act* (`if (!file_exists) create(file)`, where another process creates it in between: a TOCTOU bug, "time of check to time of use"), *read-modify-write* (counters, balances), and *compound invariants* (two fields that must change together, such as `head` and `count` in a queue). Even if each single field access is atomic, the pair is not. That is why the fix is a lock around the whole invariant, not an atomic per field.

**Your database already solves this.** A transaction that does `SELECT balance` then `UPDATE balance = 11` has the same lost-update bug under the default read-committed isolation in most databases. The fixes map one to one: `UPDATE accounts SET balance = balance + 1` (an atomic read-modify-write inside the engine), `SELECT ... FOR UPDATE` (a lock), or optimistic concurrency with a version column (compare-and-swap, the next topic).

**Python and the GIL.** In CPython, the Global Interpreter Lock lets one thread run Python bytecode at a time, but it can switch threads between bytecodes, and `counter += 1` is several bytecodes, so it is still not atomic. Whether a lost update actually shows depends on the interpreter version, which is exactly the trap: code that "works" on one release is still a data race. Free-threaded builds of CPython (PEP 703, optional since 3.13) remove the GIL and make this more visible. Use `threading.Lock` or avoid shared mutable state.

**Uniprocessor vs multiprocessor.** On one core, races still happen because the scheduler can preempt between instructions. The old kernel trick of disabling interrupts to make a section atomic works only on one core, and only in kernel mode; on multi-core you need atomic instructions and locks. This is why the Linux kernel's `spin_lock_irqsave` does both (take a spinlock, and disable local interrupts so an interrupt handler on the same core cannot re-enter).

> **Interview:** "What is a race condition? Give an example and fix it." A race condition is a bug where the outcome depends on the timing of threads. Example: two threads run `count++`, which is load, add, store; if both load the same value, one increment is lost. Fix: make the update atomic (`atomic_fetch_add`), protect it with a mutex, or remove the sharing by giving each thread its own counter and combining at the end. Add that a lock must guard every access to the variable, including reads.

> **Interview:** "Race condition vs data race?" A data race is two unsynchronised accesses to the same location with at least one write; it is undefined behaviour in C and C++ and is detectable by tools. A race condition is any timing-dependent wrong result, and it can exist without a data race (for example two correctly locked operations in the wrong order, such as check balance, release lock, then withdraw).
:::

::: check
?? Why is `count++` not atomic, and what does it turn into?
It compiles to a load, an add and a store. Another thread can run between any two of them, so two threads can load the same old value and both store old + 1, losing one update.

?? What are the three requirements for a correct critical-section solution?
Mutual exclusion (at most one thread inside), progress (a free section is not held back by threads that do not want it) and bounded waiting (no thread is postponed forever).

?? In the example, why did the atomic counter give the exact answer while the plain counter did not?
`atomic_fetch_add` performs the read-modify-write as one indivisible hardware operation, so no other thread can slip in between the load and the store. The plain version is three separate steps that interleave.
:::

::: resources
- Book: [OSTEP, Concurrency: an introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-intro.pdf) · free chapter, the same counter race with clear diagrams
- Book: [OSTEP, Locks](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-locks.pdf) · the critical-section requirements and how to evaluate a lock
- Video: [CS 162 Lecture 4: Synchronization, atomic operations, locks (UC Berkeley)](https://www.youtube.com/watch?v=COwyx_APxRE) · a full university lecture on exactly this topic
- Article: [Preshing, "An introduction to lock-free programming"](https://preshing.com/20120612/an-introduction-to-lock-free-programming/) · atomic read-modify-write in plain English
- Docs: [man7: pthread_mutex_lock](https://man7.org/linux/man-pages/man3/pthread_mutex_lock.3p.html) · the POSIX specification of the mutex calls
- Course: [MIT 6.S081 lecture notes on locks](https://pdos.csail.mit.edu/6.S081/2023/schedule.html) · xv6 lectures and notes on locking in a real kernel
:::

### Hardware support: atomics, compare-and-swap and memory barriers

::: plain
A lock cannot be built from ordinary reads and writes alone, because "check the lock is free, then mark it taken" is itself two steps that another thread can split. So the CPU offers a special instruction that does "check and change" as one unbreakable step, like a turnstile that lets exactly one person through at a time. The most useful one is **compare-and-swap** (CAS): "if this location still holds the value I expect, replace it with my new value, and tell me whether you did." Every lock, counter and lock-free queue is built on a handful of such instructions.
:::

**The atomic instructions.** All of these read and write one memory word as a single step that no other core can interrupt.

| Primitive | Meaning | Hardware |
|---|---|---|
| Test-and-set / exchange | Write 1 and return the old value | x86 `xchg`; ARM `swp` |
| Fetch-and-add | Add and return the old value | x86 `lock xadd`; ARM `ldadd` |
| Compare-and-swap | If `*p == expected` then `*p = new`; report success | x86 `lock cmpxchg`; ARM `cas` |
| Load-linked / store-conditional (LL/SC) | Load, and later store only if nobody wrote the location in between | ARM `ldxr`/`stxr`; RISC-V `lr`/`sc`; POWER |

x86 has a `lock` prefix that makes a read-modify-write instruction atomic. Classic ARM and RISC-V took the LL/SC route: `ldxr` loads and marks the address, `stxr` stores only if the mark survived, and a failed store means "retry". ARMv8.1 added single-instruction atomics (the "Large System Extensions", LSE) because LL/SC loops scale badly with many cores. C11 gives all of them a portable face in `<stdatomic.h>`: `atomic_fetch_add`, `atomic_exchange`, `atomic_compare_exchange_strong` and `_weak`. The `_weak` form may fail spuriously (on LL/SC machines the reservation can be lost for unrelated reasons) and is meant for loops.

**The CAS loop.** The standard pattern is: read the current value, compute the new one, try to CAS; if it failed, someone else changed the value, so retry with the fresh value. The program below increments a shared counter with a CAS loop, with a test-and-set spinlock, and with a pthread mutex, four threads each, a million times. It is complete and portable.

```c
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <time.h>

#define N 1000000
static _Atomic int x = 0;
static atomic_flag lock = ATOMIC_FLAG_INIT;
static long spin_count = 0;
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static long mutex_count = 0;
static long now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000 + t.tv_nsec / 1000000; }

static void *cas_add(void *a) {
    (void)a;
    for (int i = 0; i < N; i++) {
        int old = atomic_load(&x);
        while (!atomic_compare_exchange_weak(&x, &old, old + 1))
            ;                       /* on failure, old is reloaded; try again */
    }
    return NULL;
}
static void *spin_add(void *a) {
    (void)a;
    for (int i = 0; i < N; i++) {
        while (atomic_flag_test_and_set_explicit(&lock, memory_order_acquire))
            ;                       /* spin */
        spin_count++;
        atomic_flag_clear_explicit(&lock, memory_order_release);
    }
    return NULL;
}
static void *mutex_add(void *a) {
    (void)a;
    for (int i = 0; i < N; i++) { pthread_mutex_lock(&m); mutex_count++; pthread_mutex_unlock(&m); }
    return NULL;
}
static long run(void *(*f)(void *)) {
    pthread_t t[4]; long s = now_ms();
    for (int i = 0; i < 4; i++) pthread_create(&t[i], NULL, f, NULL);
    for (int i = 0; i < 4; i++) pthread_join(t[i], NULL);
    return now_ms() - s;
}
int main(void) {
    long a = run(cas_add), b = run(spin_add), c = run(mutex_add);
    printf("CAS loop   : x=%d  %ld ms\n", x, a);
    printf("spinlock   : count=%ld  %ld ms\n", spin_count, b);
    printf("mutex      : count=%ld  %ld ms\n", mutex_count, c);
    return 0;
}
// Output (one run on an 8-core Apple Silicon Mac; times vary run to run):
// CAS loop   : x=4000000  249 ms
// spinlock   : count=4000000  205 ms
// mutex      : count=4000000  116 ms
```

All three are correct. The timing surprise (the mutex won in both of my runs: 116 and 60 ms on the second) is worth remembering: a heavily contended atomic is not free, and a "fast" lock is not always faster than a lock that lets losing threads sleep. The next topic explains why.

**Why contention is expensive: cache coherence.** Each core has private caches. The hardware keeps them consistent with a **coherence protocol** (the textbook version is MESI: each cache line is Modified, Exclusive, Shared or Invalid). To write a line, a core must first own it exclusively, which invalidates every other core's copy. If four cores all hammer one counter, the line bounces between their caches on every operation. An atomic instruction on a line another core owns has to wait for that transfer, which costs tens to hundreds of cycles against one cycle for a private add.

**Memory barriers.** Besides atomicity you need **ordering**. CPUs and compilers reorder independent memory operations for speed, and each core buffers its stores before they reach the cache. A **memory barrier** (fence) forbids certain reorderings across it. C11 expresses this as **memory orders** on each atomic operation. The two you need first: **release** on a store ("everything I wrote before this store is visible to anyone who sees this store") and **acquire** on a load ("everything after this load sees what the releasing thread wrote before"). A lock acquire is an acquire operation and an unlock is a release operation; that is how a lock keeps the protected data from leaking out of the critical section. The default `memory_order_seq_cst` is the strongest and simplest. The memory-models topic shows a run where ordering visibly matters.

> **Pitfall:** Atomic does not mean "safe to compose". `if (atomic_load(&n) > 0) atomic_fetch_sub(&n, 1)` is two atomic operations with a race between them (another thread can take the last one). Use a CAS loop, or one lock around the whole check and action.

> **Tip:** Prefer `atomic_fetch_add` over a CAS loop for plain counters: on hardware with a native atomic add it is one instruction that cannot fail, while the CAS loop may retry under contention.

::: deeper
**False sharing.** Coherence works on whole cache lines (64 bytes on most x86 and ARM server chips; `sysctl -n hw.cachelinesize` says 128 on this Mac). Two unrelated variables on the same line behave as if they were shared. I measured it: two threads each incrementing their own `volatile long` a hundred million times. Adjacent in memory (8 bytes apart) the runs took 172 ms and 143 ms; with 120 bytes of padding between them (128 bytes apart) they took 67 ms and 38 ms. Nothing was shared logically, yet the unpadded version was two to four times slower. In Java this is why `@Contended` and `LongAdder` (which stripes a counter across cells) exist; in C you pad or align to the line size.

**The ABA hazard and the reservation.** CAS only checks that the value is *equal*, not that it is *unchanged*. If a location goes A, B, A between your read and your CAS, the CAS succeeds although the world changed. LL/SC does not have this problem (the store fails if anyone wrote the location, even with the same value), which is one reason CAS-based algorithms need extra care; the lock-free topic returns to it.

**Atomic width and alignment.** Atomics work on naturally aligned words (1, 2, 4, 8 bytes, and 16 on some machines with `cmpxchg16b`). A misaligned atomic may span two cache lines; x86 handles it with a very slow bus lock (and Linux can even be configured to flag it as "split lock"), and ARM may fault. Structures holding atomics should keep them aligned.

**x86 vs ARM strength.** On x86 every `lock`-prefixed instruction is also a full barrier. On ARM, plain `ldxr`/`stxr` have no ordering by themselves; the compiler adds acquire/release variants (`ldaxr`, `stlxr`) or separate `dmb` barrier instructions as your chosen memory order requires. Using `seq_cst` everywhere is correct on both, just not always the fastest.

> **Interview:** "What is compare-and-swap and how do you build a lock or a counter with it?" CAS atomically compares a memory word with an expected value and, only if equal, writes a new value, returning whether it succeeded. A counter: read the value, compute value + 1, CAS; on failure the value changed, so re-read and retry. A spinlock: CAS the lock word from 0 to 1 in a loop until it succeeds, and unlock with a store of 0 using release ordering.

> **Interview:** "What is false sharing?" Independent variables that live on the same cache line. When different cores write them, the coherence protocol keeps moving the line between their caches, so the threads slow each other down although they share no data. Fix it by padding or aligning hot per-thread data to a cache line, or by keeping it thread-local.
:::

::: check
?? Why can a lock not be built from plain loads and stores alone?
Testing the lock and setting it are two separate steps, so two threads can both see it free and both take it. Hardware needs a single atomic "test and change" instruction such as CAS or exchange.

?? What does `atomic_compare_exchange_weak(&x, &old, old + 1)` do when it fails?
It writes the current value of `x` into `old` and returns false, so the loop can recompute from the fresh value and try again. The weak form may also fail spuriously, which is why it is used in a loop.

?? What do acquire and release ordering guarantee?
A release store makes all earlier writes of that thread visible to any thread that reads the stored value with an acquire load, and the acquire side cannot move later accesses before that load. Together they carry data from one thread to another through a flag or a lock.
:::

::: resources
- Article: [Preshing, "Memory barriers are like source control operations"](https://preshing.com/20120710/memory-barriers-are-like-source-control-operations/) · the clearest mental model for fences
- Article: [Preshing, "Acquire and release semantics"](https://preshing.com/20120913/acquire-and-release-semantics/) · what the two orderings promise
- Video: [Herb Sutter, atomic Weapons 1 of 2 (C++ and Beyond 2012)](https://www.youtube.com/watch?v=A8eCGOqgvH4) · the best long talk on atomics and memory orders (C++ syntax, same model as C11)
- Video: [Fedor Pikus, C++ atomics from basic to advanced (CppCon 2017)](https://www.youtube.com/watch?v=ZQFzMfHIxng) · what atomics really compile to
- Docs: [cppreference: C atomic operations and memory_order](https://en.cppreference.com/w/c/atomic/memory_order) · the exact meaning of each order
- Book: [OSTEP, Locks](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-locks.pdf) · test-and-set, compare-and-swap, LL/SC and fetch-and-add locks
- Docs: [Linux kernel memory barriers](https://www.kernel.org/doc/Documentation/memory-barriers.txt) · the reference text, very detailed
:::

### Mutexes, spinlocks and futexes

::: plain
A **mutex** is a room key with a sign-up sheet: if the key is taken, you put your name down and go to sleep; the person leaving wakes the next name. A **spinlock** is standing at the door and trying the handle over and over. Standing is quicker if the wait is a few seconds and the owner is certainly inside working; it wastes a whole person if the wait is long or the owner has been called away. A **futex** is the clever part underneath: in the common case nobody else wants the key, so you just pick it up yourself without calling the receptionist (the kernel) at all.
:::

**Spin or sleep.** When a lock is taken, a thread has two choices.

| | Spinlock | Mutex (sleeping lock) |
|---|---|---|
| Waiting thread | Loops on the CPU, retrying the atomic | Asks the kernel to put it to sleep |
| Cost if the lock is free | One atomic instruction | One atomic instruction (same) |
| Cost if the wait is short | Excellent: no context switch | Poor: two context switches (sleep, wake), microseconds |
| Cost if the wait is long | Burns a full core doing nothing | Excellent: the CPU runs something else |
| Danger | Lock holder gets preempted while others spin | Cannot be used where sleeping is forbidden (interrupt handlers) |
| Typical home | Kernel code, very short critical sections, real-time cores | Application code |

In user space, use a mutex unless you have measured a reason not to. The kernel uses spinlocks everywhere for very short sections: while a kernel thread holds a spinlock, preemption is disabled on that core, so the holder cannot be descheduled, and the section is kept to a few instructions. The Linux kernel's modern spinlock is a queued lock (`qspinlock`) that gives each waiting core its own cache line to spin on, so the lock word is not bounced between all waiters.

**A spinlock done properly.** My `spin_add` above spins by calling test-and-set in a loop, and every attempt is a write that steals the cache line. The improvement is **test-and-test-and-set**: spin with an ordinary *read* (which hits the local cache and generates no coherence traffic) and only attempt the atomic when the lock looks free; add a CPU hint (`pause` on x86, `yield` on ARM) inside the loop. In my run the plain test-and-set spinlock took 205 to 219 ms for 4 million lock operations with four threads, against 60 to 116 ms for the pthread mutex on the same Mac. I cannot say exactly why on macOS (its mutex internals are not something I checked), but the two generic reasons are that spinners waste the cores that the lock holder might need, and that each failed attempt is a coherence-traffic write.

**Mutex types.** POSIX mutexes come in flavours set by `pthread_mutexattr_settype`: *normal* (the default; relocking by the owner is undefined), *recursive* (the owner may lock again and must unlock the same number of times), and *errorcheck* (relocking or unlocking someone else's lock returns an error instead of hanging). A recursive mutex usually signals a design problem (a function cannot tell whether its caller holds the lock); prefer splitting into a locked wrapper and an unlocked internal function.

**How a mutex sleeps: the futex.** A **futex** ("fast userspace mutex") is a Linux system call, `futex(2)`, that the C library's mutex uses only when it has to. The lock is a 32-bit integer in user memory. Lock is an atomic CAS from 0 to 1 and unlock is an atomic store (or exchange) back to 0: no system call if there was no contention, so an uncontended lock costs a few nanoseconds. Only when the CAS fails does the thread call `futex(FUTEX_WAIT, &word, 1)`, which says "put me to sleep if `*word` is still 1". The unlocker, if it saw that there were waiters, calls `futex(FUTEX_WAKE, &word, 1)`. The kernel keeps a hash table of wait queues keyed by the word's address and never interprets the value itself (beyond the compare inside the wait), which is why one mechanism serves mutexes, condition variables, semaphores and barriers. Drepper's paper "Futexes are tricky" (link below) describes the classic three-state mutex: 0 unlocked, 1 locked without waiters, 2 locked with waiters, so the unlocker knows whether a wake-up call is needed.

[[fig:sync_futex]]

I could check on a real Linux kernel that a thread blocked on a lock sits in that system call. I ran a Python thread blocked on a second `Lock.acquire()` on an Ubuntu 24.04 machine (kernel 6.8, ARM64) and read its `/proc` entries (the Docker VM has no compiler, strace or perf, so this is the tool available):

```bash
# Linux only. Inside a process with a thread blocked on a lock:
cat /proc/PID/task/TID/syscall     # first field is the syscall number
cat /proc/PID/task/TID/wchan       # the kernel function it sleeps in
# Output for the blocked thread:
# syscall 98
# wchan futex_wait_queue
```

Syscall 98 is `futex` on ARM64 (on x86-64 it is 202). On a machine with `strace`, `strace -f -e trace=futex ./program` shows the same calls; when you see a program spending its time in `futex`, it is waiting on a lock or a condition variable. macOS has its own equivalent, and `pthread_mutex_lock` on a Mac does not use Linux futexes.

> **Pitfall:** Holding a lock while doing slow work (disk, network, a database call) turns every other thread into a waiter. Keep critical sections short: copy the data out under the lock, release, then do the slow part. Never call unknown code (callbacks, virtual methods) while holding a lock: it may lock something else and deadlock.

> **Tip:** Hand-rolled spinlocks in user space are rarely a good idea on a machine shared with other processes. If the holder's time slice ends while you spin, you waste yours too. If you must, measure with your real workload.

::: deeper
**Priority inversion.** A low-priority thread holds a lock; a high-priority thread waits for it; a medium-priority thread that does not need the lock keeps the CPU, so the low-priority thread never runs to release it. This made the Mars Pathfinder lander reset itself in 1997. The fix is **priority inheritance**: the lock holder temporarily runs at the waiter's priority. POSIX exposes it as `PTHREAD_PRIO_INHERIT` on a mutex, and Linux implements it with PI futexes (`FUTEX_LOCK_PI`). Real-time Linux (`PREEMPT_RT`) relies on it.

**Robust mutexes.** If a thread dies holding a normal mutex, everyone else waits forever. A *robust* mutex (`pthread_mutexattr_setrobust`) makes the next locker get `EOWNERDEAD` so it can repair the data and call `pthread_mutex_consistent`. Process-shared mutexes in shared memory (between processes) need this.

**Fairness and the thundering herd.** A plain mutex makes no promise about who gets the lock next; a running thread that unlocks and immediately relocks can starve sleepers (Linux and Java default to non-fair locks because handing the lock to a sleeper costs a context switch). `futex` operations also let you wake one waiter, wake many, or requeue waiters from a condition variable to a mutex to avoid waking everyone just to have them block again. Newer kernels add `futex_waitv` (Linux 5.16), which waits on several futexes at once; it was added mainly for Windows-game compatibility layers.

> **Interview:** "Spinlock vs mutex: when do you use which?" A spinlock busy-waits and avoids the cost of sleeping and waking, so it wins only when the critical section is extremely short, the holder cannot be preempted (kernel code with preemption disabled, or a real-time pinned core) and there is more than one CPU. Otherwise use a mutex, which puts waiters to sleep and gives the CPU to threads that can make progress. Interrupt handlers cannot sleep, so they use spinlocks.

> **Interview:** "What is a futex and why is it fast?" A futex is a kernel facility for building user-space locks. The lock state lives in user memory and is manipulated with atomic instructions, so uncontended lock and unlock involve no system call. Only on contention does a thread call `futex(FUTEX_WAIT)` to sleep, and the unlocker calls `FUTEX_WAKE`. The kernel only maintains wait queues keyed by address.
:::

::: check
?? Why does the Linux kernel use spinlocks, but application code usually uses mutexes?
Kernel critical sections are tiny and run with preemption disabled, so spinning is cheap and the holder is guaranteed to be running; some kernel code (interrupt handlers) is not allowed to sleep at all. Applications have long and unpredictable sections and a scheduler that may deschedule the holder, so sleeping is the safer choice.

?? What happens inside a futex-based mutex when the lock is free, and when it is held?
Free: a single atomic compare-and-swap takes it and no system call happens. Held: the thread calls `futex(FUTEX_WAIT)` and sleeps in a kernel queue keyed by the lock's address; the unlocker calls `FUTEX_WAKE` to wake one waiter.

?? What is priority inversion and how is it fixed?
A high-priority thread waits for a lock held by a low-priority thread that is starved by medium-priority threads. Priority inheritance temporarily raises the holder to the waiter's priority so it can finish and release the lock.
:::

::: resources
- Article: [Ulrich Drepper, "Futexes are tricky" (PDF)](https://www.akkadia.org/drepper/futex.pdf) · the original paper that explains the three-state mutex
- Docs: [man7: futex(2)](https://man7.org/linux/man-pages/man2/futex.2.html) · every operation and the semantics of wait and wake
- Article: [LWN, "A futex overview and update"](https://lwn.net/Articles/360699/) · how the mechanism evolved
- Video: [Futex: fast userspace mutex (LKCAMP talk)](https://www.youtube.com/watch?v=WAvtBD25AJ0) · a long walkthrough of futex internals
- Video: [Low Level: how does a Mutex even work?](https://www.youtube.com/watch?v=1tZhmTnk-vc) · short visual intro to atomics under a mutex
- Docs: [Linux kernel: locking types](https://docs.kernel.org/locking/locktypes.html) · spinlock, mutex, rwlock and their sleeping rules in the kernel
- Book: [OSTEP, Locks](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-locks.pdf) · spinning vs sleeping and the Linux futex-based lock
:::

### Semaphores and condition variables

::: plain
A **semaphore** is a jar of tokens. Taking a token (`wait`) when the jar is empty makes you sleep until someone drops one in (`post`). With one token it works like a key; with ten it lets ten threads in at once; with zero at the start it is a bell that one thread rings and another waits for. A **condition variable** is a waiting room attached to a mutex: "I will sleep here until the thing I am waiting for becomes true", with the promise that you give up the mutex while you sleep so others can make it true, and get it back before you wake.
:::

**Two different jobs.** Locks give **mutual exclusion**: only one thread in the section. Many problems need **signalling** instead: one thread must wait until another has done something ("data is ready", "a slot is free", "the job finished"). Semaphores and condition variables are the signalling tools.

**Semaphores.** Edsger Dijkstra introduced them in the 1960s, with operations named P (*proberen*, to try) and V (*verhogen*, to raise); POSIX calls them `sem_wait` and `sem_post`. A semaphore holds a non-negative integer. `wait` decrements it, sleeping first if it is zero. `post` increments it and wakes one sleeper. Two standard uses:

| Initial value | Use | Pattern |
|---|---|---|
| 1 (**binary**) | Mutual exclusion | `wait; critical section; post` |
| 0 | Signalling: "A happens before B" | B calls `wait`, A calls `post` |
| k (**counting**) | Limit concurrency to k, or count free slots | A pool of k connections; `wait` to borrow, `post` to return |

The next program uses the second pattern: the worker must not read `data` until `main` has written it. POSIX unnamed semaphores (`sem_init`) are not implemented on macOS: the call returns -1 with `Function not implemented` (I ran it, and `clang` also warns that `sem_init` is deprecated). Named semaphores (`sem_open`) work on both macOS and Linux, so the example uses one:

```c
#include <fcntl.h>
#include <pthread.h>
#include <semaphore.h>
#include <stdio.h>
#include <unistd.h>

static sem_t *ready;     /* starts at 0: a signal, not a lock */
static int data = 0;

static void *worker(void *a) {
    (void)a;
    sem_wait(ready);                       /* sleeps until main posts */
    printf("worker sees data = %d\n", data);
    return NULL;
}
int main(void) {
    sem_unlink("/sync_demo");
    ready = sem_open("/sync_demo", O_CREAT | O_EXCL, 0600, 0);
    if (ready == SEM_FAILED) { perror("sem_open"); return 1; }
    pthread_t t;
    pthread_create(&t, NULL, worker, NULL);
    usleep(100000);
    data = 42;
    sem_post(ready);                       /* wake the worker */
    pthread_join(t, NULL);
    sem_close(ready); sem_unlink("/sync_demo");
    return 0;
}
// Output:
// worker sees data = 42
```

On Linux you would use `sem_init` and link with `-pthread`. The `sem_wait` also makes the write to `data` visible: `post` is a release and `wait` is an acquire.

**Semaphore vs mutex.** A binary semaphore looks like a mutex but is not the same: a mutex has an **owner** (only the thread that locked may unlock), which allows error checking, recursion and priority inheritance. A semaphore has no owner; any thread may `post`. Use a mutex to protect data and a semaphore to signal events or count resources.

**Condition variables.** A **condition variable** (condvar) lets a thread wait for an arbitrary condition about shared state, such as "the queue is not empty". It is always used with a mutex that protects that state. The waiter calls `pthread_cond_wait(&cv, &m)` while holding `m`: this atomically unlocks `m` and sleeps, and relocks `m` before it returns. Another thread changes the state under the mutex and calls `pthread_cond_signal` (wake one waiter) or `pthread_cond_broadcast` (wake all).

```c
#include <pthread.h>
#include <stdio.h>
#include <unistd.h>

static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cv = PTHREAD_COND_INITIALIZER;
static int ready = 0;                 /* the condition: protected by m */

static void *waiter(void *a) {
    (void)a;
    pthread_mutex_lock(&m);
    while (!ready)                    /* re-check after every wake-up */
        pthread_cond_wait(&cv, &m);   /* unlocks m, sleeps, relocks m before returning */
    printf("waiter: condition true, proceeding\n");
    pthread_mutex_unlock(&m);
    return NULL;
}
int main(void) {
    pthread_t t;
    pthread_create(&t, NULL, waiter, NULL);
    sleep(1);
    pthread_mutex_lock(&m);
    ready = 1;                        /* change the condition while holding the mutex */
    pthread_cond_signal(&cv);
    pthread_mutex_unlock(&m);
    pthread_join(t, NULL);
    return 0;
}
// Output (after about one second):
// waiter: condition true, proceeding
```

**The three rules of condition variables.**

1. **Always wait in a `while` loop**, never an `if`. POSIX allows **spurious wakeups** (the wait returns although nobody signalled), and another thread may have made the condition false again between the signal and your relock (a "stolen" wakeup). The loop re-tests the condition every time.
2. **Always change the condition while holding the mutex.** Otherwise the waiter can test the condition (false), the other thread sets it and signals before the waiter reaches `wait`, and the signal is lost: the waiter sleeps forever. This is the **lost wakeup**.
3. **A condvar has no memory.** `signal` with nobody waiting does nothing at all; the *predicate variable* (`ready`) carries the state. This is the main difference from a semaphore, which remembers posts in its counter.

> **Pitfall:** `pthread_cond_wait` without a loop is the most common concurrency bug in code reviews. It works in every test and fails once in a million runs under load.

> **Pitfall:** Forgetting that `wait` releases the mutex. While the thread sleeps, other threads can and do change the shared state; when it wakes, everything it checked before the wait may be stale.

> **Tip:** In Python use `threading.Condition` with `with cond: cond.wait_for(predicate)`, which contains the loop for you. In Java use `Condition.await()` inside a `while`, or just use `BlockingQueue`.

::: deeper
**Monitors.** A **monitor** is a language-level packaging of "one mutex, plus the data it guards, plus condition variables". Java's `synchronized` with `wait()` and `notify()` is a monitor; `synchronized` methods lock the object, and `wait` must be called in a loop for the same reasons. C has no monitors, only the pieces.

**Signal inside or outside the lock?** Both are legal. Signalling after unlocking can avoid the woken thread immediately blocking on the mutex you still hold (some C libraries optimise this away with "wait morphing", where the kernel moves the waiter from the condvar queue to the mutex queue). Signalling while locked is simpler to reason about, and is required if the predicate could be destroyed right after the unlock.

**Signal vs broadcast.** Use `signal` when any one waiter can make progress and all waiters wait for the same condition. Use `broadcast` when waiters wait for different conditions on one condvar, or when the change might let several proceed (for example "the buffer was closed"). Broadcast is always correct but can cause a **thundering herd**: everyone wakes, one wins, the rest sleep again.

**Semaphores from condvars and back.** Each can implement the other. A semaphore is a counter plus a mutex and a condvar; a condvar cannot easily be built from semaphores without extra care about races. This is why most modern libraries offer mutex + condvar as the basic pair and build semaphores, latches and barriers on top (Java's `CountDownLatch`, Python's `threading.Event` and `Barrier`).

**macOS.** Apple's own semaphore type is `dispatch_semaphore_t` in Grand Central Dispatch; POSIX named semaphores exist but unnamed ones do not. Portable code uses a mutex and a condvar pair, or a library wrapper.

> **Interview:** "Why must `pthread_cond_wait` be in a while loop?" Because of spurious wakeups and stolen wakeups: after the wait returns the thread owns the mutex again, but the condition may be false because the wakeup was spurious or another thread acted first. The loop re-checks the predicate each time, so correctness does not depend on how many wakeups happen.

> **Interview:** "Mutex vs semaphore?" A mutex is owned by the thread that locks it and guards data; only the owner may unlock. A semaphore is a counter with no owner, used to signal events or to count resources, and any thread may post it. A binary semaphore can imitate a mutex but lacks ownership, so it cannot offer priority inheritance or error checking.
:::

::: check
?? Why does `pthread_cond_wait` take a mutex argument?
It unlocks the mutex and starts sleeping as one atomic step, so no signal can arrive in the gap and be lost, and it relocks the mutex before returning so the caller can test the shared state safely.

?? What is the difference between `signal` on a condition variable and `post` on a semaphore when nobody is waiting?
The condvar signal is lost, since a condition variable stores nothing and the predicate variable holds the state. The semaphore post increments its counter, so a later `wait` returns at once.

?? A semaphore starts at 3. What does it let you do?
Allow up to three threads inside a section at once (for example three database connections), because each `wait` takes one token and each `post` returns one; the fourth thread sleeps until one comes back.
:::

::: resources
- Book: [OSTEP, Condition variables](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-cv.pdf) · why the while loop, with the producer-consumer bug walked through
- Book: [OSTEP, Semaphores](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-sema.pdf) · semaphores as locks and as signals
- Book: [The Little Book of Semaphores (free PDF)](https://greenteapress.com/wp/semaphores/) · dozens of puzzles, the best practice material on this topic
- Video: [CS 162 Lecture 5: Semaphores, condition variables (UC Berkeley, Fall 2013)](https://www.youtube.com/watch?v=DaOLlnOV0s0) · full lecture with the bounded buffer
- Docs: [man7: pthread_cond_wait](https://man7.org/linux/man-pages/man3/pthread_cond_wait.3p.html) · the exact POSIX rules including spurious wakeups
- Docs: [man7: sem_overview](https://man7.org/linux/man-pages/man7/sem_overview.7.html) · POSIX semaphores on Linux, named and unnamed
- Article: [Wikipedia: Monitor (synchronization)](https://en.wikipedia.org/wiki/Monitor_%28synchronization%29) · mutex plus condition variables packaged as a language feature
:::

### Readers-writer locks and the classic problems: producer-consumer and dining philosophers

::: plain
A library reference book can be read by many people at once, but if someone wants to rewrite a page, everyone else must step away until they finish. That is a **readers-writer lock**: many readers together, or one writer alone. The **producer-consumer** problem is a conveyor belt with limited room: the packer must wait when it is full, the shipper when it is empty. The **dining philosophers** are five people sharing five forks who each need two to eat: they show how perfectly reasonable rules can freeze everybody.
:::

**Readers-writer locks.** A mutex treats reads like writes, which wastes parallelism when data is read far more often than it changes (a configuration table, a routing cache, a lookup dictionary). A **readers-writer lock** (`pthread_rwlock_t`) allows any number of threads to hold it for reading together, or exactly one to hold it for writing. The program below has three reader threads and one writer and checks the final state:

```c
#include <pthread.h>
#include <stdio.h>
static pthread_rwlock_t rw = PTHREAD_RWLOCK_INITIALIZER;
static int config = 0;
static long reads = 0;
static pthread_mutex_t rm = PTHREAD_MUTEX_INITIALIZER;
static void *reader(void *a) {
    (void)a; long local = 0;
    for (int i = 0; i < 200000; i++) { pthread_rwlock_rdlock(&rw); local += config; pthread_rwlock_unlock(&rw); }
    if (local < 0) return NULL;
    pthread_mutex_lock(&rm); reads += 200000; pthread_mutex_unlock(&rm);
    return NULL;
}
static void *writer(void *a) {
    (void)a;
    for (int i = 0; i < 1000; i++) { pthread_rwlock_wrlock(&rw); config++; pthread_rwlock_unlock(&rw); }
    return NULL;
}
int main(void) {
    pthread_t r[3], w;
    for (int i = 0; i < 3; i++) pthread_create(&r[i], NULL, reader, NULL);
    pthread_create(&w, NULL, writer, NULL);
    for (int i = 0; i < 3; i++) pthread_join(r[i], NULL);
    pthread_join(w, NULL);
    printf("reads %ld, config %d\n", reads, config);
    return 0;
}
// Output:
// reads 600000, config 1000
```

> **Pitfall:** A readers-writer lock is not automatically faster. Taking a read lock still performs an atomic update of a shared counter, so many readers on many cores still bounce one cache line. It pays off only when the read-side section is long enough to matter and reads greatly outnumber writes. For tiny sections a plain mutex is often faster; for read-mostly data with hot readers look at RCU (two topics ahead).

**Who goes first?** If readers keep arriving, a waiting writer may never get in: **writer starvation**. If writers are always preferred, readers may starve. The POSIX standard leaves the policy to the implementation. glibc lets you choose (`pthread_rwlockattr_setkind_np`) and by default prefers readers, which is good for throughput and bad for writer latency; Java's `ReentrantReadWriteLock` can be made fair. You also cannot **upgrade** a read lock to a write lock in place without risking deadlock: two readers that both try to upgrade each wait for the other to release. Release, then take the write lock and re-check.

**Producer-consumer (bounded buffer).** Producers add items, consumers remove them, through a buffer of fixed size. The requirements: producers wait when the buffer is full, consumers wait when it is empty, and no two threads corrupt the buffer. This is the skeleton of every queue between pipeline stages (a Kafka consumer handing batches to worker threads, a thread pool's task queue, a logging queue). With a mutex and two condition variables:

[[fig:sync_boundedbuf]]

```c
#include <pthread.h>
#include <stdio.h>

#define CAP 4
#define ITEMS 100000
static int buf[CAP], head = 0, tail = 0, count = 0;
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t not_full = PTHREAD_COND_INITIALIZER;
static pthread_cond_t not_empty = PTHREAD_COND_INITIALIZER;
static long sum_in = 0, sum_out = 0;

static void put(int v) {
    pthread_mutex_lock(&m);
    while (count == CAP)                       /* while, not if */
        pthread_cond_wait(&not_full, &m);
    buf[tail] = v; tail = (tail + 1) % CAP; count++;
    pthread_cond_signal(&not_empty);
    pthread_mutex_unlock(&m);
}
static int get(void) {
    pthread_mutex_lock(&m);
    while (count == 0)
        pthread_cond_wait(&not_empty, &m);
    int v = buf[head]; head = (head + 1) % CAP; count--;
    pthread_cond_signal(&not_full);
    pthread_mutex_unlock(&m);
    return v;
}
static void *producer(void *a) { (void)a; for (int i = 1; i <= ITEMS; i++) { put(i); sum_in += i; } return NULL; }
static void *consumer(void *a) { (void)a; for (int i = 1; i <= ITEMS; i++) sum_out += get(); return NULL; }

int main(void) {
    pthread_t p, c;
    pthread_create(&p, NULL, producer, NULL);
    pthread_create(&c, NULL, consumer, NULL);
    pthread_join(p, NULL); pthread_join(c, NULL);
    printf("produced sum %ld, consumed sum %ld, left in buffer %d\n", sum_in, sum_out, count);
    return 0;
}
// Output:
// produced sum 5000050000, consumed sum 5000050000, left in buffer 0
```

With a capacity of 4 and 100 000 items, the two threads hand values across hundreds of thousands of times, and every item arrives exactly once (the sums match). I also compiled it with `-fsanitize=thread`: ThreadSanitizer reported nothing. The same structure with semaphores uses three of them: `empty` (starts at CAP), `full` (starts at 0) and a mutex (or binary semaphore) around the buffer update; producers do `wait(empty); lock; add; unlock; post(full)`. The semaphore version is shorter, the condvar version generalises better (for example to "wait until the buffer has at least 10 items").

> **Tip:** In production code, do not write this yourself. Python has `queue.Queue(maxsize=n)`, Java has `ArrayBlockingQueue`, Go has buffered channels. They are exactly this structure, tested. The value of writing it once is understanding what they do when they block.

**Dining philosophers.** Five philosophers sit at a round table with a fork between each pair. To eat, a philosopher needs both adjacent forks. If everyone picks up the left fork and then reaches for the right, all five hold one fork and wait forever: a **deadlock** (the next group covers it fully). The problem, posed by Dijkstra, is a compact model of threads needing several resources. Standard fixes:

| Fix | Idea | Catch |
|---|---|---|
| Resource ordering | Number the forks; always take the lower-numbered one first | None for correctness; simple and common |
| Limit the table | At most four philosophers try to eat at once (a semaphore of 4) | Needs a shared counter |
| Arbitrator | A waiter (one mutex) grants both forks or none | Serialises all eating |
| Asymmetry | Odd philosophers take left first, even ones right first | Relies on a fixed pattern |

Resource ordering, the fix you will use in real code, in C:

```c
#include <pthread.h>
#include <stdio.h>
#define N 5
static pthread_mutex_t fork_[N];
static int meals[N];
static void *philosopher(void *arg) {
    int id = (int)(long)arg;
    int a = id, b = (id + 1) % N;
    if (a > b) { int t = a; a = b; b = t; }     /* always take the lower-numbered fork first */
    for (int i = 0; i < 100000; i++) {
        pthread_mutex_lock(&fork_[a]);
        pthread_mutex_lock(&fork_[b]);
        meals[id]++;                              /* eat */
        pthread_mutex_unlock(&fork_[b]);
        pthread_mutex_unlock(&fork_[a]);
    }
    return NULL;
}
int main(void) {
    pthread_t t[N];
    for (int i = 0; i < N; i++) pthread_mutex_init(&fork_[i], NULL);
    for (long i = 0; i < N; i++) pthread_create(&t[i], NULL, philosopher, (void *)i);
    for (int i = 0; i < N; i++) pthread_join(t[i], NULL);
    for (int i = 0; i < N; i++) printf("philosopher %d ate %d times\n", i, meals[i]);
    return 0;
}
// Output:
// philosopher 0 ate 100000 times
// philosopher 1 ate 100000 times
// philosopher 2 ate 100000 times
// philosopher 3 ate 100000 times
// philosopher 4 ate 100000 times
```

Philosopher 4 would naively take fork 4 then fork 0; the swap makes it take fork 0 first like its neighbour, which breaks the circular wait. Each philosopher ate 100 000 times in about 0.3 seconds; fairness between them is not guaranteed by this solution (see starvation later).

::: deeper
**Where the classic problems show up in data work.** Readers-writer: a shared, periodically refreshed reference table (a broadcast variable or a feature-flag cache) read by every task and replaced on refresh. Producer-consumer: every stage boundary, and back-pressure is the bounded buffer's "full" state made visible: a full queue blocks the producer instead of letting memory grow without limit (an unbounded queue turns a slow consumer into an out-of-memory crash). Dining philosophers: a job that locks rows or files in different orders in different code paths.

**Semaphore-based bounded buffer and its classic mistake.** Swapping the order of the two waits (`lock; wait(empty)` instead of `wait(empty); lock`) deadlocks: a producer holding the mutex sleeps waiting for an empty slot, and the consumer that would free one cannot take the mutex. Rule of thumb: never sleep on one synchronisation object while holding another that your waker needs.

**The readers-writers problem has three flavours** in textbooks: readers-preference (writers may starve), writers-preference (readers may starve) and fair (arrival order). Real implementations add a "writer waiting" flag so that new readers queue behind a waiting writer, which avoids writer starvation at the price of less read parallelism. The Linux kernel's `rw_semaphore` (`rwsem`) does this and can also spin briefly when the holder is running.

**Lock-free and per-thread alternatives.** Producer-consumer between exactly one producer and one consumer can be made lock-free with a ring buffer and two indices, each written by one side only (a single-producer single-consumer queue). Kafka clients, audio pipelines and the Linux `kfifo` use that idea.

> **Interview:** "Implement a bounded blocking queue." Use a mutex, a buffer with head, tail and count, and two condition variables, `not_full` and `not_empty`. `put` locks, waits in a while loop while count equals capacity, inserts, signals `not_empty`, unlocks. `get` is the mirror image. Mention the while loop, the signal after the state change, and that a semaphore version needs `empty` and `full` counters plus a mutex, with the waits taken before the mutex.

> **Interview:** "How do you avoid deadlock among the dining philosophers?" Impose a global order on the forks and always acquire the lower-numbered one first, which removes circular wait. Alternatives are to admit at most four philosophers at a time, to use one arbitrator lock that grants both forks atomically, or to make odd and even philosophers pick up in different orders.
:::

::: check
?? When does a readers-writer lock help compared with a plain mutex, and when not?
It helps when the data is read far more than written and each read section is long enough that running readers in parallel saves time. For very short sections the extra bookkeeping (an atomic on a shared counter) costs as much as it saves, and a plain mutex can win.

?? Why does the bounded buffer need two condition variables rather than one?
Producers wait for "not full" and consumers for "not empty". With one condvar you must use `broadcast` and make everyone re-check, or a signal can wake the wrong kind of thread (a producer waking a producer) and the wake-up is wasted or lost.

?? What does resource ordering do to the dining philosophers?
It makes every philosopher take the lower-numbered fork first, so the circular wait (each holding the fork the next one needs) cannot form, and deadlock becomes impossible.
:::

::: resources
- Book: [OSTEP, Locks usage and concurrent data structures](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-locks-usage.pdf) · thread-safe counters, lists and queues and their scalability
- Book: [The Little Book of Semaphores (free PDF)](https://greenteapress.com/wp/semaphores/) · producer-consumer, readers-writers and dining philosophers with solutions
- Video: [CS162 Lecture 7: Semaphores, monitors and readers/writers (Kubiatowicz, 2020)](https://www.youtube.com/watch?v=U1HJA42uG6o) · the three readers-writers policies worked out
- Video: [Neso Academy: The Dining Philosophers Problem](https://www.youtube.com/watch?v=FYUi-u7UWgw) · exam-style walkthrough with the semaphore solution
- Article: [Wikipedia: Dining philosophers problem](https://en.wikipedia.org/wiki/Dining_philosophers_problem) · the standard solutions and their drawbacks
- Docs: [man7: pthread_rwlock_rdlock](https://man7.org/linux/man-pages/man3/pthread_rwlock_rdlock.3p.html) · POSIX rules, including the writer-preference wording
- Blog: [Preshing, "Locks aren't slow; lock contention is"](https://preshing.com/20111118/locks-arent-slow-lock-contention-is/) · why sharing, not locking, costs
:::

## Hard problems in concurrency

With locks in hand, you can now hurt yourself in more interesting ways. Deadlock freezes threads for ever, livelock keeps them busy while achieving nothing, starvation lets a few threads win while others never run, and the memory model makes code that looks sequential behave as if its lines had been shuffled. Finally we look at the advanced alternatives (lock-free structures and RCU) and at the tools that find these bugs before production does.

These problems share one trait: they are **rare and timing dependent**. A single test run tells you almost nothing, so the last topic of the section is about how to hunt them on purpose.

### Deadlock: the four conditions, detection, prevention and the Banker's algorithm

::: plain
Two drivers meet on a one-lane bridge, head to head. Each waits for the other to back up, and neither will. **Deadlock** is that standoff between threads: each holds something the other needs and waits for something the other holds, so none can ever move. Nothing is broken and nothing is busy: the threads are just asleep, for ever, and the CPU shows 0%.
:::

**The bug in 25 lines.** Thread 1 locks A then B. Thread 2 locks B then A. If each gets its first lock before the other takes its second, both wait for ever. The `usleep` below makes the unlucky timing certain so that the demonstration is repeatable; in real code the window is a few nanoseconds wide and the deadlock appears once a month under load. A watchdog in `main` reports it after one second.

```c
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static pthread_mutex_t A = PTHREAD_MUTEX_INITIALIZER, B = PTHREAD_MUTEX_INITIALIZER;

static void *t1(void *x) {            /* A then B */
    (void)x;
    pthread_mutex_lock(&A);
    usleep(100000);                    /* give t2 time to take B */
    printf("t1 holds A, wants B\n");
    pthread_mutex_lock(&B);
    printf("t1 got both\n");
    pthread_mutex_unlock(&B); pthread_mutex_unlock(&A);
    return NULL;
}
static void *t2(void *x) {            /* B then A: opposite order */
    (void)x;
    pthread_mutex_lock(&B);
    usleep(100000);
    printf("t2 holds B, wants A\n");
    pthread_mutex_lock(&A);
    printf("t2 got both\n");
    pthread_mutex_unlock(&A); pthread_mutex_unlock(&B);
    return NULL;
}
int main(void) {
    pthread_t a, b;
    pthread_create(&a, NULL, t1, NULL);
    pthread_create(&b, NULL, t2, NULL);
    sleep(1);                          /* watchdog: a healthy run finishes in ~0.1 s */
    puts("after 1 s neither thread has finished: deadlock");
    exit(1);
}
// Output (the order of the first two lines can swap):
// t2 holds B, wants A
// t1 holds A, wants B
// after 1 s neither thread has finished: deadlock
```

Neither "got both" line ever appears.

[[fig:sync_deadlock]]

**The four necessary conditions (Coffman, 1971).** A deadlock can occur only if all four hold at once:

| Condition | Meaning | Break it by |
|---|---|---|
| **Mutual exclusion** | A resource can be held by only one thread | Using shareable resources (read-only data, lock-free structures) |
| **Hold and wait** | A thread holds some resources while waiting for more | Acquiring everything at once, or releasing all before waiting |
| **No preemption** | A resource cannot be taken away from its holder | Using `trylock` and giving up, or timeouts |
| **Circular wait** | A cycle of threads, each waiting for the next one's resource | A global lock order |

The four conditions give you a map of every cure. Remove any one and deadlock is impossible.

**Prevention in practice: lock ordering.** Give every lock a rank (by address, by id, by a documented hierarchy) and always acquire in ascending order. A cycle needs some thread to go "backwards", so no cycle can form. For two mutexes, comparing addresses is a quick way to order them when you cannot know the roles in advance:

```c
/* acquire two locks in a global order, whatever order the caller names them */
void lock_both(pthread_mutex_t *x, pthread_mutex_t *y) {
    if (x > y) { pthread_mutex_t *t = x; x = y; y = t; }
    pthread_mutex_lock(x);
    if (y != x) pthread_mutex_lock(y);
}
```

The same rule applies to databases: two transactions that update rows 1 and 2 in opposite order will deadlock, and the standard cure is to touch rows in a consistent order (for example `ORDER BY id` before `UPDATE ... FOR UPDATE`). PostgreSQL detects the cycle after `deadlock_timeout` (1 second by default) and aborts one transaction with `ERROR: deadlock detected`; InnoDB detects it immediately and rolls back one victim. Your application must be ready to retry.

**Other cures.** *Trylock and back off*: take the first lock, `pthread_mutex_trylock` the second, and on failure release the first and retry. It breaks hold-and-wait but can cause livelock (the next topic), so add random delays. *Timeouts*: `pthread_mutex_timedlock` exists on Linux (I checked that it does not exist on macOS: the compiler reports it undeclared). *Don't hold locks across calls into unknown code*: callbacks and virtual methods may take other locks in another order.

**Detection and recovery.** If prevention is too costly, let deadlocks happen, find them and fix them. Maintain a **wait-for graph**: a node per thread (or transaction) and an edge from T1 to T2 when T1 waits for a lock that T2 holds. A cycle is a deadlock. Databases run this detector; the operating system does not do it for ordinary mutexes. Recovery means picking a **victim** and aborting or rolling it back (cheap to redo, has done the least work), which only makes sense for transactions, not for arbitrary threads. The Linux kernel has a debug feature, *lockdep*, that records the order in which lock *classes* are taken and warns about a possible inversion even if the deadlock did not happen this time.

**Finding a deadlocked process.** Look at all thread stacks: in a deadlock, every stuck thread is inside `pthread_mutex_lock` (or `__lll_lock_wait` / `futex_wait` on Linux). The commands (I did not capture output for them; macOS needs developer-tool permission to attach a debugger):

```bash
gdb -p PID -batch -ex "thread apply all bt"     # Linux
lldb -p PID --batch -o "thread backtrace all"   # macOS (and Linux with lldb)
jstack PID                                       # Java: reports "Found one Java-level deadlock"
py-spy dump --pid PID                            # Python: needs py-spy installed
```

**Avoidance: the Banker's algorithm.** Instead of forbidding a condition, the system checks every request and grants it only if the resulting state is **safe**: there is some order in which every process could still run to completion. Each process declares its maximum need in advance. The algorithm keeps `available` (free units per resource type), `allocation` (held now) and `need = max - allocation`. A state is safe if repeatedly you can find a process whose `need` fits into `work` (initially `available`), pretend it finishes, and add its `allocation` back. A request is granted only if, after pretending to grant it, the state is still safe. This is the classic example with five processes and three resource types, in Python:

```python
def is_safe(available, allocation, need):
    work = available[:]
    done = [False] * len(allocation)
    order = []
    progress = True
    while progress:
        progress = False
        for i in range(len(allocation)):
            if not done[i] and all(n <= w for n, w in zip(need[i], work)):
                work = [w + a for w, a in zip(work, allocation[i])]   # process i finishes, returns everything
                done[i] = True
                order.append(i)
                progress = True
    return all(done), order

def request(pid, req, available, allocation, need):
    if any(r > n for r, n in zip(req, need[pid])):
        return False, "asks for more than its declared maximum"
    if any(r > a for r, a in zip(req, available)):
        return False, "must wait: not enough available now"
    av = [a - r for a, r in zip(available, req)]                     # pretend to grant it
    al = [row[:] for row in allocation]; nd = [row[:] for row in need]
    al[pid] = [a + r for a, r in zip(al[pid], req)]
    nd[pid] = [n - r for n, r in zip(nd[pid], req)]
    ok, order = is_safe(av, al, nd)
    if ok:
        return True, ("granted, safe order " + str(order), av, al, nd)
    return False, "refused: would leave an unsafe state"

available = [3, 3, 2]
maximum = [[7, 5, 3], [3, 2, 2], [9, 0, 2], [2, 2, 2], [4, 3, 3]]
allocation = [[0, 1, 0], [2, 0, 0], [3, 0, 2], [2, 1, 1], [0, 0, 2]]
need = [[m - a for m, a in zip(mr, ar)] for mr, ar in zip(maximum, allocation)]

print("initial state safe?", is_safe(available, allocation, need))
ok, info = request(1, [1, 0, 2], available, allocation, need)
print("P1 asks [1,0,2]:", info[0] if ok else info)
available, allocation, need = info[1], info[2], info[3]
ok, info = request(4, [3, 3, 0], available, allocation, need)
print("P4 asks [3,3,0]:", info[0] if ok else info)
ok, info = request(0, [0, 2, 0], available, allocation, need)
print("P0 asks [0,2,0]:", info[0] if ok else info)
# Output:
# initial state safe? (True, [1, 3, 4, 0, 2])
# P1 asks [1,0,2]: granted, safe order [1, 3, 4, 0, 2]
# P4 asks [3,3,0]: must wait: not enough available now
# P0 asks [0,2,0]: refused: would leave an unsafe state
```

The last line is the point: P0's request for (0, 2, 0) fits into what is free, yet granting it would leave no process able to finish, so the banker says no and P0 waits. Unsafe does not mean deadlocked yet; it means deadlock is possible.

> **Pitfall:** The Banker's algorithm needs every process to declare its maximum demand up front and a fixed set of resources, so general-purpose systems (Linux, Windows) do not use it. It is an exam favourite and a good way to understand the idea of a safe state, but in real systems you use lock ordering, timeouts and detection.

> **Tip:** Document the lock order in a comment next to the lock declarations ("mutex A must be taken before B"). Reviewers can then check it; without it the order lives in one person's head.

::: deeper
**Deadlock vs starvation vs livelock.** In deadlock threads are blocked for ever. In livelock they keep running and changing state without progress. In starvation some thread waits for ever although the system as a whole progresses. The next topic covers the last two.

**Self-deadlock.** A thread that locks a non-recursive mutex it already holds deadlocks with itself (with a *normal* mutex the behaviour is undefined in POSIX; in practice it hangs). The usual cause is a function that locks, calling another function that also locks. Fix the design, or split into `foo_locked()` (caller holds the lock) and `foo()`.

**Other resources deadlock too.** Pipes (two processes each blocked writing to a full pipe that the other will only read after writing), connection pools (a thread holds one connection and waits for a second while all are taken), thread pools (a task submits a subtask to the same bounded pool and waits for it; with all workers busy waiting, none can run the subtask), and `fork` in a multithreaded program (the child inherits a locked mutex whose owner does not exist in the child; only async-signal-safe calls are allowed until `exec`). The thread pool case is very common in Spark and Java code.

**Detecting with a graph: the algorithm.** Build the wait-for graph and run a depth-first search for a cycle. With single-instance resources a cycle means deadlock; with several instances of a resource a cycle only means possible deadlock, and you need a matrix algorithm like the Banker's safety check (with current requests instead of maximum needs).

> **Interview:** "What are the conditions for deadlock and how do you prevent it?" Mutual exclusion, hold and wait, no preemption and circular wait must all hold. Preventing it means breaking one. The practical choice is circular wait: impose a global lock ordering. Others: acquire all locks at once, use trylock with back-off or timeouts so threads do not hold and wait for ever, or avoid locks through immutable or lock-free data. Databases instead detect cycles in a wait-for graph and abort a victim.

> **Interview:** "Explain the Banker's algorithm." Each process declares its maximum resource need. Before granting a request, the system pretends to grant it and checks whether the state is safe, meaning some order of processes exists where each can get its remaining need from what is free plus what earlier finishers return. If the state is safe the request is granted, otherwise the process waits. It avoids deadlock but needs advance knowledge of maximum demands, so it is rarely used in practice.

> **Interview:** "Your service has hung with 0% CPU. What do you do?" Capture all thread stacks (`jstack`, `gdb thread apply all bt`, `py-spy dump`) before restarting. If many threads sit in lock-wait functions, find which lock each waits for and who holds it; a cycle confirms the deadlock. Then fix the lock order, shorten critical sections, or add timeouts.
:::

::: check
?? Name the four conditions for deadlock and one way to break each.
Mutual exclusion (share the resource or use lock-free data), hold and wait (take all locks at once), no preemption (trylock and release on failure, or timeouts) and circular wait (a global lock order).

?? Why does a global lock order prevent deadlock?
A wait-for cycle needs some thread to wait for a lock ranked lower than one it already holds. If everyone acquires in ascending rank, every wait goes "upwards" and a cycle cannot close.

?? In the Banker's algorithm, what is a safe state and why can a request that fits the free resources still be refused?
A safe state has at least one order in which all processes can finish with the resources that are free plus those returned by earlier finishers. A request can fit now but leave a state where no process can complete, so it is refused to avoid possible deadlock.
:::

::: resources
- Book: [OSTEP, Common concurrency problems](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-bugs.pdf) · a study of real deadlocks in MySQL, Apache and Mozilla, and the four conditions
- Video: [Gate Smashers: Deadlock avoidance, Banker's algorithm with example](https://www.youtube.com/watch?v=7gMLNiEz3nw) · exam-style worked example
- Video: [Neso Academy: Deadlocks, Chapter 7](https://www.youtube.com/watch?v=7bnpFpYZtVk) · short introduction to the conditions
- Article: [Wikipedia: Banker's algorithm](https://en.wikipedia.org/wiki/Banker%27s_algorithm) · the data structures and the worked example used here
- Docs: [PostgreSQL: explicit locking and deadlocks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-DEADLOCKS) · how a real database detects and reports deadlocks
- Docs: [Linux kernel: runtime locking correctness validator (lockdep)](https://docs.kernel.org/locking/lockdep-design.html) · how the kernel finds lock-order problems before they hang
:::

### Livelock, starvation and fairness

::: plain
Two people meet in a narrow corridor. Both step left to let the other pass, then both step right, then left again. Nobody is stuck, both are moving all the time, and neither gets through: that is **livelock**. **Starvation** is the queue at a busy counter where a steady stream of people with quick questions keeps being served first, and one person with a long question waits the whole afternoon. **Fairness** is the rule that says everyone gets served in a reasonable time.
:::

**Livelock.** Threads are not blocked; they keep running, reacting to each other, and make no progress. The standard cause is an over-polite recovery from deadlock: "if I cannot get the second lock, release the first and try again at once". If both threads do exactly that in lockstep, they collide forever. The program below has two threads taking their two locks in opposite orders, but using `trylock` for the second lock and backing off when it fails. The `usleep` forces both to hold their first lock at the same time, as in the deadlock example.

```c
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static pthread_mutex_t A = PTHREAD_MUTEX_INITIALIZER, B = PTHREAD_MUTEX_INITIALIZER;
static volatile int done = 0;
static long retries[2];
static int use_backoff;

static void *polite(void *arg) {
    int id = (int)(long)arg;
    pthread_mutex_t *first = id == 0 ? &A : &B, *second = id == 0 ? &B : &A;
    unsigned seed = (unsigned)id + 1;
    while (!done) {
        pthread_mutex_lock(first);
        usleep(1000);                              /* both threads now hold their first lock */
        if (pthread_mutex_trylock(second) == 0) {  /* got both: do the work */
            pthread_mutex_unlock(second); pthread_mutex_unlock(first);
            done = 1;
            return NULL;
        }
        pthread_mutex_unlock(first);               /* be polite: back off and retry at once */
        retries[id]++;
        if (use_backoff) usleep(rand_r(&seed) % 5000);   /* random pause breaks the symmetry */
    }
    return NULL;
}
int main(int argc, char **argv) {
    use_backoff = argc > 1;
    pthread_t t[2];
    for (long i = 0; i < 2; i++) pthread_create(&t[i], NULL, polite, (void *)i);
    for (int s = 0; s < 20 && !done; s++) usleep(100000);   /* wait up to 2 s */
    printf("%s: finished=%d, retries t0=%ld t1=%ld\n", use_backoff ? "with random backoff" : "no backoff", done, retries[0], retries[1]);
    done = 1;
    pthread_join(t[0], NULL); pthread_join(t[1], NULL);
    return 0;
}
// Output of ./live (no argument), four runs:
// no backoff: finished=0, retries t0=1374 t1=1377
// no backoff: finished=1, retries t0=836 t1=837
// no backoff: finished=1, retries t0=1153 t1=1152
// no backoff: finished=1, retries t0=181 t1=183
// Output of ./live x (with random backoff), three runs:
// with random backoff: finished=1, retries t0=1 t1=0
// with random backoff: finished=1, retries t0=1 t1=1
// with random backoff: finished=1, retries t0=1 t1=0
```

Read the numbers honestly: without back-off the two threads collided hundreds to over a thousand times, each time in near lockstep (the counts are almost equal), and in one of four runs they had still not got through when the two seconds ended. In the other three, timing jitter eventually broke the symmetry. That is typical of livelock in real systems: it is not always permanent, it is a long stretch of useless activity that grows with load. With a random pause after each failure, all three runs finished after at most one retry.

The cure for livelock is to **break the symmetry**: randomised back-off (Ethernet's exponential back-off and TCP retransmission timers use the same idea), a fixed lock order, or a priority so one side always wins. Retry loops in clients (HTTP calls, database transactions) need **jitter** for the same reason: a thousand clients that all retry after exactly one second produce a retry storm every second.

**Starvation.** A thread is ready to run but never gets the resource it needs, because others keep getting it first. Common forms:

| Where | What starves |
|---|---|
| Reader-preferring rwlock | Writers, when readers keep arriving |
| Strict priority scheduler | Low-priority threads, while high-priority ones stay runnable |
| Unfair mutex | A thread that always loses the race for the lock after an unlock |
| Unbounded queue with a greedy consumer | Other consumers, or items at the back under LIFO ordering |
| A long transaction in a database | Waits behind a stream of short ones that keep taking conflicting locks |

**Fairness** means a bound on how long a waiter can be overtaken. A **fair lock** hands the lock to waiters in arrival order (a FIFO queue, or a ticket lock where each arrival takes a number and waits to be called). Fairness costs throughput: handing the lock to a sleeping thread requires waking it (a context switch, microseconds), whereas letting the running thread grab it again costs nanoseconds. That is why default locks in Linux (pthread mutexes), Java (`ReentrantLock`) and Go (mutex in normal mode) are not fair, and why each offers a fair mode or a starvation safeguard: Go's `sync.Mutex` switches to a starvation mode if a waiter fails to get the lock for 1 ms.

> **Pitfall:** "My code is fast when tested and one request takes 30 seconds once an hour." That is often starvation or lock convoy effects, not slow code. Look at the tail of the latency distribution and at which lock the slow request waits on, not at averages.

> **Tip:** Age your work items. Schedulers (and data pipelines) avoid starvation by **aging**: the longer something waits, the higher its priority, until it runs.

::: deeper
**Lock convoys.** If a lock is held briefly but frequently, a thread that gets descheduled while holding it makes all others pile up behind it. When it resumes and releases, the lock passes to the next sleeper in a chain of context switches, each of which holds it only briefly and is then preempted again. Throughput collapses although no one is blocked for long. Remedies: shorter sections, fewer locks on hot paths, spin briefly before sleeping (adaptive mutexes), or avoiding the shared lock with per-thread data.

**Ticket locks and queue locks.** A **ticket lock** is the fair spinlock: an atomic counter hands out tickets, a second counter shows "now serving". It is fair but every waiter spins on the same cache line. Queue locks (MCS, and the Linux `qspinlock`) give each waiter its own line to spin on, keeping fairness and avoiding the cache-line storm.

**Priority and starvation in the Linux scheduler.** The default CFS-era scheduler and its successors give every runnable task some share of the CPU (the scheduling section covers it), which avoids starvation for normal tasks. Real-time priorities (`SCHED_FIFO`) can starve everything else, including the kernel's own housekeeping threads, and Linux by default limits the real-time share of CPU time so a runaway real-time task cannot lock up the machine completely.

> **Interview:** "Deadlock, livelock and starvation: what is the difference?" In deadlock, threads are blocked and nothing will ever wake them. In livelock, threads are active and keep reacting to each other but make no progress (two polite people in a corridor). In starvation, the system makes progress but some thread never gets the resource because others always win. Fixes: lock ordering for deadlock, randomised back-off for livelock, fair queues or aging for starvation.

> **Interview:** "Why aren't mutexes fair by default?" Strict FIFO hand-off forces a context switch on every unlock when the next waiter is asleep, which lowers throughput a great deal. Unfair locks let the running thread reacquire cheaply, so most implementations trade fairness for speed and add fairness or starvation protection as an option.
:::

::: check
?? A retry loop backs off for exactly one second after each failure, and 500 clients start together. What goes wrong and what is the fix?
They all retry at the same moment every second, so the server sees a burst each time (a retry storm), and they may collide again and again. Add random jitter and exponential back-off to break the synchrony.

?? Why does a reader-preferring readers-writer lock risk starvation and for whom?
As long as new readers keep arriving before the current ones leave, the lock never becomes free of readers, so a waiting writer may never get in.

?? What is the trade-off of a fair lock?
Fairness bounds waiting time, but each hand-off to a sleeping waiter costs a wake-up and context switch, so throughput falls compared with letting the running thread reacquire the lock.
:::

::: resources
- Book: [OSTEP, Common concurrency problems](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-bugs.pdf) · deadlock and the other real-world bug patterns
- Video: [Fedor Pikus, "Live lock-free or deadlock" (CppCon 2015)](https://www.youtube.com/watch?v=lVBvHbJsg5Y) · progress guarantees and why lock-free does not mean wait-free
- Article: [Wikipedia: Starvation (resource starvation)](https://en.wikipedia.org/wiki/Starvation_%28computer_science%29) · causes and the aging remedy
- Blog: [AWS Architecture Blog: Exponential backoff and jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/) · the classic analysis of why retries need jitter
- Docs: [Go: sync.Mutex fairness and starvation mode (source comments)](https://cs.opensource.google/go/go/+/master:src/internal/sync/mutex.go) · a production lock that documents its normal and starvation modes
- Docs: [Linux kernel: locking types](https://docs.kernel.org/locking/locktypes.html) · the sleeping and spinning lock families and their fairness
:::

### Memory models: reordering, visibility and why volatile is not enough

::: plain
You write a recipe in order: chop, then boil, then serve. Your kitchen assistants (the compiler and the CPU) are allowed to reorder steps that do not depend on each other, as long as *you alone* cannot tell. The moment a second cook watches from the next kitchen, they may see the soup served before the chopping looks finished. A **memory model** is the written contract that says exactly which reorderings a second thread may observe, and which tools (atomics, locks) forbid them.
:::

**Two sources of reordering.** First, the **compiler** may move, merge or delete memory accesses, or keep a variable in a register instead of re-reading memory, if single-threaded behaviour is preserved. Second, the **CPU** executes out of order and buffers stores: a core's write first sits in its private **store buffer** and reaches other cores later, while its own later loads can run before that store is visible. The result is that another thread can observe your writes in a different order from the one in your source code.

**A reordering you can watch.** The **store buffering** litmus test: thread 0 does `x = 1; r1 = y;` and thread 1 does `y = 1; r2 = x;`, with x and y starting at 0. In any one-at-a-time interleaving at least one read must see 1. With store buffers, both reads can return 0. The program runs this 200 000 times, releasing both threads together each round, first with relaxed atomics (no ordering) and then with `seq_cst` (the default, strongest order):

```c
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

/* Store-buffering litmus test: can both threads read 0? */
#define ROUNDS 200000
static _Atomic int x, y, go, done_count;
static int r1, r2;
static memory_order mo;

static void *t0(void *a) {
    (void)a;
    for (int i = 1; i <= ROUNDS; i++) {
        while (atomic_load_explicit(&go, memory_order_acquire) != i) ;
        atomic_store_explicit(&x, 1, mo);
        r1 = atomic_load_explicit(&y, mo);
        atomic_fetch_add_explicit(&done_count, 1, memory_order_release);
    }
    return NULL;
}
static void *t1(void *a) {
    (void)a;
    for (int i = 1; i <= ROUNDS; i++) {
        while (atomic_load_explicit(&go, memory_order_acquire) != i) ;
        atomic_store_explicit(&y, 1, mo);
        r2 = atomic_load_explicit(&x, mo);
        atomic_fetch_add_explicit(&done_count, 1, memory_order_release);
    }
    return NULL;
}
int main(int argc, char **argv) {
    mo = (argc > 1 && !strcmp(argv[1], "seqcst")) ? memory_order_seq_cst : memory_order_relaxed;
    pthread_t a, b;
    pthread_create(&a, NULL, t0, NULL);
    pthread_create(&b, NULL, t1, NULL);
    long both_zero = 0;
    for (int i = 1; i <= ROUNDS; i++) {
        atomic_store(&x, 0); atomic_store(&y, 0); atomic_store(&done_count, 0);
        atomic_store_explicit(&go, i, memory_order_release);
        while (atomic_load_explicit(&done_count, memory_order_acquire) != 2) ;
        if (r1 == 0 && r2 == 0) both_zero++;
    }
    pthread_join(a, NULL); pthread_join(b, NULL);
    printf("%s: r1 == 0 and r2 == 0 in %ld of %d rounds\n", argc > 1 ? argv[1] : "relaxed", both_zero, ROUNDS);
    return 0;
}
// Output of ./sb and ./sb seqcst (Apple Silicon, ARM64):
// relaxed: r1 == 0 and r2 == 0 in 199965 of 200000 rounds
// seqcst: r1 == 0 and r2 == 0 in 0 of 200000 rounds
```

With relaxed ordering, "both read 0" happened in nearly every round, because I released both threads at the same moment so each load ran before the other's store was visible; real programs hit it far less often, but they do hit it. With `seq_cst` the compiler emits the barrier (or acquire/release instruction pair) that orders each store before the following load, and the outcome never appeared. (Store buffering is allowed on x86 as well; it is the one reordering x86 permits.)

[[fig:sync_sb]]

**`volatile` is not the answer.** In C and C++, `volatile` means "every access in the source really happens, in order, with respect to *other volatile accesses*". It was designed for memory-mapped hardware registers. It gives **no atomicity** and **no inter-thread ordering**. Two threads doing `counter++` on a `volatile long` a million times each:

```c
#include <pthread.h>
#include <stdio.h>
static volatile long counter = 0;
static void *work(void *a) { (void)a; for (int i = 0; i < 1000000; i++) counter++; return NULL; }
int main(void) {
    pthread_t t[2];
    for (int i = 0; i < 2; i++) pthread_create(&t[i], NULL, work, NULL);
    for (int i = 0; i < 2; i++) pthread_join(t[i], NULL);
    printf("volatile counter = %ld (expected 2000000)\n", counter);
    return 0;
}
// Output (two runs):
// volatile counter = 1169189 (expected 2000000)
// volatile counter = 1002432 (expected 2000000)
```

Half the updates were lost: `volatile` kept the load and the store but did not make them one step. The opposite failure is also real. A plain (non-volatile, non-atomic) stop flag polled in a loop may be read once and cached in a register, so the loop never ends:

```c
#include <pthread.h>
#include <stdio.h>
#include <unistd.h>

#ifdef FIXED
#include <stdatomic.h>
static _Atomic int stop = 0;
#else
static int stop = 0;      /* plain int: the compiler may read it once and keep it in a register */
#endif

static void *spin(void *a) {
    (void)a;
    long spins = 0;
    while (!stop)
        spins++;
    printf("worker saw stop, spins > 0: %d\n", spins > 0);
    return NULL;
}
int main(void) {
    pthread_t t;
    pthread_create(&t, NULL, spin, NULL);
    sleep(1);
    stop = 1;
    pthread_join(t, NULL);
    return 0;
}
// clang -O2 (plain int): still running after 3 s, I had to kill it
// clang -O2 -DFIXED (_Atomic int): worker saw stop, spins > 0: 1
// clang -O0 (plain int): worker saw stop, spins > 0: 1
```

The same source, with the same data race, works at `-O0` and hangs at `-O2`: a data race is undefined behaviour, so the optimiser may assume nobody else changes `stop`. (Whether a given compiler hoists the load depends on the loop body; a body of only `;` happened to terminate on my machine, which is exactly why you cannot rely on testing.) `_Atomic` fixes both the visibility and the ordering.

**The contract: happens-before.** Modern languages define the model with a **happens-before** relation. If action A happens-before action B, then B sees A's effects. Happens-before is built from: program order within a thread; a **release** store that is read by an **acquire** load in another thread (writes before the release are visible after the acquire); unlock before the next lock of the same mutex; thread start and join. If two conflicting accesses are not ordered by happens-before, that is a data race and the program's behaviour is undefined (C, C++) or restricted to a small set of values (Java).

| | What guarantees visibility and order |
|---|---|
| C11 / C++11 | Locks, `_Atomic` / `std::atomic` with memory orders; `volatile` does nothing for threads |
| Java (JSR-133, Java 5) | `synchronized`, `volatile` (visibility and ordering, **not** atomic `i++`), `final` fields, `java.util.concurrent` |
| Go | Channel operations, `sync` package, `sync/atomic`; racy programs have no guarantee |
| Python (CPython) | The GIL serialises bytecodes, but do not rely on it; use locks and queues |

Java's `volatile` is stronger than C's: reading a volatile happens-after the write that produced the value, so it is a valid stop flag or a safe way to publish an immutable object. Even so, `volatile int i; i++` is still a racy read-modify-write; use `AtomicInteger`.

> **Pitfall:** Double-checked locking with a plain pointer is broken: `if (!p) { lock; if (!p) p = new_thing(); unlock; }` can let another thread see `p` non-null before the object's fields are written, because the pointer store may be reordered before the initialisation. The fix is an atomic pointer with release/acquire, `pthread_once`, or a function-local static (thread-safe in C++11). In Java, make the field `volatile`.

> **Tip:** Start with mutexes and `seq_cst`. Reach for relaxed and acquire/release atomics only for proven hot spots, with a reference (such as Preshing's articles below) next to you.

::: deeper
**x86 vs ARM.** x86 implements **TSO** (total store order): a load never moves before an earlier load, a store never moves before an earlier store or load, and only one thing may happen: a later load can pass an earlier store to a *different* address (the store buffer effect above). ARM, POWER and RISC-V are **weakly ordered**: unless you use acquire/release instructions or barriers, any of the four load/store pairs can be observed out of order (dependent accesses are still respected). That is why a lock-free algorithm tested only on an x86 laptop can fail on an ARM server (AWS Graviton) or an Apple machine. In this section my message-passing test (write data, then write a flag; the reader waits for the flag and reads data) never showed the forbidden outcome in 300 000 rounds on this Mac with relaxed ordering, so I do not show it as a demonstration: the language standard allows it and ARM hardware is permitted to do it, but a test that does not fail does not prove safety. Use the language guarantees, not observed behaviour.

**Coherence is not consistency.** Cache coherence guarantees that all cores agree on the order of writes to *one* location. A **consistency model** says how accesses to *different* locations may be observed. The store buffering result is a consistency effect, not a coherence failure.

**Sequential consistency and the cost.** Sequential consistency (SC) is the model programmers expect: all threads' operations appear to execute in some single global order that respects each thread's program order. It is what `seq_cst` atomics provide, and C11 guarantees SC for programs without data races that use only `seq_cst` atomics and locks ("DRF-SC"). The price is the barrier instruction (`dmb` on ARM, `mfence` or a locked instruction on x86).

**Compiler barriers and the kernel.** The Linux kernel predates C11 atomics and uses its own primitives: `READ_ONCE` and `WRITE_ONCE` (stop the compiler from tearing or caching an access), `smp_mb()`, `smp_rmb()`, `smp_wmb()` barriers, and `smp_load_acquire` / `smp_store_release`. The kernel documentation file `memory-barriers.txt` (linked below) explains the model and is worth skimming once.

> **Interview:** "Is `volatile` enough for thread safety?" No. In C and C++ it prevents the compiler from optimising the accesses away but gives no atomicity and no ordering guarantees between threads; `volatile long count; count++` still loses updates. Use atomics or locks. In Java, `volatile` does give visibility and ordering (happens-before) but not atomic compound operations, so a counter still needs `AtomicInteger` or a lock.

> **Interview:** "What does happens-before mean?" It is the partial order that defines which writes a read must see. Program order within a thread, unlock to the next lock of the same mutex, a release store to the acquire load that reads it, and thread start and join all create happens-before edges. If two conflicting accesses have no such edge, it is a data race and the behaviour is undefined.

> **Interview:** "Why could code that works on x86 fail on ARM?" x86 has a strong memory model (TSO) that hides most reorderings, so missing barriers often go unnoticed. ARM allows loads and stores to be reordered freely unless acquire/release or barrier instructions are used. Correct code uses the language's atomics and locks, which generate the right instructions for each CPU.
:::

::: check
?? What does the store-buffering test show, and what prevents the "both read 0" result?
Each CPU can read the other variable before its own earlier store is visible to the other CPU, so both reads return 0, which no one-at-a-time interleaving allows. A full barrier between the store and the load (`seq_cst` atomics or a mutex) prevents it.

?? Why is `volatile long counter; counter++` not thread safe in C?
`volatile` only forces the compiler to perform the load and the store; the read-modify-write is still three steps that can interleave across threads, and it adds no cross-thread ordering. In my run two threads lost about half of 2 000 000 increments.

?? What is a data race and what does the C standard say about programs that contain one?
Two threads access the same location, at least one writes, and nothing orders them by happens-before. The behaviour is undefined, so the compiler may transform the code assuming it never happens.
:::

::: resources
- Article: [Preshing, "Memory reordering caught in the act"](https://preshing.com/20120515/memory-reordering-caught-in-the-act/) · the same store-buffering experiment on x86, with full code
- Article: [Preshing, "Acquire and release semantics"](https://preshing.com/20120913/acquire-and-release-semantics/) · the model most code needs
- Docs: [Linux kernel: memory barriers](https://www.kernel.org/doc/Documentation/memory-barriers.txt) · the kernel's model, written by the maintainers
- Video: [Arvid Norberg, "The C++ memory model: an intuition"](https://www.youtube.com/watch?v=OyNG4qiWnmU) · short talk that builds intuition without the formalism
- Video: [Herb Sutter, atomic Weapons 2 of 2](https://www.youtube.com/watch?v=KeLBd2EJLOU) · relaxed atomics, the hardware and the language model
- Spec: [Java Language Specification, chapter 17: threads and locks](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html) · the Java memory model, including volatile and happens-before
- Blog: [Jeff Preshing on concurrency](https://preshing.com/archives/) · dozens of careful posts on atomics, lock-free code and hardware
:::

### Lock-free structures, RCU and when not to use locks

::: plain
A lock is a "one at a time" sign on a door. **Lock-free** designs remove the sign: everyone walks in, and the door is built so that each person finishes their step with one swift, all-or-nothing move, trying again if someone got there first. **RCU** (read-copy-update) is even gentler on readers: readers walk through a hall with no sign at all, and a writer who wants to change something builds a new copy of the room, swaps the signpost in one move, and only tears down the old room once every visitor who might still be inside has left.
:::

**Lock-free, wait-free and obstruction-free.** These describe progress guarantees when threads can be paused at any moment.

| Term | Guarantee |
|---|---|
| Blocking (locks) | If the lock holder is paused, everyone waiting is stuck |
| **Lock-free** | Some thread always makes progress; an individual thread may retry indefinitely |
| **Wait-free** | Every thread finishes in a bounded number of steps |

Lock-free does not mean "fast" or "no waiting"; it means a stalled thread cannot block the rest (no priority inversion, no deadlock, safe in signal handlers). Under heavy contention a CAS loop can spend much of its time retrying, and a lock can win.

**A lock-free stack (Treiber stack).** Keep a pointer `top` to the head of a linked list. To push, set `node->next = top` and CAS `top` from the old value to `node`; if the CAS fails, `top` changed, so refresh and retry. To pop, read `top`, CAS it to `top->next`. The program below pushes from two threads and pops from two, and checks that all 200 000 items came out once:

```c
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>

typedef struct node { struct node *next; int value; } node;
static _Atomic(node *) top = NULL;

static void push(int v) {
    node *n = malloc(sizeof *n);
    n->value = v;
    n->next = atomic_load(&top);
    while (!atomic_compare_exchange_weak(&top, &n->next, n))
        ;                               /* on failure n->next was refreshed with the current top */
}
static int pop(int *out) {
    node *old = atomic_load(&top);
    while (old && !atomic_compare_exchange_weak(&top, &old, old->next))
        ;
    if (!old) return 0;
    *out = old->value;
    /* free(old) is NOT safe here: another thread may still be reading old->next (see ABA and reclamation) */
    return 1;
}
#define PER 100000
static _Atomic long popped_sum, popped_n;
static void *pusher(void *a) { int base = (int)(long)a * PER; for (int i = 1; i <= PER; i++) push(base + i); return NULL; }
static void *popper(void *a) {
    (void)a; int v;
    while (atomic_load(&popped_n) < 2 * PER) if (pop(&v)) { atomic_fetch_add(&popped_sum, v); atomic_fetch_add(&popped_n, 1); }
    return NULL;
}
int main(void) {
    pthread_t p[2], c[2];
    for (long i = 0; i < 2; i++) pthread_create(&p[i], NULL, pusher, (void *)i);
    for (int i = 0; i < 2; i++) pthread_create(&c[i], NULL, popper, NULL);
    for (int i = 0; i < 2; i++) { pthread_join(p[i], NULL); pthread_join(c[i], NULL); }
    long expect = 0; for (long i = 1; i <= 2 * PER; i++) expect += i;
    printf("popped %ld items, sum %ld, expected sum %ld\n", (long)popped_n, (long)popped_sum, expect);
    return 0;
}
// Output (two runs, identical):
// popped 200000 items, sum 20000100000, expected sum 20000100000
```

It works, but notice the comment in `pop`: the code **leaks** every popped node, and that is on purpose. Freeing a node is the hard part of lock-free code.

**The ABA problem.** Suppose thread 1 reads `top = A` and `A->next = B`, then gets paused. Meanwhile thread 2 pops A, pops B, frees both, and pushes a *new* node that the allocator places at the same address as A. `top` is A again. Thread 1 resumes, its CAS compares `top == A`, succeeds, and sets `top = B`, a node that has been freed: the stack is now corrupt. CAS saw the same value and concluded nothing changed. (I describe this rather than show a run: making the timing happen reliably needs contrived scheduling, and exploiting use-after-free is outside the scope of this guide; the security course covers why it is dangerous.) The standard remedies:

- **Tagged pointers**: pair the pointer with a version counter and CAS both together (a double-width CAS such as `cmpxchg16b` on x86-64). Every change bumps the counter, so A-with-version-7 is not A-with-version-9.
- **Safe memory reclamation**: do not free a node while any thread might still hold a pointer to it. Techniques are **hazard pointers** (each thread publishes the pointers it is using; a node is freed only if nobody lists it), **epoch-based reclamation** (free memory retired two "epochs" ago, once all threads have moved on) and reference counting.
- **Garbage collection**: in Java and Go the collector does it for you, which is a major reason lock-free structures are easier there (`ConcurrentLinkedQueue`, `ConcurrentHashMap`).

> **Pitfall:** Writing your own lock-free structure is a research project. Bugs appear only on weakly ordered CPUs, under load, once in a billion operations. Use a tested library (`java.util.concurrent`, Go channels, `crossbeam` in Rust, `liburcu`, Boost.Lockfree) or a lock.

**When not to use locks, and when not to use lock-free.** In order of preference: (1) share nothing: partition data by thread, use message passing, merge at the end; (2) share immutable data: no locks are needed for data nobody changes; (3) use a tested concurrent container; (4) use a plain mutex around a short section (this is the right answer more often than you expect); (5) lock-free and RCU for a proven bottleneck. Locks are simple and fast enough until you measure otherwise.

**RCU in the Linux kernel.** For data that is read very often and changed rarely (routing tables, the dentry cache, the list of network devices, module lists), a readers-writer lock still makes every reader write to shared memory. **Read-Copy-Update** makes reads free of writes:

1. **Readers** call `rcu_read_lock()`, follow pointers with `rcu_dereference()`, and call `rcu_read_unlock()`. In the classic implementation these compile to almost nothing (they only prevent the reader being preempted, or mark a short section) and never block.
2. A **writer** copies the structure, modifies the copy, and publishes it with one atomic pointer store (`rcu_assign_pointer`, a release store). Readers now see either the old or the new version, never a half-written one.
3. The writer calls `synchronize_rcu()` (or registers a callback with `call_rcu`) and waits for a **grace period**: the time until every CPU has passed through a point where it cannot still hold a reference taken before the swap (for example a context switch). Only then is the old version freed.

RCU trades memory and delayed reclamation for readers that scale perfectly with cores. It removes ABA-type problems on the read side because memory is not reused until a grace period passes. Java's `CopyOnWriteArrayList` and the Go habit of swapping a whole configuration object through `atomic.Pointer` are close cousins: readers see a complete old or new version, never a half-edited one.

::: deeper
**Single-producer single-consumer ring buffers.** The easiest useful lock-free structure: a circular array with a `head` index written only by the consumer and a `tail` written only by the producer, using release stores and acquire loads. No CAS is needed because each index has one writer. Linux `kfifo`, audio engines and high-frequency trading queues use it. Padding the two indices to separate cache lines avoids false sharing.

**Per-CPU data and sharded counters.** Often the best "lock-free" answer is not a clever algorithm but sharding: one counter per CPU, summed when read (Linux `percpu_counter`, Java `LongAdder`). Writes never contend; reads are slower and only approximately current. This is the general form of the "no sharing" fix from the first topic.

**Optimistic concurrency in data systems.** Compare-and-swap at a larger scale appears in table formats and databases: a commit succeeds only if the table is still at the version the writer started from (Delta Lake publishes the next log file with an atomic create-if-absent, Iceberg swaps the table's metadata pointer in its catalog), and `UPDATE ... WHERE version = ?` does the same for one row. The ABA idea appears there too: a version number, not the value, is what you compare.

**Wait-free and the academic results.** Herlihy showed that CAS is a *universal* primitive (any concurrent object can be built wait-free from it), while plain read/write registers and test-and-set are not. That is why every modern CPU offers CAS or LL/SC.

> **Interview:** "What is the ABA problem and how do you solve it?" A CAS succeeds if the location holds the expected value, but the value may have changed to something else and back, with the state around it changed. In a lock-free stack a popped node can be freed and reallocated at the same address, so a stale CAS succeeds on a dangling pointer. Solutions: a version tag compared together with the pointer (double-width CAS), hazard pointers or epoch-based reclamation so nodes are not reused while referenced, or a garbage-collected runtime.

> **Interview:** "What is RCU and when do you use it?" Read-copy-update lets readers access shared data with no locks and no writes, while writers copy the data, publish the new version with an atomic pointer swap, and free the old one after a grace period in which all pre-existing readers are known to have finished. Use it for read-mostly data where readers must scale, such as kernel routing tables; it costs memory and slower, deferred writes.
:::

::: check
?? What is the difference between lock-free and wait-free?
Lock-free guarantees that at least one thread makes progress in a bounded number of steps, but a particular thread may retry for ever; wait-free guarantees every thread finishes in a bounded number of steps.

?? Why can the Treiber stack's `pop` not simply `free(old)` after a successful CAS?
Another thread may have read the same `old` pointer just before and still be about to read `old->next` or run its CAS; freeing the node lets that access touch freed memory, and address reuse makes ABA possible. Reclamation schemes (hazard pointers, epochs, garbage collection) delay the free.

?? In RCU, what does a grace period wait for?
It waits until every reader that could have seen the old version has finished (on every CPU, the reader-side section has ended or a context switch has happened). Only then can the old copy be freed.
:::

::: resources
- Article: [Preshing, "An introduction to lock-free programming"](https://preshing.com/20120612/an-introduction-to-lock-free-programming/) · the definitions, with examples of compare-and-swap loops
- Article: [LWN, "What is RCU, fundamentally?"](https://lwn.net/Articles/262464/) · the best plain-language explanation of RCU, by its author
- Docs: [Linux kernel: RCU concepts](https://docs.kernel.org/RCU/whatisRCU.html) · the official "what is RCU" with API examples
- Book: [Paul McKenney, Is Parallel Programming Hard, And, If So, What Can You Do About It? (free)](https://mirrors.edge.kernel.org/pub/linux/kernel/people/paulmck/perfbook/perfbook.html) · the reference book on parallel programming and RCU
- Video: [Fedor Pikus, RCU for non-kernel programmers (CppCon 2017)](https://www.youtube.com/watch?v=rxQ5K9lo034) · the idea without the kernel details
- Video: [Herb Sutter, Lock-free programming, part I (CppCon 2014)](https://www.youtube.com/watch?v=c1gO9aB9nbs) · "juggling razor blades": why it is hard
- Article: [Wikipedia: ABA problem](https://en.wikipedia.org/wiki/ABA_problem) · the stack example and the tagged-pointer fix
:::

### Finding concurrency bugs: ThreadSanitizer, Helgrind and stress testing

::: plain
A concurrency bug is like a rare intermittent noise in a car engine: it appears on the motorway and never in the garage. You cannot fix it by listening harder. You need instruments that record every part's movement (a race detector), and a way to drive the car in bad conditions until the noise comes often (stress testing). A clean run of either never proves the car is healthy; a detected problem is almost always real.
:::

**Why these bugs hide.** They depend on timing, and timing changes with load, core count, compiler flags and even the act of observing (a debugger or `printf` changes it). My plain counter with two threads lost updates in 17 of 200 runs at 100 increments per thread, 143 of 200 at 1 000, and 200 of 200 at 10 000 or more. A test suite that runs a small input once per build, on one core, would almost never catch it, while production with large inputs hits it every time. So the strategy has three layers: **detect races mechanically**, **raise the odds** with stress, and **design them out** (fewer shared variables, immutable data, message passing).

**ThreadSanitizer (TSan).** A compiler option for C, C++, Go (`-race`) and others that instruments every memory access and tracks the happens-before relation at run time. It reports a data race whenever it sees two conflicting accesses that are not ordered, even if they did not actually collide this time, which is what makes it valuable: it does not need the unlucky timing. With clang or gcc, add `-fsanitize=thread -g`. It works on macOS (Apple clang ships the runtime) and on Linux (gcc and clang). I built the counter program from the first topic with it:

```bash
clang -fsanitize=thread -g -o race_tsan race.c && ./race_tsan
```

The first report, trimmed (the middle lines listing where the threads were created are omitted, and the addresses change on every run):

```text
==================
WARNING: ThreadSanitizer: data race (pid=8140)
  Write of size 8 at 0x00010211c040 by thread T4:
    #0 work race.c:14 (race_tsan:arm64+0x1000008b4)

  Previous write of size 8 at 0x00010211c040 by thread T1:
    #0 work race.c:14 (race_tsan:arm64+0x1000008b4)

  Location is global 'balance' at 0x00010211c040 (race_tsan+0x100008040)
  ...
SUMMARY: ThreadSanitizer: data race race.c:14 in work
==================
```

Read it like this: two writes, by threads T4 and T1, to the global `balance`, both at line 14 (`balance++`). The program also printed its normal output, and at the end `ThreadSanitizer: reported 1 warnings`: the atomic counter and the mutex-protected counter in the same program were *not* reported, which shows TSan understands both. The one warning covers a million racy increments because TSan reports each code location once. Fix the bug (lock or atomic) and the warning disappears. I ran the bounded-buffer program from the producer-consumer topic the same way: no report, and the right sums.

What TSan costs and what it misses:

- **Cost:** typically several times slower and several times more memory (the LLVM documentation quotes a 5x to 15x slowdown and 5x to 10x memory), so run it in a CI job on the test suite, not in production.
- **It only sees what runs.** A race on a code path your tests do not execute is invisible. A sanitizer is a multiplier for test coverage, not a replacement.
- **Lock-order checking was not useful on my Mac.** TSan on Linux can also report potential deadlocks (lock-order inversions), but on my macOS build neither the deadlocking program nor a sequential version of it (threads run one after the other, so no hang) produced a report, even with `TSAN_OPTIONS=detect_deadlocks=1`. I could not test the Linux behaviour (the available Linux VM has no compiler), so check your own platform before relying on it.
- **Mixing with other sanitizers:** do not combine `-fsanitize=thread` with `-fsanitize=address` in one binary; run them as separate builds.

**Helgrind and DRD (Valgrind).** `valgrind --tool=helgrind ./prog` and `--tool=drd` run the program in an emulator and check pthreads usage: data races, lock-order violations (it builds a lock acquisition graph and warns when two locks are taken in both orders, which is exactly the deadlock pattern from the earlier topic), misuse such as unlocking an unlocked mutex, and condition variable mistakes. They need no recompilation but run 20 to 100 times slower and give more false positives with custom synchronisation. Valgrind is not available for current Apple Silicon Macs and I did not have it on the Linux VM, so I cannot show output; on Linux it is installed with your package manager and the manual is linked below.

**Stress testing.** Increase the chance of the bad interleaving:

- Run with **more threads than cores** and far more iterations than a unit test needs; run the test thousands of times (`for i in $(seq 1000)`), on a loaded machine.
- Pin to fewer cores (`taskset -c 0,1` on Linux) or change the core count: some races only appear with true parallelism, others only with preemption.
- **Inject delays** at suspicious points (`usleep`, `sched_yield`) to widen the window, exactly as the deadlock and livelock programs in this section do.
- Use tools that perturb the schedule: the `rr` debugger's chaos mode on Linux (`rr record --chaos`) randomises scheduling and lets you replay a failing run deterministically; Java has the `jcstress` harness, Go has `go test -race -count=100`, and Rust has the `loom` crate.
- Assert invariants at the end (sum of balances, counts of items) and check them every run: the sums in this section's programs are what caught the lost updates.

The shell loop that produced my numbers was this simple, with the program returning a non-zero status when an update was lost:

```bash
for n in 100 1000 10000; do
  bad=0
  for i in $(seq 1 200); do ./small $n || bad=$((bad+1)); done
  echo "n=$n: $bad of 200 runs lost updates"
done
# n=100: 17 of 200 runs lost updates
# n=1000: 143 of 200 runs lost updates
# n=10000: 200 of 200 runs lost updates
```

**Debugging a hang.** When a run hangs, do not restart first. Collect all thread stacks (`gdb -p PID -batch -ex "thread apply all bt"`, `lldb ... thread backtrace all`, `jstack`, `py-spy dump`), look for threads parked in lock or futex waits, and identify the cycle. On Linux you can also read `/proc/PID/task/TID/wchan` and `/proc/PID/task/TID/syscall`: a blocked thread shows `futex_wait_queue` and a futex system call (I confirmed that on a Linux 6.8 kernel in the mutex topic).

> **Pitfall:** "We added a lock and the test stopped failing, so it is fixed." A lock added in one place can hide the symptom while the real unprotected access is elsewhere. Re-run the race detector after the fix and check that *every* access to the shared data is covered.

> **Tip:** Make the checker part of the build: a CI job that runs the unit tests with TSan, plus a nightly job that repeats the concurrency tests hundreds of times. Bugs found there cost a code review; bugs found in production cost an incident.

::: deeper
**How TSan works.** It instruments loads and stores, and records for each 8-byte word a few "shadow" entries (which thread, which logical clock, read or write). It keeps a vector clock per thread and updates it at synchronisation operations (lock, unlock, atomic release/acquire, thread create/join). Two accesses race if neither's clock is ordered before the other's. That is why it finds races that never collided in the run, and why it needs to know the synchronisation primitives: home-made synchronisation (a hand-written spinlock on a plain `int`) is reported as a race unless you use real atomics.

**Happens-before vs lockset.** Helgrind's original approach (lockset) flags a variable that is not always protected by one common lock, which is intuitive but gives false positives for legitimate patterns such as hand-off through a queue. Modern tools mostly use happens-before with vector clocks (TSan, Helgrind in its current form, DRD) and some hybrids.

**Linux kernel tools.** The kernel has its own detectors: *lockdep* (lock-order cycles and unsafe lock usage, enabled with `CONFIG_PROVE_LOCKING`), *KCSAN* (the kernel concurrency sanitizer, data races detected by sampling), and `hung_task` (reports tasks blocked for more than 120 seconds by default). You meet their output in `dmesg` when a kernel module or driver misbehaves.

**Model checkers and formal tools.** For small critical algorithms (a lock-free queue, a replication protocol) exhaustive tools explore every interleaving: TLA+ and its model checker TLC for protocols (used at AWS and other cloud companies), CDSChecker and GenMC for C11 code, `loom` for Rust. They are beyond most day-to-day work, but an interviewer may ask whether you have heard of them.

> **Interview:** "How would you find a race condition in production code?" First reproduce or surface it: run the test suite under ThreadSanitizer (or `go test -race`, Helgrind), stress it with more threads, many repetitions and injected delays, and assert invariants at the end. In production, log enough context (thread id, lock held) to correlate failures and capture thread dumps on hangs. Then fix by design: reduce sharing, use immutable data or queues, or guard every access with one lock, and re-run the detector.

> **Interview:** "Why can a race detector say 'no races found' and the bug still exist?" Dynamic tools only check executions they see. A path not exercised, a timing that did not occur, or a synchronisation mechanism the tool does not understand (custom spinlocks, inline assembly, shared memory between processes) can hide a race. They prove the presence of a race, not its absence.
:::

::: check
?? Why can ThreadSanitizer report a race even if the run produced the correct answer?
It tracks the happens-before relation rather than waiting for a collision. Two conflicting accesses with no ordering between them are a race whether or not the unlucky interleaving happened in that run.

?? Give three ways to make a rare race show up more often in a test.
Use more threads than cores and more iterations, repeat the test many times under load, and inject delays (`usleep`, `sched_yield`) or use a schedule-randomising tool such as `rr --chaos` or a harness like jcstress.

?? What does a clean ThreadSanitizer run tell you?
Only that the executions it observed had no unordered conflicting accesses. It says nothing about paths, inputs or timings that were not exercised.
:::

::: resources
- Docs: [Clang ThreadSanitizer documentation](https://clang.llvm.org/docs/ThreadSanitizer.html) · flags, supported platforms, limitations and the slowdown figures
- Docs: [Valgrind manual: Helgrind, a thread error detector](https://valgrind.org/docs/manual/hg-manual.html) · what it detects and how to read its reports
- Docs: [Go: data race detector](https://go.dev/doc/articles/race_detector) · `-race` in practice, with examples of typical races
- Video: [Undo: Debugging race conditions with ThreadSanitizer](https://www.youtube.com/watch?v=vuXWqo_v_8U) · a walkthrough of TSan reports on a real example
- Video: [GTAC 2013: AddressSanitizer, ThreadSanitizer and MemorySanitizer](https://www.youtube.com/watch?v=Q2C2lP8_tNE) · the authors explain how the tools work
- Repo: [google/sanitizers wiki on ThreadSanitizer](https://github.com/google/sanitizers/wiki/ThreadSanitizerCppManual) · the manual, flags and suppression files
- Docs: [Linux kernel: lockdep design](https://docs.kernel.org/locking/lockdep-design.html) · how the kernel proves lock ordering correct
:::

## Wrap-up

### Cheat sheet

| Task | Tool or rule |
|---|---|
| Count safely from many threads | `atomic_fetch_add`, a mutex, or (best) per-thread counters merged at the end |
| Protect several fields that change together | One mutex around the whole update; guard every read as well |
| Make a flag visible to another thread | `_Atomic` (C11) or `volatile` in Java; never a plain `int` or C `volatile` |
| Wait for a condition | `while (!cond) pthread_cond_wait(&cv, &m);` and change the condition under the mutex |
| Wake waiters | `signal` for one, `broadcast` for many or mixed conditions |
| Signal an event or limit concurrency to k | Semaphore (starts at 0 to signal, at k to count) |
| Read-mostly shared data | Readers-writer lock for long reads; RCU or copy-and-swap for hot read paths |
| Bounded queue between stages | Mutex, `not_full` and `not_empty` condvars; or `queue.Queue`, `ArrayBlockingQueue` |
| Spin or sleep | Sleep (mutex) in user space; spin only for tiny sections with preemption off |
| Avoid deadlock | Global lock order; never hold a lock while calling unknown code; trylock with jitter |
| Four deadlock conditions | Mutual exclusion, hold and wait, no preemption, circular wait: break any one |
| Deadlock avoidance (theory) | Banker's algorithm: grant only if the resulting state is safe |
| Retry without a storm | Exponential back-off with random jitter |
| Avoid starvation | Fair or aging queues; writer-aware rwlocks |
| Stack of atomics and ordering | `seq_cst` by default; acquire/release for hand-off; relaxed only for plain counters |
| ABA in lock-free code | Version-tagged pointers, hazard pointers, epoch reclamation, or a GC |
| Find races | `-fsanitize=thread`, Helgrind, `go test -race`; then stress with many runs |
| Diagnose a hang | All thread stacks (`gdb`, `lldb`, `jstack`, `py-spy`); on Linux `/proc/PID/task/*/wchan` |

### Practice

::: try
**1. Bank transfers without deadlock (interview task).** `transfer(from, to, amount)` must lock both accounts. Four threads make 200 000 random transfers each among three accounts in both directions. Write it so it cannot deadlock and so the total balance stays constant. Confirm that the naive version, which locks `from` first and then `to`, really hangs.
:::

?? A solution to 1

```c
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>

#define ACCOUNTS 3
typedef struct { int id; long balance; pthread_mutex_t lock; } account;
static account acc[ACCOUNTS];

static void transfer(account *from, account *to, long amount) {
    account *first = from->id < to->id ? from : to;      /* lock in id order, whatever the direction */
    account *second = from->id < to->id ? to : from;
    pthread_mutex_lock(&first->lock);
    pthread_mutex_lock(&second->lock);
    from->balance -= amount;
    to->balance += amount;
    pthread_mutex_unlock(&second->lock);
    pthread_mutex_unlock(&first->lock);
}
static void *worker(void *arg) {
    unsigned seed = (unsigned)(long)arg;
    for (int i = 0; i < 200000; i++) {
        int a = rand_r(&seed) % ACCOUNTS, b = rand_r(&seed) % ACCOUNTS;
        if (a != b) transfer(&acc[a], &acc[b], 1 + rand_r(&seed) % 10);
    }
    return NULL;
}
int main(void) {
    for (int i = 0; i < ACCOUNTS; i++) { acc[i].id = i; acc[i].balance = 1000; pthread_mutex_init(&acc[i].lock, NULL); }
    pthread_t t[4];
    for (long i = 0; i < 4; i++) pthread_create(&t[i], NULL, worker, (void *)(i + 1));
    for (int i = 0; i < 4; i++) pthread_join(t[i], NULL);
    long total = 0;
    for (int i = 0; i < ACCOUNTS; i++) total += acc[i].balance;
    printf("total = %ld (expected 3000)\n", total);
    return 0;
}
// Output:
// total = 3000 (expected 3000)
```

Ordering the two locks by account id removes circular wait. I also replaced the two ordering lines with `first = from; second = to;` (the naive version) and ran it: it was still running after 3 seconds and I had to kill it, a deadlock between a transfer A to B and a transfer B to A. The interview points: name the four conditions, say which one you break, and mention the self-transfer case (`from == to` would lock the same mutex twice, so the caller skips it, as `a != b` does here).

::: try
**2. Print 1 to 10 alternately from two threads (interview classic).** One thread prints odd numbers, the other even numbers, and the output must be `1 2 3 ... 10` in order. Use a mutex and a condition variable.
:::

?? A solution to 2

```c
#include <pthread.h>
#include <stdio.h>

#define LIMIT 10
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cv = PTHREAD_COND_INITIALIZER;
static int next = 1;                      /* the next number to print */

static void *printer(void *arg) {
    int parity = (int)(long)arg;          /* 1: odd thread, 0: even thread */
    pthread_mutex_lock(&m);
    while (next <= LIMIT) {
        if (next % 2 == parity) {
            printf("%d ", next++);
            pthread_cond_broadcast(&cv);
        } else {
            pthread_cond_wait(&cv, &m);
        }
    }
    pthread_cond_broadcast(&cv);          /* wake the other thread so it can see the limit and exit */
    pthread_mutex_unlock(&m);
    return NULL;
}
int main(void) {
    pthread_t odd, even;
    pthread_create(&odd, NULL, printer, (void *)1L);
    pthread_create(&even, NULL, printer, (void *)0L);
    pthread_join(odd, NULL); pthread_join(even, NULL);
    printf("\n");
    return 0;
}
// Output (identical on two runs):
// 1 2 3 4 5 6 7 8 9 10
```

The shared variable `next` is the predicate, so the condition is re-checked after every wake-up (the loop) and there is no lost wake-up. The final `broadcast` matters: without it, the thread that prints 10 would exit and the other could sleep for ever waiting for a number that will never come. A good follow-up answer is to show the same with two semaphores, each thread waiting on its own and posting the other's.

::: try
**3. Limit concurrency to three.** Ten client threads each need a database connection for 20 ms, but the pool has only three. Use a counting semaphore and have the program prove that no more than three ran at once.
:::

?? A solution to 3

```c
#include <fcntl.h>
#include <pthread.h>
#include <semaphore.h>
#include <stdio.h>
#include <unistd.h>

#define SLOTS 3
static sem_t *slots;
static int in_use = 0, max_in_use = 0;
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;

static void *client(void *a) {
    (void)a;
    sem_wait(slots);                       /* borrow a connection: sleeps if all 3 are taken */
    pthread_mutex_lock(&m);
    if (++in_use > max_in_use) max_in_use = in_use;
    pthread_mutex_unlock(&m);
    usleep(20000);                         /* pretend to run a query */
    pthread_mutex_lock(&m); in_use--; pthread_mutex_unlock(&m);
    sem_post(slots);                       /* give it back */
    return NULL;
}
int main(void) {
    sem_unlink("/sync_pool");
    slots = sem_open("/sync_pool", O_CREAT | O_EXCL, 0600, SLOTS);
    pthread_t t[10];
    for (int i = 0; i < 10; i++) pthread_create(&t[i], NULL, client, NULL);
    for (int i = 0; i < 10; i++) pthread_join(t[i], NULL);
    printf("10 clients, %d slots: at most %d ran at the same time\n", SLOTS, max_in_use);
    sem_close(slots); sem_unlink("/sync_pool");
    return 0;
}
// Output:
// 10 clients, 3 slots: at most 3 ran at the same time
```

The semaphore counts free slots: `sem_wait` takes one, `sem_post` returns one. A separate mutex protects the bookkeeping counters, because the semaphore limits how many threads are inside but does not make `in_use++` atomic. This is the structure behind every connection pool and rate limiter.

::: try
**4. Banker's algorithm by hand, then check.** Use the five-process example from the deadlock topic (available = (3, 3, 2), need matrix derived from the maximum and allocation shown there). From the initial state, should a request by P0 for (0, 2, 0) be granted? Work out the answer on paper, then check with the script. Why did the same request get refused in the earlier run?
:::

?? A solution to 4
Run the functions from the deadlock topic against the initial state (before P1's request is applied):

```python
ok, info = request(0, [0, 2, 0], available, allocation, need)
print("from the initial state, P0 asks [0,2,0]:", info[0] if ok else info)
# Output:
# from the initial state, P0 asks [0,2,0]: granted, safe order [3, 1, 2, 0, 4]
```

After pretending to grant it, available is (3, 1, 2). P3 needs (0, 1, 1), which fits, so P3 can finish and returns (2, 1, 1), giving (5, 2, 3). P1 needs (1, 2, 2) and fits; it returns (2, 0, 0), giving (7, 2, 3). P2 needs (6, 0, 0) and fits; it returns (3, 0, 2), giving (10, 2, 5). P0 now needs (7, 2, 3) and fits; it returns (0, 3, 0), giving (10, 5, 5). P4 needs (4, 3, 1) and fits. Everyone can finish, so the state is safe and the request is granted. In the earlier run, P1's request for (1, 0, 2) had already been granted, which left only (2, 3, 0) free and changed the needs; granting P0's request on top of that leaves no process able to finish, so the state is unsafe and the request is refused. Safety depends on the whole current state, not on the request alone.

### What comes next

You can now reproduce and fix a race condition, explain atomic instructions, memory barriers and how a futex keeps an uncontended lock out of the kernel, choose between mutexes, spinlocks, semaphores, condition variables and readers-writer locks, build a bounded queue, prevent and diagnose deadlock, recognise livelock and starvation, reason with happens-before instead of hope, and point a race detector at your code. The next section, **Memory management**, moves from threads sharing data to the memory they share: how virtual addresses, pages and page tables let every process believe it owns the whole machine, what happens on a page fault, how `malloc` and the kernel hand out memory, and why the out-of-memory killer exists. Everything here still applies there, because the allocator, the page cache and the kernel's own memory structures are all protected by the locks and lock-free tricks you just learned.
