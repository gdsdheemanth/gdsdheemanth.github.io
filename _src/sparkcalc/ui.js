(function () {
'use strict';
var C = window.SparkCalc, A = C.ASSUME, D = C.D, SRC = C.SRC, H = C.human;
var $ = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
var COURSE = 'pyspark-streaming-kafka-topic-map.html#';
var CNAME = { memory: 'Memory model', method: 'Sizing method', deploy: 'Deployment', shuffle: 'Shuffle', skew: 'Skew', oom: 'OOM and failures', aqe: 'AQE' };
function courseLink(id) { return '<a href="' + COURSE + id + '">Course: ' + esc(CNAME[id] || id) + '</a>'; }
function srcLink(s) { return '<a href="' + s.u + '" target="_blank" rel="noopener">' + esc(s.t) + '</a>'; }
var PNAME = { yarn: 'YARN', k8s: 'Kubernetes', gcp: 'Google Cloud' };
var fmtSec = C.fmtSec;

/* ---------- small inline icons ---------- */
var IC = {
  info: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.01"/></svg>',
  x: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  copy: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>',
  bolt: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L5 14h6l-1 7 8-11h-6z"/></svg>',
  layers: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  clock: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  box: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>',
  check: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
  server: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg>',
  wand: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20L16 8"/><path d="M15 3v3M19 7h3M18 4l2-2M13 9l2 2"/></svg>'
};

/* ---------- help text for every input ----------
   w: what it is, c: how it changes the result, g: how to get it (HTML), v: typical values,
   img: Spark UI screenshot key, col: what to look at in it, why: why it is an Assumption. */
var IMG = {
  stage: ['assets/pyspark-kafka/img/spark-StagePage.png', 'Spark UI stage page with the Summary Metrics table'],
  sql: ['assets/pyspark-kafka/img/spark-webui-sql-dag.png', 'Spark UI SQL tab plan graph with operator metrics'],
  exe: ['assets/pyspark-kafka/img/spark-webui-exe-tab.png', 'Spark UI Executors tab'],
  job: ['assets/pyspark-kafka/img/spark-JobPage.png', 'Spark UI job page with its stages']
};
var RM_CONF = 'Resource Manager UI, Tools, Configuration (<code>http://&lt;rm-host&gt;:8088/conf</code>), search for <code>';
var INFO = {
  mode: { w: 'Whether the sizing starts from data sizes (an estimate) or from metrics of a run you already did.', c: 'Measured mode replaces the expansion and skew guesses with what Spark recorded: Peak Execution Memory sets the memory, the task count sets the executors.', g: 'Best: start from an estimate, run once, then switch to Measured and copy the numbers from the stage page of the widest stage.', v: 'Estimate for a new job; Measured for every job that has run at least once.', img: 'stage', col: 'the Summary Metrics table of the widest stage' },
  inputGB: { w: 'Bytes the job reads from storage, as stored on disk (compressed).', c: 'Sets the number of scan tasks: doubling it doubles the scan tasks and, when the scan is the widest stage, the executors. It does not change memory per task.', g: 'Spark UI, <b>SQL / DataFrame</b> tab: open the query, find the Scan node and read <b>size of files read</b>. Or the <b>Stages</b> tab, <b>Input</b> column of the scan stage. Before a run, ask the storage: <code>hdfs dfs -du -s -h /path</code>, <code>mc du alias/bucket/path</code> (MinIO), <code>gcloud storage du -s -r gs://bucket/path</code>.', v: '1 GB to 10 TB. Only the partitions and columns the job reads count; Parquet column pruning can make this far smaller than the table.', img: 'sql', col: 'the Scan node metric "size of files read"' },
  format: { w: 'How the input files are stored.', c: 'Sets the default in-memory expansion: 3x for Parquet or ORC, 1.5x for CSV or JSON, 2x for Avro (all Assumptions you can override).', g: 'The file extension in the path, or <code>SHOW CREATE TABLE t</code> (the USING or STORED AS clause).', v: 'Parquet or ORC for most data lakes.' },
  shuffleGB: { w: 'Bytes moved by the biggest shuffle: what the widest join or aggregation reads.', c: 'Sets the shuffle partition count (size / advisory size) and the memory need per task, because sorts, joins and aggregations work on shuffle partitions. Doubling it doubles the shuffle tasks; memory per task stays near the advisory size.', g: 'Spark UI, <b>Stages</b> tab (or the job page): <b>Shuffle Write</b> of the stage just before the widest join or aggregation, or <b>Shuffle Read</b> of the widest stage itself. Blank uses the input size.', v: 'Often 20% to 100% of the input after filters and column pruning; more than the input after an exploding join.', img: 'job', col: 'the Shuffle Read and Shuffle Write columns of the stage table' },
  skew: { w: 'How much bigger the largest shuffle partition is than a typical one.', c: 'Multiplies the memory need per task: 4 means the largest task needs 4 times the memory. It does not add executors, because one big task cannot be split across them.', g: 'Stage page of the widest stage, <b>Summary Metrics</b>: divide the <b>Max</b> of <b>Shuffle Read Size / Records</b> by its <b>Median</b>. The Duration row gives a similar ratio.', v: '1 to 2 for even keys; 5 to 100 when one key is hot (nulls, a default customer, one big country).', img: 'stage', col: 'Summary Metrics, Max divided by Median' },
  cacheGB: { w: 'Data kept with cache() or persist(), measured in its in-memory form.', c: 'Spread over the executors and added to unified memory, so it raises the heap. Execution can evict cached blocks only down to the storage region.', g: 'Spark UI, <b>Storage</b> tab: <b>Size in Memory</b> of each cached DataFrame, after an action has filled the cache.', v: '0 for most batch jobs. Cache only what is reused at least twice.' },
  scanHeavy: { w: 'Tick when the scan stage itself holds data per task: a partial aggregation with many distinct keys, a sort within partitions, or mapPartitions code that builds a large structure.', c: 'Includes the input split (up to spark.sql.files.maxPartitionBytes, 128 MB) in the memory need. With the defaults this doubles the need.', g: 'SQL tab plan graph: look for Sort or HashAggregate nodes before the first Exchange, and their <b>peak memory</b> and <b>spill size</b> metrics.', v: 'Off for most jobs.', img: 'sql', col: 'Sort or HashAggregate nodes before the first Exchange' },
  expansion: { w: 'How many bytes a row takes in JVM memory for each byte on disk.', c: 'Multiplies the memory need per task: going from 3x to 6x doubles the execution memory the heap must hold.', g: 'Cache a sample, for example <code>df.sample(0.01).cache().count()</code>, then compare <b>Size in Memory</b> on the Storage tab with 1% of the input size. Or switch to Measured mode, which uses Peak Execution Memory instead.', v: 'Parquet or ORC 2x to 5x (default 3), CSV or JSON 1x to 2x, Avro about 2x.', why: 'Spark documents no expansion factor: it depends on compression, encodings and column types, so it has to be measured.' },
  mTasks: { w: 'Number of tasks in the widest stage of the earlier run.', c: 'Replaces the computed task count. Doubling it doubles the executors for the same number of rounds.', g: 'Spark UI, <b>Stages</b> tab: the <b>Tasks: Succeeded/Total</b> column. Pick the stage with the most tasks, usually one after a shuffle.', v: 'Hundreds to tens of thousands.', img: 'job', col: 'the Tasks column of the stage table' },
  mMedianSec: { w: 'Median task duration in that stage.', c: 'Drives the target-time goal and the stage time estimate: doubling it doubles the executors needed for the same target.', g: 'Stage page, <b>Summary Metrics</b>, <b>Duration</b> row, <b>Median</b> column.', v: 'Seconds to a few minutes. Tasks well under a second mean scheduling overhead dominates.', img: 'stage', col: 'Summary Metrics, Duration, Median' },
  mMaxSec: { w: 'Duration of the slowest task in that stage.', c: 'Max / median becomes the skew ratio. At 5x or more a skew warning appears; skew is not fixed by more executors.', g: 'Stage page, <b>Summary Metrics</b>, <b>Duration</b> row, <b>Max</b> column.', v: 'Close to the median when data is even.', img: 'stage', col: 'Summary Metrics, Duration, Max' },
  mPeakMedMB: { w: 'Execution memory a typical task used at its peak for sorts, aggregations and joins.', c: 'Used only when the Max is blank: median x skew becomes the peak.', g: 'Stage page: open <b>Show Additional Metrics</b> and tick <b>Peak Execution Memory</b>. The Summary Metrics table gains a Peak Execution Memory row: read <b>Median</b>. Enter MB (1 GiB = 1024 MB).', v: 'Tens to hundreds of MB.', img: 'stage', col: 'the Summary Metrics table (the Peak Execution Memory row is added once ticked; this example shows the default rows)' },
  mPeakMaxMB: { w: 'Execution memory the largest task used at its peak.', c: 'Max x headroom becomes the memory need per task, replacing the expansion estimate. Doubling it roughly doubles the heap.', g: 'Stage page: open <b>Show Additional Metrics</b>, tick <b>Peak Execution Memory</b>, then read the <b>Max</b> column of that row in Summary Metrics. Enter MB.', v: 'Hundreds of MB to a few GB.', img: 'stage', col: 'the Summary Metrics table (the Peak Execution Memory row is added once ticked; this example shows the default rows)' },
  mSpillMemMB: { w: 'In-memory size of the data the largest task had to spill to disk.', c: 'Added to the peak before the headroom, because that data did not fit in the share the task had.', g: 'Stage page, <b>Summary Metrics</b>, <b>Spill (memory)</b> row, <b>Max</b>. Enter MB. The row appears only when the stage spilled; no row means 0.', v: '0 when memory is enough.', img: 'stage', col: 'the Summary Metrics table (the Spill rows appear only when the stage spilled, so this example has none)' },
  mSpillDiskMB: { w: 'Bytes the largest task wrote to disk when it spilled (compressed, so smaller than Spill (Memory)).', c: 'Shown as a note only; Spill (Memory) is what the sizing adds back.', g: 'Stage page, <b>Summary Metrics</b>, <b>Spill (disk)</b> row, <b>Max</b>. Enter MB. The row appears only when the stage spilled.', v: '0 when memory is enough.', img: 'stage', col: 'the Summary Metrics table (the Spill rows appear only when the stage spilled, so this example has none)' },
  mGcSec: { w: 'Time a typical task spent in JVM garbage collection.', c: 'At 10% or more of the median task time a warning suggests fewer cores per executor or smaller partitions (the 10% line is an Assumption).', g: 'Stage page, <b>Summary Metrics</b>, <b>GC Time</b> row, <b>Median</b>.', v: 'Under 5% of task time is healthy.', img: 'stage', col: 'Summary Metrics, GC Time, Median' },
  mShuffleReadGB: { w: 'Total shuffle data the widest stage read.', c: 'Sets the recommended spark.sql.shuffle.partitions (size / advisory size). Blank keeps the estimate from step 1.', g: 'Spark UI, <b>Stages</b> tab: <b>Shuffle Read</b> column of the widest stage, or the total at the top of its stage page.', v: 'Same order as the shuffle write of the stage before it.', img: 'job', col: 'the Shuffle Read column' },
  headroom: { w: 'Safety margin on top of the measured peak memory.', c: 'Multiplies the memory need: 1.3 adds 30%.', g: 'Not measured. It covers run-to-run variation and data growth; raise it when volumes grow month to month.', v: '1.2 to 1.5.', why: 'Data volume and key distribution change between runs. The margin is judgement, not a Spark rule.' },
  goal: { w: 'What decides how many executors to ask for.', c: 'Rounds of tasks: executors = tasks / (cores x rounds). Target time: executors = tasks x task time / (cores x target). Fit my quota: as many as fit after the driver.', g: 'Use rounds when nothing is measured yet, target time after one measured run, and fit my quota on a shared queue or namespace where the limit is the point.', v: 'Rounds of tasks with 2 rounds is a sensible first request.' },
  waves: { w: 'How many rounds of tasks the widest stage runs in: tasks / (executors x cores).', c: 'Doubling it halves the executors and roughly doubles the stage time.', g: 'Your choice. After a run, compare the stage Duration on the Stages tab with the median task time to see how many rounds it really took.', v: '1 to 3. The Spark tuning guide recommends 2 to 3 tasks per CPU core in the cluster.', why: 'Spark documents 2 to 3 tasks per core as a parallelism guideline, not an executor rule. The trade-off between speed and your share of the cluster is a choice.' },
  targetStageMin: { w: 'How long the widest stage may take.', c: 'Halving it doubles the executors, up to one full wave (one task per core).', g: 'From your deadline: the time allowed for the job minus the other stages. Stage durations are in the Duration column of the Stages tab.', v: '5 to 30 minutes for batch jobs.' },
  medianTaskSec: { w: 'Median task duration from an earlier run (optional in estimate mode).', c: 'Needed for the target-time goal; otherwise only used to estimate the stage time.', g: 'Stage page of the widest stage, <b>Summary Metrics</b>, <b>Duration</b> row, <b>Median</b>.', v: 'Seconds to a few minutes.', img: 'stage', col: 'Summary Metrics, Duration, Median' },
  lang: { w: 'Which runtime processes the rows.', c: 'PySpark DataFrame code runs in the JVM like Scala. Python UDFs and pandas UDFs start Python workers outside the heap, which need overhead or spark.executor.pyspark.memory; on Kubernetes the default overhead factor becomes 0.40 for any Python app.', g: 'Look in the code for @udf, @pandas_udf, mapInPandas or applyInPandas. In the SQL tab plan, BatchEvalPython or ArrowEvalPython nodes mean Python UDFs.', v: 'PySpark DataFrame only, for most modern PySpark jobs.', img: 'sql', col: 'BatchEvalPython or ArrowEvalPython nodes in the plan' },
  cores: { w: 'Task slots per executor (spark.executor.cores). Leave it blank and the calculator picks it: the value from 2 to 8 that leaves the fewest cores idle on one node, preferring 4 to 5 on a tie. On Kubernetes it may also set a fractional CPU request (spark.kubernetes.executor.request.cores).', c: 'More cores means fewer executors for the same tasks, but each task gets a smaller share of the heap, so the heap grows with the cores. A value you type is always kept.', g: 'Your choice, within the container vcores limit (YARN) or the node allocatable CPU (Kubernetes). The Executors tab shows the cores of a running app.', v: '4 to 5. The Spark default (spark.executor.cores) is 1 on YARN.', img: 'exe', col: 'the Cores column', why: 'Spark has no rule for this. 4 to 5 balances HDFS client throughput, GC pause length and packing onto nodes; it comes from practice.' },
  memMode: { w: 'How the executor heap is sized. Use the node fully: each executor gets its share of the node memory (node memory / executors per node), never less than the data needs. Minimum memory: only what the data needs per task. Fixed: a set amount per core.', c: 'Use the node fully gives the memory that would otherwise sit idle on the node to the executors: less spill and room for cache, at no extra node cost. It does not change the executor count. Minimum memory gives small executors that can strand memory on the node, or, with the memory-only YARN calculator, pack more executors than the node has vcores.', g: 'Use fixed when the platform team prescribes executor sizes. Use minimum memory on shared clusters where you pay for memory, not nodes.', v: 'Use the node fully on dedicated nodes or autoscaled clusters.' },
  nodefit: { w: 'How the executors fill one worker node. Stranded resources are the CPU or memory left on a node once no further executor fits: thin executors strand memory, and fat ones strand CPU.', c: 'YARN Capacity Scheduler: DefaultResourceCalculator (the Hadoop default) compares memory only, so it places executors until memory runs out even when their vcores add up to more than the node has; tasks then share CPU (oversubscribed). DominantResourceCalculator compares memory and CPU, so CPU limits the count and memory may be left idle instead. Kubernetes schedules pods against node allocatable, which is the node capacity minus what kubelet, system daemons and the eviction threshold reserve; requests are never oversubscribed. Fitting the executor to the node share makes memory-based and CPU-based packing give the same count.', g: 'YARN: <code>yarn.scheduler.capacity.resource-calculator</code> in <code>capacity-scheduler.xml</code> (<code>org.apache.hadoop.yarn.util.resource.DefaultResourceCalculator</code> or <code>org.apache.hadoop.yarn.util.resource.DominantResourceCalculator</code>); on Google Cloud set it as the cluster property <code>capacity-scheduler:yarn.scheduler.capacity.resource-calculator</code>. Node size: <code>yarn node -list -showDetails</code>. Kubernetes: <code>kubectl describe node &lt;node&gt;</code> shows Capacity and Allocatable.', v: 'Aim for less than one executor of idle CPU and memory per node. The driver or Application Master also takes room on one node.' },
  memPerCoreGB: { w: 'Heap per task slot when the heap is fixed.', c: 'Heap = cores x this. Doubling it doubles the heap and most of the container.', g: 'Platform standard, or a past run: Executors tab, Show Additional Metrics, Peak JVM Memory OnHeap.', v: '2 to 8 GB per core.', img: 'exe', col: 'Peak JVM Memory OnHeap (additional metric)', why: 'A house rule, not a Spark default. Derive mode sizes from the data instead.' },
  pythonPerCoreMB: { w: 'Memory for Python worker processes, per core.', c: 'Sets spark.executor.pyspark.memory = this x cores, which is added to the container. 0 leaves Python inside the overhead.', g: 'Run once with <code>spark.executor.processTreeMetrics.enabled=true</code> (Linux), then read <b>ProcessTreePythonRSSMemory</b> under peakMemoryMetrics in <code>/api/v1/applications/&lt;app-id&gt;/executors</code> and divide by the cores.', v: '256 MB to 2 GB per core for pandas UDFs.', why: 'Python memory depends entirely on the UDF code and libraries.' },
  deployMode: { w: 'Where the driver runs on YARN.', c: 'Cluster: the driver runs inside the Application Master container and counts against the queue. Client: the driver runs on your machine and only a small Application Master counts.', g: 'The --deploy-mode flag, or spark.submit.deployMode on the Environment tab.', v: 'cluster for scheduled jobs; client for notebooks and shells.' },
  driverMemGB: { w: 'Driver heap (spark.driver.memory).', c: 'Adds to the total request; does not change executors.', g: 'Size for the largest collect() or broadcast table. The Executors tab shows the driver row with its storage memory and peak JVM memory.', v: '2 to 8 GB.', img: 'exe', col: 'the driver row', why: 'The driver need depends on collect() and broadcast sizes, not on data size.' },
  driverCores: { w: 'Driver cores (spark.driver.cores, cluster mode).', c: 'Adds to the total cores request.', g: 'Your choice; the driver mostly plans and schedules.', v: '1 to 4.', why: 'No documented rule; 1 is the Spark default.' },
  platform: { w: 'Where the job runs.', c: 'YARN and Google Cloud round containers up to the minimum allocation; Kubernetes does not round and uses a 0.40 overhead factor for Python apps.', g: 'The --master of spark-submit: yarn, or k8s://... Google Cloud here means Managed Service for Apache Spark clusters, which run YARN.', v: '' },
  yarnMaxAllocMB: { w: 'Largest container YARN will grant (yarn.scheduler.maximum-allocation-mb). Requests above it fail with InvalidResourceRequestException.', c: 'An executor above it can never start, so it caps memory per executor. When it is below each executor\'s share of the node, memory is left idle and a warning names the setting to raise.', g: RM_CONF + 'yarn.scheduler.maximum-allocation-mb</code>. Or <code>yarn-site.xml</code> on the cluster.', v: 'Hadoop default 8192 MB. Many clusters raise it to the NodeManager memory so one executor may use a whole node; this page assumes that when the field is blank. Enter your real value if it is lower.' },
  yarnMaxVcores: { w: 'Most vcores one container may have (yarn.scheduler.maximum-allocation-vcores).', c: 'Executors with more cores are rejected, so the node fit only tries cores up to this.', g: RM_CONF + 'yarn.scheduler.maximum-allocation-vcores</code>.', v: 'Hadoop default 4. Many clusters raise it to the NodeManager vcores.' },
  yarnMinAllocMB: { w: 'Container size step (yarn.scheduler.minimum-allocation-mb).', c: 'Every container is rounded up to a multiple of it, so 4.4 GB becomes 5 GB with a 1 GB step.', g: RM_CONF + 'yarn.scheduler.minimum-allocation-mb</code>.', v: 'Hadoop default 1024 MB.' },
  yarnMinAllocMB_gcp: { w: 'Container size step (yarn.scheduler.minimum-allocation-mb) on the cluster.', c: 'Every container is rounded up to a multiple of it.', g: 'Cluster details, Web Interfaces, YARN ResourceManager, then Tools, Configuration (<code>/conf</code>), search for <code>yarn.scheduler.minimum-allocation-mb</code>.', v: 'Hadoop default 1024 MB.', why: 'The Hadoop default is used here; Google does not document the value it sets, so check your cluster.' },
  worker: { w: 'One worker machine of the cluster: its cores and RAM, minus what the operating system and the cluster daemons keep. This is the baseline for everything else: executors are cut from what is left.', c: 'Executors per node, cores per executor and the heap all follow from it. A bigger node fits more executors; a larger reserve leaves fewer.', g: 'On a worker: <code>nproc</code> and <code>free -g</code>. YARN: <code>yarn node -list -showDetails</code> or the Resource Manager UI, Nodes page. Kubernetes: <code>kubectl describe node &lt;node&gt;</code> (Capacity and Allocatable). Cloud VMs: <code>gcloud compute machine-types describe &lt;type&gt; --zone=&lt;zone&gt;</code> (guestCpus, memoryMb).', v: '16 cores and 64 GB is a common general-purpose worker; 4 GB of RAM per core is the usual ratio.' },
  nodeCores: { w: 'CPU cores (vCPUs, as the operating system counts them) in one worker machine.', c: 'The baseline for executors per node: doubling it roughly doubles the executors that fit on one node, as long as memory keeps up.', g: 'On a worker: <code>nproc</code> (or <code>lscpu</code>, CPU(s)). YARN: <code>yarn node -list -showDetails</code>, or the Resource Manager UI, Nodes page. Kubernetes: <code>kubectl describe node &lt;node&gt;</code>, Capacity, cpu. Cloud VMs: <code>gcloud compute machine-types describe &lt;type&gt; --zone=&lt;zone&gt;</code>, guestCpus.', v: '8 to 96. Cloud vCPUs are hyperthreads; the calculator treats each as one core.' },
  nodeMemGB: { w: 'Total RAM in one worker machine.', c: 'With the cores, decides how much memory each executor can get: per-executor memory is about (RAM - reserve) / executors per node.', g: 'On a worker: <code>free -g</code>, total. Kubernetes: <code>kubectl describe node &lt;node&gt;</code>, Capacity, memory (Ki; divide by 1048576 for GiB). Cloud VMs: <code>gcloud compute machine-types describe &lt;type&gt; --zone=&lt;zone&gt;</code>, memoryMb / 1024.', v: '32 to 512 GB; 4 GB per core for general-purpose machines, 8 GB per core for highmem.' },
  nodeSpec: { w: 'How the part of the node that executors can use is found: from the machine size minus a reserve, or entered directly from your cluster settings.', c: 'Both give the same thing: the cores and memory YARN or Kubernetes can hand to executors on one node. Direct entry is exact; the reserve is an estimate.', g: 'YARN: <code>yarn.nodemanager.resource.memory-mb</code> and <code>yarn.nodemanager.resource.cpu-vcores</code> on the Resource Manager UI, Tools, Configuration (<code>/conf</code>), or the Nodes page (Mem Avail + Mem Used). Kubernetes: <code>kubectl describe node &lt;node&gt;</code>, section Allocatable.', v: 'Use direct entry when you can read the settings; otherwise the reserve is a sensible start.' },
  reserveCores: { w: 'Cores kept for the operating system and the daemons on every worker (DataNode, NodeManager, monitoring agents), so YARN does not offer them.', c: 'NodeManager vcores = cores per node - this. One core fewer can mean one executor fewer per node.', g: 'Compare <code>nproc</code> with <code>yarn.nodemanager.resource.cpu-vcores</code> (Resource Manager UI, Tools, Configuration, or <code>yarn node -list -showDetails</code>). Or enter the NodeManager settings directly.', v: '1 core on most nodes; 2 on nodes that also run HDFS or HBase daemons.', why: 'YARN has no rule for this. Hadoop offers 8 vcores unless yarn.nodemanager.resource.cpu-vcores is set or hardware detection (yarn.nodemanager.resource.detect-hardware-capabilities, off by default) is on, so administrators choose the value.' },
  reserveMemGB: { w: 'Memory kept for the operating system, page cache and daemons on every worker. Blank: max(10% of RAM, 4 GB), rounded up to whole GB.', c: 'NodeManager memory = RAM - this. It caps the memory all executors on a node can share.', g: 'Compare <code>free -g</code> with <code>yarn.nodemanager.resource.memory-mb</code> (Resource Manager UI, Tools, Configuration, or the Nodes page). Or enter the NodeManager settings directly.', v: '4 to 16 GB; more when the node also runs a DataNode or HBase.', why: 'Hadoop offers 8192 MB unless yarn.nodemanager.resource.memory-mb is set; with hardware detection on (off by default) it reserves 20% of (memory - 2 x HADOOP_HEAPSIZE). Clusters set the value by hand, so 10% with a 4 GB floor is an estimate.' },
  reserveCores_k8s: { w: 'CPU the kubelet keeps back from pods: kube-reserved plus system-reserved. Allocatable CPU = capacity - this.', c: 'Pods are scheduled against allocatable, so less reserve leaves more CPU for executor pods.', g: '<code>kubectl describe node &lt;node&gt;</code>: Capacity cpu minus Allocatable cpu. Or enter Allocatable directly.', v: 'Managed services reserve about 0.1 to 0.5 CPU on a 16-core node.', why: 'Kubernetes sets no kube-reserved or system-reserved by default; each managed service (GKE, EKS, AKS) applies its own formula. 0.5 CPU is an estimate, so read Allocatable from your node when you can.' },
  reserveMemGB_k8s: { w: 'Memory the kubelet keeps back from pods: kube-reserved, system-reserved and the eviction threshold. Blank: 10% of memory, rounded up to whole GB.', c: 'Allocatable memory = capacity - this. It caps the largest pod and the pods per node.', g: '<code>kubectl describe node &lt;node&gt;</code>: Capacity memory minus Allocatable memory (Ki; divide by 1048576 for GiB).', v: 'About 5% to 25%, larger on small nodes.', why: 'Allocatable = capacity - kube-reserved - system-reserved - eviction threshold. Kubernetes reserves nothing by default except the kubelet hard eviction threshold of memory.available<100Mi; managed services add their own reserves. 10% is an estimate.' },
  nmMemMB: { w: 'Memory one NodeManager offers to containers (yarn.nodemanager.resource.memory-mb).', c: 'Decides how many executors fit on one node.', g: '<code>yarn node -list -showDetails</code> prints each node\'s total resources; or the Resource Manager UI, Nodes page: Mem Used + Mem Avail.', v: '8192 MB when hardware detection is off (the Hadoop default); real nodes 64 to 512 GB.' },
  nmVcores: { w: 'Vcores one NodeManager offers (yarn.nodemanager.resource.cpu-vcores).', c: 'Sets executors per node with the Dominant resource calculator; with the memory-only calculator the node fit uses it to size memory so the two agree.', g: '<code>yarn node -list -showDetails</code>, or the Nodes page: VCores Used + VCores Avail.', v: '8 when hardware detection is off; usually the node\'s vCPU count.' },
  calc: { w: 'Which resources the Capacity Scheduler compares (yarn.scheduler.capacity.resource-calculator).', c: 'Default (memory only): vcores do not limit packing or the queue. Dominant: CPU counts too, so fewer executors may fit.', g: '<code>capacity-scheduler.xml</code> on the Resource Manager host, key <code>yarn.scheduler.capacity.resource-calculator</code>: DefaultResourceCalculator or DominantResourceCalculator. No entry means the default.', v: 'DefaultResourceCalculator on plain Hadoop.' },
  queueCores: { w: 'Most vcores your queue may use.', c: 'Enables the fit check and the fit-my-quota goal. Ignored for fit with the memory-only calculator.', g: '<code>yarn queue -status &lt;queue&gt;</code> prints Maximum Capacity as a percent of the cluster; multiply by Total VCores on the Resource Manager UI home page (Cluster Metrics). The Scheduler page shows the same per queue, with Used Resources.', v: 'Blank if your queue has no limit.' },
  queueMemGB: { w: 'Most memory your queue may use.', c: 'Enables the fit check and the fit-my-quota goal: executors that fit = (queue - driver) / container.', g: '<code>yarn queue -status &lt;queue&gt;</code> prints Maximum Capacity as a percent; multiply by Total Memory on the Resource Manager UI home page. Or the Scheduler page: expand the queue for its maximum and Used Resources.', v: 'Blank if your queue has no limit.' },
  k8sNodeCpu: { w: 'CPU one node can give to pods (Allocatable): capacity - kube-reserved - system-reserved.', c: 'An executor pod asking for more can never be scheduled; also decides pods per node.', g: '<code>kubectl describe node &lt;node&gt;</code>, section <b>Allocatable</b>, cpu. Use a node of the pool Spark runs on.', v: 'A little under the vCPU count, for example 15.89 on a 16-core node.' },
  k8sNodeMemGB: { w: 'Memory one node can give to pods, after system reservations and the eviction threshold.', c: 'Caps the pod size and decides pods per node.', g: '<code>kubectl describe node &lt;node&gt;</code>, section <b>Allocatable</b>, memory (Ki; divide by 1048576 for GiB).', v: 'About 85% to 95% of the node memory.' },
  nsCpu: { w: 'The namespace ResourceQuota for requests.cpu.', c: 'Enables the fit check and the fit-my-quota goal; CPU limits executors here.', g: '<code>kubectl describe resourcequota -n &lt;namespace&gt;</code>: the Hard value of requests.cpu (Used shows what is taken). Also check <code>kubectl get limitrange -n &lt;namespace&gt;</code>: a LimitRange max per container rejects larger pods.', v: 'Blank if the namespace has no quota.' },
  nsMemGB: { w: 'The namespace ResourceQuota for requests.memory.', c: 'Enables the fit check and the fit-my-quota goal.', g: '<code>kubectl describe resourcequota -n &lt;namespace&gt;</code>: the Hard value of requests.memory. Gi values equal GB here.', v: 'Blank if the namespace has no quota.' },
  k8sLimits: { w: 'Adds spark.kubernetes.executor.limit.cores equal to the cores.', c: 'No effect on the sizing; it stops a pod from using more CPU than it asked for.', g: 'Your namespace policy: a LimitRange or admission rule may require CPU limits.', v: 'On in shared namespaces.' },
  machine: { w: 'The worker VM type of the cluster: its vCPUs and memory.', c: 'Sets node memory and vCPU, and so the largest executor and executors per node.', g: 'Google Cloud console: cluster details, <b>Configuration</b> tab, worker machine type. Or <code>gcloud dataproc clusters describe CLUSTER --region=REGION</code> and read <code>config.workerConfig.machineTypeUri</code>. Its size: <code>gcloud compute machine-types describe &lt;type&gt; --zone=&lt;zone&gt;</code> (guestCpus, memoryMb).', v: 'n2-standard-8 to n2-standard-32; highmem for memory-heavy joins.' },
  customVcpu: { w: 'vCPU of a custom machine type.', c: 'Sets cores per node.', g: 'The machine type name (custom-VCPU-MEMORY) in the cluster Configuration tab.', v: '' },
  customMemGB: { w: 'Memory of a custom machine type.', c: 'Sets node memory, of which YARN gets a share.', g: 'The machine type name (custom-VCPU-MEMORY, memory in MB) in the cluster Configuration tab.', v: '' },
  gcpYarnShare: { w: 'Part of the worker memory that YARN can hand out to containers.', c: 'YARN memory per node = machine memory x this. It caps executor size and executors per node.', g: 'On the cluster run <code>yarn node -list -showDetails</code>, or open Web Interfaces, YARN ResourceManager, Nodes; divide memory per node by the machine memory.', v: 'About 0.75 to 0.85.', why: 'Google sets yarn.nodemanager.resource.memory-mb from the machine type but does not document the formula.' },
  maxWorkers: { w: 'The most worker nodes the cluster can have.', c: 'Used as the capacity limit: max workers x YARN memory per node.', g: '<code>gcloud dataproc autoscaling-policies describe POLICY --region=REGION</code>: <code>workerConfig.maxInstances</code> (plus secondaryWorkerConfig.maxInstances). Without autoscaling, the number of workers.', v: 'Blank for no check.' },
  maxPartitionMB: { w: 'Most bytes one file-scan task reads (spark.sql.files.maxPartitionBytes).', c: 'Halving it doubles the scan tasks. It changes memory only when the scan also aggregates or sorts.', g: 'Spark UI, <b>Environment</b> tab, or <code>spark.conf.get("spark.sql.files.maxPartitionBytes")</code>.', v: 'Spark default 128 MB.' },
  advisoryMB: { w: 'Target size of a shuffle partition after AQE coalescing (spark.sql.adaptive.advisoryPartitionSizeInBytes).', c: 'Shuffle partitions = shuffle size / this. Halving it doubles the shuffle tasks and halves the memory need per task.', g: 'Spark UI, <b>Environment</b> tab, or <code>spark.conf.get("spark.sql.adaptive.advisoryPartitionSizeInBytes")</code>.', v: 'Spark default 64 MB; 128 to 256 MB for very large shuffles.' },
  memoryFraction: { w: 'Share of (heap - 300 MB) for execution and storage (spark.memory.fraction).', c: 'Raising it gives tasks more room and shrinks user memory for your own objects.', g: 'Spark UI, <b>Environment</b> tab.', v: 'Spark default 0.6. Rarely worth changing.' },
  storageFraction: { w: 'Part of unified memory protected for cached data (spark.memory.storageFraction).', c: 'Execution can evict cached blocks only down to this line. Matters only when caching.', g: 'Spark UI, <b>Environment</b> tab.', v: 'Spark default 0.5.' },
  overheadFactor: { w: 'Overhead as a share of the heap (spark.executor.memoryOverheadFactor).', c: 'Overhead = max(factor x heap, minimum). Blank: 0.10, or 0.40 for Python apps on Kubernetes.', g: 'Spark UI, <b>Environment</b> tab.', v: '0.10 to 0.25; more for Python UDFs on YARN.' },
  minOverheadMB: { w: 'Smallest overhead per executor (spark.executor.minMemoryOverhead).', c: 'Small heaps get at least this much overhead.', g: 'Spark UI, <b>Environment</b> tab.', v: 'Spark default 384 MB.' },
  offHeapMB: { w: 'Off-heap memory for execution and storage (spark.memory.offHeap.size).', c: 'Added to the container request; 0 keeps it off (the default).', g: 'Spark UI, <b>Environment</b> tab: spark.memory.offHeap.enabled and size.', v: '0 for most jobs.' },
  minShuffle200: { w: 'Keep spark.sql.shuffle.partitions at the Spark default of 200 or more.', c: 'Small shuffles get 200 partitions; AQE coalesces them toward the advisory size anyway.', g: 'Spark UI, <b>Environment</b> tab: spark.sql.shuffle.partitions.', v: 'Off: use the computed number.' },
  a_inputGB: { w: 'Bytes the job read.', c: 'Feeds the recommended executor count.', g: 'SQL tab, Scan node, <b>size of files read</b>; or the <b>Input</b> column on the Stages tab.', v: '', img: 'sql', col: 'size of files read' },
  a_shuffleGB: { w: 'Shuffle write of the stage before the widest join or aggregation.', c: 'Checked against spark.sql.shuffle.partitions and the advisory size.', g: 'Stages tab, <b>Shuffle Write</b> column.', v: '', img: 'job', col: 'the Shuffle Write column' },
  a_widestTasks: { w: 'Tasks in the widest stage.', c: 'Used for the recommendation when the input size is blank.', g: 'Stages tab, <b>Tasks: Succeeded/Total</b>.', v: '', img: 'job', col: 'the Tasks column' },
  a_spillMemGB: { w: 'Total Spill (Memory) of the worst stage.', c: 'Any spill adds a finding with more memory per task or more partitions.', g: 'Stage page: the totals line at the top shows <b>Spill (Memory)</b>; or the Spill columns on the Stages tab.', v: '0 when memory is enough.', img: 'stage', col: 'Spill (Memory)' },
  a_spillDiskGB: { w: 'Total Spill (Disk) of the worst stage.', c: 'Above 10 GB the spill finding becomes Medium.', g: 'Stage page totals: <b>Spill (Disk)</b>.', v: '0 when memory is enough.', img: 'stage', col: 'Spill (Disk)' },
  a_gcPct: { w: 'GC time as a percent of task time.', c: '10% or more adds a GC finding (Assumption threshold).', g: 'Executors tab, <b>Task Time (GC Time)</b>: GC / task time x 100. Or the stage Summary Metrics: GC Time / Duration.', v: 'Under 5% is healthy.', img: 'exe', col: 'Task Time (GC Time)' },
  a_medianTaskSec: { w: 'Median task duration in the widest stage.', c: 'With the max, gives the skew ratio.', g: 'Stage page, Summary Metrics, <b>Duration</b>, <b>Median</b>.', v: '', img: 'stage', col: 'Duration, Median' },
  a_maxTaskSec: { w: 'Slowest task in the widest stage.', c: 'Max / median of 5x or more adds a skew finding.', g: 'Stage page, Summary Metrics, <b>Duration</b>, <b>Max</b>.', v: '', img: 'stage', col: 'Duration, Max' },
  a_killedYarn: { w: 'The executor process went over its container size and YARN killed it.', c: 'Adds a High finding: raise overhead, not the heap.', g: 'Driver log or YARN diagnostics: search for "Container killed by YARN for exceeding" (memory limits). <code>yarn logs -applicationId &lt;app-id&gt;</code> collects the logs.', v: '' },
  a_oomKilled: { w: 'The kernel killed an executor container on Kubernetes for passing its memory limit.', c: 'Adds a High finding: raise overhead first.', g: '<code>kubectl describe pod &lt;executor-pod&gt; -n &lt;namespace&gt;</code>: Last State Terminated, Reason <b>OOMKilled</b>, exit code 137.', v: '' },
  a_javaOom: { w: 'The JVM heap filled up.', c: 'Adds a High finding: more memory per task or more partitions.', g: 'Executors tab, <b>stderr</b> link of a failed executor: java.lang.OutOfMemoryError: Java heap space. Failed tasks on the stage page show the same reason.', v: '', img: 'exe', col: 'the stderr log links' },
  a_fetchFailed: { w: 'A task could not read shuffle output from another executor.', c: 'Adds a finding: fix executor deaths first and keep shuffle data available.', g: 'Stages tab, failed stages: the failure reason shows FetchFailedException; the stage is retried.', v: '' }
};
var GENERIC_WHY = 'Not a documented Spark, YARN or Kubernetes rule. Change it to match your job, and measure it where this panel says how.';

/* ---------- fields ---------- */
var TAGS = { a: ['a', 'Assumption'], d: ['d', 'Default'], y: ['y', 'Your cluster'], g: ['g', 'Your goal'] };
var MACH = Object.keys(C.MACHINES).map(function (k) { return [k, k + ' (' + C.MACHINES[k][0] + ' vCPU, ' + C.MACHINES[k][1] + ' GB)']; }).concat([['custom', 'Custom']]);
var isEst = function (s) { return s.mode !== 'measured'; }, isMeas = function (s) { return s.mode === 'measured'; };
var F = {
  inputGB: { l: 'Input read (on disk)', u: 'GB', h: 'What the job reads, compressed, after partition pruning.', min: 0, max: 1e7, slider: { log: true, min: -1, max: 5 } },
  format: { l: 'File format', opts: [['columnar', 'Parquet / ORC'], ['text', 'CSV / JSON'], ['avro', 'Avro']] },
  shuffleGB: { l: 'Largest shuffle', u: 'GB', ph: 'same as input', opt: true, min: 0, h: 'Shuffle Write before the widest join or aggregation.' },
  skew: { l: 'Skew (max / median)', u: 'x', step: 0.5, min: 1, max: 1000, h: '1 means even partitions.', slider: { min: 1, max: 20, step: 0.5 } },
  expansion: { l: 'In-memory expansion', u: 'x', t: 'a', step: 0.5, min: 0.1, max: 50, h: 'Memory bytes per disk byte.' },
  scanHeavy: { l: 'My scan stage also aggregates or sorts', chk: true, h: 'Counts the input split in the memory need.' },
  cacheGB: { l: 'Cached data (in memory)', u: 'GB', min: 0, h: 'Storage tab, Size in Memory. 0 if nothing is cached.' },
  mTasks: { l: 'Tasks in the widest stage', u: 'tasks', min: 1, int: true, opt: true, ph: 'computed' },
  mMedianSec: { l: 'Median task duration', u: 's', min: 0, opt: true, ph: 'unknown' },
  mMaxSec: { l: 'Max task duration', u: 's', min: 0, opt: true, ph: 'unknown' },
  mPeakMedMB: { l: 'Peak Execution Memory, median', u: 'MB', min: 0, opt: true, ph: 'unknown' },
  mPeakMaxMB: { l: 'Peak Execution Memory, max', u: 'MB', min: 0, opt: true, ph: 'unknown', h: 'The key number: memory = this x headroom.' },
  mSpillMemMB: { l: 'Spill (memory), max', u: 'MB', min: 0, opt: true, ph: '0' },
  mSpillDiskMB: { l: 'Spill (disk), max', u: 'MB', min: 0, opt: true, ph: '0' },
  mGcSec: { l: 'GC Time, median', u: 's', min: 0, opt: true, ph: 'unknown' },
  mShuffleReadGB: { l: 'Shuffle Read of the stage', u: 'GB', min: 0, opt: true, ph: 'from step 1' },
  headroom: { l: 'Headroom on measured peak', u: 'x', t: 'a', step: 0.1, min: 1, max: 5 },
  waves: { l: 'Rounds of tasks (waves)', u: 'x', t: 'a', step: 1, min: 1, max: 100, slider: { min: 1, max: 10, step: 1 }, h: 'Fewer rounds: more executors, shorter stage.' },
  targetStageMin: { l: 'Target time for the widest stage', u: 'min', t: 'g', step: 1, min: 0.1, max: 10000, slider: { min: 1, max: 60, step: 1 } },
  medianTaskSec: { l: 'Measured median task time', u: 's', min: 0, opt: true, ph: 'unknown', h: 'Optional. Needed for the target-time goal.' },
  lang: { l: 'Language', opts: [['jvm', 'Scala / Java / SQL'], ['pydf', 'PySpark, DataFrame only'], ['pyudf', 'PySpark with Python or pandas UDFs']] },
  cores: { l: 'Cores per executor', u: 'cores', t: 'a', step: 1, min: 1, max: 64, int: true, opt: true, ph: 'auto: fit the node', slider: { min: 1, max: 16, step: 1 }, h: 'Blank: chosen to fill the node. 4 to 5 is common practice.' },
  memMode: { l: 'Heap size', opts: [['node', 'Use the node fully'], ['derive', 'Minimum memory (from the data)'], ['perCore', 'Fixed memory per core']] },
  memPerCoreGB: { l: 'Heap per core', u: 'GB', t: 'a', step: 0.5, min: 0.25, max: 64 },
  pythonPerCoreMB: { l: 'Python memory per core', u: 'MB', t: 'a', step: 128, min: 0, max: 65536, h: 'spark.executor.pyspark.memory = this x cores.' },
  deployMode: { l: 'Deploy mode', opts: [['cluster', 'cluster'], ['client', 'client']] },
  driverMemGB: { l: 'Driver heap', u: 'GB', t: 'a', step: 1, min: 0.5, max: 256 },
  driverCores: { l: 'Driver cores', u: 'cores', t: 'a', step: 1, min: 1, max: 64, int: true },
  yarnMaxAllocMB: { l: 'Max container memory', u: 'MB', opt: true, ph: 'whole node', step: 1024, min: 512, h: 'yarn.scheduler.maximum-allocation-mb. Blank: the whole node (Assumption; Hadoop\'s own default is 8192).' },
  yarnMaxVcores: { l: 'Max container vcores', u: 'vcores', opt: true, ph: 'whole node', min: 1, int: true, h: 'yarn.scheduler.maximum-allocation-vcores. Blank: the whole node (Assumption; Hadoop\'s own default is 4).' },
  yarnMinAllocMB: { l: 'Container step', u: 'MB', t: 'd', step: 512, min: 1, h: 'yarn.scheduler.minimum-allocation-mb' },
  nmMemMB: { l: 'NodeManager memory', u: 'MB', t: 'y', step: 1024, min: 512, h: 'yarn.nodemanager.resource.memory-mb' },
  nmVcores: { l: 'NodeManager vcores', u: 'vcores', t: 'y', min: 1, int: true, h: 'yarn.nodemanager.resource.cpu-vcores' },
  nodeCores: { l: 'Cores per node', u: 'cores', t: 'y', min: 1, max: 1024, int: true, h: 'The physical machine: nproc on a worker.' },
  nodeMemGB: { l: 'RAM per node', u: 'GB', t: 'y', min: 1, max: 24576, h: 'The physical machine: free -g on a worker.' },
  reserveCores: { l: 'Reserved for OS and daemons', u: 'cores', t: 'a', min: 0, max: 64, step: 1, h: 'Cores YARN does not offer.' },
  reserveMemGB: { l: 'Reserved memory', u: 'GB', t: 'a', min: 0, max: 4096, opt: true, ph: 'auto', h: 'Blank: max(10% of RAM, 4 GB).' },
  calc: { l: 'Resource calculator', opts: [['memory', 'Default (memory only)'], ['dominant', 'Dominant (memory + CPU)']] },
  queueCores: { l: 'Queue max vcores', u: 'vcores', t: 'y', opt: true, min: 0, ph: 'none' },
  queueMemGB: { l: 'Queue max memory', u: 'GB', t: 'y', opt: true, min: 0, ph: 'none' },
  k8sNodeCpu: { l: 'Node allocatable CPU', u: 'CPU', t: 'y', step: 0.01, min: 0.5, h: 'kubectl describe node, Allocatable, cpu.' },
  k8sNodeMemGB: { l: 'Node allocatable memory', u: 'GB', t: 'y', step: 1, min: 1, h: 'kubectl describe node, Allocatable, memory.' },
  nsCpu: { l: 'Namespace quota requests.cpu', u: 'CPU', t: 'y', opt: true, min: 0, ph: 'none' },
  nsMemGB: { l: 'Namespace quota requests.memory', u: 'GB', t: 'y', opt: true, min: 0, ph: 'none' },
  k8sLimits: { l: 'Set CPU limit = cores', chk: true },
  machine: { l: 'Worker machine type', opts: MACH },
  customVcpu: { l: 'Custom vCPU', u: 'vCPU', min: 1, int: true },
  customMemGB: { l: 'Custom memory', u: 'GB', min: 1 },
  gcpYarnShare: { l: 'Share of memory for YARN', u: 'x', t: 'a', step: 0.05, min: 0.1, max: 1 },
  maxWorkers: { l: 'Max workers (autoscaling)', u: 'nodes', t: 'y', opt: true, min: 0, ph: 'none' },
  maxPartitionMB: { l: 'spark.sql.files.maxPartitionBytes', u: 'MB', t: 'd', min: 1 },
  advisoryMB: { l: 'spark.sql.adaptive.advisoryPartitionSizeInBytes', u: 'MB', t: 'd', min: 1 },
  memoryFraction: { l: 'spark.memory.fraction', u: '', t: 'd', step: 0.05, min: 0.05, max: 0.95 },
  storageFraction: { l: 'spark.memory.storageFraction', u: '', t: 'd', step: 0.05, min: 0, max: 1 },
  overheadFactor: { l: 'spark.executor.memoryOverheadFactor', u: '', opt: true, ph: 'auto', step: 0.05, min: 0, max: 5, h: 'Blank: 0.10, or 0.40 for Python on Kubernetes.' },
  minOverheadMB: { l: 'spark.executor.minMemoryOverhead', u: 'MB', t: 'd', min: 0 },
  offHeapMB: { l: 'Off-heap size', u: 'MB', min: 0, h: 'spark.memory.offHeap.size; 0 = off (default).' },
  minShuffle200: { l: 'Keep at least 200 shuffle partitions', chk: true }
};
Object.keys(F).forEach(function (k) { F[k].id = k; });
function fld(id, extra) { return Object.assign({}, F[id], extra || {}); }
var STEPS = [
  { k: 'data', n: 1, t: 'Data', sub: 'What the job reads and shuffles' },
  { k: 'job', n: 2, t: 'Job and goal', sub: 'How it runs and what decides the executor count' },
  { k: 'cluster', n: 3, t: 'Cluster', sub: 'Your platform limits and share' }
];
var GROUPS = {
  dataEst: ['inputGB', 'format', 'shuffleGB', 'skew', 'expansion', 'scanHeavy', 'cacheGB'],
  dataMeas: ['mTasks', 'mMedianSec', 'mMaxSec', 'mPeakMedMB', 'mPeakMaxMB', 'mSpillMemMB', 'mSpillDiskMB', 'mGcSec', 'mShuffleReadGB', 'headroom', 'cacheGB'],
  job: [['waves', function (s) { return s.goal === 'waves'; }], ['targetStageMin', function (s) { return s.goal === 'time'; }], ['medianTaskSec', isEst], 'lang', 'cores', 'memMode',
    ['memPerCoreGB', function (s) { return s.memMode === 'perCore'; }], ['pythonPerCoreMB', function (s) { return s.lang !== 'jvm'; }],
    ['deployMode', function (s) { return s.platform !== 'k8s'; }], 'driverMemGB', 'driverCores'],
  yarn: ['calc', 'queueCores', 'queueMemGB'],
  k8s: ['nsCpu', 'nsMemGB', 'k8sLimits'],
  gcp: ['calc', 'maxWorkers'],
  limYarn: ['yarnMaxAllocMB', 'yarnMaxVcores', 'yarnMinAllocMB'],
  limGcp: [['yarnMinAllocMB', null, { t: 'a', info: 'yarnMinAllocMB_gcp', h: 'Hadoop default; check your cluster.' }]],
  nodeSize: ['nodeCores', 'nodeMemGB'],
  nodeGcp: ['machine', ['customVcpu', function (s) { return s.machine === 'custom'; }], ['customMemGB', function (s) { return s.machine === 'custom'; }], 'gcpYarnShare'],
  resYarn: ['reserveCores', 'reserveMemGB'],
  resK8s: [['reserveCores', null, { u: 'CPU', step: 0.25, info: 'reserveCores_k8s', l: 'Reserved CPU (kubelet and system)', h: 'Capacity minus Allocatable.' }], ['reserveMemGB', null, { info: 'reserveMemGB_k8s', h: 'Blank: 10% of memory.' }]],
  dirYarn: ['nmVcores', 'nmMemMB'],
  dirK8s: ['k8sNodeCpu', 'k8sNodeMemGB'],
  adv: ['maxPartitionMB', 'advisoryMB', 'memoryFraction', 'storageFraction', 'overheadFactor', 'minOverheadMB', 'offHeapMB', 'minShuffle200']
};
var STEP_OF = {};
['dataEst', 'dataMeas'].forEach(function (g) { GROUPS[g].forEach(function (k) { STEP_OF[k] = 'data'; }); });
GROUPS.job.forEach(function (k) { STEP_OF[Array.isArray(k) ? k[0] : k] = 'job'; });
['yarn', 'k8s', 'gcp', 'limYarn', 'limGcp', 'nodeSize', 'nodeGcp', 'resYarn', 'resK8s', 'dirYarn', 'dirK8s'].forEach(function (g) { GROUPS[g].forEach(function (k) { STEP_OF[Array.isArray(k) ? k[0] : k] = 'cluster'; }); });
var STR = { platform: 1, format: 1, lang: 1, memMode: 1, deployMode: 1, calc: 1, machine: 1, goal: 1, mode: 1, nodeSpec: 1 };
var BOOL = { scanHeavy: 1, k8sLimits: 1, minShuffle200: 1 };
var PLATFORM_KEYS = ['cores', 'yarnMaxAllocMB', 'yarnMaxVcores', 'yarnMinAllocMB', 'nmMemMB', 'nmVcores', 'calc', 'queueCores', 'queueMemGB', 'k8sNodeCpu', 'k8sNodeMemGB', 'nsCpu', 'nsMemGB', 'k8sLimits', 'machine', 'customVcpu', 'customMemGB', 'gcpYarnShare', 'maxWorkers', 'nodeSpec', 'nodeCores', 'nodeMemGB', 'reserveCores', 'reserveMemGB'];

/* ---------- state: URL hash first, then local storage, then defaults ---------- */
function fresh(p) { var s = C.defaults(p || 'yarn'); s.expansion = A.expansion.columnar; s.pythonPerCoreMB = A.pythonPerCoreMB.pydf; return s; }
function baseFor(s) { var b = fresh(s.platform); b.expansion = A.expansion[s.format] || b.expansion; b.pythonPerCoreMB = A.pythonPerCoreMB[s.lang] || 0; return b; }
function encodeState(s) {
  var b = baseFor(s), parts = ['p=' + s.platform];
  Object.keys(b).forEach(function (k) {
    if (k === 'platform' || s[k] === b[k]) return;
    var v = s[k]; parts.push(k + '=' + encodeURIComponent(v == null ? '' : v === true ? '1' : v === false ? '0' : v));
  });
  return parts.join('&');
}
function decodeState(h) {
  var kv = {}; h.split('&').forEach(function (p) { var i = p.indexOf('='); if (i > 0) kv[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); });
  if (!kv.p || !PNAME[kv.p]) return null;
  var s = fresh(kv.p);
  if (kv.format && A.expansion[kv.format]) s.expansion = A.expansion[kv.format];
  if (kv.lang) s.pythonPerCoreMB = A.pythonPerCoreMB[kv.lang] || 0;
  Object.keys(kv).forEach(function (k) {
    if (k === 'p' || k === 'tab' || !(k in s)) return;
    var v = kv[k];
    s[k] = STR[k] ? v : BOOL[k] ? v === '1' : v === '' ? null : (isFinite(parseFloat(v)) ? parseFloat(v) : s[k]);
  });
  return { s: s, tab: kv.tab };
}
var state = fresh('yarn'), startTab = null, touched = {};
(function load() {
  var h = location.hash.replace(/^#/, '');
  if (h === 'analyze') { startTab = 'an'; h = ''; }
  var d = h ? decodeState(h) : null;
  if (d) { state = d.s; startTab = d.tab || null; STEPS.forEach(function (st) { touched[st.k] = 1; }); return; }
  try { var saved = JSON.parse(localStorage.getItem('sparkcalc:state') || 'null'); if (saved && saved.platform && PNAME[saved.platform]) {
    // Saved before the node-fit default: drop the old default cores and heap mode so the new defaults apply.
    if (localStorage.getItem('sparkcalc:v') !== '2') { if (saved.cores === 4) delete saved.cores; if (saved.memMode === 'derive') delete saved.memMode; }
    state = Object.assign(fresh(saved.platform), saved);
  } } catch (e) {}
  try { localStorage.setItem('sparkcalc:v', '2'); } catch (e) {}
})();

/* ---------- validation ---------- */
function validate(f, raw) {
  if (raw === '' || raw == null) return f.opt ? { v: null } : { e: 'Enter a value.' };
  var v = parseFloat(raw);
  if (!isFinite(v)) return { e: 'Enter a number.' };
  if (f.min != null && v < f.min) return { e: 'Use at least ' + f.min + (f.u ? ' ' + f.u : '') + '.' };
  if (f.max != null && v > f.max) return { e: 'Use at most ' + f.max + (f.u ? ' ' + f.u : '') + '.' };
  if (f.int && v !== Math.floor(v)) return { e: 'Use a whole number.' };
  return { v: v };
}

/* ---------- rendering inputs ---------- */
function niceLog(x) { var v = Math.pow(10, x); var p = Math.pow(10, Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p; }
function sliderPos(f, v) { if (v == null) return f.slider.min; return f.slider.log ? Math.log10(Math.max(Math.pow(10, f.slider.min), v)) : v; }
function tagHtml(f) {
  if (!f.t) return '';
  var t = TAGS[f.t];
  return f.t === 'a' ? '<button type="button" class="tag a" data-info="' + (f.info || f.id) + '" data-why="1" title="Why this is an assumption">' + t[1] + '</button>' : '<span class="tag ' + t[0] + '">' + t[1] + '</span>';
}
function infoBtn(key, label) { return '<button type="button" class="ib" data-info="' + key + '" aria-label="About ' + esc(label) + '" aria-expanded="false">' + IC.info + '</button>'; }
function fieldHtml(f, v, attr, idp) {
  var id = (idp || 'i-') + f.id, a = (attr || 'data-k') + '="' + f.id + '"', ctl, info = f.info || f.id, hint = f.h ? '<div class="h" id="' + id + '-h">' + esc(f.h) + '</div>' : '';
  var lab = '<div class="lab"><label for="' + id + '">' + esc(f.l) + '</label>' + tagHtml(f) + infoBtn(info, f.l) + '</div>';
  if (f.opts) ctl = '<select id="' + id + '" ' + a + '>' + f.opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(v) === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
  else if (f.chk) ctl = '<input type="checkbox" id="' + id + '" ' + a + (v ? ' checked' : '') + (f.h ? ' aria-describedby="' + id + '-h"' : '') + '>';
  else ctl = '<input type="number" inputmode="decimal" step="' + (f.step || 'any') + '"' + (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') + ' id="' + id + '" ' + a + ' value="' + (v == null ? '' : v) + '"' + (f.ph ? ' placeholder="' + esc(f.ph) + '"' : '') + ' aria-describedby="' + id + '-e' + (f.h ? ' ' + id + '-h' : '') + '">' + (f.u ? '<span class="u">' + esc(f.u) + '</span>' : '');
  var range = f.slider ? '<input type="range" tabindex="-1" aria-hidden="true" data-range="' + f.id + '" min="' + f.slider.min + '" max="' + f.slider.max + '" step="' + (f.slider.log ? 0.01 : f.slider.step || 1) + '" value="' + sliderPos(f, v) + '">' : '';
  return '<div class="f" data-f="' + f.id + '">' + lab + '<div class="ctl">' + ctl + '</div>' + range + hint + '<div class="err" id="' + id + '-e" aria-live="polite"></div></div>';
}
function groupHtml(list) {
  return list.map(function (it) {
    var id = Array.isArray(it) ? it[0] : it, when = Array.isArray(it) ? it[1] : null, extra = Array.isArray(it) ? it[2] : null;
    if (when && !when(state)) return '';
    return fieldHtml(fld(id, extra), state[id]);
  }).join('');
}
function segHtml(attr, cur, opts, label) {
  return '<div class="seg" role="group" aria-label="' + label + '">' + opts.map(function (o) { return '<button type="button" ' + attr + '="' + o[0] + '" aria-pressed="' + (cur === o[0]) + '">' + esc(o[1]) + '</button>'; }).join('') + '</div>';
}
var GOALS = [['waves', 'Rounds of tasks', 'Executors from how many rounds the widest stage may take.', IC.layers], ['time', 'Target stage time', 'Executors to finish the widest stage in time.', IC.clock], ['quota', 'Fit my quota', 'As many executors as your queue or namespace allows.', IC.box]];
function renderInputs() {
  var h = '';
  STEPS.forEach(function (st) {
    var body = '';
    if (st.k === 'data') {
      body += '<div class="subseg">' + segHtml('data-mode', state.mode, [['estimate', 'Estimate from data sizes'], ['measured', 'I ran it before (measured)']], 'Sizing mode') + '</div>';
      body += '<p class="tip-best"><b>Best:</b> start from an estimate, run once, then switch to Measured and refine. ' + infoBtn('mode', 'sizing mode') + '</p>';
      body += groupHtml(state.mode === 'measured' ? GROUPS.dataMeas : GROUPS.dataEst);
    } else if (st.k === 'job') {
      body += '<div class="goalhead">Sizing goal ' + infoBtn('goal', 'sizing goal') + '</div><div class="goals" role="radiogroup" aria-label="Sizing goal">' + GOALS.map(function (g) {
        return '<label class="gcard"><input type="radio" name="goal" value="' + g[0] + '"' + (state.goal === g[0] ? ' checked' : '') + '>' + g[3] + '<b>' + g[1] + '</b><span>' + g[2] + '</span></label>';
      }).join('') + '</div>';
      if (state.goal === 'quota') body += '<p class="note-q">Enter your ' + (state.platform === 'k8s' ? 'namespace quota' : state.platform === 'gcp' ? 'max workers' : 'queue maximum') + ' in step 3.</p>';
      if (state.goal === 'time' && state.mode !== 'measured') body += '<p class="note-q">This goal needs a measured median task time (below), or switch step 1 to Measured.</p>';
      body += groupHtml(GROUPS.job);
    } else {
      body += '<div class="subseg">' + segHtml('data-p', state.platform, [['yarn', 'YARN'], ['k8s', 'Kubernetes'], ['gcp', 'Google Cloud']], 'Platform') + '</div>';
      body += nodeCardHtml();
      body += '<div class="goalhead" style="font-size:12.5px;color:var(--muted)">Your share of ' + PNAME[state.platform] + ' ' + infoBtn('platform', 'platform') + '</div>';
      body += groupHtml(GROUPS[state.platform]);
      if (state.platform !== 'k8s') {
        var yl = state.platform === 'yarn';
        body += '<details class="lim"' + (renderInputs.limOpen ? ' open' : '') + '><summary>Advanced limits <small id="limSum"></small></summary>' + groupHtml(yl ? GROUPS.limYarn : GROUPS.limGcp) +
          (yl ? '<div class="row"><button type="button" class="btn" data-matchnode>' + IC.wand + 'Max container = whole node</button></div><p class="note">Sets yarn.scheduler.maximum-allocation-mb and -vcores to the NodeManager size, as many clusters do. Use it only if your cluster has the same settings.</p>' : '') + '</details>';
      }
    }
    h += '<section class="card step" data-step="' + st.k + '" aria-labelledby="st-' + st.k + '"><div class="sh"><span class="num" aria-hidden="true">' + st.n + '</span><div><h2 id="st-' + st.k + '">' + st.t + '<span class="sr" data-done-sr></span></h2><p>' + st.sub + '</p></div></div>' + body + '</section>';
  });
  h += '<div class="card"><details class="adv"' + (renderInputs.advOpen ? ' open' : '') + '><summary>Spark settings used (advanced)</summary>' + groupHtml(GROUPS.adv) + '</details></div>';
  $('#inputs').innerHTML = h;
  syncPlatformButtons();
  updateSteps();
}
var SIZES = C.NODE_SIZES;
function nodeCardHtml() {
  var p = state.platform, h = '<div class="nodecard"><div class="nch">' + IC.server + '<b>Worker node</b>' + infoBtn('worker', 'worker node') + '<span class="sub">The baseline: executors are cut from what one machine has left after the OS and daemons.</span></div>';
  if (p === 'gcp') h += groupHtml(GROUPS.nodeGcp);
  else {
    var cur = SIZES.filter(function (z) { return z[0] === state.nodeCores && z[1] === state.nodeMemGB; })[0];
    h += '<div class="sizes" role="group" aria-label="Common node sizes">' + SIZES.map(function (z) { return '<button type="button" data-size="' + z[0] + ',' + z[1] + '" aria-pressed="' + (cur === z) + '">' + z[0] + ' cores / ' + z[1] + ' GB</button>'; }).join('') +
      '<button type="button" data-size="custom" aria-pressed="' + !cur + '">Custom</button></div>';
    h += groupHtml(GROUPS.nodeSize);
    h += '<div class="subseg">' + segHtml('data-nodespec', state.nodeSpec === 'direct' ? 'direct' : 'derive', [['derive', 'Machine size minus a reserve'], ['direct', p === 'k8s' ? 'I know node Allocatable' : 'I know my NodeManager settings']], 'How to find what executors can use') + '</div>';
    h += state.nodeSpec === 'direct' ? groupHtml(p === 'k8s' ? GROUPS.dirK8s : GROUPS.dirYarn) : groupHtml(p === 'k8s' ? GROUPS.resK8s : GROUPS.resYarn);
  }
  return h + '<p class="avail" id="availLine" aria-live="polite"></p></div>';
}
function updateSteps() {
  $$('#inputs .step').forEach(function (el) {
    var k = el.getAttribute('data-step'), ok = !el.querySelector('.f.bad') && touched[k];
    el.classList.toggle('done', !!ok);
    $('.num', el).innerHTML = ok ? IC.check : STEPS.filter(function (s) { return s.k === k; })[0].n;
    $('[data-done-sr]', el).textContent = ok ? ' (complete)' : '';
  });
}
function syncPlatformButtons() { $$('[data-p]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-p') === state.platform)); }); }
function flash(keys) {
  keys.forEach(function (k) { $$('#inputs [data-f="' + k + '"]').forEach(function (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }); });
}
function rerender(focusId) {
  var adv = $('#inputs details.adv'); renderInputs.advOpen = adv ? adv.open : false;
  var lim = $('#inputs details.lim'); if (lim) renderInputs.limOpen = lim.open;
  renderInputs();
  if (focusId && document.getElementById(focusId)) document.getElementById(focusId).focus();
}

/* ---------- input events ---------- */
var STRUCT = { format: 1, lang: 1, memMode: 1, machine: 1, nodeCores: 1, nodeMemGB: 1 };
function setVal(k, v, opts) {
  if (state[k] === v) return false;
  state[k] = v; touched[STEP_OF[k] || 'adv'] = 1;
  if (k === 'format') { state.expansion = A.expansion[v]; }
  if (k === 'lang') { state.pythonPerCoreMB = A.pythonPerCoreMB[v]; }
  return true;
}
function onInput(ev) {
  var el = ev.target;
  if (el.name === 'goal') { if (setVal('goal', el.value)) { touched.job = 1; rerender(); compute(); var r = $('#inputs input[name=goal]:checked'); if (r) r.focus(); } return; }
  var rk = el.getAttribute('data-range');
  if (rk) {
    var f = F[rk], v = f.slider.log ? niceLog(parseFloat(el.value)) : parseFloat(el.value);
    var num = document.getElementById('i-' + rk); if (num) num.value = v;
    clearErr(rk); if (setVal(rk, v)) compute(); return;
  }
  var k = el.getAttribute('data-k'); if (!k) return;
  if (ev.type === 'input' && el.tagName === 'SELECT') return;
  var fd = F[k], val;
  if (el.type === 'checkbox') val = el.checked;
  else if (el.tagName === 'SELECT') val = el.value;
  else {
    var res = validate(fd, el.value), row = el.closest('.f');
    if (res.e) { row.classList.add('bad'); el.setAttribute('aria-invalid', 'true'); $('.err', row).textContent = res.e; updateSteps(); return; }
    clearErr(k); val = res.v;
    var rg = $('#inputs [data-range="' + k + '"]'); if (rg) rg.value = sliderPos(fd, val);
  }
  if (!setVal(k, val)) { updateSteps(); return; }
  if (STRUCT[k] && ev.type === 'change') {
    rerender(el.id);
    if (k === 'format') flash(['expansion']);
    if (k === 'lang') flash(['pythonPerCoreMB']);
  }
  compute();
}
function clearErr(k) {
  $$('#inputs [data-f="' + k + '"]').forEach(function (row) { row.classList.remove('bad'); var i = $('input[type=number]', row); if (i) i.removeAttribute('aria-invalid'); $('.err', row).textContent = ''; });
  updateSteps();
}
$('#inputs').addEventListener('input', onInput);
$('#inputs').addEventListener('change', onInput);
$('#inputs').addEventListener('click', function (e) {
  var m = e.target.closest('[data-mode]');
  if (m) { var v = m.getAttribute('data-mode'); if (setVal('mode', v)) { touched.data = 1; rerender(); compute(); var b = $('#inputs [data-mode="' + v + '"]'); if (b) b.focus(); } return; }
  var z = e.target.closest('[data-size]');
  if (z) {
    var zv = z.getAttribute('data-size');
    if (zv === 'custom') { var nc = document.getElementById('i-nodeCores'); if (nc) { nc.focus(); nc.select(); } return; }
    var pr = zv.split(',').map(Number); state.nodeCores = pr[0]; state.nodeMemGB = pr[1]; touched.cluster = 1;
    rerender(); compute(); flash(['nodeCores', 'nodeMemGB']); var zb = $('#inputs [data-size="' + zv + '"]'); if (zb) zb.focus(); return;
  }
  var ns = e.target.closest('[data-nodespec]');
  if (ns) {
    var nv = ns.getAttribute('data-nodespec'); if (state.nodeSpec === nv) return;
    // Switching to direct entry starts from the values derived so far, so the result does not jump.
    if (nv === 'direct' && last) {
      var L = last.limits;
      if (state.platform === 'k8s') { state.k8sNodeCpu = L.nodeCores; state.k8sNodeMemGB = Math.round(L.nodeMemMiB / 1024 * 100) / 100; }
      else { state.nmVcores = L.nodeCores; state.nmMemMB = Math.round(L.nodeMemMiB); }
    }
    state.nodeSpec = nv; touched.cluster = 1; rerender(); compute();
    flash(nv === 'direct' ? (state.platform === 'k8s' ? ['k8sNodeCpu', 'k8sNodeMemGB'] : ['nmVcores', 'nmMemMB']) : ['reserveCores', 'reserveMemGB']);
    var nb = $('#inputs [data-nodespec="' + nv + '"]'); if (nb) nb.focus(); return;
  }
  if (e.target.closest('[data-matchnode]') && last) {
    state.yarnMaxAllocMB = Math.round(last.limits.nodeMemMiB); state.yarnMaxVcores = Math.max(1, Math.floor(last.limits.nodeCores)); touched.cluster = 1;
    rerender(); compute(); flash(['yarnMaxAllocMB', 'yarnMaxVcores']); toast('Max container set to the NodeManager size');
  }
});
function setPlatform(p) {
  if (p === state.platform || !PNAME[p]) return;
  var d = fresh(p);
  PLATFORM_KEYS.forEach(function (k) { state[k] = d[k]; });
  state.platform = p; touched.cluster = 1;
  var foc = document.activeElement && document.activeElement.getAttribute('data-p') && document.activeElement.closest('#inputs');
  rerender(); compute();
  if (foc) { var b = $('#inputs [data-p="' + p + '"]'); if (b) b.focus(); }
  if (!$('#panel-an').hidden) analyzeNow();
}
document.addEventListener('click', function (e) { var b = e.target.closest('[data-p]'); if (b) setPlatform(b.getAttribute('data-p')); });

/* ---------- presets, reset, share ---------- */
var PRESETS = [
  { t: 'Small job 5 GB', s: { mode: 'estimate', goal: 'waves', inputGB: 5, shuffleGB: 2, format: 'columnar', skew: 1, cacheGB: 0, lang: 'pydf', cores: null, waves: 2, scanHeavy: false } },
  { t: 'Daily ETL 100 GB', s: { mode: 'estimate', goal: 'waves', inputGB: 100, shuffleGB: 40, format: 'columnar', skew: 1.5, cacheGB: 0, lang: 'pydf', cores: null, waves: 2, scanHeavy: false } },
  { t: 'Large join 2 TB with skew', s: { mode: 'estimate', goal: 'waves', inputGB: 2048, shuffleGB: 1500, format: 'columnar', skew: 4, cacheGB: 0, lang: 'jvm', cores: null, waves: 3, scanHeavy: false } },
  { t: 'PySpark with Python UDFs', s: { mode: 'estimate', goal: 'waves', inputGB: 50, shuffleGB: 20, format: 'columnar', skew: 1, cacheGB: 0, lang: 'pyudf', pythonPerCoreMB: 512, cores: null, waves: 2, scanHeavy: false } },
  { t: 'I ran it before (measured)', s: { mode: 'measured', goal: 'time', targetStageMin: 10, lang: 'pydf', cores: null, mTasks: 1600, mMedianSec: 45, mMaxSec: 180, mPeakMedMB: 180, mPeakMaxMB: 480, mSpillMemMB: 250, mSpillDiskMB: 90, mGcSec: 4, mShuffleReadGB: 100, headroom: 1.3, cacheGB: 0 } }
];
$('#presets').innerHTML = '<span class="lbl">Start from</span>' + PRESETS.map(function (p, i) { return '<button type="button" class="chip" data-preset="' + i + '">' + (i === 4 ? IC.clock : IC.bolt) + esc(p.t) + '</button>'; }).join('');
$('#presets').addEventListener('click', function (e) {
  var b = e.target.closest('[data-preset]'); if (!b) return;
  var p = PRESETS[+b.getAttribute('data-preset')].s, changed = [];
  if (p.format) state.expansion = A.expansion[p.format];
  if (p.lang && p.pythonPerCoreMB == null) state.pythonPerCoreMB = A.pythonPerCoreMB[p.lang];
  Object.keys(p).forEach(function (k) { if (state[k] !== p[k]) { changed.push(k); state[k] = p[k]; } });
  STEPS.forEach(function (st) { touched[st.k] = 1; });
  rerender(); compute(); flash(changed);
  toast('Preset applied: ' + changed.length + ' input' + (changed.length === 1 ? '' : 's') + ' changed');
});
$('#resetBtn').addEventListener('click', function () {
  state = fresh(state.platform); touched = {};
  try { localStorage.removeItem('sparkcalc:state'); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
  rerender(); compute(); toast('Inputs reset to defaults');
});
$('#shareBtn').addEventListener('click', function () { writeHash(true); copyText(location.href, null, 'Link copied'); });
// A shared link opened in a tab that already shows this page only changes the hash: apply it.
window.addEventListener('hashchange', function () {
  var d = decodeState(location.hash.replace(/^#/, ''));
  if (!d) return;
  state = d.s; STEPS.forEach(function (st) { touched[st.k] = 1; });
  syncPlatformButtons(); rerender(); compute();
  if (d.tab === 'an' && $('#panel-an').hidden) { var b = [].find.call(document.querySelectorAll('button'), function (x) { return x.textContent.trim() === 'Analyze my config'; }); if (b) b.click(); }
});
var hashTimer;
function writeHash(now) {
  clearTimeout(hashTimer);
  var go = function () { var h = '#' + encodeState(state) + ($('#panel-an').hidden ? '' : '&tab=an'); if (location.hash !== h) history.replaceState(null, '', h); };
  if (now) go(); else hashTimer = setTimeout(go, 250);
}
var toastTimer;
function toast(m) { var t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1800); }

/* ---------- theme ---------- */
$('#themeBtn').addEventListener('click', function () {
  var cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  var nx = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', nx);
  try { localStorage.setItem('sparkcalc:theme', nx); } catch (e) {}
});

/* ---------- info panel ---------- */
var infoAnchor = null;
function openInfo(key, anchor, why) {
  var d = INFO[key]; if (!d) return;
  var f = F[key] || F[key.replace(/_(gcp|k8s)$/, '')] || {}, label = (key === 'reserveCores_k8s' ? 'Reserved CPU (kubelet and system)' : key === 'reserveMemGB_k8s' ? 'Reserved memory (kubelet, system, eviction)' : '') || f.l || (key === 'goal' ? 'Sizing goal' : key === 'nodefit' ? 'Filling one node' : key === 'worker' ? 'Worker node' : key === 'nodeSpec' ? 'Available for executors' : key === 'mode' ? 'Sizing mode' : key === 'platform' ? 'Platform' : (MET.concat(CHK.map(function (c) { return { id: c[0], l: c[1] }; })).filter(function (m) { return 'a_' + m.id === key; })[0] || {}).l || key);
  var isA = f.t === 'a' || key === 'yarnMinAllocMB_gcp' || why;
  var img = d.img ? IMG[d.img] : null;
  var h = '<div class="ih"><h3 id="infoT">' + esc(label) + '</h3><button type="button" class="x" data-close aria-label="Close">' + IC.x + '</button></div>' +
    (isA && (d.why || why) ? '<p class="why"><span class="tag a" style="margin:0 6px 0 0">Assumption</span>' + esc(d.why || GENERIC_WHY) + '</p>' : '') +
    '<h4>What it is</h4><p>' + esc(d.w) + '</p><h4>How it changes the result</h4><p>' + esc(d.c) + '</p><h4>How to get it</h4><p>' + d.g + '</p>' +
    (d.v ? '<h4>Typical values</h4><p>' + esc(d.v) + '</p>' : '') +
    (img ? '<figure><img src="' + img[0] + '" alt="' + esc(img[1]) + '" loading="lazy"><figcaption>Look at ' + esc(d.col) + '. Image: Apache Spark documentation, Apache License 2.0.</figcaption></figure>' : '');
  var box = $('#info');
  if (infoAnchor) infoAnchor.setAttribute('aria-expanded', 'false');
  box.innerHTML = h; box.hidden = false; infoAnchor = anchor;
  if (anchor && anchor.classList.contains('ib')) anchor.setAttribute('aria-expanded', 'true');
  var sheet = matchMedia('(max-width:640px)').matches;
  box.classList.toggle('sheet', sheet); $('#scrim').hidden = !sheet;
  if (!sheet && anchor) placeInfo();
  box.focus({ preventScroll: true });
}
function placeInfo() {
  var box = $('#info'), r = infoAnchor.getBoundingClientRect(), bw = box.offsetWidth, bh = box.offsetHeight, vw = document.documentElement.clientWidth, vh = innerHeight;
  var left = Math.min(Math.max(8, r.left - 24), vw - bw - 8), top = r.bottom + 8;
  if (top + bh > vh - 8 && r.top - bh - 8 > 8) top = r.top - bh - 8;
  top = Math.max(8, Math.min(top, vh - bh - 8));
  box.style.left = (left + scrollX) + 'px'; box.style.top = (top + scrollY) + 'px';
}
function closeInfo(restore) {
  var box = $('#info'); if (box.hidden) return;
  box.hidden = true; $('#scrim').hidden = true;
  if (infoAnchor) { infoAnchor.setAttribute('aria-expanded', 'false'); if (restore && document.contains(infoAnchor)) infoAnchor.focus(); }
  infoAnchor = null;
}
document.addEventListener('click', function (e) {
  var b = e.target.closest('[data-info]');
  if (b) { e.preventDefault(); if (infoAnchor === b && !$('#info').hidden) closeInfo(true); else openInfo(b.getAttribute('data-info'), b, b.hasAttribute('data-why')); return; }
  if (e.target.closest('[data-close]') || e.target.id === 'scrim') { closeInfo(true); return; }
  if (!$('#info').hidden && !e.target.closest('#info')) closeInfo(false);
});
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeInfo(true); hideTip(); } });
addEventListener('resize', function () { if (!$('#info').hidden && infoAnchor && !$('#info').classList.contains('sheet')) placeInfo(); });

