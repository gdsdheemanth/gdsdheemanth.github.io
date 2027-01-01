This section is for a data engineer who runs jobs in Docker and on Kubernetes every day and wants to know what a container actually is. It assumes the earlier sections: processes and `fork`/`exec` (**Processes and threads**), virtual memory and the OOM killer (**Memory management**), file systems and mounts (**File systems**), and the `/proc` and `perf` tools from **Performance analysis and troubleshooting**. You do not need to know Kubernetes. You will meet its resource settings at the end and see which kernel files they become.

**What you will be able to do afterwards**

- Explain in two sentences why a container is "just a process with a restricted view and a resource budget", and prove it with `/proc/self/ns` and `cgroup.procs`.
- Create, inspect and enter namespaces with `unshare`, `lsns` and `nsenter`, and say what each of the pid, mount, network, uts, ipc, user, cgroup and time namespaces isolates.
- Set CPU, memory and process limits by writing to cgroup v2 files, read `cpu.stat` and `memory.events`, and recognise throttling and OOM kills.
- Explain how an image becomes a root filesystem (layers, overlayfs, copy-up, whiteouts) and what an OCI bundle is.
- Build a working mini-container from `unshare`, `chroot` and a cgroup in about 40 lines of shell.
- Compare containers with virtual machines (KVM, QEMU, Firecracker, gVisor) and argue which one fits a given workload and threat model.
- Describe what `docker run` does step by step (client, `dockerd`, containerd, shim, runc), and map Kubernetes requests, limits, throttling and `OOMKilled` to the kernel mechanisms underneath.

**The big picture.** The Linux kernel has no object called "container". A container is a **convention** built from four independent kernel features. **Namespaces** change what a process can *see* (its process list, network, mounts, hostname, user IDs). **Control groups** (cgroups) limit and account for what it can *use* (CPU, memory, process count, I/O). A **root filesystem**, usually assembled from image layers with overlayfs, gives it its own files. **Capabilities, seccomp and security modules** reduce what it is *allowed* to do. A runtime such as `runc` applies all four to an ordinary process and then steps aside. A virtual machine is a different idea: a hypervisor gives a guest its own kernel on virtual hardware. Hold on to that difference, because every security and density trade-off in this section follows from it.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every Linux-only command below was run on Linux 6.8 (Ubuntu 24.04, arm64, cgroups v2) inside short-lived containers started with `docker run --rm`. On a Mac, Docker Desktop, Colima and Lima all run Linux in a small VM, so you can repeat them with a container from any image that has `unshare` and `mount` (the images used here are the `kindest/node` image, which includes util-linux). Demos that need `--privileged` say so. Use a throwaway container: a privileged container can change its own cgroup tree and mounts.

## Isolation primitives

The first half of this section takes a container apart. Namespaces and cgroups are the two kernel features that do the real work, so you will meet each one on its own, with commands you can run and files you can read. Then images: the layered files that give a container its root filesystem. Finally you put the pieces together and build a working container by hand, which is the fastest way to stop thinking of containers as magic.

Everything here is visible from the shell. Namespaces are links under `/proc/<pid>/ns`. Cgroups are directories under `/sys/fs/cgroup`. Layers are ordinary directories merged by the `overlay` file system. Nothing is hidden inside Docker.

[[fig:containers_namespaces]]

### Namespaces: pid, mount, network, uts, ipc and user

::: plain
Imagine one big office building (the kernel) where every team gets a floor with its own phone directory, its own mailroom and its own name on the door. People on a floor see only their own directory, yet the building, the lifts and the power supply are shared. A **namespace** is one such private directory: the kernel keeps one global list of processes, network interfaces or mounts, and a namespace gives a process its own filtered view of it. A container is a process that was given a private floor for each kind of list.
:::

**What a namespace is.** A namespace wraps one global system resource so that processes inside it see their own isolated copy. Linux has eight kinds (`man 7 namespaces`):

| Namespace | Isolates | Flag for `unshare` | What you notice inside |
|---|---|---|---|
| **pid** | process IDs | `--pid` | your first process is PID 1; you cannot see or signal outside processes |
| **mnt** | the mount table | `--mount` | your own `/`, your own `/proc`; mounts do not leak out |
| **net** | interfaces, routes, ports, firewall | `--net` | only `lo` at first; ports do not clash with the host |
| **uts** | hostname and domain name | `--uts` | `hostname` changes are private |
| **ipc** | System V IPC and POSIX message queues | `--ipc` | shared memory segments are private |
| **user** | user and group IDs | `--user` | you can be root inside while being an ordinary user outside |
| **cgroup** | the view of the cgroup tree | `--cgroup` | `/proc/self/cgroup` shows `/` at your own root |
| **time** | boot-time and monotonic clock offsets | `--time` | rarely used; lets a container have a different uptime |

Every process belongs to exactly one namespace of each kind. You can see which ones through symbolic links:

```bash
# inside any Linux container (or on a Linux machine)
ls -l /proc/self/ns
```

Trimmed to the useful columns, the output inside a fresh container was:

```text
cgroup -> cgroup:[4026532746]
ipc -> ipc:[4026532744]
mnt -> mnt:[4026532742]
net -> net:[4026532747]
pid -> pid:[4026532745]
pid_for_children -> pid:[4026532745]
time -> time:[4026532811]
time_for_children -> time:[4026532811]
user -> user:[4026531837]
uts -> uts:[4026532743]
```

The number is the namespace's inode. **Two processes share a namespace exactly when these numbers match.** Look at the `user` line: `4026531837` is also the user namespace of the Docker VM itself (I read it with `readlink /proc/self/ns/user` there), because by default Docker does not use a user namespace. The other seven numbers differ from the VM's. That is the whole definition of "this process is in a container".

**Creating namespaces: `unshare`.** The `unshare` command (from util-linux; the system call of the same name does the work) runs a program in new namespaces. Here is a new pid namespace, run in a privileged container:

```bash
unshare --pid --fork --mount-proc sh -c 'echo inside; ps -o pid,comm'
echo outside; ps -o pid,comm
```

```text
inside
    PID COMMAND
      1 sh
      2 ps
outside
    PID COMMAND
      1 sh
     10 ps
     11 head
```

