This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Read the UI top-down

::: plain
The Spark UI (port 4040 on the driver while an application runs, or the History Server afterwards) answers almost every performance question if you read it in order: **which job → which stage → which tasks → why**.
:::



### Jobs tab

[[fig:uiJob]]

Each action is one or more jobs. The **event timeline** shows executors being added and removed (dynamic allocation, failures) and jobs over time. Gaps between jobs where nothing runs usually mean driver-side work: planning a huge query, listing files, or Python code between actions. Failed jobs link straight to the failing stage.

### Stages tab: where the answers are

[[fig:uiStage]]

For the slowest stage, look at:

- **DAG visualization**: which operations ran in this stage (scan, filter, exchange read).
- **Summary metrics** across tasks: min, 25th percentile, median, 75th, max for duration, GC time, input size, shuffle read and write, spill, and peak execution memory. The *shape* of these numbers is the diagnosis.
- **Aggregated metrics by executor**: one executor consistently slow suggests a bad node.
- **Task table**: sort by duration or shuffle read to find outliers, and read the error of failed attempts.

| Pattern in the stage page | Diagnosis |
|---|---|
| Max ≫ 75th percentile for duration and shuffle read | Skew |
| Spill on most tasks | Partitions too large |
| GC time a large fraction of duration | Memory pressure |
| Thousands of tasks lasting milliseconds, visible scheduler delay | Too many partitions |
| Long "task deserialization time" | Huge closures or broadcasts shipped with tasks |
| High "result serialization" or large result size | Too much data returned to the driver |
| Shuffle write much larger than input | Rows multiplied before the shuffle (explode, bad join) |

### SQL / DataFrame tab: the most underused tab

[[fig:uiSql]]

Every query appears with its **physical plan as a graph, annotated with runtime metrics**: rows output per operator, data sizes, spill, time spent, and for AQE the final adaptive plan. This is where you see:

- a join producing 50× more rows than its inputs (duplicate keys);
- a filter that removed almost nothing (it was not selective, or ran too late);
- a scan reading far more files or bytes than expected (no pruning);
- which join strategy actually ran after AQE, and whether skew handling kicked in.

### Executors tab

[[fig:uiExec]]

Per executor: storage memory used, active and failed tasks, GC time, input, shuffle read and write, and links to **stdout/stderr logs** and **thread dumps**. Use it to spot one executor with many failures (bad node), uneven work, or high GC, and to take a thread dump of a stuck task to see exactly where it is blocked.

### Storage and Environment tabs

**Storage** lists cached DataFrames and RDDs with the fraction cached and memory versus disk use. "Fraction cached: 40%" means most of your cache was evicted or never fit, so reads recompute.

**Environment** shows every effective setting. When a config "does not work", check here first: it was often never applied (set after session start, typo, or overridden by the platform).

### Structured Streaming tab

[[fig:uiStream]]

For each streaming query: input rate vs process rate, batch duration, operation durations, and state rows over time. Process rate staying below input rate means the query is falling behind; steadily growing state rows mean state is not being evicted.

### Reading the UI after the fact

The live UI disappears when the application ends. Enable event logs (`spark.eventLog.enabled=true`, `spark.eventLog.dir=...`) and run the **History Server** to replay the UI for finished applications; managed platforms do this for you. Spark 4.2 modernized the UI (including dark mode) and added a Spark Connect tab to the History Server.

### Check yourself

::: check
?? A stage's max duration is 40 minutes and its 75th percentile is 30 seconds. What is it?
Skew: a few tasks process far more data. Confirm by sorting tasks by shuffle read size and checking key counts.

?? Where do you see how many rows a join actually produced?
In the SQL tab's plan graph, which shows rows output per operator.

?? The Storage tab shows a cached DataFrame at 35% cached. What does that mean?
Most partitions were evicted or never fit, so later reads recompute them; reduce what you cache or give storage more memory.

?? There are long gaps between jobs in the timeline. What might cause them?
Driver-side work such as planning very large queries, listing many files, or Python code running between actions.

?? A config you set seems to have no effect. Where do you check?
The Environment tab, which shows the values actually in effect for the application.
:::

## Tabs

The essentials of this area, one topic at a time.

### Jobs: job timeline, failed jobs, event timeline of executors

Shows each job, its stages and an event timeline of executors being added and removed.

### Stages: DAG visualization, summary metrics (min, 25th, median, 75th, max), task table

The most important page: the quantiles reveal skew, spill and GC problems at a glance.

### Task metrics: duration, scheduler delay, deserialization, GC time, shuffle read/write, spill, peak execution memory

Where each task's time went and how much data it moved.

### Storage: cached data, fraction cached, memory vs disk

Shows whether a cache actually fits in memory; a low fraction cached means recomputation.

### Environment: effective configs (check what actually applied)

Confirms the configuration the application really ran with, which often differs from what you think you set.

### Executors: active tasks, failed tasks, GC, input, shuffle, logs and thread dumps

Spot bad executors and get thread dumps for stuck tasks.

### SQL / DataFrame tab: plan graph with row counts and sizes per node

Shows the executed plan with runtime metrics, so you can see where rows explode or filters fail to reduce data.

### Structured Streaming tab: input rate, process rate, batch duration, state rows

Shows whether a streaming query keeps up and how its state grows.

### Spark Connect tab in the History Server (4.2) and modernized UI with dark mode (4.2)

Recent UI additions for Connect sessions.

## Diagnosis patterns

The essentials of this area, one topic at a time.

### One long task in a stage: skew

Max duration and shuffle read far above the median.

### All tasks slow with high GC: memory pressure

GC time a large share of task time across the board.

### High spill: partitions too big

Spill on many tasks means more partitions are needed.

### Large scheduler delay or many tiny tasks: too many partitions

Tasks of a few milliseconds spend more time scheduling than computing.

### Huge shuffle write: missing filter, bad join order or exploding join

Compare shuffle write to input size; much bigger means the data grew before the shuffle.

### Row count explosion visible in SQL tab after a join

Output rows of a join far above both inputs indicates duplicate keys.

### Idle executors: driver-bound work or poor parallelism

Executors with no active tasks while the job runs mean the driver is the bottleneck or there are too few partitions.
