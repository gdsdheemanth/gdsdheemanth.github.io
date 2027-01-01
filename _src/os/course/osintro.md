This section is the foundation for everything that follows. You already run Spark jobs, Kafka brokers and databases on Linux machines, and you have probably met words such as "kernel", "system call" and "PID 1" without anyone slowing down to explain them. Here we slow down. You do not need to know C yet: the few short C programs are commented line by line, and you can read the output without compiling anything (a later section teaches C properly). It assumes only that you are comfortable at a shell prompt and it assumes no kernel background. Everything is explained from the hardware upwards, and every example was run on a Mac (Apple M2, macOS) or in the Linux virtual machine (Ubuntu 24.04, kernel 6.8) that sits behind Docker on that Mac.

**What you will be able to do afterwards**

- Explain what an operating system (OS) is for, in terms of three jobs: sharing resources, hiding hardware behind simple abstractions, and keeping programs apart.
- Quote the latency numbers that matter (a cache hit, a RAM access, an SSD read, a network round trip) and use them to judge whether a design is plausible.
- Describe what happens on a system call and on an interrupt, and say why the CPU has separate user and kernel modes.
- Compare monolithic, microkernel and hybrid kernels, and place Linux, macOS, Windows and seL4 on that map.
- Walk through the boot sequence from firmware to login, and say what PID 1 does.
- Read a Linux version string, list loaded kernel modules, find your way around the kernel source tree, and set up a Linux practice lab on a Mac.

**The big picture.** A computer is a CPU, some memory and some devices. Left alone, every program would have to fight for them, and one buggy program could wreck the rest. The **operating system** is the layer that prevents this. Its core, the **kernel**, is the only code that runs with full hardware privilege. It divides CPU time between programs, gives each program its own private view of memory, turns raw disk blocks into files, and turns network cards into sockets. Ordinary programs run in **user mode**, where the CPU refuses dangerous instructions, and they ask the kernel for help through **system calls**. The kernel gets control back from the hardware through **interrupts**, for example when a timer fires or a disk finishes a read. Almost every topic in the rest of this course is one of these ideas in more detail: processes, scheduling, virtual memory, file systems, I/O and containers.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Keep two terminals open while you read: one on your Mac and one inside a Linux shell (the last topic of this section sets one up, and a Docker container is enough to start). Try every command in both. Seeing the same question answered differently by macOS and Linux is the quickest way to learn which parts are general operating-system ideas and which parts are Linux details.

## What an operating system does

Before the mechanisms, the purpose. The first topic explains what an OS is for, the second tours the hardware it manages (you cannot understand the OS without knowing what it hides), the third explains the protection boundary that makes the whole arrangement safe, the fourth compares the ways kernels are built, and the fifth gives you a map of the operating systems you will meet at work.

If you come from SQL and data tooling, a useful comparison is a database engine. A database hides disk pages, locks and the write-ahead log behind tables and transactions. An operating system does the same one level down: it hides memory pages, CPU time slices and disk blocks behind processes, files and sockets. Spark, Kafka and Postgres are all just programs asking an OS for those things, which is why their performance problems so often turn out to be operating-system problems.

[[fig:osintro_layers]]

### What an OS is: resource manager, abstraction layer and referee

::: plain
Think of an OS as the manager of a shared office building. The tenants (your programs) each believe they have a whole floor to themselves, with their own desks and their own phone line. The manager makes that true: schedules the lifts, hands out rooms, keeps the doors locked between companies, and calls the electrician when something breaks. The tenants never deal with the wiring directly. That is the OS: it **shares** scarce things fairly, **hides** ugly details behind simple interfaces, and **protects** each tenant from the others.
:::

**Three jobs in one sentence each.**

| Role | What it means | Example |
|---|---|---|
| **Resource manager** | Decides who gets the CPU, memory, disk and network, and for how long | 690 processes take turns on 8 cores |
| **Abstraction layer** | Offers clean concepts in place of messy hardware | A file, not "sector 83,921 on controller 2" |
| **Referee** | Stops programs from harming each other or the machine | Program A cannot read program B's memory |

**Why not let programs use the hardware directly?** Early machines did exactly that: one program ran at a time and owned everything. Three problems ended that approach. First, hardware is different everywhere, and nobody wants to rewrite a program for each disk model. Second, machines are expensive, so many programs must share one. Third, sharing without rules means a bug in one program corrupts another. An OS solves all three with the same trick, **virtualization**: give each program a fake, simplified machine that looks private, and map it onto the real one.

**Virtualizing the CPU.** Your Mac has 8 cores, and this command shows far more programs than that:

```bash
ps -A | wc -l
sysctl -n hw.ncpu
```

On the author's Mac the two lines printed `692` (a header line plus about 690 processes) and `8`. They all make progress because the kernel gives each one a **time slice**, a few milliseconds, then switches to another. It happens so often that every program seems to run continuously. Choosing whom to run next is **scheduling**, the subject of its own section.

**Virtualizing memory.** Each process gets its own **address space**, a private numbered range of memory. The next program makes that visible. It creates a global variable, then calls `fork`, which copies the process. The child changes the variable; the parent does not:

```c
#include <stdio.h>
#include <sys/wait.h>
#include <unistd.h>

int counter = 100;   /* a global variable: one address in this program's address space */

int main(void) {
    pid_t pid = fork();
    if (pid == 0) {                 /* child */
        counter = 999;
        printf("child : &counter=%p counter=%d\n", (void *)&counter, counter);
        return 0;
    }
    waitpid(pid, NULL, 0);          /* let the child finish first */
    printf("parent: &counter=%p counter=%d\n", (void *)&counter, counter);
    return 0;
}
```

Compile and run it with `clang -Wall -o virt virt.c && ./virt`. The output on the author's Mac:

```text
child : &counter=0x100a78000 counter=999
parent: &counter=0x100a78000 counter=100
```

Read this twice. Both processes print the **same address** and see **different values**. That is only possible because the address is *virtual*: each process has its own map from virtual addresses to physical RAM, and the kernel and the memory-management unit (MMU) in the CPU translate on every access. Run it again and the address changes (the kernel randomises the layout for security), but parent and child always agree with each other. Virtual memory gets a whole section later; for now remember that **your pointers are not physical addresses**.

**Virtualizing persistence.** A disk is an array of fixed-size blocks that survives power loss. Programs never see that. They see **files** with names, sizes and permissions, organised in directories. The kernel owns the file system code that maps names to blocks, and it keeps a cache of recently used blocks in RAM (the **page cache**) so most reads never touch the disk. Unix pushes the idea far: almost everything is presented as a file, including terminals, pipes and devices.

```bash
ls -l /dev/null /dev/zero    # device "files": a black hole and an endless stream of zero bytes
```

**A first look at what your code really does.** When Python runs `open("data.csv").read()`, your program does little itself. It asks the kernel to look up the path (a file system job), check your permissions (the referee), find the file's blocks in the page cache or on disk (resource management), copy the bytes into your memory (memory management) and return. Each of those steps has a section in this course, and knowing they exist explains many mysteries: why the second read of a file is fast, why a full disk breaks a database, why `kill -9` works when nothing else does.

**OS, kernel and distribution: three words, three things.** The **kernel** is the privileged core. The **operating system** in everyday speech means the kernel plus the system programs around it: the C library, the shell, core tools such as `ls` and `ps`, the service manager. A **distribution** (Ubuntu, Debian, Red Hat) is a packaged, maintained selection of all that. "Linux" strictly names only the kernel.

> **Pitfall:** Do not confuse the OS with its graphical desktop or with "the command line". The shell is just a program, and a server has no desktop at all. Windows, macOS and Ubuntu desktops differ mostly in the layers above the kernel.

> **Tip:** `uname -a` tells you which kernel you are on. On the author's Mac it starts `Darwin ... xnu-13432...`; in the Linux VM it starts `Linux ... 6.8.0-117-generic`. Use it first when you SSH into an unfamiliar machine.

::: deeper
**Mechanism and policy.** A good OS separates *mechanism* (how to switch between processes) from *policy* (which process to pick next). Mechanisms are stable and small; policies change, and Linux lets you swap some at run time, for example the I/O scheduler or the TCP congestion control algorithm. You will see this split again in scheduling.

**The OS mostly does nothing.** A kernel is not a process that runs alongside your programs. It is code that runs **on demand**: when a program makes a system call, when a device raises an interrupt, when the CPU reports a fault. Between those events the CPU is running user code. That is why an idle server shows 0% kernel time, and why heavy system-call or interrupt traffic (a tiny-packet network flood, millions of tiny reads) can make the kernel the busiest thing on the machine.

**Abstractions leak.** The file abstraction hides the disk, but durability does not hide: `write()` returns once the data is in the page cache, not on the disk. A crash can still lose it. That is why databases call `fsync`. On macOS the trap goes deeper: `fsync` alone does not force the data out of the drive's own cache; you need `fcntl(fd, F_FULLFSYNC)`. The author timed 200 one-byte writes on an M2 Mac with three variants: plain `write` took about 5 to 12 microseconds each, `write` plus `fsync` about 40 to 50 microseconds, and `write` plus `F_FULLFSYNC` about 1.2 to 1.5 milliseconds (the numbers varied between runs, the ordering did not). Durability costs about a hundred times more than a cached write, and every database design is shaped by that.

