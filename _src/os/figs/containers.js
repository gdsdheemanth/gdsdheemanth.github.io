Object.assign(FIGS, {
containers_namespaces:{ t:"One kernel, several views", cap:"A container is an ordinary process whose namespace links point to new instances instead of the host's. Each namespace changes one thing the process can see. The kernel is shared.", svg:S("containers1", 300, "A host process and a containerised process share one kernel but see different pid, mount, network and hostname views",
  '<rect class="fill" x="20" y="20" width="330" height="200" rx="8"/>' + T(185, 42, "Host view", "b", "middle") +
  '<rect class="sp" x="410" y="20" width="330" height="200" rx="8"/>' + T(575, 42, "Container view", "b", "middle") +
  B(40, 62, 290, 34, "box", ["pid: every process on the machine"]) +
  B(40, 104, 290, 34, "box", ["net: host interfaces and ports"]) +
  B(40, 148, 290, 34, "box", ["mnt: the host's mount table"]) +
  B(430, 62, 290, 34, "st", ["pid: own tree, our process is PID 1"]) +
  B(430, 104, 290, 34, "st", ["net: own lo and veth, own ports"]) +
  B(430, 148, 290, 34, "st", ["mnt: image root, own /proc"]) +
  A("containers1", "M330 77 L430 77", "dash") + A("containers1", "M330 121 L430 121", "dash") + A("containers1", "M330 165 L430 165", "dash") +
  T(380, 72, "unshare", "sm", "middle") +
  T(40, 206, "also: uts (hostname), ipc, user (uids), cgroup, time", "sm") +
  B(20, 240, 720, 44, "pr", ["One Linux kernel: same scheduler, same memory manager, same drivers"])) },

containers_cgroups:{ t:"A cgroup v2 tree and its control files", cap:"Limits are files. You create a directory, write numbers into control files, and move process IDs into cgroup.procs. The kernel enforces what the files say.", svg:S("containers2", 320, "A cgroup directory tree with memory, cpu and pids control files and a process attached",
  B(20, 20, 200, 44, "fill", ["/sys/fs/cgroup", "root cgroup"]) +
  B(20, 110, 200, 44, "fill", ["init/", "other processes"]) +
  B(20, 200, 200, 44, "sp", ["mini/", "our container"]) +
  A("containers2", "M120 64 L120 110") + A("containers2", "M70 64 L70 200") +
  B(300, 80, 220, 34, "box", ["memory.max = 67108864"]) +
  B(300, 124, 220, 34, "box", ["cpu.max = 50000 100000"]) +
  B(300, 168, 220, 34, "box", ["pids.max = 20"]) +
  B(300, 212, 220, 34, "st", ["cgroup.procs = 4711"]) +
  A("containers2", "M220 222 L300 100", "dash") + A("containers2", "M220 222 L300 141", "dash") + A("containers2", "M220 222 L300 185", "dash") + A("containers2", "M220 222 L300 229", "dash") +
  B(570, 80, 170, 60, "pr", ["over the limit:", "OOM kill"]) +
  B(570, 150, 170, 60, "ka", ["over the quota:", "throttled"]) +
  B(570, 220, 170, 60, "ka", ["fork past max:", "EAGAIN"]) +
  A("containers2", "M520 97 L570 110") + A("containers2", "M520 141 L570 180") + A("containers2", "M520 185 L570 250")) },

containers_overlay:{ t:"Image layers stacked by overlayfs", cap:"Read-only image layers sit below one writable layer. Reads fall through to the first layer that has the file. Writes copy the file up. Deletes leave a whiteout.", svg:S("containers3", 330, "An overlay mount merges a writable upper layer over read-only lower layers into one merged view",
  B(20, 20, 300, 44, "okf", ["Container layer (upperdir, writable)", "changed a.txt, new c.txt, whiteout b.txt"]) +
  B(20, 76, 300, 44, "fill", ["Image layer 2 (lowerdir, read-only)"]) +
  B(20, 132, 300, 44, "fill", ["Image layer 1 (lowerdir, read-only)"]) +
  B(20, 188, 300, 44, "fill", ["Base layer (lowerdir, read-only)"]) +
  B(440, 76, 300, 100, "sp", ["merged view: what the container sees", "a.txt (new content), c.txt", "b.txt is hidden"]) +
  A("containers3", "M320 42 L440 110") + A("containers3", "M320 98 L440 124") + A("containers3", "M320 154 L440 140") +
  T(380, 260, "many containers can share the same lower layers", "sm", "middle") +
  B(20, 276, 720, 40, "pr", ["Layers are tar archives identified by a sha256 digest, so identical layers are stored once"])) },

containers_dockerchain:{ t:"What docker run sets in motion", cap:"The CLI talks to the daemon, which asks containerd to create a container. A shim keeps it alive and runc does the kernel work, then exits. The workload ends up as a child of the shim.", svg:S("containers4", 250, "Chain from docker CLI through dockerd, containerd, a shim and runc to the container process",
  B(10, 20, 110, 50, "fill", ["docker CLI", "REST call"]) +
  B(150, 20, 110, 50, "fill", ["dockerd", "images, net"]) +
  B(290, 20, 110, 50, "sp", ["containerd", "lifecycle"]) +
  B(430, 20, 150, 50, "sp", ["containerd-shim", "-runc-v2"]) +
  B(610, 20, 140, 50, "st", ["runc", "clone, mounts"]) +
  A("containers4", "M120 45 L150 45") + A("containers4", "M260 45 L290 45") + A("containers4", "M400 45 L430 45") + A("containers4", "M580 45 L610 45") +
  B(430, 130, 150, 50, "okf", ["your process", "PID 1 inside"]) +
  A("containers4", "M505 70 L505 130") + A("containers4", "M680 70 L580 150", "dash") +
  T(690, 120, "exec, then exit", "sm", "middle") +
  T(20, 150, "daemon restarts do not kill containers:", "sm") + T(20, 168, "the shim holds stdio and exit status", "sm") +
  B(20, 195, 720, 40, "pr", ["runc reads an OCI bundle: config.json plus the root filesystem directory"])) },

containers_k8smap:{ t:"Kubernetes resource settings become cgroup files", cap:"The kubelet passes requests and limits to the runtime, which writes them into the container's cgroup. Limits are enforced by the kernel. Requests steer scheduling and relative CPU share.", svg:S("containers5", 300, "Mapping of pod CPU and memory requests and limits to cpu.weight, cpu.max and memory.max",
  B(20, 30, 200, 44, "fill", ["requests.cpu"]) + B(20, 90, 200, 44, "fill", ["limits.cpu"]) +
  B(20, 150, 200, 44, "fill", ["limits.memory"]) + B(20, 210, 200, 44, "fill", ["requests.memory"]) +
  B(300, 30, 200, 44, "box", ["cpu.weight"]) + B(300, 90, 200, 44, "box", ["cpu.max"]) +
  B(300, 150, 200, 44, "box", ["memory.max"]) + B(300, 210, 200, 44, "box", ["scheduler and eviction only"]) +
  A("containers5", "M220 52 L300 52") + A("containers5", "M220 112 L300 112") + A("containers5", "M220 172 L300 172") + A("containers5", "M220 232 L300 232", "dash") +
  B(560, 30, 180, 44, "ka", ["share under contention"]) + B(560, 90, 180, 44, "ka", ["throttled at quota"]) +
  B(560, 150, 180, 44, "pr", ["OOMKilled, exit 137"]) +
  A("containers5", "M500 52 L560 52") + A("containers5", "M500 112 L560 112") + A("containers5", "M500 172 L560 172")) },
});
