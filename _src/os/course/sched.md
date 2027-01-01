This section is about the decision the kernel makes thousands of times a second: which of the many runnable tasks gets a CPU core next. You met processes and threads in the previous section, so you know that a machine with 4 cores can hold hundreds of tasks and that most of them are asleep, waiting for a disk, a socket or a timer. This section covers what happens to the ones that are ready. It starts with the textbook algorithms and their vocabulary, which interviewers love, and then moves to what Linux, macOS and Windows actually do, and to what it means for a Spark executor in a container, a Kafka broker on a busy host or a Postgres server with 64 connections.

**What you will be able to do afterwards**

- Compute turnaround, waiting and response time for FCFS, SJF, SRTF, round robin and priority scheduling, draw the Gantt chart, and explain convoy effect, starvation and aging.
- Explain how a multilevel feedback queue favours interactive tasks without being told which ones they are, and why real-time systems use rate-monotonic scheduling, EDF and priority inheritance (the Mars Pathfinder story).
- Describe how Linux schedules ordinary tasks (CFS, then EEVDF), what `nice` really changes, and what `SCHED_FIFO`, `SCHED_RR` and `SCHED_DEADLINE` are for.
- Use `taskset`, `chrt`, `nice`, cgroup files and `vmstat` to see and steer scheduling, and explain why a container with a CPU limit gets throttled even when the host looks idle.
- Read load average, run queue length, context switches, pressure stall information and steal time, and say what they do and do not prove.

**The big picture.** A **scheduler** answers two questions: *which* runnable task runs next, and *for how long*. The kernel calls it whenever a task blocks, wakes, exhausts its time slice or is created. Every policy is a trade between four goals that cannot all be maximised: high **throughput** (work finished per second), low **latency** (how soon a ready task starts), **fairness** (nobody starves) and **predictability** (deadlines are met). Batch systems favour throughput, desktops and servers favour latency, and control systems favour predictability. Linux answers with a fair-share scheduler for ordinary tasks plus strict priority classes on top for special ones, run independently on each CPU with a balancer that moves work between CPUs.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every program in this section was run before it was pasted. The simulators are plain Python 3, so they run on your Mac. Linux-only commands (`taskset`, `chrt`, cgroup files) were run on a real Ubuntu 24.04 machine with kernel 6.8 on 4 CPUs (the Docker VM), or in a container; where a tool was not available the text says so.

## Scheduling theory

Before looking at real kernels, it helps to study the problem in its cleanest form: a list of jobs, each with an arrival time and a CPU burst, and one CPU. The classic algorithms are simple enough to run by hand, and every real scheduler is a combination of the same few ideas: queues, priorities, time slices and feedback. This group gives you the measurements first, then the algorithms, then the feedback design that most general-purpose systems descend from, and finally the special case where missing a deadline is a failure.

The examples here use small Python simulators you can run anywhere. Real kernels add complications (many CPUs, tasks that block, cache effects), which come in the second group.

[[fig:sched_gantt]]

### Scheduling goals and metrics: throughput, latency, fairness and response time

::: plain
Think of one cashier and a queue of customers. Some customers have a full trolley and some only a loaf of bread. You can measure the cashier in several ways: how many customers were served per hour (throughput), how long one customer spent in the shop from joining the queue to leaving (turnaround), how long they just stood in line (waiting), and how long until the cashier first said hello (response). A policy that is best on one measure is often bad on another, which is why there is no single "best" scheduler.
:::

**Vocabulary.** A **CPU burst** is the stretch of computing a task does before it blocks or finishes. An **I/O burst** is the time it then spends waiting. Most tasks alternate between the two; interactive tasks have short CPU bursts, batch jobs have long ones. The scheduler only cares about tasks in the **ready** state. The moment the kernel saves one task's registers and loads another's is a **context switch** (covered in the processes section); the scheduler decides *who* to switch to. The code that performs the hand-over is the **dispatcher**, and its cost is **dispatch latency**.

**The metrics.** For a job with arrival time `a`, first-run time `s`, finish time `f` and total CPU burst `b`:

| Metric | Formula | What it answers |
|---|---|---|
| Turnaround time | `f - a` | How long did the job take from arrival to completion? |
| Waiting time | `f - a - b` | How long was it ready but not running? |
| Response time | `s - a` | How long until it first got the CPU? |
| Throughput | jobs finished per unit time | How much work does the system complete? |
| CPU utilisation | busy time / total time | Is the CPU kept busy? |
| Fairness | no job starves; shares match the weights | Does everyone make progress? |

Waiting time excludes time spent blocked on I/O: it counts only time in the ready queue. Response time matters for interactive work (you type a key, how soon does the editor react?), turnaround matters for batch jobs (when does the nightly ETL finish?).

**A worked example.** Four jobs arrive on one CPU:

| Job | Arrival | Burst |
|---|---|---|
| A | 0 | 7 |
| B | 2 | 4 |
| C | 4 | 1 |
| D | 5 | 4 |

Run them in arrival order (first come, first served) with no pre-emption. A runs 0 to 7, B 7 to 11, C 11 to 12, D 12 to 16. For B: turnaround `11 - 2 = 9`, waiting `9 - 4 = 5`, response `7 - 2 = 5`. For C, which needs only one unit: turnaround `12 - 4 = 8`, waiting 7. So the smallest job waited seven times its own length. The averages over the four jobs are turnaround 8.75, waiting 4.75 and response 4.75. The next topic runs the same four jobs under other policies and the numbers change a lot; keep these as the baseline.

> **Pitfall:** Students mix up waiting and turnaround. Turnaround includes the job's own run time; waiting does not. If a job runs without interruption the moment it arrives, its waiting time is zero and its turnaround equals its burst.

**Latency versus throughput.** Every context switch costs something (saving state, and then the cache and TLB being cold for the incoming task). A scheduler that switches every microsecond gives superb response time and wastes most of the CPU. One that switches rarely wastes nothing but lets a long job block a short one. Real kernels pick a time slice of a few milliseconds as a compromise. Sibling concepts matter for data work too: a Spark job wants throughput (finish the stage), a Kafka broker wants low tail latency (p99), and the scheduler does not know which is which unless you tell it with priorities, policies or cgroups.

**Measure the task, not only the system.** Linux keeps the counters per task. You can read them from `/proc` on any Linux machine. Here is the real output for `systemd` (pid 1) on the test machine:

```bash
cat /proc/1/sched | head -13
```

```text
systemd (1, #threads: 1)
-------------------------------------------------------------------
se.exec_start                                :       2683666.396053
se.vruntime                                  :            88.146897
se.sum_exec_runtime                          :          1277.148639
se.nr_migrations                             :                  304
nr_switches                                  :                 2832
nr_voluntary_switches                        :                 2301
nr_involuntary_switches                      :                  531
se.load.weight                               :              1048576
```

`sum_exec_runtime` is milliseconds of CPU used, `nr_voluntary_switches` counts the times it blocked by itself, `nr_involuntary_switches` the times the kernel took the CPU away. The ratio already says what kind of task this is: mostly waiting, rarely pre-empted. The `se.` prefix means "scheduling entity", the object the scheduler actually queues (a thread, or later a group of threads).

::: deeper
**Fairness is not one number.** Two common formal measures are **Jain's fairness index** (1 means everyone gets an equal share, `1/n` means one task gets everything) and **maximum slowdown** (the worst ratio of turnaround to burst). For a weighted scheduler, "fair" means each task's share equals its weight divided by the total weight, which is exactly what `nice` values and cgroup `cpu.weight` set later in this section.

**Utilisation is a weak goal.** A CPU can be 100% busy doing useless work (spinning on a lock). Throughput counts *finished* work. Also, the relationship between utilisation and latency is not linear: queueing theory says waiting time grows sharply as utilisation approaches 100% (for a simple single-server queue, the mean wait grows like `1/(1 - utilisation)`). A CPU at 60% is comfortable; at 95% every small burst of extra load doubles the queue. This is why capacity planning for latency-sensitive services aims for headroom, not 100%.

**Tail latency.** The average hides the unlucky. If a service handles requests in 2 ms but every so often its thread waits 50 ms in the run queue, the p99 looks terrible while the mean is fine. Run-queue delay (covered in the last topic of this section) is often the hidden part of a slow p99.

