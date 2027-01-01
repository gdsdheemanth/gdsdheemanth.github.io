This section is about the two things every running program is made of: **processes** and **threads**. It assumes you have read the earlier sections: you know what the kernel is and what a system call is (the introduction), you can work in a Linux shell, and you can read and compile a small C program that calls `read`, `write` and `fork` (the section on programming the OS). If you have ever wondered why a Spark executor is a JVM with many threads, why PySpark starts separate Python worker processes, or why `ps` shows a process with state `Z`, this section answers it.

**What you will be able to do afterwards**

- Describe what the kernel stores for a process (address space, registers, open files, state) and read the same facts from `/proc/PID/status`.
- Explain `fork`, copy-on-write, `exec` and `wait`, write a correct fork-exec-wait program, and say when `posix_spawn` or `vfork` is the better tool.
- Create, recognise and clean up zombies and orphans, and explain process groups, sessions and why a daemon calls `setsid`.
- Choose between pipes, shared memory, message queues, sockets and signals for a given job.
- Explain what a context switch saves and restores, why it costs more than its instruction count suggests, and measure one.
- State exactly what threads share and what they keep private, write a correct `pthread` program, and explain how the JVM, Python, Go and `asyncio` map their concurrency onto OS threads.
- Answer the classic interview questions on all of the above with numbers you have measured yourself.

**The big picture.** The kernel gives each program the illusion of owning the machine. A **process** is that illusion: a private address space (its own view of memory), a set of open files, an identity (a process ID, PID) and some scheduling state. A **thread** is one flow of execution inside a process: a program counter, registers and a stack, while sharing the process's memory and files with its sibling threads. The kernel schedules threads (on Linux it schedules one kind of object, the "task", and both processes and threads are tasks). Creating a process gives you isolation at a price; creating a thread gives you cheap sharing at a different price: you must now protect shared data yourself. Most of the design choices you meet later (pre-fork web servers, thread pools, async event loops, containers) are positions on this one trade-off between isolation and sharing.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Run the examples. Every C program in this section is complete and was compiled with `clang -Wall` on a Mac and run. Linux-only facts (`/proc`, states shown by `ps` inside a container, the Linux VM behind Docker) were checked on a real Linux 6.8 kernel and are marked as such. Where macOS and Linux differ, the text says so.

## Processes

A process is the unit of isolation: one program in execution, with its own memory and its own set of resources. This group covers what the kernel keeps for it, how processes are born with `fork` and `exec`, how they die and have to be cleaned up, how they exchange data when isolation gets in the way, and what it costs the CPU to switch between them.

The first four topics are about the *life cycle and the plumbing*. The fifth is about the *price* the hardware charges for running many processes on few cores, and it leads directly into the scheduling section that follows this one.

[[fig:procs_states]]

### What a process is: address space, PCB, registers and lifecycle states

::: plain
A program is a recipe in a cookbook. A **process** is a cook actually making that recipe right now: with their own counter space (memory), their own open cupboards (files), a name tag (the PID) and a note on the wall saying what they are doing at this moment (cooking, waiting for the oven, or finished). Two cooks can make the same recipe at once without getting in each other's way, because each has a separate counter. The kernel keeps a clipboard for every cook, called the **process control block**, so it can pause one, serve another and come back to the first exactly where it left off.
:::

**Program versus process.** A program is a file on disk (an executable such as `/usr/bin/python3`). A process is what you get when the kernel loads that file and starts running it. Run the same program twice and you get two processes with two PIDs. A process is not a CPU: there are usually far more processes than cores, and most of them are asleep.

**The address space.** Each process sees its own **virtual address space**: a range of addresses that the hardware and kernel map to real memory (the memory section covers how). Laid out from low to high addresses you find: the program's code (the "text" segment), initialised and zero-initialised global variables, the **heap** (memory from `malloc`, growing up), shared libraries and memory-mapped files, and the **stack** (function calls and local variables, growing down). Two processes can both use the address `0x1000` and never collide, because the mapping differs. That is the isolation: one process cannot even name another's memory.

**The process control block (PCB).** The kernel needs somewhere to record everything about a process that is not in its memory. That record is the PCB. On Linux it is a C structure called `task_struct`. It holds, among other things:

| Item | What it is for |
|---|---|
| PID, parent PID, group and session IDs | Identity and family tree |
| State | Running, ready, sleeping, stopped, zombie |
| Saved registers and program counter | Where to resume when the process gets the CPU back |
| Memory map | Pointers to the page tables and the list of mapped regions |
| Open file table | File descriptors: numbers that refer to files, pipes and sockets |
| Credentials | User and group IDs, capabilities (what the process may do) |
| Scheduling data | Priority, how much CPU it has used, which CPUs it may run on |
| Signal state | Which signals are pending, blocked, or have handlers |
| Accounting | CPU time, page faults, context switches |

**Lifecycle states.** Every process is in one of a few states, and the kernel moves it between them (see the figure above).

- **Ready**: could run right now, waiting in the run queue for a CPU.
- **Running**: executing on a CPU.
- **Blocked** (also "waiting" or "sleeping"): cannot run until something happens, such as a disk read finishing, a network packet arriving, a lock being released or a timer firing.
- **Zombie**: has exited, but its parent has not yet collected its exit status. Only the PCB entry remains.

Textbooks also draw "new" and "terminated". Linux's `ps` uses one-letter codes, and you should know them by heart:

| Code | Meaning |
|---|---|
| `R` | Running or runnable (on a CPU or in the run queue) |
| `S` | Interruptible sleep: waiting for an event, a signal can wake it |
| `D` | Uninterruptible sleep: waiting inside the kernel, usually for disk or NFS; signals (even `kill -9`) wait until it finishes |
| `T` | Stopped by a signal (`Ctrl+Z`) or by a debugger |
| `Z` | Zombie: exited, not yet reaped |

On macOS, `ps` shows similar letters (`R`, `S`, `U` for uninterruptible, `T`, `Z`), with extra flag characters after them.

**Reading a process from `/proc` (Linux).** Linux exposes each process as a directory `/proc/PID`. It is not a real directory on disk: the kernel generates the text when you read it. The process asking about itself is `/proc/self`. This ran inside a Linux container:

```bash
grep -E "^(Name|State|Pid|PPid|Threads|VmSize|VmRSS|voluntary_ctxt_switches|nonvoluntary_ctxt_switches)" /proc/self/status
```

```text
Name:	grep
State:	R (running)
Pid:	7
PPid:	1
VmSize:	    3380 kB
VmRSS:	    1464 kB
Threads:	1
voluntary_ctxt_switches:	0
nonvoluntary_ctxt_switches:	0
```

`VmSize` is the size of the address space (virtual), `VmRSS` is how much of it is really in RAM right now (resident set size). The process asking was `grep` itself, in state `R`, because it was running while reading. Other files worth knowing: `/proc/PID/cmdline` (arguments), `/proc/PID/fd/` (one link per open file), `/proc/PID/maps` (the memory map), `/proc/PID/limits` and `/proc/PID/stack` (kernel stack, root only). macOS has no `/proc`: use `ps`, `lsof -p PID` and `vmmap PID` instead.

> **Pitfall:** A process in state `D` cannot be killed, not even with `kill -9`, until its I/O completes. A pile of `D` processes usually means a stuck disk, a dead NFS server or a broken storage driver, not a bug in the processes themselves. Look at what they wait on (`cat /proc/PID/wchan`, or `cat /proc/PID/stack` as root), then fix the storage.

> **Tip:** `ps -eo pid,ppid,stat,comm` works on both Linux and macOS and gives you the family tree and state in one line per process. `pstree` (Linux; `brew install pstree` on a Mac) draws it as a tree.

::: deeper
**PID limits and PID reuse.** PIDs are small integers that the kernel hands out and later reuses. On the Linux VM used for this guide, `/proc/sys/kernel/pid_max` is `4194304`, and `/proc/sys/kernel/threads-max` is `46939` (a limit that depends on RAM, so your number will differ). On the Mac used here, `sysctl kern.maxproc` gives `4000` in total and `kern.maxprocperuid` gives `2666`. Because PIDs are reused, a script that saves a PID and signals it later may hit a different, new process. Linux added **pidfds** (`pidfd_open`, Linux 5.3) so a program can hold a stable handle to a process rather than a number.

**What the kernel does on a state change.** A process goes from running to blocked when it makes a system call that cannot finish immediately (`read` on an empty pipe, `accept` with no client) or waits on a lock. The kernel puts it on a wait queue for that event and picks another ready task. When the event happens (a disk interrupt, a packet), the kernel moves the process back to ready. A running process goes back to ready when its time slice ends and the scheduler preempts it (the scheduling section covers how the choice is made).

**Counting what the kernel charges you for.** Both `VmRSS` and the `ps` column `RSS` count pages, including shared ones, so adding up RSS over many processes overstates real use. `PSS` (proportional set size, in `/proc/PID/smaps_rollup`) divides shared pages among the processes that map them and adds up correctly. The memory section returns to this.

> **Interview:** "What is the difference between a program and a process?" A program is a passive file (code and data on disk). A process is an instance of it in execution: it has a PID, a private virtual address space, open files, registers, and a state the kernel tracks in its process control block. One program can back many processes at once.

> **Interview:** "What does the OS keep in a PCB and why?" Everything needed to stop the process and later resume it as if nothing happened (saved registers and program counter, memory map, state), plus what it needs to manage it (PID and parent, open files, credentials, scheduling priority, accounting). Without the saved context, the kernel could not share one CPU among many processes.
:::

::: check
?? What is the difference between a process being blocked and being ready?
A ready process can run but is waiting for a CPU. A blocked process cannot run even if a CPU is free, because it waits for an event such as I/O completion or a lock. Only ready processes are in the scheduler's run queue.

?? A process shows state `D` and `kill -9` does nothing. Why, and what do you do?
`D` means uninterruptible sleep: the process is inside the kernel waiting for I/O (disk, NFS) and will not process signals until that wait ends. Fix the cause, for example the unresponsive storage or mount, since killing the process will not help.

?? Where would you look on Linux to see a running process's memory use, thread count and open files?
`/proc/PID/status` (RSS, thread count, context switches), `/proc/PID/fd/` for open files and `/proc/PID/maps` for the memory map; `ps`, `top` and `lsof -p PID` read the same data.
:::

