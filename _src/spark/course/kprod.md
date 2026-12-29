This section is for engineers who call `producer.send()` every day and now need to explain what happens between that call and the broker's acknowledgement, and which setting to turn when a producer is too slow, too lossy or too noisy. It assumes the cluster model from [Kafka: the log, topics and clusters](#kbasics), the segment and batching design from [Storage internals and performance design](#kstorage) and the replication rules (ISR, `acks`, `min.insync.replicas`) from [Replication, durability and KRaft](#krepl). It uses the Java client's names throughout; `confluent-kafka` (librdkafka) follows the same design with a few different setting names, which are called out where they matter. The material targets Kafka 4.x, and every default below was checked against the producer configuration page of the Kafka 4.4 documentation, and the behaviour claims were run against a Kafka 4.4.0 cluster.

**What you will be able to do afterwards**

- Trace one `send()` call through the serializer, the partitioner, the record accumulator and the sender thread, and say where it can block and where it can fail.
- Predict batch size, request size and latency from `batch.size`, `linger.ms`, `compression.type` and the arrival rate, and tune them for throughput or for latency.
- Explain how `delivery.timeout.ms`, `request.timeout.ms`, `retry.backoff.ms` and `max.in.flight.requests.per.connection` interact, why retries can reorder records and what an `Expiring N record(s)` error means.
- Explain exactly what idempotence guarantees (one producer session, one partition) and what it does not, using producer id, epoch and sequence numbers.
- Choose keys and partition counts that give per-entity order without hot partitions, and handle large payloads with the claim-check pattern.

**The mental model.** The producer is a small asynchronous pipeline inside your process. `send()` does only cheap work on your thread (serialize, pick a partition, append to an in-memory batch) and returns a future. A separate sender thread collects ready batches, groups them by destination broker and sends one request per broker. Everything the producer can tune is a trade-off at one of three points: how long a record waits in a batch (latency against efficiency), how many bytes a batch holds and how well it compresses (throughput against memory), and what the producer does when an acknowledgement does not come (duplicates and ordering against durability). Idempotence is the feature that removes the worst consequences of the third trade-off, which is why it is on by default.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## The path of a record inside the producer

Nothing leaves your process the moment you call `send()`. The first two topics follow a record from the call, through the accumulator, to a network request, and show how batching and compression decide the cost of that request.

### The send path: serializer, partitioner, accumulator and sender

::: plain
Think of a courier depot. You hand a parcel to the front desk (`send()`), which labels it and drops it into the bin for the right destination (the batch for that partition). A driver (the sender thread) comes round, takes every full bin or every bin that has waited long enough, loads all bins for one town onto one van (one request per broker) and drives off. You never wait at the desk for the van, unless the depot is full.
:::

[[fig:producerFlow]]

**What runs on the calling thread.** `KafkaProducer.send()` does the following before it returns a `Future<RecordMetadata>`:

1. It waits, if needed, for **metadata** about the topic (which partitions exist and who leads them). The wait is bounded by `max.block.ms` (default 60 s).
2. It **serializes** the key and value into byte arrays with the configured serializers.
3. It chooses a **partition**: the explicit partition if you passed one, otherwise the partitioner (next topic).
4. It checks the serialized size against `max.request.size` (default 1 MiB) and `buffer.memory`. A record that can never fit fails at once with `RecordTooLargeException`, delivered through the returned future and the callback (a run on a 4.4.0 cluster with a 2 MB record showed `send()` returning an already failed future, not throwing).
5. It **appends** the record to the open batch for that partition in the **record accumulator**. If there is no open batch, or the record does not fit in the current one, it allocates a new buffer and starts a new batch.

[[fig:kprod_accum]]

**The accumulator.** The accumulator is a map from topic partition to a queue of `ProducerBatch` objects, backed by a `BufferPool` of `buffer.memory` bytes (default 32 MiB). A batch is a growing byte buffer of at most `batch.size` bytes (default 16 KiB) that already uses the on-the-wire record-batch format, so the sender does not re-encode anything. When compression is enabled the batch is compressed as a whole when it is closed. Buffers of exactly `batch.size` are recycled through a free list, so steady-state producing does not allocate; larger buffers (for a record bigger than `batch.size`) are allocated and freed per use, which is one more reason to keep records small.

**The sender thread.** One background thread per producer (named `kafka-producer-network-thread`) runs a loop. Each pass asks the accumulator which partitions have a **ready** batch. A batch is ready when any of these holds: it is full, it has waited `linger.ms`, the buffer pool is exhausted and other threads are waiting for memory, `flush()` was called, or the producer is closing. The sender then **drains**: for each broker that leads at least one ready partition it takes ready batches from the partitions that broker leads, up to `max.request.size` bytes in total, and builds one produce request with one entry per partition. So a request holds many batches, but never more than one batch per partition. It respects `max.in.flight.requests.per.connection` per connection and sends. When the response arrives it completes each batch's futures, runs callbacks, and either retries, fails or finishes the batch.

**Where `send()` can block or fail.** `send()` does not wait for the network, but it is not free:

| Situation | What happens | Controlled by |
|---|---|---|
| Topic metadata not yet known | `send()` waits for the metadata fetch | `max.block.ms` |
| Accumulator full (broker slower than producer) | `send()` waits for memory to be freed | `buffer.memory`, then `max.block.ms` |
| Wait exceeds `max.block.ms` | `send()` returns after the wait with an already failed future and the callback gets a `TimeoutException` such as `Topic x not present in metadata after 1500 ms.` | `max.block.ms` |
| Record larger than `max.request.size` | Failed future and callback with `RecordTooLargeException` | `max.request.size` |
| Broker rejects or never answers | Future completes exceptionally, callback gets the error | `delivery.timeout.ms` |

In the Java client these errors are not thrown: `KafkaProducer.doSend()` catches every `ApiException` (timeouts and `RecordTooLargeException` among them) and returns it through the future and callback, while other `KafkaException`s such as `SerializationException` are thrown from `send()` itself. The blocking time inside your own serializer or custom partitioner is **not** counted against `max.block.ms`, so a slow serializer stalls `send()` without any timeout.

