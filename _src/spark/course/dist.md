This section is the foundation for everything else in the course. It is written for a data engineer who already knows SQL and some Python and who is preparing for senior interviews. It assumes you have finished [the 12-week roadmap](#plan) (or at least skimmed it), and nothing else: no Spark knowledge is needed yet. Interviewers at product companies rarely start with Spark syntax. They start with "how would you process 5 TB a day", "what happens when one machine dies", and "why is one task still running", and every good answer comes from the ideas in this section.

**What you will be able to do afterwards**

- Explain why one machine stops being enough, and what MapReduce, HDFS and Spark each added to the answer.
- Compare hash, range and round-robin partitioning, and say what happens to every key when the partition count changes.
- Diagnose data skew and stragglers, and say which fixes work (salting, broadcast, adaptive skew join) and which do not (more machines, speculation).
- Choose between replication and recomputation, and describe at-most-once, at-least-once and effectively-once delivery with the mechanism behind each.
- Reason about object stores, row versus columnar files, and batch versus streaming, using the right numbers.
- Do a back-of-envelope sizing in two minutes, and know when a Bloom filter, HyperLogLog or quantile sketch beats an exact answer.

**The big picture.** Every system in this course answers three questions. *How do we split the data?* (partitioning). *How do we bring pieces together when a computation needs it?* (the shuffle). *What happens when a machine disappears?* (replication, recomputation, retries). Moving data between machines is the expensive operation, and most cleverness in distributed processing is about avoiding it or making it safe to repeat.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Why distribute, and where the data lives

A computation can only be as fast as its slowest resource: CPU, memory, disk or network. A single server has a hard ceiling on each of them, and the first group explains how the industry got past those ceilings: first by spreading data over many cheap machines (MapReduce and HDFS), then by keeping intermediate data in memory and planning whole pipelines at once (Spark). We also look at where the bytes physically sit, because the difference between a file system, an object store, a row format and a columnar format decides how fast every later query runs.

The second half of the group is the question of time: do you process data in one big run, in small repeated runs, or one record at a time? That choice sets the latency, the cost and the failure behaviour of the whole platform.

### Scaling out, MapReduce and the move to Spark

::: plain
Imagine sorting a library of ten million index cards. One person with a very big desk (vertical scaling) is quick at first but there is always a largest desk. A hundred people with ordinary desks (horizontal scaling) can each sort their own pile, but now someone has to decide who gets which cards, hand cards between people when the final order needs it, and notice when a person goes home sick. MapReduce was the first widely copied rulebook for that team. Spark kept the rulebook but stopped making everyone write their pile to a filing cabinet after every single step.
:::

**Vertical versus horizontal scaling.** Vertical scaling (scale up) means buying a bigger machine: more cores, more RAM, faster disks. It is the right first move because it keeps the program simple: no network, no partial failure. But the price curve bends upward (a machine with 4 times the memory costs far more than 4 times as much), there is a largest machine you can buy, and a single machine is a single point of failure. Horizontal scaling (scale out) adds ordinary machines and divides the data. It has no fixed ceiling and fails gracefully, but it introduces three new problems that did not exist on one machine:

1. **Placement**: which machine holds which record (partitioning, covered below).
2. **Movement**: a computation sometimes needs records from several machines in one place, for example a group-by or a join, and the network is roughly 10 to 100 times slower than memory.
3. **Failure**: with 1,000 machines, something breaks every day. The system must finish the job anyway.

**The MapReduce model (Google, 2004).** A job has three phases. In **map**, every machine reads its local slice of the input and emits key-value pairs, for example `(word, 1)`. In **shuffle and sort**, pairs are grouped by key: each map task partitions its output by `hash(key) % R` (R = number of reducers), sorts each partition, writes it to local disk, and the reducers pull their partition from every mapper over the network. In **reduce**, each reducer sees all the values for each of its keys, in key order, and aggregates them. An optional **combiner** runs a mini-reduce on the map side to shrink the data before it crosses the network, which is the ancestor of Spark's map-side partial aggregation.

The programmer writes only `map` and `reduce`. The framework handles splitting, scheduling next to the data, sorting, retries and moving bytes. That bargain, a restricted model in return for automatic parallelism and fault tolerance, is the idea Spark and every later engine inherit.

**Why the disk hurt.** A real pipeline is many MapReduce jobs chained together, and Hadoop's rule was that each job reads its input from HDFS and writes its output to HDFS, where it is replicated (three copies by default, so one logical write becomes three disk writes and two network transfers). A ten-step pipeline therefore paid ten full round trips through replicated storage. For iterative algorithms (k-means, PageRank, gradient descent) that loop dozens of times over the same data, and for interactive exploration, this was the dominant cost.

[[fig:dist_mr]]

**What Spark changed (the 2012 RDD paper).** Two things. First, Spark looks at the **whole graph** of steps before running anything. Consecutive steps that do not need data from other partitions (filters, maps, column projections: **narrow dependencies**) are fused into one **stage** and run in a single pass over each partition, with no intermediate storage at all. Only steps that need data from other partitions (**wide dependencies**: group-by, join, repartition) cut the graph into stages, and only there does data cross the network. Second, Spark recovers from failure by **recomputation**: each dataset remembers the recipe that built it (its **lineage**), so a lost partition is rebuilt by re-running the narrow steps on the input it came from, instead of every intermediate result being copied to replicated storage first.

**Batch, micro-batch and record-at-a-time.** The same data can be processed in three modes, which trade latency for throughput and simplicity:

| Mode | Unit of work | Typical latency | Examples | Strength |
|---|---|---|---|---|
| Batch | A bounded dataset (yesterday's events) | Minutes to hours | Spark batch, Hive, dbt | Simple, cheap, easy to reprocess |
| Micro-batch | A small bounded chunk of an unbounded stream | Roughly 100 ms to seconds | Spark Structured Streaming (default) | High throughput, same engine and code as batch, exactly-once with replayable sources |
| Record-at-a-time | One event | Milliseconds | Flink, Kafka Streams, Spark's Real-Time Mode | Lowest latency, per-event state and timers |

The practical rule: pick the loosest latency the business can accept, because every step down the table costs more to run and more to operate. Many "real-time" requirements are satisfied by a micro-batch every 30 seconds or a batch every 5 minutes.

::: deeper
**Inside a MapReduce map task.** Map output goes into a circular in-memory buffer (100 MB by default in Hadoop, `mapreduce.task.io.sort.mb`). When it passes about 80% full, a background thread sorts the buffered records by (partition, key), runs the combiner if one is set, and spills them to a local file. At the end, the spill files are merged into one partitioned, sorted output file. Reducers fetch their partition from each mapper's file, merge the sorted pieces, and stream key groups into `reduce`. Spark's sort-based shuffle is a direct descendant of this design, and the [shuffle section](#shuffle) goes through its Spark form (`SortShuffleWriter`, spill, merge, index file).

> **Interview:** "Why is Spark faster than MapReduce?" A senior answer: "Three reasons, in order of importance. It compiles the whole job into a DAG, so narrow steps are pipelined within a stage and nothing is written between them, whereas MapReduce writes every job's output to replicated HDFS. The optimizer sees the whole plan, so it can push filters down and prune columns. And it recovers by recomputing lineage, so intermediate data does not need replication. It is not purely 'in memory': the shuffle still spills to local disk, and for a single-pass job the gap is much smaller. Caching helps when the same data is reused."
:::

::: check
?? Why did Spark outperform Hadoop MapReduce for multi-step jobs?
MapReduce wrote every job's output to replicated HDFS, so multi-step pipelines paid full disk round trips. Spark plans the whole DAG, pipelines narrow steps in memory, and recovers from failures by recomputing from lineage rather than persisting everything.

?? Which steps in a Spark job cause a stage boundary, and why does that matter?
Wide dependencies (group-by, join, repartition, sort). They need records from every parent partition, so data must cross the network through the shuffle. Everything between boundaries is pipelined with no data movement, so stage boundaries are where most of the cost and most of the failure risk sit.

?? A product manager wants a dashboard "in real time". Which processing mode do you offer first and why?
Ask for the real latency need. If seconds to a minute is fine, Spark micro-batch (or even a 5-minute batch) is cheaper and simpler and reuses the batch code. Record-at-a-time engines are for millisecond requirements such as fraud checks on a payment.
:::

::: resources
- Paper: [MapReduce: Simplified Data Processing on Large Clusters](https://research.google/pubs/mapreduce-simplified-data-processing-on-large-clusters/) · OSDI 2004
- Paper: [Resilient Distributed Datasets](https://www.usenix.org/system/files/conference/nsdi12/nsdi12-final138.pdf) · NSDI 2012, the original Spark paper
- Book: [Fundamentals of Data Engineering](https://www.oreilly.com/library/view/fundamentals-of-data/9781098108298/) · Reis and Housley: the big-picture view of batch and streaming
- Docs: [RDD Programming Guide](https://spark.apache.org/docs/latest/rdd-programming-guide.html) · transformations, actions and lineage
- Docs: [Structured Streaming Programming Guide](https://spark.apache.org/docs/latest/streaming/index.html) · micro-batch model and triggers
:::

### Storage: HDFS, object stores and columnar files

::: plain
HDFS is a warehouse run by one very organised manager (the NameNode) who keeps the master list of which shelf holds which box, while the shelves themselves (DataNodes) just store boxes, three copies each in different aisles. An object store is a giant locker room with no hallways: you can put a bag in a locker, fetch it, or throw it out, but you cannot rename a hallway or ask which lockers are in it cheaply. Columnar files are like storing each column of a spreadsheet in its own drawer, so a question about two columns never opens the other drawers.
:::

**HDFS: blocks, replication, NameNode and DataNodes.** HDFS splits each file into **blocks** (128 MB by default, `dfs.blocksize`) and stores each block on several DataNodes (`dfs.replication`, default 3). The **NameNode** keeps the namespace (directories, files, the list of blocks per file) and the block-to-DataNode map in memory; DataNodes send it heartbeats and block reports, and if a node goes silent the NameNode orders the missing replicas to be re-created elsewhere. Reads never pass through the NameNode: the client asks it for block locations and then streams from the DataNodes directly. Large blocks keep the metadata small (the NameNode costs roughly 150 bytes of heap per file, directory or block, a widely quoted rule of thumb) and make reads mostly sequential, which is what disks are good at.

[[fig:dist_hdfs]]

Replica placement is **rack aware**: the first replica goes on the writer's node, the second on a node in a different rack, the third on another node in that second rack. A whole-rack failure loses at most one replica of each block, while cross-rack write traffic stays at one copy. For cold data Hadoop 3 offers **erasure coding** (for example Reed-Solomon 6+3), which stores data at 1.5 times its size instead of 3 times, at the cost of more CPU, network on reads and rebuild, and no data locality.

**Data locality.** The cheapest read is a local one, so schedulers place a task on a node that already holds its block. Spark's levels are `PROCESS_LOCAL`, `NODE_LOCAL`, `RACK_LOCAL` and `ANY`, and it waits `spark.locality.wait` (default 3 seconds) for a better slot before settling. Locality matters only when storage and compute share machines; with an object store there is none, and you pay with bandwidth and caching.

**Object stores (S3-compatible stores such as MinIO or Ceph, GCS, and cloud equivalents).** They are cheap, effectively unlimited, durable and separate from compute, which is why most modern lakehouses sit on them. They are not file systems, and four differences bite Spark jobs:

| Property | File system (HDFS) | Object store |
|---|---|---|
| Rename | Atomic, metadata only | Copy plus delete, cost proportional to size, not atomic |
| Directories | Real | Only key prefixes; "listing a folder" scans keys |
| Listing | Served from NameNode memory | Paged API calls (1,000 keys per call on S3), slow for millions of files |
| Throughput limits | Disk and network of the cluster | Per-request latency in tens of ms and request-rate limits per prefix |
| Consistency | Strong | Eventual on old S3; **strong read-after-write since December 2020 on S3**, strong on GCS |

The missing atomic rename is the root of the "committer" problem. Spark's classic commit writes task output to a temporary directory and renames it to the final location at task and job commit. On HDFS the rename is instant and atomic. On an object store it is a slow copy that can fail halfway and leave partial output visible. The workarounds are special committers (the S3A "magic" and "staging" committers, cloud vendors' own committers) that commit by completing multipart uploads, and, better, **table formats** (Delta Lake, Iceberg, Hudi) that record the list of files in a transaction log, so a write becomes visible by one atomic metadata commit and no directory listing is needed. See the [lakehouse formats section of the Data Engineering course](index.html#lakehouse) for how those logs work.

**Row versus columnar storage.** A row format (CSV, JSON, Avro) writes record after record, ideal for whole events and messaging. A **columnar** format (Parquet, ORC) writes each column's values together in row groups. Analytics touches few columns of many rows, so columnar reads only the needed columns (5 of 200 columns is about 5/200 of the bytes), compresses far better (dictionary and run-length encoding, then Snappy or Zstandard), skips whole row groups using min/max statistics, and feeds vectorised readers. The price is slower point lookups and single-row writes, which is why streams carry Avro or JSON and the lake stores Parquet.

::: deeper
**Reading a Parquet scan plan.** Column pruning and predicate pushdown show up directly in `explain()`. A filter `id > 99990` selecting one column from a four-column Parquet file produced, on PySpark 4.3.0:

```text
*(1) Filter (isnotnull(id#1L) AND (id#1L > 99990))
+- *(1) ColumnarToRow
   +- FileScan parquet [id#1L] Batched: true, DataFilters: [isnotnull(id#1L), (id#1L > 99990)],
      PushedFilters: [IsNotNull(id), GreaterThan(id,99990)], ReadSchema: struct<id:bigint>
```

`ReadSchema` has one column (pruning), `PushedFilters` is what Parquet can check against row-group statistics (skipping), and `Batched: true` means the vectorised reader. If you see `ReadSchema` with every column, or an empty `PushedFilters` for a plain comparison, something (a UDF, a cast on the column, a nested field) defeated the optimiser. `spark.sql.parquet.filterPushdown` is `true` by default.

> **Interview:** "Why can't I just write Spark output to S3 like HDFS?" A senior answer: "The default commit renames files, and object stores have no atomic rename: it is a slow copy plus delete that can leave partial output. Consistency is no longer the issue (S3 is strongly consistent since December 2020). I would use an object-store committer (S3A magic) or, better, a table format like Delta or Iceberg, where a write becomes visible with one atomic metadata commit and file discovery comes from metadata, not listing."
:::

::: check
?? Why are object stores awkward for classic Hadoop-style output commits?
They have no atomic directory rename, so rename-based commit is a slow copy and delete that can fail partway; listing is slow and requests are throttled. Special committers and table formats avoid these operations.

?? A query reads 6 of 150 columns of a Parquet table and filters on a timestamp. Which two optimisations cut I/O, and how do you confirm both in the plan?
Column pruning (read 6 columns instead of 150) and predicate pushdown with row-group min/max skipping. In `explain()`, check `ReadSchema` lists only the needed columns and `PushedFilters` contains the timestamp comparison.

?? A cluster has 10 million tiny HDFS files. What breaks and what do you do?
The NameNode runs out of heap (every file and block is an in-memory object) and Spark creates one task per small file. Compact into files of about 128 MB to 1 GB at write time.
:::

::: resources
- Docs: [HDFS Architecture](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HdfsDesign.html) · blocks, replication, rack awareness, NameNode
- Docs: [Hadoop S3A committers](https://hadoop.apache.org/docs/stable/hadoop-aws/tools/hadoop-aws/committers.html) · why rename-based commit fails on object stores
- Docs: [Spark SQL Parquet files](https://spark.apache.org/docs/latest/sql-data-sources-parquet.html) · schema merging and pushdown options
- Paper: [The Google File System](https://research.google/pubs/the-google-file-system/) · SOSP 2003, the design HDFS copies
- Docs: [Apache Parquet file format](https://parquet.apache.org/docs/file-format/) · row groups, pages and statistics
:::

## Splitting work and surviving trouble

Once data is spread over many machines, three things decide whether a job is fast and correct: how records are assigned to partitions, whether the work is evenly spread, and what the system does when something fails. This group covers the first two together with fault-tolerance strategy; the next group covers delivery guarantees and sizing.

### Partitioning and consistent hashing

::: plain
Dealing a deck of cards to four players is round robin: perfectly even, but you cannot find the aces afterwards. Giving each player a suit is hash partitioning on the key "suit": all hearts end up with one player, which is what you need to count hearts, but if the deck is mostly hearts that player is overwhelmed. Giving player one the cards 2 to 5, player two 6 to 9 and so on is range partitioning: the cards come out sorted across the table. Now a fifth player joins and you must redistribute: with the "suit number mod players" rule nearly everybody's pile changes.
:::

A **partition** is the unit of parallelism: one partition is processed by one task at a time. The **partition key** decides which partition a record joins. Three strategies cover almost everything:

| Strategy | Rule | Good for | Weakness |
|---|---|---|---|
| Hash | `hash(key) % n` | Group-by, joins, keyed lookups: all rows of one key meet | No ordering; a hot key makes a hot partition; changing n remaps almost everything |
| Range | Sorted key ranges per partition | Global sort, range scans, ordered output | Needs a sample to choose boundaries; popular ranges become hot; time-ordered keys all write to the newest range |
| Round robin | Next partition in turn | Rebalancing evenly, spreading a few big files | No key affinity, so it cannot be used to group |

[[fig:partitioning]]

In Spark, `repartition(n, "k")` is hash partitioning (Murmur3 hash of the key columns, positive modulo n), `repartitionByRange(n, "k")` is range partitioning (it samples the data to find boundaries), and `repartition(n)` with no column is round robin. On `spark.range(1000)` with a key `k = id % 10`, four partitions gave this:

```text
hash   repartition(4, "k")     rows 400 / 400 / 0 / 200   (partition 2 empty; 10 keys landed on only 3 partitions)
range  repartitionByRange(4)   id 0-249 / 250-499 / 500-749 / 750-999
round  repartition(4)          250 / 251 / 250 / 249 rows
```

Hash balance is statistical, not guaranteed: with few keys relative to partitions the load is lumpy, and with a hot key it is hopeless. Both facts come back in the skew topic below.

**Choosing a key.** A good key has many distinct values, spreads rows evenly, and is what the work later groups or joins on, so data does not move again. `user_id` is usually fine; `country` or `event_date` (everything today lands in one partition) usually is not. For stored tables, partition by a low-cardinality column used in filters (date), never a high-cardinality one, or you create millions of tiny files.

**Why changing n reshuffles everything.** With `hash(key) % n`, a key stays in the same place only when `hash % n == hash % (n+1)`. Going from 4 to 5 partitions, only keys whose hash falls in a small set of residues stay, so on a large key space about 4 keys in 5 move. For a stateful system this is serious: Kafka maps a keyed record to `murmur2(key) % numPartitions`, so adding partitions to a topic means new records for an existing key may land on a different partition than its old records, breaking per-key ordering across the change. In Spark the same effect is why the number of **shuffle partitions** (`spark.sql.shuffle.partitions`, default 200) is baked into streaming state: change it and the stored state no longer lines up with the keys.

[[fig:dist_ring]]

**Consistent hashing** fixes this. Hash both keys and nodes onto a ring; a key belongs to the first node clockwise from it. Adding a node takes over only the arc between it and its predecessor, so about `1/n` of the keys move, and removing a node hands its arc to its neighbour. Real systems add **virtual nodes** (each machine appears at many ring positions) so load is even and a failed node's load spreads over many survivors instead of one. Cassandra, DynamoDB-style stores, memcached clients and many load balancers use it. Kafka and Spark do not: their partition counts are fixed up front, and the cost of a change is accepted or avoided by over-provisioning partitions early.

::: deeper
**How Spark picks the partition.** For DataFrames, `HashPartitioning(expressions, numPartitions)` computes `pmod(hash(expr...), n)` with Murmur3 (`spark_partition_id()` shows the result). For RDDs, `HashPartitioner` uses `key.hashCode` with a non-negative modulo, and `RangePartitioner` samples each parent partition (reservoir sampling), sorts the samples and picks weighted boundaries (`rangeBounds`), so it needs an extra pass and gives approximately, not exactly, equal ranges. A data type with a poor `hashCode` (for example arrays or case classes with weak hashes) gives lumpy partitions.

> **Interview:** "A hash-partitioned dataset goes from 100 to 120 partitions. What happens?" A senior answer: "With modulo hashing, `hash % 120` differs from `hash % 100` for most keys: only keys with the same remainder in both stay, which is about 1 in 6 of them at best, so roughly 5/6 move and a full shuffle is needed. It also breaks key ordering and any stored state keyed by partition. Consistent hashing would move only about 20/120 of the keys, which is the fraction owned by the new capacity. That is why systems like Kafka and Spark Streaming state discourage changing partition counts and why you size them up front."
:::

::: check
?? A hash-partitioned dataset goes from 100 to 120 partitions. What happens to key placement, and how does consistent hashing differ?
With modulo hashing nearly every key moves to a different partition. Consistent hashing would move only about 1/n of the keys when adding capacity.

?? When would you choose range partitioning over hash?
When the output must be globally ordered or range queries must hit few partitions, for example a sorted export or time-range scans. Accept that it needs a sampling pass and can produce hot ranges for skewed or time-ordered keys.

?? Why is `event_date` usually a bad partition key for a streaming write job but a good directory partition for the stored table?
In flight, all current events share today's date, so one task gets everything. On disk, date has a modest number of values and most queries filter on it, so partition pruning skips most files.
:::

::: resources
- Book: [Designing Data-Intensive Applications](https://dataintensive.net/) · Kleppmann: partitioning, replication, consistency
- Docs: [Spark SQL performance tuning](https://spark.apache.org/docs/latest/sql-performance-tuning.html) · shuffle partitions, AQE coalescing, join hints
- Docs: [Kafka design: the producer](https://kafka.apache.org/documentation/#theproducer) · load balancing and partitioning by key
- Article: [KIP-480: Sticky Partitioner](https://cwiki.apache.org/confluence/display/KAFKA/KIP-480%3A+Sticky+Partitioner) · how keyless records are spread
- Paper: [Consistent Hashing and Random Trees](https://www.cs.princeton.edu/courses/archive/fall09/cos518/papers/chash.pdf) · Karger et al., the original idea
- Paper: [Dynamo: Amazon's Highly Available Key-value Store](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf) · virtual nodes and replication on a ring
:::

### Skew, stragglers and fault tolerance

::: plain
Ten movers carry boxes out of a house. One of them is handed the piano. The other nine finish in half an hour and stand around while he struggles; the job ends when the piano is out. Hiring more movers changes nothing. That is **skew**: the work is uneven, so the slowest piece sets the finish time. A **straggler** is the mover who is slow for another reason, for example a bad back. Handing his boxes to a second mover helps (speculation); handing the piano to a second mover does not help unless you can split the piano.
:::

**Skew and hot keys.** A stage finishes when its last task finishes. If hashing puts 58% of the rows on one key, the task that owns that key does 58% of the work however many cores you add, and the other tasks sit idle. This is a data problem, not a hardware problem. It shows up in real jobs as: one task in a stage runs for many minutes while the rest take seconds; one executor shows huge shuffle read or spill; the task summary in the Spark UI shows a maximum far above the 75th percentile; and the job fails with out-of-memory on one task. Popular keys are natural (a few huge customers, `NULL` keys, the default value `-1`, bots), so skew is the rule, not the exception.

The fixes all change how the hot key is spread, or avoid moving it:

| Fix | How it works | Use when |
|---|---|---|
| Filter or isolate | Handle `NULL` and known hot keys in a separate path | A few known hot keys |
| Broadcast join | Send the small side to every task; the large side is never shuffled | One side fits in memory (`spark.sql.autoBroadcastJoinThreshold`, default 10 MB, usually raised to tens or hundreds of MB) |
| Two-phase aggregation with salt | Group by `(key, salt)` first, then by `key` | Skewed group-by with an associative function (sum, count, max) |
| Salted join | Add a random salt 0..k-1 to the large side's key and replicate the small side k times | Both sides large, hot keys on one side |
| AQE skew join | After the shuffle, Spark splits an oversized partition and replicates the matching other side | Sort-merge joins; on by default |
| Pre-aggregate upstream | Reduce the number of rows before the join | Many rows per key but only an aggregate is needed |

[[fig:dist_skew]]

Measured locally (100,000 rows, key 0 holding 40%, 4 partitions): `repartition(4, "k")` gave 12,000 / 58,000 / 15,000 / 15,000 rows; adding a random salt in 0..7 (`repartition(4, "k", "s")`) gave 20,402 / 34,919 / 24,057 / 20,622, so the largest partition fell from 58% to 35%. A second `groupBy("k")` then merges the partial sums over a tiny result.

> **Pitfall:** Salting does not help operations that need all values of a key together in one place (`collect_list`, exact `count(distinct)`, window functions per key). For those, change the algorithm (approximate distinct, pre-aggregation) or restructure the work.

**Stragglers and speculative execution.** A straggler is a task slower than its peers for a reason that is not the data: a failing disk, a noisy neighbour, a long garbage collection, a throttled network card. **Speculative execution** (`spark.speculation`, default `false`) lets the scheduler start a second copy of a slow task on another executor and take whichever copy finishes first. Spark checks every `spark.speculation.interval` (100 ms); a stage becomes eligible once `spark.speculation.quantile` of its tasks have finished, and a task is a candidate when it has run longer than `spark.speculation.multiplier` times the median task time. The defaults are 0.9 and 3 in Spark 4.0 and later (Spark 3.5 used 0.75 and 1.5), so check the page for your version. Speculation helps for bad machines and does **nothing** for skew, because the backup copy gets the same enormous partition and is just as slow. It also assumes tasks are safe to run twice, so writes must go through a commit protocol that keeps only one copy's output.

**Replication versus recomputation.** There are two ways to survive losing data:

| | Replication | Recomputation |
|---|---|---|
| Idea | Keep k copies on different machines | Re-derive lost data from its inputs and the recipe |
| Cost in normal operation | High: k times the storage and network | Near zero: store only the lineage |
| Cost at failure | Low: read another copy | Proportional to the lost work and the lineage depth |
| Needs | Nothing about the computation | Deterministic, side-effect-free transformations |
| Used for | Source of truth: HDFS blocks, Kafka partitions, table files | Intermediate results: Spark partitions, shuffle files |

The sound design is both, in layers: replicate the durable inputs and outputs (HDFS, object store, Kafka), recompute what is in between. When recomputation becomes too expensive, for example after 200 iterations or after an expensive shuffle that many later steps read, you **checkpoint**: write the data to reliable storage and cut the lineage there.

::: deeper
**Spotting skew in the Spark UI.** On the stage page read *Summary Metrics for Completed Tasks*: compare Duration and Shuffle Read Size at Min, Median, 75th and Max. A healthy stage has Max within about 2 times the median; a skewed one shows Max many times larger, with spill concentrated on that one task.

**AQE skew join internals.** After shuffle map stages finish, Spark knows the actual size of every reduce partition (`MapOutputStatistics`). A partition counts as skewed when it is larger than `spark.sql.adaptive.skewJoin.skewedPartitionFactor` (5.0) times the median partition size **and** larger than `spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes` (256 MB by default, verified in PySpark 4.3.0). The rule `OptimizeSkewedJoin` splits that partition into several by map-output ranges and reads the matching partition of the other side for each piece. It works only for shuffled joins (not for group-by) and only on the side where splitting is safe for the join type, for example not the preserved side of some outer joins.

**What happens on failure.** A failed task is retried up to `spark.task.maxFailures` (4) times. If an executor dies, its shuffle files are lost (unless an external shuffle service or shuffle migration is used), so the next stage fails with `FetchFailedException` and the `DAGScheduler` re-runs the producing map tasks; four consecutive attempts of one stage (`spark.stage.maxConsecutiveAttempts`) abort the job. Recomputation is only correct if lost partitions are rebuilt identically; for non-deterministic stages Spark may rerun the whole stage. The [shuffle section](#shuffle) shows the failure path.

> **Interview:** "A Spark job has 200 tasks; 199 finish in 20 seconds and one takes 25 minutes. Walk me through it." A senior answer: "First I look at the stage's task summary: is the slow task reading far more data or spilling (skew), or is it the same size but slow (a straggler or bad node)? If sizes are equal, I check that executor for GC or disk problems and consider speculation. If the input is much larger, it is a hot key: I find the key with a quick `groupBy().count()`, then pick a fix by operation: a broadcast if one side is small, AQE skew join or a salted join for large-large joins, two-phase salted aggregation for group-bys. More executors will not help, and neither will speculation, because the copy gets the same partition."
:::

::: check
?? Why does adding machines not fix a skewed join?
All rows for the hot key still go to one partition processed by one task; more machines only add idle capacity. You must redistribute the key (salting, splitting) or avoid the shuffle (broadcast).

?? When does speculative execution help, and when is it harmful or useless?
It helps when a machine is slow (bad disk, GC, noisy neighbour). It is useless for skew because the copy gets the same large partition, and harmful if tasks have non-idempotent side effects or if it wastes cluster capacity on false positives.

?? Spark recovers lost partitions by recomputation while Kafka uses replication. Why the difference?
Spark intermediate data can be rebuilt from deterministic transformations of durable inputs, so storing copies is wasteful. Kafka's log is the durable source of truth, with no recipe to rebuild it from, so it must be replicated.
:::

::: resources
- Docs: [Spark configuration: scheduling and speculation](https://spark.apache.org/docs/latest/configuration.html#scheduling) · `spark.speculation.*`, `spark.task.maxFailures`
- Docs: [Adaptive query execution](https://spark.apache.org/docs/latest/sql-performance-tuning.html#optimizing-skew-join) · skew join settings
- Paper: [The Tail at Scale](https://research.google/pubs/the-tail-at-scale/) · Dean and Barroso, why tail latency dominates in big fan-outs
- Repo: [SparkInternals by JerryLead](https://github.com/JerryLead/SparkInternals) · jobs, shuffle and fault tolerance walkthrough
- Docs: [Spark web UI](https://spark.apache.org/docs/latest/web-ui.html) · stage and task metrics used to spot skew
:::

## Guarantees and estimates

The last group is about what you can promise and what you can afford. Delivery guarantees say what a failure is allowed to do to your results. Sizing and sketches say how big the system must be, and how to get answers cheaply when exact ones cost too much.

### Delivery semantics, idempotency and CAP

::: plain
You post a parcel and the tracking site says nothing. If you never send another, the parcel may be lost (at-most-once). If you send a new one every day until the shop confirms, the shop may receive five (at-least-once). If the shop ignores any parcel with an order number it has already seen, five arrivals produce one order (effectively exactly-once). The order number is **idempotency**: doing it twice has the same result as doing it once.
:::

Networks drop messages and processes crash between "did the work" and "told you it did". The sender therefore cannot tell "lost on the way" from "done but the reply was lost", and has only two honest choices: retry (risking duplicates) or not (risking loss).

| Guarantee | Loss? | Duplicates? | Mechanism |
|---|---|---|---|
| At-most-once | Possible | No | Commit the position, then process; never retry |
| At-least-once | No | Possible | Process, then commit; retry until acknowledged |
| Exactly-once (effectively once) | No | No visible | At-least-once delivery plus idempotent or transactional writes |

True exactly-once delivery over an unreliable network is not achievable; "exactly-once" always means that the **effect** is applied once. Two ingredients make that work. **Idempotent operations**: `MERGE`/upsert by key, `INSERT ... ON CONFLICT DO NOTHING`, writing to a path derived from the batch id, setting a value rather than incrementing it (an increment is not idempotent, an assignment is). **Determinism**: the same input must give the same output, or a retry that recomputes produces different data than the first attempt, and "the same record" is no longer the same. Together they make **blind retries safe**, which is how distributed systems recover without coordination.

How the engines in this course implement it:

- **Kafka producer**: `enable.idempotence` (default `true` since Kafka 3.0) gives each producer an id and a sequence number per partition, so the broker discards duplicate retries from one producer session. **Transactions** extend this across partitions and, with consumers on `isolation.level=read_committed`, give atomic "consume, process, produce" inside Kafka.
- **Spark Structured Streaming**: a replayable source (Kafka offsets, file listing) plus a **checkpoint** of offsets and state, plus an idempotent or transactional sink, gives end-to-end exactly-once. A sink that is merely append-only gives at-least-once after a failure. In `foreachBatch`, the `batchId` is the idempotency key: write `(batchId, data)` transactionally or skip a batch id you have already committed.
- **Batch output**: write to a temporary location and atomically publish (table-format commit), or overwrite a deterministic partition, so a re-run replaces rather than appends.

> **Pitfall:** "At-least-once plus deduplicate later" only works if the dedup key is stable and the dedup window is long enough. Dedup on a random UUID generated at processing time is useless: each retry gets a new id.

**CAP and PACELC at data-platform level.** When a network partition cuts nodes off from each other, a replicated system must choose: refuse some requests to stay **consistent** (CP) or answer from possibly stale data to stay **available** (AP). You cannot opt out of partitions; you choose the behaviour during one. **PACELC** adds the part that matters on a normal day: *if Partition then Availability or Consistency; Else Latency or Consistency.* Even without failures, waiting for more replicas to confirm costs latency. Concrete knobs: Kafka's `acks=all` with `min.insync.replicas=2` waits for in-sync replicas (consistent and durable, slower, unavailable for writes if too few replicas remain) while `acks=1` is faster and can lose acknowledged records on a leader failure; `unclean.leader.election.enable=false` (default) prefers consistency over availability. An eventually consistent serving store (a cache or search index fed from a stream) is an AP choice that is fine when a few seconds of staleness are acceptable.

::: deeper
**Kafka exactly-once, precisely.** The idempotent producer removes duplicates from retries within one producer session, per partition. Transactions (`transactional.id`, `sendOffsetsToTransaction`, `commitTransaction`) make writes to several partitions plus the consumer's offset commit atomic, and `read_committed` consumers skip aborted records. The guarantee ends at the Kafka boundary: a database sink needs its own idempotency. Kafka Streams offers `processing.guarantee=exactly_once_v2`; Spark's Kafka sink is at-least-once, so dedupe downstream. Also, non-deterministic steps (`rand()` without a seed, unordered `collect_list`, `monotonically_increasing_id`) can give different values on recompute, so seed or materialise them once before anything depends on them.

> **Interview:** "Can you get exactly-once with Kafka and Spark?" A senior answer: "Exactly-once delivery over a network is impossible, but exactly-once *effects* are achievable. Spark reads Kafka offsets from its checkpoint, so after a failure it replays the same offsets; if the sink is idempotent or transactional, for example a Delta or Iceberg table written with the batch id as the transaction key or a keyed upsert, replays do not change the result. If the sink is a plain append, I get at-least-once and must dedupe. Within Kafka, the idempotent producer and transactions with `read_committed` give atomic read-process-write."
:::

::: check
?? What does "exactly-once" usually mean in practice?
Effectively-once: delivery or processing can repeat, but idempotent or transactional writes make the visible result reflect each record exactly once.

?? Why does a retry need the operation to be both idempotent and deterministic?
Idempotent means applying it twice equals once, so duplicates do no harm; deterministic means a recomputation yields the same data as the first attempt. Without the second, the retry writes different values than the original and the system diverges.

?? Where would you put Kafka with `acks=all`, `min.insync.replicas=2` on the CAP and PACELC maps?
CP during a partition (writes are refused when fewer than two replicas are in sync) and, in normal operation, it chooses consistency and durability over latency (EC).
:::

::: resources
- Book: [Designing Data-Intensive Applications](https://dataintensive.net/) · chapters on replication, transactions and the trouble with distributed systems
- Docs: [Kafka documentation: message delivery semantics](https://kafka.apache.org/documentation/#semantics) · producer idempotence and transactions
- Article: [KIP-98: Exactly Once Delivery and Transactional Messaging](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · the design of idempotent producers and transactions
- Docs: [Structured Streaming: fault tolerance semantics](https://spark.apache.org/docs/latest/streaming/getting-started.html#fault-tolerance-semantics) · replayable sources and idempotent sinks
- Paper: [Consistency Tradeoffs in Modern Distributed Database System Design](https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf) · Abadi, the PACELC paper
:::

### Sizing and probabilistic data structures

::: plain
A caterer does not count every guest; she estimates the number of tables times seats per table and adds a margin. A back-of-envelope estimate is the same: a few multiplications with honest assumptions that tell you whether the plan needs 5 machines or 5,000. A sketch is a different kind of shortcut: instead of keeping a list of every visitor to count the distinct ones, you keep a tiny summary that gives an answer within 2% of the truth.
:::

**Sizing method.** State the assumptions, multiply, round generously, and sanity-check against known limits. A worked example: **50,000 events per second at about 1 KB each.**

1. Throughput: 50,000 × 1 KB = 50 MB/s.
2. Per day: 50 MB/s × 86,400 s ≈ 4.3 TB raw.
3. Stored as Parquet with 5 to 10 times compression: roughly 430 to 860 GB per day, so about 157 to 315 TB per year.
4. Scan time for one day: assume Spark reads about 100 to 200 MB/s per core from Parquet for simple work (an assumption for the estimate, not a benchmark). To scan 4.3 TB raw in 10 minutes (600 s) needs 4.3 TB / 600 s ≈ 7.2 GB/s, divided by 150 MB/s per core is about 50 cores, before shuffles or heavy computation. Columnar pruning would lower it, as scans read only needed columns.
5. Kafka: 7 days at 50 MB/s is about 30 TB, times replication factor 3 is about 90 TB of disk plus headroom. If one partition sustains roughly 10 MB/s, you need at least 5 partitions, and more for consumer parallelism.

The interviewer is checking that you use the units correctly, state assumptions out loud (record size, compression, peak-to-average ratio), account for replication and retention, and finish with a cluster size or partition count. Always ask for the **peak** rate: designing for the average fails at the daily peak, commonly 2 to 5 times the mean.

**Probabilistic data structures.** When an exact answer needs memory proportional to the data, a sketch gives a bounded-error answer in small, fixed memory, and sketches can be **merged**, which suits distributed aggregation.

| Structure | Answers | Error | Memory | Where you meet it |
|---|---|---|---|---|
| Bloom filter | Is x in the set? | No false negatives; tunable false positive rate | About 9.6 bits per key for 1% false positives | Spark runtime join filters, Parquet bloom filters |
| HyperLogLog | How many distinct values? | Standard error about 1.04/√m for m registers | Kilobytes | `approx_count_distinct`, `hll_sketch_agg` |
| Count-Min sketch | How often did x occur? | Never underestimates; overestimates by a bounded amount | width × depth counters | Heavy-hitter detection, Scala/Java `df.stat.countMinSketch` |
| Quantile sketch (KLL, t-digest, Greenwald-Khanna) | Median, p99 | Rank error ε | Small, fixed | `percentile_approx`, `kll_sketch_agg_*` |

[Spark's built-in aggregate functions](https://spark.apache.org/docs/latest/sql-ref-functions-builtin.html#aggregate-functions) cover the common ones. On PySpark 4.3.0, over 1,000,000 distinct ids:

```python
spark.sql("""select approx_count_distinct(id) a, approx_count_distinct(id, 0.01) b,
                    count(distinct id) c from range(1000000)""")
# a=925738 (default 5% target error), b=996123 (1% target), c=1000000 (exact)
spark.sql("select percentile_approx(id, 0.99) p, percentile(id, 0.99) e from range(1000000)")
# p=990018, e=989999.01
```

The estimate is off by 7% on the default setting, which is consistent with a 5% standard error, and you pay memory for tighter accuracy. The sketch functions `hll_sketch_agg` (estimate 976680 here), `kll_sketch_agg_bigint` and `theta_sketch_agg` store a **mergeable** summary as a binary column, so you can keep daily sketches in a table and union them for weekly distinct counts, which an exact count cannot do.

::: deeper
**Bloom filter sizing.** For n keys and false-positive rate p, the bit array needs `m = -n ln p / (ln 2)^2` bits (about 9.6 bits per key at p = 1%) and the best number of hash functions is `k = (m/n) ln 2` (about 7). From Spark 3.3 (`.version("3.3.0")` on the config), **runtime filtering** (`spark.sql.optimizer.runtime.bloomFilter.enabled`, default true in PySpark 4.3.0) builds a Bloom filter from the smaller side of a join and applies it to the large side's scan, so most non-matching rows are dropped before the shuffle. Parquet can also store Bloom filters per column chunk so point lookups skip row groups that min/max statistics cannot exclude. In PySpark the DataFrame `stat.bloomFilter` and `stat.countMinSketch` helpers are Scala and Java only (confirmed missing in 4.3.0).

> **Interview:** "Count daily unique users over 100 billion events without a huge shuffle." A senior answer: "An exact distinct count needs to shuffle and deduplicate every id. I would use HyperLogLog: `approx_count_distinct` gives about 1 to 5% error, and the HLL sketch functions let me store one mergeable sketch per day (a few KB) and union them for a week or month with no rescanning. I would confirm the accuracy requirement first, and keep exact counting for billing."
:::

::: check
?? Estimate storage for 20,000 events per second at 500 bytes for one year, with 5× compression.
20,000 × 500 B = 10 MB/s ≈ 864 GB/day raw ≈ 315 TB/year raw ≈ 63 TB/year compressed (before replication).

?? What can a Bloom filter tell you, and what can it not?
It can say "definitely not in the set" or "possibly in the set" (false positives possible, no false negatives). It cannot list members or delete them (without a counting variant).

?? Why can a sketch beat an exact `count(distinct)` for a rolling 30-day unique-user count?
Daily sketches are tiny and mergeable, so you merge 30 of them instead of rescanning and deduplicating 30 days of raw ids.
:::

::: resources
- Docs: [Approximate algorithms in Spark](https://spark.apache.org/docs/latest/sql-ref-functions-builtin.html#aggregate-functions) · built-in sketch functions
- Paper: [HyperLogLog in Practice](https://research.google/pubs/hyperloglog-in-practice-algorithmic-engineering-of-a-state-of-the-art-cardinality-estimation-algorithm/) · Google's HLL++ improvements
- Paper: [Space/Time Trade-offs in Hash Coding with Allowable Errors](https://dl.acm.org/doi/10.1145/362686.362692) · Bloom's 1970 paper
- Docs: [Apache DataSketches](https://datasketches.apache.org/) · HLL, KLL and theta sketches behind the Spark functions
- Paper: [An Improved Data Stream Summary: The Count-Min Sketch](https://dsf.berkeley.edu/cs286/papers/countmin-latin2004.pdf) · Cormode and Muthukrishnan
:::

## Wrap-up

### Cheat sheet

| Idea | Remember |
|---|---|
| Vertical vs horizontal scaling | Scale up is simple but capped and a single point of failure; scale out adds placement, movement and failure problems |
| MapReduce | Map, then shuffle and sort by key, then reduce; a job's output went to replicated HDFS |
| Why Spark is faster | DAG planning, pipelined narrow steps, optimizer, lineage recovery; not only "in memory" |
| HDFS | 128 MB blocks, 3 replicas, NameNode metadata in RAM, rack aware, locality |
| Object store | No atomic rename, slow listing, rate limits; strong consistency on S3 since Dec 2020 |
| Hash vs range vs round robin | Group by key; sorted ranges; even but keyless |
| Changing partition count | Modulo hashing moves about (n-1)/n of keys; consistent hashing moves about 1/n |
| Skew | One hot key makes one slow task; more machines do not help |
| Skew fixes | Broadcast, salting, AQE skew join, pre-aggregate, isolate hot keys |
| Replication vs recomputation | Replicate durable data; recompute intermediate data; checkpoint long lineages |
| Delivery semantics | At-most-once may lose; at-least-once may duplicate; exactly-once = at-least-once + idempotent write |
| CAP and PACELC | Partition: consistency or availability; else latency or consistency |
| Sizing | Rate × size × time, then compression, replication, peak factor, per-core throughput |
| Sketches | Bloom (membership), HLL (distinct), Count-Min (frequency), KLL (quantiles): small, mergeable, bounded error |

### Practice

::: try
**1. Find the skew.** A job joins `orders` (2 billion rows) with `customers` (8 million rows) on `customer_id`. The stage has 400 tasks, 398 finish in under a minute, and two run for 40 minutes. Describe how you confirm the cause and give two fixes in order of preference.
:::

?? Answer to 1

Open the stage's task summary: if the slow tasks read far more shuffle data than the median (and spill), it is skew, not a slow node. Find the hot keys with `orders.groupBy("customer_id").count().orderBy(F.desc("count")).limit(20)`; typically `NULL`, a default id or a few giant customers. Fix 1: filter or separate `NULL` and sentinel keys (they never join anyway), and if `customers` is small enough broadcast it (`F.broadcast`), which removes the shuffle of `orders` entirely. Fix 2: if both sides are too large, rely on AQE skew join (check `spark.sql.adaptive.skewJoin.enabled`) or salt the hot keys. More executors or speculation would not help.

::: try
**2. Salt a skewed aggregation.** Sum `amount` per `country` where one country holds 40% of the rows. Write the two-phase PySpark version.
:::

?? A solution to 2

```python
from pyspark.sql import functions as F
salted = df.withColumn("salt", (F.rand(7) * 8).cast("int"))          # 8 buckets
partial = salted.groupBy("country", "salt").agg(F.sum("amount").alias("s"))
result = partial.groupBy("country").agg(F.sum("s").alias("total"))
```

The first aggregation spreads the hot country over up to 8 tasks, the second merges at most 8 rows per country. It works because `sum` is associative; for exact `count(distinct)` it would not.

::: try
**3. Capacity plan.** A service emits 20,000 events per second at 500 bytes, peak is 3 times the average, and you keep 14 days in Kafka with replication factor 3. Estimate the broker disk and the minimum partition count if one partition handles 10 MB/s.
:::

?? Answer to 3

Average rate is 10 MB/s, peak 30 MB/s. Retention: 10 MB/s × 86,400 × 14 ≈ 12.1 TB, times 3 replicas ≈ 36 TB, plus about 30% headroom, so around 47 TB of broker disk. Partitions: peak 30 MB/s / 10 MB/s per partition = 3 minimum; choose 6 to 12 for consumer parallelism and growth, because adding partitions later breaks key placement.

::: try
**4. Make the sink safe.** A Spark streaming job reads Kafka and appends to a table; after an executor crash you find duplicate rows. Explain why and how to fix it with an idempotent write.
:::

?? Answer to 4

A plain append sink is at-least-once: after a crash Spark replays the last batch from the checkpointed offsets, and the rows of a half-finished batch can be written again. Fix by making the write idempotent: in `foreachBatch`, upsert (`MERGE`) on a natural key (event id), or write with the `batchId` as a transaction key so a replayed batch is skipped, or dedupe with a stable event id and a watermark. Dedupe on a key that is stable across retries, not on a value generated at processing time.

### What comes next

You now have the vocabulary every later section builds on: partitions, shuffles, skew, replication versus recomputation, delivery guarantees and sizing. The next section, **Spark architecture and application lifecycle** ([Spark architecture and application lifecycle](#arch)), shows how Spark turns these ideas into a driver, executors, jobs, stages and tasks, and what happens from `spark-submit` to the last task.
