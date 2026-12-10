# Spec: Spark sizing calculator and config analyzer (data-first)

Build one self-contained page, `spark-config-calculator.html`, at the root of the site repo
`/Users/dheemanth/Desktop/projects/gdsdheemanth.github.io/` (plain HTML + CSS + vanilla JS, no build step, no CDN required; may load the same Google Fonts as the course pages). Keep the logic in a separate pure-JS block (no DOM access) so it can be unit-tested with `node`; put that logic in `_src/sparkcalc/engine.js` and inline it into the page with a tiny `_src/sparkcalc/build.py`, plus `_src/sparkcalc/engine.test.js` (node --test).

## Why this exists (the gap to close)

The reference tool (https://datasherlock.github.io/spark-config-calculator/, MIT licence, repo github.com/datasherlock/spark-config-calculator) asks "you have N nodes of X cores, fill them with executors". On real client projects the cluster is large and shared (YARN queues, Kubernetes namespaces with quotas, shared Managed Service for Apache Spark clusters), so the useful question is the reverse:

**Given my data and job, how many executors of what size does this job need, and does that request fit in my share of the cluster?**

So the page is demand-first: data and job in, executor shape and executor COUNT out, then a capacity check against a queue/namespace quota (optional) and the node/container limits (needed only to make sure one executor fits on a node).

Do not copy the reference's code, text or design. Re-implement from the official documentation. You may read the reference's `js/sources.js` and `js/engine.js` to find which official doc pages and settings matter, then verify each fact in the official docs yourself.

## Simpler and clearer than the reference

- One screen, two tabs: **Size a job** and **Analyze my config**. Platform toggle at the top: **YARN | Kubernetes | Google Cloud** (Google Cloud = Managed Service for Apache Spark (formerly Dataproc) on clusters, which runs Spark on YARN; mention Google Cloud Serverless for Apache Spark only in a short note unless you can verify its sizing rules in official docs).
- Every result shows "how this was calculated": the formula with the user's numbers, one or two plain sentences, and a link to the official doc. Every assumption that is not a documented rule is labelled **Assumption** and is an editable input with a default.
- Light and dark theme (follow the site: `prefers-color-scheme` plus a toggle), works at phone width, keyboard accessible.
- Link back to the PySpark course sections for depth: `pyspark-streaming-kafka-topic-map.html#memory`, `#method`, `#deploy`, `#shuffle`, `#skew`, `#oom`, `#aqe`.

## Tab 1: Size a job (inputs)

Group inputs in small cards with sensible defaults (show units):

1. **Data**: input size read (GB, on disk), file format (Parquet/ORC, CSV/JSON, Avro), largest shuffle size (GB; default = input size, with a hint "read it from Shuffle Write on the Spark UI stage page"), cache data? (size GB, optional), skew: largest partition vs median ratio (default 1, optional).
2. **Job**: language (Scala/Java/SQL, PySpark DataFrame only, PySpark with Python UDFs/pandas UDFs), target rounds of tasks ("waves") for the widest stage (default 2; Assumption, explain trade-off: 1 wave = most executors and fastest, more waves = fewer executors), in-memory expansion factor (Assumption, default 3 for columnar formats, explain: measure by caching a sample and reading the Storage tab).
3. **Executor shape**: cores per executor (default depends on platform; explain that 4 to 5 is common practice, not a documented rule, and why: HDFS client throughput, GC with big heaps, fitting nodes), memory per core target (default 4 GB, Assumption) or let the tool derive memory from partition size.
4. **Platform limits**:
   - YARN: max container memory `yarn.scheduler.maximum-allocation-mb` (default 8192), max vcores `yarn.scheduler.maximum-allocation-vcores` (default 4), container step `yarn.scheduler.minimum-allocation-mb` (default 1024), node manager memory/vcores (one node, for "fits on a node" and packing), queue quota (cores and memory, optional).
   - Kubernetes: node allocatable CPU and memory (one node shape), namespace ResourceQuota (CPU, memory, optional), whether to set limits.
   - Google Cloud: worker machine type (n2-standard-4/8/16/32, n2-highmem-*, custom: vCPU + memory) and verify from Google docs how much of the machine YARN gets and how the service sets Spark executor defaults; autoscaling max workers (optional quota).
5. **Settings derived** (read-only, editable advanced): `spark.sql.files.maxPartitionBytes` (128 MB default), `spark.sql.adaptive.advisoryPartitionSizeInBytes` (64 MB default), `spark.memory.fraction` (0.6), `spark.memory.storageFraction` (0.5), overhead factor, minimum overhead (384 MB).

## Tab 1: outputs and the maths (verify every rule in the docs)

- **Partitions / tasks**: input tasks ≈ ceil(input bytes / maxPartitionBytes) (note small-file effect and `openCostInBytes`); shuffle partitions recommended ≈ ceil(shuffle bytes / advisory size) (and that AQE coalesces; give `spark.sql.shuffle.partitions` = that number rounded up, minimum 200 only if the user wants).
- **Executors needed** = ceil(widest stage tasks / (cores per executor × waves)); show min/initial/max for dynamic allocation (`spark.dynamicAllocation.minExecutors`, `initialExecutors`, `maxExecutors`) with shuffle tracking (`spark.dynamicAllocation.shuffleTracking.enabled`, default true on Spark 4.x — verify) or external shuffle service on YARN.
- **Executor memory (heap)** from the per-task need: partition size × expansion × skew ratio must fit in one task's execution share. Spark's unified memory = (heap − 300 MB reserved) × spark.memory.fraction; with N concurrent tasks each task gets between 1/(2N) and 1/N of the execution pool (verify in Spark source `ExecutionMemoryPool`). Derive the heap so the guaranteed share covers the largest partition; round to whole GB; warn above 32 GB (compressed oops) and above the platform max.
- **Container / pod size** = heap + overhead + off-heap (if enabled) + PySpark memory (if set). Overhead = max(heap × factor, 384 MB) where factor defaults to 0.10, except Kubernetes non-JVM jobs (PySpark) default 0.40 (verify in the Spark 4.x configuration doc and Kubernetes doc). YARN rounds the container up to a multiple of the minimum allocation. Kubernetes pod memory request = limit = container size; CPU request from `spark.kubernetes.executor.request.cores` or cores.
- **Driver**: memory and cores suggestion (explain collect/broadcast and `spark.driver.maxResultSize`), driver overhead; YARN cluster vs client mode note.
- **Total request**: executors × cores and × container memory, plus driver/Application Master; compare with the quota if given (percent used, fits / does not fit, and how many executors fit within the quota), and how many executors fit on one node (packing), with idle cores/memory per node.
- **Estimated rounds and stage time**: only if the user enters a measured median task time; otherwise say runtime cannot be predicted.
- **Copy-ready config**: `spark-submit` (YARN), `spark-submit` for Kubernetes plus the key `spark.kubernetes.*` conf, `gcloud dataproc jobs submit spark/pyspark --properties=...` for Google Cloud; plus `spark-defaults.conf`. Only real config keys.

## Tab 1: visuals (inline SVG, no libraries)

1. **Executor memory stack**: one container as a stacked bar: reserved 300 MB, storage, execution, user memory, overhead, off-heap, PySpark memory; labels with sizes; hover/click explains each region.
2. **Task waves**: grid of executor slots (cores) × waves, filled by tasks, so the user sees why more executors mean fewer waves.
3. **Request vs quota**: bars for cores and memory: this job's request against the queue/namespace quota (or "no quota given").
4. **One node packing**: a node box with N executor containers and the leftover, for YARN/GCP node or Kubernetes node allocatable.

## Tab 2: Analyze my config

- Paste box accepting a `spark-submit` command (flags and `--conf k=v`), `spark-defaults.conf` lines, a Python dict / JSON of confs, or `gcloud dataproc jobs submit ... --properties=` (parse comma-separated properties). Show a table of recognised settings and a list of unrecognised keys (do not drop them silently).
- Optional observed metrics from the Spark UI: input size, shuffle write size, spill (memory/disk), GC time %, max vs median task time, number of tasks in the widest stage, executor lost / container killed messages (checkboxes for "Container killed by YARN for exceeding memory limits", "OOMKilled" on K8s, "java.lang.OutOfMemoryError", "FetchFailedException").
- Produce findings sorted by severity (High / Medium / Low / Info), each with: what was found, why it matters (2 to 3 plain sentences), the fix as exact config lines, and a link to the course section. Include at least these checks (verify every default and claim):
  - executor memory + overhead above the container/node max; heap ≥ 32 GB; very small heaps with many cores (per-task share too small for the partition size);
  - cores per executor very high (> 5 to 8) or 1 (no shared broadcast/cache benefit);
  - PySpark job with default overhead on YARN (Python workers live in overhead), or missing `spark.executor.pyspark.memory` reasoning;
  - container killed / OOMKilled → raise overhead first; Java heap OOM → heap or partition size;
  - `spark.sql.shuffle.partitions` far from shuffle size / advisory size; AQE disabled (`spark.sql.adaptive.enabled=false`); `spark.sql.adaptive.coalescePartitions.enabled=false`;
  - dynamic allocation enabled without shuffle tracking or external shuffle service; no maxExecutors cap on a shared cluster;
  - fixed `spark.executor.instances` together with dynamic allocation;
  - skew (max ≫ median) → AQE skew join settings, salting (link `#skew`);
  - high GC time → fewer cores per executor or smaller partitions, G1 note;
  - spill → more memory per task or more partitions;
  - `spark.driver.maxResultSize` 0/unlimited; very large driver memory without reason;
  - broadcast threshold set very high (`spark.sql.autoBroadcastJoinThreshold`);
  - Kubernetes: memory limit lower than request, missing `spark.kubernetes.executor.request.cores` when cores are fractional, non-JVM overhead.
- Then a **Recommended config** block (diff style: current → recommended) built by running Tab 1's maths with the parsed values plus the observed metrics, and a button "Open in Size a job" that fills Tab 1.

## Quality bar

- Correct for Apache Spark 4.x (the installed PySpark 4.3.0 is at `/Users/dheemanth/Desktop/projects/gdsdheemanth.github.io/_src/spark/.venv`; read SQL defaults with `spark.conf.get` and core defaults with `getattr(getattr(spark._jvm.org.apache.spark.internal.config,'package$'),'MODULE$').<NAME>().defaultValueString()`, JAVA_HOME=/opt/homebrew/opt/openjdk@21), Hadoop 3.x YARN defaults (yarn-default.xml), Kubernetes docs, Google Cloud docs. Never invent a default; when the docs are silent, label the value an Assumption.
- Engine unit tests for: overhead (JVM, K8s non-JVM), YARN rounding, unified memory and per-task share, executors-from-data, quota fit, parser (spark-submit, conf lines, dict, gcloud properties), and at least 8 analyzer rules. All tests pass with `node --test`.
- Style: plain English, short sentences, no em dashes, no hype. Same look and feel family as the site's course pages (fonts, calm colours), but it is a tool: compact, readable, no giant hero.
- Add a link to the page from the PySpark course home (the CTA row in `_src/spark/app.js` renderHome) and from the top bar of the course (`_src/spark/shell.html`, next to Practice), then run `python3 _src/spark/build.py`.
- Check in a real browser (the site is served on http://localhost:8765 via the `site` preview config): no console errors, all four visuals render in light and dark, phone width has no horizontal scroll, and the three platform toggles change defaults and outputs.
