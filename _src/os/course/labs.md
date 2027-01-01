This page turns the course into one project you build yourself: a small Unix toolkit made of a shell, a process viewer, a memory allocator, a thread pool, a durable key-value store, an echo server for many clients and a container built from scratch. Each phase is short (an evening or a weekend), uses ideas from specific sections, and ends with tests you can run.

You need the C basics from **C for systems programming** (`cprog`), and a Mac with `clang` (install the command line tools with `xcode-select --install`) is enough for phases 1 to 6. Phase 7 and the Linux half of phase 2 need real Linux: a Lima or Colima VM, or a short-lived Docker container (see the setup notes in `osintro`).

**What you will have at the end**

- Seven small programs you wrote and understand line by line, in one Git repository with tests and a README.
- A concrete answer to "tell me about a systems project you built", with numbers you measured.
- Practice with the tools from `perf` (ThreadSanitizer, strace-style thinking, `/proc`) on your own code instead of someone else's.

Every starting point below was compiled with `clang -Wall` on macOS and run; the output shown is what it printed. The Linux parts ran in a throwaway container from a local image, and nothing on this page was run as root on your real machine.

> **Tip:** Write the starting point by typing it, not pasting it, at least once. The bugs you make while typing are the lesson.

## Repository layout

```text
unix-toolkit/
  README.md            what each tool does, how to build, a short demo of each
  Makefile             one target per tool, plus `make test`
  tsh/      tsh.c       tests/pipes.sh
  tps/      tps.c (macOS)  tps.sh (Linux)
  tmalloc/  tmalloc.c   tests/alloc_test.c
  pool/     pool.c      tests/stress.c
  kv/       kv.c        tests/crash.sh
  echo/     echo.c      tests/clients.py
  container/ ctr.sh     notes.md  (what each namespace and cgroup line does)
```

A `Makefile` with `CFLAGS = -Wall -Wextra -g` and a `test` target that runs every `tests/` script is enough. Add a sanitizer target early: `make asan` builds with `-fsanitize=address,undefined` and `make tsan` with `-fsanitize=thread`.

## Build plan: 7 phases

### Phase 1: a tiny shell

**Goal:** read a line, run it, support pipes and redirection, and keep `cd` and `exit` inside the shell.

**Uses:** `cprog` (files and file descriptors; processes: fork, exec, wait; pipes, FIFOs and redirection), `procs` (process creation; zombies and orphans), `linuxcli` (streams, redirection, pipes and exit codes).

**Starting point (`tsh.c`, about 80 lines):**

