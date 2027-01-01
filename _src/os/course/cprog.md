This section teaches you to talk to the operating system directly. Almost every program on a Linux machine, from `bash` to PostgreSQL to the Python interpreter running your Spark driver, is either written in C or sits on top of the C library, and the C library is a thin layer over **system calls** (the functions the kernel offers to programs). It assumes the previous section, *Linux from the command line* (so you can use a terminal, pipes and redirection), and the first section, *What an OS is*, for the ideas of a kernel, user mode and a system call. You need no C background: the first group teaches just enough C to read systems code, and the second group uses it to build a real shell.

**What you will be able to do afterwards**

- Compile and link a C program by hand, say what each stage does, and explain the difference between a static and a shared library.
- Draw the memory layout of a C process (text, data, bss, heap, stack) and predict `sizeof` and alignment for a struct.
- Use `malloc` and `free` correctly, recognise leaks, use-after-free and double-free, and find them with AddressSanitizer and the debuggers.
- Write programs that use `open`, `read`, `write`, `dup2`, `fork`, `exec`, `wait`, `pipe`, signals and TCP sockets, and handle short reads, `EINTR` and errors properly.
- Explain how a shell runs `ls | sort > out.txt` in terms of system calls, and write a small shell that does it.
- Describe what happens between `write(1, buf, n)` in your code and the kernel doing the work, and what `errno`, the vDSO and `strace` are.

**The big picture.** A C program is a set of functions compiled to machine code, laid out in one virtual address space. It cannot touch hardware; to do anything visible (print, read a file, start a process, open a socket) it asks the kernel through a system call. The **C library** (libc) wraps each call in an ordinary function, so `write()` looks like any other function but ends in a trap into the kernel. The kernel hands back a small integer result, or -1 with the reason in `errno`. Everything in the second group is a variation on that pattern: a **file descriptor** (a small integer the kernel gives you) names an open file, pipe or socket, and a handful of calls create, connect and destroy the things descriptors point to. A shell is just a loop around `fork`, `exec`, `wait`, `pipe` and `dup2`.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** All complete programs in this section were compiled with `clang -Wall` on a Mac (Apple clang, arm64) and run there, using only portable POSIX calls. Anything that is Linux-only (`/proc`, `epoll`, `strace`, core files) is marked as such. Type the programs rather than pasting them: the warnings you get from `-Wall` are half the lesson.

## C for systems programming

C is small on purpose. It has no classes, no garbage collector and no runtime checks: a pointer is just an address, and the language trusts you with it. That is why operating systems, databases, language runtimes and network servers are written in it, and why reading C is the quickest way to understand what those systems actually do. This group covers the four things you need before system calls make sense: how source becomes a running program, how data is laid out in memory, how to manage heap memory by hand, and how to find the bugs that result.

If you know Python or Java, the mental shift is this: in C nothing protects you. An out-of-range array index does not raise an exception, it silently reads or writes whatever is next in memory. The tools in the last topic of the group (sanitizers and debuggers) exist because of that.

[[fig:cprog_build]]

### Why C: compiling, linking, headers and the toolchain (gcc, clang, make)

::: plain
Think of building a car from parts made in different workshops. Each workshop (a `.c` file) makes its own parts and labels the holes where other parts must attach ("I need a wheel from somewhere"). The **compiler** makes the parts, the **linker** is the assembly line that matches every label to a real part and bolts them together, and **headers** are the catalogue that tells each workshop what parts exist and what shape they have. **make** is the foreman who rebuilds only the parts whose blueprints changed.
:::

**Why C still matters.** C sits one step above assembly. It maps almost directly to machine instructions, gives you control of memory layout, and produces small programs with no runtime to start. The Linux kernel, `glibc`, Redis, PostgreSQL, the CPython interpreter and the JVM's native parts are C (or C plus C++). When a Python or Java program is slow or crashes in a native library, the stack trace ends in C.

**The four stages.** `clang main.c` looks like one step but runs four. You can stop after any of them. Take three small files:

```c
/* util.h */
#ifndef UTIL_H
#define UTIL_H
int add(int a, int b);
#endif
```

```c
/* util.c */
#include "util.h"
int add(int a, int b) { return a + b; }
```

```c
/* main.c */
#include <stdio.h>
#include "util.h"
#define LIMIT 40
int main(void) {
    printf("sum = %d\n", add(LIMIT, 2));
    return 0;
}
```

1. **Preprocess** (`-E`): textual work. `#include` pastes a file in, `#define` replaces names, `#ifndef` guards remove duplicate declarations. The last lines of `clang -E main.c` are:

```text
int add(int a, int b);
int main(void) {
    printf("sum = %d\n", add(40, 2));
    return 0;
}
```

2. **Compile** (`-S`): turns each `.c` file, alone, into assembly for your CPU. This is where types are checked and optimisation happens.
3. **Assemble** (`-c`): turns assembly into an **object file** (`.o`), machine code plus a **symbol table**. A symbol is a name for a function or global variable.
4. **Link**: joins object files and libraries, matching each use of a symbol to its definition, and writes the executable.

The symbol table is what makes separate compilation work. `nm` lists it (`T` means defined in the code section, `U` means undefined here and to be found elsewhere; on macOS C names get a leading underscore):

```bash
clang -Wall -c main.c util.c      # creates main.o and util.o
nm main.o util.o
```

```text
main.o:
                 U _add
0000000000000000 T _main
                 U _printf

util.o:
0000000000000000 T _add
```

(The real output has a few extra local symbols; I removed them.) `main.o` says "I define `main`, but I need `add` and `printf` from somewhere". The linker finds `add` in `util.o` and `printf` in the C library:

```bash
clang -o prog main.o util.o && ./prog
# sum = 42
```

**What a header is, and is not.** A header holds *declarations* (promises: "a function `add` taking two ints and returning an int exists"). The *definition* (the body) lives in exactly one `.c` file. If you forget the definition, the compiler is happy but the linker fails with `undefined symbol`. If you define the same function in two files, the linker fails with a duplicate symbol. Include guards (`#ifndef`) stop a header from being pasted twice into one file.

**Libraries: static and shared.** A **static library** is an archive of object files; the linker copies the needed ones into your executable. A **shared library** is linked by name and loaded when the program starts, so many programs share one copy in memory and a security fix needs no relinking.

```bash
ar rcs libutil.a util.o                 # static library
clang -o prog2 main.c -L. -lutil        # -L: where to look, -lutil: libutil.a
clang -shared -o libutil.dylib util.c   # shared library (on Linux: -fPIC -shared, file libutil.so)
otool -L prog                           # macOS: which shared libraries it needs
# prog:
#     /usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.40.3)
```

On Linux the tool is `ldd`. Inside a container, `ldd /bin/sh` shows:

```text
	linux-vdso.so.1 (0x0000f5881c1a9000)
	libc.so.6 => /lib/aarch64-linux-gnu/libc.so.6 (0x0000f5881bf60000)
	/lib/ld-linux-aarch64.so.1 (0x0000f5881c160000)
```

Three lines worth understanding: `libc.so.6` is the C library, `ld-linux-aarch64.so.1` is the **dynamic loader** (the program that maps the libraries when your program starts), and `linux-vdso.so.1` is not a file at all (a later topic explains it).

**make.** A `Makefile` states which files depend on which, and `make` rebuilds only what is stale:

```make
CC = clang
CFLAGS = -Wall -Wextra -g

prog: main.o util.o
	$(CC) -o $@ main.o util.o

%.o: %.c util.h
	$(CC) $(CFLAGS) -c $<

clean:
	rm -f prog *.o
```

Recipe lines must start with a **tab**, not spaces. `$@` is the target, `$<` the first dependency.

> **Pitfall:** Compile with warnings on, always: `-Wall -Wextra`. C lets many real bugs through as warnings (a missing `return`, a format string that does not match its argument, an uninitialised variable). Treat them as errors when you learn.

> **Tip:** `gcc` on macOS is a name for Apple's clang, which is why `gcc --version` prints "Apple clang". Flags used in this course work in both compilers. On Linux the usual pair is `gcc` and GNU `make`; macOS ships BSD-flavoured tools and GNU make 3.81, so stick to plain Makefile syntax.

::: deeper
**Executable formats.** Linux executables are **ELF** (Executable and Linkable Format); macOS uses **Mach-O**; Windows uses PE. `file prog` on the Mac prints `Mach-O 64-bit executable arm64`. You can read an ELF header with nothing but `od`. The first 20 bytes of `/bin/sh` inside the Linux container were:

```text
 7f 45 4c 46 02 01 01 00 00 00 00 00 00 00 00 00
 03 00 b7 00
```

`7f 45 4c 46` is the magic number (`0x7f`, then the letters `ELF`). `02` means 64-bit, `01` little-endian. The next two bytes at offset 16 are the file type: `03` is `ET_DYN`, which is both shared libraries and position-independent executables (PIE). Bytes 18 and 19 are the machine: `b7` (183) is AArch64; an x86-64 binary has `3e` there. On a Linux box, `readelf -h`, `readelf -S` and `objdump -d` go much further (the test container and the Mac do not have them, so this guide does not show their output).

**Relocation and the dynamic loader.** An object file does not know final addresses. It contains **relocations**: notes saying "patch the address of symbol X here". The linker resolves those it can. For shared libraries the final address is only known at run time, because the library can be loaded anywhere (and at a random place, for security). Code in shared libraries is compiled as **position-independent code** (`-fPIC`), and calls to library functions go through a table (the PLT and GOT on Linux) that the loader fills in, often lazily on the first call. You will see the effect in profiles as small stubs before every libc call.

**Static versus dynamic trade-offs.**

| | Static linking | Dynamic linking |
|---|---|---|
| Binary size | Larger (library code copied in) | Small |
| Start-up | No loading step | Loader maps and resolves libraries |
| Deployment | One file, runs on any compatible kernel | Needs the right library versions installed |
| Security fixes | Rebuild and redeploy every program | Update the library once |
| Typical use | Go binaries, minimal containers (`scratch`, Alpine with musl) | Most distribution packages |

**Optimisation levels.** `-O0` (default) keeps code simple for debugging. `-O2` is the usual release level. `-O3` adds more aggressive transformations. With optimisation on, the compiler may reorder, inline or delete code, and code with *undefined behaviour* (signed overflow, reading outside an array) may be compiled into something surprising. Debug with `-O0 -g`, measure with `-O2`.

> **Interview:** "What happens between typing `gcc main.c` and running `./a.out`?" Four stages: the preprocessor expands `#include` and macros; the compiler turns each translation unit into assembly; the assembler makes an object file with machine code and a symbol table; the linker resolves symbols across object files and libraries and writes the executable. At run time the kernel maps the executable, and for a dynamically linked program the dynamic loader maps the shared libraries and resolves symbols before `main` is called.

> **Interview:** "Static versus shared library?" A static library (`.a`) is copied into the executable at link time: bigger binary, no runtime dependency. A shared library (`.so`) is mapped at start-up and shared between processes: smaller binaries and central security updates, but version mismatches ("dependency hell") become possible.

**What runs before `main`.** The kernel starts the program at its entry point (`_start`), supplied by the C runtime. It sets up the stack with `argc`, `argv` and the environment, initialises libc, runs constructors, then calls `main`. When `main` returns, libc calls `exit` with the return value, which flushes stdio buffers and finally makes the `exit_group` system call on Linux.
:::

::: check
?? What is the difference between a declaration and a definition, and what error does each kind of mistake give?
A declaration (normally in a header) says a function or variable exists and what type it has; the definition provides the body or storage, in exactly one `.c` file. A missing definition compiles but fails at link time with an undefined symbol; a definition in two files fails at link time with a duplicate symbol.

?? Why does `clang -c main.c` succeed even though `add` is not defined anywhere in that file?
Compiling handles one file at a time and only needs the declaration from the header to check types. The call is recorded in the object file as an undefined symbol (`U _add` in `nm`), and the linker resolves it later.

?? A binary built on one Linux machine fails on another with "libfoo.so.2: cannot open shared object file". What happened and how do you investigate?
The program was dynamically linked and the second machine lacks that shared library. Run `ldd ./prog` to list the needed libraries and which are missing, then install the right package, or link the library statically.
:::

