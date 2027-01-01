Object.assign(FIGS, {
mem_translate:{ t:"Translating an x86-64 address with four levels", cap:"A 48-bit virtual address is cut into four 9-bit indexes and a 12-bit offset. Each index picks one entry in a 4 KiB table, and the last table gives the frame. The offset is copied unchanged.", svg:S("mem1", 320, "A virtual address split into four 9-bit table indexes and a 12-bit offset, walking four page tables to a physical frame",
  T(20, 16, "Virtual address (48 bits)", "b") +
  B(20, 26, 130, 44, "sp", ["bits 47-39", "index into PML4"]) +
  B(160, 26, 130, 44, "sp", ["bits 38-30", "index into PDPT"]) +
  B(300, 26, 130, 44, "sp", ["bits 29-21", "index into PD"]) +
  B(440, 26, 130, 44, "sp", ["bits 20-12", "index into PT"]) +
  B(580, 26, 160, 44, "fill", ["bits 11-0", "offset in page"]) +
  B(20, 150, 130, 44, "box", ["PML4 table", "512 entries"]) +
  B(200, 150, 130, 44, "box", ["PDPT", "512 entries"]) +
  B(380, 150, 130, 44, "box", ["PD", "512 entries"]) +
  B(560, 150, 130, 44, "box", ["PT", "512 entries"]) +
  A("mem1", "M85 70 L85 150") + A("mem1", "M225 70 L265 150") + A("mem1", "M365 70 L445 150") + A("mem1", "M505 70 L625 150") +
  A("mem1", "M150 172 L200 172", "acc") + A("mem1", "M330 172 L380 172", "acc") + A("mem1", "M510 172 L560 172", "acc") +
  T(20, 216, "CR3 points at the PML4 table; each entry points at the next table", "sm") +
  A("mem1", "M625 194 L625 250") + A("mem1", "M730 70 L730 250") +
  B(450, 250, 290, 50, "okf", ["Physical address", "frame from the PT entry + offset"]) +
  T(20, 276, "Four table reads, then the data access: the TLB caches the result", "sm")) },

mem_fault:{ t:"What the kernel does on a page fault", cap:"A page fault is a question, not an error. The kernel checks the address against the process's regions, then either fixes the page table and retries, or sends SIGSEGV.", svg:S("mem2", 330, "Decision flow for a page fault: invalid access gives SIGSEGV, otherwise the kernel maps a zero page, a cached file page, reads from disk or copies a shared page",
  B(230, 10, 300, 50, "fill", ["Access has no usable translation", "CPU raises a page fault"]) +
  A("mem2", "M380 60 L380 100") +
  B(230, 100, 300, 44, "sp", ["Valid region, permission OK?"]) +
  A("mem2", "M230 122 L180 122", "acc") + T(205, 114, "no", "sm", "middle") +
  B(20, 100, 160, 44, "pr", ["SIGSEGV", "segmentation fault"]) +
  T(392, 160, "yes: what is missing?", "sm") +
  B(20, 180, 170, 50, "box", ["Untouched anonymous", "zero frame: minor"]) +
  B(210, 180, 170, 50, "box", ["File page cached", "map it: minor"]) +
  B(400, 180, 170, 50, "st", ["Not in RAM", "read disk: major"]) +
  B(590, 180, 150, 50, "box", ["Write, shared page", "copy: COW, minor"]) +
  A("mem2", "M300 144 L105 180") + A("mem2", "M340 144 L295 180") + A("mem2", "M420 144 L485 180") + A("mem2", "M460 144 L665 180") +
  A("mem2", "M105 230 L300 270") + A("mem2", "M295 230 L340 270") + A("mem2", "M485 230 L420 270") + A("mem2", "M665 230 L460 270") +
  B(230, 270, 300, 44, "okf", ["Fix the page-table entry", "restart the instruction"]))},

mem_layout:{ t:"Layout of a Linux process address space", cap:"Code and data sit low, the heap grows up from the end of them, mmap regions (libraries, files, large allocations) sit in the middle, and the stack grows down from near the top. The kernel owns the upper half.", svg:S("mem3", 380, "Address space from high addresses at the top to low addresses at the bottom: kernel, stack, mmap region, heap, bss and data, code",
  T(20, 24, "high addresses", "sm") +
  B(150, 10, 330, 34, "pr", ["Kernel (not accessible from user mode)"]) +
  B(150, 54, 330, 34, "st", ["Stack"]) + T(500, 76, "grows down, 8 MiB limit by default", "sm") +
  B(150, 98, 330, 30, "fill", ["unused (huge gap)"], false) +
  B(150, 138, 330, 40, "sp", ["mmap region", "libraries, files, big malloc"]) + T(500, 162, "addresses handed out by mmap", "sm") +
  B(150, 188, 330, 30, "fill", ["unused (huge gap)"], false) +
  B(150, 228, 330, 34, "box", ["Heap (brk)"]) + T(500, 250, "grows up: small malloc", "sm") +
  B(150, 272, 330, 34, "box", ["bss and data"]) + T(500, 294, "globals", "sm") +
  B(150, 316, 330, 34, "ka", ["Text (code)"]) + T(500, 338, "read-only, shared", "sm") +
  T(20, 346, "low addresses", "sm"))},

mem_numbers:{ t:"Where the RAM goes, and what the numbers count", cap:"Used is memory that processes and the kernel hold. Cache is file data the kernel can drop. Available is an estimate of what could be given to a new program without swapping: free plus reclaimable cache.", svg:S("mem4", 250, "A bar showing kernel memory, process anonymous memory, page cache and free memory, with brackets for used and available",
  B(20, 40, 92, 60, "st", ["Kernel", "slab, tables"]) +
  B(116, 40, 200, 60, "pr", ["Process memory", "heap, stack (anonymous)"]) +
  B(320, 40, 250, 60, "sp", ["Page cache (buff/cache)", "file data, mostly droppable"]) +
  B(574, 40, 166, 60, "okf", ["Free", "unused frames"]) +
  A("mem4", "M20 128 L316 128", "kac") + T(168, 148, "used (what would not come back)", "sm", "middle") +
  A("mem4", "M320 128 L740 128", "acc") + T(530, 148, "available = free + reclaimable cache", "sm", "middle") +
  T(20, 190, "RSS counts the pages of one process that are in RAM, shared libraries included.", "sm") +
  T(20, 212, "PSS divides shared pages among the processes that map them, so the sum over processes is honest.", "sm") +
  T(20, 16, "Total RAM", "b"))}
});
