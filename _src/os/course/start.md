**Who this is for:** a working data engineer (SQL, Python, Spark, Kafka) who uses Linux every day without knowing what happens underneath, and who wants a solid operating-systems foundation for daily work and for interviews at product and data companies. You need one programming language and a terminal. You do not need C or kernel experience: the guide teaches the small amount of C you need.

**The one-line promise:** by the end you can explain what the kernel does when your Spark executor runs out of memory, why a Kafka broker leans on the page cache, and what `docker run` really asks Linux to do, and you can show it with programs you wrote.

## How to use this guide

- **Read in order the first time.** The sections build on each other: the hardware and the kernel boundary, then the shell and C, then processes, scheduling, synchronisation, memory, files and I/O, then administration, performance work and containers.
- **Every topic has the same shape.** A short "plain words" box first (an everyday analogy), then the explanation with examples, then **Go deeper** (internals, edge cases and interview answers), then **Check yourself** (two or three questions with answers), then resources. Do the plain words and the explanation on the first pass. Come back to Go deeper when you prepare for interviews.
- **Run everything.** Reading about `fork` teaches little; running it teaches a lot. Every example in the guide was run on a real machine, and you should run it on yours.
- **Search with `/`.** Press `/` anywhere to search topic titles and text.
- **Mac or Linux?** macOS is a Unix (it descends from BSD), so POSIX ideas such as `fork`, pipes and signals behave the same. Linux-only features (`/proc`, `epoll`, cgroups, namespaces) need a Linux machine, which the next part shows how to get.
- **Write answers down.** After each topic, answer the Check yourself questions on paper before you look. Reading the answer and recalling the answer feel similar but are not the same skill.

## The 16-week roadmap

About 8 hours a week: three weekday sessions of 1 hour, and one 4 to 5 hour weekend block for the lab. Section ids are in backticks so you can search for them.

| Weeks | Focus | Output by the end |
|---|---|---|
| 1 | `osintro`: how a computer and an operating system work | A working Linux VM and Docker; you can draw the user/kernel boundary and the boot sequence from memory |
| 2 to 3 | `linuxcli`: Linux from the command line | Lab phase 1 started; a 30-line log-analysis script that uses a pipeline, `awk` and `sort`; SSH keys set up |
| 4 to 5 | `cprog`: programming the OS with C and system calls | Lab phase 1 done: a tiny shell with `fork`, `exec`, pipes and redirection; a TCP echo server |
| 6 | `procs`: processes and threads | A `ps`-like viewer reading `/proc` (lab phase 2); a thread-pool sketch |
| 7 | `sched`: CPU scheduling | You can simulate FCFS, SJF and round robin by hand and explain CFS and EEVDF in two minutes |
| 8 | `sync`: concurrency and synchronisation | A bounded queue with a mutex and condition variables; a deadlock you caused and then fixed |
| 9 | `mem`: memory management | Lab phase 3: a `malloc` clone over `mmap`; you can read RSS, PSS and available memory correctly |
| 10 | `fs`: file systems and storage | A key-value store with a write-ahead log and `fsync` (lab phase 4); you can explain journaling |
| 11 | `io`: I/O, devices and high-performance I/O | An `epoll` echo server (lab phase 5); you can explain the C10K problem |
| 12 | `sysadmin`: Linux administration | A service under systemd with a timer, a log rotation rule and a hardened SSH setup |
| 13 | `perf`: performance analysis and troubleshooting | A written playbook for high CPU, memory growth and a full disk, tested on a VM |
| 14 | `containers`: containers, virtualisation and the kernel | Lab phase 6: a container from scratch with `unshare` and cgroups |
| 15 | `otheros` and `osdata`: other operating systems, and the OS for data and AI engineers | One page on how your own data platform uses page cache, cgroups and `fsync` |
| 16 | `iq` (interview Q&A) and `labs` (finish and polish) | Two mock interviews; the lab repository with a README you can show |

**Lighter variant (about 4 hours a week, 24 to 28 weeks):** keep the order, take one section at a time, skip `otheros` and the optional Go deeper boxes until the second pass, and build only lab phases 1, 3 and 4.

**Faster variant (about 15 hours a week, 8 to 10 weeks):** pair sections (`osintro` with `linuxcli`, `procs` with `sched`, `sync` with `mem`, `fs` with `io`, `sysadmin` with `perf`), do the labs on weekends, and start `iq` in week 7.

**Do not wait to be finished to interview.** Nobody finishes this list. After week 10 you know enough to answer most operating-systems questions. Use `iq` as a weekly quiz from then on.

## A daily routine that works

- **20 minutes:** answer five questions from a finished section out loud (spaced review beats rereading).
- **40 to 60 minutes:** the current topic: read, type the examples, change them until they break, and read the error.
- **20 minutes:** one small command-line or C exercise, or one step of the lab project.
- **Weekend:** the bigger lab phase, plus one "explain it to a rubber duck" session: pick a topic and explain it in five minutes without notes.

## Building a practice environment on a Mac

