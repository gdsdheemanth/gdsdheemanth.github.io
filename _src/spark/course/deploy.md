This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The same Spark, different landlords

::: plain
Spark's driver and executors behave the same everywhere. What changes between platforms is who starts the processes, how memory is enforced, where shuffle files live, and how the cluster scales.
:::



### YARN

On Hadoop clusters and Amazon EMR on EC2, **YARN** manages resources:

- The **ResourceManager** owns the cluster's memory and cores and allocates **containers**.
- A **NodeManager** on each machine starts containers and kills any that exceed their memory.
- Every Spark application gets an **ApplicationMaster** container that requests executor containers. In cluster mode the driver runs inside it.

```text
spark-submit --master yarn --deploy-mode cluster \
  --queue analytics --num-executors 30 --executor-cores 5 --executor-memory 16g \
  --conf spark.executor.memoryOverhead=3g job.py
```

Each executor container must fit within `yarn.scheduler.maximum-allocation-mb` and on a node's `yarn.nodemanager.resource.memory-mb`. **Queues** (capacity or fair scheduler) share the cluster between teams with guaranteed and maximum capacities. The **external shuffle service** runs inside each NodeManager, so dynamic allocation can remove executors safely. The famous error `Container killed by YARN for exceeding memory limits` means non-heap memory (overhead, Python, off-heap) outgrew its budget.

### Kubernetes

[[fig:k8sSpark]]

On Kubernetes, `spark-submit --master k8s://https://api-server` creates a **driver pod**, and the driver creates **executor pods** directly through the Kubernetes API:

```text
spark-submit --master k8s://https://k8s.internal:6443 --deploy-mode cluster \
  --conf spark.kubernetes.container.image=registry/spark-py:4.3.0 \
  --conf spark.kubernetes.namespace=data-jobs \
  --conf spark.kubernetes.driver.podTemplateFile=driver.yaml \
  --conf spark.dynamicAllocation.enabled=true \
  --conf spark.dynamicAllocation.shuffleTracking.enabled=true \
  --conf spark.decommission.enabled=true \
  local:///opt/app/job.py
```

Things that differ from YARN:

- **Images** carry Spark, Python and your dependencies; you build and version them.
- **Pod templates** add volumes, sidecars, node selectors and tolerations.
- There is **no external shuffle service** by default, so dynamic allocation relies on **shuffle tracking** or a remote shuffle service such as Apache Celeborn.
- Pods that exceed their memory limit are `OOMKilled` (exit code 137).
- **Operators** let you manage jobs declaratively as Kubernetes resources: the Kubeflow Spark Operator and the newer Apache Spark Kubernetes Operator (`SparkApplication` objects), which also handle restarts and scheduling.

**Spot or preemptible nodes** cut cost dramatically for executors. Keep the driver on on-demand nodes, enable decommissioning so executors migrate shuffle and cached blocks when a node is reclaimed, and design stages to be restartable.

### Managed platforms

| Platform | What it adds |
|---|---|
| Databricks | Photon native engine, Unity Catalog governance, serverless compute, Lakeflow (Declarative Pipelines), Delta Lake |
| Amazon EMR / EMR Serverless / AWS Glue | Managed clusters on EC2 or EKS; serverless Spark jobs; Glue adds a catalog and crawlers |
| Google Dataproc / Dataproc Serverless | Managed clusters and serverless batches on Google Cloud |
| Azure Synapse / Microsoft Fabric | Managed Spark pools integrated with Microsoft's data stack |

Serverless options trade control (no tuning of executors, sometimes no Spark UI access in the usual form) for no cluster management and per-job billing.

### Cost levers

- **Job clusters** that start for one job and stop afterwards are much cheaper than always-on interactive clusters.
- **Autoscaling** (dynamic allocation or platform autoscaling) with a sensible maximum.
- **Spot instances** for executors, with decommissioning.
- **Right-sizing**: check executor CPU and memory utilization; over-provisioned memory is the most common waste.
- **Storage and I/O**: good file layout and compaction often save more than any cluster change.
- **Tags** per team and pipeline so cost can be attributed and owned.