```c
/* tsh.c: a tiny shell. Supports: cmd args, one or more pipes, < in, > out, >> append, cd, exit. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/wait.h>

#define MAXARGS 64
#define MAXCMDS 16

struct cmd { char *argv[MAXARGS]; char *in, *out; int append; };

static int parse(char *line, struct cmd *cmds) {
    int n = 0, argc = 0;
    memset(&cmds[0], 0, sizeof cmds[0]);
    for (char *tok = strtok(line, " \t\n"); tok; tok = strtok(NULL, " \t\n")) {
        if (!strcmp(tok, "|")) {
            cmds[n].argv[argc] = NULL;
            if (++n == MAXCMDS) return -1;
            memset(&cmds[n], 0, sizeof cmds[n]); argc = 0;
        } else if (!strcmp(tok, "<"))  cmds[n].in = strtok(NULL, " \t\n");
        else if (!strcmp(tok, ">"))    { cmds[n].out = strtok(NULL, " \t\n"); cmds[n].append = 0; }
        else if (!strcmp(tok, ">>"))   { cmds[n].out = strtok(NULL, " \t\n"); cmds[n].append = 1; }
        else if (argc < MAXARGS - 1)   cmds[n].argv[argc++] = tok;
    }
    cmds[n].argv[argc] = NULL;
    return cmds[n].argv[0] ? n + 1 : (n ? -1 : 0);
}

static void run_child(struct cmd *c, int in_fd, int out_fd) {
    if (in_fd != 0)  { dup2(in_fd, 0);  close(in_fd); }
    if (out_fd != 1) { dup2(out_fd, 1); close(out_fd); }
    if (c->in)  { int fd = open(c->in, O_RDONLY); if (fd < 0) { perror(c->in); _exit(1); } dup2(fd, 0); close(fd); }
    if (c->out) { int fd = open(c->out, O_WRONLY | O_CREAT | (c->append ? O_APPEND : O_TRUNC), 0644);
                  if (fd < 0) { perror(c->out); _exit(1); } dup2(fd, 1); close(fd); }
    execvp(c->argv[0], c->argv);
    perror(c->argv[0]);
    _exit(127);
}

int main(void) {
    char line[1024];
    struct cmd cmds[MAXCMDS];
    int last = 0;
    for (;;) {
        if (isatty(0)) { fputs("tsh> ", stdout); fflush(stdout); }
        if (!fgets(line, sizeof line, stdin)) break;
        int n = parse(line, cmds);
        if (n <= 0) { if (n < 0) fputs("tsh: syntax error\n", stderr); continue; }
        if (n == 1 && !strcmp(cmds[0].argv[0], "exit")) break;
        if (n == 1 && !strcmp(cmds[0].argv[0], "cd")) {   /* must run in the shell itself */
            if (chdir(cmds[0].argv[1] ? cmds[0].argv[1] : getenv("HOME")) < 0) perror("cd");
            continue;
        }
        int in_fd = 0; pid_t pids[MAXCMDS];
        for (int i = 0; i < n; i++) {
            int p[2] = {-1, 1};
            if (i < n - 1 && pipe(p) < 0) { perror("pipe"); break; }
            pids[i] = fork();
            if (pids[i] == 0) { if (p[0] >= 0) close(p[0]); run_child(&cmds[i], in_fd, p[1]); }
            if (in_fd != 0) close(in_fd);       /* parent must close its copies or readers never see EOF */
            if (p[1] != 1) close(p[1]);
            in_fd = p[0] >= 0 ? p[0] : 0;
        }
        for (int i = 0; i < n; i++) {
            int st; waitpid(pids[i], &st, 0);
            if (i == n - 1) last = WIFEXITED(st) ? WEXITSTATUS(st) : 128 + WTERMSIG(st);
        }
    }
    return last;
}
```

Build and run it with a script on stdin:

```bash
clang -Wall -o tsh tsh.c
printf 'echo hello world\necho b a c | sort > out.txt\ncat < out.txt\nls | wc -l\necho x >> out.txt\ncat out.txt | tr a-z A-Z | head -n 2\nnosuchcmd\ncd /tmp\npwd\nexit\n' | ./tsh
```

```text
hello world
b a c
       3
B A C
X
nosuchcmd: No such file or directory
/private/tmp
```

(`/private/tmp` is what `pwd` prints on macOS, where `/tmp` is a link. On Linux you would see `/tmp`. `wc -l` pads its number on macOS.)

**Acceptance tests:**

1. `echo hi | cat | cat | cat` prints `hi` and the shell returns (proves the parent closes its pipe ends; if it hangs, a read end is still open somewhere).
2. Feed it `nosuchcmd` then `exit` and check `echo $?` in your real shell: the shell exits with the last command's status (`127` for a command that is not found; verified).
3. `cd` changes the directory of later commands (proves it runs in the parent, not in a child).
4. After 1,000 commands, `ps` shows no zombie children of the shell.

**Stretch:** background jobs with `&`; `SIGINT` handling so Ctrl-C kills the foreground job but not the shell; quotes and `$VAR` expansion; `2>&1`; a `jobs` builtin that needs process groups and `tcsetpgrp`.

### Phase 2: a process viewer

**Goal:** list PIDs, parent PIDs, memory and names, like a tiny `ps`.

**Uses:** `procs` (what a process is), `perf` (the `/proc` and `/sys` filesystems), `mem` (reading memory numbers: RSS, VSZ).

macOS has no `/proc`. It exposes the same data through the `libproc` library, so the Mac starting point is C and the Linux one is a shell script that reads `/proc`.

**Mac starting point (`tps.c`):**

