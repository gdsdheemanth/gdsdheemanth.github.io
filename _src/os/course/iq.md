Model answers to the operating-systems and Linux questions that come up most often in interviews for data, platform and backend roles. Read the question, answer it out loud first, then open the answer. The answers follow what the rest of this guide teaches, so when one feels thin, the section named in the heading has the full story.

**How to answer**

- **Start with the one-line definition, then the mechanism.** "A zombie is a child that has exited but has not been waited for. The kernel keeps its exit status until the parent calls `wait`." Two sentences like that beat a long tour.
- **Name the layer.** Most OS answers get better when you say where something happens: user space or kernel, page cache or disk, virtual address or physical frame, per-process or per-thread.
- **Use numbers you can defend.** "A system call costs on the order of a hundred nanoseconds, a context switch a few microseconds" is better than "fast" and "slow". Say "roughly" and keep to orders of magnitude.
- **For "the server is slow" questions, show a method, not a guess.** Say what you would look at first, what each result would mean, and what you would do next. The USE method (utilisation, saturation, errors per resource) is a good backbone.
- **Say what you would run.** Name the command (`vmstat 1`, `iostat -x 1`, `ss -tlnp`, `lsof +L1`) and what to look for in its output.
- **For coding questions, talk while you write.** State the invariant (who owns the lock, which descriptors are closed in which process), then write the code, then check the edge cases (EOF, partial reads, errors, signals).
- **Admit limits.** "It depends on the distribution and kernel version; on a current mainstream Linux the default is..." is a strong answer. Inventing a number is not.

## Operating system basics

?? What is an operating system and what does it do?
It is the software layer between programs and hardware. It manages resources (CPU time, memory, storage, devices), offers abstractions (processes, virtual memory, files, sockets) so programs do not depend on specific hardware, and enforces protection so programs cannot interfere with each other or with the system. The privileged core that does this is the kernel.

?? What is the difference between user mode and kernel mode, and why does it exist?
The CPU enforces two privilege levels. In user mode a program cannot execute privileged instructions, touch devices or read other processes' memory. The kernel runs in kernel mode and is the only code allowed to do those things. Without the split, any bug or malicious program could take over the machine.

?? What happens when a program calls `read()`?
The C library wrapper puts the system call number and arguments in registers and executes a trap instruction (`syscall` on x86-64, `svc` on arm64). The CPU switches to kernel mode and jumps to the kernel entry point, which validates the arguments, runs the file system or driver code (possibly putting the process to sleep until data arrives), copies the data and returns to user mode with a result or `-1` and `errno`.

?? What is the difference between `printf` and `write`?
`write` is a thin wrapper around a system call that sends bytes to a descriptor. `printf` is a library function that formats text into a buffer in user space and calls `write` only when the buffer fills, a newline is seen on a terminal, or the buffer is flushed. That is why output to a pipe can appear late or twice after a `fork`.

?? Monolithic kernel versus microkernel?
In a monolithic kernel the drivers, file systems and network stack all run in kernel mode in one address space: fast calls, but a bug anywhere can crash everything. A microkernel keeps only the essentials privileged and runs the rest as user-space servers that talk by message passing: better isolation, more messages. Linux is monolithic with loadable modules; a loaded module has full kernel privilege, so modules do not make it a microkernel. macOS (XNU) is a hybrid of Mach and BSD in one privileged address space.

?? `write()` returned success. Is the data on disk?
Not necessarily. It is normally only in the kernel's page cache and is flushed later. `fsync` (or `fdatasync`) asks for durability, and on macOS you need `fcntl` with `F_FULLFSYNC` to force the drive to flush its own cache. The cost is a wait for the device on every call.

?? Describe what happens from the power button to a login prompt on Linux.
Firmware (UEFI or BIOS) runs self-tests and finds a boot device. The bootloader (GRUB or systemd-boot) loads the kernel and usually an initramfs into RAM. The kernel initialises hardware, uses the initramfs to find and mount the real root file system, then starts PID 1 (systemd on most distributions). PID 1 brings up units until the default target is reached, and a login service appears.

?? What is PID 1 and what happens if it exits?
It is the first user process, started by the kernel. It is the ancestor of all processes, adopts and reaps orphans, and normally is the service manager. If it exits, the kernel panics. In a container, the main command is PID 1 of its own pid namespace and has to do the reaping too.

?? Is macOS Linux? Why do we run Linux containers in a VM on a Mac?
No. macOS is a certified Unix built on the XNU kernel and BSD tools. It shares the POSIX API with Linux but has different kernel features and tool options (BSD `sed` needs `sed -i ''`, GNU `sed` does not). Containers rely on Linux namespaces and cgroups, so Docker Desktop and Colima run a small Linux VM and the containers live inside it.

## Linux commands and the shell

?? What happens when you type `ls *.txt` and press Enter?
The shell tokenises the line, expands `*.txt` against the current directory (sorted, hidden files excluded), then forks a child that `exec`s `ls` with the matched names as separate arguments. `ls` never sees the asterisk. If nothing matches, bash passes the literal `*.txt`, so `ls` reports it missing; zsh aborts with `no matches found`.

?? Why is `cd` a shell built-in but `ls` is not?
The working directory belongs to the process. A child cannot change its parent's directory, so `cd` has to run inside the shell itself. `ls` only reads, so it can run as a separate program.

?? Hard link versus symbolic link?
A hard link is another directory entry for the same inode, so it shares the data, survives removal of the other name, and cannot cross file systems or point at directories. A symlink is a separate small file holding a path; it can cross file systems and target directories but dangles if the target is removed.

?? What does `chmod 755` mean, and what are setuid, setgid and the sticky bit?
Owner read, write, execute (7); group and others read and execute (5). Setuid makes a program run as its owner (`passwd` runs as root so you can change your own password entry). Setgid on a directory makes new files inherit the directory's group. The sticky bit on `/tmp` lets everyone create files but only owners delete their own.

?? A user can `ls` a directory but cannot `cat` a file inside it. Why?
Listing needs only `r` on the directory. Opening a file needs `x` on every directory in the path and `r` on the file. Either the directory lacks `x` for that user, or the file lacks `r`.