/* ---------- tooltips on diagram segments ---------- */
var tipEl = $('#tip'), tipFor = null;
function showTip(t, x, y) {
  tipEl.textContent = t; tipEl.hidden = false;
  var w = tipEl.offsetWidth, h = tipEl.offsetHeight, vw = document.documentElement.clientWidth;
  tipEl.style.left = Math.min(Math.max(6, x + 12), vw - w - 6) + 'px';
  tipEl.style.top = (y - h - 12 < 6 ? y + 18 : y - h - 12) + 'px';
}
function hideTip() { tipEl.hidden = true; tipFor = null; }
document.addEventListener('pointermove', function (e) {
  if (e.pointerType === 'touch') return;
  var t = e.target.closest && e.target.closest('[data-tip]');
  if (t) { tipFor = t; showTip(t.getAttribute('data-tip'), e.clientX, e.clientY); } else if (tipFor) hideTip();
});
document.addEventListener('pointerdown', function (e) {
  if (e.pointerType !== 'touch') return;
  var t = e.target.closest && e.target.closest('[data-tip]');
  if (t) { var r = t.getBoundingClientRect(); tipFor = t; showTip(t.getAttribute('data-tip'), r.left + r.width / 2, r.top); } else hideTip();
});
addEventListener('scroll', function () { if (tipFor) hideTip(); }, true);