```c
/* tps.c: a ps-like lister for macOS using libproc. Linux version: read /proc/PID/stat instead. */
#include <stdio.h>
#include <stdlib.h>
#include <libproc.h>
#include <sys/proc_info.h>

int main(void) {
    int bytes = proc_listpids(PROC_ALL_PIDS, 0, NULL, 0);
    pid_t *pids = malloc(bytes);
    bytes = proc_listpids(PROC_ALL_PIDS, 0, pids, bytes);
    printf("%6s %6s %10s  %s\n", "PID", "PPID", "RSS_KB", "NAME");
    for (int i = 0; i < bytes / (int)sizeof(pid_t); i++) {
        if (pids[i] == 0) continue;
        struct proc_taskallinfo ti;
        if (proc_pidinfo(pids[i], PROC_PIDTASKALLINFO, 0, &ti, sizeof ti) != sizeof ti) continue;
        printf("%6d %6u %10llu  %s\n", pids[i], ti.pbsd.pbi_ppid,
               (unsigned long long)ti.ptinfo.pti_resident_size / 1024, ti.pbsd.pbi_comm);
    }
    free(pids);
    return 0;
}
```

```bash
clang -Wall -o tps tps.c && ./tps | awk 'NR==1 || $4=="tps"'
```

```text
   PID   PPID     RSS_KB  NAME
 56518  56516       1568  tps
```

(Your PIDs will differ. On the run above the tool listed 422 processes. Without extra privileges `libproc` may hide a few system processes.)

**Linux starting point (`tps.sh`)**, run here inside a throwaway container with one extra `sleep` process:

```sh
#!/bin/sh
# tps.sh: the Linux starting point. Reads /proc/PID/stat and /proc/PID/status.
printf '%6s %6s %8s  %s\n' PID PPID RSS_KB NAME
for d in /proc/[0-9]*; do
  pid=${d#/proc/}
  [ -r "$d/status" ] || continue
  name=$(awk '/^Name:/{print $2}' "$d/status")
  ppid=$(awk '/^PPid:/{print $2}' "$d/status")
  rss=$(awk '/^VmRSS:/{print $2}' "$d/status")
  printf '%6s %6s %8s  %s\n' "$pid" "$ppid" "${rss:-0}" "$name"
done
```

```text
   PID   PPID   RSS_KB  NAME
     1      0     1564  sh
     6      1     1252  sleep
```

**Acceptance tests:** your list matches `ps -e` on the same machine (count and PIDs, allowing for processes that start or exit in between); a process that exits while you scan does not crash the tool; RSS for a program that allocates 100 MB grows by about 100 MB.

**Stretch:** rewrite the Linux version in C with `opendir("/proc")` and `fopen("/proc/PID/stat")` and compile it in your VM; add a `%CPU` column by sampling `utime` and `stime` twice; print a tree using PPID; add `-s rss` sorting.

> **Pitfall:** `/proc/PID/stat` has the command name in parentheses, and the name can contain spaces and parentheses. Find the *last* `)` before you split the rest of the line on spaces.

### Phase 3: a memory allocator

**Goal:** write `tmalloc` and `tfree` on top of one `mmap` region, with alignment, splitting and coalescing.

**Uses:** `mem` (allocators; mmap and memory-mapped files; the layout of a Linux process), `cprog` (pointers, structs; manual memory management).

**Starting point (`tmalloc.c`):**

```c
/* tmalloc.c: a first-fit allocator with block splitting and coalescing, over one mmap arena. */
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <sys/mman.h>

#define ARENA (1 << 20)
#define ALIGN 16
typedef struct block { size_t size; int free; struct block *next; } block;   /* header */
#define HDR ((sizeof(block) + ALIGN - 1) & ~(size_t)(ALIGN - 1))

static block *head;

static void init(void) {
    void *p = mmap(NULL, ARENA, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    if (p == MAP_FAILED) { perror("mmap"); return; }
    head = p; head->size = ARENA - HDR; head->free = 1; head->next = NULL;
}

void *tmalloc(size_t n) {
    if (!head) init();
    n = (n + ALIGN - 1) & ~(size_t)(ALIGN - 1);
    for (block *b = head; b; b = b->next) {
        if (!b->free || b->size < n) continue;
        if (b->size >= n + HDR + ALIGN) {            /* split the tail off as a new free block */
            block *t = (block *)((char *)b + HDR + n);
            t->size = b->size - n - HDR; t->free = 1; t->next = b->next;
            b->size = n; b->next = t;
        }
        b->free = 0;
        return (char *)b + HDR;
    }
    return NULL;
}

void tfree(void *p) {
    if (!p) return;
    block *b = (block *)((char *)p - HDR);
    b->free = 1;
    for (block *c = head; c; c = c->next)            /* coalesce every run of free neighbours */
        while (c->free && c->next && c->next->free) { c->size += HDR + c->next->size; c->next = c->next->next; }
}

static void dump(const char *when) {
    printf("%s:", when);
    for (block *b = head; b; b = b->next) printf(" [%s %zu]", b->free ? "free" : "used", b->size);
    printf("\n");
}

int main(void) {
    tfree(tmalloc(1)); dump("start");
    char *a = tmalloc(100), *b = tmalloc(200), *c = tmalloc(50);
    strcpy(a, "hello"); memset(b, 'x', 200);
    printf("a=%s aligned=%d\n", a, (int)((uintptr_t)a % ALIGN == 0));
    dump("after 3 allocs");
    tfree(b); dump("free b");
    tfree(a); dump("free a (merges with b)");
    char *d = tmalloc(250); printf("d reuses a's address: %d\n", d == a);
    tfree(c); tfree(d); dump("free all");
    printf("too big returns NULL: %d\n", tmalloc(ARENA) == NULL);
    return 0;
}
```