::: resources
- Docs: [GNU make manual](https://www.gnu.org/software/make/manual/make.html) · the complete reference; read the introduction and "Rules" first
- Docs: [man7: elf(5)](https://man7.org/linux/man-pages/man5/elf.5.html) · the ELF format described field by field
- Docs: [man7: ld.so(8)](https://man7.org/linux/man-pages/man8/ld.so.8.html) · how the dynamic loader finds and maps shared libraries
- Article: [How statically linked programs run on Linux](https://eli.thegreenplace.net/2012/08/13/how-statically-linked-programs-run-on-linux) · Eli Bendersky on what happens before `main`
- Article: [Load-time relocation of shared libraries](https://eli.thegreenplace.net/2011/08/25/load-time-relocation-of-shared-libraries) · why position-independent code exists
- Video: [Compiling C programs with multiple files](https://www.youtube.com/watch?v=2YfM-HxQd_8) · Jacob Sorber on headers, object files and linking
- Video: [How to write your own code libraries in C](https://www.youtube.com/watch?v=JbHmin2Wtmc) · Jacob Sorber on building static and shared libraries
:::

### Pointers, arrays, structs and the memory layout of a C program

::: plain
Memory is a very long street of numbered mailboxes, each holding one byte. A **variable** is a name for one or more neighbouring mailboxes. A **pointer** is a slip of paper with a mailbox number written on it: it is not the thing, it tells you where the thing is. An **array** is a row of identical houses side by side, and a **struct** is one house with several rooms of different sizes. The operating system gives each program its own private street and decides which stretches hold code, which hold data and which are kept for the stack.
:::

**Pointers in five lines.** `&x` is the address of `x`; `*p` follows pointer `p` to the value; `p + 1` moves by one *element*, not one byte.

```c
int arr[4] = {10, 20, 30, 40};
int *p = arr;                 /* an array name becomes a pointer to its first element */
/* arr[2] and *(p + 2) are the same thing, and p + 1 is sizeof(int) bytes after p */
```

Here is a complete program that prints these facts (`sizes.c`):

```c
#include <stdio.h>
#include <stddef.h>

struct bad  { char a; int b; char c; };
struct good { int b; char a; char c; };

int main(void) {
    printf("sizeof(char)=%zu short=%zu int=%zu long=%zu pointer=%zu\n",
           sizeof(char), sizeof(short), sizeof(int), sizeof(long), sizeof(void *));
    printf("struct bad : size %zu, offsets a=%zu b=%zu c=%zu\n",
           sizeof(struct bad), offsetof(struct bad, a), offsetof(struct bad, b), offsetof(struct bad, c));
    printf("struct good: size %zu\n", sizeof(struct good));
    int arr[4] = {10, 20, 30, 40};
    int *p = arr;
    printf("arr[2]=%d *(p+2)=%d sizeof(arr)=%zu sizeof(p)=%zu\n", arr[2], *(p + 2), sizeof(arr), sizeof(p));
    printf("p+1 is %ld bytes after p\n", (long)((char *)(p + 1) - (char *)p));
    return 0;
}
```

```text
sizeof(char)=1 short=2 int=4 long=8 pointer=8
struct bad : size 12, offsets a=0 b=4 c=8
struct good: size 8
arr[2]=30 *(p+2)=30 sizeof(arr)=16 sizeof(p)=8
p+1 is 4 bytes after p
```

This run is on a 64-bit Mac; on 64-bit Linux the numbers are the same. (On 64-bit Windows `long` is 4 bytes, one reason to use `int64_t` from `<stdint.h>` when size matters.)

**Alignment and padding.** The CPU reads an `int` fastest (on some CPUs only) when its address is a multiple of 4. The compiler therefore inserts **padding**. In `struct bad`, `a` is at offset 0, three padding bytes follow, `b` is at offset 4, `c` at offset 8, and three more bytes pad the struct so that arrays of it stay aligned: 12 bytes for 6 bytes of data. Putting the largest member first (`struct good`) gives 8. For millions of records, field order is a real memory saving. Network and file formats should not be read by casting a struct over raw bytes: padding and byte order differ between machines.

**Arrays are not pointers, but they decay.** `sizeof(arr)` is 16 (4 ints), but when you pass `arr` to a function it becomes a pointer to its first element and the length is lost:

```c
static void f(int a[4]) { printf("inside f: sizeof(a)=%zu\n", sizeof(a)); }
/* main: int a[4]; sizeof(a) is 16, and inside f: sizeof(a)=8 */
```

Clang warns: `sizeof on array function parameter will return size of 'int *'`. That is why C functions take a pointer *and* a length. Strings are arrays of `char` ending in a zero byte (`'\0'`); `strlen` walks until it finds the zero, so a missing terminator means reading past the end.

**The memory layout of a process.** The kernel gives every process its own **virtual address space** (the memory chapter explains how it is mapped). A C program's space has these regions:

| Region | Holds | Notes |
|---|---|---|
| **text** | Machine code | Read-only and executable; shared between processes running the same file |
| **rodata** | String literals, `const` globals | Read-only; writing to a literal crashes |
| **data** | Globals and statics with a non-zero initial value | Read-write, copied from the executable file |
| **bss** | Globals and statics initialised to zero | Read-write, not stored in the file, zero-filled by the kernel |
| **heap** | Memory from `malloc` | Grows upwards (towards higher addresses) |
| **mmap area** | Shared libraries, large allocations, mapped files | Between heap and stack |
| **stack** | Local variables, arguments, return addresses | One frame per call; grows downwards |

[[fig:cprog_layout]]

Let us check that with a program (`layout.c`) that prints one address from each region:

```c
#include <stdio.h>
#include <stdlib.h>

int initialised = 7;          /* data */
int zeroed;                   /* bss */
const char *msg = "hello";    /* the pointer is in data, the literal in rodata */
void where(void) {}

int main(void) {
    int local = 1;
    int *heap = malloc(sizeof *heap);
    printf("code   (function)   %p\n", (void *)where);
    printf("rodata (literal)    %p\n", (const void *)msg);
    printf("data   (initialised)%p\n", (void *)&initialised);
    printf("bss    (zeroed)     %p\n", (void *)&zeroed);
    printf("heap   (malloc)     %p\n", (void *)heap);
    printf("stack  (local)      %p\n", (void *)&local);
    free(heap);
    return 0;
}
```

One run on the Mac printed:

```text
code   (function)   0x1001b8548
rodata (literal)    0x1001b865c
data   (initialised)0x1001c0000
bss    (zeroed)     0x1001c0010
heap   (malloc)     0x1009a91e0
stack  (local)      0x16fc46938
```

Code and rodata are next to each other at the lowest addresses, data and bss follow, the heap is higher and the stack highest. Your numbers will differ, and they change on every run because of **ASLR** (address space layout randomisation, a security feature). The ordering stays. On Linux, `cat /proc/self/maps` (and `/proc/PID/maps` for any process) shows the real regions with permissions and the file behind each.

> **Pitfall:** `char *s = "hi"; s[0] = 'H';` crashes: the literal lives in read-only memory. Write `char s[] = "hi";` to get a writable copy on the stack.

> **Pitfall:** Returning the address of a local variable (`return &local;`) hands the caller a pointer into a stack frame that no longer exists. The compiler warns (`-Wreturn-stack-address` in clang); listen to it.

::: deeper
**The stack frame.** Each call pushes a frame holding the return address, saved registers, the function's local variables and sometimes arguments. Deep or infinite recursion exhausts the stack (default limit 8 MiB on Linux, check with `ulimit -s`), and the process gets `SIGSEGV`: a **stack overflow**. Large local arrays (a 10 MB `char buf[10000000]`) do the same, so big buffers belong on the heap. Overwriting a stack buffer past its end can corrupt the return address, the classic security bug; compilers add **stack canaries** and the OS uses non-executable stacks and ASLR to make exploitation harder (the networking and security course covers this).

**Pointer arithmetic and `void *`.** `p + n` adds `n * sizeof(*p)` bytes. `void *` has no element size, so you cannot dereference or do arithmetic on it in standard C; cast to `char *` to step by bytes. `NULL` is a pointer value meaning "nothing"; dereferencing it is undefined behaviour, and in practice a crash, because the lowest page of the address space is left unmapped.

**`const`, `static` and storage.** `static` on a global or function means "private to this file" (internal linkage); `static` on a local variable means "one copy for the whole program, kept between calls" (it lives in data or bss). `const int *p` is a pointer to a read-only int; `int *const p` is a read-only pointer. Read declarations right to left.

**Struct layout rules.** Each member is aligned to its own size; the struct is aligned to its largest member; the total size is rounded up to that alignment. Tools: `offsetof`, `_Alignof`, `__attribute__((packed))` (removes padding, but unaligned access is slower and can fault on some CPUs). Compilers may not reorder members in C, which is why a layout that is ABI (application binary interface) stable is part of a library's contract.

**Endianness.** Both x86-64 and arm64 are little-endian: the least significant byte of a multi-byte integer is stored at the lowest address. Network protocols use big-endian ("network byte order"), which is why sockets code calls `htons` and `htonl` (you will meet them in the sockets topic).

> **Interview:** "Where do local variables, globals, string literals and `malloc`ed memory live?" Locals are on the stack, automatically freed when the function returns. Initialised globals are in the data segment and zero-initialised globals in bss. String literals are in read-only data. `malloc` memory is on the heap (or in an mmap region for large blocks), alive until `free`.

> **Interview:** "What is the size of this struct and why?" Work it out with alignment: each member starts at a multiple of its size, and the total is rounded up to the largest member's alignment. Reordering members from large to small usually shrinks it.
:::

::: check
?? Why does `sizeof(arr)` give 16 in `main` but 8 inside a function that received `arr`?
In `main`, `arr` is an array of four ints, so its size is 4 times 4. When it is passed to a function it decays to a pointer to its first element, and `sizeof` of a pointer is the pointer size, 8 bytes on a 64-bit machine. The length must be passed separately.

?? `struct { char a; int b; char c; }` is 12 bytes, not 6. Why, and how do you shrink it?
The `int` must start at a multiple of 4, so 3 padding bytes follow `a`, and 3 more follow `c` so that an array of structs keeps every `int` aligned. Putting `b` first (then `a`, `c`) makes it 8 bytes.

?? Where does a global `int counter;` live, and what value does it have at start?
In the bss segment, which the kernel zero-fills, so it starts at 0. It is not stored in the executable file, which keeps the file small.
:::

::: resources
- Book: [Beej's Guide to C Programming](https://beej.us/guide/bgc/) · free, clear treatment of pointers, arrays, structs and strings
- Book: [OSTEP: Interlude, Memory API](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-api.pdf) · stack, heap and the common memory bugs, free chapter
- Course: [CS50x 2025, Lecture 4: Memory](https://www.youtube.com/watch?v=kcRdFGbzR1I) · Harvard's lecture on pointers, malloc and the stack
- Video: [The call stack and stack overflows](https://www.youtube.com/watch?v=jVzSBkbfdiw) · Jacob Sorber on frames and what overflows them
- Video: [How processes get more memory (mmap, brk)](https://www.youtube.com/watch?v=XV5sRaSVtXQ) · Jacob Sorber on how the heap and mmap regions grow
- Article: [Anatomy of a program in memory](https://manybutfinite.com/post/anatomy-of-a-program-in-memory/) · Gustavo Duarte's classic walk through the Linux address space
- Docs: [man7: proc(5) `/proc/PID/maps`](https://man7.org/linux/man-pages/man5/proc_pid_maps.5.html) · how to read the real layout on Linux
:::

### Manual memory management: malloc, free, leaks and use-after-free

::: plain
Borrowing a tool from a shared workshop: you ask the clerk for a drill (`malloc`), and you must return it (`free`) when finished. If you forget, nobody else can use the drill (a **leak**). If you keep using it after returning it, somebody else may be using it by then (**use-after-free**). If you return it twice, the clerk's ledger gets corrupted (**double free**). Languages with garbage collection hire a clerk who tracks this for you; C does not, so you must keep a strict habit of knowing who owns each allocation.
:::

**The API.** Four functions from `<stdlib.h>` cover almost everything:

| Call | What it does |
|---|---|
| `malloc(n)` | Returns a pointer to `n` bytes of uninitialised memory, or `NULL` on failure |
| `calloc(count, size)` | Like `malloc(count * size)`, zero-filled, and it checks the multiplication for overflow |
| `realloc(p, n)` | Resizes a block, possibly moving it; returns the new pointer, or `NULL` (the old block is then still valid) |
| `free(p)` | Gives the block back. `free(NULL)` does nothing |

Rules that prevent most bugs: check for `NULL`; use `sizeof *p` rather than a type name so the size follows the pointer type (`p = malloc(n * sizeof *p)`); free exactly once; never touch a block after freeing it; set the pointer to `NULL` after `free` if it stays in scope.

**A correct growing array.** The one idiom worth learning by heart is the safe `realloc`: assign to a temporary first, because on failure `realloc` returns `NULL` and assigning it straight to your only pointer would leak the old block.

```c
#include <stdio.h>
#include <stdlib.h>

struct vec { int *data; size_t len, cap; };

static int vec_push(struct vec *v, int x) {      /* 0 on success, -1 if out of memory */
    if (v->len == v->cap) {
        size_t ncap = v->cap ? v->cap * 2 : 4;
        int *p = realloc(v->data, ncap * sizeof *p);   /* temporary first */
        if (!p) return -1;
        v->data = p;
        v->cap = ncap;
    }
    v->data[v->len++] = x;
    return 0;
}

static void vec_free(struct vec *v) { free(v->data); v->data = NULL; v->len = v->cap = 0; }

int main(void) {
    struct vec v = {0};
    for (int i = 0; i < 10; i++)
        if (vec_push(&v, i * i) < 0) { perror("vec_push"); vec_free(&v); return 1; }
    printf("len=%zu cap=%zu last=%d\n", v.len, v.cap, v.data[v.len - 1]);
    vec_free(&v);
    return 0;
}
// Output:
// len=10 cap=16 last=81
```

Doubling the capacity makes appends cost O(1) on average, the same trick behind Python lists and Java's `ArrayList`. It also compiled and ran clean under AddressSanitizer (`-fsanitize=address`).

**Ownership conventions.** C has no language feature for "who frees this". You need a convention, written in the comments and names:

- The function that allocates documents that the caller owns the result (`dup_upper` below returns memory the caller must `free`).
- A function that only reads takes a `const` pointer and never frees it.
- A function that stores a pointer says whether it takes ownership.
- One allocation, one owner, one `free`. Allocation and release of a *group* of objects belong in a matched pair (`thing_new` and `thing_free`).

**The classic bugs, each with a real tool report.** All four programs below were compiled with `clang -g -fsanitize=address` on the Mac and run.

*1. Leak.* Forgetting `free`:

```c
char *dup_upper(const char *s) {
    char *out = malloc(strlen(s) + 1);
    if (!out) return NULL;
    for (size_t i = 0; (out[i] = (s[i] >= 'a' && s[i] <= 'z') ? s[i] - 32 : s[i]); i++) {}
    return out;          /* caller owns the result and must free it */
}
int main(void) {
    for (int i = 0; i < 3; i++) {
        char *u = dup_upper("leak me");
        printf("%s\n", u);
        /* bug: free(u) is missing */
    }
    return 0;
}
```

The macOS `leaks` tool reports what is still allocated at exit:

```text
Process 8332: 3 leaks for 48 total leaked bytes.
```

(Each 8-byte string took a 16-byte block.) On Linux, AddressSanitizer includes a leak checker that prints the same kind of report at exit; Apple's build of ASan does not support it ("detect_leaks is not supported on this platform"). A leak in a short command is harmless; in a long-running server it is a slow crash, and the OS's out-of-memory killer ends it.

*2. Use after free.* `free(name); printf("%s\n", name);` makes ASan stop the program:

```text
==8357==ERROR: AddressSanitizer: heap-use-after-free on address 0x602000000930 ...
READ of size 2 at 0x602000000930 thread T0
    #2 0x100a38858 in main uaf.c:9
freed by thread T0 here:
    #1 0x100a38840 in main uaf.c:8
previously allocated by thread T0 here:
```

It tells you where the bad read is (line 9), where the block was freed (line 8) and where it was allocated. Without the tool, the program often "works" because the freed bytes are still there, which makes this bug dangerous: after the allocator reuses the block for something else, the stale pointer reads or overwrites that other data. Use-after-free is a leading cause of exploitable security holes (the networking and security course returns to this).

*3. Heap buffer overflow.* `int *a = malloc(4 * sizeof(int)); a[4] = 1;` writes one element past the end:

```text
==8372==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x602000000940 ...
WRITE of size 4 at 0x602000000940 thread T0
    #0 0x1041e060c in main oob.c:4
allocated by thread T0 here:
    #1 0x1041e05b4 in main oob.c:3
SUMMARY: AddressSanitizer: heap-buffer-overflow oob.c:4 in main
```

*4. Double free.* `free(p); free(p);`:

```text
==8394==ERROR: AddressSanitizer: attempting double-free on 0x602000000930 in thread T0:
    #1 0x104eb05c0 in main dbl.c:2
freed by thread T0 here:
    #1 0x104eb05b8 in main dbl.c:2
```

Unlike these, plain glibc on Linux often aborts with a message about a double free (or invalid pointer), but not always. The corrupted allocator state can also show up later, somewhere unrelated.

> **Pitfall:** `malloc` returning `NULL` is real (and on Linux, with default overcommit, often arrives later as the OOM killer instead). Still check it in library code. A common outright bug is `malloc(strlen(s))`, one byte too short for the terminating zero.

> **Tip:** Rules that remove whole bug classes: allocate and free in the same function when you can; free in reverse order of allocation; in functions with many exits, use a single `cleanup:` label with `goto` (this is standard style in the Linux kernel). Run tests under ASan in CI.

::: deeper
**What `malloc` does inside.** `malloc` is a library function, not a system call. The allocator (glibc's ptmalloc, jemalloc, tcmalloc, macOS's own) asks the kernel for big regions with `brk`/`sbrk` (move the end of the heap) or `mmap` (map anonymous pages), then carves them into blocks. Each block has a small header holding its size; free blocks are kept in lists ("bins") by size class so a later `malloc` can reuse them. Requests above a threshold (128 KiB by default in glibc, adjustable) get their own `mmap` and are returned to the kernel with `munmap` on `free`. Small blocks are usually *not* returned to the OS when freed: the process memory you see in `top` (RSS) can stay high after `free`. That is normal, and it is why "memory that does not shrink" is not proof of a leak.

**Fragmentation.** Many allocations of different sizes leave holes too small to reuse (external fragmentation); rounding sizes up to size classes wastes space inside blocks (internal). Long-running servers pick allocators for this reason: Redis ships jemalloc, and many services swap in tcmalloc or jemalloc to reduce fragmentation and lock contention across threads. The memory section covers how the kernel side (virtual memory, page faults, overcommit) works.

**Lazy allocation.** On Linux, `malloc(1 << 30)` usually succeeds instantly and uses almost no RAM: pages are mapped but only backed by physical memory when first touched. So `malloc` returning a non-NULL pointer does not guarantee the memory exists; running out shows up as the OOM killer, not as `NULL`. macOS behaves differently in the details.

**Other memory bugs.** *Uninitialised reads* (`malloc` does not zero memory; use `calloc` or `memset`). *Stack use after return* (pointer to a dead local). *Invalid free* (freeing a pointer that did not come from `malloc`, or the middle of a block). *Integer overflow in a size computation* (`malloc(n * sizeof *p)` with a huge `n` wraps around to a small number, then the loop writes far past it; `calloc` checks this, and so does `reallocarray` on Linux and BSD).

> **Interview:** "What is a memory leak, and how do you find one?" Allocated memory that is no longer reachable and never freed, so usage grows. Find it with Valgrind (`--leak-check=full`), LeakSanitizer (part of ASan on Linux), or `leaks` on macOS; in a running process, watch RSS over time and use an allocator's profiling (for example jemalloc heap profiling).

> **Interview:** "Difference between a dangling pointer and a leak?" A leak is memory you forgot to free (you lost the pointer). A dangling pointer is the reverse: you still have a pointer, but the memory was freed (or was a local that went out of scope). Using it is undefined behaviour.

> **Interview:** "Is `free` a system call?" No. It is a libc function that usually puts the block on a free list for reuse. It only calls into the kernel (`munmap`, or `brk` to shrink the heap) in particular cases.
:::

::: check
?? Why should `p = realloc(p, n)` be avoided?
If `realloc` fails it returns `NULL` and leaves the old block allocated. Assigning that `NULL` over your only pointer leaks the old block and loses the data. Use a temporary pointer, check it, then assign.

?? A function returns a pointer obtained from `malloc`. How does the caller know it has to call `free`?
Only by convention and documentation: C does not encode ownership. Good code states it in the comment and in naming (`make_`, `_new`, `_dup` imply "you own it"), and provides a matching release function.

?? After `free(p)`, your program still prints the right data through `p`. Is the code correct?
No. It is use-after-free, undefined behaviour that happens to appear to work while the allocator has not reused the block. It can break later, with different input or a different allocator. Tools like AddressSanitizer detect it immediately.
:::

::: resources
- Book: [OSTEP: Interlude, Memory API](https://pages.cs.wisc.edu/~remzi/OSTEP/vm-api.pdf) · `malloc`, `free` and the usual mistakes, short free chapter
- Docs: [man7: malloc(3)](https://man7.org/linux/man-pages/man3/malloc.3.html) · the API, return values and what to check
- Docs: [man7: mallopt(3)](https://man7.org/linux/man-pages/man3/mallopt.3.html) · glibc allocator tuning knobs such as the mmap threshold
- Article: [Understanding glibc malloc](https://sploitfun.wordpress.com/2015/02/10/understanding-glibc-malloc/) · how arenas, bins and chunks work in ptmalloc
- Video: [Allocating memory with malloc, calloc, realloc and free](https://www.youtube.com/watch?v=P6oqhAxV0dA) · Jacob Sorber, a three-minute refresher
- Video: [Fixing memory leaks in a hash table, in C](https://www.youtube.com/watch?v=OQHDEhLKVv0) · Jacob Sorber, a worked leak hunt with tools
- Course: [CS50x 2025, Lecture 4: Memory](https://www.youtube.com/watch?v=kcRdFGbzR1I) · pointers, malloc and Valgrind in a full lecture
:::

### Debugging with gdb, Valgrind and AddressSanitizer

::: plain
A debugger is a pause button with X-ray vision: you stop the program at a chosen line and look at every variable and the chain of calls that led there. A **sanitizer** is a smoke alarm built into the program: the compiler adds checks around every memory access, and the program shouts, with file and line, the instant it breaks a rule. **Valgrind** does the same job by running your unmodified program on a simulated CPU, slower, but without recompiling.
:::

**Start with the compiler.** Build with `-g` (keep file and line information) and `-O0` (no reordering, so variables are where the source says). Use `-Wall -Wextra`. Many bugs die here.

**AddressSanitizer (ASan).** Add `-fsanitize=address -g` to compile *and* link. Roughly, the compiler puts "red zones" around allocations and checks a shadow map before every load and store. It catches heap and stack overflows, use-after-free and double-free, with the allocation and free stacks, as you saw in the previous topic. It slows the program about two to three times, which is cheap enough for tests. ASan works with both clang and gcc, on macOS and Linux. **UndefinedBehaviorSanitizer** (`-fsanitize=undefined`) catches things such as signed overflow. This program does `INT_MAX + 1`:

```c
#include <limits.h>
#include <stdio.h>
int main(int argc, char **argv) {
    (void)argv;
    int x = INT_MAX - 1 + argc;      /* argc is 1, so x is INT_MAX */
    x = x + 1;                       /* undefined behaviour: signed overflow */
    printf("%d\n", x);
    return 0;
}
```

```text
ub.c:6:11: runtime error: signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'
-2147483648
```

Other sanitizers: `-fsanitize=thread` finds data races (the synchronisation section uses it) and `-fsanitize=memory` (clang on Linux) finds reads of uninitialised memory. Do not combine ASan and TSan in one build.

**Valgrind (Linux; limited on macOS).** `valgrind --leak-check=full ./prog` runs the program on a virtual CPU and reports invalid reads and writes, use of uninitialised values and leaks, with no recompilation (but build with `-g` for line numbers). It is 10 to 50 times slower. Valgrind is not installed on the Mac or in the test image used for this guide, so no output is shown here. Read the report from the bottom: the "LEAK SUMMARY" says *definitely lost*, *indirectly lost*, *possibly lost* and *still reachable*. Only the first two are usually real leaks. Use Valgrind when you cannot rebuild the program; use ASan by default.

**gdb and lldb.** On Linux the standard debugger is **gdb**; on macOS it is **lldb** (and clang's ecosystem). The commands are close:

| Task | gdb | lldb |
|---|---|---|
| Start with arguments | `gdb --args ./prog a b` | `lldb -- ./prog a b` |
| Run | `run` | `run` |
| Breakpoint on function or line | `break sum` / `break sum.c:5` | `breakpoint set -n sum` / `b sum.c:5` |
| Step over / into / out | `next` / `step` / `finish` | `next` / `step` / `finish` |
| Continue | `continue` | `continue` |
| Show locals | `info locals` | `frame variable` |
| Print an expression | `print total`, `print *p`, `print arr[0]@4` | `print total`, `p *p` |
| Call stack | `backtrace` | `bt` |
| Move between frames | `up`, `down`, `frame 2` | `up`, `down`, `frame select 2` |
| Stop when a variable changes | `watch total` | `watchpoint set variable total` |
| Conditional breakpoint | `break sum if i == 2` | `breakpoint set -n sum -c 'i == 2'` |
| Examine raw memory | `x/8xb p` | `memory read -c 8 p` |

A session for a program that crashes looks like: `gdb ./prog`, `run`, the program stops at the fault with `Program received signal SIGSEGV`, then `bt` shows the call chain and `up` plus `info locals` shows what the variables were. That is often all you need.

I could not demonstrate a live lldb session: in the environment where this guide was tested, lldb would not launch a process, and gdb is not installed on the Mac. The commands above are the documented ones. On your own Mac, the first use of lldb asks for developer-tools permission.

**Core files.** A **core dump** is a snapshot of a crashed process's memory and registers, so you can debug it afterwards (`gdb ./prog core`, then `bt`). They are often disabled. Enable with `ulimit -c unlimited` in the shell that starts the program. Where the file goes depends on the system:

```text
# inside a Linux container: cat /proc/sys/kernel/core_pattern
core
# on this Mac: sysctl kern.corefile
kern.corefile: /cores/core.%P
```

On Linux, `core` means a file named `core` in the current directory; on a modern distribution with systemd the pattern usually pipes cores to `systemd-coredump`, and `coredumpctl list` and `coredumpctl gdb` are the tools. Containers share the host kernel's pattern.

> **Pitfall:** Printing with `printf` to debug is fine, but stdout is buffered when it is not a terminal: output printed just before a crash can be lost. Use `fprintf(stderr, ...)` (unbuffered), or call `fflush`.

> **Tip:** When a bug disappears under the debugger, suspect uninitialised memory or a data race: debug builds change layout and timing. Reproduce under ASan/TSan first.

::: deeper
**How a debugger stops a program.** On Linux, gdb uses the `ptrace` system call. It replaces the instruction at a breakpoint with a trap instruction (`int3` on x86-64, a `brk` on arm64); when the CPU executes it, the kernel sends the process `SIGTRAP`, and gdb, which is the tracer, gets control. It restores the original instruction, steps once, and re-inserts the trap. A **watchpoint** uses CPU debug registers (a few per core) so it costs nothing, while a software watchpoint single-steps and is thousands of times slower. `strace` uses the same `ptrace` call to stop at each system call (see the last topic).

**Reading a backtrace.** Each line is a stack frame: function, arguments, file and line. The top frame is where the program stopped; the callers are below it. With optimisation on, frames may be missing (inlining) and variables "optimised out"; rebuild with `-O0` or `-Og`. Stripped binaries have no function names: keep debug symbols in a separate file (`-g`, then `objcopy --only-keep-debug`), which distributions ship as `-dbg` or `debuginfo` packages.

**Sanitizer details worth knowing.** ASan's shadow memory maps every 8 bytes of address space to 1 shadow byte, so memory use roughly doubles or triples. It keeps freed blocks in a "quarantine" so that use-after-free is detected instead of hitting a recycled block. It does not find uninitialised reads or leaks by itself on macOS. A stack overflow error reported by ASan needs symbolising of the stack trace: on macOS this uses `atos`, and on Linux `llvm-symbolizer` or `addr2line`.

**Debugging in production.** Attach to a live process with `gdb -p PID` (it pauses the process, so use with care) or take a core with `gcore`. Prefer non-stopping tools for live systems: `strace -p`, `perf`, `bpftrace`, or application logs (the performance section covers them). For crash loops, enable core dumps and collect the core and the exact binary, since a core without the matching binary and symbols is hard to read.

> **Interview:** "A C program crashes with a segmentation fault. How do you debug it?" Rebuild with `-g -O0` and `-fsanitize=address,undefined`, rerun: ASan usually names the line and the allocation or free involved. If it only reproduces elsewhere, enable core dumps (`ulimit -c unlimited`), open the core with `gdb ./prog core`, and look at `bt` and the locals in the top frames. Check for `NULL` dereference, use after free, stack overflow and out-of-bounds writes.

> **Interview:** "ASan versus Valgrind?" ASan is compile-time instrumentation: about 2 to 3 times slower, catches overflows of stack, heap and globals precisely, needs a rebuild. Valgrind's memcheck translates the binary at run time: no rebuild, finds uninitialised reads, but 10 to 50 times slower and misses stack and global overflows. Use ASan in CI and Valgrind for binaries you cannot rebuild.
:::

::: check
?? Which compiler flags do you use for a debugging build, and why both?
`-g` adds file and line information, so the debugger and sanitizers can show source lines; `-O0` disables optimisation so variables and lines match the source. Add `-fsanitize=address,undefined` to catch memory and undefined-behaviour bugs as they happen.

?? Your server crashes once a day in production. How do you get enough information to debug it?
Enable core dumps (or make sure `systemd-coredump` is collecting them), keep the exact binary and its debug symbols, and open the core with `gdb`. Also log to stderr with timestamps, and try reproducing with ASan or TSan builds in staging.

?? Valgrind reports "definitely lost: 0 bytes, still reachable: 2,000 bytes". Is that a leak to fix?
Usually not: "still reachable" means memory that a live pointer (often a global) still references at exit, and the OS frees it anyway. "Definitely lost" and "indirectly lost" are the real leaks.
:::

::: resources
- Docs: [AddressSanitizer (clang docs)](https://clang.llvm.org/docs/AddressSanitizer.html) · flags, options and what each report means
- Docs: [Valgrind quick start](https://valgrind.org/docs/manual/quick-start.html) · the first ten minutes with memcheck
- Docs: [LLDB tutorial](https://lldb.llvm.org/use/tutorial.html) · the official walkthrough for macOS users
- Docs: [GDB to LLDB command map](https://lldb.llvm.org/use/map.html) · look up any gdb command you know in lldb
- Docs: [Debugging with GDB (manual)](https://sourceware.org/gdb/current/onlinedocs/gdb.html) · the reference; start with the sample session
- Article: [Missing Semester: debugging and profiling](https://missing.csail.mit.edu/2020/debugging-profiling/) · MIT lecture notes covering gdb, sanitizers and logging
- Video: [Find memory errors quickly (-fsanitize, AddressSanitizer)](https://www.youtube.com/watch?v=tEbV21aPSKw) · Jacob Sorber demonstrates ASan on real bugs
- Video: [Learn GDB in 60 seconds](https://www.youtube.com/watch?v=mfmXcbiRs0E) · Jacob Sorber, the minimum viable gdb
:::

## System calls in practice

The first group was about the program itself; this one is about its conversation with the kernel. The pattern never changes: you call a function, the kernel does privileged work on your behalf, and you get a number back, with `-1` and `errno` for failure. The same small set of calls is used for files, pipes, sockets and terminals, because on Unix they are all reached through **file descriptors**. Learn that one idea and the rest follows.

Every example here is a complete program that was compiled with `clang -Wall` on a Mac and run. They use only POSIX calls, which work on Linux unchanged. The last topic steps back and shows what a system call physically is.

[[fig:cprog_fdtable]]

### Files and file descriptors: open, read, write, close and dup2

::: plain
A file descriptor is a cloakroom ticket. You hand your coat (a file, a pipe, a network connection) to the attendant (the kernel) and receive a small numbered ticket. From then on you say "read from ticket 3" and never touch the coat directly. Each process has its own ticket book, and three tickets are already in it when the program starts: 0 for input, 1 for output and 2 for error messages.
:::

**The idea.** A **file descriptor** (fd) is a small non-negative integer that names an open file, pipe, socket, terminal or device in one process. The kernel keeps a table per process; `open` returns the lowest unused number. By convention descriptor 0 is **standard input**, 1 is **standard output** and 2 is **standard error**, so `printf` writes to descriptor 1. That is all a shell redirection changes.

**The five calls** (from `<fcntl.h>` and `<unistd.h>`):

```c
int     fd = open(path, flags, mode);      /* returns a descriptor, or -1 */
ssize_t n  = read(fd, buf, count);         /* bytes read; 0 means end of file; -1 error */
ssize_t w  = write(fd, buf, count);        /* bytes written; may be fewer than count */
int     r  = close(fd);
off_t   o  = lseek(fd, offset, whence);    /* move the file offset */
```

Common `open` flags: one of `O_RDONLY`, `O_WRONLY`, `O_RDWR`, combined with `O_CREAT` (create if missing; then pass a `mode` such as `0644`), `O_TRUNC` (empty it), `O_APPEND` (every write goes to the end), `O_EXCL` (with `O_CREAT`, fail if it exists) and `O_CLOEXEC` (close automatically on `exec`, which stops descriptors leaking into child programs).

**A complete program: a tiny `cat`.** It reads 16 bytes at a time to make the loop visible, and handles errors and short writes:

```c
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

/* write all n bytes, retrying after short writes and EINTR */
static int write_all(int fd, const char *buf, size_t n) {
    while (n > 0) {
        ssize_t w = write(fd, buf, n);
        if (w < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        buf += w;
        n -= (size_t)w;
    }
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 2) { fprintf(stderr, "usage: %s file\n", argv[0]); return 2; }
    int fd = open(argv[1], O_RDONLY);
    if (fd < 0) { perror(argv[1]); return 1; }
    printf("opened %s as descriptor %d\n", argv[1], fd);
    fflush(stdout);
    char buf[16];
    ssize_t n;
    while ((n = read(fd, buf, sizeof buf)) > 0)
        if (write_all(STDOUT_FILENO, buf, (size_t)n) < 0) { perror("write"); return 1; }
    if (n < 0) { perror("read"); return 1; }
    close(fd);
    return 0;
}
```

With `a.txt` holding two lines, the run prints:

```text
opened a.txt as descriptor 3
line one
line two is a bit longer
```

The descriptor is 3, as promised: 0, 1 and 2 are taken. Failure cases, each verified:

```text
$ ./mycat nofile
nofile: No such file or directory          (exit status 1)
$ ./mycat /etc/sudoers
/etc/sudoers: Permission denied
```

`perror` prints your text, a colon, and the message for the current `errno`.

**Short reads and short writes.** `read(fd, buf, 4096)` may return fewer bytes than asked, and that is not an error. For a regular file it happens near the end; for a **pipe, a socket or a terminal** it happens all the time, because the call returns whatever has arrived. So `read` must be in a loop, and the loop ends only at `0` (end of file) or `-1`. `write` can also return less than you asked (a full pipe, a signal arriving, a disk filling up), so correct code loops until everything is written, as `write_all` does. If a signal interrupts a slow call before any data moves, it fails with `errno == EINTR` and you retry. Stdio (`fread`, `fwrite`, `printf`) hides all of this and also adds a buffer in user space, so the number of system calls is much smaller. That buffer is why `printf` output is delayed when it is not going to a terminal.

**Redirection with `dup2`.** `dup2(oldfd, newfd)` makes `newfd` refer to the same open file as `oldfd`, closing `newfd` first if needed. This program does what `echo ... > out.txt` does:

```c
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(void) {
    int fd = open("out.txt", O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) { perror("open"); return 1; }
    dup2(fd, STDOUT_FILENO);     /* descriptor 1 now points at out.txt */
    close(fd);                   /* the extra copy is no longer needed */
    printf("this line goes to the file\n");
    fflush(stdout);
    write(STDERR_FILENO, "this line still goes to the terminal\n", 37);
    return 0;
}
```

Running it prints only `this line still goes to the terminal`, and `out.txt` contains `this line goes to the file`. The program never had to know: `printf` still writes to descriptor 1. The shell does exactly this in the child, between `fork` and `exec`, so the new program inherits the redirected descriptors. `2>&1` is `dup2(1, 2)`.

**Three levels of tables.** A descriptor is only an index. Behind it sit two structures (drawn above):

- The per-process **descriptor table**: number to open file description.
- The system-wide **open file description**: the current offset, the flags (`O_APPEND`, read or write mode) and a pointer to the file (the inode).
- The file itself (an inode on disk, a device, a pipe or a socket).

Two descriptors can point at the **same** description (after `dup2` or after `fork`), in which case they share the offset. Two separate `open` calls of the same path give two descriptions with independent offsets. This program shows both:

```c
int fd = open("a.txt", O_RDONLY);
char c[4] = {0};
if (fork() == 0) { read(fd, c, 3); printf("child read  '%s'\n", c); return 0; }
wait(NULL);
read(fd, c, 3);
printf("parent read '%s' (offset is shared with the child)\n", c);
int fd2 = open("a.txt", O_RDONLY);       /* separate open file description */
read(fd2, c, 3);
printf("fresh open reads '%s' from the start\n", c);
printf("lseek(fd, 0, SEEK_CUR) = %lld\n", (long long)lseek(fd, 0, SEEK_CUR));
```

```text
child read  'lin'
parent read 'e o' (offset is shared with the child)
fresh open reads 'lin' from the start
lseek(fd, 0, SEEK_CUR) = 6
```

The child read the first 3 bytes, so the parent got the next 3: one shared offset. This is the reason two processes appending to one log through an inherited descriptor do not overwrite each other, and why `O_APPEND` matters: with it, every `write` atomically positions at the end of the file first, even after an `lseek(fd, 0, SEEK_SET)` (a test program that wrote `first`, seeked to 0, and wrote `second` still produced `first` then `second`).

> **Pitfall:** Leaking descriptors. Every `open` without a `close` uses one of a limited supply. A long-running server that leaks them eventually fails with `EMFILE` ("Too many open files"). A fresh Linux container showed a soft limit of 1024 for open files (`cat /proc/self/limits`), which is low for a server; services raise it with `ulimit -n` or systemd's `LimitNOFILE`.

> **Tip:** On Linux, `ls -l /proc/PID/fd` lists every descriptor of a process and what it points to, and `lsof -p PID` does it on Mac and Linux. Inside the test container, `ls -l /proc/self/fd` printed `0 -> /dev/null`, `1 -> pipe:[51801]` and `2 -> pipe:[51802]`: the standard descriptors were a null device and two pipes, not a terminal.

::: deeper
**Everything is a file.** The same `read` and `write` work on regular files, directories (via `getdents`), terminals, pipes, sockets and devices such as `/dev/null` and `/dev/urandom`. Each kind of file supplies its own implementation behind the same interface (the kernel's "virtual file system" layer, covered in the file systems section). That uniformity is why `cat` can read from a pipe and a shell can redirect anything.

**Atomicity and positioned I/O.** `pread(fd, buf, n, offset)` and `pwrite` read and write at an explicit offset without moving the shared offset, which is safe for threads sharing one descriptor; databases use them heavily. A `write` to a pipe of up to `PIPE_BUF` bytes (at least 512 by POSIX, 4096 on Linux) is atomic and is never interleaved with other writers. Writes to regular files with `O_APPEND` are atomic in positioning on local file systems. Data written with `write` only reaches the kernel's page cache, not the disk: `fsync(fd)` forces it out. Database durability depends on that call (the file systems and I/O sections cover it).

**Descriptor allocation and `O_CLOEXEC`.** `open` returns the lowest free number, which is why closing descriptor 1 and opening a file makes that file become stdout: the older way to redirect. `dup(fd)` returns the lowest free number as a copy. By default descriptors survive `exec`; a child that should not inherit a database socket needs `O_CLOEXEC` (or `FD_CLOEXEC` set with `fcntl`). Forgetting it is a classic source of leaked sockets and of pipes that never reach end of file.

**Linux specifics.** `/proc/PID/fdinfo/N` shows the offset and flags of a description. `openat` (open relative to a directory descriptor) is what modern `open` compiles to on Linux. `O_DIRECT` bypasses the page cache and demands aligned buffers (Linux; macOS uses `fcntl(F_NOCACHE)`). `O_NONBLOCK` makes `read` fail with `EAGAIN` instead of waiting, the basis of event-driven servers (`epoll` on Linux, `kqueue` on macOS, in the I/O section). The per-process limit is `RLIMIT_NOFILE`, and the system-wide one is `fs.file-max`.

> **Interview:** "What is a file descriptor?" A small integer, local to a process, that indexes a kernel table of open files. The entry points to an open file description (offset, flags) that points to the file, pipe or socket. Descriptors 0, 1, 2 are stdin, stdout, stderr; `fork` copies the table and `exec` keeps it (unless close-on-exec is set), which is how redirection and pipes work.

> **Interview:** "What does `dup2(fd, 1)` do?" It closes descriptor 1 if it is open and makes descriptor 1 refer to the same open file description as `fd`. Anything the process then writes to standard output goes to that file. It is the basic building block of shell redirection.

> **Interview:** "A `read` returned fewer bytes than requested. Bug?" No. It is allowed, and normal for pipes, sockets and terminals. Loop until you have what you need, and treat `0` as end of file and `-1` with `EINTR` as "retry".
:::

::: check
?? What are descriptors 0, 1 and 2, and what number does the next `open` return?
Standard input, standard output and standard error, open in every process at start-up. The next `open` returns the lowest unused number, normally 3.

?? Why must you call `write` in a loop for robust code?
A write may transfer fewer bytes than requested (a full pipe or socket buffer, a signal, a full disk). The return value says how many were written, so you advance the pointer and retry until all bytes are out or a real error occurs.

?? Parent and child both read from a descriptor that was opened before `fork`. Do they read the same bytes?
No. They share one open file description and therefore one offset, so each read advances it for both: the second reader sees the bytes after those the first one consumed.
:::

::: resources
- Book: [OSTEP: Interlude, Files and Directories](https://pages.cs.wisc.edu/~remzi/OSTEP/file-intro.pdf) · descriptors, `open`, `dup`, `fsync` in a free chapter
- Docs: [man7: open(2)](https://man7.org/linux/man-pages/man2/open.2.html) · every flag, including `O_CLOEXEC` and `O_DIRECT`
- Docs: [man7: read(2)](https://man7.org/linux/man-pages/man2/read.2.html) · return values, short reads and errors
- Docs: [man7: dup(2)](https://man7.org/linux/man-pages/man2/dup.2.html) · `dup`, `dup2` and `dup3`
- Article: [Beej's Guide to Unix IPC, file descriptors and pipes](https://beej.us/guide/bgipc/) · friendly introduction to descriptor-based communication
- Video: [File descriptors: the table of integers behind *nix file I/O](https://www.youtube.com/watch?v=QRZUqmf0PR4) · Jacob Sorber on tables and descriptions
- Video: [What is behind a file descriptor in Linux, and I/O redirection with dup2](https://www.youtube.com/watch?v=rW_NV6rf0rM) · Chris Kanich, a lecture-style walkthrough
:::

### Processes: fork, exec, wait and writing a tiny shell

::: plain
Imagine a photocopier that can duplicate an entire office worker, memories and all. `fork` is that photocopier: the original (the parent) keeps working and the copy (the child) starts with identical knowledge. `exec` then gives the copy a completely new job by wiping its memory and loading a different program, while it keeps its desk, its open files and its name badge number. `wait` lets the parent stand at the door until the copy finishes and collect the report on how it went. Every command you run in a shell goes through exactly this routine.
:::

**The three calls.**

- `pid_t fork(void)` creates a new process that is a near-exact copy of the caller. It is called once and **returns twice**: in the parent it returns the child's process id (PID), in the child it returns `0`, and on failure `-1`.
- `execvp(file, argv)` (and siblings `execl`, `execve`...) **replaces** the current program with a new one. On success it never returns; the same process (same PID) now runs the new program, with the same open descriptors. It returns only on failure.
- `waitpid(pid, &status, 0)` blocks until the child changes state and returns its status, which you decode with `WIFEXITED`, `WEXITSTATUS`, `WIFSIGNALED` and `WTERMSIG`.

**Fork first.**

```c
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <unistd.h>

int main(void) {
    int x = 10;
    pid_t pid = fork();
    if (pid < 0) { perror("fork"); return 1; }
    if (pid == 0) {                       /* child */
        x += 5;
        printf("child : x=%d, child pid differs from parent: %s\n", x, getpid() != getppid() ? "yes" : "no");
        exit(3);
    }
    int status;
    waitpid(pid, &status, 0);
    printf("parent: x=%d (unchanged), child exited normally=%d code=%d\n",
           x, WIFEXITED(status), WEXITSTATUS(status));
    return 0;
}
```

```text
child : x=15, child pid differs from parent: yes
parent: x=10 (unchanged), child exited normally=1 code=3
```

The child changed its *own copy* of `x`: after `fork` the two processes have separate address spaces. (The kernel does not actually copy the memory at once; it marks pages **copy-on-write** and copies a page only when one side writes to it, which is why `fork` is fast even for big processes.) The child also inherits copies of every open descriptor, which is how a shell hands redirected files to commands.

**Stdio buffers are copied too.** A classic surprise:

```c
printf("start\n");          /* no fflush before fork */
fork();
printf("after fork\n");
wait(NULL);
```

When output goes to a pipe or a file, stdio is *fully buffered*, so `start` is still in the buffer at the fork and both processes flush it. `./buf | cat` printed:

```text
start
after fork
start
after fork
```

On a terminal, stdout is line-buffered, so `start\n` is flushed before the fork and appears once. Always `fflush(NULL)` before `fork`.

**Exec.** Replace the current program:

```c
#include <stdio.h>
#include <unistd.h>
int main(void) {
    printf("before exec, pid %d\n", getpid());
    fflush(stdout);
    execlp("echo", "echo", "now running echo, same pid", (char *)NULL);
    perror("execlp");        /* reached only if exec failed */
    return 1;
}
```

```text
before exec, pid 31740
now running echo, same pid
```

The PID did not change; the code, data, heap and stack were thrown away and replaced. The `p` in `execvp`/`execlp` means "search `PATH`"; the `v` means the arguments come as a vector (array) `argv`, and the array must end with `NULL` and the first element is the program name by convention.

**Zombies.** When a child exits, the kernel keeps a tiny record (exit status) until the parent calls `wait`. In between the child is a **zombie** (state `Z`, shown as `<defunct>` by `ps`). A parent that sleeps for 3 seconds without waiting, observed with `ps -axo pid,ppid,stat,command`:

```text
31825 31823 SN   ./zombie
31827 31825 ZN   <defunct>
```

A zombie uses no memory, only a process-table slot, but thousands of them exhaust the PID space. The fix is to wait (or handle `SIGCHLD`, the next topic). If the parent dies first, the child is adopted by PID 1 (`init` or systemd, or a subreaper), which waits for it. The processes section covers these states in depth.

**A tiny shell.** With these three calls plus `chdir` we can write a working command loop (`tsh.c`). It reads a line, splits it into words, runs the command and shows the previous exit status in the prompt:

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

#define MAXARGS 64

static int split(char *line, char **argv) {
    int n = 0;
    for (char *tok = strtok(line, " \t\n"); tok && n < MAXARGS - 1; tok = strtok(NULL, " \t\n"))
        argv[n++] = tok;
    argv[n] = NULL;
    return n;
}

int main(void) {
    char line[1024];
    char *argv[MAXARGS];
    int last = 0;

    for (;;) {
        printf("tsh[%d]> ", last);
        fflush(stdout);
        if (!fgets(line, sizeof line, stdin)) break;      /* Ctrl-D or end of input */
        if (split(line, argv) == 0) continue;

        if (strcmp(argv[0], "exit") == 0) break;
        if (strcmp(argv[0], "cd") == 0) {                 /* must run in the shell itself */
            if (chdir(argv[1] ? argv[1] : getenv("HOME")) < 0) { perror("cd"); last = 1; }
            else last = 0;
            continue;
        }

        pid_t pid = fork();
        if (pid < 0) { perror("fork"); continue; }
        if (pid == 0) {
            execvp(argv[0], argv);
            perror(argv[0]);                              /* exec failed */
            _exit(127);
        }
        int status;
        if (waitpid(pid, &status, 0) < 0) { perror("waitpid"); continue; }
        last = WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
    }
    printf("\n");
    return 0;
}
```

Feeding it commands through a pipe gave:

```text
tsh[0]> hello world
tsh[0]> ls: /nonexistent: No such file or directory
tsh[1]> nosuchcmd: No such file or directory
tsh[127]> tsh[0]> /private/tmp
tsh[0]>
```

(The input was `echo hello world`, `ls /nonexistent`, `nosuchcmd`, `cd /tmp`, `pwd`, `exit`. Prompts and outputs run together because the input was not typed interactively.) Notice the design: **the shell forks so that `exec` replaces the child, not the shell**, and `cd` is a *built-in* because a child's `chdir` would change only the child's directory and vanish when it exits. The exit code 127 for "command not found" and `128 + signal` for a killed child are the conventions real shells use. Pipes and redirection come in the topic after the signals.

> **Pitfall:** After a failed `execvp`, use `_exit(127)`, not `exit`. `exit` runs atexit handlers and flushes stdio buffers that were copied from the parent, so output could appear twice.

> **Pitfall:** A `fork` inside a loop without care creates a fork bomb. Make sure only the parent continues the loop, and the child runs its work and calls `_exit`.

::: deeper
**Why fork and exec are separate.** It looks wasteful to copy a process and then throw the copy away, but the gap between the two calls is where the child can rearrange its own state: change directory, set environment variables, open files, `dup2` descriptors for redirection, drop privileges, put itself in a new process group. Windows' `CreateProcess` does it in one step with a large argument structure; POSIX kept two small primitives. Recent systems also offer `posix_spawn` (one call, used by some libraries and by macOS system code) and Linux's `vfork`/`clone` (`CLONE_VM`) for cheap creation when `exec` follows immediately. Big processes that fork often (a JVM, a database) pay for page-table copying, which is why they use `posix_spawn` or a small helper process.

**Copy-on-write in detail.** After `fork`, parent and child page tables point at the same physical pages, all marked read-only. The first write by either process causes a page fault; the kernel copies that one page and gives the writer its own. Redis uses this for background saves (`BGSAVE` forks and the child writes a consistent snapshot while the parent keeps serving, so memory use grows with the number of pages the parent modifies meanwhile). The memory section returns to it.

**What exec keeps.** The PID, the parent, open descriptors without close-on-exec, the current directory, the environment (unless you pass a new one with `execve`), signal *dispositions* set to ignore, and the signal mask. Signal *handlers* are reset to default, because the handler code no longer exists. A "shebang" line (`#!/bin/sh`) makes `exec` start the named interpreter with the script as argument, done by the kernel.

**Exit status.** A process exits with a value of 0 to 255. `0` means success; the shell reports it in `$?`. If a signal killed the child, `WIFSIGNALED` is true and `WTERMSIG` is the signal number; shells show this as `128 + signal`, so `137` is `SIGKILL` (9) and `139` is `SIGSEGV` (11). The test run of a program killed with `kill -KILL` confirmed `exit after SIGKILL=137` in bash. Seeing 137 on a container usually means the OOM killer (or `docker kill`) ended it.

**Waiting for many children.** `wait(&st)` waits for any child; `waitpid(-1, &st, WNOHANG)` polls without blocking (returns 0 if none has exited). A server reaps in a `SIGCHLD` handler with a loop around `waitpid(-1, ..., WNOHANG)`.

**Process groups and sessions.** A pipeline is placed in one **process group**; the terminal sends `Ctrl-C` to the foreground group. A real shell calls `setpgid`, and `tcsetpgrp` to give the terminal to the foreground job, which is how job control (`fg`, `bg`, `Ctrl-Z`) works. `tsh` lacks this, so `Ctrl-C` sends `SIGINT` to the shell as well as to the command, and kills both. The labs section suggests adding it.

> **Interview:** "What does fork return?" In the parent, the child's PID; in the child, 0; on error, -1 with `errno` set. A program tells the two apart with this value.

> **Interview:** "What happens between typing `ls` in a shell and seeing the output?" The shell reads the line, parses it, calls `fork`; the child may set up redirections with `dup2`, then calls `execvp("ls", ...)`, which finds `ls` in `PATH` and replaces the process image. `ls` runs, writes to descriptor 1, and exits; the parent was blocked in `waitpid`, wakes up, stores the exit status in `$?` and prints the next prompt.

> **Interview:** "Why is `cd` a shell built-in?" The working directory belongs to the process. A child that runs `cd` changes only its own directory and then exits, so the shell itself must call `chdir`.

> **Interview:** "What is a zombie and how do you remove it?" A child that has exited but whose parent has not called `wait`; only its exit status remains. Make the parent `wait` (or ignore `SIGCHLD`, or handle it and reap); killing a zombie does nothing, but killing its parent makes init adopt and reap it.
:::

::: check
?? Why does the following print the same `x` in the parent after the child changed it? `int x = 1; if (fork() == 0) { x = 2; exit(0); } wait(NULL); printf("%d", x);`
After `fork` the child has its own copy of the address space (copy-on-write), so its write to `x` is invisible to the parent. The parent still prints 1.

?? Why does `exec` not return on success?
The calling program's code, data and stack are replaced by the new program, so there is nothing left to return to. The call returns `-1` only if it could not load the new program (for example, file not found).

?? A shell runs `cd /tmp` in a child process. What is wrong?
The directory change happens in the child only and disappears when it exits. `cd` (like `exit` and `export`) must be a built-in handled by the shell process itself.
:::

::: resources
- Book: [OSTEP: Interlude, Process API](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-api.pdf) · `fork`, `exec`, `wait` and the shell, a free chapter; the best single read
- Lab: [OSTEP project: a Unix shell (processes-shell)](https://github.com/remzi-arpacidusseau/ostep-projects/tree/master/processes-shell) · specification and tests for writing `wish`
- Docs: [man7: fork(2)](https://man7.org/linux/man-pages/man2/fork.2.html) · what is and is not copied, and the copy-on-write note
- Docs: [man7: execve(2)](https://man7.org/linux/man-pages/man2/execve.2.html) · what survives exec, and the error list
- Docs: [man7: waitpid(2)](https://man7.org/linux/man-pages/man2/wait.2.html) · status macros and options such as `WNOHANG`
- Article: [Write a shell in C](https://brennan.io/2015/01/16/write-a-shell-in-c/) · Stephen Brennan's step-by-step tutorial
- Video: [Creating new processes with fork()](https://www.youtube.com/watch?v=ss1-REMJ9GA) · Jacob Sorber, six minutes
- Video: [Making forked clones more useful with exec()](https://www.youtube.com/watch?v=kDxjcyHu_Qs) · Jacob Sorber, the follow-up
:::

### Signals: handling, masking and writing safe handlers

::: plain
A signal is a tap on the shoulder from the kernel or another process: "something happened, deal with it now". Press `Ctrl-C` and the terminal taps the running program with `SIGINT`. The program can agree to handle the tap (finish what it is doing and tidy up), ignore it, or let the default happen (usually: die). A signal interrupts whatever the program was doing at that instant, so the handler has to be tiny and careful, like a note you can scribble on a desk without disturbing the work in progress.
:::

**What signals are.** A **signal** is a small asynchronous notification delivered to a process. Each has a number and a name. The ones you will meet every day:

| Signal | Sent when | Default action | Can you catch it? |
|---|---|---|---|
| `SIGINT` | `Ctrl-C` in the terminal | terminate | yes |
| `SIGTERM` | `kill PID` (the polite request) | terminate | yes |
| `SIGKILL` | `kill -9 PID` | terminate, immediately | **no** |
| `SIGTSTP` | `Ctrl-Z` in the terminal | stop | yes |
| `SIGSTOP` | `kill -STOP PID` | stop | **no** |
| `SIGCHLD` | a child exited or stopped | ignore | yes |
| `SIGSEGV` | invalid memory access | terminate and dump core | yes (rarely wise) |
| `SIGPIPE` | write to a pipe or socket with no reader | terminate | yes (often ignored) |
| `SIGHUP` | terminal closed; by convention "reload config" for daemons | terminate | yes |
| `SIGUSR1`, `SIGUSR2` | whatever your program decides | terminate | yes |

Signal *numbers* for the same name can differ between Linux and macOS (`SIGUSR1` is 10 on Linux and 30 on macOS), so always use the names in code. Shells print them as `kill -l`.

**SIGTERM versus SIGKILL.** `SIGTERM` asks a program to stop: it can flush buffers, close files, finish a request and exit. `SIGKILL` is enforced by the kernel and the program never sees it, so no cleanup runs: open files stay unflushed and child processes are orphaned. Always try `SIGTERM` first and wait a few seconds; `docker stop` does precisely this (SIGTERM, then SIGKILL after a timeout). `SIGKILL` (and `SIGSTOP`) cannot be caught, blocked or ignored: the test program that tried to install a handler for `SIGKILL` got `sigaction(SIGKILL): Invalid argument`.

**Installing a handler with `sigaction`.** Use `sigaction`, not the old `signal()`, whose behaviour varies between systems.

```c
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

static volatile sig_atomic_t got_int = 0;

static void on_int(int sig) { (void)sig; got_int = 1; }    /* only sets a flag */

int main(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof sa);
    sa.sa_handler = on_int;
    sigemptyset(&sa.sa_mask);
    sigaction(SIGINT, &sa, NULL);

    printf("pid %d, waiting\n", getpid());
    fflush(stdout);
    kill(getpid(), SIGINT);               /* send ourselves a SIGINT, as Ctrl-C would */
    while (!got_int) pause();
    printf("caught SIGINT, cleaning up and exiting\n");
    return 0;
}
```

```text
pid 31910, waiting
caught SIGINT, cleaning up and exiting
```

The handler does one thing: set a flag of type `volatile sig_atomic_t`. The main loop notices and does the real work in normal context. This **flag pattern** is the safest design for any handler.

**Async-signal-safety.** A handler can run *between any two instructions* of your program, even in the middle of `malloc` or `printf`. If the handler then calls `printf`, which takes an internal lock the interrupted code already holds, the program deadlocks; if it calls `malloc` while `malloc` was halfway through updating its lists, the heap is corrupted. POSIX lists the **async-signal-safe** functions you may call in a handler (see `signal-safety(7)`): `write`, `_exit`, `kill`, `signal`, `sigaction`, `read`, `open`, `close`, `waitpid`, and a few dozen more. Not on the list: `printf`, `malloc`, `free`, `exit`, anything that locks. Two more rules: save and restore `errno` if the handler might change it, and share data only through `volatile sig_atomic_t` variables (or lock-free atomics). If a handler must print, use `write(1, msg, len)`:

```c
static void h(int s) { (void)s; const char m[] = "SIGTERM handled\n"; write(1, m, sizeof m - 1); _exit(0); }
```

**Reaping children with SIGCHLD.** When a child exits, the parent gets `SIGCHLD`. Signals of the same kind can be *merged* (see below), so the handler must loop until there are no more exited children:

```c
static volatile sig_atomic_t children_done = 0;

static void on_chld(int sig) {
    (void)sig;
    int saved = errno;                              /* handlers must preserve errno */
    while (waitpid(-1, NULL, WNOHANG) > 0)          /* reap every child that has exited */
        children_done++;
    errno = saved;
}
/* main: install with sa_flags = SA_RESTART | SA_NOCLDSTOP, fork 3 children that
   sleep 0.1, 0.2 and 0.3 s, then: while (children_done < 3) pause(); */
```

It printed `reaped 3 children, no zombies left`. `SA_RESTART` asks the kernel to restart slow system calls (such as `read`) that the signal interrupted, instead of failing them with `EINTR`. `SA_NOCLDSTOP` suppresses `SIGCHLD` when a child merely stops. Writing `signal(SIGCHLD, SIG_IGN)` is a shortcut: children are then reaped automatically by the kernel (on Linux and most other Unix systems), at the price that you can no longer collect their exit status.

**Blocking signals.** Each process has a **signal mask**: the set of signals currently blocked. A blocked signal is not lost; it stays **pending** until unblocked. Use it to protect a critical section:

```c
sigset_t block, old, pending;
sigemptyset(&block); sigaddset(&block, SIGUSR1);
sigprocmask(SIG_BLOCK, &block, &old);          /* critical section begins */
kill(getpid(), SIGUSR1);
kill(getpid(), SIGUSR1);                       /* standard signals do not queue: merged */
sigpending(&pending);
printf("while blocked: hits=%d pending=%d\n", (int)hits, sigismember(&pending, SIGUSR1));
sigprocmask(SIG_SETMASK, &old, NULL);          /* unblock: handler runs now */
printf("after unblock: hits=%d\n", (int)hits);
```

```text
while blocked: hits=0 pending=1
after unblock: hits=1
```

Two signals were sent and the handler ran **once**: standard signals do not queue; a second one of the same kind while the first is pending is merged into it. So never count events with signals, and always treat a signal as "at least one happened". (POSIX real-time signals `SIGRTMIN` and up do queue, on Linux.)

> **Pitfall:** The loop `while (!flag) pause();` has a race: if the signal arrives after the test but before `pause()` starts, it sleeps forever. The correct pattern is to block the signal, test the flag, and call `sigsuspend(&oldmask)`, which unblocks and sleeps atomically. Real programs often use `signalfd` (Linux) or a self-pipe instead.

> **Pitfall:** `SIGPIPE` kills a program that writes to a closed pipe or socket. Network servers ignore it (`signal(SIGPIPE, SIG_IGN)`) and look at the `EPIPE` error instead.

> **Tip:** `kill -l` lists signals; `kill -TERM PID`, `kill -HUP PID`, `kill -0 PID` (only checks that the process exists). `trap 'cleanup' EXIT INT TERM` is the shell equivalent of a handler.

::: deeper
**How delivery works.** The kernel records a pending signal in the target's task structure. When the process next returns from the kernel to user mode (after a system call, an interrupt or being scheduled), the kernel checks for pending unblocked signals. If a handler is installed, the kernel builds a frame on the user stack holding the saved registers, jumps to the handler, and a small trampoline calls `sigreturn` to restore everything afterwards. A process blocked in a slow system call is woken up and the call fails with `EINTR` (or restarts, with `SA_RESTART`). Signals to a multithreaded process go to any thread that does not block them: normally block all signals in worker threads and dedicate one thread to `sigwait`.

**Synchronous signals.** `SIGSEGV`, `SIGFPE` and `SIGBUS` are raised by the CPU on a bad instruction. The handler of such a signal cannot simply return (the faulting instruction would run again). Runtimes use this on purpose: the JVM takes a `SIGSEGV` on a null check and turns it into `NullPointerException`; Go's and .NET's runtimes do similar things. A crash reporter may install a handler that writes a stack trace with `write` and then re-raises.

**Self-pipe and signalfd.** To integrate signals with an event loop, the handler writes one byte to a pipe, and the main `poll` loop watches the read end. On Linux, `signalfd` gives a descriptor that becomes readable when a blocked signal is pending; `pidfd_open` does the same for a child's exit. macOS offers `kqueue` with `EVFILT_SIGNAL`.

**Containers and PID 1.** The kernel gives PID 1 of a PID namespace special treatment: signals with the default action are *ignored* unless the process installed a handler. So a program running as PID 1 in a container (for example `python app.py` as the container's entry point) may not stop on `docker stop`'s `SIGTERM`, and is killed with `SIGKILL` after 10 seconds. Fixes: handle `SIGTERM` in the program, or use a tiny init (`docker run --init`, `tini`). PID 1 must also reap zombies. The containers section returns to this.

**Job control signals.** `SIGTSTP` (Ctrl-Z) stops the foreground group, `SIGCONT` resumes it, `SIGTTIN` and `SIGTTOU` stop background jobs that try to read or write the terminal.

> **Interview:** "What is the difference between SIGTERM and SIGKILL?" `SIGTERM` is a request that a process can catch to clean up and exit, and the default for `kill`. `SIGKILL` cannot be caught, blocked or ignored; the kernel removes the process at once with no cleanup. Use `SIGTERM` first, `SIGKILL` as a last resort.

> **Interview:** "What is safe inside a signal handler?" Only async-signal-safe functions (`write`, `_exit`, `waitpid`...) and access to `volatile sig_atomic_t` variables. Not `printf`, `malloc` or locks, because the handler may have interrupted the same function in the main flow. The best handlers just set a flag.

> **Interview:** "What happens if two SIGCHLDs arrive together?" They may be merged into one delivery, so the handler must loop on `waitpid(-1, ..., WNOHANG)` until it returns 0 or -1.
:::

::: check
?? Why can't you install a handler for `SIGKILL`?
The kernel reserves `SIGKILL` (and `SIGSTOP`) as a guaranteed way for the administrator to stop a process. Trying to catch or ignore them fails (`EINVAL`).

?? Why is calling `printf` inside a signal handler a bug even if it "usually works"?
The handler can interrupt another `printf` or `malloc` in the main code while it holds an internal lock or has half-updated state, causing deadlock or corruption. `printf` is not async-signal-safe; use `write` or set a flag.

?? A parent handles `SIGCHLD` with `wait(NULL)` once per signal, yet zombies remain when many children exit at once. Why?
Standard signals are merged, so several exits can produce a single `SIGCHLD`. The handler must loop with `waitpid(-1, NULL, WNOHANG)` until no more children are ready.
:::

::: resources
- Docs: [man7: signal(7)](https://man7.org/linux/man-pages/man7/signal.7.html) · the list of signals, default actions and semantics on Linux
- Docs: [man7: signal-safety(7)](https://man7.org/linux/man-pages/man7/signal-safety.7.html) · the official list of async-signal-safe functions
- Docs: [man7: sigaction(2)](https://man7.org/linux/man-pages/man2/sigaction.2.html) · flags such as `SA_RESTART`, and handler arguments
- Book: [OSTEP: Interlude, Process API (signals section)](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-api.pdf) · `kill`, `signal` and process control in a free chapter
- Docs: [GNU C library manual: Signal Handling](https://www.gnu.org/software/libc/manual/html_node/Signal-Handling.html) · concepts, handler rules and examples
- Article: [LWN: the signalfd and related interfaces](https://lwn.net/Articles/225714/) · why `signalfd` was added to Linux
- Video: [Sending and handling signals in C (kill, signal, sigaction)](https://www.youtube.com/watch?v=83M5-NPDeWs) · Jacob Sorber, a short worked example
:::

### Pipes, FIFOs and redirection built from system calls

::: plain
A pipe is a short length of hose with a tap at each end. One process pours bytes in at one end, another collects them at the other, and the hose holds a small amount in the middle. If the hose is full the pourer waits; if it is empty the collector waits; and if every pourer walks away and closes their tap, the collector is told "that is all". The shell's `|` symbol is simply a hose between two programs, joined together by the shell before it starts them.
:::

**The call.** `int pipe(int fd[2])` creates a pipe and fills `fd[0]` with the **read end** and `fd[1]` with the **write end**, both as ordinary descriptors. Bytes written to `fd[1]` come out of `fd[0]` in the same order. The pipe lives in kernel memory; there is no file on disk. It has a fixed buffer (64 KiB by default on Linux, and the same size was observed on the Mac: a test program filled a non-blocking pipe and it accepted 65536 bytes before it would have blocked), and `write` blocks when it is full, `read` blocks when it is empty.

**Rules that decide whether a pipe program works:**

1. `read` returns `0` (end of file) only when **all** write ends of the pipe are closed, in *every* process.
2. `write` to a pipe with no read ends raises `SIGPIPE` (or fails with `EPIPE` if ignored).
3. So each process must **close the ends it does not use**. Forgetting one is the number one pipe bug: the reader waits forever because a write end is still open somewhere, often in the reader itself.

**Parent and child talking.**

```c
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

int main(void) {
    int fd[2];
    if (pipe(fd) < 0) { perror("pipe"); return 1; }
    if (fork() == 0) {
        close(fd[0]);                                  /* child only writes */
        const char *msg = "hello through the pipe\n";
        write(fd[1], msg, strlen(msg));
        close(fd[1]);
        _exit(0);
    }
    close(fd[1]);                                      /* parent only reads */
    char buf[64];
    ssize_t n;
    while ((n = read(fd[0], buf, sizeof buf)) > 0) write(STDOUT_FILENO, buf, (size_t)n);
    close(fd[0]);
    wait(NULL);
    return 0;
}
```

```text
hello through the pipe
```

A pipe is created *before* `fork` so both processes inherit both ends. It is therefore only usable between related processes (unless you pass descriptors some other way).

**How the shell builds `ls | sort -r | head -3`.** For each stage the shell makes a pipe, forks, and in the child uses `dup2` to put the right pipe end on descriptor 0 or 1 before `exec`. The following program does precisely that, for three fixed commands:

```c
/* runs: ls /usr/bin | sort -r | head -3 */
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <unistd.h>

static char *cmd1[] = {"ls", "/usr/bin", NULL};
static char *cmd2[] = {"sort", "-r", NULL};
static char *cmd3[] = {"head", "-3", NULL};
static char **stages[] = {cmd1, cmd2, cmd3};

int main(void) {
    int n = 3, prev = -1;
    for (int i = 0; i < n; i++) {
        int fd[2] = {-1, -1};
        if (i < n - 1 && pipe(fd) < 0) { perror("pipe"); exit(1); }
        if (fork() == 0) {
            if (prev != -1) { dup2(prev, STDIN_FILENO); close(prev); }   /* read from previous stage */
            if (fd[1] != -1) { dup2(fd[1], STDOUT_FILENO); close(fd[0]); close(fd[1]); }  /* write to next */
            execvp(stages[i][0], stages[i]);
            perror(stages[i][0]);
            _exit(127);
        }
        if (prev != -1) close(prev);     /* parent keeps no copies of used ends */
        if (fd[1] != -1) close(fd[1]);
        prev = fd[0];
    }
    while (wait(NULL) > 0) {}
    return 0;
}
```

```text
zprint
znew
zmore
```

Typing `ls /usr/bin | sort -r | head -3` in the shell gives the identical result. The parent closes every pipe end it holds after forking; children close the originals after `dup2`. If the parent kept a write end of pipe A open, `sort` would never see end of file. Notice also that all three programs run **at the same time**: the pipe's buffer is the only coordination, and when `head` exits, `sort` gets `SIGPIPE` on its next write and stops, which is how `yes | head -1` terminates.

[[fig:cprog_pipeline]]

Adding a `>` redirection is one more `open` and `dup2(fd, 1)` in the last child; `<` is the same for descriptor 0; `2>&1` is `dup2(1, 2)`. With a parser for `|`, `<` and `>` around this code, the `tsh` from the previous topic becomes a pipeline-capable shell. The labs section asks you to build it.

**Named pipes (FIFOs).** A **FIFO** is a pipe with a name in the file system, so unrelated processes can use it. Create it with `mkfifo` (command or call); open it like a file. `open` blocks until the other side opens too.

```bash
mkfifo q
ls -l q | cut -c1-10          # prw-r--r--   (the leading p means pipe)
( echo "message via fifo" > q ) &
cat q                         # message via fifo
rm q
```

The `p` in the mode string is the file type. The data still never touches disk; the name is only a rendezvous point.

**What happens on a broken pipe.** Closing the read end and then writing:

```c
int fd[2]; pipe(fd);
close(fd[0]);                       /* no reader left */
signal(SIGPIPE, SIG_IGN);           /* otherwise the process is killed */
if (write(fd[1], "x", 1) < 0) printf("write failed: %s\n", strerror(errno));
```

```text
write failed: Broken pipe
```

> **Pitfall:** Deadlock by two pipes: a parent writes a large request into a child's stdin pipe and then reads the child's stdout pipe, while the child writes a large reply before finishing its read. Both block on full pipes. Use `poll`, threads, or write and read on separate threads, as `subprocess.communicate()` in Python does.

> **Tip:** `$?` after a pipeline is the exit status of the **last** command. In bash, `set -o pipefail` makes a pipeline fail if any stage fails, and `${PIPESTATUS[@]}` shows each one. Without it, `curl bad-url | wc -l` "succeeds".

::: deeper
**Inside the kernel.** On Linux a pipe is a ring of page-sized buffers owned by the kernel (16 pages by default, 64 KiB), attached to a special in-memory file system (`pipefs`). `read` and `write` copy data between user memory and those pages. The capacity can be raised with `fcntl(fd, F_SETPIPE_SZ, n)` up to the limit in `/proc/sys/fs/pipe-max-size` (1048576 in the test container). `splice`, `tee` and `vmsplice` (Linux) move pipe data without copying it through user space; `sendfile` is the equivalent for file-to-socket. Each pipe write wakes the reader, so many tiny writes are costly: buffer them.

**Atomic writes.** A write of at most `PIPE_BUF` bytes (4096 on Linux, at least 512 by POSIX) is atomic: several processes writing lines to one pipe do not interleave within a line. Larger writes may be split. This is why concurrent processes can share one log pipe (for example into `logger`) if each writes one short line per call.

**Non-blocking and event loops.** With `O_NONBLOCK`, `read` on an empty pipe fails with `EAGAIN` rather than waiting, and `poll` or `epoll` tell you when it is ready. This is how `subprocess` and Node's child process handling collect stdout and stderr without deadlock.

**`popen`.** The C library function `popen("cmd", "r")` forks a shell, connects a pipe to its stdout and gives you a `FILE *`. It is convenient but runs the command through `sh -c`, so never put user input in the command string (shell injection). `posix_spawn` with file actions and `fork`/`exec` with explicit arguments avoid the shell.

**Other IPC.** Pipes carry a byte stream. For messages or shared state there are Unix domain sockets (which can also pass file descriptors between processes), POSIX message queues, shared memory (`shm_open`, `mmap`) and semaphores. The synchronisation section uses some of these; Docker's `docker.sock` is a Unix domain socket.

> **Interview:** "How does the shell implement `a | b`?" It calls `pipe()` to get two descriptors, forks twice. In child `a` it does `dup2(write_end, 1)` and closes both pipe descriptors, then `exec`s `a`; in child `b` it does `dup2(read_end, 0)` likewise and execs `b`. The shell closes its own copies and waits for the children. The two programs run concurrently; the pipe buffer synchronises them.

> **Interview:** "Why does my reader never see EOF?" Some process still holds the pipe's write end open. Often it is the reader process itself, or a parent that forgot to close it after forking (or a child that inherited it across `exec` without `O_CLOEXEC`). Close unused ends in every process.

> **Interview:** "Pipe versus FIFO versus socket?" A pipe is anonymous and connects related processes, one direction. A FIFO gives a pipe a file-system name so unrelated processes can connect. Sockets are bidirectional and work across machines (or as Unix domain sockets locally).
:::

::: check
?? Why does `yes | head -1` finish instead of running forever?
`head` exits after one line, closing the read end. The next `write` by `yes` to a pipe with no reader raises `SIGPIPE`, and its default action terminates `yes`.

?? In the pipeline program, what would happen if the parent forgot to close its copy of the write end of a pipe?
The reader of that pipe would never see end of file, because a write end stays open in the parent. The reader blocks forever and the pipeline hangs.

?? Which system calls does a shell use for `sort < in.txt > out.txt`?
`fork`, then in the child `open("in.txt")` and `dup2(fd, 0)`, `open("out.txt", O_WRONLY|O_CREAT|O_TRUNC)` and `dup2(fd, 1)`, closing the extra descriptors, then `exec` of `sort`; the parent calls `wait`.
:::

::: resources
- Book: [OSTEP: Interlude, Process API](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-api.pdf) · ends with how `dup` and `pipe` make the shell's redirection work
- Docs: [man7: pipe(7)](https://man7.org/linux/man-pages/man7/pipe.7.html) · capacity, `PIPE_BUF` and semantics of pipes and FIFOs on Linux
- Docs: [man7: pipe(2)](https://man7.org/linux/man-pages/man2/pipe.2.html) · the call itself, with a worked parent-and-child example
- Docs: [man7: fifo(7)](https://man7.org/linux/man-pages/man7/fifo.7.html) · named pipes and their blocking rules
- Article: [Beej's Guide to Unix IPC](https://beej.us/guide/bgipc/) · pipes, FIFOs, signals and message queues with runnable code
- Video: [Using pipes and named pipes to get your programs working together](https://www.youtube.com/watch?v=dhFkwGRSVGk) · Jacob Sorber, four minutes
- Video: [Understanding the pipe system call (popen3 example in C)](https://www.youtube.com/watch?v=8AXEHrQTf3I) · Jacob Sorber, a longer worked example
:::

### Sockets: a TCP echo server in C

::: plain
A socket is a telephone. `socket` buys the handset, `bind` gives it a number, `listen` switches the ringer on, and `accept` picks up when someone calls, handing you a *new* line dedicated to that caller while the original phone keeps ringing for the next person. After that, talking and listening are just `write` and `read`, the same calls as for a file, because a connected socket is one more kind of file descriptor.
:::

**Where sockets fit.** A **socket** is an endpoint for communication, reached through a file descriptor. The networking course explains what TCP, IP and ports are; here we use TCP as a service the kernel provides: a reliable, ordered, bidirectional **byte stream** between two programs, possibly on different machines. The kernel's network stack does the packets, retransmission and ordering; your program sees `read` and `write`.

**The server call sequence.**

| Step | Call | Purpose |
|---|---|---|
| 1 | `socket(AF_INET, SOCK_STREAM, 0)` | Create a TCP socket, get a descriptor |
| 2 | `setsockopt(... SO_REUSEADDR ...)` | Allow restarting the server without waiting for old connections to time out |
| 3 | `bind(fd, &addr, len)` | Attach a local address and port |
| 4 | `listen(fd, backlog)` | Mark it as a listening socket; the kernel queues up to `backlog` finished connections |
| 5 | `accept(fd, &peer, &len)` | Block until a client connects; returns a **new** descriptor for that connection |
| 6 | `read` / `write` on the new descriptor | Talk; `read` returning 0 means the peer closed |
| 7 | `close` | End the connection |

A client does `socket`, then `connect`, then `read`/`write`.

**A complete echo server.** It listens on 127.0.0.1 only, forks a child for each client so several can be served at once, and echoes back everything it receives:

```c
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static void handle(int c) {
    char buf[1024];
    ssize_t n;
    while ((n = read(c, buf, sizeof buf)) > 0) {
        ssize_t off = 0;
        while (off < n) {
            ssize_t w = write(c, buf + off, (size_t)(n - off));
            if (w < 0) { if (errno == EINTR) continue; return; }
            off += w;
        }
    }
}

int main(int argc, char **argv) {
    int port = argc > 1 ? atoi(argv[1]) : 5555;
    signal(SIGCHLD, SIG_IGN);                        /* let the kernel reap finished children */

    int s = socket(AF_INET, SOCK_STREAM, 0);
    if (s < 0) { perror("socket"); return 1; }
    int yes = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);   /* 127.0.0.1 only */
    addr.sin_port = htons((unsigned short)port);
    if (bind(s, (struct sockaddr *)&addr, sizeof addr) < 0) { perror("bind"); return 1; }
    if (listen(s, 16) < 0) { perror("listen"); return 1; }
    printf("listening on 127.0.0.1:%d\n", port);
    fflush(stdout);

    for (;;) {
        struct sockaddr_in peer;
        socklen_t len = sizeof peer;
        int c = accept(s, (struct sockaddr *)&peer, &len);
        if (c < 0) { if (errno == EINTR) continue; perror("accept"); break; }
        printf("connection from port %d\n", ntohs(peer.sin_port));
        fflush(stdout);
        if (fork() == 0) { close(s); handle(c); close(c); _exit(0); }
        close(c);                                    /* parent keeps only the listening socket */
    }
    return 0;
}
```

Build with `clang -Wall -o echod echod.c`, start `./echod 5599` in one terminal and talk to it from another. I tested it with a Python client and with `nc`:

```bash
python3 -c 'import socket; s=socket.create_connection(("127.0.0.1",5599)); s.sendall(b"hello\n"); print(s.recv(100))'
# b'hello\n'
printf 'via nc\n' | nc -w 1 127.0.0.1 5599
# via nc
```

The server printed one `connection from port N` line per client (three in my run: two Python, one `nc`; the client port is chosen by the client's kernel, so it differs each time). Loopback means the traffic never leaves the machine, so this is safe to run anywhere.

**Details the code gets right.**

- **Byte order.** Ports and addresses travel in big-endian "network byte order"; `htons` (host to network, short), `htonl`, `ntohs` convert. The machine here is little-endian.
- **`SO_REUSEADDR`.** After the server exits, closed connections linger in the kernel in state `TIME_WAIT`. Without this option, restarting the server on the same port fails with "Address already in use" for a minute or so.
- **Two descriptors.** `s` is the *listening* socket; `c` is the *connected* socket. The child closes `s` and the parent closes `c`, so each process holds only what it needs. If the parent forgot `close(c)`, the descriptor would leak and the connection would not close when the child finished.
- **TCP is a stream, not messages.** One `write` of 100 bytes can arrive as two reads of 60 and 40, and two writes can arrive in one read. Protocols therefore need their own framing: a length prefix, or a delimiter such as a newline (HTTP uses both). The same short-read loop from the file topic applies.

> **Pitfall:** Binding to `INADDR_ANY` (`0.0.0.0`) exposes the server to the whole network. While learning, bind to loopback as above, and only widen it deliberately, behind a firewall.

> **Pitfall:** Ignoring `SIGPIPE`. A client that disconnects while you write makes the server die with `SIGPIPE`. Call `signal(SIGPIPE, SIG_IGN)` in real servers (this small example only writes back what it just read, but a robust one should).

> **Tip:** `netstat -an | grep LISTEN` (Mac) or `ss -ltnp` (Linux) lists listening sockets; `lsof -iTCP:5599` shows which process owns one; `nc 127.0.0.1 5599` is a quick client.

::: deeper
**Scaling: process, thread and event loop.** The example uses **process per connection**: simple and isolated, but each connection costs a `fork` and a process. **Thread per connection** is lighter (the threads section) but shares memory. Both block in `read`, so ten thousand idle clients need ten thousand stacks. The scalable design is an **event loop**: make sockets non-blocking and ask the kernel which ones are ready, with `poll`/`select` (portable, linear in the number of descriptors), `epoll` (Linux: the kernel keeps the interest list, cost is proportional to ready events) or `kqueue` (macOS and BSD). Nginx, Redis, Node.js and Netty all work this way. `io_uring` (Linux) goes further with shared submission and completion rings. The I/O section builds an `epoll` echo server.

**The listen backlog.** `listen(fd, backlog)` sizes the queue of fully established connections waiting for `accept`; a separate queue holds half-open ones (SYN received). When the accept queue is full, new connections are dropped or delayed and clients see timeouts. On Linux the effective value is capped by `net.core.somaxconn`. A server that is slow to call `accept` shows this as dropped connections under load.

**IPv4, IPv6 and names.** `sockaddr_in` is IPv4 only. Portable code uses `getaddrinfo` to turn a host name and service into a list of addresses of either family, and `AF_INET6` sockets can accept both. `bind`ing port numbers below 1024 needs privileges on traditional systems. Unix domain sockets (`AF_UNIX`) use a file path instead of an address, skip the network stack and can pass descriptors with `SCM_RIGHTS`: the Docker daemon, PostgreSQL's default local connection and X11 use them.

**What `accept` returns.** Each accepted connection is identified by the 4-tuple (source IP, source port, destination IP, destination port). Many connections share the same server port; the kernel routes each packet to the right socket by that tuple. The limit on client connections from one machine to one server address is therefore the range of ephemeral source ports (about 28,000 by default on Linux, `net.ipv4.ip_local_port_range`), a real constraint for load testers and proxies.

**Half-close.** `shutdown(fd, SHUT_WR)` sends "no more data from me" (a FIN) while still letting you read the reply. `close` releases the descriptor; the connection is really closed only when the last descriptor referring to it is closed, which again shows why forgetting a `close` in the parent keeps connections alive.

> **Interview:** "Walk me through what a TCP server does." `socket`, `bind` to an address and port, `listen`, then loop on `accept`, which returns a new connected socket for each client; read and write on it; close it. Mention the listening socket versus connected sockets, and that concurrency comes from processes, threads or an event loop.

> **Interview:** "Why does `accept` return a new descriptor?" The listening socket represents the port and must keep accepting, while each connection needs its own state (addresses, buffers, sequence numbers). The new socket is that connection.

> **Interview:** "Is one `read` one `write` on the other side?" No. TCP is a byte stream with no message boundaries; reads can split or merge writes. Applications frame messages themselves.
:::

::: check
?? What is the difference between the socket you `listen` on and the one `accept` returns?
The listening socket waits for new connections on a port. `accept` returns a separate connected socket for one client, with its own descriptor and state; the server reads and writes on that one while the listening socket continues accepting.

?? A server restarts and fails with "Address already in use". What is the usual cause and the fix?
Connections from the previous run linger in `TIME_WAIT`, or the old process still holds the port. Set `SO_REUSEADDR` before `bind`, and check with `lsof -i` or `ss -ltnp` whether another process is really using the port.

?? A client sends two messages of 50 bytes each. The server's single `read(fd, buf, 1024)` returns 100 bytes. Is something wrong?
No. TCP does not preserve message boundaries, so two writes can be delivered together. The protocol must mark boundaries, for example with a length prefix or a newline delimiter.
:::

::: resources
- Book: [Beej's Guide to Network Programming](https://beej.us/guide/bgnet/) · the standard free tutorial on sockets in C, including `getaddrinfo`
- Docs: [man7: socket(7)](https://man7.org/linux/man-pages/man7/socket.7.html) · socket options such as `SO_REUSEADDR` and `SO_KEEPALIVE`
- Docs: [man7: tcp(7)](https://man7.org/linux/man-pages/man7/tcp.7.html) · TCP behaviour on Linux and its `/proc` tunables
- Docs: [man7: listen(2)](https://man7.org/linux/man-pages/man2/listen.2.html) · the backlog argument and `somaxconn`
- Article: [The C10K problem](http://www.kegel.com/c10k.html) · Dan Kegel's classic on why event loops replaced thread-per-connection
- Video: [Program your own web server in C (sockets)](https://www.youtube.com/watch?v=esXw4bdaZkc) · Jacob Sorber builds a small server
- Video: [Build a simple TCP server and client in C (Beej's Guide, chapter 6)](https://www.youtube.com/watch?v=KIm2nwUArMI) · Bare Metal Studio follows the guide line by line
:::

### How a system call really works: libc wrappers, vDSO, errno and strace

::: plain
A system call is like pressing the service bell at a bank counter. You cannot walk into the vault yourself; you write your request on a slip (which service, and what details), press the bell, and a clerk behind the glass does the work and slides back a slip with the result. The C library function (`write`, `open`) is just the person who fills in the slip neatly for you. The bell is a special CPU instruction that switches the processor from the restricted user mode into kernel mode, at a fixed doorway that only the kernel controls.
:::

**The path, step by step.** Suppose your code calls `write(1, buf, 5)`.

[[fig:cprog_syscall]]

1. **The libc wrapper.** `write` is an ordinary function in the C library. It moves the **system call number** and the arguments into the registers the kernel's calling convention demands, then executes the trap instruction. On 64-bit ARM Linux the number goes in register `x8` and the instruction is `svc #0`; on x86-64 the number goes in `rax` and the instruction is `syscall`.
2. **The trap.** The CPU switches to kernel mode and jumps to the kernel's single entry point, which saves your registers and switches to a kernel stack for this process.
3. **Dispatch.** The kernel uses the number as an index into the **system call table** and calls the matching handler, for example the one for `write`.
4. **The work.** The handler checks every argument (is that pointer really in your memory? is that descriptor open and writable?), does the job and produces a result.
5. **The return.** The result goes back in a register and the CPU returns to user mode after the trap instruction. Success is a non-negative number. Failure on Linux is a small negative number (`-ENOENT`...); the libc wrapper notices, stores the positive error code in **`errno`** and returns `-1` to you.

**System call numbers are not portable.** The table is part of the kernel's interface and differs by CPU architecture and by operating system. I checked these on the Docker VM, a real 64-bit ARM Linux machine, by calling them through libc's `syscall()` function from Python:

| Call | arm64 Linux (checked) | x86-64 Linux | macOS (from the header) |
|---|---|---|---|
| `write` | 64 | 1 | 4 |
| `getpid` | 172 | 39 | 20 |
| `openat` | 56 | 257 | 463 |

On the VM, `syscall(172)` matched `os.getpid()`, a raw `syscall(64, 1, ...)` printed text to standard output, and `syscall(56, AT_FDCWD, "/nonexistent", 0)` returned -1 with `errno 2 No such file or directory`. (The macOS column was read from `SYS_write`, `SYS_getpid` and `SYS_openat` in `<sys/syscall.h>` on the Mac. The x86-64 column comes from the public Linux syscall table and was not run here. In programs always use the `SYS_` names.) Here is a C program that calls `write` directly through `syscall()` on the Mac; calling it this way is deprecated on macOS, and real code should use the wrapper:

```c
#include <stdio.h>
#include <sys/syscall.h>
#include <unistd.h>
int main(void) {
    const char msg[] = "written with syscall() directly\n";
    long r = syscall(SYS_write, 1, msg, sizeof msg - 1);
    printf("syscall returned %ld; SYS_write on this machine is %d\n", r, SYS_write);
    return 0;
}
```

```text
written with syscall() directly
syscall returned 32; SYS_write on this machine is 4
```

The same source on Linux would print `SYS_write` as 64 (arm64) or 1 (x86-64). That is why a binary built for one OS and CPU cannot run on another even when the C source is identical, and why containers must share the host's kernel and CPU type.

**`errno`.** It is a per-thread integer that the last failing call set. Rules: check the *return value* first (errno is meaningless after success); read `errno` straight after the failing call, because any later library call may overwrite it (even a successful `printf`); save it if you need it later. `strerror(errno)` and `perror` give the text. Here is a program with two deliberate failures:

```c
int fd = open("/no/such/file", O_RDONLY);
if (fd < 0) {
    int saved = errno;                       /* save it: printf may change errno */
    printf("open failed: return value %d, errno %d (%s)\n", fd, saved, strerror(saved));
    printf("ENOENT is %d, EACCES is %d\n", ENOENT, EACCES);
}
errno = 0;
ssize_t r = read(-1, NULL, 0);
printf("read(-1) -> %zd, errno %d (%s)\n", r, errno, strerror(errno));
```

```text
open failed: return value -1, errno 2 (No such file or directory)
ENOENT is 2, EACCES is 13
read(-1) -> -1, errno 9 (Bad file descriptor)
```

The common codes: `ENOENT` (no such file), `EACCES` (permission denied), `EEXIST`, `EINTR` (interrupted by a signal: retry), `EAGAIN` (try again: non-blocking call would block), `EBADF` (bad descriptor), `EINVAL` (bad argument), `ENOMEM`, `EMFILE` (per-process descriptor limit), `EPIPE`. Codes 1 to 34 or so are the same across Unix systems, but not all numbers are, so use the names.

**What a system call costs.** Crossing into the kernel is far dearer than a function call: the CPU mode switch, saving state, and on some CPUs extra protections against speculative-execution attacks. I measured two million calls of each on the Mac:

```text
ordinary call: 1.8 ns each
getppid()    : 105.9 ns each
```

A second run gave 0.9 ns and 90.7 ns. So a trivial system call is roughly 50 to 100 times a function call on this machine; results vary with CPU, OS version and mitigations. This is the reason stdio buffers output (one `write` for 4096 bytes instead of 4096 calls), why databases batch `write`s, and why `io_uring` and batching APIs exist.

**The vDSO.** Some calls are so frequent and so harmless (reading the clock) that even that cost hurts. Linux maps a small shared library, the **vDSO** (virtual dynamic shared object), into every process. `clock_gettime` and `gettimeofday` run inside it as ordinary user-mode code, reading a time value the kernel keeps updated in a shared page, with no trap. You can see both mappings in any process; in the test container `grep -E 'vdso|vvar' /proc/self/maps` showed:

```text
ee48c060f000-ee48c0611000 r--p 00000000 00:00 0                          [vvar]
ee48c0611000-ee48c0612000 r-xp 00000000 00:00 0                          [vdso]
```

`[vvar]` is the data page (read-only) and `[vdso]` is the code (readable and executable); this is also why `ldd` lists `linux-vdso.so.1`: it has no file on disk. The vDSO is why `time(NULL)` and `clock_gettime` are cheap on Linux while `getpid`, `read` and `write` are real traps. On macOS a similar "commpage" serves the same purpose.

**strace.** On Linux, `strace` shows every system call a program makes, with arguments and results. It is the best first tool for "what is this process doing?". Neither the Mac nor the test image has it, so I cannot show real output; these are the commands to use on a Linux machine:

```bash
strace ls /nonexistent                    # every call; look for open/openat returning -1 ENOENT
strace -f -o trace.txt ./server           # -f follows forks and threads; -o writes to a file
strace -e trace=openat,read,write ./prog  # filter by call (or -e trace=network, file, process)
strace -c ./prog                          # summary table: which calls, how many, how long
strace -p PID                             # attach to a running process (needs permission)
```

What to look for: a failing `openat(...) = -1 ENOENT` shows which config file the program wanted; a long `futex(...)` or `read(...)` shows where it is blocked; thousands of tiny `write` calls show missing buffering. On macOS the closest tools are `dtruss` (needs root and relaxed System Integrity Protection) and `fs_usage`; in a Linux VM or container (with `--cap-add SYS_PTRACE`) use `strace` as above.

> **Pitfall:** `strace` slows the target heavily (it stops the process at every call) and must not be left on a production process for long. Prefer `perf trace`, `bpftrace` or `strace -c` for a short summary.

> **Tip:** `man 2 write` is the system call; `man 3 printf` is a library function. The section number tells you which: 1 commands, 2 system calls, 3 library functions, 5 file formats, 7 overviews, 8 admin commands. `man 2 syscalls` (Linux) lists all of them.

::: deeper
**Why the kernel must not trust you.** Every pointer and number comes from untrusted code. The kernel validates descriptors, checks that user pointers lie in the process's memory and are readable or writable as needed, and copies data between user and kernel space with special functions (`copy_from_user`, `copy_to_user`) that fail cleanly on a bad address, which returns `EFAULT` to you instead of crashing the machine. Passing a bad pointer to `write` gives `EFAULT`, while dereferencing it yourself gives `SIGSEGV`.

**Blocking and scheduling.** A call such as `read` on an empty pipe does not spin: the kernel puts the process to sleep on a wait queue and runs someone else, waking it when data arrives. That is why a blocked process shows state `S` (interruptible) or `D` (uninterruptible, usually disk I/O) in `ps`, and why a signal interrupts the first kind (`EINTR`).

**Fast paths and newer interfaces.** Old CPUs used the `int 0x80` software interrupt; x86-64 has `syscall`, arm64 has `svc`. The kernel can add mitigations such as page-table isolation (for Meltdown) that make each crossing dearer. Linux keeps the user-visible table stable: it almost never removes a system call, which is why old binaries still run ("we do not break user space"). New calls arrive as versions (`dup3`, `pipe2`, `openat2`, `clone3`) or as new mechanisms (`io_uring`, `pidfd_open`, `memfd_create`). Seccomp filters let a container runtime block calls: Docker's default profile disables several dozen system calls, which is how an unprivileged container cannot reboot the host or load kernel modules. Tools such as gVisor instead *implement* the system call interface in user space.

**`libc` is optional, syscalls are not.** Go programs on Linux make raw system calls without using glibc (which is why a static Go binary runs in an empty container). Each libc (glibc, musl, Bionic) implements wrappers slightly differently, for example `fopen` flags, `printf` locale behaviour, and DNS resolution in musl versus glibc, a known source of container differences.

**Getting the numbers on Linux.** `/usr/include/asm/unistd.h` (and `asm-generic/unistd.h`) hold the table for your architecture when the kernel headers package is installed; `ausyscall --dump` (audit tools) and `man 2 syscalls` list them.

> **Interview:** "What happens when a program calls `read`?" The libc wrapper places the system call number and arguments in registers and executes a trap instruction (`syscall` on x86-64, `svc` on arm64). The CPU enters kernel mode at the kernel's entry point, which dispatches through the system call table to the read handler; it validates the descriptor and buffer, copies data from the page cache or device (sleeping the process if none is ready), stores the result and returns to user mode. The wrapper returns the byte count, or `-1` with `errno` set.

> **Interview:** "Why are system calls slower than function calls, and how do you reduce their cost?" They cross the user-kernel boundary: a mode switch, register saving and argument validation, plus possible security mitigations, so typically a hundred nanoseconds or more against a couple of nanoseconds. Reduce the number: buffer I/O, use `writev`/`readv`, batch with `io_uring`, and avoid polling calls in hot loops. The vDSO avoids the switch for time queries.

> **Interview:** "What is `errno`, and what is the common mistake?" A thread-local integer set by the last failing library or system call. The mistakes are reading it after a *successful* call (it may hold a stale value) and letting another call overwrite it before you read it.
:::

::: check
?? What does the C library's `write` do that the kernel does not?
It is a thin wrapper: it loads the system call number and arguments into registers, executes the trap instruction, and afterwards converts a kernel error into `-1` plus the positive code in `errno`. The kernel does the real work.

?? Why is `clock_gettime` fast on Linux but `getpid` or `read` is not?
`clock_gettime` is served by the vDSO, a library the kernel maps into each process that reads a kernel-maintained time page in user mode, with no mode switch. The others need the kernel and so execute the trap.

?? `open` fails. You call `printf` to log a message and then `perror("open")`. The message says "Undefined error: 0" (or "Success"). What happened?
`printf` succeeded and overwrote (or reset) `errno`, so `perror` reported the wrong value. Save `errno` immediately after the failing call, or call `perror` first.
:::

::: resources
- Docs: [man7: syscalls(2)](https://man7.org/linux/man-pages/man2/syscalls.2.html) · the list of Linux system calls and the rules about numbers and wrappers
- Docs: [man7: vdso(7)](https://man7.org/linux/man-pages/man7/vdso.7.html) · what the vDSO exports on each architecture
- Docs: [man7: errno(3)](https://man7.org/linux/man-pages/man3/errno.3.html) · every error code with its meaning
- Docs: [man7: strace(1)](https://man7.org/linux/man-pages/man1/strace.1.html) · options for filtering and following processes
- Article: [On vsyscalls and the vDSO](https://lwn.net/Articles/446528/) · LWN on how the kernel shortcuts time calls
- Blog: [Brendan Gregg: strace wow much syscall](https://www.brendangregg.com/blog/2014-05-11/strace-wow-much-syscall.html) · why `strace` is slow and what to use in production
- Blog: [Julia Evans: What problems do people solve with strace?](https://jvns.ca/blog/2021/04/03/what-problems-do-people-solve-with-strace/) · real debugging stories built on system calls
- Video: [Spying on running programs (strace, ltrace)](https://www.youtube.com/watch?v=2AmP7Pse4U0) · Jacob Sorber, four minutes
:::

## Wrap-up

### Cheat sheet

| Task | Command or call |
|---|---|
| Build with warnings and debug info | `clang -Wall -Wextra -g -O0 -o prog main.c util.c` |
| Run the four stages separately | `clang -E` (preprocess), `-S` (assembly), `-c` (object), then link |
| List symbols of an object file | `nm file.o` (`U` undefined, `T` defined in text) |
| Shared libraries a binary needs | `ldd prog` (Linux), `otool -L prog` (macOS) |
| Static library | `ar rcs libx.a a.o b.o`, link with `-L. -lx` |
| Catch memory bugs while testing | `clang -g -fsanitize=address,undefined` |
| Safe resize of a heap array | `tmp = realloc(p, n * sizeof *p); if (!tmp) {...} p = tmp;` |
| Open, read, write, close | `open(path, O_RDONLY)`, `read(fd, buf, n)`, `write`, `close` (loop on short reads and writes) |
| Redirect stdout to a file | `fd = open(...); dup2(fd, 1); close(fd);` |
| Start a program | `fork()`, then in the child `execvp(argv[0], argv)`, in the parent `waitpid(pid, &st, 0)` |
| Decode a child's status | `WIFEXITED(st)`, `WEXITSTATUS(st)`, `WIFSIGNALED(st)`, `WTERMSIG(st)` |
| Handle a signal safely | `sigaction`, handler sets a `volatile sig_atomic_t` flag, main loop reacts |
| Reap children | `while (waitpid(-1, NULL, WNOHANG) > 0) {}` in a `SIGCHLD` handler |
| Stop a process politely, then hard | `kill -TERM PID`, wait, then `kill -KILL PID` |
| Connect two commands | `pipe(fd)`, `fork`, `dup2(fd[1], 1)` in the writer, `dup2(fd[0], 0)` in the reader, close the unused ends |
| TCP server skeleton | `socket`, `setsockopt(SO_REUSEADDR)`, `bind`, `listen`, loop `accept` |
| Report an error | `perror("open")` or `strerror(errno)`, saved straight after the failing call |
| Trace system calls (Linux) | `strace -f -e trace=openat,read,write -o out.txt ./prog`, `strace -c ./prog` |
| Inspect a process's descriptors | `ls -l /proc/PID/fd` (Linux), `lsof -p PID` |

### Practice

::: try
**1. Predict the output.** Work it out on paper, then compile and run it.

```c
#include <stdio.h>
#include <sys/wait.h>
#include <unistd.h>

int main(void) {
    int n = 0;
    for (int i = 0; i < 2; i++) {
        if (fork() == 0) {
            n += 10;
            printf("child %d n=%d\n", i, n);
            _exit(0);
        }
        n += 1;
    }
    while (wait(NULL) > 0) {}
    printf("parent n=%d\n", n);
    return 0;
}
```
:::

?? Answer to 1
The parent prints `parent n=2` last, because it waits for both children. Child 0 is forked when the parent's `n` is 0, so it prints `child 0 n=10`. The parent then increments `n` to 1 before the second fork, so child 1 starts from 1 and prints `child 1 n=11`. The order of the two child lines is not guaranteed (they run concurrently), but each child's numbers are fixed because every process has its own copy of `n`.

::: try
**2. Write `tail -n`-style line counting with system calls only (interview task).** Write `lc.c` that takes a file name, reads it with `open`/`read` using a 4096-byte buffer (no stdio for the reading), counts the newline characters, and prints the count. It must handle a missing file (print the reason and exit with status 1), a file that is empty, and a file larger than the buffer. Compare with `wc -l`.
:::

?? A solution to 2

```c
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc != 2) { fprintf(stderr, "usage: %s file\n", argv[0]); return 2; }
    int fd = open(argv[1], O_RDONLY);
    if (fd < 0) { perror(argv[1]); return 1; }
    char buf[4096];
    long lines = 0;
    ssize_t n;
    while ((n = read(fd, buf, sizeof buf)) != 0) {
        if (n < 0) { perror("read"); close(fd); return 1; }   /* (retry here if errno == EINTR) */
        for (ssize_t i = 0; i < n; i++)
            if (buf[i] == '\n') lines++;
    }
    close(fd);
    printf("%ld\n", lines);
    return 0;
}
```

The loop ends only when `read` returns 0, so a file bigger than the buffer is read in several calls and an empty file gives 0. The count equals `wc -l`, which also counts newline characters, so a last line without a trailing newline is not counted by either. In an interview, say why you loop on `read`, and mention that a larger buffer (64 KiB) reduces the number of system calls.

::: try
**3. Add `>` redirection to `tsh`.** Extend the tiny shell so that a line such as `echo hi > out.txt` writes the command's output to `out.txt`. Tokens after `>` are not arguments: the next word is the file name. Explain where in the code the `open` and `dup2` must go, and why.
:::

?? A solution to 3
In `split`'s caller, scan `argv` for the token `">"`; if found, set `outfile = argv[i + 1]` and set `argv[i] = NULL` so `exec` sees only the command. In the child, *after* `fork` and *before* `execvp`, add:

```c
if (outfile) {
    int fd = open(outfile, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) { perror(outfile); _exit(1); }
    dup2(fd, STDOUT_FILENO);
    close(fd);
}
```

It must be in the child because redirecting in the parent would redirect the shell's own output for every later command. It must come before `exec` because descriptors survive `exec`, so the new program writes to descriptor 1 without knowing it is a file. Include `<fcntl.h>`.

::: try
**4. Pipes and end-of-file.** The program below hangs. Find the bug and fix it without removing any `fork`.

```c
int fd[2];
pipe(fd);
if (fork() == 0) {
    write(fd[1], "data\n", 5);
    _exit(0);
}
char buf[16];
ssize_t n;
while ((n = read(fd[0], buf, sizeof buf)) > 0)
    write(1, buf, (size_t)n);
```
:::

?? A solution to 4
The parent still holds the write end `fd[1]`, so even after the child exits the pipe has an open writer and the parent's `read` waits for more data instead of returning 0. Close the write end in the parent right after the fork (`close(fd[1]);`), and close the unused read end in the child (`close(fd[0]);`) as good hygiene. Then `read` returns 0 as soon as the child's copy closes at exit.

::: try
**5. Echo server that counts.** Modify the echo server so that, for each connection, it prints the total number of bytes echoed when the client disconnects. Explain why the count must be printed from the child process and what happens to the parent's variable.
:::

?? A solution to 5
Keep a `long total = 0` in `handle`, add `total += n` after each successful `read`, and after the loop `printf("client done, %ld bytes\n", total); fflush(stdout);`. This must be in the child because the child is the process that serves the connection, and a variable changed in the child is invisible to the parent (separate address spaces after `fork`). To aggregate across clients you would need shared memory, a pipe back to the parent, or threads with a lock. Reading `read` returning 0 is how you detect the disconnect.

### What comes next

You can now read systems C, find memory bugs with the sanitizers, and drive the kernel through descriptors, `fork`, `exec`, `wait`, signals, pipes and sockets, and you have a working shell loop. The next section, **Processes and threads**, takes the process you have been creating and looks at it from the kernel's side: what a process control block holds, the states a process moves through (including the zombie you saw), how threads share one address space, what `clone` does on Linux, and the costs of context switches. It also adds POSIX threads (`pthread_create`) to the toolbox, which is where the signal and `fork` rules you just learned gain extra subtleties.
