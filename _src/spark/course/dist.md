This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Why distribute at all

::: plain
A single modern server can process a lot of data, but it has hard limits: memory, local disk, network card and the number of cores. When a dataset or a workload outgrows one machine there are two options. **Vertical scaling** buys a bigger machine; it is simple, but cost rises steeply and there is always a largest machine. **Horizontal scaling** splits the data across many ordinary machines and processes the pieces in parallel. That is the model Spark, Kafka, HDFS and object stores all follow.
:::

Horizontal scaling is not free. You now have to decide **how to split the data**, **how to move data between machines** when a computation needs it (the network is far slower than memory), and **what to do when one of many machines fails**, which at scale happens every day.

### From MapReduce to Spark

Google's MapReduce (2004) gave the first widely used answer. A job has three phases:

1. **Map**: each machine reads its local slice of input and emits key-value pairs.
2. **Shuffle**: pairs are grouped by key and sent across the network so all values for a key arrive at one machine.
3. **Reduce**: each machine aggregates the values for its keys.

Hadoop's MapReduce wrote the output of every job to HDFS, replicated three times. A pipeline of ten steps meant ten full round trips to disk, which made iterative algorithms (machine learning, graph processing) and interactive queries very slow.

Spark (the 2012 RDD paper) changed two things. It plans a whole **directed acyclic graph** of steps at once, so consecutive steps that do not need a shuffle run together in memory. And it recovers from failures by **recomputing** lost pieces from their recorded lineage instead of writing everything to replicated storage. The shuffle still exists and is still the expensive part, which is why so much of this guide is about avoiding or optimising it.

### Partitioning: how data is split

Every distributed system has to decide which machine holds which record.

- **Hash partitioning** sends a record to partition `hash(key) % n`. Keys spread evenly (if the hash is good and no key dominates), and all records with the same key land together, which is exactly what joins and aggregations need. There is no ordering between partitions.
- **Range partitioning** assigns contiguous key ranges to partitions, for example A-F, G-M. It keeps data sorted across partitions, which helps global sorts and range scans, but popular ranges become hot.
- **Round robin** deals records out in turn. It is perfectly even but gives no key affinity, so it is used to rebalance, not to group.

[[fig:partitioning]]

The modulo in hash partitioning has a consequence interviewers like to probe: if `n` changes, almost every key maps to a different partition. **Consistent hashing** places both keys and nodes on a ring so that adding a node moves only about `1/n` of the keys. Kafka uses plain modulo hashing of the key, which is why adding partitions to a topic breaks the mapping of existing keys.

### Skew: the problem more machines cannot fix

If one key holds 40% of all rows, the partition that owns it must process 40% of the data no matter how many machines you add. That single slow task, a **straggler**, decides when the whole stage finishes. Skew is the most common performance problem in real Spark jobs, and the fixes all change how that key is distributed (salting, splitting hot keys) or avoid moving it at all (broadcast joins). Speculative execution, which launches a backup copy of slow tasks, helps when a *machine* is slow, not when the *data* is uneven, because the backup copy gets the same huge partition.

### Failure and delivery guarantees

Machines crash, networks drop packets and processes pause for garbage collection. Systems handle this either by **replication** (keep several copies, as HDFS and Kafka do) or **recomputation** (re-derive lost data from inputs, as Spark does for intermediate data). Retries are the basic tool, and retries are only safe if the work is **idempotent** (doing it twice has the same effect as once) and **deterministic** (the same input gives the same output).

That leads to the three delivery guarantees you will discuss in every streaming interview:

| Guarantee | Can lose data? | Can duplicate? | Typical mechanism |
|---|---|---|---|
| At-most-once | Yes | No | Commit before processing, never retry |
| At-least-once | No | Yes | Retry until acknowledged |
| Exactly-once (effectively once) | No | No | At-least-once delivery plus idempotent or transactional writes |

> **Interview:** "Exactly-once" in practice almost always means *effectively* once: records may be delivered or processed more than once internally, but the visible result reflects each record once because the final write is idempotent or transactional.

### Storage: file systems and object stores

