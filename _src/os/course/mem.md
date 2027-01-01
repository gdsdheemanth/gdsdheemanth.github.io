This section is about the one resource every process fights over: RAM. You already know how processes and threads run (sections on processes, scheduling and synchronisation), so you know that each process believes it owns the machine. Here we look at how the kernel keeps that promise for memory: every process gets its own private, enormous address space, the hardware translates addresses on every access, and the kernel quietly fills the gaps with real RAM only when needed. By the end you will be able to read the memory numbers that `free`, `ps`, `top` and `/proc` print, explain why a Spark executor or a Kafka broker was "OOM-killed" with plenty of memory apparently free, and answer the classic interview questions on paging, TLBs, page faults, `malloc` and the OOM killer.

**What you will be able to do afterwards**

- Explain why virtual memory exists (isolation, relocation, lazy allocation, overcommit) and translate a virtual address by hand through a four-level page table.
- Estimate what a TLB miss costs, and say why huge pages and PCID/ASID tags help.
- Tell a minor fault from a major fault from a segmentation fault, measure them, and explain demand paging and copy-on-write (why `fork` is cheap and why Redis can snapshot a large dataset).
- Compare FIFO, LRU, clock and optimal page replacement, reproduce Belady's anomaly, and recognise thrashing from `vmstat` and PSI.
- Read `/proc/PID/maps`, `smaps_rollup`, `/proc/meminfo` and `free`, and say what RSS, VSZ, PSS, cached and available really mean.
- Explain how `malloc` gets memory from the kernel, why RSS often does not shrink after `free`, when to try jemalloc or tcmalloc, and how `mmap` is used by databases and Kafka.
- Find out why a process or container was OOM-killed, read `memory.max` and `memory.events`, and separate a leak from a cache that simply grew.

**The big picture.** A process never touches physical RAM directly. Every address in your program is a **virtual address**. A piece of hardware, the **memory management unit** (MMU), translates it on every load and store using **page tables** that the kernel builds for each process. Memory is cut into fixed-size blocks called **pages** (usually 4 KiB on Linux x86-64 and most ARM64 servers, 16 KiB on Apple silicon Macs). A page can be mapped to a **frame** of real RAM, or marked as absent. If the program touches an absent page, the CPU raises a **page fault** and the kernel decides what to do: allocate a zeroed frame, read the page from a file, bring it back from swap, copy it (copy-on-write), or kill the process with `SIGSEGV`. Nearly everything in this section is a consequence of that one mechanism: lazy allocation, `mmap`, the page cache, swap, overcommit and the OOM killer.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** The Mac in front of you and the Linux servers you deploy to differ here. Examples in this section were run on an Apple silicon Mac (16 KiB pages, macOS) for portable C and on a real Ubuntu 24.04 Linux machine (kernel 6.8, arm64, 4 KiB pages, inside Colima) for Linux-only facts. Each output says where it came from. Page sizes, addresses and exact counts will differ on your machine; the patterns will not.

## Virtual memory

Virtual memory is the layer between your program and the RAM chips. This group builds it bottom-up: why it exists, how the page tables that implement it are shaped, how a small cache (the TLB) makes it fast enough to use on every instruction, what happens when a page is not present, how the kernel chooses which page to throw out when RAM is full, and what swap is for.

Keep one picture in mind while you read: a **lookup table per process**, maintained by the kernel and consulted by the hardware. Each topic adds a detail to that table (its shape, its cache, its missing entries, its eviction policy, its overflow area on disk).

[[fig:mem_translate]]

### Why virtual memory exists: isolation, relocation and overcommit

::: plain
Imagine an office building where every tenant is told "your office is room 1, and it is huge". The receptionist (the MMU and the kernel) secretly maps each tenant's "room 1" to a different real room, and only builds a real room the first time the tenant walks in. Tenants cannot wander into each other's rooms, every tenant can use the same room numbers, and the building can promise more rooms than it has as long as not everyone moves in at once.
:::

**The problem.** Early computers let programs use physical addresses directly. That caused three problems. One buggy program could overwrite another program or the operating system (no **isolation**). A program had to be loaded at a fixed address, so two programs could not both assume "my code starts at 0x400000" (no **relocation**). And the sum of all memory that programs *might* use had to fit in RAM up front, which wasted memory because programs rarely use everything they ask for.

**The solution.** Give each process its own **virtual address space**: a private range of addresses, for example 0 to 2^47 (128 TiB for user space on x86-64 Linux). The kernel decides which virtual pages map to which physical frames, and the MMU enforces it. This gives:

| Benefit | How it works | Everyday consequence |
|---|---|---|
| **Isolation** | Process A has no mapping for process B's frames, so it cannot even name them | A crashing Python worker cannot corrupt the Postgres next to it |
| **Protection** | Each page has permission bits (read, write, execute, user/kernel) | Writing to code or running data raises a fault (`SIGSEGV`) |
| **Relocation** | Every process sees code at the same virtual address; the mapping differs | Binaries do not care where in RAM they land |
| **Lazy allocation** | A mapping can exist without a frame behind it | `malloc(1 GiB)` is instant |
| **Sharing** | Two processes can map the same frame | One copy of `libc` in RAM serves every process |
| **Overcommit** | The kernel may promise more virtual memory than RAM plus swap | `fork` of a big process works, at the risk of the OOM killer later |

**Lazy allocation, measured.** Asking for memory only reserves address space; RAM is consumed when you touch the pages. This C program (macOS; the Linux behaviour is the same) maps 256 MiB and counts page faults before and after touching every page:

```c
#include <stdio.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <unistd.h>

static long minflt(void) { struct rusage r; getrusage(RUSAGE_SELF, &r); return r.ru_minflt; }

int main(void) {
    long page = sysconf(_SC_PAGESIZE);
    size_t n = 256UL * 1024 * 1024;
    long f0 = minflt();
    char *p = mmap(NULL, n, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    printf("page size %ld; faults caused by mmap itself: %ld\n", page, minflt() - f0);
    long f1 = minflt();
    for (size_t i = 0; i < n; i += page) p[i] = 1;
    printf("faults caused by touching %zu pages: %ld\n", n / page, minflt() - f1);
    return 0;
}
// Output (Apple silicon Mac, 16 KiB pages):
// page size 16384; faults caused by mmap itself: 0
// faults caused by touching 16384 pages: 16384
```

`mmap` returned instantly and cost zero faults; each first touch cost exactly one fault, when the kernel supplied a zero-filled frame. Compile with `clang -Wall -o t t.c`.

**Overcommit on Linux.** The kernel decides whether to accept a request for address space with the `vm.overcommit_memory` setting. Mode 0 (the default) is a heuristic that refuses only "obvious overcommits", mode 1 always says yes, mode 2 enforces a hard limit from `vm.overcommit_ratio` (default 50). This Python script, run on the Ubuntu VM (6 GiB RAM, no swap), asks for anonymous mappings of growing size and touches nothing:

```python
import mmap
def try_map(gib):
    try:
        m = mmap.mmap(-1, gib << 30, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
        print(f"mmap {gib:>4} GiB: ok (nothing touched yet)")
        m.close()
    except OSError as e:
        print(f"mmap {gib:>4} GiB: failed: {e}")
print(open("/proc/sys/vm/overcommit_memory").read().strip(), "= vm.overcommit_memory")
print(open("/proc/meminfo").readline().strip())
for g in (2, 4, 16, 64):
    try_map(g)
```

```text
0 = vm.overcommit_memory
MemTotal:        6053352 kB
mmap    2 GiB: ok (nothing touched yet)
mmap    4 GiB: ok (nothing touched yet)
mmap   16 GiB: failed: [Errno 12] Cannot allocate memory
mmap   64 GiB: failed: [Errno 12] Cannot allocate memory
```

Four GiB passes on a machine with about 6 GiB, while 16 GiB is refused as an obvious overcommit. A machine with mode 1 would accept all four. Mode 0 is not "unlimited": it only catches the silly requests.

> **Pitfall:** "malloc returned non-NULL" does not mean the memory exists. With overcommit the failure comes later, as an OOM kill while you are writing to memory you were already promised. Conversely, a huge VSZ in `ps` is usually harmless; what matters is how much has been touched (RSS).

> **Tip:** On a database host, check `sysctl vm.overcommit_memory`. Redis's own admin guide asks for mode 1 so its `fork`-based snapshot is not refused when the dataset is large; that advice only makes sense once you know about copy-on-write (later in this group).

::: deeper
**What the MMU actually enforces.** A page-table entry carries bits for present, writable, user-accessible and (on x86-64 and ARM64) no-execute. Kernel memory is mapped in the same tables but marked supervisor-only, so a user-mode access to it faults. That is how a system call gets into the kernel without switching tables: the kernel half is already mapped, but only reachable in privileged mode. After the Meltdown vulnerability (2018), many kernels stopped mapping most of the kernel into user page tables (kernel page-table isolation, KPTI), which makes system calls and context switches costlier on affected CPUs. This section does not cover attacks; see the networking and security course for the security side.

**Physical limits still exist.** Virtual memory hides the limit, it does not remove it. The kernel still needs a frame for every page that is actually used. Kernel memory (page tables themselves, slab caches, socket buffers) also consumes frames, and `PageTables` in `/proc/meminfo` shows how much: 2592 kB on the idle VM above.

**Accounting modes in short.** Mode 0: refuse allocations that clearly exceed total RAM plus swap, judged per request. Mode 1: never refuse. Mode 2: refuse when committed address space would exceed swap plus `overcommit_ratio` percent of RAM, so `malloc` can genuinely return `NULL`. Mode 2 is used on some embedded and safety-critical systems, rarely on general servers because many programs reserve far more address space than they use (the Java heap, for instance, is reserved up front).

> **Interview:** "What is virtual memory and why do we need it?" Each process gets a private address space, translated by the MMU through page tables the kernel controls. It gives isolation and protection between processes, lets the same binary run at the same addresses everywhere, lets the kernel allocate physical memory lazily and share identical pages (libraries, copy-on-write), and lets programs use more address space than there is RAM by keeping only active pages resident.

> **Interview:** "If malloc succeeds, is the memory guaranteed?" No. Linux usually overcommits: `malloc` only reserves address space, and the frames are allocated on first touch. If the system is then out of memory, the kernel's OOM killer picks a victim. Only `vm.overcommit_memory=2` makes allocation fail up front.

**Windows and macOS.** Windows separates *reserve* from *commit* explicitly (`VirtualAlloc` with `MEM_RESERVE` and `MEM_COMMIT`), and commits against a total commit limit (RAM plus page file), so it fails earlier and does not have an OOM killer in the Linux sense. macOS overcommits like Linux but compresses inactive memory and swaps, and has its own memory-pressure mechanism rather than an OOM killer.
:::

