// Independent audit of sizeJob: recompute each number from the documented rules and check invariants.
// Run: node _src/sparkcalc/audit.js
const E = require('./engine.js');
const MiB = 1024 * 1024, GiB = 1024 * MiB;
let n = 0; const fails = {};
function bad(k, msg) { fails[k] = fails[k] || { count: 0, ex: msg }; fails[k].count++; }
function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }

for (let i = 0; i < 20000; i++) {
  const inp = {
    platform: rnd(['yarn', 'k8s', 'gcp']), lang: rnd(['jvm', 'pydf', 'pyudf']),
    inputGB: rnd([0.5, 5, 20, 100, 750, 2048, 10000]), shuffleGB: rnd(['', 1, 50, 300, 4000]),
    skew: rnd([1, 1, 2, 5]), waves: rnd([1, 2, 3, 5]), memMode: rnd(['node', 'derive', 'perCore']),
    goal: rnd(['waves', 'waves', 'time', 'quota']), cacheGB: rnd([0, 0, 50]), scanHeavy: rnd([false, true]),
    medianTaskSec: rnd(['', 30]), targetStageMin: rnd([5, 20]),
  };
  if (Math.random() < 0.3) inp.cores = rnd([1, 2, 4, 5, 8]);
  if (inp.platform === 'yarn' && Math.random() < 0.5) { inp.queueCores = rnd([200, 1000]); inp.queueMemGB = rnd([1000, 8000]); }
  if (inp.platform === 'k8s' && Math.random() < 0.5) { inp.nsCpu = rnd([200, 1000]); inp.nsMemGB = rnd([1000, 8000]); }
  if (inp.platform === 'gcp' && Math.random() < 0.5) inp.maxWorkers = rnd([10, 100]);
  // node size and reserve
  const size = rnd(E.NODE_SIZES.concat([[4, 16], [12, 40]]));
  if (inp.platform === 'gcp') { if (Math.random() < 0.7) inp.machine = rnd(Object.keys(E.MACHINES)); else { inp.machine = 'custom'; inp.customVcpu = size[0]; inp.customMemGB = size[1]; } inp.gcpYarnShare = rnd([0.75, 0.8, 0.85]); }
  else {
    inp.nodeCores = size[0]; inp.nodeMemGB = size[1];
    if (Math.random() < 0.3) {
      inp.nodeSpec = 'direct';
      if (inp.platform === 'yarn') { inp.nmVcores = Math.max(1, size[0] - rnd([0, 1, 2])); inp.nmMemMB = Math.floor(size[1] * rnd([0.8, 0.875, 0.9]) * 1024); }
      else { inp.k8sNodeCpu = Math.round((size[0] - rnd([0.1, 0.2, 0.5])) * 100) / 100; inp.k8sNodeMemGB = Math.round(size[1] * rnd([0.85, 0.9, 0.95])); }
    } else {
      inp.nodeSpec = 'derive';
      if (Math.random() < 0.5) inp.reserveCores = inp.platform === 'k8s' ? rnd([0.25, 0.5, 1]) : rnd([0, 1, 2]);
      if (Math.random() < 0.5) inp.reserveMemGB = rnd([2, 4, 8]);
    }
    if (inp.platform === 'yarn' && Math.random() < 0.5) { inp.yarnMaxAllocMB = 1024 * size[1]; inp.yarnMaxVcores = size[0]; }
  }
  let r; try { r = E.sizeJob(inp); } catch (e) { bad('throws', e.message + ' ' + JSON.stringify(inp)); continue; }
  n++;
  const tag = JSON.stringify(inp);
  const vals = [r.heap, r.overhead, r.container, r.executors, r.cores, r.widest, r.total.cores, r.total.memMiB, r.needMiB];
  if (vals.some(v => typeof v !== 'number' || !isFinite(v) || v < 0)) { bad('nan/negative', tag); continue; }

  const isPy = inp.lang !== 'jvm', k8s = inp.platform === 'k8s';
  // 1. tasks: Spark uses ceil(bytes / maxPartitionBytes) for large inputs; shuffle = ceil(shuffle / advisory)
  const inB = inp.inputGB * GiB, shB = (inp.shuffleGB === '' ? inp.inputGB : inp.shuffleGB) * GiB;
  const inTasks = Math.ceil(inB / (128 * MiB) - 1e-9), shTasks = Math.ceil(shB / (64 * MiB) - 1e-9);
  if (r.widest !== Math.max(inTasks, shTasks)) bad('widest tasks', tag + ' got ' + r.widest + ' want ' + Math.max(inTasks, shTasks));
  // 2. overhead factor: 0.10, or 0.40 for non-JVM apps on Kubernetes; overhead = max(factor x heap, 384 MB)
  const f = k8s && isPy ? 0.4 : 0.1, ov = Math.max(Math.floor(f * r.heap), 384);
  if (r.overhead !== ov) bad('overhead', tag + ' got ' + r.overhead + ' want ' + ov);
  // 3. container = heap + overhead + pyspark + offheap; YARN rounds up to the 1024 MB step (Google Cloud too in this model)
  const raw = r.heap + r.overhead + (r.pysparkMiB || 0) + (r.offHeapMiB || 0);
  if (r.containerRaw !== raw) bad('container raw sum', tag + ' got ' + r.containerRaw + ' want ' + raw);
  const step = r.limits && r.limits.step ? r.limits.step : 1024;
  if (k8s) { if (r.container !== raw) bad('k8s pod = raw', tag); }
  else if (r.container !== Math.max(step, Math.ceil(raw / step) * step)) bad('yarn rounding', tag + ' got ' + r.container + ' raw ' + raw + ' step ' + step);
  // 4. unified memory = (heap - 300) x 0.6, storage half; typical share = execution pool / cores
  const uni = (r.heap - 300) * 0.6;
  if (Math.abs(r.memory.unified - uni) > 0.5) bad('unified', tag);
  if (Math.abs(r.memory.storage - uni * 0.5) > 0.5 || Math.abs(r.memory.user - (r.heap - 300) * 0.4) > 0.5) bad('regions', tag);
  const cachePer = r.executors > 0 ? (inp.cacheGB || 0) * 1024 / r.executors : 0;
  const pool = uni - Math.min(cachePer, uni * 0.5);
  if (Math.abs(r.share.typical - pool / r.cores) > 0.5 || Math.abs(r.share.worst - pool / (2 * r.cores)) > 0.5) bad('per-task share', tag);
  // 5. memory need covered by the typical share when heap is need-derived or node-fitted
  if (inp.memMode !== 'perCore' && r.share.typical + 1 < r.needMiB) bad('typical share < need', tag + ' share ' + r.share.typical + ' need ' + r.needMiB);
  // 6. executors for the waves goal = ceil(tasks / (cores x waves))
  if (r.goalUsed === 'waves' || (!r.goalUsed && inp.goal === 'waves')) {
    const want = Math.ceil(r.widest / (r.cores * inp.waves) - 1e-9);
    if (r.executors !== want) bad('executors (waves)', tag + ' got ' + r.executors + ' want ' + want);
  }
  // 7. totals = executors x request + driver
  const dc = r.driver;
  if (dc && Math.abs(r.total.memMiB - (r.executors * r.container + dc.cont)) > 1) bad('total memory', tag);
  // 7b. worker node: available = physical - reserve (derive) or as entered (direct); packing uses available
  const NS = r.node;
  if (inp.platform !== 'gcp') {
    if (inp.nodeSpec === 'direct') {
      const wc = inp.platform === 'yarn' ? inp.nmVcores : inp.k8sNodeCpu, wm = inp.platform === 'yarn' ? inp.nmMemMB : inp.k8sNodeMemGB * 1024;
      if (r.limits.nodeCores !== wc || r.limits.nodeMemMiB !== wm) bad('direct entry', tag);
    } else {
      const rc = inp.reserveCores != null ? inp.reserveCores : (inp.platform === 'k8s' ? 0.5 : 1);
      const rm = inp.reserveMemGB != null ? inp.reserveMemGB : (inp.platform === 'k8s' ? Math.ceil(inp.nodeMemGB * 0.1 - 1e-9) : Math.max(4, Math.ceil(inp.nodeMemGB * 0.1 - 1e-9)));
      const wc = inp.platform === 'yarn' ? Math.floor(inp.nodeCores - rc) : Math.round((inp.nodeCores - rc) * 100) / 100;
      if (r.limits.nodeCores !== wc) bad('derived cores', tag + ' got ' + r.limits.nodeCores + ' want ' + wc);
      if (r.limits.nodeMemMiB !== Math.floor((inp.nodeMemGB - rm) * 1024)) bad('derived memory', tag + ' got ' + r.limits.nodeMemMiB);
    }
  } else {
    const m = inp.machine === 'custom' ? [inp.customVcpu, inp.customMemGB] : E.MACHINES[inp.machine];
    if (r.limits.nodeCores !== m[0] || r.limits.nodeMemMiB !== Math.floor(m[1] * 1024 * inp.gcpYarnShare)) bad('gcp node', tag);
  }
  if (Math.abs(NS.reserve.memMiB + r.limits.nodeMemMiB - NS.shown.memMiB) > 1e-6 || Math.abs(NS.reserve.cores + r.limits.nodeCores - NS.shown.cores) > 0.011) bad('reserve + available = node', tag);
  // 7c. shapes table: the current row matches the result
  const cur = r.shapes && r.shapes.find(s => s.current);
  if (!cur || cur.c !== r.cores || cur.heap !== r.heap || cur.cont !== r.container || cur.executors !== r.executors) bad('shapes current row', tag);
  // 8. node packing never exceeds the node (memory always; CPU unless YARN memory-only)
  const pk = r.pack, L = r.limits;
  if (pk && L && pk.n > 0) {
    if (pk.n * r.container > L.nodeMemMiB + 1) bad('pack memory over node', tag + ' n ' + pk.n + ' cont ' + r.container + ' node ' + L.nodeMemMiB);
    if (!(L.memOnly) && pk.n * (r.reqCores || r.cores) > L.nodeCores + 1e-6) bad('pack cpu over node', tag);
    if (pk.idleMemMiB < -1) bad('negative idle memory', tag);
    if (!L.memOnly && pk.idleCores < -1e-6) bad('negative idle cpu', tag);
  }
  // 9. node-fit mode with default cores: idle CPU less than one executor, idle memory less than one container
  if (inp.memMode === 'node' && inp.cores == null && pk && pk.n > 0 && r.container <= L.maxMemMiB) {
    if (pk.idleCores > (r.reqCores || r.cores) + 1e-6 && !L.memOnly && !(pk.byMem < pk.byCpuOnly)) bad('node-fit idle cpu >= one executor', tag + ' idle ' + pk.idleCores);
    if (pk.idleMemMiB >= r.container && !(r.heap >= 32 * 1024) && !r.fit.capped) bad('node-fit idle memory >= one container', tag + ' idle ' + pk.idleMemMiB + ' cont ' + r.container);
  }
  // 10. quota: if it says it fits, the totals must be within the quota
  if (r.quota && r.quota.given && r.quota.fits) r.quota.dims.forEach(d => { if (!d.info && d.used > d.quota + 1) bad('quota fits but over', tag); });
  // 11. container above the platform maximum must raise a High warning
  if (L && r.container > L.maxMemMiB && !r.warnings.some(w => w.sev === 'High')) bad('oversize without warning', tag);
}
console.log('cases', n);
const keys = Object.keys(fails);
if (!keys.length) console.log('ALL CHECKS PASS');
keys.forEach(k => console.log('FAIL', k, fails[k].count, '\n   e.g.', String(fails[k].ex).slice(0, 400)));
