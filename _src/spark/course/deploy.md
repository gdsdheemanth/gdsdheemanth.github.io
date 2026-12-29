This section is for engineers who can write Spark jobs and now have to run them somewhere real. It assumes the driver and executor model from [Spark architecture](#arch), the task scheduler from [Job scheduling](#sched) and the memory model from [Memory management](#memory). It also builds on [Spark Connect architecture](#connect), because a Connect server is simply a long-lived driver that has to be deployed like any other.

**What you will be able to do afterwards**

- Explain what happens between `spark-submit` and the first task on YARN and on Kubernetes, and name the process that owns each step.
- Size an executor container or pod from first principles: heap, overhead, off-heap and Python memory, and the cluster limits they must fit inside.
- Diagnose `Container killed by YARN for exceeding memory limits` and an `OOMKilled` pod with exit code 137, and fix each at the right layer.
- Configure queues, dynamic allocation, shuffle tracking, decommissioning and PVC reuse so a job scales and survives spot interruptions.
- Choose between running Spark yourself and renting a managed platform, and name the cost levers that matter.

**The big picture.** Spark itself does not know how to start a machine. It talks to a **cluster manager** through a small interface (`ExternalClusterManager` and a scheduler backend) and says "I need N executors with this much memory and this many cores". The cluster manager decides where to run them, starts the processes, enforces limits and tells Spark when one dies. Everything in this section is therefore about four questions, answered differently on each platform: who starts the processes, who enforces memory, where shuffle files live, and how the cluster grows and shrinks. The Spark code that plans, shuffles and computes is identical everywhere.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## YARN

YARN is the resource manager of the Hadoop family, and it is still where a large share of on-premises Spark runs. It is the oldest of the platforms, so its model is the clearest: a central scheduler hands out containers, a per-machine agent starts and polices them, and a per-application master negotiates for more. The first topic walks the life of an application; the second explains container sizing and the most common production error; the third covers how queues share a cluster between teams.

### ResourceManager, NodeManager and ApplicationMaster

::: plain
Think of a large office building. The **ResourceManager** is the building manager who owns every room and decides who gets which. Each floor has a **NodeManager**, a caretaker who unlocks rooms, watches them and throws out anyone who exceeds their allotted space. When a team moves in it first gets one small room, the **ApplicationMaster**, and the team lead sitting there asks the building manager for more rooms as the work grows.
:::

[[fig:deploy_yarn]]

YARN separates three roles. The **ResourceManager (RM)** is the only process that knows the cluster's total memory and cores. It contains a pluggable scheduler (capacity or fair) that decides who gets resources, but it does not run application code. A **NodeManager (NM)** runs on every worker machine, reports its capacity to the RM, launches **containers** (a bundle of memory and vcores with a process in it) and kills any container whose memory use passes its limit. An **ApplicationMaster (AM)** is a per-application process, itself started in a container, whose job is to negotiate with the RM for the containers the application needs.

For Spark the sequence is:

1. `spark-submit` (the YARN client inside it) uploads the application jar or Python files and the Spark libraries to a staging directory on HDFS (`spark.yarn.stagingDir`) and submits an application to the RM.
2. The RM schedules one container for the AM on some NodeManager and the NM launches `ApplicationMaster` there.
3. The AM registers with the RM, then asks for executor containers with the memory and cores Spark computed from your settings. The RM answers over several heartbeats as capacity frees up.
4. For each granted container the AM tells the NM to start `YarnCoarseGrainedExecutorBackend`. The executor connects back to the driver and registers. From here the normal Spark scheduler sends it tasks.
5. When the application ends, the AM unregisters and YARN reclaims everything.

The deploy mode decides where the driver lives. In **cluster mode** the driver runs inside the AM container, so the submitting machine can disconnect and the AM is restarted by YARN if it fails. In **client mode** the driver stays on the submitting machine (notebooks and `spark-shell` use this) and the AM is a thin proxy that only requests executors. Client mode puts the driver's network and memory on a machine YARN does not manage, which is the usual source of "works from the edge node, fails in the scheduler" surprises.

```text
spark-submit --master yarn --deploy-mode cluster \
  --queue analytics --num-executors 30 --executor-cores 5 --executor-memory 16g \
  --conf spark.executor.memoryOverhead=3g job.py
```

Two details that matter in practice. First, shipping the Spark libraries on every submit is slow; set `spark.yarn.archive` (or `spark.yarn.jars`) to a copy already on HDFS and YARN caches it on each node. Second, the **external shuffle service** on YARN runs as an auxiliary service inside every NodeManager (`yarn.nodemanager.aux-services` includes `spark_shuffle`, implemented by `org.apache.spark.network.yarn.YarnShuffleService`). Executors write shuffle files to local disk and the NM serves them, so an executor can exit while its shuffle output stays available. That is what lets dynamic allocation (`spark.dynamicAllocation.enabled`) remove idle executors safely. Its main knobs and defaults are `executorIdleTimeout` (60 s), `schedulerBacklogTimeout` (1 s) and `minExecutors` (0), with `maxExecutors` unbounded unless you set it. Always set a `maxExecutors` so one job cannot take a whole queue.

> **Tip:** `--num-executors` with dynamic allocation enabled is only the initial hint. Set `spark.dynamicAllocation.minExecutors`, `initialExecutors` and `maxExecutors` explicitly and treat the maximum as the job's budget.

> **Pitfall:** In cluster mode the driver's stdout and stderr are in the AM container's logs, not on your terminal. Use `yarn logs -applicationId <id>` after the job ends, or the NodeManager UI while it runs.

::: deeper
**Failure handling.** If the AM container dies, YARN starts another attempt, up to `spark.yarn.maxAppAttempts` (bounded by the cluster's `yarn.resourcemanager.am.max-attempts`). In cluster mode a new attempt means a new driver and a full restart of the job, so retries only make sense for idempotent jobs. `spark.yarn.am.attemptFailuresValidityInterval` makes old failures expire, which matters for long-running streaming applications that would otherwise exhaust their attempts over weeks. Executor failures are counted separately: the application fails when more than `spark.executor.maxNumFailures` executors fail (default is twice the executor count, with a minimum of 3), and failed nodes can be excluded through the `spark.excludeOnFailure.*` settings.

**Node labels** let a cluster dedicate machine groups (GPU, high memory, spot-like pools). Spark asks for a label with `spark.yarn.executor.nodeLabelExpression` and `spark.yarn.am.nodeLabelExpression`.

**Where the code lives.** The client side is `org.apache.spark.deploy.yarn.Client`; the AM is `ApplicationMaster` with `YarnAllocator` doing the container requests; the driver-side scheduler pieces are `YarnClusterScheduler` and `YarnSchedulerBackend`. Reading `YarnAllocator` explains most "executors not arriving" questions: it requests containers in batches, matches grants to requests, and handles releases and preemption notices.

**Resource profiles and GPUs.** YARN can allocate custom resources, and Spark requests them through `spark.executor.resource.<name>.amount` and discovery scripts; see the Spark configuration page for the exact keys.

> **Interview:** "Walk me through what happens from spark-submit to the first task on YARN." A strong answer names the order: the client uploads dependencies to HDFS and submits to the ResourceManager; the RM starts the ApplicationMaster in a container; in cluster mode the driver runs inside it; the AM requests executor containers; NodeManagers launch executors that register with the driver; the DAGScheduler then ships tasks. Add where it can stall: the queue has no free capacity, the container request exceeds `yarn.scheduler.maximum-allocation-mb`, or the AM cannot reach the driver in client mode.
:::

::: check
?? What runs inside the YARN ApplicationMaster in cluster mode, and in client mode?
In cluster mode the Spark driver runs inside the AM container, and the AM also requests executors. In client mode the driver runs on the submitting machine and the AM only requests and tracks executor containers.

?? Why can dynamic allocation on YARN remove executors without losing shuffle data?
The external shuffle service runs inside each NodeManager and serves the shuffle files from local disk, so the files outlive the executor that wrote them.

?? A cluster-mode job fails twice and starts a third time from scratch. What setting controls this and why is it risky?
`spark.yarn.maxAppAttempts`. Each attempt is a new driver, so non-idempotent jobs may repeat side effects.
:::

::: resources
- Docs: [Running on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · official reference for every `spark.yarn.*` setting
- Blog: [Spark Internals stories: Spark on YARN](https://vinodkc.github.io/sparklearning/cluster/spark_on_yarn.html) · Vinod KC, how Spark negotiates containers
- Blog: [Spark Internals stories: From spark-submit to running tasks](https://vinodkc.github.io/sparklearning/cluster/spark_submit.html) · Vinod KC, the full submit-to-task path
- Docs: [Apache Hadoop YARN architecture](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/YARN.html) · the RM, NM and AM roles
- Docs: [Spark job scheduling: dynamic allocation](https://spark.apache.org/docs/latest/job-scheduling.html) · the idle and backlog timeouts
- Book: [The Internals of Apache Spark](https://books.japila.pl/apache-spark-internals/) · Jacek Laskowski, cluster managers and scheduler backends
:::

### Container sizing and the memory-limit kill

::: plain
A container is a rented room with a fixed floor area, and the caretaker measures everything in it, including the coat rack by the door. Your furniture (the JVM heap) is only part of the load. Cables, boxes and the guests' bags (thread stacks, native buffers, Python workers) count as well. If the total passes the floor area, the caretaker clears the room without a warning.
:::

[[fig:deploy_mem]]

What Spark asks for is the sum of several terms. The **heap** is `spark.executor.memory`. **Overhead** is `spark.executor.memoryOverhead`; if unset it is the larger of `spark.executor.memoryOverheadFactor` (0.1) times the heap and `spark.executor.minMemoryOverhead` (384 MiB). Overhead covers JVM metadata, thread stacks, direct (Netty) buffers, memory-mapped files and native libraries. If `spark.memory.offHeap.enabled` is true, `spark.memory.offHeap.size` is added on top, and if `spark.executor.pyspark.memory` is set, that is added too. The total is what Spark sends to the cluster manager.

```text
request = executor.memory + max(10% x executor.memory, 384m) + offHeap.size + pyspark.memory
16g heap, defaults -> 16g + 1.6g = 17.6g, rounded up to a multiple of yarn.scheduler.minimum-allocation-mb
```

The request has to fit the cluster in two places. YARN caps a single container at `yarn.scheduler.maximum-allocation-mb`, and a node offers only `yarn.nodemanager.resource.memory-mb` in total, normally the machine's RAM minus the operating system, the DataNode and the NodeManager itself. Cores work the same way with `yarn.nodemanager.resource.cpu-vcores`. A cluster using the default `DefaultResourceCalculator` schedules on memory alone and ignores vcores, so `--executor-cores` may not be enforced; the `DominantResourceCalculator` accounts for both.

Sizing is a packing exercise. On 64 GB nodes with 56 GB offered to YARN, 17.6 GB containers fit three per node (52.8 GB), leaving 3 GB idle. A 12g heap with 1.2g overhead gives 13.2 GB and four per node (52.8 GB). Executors with many cores and a big heap share garbage-collection pauses and HDFS client threads; very small ones waste memory on duplicated broadcast data and JVM overhead. A common starting point is 4 to 5 cores and 4 to 8 GB of heap per core, then adjusting from measurements in the Spark UI rather than from rules of thumb.

**The error.** The NodeManager samples the memory of each container's process tree (resident set, and optionally virtual memory) and kills the container when it passes the limit. Spark then logs `Container killed by YARN for exceeding memory limits. X GB of Y GB physical memory used` and the executor shows up as lost. The cause is almost always non-heap memory. The heap is capped by `-Xmx`, so the JVM cannot exceed it; everything outside the heap can. Typical culprits are PySpark workers (each Python process is outside the heap), large shuffle fetches buffered in direct memory, many concurrent tasks on a wide executor, and big broadcast or Arrow batches.

The fix follows the cause:

| Cause | Fix |
|---|---|
| PySpark workers or pandas UDFs hold lots of data | Set `spark.executor.pyspark.memory` so Python has an explicit budget, and reduce `spark.sql.execution.arrow.maxRecordsPerBatch` |
| Overhead too small for many cores or off-heap use | Raise `spark.executor.memoryOverhead` (for example to 15 to 20 percent) |
| Too many concurrent tasks sharing the container | Lower `spark.executor.cores` so each task has more memory |
| Heap and overhead both genuinely too small | Raise `spark.executor.memory` and recheck packing on the node |

> **Pitfall:** Raising only `spark.executor.memory` makes the heap bigger and the overhead (10 percent of it) bigger, but it does nothing for a Python or native leak. Read the message: if the container was killed while the JVM heap in the UI was half empty, the heap is not the problem.

> **Tip:** Increasing overhead for PySpark jobs from the start (3 to 4 GB on a 16 GB heap) costs little and prevents the first production kill. The [Python runtime](#pyruntime) section explains where that memory goes.

::: deeper
**Physical versus virtual memory.** The NM has two checks, `yarn.nodemanager.pmem-check-enabled` (physical) and `yarn.nodemanager.vmem-check-enabled` (virtual, scaled by `yarn.nodemanager.vmem-pmem-ratio`). The virtual check is notorious for killing healthy JVMs because virtual address space is far larger than real use, so many clusters disable it. The message names which check fired; "physical memory" means the real resident set.

**Why the JVM cannot see it.** Spark's own unified memory manager (see [Memory management](#memory)) only governs the heap. Netty's pooled direct buffers, `ByteBuffer.allocateDirect` calls, Parquet and ORC decompression buffers, and Arrow allocations live outside it, which is why a job with a modest heap can still grow beyond its container. Spark's `ExecutorMetrics` (peak direct and mapped memory, shown in the UI's executors tab and in event logs) reveals the trend.

**Off-heap by design.** `spark.memory.offHeap.enabled` with `offHeap.size` moves Tungsten's execution and storage memory out of the heap, which shortens GC pauses but must be included in the container request. Spark does that for you; a hand-written container size does not.

**Stack of limits.** Memory can be limited at five layers: JVM `-Xmx`, Spark's memory fractions, the container limit (cgroups on a Linux executor), the node's `yarn.nodemanager.resource.memory-mb` and the queue's maximum capacity. Debugging means finding which one acted. A killed container points to layer three; a `java.lang.OutOfMemoryError: Java heap space` in the executor log points to layer one.

> **Interview:** "Your job runs on YARN and executors keep getting killed for exceeding memory limits, but the heap looks fine. What now?" Model answer: the error is about physical memory of the whole process tree, not the heap. First separate heap from non-heap with the executors tab and event-log memory metrics. For PySpark, give Python an explicit budget with `spark.executor.pyspark.memory` and raise `memoryOverhead`. Then reduce cores per executor or Arrow batch size if concurrency is the driver of the peak. Only raise the heap if the heap itself is saturated. Finally, check that the new container still packs well on the nodes.
:::

::: check
?? An executor is configured with `--executor-memory 16g` and nothing else. How much does YARN get asked for?
16 GB heap plus overhead of max(10 percent, 384 MiB) = 1.6 GB, so about 17.6 GB, rounded up to the scheduler's minimum allocation increment.

?? Why does raising `spark.executor.memory` often fail to stop `Container killed by YARN` in PySpark jobs?
The Python worker processes live outside the JVM heap, so more heap does not give them room. Set `spark.executor.pyspark.memory` and raise `memoryOverhead`.

?? What is the difference between `yarn.nodemanager.resource.memory-mb` and `yarn.scheduler.maximum-allocation-mb`?
The first is how much memory a node offers in total; the second is the largest single container the scheduler will grant. A request must satisfy both.
:::

::: resources
- Docs: [Running on YARN: memory and resource settings](https://spark.apache.org/docs/latest/running-on-yarn.html#spark-properties) · `spark.yarn.*` and the container request
- Docs: [Spark configuration: application and memory properties](https://spark.apache.org/docs/latest/configuration.html) · overhead, off-heap and `pyspark.memory` defaults
- Docs: [YARN yarn-default.xml](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-common/yarn-default.xml) · every `yarn.nodemanager.*` and `yarn.scheduler.*` setting
- Blog: [Spark Internals stories: Spark on YARN](https://vinodkc.github.io/sparklearning/cluster/spark_on_yarn.html) · container requests in context
- Docs: [PySpark dependency management](https://spark.apache.org/docs/latest/api/python/tutorial/python_packaging.html) · packaging the Python environment shipped to containers
:::

### Queues, schedulers and shared clusters

::: plain
A shared cluster is a shared kitchen. Without rules the first team in takes every burner. A **queue** is a reserved set of burners for a team, with permission to borrow idle ones from neighbours and a rule for who gives them back when someone shows up hungry.
:::

YARN divides a cluster into **queues** arranged as a tree. Teams submit to a leaf queue with `--queue` (or `spark.yarn.queue`). The two production schedulers differ in philosophy.

| | Capacity Scheduler | Fair Scheduler |
|---|---|---|
| Model | Each queue has a guaranteed **capacity** (percent of the cluster) and a **maximum-capacity** ceiling | Queues get a **weighted fair share** of whatever is running; shares recompute as load changes |
| Idle resources | A queue may borrow beyond its capacity up to the maximum | Any app can use spare capacity; fair share rebalances |
| Within a queue | FIFO by default, with per-user limits | Fair, FIFO or dominant-resource fairness per queue |
| Typical fit | Multi-tenant clusters with budgets per department | Mixed interactive and batch loads that should converge to equal shares |

Both support **preemption**: when a queue below its guarantee has pending demand, YARN asks over-capacity queues to give containers back and, after a grace period, kills them. From Spark's side a preempted executor is a lost executor. Its tasks are retried, but its shuffle files are lost unless the external shuffle service held them. Preemption kills are not counted as application failures in the same way as crashes, so a job in an over-committed queue can slow down badly without ever failing.

Three practical consequences follow for Spark jobs. First, the **AM itself needs a slot**: if a queue is full of running executors, a new application may sit in `ACCEPTED` state because YARN limits the share of a queue usable by AMs (`yarn.scheduler.capacity.maximum-am-resource-percent` in the Capacity Scheduler). Second, **dynamic allocation** is what makes sharing work, because a job that holds idle executors starves its neighbours; with it, executors are released after 60 s idle by default. Third, **user and queue limits** are the right tool to protect production batch work from ad-hoc notebooks: give notebooks their own queue with a low maximum and a `maxExecutors` ceiling.

> **Tip:** Name queues after workload class (batch, adhoc, streaming) rather than team where you can. Latency expectations differ by class, and the scheduler's knobs (preemption, user limits) map to classes.

> **Pitfall:** A streaming job in a busy queue is the worst case for preemption. Executors vanish, state must be recovered, and latency spikes. Give long-running applications a queue with guaranteed capacity and preemption disabled for it.

::: deeper
**Inside the scheduler.** The Capacity Scheduler walks the queue tree from the root, picking the most under-served queue (lowest used-to-capacity ratio), then the highest-priority application within it, then a node. Asynchronous scheduling (`yarn.scheduler.capacity.schedule-asynchronously.enable`) decouples allocation from node heartbeats and helps on large clusters.

**Resource calculators.** With the default calculator only memory counts. If a queue's workloads are CPU-bound (heavy UDFs) the cluster can be memory-full and CPU-idle or the reverse. The dominant-resource calculator schedules on whichever dimension is the bottleneck for each container.

**Moving off YARN.** Many organisations are moving Spark to Kubernetes to share infrastructure with other services and to get container images instead of shared Python environments. The trade is covered in the next group: you gain isolation and reproducibility and lose the built-in queue and shuffle-service machinery, which Kubernetes replaces with namespaces, quotas and batch schedulers.

> **Interview:** "A new Spark app sits in ACCEPTED for ten minutes on a busy cluster. Why?" Model answer: it is waiting for its first container, the ApplicationMaster, which needs headroom in its queue. Either the queue is at its maximum capacity, the AM-resource-percent limit is reached, or the requested AM size exceeds what a node can offer. Look at the queue in the RM UI, the pending reason and the user limit; remedies are a bigger queue maximum, dynamic allocation on the jobs holding resources, or preemption configuration.
:::

::: check
?? What is the difference between a queue's capacity and its maximum-capacity in the Capacity Scheduler?
Capacity is the guaranteed share; maximum-capacity is the ceiling it may borrow up to when others are idle.

?? Why does preemption hurt a Spark job even when it never fails?
Preempted executors are lost: running tasks are retried and shuffle or cached data on them may need recomputing, so the job slows down.

?? Why can a Spark app stay in ACCEPTED when other jobs are running fine?
Its ApplicationMaster cannot be placed because the queue's capacity or AM-resource limit is exhausted.
:::

::: resources
- Docs: [YARN Capacity Scheduler](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/CapacityScheduler.html) · queues, capacity, preemption
- Docs: [YARN Fair Scheduler](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/FairScheduler.html) · weights, policies
- Docs: [Spark job scheduling](https://spark.apache.org/docs/latest/job-scheduling.html) · scheduling across applications and dynamic allocation
- Docs: [Running on YARN](https://spark.apache.org/docs/latest/running-on-yarn.html) · queue, node label and attempt settings
- Blog: [Spark Internals stories: From spark-submit to running tasks](https://vinodkc.github.io/sparklearning/cluster/spark_submit.html) · where the queue fits in the path
:::

## Kubernetes

Kubernetes treats Spark as one more workload: a driver pod and a swarm of executor pods, built from container images and limited by pod specs and namespace quotas. There is no Spark-specific daemon on each node, no queue tree and no external shuffle service. Those gaps explain most of what is different about running Spark there, and the two topics below cover the process model first and then elasticity, cost and failure handling.

### Driver and executor pods, pod templates and operators

::: plain
On YARN the building manager hands out rooms. On Kubernetes you rent a bare shop unit from a general landlord who knows nothing about Spark. You send in a foreman (the driver pod) with a blueprint, and the foreman hires and fires workers (executor pods) by calling the landlord's front desk (the API server). Everything the workers need, tools and uniforms, must be in the container image you built.
:::

[[fig:k8sSpark]]

`spark-submit --master k8s://https://<api-server>` in cluster mode does not start Spark processes itself. It builds a **driver pod** specification and sends it to the Kubernetes API server; the scheduler places the pod, the kubelet pulls the image and starts `spark-submit` inside it in client mode, and from then the driver runs the application. The driver creates **executor pods** through the same API and watches them, using the driver pod as the owner reference so that deleting the driver garbage-collects every executor. The driver also creates a headless **Service** so executors can find it by a stable DNS name and register back, which is why client mode on Kubernetes requires the driver to be reachable from the cluster (`spark.driver.host`, a headless service you create, or running the driver as a pod).

```text
spark-submit --master k8s://https://k8s.internal:6443 --deploy-mode cluster \
  --conf spark.kubernetes.container.image=registry/spark-py:4.3.0 \
  --conf spark.kubernetes.namespace=data-jobs \
  --conf spark.kubernetes.authenticate.driver.serviceAccountName=spark \
  --conf spark.kubernetes.driver.podTemplateFile=driver.yaml \
  --conf spark.dynamicAllocation.enabled=true \
  --conf spark.dynamicAllocation.shuffleTracking.enabled=true \
  --conf spark.decommission.enabled=true \
  local:///opt/app/job.py
```

Differences from YARN, each of which causes a class of production questions:

- **Images are the deployment unit.** The image holds Spark, the Python or JVM dependencies and, with a `local://` URI, the application code. Images are built with `bin/docker-image-tool.sh` (the `-p` option adds the PySpark Dockerfile). A `file://` dependency is uploaded to the location named by `spark.kubernetes.file.upload.path`, which must be a shared filesystem or object store. Pinning tags and keeping images small matters because every executor pod pulls it.
- **RBAC.** The driver needs a service account allowed to create, list, watch and delete pods, services and config maps (and persistent volume claims if you use them) in its namespace. A missing role shows up as a 403 in the driver log, and the driver never gets executors.
- **Pod templates** (`spark.kubernetes.driver.podTemplateFile`, `spark.kubernetes.executor.podTemplateFile`) are plain pod YAML that Spark merges with what it generates. They are the only way to set things Spark has no setting for, such as tolerations, affinity, sidecars, init containers and security context. `spark.kubernetes.driver.podTemplateContainerName` and the executor equivalent say which container is Spark's.

```text
apiVersion: v1
kind: Pod
spec:
  tolerations:
    - key: spot
      operator: Exists
      effect: NoSchedule
  containers:
    - name: spark-kubernetes-executor
```

- **Resources.** The pod's memory request and limit are both the total described in the previous group (heap, overhead, off-heap, Python). CPU request defaults to `spark.executor.cores`; set `spark.kubernetes.executor.request.cores` to request less (fractions such as `500m` work) than the Spark task slots, and `spark.kubernetes.executor.limit.cores` if you want a hard CPU ceiling. For non-JVM jobs the default overhead factor is 0.4 rather than 0.1. When a pod exceeds its memory limit the kernel kills it and the pod status shows `OOMKilled` with exit code 137, the Kubernetes counterpart of the YARN message.
- **Scheduling and quotas** come from Kubernetes: namespace `ResourceQuota`, priority classes, and node selectors (`spark.kubernetes.node.selector.*`, with driver and executor variants). Executor creation is paced by `spark.kubernetes.allocation.batch.size` (currently 20 pods per round) and `spark.kubernetes.allocation.batch.delay` (1 s).
- **Cleanup.** Executor pods are deleted on termination (`spark.kubernetes.executor.deleteOnTermination`, true by default); the driver pod stays in `Completed` or `Error` state so you can read its logs, and has to be cleaned up by you or an operator.

**Operators.** `spark-submit` is a poor fit for GitOps, retries and schedules. An **operator** adds a custom resource, `SparkApplication`, and a controller that runs the submission, watches status, restarts failed applications by policy, and exposes metrics. Two exist: the **Kubeflow Spark Operator** (the long-standing one, with `ScheduledSparkApplication` and a mutating webhook for pod customisation) and the **Apache Spark Kubernetes Operator**, a subproject of Apache Spark itself. Either lets a pipeline be one YAML file applied by Argo CD or an orchestrator, which is the usual production shape.

> **Pitfall:** Pods stuck in `Pending` are silent. The driver waits for executors that the scheduler cannot place (quota, no matching node, autoscaler still starting a node). Check `kubectl describe pod` events first, and size your driver and executor requests against the largest node in the pool.

> **Tip:** When many applications start together, each driver may grab part of the cluster's capacity and none gets enough executors to finish. A batch-aware scheduler (Volcano or Apache YuniKorn, selected with `spark.kubernetes.scheduler.name`) provides gang scheduling and queues, covering what YARN's queues gave you.

::: deeper
**Internals.** The Kubernetes backend is `KubernetesClusterManager`, which builds a `KubernetesClusterSchedulerBackend`. Pod creation goes through `ExecutorPodsAllocator`, which compares the executors Spark wants against pods it knows about, requests missing ones in batches and recycles requests that never arrive. `ExecutorPodsLifecycleManager` consumes a watch plus a periodic poll (`spark.kubernetes.executor.apiPollingInterval`) and turns pod status into executor-lost events; `spark.kubernetes.executor.missingPodDetectDelta` guards against a pod that has not appeared in the watch yet. Pods are assembled from **feature steps** (`BasicDriverFeatureStep`, volume and credential steps) that each add a piece to the pod spec; `spark.kubernetes.driver.pod.featureSteps` lets you plug in your own.

**Failure modes.** `ImagePullBackOff` (bad tag or registry credentials), a driver that cannot reach the API server (network policy), executors that start but cannot reach the driver service (DNS, `spark.driver.host`), and OOMKilled with exit code 137 are the four you will meet. Spark counts executor failures against `spark.executor.maxNumFailures`, the same budget as on YARN.

**Why no shuffle service.** A per-node daemon would need a privileged DaemonSet and a coupling between Spark and the cluster. Instead Spark relies on shuffle tracking (next topic) or on a **remote shuffle service** such as Apache Celeborn, which stores shuffle data outside executors and so also helps with spot nodes. See [Shuffle](#shuffle) for the file layout that these replace.

**Spark Connect** on Kubernetes is usually a long-lived driver pod plus a Service; see [Spark Connect architecture](#connect). Its sessions share one driver, so executor sizing and dynamic allocation apply to all users together.

> **Interview:** "Why would you choose Kubernetes over YARN for Spark, and what do you give up?" Model answer: gain image-based reproducibility with no shared Python environment drift, one platform for Spark and other services, per-job isolation and autoscaling at the node level. Give up the external shuffle service and mature queue and preemption machinery, so you need shuffle tracking or Celeborn, quotas plus a batch scheduler, and discipline about image size and startup latency. Mention that startup is slower (image pulls, pod scheduling) and cost control moves to node pools and autoscaler settings.
:::

::: check
?? Which object creates executor pods on Kubernetes, and who owns them?
The driver creates them through the API server. They carry the driver pod as owner, so deleting the driver deletes them.

?? A PySpark pod is `OOMKilled` with exit code 137 even though the JVM heap is low. What would you change?
Raise memory overhead or set `spark.executor.pyspark.memory` so the pod limit covers Python workers, and reduce concurrency.

?? What can a pod template do that Spark configuration cannot?
Set tolerations, affinity, sidecars, init containers and security context, which Spark has no dedicated settings for.
:::

::: resources
- Docs: [Running on Kubernetes](https://spark.apache.org/docs/latest/running-on-kubernetes.html) · submission, RBAC, pod templates, volumes and every `spark.kubernetes.*` setting
- Repo: [Apache Spark Kubernetes Operator](https://github.com/apache/spark-kubernetes-operator) · the Spark subproject operator
- Repo: [Kubeflow Spark Operator](https://github.com/kubeflow/spark-operator) · `SparkApplication` and `ScheduledSparkApplication`
- Blog: [Spark Internals stories: Spark on Kubernetes](https://vinodkc.github.io/sparklearning/cluster/spark_on_kubernetes.html) · Vinod KC, driver and executor creation walkthrough
- Repo: [Spark kubernetes module source](https://github.com/apache/spark/tree/master/resource-managers/kubernetes/core/src/main/scala/org/apache/spark/scheduler/cluster/k8s) · `ExecutorPodsAllocator` and friends
- Docs: [Apache YuniKorn](https://yunikorn.apache.org/) · batch scheduler with gang scheduling
:::

### Elasticity, spot nodes and decommissioning

::: plain
Hiring temporary workers is cheap, but they may be called away at short notice. A good foreman does two things: before a worker leaves he takes the half-finished pallets off the worker's bench and puts them with someone who stays, and he keeps his own desk in the permanent office so the project does not end when a temp does.
:::

[[fig:deploy_spot]]

Elasticity has two halves: growing and shrinking the executor count, and surviving the loss of an executor you did not choose to lose. Both hinge on where **shuffle files** live. An executor that wrote map output holds the only copy; if it disappears, every reducer that needs that output hits a fetch failure and the map stage is recomputed. On YARN the NodeManager's shuffle service protects against this. On Kubernetes three mechanisms take its place.

**Shuffle tracking** (`spark.dynamicAllocation.shuffleTracking.enabled`, off by default) lets dynamic allocation work without a service. The driver tracks which executors hold shuffle data for jobs that may still be needed and refuses to remove them until the shuffle is garbage collected or `spark.dynamicAllocation.shuffleTracking.timeout` (default infinity) passes. It is simple and safe, with the cost that executors holding old shuffle data linger, so scale-down is slow for jobs with many shuffles.

**Decommissioning** (`spark.decommission.enabled`, off by default) turns a shutdown into a graceful sequence. When an executor is told to leave, by a node drain, spot reclaim notice or the driver itself scaling down under dynamic allocation, it stops accepting tasks and **migrates its blocks**: shuffle files (`spark.storage.decommission.shuffleBlocks.enabled`) and cached RDD blocks (`spark.storage.decommission.rddBlocks.enabled`) go to peer executors, or to **fallback storage** (`spark.storage.decommission.fallbackStorage.path`, an HDFS or S3-compatible path) when no peer has room. The driver learns the new locations and reducers fetch from there. The executor exits when migration is done or when the kill timeout passes. The trigger signal defaults to `PWR`, that is `SIGPWR` (`spark.executor.decommission.signal`), and `spark.executor.decommission.forceKillTimeout` and `killInterval` bound how long it may take.

**Remote shuffle services** such as Apache Celeborn move shuffle data to dedicated servers, so executors hold no shuffle state at all and can be removed any time. This is the strongest option for heavy shuffle workloads on spot, at the price of running another service.

**PVC reuse.** If executors write shuffle and spill data to **persistent volume claims** instead of ephemeral disk (a volume named `spark-local-dir-*` with `claimName=OnDemand`), the claim can outlive the pod. With `spark.kubernetes.driver.ownPersistentVolumeClaim=true` and `spark.kubernetes.driver.reusePersistentVolumeClaim=true` (the docs list both as true) the driver owns the claims and hands an existing one to a replacement executor, which can reuse the shuffle files on it. The driver also counts claims when allocating executors, so it does not outgrow the volume budget.

Putting it together for **spot or preemptible nodes**: run the driver on an on-demand node pool (it is a single point of failure and holds metadata that nothing replicates), use node selectors for executors (`spark.kubernetes.executor.node.selector.*`) or a pod template with tolerations for the spot pool, enable decommissioning with a fallback path, give the cloud a long enough termination grace (`spark.kubernetes.executor.terminationGracePeriodSeconds`, 30 s by default, is often too short for large shuffle data) and keep stages restartable so the worst case is a recompute rather than a failure. On Google Cloud the managed equivalent of this stack is GKE with Spot VMs, or Dataproc secondary workers.

> **Pitfall:** Spot nodes get a notice of seconds to minutes, not hours. Decommissioning migrates only what fits in that window. A job with hundreds of gigabytes of shuffle on one executor will still lose data, so keep executors small enough to drain quickly or use fallback storage or Celeborn.

> **Tip:** Label pods being decommissioned (`spark.kubernetes.executor.decommissionLabel`) so a PodDisruptionBudget or deletion-cost rule can protect busy executors during a node drain.

::: deeper
**Mechanics.** The driver sends `DecommissionExecutor` to the scheduler backend, which marks the executor so no new tasks go to it. On the executor, `CoarseGrainedExecutorBackend` starts `BlockManagerDecommissioner`, which runs `ShuffleMigrationRunnable` threads (`spark.storage.decommission.shuffleBlocks.maxThreads`) and an RDD block migrator, with retries limited by `maxReplicationFailuresPerBlock`. Peers are picked by `BlockManagerMasterEndpoint`; with none available the fallback storage is used. Design work for this is tracked in SPARK-20624 (node shutdown handling).

**What still goes wrong.** Tasks running at the moment of the signal are rescheduled elsewhere, so decommission does not give exactly-once task execution. A migration report that reaches the driver before the map output it relocates is registered is buffered and replayed (`spark.storage.decommission.shuffleBlocks.bufferRacingMigrations`, an internal setting added in 4.3.0 and true by default); without it such a report is dropped and the output keeps pointing at the departing executor. If the kill arrives before migration ends the stage recomputes and the UI shows `FetchFailed` and a resubmitted stage, the signature of a spot node lost without enough grace.

**Sizing and scale-up.** Dynamic allocation asks for executors exponentially: one, then two, four, eight and so on at each `sustainedSchedulerBacklogTimeout`, capped by `maxExecutors` and `executorAllocationRatio`. On Kubernetes pod creation then adds latency (image pull, node scale-up), so very short stages never benefit from scale-up. Long-running jobs with a stable load do better with a fixed pool of on-demand executors plus a dynamic spot range.

**Executor rolling.** Spark can replace long-lived executors periodically with `spark.kubernetes.executor.rollInterval` and `rollPolicy` (values include `OUTLIER`, `TOTAL_GC_TIME` and `FAILED_TASKS`), which helps streaming applications that leak memory slowly; it relies on decommissioning to hand over blocks.

> **Interview:** "How do you run a big shuffle-heavy Spark job on spot nodes on Kubernetes?" Model answer: keep the driver on on-demand; put executors on a spot pool through a template; enable dynamic allocation with shuffle tracking or, better for heavy shuffles, use a remote shuffle service; enable decommissioning with block migration and fallback storage and a termination grace long enough to move the data; keep executors modest so migration finishes in the notice window; and confirm in the UI that executor losses show as decommissioned, not as failures with fetch-failed retries. Add that AQE and checkpointing reduce the cost of a recompute when it happens.
:::

::: check
?? Why does dynamic allocation on Kubernetes need shuffle tracking or a remote shuffle service?
There is no external shuffle service by default, so removing an executor would lose the shuffle files only it holds.

?? What happens to an executor's blocks when decommissioning is enabled and its node is reclaimed?
It stops taking tasks and migrates shuffle and cached blocks to peers or fallback storage, tells the driver the new locations and exits.

?? Why should the driver not run on a spot node?
It holds the job's metadata and scheduler state, which is not replicated, so losing it fails the whole application.
:::

::: resources
- Docs: [Running on Kubernetes: dynamic allocation and local storage](https://spark.apache.org/docs/latest/running-on-kubernetes.html#local-storage) · PVC and volume settings
- Docs: [Spark configuration: decommissioning](https://spark.apache.org/docs/latest/configuration.html) · `spark.decommission.*` and `spark.storage.decommission.*`
- Docs: [Job scheduling: dynamic resource allocation](https://spark.apache.org/docs/latest/job-scheduling.html#dynamic-resource-allocation) · shuffle tracking and graceful decommission
- Repo: [Apache Celeborn](https://github.com/apache/celeborn) · remote shuffle service
- Article: [SPARK-20624: better handling for node shutdown](https://issues.apache.org/jira/browse/SPARK-20624) · the design umbrella for graceful decommissioning
- Docs: [Pod termination in Kubernetes](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#pod-termination) · grace periods and signals
:::

## Managed platforms and cost

Running YARN or Kubernetes yourself gives control and the lowest unit price, but it also means owning upgrades, autoscaling, security and on-call. Managed platforms sell that work back. The last topic compares them by what they add on top of open-source Spark, and then lists the cost levers that apply regardless of platform.

### Managed platforms and cost levers

::: plain
Cooking at home, in a catering kitchen or at a restaurant uses the same recipes. What differs is who owns the oven, who cleans up and how you are billed: for the equipment, for the hour or for the plate. Managed Spark is the same choice: you give up some control over the oven in return for not maintaining it.
:::

All managed offerings run the same Spark API, so your code ports, but three things differ: the engine (some replace parts of Spark's execution), the control plane (catalog, governance, scheduling) and the billing model. Names and feature sets change quickly, so treat the table as orientation and check each vendor's current documentation.

| Platform | What it adds on top of Spark |
|---|---|
| Databricks | Photon (a native vectorised engine that accelerates SQL and DataFrame work), Unity Catalog for governance, serverless compute, Lakeflow Declarative Pipelines for managed pipelines, Delta Lake as the default table format |
| Google Dataproc and Dataproc Serverless | Managed clusters (including secondary preemptible workers) and serverless batches on Google Cloud, integrated with Cloud Storage and BigQuery |
| Amazon EMR, EMR Serverless, AWS Glue | Managed clusters on EC2 or Kubernetes, serverless jobs, and Glue's catalog and crawlers; the AWS EMR best-practices guide is the reference on sizing and storage layout |
| Azure Synapse and Microsoft Fabric | Spark pools integrated with Microsoft's analytics stack |

Two modes recur. **Cluster-based** platforms start a cluster you can size and tune (instance types, executor settings, init scripts) and bill by node time. **Serverless** platforms start executors on demand per job or per query and bill by use, usually with fewer tuning options and sometimes a restricted Spark UI or a limited set of configurable properties. Serverless wins for spiky, short or unpredictable jobs; a tuned cluster usually wins for large steady workloads.

**Cost levers** that matter on any platform, ordered roughly by how often they pay off:

- **Job clusters instead of always-on clusters.** A cluster that starts for one scheduled job and terminates costs a fraction of an all-purpose cluster that idles between notebook sessions. Auto-termination after idle minutes is the minimum.
- **Right-sizing.** Compare allocated to used memory and CPU in the Spark UI and platform metrics. Over-provisioned memory is the most common waste; see the sizing arithmetic earlier in this section.
- **Autoscaling with a ceiling.** Dynamic allocation or platform autoscaling, with minimum and maximum executors that reflect the job's real range. Unbounded scaling converts a skewed stage into a large bill.
- **Spot or preemptible capacity** for executors, with decommissioning and the driver on on-demand nodes.
- **Storage layout.** Compact small files, partition sensibly and use columnar formats with statistics; I/O savings usually beat any cluster tweak (see [Data sources and I/O](#io) and the lakehouse formats in the [Data Engineering course](index.html#lakehouse)).
- **Tags and attribution.** Tag clusters and jobs by team and pipeline so spend has an owner.
- **Engine features.** Adaptive query execution ([AQE](#aqe)), broadcast joins and filtering early cut work on every platform.

> **Pitfall:** Autoscaling does not remove the cost of a bad query. A cross join or a skewed shuffle just buys more executors for longer. Fix the plan first.

> **Tip:** Compare platforms on cost per successful run of your real job, including startup time and retries, not on the price per node hour.

::: deeper
**Engine differences.** Photon replaces parts of Spark's physical execution with a C++ vectorised engine behind the same query interface, so plan operators and metrics differ from open-source Spark (see [Tungsten and whole-stage code generation](#tungsten) for the open-source equivalent). Open-source Spark has its own native-execution efforts; check the release notes of your version for what is in the box.

**Serverless trade-offs.** Cold start is often seconds to a minute, executor size and count are chosen by the platform, and some low-level properties (for example custom JVM options or direct access to the executor filesystem) are unavailable. Debugging relies on the platform's query profile instead of the full Spark UI. Verify that the features your job uses, such as custom JARs or Python libraries, are supported.

**Lock-in is mostly at the edges.** Spark code, Delta or Iceberg tables and open catalogs port easily; proprietary governance, workflow definitions and runtime-specific features do not. Keep table formats open and orchestration outside the platform (see [orchestration](index.html#design) in the Data Engineering course) to keep the exit cheap.

**Reasoning about run versus buy.** Self-managed is cheapest per core-hour but carries staff cost and slower upgrades; managed clusters reduce operations but still need tuning; serverless removes cluster work but costs more per unit of compute at steady high load.

> **Interview:** "Your Spark bill doubled. How do you find out why and bring it down?" Model answer: attribute cost with tags to the pipelines responsible; for the top few, compare cluster size to utilisation, check autoscaling bounds, idle time and retries; look at the Spark UI for skew, spill and small files; move scheduled work to job clusters with spot executors; fix the data layout; only then consider instance type changes. Report cost per run before and after.
:::

::: check
?? Why is a job cluster cheaper than an all-purpose cluster for scheduled work?
It exists only while the job runs, so no idle time is billed.

?? What is the main trade-off of serverless Spark?
Less control over executors and tuning visibility in exchange for no cluster management and per-use billing.

?? Name three levers to cut the cost of a nightly batch job without changing its code.
Run on a job cluster with auto-termination, right-size memory and cores from observed usage, and use spot executors with decommissioning; a maximum executor cap and tags also help.
:::

::: resources
- Docs: [Amazon EMR best practices](https://aws.github.io/aws-emr-best-practices/) · AWS guidance on sizing, storage and cost for Spark
- Docs: [Google Dataproc documentation](https://cloud.google.com/dataproc/docs) · clusters, secondary workers and serverless batches
- Paper: [Photon paper (SIGMOD 2022)](https://people.eecs.berkeley.edu/~matei/papers/2022/sigmod_photon.pdf) · the native vectorised engine
- Docs: [Spark cloud integration](https://spark.apache.org/docs/latest/cloud-integration.html) · object-store committers and settings
- Docs: [Spark monitoring and instrumentation](https://spark.apache.org/docs/latest/monitoring.html) · the metrics you need for right-sizing
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Cluster manager role | Starts processes, enforces memory, tells Spark when executors die; Spark code is unchanged |
| YARN roles | ResourceManager schedules, NodeManager runs and polices containers, ApplicationMaster negotiates per application |
| Cluster vs client mode | Cluster: driver inside the AM or driver pod. Client: driver on the submitting machine |
| Container request | `executor.memory` + overhead (max of 10 percent or 384 MiB) + off-heap + `pyspark.memory` |
| YARN limits | `yarn.nodemanager.resource.memory-mb` per node, `yarn.scheduler.maximum-allocation-mb` per container |
| YARN memory kill | Non-heap memory passed the container limit; fix overhead, `pyspark.memory` or cores |
| Capacity vs Fair | Guaranteed shares with a ceiling vs weighted shares that rebalance; both can preempt |
| YARN shuffle | Auxiliary service in every NodeManager makes dynamic allocation safe |
| Kubernetes flow | `spark-submit` creates the driver pod, the driver creates executor pods and owns them |
| Pod template | The only way to set tolerations, affinity, sidecars and security context |
| K8s memory kill | `OOMKilled`, exit code 137; same causes as YARN, limit is the pod limit |
| Shuffle without a service | Shuffle tracking, decommissioning with fallback storage, or Celeborn |
| Spot pattern | Driver on-demand, executors on spot, decommissioning on, restartable stages |
| PVC reuse | Driver-owned claims with `OnDemand` volumes let replacement executors reuse shuffle files |
| Operators | `SparkApplication` resources managed by the Kubeflow or Apache Spark Kubernetes Operator |
| Batch scheduling on K8s | Volcano or YuniKorn for gang scheduling and queues |
| Serverless | No cluster tuning, pay per use, less control |
| Cost levers | Job clusters, right-sizing, bounded autoscaling, spot, file layout, tags |

### Practice

::: try
**1. Container arithmetic.** Nodes offer 60 GB to YARN. A PySpark job uses `--executor-memory 12g`, default overhead and `spark.executor.pyspark.memory=2g`. How much does each executor request, and how many fit per node?
:::
?? Answer to 1
Overhead is max(10 percent of 12 GB = 1.2 GB, 384 MiB) = 1.2 GB. The request is 12 + 1.2 + 2 = 15.2 GB (before rounding up to the scheduler increment). Three fit per node (45.6 GB) with about 14 GB unused; a 14g heap would give 14 + 1.4 + 2 = 17.4 GB, again three per node, so the extra heap is nearly free.

::: try
**2. Diagnose a kill.** A job reads Parquet and runs a pandas UDF. Executors die with `Container killed by YARN for exceeding memory limits`. The Executors tab shows heap usage at 40 percent. List your investigation and fixes.
:::
?? A solution to 2
The heap is not the cause, so the non-heap budget is. Set an explicit `spark.executor.pyspark.memory`, raise `spark.executor.memoryOverhead`, reduce `spark.sql.execution.arrow.maxRecordsPerBatch`, and lower `spark.executor.cores` if concurrent Python workers drive the peak. Check peak direct and mapped memory in the executor metrics to confirm, then recheck packing on nodes.

::: try
**3. Design for spot.** Design a Kubernetes deployment for a nightly 2 TB shuffle-heavy job that must cost half of its on-demand price and still finish. State node pools, Spark settings and failure expectations.
:::
?? A solution to 3
Driver on an on-demand pool; executors on a spot pool via a pod template with tolerations and `spark.kubernetes.executor.node.selector.*`. Enable dynamic allocation with `shuffleTracking.enabled`, `spark.decommission.enabled`, block migration and a `fallbackStorage.path` on object storage, a longer `terminationGracePeriodSeconds`, a `maxExecutors` cap, and optionally Celeborn for the shuffle. Expect some recompute after reclaims; confirm that stage retries are bounded and that cost per run is measured.

::: try
**4. Production task.** A new application stays in ACCEPTED on a shared YARN cluster, and a driver on Kubernetes shows executors never starting. For each platform, name three checks in order.
:::
?? Answer to 4
YARN: the queue's used versus maximum capacity and AM-resource limit in the ResourceManager UI; whether the AM or executor request exceeds `yarn.scheduler.maximum-allocation-mb`; user limits and node labels. Kubernetes: `kubectl describe pod` events for Pending reasons (quota, node selector or toleration mismatch, autoscaler); the driver log for 403 errors, meaning missing RBAC for the service account; the image tag and pull secrets.

### What comes next

The next section, [Spark Core engine internals: class by class](#core), goes under the cluster manager: it follows the code path through `SparkContext`, the scheduler backends you met here, `DAGScheduler`, `TaskSchedulerImpl` and the `BlockManager`, class by class.