```text
start: [free 1048544]
a=hello aligned=1
after 3 allocs: [used 112] [used 208] [used 64] [free 1048064]
free b: [used 112] [free 208] [used 64] [free 1048064]
free a (merges with b): [free 352] [used 64] [free 1048064]
d reuses a's address: 1
free all: [free 1048544]
too big returns NULL: 1
```

Read the numbers: 100 bytes becomes 112 (rounded to 16), and every block costs a 32-byte header (`1048576 - 1048544`). Freeing `b` then `a` merges them into one 352-byte block (`112 + 32 + 208`).

**Acceptance tests:** every returned pointer is 16-byte aligned; a random sequence of 100,000 allocations and frees (with a fixed seed) never hands out overlapping blocks (fill each block with its own id and check it before freeing); after freeing everything the arena is one block again (as above).

**Stretch:** grow by mapping another arena when full; use a doubly linked list so `tfree` coalesces in O(1); keep size-class free lists; make it thread-safe with a mutex, then measure the contention; interpose it with `DYLD_INSERT_LIBRARIES` (macOS) or `LD_PRELOAD` (Linux).

### Phase 4: a thread pool with a bounded queue

**Goal:** fixed worker threads, a queue of tasks with a limited size, and a `submit` that blocks when the queue is full (back-pressure).

**Uses:** `sync` (mutexes; semaphores and condition variables; producer-consumer), `procs` (POSIX threads in C; thread pools).

**Starting point (`pool.c`):**

```c
/* pool.c: fixed worker threads fed by a bounded queue (mutex + two condition variables). */
#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>

#define QCAP 4
#define WORKERS 3
typedef struct { void (*fn)(int); int arg; } task;

static task q[QCAP]; static int qhead, qcount, closed;
static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t not_full = PTHREAD_COND_INITIALIZER, not_empty = PTHREAD_COND_INITIALIZER;

void submit(void (*fn)(int), int arg) {            /* blocks when the queue is full: back-pressure */
    pthread_mutex_lock(&mu);
    while (qcount == QCAP) pthread_cond_wait(&not_full, &mu);
    q[(qhead + qcount++) % QCAP] = (task){fn, arg};
    pthread_cond_signal(&not_empty);
    pthread_mutex_unlock(&mu);
}

static void *worker(void *unused) {
    (void)unused;
    for (;;) {
        pthread_mutex_lock(&mu);
        while (qcount == 0 && !closed) pthread_cond_wait(&not_empty, &mu);
        if (qcount == 0 && closed) { pthread_mutex_unlock(&mu); return NULL; }
        task t = q[qhead]; qhead = (qhead + 1) % QCAP; qcount--;
        pthread_cond_signal(&not_full);
        pthread_mutex_unlock(&mu);
        t.fn(t.arg);                               /* run the task outside the lock */
    }
}

static long total; static pthread_mutex_t tmu = PTHREAD_MUTEX_INITIALIZER;
static void square(int n) { pthread_mutex_lock(&tmu); total += (long)n * n; pthread_mutex_unlock(&tmu); }

int main(void) {
    pthread_t th[WORKERS];
    for (int i = 0; i < WORKERS; i++) pthread_create(&th[i], NULL, worker, NULL);
    for (int i = 1; i <= 1000; i++) submit(square, i);
    pthread_mutex_lock(&mu); closed = 1; pthread_cond_broadcast(&not_empty); pthread_mutex_unlock(&mu);
    for (int i = 0; i < WORKERS; i++) pthread_join(th[i], NULL);
    printf("sum of squares 1..1000 = %ld (expected 333833500)\n", total);
    return 0;
}
```

