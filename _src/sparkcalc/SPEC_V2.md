# Spec v2: clearer inputs, better sizing maths, friendlier UI

Applies on top of `SPEC.md` and the existing build (`_src/sparkcalc/engine.js`, `ui.js`, `page.html`, `build.py`, `engine.test.js` -> `spark-config-calculator.html`). Keep everything that works (platform toggle, two tabs, analyzer rules, commands, tests). Do not commit.

## 1. Every input explains itself (what it is, why it matters, how to get it)

For EVERY input (Size a job, platform limits, advanced settings, and the analyzer's metrics), show:
- a short label and unit, plus one-line hint under it;
- an info button (i) that opens a small panel (popover on desktop, bottom sheet on phones) with three headings: **What it is**, **How it changes the result** (one sentence, e.g. "doubling this doubles the executors"), **How to get it** (the exact place or command), and **Typical values**.

"How to get it" must be concrete and correct. Use these sources (verify each):
- Input size: Spark UI SQL/DataFrame tab, scan node metric "size of files read"; or Stages tab "Input" column; or storage commands: `hdfs dfs -du -s -h /path`, `mc du alias/bucket/path` (MinIO), `gcloud storage du -s gs://bucket/path`.
- Largest shuffle: Spark UI Stages tab, "Shuffle Write" of the stage before the widest join/aggregation (or "Shuffle Read" of the widest stage).
- Skew (max / median): Stage page "Summary Metrics" table, Shuffle Read Size or Duration row, Max divided by Median.
- Cached data: Spark UI Storage tab, "Size in Memory".
- Measured task time and Peak Execution Memory: Stage page Summary Metrics (Duration, Peak Execution Memory, Spill (Memory), Spill (Disk), GC Time) and the task table.
- YARN queue capacity: Resource Manager UI -> Scheduler page (queue "Max Resources" / "Used"), or `yarn queue -status <queue>`; node size: `yarn node -list -showDetails` or RM Nodes page; container limits: `yarn.scheduler.maximum-allocation-mb` / `-vcores` on RM UI -> Tools -> Configuration (`/conf`).
- Kubernetes: `kubectl describe node <node>` (Allocatable), `kubectl describe resourcequota -n <namespace>`, `kubectl get limitrange -n <namespace>`.
- Google Cloud: worker machine type in the cluster's Configuration tab or `gcloud dataproc clusters describe <cluster> --region=<region>`; autoscaling policy max workers.
Where it helps, show the official Spark UI screenshot already in the repo (`assets/pyspark-kafka/img/spark-StagePage.png`, `spark-webui-sql-dag.png`, `spark-webui-exe-tab.png`, `spark-JobPage.png`) inside the panel with the relevant column named. Credit: "Image: Apache Spark documentation, Apache License 2.0".

## 2. Better sizing maths (be honest about what each number is)

Fix and extend `sizeJob`:
- **Memory need per task comes from the widest shuffle-side stage, not the input split.** A Parquet/ORC scan streams rows; the operators that hold data per task are sort, hash aggregation, joins and window functions after a shuffle. So: need per task = largest shuffle partition = (shuffle bytes / shuffle partitions) x skew ratio x in-memory expansion. Input split size only drives the number of scan tasks. (Keep an option "my scan stage also aggregates or sorts" that includes the input split.)
- **Frame memory as spill avoidance**: per task, Spark's execution pool gives each running task between 1/(2N) and 1/N; typical when all N tasks are busy is about 1/N. Size the heap so the typical share (pool/N) covers the need, and show the worst case (1/(2N)) as a second line. Explain that too little memory mostly means spill (slower), and OOM comes from things that cannot spill (large broadcast, huge records, collect, Python UDF memory).
- **Three sizing goals** (radio cards at the top of the Job step):
  1. **Rounds of tasks** (current behaviour, waves; Assumption).
  2. **Finish the widest stage within a target time**: needs measured median task time; executors = ceil(tasks x task time / (cores x target time)); explain it is an estimate for that stage only.
  3. **Fit my quota**: executors = what fits in the queue/namespace after the driver; show resulting rounds and, if task time is known, stage time.
- **Measured mode** ("I have run this job before"): inputs from the Stage page of the widest stage: number of tasks, median and max task duration, Peak Execution Memory (median and max), Spill (Memory)/(Disk), GC time, shuffle read size. Then memory comes from measured peak execution memory x headroom (Assumption 1.3) instead of the expansion estimate; skew from max/median; warnings from spill and GC. Make this the recommended path in the UI copy: "Best: start from an estimate, run once, then switch to Measured and refine."
- Keep all existing verified defaults. Add/adjust unit tests for: memory from shuffle partition (not input split), the three goals, measured mode, and that results stay consistent across platforms.

## 3. Friendly, interactive, good-looking UI

- **Guided layout**: a 3-step stepper on the left column: 1 Data, 2 Job and goal, 3 Cluster (platform). Each step is a card; completed steps show a check. Inputs update results live; no "calculate" button.
- **Sticky results panel** on the right (top on phones): headline numbers as large tiles (executors, cores x memory per executor, container/pod, total request, fits quota yes/no with colour), then the four diagrams, then "How this was calculated" as numbered expandable steps, then commands with copy buttons.
- **Presets** row at the top (chips): "Small job 5 GB", "Daily ETL 100 GB", "Large join 2 TB with skew", "PySpark with Python UDFs", "I ran it before (measured)". Each fills inputs and briefly highlights changed fields.
- Sliders paired with number inputs for the main numbers (input GB on a log scale, cores, waves); units shown; invalid values highlighted with a short message.
- Diagrams: smooth transitions on change, hover/tap tooltips on every segment, legend chips, readable at phone width (use bigger fonts or wrap labels, never text below 11 px).
- Assumption badges clickable (open the info panel explaining why it is an assumption and how to measure it).
- State saved in the URL hash (shareable link button) and "Reset" button.
- Visual design: calm, modern, consistent with the site (fonts and colour tokens similar to the course pages), cards with soft borders, clear hierarchy, generous spacing, light and dark themes, focus outlines, keyboard accessible, no horizontal scroll at 375 px. Small inline SVG icons only; no external libraries.
- Analyzer tab: same polish: paste box with format detected badge, metrics as a short form with the same (i) help, findings as cards with severity colour, a "Fix all" button that applies the recommended config into Size a job.

## Checks

- `node --test _src/sparkcalc/engine.test.js` all pass (old and new tests).
- Rebuild with `python3 _src/sparkcalc/build.py`; check in the browser (server `site` on http://localhost:8765): no console errors; every input has a working (i) panel; presets work; three platforms; three goals; measured mode; light and dark; 375 px width has no horizontal scroll; diagram labels readable.
- Plain English, no em dashes, no first person.