**Preemptive versus non-preemptive.** A non-preemptive (cooperative) scheduler runs a task until it blocks or yields. A pre-emptive scheduler can take the CPU away at a timer interrupt or when a higher-priority task wakes. All general-purpose operating systems are pre-emptive, because one buggy loop must not freeze the machine. A kernel that is itself pre-emptible (Linux with `PREEMPT_DYNAMIC`, as in the test machine's kernel string) can also switch away while running kernel code, which improves latency.

> **Interview:** "Define turnaround, waiting and response time." Turnaround is completion time minus arrival time. Waiting is turnaround minus the CPU burst, so it is the time spent ready but not running. Response is first-run time minus arrival time. Batch systems optimise turnaround and throughput, interactive systems optimise response.

> **Interview:** "Why not make the time slice as small as possible?" Each switch costs direct time (saving and restoring state, scheduler code) and indirect time (cold caches and TLB). If the slice approaches the switch cost, most CPU time goes to overhead. If it is very long, the system feels unresponsive. Typical kernels use a few milliseconds.
:::

::: check
?? A job arrives at t = 3, has a burst of 5, first runs at t = 6 and finishes at t = 14 (it was pre-empted once). What are its turnaround, waiting and response times?
Turnaround is `14 - 3 = 11`. Waiting is `11 - 5 = 6`. Response is `6 - 3 = 3`.

?? Why can a scheduler have excellent throughput and still feel slow to users?
Throughput counts total finished work and ignores when each job starts. If long jobs run to completion first, short interactive jobs wait a long time for their first response, even though the CPU is fully busy.

?? What is the difference between a voluntary and an involuntary context switch?
A voluntary switch happens because the task blocked or yielded (waiting for I/O, a lock or a timer). An involuntary switch happens because the kernel took the CPU away (time slice used up, or a higher-priority task became ready). Many involuntary switches suggest a CPU-bound task or CPU contention.
:::

::: resources
- Book: [OSTEP chapter 7: Scheduling: Introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched.pdf) · free chapter defining turnaround and response time with the same style of examples
- Video: [Scheduling Criteria (Neso Academy)](https://www.youtube.com/watch?v=bWHFY8-rL5I) · short exam-style explanation of the criteria
- Video: [Lecture 08. Thread Scheduling (CS 162, UC Berkeley)](https://www.youtube.com/watch?v=3Hsp5vtQeP0) · a full university lecture that covers the metrics and the algorithms of the next topic
- Article: [Scheduling (computing) on Wikipedia](https://en.wikipedia.org/wiki/Scheduling_%28computing%29) · goals, terminology and a map of algorithm families
- Docs: [sched(7) man page](https://man7.org/linux/man-pages/man7/sched.7.html) · how Linux describes its scheduling policies and priorities
- Blog: [CPU Utilization is Wrong (Brendan Gregg)](https://www.brendangregg.com/blog/2017-05-09/cpu-utilization-is-wrong.html) · why "busy" is not the same as "productive"
:::

### FCFS, SJF, round robin and priority scheduling

::: plain
Back at the cashier. **First come, first served** is the plain queue: fair in order but a person with one item can wait behind a full trolley. **Shortest job first** lets the person with one item go ahead, which makes the average wait shorter, but a shopper with a huge trolley may never get to the front if small shoppers keep arriving. **Round robin** serves everyone for one minute at a time and then moves to the next, so everyone makes steady progress. **Priority** scheduling lets VIPs go first, and the fix for the unlucky regular customers is to raise their priority the longer they wait.
:::

**The algorithms.** All of them pick from the ready queue; they differ in the rule and in whether they pre-empt.

| Algorithm | Rule | Pre-emptive? | Strength | Weakness |
|---|---|---|---|---|
| FCFS | Earliest arrival first | No | Trivial, no starvation | **Convoy effect**: short jobs wait behind a long one |
| SJF | Shortest next burst first | No | Minimum average waiting time (provably optimal) | Needs burst lengths in advance; long jobs **starve** |
| SRTF | Shortest *remaining* time first | Yes | Best average waiting | Same as SJF, plus more switches |
| Round robin (RR) | FIFO queue, each task runs at most one **quantum** | Yes (timer) | Good response time, fair | Higher average turnaround; quantum choice matters |
| Priority | Highest priority first | Either | Expresses importance | **Starvation** of low priority; needs **aging** |

**One simulator for all of them.** This runs the four-job workload from the previous topic. Save it as `sim.py` and run `python3 sim.py`:

```python
# CPU scheduling simulator: FCFS, SJF (non-preemptive), SRTF, round robin
procs = {"A": (0, 7), "B": (2, 4), "C": (4, 1), "D": (5, 4)}   # name: (arrival, burst)

def fcfs():
    t, out = 0, []
    for n, (a, b) in sorted(procs.items(), key=lambda kv: kv[1][0]):
        t = max(t, a); out.append((n, t, t + b)); t += b
    return out

def sjf():
    t, left, out = 0, dict(procs), []
    while left:
        ready = [n for n, (a, b) in left.items() if a <= t]
        if not ready:
            t = min(a for a, b in left.values()); continue
        n = min(ready, key=lambda x: (left[x][1], left[x][0]))
        out.append((n, t, t + left[n][1])); t += left[n][1]; del left[n]
    return out

def srtf():
    t, rem, out = 0, {n: b for n, (a, b) in procs.items()}, []
    while any(rem.values()):
        ready = [n for n in rem if rem[n] > 0 and procs[n][0] <= t]
        if not ready: t += 1; continue
        n = min(ready, key=lambda x: (rem[x], procs[x][0]))
        if out and out[-1][0] == n and out[-1][2] == t: out[-1] = (n, out[-1][1], t + 1)
        else: out.append((n, t, t + 1))
        rem[n] -= 1; t += 1
    return out

def rr(q):
    t, rem, out, queue, seen = 0, {n: b for n, (a, b) in procs.items()}, [], [], set()
    def admit():
        for n, (a, b) in sorted(procs.items(), key=lambda kv: kv[1][0]):
            if a <= t and n not in seen: seen.add(n); queue.append(n)
    admit()
    while queue or any(rem.values()):
        if not queue: t += 1; admit(); continue
        n = queue.pop(0); run = min(q, rem[n])
        out.append((n, t, t + run)); t += run; rem[n] -= run
        admit()
        if rem[n] > 0: queue.append(n)
    return out

def report(title, sched):
    finish, first = {}, {}
    for n, s, e in sched:
        first.setdefault(n, s); finish[n] = e
    print(title)
    print("  " + " ".join(f"[{s}-{e}:{n}]" for n, s, e in sched))
    tt = wt = rt = 0
    for n, (a, b) in procs.items():
        ta, w, r = finish[n] - a, finish[n] - a - b, first[n] - a
        tt += ta; wt += w; rt += r
    k = len(procs)
    print(f"  avg turnaround {tt/k:.2f}  avg waiting {wt/k:.2f}  avg response {rt/k:.2f}")

report("FCFS", fcfs()); report("SJF (non-preemptive)", sjf())
report("SRTF (preemptive SJF)", srtf()); report("Round robin, quantum 2", rr(2))
```

Output:

```text
FCFS
  [0-7:A] [7-11:B] [11-12:C] [12-16:D]
  avg turnaround 8.75  avg waiting 4.75  avg response 4.75
SJF (non-preemptive)
  [0-7:A] [7-8:C] [8-12:B] [12-16:D]
  avg turnaround 8.00  avg waiting 4.00  avg response 4.00
SRTF (preemptive SJF)
  [0-2:A] [2-4:B] [4-5:C] [5-7:B] [7-11:D] [11-16:A]
  avg turnaround 7.00  avg waiting 3.00  avg response 0.50
Round robin, quantum 2
  [0-2:A] [2-4:B] [4-6:A] [6-7:C] [7-9:B] [9-11:D] [11-13:A] [13-15:D] [15-16:A]
  avg turnaround 9.00  avg waiting 5.00  avg response 1.50
```

Read the numbers. SRTF has the best average waiting (3.00) and turnaround (7.00), but note who pays: A, the longest job, finishes last at 16 and was interrupted twice. Round robin has a much better response time than FCFS (1.50 against 4.75) but a *worse* average turnaround (9.00), because it keeps interleaving jobs that could have finished. That is the fundamental trade: RR is for interactivity, SJF-like rules are for batch throughput. (In this simulator a job that arrives at the same moment a quantum ends joins the queue before the pre-empted job; textbooks differ on this tie rule, so check the convention in an exam.)

> **Pitfall:** Round robin with a huge quantum behaves like FCFS; with a tiny quantum the context-switch overhead dominates. A common rule of thumb is that most CPU bursts (around 80%) should be shorter than the quantum.

**Priority scheduling and aging.** Each task carries a number and the scheduler runs the highest. That fits real needs (a heartbeat thread over a log compactor) but has a well-known failure: a steady stream of high-priority work means a low-priority task **starves**. The remedy is **aging**: every so often, raise the priority of tasks that have waited a long time, so that eventually everyone runs.

::: deeper
**Why SJF is optimal.** For jobs that are all available at time 0, each job's burst is added to the waiting time of every job behind it. With the long job first, the short job waits `long`; with the short job first, the long job waits only `short`. Jobs behind the pair are unaffected, so the swap lowers the total waiting time. By the usual exchange argument, any schedule with a longer job before a shorter one can be improved by swapping them, so sorting by burst length is optimal for average waiting time.

**Predicting the next burst.** A real kernel does not know the next burst. The textbook estimate is an **exponential average**: `tau_next = alpha * t_last + (1 - alpha) * tau_last`, with `alpha` around 0.5. Recent behaviour counts most and old behaviour fades. Real schedulers use the same idea under other names (the decayed CPU usage in classic Unix, the sleep average in old Linux schedulers).

**Quantum and switching cost in round robin.** With `n` tasks and quantum `q`, a task waits at most `(n - 1) * q` before its next turn, so response time is bounded and predictable. If `q` is 4 ms and there are 100 CPU-bound tasks, a task can wait 400 ms between turns, which is why systems with many runnable tasks feel laggy even though the scheduler is "fair".

**Lottery and stride scheduling.** Proportional-share schedulers give each task tickets and pick a winner at random (lottery) or deterministically (stride). They are the conceptual ancestors of weights in CFS and of cgroup `cpu.weight`: 200 tickets versus 100 tickets means a 2:1 share.

**Convoy effect in real life.** One long-running task that holds a lock or a connection and is scheduled in FIFO order delays every short task behind it. You see the same shape in a database with one slow query holding a table lock, or a thread pool with a single queue where one huge request blocks small ones. The scheduling remedy (shortest first, or separate queues for short and long work) is also the system design remedy.

> **Interview:** "Which algorithm has the lowest average waiting time, and why is it not used everywhere?" SJF with pre-emption (SRTF) is optimal for average waiting time. It needs the length of the next CPU burst, which the kernel can only estimate, and it starves long jobs. Real systems approximate it with feedback queues that favour tasks that use little CPU.

> **Interview:** "How do you prevent starvation in priority scheduling?" Use aging: gradually raise the priority of tasks that have been waiting, so that any task eventually reaches the top. Another option is to cap the share of lower classes, or to use proportional-share scheduling instead of strict priorities.
:::

::: check
?? Jobs P1 (burst 6), P2 (burst 2), P3 (burst 4) all arrive at 0. What is the average waiting time under FCFS in that order, and under SJF?
FCFS: waits are 0, 6 and 8, so the average is 14/3 = 4.67. SJF runs P2, P3, P1: waits are 0, 2 and 6, so the average is 8/3 = 2.67.

?? Why does round robin usually give a higher average turnaround than SJF but a better response time?
RR keeps switching between jobs, so every job finishes later than it would if left to run, which raises turnaround. But every job gets the CPU within one round, so the first response comes quickly. SJF finishes short jobs fast but long jobs may wait a very long time.

?? What is starvation, and which algorithms can cause it?
Starvation is a ready task never getting the CPU. SJF/SRTF (long jobs) and priority scheduling (low-priority tasks) can cause it. FCFS and round robin cannot. Aging is the standard fix.
:::

::: resources
- Book: [OSTEP chapter 7: Scheduling: Introduction](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched.pdf) · FIFO, SJF, STCF and round robin with convoy effect examples
- Video: [L-2.3: First Come First Serve (FCFS) CPU Scheduling (Gate Smashers)](https://www.youtube.com/watch?v=MZdVAVMgNpA) · worked example with a Gantt chart
- Video: [L-2.4: Shortest Job First (SJF) Scheduling (Gate Smashers)](https://www.youtube.com/watch?v=VCIVXPoiLpU) · preemptive and non-preemptive versions
- Video: [L-2.7: Round Robin (RR) CPU Scheduling (Gate Smashers)](https://www.youtube.com/watch?v=TxjIlNYRZ5M) · quantum and a solved problem
- Article: [Scheduling (computing), algorithms section](https://en.wikipedia.org/wiki/Scheduling_%28computing%29) · short definitions and the comparison of all common algorithms
- Course: [Lecture 5: Scheduling (Cambridge Operating Systems)](https://www.cl.cam.ac.uk/teaching/1617/OpSystems/pdf/05-Scheduling-Algorithms.pdf) · university slides covering these algorithms and priority scheduling
:::

### Multilevel feedback queues and how interactive tasks are favoured

::: plain
Imagine a hospital triage desk that does not ask patients how sick they are. Everyone starts in the fast lane and gets a short consultation. If someone needs a long treatment they are moved to a slower lane with longer but less frequent sessions, and if someone keeps coming back for quick checks they stay in the fast lane. Nobody is told which patient is which; the desk learns it from how each one behaves. A **multilevel feedback queue** (MLFQ) does exactly this with CPU time.
:::

**The problem it solves.** SJF gives the best turnaround but needs to know burst lengths, and round robin is fair but treats an editor and a video encoder the same. MLFQ approximates SJF *without knowing the future*, by learning from the past: a task that gives up the CPU early (interactive) is probably going to do so again, a task that uses its whole quantum (CPU-bound) probably will too.

**The classic rules** (from the OSTEP chapter, which is the clearest treatment):

1. There are several queues, each with a priority. The scheduler runs tasks from the highest non-empty queue; tasks in the same queue take turns (round robin).
2. Lower queues usually have **longer quanta**: the top queue might give 2 ms, the next 4 ms, the bottom 8 ms or more. Short quanta at the top give quick response, long quanta below reduce switching for CPU hogs.
3. A new task starts at the top.
4. If a task uses a whole quantum, it moves **down** one queue. If it blocks before the quantum ends, it **stays**.
5. Every so often, **boost**: move all tasks back to the top queue. This prevents starvation of low queues and lets a task that turned interactive (a batch job that now waits for user input) be treated as such.

[[fig:sched_mlfq]]

**A runnable toy.** This simulates one CPU hog and one "editor" that computes for 1 ms and then waits 3 ms for a keypress. Quanta are 2, 4 and 8 ms and the boost happens every 20 ms:

```python
# Tiny MLFQ: 3 queues with quanta 2, 4, 8 ms. A task that uses its whole quantum drops a level;
# a task that blocks before the quantum ends stays on its level. Every 20 ms all tasks return to the top queue.
QUANTA = [2, 4, 8]
BOOST = 20

class Task:
    def __init__(s, name, kind): s.name, s.kind, s.level, s.wake, s.last = name, kind, 0, 0, 0

tasks = [Task("hog", "cpu"), Task("editor", "io")]
t, next_boost, log = 0, BOOST, []
while t < 40:
    if t >= next_boost:
        for x in tasks: x.level = 0
        next_boost += BOOST
    ready = [x for x in tasks if x.wake <= t]
    if not ready:
        t += 1; continue
    x = min(ready, key=lambda z: (z.level, z.last))
    q = QUANTA[x.level]
    use = 1 if x.kind == "io" else q          # editor: 1 ms of work, then 3 ms waiting for a key
    if x.kind == "io": x.wake = t + use + 3
    log.append(f"t={t:<2} {x.name:<6} L{x.level} runs {use}")
    t += use; x.last = t
    if use >= q and x.level < 2: x.level += 1
print("\n".join(log))
```

```text
t=0  hog    L0 runs 2
t=2  editor L0 runs 1
t=3  hog    L1 runs 4
t=7  editor L0 runs 1
t=8  hog    L2 runs 8
t=16 editor L0 runs 1
t=17 hog    L2 runs 8
t=25 editor L0 runs 1
t=26 hog    L0 runs 2
t=28 hog    L1 runs 4
t=32 editor L0 runs 1
t=33 hog    L2 runs 8
```

What to see: the hog sinks from L0 to L1 to L2 within 8 ms. The editor stays at L0 for the whole run because it always blocks before its quantum ends. At `t=26` the boost put the hog back at L0, and it sinks again. One limitation of this toy: it does not pre-empt in the middle of a quantum, so the editor, ready at `t=11`, waits until `t=16` for the hog's 8 ms slice to end. A real MLFQ pre-empts the hog as soon as a higher-queue task wakes, so the editor would run at once.

> **Tip:** The quanta grow as you go down because a CPU-bound task gains nothing from frequent switches. Long slices on the bottom queue give it more throughput, while the top queue stays snappy.

**Gaming it.** A task could issue a tiny I/O just before its quantum ends and stay at the top forever, stealing CPU. The fix in the textbook is to account for the *total* CPU time used at a level rather than per quantum, so a task that uses its allotment is demoted regardless of how many times it blocked.

::: deeper
**The historical line.** Early time-sharing systems (CTSS, in the 1960s) introduced feedback queues. Classic Unix and BSD used a close relative: each process has a priority number that is recomputed from its recent CPU usage, which **decays** over time, plus its `nice` value. A process that has used a lot of CPU recently gets a worse priority number, and one that has slept gets a better one. That gives the same result as MLFQ (interactive tasks first, hogs sink) with a formula in place of explicit queues.

Linux went through three phases for ordinary tasks. Until 2.6.22 (2007) it used the **O(1) scheduler**, with per-CPU arrays of priority queues and heuristics that guessed interactivity from a "sleep average". Those heuristics were complicated and could be fooled. In 2.6.23 (October 2007) it was replaced by **CFS**, which has no queues or interactivity guesses: it tracks how much CPU each task has had and runs the one that is owed most (next section of this group). **EEVDF** replaced CFS in kernel 6.6. So modern Linux does not use MLFQ, but the *idea* (sleepers get quick service) survives: a task that sleeps a lot has used little CPU, so it is owed time and runs soon after it wakes.

**Windows** (and macOS) still use priority levels with dynamic boosts, closest in spirit to MLFQ. They come up in the topic comparing operating systems.

**Tuning parameters** in any MLFQ: number of queues, quantum per queue, how often to boost, and whether to count time at a level across I/O. Too rare a boost starves low queues and penalises tasks that change behaviour; too frequent a boost lets CPU hogs hurt interactive tasks. Schedulers in production tune these from experience, which is why they are full of special cases.

> **Interview:** "How does an MLFQ schedule interactive tasks well without knowing which ones are interactive?" It starts every task at the top with a short quantum and demotes a task only when it uses its full quantum. An interactive task blocks before the quantum ends, so it stays at the top and is served first after each wake-up. CPU-bound tasks sink to lower queues with longer quanta. A periodic boost prevents starvation and lets tasks change behaviour.

> **Interview:** "What is the weakness of the basic MLFQ?" Starvation of lower queues if there are always higher-priority tasks, and gaming by tasks that yield just before the quantum ends. The fixes are a periodic priority boost and accounting for total CPU use at a level.
:::

::: check
?? Why do the lower queues in an MLFQ have longer quanta?
Tasks at the bottom are CPU-bound, so they gain little from frequent switching, and a long quantum reduces switch overhead. The top queue keeps short quanta for low latency.

?? What does the periodic boost fix?
It prevents starvation of tasks in low queues, and it lets a task that changed from CPU-bound to interactive regain high priority.

?? A task blocks on I/O for 1 ms every time it runs for 0.5 ms (quantum 2 ms). Which queue does it end up in?
The top queue. It never uses a full quantum, so it is never demoted.
:::

::: resources
- Book: [OSTEP chapter 8: The Multi-Level Feedback Queue](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched-mlfq.pdf) · the free chapter behind the rules above, with gaming and boost examples
- Video: [L-2.11: Multilevel Feedback Queue Scheduling (Gate Smashers)](https://www.youtube.com/watch?v=-94WGbrWveI) · exam-style walkthrough
- Video: [Lecture 08. Thread Scheduling (CS 162, UC Berkeley)](https://www.youtube.com/watch?v=3Hsp5vtQeP0) · includes multilevel queues and Unix-style feedback
- Article: [Multilevel feedback queue on Wikipedia](https://en.wikipedia.org/wiki/Multilevel_feedback_queue) · overview with a list of systems that used the idea
- Course: [Cambridge Operating Systems: scheduling algorithms slides](https://www.cl.cam.ac.uk/teaching/1617/OpSystems/pdf/05-Scheduling-Algorithms.pdf) · includes BSD-style priority recalculation
- Article: [Completely Fair Scheduler on Wikipedia](https://en.wikipedia.org/wiki/Completely_Fair_Scheduler) · CFS and the O(1) scheduler it replaced
:::

### Real-time scheduling: rate-monotonic, EDF and priority inversion

::: plain
A hospital monitor has to beep within a fraction of a second of a heartbeat going wrong. Being *fast on average* is useless; missing one deadline is a failure. That is a **real-time** system. It is not about raw speed, it is about **guaranteed timing**: you must be able to prove, before deployment, that every task finishes before its deadline. A classic trap is a low-priority task that holds a lock a high-priority task needs: the urgent task is stuck behind the unimportant one, a bug that once rebooted a robot on Mars.
:::

**Hard and soft.** In a **hard real-time** system a missed deadline is a failure (airbag controller, flight control). In a **soft real-time** system a miss degrades quality (video playback, audio mixing). A general-purpose Linux box is not hard real-time, but the kernel offers real-time scheduling classes that are also used for audio, trading and robotics.

**Periodic task model.** Each task `i` repeats with period `T_i` and needs `C_i` units of CPU per period; its deadline is the end of the period. The **utilisation** is `U = sum(C_i / T_i)`.

**Rate-monotonic scheduling (RM).** Fixed priorities: the **shorter the period, the higher the priority**. Liu and Layland (1973) proved that it is the best fixed-priority assignment and that n tasks are guaranteed schedulable if `U <= n * (2^(1/n) - 1)`. That bound is 0.828 for two tasks and tends to about 0.693 (ln 2) for many. Above the bound the set may or may not work; you need an exact test or a simulation.

**Earliest deadline first (EDF).** Dynamic priorities: always run the task whose **absolute deadline is nearest**. On one CPU, EDF can schedule any periodic set with `U <= 1`, so it uses the CPU fully. The price is less predictable behaviour under overload (one miss can cascade) and more bookkeeping.

**A runnable comparison.** Two tasks: T1 needs 2 units every 5, T2 needs 4 units every 7. `U = 0.4 + 0.571 = 0.971`, above the RM bound of 0.828 but below 1. Save as `rt.py`:

```python
# Periodic tasks (C = compute time, T = period = deadline), simulated in 1-unit steps over the hyperperiod.
from math import lcm
def simulate(tasks, policy):
    H = lcm(*[T for _, T in tasks]); rem = [0]*len(tasks); dl = [0]*len(tasks); line = []; missed = []
    for t in range(H + 1):
        for i, (C, T) in enumerate(tasks):
            if t % T == 0:
                if rem[i] > 0: missed.append((f"T{i+1}", t))      # previous job unfinished at its deadline
                rem[i] = C; dl[i] = t + T
        if t == H: break
        ready = [i for i in range(len(tasks)) if rem[i] > 0]
        if not ready: line.append("."); continue
        i = min(ready, key=(lambda j: tasks[j][1]) if policy == "RM" else (lambda j: dl[j]))
        rem[i] -= 1; line.append(str(i + 1))
    return "".join(line), missed
tasks = [(2, 5), (4, 7)]
U = sum(c / t for c, t in tasks)
n = len(tasks)
print(f"U = {U:.3f}, RM bound for n={n}: {n*(2**(1/n)-1):.3f}, EDF bound: 1.0")
for p in ("RM", "EDF"):
    line, missed = simulate(tasks, p)
    print(p, line, "deadline misses:", missed or "none")
```

```text
U = 0.971, RM bound for n=2: 0.828, EDF bound: 1.0
RM 1122211222112.21122211222112221122. deadline misses: [('T2', 7)]
EDF 1122221122221121122211222211221122. deadline misses: none
```

Each character is one time unit (`1` means T1 runs, `.` idle). Look at the first seven units of RM: `1122211`. T1 (period 5) always pre-empts T2, so by time 7, T2 has run for only 3 of its 4 units and misses its first deadline. EDF fits the same tasks over the whole 35-unit hyperperiod with one idle unit (the final `.`). The characters after the first RM miss are not meaningful, because the simulator simply drops the unfinished job.

**Priority inversion.** Strict priorities plus locks create a trap. Low-priority task L takes a lock. High-priority task H wakes and needs the lock, so H blocks. Now a medium-priority task M, unrelated to the lock, becomes ready and pre-empts L. L cannot finish and release the lock, so H waits for as long as M wants to run: a **priority inversion**, because M effectively outranks H. Here is a deterministic simulation with and without **priority inheritance**, where L temporarily runs at H's priority while it holds a lock that H wants:

```python
# One CPU, strict priority scheduling. L (low) takes a lock at t=0 and needs 4 units inside it.
# H (high) arrives at t=2 and needs the lock. M (medium) arrives at t=3 and needs 6 units of CPU, no lock.
def run(inherit):
    arrive = {"L": 0, "H": 2, "M": 3}
    prio = {"L": 1, "M": 2, "H": 3}
    work = {"L": 4, "M": 6, "H": 2}          # H: 2 units of work after it gets the lock
    lock_holder, line, done = None, [], {}
    for t in range(20):
        ready = [x for x in work if arrive[x] <= t and work[x] > 0]
        if "L" in ready and lock_holder is None: lock_holder = "L"
        eff = dict(prio)
        blocked = "H" in ready and lock_holder == "L"
        if blocked:
            ready.remove("H")
            if inherit: eff["L"] = prio["H"]
        if not ready: break
        x = max(ready, key=lambda z: eff[z])
        work[x] -= 1; line.append(x)
        if x == "L" and work["L"] == 0: lock_holder = None
        if work[x] == 0: done[x] = t + 1
    return "".join(line), done
for inherit in (False, True):
    line, done = run(inherit)
    print(("with" if inherit else "without"), "priority inheritance:", line, "| H finishes at t =", done["H"])
```

```text
without priority inheritance: LLLMMMMMMLHH | H finishes at t = 12
with priority inheritance: LLLLHHMMMMMM | H finishes at t = 6
```

[[fig:sched_inversion]]

**Mars Pathfinder.** The lander reached Mars on 4 July 1997 and began to reset itself repeatedly. The write-up by Mike Jones, based on the talk by the software lead, explains the cause: a low-priority meteorological task held a mutex used by a high-priority bus-management task, and a medium-priority task kept the low one from running, so a watchdog timer noticed that the bus task had not run and reset the system. The real-time operating system (VxWorks) mutex had an option for priority inheritance that was switched off, and engineers turned it on by a patch uploaded to the spacecraft. The lesson generalises: *a lock shared between priorities needs inheritance or a ceiling, and a watchdog turns a silent hang into a loud reset.*

> **Pitfall:** Priority inversion needs three priorities and a lock. With only two priorities the low task simply finishes its critical section and the inversion is bounded. With the medium task it is not bounded, because M's run time is unrelated to the lock.

::: deeper
**Two ways to fix inversion.** *Priority inheritance*: when H blocks on a lock held by L, L is boosted to H's priority until it releases the lock (the simulation above). *Priority ceiling*: each lock has a ceiling equal to the highest priority of any task that may take it, and a task holding the lock runs at the ceiling. POSIX exposes both as mutex protocols: `PTHREAD_PRIO_INHERIT` and `PTHREAD_PRIO_PROTECT`, set with `pthread_mutexattr_setprotocol`. On the Mac used for this guide both calls return success; on Linux, `PTHREAD_PRIO_INHERIT` mutexes are implemented on top of priority-inheriting futexes, and glibc's default mutex does *not* inherit, so you must ask for it. Whether the scheduler on a given OS actually honours the attribute is an OS detail; test before you rely on it.

**Linux real-time classes.** `SCHED_FIFO` (fixed priority 1 to 99, runs until it blocks or is pre-empted by a higher priority), `SCHED_RR` (the same plus round robin among equals) and `SCHED_DEADLINE` (EDF with a *constant bandwidth server*: you declare runtime, deadline and period, and the kernel refuses tasks it cannot guarantee). The next group covers them in detail. Mainline Linux is not a hard real-time OS by default; the `PREEMPT_RT` configuration, merged into mainline in 6.12, makes almost all kernel code pre-emptible and is what audio and robotics users run.

**Other hazards.** A real-time task that spins in a busy loop starves everything below it, including the shell you would use to kill it. Linux therefore limits real-time CPU use to 950,000 of every 1,000,000 microseconds by default (`/proc/sys/kernel/sched_rt_runtime_us` and `sched_rt_period_us`, read on the test machine), so at least 5% is left for normal tasks. Another hazard is **unbounded blocking** outside locks: page faults, disk I/O, memory allocation and garbage collection all add unpredictable delays, which is why hard real-time code avoids them (for example by locking memory with `mlockall`).

**Why the bound is below 1 for RM.** A fixed-priority scheme can waste slack: a low-priority task may miss even though the CPU is idle at other moments, because the higher-priority tasks' bursts line up badly. EDF re-ranks at every decision so it can use every unit.

> **Interview:** "Explain priority inversion and how you would fix it." A low-priority task holds a lock needed by a high-priority task, and a medium-priority task pre-empts the low one, so the high-priority task waits for the medium one. Fixes: priority inheritance (the lock holder temporarily takes the waiter's priority), priority ceiling, or avoid sharing locks across priority levels. Mars Pathfinder reset repeatedly because of exactly this, and was fixed by enabling inheritance on the mutex.

> **Interview:** "RM versus EDF?" RM uses fixed priorities from the period (shorter period, higher priority) and is simple and predictable, with a utilisation guarantee of about 69% to 83% depending on the task count. EDF uses the nearest absolute deadline, is optimal on one CPU and can reach 100% utilisation, but degrades less gracefully under overload.
:::

::: check
?? Three periodic tasks have utilisations 0.2, 0.25 and 0.3. Is the set guaranteed schedulable under RM?
Total utilisation is 0.75. The RM bound for three tasks is `3 * (2^(1/3) - 1) = 0.780`. Since 0.75 is below it, yes, guaranteed.

?? What three ingredients are needed for a priority inversion?
A low-priority task holding a lock, a high-priority task waiting for that lock, and a medium-priority task that keeps the low-priority task from running.

?? Why does the Linux kernel reserve 5% of CPU from real-time tasks by default?
So that a runaway real-time task cannot lock up the machine: normal tasks (including the shell an administrator would use) still get some CPU. The limit is `sched_rt_runtime_us` over `sched_rt_period_us`, 950000 of 1000000 by default.
:::

::: resources
- Article: [What really happened on Mars Rover Pathfinder](https://www.cs.cornell.edu/courses/cs614/1999sp/papers/pathfinder.html) · the classic account of the bug and the fix
- Article: [Mike Jones' account of the Pathfinder priority inversion](https://www.cs.cmu.edu/~rajkumar/mars.html) · the original message that started the story, with the talk's explanation
- Video: [Priority Inversion on Mars (YouTube)](https://www.youtube.com/watch?v=lyx7kARrGeM) · a short video on the inversion and inheritance
- Video: [Rate Monotonic Scheduling (YouTube)](https://www.youtube.com/watch?v=xgW8VhEOpFg) · a worked example of the utilisation test
- Article: [Rate-monotonic scheduling on Wikipedia](https://en.wikipedia.org/wiki/Rate-monotonic_scheduling) · the Liu and Layland bound and the proof idea
- Article: [Earliest deadline first scheduling on Wikipedia](https://en.wikipedia.org/wiki/Earliest_deadline_first_scheduling) · optimality on one CPU and the utilisation test
- Docs: [SCHED_DEADLINE in the kernel documentation](https://docs.kernel.org/scheduler/sched-deadline.html) · runtime, deadline and period in Linux
:::

## Schedulers in real systems

Real schedulers must do what the textbook ones ignore: run on many CPUs at once, handle tasks that come and go at a huge rate, stay cheap (the scheduler itself runs thousands of times a second), and let administrators express intent with a few knobs (`nice`, policies, cgroups). This group starts with the Linux scheduler and its policies, then follows a task across CPUs, then looks at the control group limits that matter most for containers, compares Windows and macOS, and ends with how to measure all of it.

Versions matter here. Checked on kernel.org on 1 January 2027: mainline was 7.4 (released 20 December 2026), the latest stable line 7.3, and the long-term (LTS) lines included 6.18, 6.12, 6.6 and 6.1. The scheduler described below (EEVDF) is the one in all of those. The test machine for the examples runs Ubuntu 24.04 with kernel 6.8.

[[fig:sched_multicore]]

### The Linux scheduler: CFS, EEVDF, nice values and policies

::: plain
Picture several people sharing one bicycle, and a referee who keeps a stopwatch for each person. The rule is simple: whoever has ridden the *least* so far gets the bike next, and each rides for a short turn. Nobody is ignored and nobody needs a priority. Now give a heavier weight to one person ("nice to others" is the opposite): their stopwatch ticks more slowly, so they end up riding more. That is the Linux scheduler for ordinary tasks. Separately, a few special riders with a "real-time" badge always go first.
:::

**Scheduling classes.** Linux has several **scheduling classes** checked in a fixed order. The highest class that has a runnable task wins:

| Order | Class | Policies | Used for |
|---|---|---|---|
| 1 | Deadline | `SCHED_DEADLINE` | Tasks with a declared runtime, deadline and period |
| 2 | Real-time | `SCHED_FIFO`, `SCHED_RR` | Fixed priorities 1 to 99 |
| 3 | Fair | `SCHED_OTHER` (also called `SCHED_NORMAL`), `SCHED_BATCH`, `SCHED_IDLE` | Everything ordinary: your shell, Spark, Postgres |
| 4 | Idle | (internal) | The per-CPU idle task |

Every normal task in the fair class belongs to `SCHED_OTHER` unless you say otherwise. `SCHED_BATCH` tells the scheduler the task is a non-interactive CPU job (it will not be favoured on wake-up), and `SCHED_IDLE` runs only when nothing else wants the CPU. Ask the kernel what each policy allows on the test machine:

```bash
chrt -m
```

```text
SCHED_OTHER min/max priority	: 0/0
SCHED_FIFO min/max priority	: 1/99
SCHED_RR min/max priority	: 1/99
SCHED_BATCH min/max priority	: 0/0
SCHED_IDLE min/max priority	: 0/0
SCHED_DEADLINE min/max priority	: 0/0
```

Fair-class policies have a single priority level (0); the order inside that class comes from weights, not from a priority number. Real-time policies have 99 levels, and any real-time task beats every normal task.

**From CFS to EEVDF.** Since 2.6.23 (2007) the fair class was the **Completely Fair Scheduler (CFS)**. Its idea: track for each task its **virtual runtime** (`vruntime`), the CPU time it has used, scaled by its weight. Keep runnable tasks in a red-black tree ordered by `vruntime` and always run the leftmost, the task that has had the least. When a task runs for `delta` nanoseconds, its `vruntime` grows by `delta * 1024 / weight`, so a heavy task's clock runs slowly and it gets picked more often. A task that was asleep comes back with a small `vruntime` compared with busy tasks, so it runs soon: that is how interactive tasks are favoured now, with no queues and no guessing.

Since kernel 6.6 the fair class uses **EEVDF** (Earliest Eligible Virtual Deadline First), a 1995 algorithm brought to Linux by Peter Zijlstra. The kernel documentation describes it like this: each task has a **lag**, positive when it is owed CPU time and negative when it has had more than its share. Only tasks with lag at or above zero are **eligible**. Each eligible task has a **virtual deadline** derived from its time slice and weight; the scheduler runs the eligible task with the earliest deadline. The improvement over CFS is in *latency*: a task that asks for a short slice gets an earlier deadline and so runs sooner, without getting more CPU in total. The kernel docs note that a sleeping task keeps its lag for a while, so a task cannot wipe out a debt by sleeping briefly. The test machine shows the per-task slice for `systemd`:

```text
se.slice                                     :              2100000
```

That is 2.1 ms (in nanoseconds). The default slice is a kernel tunable that scales with the number of CPUs, and recent kernels let a task request a different slice through `sched_setattr`. Do not memorise numbers: they change between versions.

**What `nice` changes.** A nice value runs from -20 (greedy) to 19 (polite), default 0. Each step is about a 10% change in CPU share between competing tasks because the weights are a table that grows by a factor of about 1.25 per step. Some entries (`sched_prio_to_weight` in the kernel source): nice -20 is 88761, -10 is 9548, 0 is 1024, 5 is 335, 10 is 110, 19 is 15. Two always-runnable tasks on one CPU with nice 0 and nice 10 should therefore split the CPU in the ratio 1024 : 110, about 90% and 10%. Here it is on the test machine: two busy Python loops pinned to CPU 0 (so they must share it), started together for 6 seconds, measured after 5:

```bash
taskset -c 0 nice -n 0  python3 spin.py &  A=$!
taskset -c 0 nice -n 10 python3 spin.py &  B=$!
sleep 5
for p in $A $B; do
  echo "pid $p nice $(ps -o ni= -p $p) cpu_ns $(cut -d' ' -f1 /proc/$p/schedstat) weight $(awk '/se.load.weight/{print $3}' /proc/$p/sched)"
done
```

```text
pid 8604 nice   0 cpu_ns 4518538884 weight 1048576
pid 8605 nice  10 cpu_ns 488909677 weight 112640
```

The nice-0 task had 4.52 s and the nice-10 task 0.49 s of the 5 s: 90.2% against 9.8%, matching 1024/1134 = 90.3%. (The kernel stores weights multiplied by 1024, hence 1048576 and 112640.) `spin.py` is just `while time.time() < end: pass`.

> **Pitfall:** `nice` only matters when CPUs are contended. If there is a free core, a nice 19 task gets a full core like everyone else. It is also a *relative* weight, not a hard limit: for a hard limit use cgroups (two topics ahead).

**Real-time policies in practice.** `SCHED_FIFO` runs a task until it blocks, yields or is pre-empted by a higher priority; `SCHED_RR` adds a round-robin slice among tasks of equal priority (`/proc/sys/kernel/sched_rr_timeslice_ms`, 100 on the test machine). Setting them needs privilege. As an ordinary user, the attempt fails, which is the correct and safe behaviour:

```bash
chrt -f 10 true; echo "exit=$?"
```

```text
chrt: failed to set pid 0's policy: Operation not permitted
exit=1
```

Policies that are safe for anyone can be set freely (you can only make your tasks *less* important):

```bash
chrt -b 0 sh -c 'chrt -p $$'
chrt -i 0 sh -c 'chrt -p $$'
```

```text
pid 9020's current scheduling policy: SCHED_BATCH
pid 9020's current scheduling priority: 0
pid 9022's current scheduling policy: SCHED_IDLE
pid 9022's current scheduling priority: 0
```

An unprivileged user also cannot lower their nice value below 0 (unless `RLIMIT_NICE` allows it): the test user's limit was 0 for both `ulimit -e` (nice) and `ulimit -r` (real-time priority).

::: deeper
**Autogroup.** On desktop kernels the scheduler groups tasks by session, so a `make -j64` in one terminal does not drown out the browser. The test machine has `/proc/sys/kernel/sched_autogroup_enabled` set to 1. The grouping uses the same mechanism as cgroups: the share is per group first and per task inside the group. It is one reason `nice` sometimes seems to have no effect across terminals.

**Deadline scheduling.** `SCHED_DEADLINE` takes three numbers through `sched_setattr`: runtime (CPU time needed), deadline and period. The kernel performs **admission control**: if the declared tasks cannot all be guaranteed, the call fails. Inside it uses EDF with a bandwidth server so that a misbehaving task cannot steal the others' time. It needs privilege and is rare outside audio, robotics and research.

**sched_ext.** Since kernel 6.12 the kernel can load a scheduler written as a BPF program (`sched_ext`), which lets teams experiment with a custom policy without rebuilding the kernel. It is niche but shows where Linux is going.

**The wake-up path and pre-emption.** When a task wakes, the scheduler chooses a CPU (preferably the one it last ran on or one that shares cache), puts the task in that CPU's runqueue and checks whether it should pre-empt the current task. With EEVDF the check compares virtual deadlines: a woken task with an earlier deadline pre-empts. A task that is pre-empted appears as an *involuntary* context switch in `/proc/PID/sched`.

**Why vruntime uses a minimum.** A task that sleeps for an hour would come back with a tiny `vruntime` and monopolise the CPU. The kernel therefore places a waking task relative to the queue's minimum, with limited credit. EEVDF handles the same problem with lag that decays while a task sleeps.

**Tick and tickless.** The timer interrupt that drives slice accounting used to fire at a fixed rate (`HZ`, commonly 250 or 1000). Modern kernels are dynamic-tick: an idle CPU stops its timer to save power. You can see `CONFIG_HZ` values in `/boot/config-*` on most distributions.

> **Interview:** "How does the Linux scheduler decide what runs next?" Real-time and deadline tasks go first. Among ordinary tasks, it is a fair-share scheduler: each task has a virtual runtime scaled by its weight (from `nice`), and the scheduler picks the one that is owed the most CPU. Since kernel 6.6 this is EEVDF, which picks the eligible task with the earliest virtual deadline, so tasks with short slices get low latency. Each CPU does this independently on its own run queue.

> **Interview:** "What does `nice` do, and what does it not do?" It sets a relative weight: each step changes the CPU share by about 10% when tasks compete (nice 0 against nice 10 is about 90% to 10%). It does nothing when CPUs are idle, and it is not a hard cap; use cgroup `cpu.max` for a cap.
:::

::: check
?? Two CPU-bound tasks share one CPU, with nice 0 and nice 5. About what share does the nice 5 task get?
The weights are 1024 and 335, so the nice 5 task gets 335 / 1359, about 25%.

?? Why is `SCHED_FIFO` dangerous for ordinary code?
A FIFO task at any priority beats every normal task and runs until it blocks, so a loop that never blocks can freeze the CPU. Linux requires privilege to set it and reserves a slice of CPU time for normal tasks by default.

?? What problem did EEVDF address compared with CFS?
CFS was fair over time but had no direct way to express latency needs; it relied on heuristics to favour sleepers. EEVDF gives each task a lag (fairness) and a virtual deadline based on its requested slice, so short-slice tasks run sooner without being given more CPU overall.
:::

::: resources
- Docs: [EEVDF Scheduler (kernel documentation)](https://docs.kernel.org/scheduler/sched-eevdf.html) · lag, eligibility and virtual deadlines in the kernel's own words
- Docs: [CFS Scheduler (kernel documentation)](https://docs.kernel.org/scheduler/sched-design-CFS.html) · vruntime and the red-black tree
- Article: [An EEVDF CPU scheduler for Linux (LWN)](https://lwn.net/Articles/925371/) · the 2023 article that introduced the patch series
- Docs: [sched(7)](https://man7.org/linux/man-pages/man7/sched.7.html) · the policies, priorities and the real-time throttling limit
- Docs: [chrt(1)](https://man7.org/linux/man-pages/man1/chrt.1.html) · set and read scheduling policies from the shell
- Video: [Michal Koutny: EEVDF is the new (sched_)normal](https://www.youtube.com/watch?v=5jIbEzTdTks) · a conference talk on what EEVDF changed for users
- Video: [The Linux CPU Scheduler: From CFS to EEVDF in Linux 6.6+](https://www.youtube.com/watch?v=VXkN_2l6T8I) · a walkthrough of both algorithms
:::

### Multicore scheduling: load balancing, CPU affinity and NUMA

::: plain
A supermarket with four checkouts. If every customer joined one shared queue, the cashiers would keep bumping into each other at the head of that queue. So each checkout has its own queue, and a manager occasionally sends a customer from a long queue to a short one. Moving a customer is not free: their trolley has to be wheeled across the shop. In a CPU the "trolley" is the data already loaded in a core's cache, and on bigger servers some memory is physically closer to some cores than others. That is **cache affinity** and **NUMA**.
:::

**One run queue per CPU.** Linux (like Windows and macOS) keeps a separate run queue for each CPU. A single global queue would need a lock that every core fights for, and every task would bounce between cores, throwing away its warm cache. With per-CPU queues the common path (pick the next task on my own queue) needs no cross-CPU communication. The price: queues can become unbalanced, with one CPU having six tasks and another none.

**Load balancing.** The kernel corrects imbalance in three ways:

- **Wake-up placement.** When a task wakes, the kernel picks a CPU for it: its previous CPU if that is idle or close, otherwise an idle CPU nearby.
- **Idle balancing.** A CPU that runs out of work immediately tries to pull a task from a busier CPU.
- **Periodic balancing.** On a timer (every few milliseconds, slower at higher levels) the CPUs compare their load and move tasks.

Moves follow the hardware layout, described to the scheduler as **scheduling domains**: hyper-threads that share a core, cores that share a last-level cache, whole sockets or NUMA nodes. Balancing inside a close domain happens often and freely; across a far domain it happens rarely, because a migrated task loses its cache contents. The kernel counts migrations per task (`se.nr_migrations` was 304 for `systemd` in the earlier `/proc` listing).

**CPU affinity.** Each task has an **affinity mask**, the set of CPUs it may run on. By default it is all of them. You can change it from the shell with `taskset`, and from a program with `sched_setaffinity` (Linux-specific). On the test machine:

```bash
taskset -p 1                              # the affinity of pid 1
taskset -c 2 sh -c 'taskset -p $$; taskset -cp $$'
```

```text
pid 1's current affinity mask: f
pid 9024's current affinity mask: 4
pid 9024's current affinity list: 2
```

`f` is the bit mask 1111: CPUs 0 to 3. `4` is 0100: CPU 2 only. Python exposes the same call as `os.sched_setaffinity`, which exists on Linux but not on macOS; this was run on the Linux VM:

```python
import os
print("allowed:", sorted(os.sched_getaffinity(0)))
os.sched_setaffinity(0, {1, 2})
print("after setaffinity({1, 2}):", sorted(os.sched_getaffinity(0)))
```

```text
allowed: [0, 1, 2, 3]
after setaffinity({1, 2}): [1, 2]
```

Why pin at all? To keep a hot task on one core's warm cache, to isolate a latency-critical thread from noisy ones (often with `isolcpus` or a cpuset cgroup reserving cores for it), or to keep a process on the cores nearest its memory. Pinning also has a cost: a pinned task cannot use an idle core elsewhere, and with several pinned tasks you can create the imbalance you wanted to avoid. Measure before and after; do not pin as a reflex.

> **Pitfall:** Affinity is inherited by children and is a hard restriction. A `taskset -c 0` on a shell pins everything started from it. And containers may already have a cpuset, so `nproc` in a container can print less than the host's CPU count.

**NUMA.** On a multi-socket server (and some big single-socket chips), memory is attached to a particular node. A CPU reads its own node's memory quickly and another node's memory more slowly, across an interconnect. This is **Non-Uniform Memory Access**. Linux's default is to allocate memory on the node where the task is running, and the scheduler tries to keep the task near its memory, and can migrate pages. The tools:

```bash
numactl --hardware                      # nodes, their CPUs, memory sizes, distances
numactl --cpunodebind=0 --membind=0 ./server   # run on node 0 using only node 0's memory
numactl --interleave=all ./database     # spread pages over all nodes
```

`numactl` was not installed on the test machine (it is a separate package) so those commands were not run. What the test machine does show, with no extra tools, is its layout, and it is not a NUMA machine:

```bash
lscpu | grep -i numa
```

```text
NUMA node(s):                            1
NUMA node0 CPU(s):                       0-3
```

One node, four CPUs: everything is equally close. On a typical two-socket server the same command lists two nodes, each with half the CPUs. Laptops, including your Mac, are not NUMA in practice; cloud VM types with a large core count usually are.

**Why this matters for data work.** A large JVM heap spread across two NUMA nodes can suffer if the threads run on the wrong node (the JVM has a flag, `-XX:+UseNUMA`, that makes some collectors allocate node-local). Databases with big shared buffers are sometimes started with `numactl --interleave=all` so no single node's memory fills up first. A Spark executor pinned to a few cores with memory on a faraway node runs slower than the same executor left alone, and you would see it as higher CPU time for the same work.

::: deeper
**Hyper-threading.** Two hardware threads on one core share its execution units. Two busy logical CPUs on the same core each get less than a lone thread would, but usually more than half of it; the exact figure depends on the workload, so measure. The scheduler prefers to place tasks on separate physical cores first and uses the SMT sibling only after. Latency-sensitive services sometimes disable SMT or keep the sibling idle. Security-conscious cloud setups sometimes do so because SMT siblings share caches.

**Hybrid CPUs.** Apple silicon and recent Intel chips mix performance and efficiency cores. The Mac used for this guide reports it directly: `sysctl hw.perflevel0.name hw.perflevel0.logicalcpu hw.perflevel1.name hw.perflevel1.logicalcpu` printed `Performance` with 4 logical CPUs and `Efficiency` with 4. macOS does not let you pin a thread to a core; you hint through QoS classes (see the comparison topic), and the kernel decides which kind of core runs it.

**Balancing is a heuristic.** The balancer uses load estimates (how much of the time a task is runnable, smoothed over tens of milliseconds), so it can lag behind sudden bursts. Short-lived tasks may finish before the balancer ever moves them. That is why a Spark job with thousands of tiny tasks tends to spread well, while four big CPU hogs may briefly stack on two cores.

**Automatic NUMA balancing.** Linux can unmap pages briefly and watch which node faults on them (`/proc/PID/sched` has `numa_*` fields, visible in the earlier listing as `numa_pages_migrated` and `numa_preferred_nid`), then migrate the task or the pages toward each other. It is on by default on NUMA machines and helps many workloads but costs page faults; some latency-critical databases turn it off and manage placement by hand.

**cpuset cgroups.** Instead of setting affinity per task, a cpuset cgroup restricts a *group* of tasks to CPUs and memory nodes. Docker's `--cpuset-cpus` uses it. Kubernetes' static CPU manager policy gives certain pods exclusive cores this way.

**Processes versus threads.** Affinity is per thread on Linux (`sched_setaffinity` takes a thread id). `taskset -p` on a process id changes only the main thread unless you pass `-a`.

> **Interview:** "Why does each CPU have its own run queue?" A single shared queue needs a global lock that becomes a bottleneck and moves tasks between cores, destroying cache locality. Per-CPU queues make the common case lock-free and cache-friendly, and a load balancer corrects imbalance by migrating tasks, more readily between close CPUs than distant ones.

> **Interview:** "What is NUMA, and how can it hurt a program?" In NUMA each CPU socket has local memory; access to another socket's memory is slower. If a thread runs on one node but its data lives on another, every memory access pays the remote penalty and bandwidth over the interconnect is shared. Remedies: allocate memory where the thread runs (first-touch, `numactl --membind`), pin threads, interleave memory for data shared by many threads, or enable NUMA-aware runtime options.
:::

::: check
?? What does `taskset -c 0,1 command` do?
It starts `command` with its affinity restricted to CPUs 0 and 1. The scheduler will only run it on those CPUs (and so will its children).

?? Why might pinning a process to one CPU make it slower?
It can no longer move to an idle CPU when its own CPU is busy, and other tasks pinned to the same CPU compete with it. Pinning helps cache locality only when the CPU stays uncontended.

?? What does `lscpu` show that tells you whether a machine is NUMA?
The "NUMA node(s)" line. One node means uniform memory; two or more means the CPUs are grouped and memory access cost depends on the node.
:::

::: resources
- Docs: [Scheduler domains (kernel documentation)](https://docs.kernel.org/scheduler/sched-domains.html) · how the kernel models cores, caches and nodes for balancing
- Docs: [taskset(1)](https://man7.org/linux/man-pages/man1/taskset.1.html) · set and read CPU affinity
- Docs: [numa(7)](https://man7.org/linux/man-pages/man7/numa.7.html) · NUMA overview, policies and the tools around them
- Docs: [numactl(8)](https://man7.org/linux/man-pages/man8/numactl.8.html) · bind, interleave and inspect nodes
- Book: [OSTEP chapter 10: Multiprocessor Scheduling (Advanced)](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched-multi.pdf) · single versus multiple queues, affinity and balancing
- Video: [NUMA Architecture: Non Uniform Memory Access (YouTube)](https://www.youtube.com/watch?v=gCOEunP5kjs) · an introduction to nodes and CPU affinity
- Article: [Linux Performance (Brendan Gregg)](https://www.brendangregg.com/linuxperf.html) · tools and diagrams for CPU, scheduler and NUMA analysis
:::

### Control groups and CPU limits: shares, quotas and throttling

::: plain
A shared office kitchen has one oven. **Shares** are like a rota that only matters when people queue: if three teams want the oven, the one with more shares gets it for longer, but if only one team is cooking it can use the oven all day. A **quota** is a hard cap: "your team may use the oven for 50 minutes in every 100-minute window", and once the 50 minutes are gone you must wait for the next window even if the oven is sitting empty. **Throttling** is that waiting. Containers are nearly always given quotas, which is why a container can be slow while the machine is idle.
:::

**Control groups (cgroups)** are the kernel feature that groups tasks and applies limits and accounting to the group. Docker, Kubernetes and systemd all use them. Current distributions use **cgroup v2**: one hierarchy, with files such as `cpu.weight`, `cpu.max`, `cpu.stat` in each group's directory under `/sys/fs/cgroup`. (The details of containers are in a later section; only the CPU controller matters here.)

**The two CPU knobs.**

| File | Meaning | When it bites |
|---|---|---|
| `cpu.weight` | Relative share, 1 to 10000, default 100 | Only when CPUs are contended; proportional, like `nice` for groups |
| `cpu.max` | `quota period` in microseconds, e.g. `50000 100000`, or `max 100000` for no limit | Always; a hard cap of `quota/period` CPUs |

Both are enforced by the same fair scheduler: weight by scaling vruntime and deadlines per group, quota by **CFS bandwidth control**. The mechanics of bandwidth control: the group gets `quota` microseconds of CPU in every `period`. The kernel hands that budget out to CPUs in small slices (5 ms by default, `/proc/sys/kernel/sched_cfs_bandwidth_slice_us`, which reads 5000 on the test machine). When the budget for the current period is spent, every task in the group is **throttled** until the next period starts.

**See it happen.** Run a container limited to half a CPU and keep it busy for 3 seconds with a shell loop (the image is the `kindest/node` image used across this course; `--cpus=0.5` sets `cpu.max`):

```bash
docker run --rm --cpus=0.5 --entrypoint sh kindest/node -c '
  cat /sys/fs/cgroup/cpu.max
  timeout 3 sh -c "while :; do :; done"
  grep -E "usage_usec|nr_periods|nr_throttled|throttled_usec" /sys/fs/cgroup/cpu.stat'
```

What a real run printed for the limit and the counters (the first command printed `50000 100000`; the loop ran 3 seconds):

```text
usage_usec 1523679
nr_periods 31
nr_throttled 30
throttled_usec 1491402
```

Read it: in 3 seconds of wall clock the loop used 1.52 s of CPU, which is half a CPU as configured. Of the 31 accounting periods (100 ms each), **30 were throttled**, and the group's tasks spent 1.49 s in total waiting for a refill. The loop wanted a full CPU; it got half. Without a limit, `cpu.max` shows `max 100000`, and the weight maps from Docker's old `--cpu-shares`: on the test machine `--cpu-shares=512` gave `cpu.weight` 59 while the default is 100.

> **Tip:** Compare `nr_throttled` with `nr_periods`. If a large fraction of periods is throttled, the group is hitting its cap regularly, and that is what slows it down. `throttled_usec` says how much time was lost.

**The surprise for multi-threaded programs.** The quota counts CPU time *summed over all threads*. A container limited to 1 CPU (`100000 100000`) that runs 8 threads at once can burn its whole 100 ms budget in about 12.5 ms of wall-clock time, then sit frozen for the remaining 87.5 ms of the period. The average CPU use looks like 100% of one CPU, which is not alarming, but every request that arrives during the frozen 87.5 ms is delayed. This is the classic cause of "our p99 latency is bad but CPU usage is low" in Kubernetes. Remedies: raise or remove the limit and use requests (weight) for fairness, use fewer threads, or size thread pools from the container limit.

**How Kubernetes uses it.** A pod's CPU **request** becomes a `cpu.weight` (a share when the node is busy and a scheduling guarantee). A CPU **limit** becomes `cpu.max` (a hard cap, therefore throttling). The trade-off is a live debate: limits protect neighbours but cause throttling; some teams set requests and no limits for latency-sensitive services.

::: deeper
**Software that sizes itself from the CPU count.** A program calling `nproc` or `os.cpu_count()` sees the host's CPUs, not the quota, unless the runtime is container-aware. The JVM (since JDK 10) reads the cgroup limits and sizes its GC and common pool from them; Go versions before 1.25 did not take the quota into account for `GOMAXPROCS`, so a Go service with a 2 CPU limit on a 64-core node could start 64 runnable threads and get throttled heavily. Spark computes executor cores from what you pass it (`spark.executor.cores`), not from the cgroup, so check that they agree with the pod's CPU limit.

**Burst.** The `cpu.max.burst` file (and `nr_bursts` in `cpu.stat`, which reads 0 on the test machine) lets a group carry some unused quota from earlier periods into a later one, softening throttling for spiky workloads. It needs a fairly recent kernel.

**Hierarchical limits.** Limits nest: a child can never exceed its parent's cap, and a child throttled by the parent's quota appears in `nr_throttled` even if its own budget is fine. Weights are compared only among *siblings*. Use `systemd-cgls` or `cat /proc/PID/cgroup` to find a process's group.

**Cpusets versus quotas.** `cpuset.cpus` restricts *which* CPUs a group may run on (affinity for the group) and leaves timing alone; `cpu.max` limits *how much* time and leaves placement alone. Exclusive cores (as in Kubernetes' static CPU manager) avoid throttling because the group can use its cores continuously.

**Real-time tasks and cgroups.** Giving real-time tasks inside a cgroup needs separate configuration because the RT throttling is distinct from CFS bandwidth control; it is a common stumbling block when moving audio or trading software into containers.

**Pressure stall information (PSI).** `cpu.pressure` in a cgroup (and `/proc/pressure/cpu` for the whole machine) reports the share of time in which some task was ready but waiting for a CPU. It is the direct measure of "this group is being starved or throttled", and it is covered in the measuring topic.

> **Interview:** "Why is my container slow when CPU usage is only 40%?" Probably CFS bandwidth throttling: the quota is consumed in a burst by many threads, then all threads are frozen until the next 100 ms period. Check `cpu.stat` for `nr_throttled` and `throttled_usec`, compare threads to the CPU limit, and consider raising the limit, lowering the thread count or using requests without limits.

> **Interview:** "Difference between `cpu.weight` and `cpu.max`?" Weight is a proportional share that only matters when CPUs are contended and never wastes idle CPU. Max is a hard cap per period that applies even when the machine is idle. Kubernetes maps requests to weight and limits to max.
:::

::: check
?? A container has `cpu.max` of `200000 100000`. What does that mean?
The group may use 200 ms of CPU time per 100 ms period in total, that is two CPUs' worth, summed over its threads.

?? A service with a 1 CPU limit has 16 worker threads, all busy. Roughly how long is it runnable before it is throttled in each period?
About 100 ms / 16 = 6.25 ms of wall-clock time, then it is frozen for the rest of the 100 ms period.

?? You set `--cpu-shares` on two containers on an otherwise idle host. Does the lower one get less CPU?
No. Shares (weight) only matter under contention; if only one container is busy it can use all the CPUs. Use `--cpus` (quota) for a cap.
:::

::: resources
- Docs: [Control Group v2, CPU controller (kernel documentation)](https://docs.kernel.org/admin-guide/cgroup-v2.html) · `cpu.weight`, `cpu.max`, `cpu.stat` and `cpu.pressure`
- Docs: [CFS Bandwidth Control (kernel documentation)](https://docs.kernel.org/scheduler/sched-bwc.html) · quota, period, slices and throttling statistics
- Docs: [Assign CPU resources to containers and pods (Kubernetes)](https://kubernetes.io/docs/tasks/configure-pod-container/assign-cpu-resource/) · requests, limits and what they mean
- Video: [Linux CPU Limits Explained: cpu.weight vs cpu.max, Quota, Period and Throttling (YouTube)](https://www.youtube.com/watch?v=xyhWqhB14xU) · a demo of the two knobs
- Video: [CPU Throttling Explained: How Linux CPU Limits Really Work (YouTube)](https://www.youtube.com/watch?v=YO8cAWuYNaQ) · why throttling appears at low average usage
- Article: [Pressure Stall Information (kernel documentation)](https://docs.kernel.org/accounting/psi.html) · how to measure CPU starvation per group
- Docs: [Docker: limit a container's resources](https://docs.docker.com/engine/containers/resource_constraints/) · `--cpus`, `--cpu-shares` and `--cpuset-cpus`
:::

### Windows and macOS schedulers compared with Linux

::: plain
Three cities, three traffic systems. Linux gives every driver a fairness stopwatch. Windows uses a ladder of lanes: the higher the lane, the sooner you go, and the city briefly lifts your car up a lane when something good happens to it, such as the window you are typing into coming to the front. macOS uses a ladder too, but the driver tells the city what the trip is for (an ambulance, a delivery, a leisurely drive) and the city decides which road and how fast, with the laptop battery in mind.
:::

**The common ground.** All three are pre-emptive, with a run queue per CPU and priorities, a time slice for tasks of equal priority, and balancing across CPUs. The differences are how importance is expressed and how interactivity is favoured.

| Aspect | Linux | Windows | macOS |
|---|---|---|---|
| Model for ordinary tasks | Fair share by weight (EEVDF) | 32 priority levels; round robin at each level | Priority bands with usage-based decay; QoS classes steer them |
| How you express importance | `nice` (-20 to 19), cgroups, policies | Process priority class plus thread priority level | QoS class per thread or queue |
| Favouring interactive tasks | Sleepers are owed CPU; short slices | Dynamic priority boosts | QoS (user-interactive first) |
| Real-time | `SCHED_FIFO`, `SCHED_RR`, `SCHED_DEADLINE` | Priorities 16 to 31 | Real-time thread policy (time-constraint) |
| Hard CPU cap | cgroup `cpu.max` | Job objects | Not exposed in the same way; `taskpolicy` sets background policy |
| Pinning | `taskset`, `sched_setaffinity` | Affinity masks, CPU sets | No pinning (only hints) |

**Windows.** The Microsoft documentation describes priorities from 0 to 31, where 0 is reserved for a system thread that zeroes free pages, 1 to 15 are "variable" (dynamic) and 16 to 31 are real-time. A thread's **base priority** comes from its process's *priority class* (idle, below normal, normal, above normal, high, real-time) combined with its thread priority level (from idle up to time-critical). The documentation's table shows, for example, that a normal thread in a normal-class process has base priority 8, and a process in the high class has 13. The system runs the highest-priority ready thread and gives threads of the same priority time slices in round robin; a higher-priority thread that becomes ready pre-empts at once.

The interactive feel comes from **priority boosts**. The documentation lists three causes: the process owning the foreground window is boosted; a window that receives input, timer or mouse messages boosts its thread; and when a blocked thread's wait finishes (disk or keyboard I/O completing), it gets a boost. The boost then *decays*: after each time slice completed, the dynamic priority falls one level until it is back at the base. Boosts apply only to base priorities 0 to 15, never to real-time threads, and can be disabled per process or thread. Compare with the MLFQ topic: this is priority feedback again, expressed as temporary bonuses. For multimedia, Windows offers the Multimedia Class Scheduler Service (MMCSS) to reserve timely CPU for audio and video threads. The exact quantum lengths differ between desktop and server editions and are configurable, so look them up for a given version rather than memorising numbers.

**macOS.** Apple's scheduler sits in the XNU kernel (a Mach-based kernel) and exposes a **Quality of Service (QoS)** model: each thread or dispatch queue has a class that says what the work is for. The five are user-interactive, user-initiated, default, utility and background. On Apple silicon, QoS is also how the system decides between **performance** and **efficiency** cores. Here is a C program (POSIX plus Apple's pthread QoS calls) to read and change the class of the current thread; save as `qos.c`, build with `clang -Wall -o qos qos.c`:

```c
#include <pthread.h>
#include <pthread/qos.h>
#include <stdio.h>

static const char *name(qos_class_t c) {
    switch (c) {
    case QOS_CLASS_USER_INTERACTIVE: return "user-interactive";
    case QOS_CLASS_USER_INITIATED:   return "user-initiated";
    case QOS_CLASS_DEFAULT:          return "default";
    case QOS_CLASS_UTILITY:          return "utility";
    case QOS_CLASS_BACKGROUND:       return "background";
    default:                         return "unspecified";
    }
}

static void show(const char *when) {
    qos_class_t c; int rel;
    pthread_get_qos_class_np(pthread_self(), &c, &rel);
    printf("%-22s %s (relative priority %d)\n", when, name(c), rel);
}

int main(void) {
    show("at start:");
    pthread_set_qos_class_self_np(QOS_CLASS_BACKGROUND, 0);
    show("after set background:");
    pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
    show("after set interactive:");
    return 0;
}
```

```text
at start:              user-interactive (relative priority 0)
after set background:  background (relative priority 0)
after set interactive: user-interactive (relative priority 0)
```

The main thread of a command-line tool starts as user-interactive. Does the class matter? A loop that counts for one second at each class, on the M-series Mac used for this guide, completed about 1.1 billion iterations at user-interactive and about 0.17 billion at background (two runs gave 1.16 / 0.19 and 1.07 / 0.16). The background class ran several times slower: it is pushed to efficiency cores and lower clock speed. The same loop code, a different label. The shell tool `taskpolicy -b command` launches a command at background policy.

> **Pitfall:** Benchmarks on a Mac can vary a lot because the QoS of the thread (and whether the machine is on battery or in low-power mode) changes which cores it gets. Run long benchmarks from a terminal at the default class and keep the laptop on power.

**Where Linux differs for a data engineer.** There is no `nice`-style fair share for the *process* on Windows: the priority class is a coarse ladder; caps come from job objects. On macOS there is no per-CPU pinning and no cgroups, which is why the Docker Desktop VM (Linux) is where CPU limits and pinning experiments happen. If a benchmark behaves differently on your Mac than on a Linux server, remember that the schedulers do not share a model.

::: deeper
**Windows quanta and servers.** Windows desktop editions favour short time slices for responsiveness and server editions default to longer ones for throughput (a registry value, `Win32PrioritySeparation`, controls the mix of short or long quanta and the foreground boost). The page cited in the resources gives the priority tables; the internals book gives the quantum numbers.

**Starvation handling.** All three guard against priority starvation. Windows has a background mechanism that lifts threads that have been ready for a long time without running, which is aging in disguise. Linux's fair class cannot starve by design (every task's `vruntime` eventually becomes smallest), but real-time tasks can starve it, so the kernel throttles them.

**Windows and priority inversion.** The Microsoft page advises blocking a high-priority thread with a wait function rather than spinning in a loop, because the low-priority thread it waits for may never get the CPU.

**macOS and timers.** macOS coalesces timers to save energy, which delays non-urgent wake-ups slightly; QoS tells it which timers can wait. An idle Mac that is not scheduling your background work promptly may simply be saving power.

**Linux on Apple silicon.** The Linux VM on your Mac sees virtual CPUs, and the hypervisor schedules them onto real cores; the guest cannot tell whether a virtual CPU is on a performance or efficiency core. This is a reason for noisy timing in local VMs.

> **Interview:** "How does Windows keep the foreground application responsive?" It combines priority classes with dynamic priority boosts: the foreground process's threads get a boost, threads whose wait completes (keyboard, disk) get a boost, and the boost decays one level per time slice until the thread returns to its base priority. Real-time priorities (16 to 31) are not boosted.

> **Interview:** "What is a QoS class on macOS?" A label on a thread or dispatch queue that states how important the work is to the user (user-interactive, user-initiated, default, utility, background). The kernel uses it for priority and, on Apple silicon, to choose between performance and efficiency cores and to throttle background work for energy.
:::

::: check
?? Which Windows thread priorities never receive boosts?
Base priorities 16 to 31, the real-time range. Only base priorities 0 to 15 are boosted.

?? On macOS, how can you mark a long ETL task as low priority so the laptop stays responsive?
Run it with `taskpolicy -b` (background policy), or in code set the thread or dispatch queue to the background QoS class. It will run on efficiency cores at lower priority.

?? Why can you not reproduce a `taskset` pinning experiment on macOS?
macOS does not offer hard CPU affinity to user programs; it only takes hints. Run the experiment in a Linux VM or container host.
:::

::: resources
- Docs: [Scheduling priorities (Microsoft Learn)](https://learn.microsoft.com/en-us/windows/win32/procthread/scheduling-priorities) · priority classes, levels and the base priority table
- Docs: [Priority boosts (Microsoft Learn)](https://learn.microsoft.com/en-us/windows/win32/procthread/priority-boosts) · foreground, input and wait-completion boosts
- Docs: [Multimedia Class Scheduler Service (Microsoft Learn)](https://learn.microsoft.com/en-us/windows/win32/procthread/multimedia-class-scheduler-service) · how Windows keeps media threads on time
- Docs: [Prioritize work at the task level (Apple)](https://developer.apple.com/library/archive/documentation/Performance/Conceptual/power_efficiency_guidelines_osx/PrioritizeWorkAtTheTaskLevel.html) · QoS classes and their intent
- Docs: [Tuning your code's performance for Apple silicon (Apple)](https://developer.apple.com/documentation/apple-silicon/tuning-your-code-s-performance-for-apple-silicon) · performance and efficiency cores
- Video: [Win32PrioritySeparation: What, Why and How? (YouTube)](https://www.youtube.com/watch?v=bqDMG1ZS-Yw) · the Windows quantum and foreground settings, with tests
- Book: *Windows Internals, Part 1* by Yosifovich, Ionescu, Russinovich and Solomon · the thread scheduling chapter
:::

### Measuring scheduling: run queues, load average, context switches and steal time

::: plain
A doctor does not guess: they take a pulse, a temperature and a blood pressure. For scheduling the vital signs are: how many tasks are waiting for a CPU (the **run queue**), the smoothed count of busy-or-waiting tasks over the last 1, 5 and 15 minutes (the **load average**), how often the CPU was taken from a task (**context switches**), the share of time tasks were ready but stuck waiting (**pressure**), and, in a cloud VM, how much time the hypervisor took away (**steal**). Each is a clue, none is a verdict.
:::

**Run queue length.** The most direct sign of CPU contention is the number of tasks that are ready but not running. `vmstat` shows it in the `r` column. Here is a real run: six CPU-spinning processes on the 4-CPU test machine, sampled once a second:

```bash
vmstat 1 4
```

```text
procs -----------memory---------- ---swap-- -----io---- -system-- -------cpu-------
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st gu
 7  0      0 5126812  37232 598828    0    0   215    64  244    1  0  0 99  0  0  0
 6  0      0 5123788  37232 598900    0    0     0     0 4045  809 100  0  0  0  0  0
 6  0      0 5123788  37232 598900    0    0     0     0 4097  926 100  0  0  0  0  0
10  0      0 5116984  37232 598900    0    0     0     0 4163 1081 100  0  0  0  0  0
```

The first line is the average since boot (idle, 99% `id`), so ignore it. The other lines show `r` of 6 to 10 on 4 CPUs (the extra come from the short-lived helper processes that were starting), `us` at 100 and `id` 0: the CPUs are saturated and tasks are queueing. `cs` is the context switches per second, `in` the interrupts per second, `b` the tasks blocked in uninterruptible wait (usually disk), `wa` the time waiting for I/O and `st` the **steal** column. A rule of thumb: sustained `r` well above the CPU count means contention; `r` low with `wa` high means the bottleneck is I/O, not CPU.

**Load average.** The three numbers in `uptime`, `top` or `/proc/loadavg` are exponentially smoothed averages over 1, 5 and 15 minutes of the number of tasks that are running or runnable. On **Linux** the count also includes tasks in uninterruptible sleep (usually waiting for disk or NFS), so a high load does not always mean CPU contention; Brendan Gregg's article linked below explains the history and how to tell them apart. Compare it with the number of CPUs: a load of 4 is fully busy on 4 CPUs and idle-ish on 64. On the test machine (idle at the time of reading) `/proc/loadavg` showed `0.00 0.00 0.00 1/159 5295` (load 1, 5 and 15 minutes; running/total tasks; last pid). On the Mac:

```bash
uptime
sysctl vm.loadavg
```

```text
23:01  up  3:06, 1 user, load averages: 2.69 2.62 2.88
vm.loadavg: { 2.69 2.62 2.88 }
```

On this 8-CPU Mac a load of about 2.7 is light. A useful reading order: the three numbers tell you the trend (1-minute above 15-minute means load is rising), then you look at per-CPU and per-task data to find out why.

**Context switches.** Per task, Linux splits them in `/proc/PID/sched` and `/proc/PID/status` (`voluntary_ctxt_switches`, `nonvoluntary_ctxt_switches`). Python can read the same counters with `resource.getrusage`. This real Linux run has a loop that spins for two seconds, then a loop that sleeps 200 times:

```python
import resource, time
def show(label):
    r = resource.getrusage(resource.RUSAGE_SELF)
    print(f"{label:<8} voluntary={r.ru_nvcsw} involuntary={r.ru_nivcsw}")
end = time.time() + 2
while time.time() < end:
    pass
show("spin:")
for _ in range(200):
    time.sleep(0.001)
show("+sleep:")
```

```text
spin:    voluntary=2 involuntary=3
+sleep:  voluntary=202 involuntary=3
```

Two seconds of spinning cost only 3 involuntary switches because the machine was otherwise idle: nobody wanted the CPU. The 200 sleeps added exactly 200 voluntary switches. Heavy *involuntary* counts mean competition for CPU; heavy *voluntary* counts mean lots of blocking (I/O, locks, network). (macOS does not split these counters in the same way, so do not compare a Mac run with a Linux one.)

**Pressure stall information (PSI).** Linux (4.20 and later, with PSI enabled, as on Ubuntu) gives a direct "how much are tasks stalled on CPU" signal:

```bash
cat /proc/pressure/cpu
```

```text
some avg10=1.09 avg60=0.29 avg300=0.06 total=2250369
full avg10=0.00 avg60=0.00 avg300=0.00 total=0
```

`some` is the percentage of time in which at least one task was ready but waiting; the averages cover the last 10, 60 and 300 seconds, and `total` is cumulative microseconds. It is better than load average because it measures *stalls*, not counts, and it exists per cgroup (`cpu.pressure`), so it reveals a throttled or starved container. Kubernetes node tooling and systemd's out-of-memory daemon read it.

**Steal time.** In a virtual machine, the hypervisor may run another VM on the physical core while yours has work to do. The guest sees this as **steal time**, the `st` column in `vmstat` and `top`. A persistent steal above a few percent means a noisy neighbour or an over-subscribed host, and nothing inside the VM can fix it (you resize, move or use dedicated hosts). It reads 0 on the test machine's local VM, so no real steal output is shown here. Cloud burstable instance types also expose this as exhausted credits.

**Commands that need extra tools.** These are not installed on the test machine, so they were not run, but they are the next step in a real investigation:

```bash
mpstat -P ALL 1          # per-CPU utilisation, including %steal and %soft (sysstat package)
pidstat -w -u 1          # per-task CPU and context switches per second (cswch/s, nvcswch/s)
perf sched record -- sleep 5 && perf sched latency   # how long tasks waited to run
```

Read `pidstat -w` like this: a task with high `nvcswch/s` (involuntary) is being pre-empted, so it is competing for CPU; high `cswch/s` means it blocks a lot. `perf sched latency` reports the maximum delay between a task becoming ready and actually running, the number that explains a tail latency spike.

> **Tip:** Use the USE method (Utilisation, Saturation, Errors) for each resource. For CPUs: utilisation is CPU busy percentage, **saturation** is run queue length or pressure, and errors are rare. Most people look only at utilisation; saturation is where scheduling problems appear.

::: deeper
**How load average is computed.** Every 5 seconds the kernel samples the number of runnable plus uninterruptible tasks and folds it into three exponentially damped moving averages with time constants of 1, 5 and 15 minutes. Since it samples a count, many short tasks and few long ones can give the same load but very different latency.

**Idle is not free of scheduling.** A machine can show low CPU use and high load if tasks are stuck in `D` state (waiting on storage). The reverse also happens: 100% utilisation with a load lower than the CPU count, which is fine (no queueing).

**Scheduler latency tracing.** `perf sched`, `trace-cmd` with the `sched_switch` and `sched_wakeup` tracepoints, and `bpftrace` or `runqlat` from the BCC/bpftrace tools can produce a *histogram of run-queue latency*, which is the most precise answer to "are my tasks waiting for CPU?". The histogram view (most delays under 100 microseconds, a few tail events of many milliseconds) is often more useful than any average. Those tools need root and packages that the test machine lacks, so they are named, not shown.

**`top` columns.** `%Cpu(s)` shows `us`, `sy`, `ni` (time in tasks with positive nice), `id`, `wa`, `hi` and `si` (hardware and software interrupts) and `st`. A high `si` means network or timer interrupt processing is eating CPU on some cores, which pinning tasks away from the interrupt CPU can fix.

**CPU frequency and thermal throttling.** A task that appears to have CPU but runs slowly may be on a CPU whose clock is reduced by thermal or power limits. That is invisible to the scheduler's counters; check the CPU frequency (`lscpu`, `turbostat`) when numbers do not add up, especially on laptops and in the cloud.

> **Interview:** "A server is slow and the load average is 30 on an 8-core machine. What do you check?" First whether the load is CPU or I/O: in `vmstat`, see whether `r` is high (CPU queue) or `b` and `wa` are high (blocked on disk). With high `r`, use `top` or `pidstat` to find the tasks, check `nonvoluntary` switches and cgroup throttling, and look at pressure (`/proc/pressure/cpu`). With high `b`, investigate storage. Also check `st` if it is a VM.

> **Interview:** "What is steal time?" The share of time a virtual CPU was ready to run but the hypervisor ran something else on the physical core. It shows up as `st` in `top` and `vmstat`, and it is the signature of a noisy neighbour or an over-committed host.
:::

::: check
?? `uptime` on a 4-CPU server shows load averages 9.1, 6.0, 2.5. What does that tell you?
The load is above the CPU count and rising (the 1-minute figure is above the 15-minute one), so tasks are queueing. Whether the tasks are runnable or stuck in I/O wait needs `vmstat` or pressure data.

?? Which is a better sign of CPU contention: many voluntary or many involuntary context switches?
Involuntary. They mean the kernel took the CPU from the task (slice used or higher priority ready). Voluntary switches mean the task itself blocked.

?? What does `st` greater than 0 in `vmstat` inside a cloud VM mean, and can you fix it from inside the VM?
It is steal: the hypervisor gave the physical CPU to someone else. You cannot fix it from inside; change instance size, use dedicated hosts or spread the load.
:::

::: resources
- Blog: [Linux Load Averages: Solving the Mystery (Brendan Gregg)](https://www.brendangregg.com/blog/2017-08-08/linux-load-averages.html) · why Linux counts uninterruptible tasks and how to read the number
- Article: [CPU Utilization is Wrong (Brendan Gregg)](https://www.brendangregg.com/blog/2017-05-09/cpu-utilization-is-wrong.html) · why utilisation hides stalls
- Docs: [Pressure Stall Information (kernel documentation)](https://docs.kernel.org/accounting/psi.html) · the `some` and `full` lines explained
- Docs: [vmstat(8)](https://man7.org/linux/man-pages/man8/vmstat.8.html) · every column, including `r`, `cs`, `wa` and `st`
- Article: [The USE Method (Brendan Gregg)](https://www.brendangregg.com/usemethod.html) · a checklist for utilisation, saturation and errors per resource
- Video: [Linux Performance Analysis in 60 seconds (Netflix)](https://www.youtube.com/watch?v=ZdVpKx6Wmc8) · the first commands to run on a slow Linux server
- Video: [Steal time in a Linux guest (YouTube)](https://www.youtube.com/watch?v=61qNBcj6Dd8) · what steal is and how a guest sees it
- Repo: [sysstat (mpstat, pidstat, sar)](https://github.com/sysstat/sysstat) · the source and documentation of the per-CPU and per-task tools
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Average waiting time is lowest with | SJF or SRTF (needs the burst length; starves long jobs) |
| Fix starvation in priority scheduling | Aging: raise the priority of long-waiting tasks |
| Turnaround, waiting, response | `finish - arrival`, `turnaround - burst`, `first run - arrival` |
| MLFQ core rules | Start at top, demote on a full quantum, stay if you block early, boost periodically |
| RM schedulability test | `U <= n * (2^(1/n) - 1)` (about 0.69 for many tasks); EDF: `U <= 1` |
| Fix priority inversion | Priority inheritance or ceiling (`PTHREAD_PRIO_INHERIT`) |
| Linux ordinary scheduler | EEVDF since kernel 6.6 (CFS from 2.6.23 before it) |
| Class order in Linux | deadline, real-time (FIFO, RR), fair (OTHER, BATCH, IDLE), idle |
| Show policy ranges | `chrt -m`; set with `chrt -f 10 cmd` (needs privilege) |
| Change priority of a command | `nice -n 10 cmd`, `renice -n 5 -p PID` |
| Share for nice 0 against nice 10 | about 90% to 10% (weights 1024 and 110) |
| Pin a command to CPUs | `taskset -c 0,1 cmd`; read with `taskset -cp PID` |
| Show NUMA layout | `lscpu \| grep -i numa`, `numactl --hardware` |
| Hard CPU cap in a container | `docker run --cpus=0.5`; cgroup file `cpu.max` (`50000 100000`) |
| Relative CPU share in a container | `cpu.weight` (default 100); only matters under contention |
| Detect cgroup throttling | `cpu.stat`: compare `nr_throttled` to `nr_periods`, read `throttled_usec` |
| Run queue and switches | `vmstat 1`: `r`, `cs`, `us`, `sy`, `id`, `wa`, `st` |
| Load average | `uptime`, `/proc/loadavg`; Linux counts uninterruptible tasks too |
| CPU starvation signal | `cat /proc/pressure/cpu` (`some` line) |
| Per-task switches | `grep ctxt /proc/PID/status`; voluntary blocks, involuntary pre-empted |
| macOS importance labels | QoS classes; `taskpolicy -b cmd` for background |

### Practice

::: try
**1. Hand-run round robin.** Jobs P1 (arrival 0, burst 5), P2 (arrival 1, burst 3), P3 (arrival 2, burst 1). Use round robin with quantum 2, where a newly arrived job joins the queue before a pre-empted one. Draw the Gantt chart and compute the average waiting time. Then change the list in `sim.py` (the `procs` dictionary and the call `rr(2)`) and check your answer.
:::

?? Answer to 1
Timeline: P1 0-2, P2 2-4, P3 4-5, P1 5-7, P2 7-8, P1 8-9. The queue after t=2 is P2 (arrived at 1), P3 (arrived at 2), then P1 (pre-empted). P1 finishes at 9 (turnaround 9, waiting 4), P2 at 8 (turnaround 7, waiting 4), P3 at 5 (turnaround 3, waiting 2). Average waiting is (4 + 4 + 2) / 3 = 3.33. If you got a different ordering, check the tie rule for an arrival at the moment a quantum ends.

::: try
**2. Explain and reproduce priority inversion.** Write down, in three sentences, how a medium-priority task can delay a high-priority task that never touches it. Then edit `inv.py` (the simulator in the real-time topic) so that M needs 10 units instead of 6 and predict when H finishes without inheritance, and with it.
:::

?? A solution to 2
L holds the lock, H waits for it, M outranks L so L cannot run to release it; M therefore delays H for as long as M runs. With `work["M"] = 10`: without inheritance the line is `LLL` then M for 10 units (t 3 to 13), then L finishes its last unit at t=14 and H runs 14 to 16, so H finishes at t=16 (the timeline length grows by 4 from the original 12). With inheritance L finishes at t=4, H runs 4 to 6 and finishes at t=6 regardless of M's length. The point: inheritance bounds H's delay by L's critical section, not by M.

::: try
**3. Measure what `nice` does (interview-style experiment).** On a Linux machine or VM, pin two CPU-bound processes to one CPU with `taskset`, give them nice values 0 and 10, run for a few seconds and report the CPU time split. Predict the split before you run it, and explain why `nice` would show no effect if you pinned them to different CPUs.
:::

?? A solution to 3
Use a script that spins for 6 seconds, then:

```bash
taskset -c 0 nice -n 0  python3 spin.py & A=$!
taskset -c 0 nice -n 10 python3 spin.py & B=$!
sleep 5
for p in $A $B; do echo "nice $(ps -o ni= -p $p): $(cut -d' ' -f1 /proc/$p/schedstat) ns"; done
wait
```

The weights are 1024 and 110, so predict about 90% and 10%; on the test machine the result was 4.52 s and 0.49 s out of 5 s. Pinned to *different* CPUs each process has a core to itself, nobody competes, and both get 100%, because `nice` is only a relative weight under contention.

::: try
**4. A container is slow but the CPU graph is flat.** A service in a Kubernetes pod with a CPU limit of 2 runs 16 worker threads. Its average CPU use is 60% of the limit but p99 latency is poor. Which three pieces of evidence would you collect, and what would you change?
:::

?? A solution to 4
Evidence: (1) the cgroup file `cpu.stat` (or the metric `container_cpu_cfs_throttled_periods_total` in Prometheus): a large `nr_throttled / nr_periods` and big `throttled_usec`; (2) the thread count against the limit (16 runnable threads can use the 200 ms budget of a period in about 12.5 ms of wall clock, then wait for about 87 ms); (3) CPU pressure for the cgroup (`cpu.pressure`) or run-queue latency. Changes: reduce the thread pool to about the limit, raise the limit (or remove it and keep the request so fairness remains), and make sure the runtime sees the container limit when sizing pools.

::: try
**5. Build a tiny scheduler.** Extend `sim.py` with a `priority(with_aging)` function: each job has a priority number (smaller runs first), pre-emptive, and with aging the priority improves by 1 every 3 time units a job waits. Show that without aging a low-priority job starves when higher-priority jobs keep arriving, and with aging it eventually runs.
:::

?? A solution to 5
One approach, with jobs as `name: (arrival, burst, priority)`. The printed line has one character per time unit (`h` for any high-priority job, `L` for the low-priority one):

```python
def priority(jobs, aging, horizon=48):
    rem = {n: b for n, (a, b, p) in jobs.items()}
    wait = {n: 0 for n in jobs}
    line = []
    for t in range(horizon):
        ready = [n for n, (a, b, p) in jobs.items() if a <= t and rem[n] > 0]
        if not ready: line.append("."); continue
        eff = lambda n: jobs[n][2] - (wait[n] // 3 if aging else 0)
        n = min(ready, key=lambda x: (eff(x), jobs[x][0]))
        rem[n] -= 1; line.append("L" if n == "L" else "h")
        for m in ready:
            wait[m] = 0 if m == n else wait[m] + 1
    return "".join(line)

jobs = {"L": (0, 4, 9)}                                   # low priority, needs 4 units
for i in range(20): jobs[f"h{i}"] = (i * 2, 2, 1)         # a new high-priority job every 2 units
print(priority(jobs, aging=False)); print(priority(jobs, aging=True))
```

```text
hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhLLLL....
hhhhhhhhhhhhhhhhhhhhhhhhLhhhhhhhhhhhhhhhhLLL....
```

Without aging, `L` waits for 40 units and runs only when the stream of `h` jobs ends. With aging, after waiting 24 units its effective priority has improved from 9 to 1, ties with the `h` jobs and wins the tie on earlier arrival, so it gets one unit at t = 24. Its wait counter then resets, so it has to age again, which is why the rest of it runs later. Vary the aging interval: a shorter one protects `L` sooner but lets it delay the high-priority jobs more.

### What comes next

You now know how the kernel chooses among runnable tasks: the classic algorithms and their trade-offs, feedback queues, real-time guarantees, the Linux fair scheduler and its policies, per-CPU queues and NUMA, cgroup limits and how to measure all of it. Everything so far assumed tasks are independent. In practice threads share data and must wait for each other, and that is where most concurrency bugs come from. The next section, **Concurrency and synchronisation**, covers race conditions, mutexes, semaphores, condition variables, deadlock and lock-free ideas, and it builds on two things you saw here: tasks blocking (voluntary switches) and priority inversion through locks.
