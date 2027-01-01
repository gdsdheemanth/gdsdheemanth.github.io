This section is for the data engineer who has run Spark, Kafka, Airflow or a database in production and has been surprised by the machine underneath: an executor "killed for no reason", a broker that is fast until the disk cache is cold, a job that says "Too many open files", a training box that is slower than the laptop. It assumes the earlier sections, above all memory (`mem`), file systems (`fs`), I/O (`io`), performance (`perf`) and containers (`containers`). Here we put those ideas to work on the tools you use every day, and we point back to the earlier section whenever a detail was covered there in depth.

**What you will be able to do afterwards**

- Explain why Parquet scans and Kafka consumers are fast when the data is in the page cache, measure the cache with real tools, and say what "cold" and "warm" mean in a benchmark.
- Work out why a JVM (a Spark executor, a Kafka broker) is killed by the kernel at a size far below its heap setting, using container memory limits, off-heap memory and the cgroup files.
- Give a checklist of host settings for Kafka, Spark and databases (file descriptors, `vm.max_map_count`, swappiness, dirty-page settings, transparent huge pages) and the reason behind each line.
- Diagnose the three classic data-platform incidents: an executor that is OOMKilled, a shuffle that crawls, and a broker with a full disk (including the "deleted file still holds space" case).
- Read NUMA and CPU layout, choose between local SSD and network disks, explain what a GPU container needs from the host, and run scheduled jobs as a service account with safe secrets and logging.

