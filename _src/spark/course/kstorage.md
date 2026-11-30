This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### A partition on disk

::: plain
Each partition replica is a directory on a broker, for example `/var/kafka-logs/orders-3/`, containing a series of **segments**:
:::

```text
00000000000000000000.log        # record batches, appended sequentially
00000000000000000000.index      # sparse map: offset -> byte position in .log
00000000000000000000.timeindex  # sparse map: timestamp -> offset
00000000000005242880.log        # next segment, named by its first offset
00000000000005242880.index
00000000000005242880.timeindex
00000000000005242880.snapshot   # producer state (idempotence) snapshot
leader-epoch-checkpoint
```

[[fig:kSegments]]

Only the newest, **active** segment receives writes. A segment is closed ("rolled") when it reaches `segment.bytes` (1 GB by default) or `segment.ms` (7 days). Retention and compaction only ever act on closed segments, and deletion removes **whole segments**, so data can outlive `retention.ms` by up to a segment's age.

**Reading by offset**: binary-search the segment file names for the right segment, look up the nearest preceding entry in its sparse `.index`, and scan forward in the `.log` from that byte position. **Reading by time** (for example `offsetsForTimes` or Spark's `startingOffsetsByTimestamp`) uses the `.timeindex` the same way.

### Record batches

Producers send **record batches**, not single records. A batch shares a header (base offset, producer id and epoch, base sequence, attributes such as compression) and is compressed as one unit. The broker validates and appends the batch largely as received, and consumers fetch and decompress it. Kafka 4.0 removed the old v0/v1 message formats; everything uses the v2 batch format.

### Why Kafka is fast

1. **Sequential I/O.** Appends and sequential reads are fast even on spinning disks, and very fast on SSDs.
2. **The OS page cache.** Kafka does not keep its own cache. Recently written data sits in the operating system's page cache, and consumers that keep up read from memory. That is why brokers run with a modest JVM heap (around 6 GB is typical) and leave most RAM to the page cache.
3. **Zero-copy.** For plaintext connections, the broker uses `sendfile` to send file bytes from the page cache directly to the network socket, without copying them into the JVM.
4. **Batching and compression end to end.** Fewer, larger requests, compressed once by the producer.
5. **Partitioning.** Load spreads across brokers and disks, and consumers read partitions in parallel.

> **Interview:** "Why does enabling TLS reduce Kafka throughput?" Because zero-copy no longer applies: data must be read into the JVM to be encrypted before sending, which adds memory copies and CPU work.

### Durability without fsync per write

Kafka does not force each write to disk (`log.flush.*` settings are left at their defaults, which leave flushing to the OS). Instead, durability comes from **replication**: a write acknowledged with `acks=all` exists in the memory (page cache) of every in-sync replica on different machines. Losing acknowledged data would require all of those machines to fail before the OS flushes, which is far less likely than a single disk failure and much cheaper than synchronous fsync.

### Compaction in detail

With `cleanup.policy=compact`, background **cleaner threads** rewrite closed segments, keeping only the latest record for each key. The cleaner chooses partitions where the "dirty" (uncompacted) portion exceeds `min.cleanable.dirty.ratio`. Guarantees:

- consumers that keep up see every record;
- a consumer reading from the start sees at least the latest value for every key;
- offsets never change and order is preserved (compaction leaves gaps in offsets);
- tombstones (null values) are retained for `delete.retention.ms` so slow consumers can still see deletes.

`min.compaction.lag.ms` guarantees a minimum time before a record can be compacted away. `cleanup.policy=compact,delete` both compacts and enforces time-based retention.

### Tiered storage

With tiered storage (KIP-405, production-ready in Kafka 3.9), closed segments are copied to object storage (S3, GCS, ADLS) and deleted locally after a local retention period, while the full retention period applies to the remote copy. Brokers serve old data from remote storage transparently. This decouples retention from disk size: keep months of data without large disks, and recover or rebalance faster because less data lives on brokers. Kafka 4.3 adds the option for new followers to start fetching from the last tiered offset instead of copying the whole local log.

### How a request is processed

1. **Network threads** (`num.network.threads`, 3 by default) read requests from sockets and put them on a request queue.
2. **I/O threads** (`num.io.threads`, 8) take requests, append to logs or read from them, and produce responses.
3. Requests that must wait go to **purgatory**: a produce request with `acks=all` waits until followers have replicated it; a fetch request waits until `fetch.min.bytes` of data is available or `fetch.max.wait.ms` passes (long polling).
4. **Fetch sessions** (KIP-227) let followers and consumers send only changes to their partition list on each fetch, which matters when a broker hosts thousands of partitions.

Broker request metrics break latency into queue time, local time, remote time (waiting for followers) and response time, which tells you whether a slow cluster is CPU-bound, disk-bound or waiting on replication.

### Check yourself

::: check
?? What files make up a partition segment and what are they for?
The `.log` holds record batches; the sparse `.index` maps offsets to byte positions; the `.timeindex` maps timestamps to offsets; plus producer state snapshots and the leader epoch checkpoint for the partition.

?? Why can data live longer than `retention.ms`?
Retention deletes whole closed segments, and the active segment is never deleted, so records wait until their entire segment is past retention.

?? Why does Kafka rely on the page cache instead of its own cache?
It avoids duplicating data in JVM heap and GC overhead, survives broker restarts, and lets consumers that keep up read from memory.

?? How can Kafka be durable without fsync on every write?
Acknowledged writes are replicated to all in-sync replicas on different machines; losing them requires simultaneous failures before the OS flushes.

?? What does compaction guarantee to a consumer reading from the beginning?
At least the latest value for every key that has not been deleted, in offset order, with offsets unchanged.

?? What does tiered storage change operationally?
Old segments live in object storage, so retention no longer requires large broker disks and rebalancing or recovery moves less data.
:::

## On disk

The essentials of this area, one topic at a time.

### Partition directories, log segments (`.log`), offset index (`.index`), time index (`.timeindex`), producer snapshots, leader-epoch checkpoint

Each partition is a directory of segments. The `.log` file holds record batches; the sparse `.index` maps offsets to file positions; `.timeindex` maps timestamps to offsets.

### Segment rolling: `segment.bytes`, `segment.ms`

The active segment rolls when it reaches 1 GB or 7 days by default. Retention and compaction act only on closed segments.

### Retention: `retention.ms`, `retention.bytes`, deletion of whole segments

A segment is deleted only when all its records are past retention, so data can live slightly longer than configured.

### Log compaction: cleaner threads, dirty ratio, tombstones, `min.compaction.lag.ms`

Background cleaner threads rewrite segments, keeping the latest record per key. A record with a null value (tombstone) deletes the key.

### Compaction guarantees: latest value per key kept, offsets never change, order preserved; `delete.retention.ms` for tombstones; `cleanup.policy=compact,delete`

Consumers that keep up see every update; a new consumer sees at least the latest value per key. Tombstones are kept for `delete.retention.ms` so consumers can see deletes.

### Record batches and the v2 message format (v0/v1 removed in 4.0)

Producers send batches with shared headers, compressed as a unit. Kafka 4.0 removed the old v0 and v1 formats.

### Tiered storage (KIP-405, GA in 3.9): local vs remote log, follower fetch from tiered offset (4.3)

Older segments move to object storage while recent ones stay on local disk, decoupling retention from broker disk size.

## Why it is fast

The essentials of this area, one topic at a time.

### Sequential I/O and the OS page cache

Appends and sequential reads are fast even on disks, and Kafka relies on the operating system's page cache rather than its own cache.

### Zero-copy transfer with `sendfile`, and why it is lost when TLS is enabled (encryption happens in user space)

Without TLS the broker sends file data straight from page cache to the socket. With TLS the data must be copied into the JVM to be encrypted, costing CPU and throughput.

### Batching and compression end to end

Producers batch and compress; brokers store batches as they are; consumers decompress. Fewer, larger requests use the network efficiently.

### Partitioning for parallelism

Partitions spread load across brokers and allow many consumers to read in parallel.

### Durability through replication rather than fsync per write (`log.flush.*` left at defaults)

Kafka acknowledges writes once replicated to in-sync replicas, not when flushed to disk; replication protects against a single machine losing unflushed data.

### Small JVM heap, large page cache: how broker memory is sized

Brokers typically use a modest heap (around 6 GB) and leave the rest of RAM to the page cache, which serves most consumer reads.

## Broker request path

The essentials of this area, one topic at a time.

### Network (processor) threads, request queue and I/O (handler) threads: `num.network.threads`, `num.io.threads`

Network threads (3 by default) read requests from sockets into a queue; I/O threads (8 by default) process them and write to the log.

### Request purgatory: delayed produce for `acks=all` and delayed fetch for long polling

Requests that must wait, such as a produce waiting for replication or a fetch waiting for data, park in purgatory until satisfied or timed out.

### Fetch sessions for incremental fetch requests (KIP-227)

Followers and consumers send only changes to their partition list instead of the whole list each time, which scales to many partitions.

### Controller vs broker responsibilities in KRaft

Controllers manage metadata and leader elections; brokers store data and serve clients, receiving metadata changes from the controller log.

### Request latency breakdown metrics: queue, local, remote, response times

Kafka exposes where request time goes, for example remote time high means waiting for followers.
