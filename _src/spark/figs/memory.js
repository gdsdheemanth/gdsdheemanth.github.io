/* memory section diagrams */
Object.assign(FIGS, {
memory_container: { t: "Container, heap and unified memory (16 GB example)", cap: "The cluster manager sizes the container as heap plus overhead plus PySpark memory plus off-heap. Inside the heap, 300 MB is reserved, 60% of the rest is unified memory shared by execution and storage, and the remaining 40% is user memory.",
  svg: S("mc1", 300, "Executor container split into heap, overhead, PySpark and off-heap, and the heap split into reserved, user and unified memory",
    T(20, 20, "Container limit enforced by YARN or Kubernetes", "sm") +
    B(20, 30, 440, 50, "sp", ["JVM heap", "spark.executor.memory = 16 GB"]) +
    B(464, 30, 130, 50, "ka", ["Overhead", "max(384 MB, 10%)"]) +
    B(598, 30, 80, 50, "pr", ["PySpark", "memory"]) +
    B(682, 30, 58, 50, "box", ["Off-", "heap"]) +
    A("mc1", "M240 80 L240 118", "dash") +
    T(252, 104, "inside the heap", "sm") +
    B(20, 120, 78, 56, "fill", ["Reserved", "300 MB"]) +
    B(100, 120, 250, 56, "box", ["User memory", "40% of the rest, about 6.4 GB"]) +
    B(352, 120, 388, 56, "okf", ["Unified memory", "spark.memory.fraction 0.6, about 9.65 GB"]) +
    A("mc1", "M546 176 L446 214", "dash") + A("mc1", "M546 176 L644 214", "dash") +
    B(352, 216, 190, 50, "sp", ["Execution", "joins, sorts, shuffle"]) +
    B(546, 216, 194, 50, "st", ["Storage", "cache, broadcast blocks"]) +
    A("mc1", "M544 241 L548 241", "dash") +
    T(450, 286, "soft boundary: spark.memory.storageFraction 0.5", "sm", "middle") +
    T(20, 210, "Overhead holds thread stacks,", "sm") + T(20, 226, "metaspace, Netty and NIO buffers,", "sm") + T(20, 242, "and Python workers unless", "sm") + T(20, 258, "pyspark.memory is set.", "sm")
  ) },

memory_borrow: { t: "Borrowing between execution and storage", cap: "The unified pool has a soft boundary. Idle execution space is used for cache, but execution can evict cached blocks back down to the protected storage line. Storage can never evict execution memory, so a new block must wait or go to disk.",
  svg: S("mb1", 290, "Three states of the unified memory pool showing cache growth, eviction by execution and refusal of cache blocks",
    T(20, 30, "1. Cache grows into idle space", "b") +
    B(300, 12, 86, 30, "sp", ["exec 20%"], false) + B(386, 12, 344, 30, "st", ["cache 80%"], false) +
    T(20, 102, "2. A big shuffle starts", "b") +
    B(300, 84, 215, 30, "sp", ["execution grows to 50%"], false) + B(515, 84, 215, 30, "st", ["cached blocks 50%"], false) +
    T(530, 70, "evicted", "sm") +
    T(20, 174, "3. Cache wants more", "b") +
    B(300, 156, 344, 30, "sp", ["exec 80%"], false) + B(644, 156, 86, 30, "st", ["cache 20%"], false) +
    A("mb1", "M515 46 L515 80", "dash") +
    T(20, 126, "execution evicts blocks above the line", "sm") +
    T(20, 198, "storage cannot evict execution:", "sm") + T(20, 214, "a new block waits or goes to disk", "sm") +
    B(513, 4, 3, 190, "pr", [], false) +
    T(300, 244, "Purple line = storageFraction x unified memory (0.5). Cached", "sm") +
    T(300, 260, "blocks below it are safe; blocks above it can be evicted.", "sm")
  ) },

memory_spill: { t: "How a task spills", cap: "A sorter or hash aggregate asks the execution pool for more memory before it grows. If the grant is too small, it writes its current contents to local disk as a sorted run, frees the memory and carries on. At the end the runs are merged. Spill (Memory) counts the bytes held before each spill, Spill (Disk) what was written.",
  svg: S("ms1", 250, "Spill loop of a task: acquire memory, spill sorted run to disk, merge at the end",
    B(20, 40, 130, 50, "box", ["Input rows", "one task"]) +
    A("ms1", "M150 65 L180 65") +
    B(182, 40, 170, 50, "sp", ["In-memory buffer", "pages, hash map"]) +
    A("ms1", "M352 65 L392 65") +
    B(394, 30, 160, 70, "pr", ["Ask the pool", "need more memory?", "granted in full?"]) +
    A("ms1", "M474 30 L474 14 L267 14 L267 38", "dash") +
    T(480, 12, "yes: keep going", "sm") +
    A("ms1", "M554 65 L592 65") +
    T(560, 56, "no", "sm") +
    B(594, 40, 146, 50, "ka", ["Spill sorted run", "to local disk"]) +
    A("ms1", "M667 90 L667 132") +
    B(594, 134, 146, 50, "okf", ["Memory freed", "run N written"]) +
    A("ms1", "M594 159 L267 159 L267 92", "dash") + T(400, 152, "loop: continue", "sm") +
    A("ms1", "M85 90 L85 138") + T(95, 120, "end of input", "sm") +
    B(20, 140, 230, 60, "fill", ["Merge spill runs", "and memory in one pass"]) +
    T(20, 228, "UI: Spill (Memory) = size in memory before each spill, Spill (Disk) = bytes written, compressed.", "sm")
  ) },
});
