Object.assign(FIGS, {
osdata_pagecache:{ t:"The page cache sits between your program and the disk", cap:"Every read and write goes through free RAM. A hit is served at memory speed; a miss reads from disk and keeps a copy, with read-ahead for sequential access. Writes are copied into the cache and flushed later.", svg:S("osdata1", 290, "A program reads and writes through the page cache in RAM, which reads from and flushes to the disk; Kafka and Parquet examples below",
  T(380, 24, "Every read() and write() goes through the cache", "b", "middle") +
  B(20, 90, 160, 64, "sp", ["Your program", "read() / write()"]) +
  B(270, 50, 220, 144, "fill", ["Page cache", "spare RAM, 4 KiB pages", "clean and dirty pages", "read-ahead on scans"]) +
  B(580, 90, 160, 64, "box", ["Disk or SSD", "slow but durable"]) +
  A("osdata1", "M180 112 L270 112", "acc") + T(225, 104, "hit", "sm", "middle") +
  A("osdata1", "M490 112 L580 112", "acc") + T(535, 104, "miss", "sm", "middle") +
  A("osdata1", "M580 138 L490 138", "dash") + T(535, 160, "fsync", "sm", "middle") +
  A("osdata1", "M270 138 L180 138", "dash") + T(225, 160, "copy", "sm", "middle") +
  B(20, 226, 350, 48, "okf", ["Kafka: a consumer that keeps up", "reads from the cache (sendfile)"]) +
  B(390, 226, 350, 48, "st", ["Parquet: read only the column", "chunks and row groups you need"])) },

osdata_execmem:{ t:"What counts against an executor's container limit", cap:"The cgroup limit covers the whole process, not only the Java heap. Spark asks for heap plus memoryOverhead; everything outside the heap has to fit in the overhead, or the kernel OOM-kills the container (exit 137).", svg:S("osdata2", 300, "A container memory limit of 9011 MiB split into an 8192 MiB heap and an 819 MiB overhead holding metaspace, thread stacks, direct buffers and Python workers",
  T(20, 26, "Container memory limit: 9011 MiB (8 GB executor, default overhead)", "b") +
  B(20, 40, 560, 90, "sp", ["Java heap (-Xmx): 8192 MiB", "objects, Spark storage and execution memory"]) +
  B(590, 40, 150, 90, "pr", ["memoryOverhead", "819 MiB"]) +
  B(590, 140, 150, 40, "box", ["metaspace"]) +
  B(590, 186, 150, 40, "box", ["thread stacks"]) +
  B(590, 232, 150, 40, "box", ["direct buffers"]) +
  B(430, 140, 150, 40, "box", ["code cache"]) +
  B(430, 186, 150, 40, "box", ["Python workers"]) +
  B(430, 232, 150, 40, "box", ["page cache charged"]) +
  B(20, 150, 370, 100, "fill", ["The kernel sees one process", "It cannot tell heap from the rest", "Over the limit and no reclaim: SIGKILL"]) +
  A("osdata2", "M390 200 L430 200", "dash")) },

osdata_numa:{ t:"NUMA: memory that is near one socket and far from the other", cap:"On a two-socket server each socket has its own memory. A local access is fast; a remote access crosses the link between the sockets, which is slower and shared. A process pinned to node 0 with its memory on node 0 avoids the link.", svg:S("osdata3", 280, "Two CPU sockets each with local memory, joined by an interconnect; a local access is short and a remote access crosses the link",
  B(40, 40, 260, 90, "sp", ["Socket 0 (NUMA node 0)", "CPUs 0-15"]) +
  B(460, 40, 260, 90, "sp", ["Socket 1 (NUMA node 1)", "CPUs 16-31"]) +
  B(40, 190, 260, 60, "fill", ["Memory bank 0", "local to node 0"]) +
  B(460, 190, 260, 60, "fill", ["Memory bank 1", "local to node 1"]) +
  A("osdata3", "M170 130 L170 190", "acc") + T(185, 165, "local: fast", "sm") +
  A("osdata3", "M300 85 L460 85", "kac") + A("osdata3", "M460 100 L300 100", "kac") +
  T(380, 76, "interconnect", "sm", "middle") +
  A("osdata3", "M260 130 L560 190", "dash") + T(430, 172, "remote: slower, shared link", "sm", "middle")) },

osdata_gpustack:{ t:"A GPU container borrows the host's driver", cap:"The kernel driver and the user-space driver libraries come from the host. The container toolkit injects the device nodes and libraries when the container starts; the image carries CUDA libraries and your framework.", svg:S("osdata4", 320, "Layers from the GPU hardware up through the host driver, the container toolkit and the container image holding CUDA libraries and the framework",
  B(20, 260, 720, 44, "box", ["GPU hardware", "device nodes /dev/nvidia0, /dev/nvidiactl"]) +
  B(20, 206, 720, 44, "sp", ["Host: NVIDIA kernel driver + user-space driver libraries", "install on the host, not in the image"]) +
  B(20, 152, 720, 44, "pr", ["NVIDIA Container Toolkit (runtime hook)", "docker run --gpus all"]) +
  B(20, 60, 720, 82, "st", ["Container image", "CUDA libraries, cuDNN, PyTorch or TensorFlow, your code", "must target a CUDA version the host driver supports"]) +
  T(20, 40, "Top: what you ship. Bottom: what the host must provide.", "b")) },
});