?? What does `2>&1` mean and why does its position matter?
It duplicates file descriptor 1 onto 2, so stderr follows stdout. Redirections apply left to right: `cmd > f 2>&1` sends both to `f`; `cmd 2>&1 > f` copies stderr to the old stdout (the terminal) first and only then moves stdout to `f`.

?? A command exits with 137. What happened?
It was killed by signal 9 (128 + 9 = 137), SIGKILL: the OOM killer or `kill -9`. Exit 139 is signal 11 (segmentation fault), 134 is SIGABRT and 143 is SIGTERM.

?? How do you watch a log for errors in real time, surviving log rotation?
`tail -F /var/log/app.log | grep --line-buffered -i error`. `-F` follows the name and reopens after rotation (`-f` keeps following the old, renamed file); `--line-buffered` makes `grep` flush every match instead of waiting for a full buffer.

?? Count requests per HTTP status from an access log whose status is field 9.
`awk '{print $9}' access.log | sort | uniq -c | sort -rn`. A single process avoids the first sort: `awk '{c[$9]++} END {for (k in c) print k, c[k]}' access.log`. I ran the pipeline form on a small sample and it ranks the counts as expected.

## C programming and system calls

?? What happens between `gcc main.c` and running `./a.out`?
Four stages: the preprocessor expands `#include` and macros; the compiler turns each translation unit into assembly; the assembler makes an object file with machine code and a symbol table; the linker resolves symbols across object files and libraries into an executable. At run time the kernel maps it and, if it is dynamically linked, the dynamic loader maps the shared libraries.

?? What is the size of `struct { char a; int b; char c; }` and why?
12 bytes, not 6. The `int` must start on a multiple of 4, so 3 padding bytes follow `a`, and 3 more follow `c` so that an array of structs keeps every `int` aligned. Reordering to `int b; char a; char c;` gives 8. I compiled both and got 12 and 8.

?? Dangling pointer versus memory leak?
A leak is memory you forgot to free, with no pointer left to it. A dangling pointer is the reverse: you still have a pointer but the memory was freed (or was a local that went out of scope), and using it is undefined behaviour. Use-after-free often appears to work until the allocator reuses the block.

?? A C program segfaults. How do you debug it?
Rebuild with `-g -O0 -fsanitize=address,undefined` and rerun: AddressSanitizer usually names the line and the allocation or free involved. If it only happens elsewhere, enable core dumps (`ulimit -c unlimited`), keep the exact binary, open the core in `gdb` and run `bt`.

?? What is a file descriptor, and what does `dup2(fd, 1)` do?
A small per-process integer indexing a kernel table of open files; 0, 1 and 2 are stdin, stdout and stderr, and `open` returns the lowest unused number. `dup2(fd, 1)` makes descriptor 1 refer to the same open file description as `fd`, so anything written to standard output goes to that file. It is the building block of shell redirection.

?? A `read` returned fewer bytes than requested. Is that a bug?
No. It is normal for pipes, sockets and terminals. Loop until you have what you need, treat `0` as end of file, and retry on `-1` with `EINTR`. The same rule applies to `write`: advance the pointer by the return value and continue.

?? How many lines does this print: `fork(); fork(); printf("x\n");`?
Four, because the first `fork` makes two processes and each of them forks again, so four processes print. I compiled and ran it (with a flush before the forks) and counted four lines.

?? How does the shell implement `a | b`?
It calls `pipe()` to get two descriptors and forks twice. Child `a` does `dup2(write_end, 1)`, closes both pipe descriptors and execs `a`; child `b` does `dup2(read_end, 0)` likewise and execs `b`. The parent closes its own copies and waits for both.

?? A reader on a pipe never sees EOF. Why?
Some process still holds the pipe's write end open: often the parent that forgot to close it after forking, or the reader itself. EOF arrives only when every write end is closed, so each process must close the ends it does not use.

?? Why does `yes | head -1` finish?
`head` exits after one line and closes the read end. The next `write` by `yes` to a pipe with no reader raises `SIGPIPE`, whose default action kills `yes`.

?? SIGTERM versus SIGKILL, and what is safe in a signal handler?
`SIGTERM` is a request that the process can catch to clean up; it is the default for `kill`. `SIGKILL` (and `SIGSTOP`) cannot be caught, blocked or ignored, so the kernel removes the process at once. In a handler only async-signal-safe functions (`write`, `_exit`, `waitpid`) and `volatile sig_atomic_t` variables are safe; not `printf` or `malloc`, which may be interrupted mid-operation.

?? Walk me through what a TCP server does.
`socket`, `bind` to an address and port, `listen`, then loop on `accept`, which returns a new connected socket per client; read and write on it; close it. Concurrency comes from forking, threads or an event loop. The listening socket stays open to accept more clients.

## Processes and threads

?? `fork` versus `exec`?
`fork` creates a new process by duplicating the caller. `exec` replaces the calling process's program with another, keeping the PID. A shell starts a command by forking and then exec-ing in the child; this gap lets it set up redirections in between.

?? How can `fork` be fast for a multi-gigabyte process?
It copies only the page tables and marks private pages copy-on-write. Parent and child share physical memory until one writes a page, and then the kernel copies just that page. A child that soon calls `exec` costs almost nothing.

?? What is a zombie and how do you get rid of it?
A process that has exited but whose parent has not called `wait`, so its exit status is still held in the process table. It uses no CPU or memory, only a PID. You cannot kill it; fix the parent so it reaps children, or kill the parent so `init` adopts and reaps them.

?? A process is in state `D` and `kill -9` does nothing. Why?
`D` is uninterruptible sleep: the process is inside the kernel waiting for I/O (a disk, an NFS server) and will not handle signals until the wait ends. Fix the cause, for example the unresponsive storage or mount.

?? Fastest IPC mechanism?
Shared memory, because after the mapping exists processes access the data directly with no system call or copy. The price is that you must synchronise yourself with mutexes, semaphores or atomics. Pipes and sockets copy through the kernel.

?? What do threads share and what do they not?
They share code, global data, the heap, open files and signal handlers. Each has its own stack, registers (including the program counter), thread ID and thread-local storage.

?? Why use threads rather than processes, and what is the cost?
Cheaper creation and switching, and communication through shared memory without copying. The cost is no isolation: one bug can crash or corrupt the whole process, and shared data must be synchronised.