### Check yourself

::: check
?? What runs inside the YARN ApplicationMaster in cluster mode?
The Spark driver, which then requests executor containers from the ResourceManager.

?? Why does dynamic allocation on Kubernetes need shuffle tracking or a remote shuffle service?
There is no external shuffle service by default, so removing an executor would lose its shuffle files.

?? How would you run Spark cheaply on spot instances?
Run executors on spot with graceful decommissioning (block migration), keep the driver on on-demand capacity, enable dynamic allocation and keep stages restartable.

?? A job runs fine on YARN but pods are OOMKilled on Kubernetes with the same settings. What would you check?
Pod memory limits versus heap plus overhead plus Python memory, the overhead factor, and whether the image's Python or native libraries use more memory; raise `memoryOverhead` or set `pyspark.memory`.

?? What is the main trade-off of serverless Spark?
Less control and tuning visibility in exchange for no cluster management and per-job billing.
:::

## YARN

The essentials of this area, one topic at a time.

### ResourceManager, NodeManager, ApplicationMaster

The ResourceManager allocates containers, NodeManagers run them, and each Spark application has an ApplicationMaster that requests executors (and hosts the driver in cluster mode).

### Container sizing and `yarn.nodemanager.resource.*`

YARN caps memory and vcores per node; executor heap plus overhead must fit within a container, and containers must fit on nodes.

### Queues and capacity/fair schedulers

Queues share cluster capacity between teams with guaranteed and maximum shares.

### `Container killed by YARN for exceeding memory limits`: cause and fix

Non-heap memory (overhead, Python, off-heap) exceeded the container limit. Raise `spark.executor.memoryOverhead` or set `spark.executor.pyspark.memory`.

## Kubernetes

The essentials of this area, one topic at a time.

### Driver and executor pods, pod templates, service accounts

`spark-submit` with a `k8s://` master creates a driver pod that creates executor pods. Pod templates customize volumes, tolerations and sidecars.

### Spark Operator (Kubeflow) and Apache Spark Kubernetes Operator

Operators let you declare SparkApplication resources and manage their lifecycle with Kubernetes tooling.

### Dynamic allocation with shuffle tracking, decommissioning, PVC reuse

Without an external shuffle service, shuffle tracking and decommissioning make autoscaling safe; persistent volume claims can be reused across executor restarts.

### Spot/preemptible nodes and node selectors

Run executors on cheaper spot nodes and the driver on on-demand nodes, with decommissioning to soften interruptions.

### Executor pod sizing settings

Pod memory is `spark.executor.memory` plus overhead; the overhead factor (`spark.executor.memoryOverheadFactor`, 3.3+) is 0.1 by default, and Kubernetes uses 0.4 for non-JVM (PySpark, R) applications. `spark.kubernetes.executor.request.cores` sets the pod's CPU request independently of `spark.executor.cores`, for example to request fractional CPUs. Images are built with `bin/docker-image-tool.sh`.

## Managed platforms

The essentials of this area, one topic at a time.

### Databricks: Photon, Unity Catalog, serverless, Lakeflow (Declarative Pipelines)

A managed Spark platform with a native engine, governance catalog and managed pipelines.

### Amazon EMR, EMR Serverless, AWS Glue

EMR runs Spark on managed EC2 or EKS clusters; EMR Serverless and Glue remove cluster management.

### Google Dataproc and Dataproc Serverless

Managed Spark on Google Cloud, with a serverless option for batch jobs.

### Azure Synapse, Microsoft Fabric

Microsoft's managed Spark offerings.

### Cost levers: autoscaling, spot, right-sizing, job vs all-purpose clusters

Use ephemeral job clusters for scheduled work, autoscaling within limits, spot for executors, and right-sized instance types.
