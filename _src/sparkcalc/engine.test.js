const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./engine.js');

test('size strings', () => {
  assert.equal(S.toMiB('4g'), 4096);
  assert.equal(S.toMiB('512m'), 512);
  assert.equal(S.toMiB('2048'), 2048); // bare number in MiB for memory keys
  assert.equal(S.parseSize('128MB', 'b'), 128 * 1048576);
  assert.equal(S.parseSize('10485760', 'b'), 10485760);
  assert.equal(S.memStr(6144), '6g');
  assert.equal(S.memStr(614), '614m');
});

test('overhead: JVM default 0.10 with 384 MB floor', () => {
  assert.equal(S.overheadFactor('yarn', false), 0.1);
  assert.equal(S.overheadMiB(2048, 0.1), 384);
  assert.equal(S.overheadMiB(8192, 0.1), 819);
});

test('overhead: Kubernetes non-JVM default 0.40, explicit factor wins', () => {
  assert.equal(S.overheadFactor('k8s', true), 0.4);
  assert.equal(S.overheadFactor('k8s', false), 0.1);
  assert.equal(S.overheadFactor('yarn', true), 0.1);
  assert.equal(S.overheadFactor('k8s', true, 0.2), 0.2);
  assert.equal(S.overheadMiB(4096, 0.4), 1638);
});

test('YARN rounds up to a multiple of minimum-allocation-mb', () => {
  assert.equal(S.yarnRound(4480, 1024), 5120);
  assert.equal(S.yarnRound(4096, 1024), 4096);
  assert.equal(S.yarnRound(100, 1024), 1024);
  assert.equal(S.yarnRound(4480, 512), 4608);
});

test('unified memory and per-task share', () => {
  const u = S.unifiedMemory(4096, 0.6, 0.5);
  assert.equal(u.usable, 3796);
  assert.ok(Math.abs(u.unified - 2277.6) < 1e-9);
  assert.ok(Math.abs(u.storage - 1138.8) < 1e-9);
  assert.ok(Math.abs(u.user - 1518.4) < 1e-9);
  const s = S.perTaskShare(u.unified, 4);
  assert.ok(Math.abs(s.min - 284.7) < 1e-9);
  assert.ok(Math.abs(s.max - 569.4) < 1e-9);
  // cache only protects up to the storage region
  assert.ok(Math.abs(S.executionPool(u, 500) - (u.unified - 500)) < 1e-9);
  assert.ok(Math.abs(S.executionPool(u, 5000) - (u.unified - u.storage)) < 1e-9);
});

test('heap derived so the typical 1/N share covers the need; worst case 1/(2N) on request', () => {
  const h = S.heapForTask(384, 4, 0.6, 0);
  assert.equal(h, 3072); // (4*384)/0.6 + 300 = 2860 -> 3 GB
  assert.ok(S.perTaskShare(S.unifiedMemory(h, 0.6, 0.5).unified, 4).max >= 384);
  const w = S.heapForTask(384, 4, 0.6, 0, true);
  assert.equal(w, 6144); // (2*4*384)/0.6 + 300 = 5420 -> 6 GB
  assert.ok(S.perTaskShare(S.unifiedMemory(w, 0.6, 0.5).unified, 4).min >= 384);
});

test('tasks and executors from data', () => {
  assert.equal(S.inputTasks(500 * S.GiB, 128 * S.MiB), 4000);
  assert.equal(S.shufflePartitionsFor(500 * S.GiB, 64 * S.MiB), 8000);
  assert.equal(S.executorsNeeded(8000, 4, 2), 1000);
  assert.equal(S.executorsNeeded(10, 4, 2), 2);
  assert.equal(S.executorsNeeded(0, 4, 2), 0);
});

test('sizeJob end to end on YARN defaults', () => {
  const r = S.sizeJob({ memMode: 'derive', platform: 'yarn', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, waves: 2, format: 'columnar', nmMemMB: 8192, nmVcores: 8 });
  assert.equal(r.inputTasks, 800);
  assert.equal(r.shufflePartitions, 800);
  assert.equal(r.executors, 100);
  // largest shuffle partition = 50 GB / 800 = 64 MB, x3 expansion = 192 MB per task -> (4 x 192)/0.6 + 300 = 1580 -> 2 GB heap
  assert.equal(r.needMiB, 192);
  assert.equal(r.heap, 2048);
  assert.equal(r.overhead, 384);
  assert.equal(r.container, 3072); // 2432 rounded to 1024 steps
  assert.equal(r.pack.n, 2); // 8192 MB node manager, memory-only calculator
  assert.ok(r.share.typical >= r.needMiB);
  assert.ok(Math.abs(r.share.worst * 2 - r.share.typical) < 1e-9);
});

