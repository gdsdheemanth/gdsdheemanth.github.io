This section is for engineers who can already explain what a topic, a partition and a consumer group are and who now want to know what a broker actually does with a record once it arrives: which files it writes, why reads and writes are cheap, how long data really lives, and where a request spends its time inside the broker. It assumes the log, leader and follower model from [Kafka architecture fundamentals](#kbasics) and does not repeat it. The material targets Kafka 4.x, which runs only in KRaft mode, so nothing here depends on ZooKeeper. Replication, the high watermark and acknowledgements are covered in the next section, [Replication, durability and KRaft](#krepl); producer and consumer tuning follows in [Producers](#kprod) and [Consumers](#kcons).

**What you will be able to do afterwards**

- Draw the directory of one partition replica, name every file in it and say what each file is for, and trace a read at a given offset or timestamp through the indexes.
- Explain exactly when data is deleted, why it can outlive `retention.ms`, and size the three settings (`segment.bytes`, `segment.ms`, retention) for a topic.
- Describe the v2 record batch, where compression happens, and what the broker does and does not do to a batch it receives.
- Walk through log compaction: what the cleaner reads and writes, what a consumer is guaranteed, how tombstones expire, and which memory limit caps the number of keys.
- Explain tiered storage (KIP-405): the local and remote log, the two retention clocks, what a remote read costs, and how a new follower can skip copying tiered data.
- Explain why Kafka is fast (sequential I/O, page cache, zero-copy, batching), why TLS costs throughput, how to size broker memory, and where to look when a request is slow.

**The mental model.** A partition replica is a directory of immutable files plus one file that is still growing. Everything Kafka does with storage follows from that: appends go to the end of the newest file, reads find a position through a small index and then read sequentially, deletion drops whole files, and compaction rewrites old files into new ones. The broker keeps almost no cache of its own, because the operating system's page cache holds recently written and recently read bytes and the kernel can ship them to a socket without the JVM touching them. On top of that sits a small pipeline of threads that accepts requests, runs them against the log and parks the ones that must wait for other events. Learn the files, learn the thread pipeline and the rest of the section is detail.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## What is on disk

Storage in Kafka is deliberately boring. A partition is a directory, a directory is a list of segment files, and a segment is a pair of a data file and a couple of small indexes. This group covers that layout and the three jobs the broker does on it over time: it rolls and deletes segments for retention, it rewrites them for compaction, and optionally it moves old ones to remote storage. It also covers what a record looks like inside a segment, because the batch format explains both the compression story and several performance properties later in the section.

Keep one rule in mind throughout: background work operates on whole segments, and the active segment gets special treatment. The active segment is written by the request threads, is never compacted and is never uploaded to remote storage. It can be deleted by retention only when every record in it has expired (in a test on Kafka 4.4.0 the broker rolled and then deleted a quiet topic's expired active segment), which in practice means it survives for as long as new records keep arriving. Most of the surprises people meet in production (data kept longer than configured, compaction that seems not to run, tiered data that is not yet remote) come from that rule.

### Segments, indexes and retention

::: plain
Think of a partition as a very long paper roll that is cut into chapters. New writing always goes on the last chapter; when it is full, the broker closes it, starts a new chapter, and writes a small table of contents for the old one. Throwing data away means shredding whole old chapters, never single lines.
:::

[[fig:kSegments]]

[[fig:kLog]]

Each partition replica lives in the directory `<log.dirs>/<topic>-<partition>/`, for example `/var/kafka-logs/orders-3/`. Inside, the log is split into **segments**. Every segment is named by the offset of its first record, zero padded to 20 digits, and is made of several files that share that name:

```text
00000000000005242880.log        record batches, appended sequentially
00000000000005242880.index      sparse map: offset -> byte position in .log
00000000000005242880.timeindex  sparse map: timestamp -> offset
00000000000005242880.snapshot   producer state at that offset (idempotence)
00000000000005242880.txnindex   aborted transactions (only when there are any)
leader-epoch-checkpoint         epoch -> start offset history
partition.metadata              the topic id
```

The **active** segment is the only one that receives appends. The broker closes ("rolls") it and opens a new one when the segment reaches `segment.bytes` (1 GiB by default), or when it is older than `segment.ms` (7 days by default), or when its index is full (`segment.index.bytes`, 10 MiB). The roll check runs when a record is appended, so a quiet segment that has passed `segment.ms` is rolled by the next append. Kafka 4.0 raised the minimum allowed `segment.bytes` from 14 bytes to 1 MiB (KIP-1030). Rolling on time matters for low-volume topics: without `segment.ms` a slowly filling topic would keep one giant active segment, and old records in it would only expire after its newest record had. `segment.jitter.ms` (default 0) spreads the roll times so that many partitions created together do not all roll at once.

**Finding a record by offset.** The `.index` is *sparse*: the broker adds an entry for a batch only when at least `index.interval.bytes` (4096) bytes have been appended since the previous entry, so there is at most one entry per 4 KiB and never one per record. In a test with 16 KiB producer batches the 1 MiB segments had 63 entries each (504 bytes), one per batch. Each entry is 8 bytes (a 4-byte offset relative to the segment base and a 4-byte file position). A read at offset N does three small steps: binary-search the in-memory list of segment base offsets for the last base that is at most N; binary-search that segment's index for the last entry at most N; then scan the `.log` forward from that byte position until it reaches N. The scan is at most a few kilobytes, and those bytes are about to be sent to the client anyway.

[[fig:kstorage_lookup]]

**Finding a record by time.** The `.timeindex` holds 12-byte entries (an 8-byte timestamp and a 4-byte relative offset). A lookup such as the consumer's `offsetsForTimes`, or Spark's `startingOffsetsByTimestamp` in the Kafka source, finds the first entry whose timestamp is at least the target, takes its offset, and continues through the offset index. Timestamps are the producer's `CreateTime` by default; with `message.timestamp.type=LogAppendTime` the broker stamps each record on arrival, which makes the time index monotonic and the lookup reliable if producer clocks are wrong.

Both index files are preallocated to their maximum size, memory-mapped, and trimmed to their real size when the segment is rolled. Each open segment therefore costs file descriptors and one or more memory mappings. A broker with tens of thousands of partitions must have `ulimit -n` and `vm.max_map_count` raised, or it fails in surprising ways.

**Retention.** `retention.ms` (7 days by default, set broker-wide by `log.retention.hours=168`) and `retention.bytes` (`-1`, unlimited, applied **per partition**, not per topic) are checked by a background task every `log.retention.check.interval.ms` (5 minutes). A segment is eligible only when it is closed and its *newest* record is older than `retention.ms`, or when removing it keeps the partition under `retention.bytes`. The broker deletes whole segments, first renaming the files with a `.deleted` suffix and removing them after `file.delete.delay.ms` (60 seconds). The earliest readable offset, the **log start offset**, then moves forward. A consumer positioned before it gets an out-of-range error and follows `auto.offset.reset`.

The consequence worth memorising: data can outlive `retention.ms` by up to the segment's age, because a segment cannot be deleted until its last record has expired, and a segment that is still being written keeps receiving fresh records. In a test on Kafka 4.4.0 with `retention.ms=20000`, a topic that received one record every 10 seconds kept every record for the more than six minutes of writing (the broker log showed no deletion at the retention check during that time), and the whole segment was rolled and deleted at the first check after the writes stopped. With 1 GiB segments on a topic that receives 10 MB per hour, a segment takes about 4.3 days to fill (1024 MB divided by 10 MB per hour is about 102 hours), so with "7 day retention" its oldest record can be kept for about 11 days (4.3 + 7). If the segment filled only at `segment.ms` (7 days), that would be 14 days.

> **Pitfall:** Lowering `retention.ms` on a topic and expecting space back immediately. Nothing happens until the next retention check, and the active segment is only removed once every record in it has expired. If the disk is full right now, a smaller `segment.ms` rolls the segment on the next append and lets retention take it.

> **Tip:** Size segments to the retention. A common pattern is `segment.bytes` such that a partition produces roughly a handful of segments per retention window, so that deletion is smooth and the number of open files stays modest. Very small segments (a few MB) multiply file descriptors, index mappings and checkpoint work; very large ones delay deletion and compaction.

::: deeper
**Class map.** In the broker source (the `storage` and `core` modules of `apache/kafka`) a partition's log is `UnifiedLog`, the successor of the old `Log` class. It owns a sorted map of `LogSegment` objects; each `LogSegment` holds a `FileRecords` (the `.log`), an `OffsetIndex`, a `TimeIndex` and a `TransactionIndex`. Retention runs from `LogManager`'s scheduled cleanup (`cleanupLogs`). The Japila book page on `LogSegment` (written against Kafka 3.6, the last ZooKeeper-era layout) is still accurate for the segment structure; the controller-related pages are not.

**Checkpoints.** Besides the files in each partition directory, the broker keeps per log-directory checkpoint files: `recovery-point-offset-checkpoint` (the offset up to which data is known flushed), `log-start-offset-checkpoint`, `replication-offset-checkpoint` (the high watermark per partition) and `cleaner-offset-checkpoint` (where compaction last stopped). After an *unclean* shutdown the broker re-validates every segment from the recovery point onwards, checking CRCs and rebuilding indexes; this is why a crashed broker takes much longer to restart than one that shut down cleanly, and why `num.recovery.threads.per.data.dir` matters for brokers with many partitions.

**Producer snapshots.** The `.snapshot` file stores, for each producer id, its epoch, last sequence numbers and last offset, so that after a restart or a leader change the new leader can still reject duplicate batches from an idempotent producer. A snapshot is written when a segment rolls and is deleted together with its segment, and the broker forgets producer ids after `producer.id.expiration.ms` (1 day by default); transactional ids expire after `transactional.id.expiration.ms` (7 days).

**Leader-epoch checkpoint.** Each line maps a leader epoch to the first offset written under it. A follower that was ahead of a new leader asks "what is the end offset of epoch N?" and truncates to the answer. This is what replaced truncation to the high watermark, which could lose or diverge data; the full story is in [Replication, durability and KRaft](#krepl).

**Time-based retention uses the largest timestamp in a segment**, tracked in the time index. A record with a timestamp in the future (a bad producer clock) can therefore pin an entire segment, and everything in it, past `retention.ms`. Since Kafka 4.0 the limit is bounded for `CreateTime` topics: `message.timestamp.after.max.ms` defaults to 1 hour (KIP-1030), and a broker on 4.4.0 rejected a record stamped two hours ahead with `INVALID_TIMESTAMP` while accepting one stamped 30 minutes ahead. A bad clock can now delay deletion by at most about an hour on such a topic, but it still pins a segment on older brokers or when the limit is raised. Seeing disk usage that never falls on one topic while others expire is the classic symptom.

**DeleteRecords.** The admin API `deleteRecords` simply advances the log start offset; the segments below it are then removed by the normal cleanup path. It is the supported way to cut a topic at a known offset without changing retention.

> **Interview:** "A topic has `retention.ms` of 1 day but data from three days ago is still readable. Why?" A strong answer: retention works on whole segments, and a segment is deleted when its newest record is older than the retention. If the topic has low volume but is still being written, the active segment may span days and has not rolled, because `segment.bytes` is 1 GiB and `segment.ms` is 7 days, and it always holds a recent record. The fix is a smaller `segment.ms` (for example a few hours), after which the old segment is rolled and the next retention check, which runs every five minutes, removes it. Mention the other cause too: a record with a future timestamp keeps its segment alive, since retention uses the largest timestamp (limited to one hour ahead by default since 4.0).
:::

::: check
?? Name the files of a closed segment and the job of each.
`.log` holds record batches, `.index` maps relative offsets to byte positions (sparse, about one entry per 4 KiB), `.timeindex` maps timestamps to offsets, `.snapshot` stores producer state, `.txnindex` lists aborted transactions. The partition directory also holds `leader-epoch-checkpoint` and `partition.metadata`.

?? A consumer asks for offset 5,300,120. Describe the lookup.
Binary-search segment base offsets for the segment whose name is the greatest value at most 5,300,120, binary-search its sparse `.index` for the nearest entry at or below the target, then scan the `.log` forward from that byte position to the exact record.

?? Why can a record survive for longer than `retention.ms`, and what two settings control how much longer?
Retention deletes whole segments, and only when the newest record in the segment has expired, so a record waits for its whole segment (including the active one while new records keep arriving). `segment.bytes` (1 GiB) and `segment.ms` (7 days) decide when the active segment rolls and therefore how long that wait can be.
:::

::: resources
- Docs: [Kafka implementation](https://kafka.apache.org/43/implementation/) · official description of the log, segments, indexes and message format
- Book: [The Internals of Apache Kafka](https://books.japila.pl/kafka-internals/) · Jacek Laskowski's guided tour of the broker source
- Book: [The Internals of Apache Kafka: LogSegment](https://books.japila.pl/kafka-internals/log/LogSegment/) · documents Kafka 3.6 (ZooKeeper era)
- Docs: [Topic configuration reference](https://kafka.apache.org/documentation/#topicconfigs) · defaults for `segment.*`, `retention.*`, `file.delete.delay.ms`
- Repo: [apache/kafka storage module](https://github.com/apache/kafka/tree/trunk/storage/src/main/java/org/apache/kafka/storage/internals/log) · `LogSegment`, `OffsetIndex`, `TimeIndex`, `LogSegments`
:::

### Record batches and compression

::: plain
Kafka never ships single letters; it ships envelopes. An envelope has one address block on the front and many letters inside, and the whole envelope can be vacuum-packed (compressed) before it goes in the mail. The broker files the envelope exactly as it arrived and the reader unpacks it.
:::

The unit of transfer and storage in Kafka is the **record batch**. Kafka 4.0 removed the legacy v0 and v1 message formats, so every log on a 4.x broker uses the v2 format introduced in 0.11 (the one that added headers, idempotence and transactions). A v2 batch has a fixed 61-byte header followed by the records:

| Header field | Purpose |
|---|---|
| `baseOffset` | Offset of the first record; the broker assigns it on append |
| `batchLength`, `magic` (2), `crc` | Size, format version and a CRC32C over everything after the CRC field |
| `partitionLeaderEpoch` | Leader epoch that wrote the batch; feeds the epoch checkpoint |
| `attributes` | Low 3 bits: compression codec (0 none, 1 gzip, 2 snappy, 3 lz4, 4 zstd). Further bits: timestamp type, transactional, control batch |
| `lastOffsetDelta`, `baseTimestamp`, `maxTimestamp` | Record count span and time range, used by the time index and retention |
| `producerId`, `producerEpoch`, `baseSequence` | Idempotence and transaction identity; used for duplicate detection |
| `recordsCount` | Number of records that follow |

Individual records inside carry only small variable-length deltas (offset delta, timestamp delta), plus key, value and headers. That is why batching saves space: the fixed header cost is paid once per batch, and timestamps and offsets shrink to a few bytes per record.

**Where compression happens.** The producer compresses a whole batch as one unit, so the compression ratio improves with batch size: a batch of 500 similar JSON records compresses far better than 500 separate ones. The broker does not decompress to store; with the default topic and broker `compression.type=producer` it keeps the batch with the codec the producer chose. If the topic is set to a specific codec that differs from the producer's, the broker must decompress and recompress, and that costs CPU on the leader. The consumer decompresses on read. Net effect: compression cost lands on clients, and the broker, the network and the disk all move and store fewer bytes. Replication traffic benefits too, since followers fetch the same compressed batches.

| Codec | Typical trade-off |
|---|---|
| `none` | No CPU cost, largest on disk and on the wire |
| `lz4` | Very fast, moderate ratio; a common default choice for latency-sensitive paths |
| `snappy` | Fast, moderate ratio; similar to lz4 |
| `zstd` | Best ratio at moderate CPU; configurable level with the producer's `compression.zstd.level` (gzip and lz4 have `compression.gzip.level` and `compression.lz4.level`) |
| `gzip` | Good ratio, highest CPU cost; usually the slowest |

Treat these as qualitative: real ratios depend on payload shape, so benchmark with your own data before committing. Text-like data (JSON, logs) compresses well; already compressed or encrypted payloads do not, and compressing them only burns CPU.

**Batching end to end.** The producer's accumulator groups records per partition until `batch.size` (16384 bytes) is full or `linger.ms` has passed (5 ms by default in Kafka 4.0 and later, 0 before). Larger batches mean fewer requests, fewer index entries per byte, better compression and higher throughput, at the price of a few milliseconds of latency. On the broker the batch is validated (CRC, sizes against `max.message.bytes`, ordering and sequence checks for idempotent producers), given offsets, and appended. On the consumer side, `fetch.min.bytes` and `fetch.max.wait.ms` do the equivalent grouping, so that the broker returns many batches per response. The tuning of both sides is covered in [Producers](#kprod) and [Consumers](#kcons).

> **Pitfall:** Raising `max.message.bytes` only on the topic. The limit applies to the compressed batch size, and the producer's `max.request.size`, the broker's `replica.fetch.max.bytes` and the consumer's `max.partition.fetch.bytes` must all allow it too. Oversized batches fail at the weakest link, often on replication or consumption rather than on produce.

> **Tip:** Compression is nearly free throughput for text. Set it on the producer (not the topic) so the broker keeps batches as they are, and keep `linger.ms` at a few milliseconds so batches are big enough to compress well.

::: deeper
**Offsets inside batches.** Because only the first field of the header is the base offset, the broker can assign offsets to a batch by overwriting that single 8-byte field, without rewriting the records. Record-level offsets are base plus the delta. This is also why a fetch can return a batch that begins *before* the requested offset (the consumer then skips the earlier records client-side), and why the index points at batch boundaries rather than individual records.

**Compaction and batches.** When the cleaner rewrites a segment, it can drop records from within a batch and keep the batch's original base offset and header fields, which is why gaps appear. A batch is never fully removed while it is the last batch of its producer in the log: the broker keeps empty batches so that the sequence number of the latest write per producer is not lost.

**Control batches.** Transaction commit and abort markers are written as batches with the control flag set. Consumers never see them as data, but they occupy offsets, which is why offsets in a transactional topic have gaps even without compaction. See the transactions section for the semantics.

**Down-conversion is gone.** Before 4.0, a fetch from a client that only understood an older message format forced the broker to convert batches in the JVM, which also made zero-copy impossible for that response. With v0 and v1 removed there is a single format on disk and on the wire, so this cost disappears; clients old enough to need the legacy formats cannot connect to a 4.x broker.

**Producer defaults changed in 4.0.** `linger.ms` moved from 0 to 5 (KIP-1030 changed this and several broker defaults and limits). If a benchmark that was run against a 3.x client shows different latency or batch sizes, check this first.

> **Interview:** "Where should you configure compression, producer or topic, and why?" Model answer: on the producer. The producer compresses whole batches once, the broker stores them as received (`compression.type=producer` is the default) and followers and consumers get the same compressed bytes, so only the clients pay the CPU. A topic-level codec that differs from the producer's makes the leader decompress and recompress every batch, which burns broker CPU and can make the broker the bottleneck. Pick the codec by data: lz4 or zstd for most text, none for already compressed payloads, and always test with real data because ratio depends on the content.
:::

::: check
?? What is in a v2 record batch header and why does it make batching cheap?
Base offset, length, magic, CRC, leader epoch, attributes (compression, transactional, control), offset and timestamp ranges, producer id, epoch and base sequence, and record count. The header is paid once per batch while records carry only small deltas, so larger batches have a lower per-record overhead.

?? Does the broker decompress batches to store them?
Not with the default `compression.type=producer`: it validates the batch and assigns the base offset, then stores it unchanged. It recompresses only if the topic sets a codec different from the one the producer used.

?? What happened to the v0 and v1 message formats?
Kafka 4.0 removed them. Every log is v2, so there is no down-conversion for old clients and zero-copy is not lost to format conversion.
:::

::: resources
- Docs: [Kafka protocol: record batch](https://kafka.apache.org/protocol#protocol_recordbatch) · exact field layout of the v2 format
- Docs: [Message format in the Kafka implementation page](https://kafka.apache.org/43/implementation/) · batch, record and CRC description
- Docs: [Producer configuration reference](https://kafka.apache.org/documentation/#producerconfigs) · `batch.size`, `linger.ms`, `compression.type`, `compression.zstd.level`
- Spec: [KIP-98: Exactly Once Delivery and Transactional Messaging](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · introduced the v2 format and its header fields
- Spec: [KIP-1030: Change constraints and default values for various configurations](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1030%3A+Change+constraints+and+default+values+for+various+configurations) · the 4.0 default changes, including `linger.ms`
:::

### Log compaction

::: plain
Imagine a contact book where every time a friend moves you write the new address on a fresh page instead of erasing the old one. Compaction is the tidy-up that later throws away the superseded pages, so each friend keeps only their latest address. Pages keep their original page numbers, so there are gaps.
:::

Retention by time answers "keep the last N days". Many topics need a different promise: "keep the latest value for every key, forever". Examples are the `__consumer_offsets` and `__transaction_state` internal topics, Kafka Streams changelog topics, and any topic used as a table of current state. With `cleanup.policy=compact`, the broker keeps at least the last record for each key and discards older ones in the background. Records with a null key are not allowed in a compacted topic.

[[fig:kstorage_compact]]

**How the cleaner works.** A pool of cleaner threads (`log.cleaner.threads`, 1 by default; `log.cleaner.enable` is true) repeats this loop:

1. Pick the partition with the highest **dirty ratio**: bytes in the uncleaned "head" divided by total log bytes, excluding the active segment. A partition is a candidate only when the ratio is at least `min.cleanable.dirty.ratio` (0.5 by default) or when `max.compaction.lag.ms` forces it.
2. Scan the dirty head and build an **offset map** from key hash to the latest offset seen. The map lives in the buffer `log.cleaner.dedupe.buffer.size` (128 MiB by default, shared by the threads). Each entry takes 24 bytes (a 16-byte hash and an 8-byte offset) and the buffer is filled to a load factor of 0.9, so one pass covers about five million distinct keys with defaults. If the head holds more keys, the cleaner handles the oldest part of the head first and continues in later passes.
3. Re-read the clean and dirty segments in order and copy a record forward only if the map shows no later offset for its key (or the key is not in the map). Output goes to a new `.cleaned` segment, small neighbouring segments are merged up to `segment.bytes`, and the result atomically replaces the originals through a `.swap` step before the old files are deleted.
4. Record progress in `cleaner-offset-checkpoint`.

The guarantees that follow, and that you should be able to recite:

- A consumer that keeps up with the head of the log sees **every** record, because the head is not compacted yet.
- A consumer that reads from the start sees at **least the final value** for every key, in offset order.
- **Offsets never change and order is preserved.** Compaction leaves gaps in the offset sequence; a fetch at a removed offset simply returns the next surviving record.
- Only closed segments are compacted, never the active one. A quiet compacted topic with a 1 GiB active segment may therefore hold a lot of obsolete data; lower `segment.ms` to bound it.

**Deletes and tombstones.** To delete a key, produce a record with that key and a null value, called a **tombstone**. Compaction removes the earlier values and keeps the tombstone for `delete.retention.ms` (24 hours by default) so that slow consumers reading the log still get to see the delete before it disappears. After that window a later pass removes the tombstone, and the key is gone entirely. The same setting governs how long transaction markers are kept in a compacted log. A consumer that is offline longer than `delete.retention.ms` and then resumes from an old offset can miss deletes, so it must rebuild state from the beginning.

**Controlling timing.** `min.compaction.lag.ms` (0 by default) guarantees a record is not compacted away for at least that long, which gives readers a window to see intermediate values. `max.compaction.lag.ms` (effectively unlimited by default) is the opposite bound: a record that has been dirty longer than this makes the log eligible regardless of the dirty ratio, which is how you meet a "delete within 24 hours" privacy requirement. With `cleanup.policy=compact,delete` the topic is both compacted and subject to `retention.ms` and `retention.bytes`, so very old keys are eventually dropped even if never updated.

> **Pitfall:** Treating compaction as a delete mechanism with a deadline. It runs on a best-effort schedule driven by the dirty ratio, one thread by default, and skips the active segment. If you must prove a key is gone by a date, set `max.compaction.lag.ms` and `segment.ms` together and monitor the cleaner.

> **Tip:** For a high-cardinality compacted topic (more than a few million live keys per partition tail), raise `log.cleaner.dedupe.buffer.size` and `log.cleaner.threads`, and watch the cleaner metrics such as `max-dirty-percent` and `max-clean-time-secs` under `kafka.log:type=LogCleanerManager` and `kafka.log:type=LogCleaner`.

::: deeper
**The cleaner thread can die.** If it hits an unexpected error, for example a corrupt batch or a record too large for the I/O buffer, the thread stops and the log is marked uncleanable; compaction on other partitions may continue but this one silently stops shrinking. The symptom is disk usage growing on a compacted topic and a nonzero `uncleanable-partitions-count` metric. Check broker logs for `kafka-log-cleaner-thread` errors.

**Source map.** In current trunk these are Java classes in the `storage` module (package `org.apache.kafka.storage.internals.log`): `LogCleaner` and its inner `CleanerThread` drive the loop, a `Cleaner` does the copy, `LogCleanerManager` chooses what to clean and keeps the checkpoint, and the key-hash map is `SkimpyOffsetMap`, named for its lossy simplicity: it stores a hash only, so two keys with the same 16-byte hash would be confused, which is considered negligible.


**Not supported with tiered storage.** Topics with `cleanup.policy=compact` cannot enable remote storage; see the next topic.

**Cost.** Compaction rewrites data, so it competes with produce and fetch for disk bandwidth and page cache. Throttle with `log.cleaner.io.max.bytes.per.second`; keep an eye on it during bulk loads when many segments suddenly become dirty.

> **Interview:** "A user's profile topic is compacted, but a consumer that starts fresh still sees three versions of the same key. Is that a bug?" No. Compaction only guarantees the latest value is kept, not that older ones are gone: the dirty head, the active segment and records inside `min.compaction.lag.ms` are not yet compacted, and the cleaner runs only when the dirty ratio reaches 0.5. A reader must always treat the last value per key it sees as the truth, and treat a null value as a delete. If they need stricter timing, set `max.compaction.lag.ms` and a smaller `segment.ms`.
:::

::: check
?? What does a consumer reading a compacted topic from offset 0 see?
At least the latest value for every key that has not been deleted, in offset order, with the original offsets (so there are gaps). Updates still in the uncompacted head are also visible.

?? How does a delete work in a compacted topic, and how long does it linger?
Produce the key with a null value (tombstone). Older values are compacted away; the tombstone itself stays for `delete.retention.ms` (24 hours by default) and is then removed on a later pass.

?? What limits how many keys one cleaning pass can handle?
The dedupe offset map in `log.cleaner.dedupe.buffer.size` (128 MiB by default): 24 bytes per entry at 0.9 load, so about five million keys per pass. Larger heads are cleaned over several passes.
:::

::: resources
- Docs: [Log compaction in the Kafka design](https://kafka.apache.org/43/design/design/) · guarantees, tombstones and cleaner details
- Docs: [Kafka implementation: log compaction](https://kafka.apache.org/43/implementation/) · cleaner steps and file layout
- Docs: [Topic configuration reference](https://kafka.apache.org/documentation/#topicconfigs) · `cleanup.policy`, `min.cleanable.dirty.ratio`, `delete.retention.ms`, `min`/`max.compaction.lag.ms`
- Repo: [LogCleaner.java](https://github.com/apache/kafka/blob/trunk/storage/src/main/java/org/apache/kafka/storage/internals/log/LogCleaner.java) · cleaner threads and the copy loop
:::

### Tiered storage

::: plain
A broker's local disks are like the shelves in a shop: fast to reach but limited. Tiered storage adds a warehouse out the back. Recent stock stays on the shelves; older stock moves to the warehouse and is fetched when someone asks for it. Customers ask the same counter either way.
:::

Local disks force a trade-off: keep more history and you buy bigger brokers; keep less and replays become impossible. **Tiered storage**, specified in KIP-405 and declared production-ready in Kafka 3.9, splits each partition's log into a **local log** on broker disks and a **remote log** in external storage. After a segment is closed, a broker uploads it to remote storage. Retention then runs on two independent clocks: the **total** retention (`retention.ms`, `retention.bytes`) applies to local plus remote data together, and the **local** retention (`local.retention.ms`, `local.retention.bytes`, both defaulting to `-2`, meaning "same as total") says how long a segment stays on broker disks after it has been uploaded.

You enable it in two places. Cluster-wide, set `remote.log.storage.system.enable=true` on brokers and configure a **RemoteStorageManager** (`remote.log.storage.manager.class.name`), which moves segment and index files to and from your store. Kafka ships the interface and a topic-based **RemoteLogMetadataManager** (the default, which keeps metadata about uploaded segments in an internal topic `__remote_log_metadata`) but not a production storage backend; you supply or choose a plugin for MinIO or other S3-compatible storage, HDFS or Google Cloud Storage. Per topic, set `remote.storage.enable=true`, then choose a short `local.retention.ms` and a long `retention.ms`.

**What the paths look like.**

- *Write path:* unchanged. Producers write to the leader's active segment, followers replicate it as before. A leader-side task (`RemoteLogManager`, running every `remote.log.manager.task.interval.ms`) copies closed segments, with their indexes and producer snapshot, to remote storage once they are below the last stable offset, then records the upload in the metadata topic.
- *Read path, recent data:* served from local disk and page cache as always.
- *Read path, old data:* a fetch for an offset below the local log start offset is handed to a separate **remote fetch** thread pool and parks in purgatory, so it does not block the regular request threads. The broker pulls the required range from object storage, which costs tens to hundreds of milliseconds of latency instead of microseconds and uses network egress from the store. Zero-copy and the page cache help far less here.
- *Deletion:* the leader deletes remote segments when the total retention expires, and deletes local copies once the local retention has passed (and only after upload).

The payoff is operational: retention is no longer tied to disk size, brokers hold only hot data (so they can be smaller and cheaper), and recovery and rebalancing move far less data because a new replica only needs the local part of the log. The cost is a slower tail for catch-up consumers, an extra system to run, and constraints: compacted topics are not supported, and an uploaded segment is a copy that cannot be edited.

> **Pitfall:** Expecting tiering to relieve a hot partition. The newest data is, by design, still on local disks and in the page cache of the leader. Tiering shrinks the cold tail, not the write path. Set local retention to cover at least the window your normal consumers and replication catch-up need.

> **Tip:** Make `local.retention.ms` long enough that real-time consumers and follower catch-up after a restart never reach remote storage in normal operation, and watch the remote read rate to tell if a batch job is thrashing the store.

::: deeper
**Follower fetch from the tiered offset (KIP-1023).** Without it, a brand new follower copies the leader's whole local log before it can join the in-sync set, even though most of it already exists remotely. KIP-1023 lets an empty follower ask for the earliest offset that has *not yet been uploaded* (a new ListOffsets timestamp), build the remote-log auxiliary state for everything below it, and start fetching from there; the KIP estimates this can cut the data to copy substantially. It was added in Kafka 4.3 (together with version 11 of the ListOffsets API, which carries the new timestamp) and is controlled by the dynamic broker config `follower.fetch.last.tiered.offset.enable` (a boolean, `false` by default). In the 4.4.0 source it applies only to an empty follower of a tiered topic that is not compacted. Kafka 4.4 also added `remote.copy.lag.ms` and `remote.copy.lag.bytes` (KIP-1241), which let a topic delay the upload of a closed segment; the default of 0 keeps uploads immediate.

**Turning tiering off.** KIP-950 added the ability to disable tiered storage on a topic after enabling it. The topic configs `remote.log.copy.disable` and `remote.log.delete.on.disable` control whether new copying stops and whether remote data is deleted when remote storage is disabled; read the migration notes before using them in production.

**Failure modes.** If the remote store is unavailable, uploads stall and local segments cannot be deleted by local retention (they are kept because they are not safely remote yet), so broker disks fill. Alert on the lag between the last closed segment and the last uploaded one. If the remote store is slow, catch-up consumers see higher fetch latency but live consumers are unaffected, because remote fetches run on their own thread pool.


> **Interview:** "When would you not use tiered storage?" A strong answer: for compacted topics (unsupported); for workloads that mostly read old data with tight latency requirements, because each remote read is slower than a local read; when you cannot operate a reliable object store with good throughput close to the brokers; and for small clusters where disks are cheap relative to the operational overhead. It shines when retention is weeks to months, consumers are mostly near the head, and you want to scale storage independently of compute.
:::

::: check
?? What are the two retention clocks with tiered storage?
Total retention (`retention.ms`/`retention.bytes`) covers local plus remote data; local retention (`local.retention.ms`/`local.retention.bytes`, default `-2` meaning the same as total) says how long a segment stays on broker disks after upload.

?? Which segments are uploaded, and what happens when a consumer reads tiered data?
Only closed segments (the active segment is never uploaded). A fetch below the local log start offset is served by a remote-read thread pool from the object store, adding latency, while local reads are unaffected.

?? What does KIP-1023 change for a new follower?
It lets an empty follower start fetching from the earliest not-yet-uploaded offset instead of the leader's whole local log, so it copies much less data and joins the in-sync replicas sooner. The switch is `follower.fetch.last.tiered.offset.enable` (default `false`).
:::

::: resources
- Spec: [KIP-405: Kafka Tiered Storage](https://cwiki.apache.org/confluence/display/KAFKA/KIP-405%3A+Kafka+Tiered+Storage) · the design: local and remote log, RSM and RLMM plugins
- Spec: [KIP-1023: Follower fetch from tiered offset](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1023%3A+Follower+fetch+from+tiered+offset) · new follower bootstraps from the last tiered offset
- Spec: [KIP-950: Tiered Storage Disablement](https://cwiki.apache.org/confluence/display/KAFKA/KIP-950%3A++Tiered+Storage+Disablement) · disabling tiering on a topic
- Docs: [Kafka tiered storage operations](https://kafka.apache.org/documentation/#tiered_storage) · configs and limitations
:::

## Why it is fast, and how a request is served

The storage layout explains most of Kafka's speed. This group puts the pieces together as one performance argument, then follows a single request through the broker's thread pipeline, because the same design decisions (do little work per request, never block a thread on a slow event, let the kernel move bytes) show up in both.

### Why Kafka is fast

::: plain
A delivery van is fast not because the driver is quick but because the route is a straight road, the parcels are already boxed and the loading bay is next to the road. Kafka writes in a straight line on disk, ships pre-boxed batches and lets the operating system load them straight onto the network.
:::

Kafka's throughput comes from a handful of choices that all reduce work per byte.

1. **Sequential I/O.** Appends go to the end of one file and consumers read forward. Sequential access is efficient on spinning disks and excellent on SSDs, because the drive and the kernel can read ahead and write back in large runs. Random access is avoided by design: the indexes exist only to find the start of a sequential read.
2. **The page cache instead of an application cache.** The broker does not cache records on the JVM heap. A write lands in the kernel's page cache and is flushed to disk later by the kernel. A consumer that is close to the head reads the same pages from memory. This avoids storing data twice, avoids garbage collection over huge heaps, and the cache survives a broker process restart.
3. **Zero-copy.** For plaintext listeners the broker serves a fetch with `FileChannel.transferTo`, which maps to the `sendfile` system call: the kernel copies from page cache to the socket without passing the bytes through the JVM. Fewer copies, no heap churn, much less CPU.
4. **Batching and compression everywhere.** Producers send batches, replication moves batches, and consumers fetch batches, so syscalls, network packets and index lookups are amortised over many records (see the batch topic above).
5. **Partitioning.** A topic is spread over partitions and brokers, so disks, NICs and consumer threads work in parallel. A partition is also the unit of ordering, so parallelism is bought with fewer ordering guarantees.

[[fig:kstorage_zerocopy]]

**Why TLS costs throughput.** Encryption happens in user space (the JVM's TLS engine), so with an SSL or SASL_SSL listener the broker has to read the bytes into the heap, encrypt them and write them back to the socket. The `sendfile` shortcut is gone, copies and CPU cost per byte rise, and GC pressure grows. The effect is typically visible as lower per-broker throughput and higher CPU on the fetch path. Plan capacity for it, keep plaintext only on trusted segments if your threat model allows that, or terminate TLS elsewhere only when that is acceptable.

**Durability without fsync per write.** The log flush settings (`log.flush.interval.messages`, `log.flush.interval.ms`) are effectively unlimited by default, so Kafka leaves flushing to the kernel, apart from flushing on segment roll and on clean shutdown. Kafka is not unsafe because of that: an `acks=all` write is acknowledged only after every in-sync replica, on different machines, has appended it in memory. Losing it requires all of those machines to fail before any of them flushed. Replication gives better durability per unit of latency than an fsync on one disk. The settings that bound the risk (`min.insync.replicas`, replication factor, rack placement) belong to [Replication, durability and KRaft](#krepl).

**How to size broker memory.** Give the JVM a modest heap (around 6 GB is a typical figure; Kafka's heap holds metadata, request buffers and indexes, not log data) and leave the rest of RAM to the page cache. The Kafka operations documentation suggests an estimate: to buffer 30 seconds of writes, plan for about write throughput times 30 seconds of page cache, plus enough for lagging readers you want served from memory. Disk throughput then needs to sustain the flush rate, and filesystems such as XFS or ext4 with `noatime` are the usual choices.

> **Pitfall:** Running other memory-hungry services on a Kafka broker host, or giving Kafka a very large heap "to be safe". Both shrink the page cache, so consumers that fall behind read from disk, latency rises, and the effect spreads because disk reads compete with writes.

> **Tip:** Evidence that the cache is working: fetch latency flat and disk read throughput near zero while consumers are caught up. If disk reads spike when a consumer lags, it has fallen out of the cache window.

::: deeper
**Where the numbers come from.** LinkedIn's well-known benchmark of three cheap machines reached around two million writes per second on a small cluster, an illustration of what sequential I/O, batching and the page cache allow on commodity hardware; treat the figure as context for the design, since hardware, replication and message sizes have changed since.

**Kernel knobs.** Dirty page writeback is governed by `vm.dirty_background_ratio` and `vm.dirty_ratio`. Lower background ratios make the kernel flush earlier and smoothly, avoiding periodic stalls from large flush bursts; very high values risk long pauses when the dirty limit is reached. Increase file descriptor and memory-map limits for brokers with many partitions.

**JBOD.** A broker can spread partitions over several `log.dirs`, each partition on one disk. A disk failure takes down only its partitions (KRaft brokers handle this since KIP-858), and balancing between disks is a per-partition decision, so one hot partition can saturate one disk while others idle.

**Per-partition cost.** More partitions give parallelism but cost file handles, mappings, replication fetch work and recovery time. Hundreds to a few thousand per broker is a common comfort zone; check current guidance in the operations section.

> **Interview:** "Kafka writes to disk and still outperforms in-memory queues in many setups. How?" Model answer: because it writes sequentially to the page cache and lets the kernel flush later, reads recent data from that same cache, uses `sendfile` to avoid copying through the JVM on plaintext connections, and batches and compresses so that each syscall and network packet carries many records. Durability comes from replication to in-sync replicas, not an fsync per write. The trade-offs to name are TLS (loses zero-copy), small heaps with big page caches, and consumers that lag past the cache and hit disk.
:::

::: check
?? Why does TLS reduce Kafka throughput?
Encryption runs in the JVM, so data must be read from the page cache into the heap, encrypted and written back, which removes zero-copy and adds CPU and memory copies.

?? How can Kafka acknowledge a write that is not yet on disk?
Replication to in-sync replicas on other machines provides durability; loss requires those machines to fail together before any flush. Kafka leaves flushing to the OS by default.

?? How do you size memory for a broker?
A modest JVM heap (around 6 GB) and the remainder of RAM left to the page cache, sized to hold roughly 30 seconds of write throughput plus the data your lagging consumers read.
:::

::: resources
- Docs: [Kafka design: efficiency](https://kafka.apache.org/43/design/design/) · persistence, page cache, zero-copy and batching rationale
- Article: [Benchmarking Apache Kafka: 2 million writes per second](https://engineering.linkedin.com/kafka/benchmarking-apache-kafka-2-million-writes-second-three-cheap-machines) · LinkedIn's classic benchmark
- Docs: [Hardware and OS in the Kafka operations guide](https://kafka.apache.org/documentation/#hwandos) · memory, disk and filesystem guidance
- Paper: [Kafka: a Distributed Messaging System for Log Processing](https://notes.stephenholiday.com/Kafka.pdf) · the original 2011 paper that introduced the design
- Course: [Kafka Internals course](https://developer.confluent.io/courses/architecture/get-started/) · Confluent Developer lectures on brokers, storage and replication
:::

### The broker request path

::: plain
Picture a restaurant. Receptionists take orders at the door and put tickets on a rail; cooks pick tickets and cook; if a dish needs an ingredient that has not arrived, the ticket is set aside on a shelf until it does; finished dishes go back to the receptionist who delivers them. Kafka brokers are built the same way.
:::

Every client request (produce, fetch, metadata, group coordination) goes through the same pipeline inside the broker, built from `SocketServer`, `RequestChannel`, `KafkaRequestHandlerPool` and `KafkaApis`.

1. An **acceptor** thread per listener accepts connections and hands each one to a **network (processor) thread**. There are `num.network.threads` of them (3 by default). A processor reads bytes from its sockets with non-blocking I/O, assembles complete requests and puts them on one shared **request queue** bounded by `queued.max.requests` (500). When the queue is full, processors stop reading, which back-pressures clients.
2. **I/O (request handler) threads**, `num.io.threads` (8 by default), take requests off the queue and execute them in `KafkaApis`: append batches to a log, read from a log, answer metadata, join groups. Disk work happens here.
3. The result goes onto a **response queue** owned by the processor that received the request, and that processor writes it to the socket. Quota enforcement can delay the response here (throttling) without occupying a handler.

[[fig:kstorage_request]]

**Purgatory.** Some requests cannot complete immediately, and a handler thread must never sleep waiting. The request is parked in a **purgatory** (`DelayedOperationPurgatory`) and the thread moves on:

- A **delayed produce** with `acks=all` waits until every in-sync replica has the data, that is, until the high watermark passes the appended batch. The followers' fetch requests, handled by other threads, are what complete it. It times out after the request's `request.timeout.ms`.
- A **delayed fetch** (long poll) waits until at least `fetch.min.bytes` (1 by default) is available, or `fetch.max.wait.ms` (500 ms) passes. A new append that satisfies it completes it. This is how consumers and followers poll cheaply instead of spinning. Followers use the same mechanism, with `replica.fetch.wait.max.ms`.
- Remote reads for tiered data also wait here while a separate thread pool fetches from object storage.

Timeouts are tracked with a hierarchical timing wheel, so thousands of waiting requests cost very little to track.

**Fetch sessions (KIP-227).** A fetch request normally lists every partition the client wants, which is wasteful for a follower replicating thousands of partitions where nothing changed. With an incremental fetch session the first full request establishes a session id; later requests carry the session id and epoch and list only partitions whose fetch position or limits changed (plus any forgotten partitions), and the broker answers only for partitions that have new data or state changes. The broker keeps these sessions in a bounded cache (`max.incremental.fetch.session.cache.slots`, 1000 by default), evicting old ones when it is full, and clients fall back to full requests when evicted.

**Controller and broker roles in KRaft.** In a KRaft cluster a node has `process.roles` of `broker`, `controller` or both. Controllers form a Raft quorum that stores cluster metadata (topics, partitions, leaders, configs) in the `__cluster_metadata` log; the active controller makes decisions such as partition leader election. Brokers are not in the data path of the controller: they replicate the metadata log as observers, apply it locally, and serve client produce and fetch from their own logs. A broker therefore keeps serving data if the controller is briefly unavailable, but cannot learn about new leader changes until a controller is back. The quorum itself is covered in [Replication, durability and KRaft](#krepl).

**Reading latency.** Each request type exports timing under `kafka.network:type=RequestMetrics`: `RequestQueueTimeMs` (waiting for a handler), `LocalTimeMs` (the handler doing the work, including the log append or read), `RemoteTimeMs` (waiting in purgatory, for example for followers), `ResponseQueueTimeMs` (waiting for the processor to send), `ResponseSendTimeMs` (writing to the socket) and `TotalTimeMs`. Together with `RequestHandlerAvgIdlePercent` and `NetworkProcessorAvgIdlePercent` they tell you where to look:

| Symptom | Likely cause |
|---|---|
| High request queue time, low handler idle | Handler threads saturated: raise `num.io.threads` or reduce load |
| High local time | Slow disk, page cache misses, large batches |
| High remote time on produce (`acks=all`) | Followers slow or out of sync |
| High response queue time, low network idle | Too few network threads or slow clients |
| High response send time | Slow client or network |

> **Pitfall:** Reading `RemoteTimeMs` on fetch requests as a problem. For consumer long polls it includes the time the request waited for data in purgatory, so values near `fetch.max.wait.ms` are normal on a quiet topic.

> **Tip:** Raise `num.io.threads` toward the number of disks and cores before touching anything else when queue time is high and handler idle is near zero; add network threads only when the network processors themselves are the busy ones.

::: deeper
**Thread model trade-offs.** Network threads are cheap and non-blocking, handler threads may block on disk. If disk latency spikes (a failing drive or a page cache storm), all handlers can block, the request queue fills to 500, processors stop reading, and every client slows down, including those on healthy partitions. This head-of-line blocking is the usual shape of a "Kafka is slow cluster wide" incident and is why `RequestHandlerAvgIdlePercent` is the first dashboard to watch.

**Separate control and data planes.** In KRaft, inter-broker replication can use its own listener (`inter.broker.listener.name`), separate from the listener that clients use, and quotas on client traffic keep a runaway producer from starving replication. (The older `control.plane.listener.name` setting belonged to the ZooKeeper-era controller and no longer exists in 4.x.)

**Version notes.** Incremental fetch (KIP-227) arrived in Kafka 1.1; KRaft replaced ZooKeeper for metadata and is the only mode in 4.x.

> **Interview:** "A produce request with `acks=all` takes 2 seconds. How do you find out why?" Model answer: look at the request metrics broken down by phase. If `RemoteTimeMs` dominates, the leader was waiting in purgatory for followers: check ISR state, follower fetch lag, replication throughput and network between brokers. If `LocalTimeMs` dominates, the append itself was slow: disk latency, page cache pressure or very large batches. If `RequestQueueTimeMs` dominates, handler threads were busy, so check `RequestHandlerAvgIdlePercent`. If response queue or send time dominates, the problem is network threads or a slow client.
:::

::: check
?? Describe the thread path of one produce request.
An acceptor assigns the connection to a network thread, which reads the request into the request queue. An I/O thread appends the batch to the log; for `acks=all` it parks the request in purgatory until followers catch up, then the response goes to the processor's response queue and is written to the socket.

?? What is purgatory for, and which two requests use it most?
It holds requests that must wait for an event without tying up a handler thread. Delayed produce (`acks=all`, waiting for the ISR) and delayed fetch (long poll, waiting for `fetch.min.bytes` or `fetch.max.wait.ms`) are the main users.

?? What problem do fetch sessions solve?
They let a follower or consumer send only changes to its partition list on each fetch, instead of listing thousands of unchanged partitions every time.
:::

::: resources
- Course: [Kafka Internals course](https://developer.confluent.io/courses/architecture/get-started/) · Confluent Developer: the broker request path and replication
- Spec: [KIP-227: Introduce Incremental FetchRequests](https://cwiki.apache.org/confluence/display/KAFKA/KIP-227%3A+Introduce+Incremental+FetchRequests+to+Increase+Partition+Scalability) · fetch sessions
- Docs: [Broker monitoring metrics](https://kafka.apache.org/documentation/#monitoring) · `RequestMetrics` phases and idle percentages
- Docs: [Broker configuration reference](https://kafka.apache.org/documentation/#brokerconfigs) · `num.network.threads`, `num.io.threads`, `queued.max.requests`
- Repo: [Kafka source on GitHub](https://github.com/apache/kafka) · `SocketServer`, `RequestChannel`, `KafkaApis`, `DelayedOperationPurgatory`
:::

## Wrap-up

### Cheat sheet

| Topic | Key facts |
|---|---|
| Partition directory | `<log.dirs>/<topic>-<partition>/` with `.log`, `.index`, `.timeindex`, `.snapshot`, `.txnindex`, `leader-epoch-checkpoint` |
| Segment names | First offset, zero padded to 20 digits |
| Roll triggers | `segment.bytes` 1 GiB, `segment.ms` 7 days, full index (`segment.index.bytes` 10 MiB) |
| Offset index | Sparse, one entry per `index.interval.bytes` (4096), 8 bytes each |
| Time index | 12-byte entries, timestamp to offset |
| Retention | `retention.ms` 7 days, `retention.bytes` -1 per partition, whole segments, only after their newest record has expired |
| Retention check | Every `log.retention.check.interval.ms` (5 min); files removed after `file.delete.delay.ms` (60 s) |
| v2 batch | 61-byte header, CRC32C, compression codec in attributes, one codec per batch |
| Compression | Set on the producer; topic `compression.type=producer` keeps batches as received |
| Producer batching | `batch.size` 16384, `linger.ms` 5 in 4.0 and later |
| Compaction | `cleanup.policy=compact`, cleaner threads, `min.cleanable.dirty.ratio` 0.5, dedupe buffer 128 MiB |
| Compaction guarantees | Latest value per key kept, offsets unchanged, order preserved |
| Tombstones | Null value, kept `delete.retention.ms` (24 h) |
| Compaction timing | `min.compaction.lag.ms`, `max.compaction.lag.ms`, `compact,delete` |
| Tiered storage | KIP-405, `remote.storage.enable`, `local.retention.ms`, no compacted topics |
| Follower from tiered offset | KIP-1023, `follower.fetch.last.tiered.offset.enable` |
| Why fast | Sequential I/O, page cache, `sendfile`, batching, partitions |
| TLS cost | Encryption in the JVM removes zero-copy |
| Durability | Replication to ISR, not fsync per write |
| Request threads | `num.network.threads` 3, `num.io.threads` 8, `queued.max.requests` 500 |
| Purgatory | Delayed produce (`acks=all`) and delayed fetch (`fetch.max.wait.ms` 500) |

### Practice

::: try
**1. Retention puzzle.** A topic has `retention.ms=86400000` (1 day), default segment settings and receives 20 MB per hour per partition. After 3 days its partitions still hold data from the first day. Explain and fix.
:::

?? Answer to 1
At 20 MB per hour a partition needs about 51 hours to fill a 1 GiB segment (1024 MB divided by 20), so the active segment spans two days, keeps receiving fresh records and is neither rolled nor expired. After it rolls, the segment is deleted only when its newest record is a day old, so the oldest record lives about 75 hours, just over three days. Set `segment.ms` to a few hours (for example 6 hours) so segments close regularly; retention then removes them within about a day plus a segment and the five-minute check.

::: try
**2. Compaction by hand.** A compacted topic receives, in order: `k1=a`, `k2=b`, `k1=c`, `k3=d`, `k2=null`, `k1=e`. List the survivors after compaction with their offsets, and say when `k2` disappears completely.
:::

?? Answer to 2
Offsets 0 to 5 are the six records. Survivors are `k3=d` at offset 3, `k2=null` (tombstone) at offset 4 and `k1=e` at offset 5, assuming all six are in closed segments. The tombstone for `k2` is removed by a later cleaning pass once `delete.retention.ms` (24 hours by default) has passed.

::: try
**3. Memory sizing.** A broker takes 200 MB/s of writes and must keep consumers that lag up to 30 seconds served from memory. The host has 64 GB RAM. Propose a heap and say what remains for the page cache.
:::

?? A solution to 3
Use a heap of about 6 GB. That leaves roughly 58 GB for the OS and page cache. Thirty seconds of writes is 200 MB/s times 30, which is 6 GB, so the cache holds that window several times over; the extra helps lagging readers and replication. Confirm with the disk read rate while consumers are caught up and while one lags.

::: try
**4. Production triage.** After enabling TLS on a cluster, fetch throughput per broker fell and CPU rose, and `RequestQueueTimeMs` grew. Give your diagnosis and two actions.
:::

?? Answer to 4
TLS removed zero-copy and added encryption CPU on the broker, so handler and network threads are busier and requests queue. Actions: add network and I/O threads or broker capacity (and check `RequestHandlerAvgIdlePercent` and `NetworkProcessorAvgIdlePercent`), and use compression and larger batches so fewer bytes are encrypted. If the network is trusted, keep an internal plaintext listener for broker-to-broker traffic only if policy allows.

### What comes next

The next section, [Replication, durability and KRaft](#krepl), builds on the files and request path above: how followers fetch from leaders through the same pipeline, what the in-sync replica set and high watermark guarantee, how leader epochs truncate diverged logs, and how the KRaft controller quorum stores cluster metadata.