**Types of OS.** General-purpose (Linux, Windows, macOS), real-time (must meet deadlines: VxWorks, FreeRTOS, QNX), embedded and mobile (Android is Linux; iOS shares macOS's kernel), and hypervisors (they run other operating systems). A **hypervisor** such as the one behind Docker Desktop, Colima or a cloud VM virtualizes the whole machine, so that several complete operating systems share one computer; containers share one kernel instead and arrive in the containers section.

**The three easy pieces.** The OSTEP textbook organises the subject as virtualization (CPU and memory), concurrency (threads, locks) and persistence (disks, file systems). That is also the order of this course, and a tidy way to remember it.

> **Interview:** "What is an operating system and what does it do?" It is the software layer between programs and hardware. It manages resources (CPU time, memory, storage, devices), provides abstractions (processes, virtual memory, files, sockets) so programs do not depend on specific hardware, and enforces protection so programs cannot interfere with each other or with the system. The privileged core that does this is the kernel.

> **Interview:** "Why does each process see its own address space?" So that programs are isolated (one cannot read or corrupt another), so each program can be written as if it owns all memory, and so the OS can place data in physical RAM wherever it likes, share pages between processes and move pages to disk. The CPU translates virtual to physical addresses through page tables that only the kernel can change.

> **Interview:** "Is the kernel the same as the OS?" Loosely yes, strictly no. The kernel is the core that runs in privileged mode. The whole OS also includes system libraries, the shell and utilities. "Linux" is the kernel; Ubuntu is a distribution that combines it with GNU tools and much else.
:::

::: check
?? Name the three roles of an operating system and give one example of each.
Resource manager (the scheduler gives 8 cores to 690 processes), abstraction layer (files instead of disk sectors), and referee (one process cannot read another's memory).

?? In the `fork` example, parent and child print the same address for `counter` but different values. How is that possible?
The address is virtual. Each process has its own page table, so the same virtual address maps to different physical memory in each. The kernel gave the child its own copy when the child wrote to the page.

?? `write()` returned success. Is your data safely on disk?
Not necessarily. It is usually only in the kernel's page cache. Call `fsync` (and on macOS `fcntl` with `F_FULLFSYNC`) to ask for durability, at a much higher cost per call.
:::

::: resources
- Book: [OSTEP: Introduction to Operating Systems](https://pages.cs.wisc.edu/~remzi/OSTEP/intro.pdf) · free chapter that frames virtualization, concurrency and persistence
- Video: [Operating Systems: Crash Course Computer Science #18](https://www.youtube.com/watch?v=26QPDBe-NB8) · 13 minutes on what an OS does and how it arose
- Video: [CS162 Lecture 1: What is an Operating System?](https://www.youtube.com/watch?v=pPzVV2kkGHc) · UC Berkeley, a full first lecture
- Article: [Operating system (Wikipedia)](https://en.wikipedia.org/wiki/Operating_system) · a broad overview with history and types, good for vocabulary
- Course: [MIT 6.S081 Operating System Engineering](https://pdos.csail.mit.edu/6.828/) · the xv6 course; lectures, notes and labs, all free
- Lab: [The Missing Semester of Your CS Education](https://missing.csail.mit.edu/) · shell, tools and debugging skills that every later topic uses
:::

### Computer hardware in 30 minutes: CPU, registers, caches, RAM, buses and storage

::: plain
Imagine cooking in a kitchen. The ingredient in your **hands** is instantly usable (registers). The **counter** in front of you holds what you need in the next minute (L1 and L2 cache). The **fridge** across the room holds today's ingredients (RAM). The **supermarket** holds everything but takes a trip (SSD), and a **warehouse in another city** takes days (the network or a spinning disk). A fast cook is not one who chops quickly but one who rarely walks to the supermarket. Programs are the same: most of the time goes on waiting for data to arrive.
:::

**The parts, from the inside out.**

- **CPU core.** Executes instructions in a loop: fetch an instruction from memory, decode it, execute it, write the result. A modern core finishes several instructions per clock tick and overlaps their stages (pipelining). A chip has several cores (8 on the author's M2), each able to run one instruction stream at a time. Some Intel and AMD chips add hyper-threading, which presents two logical CPUs per core.
- **Registers.** A few dozen tiny, very fast storage slots inside the core: general-purpose ones for data and addresses, a **program counter** (address of the next instruction), a **stack pointer**, and **control registers** that only privileged code may touch (for example the one that points at the page tables). When the kernel switches between processes it saves and restores these registers.
- **Caches.** Small, fast memories between the core and RAM, holding copies of recently used data. Typically L1 (tens of KB, private to a core, split into instruction and data), L2 (hundreds of KB to a few MB) and L3 (shared across cores, many MB). Data moves in **cache lines**, blocks of 64 bytes on most x86 chips; the M2 reports 128 bytes. If the data is there it is a **hit**, otherwise a **miss** and the core waits for the next level.
- **RAM (DRAM).** Gigabytes of volatile memory, far larger and far slower than any cache. Its contents vanish without power. A **memory controller** on the chip talks to it.
- **Buses and interconnects.** The wires and protocols that connect parts: the memory bus to RAM, **PCIe** to GPUs, network cards and NVMe drives, USB, SATA. Devices are reached either by **memory-mapped I/O** (their registers appear as special memory addresses) or, on x86, special port instructions. Devices can also read and write RAM on their own through **DMA** (direct memory access), which is how a disk read avoids tying up the CPU.
- **Storage.** A **hard disk** (HDD) is a spinning platter, slow to seek because an arm must move. A **solid-state drive** (SSD) has no moving parts. **NVMe** is a protocol that lets an SSD use PCIe lanes directly, with many parallel queues. Storage is **persistent**: data survives power loss.
- **MMU and TLB.** The memory-management unit translates virtual addresses to physical ones using page tables held in RAM; a small cache of recent translations, the **TLB**, keeps this fast. Page size matters: Linux on x86 and Arm normally uses 4 KB pages; macOS on Apple silicon uses 16 KB.

**See your own machine.** These commands report what the kernel found. On the author's Mac:

```bash
sysctl hw.ncpu hw.memsize hw.pagesize hw.l1dcachesize hw.l2cachesize hw.cachelinesize machdep.cpu.brand_string
```

```text
hw.ncpu: 8
hw.memsize: 17179869184
hw.pagesize: 16384
hw.l1dcachesize: 65536
hw.l2cachesize: 4194304
hw.cachelinesize: 128
machdep.cpu.brand_string: Apple M2
```

That is 8 cores, 16 GiB of RAM, 16 KB pages, a 64 KB L1 data cache, 4 MB of L2 and 128-byte cache lines. On Linux the same facts live in `lscpu`, `free -m`, `lsblk` and `/sys/devices/system/cpu/cpu0/cache/`. In the Linux VM behind Docker on this Mac, `lscpu` reports `Architecture: aarch64`, `CPU(s): 4`, `Vendor ID: Apple` and `getconf PAGESIZE` prints `4096`. The same chip, two kernels, two page sizes: the OS chooses.

**Latency numbers every programmer should know.** These are order-of-magnitude figures, popularised by Jeff Dean and updated on Colin Scott's interactive page linked below. Exact values differ by machine, but the ratios are stable and they shape every design.

| Operation | Typical time | Scaled: if a cache hit took 1 second |
|---|---|---|
| Register access | under 1 ns | (well under a second) |
| L1 cache hit | about 1 ns | 1 second |
| L2 or L3 cache hit | about 4 to 15 ns | 4 to 15 seconds |
| Main memory (RAM) access | about 80 to 100 ns | 1.5 minutes |
| Read 4 KB from NVMe SSD | about 20 to 100 µs | 5 to 28 hours |
| Round trip inside a data centre | about 0.5 ms | about 6 days |
| Disk seek (HDD) | about 5 to 10 ms | 2 to 4 months |
| Round trip across continents | about 100 to 150 ms | years |

[[fig:osintro_hierarchy]]

**Measure it instead of believing it.** This program walks through a random cycle of memory, so each load depends on the previous one and the hardware cannot hide the delay. It varies the array size:

```c
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

static double now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec + ts.tv_nsec / 1e9;
}

/* Walk a random cycle through an array: every load depends on the previous one. */
static double chase(size_t bytes) {
    size_t n = bytes / sizeof(size_t);
    size_t *next = malloc(n * sizeof(size_t));
    size_t *perm = malloc(n * sizeof(size_t));
    for (size_t i = 0; i < n; i++) perm[i] = i;
    srand(1);
    for (size_t i = n - 1; i > 0; i--) {            /* shuffle */
        size_t j = (size_t)rand() % (i + 1);
        size_t t = perm[i]; perm[i] = perm[j]; perm[j] = t;
    }
    for (size_t i = 0; i < n; i++) next[perm[i]] = perm[(i + 1) % n];  /* one big cycle */
    size_t steps = 20000000, p = 0;
    double t0 = now();
    for (size_t i = 0; i < steps; i++) p = next[p];
    double t1 = now();
    volatile size_t sink = p; (void)sink;
    free(next); free(perm);
    return (t1 - t0) / steps * 1e9;
}

int main(void) {
    size_t kb[] = {16, 64, 256, 1024, 4096, 16384, 65536, 262144};
    for (int i = 0; i < 8; i++)
        printf("%8zu KB: %6.1f ns per load\n", kb[i], chase(kb[i] * 1024));
    return 0;
}
```

Build with `clang -O2 -Wall -o chase chase.c`. Output on the author's M2 Mac (the small sizes wobbled by a few tenths of a nanosecond between runs):

```text
      16 KB:    1.6 ns per load
      64 KB:    1.3 ns per load
     256 KB:    3.6 ns per load
    1024 KB:    5.2 ns per load
    4096 KB:    5.5 ns per load
   16384 KB:   10.2 ns per load
   65536 KB:   77.6 ns per load
  262144 KB:  102.1 ns per load
```

The time per load climbs in steps as the working set outgrows each cache: about 1 to 2 ns while it fits L1 (64 KB), a few ns in L2, about 10 ns once it spills beyond the caches, and close to 100 ns when every load goes to RAM. The step sizes match the cache sizes that `sysctl` reported.

**Why access order matters.** The cache loads a whole line at a time, so walking memory in order uses every byte of each line, and walking it with big jumps wastes most of them. This program sums an 8192 by 8192 array of `int` (256 MiB) row by row, then column by column, with identical arithmetic:

```c
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#define N 8192
static double now(void){struct timespec ts;clock_gettime(CLOCK_MONOTONIC,&ts);return ts.tv_sec+ts.tv_nsec/1e9;}
int main(void){
    int *a = malloc((size_t)N*N*sizeof(int));
    for (size_t i=0;i<(size_t)N*N;i++) a[i]=1;
    long s=0; double t0=now();
    for (int r=0;r<N;r++) for (int c=0;c<N;c++) s+=a[(size_t)r*N+c];       /* along a row */
    double t1=now();
    for (int c=0;c<N;c++) for (int r=0;r<N;r++) s+=a[(size_t)r*N+c];       /* down a column */
    double t2=now();
    printf("sum=%ld\nrow by row:    %.3f s\ncolumn by column: %.3f s\n", s, t1-t0, t2-t1);
    return 0;}
```

Built with `clang -O1 -Wall -o rowcol rowcol.c`, one run printed:

```text
sum=134217728
row by row:    0.026 s
column by column: 0.234 s
```

A second run gave 0.034 s and 0.233 s. The column walk was roughly seven to nine times slower: same work, same answer, only the memory order differs. This is why columnar formats such as Parquet, and tight loops over contiguous arrays, are fast: they are friendly to the cache.

> **Pitfall:** "RAM is fast" is relative. It is a hundred times slower than L1, and a program that chases pointers through a huge object graph (a linked list, a tree of tiny objects) spends most of its life waiting. Prefer contiguous arrays when speed matters.

> **Tip:** When you hear a performance claim, convert it to a latency. A cache hit versus a RAM access is a factor of about 100, RAM versus SSD another 1,000, SSD versus a cross-region network call another 1,000. Designs that keep work at the fast end of the table win.

::: deeper
**Bandwidth is not latency.** Latency is the wait for the first byte; bandwidth is bytes per second once data flows. RAM on a laptop delivers tens of GB per second yet takes about 100 ns to return one cache line. Sequential access hides latency because the hardware **prefetcher** guesses the next lines and starts loading them early; random access cannot be guessed, which is why the test above defeats it on purpose.

**Out-of-order execution and branch prediction.** Cores do not run instructions strictly in order. They look ahead, run independent instructions while a load is pending, and **speculate** past branches using a predictor. A wrong guess throws the work away. Spectre and Meltdown (2018) showed that speculation can leak data through cache timing, which forced kernel changes that made system calls more expensive on some chips.

**Cache coherence and false sharing.** Each core has its own L1 and L2, so the hardware runs a protocol (MESI and its relatives) to keep copies consistent. Two threads writing different variables that share one cache line force the line to bounce between cores ("false sharing"), which can slow a parallel loop to a crawl. The synchronisation section returns to this.

**NUMA.** Big servers have several CPU sockets, each with its own local RAM. Accessing another socket's memory is slower. Linux is NUMA-aware (`numactl --hardware` lists the nodes), and JVMs and databases have flags for it. In the Linux VM on this Mac the boot log says `NUMA: Failed to initialise from firmware` followed by `Faking a node`, because a small VM has a single node.

**SSD facts.** Flash is written in pages but erased in large blocks, so an SSD remaps writes and must garbage-collect, which is why sustained random writes can slow down and why `TRIM` exists. NVMe drives offer up to 65,535 queues each up to 65,536 entries deep (the spec allows it; real drives use far fewer), which lets many CPU cores issue I/O without locking a shared queue.

> **Interview:** "Why is iterating a 2D array row by row faster than column by column?" Arrays are stored row-major in C and most languages, so a row is contiguous. Walking it uses every byte of each fetched cache line and lets the prefetcher work. Walking down a column jumps a full row length each step, so each access touches a different cache line (and often a different page), wasting most of the bandwidth and missing in cache and TLB.

> **Interview:** "Explain the memory hierarchy and why it exists." Fast memory is small and expensive, big memory is slow and cheap, so machines use layers: registers, L1 to L3 caches, RAM, SSD, disk. Programs have **locality**: they reuse recent data (temporal) and nearby data (spatial). Caches exploit that, so most accesses are served by the fast layers and the average cost stays low.

> **Interview:** "What is DMA?" Direct memory access lets a device transfer data to or from RAM without the CPU copying each byte. The driver sets up the transfer; the device moves the data and raises an interrupt when it is finished, leaving the CPU free for other work.
:::

::: check
?? Roughly how much slower is a RAM access than an L1 cache hit, and an NVMe read than a RAM access?
RAM is about 100 times slower than L1 (about 100 ns against about 1 ns). An NVMe read is about 1,000 times slower than RAM (tens of microseconds against about 100 ns).

?? What is a cache line and why does it make sequential access faster?
The unit of transfer between RAM and cache, typically 64 bytes (128 on the Apple M2). Reading one byte loads the whole line, so sequential reads get the next bytes for free, and the prefetcher can start the next lines early.

?? What does DMA let a disk controller do?
Write data straight into RAM (or read it from RAM) without the CPU copying every byte, then signal completion with an interrupt.
:::

::: resources
- Video: [How CPU Memory & Caches Work (Computerphile)](https://www.youtube.com/watch?v=SAk-6gVkio0) · a long, careful explanation of caches and why they exist
- Video: [The Central Processing Unit (CPU): Crash Course Computer Science #7](https://www.youtube.com/watch?v=FZGugFqdr60) · the fetch, decode, execute loop in 12 minutes
- Article: [Latency numbers every programmer should know (interactive)](https://colin-scott.github.io/personal_website/research/interactive_latency.html) · the table above, with the numbers plotted by year
- Article: [What Every Programmer Should Know About Memory (Drepper)](https://people.freebsd.org/~lstewart/articles/cpumemory.pdf) · the classic long paper on caches and RAM; read the early sections first
- Book: [Computer Systems: A Programmer's Perspective, memory hierarchy chapter](https://csapp.cs.cmu.edu/) · course site for the standard textbook, with lecture notes and labs
- Video: [Registers and RAM: Crash Course Computer Science #6](https://www.youtube.com/watch?v=fpnE6UAfbtU) · how storage is built from gates
- Blog: [Brendan Gregg: Linux Performance](https://www.brendangregg.com/linuxperf.html) · tools that read the hardware counters you met here
:::

### Kernel space, user space, privilege rings and system calls

::: plain
Picture a bank. Customers may walk around the lobby and fill in forms, but only staff may enter the vault, and the only way to get anything out of it is to go to a teller window and ask. The teller checks who you are and what you asked for, does the job inside, and hands the result through the window. The CPU works the same way. **User mode** is the lobby; **kernel mode** is the vault; a **system call** is the teller window, the one controlled way in.
:::

**Two modes of the CPU.** Every mainstream CPU can run in at least two privilege levels, and a bit in a control register says which one is active right now.

- In **kernel mode** (also called supervisor mode) code may execute every instruction and touch every address. It can reprogram the memory-management unit, talk to devices, enable or disable interrupts and halt the CPU. Only the kernel runs here.
- In **user mode** those instructions are forbidden. Try one and the CPU raises an exception instead of executing it. Your Python interpreter, your database and your shell all run here.

Intel and AMD (x86) describe this as four **rings**, numbered 0 (most privileged) to 3 (least). Linux, Windows and macOS use only two of them: ring 0 for the kernel and ring 3 for programs. Arm, which is in every Apple-silicon Mac and in AWS Graviton servers, calls the levels **exception levels**: EL0 for user programs, EL1 for the kernel, EL2 for a hypervisor and EL3 for the secure monitor. The names differ; the idea is identical.

**How the boundary is enforced.** Three pieces of hardware cooperate.

1. **Privileged instructions** fault in user mode, as above.
2. **Memory protection.** The page tables mark each page as accessible from user mode or kernel-only. User code that touches a kernel page gets a fault. Each process has its own page tables, so it cannot even name another process's memory.
3. **A timer interrupt** (next topics) guarantees the kernel regains the CPU. A user program in an infinite loop cannot hold the machine hostage.

The kernel's data structures sit in the same address space as the process (in a reserved, kernel-only part), so that when a system call starts, the kernel can run without switching the page tables; the next topics and the memory section return to the details.

**What a system call is.** A **system call** (syscall) is a request from a user program to the kernel: open this file, read these bytes, create a process, send this packet. The program cannot simply call a kernel function, because jumping into kernel mode at an arbitrary address would defeat the protection. So the CPU provides a special instruction that performs three things atomically: switch to kernel mode, save the user program's position, and jump to **one fixed entry point** that the kernel chose at boot. That instruction is `syscall` on x86-64 and `svc` ("supervisor call") on 64-bit Arm. When the kernel finishes it uses `sysret` (x86-64) or `eret` (Arm) to drop back to user mode.

[[fig:osintro_syscall]]

**The calling convention.** The program places a **syscall number** in a register, the arguments in other registers, and executes the instruction. The kernel looks the number up in a table and runs the matching function. The numbers are part of the kernel's binary interface and differ between architectures. For the same call, `write`, the Linux source (version 6.8) uses number 1 on x86-64 and 64 on Arm64. Other examples from the Arm64 table: `read` is 63, `openat` is 56, `exit` is 93 and `getppid` is 173.

You rarely write that by hand. The C library (glibc, musl, or `libSystem` on macOS) supplies small **wrapper functions** such as `write()` that load the registers and execute the instruction. So `write` in C is a thin door to the real thing, unlike `printf`, which formats text in user space and then calls `write`.

**Errors.** The kernel reports failure by returning a negative error number, and the wrapper turns that into `-1` with the error number stored in the variable `errno`. Here is a complete program that makes one successful and two failing calls:

```c
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>

int main(void) {
    const char msg[] = "hello from write(2)\n";
    ssize_t n = write(STDOUT_FILENO, msg, strlen(msg));   /* a system call */
    printf("write returned %zd\n", n);
    /* a deliberate failure: the kernel answers with an error number */
    int fd = open("/no/such/file", O_RDONLY);
    printf("open returned %d, errno=%d (%s)\n", fd, errno, strerror(errno));
    /* write to a closed descriptor */
    n = write(999, msg, strlen(msg));
    printf("write(999) returned %zd, errno=%d (%s)\n", n, errno, strerror(errno));
    return 0;
}
```

Compiled with `clang -Wall -o sys1 sys1.c`, it prints:

```text
hello from write(2)
write returned 20
open returned -1, errno=2 (No such file or directory)
write(999) returned -1, errno=9 (Bad file descriptor)
```

The two failures are intended. `ENOENT` (2) and `EBADF` (9) come straight from the kernel, which checked the path and the descriptor before doing anything. Those error numbers are the same on macOS and Linux for these two codes, but the full lists differ slightly, so look up `errno` names rather than numbers.

**What the kernel side looks like.** This is the real Linux 6.8 source of the `write` system call, from `fs/read_write.c`:

```c
ssize_t ksys_write(unsigned int fd, const char __user *buf, size_t count)
{
	struct fd f = fdget_pos(fd);
	ssize_t ret = -EBADF;

	if (f.file) {
		loff_t pos, *ppos = file_ppos(f.file);
		if (ppos) {
			pos = *ppos;
			ppos = &pos;
		}
		ret = vfs_write(f.file, buf, count, ppos);
		if (ret >= 0 && ppos)
			f.file->f_pos = pos;
		fdput_pos(f);
	}

	return ret;
}

SYSCALL_DEFINE3(write, unsigned int, fd, const char __user *, buf,
		size_t, count)
{
	return ksys_write(fd, buf, count);
}
```

Look at the first lines: the kernel turns the integer `fd` into a file object (`fdget_pos`); if the descriptor is not open, `ret` stays `-EBADF`, exactly the error the program above printed. The `__user` marker tells the kernel that `buf` is a pointer from user space, which it must never trust or dereference directly.

**Seeing it live on Linux.** In the Linux VM, `cat /proc/self/syscall` prints the system call the reading process is in right now. On the author's VM it printed `63 0x3 0x...`: number 63 is `read` on Arm64 and the first argument `0x3` is the descriptor `cat` was reading. The tool `strace` shows every system call of a program (`strace -c ls` summarises them), but it is not in the small image used for the checks in this guide, so no `strace` output is shown here; try it in your own VM after installing it.

**Library call or system call?** Only some functions enter the kernel. `strlen`, `qsort` and `malloc` for small blocks run entirely in user space. `write`, `read`, `open`, `fork`, `mmap` and `socket` cross into the kernel. The manual tells you: section 2 of the man pages is system calls (`man 2 write`), section 3 is library functions (`man 3 printf`).

> **Pitfall:** Treating a system call as free. Crossing the boundary costs far more than a function call. On the author's Mac, a loop of two million plain function calls averaged 0.9 to 2.9 ns each, and two million `getppid()` calls (the cheapest real system call) averaged 91 to 104 ns each. About fifty to a hundred times more, for a call that does nothing. Reading a file one byte at a time with `read(fd, &c, 1)` therefore crawls; read in large blocks, or let `stdio` buffer for you.

> **Tip:** Errors from system calls must always be checked. `read` and `write` may also transfer **fewer bytes than asked** (a short count) without it being an error; robust code loops until all bytes are done.

::: deeper
**Measuring it yourself.** The cost comparison came from this program (`clang -O1 -Wall -o cost cost.c`):

```c
#include <stdio.h>
#include <time.h>
#include <unistd.h>

static double now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec + ts.tv_nsec / 1e9;
}
__attribute__((noinline)) static int plain(int x) { __asm__ volatile(""); return x + 1; }

int main(void) {
    enum { N = 2000000 };
    volatile int sink = 0;
    double t0 = now();
    for (int i = 0; i < N; i++) sink += plain(i);
    double t1 = now();
    for (int i = 0; i < N; i++) sink += (int)getppid();   /* a real system call on macOS and Linux */
    double t2 = now();
    printf("function call: %6.1f ns each\n", (t1 - t0) / N * 1e9);
    printf("getppid():     %6.1f ns each\n", (t2 - t1) / N * 1e9);
    return 0;
}
```

Two runs printed `2.9 / 103.9` and `0.9 / 90.7` nanoseconds. The exact numbers move with the chip, the OS and its mitigations; the ratio is the lesson. On Linux some "system calls" avoid the kernel entirely: `clock_gettime` and `gettimeofday` are served by the **vDSO**, a small library the kernel maps into every process, which reads the time from shared memory. That is why timestamps in hot loops are cheap on Linux. (The example above runs on the Mac, so it measures a real entry.)

**What a faulting instruction looks like.** A page fault on a bad pointer is the mirror image of a system call: the CPU switches to the kernel because of an exception rather than a deliberate instruction. This program asks the kernel (through `sigaction`) to report the fault to a handler, then dereferences address `0x10`, where no page is mapped:

```c
#include <stdio.h>
#include <signal.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>

static void on_segv(int sig, siginfo_t *si, void *ctx) {
    (void)ctx;
    char buf[100];
    int n = snprintf(buf, sizeof buf, "caught signal %d, faulting address %p\n", sig, si->si_addr);
    write(STDOUT_FILENO, buf, (size_t)n);   /* write is async-signal-safe, printf is not */
    _exit(42);
}

int main(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof sa);
    sa.sa_sigaction = on_segv;
    sa.sa_flags = SA_SIGINFO;
    sigaction(SIGSEGV, &sa, NULL);
    int *p = (int *)0x10;        /* an address no page is mapped at */
    printf("about to dereference %p\n", (void *)p);
    fflush(stdout);
    *p = 1;                      /* the MMU raises a page fault; the kernel turns it into SIGSEGV */
    printf("not reached\n");
    return 0;
}
```

```text
about to dereference 0x10
caught signal 11, faulting address 0x10
```

The process exits with status 42, as the handler chose. Without the handler the kernel would kill it (the familiar "Segmentation fault"). Either way, the kernel did the work, and the process could not have prevented it.

**Why the boundary is expensive, and how systems reduce the cost.** A system call saves registers, switches stacks, and (on CPUs affected by Meltdown) may switch page tables, a defence called **kernel page-table isolation**. It also pollutes the caches and TLB. The standard remedies are to make fewer calls: buffered I/O, `readv` and `writev` for several buffers at once, `sendfile` for file-to-socket copies, and on Linux `io_uring`, which lets a program queue many operations in a shared ring and submit them with one call. Kafka's speed relies on exactly this: large sequential writes and `sendfile`.

**Who can make which calls.** The kernel checks every call against the caller's identity and permissions. On Linux, **seccomp** filters can restrict a process to a short list of allowed system calls; Docker applies a default seccomp profile to containers and browsers do it to their renderers. `ptrace` lets one process observe another's calls, which is how `strace` and debuggers work. The network and security course covers hardening.

**Kernel modules and user space have different rules.** Code in the kernel cannot use the C library, runs with no memory protection from the rest of the kernel, and must never sleep while holding certain locks. A bug there crashes the whole machine, which is the reason for the privilege line in the first place.

**Alternatives to the classic trap.** Older x86 Linux used the software interrupt `int 0x80`, and 32-bit code used `sysenter`; both still exist for compatibility. Windows applications call documented functions in DLLs (`kernel32.dll`, `ntdll.dll`); the raw syscall numbers on Windows change between releases, so only the DLL layer is stable. On macOS the stable interface is also the library (`libSystem`), not the raw numbers, and Apple warns against calling `syscall` directly. Linux is unusual in promising a stable kernel-to-user interface: its policy is to "never break userspace".

> **Interview:** "What happens when a program calls `read()`?" The C wrapper puts the system call number and arguments in registers and executes `syscall` (or `svc`). The CPU switches to kernel mode and jumps to the kernel's entry point. The kernel saves the user registers, looks up the call, validates the descriptor and buffer pointer, finds the data (page cache or device), copies it to the user buffer, and stores the return value. It then executes `sysret` (or `eret`) to return to user mode, and the wrapper hands the result back. If the data is not ready, the kernel can put the process to sleep and run another one meanwhile.

> **Interview:** "Why have kernel mode at all?" So that no user program can harm others or the system: it cannot execute privileged instructions, cannot touch devices, and cannot access other processes' memory. The hardware enforces this. A single shared mode would let any bug or malicious program take over the machine.

> **Interview:** "Is a context switch the same as a mode switch?" No. A **mode switch** is user to kernel and back within the same process (a system call). A **context switch** changes which process or thread is running on the CPU: the kernel saves one task's registers and restores another's, and may change page tables. A system call may involve no context switch, although a blocking one can trigger one.
:::

::: check
?? Why can't a user program simply call a kernel function directly?
The kernel runs in privileged mode, and a user program cannot jump into it at an arbitrary address. The CPU only enters the kernel through controlled entry points (the `syscall` or `svc` instruction, interrupts, exceptions), so the kernel decides what runs and validates every request.

?? What is the difference between `printf` and `write`?
`write` is a system call wrapper: it enters the kernel and writes bytes to a descriptor. `printf` is a library function that formats text into a buffer in user space and calls `write` (usually only when the buffer is full or flushed).

?? A system call fails with `-1` and `errno` 2. What happened, and how do you check it in a shell?
`errno` 2 is `ENOENT`: no such file or directory. `man 3 errno` lists the names; in C, print it with `strerror(errno)` or `perror`.
:::

::: resources
- Video: [CPU Kernel Mode (Computerphile)](https://www.youtube.com/watch?v=yV4fGeIv7MI) · user mode, kernel mode and protection in 13 minutes
- Video: [How Operating Systems ACTUALLY work (kernel mode vs. user mode)](https://www.youtube.com/watch?v=2beOYY4S0B8) · a 20-minute walkthrough with code
- Article: [CPU Rings, Privilege, and Protection](https://manybutfinite.com/post/cpu-rings-privilege-and-protection/) · Gustavo Duarte's clear account of rings, with x86 detail
- Docs: [syscalls(2) man page](https://man7.org/linux/man-pages/man2/syscalls.2.html) · the list of Linux system calls and what "syscall" means for the C library
- Docs: [intro(2): introduction to system calls](https://man7.org/linux/man-pages/man2/intro.2.html) · errors, return values and the calling idea
- Book: [OSTEP: Limited Direct Execution](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-mechanisms.pdf) · free chapter on modes, traps and system calls
- Article: [Anatomy of a system call (LWN)](https://lwn.net/Articles/604287/) · what the kernel does between the instruction and your function
:::

### Kernel designs: monolithic, microkernel, hybrid and unikernel

::: plain
There are two ways to organise a city's services. In a **monolithic** city, one giant civic building houses the police, the water board, the roads department and the post office, all sharing corridors; it is fast to walk between desks, but a fire in the building stops everything. In a **microkernel** city each service is a separate small office that talks to the others by letter; a fire in one office leaves the others standing, but all the letters slow things down. Real operating systems sit somewhere on that line, and a **unikernel** throws out the city altogether: one building built for a single tenant.
:::

**The question every kernel answers.** Which services run in kernel mode, with full privilege and no walls between them, and which run as ordinary user programs? The services in question are the scheduler, memory manager, file systems, network stack and device drivers. Where you draw the line decides speed, safety and size.

[[fig:osintro_designs]]

**Monolithic kernels.** Everything listed above lives in one big program in one address space. Services call each other as ordinary function calls, so it is fast. The price is that a bug in any driver can corrupt or crash the whole kernel. **Linux** is the best-known monolithic kernel, alongside FreeBSD and the traditional Unixes. Linux softens the design with **loadable kernel modules**: drivers and file systems can be added at run time (`modprobe`) without rebooting. Modules are still part of the kernel once loaded, with full privilege, so this is a packaging convenience, not isolation.

**Microkernels.** The kernel keeps only what must be privileged: address spaces, scheduling threads and **inter-process communication** (IPC, messages between programs). File systems, drivers and network stacks run as ordinary user-mode **servers** that talk by message. A crashing driver is just a crashed process; the system can restart it. The kernel is small enough to inspect closely: **seL4** is a microkernel whose implementation has been formally verified against a mathematical specification (first published in 2009), which is why it appears in aircraft, drones and defence projects. **Minix 3**, **QNX** (used in cars and medical devices) and Google's **Fuchsia** kernel follow the same idea. The cost is message passing: every service call becomes two or more IPCs and context switches, so careful design is needed to stay fast.

**Hybrid kernels.** A label for systems that began with microkernel ideas but moved performance-critical parts back into the kernel. **macOS and iOS** use **XNU**, which combines the Mach microkernel core (tasks, threads, IPC, virtual memory), a large BSD layer (processes, files, sockets, the POSIX interface) and the I/O Kit driver framework, all in one address space. **Windows** uses the **NT** kernel, with an "executive" of services plus drivers, also in kernel space, and a separate subsystem layer above. You can confirm the first on your own Mac:

```bash
uname -s                     # Darwin
sysctl kern.ostype kern.osrelease
sysctl -n kern.version       # the kernel build string, ending in xnu-...
```

On the author's Mac this showed `kern.ostype: Darwin`, `kern.osrelease: 27.0.0` and a build string containing `root:xnu-13432.1.9~1/RELEASE_ARM64_T8112`. XNU is the kernel; **Darwin** is the open-source base system around it; macOS adds the graphical layers. Many people argue that "hybrid" is a marketing word, since XNU and NT run everything in one privilege domain just like a monolithic kernel. The honest description is a monolithic kernel with microkernel-derived internals.

**Unikernels and library operating systems.** A unikernel compiles one application together with only the operating-system libraries it needs into a single image that runs directly on a hypervisor or bare metal. There is no user/kernel split and no shell, and a single address space, so no mode switches and a tiny attack surface and boot time measured in milliseconds. The trade-off is debugging and deployment difficulty (you cannot `ssh` in), and a crash takes down the one application. **MirageOS** (OCaml) and **Unikraft** are well-known examples. They have niche uses in cloud and edge platforms rather than general servers.

**Comparison.**

| Design | What runs in kernel mode | Strength | Weakness | Examples |
|---|---|---|---|---|
| Monolithic | Everything, in one address space | Speed, simple calls | One bad driver can crash everything; huge code base | Linux, FreeBSD |
| Microkernel | Scheduling, memory, IPC only | Fault isolation, small trusted core, verifiable | IPC overhead, more design effort | Minix 3, QNX, seL4 |
| Hybrid | Core plus most services (by design choice) | Mix of speed and structure | Little isolation in practice; "hybrid" is vague | XNU (macOS, iOS), Windows NT |
| Unikernel | The app and libraries share one space | Tiny, fast boot, small attack surface | Hard to debug, one app per image | MirageOS, Unikraft |

**Counting what is loaded.** In the Linux VM behind Docker, `lsmod` listed 68 modules on the author's machine (its `/proc/modules` has 68 lines), for example `nf_conntrack_netlink`, `tcp_diag` and `xt_tcpudp`, which are networking pieces used by Docker. On the Mac, `kmutil showloaded` lists the kernel extensions that are loaded; the modern macOS direction is to move drivers out of the kernel altogether.

> **Pitfall:** "Microkernels are slow and monolithic ones are fast" is too simple. Modern microkernels such as L4 and seL4 have IPC costing a few hundred cycles, and monolithic kernels still pay for lock contention and cache misses. The real difference is the fault-isolation and verification story versus integration.

> **Tip:** When a question asks you to classify an OS, say where **drivers and file systems** run. That single fact separates the designs.

::: deeper
**The Tanenbaum-Torvalds debate.** In January 1992, soon after Linux appeared, Andrew Tanenbaum (author of Minix and a leading microkernel advocate) posted "LINUX is obsolete" on the `comp.os.minix` newsgroup, arguing that a monolithic kernel was a step back and that Linux was too tied to the x86 chip. Linus Torvalds replied robustly, stressing practicality and that the design worked. The archived thread is still an entertaining read and a standard interview story. History mostly sided with pragmatism for general-purpose systems, while the microkernel ideas returned in verified, embedded and security-critical systems and in the internals of XNU and NT.

**Moving code out of the kernel without a microkernel.** Mainstream systems adopt the good parts of the microkernel idea where they can. Linux's **FUSE** lets a file system run as a user-space program (used by many cloud-storage mounts). macOS's **DriverKit** runs new drivers in user space, and Apple has been deprecating kernel extensions for years. **eBPF** goes the other way: it lets you load small, verified programs into the Linux kernel for tracing and networking, with a verifier that rejects unsafe code. **gVisor**, a sandbox for containers, re-implements the Linux system call interface in a user-space process, so that application calls never touch the host kernel directly. Each of these shrinks the amount of risky code running with full privilege.

**Exokernels and library OSes.** An exokernel exposes hardware resources securely and lets each application bring its own OS library, a research idea from the 1990s that unikernels revived.

**Scale of the code.** A verified microkernel such as seL4 is on the order of ten thousand lines of C; Linux is tens of millions of lines, most of them drivers. The amount of code with full privilege (the **trusted computing base**) is the main lever for security.

**Real-time kernels.** For deadlines (brakes, pacemakers) an RTOS such as QNX, FreeRTOS or VxWorks offers bounded response times. Linux has a **PREEMPT_RT** configuration for that; the scheduling section returns to it. The Linux VM in this guide was built with `CONFIG_PREEMPT_DYNAMIC=y`, which selects the preemption mode at boot.

> **Interview:** "Monolithic versus microkernel: which is better?" Neither outright. Monolithic kernels put all services in one address space, giving fast function calls but weaker fault isolation and a large trusted code base. Microkernels keep only the essentials privileged and run servers in user space, giving isolation and verifiability at the cost of IPC overhead. Linux is monolithic with loadable modules; macOS and Windows are hybrids; seL4 and QNX are microkernels.

> **Interview:** "Is Linux a microkernel because it has modules?" No. A loaded module runs in kernel mode with full privilege in the same address space, just like built-in code. Modules only make loading and unloading flexible.

> **Interview:** "How does a unikernel differ from a container?" A container shares the host's kernel and isolates processes with namespaces and cgroups; it still runs a normal Linux user space. A unikernel is a whole machine image: one application linked with a minimal library OS, running as a VM with no separate kernel boundary.
:::

::: check
?? What single fact distinguishes a monolithic kernel from a microkernel?
Where the drivers, file systems and network stack run. In a monolithic kernel they are in kernel mode in one address space; in a microkernel they are user-space servers that communicate by message passing.

?? Is macOS a microkernel system?
Not in practice. Its kernel, XNU, is built from the Mach microkernel plus a BSD layer and drivers, all running in one privileged address space, so it is usually called hybrid (or a monolithic kernel with Mach ancestry).

?? Linux modules can be loaded at run time. Does that make Linux a microkernel?
No. A loaded module has full kernel privilege and shares the kernel's address space, so a bug in it can crash the system. It is a monolithic design with runtime extensibility.
:::

::: resources
- Video: [Microkernels (David Evans, University of Virginia)](https://www.youtube.com/watch?v=UMsscWnM67g) · 18 minutes on the microkernel idea and its history
- Video: [seL4: What, Why, Who and Where? (June Andronick)](https://www.youtube.com/watch?v=dF2qJdiaO4A) · what a formally verified kernel gives you
- Video: [Unikraft: Making Unikernels Mainstream (Linux Foundation)](https://www.youtube.com/watch?v=VALi2IkJFgI) · a practical look at unikernels
- Article: [The Tanenbaum-Torvalds debate (archive)](https://www.oreilly.com/openbook/opensources/book/appa.html) · the original 1992 exchange, from the book *Open Sources*
- Docs: [seL4 documentation](https://docs.sel4.systems/) · what the verified kernel provides, with tutorials
- Docs: [XNU source (Apple open source)](https://github.com/apple-oss-distributions/xnu) · the macOS and iOS kernel; see the `osfmk` (Mach) and `bsd` directories
- Book: [OSTEP: the OS Structure sections and bibliography](https://pages.cs.wisc.edu/~remzi/OSTEP/) · full free textbook, for the context behind kernel design choices
:::

### A short history and map of operating systems: Unix, Linux, BSD, Windows and macOS

::: plain
Operating systems are like languages: most of the ones you meet are relatives. In the late 1960s a few engineers at Bell Labs wrote a small, clever system called Unix, and almost everything since has either copied it, rewritten it, or deliberately avoided it. Linux, the BSDs, macOS and Android are all in Unix's family tree in one way or another. Windows is the big cousin that grew up separately. Knowing who descends from whom tells you why commands, file paths and ideas look alike across them, and why a shell script that works on your Mac sometimes fails on a server.
:::

**A timeline of the ideas that mattered.**

| Year | Event | Why it matters |
|---|---|---|
| 1969 | Ken Thompson and Dennis Ritchie start Unix at Bell Labs | Small, simple, file-centred design |
| 1973 | Unix is rewritten in C | The first portable OS; C spreads with it |
| Late 1970s | Berkeley adds features and releases BSD (Berkeley Software Distribution) | Sockets, `vi`, the TCP/IP stack; a branch that lives on |
| 1983 | AT&T's System V; Richard Stallman announces the GNU project | A commercial Unix line, and a free toolset to replace it |
| 1987 | Andrew Tanenbaum releases Minix | A teaching OS that inspired Linux |
| 1988 | POSIX standard published | A written-down Unix interface, so code can move between systems |
| 1991 | Linus Torvalds announces Linux | The kernel that completed GNU into a free system |
| 1993 | Windows NT 3.1; the FreeBSD and NetBSD projects; Debian begins | Modern Windows, and the free BSDs and Debian |
| 2001 | Mac OS X 10.0 (built on NeXTSTEP and BSD, with the Mach-based XNU kernel) | Unix becomes a mainstream desktop |
| 2008 | Android ships, using the Linux kernel | Linux becomes the most widely deployed kernel |

**Unix and its principles.** The Unix ideas outlived the code: a kernel and small programs that each do one thing well, joined by **pipes**; a hierarchical file system with "everything is a file"; plain text as the common format; and a shell as the user interface. You will use all of them in the next section.

**The branches.**

- **BSD** descends from the Berkeley code. FreeBSD, NetBSD and OpenBSD are its living forms, used in firewalls, storage appliances and network gear, and under a permissive licence. Apple took much of macOS's command-line system from FreeBSD.
- **System V and commercial Unix** (Solaris, AIX, HP-UX) led the enterprise in the 1990s and now survive in niches.
- **Linux** is a kernel written from scratch (it contains no Unix code) that follows Unix behaviour, combined with the GNU tools into "GNU/Linux" systems. It is released under the GPL, which requires modified versions to share their source.
- **macOS** is a certified Unix: its kernel is XNU, its command line is mostly BSD tools, and Apple's graphical layers sit on top. iOS is the same family.
- **Windows** is a separate design. Its NT kernel (1993) drew on VMS ideas and not Unix. It uses drive letters, the registry and a different permission model. Windows Subsystem for Linux runs a real Linux kernel in a lightweight VM so that developers can use Linux tools on Windows.

**What makes a Linux distribution.** A **distribution** is a kernel plus a set of choices, packaged and maintained. The choices that define one are its **C library** (glibc in most; musl in Alpine), its **init system** and service manager (systemd in almost all major ones), its **package manager** and format, its **release policy** (fixed releases with long support, or a rolling stream), and its defaults and security configuration.

| Family | Package tool and format | Examples | Typical use |
|---|---|---|---|
| Debian | `apt`, `.deb` | Debian, Ubuntu | Servers, containers, desktops |
| Red Hat | `dnf`, `.rpm` | RHEL, Fedora, Rocky, AlmaLinux | Enterprise servers |
| Arch | `pacman` | Arch, Manjaro | Enthusiasts, the excellent Arch Wiki |
| Alpine | `apk` | Alpine | Tiny container images |

Ask any machine what it is:

```bash
cat /etc/os-release
```

In the container image used for checks here, `/etc/os-release` starts `PRETTY_NAME="Debian GNU/Linux 13 (trixie)"`, while the Linux VM beneath it reports `Ubuntu 24.04.4 LTS`. Two different distributions, and yet `uname -r` in both is the same `6.8.0-117-generic`. They share one kernel (the VM's) and differ in the user space on top: a useful preview of how containers work.

**Your Mac is BSD, and a server is GNU.** The kernel family is not the only difference: the **user-space tools** differ too. macOS ships BSD versions of `ls`, `sed`, `date`, and `ps`; Linux ships the GNU versions. They agree on the basics and disagree on options. Real output from the author's machines:

```text
# on the Mac (BSD tools)
$ ls --version
ls: unrecognized option `--version'
$ date -d "2 days ago"
date: illegal option -- d
$ sed --version
sed: illegal option -- -

# in the Linux container (GNU coreutils)
$ ls --version | head -1
ls (GNU coreutils) 9.7
$ date -d "2 days ago" +%F          # works and prints a date
```

> **Pitfall:** Scripts written and tested on a Mac fail on Linux (and the reverse), usually over `sed -i` (BSD wants `sed -i ''`, GNU wants `sed -i`), `date -d`, `readlink -f`, `xargs -r`, `grep -P`, and different `ps` and `df` flags. The Mac also ships bash 3.2, an old version. When a script must run in both places, stick to POSIX options, or test in a Linux container, or install the GNU tools (`brew install coreutils gnu-sed`, which adds `g`-prefixed commands such as `gsed`; not run here).

> **Tip:** For data engineering work, the production target is almost always Linux on x86-64 or Arm64, inside a container. Develop against the same user space that you deploy to.

::: deeper
**POSIX and the Single UNIX Specification.** POSIX (Portable Operating System Interface, IEEE 1003) specifies the C API (`fork`, `open`, `read`), shell behaviour and the core utilities. The Single UNIX Specification builds on it, and the name "UNIX" is a trademark of The Open Group, granted by certification. macOS is certified UNIX; Linux distributions are generally not certified but aim at compatibility. POSIX explains why the C programs in this course run unchanged on both macOS and Linux, and why Linux-only features (`epoll`, `/proc`, cgroups, `futex`) are called out when they come up.

**Licences shape ecosystems.** The GPL (Linux kernel and GNU tools) requires anyone distributing a modified version to offer the source under the same terms; the BSD and MIT-style licences allow proprietary forks. That is one reason Apple built on BSD code and one reason the Linux kernel accumulated contributions from competitors. Many data tools (Spark, Kafka, Hadoop) are under the more permissive Apache licence, independent of the OS.

**Stability promises.** Linux keeps its system-call interface stable: the kernel's rule is that a kernel change must not break user programs. A binary from years ago normally still runs. The C library versions and the distribution packaging are different stories: glibc adds symbol versions, so a binary built against a new glibc may refuse to start on an older system ("version `GLIBC_2.38' not found"). Alpine's **musl** is smaller and implements some behaviour (DNS resolution, locale, thread stack sizes) differently, which is a classic source of container surprises with Java, Python wheels (`manylinux` wheels target glibc; `musllinux` wheels target musl) and native libraries.

**Long-term support.** Enterprise distributions promise long life. Ubuntu LTS releases come every two years, and Red Hat Enterprise Linux supports each major version for about ten years, with clones such as Rocky and AlmaLinux. Rolling distributions (Arch, Debian testing) trade stability for the newest software. Production servers usually pick an LTS release; you patch security fixes without changing major versions.

**Android, ChromeOS and embedded Linux.** Android uses the Linux kernel but not the GNU user space (it has its own C library, Bionic, and a different init); ChromeOS is also Linux-based. Routers, TVs and cars run embedded Linux. By install count, Linux is the most widely used kernel on the planet, even though desktops are a tiny share.

> **Interview:** "What is the difference between Unix, Linux and GNU?" Unix is the original family of operating systems from Bell Labs and its descendants. GNU is a project (started 1983) that wrote free versions of the Unix tools, compilers and libraries. Linux is the kernel written by Linus Torvalds from 1991, which is Unix-like but contains no Unix code. Together GNU tools and the Linux kernel form the complete systems we call Linux distributions.

> **Interview:** "Is macOS Linux?" No. macOS is a Unix (certified) built on the XNU kernel and BSD tools. It shares the command-line culture and POSIX API with Linux, but the kernel, file system, libraries and many tool options differ. That is why containers and VMs are needed to run Linux software on a Mac.

> **Interview:** "What defines a Linux distribution?" The kernel build plus libc, init system, package manager and repositories, release and support policy, and defaults. Ubuntu and Debian share the `.deb` format and much software; RHEL and Fedora share `.rpm`; Alpine is built on musl and BusyBox for tiny images.
:::

::: check
?? Which statement is true: Linux contains Unix source code, or Linux is a Unix-like kernel written from scratch?
Linux was written from scratch by Linus Torvalds starting in 1991. It follows Unix behaviour and the POSIX interface but does not contain AT&T Unix code.

?? Your `sed -i 's/a/b/' file` works on a laptop but fails on a server, or the reverse. Why?
macOS ships BSD `sed`, which requires a backup suffix after `-i` (`sed -i '' ...`), while Linux ships GNU `sed`, where `-i` takes no argument. Many other tool options differ in the same way.

?? Name three things that define a Linux distribution.
Any of: the C library (glibc or musl), the init system, the package manager and format, the release and support policy, the default configuration and included software. The kernel is shared and is not what differs.
:::

::: resources
- Video: [UNIX Special: Profs Kernighan & Brailsford (Computerphile)](https://www.youtube.com/watch?v=vT_J6xc-Az0) · first-hand Unix history from Brian Kernighan
- Video: [The Origins of Linux, Linus Torvalds (Computer History Museum)](https://www.youtube.com/watch?v=WVTWCPoUt8w) · Linus on how and why Linux started
- Video: [Why so many distros? The Weird History of Linux (Fireship)](https://www.youtube.com/watch?v=ShcR4Zfc6Dw) · 8 minutes on distributions and forks
- Article: [The UNIX Time-Sharing System (Ritchie and Thompson, 1974)](https://dl.acm.org/doi/10.1145/361011.361061) · the original paper; short and very readable
- Article: [Unix history timeline (Éric Lévénez)](https://www.levenez.com/unix/) · the family tree of Unix and Unix-like systems
- Blog: [Julia Evans](https://jvns.ca/) · friendly posts and zines on Linux, tools and how systems work
- Docs: [POSIX.1-2017 (The Open Group)](https://pubs.opengroup.org/onlinepubs/9699919799/) · the specification; look up any utility or function here
:::

## From power button to login

The first group covered what a running system looks like. This one follows the machine through time: how it starts from nothing, how the hardware gets the kernel's attention, what a kernel is as a piece of software you can inspect, and how to set up a Linux machine of your own to practise on.

The boot topic and the interrupts topic are two halves of one story. Booting is a chain of handovers, each stage loading the next. Once the kernel is running it stays in control by reacting to events, and interrupts are the events. Read them together and you have the whole life of a kernel.

[[fig:osintro_boot]]

### The boot process: firmware, UEFI, bootloader, kernel and init

::: plain
Think of starting a theatre show from an empty, dark building. A caretaker with one tiny key (the firmware) checks that the lights and stage work and finds the stage manager. The stage manager (the bootloader) finds the script and the director (the kernel) and puts the director on stage. The director then calls in the crew (init and the services), and only when everything is ready do the doors open to the audience (the login prompt). Nobody in the chain is clever, but each one knows exactly how to wake up the next.
:::

**Stage 1: firmware.** When power arrives, the CPU starts executing code from a fixed address where a chip on the motherboard holds the **firmware**. Its first job is the power-on self-test (POST): check memory, find devices. Then it must find something to boot. Two generations exist.

- **BIOS** (legacy): reads the first 512 bytes of the chosen disk, the **master boot record** (MBR), which holds a tiny loader and a partition table. This is limited to disks of 2 TB and four primary partitions, and it is very old.
- **UEFI** (Unified Extensible Firmware Interface), the modern standard: understands file systems. It reads the **GPT** partition table, finds the **EFI System Partition** (ESP, a small FAT32 partition) and runs a named program from it, a file with an `.efi` extension. Boot entries are stored in the machine's non-volatile memory and managed with `efibootmgr` on Linux. UEFI also supports **Secure Boot**, which refuses to run unsigned bootloaders and kernels; Linux distributions cope with it through a small signed program called **shim**.

Apple-silicon Macs use neither: they have Apple's own boot chain (a boot ROM, then the iBoot loader) that starts the macOS kernel. Arm servers and Arm VMs normally use UEFI, like x86.

**Stage 2: the bootloader.** Its job is to find the kernel image and load it into memory with the right arguments. On Linux this is usually **GRUB 2**, which can read many file systems, show a menu, and pass a **kernel command line**. Other options: `systemd-boot` (UEFI only, simple) and, on cloud images, often GRUB too. On Debian and Ubuntu `update-grub` writes the configuration file `/boot/grub/grub.cfg`; on Red Hat systems `grub2-mkconfig` does.

**Stage 3: the kernel.** The bootloader places two or three things in RAM: the kernel image (`vmlinuz`, compressed), optionally an **initramfs**, and the command line, then jumps to the kernel. The kernel decompresses itself, detects CPUs and memory, sets up page tables and interrupt handling, starts the scheduler and initialises drivers. It then mounts a root file system and starts the first user program. You can read this log yourself.

**What the log looks like.** The Linux VM behind Docker on the author's Mac boots through UEFI on Arm. With `docker run --privileged` a container can read that VM's kernel log (`dmesg`). Selected real lines:

```text
[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x610f0000]
[    0.000000] Linux version 6.8.0-117-generic (buildd@bos03-arm64-024) ...
[    0.000000] KASLR enabled
[    0.000000] efi: EFI v2.7 by EDK II
[    0.000000] secureboot: Secure boot disabled
[    0.000000] ACPI: RSDP 0x00000001EFB9F018 000024 (v02 APPLE )
[    0.000000] Kernel command line: BOOT_IMAGE=/vmlinuz-6.8.0-117-generic root=PARTUUID=b42f7b28-... ro console=tty1 console=ttyAMA0
[    0.000000] Memory: 6008296K/6291456K available (23552K kernel code, 5208K rwdata, 16448K rodata, ...)
[    0.000000] GICv3: 988 SPIs implemented
[    0.000000] arch_timer: cp15 timer(s) running at 24.00MHz (virt).
[    0.074273] EXT4-fs (vda1): mounted filesystem ... ro with ordered data mode. Quota mode: none.
[    0.074288] VFS: Mounted root (ext4 filesystem) readonly on device 253:1.
[    0.081882] Run /sbin/init as init process
[    0.136538] systemd[1]: systemd 255.4-1ubuntu8.15 running in system mode ...
[    0.137353] systemd[1]: Hostname set to <colima>.
[    0.218908] systemd[1]: Queued start job for default target graphical.target.
```

Read down the list: firmware handing over (`efi:`), the command line the bootloader passed, memory and interrupt controller set-up, the root file system mounted read-only, and then `Run /sbin/init as init process` at 0.08 seconds. The `ro` in the command line is why root is first mounted read-only; init remounts it read-write later. The hostname `colima` is the VM's name: this is the VM that Colima created for Docker.

**The initramfs.** In a normal installation there is a fourth step between kernel and init. The root file system may sit on a device whose driver is a module (NVMe, RAID, LVM, encrypted disk, network storage), yet the kernel needs that driver to read the module. The way out is the **initramfs**, a small compressed archive unpacked into RAM and used as a temporary root. Its program `/init` loads the needed drivers, unlocks and assembles the real root, **switches to it**, and executes the real init. Tools: `lsinitramfs` (Debian, Ubuntu) and `lsinitrd` (Red Hat) list the contents, and `update-initramfs` or `dracut` rebuild it. This particular VM has no initramfs at all: its kernel log goes straight from mounting the disk to `Run /sbin/init`, and `/boot` holds `vmlinuz-6.8.0-117-generic` but no `initrd` file. The drivers it needs must therefore be built into the kernel image. So do not be surprised if a minimal cloud image skips the step. (I did not run `lsinitramfs` here because there was no initramfs to inspect.)

**Stage 4: init, process number 1.** The first user-space program the kernel starts gets **process ID 1**. It is the ancestor of every other process and the service manager for the machine. Its jobs: start the system services in the right order, adopt **orphans** (processes whose parent has died) and **reap** them so that they do not stay as zombies, and keep running until shutdown. If PID 1 dies, the kernel panics. On nearly every mainstream Linux distribution today, PID 1 is **systemd**:

```bash
ps -p 1 -o pid,comm,args
ls -l /sbin/init
systemctl get-default
systemd-analyze
```

In the Linux VM these gave:

```text
    PID COMMAND         COMMAND
      1 systemd         /sbin/init
lrwxrwxrwx 1 root root 22 Mar 24  2026 /sbin/init -> ../lib/systemd/systemd
graphical.target
Startup finished in 108ms (kernel) + 4.719s (userspace) = 4.828s
graphical.target reached after 4.028s in userspace.
```

`/sbin/init` is a symlink to systemd. The kernel took 108 ms and user space 4.7 seconds. `systemd-analyze blame` shows the slowest units; here the slowest was `systemd-networkd-wait-online.service` at 2.0 s. A **target** is a group of units that defines a system state, for example `multi-user.target` (text mode, networking) or `graphical.target`, the default here.

**The same question on a Mac and in a container.** On the author's Mac:

```text
$ ps -p 1 -o pid,comm
  PID COMM
    1 /sbin/launchd
```

macOS's PID 1 is `launchd`, Apple's equivalent of systemd. Now the surprise. In a Docker container, PID 1 is whatever command you started. In the checks for this guide it was `sh -c ...`. A container does not boot: it starts one process inside an already-running kernel, so there is no firmware, bootloader or kernel start, and your command takes the role of init. This matters in practice, because PID 1 is expected to reap zombies and handle signals; containers solve that with a tiny init such as `tini` (the containers section returns to it).

**When boot goes wrong.** Decide which stage failed. No firmware screen: hardware or firmware. "No bootable device": the firmware cannot find the ESP or the boot entry. A GRUB prompt: the bootloader cannot find its configuration or kernel. "Kernel panic - unable to mount root fs": the command line's `root=` is wrong or the initramfs lacks a driver. Hangs after the kernel: a service is blocked. Most distributions offer a **rescue target** from the GRUB menu (add `systemd.unit=rescue.target` to the kernel line) for your own machine.

> **Pitfall:** Editing `/etc/fstab` wrongly (a typo in a mount line) can stop a boot in emergency mode, because systemd waits for a mount that never arrives. Use `mount -a` to test changes before rebooting, and `nofail` for optional disks.

> **Tip:** `journalctl -b` shows the log of the current boot, `journalctl -b -1` the previous one (when the journal is persistent). `dmesg` shows just the kernel ring buffer.

::: deeper
**BIOS versus UEFI in detail.** BIOS runs in 16-bit real mode and must squeeze its loader into the 446 bytes of boot code in the MBR (the rest holds the partition table and the signature `0x55AA`). UEFI runs in the CPU's native 64-bit mode, offers a standard API and driver model to boot programs, and stores its settings in variables exposed by Linux through `/sys/firmware/efi/efivars`. In the Linux VM `ls /sys/firmware/efi` listed `efivars`, `fw_platform_size`, `mok-variables` and `systab`, and `lsblk` showed a 99 MB partition `vda15` of type `vfat` mounted at `/boot/efi`: that is the ESP, and the firmware reads it from a GPT disk. Secure Boot keys (the database of allowed signers) live in firmware variables, and the `mok-variables` entry belongs to shim's machine-owner keys.

**ARM and the hardware description.** A PC boot finds its hardware through ACPI tables and PCI scanning. Many Arm boards pass a **device tree**, a data structure naming every device and address, because the hardware cannot be probed. The VM above used ACPI (the log lists `ACPI: RSDP`, `XSDT`...) and also exposes `/sys/firmware/devicetree`. Embedded systems often boot with U-Boot instead of GRUB.

**KASLR.** The line `KASLR enabled` means the kernel randomises where it is loaded, so that attackers cannot rely on fixed kernel addresses; it is also why `/proc/kallsyms` shows zeros to non-privileged readers (the check for this guide printed addresses of `0000000000000000` there, and `kptr_restrict` was 1).

**Kernel parameters.** Useful ones: `root=` (the root device), `ro` or `rw`, `console=` (where to print; `ttyAMA0` is the Arm serial console seen above), `quiet`, `init=` (choose a different first program), `systemd.unit=` (choose the boot target), `nokaslr` and `mem=`. The full list is in the kernel's `Documentation/admin-guide/kernel-parameters.txt`. `cat /proc/cmdline` shows what your running kernel got. Note that anyone with physical access who can edit the command line can get a root shell on an unencrypted machine, which is why bootloader passwords and disk encryption exist.

**Cloud images.** A virtual machine in the cloud boots through a virtual firmware (UEFI or BIOS), then runs **cloud-init**, a service that reads instance metadata (hostname, SSH keys, user data scripts) on first boot. In the VM here, `systemd-analyze blame` lists `cloud-final.service`, the last stage of that process. Fast boot matters in autoscaling: a machine image with fewer services or Firecracker-style microVMs boots in well under a second.

**Shutdown.** `systemctl poweroff` asks systemd to stop units in reverse dependency order, unmount file systems cleanly, then call the kernel's power-off. PID 1 ignores signals that it has no handler for, so `kill -9 1` from user space does nothing; this is a kernel safeguard.

> **Interview:** "Describe what happens from pressing the power button to a login prompt on Linux." Firmware runs POST and finds a boot device. With UEFI it loads the bootloader (GRUB or systemd-boot) from the EFI System Partition. The bootloader loads the kernel and usually an initramfs into RAM and passes the command line. The kernel initialises CPUs, memory, interrupts and drivers, mounts the initramfs, which loads drivers and mounts the real root file system. The kernel then starts PID 1 (systemd), which starts services up to the default target, including the login service (getty, SSH, a display manager).

> **Interview:** "What is PID 1 and what happens if it exits?" It is the first user process, started by the kernel, the parent of all orphaned processes and the service manager. If it exits, the kernel panics. It also reaps zombies. In containers your main process is PID 1 and must do the same reaping and signal handling, or use a small init.

> **Interview:** "BIOS versus UEFI?" BIOS is the legacy 16-bit firmware that loads 512 bytes from the MBR and supports small disks. UEFI is the modern one: it reads FAT32 from a GPT disk, runs `.efi` programs, supports large disks, Secure Boot and a boot manager with named entries.
:::

::: check
?? Put these in order: kernel, firmware, init, bootloader.
Firmware, bootloader, kernel, init (with an initramfs step between the kernel and init on many systems).

?? Why does Linux often need an initramfs?
The kernel may need a driver (NVMe, RAID, LVM, encryption, network) before it can read the real root file system, and that driver may be a module on that file system. The initramfs is a small root in RAM holding what is needed to find and mount the real root.

?? Why is PID 1 special, and what is PID 1 inside a Docker container?
It is the ancestor and reaper of all processes, and the kernel protects it and panics if it dies. In a container there is no boot; PID 1 is simply the command the container starts.
:::

::: resources
- Video: [How Does Linux Boot Process Work? (ByteByteGo)](https://www.youtube.com/watch?v=XpFsMB6FoOs) · a five-minute animated overview of the sequence
- Video: [How Computers BOOT: From Startup to Viruses (Dave's Garage)](https://www.youtube.com/watch?v=rmgla4yeCXw) · BIOS, UEFI, boot sectors and why boot malware exists
- Video: [BIOS and UEFI As Fast As Possible (Techquickie)](https://www.youtube.com/watch?v=zIYkol851dU) · the difference in five minutes
- Article: [Arch boot process (Arch Wiki)](https://wiki.archlinux.org/title/Arch_boot_process) · concise and accurate for every Linux distribution, including firmware, bootloaders and the kernel
- Docs: [bootup(7): System bootup process (man7.org)](https://man7.org/linux/man-pages/man7/bootup.7.html) · the systemd view of what happens after the kernel
- Docs: [Kernel documentation: ramfs, rootfs and initramfs](https://docs.kernel.org/filesystems/ramfs-rootfs-initramfs.html) · how the initial root works, from the kernel side
- Docs: [GNU GRUB manual](https://www.gnu.org/software/grub/manual/grub/grub.html) · reference for the most common Linux bootloader
:::

### Interrupts, exceptions and traps: how the CPU hands control to the kernel

::: plain
You are cooking and the phone rings. You stop stirring, note where you were, answer the call, deal with it briefly, and go back to the pot exactly where you left off. That is an **interrupt**: an event from outside that demands attention now. A **trap or exception** is the same mechanism triggered from within: you burn your finger and must stop to deal with it, or you deliberately press the "call the waiter" button. In all cases, the CPU stops what it is doing, saves its place, and jumps to code that the kernel registered in advance for that event.
:::

**Three kinds of event, one mechanism.**

| Kind | Caused by | Timing | Examples |
|---|---|---|---|
| **Interrupt** (hardware) | A device outside the CPU | Asynchronous: any time between instructions | Timer tick, network packet arrived, disk read finished, key pressed |
| **Exception** (fault) | The running instruction itself going wrong | Synchronous | Page fault, illegal instruction, divide by zero on some CPUs, protection violation |
| **Trap** (software) | A deliberate instruction | Synchronous | System call (`syscall`, `svc`), breakpoint for a debugger |

Some books use "trap" for any synchronous event and "interrupt" only for asynchronous ones; Intel's manual calls the family "interrupts and exceptions". The exact names matter less than the split between *asynchronous from outside* and *synchronous from the running code*.

**What the CPU does.** Each event has a number, the **vector**. The kernel fills a table at boot that maps each vector to a handler: on x86 the **Interrupt Descriptor Table** (IDT, 256 entries), on Arm the **exception vector table**. When an event arrives, the hardware does the following without any help from software:

1. Finish (or abandon, for a fault) the current instruction.
2. Switch to kernel mode and to a kernel stack.
3. Save the old program counter and state so the interrupted code can resume.
4. Look up the vector and jump to the handler.

The handler runs, then executes a return instruction (`iret` on x86, `eret` on Arm), which restores the saved state and continues the interrupted program as if nothing happened. The interrupted program never notices, except that time passed.

**Who sends interrupts.** Devices do not call the CPU directly; they signal an **interrupt controller**, which decides which CPU core handles it and in what priority: the **APIC** on x86 and the **GIC** (generic interrupt controller) on Arm. The Linux VM on this Mac uses GICv3, and its kernel log says `GICv3: 988 SPIs implemented`. You can watch interrupts arrive:

```bash
cat /proc/interrupts
```

An unprivileged container hides it (the author's run printed zero lines), so the real output below came from a `--privileged` container on the Linux VM:

```text
           CPU0       CPU1       CPU2       CPU3       
 10:      49515      53262      51413      52518     GICv3  27 Level     arch_timer
 13:          0          0          0          0 ARMH0061:00   6 Edge      ACPI:Event
 30:       9331          0          0          0       MSI 98305 Edge      virtio2-req.0
 32:      10816          0          0          0       MSI 114689 Edge      virtio3-req.0
```

Each row is one interrupt source and each column one CPU. The biggest counters belong to `arch_timer` (the clock, interrupting every core thousands of times), and the `virtio...-req` rows are the virtual disks and network of the VM. On your own Linux box, run it twice a few seconds apart, start a download, and see the network card's row move. `/proc/stat` also has an `intr` line with the total and per-source counts, and `vmstat 1` shows the rate in its `in` column. In an idle container in the VM, `vmstat 1 2` printed `in` 146 for the first line (an average since boot) and then 314 interrupts per second, with `cs` (context switches) 0 and then 524: even an idle machine handles hundreds of events each second.

**Two halves.** An interrupt handler runs with other interrupts partly blocked and with the interrupted program frozen, so it must be quick. Linux therefore splits the work:

- The **top half** (hard interrupt handler) does the minimum: acknowledge the device, copy the urgent data, and schedule the rest.
- The **bottom half** does the slower work later, with interrupts enabled again: **softirqs**, **tasklets** (built on softirqs) and **workqueues**, which run in a kernel thread and may sleep. A network card, for example, triggers a hard interrupt that schedules the `NET_RX` softirq to process packets.

`/proc/softirqs` counts the bottom halves per CPU. Real lines from the VM:

```text
                    CPU0       CPU1       CPU2       CPU3
          TIMER:       4989       4648       4159       6059
         NET_RX:       2763        106         75         56
          BLOCK:      19310          0          0          0
          SCHED:      11431       9469       7044       7423
            RCU:      12164      12960      12084      11704
```

`TIMER` and `SCHED` are the tick and scheduler work; `BLOCK` is disk completion (all handled by CPU0 here); `NET_RX` is packet receive.

**The timer tick.** The most important interrupt comes from a hardware timer programmed by the kernel, and it is how the kernel takes the CPU back from a program that never gives it up. On each tick the kernel updates the clock and accounting and asks the scheduler whether the running task has used its slice (then it switches). The rate is the kernel option `CONFIG_HZ`; in the Ubuntu kernel of the VM it is 1000, so one tick a millisecond (read from `/boot/config-6.8.0-117-generic`). Idle CPUs stop the tick to save power ("tickless", `NO_HZ`), and precise timers (`nanosleep`, timeouts) use separate high-resolution timers.

You can request a timer interrupt yourself and see it arrive as a signal. This program asks for one every 10 ms using `setitimer` and counts 100 of them in a busy loop (`clang -Wall -o tick tick.c`):

```c
#include <stdio.h>
#include <signal.h>
#include <sys/time.h>
#include <unistd.h>

static volatile sig_atomic_t ticks = 0;
static void on_tick(int sig) { (void)sig; ticks++; }

int main(void) {
    struct sigaction sa = {0};
    sa.sa_handler = on_tick;
    sigaction(SIGALRM, &sa, NULL);
    /* ask the kernel for a timer interrupt every 10 ms, delivered to us as SIGALRM */
    struct itimerval it = { {0, 10000}, {0, 10000} };
    setitimer(ITIMER_REAL, &it, NULL);
    while (ticks < 100) { /* busy loop: the CPU is ours, until an interrupt arrives */ }
    printf("received %d timer signals\n", (int)ticks);
    return 0;
}
```

It printed `received 100 timer signals` after about one second. The loop never calls anything; the handler still ran 100 times, because the kernel interrupted the program, ran its own code and resumed it. A **signal** is exactly the software echo of a hardware interrupt: an asynchronous event delivered to a user program, with a handler the program registered. The program above and the fault example in the previous topic (the `SIGSEGV` one) are the two main sources of signals: timers and faults.

**Exceptions, in particular the page fault.** The most common exception is the **page fault**: the program touched a virtual address with no valid mapping to RAM right now. The handler decides what to do. If the page is simply not loaded yet (first touch of allocated memory, a memory-mapped file, a page swapped out), the kernel fixes it, and the instruction **re-executes** successfully; the program never knows. This is a **minor** or **major** fault depending on whether disk I/O was needed. If the address is invalid, the kernel sends `SIGSEGV`. This is how virtual memory, lazy allocation and `mmap` work at all, and the memory section builds on it.

> **Pitfall:** Confusing a segfault with a crash in the CPU. A segmentation fault is the kernel's policy decision after an exception: the CPU only reported "bad access" and the kernel chose to kill the process. The same exception, for a valid address, is quietly repaired thousands of times a second.

> **Tip:** Use `vmstat 1` on a slow Linux machine. The `in` (interrupts per second) and `cs` (context switches per second) columns, together with `us`, `sy` and `id`, tell you in seconds whether the kernel is the busy part.

::: deeper
**Why handlers cannot sleep.** A hard interrupt handler runs on behalf of no process; there is nothing to put to sleep and nowhere to resume. It must not block, wait for a lock that a sleeping task holds, or allocate memory in ways that may sleep. That rule is why the work is split into halves, and why a bottom half in a workqueue, which runs in process context, may sleep. It is also a favourite kernel interview question.

**Interrupts versus polling.** An interrupt costs a few microseconds per event. At very high event rates (millions of packets per second) the CPU could spend all its time taking interrupts, so-called **interrupt livelock**. Linux networking answers with **NAPI**: the first packet triggers an interrupt, the driver then switches that queue to polling until it is drained, and only then re-enables interrupts. Network cards also offer **interrupt coalescing** (one interrupt for several packets). For extreme speed, user-space polling stacks (DPDK, or `io_uring` polling) skip interrupts altogether. Polling is better under heavy load; interrupts are better when events are rare.

**Affinity and balancing.** Which CPU handles an interrupt can be set per source in `/proc/irq/<n>/smp_affinity`, and the `irqbalance` daemon spreads them. Pinning the network card's queues to the cores that run the application improves cache behaviour. Modern cards use **MSI-X**, many message-signalled interrupts per device, one per queue; the `MSI` rows above are that.

**Nested and non-maskable.** The kernel can disable interrupts briefly (on one CPU) to protect a critical section, which is one reason spin locks exist. A **non-maskable interrupt** (NMI) cannot be disabled and reports serious hardware errors or feeds the watchdog and profilers (`perf` uses it on some systems).

**Exceptions inside the kernel.** A bad pointer in a driver triggers the same machinery, but the kernel has nowhere safe to go. The result is an **oops**, a kernel error report in `dmesg`, and if serious, a **panic**. The exception table lets a few functions such as `copy_from_user` recover from a fault on a bad user pointer and return `-EFAULT` instead.

**Virtualisation.** In a VM, a hypervisor (EL2 on Arm) sees hardware events first and injects virtual interrupts into the guest. This is why the VM above shows virtio devices and a GIC, and why timers and I/O inside VMs have a little extra latency.

> **Interview:** "Interrupt versus exception versus trap?" An interrupt is an asynchronous signal from a device (timer, network, disk). An exception is a synchronous event caused by the current instruction (page fault, illegal instruction). A trap is a deliberate synchronous transfer, such as a system call or a breakpoint. All use the same vector-table mechanism: save state, enter kernel mode, run the registered handler, return.

> **Interview:** "What happens on a page fault?" The CPU raises an exception, the kernel's handler examines the faulting address. If the address belongs to a valid mapping but the page is not present (first touch, swapped out, file-backed), the kernel allocates or reads the page, updates the page table and restarts the instruction. If the address is invalid or the access is forbidden, the kernel sends `SIGSEGV`.

> **Interview:** "Why do interrupt handlers have a top half and a bottom half?" Hard interrupts run with interrupts masked and no process context, so they must be very short. The top half acknowledges the hardware and defers the rest to a bottom half (softirq, tasklet or workqueue) that runs later with interrupts enabled, and, in a workqueue, may sleep.
:::

::: check
?? What is the difference between an interrupt and a system call?
An interrupt is asynchronous and comes from hardware (a timer, a device). A system call is synchronous and started by the program with a special instruction. Both transfer control to the kernel through a vector, using the same save, handle, return steps.

?? Why does the kernel need a timer interrupt?
It guarantees the kernel regains control of the CPU even if a program never calls the kernel. On each tick the scheduler can decide to preempt the running task, and the kernel updates time and accounting.

?? A process gets `SIGSEGV`. Was that a hardware or a software decision?
Both. The hardware raised a page-fault exception for an invalid access; the kernel's fault handler decided the access was illegal and delivered the signal `SIGSEGV`, whose default action kills the process.
:::

::: resources
- Video: [Understanding Linux Interrupt Subsystem (Linux Foundation)](https://www.youtube.com/watch?v=LOCsN3V1ECE) · a 41-minute talk that goes from hardware lines to Linux handlers
- Video: [Interrupts Explained (HeapSmith)](https://www.youtube.com/watch?v=TBppDW-bRnM) · a ten-minute introduction to the concept
- Article: [Linux generic IRQ handling (kernel.org)](https://docs.kernel.org/core-api/genericirq.html) · how the kernel abstracts interrupt controllers
- Book: [Linux Device Drivers, 3rd edition (LWN copy)](https://lwn.net/Kernel/LDD3/) · free; chapter 10 is on interrupt handling
- Docs: [signal(7) man page](https://man7.org/linux/man-pages/man7/signal.7.html) · how signals relate to hardware events, and the list of standard signals
- Docs: [setitimer(2)](https://man7.org/linux/man-pages/man2/setitimer.2.html) · the timer call used in the example, with its three timer types
- Book: [OSTEP: Limited Direct Execution](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-mechanisms.pdf) · free chapter covering traps, timer interrupts and context switches
:::

### The Linux kernel: source tree, modules, versions and how to read it

::: plain
The Linux kernel is a very large open-source program that thousands of people from hundreds of companies improve together, in public, with a new release roughly every two to three months. You do not have to understand all of it (nobody does), but you should know how to read its version number, how to see what is loaded into it, and how to look up any feature in its source. Think of it as a huge public library: you only need to learn how the catalogue works.
:::

**Read the version.** Ask any Linux machine:

```bash
uname -r
cat /proc/version
```

In the VM: `6.8.0-117-generic`, and `/proc/version` adds the builder and compiler: `Linux version 6.8.0-117-generic (buildd@bos03-arm64-024) (aarch64-linux-gnu-gcc-13 (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0, GNU ld (GNU Binutils for Ubuntu) 2.42) #117-Ubuntu SMP PREEMPT_DYNAMIC Thu May  7 17:26:37 UTC 2026`. Taking that apart:

- `6.8.0` is the **upstream version**: major 6, minor 8, patch 0 (the source's top `Makefile` for tag v6.8 has `VERSION = 6`, `PATCHLEVEL = 8`, `SUBLEVEL = 0`). The major number increases when Linus Torvalds feels the minor number has grown too large, not because of a big change.
- `-117-generic` is Ubuntu's own build number and flavour. Ubuntu starts from the upstream tree, applies its patches and configuration, so "6.8" from Ubuntu is not byte-identical to "6.8" from kernel.org.
- `SMP PREEMPT_DYNAMIC` means multi-processor support and a preemption model that can be chosen at boot.
- The `uname -m` value is `aarch64`: a 64-bit Arm kernel.

**The release process.** Linus Torvalds publishes **mainline** releases roughly every nine to ten weeks: a two-week merge window where new features go in, followed by weekly release candidates (`-rc1`, `-rc2`...) that only take fixes. After a release, **stable** branches take fixes for a while, and a few versions each year are chosen as **longterm** (LTS) and maintained for years. Distributions pick a base and maintain their own kernels from it. The authoritative list is https://www.kernel.org/ (and its `releases.json` feed). At the time of writing (checked on 1 January 2027) it listed mainline **7.4**, a stable **7.3** branch, and longterm branches **6.18, 6.12, 6.6 and 6.1**, with 5.15 and 5.10 marked end of life. Versions move quickly, so check the page before you state a number in a document or an interview. Your own machines will typically run the kernel that the distribution chose: Ubuntu 24.04 ships 6.8 (as above), and "hardware enablement" kernels are newer.

**The source tree.** The kernel is one large repository. Listing the top directory of tag v6.8 gives:

```text
COPYING CREDITS Documentation Kbuild Kconfig LICENSES MAINTAINERS Makefile README
arch block certs crypto drivers fs include init io_uring ipc kernel lib mm net rust
samples scripts security sound tools usr virt
```

| Directory | What is in it |
|---|---|
| `arch/` | Code for each CPU family: `arm64`, `x86`, `riscv`... including the syscall entry and boot code |
| `kernel/` | The core: scheduler (`kernel/sched`), signals, time, `fork`, `exit` |
| `mm/` | Memory management: page allocator, `mmap`, swapping, the OOM killer |
| `fs/` | The VFS layer and every file system (`ext4`, `xfs`, `btrfs`), plus `read_write.c` |
| `net/` | The network stack: sockets, IPv4/IPv6, TCP, netfilter |
| `drivers/` | Device drivers: by far the largest part |
| `block/`, `io_uring/` | Block layer and the `io_uring` interface |
| `include/` | Headers, including the system-call numbers in `include/uapi/` |
| `security/`, `crypto/` | Security modules (SELinux, AppArmor) and the crypto library |
| `Documentation/` | Official docs: the best starting point |
| `tools/`, `samples/`, `rust/` | User-space tools (`perf`, BPF), examples, and Rust support (added in 6.1) |

**Modules.** A kernel can include a feature in three ways: built into the image, built as a **loadable module** (a `.ko` file loaded on demand), or left out. The build configuration, `CONFIG_...` options, decides. On Debian and Ubuntu the configuration of the running kernel is in `/boot/config-$(uname -r)`. In the VM:

```text
CONFIG_64BIT=y
CONFIG_MODULES=y
CONFIG_NR_CPUS=512
CONFIG_HZ=1000
CONFIG_EFI=y
CONFIG_PREEMPT_DYNAMIC=y
```

To see and examine loaded modules:

```bash
lsmod                        # name, size, and which modules use it
modinfo nf_conntrack_netlink # description, licence, file, parameters
```

`lsmod` in the VM started with `nf_conntrack_netlink`, `udp_diag`, `tcp_diag` and `inet_diag`, 68 modules in all. `modinfo` reported the file `/lib/modules/6.8.0-117-generic/kernel/net/netfilter/nf_conntrack_netlink.ko.zst`, the licence `GPL`, and the description "List and change connection tracking table". Loading and unloading need root: `sudo modprobe <name>` resolves dependencies and loads, `sudo modprobe -r <name>` removes, and `/etc/modprobe.d/` holds options. (I did not load or unload modules here: changing a kernel is the reader's decision on their own machine.) Module files live under `/lib/modules/<version>/`, and the kernel asks user space (`udev`, `modprobe`) to load them when hardware appears.

**Interfaces to look inside a running kernel.** `/proc` (processes, `meminfo`, `interrupts`, `cmdline`, `modules`), `/sys` (devices and kernel objects, and the firmware view seen in the boot topic), `dmesg` (the kernel ring buffer), `sysctl` (tunables under `/proc/sys`, e.g. `sysctl vm.swappiness`), and `/boot/config-*`. These are not real files on disk; the kernel generates them when you read them.

**A first read of kernel code.** Choose a function you already know, `write`, and find it. The system-call number table is `include/uapi/asm-generic/unistd.h`, where `#define __NR_write 64` appears. The implementation is in `fs/read_write.c` under `SYSCALL_DEFINE3(write, ...)`, which calls `ksys_write`, which calls `vfs_write`. You saw the code in the system-calls topic. A workflow for any question of the form "where does Linux do X":

1. Search by a distinctive word: `git grep -n "SYSCALL_DEFINE3(write"` in a clone, or type it into **Elixir** (elixir.bootlin.com), a browsable, cross-referenced index of every kernel version.
2. Read the comments and the matching documentation in `Documentation/`.
3. Follow calls downwards with Elixir's cross-references (each identifier is a link).
4. Check `MAINTAINERS` to see who owns a file, and read the history with `git log -p -- <file>`.

> **Pitfall:** Quoting a kernel feature without the version. Behaviour, defaults and options change between releases (`cgroup v2`, `io_uring` features, scheduler: EEVDF replaced CFS in 6.6). Say "since 6.x" only after checking the release notes, for example on kernelnewbies.org.

> **Tip:** Clone the source once (`git clone --depth 1 https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git` is a large download, so only if you want it) or just use Elixir in the browser. Reading 20 lines of the real code beats a page of paraphrase.

::: deeper
**Kernel configuration and build.** `make menuconfig` edits the `.config` file of options. `make -j$(nproc)` builds the image and `make modules_install install` installs it; distributions automate this and ship the result as packages. Building a kernel needs `gcc` or `clang`, `make`, headers and a few libraries, and a Linux machine; it cannot be done on macOS, and it was not done for this guide.

**Out-of-tree and vendor kernels.** A module built outside the tree must match the exact kernel version, because the kernel's internal interface is **not** stable (unlike the system-call interface for programs). That is why proprietary GPU drivers are rebuilt by DKMS on each kernel update, and why a module from one distribution rarely loads on another kernel. Kernel modules also "taint" the kernel when they carry a non-GPL licence (`cat /proc/sys/kernel/tainted`).

**Rust in the kernel.** Basic Rust support arrived in Linux 6.1, and new drivers can now be written in Rust for memory safety; the C code remains the great majority. A talk by Greg Kroah-Hartman in the resources explains the motivation.

**eBPF.** eBPF lets you load small verified programs into the kernel at run time, to trace functions, filter packets or enforce policy, without a module. `bpftrace`, Cilium and much of modern observability are built on it. It is introduced in the performance section.

**How a patch is born.** Developers send patches by email to mailing lists, maintainers of each subsystem collect them in trees, and Linus Torvalds pulls from the maintainers during the merge window. `scripts/get_maintainer.pl` tells you whom to send to. The process is very different from a pull-request workflow, and it scales to thousands of contributors per release.

**LTS choices for data platforms.** Production Kafka, Spark and database clusters should follow the vendor's supported kernel (for example the RHEL kernel, or Ubuntu's `linux-generic` for a given LTS). For the best I/O stack and cgroup v2 support, very old kernels (3.x and 4.x) are a problem for modern container runtimes; the containers section returns to the minimum versions.

> **Interview:** "What does `uname -r` tell you?" The running kernel release: upstream version (major.minor.patch), and the distribution's suffix (its build number and flavour). It is what matters for features and bugs, so it is the first thing to collect in a bug report, together with the distribution version.

> **Interview:** "What is a kernel module and how do you load one?" A piece of kernel code (a driver, file system or network feature) compiled as a `.ko` object that can be loaded into a running kernel without rebooting. `lsmod` lists them, `modinfo` describes one, `modprobe` loads it with its dependencies (as root), and `modprobe -r` removes it. It runs in kernel mode, so a bug in it can crash the machine.

> **Interview:** "How do you find out which kernel features are enabled?" Read the build configuration at `/boot/config-$(uname -r)` or `/proc/config.gz` if present, and check `/proc` and `/sys` or `sysctl -a` for run-time settings.
:::

::: check
?? Break down `6.8.0-117-generic`.
`6.8.0` is the upstream kernel version (major 6, minor 8, patch 0). `-117` is the distribution's build number and `generic` its kernel flavour (Ubuntu's general-purpose build).

?? What is the difference between built-in code and a loadable module?
Built-in code is part of the kernel image and always loaded. A module is a separate `.ko` file loaded and unloaded at run time. Both run in kernel mode with the same privileges.

?? Where in the source tree would you look for the implementation of `mmap`, a file system such as `ext4`, and the TCP stack?
`mm/` for memory mapping (for example `mm/mmap.c`), `fs/ext4/` for the ext4 file system (for example `fs/ext4/inode.c`), and `net/ipv4/` for TCP (for example `net/ipv4/tcp_input.c`).
:::

::: resources
- Video: [How Linux is built with Greg Kroah-Hartman (The Pragmatic Engineer)](https://www.youtube.com/watch?v=7agB1vOl-wg) · the kernel development model from a stable-kernel maintainer
- Video: [Linux Kernel Development (Greg Kroah-Hartman)](https://www.youtube.com/watch?v=mmu0pkSI5sw) · how releases, trees and stable branches work
- Video: [Let's read the Linux kernel source code](https://www.youtube.com/watch?v=C43VxGZ_ugU) · a long, practical walkthrough of reading real kernel code
- Article: [The Linux kernel documentation](https://docs.kernel.org/) · official, searchable; start with the "Linux Kernel Development Process" and "Core API" sections
- Article: [Linux Kernel Newbies: Linux changes by version](https://kernelnewbies.org/LinuxVersions) · readable summaries of what each release added
- Repo: [Elixir cross-referencer for the Linux source](https://elixir.bootlin.com/linux/latest/source) · browse any kernel version with links between definitions and uses
- Docs: [kernel.org releases](https://www.kernel.org/category/releases.html) · the current mainline, stable and longterm versions
:::

### Setting up a practice lab: Linux VM, Docker, Lima and a cloud shell

::: plain
To learn to swim you need a pool of your own, somewhere you can splash, make mistakes and even sink without anyone minding. For operating systems that pool is a Linux machine you are free to break. You are on a Mac, so the trick is to run Linux alongside macOS in a **virtual machine** (a computer simulated in software), or in a lightweight **container** that borrows that VM's kernel. Any of these gives you a real Linux shell in minutes, and a way to undo your mistakes.
:::

**First, understand what runs where.** macOS and Linux are different operating systems with different kernels. Commands that only read a file or print something often work on both, but anything that talks to the kernel differs. The table shows what you can do without leaving macOS and what needs Linux.

| Topic in this course | Runs natively on your Mac? | Needs a Linux VM or container |
|---|---|---|
| C programs using `fork`, `exec`, pipes, signals, sockets, threads, `mmap` | Yes (POSIX) | Optional, to compare |
| `/proc`, `/sys`, `dmesg`, `lsmod`, `ss`, `ip` | No | Yes |
| `epoll`, `futex`, `clone`, cgroups, namespaces | No (macOS has `kqueue` and its own facilities) | Yes |
| `strace`, `perf`, `bpftrace`, `fio` | No | Yes |
| systemd, `journalctl`, package managers | No | Yes |
| Docker and Kubernetes internals | Only inside a VM | Yes |

**The key fact about containers on a Mac.** Docker containers on macOS do not run on macOS's kernel; they run on a Linux kernel inside a small VM that Docker Desktop, Colima or similar tools keep for you. This is easy to verify. On the author's machine:

```text
$ uname -srm                                      # on the Mac
Darwin 27.0.0 arm64
$ colima ssh -- uname -srm                        # inside the VM that Colima manages
Linux 6.8.0-117-generic aarch64
$ docker run --rm <a Debian-based image> uname -srm   # inside a container
Linux 6.8.0-117-generic aarch64
```

The container reports the same kernel as the VM: containers share it. (The author's check used a Debian-based image that was already on the machine, with `docker run --rm --pull=never`; any image prints the same kernel line.) `docker info --format '{{.KernelVersion}} {{.OperatingSystem}}'` printed `6.8.0-117-generic Ubuntu 24.04.4 LTS`, confirming that the Docker host is an Ubuntu 24.04 VM. Your container's user space may be Debian, Alpine or anything else, but the kernel is the VM's.

**Option 1: Docker or Colima containers (quickest).** If Docker is installed you already have this. With **Colima** (a free tool that runs Docker in a Lima VM):

```bash
colima list          # shows whether a VM is running, its CPUs, memory and disk
colima ssh           # a shell inside the VM itself (not a container)
docker run --rm -it debian:stable bash      # a throwaway Debian shell (needs a download the first time)
```

On the author's Mac `colima list` showed the profile `default`, status `Running`, architecture `aarch64`, 4 CPUs, 6 GiB memory and a 40 GiB disk with the `docker` runtime. The `colima ssh` form takes a command too: `colima ssh -- uname -srm`. To start with other settings use `colima start --cpus 4 --memory 8 --disk 60` (`-c`, `-m` and `-d` are the short forms; I did not run this, because it would restart the running VM). A container is enough for most shell and C tasks. It is not a full system: no systemd, no reboot, and many kernel features are hidden unless you add `--privileged`. For example `/proc/interrupts` is empty in a normal container and filled in with `--privileged`, as the interrupts topic showed. Use `--privileged` only for your own experiments, on your own VM.

**Option 2: a full Linux VM with Lima.** **Lima** (Linux Machines) launches Linux VMs on macOS using Apple's Virtualization framework (`vz`) or QEMU, with file sharing, and is the base for Colima. A full VM gives you systemd, a real boot, `/boot`, and kernel parameters.

```bash
brew install lima                                  # install (not run here: it is already installed)
limactl create --list-templates                    # lists templates: ubuntu-24.04, debian-13, fedora, alpine ...
limactl start --name=dev template:ubuntu-24.04     # download the image and boot a VM named dev
limactl shell dev                                  # a shell inside it
limactl snapshot create dev --tag clean            # save a restore point
```

On the author's machine `limactl --version` printed `limactl version 2.3.2`, `limactl create --list-templates` listed Ubuntu, Debian, Fedora and Alpine templates among many, and `limactl snapshot --help` showed the `create` and `list` commands with a `--tag` option. I did not run `limactl start`, as it downloads a multi-hundred-megabyte image; the syntax above comes from the tool's own help text, and the template name syntax has changed between Lima versions, so run `limactl start --help` if it does not match. Stop a VM with `limactl stop dev` and remove it with `limactl delete dev`.

**Option 3: Multipass, UTM, OrbStack.** **Multipass** (Canonical) launches Ubuntu VMs with one command (`multipass launch --name lab`, then `multipass shell lab`) and works on Apple silicon. **UTM** is a graphical app that runs VMs with Apple's framework or QEMU; use it for a desktop Linux or a non-Ubuntu distribution. **OrbStack** is a commercial Docker and Linux-VM tool for macOS that starts very quickly. I did not run any of these three (Multipass and UTM are not installed on the author's Mac); check each project's site for install steps and for licence and price, which change.

**Option 4: a cheap cloud VM or a cloud shell.** A small virtual machine from a cloud provider gives you a real, persistent Linux server reachable by SSH. It costs a few pounds or dollars a month or nothing on some free tiers (check the provider's terms first). **Remember to stop or delete it**, because a forgotten VM keeps billing. Google **Cloud Shell** and similar browser shells give a free temporary Linux terminal with a small persistent home directory, subject to quotas. They are good when you cannot install anything locally, but you cannot change the kernel or reboot.

**Apple-silicon notes.** Your Mac is `arm64`. The fastest VMs and containers are also `arm64`: they use the CPU directly through hardware virtualisation, and nearly all popular images have an `arm64` build. An `x86_64` image has to be **emulated**, which is much slower; Docker does this with `--platform linux/amd64` (not run here), and Lima and Colima accept `--arch x86_64`. Use emulation only when a tool has no Arm build. Remember that your cloud servers may be x86-64 or Arm (AWS Graviton): write code and containers that build for both, and be careful with programs that assume 4 KB pages or x86 behaviour. For example, macOS on M-series uses 16 KB pages while the Linux VM uses 4 KB, as you saw in the hardware topic.

**A good working setup.**

1. Keep one Colima or Lima VM, **Ubuntu 24.04 LTS**, as your main lab. In the course the checks run against exactly this.
2. Inside it, install the tools the course uses (commands for your own VM; not run here): `sudo apt update && sudo apt install -y build-essential strace gdb ltrace linux-tools-common sysstat htop`.
3. Use your Mac's editor and a shared folder (Colima mounts your home directory with `virtiofs`; `colima status` showed `mountType: virtiofs`), and compile and run inside the VM.
4. Take a **snapshot** (`limactl snapshot create`) before risky experiments such as changing `/etc/fstab`, kernel parameters or firewall rules, so you can roll back.
5. Keep notes in a `lab/` repository: every command you run and what you observed.

> **Pitfall:** Performance numbers measured in a VM are not bare-metal numbers. Timers, I/O and interrupts have extra layers, a Mac's files shared into the VM are much slower than files inside it, and the VM has fewer CPUs and less memory than your Mac. Compare like with like, and build and run inside the VM's own disk when it matters.

> **Tip:** If a container has no tool you want (the small `kindest/node` image used for this guide has no `gcc`, `strace` or `python3`), use a different image or a full VM instead of hunting for workarounds.

::: deeper
**Hypervisors.** A **type 1** hypervisor runs directly on hardware (KVM inside Linux, Xen, Hyper-V); a **type 2** runs as an application on a host OS. On Apple silicon, macOS's own Hypervisor and Virtualization frameworks provide the hardware virtualisation (the VM here reports `Detected virtualization apple` in its boot log) and tools such as Lima, Colima, UTM, Docker Desktop and OrbStack build on them. Guests use **virtio** devices (`virtio-blk`, `virtio-net`), paravirtual drivers that talk to the hypervisor efficiently, which are the `virtio...` lines in `/proc/interrupts`.

**Nested virtualisation.** Running KVM inside a Mac VM depends on the chip and the host framework, and support is limited; if your lab needs it, use a cloud instance that supports it or a Linux machine. Many labs, including everything in this course, do not.

**Why not WSL or dual boot?** On Windows, WSL 2 runs a real Linux kernel in a lightweight VM and is the equivalent of the Lima route. Dual booting gives full hardware speed but costs disk space and a reboot; on Apple silicon, running other operating systems natively on the hardware is not supported, so VMs are the route.

**Cleaning up.** Disk images grow. `limactl delete`, `colima delete` (removes everything in the profile, use with care), and `docker system prune` reclaim space. Do not run `docker system prune -a` carelessly: it deletes unused images you may want offline.

**Using a remote VM.** For a cloud VM: create an SSH key (`ssh-keygen -t ed25519`), add the public key to the provider, connect with `ssh user@host`, and keep the firewall closed except for port 22 from your address. Security groups and exposure are covered in the networking and security course.

> **Interview:** "Do Docker containers on a Mac run macOS?" No. They run a Linux kernel inside a VM that Docker Desktop, Colima or Lima manages, and all containers share that kernel. A container is a set of isolated processes (namespaces, cgroups) on that one kernel, not a separate OS.

> **Interview:** "What is the difference between a VM and a container?" A VM virtualises hardware and runs its own full kernel and OS, with strong isolation and higher overhead. A container virtualises the OS view: it uses the host kernel, with isolation from namespaces and cgroups, and is lighter and faster to start but with a shared kernel.

> **Interview:** "How would you set up a Linux development environment on an M-series Mac?" Use a lightweight VM (Lima, Colima, Multipass or UTM) running arm64 Ubuntu, or Docker containers for tooling, with a shared folder for code. Prefer arm64 images for speed, use x86 emulation only when needed, snapshot before risky changes, and match the production distribution and kernel family where it matters.
:::

::: check
?? On a Mac, what kernel does `docker run debian uname -r` report, and why?
The Linux kernel of the VM that Docker (or Colima) runs, for example `6.8.0-117-generic`, not macOS's. Containers share the host kernel, and on a Mac the "host" is a Linux VM.

?? Why is running an `x86_64` image on an M-series Mac slower than an `arm64` image?
The CPU cannot run x86 instructions, so they must be emulated or translated in software. An `arm64` image runs natively with hardware virtualisation.

?? Why keep a snapshot of your lab VM?
Lab work changes system files, kernel settings and packages, and mistakes can leave the system unbootable. A snapshot lets you roll back in seconds instead of rebuilding.
:::

::: resources
- Docs: [Lima documentation](https://lima-vm.io/docs/) · installing, templates, configuration and networking for Lima VMs
- Repo: [Colima on GitHub](https://github.com/abiosoft/colima) · the README covers install, profiles, resources, runtimes and architecture options
- Docs: [Multipass documentation](https://documentation.ubuntu.com/multipass/) · Ubuntu VMs with a single command on macOS, Windows and Linux
- Docs: [Google Cloud Shell](https://cloud.google.com/shell/docs) · a free browser-based Linux terminal, with quotas
- Video: [Lima Is Probably The Best Virtual Machine I've Ever Used (DevOps Toolbox)](https://www.youtube.com/watch?v=2SGyhd5OI-c) · a practical tour of Lima on a Mac
- Video: [Running containers with Colima FTW! (Data Bites)](https://www.youtube.com/watch?v=y6QZqk4a_t4) · installing and using Colima for Docker on a Mac
- Article: [Docker Desktop for Mac: how it works (Docker docs)](https://docs.docker.com/desktop/setup/install/mac-install/) · system requirements and the VM behind Docker on macOS
:::

## Wrap-up

### Cheat sheet

| Question or task | Answer or command |
|---|---|
| Three jobs of an OS | Resource manager, abstraction layer, referee (protection) |
| Which OS and kernel am I on? | `uname -srm`; `cat /etc/os-release` on Linux; `sw_vers` on macOS |
| Kernel versus OS versus distribution | Kernel is the privileged core; OS adds libc, shell and tools; a distribution packages it all |
| Hardware facts on a Mac | `sysctl hw.ncpu hw.memsize hw.pagesize hw.cachelinesize` |
| Hardware facts on Linux | `lscpu`, `free -m`, `lsblk`, `getconf PAGESIZE` |
| Latency ladder | L1 about 1 ns; RAM about 100 ns; NVMe about 20 to 100 µs; datacentre round trip about 0.5 ms; disk seek about 5 to 10 ms |
| Fast way through memory | Sequential, contiguous access (cache lines and prefetching); avoid pointer chasing |
| User mode versus kernel mode | User mode forbids privileged instructions; kernel mode allows everything; the CPU enforces it |
| Enter the kernel | `syscall` (x86-64) or `svc` (Arm64); return with `sysret` or `eret` |
| Cost of a system call | Tens to hundreds of ns, about 50 to 100 times a function call; so buffer and batch |
| Look up a system call | `man 2 write`; section 3 is library functions |
| Errors from system calls | Return -1 and set `errno`; check the result every time; `strerror(errno)` |
| Monolithic, microkernel, hybrid | Where drivers and file systems run: in the kernel, in user servers, or in the kernel with microkernel roots |
| Who uses which | Linux: monolithic with modules; macOS: XNU hybrid; Windows: NT hybrid; seL4 and QNX: microkernel |
| Boot order | Firmware (UEFI) then bootloader (GRUB) then kernel then (initramfs) then init (PID 1) then login |
| Is this machine UEFI or BIOS? | `[ -d /sys/firmware/efi ] && echo UEFI \|\| echo BIOS` (containers hide it: use the VM or host) |
| PID 1 | `ps -p 1 -o comm`; systemd on Linux, launchd on macOS, your command inside a container |
| Interrupt, exception, trap | From a device (async); from the instruction itself (sync); deliberate software (syscall, breakpoint) |
| Watch interrupts | `/proc/interrupts`, `/proc/softirqs`, `vmstat 1` (`in`, `cs` columns) |
| Kernel version anatomy | `6.8.0-117-generic` = upstream 6.8.0, distribution build 117, flavour generic |
| Loaded modules | `lsmod`, `modinfo NAME`, `sudo modprobe NAME`; config in `/boot/config-$(uname -r)` |
| Mac versus Linux tools | BSD tools on macOS, GNU on Linux: `sed -i ''` versus `sed -i`, no `date -d` on macOS |
| Linux on a Mac | Colima, Lima, Multipass, UTM or Docker; containers share the VM's Linux kernel |

### Practice

::: try
**1. Measure the cost of system calls.** Write a C program `copy.c` that takes a file name and a buffer size, copies the file to `/dev/null` with `read` and `write` using that buffer, counts the calls and prints the elapsed time. Create a 5 MB file with `head -c 5000000 /dev/urandom > data.bin` and run it with buffer sizes 1, 16, 512, 4096 and 65536. Explain the result.
:::

?? A solution to 1

```c
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>

static double now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec + ts.tv_nsec / 1e9;
}

int main(int argc, char **argv) {
    if (argc != 3) { fprintf(stderr, "usage: %s FILE BUFSIZE\n", argv[0]); return 2; }
    size_t bufsize = (size_t)atol(argv[2]);
    char *buf = malloc(bufsize);
    int in = open(argv[1], O_RDONLY);
    int out = open("/dev/null", O_WRONLY);
    if (in < 0 || out < 0 || !buf) { perror("setup"); return 1; }
    long calls = 0, total = 0;
    double t0 = now();
    ssize_t n;
    while ((n = read(in, buf, bufsize)) > 0) {
        if (write(out, buf, (size_t)n) != n) { perror("write"); return 1; }
        calls += 2;
        total += n;
    }
    double t1 = now();
    printf("buffer %7zu bytes: %8ld bytes copied, %9ld system calls, %.3f s\n", bufsize, total, calls, t1 - t0);
    return 0;
}
```

Compile with `clang -O1 -Wall -o copy copy.c`. One run on the author's M2 Mac printed:

```text
buffer       1 bytes:  5000000 bytes copied,  10000000 system calls, 12.236 s
buffer      16 bytes:  5000000 bytes copied,    625000 system calls, 0.770 s
buffer     512 bytes:  5000000 bytes copied,     19532 system calls, 0.025 s
buffer    4096 bytes:  5000000 bytes copied,      2442 system calls, 0.003 s
buffer   65536 bytes:  5000000 bytes copied,       154 system calls, 0.000 s
```

The data copied is identical every time, so all the difference is the number of boundary crossings. With one-byte buffers there were ten million calls at about 1.2 microseconds each, which is over four thousand times slower than 4 KB buffers. Bigger buffers amortise the fixed cost of entering the kernel, until the time is dominated by copying the bytes. This is why `stdio` buffers, why `cat` and `cp` use buffers of tens of KB, and why "read a file byte by byte" is a classic performance bug. Exact times vary from run to run.

::: try
**2. Back-of-the-envelope estimate (interview style).** You must scan 1 GB of data. Estimate how long it takes if the data is (a) in RAM, (b) on a local NVMe SSD, (c) fetched over a 1 Gbit/s network link. State your assumptions, then say what this suggests for a data pipeline.
:::

?? Answer to 2
Assume sequential throughput of about 20 GB/s for RAM on a laptop or small server, about 3 GB/s for a good NVMe SSD, and 1 Gbit/s equals about 0.125 GB/s (ignoring protocol overhead). Then (a) about 0.05 s, (b) about 0.33 s, (c) about 8 s. Latency hardly matters here, because the reads are large and sequential; bandwidth decides. The lesson: each step down costs roughly an order of magnitude or more, so keep hot data in memory, read storage sequentially in large blocks, and move computation to the data instead of the data over the network (which is the idea behind data locality in Spark and HDFS). State that these are estimates, and that real numbers depend on the hardware; in an interview, show the method, not the third digit.

::: try
**3. Interrogate a Linux machine.** In the Linux VM (or a container where it applies), collect: the kernel release, the command of PID 1, the number of loaded modules, the first three words of the kernel command line, and whether it booted through UEFI. Then run the UEFI test in an ordinary container and explain why the answer differs.
:::

?? A solution to 3

```bash
uname -r
ps -p 1 -o comm=
wc -l < /proc/modules
cut -d' ' -f1-3 /proc/cmdline
[ -d /sys/firmware/efi ] && echo UEFI || echo BIOS
```

In the author's Colima VM (`colima ssh`), the five commands printed `6.8.0-117-generic`, `systemd`, `68`, `BOOT_IMAGE=/vmlinuz-6.8.0-117-generic root=PARTUUID=b42f7b28-0777-4823-9ec1-0098926cabac ro` (that is the first three words, which includes the `root=` setting) and `UEFI`. The last command in an ordinary, unprivileged container printed the BIOS branch, even though the VM underneath booted through UEFI, because the container does not see `/sys/firmware/efi` unless it has extra privileges. So the test answers a question about the machine only when it runs on that machine, not in a container on it. PID 1 differs too: in the container it is your command, not systemd.

::: try
**4. Interview: "What happens when you type `ls` and press Enter?"** Explain it end to end in about two minutes, naming the user and kernel parts and at least five system calls.
:::

?? A solution to 4
A key press raises a hardware interrupt; the terminal emulator (a user program) receives the characters through the kernel, and the shell (also a user process, blocked in a `read` system call on the terminal) wakes up when the kernel completes that read. The shell parses the line and calls `fork` (or `clone` on Linux) to create a child process with its own copy of the address space. The child calls `execve("/bin/ls", ...)`, and the kernel replaces its memory with the `ls` program. The dynamic loader maps the C library using `openat` and `mmap`. `ls` calls `openat` on the directory, `getdents64` (Linux; `getdirentries` on macOS) to read entries, `newfstatat` or `stat` for details, and `write` to print to the terminal, whose bytes the kernel sends to the terminal device. Every step from user code into the kernel is a system call and a switch to kernel mode; page faults load the program's pages lazily. Finally `ls` calls `exit`; the kernel frees its memory and sends the parent a `SIGCHLD`. The shell's `wait4` returns, and it prints the next prompt. Mention that the scheduler interleaves all of this with other processes, using the timer interrupt. On a strace-capable Linux machine, `strace ls` shows exactly these calls (not run for this guide).

### What comes next

You now have the mental model that the rest of the course refines: programs run in user mode on virtual CPUs and virtual memory, the kernel is entered only through system calls, interrupts and faults, and the machine reaches that state through a boot chain you can inspect. The next section, **Linux from the command line**, puts this to work. You will use the shell, files and permissions, pipes and text tools, processes and signals, and the `/proc` and `/sys` interfaces you just met, with the practice lab from the last topic as your workbench.