test('Kubernetes PySpark pod uses 0.40 overhead and no rounding', () => {
  const r = S.sizeJob({ platform: 'k8s', inputGB: 10, lang: 'pydf', cores: 4, memMode: 'perCore', memPerCoreGB: 1 });
  assert.equal(r.heap, 4096);
  assert.equal(r.factor, 0.4);
  assert.equal(r.overhead, 1638);
  assert.equal(r.container, 4096 + 1638);
});

test('quota fit and executors that fit', () => {
  const q = S.quotaFit({ cores: 100, memMiB: 400 * 1024 }, { cores: 1, memMiB: 4096 }, { cores: 4, memMiB: 8192, n: 30 });
  assert.equal(q.fits, false); // 121 cores > 100
  assert.equal(q.maxExecutors, 24); // cores: floor(99/4)=24, memory: floor(405504/8192)=49
  const none = S.quotaFit({ cores: 0, memMiB: 0 }, { cores: 1, memMiB: 1 }, { cores: 1, memMiB: 1, n: 1 });
  assert.equal(none.given, false);
  const r = S.sizeJob({ platform: 'yarn', inputGB: 1000, lang: 'jvm', queueCores: 200, queueMemGB: 2000, calc: 'dominant' });
  assert.equal(r.quota.fits, false);
  // memory-only calculator: vcores shown but not limiting
  const m = S.sizeJob({ platform: 'yarn', inputGB: 10, lang: 'jvm', queueCores: 10, queueMemGB: 2000 });
  assert.equal(m.quota.fits, true);
  assert.ok(m.quota.dims.find(d => d.k === 'cores').info);
  assert.ok(r.capExecutors <= r.quota.maxExecutors);
});

test('node packing: memory-only vs dominant', () => {
  const a = S.nodePacking(65536, 16, 7168, 4, true);
  assert.equal(a.n, 9);
  const b = S.nodePacking(65536, 16, 7168, 4, false);
  assert.equal(b.n, 4);
  assert.equal(b.idleMemMiB, 65536 - 4 * 7168);
});

test('parser: spark-submit flags and --conf', () => {
  const p = S.parseConfig(`spark-submit --master yarn --deploy-mode cluster \
    --executor-memory 8g --executor-cores 5 --num-executors 20 \
    --conf spark.sql.shuffle.partitions=400 --conf "spark.executor.memoryOverhead=1g" \
    --conf spark.foo.bar=1 main.py arg1`);
  assert.equal(p.format, 'spark-submit');
  assert.equal(p.conf['spark.executor.memory'], '8g');
  assert.equal(p.conf['spark.executor.cores'], '5');
  assert.equal(p.conf['spark.executor.instances'], '20');
  assert.equal(p.conf['spark.executor.memoryOverhead'], '1g');
  assert.equal(p.conf['spark.sql.shuffle.partitions'], '400');
  assert.equal(p.isPython, true);
  assert.deepEqual(p.unknown, ['spark.foo.bar']);
});

test('parser: spark-defaults.conf lines', () => {
  const p = S.parseConfig('# comment\nspark.executor.memory   4g\nspark.executor.cores=4\nspark.dynamicAllocation.enabled true\n');
  assert.equal(p.format, 'conf lines');
  assert.equal(p.conf['spark.executor.memory'], '4g');
  assert.equal(p.conf['spark.executor.cores'], '4');
  assert.equal(p.conf['spark.dynamicAllocation.enabled'], 'true');
});

test('parser: Python dict and JSON', () => {
  const p = S.parseConfig(`conf = {"spark.executor.memory": "6g", 'spark.executor.cores': 4, "spark.sql.adaptive.enabled": False,}`);
  assert.equal(p.format, 'dict');
  assert.equal(p.conf['spark.executor.memory'], '6g');
  assert.equal(p.conf['spark.executor.cores'], '4');
  assert.equal(p.conf['spark.sql.adaptive.enabled'], 'false');
  const j = S.parseConfig('{"spark.driver.memory":"2g"}');
  assert.equal(j.conf['spark.driver.memory'], '2g');
});

test('parser: gcloud --properties, including alternate delimiter', () => {
  const p = S.parseConfig('gcloud dataproc jobs submit pyspark job.py --cluster=c1 --region=us-central1 --properties=spark.executor.memory=4g,spark.executor.cores=4');
  assert.equal(p.format, 'gcloud');
  assert.equal(p.isPython, true);
  assert.equal(p.conf['spark.executor.memory'], '4g');
  assert.equal(p.conf['spark.executor.cores'], '4');
  const q = S.parseConfig('gcloud dataproc jobs submit spark --cluster=c --properties="^#^spark.jars.packages=a:b:1,c:d:2#spark.executor.cores=2"');
  assert.equal(q.conf['spark.jars.packages'], 'a:b:1,c:d:2');
  assert.equal(q.conf['spark.executor.cores'], '2');
});