**The big picture.** A data system is a program that asks the operating system for four things: **memory** (most of it is really the *page cache*, the kernel's copy of file data), **file descriptors** (every file, socket and pipe), **disk and network bandwidth**, and **CPU time**. Containers and cluster managers do not change this; they put *limits* around those four things (cgroups) and then kill whoever crosses a limit. Almost every production surprise in data engineering is one of three things: the kernel is using memory in a way the application does not count (cache, off-heap, thread stacks), a limit is lower than the application assumes (a descriptor limit of 1024, a container limit smaller than the host), or two workloads fight over the same resource. If you can name the resource, you can find the file under `/proc` or `/sys` that shows it.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every demonstration in this section was run for real. The Mac ran the C and Python programs. The Docker VM (a real Ubuntu 24.04 machine with kernel 6.8, reached with `colima ssh`) ran the Linux checks, and short-lived containers from the small `kindest/node` image (Debian) ran the cgroup demos with `docker run --rm`. Kafka, Spark, Postgres and GPUs were not available, so anything that needs them is shown as text and labelled **not run**, or modelled by a small program of our own. The container image is written as `a1ed56cfb0e7` (its local id); use any small Linux image you have.

## Data systems on the OS

Spark, Kafka and the databases you use look like applications, but most of their speed and most of their failures come from the kernel underneath. This group takes four useful views in turn: the page cache (why reads are fast), the JVM and its container limits (why processes die), the host settings every data machine should have (and why), and a playbook for the incidents that result.

The common thread is that the operating system does work *for* the application without being asked: it caches files, reads ahead, delays writes, and enforces limits. When you understand those defaults you stop treating tuning as a list of magic numbers.

[[fig:osdata_pagecache]]

### Page cache and columnar files: why Parquet and Kafka reads are fast

::: plain
Think of a busy chef with a small counter beside the stove and a big pantry down the hall. Fetching from the pantry is slow, so the chef keeps whatever was used recently on the counter, and when a recipe obviously needs the next ten ingredients from the same shelf, grabs all ten in one trip. The **page cache** is that counter: free memory that the kernel fills with pieces of files you have touched, and **read-ahead** is the grab-ten-at-once habit. A **columnar** file such as Parquet is a pantry organised so that a recipe needing only the flour never has to walk past the spices.
:::

**What the page cache is.** When a program calls `read()` on a file, the kernel does not hand over bytes straight from the disk. It first looks in the **page cache**: a pool of memory, split into pages (4 KiB on most Linux machines, 16 KiB on Apple silicon Macs), that holds file contents. If the page is there (a **hit**) the kernel copies it to your buffer at memory speed. If not (a **miss**) the kernel reads it from the disk, keeps a copy in the cache, and then copies it to you. `write()` works in the other direction: the kernel copies your bytes into cache pages, marks them **dirty**, and returns at once; background threads write them to disk later (topic 3 covers when). You met this in the `mem` and `fs` sections; here we use it.

The cache is not a fixed size. It uses whatever memory the programs are not using and gives it back when they need it. That is why `free` looks alarming to newcomers:

```bash
free -m          # on Linux
```

On the Ubuntu VM it printed (these are the VM's numbers, nothing personal):

```text
               total        used        free      shared  buff/cache   available
Mem:            5911         403        4859           1         805        5507
Swap:              0           0           0
```

`buff/cache` is the page cache (plus some kernel buffers). **`available`**, not `free`, tells you how much memory a new program could get without swapping, because cached pages are cheap to drop. A server showing "free: 200 MB" with a 40 GB cache is healthy.

**Measuring it for real.** The program below, `pagecache.py`, creates a 256 MiB file (`python3 pagecache.py make`), then evicts the file's pages from the cache, reads it sequentially, reads it again, and does the same with 20,000 random 4 KiB reads. It asks the kernel how much of the file is cached with `mincore()`, the system call that reports which pages of a mapping are resident. Eviction uses `posix_fadvise(DONTNEED)`, which drops *clean* pages of one file and needs no root.

```python
import ctypes, mmap, os, random, sys, time

PATH, SIZE, PAGE = "/tmp/osdata_pc.bin", 256 << 20, mmap.PAGESIZE
libc = ctypes.CDLL("libc.so.6", use_errno=True)
libc.mmap.restype = ctypes.c_void_p
libc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int,
                      ctypes.c_int, ctypes.c_int, ctypes.c_long]
libc.munmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
libc.mincore.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p]

def cached_mib(path):
    """How much of the file sits in the page cache (mincore on a mapping)."""
    fd = os.open(path, os.O_RDONLY)
    size = os.fstat(fd).st_size
    addr = libc.mmap(None, size, 1, 1, fd, 0)        # PROT_READ, MAP_SHARED
    vec = (ctypes.c_ubyte * (size // PAGE))()
    libc.mincore(ctypes.c_void_p(addr), size, vec)
    libc.munmap(ctypes.c_void_p(addr), size)
    os.close(fd)
    return sum(b & 1 for b in vec) * PAGE / (1 << 20)

def evict(path):                                      # drop this file's clean pages
    fd = os.open(path, os.O_RDONLY)
    os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
    os.close(fd)

def sequential(path):
    t = time.perf_counter()
    with open(path, "rb", buffering=0) as f:
        while f.read(1 << 20):
            pass
    return time.perf_counter() - t

def random_4k(path, count=20000):
    fd = os.open(path, os.O_RDONLY)
    rnd = random.Random(1)
    offs = [rnd.randrange(SIZE // 4096) * 4096 for _ in range(count)]
    t = time.perf_counter()
    for o in offs:
        os.pread(fd, 4096, o)
    os.close(fd)
    return time.perf_counter() - t

if sys.argv[1] == "make":
    with open(PATH, "wb") as f:
        block = os.urandom(1 << 20)
        for _ in range(SIZE >> 20):
            f.write(block)
        f.flush(); os.fsync(f.fileno())
else:
    evict(PATH)
    print(f"after eviction : {cached_mib(PATH):6.1f} MiB of {SIZE >> 20} cached")
    t = sequential(PATH)
    print(f"cold sequential: {t:.3f} s, cached now {cached_mib(PATH):.1f} MiB")
    print(f"warm sequential: {sequential(PATH):.3f} s")
    evict(PATH)
    t = random_4k(PATH)
    print(f"cold random 4K : {t:.3f} s ({20000 / t:,.0f} reads/s), cached now {cached_mib(PATH):.1f} MiB")
    t = random_4k(PATH)
    print(f"warm random 4K : {t:.3f} s ({20000 / t:,.0f} reads/s)")
```

I ran it on the Ubuntu VM (kernel 6.8, Python 3.12), first with `make`, then with `run`, piping the file in with `colima ssh -- python3 - run < pagecache.py`, and deleted the file afterwards. One run gave:

```text
after eviction :    0.0 MiB of 256 cached
cold sequential: 0.040 s, cached now 256.0 MiB
warm sequential: 0.018 s
cold random 4K : 0.546 s (36,628 reads/s), cached now 70.3 MiB
warm random 4K : 0.010 s (2,065,700 reads/s)
```

Read it carefully. After the cold sequential read the **whole file** is cached: the kernel noticed the sequential pattern and **read ahead**, fetching big chunks before the program asked. The cold random run cached only 70 MiB, about what 20,000 pages of 4 KiB need, so there was no useful read-ahead and every miss cost a separate request. The warm random run is about 50 times faster than the cold one. One honest caveat: this VM's "disk" is backed by a file on the Mac, which has its own cache, so "cold" here never touched physical flash. On a real disk or a network volume the gap is far larger. Your numbers will differ; the *shape* will not.

**Why this explains Kafka.** A Kafka broker does not keep messages in a heap cache. It appends to log files and lets the page cache hold them. The Kafka design documentation makes exactly this argument: the OS will use all free memory for caching, so a separate in-process cache would store everything twice and make garbage collection worse. A consumer that keeps up reads data the broker wrote seconds ago, which is still in the cache, and the broker sends it to the socket with the `sendfile` system call without copying it through user space. A consumer that starts from an old offset (a replay, a new consumer group) reads cold data, forces disk reads, *and evicts the hot data other consumers need*. That is why one backfill job can slow every other consumer of the same broker.

**Why this explains Parquet.** A row-oriented file stores each row's fields together; a **columnar** file stores each column's values together (Parquet further splits the file into *row groups*, and each row group into one *column chunk* per column, with a footer that lists where they are). A query for one column needs to read only that column's bytes. The toy below makes the effect visible without Spark. It writes 2 million rows of 8 integer columns twice, once row by row and once column by column (128 MB each), memory-maps the file, and sums one column. The number of **page faults** during the scan is the number of pages the scan touched.

```python
import array, mmap, os, resource, sys, time

ROWS, COLS = 2_000_000, 8               # 8 int64 columns: 128 MB of data either way
PATH = sys.argv[2]

def make(layout):
    with open(PATH, "wb") as f:
        if layout == "row":             # r0c0 r0c1 ... r0c7 r1c0 ...
            for start in range(0, ROWS, 100_000):
                a = array.array("q", [(r * COLS + c) % 1000
                                      for r in range(start, start + 100_000) for c in range(COLS)])
                a.tofile(f)
        else:                           # all of c0, then all of c1, ...
            for c in range(COLS):
                for start in range(0, ROWS, 500_000):
                    array.array("q", [(r * COLS + c) % 1000
                                      for r in range(start, start + 500_000)]).tofile(f)

def sum_column(layout, col):
    with open(PATH, "rb") as f:
        m = mmap.mmap(f.fileno(), 0, prot=mmap.PROT_READ)
    v = memoryview(m).cast("q")
    faults = resource.getrusage(resource.RUSAGE_SELF).ru_minflt
    t = time.perf_counter()
    if layout == "row":
        total = sum(v[col::COLS])                       # every 8th value
    else:
        total = sum(v[col * ROWS:(col + 1) * ROWS])     # one contiguous stripe
    dt = time.perf_counter() - t
    faults = resource.getrusage(resource.RUSAGE_SELF).ru_minflt - faults
    print(f"{layout:6} layout: sum={total} in {dt:.3f} s, page faults while scanning: {faults:,}")

if sys.argv[1] in ("row", "col"):
    mode = sys.argv[3]
    make(sys.argv[1]) if mode == "make" else sum_column(sys.argv[1], 3)
```

Run it as `python3 colrow.py row row.bin make`, `python3 colrow.py col col.bin make`, then `python3 colrow.py row row.bin run` and the same for `col`. On my Mac (page size 16 KiB):

```text
row    layout: sum=998000000 in 0.015 s, page faults while scanning: 7,813
col    layout: sum=998000000 in 0.010 s, page faults while scanning: 978
```

Same answer, but the row layout touched all 7,813 pages of the file and the column layout only 978, about one eighth, because it needed one column out of eight. On a cold cache that is the difference between reading 128 MB and reading 16 MB from disk. Parquet adds compression and per-column statistics on top, so the saving is usually larger.

> **Pitfall:** Benchmarking a warm cache and believing it. The first run of a query reads from disk; the second reads from memory. Report both, and on Linux evict deliberately (as above, or `echo 3 > /proc/sys/vm/drop_caches` as root on a test machine, **not run here**) rather than hoping.

> **Tip:** `vmtouch` and `fincore` (from `util-linux`) show how much of a file is cached without writing code. Neither was installed on the VM, so I used `mincore()` directly. The idea is the same.

::: deeper
**Read-ahead in detail.** Linux keeps a read-ahead window per open file. It starts small, grows while reads look sequential, and shrinks when they look random. The per-disk ceiling is in `/sys/block/<disk>/queue/read_ahead_kb`; on the VM it was 128 (KiB) on every disk I read. A program can hint with `posix_fadvise(fd, 0, 0, POSIX_FADV_SEQUENTIAL)` (bigger window) or `POSIX_FADV_RANDOM` (read-ahead off), and with `madvise` for mapped files. Big scans on network disks often gain from a larger window; random lookups (an index) lose from it.

**Dirty pages and why a write "returns early".** `write()` copies into the cache and returns. I measured it on the VM: writing 200 MiB returned in about 0.03 s, `/proc/meminfo` then showed `Dirty: 199 MiB`, and `fsync()` took about 0.05 s and brought it to 2 MiB. Until the flusher threads or an `fsync` push the data out, a power cut loses it. Kafka relies on *replication*, not on fsync per message, for durability; a database relies on its write-ahead log and `fsync`. Topic 3 covers the settings.

**The cache and cgroups.** Inside a container the page cache is charged to the container's cgroup. I ran `dd` to write 200 MB inside a container limited to 64 MB (`--memory=64m`); it succeeded, `memory.current` sat at 65,982,464 bytes against a limit of 67,108,864, `memory.stat` showed `file 62652416` (cache) and `anon 266240`, and `memory.events` showed `max 561` but `oom_kill 0`. So cache **fills** a cgroup up to its limit, and the kernel reclaims it rather than killing anything. This is why `memory.current` near the limit is normal for a Kafka broker in Kubernetes, and why a dashboard that alerts on it causes false alarms. Watch `oom_kill` and the *working set* instead.

**Other ways around the cache.** `O_DIRECT` bypasses it (Linux; needs aligned buffers) and is used by some databases that manage their own cache. `mmap` maps cache pages straight into your address space (topic 3 has a demonstration). On macOS there is a unified buffer cache with the same idea, and you cannot evict it without `purge` and root (**not run** here).

**Version note.** I checked kernel.org on 2 January 2027: mainline was 7.4 and the newest long-term series listed was 6.18. The page-cache behaviour above is the same across current kernels; only tuning details and defaults move between versions.

> **Interview:** "Why is Kafka fast even though it writes to disk?" Because it only does sequential appends and sequential reads, which the OS read-ahead and write-behind handle well, it keeps recent data in the OS page cache instead of a JVM cache, and it serves consumers from the cache to the socket with `sendfile` (zero-copy). Durability comes from replication across brokers rather than an `fsync` per message. The weak spot is cold reads, which hit the disk and can evict hot data.

> **Interview:** "A Spark job reads the same Parquet twice and the second run is 5 times faster. Why?" The first run read files from storage and left them in the page cache (and, for cloud storage, maybe in a local cache); the second run hit memory. Column pruning also matters: Parquet lets the reader fetch only the needed columns and row groups. Fair comparisons evict the cache or use fresh data.
:::

::: check
?? What does `available` in `free` mean, and why is it better than `free`?
It estimates how much memory a new process could use without swapping, counting page cache that can be dropped. `free` counts only completely unused pages, which Linux deliberately keeps small because unused memory is wasted.

?? Why did the cold sequential read cache the whole file while the cold random reads did not?
Sequential reads trigger read-ahead, so the kernel fetches big ranges before they are requested. Random reads give it no pattern, so it fetches only the pages asked for.

?? Why is a Parquet scan of one column cheaper than a CSV scan, apart from compression?
The column's values are stored together, so the reader touches only those pages (and can skip row groups by statistics). A row format puts every field of a row side by side, so all pages must be read.
:::

::: resources
- Docs: [Apache Kafka design: filesystem and zero-copy](https://kafka.apache.org/42/design/design/) · the official argument for relying on the page cache and `sendfile`
- Docs: [Apache Parquet file format](https://parquet.apache.org/docs/file-format/) · row groups, column chunks and the footer
- Docs: [man7.org: mincore(2)](https://man7.org/linux/man-pages/man2/mincore.2.html) · the call used above to ask which pages are resident
- Article: [Linux Page Cache Hit Ratio](https://www.brendangregg.com/blog/2014-12-31/linux-page-cache-hit-ratio.html) · Brendan Gregg on measuring the cache
- Video: [System Design: Why is Kafka fast? (ByteByteGo)](https://www.youtube.com/watch?v=UNUz1-msbOM) · sequential I/O, page cache and zero copy in a few minutes
- Video: [Optimizing Apache Kafka's Internals with Its Original Co-Creator Jun Rao](https://www.youtube.com/watch?v=hB_bBLsnJKo) · a Kafka co-creator on how the log and the OS cooperate
- Video: [An introduction to Apache Parquet (Learn Data with Mark)](https://www.youtube.com/watch?v=KLFadWdomyI) · row groups and columns, visually
:::

### The JVM on Linux: heap, off-heap memory, garbage collection and container limits

::: plain
Imagine renting a storage unit with a strict 10 cubic metre limit and stuffing it with boxes. You were told the heavy furniture (your heap) takes 8 cubic metres, so you think you are safe. But you also brought the packing materials, the trolley, a folding chair for each helper and a few coats on hangers, and the landlord counts all of it. The moment the total passes 10, the landlord clears the unit. The **JVM** (the Java Virtual Machine, which runs Spark, Kafka and most of the Hadoop family) is that renter: the heap is only part of what it uses, and the container limit counts everything.
:::

**What counts against a limit.** A Linux process's memory is not just the Java heap. A JVM process uses, at least:

| Part | What it is | Controlled by |
|---|---|---|
| **Heap** | Java objects; the garbage collector manages it | `-Xmx`, `-Xms`, or a percentage of RAM |
| **Metaspace** | Class metadata | `-XX:MaxMetaspaceSize` (unlimited by default) |
| **Thread stacks** | One per thread; default 1024 KB on Linux x64 and 2048 KB on Linux aarch64 (Oracle's `java` man page, Java 21) | `-Xss`, and the number of threads |
| **Code cache** | JIT-compiled machine code, up to 240 MB by default with tiered compilation | `-XX:ReservedCodeCacheSize` |
| **Direct buffers** | `ByteBuffer.allocateDirect`, used by Netty, Kafka and Parquet readers | `-XX:MaxDirectMemorySize` |
| **Native memory** | GC bookkeeping, JNI libraries, `mmap`ed files, allocator arenas | hard to limit |
| **Other processes** | A Python worker next to a PySpark executor | Spark settings |

The kernel sees one process with one resident size. It does not know which bytes are "heap". The **cgroup** memory limit for the container covers all of them plus the page cache charged to it. When the total crosses the limit and nothing can be reclaimed, the kernel's **OOM killer** kills a process in that cgroup and the container shows exit code 137 (128 + signal 9) with the reason `OOMKilled`.

**Seeing a limit from inside a container.** The next block runs in a container with `--memory=64m --memory-swap=64m --cpus=0.5`. The host is the Ubuntu VM with about 6 GB of memory and 4 CPUs.

```bash
docker run --rm --pull=never --memory=64m --memory-swap=64m --cpus=0.5 \
  --entrypoint sh a1ed56cfb0e7 -c 'head -1 /proc/meminfo; free -m | head -2; nproc;
  cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.swap.max /sys/fs/cgroup/cpu.max'
```

```text
MemTotal:        6053352 kB
               total        used        free      shared  buff/cache   available
Mem:            5911         391        4080           0        1606        5520
4
67108864
0
50000 100000
```

`/proc/meminfo`, `free` and `nproc` all report the **host**: 6 GB and 4 CPUs. Only the cgroup files show the real limits: `memory.max` is 67,108,864 bytes (64 MiB), `memory.swap.max` is 0, and `cpu.max` is `50000 100000`, meaning 50 ms of CPU time in every 100 ms period, half a CPU. A program that sizes itself from `/proc/meminfo` or `nproc` (an old JVM, many C libraries, Python's `os.cpu_count()`) believes it has the whole machine. Modern JVMs read the cgroup files instead: container support is on by default, and `-XX:-UseContainerSupport` turns it off (Oracle's `java` man page). Then the **default maximum heap is 25% of the container's memory** (`-XX:MaxRAMPercentage`, documented default 25), which surprises people who expect "use everything".

**Crossing the limit.** The demo below uses a shell command that holds 150 MB in a variable inside a 64 MB container. I started it without `--rm` so that I could inspect the result, then removed the container.

```bash
docker run --name osdata-oom --memory=64m --memory-swap=64m --entrypoint sh a1ed56cfb0e7 \
  -c 'x=$(head -c 150000000 /dev/zero | tr "\0" a); echo survived'; echo "exit=$?"
docker inspect osdata-oom --format 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}'
docker rm osdata-oom
```

```text
exit=137
OOMKilled=true ExitCode=137
osdata-oom
```

The last line is `docker rm` printing the name. I then ran the same allocation inside a subshell and read the cgroup's own counters afterwards:

```bash
docker run --rm --pull=never --memory=64m --memory-swap=64m --entrypoint sh a1ed56cfb0e7 \
  -c '(x=$(head -c 150000000 /dev/zero | tr "\0" a)); echo "child exit=$?"; cat /sys/fs/cgroup/memory.events'
```

```text
Killed
child exit=137
low 0
high 0
max 220
oom 11
oom_kill 1
oom_group_kill 0
```

`max 220` says the cgroup hit its limit 220 times (each time the kernel tried to reclaim first), and `oom_kill 1` says one process died. That file, `memory.events`, is the fastest way to tell "OOM killed" from "the app crashed".

**The Spark executor budget.** On YARN and Kubernetes, Spark asks for a container of size `spark.executor.memory` (the heap) **plus** `spark.executor.memoryOverhead`. The Spark 4.3.0 configuration page documents the default overhead as `executorMemory * 0.10`, with a minimum of 384 MiB, for JVM jobs (0.40 for non-JVM jobs such as PySpark on Kubernetes), and says it covers things like "VM overheads, interned strings, other native overheads", plus PySpark memory when that is not set separately. A small calculation (`budget.py`) shows the arithmetic:

```python
executor_memory_mib = 8 * 1024                 # --executor-memory 8g
overhead_factor, min_overhead_mib = 0.10, 384  # Spark defaults (docs, Spark 4.3.0)
overhead = max(int(overhead_factor * executor_memory_mib), min_overhead_mib)
container = executor_memory_mib + overhead
print(f"heap (-Xmx)         : {executor_memory_mib} MiB")
print(f"memoryOverhead      : {overhead} MiB")
print(f"container limit     : {container} MiB  (= {container / 1024:.2f} GiB)")
small = 2 * 1024
print(f"2g executor overhead: {max(int(overhead_factor * small), min_overhead_mib)} MiB (the 384 MiB floor wins)")
```

```text
heap (-Xmx)         : 8192 MiB
memoryOverhead      : 819 MiB
container limit     : 9011 MiB  (= 8.80 GiB)
2g executor overhead: 384 MiB (the 384 MiB floor wins)
```

This is my own model of the documented rule, not Spark's code. An 8 GB executor gets a container of about 8.8 GB. If the executor uses more than 819 MiB outside the heap (many threads, big Netty buffers, PySpark workers, off-heap shuffle), the node's kernel or the kubelet kills it, and the driver logs "Container killed by YARN for exceeding memory limits" or, on Kubernetes, `OOMKilled`. The fix is to raise `spark.executor.memoryOverhead` (or set `spark.executor.pyspark.memory`), not to raise the heap, which makes the problem worse.

[[fig:osdata_execmem]]

> **Pitfall:** Setting the container limit equal to `-Xmx`. The JVM then has nowhere to put metaspace, stacks and direct buffers, and the pod is OOMKilled while the Java heap shows plenty of room. Leave 10 to 25% above the heap, more for big thread counts or direct buffers.

> **Tip:** Make the JVM size itself: `-XX:MaxRAMPercentage=70` with a container limit, instead of a fixed `-Xmx` that silently stops matching after someone changes the pod size. Turn on `-XX:+HeapDumpOnOutOfMemoryError` for Java-level OOMs, and use `-XX:NativeMemoryTracking=summary` with `jcmd <pid> VM.native_memory` to see off-heap use (both flags are in Oracle's man page). I had no JDK on this Mac or in the VM, so the Java commands are **not run** here.

::: deeper
**Garbage collection and the OS.** The collector decides how much of the heap stays resident. G1 (the default for server-class machines in recent JDKs) reserves the whole `-Xmx` as virtual address space but commits pages as needed; `-XX:+AlwaysPreTouch` touches every heap page at start (documented in the man page), which makes the process large immediately but avoids page faults later. A container that is sized to the *average* heap will be killed at the *peak*. Parallel GC uses threads in proportion to the CPUs the JVM sees, so a JVM that thinks it has 64 CPUs inside a 2-CPU limit creates too many GC threads; `-XX:ActiveProcessorCount` overrides the count (documented).

**CPU limits are throttling, not a count.** `cpu.max 50000 100000` lets the cgroup run for 50 ms per 100 ms period in total. A 16-thread JVM on a half-CPU quota burns its 50 ms in a few milliseconds of wall time and then **sits frozen** until the period ends: that appears as latency spikes and GC pauses that look longer than they are. The `cpu.stat` file counts `nr_throttled`. In Kubernetes, a CPU *request* affects scheduling and shares, a CPU *limit* causes throttling; many teams set requests only for latency-sensitive services.

**A cpuset is different from a quota.** `nproc` inside the quota container above printed 4. With `--cpuset-cpus=0,1` it printed 2 (see topic 5), because a cpuset restricts which CPUs the process may run on and `nproc` reads that. A quota does not change the CPU count, so software must read `cpu.max` itself.

**Swap.** With `--memory-swap` equal to `--memory`, as above, the container cannot swap. Kubernetes has historically run with swap off, and newer versions added an opt-in; check your cluster's version and settings.

**Huge pages.** Flags such as `-XX:+UseTransparentHugePages` can lower TLB misses on big heaps but can also cause latency stalls. Measure before you change.

> **Interview:** "A Spark executor with 8 GB heap is OOMKilled on Kubernetes although GC logs show the heap is half empty. Why?" The kernel limit covers the whole process, not just the heap: off-heap buffers, metaspace, thread stacks, PySpark workers and page cache charged to the cgroup. The container limit is heap plus `memoryOverhead` (10% or 384 MiB by default), so raise the overhead or cut native use, and confirm with `memory.events` and the pod's last state `OOMKilled`, exit code 137.

> **Interview:** "Why does `free` inside a container show the host's memory?" `/proc/meminfo` is not limited by the memory cgroup; only the cgroup files (`memory.max`, `memory.current`) show the limit, as the demo above printed. Tools such as `lxcfs` present fake files, and container-aware runtimes read the cgroup directly.
:::

::: check
?? Name four kinds of memory a JVM uses besides the heap.
Metaspace (class metadata), thread stacks, the JIT code cache, direct/off-heap buffers, and native library and allocator memory. Any of them counts against the container limit.

?? The container's exit code is 137 and `docker inspect` says `OOMKilled=true`. What happened?
The process tried to use more memory than `memory.max` allowed and reclaim could not help, so the kernel OOM killer sent SIGKILL (137 = 128 + 9). `memory.events` in the cgroup shows `oom_kill` incremented.

?? Why can a JVM start too many GC threads in a container?
It may read the host CPU count rather than the quota. Modern JVMs read `cpu.max`, but older ones or disabled container support do not; `-XX:ActiveProcessorCount` sets it by hand.
:::

::: resources
- Docs: [The java command (Java 21)](https://docs.oracle.com/en/java/javase/21/docs/specs/man/java.html) · `MaxRAMPercentage`, `-Xss`, code cache, direct memory, native memory tracking
- Docs: [Spark configuration](https://spark.apache.org/docs/latest/configuration.html) · `memoryOverhead`, `memoryOverheadFactor`, off-heap settings
- Docs: [Spark on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · executor pods, CPU requests and limits, overhead factor
- Docs: [Linux kernel: cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) · `memory.max`, `memory.events`, `cpu.max`, `cpu.stat`
- Video: [Apache Spark Memory Management (Afaque Ahmad)](https://www.youtube.com/watch?v=sXL1qgrPysg) · heap regions, overhead and where executors die
- Video: [Kubernetes Requests and Limits: CPU, Memory, QoS and OOMKilled explained](https://www.youtube.com/watch?v=1nAsxJSsfkw) · exit 137 and throttling in Kubernetes
- Article: [Kubernetes: assign memory resources to containers](https://kubernetes.io/docs/tasks/configure-pod-container/assign-memory-resource/) · a worked example that ends in OOMKilled
:::

### Tuning hosts for Kafka, Spark and databases: file descriptors, swappiness and dirty ratios

::: plain
Think of a restaurant kitchen's rules: how many order tickets can be pinned on the rail at once, whether the chef may start cleaning while orders are pending, and how many dishes may pile up before the cooks must stop and wash. The defaults suit a small café. A busy restaurant needs bigger numbers and a reason for each. Host tuning for data systems is choosing those few numbers: how many files a process may hold open, when the kernel starts and stops flushing dirty data, and how eager it is to swap.
:::

**File descriptors.** A **file descriptor** (fd) is the small integer a process uses to refer to an open file, socket or pipe. Each process has a limit, `RLIMIT_NOFILE`, with a *soft* value (enforced) and a *hard* value (the ceiling the process may raise its soft limit to). Hitting the limit produces the error `Too many open files` (errno 24, `EMFILE`). Here is that error on the Mac, reproduced by lowering the soft limit in the process itself (`fds.py`):

```python
import os, resource

soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
print("soft limit:", soft, " hard limit:", hard)
resource.setrlimit(resource.RLIMIT_NOFILE, (64, hard))      # lower the soft limit for this demo
opened = []
try:
    while True:
        opened.append(os.open("/dev/null", os.O_RDONLY))
except OSError as e:
    print(f"failed after {len(opened)} opens: [Errno {e.errno}] {e.strerror}")
for fd in opened:
    os.close(fd)
```

```text
soft limit: 1048576  hard limit: 9223372036854775807
failed after 61 opens: [Errno 24] Too many open files
```

It failed after 61, not 64, because stdin, stdout and stderr already use three descriptors. (The first line is what my shell happened to give this process; macOS defaults are usually far lower.) On Linux you read the real limits from `/proc`:

```bash
grep "Max open files" /proc/self/limits
cat /proc/sys/fs/file-nr        # allocated, unused, system-wide maximum
```

Inside the throwaway container the soft limit was 1024 and the hard limit 524288; on the Ubuntu VM the soft limit was 1024 and the hard limit 1048576. **1024 is the classic default**, and it is far too low for a broker: the Kafka documentation says a broker needs at least `partitions × (partition size / segment size)` descriptors for log segments plus one per connection, and recommends **at least 100000** as a starting point; Confluent's deployment guide says the same and warns that many distributions ship with 1,024. Spark shuffle services, Elasticsearch, Postgres with many connections and HDFS datanodes have the same story.

**Where to set it.** The right place depends on how the process starts. For a systemd service put `LimitNOFILE=` in the unit (or a drop-in); `/etc/security/limits.conf` applies to login sessions through PAM, not to services started by systemd. For a container, `docker run --ulimit nofile=100000:100000`, or the runtime's defaults in Kubernetes. Verify on the **running** process, never on your shell: `cat /proc/<pid>/limits`.

```text
# /etc/systemd/system/kafka.service.d/limits.conf   (example text, not run)
[Service]
LimitNOFILE=100000
```

**`vm.max_map_count` and memory-mapped files.** Memory-mapped files use *map areas*, not descriptors. `mmap()` asks the kernel to place a file's pages in your address space, so you read the file like an array and page faults pull pages from the page cache. This small C program (`mm.c`) maps the 128 MB test file from the columnar demo and counts page faults as it touches pages:

```c
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <unistd.h>

static long faults(void) {
    struct rusage ru;
    getrusage(RUSAGE_SELF, &ru);
    return ru.ru_minflt + ru.ru_majflt;
}

int main(int argc, char **argv) {
    int fd = open(argv[1], O_RDONLY);
    if (fd < 0) { perror("open"); return 1; }
    struct stat st;
    fstat(fd, &st);
    long page = sysconf(_SC_PAGESIZE);

    long f0 = faults();
    unsigned char *p = mmap(NULL, st.st_size, PROT_READ, MAP_SHARED, fd, 0);
    if (p == MAP_FAILED) { perror("mmap"); return 1; }
    printf("file %lld bytes, page size %ld, mapped at once\n", (long long)st.st_size, page);
    printf("faults after mmap()            : %ld\n", faults() - f0);

    long sum = 0;
    for (off_t i = 0; i < st.st_size / 10; i += page) sum += p[i];      /* touch the first 10 percent */
    printf("faults after touching 10%%      : %ld\n", faults() - f0);

    for (off_t i = 0; i < st.st_size; i += page) sum += p[i];           /* touch everything */
    printf("faults after touching all      : %ld (pages in file: %lld)\n",
           faults() - f0, (long long)((st.st_size + page - 1) / page));
    printf("checksum %ld\n", sum);
    munmap(p, st.st_size);
    close(fd);
    return 0;
}
```

Compiled with `clang -Wall -o mm mm.c` (no warnings) and run as `./mm col.bin` on the Mac:

```text
file 128000000 bytes, page size 16384, mapped at once
faults after mmap()            : 0
faults after touching 10%      : 782
faults after touching all      : 7813 (pages in file: 7813)
checksum 1069232
```

Mapping 128 MB cost no faults at all; pages are brought in **on first touch**, 782 for the first tenth and all 7,813 at the end. That is **demand paging** (covered in the `mem` section). Each separate mapping is one *map area* in the kernel, visible as one line in `/proc/<pid>/maps` on Linux (`mmap`, `mprotect` and shared libraries all add lines). A Kafka log segment has an index and a time-index file, both memory-mapped, so each segment needs 2 map areas. The Kafka docs give the arithmetic: 50,000 partitions mean about 100,000 map areas, which overflows a 65,535 default and ends in `OutOfMemoryError: Map failed`. The kernel documentation gives the default as 65530. I tested the limit on the Ubuntu VM with a Python program (`maps.py`) that keeps mapping single pages with alternating protections, so that neighbouring mappings cannot merge:

```python
import mmap

def map_count():
    with open("/proc/self/maps") as f:
        return sum(1 for _ in f)

print("vm.max_map_count =", open("/proc/sys/vm/max_map_count").read().strip())
print("maps at start    =", map_count())
keep = []
try:
    while True:
        # alternate the protection so that neighbouring mappings cannot merge into one
        prot = mmap.PROT_READ if len(keep) % 2 else mmap.PROT_READ | mmap.PROT_WRITE
        keep.append(mmap.mmap(-1, 4096, prot=prot))
except OSError as e:
    print(f"mmap #{len(keep) + 1} failed: [Errno {e.errno}] {e.strerror}")
print("maps at failure  =", map_count())
```

```text
vm.max_map_count = 1048576
maps at start    = 38
mmap #1048442 failed: [Errno 12] Cannot allocate memory
maps at failure  = 1048577
```

It fails at about a million mappings, the limit this Ubuntu release sets (1,048,576, far higher than the kernel's own default of 65530). The error is `ENOMEM` even though memory is plentiful, which is why "Map failed" confuses people. The Confluent guide uses 262144 as its example for `vm.max_map_count`; size yours from the number of `.index` files.

**Dirty pages.** When applications write, the kernel collects dirty pages and flushes them in the background. Two thresholds, both as a **percentage of available memory** (free plus reclaimable pages, not total RAM, per the kernel docs), govern it: `vm.dirty_background_ratio` (background flushing starts) and `vm.dirty_ratio` (writers themselves are forced to write and **block**). `vm.dirty_expire_centisecs` says how old data gets before it must be written, and `vm.dirty_writeback_centisecs` how often the flusher wakes. On the VM I read:

| Setting | Value on the Ubuntu VM |
|---|---|
| `vm.swappiness` | 60 |
| `vm.dirty_background_ratio` | 10 |
| `vm.dirty_ratio` | 20 |
| `vm.dirty_expire_centisecs` | 3000 (30 s) |
| `vm.dirty_writeback_centisecs` | 500 (5 s) |
| `/sys/kernel/mm/transparent_hugepage/enabled` | `always [madvise] never` (madvise selected) |

These are **percentages**, so on a 256 GB broker a dirty ratio of 20 lets tens of gigabytes of unwritten data pile up, and when it finally flushes the disk is saturated and every writer stalls for seconds. That is the classic "periodic write latency spike". The kernel offers `vm.dirty_bytes` and `vm.dirty_background_bytes` as absolute alternatives (setting one zeroes its counterpart; I read both bytes settings as 0 on the VM). For big-memory hosts with fast disks, set the *bytes* versions to a few hundred MB so flushing is steady.

**Swappiness** says how eagerly the kernel swaps process memory instead of dropping page cache. The kernel documentation calls it the relative I/O cost of swap versus filesystem paging, default 60, range 0 to 200, and says an optimal value depends on the workload. For latency-sensitive data services many operators lower it (often to 1) or disable swap; I could not find that recommendation in Kafka's own documentation, so treat it as team practice, not a rule.

**A checklist with reasons** (a suggested configuration, **not run**; the values are starting points to measure against, not universal answers):

```bash
# /etc/sysctl.d/90-data.conf
vm.max_map_count = 262144          # Kafka: two map areas per log segment (Confluent's example value)
vm.swappiness = 1                  # keep anonymous memory resident; do not swap the JVM heap out
vm.dirty_background_bytes = 268435456   # 256 MiB: start flushing early and steadily
vm.dirty_bytes = 1073741824             # 1 GiB: hard ceiling before writers block

# systemd unit:  LimitNOFILE=100000   (Kafka docs: at least 100000)
# THP: leave at madvise/never if your database documents stalls (check its docs)
# filesystem: separate data disks from logs and OS; noatime avoids a write on each read
```

> **Pitfall:** Changing `/etc/security/limits.conf` and restarting the service: nothing happens, because systemd services do not read it. Change the unit file, run `systemctl daemon-reload`, restart, and check `/proc/<pid>/limits`.

> **Tip:** Make every tuning change one at a time, with a number that proves it helped (p99 latency, throughput, `Dirty` in `/proc/meminfo`). A sysctl file full of values copied from a blog is a debugging trap for the next engineer.

::: deeper
**Descriptor accounting.** There are three layers: the per-process soft and hard limits, `fs.nr_open` (the maximum a process may set; about a billion on the VM and in the container), and `fs.file-max` (the system-wide total; the VM showed the largest possible value, and `file-nr` showed 768 allocated). A leak shows up as a steadily growing `ls /proc/<pid>/fd | wc -l`. Sockets in `CLOSE_WAIT` (the peer closed, your code did not) are the usual culprit for a connection-handling service.

**`mmap` and descriptors.** The Kafka documentation notes a subtle point: a mapping adds a reference to the file that is not removed by `close()` on the descriptor; it lasts until the mapping goes away. So closing a file does not always release it.

**Why dirty thresholds use available memory.** The kernel computes the thresholds from free plus reclaimable memory, so the effective ceiling moves as the cache grows and shrinks. That is another reason to prefer the `_bytes` forms on big hosts.

**Database-specific notes disagree, so read the product's page.** The Postgres documentation on kernel resources warns that, because of memory overcommit, the kernel might terminate a server process (even the postmaster) when memory runs out, and describes `max_files_per_process` for limiting descriptor use. The Redis administration guide says the opposite about swap: it advises keeping swap enabled (sized like RAM) so that a memory spike does not crash Redis or bring the OOM killer, and it asks for `vm.overcommit_memory = 1` and for transparent huge pages to be disabled. So "swappiness 1 and no THP" is a Kafka-and-JVM habit, not a universal law. Defaults and advice change between versions, so check the page for the version you run.

> **Interview:** "Our broker throws `Too many open files`. What do you check?" `cat /proc/<pid>/limits` for the process's real soft limit, count `ls /proc/<pid>/fd`, and separate log-segment files from sockets. Raise `LimitNOFILE` in the service unit to 100000 or more (the Kafka guidance), restart, and look for a connection leak if the count still climbs.

> **Interview:** "What causes periodic write stalls on a busy broker or database host?" Large amounts of dirty page cache flushed at once, when the dirty ratio is a percentage of a very large memory. Use `vm.dirty_background_bytes` and `vm.dirty_bytes` to cap dirty data so flushing is continuous; confirm with `Dirty` and `Writeback` in `/proc/meminfo`.
:::

::: check
?? Why does raising `/etc/security/limits.conf` not fix a service's descriptor limit under systemd?
That file is applied by PAM to login sessions. A systemd service reads `LimitNOFILE=` from its unit; check the running process with `/proc/<pid>/limits`.

?? Why does `vm.dirty_ratio = 20` behave badly on a 256 GB server?
It is a percentage of available memory, so tens of gigabytes of dirty data can accumulate before writers are forced to flush, which saturates the disk and stalls writes. Use the absolute `_bytes` settings.

?? Why can `mmap` fail with `ENOMEM` on a machine with free memory?
Because the process hit `vm.max_map_count`, the limit on the number of mapped regions, not on memory size.
:::

::: resources
- Docs: [Kafka operations: hardware and OS](https://kafka.apache.org/42/operations/hardware-and-os/) · descriptor and `max_map_count` arithmetic from the Kafka project
- Docs: [Confluent: deploying Kafka (file descriptors and mmap)](https://docs.confluent.io/platform/current/kafka/deployment.html) · 100,000 descriptors and the `max_map_count` procedure
- Docs: [Linux kernel: /proc/sys/vm](https://docs.kernel.org/admin-guide/sysctl/vm.html) · dirty ratios, swappiness and `max_map_count`, defined
- Docs: [systemd.exec: resource limits](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) · `LimitNOFILE` and friends
- Article: [Arch Wiki: sysctl](https://wiki.archlinux.org/title/Sysctl) · how to set and persist kernel parameters
- Video: [File Descriptors: the table of integers behind *nix file I/O (Jacob Sorber)](https://www.youtube.com/watch?v=QRZUqmf0PR4) · what a descriptor is, in C
- Video: [How to Map Files into Memory in C (Jacob Sorber)](https://www.youtube.com/watch?v=m7E9piHcfr4) · `mmap` of a file, step by step
:::

### Troubleshooting playbook: OOMKilled executors, slow shuffles and disk-full brokers

::: plain
When a car will not start, a good mechanic does not guess. They run a fixed sequence: is there fuel, is there a spark, is the battery flat? A playbook is that sequence written down for your platform. For data systems the fixed sequence is the same four resources from the start of this section: memory, descriptors, disk and CPU. You look at each in turn and ask the kernel what it thinks.
:::

**The method.** Use the tools from the performance section (`perf`) in a fixed order so that you do not chase a red herring. Brendan Gregg's **USE method** asks, for each resource, for **U**tilisation, **S**aturation and **E**rrors. For a slow data job the quick checklist is: CPU (`top`, `vmstat 1`), memory (`free -m`, `vmstat` `si/so`, `dmesg`), disk (`iostat -x 1`), network (`ss -s`), and then the application's own logs. Here are the three common incidents.

**Incident 1: the executor is OOMKilled.** Symptoms: a Spark stage fails with "Container killed by YARN for exceeding memory limits" or a pod's last state shows `OOMKilled`, exit code 137. Steps:

1. Confirm it is the kernel, not the application. In Kubernetes, `kubectl describe pod` (**not run** here) shows `Last State: Terminated, Reason: OOMKilled`. On a node, `dmesg -T | grep -i "killed process"` or `journalctl -k` shows the kernel message with the process and its memory (**not run**: reading the kernel log needs privileges I did not use). In a cgroup, `memory.events` shows `oom_kill` (topic 2 printed it).
2. Decide which memory grew: heap or something else. A Java `OutOfMemoryError` in the logs means the *heap* filled (GC, partitions too big, `collect()`), so the fix is less data per task or more heap. No Java error plus a kill means *native* memory exceeded the container: raise `memoryOverhead`, cut thread counts, check PySpark workers, shrink direct buffers.
3. Compare the budget with the limit: heap + overhead + off-heap equals the container size (topic 2), and all of it must fit under the node's free memory.

**Incident 2: the shuffle is slow.** A shuffle writes map output to **local disk**, then every reducer fetches its slices over the network. Look at the host, not just the Spark UI: `iostat -x 1` for disk utilisation and `await`, `vmstat 1` for `wa` (time waiting for I/O) and swapping, `ss -s` for connections, and `cat /proc/pressure/io` for pressure stall information. Common OS-level causes: shuffle directories on a slow or shared network disk rather than local SSD, a disk that is saturated by another job, too few cores because of a CPU quota, and memory so tight that the page cache cannot hold the shuffle files (so reads go to disk). Remember the cache topic: shuffle files are written then read soon after, which is precisely what a warm page cache accelerates. (These monitoring commands belong to the `perf` section; none was run against a real Spark shuffle here.)

**Incident 3: the broker's disk is full.** Kafka stops or crashes when its data directory fills. The first command is `df -h`; the second is `df -i` (inodes), because both can fill. The confusing case is when `df` says the disk is full but `du` cannot find the space: a deleted file that a process still holds open. I reproduced it in a container with a tiny 8 MB tmpfs (`--tmpfs /data:size=8m`), passing this script to `sh -c`:

```bash
df -h /data | tail -1
dd if=/dev/zero of=/data/log.1 bs=1M count=6 2>/dev/null
sh -c 'exec 3</data/log.1; exec sleep 30' &
holder=$!
sleep 1
rm /data/log.1
echo "--- after rm (a process still has it open)"
df -h /data | tail -1
du -sh /data
ls -l /proc/$holder/fd | grep data
dd if=/dev/zero of=/data/new bs=1M count=6 2>&1 | head -1
rm -f /data/new
kill $holder; sleep 1
echo "--- after the holder exits"
df -h /data | tail -1
```

```text
tmpfs           8.0M     0  8.0M   0% /data
--- after rm (a process still has it open)
tmpfs           8.0M  6.0M  2.0M  75% /data
0	/data
lr-x------ 1 root root 64 Jan  1 19:26 3 -> /data/log.1 (deleted)
dd: error writing '/data/new': No space left on device
--- after the holder exits
tmpfs           8.0M     0  8.0M   0% /data
```

After `rm`, `df` still counts 6.0M used while `du` sees 0: the name is gone but the file exists until the last descriptor closes, and `/proc/<pid>/fd` shows it as `(deleted)`. The new write fails with `No space left on device`. (The time stamp in the `ls` line is the container's clock.) On a real host, find the holder with `lsof +L1` (**not run**: no `lsof` in the image) or by scanning `/proc/*/fd`. Fix it by restarting or signalling the holding process (a logging daemon that needs `SIGHUP` to reopen files, or the broker itself), not by deleting more files.

The second way `df` misleads is **inodes**. I created a tmpfs with a deliberately small inode table (`--tmpfs /data:size=8m,nr_inodes=50`) and filled it with tiny files until creation failed:

```text
created 49 files
tmpfs           8.0M  196K  7.9M   3% /data
tmpfs              50    50     0  100% /data
sh: 1: cannot create /data/more: No space left on device
```

The first `df` line is `df -h` (3% of space used) and the second is `df -i` (100% of inodes). The error text is the same `No space left on device` although there is plenty of space. Millions of tiny files (Spark output with too many partitions, a small-files problem on local disk) can cause it.

**A decision table to keep** (a plan, not output):

| Symptom | First look | Likely cause | Fix |
|---|---|---|---|
| Exit 137, no Java OOM | `memory.events`, `dmesg` | Total process memory over the limit | More overhead, fewer threads, less native use |
| Java `OutOfMemoryError: Java heap space` | GC log, task sizes | Heap too small for the data per task | Smaller partitions, more heap |
| `OutOfMemoryError: Map failed` | `vm.max_map_count` | Too many mapped files | Raise the sysctl |
| `Too many open files` | `/proc/<pid>/limits`, `ls /proc/<pid>/fd` | Low limit or descriptor leak | `LimitNOFILE`, fix the leak |
| `df` full, `du` small | `/proc/*/fd` with `(deleted)` | Deleted file still open | Restart the holder |
| `No space left` with free space | `df -i` | Inodes exhausted | Remove many small files, change layout |
| Shuffle slow, `wa` high | `iostat -x`, `/proc/pressure/io` | Slow or contended disk | Local SSD, spread directories |

> **Pitfall:** Restarting before looking. A restart clears the evidence (the OOM message, the open-file table, the page-cache state). Capture `dmesg`, `/proc/<pid>/limits`, `/proc/<pid>/status` and `memory.events` first; it takes a minute.

> **Tip:** Write the playbook into the runbook with the exact commands for *your* platform, so the person on call at 3 a.m. does not have to remember `lsof +L1`.

::: deeper
**Reading the kernel's OOM message.** `dmesg` prints the process that was killed, its `total-vm`, `anon-rss` and `file-rss`, and for a cgroup OOM the name of the memory cgroup. Compare `anon-rss` to your heap: a big gap is native memory. The kernel chooses a victim by `oom_score`, which can be biased with `oom_score_adj` (Kubernetes uses it to protect critical pods). In cgroup v2, `memory.oom.group` can make the kernel kill the whole group together.

**Pressure stall information.** `/proc/pressure/memory`, `/proc/pressure/io` and `/proc/pressure/cpu` report the share of time tasks were stalled waiting for that resource (Linux 4.20 and later, with PSI enabled). They are a better "is the machine overloaded?" signal than the load average. I did not capture them here, as the VM is idle.

**Spark-specific signals.** Spill to disk in the Spark UI means memory pressure inside the executor, not in the kernel. Skewed tasks (one task far longer than the rest) are a data problem, not an OS one, and no sysctl will fix them. Separate the layers before you tune.

**Kubernetes eviction versus OOM kill.** A pod may be *evicted* by the kubelet when the node is short of memory or disk (you see `Evicted`), which is different from the kernel killing a container that went over its own limit (`OOMKilled`). The pod's status tells you which.

> **Interview:** "`df` says 100% but `du` shows only half. Why?" Either a deleted file is still held open (space is freed only when the last descriptor closes; find it with `lsof +L1` or `/proc/*/fd`), or files are hidden under a mount point, or the file system is out of inodes (`df -i`). Restart the holder, not the disk.

> **Interview:** "Walk me through an OOMKilled executor." Confirm OOMKilled and exit 137 from the orchestrator and `dmesg`, check whether the Java heap or native memory grew, compare heap + overhead with the container limit, raise the overhead or reduce concurrency, and re-run with a memory metric that includes RSS, not just heap.
:::

::: check
?? `df -h` reports 100% but `du -sh` is small. Name two causes.
A deleted file still held open by a process, and inode exhaustion (`df -i`) or files hidden under a mount point. The first is found via `/proc/<pid>/fd` or `lsof +L1`.

?? How do you tell a Java heap OOM from a container OOM kill?
A heap OOM logs `java.lang.OutOfMemoryError` and the JVM may survive or exit. A container OOM kill is SIGKILL from the kernel (exit 137), with no Java exception, and appears in `dmesg` and the cgroup's `memory.events` as `oom_kill`.

?? What is the USE method?
For every resource, check Utilisation, Saturation and Errors, before guessing at causes.
:::

::: resources
- Docs: [Brendan Gregg: the USE method (Linux checklist)](https://www.brendangregg.com/USEmethod/use-linux.html) · a resource-by-resource checklist with the commands
- Article: [Linux Performance Analysis in 60,000 Milliseconds (Netflix)](https://netflixtechblog.com/linux-performance-analysis-in-60-000-milliseconds-accc10403c55) · ten commands to run first
- Docs: [Linux kernel: pressure stall information](https://docs.kernel.org/accounting/psi.html) · the `/proc/pressure` files
- Docs: [Kubernetes: determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) · reading a pod's termination state
- Video: [Linux Performance Analysis in 60 seconds (Brendan Gregg)](https://www.youtube.com/watch?v=ZdVpKx6Wmc8) · the short version of the method
- Video: [Linux PSI: Diagnose CPU, Memory and I/O Pressure](https://www.youtube.com/watch?v=mEWDtExZtQg) · reading the pressure files
- Video: [Best practice for running Airflow at scale (Astronomer)](https://www.youtube.com/watch?v=b6yS9ONdd5o) · an orchestrator view of the same resource problems
:::

## Machines for AI and pipelines

The first group treated the machine as one flat pool of memory and CPU. Real servers are not flat. Memory hangs off particular CPU sockets, disks are either inside the box or across a network, and accelerators such as GPUs bring their own memory, driver and container rules. Choosing and running these machines well is mostly about knowing which of those facts can bite you.

The last topic returns to the unglamorous core of data engineering: scheduled jobs. Airflow, dbt and cron-style runners all boil down to "start a program as some user, at some time, with some secrets, and keep its logs". Done carelessly that is where credentials leak and jobs silently overlap.

[[fig:osdata_numa]]

### NUMA, CPU pinning and choosing instance types

::: plain
Picture a large office where the desks are split into two wings, each with its own filing cabinet. An employee fetching a file from their own wing's cabinet takes seconds; fetching from the other wing's cabinet means a walk down a long corridor, and if many people walk at once the corridor jams. **NUMA** (non-uniform memory access) is that office: each CPU socket has its own nearby memory, reaching the other socket's memory works but is slower. **Pinning** is telling a worker "stay in your wing", and choosing an instance type is choosing how big and how crowded the office is.
:::

**What NUMA is.** A large server has two or more CPU **sockets**. Each socket has memory attached directly to it. Any CPU can read any memory, but a *local* access is faster than a *remote* access that crosses the link between sockets, and that link has limited bandwidth. Linux groups each socket's CPUs and memory into a **NUMA node**. By default the kernel allocates a page on the node of the CPU that first touches it (**first touch**) and the scheduler tries to keep a thread near its memory, but a thread that later migrates to the other socket pays the remote price for everything it allocated earlier.

You can see the layout with `lscpu`, `numactl --hardware` (from the `numactl` package, **not run**: it was not installed on the VM) and `/sys/devices/system/node`. I ran `lscpu` and a few `/sys` reads on the Ubuntu VM:

```text
Architecture:                            aarch64
CPU(s):                                  4
Thread(s) per core:                      1
Core(s) per cluster:                     4
NUMA node(s):                            1
NUMA node0 CPU(s):                       0-3
```

and `cat /sys/devices/system/node/node0/distance` printed `10`. The VM has **one** NUMA node, so there is nothing to tune here; the number 10 is the kernel's relative cost of accessing node 0 from node 0 (on a two-socket host you would see a second, larger number for the other node, which I cannot show because I have no such machine). The Mac is no better for this demonstration: Apple silicon has one pool of memory (its CPUs differ in speed, 4 performance plus 4 efficiency cores here, but not in memory distance). On a cloud instance with two sockets, or a big bare-metal box, `lscpu` will list `NUMA node(s): 2`.

**Why memory access is not uniform even on one socket.** Even without NUMA, memory is slow compared with the CPU, and the hardware hides it with a hierarchy of caches. The C program below (`lat.c`) measures the cost of one memory access as the working set grows: **sequential** access (the hardware prefetcher predicts it) against a **random pointer chase** where each load depends on the previous, so the CPU can do nothing while it waits.

```c
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <time.h>

volatile size_t sink;          /* stops the compiler deleting the loops */

static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec + t.tv_nsec * 1e-9;
}

int main(void) {
    printf("%10s %14s %16s\n", "size", "sequential", "random chase");
    for (size_t kb = 32; kb <= 256 * 1024; kb *= 8) {
        size_t n = kb * 1024 / sizeof(size_t);
        size_t *a = malloc(n * sizeof(size_t));
        /* random cycle through all slots (Sattolo's shuffle) */
        for (size_t i = 0; i < n; i++) a[i] = i;
        srand(1);
        for (size_t i = n - 1; i > 0; i--) {
            size_t j = ((size_t)rand() * 32768 + rand()) % i;
            size_t t = a[i]; a[i] = a[j]; a[j] = t;
        }
        size_t steps = 20000000, p = 0;
        double t0 = now();
        for (size_t s = 0; s < steps; s++) p = a[p];              /* each load depends on the last */
        double chase = (now() - t0) / steps * 1e9;

        for (size_t i = 0; i < n; i++) a[i] = i + 1;
        sink = p;
        t0 = now();
        size_t sum = 0;
        for (size_t s = 0, i = 0; s < steps; s++, i = (i + 1 == n) ? 0 : i + 1) sum += a[i];
        double seq = (now() - t0) / steps * 1e9;
        sink = sum;
        printf("%7zu KB %11.2f ns %13.2f ns\n", kb, seq, chase);
        free(a);
    }
    return 0;
}
```

Compiled with `clang -O2 -Wall -o lat lat.c` (no warnings) and run on the Mac:

```text
      size     sequential     random chase
     32 KB        0.94 ns          1.26 ns
    256 KB        0.94 ns          3.84 ns
   2048 KB        0.94 ns          5.84 ns
  16384 KB        0.95 ns         10.86 ns
 131072 KB        0.95 ns         94.60 ns
```

Sequential access stays near 1 ns however large the array is; a dependent random access grows from about 1 ns (fits in the small cache) to about 95 ns once the data is far larger than any cache and every load goes to main memory. That factor of almost 100 is the reason column stores scan sequentially, why hash joins and random lookups hurt on big tables, and why the memory-latency gap matters before NUMA adds more. On a two-socket machine a *remote* memory access adds a further cost on top of the local figure; I cannot measure that here, and real numbers depend on the hardware.

**Pinning CPUs.** To keep a process on chosen CPUs you use a **CPU affinity** mask (`taskset`, `sched_setaffinity`) or, for containers, a **cpuset**. I ran both in short-lived containers:

```bash
docker run --rm --pull=never --cpuset-cpus=0,1 --entrypoint sh a1ed56cfb0e7 \
  -c 'grep Cpus_allowed_list /proc/self/status; nproc; taskset -cp $$; cat /sys/fs/cgroup/cpuset.cpus.effective'
```

```text
Cpus_allowed_list:	0-1
2
pid 1's current affinity list: 0,1
0-1
```

The same check without the flag printed `0-3` and `4`, and `taskset -c 2 sh -c "taskset -cp \$\$"` inside it printed `pid 10's current affinity list: 2`. So a cpuset really changes what the process sees, and `nproc` reports 2. A **quota** is different. I gave a container half a CPU and made it burn CPU for 3 seconds:

```bash
docker run --rm --pull=never --cpus=0.5 --entrypoint sh a1ed56cfb0e7 \
  -c 'timeout 3 yes > /dev/null; grep -E "^(usage_usec|nr_periods|nr_throttled|throttled_usec)" /sys/fs/cgroup/cpu.stat'
```

```text
usage_usec 1538209
nr_periods 30
nr_throttled 30
throttled_usec 1474311
```

In 3 seconds there were 30 periods of 100 ms, the process was **throttled in every one of them**, and it received about 1.54 s of CPU, half of the wall time. It was frozen for about 1.47 s in total. This is how a CPU limit behaves, and it is a common hidden cause of latency in containers (topic 2 explained it).

**Noisy neighbours.** On shared cloud hosts another tenant can use the memory bandwidth, cache or disk you share. Three signals help. **Steal time** (`st` in `vmstat`, the eighth number on the `cpu` line of `/proc/stat`) counts time a virtual CPU wanted to run but the hypervisor ran something else: my VM showed `st` 0. **Pressure stall information** (`/proc/pressure/cpu`, `memory`, `io`) shows how long tasks waited; my idle VM showed `avg10=0.00` everywhere. And **throttling** counters in `cpu.stat` show your own quota. A rising steal or pressure number with no change in your workload means the problem is outside your box.

**Choosing instance types** is a set of trade-offs, not a brand list. Ask four questions:

| Question | Why it matters | Typical choice |
|---|---|---|
| Is the job memory-bound, CPU-bound or disk-bound? | Buy the scarce resource, not the average | Spark shuffle-heavy: memory plus local disk; streaming: balanced |
| How much memory per core? | JVM heaps, caches and the page cache all need room | "Memory-optimised" families for Spark, Kafka with large cache |
| Local SSD or network disk? | Local is faster and cheaper per IOPS but **disappears** when the instance stops or fails | Local for shuffle, cache and temp; network volumes or object storage for anything you must keep |
| How many sockets and what bandwidth? | Big instances are NUMA; the network and disk limits grow with size | Several medium nodes often beat one huge NUMA node for JVM services |

Local instance storage is **ephemeral**: the AWS documentation says an instance store volume exists only during the lifetime of its instance, survives a reboot, but does not survive a stop, hibernate or terminate (other clouds have similar rules under other names; read yours). So Kafka data on local disks needs replication, and Spark shuffle data there is fine because it can be recomputed. Network disks (EBS-style volumes) survive the instance but have throughput and IOPS limits per volume *and* per instance, which are easy to hit with a busy broker. A common split is network volumes sized for throughput for brokers, local NVMe for Spark shuffle and caches, and object storage for durable data.

> **Pitfall:** Setting `spark.executor.cores` or a thread pool from the host's CPU count inside a container. With a quota (not a cpuset) the process sees all host CPUs, starts too many threads and is throttled. Read `cpu.max`, or set the count explicitly.

> **Tip:** On a multi-socket host, measure first with `numastat` and `numactl --hardware` (**not run**), then test one change at a time: pin to one node (`numactl --cpunodebind=0 --membind=0 ...`) or interleave memory (`--interleave=all`). Databases document their preference: MongoDB's production notes say to use an interleave policy on NUMA hardware.

::: deeper
**Memory policy and automatic balancing.** The kernel documentation on NUMA memory policy lists the modes (`MPOL_DEFAULT`, bind, interleave, preferred, local). Linux can also move pages to the node where they are used (automatic NUMA balancing, the `kernel.numa_balancing` sysctl), which helps some workloads and costs CPU time in others.

**JVMs and NUMA.** Oracle's `java` man page documents `-XX:+UseNUMA` as an optimisation for NUMA machines that is off by default and available only with the parallel collector (`-XX:+UseParallelGC`). A large-heap JVM on two sockets may get uneven memory placement otherwise. Test on your hardware; do not enable flags from a blog without measuring.

**Kubernetes.** The CPU manager's `static` policy gives Guaranteed pods with integer CPU requests exclusive CPUs, and the Topology Manager can align CPU, memory and device allocation to one NUMA node. Both are kubelet settings (see the Kubernetes documentation on CPU management policies and the Topology Manager); they matter for latency-sensitive and GPU workloads, and they are **not run** here.

**Hyper-threads.** Two hardware threads share one core's execution units. Pinning two busy threads to siblings of one core gives less than two cores of work. `lscpu` shows `Thread(s) per core`; the VM had 1.

**Bandwidth versus latency.** Streaming scans are limited by memory *bandwidth*; pointer-chasing workloads (hash tables, trees) by *latency*. Adding cores helps the first until bandwidth saturates, and does not help the second unless the data fits in cache.

> **Interview:** "What is NUMA and why should a data engineer care?" Big servers have memory attached to each CPU socket; remote access is slower and shares an inter-socket link. A large JVM or database that allocates on one node but runs on another suffers unpredictable latency. Mitigate by pinning process and memory to a node, interleaving memory for a single large process, or running one smaller instance per node, and check `numastat` for remote hits.

> **Interview:** "How is a cpuset different from a CPU quota?" A cpuset restricts *which* CPUs a process may run on, so `nproc` shrinks and the process has full speed on those CPUs. A quota (`cpu.max`) restricts *how much CPU time* it gets per period across any CPUs, so it sees all CPUs and gets throttled when it exceeds its share.
:::

::: check
?? What does "first touch" mean for NUMA memory?
A page is allocated on the NUMA node of the CPU that first writes to it. If the thread later runs on another node, its accesses become remote unless the kernel migrates the pages or the thread is pinned.

?? Your container is limited with `--cpus=0.5` but `nproc` prints 4. Why, and what is the consequence?
A quota does not change the visible CPU count; only a cpuset does. Software that sizes thread pools from `nproc` starts too many threads, and the cgroup throttles them (`nr_throttled` in `cpu.stat`).

?? Why is local SSD good for Spark shuffle but risky for Kafka data unless you replicate?
Shuffle files can be recomputed and are temporary, so losing them on instance stop or failure only costs time. Kafka's log is the source of truth, and local disks vanish with the instance, so durability must come from replication across brokers.
:::

::: resources
- Docs: [numa(7) man page](https://man7.org/linux/man-pages/man7/numa.7.html) · nodes, policies and the system calls behind them
- Docs: [Linux kernel: CFS bandwidth control](https://docs.kernel.org/scheduler/sched-bwc.html) · exactly how quotas and throttling work
- Docs: [Kubernetes: CPU management policies](https://kubernetes.io/docs/tasks/administer-cluster/cpu-management-policies/) · static policy and exclusive CPUs
- Article: [Non-uniform memory access (Wikipedia)](https://en.wikipedia.org/wiki/Non-uniform_memory_access) · overview of NUMA designs and the local and remote cost
- Docs: [AWS: Amazon EC2 instance store](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/InstanceStorage.html) · what local instance storage is and when its data is lost
- Video: [What is NUMA? (Level1Techs)](https://www.youtube.com/watch?v=M-Q02b5uvfY) · a short, clear introduction with hardware shown
- Video: [Linux Kernel Performance on NUMA Systems (DevConf)](https://www.youtube.com/watch?v=f4IadLD6My4) · what the kernel does about NUMA, from people who work on it
:::

### GPUs for machine learning: drivers, CUDA basics and GPU containers

::: plain
A CPU is a handful of very clever chefs who can cook anything but only a few dishes at a time. A GPU is a huge hall of cooks who each know one simple move, and the trick is to give them a giant tray of identical work (the same small calculation on millions of numbers), which is exactly what matrix maths for machine learning is. But the hall only opens if you have the right **driver** (the key and the rulebook), and a container cannot carry the key with it: the host must hold the driver, and the container borrows it.
:::

**What a GPU host needs.** A machine learning job on an NVIDIA GPU depends on a stack with a strict division between host and container:

| Layer | Lives on | What it is |
|---|---|---|
| GPU hardware and firmware | the host | the device, visible as `/dev/nvidia0`, `/dev/nvidiactl`, `/dev/nvidia-uvm` on Linux |
| **Kernel driver** | the host | a kernel module that talks to the device; version matters |
| User-space driver libraries (`libcuda`) | host, *injected* into the container | the library every CUDA program loads |
| **CUDA toolkit and libraries** (cuBLAS, cuDNN, NCCL) | inside the image, or installed in the environment | what PyTorch or TensorFlow call |
| Your framework and code | inside the image | PyTorch, TensorFlow, JAX, RAPIDS |

**CUDA** is NVIDIA's programming platform for running general computation on its GPUs; frameworks hide it, but the version rule shows through: the host driver must be new enough for the CUDA version that your framework build expects. A mismatch shows up as "CUDA driver version is insufficient for CUDA runtime version" or a library that cannot load. When you diagnose a GPU problem, work down the table: does the host see the device? does the driver load? does the container see the device nodes and driver libraries? does the framework find CUDA?

[[fig:osdata_gpustack]]

**`nvidia-smi`** is the driver's command-line tool. By its documentation it reports the driver version, the CUDA version the driver supports, each GPU's name, temperature, power, memory used and total, utilisation, and the processes using it. The two lines to look at first are GPU memory used (out-of-memory errors) and utilisation (a GPU at 5% means the job is starved of data, not short of GPU). I had no NVIDIA GPU, so the command is **not run**; I checked the absence directly. On the Ubuntu VM there is no `nvidia-smi` and no `/dev/nvidia*` (`ls /dev | grep -i nvidia` printed nothing), and on the Mac `which nvidia-smi` printed `nvidia-smi not found`.

**GPU containers.** Docker itself does not know about GPUs. The **NVIDIA Container Toolkit** adds a runtime hook that, when a container starts with `--gpus`, mounts the device nodes and the host's driver libraries into it. The toolkit's documentation gives the flow (all **not run** here):

```bash
# 1. install the NVIDIA driver on the host (package manager), then the container toolkit
# 2. register the runtime with Docker (writes /etc/docker/daemon.json), then restart Docker
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
# 3. verify with the documented sample workload
sudo docker run --rm --runtime=nvidia --gpus all ubuntu nvidia-smi
```

What I *could* run is the failure mode that every beginner meets. On my machine, with no GPU and no toolkit, asking for a GPU produced:

```bash
docker run --rm --pull=never --gpus all --entrypoint true a1ed56cfb0e7
```

```text
docker: Error response from daemon: failed to discover GPU vendor from CDI: no known GPU vendor found
```

That message means "Docker looked for GPU drivers and the Container Device Interface (CDI) specification files and found none". The toolkit documentation describes CDI support from version 1.12.0 as a way to describe devices to runtimes. If you see this on a machine that *has* a GPU, the driver or toolkit is missing or not configured; if the driver works on the host (`nvidia-smi` succeeds outside the container), the toolkit or runtime setup is what is missing.

**GPUs in Kubernetes.** A cluster needs the vendor's **device plugin**, which exposes a schedulable resource such as `nvidia.com/gpu`. The Kubernetes documentation says GPUs are specified in `limits` only: you may set a limit without a request, or both equal, but never a request without a limit. GPUs are handed out as whole units by default, and you cannot request a fraction. A pod that asks for one GPU runs only on a node that has one free.

```yaml
# pod fragment (example text, not run)
resources:
  limits:
    nvidia.com/gpu: 1
```

**Sharing a GPU.** One GPU per job is wasteful for small inference or notebooks, so there are sharing techniques. **Multi-Instance GPU (MIG)**, on supported data-centre GPUs, partitions one GPU into isolated instances with dedicated compute and memory (from NVIDIA's MIG guide). **Time-slicing** lets several containers take turns on the same GPU without memory isolation. Other tools (such as NVIDIA's Multi-Process Service) exist; their details depend on hardware and version, so read the vendor guide for yours.

**The host side of an ML pipeline.** A GPU at 30% utilisation is usually a CPU, disk or memory problem. Input data must be read from storage (the page cache topic applies), decoded on CPU, copied over the PCIe bus and fed in batches. Data-loader worker processes exchange tensors through shared memory in `/dev/shm`. Docker gives a container only 64 MB of it by default, which is far too small for many data loaders; I checked:

```bash
docker run --rm --pull=never --entrypoint sh a1ed56cfb0e7 -c 'df -h /dev/shm | tail -1; ulimit -l'
docker run --rm --pull=never --shm-size=1g --entrypoint sh a1ed56cfb0e7 -c 'df -h /dev/shm | tail -1'
```

```text
shm              64M     0   64M   0% /dev/shm
8192
shm             1.0G     0  1.0G   0% /dev/shm
```

The default is 64M and `--shm-size=1g` raises it. The `8192` is the locked-memory limit in KiB (`ulimit -l`), which governs how much memory a process may pin; workloads that register memory for fast transfers may need a higher value. Both are typical reasons for mysterious "bus error" or allocation failures in containers with a perfectly good GPU.

**On the Mac.** NVIDIA CUDA does not run on macOS on Apple silicon. Mac laptops use Apple's own GPU through the Metal framework, which frameworks such as PyTorch expose as a separate backend; it is fine for learning and small models, but the GPU container flow above is a Linux-and-NVIDIA flow. I did not run any such framework here.

> **Pitfall:** Baking the GPU **driver** into the container image. The driver must match the host's kernel module, so it belongs on the host. Put CUDA libraries and the framework in the image, and let the container toolkit inject the driver libraries at start.

> **Tip:** Run `nvidia-smi` on the host first, then in a minimal CUDA container (the documented sample workload), *before* debugging your own image. If the sample works and your image does not, the problem is your image, not the machine.

::: deeper
**Compatibility.** NVIDIA documents how newer CUDA runtimes can run on somewhat older drivers under certain rules, but the rules depend on CUDA and driver versions and on the GPU family; consult the compatibility page for your versions rather than guessing. The CUDA installation guide for Linux lists driver and toolkit installation options.

**Memory is separate.** GPU memory is not the host's RAM and is not counted in your container's memory cgroup, so a container can be OOMKilled for host RAM (tensors staged in pinned host memory) while the GPU has room, or hit a CUDA out-of-memory error while the host is idle. Look at both.

**Interconnects.** Multi-GPU training moves gradients between GPUs over NVLink or PCIe, and between machines over a network (often RDMA-capable). The NUMA topic applies: a GPU is attached to one socket, and data loaders pinned to the other socket pay remote-memory costs. Tools such as `nvidia-smi topo -m` print the topology (**not run**).

**Security and multi-tenancy.** A GPU container needs access to device nodes, which is a privilege. Treat GPU nodes as shared infrastructure: limit who can schedule on them, keep the driver patched, and do not mount the whole `/dev`. See the containers section for capabilities and the networking and security course for the wider picture.

> **Interview:** "What does a container need to use an NVIDIA GPU?" The host needs the NVIDIA kernel driver; the container runtime needs the NVIDIA Container Toolkit (so `--gpus` mounts the device nodes and driver libraries); the image carries CUDA libraries and the framework, built for a CUDA version the host driver supports. In Kubernetes, add the device plugin and request `nvidia.com/gpu` in limits.

> **Interview:** "Training is slow and the GPU shows 20% utilisation. Where do you look?" At the input pipeline: storage throughput and the page cache, CPU decode and augmentation (more data-loader workers), `/dev/shm` size, PCIe and NUMA placement, and batch size. GPU utilisation that low means the GPU is waiting for data.
:::

::: check
?? Why must the GPU driver be installed on the host, not in the container image?
The driver includes a kernel module, and containers share the host kernel. The container toolkit injects the matching user-space driver libraries at start so that the libraries always match the host module.

?? What does `failed to discover GPU vendor from CDI: no known GPU vendor found` tell you?
Docker was asked for GPUs but found no GPU vendor configuration or device descriptions. On a GPU host it means the driver or container toolkit is missing or not configured; on a machine without a GPU it is expected.

?? Why can a PyTorch data loader crash inside a container with a healthy GPU?
Workers share tensors through `/dev/shm`, which Docker limits to 64 MB by default. Raise it with `--shm-size` (or mount a memory-backed volume in Kubernetes).
:::

::: resources
- Docs: [NVIDIA Container Toolkit: installing](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) · prerequisites, `nvidia-ctk runtime configure`, Docker setup
- Docs: [NVIDIA Container Toolkit: running a sample workload](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/sample-workload.html) · the verification command and what the output looks like
- Docs: [nvidia-smi reference](https://docs.nvidia.com/deploy/nvidia-smi/index.html) · every field and option
- Docs: [Kubernetes: schedule GPUs](https://kubernetes.io/docs/tasks/manage-gpus/scheduling-gpus/) · device plugins and the limits-only rule
- Docs: [NVIDIA MIG user guide](https://docs.nvidia.com/datacenter/tesla/mig-user-guide/) · partitioning one GPU into isolated instances
- Video: [How to Run a Docker Container on a GPU (KodeKloud)](https://www.youtube.com/watch?v=o6JZ94Bg-9k) · the toolkit flow on a real host
- Article: [Docker: GPU support](https://docs.docker.com/engine/containers/resource_constraints/#gpu) · the `--gpus` flag in Docker's own documentation
:::

### Running Airflow, dbt and cron-style jobs safely on Linux

::: plain
A night-shift cleaner needs a key to the building, but not the key to the safe. They should work under their own badge, not the manager's, each task should be logged, and two cleaners must never be sent to clean the same room at once. Scheduled data jobs are the night shift: each job should run as its own limited **service account**, read secrets from a protected place instead of shouting them on the command line, keep a log of what it did, and refuse to start twice at the same time.
:::

**The job runner is a Linux process.** Airflow workers, a `dbt run` from a scheduler, a `cron` line and a systemd timer all end the same way: the operating system starts a program as some user, with some environment variables, some files it may read and a place to send output. Most production incidents here are about one of those four.

**1. Run as a dedicated service account.** Never run jobs as `root`, and not as your own login either, because a bug or a hostile DAG then has all your rights. Create a **system user** without a login shell, give it only the directories it needs, and start the service as that user. I tested the permission model in a container (the `useradd`, `chown` and `chmod` run as root there; `setpriv` starts a command as another user):

```bash
useradd -r -M -s /usr/sbin/nologin airflow
mkdir -p /etc/pipeline && printf 'DB_PASSWORD=s3cret-demo\n' > /etc/pipeline/secrets.env
chown root:airflow /etc/pipeline/secrets.env; chmod 0640 /etc/pipeline/secrets.env
ls -l /etc/pipeline/secrets.env
echo "--- as airflow (in the group):"; setpriv --reuid=airflow --regid=airflow --init-groups cat /etc/pipeline/secrets.env
echo "--- as nobody (not in the group):"; setpriv --reuid=nobody --regid=nogroup --clear-groups cat /etc/pipeline/secrets.env 2>&1
```

```text
-rw-r----- 1 root airflow 24 Jan  1 19:29 /etc/pipeline/secrets.env
--- as airflow (in the group):
DB_PASSWORD=s3cret-demo
--- as nobody (not in the group):
cat: /etc/pipeline/secrets.env: Permission denied
```

(`s3cret-demo` is a made-up value, and the date is the container's clock.) Mode `0640` with group `airflow` lets the service read the file and denies everyone else, which is the file-permission model from the `fs` section doing real work.

**2. Keep secrets out of places others can read.** Three leaks are common. A password in the **command line** is visible to every user through `ps`. A secret in an **environment variable** is visible to the same user and to root in `/proc/<pid>/environ`, and is inherited by child processes and often printed by debug logging. A secret in a **Git repository or DAG file** is worst. I tested the first two:

```bash
setpriv --reuid=airflow --regid=airflow --init-groups sh -c 'sleep 30' etl --db-password=hunter2 &
sleep 1
setpriv --reuid=nobody --regid=nogroup --clear-groups ps -eo user,args | grep -e '--db-password' | grep -v grep
setpriv --reuid=airflow --regid=airflow --init-groups env DB_PASSWORD=x sleep 30 &
pid=$!; sleep 1
setpriv --reuid=nobody --regid=nogroup --clear-groups sh -c "cat /proc/$pid/environ" 2>&1 | head -c 120; echo
setpriv --reuid=airflow --regid=airflow --init-groups sh -c "tr '\\0' '\\n' < /proc/$pid/environ" | grep DB_
```

```text
airflow  sh -c sleep 30 etl --db-password=hunter2
cat: /proc/24/environ: Permission denied

DB_PASSWORD=x
```

An unrelated user (`nobody`) read the password from the process list, but could **not** read the environment of the `airflow` process, while `airflow` itself could. So an environment variable or a `0640` file is a reasonable baseline, and the command line is not. Better still: a **secrets backend**. Airflow can read connections and variables from a secrets backend (Vault, cloud secret managers) instead of its database, and dbt profiles can read values with `env_var()`, which keeps the password out of the repository. Check your version's documentation for the exact setup. In systemd, `EnvironmentFile=` loads a root-owned file into the service's environment without putting it on the command line, and `LoadCredential=` is a newer option (see the systemd docs) that passes a file to the service.

**3. Make every run overlap-safe.** A cron job that takes longer than its interval will overlap with itself and corrupt data or exhaust the database. The simplest guard is `flock`, which takes an advisory lock on a file and can refuse to run if the lock is busy:

```bash
flock -n /tmp/nightly.lock sh -c 'sleep 2; echo first finished' &
sleep 0.5
flock -n /tmp/nightly.lock sh -c 'echo second ran' || echo "second: lock busy, skipped (exit $?)"
wait
```

```text
second: lock busy, skipped (exit 1)
first finished
```

The second copy exits with status 1 straight away, and the first finishes. Schedulers have the same idea built in: an Airflow DAG has a `max_active_runs` setting, and a systemd unit has a single running instance at a time. Idempotent tasks (writing to a partition that can be replaced rather than appended) are the deeper fix.

**4. Fix the environment in the scheduler, not in your head.** A job that works in your terminal and fails under cron usually differs in environment. The `crontab(5)` manual says cron sets only `SHELL`, `LOGNAME` and `HOME` (plus `MAILTO` handling); it does **not** read your profile, so `PATH`, virtualenvs and credentials are missing. Use absolute paths, set `PATH` in the crontab or the script, and activate the environment explicitly. Airflow tasks have their own environment too: the worker's. The worker runs your Python as whichever Unix user it is started under; the configuration option `default_impersonation` exists to run tasks as another user (`[core] default_impersonation`, in Airflow's configuration reference).

**5. Log somewhere that rotates, and keep the evidence.** A job's standard output and error must go somewhere durable. With cron add `>> /var/log/job.log 2>&1` and rotate the file with `logrotate`; with systemd, output goes to the journal automatically and `journalctl -u nightly.service` shows it (**not run**: the container had no journal). Airflow writes task logs under its base log folder (`base_log_folder`, by default under `AIRFLOW_HOME`) or to remote storage; on a Kubernetes executor, ship them off the pod before it disappears. The full-disk incident from the last group is often an unrotated log.

**6. Prefer a systemd unit to a loose script on a long-lived host.** A unit gives you the user, the environment file, timeouts, a memory limit and sandboxing in one reviewed file, and a **timer** gives you cron-like scheduling with logs and status. This is my example unit (`nightly.service`; the user, paths and command are placeholders):

```text
[Unit]
Description=Nightly dbt run
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=dbt
Group=dbt
WorkingDirectory=/tmp
EnvironmentFile=/etc/dbt/secrets.env
ExecStart=/usr/bin/true
TimeoutStartSec=2h
MemoryMax=4G
LimitNOFILE=65536
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/var/lib/dbt /var/log/dbt
```

On the Ubuntu VM (systemd 255) I copied it to a temporary file, ran `systemd-analyze verify` (which reads the file and installs nothing), and deleted it. It printed nothing and exited 0, which means the unit is well formed. The `ExecStart` here is `/usr/bin/true` so that the check passes; a real one would run `dbt`. A second copy with the typo `MemoryMx=4G` printed:

```text
/tmp/osdata-typo.service:14: Unknown key name 'MemoryMx' in section 'Service', ignoring.
```

and still exited 0, so **read the warnings**: systemd ignores the bad line and starts the service without your memory limit. Running `systemd-analyze security --offline=true` on the file ended with `Overall exposure level for osdata-n.service: 8.3 EXPOSED`, because the sandboxing lines I included still leave many options open; the command lists each missing restriction and is a good review checklist. The matching timer (not run):

```text
# nightly.timer   (example text, not run)
[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true
[Install]
WantedBy=timers.target
```

> **Pitfall:** `0777` on a directory or file "to make it work". If a job cannot read something, find out which user it runs as (`ps -o user= -p <pid>`), then grant exactly that user or group access.

> **Tip:** Test a job the way the scheduler runs it: `env -i` for a clean environment, the service account (`sudo -u airflow`), no terminal. Most "works on my machine" failures then appear immediately.

::: deeper
**Why `/proc/<pid>/environ` is protected.** Access needs the same user or root with ptrace rights. In my container even root could not read another user's `environ` file when I tried it from a root shell, most likely because default container capabilities lack `CAP_SYS_PTRACE`; the result depends on the environment, so check on your own host.

**Advisory locks.** `flock` takes an *advisory* lock: it only works if every participant uses it. The lock is released when the holder exits, even if it crashes, which is why it is better than a PID file. On NFS, locking semantics vary.

**Airflow specifics.** The scheduler, workers and web server are separate processes and may run as different users, on different machines; a DAG file is imported by the scheduler and executed by workers, so both need access to shared modules and dependencies. Executors (Local, Celery, Kubernetes) decide where tasks run and therefore which limits apply: on Kubernetes each task pod has its own cgroup, memory limit and service account. Apply the first group of this section to each task pod.

**dbt.** dbt runs SQL on your warehouse, so the OS-level concerns are the runner's user, the `profiles.yml` credentials and the logs; the heavy memory belongs to the warehouse, not the runner. `dbt` reads environment variables with `env_var()` in its Jinja, which is where the secret file above ends up.

**Time zones and DST.** Cron uses the system time zone; a job at 02:30 may be skipped or run twice on a daylight-saving change. Run servers in UTC and set times deliberately.

> **Interview:** "How would you run a nightly data job securely on a Linux server?" A dedicated non-login service account with least privilege; secrets in a `0640` root-owned file or a secrets backend, loaded by `EnvironmentFile=` or the runner, never on the command line; a systemd service plus timer (or a scheduler task) with a timeout and memory limit; a lock or `max_active_runs` to prevent overlap; logs to the journal or a rotated file; and alerts on failure.

> **Interview:** "A cron job works manually but not from cron. Why?" Cron runs with a minimal environment and no profile: different `PATH`, no virtualenv, different working directory and user, and no terminal. Use absolute paths, set the environment explicitly, redirect output to a log, and reproduce with `env -i` under the same user.
:::

::: check
?? Why is `--db-password=...` on the command line a bad way to pass a secret?
Every user on the host can see full command lines with `ps` (and in `/proc/<pid>/cmdline`), and the value may end up in shell history and audit logs. Use a protected file or a secrets backend.

?? What does `flock -n lockfile command` do when another copy holds the lock?
It does not wait; it exits with a non-zero status (1 here) without running the command, so overlapping runs are skipped. The lock disappears when the holder exits.

?? `systemd-analyze verify` prints "Unknown key name 'MemoryMx'" and exits 0. What is the risk?
systemd ignores the unknown line and starts the service without the limit you intended, so read warnings instead of relying on the exit status.
:::

::: resources
- Docs: [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) · sandboxing options, `LimitNOFILE`, `ProtectSystem`, credentials
- Docs: [systemd.timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html) · `OnCalendar=`, `Persistent=` and how timers activate services
- Docs: [flock(1)](https://man7.org/linux/man-pages/man1/flock.1.html) · file locks from the shell, `-n` and timeouts
- Docs: [Airflow: secrets and secrets backends](https://airflow.apache.org/docs/apache-airflow/stable/security/secrets/index.html) · where connections and variables can live
- Article: [Arch Wiki: systemd/Timers](https://wiki.archlinux.org/title/Systemd/Timers) · a practical guide to timers as a cron replacement
- Video: [Linux Crash Course: systemd, using the systemctl command (Learn Linux TV)](https://www.youtube.com/watch?v=5JVBpXiYMKo) · starting, stopping and inspecting services
- Video: [The Realities of Airflow: mistakes new data engineers make (Seattle Data Guy)](https://www.youtube.com/watch?v=gkKY6Q3GApw) · operating Airflow, from a practitioner
:::

## Wrap-up

### Cheat sheet

| Question | Command or setting |
|---|---|
| How much memory can a new program get? | `free -m`, read the `available` column (not `free`) |
| Is a file in the page cache? | `vmtouch` or `fincore` if installed, or `mincore()` (shown above); `/proc/meminfo` for totals |
| Drop one file from the cache (no root) | `posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED)`; all caches: `echo 3 > /proc/sys/vm/drop_caches` as root on a test box |
| Limits of a container | `cat /sys/fs/cgroup/memory.max cpu.max` inside it (not `free` or `nproc`) |
| Was a container OOM killed? | `docker inspect --format '{{.State.OOMKilled}}'`, `memory.events` (`oom_kill`), exit code 137 |
| Spark container size | `spark.executor.memory` + `memoryOverhead` (max of 10% or 384 MiB for JVM jobs) + off-heap + PySpark memory |
| JVM heap inside a container | `-XX:MaxRAMPercentage` (default 25), leave room for metaspace, stacks, direct buffers |
| Real descriptor limit of a process | `cat /proc/<pid>/limits`; count with `ls /proc/<pid>/fd \| wc -l` |
| Raise descriptors for a service | `LimitNOFILE=100000` in the unit (Kafka guidance: at least 100000) |
| Too many mapped regions | `vm.max_map_count`; Kafka needs 2 map areas per log segment |
| Stop write stalls on big hosts | `vm.dirty_background_bytes` and `vm.dirty_bytes` instead of ratios |
| How eager is swapping? | `vm.swappiness` (default 60); check each product's advice (Redis wants swap, Kafka teams often use 1) |
| `df` full but `du` small | deleted file still open: `ls -l /proc/*/fd \| grep deleted` or `lsof +L1`; also check `df -i` |
| CPU throttled by a quota? | `nr_throttled` and `throttled_usec` in `cpu.stat` |
| Pin a process to CPUs | `taskset -c 0,1 cmd`; containers: `--cpuset-cpus=0,1` |
| NUMA layout | `lscpu`, `numactl --hardware`, `/sys/devices/system/node` |
| GPU visible to a container? | host `nvidia-smi`, then `docker run --gpus all ... nvidia-smi` with the NVIDIA Container Toolkit |
| Bigger shared memory for data loaders | `docker run --shm-size=1g` (default is 64M) |
| Stop two copies of a job | `flock -n /path/lock command` |
| Check a unit file | `systemd-analyze verify unit.service`, read the warnings |

### Practice

::: try
**1. Size an executor (typical interview calculation).** A PySpark job on Kubernetes asks for `--executor-memory 16g`. Using the documented defaults (overhead factor 0.10 for JVM jobs, 0.40 for non-JVM jobs, minimum 384 MiB), compute the container memory for a JVM job, for a non-JVM (PySpark) job on Kubernetes using the default factor, and for a JVM job with `spark.executor.pyspark.memory=2g`. Then say which setting you would change first if the pod is OOMKilled with a half-empty heap.
:::

?? A solution to 1

```python
def container_mib(executor_mib, factor, minimum=384, pyspark_mib=0):
    overhead = max(int(factor * executor_mib), minimum)
    return executor_mib + overhead + pyspark_mib

mem = 16 * 1024
print("JVM job, defaults          :", container_mib(mem, 0.10), "MiB")
print("non-JVM job on Kubernetes  :", container_mib(mem, 0.40), "MiB")
print("JVM + pyspark.memory 2g    :", container_mib(mem, 0.10, pyspark_mib=2048), "MiB")
# Output:
# JVM job, defaults          : 18022 MiB
# non-JVM job on Kubernetes  : 22937 MiB
# JVM + pyspark.memory 2g    : 20070 MiB
```

This follows the documented rule from the Spark 4.3.0 configuration page (it is a model of the rule, not Spark's code; Spark's own rounding may differ by a MiB). If the pod is OOMKilled while the heap is half empty, raise `spark.executor.memoryOverhead` (or set `spark.executor.pyspark.memory` explicitly) rather than the heap, confirm with `memory.events` and the pod's `OOMKilled` state, and check whether too many concurrent tasks or big direct buffers are the real cause.

::: try
**2. Find deleted files that are still open (classic "disk full" task).** Write a Python function that scans `/proc/*/fd` and yields the process id, descriptor, size and former path of every file that was deleted but is still open. Make it skip processes you cannot read. Prove it works by creating a 5 MB file in the same program, keeping it open, deleting its name, and finding it.
:::

?? A solution to 2

```python
import os

def deleted_open_files():
    """Yield (pid, fd, size_bytes, path) for files that were deleted but are still open."""
    for pid in filter(str.isdigit, os.listdir("/proc")):
        fd_dir = f"/proc/{pid}/fd"
        try:
            fds = os.listdir(fd_dir)
        except (PermissionError, FileNotFoundError):
            continue                                   # not ours, or the process exited
        for fd in fds:
            try:
                target = os.readlink(f"{fd_dir}/{fd}")
                if target.endswith(" (deleted)") and target.startswith("/"):
                    yield int(pid), int(fd), os.stat(f"{fd_dir}/{fd}").st_size, target[:-10]
            except OSError:
                continue

if __name__ == "__main__":
    # demo: create a 5 MB file, keep it open, delete its name
    path = "/tmp/osdata_demo.log"
    f = open(path, "wb"); f.write(b"x" * 5_000_000); f.flush()
    os.unlink(path)
    for pid, fd, size, p in deleted_open_files():
        if p == path:
            print(f"found: this process (pid {pid}, ours: {pid == os.getpid()}), fd {fd}, {size:,} bytes, was {p}")
```

I ran it on the Ubuntu VM:

```text
found: this process (pid 48318, ours: True), fd 3, 5,000,000 bytes, was /tmp/osdata_demo.log
```

The pid is the VM's, so yours will differ. Run as root (on a real host) to see other users' processes; as a normal user you see only your own. `os.stat` on the `/proc` link follows it to the still-existing file, so `st_size` gives the space it is holding. The `startswith("/")` test skips entries such as `socket:[123]` that happen to end in a similar way.

::: try
**3. Will this broker survive? (capacity estimate).** A Kafka broker will host 1,500 partitions, each keeping about 50 GiB, with the default 1 GiB segments (`log.segment.bytes` default 1073741824) and about 5,000 client connections. Using the Kafka guidance (descriptors at least `partitions × partition size / segment size` plus connections; two map areas per segment), estimate the descriptor and map-area needs and compare them with the Linux defaults. What would you set?
:::

?? A solution to 3

```python
partitions = 1500
retained_gib = 50                 # data kept per partition on this broker
segment_gib = 1                   # log.segment.bytes default: 1 GiB
connections = 5000

segments = partitions * (retained_gib // segment_gib)
print("log segments        :", f"{segments:,}")
print("descriptors (docs)  :", f"{segments + connections:,}   segments + connections")
print("descriptors (real)  :", f"{segments * 3 + connections:,}   .log + .index + .timeindex per segment")
print("map areas           :", f"{segments * 2:,}   two mapped index files per segment")
print("default map limit   : 65,530  -> over by", f"{segments * 2 / 65530:.1f}x")
# Output:
# log segments        : 75,000
# descriptors (docs)  : 80,000   segments + connections
# descriptors (real)  : 230,000   .log + .index + .timeindex per segment
# map areas           : 150,000   two mapped index files per segment
# default map limit   : 65,530  -> over by 2.3x
```

The documented formula gives 80,000 descriptors, already close to the 100,000 the docs suggest as a starting point, and the map areas are 2.3 times the kernel's default limit of 65530 (the Ubuntu VM ships a higher value, many distributions do not). The "real" line assumes each segment keeps three files open; treat it as a pessimistic bound, since the exact count depends on the Kafka version and on which segments are open. I would set `LimitNOFILE` well above 100,000 (for example 250,000 after measuring `ls /proc/<pid>/fd | wc -l` on a running broker), `vm.max_map_count` to at least 262144 (Confluent's example value, a little above the 150,000 needed), and then alert on both counts. Also consider larger segments or fewer partitions per broker, which cut every one of these numbers.

::: try
**4. The nightly job that overlaps itself.** A cron line `*/5 * * * * /opt/etl/run.sh` sometimes takes 8 minutes, and the second copy starts while the first is still running, duplicating rows. Fix it at the OS level in one line, say what happens to the second copy, and write the systemd alternative (a service and a timer) that also gives a 20-minute timeout and a 2 GiB memory limit.
:::

?? A solution to 4
The one-line fix wraps the command in a non-blocking lock:

```text
*/5 * * * * flock -n /var/lock/etl.lock /opt/etl/run.sh >> /var/log/etl.log 2>&1
```

The shape of this was tested as `flock -n /tmp/nightly.lock sh -c '...'` in a container: the second copy exited at once with status 1 (`second: lock busy, skipped (exit 1)`) while the first finished. The lock is released automatically when the first copy exits, even if it crashes. The cron line itself is not run here.

The systemd alternative (example text, **not run**; only the `systemd-analyze verify` shape of such a unit was checked above):

```text
# /etc/systemd/system/etl.service
[Service]
Type=oneshot
User=etl
ExecStart=/opt/etl/run.sh
TimeoutStartSec=20min
MemoryMax=2G

# /etc/systemd/system/etl.timer
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
```

A unit has one running instance, so an overlapping run is not started a second time, the timeout kills a stuck run, and `MemoryMax` makes the kernel enforce the memory limit. Make `run.sh` idempotent as well, so a retry cannot duplicate rows.

::: try
**5. A scenario for the interview room.** "Our Kafka consumers got slow at 02:00 every night, and broker disk reads spike at the same time." Using this section, give three hypotheses, the command that would confirm each, and one fix each.
:::

?? A solution to 5
Hypothesis 1: a nightly backfill or replay consumer reads old, cold data, filling and evicting the page cache so that live consumers miss the cache. Confirm with `iostat -x 1` (reads rising) and the cache size in `free -m`, and by listing consumer groups reading old offsets; fix by throttling or scheduling the backfill elsewhere, or with quotas. Hypothesis 2: a burst of dirty-page flushing (a large `vm.dirty_ratio` on a big-memory host, or a log rotation) saturates the disk; confirm with `Dirty` and `Writeback` in `/proc/meminfo` and `await` in `iostat`; fix with `vm.dirty_background_bytes` and `vm.dirty_bytes`. Hypothesis 3: another job on the same host or a noisy neighbour (CPU steal, a backup, a compaction) competes for I/O; confirm with `vmstat` (`st`, `wa`), `/proc/pressure/io` and per-process I/O from `pidstat -d` if installed; fix by isolating the job on separate disks or hosts. None of these were run against a real broker here; they show how to reason from the section's tools.

### What comes next

You can now read a data platform from the operating system's point of view: the page cache behind Parquet and Kafka speed, the JVM and cgroup limits behind OOMKilled executors, the handful of host settings worth changing and why, a playbook for full disks and slow shuffles, NUMA and CPU limits, GPU containers, and safe scheduled jobs. The next section, **Interview Q&A**, turns the whole course into practice questions with concise model answers, grouped by area (processes, memory, file systems, containers, and data and AI infrastructure on the OS) and ending with scenario questions such as "a server is slow" and "a process was killed by the OOM killer", for which this section gave you the tools.
