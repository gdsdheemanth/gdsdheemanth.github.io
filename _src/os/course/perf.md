This is the section you reach for when something is slow, stuck or full at three in the morning. It is written for a working data engineer who has met processes, scheduling, memory and file systems in the earlier sections and now wants a **method** and a set of tools for the question every on-call engineer gets: "why is this machine or job slow?" It assumes you can read a shell session, know what a process, a thread, a system call and the page cache are, and have seen `ps`, `df` and `du` before. Nothing here needs root on your own machine, and every Linux-only example was run on a real Linux kernel (a container and the Ubuntu 24.04 VM behind Docker), not typed from memory.

**What you will be able to do afterwards**

- Apply the USE method (utilisation, saturation, errors) to CPU, memory, disk and network, and explain what a load average of 6 on a 4-CPU machine does and does not mean.
- Read `top`, `vmstat`, `iostat`, `sar` and `pidstat` column by column, and say which one to run first.
- Find the same numbers yourself in `/proc` and `/sys`, so you understand where every tool gets its data.
- Use `strace`, `ltrace` and `lsof` to see what a stuck or slow program asks the kernel for, and read a process's state from `/proc` without any tool.
- Take a CPU profile with `perf`, read a flame graph, and choose between sampling and tracing; know what eBPF and `bpftrace` add.
- Get a backtrace out of a crashed program from a core dump with `gdb`.
- Walk three practical playbooks (high CPU, growing memory, a hang; disk full, slow disk, no inodes) and run a benchmark without fooling yourself.

**The big picture.** Performance work is detective work, and the worst habit is to guess. The method is the same every time: **state the symptom, check every resource for busy-ness, queues and errors, pick the one resource that is saturated, then drill down with a sharper tool**. The tools form a ladder. Counters the kernel already keeps (`/proc`, `/sys`) feed cheap summary tools (`top`, `vmstat`, `iostat`). When the summary points at a process, you watch what it asks of the kernel (`strace`, `lsof`). When it points at code, you sample it (`perf`, flame graphs). When nothing built in answers your question, you attach a tiny program to a kernel event (eBPF). Each step costs more overhead than the one before, so you climb only as far as you must.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Most tools in this section are Linux-only, and your Mac does not have them. Use the Linux VM you built in the earlier sections (Colima or Multipass) or a cheap cloud machine. Where a Mac tool does a similar job (`top`, `lsof`, `sample`, `iostat`) the text says so. Commands I could not run here are marked in the text; never trust a performance snippet, including these, until you have seen it work on your own system.

## Method and the core tools

A list of tools is not a method. Engineers who know twenty commands but no method run them at random, drown in numbers and blame whatever looked odd. This group starts with a method that fits on a page, then teaches the everyday tools in the order you would run them, then shows where their numbers come from (the `/proc` and `/sys` filesystems), and finally the tools that watch a single program: `strace`, `ltrace` and `lsof`.

Keep one rule in mind throughout: **a number is only meaningful next to a capacity or a baseline**. 80% CPU can be fine or a disaster. The skill is comparing what you see with what the machine can do and with what it looked like yesterday.

[[fig:perf_tools]]

### A performance method: the USE method, load average and saturation

::: plain
Imagine a restaurant where customers complain the food is slow. You do not start by re-training the chef. You walk through each station and ask three things: is it busy, is a queue building up in front of it, and is it breaking things? The oven is 100% busy with six trays waiting: there is your problem. The USE method is that walk for a computer: for every resource (CPU, memory, disk, network) check **U**tilisation, **S**aturation and **E**rrors. Load average is just the length of the queue at the busiest station, averaged over a minute.
:::

**The USE method** comes from Brendan Gregg. For every physical or logical resource, ask:

- **Utilisation**: the fraction of time the resource was busy doing work (or the fraction of capacity in use). A disk at 90% busy, a CPU at 95%, 12 of 16 GiB of memory in use.
- **Saturation**: the amount of extra work queued because the resource could not take it. A run queue of 9 tasks for 4 CPUs, a disk queue of 30 requests, a process being swapped out.
- **Errors**: the count of error events: disk I/O errors in `dmesg`, network packet drops, failed memory allocations, ECC corrections.

Errors are quick to check and easy to forget; saturation is the one that hurts users, because a queue turns into latency. A resource can be at 100% utilisation with no saturation (nothing waiting, so no harm), or saturated at a modest average utilisation (short bursts fill the queue).

[[fig:perf_use]]

For each resource the grid maps onto concrete Linux counters:

| Resource | Utilisation | Saturation | Errors |
|---|---|---|---|
| CPU | `mpstat -P ALL`, `top` (%Cpu) | run queue length (`vmstat` column `r`) above CPU count; `/proc/pressure/cpu` | rare (machine checks in `dmesg`) |
| Memory | `free -m` (`available`), `vmstat` | swapping (`si`, `so`), page scanning, `/proc/pressure/memory`, OOM kills | failed allocations, `dmesg` OOM lines |
| Disk | `iostat -x` (`%util`) | queue size (`aqu-sz`), wait time (`await`), `/proc/pressure/io` | I/O errors in `dmesg`, SMART |
| Network | `sar -n DEV` vs link speed | drops and overruns in `ip -s link`, `ss -s` | `ip -s link` error counters, TCP retransmits |

**Load average, exactly.** `uptime` (and `top`, and `/proc/loadavg`) shows three numbers: the average "load" over the last 1, 5 and 15 minutes. On Linux, load counts tasks that are **running, waiting to run, or in uninterruptible sleep** (state `D`, usually waiting for disk or a network file system). Brendan Gregg's article on the history of this (linked below) traces the uninterruptible part back to Linux 0.99 patchlevel 14 (November 1993), so load on Linux measures *demand for the system*, not just for the CPU. Each number is an exponentially damped moving average, updated about every 5 seconds:

```text
load_new = load_old * e^(-5/60) + n * (1 - e^(-5/60))      # for the 1-minute value
```

where `n` is the number of running plus waiting plus uninterruptible tasks right now.

**Seeing it happen.** I started six busy loops (`yes > /dev/null`) in a fresh container on a 4-CPU Linux VM, waited 45 seconds, and looked at `vmstat` and the load. Before the test the load was `0.13 0.13 0.09`.

```bash
docker run --rm --pull=never --entrypoint sh a1ed56cfb0e7 -c '
  for i in 1 2 3 4 5 6; do yes >/dev/null & done
  sleep 45; vmstat 1 3; cat /proc/loadavg; cat /proc/pressure/cpu'
```

```text
procs -----------memory---------- ---swap-- -----io---- -system-- -------cpu-------
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st gu
 6  0      0 4598096  65168 1062744    0    0   326   611  520    2  1  1 98  0  0  0
 6  0      0 4599688  65168 1062860    0    0     0     0 4107  955 24 77  0  0  0  0
 6  0      0 4609280  65168 1062860    0    0     0     0 4537 2136 23 77  0  0  0  0
3.45 1.00 0.39 7/261 16
some avg10=51.46 avg60=29.34 avg300=8.40 total=53642039
full avg10=0.00 avg60=0.00 avg300=0.00 total=0
```

Read it in order. `r = 6`: six tasks runnable on four CPUs, so two are always waiting: that is **saturation**. `id = 0`: the CPUs are fully used (**utilisation**). The first `vmstat` line is an average since boot, so ignore it. The 1-minute load is `3.45`, and the formula predicts it: starting from 0.13 with `n = 6` for about 49 seconds gives `6 - (6 - 0.13) * e^(-49/60) = 3.4`. The 5 and 15-minute numbers are still catching up. Load `3.45` on 4 CPUs looks "below capacity", yet the CPU pressure line says tasks were stalled waiting for a CPU for 51% of the last 10 seconds. The fast-moving `avg10` and the queue length told the truth sooner than the load average. Also notice `us 24, sy 77`: `yes` makes a `write` system call per line, so most of its time is spent in the kernel. High `sy` means many system calls (or kernel work), and that points you at `strace` later.

**Rules of thumb.**

1. Divide load by the CPU count (`nproc`): 1.0 per CPU means every CPU has exactly one task on average; well above 1 for a sustained period means queueing.
2. Look at the trend: `1 > 5 > 15` means it is getting worse, `1 < 5 < 15` means it is recovering.
3. If load is high but the CPUs are idle (`id` high, `wa` high, or `b` in `vmstat` above zero), the tasks are stuck in `D` state: look at disk and network file systems, not the CPU.

> **Pitfall:** Comparing load numbers across machines or with macOS. A load of 8 is calm on a 64-CPU server and a crisis on a 2-CPU VM, and macOS computes its own load figure, so do not compare it with Linux.

> **Tip:** Brendan Gregg's "Linux Performance Analysis in 60 seconds" is ten commands in a fixed order: `uptime`, `dmesg | tail`, `vmstat 1`, `mpstat -P ALL 1`, `pidstat 1`, `iostat -xz 1`, `free -m`, `sar -n DEV 1`, `sar -n TCP,ETCP 1`, `top`. Memorise the order; it is the USE method in practice.

::: deeper
**Pressure Stall Information (PSI).** Since Linux 4.20 the kernel can report how long tasks were **stalled** on CPU, memory or I/O, in `/proc/pressure/cpu`, `/proc/pressure/memory` and `/proc/pressure/io` (each needs a kernel built with PSI enabled, which mainstream distributions do). The `some` line is the share of time at least one task was stalled; `full` is the share of time **all** non-idle tasks were stalled, which means the CPUs did nothing useful. For CPU, `full` is undefined at the system level and is reported as zero (that is the `full ... total=0` line above). PSI is cleaner than load average because it is a percentage of wall-clock time with no dependence on CPU count, and the same files exist per cgroup, so you can see which container is being starved. Tools such as `systemd-oomd` and Kubernetes node monitoring use it.

**Why load average misleads.** It mixes different resources (CPU demand plus disk waits), it is a damped average (a spike that lasted 20 seconds barely moves it), and it counts threads, not processes, so a program with 200 threads blocked on a lock in `D` state can push load to 200 without using any CPU. It is a good first glance and a poor final answer.

**The method family.** USE finds resource bottlenecks. The **RED** method (rate, errors, duration) is its counterpart for request-driven services, and the **four golden signals** (latency, traffic, errors, saturation) in Google's SRE book are similar. In practice you use RED on the service to see *that* something is wrong and USE on the host to see *which resource*. Brendan Gregg also lists anti-methods to avoid: the **streetlight** (only looking where the tools are familiar), the **random change** (tweak settings until it gets better) and **blame someone else**.

> **Interview:** "Load average is 20 on an 8-core server. Is it overloaded?" Not necessarily; I would check what the load is made of. Load on Linux counts runnable tasks and tasks in uninterruptible sleep. I look at `vmstat 1`: if `r` is well above 8 and CPU idle is 0, it is CPU saturation. If `r` is small, `b` is high and `wa` is high, tasks are waiting on storage or NFS. I confirm with `/proc/pressure/cpu` and `/proc/pressure/io`, and I look at the 1, 5 and 15-minute trend to see whether it is getting worse.

> **Interview:** "Explain the USE method." For every resource, check utilisation (how busy), saturation (how much work is queued) and errors. It is fast because it is a checklist of resources, so you find the saturated one before you dive into any details, instead of guessing.
:::

::: check
?? What are the three numbers in `uptime` and how are they computed?
They are the system load averages over 1, 5 and 15 minutes: exponentially damped moving averages of the number of tasks that are running, waiting to run, or in uninterruptible sleep, sampled about every 5 seconds.

?? A service is slow, `top` shows 40% CPU in use, and the load is 30. What is your next step?
Suspect tasks stuck in uninterruptible sleep, since the CPU is not saturated. Run `vmstat 1` and look at `b` and `wa`, then `iostat -x 1` and `/proc/pressure/io`, and use `ps` with the `stat` and `wchan` columns to see which processes are in `D` state and what they wait for.

?? What is the difference between utilisation and saturation?
Utilisation is how much of the time the resource was busy. Saturation is how much work is waiting because the resource could not take it. A resource can be 100% utilised without saturation (no queue), but saturation is what turns into user-visible latency.
:::