test('parser: SparkSession builder calls', () => {
  const p = S.parseConfig('spark = SparkSession.builder.config("spark.executor.memory", "4g").config("spark.sql.shuffle.partitions", "50").getOrCreate()');
  assert.equal(p.conf['spark.executor.memory'], '4g');
  assert.equal(p.conf['spark.sql.shuffle.partitions'], '50');
});

const ids = (txt, metrics, ctx) => S.analyze(S.parseConfig(txt), metrics || {}, ctx || { platform: 'yarn' }).findings.map(f => f.id);

test('rule: container above YARN max allocation', () => {
  assert.ok(ids('spark.executor.memory 16g', {}, { platform: 'yarn', limits: { yarnMaxAllocMB: 8192, yarnMaxVcores: 4 } }).includes('container-max'));
  assert.ok(!ids('spark.executor.memory 4g', {}, { platform: 'yarn', limits: { yarnMaxAllocMB: 8192, yarnMaxVcores: 4 } }).includes('container-max'));
});
test('rule: heap at or above 32 GB', () => {
  assert.ok(ids('spark.executor.memory 40g', {}, { platform: 'yarn', limits: { yarnMaxAllocMB: 65536, nmMemMB: 65536 } }).includes('heap-32g'));
});
test('rule: small per-task share', () => {
  assert.ok(ids('spark.executor.memory 2g\nspark.executor.cores 8').includes('task-share'));
});
test('rule: cores high and cores = 1', () => {
  assert.ok(ids('spark.executor.cores 10\nspark.executor.memory 6g', {}, { platform: 'yarn', limits: { yarnMaxAllocMB: 65536 } }).includes('cores-high'));
  assert.ok(ids('spark.executor.cores 1').includes('cores-one'));
});
test('rule: PySpark default overhead on YARN', () => {
  assert.ok(ids('spark-submit --executor-memory 4g job.py').includes('py-overhead'));
  assert.ok(!ids('spark-submit --executor-memory 4g --conf spark.executor.memoryOverhead=1g job.py').includes('py-overhead'));
});
test('rule: killed by YARN vs Java OOM', () => {
  const f = S.analyze(S.parseConfig('spark.executor.memory 4g'), { killedYarn: true, javaOom: true }, { platform: 'yarn' }).findings;
  const k = f.find(x => x.id === 'killed-yarn');
  assert.ok(k.fix[0].startsWith('spark.executor.memoryOverhead='));
  assert.ok(f.find(x => x.id === 'java-oom').fix[0].startsWith('spark.executor.memory='));
});
test('rule: AQE off and coalesce off', () => {
  assert.ok(ids('spark.sql.adaptive.enabled false').includes('aqe-off'));
  assert.ok(ids('spark.sql.adaptive.coalescePartitions.enabled false').includes('coalesce-off'));
});
test('rule: dynamic allocation without shuffle tracking or ESS', () => {
  assert.ok(ids('spark.dynamicAllocation.enabled true\nspark.dynamicAllocation.shuffleTracking.enabled false').includes('dyn-no-shuffle'));
  assert.ok(!ids('spark.dynamicAllocation.enabled true').includes('dyn-no-shuffle')); // tracking defaults to true
  assert.ok(!ids('spark.dynamicAllocation.enabled true\nspark.dynamicAllocation.shuffleTracking.enabled false\nspark.shuffle.service.enabled true').includes('dyn-no-shuffle'));
});
test('rule: no maxExecutors cap and instances with dynamic allocation', () => {
  const i = ids('spark.dynamicAllocation.enabled true\nspark.executor.instances 10');
  assert.ok(i.includes('dyn-no-max'));
  assert.ok(i.includes('instances-dyn'));
  assert.ok(ids('', {}, { platform: 'gcp' }).includes('dyn-no-max')); // on by default on the Google Cloud service
});
test('rule: shuffle partitions far from data size', () => {
  assert.ok(ids('spark.sql.shuffle.partitions 200', { shuffleGB: 500 }).includes('shuffle-parts'));
  assert.ok(!ids('spark.sql.shuffle.partitions 8000', { shuffleGB: 500 }).includes('shuffle-parts'));
});
test('rule: skew, GC, spill, maxResultSize, broadcast', () => {
  const i = ids('spark.driver.maxResultSize 0\nspark.sql.autoBroadcastJoinThreshold 2g', { maxTaskSec: 600, medianTaskSec: 20, gcPct: 25, spillDiskGB: 40 });
  ['skew', 'gc', 'spill', 'maxresult-0', 'broadcast'].forEach(x => assert.ok(i.includes(x), x));
});
test('rule: Kubernetes CPU limit below request and non-JVM factor', () => {
  const i = ids('spark.kubernetes.executor.request.cores 2\nspark.kubernetes.executor.limit.cores 1500m\nspark.executor.memoryOverheadFactor 0.1\nspark.submit.pyFiles a.zip', {}, { platform: 'k8s' });
  assert.ok(i.includes('k8s-limit-lt-req'));
  assert.ok(i.includes('k8s-nonjvm'));
});
test('findings sorted by severity', () => {
  const f = S.analyze(S.parseConfig('spark.executor.memory 16g\nspark.executor.cores 1\nspark.sql.adaptive.enabled false'), {}, { platform: 'yarn' }).findings;
  const order = { High: 0, Medium: 1, Low: 2, Info: 3 };
  for (let i = 1; i < f.length; i++) assert.ok(order[f[i - 1].sev] <= order[f[i].sev]);
});
test('recommend builds a diff from parsed config', () => {
  const r = S.recommend(S.parseConfig('spark-submit --executor-memory 2g --executor-cores 8 job.py'), { shuffleGB: 100, killedYarn: true }, { platform: 'yarn' });
  const cores = r.diff.find(d => d.k === 'spark.executor.cores');
  assert.equal(cores.cur, '8');
  assert.equal(cores.rec, '4');
  assert.ok(r.result.factor >= 0.2);
  const emitted = S.emit(r.result);
  assert.match(emitted.submit, /--master yarn/);
});
test('emit gcloud properties', () => {
  const r = S.sizeJob({ platform: 'gcp', inputGB: 50, lang: 'pydf' });
  const e = S.emit(r);
  assert.match(e.submit, /^gcloud dataproc jobs submit pyspark job.py/);
  assert.match(e.submit, /--properties=spark.executor.cores=4,spark.executor.memory=/);
});