You need a real Linux kernel for about half of the guide. Options, cheapest first. I checked what is installed on the author's Mac and ran the commands marked "ran"; commands marked "not run" come from the tool's own help output or documentation, and I did not run them.

| Option | Good for | Cost |
|---|---|---|
| Colima (Linux VM plus Docker) | Docker, namespaces, cgroups, `/proc`, quick throwaway experiments | Free |
| Lima | A full Ubuntu VM you log into like a server, with systemd | Free |
| Multipass | Ubuntu VMs with one command (Canonical's tool) | Free |
| A cheap cloud VM | A machine with a public IP, SSH practice, real disks | A few dollars a month |

**Colima and Docker.** Colima starts a small Linux VM and a Docker daemon inside it. Install with Homebrew (not run here, because the tools were already installed):

```bash
brew install colima docker
colima start --cpus 4 --memory 8 --disk 100    # flags from `colima start --help`; not run with these values
docker run --rm -it ubuntu:24.04 bash            # not run here; needs a download
```

What I ran (a VM was already running), to confirm the versions and that the VM is a real Linux machine:

```bash
colima version            # ran: colima version 0.10.3, runtime docker
docker version --format '{{.Client.Version}} {{.Server.Version}}'   # ran: 29.10.2 29.5.2
colima ssh -- uname -sr   # ran: Linux 6.8.0-117-generic
colima ssh -- uname -m    # ran: aarch64
```

`colima ssh` opens a shell inside the VM. It is Ubuntu 24.04 here, with its own kernel, so `/proc`, `/sys` and cgroups behave like a real Linux server. Your numbers will differ. On Apple silicon the VM is `aarch64` (ARM), so some downloaded x86 binaries will not run in it.

**Lima.** Lima is the engine under Colima. Use it directly when you want a normal VM rather than Docker:

```bash
limactl start                       # creates and starts a VM named "default" from the default Ubuntu template (from `limactl start --help`; not run)
limactl shell default               # open a shell in it (not run)
limactl create --list-templates     # ran: lists templates such as ubuntu, ubuntu-lts, ubuntu-24.04, debian-12, fedora, docker
```

**Multipass.** `brew install --cask multipass`, then `multipass launch --name lab` and `multipass shell lab`. Multipass was **not installed** on the author's Mac, so these commands are not run here; check Canonical's documentation before relying on them.

**A cheap cloud VM.** Any provider's smallest Linux instance is enough for SSH, systemd, disks and firewall practice. Use a key pair, not a password, turn on the provider's firewall, and delete the machine when you finish so it stops costing money. Never run the destructive parts of the labs (disk formatting, `rm -rf` experiments, kernel settings) on a shared or production machine.

> **Tip:** Keep a repository called `os-lab` with one folder per lab phase and a `notes.md` where you paste commands and what they printed. You will reuse it for interviews.

> **Pitfall:** Docker Desktop, Colima and Lima all hide a Linux VM behind your Mac. A command that works on the Mac (for example `ps` with BSD flags) may not exist or may behave differently in the VM. When a topic says "Linux", run it inside the VM.

**Privacy when you share your work.** If you publish screenshots or notes, remove your username, hostname, home-directory paths, IP addresses and MAC addresses. The guide itself uses placeholders such as `192.0.2.10` and `you`.

## Learning resources hub

Use these beside the guide, not instead of it. Where two resources overlap, pick the one whose style you like and ignore the other.

### Free university courses and free books

::: resources
- Book: [Operating Systems: Three Easy Pieces (OSTEP)](https://pages.cs.wisc.edu/~remzi/OSTEP/) · Free, chapter by chapter; the best single book for the core ideas
- Course: [MIT 6.S081 Operating System Engineering](https://pdos.csail.mit.edu/6.828/) · Lectures, readings and the xv6 labs
- Course: [UC Berkeley CS162: Operating Systems](https://cs162.org/) · Lecture videos, slides and projects (Pintos-style)
- Course: [MIT: The Missing Semester of Your CS Education](https://missing.csail.mit.edu/) · Shell, vim, Git, debugging and profiling in one short course
- Book: [The Linux Command Line by William Shotts](https://linuxcommand.org/tlcl.php) · Free PDF; a patient tour of the shell
- Book: [Beej's Guide to Network Programming](https://beej.us/guide/bgnet/) · Free; sockets in C explained with humour
- Book: [The Little Book of Semaphores](https://greenteapress.com/wp/semaphores/) · Free; synchronisation puzzles with solutions
- Docs: [The Linux kernel documentation](https://www.kernel.org/doc/html/latest/) · The official reference when a blog post is vague
:::

### YouTube channels and playlists

::: resources
- Video: [Computerphile](https://www.youtube.com/@Computerphile) · Short, clear explanations of computing ideas, including operating systems and memory
- Video: [Ben Eater](https://www.youtube.com/@BenEater) · Builds a computer from chips on breadboards; the best hardware intuition
- Video: [Neso Academy](https://www.youtube.com/@NesoAcademy) · Exam-style theory lectures on scheduling, deadlocks and memory
- Video: [Gate Smashers](https://www.youtube.com/@GateSmashers) · Fast exam-style revision of OS theory with worked examples
- Video: [MIT OpenCourseWare](https://www.youtube.com/@mitocw) · Full MIT lectures, including systems engineering courses
- Video: [Jacob Sorber](https://www.youtube.com/@JacobSorber) · Short C and systems-programming videos: pointers, threads, signals
- Video: [Core Dumped](https://www.youtube.com/@CoreDumpped) · Animated explanations of how computers and operating systems work
- Video: [Low Level](https://www.youtube.com/@LowLevelTV) · C, binaries, and the system-call layer in practical terms
- Video: [USENIX](https://www.youtube.com/@usenix) · Conference talks from the people who build storage and operating systems
- Video: [Brendan Gregg](https://www.youtube.com/@BrendanGregg) · Performance talks: flame graphs, eBPF and the USE method
- Video: [Learn Linux TV](https://www.youtube.com/@LearnLinuxTV) · Calm, beginner-friendly administration tutorials
- Video: [CS50](https://www.youtube.com/@CS50) · Harvard's intro course, helpful if C feels new
:::

### Blogs, newsletters and reference sites

::: resources
- Blog: [Brendan Gregg's blog](https://www.brendangregg.com/) · Performance, tracing and flame graphs from the source
- Blog: [Julia Evans](https://jvns.ca/) · Friendly deep dives into Linux tools, networking and debugging
- Article: [LWN.net](https://lwn.net/) · Kernel news and the best long-form explanations of new kernel features
- Docs: [Linux man pages online (man7.org)](https://man7.org/linux/man-pages/) · The accurate reference for every system call and command
- Docs: [The Linux Programming Interface (book site)](https://man7.org/tlpi/) · Michael Kerrisk's book and code samples; the system-call bible
- Docs: [Arch Wiki](https://wiki.archlinux.org/) · Excellent for any Linux topic, even if you do not use Arch
- Article: [Linux Kernel Newbies: Linux changes](https://kernelnewbies.org/LinuxChanges) · Release summaries and a gentle path into kernel reading
- Article: [OSDev Wiki](https://wiki.osdev.org/Main_Page) · Practical notes on how real systems boot and manage hardware
:::

### Hands-on labs and practice

::: resources
- Lab: [OverTheWire: Bandit](https://overthewire.org/wargames/bandit/) · Learn the shell by solving small puzzles over SSH
- Lab: [Linux Journey](https://linuxjourney.com/) · Free, short lessons with quizzes, from beginner to advanced
- Lab: [xv6 (RISC-V) source on GitHub](https://github.com/mit-pdos/xv6-riscv) · A complete teaching kernel you can read in a weekend
- Lab: [pwn.college](https://pwn.college/) · Free, structured practice in Linux, processes and systems internals
- Lab: [Advent of Code](https://adventofcode.com/) · Daily puzzles; do them in C or shell to practise the language
- Lab: [Exercism: C track](https://exercism.org/tracks/c) · Small graded exercises with mentor feedback
- Lab: [Lima documentation](https://lima-vm.io/docs/) · Run your own Linux VM on the Mac and break it safely
- Lab: [Colima on GitHub](https://github.com/abiosoft/colima) · The Docker-and-Linux-VM setup used in this guide
:::

### Books worth buying

::: resources
- Book: *Operating System Concepts* by Silberschatz, Galvin and Gagne · The standard university textbook, good for exam vocabulary
- Book: *Modern Operating Systems* by Andrew Tanenbaum · Broad and readable, with many examples
- Book: [Computer Systems: A Programmer's Perspective](https://csapp.cs.cmu.edu/) · How hardware, C and the OS fit together; the book site has labs and slides
- Book: *The Linux Programming Interface* by Michael Kerrisk · The reference for system calls; buy this one if you buy one
- Book: [Systems Performance by Brendan Gregg](https://www.brendangregg.com/systems-performance-2nd-edition-book.html) · The method behind `perf` and tracing work
- Book: *Linux Kernel Development* by Robert Love · A readable tour of the kernel's main subsystems
:::

### Cheat sheets

::: resources
- Article: [tldr pages](https://tldr.sh/) · Short, practical examples for thousands of commands
- Article: [explainshell](https://explainshell.com/) · Paste a command and see what each part means
- Article: [Bash scripting cheat sheet (devhints)](https://devhints.io/bash) · One-page syntax reference
- Article: [Linux performance tools map](https://www.brendangregg.com/linuxperf.html) · Which tool looks at which part of the system
- Docs: [Julia Evans' zines](https://wizardzines.com/) · Illustrated one-topic cheat sheets on Linux, networking and debugging
:::

## Wrap-up

You now have the plan, the tools and the places to look things up. Start with `How a computer and an operating system work` this week: build the practice environment first, run `uname -a` inside the VM, and write down what each word of the output means. When you finish the last section, take on `The lab project: build a tiny Unix toolkit`, and use `Interview Q&A` as your weekly quiz.
