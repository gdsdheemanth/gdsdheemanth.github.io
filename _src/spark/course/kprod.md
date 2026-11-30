This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### What happens inside `send()`

[[fig:producerFlow]]

```python
from confluent_kafka import Producer
p = Producer({"bootstrap.servers": "broker:9092", "acks": "all", "enable.idempotence": True,
              "linger.ms": 10, "compression.type": "zstd"})
p.produce("orders", key=b"cust-42", value=payload, callback=on_delivery)
p.flush()
```

(The Java client's names are used below; other clients follow the same design.)

1. **Serialize** the key and value to bytes.
2. **Partition**: if a partition is given, use it; if the record has a key, `murmur2(key) % numPartitions`; if not, the default partitioner sticks to one partition until a batch fills, then moves on (**uniform sticky partitioning**, KIP-794), which makes batches larger than round-robin would.
3. **Accumulate**: the record is appended to the open **batch** for that partition in the **record accumulator**, a memory pool of `buffer.memory` (32 MB). If the pool is full, `send()` blocks for up to `max.block.ms` and then throws.
4. The background **sender thread** ships a batch when it reaches `batch.size` (16 KB) or when it has waited `linger.ms` (5 ms by default since Kafka 4.0; it was 0 before), grouping batches for the same broker into one request.
5. The broker replies according to `acks`; the sender completes the futures and runs your **callbacks**, or retries retriable errors.

`send()` is asynchronous. Calling `.get()` on every future (synchronous sends) serializes the pipeline and destroys throughput; use callbacks to handle errors and call `flush()` before shutdown.

### Batching and compression

Bigger batches mean fewer requests and much better compression (compression works on the whole batch). `linger.ms` trades a few milliseconds of latency for larger batches; raising it to 10-50 ms often multiplies throughput for high-volume producers. `compression.type` of `lz4` or `zstd` is the usual choice; compression happens once, at the producer, and brokers store batches compressed.

### Retries, timeouts and ordering

The producer retries retriable errors (leader changes, timeouts) until `delivery.timeout.ms` (2 minutes) has passed since `send()`, then fails the record with `TimeoutException: Expiring N record(s)`. `request.timeout.ms` bounds each individual request, and `retry.backoff.ms` spaces retries.

Retries can **reorder** records: if batch 1 fails and is retried while batch 2 (already in flight) succeeds, batch 2 lands first. Without idempotence, keeping order requires `max.in.flight.requests.per.connection=1`, which hurts throughput.

### Idempotence

With `enable.idempotence=true` (default since Kafka 3.0, together with `acks=all`), the producer gets a **producer id (PID)** and numbers each batch per partition with a **sequence number**. The broker remembers the last sequence numbers per producer and partition:

- a duplicate (a retry of a batch already written) is acknowledged but not written again;
- a gap triggers `OutOfOrderSequenceException`.

This removes duplicates caused by retries **and** keeps order with up to **5 in-flight requests** per connection. Its scope is limited: one producer session, per partition. If your application crashes and restarts, it gets a new producer id, so re-sending records it was not sure about creates duplicates. Exactly-once across restarts and across partitions needs **transactions**.

### Durability presets

| Goal | Settings |
|---|---|
| Durability | `acks=all`, `enable.idempotence=true`, topic `min.insync.replicas=2`, RF=3 |
| Throughput | Larger `batch.size` (64-256 KB), `linger.ms` 10-50, `compression.type=zstd` or `lz4`, enough `buffer.memory` |
| Latency | Small `linger.ms`, avoid large batches, keep `acks=all` unless loss is acceptable |

### Large messages

Kafka's defaults cap requests and records at about 1 MB (`max.request.size` on the producer, `message.max.bytes` on the broker or `max.message.bytes` on the topic). Raising them is possible but large records hurt memory, replication and consumers. The **claim-check pattern** is usually better: store the payload in object storage and send a small reference.

### Keys and partition design

The key decides ordering and load:

- key by the entity whose events must stay ordered (account, order, device);
- avoid keys with a few dominant values (country, status), which create **hot partitions**;
- remember that adding partitions later changes `hash(key) % n`, so existing keys may move partitions and per-key order breaks during the transition.

### Check yourself

::: check
?? When does the producer send a batch?
When it reaches `batch.size` or after `linger.ms`, whichever comes first (and grouped per broker by the sender thread).

?? Why can retries reorder records, and how does idempotence prevent it?
A failed earlier batch may be retried after a later batch succeeds; with idempotence, sequence numbers let the broker reject out-of-order writes, preserving order with up to 5 in-flight requests.

?? Does idempotence prevent duplicates when your application restarts and re-sends?
No; a new session gets a new producer id. Use transactions or idempotent consumers keyed by a unique id.

?? Your producer throws `TimeoutException: Expiring 120 record(s)`. What does it mean?
The records could not be delivered within `delivery.timeout.ms`, usually because brokers were unreachable, leaders unavailable, or the cluster overloaded.

?? How would you raise throughput for a high-volume producer?
Increase `linger.ms` and `batch.size`, enable lz4 or zstd compression, ensure enough `buffer.memory`, and use asynchronous sends with callbacks.

?? Why is keying by country a bad idea for a global orders topic?
A few countries dominate traffic, creating hot partitions that limit throughput and consumer parallelism.
:::

## Internals

The essentials of this area, one topic at a time.

### Serializer, partitioner, record accumulator, sender thread

`send()` serializes the record, picks a partition and appends it to a per-partition batch in the accumulator; a background sender thread ships ready batches to brokers.

### Default partitioner: key hash (murmur2); uniform sticky partitioning for null keys (KIP-794)

Keyed records go to `murmur2(key) % partitions`. Records without keys stick to one partition until a batch fills, then move on, improving batching.

### Batching: `batch.size`, `linger.ms` (default 5 ms since 4.0)

A batch is sent when it reaches `batch.size` (16 KB) or after `linger.ms`. Kafka 4.0 raised the default linger from 0 to 5 ms for better batching.

### Compression: `compression.type` (lz4, zstd, snappy, gzip) and levels

Compression applies per batch; larger batches compress better. lz4 and zstd are common choices.

### `buffer.memory` and `max.block.ms`

The accumulator has 32 MB by default; when full, `send()` blocks up to `max.block.ms` and then throws.

### Retries, `delivery.timeout.ms`, `request.timeout.ms`, `retry.backoff.ms`

The producer retries transient errors until `delivery.timeout.ms` (2 minutes) expires, then fails the record.

### `max.in.flight.requests.per.connection` and ordering; with idempotence, up to 5 in-flight requests still keep order

Without idempotence, more than one in-flight request can reorder records after a retry. With idempotence, sequence numbers keep order for up to 5 in-flight requests.

### Synchronous vs asynchronous `send()`, callbacks and `flush()`

`send().get()` blocks per record and is slow; use callbacks to handle errors asynchronously, and `flush()` before shutdown.

## Idempotence

The essentials of this area, one topic at a time.

### Producer ID, sequence numbers and broker-side de-duplication

Each producer gets an id and numbers its batches per partition; the broker rejects duplicates and out-of-order sequences.

### `enable.idempotence=true` and `acks=all` by default since 3.0

Since 3.0 (KIP-679) the producer gives the strongest delivery guarantees by default.

### What idempotence does and does not guarantee (single partition, single session)

It prevents duplicates from retries within one producer session per partition. A restarted producer gets a new id, so application-level retries can still duplicate unless you use transactions.

## Tuning

The essentials of this area, one topic at a time.

### Throughput vs latency vs durability presets

Throughput: larger batches, more linger, compression. Latency: small linger. Durability: `acks=all`, `min.insync.replicas=2`, idempotence.

### Large messages: `max.request.size`, `message.max.bytes`, claim-check pattern

Defaults are about 1 MB. For large payloads, store them in object storage and send a reference (claim check).

### Producer deadlock protection when calling flush in callbacks (4.1)

Calling `flush()` inside a send callback now raises an exception instead of deadlocking (KIP-1118).