test('memory need comes from the largest shuffle partition, not the input split', () => {
  const a = S.sizeJob({ platform: 'yarn', inputGB: 100, shuffleGB: 10, lang: 'jvm', cores: 4 });
  assert.equal(a.inputTasks, 800);
  assert.equal(a.shuffleRec, 160);
  assert.equal(a.partitionMiB, 64); // 10 GB / 160
  assert.equal(a.needMiB, 192);
  assert.equal(a.needSource, 'shuffle');
  // input size changes the scan task count but not the memory need
  const b = S.sizeJob({ platform: 'yarn', inputGB: 1000, shuffleGB: 10, lang: 'jvm', cores: 4 });
  assert.equal(b.needMiB, a.needMiB);
  assert.equal(b.heap, a.heap);
  assert.ok(b.widest > a.widest);
  // option: the scan stage also aggregates or sorts, so the 128 MB split counts
  const c = S.sizeJob({ platform: 'yarn', inputGB: 100, shuffleGB: 10, lang: 'jvm', cores: 4, scanHeavy: true });
  assert.equal(c.partitionMiB, 128);
  assert.equal(c.needMiB, 384);
  assert.equal(c.needSource, 'scan');
  // skew multiplies the need
  const d = S.sizeJob({ platform: 'yarn', inputGB: 100, shuffleGB: 10, lang: 'jvm', cores: 4, skew: 4 });
  assert.equal(d.needMiB, 768);
});

test('goal: rounds of tasks', () => {
  const r = S.sizeJob({ platform: 'yarn', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, waves: 4, goal: 'waves' });
  assert.equal(r.goalUsed, 'waves');
  assert.equal(r.executors, 50); // 800 / (4 x 4)
  assert.equal(r.rounds, 4);
});

test('goal: finish the widest stage within a target time', () => {
  assert.equal(S.executorsForTime(800, 60, 4, 600), 20); // ceil(800 x 60 / (4 x 600))
  assert.equal(S.executorsForTime(800, 60, 4, 1), 200); // capped at one wave
  assert.equal(S.executorsForTime(800, 0, 4, 600), 0);
  const r = S.sizeJob({ platform: 'yarn', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, goal: 'time', targetStageMin: 10, medianTaskSec: 60 });
  assert.equal(r.goalUsed, 'time');
  assert.equal(r.executors, 20);
  assert.equal(r.rounds, 10);
  assert.equal(r.stageSec, 600);
  // without a task time it falls back to rounds of tasks and says so
  const f = S.sizeJob({ platform: 'yarn', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, goal: 'time' });
  assert.equal(f.goalUsed, 'waves');
  assert.equal(f.executors, 100);
  assert.ok(f.warnings.some(w => /median task time/.test(w.m)));
});

