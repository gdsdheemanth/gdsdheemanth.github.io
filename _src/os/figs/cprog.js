/* cprog: Programming the OS: C and system calls, original drawings */
Object.assign(FIGS, {
cprog_build:{ t:"From C source to a running program", cap:"The compiler driver runs four stages. Each .c file becomes an object file on its own; the linker joins objects and libraries into one executable, and the dynamic loader fills in shared libraries at start-up.", svg:S("cprog1", 250, "Build pipeline: source, preprocessor, compiler, assembler, object file, linker, executable, dynamic loader",
  B(10, 50, 100, 56, "box", ["main.c", "util.h"]) +
  A("cprog1", "M110 78 L140 78") +
  B(140, 50, 110, 56, "sp", ["Preprocess", "clang -E"]) +
  A("cprog1", "M250 78 L280 78") +
  B(280, 50, 110, 56, "sp", ["Compile", "clang -S"]) +
  A("cprog1", "M390 78 L420 78") +
  B(420, 50, 110, 56, "sp", ["Assemble", "clang -c"]) +
  A("cprog1", "M530 78 L560 78") +
  B(560, 50, 190, 56, "st", ["main.o", "machine code + symbols"]) +
  T(195, 128, "expanded text", "sm", "middle") + T(335, 128, "assembly", "sm", "middle") + T(475, 128, "object file", "sm", "middle") +
  B(560, 150, 190, 50, "ka", ["Link", "ld, driven by clang"]) +
  A("cprog1", "M655 106 L655 150") +
  B(300, 150, 200, 50, "box", ["libutil.a, libc.so", "other objects"]) +
  A("cprog1", "M500 175 L560 175") +
  B(20, 150, 230, 50, "okf", ["Executable (ELF or Mach-O)", "run it: the loader maps it"]) +
  A("cprog1", "M560 175 L250 175") +
  T(380, 232, "Shared libraries are resolved when the program starts, not at link time.", "sm", "middle")) },

cprog_layout:{ t:"Memory layout of a C process", cap:"One virtual address space per process. Code and constants sit low, the heap grows upwards from the end of the data, the stack grows downwards from the top. Exact addresses change on every run (ASLR).", svg:S("cprog2", 330, "Process address space from low addresses to high addresses: text, read-only data, data, bss, heap, mmap area, stack",
  T(20, 24, "low addresses", "sm") + T(740, 24, "high addresses", "sm", "end") +
  B(20, 36, 200, 40, "box", ["text", "machine code"]) +
  B(20, 76, 200, 40, "fill", ["rodata", "string literals, const"]) +
  B(20, 116, 200, 40, "sp", ["data", "initialised globals"]) +
  B(20, 156, 200, 40, "sp", ["bss", "zeroed globals"]) +
  B(20, 196, 200, 50, "st", ["heap", "malloc, grows up"]) +
  B(20, 246, 200, 36, "box", ["shared libs, mmap", "libc, big allocations"]) +
  B(20, 282, 200, 40, "ka", ["stack", "locals, grows down"]) +
  T(260, 60, "read-only, executable", "sm") + T(260, 100, "read-only, not executable", "sm") +
  T(260, 140, "read-write, copied from the file", "sm") + T(260, 180, "read-write, zero-filled by the kernel", "sm") +
  T(260, 226, "read-write, extended with brk or mmap", "sm") + T(260, 270, "files and anonymous memory", "sm") +
  T(260, 308, "one frame per function call, popped on return", "sm") +
  B(520, 60, 220, 70, "pr", ["char *s = \"hi\";", "s on stack, \"hi\" in rodata"]) +
  B(520, 150, 220, 70, "pr", ["int *p = malloc(4);", "p on stack, 4 bytes on heap"]) +
  B(520, 240, 220, 70, "pr", ["static int n;", "n lives in bss"])) },

cprog_fdtable:{ t:"Descriptors, open file descriptions and files", cap:"A descriptor is an index into a per-process table. Each entry points to an open file description that holds the offset and flags. dup2 and fork make two descriptors share one description, so they share one offset.", svg:S("cprog3", 290, "Per-process file descriptor table pointing to shared open file descriptions and then to files",
  T(20, 24, "Process table (per process)", "b") + T(300, 24, "Open file descriptions (system wide)", "b") + T(600, 24, "Files", "b") +
  B(20, 40, 170, 38, "box", ["0  stdin"]) + B(20, 82, 170, 38, "box", ["1  stdout"]) + B(20, 124, 170, 38, "sp", ["2  stderr"]) +
  B(20, 166, 170, 38, "st", ["3  from open(\"a.txt\")"]) + B(20, 208, 170, 38, "st", ["4  from dup2(3, 4)"]) +
  B(290, 40, 190, 60, "fill", ["terminal", "offset n/a, O_RDWR"]) +
  B(290, 130, 190, 70, "st", ["a.txt", "offset 6, O_RDONLY", "refcount 2"]) +
  B(600, 40, 140, 60, "fill", ["/dev/ttys003", "a device"]) +
  B(600, 130, 140, 70, "okf", ["a.txt", "an inode on disk"]) +
  A("cprog3", "M190 59 L290 65") + A("cprog3", "M190 101 L290 75") + A("cprog3", "M190 143 L290 85") +
  A("cprog3", "M190 185 L290 165", "stc") + A("cprog3", "M190 227 L290 185", "stc") +
  A("cprog3", "M480 65 L600 65") + A("cprog3", "M480 165 L600 165") +
  T(380, 240, "Descriptors 3 and 4 share offset 6: a read on one moves the other.", "sm", "middle") +
  T(380, 262, "A second open(\"a.txt\") would create a new description with its own offset.", "sm", "middle")) },

cprog_pipeline:{ t:"How a shell wires ls | sort | head", cap:"The shell creates one pipe per bar, forks one child per command, and uses dup2 so each child's stdout or stdin is a pipe end. Every unused end must be closed, or readers never see end-of-file.", svg:S("cprog4", 260, "Three processes connected by two pipes",
  B(20, 60, 150, 56, "sp", ["ls /usr/bin", "child 1"]) + B(305, 60, 150, 56, "sp", ["sort -r", "child 2"]) + B(590, 60, 150, 56, "sp", ["head -3", "child 3"]) +
  B(190, 130, 95, 40, "fill", ["pipe A"]) + B(475, 130, 95, 40, "fill", ["pipe B"]) +
  A("cprog4", "M170 88 L237 130", "acc") + A("cprog4", "M237 170 L305 100", "acc") +
  A("cprog4", "M455 88 L522 130", "acc") + A("cprog4", "M522 170 L590 100", "acc") +
  T(170, 60, "fd 1", "sm", "end") + T(305, 56, "fd 0", "sm") + T(455, 56, "fd 1", "sm", "end") + T(590, 56, "fd 0", "sm") +
  B(20, 190, 150, 40, "box", ["shell (parent)"]) +
  T(190, 215, "closes its copies of every pipe end, then waits for the children", "sm")) },

cprog_syscall:{ t:"Path of a system call", cap:"A library call such as write() is a thin wrapper: it puts the call number and arguments in registers and executes a trap instruction. The kernel runs the work in kernel mode and returns a result or a negative errno. A few read-only calls skip the kernel through the vDSO.", svg:S("cprog5", 290, "Path from user code through libc wrapper and trap into the kernel and back, with the vDSO shortcut",
  T(20, 24, "User mode", "b") +
  B(20, 40, 170, 50, "sp", ["Your code", "write(1, buf, n)"]) +
  B(230, 40, 170, 50, "sp", ["libc wrapper", "number in a register"]) +
  B(430, 40, 220, 50, "ka", ["Trap instruction", "svc (arm64), syscall (x86-64)"]) +
  A("cprog5", "M190 65 L230 65") + A("cprog5", "M400 65 L430 65") +
  B(20, 150, 570, 100, "box", []) + T(32, 170, "Kernel mode", "b") +
  B(40, 182, 150, 50, "st", ["Syscall table", "pick handler by number"]) +
  B(230, 182, 160, 50, "st", ["Handler", "checks args, does work"]) +
  B(430, 182, 140, 50, "st", ["Return", "result or -errno"]) +
  A("cprog5", "M540 90 L540 150", "kac") +
  A("cprog5", "M190 207 L230 207") + A("cprog5", "M390 207 L430 207") +
  A("cprog5", "M570 207 L620 207 L620 120 L315 120 L315 90", "dash") +
  T(330, 112, "return to libc, errno set", "sm") +
  B(640, 150, 110, 56, "okf", ["vDSO", "clock_gettime"]) +
  T(695, 226, "no trap needed", "sm", "middle")) },
});