?? Why is a thread switch cheaper than a process switch?
Threads of one process share the address space, so the kernel does not change page tables and the TLB entries and much cache content stay valid. Registers still have to be saved and restored.

?? What is the GIL and what does it mean for Python threads?
A mutex in CPython that lets one thread run Python bytecode at a time; it protects the interpreter's reference counts. CPU-bound threads do not speed up (I measured 4 threads at 0.91 s against 0.90 s for one, as the guide shows), but I/O-bound threads do, because the GIL is released while waiting. For CPU work use processes or native extensions.

?? How do you size a thread pool?
For CPU-bound tasks, about the number of cores. For I/O-bound tasks, cores × (1 + wait/compute), or derive it from Little's law (concurrency = throughput × latency). For 8 cores and requests that wait 90 percent of the time, that is 8 × (1 + 9) = 80. Then load-test and watch context switches, queue length and downstream limits such as the database connection pool.

?? Threads versus async: how do you choose?
Use processes or threads for CPU-bound work that must run in parallel. For many concurrent waits (network calls), async or virtual threads scale better because they cost far less memory than one OS thread per task. Async code must never block the loop: one `time.sleep` or synchronous query stalls every other coroutine.

?? Coding: what does this print? `int x = 1; if (fork() == 0) { x = 2; exit(0); } wait(NULL); printf("%d", x);`
`1`. After `fork` the child has its own copy of the address space (copy-on-write), so its write to `x` is invisible to the parent.

## Scheduling

?? Define turnaround, waiting and response time.
Turnaround is completion minus arrival. Waiting is turnaround minus the CPU burst (time ready but not running). Response is first run minus arrival. Example: arrival 3, burst 5, first run 6, finish 14: turnaround 11, waiting 6, response 3.

?? Compare FCFS and SJF on bursts 6, 2, 4 (all arriving at 0).
FCFS in that order: waits 0, 6, 8, average 4.67. SJF runs 2, 4, 6: waits 0, 2, 6, average 2.67. SJF with pre-emption is optimal for average waiting, but it needs burst lengths the kernel can only estimate and it can starve long jobs.

?? What is starvation and how is it prevented?
A ready task that never gets the CPU. SJF and strict priority scheduling can cause it; FCFS and round robin cannot. Aging (gradually raising the priority of waiting tasks) is the standard fix.

?? How does an MLFQ favour interactive tasks without knowing which they are?
Every task starts at the top queue with a short quantum and is demoted only if it uses its full quantum. An interactive task blocks before the quantum ends, so it stays at the top. A periodic boost prevents starvation of lower queues and lets a task that turns interactive recover.