::: resources
- Article: [The USE Method](https://www.brendangregg.com/usemethod.html) · Brendan Gregg's checklist, with per-resource Linux metrics
- Article: [Linux Load Averages: Solving the Mystery](https://www.brendangregg.com/blog/2017-08-08/linux-load-averages.html) · why uninterruptible tasks count, with the kernel history
- Video: [Performance Analysis: The USE Method](https://www.youtube.com/watch?v=K9w2cipqfvc) · a full-length talk on the method
- Video: [Linux Performance Analysis in 60 seconds](https://www.youtube.com/watch?v=ZdVpKx6Wmc8) · the ten-command opening checklist, short
- Docs: [PSI: Pressure Stall Information](https://docs.kernel.org/accounting/psi.html) · the kernel documentation for `/proc/pressure`
- Article: [Linux Performance](https://www.brendangregg.com/linuxperf.html) · one page linking every Linux tool diagram and talk
- Book: *Systems Performance, 2nd edition* by Brendan Gregg · the reference for everything in this section
:::

### top, htop, vmstat, iostat, sar and pidstat

::: plain
A car dashboard does not show you the engine; it shows a handful of gauges: speed, fuel, temperature. You glance at them to decide whether to keep driving or stop. `top`, `vmstat`, `iostat`, `sar` and `pidstat` are the gauges of a Linux machine. Each shows a few numbers about one area (CPU, memory, disk, per-process), and the skill is knowing which gauge to read first and which numbers on it actually matter.
:::

**Which tool answers which question.**

| Tool | Package | Best for | First numbers to read |
|---|---|---|---|
| `top` / `htop` | procps / htop | "Which process is eating CPU or memory right now?" | `%CPU`, `RES`, `S` (state), the summary `%Cpu(s)` line |
| `vmstat 1` | procps | One-line system overview, every second | `r`, `b`, `si`/`so`, `us`/`sy`/`id`/`wa` |
| `mpstat -P ALL 1` | sysstat | Per-CPU balance | one busy CPU with others idle means a single-threaded bottleneck |
| `iostat -xz 1` | sysstat | Disk queues and latency | `r_await`, `w_await`, `aqu-sz`, `%util` |
| `pidstat 1` | sysstat | Per process CPU, memory, I/O, context switches | `%CPU`, `kB_rd/s`, `kB_wr/s`, `cswch/s` |
| `sar` | sysstat | History: numbers collected every 10 minutes | pass `-u` (CPU), `-r` (memory), `-d` (disk), `-n DEV` (network) |

The `sysstat` package (`iostat`, `mpstat`, `pidstat`, `sar`) is not installed by default on most minimal images, and it was not in the small container I used: the outputs below for those four tools are therefore **not captured**, and the text says what to look for instead. `top` and `vmstat` both ran here.

**`top`.** Run it interactively or take one snapshot in batch mode, which is what you paste into a ticket:

```bash
top -b -n1 | head -12
```

```text
top - 17:49:39 up  1:06,  0 users,  load average: 0.15, 0.14, 0.10
Tasks:   4 total,   2 running,   2 sleeping,   0 stopped,   0 zombie
%Cpu(s):  2.4 us, 21.4 sy,  0.0 ni, 73.8 id,  0.0 wa,  0.0 hi,  2.4 si,  0.0 st 
MiB Mem :   5911.5 total,   4546.8 free,    459.0 used,   1066.9 buff/cache     
MiB Swap:      0.0 total,      0.0 free,      0.0 used.   5452.5 avail Mem 

    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND
      7 root      20   0    2300   1120   1024 R 100.0   0.0   0:01.20 yes
      1 root      20   0    2404   1536   1432 S   0.0   0.0   0:00.00 sh
```

(I ran this in a container with one busy `yes` loop.) The CPU line splits time into `us` (your code), `sy` (the kernel working for you: system calls, page faults), `ni` (niced), `id` (idle), `wa` (idle *and* waiting for I/O), `hi`/`si` (hardware and software interrupts) and `st` (**steal**: time a virtual machine wanted the CPU but the hypervisor gave it to someone else). Nonzero `st` on a cloud VM means a noisy neighbour. Read memory from `avail Mem`, not `free`: Linux uses spare RAM as page cache, so "free" is always small on a healthy machine. In the process list, `VIRT` is address space promised, `RES` is RAM actually held, `SHR` is the part shared with other processes, and `S` is the state (`R` running, `S` sleeping, `D` uninterruptible sleep, `Z` zombie, `T` stopped). Useful keys inside `top`: `1` per-CPU view, `M` sort by memory, `P` by CPU, `H` show threads, `c` full command line. `%CPU` of 100 means one full core; a multi-threaded process can show 400.

`htop` is the same data with colour, a tree view (`F5`), mouse support and easier filtering. On macOS `top` is a different program with different flags (`top -l 1 -n 0` prints a one-time header; here the first lines were `Load Avg: 5.79, 3.61, 2.89` and `CPU usage: 23.3% user, 26.96% sys, 50.0% idle`), and `htop` is available from Homebrew.

**`vmstat`.** One line per interval, the first line being the average since boot (ignore it):

| Column | Meaning | Worry when |
|---|---|---|
| `r` | runnable tasks (running plus waiting for a CPU) | persistently above the CPU count |
| `b` | tasks in uninterruptible sleep | above 0 for long: storage or NFS trouble |
| `swpd`, `free`, `buff`, `cache` | memory in KiB | `free` alone is not a problem |
| `si`, `so` | KiB swapped in and out per second | any sustained nonzero `so`: memory pressure |
| `bi`, `bo` | blocks read from and written to devices per second | compare with the disk's capability |
| `in`, `cs` | interrupts and context switches per second | `cs` in the hundreds of thousands: lock or thread storms |
| `us sy id wa st` | CPU percent, as in `top` | `sy` high: syscalls; `wa` high: waiting on storage; `st`: stolen |

The six-loop experiment in the previous topic is the model reading: `r = 6` on four CPUs with `id = 0`.

**`iostat -x`** (Linux, sysstat). The columns that matter: `r/s` and `w/s` (operations per second), `rkB/s` and `wkB/s` (throughput), `r_await` and `w_await` (average milliseconds a request spent queued plus being served: your **latency**), `aqu-sz` (average queue length: your **saturation**; called `avgqu-sz` in older versions) and `%util` (share of time the device had at least one request in flight). Reading rule: latency and queue length tell you about pain, `%util` tells you about use. On a spinning disk 100% `%util` means full. On an SSD or NVMe drive that serves many requests in parallel, `%util` reaches 100% long before the device is out of capacity, so do not read it as "maxed out". The first report is, again, an average since boot. On macOS, `iostat -d -c 2 -w 1` exists with different columns: I got `KB/t`, `tps` and `MB/s` for `disk0`, and nothing about queues or latency.

**`pidstat` and `sar`.** `pidstat 1` prints per-process CPU by default; add `-d` for disk throughput per process, `-r` for page faults and memory, `-w` for context switches (`cswch/s` voluntary, `nvcswch/s` involuntary, which rises when tasks are pre-empted because CPUs are saturated), and `-t` for threads. `sar` is the time machine: the `sysstat` service records samples into `/var/log/sa/` (or `/var/log/sysstat/` on Debian and Ubuntu) and `sar -u -f <file>` shows yesterday's CPU at 03:00. If a problem has already gone away, `sar` is often the only witness.

**A reading order.** Run `uptime` (trend), then `vmstat 1` (saturation, swap, CPU split), then `top` (who), then `iostat -xz 1` (disk), and finish with `sar -n DEV 1` (network). That is the USE method again, done in four commands.

> **Pitfall:** Reading `%CPU` in `top` as a share of the whole machine. It is per core: on a 16-core host, 100 is one core and the process is not close to a limit. Press `1` to see the split.

> **Pitfall:** Trusting `free` memory. A busy database server should show almost no free memory because Linux fills it with cache; use `available` (`free -m`) or `MemAvailable` in `/proc/meminfo`.

> **Tip:** Use `vmstat 1 5` or `iostat -xz 1 5` inside scripts and incident notes, so the output has a start and end and the first "since boot" line can be discarded.

::: deeper
**How `top` computes `%CPU`.** It reads `utime + stime` from `/proc/PID/stat` (in clock ticks, 100 per second here: `getconf CLK_TCK` returned 100) twice, and divides the change by the elapsed time. A process that starts, burns CPU and exits between two refreshes can be missed entirely; `pidstat` has the same limit. For short-lived processes (a shell script that spawns thousands of `grep`s) use `execsnoop` from BCC or `perf trace`.

**Context switches.** `vmstat cs` counts all of them. Many *voluntary* switches (tasks blocking on I/O or locks) are normal for a server; many *involuntary* switches (the scheduler taking the CPU away at the end of a time slice) mean more runnable tasks than CPUs. `pidstat -w` separates the two per process.

**`iostat` and merged requests.** `rrqm/s` and `wrqm/s` are requests the block layer merged before sending; large sequential I/O has high merge counts. Small random I/O on a database shows high `r/s` with little merging and tells you to think about IOPS (operations per second), not MB/s.

**Steal and CPU limits in containers.** Inside a container, `top` shows the host's CPUs unless you look at cgroup files. A container throttled by its CPU quota shows low `%CPU` yet high latency: read `/sys/fs/cgroup/cpu.stat` and look at `nr_throttled` and `throttled_usec`.

> **Interview:** "A server is slow. Which commands do you run first, and why?" `uptime` for the trend, then `vmstat 1` to see run queue, swap and the user/system/idle/wait split, then `top` (or `pidstat 1`) to find the process, `iostat -xz 1` for disk latency and queue depth and `free -m` for available memory. Each answers one of the USE questions, so within a minute I know whether it is CPU, memory, disk or network, and which process.

> **Interview:** "What does high `wa` mean?" The CPUs are idle and at least one task is waiting for I/O to finish. It does not mean the CPU is busy; it means work is blocked on storage. Confirm with `iostat -x` (await, queue) and find the process with `pidstat -d` or `iotop`.
:::

::: check
?? Which `vmstat` columns show CPU saturation and memory pressure?
`r` (runnable tasks, compared with the CPU count) shows CPU saturation. `si` and `so` (swap in and out) show memory pressure, as does a falling `available` memory in `free`.

?? Why is `%util` in `iostat` unreliable on SSDs?
It only says the device had at least one request in flight. An SSD or NVMe drive serves many requests at once, so it can show 100% while having plenty of spare capacity. Use `await` and `aqu-sz` to judge latency and queueing.

?? In `top`, a process shows 350 in the `%CPU` column. Is that possible?
Yes. `%CPU` is per core, so 350 means the process uses about 3.5 cores, for example with several busy threads. The maximum is 100 times the number of CPUs.
:::

::: resources
- Video: [Linux Performance Analysis: New Tools and Old Secrets](https://www.youtube.com/watch?v=R4IKeMQhM0Y) · Brendan Gregg at LISA14, walking through the tools in this topic
- Video: [Linux Performance Tools, part 1 of 2](https://www.youtube.com/watch?v=FJW8nGV4jxY) · a long talk: vmstat, iostat, pidstat, sar in context
- Article: [Linux Performance](https://www.brendangregg.com/linuxperf.html) · tool diagrams for where each one looks
- Docs: [top(1) manual](https://man7.org/linux/man-pages/man1/top.1.html) · every field and interactive key
- Docs: [vmstat(8) manual](https://man7.org/linux/man-pages/man8/vmstat.8.html) · column definitions
- Repo: [sysstat](https://github.com/sysstat/sysstat) · source and documentation for `iostat`, `sar`, `pidstat`, `mpstat`
- Article: [Linux Performance Analysis in 60 Seconds (Netflix Tech Blog)](https://netflixtechblog.com/linux-performance-analysis-in-60-000-milliseconds-accc10403c55) · the original ten-command write-up
:::

### The /proc and /sys filesystems

::: plain
Every tool in the last topic has to learn the numbers from somewhere, and it does not have a special line to the kernel. The kernel publishes its internal counters as **files** that look like ordinary text: you read them with `cat`. `/proc` is the kernel's notice board about processes and the running system, and `/sys` is its control panel for devices and settings. `top` is mostly a fancy `cat` of these files.
:::

**What they are.** `/proc` and `/sys` are **virtual filesystems** (`procfs` and `sysfs`). Nothing is stored on a disk: when you read a file, the kernel generates the text on the spot. File sizes show as 0, and writing to some files changes kernel settings. They are Linux's answer to "everything is a file": instead of a special system call for every statistic, there is a path.

**Tour of `/proc`.** Numbered directories are processes; the rest is system-wide.

| Path | What it holds |
|---|---|
| `/proc/loadavg` | load averages, runnable/total tasks, last PID: `0.13 0.13 0.09 3/265 7` |
| `/proc/meminfo` | memory breakdown: `MemTotal`, `MemAvailable`, `Cached`, `SwapFree`, `Dirty`... |
| `/proc/stat` | CPU ticks per state, context switches (`ctxt`), processes created, `procs_running`, `procs_blocked` |
| `/proc/diskstats` | per block device counters (reads, writes, time busy) that `iostat` turns into rates |
| `/proc/pressure/` | PSI files for `cpu`, `memory`, `io` |
| `/proc/sys/` | tunable kernel settings (what `sysctl` reads and writes) |
| `/proc/PID/` | everything about one process |

Inside `/proc/PID/`, these matter most:

| File | Use |
|---|---|
| `status` | human-readable: `State`, `VmRSS`, `Threads`, context switch counts |
| `stat` | one line of raw numbers, for tools: CPU ticks, state, priority, start time |
| `fd/` | one symlink per open file, socket or pipe (`ls -l`) |
| `io` | bytes read and written: `rchar`, `wchar`, `read_bytes`, `write_bytes` |
| `limits` | resource limits (`ulimit`) in force for this process |
| `smaps_rollup`, `smaps` | memory by type: `Rss`, `Pss`, `Private_Dirty` |
| `wchan` | the kernel function the process is sleeping in |
| `cmdline`, `environ`, `cwd`, `exe` | how it was started, its environment, working directory and program file |
| `maps` | the address-space layout |

`/proc/self` always means "the process reading the file". Here is the process file of a `yes > /dev/null` loop in a container (from one run; PIDs and timestamps will differ on your machine):

```text
$ head -4 /proc/$P/status
Name:	yes
Umask:	0022
State:	R (running)
Tgid:	7

$ cat /proc/$P/io
rchar: 2387
wchar: 52772233216
syscr: 7
syscw: 6441923
read_bytes: 0
write_bytes: 0
cancelled_write_bytes: 0
```

Read `io`: in about a second `yes` made 6.4 million `write` system calls (`syscw`) and pushed 52 GB through them (`wchar`), yet `write_bytes` is 0, because the bytes went to `/dev/null` and never to storage. `rchar/wchar` count bytes passed through read and write calls (including pipes and sockets); `read_bytes/write_bytes` count what actually reached the block layer. The gap between them is your page cache at work.

A process's open files are one `ls` away, and the `(deleted)` marker will matter in the disk playbook:

```text
$ ls -l /proc/$P/fd
lr-x------ 1 root root 64 Jan  1 17:49 0 -> /dev/null
l-wx------ 1 root root 64 Jan  1 17:49 1 -> /dev/null
l-wx------ 1 root root 64 Jan  1 17:49 2 -> pipe:[95842]
```

**Building a tool yourself.** `/proc/stat` starts with a line such as `cpu  12789 187 22101 1574584 687 0 511 0 0 0`: cumulative ticks (100 per second) in the order user, nice, system, idle, iowait, irq, softirq, steal, guest, guest_nice. Two reads one second apart are enough to compute busy-percent. This script ran in the container, first idle and then with one `yes` loop on a 4-CPU VM:

```bash
read -r _ u1 n1 s1 i1 w1 q1 sq1 st1 _ < /proc/stat
sleep 1
read -r _ u2 n2 s2 i2 w2 q2 sq2 st2 _ < /proc/stat
tot=$(( (u2+n2+s2+i2+w2+q2+sq2+st2) - (u1+n1+s1+i1+w1+q1+sq1+st1) ))
idle=$(( (i2+w2) - (i1+w1) ))
echo "busy: $(( 100 * (tot - idle) / tot ))% of $tot ticks"
```

```text
busy: 0% of 400 ticks
busy: 25% of 402 ticks
```

400 ticks in one second is 4 CPUs times 100 ticks; one busy loop is a quarter of that. This is what `mpstat` and `top` do, with nicer output.

**Tour of `/sys`.** `sysfs` exposes the device model and kernel objects: `/sys/block/` (disks, with `queue/scheduler`, `queue/rotational`), `/sys/class/net/eth0/statistics/rx_bytes` (per-interface counters), `/sys/devices/system/cpu/` (CPU topology, frequency, online/offline), `/sys/kernel/mm/transparent_hugepage/enabled` (it read `always [madvise] never` here, the brackets marking the active choice), and `/sys/fs/cgroup/` (the cgroup v2 tree, whose `cpu.stat`, `memory.current` and `memory.max` files drive container limits). Rule of thumb: `/proc` is mostly *information* and *process* data; `/sys` is the structured *device and configuration* tree.

**Changing settings.** `sysctl vm.swappiness` reads `/proc/sys/vm/swappiness` (it was `60` in the container), and `sysctl -w vm.swappiness=10` writes it, but only until reboot. To make a change permanent, put it in a file under `/etc/sysctl.d/`. Changing kernel settings needs root and belongs in the next section's world, administration; here we only read.

**macOS.** There is no `/proc` and no `/sys` on macOS. The same data comes from `sysctl` (`sysctl vm.loadavg`, `sysctl hw.ncpu`), the `libproc` C API, `vm_stat`, `ps -o`, `lsof` and `top`, which is one reason the Linux tools do not port directly. Inside a container on a Mac, you are reading the *Linux VM's* `/proc`, not the Mac's.

> **Pitfall:** Treating `/proc` files as stable formats for parsing. Fields get added (the `gu` column in `vmstat` is recent). Parse by name where a file has names (`status`, `meminfo`), and for `stat` files read the documentation for your kernel.

> **Pitfall:** `/proc/meminfo` and friends inside a container show the **host's** numbers, not the container's limits. Read `/sys/fs/cgroup/memory.max` and `memory.current` for the container's own view. Some runtimes overlay `/proc` files to fix this, but do not assume.

> **Tip:** Run `watch -n1 cat /proc/loadavg` or `watch -d -n1 'cat /proc/pressure/*'`. The `-d` flag highlights what changed.

::: deeper
**Where the numbers come from.** `/proc/PID/stat` is generated by kernel functions such as `do_task_stat`, which read fields from the process's `task_struct`. Every `read` of the file takes locks and walks structures, so polling `/proc` for thousands of processes every second is not free; monitoring agents sample every 10 to 60 seconds for that reason.

**`Rss` versus `Pss`.** `VmRSS` counts all resident pages including those shared with other processes, so summing RSS over processes double-counts shared libraries. `Pss` (proportional set size) divides each shared page by the number of processes sharing it, and `smaps_rollup` (from Linux 4.14) gives the totals in one read. In my container's single `cat`, `Rss` was 1700 kB but `Pss` only 420 kB, because most of it was shared library pages. For "how much memory would I free by killing this process?" use `Private_Dirty` plus `Private_Clean` (or `Pss`), not RSS.

**The `wchan` file and kernel stacks.** `/proc/PID/wchan` names the kernel function a sleeping task is blocked in, for example `pipe_read`, `do_wait` or (in the hang demo later) `wait_for_partner`. `/proc/PID/stack` prints the whole kernel stack but needs root (and a kernel built with stack support): in my unprivileged container it answered `Permission denied`.

**hidepid and privacy.** The `hidepid` mount option of `/proc` hides other users' processes; cloud images and some hardened systems use it, and it is why a non-root `ps` may show less than expected.

> **Interview:** "How does `ps` or `top` get its information?" By reading `/proc`: for each numeric directory it opens `stat`, `status`, `cmdline` and friends and formats the text. `/proc` is a virtual filesystem: the kernel generates the contents when you read a file, so there is no disk involved and the data is always current.

> **Interview:** "How would you find the open files of a process without `lsof`?" `ls -l /proc/PID/fd` lists every descriptor as a symlink to the file, socket or pipe, and `/proc/PID/fdinfo/N` gives the offset and flags. A file shown as `(deleted)` is still open after being unlinked, and it still holds disk space.
:::

::: check
?? Why does `ls -l /proc/meminfo` show size 0 but `cat` prints text?
`/proc` is a virtual filesystem. The kernel generates the contents at read time and does not know the size in advance, so the inode reports 0.

?? What is the difference between `rchar` and `read_bytes` in `/proc/PID/io`?
`rchar` counts every byte passed through read-type system calls, including reads served from the page cache and from pipes or sockets. `read_bytes` counts only bytes that the process caused to be fetched from the storage layer.

?? How do you see which process has a given file open on Linux using only `/proc`?
Loop over `/proc/*/fd/*` and compare the symlink targets with the path, for example `ls -l /proc/*/fd 2>/dev/null | grep filename`, which also shows the PID in the directory header lines. `lsof` and `fuser` do exactly this and format the result.
:::

::: resources
- Docs: [proc(5) manual page](https://man7.org/linux/man-pages/man5/proc.5.html) · every file under `/proc`, field by field
- Docs: [The /proc filesystem (kernel documentation)](https://docs.kernel.org/filesystems/proc.html) · from the kernel tree
- Docs: [sysfs: the /sys filesystem](https://docs.kernel.org/filesystems/sysfs.html) · how the device model is exposed
- Video: [Linux Processes and the proc File System](https://www.youtube.com/watch?v=BuasM8AH8AM) · a short walkthrough of the per-process files
- Video: [Why Everything Is a File in Linux: /dev, /proc and /sys](https://www.youtube.com/watch?v=uUR6NKDY2QM) · the bigger picture behind "everything is a file"
- Blog: [Julia Evans: How much memory is my process using?](https://jvns.ca/blog/2016/12/03/how-much-memory-is-my-process-using-/) · reading memory numbers from `/proc`, with real examples
- Docs: [free(1) manual page](https://man7.org/linux/man-pages/man1/free.1.html) · what `available`, `buff/cache` and the other memory columns mean
:::

### strace, ltrace and lsof: seeing what a program asks the kernel

::: plain
A program is a black box: you give it a job and it goes quiet. But a program can do almost nothing on its own. To read a file, talk to the network or get memory, it has to ask the kernel politely through a **system call**. `strace` is like listening in on the phone line between the program and the kernel: you hear every request ("open this file"), and every answer ("it does not exist"). `lsof` is the kernel's guest list: who has which file, socket or directory open right now.
:::

**System calls in one paragraph.** A user program cannot touch disks, sockets or other processes directly. It executes a special instruction that switches the CPU into kernel mode, with a request number and arguments: `openat`, `read`, `write`, `connect`, `futex`, `clone`... The kernel does the work and returns a result, or a negative error code that the C library turns into `errno` (`ENOENT` is "no such file", `EACCES` is "permission denied"). So watching system calls tells you *what the program is really doing*, in any language, without its source code.

**`strace` (Linux).** It uses the `ptrace` system call to stop the target at each system call, read the arguments and print a line. The commands below were **not run** for this guide (the test container and the VM have no `strace`, and I did not install anything), so check them on your own Linux machine:

```bash
strace -f -o trace.txt ./myprog            # start a program, follow child processes and threads
strace -p 12345                            # attach to a running process (needs permission)
strace -c ./myprog                         # summary table: time, calls, errors per syscall
strace -e trace=openat,connect ./myprog    # only these calls
strace -e trace=file ./myprog              # only calls that take a path
strace -T -tt -p 12345                     # -T: time spent inside each call; -tt: timestamps
```

A line looks like `syscall(arguments) = result`. Typical output (illustrative, not captured on the author's machine):

```text
openat(AT_FDCWD, "config.yaml", O_RDONLY) = -1 ENOENT (No such file or directory)
read(5, "GET / HTTP/1.1\r\nHost: ...", 8192) = 412 <0.000021>
futex(0x7f3c2c0009d0, FUTEX_WAIT_PRIVATE, 2, NULL   <unfinished ...>
```

Learn to spot four patterns:

1. **Missing files and permissions:** a line ending `= -1 ENOENT` or `= -1 EACCES`. "It works on my machine but not on the server" is very often an `openat` of a config, certificate or library the server does not have.
2. **A hang:** the last line of the trace is a call that has not returned. `read(0, ...` or `recvfrom(...` is waiting for input; `futex(... FUTEX_WAIT ...` is waiting for a lock or a condition variable; `wait4` is waiting for a child; `connect(...` with no result is waiting for a host that does not answer.
3. **Slow calls:** with `-T`, a `<2.301234>` at the end of a line means that call took 2.3 seconds.
4. **Syscall storms:** `strace -c` showing millions of tiny `read` or `write` calls with a few bytes each (fix: buffer), or thousands of `stat` calls (fix: cache), or `clock_gettime` in a hot loop.

The same idea in a program you can run anywhere. This C program tries to open a file that is not there; I compiled it with `clang -Wall` on macOS and ran it:

```c
#include <stdio.h>
#include <errno.h>
#include <string.h>

int main(void) {
    FILE *f = fopen("config.yaml", "r");
    if (!f) {
        printf("fopen failed: errno=%d (%s)\n", errno, strerror(errno));
        return 1;
    }
    fclose(f);
    return 0;
}
// Output:
// fopen failed: errno=2 (No such file or directory)
```

Errno 2 is `ENOENT`, the `-1 ENOENT` that `strace` shows on the underlying `openat`. The C library hides the call from the program, and `strace` shows it.

**`ltrace`** does the same for **library calls** (`malloc`, `strlen`, `printf`) using the dynamic linker's tables: `ltrace -c ./prog`. It works on dynamically linked programs only, is slower and is less maintained than `strace`; use `perf` or `bpftrace` uprobes for the same job on modern systems. Go programs are statically linked and do not use the C library for system calls, so `ltrace` shows nothing, while `strace` still works.

**`lsof`** ("list open files"). On Unix, files, directories, sockets, pipes and devices are all open files, so `lsof` answers many questions:

```bash
lsof -p 1234               # everything process 1234 has open
lsof -i :8080              # who uses port 8080 (listening or connected)
lsof -iTCP -sTCP:LISTEN -nP   # all listening TCP ports, no name lookups (-n, -P)
lsof /var/log/app.log      # who has this file open
lsof +D /data              # every open file below a directory (slow)
lsof +L1                   # open files with link count below 1: deleted but still open
```

`lsof` exists on macOS too, so I ran it there. A small Python process opened a file for writing and listened on a loopback port; this is the relevant part of `lsof -nP -p PID` (I removed the user column and the standard streams, which hold local paths):

```text
COMMAND PID FD TYPE NAME
Python 41957 cwd DIR /private/tmp/oscheck/perf
Python 41957 3w REG /private/tmp/oscheck/perf/data.txt
Python 41957 4u IPv4 127.0.0.1:53222 (LISTEN)
```

`FD` shows the descriptor number and the access mode (`r`, `w`, `u` for read-write), `cwd` is the working directory. `lsof -nP -iTCP:53222 -sTCP:LISTEN` found the same process from the port side. The PID and port change on every run.

**A process that hangs, with no tool at all.** `/proc` alone can say what a blocked process is doing. I created a FIFO with `mkfifo`, started `cat /tmp/p` in the background (opening a FIFO blocks until someone opens the other end) and looked:

```text
$ ps -o pid,stat,wchan:20,cmd -p $P
    PID STAT WCHAN                CMD
      8 S    wait_for_partner     cat /tmp/p
```

State `S` with `wait_for_partner` means: not spinning, not slow, but waiting for another process to open the pipe. That one line separates "stuck waiting" from "busy looping" (which would be `R` and 100% CPU).

**On macOS.** There is no `strace`. `dtruss` (a DTrace script) is the equivalent, but it needs `sudo` and is restricted by System Integrity Protection; `fs_usage` shows file activity and also needs root. I did not run either. For a Mac user the practical route is to reproduce the problem in a Linux VM or container and run `strace` there.

> **Pitfall:** `strace` slows the target massively (each system call stops the process twice for the tracer), so a program that runs 1 second normally may run 10 to 100 times slower. Never attach it to a busy production process without a plan; use `-c` or `-e` to limit the calls, or use `perf trace` or eBPF, which are far cheaper.

> **Pitfall:** Inside Docker, `strace -p` fails with `Operation not permitted` unless the container has the `SYS_PTRACE` capability (the default profile blocks `ptrace`). Running `strace ./prog` (starting the program under strace) works more often than attaching.

> **Tip:** Pipe to a file (`-o`) and search: `grep -E 'ENOENT|EACCES' trace.txt | head`. The first `ENOENT` for a path is often the cause.

::: deeper
**How `ptrace` stops a process.** The tracer attaches with `PTRACE_ATTACH` or `PTRACE_SEIZE` and then uses `PTRACE_SYSCALL` to resume the tracee until the next system call entry or exit, where the kernel stops it and notifies the tracer. Two stops per call is why it is slow. Only one tracer can attach to a process at a time, which is why `strace -p` fails if `gdb` is attached (the `TracerPid` line in `/proc/PID/status` shows who). The `kernel.yama.ptrace_scope` setting on many distributions restricts attaching to your own child processes unless you are root.

**`futex` and lock waits.** Modern thread libraries build mutexes and condition variables on the `futex` system call. An uncontended lock never enters the kernel; a contended one calls `futex(FUTEX_WAIT)`. Thousands of `futex` calls per second in `strace -c` mean lock contention, and a single thread stuck forever in `futex` is a deadlock suspect.

**Cheaper alternatives.** `perf trace` (part of `perf`) gives a `strace`-like view with a much lower overhead, and `bpftrace` can count system calls per process with a one-line program (next group). `strace -c -f -p PID` for a few seconds is still the fastest way to learn what a program mostly does.

**`lsof +L1` and the inode.** A file's data is freed only when no directory entry links to it *and* no process holds it open. `lsof +L1` lists open files whose link count is below 1: deleted, yet still using space. The disk-full playbook shows the effect with numbers.

> **Interview:** "A process seems hung. How do you find out why?" First `ps -o stat,wchan` or `/proc/PID/status` to see whether it is sleeping (`S`), in uninterruptible wait (`D`) or spinning (`R`). If sleeping, `strace -p PID` shows the blocked system call: `read` on a socket, `futex` for a lock, `wait4` for a child. `lsof -p PID` shows which file or connection it waits on. For a spinning one, I would profile it with `perf top` or take a few stack samples instead.

> **Interview:** "What is a system call and how can you see them?" It is the controlled entry into the kernel for services such as file, network and process operations. The CPU switches to kernel mode, the kernel does the work and returns a value or `errno`. `strace` shows them by using `ptrace`, `strace -c` summarises them, and `perf trace` or `bpftrace` show them with lower overhead.
:::

::: check
?? A service starts on your laptop but dies on the server with no useful message. How can `strace` help?
Run it as `strace -f -o out.txt ./service` and search the output for `-1 ENOENT` and `-1 EACCES`. The last failing `openat` or `connect` before it exits usually names the missing file, certificate or port.

?? What does `lsof +L1` show and when is it useful?
It lists open files whose link count is less than one, meaning they were deleted but a process still has them open. It explains why `df` shows a full disk while `du` cannot find the files.

?? Why is `strace` risky on a production process?
It uses `ptrace`, which stops the process at every system call twice, so the target can slow down by an order of magnitude. Limit it with `-e` filters and `-c`, attach for a short time, or use `perf trace` or eBPF tools.
:::

::: resources
- Video: [Julia Evans: Spying on your programs with strace](https://www.youtube.com/watch?v=4pEHfGKB-OE) · a ten-minute introduction, very readable
- Video: [Tutorial: Debugging with Strace](https://www.youtube.com/watch?v=SUO0rQerpMk) · a long hands-on session from the Linux Foundation
- Blog: [Julia Evans: strace zine and blog posts](https://jvns.ca/categories/strace/) · examples with real debugging stories
- Article: [strace Wow Much Syscall](https://www.brendangregg.com/blog/2014-05-11/strace-wow-much-syscall.html) · Brendan Gregg on the cost of `strace` and alternatives
- Docs: [strace project site](https://strace.io/) · manual page, releases and the list of options
- Repo: [lsof-org/lsof](https://github.com/lsof-org/lsof) · source and the FAQ of the tool
- Docs: [syscalls(2) manual page](https://man7.org/linux/man-pages/man2/syscalls.2.html) · the list of Linux system calls
:::

## Profiling, tracing and playbooks

The first group told you *which resource* and *which process*. This group goes one level deeper: *which function*, *which kernel event*, *which line*. It also puts the tools into three practical playbooks and ends with the part people skip, which is how to measure honestly. The tools get sharper and their overhead gets higher as you go, so keep the rule from the start of this section: climb only as far as the question requires.

[[fig:perf_flame]]

### perf, flame graphs and CPU profiling

::: plain
Suppose a factory is late and you want to know which machine is the slowest. You could follow every item through every step with a stopwatch (accurate, but you slow the whole factory down), or you could walk onto the floor 100 times a second, take a photo, and note what each worker is doing. After a minute the photos tell you where time goes, and the factory hardly noticed you. The second approach is **sampling**, and it is how `perf` works. A **flame graph** is just those photos stacked into one picture.
:::

**Sampling versus tracing.**

| | Sampling profiler | Tracing profiler |
|---|---|---|
| Idea | Interrupt the program at fixed intervals and record where it is (and its call stack) | Record every call or event |
| Overhead | Low and fixed by the sample rate (often 1 to 3%) | Grows with how often the events happen; can be 2 to 100 times slower |
| Result | A statistical estimate: good for "where is the time?" | Exact counts and timings: good for "how many times?" |
| Misses | Things shorter than the interval, if you sample too slowly | Nothing, but the measurement itself distorts the timings |
| Examples | `perf record`, `py-spy`, async-profiler, Go `pprof` | `strace`, `cProfile`, `ltrace`, `bpftrace` on hot functions |

**A profiler you can read in five minutes.** The Python program below does both kinds on the same workload. A timer signal fires every 10 ms of CPU time; the handler walks the stack and counts it (sampling). Then the same work runs under `cProfile`, which hooks every call (tracing). I ran it on macOS; it uses only the standard library.

```python
import signal, time, collections, cProfile, pstats, io

def parse(n):
    return n * 2 + 1

def slow_sum(n):
    total = 0
    for i in range(n):
        total += parse(i)
    return total

def fast_part():
    time.sleep(0.05)
    return sum(range(200000))

def work():
    for _ in range(3):
        slow_sum(1_500_000)
        fast_part()

counts = collections.Counter()
def on_tick(signum, frame):              # runs every 10 ms of CPU time
    stack = []
    while frame:
        stack.append(frame.f_code.co_name)
        frame = frame.f_back
    counts[";".join(reversed(stack))] += 1

signal.signal(signal.SIGPROF, on_tick)
signal.setitimer(signal.ITIMER_PROF, 0.01, 0.01)
t0 = time.perf_counter(); work(); t1 = time.perf_counter()
signal.setitimer(signal.ITIMER_PROF, 0, 0)
total = sum(counts.values())
print(f"sampled run: {t1-t0:.2f}s, {total} samples")
for stack, n in counts.most_common(4):
    print(f"{n:4d} {100*n/total:5.1f}%  {stack}")

pr = cProfile.Profile()
t0 = time.perf_counter(); pr.runcall(work); t1 = time.perf_counter()
print(f"\ntraced run: {t1-t0:.2f}s")
```

```text
sampled run: 0.50s, 30 samples
  20  66.7%  <module>;work;slow_sum
   8  26.7%  <module>;work;slow_sum;parse
   2   6.7%  <module>;work;fast_part

traced run: 1.21s
```

Three lessons sit in that output. First, the sampler found the hot spot with 30 samples and no change to the program's speed. Second, the tracer needed 1.21 s for what took 0.50 s: hooking 4.5 million calls distorts the timings (its table said `parse` took 0.30 s of 1.2, a share inflated by the hook cost). Third, the sampler counts **CPU time**: `fast_part` sleeps 50 ms three times, but sleeping is not CPU, so it barely shows. A CPU profile cannot see time spent waiting; that needs an **off-CPU** profile, which is where eBPF comes in (next topic).

The stacks are in the **folded** format that flame graph tools use: one line per unique stack, frames joined by `;`, then a count. That is the entire data model.

**What a flame graph shows.** Draw each unique stack as a column of boxes, merge boxes that share the same caller, and make each box as wide as its share of samples.

- The **x-axis** is the share of samples, **not** time order (boxes are sorted alphabetically so that identical stacks merge).
- The **y-axis** is stack depth: the bottom is the entry point, each box above is a callee, and the **top edge** shows what was actually running on the CPU.
- **Look for wide boxes at the top.** A wide box that also has children was slow because of its children; a wide box with nothing above it is the function itself burning CPU.

In the figure above, `slow_sum` spans 93% of the width; the part of it with no box above is 67%, and `parse` takes 27%. Reading that in the text table took a moment; reading it in the picture takes a second, which is the point. Brendan Gregg's `flamegraph.pl` turns folded stacks into an interactive SVG.

**`perf` on Linux.** `perf` is the profiler built into the kernel tree (`linux-tools` or `perf` package). It samples through hardware performance counters and software events, so it sees kernel and user code together. **None of the `perf` commands below was run for this guide** (no `perf` binary in the test environment, and the Ubuntu VM sets `kernel.perf_event_paranoid` to 4, which allows `perf` only for root), so treat them as the recipe to try on your own Linux machine:

```bash
perf stat -d ./myprog                       # counters: cycles, instructions, cache misses, branch misses
perf top                                    # live view of the hottest functions, system wide (root)
perf record -F 99 -g -p 12345 -- sleep 30   # sample 99 times a second, with call stacks, for 30 s
perf report --stdio | head -40              # text report of the recording
perf script | ./stackcollapse-perf.pl | ./flamegraph.pl > flame.svg   # the flame graph
```

`-F 99` samples at 99 Hz rather than 100 so that the sampling does not line up with timers that fire 100 times a second. `-g` records call stacks. `perf stat` gives **instructions per cycle** (IPC): a low IPC (below about 1) suggests the CPU is waiting for memory, a high one (above 2) that it is busy computing. Two conditions decide whether the stacks are good: the program needs **symbols** (do not strip the binary, or install the debug symbols package) and the stacks need a way to be walked, most simply **frame pointers**. Fedora 38 and Ubuntu 24.04 build their packages with frame pointers for exactly this reason. For your own C code use `-g -fno-omit-frame-pointer`.

**The same idea on a Mac.** macOS has `sample PID seconds`, a sampling profiler (no root needed for your own processes). I wrote a small C program with a heavy function and a light one, compiled it with `clang -O0 -g -fno-omit-frame-pointer` and sampled it for two seconds:

```c
#include <stdio.h>
#include <math.h>
__attribute__((noinline)) double heavy(int n) { double s = 0; for (int i = 1; i < n; i++) s += sqrt((double)i) / i; return s; }
__attribute__((noinline)) double light(int n) { double s = 0; for (int i = 1; i < n; i++) s += i; return s; }
int main(void) {
    double total = 0;
    for (int r = 0; r < 60; r++) { total += heavy(20000000); total += light(1000000); }
    printf("%f\n", total);
    return 0;
}
```

```bash
clang -Wall -O0 -g -fno-omit-frame-pointer -o hot hot.c -lm
./hot > /dev/null &
sample $! 2
```

The call graph section of the report (trimmed; the numbers are samples, one per millisecond):

```text
    1724 Thread_195260   DispatchQueue_1: com.apple.main-thread  (serial)
      1724 start  (in dyld) + 6688
        1644 main  (in hot) + 60  hot.c:8
        + 1644 heavy  (in hot) ...  hot.c:4
        80 main  (in hot) + 88  hot.c:8
          80 light  (in hot) ...  hot.c:5
```

`heavy` received 1644 of 1724 samples (95%) and `light` 80 (5%), which matches the work (20 times more iterations, plus a square root and a division per iteration). The tool did the same thing `perf` does: stop, look at the stack, count.

**Reading a profile to decide.** Find the widest top-edge function; ask whether it should take that long; compare with a profile taken when things were fast; fix; re-profile. For a Python job, `py-spy` (sampling, attaches without a restart) and Python 3.12's perf support give flame graphs; for the JVM, async-profiler; for Go, `pprof`.

> **Pitfall:** Profiling an optimised binary without symbols gives hexadecimal addresses and "unknown" frames. Keep symbols (or separate debug files), and when stacks look truncated after two frames, the library was built without frame pointers.

> **Pitfall:** Reading a flame graph's x-axis as time. It is not a timeline. Two adjacent boxes did not run one after the other; they are just different stacks that were sorted by name.

> **Tip:** Compare two flame graphs with a **differential** flame graph (`difffolded.pl` from Brendan Gregg's FlameGraph repo) to see what changed between a fast and a slow run.

::: deeper
**How `perf record` really samples.** The CPU has a performance monitoring unit (PMU) with counters for events such as cycles. `perf` programs a counter to overflow every N events; the overflow raises an interrupt (non-maskable where possible), and the kernel records the instruction pointer and, with `-g`, walks the stack. In a virtual machine the PMU is often not exposed, so `perf` falls back to a software timer (`cpu-clock`), which is less precise and cannot be used for cache-miss profiling. That is common on cloud instances and worth knowing before you conclude that `perf` "does not work".

**Stack walking methods.** Frame pointers (`rbp` on x86-64, `x29` on arm64) are the cheapest: follow the linked chain. `--call-graph dwarf` copies chunks of the stack and unwinds later using debug info: works without frame pointers and gives larger recordings with more overhead. `--call-graph lbr` uses a hardware branch record on Intel CPUs. The trade-off is overhead against completeness.

**Off-CPU and wall-clock.** A CPU profile answers "where do we burn cycles?" A service that is slow while the CPUs are idle needs an **off-CPU flame graph** (time blocked, by stack), built with eBPF tools such as `offcputime` from BCC, or a wall-clock sampler (`py-spy --idle`, async-profiler in wall mode).

**Skid and inlining.** The reported instruction can be a few instructions after the one that caused the event ("skid"), and inlined functions vanish into their caller unless debug info is available. Read `perf annotate` output with that in mind.

**Overhead.** At 99 Hz `perf record -g` costs very little for most workloads. Going to 10 000 Hz to "get more detail" mostly adds overhead and data; a longer recording gives better statistics than a faster one.

> **Interview:** "How would you find why a Linux service is using 90% CPU?" Confirm with `top -H` which threads are busy, and whether the time is `us` or `sy`. Then take a CPU profile: `perf record -F 99 -g -p PID -- sleep 30` and make a flame graph. The widest frames at the top show where cycles go. If `sy` is high I would run `strace -c` or `perf trace` to see the system call mix.

> **Interview:** "Sampling versus tracing?" Sampling interrupts at a fixed rate and records the stack: low, predictable overhead and a statistical answer about where time goes. Tracing records every event: exact counts and sequences but with overhead that grows with event frequency and that can distort the result. Use sampling to find the hot spot, tracing to understand it.
:::

::: check
?? What does the width of a box in a flame graph mean, and what does its vertical position mean?
Width is the share of samples in which that function was on the stack (relative time). Vertical position is stack depth: the bottom is the entry point and the top is the function that was running at the time of the sample.

?? Why does `perf record` commonly use `-F 99` instead of 100?
To avoid sampling in lockstep with periodic activity that runs at 100 Hz (such as timer ticks), which would bias the result.

?? A service is slow but CPU usage is 5%. Will a CPU flame graph help?
Not much: a CPU profile only sees time on the CPU. The time is being spent waiting (locks, disk, network), so you need an off-CPU or wall-clock profile, or tools such as `strace -T`, `iostat` and eBPF tools that show blocked time.
:::

::: resources
- Article: [Flame Graphs](https://www.brendangregg.com/flamegraphs.html) · the inventor's explanation, with every variant
- Article: [perf Examples](https://www.brendangregg.com/perf.html) · dozens of tested `perf` one-liners
- Video: [Visualizing Performance: The Developers' Guide to Flame Graphs](https://www.youtube.com/watch?v=VMpTU15rIZY) · Brendan Gregg at YOW! 2022
- Video: [Perf in Netflix](https://www.youtube.com/watch?v=UVM3WX8Lq2k) · Kernel Recipes talk on using `perf` in production
- Repo: [brendangregg/FlameGraph](https://github.com/brendangregg/FlameGraph) · `stackcollapse-*.pl` and `flamegraph.pl`
- Docs: [perf wiki](https://perfwiki.github.io/main/) · the kernel profiler's tutorial and documentation
- Blog: [Julia Evans: How does perf work?](https://jvns.ca/blog/2016/03/12/how-does-perf-work-and-some-questions/) · reading the kernel source to see how sampling works
:::

### eBPF, bpftrace and the BCC tools

::: plain
The kernel is a busy building and normally you cannot put a camera inside it. Adding a camera meant rebuilding the building (writing a kernel module, which can crash everything). **eBPF** is a safe way to bolt a tiny, checked camera onto any door or hallway while the building is open: the kernel inspects your little program first, promises it cannot loop forever or touch wrong memory, and then runs it whenever that event happens. You ask precise questions ("how long does each disk read take, as a histogram?") and pay only for the events you watch.
:::

**What eBPF is.** BPF began as a packet filter (the "Berkeley Packet Filter" behind `tcpdump`). **Extended BPF** (eBPF, usually just "BPF") is a small virtual machine inside the Linux kernel. You write a program, the kernel **verifier** proves it is safe (it terminates, stays within memory bounds, calls only allowed helper functions), a JIT compiler turns it into native code, and it is attached to an event: a **kprobe** on any kernel function, a **uprobe** on a user-space function, a static **tracepoint**, a perf event or a network hook. Results go into **maps** (counters, histograms, hash tables) that user space reads. Because the aggregation happens in the kernel, you can count a million events a second without sending a million records to user space.

**Why performance engineers care.** `strace` and `perf` each answer only some questions. eBPF answers "show me X, in the shape I need, for events I pick, now, on a production machine" with overhead low enough to leave running for seconds or minutes. It is the basis of `bpftrace`, the BCC tool collection, Cilium networking and many security and observability products.

**The tools.**

- **`bpftrace`**: a high-level language for one-liners and short scripts, like `awk` for kernel events.
- **BCC** (BPF Compiler Collection): Python and C toolkit with around a hundred ready-made tools (`opensnoop`, `execsnoop`, `biolatency`, `tcpretrans`, `runqlat`, `profile`, `offcputime`...). On Debian and Ubuntu the tools are installed with a `-bpfcc` suffix (`opensnoop-bpfcc`).
- **libbpf and CO-RE**: the way to ship compiled BPF programs that run across kernel versions, used by newer tool builds (`libbpf-tools`).

**What this machine supports.** I could only inspect, not run, BPF tools here (they need root, and `bpftrace` and BCC are not installed in the test environment). The Ubuntu 24.04 VM (kernel 6.8) reports `CONFIG_BPF_SYSCALL=y`, `CONFIG_BPF_JIT=y`, `CONFIG_DEBUG_INFO_BTF=y` in `/boot/config-*`, and has `/sys/kernel/btf/vmlinux`, which is what modern CO-RE tools need. Unprivileged BPF was restricted (`kernel.unprivileged_bpf_disabled` was 2), so everything below needs `sudo` on a machine of yours. **None of the following commands was run for this guide.**

**`bpftrace` one-liners** (from the project's documented patterns; run as root):

```bash
# which files is each process opening? (a live opensnoop)
bpftrace -e 'tracepoint:syscalls:sys_enter_openat { printf("%s %s\n", comm, str(args->filename)); }'

# which processes make the most system calls?
bpftrace -e 'tracepoint:raw_syscalls:sys_enter { @[comm] = count(); }'

# latency histogram of vfs_read in nanoseconds
bpftrace -e 'kprobe:vfs_read { @s[tid] = nsecs; }
             kretprobe:vfs_read /@s[tid]/ { @ns = hist(nsecs - @s[tid]); delete(@s[tid]); }'

# sample on-CPU stacks at 99 Hz for the command "java", print when you press Ctrl-C
bpftrace -e 'profile:hz:99 /comm == "java"/ { @[ustack] = count(); }'
```

Read the first one: `tracepoint:syscalls:sys_enter_openat` is the event; the block runs each time it fires; `comm` is the command name and `args->filename` the argument; `@name` variables are maps. On exit with Ctrl-C, `bpftrace` prints all maps, so `@ns` becomes a power-of-two histogram. `/ ... /` is a filter predicate. That small grammar (probe, predicate, action, maps) is the whole language you need at first.

**BCC tools for the incidents that happen most** (run as root; add `-bpfcc` on Ubuntu):

| Symptom | Tool | What it shows |
|---|---|---|
| Disk is slow | `biolatency`, `biosnoop` | histogram of block I/O latency; every I/O with PID, size, latency |
| A file is slow or missing | `opensnoop`, `filetop`, `ext4slower 10` | which files are opened; the busiest files; operations slower than 10 ms |
| TCP is slow | `tcpretrans`, `tcplife`, `tcpconnect` | retransmissions with addresses; connection lifetimes and bytes; new connections |
| CPU saturated | `runqlat`, `cpudist`, `profile` | scheduler run-queue wait time; on-CPU time per slice; sampled stacks |
| Process waits a lot | `offcputime` | stacks and total time blocked, for an off-CPU flame graph |
| Something keeps spawning | `execsnoop` | every new process with arguments |
| Memory leak suspect | `memleak` | outstanding allocations by stack |

**An investigation in three steps.** The disk looks slow in `iostat` (high `await`). Step 1: `biolatency 10 1` shows a bimodal histogram, most I/Os at 100 microseconds and a tail at 50 ms. Step 2: `biosnoop` shows that the slow ones all belong to `jbd2` (the file system journal) or to a backup job. Step 3: `ext4slower 10` shows which files and operations were affected. That narrows "the disk is slow" to one process and one kind of I/O in minutes, without guessing.

> **Pitfall:** Running BPF tools without knowing the event rate. Tracing `vfs_read` or every network packet on a busy server can add real overhead even in the kernel. Start with counting, aggregate in maps, and avoid printing one line per event at a million events a second.

> **Pitfall:** Kernel function names and argument layouts change between versions, so a kprobe one-liner from a blog post for 4.x may fail on 6.x. Prefer **tracepoints** (stable interface) over kprobes when one exists, and check with `bpftrace -l 'tracepoint:syscalls:*openat*'`.

> **Tip:** `bpftrace -l '...'` lists available probes, and `bpftrace -lv tracepoint:syscalls:sys_enter_openat` prints the argument names. It saves guesswork.

::: deeper
**The verifier.** Before a program loads, the verifier simulates every possible path: bounded loops only (or provably terminating), no out-of-range pointer arithmetic, no reading uninitialised stack, maximum instruction counts, and only allowed helper calls. This is why BPF tools are safe to try in production compared with kernel modules, and why some programs are rejected with cryptic messages. It is also a security boundary, which is why many distributions restrict who can load programs (`kernel.unprivileged_bpf_disabled`) and why loading them needs `CAP_BPF` and `CAP_PERFMON` or root.

**Maps and the cost model.** Per-CPU hash and array maps avoid locking. Histograms (`hist`, `lhist`) are arrays of counters in the kernel. The dominant cost is the per-event probe overhead: a tracepoint or kprobe costs on the order of hundreds of nanoseconds, which is negligible at 10 000 events per second and significant at 10 million.

**CO-RE and BTF.** Compile-Once Run-Everywhere uses **BTF** (compact type information embedded in the kernel, exposed at `/sys/kernel/btf/vmlinux`) so that a compiled BPF program can adapt structure field offsets at load time. Without it, BCC has to compile C against kernel headers on the target machine each time you start a tool, which needs headers and a compiler there.

**Beyond tracing.** The same machinery powers XDP (fast packet processing at the network driver), `tc` filters, cgroup hooks, security (LSM) programs, and production observability agents. Kubernetes networking (Cilium) and profilers such as Parca and Pyroscope use it.

**On macOS.** DTrace is the equivalent (`dtrace`, `dtruss`, `fs_usage`), but SIP restricts it heavily. On a Mac, do eBPF work inside a Linux VM; a container alone is not enough, because containers share the VM's kernel and need privileges to load BPF programs.

> **Interview:** "What is eBPF and why is it safe?" It is a sandboxed virtual machine in the Linux kernel. User space submits a small program; the verifier checks that it terminates and only accesses permitted memory, the JIT compiles it, and it is attached to a kernel or user event. Data is aggregated in kernel maps and read from user space. Safety comes from the verifier and from the restricted helper functions, so a bug cannot crash the kernel the way a faulty module can.

> **Interview:** "Disk latency spikes: how would you investigate without rebooting or restarting the service?" Start with `iostat -x` to confirm which device and whether it is latency or queue depth. Then `biolatency` for the latency distribution, `biosnoop` to attribute the slow I/Os to processes and sectors, and `ext4slower` or `xfsslower` to see the files. All of these can run on the live server with low overhead.
:::

::: check
?? What are the four parts of a `bpftrace` one-liner?
A probe (the event to attach to), an optional predicate in slashes (filter), an action block (code to run) and maps (`@name`) that aggregate results, which `bpftrace` prints when it exits.

?? Why is attaching a tracepoint usually preferable to a kprobe?
Tracepoints are stable, documented interfaces in the kernel, while kprobes attach to internal function names and arguments that can change between kernel versions.

?? Which tool shows a histogram of block I/O latency, and which one attributes each I/O to a process?
`biolatency` gives the histogram. `biosnoop` prints each I/O with the PID, command, size and latency.
:::

::: resources
- Article: [BPF Performance Tools (book site)](https://www.brendangregg.com/bpf-performance-tools-book.html) · the tool diagrams and the table of contents
- Video: [Performance Superpowers with Enhanced BPF](https://www.youtube.com/watch?v=oc9000dM9-k) · USENIX ATC '17 talk that introduced BPF tracing
- Video: [Performance Wins with BPF: Getting Started](https://www.youtube.com/watch?v=wyfhjr_ufag) · a short keynote with real examples
- Repo: [bpftrace/bpftrace](https://github.com/bpftrace/bpftrace) · source, the reference guide and the one-liner tutorial
- Repo: [iovisor/bcc](https://github.com/iovisor/bcc) · the BCC tools with a description of every one
- Docs: [eBPF documentation (ebpf.io)](https://ebpf.io/what-is-ebpf/) · overview of the technology and ecosystem
- Article: [A thorough introduction to eBPF (LWN)](https://lwn.net/Articles/740157/) · how programs, maps and the verifier fit together
:::

### Core dumps and post-mortem debugging with gdb

::: plain
When a plane crashes, investigators do not ask the plane to fly again; they read the flight recorder. A **core dump** is a program's flight recorder: when a process dies from a fatal signal (for instance a segmentation fault), the kernel can write a file holding a snapshot of its memory and registers at that instant. Later, even on a different machine, a debugger such as `gdb` opens the file and shows where the program was, what it was doing and what its variables held. That is **post-mortem** debugging.
:::

**What happens at a crash.** A bad memory access makes the CPU raise a fault; the kernel turns it into the signal `SIGSEGV`. If the process has no handler, the default action is to terminate it **and dump core**. The same is true for `SIGABRT` (raised by `abort()`, failed `assert` and glibc detecting heap corruption), `SIGBUS`, `SIGFPE` and `SIGILL`. The shell reports the exit status as 128 plus the signal number: segmentation fault is signal 11, so **139**; abort is 6, so **134**; being killed by the OOM killer or `kill -9` is 9, so **137**.

I compiled a C program that dereferences a null pointer and ran it on macOS:

```c
#include <stdio.h>
#include <stdlib.h>

struct job { int id; char *name; };

static int name_length(const struct job *j) {
    int n = 0;
    while (j->name[n]) n++;          /* crashes when name is NULL */
    return n;
}

int main(void) {
    struct job j = { 7, NULL };
    printf("job %d\n", j.id);
    fflush(stdout);
    printf("length %d\n", name_length(&j));
    return 0;
}
```

```bash
clang -Wall -g -o crash crash.c && ./crash; echo "exit=$?"
```

```text
job 7
exit=139
```

It printed the first line, then died with status 139 (128 + 11). The program gave no message at all: the shell prints "Segmentation fault" only in interactive use. A core dump would let you see exactly where.

**Enabling core dumps on Linux.** Three things must line up:

1. **The size limit.** `ulimit -c` is the maximum core file size for the shell and its children; distributions usually default it to 0, which means "no core file". `ulimit -c unlimited` enables it for that shell (it does not persist; production services set `LimitCORE=` in the systemd unit).
2. **Where it goes.** `/proc/sys/kernel/core_pattern` says so. The value `core` means a file named `core` in the process's working directory; a value starting with a pipe, such as `|/lib/systemd/systemd-coredump ...` (systemd distributions) or `|/usr/share/apport/apport ...` (Ubuntu desktop with apport), sends it to a helper program that stores and compresses it. The Ubuntu VM here had the value `core`.
3. **Permissions.** Setuid programs and processes that changed their user ID do not dump unless `fs.suid_dumpable` allows it; containers write to their own filesystem unless the pattern points elsewhere, and the pattern is **host-wide**, not per container.

I tested the mechanism in a container by making a `sleep` process crash on purpose with `kill -SEGV` (an example of "a process dying from SIGSEGV", without writing any buggy code):

```bash
docker run --rm --pull=never --entrypoint sh a1ed56cfb0e7 -c '
  ulimit -c unlimited
  cd /tmp; sleep 100 & P=$!; sleep 0.3
  kill -SEGV $P; wait $P; echo "exit=$?"
  ls -l /tmp | grep core
  od -A d -t x1z -N 20 /tmp/core'
```

```text
exit=139
Segmentation fault (core dumped)
-rw------- 1 root root 417792 Jan  1 17:50 core
0000000 7f 45 4c 46 02 01 01 00 00 00 00 00 00 00 00 00  >.ELF............<
0000016 04 00 b7 00                                      >....<
```

Exit 139 as predicted and a 417 KB file named `core`. The file starts with `ELF` (core files use the same format as executables), and the bytes `04 00` at offset 16 mean type 4, `ET_CORE`, with `b7 00` being machine 183, aarch64 (this VM). The core holds the process's memory mappings and registers, not a copy of your files.

**Getting a backtrace with `gdb`.** Compile with `-g` so the debugger knows file and line names, and keep the **exact binary** that produced the core (build IDs must match). `gdb` is not installed in the test environment and is not usable on a Mac in the same way, so **the session below was not run here**; it is the standard sequence:

```bash
gcc -g -O0 -o crash crash.c
ulimit -c unlimited
./crash                       # Segmentation fault (core dumped)
gdb ./crash core              # or: gdb -batch -ex bt ./crash core
```

Inside `gdb`:

| Command | Meaning |
|---|---|
| `bt` | backtrace: the call stack at the crash, innermost frame first |
| `bt full` | the same with local variables of each frame |
| `frame 1` (or `f 1`) | switch to frame 1 to inspect its variables |
| `print j->name` | print an expression in the current frame |
| `info locals`, `info args` | all locals or arguments of the frame |
| `info threads`, `thread apply all bt` | every thread's stack (essential for hangs and multi-threaded crashes) |
| `info registers`, `x/16gx $sp` | registers and raw memory |
| `list` | show source around the current line |

For this program the backtrace would name `name_length` at `crash.c:8` called from `main` at line 16, and `print j->name` would show `0x0`. An AddressSanitizer build gives the same answer with no core file and no debugger: I compiled the same file with `clang -g -fsanitize=address` and it printed

```text
==44704==ERROR: AddressSanitizer: SEGV on unknown address 0x000000000000 (pc 0x0001020acb14 bp 0x00016dd52850 sp 0x00016dd52810 T0)
==44704==The signal is caused by a READ memory access.
==44704==Hint: address points to the zero page.
    #0 0x0001020acb14 in name_length crash.c:8
    #1 0x0001020ac99c in main crash.c:16
```

(The process ID and addresses change each run.) ASan is excellent in testing and CI for catching overflows and use-after-free bugs with a readable stack, with a typical slowdown of around 2 times; the security side of such bugs is covered in the networking and security course.

**On systemd systems.** `coredumpctl list` shows stored dumps, `coredumpctl info PID` the details and `coredumpctl gdb PID` opens the latest in `gdb`. I did not run these (the tool was not in the test VM).

**On macOS.** Core dumps are off by default; they go to `/cores` when enabled, with large files, and the debugger is `lldb` (`lldb -c /cores/core.1234`). For most Mac work you use the crash reports in Console or run under a debugger.

**Other languages.** Python: `python -X faulthandler script.py` (or `import faulthandler; faulthandler.enable()`) prints the Python traceback when the interpreter itself crashes. I ran `python3 -X faulthandler -c "import ctypes; ctypes.string_at(0)"`, and it printed `Fatal Python error: Segmentation fault` followed by the Python stack (`string_at` in `ctypes/__init__.py`, then `<module>`). The JVM writes an `hs_err_pid*.log` file on a crash, and Go prints goroutine stacks to stderr on a panic (`GOTRACEBACK=crash` gives a core).

> **Pitfall:** Debugging a core with a different binary, or a stripped one. Addresses will not match, and you get `??` frames. Archive the exact binary and its debug symbols with every release.

> **Pitfall:** Core files can contain passwords, keys and customer data, because they are a copy of process memory. Restrict who can read them, do not attach them to public bug reports and do not leave them in shared folders.

> **Tip:** For a hung (not crashed) process, `gcore PID` or `gdb -p PID -batch -ex "thread apply all bt"` takes a snapshot you can analyse offline, at the cost of pausing the process briefly.

::: deeper
**What a core contains.** It is an ELF file with program headers that describe each memory mapping of the process (stack, heap, libraries, mapped files) and notes holding registers, signal information and the list of mapped files. Files mapped read-only from disk are usually **not** copied, because gdb reads them from the original binaries; this is the reason you need the exact same libraries (or a sysroot) when analysing on another machine. `/proc/PID/coredump_filter` controls which kinds of mapping are included.

**Frame pointers and optimisation.** With `-O2`, variables may live in registers or be optimised out (`<optimized out>` in `gdb`), and inlining hides frames. For debugging, `-Og` or `-O1 -g -fno-omit-frame-pointer` is a reasonable compromise; production builds often keep `-g` in a separate debug file (`objcopy --only-keep-debug`, or the distribution's `-dbg` packages) and use `debuginfod` to fetch it automatically when `gdb` needs it.

**Containers and Kubernetes.** The core pattern is a host-level setting, and the helper in a pipe pattern runs on the host. A crashing container may produce no core unless the host is configured, and the file may land in the host's namespace. Many teams prefer catching the crash in-process (faulthandler, sanitizers, crash reporters) instead.

**Hangs, not crashes.** To see why a multi-threaded program is stuck, `thread apply all bt` shows every thread: a deadlock appears as two threads each waiting for a lock the other holds. Combine with `strace -p` for the kernel view.

> **Interview:** "A C service crashed in production with no logs. What do you do?" Check whether core dumps were enabled (`ulimit -c`, `core_pattern`, `coredumpctl list`). Open the core with `gdb binary core` using the exact binary and symbols, run `bt` and `thread apply all bt`, inspect the variables in the crashing frame, and check the signal (`SIGSEGV`, `SIGABRT`). If there is no core, I enable it and add sanitizers or logging, and try to reproduce the crash under ASan.

> **Interview:** "What does exit code 139 mean?" The process was killed by signal 11 (128 + 11), a segmentation fault: it accessed memory it was not allowed to. 134 is `SIGABRT` (abort or failed assertion), and 137 is `SIGKILL` (for example the OOM killer or `kill -9`).
:::

::: check
?? Which three things decide whether a Linux crash produces a usable core file?
The core size limit (`ulimit -c`, or `LimitCORE` for a service), the `core_pattern` that says where and how it is written, and permission and security settings (for example setuid programs and container boundaries).

?? What is the difference between `bt` and `bt full` in `gdb`?
`bt` prints the function call stack. `bt full` also prints the local variables of each frame, which often reveals the bad value (a null pointer, a negative size).

?? Why must you keep the exact binary that produced a core file?
The core holds memory and registers but relies on the executable and libraries for code, symbols and line information. With a different build, addresses and build IDs do not match and `gdb` shows wrong or missing frames.
:::

::: resources
- Video: [gdb core dump analysis for beginners](https://www.youtube.com/watch?v=mlfz6c9frSU) · a short hands-on demonstration
- Video: [Linux Application Tracing with strace and friends](https://www.youtube.com/watch?v=l06J89Inrwo) · Red Hat's overview, useful alongside core dump analysis
- Docs: [core(5) manual page](https://man7.org/linux/man-pages/man5/core.5.html) · when and where a core is written, the size limit and `core_pattern`
- Docs: [Debugging with GDB](https://sourceware.org/gdb/current/onlinedocs/gdb.html) · the official manual, including post-mortem debugging
- Docs: [coredumpctl(1)](https://www.freedesktop.org/software/systemd/man/latest/coredumpctl.html) · managing core dumps on systemd systems
- Blog: [Julia Evans: Three steps to learning GDB](https://jvns.ca/blog/2014/02/10/three-steps-to-learning-gdb/) · a gentle start with `gdb`
- Docs: [AddressSanitizer](https://clang.llvm.org/docs/AddressSanitizer.html) · what it detects and how to build with it
:::

### Playbook: high CPU, memory growth and a process that hangs

::: plain
A doctor facing a sick patient follows a routine: check vital signs, narrow down which organ, then run the one test that fits. These three playbooks are such routines for three common complaints: the machine is burning CPU, a process keeps eating memory, or a process just sits there and does nothing. In each, you first classify the problem in a minute with cheap commands, and only then reach for the heavier tools.
:::

**Playbook 1: high CPU.**

1. **Confirm and locate.** `vmstat 1 5` (is `r` above the CPU count? is it `us` or `sy`?), then `top` (press `1` for per-CPU, `H` for threads). One CPU at 100% and the others idle means a single-threaded hot loop. All CPUs busy means real demand or saturation.
2. **Identify the process.** `ps -eo pid,stat,pcpu,pmem,rss,wchan:14,comm --sort=-pcpu | head`. In my container test this printed:

```text
    PID STAT %CPU %MEM   RSS WCHAN          COMMAND
      7 R    99.1  0.0  1120 -              yes
      1 Ss    0.0  0.0  1540 do_wait        sh
     11 R     0.0  0.0  2960 -              ps
     12 S     0.0  0.0  1196 pipe_read      head
```

   `R` with a dash in `WCHAN` means running, not sleeping. The sleepers show what they wait for (`do_wait`, `pipe_read`).
3. **Split user from system time.** High `us`: your code, so profile it (`perf`, `py-spy`, a flame graph). High `sy`: many system calls or kernel work, so `strace -c -p PID` for a few seconds or `perf trace`. The `yes` loop showed `us 24, sy 77` because it made millions of `write` calls.
4. **Check the cause of the demand.** Did traffic rise, did a deploy change, is a retry loop or a cron job running? `ps -eo lstart,cmd` and your deploy log answer that faster than any profiler.
5. **Check the container limit.** A process under a cgroup CPU quota can be throttled at low CPU use: read `cpu.stat` (`nr_throttled`).
6. **Fix and re-measure.** The fix is the last step, and you compare the same metrics afterwards.

**Playbook 2: memory growth.** Separate three things that are often confused: memory *used by processes*, memory used by the *page cache* (reclaimable and normal) and memory *lost to leaks*.

1. `free -m`: look at `available`, not `free`. Falling `available` over hours is the signal; a big `buff/cache` is not.
2. `ps -eo pid,rss,comm --sort=-rss | head` finds the biggest processes. `RSS` is resident memory, and shared pages are counted in every process that maps them, so use `Pss` from `/proc/PID/smaps_rollup` for fair shares.
3. **Watch one process over time.** A leak is a line that only goes up. I wrote a Python loop that keeps adding 20 MiB to a list ("a cache that forgets to evict") and printed `VmRSS` from `/proc/self/status` after each step, on the Ubuntu VM:

```python
cache = []
for step in range(5):
    for _ in range(20):
        cache.append(bytearray(1024 * 1024))
    with open("/proc/self/status") as f:
        rss = [l.split()[1] for l in f if l.startswith("VmRSS")][0]
    print(f"step {step}: VmRSS {int(rss)//1024} MiB, cache entries {len(cache)}")
```

```text
step 0: VmRSS 28 MiB, cache entries 20
step 1: VmRSS 48 MiB, cache entries 40
step 2: VmRSS 68 MiB, cache entries 60
step 3: VmRSS 88 MiB, cache entries 80
step 4: VmRSS 108 MiB, cache entries 100
```

   A straight 20 MiB staircase tracks the 20 new entries per step: memory grows with live objects the program still references. In production you would sample the same number from `ps` or `pidstat -r 60` every minute, or from your metrics system, and compare with the request rate.
4. **Find who holds it.** For Python use `tracemalloc` snapshots or `objgraph`; for the JVM a heap dump (`jcmd PID GC.heap_dump`); for C `valgrind --leak-check=full` or AddressSanitizer's leak checker; on Linux `memleak` from BCC for a live process. Compare two snapshots minutes apart: the growing type is the suspect.
5. **Swap and pressure.** `vmstat` columns `si`/`so` and `/proc/pressure/memory` tell you if the machine is already paying for it.
6. **Confirm an OOM kill.** When memory runs out, the kernel's **OOM killer** picks a process and sends it SIGKILL. The trace is in the kernel log: `dmesg -T | grep -i -E 'out of memory|oom'` or `journalctl -k`, which names the victim and the `oom_score`. I reproduced one safely in a container with a 32 MB limit (`docker run --memory=32m --memory-swap=32m`) running `tail /dev/zero`, which reads an endless line and so grows without bound:

```text
Killed
unreachable
OOMKilled=true ExitCode=0
```

   `Killed` is the shell reporting SIGKILL for `tail`. The container's own shell survived (it printed `unreachable` and exited 0), so `docker inspect` showed `OOMKilled=true` but exit code 0: the OOM killer chose the biggest process inside the limit, not necessarily the main process. In Kubernetes the container usually dies with exit 137 when the main process is the victim. Raise the limit only after you know whether it is a leak or a genuinely larger working set.

**Playbook 3: a process that hangs.** "Hung" covers four different states, and the first command separates them:

| State in `ps` / `top` | Meaning | Next step |
|---|---|---|
| `R`, high CPU | busy loop, not really hung | profile it (Playbook 1); `py-spy dump`, `jstack` or `gdb -p` for a few stack samples |
| `S`, 0% CPU | waiting for an event: network, lock, child, pipe | `strace -p PID`: the last call names it; `lsof -p PID` shows the socket or file |
| `D` | uninterruptible, waiting on a device or NFS | `cat /proc/PID/wchan`; check `dmesg`, `iostat`, the NFS server. `kill -9` will not work until the I/O returns |
| `Z` | zombie: finished, parent has not collected it | the parent must call `wait`; restart or fix the parent; the zombie itself uses no CPU |

I made the `S` case on purpose: a FIFO created with `mkfifo` and `cat /tmp/p &`. Opening a FIFO for reading blocks until a writer appears:

```text
    PID STAT WCHAN                CMD
      8 S    wait_for_partner     cat /tmp/p
```

No tool was needed beyond `ps` and the `WCHAN` column: the process is waiting for a partner on a pipe, not computing. With `strace -p` (not run here) you would see the process parked in `openat(...)`. For a multi-threaded program that is hung on locks, take all stacks (`gdb -p PID -batch -ex "thread apply all bt"`, or `jstack PID` for Java, `py-spy dump --pid PID` for Python) and look for threads waiting on each other. A network hang shows up as `connect` or `recvfrom` in `strace`, a socket in `SYN_SENT` or `ESTAB` with a stuck send queue in `ss -tnp`, and it is often a missing timeout in the client code.

> **Pitfall:** Restarting before collecting evidence. Save `ps`, `top -H -b -n1`, `ss -tnp`, the stacks and the last 200 lines of logs first (30 seconds of work), then restart. Otherwise you will meet the same incident again.

> **Pitfall:** Treating high `buff/cache` as a leak, or `kill -9` on a process in `D` state and concluding the machine is broken. Cache is reclaimable, and `D` processes ignore signals until their I/O completes.

> **Tip:** Write a one-screen "first minute" script for your team: `uptime; vmstat 1 3; free -m; df -h; ps -eo pid,stat,pcpu,pmem,rss,comm --sort=-pcpu | head; dmesg -T | tail -20`. Running the same minute every time builds comparison habits.

::: deeper
**Reading the OOM report.** The kernel log prints the memory state (free, zones, per-process table with `rss`, `oom_score_adj`) and the victim. `oom_score_adj` (range -1000 to 1000, in `/proc/PID/oom_score_adj`) biases the choice: -1000 exempts a process, which kubelet and databases use for key daemons. With cgroup v2 the limit is `memory.max`; when a cgroup hits it the kernel first reclaims, then kills inside that cgroup, and `memory.events` counts `oom_kill`. `systemd-oomd` and the Kubernetes eviction manager act earlier, using PSI or usage thresholds.

**Memory that is not a leak.** Fragmentation and allocator behaviour (glibc arenas holding freed memory; `MALLOC_ARENA_MAX`, or jemalloc) can make RSS grow and plateau. Java heap settings make RSS look large by design. Transparent huge pages can inflate RSS. Page cache dirty data counts toward cgroup limits. So "RSS grows" is a question, not a verdict: does it keep growing with no workload change?

**Load high, CPU idle.** A recurring trap: load is 40, CPUs idle 90%. The tasks are in `D`, often on a slow NFS mount, a full or failing disk or a stuck `fsync`. `ps -eo stat,wchan:30,cmd | awk '$1 ~ /^D/'` lists them, and PSI `io` confirms.

**Thread dumps.** For the JVM, three dumps 10 seconds apart (`jstack` or `kill -3`) show which threads stay in the same frame: the real hang or bottleneck. The same idea applies to `gdb` and `py-spy`.

> **Interview:** "A process is using 100% of one core. How do you find out why?" Confirm with `top -H` that one thread is busy, whether it is `us` or `sy`, then take a CPU profile (`perf record -g -p PID`, `py-spy`, async-profiler) or several stack dumps. A hot loop shows the same frames every time. If it is `sy`, `strace -c` shows which system call dominates.

> **Interview:** "A container keeps restarting with exit code 137. What do you check?" 137 is SIGKILL (128 + 9), most often the OOM killer. I check `docker inspect` or `kubectl describe pod` for `OOMKilled`, the cgroup `memory.events`, the memory limit against the working set, and whether the memory curve is a leak (rising forever) or a peak (rising on a job such as a large batch).
:::

::: check
?? Memory on a server shows "free: 200 MB, buff/cache: 25 GB". Is it a problem?
No. Linux uses spare memory as page cache and reclaims it when programs need it. Check `available`, swap activity and pressure instead.

?? A process is in state `D`. Can you kill it?
Not until the I/O it is waiting for finishes: uninterruptible sleep ignores signals, even SIGKILL. Find what it waits on (`wchan`, `dmesg`, `iostat`, the NFS server) and fix that.

?? How do you prove a process is leaking memory rather than just using a lot?
Sample its RSS (or Pss) over time under a steady workload. If it keeps rising and never plateaus, it is a leak; a heap or allocation profile at two points then shows which objects grow.
:::

::: resources
- Video: [Broken Linux Performance Tools](https://www.youtube.com/watch?v=OPio8V-z03c) · SCALE14x talk on what tools mislead you and how to check them
- Video: [Linux Performance Analysis in 60 seconds](https://www.youtube.com/watch?v=ZdVpKx6Wmc8) · the short checklist used at the start of an incident
- Article: [Linux Performance Analysis in 60,000 Milliseconds](https://netflixtechblog.com/linux-performance-analysis-in-60-000-milliseconds-accc10403c55) · the ten commands explained
- Docs: [Memory management concepts (kernel documentation)](https://docs.kernel.org/admin-guide/mm/concepts.html) · pages, reclaim and the OOM killer's place in them
- Docs: [Control group v2: memory controller](https://docs.kernel.org/admin-guide/cgroup-v2.html) · `memory.max`, `memory.events` and the OOM behaviour per cgroup
- Blog: [Julia Evans: How much memory is my process using?](https://jvns.ca/blog/2016/12/03/how-much-memory-is-my-process-using-/) · RSS, shared pages and what to measure
- Repo: [py-spy](https://github.com/benfred/py-spy) · sampling profiler and stack dumps for running Python processes
:::

### Playbook: disk full, slow disk and inode exhaustion

::: plain
A wardrobe can be "full" in three ways: too many clothes by volume, too many hangers used for tiny items, or a coat someone threw away that is still hanging on the rail. Disks are the same. You can run out of **blocks** (space), out of **inodes** (the file-record slots), or have space held by **deleted files that a program still has open**. The commands are different for each, so you check in order.
:::

**The order of questions.**

[[fig:perf_diskfull]]

**Step 1: blocks or inodes?** `No space left on device` (`ENOSPC`) is the same message for both. `df -h` shows blocks; `df -i` shows inodes. I tested inode exhaustion with a 10 MB `tmpfs` that was limited to 50 inodes (`--tmpfs /small:size=10m,nr_inodes=50`) and created empty files until it refused:

```text
created 49 files
touch: cannot touch 'one-more': No space left on device
tmpfs            10M     0   10M   0% /small
tmpfs              50    50     0  100% /small
```

The first `df` line is the blocks view: 0 used, 0% full. The second is `df -i`: 50 of 50 inodes used. The disk has all its space and still cannot create a file. In real life this comes from millions of tiny files (mail queues, session files, a runaway cache directory, many small Spark output files). The remedy is to delete or consolidate the files; on ext4 the inode count is fixed when the file system is made (`mkfs.ext4 -N`, or the inode ratio), while XFS allocates inodes dynamically and rarely runs out.

**Step 2: who is using the space?** For blocks, walk down the tree:

```bash
du -xh --max-depth=1 /var | sort -rh | head        # the -x stays on one file system
find /var -xdev -type f -size +500M -exec ls -lh {} \;
du --inodes -x /var | sort -rn | head              # for the inode case (GNU du)
```

I built a sample tree in a container (30 MB in `/w/a`, 5 MB in `/w/b`, plus a few small files) and got:

```text
36M	/w
31M	/w/a
5.1M	/w/b
8	/w
5	/w/b
2	/w/a
```

The first three lines are sizes from `du -xh`, the second three are inode counts from `du --inodes`. Repeat the command on the biggest directory until you find the culprit: typically logs, a core dump, Docker layers, old Spark shuffle or temp data, or a database's write-ahead log. `ncdu` does the same interactively if it is installed. `-x` matters: without it `du` crosses into other mounts and gives a misleading total.

**Step 3: `df` says full, `du` finds nothing.** This is the classic. The space belongs to a file that was **deleted while a process still held it open**. Unlinking removes the name, but the kernel frees the data only when the last open descriptor closes, so `du` (which walks names) cannot see it while `df` (which asks the file system) still counts it. Reproduction in a container on a 20 MB `tmpfs`:

```bash
cd /data; dd if=/dev/zero of=big.log bs=1M count=8
sleep 300 < big.log & P=$!        # a process that holds the file open
df -h /data | tail -1 ; du -sh /data
rm big.log
df -h /data | tail -1 ; du -sh /data
ls -l /proc/$P/fd
```

```text
tmpfs            20M  8.0M   12M  40% /data
8.0M	/data
after rm:
tmpfs            20M  8.0M   12M  40% /data
0	/data
lr-x------ 1 root root 64 Jan  1 17:49 0 -> /data/big.log (deleted)
```

After `rm`, `du` says 0 but `df` still says 8.0M used, and `/proc/PID/fd` shows `(deleted)`. The fix: find the holder with `lsof +L1` (or `ls -l /proc/*/fd | grep deleted`), then restart or signal the process so it closes the file (for a log, a log rotation `HUP`). You can also empty the file without restarting the process with `: > /proc/PID/fd/N`. The lesson for log rotation: **truncate or signal, do not `rm` a file a daemon writes to.**

**Step 4: the disk is slow.** Separate **throughput** (MB/s) from **latency** (ms per operation) and **IOPS** (operations per second); a database suffers from latency and IOPS far before it reaches MB/s limits. In order:

1. `iostat -xz 1` (not run here; needs `sysstat`): look at `r_await` and `w_await` (latency), `aqu-sz` (queue) and `%util`. Latency over a few milliseconds on an SSD, or a long queue, signals saturation or a failing device.
2. `vmstat 1` column `wa`, and `/proc/pressure/io`: how much work is blocked on I/O.
3. `pidstat -d 1` or `iotop -o` to find the writer (not run).
4. `dmesg -T | tail` for I/O errors and resets, and `smartctl -a` for drive health on physical machines.
5. Check for a **synchronous write pattern**. A good demonstration of how large the gap is: in the container I wrote with `dd` with 4 KiB blocks and `oflag=dsync` (every write must reach storage before the next starts) against normal buffered writes:

```text
buffered  (bs=1M, 256 MB):  1.8 to 4.8 GB/s      (lands in the page cache)
fdatasync (bs=1M, 256 MB):  1.5 to 1.9 GB/s      (flushed once at the end)
dsync     (bs=4k, 8.2 MB):  9.6 MB/s             (every 4 KiB waits for the device)
```

   These numbers are from one run on a virtual disk on a laptop and only show the order of magnitude: the fast numbers say the **page cache and the host** absorbed the writes, and the last line shows what a program pays when it synchronises on every small write. A service that calls `fsync` for each tiny record is slow for this reason, and batching (group commit) is the standard fix.
6. Check cache effects: a slow first read and fast second read means the page cache, not the disk, changed.

**Step 5: a full disk on a database or Kafka node** needs care: do not delete data files by hand. Free the space through the system (drop old partitions, reduce retention, compact), or add capacity, and check what the growth rate is so that the fix lasts.

> **Pitfall:** Running `rm -rf` on a directory in the middle of the night without looking at what the open handles are. Deleting a 50 GB log a process still writes to frees nothing until the process closes it, and `df` will mislead the next person too.

> **Pitfall:** Confusing percent and reserved blocks: ext4 reserves 5% of space for root by default, so a non-root process can see `ENOSPC` while `df` shows 5% "free" (and `Avail` is less than `Size - Used`). `tune2fs -m` changes the reserve.

> **Tip:** Alert on `df` *growth rate* and on `df -i`, not only on 90% usage, so you get hours of warning instead of minutes.

::: deeper
**Inodes and what `df -i` counts.** An inode stores a file's metadata (owner, mode, size, timestamps, pointers to data); the name lives in the directory entry. A directory of 10 million small files can also be slow to list because it is a large structure. Hard links add names, not inodes. The count of open handles plus names is the reason a deleted-but-open file still occupies blocks: the inode's link count is 0 but its reference count is not.

**`tmpfs`, overlay and Docker.** My examples used `tmpfs` (RAM-backed, size and inode limits set at mount time). Containers normally write to an overlay file system on the host's disk, counted against the host's `/var/lib/docker`: `docker system df` shows images, containers and volumes, and a full host disk is very often Docker layers or container logs without rotation.

**Thin provisioning and quotas.** On LVM thin pools, cloud volumes and quota systems, `df` can show free space while a pool or quota is exhausted, and the error is the same `ENOSPC`. Check the layer below (`lvs`, cloud console, `xfs_quota`).

**Disk latency in the cloud.** Cloud volumes have IOPS and throughput caps (and burst credits). A volume that is fast for an hour and then slow is usually a credit or cap limit, visible as flat IOPS at exactly the provisioned value with rising queue.

**Write amplification and the journal.** A small application write can cause a data block, a journal write and a metadata update. Mount options, a separate journal device or moving a write-heavy path to XFS or to a log-structured design can change the numbers a lot, but measure first.

> **Interview:** "`df` shows 100% but `du` only adds up to half. Why?" A deleted file is still open by a process: `du` walks directory names, `df` counts allocated blocks. I run `lsof +L1` (or look for `(deleted)` in `/proc/*/fd`), find the process and restart it or truncate the file through `/proc/PID/fd/N`. Another cause is space hidden under a mount point (data written before a volume was mounted on top of it), which I find by bind-mounting the parent and running `du` again.

> **Interview:** "Writes fail with 'No space left on device', but `df -h` shows 40% free. Why?" Probably inodes: check `df -i`. Other causes are a quota, a full thin pool or a reserved-blocks limit for non-root users. The error code is the same, so I check inodes first, then quotas.
:::

::: check
?? What does `du -x` do and why is it usually what you want?
It stays on one file system instead of crossing mount points, so the total matches `df` for that mount and does not include other disks, network mounts or `/proc`.

?? How do you free space held by a deleted log file without restarting the daemon?
Find it with `lsof +L1` or `ls -l /proc/PID/fd`, then truncate it through the descriptor: `: > /proc/PID/fd/N`. Better is a proper rotation that signals the daemon to reopen its log.

?? Why would writing 100 MB with `fsync` after every 4 KB be much slower than one large write?
Each `fsync` waits for the device to confirm durability, so the run time is the number of calls times the device's latency. A large buffered write goes to the page cache and is flushed in big batches. Group commit and batching recover the speed while keeping durability.
:::

::: resources
- Video: [Linux disk full but df shows free space: lsof +L1 explained](https://www.youtube.com/watch?v=paN8JGEfgoU) · the deleted-but-open file case, short
- Video: [Linux DF vs DU Mismatch Explained](https://www.youtube.com/watch?v=tu0kbgw5eL4) · why the two commands disagree, with demos
- Docs: [df(1)](https://man7.org/linux/man-pages/man1/df.1.html) · `-h`, `-i`, `-T` and what the columns mean
- Docs: [lsof manual](https://lsof.readthedocs.io/en/latest/manpage/) · the `+L1` and `-p` options in detail
- Article: [Linux Performance](https://www.brendangregg.com/linuxperf.html) · tool maps for the block layer and file systems
- Article: [Red Hat: how to find which process holds deleted files](https://access.redhat.com/solutions/2316) · a vendor knowledge-base article on the same problem
- Docs: [iostat(1)](https://man7.org/linux/man-pages/man1/iostat.1.html) · meaning of `await`, `aqu-sz` and `%util`
:::

### Benchmarking honestly: sysbench, fio and common mistakes

::: plain
Comparing two cars by one drag race on a warm day proves very little: one driver was nervous, the road was downhill, one car started with a full tank. A benchmark is a race, and most benchmark results in blog posts and vendor slides are equally unfair. Benchmarking honestly means asking first what you want to know, then running the same race several times under the same conditions, and reporting how much the results *vary*, not just the best number.
:::

**Why it is hard.** A benchmark measures your hardware, operating system, file system, caches, the clock and the test program all at once. The result answers a question only if the test matches your real workload. Most wrong conclusions come from a short list of mistakes:

| Mistake | What goes wrong | What to do |
|---|---|---|
| One run | You report noise | Run 5 to 30 times; report median and spread (min, max, standard deviation) |
| No warm-up | The first runs include cold caches, JIT compilation and page faults | Discard warm-up runs, or measure cold and warm **separately on purpose** |
| Testing the cache | Disk reads come from the page cache, writes go to RAM | Use direct I/O, larger-than-RAM data, or drop caches (root), and say which you did |
| Averages only | A mean hides the tail | Report percentiles: p50, p99, p99.9 and the maximum |
| Coordinated omission | A stalled system slows the test client, so the test records fewer slow requests than users would see | Use an open-loop load generator with a fixed arrival rate; measure from the *intended* send time |
| Noisy environment | Other processes, cloud neighbours, CPU frequency and thermal throttling change results | Isolate, pin CPUs, record `steal`, run at different times |
| Benchmarking the wrong thing | The bottleneck is the load generator, or the test is not what production does | Check that the generator is not saturated; check the bottleneck with the USE method **during** the test |
| Changing two things at once | You cannot attribute the difference | One change per experiment |

Brendan Gregg calls the remedy **active benchmarking**: while the benchmark runs, use the tools from this section (`vmstat`, `iostat`, `perf`) to see what is actually limiting it. If a "disk benchmark" shows 100% CPU in `top` and idle disks, you are measuring the CPU, the program, or the page cache.

**Repeat and report variance.** I sorted 300,000 random floats nine times in Python on macOS:

```python
import random, statistics, time
random.seed(1)
data = [random.random() for _ in range(300_000)]
runs = []
for i in range(9):
    t0 = time.perf_counter()
    sorted(data)
    runs.append((time.perf_counter() - t0) * 1000)
print("runs (ms):", " ".join(f"{r:.1f}" for r in runs))
print(f"min {min(runs):.1f}  median {statistics.median(runs):.1f}  max {max(runs):.1f}  stdev {statistics.stdev(runs):.1f}")
```

```text
runs (ms): 44.1 42.6 42.6 42.6 42.4 42.9 43.0 43.2 43.7
min 42.4  median 42.9  max 44.1  stdev 0.6
```

A second run of the whole script gave a median of 44.2 ms, 3% different, and a first iteration of 46.7 ms against 43.6 to 44.4 ms afterwards. A 3% difference between two *identical* runs is your noise floor: a "5% improvement" measured against it proves nothing. Use `time.perf_counter` (a monotonic clock), not `time.time`; for command-line programs, `hyperfine` does warm-up and statistics for you (not run here).

**Coordinated omission, demonstrated.** Imagine a server that answers each request in 5 ms but freezes for one second at t = 5 s. A test client sends 100 requests a second for 10 seconds. The naive client waits for each reply before sending the next (a closed loop): during the freeze it is stuck on a single request, so only **one** request sees the 1-second delay and it sends no others during that time. A real user arriving every 10 ms would have waited for the whole freeze. I simulated both in a Python script (a model, not a real server) and got:

```text
closed loop  :  1800 requests, p50    5 ms  p99     5 ms  max  1005 ms
open loop    :  1000 requests, p50    5 ms  p99   960 ms  max  1005 ms
```

The closed loop says the 99th percentile is **5 ms**, and it sent 1800 requests instead of the intended 1000. The open loop, which measures each request from the time it was *supposed* to be sent, reports a p99 of **960 ms** for the same server. The same system gives a 200-times-different answer, because the test suppressed the evidence of its own worst moment. This is why latency tools such as `wrk2` and HdrHistogram, and Gil Tene's talk in the resources, matter. The fix is a load generator with a fixed arrival schedule that records latency from intended start.

**Disk benchmarks with `fio`.** `fio` (Flexible I/O tester) generates precisely described I/O. Commands below were **not run** (fio is not installed in the test environment); they show the structure:

```bash
# 4 KiB random reads, bypassing the page cache, queue depth 32, 30 seconds
fio --name=randread --filename=/data/fio.test --size=1G \
    --rw=randread --bs=4k --iodepth=32 --ioengine=libaio --direct=1 \
    --runtime=30 --time_based --group_reporting

# sequential write, 1 MiB blocks, with fsync at the end
fio --name=seqwrite --filename=/data/fio.test --size=2G \
    --rw=write --bs=1M --ioengine=libaio --direct=1 --end_fsync=1
```

Read the result for IOPS, bandwidth and the **completion latency percentiles** (`clat`), not just the headline IOPS. `--direct=1` bypasses the page cache; without it you mostly measure RAM. Use a file bigger than RAM for buffered tests. **Never point `fio` at a device that holds data with a write test**: writing to `/dev/sdX` destroys its contents. Use a file on the file system under test.

**CPU and system benchmarks with `sysbench`.** `sysbench cpu --threads=4 --time=10 run` reports events per second for a prime-number test, and `sysbench memory` and `sysbench fileio` test memory and files (not run here). Its CPU test is so small that it says little about your real program; its value is comparing **the same test across machines** (two cloud instance types) or spotting a CPU-steal problem. `sysbench` can also drive MySQL and PostgreSQL with OLTP scripts, and that is closer to real use.

**What a result should look like.** "Instance A: 12,400 IOPS (median of 5 runs, range 12,100 to 12,600), p99 latency 1.8 ms, `fio` randread 4k, QD32, direct I/O, 30 s, 20 GB file, Ubuntu 24.04 kernel 6.8, after a 60 s warm-up" is a result. "A is faster" is not. The environment description is part of the result, since others need to reproduce it.

**For data engineers.** The same rules apply to Spark and SQL benchmarks: a second query run is faster because of the cache; TPC-style tests need a defined data scale, warm-up and several runs; and comparing your cluster with a vendor's number requires the same data, format and configuration. Measure end to end, with **p95 and p99** of job or query duration over many runs, not the best single run.

> **Pitfall:** Believing a disk benchmark that runs faster than the device's specification. It measured the page cache. In my container, a buffered `dd` reported 1.8 to 4.8 GB/s on a laptop's virtual disk; that is memory speed, not storage.

> **Pitfall:** Running the load generator on the same machine as the system under test, so that both compete for the CPU and the results measure the contention.

> **Tip:** Write the benchmark plan first: the question, the workload, the metric, the environment and the decision you will take. It prevents "run it and see" sessions that answer nothing.

::: deeper
**Warm-up and steady state.** Databases, the JVM and the page cache all need time. Run until the metric stops drifting, then measure a defined window. Plot the result over time: a sawtooth often shows garbage collection, checkpoints or log rotation, and a steady decline shows thermal throttling, cloud burst credits running out or a growing data set.

**Variance sources on Linux.** CPU frequency scaling (governor `performance` versus `powersave`), SMT siblings, NUMA placement, interrupts landing on the benchmark's CPU, transparent huge pages and CPU steal in VMs. For tight measurements pin with `taskset` or `numactl`, fix the governor and leave a core free for the kernel. For cloud machines assume 5 to 10% noise and keep the raw numbers.

**Statistics.** The median and percentiles are robust; means are distorted by outliers. With a handful of runs use the min, median and max; for claims about a difference, run enough repetitions for a confidence interval or a significance test, and beware testing many configurations and picking the best (it is the multiple-comparison trap). HdrHistogram records latency with bounded relative error and can correct for coordinated omission when the intended interval is known.

**Latency versus throughput.** Throughput at saturation and latency under a fixed load are different benchmarks. Plot latency against offered load: it stays flat, then bends up sharply (the knee) where a queue forms. Capacity planning uses the load at the knee, not the maximum throughput.

**Microbenchmarks.** In a JIT language a microbenchmark can be optimised away or measure nothing (dead-code elimination). Use the language's harness (JMH for Java, `timeit`, `pytest-benchmark` or `pyperf` for Python, `go test -bench`).

> **Interview:** "What is coordinated omission?" A flaw in many load generators: when the system stalls, a closed-loop client waits for the response before sending the next request, so it sends fewer requests exactly when things are slow and the recorded percentiles hide the stall. The fix is an open-loop generator with a fixed schedule, measuring latency from each request's intended send time, and recording with a tool such as HdrHistogram.

> **Interview:** "How do you benchmark disk performance correctly?" Decide which property matters (IOPS, throughput, latency under a queue depth) and use `fio` with a matching block size, queue depth and read/write mix. Use direct I/O or a working set larger than RAM so the page cache does not answer, warm up, run several times, report latency percentiles along with IOPS, and watch `iostat` during the run to make sure the disk and not the CPU is the limit.
:::

::: check
?? Why is reporting only the average of a latency benchmark misleading?
Users feel the slow requests. The average is pulled by the many fast ones, so it hides the tail. Report percentiles (p50, p99, p99.9) and the maximum.

?? What does `--direct=1` do in `fio`, and why does it matter?
It opens the file with direct I/O, bypassing the page cache, so reads and writes go to the device. Without it you often measure RAM, and the result says little about the storage.

?? Your benchmark shows a 4% improvement after a change. What do you do before believing it?
Measure the run-to-run variation of the unchanged system; repeat both versions several times interleaved; compare medians and spread; make sure nothing else changed; and check with tools (`vmstat`, `iostat`, `perf`) that the bottleneck under test is the one you think.
:::

::: resources
- Video: [How NOT to Measure Latency](https://www.youtube.com/watch?v=lJ8ydIuPFeU) · Gil Tene's Strange Loop talk that made "coordinated omission" known
- Video: [Linux Storage Benchmarking With FIO](https://www.youtube.com/watch?v=TASYaWTkg0U) · a practical walk through typical `fio` jobs
- Article: [Active Benchmarking](https://www.brendangregg.com/activebenchmarking.html) · run analysis tools while you benchmark
- Article: [On Coordinated Omission](https://www.scylladb.com/2021/04/22/on-coordinated-omission/) · ScyllaDB's explanation with examples
- Docs: [fio documentation](https://fio.readthedocs.io/en/latest/fio_doc.html) · every job option and output field
- Repo: [akopytov/sysbench](https://github.com/akopytov/sysbench) · CPU, memory, file I/O and database tests
- Repo: [giltene/wrk2](https://github.com/giltene/wrk2) · an HTTP benchmark that corrects for coordinated omission
:::

## Wrap-up

### Cheat sheet

| Question | Command or idea |
|---|---|
| Method | USE: utilisation, saturation, errors for CPU, memory, disk, network |
| Is the CPU saturated? | `vmstat 1`: `r` above the CPU count; `/proc/pressure/cpu` |
| Load average meaning | runnable plus uninterruptible tasks, damped over 1, 5, 15 minutes; divide by `nproc` |
| Which process is busy? | `top` (`1`, `H`, `M`, `P`), `pidstat 1`, `ps -eo pid,stat,pcpu,rss,comm --sort=-pcpu` |
| Memory that matters | `free -m` column `available`, `si`/`so` in `vmstat`, `Pss` in `smaps_rollup` |
| Disk latency and queue | `iostat -xz 1`: `await`, `aqu-sz`; `%util` misleads on SSD |
| Where do tools get numbers? | `/proc` (processes, system counters) and `/sys` (devices, cgroups) |
| What files does it have open? | `ls -l /proc/PID/fd`, `lsof -p PID`, `lsof -i :PORT` |
| What is it waiting for? | `ps -o stat,wchan`, `strace -p PID`, `/proc/PID/wchan` |
| System call summary | `strace -c -f ./prog`; cheaper: `perf trace` |
| CPU profile | `perf record -F 99 -g -p PID -- sleep 30`; flame graph from folded stacks |
| Read a flame graph | width is share of samples, top edge is where CPU was, x is not time |
| Kernel-level questions | `bpftrace -e`, BCC `biolatency`, `opensnoop`, `tcpretrans`, `offcputime` |
| Enable core dumps | `ulimit -c unlimited`; check `/proc/sys/kernel/core_pattern`; `coredumpctl` |
| Backtrace from a core | `gdb ./prog core`, then `bt`, `thread apply all bt`, `frame N`, `print var` |
| Exit codes after a signal | 128 + signal: 139 SIGSEGV, 134 SIGABRT, 137 SIGKILL |
| Disk full | `df -h`, then `df -i`, then `du -xh --max-depth=1`, then `lsof +L1` |
| Honest benchmark | warm up, repeat, report spread and percentiles, use direct I/O, open-loop load |

### Practice

::: try
**1. Predict and check.** A 4-CPU server shows `uptime` load `12.1 11.8 6.0`, `vmstat 1` shows `r` around 12, `b` 0, `id` 0, `us` 88, `sy` 12, `wa` 0, and `/proc/pressure/cpu` shows `some avg10=62`. Say in three sentences what is happening, whether it is getting better or worse, and what you would run next.
:::

?? Answer to 1
The CPUs are saturated: 12 runnable tasks on 4 CPUs (`r`, idle 0) and tasks wait for a CPU 62% of the time (PSI). Load is higher in the 1 and 5-minute figures than the 15-minute one (`12.1 11.8 6.0`), so the problem started recently and is not recovering. `b` and `wa` are zero, so it is not storage. Next I would run `top` (or `pidstat 1`) to find the busy processes, check whether it is one service with many threads or several, look at what changed (deploy, traffic, a cron job) and profile the hottest process with `perf record -g` or a language profiler.

::: try
**2. Build a tiny CPU monitor.** Using only `/proc/stat`, write a shell or Python script that prints the CPU busy percentage every second for five seconds. Run it in a Linux container or VM while a `yes > /dev/null &` loop runs, and explain why one busy loop on 4 CPUs shows 25%.
:::

?? A solution to 2

```python
import time

def read():
    f = open("/proc/stat").readline().split()[1:]
    v = [int(x) for x in f[:8]]          # user nice system idle iowait irq softirq steal
    idle = v[3] + v[4]
    return sum(v), idle

t1, i1 = read()
for _ in range(5):
    time.sleep(1)
    t2, i2 = read()
    print(f"busy {100 * (1 - (i2 - i1) / (t2 - t1)):.0f}%")
    t1, i1 = t2, i2
```

I ran the shell equivalent of this idea in a container and got `busy: 0% of 400 ticks` idle and `busy: 25% of 402 ticks` with one `yes` loop. (This Python version was written from the same idea but was **not run** on Linux; it needs `python3` on the machine, which the minimal container lacks, so run it in your VM.) The aggregate `cpu` line sums all CPUs: a 4-CPU machine adds 400 ticks per second, and one fully busy CPU contributes 100 of them, so 25%. `top` and `mpstat` compute the same thing, and per-CPU lines (`cpu0`, `cpu1`...) give the split.

::: try
**3. Disk full investigation (interview task).** A server reports `No space left on device` while `df -h /data` shows only 55% used. List the checks in order and how you would recognise each cause. Then write the exact commands to find a deleted-but-open file and to free its space without restarting the service.
:::

?? A solution to 3
First `df -i /data`: `IUse%` near 100% means inode exhaustion, and `du --inodes -x /data | sort -rn | head` finds the directory with millions of files. If inodes are fine, check quotas (`quota`, `xfs_quota`, cloud volume limits) and reserved blocks, and the layer below (LVM thin pool, `lvs`). For the classic `df` 100% with a small `du`, run `lsof +L1 /data` (or `ls -l /proc/*/fd 2>/dev/null | grep deleted`) to list open files with link count 0. To free the space without a restart, truncate through the descriptor: `: > /proc/PID/fd/N`, where `N` is the descriptor number shown by `lsof`. The longer-term fix is log rotation that signals the process or uses `copytruncate`, so nobody needs to `rm` an open log. I reproduced the deleted-file and inode cases in a container: `df` kept showing 8.0M used after `rm` while `du` showed 0, and a tmpfs with 50 inodes refused the 50th file with 0% of blocks used.

::: try
**4. Sampling profiler.** Take the Python sampling profiler from the flame graph topic and use it on your own function that calls two helpers, one taking about 70% of the time and one about 30%. Write the folded-stack output to a file and check that the counts give about 70/30. Then explain why a `time.sleep` inside a helper is nearly invisible to it.
:::

?? A solution to 4
Use `signal.setitimer(signal.ITIMER_PROF, 0.01, 0.01)` and a handler that walks `frame.f_back`, as in the listing in that topic, and write `stack count` lines to a file. With helpers that loop for 700 and 300 units of work, the counts settle near 70 and 30 (I got 20, 8 and 2 samples for a 1.5 s workload, within a sample or two of the expected shares). `ITIMER_PROF` counts process CPU time, and a sleeping process uses none, so the sampler is never interrupted during the sleep. To see waiting time use `ITIMER_REAL` (wall clock) or an off-CPU tool.

::: try
**5. Explain a benchmark.** A colleague reports "our new storage is 10 times faster: 2 GB/s against 200 MB/s" using `dd if=/dev/zero of=test bs=1M count=1000` on both. List at least four reasons this comparison could be wrong and how to redo it with `fio`.
:::

?? A solution to 5
The write went to the page cache, so the test measured RAM and the time until the kernel accepted the data, not the device (in my container the same `dd` style test gave 1.8 to 4.8 GB/s on a laptop's virtual disk). `/dev/zero` data can be compressed or deduplicated by some storage. One run gives no variance, and a sequential 1 MiB write says nothing about the random small I/O a database does. The two systems may differ in file system, mount options, queue depth or cloud volume caps. Redo it with `fio` using `--direct=1`, a file larger than RAM, the block size and queue depth of your real workload (for example `--rw=randrw --bs=8k --iodepth=16`), several runs, and compare latency percentiles and IOPS, while watching `iostat -x` to confirm the device is the limit.

### What comes next

You now have a method (USE), the core tools and the files they read, a way to watch a program's conversation with the kernel, profilers and eBPF for deeper questions, and playbooks for the incidents you will actually meet. The next section, **Containers, virtualisation and the kernel**, explains the machinery that often hides behind those incidents: namespaces and cgroups (the source of the CPU throttling and memory limits you met here), how a container differs from a virtual machine, and what the kernel gives to each. With that, the numbers in `/sys/fs/cgroup` and the OOM kills in containers will make complete sense.