::: resources
- Book: [OSTEP: The Abstraction: The Process](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-intro.pdf) · free chapter on processes, states and the process list
- Docs: [proc_pid_status(5) man page](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html) · every field of `/proc/PID/status` explained
- Docs: [proc(5) man page](https://man7.org/linux/man-pages/man5/proc.5.html) · the whole `/proc` file system
- Video: [Process Control Block (Neso Academy)](https://www.youtube.com/watch?v=4s2MKuVYKV8) · short lecture on what a PCB holds
- Video: [Process State (Neso Academy)](https://www.youtube.com/watch?v=jZ_6PXoaoxo) · the state diagram step by step
- Article: [Julia Evans: What even is a container?](https://jvns.ca/blog/2016/10/10/what-even-is-a-container/) · a friendly look at processes, `/proc` and what a container is made of
- Video: [Lecture 2: Processes, Threads and Address Spaces (CS 162, UC Berkeley)](https://www.youtube.com/watch?v=KRenWKpfGo4) · full university lecture on processes and address spaces
:::

### Process creation: fork, copy-on-write, exec and clone

::: plain
Imagine a photocopier that can copy an entire office, desks and papers included, in an instant. That is `fork`: you get a twin who remembers everything you knew. The trick that makes it fast is that the photocopier does not really copy the papers until someone writes on one (copy-on-write). The twin then usually walks to a different desk and swaps everything for a new job (`exec`): same person number, entirely different work. Together they are how Unix starts every program.
:::

**`fork`: one call, two returns.** `fork()` creates a new process that is a near-exact copy of the caller: same code, same memory contents, same open files, same current line. It returns twice: in the parent it returns the child's PID, in the child it returns `0`, and on failure it returns `-1`. That return value is how each process knows which it is.

```c
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

int main(void) {
    int x = 10;
    printf("before fork, pid %d\n", (int)getpid());
    fflush(stdout);                   /* flush first, or the buffer is copied too */
    pid_t pid = fork();
    if (pid < 0) { perror("fork"); return 1; }
    if (pid == 0) {
        x = 99;                       /* changes the child's copy only */
        printf("child : pid differs from parent, x=%d\n", x);
        fflush(stdout);
        _exit(7);
    }
    int status;
    waitpid(pid, &status, 0);
    printf("parent: x=%d, child exited with code %d\n", x, WEXITSTATUS(status));
    return 0;
}
```

Compiled with `clang -Wall -o fork1 fork1.c` and run (the PID changes every run):

```text
before fork, pid 8248
child : pid differs from parent, x=99
parent: x=10, child exited with code 7
```

The child set `x` to 99 and the parent still sees 10: after a fork the two processes have separate memory. `waitpid` makes the parent sleep until the child exits and hands back its exit status.

**The buffered-output trap.** Two lines in that program (`fflush`) matter. The C library keeps `printf` output in a buffer in user memory and writes it only when the buffer fills, on a newline if the output is a terminal, or at exit. `fork` copies that buffer too. This program prints `hello` with no newline, forks, then prints ` bye`:

```c
#include <stdio.h>
#include <unistd.h>
#include <sys/wait.h>
int main(void) {
    printf("hello");            /* no newline, stays in the stdio buffer */
    fork();
    printf(" bye\n");
    while (wait(NULL) > 0) {}
    return 0;
}
```

```text
hello bye
hello bye
```

Both processes inherited the unflushed `hello` and each printed it. The opposite bug also happens: a child that ends with `_exit` (which skips flushing the stdio buffers) loses output it printed but never flushed. A first draft of the program above lost the child's `printf` line for exactly that reason. Call `fflush` before `fork`, and either `fflush` before `_exit` in the child or call `exit` (which flushes) when the child did stdio work.

**`exec`: replace the program.** `fork` alone only makes copies of the same program. To run a different program, the child calls one of the `exec` family (`execl`, `execlp`, `execv`, `execve`...). `exec` does not create a process: it throws away the caller's memory image and loads a new program into the *same* process. The PID stays, open files stay (unless marked close-on-exec), and the function never returns on success.

```c
#include <stdio.h>
#include <unistd.h>
int main(void) {
    printf("before exec: pid %d\n", (int)getpid());
    fflush(stdout);
    execl("/bin/sh", "sh", "-c", "echo \"after exec : pid $$\"", (char *)NULL);
    perror("execl");       /* only reached if exec failed */
    return 1;
}
```

```text
before exec: pid 30679
after exec : pid 30679
```

The PID did not change: the same process now runs `sh`. A shell is a loop that reads a line, calls `fork`, calls `exec` in the child and `wait` in the parent. The usual pattern is `fork`; in the child `execlp("echo", "echo", "hello from the new program", (char *)NULL)` followed by `perror` and `_exit(127)` if `exec` fails; in the parent `waitpid`. I ran exactly that: the child printed `hello from the new program` and the parent saw exit code 0. Always check for `exec` failing, and use `_exit`, not `exit`, in that branch so the child does not run the parent's cleanup code twice.

[[fig:procs_fork]]

**Copy-on-write (COW): why fork is cheap.** Copying a 2 GiB process would be slow and usually wasted, since the child often calls `exec` straight away. So the kernel copies only the **page tables** (the maps from virtual to physical pages), marks every writable page read-only in both processes, and lets them share the physical pages. When either process writes to a shared page, the CPU raises a page fault, and the kernel makes a private copy of that one page for the writer. Measure it on your Mac:

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/resource.h>
#include <sys/wait.h>
#define MB (1024 * 1024)
static long faults(void) { struct rusage r; getrusage(RUSAGE_SELF, &r); return r.ru_minflt; }
int main(void) {
    size_t size = 200 * MB;
    long page = sysconf(_SC_PAGESIZE);
    char *p = malloc(size);
    memset(p, 1, size);                      /* parent touches every page */
    pid_t pid = fork();
    if (pid == 0) {
        long f0 = faults();
        for (size_t i = 0; i < size; i += page) p[i] = 2;   /* one byte per page */
        long f1 = faults();
        printf("child: %ld page faults while writing 200 MB (%ld pages of %ld bytes)\n",
               f1 - f0, (long)(size / page), page);
        fflush(stdout);
        _exit(0);
    }
    waitpid(pid, NULL, 0);
    printf("parent: first byte still %d\n", p[0]);
    return 0;
}
```

```text
child: 12800 page faults while writing 200 MB (12800 pages of 16384 bytes)
parent: first byte still 1
```

One fault per page, exactly: each first write copied one page, and the parent's data stayed intact. Apple Silicon Macs use 16 KiB pages; most Linux x86-64 machines use 4 KiB, which would give 51,200 faults for the same loop. The cost of `fork` itself is not free: it grows with the number of page-table entries to copy. I measured `os.fork()` from Python on the Linux VM: about 191 microseconds for a small process and about 10.8 milliseconds with 2 GiB resident. On the Mac, the same 2 GiB test did not slow `fork` at all (about 0.55 ms versus 0.64 ms small), so do not assume the Linux numbers hold on macOS.

**`posix_spawn` and `vfork`: when you only want to run another program.** If the child will `exec` immediately, copying any page tables is wasted work. `vfork` (older) lets the child borrow the parent's address space and suspends the parent until the child calls `exec` or `_exit`. `posix_spawn` is the portable, safer wrapper: one call that creates the child and runs the new program.

```c
char *argv[] = {"echo", "spawned", NULL};
int rc = posix_spawnp(&pid, "echo", NULL, NULL, argv, environ);   /* <spawn.h> */
if (rc != 0) { fprintf(stderr, "posix_spawnp failed: %d\n", rc); return 1; }
waitpid(pid, &status, 0);
```

Wrapped in a complete program, this printed `spawned` and the parent saw exit code 0. Note that `posix_spawn` returns an error number (it does not set `errno`). Python's `subprocess` module and Java's `ProcessBuilder` use variants of this pattern underneath. For a large process such as a JVM with a multi-gigabyte heap, spawning a helper with a plain `fork` used to be a real problem, which is why the JDK's process API launches children with `posix_spawn` by default on Linux and macOS in recent versions.

**`clone`: the Linux primitive underneath.** On Linux, `fork`, `vfork` and thread creation all go through one system call, `clone` (and the newer `clone3`). Its flags choose what the new task shares with its creator: `CLONE_VM` (same address space), `CLONE_FILES` (same descriptor table), `CLONE_THREAD` (same thread group), and the `CLONE_NEW*` flags that create new **namespaces**, the building block of containers. `fork` is `clone` with nothing shared; a thread is `clone` with nearly everything shared. That is why the Linux kernel talks about "tasks" instead of separate process and thread types. macOS and the BSDs have no `clone`; they use `fork` plus their own thread primitives.

> **Pitfall:** Forking a **multithreaded** program is dangerous. Only the calling thread exists in the child, but memory, including locks held by other threads at that moment, is copied. If another thread held the `malloc` lock, the child can deadlock the first time it allocates. POSIX allows only async-signal-safe functions between `fork` and `exec` in such a process. macOS is stricter still: many system frameworks are unsafe after `fork`. Python 3.12 and later warn with a `DeprecationWarning` when `fork` is used in a multithreaded process, and Python 3.14 changed the default `multiprocessing` start method on Linux from `fork` to `forkserver` for this reason.

> **Tip:** When you write a program that launches other programs, use `posix_spawn` (or your language's `subprocess` or `ProcessBuilder`, which do the right thing), and keep `fork` for cases where the child really needs a copy of the parent, such as pre-fork servers.

::: deeper
**The cost in context.** On the Mac used here, a thread create-and-join cost about 23 microseconds and `fork` plus `exit` plus `wait` about 590 (loops of 2,000 runs; your numbers will differ). Starting a real program costs far more, because it must be loaded: `fork` plus `exec` of `true` took about 2,000 microseconds and `posix_spawn` of `true` about 1,600 with 2 GiB resident in the parent. `posix_spawn` is not dramatically faster on macOS, but on Linux it avoids copying page tables entirely, which is the part that grows with parent size. On Linux, glibc implements `posix_spawn` with a `vfork`-style `clone` that shares memory until the child executes the new program.

**What `exec` keeps and drops.** It keeps the PID, parent, open file descriptors (unless `FD_CLOEXEC` is set), working directory, ignored signals and the process's credentials (except for setuid programs). It resets signal handlers to their defaults, because the handler code no longer exists. Leaking file descriptors across `exec` is a classic bug: a child process inherits a database socket and holds the connection open after the parent closes it. Open files with `O_CLOEXEC` to avoid it.

**Shared file offsets.** After `fork`, parent and child share the same open file descriptions, including the file offset. That is how shell redirection works: the shell opens the file, forks, and the child's `stdout` already points at it when it calls `exec`.

> **Interview:** "What does `fork` return and why?" It returns twice. In the parent it returns the child's PID (so the parent can wait for or signal the child), in the child it returns 0 (the child can find its parent with `getppid`), and on error it returns -1 with `errno` set, typically `EAGAIN` when a process limit is reached or `ENOMEM`.

> **Interview:** "How can `fork` be fast for a huge process?" It copies only the page tables and marks the pages copy-on-write, so parent and child share physical memory until one of them writes a page. The kernel then copies just that page. That is also why a forked child costs little memory if it mostly reads, as with pre-fork servers and Redis snapshots.

> **Interview:** "What is the difference between `fork` and `exec`?" `fork` creates a new process by duplicating the current one. `exec` replaces the current process's program with another, keeping the PID. A shell starts a command by forking and then execing in the child.
:::

::: check
?? A program prints "ok" with `printf("ok")` (no newline), then calls `fork()`. What is printed when it is piped to `cat`?
`ok` appears twice. Output to a pipe is fully buffered, the unflushed buffer is copied into the child, and both processes flush it at exit. Call `fflush(stdout)` before `fork`.

?? Why does the parent's variable stay unchanged when the child modifies its copy after `fork`?
Each process has its own virtual address space. Pages are shared copy-on-write, so the child's first write makes a private copy of that page and the parent still sees the original.

?? When would you use `posix_spawn` instead of `fork` plus `exec`?
When the only purpose of the child is to run another program. `posix_spawn` avoids copying the parent's page tables, is safer in multithreaded programs and is portable across Linux, macOS and the BSDs.
:::

::: resources
- Book: [OSTEP: Interlude: Process API](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-api.pdf) · free chapter on `fork`, `exec` and `wait` with the shell explained
- Docs: [fork(2) man page](https://man7.org/linux/man-pages/man2/fork.2.html) · exact semantics, including what the child inherits
- Docs: [clone(2) man page](https://man7.org/linux/man-pages/man2/clone.2.html) · every flag, the basis of threads and containers
- Docs: [posix_spawn(3) man page](https://man7.org/linux/man-pages/man3/posix_spawn.3.html) · the portable spawn API and its Linux implementation notes
- Video: [Creating new processes with fork() (Jacob Sorber)](https://www.youtube.com/watch?v=ss1-REMJ9GA) · short hands-on demo in C
- Video: [Making forked clones more useful with exec() (Jacob Sorber)](https://www.youtube.com/watch?v=kDxjcyHu_Qs) · `fork` followed by `exec`
- Article: [LWN: A fork() in the road](https://lwn.net/Articles/785430/) · why `fork` is considered harmful for modern programs
:::

### Zombies, orphans, init, process groups and sessions

::: plain
When a worker finishes a job they hand in a report to their manager, and the manager must sign for it before the worker's file can be closed. A **zombie** is a worker who has finished and filed the report, but the manager has not signed yet: nothing is running, but the file is still open. An **orphan** is a worker whose manager left the company while they were still working; the head office (`init`) becomes their new manager. **Process groups** and **sessions** are the office's way of saying "everyone on this team" or "everyone in this building", so one order (a signal) can reach them all.
:::

**Why zombies exist.** When a process exits, the kernel frees its memory and closes its files, but it keeps a small record: the PID, the exit status and resource usage. The parent may want that status, and `wait`/`waitpid` is the only way to get it. Until the parent calls `wait`, the child stays as a **zombie** (state `Z`, shown as `<defunct>`). A zombie uses no CPU and almost no memory. What it uses is a **PID slot**: enough of them and `fork` fails with `EAGAIN`. You cannot kill a zombie, since it is already dead: you make its parent reap it, or you end the parent.

Here is a program that makes one on purpose (macOS output; the `STAT` column shows `Z`):

```c
pid_t pid = fork();
if (pid == 0) _exit(0);                 /* child exits at once */
sleep(3);                               /* parent has not called wait() yet */
/* run: ps -o pid,ppid,stat,comm -p <child> */
waitpid(pid, NULL, 0);                  /* reap it, then run ps again */
```

```text
parent 7946, child 7953
  PID  PPID STAT COMM
 7953  7946 Z    <defunct>
  PID  PPID STAT COMM
after wait:
```

After `waitpid` the second `ps` lists nothing: the entry is gone. The same thing on Linux, checked in a container with a shell that starts a child and then `exec`s `sleep` (which never waits):

```bash
sh -c "true & exec sleep 3" & sleep 1; ps -o pid,ppid,stat,args
```

```text
    PID    PPID STAT COMMAND
      1       0 Ss   sh -c sh -c "true & exec sleep 3" & sleep 1; ps -o pid,ppid,stat,args
      7       1 S    sleep 3
      9       7 Z    [sh] <defunct>
     10       1 R    ps -o pid,ppid,stat,args
```

Process 9 is the zombie: its parent, 7, is now `sleep`, which will never call `wait`.

**How to reap.** A parent can call `waitpid(pid, &status, 0)` for a specific child, `waitpid(-1, ...)` for any, and `WNOHANG` to poll without blocking. A long-running server reaps in a `SIGCHLD` handler: the kernel sends `SIGCHLD` to the parent when a child exits or stops, and the handler loops `while (waitpid(-1, NULL, WNOHANG) > 0) {}`. If a parent does not care about exit status, on Linux it can set `SIGCHLD` to `SIG_IGN` and the kernel reaps children automatically. Zombies in a process listing almost always mean one thing: a buggy parent that forgets to wait.

**Orphans and `init`.** If the parent exits first, the child is an **orphan**. The kernel reparents it to PID 1 (`init`, today `systemd` on most distributions), or to the nearest ancestor that declared itself a "subreaper" (`prctl(PR_SET_CHILD_SUBREAPER)`). PID 1 always calls `wait`, so orphans are reaped when they exit. This program, run on the Mac, shows the reparenting:

```text
parent : I am 8555, exiting now
child  : parent is 8555
child  : parent is now 1
```

(On macOS PID 1 is `launchd`.) Orphans are harmless and often intended: a daemon is an orphan by design.

> **Pitfall:** Inside a Docker container the process you start is PID 1. If it is your application (a Python script, a shell script) and it does not reap children, zombies pile up, and PID 1 gets no default signal actions, so `SIGTERM` is ignored unless the program installs a handler and `docker stop` waits out its timeout before sending `SIGKILL`. Use `docker run --init`, or a small init such as `tini`, as the entry point.

**Process groups and sessions.** The kernel groups processes so that signals and terminal access can address a set at once.

- A **process group** (PGID) is a set of related processes, for example all the stages of one shell pipeline. `kill -TERM -- -PGID` (negative number) signals the whole group.
- A **session** (SID) is a set of process groups, usually everything started from one login or terminal window. It can have one **controlling terminal**. One group in the session is the **foreground** group and receives keyboard input and `Ctrl+C` (`SIGINT`); the rest are background groups. If a background job reads the terminal it gets stopped with `SIGTTIN`.

The shell puts each pipeline in its own group when job control is on. On the Mac:

```bash
bash -c 'set -m; sleep 30 | sleep 30 & sleep 0.3; ps -o pid,ppid,pgid,sess,stat,comm -g $(ps -o pgid= -p $!)'
```

```text
  PID  PPID  PGID   SESS STAT COMM
30739 30737 30739      0 S    sleep
30740 30737 30739      0 S    sleep
```

Both `sleep` processes have the same PGID, equal to the PID of the first one (the group leader). Check the ID values on your own machine with `ps -o pid,pgid,sid`; the `SESS` column on macOS does not show the session ID, so use `getsid` in a program when you need it.

**Daemons and `setsid`.** A daemon must not die when you close the terminal: closing it sends `SIGHUP` to the session's foreground group. The classic recipe: fork, let the parent exit, call `setsid()` in the child (this starts a new session with no controlling terminal and makes the child its leader), often fork once more so it can never reacquire a terminal, change directory to `/`, and redirect the standard streams to `/dev/null`. This program prints the IDs before and after `setsid()` on the Mac:

```text
parent  pid=8261 ppid=8209 pgid=8209 sid=8209
child   pid=8262 ppid=8261 pgid=8209 sid=8209
daemon? pid=8262 ppid=8261 pgid=8262 sid=8262
```

Before `setsid`, the child shares its parent's group and session. After it, the child is in its own new session and group (both equal to its PID). Modern daemons skip this recipe: systemd starts them as plain foreground processes (`Type=simple`), keeps them in a cgroup, and supervises them. You still meet `nohup`, `setsid` and `disown` when you want a long job to outlive your SSH session (better: `tmux` or a systemd unit).

::: deeper
**Signals and groups.** `kill(-pgid, sig)` delivers to every member of the group. That is how `Ctrl+C` stops a whole pipeline: the terminal driver sends `SIGINT` to the foreground group, not to one process. It is also how a supervisor (or `docker stop`, which signals PID 1 only) can fail to stop grandchildren: they are in other groups. Some tools start each job in a new group (`setsid`) precisely so they can kill the whole tree with one negative-PID `kill`.

**`wait` flavours.** `waitpid` reports why a child changed: `WIFEXITED`/`WEXITSTATUS` for a normal exit code, `WIFSIGNALED`/`WTERMSIG` for death by signal, and with `WUNTRACED` it also reports stops. Shells report signal deaths as exit status `128 + signal` (so 137 means `SIGKILL`, often the OOM killer; 143 means `SIGTERM`). `waitid` adds finer control and `P_PIDFD` on new Linux kernels.

**Reaping many children.** Coalesced `SIGCHLD` signals: if three children exit together, the handler may run once. Always loop with `WNOHANG` until `waitpid` returns 0 or -1, never assume one signal equals one child.

> **Interview:** "What is a zombie process and how do you get rid of it?" A process that has exited but whose parent has not called `wait`, so its exit status is still held in the process table. It uses no CPU or memory but does use a PID. You cannot kill it. Fix the parent so it calls `wait` (for example from a `SIGCHLD` handler), or kill the parent so `init` adopts and reaps the zombie.

> **Interview:** "What is an orphan process? Is it a problem?" A process whose parent has exited. The kernel reparents it to `init` (or a subreaper), which reaps it later. It is not a problem by itself, and daemons rely on it.
:::

::: check
?? `ps` shows many `<defunct>` processes under one parent. What is wrong and how do you fix it?
The parent creates children but never calls `wait` or `waitpid` (or ignores `SIGCHLD` incorrectly). Fix the parent to reap children, for example in a `SIGCHLD` handler with a `WNOHANG` loop. Killing the parent also clears them, since `init` adopts and reaps them.

?? What happens to a child when its parent exits first?
It becomes an orphan and is reparented to PID 1 (or the nearest subreaper). That process reaps it when it exits. The child keeps running.

?? Why does `setsid()` matter for a daemon?
It creates a new session with no controlling terminal, so closing the terminal (`SIGHUP`) or pressing `Ctrl+C` there does not affect the daemon.
:::

::: resources
- Book: [OSTEP: Interlude: Process API](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-api.pdf) · `wait`, exit and the shell's use of them
- Docs: [wait(2) man page](https://man7.org/linux/man-pages/man2/wait.2.html) · `waitpid` options and status macros
- Docs: [credentials(7) man page](https://man7.org/linux/man-pages/man7/credentials.7.html) · process groups, sessions and IDs explained together
- Docs: [setsid(2) man page](https://man7.org/linux/man-pages/man2/setsid.2.html) · what a new session does
- Video: [Understanding Zombie Processes! (Jacob Sorber)](https://www.youtube.com/watch?v=xJ8KenZw2ag) · makes a zombie in C and shows `ps`
- Repo: [Tini: a tiny init for containers](https://github.com/krallin/tini) · why PID 1 in a container must reap children
- Docs: [docker run reference](https://docs.docker.com/reference/cli/docker/container/run/) · the `--init` option that adds a reaping init
:::

### Inter-process communication: pipes, shared memory, message queues, sockets and signals

::: plain
Processes live in sealed rooms so they cannot scribble on each other's work. When they must talk, the kernel offers several ways of passing notes. A **pipe** is a one-way chute between two rooms. **Shared memory** is a window cut in the wall so both can read and write the same whiteboard. A **message queue** is a mailbox with labelled letters. A **socket** is a telephone that also works between buildings. A **signal** is a doorbell: it says "something happened" but carries no message.
:::

All of these exist because memory is private per process. Each is a trade between ease, speed, and what it can carry.

**Pipes.** `pipe(fd)` gives two file descriptors: `fd[0]` to read and `fd[1]` to write. Bytes written in one end come out the other, in order, through a buffer inside the kernel. It connects related processes (the fds are inherited across `fork`), and it is what the shell's `|` uses. The trap is **closing unused ends**: the reader sees end-of-file only when *every* write end is closed, including copies held by other processes.

```c
int fd[2];
pipe(fd);
if (fork() == 0) {
    close(fd[1]);                           /* child only reads */
    char buf[64]; ssize_t n;
    while ((n = read(fd[0], buf, sizeof buf - 1)) > 0) { buf[n] = 0; printf("child read %zd bytes: %s", n, buf); fflush(stdout); }
    printf("child saw end of file\n"); fflush(stdout);
    _exit(0);
}
close(fd[0]);                               /* parent only writes */
write(fd[1], "row 1\n", 6);
close(fd[1]);                               /* closing the write end gives the reader EOF */
wait(NULL);
```

```text
child read 6 bytes: row 1
child saw end of file
```

When I forgot to close a write end in a test program (the child kept a copy of `fd[1]`), the `waitpid` hung forever: the child never saw end-of-file because a write end was still open, and the parent waited for the child. If a process writes to a pipe whose readers are all gone, it gets `SIGPIPE` (default: terminate) or `EPIPE`. A pipe holds 64 KiB by default on Linux (changeable with `fcntl(F_SETPIPE_SZ)`); a writer blocks when it is full, which is the **back-pressure** that keeps `producer | consumer` pipelines from exhausting memory. **Named pipes** (FIFOs, created with `mkfifo`) give a pipe a file name so unrelated processes can use it.

**Shared memory.** The fastest way: two processes map the same physical pages into their address spaces, and after setup, no kernel call is needed per message. The cost is synchronisation: you must coordinate access yourself with semaphores or atomics, and bugs become data races. Here a parent and child share one integer through an anonymous shared mapping:

```c
int *counter = mmap(NULL, sizeof(int), PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANON, -1, 0);
int priv = 0;
*counter = 0;
if (fork() == 0) { *counter = 42; priv = 42; _exit(0); }
wait(NULL);
printf("shared=%d private=%d\n", *counter, priv);
```

```text
shared=42 private=0
```

The shared variable changed; the ordinary one did not (copy-on-write gave the child its own copy). For unrelated processes use a name: POSIX `shm_open` plus `mmap` (on Linux this shows up under `/dev/shm`), or the older System V `shmget`. Data systems use this heavily: Postgres' shared buffers are shared memory, and Ray's object store and Arrow's shared-memory tools pass large data between processes without copying it.

**Message queues.** A kernel-held mailbox of discrete messages with boundaries preserved (a pipe is a byte stream; a queue is a list of messages). POSIX queues (`mq_open`, `mq_send`, `mq_receive`) and the older System V queues (`msgget`) exist on Linux. macOS does not implement POSIX message queues, and in practice most modern programs use sockets or an external broker (Kafka, RabbitMQ) rather than kernel queues.

**Sockets.** The general mechanism. **Unix domain sockets** (`AF_UNIX`, a path in the file system such as `/var/run/docker.sock`) connect processes on one machine; they support both streams and datagrams, and they can pass file descriptors between processes (`SCM_RIGHTS`). **TCP/UDP sockets** do the same across machines, and can also be used on `localhost`. `socketpair()` makes two already-connected Unix sockets, like a two-way pipe. Databases commonly listen on a Unix socket for local clients (faster than TCP loopback, and protected by file permissions).

**Signals.** A signal is an asynchronous notification, a small number delivered to a process: `SIGINT` (`Ctrl+C`), `SIGTERM` (polite stop), `SIGKILL` (stop now, cannot be caught), `SIGSTOP` (pause, cannot be caught), `SIGCHLD`, `SIGHUP` (often "reload config" for daemons), `SIGUSR1` and `SIGUSR2` (free for your use), `SIGSEGV`. The default action is terminate, ignore or stop; a program can install a handler with `sigaction`.

```c
static volatile sig_atomic_t got = 0;
static void handler(int s) { got = s; }        /* only async-signal-safe work here */
/* in main: */
struct sigaction sa; memset(&sa, 0, sizeof sa); sa.sa_handler = handler;
sigaction(SIGUSR1, &sa, NULL);
if (fork() == 0) { kill(getppid(), SIGUSR1); _exit(0); }
while (!got) pause();
printf("parent got signal %d (SIGUSR1)\n", (int)got);
```

```text
parent got signal 30 (SIGUSR1)
child killed by signal 15 (SIGTERM)
```

(The second line comes from the rest of the program, where a child was killed with `kill(pid, SIGTERM)` and `WTERMSIG` reported 15.) Note the number: `SIGUSR1` is 30 on macOS and 10 on x86 and Arm Linux, so always use the names.

| Mechanism | Speed | Carries | Who can talk | Caveat |
|---|---|---|---|---|
| Pipe / FIFO | Fast | Byte stream, one way | Related (pipe) or any (FIFO) processes, same machine | Close unused ends; 64 KiB buffer on Linux |
| Shared memory | Fastest | Anything | Same machine | You must synchronise |
| Message queue | Medium | Discrete messages | Same machine | Not on macOS (POSIX); small limits |
| Unix socket | Fast | Stream or datagrams, file descriptors | Same machine | Path and permissions |
| TCP/UDP socket | Slower, network latency | Stream or datagrams | Any machine | Framing, failures, security |
| Signal | Very cheap | A number only | Same machine | Not a data channel; handler restrictions |

> **Pitfall:** Signal handlers may run at any moment, even in the middle of `malloc` or `printf`. Calling those inside a handler can deadlock or corrupt data. Do the minimum: set a flag (type `volatile sig_atomic_t`) or write a byte to a pipe, and do the real work in the main loop. The full list of async-signal-safe functions is in `signal-safety(7)`.

> **Tip:** To choose: related processes and a simple flow, use a pipe. Big data between processes on one host, use shared memory with a lock. Anything that may later move to another host, or needs both directions, use a socket.

::: deeper
**Atomic writes.** Writes of up to `PIPE_BUF` bytes (at least 512 by POSIX, 4096 on Linux) to a pipe are atomic: they do not interleave with other writers. Bigger writes may. That is why a log line shorter than 4 KiB written with one `write` from many processes stays intact.

**Signals in multithreaded programs.** A process-directed signal is delivered to any thread that does not block it. Production code often blocks signals in all threads and dedicates one thread to `sigwait`, or uses `signalfd` on Linux, turning signals into readable events in an `epoll` loop. On macOS use `kqueue`'s `EVFILT_SIGNAL`.

**Standard signals coalesce.** If the same signal arrives ten times while blocked, it is delivered once. Real-time signals (`SIGRTMIN`...`SIGRTMAX`) on Linux queue.

**Zero-copy.** `splice`, `sendfile` and `vmsplice` (Linux) move data between pipes, files and sockets without copying through user memory. Kafka uses `sendfile` to serve log segments to consumers.

> **Interview:** "Fastest IPC?" Shared memory, because after the mapping exists, processes access the data directly with no system call or copy; but you must synchronise. Pipes and sockets copy data through the kernel.

> **Interview:** "Pipe versus socket?" A pipe is one-way, between related processes on one machine, created with `pipe`. A socket can be two-way, and across machines (TCP) or local (Unix domain). Unix sockets also pass file descriptors.

> **Interview:** "Can a program catch `SIGKILL`?" No. `SIGKILL` and `SIGSTOP` cannot be caught, blocked or ignored, so the kernel can always stop a process. Use `SIGTERM` first to allow cleanup.
:::

::: check
?? A parent creates a pipe, forks, and the child reads until EOF, but it hangs forever. Most likely cause?
A write end of the pipe is still open somewhere, often in the child itself or the parent. The reader gets EOF only when all write ends are closed, so each process must close the ends it does not use.

?? Why is shared memory the fastest IPC, and what does it cost you?
Both processes map the same physical pages, so data is never copied through the kernel. The cost is that you must add your own synchronisation (mutexes, semaphores, atomics), or you get races.

?? What is the difference between `SIGTERM` and `SIGKILL`?
`SIGTERM` asks the process to stop and can be caught, so it can clean up. `SIGKILL` cannot be caught or ignored; the kernel ends the process immediately, without cleanup.
:::

::: resources
- Book: [The Linux Programming Interface: IPC chapters](https://man7.org/tlpi/) · the reference book on pipes, shared memory, queues, sockets and signals
- Docs: [pipe(7) man page](https://man7.org/linux/man-pages/man7/pipe.7.html) · capacity, atomicity and `PIPE_BUF`
- Docs: [signal(7) man page](https://man7.org/linux/man-pages/man7/signal.7.html) · all standard signals with default actions
- Docs: [shm_overview(7) man page](https://man7.org/linux/man-pages/man7/shm_overview.7.html) · POSIX shared memory
- Video: [Using Pipes and Named Pipes (Jacob Sorber)](https://www.youtube.com/watch?v=dhFkwGRSVGk) · `pipe` and `mkfifo` in C
- Video: [Sending and Handling Signals in C (Jacob Sorber)](https://www.youtube.com/watch?v=83M5-NPDeWs) · `kill`, `signal` and `sigaction`
- Article: [Beej's Guide to Unix IPC](https://beej.us/guide/bgipc/) · friendly walkthrough of pipes, FIFOs, queues, shared memory and sockets
:::

### Context switching: what it costs and how it works

::: plain
A chef is cooking dish A and must start dish B. Before switching, the chef writes down exactly where they were on dish A (which step, what is on the stove) and lays out dish B's notes. That paperwork is the **context switch**. It is quick, but not free, and the bigger cost comes afterwards: the chef's kitchen is now arranged for dish A, so finding the right tools for dish B takes longer for a while. The computer's version of "finding the tools" is warming up its caches.
:::

**What a context switch is.** A CPU core runs one thread at a time. To share it, the kernel stops one thread, saves its state, picks another and restores that one's state. The saved state is the PCB contents that the hardware needs to resume: the general-purpose registers, the program counter, the stack pointer and flags, floating-point and vector registers (saved lazily or eagerly, depending on the CPU and kernel), and for a different process the **page-table base register** (`CR3` on x86-64, `TTBR0` on Arm), which tells the MMU (memory management unit) which address space is active.

**When it happens.** Two kinds, and the counters distinguish them (you saw both in `/proc/PID/status`):

- **Voluntary**: the thread gives up the CPU because it must wait (`read` on an empty pipe, a lock, `sleep`, a page fault that needs disk).
- **Involuntary**: the scheduler takes the CPU away, because the time slice ended or a higher-priority task became ready.

You can watch both on Linux. This Python loop ran on the Linux VM: a thousand one-millisecond sleeps, then one second of busy-looping:

```text
start : {'voluntary_ctxt_switches': 10, 'nonvoluntary_ctxt_switches': 2}
after 1000 sleeps: {'voluntary_ctxt_switches': 1010, 'nonvoluntary_ctxt_switches': 2}
after 1 s of busy loop: {'voluntary_ctxt_switches': 1010, 'nonvoluntary_ctxt_switches': 3}
```

Each `sleep` cost exactly one voluntary switch. The busy loop never waited, so it was only preempted once in a second (the machine was otherwise idle). A process that is I/O-bound shows many voluntary switches; a CPU-bound one shows involuntary ones.

**The steps.** A switch usually starts with an interrupt or system call, which moves the CPU into kernel mode. The kernel then: saves the outgoing thread's registers into its kernel stack and PCB; asks the scheduler for the next thread; if the next thread belongs to a *different process*, switches the page-table base; restores the incoming thread's registers; and returns to user mode at the place where that thread stopped. Switching between two threads of the same process skips the page-table change and is slightly cheaper.

**The real cost.** The direct work (saving and restoring registers, running the scheduler) is about a microsecond or a few. The indirect cost often matters more:

| Effect | What happens |
|---|---|
| Cache pollution | The new thread's data is not in the CPU caches, so its first accesses go to slower memory |
| TLB misses | The **TLB** (translation lookaside buffer) caches virtual-to-physical mappings. A new address space invalidates or tags them differently, so lookups miss until it refills. Modern CPUs tag entries (PCID on x86, ASIDs on Arm) to avoid a full flush |
| Branch predictor state | Predictions learned for the old thread are useless, and security mitigations may clear some of it |
| Scheduler and lock work | Run-queue locks, accounting and timer updates |

**Measuring it.** The classic test: two processes bounce one byte back and forth over two pipes, so each round trip forces two switches. Compare with two threads, and with a single thread doing the same two system calls with no switch. (Complete file: two pipes, `fork` or `pthread_create` for the echo side, 200,000 round trips timed with `clock_gettime`.) On the Mac (8 cores), run twice:

```text
two processes: 3.37 us per round trip
two threads  : 2.99 us per round trip
one thread, no switch: 0.45 us per write+read
two processes: 3.27 us per round trip
two threads  : 2.93 us per round trip
one thread, no switch: 0.45 us per write+read
```

Roughly 3 microseconds per round trip. Each round trip has four system calls (about 0.9 microseconds, from the last line) and two switches, which leaves roughly 1 to 1.5 microseconds per switch. Threads were only slightly cheaper than processes here because this test touches almost no memory, so the TLB and cache effects of changing address space are small. `/usr/bin/time -l` on the whole run reported about 800,000 voluntary and only 100 involuntary context switches. These are single-machine numbers with a noisy OS: use them for orders of magnitude, not for bragging.

**Tools.** On Linux: `vmstat 1` (column `cs` is context switches per second for the whole system), `pidstat -w` (per process, from the `sysstat` package), `perf stat -e context-switches`, and `/proc/PID/status`. On the Linux VM, `vmstat 1 3` showed an idle system switching only 56 to 292 times per second:

```text
procs -----------memory---------- ---swap-- -----io---- -system-- -------cpu-------
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st gu
 1  0      0 5130812  42012 604800    0    0   197    80  313    1  1  0 99  0  0  0
 0  0      0 5130812  42012 604800    0    0     0     0  207  292  0  0 100  0  0  0
 0  0      0 5130812  42012 604800    0    0     0     0   38   56  0  0 100  0  0  0
```

(The first line is an average since boot; the following lines are per second.) A busy server with thousands of runnable threads can show hundreds of thousands of switches per second and a high `sy` (system CPU) percentage: that is **oversubscription**, and the fix is fewer threads, not more CPUs.

> **Pitfall:** Fewer switches is not always better. A blocking design with one thread per connection switches a lot but is simple and is fine for hundreds of connections. Measure the switch rate *and* latency before redesigning.

::: deeper
**Why a system call is not a context switch.** A system call changes privilege level (user to kernel) and back on the *same* thread. That is cheaper than a thread switch, though it is not free (the 0.45 microseconds above for two calls), and Spectre-era mitigations raised it. A context switch happens only if the kernel then chooses a different thread.

**Kernel versus user switches.** User-level threading runtimes (goroutines, coroutines, virtual threads) switch by saving a few registers in user space with no kernel entry, costing tens to a few hundred nanoseconds. That is the core performance argument for them, covered in the last topic of this section.

**Interrupts and softirqs.** Hardware interrupts (a network packet) also pre-empt the running code but are not context switches between tasks: the handler borrows the current thread's stack. The scheduling section discusses how Linux's scheduler decides who runs next and for how long.

> **Interview:** "What happens in a context switch?" The kernel saves the running thread's CPU state (registers, program counter, stack pointer) in its control block, picks another thread, loads that thread's saved state and, if it belongs to another process, changes the active page tables. Then it resumes the new thread where it left off.

> **Interview:** "Why is a thread switch cheaper than a process switch?" Threads of one process share the address space, so the kernel does not change page tables, and the TLB entries and much of the cache content stay valid. The registers still have to be saved and restored.

> **Interview:** "A server has 99 percent CPU in system time and very high `cs`. What do you suspect?" Too many runnable threads contending for locks or cores, so the kernel spends its time switching. Check the thread count, lock contention and pool sizes.
:::

::: check
?? Name two costs of a context switch beyond saving registers.
Cache and TLB warm-up: the new thread's data and address mappings are not in the CPU caches and TLB, so it runs slower for a while. Also scheduler bookkeeping and, for a different process, the page-table switch.

?? What is the difference between a voluntary and an involuntary context switch?
Voluntary: the thread blocks (I/O, lock, sleep) and gives up the CPU. Involuntary: the scheduler preempts it because its time slice ended or a higher-priority task is ready.

?? Is a system call a context switch?
No. It moves the same thread between user and kernel mode. A context switch means the CPU switches to running a different thread.
:::

::: resources
- Book: [OSTEP: Limited Direct Execution](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-mechanisms.pdf) · free chapter: how the OS switches between processes safely
- Article: [Brendan Gregg: Linux Performance](https://www.brendangregg.com/linuxperf.html) · tools for watching context switches (`vmstat`, `pidstat`, `perf`)
- Article: [Eli Bendersky: Measuring context switching and memory overheads for Linux threads](https://eli.thegreenplace.net/2018/measuring-context-switching-and-memory-overheads-for-linux-threads/) · a careful benchmark of the same question
- Docs: [sched(7) man page](https://man7.org/linux/man-pages/man7/sched.7.html) · how Linux schedules tasks
- Video: [Context Switch (Neso Academy)](https://www.youtube.com/watch?v=vTgccrbYHYs) · short lecture on what is saved and restored
- Video: [OS Context Switching (Computerphile)](https://www.youtube.com/watch?v=DKmBRl8j3Ak) · a visual explanation from Computerphile
:::

## Threads

A process gives you isolation. Sometimes you want the opposite: several flows of execution working on the same data, without copying it. That is what threads are for. This group explains what they share and keep, how to write them correctly in C, how Java and Python build on them, what they really cost, and how lighter alternatives (coroutines, goroutines, virtual threads) change the picture.

The threading theme continues in the next two sections: CPU scheduling decides which threads run, and synchronisation covers locks, semaphores and deadlocks in depth. Here we look only at what a thread *is*, and one race condition so you can see why the next section matters.

### Threads vs processes: user threads, kernel threads, 1:1 and M:N models

::: plain
A restaurant kitchen is a process: one building with one pantry and one set of shared tools. Several cooks (threads) work in it at the same time. They share the pantry, so passing an ingredient is instant, but two cooks can also grab the same knife or spoil the same pot. Each cook has their own cutting board and their own recipe card (stack and registers). Separate restaurants (processes) never share a pantry at all: safer, but to move an ingredient you must carry it across the street.
:::

**The definition.** A **thread** is a single sequence of execution inside a process. Threads of one process share: the address space (code, global variables, the heap), the open files and sockets, the current directory, the signal handlers and the process ID. Each thread has its own: **stack** (local variables and call chain), **registers** including the program counter, a **thread ID**, a signal mask, and its own **thread-local storage** (covered two topics later). That is the content of the figure below.

[[fig:procs_threads]]

| | Process | Thread |
|---|---|---|
| Memory | Own address space | Shares the process's address space |
| Creation cost | High (page tables, file table) | Lower (stack plus control block) |
| Communication | IPC: pipes, sockets, shared memory | Just read and write shared variables, with locks |
| Switch cost | Higher (address space changes) | Lower (same address space) |
| If one crashes | Others survive | A crash such as a segmentation fault ends the whole process |
| Isolation and security | Strong (separate users, sandboxes) | None inside the process |

**Seeing threads on Linux.** A process with three extra threads, inspected from itself (a Python script run on the Linux VM; `Tgid` is the thread group ID, which is the PID users see):

```text
tasks in /proc/self/task: 4
Tgid:	16123
Pid:	16123
Threads:	4
TIDs: ['16123', '16127', '16128', '16129'] getpid: 16123
```

Each thread appears as an entry in `/proc/PID/task/` with its own **TID** (thread ID), and the first thread's TID equals the PID. `ps -L -p PID` and `top -H` list them; macOS has `ps -M`. `getpid()` is the same in all threads, while `gettid()` (Linux) is different.

**Kernel threads, user threads, and the mapping models.** "Thread" means two things, and interviews test the difference.

- A **kernel-level thread** is known to the kernel, which schedules it on a CPU. A blocking system call by one such thread blocks only that thread.
- A **user-level thread** is created and switched by a library or runtime inside the process, without the kernel knowing. Switching is very cheap, but the kernel sees only one schedulable thing, so if a user thread makes a blocking system call, the entire process blocks, and several user threads cannot run on several cores at once.

Both kinds exist, and the **mapping model** says how user threads map to kernel threads:

| Model | Meaning | Example |
|---|---|---|
| **1:1** | Every user thread is one kernel thread | Linux pthreads (NPTL), Windows, macOS, Java platform threads |
| **M:1** (many to one) | Many user threads on one kernel thread | Old green threads, early Java and Ruby, Python's `asyncio` (one thread) |
| **M:N** | M user threads multiplexed onto N kernel threads | Go goroutines, Java virtual threads, Erlang processes |

The industry mostly settled on 1:1 for the basic operating-system thread, because it is simple and uses all cores. M:N returned in modern runtimes built on top of 1:1 (last topic) because a kernel thread costs too much when you want hundreds of thousands of them.

> **Pitfall:** "Thread-safe" is not a property the OS provides. Two threads writing the same `int` without coordination is a data race, with results that differ from run to run. Here are four threads each incrementing a counter a million times:

```c
#include <stdio.h>
#include <pthread.h>
#define ITER 1000000
static long plain = 0, locked = 0;
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static void *work(void *arg) {
    for (int i = 0; i < ITER; i++) {
        plain++;                              /* data race: undefined behaviour */
        pthread_mutex_lock(&m);
        locked++;
        pthread_mutex_unlock(&m);
    }
    return NULL;
}
int main(void) {
    pthread_t t[4];
    for (int i = 0; i < 4; i++) pthread_create(&t[i], NULL, work, NULL);
    for (int i = 0; i < 4; i++) pthread_join(t[i], NULL);
    printf("expected %d\nunprotected %ld\nwith mutex  %ld\n", 4 * ITER, plain, locked);
    return 0;
}
```

Compile with `clang -Wall -O1 -o race race.c` (on Linux add `-pthread`). One run on an 8-core Mac:

```text
expected 4000000
unprotected 3989299
with mutex  4000000
```

The unprotected counter lost about ten thousand updates because `plain++` is really read, add, write, and two threads can read the same old value. The number differs on every run, and with `-O2` the compiler may change the result again, since a data race is undefined behaviour in C. The mutex gives the right answer every time. The synchronisation section covers why.

> **Tip:** On Linux, the quickest way to see whether a process is multithreaded and how many threads it has is `ls /proc/PID/task | wc -l` or the `Threads:` line of `/proc/PID/status`.

::: deeper
**Threads are tasks on Linux.** The kernel makes no structural distinction. A thread is a task created by `clone` with `CLONE_VM | CLONE_FILES | CLONE_FS | CLONE_SIGHAND | CLONE_THREAD | CLONE_SYSVSEM | CLONE_SETTLS ...` (the exact set is in the `clone(2)` man page and matches what `pthread_create` uses). The scheduler only sees tasks. The "PID" you see (`getpid`) is the **thread group ID**, and `gettid` returns the task's own ID. Signals sent to the PID go to the group and are handled by any one thread that has not blocked them.

**Why a crash kills everything.** All threads live in one address space, so a wild pointer in one thread can corrupt data used by all. A `SIGSEGV` with default action terminates the *process*. That is the argument for process-per-tab browsers and for Postgres' process-per-connection design: one misbehaving session cannot corrupt the others. Postgres' model costs more memory per connection, which is why people put a pooler such as PgBouncer in front of it.

**User-level threads in history.** Early Unix threading libraries (and Java green threads before version 1.3) were M:1. They could not use multiple cores, and one blocking call froze everything. Linux's first pthreads implementation (LinuxThreads) was 1:1 but awkward; NPTL (Native POSIX Thread Library) replaced it in the 2.6 kernel era and made kernel thread creation and synchronisation (via the `futex` system call) fast enough for 1:1 to win.

**Hyper-threading.** A "CPU" in `nproc` may be a hardware thread (SMT): two hardware threads share one core's execution units. The OS schedules software threads onto them. That is a different meaning of "thread" again.

> **Interview:** "What do threads share and what do they not?" They share code, global data, the heap, open files and signal handlers. Each has its own stack, registers (including the program counter), thread ID and thread-local storage.

> **Interview:** "Why use threads instead of processes?" Cheaper creation and switching, and communication through shared memory without copying. The cost is no isolation: one bug can corrupt or crash the whole process, and you must synchronise shared data.

> **Interview:** "What is the difference between user-level and kernel-level threads?" Kernel threads are scheduled by the OS, can run on several cores and block independently. User-level threads are scheduled by a library in user space: switches are cheap, but the kernel sees one thread, so one blocking call can stall all of them and they cannot use multiple cores unless mapped on several kernel threads (M:N).
:::

::: check
?? Two threads of one process each call a function with a local variable `int n`. Do they interfere?
No. Local variables live on each thread's own stack. Only globals, heap data and other shared state can interfere.

?? Why did the unprotected counter end below 4,000,000?
`counter++` is not atomic: it loads, adds and stores. Two threads can load the same value and both store the same result, so one increment is lost. A mutex (or an atomic increment) makes it correct.

?? Which model does Linux use for pthreads, and what does that imply for blocking calls?
1:1: each pthread is a kernel thread. A blocking system call blocks only that thread, and threads can run on different cores at the same time.
:::

::: resources
- Book: [OSTEP: Concurrency: An Introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-intro.pdf) · free chapter: threads, shared data and the lost-update race
- Docs: [pthreads(7) man page](https://man7.org/linux/man-pages/man7/pthreads.7.html) · what POSIX threads share and Linux-specific notes (NPTL)
- Docs: [clone(2) man page](https://man7.org/linux/man-pages/man2/clone.2.html) · the flags that make a task a thread
- Video: [Introduction to Threads (Neso Academy)](https://www.youtube.com/watch?v=LOfGJcVnvAk) · thread basics and benefits
- Video: [Multithreading Models and Hyperthreading (Neso Academy)](https://www.youtube.com/watch?v=HW2Wcx-ktsc) · many-to-one, one-to-one, many-to-many
- Video: [Why Are Threads Needed On Single Core Processors (Core Dumped)](https://www.youtube.com/watch?v=M9HHWFp84f0) · a clear animated explanation of threads versus processes
- Video: [ByteByteGo: process versus thread](https://www.youtube.com/watch?v=4rLW7zg21gI) · a short interview-style summary
:::

### POSIX threads in C, and how the JVM and Python map onto them

::: plain
POSIX threads ("pthreads") are the standard set of instructions for hiring extra cooks in a C program: "start a cook doing this task", "wait until that cook finishes", "lock this knife so only one cook holds it". Java and Python do not invent their own cooks: underneath, their threads are the same operating-system threads, just wrapped in friendlier rules. Python adds one extra house rule, the **GIL**: only one cook at a time may touch Python's own recipe book, which changes what threads can do for you.
:::

**Creating and joining.** The core of the API is `pthread_create(&thread, attr, function, arg)` and `pthread_join(thread, &result)`. The function takes and returns a `void *`, which is how you pass and get back a value.

```c
#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>
static void *hello(void *arg) {
    long id = (long)arg;
    printf("thread %ld running\n", id);
    return (void *)(id * 10);
}
int main(void) {
    pthread_t t[3];
    for (long i = 0; i < 3; i++) pthread_create(&t[i], NULL, hello, (void *)i);
    for (int i = 0; i < 3; i++) {
        void *ret;
        pthread_join(t[i], &ret);
        printf("joined %d, returned %ld\n", i, (long)ret);
    }
    return 0;
}
```

```text
thread 0 running
thread 1 running
thread 2 running
joined 0, returned 0
joined 1, returned 10
joined 2, returned 20
```

The "thread N running" lines may come in any order; scheduling decides. The program is compiled with `clang -Wall -o thr1 thr1.c` (on Linux use `gcc -Wall -pthread`). Three rules keep C threads sane:

1. **Join or detach every thread.** A thread that is never joined keeps its resources (stack, control block) until the process ends, like a zombie. `pthread_detach` says "reclaim yourself when you finish".
2. **Never pass a pointer to a variable that will change or disappear.** The classic bug is passing `&i` to each thread in a loop: by the time a thread reads it, `i` has moved on. Pass the value (as above, cast to `void *`) or a pointer to a per-thread struct.
3. **Return values are passed through `join`, not `return` from `main`.** When `main` returns (or any thread calls `exit`), the whole process ends and all other threads die, whatever they were doing.

Most real code does not call these directly. The next pieces you meet are mutexes (`pthread_mutex_lock`), condition variables (`pthread_cond_wait`) and read-write locks, covered in the synchronisation section.

**The JVM.** A `java.lang.Thread` created with `new Thread(...).start()` (a **platform thread**) is a wrapper over an OS thread: on Linux the JVM calls `pthread_create` and gets a 1:1 kernel thread, with the usual 1 MiB default stack on Linux x64 (set by `-Xss`). The JVM also starts its own threads: garbage-collector workers, JIT compiler threads, a signal dispatcher and more, so even a "hello world" shows a dozen or more threads in `jcmd PID Thread.print` or `ps -L`. A Spark executor is a JVM process whose task slots (`spark.executor.cores`) are threads: tasks on one executor share memory, which is how broadcast variables and cached blocks are shared without copies. A Kafka broker runs pools of network threads and I/O threads (`num.network.threads`, `num.io.threads`) inside one JVM.

I could not run Java on this machine (no JDK installed), so no Java output is shown here; `jcmd PID Thread.print` on a running JVM lists every thread with its state.

**Python.** `threading.Thread` is a real OS thread (on Linux a pthread): the Linux VM's `/proc/self/task` showed three Python threads plus the main one as four tasks above. The CPython interpreter (the standard implementation) has a **global interpreter lock (GIL)**: a mutex that a thread must hold to run Python bytecode, so only one thread executes Python code at a time. It exists because CPython's memory management (reference counting) is not thread-safe without it. The effect, measured on the Mac used here: four tasks of pure-Python arithmetic took

```text
GIL enabled: True
4 tasks, one thread    0.90 s
4 tasks, 4 threads     0.91 s
4 tasks, 4 processes   0.57 s
```

Four threads were no faster than one for CPU-bound work. Four worker processes were faster, though not 4x: this Mac starts processes with `spawn` (a fresh interpreter each), and that start-up cost is part of the 0.57 s. The GIL is **released while a thread waits on I/O** (sockets, files, `time.sleep`) and in many C extensions (NumPy, hashing, compression), so threads help for I/O-bound work: four threads each sleeping one second finished in 1.01 seconds on the Mac. This is why PySpark runs Python code in separate worker processes on the executor, and why `multiprocessing` and `ProcessPoolExecutor` exist.

**Free-threaded Python.** PEP 703 introduced an optional build without the GIL (experimental in 3.13; officially supported, still optional, from 3.14 under PEP 779). The interpreter on this Mac reports `sys._is_gil_enabled()` as `True`, so the GIL numbers above apply to the default build. Libraries must be adapted to the free-threaded build, so check before relying on it.

> **Pitfall:** Do not pick Python threads for CPU-bound work. Pick them for waiting (network calls, file reads) and use processes, native extensions or the free-threaded build for computing.

> **Tip:** In C, compile with `-pthread` on Linux, and run race-prone code under ThreadSanitizer (`clang -fsanitize=thread`) while testing. It finds data races that months of normal testing may never show.

::: deeper
**Error handling.** `pthread_create` returns an error number (it does not set `errno`); `EAGAIN` means a system limit was reached (see the next topic). `pthread_join` on an already-joined thread is undefined behaviour. `pthread_cancel` exists but is hard to use safely; prefer a shared flag the thread checks, or a message on a queue.

**The GIL's scheduling.** CPython releases the GIL on a timer (a "switch interval" of 5 ms by default, `sys.getswitchinterval()`) when another thread requests it, and whenever it blocks. It provides fairness, not parallelism, and explains why the CPU-bound timing above gets no speed-up. Since 3.2 the GIL is a mutex plus condition variable with this timeout.

**Virtual memory versus thread memory.** A thread's stack is a mapped region (default 8 MiB on Linux from `ulimit -s`, 512 KiB for secondary threads on macOS). Only the pages the thread touches use RAM. The next topic measures this.

**Fork safety with threads.** Python's `multiprocessing` with the `fork` start method in a threaded program can deadlock for the reason described under process creation. Prefer `spawn` or `forkserver`.

> **Interview:** "What is the GIL and why does it exist?" A mutex in CPython that lets only one thread run Python bytecode at a time. It protects the interpreter's internal state, especially reference counts, and makes the C API simpler. Consequence: threads do not speed up CPU-bound Python, but they do overlap I/O waits. For CPU-bound work use multiprocessing, native extensions or the free-threaded build.

> **Interview:** "How do Java threads map to OS threads?" A platform thread maps 1:1 to a native OS thread, created with `pthread_create` on Linux. Each has its own stack (1 MiB by default on Linux x64). Since JDK 21, virtual threads are lightweight threads scheduled by the JVM on a small pool of platform threads.

> **Interview:** "A thread function receives `&i` in a loop. What is wrong?" All threads get the address of the same variable. By the time a thread reads it, `i` has changed or gone out of scope. Pass the value or a separate heap-allocated argument per thread.
:::

::: check
?? What must you do with every `pthread_t` you create, and why?
Join it (or detach it). Otherwise its resources are not released until the process ends.

?? Do Python threads speed up a CPU-bound loop? An I/O-bound download loop?
Not the CPU-bound loop: the GIL allows one thread to run Python bytecode at a time (measured: 4 threads 0.91 s versus 0.90 s for one thread). Yes for I/O-bound work, because the GIL is released while waiting.

?? What happens to other threads when `main` returns in a C program?
The process exits, so all remaining threads are terminated. Call `pthread_exit` in `main` or join the threads to let them finish.
:::

::: resources
- Book: [OSTEP: Thread API](https://pages.cs.wisc.edu/~remzi/OSTEP/threads-api.pdf) · free chapter: `pthread_create`, `join`, locks and condition variables
- Docs: [Python: threading module](https://docs.python.org/3/library/threading.html) · the standard library API and its caveats
- Docs: [Python: free-threaded CPython](https://docs.python.org/3/howto/free-threading-python.html) · how the GIL-free build works and what to check
- Docs: [JEP 444: Virtual Threads](https://openjdk.org/jeps/444) · the specification of Java's virtual threads
- Video: [How to create and join threads in C (Jacob Sorber)](https://www.youtube.com/watch?v=uA8X5zNOGw8) · `pthread_create` and `pthread_join`, live
- Video: [Safety and Speed Issues with Threads (Jacob Sorber)](https://www.youtube.com/watch?v=9axu8CUvOKY) · races and mutexes in C
- Article: [Real Python: What is the Python GIL?](https://realpython.com/python-gil/) · a readable account of the GIL and its trade-offs
:::

### Thread pools, thread-local storage and the true cost of a thread

::: plain
Hiring a cook for every single order would be silly: interviews, training, a uniform each time. A **thread pool** keeps a fixed team of cooks and a queue of orders: whoever is free takes the next order. **Thread-local storage** is each cook's personal apron pocket: a place for their own notes that no other cook can read, even though they all use the same kitchen. And the **true cost of a thread** is the salary of each cook, whether or not they are cooking: a stack, a control block, and time wasted when too many cooks bump into each other.
:::

**What a thread costs.** Three separate bills:

1. **Memory.** Each thread gets a stack. It is reserved as *virtual* address space (8 MiB per thread by default on Linux, set by `ulimit -s`; 512 KiB for secondary threads on macOS), and the kernel commits real pages only as the thread touches them. Check the defaults on your machine with a few lines of C:

```c
pthread_attr_t a; size_t sz;
pthread_attr_init(&a);
pthread_attr_getstacksize(&a, &sz);
printf("default thread stack: %zu KiB\n", sz / 1024);
```

```text
default thread stack: 512 KiB
```

   That is the macOS value. I measured the real memory use with Python: a baseline interpreter peaked at 33 MB of resident memory, 1,000 sleeping threads at 69 MB and 2,000 at 106 MB, so about 36 KB of RAM per thread. Virtual memory is a separate matter, because a thread's stack counts against address space and (in containers) sometimes against limits.
2. **Kernel resources.** Each thread is a kernel task with its own structures, and counts against limits. On this Mac, `sysctl kern.num_taskthreads` is `4096`, and a C program creating sleeping threads failed at the limit:

```text
pthread_create failed after 4095 threads: error 35
```

   Error 35 is `EAGAIN` on macOS ("resource temporarily unavailable"). On Linux the limits are `ulimit -u` (per user), `/proc/sys/kernel/threads-max` and `pid_max` (thread IDs come from the PID space), `vm.max_map_count` (each stack is a mapping), and the **cgroup `pids.max`** limit that container runtimes set. The Linux VM here reported `threads-max` of `46939` and `pid_max` of `4194304`, but the `user.slice` cgroup's `pids.max` read `max` (no limit).
3. **Time.** Creating and joining a thread cost about 23 microseconds on the Mac (mean over 2,000 create and join loops). That is cheap for a task that runs seconds, and very expensive for a task that runs microseconds. Above all, running *more runnable threads than cores* causes the switching and cache costs described in the previous section.

**Thread pools.** A pool creates N worker threads once, and feeds them tasks through a queue. Benefits: no per-task creation cost, a hard limit on concurrency (so a traffic spike cannot create 50,000 threads), and a place to apply back-pressure (a bounded queue). Every language ships one: Python's `concurrent.futures.ThreadPoolExecutor` (default `min(32, cpu_count + 4)` workers), Java's `ExecutorService` from `Executors.newFixedThreadPool`, C++ libraries, and the Tomcat, Jetty and Netty servers in the Java world.

**How big should the pool be?** Think about what a task does.

| Workload | Sensible size | Why |
|---|---|---|
| CPU-bound (parsing, compression) | About the number of cores (or cores + 1) | More threads only add switching |
| I/O-bound (HTTP calls, DB queries) | Cores × (1 + wait time / compute time) | While one thread waits, others can run |
| Mixed | Separate pools for each kind | A slow I/O pool must not starve CPU work |

The second formula is the usual rule of thumb from *Java Concurrency in Practice*. **Little's law** gives the same answer from the other direction: concurrency = throughput × latency. A service handling 2,000 requests per second with 50 ms latency needs about 100 requests in flight, so about 100 blocked threads if each request holds one. Database connection pools follow the same logic, and their size is usually the real limit.

**Thread-local storage (TLS).** Sometimes each thread needs its own copy of a variable that looks global: a buffer, a random-number generator state, or the classic `errno`. **Thread-local storage** gives each thread a private instance. In C11 you write `_Thread_local` (or `__thread` in GCC and clang):

```c
static _Thread_local int counter = 0;   /* one copy per thread */
static int shared = 0;                  /* one copy for all */
static void *work(void *arg) {
    long id = (long)arg;
    for (int i = 0; i < 3; i++) { counter++; shared++; }
    printf("thread %ld: counter=%d shared=%d\n", id, counter, shared);
    return NULL;
}
/* main creates and joins thread 1, then thread 2, then prints its own copies */
```

```text
thread 1: counter=3 shared=3
thread 2: counter=3 shared=6
main    : counter=0 shared=6
```

Each thread counted from 0 in its own `counter`, while `shared` accumulated across threads, and the main thread's `counter` was untouched. (The threads ran one after another here so the unsynchronised `shared` is deterministic; concurrent use would need a lock.) In other languages: Java's `ThreadLocal<T>`, Python's `threading.local()`, and POSIX `pthread_key_create` in plain C.

> **Pitfall:** Thread-local data and thread pools interact badly. Pool threads live for a long time and are reused, so a `ThreadLocal` value set for one request is still there on the next unless you clear it. In Java, `ThreadLocal` leaks (and context leaking between users) are a classic production bug.

> **Tip:** Set a name on every pool thread (`pthread_setname_np`, Java's `ThreadFactory`, Python's `thread_name_prefix`), so `top -H` and thread dumps show which pool a busy thread belongs to.

::: deeper
**Oversubscription.** If the pool size far exceeds the core count for CPU work, throughput does not grow and latency worsens (switching, cache misses, lock contention). The classic symptom is high system CPU time and a high `cs` column in `vmstat` (see the previous topic). Containers add a twist: an application that sizes its pool from the host's core count (for example 64) but runs under a CPU limit of 2 cores (a cgroup quota) will be throttled. Modern JVMs read the container limit; older runtimes and many libraries do not, so check what `nproc` or your runtime reports inside the container.

**Stack size trade-offs.** Deep recursion needs a big stack, and a stack overflow kills the process. A million threads with 8 MiB stacks would reserve 8 TiB of address space, possible on 64-bit but stressing memory mapping, and not how real systems scale. Lowering the stack (for example Java `-Xss256k`, or `pthread_attr_setstacksize`) lets you have more threads, but risks overflow in deep code. Guard pages below each stack turn an overflow into a clean crash.

**Work stealing.** Modern pools (Java's `ForkJoinPool`, Go's scheduler, Tokio in Rust) give each worker its own queue and let idle workers steal from busy ones. This reduces contention on one shared queue.

**Spark and Kafka.** Executor cores set how many tasks run in parallel, and a task is one thread. Setting `spark.executor.cores` much above the physical cores just adds contention; the right number also depends on memory per task. In Kafka, raising `num.network.threads` or `num.io.threads` beyond what the CPU and disks can service gives no benefit.

> **Interview:** "Why use a thread pool?" To avoid paying thread creation and teardown for every task, to bound concurrency (so load spikes do not exhaust memory or the scheduler), and to control queueing and back-pressure.

> **Interview:** "How would you size a thread pool?" Measure the mix: for CPU-bound tasks use about the number of cores, for I/O-bound tasks use cores × (1 + wait/compute), or derive it from Little's law (throughput × latency). Then load-test and watch context switches, queue length and latency, because the right size depends on the real workload.

> **Interview:** "What happens when you create 100,000 threads?" Each needs a stack and a kernel task, so you hit limits (`ulimit -u`, `threads-max`, cgroup `pids.max`, memory mappings) and `pthread_create` fails with `EAGAIN`, or the machine thrashes in context switches. Use a pool, async I/O or virtual threads.
:::

::: check
?? A service has 8 cores and each request spends 90 percent of its time waiting on a database. Roughly how many threads can usefully serve requests?
Using cores × (1 + wait/compute) = 8 × (1 + 9) = 80. Start near 80 and tune by measurement; the database connection pool size probably becomes the real limit.

?? What does `_Thread_local int x;` mean?
Each thread has its own separate copy of `x`. Changes in one thread do not show in others. It is the language-level form of thread-local storage.

?? Why is creating a thread per task a bad design at scale?
Each thread costs memory (a stack), kernel resources and creation time, and unbounded creation can exhaust limits or cause heavy context switching. A pool reuses a bounded set of threads.
:::

::: resources
- Book: *Java Concurrency in Practice* by Brian Goetz et al. · the thread pool sizing formula and executor design
- Docs: [Python: concurrent.futures](https://docs.python.org/3/library/concurrent.futures.html) · `ThreadPoolExecutor` and `ProcessPoolExecutor`, including default worker counts
- Docs: [pthread_attr_setstacksize(3) man page](https://man7.org/linux/man-pages/man3/pthread_attr_setstacksize.3.html) · how to set the stack size of a new thread
- Docs: [Linux kernel: control group v2 (pids controller)](https://docs.kernel.org/admin-guide/cgroup-v2.html) · the `pids.max` limit that caps tasks in a container
- Article: [Eli Bendersky: Measuring context switching and memory overheads for Linux threads](https://eli.thegreenplace.net/2018/measuring-context-switching-and-memory-overheads-for-linux-threads/) · real numbers for thread cost
- Article: [Brendan Gregg: Linux Performance](https://www.brendangregg.com/linuxperf.html) · tools and methods for seeing thread behaviour
- Video: [Threads vs Processes Explained Clearly (Geekific)](https://www.youtube.com/watch?v=iqr5z-sSE5M) · short overview of thread cost and use
:::

### Coroutines, green threads and async runtimes compared with OS threads

::: plain
An OS thread is a full-time employee with their own desk: expensive, but the company (the kernel) guarantees they all get turns. A **coroutine** is a single clerk who handles many customers at one counter. When a customer says "I need to fetch a document", the clerk puts their file aside and serves the next customer, coming back when the document arrives. One clerk can juggle thousands of customers, as long as nobody makes the clerk stand still waiting. That is why it suits waiting-heavy work (network calls) but not heavy number crunching.
:::

**The idea.** A thread waiting for a network reply wastes a whole kernel thread (and its stack) just to wait. A **coroutine** is a function that can *pause itself* at a marked point and later resume, with its local state kept in a small heap object instead of a full stack. A runtime, the **event loop**, keeps many coroutines and resumes the ones whose wait is over. The OS sees one thread. Waiting is detected with readiness APIs (`epoll` on Linux, `kqueue` on macOS and BSD: the I/O section explains them).

**Python `asyncio`.** `async def` defines a coroutine and `await` marks a pause point. Here 10,000 coroutines each sleep one second, and the whole program takes one second:

```python
async def task():
    await asyncio.sleep(1)

async def run_async(n):
    await asyncio.gather(*(task() for _ in range(n)))
```

Measured on the Mac (Python 3.15, each case in a fresh process, sleeping for one second):

```text
async x 10000: 1.05 s, peak RSS 47 MB
threads x 1000: 1.05 s, peak RSS 69 MB
threads x 2000: 1.18 s, peak RSS 106 MB
async x 1: 1.00 s, peak RSS 33 MB
```

Ten thousand coroutines cost about 14 MB above the 33 MB baseline, roughly 1.4 KB each. Threads cost about 36 KB of resident memory each, and a thread-per-task design hits the system limit (4096 threads on this Mac) long before 10,000. Both finish in about one second because the work is only waiting. This is the scalability win.

**The catch: one blocking call stalls everything.** A coroutine must pause with `await`. If it calls a blocking function, the single thread is stuck and no other coroutine runs. Three tasks that each wait one second:

```python
async def ok(name):  await asyncio.sleep(1)     # hands control back to the loop
async def bad(name): time.sleep(1)              # blocks the whole thread
```

```text
ok: 1.0 s
bad: 3.0 s
```

`ok` ran the three waits concurrently (1 second); `bad` ran them one after another (3 seconds). Real-life versions of `time.sleep` are a synchronous database driver, `requests.get`, a big `json.loads` or any CPU-heavy loop. Move blocking work to a thread or process pool (`asyncio.to_thread`, `run_in_executor`), or use async-aware libraries.

[[fig:procs_models]]

**Goroutines (Go).** Go's runtime is M:N. A goroutine starts with a small growable stack (a few kilobytes), and the Go scheduler multiplexes goroutines onto a pool of OS threads, by default as many as `GOMAXPROCS` (the number of cores). When a goroutine blocks on the network the runtime parks it and runs another on the same thread; when it makes a blocking system call the runtime can hand the thread's remaining work to another thread. You write ordinary blocking-looking code and get the scalability of an event loop, plus parallelism across cores. I could not run Go on this machine, so no Go output is shown.

**Java virtual threads.** Since JDK 21 (JEP 444), `Thread.ofVirtual().start(...)` or `Executors.newVirtualThreadPerTaskExecutor()` gives you threads that are cheap objects, scheduled by the JVM onto a small pool of platform "carrier" threads (a `ForkJoinPool`). When a virtual thread blocks on I/O or a `java.util.concurrent` lock, the JVM unmounts it and the carrier runs another. You keep the simple "one thread per request" style with thousands or millions of concurrent tasks. In JDK 21 a virtual thread inside a `synchronized` block could **pin** its carrier thread while blocked; JDK 24 removed most of that pinning (JEP 491). Virtual threads are for waiting-heavy work: they do not make CPU-bound code faster, and a fixed pool is still right for it.

**Comparison.**

| | OS threads | Event loop (asyncio, Node.js) | Goroutines / virtual threads |
|---|---|---|---|
| Unit | Kernel thread | Coroutine (callback or `await`) | Runtime-scheduled thread |
| Memory per unit | Tens of KB resident, MB virtual | About 1 KB (measured for Python) | A few KB |
| Parallel on many cores | Yes | No (one thread per loop) | Yes |
| Preemption | By the kernel | None: switches only at `await` | Runtime, mostly at blocking points |
| Blocking call | Blocks one thread | Blocks the whole loop | Runtime parks the task |
| Code style | Plain blocking code | `async`/`await` everywhere | Plain blocking code |

> **Pitfall:** `async` spreads through your code: an `await` is only allowed inside `async def`, so calling async functions from sync code (and vice versa) needs care. This "coloured function" problem is the main argument for goroutines and virtual threads.

> **Tip:** For a data engineer: use threads or `asyncio` to fetch hundreds of API pages or objects from S3 concurrently, and use processes (or Spark) for CPU-heavy transformation. Many clients (`aiohttp`, `aioboto3`, `httpx`) offer async versions.

::: deeper
**How an event loop works.** Roughly: register interest in sockets with `epoll_ctl`/`kqueue`, call `epoll_wait` (which blocks until something is ready), run the callbacks or coroutines for the ready events, repeat. `asyncio`'s default loop is a selector loop built on the `selectors` module, which picks `epoll` on Linux and `kqueue` on macOS. Node.js uses libuv, which also keeps a small thread pool (default four threads) for file system operations and DNS, since regular files do not support readiness notifications.

**Cooperative versus preemptive.** Coroutines switch only where they `await`, so between awaits you own the thread, with no lock needed for plain variables shared between coroutines on one loop. A long computation without `await` freezes everything else. Threads can be preempted anywhere, so you need locks.

**Green threads, historically.** The word comes from early Java (Sun's "Green Team"): JVM-scheduled threads on one OS thread. Modern equivalents are M:N schedulers that also use multiple cores.

**Stackful versus stackless.** Goroutines and virtual threads are *stackful* (each has its own call stack that the runtime copies or grows on the heap), so any function can block. Python and JavaScript coroutines are *stackless*: only `async` functions can pause, which is why `async` must propagate up the call chain.

**Where this shows up in data work.** Kafka clients and many brokers use non-blocking I/O with a few threads. Databases differ: Postgres uses a process per connection, MySQL a thread per connection, Redis a single-threaded event loop for commands. Each is a deliberate point on the same spectrum.

> **Interview:** "Threads vs async: how do you choose?" For CPU-bound work, use processes or threads that can run in parallel. For many concurrent I/O waits, async or virtual threads scale better than one OS thread per task because they use far less memory and switching. Async code must never block the loop.

> **Interview:** "What is a coroutine?" A function that can suspend at defined points and resume later, keeping its local state. A scheduler (event loop) decides which coroutine to resume, so many coroutines share one thread.

> **Interview:** "Why does one blocking call ruin an asyncio service?" All coroutines share the loop's single thread. While a coroutine blocks in `time.sleep` or a synchronous query, the loop cannot run anything else, so every request stalls. Run blocking code in an executor.
:::

::: check
?? Why can one thread serve 10,000 connections with an event loop but not with blocking calls?
With blocking calls, the thread is stuck on the first connection's I/O. With an event loop, a coroutine yields while waiting, and the loop uses `epoll`/`kqueue` to resume whichever connection is ready. Waiting costs no thread.

?? In the asyncio demo, why did the three `time.sleep(1)` coroutines take 3 seconds?
`time.sleep` blocks the only thread, so the loop could not switch to another coroutine; the waits ran one after another. `asyncio.sleep` yields to the loop, so the three waits overlapped.

?? What problem do Java virtual threads solve, and what do they not solve?
They make it cheap to have one thread per concurrent task, so blocking-style code scales to huge numbers of waiting tasks. They do not make CPU-bound work faster, and they do not remove the need to synchronise shared data.
:::

::: resources
- Docs: [Python: asyncio](https://docs.python.org/3/library/asyncio.html) · coroutines, tasks, event loop and `to_thread`
- Docs: [JEP 444: Virtual Threads](https://openjdk.org/jeps/444) · the design and the rules for using them well
- Docs: [A Tour of Go: Goroutines](https://go.dev/tour/concurrency/1) · the first steps with goroutines
- Docs: [Node.js: The event loop](https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick) · how Node's loop and its thread pool work
- Article: [What color is your function? (Bob Nystrom)](https://journal.stuffwithstuff.com/2015/02/01/what-color-is-your-function/) · the classic essay on `async` spreading through code
- Video: [Concurrency is not Parallelism (Rob Pike)](https://www.youtube.com/watch?v=oV9rvDllKEg) · Go's designer explains the model behind goroutines
- Video: [The Age of Virtual Threads (Devoxx)](https://www.youtube.com/watch?v=YQ6EpIk7KgY) · Ron Pressler and Alan Bateman on Java virtual threads
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| See a process's state, memory and threads (Linux) | `grep -E "State\|VmRSS\|Threads" /proc/PID/status` |
| List process family with state | `ps -eo pid,ppid,stat,comm` (Linux and macOS) |
| List threads of a process | Linux: `ps -L -p PID`, `top -H -p PID`, `ls /proc/PID/task`; macOS: `ps -M -p PID` |
| Process state letters | `R` running, `S` sleeping, `D` uninterruptible, `T` stopped, `Z` zombie |
| Start a child in C | `fork()`; child `exec...()`; parent `waitpid()` |
| Fork then exec without the copy | `posix_spawnp()` (returns an error number, not `errno`) |
| Avoid duplicated or lost `printf` output | `fflush(stdout)` before `fork` and before `_exit` in the child |
| Reap zombies in a server | `SIGCHLD` handler: `while (waitpid(-1, NULL, WNOHANG) > 0) {}` |
| Find zombies | `ps -eo pid,ppid,stat,comm \| awk '$3 ~ /Z/'` |
| Keep a job alive after logout | `nohup cmd &`, `setsid cmd`, `tmux`, or a systemd unit |
| Signal a whole process group | `kill -TERM -- -PGID` |
| Pipe reader never sees EOF | A write end is still open: close unused ends everywhere |
| Fastest IPC on one host | Shared memory (`mmap` with `MAP_SHARED`, or `shm_open`) plus synchronisation |
| Signal handler rule | Set a `volatile sig_atomic_t` flag, do the work in the main loop |
| Exit status after a signal | Shell shows `128 + signal` (137 = `SIGKILL`, 143 = `SIGTERM`) |
| Context switches | `vmstat 1` (`cs`), `pidstat -w`, `/proc/PID/status` (voluntary and involuntary) |
| Thread creation and joining | `pthread_create`, `pthread_join`; compile with `-pthread` on Linux |
| Per-thread variable in C | `static _Thread_local int x;` |
| Pool size, CPU-bound and I/O-bound | About cores; cores × (1 + wait/compute) |
| Many concurrent waits in Python | `asyncio` (never call blocking code in a coroutine); CPU work: processes |
| Container PID 1 not reaping | `docker run --init` or `tini` |

### Practice

::: try
**1. Predict the output.** Work it out first, then compile and run it.

```c
#include <stdio.h>
#include <unistd.h>
#include <sys/wait.h>
int main(void) {
    int n = 0;
    printf("A\n");
    if (fork() == 0) { n++; printf("B %d\n", n); }
    else { wait(NULL); printf("C %d\n", n); }
    printf("D\n");
    return 0;
}
```

Run it as `./p1 | cat` (output into a pipe). How many times is each letter printed, and in what order?
:::

?? Answer to 1
Run through a pipe, the output was `A`, `B 1`, `D`, `A`, `C 0`, `D`. Output to a pipe is fully buffered, so `A` was still in the buffer when `fork` copied it, and both processes printed it: `A` twice, `D` twice, `B 1` and `C 0` once each. The child exits first (the parent waits), so its buffer is flushed first. The parent's `n` is still 0 because the child changed only its own copy. On a terminal stdout is line-buffered, so `A` is flushed before the fork and prints once. The fix is `fflush(stdout)` before `fork`.

::: try
**2. Fork-exec-wait runner (typical interview task).** Write `run.c` that takes a command line such as `./run ls -l /tmp`, runs it in a child with `fork` and `execvp`, waits, and prints either `exited with code N` or `killed by signal N`. Test it with `./run true`, `./run sh -c "exit 3"` and `./run sh -c "kill -9 \$\$"`.
:::

?? A solution to 2

```c
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: %s cmd [args...]\n", argv[0]); return 2; }
    pid_t pid = fork();
    if (pid < 0) { perror("fork"); return 1; }
    if (pid == 0) {
        execvp(argv[1], &argv[1]);
        perror("execvp");
        _exit(127);
    }
    int st;
    if (waitpid(pid, &st, 0) < 0) { perror("waitpid"); return 1; }
    if (WIFEXITED(st)) printf("exited with code %d\n", WEXITSTATUS(st));
    else if (WIFSIGNALED(st)) printf("killed by signal %d\n", WTERMSIG(st));
    return 0;
}
```

Compile with `clang -Wall -o run run.c`. Expected: `./run true` prints `exited with code 0`, `./run sh -c "exit 3"` prints `exited with code 3`, and the `kill -9 $$` case prints `killed by signal 9`. A missing command prints the `execvp` error and reports code 127, the same value shells use. Mention in an interview that you used `execvp` so the command is searched in `PATH`, and that the child uses `_exit` so it does not flush the parent's buffers twice.

::: try
**3. Spot the bug: the pipe that never ends.** A parent creates a pipe, forks a child that reads from it until end-of-file, and the parent writes three lines and then calls `waitpid`. The program hangs. List every reason this can happen and write the fix.
:::

?? A solution to 3
A reader sees end-of-file only when every write end is closed. The usual causes are: the parent never closes `fd[1]` after writing; the child never closes its own inherited copy of `fd[1]` before reading (it holds a write end open itself, so it waits for data it will never get); or a second child forked earlier still holds a copy. The fix is to close unused ends in each process right after `fork`: the child calls `close(fd[1])` at the start, and the parent calls `close(fd[0])` and, once it has written everything, `close(fd[1])` before `waitpid`. I hit the child-side version of this myself while writing the context-switch benchmark: the child had a write end open and `waitpid` hung until I added `close(a[1])` in the child.

::: try
**4. Thread pool sizing.** A Python service on an 8-core machine handles requests that spend about 20 ms computing and 180 ms waiting on a database. Each request holds one thread. It must sustain 400 requests per second. How many threads does it need, and what else could be the limit?
:::

?? A solution to 4
By Little's law, concurrency = throughput × latency = 400 per second × 0.2 s = 80 requests in flight, so about 80 threads. The other formula agrees: 8 × (1 + 180/20) = 80. Other limits to check: the database connection pool (it must allow about 80 connections, and the database may not handle that many), and the GIL: the computation is 400 × 20 ms = 8 CPU-seconds per second, which one Python process with the GIL cannot provide (it can use about one core). So run several worker processes (for example 8 processes, each with about 10 threads), or move the work to `asyncio` plus a process pool for the computation.

::: try
**5. Show the difference between threads and coroutines.** Write a Python script that runs 5,000 tasks, each waiting one second, first with `asyncio`, then with one `threading.Thread` per task (try 500 first, then see what your machine allows), and prints the time and peak memory for each. Explain the results.
:::

?? A solution to 5

```python
import asyncio, threading, time, resource, sys

def rss_mb():
    r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return r / 1e6 if sys.platform == "darwin" else r / 1e3     # bytes on macOS, KiB on Linux

async def task():
    await asyncio.sleep(1)

async def run_async(n):
    await asyncio.gather(*(task() for _ in range(n)))

def run_threads(n):
    ts = [threading.Thread(target=time.sleep, args=(1,)) for _ in range(n)]
    [t.start() for t in ts]; [t.join() for t in ts]

mode, n = sys.argv[1], int(sys.argv[2])
t0 = time.perf_counter()
asyncio.run(run_async(n)) if mode == "async" else run_threads(n)
print("%s x %d: %.2f s, peak RSS %.0f MB" % (mode, n, time.perf_counter() - t0, rss_mb()))
```

Run `python3 conc.py async 10000` and `python3 conc.py threads 1000` (save the script as `conc.py`; run each mode in a fresh process so peak memory is not mixed). On the Mac used for this guide: `async x 10000: 1.05 s, peak RSS 47 MB`, and `threads x 1000: 1.05 s, peak RSS 69 MB`, with an empty interpreter using 33 MB. Both wait concurrently, so the time is about one second, but every thread costs a kernel task and a stack (about 36 KB resident here) while a coroutine is a small object (about 1.4 KB). Asking for more threads than the system allows (4096 per process on this Mac) fails with a `RuntimeError`, while asyncio handles tens of thousands.

### What comes next

You can now describe what a process and a thread are, start and reap processes correctly, choose an IPC mechanism, explain what a context switch costs, and choose between threads, pools and coroutines. One question stayed open on purpose: when many threads are ready and there are only a few cores, *who runs, for how long, and why*? The next section, **CPU scheduling**, answers it: the classic algorithms (first-come first-served, shortest job first, round robin, priorities), how real kernels such as Linux's scheduler decide, what `nice` and CPU affinity do, and how the numbers you saw here (context-switch rate, run-queue length) connect to latency and throughput. After that, the synchronisation section turns the race condition from this section into a full toolbox of locks, semaphores and condition variables.