**Synchronous and asynchronous sends.** Calling `send(record).get()` waits for the full round trip of every record. With a 2 ms broker round trip that caps one thread at roughly 500 records per second, regardless of how fast the cluster is, and each request carries one batch of one record. The correct pattern is asynchronous: pass a `Callback` (or in `confluent-kafka` a `callback=` or `on_delivery`) and handle failures there, then call `flush()` before shutdown so buffered records are not lost. `flush()` forces all batches ready (ignoring `linger.ms`) and blocks until every outstanding future is complete.

> **Pitfall:** A producer that is closed or killed without `flush()` or `close()` loses everything still in the accumulator. The records were never sent, and no callback fires. Treat `flush()` in the shutdown hook as mandatory, and for graceful stops give `close()` a timeout.

> **Tip:** Callbacks run on the sender thread. Keep them short and non-blocking: a slow callback delays every other batch's completion for that producer. Hand heavy work to another executor.

::: deeper
**Classes and code paths.** The Java entry point is `KafkaProducer.doSend()`. It calls `waitOnMetadata`, the serializers, `partition()`, then `RecordAccumulator.append()`. The accumulator's `ready()` and `drain()` methods are what the `Sender` loop calls. The Internals of Apache Kafka book documents the accumulator in detail (against Kafka 3.6, so check names against the current source). `NetworkClient` and the `Selector` underneath manage the connection and the in-flight queue.

**Memory accounting.** `buffer.memory` is not a hard cap on heap use. The documentation says explicitly that additional memory is used for compression and for in-flight requests. A producer with zstd and many partitions can use noticeably more than 32 MiB. Because the pool hands out at least `batch.size` per open batch, a producer writing to 2,000 partitions with the default 16 KiB batches wants about 32 MiB just to have one open batch per partition, and starts to block. High partition counts per producer are a classic cause of `buffer.memory` exhaustion; the fix is a larger pool, a smaller `batch.size`, or fewer partitions per producer instance.

> **Interview:** "What happens when you call `send()`?" A senior answer: `send()` fetches metadata if needed, serializes the key and value, chooses a partition, and appends the record to that partition's batch in the record accumulator, then returns a future. A separate sender thread drains batches that are full or have waited `linger.ms`, groups them per leader broker into one produce request, sends it and completes callbacks on the response. So `send()` blocks only on metadata or when the buffer pool is full (bounded by `max.block.ms`), and delivery errors arrive through the future or callback, not as exceptions from `send()`. That is also why you must call `flush()` before exit.
:::

::: check
?? A service calls `producer.send(record).get()` for every event and reaches only a few hundred events per second. Why, and what is the fix?
Each `get()` waits for a full network round trip, so there is one record per request and the thread idles during the wait. Use asynchronous `send()` with a callback for error handling and `flush()` at shutdown, so the accumulator can build large batches and many requests overlap.

?? A send fails with `TimeoutException` after about 60 seconds while the broker is healthy. Name two causes.
Either the topic metadata could not be fetched in `max.block.ms` (wrong topic, authorization or connectivity problem), or the accumulator was full because `buffer.memory` is too small for the number of partitions and the send rate. In the Java client the `TimeoutException` arrives through the returned future and callback after `send()` has blocked that long.

?? Can one produce request contain two batches for the same partition?
No. A request has at most one batch per partition, which is part of why the retry and sequence-number logic can treat the per-partition batch order as the unit of ordering.
:::