```bash
clang -Wall -o pool pool.c && ./pool && ./pool && ./pool
clang -Wall -fsanitize=thread -g -o pool_tsan pool.c && ./pool_tsan
```

```text
sum of squares 1..1000 = 333833500 (expected 333833500)
sum of squares 1..1000 = 333833500 (expected 333833500)
sum of squares 1..1000 = 333833500 (expected 333833500)
sum of squares 1..1000 = 333833500 (expected 333833500)
```

The last line is the ThreadSanitizer build: it printed the same sum and no warnings. To see what a warning looks like, remove the `tmu` lock inside `square` and run it again.

**Acceptance tests:** 1,000,000 tasks complete with no loss (the sum matches); a task that sleeps does not stop other workers; shutdown drains the queue and joins every worker; the ThreadSanitizer build is clean; with `QCAP` set to 1 the program still finishes (proves there is no lost wake-up).

**Stretch:** return a future (a result slot plus a condition variable); a `pool_destroy` that can cancel queued work; work stealing with one deque per worker; compare throughput against one thread per task and against a `QCAP` of 1, 16 and 1024.

> **Pitfall:** always wait in a `while` loop, never an `if`. Wake-ups can be spurious, and another thread may take the item before you run.

### Phase 5: a key-value store with a write-ahead log

**Goal:** `put`, `get` and `del` that survive a crash: a change is appended to a log and forced to disk before the store says `OK`.

**Uses:** `fs` (the page cache, write-back and why fsync matters; journaling and crash consistency), `io` (blocking I/O basics), `cprog` (files and file descriptors).

**Starting point (`kv.c`):**

```c
/* kv.c: a key-value store. Every change is appended to a log and fsynced before we say OK.
   On start we replay the log. Keys and values must not contain spaces or newlines. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>

#define MAXN 10000
static char *keys[MAXN], *vals[MAXN]; static int n;

static int find(const char *k) { for (int i = 0; i < n; i++) if (!strcmp(keys[i], k)) return i; return -1; }
static void put(const char *k, const char *v) {
    int i = find(k);
    if (i < 0) { i = n++; keys[i] = strdup(k); } else free(vals[i]);
    vals[i] = strdup(v);
}
static void del(const char *k) {
    int i = find(k);
    if (i >= 0) { free(keys[i]); free(vals[i]); keys[i] = keys[n - 1]; vals[i] = vals[n - 1]; n--; }
}

static void replay(const char *path) {
    FILE *f = fopen(path, "r");
    if (!f) return;
    char line[4096]; int good = 0, torn = 0; long good_end = 0;
    while (fgets(line, sizeof line, f)) {
        size_t len = strlen(line);
        if (line[len - 1] != '\n') { torn = 1; break; }      /* half-written last record: ignore it */
        line[len - 1] = 0;
        char *op = strtok(line, " "), *k = strtok(NULL, " "), *v = strtok(NULL, " ");
        if (op && k && !strcmp(op, "P") && v) { put(k, v); good++; }
        else if (op && k && !strcmp(op, "D")) { del(k); good++; }
        good_end = ftell(f);
    }
    fclose(f);
    if (torn) {                                   /* cut the junk off so new records start on a clean line */
        if (truncate(path, good_end) == 0)
            fprintf(stderr, "kv: cut a torn record off the end of the log (%d good records)\n", good);
    }
}

static int append(const char *path, const char *rec) {
    int fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0644);
    if (fd < 0) return -1;
    size_t len = strlen(rec);
    int ok = write(fd, rec, len) == (ssize_t)len;
#ifdef F_FULLFSYNC
    ok = ok && fcntl(fd, F_FULLFSYNC) == 0;   /* macOS: plain fsync does not flush the drive cache */
#else
    ok = ok && fsync(fd) == 0;                /* Linux: flush file data and metadata to the device */
#endif
    close(fd);
    return ok ? 0 : -1;
}

int main(int argc, char **argv) {
    const char *path = getenv("KV_LOG") ? getenv("KV_LOG") : "kv.log";
    if (argc < 3) { fprintf(stderr, "usage: kv put K V | get K | del K\n"); return 2; }
    replay(path);
    char rec[4200];
    if (!strcmp(argv[1], "put") && argc == 4) {
        snprintf(rec, sizeof rec, "P %s %s\n", argv[2], argv[3]);
        if (append(path, rec) < 0) { perror("append"); return 1; }   /* log first, then we would apply it */
        puts("OK");
    } else if (!strcmp(argv[1], "del")) {
        snprintf(rec, sizeof rec, "D %s\n", argv[2]);
        if (append(path, rec) < 0) { perror("append"); return 1; }
        puts("OK");
    } else if (!strcmp(argv[1], "get")) {
        int i = find(argv[2]);
        if (i < 0) { puts("(not found)"); return 1; }
        puts(vals[i]);
    } else return 2;
    return 0;
}
```