/* ---------- diagrams: drawn at the real pixel width, so text is never scaled below its size ---------- */
var SVGNS = 'http://www.w3.org/2000/svg';
function morph(svg, inner, w, h, label) {
  svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.setAttribute('aria-label', label);
  var tmp = document.createElementNS(SVGNS, 'svg'); tmp.innerHTML = inner;
  var old = {};
  $$('[data-k]', svg).forEach(function (e) { old[e.getAttribute('data-k')] = e; });
  [].slice.call(svg.childNodes).forEach(function (n) { if (!(n.nodeType === 1 && n.hasAttribute('data-k'))) svg.removeChild(n); });
  var seen = {};
  [].slice.call(tmp.childNodes).forEach(function (n) {
    var k = n.nodeType === 1 && n.getAttribute('data-k');
    if (k && old[k]) {
      var o = old[k]; seen[k] = 1;
      [].slice.call(o.attributes).forEach(function (a) { if (!n.hasAttribute(a.name)) o.removeAttribute(a.name); });
      [].slice.call(n.attributes).forEach(function (a) { if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value); });
    } else svg.appendChild(n);
  });
  Object.keys(old).forEach(function (k) { if (!seen[k]) old[k].remove(); });
}
function chartW(svg) { var p = svg.parentNode, cs = getComputedStyle(p); return Math.max(240, Math.floor(p.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))); }
function tx(x, y, s, o) { o = o || {}; return '<text x="' + x.toFixed(1) + '" y="' + y + '" font-size="' + (o.fs || 12) + '"' + (o.a ? ' text-anchor="' + o.a + '"' : '') + (o.b ? ' font-weight="700"' : '') + ' fill="' + (o.c || 'var(--muted)') + '" pointer-events="none">' + esc(s) + '</text>'; }
function fits(label, w, fs) { return label.length * (fs || 12) * 0.6 + 8 < w; }