HDFS splits files into large blocks (128 MB by default) replicated three times, and schedulers place tasks on nodes that hold the data (**data locality**). Cloud object stores (S3, GCS, ADLS) are cheaper and practically unlimited, but behave differently: there are no real directories, a rename is a copy plus a delete, listing millions of objects is slow, and requests are rate limited per prefix. S3 has been strongly consistent since December 2020. These properties explain why Spark needs special output committers for S3 and why table formats such as Delta Lake and Iceberg track files in metadata instead of listing directories.

**Columnar** formats (Parquet, ORC) store each column together. An analytics query that reads 5 of 200 columns reads roughly 5/200 of the data, compresses far better because similar values sit together, and can skip whole blocks using stored min/max statistics. Row formats (Avro, CSV, JSON) are better for writing whole records and for messaging.

### Batch, micro-batch and streaming

- **Batch** processes a bounded dataset, for example yesterday's events.
- **Micro-batch** treats a stream as a sequence of small batches, every few seconds or minutes. This is Spark Structured Streaming's default and gives high throughput with second-level latency.
- **Record-at-a-time** streaming processes each event on arrival (Flink, Kafka Streams, Spark's Real-Time Mode) for millisecond-level latency.

### Sizing on the back of an envelope

Interviewers want to see the method. A worked example: 50,000 events per second at about 1 KB each is 50 MB/s, or about 4.3 TB per day. With columnar compression of roughly 5-10× that is under 1 TB per day on disk, about 300 TB per year. Spark can comfortably scan on the order of 100-200 MB per second per core from Parquet for simple work, so scanning one day (4.3 TB raw) in about 10 minutes needs roughly 4.3 TB / 600 s / 150 MB/s ≈ 50 cores, before accounting for shuffles. Always state your assumptions and round generously.

### Probabilistic data structures

When exact answers are too expensive, small sketches give bounded-error answers:

- **Bloom filter**: answers "definitely not in the set" or "possibly in the set". Spark uses them for runtime join filtering, and Parquet can store them to skip row groups.
- **HyperLogLog**: estimates distinct counts in kilobytes of memory. `approx_count_distinct` and the HLL sketch functions use it.
- **Count-Min sketch**: estimates how often each item occurs.
- **KLL / t-digest**: estimate percentiles. `percentile_approx` uses a related approach.

### Check yourself

::: check
?? Why did Spark outperform Hadoop MapReduce for multi-step jobs?
MapReduce wrote every job's output to replicated HDFS, so multi-step pipelines paid full disk round trips. Spark plans the whole DAG, pipelines narrow steps in memory, and recovers from failures by recomputing from lineage rather than persisting everything.

?? A hash-partitioned dataset goes from 100 to 120 partitions. What happens to key placement, and how does consistent hashing differ?
With modulo hashing nearly every key moves to a different partition. Consistent hashing would move only about 1/n of the keys when adding capacity.

?? Why does adding machines not fix a skewed join?
All rows for the hot key still go to one partition processed by one task; more machines only add idle capacity. You must redistribute the key (salting, splitting) or avoid the shuffle (broadcast).

?? What does "exactly-once" usually mean in practice?
Effectively-once: delivery or processing can repeat, but idempotent or transactional writes make the visible result reflect each record exactly once.

?? Why are object stores awkward for classic Hadoop-style output commits?
They have no atomic directory rename, so rename-based commit is a slow copy and delete; listing is slow and requests are throttled. Special committers and table formats avoid these operations.

?? Estimate storage for 20,000 events per second at 500 bytes for one year, with 5× compression.
20,000 × 500 B = 10 MB/s ≈ 864 GB/day raw ≈ 315 TB/year raw ≈ 63 TB/year compressed (before replication).
:::

## Big data foundations

The essentials of this area, one topic at a time.

### Vertical vs horizontal scaling; why a single machine stops being enough

Vertical scaling buys a bigger machine and hits a cost and hardware ceiling. Horizontal scaling adds commodity machines and splits the data, which is unlimited in principle but brings network costs and partial failures.

### MapReduce model: map, shuffle/sort, reduce; why disk between stages was slow

Map transforms records into key-value pairs, the shuffle groups pairs by key across machines, and reduce aggregates each group. Hadoop wrote results to HDFS between every job, so iterative and multi-step workloads spent most of their time on disk I/O. Spark keeps intermediate data in memory and plans a whole DAG at once.

### HDFS: blocks, replication, NameNode/DataNode, data locality

HDFS splits files into large blocks (128 MB by default) replicated three times across DataNodes; the NameNode holds the metadata. Schedulers try to run tasks on nodes that already hold the block, which is data locality.

### Object stores (S3, GCS, ADLS): no rename, listing cost, eventual vs strong consistency

Object stores are cheap and durable but are not file systems: a rename is a copy plus delete, listing large prefixes is slow, and requests are rate-limited. S3 has been strongly consistent since December 2020. These properties drive the need for special output committers and table formats.

### Row vs columnar storage and why analytics prefers columnar

Row formats store whole records together, good for point lookups and writes. Columnar formats store each column together, so a query reads only the columns it needs, compresses far better and enables vectorized processing.

### Batch vs micro-batch vs true streaming

Batch processes a bounded dataset at once. Micro-batch processes small bounded chunks of a stream repeatedly (Spark's default). Record-at-a-time streaming (Flink, Kafka Streams, Spark Real-Time Mode) processes each event as it arrives for lower latency.

## Distributed systems concepts used in interviews

The essentials of this area, one topic at a time.

### Partitioning (hash, range, round robin) and partition keys

Hash partitioning sends a key to `hash(key) % n`, giving even spread but no ordering. Range partitioning keeps sorted ranges together, useful for ordering and range scans but prone to hot ranges. Round robin spreads rows evenly with no key affinity.

### Replication vs recomputation as fault-tolerance strategies

Kafka and HDFS replicate data so a copy survives a failure. Spark mostly recomputes lost partitions from lineage, which is cheaper for intermediate data but can be slow if the lineage is long.

### Stragglers, tail latency and speculative execution

A stage finishes only when its slowest task finishes. Stragglers come from bad nodes or skewed data; speculative execution launches a duplicate copy of slow tasks and takes whichever finishes first, which helps bad nodes but not skew.

### Data skew and hot keys as a distributed-systems problem

When one key holds a large share of the rows, the partition that owns it becomes a bottleneck no matter how many machines you add. Fixes change the key distribution (salting, splitting hot keys) or avoid the shuffle (broadcast).

### Delivery semantics: at-most-once, at-least-once, exactly-once

At-most-once may lose data but never duplicates. At-least-once never loses data but may duplicate on retry. Exactly-once means each record affects the result once, usually built from at-least-once delivery plus idempotent or transactional writes.

### Idempotency, determinism and why they enable safe retries

An idempotent operation gives the same result if applied twice; a deterministic computation gives the same output for the same input. Together they make blind retries safe, which is what distributed systems rely on.

### CAP and PACELC at the level needed for data-platform design

CAP says that during a network partition you choose consistency or availability. PACELC adds that even without partitions you trade latency against consistency. Use them to justify choices like Kafka's acks settings or eventually consistent serving stores.

### Back-of-envelope sizing: rows, bytes, throughput, cluster size

Estimate events per second times bytes per event to get throughput, multiply by retention for storage, and divide by realistic per-core or per-partition throughput for cluster or partition counts. Interviewers care more about the method than exact numbers.

### Consistent hashing and why hash partitioning reshuffles everything when the count changes

With `hash(key) % n`, changing n remaps almost every key. Consistent hashing places nodes and keys on a ring so adding a node moves only about 1/n of the keys. Kafka uses plain modulo hashing, which is why adding partitions breaks key-to-partition mapping.

### Probabilistic data structures: Bloom filter, HyperLogLog, Count-Min sketch, quantile sketches (KLL, t-digest)

Bloom filters answer 'definitely not present' or 'maybe present' in little memory (used for join pruning and Parquet skipping). HyperLogLog estimates distinct counts, Count-Min estimates frequencies, and KLL or t-digest estimate percentiles, all with bounded error and tiny memory.