?? Explain priority inversion and how to fix it.
A low-priority task holds a lock that a high-priority task needs, and a medium-priority task pre-empts the low one, so the high-priority task effectively waits for the medium one. Fixes: priority inheritance (the lock holder temporarily takes the waiter's priority), priority ceiling, or avoiding shared locks across priorities. Mars Pathfinder in 1997 was reset repeatedly by this bug.

?? How does the Linux scheduler choose the next task?
Real-time and deadline tasks go first. Ordinary tasks are scheduled fairly by virtual runtime weighted by `nice`: the task owed the most CPU runs next. Recent kernels use EEVDF, which also gives each task a virtual deadline from its requested slice so latency-sensitive tasks run sooner without getting more CPU in total. Each CPU has its own run queue, and a load balancer migrates tasks between them.

?? A container is slow although CPU usage is only 40 percent. Why?
Probably CFS bandwidth throttling. The quota (`cpu.max`) is used up in a burst by many threads, then all threads are frozen until the next 100 ms period. Check `nr_throttled` and `throttled_usec` in the cgroup's `cpu.stat` and compare the thread count with the limit: 16 busy threads on a 1-CPU limit use the whole quota in about 6 ms of each 100 ms.

?? `cpu.weight` versus `cpu.max`?
Weight is a proportional share that matters only when CPUs are contended and never wastes idle CPU. Max is a hard cap per period, enforced by throttling even when the machine is idle. Kubernetes maps CPU requests to weight and limits to max.

?? What is steal time?
The share of time a virtual CPU was ready to run but the hypervisor ran something else on the physical core. It shows as `st` in `top` and `vmstat` and signals a noisy neighbour or over-committed host. You cannot fix it from inside the VM: change instance size, use dedicated hosts or spread the load.

?? What is NUMA and how can it hurt?
In NUMA machines each CPU socket has local memory and access to another socket's memory is slower. If a thread runs on one node but its data lives on another, each access pays the remote penalty and the interconnect becomes a bottleneck. Check `lscpu` for NUMA nodes and use `numactl` or pinning for latency-sensitive services.

## Synchronisation

?? What is a race condition? Give an example and a fix.
A bug where the result depends on the timing of threads. Two threads run `count++`, which is load, add, store; if both load the same value, one increment is lost. Fix with a mutex around the update or an atomic increment.

?? Race condition versus data race?
A data race is two unsynchronised accesses to the same location with at least one write; in C and C++ it is undefined behaviour and tools can detect it. A race condition is any timing-dependent wrong result, and it can exist even when every access is locked (check-then-act across two locked calls).

?? What is compare-and-swap and how do you use it?
CAS atomically compares a memory word with an expected value and, only if equal, writes a new value, returning whether it succeeded. A counter: read the value, compute the new one, CAS; if it failed, the current value has been written back into `old`, so recompute and retry. Locks and lock-free structures are built from it. A lock cannot be built from plain loads and stores because testing and setting are two steps.

?? Spinlock versus mutex?
A spinlock busy-waits and avoids the cost of sleeping, so it wins only when the critical section is extremely short and the holder is certain to be running (the kernel, with preemption disabled). A mutex puts the waiter to sleep, which is right for application code where sections can be long or the holder may be descheduled.

?? What is a futex and why is it fast?
A kernel facility for user-space locks. The lock word lives in user memory and is changed with atomic instructions, so an uncontended lock and unlock make no system call. Only a contended lock calls `futex(FUTEX_WAIT)` to sleep, and the unlocker calls `FUTEX_WAKE`.

?? Mutex versus semaphore?
A mutex has an owner: the thread that locks it must unlock it, and it guards data. A semaphore is a counter with no owner, used to signal events or count resources; a semaphore starting at 3 lets three threads in at once.

?? Why must `pthread_cond_wait` be in a `while` loop, and why does it take a mutex?
After the wait returns the thread owns the mutex again but the condition may be false, because wakeups can be spurious or another thread may have consumed the event first. The mutex argument lets the call unlock and sleep as one atomic step, so a signal cannot be lost in between, and relock before returning.

?? Coding: implement a bounded blocking queue.
Use a mutex, a buffer with head, tail and count, and two condition variables, `not_full` and `not_empty`. `put` locks, waits in a `while` loop while `count == capacity`, inserts, signals `not_empty`, unlocks. `take` is the mirror image. Two condition variables keep producers from waking producers; with one you must `broadcast` and make everyone re-check.

```c
void put(queue_t *q, int v) {
    pthread_mutex_lock(&q->m);
    while (q->count == CAP) pthread_cond_wait(&q->not_full, &q->m);
    q->buf[q->tail] = v; q->tail = (q->tail + 1) % CAP; q->count++;
    pthread_cond_signal(&q->not_empty);
    pthread_mutex_unlock(&q->m);
}
```

?? What are the four conditions for deadlock and how do you break each?
Mutual exclusion (share the resource or use lock-free data), hold and wait (take all locks at once), no preemption (trylock and back off, or timeouts) and circular wait (a global lock order). In practice a global order is the usual fix: if everyone takes locks in ascending rank, a wait-for cycle cannot close.

?? Deadlock, livelock and starvation?
In deadlock, threads are blocked and nothing will wake them. In livelock, threads keep reacting to each other and make no progress (two people stepping aside in a corridor). In starvation, some thread never gets a turn while others do. Livelock in a retry loop is cured with random jitter and exponential back-off.

?? Is `volatile` enough for thread safety?
No. In C and C++ it stops the compiler optimising accesses away but gives neither atomicity nor cross-thread ordering. `volatile long count; count++` from two threads still loses updates (I saw about half lost in the guide's test). Use atomics or a mutex.

?? Your service has hung with 0 percent CPU. What do you do?
Capture all thread stacks before restarting (`jstack`, `gdb` with `thread apply all bt`, `py-spy dump`). If many threads wait in lock functions, find which lock each holds and wants; a cycle is a deadlock. Then fix the lock order or add timeouts.

## Memory

?? What is virtual memory and why do we need it?
Each process gets a private address space, translated by the MMU through page tables that only the kernel controls. It gives isolation and per-page protection, lets every program use the same addresses, allows lazy allocation, sharing (libraries, copy-on-write) and paging to disk, and lets a process see more memory than physical RAM.

?? `malloc(8 GiB)` succeeds on a 4 GiB machine. Why, and what happens when you write to all of it?
Linux usually overcommits: `malloc` only reserves address space and frames are allocated on first touch. Once RAM and swap run out, the OOM killer kills a process, possibly the one writing.

?? Why are huge pages useful for databases, and what are the risks?
One TLB entry covers 2 MiB instead of 4 KiB, so random access over gigabytes causes far fewer TLB misses and the page walk is shorter. Costs: wasted memory, allocation latency and compaction stalls with transparent huge pages. Many databases advise `madvise` mode or explicit huge pages.

?? Minor versus major page fault?
A minor fault is resolved without disk I/O: a zero page for anonymous memory, a page already in the page cache, or a copy-on-write copy. A major fault needs I/O: reading the page from a file or swap. Many major faults mean slowness; many minor ones are normal.

?? What is copy-on-write?
Pages are shared read-only after `fork` (or when a private mapping is created). The first write triggers a fault, the kernel copies just that page, and the writer gets a private copy. It makes `fork` cheap and lets parent and child share memory until they diverge.

?? What is thrashing and how do you detect and fix it?
The system spends more time moving pages than running code because working sets do not fit in RAM. Signs: heavy swap in and out, high I/O wait, low CPU use, rising memory pressure (PSI). Fix by reducing the working set (fewer processes, smaller caches or heap), adding RAM, or limiting concurrency.

?? Should production servers have swap?
It depends. A small swap or zram absorbs spikes and moves cold anonymous pages out so the page cache gets RAM. But latency-critical databases often prefer little or none because swapped-out pages cause long stalls. Judge by swap-in rate (`si`), not by the amount of swap used: `free` may show 2 GB used with `si` and `so` at 0, which is harmless.

?? Describe the memory layout of a process, and stack versus heap.
From low to high: text (code, read-only), initialised data, bss, the heap growing up, shared libraries and `mmap` regions, and the stack growing down from the top. The stack holds call frames and locals, is freed automatically in LIFO order, is small and per-thread. The heap holds dynamically allocated data of any lifetime, managed by the allocator, with fragmentation and leak risks. `/proc/PID/maps` shows the real layout.

?? Why doesn't memory usage drop after `free()`?
`free` returns memory to the allocator's free lists, not to the OS. glibc can shrink the `brk` heap only from the top, so one live allocation high up pins everything below it. Large requests (over the 128 KiB default threshold) use `mmap` and are returned on free. Try `malloc_trim`, fewer arenas (`MALLOC_ARENA_MAX`) or jemalloc.

?? What is `mmap`, and when would you use it rather than `read`?
It maps a file or anonymous memory into the address space; pages are brought in lazily by page faults and shared with the page cache. `read` copies from the page cache into your buffer, so the data exists twice. `mmap` is good for random access and shared data; its cost is page faults and TLB use, and a truncated file can cause `SIGBUS`.

?? RSS versus VSZ versus PSS?
VSZ is all address space mapped, including untouched reservations. RSS is the part resident in RAM, counting shared pages fully for every process that maps them. PSS divides each shared page among the processes sharing it, so the PSS values add up to the real use. Fifty forked workers with 400 MB RSS each do not need 20 GB.

?? `free` shows only 200 MB free. Is that a problem?
Not by itself. Linux uses spare RAM as page cache, and `free` excludes it. Look at `available`, swap activity (`si`/`so`), pressure stall information and whether anything was OOM-killed.

?? A process is killed with exit 137. What do you do?
137 is SIGKILL (128 + 9). Confirm an OOM kill: `dmesg -T | grep -i killed`, `docker inspect` for `OOMKilled`, `memory.events` for `oom_kill`, or `kubectl describe pod`. Then decide whether it is a leak or a limit set too low, using RSS over time and heap profiles, and either fix or raise the limit.

?? How does the OOM killer choose a victim?
It computes a badness score per process from its resident memory, swap and page tables relative to the memory available, adds `oom_score_adj` (from -1000, never kill, to +1000), and kills the highest. Lowering `oom_score_adj` on a critical process creates no memory: something else is killed instead.

## File systems and storage

?? What is an inode and what does it not contain?
The on-disk record of one file: type, permissions, owner, size, timestamps, link count and the location of its data. It does not contain the file name; names live in directory entries that map a name to an inode number.

?? Why is `mv` within a disk instant but across disks slow?
Within one file system, rename only edits directory entries, so file size is irrelevant. Across file systems an inode cannot move, so the tool copies all the data and then deletes the original.

?? How does journaling keep a file system consistent after a crash?
Before changing the real structures the file system writes the changes to a journal and then a commit record. On recovery it replays committed transactions and discards incomplete ones. The file system returns to the last committed state; application data written but not yet committed or `fsync`ed can still be lost.

?? ext4 versus XFS versus btrfs versus ZFS?
ext4 for a boring, reliable default. XFS for large files and high parallelism (databases, Kafka, big data). btrfs and ZFS for checksums on data, snapshots and built-in volume management. Only btrfs and ZFS verify file data on read; ext4 and XFS checksum their own metadata only.

?? Explain `fsync` and why it is slow.
It forces the file's dirty pages and required metadata to the device and waits for confirmation that they are durable, including the drive's cache flush. The time is the device's latency per call. Databases therefore batch: they append transactions to a sequential log and `fsync` once per group of commits.

?? Write a file so that a crash never leaves a half-written file.
Write to a temporary file in the same directory, `fsync` it, `rename` it over the target (atomic on POSIX), then `fsync` the directory. The file `fsync` makes the contents durable before the rename makes them visible; the directory `fsync` makes the rename itself durable.

?? Why do SSD writes get slower and less predictable as the drive fills?
Flash cannot overwrite in place; the controller must garbage-collect by copying still-valid pages out of an erase block before erasing it. With little free space (low over-provisioning) and small random writes, more data is rewritten per host write, which is write amplification. TRIM tells the drive which blocks are unused so it can skip copying them.

?? RAID 5 versus RAID 10? Why is RAID not a backup?
RAID 5 gives n-1 capacity and survives one disk, but small writes cost four I/Os and a rebuild reads every surviving disk, which is slow and risky on big drives. RAID 10 (striped mirrors) gives half the capacity, better write performance and fast rebuild. RAID protects against disk failure only; deletion, corruption, bugs, ransomware and site loss replicate instantly.

?? Why can't Spark just `rename` its output directory on S3 to commit a job?
An object store has no rename: it is a copy of every object followed by a delete, which is slow and not atomic. That is why committers for object stores use different protocols (manifests or table formats) instead of the directory-rename trick that works on HDFS or local disks.

?? Snapshot versus backup?
A snapshot is a cheap, instant point-in-time view held by the same storage: good for quick rollback, lost if the storage fails. A backup is an independent copy, ideally off-site (3-2-1: three copies, two kinds of storage, one off-site), and it is only a backup once you have tested a restore.

?? You deleted a production file by mistake. What do you do?
Stop writes to that file system first, since new writes overwrite freed blocks. Check snapshots and backups, which are the reliable route. Only then consider recovery from an image of the disk. Deletion removes the name and frees the blocks but does not erase the bytes until they are reused.

## I/O and networking

?? Character device versus block device? Major and minor numbers?
A character device transfers a stream of bytes and is usually not cached (terminals, `/dev/null`). A block device is accessed in fixed-size blocks, is cached and supports random access (disks). The major number identifies the driver, the minor number which device that driver should use. Network interfaces have no `/dev` file; they are reached through sockets.

?? Why does a background job die when you close your SSH session, and how do you avoid it?
The terminal closes and the kernel sends `SIGHUP` to the session's processes, which terminates them by default. Use `nohup`, a terminal multiplexer (`tmux`), `setsid`, or better a systemd service or timer.

?? `select` versus `poll` versus `epoll`?
All three wait for readiness on many descriptors. `select` uses bitmaps, is capped at 1,024 descriptors by `FD_SETSIZE` and must be rebuilt each call. `poll` takes an array and has no cap but still copies and scans everything each call. `epoll` keeps the set in the kernel and returns only ready descriptors, so the cost follows the number of active connections, not the total.

?? What is `io_uring` and how does it differ from `epoll`?
A Linux asynchronous I/O interface built on two ring buffers shared between user space and the kernel: the submission queue (written by the program) and the completion queue (written by the kernel). It can submit many operations, including file I/O, with few or no system calls, and each request carries `user_data` so completions can be matched. `epoll` only reports readiness; you still make the `read` call. It has a large attack surface, so hardened environments often restrict it.

?? Why is Kafka fast?
Sequential appends to log files (disks and the page cache like sequential access), batching, and zero-copy reads: consumers are served from the page cache with `sendfile`, so data goes from cache to the network card without passing through user space.

?? What is the C10K problem and how was it solved?
Serving ten thousand concurrent connections on one machine when the standard design used one process or thread per connection. It was solved with event-driven I/O (`epoll`, `kqueue`), non-blocking sockets, and designs such as nginx workers (one event loop per core).

?? A client cannot connect to port 8080 on your server. How do you investigate?
Check the service listens on the right address and port (`ss -tlnp`; `127.0.0.1` is local only, `0.0.0.0` is all IPv4). Test locally with `curl`. Then check the firewall and security groups. "Connection refused" means the host answered with a reset because nothing listens; a timeout means packets were dropped (firewall or routing).

?? Why use `getent hosts` rather than `dig` to debug a name lookup in an application?
`getent` follows the same path as programs (`/etc/nsswitch.conf`: `/etc/hosts`, then DNS), while `dig` queries DNS only, so it can succeed where the application fails.

## Administration and systemd

?? What does `systemctl enable` do, and how is it different from `start`?
`enable` creates a symlink from the unit's `[Install]` target (for example `multi-user.target.wants/`) so it starts at boot; it does not start it now. `start` runs it now but does not persist across a reboot. `enable --now` does both.

?? Your unit file changed but the service behaves as before. What did you forget?
`systemctl daemon-reload` to re-read unit files, then `systemctl restart name`, because a running process keeps its old settings.

?? A service keeps restarting. How do you investigate?
`systemctl status` for the last exit code and recent log lines; `journalctl -u name -b` for the full story; check the restart counter, the `Restart=` policy and start-rate limits (`StartLimitBurst`). After fixing the cause, `systemctl reset-failed` clears the limit.

?? A cron job runs by hand but not from cron. Why?
Almost always the environment: a different `PATH`, missing variables, a different working directory or shell, or output that went nowhere. Also `%` in a crontab line means newline and must be escaped. Use absolute paths and log output. To stop overlap, use `flock -n` or a systemd timer.

?? Write a cron expression for 02:30 on weekdays, and the systemd equivalent.
`30 2 * * 1-5` and `OnCalendar=Mon..Fri *-*-* 02:30`. A timer with `Persistent=true` also runs once after boot if the machine was off at the scheduled time.

?? A service started by systemd has a 1,024 file descriptor limit although `limits.conf` says 65536. Why?
`limits.conf` is applied by `pam_limits` at login sessions, and systemd services do not log in through PAM. Set `LimitNOFILE=65536` in the unit and restart. Check the real value in `/proc/PID/limits`.

?? A service logs "too many open files". What do you check?
The process's actual limit in `/proc/PID/limits`, its usage (`ls /proc/PID/fd | wc -l`), whether descriptors leak (growing count, sockets in `CLOSE_WAIT`), and the system-wide limit. Raise `LimitNOFILE` if the need is real. It is errno 24, `EMFILE`.

?? You added a 500 GB disk to a running server. Make it usable.
Find it with `lsblk`; optionally partition with GPT; `mkfs.ext4` or `mkfs.xfs`; create the mount point; mount it; add a line to `/etc/fstab` using the UUID with `nofail` (so a missing disk does not drop boot to emergency mode); run `mount -a` to test the line; check with `df -h`.

?? What is idempotency and why does it matter in configuration management?
An operation that gives the same end state however many times it runs. It makes re-running safe, lets you converge drifted servers and repair half-applied changes. Ansible's `command` and `shell` break it unless you add `creates:`, `removes:` or `changed_when:`.

## Performance and troubleshooting

?? The server is slow. Which commands do you run first?
`uptime` for the load trend, then `vmstat 1` to see the run queue (`r`), blocked tasks (`b`), swap (`si`/`so`) and the user, system, idle and wait split; then `top` or `pidstat` to find the busy processes, `iostat -x 1` for disks, `free -m` for memory and `ss -s` for sockets. Decide whether the bottleneck is CPU, memory, disk or network, then go deeper on that resource with `perf`, `strace` or `bpftrace`.

?? Load average is 20 on an 8-core server. Is it overloaded?
Not necessarily. Linux load counts runnable tasks and tasks in uninterruptible sleep (usually I/O), so it may be blocked disk tasks rather than CPU. Check `vmstat`: high `r` means CPU saturation, high `b` and `wa` mean storage. A rising 1-minute figure above the 15-minute figure means it is getting worse.

?? `top` shows 40 percent CPU but load is 30. What next?
Suspect tasks in uninterruptible sleep. Run `vmstat 1` (look at `b` and `wa`), `iostat -x 1`, `/proc/pressure/io`, and use `ps` with `stat` and `wchan` to see what they wait on.

?? A disk shows 100 percent `%util` in `iostat`. Is it saturated?
On a spinning disk, probably. On an SSD or NVMe device not necessarily: `%util` only says at least one request was in flight, and the device serves many at once. Judge by `await` (latency) and `aqu-sz` (queue size).

?? A process is at 100 percent of one core. How do you find out why?
`top -H` to find the busy thread and whether the time is user or system. Then profile: `perf record -F 99 -g -p PID`, render a flame graph, and look at the widest frames. Use `strace -c` to see which system calls dominate if it is system time.

?? What does a flame graph show?
Width is the share of samples in which a function was on the stack (relative time); vertical position is stack depth, with the entry point at the bottom and the running function at the top. A CPU flame graph cannot explain a slow service at 5 percent CPU: that time is spent waiting, so you need an off-CPU or wall-clock profile.

?? A process seems hung. How do you find out why?
Check its state with `ps -o stat,wchan` or `/proc/PID/status`: `R` is spinning, `S` is sleeping, `D` is waiting on I/O. Look at `/proc/PID/stack` and `wchan`, then `strace -p PID` to see the blocked system call, `lsof -p PID` for files and sockets, and thread stacks with `gdb` or `jstack`.

?? A service starts on your laptop but dies on the server with no message. How can `strace` help?
`strace -f -o out.txt ./service`, then search for `-1 ENOENT` and `-1 EACCES`. The last failing `openat` or `connect` before exit usually names the missing file, certificate or permission.

?? What is eBPF and why is it safe?
A sandboxed virtual machine inside the Linux kernel. User space submits a small program; the verifier checks that it terminates and only accesses allowed memory before it runs. It lets you trace kernel and user functions with low overhead (`bpftrace`, `biolatency`, `biosnoop`). Tracepoints are stable interfaces; kprobes attach to internal functions that change between kernel versions.

?? A C service crashed in production with no logs. What do you do?
Check whether core dumps were enabled (`ulimit -c`, `core_pattern`, `coredumpctl list`). Open the core with `gdb binary core` using the exact binary and symbols, run `bt` and `bt full`, and check `dmesg` for the fault address. Exit 139 means SIGSEGV; 134 means SIGABRT.

?? Writes fail with "No space left on device" but `df -h` shows 40 percent free. Why?
Probably inodes: check `df -i`. Other causes: a quota, a full thin pool, or reserved blocks. `du --inodes -x /data | sort -rn | head` finds the directory with millions of files.

?? `df` shows 100 percent but `du` adds up to much less. Why?
`df` counts allocated blocks; `du` walks directory names. Usually a deleted file is still held open by a process: `lsof +L1` (or `ls -l /proc/*/fd | grep deleted`) finds it. Restart the process, or truncate through the descriptor with `: > /proc/PID/fd/N`. The other common cause is data hidden under a mount point, found by unmounting or bind-mounting the parent. `du -x` stays on one file system so totals are comparable.

?? How do you benchmark a disk correctly?
Decide what matters (IOPS, throughput, latency at a queue depth) and use `fio` with a matching block size, queue depth, read/write mix and `--direct=1` to bypass the page cache; otherwise you measure RAM. Run long enough to pass cache effects, and report latency percentiles (p50, p99, p99.9), not only the average. By Little's law, 100k IOPS at queue depth 32 means about 320 µs average latency.

?? Your benchmark shows a 4 percent improvement. Do you believe it?
Not yet. Measure the run-to-run variation of the unchanged system, interleave repeated runs of both versions, compare medians and spread, and make sure nothing else changed (CPU frequency, cache state, noisy neighbours).

## Containers and virtualisation

?? What is a container, technically?
A normal Linux process (or group) started in its own namespaces (pid, mount, network, uts, ipc, usually cgroup, optionally user) and limited by cgroups, with a root file system assembled from image layers. There is no second kernel: `uname -r` inside a container shows the host's kernel.

?? Why does it matter that the container's main process is PID 1?
It is the first process in a new pid namespace, so it must reap orphaned children (or zombies pile up) and the kernel gives it no default signal handlers: a `SIGTERM` it does not handle is ignored. Use an init such as `tini` (`docker run --init`) or make the application handle signals.

?? A container writes heavily to its root file system and is slow. Why?
The root is an overlay (read-only layers plus a copy-on-write upper layer). The first write to a file in a lower layer copies the whole file up, and overlay adds overhead. Put hot data (databases, logs, scratch) on a volume.

?? Containers versus VMs: which is more secure and why?
A VM, by default. The boundary is the hypervisor's narrow interface and each guest has its own kernel. Containers share the host kernel, so a kernel vulnerability can reach every tenant. Containers start faster and pack denser because there is no OS to boot. Give three hardening steps: run as non-root, drop capabilities and use seccomp, use a read-only root file system (and `no-new-privileges`).

?? Your company runs customer-submitted Python code. Containers, VMs or something else?
Not plain containers on a shared kernel, because the code is untrusted. Use a micro-VM (Firecracker, Kata) or gVisor per job or tenant, with no host mounts, restricted networking, resource limits and a short lifetime.

?? KVM versus QEMU? What is a micro-VM?
KVM is the in-kernel component that lets the CPU run guest code directly (`/dev/kvm`); QEMU is the user-space program that creates the VM and emulates devices. A micro-VM has a minimal device model and a stripped guest kernel, so it boots in about a hundred milliseconds and costs a few MiB; AWS Lambda uses Firecracker this way.

?? What happens when you run `docker run nginx`?
The CLI calls the Docker API; `dockerd` pulls the image if needed and builds a spec; containerd creates an overlayfs snapshot and starts a shim; `runc` creates the namespaces and cgroup, sets up the root file system and starts the process, then exits. The shim stays as the parent of the container's main process, which is why you can restart `dockerd` without stopping containers.

?? Why is access to `/var/run/docker.sock` equivalent to root?
The daemon can create containers with any options, including a privileged one that mounts the host's root file system. Whoever can talk to the socket can read and write any host file.

?? Kubernetes: CPU requests versus limits, and what are the QoS classes?
The request is used for scheduling and becomes `cpu.weight` (a share under contention); the limit becomes `cpu.max` (a hard cap, throttled). Memory limits become `memory.max` and exceeding them causes an OOM kill. Guaranteed pods (requests equal limits) are least likely to be killed; Burstable are in between; BestEffort go first.

?? A pod restarts with exit code 137. How do you find the cause?
`kubectl describe pod` and look at the last state: `OOMKilled` means it exceeded its memory limit (check heap, off-heap and per-thread stacks for a JVM, or raise the limit). Other causes are a failed liveness probe followed by a kill, or node pressure eviction. Then check `kubectl top`, events, and the node's `dmesg`.

## Other operating systems

?? How does process creation differ between Linux and Windows?
Linux uses `fork` (clone the caller, copy-on-write) and `exec` (replace its program), so a shell can set up redirections between the two. Windows uses `CreateProcess`, which creates a process running a given program in one step, with no fork. A Windows process is a container for threads; the thread is the unit of scheduling.

?? WSL1 versus WSL2?
WSL1 translates Linux system calls to NT calls with no Linux kernel: fast access to Windows drives, incomplete compatibility. WSL2 runs a real Microsoft-built Linux kernel in a lightweight VM: full compatibility and native ext4 speed inside the VM, slower access to `/mnt/c`. Keep source code on the Linux side.

?? How is the Android security model different from desktop Linux?
On desktop Linux all of a user's programs run with that user's rights. On Android each app gets its own Linux user ID and private data directory, narrowed further by SELinux and seccomp, and sensitive resources need permissions. Zygote forks each new app from a preloaded process so startup is fast and memory is shared copy-on-write.

?? Hard versus soft real-time? Why is stock Linux not hard real-time?
Hard real-time means a missed deadline is a failure, so you need a proven worst-case latency. Stock Linux has unbounded worst cases (long kernel paths, interrupts, page faults). PREEMPT_RT and real-time classes narrow it, but "real-time" means a bounded worst case, not "fast".

?? Compare isolation in containers, VMs, unikernels and WebAssembly.
A VM uses hardware virtualisation and its own kernel: strong but heavy. A container shares the host kernel and relies on namespaces, cgroups and filters: light but a weaker boundary. A unikernel links one application with a minimal library OS into a single-purpose VM image: small, with no `fork` or shell. Wasm runs sandboxed bytecode that can only call functions the host gives it (WASI handles), so it is capability-based and starts in milliseconds.

## Data and AI infrastructure on the OS

The `osdata` section covers how the page cache, memory limits, file descriptors and NUMA explain the behaviour of data systems. Read that section for the measured examples behind each answer.

?? Why are Parquet and Kafka reads fast?
Both rely on the page cache and sequential I/O. Kafka appends to log segments and serves consumers from cache with `sendfile`. Columnar files let an engine read only the needed columns in large sequential chunks, and the kernel's read-ahead keeps the disk busy ahead of the reader. A second scan of a recently read file is served from RAM, so benchmark with a cold cache or you measure memory.

?? Why does a Spark executor get `OOMKilled` even though the JVM heap is below its maximum?
The container limit covers the whole process: heap, but also off-heap memory, thread stacks, metaspace, direct buffers and native libraries. The JVM's heap setting is one part of that total; when the sum reaches the cgroup's `memory.max`, the kernel kills the process (exit 137) while the JVM sees no `OutOfMemoryError`. Leave headroom (Spark's memory overhead setting) and check `memory.stat`.

?? Which host settings do you check before running Kafka or a database?
The file descriptor limit (`LimitNOFILE` for a systemd service), `vm.swappiness` (low, so hot anonymous memory stays in RAM), the dirty page ratios (so write-back does not stall writers in bursts), the file system (XFS or ext4), and whether transparent huge pages suit the database. Each change goes in `/etc/sysctl.d/` or the unit file and is checked in `/proc`.

?? A broker's disk is full but `du` finds little. What do you check?
Deleted-but-open files (`lsof +L1`), then inodes (`df -i`), then whether log segments are being retained longer than intended. Fix the retention or rotation, not just the symptom.

?? Why does NUMA matter for a database or an ML job?
Memory bandwidth and latency depend on which socket holds the data. A thread on one node that works on memory allocated on another pays remote-access cost, and first-touch allocation can put a big buffer on the wrong node. Pinning threads and memory together (`numactl`) and choosing instance types with enough local bandwidth can matter more than core count. Local SSD versus network disk is the same kind of decision for storage.

?? How does a container get a GPU?
The NVIDIA driver lives on the host; the container toolkit mounts the device files and driver libraries into the container at start, so the container needs only the CUDA user-space libraries. `nvidia-smi` on the host shows processes and memory per GPU.

?? How do you run Airflow, dbt or cron-style jobs safely on Linux?
Use a dedicated service account without a login shell, store secrets outside the code with restricted permissions (not in world-readable files or command lines), send logs to the journal or rotated files, prevent overlapping runs (`flock` or timers), set resource limits with cgroups, and alert on failures instead of relying on email from cron.

## Scenario and system-design questions

?? Scenario: a process was killed by the OOM killer. Walk me through it.
Confirm with `dmesg -T | grep -i 'killed process'` or the cgroup's `memory.events` (`oom_kill`). Read the log lines: which process, its RSS, whether the limit was the cgroup's or the machine's. Decide leak or limit: watch anonymous RSS over time, and take heap profiles. Fix the leak, bound the cache, or raise the limit and set requests equal to limits for critical pods. Consider `oom_score_adj`, swap or zram as a cushion, and alerts on memory pressure before the kill.

?? Scenario: a deploy script hangs while a database server restarts; `ps` shows `D` state. What is going on?
The processes wait in uninterruptible sleep, usually for I/O on a stuck device or network file system. Signals will not help until the wait ends. Check `dmesg`, `iostat`, the NFS server and mount state; find the blocking resource with `wchan`; restore it or (as a last resort) lazily unmount. Avoid hard-mounting critical paths from flaky servers, or use timeouts.

?? Scenario: the service is slow only every few minutes. How do you find out why?
Look for something periodic: `cron` or timers, log rotation, garbage collection pauses, write-back bursts (dirty pages flushed), throttling at each 100 ms period, a noisy neighbour (steal), or a backup. Correlate timestamps across `vmstat 1`, `iostat -x`, `cpu.stat` and application logs; use `biolatency` or `perf` during one occurrence.

?? Scenario: after a kernel or image update a service cannot bind to its port. What do you check?
`ss -ltnp` to see if something else holds the port, the service's address and `SO_REUSEADDR`, privileged-port rules for ports below 1024 (capabilities or `setcap`), the firewall, and SELinux or AppArmor denials in the audit log.

?? Design: a log shipper on each host must not lose data when it crashes or the disk fills. How would you build it at the OS level?
Read from files with saved offsets so it can resume after a crash, and write offsets with the safe replace pattern (temp file, `fsync`, rename). Bound its disk buffer and choose a drop policy. Handle log rotation by following inodes or names and reopening. Limit memory and CPU with cgroups and use `Restart=on-failure` in systemd. Export metrics for lag, so you know about trouble before data is lost.

?? Design: a multi-tenant platform runs customers' batch jobs on shared machines. How do you isolate them?
Untrusted code needs strong isolation: micro-VMs or gVisor, or a VM per tenant, not plain containers. Use cgroups for CPU, memory, I/O and pids limits, network policy, read-only root file systems, no host mounts, user namespaces, seccomp profiles, and short-lived workers with quotas on disk. Monitor for throttling and OOM kills per tenant.

?? Design: build a key-value store that survives a crash. What OS features do you rely on?
A write-ahead log: append each update to a file with a checksum, `fsync` the log (batching commits to amortise the cost), then update memory. On restart, replay the log up to the last valid record. Compact by writing a new snapshot file, `fsync` it, rename it atomically and `fsync` the directory. Know that `write` alone is not durable, that some drives need a full flush (`F_FULLFSYNC` on macOS), and that a file system with checksums can detect silent corruption.

?? Design: a server must handle 100,000 mostly idle connections. What do you change?
Use an event loop (`epoll`) with non-blocking sockets, or one loop per core as nginx does, rather than a thread per connection. Raise the descriptor limits (`LimitNOFILE`, `fs.file-max`), the listen backlog (`somaxconn`), and check ephemeral ports and conntrack table sizes. Keep per-connection memory small, handle partial reads and writes, and never block the loop.

?? What would you monitor on every Linux server, and why?
CPU (utilisation, run queue, steal), memory (available, swap-in rate, OOM kills, pressure), disk (latency, queue, space and inodes), network (errors, retransmits, socket counts), file descriptors, and process and service state. These cover utilisation, saturation and errors for each resource, so an alert points to a resource before users report slowness.

## Wrap-up

### How to practise these answers

Pick ten questions at random, answer each out loud in under a minute, then compare with the model answer. Mark the ones where you missed the mechanism (not just a word) and reread the section named in the heading. For the scenario and coding questions, reproduce the commands on a Linux VM or container rather than only reading them: the answers are much easier to recall once you have seen the real output.

### What comes next

This is the last question bank. Turn the answers into muscle memory by building the projects in the hands-on labs section, and keep the cheat sheets at the end of each earlier section for a last read before an interview.