Run it, including a simulated crash that leaves half a record at the end of the log:

```bash
export KV_LOG=/tmp/kv.log; rm -f $KV_LOG
./kv put city Pune; ./kv put city Mumbai
printf 'P broken val' >> $KV_LOG      # a torn write: no trailing newline
./kv get city; ./kv put lang C; cat $KV_LOG; ./kv get lang
```

```text
OK
OK
kv: cut a torn record off the end of the log (2 good records)
Mumbai
OK
P city Pune
P city Mumbai
P lang C
C
```

Fifty durable `put` commands took about 0.4 seconds on the author's Mac (roughly 8 ms each), because each one asks the drive to flush. macOS needs `F_FULLFSYNC`; plain `fsync` there only reaches the drive's cache. On Linux, `fsync` is the right call.

**Acceptance tests:** kill the program with `kill -9` in a loop while it writes and check that every `OK` you saw is still readable afterwards; a torn tail is dropped and later writes start on a clean line (the run above); two concurrent writers do not interleave records (try it, then fix it with `flock`).

**Stretch:** a hash index in memory that stores file offsets instead of values; compaction that writes a fresh log and `rename`s it over the old one (then `fsync` the directory); a CRC per record so corruption in the middle is detected, not just at the tail; batching several writes per `fsync` (group commit) and plotting throughput against batch size. This is the core idea inside Kafka, Postgres and RocksDB, so it connects straight to your data-engineering work.

### Phase 6: an echo server for many clients

**Goal:** one thread serves hundreds of connections using readiness notification instead of a thread per client.

**Uses:** `io` (blocking vs non-blocking I/O and select, poll, epoll; the C10K problem), `cprog` (sockets: a TCP echo server in C).

**Starting point (`echo.c`, using `poll`, which works on macOS and Linux):**

```c
/* echo.c: a single-threaded echo server for many clients using poll(). Linux upgrade: epoll; macOS/BSD: kqueue. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <poll.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>

#define MAXFD 1024

int main(int argc, char **argv) {
    int port = argc > 1 ? atoi(argv[1]) : 7777;
    int ls = socket(AF_INET, SOCK_STREAM, 0), one = 1;
    setsockopt(ls, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in sa = {.sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    if (bind(ls, (struct sockaddr *)&sa, sizeof sa) < 0 || listen(ls, 128) < 0) { perror("bind/listen"); return 1; }
    struct pollfd fds[MAXFD]; int nfds = 1;
    fds[0] = (struct pollfd){.fd = ls, .events = POLLIN};
    fprintf(stderr, "listening on 127.0.0.1:%d\n", port);
    for (;;) {
        if (poll(fds, nfds, -1) < 0) { perror("poll"); return 1; }
        for (int i = nfds - 1; i >= 0; i--) {            /* walk backwards so removing slot i is safe */
            if (!fds[i].revents) continue;
            if (fds[i].fd == ls) {
                int c = accept(ls, NULL, NULL);
                if (c >= 0 && nfds < MAXFD) { fcntl(c, F_SETFL, O_NONBLOCK); fds[nfds++] = (struct pollfd){.fd = c, .events = POLLIN}; }
                else if (c >= 0) close(c);
                continue;
            }
            char buf[4096];
            ssize_t r = read(fds[i].fd, buf, sizeof buf);
            if (r > 0) { (void)!write(fds[i].fd, buf, r); }   /* a real server buffers partial writes */
            else if (r == 0 || (errno != EAGAIN && errno != EINTR)) { close(fds[i].fd); fds[i] = fds[--nfds]; }
        }
    }
}
```

Start it, then hit it with 200 parallel clients from Python:

```bash
clang -Wall -o echo echo.c && ./echo 7777 &
python3 - <<'EOF'
import socket, threading
res = []
def c(i):
    s = socket.create_connection(("127.0.0.1", 7777)); m = ("hello from client %d\n" % i).encode()
    s.sendall(m); res.append(s.recv(100) == m); s.close()
ts = [threading.Thread(target=c, args=(i,)) for i in range(200)]
[t.start() for t in ts]; [t.join() for t in ts]
print("clients ok:", sum(res), "of", len(res))
EOF
kill %1
```

```text
listening on 127.0.0.1:7777
clients ok: 200 of 200
```

**Acceptance tests:** 200 clients (then 1,000; raise `ulimit -n` first) all get their bytes back; a client that connects and never sends does not block the others; a client that sends 10 MB and reads slowly does not freeze the server (this fails with the starting point, which is the point: write the per-connection output buffer and wait for `POLLOUT`).

**Stretch:** switch to `epoll` on Linux (the code shape is `epoll_create1`, `epoll_ctl`, `epoll_wait`) or `kqueue` on the Mac; an idle-timeout that closes silent clients; a tiny HTTP responder on top; measure requests per second with a load tool and compare `poll` against `epoll` at 10,000 idle connections. `epoll` cannot run on a Mac, so test it in your VM.

> **Note:** `poll` rescans every descriptor on every call, so its cost grows with the number of connections. `epoll` and `kqueue` keep the interest list in the kernel and return only the ready ones. That difference is the whole story of the C10K section.

### Phase 7: a container from scratch

**Goal:** a process that sees its own PID numbers, hostname, mounts and network, is confined to a tiny root file system, and is limited to 64 MB of memory and 20 processes. No Docker engine logic, only kernel features.

**Uses:** `containers` (namespaces; cgroups v2; build a container from scratch with unshare, chroot and cgroups), `mem` (cgroup memory limits), `sched` (control groups and CPU limits), `sysadmin` (users, services and the host).

**This needs Linux.** Namespaces and cgroups do not exist on macOS. On a Mac, run it in a Linux VM (Colima or Lima) or, for a quick look, inside a short-lived privileged container. The script below ran that second way, in a container started with `--rm` from a local image, so nothing remained afterwards:

```sh
set -e
# 1. a tiny root filesystem: a shell, a few tools and the libraries they need
R=/tmp/rootfs; mkdir -p $R/bin $R/proc $R/lib
for b in sh ls ps cat hostname sleep; do p=$(command -v $b); cp "$p" $R/bin/; 
  for l in $(ldd "$p" 2>/dev/null | grep -o '/[^ ]*'); do mkdir -p "$R$(dirname $l)"; cp -n "$l" "$R$l"; done; done
# 2. a cgroup v2 group with a memory cap and a process limit
# cgroup v2 rule: a group with members cannot hand controllers to children, so first move ourselves aside
P=/sys/fs/cgroup; mkdir $P/supervisor; echo $$ > $P/supervisor/cgroup.procs
echo "+memory +pids" > $P/cgroup.subtree_control
CG=$P/labs-demo; mkdir $CG
echo 64M > $CG/memory.max; echo 20 > $CG/pids.max
# 3. new namespaces + chroot, and move the child into the cgroup before it does work
unshare --pid --mount --uts --net --ipc --fork sh -c '
  echo $$ > '$CG'/cgroup.procs
  mount -t proc proc '$R'/proc
  hostname lab-box
  exec chroot '$R' /bin/sh -c "hostname; echo pid=\$\$; ps; ls /; cat /proc/self/cgroup"
'
cat $CG/memory.max $CG/pids.max
```

```text
lab-box
pid=1
    PID TTY          TIME CMD
      1 ?        00:00:00 sh
      5 ?        00:00:00 ps
bin
lib
proc
0::/labs-demo
67108864
20
```

What you see: the hostname is `lab-box` (the UTS namespace), the shell is PID 1 and `ps` sees only two processes (the PID namespace with its own `/proc` mount), the root is the small directory we built (`chroot`), the process sits in the cgroup `labs-demo`, and the limits are 67,108,864 bytes and 20 processes. On a real VM you would run the same commands as root (or with `sudo`) and can add `--user --map-root-user` to try a user namespace.