test('goal: fit my quota', () => {
  // 3 GB containers, 1 GB step; queue 100 GB memory, driver 2g + 384m -> 3 GB container
  const r = S.sizeJob({ memMode: 'derive', platform: 'yarn', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, goal: 'quota', queueMemGB: 100 });
  assert.equal(r.goalUsed, 'quota');
  assert.equal(r.container, 3072);
  assert.equal(r.driver.cont, 3072);
  assert.equal(r.executors, 32); // floor((102400 - 3072) / 3072)
  assert.equal(r.quota.fits, true);
  assert.equal(r.rounds, Math.ceil(800 / (32 * 4)));
  // never more than one wave of executors
  const big = S.sizeJob({ memMode: 'derive', platform: 'yarn', inputGB: 1, shuffleGB: 1, lang: 'jvm', cores: 4, goal: 'quota', queueMemGB: 10000 });
  assert.equal(big.executors, big.oneWave);
  // Kubernetes: CPU quota limits too
  const k = S.sizeJob({ memMode: 'derive', platform: 'k8s', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, goal: 'quota', nsCpu: 41, nsMemGB: 1000 });
  assert.equal(k.executors, 10); // (41 - 1 driver) / 4
  assert.equal(k.quota.fits, true);
  // no quota: falls back to rounds of tasks
  const n = S.sizeJob({ memMode: 'derive', platform: 'yarn', inputGB: 100, shuffleGB: 50, lang: 'jvm', cores: 4, goal: 'quota' });
  assert.equal(n.goalUsed, 'waves');
  assert.equal(n.executors, 100);
});

test('measured mode: memory from Peak Execution Memory x headroom, tasks and skew from the stage page', () => {
  const r = S.sizeJob({ memMode: 'derive', platform: 'yarn', lang: 'jvm', cores: 4, mode: 'measured', mTasks: 1200, mMedianSec: 30, mMaxSec: 60,
    mPeakMedMB: 300, mPeakMaxMB: 500, mSpillMemMB: 0, mShuffleReadGB: 75 });
  assert.equal(r.needSource, 'measured');
  assert.equal(r.needMiB, 650); // 500 x 1.3
  assert.equal(r.widest, 1200);
  assert.equal(r.executors, 150); // 1200 / (4 x 2)
  assert.equal(r.skew, 2);
  assert.equal(r.shuffleRec, 1200); // 75 GB / 64 MB
  assert.equal(r.heap, Math.ceil(((4 * 650) / 0.6 + 300) / 1024) * 1024);
  assert.equal(r.stageSec, 60); // 2 rounds x 30 s
  // spill (memory) is added back before the headroom, and GC / skew warnings come from the metrics
  const s = S.sizeJob({ memMode: 'derive', platform: 'yarn', lang: 'jvm', cores: 4, mode: 'measured', mTasks: 400, mMedianSec: 10, mMaxSec: 80,
    mPeakMaxMB: 500, mSpillMemMB: 1000, mSpillDiskMB: 300, mGcSec: 2, headroom: 1.5 });
  assert.equal(s.needMiB, 2250);
  assert.equal(Math.round(s.gcPct), 20);
  assert.ok(s.warnings.some(w => /GC time/.test(w.m)));
  assert.ok(s.warnings.some(w => /skew/.test(w.m)));
  assert.ok(s.warnings.some(w => /spilled/.test(w.m)));
  // without peak memory it falls back to the estimate
  const f = S.sizeJob({ memMode: 'derive', platform: 'yarn', lang: 'jvm', cores: 4, mode: 'measured', mTasks: 400, inputGB: 100, shuffleGB: 50 });
  assert.equal(f.needSource, 'shuffle');
  assert.ok(f.warnings.some(w => /Peak Execution Memory/.test(w.m)));
  // measured mode works with the target-time goal using the measured median
  const t = S.sizeJob({ memMode: 'derive', platform: 'yarn', lang: 'jvm', cores: 4, mode: 'measured', mTasks: 1200, mMedianSec: 30, mPeakMaxMB: 500, goal: 'time', targetStageMin: 5 });
  assert.equal(t.executors, 30); // ceil(1200 x 30 / (4 x 300))
});