Inside, `sh` is PID 1 and there are only two processes. Outside, the same machine still shows the outer shell as PID 1 (the container's own first process) and the numbering continues at 10. The flags matter: `--fork` makes `unshare` fork before running the command, because a process's own pid namespace never changes; only its *children* enter the new one. `--mount-proc` gives the child a private mount namespace and mounts a fresh `/proc` there, which is where `ps` reads its data.

> **Pitfall:** If you create a pid namespace but keep the old `/proc`, `ps` reads the wrong namespace's process list. Running `unshare --pid --fork sh -c 'ps -o pid,comm'` without `--mount-proc` printed `fatal library error, lookup self` in my test. Always remount `/proc` in a new pid namespace.

Other namespaces are easy to see in action. Hostnames are private:

```bash
echo "outside: $(hostname)"
unshare --uts sh -c 'hostname demo-box; echo "inside: $(hostname)"'
echo "after: $(hostname)"
```

```text
outside: 704a2e08749b
inside: demo-box
after: 704a2e08749b
```

(The long hex name is the throwaway container's ID, which Docker uses as its hostname.) A new network namespace starts nearly empty: the loopback interface exists, but it is down, and there is no `eth0`. A mount made inside a new mount namespace is invisible outside:

```bash
mkdir /mnt/x
unshare --mount sh -c 'mount -t tmpfs tmpfs /mnt/x; touch /mnt/x/secret; ls /mnt/x'
echo "outside sees: [$(ls /mnt/x)]"
```

```text
secret
outside sees: []
```

**User namespaces and root.** A **user namespace** maps user IDs inside to different IDs outside. `unshare --user --map-root-user id` gives `uid=0(root)` inside a namespace where that root is, from the kernel's point of view, just the user who ran the command. The kernel grants that root full powers *over resources owned by the namespace* (for example it can create new mount and network namespaces), but not over the host. This is how **rootless containers** work. Without the mapping, a process that enters a fresh user namespace is `nobody` (uid 65534), which I confirmed with `unshare --user sh -c id`.

**Entering and listing namespaces.** `lsns` lists namespaces, and `nsenter` starts a command inside the namespaces of an existing process. The same mechanism powers `docker exec`.

```bash
# inside one privileged container: start a process in new net and uts namespaces
unshare --net --uts --fork sleep 30 &
P=$(pgrep -n -x sleep)                 # the sleep process
nsenter --target $P --net ip -br link  # run ip inside its network namespace
nsenter -t $P -u hostname inside-demo  # change the hostname in its uts namespace only
nsenter -t $P -u hostname; hostname
```

The `ip` command showed only `lo`, `gre0`, `gretap0` and `erspan0` (all down), and not the container's `eth0`, proving that `nsenter` really switched network namespaces. The last line printed `inside-demo` for the sleeper and the container's own ID for the outer shell.

With Docker itself you can join an existing container's namespaces with flags. Starting `sleep 40` in a container and then running a second container with `--pid=container:<name>`, `ps` in the second container listed the first container's processes (`sh -c sleep 40` as PID 1, then `sleep 40`). With `--network=container:<name>` the second container saw the same `eth0` (same interface index). This is how Kubernetes puts several containers in one pod: they share the network namespace (and optionally pid and ipc), while keeping separate mount namespaces.

> **Tip:** A quick "am I in a container?" check with no tools: compare `readlink /proc/1/ns/pid` with `readlink /proc/self/ns/pid`, or look for `0::/` in `/proc/self/cgroup` (you are inside a private cgroup namespace root). `lsns` lists every namespace and the first process in each.

::: deeper
**The system calls.** There are three: `clone` (and `clone3`) creates a child in new namespaces when you pass `CLONE_NEW*` flags; `unshare(2)` moves the *calling* process into new ones; `setns(2)` joins an existing one through a file descriptor opened from `/proc/<pid>/ns/<type>`. `nsenter` is a thin wrapper around `setns`. A namespace lives as long as a process is in it, or something holds a reference: an open file descriptor to the `/proc/.../ns/*` file, or a bind mount of it (this is how `ip netns add` keeps a network namespace alive with no process in it).

**Why the pid namespace is special.** A process appears in the pid namespace it is in and in every ancestor, with a different PID in each. `/proc/<pid>/status` shows this in the `NSpid` line. The first process in a pid namespace is PID 1 and acts as its `init`: orphaned children are re-parented to it, and the kernel ignores signals sent to it from inside the namespace unless it has installed a handler (so a shell running as PID 1 often will not die on `SIGTERM`). If PID 1 exits, the kernel kills every other process in the namespace. In containers this explains zombie build-ups and slow `docker stop`: use `docker run --init`, or run a real init such as `tini`.

**Limits of isolation.** Namespaces isolate *views*, not *resources* and not the kernel. `/proc/meminfo`, `/proc/cpuinfo` and `uptime` inside a container show the host's numbers unless a tool such as LXCFS rewrites them. That is why a JVM or Python job that reads `/proc/meminfo` to size itself can over-allocate; modern JVMs read the cgroup limits instead. The kernel's own log buffer, the clock (apart from the time namespace), kernel modules and `sysctl` values outside the `net` and `ipc` groups are also shared.

> **Interview:** "What is a container, technically?" A normal Linux process (or group of processes) started in its own set of namespaces (pid, mount, network, uts, ipc, usually cgroup, optionally user and time), attached to a cgroup that limits its resources, with a root filesystem from an image and reduced privileges from capabilities and seccomp. There is no container object in the kernel.

> **Interview:** "Why is the first process in a container PID 1, and why does that matter?" Because it is the first process in a new pid namespace. PID 1 has special duties: it must reap orphaned children and the kernel gives it special signal handling, so a program that does not handle `SIGTERM` will ignore it. Use an init process (`--init`, `tini`) or make sure the application handles signals and reaps children.
:::

::: check
?? How can you tell from the shell that two processes share a network namespace?
Compare `readlink /proc/<pid1>/ns/net` and `readlink /proc/<pid2>/ns/net`. If the `net:[number]` values are equal, they share it. `lsns -t net` lists each network namespace with its processes.

?? Why did `ps` print `fatal library error, lookup self` in a new pid namespace, and how do you fix it?
`ps` reads `/proc`, and the old `/proc` mount still describes the parent's pid namespace, so it cannot find the process's own PID. Give the new namespace its own `/proc` with `--mount-proc` (which also creates a mount namespace), or mount it by hand: `mount -t proc proc /proc` in a private mount namespace.

?? Which namespace lets an unprivileged user be "root" inside a container, and what does that root not get?
The user namespace. It maps inside uid 0 to an ordinary outside uid. The process has full capabilities over resources owned by that namespace (it can create mount and network namespaces inside it) but no special rights over the host's files, devices or other users' processes.
:::

::: resources
- Docs: [namespaces(7)](https://man7.org/linux/man-pages/man7/namespaces.7.html) · the reference list of the eight namespace types
- Docs: [unshare(1)](https://man7.org/linux/man-pages/man1/unshare.1.html) · every flag used above, including `--fork` and `--mount-proc`
- Docs: [user_namespaces(7)](https://man7.org/linux/man-pages/man7/user_namespaces.7.html) · uid maps, capabilities and the security rules
- Article: [Namespaces in operation, part 1 (LWN)](https://lwn.net/Articles/531114/) · Michael Kerrisk's classic series on the API
- Blog: [What even is a container? (Julia Evans)](https://jvns.ca/blog/2016/10/10/what-even-is-a-container/) · a friendly first explanation with experiments
- Video: [Cgroups, namespaces, and beyond: what are containers made from? (Docker)](https://www.youtube.com/watch?v=sK5i-N34im8) · a talk that builds up the pieces
- Video: [Containers From Scratch, Liz Rice (GOTO 2018)](https://www.youtube.com/watch?v=8fi7uSYlOdc) · live coding of namespaces and cgroups
:::

### cgroups v2: limits, accounting and the CPU and memory controllers

::: plain
If namespaces are the private floors of the building, cgroups are the meters and breakers on each floor. A **control group** (cgroup) is a folder of processes with a budget: this folder may use at most half a CPU, at most 64 MiB of memory and at most 20 processes. The kernel counts what the folder uses, and when it goes over a limit the kernel slows it down or stops it. You set the budget by writing numbers into files.
:::

**What a cgroup is.** A cgroup is a node in a tree of process groups, exposed as directories in a special file system mounted at `/sys/fs/cgroup`. Each cgroup has **controllers** (also called resource controllers) that do the limiting and accounting for one resource type: `cpu`, `memory`, `io`, `pids`, `cpuset` and a few others. **cgroups v2** has a single unified hierarchy: one tree, and a process lives in exactly one node of it. The older **v1** had a separate tree per controller, which caused many inconsistencies. Current mainstream distributions and Kubernetes use v2 (Ubuntu since 21.10, Debian 11, Fedora 31, RHEL 9, per the Kubernetes documentation). Check yours with `stat -fc %T /sys/fs/cgroup`: `cgroup2fs` means v2.

The interface is the file system. To limit a group of processes you do four things:

1. `mkdir` a directory for the group.
2. Turn on the controllers you need for its children with `echo "+memory +cpu +pids" > cgroup.subtree_control` in the parent.
3. Write limits into the files in the new directory.
4. Write a PID into its `cgroup.procs` file to move that process (and its future children) in.

[[fig:containers_cgroups]]

**A first experiment: the pid limit.** These commands ran as root in a privileged container, whose `/sys/fs/cgroup` is its own cgroup root:

```bash
cd /sys/fs/cgroup
cat cgroup.controllers                      # cpuset cpu io memory hugetlb pids rdma misc
mkdir init && echo $$ > init/cgroup.procs   # move the shell out of the root cgroup
echo "+cpu +memory +pids" > cgroup.subtree_control
mkdir demo
cat demo/cpu.max demo/memory.max demo/pids.max demo/cpu.weight
```

```text
max 100000
max
max
100
```

The defaults mean "no limit": `cpu.max` holds `quota period` in microseconds (`max` for no quota, period 100000 µs = 100 ms), `memory.max` and `pids.max` are `max`, and `cpu.weight` is 100. Why move the shell first? v2 has the **no internal processes** rule: a cgroup cannot both contain processes and hand controllers to its children. Without the `init` step, `echo "+memory" > cgroup.subtree_control` in the container's root cgroup failed in my test (`echo: echo: I/O error` from `dash`, with exit status 1), because the root still held the shell.

Now cap the group at 5 processes and start eight:

```bash
echo 5 > demo/pids.max
sh -c 'echo $$ > /sys/fs/cgroup/demo/cgroup.procs; for i in 1 2 3 4 5 6 7 8; do sleep 5 & done; wait'
cat demo/pids.events
```

```text
sh: 0: Cannot fork
max 1
```

`fork` failed with `EAGAIN` once the group was full, and `pids.events` counted the failed attempt. The shell's message is `Cannot fork`.

**The memory controller.** `memory.max` is a hard limit: if the group's memory cannot be reclaimed below it, the kernel's OOM killer kills a process in that group. `memory.current` is the live usage. `memory.events` counts what happened. The next test started `tail /dev/zero` (a command that reads an endless stream with no newline and so keeps everything in memory) under a 50 MiB limit with swap disabled for the group:

```bash
echo 52428800 > mem/memory.max
echo 0 > mem/memory.swap.max
sh -c 'echo $$ > /sys/fs/cgroup/mem/cgroup.procs; exec tail /dev/zero'
echo "exit status: $?"; cat mem/memory.events
```

```text
Killed
exit status: 137
low 0
high 0
max 35
oom 1
oom_kill 1
oom_group_kill 0
```

Exit status 137 is 128 + 9: the process died from `SIGKILL`. `max 35` says the group hit its limit 35 times (each time the kernel tried to reclaim first) before `oom_kill` fired once. This is the file to read when Kubernetes shows `OOMKilled`. There is also a softer limit, `memory.high`: above it the kernel throttles the group and reclaims aggressively but does not kill. `memory.min` and `memory.low` are protections for the opposite case.

**The CPU controller.** Two different knobs, with different meanings:

| File | Meaning | Effect |
|---|---|---|
| `cpu.max` (`quota period`) | A hard ceiling: the group may run for `quota` µs of CPU time in every `period` µs | **throttling**: threads are paused until the next period, even if the CPUs are idle |
| `cpu.weight` (1 to 10000, default 100) | A relative share | only matters when CPUs are contended; an idle system lets anyone use everything |

I limited a busy loop to 20 percent and ran it for 3 seconds:

```bash
echo "20000 100000" > cpu/cpu.max
sh -c 'echo $$ > /sys/fs/cgroup/cpu/cgroup.procs; while :; do :; done' &
sleep 3
grep -E '^(usage_usec|nr_periods|nr_throttled|throttled_usec)' cpu/cpu.stat
```

```text
usage_usec 621150
nr_periods 30
nr_throttled 30
throttled_usec 2377440
```

About 0.62 s of CPU in 3 s is 20.7 percent, as configured. The group was throttled in all 30 periods and spent 2.38 s of wall-clock time paused. `nr_throttled / nr_periods` is the number to watch on a service: a high ratio means the workload wants more CPU than its quota.

> **Pitfall:** A CPU **limit** is not a CPU **request**. Setting `cpu.max` low on a latency-sensitive service causes throttling pauses (hundreds of milliseconds added to tail latency) even on an idle node. Weight is the polite way to share; quota is the hard way to cap.

**How Docker uses these files.** `docker run --memory 64m --memory-swap 64m --cpus 0.5 --pids-limit 20 --cpu-shares 512` produced, inside the container:

```text
memory.max: 67108864
memory.swap.max: 0
cpu.max: 50000 100000
cpu.weight: 59
pids.max: 20
```

`--cpus 0.5` becomes a quota of 50 ms per 100 ms. `--memory-swap` equal to `--memory` means no swap, hence `memory.swap.max` 0. The old `--cpu-shares` value (512) is converted by the runtime into a v2 weight (59 here; the conversion formula differs between runtime versions, so do not hard-code it). Inside the container `/proc/self/cgroup` says `0::/`, because the container has its own cgroup namespace root. On the Docker VM the same container is a directory I found at `/sys/fs/cgroup/docker/<container id>` (Docker here uses the `cgroupfs` driver; with systemd as the driver the directory would be a `.scope` unit under `system.slice`). Reading its `memory.max` and `cpu.max` from the VM gave the same values.

> **Tip:** `docker stats` and `kubectl top` read these same files (`memory.current`, `cpu.stat`). To debug a kill, read `memory.events` in the container's cgroup and `dmesg` on the node.

::: deeper
**Delegation and the tree.** On a systemd machine systemd owns the cgroup tree and creates a scope or slice for every service and user session. `systemd-cgls` prints it and `systemd-cgtop` shows live usage. Services can set limits with unit properties such as `MemoryMax=` and `CPUQuota=`, which systemd writes to the same files. Tools that manage cgroups themselves (Docker, Kubernetes) either delegate a subtree to themselves or use the systemd driver; mixing drivers is a classic cause of strange node behaviour, so the kubelet and the runtime must use the same one.

**Memory accounting.** The memory controller charges page cache, anonymous memory and kernel memory (slab, page tables, socket buffers) to the cgroup that caused them. So `memory.current` includes reclaimable page cache: a container that reads a big file shows high usage without being in trouble, and the kernel reclaims cache before it kills anything. Use `memory.stat` to split it (`anon`, `file`, `kernel`, and so on). Data engineers see this as "my Spark executor container looks full but survives": cache is evicted first, but anonymous memory (JVM heap, off-heap buffers) cannot be, and that is what triggers the kill. `memory.oom.group` makes the kernel kill the whole group instead of one victim.

**Throttling in detail.** The CFS bandwidth controller hands each cgroup a budget of `quota` each period, spread across CPUs in slices. A multi-threaded process can burn its whole quota in a few milliseconds on many cores and then sit frozen for the rest of the period, so a 2-CPU limit on a 16-thread service gives stalls even at 10 percent average utilisation. `cpu.max.burst` (newer kernels) allows saving unused quota, and `cpu.stat` also has `nr_bursts`. Each period is 100 ms by default, which is why throttling shows up as latency spikes of tens of milliseconds.

**Version notes.** The kernel documentation for v2 lives at docs.kernel.org (admin-guide, cgroup-v2). Kernel.org listed mainline 7.4 and long-term series 6.18, 6.12, 6.6 and 6.1 when I checked on 2 January 2027; the VM used here runs 6.8. The controllers above exist since v2 became usable (about kernel 4.5 for the unified hierarchy), and the `cpu.max.burst` file is newer. `io.max` throttles block I/O per device; it is not demonstrated here.

> **Interview:** "Difference between `cpu.max` (limit) and `cpu.weight` (request)?" The limit is a hard cap enforced by throttling, even when CPUs are idle. The weight is a relative share that only matters when there is contention. Kubernetes maps `limits.cpu` to `cpu.max` and `requests.cpu` to the weight.

> **Interview:** "A container is killed with exit code 137. What happened?" 128 + 9: it received `SIGKILL`. In a memory-limited container this is usually the kernel OOM killer after the cgroup hit `memory.max`. Confirm with `memory.events` (`oom_kill` count), `docker inspect` (`OOMKilled=true`), or `dmesg`. 137 can also come from a manual `kill -9` or `docker kill`.
:::

::: check
?? What are the four steps to confine a process with a cgroup v2 by hand?
Create a directory under `/sys/fs/cgroup`; enable the controllers in the parent's `cgroup.subtree_control`; write limits such as `memory.max`, `cpu.max` or `pids.max` into the new directory; write the process ID into its `cgroup.procs`.

?? A busy loop limited to `cpu.max` of `20000 100000` ran for 3 seconds. Roughly how much CPU time does `usage_usec` show, and what does `nr_throttled` tell you?
About 20 percent of 3 s, so roughly 600,000 µs (I measured 621,150). `nr_throttled` counts the periods in which the group used its whole quota and was paused until the next one, so it shows the limit is the bottleneck.

?? Why does a memory-limited container with a lot of file cache not get killed immediately?
Page cache is charged to the cgroup but is reclaimable. When usage reaches `memory.max` the kernel first frees cache; only when anonymous memory cannot be reclaimed does it kill a process and count an `oom_kill` in `memory.events`.
:::

::: resources
- Docs: [Control Group v2 (kernel documentation)](https://docs.kernel.org/admin-guide/cgroup-v2.html) · the authoritative reference for every file used above
- Docs: [cgroups(7)](https://man7.org/linux/man-pages/man7/cgroups.7.html) · overview of v1, v2 and the rules
- Docs: [About cgroup v2 (Kubernetes)](https://kubernetes.io/docs/concepts/architecture/cgroups/) · requirements and why Kubernetes moved to v2
- Article: [Understanding the new control groups API (LWN)](https://lwn.net/Articles/679786/) · why the unified hierarchy exists
- Docs: [Resource constraints (Docker)](https://docs.docker.com/engine/containers/resource_constraints/) · the `--memory`, `--cpus` and `--pids-limit` flags
- Video: [Containers From Scratch, Liz Rice (GOTO 2018)](https://www.youtube.com/watch?v=8fi7uSYlOdc) · sets a cgroup limit live, 40 minutes
- Video: [How Docker Containers Really Work: Namespaces and cgroups Explained (Bit Byte Talks)](https://www.youtube.com/watch?v=dFGPOr_gInY) · a shorter visual walk-through
:::

### Container images, OCI layers and overlayfs

::: plain
Think of a stack of transparent sheets on an overhead projector. The bottom sheet has a base drawing, each sheet above adds or covers a few lines, and what you see on the wall is the combined picture. Nobody redraws the bottom sheets when you add one: many people can stack their own top sheet on the same bottom ones. A container image is a stack of read-only "sheets" (layers of files), and the running container gets one extra writable sheet on top.
:::

**What an image is.** An **image** is a packaged root filesystem plus metadata (default command, environment variables, exposed ports). The format is standardised by the **Open Container Initiative** (OCI) in the *image specification*. An image has three parts you can name:

| Part | What it is |
|---|---|
| **Layers** | each one is an archive (a tar file, usually compressed) of files added, changed or removed relative to the layer below; identified by a `sha256` digest of its content |
| **Config** | a JSON file: the layer digests in order, plus `Entrypoint`, `Cmd`, `Env`, working directory, user, architecture and OS |
| **Manifest** | a JSON file listing the config and the layers by digest and size; an **index** (multi-platform manifest) lists one manifest per CPU architecture |

Because layers are named by the hash of their content, two images that start `FROM` the same base store the base layers **once**, and a `docker pull` downloads only the layers you do not have. This is also why images are built in the order that changes least first: each `RUN`, `COPY` or `ADD` in a Dockerfile makes a new layer, and a change invalidates the cache for every layer after it.

You can see the layers of any local image. The `kindest/node` image used in this section has two:

```bash
docker image inspect a1ed56cfb0e7 --format '{{len .RootFS.Layers}} layers, os={{.Os}} arch={{.Architecture}}'
docker history a1ed56cfb0e7 --format '{{.Size}}'
```

```text
2 layers, os=linux arch=arm64
587MB
0B
0B
0B
358MB
```

(`docker history` lists history steps, newest first; the `0B` steps only changed metadata such as `ENV` and `ENTRYPOINT`, and the two big steps correspond to the two layers.) Each layer is named by a digest; this image's two start with `sha256:30084ea1...` and `sha256:43eb5a54...`.

**From image to root filesystem: overlayfs.** A runtime does not unpack layers one over another into a single directory, which would waste time and disk. It uses **overlayfs**, a Linux file system that merges several directories into one view. You give it a list of read-only `lowerdir` directories (the image layers), one writable `upperdir` and a `workdir` for its bookkeeping, and it presents a `merged` directory:

- **Read**: the merged view shows the file from the topmost layer that has it.
- **Write to an existing file**: the file is first **copied up** from the lower layer into the upper one, then changed there. The lower layers never change.
- **Delete**: overlayfs creates a **whiteout** in the upper layer: a character device with device number 0/0 that hides the lower file.
- **New file**: created directly in the upper layer.

I ran exactly this in a privileged container, using a tmpfs for the directories (the directories live on a tmpfs so the demo does not depend on the container's own overlay root):

```bash
mkdir /o && mount -t tmpfs tmpfs /o && cd /o
mkdir lower upper work merged
echo "from lower" > lower/a.txt; echo "also lower" > lower/b.txt
mount -t overlay overlay -o lowerdir=lower,upperdir=upper,workdir=work merged
echo "changed" > merged/a.txt        # copy-up
rm merged/b.txt                      # whiteout
echo "new" > merged/c.txt
ls merged; cat merged/a.txt
ls lower; cat lower/a.txt
ls -l upper | tail -n +2 | awk '{print $1, $(NF)}'
stat -c "%F %t:%T" upper/b.txt
```

```text
a.txt
c.txt
changed
a.txt
b.txt
from lower
-rw-r--r-- a.txt
c--------- b.txt
-rw-r--r-- c.txt
character special file 0:0
```

The merged view shows `a.txt` (with new content) and `c.txt`, and no `b.txt`. The lower directory is untouched, still holding both original files with the old `a.txt` content. In `upper`, `a.txt` is the copied-up file, `c.txt` is new, and `b.txt` is the whiteout: a character special file with device number 0:0.

[[fig:containers_overlay]]

**What Docker really mounts.** A plain container's root file system on the Docker VM is an overlay mount. Reading `/proc/self/mountinfo` inside a default container showed `/` as `overlay` with a `lowerdir=` list of snapshot directories under `/var/lib/containerd/io.containerd.snapshotter.v1.overlayfs/snapshots/...`. Here Docker uses containerd's image store with the overlayfs snapshotter; older installations use Docker's own `overlay2` storage driver, which works the same way. The same listing showed the other standard mounts: a fresh `/proc`, a `tmpfs` on `/dev`, `/sys` read-only, and `/sys/fs/cgroup` also **read-only**, which is why the cgroup experiments in the previous topic needed `--privileged`.

A typical Dockerfile for a Python data job shows the layer rules (not run here; it is a pattern, not captured output):

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["python", "job.py"]
```

Copying `requirements.txt` first and the code later means that editing `job.py` rebuilds only the last layer, while the slow `pip install` layer comes from cache.

> **Pitfall:** Deleting a file in a later layer does not shrink the image. The bytes stay in the earlier layer and the later layer only adds a whiteout. `RUN curl -o big.tgz ... && tar xf big.tgz && rm big.tgz` in **one** `RUN` keeps the archive out of every layer; three separate `RUN` lines store it forever. Multi-stage builds avoid the problem by copying only the result into the final image.

> **Tip:** Secrets written in any layer are recoverable from the image. Use build secrets (`RUN --mount=type=secret`) instead of `COPY`ing a key and deleting it.

::: deeper
**Whiteouts in the tar.** Inside the image a deleted file is represented in a layer tar as an empty file named `.wh.<filename>`, and `.wh..wh..opq` marks an "opaque" directory whose lower contents are hidden. The OCI image specification defines this, and the runtime converts between it and the overlayfs whiteout (the 0:0 character device above) when it unpacks or commits a layer.

**Copy-up cost.** Copying a large file up to the upper layer just to change one byte is slow the first time, and every write to a file that lives in a lower layer pays it. Databases and write-heavy data jobs should not write into the container layer: mount a **volume** (a bind mount or named volume, which bypasses overlayfs) for data directories, shuffle spill space and checkpoints. Overlayfs also adds a small lookup cost per file through the layer stack, so very deep images are slightly slower to start.

**Other snapshotters.** Overlayfs is the default almost everywhere, but containerd supports others (for example `native` copies, and lazy-pulling snapshotters like stargz that start a container before the whole image has downloaded). The kernel's overlayfs documentation is at docs.kernel.org (filesystems, overlayfs), and it lists options such as `index`, `metacopy` and `redirect_dir`, and notes on rename behaviour.

**Content addressing and tags.** A tag like `python:3.12-slim` is a movable pointer; a digest like `python@sha256:...` is immutable. Pin digests for reproducible production builds. The pieces of a pulled image live as blobs named by digest, in an **OCI layout** directory (`oci-layout`, `index.json`, `blobs/sha256/...`), which is also what `docker save` style archives and registries store. I did not unpack such an archive here, because the only image available offline is close to 1 GB.

**Architectures.** The `arch=arm64` above is the architecture of the image. An arm64 Linux VM on a Mac cannot run an amd64-only image natively; Docker Desktop can emulate with QEMU user-mode emulation, which is much slower. If a job that builds fine in CI is slow on your laptop, check `docker image inspect` for the platform first.

> **Interview:** "How do image layers work, and why are images built in that order?" Each Dockerfile instruction that changes the file system produces a read-only layer identified by a content hash. Layers are stacked with overlayfs and shared between images and containers. The build cache reuses layers up to the first changed instruction, so put rarely changing steps (OS packages, dependency install) before frequently changing ones (application code).

> **Interview:** "If I delete a 1 GB file in a later `RUN`, does the image get smaller?" No. The file stays in the lower layer; the new layer only records a whiteout. Remove files in the same `RUN` that created them, or use a multi-stage build.
:::

::: check
?? What do overlayfs's `lowerdir`, `upperdir` and `workdir` hold?
`lowerdir` is the list of read-only layers (the image), `upperdir` is the writable layer where new, changed and deleted (whiteout) files live, and `workdir` is an empty scratch directory on the same file system as `upperdir` that overlayfs uses internally.

?? What is copy-up, and when does it matter for performance?
The first write to a file that exists only in a lower layer makes overlayfs copy the whole file to the upper layer before modifying it. Big files that are modified in place (database files, large logs) make this expensive, so keep such data on a volume.

?? Why does `docker pull` sometimes download only a few megabytes for a new image version?
Layers are content-addressed. Only layers whose digest is not yet present locally are downloaded; unchanged base layers are reused.
:::

::: resources
- Spec: [OCI image specification](https://github.com/opencontainers/image-spec) · manifest, config, layer and whiteout formats
- Docs: [Overlay Filesystem (kernel documentation)](https://docs.kernel.org/filesystems/overlayfs.html) · semantics of lower, upper, work, copy-up and whiteouts
- Docs: [Docker storage drivers: overlayfs](https://docs.docker.com/engine/storage/drivers/overlayfs-driver/) · how Docker lays out the layers
- Docs: [Dockerfile best practices](https://docs.docker.com/build/building/best-practices/) · layer caching, multi-stage builds, secrets
- Article: [Containers and images explained (Ivan Velichko)](https://iximiuz.com/en/posts/container-learning-path/) · a learning path with a strong image section
- Video: [What Are Docker Layers Anyway? (Depot)](https://www.youtube.com/watch?v=tQgpBRfr5EY) · short visual on layers and cache
- Video: [Understanding OverlayFS (WhatsCoding)](https://www.youtube.com/watch?v=hXbXSRLXiS8) · demo of lower, upper and merged directories
:::

### Build a container from scratch with unshare, chroot and cgroups

::: plain
You now know the parts, so let us assemble them. Building a container by hand is like building a tiny flat-pack wardrobe from a kit: a few planks (a root folder with a shell in it), a lock (namespaces so it sees nothing else), and a weight limit sticker (a cgroup). The result is small and rough, but once you have built one, a real container runtime stops being mysterious because it only does the same steps, more carefully.
:::

**The recipe.** A container runtime does these things, in this order. The script below does each one:

1. **Prepare a root filesystem**: a directory with the programs you want and the shared libraries they need (`ldd` lists them). Real runtimes unpack an image here (topic above).
2. **Create a cgroup** with limits, and put the process in it *before* it starts work.
3. **Start the process in new namespaces**: `unshare --pid --fork --mount --uts --ipc --net`.
4. **Change the root** with `chroot` so the process cannot name files outside the directory.
5. **Mount `/proc`** inside, set the hostname, and run the program.

The complete script (`mini.sh`). I ran it as root inside a privileged throwaway container from the local `kindest/node` image, which has `unshare`, `chroot`, `ldd` and a writable cgroup tree (with `--privileged`):

```bash
#!/bin/sh
# mini-container: run as root on Linux
set -e
ROOT=/tmp/mini-root
CG=/sys/fs/cgroup/mini

# 1. root filesystem: a few binaries plus the shared libraries they need
mkdir -p $ROOT/bin $ROOT/proc $ROOT/tmp
for b in sh ls ps cat hostname mount id sleep; do
  src=$(command -v $b)
  cp "$src" $ROOT/bin/
  for lib in $(ldd "$src" | grep -o '/[^ ]*'); do
    mkdir -p "$ROOT$(dirname $lib)"
    cp -n "$lib" "$ROOT$lib"
  done
done

# 2. cgroup with limits (needs the controllers enabled in the parent)
mkdir -p /sys/fs/cgroup/init && echo $$ > /sys/fs/cgroup/init/cgroup.procs
echo "+memory +pids +cpu" > /sys/fs/cgroup/cgroup.subtree_control
mkdir -p $CG
echo 67108864 > $CG/memory.max
echo 20 > $CG/pids.max
echo "50000 100000" > $CG/cpu.max

# 3. new namespaces, then chroot, mount /proc, run the shell
sh -c '
  echo $$ > '$CG'/cgroup.procs
  exec unshare --pid --fork --mount --uts --ipc --net \
    chroot '$ROOT' /bin/sh -c "
      mount -t proc proc /proc
      hostname mini
      echo hostname=\$(hostname)
      echo --- processes; ps -o pid,comm
      echo --- root; ls /
      echo --- cgroup; cat /proc/self/cgroup
      echo --- done
    "
'
```

From the Mac, with Docker running, feed the script to a throwaway privileged container on standard input (no files are mounted from your machine):

```bash
docker run --rm -i --privileged --entrypoint sh <image> -s < mini.sh
```

Any Debian or Ubuntu based image that has `util-linux` and `ldd` works; use one you already have. The real output I got was:

```text
hostname=mini
--- processes
    PID COMMAND
      1 sh
      5 ps
--- root
bin
lib
proc
tmp
--- cgroup
0::/mini
--- done
```

Read it line by line. The hostname is `mini`, set in a private uts namespace. `ps` shows two processes, with the shell as PID 1: a private pid namespace plus a private `/proc`. The root directory holds only `bin`, `lib`, `proc` and `tmp`, which is everything we copied. The process is in the cgroup `/mini`, so the memory, pid and CPU limits written in step 2 apply to it and to everything it starts.

**Why the order matters.**

- The process joins the cgroup first (`echo $$ > .../cgroup.procs`) and then `exec`s `unshare`, so the limits cover it from the first instruction. Children inherit the cgroup.
- `unshare --fork` is needed for the pid namespace (see the namespaces topic); `--mount` is required because we mount `/proc` and do not want that mount to leak.
- `chroot` comes after the namespaces are created and before anything inside runs. `mount -t proc` must happen *after* `chroot`, inside the new root, because the `proc` directory is in our root.
- `--net` creates an empty network namespace. The container has a loopback interface and nothing else, which is also what `docker run --network none` gives you.

**What is missing compared with Docker.** This is a teaching model, not a secure runtime:

| Real runtime does | Mini-container |
|---|---|
| `pivot_root` into the new root and unmounts the old one | `chroot`, which a root process can escape with well-known tricks (do not treat it as a security boundary) |
| Drops capabilities, installs a seccomp filter, sets AppArmor or SELinux labels | runs as full root with every capability |
| Sets up a veth pair and a bridge for networking | no network |
| Mounts an image with overlayfs | copies files into a directory |
| Can use a user namespace (rootless) | none |
| Masks sensitive paths under `/proc` and `/sys` | none |

**Try it yourself.** Change `memory.max` to 5 MiB and run a loop that fills memory; add `--user --map-root-user` to see which parts stop working without real root; add `--uts` hostname changes and watch that the outer container's hostname does not change. The labs section of this course walks through a longer version of the same exercise.

> **Pitfall:** Run these only in a throwaway container or VM, and never with `--privileged` on a machine you care about. A privileged container can mount the host's devices and rewrite its cgroups. The demos in this section never mount a host directory, and they clean up when the container exits.

> **Tip:** Compare with `runc`: its `config.json` is the same recipe written as data (namespaces to create, mounts, cgroup limits, capabilities, the command to run), and `runc run` executes it. That is what the next sections call an **OCI bundle**.

::: deeper
**`pivot_root` vs `chroot`.** `chroot(2)` only changes how the process resolves absolute paths. It does not stop a process that keeps a file descriptor or the right capability from reaching outside. `pivot_root(2)` swaps the root of the *mount namespace*, so the old root can be unmounted and is gone. Runtimes make the new root a mount point (bind mount it onto itself), call `pivot_root`, then unmount the old root with `MNT_DETACH`. Because they do it in a private mount namespace, nothing is visible from outside.

**Mount propagation.** `unshare --mount` makes the new namespace's mounts private by default, so the `proc` mount does not leak. Without that, with systemd's "shared" mounts, new mounts could propagate back out. Runtimes set `rprivate` on the root explicitly (`mount --make-rprivate /`). If a bind mount "leaks" between containers and the host, propagation flags are the first place to look.

**Capabilities and seccomp.** Root inside a container is not the all-powerful root: a default Docker container had the effective capability mask `00000000a80425fb` (14 capabilities, without `CAP_SYS_ADMIN`) and a seccomp filter (`Seccomp: 2`, one filter). `--privileged` gave `000001ffffffffff` (all of them) and no seccomp (`Seccomp: 0`). That single flag is the difference between a contained process and one that can mount file systems and load kernel-facing features, which is why the demos here needed it and why production containers must not have it.

**Where the same recipe appears.** `systemd-nspawn`, LXC, Podman, runc, crun and the Kubernetes CRI runtimes all execute this sequence. `bocker` (a "Docker in about 100 lines of bash" project) is a larger version of this exercise. The networking side, a veth pair with one end moved into the container's network namespace and the other on a bridge, is covered in the networking and security course.

> **Interview:** "How would you build a container without Docker?" Create a root filesystem directory, create a cgroup with limits and add the process, start it in new pid, mount, uts, ipc and network (and usually user) namespaces with `unshare` or `clone`, `pivot_root` into the directory, mount `/proc`, drop capabilities and install a seccomp filter, then `exec` the program. Volumes are bind mounts; networking is a veth pair attached to a bridge.

> **Interview:** "Is `chroot` enough to isolate a process?" No. `chroot` changes only the view of the root path. A process with root privileges can escape it, and it does not isolate pids, the network, IPC or resources. Containers use mount namespaces with `pivot_root`, plus the other namespaces, cgroups, capabilities and seccomp.
:::

::: check
?? Why must the process be added to the cgroup before it runs `unshare` and `chroot`?
So that its resource limits apply from the very first instruction, and its children inherit the cgroup. If you add it later, it may have already used resources or started children that escaped the limit.

?? In the mini-container, `ps` showed the shell as PID 1. Which two things made that work?
A new pid namespace (`unshare --pid --fork`, so the child is the first process in it) and a private mount namespace with `/proc` mounted inside it, so `ps` reads the new namespace's process list.

?? Name three things a real runtime does that the script does not.
Any three of: `pivot_root` instead of `chroot`; drop capabilities and apply seccomp and LSM profiles; set up a veth and bridge network; mount an image through overlayfs; use a user namespace; mask sensitive `/proc` and `/sys` paths.
:::

::: resources
- Repo: [bocker, Docker implemented in around 100 lines of bash](https://github.com/p8952/bocker) · a larger shell model of the same idea
- Docs: [chroot(2)](https://man7.org/linux/man-pages/man2/chroot.2.html) · includes the warning that it is not a security mechanism
- Docs: [pivot_root(2)](https://man7.org/linux/man-pages/man2/pivot_root.2.html) · the call runtimes use instead
- Spec: [OCI runtime specification](https://github.com/opencontainers/runtime-spec) · the `config.json` that describes this recipe as data
- Article: [Container Networking From Scratch (Ivan Velichko)](https://iximiuz.com/en/posts/container-networking-is-simple/) · the missing veth and bridge part
- Video: [Containers from scratch, Liz Rice](https://www.youtube.com/watch?v=oSlheqvaRso) · the same build live in Go
- Video: [Rootless Containers from Scratch, Liz Rice (Linux Foundation)](https://www.youtube.com/watch?v=jeTKgAEyhsA) · adds the user namespace
:::

## Virtual machines and orchestration

The second half moves up a level. First, the other way to isolate workloads: a **virtual machine**, where a hypervisor gives a guest its own kernel. Then a direct comparison, so you can answer "containers or VMs?" with reasons. Finally the layers that make containers usable at scale: the Docker engine (`containerd` and `runc`) and the Kubernetes node agent, the `kubelet`, which turns a pod's resource settings into the cgroup files you already know.

[[fig:containers_dockerchain]]

### Hypervisors: type 1 and 2, KVM, QEMU, Firecracker and gVisor

::: plain
A hypervisor is like a landlord who splits one large house into separate flats with their own front doors, locks and utility meters. Each tenant (a virtual machine) believes they live in a whole house and can rebuild the kitchen without affecting anyone else, because the landlord controls the real walls. A container is closer to a shared flat with private bedrooms: cheaper and quicker to set up, but everyone uses the same kitchen (the kernel).
:::

**What a hypervisor does.** A **virtual machine** (VM) is a complete computer made of software: virtual CPUs, memory, disks and network cards, running its own **guest** operating system and kernel. The software that creates and schedules VMs is the **hypervisor** or **virtual machine monitor** (VMM). Modern CPUs help: Intel VT-x and AMD-V (and the equivalent on Arm) let guest code run directly on the processor, and trap only the sensitive operations (touching hardware, changing page tables in the wrong way) into the hypervisor. A second layer of address translation (nested or extended page tables) makes guest memory management nearly as fast as native.

**Type 1 and type 2.**

| | Type 1 (bare metal) | Type 2 (hosted) |
|---|---|---|
| Runs on | directly on the hardware | as a program on a normal OS |
| Examples | Xen, VMware ESXi, Microsoft Hyper-V, KVM (Linux itself acts as the hypervisor) | VirtualBox, VMware Workstation, Parallels; QEMU when it uses no accelerator |
| Used for | data centres and clouds | laptops and developer machines |

The split is blurry. **KVM** (Kernel-based Virtual Machine) is a Linux kernel module that turns the Linux kernel into a type 1 hypervisor through the device `/dev/kvm`. Each guest is then an ordinary Linux process, so you schedule and limit VMs with the same tools (and the same cgroups) as other processes. **QEMU** is the user-space program that provides the virtual hardware: the CPU model, disks, network cards and boot firmware. With KVM acceleration QEMU runs guest code at near native speed; without it, QEMU emulates the CPU in software, which is many times slower. On a Mac, the equivalent accelerators are Apple's `Hypervisor.framework` and `Virtualization.framework`, which Docker Desktop, Colima, Lima and UTM use to run their Linux VMs.

You can check the machine you are on. In the Docker VM used for this section (a Colima VM on Apple silicon):

```bash
systemd-detect-virt      # what kind of virtual machine am I inside?
uname -m
ls /dev/kvm
```

```text
apple
aarch64
ls: cannot access '/dev/kvm': No such file or directory
```

So this Linux is itself a guest under Apple's hypervisor (`apple`), it is an arm64 machine, and there is no `/dev/kvm` inside it: nested virtualisation is not exposed to it, so I could not start any KVM guest here. On your own Linux machine you would check for KVM with `ls -l /dev/kvm` and, on x86, `grep -c -E 'vmx|svm' /proc/cpuinfo` (I did not run that command here, because the VM is not x86). Cloud VMs usually cannot run KVM unless the provider offers nested virtualisation or bare metal instances.

**Paravirtual devices and virtio.** Emulating a real network card or disk controller in software is slow, because every register access traps. **Virtio** is a standard set of paravirtual devices (virtio-net, virtio-blk, virtio-fs and others): the guest knows it is virtual and talks to the host through shared-memory queues, which is much faster. Cloud VMs, Lima and Firecracker all use virtio devices, and the guest kernel needs the matching drivers.

**Lightweight isolation: Firecracker and gVisor.** Two projects aim for the security of a VM with the speed of a container.

- **Firecracker** is a minimal VMM that runs **microVMs** on KVM. It offers a very small device model (virtio net and block, a serial console, a few others) and a REST API. Its project page states a boot time under 125 ms and under 5 MiB of memory overhead per microVM on KVM. AWS Lambda and Fargate are built on it (the Firecracker paper from NSDI 2020 describes this). Each function gets a VM, so tenants do not share a kernel.
- **gVisor** is different: it is not a VM. Its `runsc` runtime is an OCI runtime (it plugs into Docker and Kubernetes like `runc`) that runs the container on an **application kernel** called the Sentry, written in Go and running in user space. The Sentry implements the Linux system calls itself, so the container's calls never reach the host kernel directly; the Sentry uses only a small set of host calls. gVisor chooses a *platform* to intercept system calls: `systrap` (works inside VMs and without virtualisation support) or `KVM` (best on bare metal), per its documentation. The price is compatibility (not every system call or `/proc` file is implemented) and slower system-call-heavy and I/O-heavy workloads.

Kata Containers is a third option: it runs each pod in a lightweight VM using QEMU, Cloud Hypervisor or Firecracker, but presents a normal container runtime to Kubernetes.

> **Pitfall:** "Containers are VMs" is a common mix-up. A VM has its own kernel; a container uses the host's. `uname -r` inside a container prints the host kernel version (6.8.0-117-generic both in the Docker VM and in the container in my test). You cannot run a container that needs a different kernel or a kernel module on a shared host.

::: deeper
**How a guest runs.** KVM exposes `ioctl`s on `/dev/kvm`: create a VM, add memory regions, create virtual CPUs, and run a vCPU. A vCPU is a thread in the VMM process. `KVM_RUN` switches the CPU into guest mode; when the guest does something the hardware cannot handle (an I/O instruction, a page fault that needs the host), the CPU exits to the host (a **VM exit**), the VMM or kernel handles it and resumes the guest. The cost of VM exits and of emulated devices is what paravirtual drivers reduce. Memory uses two levels of page tables (guest virtual to guest physical, then guest physical to host physical), and the host may **overcommit** memory with a **balloon** driver that reclaims pages from an idle guest.

**CPU and I/O allocation.** Because each vCPU is a host thread, the host scheduler (CFS or EEVDF) from the scheduling section decides when it runs; `cpu.max` on the VM's cgroup caps it. Pinning vCPUs and using huge pages are typical tuning steps for latency-sensitive databases. Passing a physical device straight to a guest (VFIO, SR-IOV network cards, GPUs) is how cloud GPU instances reach near native speed.

**Attack surface.** A VM escape needs a bug in the hypervisor, the VMM's device emulation or the hardware; a container escape needs a bug in the shared kernel, a runtime or a misconfiguration. The kernel's interface (hundreds of system calls, many drivers and file systems) is much larger than a hypervisor's, which is why multi-tenant clouds that run untrusted code put each tenant in a VM or a microVM. CPU side channel attacks (Spectre-class) are a separate risk in both models.

**Version notes.** Kernel.org listed mainline 7.4 and long-term 6.18, 6.12, 6.6 and 6.1 on 2 January 2027; KVM is part of the mainline kernel on x86, Arm64, RISC-V and others. The Firecracker numbers above come from the project's own page. Check a project's current documentation for supported guests and features before you rely on one.

> **Interview:** "KVM vs QEMU?" KVM is the in-kernel component that lets the CPU run guest code directly (`/dev/kvm`); QEMU is the user-space program that creates the VM, emulates devices and handles I/O. QEMU with KVM is the standard Linux VM stack, and libvirt is the management layer on top.

> **Interview:** "What is a microVM, and why does Lambda use one?" A VM with a minimal device model and a stripped guest kernel so it boots in about a hundred milliseconds and costs a few MiB. It gives each tenant hardware-level isolation (separate kernel) with container-like density and start time, which is needed when running untrusted code from many customers on one host.
:::

::: check
?? What is the difference between a type 1 and a type 2 hypervisor, and where does KVM fit?
Type 1 runs directly on hardware; type 2 runs as a program on a host OS. KVM turns the Linux kernel itself into a type 1 hypervisor while each VM is a normal process, so it is often described as both.

?? Why is there no `/dev/kvm` in a Docker Desktop or Colima VM on a Mac, and what does that stop you doing?
The Linux VM is itself a guest, and the hypervisor does not expose hardware virtualisation to it (nested virtualisation). You cannot start KVM guests or Firecracker microVMs inside it, only containers and emulated (slow) QEMU guests.

?? How does gVisor isolate a container differently from Firecracker?
gVisor runs an application kernel (the Sentry) in user space that implements system calls itself, so the host kernel sees far fewer calls; there is no guest kernel or virtual hardware. Firecracker gives each workload a real VM with its own Linux guest kernel on KVM.
:::

::: resources
- Docs: [Firecracker](https://firecracker-microvm.github.io/) · microVM design, numbers and getting started
- Docs: [What is gVisor?](https://gvisor.dev/docs/) · the Sentry, Gofer and `runsc`
- Docs: [gVisor platform guide](https://gvisor.dev/docs/architecture_guide/platforms/) · systrap, KVM and ptrace compared
- Docs: [KVM documentation (Linux kernel)](https://docs.kernel.org/virt/kvm/index.html) · the `/dev/kvm` API and design
- Article: [Firecracker: Lightweight Virtualization for Serverless Applications (NSDI 2020)](https://www.usenix.org/conference/nsdi20/presentation/agache) · the paper behind Lambda and Fargate
- Video: [Lec-16: What is Hypervisor, types of hypervisor (Gate Smashers)](https://www.youtube.com/watch?v=73XTW67TOZ0) · exam-style overview of type 1 and type 2
- Video: [Firecracker: Lightweight Virtualization for Serverless Applications (USENIX NSDI 2020)](https://www.youtube.com/watch?v=cwruf1ERAKM) · the conference talk
- Video: [The Enemy Within: Running Untrusted Code with gVisor (CNCF)](https://www.youtube.com/watch?v=1Ib-rfSzDuM) · gVisor design and trade-offs
:::

### Containers vs virtual machines: isolation, density and security trade-offs

::: plain
A hotel gives every guest a room with a lock, but the guests share the lobby, the lifts and the plumbing. A block of separate houses gives each family its own plumbing, at the price of a lot more building. Containers are the hotel rooms, and VMs are the separate houses. Hotels fit more people per street and open quickly; houses are harder to break into from next door because nothing is shared.
:::

**The core difference.** A VM virtualises **hardware**: each one runs its own full operating system and kernel. A container virtualises **the operating system's view**: all containers on a host run on one shared kernel. Everything else follows.

| | Container | Virtual machine | MicroVM / sandboxed container |
|---|---|---|---|
| Kernel | shared with the host | own guest kernel | own guest kernel (Firecracker, Kata) or user-space kernel (gVisor) |
| Start time | tens to hundreds of milliseconds | seconds to minutes (full OS boot) | about a hundred milliseconds to a second |
| Memory overhead | almost none beyond the process | guest kernel and OS services, typically hundreds of MiB | a few MiB (Firecracker's figure) plus the guest |
| Image size | tens to hundreds of MiB | GiB | similar to VM disks, or container images for Kata |
| Isolation boundary | kernel system-call interface | hypervisor and hardware | hypervisor (or Sentry) |
| Different OS or kernel | no (same kernel only) | yes | yes (microVM), no (gVisor) |
| Typical tooling | Docker, containerd, Kubernetes | KVM/libvirt, VMware, cloud instances | Firecracker, Kata, gVisor |

**Measured on the machine used here.** I timed `docker run --rm` of a command that exits immediately (`true`) three times, against a local image: 0.17, 0.14 and 0.13 seconds wall clock. That includes creating the namespaces and cgroup, mounting the overlay and running the process, and it is the reason containers feel instant. A cloud VM takes many seconds to boot, because it starts a kernel and the OS services.

The shared kernel shows in the details. `uname -r` gave `6.8.0-117-generic` in both the Docker VM and a container in it. `/proc/meminfo` reported `MemTotal: 6053352 kB` and `nproc` gave 4 in both, so the container sees the VM's memory and CPUs, not its limit (`nproc` respects CPU affinity but not `cpu.max`, and an application that reads `/proc/meminfo` sees the host). A process in a container therefore cannot load a different kernel version, a kernel module or a different file system driver. Anything that needs a different kernel, or an operating system other than Linux, needs a VM (on a Mac, even Linux containers run in a hidden Linux VM).

**Security.** Isolation strength follows the size of the shared attack surface.

- In a container, a process talks to the host kernel directly through hundreds of system calls and many drivers. A kernel bug can let a process escape, and there is a long history of such bugs. Defences reduce the reachable surface: a **seccomp** filter (Docker's default profile blocks dozens of calls), dropped **capabilities**, read-only root file systems, AppArmor or SELinux profiles, user namespaces and **rootless** mode, and not running as root inside.
- In a VM, the guest reaches only the hypervisor's small device model. An escape needs a hypervisor or VMM bug, which is rarer. A guest can still attack its neighbours through shared hardware (CPU caches, memory bandwidth).

The difference in defaults is visible. A default container had the capability mask `00000000a80425fb` and one seccomp filter, and `unshare --uts true` failed with `Operation not permitted`. With `--privileged`: mask `000001ffffffffff` (everything) and no seccomp. A privileged container is close to no isolation from the kernel's point of view and should be treated as root on the host.

**Density and cost.** Because containers share one kernel and have no OS to boot, you can run many more of them per host. A common real-world pattern combines both: a cloud **VM** is the tenant boundary and the billing unit, and **containers** inside it pack your own services densely. Kubernetes nodes are VMs; pods are containers inside them.

**Noisy neighbours.** Containers share the kernel's caches, I/O queues and CPUs. One container can consume the page cache, saturate a disk or cause lock contention that slows the others, even inside its cgroup limits. cgroup limits make this manageable but not impossible. VMs reduce it but do not remove it (they share the physical CPU and disk).

**When to use which.**

| Situation | Use |
|---|---|
| Your own services, trusted code, fast deploys, high density | containers |
| Running untrusted or multi-tenant code (customer functions, CI from forks, notebooks) | VM per tenant, microVM (Firecracker, Kata) or gVisor |
| Need a different kernel, OS, kernel modules or real hardware emulation | VM |
| Strong compliance boundary, separate failure domains | VM (or separate nodes) |
| Data pipelines and Spark on Kubernetes | containers on VM nodes, with memory requests and limits set deliberately |

> **Pitfall:** "We run it in a container, so it is sandboxed." Not against a hostile workload. Mounting the Docker socket into a container, `--privileged`, extra capabilities such as `CAP_SYS_ADMIN`, or mounting host paths each turn container access into host access.

::: deeper
**Escape classes.** Conceptually, container escapes come from: a kernel vulnerability reachable through allowed system calls (use-after-free and similar memory bugs in kernel code, see the networking and security course); runtime bugs (runc has had vulnerabilities involving file descriptors and `/proc` handling, fixed in published releases); and configuration mistakes (privileged mode, host mounts, host PID or network namespaces). I do not list CVE numbers here: check the current security advisories of your runtime and kernel vendor, and keep both updated.

**Defence in depth for containers.** A reasonable baseline: run as a non-root user; drop all capabilities and add back only what is needed; `no-new-privileges`; a read-only root file system with `tmpfs` for writable paths; the default seccomp profile (or a tighter one); rootless runtime or user namespaces; pinned, scanned images; no host mounts. Kubernetes exposes these in the pod `securityContext` and in Pod Security Standards.

**Performance nuance.** CPU-bound work runs at native speed in both, because guest code executes directly on the CPU. VMs lose some performance on I/O through virtual devices (reduced with virtio, SR-IOV and passthrough) and on memory through two-level address translation (reduced with huge pages). Containers pay small costs in overlayfs metadata, network address translation (when using bridge networking and port publishing) and cgroup accounting. For most data workloads, both are within a few percent; measure with your own job before believing benchmarks.

**VMs in a container world.** Kubernetes can run VMs too (KubeVirt), and cloud providers run managed Kubernetes nodes as VMs. Windows containers use the Windows kernel, not Linux. On macOS, Docker Desktop runs Linux in a lightweight VM and shares files through virtio-fs or similar, which is why bind-mounted directories are slower on a Mac than on Linux.

> **Interview:** "Containers vs VMs: which is more secure, and why?" A VM, by default, because the isolation boundary is the hypervisor's narrow interface and each guest has its own kernel. Containers share the host kernel, so a kernel vulnerability or a misconfiguration (privileged mode, host mounts) can break isolation. Hardening (seccomp, dropped capabilities, user namespaces, rootless) narrows the gap, and sandboxed runtimes (gVisor, Kata, Firecracker) close it when running untrusted code.

> **Interview:** "Why do containers start faster and pack denser?" There is no operating system to boot and no second kernel: a container is a process with namespaces and a cgroup attached, and image layers are shared between containers. A VM must boot a kernel and services, and dedicates memory to each guest.
:::

::: check
?? A container prints `6.8.0-117-generic` for `uname -r`. Where does that kernel version come from?
From the host's kernel. Containers have no kernel of their own, so `uname` reports the host kernel (here the Docker VM's).

?? Give three container settings that make a container escape harder.
Any three of: run as non-root; drop capabilities; default or custom seccomp profile; `no-new-privileges`; read-only root file system; user namespaces or rootless mode; AppArmor or SELinux profile; no `--privileged`, no host mounts, no Docker socket.

?? Your company runs customer-submitted Python code for data transformation. Containers, VMs or something else?
Not plain containers on a shared kernel, because the code is untrusted. Use a microVM (Firecracker or Kata) or gVisor per job or tenant, or a separate VM per tenant, with no host mounts, restricted networking and resource limits.
:::

::: resources
- Article: [Namespaces in operation, part 5: user namespaces (LWN)](https://lwn.net/Articles/532593/) · why user namespaces matter for security
- Docs: [Docker security](https://docs.docker.com/engine/security/) · namespaces, capabilities, seccomp and rootless
- Docs: [Pod Security Standards (Kubernetes)](https://kubernetes.io/docs/concepts/security/pod-security-standards/) · the restricted baseline for pods
- Docs: [Seccomp security profiles for Docker](https://docs.docker.com/engine/security/seccomp/) · what the default profile blocks
- Blog: [Containers vs VMs (Ivan Velichko)](https://iximiuz.com/en/posts/containers-vs-vms/) · a practical comparison
- Video: [Containers vs VMs: What's the difference? (IBM Technology)](https://www.youtube.com/watch?v=cjXI-yxqGTI) · a short overview
- Video: [Lec-18: Virtual Machine vs Containers (Gate Smashers)](https://www.youtube.com/watch?v=1Pmn3tEZTCw) · exam-style comparison
:::

### Docker internals: containerd, runc and the container lifecycle

::: plain
Ordering a meal at a restaurant involves more people than the one who took your order. The waiter (the `docker` command) writes it down, the head chef (`dockerd`) plans it, a kitchen manager (`containerd`) assigns a station, a line cook (`runc`) actually prepares the dish and then leaves, and a runner (the shim) stays with the plate until you are done. `docker run` looks like one command, but a chain of small programs, each with one job, does the work.
:::

**The components.** Docker is not one program, and the split is deliberate.

| Component | Job |
|---|---|
| **`docker` CLI** | parses your command and sends a REST request over a Unix socket (`/var/run/docker.sock`, `/run/docker.sock` on the VM used here) |
| **`dockerd`** (the Docker Engine) | the API server: images and builds, networks, volumes, the `docker ps` view; asks containerd to do the container work |
| **`containerd`** | a container runtime daemon with a gRPC API: pulls and stores images, manages snapshots (the overlayfs layers), and creates and supervises containers and their tasks |
| **`containerd-shim-runc-v2`** | one small process per container; it stays alive as the parent of the container process, holds its standard input and output, and records its exit status |
| **`runc`** | a command-line tool that reads an **OCI bundle** (a `config.json` plus a root filesystem directory) and creates the container with clone, namespaces, cgroups, mounts, capabilities and seccomp, then `exec`s the program; it exits once the container is running |

`containerd` and `runc` were carved out of Docker and donated to neutral foundations; **runc** is the reference implementation of the OCI *runtime specification*. Kubernetes talks to `containerd` (or CRI-O) directly through the **Container Runtime Interface** (CRI); since Kubernetes 1.24 it does not use `dockerd` at all.

On the Docker VM used for this section, `docker version` reported Docker 29.5.2, `containerd --version` reported `containerd.io v2.2.4`, and `runc --version` reported 1.3.5. The Docker daemon listed `runc` (and `io.containerd.runc.v2`) as its runtimes.

**What `docker run` does, step by step.**

1. The CLI sends a "create container" request to `dockerd`. If the image is not present it pulls it first: fetches the manifest, then any missing layers by digest.
2. `dockerd` prepares the configuration: network settings, mounts and volumes, environment, limits, and a generated OCI spec (`config.json`).
3. It asks `containerd` to create the container. containerd prepares a **snapshot**: an overlay mount made of the image layers plus a fresh writable layer.
4. containerd starts a **shim** for the container, and the shim runs `runc create` with the bundle. runc sets up the namespaces, cgroup limits, the root filesystem (`pivot_root`), mounts, capabilities and seccomp, and waits.
5. `docker start` (part of `run`) tells the shim to run `runc start`, which `exec`s the container's command inside the prepared environment.
6. runc exits. The container's process keeps running as a **child of the shim**, which is a child of the system's init process.
7. When the process exits, the shim reports the exit status, and containerd and dockerd update state. With `--rm`, the container and its writable layer are deleted.

You can watch the lifecycle through Docker's event stream. In one terminal I ran `docker events --filter container=containers-z --format '{{.Type}} {{.Action}}'` and in another `docker run --rm --name containers-z ... true`:

```text
container create
container attach
container start
container die
container destroy
```

Those are the states: created (configuration and snapshot ready), started (process running), died (process exited) and destroyed (removed because of `--rm`). Without `--rm` there would be no `destroy` event until you run `docker rm`; a stopped container still exists with its writable layer.

**Proof of the process chain.** I started `sleep 30` in a container, took its PID on the host from `docker inspect -f '{{.State.Pid}}'`, and walked up the parents on the Docker VM by reading `/proc/<pid>/status`. The chain was `sh` (the container's PID 1 as seen from the VM, with an ordinary host PID), whose parent is `containerd-shim`, whose parent is PID 1 (init). The shim's command line was `/usr/bin/containerd-shim-runc-v2 -namespace moby -id <container id> -address <socket>` (I replaced the ID and socket path). There is no `runc` in the chain because it had already exited. `moby` is the containerd namespace that Docker uses; Kubernetes uses `k8s.io`.

**Why a shim?** Two reasons. Because the container is the shim's child and not `dockerd`'s or containerd's, you can restart or upgrade those daemons without killing running containers (the "live restore" behaviour). And the shim keeps the container's output pipes and exit code, so nothing is lost while a daemon is down. It also lets containerd support other runtimes (`runsc` for gVisor, Kata) through the same shim API.

**Where the state lives.** Images and snapshots live under `/var/lib/containerd/` (overlay mounts reference `.../io.containerd.snapshotter.v1.overlayfs/snapshots/N/fs`, as seen in the mount table earlier), container metadata under `/var/lib/docker/`, and each running container gets a cgroup (`/sys/fs/cgroup/docker/<id>` on this VM). The container has its own cgroup namespace, so it sees its cgroup as `/`. A normal user of the VM cannot list `/run/containerd/` (permission denied on the VM in my check), which is a reminder that access to the Docker socket is effectively root.

> **Pitfall:** Being in the `docker` group, or mounting `/var/run/docker.sock` into a container, gives root on the host: anyone who can talk to the socket can start a privileged container with the host's root mounted. Treat it as a root credential. Rootless Docker and Podman avoid this by running the daemon as an ordinary user with user namespaces.

> **Tip:** `docker inspect` prints the whole configuration `dockerd` built, including the generated runtime settings (`HostConfig`, `State.Pid`, the mounts and the cgroup settings). When something behaves strangely, read it before guessing.

::: deeper
**The OCI runtime bundle.** runc expects a directory with `config.json` (process to run, environment, user, capabilities, namespaces to create or join, mounts, resources, hooks, seccomp profile, and so on) and a `rootfs/` directory. `runc spec` writes a default `config.json`. The OCI runtime specification defines the lifecycle states `creating`, `created`, `running` and `stopped`, and the operations `create`, `start`, `kill` and `delete`, matching what you saw in the events. Hooks (`createRuntime`, `prestart`, `poststop`) let tools such as network plugins and GPU runtimes run at precise moments. I did not run `runc` by hand, because it is not present in the test image; the Docker VM has it, but running it there needs root.

**Pause containers and pods.** In Kubernetes each pod first gets a **sandbox**: containerd creates the namespaces (network, ipc, optionally pid) for the pod and the CNI plugin configures networking; then every container in the pod joins those namespaces. This is the `--network=container:...` pattern seen in the namespaces topic, automated. The tiny "pause" container historically held the namespaces open.

**Signals and PID 1.** `docker stop` sends `SIGTERM` (or the image's `STOPSIGNAL`) to the container's PID 1, waits a grace period (10 seconds by default), then sends `SIGKILL`. A shell script or an application that ignores `SIGTERM` makes every stop take the full grace period, which is why `exec my-program` at the end of an entrypoint script, or `--init`, matters. The exit code reported is `128 + signal` when a signal killed it (137 for SIGKILL, 143 for SIGTERM).

**Logs and I/O.** The shim connects the container's stdout and stderr to the logging driver (`json-file` by default) so `docker logs` works. An unbounded `json-file` log on a chatty job can fill the disk of a node. Set `max-size` and `max-file`, or ship logs off the node.

**Alternatives.** Podman runs containers without a central daemon (fork-and-exec with `conmon` as the monitor), CRI-O is a Kubernetes-only runtime, `crun` is a faster runc written in C, and `youki` is one in Rust. All consume OCI bundles, and all ultimately call the same kernel features.

> **Interview:** "What happens when you run `docker run nginx`?" The CLI calls the Docker API; `dockerd` pulls the image if needed and builds a spec; containerd makes an overlayfs snapshot and starts a shim; runc creates namespaces, cgroups and the root filesystem, then `exec`s the entrypoint and exits; the process runs as a child of the shim. Networking (a veth pair on the `docker0` bridge, plus iptables rules for published ports) is set up by `dockerd`.

> **Interview:** "Why can you restart `dockerd` without stopping your containers?" Containers are children of per-container shims (`containerd-shim-runc-v2`), not of the daemon. With live restore enabled, the daemon reconnects to them afterwards.
:::

::: check
?? Which process is the parent of your container's main process on the host, and why is `runc` not in the process tree?
The `containerd-shim-runc-v2` process. `runc` only sets the container up and starts it; then it exits, leaving the shim as the parent.

?? What events does `docker events` show for a container started with `--rm` that runs `true`?
`create`, `attach`, `start`, `die` and `destroy` (in that order in my run).

?? Why is access to `/var/run/docker.sock` equivalent to root on the host?
The daemon can create containers with any options: a privileged container that mounts the host's root file system and runs as root. So whoever can send it requests can read and write any host file and run any command.
:::

::: resources
- Docs: [containerd documentation](https://containerd.io/docs/) · architecture, namespaces, snapshotters and the CRI plugin
- Repo: [runc](https://github.com/opencontainers/runc) · the reference runtime, with its README and `runc spec`
- Spec: [OCI runtime specification](https://github.com/opencontainers/runtime-spec/blob/main/runtime.md) · the lifecycle and operations `create`, `start`, `kill`, `delete`
- Docs: [Docker Engine overview and architecture](https://docs.docker.com/engine/) · the daemon, the API and the CLI
- Article: [How Container Runtimes Work (Ivan Velichko)](https://iximiuz.com/en/posts/journey-from-containerization-to-orchestration-and-beyond/) · from `runc` to Kubernetes
- Video: [runC: The little engine that could (Docker)](https://www.youtube.com/watch?v=ZAhzoz2zJj8) · a talk on the runtime internals
- Video: [Cgroups, namespaces, and beyond: what are containers made from? (Docker)](https://www.youtube.com/watch?v=sK5i-N34im8) · ties the kernel features to Docker
:::

### Kubernetes at the node level: kubelet, requests, limits, throttling and OOMKilled

::: plain
A Kubernetes cluster is a building manager who assigns tenants to rooms. The manager's office (the control plane) decides which room each tenant gets, but the real work of installing the locks and meters happens on each floor, by a caretaker called the **kubelet**. When you write "this pod needs 1 CPU and 2 GiB, and must never use more than 2 GiB", the caretaker turns that into the same kernel files you wrote by hand earlier: a weight, a CPU quota and a memory ceiling. Knowing that translation turns "my pod was OOMKilled" from a mystery into a lookup.
:::

**The node's parts.** A Kubernetes **node** is a machine (usually a VM) running:

- the **kubelet**: the node agent. It watches the API server for pods assigned to its node, asks the container runtime to create them, runs health probes, reports status and enforces resource policy and eviction;
- a **container runtime** reached through the **CRI** (containerd or CRI-O), which uses `runc` as described in the last topic;
- a **CNI** network plugin (pod networking) and **kube-proxy** or an equivalent (service routing);
- the **cgroup tree** the kubelet manages: one cgroup for all pods, sub-cgroups per QoS class and per pod, and one per container.

A **pod** is the unit of scheduling: one or more containers that share a network namespace (and usually volumes and ipc). Its resources are declared per container (and optionally at the pod level):

```yaml
# Not run here (no cluster on this machine): a typical resource section.
resources:
  requests:
    cpu: "500m"        # 0.5 CPU: used for scheduling and for relative CPU weight
    memory: "1Gi"      # used for scheduling and QoS class
  limits:
    cpu: "1"           # hard quota: throttled above this
    memory: "2Gi"      # hard ceiling: OOM-killed above this
```

**The mapping to the kernel.** The kubelet passes the numbers to the runtime, which writes them into the container's cgroup:

| Pod setting | Used by | Kernel file (cgroup v2) | What happens |
|---|---|---|---|
| `requests.cpu` | scheduler; kernel | `cpu.weight` | decides the share under contention; no effect when CPUs are idle |
| `limits.cpu` | kernel | `cpu.max` (`quota period`) | **throttling** once the quota is used in a period |
| `limits.memory` | kernel | `memory.max` | the OOM killer kills in the container's cgroup: **OOMKilled**, exit code 137 |
| `requests.memory` | scheduler; kubelet | none by default (see the note on Memory QoS) | decides where the pod fits and whether it is evicted first |

[[fig:containers_k8smap]]

You tested the mechanisms already, outside Kubernetes, with the Docker flags that do the same writes. With `--memory 50m --memory-swap 50m`, a process that allocated without bound died with exit status 137, `docker inspect` reported `OOMKilled=true ExitCode=137`, and `memory.events` in the container's cgroup showed `max 36`, `oom 1` and `oom_kill 1`. With `--cpus 0.25`, a busy loop run for 3 seconds left this in `cpu.stat`:

```text
usage_usec 785558
nr_periods 32
nr_throttled 31
throttled_usec 2297703
```

It was throttled in 31 of 32 periods and lost about 2.3 seconds of wall-clock time paused. The used CPU, 0.79 s in about 3.2 s, is near the 25 percent the limit allows. In Kubernetes, the same counters appear as `container_cpu_cfs_throttled_periods_total` and related metrics.

**`OOMKilled` in practice.** When a container's cgroup hits `memory.max`, the kernel kills a process in it. The kubelet sees the container exit, and `kubectl describe pod` shows `Last State: Terminated`, `Reason: OOMKilled`, `Exit Code: 137`. The Kubernetes task page for memory limits shows exactly this status. The cause is the container's *own* limit, not node shortage. If the container is PID 1 and is the only process, the whole container dies; if a child is killed, the container may keep running. Data workloads hit this when the JVM heap plus off-heap buffers plus native memory exceed the container limit (for example a Spark executor's `memoryOverhead` is too small), or when the page cache plus anonymous memory of a Python/pandas job crosses the ceiling.

**Node-level pressure and QoS.** There is a second kind of kill. When the node itself runs short of memory, the kubelet **evicts** pods (graceful, status `Evicted`), and if it cannot act fast enough the kernel OOM killer picks victims node-wide. Kubernetes classes every pod by what you declared (checked in the Kubernetes documentation):

| QoS class | Rule | Eviction order |
|---|---|---|
| **Guaranteed** | every container has CPU and memory requests equal to limits | last |
| **Burstable** | at least one request or limit, but not Guaranteed | middle |
| **BestEffort** | no requests or limits at all | first |

The class influences the kernel too: the kubelet sets `oom_score_adj` for each container (Guaranteed -997, BestEffort 1000, Burstable a value computed from its memory request), so the node-wide OOM killer prefers BestEffort victims. You can see the knob from any container. These runs set it with Docker's `--oom-score-adj` and read the result back:

```text
adj=0 score=666
adj=-997 score=2
adj=1000 score=1332
```

The score is the kernel's "badness": a strongly negative adjustment almost protects a process, a strongly positive one makes it the first choice. (The absolute numbers depend on the process's memory use; compare the three lines.) By default the kubelet evicts when node memory available falls below 100 MiB (`memory.available<100Mi` on Linux, a documented default for hard eviction).

> **Pitfall:** Setting a low CPU **limit** "to be safe" is a common cause of mysterious latency. A service with a 1-CPU limit and 8 busy threads exhausts its 100 ms quota in about 12 ms and then stalls for 88 ms. Many teams set CPU *requests* (for scheduling and fairness) and leave CPU limits off for latency-sensitive services, or set them generously. Memory is the opposite: always set a memory limit, and set it equal to the request for predictable behaviour, because memory cannot be throttled, only killed.

> **Tip:** To debug a restarting pod, run `kubectl describe pod <name>` and read `Last State`, then `kubectl top pod` (live usage), and on the node `dmesg` for the kernel's OOM report and `memory.events` in the container's cgroup. `kubectl get pod -o yaml` shows `containerStatuses[].lastState.terminated.reason` and `exitCode`. (These commands need a cluster; they were not run on this machine.)

::: deeper
**cgroup v2 and the systemd driver.** The kubelet and the runtime must use the same cgroup driver, and current guidance is the `systemd` driver on systemd hosts with cgroup v2. Kubernetes documents cgroup v2 as stable since v1.25, with requirements such as Linux kernel 5.8 or later and a runtime that supports v2 (containerd 1.4 or later, CRI-O 1.20 or later). Check a node with `stat -fc %T /sys/fs/cgroup` (`cgroup2fs` means v2).

**Memory QoS.** With cgroup v2 the kubelet can also use `memory.high` and `memory.min`: a memory request can become a protected floor (`memory.min`), and a throttle threshold (`memory.high`) can slow a container before it reaches `memory.max`. The Kubernetes documentation marks the related features as alpha and off by default in the version I read, and warns that protecting too much memory leaves less for the rest of the node. Check your cluster's version and feature gates before relying on them.

**The kubelet's CPU manager.** With the `static` CPU manager policy, Guaranteed pods with integer CPU requests get exclusive CPUs (written into `cpuset.cpus`), which removes scheduler noise and throttling for latency-critical and NUMA-sensitive work such as databases and model serving. The Kubernetes page on QoS lists this use.

**Data engineering on Kubernetes.** For Spark on Kubernetes, executor pods need `spark.executor.memory` plus overhead to fit inside the pod's memory limit; the kernel counts all of it. For Kafka brokers on Kubernetes, remember that the page cache the broker relies on is charged to the pod's cgroup but is reclaimable, so leave room beyond the JVM heap. For jobs reading large files, expect high `memory.current` from cache, and judge health by `memory.events` and working-set metrics, not raw usage.

> **Interview:** "A pod keeps restarting with exit code 137. How do you find the cause?" 137 is `SIGKILL`. Run `kubectl describe pod` and look at the last state: `OOMKilled` means the container exceeded its memory limit. Check actual usage (`kubectl top`, metrics), whether JVM or off-heap memory fits the limit, and either raise the limit or reduce usage. If the reason is `Evicted` instead, the node was under memory pressure and the pod's requests were too low relative to its real use. If neither, a liveness probe or an external `kill` may be responsible.

> **Interview:** "What is the difference between CPU requests and limits?" The request is used by the scheduler to place the pod and becomes a relative weight (`cpu.weight`): it guarantees a share under contention. The limit becomes a hard quota (`cpu.max`), and a container above it is throttled, even if the node has idle CPU. Memory has no such soft behaviour: above the limit the container is killed.
:::

::: check
?? Which kernel files do `limits.cpu` and `limits.memory` become, and what happens when each is exceeded?
`limits.cpu` becomes the quota in `cpu.max`; the container is throttled (paused until the next period). `limits.memory` becomes `memory.max`; the kernel OOM-kills a process in the container's cgroup, shown as `OOMKilled` with exit code 137.

?? What are the three QoS classes, and how do they affect what gets killed first on a starved node?
Guaranteed (requests equal limits for CPU and memory in every container), Burstable (some requests or limits) and BestEffort (none). BestEffort pods are evicted first and have the highest `oom_score_adj` (1000), Guaranteed last (-997).

?? Why can a service show low average CPU usage and still be slow when its CPU limit is small?
The quota applies per 100 ms period. A multi-threaded service can use its whole quota in a few milliseconds and then be throttled for the rest of the period, so requests wait even though the average over seconds looks low. `nr_throttled` in `cpu.stat` reveals it.
:::

::: resources
- Docs: [Resource Management for Pods and Containers (Kubernetes)](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) · requests, limits and how they are enforced
- Docs: [Pod Quality of Service Classes (Kubernetes)](https://kubernetes.io/docs/concepts/workloads/pods/pod-qos/) · Guaranteed, Burstable, BestEffort
- Docs: [Node-pressure eviction (Kubernetes)](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/) · thresholds and `oom_score_adj` values
- Docs: [Assign memory resources to containers and pods](https://kubernetes.io/docs/tasks/configure-pod-container/assign-memory-resource/) · a hands-on lab that ends in `OOMKilled`
- Blog: [For the love of god, stop using CPU limits on Kubernetes (Robusta)](https://home.robusta.dev/blog/stop-using-cpu-limits) · the argument against CPU limits, with data
- Video: [Kubernetes CPU limits and Throttling (Concise Systems)](https://www.youtube.com/watch?v=o3rE750HqZE) · a talk on throttling
- Video: [Kubernetes Requests and Limits Deep Dive](https://www.youtube.com/watch?v=DKe86LnaVc4) · CPU throttling and OOMKilled walkthrough
:::

## Wrap-up

### Cheat sheet

| Task | Command or file |
|---|---|
| List a process's namespaces | `ls -l /proc/<pid>/ns` (equal `type:[number]` means shared) |
| List all namespaces | `lsns`, or `lsns -t net` for one type |
| Run a program in new namespaces | `unshare --pid --fork --mount-proc --uts --net --ipc CMD` |
| Rootless "root" | `unshare --user --map-root-user CMD` |
| Enter a process's namespaces | `nsenter --target PID --net --uts --pid CMD` (like `docker exec`) |
| Check for cgroup v2 | `stat -fc %T /sys/fs/cgroup` prints `cgroup2fs` |
| Create a limited group | `mkdir g; echo +memory +cpu +pids > ../cgroup.subtree_control` (parent), then write the files |
| Move a process into a cgroup | `echo PID > g/cgroup.procs` |
| Memory ceiling | `echo 52428800 > g/memory.max`; read `memory.current`, `memory.events` |
| CPU quota (hard cap) | `echo "20000 100000" > g/cpu.max` (20 percent); see `cpu.stat` (`nr_throttled`) |
| CPU share (soft) | `g/cpu.weight` (default 100) |
| Process count | `g/pids.max`; `pids.events` counts failed forks |
| Docker flags for the same | `--memory 64m --memory-swap 64m --cpus 0.5 --pids-limit 20` |
| Overlay mount | `mount -t overlay overlay -o lowerdir=L,upperdir=U,workdir=W M` |
| Deleted file in an overlay | a character device 0:0 (whiteout) in the upper layer |
| Exit code 137 | 128 + 9: `SIGKILL`, often the OOM killer; check `OOMKilled` in `docker inspect` |
| Container lifecycle events | `docker events`: create, attach, start, die, destroy |
| Who is the container's parent? | `containerd-shim-runc-v2`; runc exits after starting it |
| Privilege check | `grep -E 'CapEff\|Seccomp' /proc/self/status` (privileged shows all capabilities, no seccomp) |
| Kubernetes to cgroup | `requests.cpu` to `cpu.weight`, `limits.cpu` to `cpu.max`, `limits.memory` to `memory.max` |

### Practice

::: try
**1. Interview task: cap a process at about 20 percent of one CPU.** In a throwaway privileged container (for example `docker run --rm -it --privileged --entrypoint sh IMAGE`, where IMAGE has a shell and `timeout`), create a cgroup that limits a busy loop to 20 percent of one CPU, run the loop for 3 seconds, and print how much CPU time it used and whether it was throttled.
:::

?? A solution to 1

```bash
cd /sys/fs/cgroup
mkdir init && echo $$ > init/cgroup.procs      # the root cgroup must hold no processes
echo +cpu > cgroup.subtree_control
mkdir job
echo "20000 100000" > job/cpu.max               # 20 ms of CPU per 100 ms period
sh -c 'echo $$ > /sys/fs/cgroup/job/cgroup.procs; timeout 3 sh -c "while :; do :; done"'
U=$(awk '/^usage_usec/{print $2}' job/cpu.stat)
echo "cpu used: $U us of 3000000 us"
awk -v u=$U 'BEGIN{printf "about %.0f percent of one CPU\n", u/30000}'
grep nr_throttled job/cpu.stat
# Output:
# cpu used: 619356 us of 3000000 us
# about 21 percent of one CPU
# nr_throttled 31
```

The kernel let the loop run 20 ms in each 100 ms period and paused it for the rest, so 3 seconds gave about 0.6 seconds of CPU time and 31 throttled periods. Mention in an interview that this is `limits.cpu` in Kubernetes, and that the weight (`cpu.weight`) would not have limited it on an idle machine.

::: try
**2. Which namespaces are shared?** Start `unshare --net sleep 5` in the background, then write a loop that compares the net, pid and uts namespaces of your shell and of that `sleep` process, and prints `shared` or `different` for each.
:::

?? A solution to 2

```bash
unshare --net sleep 5 & sleep 1
P=$(pgrep -n -x sleep)
for ns in net pid uts; do
  a=$(readlink /proc/self/ns/$ns); b=$(readlink /proc/$P/ns/$ns)
  [ "$a" = "$b" ] && echo "$ns: shared" || echo "$ns: different"
done
# Output:
# net: different
# pid: shared
# uts: shared
```

Only the network namespace was requested, so the other kinds still match the parent's. Two processes share a namespace exactly when the inode numbers in the links are equal.

::: try
**3. Interview scenario: a container dies with exit code 137.** Reproduce an out-of-memory kill with a 50 MiB limit using only a shell command that reads without end (`tail /dev/zero`), then show the two places that prove the cause. Explain what you would check next in Kubernetes.
:::

?? A solution to 3

```bash
docker run --name oomdemo --memory 50m --memory-swap 50m --entrypoint sh IMAGE -c 'tail /dev/zero'
echo "exit=$?"
docker inspect -f 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}' oomdemo
docker rm oomdemo
# Output:
# Killed
# exit=137
# OOMKilled=true ExitCode=137
```

Inside the container's cgroup, `memory.events` showed `max 36`, `oom 1` and `oom_kill 1`. Exit code 137 is 128 + 9 (`SIGKILL`), and `OOMKilled=true` is Docker reading the cgroup's OOM event. On Kubernetes you would run `kubectl describe pod`, read `Last State: Terminated, Reason: OOMKilled`, compare the container's memory limit with its real peak usage (including off-heap and native memory for JVMs and cached data), and raise the limit or cut usage. If the reason were `Evicted`, the node was short of memory instead, which points at the pod's requests.

::: try
**4. Predict the overlay.** The lower layer has files `x` (content `one`) and `y` (content `two`). Through the merged view you run `rm merged/x`, `echo reborn > merged/x` and `mkdir merged/d`. What does `ls merged` show, what does `cat merged/x` show, what is in the lower layer, and what is in the upper layer?
:::

?? A solution to 4

```bash
mkdir /o && mount -t tmpfs tmpfs /o && cd /o
mkdir lower upper work merged
echo one > lower/x; echo two > lower/y
mount -t overlay overlay -o lowerdir=lower,upperdir=upper,workdir=work merged
rm merged/x; echo reborn > merged/x
mkdir merged/d
ls merged; cat merged/x; cat lower/x; ls -l upper | tail -n +2 | awk '{print $1, $NF}'
# Output:
# d
# x
# y
# reborn
# one
# drwxr-xr-x d
# -rw-r--r-- x
```

The merged view shows `d`, `x`, `y`, and `x` contains `reborn`. The lower layer still has the original `x` with `one`, because lower layers are never modified. In the upper layer, deleting `x` made a whiteout, and creating `x` again replaced that whiteout with a normal file, so the upper layer holds `d` and the new `x`, and nothing for `y`, which was never touched.

### What comes next

You can now take a container apart: namespaces for the view, cgroups for the limits, overlayfs layers for the files, runc and containerd for the lifecycle, and the kubelet for turning pod settings into cgroup files. You also know when a VM, a microVM or gVisor is the safer boundary. The next section, **Windows, macOS and other operating systems**, looks at the operating systems you meet outside Linux servers: the Windows NT kernel and its services, PowerShell and WSL2 (which runs Linux inside a lightweight VM on Windows), macOS with its XNU kernel and Apple silicon (and why Linux containers on a Mac run in a VM, as you saw here), and the mobile and embedded systems Android and iOS.