One detail worth remembering: cgroup v2 refuses to hand a controller to child groups while the parent still has processes in it. That is why the script first moves itself into a `supervisor` group, then writes `+memory +pids` to `cgroup.subtree_control`.

**Not run here:** the out-of-memory kill. To see it, run a program that allocates more than 64 MB inside the group, then read `memory.events` (the `oom_kill` counter) and `dmesg`. Also not run: `pivot_root` (the safer replacement for `chroot`), network setup with a veth pair, and an overlayfs image layer.

**Acceptance tests:** inside the box `hostname` differs from the host; `ps` shows only your processes; a fork loop stops at the `pids.max` limit with `Resource temporarily unavailable`; memory above `memory.max` gets the process killed and `memory.events` shows `oom_kill 1`; after exit nothing is left mounted (`findmnt` on the host) and the cgroup directory can be removed with `rmdir`.

**Stretch:** `pivot_root` instead of `chroot`; a veth pair and a bridge so two boxes can ping each other; an overlayfs mount with a read-only lower layer; drop capabilities; write the launcher in C with `clone(CLONE_NEWPID | ...)`; then run the same rootfs with `runc` and compare.

## Coverage map

| Phase | Course sections |
|---|---|
| 1 Shell | `cprog`, `procs`, `linuxcli` |
| 2 Process viewer | `procs`, `perf`, `mem` |
| 3 Allocator | `mem`, `cprog` |
| 4 Thread pool | `sync`, `procs` |
| 5 Key-value store | `fs`, `io`, `cprog` |
| 6 Echo server | `io`, `cprog` |
| 7 Container | `containers`, `mem`, `sched`, `sysadmin` |

Tools to add as you go: `gdb` or `lldb` and AddressSanitizer (`cprog`), `strace` on Linux and `dtruss` or `fs_usage` on a Mac (`perf`), `perf` and flame graphs for the allocator and the pool (`perf`).

## How to present it on a resume and in interviews

**Resume.** Use one line per result, with a number: "Built a Unix toolkit in C (shell with pipes and redirection, `/proc` process viewer, mmap-based allocator, bounded thread pool, WAL key-value store with crash recovery, poll-based echo server, container from unshare and cgroups v2); verified with ThreadSanitizer and a kill -9 crash test." Link the repository and keep the README honest about what works.

**In the room.** Pick the phase closest to the job. For a data-engineering role the write-ahead log (phase 5) is the best story: you can explain why Kafka and databases append, why `fsync` costs milliseconds, what group commit trades, and what a torn write looks like. Practise a two-minute version: the problem, your design, one bug you hit (a leaked pipe end that hung the shell, a lost wake-up, a torn record), how you found it (`lsof`, a sanitizer, the crash loop) and a number you measured.

**Questions to expect:** why must `cd` be a builtin? Why does the parent close pipe ends? What happens on a partial write? Why `while` around `pthread_cond_wait`? What does `fsync` guarantee and what does it not? What is the difference between `poll` and `epoll`? What does a container share with the host, and what does it not? Answers are in the matching sections, and `iq` collects them.

::: resources
- Repo: [OSTEP projects](https://github.com/remzi-arpacidusseau/ostep-projects) · shell, threads, a key-value store and more, with tests, from the OSTEP authors
- Lab: [MIT 6.S081 labs](https://pdos.csail.mit.edu/6.S081/2024/labs/) · xv6 labs: syscalls, page tables, threads, file systems
- Article: [Write a Shell in C](https://brennan.io/2015/01/16/write-a-shell-in-c/) · a short walk-through of the fork, exec, wait loop
- Docs: [namespaces(7)](https://man7.org/linux/man-pages/man7/namespaces.7.html) · the list of namespace types and what each isolates
- Docs: [Control Group v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) · the kernel's reference for the cgroup v2 files used in phase 7
- Lab: [CS:APP labs](https://csapp.cs.cmu.edu/3e/labs.html) · includes the malloc lab and the shell lab
- Book: [Beej's Guide to Network Programming](https://beej.us/guide/bgnet/) · free, for the socket code in phase 6
:::

## Wrap-up

Do the phases in order and commit after each one with a tagged release (`v0.1` shell, `v0.2` process viewer, and so on). If you can explain every line you wrote and break each program on purpose to show the failure it prevents, you know the material better than most candidates. When you finish, read `iq` with your own programs in mind, and come back to the first phases after `perf` to profile and sanitise them.