test('results stay consistent across platforms', () => {
  const base = { memMode: 'derive', inputGB: 200, shuffleGB: 80, lang: 'jvm', cores: 4, waves: 2 };
  const rs = ['yarn', 'k8s', 'gcp'].map(p => S.sizeJob(Object.assign({ platform: p }, base)));
  rs.forEach(r => {
    assert.equal(r.executors, rs[0].executors);
    assert.equal(r.heap, rs[0].heap);
    assert.equal(r.needMiB, rs[0].needMiB);
    assert.equal(r.overhead, rs[0].overhead);
    assert.ok(r.container >= r.heap + r.overhead);
  });
  assert.equal(rs[1].container, rs[1].heap + rs[1].overhead); // Kubernetes: no rounding
  assert.equal(rs[0].container % 1024, 0); // YARN: rounded to the step
  assert.equal(rs[2].container % 1024, 0); // Google Cloud runs YARN
  // PySpark differs only by the documented Kubernetes 0.40 factor
  const py = ['yarn', 'k8s'].map(p => S.sizeJob(Object.assign({ platform: p }, base, { lang: 'pydf' })));
  assert.equal(py[0].heap, py[1].heap);
  assert.equal(py[0].factor, 0.1);
  assert.equal(py[1].factor, 0.4);
});

test('recommend stays schedulable: fewer cores before a container above the limit', () => {
  const r = S.recommend(S.parseConfig('spark-submit --executor-memory 12g --executor-cores 8 job.py'), { medianTaskSec: 20, maxTaskSec: 600, killedYarn: true }, { platform: 'yarn', limits: { yarnMaxAllocMB: 8192, yarnMaxVcores: 4 } });
  assert.ok(r.result.container <= r.result.limits.maxMemMiB);
  assert.ok(r.inputs.cores < 4);
});

test('use the node fully: defaults leave less than one executor idle on every platform', () => {
  ['yarn', 'k8s', 'gcp'].forEach(p => ['jvm', 'pydf', 'pyudf'].forEach(lang => {
    const r = S.sizeJob({ platform: p, inputGB: 100, lang });
    const L = r.limits, k = r.pack;
    assert.equal(r.inp.memMode, 'node');
    assert.ok(k.n >= 1, p + ' ' + lang);
    assert.ok(k.idleCores >= 0 && k.idleMemMiB >= 0 && k.overCores === 0, p + ' ' + lang + ': no negative idle, no oversubscription');
    assert.ok(k.idleCores < r.reqCores, p + ' ' + lang + ': idle CPU below one executor');
    assert.ok(k.idleMemMiB < r.container || k.idleMemMiB < 0.15 * L.nodeMemMiB, p + ' ' + lang + ': idle memory below one container');
    assert.ok(k.idleMemMiB < 0.15 * L.nodeMemMiB);
    assert.ok(r.container <= L.maxMemMiB);
    assert.ok(r.heap >= r.derivedHeap, 'never below the need-based heap');
    assert.equal(k.byMem, k.byCpuOnly, p + ' ' + lang + ': memory-based and CPU-based packing agree');
    assert.ok(!r.warnings.some(w => w.id === 'cpu-over'));
    if (lang !== 'pyudf' || p !== 'yarn') assert.match(r.verdict.t, /^Node fully used/);
  }));
});

test('use the node fully: Kubernetes uses a fractional CPU request to fill 7.5 allocatable CPU', () => {
  const r = S.sizeJob({ platform: 'k8s', inputGB: 100, lang: 'jvm', k8sNodeCpu: 7.5, k8sNodeMemGB: 28 });
  assert.equal(r.cores, 4);
  assert.equal(r.reqCores, 3.75);
  assert.equal(r.pack.n, 2);
  assert.equal(r.pack.idleCores, 0);
  assert.ok(r.conf.some(c => c[0] === 'spark.kubernetes.executor.request.cores' && c[1] === '3.75'));
  assert.ok(r.conf.some(c => c[0] === 'spark.executor.cores' && c[1] === '4'));
  assert.ok(r.steps.some(s => s.id === 'node' && /request.cores=3.75/.test(s.n)));
});

test('bigger executors do not change the executor count', () => {
  ['yarn', 'k8s', 'gcp'].forEach(p => {
    const a = S.sizeJob({ platform: p, inputGB: 100, lang: 'jvm', cores: 4 });
    const b = S.sizeJob({ platform: p, inputGB: 100, lang: 'jvm', cores: 4, memMode: 'derive' });
    assert.equal(a.executors, b.executors);
    assert.equal(a.widest, b.widest);
    assert.ok(a.heap >= b.heap);
    assert.equal(a.total.memMiB, a.executors * a.container + a.driver.cont);
  });
});