::: check
?? Name three benefits of giving each process its own virtual address space.
Isolation (a process cannot name another's memory), protection (per-page read, write and execute permissions) and relocation (every process can use the same addresses). Lazy allocation and sharing of identical pages are further benefits.

?? A program calls `malloc(8 GiB)` on a 4 GiB machine and it succeeds. Why, and what happens when it writes to all of it?
On Linux with overcommit (mode 1, or mode 0 if the heuristic allows it) `malloc` only reserves address space. Each first write faults in a real frame. Once RAM (and swap) run out, the OOM killer kills a process, possibly the one writing.

?? Why is a large VSZ often harmless but a large RSS is not?
VSZ counts all mapped address space, including untouched reservations and shared libraries. RSS counts the pages actually resident in RAM, which is what competes with other processes.
:::

::: resources
- Book: [OSTEP: Address Spaces](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-intro.pdf) · free chapter on why isolation and a private address space matter
- Book: [OSTEP: Address Translation](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-mechanism.pdf) · base and bounds, the first form of hardware translation
- Video: [What's Virtual Memory? (Computerphile)](https://www.youtube.com/watch?v=5lFnKYCZT5o) · short, clear first explanation
- Video: [Basics of Virtual Memory (MIT 6.004)](https://www.youtube.com/watch?v=8yO2FBBfaB0) · a lecture-style walk through the idea
- Docs: [Overcommit accounting (kernel.org)](https://docs.kernel.org/mm/overcommit-accounting.html) · exactly what modes 0, 1 and 2 do
- Docs: [Concepts overview (kernel.org)](https://docs.kernel.org/admin-guide/mm/concepts.html) · the kernel's own introduction to pages, zones and faults
- Article: [What every programmer should know about memory, part 3: Virtual memory (LWN)](https://lwn.net/Articles/253361/) · Drepper's classic, rewritten for the web
:::

### Paging and multi-level page tables

::: plain
A phone book for a country would be enormous if it listed every possible phone number, used or not. Real phone systems use area code first, then exchange, then line number, and only publish the sections that exist. A multi-level page table does the same for addresses: split the address into pieces, use each piece to pick an entry in a small table, and only build the small tables that are actually in use.
:::

**Pages and frames.** Paging divides virtual memory into equal **pages** and physical memory into equal **frames** of the same size. A virtual address splits into a **virtual page number** and an **offset** inside the page. Translation replaces the page number with a frame number and leaves the offset alone. With 4 KiB pages the offset is the low 12 bits.

**Why one flat table fails.** A 48-bit address space has 2^36 pages of 4 KiB. With an 8-byte entry each, a flat table per process would be 2^36 × 8 bytes = 512 GiB. Nobody has that, and most of it would describe unused space. So the table is a **tree**: a **page table** is one 4 KiB page holding 512 entries of 8 bytes, and 512 = 2^9, so each level consumes 9 bits of the address.

**x86-64 with four levels.** Bits 47 to 39 index the top table (called PML4 in Intel documents, PGD in Linux), bits 38 to 30 the next (PDPT, Linux PUD), bits 29 to 21 the next (PD, Linux PMD), bits 20 to 12 the last (PT) and bits 11 to 0 are the offset. A register (`CR3`) holds the physical address of the top table, and the kernel switches it on a context switch between processes. Each entry holds the next table's frame number plus flag bits: present, writable, user, accessed, dirty, no-execute. Only levels that cover addresses in use exist, which is why a tiny process needs only a few kilobytes of tables.

**Translate by hand.** This Python splits an address exactly the way the hardware does:

```python
def walk(va):
    off  = va & 0xFFF
    pt   = (va >> 12) & 0x1FF
    pd   = (va >> 21) & 0x1FF
    pdpt = (va >> 30) & 0x1FF
    pml4 = (va >> 39) & 0x1FF
    print(f"{va:#018x}: PML4={pml4} PDPT={pdpt} PD={pd} PT={pt} offset={off:#x}")
walk(0x00007F1234567890)
walk(0x0000000000401000)
walk(0x00007FFD12345FF8)
```

```text
0x00007f1234567890: PML4=254 PDPT=72 PD=418 PT=359 offset=0x890
0x0000000000401000: PML4=0 PDPT=0 PD=2 PT=1 offset=0x0
0x00007ffd12345ff8: PML4=255 PDPT=500 PD=145 PT=325 offset=0xff8
```

Read the first line as the hardware would: take entry 254 of the top table to find a PDPT; its entry 72 gives a PD; that table's entry 418 gives a PT; entry 359 of that gives the frame number; add offset `0x890`. That is **four memory reads just to translate**, plus one for the data itself. Addresses near each other share the upper levels, which is why the **TLB** (next topic) works so well. The low address `0x401000` (where a traditional non-PIE binary's code sits) lives under PML4 entry 0, while stacks near `0x7ffd...` live under entry 255, the top of the lower half.

**Other architectures.**

| | Page size | Levels | Virtual address bits |
|---|---|---|---|
| x86-64, classic | 4 KiB | 4 | 48 |
| x86-64, 5-level (LA57) | 4 KiB | 5 | 57 |
| ARM64 Linux servers | 4 KiB (16 KiB or 64 KiB kernels exist) | 4 | 48 |
| Apple silicon macOS | 16 KiB | set by Apple | set by Apple |

On our Mac, `sysconf(_SC_PAGESIZE)` printed 16384, the size macOS uses on Apple silicon. On the Ubuntu VM, `getconf PAGESIZE` printed 4096. Page size is a build-time choice of the kernel and a trade-off: larger pages mean fewer table entries and TLB misses but more waste (internal fragmentation) and coarser sharing.

> **Pitfall:** Page-size assumptions leak into code. Hard-coding 4096 breaks on Apple silicon and on 64 KiB-page ARM kernels. Always ask the system (`sysconf(_SC_PAGESIZE)`, `getconf PAGESIZE`, Python's `mmap.PAGESIZE`).

> **Tip:** The kernel documentation has the exact Linux address-space layouts per architecture (`docs.kernel.org/arch/x86/x86_64/mm.html`, `docs.kernel.org/arch/arm64/memory.html`). They show the canonical user/kernel split in hex; read one once.

::: deeper
**Page-table entry contents.** Besides the frame number, an x86-64 entry has: Present, Read/Write, User/Supervisor, Accessed (set by hardware on any access), Dirty (set on write), and NX (no execute). The kernel uses Accessed and Dirty for page replacement (clock) and for knowing which file pages need writeback. Unused bits hold swap location or other software state when Present is 0: a non-present entry is free for the kernel to reuse, which is how swapped-out pages remember where they are.

**Canonical addresses.** With 48 bits implemented, bits 63 to 48 must equal bit 47, or the CPU faults. So the valid ranges are the low half (user, 0 to 0x00007fffffffffff) and the high half (kernel). The hole in the middle is why user pointers on Linux x86-64 never exceed `0x00007fff...`.

**Huge pages skip levels.** An entry at the PD level can point directly at a 2 MiB frame instead of a PT, and an entry at the PDPT level at a 1 GiB frame. That removes a level from the walk and lets one TLB entry cover far more memory (see "Huge pages and NUMA memory placement").

**Page tables take memory, too.** `PageTables` in `/proc/meminfo` and `VmPTE` in `/proc/PID/status` show it. A process with a huge, sparse address space may be cheap; a process with many small scattered mappings or a giant fully touched heap needs many tables. Forking a process that uses 100 GiB means copying or at least sharing its page tables, which is one reason `fork` of huge processes has a noticeable latency.

**Hardware walkers and inverted tables.** On x86-64 and ARM64 the MMU walks the tables itself. Other designs (older MIPS, SPARC) trap to software on a TLB miss. Some systems use hashed or inverted page tables (PowerPC, classic) which index by frame rather than page. Interview questions sometimes ask about them; know the idea, not the details.

> **Interview:** "How does multi-level paging save memory?" A single-level table needs an entry for every page of the address space, even unused ones. A multi-level table allocates lower-level tables only for regions that are actually mapped, so sparse address spaces (code at the bottom, stack at the top, huge empty gap) cost a few kilobytes instead of hundreds of gigabytes. The price is more memory accesses per translation, which the TLB hides.

> **Interview:** "How many memory accesses does one load take with 4-level paging and no TLB?" Five: one read for each of four page-table levels, then the data access. With a TLB hit it is one.
:::

::: check
?? A 48-bit address space, 4 KiB pages and 8-byte entries: why not use one flat table, and how many bits index each level of a 4-level table?
A flat table would have 2^36 entries × 8 bytes = 512 GiB per process. A 4 KiB table holds 512 entries, so each level is indexed by 9 bits (9 × 4 = 36) plus a 12-bit page offset.

?? What are the PML4, PDPT, PD and PT indexes of `0x00007f1234567890`?
254, 72, 418 and 359, with offset `0x890` (computed above by taking 9-bit slices of the address).

?? Why does page size matter for performance?
Bigger pages mean fewer page-table entries, shorter walks and more memory covered per TLB entry, but more wasted space inside partly used pages and coarser granularity for sharing and protection.
:::

::: resources
- Book: [OSTEP: Paging: Introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-paging.pdf) · free chapter, simple to build intuition
- Book: [OSTEP: Paging: Smaller Tables](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-smalltables.pdf) · multi-level page tables explained step by step
- Video: [MultiLevel Page Tables (BitLemon)](https://www.youtube.com/watch?v=zNPVmTGt7Ds) · animated walk through a two-level lookup
- Video: [Page Tables and MMU: how virtual memory works (BitLemon)](https://www.youtube.com/watch?v=B6tJxvYBNrU) · animation of translation
- Docs: [Page Tables (kernel.org)](https://docs.kernel.org/mm/page_tables.html) · how Linux names and lays out the levels
- Article: [What every programmer should know about memory, part 3 (LWN)](https://lwn.net/Articles/253361/) · virtual memory and page tables in depth
- Lab: [MIT 6.1810 lab: page tables](https://pdos.csail.mit.edu/6.828/2024/labs/pgtbl.html) · print and build page tables in xv6
:::

### The TLB and the real cost of address translation

::: plain
Looking up a phone number in a five-volume directory every time you make a call would be unbearable, so you keep your ten most-called numbers on a sticky note by the phone. The **translation lookaside buffer** (TLB) is that sticky note: a tiny, very fast cache inside the CPU that remembers recent virtual-to-physical translations so the page tables are rarely walked.
:::

**What it is.** The TLB is a small hardware cache of page-table entries, consulted on every instruction fetch, load and store. Hit: the physical address is available within the normal cache-lookup time. Miss: the hardware walks the page tables (up to four memory reads on x86-64, although the page-walk caches and the ordinary data caches speed it up), then fills the TLB. Real CPUs have two or three levels of TLB, with separate small L1 TLBs for instructions and data. Exact sizes vary by model; look them up for your CPU rather than memorising numbers.

**Effective access time.** If a hit costs `t_hit` and a miss costs `t_miss` (lookup plus walk) and the hit ratio is `h`:

```text
EAT = h × t_hit + (1 − h) × t_miss
```

With `t_hit` = 1 ns, `t_miss` = 20 ns and h = 99%, EAT = 1.19 ns. At h = 90% it is 2.9 ns: a 10% miss rate nearly triples access time. Programs with good **locality** (they reuse nearby addresses) get high hit ratios; programs that hop randomly across huge data do not.

**Measure it.** This C program builds a random cycle that visits one cache line in each of `pages` different pages and chases it. The amount of data touched stays small (64 bytes per page), so the only thing that grows is the number of distinct pages:

```c
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <time.h>
#include <sys/mman.h>

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec * 1e-9; }

static double chase(size_t pages, size_t page) {
    char *buf = mmap(NULL, pages * page, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    size_t *order = malloc(pages * sizeof *order);
    for (size_t i = 0; i < pages; i++) order[i] = i;
    for (size_t i = pages - 1; i > 0; i--) { size_t j = rand() % (i + 1); size_t t = order[i]; order[i] = order[j]; order[j] = t; }
    /* each page's slot is at a different cache-line offset, to avoid cache-set conflicts */
    #define SLOT(k) ((void **)(buf + (size_t)(k) * page + ((size_t)(k) % (page / 64)) * 64))
    for (size_t i = 0; i < pages; i++) *SLOT(order[i]) = SLOT(order[(i + 1) % pages]);
    void **p = SLOT(order[0]);
    size_t steps = 20000000;
    for (size_t i = 0; i < 1000000; i++) p = *p;      /* warm up */
    double t0 = now();
    for (size_t i = 0; i < steps; i++) p = *p;
    double dt = now() - t0;
    if (p == NULL) puts("?");
    munmap(buf, pages * page); free(order);
    return dt / steps * 1e9;
}

int main(void) {
    size_t page = (size_t)sysconf(_SC_PAGESIZE);
    printf("page size %zu bytes\n", page);
    printf("%8s %12s %10s\n", "pages", "touched", "ns/access");
    for (size_t pages = 16; pages <= 131072; pages *= 4)
        printf("%8zu %9zu KiB %10.2f\n", pages, pages * 64 / 1024, chase(pages, page));
    return 0;
}
```

Compile with `clang -O2 -Wall -o tlb tlb.c`. Result on the Apple silicon Mac used for this guide:

```text
page size 16384 bytes
   pages      touched  ns/access
      16         1 KiB       0.93
      64         4 KiB       0.93
     256        16 KiB       0.93
    1024        64 KiB       2.84
    4096       256 KiB      17.19
   16384      1024 KiB      17.53
   65536      4096 KiB      19.33
```

Up to 256 pages every access costs under a nanosecond; at 1024 pages it starts to climb, and from 4096 pages on it is about 17 ns, roughly 18 times slower, although the data that is touched is only 256 KiB and fits in a cache. The step pattern is the TLB running out of entries, with the cost of a page walk showing up as the extra nanoseconds. Your numbers will differ with the CPU, the OS and background load, but the shape (flat, then a cliff) is typical. This is a simple experiment, not a precise measurement of TLB sizes.

> **Pitfall:** Do not read one benchmark as a spec. Cache effects, prefetching and the operating system's own page-size choices mix in. Use it to see *that* translation has a cost, not to quote exact hardware numbers.

> **Tip:** Many data systems are TLB-bound without knowing it: hash joins and large hash maps touch random pages. Huge pages (2 MiB on x86-64) cut TLB misses dramatically for them, which is why databases and the JVM (`-XX:+UseTransparentHugePages`) experiment with them.

::: deeper
**Context switches and the TLB.** A TLB entry is only valid for the address space that created it. The old approach flushed the whole TLB on every switch between processes, so the new process started cold. Modern CPUs tag entries with an address-space identifier (PCID on x86-64, ASID on ARM) so entries from several processes can coexist and a switch does not flush. Threads of one process share an address space, so switching between them does not flush at all. That is one concrete reason thread switches are cheaper than process switches, a favourite interview topic.

**TLB shootdowns.** If a multi-threaded process calls `munmap` or changes permissions, other CPUs may hold stale translations. The kernel sends inter-processor interrupts so each CPU drops the entry. This "shootdown" costs microseconds and scales badly on many-core machines, a hidden cost of frequent `mmap`/`munmap` in multi-threaded programs (which is one reason allocators keep memory rather than returning it immediately).

**Reach.** TLB reach is entries × page size. With 4 KiB pages, 1,500 entries cover 6 MiB; with 2 MiB pages, 3 GiB. Workloads with large working sets gain from bigger pages.

**Virtual machines make it worse.** A guest's virtual address goes through the guest page tables, then the hypervisor's nested tables. A full miss can need dozens of memory references. That is why hypervisors and cloud providers care about huge pages for guests.

> **Interview:** "What is a TLB and what happens on a context switch?" The TLB caches recent virtual-to-physical translations. Entries belong to one address space, so switching processes either flushes it or relies on ASID/PCID tags so the new process cannot use the old one's entries. A thread switch within a process keeps the address space and the TLB.

> **Interview:** "Why are huge pages good for databases?" One TLB entry covers 2 MiB instead of 4 KiB, so random access over gigabytes causes far fewer misses, and the page walk is one level shorter. The costs are memory waste, allocation latency (the kernel must find 2 MiB of contiguous memory) and compaction stalls.
:::

::: check
?? A TLB hit takes 1 ns, a miss 100 ns and the hit ratio is 98%. What is the effective access time?
0.98 × 1 + 0.02 × 100 = 2.98 ns.

?? Why is switching between threads of one process cheaper than switching between processes?
Threads share an address space, so the page tables and TLB contents stay valid. A process switch changes the address space (CR3 on x86-64) and, without ASID/PCID tags, flushes the TLB; even with tags the new process starts with fewer warm entries and a cold CPU cache.

?? What is a TLB shootdown?
When a mapping changes in a multi-threaded process, the kernel must invalidate stale entries in the TLBs of other CPUs that run the same address space. It does so with inter-processor interrupts, which is slow on machines with many cores.
:::

::: resources
- Book: [OSTEP: Paging: Faster Translations (TLBs)](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-tlbs.pdf) · the clearest free chapter on TLBs
- Video: [Virtual Memory: 11 TLB Example (David Black-Schaffer)](https://www.youtube.com/watch?v=95QpHJX55bM) · a worked TLB example, slowly
- Video: [Translation Lookaside Buffer in Operating System (Gate Smashers)](https://www.youtube.com/watch?v=Z2T2vnyZl0o) · exam-style theory on hit ratio and EAT
- Article: [What every programmer should know about memory (Drepper)](https://www.akkadia.org/drepper/cpumemory.pdf) · section 4 covers virtual memory and the TLB in depth
- Article: [Translation lookaside buffer (Wikipedia)](https://en.wikipedia.org/wiki/Translation_lookaside_buffer) · sizes, tags and flushing in one page
- Docs: [Transparent Hugepage Support (kernel.org)](https://docs.kernel.org/admin-guide/mm/transhuge.html) · the Linux feature that reduces TLB misses
- Docs: [Addressing architectural differences in your macOS code (Apple)](https://developer.apple.com/documentation/apple-silicon/addressing-architectural-differences-in-your-macos-code) · why Apple silicon uses 16 KiB pages
:::

### Page faults, demand paging and copy-on-write

::: plain
A library does not put every book on your desk when you join. It hands you a card, and only when you ask for a specific book does a librarian fetch it. A **page fault** is the asking: your program touches a page that is not on the desk yet, the kernel fetches or prepares it, and your program carries on without knowing it waited. **Copy-on-write** is the library giving two readers the same copy and only photocopying a page when one of them starts scribbling in it.
:::

**A fault is not (always) an error.** When the MMU cannot translate an address, or the access is not allowed, it raises a **page fault** exception. The kernel's fault handler looks at the process's list of valid regions (VMAs, shown in `/proc/PID/maps`) and decides:

| Situation | What the kernel does | Name |
|---|---|---|
| Anonymous page never touched | Allocate a zeroed frame, map it | **Minor fault** (demand-zero) |
| File page already in the page cache | Map that frame | **Minor fault** |
| File page not in cache, or page swapped out | Start disk I/O, sleep the process, then map | **Major fault** |
| Write to a page shared copy-on-write | Copy the frame, map the private copy writable | Minor fault (COW) |
| Address in no valid region, or wrong permission | Send `SIGSEGV` to the process | **Invalid fault** (segmentation fault) |

[[fig:mem_fault]]

**Demand paging.** The kernel does not load a whole program or allocate a whole heap at start-up. It sets up the mappings and lets faults fill them in as the code actually runs. Starting a 2 GB executable is fast because only the touched pages are ever read. The cost is a fault per first touch, typically around a microsecond or less for a minor fault and milliseconds for a major fault from disk.

**Measuring on a Mac.** This program maps 256 MiB, touches every page, touches them again, then forks and lets the child write to a quarter of the pages:

```c
#include <stdio.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/wait.h>

static long minflt(void) { struct rusage r; getrusage(RUSAGE_SELF, &r); return r.ru_minflt; }

int main(void) {
    long page = sysconf(_SC_PAGESIZE);
    size_t n = 256UL * 1024 * 1024;
    printf("page size: %ld bytes\n", page);
    long f0 = minflt();
    char *p = mmap(NULL, n, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    long f1 = minflt();
    printf("after mmap of 256 MiB:   %ld new faults\n", f1 - f0);
    for (size_t i = 0; i < n; i += page) p[i] = 1;
    long f2 = minflt();
    printf("after touching each page: %ld new faults (expected %zu)\n", f2 - f1, n / page);
    for (size_t i = 0; i < n; i += page) p[i] = 2;
    printf("second pass:              %ld new faults\n", minflt() - f2);
    fflush(stdout);                       /* flush before fork, or the child repeats the buffer */
    pid_t pid = fork();
    if (pid == 0) {
        long c0 = minflt();
        for (size_t i = 0; i < n / 4; i += page) p[i] = 3;    /* write to a quarter of the pages */
        printf("child wrote %zu pages: %ld faults\n", n / 4 / page, minflt() - c0);
        fflush(stdout); _exit(0);
    }
    waitpid(pid, NULL, 0);
    printf("parent still sees p[0] = %d\n", p[0]);
    return 0;
}
```

```text
page size: 16384 bytes
after mmap of 256 MiB:   0 new faults
after touching each page: 16384 new faults (expected 16384)
second pass:              0 new faults
child wrote 4096 pages: 4096 faults
parent still sees p[0] = 2
```

One fault per page on first touch, none afterwards. After `fork` the child's writes each faulted once, because each write hit a page shared with the parent: the kernel copied the frame. The parent's view is unchanged (`p[0] = 2`, not 3). `/usr/bin/time -l ./faults` on macOS reports the same thing in its "page reclaims" (minor) and "page faults" (major) lines.

**The same on Linux.** Python's `resource.getrusage` exposes `ru_minflt` and `ru_majflt`. Run on the Ubuntu VM with 4 KiB pages:

```text
anonymous, first touch of 16384 pages  (minor, major) = (16384, 0)
anonymous, second pass                      (minor, major) = (0, 0)
file-backed libc (420 pages, already cached)  (minor, major) = (27, 0)
child wrote 4096 shared-after-fork pages   (minor, major) = (4162, 0)
```

Two lessons. First, a file mapping that is already in the page cache costs *minor* faults, and far fewer than one per page (27 faults for 420 pages here): Linux "faults around", mapping a group of neighbouring cached pages on each fault (16 pages or 64 KiB by default on many kernels; treat the exact value as a tunable). Second, the child's 4,096 writes cost 4,162 faults: the remainder is most likely the interpreter's own activity. (macOS counts first-touch faults on file mappings as major faults even when the data was cached, which you can see with `getrusage`; Linux would call them minor.)

**Copy-on-write (COW).** When `fork` creates a child, the kernel does not copy the parent's memory. It copies the page tables, marks all writable private pages read-only in both, and lets the processes share frames. The first write by either process faults; the handler copies that one page, maps the private copy writable and lets the write retry. `fork` followed by `exec` (a shell launching `ls`) therefore copies almost nothing. Redis exploits this for snapshots: it forks, the child walks the frozen view of memory and writes it to disk, and the parent keeps serving writes; only the pages the parent changes during the snapshot get copied. The practical consequence: a snapshot under heavy write load can need up to twice the memory, which is why the Redis guide recommends overcommit mode 1.

> **Pitfall:** A "segmentation fault" is just an invalid page fault, turned into `SIGSEGV`. Common causes are dereferencing `NULL` or a dangling pointer, writing to a string literal, and stack overflow from deep recursion. It is a *protection* mechanism that worked.

> **Tip:** To see whether a slow program is faulting, watch `ps -o min_flt,maj_flt -p PID` on Linux, `/usr/bin/time -v cmd` on Linux or `/usr/bin/time -l cmd` on macOS, and `vmstat 1`. Many major faults per second means disk I/O from paging or cold file data, and is the signature of memory pressure.

::: deeper
**The handler in more detail.** On x86-64 the faulting address is in `CR2` and the error code says read or write, user or kernel, present or not. Linux looks up the VMA; if none covers the address (and it is not the stack growing), it is an invalid access. If the VMA allows the access, `handle_mm_fault` walks the levels, allocating missing page-table pages, and calls the right path: `do_anonymous_page`, `do_read_fault`/`do_fault` for file pages, `do_swap_page`, or `do_wp_page` for write-protect (COW). Not needed for interviews, but useful for reading `perf` output and kernel stack traces.

**Other uses of faults.** `userfaultfd` lets user space handle faults itself (live migration of VMs, some garbage collectors). `madvise(MADV_DONTNEED)` drops pages so the next touch faults in fresh zero pages. `mlock` pins pages so they never fault from swap, which some latency-sensitive databases use. The zero page: reading an untouched anonymous page can map one shared read-only zero frame and allocate a real one only on write.

**COW and memory accounting.** After a fork, RSS of parent and child both count the shared pages, so summing RSS across processes double-counts. PSS (proportional set size, see "Reading memory numbers") divides shared pages among the sharers. In containers, COW pages are charged to the cgroup that first allocated them.

**Vfork and posix_spawn.** `fork` of a process with a huge address space still costs time (it copies page tables). `posix_spawn` and `vfork` avoid that for the common fork-then-exec pattern, and Python's `subprocess` uses them where it can.

> **Interview:** "Minor vs major page fault?" A minor fault is resolved without disk I/O: a zero page for anonymous memory, a page already in the page cache, or a COW copy. A major fault needs I/O: reading the page from a file or from swap, so the process sleeps for milliseconds. Major faults are the ones that hurt.

> **Interview:** "How does fork work so fast, and what is copy-on-write?" `fork` duplicates the page tables, not the memory. Private writable pages are marked read-only in both processes. When either writes, the fault handler copies just that page. Only pages that are written are ever duplicated.
:::

::: check
?? A process calls `mmap` for 1 GiB of anonymous memory and reads nothing. How many page faults does the call cause, and how much RAM does it use?
No faults and essentially no RAM: only a mapping is recorded. RAM is used (one frame per page) when the pages are touched.

?? What is the difference between a page fault and a segmentation fault?
A page fault is the hardware exception when a translation is missing or not permitted, and it is usually handled silently (demand paging, COW, swap-in). A segmentation fault is the outcome when the kernel finds the access invalid, no mapping or wrong permission, and sends `SIGSEGV`.

?? After `fork`, the parent has 2 GB resident. Roughly how much extra RAM does the child need immediately, and what determines the growth?
Almost none (its page tables and a few structures). It grows by one page for every distinct page either process writes to.
:::

::: resources
- Book: [OSTEP: Beyond Physical Memory: Mechanisms](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-beyondphys.pdf) · page faults and swapping mechanisms
- Lab: [MIT 6.1810 lab: Copy-on-Write fork for xv6](https://pdos.csail.mit.edu/6.828/2024/labs/cow.html) · implement COW yourself in a teaching kernel
- Video: [Page Faults (MIT 6.004)](https://www.youtube.com/watch?v=RrZ8-1w7iok) · short lecture on what the fault handler does
- Video: [CS 134 OS: Copy-On-Write Fork (Neil Rhodes)](https://www.youtube.com/watch?v=ViUwLytKzTY) · lecture on how COW fork is implemented
- Article: [How much memory is my process using? (Julia Evans)](https://jvns.ca/blog/2016/12/03/how-much-memory-is-my-process-using-/) · page faults, RSS and shared pages in plain words
- Docs: [fork(2) man page](https://man7.org/linux/man-pages/man2/fork.2.html) · exactly what is and is not copied
- Docs: [getrusage(2) man page](https://man7.org/linux/man-pages/man2/getrusage.2.html) · `ru_minflt` and `ru_majflt`, the counters used above
:::

### Page replacement: LRU, clock and thrashing

::: plain
Your desk holds only ten books. When you need an eleventh, you must put one back on the shelf. The best choice is the book you will not need for the longest time, but you cannot see the future, so you guess from the past: put back the one you have not touched for longest. **Page replacement** is how the kernel decides which page to evict when RAM is full. If the desk is too small for what you are doing, you spend all your time swapping books and get no work done. That is **thrashing**.
:::

**The problem.** RAM is full and a page must be brought in. The kernel must evict a page: write it out if it is dirty (changed) and not backed by an unchanged file, then reuse its frame. A good policy minimises future faults. Policies are compared by counting faults on a **reference string**, the sequence of pages a program touches.

**The algorithms.**

| Algorithm | Evicts | Strength | Weakness |
|---|---|---|---|
| **Optimal (OPT/MIN)** | The page used furthest in the future | Lowest possible faults; a yardstick | Needs the future, impossible in practice |
| **FIFO** | The oldest page in memory | Trivial | May evict a hot page; suffers Belady's anomaly |
| **LRU** | The least recently used page | Follows locality, no anomaly | Exact LRU needs a timestamp or list update on every access, too costly in hardware |
| **Clock (second chance)** | First page whose accessed bit is 0, clearing bits as the hand sweeps | Cheap approximation of LRU | Coarse; needs a hardware accessed bit |
| **LFU / NFU** | Least frequently used | Good for stable hot sets | Old popular pages linger |

**Run them.** This Python simulates four policies on the classic reference string:

```python
from collections import OrderedDict, deque

def fifo(refs, k):
    frames, q, faults = set(), deque(), 0
    for r in refs:
        if r not in frames:
            faults += 1
            if len(frames) == k: frames.remove(q.popleft())
            frames.add(r); q.append(r)
    return faults

def lru(refs, k):
    frames, faults = OrderedDict(), 0
    for r in refs:
        if r in frames: frames.move_to_end(r)
        else:
            faults += 1
            if len(frames) == k: frames.popitem(last=False)
            frames[r] = True
    return faults

def clock(refs, k):
    slots, ref, hand, faults = [None] * k, [0] * k, 0, 0
    for r in refs:
        if r in slots: ref[slots.index(r)] = 1; continue
        faults += 1
        while ref[hand]:                 # give referenced pages a second chance
            ref[hand] = 0; hand = (hand + 1) % k
        slots[hand], ref[hand] = r, 1
        hand = (hand + 1) % k
    return faults

def opt(refs, k):
    frames, faults = set(), 0
    for i, r in enumerate(refs):
        if r in frames: continue
        faults += 1
        if len(frames) == k:
            def next_use(p):
                try: return refs.index(p, i + 1)
                except ValueError: return float("inf")
            frames.remove(max(frames, key=next_use))
        frames.add(r)
    return faults

refs = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5]
print("reference string:", refs)
print("frames  FIFO  LRU  Clock  OPT")
for k in (3, 4):
    print(f"{k:>6} {fifo(refs,k):>5} {lru(refs,k):>4} {clock(refs,k):>6} {opt(refs,k):>4}")
```

```text
reference string: [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5]
frames  FIFO  LRU  Clock  OPT
     3     9   10      9    7
     4    10    8     10    6
```

Read the table. OPT is always best (7 and 6 faults). LRU with 3 frames is 10 but drops to 8 with 4 frames, as you would hope. **FIFO gets worse with more memory: 9 faults with 3 frames, 10 with 4.** That is **Belady's anomaly**, and our simple clock behaves like FIFO on this string so it shows it too. LRU, OPT and other **stack algorithms** (the set of pages kept with n frames is always a subset of those kept with n+1) can never show the anomaly.

**Working sets and thrashing.** A program's **working set** is the set of pages it used in its recent past. Programs show **locality**: they stay in a small set of pages for a while, then move. If a process gets fewer frames than its working set, it faults constantly: each fault evicts a page it needs next, so it runs at disk speed. If many processes do this at once, the system spends its time paging and the CPU sits idle waiting for I/O: **thrashing**. Symptoms: high `si`/`so` or `bi`/`bo` in `vmstat`, high `wa`, a machine that is "up" but unresponsive. The fixes are to add memory, reduce the number of processes or their memory (lower concurrency, smaller Spark partitions and executors), or use load shedding. Adding more threads or processes makes it worse.

> **Pitfall:** High memory *use* is not thrashing. Linux is supposed to use free RAM for the page cache. Look at fault *rates*, swap activity and pressure stall information, not at the used/free columns.

> **Tip:** Linux exposes memory pressure directly. On the Ubuntu VM, `cat /proc/pressure/memory` printed `some avg10=0.00 avg60=0.00 avg300=0.00 total=503` and a `full` line. **PSI** (pressure stall information) reports the share of time tasks were stalled waiting for memory; sustained non-zero `some` or any `full` is the honest measure of thrashing.

::: deeper
**What Linux actually does.** Linux does not run textbook LRU. Historically it kept two lists per memory zone, **active** and **inactive**, for anonymous and for file pages, and moved pages between them using the accessed bit, approximating LRU with clock-like scanning (`kswapd` reclaims in the background when free memory falls below a watermark; allocations that cannot wait do **direct reclaim**). Newer kernels have the **multi-generational LRU** (MGLRU), which tracks several generations of page age and was designed to make better choices cheaply on large machines. It is a build-time option with a runtime switch; the Ubuntu 24.04 VM here reports `/sys/kernel/mm/lru_gen/enabled` as `0x0001`, meaning it is on. Clean file pages are cheapest to evict (just drop them); dirty ones need writeback first; anonymous pages need swap space, or they cannot be evicted at all.

**Global vs local replacement.** Global replacement picks a victim from all processes' pages; local picks from the faulting process's own frames. Linux is global but cgroups add per-group limits: a container over its `memory.max` reclaims from *its own* pages first.

**The optimal algorithm is a benchmark.** OPT's value is as a lower bound in simulations. Belady published the anomaly in 1969 with FIFO. The **clock** algorithm (second chance) needs only one accessed bit per page and a circular list, which is why it, or variants of it, are in real kernels.

**Anti-patterns that defeat LRU.** A sequential scan over a file larger than memory evicts everything useful (each page is used once, then never again). Databases therefore use scan-resistant variants (LRU-K, 2Q, ARC) and Linux's active/inactive split gives new pages a probation period. This is also the classic reason a big `cp` or backup can slow a server: it pushes useful pages out of the page cache (tools like `nocache` or `posix_fadvise(DONTNEED)` avoid it).

> **Interview:** "What is Belady's anomaly?" With FIFO replacement, giving a process more frames can increase page faults. The classic string 1,2,3,4,1,2,5,1,2,3,4,5 gives 9 faults with 3 frames and 10 with 4. LRU and optimal do not suffer it because they are stack algorithms.

> **Interview:** "What is thrashing and how do you detect and fix it?" The system spends more time moving pages than running code because processes' working sets do not fit in RAM. Detect: high paging and I/O wait, low CPU use, PSI memory `full`. Fix: less concurrency or smaller footprint, more RAM, or a better working-set policy.
:::

::: check
?? Why is exact LRU rarely implemented in hardware and kernels?
It needs an update on every memory access (a timestamp or a reordered list), which is far too expensive. Kernels approximate it with the accessed bit and a clock-style scan or generation lists.

?? For reference string 1,2,3,1,2,3 with 3 frames, how many faults do FIFO and OPT give?
3 each: the three cold misses, then every access hits.

?? A server shows all RAM in use, low CPU use, `wa` at 60 and constant swap in and out. Is this just a full page cache?
No. A full page cache is normal and shows no swapping. Heavy swap traffic with high I/O wait is thrashing: the working sets exceed RAM.
:::

::: resources
- Book: [OSTEP: Beyond Physical Memory: Policies](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-beyondphys-policy.pdf) · OPT, FIFO, LRU, clock and thrashing, with figures
- Video: [Lecture 11: Page Allocation and Replacement (CS 162, UC Berkeley)](https://www.youtube.com/watch?v=LsRXYEc-yDM) · a full university lecture
- Video: [Belady's Anomaly in FIFO (Gate Smashers)](https://www.youtube.com/watch?v=pR1uhp--COc) · the worked example step by step
- Video: [What is Thrashing (Gate Smashers)](https://www.youtube.com/watch?v=IyWaK8pbN6A) · working sets and page-fault frequency in exam style
- Docs: [Multi-Gen LRU (kernel.org)](https://docs.kernel.org/admin-guide/mm/multigen_lru.html) · Linux's newer reclaim design and its switches
- Docs: [PSI: Pressure Stall Information (kernel.org)](https://docs.kernel.org/accounting/psi.html) · how to measure memory, CPU and I/O stalls
- Article: [Page replacement algorithm (Wikipedia)](https://en.wikipedia.org/wiki/Page_replacement_algorithm) · the full family, with the history
:::

### Swap, zram and memory compression

::: plain
Swap is the spare room in the basement. When your bedroom (RAM) is full, you move things you have not used lately down there. It is roomy but slow to fetch from. **zram** and **zswap** are like vacuum-packing your clothes first: you still pay a bit of effort to pack and unpack, but what you store takes far less space and you avoid the long trip to the basement (the disk).
:::

**What swap is.** Swap is disk space (a partition or a file) where the kernel can put **anonymous** pages (heap, stack: memory with no file behind it) that are not being used, freeing their frames. Clean file-backed pages do not need swap: they can simply be dropped and re-read from their file. When a swapped page is touched again, a major fault reads it back.

**When swap helps.**

- Rarely used anonymous memory (a daemon that initialised and sleeps) gets moved out, leaving RAM for the page cache, which is usually more valuable.
- It gives the kernel time and room to react to a memory spike instead of killing something at once.
- Hibernation needs it.

**When swap hurts.** If the *active* working set does not fit, pages swap in and out continuously (thrashing) and the machine crawls instead of failing fast. For latency-sensitive services (databases, Kafka brokers, Elasticsearch) a process that is half swapped out is often worse than one that crashed and restarted, which is why guides for those systems say to disable swap or set `vm.swappiness` very low. Kubernetes has traditionally required swap to be off on nodes; check your version's documentation, because swap support has been evolving.

**Tuning: `vm.swappiness`.** This sysctl defines the relative cost the kernel assumes for swapping versus dropping file cache. The kernel documentation describes it as a value between 0 and 200; it is not a percentage of memory. The default is 60. On the Ubuntu VM:

```text
$ sysctl vm.swappiness
vm.swappiness = 60
$ swapon --show
$                      (empty: no swap configured)
$ free -m
               total        used        free      shared  buff/cache   available
Mem:            5911         427        4996           0         635        5483
Swap:              0           0           0
```

This VM has no swap at all, and `pswpin`/`pswpout` in `/proc/vmstat` were both 0 since boot, so it has never swapped. On a Mac, `sysctl vm.swapusage` printed `total = 0.00M used = 0.00M free = 0.00M (encrypted)` at the time of checking: macOS creates swap files on demand, and compresses inactive memory first.

**Compressed memory.** Instead of writing a page to slow disk, compress it and keep it in RAM. Two Linux designs:

| | zram | zswap |
|---|---|---|
| What it is | A RAM-backed **block device** that compresses what is written to it | A compressed **cache in front of a real swap device** |
| Use as | You create `/dev/zram0`, `mkswap` it and `swapon` it, often with higher priority | Enable once; pages are compressed into a pool before going to the real swap |
| Needs disk swap? | No | Yes (it spills to it when the pool is full) |
| Typical users | Laptops, small VMs, Android, ChromeOS | Servers that want swap with less I/O |

A typical zram setup looks like this (these commands require root and a kernel with zram; **not run here**, because this VM has no zram device: `ls /dev/zram*` reported no such file):

```bash
sudo modprobe zram
echo zstd | sudo tee /sys/block/zram0/comp_algorithm
echo 2G   | sudo tee /sys/block/zram0/disksize
sudo mkswap /dev/zram0 && sudo swapon -p 100 /dev/zram0
zramctl                       # shows data size versus compressed size
```

The compression ratio depends entirely on the content: text and sparse heaps shrink well, already-compressed data (Parquet, JPEG) barely shrinks. `zramctl` shows the real ratio on your workload.

> **Pitfall:** "Swap used" is not a problem by itself. A few hundred MB of cold pages in swap is healthy. The problem is *swap activity*: watch `si`/`so` in `vmstat 1` (pages swapped in and out per second), not the size.

> **Tip:** On a database or streaming host, pair "swap off or small" with a memory limit or monitoring that alerts early. Without swap the OOM killer is your safety net; with swap it is the disk. Decide which failure mode you prefer.

::: deeper
**Swap and cgroups.** With cgroup v2 each group has `memory.swap.max`. In the container test used later in this section, `docker run --memory=64m --memory-swap=64m` produced `memory.swap.max = 0` (no swap allowed beyond the memory limit), while `--memory=64m` alone produced `memory.swap.max = 67108864` (Docker's default allows swap equal to the memory limit if the host has it). Setting `--memory-swap` equal to `--memory` disables swap for the container.

**Swap on SSDs.** Modern SSDs make swap tolerable, but swap writes cost endurance and random reads still hurt latency. Swap files are as good as partitions on current kernels (they cannot be sparse, and on some filesystems like btrfs need special handling).

**Reading swap-related fields.** `/proc/meminfo`: `SwapTotal`, `SwapFree`, `SwapCached` (pages that are both in RAM and a swap slot). `/proc/PID/status`: `VmSwap`. `/proc/vmstat`: `pswpin`, `pswpout`. The `smem` tool and `smaps` can show per-process swap.

**Why swappiness 0 is not "never swap".** It tells the kernel to strongly prefer dropping file cache, but under real pressure it will still swap to avoid OOM. To forbid swap use `swapoff -a` or a cgroup limit of zero.

**macOS and Windows.** macOS compresses idle pages in memory and uses dynamic swap files; the Activity Monitor "memory pressure" graph summarises it. Windows has a page file and a compressed memory store.

> **Interview:** "Should production servers have swap?" It depends. A small swap or zram helps absorb spikes and moves cold anonymous pages out so the page cache gets RAM, which improves general performance. But latency-critical databases usually run with little or no swap and rely on limits plus alerting, because a swapped-out heap causes unpredictable stalls. The key metric is swap in/out rate, not swap size.

> **Interview:** "zram vs zswap?" zram is a compressed block device you use as swap. zswap is a compressed cache in front of an existing disk swap. Both trade CPU for less I/O and more effective memory.
:::

::: check
?? Which pages can be swapped out, and which are just dropped?
Anonymous pages (heap, stack) have no file behind them, so they must be written to swap. Clean file-backed pages are dropped and re-read from their file if needed. Dirty file pages are written back to their file first.

?? `free -m` shows 2 GB of swap used but `vmstat` shows `si` and `so` at 0. Is there a problem?
Probably not. Cold pages were swapped out earlier and are not being touched. Problems show as sustained non-zero swap-in and swap-out rates.

?? How is zram different from zswap?
zram is a compressed RAM block device that you configure as swap and that needs no disk. zswap compresses pages into a RAM pool in front of a real swap device and writes to it when the pool fills.
:::

::: resources
- Video: [Using zram and zswap in Linux](https://www.youtube.com/watch?v=RGVt16xiERc) · setup and the difference between the two
- Video: [Swap on Linux: when, how and why (Renegade Bit)](https://www.youtube.com/watch?v=kyMsIZZn9bw) · practical sizing advice
- Docs: [zram: compressed RAM-based block devices (kernel.org)](https://docs.kernel.org/admin-guide/blockdev/zram.html) · the sysfs knobs
- Docs: [zswap (kernel.org)](https://docs.kernel.org/admin-guide/mm/zswap.html) · how the compressed cache works and how to enable it
- Docs: [Documentation for /proc/sys/vm (kernel.org)](https://docs.kernel.org/admin-guide/sysctl/vm.html) · `swappiness` and every other VM sysctl
- Article: [Swap (Arch Wiki)](https://wiki.archlinux.org/title/Swap) · partitions, files, priorities and swappiness, clearly written
- Article: [Zram (Arch Wiki)](https://wiki.archlinux.org/title/Zram) · step-by-step zram setup
:::

## Memory in a running Linux system

The first group was theory you can reason about on paper. This group is what you meet at a terminal: the shape of a real process, the library that hands out memory (`malloc`), the system call behind most of it (`mmap`), the big-page and multi-socket details that matter for databases, the numbers the tools print, and the moment the kernel gives up and kills something.

[[fig:mem_layout]]

The figure above is the map for the next topics: code and data low, heap growing up, a middle region full of `mmap` mappings, and a stack growing down. Every tool in this group (`/proc/PID/maps`, `pmap`, `smem`, `free`) is a different way of reading that one map.

### The layout of a Linux process: stack, heap, mmap regions and brk

::: plain
Think of a long street numbered from 1 upwards. The town plants the shops (your program's code and fixed data) at the low numbers, leaves a huge empty stretch, then builds the market stalls (shared libraries and mapped files) in the middle and the stack of plates (function calls) at the far end, stacking downwards. The **heap** is the lot right after the shops that the mayor can extend outward one plot at a time with `brk`. `/proc/PID/maps` is the town's land register.
:::

**The regions.** A process's address space is a set of **virtual memory areas** (VMAs). Each is a range of addresses with one set of permissions and one backing. From low to high on Linux:

| Region | Contents | Permissions | Backing |
|---|---|---|---|
| **Text** | Machine code of the program | `r-x` | The executable file |
| **Data** and **BSS** | Initialised and zero-initialised globals | `rw-` | File, then anonymous |
| **Heap** | Small `malloc` allocations; grows upward with `brk` | `rw-` | Anonymous |
| **mmap area** | Shared libraries, file mappings, large `malloc`s, thread stacks | various | File or anonymous |
| **Stack** | Call frames and local variables; grows downward | `rw-` | Anonymous, grown on demand |
| **vdso/vvar** | Kernel-provided pages so `gettimeofday` needs no system call | `r-x` | Kernel |
| **Kernel** | Everything in the upper half | none | Not accessible |

**See it on macOS first.** This C program prints an address from each area:

```c
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>

int initialised = 42;   /* .data */
int uninitialised;      /* .bss  */

int main(void) {
    int local = 1;
    void *small = malloc(100);
    void *big = malloc(10 * 1024 * 1024);
    void *map = mmap(NULL, 1 << 20, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    printf("code   (main)        %p\n", (void *)main);
    printf("data   (initialised) %p\n", (void *)&initialised);
    printf("bss    (uninit)      %p\n", (void *)&uninitialised);
    printf("heap   (malloc 100)  %p\n", small);
    printf("mmap   (malloc 10MB) %p\n", big);
    printf("mmap   (anon 1MB)    %p\n", map);
    printf("stack  (local)       %p\n", (void *)&local);
    return 0;
}
```

```text
code   (main)        0x104ff4548
data   (initialised) 0x104ffc000
bss    (uninit)      0x104ffc004
heap   (malloc 100)  0x105745080
mmap   (malloc 10MB) 0x7aaa404000
mmap   (anon 1MB)    0x105014000
stack  (local)       0x16ae0a948
```

Run it twice and the addresses change: **ASLR** (address-space layout randomisation) shifts each region at every start so attackers cannot rely on fixed addresses. Code, data and bss sit together at the bottom, the stack is high. macOS's `malloc` does not use `brk`, so its layout differs from Linux; the idea of separate regions is the same.

**Now on Linux.** `/proc/PID/maps` is the authoritative list. This Python script (run on the Ubuntu VM) allocates through the real glibc `malloc` using `ctypes`, then finds which mapping each address lives in:

```python
import mmap, ctypes
libc = ctypes.CDLL("libc.so.6")
libc.malloc.restype = ctypes.c_void_p
small = libc.malloc(100)
big = libc.malloc(10 * 1024 * 1024)
anon = mmap.mmap(-1, 1 << 20, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
anon_addr = ctypes.addressof(ctypes.c_char.from_buffer(anon))
targets = [("malloc(100)", small), ("malloc(10 MB)", big), ("mmap 1 MB anon", anon_addr),
           ("libc malloc()", ctypes.cast(libc.malloc, ctypes.c_void_p).value)]
maps = []
for line in open("/proc/self/maps"):
    rng, perms, off, dev, ino, *name = line.split()
    lo, hi = (int(x, 16) for x in rng.split("-"))
    maps.append((lo, hi, perms, name[0] if name else "(anonymous)"))
for label, addr in targets:
    for lo, hi, perms, name in maps:
        if lo <= addr < hi:
            print(f"{label:16} {addr:#x}  in {lo:x}-{hi:x} {perms} {name}")
```

```text
malloc(100)      0xc2c7f80  in c2af000-c396000 rw-p [heap]
malloc(10 MB)    0xf4036b8cf010  in f4036b7cf000-f4036c2d0000 rw-p (anonymous)
mmap 1 MB anon   0xf4036b7cf000  in f4036b7cf000-f4036c2d0000 rw-p (anonymous)
libc malloc()    0xf4036c6b65c0  in f4036c620000-f4036c7ba000 r-xp /usr/lib/aarch64-linux-gnu/libc.so.6
```

The addresses differ from run to run. The 100-byte block came from `[heap]`, the `brk` area, low in the address space. The 10 MiB block did not: it came from an anonymous `mmap`, far up at `0xf403...`, in the same neighbourhood as the explicit 1 MiB mapping (the kernel merged the adjacent mappings into one VMA). And `malloc` itself is *code* in the read-only `r-xp` mapping of `libc.so.6`. Each line of `/proc/PID/maps` has: address range, permissions (`r`, `w`, `x`, and `p` private or `s` shared), file offset, device, inode, and path. Anonymous mappings have no path; special names are `[heap]`, `[stack]`, `[vdso]`.

**Pmap and smaps.** `pmap -x PID` prints the same list with sizes and resident amounts. On the Ubuntu VM, for a `sleep` process:

```text
Address           Kbytes     RSS   Dirty Mode  Mapping
0000b68feb380000      20      20       0 r-x-- sleep
0000b68feb39f000       4       4       4 r---- sleep
...
total kB            2696    1672      92
```

The program's whole address space is 2,696 KiB but only 1,672 KiB are resident and 92 KiB are dirty private data. Most of what `sleep` "uses" is shared library code.

**Stack and heap limits.** The stack is limited by `ulimit -s`: 8192 KiB on the Linux VM, 8176 KiB on the Mac. Exceeding it raises `SIGSEGV` (deep recursion). Each additional thread gets its own stack, allocated with `mmap` (8 MiB of address space by default for glibc threads, touched lazily). The heap has no small fixed limit; it is bounded by address space, `ulimit -v`, overcommit and the cgroup.

> **Pitfall:** `[heap]` is not "all heap". Large `malloc`s and thread arenas live in anonymous mmap regions that show up as unlabeled `rw-p` lines. When you compare the heap that `pmap` reports with what your program allocated, count those too.

> **Tip:** `cat /proc/PID/maps | wc -l` counts mappings. A process near `vm.max_map_count` (1,048,576 on the VM above; Elasticsearch documents its own required minimum) fails `mmap` with `ENOMEM` even with RAM free. Programs that map many small files (search engines, Kafka with many partitions) need the limit raised.

::: deeper
**Why the stack grows down and the heap up.** Historical convention: put them at opposite ends of free space so they can grow toward each other without a fixed split. The main thread stack is a special VMA that the kernel extends on a fault just below the current end, within `RLIMIT_STACK`, with a guard gap below it. Other threads' stacks are ordinary mmaps with a guard page.

**brk and sbrk.** `brk(addr)` sets the end of the data segment (the "program break"); `sbrk(n)` moves it by `n`. The kernel just adjusts one VMA. glibc's `malloc` uses it for the main arena and `mmap` for big blocks and for other threads' arenas. `brk` can only grow and shrink at the top, which is why a free block in the middle of the heap cannot be returned to the OS, a point we return to in the allocator topic.

**Position-independent executables.** Modern distributions build programs as PIE, so even the text is randomised. Non-PIE binaries load at a fixed low address such as `0x400000`, as seen in the page-table example. Shared libraries are always mapped at randomised addresses and shared between processes: the same `libc.so.6` pages appear in every process's map, but occupy RAM once.

**vdso.** A small shared object that the kernel maps into every process so that hot, read-only calls (`clock_gettime`, `gettimeofday`) are ordinary function calls with no mode switch.

**Reading maps for debugging.** Unexpected `rwxp` (writable and executable) regions indicate JITs or trouble; thousands of identical 64 MiB anonymous regions with `---p` guards in a JVM or glibc process point to per-thread malloc arenas; a huge `rw-s` file mapping is a memory-mapped database.

> **Interview:** "Describe the memory layout of a process." From low to high: text (code, read-only), initialised data, BSS (zero-initialised globals), the heap growing up, a region for shared libraries and `mmap` mappings, and the stack growing down from near the top. The kernel occupies the upper part of the address space and is not accessible from user mode. ASLR randomises the bases.

> **Interview:** "Stack versus heap?" The stack holds call frames and locals, is allocated and freed automatically in LIFO order with a pointer bump, and is small and per-thread. The heap holds dynamically allocated data with arbitrary lifetime, managed by `malloc`/`free` or a garbage collector, and can be large but is slower and can fragment.
:::

::: check
?? In `/proc/PID/maps`, what does `r-xp` on a line for `libc.so.6` tell you?
The range is readable and executable but not writable, and it is a private mapping (`p`). It is the library's code, shared between processes by mapping the same file pages.

?? Why does `malloc(100)` land in `[heap]` but `malloc(10 * 1024 * 1024)` land in an anonymous mapping?
glibc serves small requests from the `brk`-managed heap and uses `mmap` directly for requests above its mmap threshold (128 KiB by default), so they can be returned to the kernel with `munmap`.

?? What does ASLR do and why can the same program print different addresses on each run?
It randomises the base addresses of code, libraries, heap, mmap area and stack at each exec, making memory-corruption attacks harder. The addresses change even though the layout stays the same.
:::

::: resources
- Book: [OSTEP: Memory API](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-api.pdf) · stack, heap and the `malloc`/`free` interface in simple terms
- Video: [Linux Performance Tools, part 1 (Brendan Gregg)](https://www.youtube.com/watch?v=FJW8nGV4jxY) · how to observe processes, including memory, on Linux
- Video: [Virtual Memory: Page faults and the address space (Gate Smashers)](https://www.youtube.com/watch?v=o2_iCzS9-ZQ) · exam-style summary of what lives where
- Docs: [proc_pid_maps(5) man page](https://man7.org/linux/man-pages/man5/proc_pid_maps.5.html) · every column of `/proc/PID/maps`
- Docs: [proc_pid_smaps(5) man page](https://man7.org/linux/man-pages/man5/proc_pid_smaps.5.html) · per-mapping RSS, PSS and dirty counts
- Docs: [brk(2) man page](https://man7.org/linux/man-pages/man2/brk.2.html) · the program break and why it only moves at the top
- Article: [How much memory is my process using? (Julia Evans)](https://jvns.ca/blog/2016/12/03/how-much-memory-is-my-process-using-/) · reading `/proc/PID/smaps` by example
:::

### Allocators: how malloc works, and glibc vs jemalloc vs tcmalloc

::: plain
The kernel sells memory wholesale, in whole pages. `malloc` is the shopkeeper who buys big crates from the kernel and sells you exactly the slice you asked for: 100 bytes here, 5 KB there. The shopkeeper keeps lists of returned slices to resell, merges neighbours when it can, and only gives a crate back to the wholesaler when a whole crate is empty. That is why a program can free most of its memory and still look huge in `top`.
:::

**Why a user-space allocator.** A system call per allocation would be far too slow, and the kernel only deals in pages. `malloc` (from the C library) sits in between: it asks the kernel for big regions with `brk` or `mmap`, carves them into **chunks** with a small header, hands chunks out, and recycles them on `free`. Every language runtime relies on one: C and C++ call `malloc` directly, Python's object allocator builds on it, the JVM's native memory (metaspace, thread stacks, direct buffers, JNI) uses it, and Postgres, Redis and Kafka's native parts all use it.

**How glibc's `malloc` (ptmalloc) works.** The essentials:

- **Small requests** come from the heap that grows with `brk`, in chunks with a header that records their size. `free` puts the chunk on a **free list** (bins) sorted by size, merging it with a free neighbour when possible (coalescing).
- **Large requests** (at least `M_MMAP_THRESHOLD`, 128 KiB by default, and adjusted dynamically) are served by `mmap`, so `free` returns them to the kernel straight away.
- **Per-thread caches** (tcache, since glibc 2.26) keep a few recently freed chunks per size for each thread, so the common case needs no lock.
- **Arenas**: to reduce lock contention between threads, glibc creates more than one independent heap (an arena). The maximum is a multiple of the core count; `M_ARENA_MAX` (or the environment variable `MALLOC_ARENA_MAX`) caps it. Each extra arena holds its own free memory.

**See the threshold.** On the Ubuntu VM (glibc, through `ctypes`):

```python
import ctypes
libc = ctypes.CDLL("libc.so.6")
libc.malloc.restype = ctypes.c_void_p
def where(addr):
    for line in open("/proc/self/maps"):
        rng, perms, *rest = line.split()
        lo, hi = (int(x, 16) for x in rng.split("-"))
        if lo <= addr < hi:
            return rest[-1] if len(rest) > 3 else "(anonymous mmap)"
for size in (1_000, 100_000, 130_000, 200_000, 1_000_000):
    p = libc.malloc(size)
    print(f"malloc({size:>9}) -> {p:#x}  {where(p)}")
```

```text
malloc(     1000) -> 0x2315cbe0  [heap]
malloc(   100000) -> 0x231858d0  [heap]
malloc(   130000) -> 0x2319df80  [heap]
malloc(   200000) -> 0xe54ab609f010  (anonymous mmap)
malloc(  1000000) -> 0xe54ab5faa010  (anonymous mmap)
```

130,000 bytes (just under 128 KiB = 131,072) is still on the heap; 200,000 jumps to `mmap`. The exact threshold can move at run time, so treat this as the default behaviour, not a law.

**Why RSS does not shrink after `free`.** Freed chunks go back to the allocator, not to the kernel. The heap can only give memory back from the **top** (`brk` shrinks at the end), so one live block near the top pins everything below it. This script allocates 200,000 blocks of 512 bytes, frees most and watches resident memory:

```python
import ctypes
libc = ctypes.CDLL("libc.so.6")
libc.malloc.restype = ctypes.c_void_p
libc.free.argtypes = [ctypes.c_void_p]
def rss():
    for l in open("/proc/self/status"):
        if l.startswith("VmRSS"): return int(l.split()[1]) // 1024
N = 200_000
print("start:                         RSS", rss(), "MiB")
ptrs = [libc.malloc(512) for _ in range(N)]
for p in ptrs: ctypes.memset(p, 1, 512)
print("after 200k x 512 B allocated:  RSS", rss(), "MiB")
for p in ptrs[::2]: libc.free(p)
print("after freeing every other one: RSS", rss(), "MiB")
for p in ptrs[1:-1:2]: libc.free(p)
print("freed all but the LAST block:  RSS", rss(), "MiB")
libc.free(ptrs[-1])
print("freed the last block too:      RSS", rss(), "MiB")
```

```text
start:                         RSS 8 MiB
after 200k x 512 B allocated:  RSS 117 MiB
after freeing every other one: RSS 117 MiB
freed all but the LAST block:  RSS 118 MiB
freed the last block too:      RSS 17 MiB
```

Freeing half the blocks changed nothing (the holes are scattered), and freeing almost everything still left 118 MiB resident because one block sat at the top of the heap. Only when the last block was freed could the allocator trim the top and give memory back. This is **fragmentation**: free memory that exists but is not usable by the kernel (and, for big requests, not even usable by you). `malloc_trim(0)` asks glibc to hand back whatever it can. In long-running services the pattern appears as RSS that climbs and plateaus high, and is mistaken for a leak.

**The main allocator families.**

| | glibc ptmalloc | jemalloc | tcmalloc |
|---|---|---|---|
| Origin | GNU C library default | FreeBSD, later Facebook/Meta | Google |
| Small allocations | Size-ordered bins plus per-thread cache | Fixed **size classes** in per-arena slabs | Fixed size classes with per-thread or per-CPU caches |
| Threads | Several arenas, locks | Many arenas, thread caches | Thread/CPU caches, central lists |
| Returning memory | Top trimming, `malloc_trim`, limited | Time-based "decay" purge of unused pages, tunable | Background release, tunable |
| Introspection | `mallinfo2`, `malloc_stats` | Built-in statistics and heap profiling | Statistics and heap profiling |
| Typically chosen when | You want zero effort | Long-running multithreaded servers with fragmentation (Redis ships with it) | High-thread-count services wanting low latency |

To try another allocator without recompiling, preload it (path depends on the distribution; not run here because none is installed on the test machines):

```bash
LD_PRELOAD=/usr/lib/x86_64-linux-gnu/libjemalloc.so.2 ./my-server
MALLOC_ARENA_MAX=2 ./my-server      # glibc: fewer arenas, less per-thread waste
```

> **Pitfall:** On a machine with many cores, glibc may create many arenas, each holding memory that no other thread can reuse. JVM and Hadoop-ecosystem processes are a well-known case, and `MALLOC_ARENA_MAX=2` (or 4) is a standard mitigation. Measure before and after; the right value depends on thread count and allocation pattern.

> **Tip:** Python has its own layer: objects smaller than 512 bytes are served from `pymalloc` arenas on top of the C allocator, so `free` in Python rarely returns memory to the OS either. `tracemalloc` (standard library) shows where the Python-level allocations came from.

::: deeper
**Chunk overhead and alignment.** Every allocation carries a small header and is aligned (16 bytes on x86-64 and ARM64 glibc), so many tiny allocations have large relative overhead; pools, arenas of your own (region/bump allocators) or slab allocators avoid it. Databases and query engines commonly use their own memory pools for exactly this reason, and Arrow-based systems manage memory in big aligned buffers.

**Internal vs external fragmentation.** Internal: the chunk is bigger than requested (rounding up to the size class). External: plenty of free space in total but no single free block is big enough. Size-class allocators (jemalloc, tcmalloc) trade internal fragmentation for speed and less external fragmentation.

**Free and reuse policies.** First fit, best fit and worst fit are the textbook strategies; real allocators combine segregated free lists (bins by size) with coalescing and a fast path of caches. Interview questions often ask for a simple design: a header with size and a free flag, a list of free blocks, split on allocation, coalesce on free.

**Use-after-free and double free.** Because `free` does not erase memory or unmap it, stale pointers usually "work" until the chunk is reused. These bugs corrupt data silently and are a classic source of security vulnerabilities; tools such as AddressSanitizer and Valgrind find them. The networking and security course covers the security side.

**Monitoring.** `malloc_stats()` and `mallinfo2()` report arena usage; jemalloc and tcmalloc expose detailed counters and profilers, which is how teams find whether "memory growth" is live data or allocator overhead.

> **Interview:** "Why doesn't memory usage drop after free()?" `free` returns memory to the allocator's free lists, not to the OS. glibc can only shrink the `brk` heap from the top, so a single live allocation high in the heap pins everything below it, and freed chunks are reused later. Large allocations served by `mmap` are returned immediately. `malloc_trim` or another allocator with page purging can release more.

> **Interview:** "How would you implement malloc?" Request big regions from the kernel (`sbrk` or `mmap`), keep a header per block with size and free flag, a free list (segregated by size for speed), split larger free blocks on allocation, coalesce neighbours on free, and add per-thread caches to avoid locking.

> **Interview:** "glibc malloc vs jemalloc vs tcmalloc?" All three serve small requests from size-segregated structures with per-thread caching. jemalloc and tcmalloc are designed for heavily multithreaded servers, tend to fragment less and give finer control of returning memory and profiling, while glibc's is the default and needs no setup. The honest answer is to measure RSS and latency on your workload.
:::

::: check
?? Roughly how does `malloc` decide between `brk` and `mmap`?
By size: requests below the mmap threshold (128 KiB by default in glibc) come from the `brk` heap, larger ones from a separate anonymous `mmap`. The threshold is adjustable and dynamic.

?? A service frees 90% of its objects and RSS stays the same. Is it a leak?
Not necessarily. Freed memory returns to the allocator, and fragmentation or a live block at the top of the heap prevents giving it back to the OS. Check `malloc_stats`, try `malloc_trim`, or compare with live-object counts before calling it a leak.

?? Why would you set `MALLOC_ARENA_MAX`?
On many-core machines glibc creates many per-thread arenas, each keeping its own free memory; capping the count cuts that waste and lowers RSS, at the price of more lock contention.
:::

::: resources
- Book: [OSTEP: Free-Space Management](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-freespace.pdf) · splitting, coalescing, best and first fit
- Video: [How Does malloc Decide Where Your Memory Goes? (Recursive)](https://www.youtube.com/watch?v=UofU69Bu_18) · an explanation of chunks and bins
- Video: [Memory Allocators Compared: glibc vs jemalloc vs mimalloc vs tcmalloc (Kernel Kafe)](https://www.youtube.com/watch?v=2V32v-8_PII) · trade-offs side by side
- Video: [How and Why Redis Overrides Malloc (Arpit Bhayani)](https://www.youtube.com/watch?v=RCNMYljRmY4) · why a database ships its own allocator
- Docs: [glibc malloc internals (sourceware wiki)](https://sourceware.org/glibc/wiki/MallocInternals) · arenas, bins, tcache and the chunk layout
- Docs: [mallopt(3) man page](https://man7.org/linux/man-pages/man3/mallopt.3.html) · `M_MMAP_THRESHOLD`, `M_ARENA_MAX` and the rest
- Article: [Advanced Memory Allocation (Linux Journal)](https://www.linuxjournal.com/article/6390) · how malloc and friends work, with examples
:::

### mmap, shared memory and memory-mapped files

::: plain
`read()` is like asking a librarian to photocopy a chapter of a book and hand you the copy. `mmap()` is like being given a key to the reading room: the book's pages appear on your desk, you read and even annotate them in place, and the library decides when to fetch pages from the stacks and when to put your annotations back. It is the same data, with no copying step in between.
:::

**What `mmap` does.** `mmap(addr, length, prot, flags, fd, offset)` asks the kernel to add a region to your address space. Nothing is read yet; the first access faults the page in. There are two independent choices:

| | **Private** (`MAP_PRIVATE`) | **Shared** (`MAP_SHARED`) |
|---|---|---|
| **File-backed** | Your own copy-on-write view of the file. Writes stay private and are never written back. Used to load executables and libraries | Writes go to the page cache and to the file. Other processes mapping it see them. Used for memory-mapped I/O and databases |
| **Anonymous** (`MAP_ANONYMOUS`, no file) | Zero-filled memory for you alone: how large `malloc`s and thread stacks are made | Zero-filled memory shared with children after `fork`, a simple shared-memory channel |

The **page cache** is the kernel's cache of file contents in RAM. A file mapping maps the *same* cache pages into your address space, which is why `read()` and a mapped store to the same file agree.

**Run it (macOS, portable POSIX):**

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/wait.h>

static long flt(void) { struct rusage r; getrusage(RUSAGE_SELF, &r); return r.ru_minflt + r.ru_majflt; }
static long maj(void) { struct rusage r; getrusage(RUSAGE_SELF, &r); return r.ru_majflt; }

int main(void) {
    const char *path = "data.bin";
    size_t size = 64UL << 20;
    int fd = open(path, O_RDWR | O_CREAT | O_TRUNC, 0600);
    if (fd < 0 || ftruncate(fd, size) < 0) { perror("setup"); return 1; }

    /* 1. file-backed shared mapping: write through memory, read back with read() */
    char *m = mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (m == MAP_FAILED) { perror("mmap"); return 1; }
    strcpy(m, "hello through the page cache");
    char buf[64] = {0};
    pread(fd, buf, sizeof buf - 1, 0);
    printf("read() sees what we stored with a plain store: \"%s\"\n", buf);

    /* 2. first touch of every page is a fault; the second pass is free */
    long f0 = flt(), j0 = maj(); long sum = 0;
    long page = sysconf(_SC_PAGESIZE);
    for (size_t i = 0; i < size; i += page) sum += m[i];
    long f1 = flt(), j1 = maj();
    for (size_t i = 0; i < size; i += page) sum += m[i];
    printf("first pass: %ld faults (%ld of them major) for %zu pages; second pass: %ld faults\n",
           f1 - f0, j1 - j0, size / page, flt() - f1);

    /* 3. shared anonymous memory survives fork; private memory does not */
    int *shared = mmap(NULL, sizeof(int), PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANON, -1, 0);
    int *priv   = mmap(NULL, sizeof(int), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    if (fork() == 0) { *shared = 7; *priv = 7; _exit(0); }
    wait(NULL);
    printf("after the child wrote 7: shared=%d private=%d\n", *shared, *priv);

    /* 4. the mapping outlives the descriptor */
    close(fd);
    printf("after close(fd): m[0] is still '%c'\n", m[0]);
    munmap(m, size); unlink(path);
    return (int)(sum < 0);
}
```

```text
read() sees what we stored with a plain store: "hello through the page cache"
first pass: 4095 faults (4095 of them major) for 4096 pages; second pass: 0 faults
after the child wrote 7: shared=7 private=0
after close(fd): m[0] is still 'h'
```

Four facts from one run. A plain store to the mapping is visible to `pread` on the file (same page cache). Each page faulted once on first touch and not again. `MAP_SHARED|MAP_ANON` memory is visible to a forked child, ordinary private memory is not (the child wrote its own COW copy). And the mapping survives `close(fd)`. (On macOS these file faults are counted as *major*; Linux would count pages that are already in the page cache as minor faults, and maps several neighbouring pages per fault, as we measured earlier: 27 faults for 420 pages.) Compile with `clang -Wall -o mm mm.c`.

**Why systems use it.**

- **Loading programs and libraries.** The dynamic loader `mmap`s executables and shared libraries: demand paging and sharing for free.
- **Databases and indexes.** Kafka memory-maps its offset and time index files, and relies on the operating system's page cache for the log segments themselves instead of caching data in the JVM heap (its design documentation explains the choice); LMDB maps the entire database file; many search engines map index segments.
- **Big read-mostly files.** Spark's block manager memory-maps disk blocks larger than `spark.storage.memoryMapThreshold` (2 MiB by default), because for small blocks the mapping overhead outweighs the saved copy.
- **Inter-process communication.** Shared memory via `shm_open` plus `mmap`, or `MAP_SHARED|MAP_ANON` after `fork`. You must synchronise access yourself (mutexes in the shared region, or atomics), as in the concurrency section.

> **Pitfall:** Errors arrive as signals. If another process truncates the file you mapped and you touch a page beyond the new end, you get `SIGBUS`, not an error code. An I/O error on a mapped page does the same. `read()` would have returned `-1` with `errno` set.

> **Pitfall:** Writes through a `MAP_SHARED` file mapping are not durable until flushed. The kernel writes dirty pages back eventually; use `msync(MS_SYNC)` (and `fsync` for metadata) when you need a guarantee. The file systems section covers durability.

> **Tip:** In Python, `mmap.mmap(fileno, 0)` maps a whole file and supports slicing and `find`, which is a fast way to scan a big file for a pattern without reading it all into Python objects. Pass `flags=mmap.MAP_PRIVATE` for anonymous memory (the default `mmap.mmap(-1, n)` on Linux is *shared*, as `/proc/self/maps` showed us: `rw-s` on `/dev/zero`).

::: deeper
**mmap vs read/write.** `read()` copies data from the page cache into a buffer you own (one copy, one system call per call). `mmap` avoids the copy and the per-call system call, but every first touch is a page fault, a mapping change costs TLB shootdowns, and you lose fine control over I/O scheduling and error handling. For sequential scanning of big files `read()` with large buffers is often just as fast or faster; for random access to a big, hot file mapping can win. A well-known paper, "Are You Sure You Want to Use MMAP in Your Database Management System?" (CIDR 2022), lists the reasons many database engines implement their own buffer pool instead: unpredictable eviction, no control over write ordering, error handling through signals and scalability limits of the kernel's mapping code.

**Memory-mapped files and accounting.** Pages of a mapped file count as RSS (as `RssFile`) and as page cache, not as anonymous memory, and are cheap to evict because they can be re-read. Under a cgroup memory limit, page cache is charged to the group but reclaimed before anything is killed, which is why a container can show "high memory use" from cache alone without risk.

**Anonymous memory tricks.** `madvise(MADV_DONTNEED)` and `MADV_FREE` tell the kernel you no longer need the contents (it may reclaim the frames); `MADV_HUGEPAGE` asks for huge pages (next topic); `mlock` pins pages in RAM; `MAP_POPULATE` pre-faults the region; `MAP_HUGETLB` asks for reserved huge pages.

**Limits.** Each mapping is one VMA, and a process may not exceed `vm.max_map_count`. Mapping a file larger than RAM is fine; the kernel pages it in and out.

**fork and mappings.** A private mapping is COW, a shared mapping stays shared. That is why `MAP_SHARED|MAP_ANON` works for parent-child communication and a `malloc`ed array does not.

**Windows and macOS.** Windows has file mapping objects (`CreateFileMapping`, `MapViewOfFile`); macOS supports POSIX `mmap` as used above, with 16 KiB pages on Apple silicon and a `malloc` that does not use `brk`.

> **Interview:** "What is mmap and when would you use it over read()?" It maps a file or anonymous memory into the address space; pages are brought in lazily by page faults and shared with the page cache. Use it for random access to large files, shared memory between processes and loading code. Prefer `read`/`write` for streaming and where you need explicit error handling and I/O control.

> **Interview:** "What is the difference between MAP_PRIVATE and MAP_SHARED?" With `MAP_SHARED`, writes are visible to other mappers and (for files) reach the file. With `MAP_PRIVATE`, writes trigger copy-on-write into private pages and never reach the file.
:::

::: check
?? Is `malloc(1 << 30)` of a 1 GiB buffer and then reading a 1 GiB file with `read()` the same as `mmap`ing that file? Where are the copies?
No. `read()` copies from the page cache into your buffer, so the data exists twice in RAM (cache plus buffer). `mmap` maps the page cache pages directly into your address space, with no second copy.

?? What happens when two processes `mmap` the same file with `MAP_SHARED` and one writes?
The write lands in the shared page-cache page, so the other process sees it immediately (after any needed synchronisation) and the kernel later writes it to the file.

?? Why can a mapped file cause `SIGBUS`?
Because access to a page with no backing data (the file was truncated, or an I/O error occurred) cannot be reported as a return code from a plain memory access, so the kernel sends `SIGBUS`.
:::

::: resources
- Video: [Memory Mapping (Computerphile)](https://www.youtube.com/watch?v=di5WodGWTiY) · short, friendly explanation of mapping files into memory
- Video: [CS 134 OS: Memory-Mapped Files (Neil Rhodes)](https://www.youtube.com/watch?v=nPIhoJ6lKeQ) · a lecture on mapping, faulting and write-back
- Video: [mmap and Shared Memory, Explained (Kernel Kafe)](https://www.youtube.com/watch?v=T075HcANUf0) · private versus shared, page cache connection
- Docs: [mmap(2) man page](https://man7.org/linux/man-pages/man2/mmap.2.html) · the reference for every flag used above
- Docs: [Kafka design: filesystem and the page cache](https://kafka.apache.org/documentation/#design_filesystem) · why Kafka leans on the OS page cache
- Article: [Are You Sure You Want to Use MMAP in Your DBMS? (CIDR 2022)](https://www.cidrdb.org/cidr2022/papers/p13-crotty.pdf) · the strongest case against `mmap` in databases
- Docs: [Python mmap module](https://docs.python.org/3/library/mmap.html) · the `mmap` API used in this section's Linux scripts
:::

### Huge pages and NUMA memory placement

::: plain
Imagine shelving a library's books. Putting each book in its own tiny labelled slot means a giant index card catalogue; putting whole boxes of 512 books under one label makes the catalogue tiny, but you waste space if a box is mostly empty. That is **huge pages**: fewer, bigger units. **NUMA** is the second wrinkle: in a big server, each CPU socket has its own nearby RAM, and walking to the other socket's shelves takes noticeably longer.
:::

**Huge pages.** With 4 KiB pages, mapping 64 GiB needs 16 million page-table entries and the TLB can hold only a few thousand of them. A **huge page** (2 MiB on x86-64 and on most ARM64 configurations with 4 KiB base pages, 1 GiB for the largest) is one entry covering 512 times as much memory. Benefits: far fewer TLB misses, shorter page walks, smaller page tables. Costs: a process that touches one byte of a 2 MiB region may end up owning all 2 MiB, and the kernel needs 2 MiB of physically contiguous free memory to create one, which can force **compaction** (moving pages around) and cause latency spikes.

Linux has two mechanisms:

| | Explicit huge pages (HugeTLB) | Transparent Huge Pages (THP) |
|---|---|---|
| Set up | Reserve a pool in advance (`vm.nr_hugepages`); map with `MAP_HUGETLB` or a hugetlbfs file | Nothing: the kernel uses them automatically where it can |
| Swappable | No | Yes (split into small pages first) |
| Predictable | Yes: reserved memory | No: depends on fragmentation |
| Used by | Databases that want guarantees (Oracle, PostgreSQL `huge_pages`), DPDK, VMs | Everything by default, when enabled |

**THP modes** are set in `/sys/kernel/mm/transparent_hugepage/enabled`: `always` (use wherever possible), `madvise` (only for regions that call `madvise(MADV_HUGEPAGE)`) and `never`. A background thread, `khugepaged`, also collapses runs of small pages into huge ones. The Ubuntu 24.04 VM here reports:

```text
$ cat /sys/kernel/mm/transparent_hugepage/enabled
always [madvise] never
$ cat /sys/kernel/mm/transparent_hugepage/defrag
always defer defer+madvise [madvise] never
$ cat /sys/kernel/mm/transparent_hugepage/hpage_pmd_size
2097152
$ grep -E "Hugepagesize|HugePages_Total" /proc/meminfo
HugePages_Total:       0
Hugepagesize:       2048 kB
```

Mode `madvise`, huge page size 2 MiB, and no reserved pool. Watch the difference it makes with a script that touches 64 MiB twice, once without and once with the advice, and reads `AnonHugePages` from `/proc/self/smaps_rollup`:

```python
import mmap
def kb(field):
    for line in open("/proc/self/smaps_rollup"):
        if line.startswith(field): return int(line.split()[1])
size = 64 << 20
m = mmap.mmap(-1, size, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
print("before:               AnonHugePages =", kb("AnonHugePages"), "kB")
for i in range(0, size, mmap.PAGESIZE): m[i] = 1
print("touched, no advice:   AnonHugePages =", kb("AnonHugePages"), "kB")
m2 = mmap.mmap(-1, size, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
m2.madvise(mmap.MADV_HUGEPAGE)
for i in range(0, size, mmap.PAGESIZE): m2[i] = 1
print("touched, MADV_HUGEPAGE: AnonHugePages =", kb("AnonHugePages"), "kB")
```

```text
before:               AnonHugePages = 0 kB
touched, no advice:   AnonHugePages = 0 kB
touched, MADV_HUGEPAGE: AnonHugePages = 65536 kB
```

Without advice the 64 MiB were ordinary 4 KiB pages. With `MADV_HUGEPAGE`, all 64 MiB (32 huge pages) became transparent huge pages. The same advice can be enabled for the JVM with `-XX:+UseTransparentHugePages`.

> **Pitfall:** THP is a well-known source of latency spikes in databases. Redis's administration guide tells you to disable it (`echo never > /sys/kernel/mm/transparent_hugepage/enabled`) because copy-on-write after `fork` then copies 2 MiB instead of 4 KiB per write and allocation can stall. MongoDB and others give similar advice. Always read your database's documentation; the right answer is workload-specific, and some analytic engines benefit from THP.

> **Tip:** On a host you do not control, check `cat /sys/kernel/mm/transparent_hugepage/enabled` first when a latency problem appears. Changing it needs root and takes effect for new allocations; put it in a boot-time unit or kernel parameter (`transparent_hugepage=madvise`) to make it persistent.

**NUMA.** On a multi-socket server (and on some large single-socket CPUs) memory is attached to particular CPUs. Access to the local **node** is faster than to a remote one. A memory policy decides which node a page comes from. Linux's default is **local allocation**: the page comes from the node of the CPU that first touches it ("first touch"). Problems appear when a single-threaded initialiser touches a big array (so all of it is on node 0) and later threads on node 1 read it remotely; or when a process's memory fills one node and the kernel swaps or reclaims while the other node has gigabytes free.

The tools (from the `numactl` package; **not installed on the test machines here, so the commands below were not run**):

```bash
numactl --hardware                     # nodes, sizes, distances
numactl --cpunodebind=0 --membind=0 ./app     # run on node 0's CPUs and memory
numactl --interleave=all ./db          # spread pages across all nodes
numastat -p PID                        # per-node memory of a process
```

`--interleave=all` is the usual advice for a big database that is not NUMA-aware: average access cost, no hot node. The Ubuntu VM has only one node, visible in `ls /sys/devices/system/node/` (`node0` only) and in `lscpu` (`NUMA node(s): 1`), so no NUMA effects can be shown there. Cloud VMs usually present one node unless they are very large; bare-metal multi-socket machines and big instance types have several.

::: deeper
**Huge pages in the page table.** A 2 MiB mapping is a PD-level entry with the "page size" bit set, skipping the last level; 1 GiB is a PDPT-level entry. The TLB has separate or shared entries for each size. The kernel must find an aligned 2 MiB run of free frames; long-running machines become fragmented so that allocations fall back to small pages or stall in compaction. The `defrag` setting controls how hard the kernel tries to compact synchronously: `madvise` means only for regions that asked.

**Multi-size THP.** Newer kernels can allocate intermediate sizes (16 KiB up to 2 MiB). The Ubuntu 6.8 kernel used here exposes directories `hugepages-16kB`, `hugepages-64kB`, `hugepages-2048kB` and others under `/sys/kernel/mm/transparent_hugepage/`, which is that feature. The aim is most of the TLB benefit with less waste.

**HugeTLB.** Reserve with `sysctl vm.nr_hugepages=N` (or at boot); see them in `HugePages_Total`/`HugePages_Free` in `/proc/meminfo`. Reserved pages are not usable for anything else, which is why a mis-sized pool reduces available memory. `MAP_HUGETLB` or a mount of `hugetlbfs` is needed to use them.

**Automatic NUMA balancing.** If `kernel.numa_balancing` is 1 the kernel samples accesses through page faults and migrates pages (or tasks) towards where they are used. It helps some workloads and costs CPU for others; the VM here has it at 0. Schedulers also matter: a process bound by `taskset` to CPUs on one node while its memory sits on another pays remote costs. Containers add `cpuset` constraints (`cpuset.mems`); Kubernetes has a topology manager for NUMA-aware placement.

**Virtual machines and NUMA.** A guest can see a virtual NUMA topology that does not match the host's physical one unless the hypervisor pins it; this is a classic source of "the same database is slower in the cloud".

> **Interview:** "What are huge pages and why would you enable or disable them?" They map memory in 2 MiB (or 1 GiB) units instead of 4 KiB, cutting page-table size and TLB misses, which helps workloads with large random-access working sets. They can hurt latency-sensitive systems through compaction stalls, memory waste and expensive copy-on-write, so many databases recommend turning transparent huge pages off or using explicit huge pages.

> **Interview:** "What is NUMA and what goes wrong if you ignore it?" In NUMA machines each CPU socket has local memory, and remote accesses are slower. With first-touch allocation a buffer initialised on one node is remote for threads on another, so performance is uneven. Fix by binding, interleaving or using NUMA-aware allocation.
:::

::: check
?? A 2 MiB huge page replaces how many 4 KiB pages, and what does that do to the TLB?
512 pages. One TLB entry then covers 2 MiB, so a working set that needed hundreds of entries needs one.

?? What is the difference between `enabled=always` and `enabled=madvise` for THP?
With `always` the kernel tries to use huge pages for any suitable anonymous region. With `madvise` it does so only for regions where the program called `madvise(MADV_HUGEPAGE)`, which limits surprises.

?? Why can "free memory" exist on a NUMA machine while a process still swaps or stalls?
The process's policy or binding may confine it to one node whose memory is full while other nodes have free memory, so allocation reclaims on that node instead of using the free remote memory.
:::

::: resources
- Video: [How Huge Pages Work in Linux (Hussein Nasser)](https://www.youtube.com/watch?v=ezq8tIMkPB0) · why and how, in an engineer's voice
- Video: [What is NUMA? (Level1Techs)](https://www.youtube.com/watch?v=M-Q02b5uvfY) · a short intuitive explanation of local versus remote memory
- Docs: [Transparent Hugepage Support (kernel.org)](https://docs.kernel.org/admin-guide/mm/transhuge.html) · modes, `khugepaged`, statistics and the multi-size options
- Docs: [NUMA Memory Policy (kernel.org)](https://docs.kernel.org/admin-guide/mm/numa_memory_policy.html) · bind, interleave, preferred and local
- Docs: [numa(7) man page](https://man7.org/linux/man-pages/man7/numa.7.html) · overview of the NUMA interfaces and tools
- Docs: [Redis latency diagnosis](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/) · how THP induces latency, in a real database's words
- Article: [Red Hat: how to use, monitor and disable THP](https://access.redhat.com/solutions/46111) · practical administration notes
:::

### Reading memory numbers: RSS, VSZ, PSS, cached and available

::: plain
A household budget has several numbers that sound alike: money in the account, money in the account that is earmarked for bills, and money you could spend this month without borrowing. Memory has the same trap. "Free" is the cash in your pocket, "cached" is savings you can cash in any time, and "available" is the number that answers "can I start another job?". Learn which number answers which question.
:::

**System-wide numbers.** `free -m` and `/proc/meminfo` on the Ubuntu VM (idle, 6 GiB RAM, no swap):

```text
               total        used        free      shared  buff/cache   available
Mem:            5911         427        4996           0         635        5483
Swap:              0           0           0

MemTotal:        6053352 kB
MemFree:         5116792 kB
MemAvailable:    5615584 kB
Buffers:           44740 kB
Cached:           581168 kB
AnonPages:        135900 kB
Mapped:           139996 kB
Shmem:               860 kB
Slab:              80092 kB
PageTables:         2592 kB
```

| Field | Meaning |
|---|---|
| `MemTotal` | RAM the kernel can use (less than the installed amount: firmware and the kernel image are excluded) |
| `MemFree` | Frames not used for anything. Small on a busy, healthy machine, because free RAM is wasted RAM |
| `Buffers` + `Cached` | The page cache (file data and block-device metadata). Mostly reclaimable |
| `buff/cache` in `free` | Buffers + Cached + reclaimable slab |
| `Shmem` | Shared memory and `tmpfs`; counted inside `Cached` but **not** reclaimable without swap |
| `AnonPages` | Private process memory (heap, stack): needs swap to be evicted |
| `Mapped` | File pages currently mapped into some process |
| `Slab`, `PageTables` | Kernel memory: object caches and page tables |
| `MemAvailable` | The kernel's estimate of how much could be given to new work without swapping: free plus the part of the cache that is cheap to drop (kernel 3.14 and later). Use this, not `free` |

[[fig:mem_numbers]]

Two practical rules: if `available` is large, the machine is fine however small `free` is (see the site `linuxatemyram.com` for the classic explanation), and `used` from `free` is the number that corresponds to "memory that would not come back on demand".

**Per-process numbers.**

| Name | Where | Counts |
|---|---|---|
| **VSZ** / `VmSize` | `ps`, `/proc/PID/status` | All mapped address space, used or not |
| **RSS** / `VmRSS` | `ps`, `top` | Pages resident in RAM: private + shared library pages + file pages + anonymous |
| **Shared / private** | `smaps` | Split of the resident pages by whether another process maps them |
| **USS** | `smem` | Unique set size: private pages only, what would be freed if the process exited |
| **PSS** | `smaps_rollup`, `smem` | Proportional set size: private pages plus shared pages divided by the number of sharers |

RSS double-counts: if 50 worker processes share the same 100 MiB of library and COW pages, each reports them in its RSS, so summing RSS says 5 GB where the real use is closer to 100 MiB. PSS is built to sum correctly. On the Ubuntu VM, for a trivial `sleep` process (read from `/proc/PID/smaps_rollup`):

```text
Rss:                1672 kB
Pss:                 218 kB
Pss_Anon:             92 kB
Pss_File:            126 kB
Shared_Clean:       1560 kB
Private_Clean:        20 kB
Private_Dirty:        92 kB
Anonymous:            92 kB
```

`sleep` is "1,672 kB" by RSS, but only about 218 kB by PSS: most of what it touches is library code shared with other processes. Only about 112 kB (Private_Clean + Private_Dirty) is its own, which is its USS. Tools: `ps -o pid,rss,vsz,comm`, `top`/`htop` (RES, SHR), `pmap -x`, `smem -t` (if installed; it is not on the test machines, so not shown), `cat /proc/PID/smaps_rollup`.

**Other useful counters.** `vmstat 1` gives the memory columns (`swpd`, `free`, `buff`, `cache`), swap in and out (`si`, `so`) and block I/O. On the VM: `procs r b | swpd free buff cache | si so | bi bo | ... | wa`; here `si` and `so` were both 0 and `wa` 0. `/proc/vmstat` counts `pgfault`, `pgmajfault`, `pswpin`, `pswpout`, `oom_kill` since boot. `/proc/pressure/memory` (PSI) shows the fraction of time tasks stalled for memory.

**Pitfall: containers do not change `free`.** Inside a container limited to 64 MiB, `free -m` still printed the host's numbers (`Mem: 5911`), because it reads `/proc/meminfo`, which is not namespaced by default. The limit lives in cgroup files instead:

```text
$ docker run --rm --memory=64m --entrypoint sh IMAGE -c 'cd /sys/fs/cgroup; cat memory.max memory.current; head -2 memory.stat'
67108864
1187840
anon 204800
file 0
```

(`IMAGE` was the local `kindest/node` image used for all container tests.) In a container, read `memory.max`, `memory.current` and `memory.stat` (cgroup v2), or use `docker stats` and `kubectl top`. Applications that size themselves from `/proc/meminfo` (older JVMs, some Python and Node tools) believed they had the whole host. Current JVMs read cgroup limits.

**macOS.** `vm_stat` prints counters in pages (16,384 bytes on this Mac, printed in its header): `Pages free`, `Pages active`, `Pages inactive`, `Pages wired down` and so on; `memory_pressure` summarises (`System-wide memory free percentage: 85%` at the time of writing); Activity Monitor's "Memory Used" includes compressed memory. Do not compare macOS columns to Linux's `free` one-to-one.

> **Pitfall:** Adding up RSS across processes (or across containers of the same image) over-reports shared memory. Use PSS, or cgroup `memory.current`, which counts what the group really holds (including page cache charged to it).

> **Tip:** A quick memory triage, in order: `free -m` (is `available` low?), `vmstat 1` (are `si`/`so` or `wa` non-zero?), `cat /proc/pressure/memory`, then `ps aux --sort=-rss | head` for the biggest processes, then `smem` or `smaps_rollup` for exactly who holds what.

::: deeper
**How `MemAvailable` is computed.** Roughly: `MemFree` minus the low watermark reserve, plus the page cache and reclaimable slab that would actually be freed (excluding a share the kernel thinks will be needed to keep the system running). It is an estimate, not a promise, and it can be optimistic if the "cache" is dirty or pinned. Dirty pages need writeback first.

**What `used` means depends on the version.** Older `free` computed `used = total - free - buffers - cached`; newer procps-ng releases define `used = total - available`. So the same machine can show different `used` numbers with different versions of `free`. Use `available`.

**PSS and smaps.** `/proc/PID/smaps` lists every mapping with `Rss`, `Pss`, `Shared_Clean`, `Shared_Dirty`, `Private_Clean`, `Private_Dirty`, `Swap`, `AnonHugePages` and more; `smaps_rollup` sums them (cheaper to read). Reading `smaps` for a huge process can be slow because the kernel walks all its page tables. Newer kernels also offer `/proc/PID/status` fields `RssAnon`, `RssFile`, `RssShmem` (the VM showed `RssAnon: 156 kB`, `RssFile: 1720 kB`), which split RSS cheaply.

**Page cache accounting.** A file read by one process and later by another is cached once. Dirty pages (`Dirty`, `Writeback` in meminfo) are data not yet on disk; heavy writing shows them rising, and `vm.dirty_ratio` decides when writers are throttled. This is the bridge to the file systems section.

**JVM and Spark numbers.** The JVM's heap (`-Xmx`) is a fraction of its RSS: thread stacks, metaspace, direct buffers, code cache and the C allocator's overhead sit outside it. `-XX:NativeMemoryTracking=summary` with `jcmd PID VM.native_memory` breaks them down. In Spark, `spark.executor.memory` is the heap, and `spark.executor.memoryOverhead` reserves room for exactly those non-heap parts; a container manager that sums the real process RSS and finds it over the limit kills the executor.

> **Interview:** "RSS vs VSZ vs PSS?" VSZ is all address space mapped. RSS is the part resident in RAM, counting shared pages in full for every process that maps them. PSS divides each shared page by the number of processes sharing it, so the sum over processes matches real usage.

> **Interview:** "The server shows only 200 MB free. Is that a problem?" Not by itself. Linux uses spare RAM for the page cache, and `free` excludes that. Check `available`, swap activity (`si`/`so`), PSI and whether anything was OOM-killed.
:::

::: check
?? What is the difference between `free` and `available` in `free -m`?
`free` is RAM that holds nothing. `available` estimates how much memory new processes could use without swapping: free memory plus page cache and slab that can be dropped cheaply.

?? Fifty forked workers each report 400 MB RSS. Can you conclude the machine needs 20 GB?
No. Shared and copy-on-write pages are counted in every worker's RSS. PSS or cgroup `memory.current` gives the true total.

?? Inside a 64 MiB container, `free` shows 5.9 GB total. Why, and where should you look instead?
`/proc/meminfo` is not virtualised by cgroups, so `free` reports the host. The limit and usage are in `/sys/fs/cgroup/memory.max`, `memory.current` and `memory.stat`.
:::

::: resources
- Video: [Linux memory explained, animated (Bit Byte Talks)](https://www.youtube.com/watch?v=_3AM9fY1Rjw) · free, cache and available in pictures
- Video: [Linux Performance Tools, part 1 (Brendan Gregg)](https://www.youtube.com/watch?v=FJW8nGV4jxY) · the 60-second checklists, including memory
- Article: [Help! Linux ate my RAM!](https://www.linuxatemyram.com/) · the short, classic explanation of cache versus free
- Article: [How much memory is my process using? (Julia Evans)](https://jvns.ca/blog/2016/12/03/how-much-memory-is-my-process-using-/) · RSS, PSS and shared pages by example
- Docs: [proc_meminfo(5) man page](https://man7.org/linux/man-pages/man5/proc_meminfo.5.html) · every line of `/proc/meminfo`
- Docs: [proc_pid_smaps(5) man page](https://man7.org/linux/man-pages/man5/proc_pid_smaps.5.html) · `Rss`, `Pss`, `Private_Dirty` and friends
- Docs: [USE Method: Linux Performance Checklist (Brendan Gregg)](https://www.brendangregg.com/USEmethod/use-linux.html) · what to check for memory utilisation, saturation and errors
:::

### The OOM killer, cgroup memory limits and memory leaks

::: plain
A lifeboat holds ten people and there are twelve in the water. Someone has to leave, or the boat sinks. The **OOM killer** is the kernel choosing who: it picks the process that will free the most memory for the least damage, and ends it. In a container, the lifeboat is smaller and private: a **cgroup memory limit** makes the kernel do this inside the container even when the host has plenty of room.
:::

**When it happens.** The kernel invokes the OOM killer when it cannot find a free frame after trying everything: dropping the page cache, writing back dirty pages, swapping. Because Linux overcommits, the promise made by `malloc` is broken later, at the first write that needs a frame nobody has. The kernel then selects a victim with a **badness score**, sends it `SIGKILL` (which cannot be caught) and logs what it did.

**How a victim is chosen.** Each process has `/proc/PID/oom_score`, roughly proportional to the memory it holds (resident pages, swap and page tables) as a share of the memory that could be used (total RAM and swap, or the cgroup's limit). `/proc/PID/oom_score_adj` (from -1000 to +1000) is added: +1000 makes a process the first choice, -1000 exempts it (this is what the kernel documentation describes as disabling OOM killing for that task). Critical daemons (`sshd`, the kubelet) typically have a negative adjustment; pods in Kubernetes get adjustments derived from their QoS class. A process's own size still dominates: a database with 20 GB resident is the likely victim.

**Two kinds of OOM.**

1. **System OOM:** the whole machine is out of memory. The log line in `dmesg` or `journalctl -k` starts `Out of memory: Killed process ...`.
2. **cgroup OOM:** a container or systemd service reached its own `memory.max`. The log line says `Memory cgroup out of memory: Killed process ...` and the rest of the machine is unaffected. This is by far the more common one in data platforms: Docker, Kubernetes pods (`OOMKilled`), YARN containers, systemd services with `MemoryMax`.

**Try the cgroup case (Docker, real run).** A 64 MiB limit, no extra swap, and a shell that builds a 200 MB string in a variable:

```text
$ docker run --name t --memory=64m --memory-swap=64m --entrypoint sh IMAGE -c \
    'cat /sys/fs/cgroup/memory.max; cat /sys/fs/cgroup/memory.swap.max;
     x=$(head -c 200000000 /dev/zero | tr "\0" a); echo survived'
67108864
0
$ echo $?
137
$ docker inspect -f 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}' t
OOMKilled=true ExitCode=137
```

The job never printed `survived`. Exit code 137 is 128 + 9: it died from signal 9 (`SIGKILL`), and Docker set `OOMKilled=true`. The kernel's own count is in the cgroup file. A second run, with the allocation in a child shell so the parent could read the counters afterwards, printed:

```text
inner exit=137
low 0
high 0
max 270
oom 14
oom_kill 1
oom_group_kill 0
```

That is `memory.events` from cgroup v2. `max 270` means usage was about to pass the limit 270 times, and direct reclaim had to run each time; `oom 14` counts the times an allocation was about to fail; `oom_kill 1` is the kill itself. Alert on `oom_kill` rather than guessing from exit codes.

**What the kernel log looks like.** On a real system you would read the kill record with `dmesg -T | grep -i -E "out of memory|killed process"` (root needed; the test VM does not allow reading its kernel buffer, so no capture is shown). A typical cgroup line has this shape (**illustrative, not captured on the author's machine**):

```text
Memory cgroup out of memory: Killed process 1234 (java) total-vm:9876543kB, anon-rss:4194304kB, file-rss:10240kB, shmem-rss:0kB, UID:1000 pgtables:9000kB oom_score_adj:999
```

Read it as: which process, its virtual size, and how much of it was anonymous (heap: this is what counted), file-backed and shared resident memory.

**cgroup v2 memory files.** These are the knobs you will meet (from the kernel's cgroup-v2 documentation):

| File | Meaning |
|---|---|
| `memory.max` | Hard limit. Over it: reclaim, then OOM kill. `max` means unlimited |
| `memory.high` | Soft limit. Over it: the group is throttled and reclaimed hard, but not killed |
| `memory.min` / `memory.low` | Protection: memory that should not be reclaimed for others |
| `memory.current` | Current usage, including page cache charged to the group |
| `memory.swap.max` | Swap allowed (0 in the example above) |
| `memory.events` | Counters: `high`, `max`, `oom`, `oom_kill` |
| `memory.oom.group` | If 1, kill the whole group together |
| `memory.stat` | Breakdown: `anon`, `file`, `kernel`, `slab`, ... |
| `memory.pressure` | PSI for this group |

On Kubernetes, a container's `resources.limits.memory` becomes `memory.max`; `requests.memory` feeds scheduling and protection. Exceeding the limit produces `OOMKilled` and `Exit Code: 137` in `kubectl describe pod`. The JVM inside must be sized with headroom: heap plus metaspace, thread stacks, direct buffers and code cache all count toward the limit, as the previous topic noted.

**Leak or not a leak?** Before calling it a leak, separate three things: the page cache (harmless, reclaimable), allocator retention (RSS high but flat after load, see the allocator topic) and real growth of live data. A real leak is **monotonic growth of anonymous memory with steady load**, and a cache that is never evicted looks the same from outside. Tools by level:

- Whole process: graph `RssAnon` or `memory.current` over time; PSI tells you when it hurts.
- Python: `tracemalloc` snapshot comparison. This program caches every request forever, the classic unbounded-cache leak:

```python
import tracemalloc
cache = {}                               # the leak: entries are never evicted
def handle(request_id):
    cache[request_id] = bytearray(10_000)

tracemalloc.start()
before = tracemalloc.take_snapshot()
for i in range(5000):
    handle(i)
after = tracemalloc.take_snapshot()
for stat in after.compare_to(before, "lineno")[:2]:
    print(stat)
```

```text
/private/tmp/oscheck/mem/leakpy.py:4: size=48.3 MiB (+48.3 MiB), count=10001 (+10001), average=5063 B
/private/tmp/oscheck/mem/leakpy.py:8: size=121 KiB (+121 KiB), count=3875 (+3875), average=32 B
```

Line 4, the `cache[...] = bytearray(...)` line, holds 48.3 MiB and grew by exactly that: the culprit (the path in the output is where this example was run).
- JVM: heap dumps and `jcmd`/JFR; a steadily growing old generation after full GCs is a leak.
- Native code: `valgrind --tool=massif` and `heaptrack` (Linux) show which call stacks allocated the live bytes; `jemalloc`/`tcmalloc` heap profilers do the same in production with low overhead; AddressSanitizer's LeakSanitizer reports leaks at exit in tests. These tools are not installed on the test machines, so their output is not shown.

> **Pitfall:** `kill -9` victims leave no stack trace. If a service "just disappears" with exit 137, suspect the OOM killer (or `docker stop` timing out) before suspecting a crash, and check `memory.events`, `dmesg` and the orchestrator's events.

> **Tip:** Setting `oom_score_adj` for the process you most want to keep (`echo -500 | sudo tee /proc/PID/oom_score_adj`) moves the kill to someone else; it does not create memory. User-space daemons such as `systemd-oomd` and `earlyoom` act *before* the machine thrashes, using PSI or free-memory thresholds, and are gentler than the kernel's last resort.

::: deeper
**Why kill instead of failing malloc.** When memory was granted lazily, the fault that cannot be satisfied happens on a plain store, which has no error return, so the only remaining source of frames is killing a process. Strict accounting (mode 2) moves failures to allocation time at the price of refusing legitimate requests.

**Selection details.** `oom_kill.c` in the kernel source computes the score from `rss + swap + page-table bytes`, scaled to 0 to 1000 against the allowed memory, plus `oom_score_adj`; kernel threads and `init` are exempt; tasks sharing a memory descriptor with the victim are killed too; the victim gets access to emergency reserves so it can exit, and an **OOM reaper** thread frees its anonymous memory even if the victim is stuck. With `memory.oom.group=1` the entire cgroup is killed, useful for multi-process services that cannot run half-dead.

**The kill that wasn't OOM.** Exit 137 also comes from `docker stop` after its grace period and from a manual `kill -9`; 143 is `SIGTERM` (128 + 15). Check `OOMKilled` and the kernel log to tell them apart.

**Pressure without kills.** Above `memory.high`, processes are throttled in the allocation path, so a service can get slow with no kill at all; the group's PSI `memory.pressure` shows it, and `systemd-oomd` acts on it.

**Data-platform examples.** Spark executors killed by YARN or Kubernetes for exceeding container memory usually mean off-heap or overhead memory was under-provisioned, not that the heap was too small: raise `spark.executor.memoryOverhead` or reduce executor cores (each task thread brings stacks and buffers). Kafka brokers should keep the JVM heap modest and leave the rest of RAM to the page cache. Elasticsearch refuses to start if `vm.max_map_count` is too low, a related limit that is not an OOM.

> **Interview:** "A process was killed with exit code 137. What do you do?" 137 is `SIGKILL` (128 + 9). Confirm OOM: `dmesg -T | grep -i killed`, `docker inspect` for `OOMKilled`, `memory.events` for `oom_kill`, `kubectl describe pod`. Then find whether the limit was too low for a legitimate peak, or whether memory grows without bound (a leak or an unbounded cache); raise the limit or cap the consumer accordingly.

> **Interview:** "How does the OOM killer choose its victim?" It computes a badness score per process from its resident memory, swap and page tables relative to the memory available to it, adds `oom_score_adj` (from -1000, never kill, to +1000), and kills the highest score. Inside a memory cgroup, only that cgroup's processes are candidates.

> **Interview:** "How would you tell a memory leak from normal cache growth?" Check whether the growth is anonymous memory (`RssAnon`, `memory.stat anon`) or page cache; cache is reclaimable and flat under pressure. A leak keeps growing while the workload is steady and survives GC or `malloc_trim`. Then profile (`tracemalloc`, heap dump, heaptrack, jemalloc profiling) to find who allocated it.
:::

::: check
?? A container with `--memory=64m` exits with code 137 and `OOMKilled=true`. What happened?
The processes inside hit the cgroup's `memory.max`. The kernel could not reclaim enough, invoked the OOM killer inside the cgroup, and sent `SIGKILL` (signal 9, so 128 + 9 = 137).

?? What do `memory.high` and `memory.max` do differently?
`memory.high` is a soft limit: above it the group is throttled and pushed to reclaim but not killed. `memory.max` is the hard limit: above it, after reclaim fails, the OOM killer runs in that cgroup.

?? How can you make a critical process less likely to be chosen, and does that create memory?
Lower its `oom_score_adj` (down to -1000 to exempt it). It creates no memory: something else is killed instead, or the system may still be unable to recover.
:::

::: resources
- Video: [Linux OOM Killer Explained: Why Your Process Was Killed (BashBond)](https://www.youtube.com/watch?v=HZkhfaAOG2M) · reading the kernel log and the score
- Video: [Linux CGroups v2: Memory Limits and RSS Throttling (CodeForData)](https://www.youtube.com/watch?v=9_ntuylW2Ec) · `memory.max` and `memory.high` in practice
- Video: [Container Performance Analysis (Brendan Gregg, Docker)](https://www.youtube.com/watch?v=bK9A5ODIgac) · memory and CPU limits seen from the host
- Docs: [Control Group v2: memory controller (kernel.org)](https://docs.kernel.org/admin-guide/cgroup-v2.html) · every file used in the table above
- Docs: [The /proc filesystem: oom_score_adj (kernel.org)](https://docs.kernel.org/filesystems/proc.html) · how the badness heuristic and the adjustment work
- Docs: [Resource constraints (Docker)](https://docs.docker.com/engine/containers/resource_constraints/) · `--memory`, `--memory-swap` and OOM behaviour
- Article: [Respite from the OOM killer (LWN)](https://lwn.net/Articles/104179/) · how the kernel's OOM selection evolved
:::

## Wrap-up

### Cheat sheet

| Task | Command or fact |
|---|---|
| Page size | `getconf PAGESIZE` (4096 on the Linux VM, 16384 on Apple silicon macOS) |
| Bits per level (x86-64) | 9 × 4 levels + 12-bit offset = 48-bit addresses; 512 entries of 8 bytes per 4 KiB table |
| Effective access time | `h × t_hit + (1 − h) × t_miss` |
| Count page faults of a command | Linux: `/usr/bin/time -v cmd`; macOS: `/usr/bin/time -l cmd`; in code: `getrusage` |
| Minor vs major fault | Minor: no disk I/O (zero page, page cache, COW). Major: reads disk or swap |
| Why is `fork` cheap | Page tables are copied, data pages shared copy-on-write |
| Belady's anomaly | FIFO: more frames can mean more faults (9 to 10 on 1,2,3,4,1,2,5,1,2,3,4,5) |
| Is the machine thrashing | `vmstat 1` (`si`/`so`, `wa`), `cat /proc/pressure/memory` |
| Swap tuning | `sysctl vm.swappiness` (default 60, range 0 to 200); `swapon --show`; `zramctl` |
| Overcommit | `sysctl vm.overcommit_memory` (0 heuristic, 1 always, 2 strict) |
| List a process's mappings | `cat /proc/PID/maps`, `pmap -x PID` |
| Who is really using memory | `cat /proc/PID/smaps_rollup` (Rss vs Pss), `smem -t` |
| How much can a new job use | `free -m`: the `available` column, or `MemAvailable` in `/proc/meminfo` |
| Why RSS stays high after `free` | Freed chunks stay in the allocator; only the top of the `brk` heap shrinks; try `malloc_trim(0)`, `MALLOC_ARENA_MAX`, jemalloc |
| Transparent huge pages | `cat /sys/kernel/mm/transparent_hugepage/enabled`; per region: `madvise(MADV_HUGEPAGE)` |
| NUMA | `numactl --hardware`, `--interleave=all`, `numastat -p PID` |
| Container memory limit | `cat /sys/fs/cgroup/memory.max` and `memory.events` (`oom_kill`) |
| Exit code 137 | `SIGKILL` (128 + 9): check OOM first (`dmesg`, `OOMKilled`, `memory.events`) |
| Protect a process from the OOM killer | `echo -1000 > /proc/PID/oom_score_adj` (moves the kill elsewhere) |
| Find a Python leak | `tracemalloc` snapshot compare; native: heaptrack, massif, jemalloc profiling |

### Practice

::: try
**1. Translate an address by hand.** A 48-bit x86-64 virtual address is `0x00007f1234567890`. Work out the four table indexes and the page offset on paper, then check your answer with a short script.
:::

?? Answer to 1

Shift and mask with `0x1FF` (9 bits):

```python
va = 0x00007F1234567890
print((va >> 39) & 0x1FF, (va >> 30) & 0x1FF, (va >> 21) & 0x1FF, (va >> 12) & 0x1FF, va & 0xFFF)
# Output:
# 254 72 418 359 2192
```

The indexes are 254, 72, 418 and 359, and the offset is 2192 (`0x890`). A translation is four table reads (one per index, starting from the table `CR3` points to), then the frame number from the last entry with the offset appended.

::: try
**2. Predict the faults.** Pages are referenced in the order 1,2,3,4,1,2,5,1,2,3,4,5. With 3 frames, how many page faults does FIFO give? LRU? Then change to 4 frames. Verify with a script, and explain the result to an interviewer in two sentences.
:::

?? A solution to 2

```python
from collections import OrderedDict, deque
def fifo(refs, k):
    frames, q, faults = set(), deque(), 0
    for r in refs:
        if r not in frames:
            faults += 1
            if len(frames) == k: frames.remove(q.popleft())
            frames.add(r); q.append(r)
    return faults
def lru(refs, k):
    frames, faults = OrderedDict(), 0
    for r in refs:
        if r in frames: frames.move_to_end(r)
        else:
            faults += 1
            if len(frames) == k: frames.popitem(last=False)
            frames[r] = True
    return faults
refs = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5]
for k in (3, 4):
    print(k, "frames: FIFO", fifo(refs, k), "LRU", lru(refs, k))
# Output:
# 3 frames: FIFO 9 LRU 10
# 4 frames: FIFO 10 LRU 8
```

FIFO gets worse with more frames (9 to 10), which is Belady's anomaly; LRU improves (10 to 8) because it is a stack algorithm: the pages held with n frames are always a subset of those held with n+1. FIFO evicts by age in memory, not by use, so it can evict a page right before it is needed.

::: try
**3. Measure demand paging.** Write a C program that maps 256 MiB anonymously, prints the number of minor page faults (from `getrusage`) before and after touching one byte per page, then forks a child that writes to a quarter of the pages and prints the child's faults. Explain each number. This is a typical "explain fork and copy-on-write" interview task.
:::

?? A solution to 3

See the program in "Page faults, demand paging and copy-on-write". On an Apple silicon Mac (16 KiB pages) it printed `0 new faults` after `mmap`, `16384 new faults` after touching the pages (256 MiB / 16 KiB), `0` on the second pass and `4096` in the child for a quarter of the pages, while the parent still saw its old value. Explanation: `mmap` only records a mapping; each first touch faults in a zeroed frame; after `fork` the pages are shared read-only, so each child write faults once and copies exactly that page.

::: try
**4. Diagnose a killed container.** A data-loading job in a container with a 512 MB limit disappears with exit code 137 after running for twenty minutes, and `free -m` inside the container shows 15 GB free. Write down, in order, what you would check, and two possible fixes.
:::

?? A solution to 4

`free` inside a container reports the host, so it says nothing about the limit. Check, in order: (1) `docker inspect -f '{{.State.OOMKilled}}'` or `kubectl describe pod` for `OOMKilled`; (2) `cat /sys/fs/cgroup/memory.events` for `oom_kill` and `max`; (3) `memory.current` and `memory.stat` (is it `anon` growing, or `file` cache?) sampled over the 20 minutes; (4) on the host `dmesg -T | grep -i "killed process"` for the victim's `anon-rss`. If `anon` grows steadily with steady input it is a leak or an unbounded buffer (profile with `tracemalloc` or heap dumps); if it jumps with one big batch the limit is too low for the peak. Fixes: stream or chunk the input so peak memory is bounded, or raise the limit to the measured peak plus headroom (and for JVM jobs account for non-heap memory). Setting `oom_score_adj` does not help inside a single-process container.

::: try
**5. Explain a memory report.** `ps` shows a Python service at RSS 3.2 GB with 40 worker processes forked from one parent. The node has 16 GB and no OOM kills. Is the service using 128 GB? How do you find the real number?
:::

?? A solution to 5

No: forked workers share copy-on-write pages with their parent (interpreter, libraries and data loaded before the fork), and RSS counts shared pages in full in every process. Sum PSS instead (`cat /proc/PID/smaps_rollup | grep Pss` per worker, or `smem -t`), or read the service's cgroup `memory.current` if it runs in a systemd unit or container. Expect the real total to be far lower than 128 GB; it grows over time as workers write to shared pages (COW copies), including reference-count updates in Python objects, which is why pre-fork data sharing in Python erodes.

### What comes next

You can now explain how a process's memory is created, translated, shared, evicted and, when necessary, killed, and you can read the numbers that describe it. The next section, **File systems and storage**, takes the other half of the story: most of the memory you saw labelled "cache" holds file data, so next comes how files, directories, inodes, journals and the page cache work on disk, why `fsync` matters, and what happens when disk fills up while `df` and `du` disagree.
