/* Spark sizing engine: pure functions, no DOM. Units: memory in MiB, data in bytes unless named otherwise.
   Every default below was checked against Spark 4.3.0 (installed PySpark, docs at spark.apache.org/docs/latest),
   Hadoop yarn-default.xml (stable), kubernetes.io and docs.cloud.google.com. Anything not documented is in ASSUME. */
(function (root) {
'use strict';
var MiB = 1048576, GiB = 1073741824;

var SD = 'https://spark.apache.org/docs/latest/';
var SRC = {
  appProps: { t: 'Spark configuration: application properties', u: SD + 'configuration.html#application-properties' },
  memMgmt: { t: 'Spark configuration: memory management', u: SD + 'configuration.html#memory-management' },
  dynAlloc: { t: 'Spark configuration: dynamic allocation', u: SD + 'configuration.html#dynamic-allocation' },
  tuningMem: { t: 'Spark tuning: memory management overview', u: SD + 'tuning.html#memory-management-overview' },
  tuningSize: { t: 'Spark tuning: determining memory consumption', u: SD + 'tuning.html#determining-memory-consumption' },
  tuningGc: { t: 'Spark tuning: garbage collection', u: SD + 'tuning.html#garbage-collection-tuning' },
  tuningPar: { t: 'Spark tuning: level of parallelism', u: SD + 'tuning.html#level-of-parallelism' },
  sqlPart: { t: 'Spark SQL performance tuning: partitions', u: SD + 'sql-performance-tuning.html#tuning-partitions' },
  aqe: { t: 'Spark SQL performance tuning: adaptive query execution', u: SD + 'sql-performance-tuning.html#adaptive-query-execution' },
  aqeCoalesce: { t: 'Spark SQL: coalescing post-shuffle partitions', u: SD + 'sql-performance-tuning.html#coalescing-post-shuffle-partitions' },
  aqeSkew: { t: 'Spark SQL: optimizing skew join', u: SD + 'sql-performance-tuning.html#optimizing-skew-join' },
  yarn: { t: 'Running Spark on YARN', u: SD + 'running-on-yarn.html' },
  yarnShuffle: { t: 'Running Spark on YARN: external shuffle service', u: SD + 'running-on-yarn.html#configuring-the-external-shuffle-service' },
  k8s: { t: 'Running Spark on Kubernetes', u: SD + 'running-on-kubernetes.html' },
  k8sProps: { t: 'Running Spark on Kubernetes: Spark properties', u: SD + 'running-on-kubernetes.html#spark-properties' },
  execPool: { t: 'Spark source: ExecutionMemoryPool (1/2N to 1/N per task)', u: 'https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/memory/ExecutionMemoryPool.scala' },
  unified: { t: 'Spark source: UnifiedMemoryManager (300 MB reserved)', u: 'https://github.com/apache/spark/blob/master/core/src/main/scala/org/apache/spark/memory/UnifiedMemoryManager.scala' },
  yarnDefault: { t: 'Hadoop yarn-default.xml', u: 'https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-common/yarn-default.xml' },
  capSched: { t: 'Hadoop Capacity Scheduler: resource calculator', u: 'https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/CapacityScheduler.html' },
  k8sQuota: { t: 'Kubernetes: resource quotas', u: 'https://kubernetes.io/docs/concepts/policy/resource-quotas/' },
  k8sAlloc: { t: 'Kubernetes: reserve compute resources (node allocatable)', u: 'https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/' },
  k8sRes: { t: 'Kubernetes: resource management for pods and containers', u: 'https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/' },
  gcpTuning: { t: 'Managed Service for Apache Spark: Spark job tuning', u: 'https://docs.cloud.google.com/managed-spark/docs/support/spark-job-tuning' },
  gcpProps: { t: 'Managed Service for Apache Spark: cluster properties', u: 'https://docs.cloud.google.com/managed-spark/docs/concepts/configuring-clusters/cluster-properties' },
  gcpOom: { t: 'Managed Service for Apache Spark: troubleshoot VM out-of-memory errors', u: 'https://docs.cloud.google.com/managed-spark/docs/support/troubleshoot-oom-errors' },
  gcpMachines: { t: 'Compute Engine: general-purpose machine types (N2)', u: 'https://docs.cloud.google.com/compute/docs/general-purpose-machines' }
};

/* Documented defaults (Spark 4.3.0 values read from the installed PySpark; YARN from yarn-default.xml). */
var D = {
  maxPartitionBytes: 128 * MiB, openCostInBytes: 4 * MiB, advisoryPartitionSize: 64 * MiB, shufflePartitions: 200,
  memoryFraction: 0.6, storageFraction: 0.5, reservedMiB: 300, minSystemMiB: 450,
  overheadFactor: 0.10, k8sNonJvmOverheadFactor: 0.40, minOverheadMiB: 384,
  autoBroadcastJoinThreshold: 10 * MiB, maxResultSize: 1 * GiB, skewedPartitionFactor: 5, skewedPartitionThreshold: 256 * MiB,
  executorMemoryMiB: 1024, executorCores: 1, driverMemoryMiB: 1024, driverCores: 1,
  dynMin: 0, shuffleTracking: true, shuffleService: false,
  yarnMinAllocMb: 1024, yarnMaxAllocMb: 8192, yarnMaxVcores: 4, yarnNmMemoryMb: 8192, yarnNmVcores: 8,
  yarnAmMemoryMiB: 512, yarnAmCores: 1
};

/* Assumptions: not documented rules. Each one is an editable input on the page. */
var ASSUME = {
  waves: 2, expansion: { columnar: 3, text: 1.5, avro: 2 }, cores: { yarn: 4, k8s: 4, gcp: 4 },
  memPerCoreGB: 4, pythonPerCoreMB: { jvm: 0, pydf: 0, pyudf: 512 }, driverMemGB: 2, driverCores: 1,
  gcpYarnShare: 0.8, heapWarnGB: 32, coresHigh: 5, coresVeryHigh: 8, gcHighPct: 10, skewRatio: 5,
  bigDriverGB: 16, bigBroadcastMB: 512, shuffleFarFactor: 4, headroom: 1.3, targetStageMin: 10,
  coreRange: [2, 8], minRequestRatio: 0.85, heapStepMiB: 512, idleWarnPct: 25,
  /* Reserve for the OS and daemons when the node size is given as the physical machine. */
  yarnReserveCores: 1, yarnReserveMemPct: 0.10, yarnReserveMemMinGB: 4, k8sReserveCpu: 0.5, k8sReserveMemPct: 0.10,
  nodeCores: 16, nodeMemGB: 64
};
/* Common worker sizes for the quick-pick chips: [cores, GB]. */
var NODE_SIZES = [[8, 32], [16, 64], [32, 128], [48, 192], [64, 256], [96, 384]];

var MACHINES = { /* vCPU, GB: Compute Engine N2 table */
  'n2-standard-4': [4, 16], 'n2-standard-8': [8, 32], 'n2-standard-16': [16, 64], 'n2-standard-32': [32, 128],
  'n2-highmem-4': [4, 32], 'n2-highmem-8': [8, 64], 'n2-highmem-16': [16, 128], 'n2-highmem-32': [32, 256]
};

function num(v, d) { var n = typeof v === 'number' ? v : parseFloat(v); return isFinite(n) ? n : d; }
function ceil(x) { return Math.ceil(x - 1e-9); }
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }

/* Parse a JVM/Spark size string. defUnit is what a bare number means ('m' for spark.executor.memory, 'b' for byte configs). */
var UNIT = { b: 1, k: 1024, kb: 1024, m: MiB, mb: MiB, g: GiB, gb: GiB, t: GiB * 1024, tb: GiB * 1024, p: GiB * 1048576, pb: GiB * 1048576 };
function parseSize(s, defUnit) {
  if (s == null) return null;
  var m = String(s).trim().toLowerCase().match(/^(-?\d+(?:\.\d+)?)\s*([a-z]*)$/);
  if (!m) return null;
  var u = m[2] || defUnit || 'b';
  if (!(u in UNIT)) return null;
  return parseFloat(m[1]) * UNIT[u];
}
function toMiB(s, defUnit) { var b = parseSize(s, defUnit || 'm'); return b == null ? null : b / MiB; }
function memStr(mib) { mib = Math.round(mib); return mib % 1024 === 0 ? (mib / 1024) + 'g' : mib + 'm'; }
function human(mib) {
  if (mib >= 1024) { var g = mib / 1024; return (g >= 100 ? Math.round(g) : Math.round(g * 10) / 10) + ' GB'; }
  return Math.round(mib) + ' MB';
}
function humanBytes(b) { return human(b / MiB); }

/* ---- Core rules ---- */

/* spark.executor.memoryOverhead default = max(factor x heap, minOverhead); 0.40 for Kubernetes non-JVM (Python) apps. */
function overheadFactor(platform, isPython, explicitFactor) {
  if (explicitFactor != null && explicitFactor !== '') return num(explicitFactor, D.overheadFactor);
  return platform === 'k8s' && isPython ? D.k8sNonJvmOverheadFactor : D.overheadFactor;
}
function overheadMiB(heapMiB, factor, minMiB) {
  return Math.max(Math.floor(factor * heapMiB), minMiB == null ? D.minOverheadMiB : minMiB);
}
/* Capacity Scheduler with DefaultResourceCalculator: memory is rounded up to a multiple of the minimum allocation. */
function yarnRound(mib, minAllocMb) {
  var step = minAllocMb > 0 ? minAllocMb : D.yarnMinAllocMb;
  return Math.max(step, Math.ceil(mib / step) * step);
}
/* Unified memory model: usable = heap - 300 MB; unified = usable x fraction; storage region = unified x storageFraction. */
function unifiedMemory(heapMiB, fraction, storageFraction) {
  fraction = fraction == null ? D.memoryFraction : fraction;
  storageFraction = storageFraction == null ? D.storageFraction : storageFraction;
  var usable = Math.max(0, heapMiB - D.reservedMiB), unified = usable * fraction;
  return { heap: heapMiB, reserved: Math.min(heapMiB, D.reservedMiB), usable: usable, unified: unified,
    storage: unified * storageFraction, execution: unified * (1 - storageFraction), user: usable - unified };
}
/* ExecutionMemoryPool: with N active tasks each task can get between pool/(2N) and pool/N. */
function perTaskShare(poolMiB, n) { n = Math.max(1, n); return { min: poolMiB / (2 * n), max: poolMiB / n }; }
/* Execution may evict cached blocks, but not below the storage region. */
function executionPool(u, cacheMiB) { return u.unified - Math.min(Math.max(0, cacheMiB || 0), u.storage); }
function inputTasks(inputBytes, maxPartitionBytes) { return inputBytes > 0 ? ceil(inputBytes / (maxPartitionBytes || D.maxPartitionBytes)) : 0; }
function shufflePartitionsFor(shuffleBytes, advisoryBytes) { return shuffleBytes > 0 ? ceil(shuffleBytes / (advisoryBytes || D.advisoryPartitionSize)) : 0; }
function executorsNeeded(tasks, cores, waves) { return tasks > 0 ? ceil(tasks / (Math.max(1, cores) * Math.max(1, waves))) : 0; }
/* Smallest whole-GB heap whose per-task share covers needMiB, with room for cacheMiB.
   Typical (default): all N tasks busy, each gets about pool/N. worst=true: the guaranteed floor pool/(2N). */
function heapForTask(needMiB, cores, fraction, cacheMiB, worst) {
  var exec = (worst ? 2 : 1) * Math.max(1, cores) * needMiB, unified = exec + Math.max(0, cacheMiB || 0);
  var heap = unified / (fraction || D.memoryFraction) + D.reservedMiB;
  return Math.max(1024, Math.ceil(heap / 1024) * 1024);
}
/* Executors so the widest stage finishes in about targetSec, given a measured median task time. */
function executorsForTime(tasks, taskSec, cores, targetSec) {
  if (!(tasks > 0) || !(taskSec > 0) || !(targetSec > 0)) return 0;
  return Math.min(ceil(tasks / Math.max(1, cores)), Math.max(1, ceil(tasks * taskSec / (Math.max(1, cores) * targetSec))));
}

/* How many of `per` fit in `quota` after `fixed` is taken: minimum across dimensions that are given. */
function quotaFit(quota, fixed, per) {
  var dims = [], fit = Infinity;
  ['cores', 'memMiB'].forEach(function (k) {
    if (!(quota[k] > 0)) return;
    var used = fixed[k] + per[k] * per.n, f = Math.floor((quota[k] - fixed[k]) / per[k]);
    dims.push({ k: k, quota: quota[k], used: used, pct: used / quota[k] * 100, fits: used <= quota[k] + 1e-9 });
    fit = Math.min(fit, Math.max(0, f));
  });
  return { dims: dims, given: dims.length > 0, fits: dims.every(function (d) { return d.fits; }), maxExecutors: dims.length ? fit : null };
}
/* Executors per node. memOnly mirrors YARN's DefaultResourceCalculator, which compares memory only. */
function nodePacking(nodeMemMiB, nodeCores, contMiB, contCores, memOnly) {
  var byMem = Math.floor(nodeMemMiB / contMiB + 1e-9), byCpu = Math.floor(nodeCores / contCores + 1e-9);
  var n = Math.max(0, memOnly ? byMem : Math.min(byMem, byCpu)), usedCores = n * contCores, usedMem = n * contMiB;
  // Never report negative idle: what goes past the node is oversubscription (only possible with memory-only packing).
  return { n: n, byMem: byMem, byCpu: byCpu, usedMemMiB: usedMem, usedCores: usedCores,
    idleMemMiB: Math.max(0, nodeMemMiB - usedMem), idleCores: Math.max(0, round2(nodeCores - usedCores)),
    overCores: Math.max(0, round2(usedCores - nodeCores)), memOnly: !!memOnly };
}
function aN(n) { return (/^(8|11|18)/.test(String(n)) ? 'an ' : 'a ') + n; }
function round2(x) { return Math.round(x * 100) / 100; }

/* ---- Size a job ---- */
function defaults(platform) {
  return {
    platform: platform || 'yarn', inputGB: 100, format: 'columnar', shuffleGB: null, cacheGB: 0, skew: 1,
    lang: 'pydf', waves: ASSUME.waves, expansion: null, cores: null,
    memMode: 'node', memPerCoreGB: ASSUME.memPerCoreGB, pythonPerCoreMB: null,
    maxPartitionMB: 128, advisoryMB: 64, memoryFraction: D.memoryFraction, storageFraction: D.storageFraction,
    overheadFactor: null, minOverheadMB: D.minOverheadMiB, offHeapMB: 0, minShuffle200: false,
    deployMode: 'cluster', driverMemGB: ASSUME.driverMemGB, driverCores: ASSUME.driverCores, medianTaskSec: null,
    yarnMaxAllocMB: null, yarnMaxVcores: null, yarnMinAllocMB: D.yarnMinAllocMb, // blank max = whole node (Assumption)
    nmMemMB: D.yarnNmMemoryMb, nmVcores: D.yarnNmVcores, calc: 'memory', queueCores: null, queueMemGB: null,
    k8sNodeCpu: 7.5, k8sNodeMemGB: 28, nsCpu: null, nsMemGB: null, k8sLimits: true,
    nodeSpec: 'derive', nodeCores: ASSUME.nodeCores, nodeMemGB: ASSUME.nodeMemGB,
    reserveCores: platform === 'k8s' ? ASSUME.k8sReserveCpu : ASSUME.yarnReserveCores, reserveMemGB: null,
    machine: 'n2-standard-16', customVcpu: 8, customMemGB: 32, gcpYarnShare: ASSUME.gcpYarnShare, maxWorkers: null,
    goal: 'waves', targetStageMin: ASSUME.targetStageMin, scanHeavy: false, mode: 'estimate', headroom: ASSUME.headroom,
    mTasks: null, mMedianSec: null, mMaxSec: null, mPeakMedMB: null, mPeakMaxMB: null, mSpillMemMB: null, mSpillDiskMB: null, mGcSec: null, mShuffleReadGB: null
  };
}

function machineSpec(inp) {
  if (inp.machine === 'custom') return [num(inp.customVcpu, 8), num(inp.customMemGB, 32)];
  return MACHINES[inp.machine] || MACHINES['n2-standard-16'];
}

/* Fill defaults. Old inputs that give NodeManager or allocatable sizes without nodeSpec mean direct entry. */
function prep(raw) {
  raw = raw || {};
  var inp = Object.assign(defaults(raw.platform), raw);
  if (raw.nodeSpec == null) {
    var y = raw.nmMemMB != null || raw.nmVcores != null, k = raw.k8sNodeCpu != null || raw.k8sNodeMemGB != null;
    if ((inp.platform === 'yarn' && y) || (inp.platform === 'k8s' && k)) inp.nodeSpec = 'direct';
  }
  return inp;
}
/* Default reserve for memory in GB: YARN max(10%, 4 GB), Kubernetes 10%, both rounded up to whole GB (Assumptions). */
function autoReserveMemGB(platform, memGB) {
  return platform === 'k8s' ? Math.ceil(memGB * ASSUME.k8sReserveMemPct - 1e-9) : Math.max(ASSUME.yarnReserveMemMinGB, Math.ceil(memGB * ASSUME.yarnReserveMemPct - 1e-9));
}
/* One worker node: physical size, reserve for the OS and daemons, and what is left for executors. */
function nodeSpec(inp) {
  var p = inp.platform, phys, avail, direct = false, autoRes = false;
  if (p === 'gcp') {
    var m = machineSpec(inp);
    phys = { cores: m[0], memMiB: m[1] * 1024 };
    avail = { cores: m[0], memMiB: Math.floor(m[1] * 1024 * num(inp.gcpYarnShare, ASSUME.gcpYarnShare)) };
  } else {
    phys = { cores: Math.max(0, num(inp.nodeCores, ASSUME.nodeCores)), memMiB: Math.max(0, num(inp.nodeMemGB, ASSUME.nodeMemGB)) * 1024 };
    if (inp.nodeSpec === 'direct') {
      direct = true;
      avail = p === 'k8s' ? { cores: num(inp.k8sNodeCpu, 7.5), memMiB: num(inp.k8sNodeMemGB, 28) * 1024 } : { cores: num(inp.nmVcores, D.yarnNmVcores), memMiB: num(inp.nmMemMB, D.yarnNmMemoryMb) };
    } else {
      var rc = Math.max(0, num(inp.reserveCores, p === 'k8s' ? ASSUME.k8sReserveCpu : ASSUME.yarnReserveCores));
      autoRes = inp.reserveMemGB == null || inp.reserveMemGB === '';
      var rmGB = autoRes ? autoReserveMemGB(p, phys.memMiB / 1024) : Math.max(0, num(inp.reserveMemGB, 0));
      avail = { cores: Math.max(0, p === 'k8s' ? round2(phys.cores - rc) : Math.floor(phys.cores - rc + 1e-9)), memMiB: Math.max(0, Math.floor(phys.memMiB - rmGB * 1024)) };
    }
  }
  // A directly entered size above the physical one: draw the node at the entered size.
  var shown = { cores: Math.max(phys.cores, avail.cores), memMiB: Math.max(phys.memMiB, avail.memMiB) };
  return { phys: phys, avail: avail, shown: shown, reserve: { cores: round2(shown.cores - avail.cores), memMiB: shown.memMiB - avail.memMiB },
    direct: direct, autoReserve: autoRes, overPhys: avail.cores > phys.cores + 1e-9 || avail.memMiB > phys.memMiB + 1e-9 };
}

function blank(v) { return v == null || v === '' || !isFinite(parseFloat(v)); }
/* Per-platform limits in one shape: node memory/cores for packing, max container, rounding step. */
function platformLimits(inp) {
  var p = inp.platform, ns = nodeSpec(inp), a = ns.avail;
  if (p === 'k8s') return { nodeMemMiB: a.memMiB, nodeCores: a.cores, maxMemMiB: a.memMiB, maxCores: a.cores, step: 0, memOnly: false, node: ns };
  if (p === 'gcp') return { nodeMemMiB: a.memMiB, nodeCores: a.cores, maxMemMiB: a.memMiB, maxCores: a.cores, step: num(inp.yarnMinAllocMB, D.yarnMinAllocMb), memOnly: inp.calc !== 'dominant', machine: [ns.phys.cores, ns.phys.memMiB / 1024], node: ns };
  return { nodeMemMiB: a.memMiB, nodeCores: a.cores, maxMemMiB: blank(inp.yarnMaxAllocMB) ? a.memMiB : num(inp.yarnMaxAllocMB, D.yarnMaxAllocMb), maxCores: blank(inp.yarnMaxVcores) ? a.cores : num(inp.yarnMaxVcores, D.yarnMaxVcores), step: num(inp.yarnMinAllocMB, D.yarnMinAllocMb), memOnly: inp.calc !== 'dominant', node: ns };
}

function sizeJob(raw) {
  var inp = prep(raw);
  var p = inp.platform, isPy = inp.lang !== 'jvm', steps = [], warn = [];
  var lim = platformLimits(inp), measured = inp.mode === 'measured';
  var cores = Math.max(1, Math.round(num(inp.cores, ASSUME.cores[p] || 4))), waves = Math.max(1, num(inp.waves, 2));
  var expansion = num(inp.expansion, ASSUME.expansion[inp.format] || 3), skew = Math.max(1, num(inp.skew, 1));
  var maxPB = num(inp.maxPartitionMB, 128) * MiB, adv = num(inp.advisoryMB, 64) * MiB;
  var frac = num(inp.memoryFraction, D.memoryFraction), sfrac = num(inp.storageFraction, D.storageFraction);
  var mTasks = measured ? Math.round(num(inp.mTasks, 0)) : 0, mMed = measured ? num(inp.mMedianSec, 0) : 0, mMax = measured ? num(inp.mMaxSec, 0) : 0;
  var mPeakMax = measured ? num(inp.mPeakMaxMB, 0) : 0, mPeakMed = measured ? num(inp.mPeakMedMB, 0) : 0;
  var mSpillMem = measured ? num(inp.mSpillMemMB, 0) : 0, mSpillDisk = measured ? num(inp.mSpillDiskMB, 0) : 0, mGc = measured ? num(inp.mGcSec, 0) : 0;
  var mShuf = measured ? num(inp.mShuffleReadGB, 0) : 0, headroom = Math.max(1, num(inp.headroom, ASSUME.headroom));
  var inputB = num(inp.inputGB, 0) * GiB;
  var shuffleB = mShuf > 0 ? mShuf * GiB : (inp.shuffleGB == null || inp.shuffleGB === '' ? num(inp.inputGB, 0) : num(inp.shuffleGB, 0)) * GiB;
  var taskSec = mMed > 0 ? mMed : num(inp.medianTaskSec, 0);
  var measuredSkew = mMed > 0 && mMax > 0 ? mMax / mMed : null;
  if (measured && measuredSkew) skew = Math.max(1, measuredSkew);

  // 1. tasks
  var inTasks = inputTasks(inputB, maxPB), shufRec = shufflePartitionsFor(shuffleB, adv);
  var shufSet = inp.minShuffle200 ? Math.max(D.shufflePartitions, shufRec) : Math.max(1, shufRec);
  var computedWidest = Math.max(inTasks, shufSet), widest = mTasks > 0 ? mTasks : computedWidest;
  var tasksStep = { id: 'tasks', t: 'Tasks in the widest stage', v: widest + ' tasks',
    f: mTasks > 0 ? 'measured: the widest stage ran ' + mTasks + ' tasks; shuffle partitions = ceil(' + humanBytes(shuffleB) + ' / ' + humanBytes(adv) + ') = ' + shufRec :
      'input tasks = ceil(' + humanBytes(inputB) + ' / ' + humanBytes(maxPB) + ') = ' + inTasks + '; shuffle partitions = ceil(' + humanBytes(shuffleB) + ' / ' + humanBytes(adv) + ') = ' + shufRec + '; widest = max = ' + widest,
    n: 'One file-scan task reads up to spark.sql.files.maxPartitionBytes. Many small files make more, smaller tasks, because each file also costs spark.sql.files.openCostInBytes (4 MB). After a shuffle, AQE coalesces partitions toward the advisory size, so setting spark.sql.shuffle.partitions to this number is a safe starting point.',
    src: [SRC.sqlPart, SRC.aqeCoalesce] };

  // 2. memory need per task: the widest shuffle-side stage, not the input split
  var inSplit = inputB > 0 ? Math.min(maxPB, inputB / Math.max(1, inTasks)) : 0;
  var shufPart = shufRec > 0 ? shuffleB / shufRec : 0;
  var partB = inp.scanHeavy ? Math.max(inSplit, shufPart) : shufPart;
  var needSource = inp.scanHeavy && inSplit > shufPart ? 'scan' : 'shuffle', needMiB, needF;
  if (measured && (mPeakMax > 0 || mPeakMed > 0)) {
    var peak = mPeakMax > 0 ? mPeakMax : mPeakMed * skew;
    needMiB = (peak + mSpillMem) * headroom; needSource = 'measured';
    needF = 'need per task = (' + (mPeakMax > 0 ? 'max Peak Execution Memory ' + human(mPeakMax) : 'median Peak Execution Memory ' + human(mPeakMed) + ' x ' + round1(skew) + ' skew') +
      (mSpillMem > 0 ? ' + max Spill (Memory) ' + human(mSpillMem) : '') + ') x ' + headroom + ' headroom = ' + human(needMiB);
  } else {
    if (measured) warn.push({ sev: 'Info', m: 'Measured mode without Peak Execution Memory: memory falls back to the estimate from shuffle size. Tick "Peak Execution Memory" under Show Additional Metrics on the stage page and enter its Max.' });
    needMiB = partB / MiB * expansion * skew;
    needF = 'largest ' + (needSource === 'scan' ? 'scan split' : 'shuffle partition') + ' = ' + (needSource === 'scan' ? human(inSplit / MiB) : humanBytes(shuffleB) + ' / ' + shufRec + ' = ' + human(shufPart / MiB)) +
      '; need per task = ' + human(partB / MiB) + ' x ' + expansion + ' expansion x ' + round1(skew) + ' skew = ' + human(needMiB);
  }

  // 3. driver (does not depend on the executor count)
  var dHeap = Math.round(num(inp.driverMemGB, 2) * 1024), dCores = Math.max(1, Math.round(num(inp.driverCores, 1)));
  var dFactor = p === 'k8s' && isPy && (inp.overheadFactor == null || inp.overheadFactor === '') ? D.k8sNonJvmOverheadFactor : (inp.overheadFactor == null || inp.overheadFactor === '' ? D.overheadFactor : num(inp.overheadFactor, 0.1));
  var dOv = overheadMiB(dHeap, dFactor, D.minOverheadMiB), driverCont, driverCores;
  if (p !== 'k8s' && inp.deployMode === 'client') { driverCont = yarnRound(D.yarnAmMemoryMiB + overheadMiB(D.yarnAmMemoryMiB, 0.1, 384), lim.step); driverCores = D.yarnAmCores; }
  else { driverCont = p === 'k8s' ? dHeap + dOv : yarnRound(dHeap + dOv, lim.step); driverCores = dCores; }

  // executor shape for a given count (the cache is spread over the executors)
  var factor = overheadFactor(p, isPy, inp.overheadFactor), minOv = num(inp.minOverheadMB, D.minOverheadMiB);
  var pyPerCore = inp.pythonPerCoreMB == null || inp.pythonPerCoreMB === '' ? ASSUME.pythonPerCoreMB[inp.lang] || 0 : num(inp.pythonPerCoreMB, 0);
  var offHeap = Math.max(0, num(inp.offHeapMB, 0));

  // 3b. fit executors to the node: cores per executor, executors per node, and the node's memory share
  var nodeFit = inp.memMode === 'node', coresSet = inp.cores != null && inp.cores !== '' && isFinite(parseFloat(inp.cores));
  var isK8s = p === 'k8s', hstep = ASSUME.heapStepMiB, cacheTotal = Math.max(0, num(inp.cacheGB, 0)) * 1024;
  function pyFor(c) { return isPy ? Math.round(pyPerCore * c) : 0; }
  function contFor(heap, c) { var raw = heap + overheadMiB(heap, factor, minOv) + offHeap + pyFor(c); return isK8s ? raw : yarnRound(raw, lim.step); }
  // Executor count each goal would produce for c cores, so the node fit spreads the cache over the same count the goal will use.
  function goalCountFor(c) {
    if (inp.goal === 'quota') return ceil(widest / c); // the quota goal fills up to one wave; the quota may lower it later
    if (inp.goal === 'time' && taskSec > 0) return executorsForTime(widest, taskSec, c, num(inp.targetStageMin, ASSUME.targetStageMin) * 60);
    return executorsNeeded(widest, c, waves);
  }
  function needHeapFor(c) { var n = goalCountFor(c); return heapForTask(needMiB, c, frac, n > 0 ? cacheTotal / n : 0); }
  function shareTarget(n) { var t = Math.min(Math.floor(lim.nodeMemMiB / n), lim.maxMemMiB); return isK8s ? t : Math.floor(t / lim.step) * lim.step; }
  function heapForCont(target, c, n) {
    function at(st) { var h = Math.floor(target / st) * st; while (h > st && contFor(h, c) > target) h -= st; return h; }
    var h = at(hstep);
    // Kubernetes does not round pods, so with many pods per node the 512 MB steps can add up to a whole idle pod: use 64 MB steps then.
    if (isK8s && n > 1 && (target - contFor(h, c)) * n >= contFor(h, c)) h = at(64);
    return h;
  }
  function fitFor(c) {
    var minCont = contFor(needHeapFor(c), c), byMem = Math.floor(lim.nodeMemMiB / minCont + 1e-9), opts = [], best = { c: c, n: 0, req: c, util: 0, minCont: minCont, memLimited: false };
    if (isK8s) {
      // Kubernetes accepts a fractional CPU request, so k pods of c task slots can share the allocatable CPU exactly.
      for (var k = 1; k <= Math.floor(lim.nodeCores / (c * ASSUME.minRequestRatio) + 1e-9); k++) {
        var rq = Math.min(c, Math.floor(lim.nodeCores / k * 1000 + 1e-6) / 1000);
        if (rq >= c * ASSUME.minRequestRatio - 1e-9) opts.push([k, rq]);
      }
    } else if (c <= lim.maxCores) opts.push([Math.floor(lim.nodeCores / c + 1e-9), c]);
    opts.forEach(function (o) {
      var n = Math.min(o[0], byMem), u = n * o[1] / lim.nodeCores;
      if (n > 0 && (u > best.util + 1e-9 || (Math.abs(u - best.util) < 1e-9 && o[1] > best.req))) best = { c: c, n: n, req: o[1], util: u, minCont: minCont, memLimited: o[0] > byMem };
    });
    if (best.n > 0) {
      var t = shareTarget(best.n), h = Math.max(needHeapFor(c), heapForCont(t, c, best.n)), ct = contFor(h, c);
      best.heapOk = h < ASSUME.heapWarnGB * 1024;
      best.agree = !lim.memOnly || Math.floor(lim.nodeMemMiB / ct + 1e-9) === best.n;
    }
    return best;
  }
  var fitNode = null, cands = [];
  if (nodeFit && !coresSet) {
    for (var cc = ASSUME.coreRange[0]; cc <= ASSUME.coreRange[1]; cc++) { var fc = fitFor(cc); if (fc.n > 0) cands.push(fc); }
    cands.sort(function (a, b) {
      return (b.agree - a.agree) || (Math.round(b.util * 100) - Math.round(a.util * 100)) || (b.heapOk - a.heapOk) ||
        (Math.abs(a.c - 4.5) - Math.abs(b.c - 4.5)) || (a.c - b.c);
    });
    if (cands.length) { fitNode = cands[0]; cores = fitNode.c; }
  }
  if (!fitNode) {
    if (!coresSet && nodeFit) cores = Math.max(1, Math.min(ASSUME.cores[p] || 4, Math.floor(lim.maxCores)));
    fitNode = fitFor(cores);
  }
  var reqCores = nodeFit && fitNode.n > 0 ? fitNode.req : cores;
  var nodeTarget = nodeFit && fitNode.n > 0 ? shareTarget(fitNode.n) : null, nodeHeap = nodeTarget ? heapForCont(nodeTarget, cores, fitNode.n) : null;
  var shareCapped = nodeTarget != null && Math.floor(lim.nodeMemMiB / fitNode.n) > lim.maxMemMiB;
  var pyMem = pyFor(cores);
  function shape(n) {
    var cacheMiB = n > 0 ? cacheTotal / n : 0, derived = heapForTask(needMiB, cores, frac, cacheMiB), heap;
    heap = inp.memMode === 'perCore' ? Math.max(1024, Math.round(cores * num(inp.memPerCoreGB, 4)) * 1024) : derived;
    if (nodeHeap != null) heap = Math.max(derived, nodeHeap);
    var u = unifiedMemory(heap, frac, sfrac), pool = executionPool(u, cacheMiB), ov = overheadMiB(heap, factor, minOv);
    var raw0 = heap + ov + offHeap + pyMem;
    return { cacheMiB: cacheMiB, derived: derived, heap: heap, u: u, pool: pool, typical: pool / cores, worst: pool / (2 * cores), ov: ov, raw0: raw0, cont: p === 'k8s' ? raw0 : yarnRound(raw0, lim.step) };
  }
  var quota = { cores: 0, memMiB: 0 }, qLabel = 'queue';
  if (p === 'yarn') { quota = { cores: num(inp.queueCores, 0), memMiB: num(inp.queueMemGB, 0) * 1024 }; }
  else if (p === 'k8s') { quota = { cores: num(inp.nsCpu, 0), memMiB: num(inp.nsMemGB, 0) * 1024 }; qLabel = 'namespace quota'; }
  else qLabel = 'cluster at max workers';
  if (p === 'gcp' && num(inp.maxWorkers, 0) > 0) quota = { cores: lim.memOnly ? 0 : num(inp.maxWorkers, 0) * lim.nodeCores, memMiB: num(inp.maxWorkers, 0) * lim.nodeMemMiB };
  function fit(n, cont) {
    var q = quotaFit(quota, { cores: driverCores, memMiB: driverCont }, { cores: reqCores, memMiB: cont, n: n });
    if (p !== 'k8s' && lim.memOnly && q.given && quota.memMiB > 0) {
      // DefaultResourceCalculator compares memory only, so vcores are shown but do not limit the fit.
      var qm = quotaFit({ cores: 0, memMiB: quota.memMiB }, { cores: driverCores, memMiB: driverCont }, { cores: reqCores, memMiB: cont, n: n });
      q.dims.forEach(function (d) { if (d.k === 'cores') d.info = true; });
      q.fits = qm.fits; q.maxExecutors = qm.maxExecutors;
    }
    return q;
  }

  // 4. executors from the goal
  var goal = inp.goal === 'time' || inp.goal === 'quota' ? inp.goal : 'waves', goalUsed = goal, oneWave = ceil(widest / cores);
  var execWaves = executorsNeeded(widest, cores, waves), targetSec = num(inp.targetStageMin, ASSUME.targetStageMin) * 60, execs, execF, execN;
  if (goal === 'time' && !(taskSec > 0)) { goalUsed = 'waves'; warn.push({ sev: 'Info', m: 'The target-time goal needs a measured median task time (Spark UI stage page, Summary Metrics, Duration, Median). Using rounds of tasks until you enter one.' }); }
  if (goalUsed === 'time') {
    execs = executorsForTime(widest, taskSec, cores, targetSec);
    execF = 'ceil(' + widest + ' tasks x ' + taskSec + ' s / (' + cores + ' cores x ' + Math.round(targetSec) + ' s)) = ' + ceil(widest * taskSec / (cores * targetSec)) + (execs === oneWave && ceil(widest * taskSec / (cores * targetSec)) > oneWave ? ', capped at one wave = ' + oneWave : '');
    execN = 'An estimate for the widest stage only: it assumes tasks take about the median time and ignores skew, scheduling delay and executor start-up. Tasks run in whole rounds, so the result can be a little above or below the target.';
    if (taskSec > targetSec) warn.push({ sev: 'Medium', m: 'The target (' + fmtSec(targetSec) + ') is shorter than one median task (' + fmtSec(taskSec) + '). Even one wave takes at least one task time. Use smaller partitions to make tasks shorter.' });
  } else {
    execs = execWaves;
    execF = 'ceil(' + widest + ' tasks / (' + cores + ' cores x ' + waves + ' waves)) = ' + execs;
    execN = 'Each core runs one task at a time (spark.task.cpus = 1). Fewer waves means more executors and a shorter stage; more waves means a smaller request that takes longer. Giving each executor more memory does not change this count: the task count comes from the data, and only cores decide how many tasks run at once.';
  }
  var sh = shape(execs), q0 = fit(execs, sh.cont);
  if (goal === 'quota') {
    if (!q0.given) { goalUsed = 'waves'; warn.push({ sev: 'Info', m: 'The fit-my-quota goal needs a ' + qLabel + ' in step 3. Using rounds of tasks until you enter one.' }); }
    else {
      for (var it = 0; it < 3; it++) {
        var m = Math.max(0, Math.min(q0.maxExecutors, oneWave));
        sh = shape(m); q0 = fit(m, sh.cont); execs = m;
        if (q0.fits) break;
      }
      execF = 'executors that fit = floor((' + qLabel + ' - driver) / one executor), capped at one wave (' + oneWave + ') = ' + execs;
      execN = 'Uses everything the ' + qLabel + ' allows after the driver. The widest stage then runs in ' + (execs > 0 ? ceil(widest / (execs * cores)) : 'no') + ' rounds' + (taskSec > 0 && execs > 0 ? ', about ' + fmtSec(ceil(widest / (execs * cores)) * taskSec) : '') + '. On a shared queue, other jobs may be using part of it.';
      if (execs === 0) warn.push({ sev: 'High', m: 'Not even one executor fits in the ' + qLabel + ' after the driver.' });
    }
  }
  var heap = sh.heap, u = sh.u, pool = sh.pool, ov = sh.ov, raw0 = sh.raw0, cont = sh.cont, cacheMiB = sh.cacheMiB;
  var share = { min: sh.worst, max: sh.typical, typical: sh.typical, worst: sh.worst };
  var q = q0, total = { cores: round2(execs * reqCores + driverCores), memMiB: execs * cont + driverCont };

  steps.push(tasksStep);
  steps.push({ id: 'execs', t: 'Executors needed' + (goalUsed === 'time' ? ' (target stage time)' : goalUsed === 'quota' ? ' (fit my quota)' : ' (rounds of tasks)'), v: execs + ' executors',
    f: execF, n: execN, src: [SRC.tuningPar], a: goalUsed === 'waves' ? ['waves'] : [] });
  steps.push({ id: 'need', t: 'Memory need per task', v: human(needMiB),
    f: needF,
    n: needSource === 'measured' ? 'Peak Execution Memory is what the largest task really used for sorts, aggregations and joins. Spill (Memory) is data that did not fit and was pushed to disk, so it is added back. The headroom is an Assumption.' :
      'A Parquet or ORC scan streams rows, so it holds little per task. The operators that hold data per task (sort, hash aggregation, joins, window functions) run after a shuffle, so the need comes from the largest shuffle partition.' + (inp.scanHeavy ? ' The scan stage also aggregates or sorts here, so the input split is included.' : ''),
    src: [SRC.tuningSize, SRC.aqeCoalesce], a: needSource === 'measured' ? ['headroom'] : ['expansion'].concat(skew > 1 && !measured ? ['skew'] : []) });
  var ns = lim.node, cpuWord = isK8s ? ' CPU' : ' vcores';
  steps.push({ id: 'worker', t: 'Worker node and what is left for executors', v: lim.nodeCores + cpuWord + ', ' + human(lim.nodeMemMiB),
    f: 'node = ' + ns.phys.cores + ' cores, ' + human(ns.phys.memMiB) + '; ' + (p === 'gcp' ? 'YARN memory = ' + human(ns.phys.memMiB) + ' x ' + num(inp.gcpYarnShare, ASSUME.gcpYarnShare) + ' = ' + human(lim.nodeMemMiB) + '; vcores = all ' + lim.nodeCores :
      ns.direct ? (isK8s ? 'allocatable entered: ' : 'NodeManager settings entered: ') + lim.nodeCores + cpuWord + ', ' + human(lim.nodeMemMiB) + (ns.overPhys ? '' : ' (reserve ' + ns.reserve.cores + ' cores, ' + human(ns.reserve.memMiB) + ')') :
      'reserve ' + ns.reserve.cores + ' core' + (ns.reserve.cores === 1 ? '' : 's') + ' and ' + human(ns.reserve.memMiB) + (ns.autoReserve ? (isK8s ? ' (10% of memory, rounded up)' : ' (max(10% of memory, 4 GB), rounded up)') : '') + '; available = ' + lim.nodeCores + cpuWord + ', ' + human(lim.nodeMemMiB)),
    n: isK8s ? 'Pods are scheduled against node allocatable = capacity - kube-reserved - system-reserved - eviction threshold. Kubernetes sets no kube-reserved or system-reserved by default, and the kubelet\'s default hard eviction threshold is memory.available<100Mi; managed services apply their own reserves, so read Allocatable from kubectl describe node when you can.' :
      p === 'gcp' ? 'Google sets yarn.nodemanager.resource.memory-mb from the machine type but does not document the formula, so the share for YARN is an Assumption.' :
      'YARN offers containers only yarn.nodemanager.resource.memory-mb and yarn.nodemanager.resource.cpu-vcores per node. Hadoop defaults them to 8192 MB and 8 vcores unless hardware detection is on, so clusters set them by hand, leaving room for the OS, the DataNode and the NodeManager itself.',
    src: isK8s ? [SRC.k8sAlloc] : p === 'gcp' ? [SRC.gcpProps, SRC.gcpMachines] : [SRC.yarnDefault], a: p === 'gcp' ? ['gcpYarnShare'] : ns.direct ? [] : ['reserveCores'] });
  if (ns.overPhys) warn.push({ sev: 'Medium', m: (isK8s ? 'Allocatable' : 'The NodeManager settings') + ' (' + lim.nodeCores + cpuWord + ', ' + human(lim.nodeMemMiB) + ') are larger than the node (' + ns.phys.cores + ' cores, ' + human(ns.phys.memMiB) + '). Check the cores and RAM per node.' });
  if (!(lim.nodeCores > 0) || !(lim.nodeMemMiB > 0)) warn.push({ sev: 'High', m: 'Nothing is left for executors after the reserve. Lower the reserve or use a larger node.' });
  var nodeName = isK8s ? 'node allocatable' : p === 'gcp' ? 'YARN memory on one worker' : 'one NodeManager', cpuU = isK8s ? ' CPU' : ' vcores';
  if (nodeFit) {
    var perNode = fitNode.n, reqTxt = reqCores !== cores ? cores + ' cores (' + reqCores + ' CPU)' : cores + ' cores';
    steps.push({ id: 'node', t: 'Fit executors to the node', v: perNode + ' x ' + reqTxt + ' per node',
      f: (coresSet ? 'cores per executor = ' + cores + ' (your input); ' : 'tried ' + cands.map(function (c) { return c.c + ' cores: ' + c.n + ' per node, ' + Math.round(c.util * 100) + '% of CPU' + (c.req !== c.c ? ' (request ' + c.req + ')' : ''); }).join('; ') + '; chosen ' + cores + ' cores; ') +
        'executors per node = ' + (perNode > 0 ? (reqCores !== cores ? 'floor(' + lim.nodeCores + ' / ' + reqCores + ')' : 'floor(' + lim.nodeCores + ' / ' + cores + ')') + (fitNode.memLimited ? ', limited by memory' : '') + ' = ' + perNode : 'none fit') + '; CPU used = ' + round2(perNode * reqCores) + ' of ' + lim.nodeCores + cpuU,
      n: (coresSet ? 'Your cores value is kept; only the memory is fitted to the node. ' : 'Cores per executor are chosen to leave the fewest cores idle on one node (' + nodeName + ', ' + lim.nodeCores + cpuU + '), preferring 4 to 5 cores on a tie: executors with more cores share one heap and one copy of broadcasts, but very large ones have long GC pauses. ') +
        (reqCores !== cores ? 'Kubernetes accepts a fractional CPU request, so spark.kubernetes.executor.request.cores=' + reqCores + ' lets ' + perNode + ' executors with ' + cores + ' task slots each use all ' + lim.nodeCores + ' allocatable CPU. Tasks get slightly less than one full CPU each, which suits most Spark work because tasks also wait on I/O. spark.executor.cores still sets the task slots. ' : '') +
        (lim.memOnly ? 'With the memory-only resource calculator YARN does not count vcores, so the memory is sized to the node share below to make memory-based packing give this same count.' : ''),
      src: isK8s ? [SRC.k8sProps, SRC.k8sAlloc] : [SRC.capSched, SRC.yarnDefault], a: coresSet ? [] : ['cores'] });
  }
  steps.push({ id: 'heap', t: 'Executor heap (spark.executor.memory)', v: human(heap),
    f: (nodeHeap != null ? 'container target = floor(' + human(lim.nodeMemMiB) + ' / ' + fitNode.n + ')' + (shareCapped ? ', capped at the maximum container ' + human(lim.maxMemMiB) : '') + (isK8s ? '' : ', rounded down to a multiple of ' + lim.step + ' MB') + ' = ' + human(nodeTarget) +
        '; heap = largest ' + (nodeHeap % 512 ? '64' : '512') + ' MB step with heap + overhead' + (pyMem ? ' + PySpark' : '') + (offHeap ? ' + off-heap' : '') + ' within it = ' + human(nodeHeap) + '; need-based minimum = ' + human(sh.derived) + '; heap = ' + human(heap) :
      inp.memMode === 'perCore' ? 'heap = ' + cores + ' cores x ' + num(inp.memPerCoreGB, 4) + ' GB = ' + human(heap) :
      'heap = (' + cores + ' tasks x ' + human(needMiB) + (cacheMiB > 0 ? ' + ' + human(cacheMiB) + ' cache' : '') + ') / ' + frac + ' + 300 MB, rounded up to whole GB = ' + human(heap)) +
      '; typical share = pool / ' + cores + ' = ' + human(share.typical) + '; worst case = pool / ' + (2 * cores) + ' = ' + human(share.worst),
    n: (nodeHeap != null ? 'The node\'s remaining memory cannot be used once its cores are taken, so give it to the executors: less spill, room for cache. The need-based heap is the floor. ' : '') + 'Unified memory is (heap - 300 MB) x spark.memory.fraction. With N tasks running, each task can take between 1/(2N) and 1/N of the execution pool; when all N are busy each gets about 1/N, so the heap is sized for that typical share. Too little memory mostly means spill: slower, not a failure. OutOfMemoryError comes from things that cannot spill: a large broadcast table, huge single records, collect(), or Python UDF memory.',
    src: [SRC.tuningMem, SRC.execPool, SRC.unified] });
  if (share.typical + 1e-6 < needMiB) warn.push({ sev: 'Medium', m: 'The typical share per task (' + human(share.typical) + ') is below the need (' + human(needMiB) + '). Expect spill. Use more memory per core, fewer cores, or smaller partitions.' });
  if (heap >= ASSUME.heapWarnGB * 1024) warn.push({ sev: 'Medium', m: 'Heap is ' + human(heap) + '. At about 32 GB and above the JVM cannot use compressed object pointers, so the same data takes more memory. Prefer more, smaller executors per node (fewer cores each).' });
  var capIdle = shareCapped ? Math.max(0, lim.nodeMemMiB - fitNode.n * cont) : 0;
  if (shareCapped) warn.push({ sev: capIdle >= 0.1 * lim.nodeMemMiB ? 'Medium' : 'Info', id: 'max-alloc', m: 'The maximum container size limits the node fit: each executor\'s share of the node is ' + human(Math.floor(lim.nodeMemMiB / fitNode.n)) + ', but yarn.scheduler.maximum-allocation-mb is ' + Math.round(lim.maxMemMiB) + ' MB' + (lim.maxMemMiB === D.yarnMaxAllocMb ? ' (the Hadoop default)' : '') + (lim.maxCores < lim.nodeCores ? ' and yarn.scheduler.maximum-allocation-vcores is ' + lim.maxCores : '') + ', so executors stay small' + (capIdle > 0 ? ' and ' + human(capIdle) + ' per node stays idle' : '') + '. Raise yarn.scheduler.maximum-allocation-mb to the NodeManager memory (' + Math.round(lim.nodeMemMiB) + ' MB)' + (lim.maxCores < lim.nodeCores ? ' and yarn.scheduler.maximum-allocation-vcores (' + lim.maxCores + ') to ' + lim.nodeCores : '') + ' in yarn-site.xml, as many clusters do; or set Advanced limits here to match your cluster.' });
  steps.push({ id: 'container', t: p === 'k8s' ? 'Executor pod memory (request = limit)' : 'YARN container per executor', v: human(cont),
    f: 'overhead = max(' + factor + ' x ' + human(heap) + ', ' + minOv + ' MB) = ' + human(ov) + '; ' + human(heap) + ' + ' + human(ov) +
      (offHeap ? ' + ' + human(offHeap) + ' off-heap' : '') + (pyMem ? ' + ' + human(pyMem) + ' PySpark' : '') + ' = ' + human(raw0) +
      (p === 'k8s' ? '' : '; rounded up to a multiple of ' + lim.step + ' MB = ' + human(cont)),
    n: (p === 'k8s' ? 'Spark sets the pod memory request and limit to heap + overhead (+ PySpark memory and off-heap if set). ' + (isPy ? 'This is a Python app, so the overhead factor defaults to 0.40 on Kubernetes. ' : '') :
      'YARN rounds every request up to a multiple of yarn.scheduler.minimum-allocation-mb. ') +
      (isPy ? 'Python worker processes live outside the JVM heap, in overhead or in spark.executor.pyspark.memory.' : 'Overhead covers JVM metaspace, thread stacks, NIO buffers and other native memory.'),
    src: p === 'k8s' ? [SRC.appProps, SRC.k8sProps] : [SRC.appProps, SRC.yarnDefault], a: isPy && pyMem ? ['pythonPerCoreMB'] : [] });
  if (cont > lim.maxMemMiB) warn.push({ sev: 'High', m: 'One executor (' + human(cont) + ') is larger than the ' + (p === 'k8s' ? 'node allocatable memory' : 'maximum container') + ' (' + human(lim.maxMemMiB) + '). It can never be scheduled. Use fewer cores per executor or raise the limit.' });
  if (cores > lim.maxCores) warn.push({ sev: p === 'k8s' ? 'High' : 'Medium', m: cores + ' cores per executor is above the ' + (p === 'k8s' ? 'node allocatable CPU' : 'maximum vcores per container') + ' (' + lim.maxCores + ').' });

  steps.push({ id: 'driver', t: p === 'k8s' ? 'Driver pod' : (inp.deployMode === 'client' ? 'Application Master (client mode)' : 'Driver in the Application Master (cluster mode)'), v: human(driverCont) + ', ' + driverCores + ' core' + (driverCores > 1 ? 's' : ''),
    f: p !== 'k8s' && inp.deployMode === 'client' ? 'AM = 512 MB + max(0.10 x 512 MB, 384 MB), rounded = ' + human(driverCont) + ' (the driver itself runs on your client machine)' : 'driver heap ' + human(dHeap) + ' + overhead ' + human(dOv) + ' = ' + human(dHeap + dOv) + (p === 'k8s' ? '' : ', rounded = ' + human(driverCont)),
    n: 'The driver holds results of collect() (capped by spark.driver.maxResultSize, 1 GB by default) and builds broadcast tables before sending them out. Size it for the largest collect or broadcast, not for the data.',
    src: [SRC.appProps, SRC.yarn], a: ['driverMemGB'] });

  // 5. totals and quota
  var pack = nodePacking(lim.nodeMemMiB, lim.nodeCores, cont, reqCores, lim.memOnly);
  pack.byCpuOnly = Math.floor(lim.nodeCores / reqCores + 1e-9);
  if (pack.overCores > 0) warn.push({ sev: 'Medium', id: 'cpu-over', m: 'CPU oversubscribed: ' + round2(pack.usedCores) + ' vcores requested on ' + aN(lim.nodeCores) + '-vcore node. The default resource calculator packs by memory only, so ' + pack.n + ' executors land on each node and their tasks share ' + lim.nodeCores + ' vcores. Either set ' + (p === 'gcp' ? 'the cluster property capacity-scheduler:' : '') + 'yarn.scheduler.capacity.resource-calculator=org.apache.hadoop.yarn.util.resource.DominantResourceCalculator, or choose Heap size: Use the node fully so memory-based packing gives the same count as CPU-based packing (' + pack.byCpuOnly + ' per node).' });
  var idleMemPct = lim.nodeMemMiB > 0 ? pack.idleMemMiB / lim.nodeMemMiB * 100 : 0, idleCpuPct = lim.nodeCores > 0 ? pack.idleCores / lim.nodeCores * 100 : 0, verdict;
  if (pack.n === 0) verdict = { sev: 'bad', t: 'No executor fits on one node' };
  else if (pack.overCores > 0) verdict = { sev: 'bad', t: 'CPU oversubscribed: ' + round2(pack.usedCores) + ' vcores requested on ' + aN(lim.nodeCores) + '-vcore node' };
  else if (idleMemPct >= ASSUME.idleWarnPct || idleCpuPct >= ASSUME.idleWarnPct) verdict = { sev: 'warn', t: (idleMemPct >= idleCpuPct ? Math.round(idleMemPct) + '% of memory idle' : Math.round(idleCpuPct) + '% of CPU idle') + (inp.memMode !== 'node' ? ': switch to Use the node fully' : idleCpuPct > idleMemPct && pack.idleMemMiB < cont ? ': memory runs out before CPU on this node (more memory per vCPU, or less Python memory per core)' : ': try other cores per executor') };
  else verdict = { sev: 'ok', t: 'Node fully used: ' + pack.n + ' executor' + (pack.n === 1 ? '' : 's') + ' x ' + reqCores + cpuU + ', ' + (pack.idleCores > 0 ? pack.idleCores + cpuU + ' and ' : '') + human(pack.idleMemMiB) + ' idle' };
  var capExecs = q.given ? Math.min(execs, q.maxExecutors) : execs;
  steps.push({ id: 'total', t: 'Total request', v: total.cores + ' cores, ' + human(total.memMiB),
    f: execs + ' x (' + cores + ' cores, ' + human(cont) + ') + driver (' + driverCores + ', ' + human(driverCont) + ')',
    n: q.given ? (q.fits ? 'Fits in the ' + qLabel + '.' : 'Does not fit in the ' + qLabel + '. At most ' + q.maxExecutors + ' executors fit, so the widest stage needs ' + (q.maxExecutors > 0 ? ceil(widest / (q.maxExecutors * cores)) : 'infinite') + ' waves instead of ' + ceil(widest / Math.max(1, execs * cores)) + '.') : 'No quota given, so only the node fit is checked.',
    src: p === 'k8s' ? [SRC.k8sQuota] : (p === 'gcp' ? [SRC.gcpTuning] : [SRC.capSched]) });
  if (pack.n === 0) warn.push({ sev: 'High', m: 'No executor fits on one node. Make executors smaller.' });

  // 6. runtime and measured warnings
  var slots = execs * cores, rounds = slots > 0 ? ceil(widest / slots) : 0;
  var stageSec = taskSec > 0 && rounds > 0 ? rounds * taskSec : null;
  var gcPct = measured && mGc > 0 && mMed > 0 ? mGc / mMed * 100 : null;
  if (gcPct != null && gcPct >= ASSUME.gcHighPct) warn.push({ sev: 'Medium', m: 'GC time is ' + Math.round(gcPct) + '% of the median task time. The heap is crowded: fewer cores per executor or smaller partitions help more than GC tuning.' });
  if (measured && (mSpillDisk > 0 || mSpillMem > 0)) warn.push({ sev: 'Info', m: 'The measured run spilled (memory ' + human(mSpillMem) + ', disk ' + human(mSpillDisk) + ' for the largest task). Spill (Memory) is added to the need, so this size should remove most of it.' });
  if (measuredSkew != null && measuredSkew >= ASSUME.skewRatio) warn.push({ sev: 'Medium', m: 'The slowest task took ' + Math.round(measuredSkew) + 'x the median. That is skew: more executors will not shorten it. Keep AQE skew join on and salt hot keys in aggregations.' });

  // 7. config
  var conf = [];
  conf.push(['spark.executor.cores', String(cores)]);
  conf.push(['spark.executor.memory', memStr(heap)]);
  conf.push(['spark.executor.memoryOverhead', memStr(ov)]);
  if (pyMem) conf.push(['spark.executor.pyspark.memory', memStr(pyMem)]);
  if (offHeap) { conf.push(['spark.memory.offHeap.enabled', 'true']); conf.push(['spark.memory.offHeap.size', memStr(offHeap)]); }
  conf.push(['spark.driver.memory', memStr(dHeap)]);
  if (p === 'k8s' || inp.deployMode !== 'client') conf.push(['spark.driver.cores', String(dCores)]);
  conf.push(['spark.dynamicAllocation.enabled', 'true']);
  conf.push(['spark.dynamicAllocation.shuffleTracking.enabled', 'true']);
  conf.push(['spark.dynamicAllocation.maxExecutors', String(Math.max(1, capExecs))]);
  conf.push(['spark.sql.shuffle.partitions', String(shufSet)]);
  conf.push(['spark.sql.adaptive.enabled', 'true']);
  if (num(inp.maxPartitionMB, 128) !== 128) conf.push(['spark.sql.files.maxPartitionBytes', memStr(num(inp.maxPartitionMB, 128))]);
  if (num(inp.advisoryMB, 64) !== 64) conf.push(['spark.sql.adaptive.advisoryPartitionSizeInBytes', memStr(num(inp.advisoryMB, 64))]);
  if (frac !== D.memoryFraction) conf.push(['spark.memory.fraction', String(frac)]);
  if (sfrac !== D.storageFraction) conf.push(['spark.memory.storageFraction', String(sfrac)]);
  if (p === 'k8s' && reqCores !== cores) conf.push(['spark.kubernetes.executor.request.cores', String(reqCores)]);
  if (p === 'k8s' && inp.k8sLimits) conf.push(['spark.kubernetes.executor.limit.cores', String(cores)]);

  return { inp: inp, platform: p, isPython: isPy, cores: cores, waves: waves, expansion: expansion, skew: skew, measured: measured,
    goal: goal, goalUsed: goalUsed, taskSec: taskSec || null, targetSec: targetSec, execWaves: execWaves, oneWave: oneWave,
    inputTasks: inTasks, shuffleRec: shufRec, shufflePartitions: shufSet, widest: widest, executors: execs, capExecutors: capExecs,
    inputSplitMiB: inSplit / MiB, shufflePartMiB: shufPart / MiB, partitionMiB: partB / MiB, needMiB: needMiB, needSource: needSource,
    cacheMiB: cacheMiB, heap: heap, derivedHeap: sh.derived, memory: u, pool: pool, share: share, gcPct: gcPct, measuredSkew: measuredSkew,
    factor: factor, overhead: ov, pysparkMiB: pyMem, offHeapMiB: offHeap, containerRaw: raw0, container: cont,
    driver: { heap: dHeap, overhead: dOv, cont: driverCont, cores: driverCores }, total: total, quota: q, quotaLabel: qLabel, limits: lim, pack: pack, verdict: verdict, reqCores: reqCores, coresAuto: nodeFit && !coresSet, fit: { mode: inp.memMode, perNode: fitNode.n, req: reqCores, util: fitNode.util, candidates: cands, target: nodeTarget, capped: shareCapped },
    rounds: rounds, stageSec: stageSec, conf: conf, steps: steps, warnings: warn, node: ns, shapes: inp._noShapes ? null : shapesFor(inp, cores) };
}
/* Other executor shapes for the same job and node: each row is the full sizing with that many cores per executor. */
function shapesFor(inp, cur) {
  var cs = [];
  for (var c = ASSUME.coreRange[0]; c <= ASSUME.coreRange[1]; c++) cs.push(c);
  if (cs.indexOf(cur) < 0) { cs.push(cur); cs.sort(function (a, b) { return a - b; }); }
  return cs.map(function (c) {
    var r = sizeJob(Object.assign({}, inp, { cores: c, _noShapes: true })), k = r.pack, L = r.limits;
    var fits = k.n > 0 && r.container <= L.maxMemMiB + 1e-9 && c <= L.maxCores + 1e-9;
    return { c: c, req: r.reqCores, perNode: fits ? k.n : 0, heap: r.heap, cont: r.container, idleCores: k.idleCores, idleMemMiB: k.idleMemMiB,
      idleCpuPct: L.nodeCores > 0 ? k.idleCores / L.nodeCores * 100 : 0, idleMemPct: L.nodeMemMiB > 0 ? k.idleMemMiB / L.nodeMemMiB * 100 : 0,
      overCores: k.overCores, executors: r.executors, nodes: fits ? Math.ceil(r.executors / k.n) : null, fits: fits, current: c === cur, heapOk: r.heap < ASSUME.heapWarnGB * 1024 };
  });
}
function round1(x) { return Math.round(x * 10) / 10; }
function fmtSec(s) { return s >= 120 ? Math.round(s / 60) + ' min' : Math.round(s) + ' s'; }

/* ---- Copy-ready commands ---- */
function q1(v) { return /[\s,;'"$`\\]/.test(v) ? "'" + v.replace(/'/g, "'\\''") + "'" : v; }
function emit(r, opts) {
  opts = opts || {};
  var p = r.platform, app = r.isPython ? (opts.app || 'job.py') : (opts.app || 'app.jar'), lines = [];
  var conf = r.conf.slice();
  if (p === 'gcp') {
    var props = conf.map(function (c) { return c[0] + '=' + c[1]; }).join(',');
    var cmd = 'gcloud dataproc jobs submit ' + (r.isPython ? 'pyspark ' + app : 'spark --class=com.example.Main --jars=' + app) +
      ' \\\n  --cluster=CLUSTER --region=REGION \\\n  --properties=' + props;
    return { submit: cmd, defaults: conf.map(function (c) { return c[0] + ' ' + c[1]; }).join('\n') };
  }
  lines.push('spark-submit');
  if (p === 'k8s') {
    lines.push('--master k8s://https://API_SERVER_HOST:443', '--deploy-mode cluster', '--conf spark.kubernetes.namespace=NAMESPACE', '--conf spark.kubernetes.container.image=IMAGE');
  } else {
    lines.push('--master yarn', '--deploy-mode ' + (r.inp.deployMode === 'client' ? 'client' : 'cluster'), '--queue QUEUE');
  }
  if (!r.isPython) lines.push('--class com.example.Main');
  conf.forEach(function (c) { lines.push('--conf ' + c[0] + '=' + q1(c[1])); });
  lines.push(p === 'k8s' ? 'local:///opt/app/' + app : app);
  return { submit: lines.join(' \\\n  '), defaults: conf.map(function (c) { return c[0] + ' ' + c[1]; }).join('\n') };
}

/* ---- Parser ---- */
var FLAGS = {
  '--executor-memory': 'spark.executor.memory', '--executor-cores': 'spark.executor.cores', '--num-executors': 'spark.executor.instances',
  '--driver-memory': 'spark.driver.memory', '--driver-cores': 'spark.driver.cores', '--queue': 'spark.yarn.queue', '--name': 'spark.app.name',
  '--master': 'spark.master', '--deploy-mode': 'spark.submit.deployMode', '--py-files': 'spark.submit.pyFiles', '--jars': 'spark.jars',
  '--packages': 'spark.jars.packages', '--files': 'spark.files', '--archives': 'spark.archives', '--class': null, '--properties-file': null,
  '--total-executor-cores': 'spark.cores.max', '--driver-java-options': 'spark.driver.extraJavaOptions', '--driver-class-path': 'spark.driver.extraClassPath',
  '--cluster': null, '--region': null, '--driver-log-levels': null, '--labels': null, '--max-failures-per-hour': null, '--async': null, '--verbosity': null, '--project': null
};
/* Keys the analyzer understands. Other keys are kept and listed as not recognised. */
var KNOWN = ('spark.executor.memory spark.executor.cores spark.executor.instances spark.executor.memoryOverhead spark.executor.memoryOverheadFactor ' +
  'spark.executor.minMemoryOverhead spark.executor.pyspark.memory spark.driver.memory spark.driver.cores spark.driver.memoryOverhead spark.driver.memoryOverheadFactor ' +
  'spark.driver.maxResultSize spark.memory.fraction spark.memory.storageFraction spark.memory.offHeap.enabled spark.memory.offHeap.size ' +
  'spark.dynamicAllocation.enabled spark.dynamicAllocation.minExecutors spark.dynamicAllocation.maxExecutors spark.dynamicAllocation.initialExecutors ' +
  'spark.dynamicAllocation.shuffleTracking.enabled spark.shuffle.service.enabled spark.decommission.enabled spark.storage.decommission.shuffleBlocks.enabled ' +
  'spark.sql.shuffle.partitions spark.sql.adaptive.enabled spark.sql.adaptive.coalescePartitions.enabled spark.sql.adaptive.advisoryPartitionSizeInBytes ' +
  'spark.sql.adaptive.skewJoin.enabled spark.sql.files.maxPartitionBytes spark.sql.files.openCostInBytes spark.sql.autoBroadcastJoinThreshold ' +
  'spark.kubernetes.executor.request.cores spark.kubernetes.executor.limit.cores spark.kubernetes.memoryOverheadFactor spark.kubernetes.namespace spark.kubernetes.container.image ' +
  'spark.task.cpus spark.default.parallelism spark.yarn.queue spark.app.name spark.master spark.submit.deployMode spark.submit.pyFiles spark.jars spark.jars.packages spark.files spark.archives ' +
  'spark.yarn.am.memory spark.yarn.am.cores spark.serializer spark.cores.max spark.driver.extraJavaOptions spark.executor.extraJavaOptions spark.driver.extraClassPath').split(' ');
var KNOWN_SET = {}; KNOWN.forEach(function (k) { KNOWN_SET[k] = 1; });

function shellWords(s) {
  var out = [], cur = '', q = null, has = false;
  s = s.replace(/\\\r?\n/g, ' ');
  for (var i = 0; i < s.length; i++) {
    var c = s[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < s.length) cur += s[++i]; else cur += c; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === '\\' && i + 1 < s.length) { cur += s[++i]; has = true; continue; }
    if (/\s/.test(c)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
  }
  if (cur || has) out.push(cur);
  return out;
}
function splitKV(t) { var i = t.indexOf('='); return i < 0 ? null : [t.slice(0, i).trim(), t.slice(i + 1).trim()]; }

/* Python dict / JSON literal to entries. Accepts single or double quotes, True/False/None, trailing commas. */
function parseDict(s) {
  var out = [], i = 0;
  function ws() { while (i < s.length && /[\s,{}:]/.test(s[i])) i++; }
  function val() {
    var c = s[i];
    if (c === '"' || c === "'") { var j = i + 1, r = ''; while (j < s.length && s[j] !== c) { if (s[j] === '\\') j++; r += s[j++]; } i = j + 1; return r; }
    var m = s.slice(i).match(/^[^,}\n]+/); i += m ? m[0].length : 1; var v = m ? m[0].trim() : '';
    return v === 'True' ? 'true' : v === 'False' ? 'false' : v === 'None' ? '' : v;
  }
  while (i < s.length) {
    ws(); if (i >= s.length) break;
    if (s[i] === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
    var k = val(); while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] !== ':') continue; i++; while (i < s.length && /\s/.test(s[i])) i++;
    out.push([k, val()]);
  }
  return out;
}

function parseConfig(text) {
  var res = { format: 'conf lines', conf: {}, order: [], flags: {}, app: null, isPython: false, unknown: [], skipped: [] };
  function put(k, v, from) { if (!k) return; if (!(k in res.conf)) res.order.push(k); res.conf[k] = String(v).trim(); }
  var t = String(text || '').trim();
  if (!t) return res;
  if (/(^|\s)gcloud\s/.test(t) || /--properties[=\s]/.test(t) && !/spark-submit/.test(t)) {
    res.format = 'gcloud';
    var w = shellWords(t), kind = null;
    for (var i = 0; i < w.length; i++) {
      var a = w[i];
      if (a === 'submit' && w[i + 1]) { kind = w[i + 1]; if (kind === 'pyspark') { res.isPython = true; if (w[i + 2] && !/^--/.test(w[i + 2])) res.app = w[i + 2]; } }
      var m = a.match(/^--properties(?:=(.*))?$/);
      if (m) {
        var v = m[1] != null ? m[1] : w[++i] || '', delim = ',';
        var dm = v.match(/^\^(.+?)\^/); if (dm) { delim = dm[1]; v = v.slice(dm[0].length); }
        v.split(delim).forEach(function (pair) { var kv = splitKV(pair); if (kv) put(kv[0].replace(/^spark:/, ''), kv[1]); });
      } else if (/^--properties-file/.test(a)) res.skipped.push(a);
    }
    if (kind) res.flags.kind = kind;
  } else if (/spark-submit|(^|\s)--(conf|executor-memory|executor-cores|num-executors|master)\b/.test(t)) {
    res.format = 'spark-submit';
    var ws2 = shellWords(t), start = 0;
    for (var j = 0; j < ws2.length; j++) if (/spark-submit$/.test(ws2[j])) { start = j + 1; break; }
    for (var k = start; k < ws2.length; k++) {
      var tok = ws2[k], eq = tok.indexOf('=');
      if (tok === '--conf' || tok === '-c') { var kv = splitKV(ws2[++k] || ''); if (kv) put(kv[0], kv[1]); continue; }
      if (/^--conf=/.test(tok)) { var kv2 = splitKV(tok.slice(7)); if (kv2) put(kv2[0], kv2[1]); continue; }
      if (/^--/.test(tok)) {
        var name = eq > 0 ? tok.slice(0, eq) : tok, val = eq > 0 ? tok.slice(eq + 1) : null;
        if (name === '--verbose' || name === '--supervise' || name === '--async') continue;
        if (val == null) val = ws2[++k];
        if (name in FLAGS) { if (FLAGS[name]) put(FLAGS[name], val); else res.flags[name.slice(2)] = val; }
        else res.skipped.push(name + ' ' + (val == null ? '' : val));
        continue;
      }
      if (!res.app) { res.app = tok; res.args = ws2.slice(k + 1); break; }
    }
    if (res.app && /\.py$/.test(res.app)) res.isPython = true;
  } else if (/^\s*[{\[]|^\s*\w+\s*=\s*\{/.test(t) || /^\s*["']spark\./.test(t)) {
    res.format = 'dict';
    var body = t.slice(t.indexOf('{') >= 0 ? t.indexOf('{') : 0);
    parseDict(body).forEach(function (kv) { put(kv[0], kv[1]); });
  } else {
    var builder = false;
    t.split(/\r?\n/).forEach(function (line) {
      var mb, re = /(?:\.config|conf\.set|\.set)\(\s*["']([^"']+)["']\s*,\s*["']?([^"')]*)["']?\s*\)/g;
      while ((mb = re.exec(line))) { builder = true; put(mb[1], mb[2]); }
      if (builder) return;
      var l = line.replace(/#.*$/, '').trim(); if (!l) return;
      var m2 = l.match(/^([A-Za-z0-9_.\-]+)\s*(?:=|\s)\s*(.*)$/);
      if (m2) put(m2[1], m2[2]); else res.skipped.push(l);
    });
    if (builder) res.format = 'SparkSession builder';
  }
  if (res.conf['spark.submit.pyFiles'] || /\.py$/.test(res.app || '')) res.isPython = true;
  res.order.forEach(function (k) { if (!KNOWN_SET[k]) res.unknown.push(k); });
  return res;
}

/* ---- Analyzer ---- */
var SEV = { High: 0, Medium: 1, Low: 2, Info: 3 };
function bool(v) { return v != null && /^(true|1|yes)$/i.test(String(v).trim()); }
function isFalse(v) { return v != null && /^(false|0|no)$/i.test(String(v).trim()); }

/* Effective values from a parsed config, with Spark defaults filled in. */
function effective(parsed, platform) {
  var c = parsed.conf, g = function (k) { return c[k] != null && c[k] !== '' ? c[k] : null; };
  var heap = g('spark.executor.memory') != null ? toMiB(g('spark.executor.memory'), 'm') : D.executorMemoryMiB;
  var cores = g('spark.executor.cores') != null ? parseFloat(g('spark.executor.cores')) : (platform === 'yarn' || platform === 'gcp' ? 1 : 1);
  var py = parsed.isPython || g('spark.executor.pyspark.memory') != null;
  var explicitFactor = g('spark.executor.memoryOverheadFactor') != null ? parseFloat(g('spark.executor.memoryOverheadFactor')) :
    (platform === 'k8s' && g('spark.kubernetes.memoryOverheadFactor') != null ? parseFloat(g('spark.kubernetes.memoryOverheadFactor')) : null);
  var factor = explicitFactor != null ? explicitFactor : overheadFactor(platform, py, null);
  var minOv = g('spark.executor.minMemoryOverhead') != null ? toMiB(g('spark.executor.minMemoryOverhead'), 'm') : D.minOverheadMiB;
  var ovSet = g('spark.executor.memoryOverhead') != null;
  var ov = ovSet ? toMiB(g('spark.executor.memoryOverhead'), 'm') : overheadMiB(heap, factor, minOv);
  var offOn = bool(g('spark.memory.offHeap.enabled')), off = offOn && g('spark.memory.offHeap.size') ? parseSize(g('spark.memory.offHeap.size'), 'b') / MiB : 0;
  var pyMem = g('spark.executor.pyspark.memory') != null ? toMiB(g('spark.executor.pyspark.memory'), 'm') : 0;
  return {
    heap: heap, cores: cores, isPython: py, factor: factor, explicitFactor: explicitFactor, overhead: ov, overheadSet: ovSet, offHeap: off, pyMem: pyMem,
    total: heap + ov + off + pyMem, instances: g('spark.executor.instances') != null ? parseInt(g('spark.executor.instances'), 10) : null,
    frac: g('spark.memory.fraction') != null ? parseFloat(g('spark.memory.fraction')) : D.memoryFraction,
    sfrac: g('spark.memory.storageFraction') != null ? parseFloat(g('spark.memory.storageFraction')) : D.storageFraction,
    maxPB: g('spark.sql.files.maxPartitionBytes') != null ? parseSize(g('spark.sql.files.maxPartitionBytes'), 'b') : D.maxPartitionBytes,
    adv: g('spark.sql.adaptive.advisoryPartitionSizeInBytes') != null ? parseSize(g('spark.sql.adaptive.advisoryPartitionSizeInBytes'), 'b') : D.advisoryPartitionSize,
    shufParts: g('spark.sql.shuffle.partitions') != null ? parseInt(g('spark.sql.shuffle.partitions'), 10) : D.shufflePartitions,
    aqe: g('spark.sql.adaptive.enabled') == null ? true : bool(g('spark.sql.adaptive.enabled')),
    coalesce: g('spark.sql.adaptive.coalescePartitions.enabled') == null ? true : bool(g('spark.sql.adaptive.coalescePartitions.enabled')),
    skewJoin: g('spark.sql.adaptive.skewJoin.enabled') == null ? true : bool(g('spark.sql.adaptive.skewJoin.enabled')),
    dyn: bool(g('spark.dynamicAllocation.enabled')), dynSet: g('spark.dynamicAllocation.enabled') != null,
    tracking: g('spark.dynamicAllocation.shuffleTracking.enabled') == null ? D.shuffleTracking : bool(g('spark.dynamicAllocation.shuffleTracking.enabled')),
    ess: bool(g('spark.shuffle.service.enabled')),
    decom: bool(g('spark.decommission.enabled')) && bool(g('spark.storage.decommission.shuffleBlocks.enabled')),
    maxExec: g('spark.dynamicAllocation.maxExecutors'), driverHeap: g('spark.driver.memory') != null ? toMiB(g('spark.driver.memory'), 'm') : D.driverMemoryMiB,
    maxResult: g('spark.driver.maxResultSize'), bcast: g('spark.sql.autoBroadcastJoinThreshold') != null ? parseSize(g('spark.sql.autoBroadcastJoinThreshold'), 'b') : D.autoBroadcastJoinThreshold,
    reqCores: g('spark.kubernetes.executor.request.cores'), limCores: g('spark.kubernetes.executor.limit.cores'), g: g
  };
}

function k8sCpu(v) { if (v == null) return null; var s = String(v).trim(); return /m$/.test(s) ? parseFloat(s) / 1000 : parseFloat(s); }

function analyze(parsed, metrics, ctx) {
  metrics = metrics || {}; ctx = ctx || {};
  var p = ctx.platform || 'yarn', e = effective(parsed, p), F = [], lim = platformLimits(prep(Object.assign({}, ctx.limits || {}, { platform: p })));
  function add(sev, id, title, found, why, fix, link, src) { F.push({ sev: sev, id: id, title: title, found: found, why: why, fix: fix || [], link: link || 'memory', src: src || null }); }
  var GB = 1024, M = function (k) { var v = num(metrics[k], null); return v == null || v === '' ? null : v; };

  // container vs max
  var cont = p === 'k8s' ? e.total : yarnRound(e.total, lim.step);
  if (cont > lim.maxMemMiB) {
    var fitHeap = Math.floor(((lim.maxMemMiB - e.offHeap - e.pyMem) / (1 + e.factor)) / 1024) * 1024;
    add('High', 'container-max', 'Executor does not fit the ' + (p === 'k8s' ? 'node' : 'container limit'),
      'Heap ' + human(e.heap) + ' + overhead ' + human(e.overhead) + (e.offHeap ? ' + off-heap ' + human(e.offHeap) : '') + (e.pyMem ? ' + PySpark ' + human(e.pyMem) : '') + ' = ' + human(cont) + ', above the ' + (p === 'k8s' ? 'node allocatable' : 'maximum allocation') + ' of ' + human(lim.maxMemMiB) + '.',
      p === 'k8s' ? 'The scheduler never over-subscribes a node, so a pod larger than any node stays Pending forever.' : 'Spark checks this at submit time and refuses to start. YARN would also reject a container above yarn.scheduler.maximum-allocation-mb.',
      ['spark.executor.memory=' + memStr(Math.max(1024, fitHeap)), '# or reduce spark.executor.cores and memory together'], 'deploy', p === 'k8s' ? SRC.k8sAlloc : SRC.yarnDefault);
  }
  if (e.heap >= ASSUME.heapWarnGB * GB) add('Medium', 'heap-32g', 'Heap at or above 32 GB', 'spark.executor.memory is ' + human(e.heap) + '.',
    'Above about 32 GB the JVM turns off compressed object pointers, so every reference doubles in size and a 40 GB heap can hold less than a 31 GB one. Long GC pauses also grow with heap size.',
    ['spark.executor.memory=31g', '# or split into two executors with half the cores each'], 'memory', SRC.tuningGc);

  // per-task share: the need comes from a shuffle partition (advisory size), checked against the typical 1/N share
  var u = unifiedMemory(e.heap, e.frac, e.sfrac), coresInt = Math.max(1, Math.floor(e.cores)), share = perTaskShare(u.unified, coresInt);
  var expansion = num(ctx.expansion, ASSUME.expansion.columnar), need = e.adv / MiB * expansion;
  if (share.max < need && e.heap < ASSUME.heapWarnGB * GB) {
    var nh = heapForTask(need, coresInt, e.frac, 0);
    add(share.max < need / 2 ? 'High' : 'Medium', 'task-share', 'Too little memory per task',
      coresInt + ' tasks share ' + human(u.unified) + ' of unified memory, so each task typically gets ' + human(share.max) + ' (worst case ' + human(share.min) + '). A ' + humanBytes(e.adv) + ' shuffle partition at ' + expansion + 'x expansion needs about ' + human(need) + '.',
      'Each running task gets between 1/(2N) and 1/N of the execution pool, about 1/N when all are busy. When the share is smaller than a partition, sorts and aggregations spill to disk (slower), and structures that cannot spill fail with OutOfMemoryError.',
      ['spark.executor.memory=' + memStr(nh), '# or keep the heap and lower spark.executor.cores, or lower spark.sql.adaptive.advisoryPartitionSizeInBytes'], 'memory', SRC.execPool);
  }
  // cores
  if (e.cores > ASSUME.coresHigh) add(e.cores > ASSUME.coresVeryHigh ? 'Medium' : 'Low', 'cores-high', 'Many cores per executor', 'spark.executor.cores = ' + e.cores + '.',
    'All tasks in one executor share one heap, so a big executor means big GC pauses and one failure loses many tasks. Common practice is 4 to 5 cores; this is experience, not a documented rule.',
    ['spark.executor.cores=4', 'spark.executor.memory=' + memStr(Math.max(1024, Math.round(e.heap / e.cores * 4 / 1024) * 1024))], 'method', SRC.tuningGc);
  if (parsed.conf['spark.executor.cores'] != null && e.cores === 1) add('Low', 'cores-one', 'One core per executor', 'spark.executor.cores = 1.',
    'Each executor keeps its own copy of broadcast variables and cached blocks, and pays its own JVM and overhead cost. With one core, nothing is shared between tasks, so memory goes further with 3 to 5 cores per executor.',
    ['spark.executor.cores=4'], 'method', SRC.tuningPar);
  if (e.cores !== Math.floor(e.cores)) add('High', 'cores-fraction', 'Fractional spark.executor.cores', 'spark.executor.cores = ' + e.cores + '.',
    'spark.executor.cores is a whole number of task slots. On Kubernetes, ask for a fractional CPU with spark.kubernetes.executor.request.cores instead.',
    ['spark.executor.cores=' + Math.max(1, Math.round(e.cores)), p === 'k8s' ? 'spark.kubernetes.executor.request.cores=' + e.cores : '# fractional CPU is a Kubernetes-only request setting'], 'deploy', SRC.k8sProps);

  // python overhead
  if (e.isPython && !e.overheadSet && e.explicitFactor == null && p !== 'k8s') add('Medium', 'py-overhead', 'PySpark job with the default overhead',
    'This is a Python job and overhead is the default ' + human(e.overhead) + ' (' + e.factor + ' x heap, at least 384 MB)' + (e.pyMem ? '.' : ', and spark.executor.pyspark.memory is not set.'),
    'Python worker processes run outside the JVM, so their memory counts against overhead unless spark.executor.pyspark.memory is set. With Python UDFs or pandas UDFs the default 10% is often too small, and YARN kills the container.',
    ['spark.executor.memoryOverhead=' + memStr(Math.max(1024, Math.round(e.heap * 0.2))), '# or set spark.executor.pyspark.memory to cap Python and add it to the request'], 'oom', SRC.appProps);
  if (p === 'k8s' && e.isPython && e.explicitFactor != null && e.explicitFactor < D.k8sNonJvmOverheadFactor && !e.overheadSet) add('Medium', 'k8s-nonjvm', 'Overhead factor below the Kubernetes non-JVM default',
    'Overhead factor is set to ' + e.explicitFactor + ' for a Python app on Kubernetes.',
    'On Kubernetes, non-JVM jobs default to a 0.40 overhead factor because their Python workers need memory outside the heap. A lower factor brings back OOMKilled pods.',
    ['spark.executor.memoryOverheadFactor=0.4'], 'oom', SRC.appProps);

  // failures
  if (metrics.killedYarn) add('High', 'killed-yarn', 'Container killed by YARN for exceeding memory limits',
    'Observed: container killed for exceeding memory limits.', 'This is the process going over its container size, not the Java heap filling. The growth is outside the heap: Python workers, netty buffers, native libraries. Raising the heap makes it worse because the heap takes more of the container.',
    ['spark.executor.memoryOverhead=' + memStr(Math.max(1024, Math.ceil(e.overhead * 2 / 512) * 512)), '# keep spark.executor.memory the same or lower it'], 'oom', SRC.gcpOom);
  if (metrics.oomKilled) add('High', 'oomkilled', 'Pod OOMKilled', 'Observed: executor pod ended with OOMKilled.',
    'The kernel killed the container for passing its memory limit. Spark sets that limit to heap + overhead, so the native part grew. Raise overhead first.',
    ['spark.executor.memoryOverhead=' + memStr(Math.max(1024, Math.ceil(e.overhead * 2 / 512) * 512))], 'oom', SRC.k8sRes);
  if (metrics.javaOom) add('High', 'java-oom', 'java.lang.OutOfMemoryError in executors', 'Observed: Java heap out of memory.',
    'The heap itself filled. Usually one task holds a partition too big for its share: skew, a huge row group, or collect-style operations. More partitions or more memory per core fixes it; more overhead does not.',
    ['spark.executor.memory=' + memStr(Math.ceil(e.heap * 1.5 / 1024) * 1024), 'spark.sql.shuffle.partitions=' + Math.max(e.shufParts * 2, 400), '# or fewer spark.executor.cores at the same memory'], 'oom', SRC.tuningMem);
  if (metrics.fetchFailed) add('Medium', 'fetch-failed', 'FetchFailedException', 'Observed: shuffle fetch failures.',
    'A reducer could not read map output, usually because the executor holding it died (often a memory kill) or was removed. Fix the executor deaths first, and keep shuffle data available with shuffle tracking or the external shuffle service.',
    ['spark.executor.memoryOverhead=' + memStr(Math.max(1024, Math.ceil(e.overhead * 1.5 / 512) * 512)), p === 'k8s' ? 'spark.dynamicAllocation.shuffleTracking.enabled=true' : 'spark.shuffle.service.enabled=true'], 'shuffle', SRC.dynAlloc);

  // shuffle partitions
  var shufGB = M('shuffleGB');
  if (shufGB != null && shufGB > 0) {
    var rec = shufflePartitionsFor(shufGB * GiB, e.adv);
    if (e.shufParts * ASSUME.shuffleFarFactor < rec || e.shufParts > rec * ASSUME.shuffleFarFactor && e.shufParts > D.shufflePartitions) {
      var few = e.shufParts < rec;
      add(few ? (e.aqe ? 'Medium' : 'High') : 'Low', 'shuffle-parts', few ? 'Too few shuffle partitions for the shuffle size' : 'Many more shuffle partitions than the data needs',
        'spark.sql.shuffle.partitions = ' + e.shufParts + ' for ' + shufGB + ' GB of shuffle write, about ' + humanBytes(shufGB * GiB / e.shufParts) + ' each. At ' + humanBytes(e.adv) + ' per partition you need about ' + rec + '.',
        few ? 'AQE can merge small partitions but it does not split a partition just because it is big; it splits only skewed partitions, in joins and REBALANCE. Big partitions spill or fail.' : 'Each partition is a task with scheduling cost and a small output file. AQE coalesces them when enabled, so this matters most when AQE is off.',
        ['spark.sql.shuffle.partitions=' + rec], 'shuffle', SRC.sqlPart);
    }
  }
  if (!e.aqe) add('Medium', 'aqe-off', 'Adaptive query execution is off', 'spark.sql.adaptive.enabled = false.',
    'AQE is on by default since Spark 3.2. It merges small shuffle partitions, splits skewed join partitions and switches to broadcast joins when a side turns out small. Turning it off loses all three.',
    ['spark.sql.adaptive.enabled=true'], 'aqe', SRC.aqe);
  else if (!e.coalesce) add('Low', 'coalesce-off', 'AQE partition coalescing is off', 'spark.sql.adaptive.coalescePartitions.enabled = false.',
    'Without coalescing, every stage runs exactly spark.sql.shuffle.partitions tasks even when most are tiny.', ['spark.sql.adaptive.coalescePartitions.enabled=true'], 'aqe', SRC.aqeCoalesce);

  // dynamic allocation
  if (e.dyn && !e.tracking && !e.ess && !e.decom) add('High', 'dyn-no-shuffle', 'Dynamic allocation without a way to keep shuffle files',
    'spark.dynamicAllocation.enabled = true, shuffle tracking is off and the external shuffle service is not enabled.',
    'Dynamic allocation needs shuffle tracking, the external shuffle service, or shuffle block decommissioning, otherwise removing an executor would lose shuffle output. Spark refuses to start in this state.',
    ['spark.dynamicAllocation.shuffleTracking.enabled=true', p === 'k8s' ? '# Kubernetes has no external shuffle service' : '# or spark.shuffle.service.enabled=true with the spark_shuffle aux service on every NodeManager'], 'deploy', SRC.dynAlloc);
  var dynOn = e.dyn || (p === 'gcp' && !e.dynSet);
  if (dynOn && e.maxExec == null) add('Medium', 'dyn-no-max', 'No cap on executors', (p === 'gcp' && !e.dynSet ? 'Dynamic allocation is on by default on Managed Service for Apache Spark' : 'Dynamic allocation is on') + ' and spark.dynamicAllocation.maxExecutors is not set (default: unlimited).',
    'With no cap, one wide stage can ask for every free container in a shared queue or namespace and starve other jobs, or trigger autoscaling you pay for.',
    ['spark.dynamicAllocation.maxExecutors=' + (ctx.recommendedMax || 'N  # from the Size a job tab')], 'deploy', SRC.dynAlloc);
  if (e.dyn && e.instances != null) add('Low', 'instances-dyn', 'Fixed executor count with dynamic allocation', 'spark.executor.instances = ' + e.instances + ' and dynamic allocation is on.',
    'With dynamic allocation on, spark.executor.instances only sets the starting count when it is larger than initialExecutors. It is not a fixed size. Remove it, or set initialExecutors if you meant a starting size.',
    ['# remove spark.executor.instances', 'spark.dynamicAllocation.initialExecutors=' + e.instances], 'deploy', SRC.dynAlloc);

  // observed metrics
  var mx = M('maxTaskSec'), md = M('medianTaskSec');
  if (mx != null && md != null && md > 0 && mx / md >= ASSUME.skewRatio) add('Medium', 'skew', 'Skewed tasks', 'The slowest task took ' + mx + ' s against a median of ' + md + ' s (' + Math.round(mx / md) + 'x).',
    'One partition holds much more data than the others, so the stage waits on one task. AQE splits skewed partitions in sort-merge joins' + (e.skewJoin ? '' : ', but skew join handling is off here') + '. Aggregations need salting or a two-step aggregate.',
    ['spark.sql.adaptive.enabled=true', 'spark.sql.adaptive.skewJoin.enabled=true', '# for aggregations: salt the hot key, see the Skew section'], 'skew', SRC.aqeSkew);
  var gc = M('gcPct');
  if (gc != null && gc >= ASSUME.gcHighPct) add('Medium', 'gc', 'High GC time', 'GC time is ' + gc + '% of task time.',
    'The heap is crowded: too many concurrent tasks for its size, partitions too big, or too much cached. G1 is the default collector on modern JVMs; tuning it rarely beats giving each task more room.',
    ['spark.executor.cores=' + Math.max(2, Math.min(4, Math.floor(e.cores) - 1)), 'spark.sql.shuffle.partitions=' + Math.max(e.shufParts * 2, 400)], 'memory', SRC.tuningGc);
  var spillD = M('spillDiskGB'), spillM = M('spillMemGB');
  if ((spillD != null && spillD > 0) || (spillM != null && spillM > 0)) add(spillD > 10 ? 'Medium' : 'Low', 'spill', 'Tasks spill to disk',
    'Spill (memory) ' + (spillM || 0) + ' GB, spill (disk) ' + (spillD || 0) + ' GB.',
    'Spill means a task needed more execution memory than it could get. It is slower but safe. More memory per task or more, smaller partitions removes it.',
    ['spark.sql.shuffle.partitions=' + Math.max(e.shufParts * 2, 400), '# or spark.executor.memory=' + memStr(Math.ceil(e.heap * 1.5 / 1024) * 1024) + ' at the same cores'], 'memory', SRC.tuningMem);

  // driver
  if (e.maxResult != null && parseSize(e.maxResult, 'b') === 0) add('Medium', 'maxresult-0', 'No limit on results sent to the driver', 'spark.driver.maxResultSize = 0 (unlimited).',
    'The limit exists to stop a large collect() from killing the driver with OutOfMemoryError. Unlimited turns a clear error into a crash.', ['spark.driver.maxResultSize=2g'], 'oom', SRC.appProps);
  if (e.driverHeap >= ASSUME.bigDriverGB * GB) add('Low', 'big-driver', 'Very large driver', 'spark.driver.memory = ' + human(e.driverHeap) + '.',
    'The driver plans the job and collects results; it does not process the data. A big driver usually hides a collect() or toPandas() that should be a write.', ['spark.driver.memory=4g'], 'oom', SRC.appProps);
  if (e.bcast > ASSUME.bigBroadcastMB * MiB) add('Medium', 'broadcast', 'Very high broadcast join threshold', 'spark.sql.autoBroadcastJoinThreshold = ' + humanBytes(e.bcast) + ' (default 10 MB).',
    'Every executor and the driver hold a full copy of a broadcast table, and size estimates can be far off. A large threshold leads to driver OOM and slow broadcasts.', ['spark.sql.autoBroadcastJoinThreshold=100m'], 'aqe', SRC.sqlPart);

  // kubernetes cpu
  if (p === 'k8s') {
    var rq = k8sCpu(e.reqCores), lc = k8sCpu(e.limCores);
    if (rq != null && lc != null && lc < rq) add('High', 'k8s-limit-lt-req', 'CPU limit below CPU request', 'request.cores = ' + e.reqCores + ', limit.cores = ' + e.limCores + '.',
      'Kubernetes requires a limit to be at least the request, so the API server rejects the executor pod.', ['spark.kubernetes.executor.limit.cores=' + e.reqCores], 'deploy', SRC.k8sRes);
    if (rq != null && rq < e.cores) add('Info', 'k8s-req-lt-cores', 'CPU request below task slots', 'Pod asks for ' + e.reqCores + ' CPU but runs ' + e.cores + ' tasks at once.',
      'This packs more pods per node, but tasks share less CPU than the slot count suggests. Fine for I/O-bound work.', [], 'deploy', SRC.k8sProps);
  }
  F.sort(function (a, b) { return SEV[a.sev] - SEV[b.sev]; });
  return { findings: F, effective: e };
}

/* Recommended config: Tab 1 maths fed with what was parsed and observed. */
function recommend(parsed, metrics, ctx) {
  metrics = metrics || {}; ctx = ctx || {};
  var p = ctx.platform || 'yarn', e = effective(parsed, p);
  var md = num(metrics.medianTaskSec, 0), mx = num(metrics.maxTaskSec, 0);
  var cores = e.cores >= 2 && e.cores <= ASSUME.coresHigh && e.cores === Math.floor(e.cores) ? e.cores : ASSUME.cores[p];
  if (num(metrics.gcPct, 0) >= ASSUME.gcHighPct && cores > 2) cores -= 1;
  var inp = Object.assign({}, ctx.limits || {}, {
    platform: p, lang: e.isPython ? (ctx.lang || 'pydf') : 'jvm', cores: cores,
    inputGB: num(metrics.inputGB, 0) || (num(metrics.widestTasks, 0) ? num(metrics.widestTasks, 0) * e.maxPB / GiB : 100),
    shuffleGB: metrics.shuffleGB != null && metrics.shuffleGB !== '' ? num(metrics.shuffleGB, null) : null,
    skew: md > 0 && mx > md ? Math.min(mx / md, 10) : 1, maxPartitionMB: e.maxPB / MiB, advisoryMB: e.adv / MiB,
    memoryFraction: e.frac, storageFraction: e.sfrac,
    medianTaskSec: md || null
  });
  if (parsed.conf['spark.driver.memory'] != null) inp.driverMemGB = Math.max(1, Math.min(e.driverHeap, 8 * 1024) / 1024);
  if (e.explicitFactor != null && !(p === 'k8s' && e.isPython && e.explicitFactor < D.k8sNonJvmOverheadFactor)) inp.overheadFactor = e.explicitFactor;
  if (metrics.killedYarn || metrics.oomKilled) inp.overheadFactor = Math.max(e.factor * 2, 0.2);
  var r = sizeJob(inp), diff = [];
  // A recommendation must be schedulable: give up cores per executor before exceeding the container or node limit.
  while (r.container > r.limits.maxMemMiB && inp.cores > 1) { inp.cores -= 1; r = sizeJob(inp); }
  r.conf.forEach(function (c) {
    var cur = parsed.conf[c[0]];
    diff.push({ k: c[0], cur: cur == null ? null : cur, rec: c[1], same: cur != null && String(cur).trim() === c[1] });
  });
  if (e.instances != null) diff.push({ k: 'spark.executor.instances', cur: String(e.instances), rec: null, same: false });
  return { inputs: inp, result: r, diff: diff };
}

var API = { MiB: MiB, GiB: GiB, D: D, ASSUME: ASSUME, SRC: SRC, MACHINES: MACHINES, NODE_SIZES: NODE_SIZES, KNOWN: KNOWN, nodeSpec: nodeSpec, autoReserveMemGB: autoReserveMemGB, prep: prep,
  parseSize: parseSize, toMiB: toMiB, memStr: memStr, human: human, overheadFactor: overheadFactor, overheadMiB: overheadMiB,
  yarnRound: yarnRound, unifiedMemory: unifiedMemory, perTaskShare: perTaskShare, executionPool: executionPool,
  inputTasks: inputTasks, shufflePartitionsFor: shufflePartitionsFor, executorsNeeded: executorsNeeded, heapForTask: heapForTask, executorsForTime: executorsForTime, fmtSec: fmtSec,
  quotaFit: quotaFit, nodePacking: nodePacking, defaults: defaults, platformLimits: platformLimits, sizeJob: sizeJob, emit: emit,
  shellWords: shellWords, parseDict: parseDict, parseConfig: parseConfig, effective: effective, analyze: analyze, recommend: recommend };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.SparkCalc = API;
})(typeof window !== 'undefined' ? window : this);