test('CPU oversubscription: warned only with memory-only packing when it applies, never negative idle', () => {
  const g = S.sizeJob({ platform: 'gcp', inputGB: 100, lang: 'jvm', memMode: 'derive', machine: 'n2-standard-8' });
  assert.equal(g.pack.memOnly, true);
  assert.equal(g.pack.n, 8);
  assert.equal(g.pack.overCores, 24);
  assert.equal(g.pack.idleCores, 0);
  const w = g.warnings.find(x => x.id === 'cpu-over');
  assert.ok(w);
  assert.match(w.m, /CPU oversubscribed: 32 vcores requested on an 8-vcore node/);
  assert.match(w.m, /org\.apache\.hadoop\.yarn\.util\.resource\.DominantResourceCalculator/);
  assert.match(g.verdict.t, /CPU oversubscribed/);
  // Dominant calculator counts CPU too: no oversubscription, memory left idle instead
  const d = S.sizeJob({ platform: 'gcp', inputGB: 100, lang: 'jvm', memMode: 'derive', calc: 'dominant', machine: 'n2-standard-8' });
  assert.equal(d.pack.n, 2);
  assert.ok(!d.warnings.some(x => x.id === 'cpu-over'));
  assert.match(d.verdict.t, /% of memory idle: switch to Use the node fully/);
  // Kubernetes never oversubscribes; idle shows as idle
  const k = S.sizeJob({ platform: 'k8s', inputGB: 100, lang: 'jvm', memMode: 'derive' });
  assert.ok(k.pack.idleCores > 0 && k.pack.overCores === 0);
  assert.ok(!k.warnings.some(x => x.id === 'cpu-over'));
  // low-level packing helper
  const p = S.nodePacking(8192, 8, 1024, 4, true);
  assert.equal(p.overCores, 24);
  assert.equal(p.idleCores, 0);
});

test('the user cores override is kept', () => {
  ['yarn', 'k8s', 'gcp'].forEach(p => {
    const r = S.sizeJob(Object.assign({ platform: p, inputGB: 100, lang: 'jvm', cores: 3 }, p === 'yarn' ? { nmMemMB: 8192, nmVcores: 8 } : {}));
    assert.equal(r.cores, 3);
    assert.equal(r.coresAuto, false);
    assert.ok(r.pack.idleCores >= 0 && r.pack.overCores === 0);
    assert.ok(r.conf.some(c => c[0] === 'spark.executor.cores' && c[1] === '3'));
  });
  const auto = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm' });
  assert.equal(auto.coresAuto, true);
  // memory-only packing still agrees with CPU packing when the max container caps the node share
  const y = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm', nmMemMB: 65536, nmVcores: 16 });
  assert.equal(y.pack.n, y.pack.byCpuOnly);
  assert.equal(y.pack.overCores, 0);
});

test('quota goal with cache: node fit uses the quota goal count, so the node is not left half idle', () => {
  const r = S.sizeJob({ platform: "k8s", lang: "pydf", inputGB: 5, shuffleGB: 1, waves: 5, memMode: 'node', goal: 'quota', cacheGB: 50, nsCpu: 1000, nsMemGB: 8000 });
  assert.ok(r.pack.n >= 2, 'expected at least 2 executors per node, got ' + r.pack.n);
  assert.ok(r.pack.idleMemMiB < r.container, 'idle memory should be below one pod');
});

test('worker node: physical size minus the reserve, per platform', () => {
  const y = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm' });
  assert.deepEqual(y.node.phys, { cores: 16, memMiB: 65536 });
  assert.equal(y.limits.nodeCores, 15); // 16 - 1 reserved core
  assert.equal(y.limits.nodeMemMiB, 57 * 1024); // 64 GB - max(ceil(6.4), 4) = 7 GB
  assert.equal(y.node.reserve.memMiB, 7 * 1024);
  assert.equal(y.node.autoReserve, true);
  assert.equal(S.autoReserveMemGB('yarn', 32), 4); // 10% would be 3.2 GB, the 4 GB floor wins
  assert.equal(S.autoReserveMemGB('k8s', 32), 4);
  assert.equal(S.autoReserveMemGB('k8s', 16), 2); // no floor on Kubernetes
  const k = S.sizeJob({ platform: 'k8s', inputGB: 100, lang: 'jvm' });
  assert.equal(k.limits.nodeCores, 15.5); // 16 - 0.5
  assert.equal(k.limits.nodeMemMiB, 57 * 1024);
  assert.equal(k.limits.maxMemMiB, k.limits.nodeMemMiB);
  // an explicit reserve replaces the automatic one
  const e = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm', nodeCores: 32, nodeMemGB: 128, reserveCores: 2, reserveMemGB: 16 });
  assert.equal(e.limits.nodeCores, 30);
  assert.equal(e.limits.nodeMemMiB, 112 * 1024);
  assert.equal(e.node.autoReserve, false);
  // Google Cloud: machine type and the YARN share
  const g = S.sizeJob({ platform: 'gcp', inputGB: 100, lang: 'jvm' });
  assert.deepEqual(g.node.phys, { cores: 16, memMiB: 65536 });
  assert.equal(g.limits.nodeCores, 16);
  assert.equal(g.limits.nodeMemMiB, Math.floor(65536 * 0.8));
  const gc = S.sizeJob({ platform: 'gcp', inputGB: 100, lang: 'jvm', machine: 'custom', customVcpu: 12, customMemGB: 48 });
  assert.equal(gc.limits.nodeCores, 12);
  assert.equal(gc.node.phys.memMiB, 48 * 1024);
});