::: resources
- Docs: [Producer configs](https://kafka.apache.org/43/configuration/producer-configs/) · official, every producer setting with its default
- Docs: [The Internals of Apache Kafka: RecordAccumulator](https://books.japila.pl/kafka-internals/clients/producer/RecordAccumulator/) · documents Kafka 3.6
- Docs: [Producer API (Javadoc)](https://kafka.apache.org/43/javadoc/org/apache/kafka/clients/producer/KafkaProducer.html) · send, flush, close and thread-safety rules
- Repo: [KafkaProducer.java](https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/KafkaProducer.java) · `doSend()`, the entry point
- Repo: [RecordAccumulator.java](https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/RecordAccumulator.java) · `append`, `ready`, `drain`
:::

### Batching, `linger.ms` and compression

::: plain
Posting one letter at a time costs a trip to the post office per letter. Waiting a few minutes to fill a bag, and squeezing the bag flat, makes each trip carry far more. `linger.ms` is how long you are willing to wait for the bag to fill, `batch.size` is the bag's size, and compression is how flat you squeeze it. The more letters in one bag, the better the squeeze works.
:::

**Why batching matters.** Every request costs a fixed overhead on both sides: a network round trip, request parsing and authorization on the broker, a log append, and replication fetches. Cost per record falls almost linearly as records per batch rise. Batching also feeds compression, because compression works on the whole batch, and a larger batch contains more repeated field names and values to squeeze out.

**The two triggers.** A batch is sent when it is full (`batch.size`, default 16384 bytes) or when it has existed for `linger.ms`, whichever comes first. `linger.ms` has defaulted to **5** since Kafka 4.0 (it was 0), a change the official documentation justifies by saying the efficiency gain typically gives similar or lower latency despite the wait. The reasoning is that at moderate load, a 0 ms linger sends nearly every record alone, which fills broker request queues and raises latency for everyone; a small wait lets many records share a request. The documentation also notes that broker backpressure can make the effective linger longer than the setting.

A useful sizing rule: batch size in bytes is roughly `arrival rate per partition x record size x linger.ms`. At 5,000 records per second on one partition, 200 bytes each, a 5 ms linger accumulates about 25 records, or 5 KB, far below 16 KiB: the batch leaves because of the **timer**, and raising `batch.size` changes nothing. At 100,000 records per second on the same partition the batch fills in about 0.8 ms and leaves because of **size**, so raising `batch.size` (to 64 KiB, say) is what increases batching. Check which trigger fires before turning either knob; the producer metrics `batch-size-avg`, `records-per-request-avg` and `record-queue-time-avg` show it.

> **Pitfall:** Batches are per partition. A producer spreading 10,000 records per second over 200 partitions has only 50 records per second per batch, and `batch.size` is almost never reached. Throughput problems at high partition counts are often batching problems: raise `linger.ms`, or write to fewer partitions per producer.

**Compression.** `compression.type` accepts `none` (default), `gzip`, `snappy`, `lz4` and `zstd`. The producer compresses each batch once; the broker stores it as it arrived, replicates it as it is, and the consumer decompresses it. The broker setting `compression.type` defaults to `producer`, meaning keep the producer's codec; if the topic is set to a different codec the broker must decompress and recompress every batch, which costs broker CPU on every produce request and removes the benefit of compressing once at the source (see [Storage internals and performance design](#kstorage) for why the stored batch is normally passed through untouched). Each codec has a level setting: `compression.gzip.level` (default -1, valid 1 to 9), `compression.lz4.level` (default 9, valid 1 to 17) and `compression.zstd.level` (default 3, valid up to 22; values above the range are rejected with a `ConfigException`).

| Codec | Typical profile | When to choose it |
|---|---|---|
| `none` | Zero CPU, largest bytes | Already compressed payloads (images, encrypted data), tiny records |
| `lz4` | Very fast, moderate ratio | Latency sensitive, CPU limited producers |
| `snappy` | Fast, ratio similar to lz4 | Legacy choice, still common |
| `zstd` | Best ratio at reasonable speed, tunable level | Network or storage bound clusters, text and JSON payloads |
| `gzip` | Slow, good ratio | Mostly for compatibility |

Measure on your own payloads: ratios depend entirely on the data. JSON with repeated field names often compresses several-fold, Avro or Protobuf less, and already compressed binary hardly at all.

> **Tip:** Compression and batching are one tuning problem. Enable `zstd` or `lz4`, set `linger.ms` to 10 to 50 for throughput-oriented producers, check `compression-rate-avg` and `batch-size-avg`, and only then raise `batch.size`.

::: deeper
**What is compressed.** In record batch format v2 the batch header (base offset, producer id, epoch, base sequence, attributes, CRC) stays uncompressed, so the broker can validate sequences and assign offsets without decompressing. The records section is compressed together. For a topic with the default broker setting the leader still does validation work, but it does not decompress and recompress when the codec matches `producer`.

**Batching under backpressure.** Records that arrive while a request to the same broker is in flight accumulate regardless of `linger.ms`, because the sender cannot drain a partition that already has the maximum in-flight requests on its connection. This self-regulation is why a producer with `linger.ms=0` still batches under load; it is also why `linger.ms` mostly matters at low and moderate rates, where it decides whether batches ever form.

> **Interview:** "How would you triple a producer's throughput without adding hardware?" A senior answer: first find out what limits it. If requests are small and many (`records-per-request-avg` low), raise `linger.ms` to 10 to 50 ms and `batch.size` to 64 to 256 KiB so batches fill, and enable `zstd` or `lz4` so each request carries fewer bytes. Ensure `buffer.memory` can hold one open batch per partition, keep sends asynchronous with enough in-flight requests, and key by something that spreads load across partitions. If CPU is the limit, lower the compression level or choose lz4. Measure with the producer's JMX metrics before and after, since a change that helps a timer-bound producer does nothing for a size-bound one.
:::

::: check
?? A producer sends 5,000 records per second of 200 bytes to one partition with the defaults. Which trigger fires, and does raising `batch.size` help?
The timer: about 25 records, 5 KB, accumulate in 5 ms, far below 16 KiB, so batches leave at `linger.ms`. Raising `batch.size` changes nothing; raising `linger.ms` or batching more records per partition does.

?? Why does compression improve with bigger batches?
Compression is applied to the whole batch, and larger batches contain more repeated structure (field names, similar values) for the codec to exploit.

?? What goes wrong if the topic's `compression.type` differs from the producer's codec?
The broker has to decompress and recompress each batch, which costs broker CPU on every produce request and loses the pass-through of already compressed batches.
:::

::: resources
- Docs: [Producer configs: linger.ms, batch.size, compression](https://kafka.apache.org/43/configuration/producer-configs/) · defaults and the 4.0 linger change
- Docs: [Optimizing your Kafka deployment](https://docs.confluent.io/cloud/current/client-apps/optimizing/overview.html) · Confluent, throughput, latency, durability and availability tuning
- Docs: [Kafka documentation: producer monitoring](https://kafka.apache.org/43/operations/monitoring/) · batch-size-avg, record-queue-time-avg and other producer metrics
- Blog: [Apache Kafka Producer Improvements with the Sticky Partitioner](https://www.confluent.io/blog/apache-kafka-producer-improvements-sticky-partitioner/) · Confluent, why batches fill faster
- Docs: [Record batch format](https://kafka.apache.org/43/design/protocol/) · the protocol page that defines the batch header
:::

### Partitioning and key design

::: plain
Choosing a partition is like choosing a checkout lane. With a key, a customer always goes to the same lane (so their items stay in order). Without a key, the cashier keeps sending people to the same lane until it has a full queue, then moves to the next lane, so every lane is used but each one in good-sized groups. A lane that every big customer is assigned to becomes the slow lane for everyone.
:::

[[fig:kprod_part]]

**The default logic.** When `partitioner.class` is not set, the Java producer applies three rules in order. If the record names a partition, use it. Otherwise, if the record has a key, use `murmur2(keyBytes) % numPartitions` (made positive). Otherwise use a **sticky** partition: keep sending keyless records to one partition until at least `batch.size` bytes have been produced to it, then choose another. Two settings adjust this: `partitioner.ignore.keys` (default false) makes the producer ignore keys and use the sticky logic for everything, and `partitioner.adaptive.partitioning.enable` (default true) biases the sticky choice toward partitions on brokers that are producing faster. `partitioner.availability.timeout.ms` (default 0, off) can additionally treat a partition as unavailable if its broker has not processed produce requests for that long (it also needs adaptive partitioning on). `partitioner.rack.aware` (default false) makes the default partitioner prefer partitions whose leader is in the producer's `client.rack`. The documentation notes that these settings have no effect with a custom partitioner.

**Why sticky.** Earlier clients assigned keyless records round robin, so a producer with 12 partitions spread each burst over 12 tiny batches. The original sticky partitioner (KIP-480) filled one batch before moving on. The current uniform sticky approach (KIP-794) switches after `batch.size` bytes have been produced, not when a batch happens to complete, which removes the bias of KIP-480 toward slow brokers (a slow broker kept its batch open longer and so received more records). The result is bigger batches and fewer requests with the same long-run spread.

**Client differences.** `confluent-kafka` and librdkafka use the `partitioner` setting, and its default hashes with CRC32 rather than murmur2. A key written by a Java producer and by a Python producer can therefore land in different partitions for the same topic: on a 6-partition topic the keys `u1` to `u6` went to partitions 4, 0, 4, 0, 5, 4 from the Java producer and to 2, 0, 2, 5, 5, 3 from `confluent-kafka` with default settings. If several languages write the same topic, set `partitioner=murmur2_random` in librdkafka-based clients so they agree with Java (the same run gave 4, 0, 4, 0, 5, 4 with that setting). librdkafka also has no `max.block.ms` or `max.request.size`: `produce()` raises `BufferError` ("Local: Queue full") when its local queue is full, and `message.max.bytes` caps the message size.

**Designing keys.** The key does two jobs: ordering (all records with the same key land in one partition, so they are consumed in order) and load distribution. A good key is the entity whose events must stay ordered, with enough distinct values to spread evenly.

| Key choice | Ordering you get | Load spread | Verdict |
|---|---|---|---|
| `customer_id` | per customer | even if no customer dominates | usual choice |
| `order_id` | per order | very even | good if cross-order order does not matter |
| `country` | per country | skewed by a few large countries | hot partitions |
| `status` or a boolean | per value | two or three partitions carry everything | avoid |
| none (null key) | none | even, with good batching | for independent events |
| `customer_id` plus salt | per (customer, salt) only | spreads one hot customer | breaks per-customer order |

> **Pitfall:** Raising a topic's partition count changes `hash % n` for existing keys. New records for a key go to a different partition than its history, so per-key order breaks across the transition and keyed state in downstream consumers may be split. Size partitions for growth up front, or create a new topic and migrate. Partitions can never be reduced.

**Hot keys.** If one key carries a large share of traffic (a bot, a test tenant, a default `"unknown"` customer), its partition's leader, disk and single consumer limit the whole topic. Options: split the key (`customer_id` plus a small salt, accepting loss of order between salts), route known hot keys to a dedicated topic, or pre-aggregate before producing. Finding the problem needs per-partition rate metrics, since the topic average looks fine.

::: deeper
**Ordering is only per partition, and only per sender.** Two producer instances that write records for the same key interleave in whatever order their batches reach the leader. Per-key order therefore needs one logical writer per key (or an external sequence the consumer enforces). With one idempotent producer, order is preserved per partition even across retries, as the idempotence topic below explains.

**Null keys and compacted topics.** A record without a key is rejected on a compacted topic, since compaction retains the latest value per key; see [Kafka: the log, topics and clusters](#kbasics). Keys also drive downstream joins in Kafka Streams and Spark, where co-partitioning needs the same key, serializer and partition count on both inputs.

> **Interview:** "How do you choose a partition key for an orders topic?" A senior answer: key by the entity whose events must be processed in order, usually the order id or customer id, because Kafka orders only within a partition and the default partitioner sends equal keys to the same partition. Check cardinality and skew: the key needs many distinct, evenly used values, so country or status would create hot partitions. Fix the partition count with headroom, since changing it remaps keys and breaks per-key order. For independent events use no key and let the sticky partitioner build big batches. If different languages write the topic, make their hash functions match.
:::

::: check
?? Records with a key `"u1"` suddenly appear in a different partition after an admin raised the partition count. Why?
The default partitioner uses `murmur2(key) % numPartitions`, so changing the partition count remaps keys. Order for that key is no longer guaranteed across the change.

?? What does uniform sticky partitioning do for keyless records, and why is it better than round robin?
It keeps sending to one partition until at least `batch.size` bytes were produced to it, then moves on. Batches fill up instead of being spread thin over all partitions, so there are fewer, larger requests with the same overall balance.

?? A topic is keyed by `country` and one consumer in the group is permanently behind. Likely cause?
A dominant country puts most traffic on one partition, and only one consumer in the group reads that partition. Pick a key with more evenly used values or salt the hot key.
:::

::: resources
- Spec: [KIP-480: Sticky Partitioner](https://cwiki.apache.org/confluence/display/KAFKA/KIP-480%3A+Sticky+Partitioner) · first sticky design
- Spec: [KIP-794: Strictly Uniform Sticky Partitioner](https://cwiki.apache.org/confluence/display/KAFKA/KIP-794%3A+Strictly+Uniform+Sticky+Partitioner) · the uniform variant used today
- Docs: [Producer configs: partitioner settings](https://kafka.apache.org/43/configuration/producer-configs/) · `partitioner.class`, `partitioner.ignore.keys`, adaptive partitioning
- Docs: [librdkafka configuration](https://github.com/confluentinc/librdkafka/blob/master/CONFIGURATION.md) · `partitioner` values such as `murmur2_random`
- Blog: [How to choose the number of topics/partitions in a Kafka cluster](https://www.confluent.io/blog/how-choose-number-topics-partitions-kafka-cluster/) · Confluent, partition sizing
:::

## Reliability: retries, ordering and idempotence

The second group is about what the producer does when the network or a broker misbehaves. The first topic covers the clocks that decide when a record is given up on and how retries can scramble order; the second covers the broker-side bookkeeping that makes retries safe.

### Retries, timeouts and `max.in.flight.requests.per.connection`

::: plain
You post a parcel and wait for a delivery receipt. If it does not arrive you resend, but the first parcel might actually have arrived and only the receipt got lost, and a later parcel might have overtaken a resent earlier one. A deadline, `delivery.timeout.ms`, says when you stop trying and tell the customer. Everything else is how often you check and how long you wait between attempts.
:::

[[fig:kprod_timeline]]

**The clocks.** Four settings form a hierarchy, and they must be understood together:

| Setting | Default | What it bounds |
|---|---|---|
| `delivery.timeout.ms` | 120000 (2 min) | Total time from `send()` returning to success or failure, covering batching, all retries and backoff |
| `request.timeout.ms` | 30000 (30 s) | How long to wait for one response before treating the request as failed |
| `retry.backoff.ms` | 100 | Initial wait before retrying a failed request, growing exponentially |
| `retry.backoff.max.ms` | 1000 | Upper bound for the exponential backoff (with jitter of 20 percent either way) |
| `retries` | 2147483647 | Count of retries; the documentation advises leaving it alone and using `delivery.timeout.ms` |

`delivery.timeout.ms` must be at least `linger.ms + request.timeout.ms`. If you set a smaller value explicitly, the `KafkaProducer` constructor fails with a `KafkaException` ("Failed to construct kafka producer") caused by a `ConfigException`; if you leave `delivery.timeout.ms` at its default and raise `linger.ms` or `request.timeout.ms` so that the sum exceeds 2 minutes, the producer silently raises the effective timeout to the sum and logs a warning (`KafkaProducer.configureDeliveryTimeout`). The recommended way to control retry behaviour is to leave `retries` at its default and set `delivery.timeout.ms`: how long are you willing to keep trying? Setting `retries` to 0 disables automatic retries, and idempotence requires `retries` greater than 0.

**What retries and what does not.** The producer retries **retriable** errors: `NotLeaderOrFollowerException` after a leader change, `NotEnoughReplicasException` while the ISR is below `min.insync.replicas`, request timeouts, disconnections. It does not retry **non-retriable** errors such as `RecordTooLargeException`, `SerializationException` or authorization failures; those complete the future immediately with the error. After `delivery.timeout.ms` it fails the batch with a `TimeoutException` whose message reads like `Expiring 1 record(s) for t3-0:6002 ms has passed since batch creation. The request has not been sent, or no server response has been received yet.` (produced on a 4.4.0 cluster by writing with `acks=all` and `delivery.timeout.ms=6000` to a topic with `min.insync.replicas=3` while one of three brokers was stopped, so the leader kept answering `NotEnoughReplicas`). That error usually means that records could not be delivered for two minutes: brokers unreachable, no leader for the partition, or the ISR below the minimum for a long time. It is a symptom, so look at the broker side.

**Where the budget goes.** The clock starts when the batch is created, so time spent waiting in the accumulator (including `linger.ms`, and time blocked behind in-flight requests) counts. A producer with a stalled connection might burn `request.timeout.ms` (30 s) on the first attempt, back off, and try again three or four times before the 2-minute deadline. Lowering `request.timeout.ms` below the broker's `replica.lag.time.max.ms` is discouraged by the documentation: it should be larger to avoid retrying requests that the broker is only slow to acknowledge, which creates duplicates.

**Retries and ordering.** Suppose batches A and B, both for partition 0, are in flight on one connection. A fails with a transient error while B succeeds, and A is then retried. The broker log now holds B before A. The setting `max.in.flight.requests.per.connection` (default 5) is the number of unacknowledged requests per connection. The documentation states the rule: with more than 1 in flight, retries **and** idempotence disabled, reordering is possible; with retries disabled or with idempotence enabled, ordering is preserved. Before idempotence existed, the only guard was `max.in.flight.requests.per.connection=1`, which allows one request at a time and cuts throughput. With idempotence on, up to 5 is safe, and the limit is 5 because the broker remembers only the last 5 batches per producer and partition. Since 4.0, a value above 5 no longer makes the producer silently fall back to a non-idempotent mode: the upgrade notes say it will no longer fall back automatically, and a 4.4.0 client with `max.in.flight.requests.per.connection=6` throws a `ConfigException` ("must be set to at most 5") even when `enable.idempotence` was left at its default.

> **Pitfall:** Setting `acks=0` or `retries=0` to make errors go away trades visible failures for silent loss. With `acks=0` the producer does not wait for any acknowledgement and cannot know whether the broker received the record.

> **Tip:** Alert on the producer's `record-error-rate` and `record-retry-rate` and on callback errors, not on exceptions from `send()`. Most delivery failures arrive asynchronously.

::: deeper
**Batch expiry in the accumulator.** A batch that sits in the accumulator without being sendable (no known leader, or all connections down) expires under the same `delivery.timeout.ms`; the sender walks queues and fails expired batches. A batch already in flight cannot be cancelled when the deadline passes: the producer waits for the response up to `request.timeout.ms`, and the failure is reported when that attempt completes. For a record whose batch was in flight at the deadline, the outcome is **unknown**: it might have been written. That is exactly the situation where an application-level retry creates a duplicate.

**Duplicates on timeouts.** If the broker wrote the batch but the response was lost, the producer retries and the broker appends again. Without idempotence, this produces duplicates in the log. With idempotence the broker recognises the sequence number and acknowledges the retry without a second write. The next topic works through that.

**`acks` and `min.insync.replicas` in the retry loop.** With `acks=all` and an ISR smaller than `min.insync.replicas`, the leader rejects writes with `NotEnoughReplicasException`; the producer retries until the ISR recovers or the deadline passes. A short ISR dip is invisible to the application; a long one surfaces as `TimeoutException`. See [Replication, durability and KRaft](#krepl) for the broker side of that decision.

> **Interview:** "A producer logs `Expiring 1,200 record(s)`. How do you debug it?" A senior answer: the records spent more than `delivery.timeout.ms` (2 minutes by default) in the producer without a successful acknowledgement, counted from batch creation. Check which partitions and brokers appear in the messages, then the cluster: was there a leader election, an ISR below `min.insync.replicas`, a slow disk or a saturated network or request queue on that broker? On the client check `buffer-available-bytes`, `request-latency-avg` and retry rates. Fix the cause rather than raising the timeout; raising `delivery.timeout.ms` only delays the same failure, and pairs with a longer user-visible stall. Make the application treat the callback error as a real failure (retry from the source or dead-letter it).
:::

::: check
?? What does `delivery.timeout.ms` bound, and what must it be at least?
The total time from the return of `send()` to success or failure, including batching wait, retries and backoff. It must be at least `linger.ms + request.timeout.ms`.

?? With idempotence off and `max.in.flight.requests.per.connection=5`, how can retries reorder records?
If batch 1 fails and is retried while the already-in-flight batch 2 succeeds, batch 2 is appended first. Idempotence prevents this with sequence numbers, or you can limit in-flight requests to 1 at a throughput cost.

?? A batch was in flight when `delivery.timeout.ms` expired and the producer reports failure. Was the record written?
Unknown. The broker may have written it and the response was lost, so application retries can create duplicates unless the pipeline is idempotent.
:::

::: resources
- Docs: [Producer configs](https://kafka.apache.org/43/configuration/producer-configs/) · `delivery.timeout.ms`, `request.timeout.ms`, `retry.backoff.ms`, `retries`
- Spec: [KIP-91: Provide Intuitive User Timeouts in The Producer](https://cwiki.apache.org/confluence/display/KAFKA/KIP-91+Provide+Intuitive+User+Timeouts+in+The+Producer) · why `delivery.timeout.ms` exists
- Spec: [KIP-580: Exponential Backoff for Kafka Clients](https://cwiki.apache.org/confluence/display/KAFKA/KIP-580%3A+Exponential+Backoff+for+Kafka+Clients) · `retry.backoff.max.ms` and jitter
- Docs: [Upgrade notes](https://kafka.apache.org/43/getting-started/upgrade/) · idempotence and `linger.ms` changes in 4.0
- Docs: [Optimizing your Kafka deployment](https://docs.confluent.io/cloud/current/client-apps/optimizing/overview.html) · Confluent, availability and durability tuning
:::

### Idempotence: producer id, epoch and sequence numbers

::: plain
Each parcel gets a stamp: your sender number and a running count (1, 2, 3, ...) for each destination. The depot clerk remembers the last count it saw from you. A parcel with a count it already has is a repeat, so the clerk says "got it" and shelves nothing. A parcel that skips a number means something is lost or out of order, so the clerk refuses it.
:::

[[fig:kprod_idem]]

**The mechanism.** With `enable.idempotence=true` the producer first sends an `InitProducerId` request and receives a **producer id (PID)** and a **producer epoch**. For every partition it writes to, it numbers batches with a **sequence number** that starts at 0 and increases by the number of records in each batch; the base sequence travels in the batch header next to the PID and epoch. The partition leader keeps, per PID, the last sequence numbers and the metadata of the last five batches it appended. On each produce request it applies three rules: a batch whose sequence is exactly the next expected one is appended; a batch that matches one of the five remembered batches is a **duplicate** and is acknowledged with the original offset without writing; any other sequence is a gap, rejected with `OutOfOrderSequenceException`. Because the leader checks sequences, a retry that arrives after a later batch cannot slip in out of order, which is how idempotence keeps order with up to 5 in-flight requests. That is also the reason the limit is five: the broker remembers five batches.

**Defaults.** Since Kafka 3.0 (KIP-679) `enable.idempotence` defaults to true and `acks` to `all`, so a plain producer is already idempotent. How a conflicting setting is treated depends on whether idempotence was asked for by name. If `enable.idempotence` is left unset and you set `acks=1` or `retries=0`, the producer quietly turns idempotence off. If you set `enable.idempotence=true` together with `acks=1` or `retries=0`, the constructor throws a `ConfigException` ("Must set acks to all in order to use the idempotent producer"), which a run on a 4.4.0 client confirmed. The extra cost is small: three header fields per batch and a little broker state per PID and partition.

**What it guarantees.** For **one producer instance, during one session, writing one partition**: records appear exactly once in the log and in send order, despite retries. That scope matters, because it is where most misunderstandings arise.

| Failure | Does idempotence help? | Why |
|---|---|---|
| Lost response, producer retries the batch | Yes | Broker sees the same sequence, acknowledges, does not rewrite |
| Retry races a later batch | Yes | Sequence check rejects out-of-order writes, the producer re-sends in order |
| Application restarts and re-sends | No | New PID, sequences start at 0 again, broker cannot match old batches |
| Same data written by two producers | No | Different PIDs |
| Writes to several partitions or topics | Per partition only | Sequences are per partition; no atomicity across partitions |
| Consumer processes a record twice | No | Idempotence is on the produce side only |

Atomic writes across partitions, and exactly-once across restarts when a consumer reads and then produces, need **transactions** (a `transactional.id`, which gives a stable identity across restarts, plus the transaction coordinator). Idempotence is the foundation transactions build on, and consumers that must be duplicate-safe still need an idempotent sink or a unique record id.

> **Pitfall:** A restart is the usual source of "idempotent producer" duplicates. If a service crashes after sending but before recording that it did, the next incarnation re-sends and gets a new PID. Make the pipeline duplicate-safe downstream (unique event id and an upsert) or use transactions with a stable `transactional.id`.

::: deeper
**Broker state and expiry.** The leader stores PID state in the producer state manager and snapshots it next to the log segments, so it survives restarts and leader changes (followers rebuild it by replaying the log, since the PID and sequence are in each batch). State is dropped after `producer.id.expiration.ms` of inactivity; the documentation recommends a value at least as large as `delivery.timeout.ms` so state does not expire during retries. If state for a PID is gone (expired, or the last record was deleted by retention) a late retry can raise `UnknownProducerIdException`; the client handles it by obtaining a new identity. Millions of short-lived producers (a PID per CLI invocation, say) mean broker memory and snapshot cost grow with the number of active PIDs.

**Epoch.** The epoch fences zombies and lets the client recover: when the producer must start sequences again for a partition (for example after an unrecoverable sequence error), it asks for a bumped epoch and restarts at sequence 0, rather than failing for good. Transactions use the epoch to fence an older instance with the same `transactional.id`.

**Failure modes you can see.** `OutOfOrderSequenceException` in client logs means the broker saw a gap: either an earlier batch was lost or its PID state was removed. `DuplicateSequenceException` is handled internally and not shown to the application: the batch is simply acknowledged. Broker-side, duplicates appear only as non-advancing sequences in the producer state, not in the log.

> **Interview:** "Is a Kafka producer exactly-once?" A senior answer: by default it is idempotent: the PID and per-partition sequence numbers let the leader discard retried duplicates and keep order within one producer session and partition. That is not end-to-end exactly-once. A restarted producer has a new PID, so application re-sends duplicate, and nothing covers a consumer that reprocesses. For stronger semantics use transactions with a `transactional.id` (atomic multi-partition writes plus consumer offsets) and `read_committed` consumers, or keep the sink idempotent with a unique event id.
:::

::: check
?? What three things identify a batch for deduplication on the broker?
The producer id, the producer epoch (which fences older instances) and the base sequence number, per partition.

?? Why is the idempotent in-flight limit 5?
The broker remembers metadata for only the last five batches per producer and partition, so more than five in flight could not be validated for duplicates.

?? A service re-sends a record after a crash and the topic shows it twice. Idempotence was on. Why?
The new process got a new producer id, so the broker could not recognise the batch as a retry. Use transactions or an idempotent sink.
:::

::: resources
- Spec: [KIP-679: Producer will enable the strongest delivery guarantee by default](https://cwiki.apache.org/confluence/display/KAFKA/KIP-679%3A+Producer+will+enable+the+strongest+delivery+guarantee+by+default) · design doc
- Spec: [KIP-98: Exactly Once Delivery and Transactional Messaging](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) · where PID and sequence numbers were designed
- Docs: [Kafka design: message delivery semantics](https://kafka.apache.org/43/design/design/#message-delivery-semantics) · idempotent and transactional producer
- Blog: [Exactly-once Semantics are Possible: Here's How Kafka Does it](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/) · Confluent
- Repo: [ProducerStateManager.java](https://github.com/apache/kafka/blob/trunk/storage/src/main/java/org/apache/kafka/storage/internals/log/ProducerStateManager.java) · broker-side PID state
:::

## Tuning and large messages

The last topic turns the mechanisms into settings.

### Throughput, latency and durability presets; large messages

::: plain
A producer is a delivery business with three dials: how fast it moves goods (throughput), how soon each parcel leaves (latency), and how sure you are the parcel arrived (durability). You cannot max all three, but two of them often cost little, and the third has a clear price.
:::

**Start from the defaults.** Current defaults are already sensible: `acks=all`, idempotence on, `linger.ms=5`, `batch.size=16384`, no compression. Change one dial at a time and read the producer metrics.

| Goal | Settings | Cost |
|---|---|---|
| Durability | `acks=all`, idempotence, topic `min.insync.replicas=2`, replication factor 3, generous `delivery.timeout.ms` | Writes wait for replication; unavailable when ISR below 2 |
| Throughput | `linger.ms` 10 to 50, `batch.size` 64 to 256 KiB, `compression.type=zstd` or `lz4`, larger `buffer.memory`, async sends | Tens of ms extra latency, more memory and CPU |
| Latency | `linger.ms` 0 to 5, no big batches, `lz4` or none, keep `acks=all` unless loss is acceptable | Smaller batches, more requests, lower throughput |
| Fire-and-forget metrics | `acks=1` or `0`, higher linger | Loss on leader failure (1) or silently (0) |

```properties
# throughput-oriented producer, durable
acks=all
enable.idempotence=true
linger.ms=20
batch.size=131072
compression.type=zstd
buffer.memory=134217728
```

All names in this block are valid Java settings. In `confluent-kafka` (librdkafka 2.16, tried here) every name except `buffer.memory` is accepted; librdkafka calls that one `queue.buffering.max.kbytes`.

**Large messages.** The size limits chain together, and each hop can reject a record:

1. Producer `max.request.size` (default 1 MiB): cap on a request and effectively on an uncompressed batch.
2. Broker `message.max.bytes` (default 1048588), per topic `max.message.bytes`: largest record batch after compression.
3. Follower fetch size and consumer `max.partition.fetch.bytes` and `fetch.max.bytes`: if a batch exceeds them it can still be fetched (consumers always make progress), but memory use grows.

The broker's `message.max.bytes` applies to the compressed batch, while the producer's `max.request.size` applies to the uncompressed size, so compression helps only on the broker side. Raising all limits to tens of MB works technically, but large records inflate producer memory (a batch buffer per partition), slow replication, create head-of-line blocking for every other record in the partition and strain consumers. The usual answer is the **claim-check pattern**: write the payload to object storage (MinIO, S3-compatible, HDFS), send a small record with the object URI, size and checksum, and have the consumer fetch the payload on demand. It keeps topics fast and retention cheap; its costs are a second system to keep consistent (the object must exist before the record is visible, and lifecycle rules must outlive consumers) and no atomicity between the two writes. Alternatives are chunking a payload into numbered records (needs reassembly and keys that keep chunks together) or compressing and trimming the payload.

> **Tip:** Measure the compressed size, not the uncompressed one, when sizing against `message.max.bytes`; a 3 MB JSON document may fit comfortably under 1 MiB with zstd.

::: deeper
**Callbacks and `flush()`.** Calling `flush()` from inside a send callback blocks the sender thread while waiting for the sender thread to finish batches, a deadlock. The Kafka 4.1 upgrade notes state that `flush` now detects the potential deadlock and prohibits its use inside a callback, replacing a silent hang with an exception: a 4.4.0 client throws `KafkaException: KafkaProducer.flush() invocation inside a callback is not permitted because it may lead to deadlock.` Do not call `flush()` from callbacks or from code the sender thread runs, and use the callback only to record the outcome.

> **Interview:** "Throughput is low and latency is high at the same time. What do you check?" A senior answer: a producer that is both slow and late is usually waiting, not working. Look at `record-queue-time-avg` (waiting in the accumulator), `request-latency-avg` (broker), `buffer-available-bytes` (backpressure), `batch-size-avg` against `batch.size` and `compression-rate-avg`. Low batch size with many requests suggests too much partition fan-out or `linger.ms` too low for the rate; high request latency points at broker disk, network or an ISR shrinking; full buffers mean the broker cannot keep up. Fix the identified bottleneck first, then adjust linger, batch size and compression.
:::

::: check
?? A 5 MB record fails with `RecordTooLargeException`. Which settings apply and what is the better design?
`max.request.size` on the producer and `message.max.bytes` (or `max.message.bytes`) on the broker and topic. Better: store the payload in object storage and send a claim-check reference.

?? Which preset favours latency and what do you pay?
Small `linger.ms` (0 to 5), small batches and cheap or no compression, keeping `acks=all`; you pay lower throughput and more requests per record.

?? Why must you not call `flush()` inside a callback?
Callbacks run on the sender thread, and `flush()` waits for that thread to complete outstanding batches, so it waits on itself; current clients raise an exception to prevent the deadlock.
:::

::: resources
- Docs: [Optimizing your Kafka deployment](https://docs.confluent.io/cloud/current/client-apps/optimizing/overview.html) · Confluent, throughput, latency, durability, availability
- Docs: [Producer configs](https://kafka.apache.org/43/configuration/producer-configs/) · `max.request.size`, `buffer.memory`, `compression.type`
- Docs: [Broker configs: message.max.bytes](https://kafka.apache.org/43/configuration/broker-configs/) · broker and topic size caps
- Spec: [KIP-1118: Add Deadlock Protection on Producer Network Thread](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1118%3A+Add+Deadlock+Protection+on+Producer+Network+Thread) · flush inside callbacks
- Article: [Claim Check pattern](https://www.enterpriseintegrationpatterns.com/patterns/messaging/StoreInLibrary.html) · enterprise integration patterns
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| Send path | Serialize, partition, append to accumulator batch; sender thread drains per broker |
| `buffer.memory` | 32 MiB pool; full pool blocks `send()` up to `max.block.ms` (60 s) |
| Batch triggers | `batch.size` 16384 bytes full, or `linger.ms` (5 since 4.0), whichever first |
| Batches | Per partition; a request holds at most one per partition |
| Compression | `none` default; per batch, `lz4` or `zstd` usual; levels per codec |
| Partitioner | Partition given, else `murmur2(key) % n`, else uniform sticky |
| Key design | Entity needing order, many even values; avoid country or status |
| Partition count | Changing it remaps keys; cannot be reduced |
| Retry clocks | `delivery.timeout.ms` 2 min, `request.timeout.ms` 30 s, `retry.backoff.ms` 100 up to 1 s |
| Expiring N records | Not delivered within `delivery.timeout.ms`; look at the brokers |
| In flight | Default 5; reorders on retry unless idempotent; max 5 with idempotence |
| Idempotence | PID, epoch, per-partition sequence; default on with `acks=all` since 3.0 |
| Idempotence limits | One session, one partition; a restart gets a new PID |
| Size limits | `max.request.size` 1 MiB, `message.max.bytes` 1048588 |
| Large payloads | Claim check: object storage plus a reference |
| Shutdown | `flush()` or `close()`; never `flush()` in a callback |

### Practice

::: try
**1. Trigger analysis.** A producer writes 2,000 records per second in total, 500 bytes each, spread evenly over 100 partitions with the defaults. Which trigger sends batches, and what would you change?
:::

?? Answer to 1
Each partition receives 20 records per second, about 10 KB per second, so a 5 ms linger collects at most one record and the 16 KiB batch never fills: every batch holds one record. Raising `linger.ms` helps little at this rate. The real fix is fewer partitions per producer (or one producer per subset of partitions), plus `lz4` or `zstd`; check `records-per-request-avg` to confirm.

::: try
**2. Duplicate investigation.** A topic shows duplicate events. Producers use default settings. List the causes you would check.
:::

?? A solution to 2
Idempotence covers retries within one session and partition only. Check for producer restarts that replay from a source (new PID), several producer instances or a retry layer in the application writing the same event, and consumers that reprocess after a rebalance. The fix is a unique event id with an idempotent sink, or transactions with a stable `transactional.id` when consuming and producing together.

::: try
**3. Key design.** Choose a key and partition count for a `payments` topic of 40 MB/s where per-account order matters and one merchant accounts for 30 percent of traffic.
:::

?? A solution to 3
Key by account id, which keeps per-account order. If the big merchant's accounts are spread across many ids the load stays even; if all use one id, that key is a hot partition, so split it with a sub-key such as account plus a bounded sequence bucket only if order between buckets is not needed. Choose partitions from the consumer-side throughput with headroom (for example 24 to 48), because later changes remap keys.

::: try
**4. Incident.** After a broker restart the producer logs `Expiring 800 record(s)` and some service requests fail. Walk through diagnosis and config changes.
:::

?? A solution to 4
Records waited longer than `delivery.timeout.ms` (2 minutes). Check whether partitions had a leader and whether the ISR stayed at or above `min.insync.replicas` during the restart, and the restart pace (wait for the ISR to recover between brokers). On the client, confirm callbacks surface errors, and reduce user-visible stalls by setting `max.block.ms` and `delivery.timeout.ms` to what the service can tolerate, with retries or a dead-letter path above the producer. Do not set `acks=0` to hide the errors.

::: try
**5. Throughput preset.** Write producer settings for a log shipper that must not lose data but can accept 100 ms of delay, and name what you would monitor.
:::

?? A solution to 5
```properties
acks=all
enable.idempotence=true
linger.ms=50
batch.size=131072
compression.type=zstd
delivery.timeout.ms=120000
```
Monitor `batch-size-avg`, `compression-rate-avg`, `record-queue-time-avg`, `buffer-available-bytes`, `record-retry-rate` and `record-error-rate`.

### What comes next

This section followed a record from `send()` to the broker and tuned the settings along the way. The next section, [Consumers, groups and rebalancing](#kcons), covers the reading side: how consumer groups divide partitions, how offsets are committed, what a rebalance costs and how to tune polling.
