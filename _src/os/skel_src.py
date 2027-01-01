"""Source of truth for the Operating systems course skeleton. Run: python3 skel_src.py  -> writes skeleton.json
Section = (id, title, description, part index, [ (group title, [ (topic title, scope note), ... ]), ... ])
Topic titles are used as exact headings by decheck.py, so edit them here, never only in a course file."""
import json, os

PARTS = [
    ("Start here", "spark", "The study plan, the free learning resources, the hands-on lab project and how to use this guide."),
    ("Foundations", "stream", "What an operating system does, Linux from the command line, and C plus system calls so you can talk to the kernel."),
    ("Core operating system concepts", "kafka", "Processes, scheduling, synchronisation, memory, files and I/O: the ideas every OS course and interview covers."),
    ("Linux in practice", "prep", "Administration, performance troubleshooting, containers and virtualisation on a real Linux machine."),
    ("Beyond Linux", "stream", "Windows, macOS, mobile and embedded systems, and how the OS shapes data and AI platforms."),
    ("Interview prep", "prep", "A question bank with model answers."),
]

SECS = [
("start", "The plan: 16-week roadmap and free resources",
 "How to use this guide, a week-by-week plan, the best free videos, books, labs and blogs, and a way to practise every topic.", 0, []),
("labs", "The lab project: build a tiny Unix toolkit",
 "A hands-on project that uses the whole course: a shell, a process viewer, a memory allocator and a container built from scratch.", 0, []),

("osintro", "How a computer and an operating system work",
 "Hardware in a nutshell, what the kernel does, the boundary between user space and kernel space, and what happens from power-on to login.", 1, [
 ("What an operating system does", [
  ("What an OS is: resource manager, abstraction layer and referee", "Virtualizing CPU, memory and disk; why every program does not talk to the hardware directly"),
  ("Computer hardware in 30 minutes: CPU, registers, caches, RAM, buses and storage", "Latency numbers every programmer should know, the memory hierarchy"),
  ("Kernel space, user space, privilege rings and system calls", "Modes of the CPU, the syscall instruction, why the boundary exists"),
  ("Kernel designs: monolithic, microkernel, hybrid and unikernel", "Linux, Minix, XNU, NT, seL4 and the trade-offs"),
  ("A short history and map of operating systems: Unix, Linux, BSD, Windows and macOS", "Which ideas came from where; distributions and what makes one"),
 ]),
 ("From power button to login", [
  ("The boot process: firmware, UEFI, bootloader, kernel and init", "BIOS vs UEFI, GRUB, initramfs, PID 1"),
  ("Interrupts, exceptions and traps: how the CPU hands control to the kernel", "Interrupt vectors, top and bottom halves, timer ticks"),
  ("The Linux kernel: source tree, modules, versions and how to read it", "LTS kernels, uname, lsmod, a first look at kernel code"),
  ("Setting up a practice lab: Linux VM, Docker, Lima and a cloud shell", "Apple silicon notes, what runs where, snapshots"),
 ]),
]),

("linuxcli", "Linux from the command line",
 "The shell, the filesystem, permissions, text-processing pipelines, scripting and SSH: the daily toolkit of every engineer.", 1, [
 ("The shell and the filesystem", [
  ("The shell: bash vs zsh, prompts, history, globbing, quoting and expansion", "How the shell parses a line before running it"),
  ("The filesystem hierarchy: /etc, /var, /usr, /proc, /dev and /tmp", "FHS, what lives where, everything is a file"),
  ("Working with files: copy, move, links (hard vs symbolic), find and locate", "Inodes as seen from the shell, find expressions, fd"),
  ("Permissions: users, groups, chmod, umask, setuid, setgid and the sticky bit", "Octal and symbolic modes, ACL pointer"),
  ("Viewing and editing text: less, head, tail, vim and nano basics", "Enough vim to survive on a server"),
 ]),
 ("Text processing and pipelines", [
  ("Streams, redirection, pipes and exit codes", "stdin, stdout, stderr, file descriptors 0 to 2, $?"),
  ("grep, sed, awk and cut for everyday text processing", "Realistic log-file examples"),
  ("sort, uniq, xargs, tee, jq and building one-liners", "Pipeline design, counting and ranking patterns"),
  ("Regular expressions that work in grep, sed and Python", "BRE vs ERE vs PCRE, greedy matching, common traps"),
 ]),
 ("Scripting and remote work", [
  ("Bash scripting: variables, conditionals, loops, functions and arguments", "Quoting rules, arrays, here-documents"),
  ("Writing robust scripts: set -euo pipefail, traps, ShellCheck and idempotency", "Failure handling, temp files, portable vs bash-only"),
  ("Jobs, signals, nohup, tmux and screen", "Foreground and background, SIGHUP, surviving a closed terminal"),
  ("SSH: keys, config, agent, port forwarding, scp and rsync", "ed25519 keys, jump hosts, tunnels"),
  ("Package managers, Makefiles, cron and environment variables", "apt, dnf, brew, PATH, dotfiles"),
 ]),
]),

("cprog", "Programming the OS: C and system calls",
 "Just enough C to read kernel-adjacent code, then the system calls for files, processes, signals, pipes and sockets, with a tiny shell as the capstone.", 1, [
 ("C for systems programming", [
  ("Why C: compiling, linking, headers and the toolchain (gcc, clang, make)", "Preprocessor, object files, static and dynamic linking, ELF"),
  ("Pointers, arrays, structs and the memory layout of a C program", "Stack, heap, data, text segments; sizeof and alignment"),
  ("Manual memory management: malloc, free, leaks and use-after-free", "Ownership conventions, common bug patterns"),
  ("Debugging with gdb, Valgrind and AddressSanitizer", "Breakpoints, core files, sanitizers on macOS and Linux"),
 ]),
 ("System calls in practice", [
  ("Files and file descriptors: open, read, write, close and dup2", "Descriptor table, offsets, O_* flags, short reads and writes"),
  ("Processes: fork, exec, wait and writing a tiny shell", "The fork-exec pattern, building a minimal command loop"),
  ("Signals: handling, masking and writing safe handlers", "SIGINT, SIGCHLD, SIGTERM vs SIGKILL, async-signal-safety"),
  ("Pipes, FIFOs and redirection built from system calls", "How the shell implements the pipe symbol"),
  ("Sockets: a TCP echo server in C", "socket, bind, listen, accept; bridge to the networking course"),
  ("How a system call really works: libc wrappers, vDSO, errno and strace", "From the syscall table to the kernel entry point"),
 ]),
]),

("procs", "Processes and threads",
 "What a process is, how it is created and destroyed, how processes talk to each other, and how threads differ.", 2, [
 ("Processes", [
  ("What a process is: address space, PCB, registers and lifecycle states", "Running, ready, blocked, zombie; /proc/PID"),
  ("Process creation: fork, copy-on-write, exec and clone", "Why fork is cheap, vfork, posix_spawn"),
  ("Zombies, orphans, init, process groups and sessions", "Reaping children, daemons, controlling terminals"),
  ("Inter-process communication: pipes, shared memory, message queues, sockets and signals", "Choosing an IPC mechanism"),
  ("Context switching: what it costs and how it works", "Saved state, cache and TLB effects, measuring switches"),
 ]),
 ("Threads", [
  ("Threads vs processes: user threads, kernel threads, 1:1 and M:N models", "What is shared and what is private"),
  ("POSIX threads in C, and how the JVM and Python map onto them", "pthread_create, joins, the GIL and virtual threads in context"),
  ("Thread pools, thread-local storage and the true cost of a thread", "Stack size, creation cost, oversubscription"),
  ("Coroutines, green threads and async runtimes compared with OS threads", "Event loops, Go goroutines, Java virtual threads, asyncio"),
 ]),
]),

("sched", "CPU scheduling",
 "How the kernel decides which task runs next, from textbook algorithms to the Linux scheduler and NUMA machines.", 2, [
 ("Scheduling theory", [
  ("Scheduling goals and metrics: throughput, latency, fairness and response time", "Turnaround, waiting and response time with worked examples"),
  ("FCFS, SJF, round robin and priority scheduling", "Gantt charts, starvation, aging"),
  ("Multilevel feedback queues and how interactive tasks are favoured", "The classic Unix design"),
  ("Real-time scheduling: rate-monotonic, EDF and priority inversion", "The Mars Pathfinder bug, priority inheritance"),
 ]),
 ("Schedulers in real systems", [
  ("The Linux scheduler: CFS, EEVDF, nice values and policies", "vruntime, SCHED_OTHER, FIFO, RR, DEADLINE"),
  ("Multicore scheduling: load balancing, CPU affinity and NUMA", "Run queues per CPU, cache affinity, taskset and numactl"),
  ("Control groups and CPU limits: shares, quotas and throttling", "Why containers get throttled"),
  ("Windows and macOS schedulers compared with Linux", "Quantum, priority boosts, QoS classes"),
  ("Measuring scheduling: run queues, load average, context switches and steal time", "Reading vmstat and pidstat; noisy neighbours in the cloud"),
 ]),
]),

("sync", "Concurrency and synchronisation",
 "Race conditions, locks, semaphores, deadlocks and memory models, with the bugs they cause in real programs.", 2, [
 ("Races and the building blocks of locking", [
  ("The critical-section problem, race conditions and atomicity", "A bank-account race reproduced in C"),
  ("Hardware support: atomics, compare-and-swap and memory barriers", "Test-and-set, LL/SC, cache coherence in one page"),
  ("Mutexes, spinlocks and futexes", "When to spin, when to sleep, how futex avoids syscalls"),
  ("Semaphores and condition variables", "Signalling vs mutual exclusion, spurious wakeups"),
  ("Readers-writer locks and the classic problems: producer-consumer and dining philosophers", "Bounded buffer implementation"),
 ]),
 ("Hard problems in concurrency", [
  ("Deadlock: the four conditions, detection, prevention and the Banker's algorithm", "Lock ordering, timeouts, wait-for graphs"),
  ("Livelock, starvation and fairness", "Examples and fixes"),
  ("Memory models: reordering, visibility and why volatile is not enough", "Happens-before in C11, Java and x86 vs ARM"),
  ("Lock-free structures, RCU and when not to use locks", "ABA problem, read-mostly data in the kernel"),
  ("Finding concurrency bugs: ThreadSanitizer, Helgrind and stress testing", "Reproducing heisenbugs"),
 ]),
]),

("mem", "Memory management",
 "Virtual memory, paging, page faults, allocators and the out-of-memory killer: what really happens when a program uses RAM.", 2, [
 ("Virtual memory", [
  ("Why virtual memory exists: isolation, relocation and overcommit", "Address spaces, protection, lazy allocation"),
  ("Paging and multi-level page tables", "Translating an address by hand, x86-64 and ARM64"),
  ("The TLB and the real cost of address translation", "Hit rates, huge pages preview, context-switch flushes"),
  ("Page faults, demand paging and copy-on-write", "Minor vs major faults, measuring them"),
  ("Page replacement: LRU, clock and thrashing", "Working sets, Belady's anomaly"),
  ("Swap, zram and memory compression", "When swap helps and when it hurts"),
 ]),
 ("Memory in a running Linux system", [
  ("The layout of a Linux process: stack, heap, mmap regions and brk", "Reading /proc/PID/maps and pmap"),
  ("Allocators: how malloc works, and glibc vs jemalloc vs tcmalloc", "Arenas, fragmentation, why RSS never shrinks"),
  ("mmap, shared memory and memory-mapped files", "Anonymous vs file-backed, use in databases and Kafka"),
  ("Huge pages and NUMA memory placement", "THP pros and cons, numactl"),
  ("Reading memory numbers: RSS, VSZ, PSS, cached and available", "free, smem, /proc/meminfo, what the numbers mean"),
  ("The OOM killer, cgroup memory limits and memory leaks", "oom_score, dmesg messages, heaptrack"),
 ]),
]),

("fs", "File systems and storage",
 "Inodes, journaling, the page cache, SSD internals, RAID and volumes: how data is stored and why fsync matters.", 2, [
 ("File system concepts", [
  ("The VFS layer, inodes, directories and links", "Everything a path lookup does"),
  ("Block allocation and the ext4 layout", "Extents, block groups, superblock, reading with debugfs"),
  ("Journaling, copy-on-write and crash consistency", "ext4 journal modes, btrfs and ZFS, fsck"),
  ("Other file systems: XFS, btrfs, ZFS, APFS and NTFS compared", "When to choose which"),
  ("The page cache, write-back and why fsync and durability matter", "Dirty pages, O_DIRECT, lost writes, database implications"),
 ]),
 ("Storage devices and volumes", [
  ("HDD, SSD and NVMe internals: the FTL, TRIM and wear levelling", "Write amplification, queue depth, latency vs throughput"),
  ("RAID levels and their failure modes", "0, 1, 5, 6, 10; rebuild times; why RAID is not a backup"),
  ("Partitions, LVM, mounting and /etc/fstab", "Growing volumes online, UUIDs"),
  ("Network and distributed file systems: NFS, object stores and HDFS compared with POSIX", "Semantics that differ, eventual consistency"),
  ("I/O schedulers and benchmarking with fio", "Reading IOPS, bandwidth and latency percentiles"),
  ("Snapshots, backups and recovering deleted data", "rsync, restic, LVM and ZFS snapshots"),
 ]),
]),

("io", "I/O, devices and high-performance I/O",
 "How the CPU talks to devices, and the techniques servers use to handle thousands of connections: epoll, io_uring and zero-copy.", 2, [
 ("Talking to devices", [
  ("Ports, memory-mapped I/O, interrupts and DMA", "Polling vs interrupt-driven I/O"),
  ("Device drivers, /dev, udev and kernel modules", "Character vs block devices, writing a hello-world module"),
  ("Terminals, TTYs and pseudo-terminals", "Why ssh and docker exec need a pty"),
 ]),
 ("Fast I/O for servers", [
  ("Blocking vs non-blocking I/O and the select, poll and epoll family", "Readiness notification, edge vs level triggered"),
  ("io_uring and asynchronous file I/O", "Submission and completion rings"),
  ("Zero-copy I/O: sendfile, splice and mmap", "Why Kafka and nginx are fast"),
  ("The C10K problem: how nginx, Node.js and Netty serve many connections", "Event loops vs thread-per-connection"),
 ]),
]),

("sysadmin", "Linux administration",
 "Users, services, packages, logs, disks, boot recovery and automation: the skills to run Linux servers.", 3, [
 ("Users, services and software", [
  ("Users, groups, sudo and PAM", "Service accounts, /etc/passwd, shadow, least privilege"),
  ("systemd: units, targets, services and journalctl", "Writing a unit file, dependencies, restart policies"),
  ("Package management with apt and dnf, repositories and building from source", "Pinning versions, signatures, containers as an alternative"),
  ("Logging: syslog, journald and logrotate", "Structured logs, retention, shipping to central systems"),
  ("Scheduling work: cron, systemd timers and at", "Environments, overlaps, monitoring jobs"),
 ]),
 ("Disks, boot and the host", [
  ("Adding and managing disks: partitions, file systems and mounts in practice", "A full worked example on a cloud VM"),
  ("Boot problems and recovery: GRUB, rescue mode and initramfs", "Fixing a machine that will not start"),
  ("Host networking basics: ip, ss, DNS resolution and firewall front ends", "Enough to debug a server before the networking course"),
  ("Kernel and resource settings: sysctl, ulimit and limits.conf", "File descriptors, vm.* and net.* knobs"),
  ("Automation: Ansible, cloud-init and golden images", "Idempotent configuration and immutable infrastructure"),
  ("Backups, monitoring and a server-hardening checklist", "A first-day checklist for any new server"),
 ]),
]),

("perf", "Performance analysis and troubleshooting",
 "A method for finding bottlenecks, the core tools (top to eBPF), and playbooks for the incidents that happen most.", 3, [
 ("Method and the core tools", [
  ("A performance method: the USE method, load average and saturation", "Utilization, saturation, errors per resource"),
  ("top, htop, vmstat, iostat, sar and pidstat", "Reading each column that matters"),
  ("The /proc and /sys filesystems", "Where the tools get their numbers"),
  ("strace, ltrace and lsof: seeing what a program asks the kernel", "Finding a hung process, missing files, slow syscalls"),
 ]),
 ("Profiling, tracing and playbooks", [
  ("perf, flame graphs and CPU profiling", "Sampling vs tracing, reading a flame graph"),
  ("eBPF, bpftrace and the BCC tools", "One-liners for disk latency, TCP retransmits, slow files"),
  ("Core dumps and post-mortem debugging with gdb", "Enabling cores, getting a backtrace"),
  ("Playbook: high CPU, memory growth and a process that hangs", "A step-by-step investigation"),
  ("Playbook: disk full, slow disk and inode exhaustion", "df, du, iostat, lsof deleted files"),
  ("Benchmarking honestly: sysbench, fio and common mistakes", "Warm-up, variance, coordinated omission"),
 ]),
]),

("containers", "Containers, virtualisation and the kernel",
 "Namespaces and cgroups, how Docker really works, hypervisors, and what this means for Kubernetes nodes.", 3, [
 ("Isolation primitives", [
  ("Namespaces: pid, mount, network, uts, ipc and user", "Seeing them with lsns, entering with nsenter"),
  ("cgroups v2: limits, accounting and the CPU and memory controllers", "Writing limits by hand"),
  ("Container images, OCI layers and overlayfs", "How an image becomes a root filesystem"),
  ("Build a container from scratch with unshare, chroot and cgroups", "A working mini-container in a shell script"),
 ]),
 ("Virtual machines and orchestration", [
  ("Hypervisors: type 1 and 2, KVM, QEMU, Firecracker and gVisor", "Hardware virtualisation, paravirtual drivers"),
  ("Containers vs virtual machines: isolation, density and security trade-offs", "When each is the right tool"),
  ("Docker internals: containerd, runc and the container lifecycle", "What docker run does, step by step"),
  ("Kubernetes at the node level: kubelet, requests, limits, throttling and OOMKilled", "How resource settings map to cgroups"),
 ]),
]),

("otheros", "Windows, macOS and other operating systems",
 "How the other major operating systems are built, so you can work across machines and answer comparison questions.", 4, [
 ("Desktop and server operating systems", [
  ("Windows architecture: the NT kernel, registry, services and processes", "Task Manager, handles, Sysinternals"),
  ("PowerShell and WSL2 for people who know Linux", "Object pipelines, running Linux on Windows"),
  ("macOS: XNU, Mach, launchd, Apple silicon and APFS", "What differs from Linux, Homebrew, Lima and containers on a Mac"),
 ]),
 ("Mobile, embedded and emerging systems", [
  ("Android and iOS: how mobile operating systems differ", "Binder, sandboxing, app lifecycle"),
  ("Real-time and embedded operating systems: FreeRTOS, Zephyr and Linux on small devices", "Determinism, tickless kernels"),
  ("Unikernels, WebAssembly and WASI: operating systems without the operating system", "What they give up and gain"),
  ("Mainframes and z/OS: why banks still run them", "Batch, JCL and reliability, for finance-domain readers"),
 ]),
]),

("osdata", "Operating systems for data and AI engineers",
 "How page cache, memory limits, file descriptors and NUMA explain the behaviour of Spark, Kafka, databases and ML jobs.", 4, [
 ("Data systems on the OS", [
  ("Page cache and columnar files: why Parquet and Kafka reads are fast", "Read-ahead, sequential vs random I/O, cache warming"),
  ("The JVM on Linux: heap, off-heap memory, garbage collection and container limits", "Why a Spark executor gets OOMKilled"),
  ("Tuning hosts for Kafka, Spark and databases: file descriptors, swappiness and dirty ratios", "Checklist with reasons"),
  ("Troubleshooting playbook: OOMKilled executors, slow shuffles and disk-full brokers", "Using the tools from the performance section"),
 ]),
 ("Machines for AI and pipelines", [
  ("NUMA, CPU pinning and choosing instance types", "Memory bandwidth, noisy neighbours, local SSD vs network disks"),
  ("GPUs for machine learning: drivers, CUDA basics and GPU containers", "nvidia-smi, the container toolkit, sharing GPUs"),
  ("Running Airflow, dbt and cron-style jobs safely on Linux", "Service accounts, secrets, permissions, logging"),
 ]),
]),

("iq", "Interview Q&A",
 "Operating systems and Linux interview questions with short model answers, grouped by topic, plus system-design style questions.", 5, []),
]

def build():
    out = []
    for sid, t, d, pi, groups in SECS:
        pn, pk, pdsc = PARTS[pi]
        out.append({"part": [pn, pk, pdsc], "id": sid, "t": t, "d": d,
                    "groups": [{"t": gt, "topics": [{"t": tt, "sub": sub} for tt, sub in ts]} for gt, ts in groups]})
    return out

if __name__ == "__main__":
    sk = build()
    here = os.path.dirname(os.path.abspath(__file__))
    json.dump(sk, open(os.path.join(here, "skeleton.json"), "w"), indent=1, ensure_ascii=False)
    n = sum(len(g["topics"]) for s in sk for g in s["groups"])
    print(len(sk), "sections,", n, "topics")
    for s in sk:
        print(f"  {s['id']:10} {sum(len(g['topics']) for g in s['groups']):3}  {s['t']}")