test('worker node: direct entry of NodeManager settings or allocatable', () => {
  const y = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm', nodeSpec: 'direct', nmMemMB: 61440, nmVcores: 16 });
  assert.equal(y.limits.nodeCores, 16);
  assert.equal(y.limits.nodeMemMiB, 61440);
  assert.equal(y.node.direct, true);
  assert.equal(y.node.reserve.memMiB, 65536 - 61440);
  // old inputs without nodeSpec still mean direct entry
  assert.equal(S.sizeJob({ platform: 'yarn', nmMemMB: 8192 }).limits.nodeMemMiB, 8192);
  const k = S.sizeJob({ platform: 'k8s', inputGB: 100, lang: 'jvm', nodeSpec: 'direct', k8sNodeCpu: 15.89, k8sNodeMemGB: 60 });
  assert.equal(k.limits.nodeCores, 15.89);
  assert.equal(k.limits.nodeMemMiB, 60 * 1024);
  assert.ok(k.pack.n * k.reqCores <= 15.89 + 1e-9);
  // entered size above the machine: warned, node drawn at the entered size
  const o = S.sizeJob({ platform: 'yarn', nodeSpec: 'direct', nmMemMB: 131072, nmVcores: 32 });
  assert.ok(o.node.overPhys);
  assert.ok(o.warnings.some(w => /larger than the node/.test(w.m)));
  assert.equal(o.node.shown.memMiB, 131072);
});

test('Hadoop default maximum allocation blocks the node fit: warned with the setting to raise', () => {
  const r = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm', cores: 4, yarnMaxAllocMB: 8192, yarnMaxVcores: 4 });
  const w = r.warnings.find(x => x.id === 'max-alloc');
  assert.ok(w);
  assert.match(w.m, /yarn\.scheduler\.maximum-allocation-mb is 8192 MB \(the Hadoop default\)/);
  const ok = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm', cores: 4, yarnMaxAllocMB: 58368, yarnMaxVcores: 15 });
  assert.ok(!ok.warnings.some(x => x.id === 'max-alloc'));
  assert.equal(ok.pack.n, 3);
});

test('other shapes: one row per cores value, matching a full sizing with that override', () => {
  ['yarn', 'k8s', 'gcp'].forEach(p => {
    const r = S.sizeJob({ platform: p, inputGB: 100, lang: 'pydf' });
    assert.deepEqual(r.shapes.map(s => s.c), [2, 3, 4, 5, 6, 7, 8]);
    assert.equal(r.shapes.filter(s => s.current).length, 1);
    assert.equal(r.shapes.find(s => s.current).c, r.cores);
    r.shapes.forEach(s => {
      const o = S.sizeJob({ platform: p, inputGB: 100, lang: 'pydf', cores: s.c });
      assert.equal(o.heap, s.heap); assert.equal(o.container, s.cont); assert.equal(o.executors, s.executors);
      if (s.fits) { assert.equal(s.perNode, o.pack.n); assert.equal(s.nodes, Math.ceil(o.executors / o.pack.n)); }
      assert.ok(s.idleCpuPct >= 0 && s.idleMemPct >= 0);
    });
    const cur = r.shapes.find(s => s.current);
    assert.equal(cur.perNode, r.pack.n);
  });
  // a cores value outside 2..8 is added to the table
  assert.ok(S.sizeJob({ platform: 'yarn', cores: 1 }).shapes.some(s => s.c === 1 && s.current));
});

test('blank YARN max container means the whole node, so a 64 GB node is used fully', () => {
  const r = S.sizeJob({ platform: 'yarn', inputGB: 100, lang: 'jvm' });
  assert.equal(r.limits.maxMemMiB, r.limits.nodeMemMiB);
  assert.ok(r.pack.n >= 2 && r.pack.idleCores < r.cores && r.pack.idleMemMiB < r.container);
});