var memSel = null, last = null;
function memSegs(r) {
  var u = r.memory, segs = [
    ['Reserved', D.reservedMiB, 'var(--s1)', 'Fixed 300 MB that Spark keeps for its own objects. Heaps below 450 MB (1.5 x this) are rejected.'],
    ['Storage', u.storage, 'var(--s2)', 'spark.memory.storageFraction of unified memory. Cached blocks here cannot be evicted by execution. Storage can borrow from execution when it is free.'],
    ['Execution', u.execution, 'var(--s3)', 'The rest of unified memory: shuffle, join, sort and aggregation buffers. Execution can also borrow free storage memory. With ' + r.cores + ' tasks busy each typically gets ' + H(r.share.typical) + ' (worst case ' + H(r.share.worst) + ').'],
    ['User', u.user, 'var(--s4)', '(heap - 300 MB) x (1 - spark.memory.fraction): your own objects, UDF data, Spark internal metadata. Not managed by Spark.'],
    ['Memory overhead', r.overhead, 'var(--s5)', 'Non-heap memory (spark.executor.memoryOverhead): outside the JVM heap, so Spark\'s memory manager never sees it. Holds JVM metaspace, thread stacks, network (Netty) buffers and other native memory' + (r.isPython && !r.pysparkMiB ? ', and the Python worker processes, because spark.executor.pyspark.memory is not set' : '') + '. Default max(' + r.factor + ' x heap, 384 MB). When the whole process goes over heap + overhead, YARN kills the container ("exceeding memory limits") or Kubernetes OOMKills the pod.', 1],
    ['Off-heap', r.offHeapMiB, 'var(--s6)', 'Non-heap memory (spark.memory.offHeap.size, needs spark.memory.offHeap.enabled=true): Spark-managed memory for execution and storage outside the JVM heap, so it adds no GC pressure. Added to the container request. Not set by default.', 1],
    ['PySpark memory', r.pysparkMiB, 'var(--s7)', 'Non-heap memory (spark.executor.pyspark.memory): a separate limit for the Python worker processes, added to the container request. Not set by default, in which case Python workers live in the memory overhead.', 1]
  ];
  memSegs.all = segs;
  segs = segs.filter(function (s) { return s[1] > 0; });
  if (r.container > r.containerRaw) segs.push(['Rounding', r.container - r.containerRaw, 'var(--hatch)', 'YARN rounds the request up to a multiple of yarn.scheduler.minimum-allocation-mb. You pay for it but Spark cannot use it.']);
  return segs;
}
function drawMem(r) {
  var svg = $('#svgMem'), W = chartW(svg), segs = memSegs(r), tot = segs.reduce(function (a, s) { return a + s[1]; }, 0), x = 0, out = '', lbl = '';
  segs.forEach(function (s, i) {
    var w = s[1] / tot * W, dim = memSel != null && memSel !== i ? ' class="dim"' : '';
    out += '<rect data-k="m-' + s[0] + '" data-i="' + i + '"' + dim + ' x="' + x.toFixed(1) + '" y="30" width="' + Math.max(1, w - 1.5).toFixed(1) + '" height="46" rx="4" fill="' + s[2] + '" data-tip="' + esc(s[0] + ': ' + H(s[1]) + '. ' + s[3]) + '"></rect>';
    var t = H(s[1]), dark = s[2] === 'var(--hatch)' || s[2] === 'var(--s1)';
    if (fits(t, w, 12)) lbl += tx(x + w / 2, 58, t, { a: 'middle', b: 1, c: dark ? 'var(--ink)' : 'var(--on)' });
    x += w;
  });
  var heapW = r.heap / tot * W;
  var nonHeap = r.overhead + (r.offHeapMiB || 0) + (r.pysparkMiB || 0), nhW = nonHeap / tot * W;
  lbl += '<path d="M1 22 V15 H' + (heapW - 3).toFixed(1) + ' V22" fill="none" stroke="var(--muted)" pointer-events="none"/>' + tx(Math.max(56, heapW / 2), 11, 'JVM heap ' + H(r.heap), { a: 'middle' });
  lbl += '<path d="M' + (heapW + 1).toFixed(1) + ' 22 V15 H' + (heapW + nhW - 2).toFixed(1) + ' V22" fill="none" stroke="var(--s5)" pointer-events="none"/>' + tx(Math.min(W - 48, heapW + nhW / 2), 11, 'non-heap ' + H(nonHeap), { a: 'middle', c: 'var(--ink)' });
  lbl += '<path d="M1 84 V91 H' + (W - 1) + ' V84" fill="none" stroke="var(--muted)" pointer-events="none"/>' + tx(W / 2, 108, (r.platform === 'k8s' ? 'pod memory request = limit ' : 'container ') + H(r.container), { a: 'middle' });
  morph(svg, out + lbl, W, 114, 'Executor memory: heap ' + H(r.heap) + ', ' + (r.platform === 'k8s' ? 'pod ' : 'container ') + H(r.container));
  var chip = function (s, i) { return '<button type="button" data-i="' + i + '" aria-pressed="' + (memSel === i) + '"><i style="background:' + s[2] + '"></i>' + esc(s[0]) + ' ' + esc(H(s[1])) + '</button>'; };
  var heapChips = '', nonChips = '', rest = '';
  segs.forEach(function (s, i) { if (s[4]) nonChips += chip(s, i); else if (s[2] === 'var(--hatch)') rest += chip(s, i); else heapChips += chip(s, i); });
  memSegs.all.forEach(function (s) { if (s[4] && !(s[1] > 0)) nonChips += '<span class="off" title="' + esc(s[3]) + '"><i style="background:' + s[2] + '"></i>' + esc(s[0]) + ': not set</span>'; });
  $('#memLegend').innerHTML = '<div class="lgrp"><b>JVM heap</b> (spark.executor.memory ' + esc(H(r.heap)) + ')' + heapChips + '</div><div class="lgrp"><b>Non-heap</b> (outside the heap ' + esc(H(nonHeap)) + ')' + nonChips + '</div>' + (rest ? '<div class="lgrp">' + rest + '</div>' : '');
  $('#memExplain').innerHTML = memSel != null && segs[memSel] ? '<b>' + esc(segs[memSel][0]) + '.</b> ' + esc(segs[memSel][3]) : 'Select a region or a legend chip to see what it holds. Per task: typical share ' + esc(H(r.share.typical)) + ', worst case ' + esc(H(r.share.worst)) + ', need ' + esc(H(r.needMiB)) + '.';
}
function drawWaves(r) {
  var svg = $('#svgWaves'), W = chartW(svg), E = r.executors, c = r.cores, T = r.widest, S = E * c, R = r.rounds;
  if (!E) { svg.style.maxWidth = ''; morph(svg, tx(0, 20, 'Enter an input size or task count to see the waves.', { fs: 13 }), W, 30, 'No tasks'); $('#wavesCap').textContent = ''; $('#wavesLegend').innerHTML = ''; return; }
  var cell = c > 8 ? 11 : 14, gap = 3, egap = 12, left = 58, top = 22, bw = c * (cell + gap) + egap;
  var showE = Math.max(1, Math.min(E, Math.floor((W - left) / bw))), showR = Math.min(R, 6), lastFill = T - (R - 1) * S, out = '', lbl = '';
  for (var k = 0; k < showR; k++) lbl += tx(0, top + k * (cell + gap) + cell - 2, R > showR && k === showR - 1 ? 'wave ' + R : 'wave ' + (k + 1), { fs: 11 });
  for (var e = 0; e < showE; e++) {
    var real = e < showE - 1 || E === showE ? e : E - 1, x0 = left + e * bw;
    lbl += tx(x0 + c * (cell + gap) / 2 - 1, 12, (E > showE && e === showE - 1 ? '... ' : '') + 'E' + (real + 1), { fs: 11, a: 'middle' });
    for (var s = 0; s < c; s++) for (var k2 = 0; k2 < showR; k2++) {
      var wave = R > showR && k2 === showR - 1 ? R : k2 + 1, slot = real * c + s, isLast = wave === R, filled = isLast ? slot < lastFill : true;
      out += '<rect data-k="w' + e + '-' + s + '-' + k2 + '" x="' + (x0 + s * (cell + gap)) + '" y="' + (top + k2 * (cell + gap)) + '" width="' + cell + '" height="' + cell + '" rx="2.5" fill="' + (filled ? 'var(--s3)' : 'var(--surface)') + '" stroke="' + (filled ? 'none' : 'var(--faint)') + '" data-tip="' + esc('Executor ' + (real + 1) + ', core ' + (s + 1) + ', wave ' + wave + ': ' + (filled ? 'runs task ' + ((wave - 1) * S + slot + 1) + ' of ' + T : 'idle, no task left in the last wave')) + '"></rect>';
    }
  }
  var h = top + showR * (cell + gap) + 4;
  var cw = left + showE * bw;
  morph(svg, out + lbl, cw, h, 'Task waves grid');
  svg.style.maxWidth = cw + 'px';
  $('#wavesLegend').innerHTML = '<span><i style="background:var(--s3)"></i>task on a core</span><span><i style="border:1px solid var(--faint)"></i>idle slot</span>';
  $('#wavesCap').textContent = T + ' tasks on ' + E + ' executors x ' + c + ' cores = ' + S + ' slots, so ' + R + ' wave' + (R > 1 ? 's' : '') + (lastFill < S ? ' (the last one ' + Math.round(lastFill / S * 100) + '% full)' : '') + '.' + (E > showE ? ' Showing ' + (showE - 1) + ' executors and the last one.' : '') + (R > showR ? ' Showing the first ' + (showR - 1) + ' waves and the last.' : '') + ' One wave would need ' + Math.ceil(T / c) + ' executors.' + (r.stageSec != null ? ' Stage time about ' + fmtSec(r.stageSec) + '.' : '');
}
function drawQuota(r) {
  var svg = $('#svgQuota'), W = chartW(svg), q = r.quota;
  $('#quotaTitle').textContent = 'Request vs ' + r.quotaLabel;
  if (!q.given) {
    morph(svg, '<rect data-k="q-none" x="0" y="8" width="' + W + '" height="30" rx="6" fill="var(--sunk)" data-tip="No limit entered in step 3."></rect>' + tx(10, 28, 'No limit given. Request: ' + r.total.cores + ' cores, ' + H(r.total.memMiB), { fs: 12.5 }), W, 44, 'Request, no quota given');
    $('#quotaLegend').innerHTML = ''; $('#quotaCap').textContent = 'Enter the ' + r.quotaLabel + ' in step 3 to check the fit.'; return;
  }
  var out = '', lbl = '', y = 4;
  q.dims.forEach(function (d) {
    var lab = d.k === 'cores' ? 'Cores' : 'Memory', fmt = d.k === 'cores' ? function (v) { return (Math.round(v * 10) / 10) + ''; } : H;
    var max = Math.max(d.quota, d.used), qw = d.quota / max * (W - 2), uw = d.used / max * (W - 2), col = d.info ? 'var(--s1)' : d.fits ? 'var(--ok)' : 'var(--bad)';
    lbl += tx(0, y + 13, lab + ': ' + fmt(d.used) + ' of ' + fmt(d.quota) + ' (' + Math.round(d.pct) + '%)' + (d.info ? ', not enforced' : ''), { b: 1, c: 'var(--ink)' });
    out += '<rect data-k="q-' + d.k + '-q" x="1" y="' + (y + 20) + '" width="' + qw.toFixed(1) + '" height="22" rx="5" fill="var(--sunk)" stroke="var(--faint)" stroke-dasharray="4 3" data-tip="' + esc(lab + ' limit: ' + fmt(d.quota)) + '"></rect>';
    out += '<rect data-k="q-' + d.k + '-u" x="1" y="' + (y + 24) + '" width="' + Math.max(2, uw).toFixed(1) + '" height="14" rx="4" fill="' + col + '" data-tip="' + esc('This job: ' + fmt(d.used) + ' (' + Math.round(d.pct) + '% of the limit)' + (d.info ? '. The memory-only calculator does not enforce vcores.' : '')) + '"></rect>';
    y += 52;
  });
  morph(svg, out + lbl, W, y, 'Request against ' + r.quotaLabel);
  $('#quotaLegend').innerHTML = '<span><i style="background:var(--ok)"></i>fits</span><span><i style="background:var(--bad)"></i>over</span><span><i style="background:var(--s1)"></i>not enforced</span><span><i style="border:1px dashed var(--faint)"></i>limit</span>';
  var cap = q.fits ? 'Fits in the ' + r.quotaLabel + '.' : 'Does not fit. At most ' + q.maxExecutors + ' executors of this size fit; the widest stage would run ' + (q.maxExecutors > 0 ? Math.ceil(r.widest / (q.maxExecutors * r.cores)) : 'no') + ' waves.';
  if (r.platform !== 'k8s' && r.limits.memOnly) cap += ' With the default resource calculator YARN schedules by memory only.';
  $('#quotaCap').textContent = cap;
}
var PAL = ['var(--s3)', 'var(--s2)', 'var(--s4)', 'var(--s6)', 'var(--s7)', 'var(--s5)'];
function rd2(v) { return Math.round(v * 100) / 100; }
function isFrac(x) { return Math.abs(x - Math.round(x)) > 1e-9; }
function wrapLines(t, w, fs) {
  var words = t.split(' '), lines = [], cur = '';
  words.forEach(function (wd) { var nx = cur ? cur + ' ' + wd : wd; if (cur && !fits(nx, w, fs)) { lines.push(cur); cur = wd; } else cur = nx; });
  if (cur) lines.push(cur);
  return lines;
}
function nodeFacts(r) {
  var pk = r.pack, dr = r.driver, n = pk.n;
  var drvOn = n > 0 && !!dr && pk.idleMemMiB >= dr.cont && pk.idleCores + 1e-9 >= dr.cores;
  return { drvOn: drvOn, nodes: n > 0 ? Math.ceil(r.executors / n) : null };
}
function drawNode(r) {
  var svg = $('#svgNode'), W = chartW(svg), NS = r.node, L = r.limits, pk = r.pack, n = pk.n, k8 = r.platform === 'k8s', cu = k8 ? 'CPU' : 'vcores';
  var rq = r.reqCores, dr = r.driver, nf = nodeFacts(r), drvOn = nf.drvOn, pad = 12, iw = W - 2 * pad, out = '', lbl = '';
  var col = function (i) { return PAL[i % PAL.length]; };
  var dName = k8 ? 'Driver pod' : r.inp.deployMode === 'client' ? 'Application Master' : 'Driver', dLow = k8 ? 'driver pod' : r.inp.deployMode === 'client' ? 'Application Master' : 'driver';
  var resName = k8 ? 'kubelet and system reserve' : 'OS and daemons';
  // header
  var title = 'Worker node: ' + (r.platform === 'gcp' ? (r.inp.machine === 'custom' ? 'custom, ' : r.inp.machine + ', ') : '') + rd2(NS.shown.cores) + ' cores, ' + H(NS.shown.memMiB);
  var sub = 'Available for executors: ' + rd2(L.nodeCores) + ' ' + cu + ', ' + H(L.nodeMemMiB) + (k8 ? ' (allocatable)' : r.platform === 'gcp' ? ' (YARN share)' : ' (NodeManager)');
  var y = 22;
  wrapLines(title, iw, 13.5).forEach(function (l) { lbl += tx(pad, y, l, { b: 1, c: 'var(--ink)', fs: 13.5 }); y += 18; });
  wrapLines(sub, iw, 12).forEach(function (l) { lbl += tx(pad, y - 2, l, { fs: 12 }); y += 16; });
  y += 8;
  // CPU grid: one square per core; quarters on Kubernetes when any request is fractional
  var q = k8 && (isFrac(rq) || isFrac(NS.reserve.cores) || isFrac(L.nodeCores) || isFrac(dr.cores)) ? 4 : 1;
  var totalCores = Math.ceil(NS.shown.cores - 1e-9), units = totalCores * q, own = [];
  for (var u0 = 0; u0 < units; u0++) own.push({ t: 'i' });
  var paint = function (a, b, o) { for (var u = Math.round(a * q); u < Math.min(units, Math.round(b * q)); u++) own[u] = o; };
  var over = [];
  for (var i = 0; i < n; i++) {
    var a = i * rq, b = a + rq;
    paint(a, Math.min(b, L.nodeCores), { t: 'e', i: i });
    if (b > L.nodeCores + 1e-9) for (var ou = Math.round((Math.max(a, L.nodeCores) - L.nodeCores) * q); ou < Math.round((b - L.nodeCores) * q); ou++) over[ou] = i;
  }
  var cur = Math.min(n * rq, L.nodeCores);
  if (drvOn) { paint(cur, cur + dr.cores, { t: 'd' }); cur += dr.cores; }
  if (NS.reserve.cores > 0) paint(cur, cur + NS.reserve.cores, { t: 'r' });
  var gap = 4, cs = Math.max(q === 4 ? 20 : 16, Math.min(28, Math.floor((iw + gap) / Math.min(Math.max(totalCores, 1), 16) - gap)));
  var perRow = Math.max(1, Math.floor((iw + gap) / (cs + gap)));
  lbl += tx(pad, y, 'CPU: one square per core' + (q === 4 ? ', in quarters' : ''), { b: 1, c: 'var(--ink)' });
  y += 8;
  var gy = y, half = (cs - 1) / 2;
  function cellTip(o) {
    if (o.t === 'e') return 'E' + (o.i + 1) + ': ' + r.cores + ' task slots' + (rq !== r.cores ? ', CPU request ' + rq : '') + ', heap ' + H(r.heap);
    if (o.t === 'd') return dName + ': ' + dr.cores + ' core' + (dr.cores === 1 ? '' : 's') + ', fits in the idle space of this node';
    if (o.t === 'r') return 'Reserved for the ' + resName + ': ' + rd2(NS.reserve.cores) + ' ' + (k8 ? 'CPU' : 'cores') + ', not offered to executors';
    return 'Idle: ' + rd2(pk.idleCores) + ' ' + cu + ' on this node that no executor uses';
  }
  function cellFill(o) { return o.t === 'e' ? col(o.i) : o.t === 'd' ? 'var(--ink)' : o.t === 'r' ? 'var(--s1)' : 'url(#nhatch)'; }
  function cell(key, u, yy, fill, tip, stroke) {
    var k = Math.floor(u / q), row = Math.floor(k / perRow), x0 = pad + (k % perRow) * (cs + gap), y0 = yy + row * (cs + gap), x = x0, y1 = y0, w = cs;
    if (q === 4) { var s = u % 4; x = x0 + (s % 2) * (half + 1); y1 = y0 + Math.floor(s / 2) * (half + 1); w = half; }
    return '<rect data-k="' + key + '" x="' + x.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + w.toFixed(1) + '" rx="' + (q === 4 ? 2 : 3.5) + '" fill="' + fill + '"' + (stroke ? ' stroke="' + stroke + '"' : '') + ' data-tip="' + esc(tip) + '"></rect>';
  }
  own.forEach(function (o, u) { out += cell('cu-' + u, u, gy, cellFill(o), cellTip(o), o.t === 'i' ? 'var(--faint)' : null); });
  // executor number on its first core square when it fits
  if (q === 1) for (var e = 0; e < n; e++) {
    var fu = Math.round(e * rq); if (fu >= units || !(own[fu] && own[fu].t === 'e')) continue;
    var kk = fu, lx = pad + (kk % perRow) * (cs + gap) + cs / 2, ly = gy + Math.floor(kk / perRow) * (cs + gap) + cs / 2 + 4;
    if (fits('E' + (e + 1), cs + 4, 11)) lbl += tx(lx, ly, 'E' + (e + 1), { fs: 11, a: 'middle', b: 1, c: 'var(--on)' });
  }
  y = gy + Math.ceil(totalCores / perRow) * (cs + gap) + 14;
  // Memory bar
  lbl += tx(pad, y, 'Memory', { b: 1, c: 'var(--ink)' });
  y += 8;
  var memTot = NS.shown.memMiB, mx = function (m) { return pad + m / memTot * iw; }, BH = 36, by = y, under = by + BH + 14, segs = [];
  for (var j = 0; j < n; j++) segs.push({ t: 'e', i: j, a: j * r.container, m: r.container });
  var mc = n * r.container;
  if (drvOn) { segs.push({ t: 'd', a: mc, m: dr.cont }); mc += dr.cont; }
  if (NS.reserve.memMiB > 0) { segs.push({ t: 'r', a: mc, m: NS.reserve.memMiB }); mc += NS.reserve.memMiB; }
  if (memTot - mc > 0.5) segs.push({ t: 'i', a: mc, m: memTot - mc });
  var nonHeap = r.container - r.heap, parts = 'overhead ' + H(r.overhead) + (r.pysparkMiB ? ' + PySpark ' + H(r.pysparkMiB) : '') + (r.offHeapMiB ? ' + off-heap ' + H(r.offHeapMiB) : '') + (r.container > r.containerRaw ? ' + YARN rounding ' + H(r.container - r.containerRaw) : '');
  segs.forEach(function (sg) {
    var x = mx(sg.a), w = Math.max(1, mx(sg.a + sg.m) - x - 1.5), key = sg.t === 'e' ? 'me-' + sg.i : 'm' + sg.t, labs;
    if (sg.t === 'e') {
      var hw = Math.max(1, Math.min(w, r.heap / memTot * iw - 0.75)), tip = 'E' + (sg.i + 1) + ': ' + (k8 ? 'pod ' : 'container ') + H(r.container) + ' = heap ' + H(r.heap) + ' + ' + parts;
      out += '<rect data-k="' + key + 'h" x="' + x.toFixed(1) + '" y="' + by + '" width="' + hw.toFixed(1) + '" height="' + BH + '" rx="4" fill="' + col(sg.i) + '" data-tip="' + esc(tip) + '"></rect>';
      out += '<rect data-k="' + key + 'o" x="' + (x + hw).toFixed(1) + '" y="' + by + '" width="' + Math.max(0, w - hw).toFixed(1) + '" height="' + BH + '" rx="3" fill="' + col(sg.i) + '" fill-opacity="0.42" data-tip="' + esc(tip) + '"></rect>';
      labs = ['E' + (sg.i + 1) + ' heap ' + H(r.heap) + ' + ' + H(nonHeap), 'E' + (sg.i + 1) + ' ' + H(r.heap) + ' + ' + H(nonHeap), 'E' + (sg.i + 1)];
    } else {
      var fill = sg.t === 'd' ? 'var(--ink)' : sg.t === 'r' ? 'var(--s1)' : 'url(#nhatch)';
      var tp = sg.t === 'd' ? dName + ': ' + H(dr.cont) + ', fits in the idle space of this node' : sg.t === 'r' ? 'Reserved for the ' + resName + ': ' + H(sg.m) + (NS.autoReserve && !NS.direct ? ' (Assumption)' : '') : 'Idle: ' + H(sg.m) + ' that no executor uses' + (drvOn ? ' (after the driver)' : '');
      out += '<rect data-k="' + key + '" x="' + x.toFixed(1) + '" y="' + by + '" width="' + w.toFixed(1) + '" height="' + BH + '" rx="4" fill="' + fill + '"' + (sg.t === 'i' ? ' stroke="var(--faint)"' : '') + ' data-tip="' + esc(tp) + '"></rect>';
      var nm = sg.t === 'd' ? 'Driver' : sg.t === 'r' ? (k8 ? 'Reserve' : 'OS') : 'Idle';
      labs = [nm + ' ' + H(sg.m), nm];
    }
    for (var li = 0; li < labs.length; li++) if (fits(labs[li], w + 2, 11)) { lbl += tx(x + w / 2, under, labs[li], { fs: 11, a: 'middle', c: 'var(--ink)' }); break; }
  });
  y = under + 14;
  var boxH = y;
  out = '<defs><pattern id="nhatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--sunk)"></rect><line x1="0" y1="0" x2="0" y2="6" stroke="var(--faint)" stroke-width="1.4"></line></pattern></defs>' +
    '<rect data-k="n-box" x="0.75" y="0.75" width="' + (W - 1.5) + '" height="' + boxH + '" rx="12" fill="var(--bg)" stroke="var(--rule)" stroke-width="1.5" data-tip="' + esc(title + '. ' + sub + '.') + '"></rect>' + out;
  y = boxH + 4;
  if (over.length) {
    y += 18;
    lbl += tx(2, y, 'Beyond the node: ' + rd2(pk.overCores) + ' ' + cu + ' oversubscribed', { b: 1, c: 'var(--bad)' });
    y += 8;
    over.forEach(function (ei, u) { out += cell('ov-' + u, u, y, 'var(--bad)', 'E' + (ei + 1) + ': ' + cu + ' requested beyond the ' + rd2(L.nodeCores) + ' the node offers. The memory-only resource calculator places it anyway, so tasks share CPU.', null); });
    y += Math.ceil(Math.ceil(over.length / q) / perRow) * (cs + gap);
  }
  morph(svg, out + lbl, W, y + 2, title + '. ' + n + ' executors per node.');
  // legend
  var lg = '<span><i style="background:' + col(0) + '"></i>executor CPU and heap (one colour each)</span><span><i class="light" style="background:' + col(0) + '"></i>non-heap: ' + ['overhead'].concat(r.pysparkMiB ? ['PySpark'] : [], r.offHeapMiB ? ['off-heap'] : [], r.container > r.containerRaw ? ['rounding'] : []).join(', ') + '</span>';
  if (drvOn) lg += '<span><i style="background:var(--ink)"></i>driver</span>';
  if (NS.reserve.memMiB > 0 || NS.reserve.cores > 0) lg += '<span><i style="background:var(--s1)"></i>' + resName + '</span>';
  lg += '<span><i class="hatch"></i>idle</span>';
  if (over.length) lg += '<span><i style="background:var(--bad)"></i>oversubscribed</span>';
  $('#nodeLegend').innerHTML = lg;
  // verdict line
  var v = r.verdict, ve = $('#nodeVerdict'), coresTxt = r.cores + ' core' + (r.cores === 1 ? '' : 's') + (rq !== r.cores ? ' (' + rq + ' CPU request)' : '');
  var line = n > 0 ? 'Fits ' + n + ' executor' + (n === 1 ? '' : 's') + ' of ' + coresTxt + ' and ' + H(r.container) + '; ' + (pk.idleCores < 0.005 && pk.idleMemMiB < 1 ? 'nothing idle' : rd2(pk.idleCores) + ' ' + (pk.idleCores === 1 ? (k8 ? 'CPU' : 'core') : (k8 ? 'CPU' : 'cores')) + ' and ' + H(pk.idleMemMiB) + ' idle') + (pk.overCores > 0 ? '; ' + rd2(pk.overCores) + ' ' + cu + ' oversubscribed' : '') + '.' : 'No executor of ' + coresTxt + ' and ' + H(r.container) + ' fits on this node.';
  if (v.sev !== 'ok' && n > 0 && v.t.indexOf(': ') > 0) { var hint = v.t.slice(v.t.indexOf(': ') + 2); line += ' ' + hint.charAt(0).toUpperCase() + hint.slice(1) + '.'; }
  ve.className = 'verdict nodeverdict ' + v.sev; ve.textContent = line;
  $('#nodeCap').textContent = 'Nodes needed for ' + r.executors + ' executor' + (r.executors === 1 ? '' : 's') + ': ' + (nf.nodes != null ? nf.nodes : 'none fit') + '. ' +
    (n > 0 ? (drvOn ? 'The ' + dLow + ' (' + dr.cores + ' core' + (dr.cores === 1 ? '' : 's') + ', ' + H(dr.cont) + ') fits in the idle space of one node.' : 'The ' + dLow + ' (' + dr.cores + ' core' + (dr.cores === 1 ? '' : 's') + ', ' + H(dr.cont) + ') does not fit in the idle space, so one node runs one executor fewer.') : '') +
    (pk.memOnly ? ' YARN\'s default resource calculator packs by memory only: ' + pk.byMem + ' fit by memory, ' + pk.byCpuOnly + ' by vcores.' : '');
  drawShapes(r);
}
function drawShapes(r) {
  var box = $('#shapesBox'); if (!box) return;
  var rows = r.shapes || [], k8 = r.platform === 'k8s', set = state.cores != null && state.cores !== '';
  box.innerHTML = '<h3 class="subh">Other shapes for this node</h3><p class="note">Each row is the full sizing with that many cores per executor. Click a row to use it. Choose the row with the least idle CPU and memory and a heap under 32 GB; 4 to 5 cores per executor is common practice, not a rule.' + (set ? ' <button type="button" class="copy" data-cores="auto">Back to auto</button>' : '') + '</p>' +
    '<div class="tbl"><table class="shapes"><thead><tr><th scope="col">Cores per executor</th><th scope="col">Per node</th><th scope="col">Heap</th><th scope="col">' + (k8 ? 'Pod' : 'Container') + '</th><th scope="col">Idle CPU</th><th scope="col">Idle memory</th><th scope="col">Executors</th><th scope="col">Nodes</th></tr></thead><tbody>' +
    rows.map(function (s) {
      var c = s.current ? ' class="cur"' : !s.fits ? ' class="nofit"' : '';
      var btn = '<button type="button" data-cores="' + s.c + '" aria-pressed="' + s.current + '" aria-label="Use ' + s.c + ' cores per executor">' + s.c + '</button>' + (s.req !== s.c ? ' <small>(' + s.req + ' CPU)</small>' : '');
      if (!s.fits) return '<tr' + c + ' data-cores="' + s.c + '"><td>' + btn + '</td><td colspan="7" style="text-align:left">does not fit on this node or above the container limit</td></tr>';
      return '<tr' + c + ' data-cores="' + s.c + '"><td>' + btn + '</td><td>' + s.perNode + '</td><td>' + esc(H(s.heap)) + (s.heapOk ? '' : ' <small>(over 32 GB)</small>') + '</td><td>' + esc(H(s.cont)) + '</td><td>' + Math.round(s.idleCpuPct) + '%' + (s.overCores > 0 ? ' <small>(+' + rd2(s.overCores) + ' over)</small>' : '') + '</td><td>' + Math.round(s.idleMemPct) + '%</td><td>' + s.executors + '</td><td>' + s.nodes + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}
function drawAll(r) { drawMem(r); drawWaves(r); drawQuota(r); drawNode(r); }

/* ---------- results ---------- */
function vizCard(id, title, legendId, capId, extra) {
  var node = id === 'vNode';
  return '<div class="card" id="' + id + '"><h2' + (extra ? ' id="' + extra + '"' : '') + '>' + title + (node ? ' ' + infoBtn('nodefit', 'filling one node') : '') + '</h2><svg class="chart" id="svg' + id.slice(1) + '" role="img" aria-label="' + title + '"></svg><div class="legend" id="' + legendId + '"></div>' + (node ? '<p class="verdict nodeverdict" id="nodeVerdict" aria-live="polite"></p>' : '') + (capId === 'memExplain' ? '<p class="explain" id="memExplain"></p>' : '<p class="cap" id="' + capId + '"></p>') + (node ? '<div id="shapesBox"></div>' : '') + '</div>';
}
$('#results').innerHTML = '<div class="tiles" id="tiles"></div><div class="msgs" id="msgs"></div><div class="viz">' +
  vizCard('vMem', 'Executor memory', 'memLegend', 'memExplain') + vizCard('vWaves', 'Task waves', 'wavesLegend', 'wavesCap') +
  vizCard('vQuota', 'Request vs quota', 'quotaLegend', 'quotaCap', 'quotaTitle') + vizCard('vNode', 'One worker node', 'nodeLegend', 'nodeCap') +
  '</div><div class="card" id="calcCard"></div><div class="card cfg" id="cfgCard"></div><div class="card"><h2>Read more</h2><div class="more">' + ['memory', 'method', 'deploy', 'shuffle', 'skew', 'oom', 'aqe'].map(courseLink).join('') + '</div></div>';
function aTag(k) { return '<button type="button" class="tag a" data-info="' + k + '" data-why="1">Assumption</button>'; }
function compute() {
  try { localStorage.setItem('sparkcalc:state', JSON.stringify(state)); } catch (e) {}
  writeHash();
  var r = C.sizeJob(state); last = r;
  var q = r.quota, goalSub = r.goalUsed === 'time' ? 'stage about ' + fmtSec(r.stageSec || 0) : r.goalUsed === 'quota' ? 'all that fit, ' + r.rounds + ' round' + (r.rounds === 1 ? '' : 's') : r.rounds + ' round' + (r.rounds === 1 ? '' : 's') + ' of tasks';
  var fit = q.given ? '<div class="tile ' + (q.fits ? 'ok' : 'bad') + '"><b>' + (q.fits ? 'Fits' : 'Over') + '</b><span>' + esc(r.quotaLabel) + '</span><em>' + (q.fits ? q.dims.filter(function (d) { return !d.info; }).map(function (d) { return Math.round(d.pct) + '% ' + (d.k === 'cores' ? 'cores' : 'memory'); }).join(', ') : 'max ' + q.maxExecutors + ' executors') + '</em></div>' :
    '<div class="tile"><b>No quota</b><span>fit not checked</span><em>' + r.pack.n + ' executor' + (r.pack.n === 1 ? '' : 's') + ' per node</em></div>';
  $('#tiles').innerHTML = '<div class="tile hero"><b>' + r.executors + '</b><span>executors</span><em>' + esc(goalSub) + '</em></div>' +
    '<div class="tile"><b>' + r.cores + ' x ' + esc(H(r.heap)) + '</b><span>cores x heap per executor</span><em>' + esc(H(r.share.typical)) + ' per task (typical)</em></div>' +
    '<div class="tile"><b>' + esc(H(r.container)) + '</b><span>' + (r.platform === 'k8s' ? 'pod memory per executor' : 'container per executor') + '</span><em>heap + ' + esc(H(r.overhead)) + ' overhead' + (r.pysparkMiB ? ' + ' + esc(H(r.pysparkMiB)) + ' PySpark' : '') + (r.offHeapMiB ? ' + ' + esc(H(r.offHeapMiB)) + ' off-heap' : '') + (r.container > r.containerRaw ? ' + ' + esc(H(r.container - r.containerRaw)) + ' rounding' : '') + '</em></div>' +
    '<div class="tile"><b>' + r.total.cores + ' cores</b><span>total request with driver</span><em>' + esc(H(r.total.memMiB)) + ' memory</em></div>' + fit;
  $('#mini').innerHTML = '<b>' + r.executors + '</b> executors <span>&middot;</span> ' + r.cores + ' x ' + esc(H(r.heap)) + ' <span>&middot;</span> ' + esc(H(r.container)) + (r.platform === 'k8s' ? ' pod' : ' container') + (q.given ? ' <span>&middot;</span> <span class="' + (q.fits ? 'ok' : 'bad') + '">' + (q.fits ? 'fits' : 'over quota') + '</span>' : '');
  var al = $('#availLine');
  if (al) {
    var NS = r.node, Lm = r.limits, cw = r.platform === 'k8s' ? ' CPU' : ' vcores', okAv = Lm.nodeCores > 0 && Lm.nodeMemMiB > 0;
    al.className = 'avail' + (okAv ? '' : ' bad');
    al.innerHTML = (r.platform === 'gcp' ? 'YARN can use' : 'Available for executors') + ': <b>' + (Math.round(Lm.nodeCores * 100) / 100) + cw + ', ' + esc(H(Lm.nodeMemMiB)) + '</b>' +
      (NS.reserve.cores > 0 || NS.reserve.memMiB > 0 ? ' <span class="note">(' + [NS.reserve.cores > 0 ? (Math.round(NS.reserve.cores * 100) / 100) + (r.platform === 'k8s' ? ' CPU' : ' core' + (NS.reserve.cores === 1 ? '' : 's')) : '', NS.reserve.memMiB > 0 ? esc(H(NS.reserve.memMiB)) : ''].filter(Boolean).join(' and ') + ' kept for the ' + (r.platform === 'k8s' ? 'kubelet and system' : 'OS and daemons') + ')</span>' : '') +
      '. Fits <b>' + r.pack.n + '</b> executor' + (r.pack.n === 1 ? '' : 's') + ' per node.';
  }
  var ls = $('#limSum'); if (ls) ls.textContent = 'max container ' + H(r.limits.maxMemMiB) + (r.platform === 'yarn' ? ', ' + r.limits.maxCores + ' vcores' : '') + (r.fit.capped ? ' (blocks the node fit)' : '');
  $('#msgs').innerHTML = r.warnings.map(function (w) { return '<div class="msg ' + w.sev + '">' + esc(w.m) + '</div>'; }).join('');
  drawAll(r);
  var open = {}; $$('#calcCard details').forEach(function (d) { open[d.getAttribute('data-id')] = d.open; });
  var items = r.steps.map(function (s) {
    return { id: s.id, t: s.t, v: s.v, body: '<div class="formula">' + esc(s.f) + '</div><p>' + esc(s.n) + '</p>' + (s.a && s.a.length ? '<p class="note">Uses ' + s.a.map(function (x) { return '<code>' + esc(F[x] ? F[x].l : x) + '</code> ' + aTag(x); }).join(', ') + ' from the inputs.</p>' : '') + '<p class="src">Source: ' + s.src.map(srcLink).join(' &middot; ') + '</p>' };
  });
  items.push({ id: 'dyn', t: 'Dynamic allocation', v: 'max ' + r.capExecutors, body: '<p>Use dynamic allocation with <code>spark.dynamicAllocation.maxExecutors=' + r.capExecutors + '</code> so the job scales down between stages and never asks for more than this. <code>minExecutors</code> defaults to 0 and <code>initialExecutors</code> to minExecutors. Shuffle tracking is on by default in Spark 4.x' + (r.platform === 'k8s' ? '; Kubernetes has no external shuffle service, so keep tracking on.' : '; on YARN you can use the external shuffle service instead (<code>spark.shuffle.service.enabled=true</code> plus the <code>spark_shuffle</code> aux service).') + (r.platform === 'gcp' ? ' Dynamic allocation is on by default on Managed Service for Apache Spark.' : '') + ' For a fixed size, set <code>spark.executor.instances=' + r.capExecutors + '</code> and leave dynamic allocation off.</p><p class="src">Source: ' + srcLink(SRC.dynAlloc) + (r.platform === 'gcp' ? ' &middot; ' + srcLink(SRC.gcpTuning) : r.platform === 'yarn' ? ' &middot; ' + srcLink(SRC.yarnShuffle) : '') + '</p>' });
  items.push({ id: 'time', t: 'Stage time', v: r.stageSec != null ? fmtSec(r.stageSec) : 'not predicted', body: '<p>' + (r.stageSec != null ? r.rounds + ' wave' + (r.rounds > 1 ? 's' : '') + ' x ' + r.taskSec + ' s median task = about ' + fmtSec(r.stageSec) + ' for the widest stage, ignoring skew, scheduling delay and executor start-up.' : 'Runtime cannot be predicted from data size. Enter a measured median task time from the Spark UI to estimate the widest stage.') + '</p>' });
  $('#calcCard').innerHTML = '<h2>How this was calculated</h2><ol class="calc">' + items.map(function (it, i) {
    var o = it.id in open ? open[it.id] : i === 1;
    return '<li><details data-id="' + it.id + '"' + (o ? ' open' : '') + '><summary><span class="no">' + (i + 1) + '</span><span class="t">' + esc(it.t) + '</span><b>' + esc(it.v) + '</b></summary>' + it.body + '</details></li>';
  }).join('') + '</ol>';
  var em = C.emit(r);
  $('#cfgCard').innerHTML = '<h2>Copy-ready config</h2>' +
    '<div class="cfgh"><h3>' + (r.platform === 'gcp' ? 'gcloud' : 'spark-submit') + (r.platform === 'k8s' ? ' (Kubernetes)' : r.platform === 'yarn' ? ' (YARN)' : '') + '</h3><button class="copy" type="button" data-copyfrom="cp-sub">' + IC.copy + 'Copy</button></div><pre id="cp-sub">' + esc(em.submit) + '</pre>' +
    '<div class="cfgh"><h3>spark-defaults.conf' + (r.platform === 'gcp' ? ' (or cluster properties with the spark: prefix)' : '') + '</h3><button class="copy" type="button" data-copyfrom="cp-def">' + IC.copy + 'Copy</button></div><pre id="cp-def">' + esc(em.defaults) + '</pre>' +
    '<p class="note">Placeholders in capitals (QUEUE, IMAGE, CLUSTER) are yours to fill. ' + (r.platform === 'gcp' ? 'If a value contains a comma, start --properties with ^#^ and separate with #.' : '') + '</p>';
  updateSteps();
}
$('#results').addEventListener('click', function (e) {
  var sc = e.target.closest('[data-cores]');
  if (sc) {
    var cv = sc.getAttribute('data-cores'), nv = cv === 'auto' ? null : +cv;
    if (state.cores === nv) return;
    state.cores = nv; touched.job = 1; rerender(); compute(); flash(['cores']);
    toast(nv == null ? 'Cores per executor: auto (fit the node)' : 'Cores per executor set to ' + nv);
    var fb = $('#shapesBox [data-cores="' + (nv == null ? (last && last.cores) : nv) + '"]'); if (fb && fb.tagName === 'BUTTON') fb.focus({ preventScroll: true });
    return;
  }
  var b = e.target.closest('[data-i]');
  if (b && last) { var i = +b.getAttribute('data-i'); memSel = memSel === i ? null : i; drawMem(last); var nb = $('#memLegend [data-i="' + i + '"]'); if (b.tagName === 'BUTTON' && nb) nb.focus(); }
});
$('#mini').addEventListener('click', function () { $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
$('#mini').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#results').scrollIntoView({ block: 'start' }); $('#results').focus({ preventScroll: true }); } });
var rsT; addEventListener('resize', function () { clearTimeout(rsT); rsT = setTimeout(function () { if (last && !$('#panel-size').hidden) drawAll(last); }, 120); });
document.addEventListener('click', function (e) { var c = e.target.closest('[data-copyfrom]'); if (c) copyText($('#' + c.getAttribute('data-copyfrom')).textContent, c); });
function copyText(t, btn, msg) {
  var done = function () { if (btn) { var o = btn.innerHTML; btn.innerHTML = IC.check + 'Copied'; setTimeout(function () { btn.innerHTML = o; }, 1200); } if (msg) toast(msg); };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(done, fallback); else fallback();
  function fallback() { var ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} ta.remove(); }
}

/* ---------- tabs ---------- */
var tabs = [$('#tab-size'), $('#tab-an')];
function showTab(i) {
  tabs.forEach(function (t, j) { t.setAttribute('aria-selected', String(i === j)); t.tabIndex = i === j ? 0 : -1; $('#' + t.getAttribute('aria-controls')).hidden = i !== j; });
  document.body.classList.toggle('size', i === 0);
  closeInfo(false); hideTip();
  if (i === 1) analyzeNow(); else if (last) drawAll(last);
  writeHash(true);
}
tabs.forEach(function (t, i) {
  t.addEventListener('click', function () { showTab(i); });
  t.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { var j = (i + 1) % 2; showTab(j); tabs[j].focus(); e.preventDefault(); } });
});

/* ---------- analyzer ---------- */
var MET = [
  { id: 'inputGB', l: 'Input size', u: 'GB' }, { id: 'shuffleGB', l: 'Shuffle write (widest stage)', u: 'GB' },
  { id: 'widestTasks', l: 'Tasks in the widest stage', u: 'tasks' }, { id: 'spillMemGB', l: 'Spill (memory)', u: 'GB' }, { id: 'spillDiskGB', l: 'Spill (disk)', u: 'GB' },
  { id: 'gcPct', l: 'GC time', u: '%' }, { id: 'medianTaskSec', l: 'Median task time', u: 's' }, { id: 'maxTaskSec', l: 'Max task time', u: 's' }
];
var CHK = [['killedYarn', 'Container killed by YARN for exceeding memory limits'], ['oomKilled', 'OOMKilled (Kubernetes)'], ['javaOom', 'java.lang.OutOfMemoryError'], ['fetchFailed', 'FetchFailedException']];
var metrics = {};
$('#metrics').insertAdjacentHTML('beforeend', MET.map(function (m) {
  return fieldHtml({ id: m.id, l: m.l, u: m.u, min: 0, opt: true, info: 'a_' + m.id }, null, 'data-m', 'm-');
}).join('') + '<div style="margin-top:8px"><h2 style="margin:8px 0 2px">Errors seen in the logs</h2>' + CHK.map(function (c) {
  return '<div class="chk"><input type="checkbox" id="m-' + c[0] + '" data-m="' + c[0] + '"><label for="m-' + c[0] + '"><span>' + esc(c[1]) + '</span></label>' + infoBtn('a_' + c[0], c[1]) + '</div>';
}).join('') + '</div>');
$('#metrics').addEventListener('input', function (e) {
  var k = e.target.getAttribute('data-m'); if (!k) return;
  if (e.target.type === 'checkbox') metrics[k] = e.target.checked;
  else {
    var row = e.target.closest('.f'), res = validate({ min: 0, opt: true }, e.target.value);
    row.classList.toggle('bad', !!res.e); $('.err', row).textContent = res.e || '';
    if (res.e) return; metrics[k] = res.v;
  }
  analyzeNow();
});
var EX = {
  submit: 'spark-submit --master yarn --deploy-mode cluster \\\n  --executor-memory 12g --executor-cores 8 --num-executors 40 \\\n  --conf spark.dynamicAllocation.enabled=true \\\n  --conf spark.sql.shuffle.partitions=200 \\\n  --conf spark.sql.adaptive.coalescePartitions.enabled=false \\\n  --conf spark.driver.maxResultSize=0 \\\n  --conf spark.myteam.owner=data-eng \\\n  etl_job.py --date 2026-01-01',
  gcloud: 'gcloud dataproc jobs submit pyspark gs://bucket/etl.py \\\n  --cluster=etl --region=europe-west1 \\\n  --properties=spark.executor.memory=20g,spark.executor.cores=4,spark.sql.autoBroadcastJoinThreshold=1g',
  k8s: 'spark-submit --master k8s://https://10.0.0.1:443 --deploy-mode cluster \\\n  --conf spark.kubernetes.container.image=repo/spark-py:4.0 \\\n  --conf spark.executor.memory=6g --conf spark.executor.cores=4 \\\n  --conf spark.executor.memoryOverheadFactor=0.1 \\\n  --conf spark.kubernetes.executor.request.cores=3 \\\n  --conf spark.kubernetes.executor.limit.cores=2 \\\n  local:///opt/app/job.py'
};
document.addEventListener('click', function (e) { var b = e.target.closest('[data-ex]'); if (b) { $('#cfgText').value = EX[b.getAttribute('data-ex')]; if (b.getAttribute('data-ex') === 'k8s') setPlatform('k8s'); else if (b.getAttribute('data-ex') === 'gcloud') setPlatform('gcp'); analyzeNow(); } });
var anTimer;
$('#cfgText').addEventListener('input', function () { clearTimeout(anTimer); anTimer = setTimeout(analyzeNow, 200); });
function applyRecommended(rec) {
  var inp = rec.inputs, before = Object.assign({}, state), changed = [];
  Object.keys(inp).forEach(function (k) { if (k !== 'platform' && PLATFORM_KEYS.indexOf(k) < 0 || k === 'cores') state[k] = inp[k]; });
  state.mode = 'estimate'; state.goal = 'waves';
  if (inp.shuffleGB == null) state.shuffleGB = null;
  state.expansion = state.expansion || A.expansion[state.format];
  if (state.pythonPerCoreMB == null) state.pythonPerCoreMB = A.pythonPerCoreMB[state.lang];
  Object.keys(state).forEach(function (k) { if (state[k] !== before[k]) changed.push(k); });
  STEPS.forEach(function (st) { touched[st.k] = 1; });
  showTab(0); rerender(); compute(); flash(changed); tabs[0].focus(); scrollTo(0, 0);
  toast('Recommended config applied to Size a job');
}
var lastRec = null;
function analyzeNow() {
  var txt = $('#cfgText').value, out = $('#anOut'), badge = $('#fmtBadge');
  if (!txt.trim()) { badge.textContent = 'waiting for input'; badge.classList.remove('on'); $('#fmt').textContent = ''; out.innerHTML = '<div class="card"><h2>Findings</h2><p class="note">Paste a config on the left, or load an example. Findings appear here, sorted by severity, with the fix as config lines.</p></div>'; return; }
  var p = C.parseConfig(txt), lim = {}, plat = state.platform;
  // Follow the platform the pasted config names: gcloud -> Google Cloud, k8s:// -> Kubernetes, yarn -> YARN (Google Cloud also runs YARN, so keep it).
  var master = String((p.conf && p.conf['spark.master']) || ''), det = null;
  if (p.format === 'gcloud') det = 'gcp';
  else if (/^k8s:\/\//.test(master)) det = 'k8s';
  else if (/^yarn/.test(master) && plat !== 'gcp') det = 'yarn';
  if (det && det !== plat) { setPlatform(det); if (!$('#panel-an').hidden) return; plat = det; }
  PLATFORM_KEYS.forEach(function (k) { lim[k] = state[k]; });
  var ctx = { platform: plat, limits: lim, expansion: state.expansion, lang: state.lang === 'jvm' ? 'pydf' : state.lang };
  var rec = C.recommend(p, metrics, ctx); lastRec = rec;
  ctx.recommendedMax = rec.result.capExecutors;
  var an = C.analyze(p, metrics, ctx), F2 = an.findings;
  badge.textContent = 'Detected: ' + p.format + (p.isPython ? ', Python app' : ''); badge.classList.add('on');
  $('#fmt').textContent = p.order.length + ' setting' + (p.order.length === 1 ? '' : 's') + ' found. Checked for ' + PNAME[plat] + '.';
  var known = p.order.filter(function (k) { return p.unknown.indexOf(k) < 0; });
  var counts = ['High', 'Medium', 'Low', 'Info'].map(function (s) { var n = F2.filter(function (f) { return f.sev === s; }).length; return n ? '<span class="sev ' + s + '">' + n + ' ' + s + '</span>' : ''; }).join('');
  var h = '<div class="card"><h2>Findings <small>' + F2.length + ' for ' + PNAME[plat] + '</small></h2>' +
    (F2.length ? '<div class="sevsum">' + counts + '<span class="grow"></span><button class="btn pri" type="button" data-fixall>' + IC.wand + 'Fix all: open in Size a job</button></div>' : '') + '<div class="msgs">' +
    (F2.length ? F2.map(function (f, i) {
      return '<div class="find ' + f.sev + '"><h3><span class="sev ' + f.sev + '">' + f.sev + '</span>' + esc(f.title) + '</h3><p><b>Found:</b> ' + esc(f.found) + '</p><p><b>Why it matters:</b> ' + esc(f.why) + '</p>' +
        (f.fix.length ? '<div class="cfgh"><h3>Fix</h3><button class="copy" type="button" data-copyfrom="fx' + i + '">' + IC.copy + 'Copy</button></div><pre id="fx' + i + '">' + esc(f.fix.join('\n')) + '</pre>' : '') +
        '<p class="src">' + courseLink(f.link) + (f.src ? ' &middot; ' + srcLink(f.src) : '') + '</p></div>';
    }).join('') : '<p class="note">No problems found by these checks. That does not prove the config is right; add Spark UI metrics for deeper checks.</p>') + '</div></div>';
  h += '<div class="card"><h2>Recognised settings <small>' + known.length + '</small></h2><div class="tbl"><table><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody>' +
    known.map(function (k) { return '<tr><td><code>' + esc(k) + '</code></td><td><code>' + esc(p.conf[k]) + '</code></td></tr>'; }).join('') + '</tbody></table></div>' +
    (p.unknown.length ? '<p class="note" style="margin-top:8px"><b>Not recognised (kept, not checked):</b> ' + p.unknown.map(function (k) { return '<code>' + esc(k) + '=' + esc(p.conf[k]) + '</code>'; }).join(' ') + '</p>' : '') +
    (p.skipped.length ? '<p class="note"><b>Skipped:</b> ' + p.skipped.map(function (k) { return '<code>' + esc(k) + '</code>'; }).join(' ') + '</p>' : '') + '</div>';
  var rr = rec.result, inp = rec.inputs;
  h += '<div class="card"><h2>Recommended config</h2><p class="note">From the Size a job maths with ' + (metrics.inputGB ? 'your input size' : metrics.widestTasks ? 'the widest stage task count' : 'an assumed 100 GB input (enter the observed input size for a real answer)') + (metrics.shuffleGB != null ? ', ' + metrics.shuffleGB + ' GB shuffle' : '') + ', ' + inp.cores + ' cores per executor' + (inp.skew > 1 ? ', skew ' + Math.round(inp.skew * 10) / 10 + 'x' : '') + (metrics.killedYarn || metrics.oomKilled ? ', overhead factor raised to ' + inp.overheadFactor : '') + ': ' + rr.executors + ' executors of ' + H(rr.heap) + ' heap, ' + H(rr.container) + ' each.</p><div class="tbl"><table class="diff"><thead><tr><th>Key</th><th>Current</th><th>Recommended</th></tr></thead><tbody>' +
    rec.diff.map(function (d) { return '<tr class="' + (d.same ? 'same' : '') + '"><td><code>' + esc(d.k) + '</code></td><td class="' + (d.cur == null ? 'none' : '') + '">' + (d.cur == null ? 'default' : esc(d.cur)) + '</td><td>' + (d.rec == null ? '<i>remove (dynamic allocation)</i>' : esc(d.rec)) + '</td></tr>'; }).join('') +
    '</tbody></table></div><div class="row"><button class="btn pri" type="button" data-fixall>' + IC.wand + 'Fix all: open in Size a job</button></div></div>';
  out.innerHTML = h;
}
$('#anOut').addEventListener('click', function (e) { if (e.target.closest('[data-fixall]') && lastRec) applyRecommended(lastRec); });

/* ---------- start ---------- */
renderInputs(); compute();
if (startTab === 'an') showTab(1);
})();
