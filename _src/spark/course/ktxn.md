This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The problem transactions solve

::: plain
A typical stream processor reads from topic A, transforms, writes to topic B, and commits its offsets on A. If it crashes between writing to B and committing offsets, it restarts, re-reads the same input, and writes duplicates to B. If it commits first and crashes before writing, output is lost. Idempotent producers do not help across restarts. **Kafka transactions** make "write outputs + commit input offsets" a single atomic unit.
:::

[[fig:txn]]

### The API

```python
from confluent_kafka import Producer, Consumer
producer = Producer({"bootstrap.servers": "broker:9092", "transactional.id": "orders-enricher-0"})
consumer = Consumer({"bootstrap.servers": "broker:9092", "group.id": "enricher",
                     "enable.auto.commit": False, "isolation.level": "read_committed"})
consumer.subscribe(["orders"])
producer.init_transactions()

while running:
    msgs = consumer.consume(500, timeout=1.0)
    if not msgs: continue
    producer.begin_transaction()
    try:
        for m in msgs:
            producer.produce("orders-enriched", key=m.key(), value=enrich(m.value()))
        producer.send_offsets_to_transaction(consumer.position(consumer.assignment()),
                                             consumer.consumer_group_metadata())
        producer.commit_transaction()
    except Exception:
        producer.abort_transaction()
        # rewind the consumer to the last committed offsets before retrying
        raise
```

### What happens underneath

1. **`initTransactions`**: the producer finds its **transaction coordinator** (a broker chosen by hashing the `transactional.id`), which assigns a producer id and **bumps the epoch** for that transactional id. Any older producer instance with the same id (a "zombie" that was presumed dead but is still running) is now **fenced**: its writes and commits are rejected with `ProducerFencedException`.
2. **`beginTransaction`** starts a local transaction.
3. Each **send** to a new partition registers that partition with the coordinator, which records it in the internal `__transaction_state` topic. Records are written to the partitions normally but marked as transactional.
4. **`sendOffsetsToTransaction`** adds the consumer group's offsets (written to `__consumer_offsets`) to the same transaction.
5. **`commitTransaction`**: the coordinator records "prepare commit", writes a **commit marker** into every partition involved (including `__consumer_offsets`), then records "complete". **Abort** writes abort markers instead.

If the producer dies mid-transaction, the coordinator aborts the transaction after `transaction.timeout.ms`, or immediately when a new instance with the same transactional id initializes.

### What consumers see

Consumers with `isolation.level=read_committed` only return records from committed transactions. They read up to the **last stable offset (LSO)**, the first offset belonging to a transaction that is still open, so an open transaction delays everything after it in that partition. Records from aborted transactions are filtered out. With the default `read_uncommitted`, consumers see everything, including records from aborted transactions.

> **Pitfall:** A long-running or hung transaction holds back the LSO, so read_committed consumers on that partition stall even though new committed data exists behind it. Keep transactions short and set `transaction.timeout.ms` sensibly.

### Recent hardening

- **KIP-890** (Transactions Server-Side Defense, phase 2 in Kafka 4.0, transaction protocol version 2): brokers verify that a transaction is ongoing before accepting transactional writes, and the epoch is bumped per transaction, closing edge cases that could leave **hanging transactions** or let late writes from a previous transaction slip in.
- **KIP-1050** (4.1): transaction errors are grouped into clear categories (retriable, abortable, application-recoverable, fatal), so client code knows whether to retry, abort and retry, or restart.

### Kafka Streams and Connect

Kafka Streams uses transactions internally when `processing.guarantee=exactly_once_v2`: each stream thread uses one producer for all its tasks (the "v2" improvement from KIP-447, which scaled better than one producer per task). Kafka Connect supports exactly-once **source** connectors (KIP-618, 3.3), writing records and source offsets in one transaction.

### Where exactly-once stops

Transactions cover **Kafka topics and Kafka offsets** only. When the output goes to a database, a file system or an API, Kafka cannot include that write in the transaction. Then you need either:

- an **idempotent sink** (upsert by a unique key, or store and check processed message ids), or
- a **two-phase commit** coordinated with the external system (as Flink's Kafka and file sinks do).

Spark Structured Streaming does not use Kafka transactions for its Kafka sink, which is why that sink is at-least-once.

### Check yourself

::: check
?? What problem do Kafka transactions solve that idempotence does not?
They make writing outputs to several partitions and committing input offsets atomic across producer restarts, enabling exactly-once consume-transform-produce.

?? What is zombie fencing?
When a new producer instance initializes with the same transactional.id, the coordinator bumps the epoch, and the old instance's writes are rejected with ProducerFencedException.

?? What is the last stable offset?
The first offset of a still-open transaction in a partition; read_committed consumers cannot read beyond it.

?? Why can a stuck transaction stall consumers?
It holds the LSO back, so read_committed consumers on that partition cannot read later committed records until it completes or times out.

?? Are Kafka transactions enough for exactly-once into PostgreSQL?
No; the database write is outside the transaction. Use idempotent upserts or store offsets with results in the same database transaction.

?? What does `exactly_once_v2` in Kafka Streams improve?
It uses one transactional producer per thread rather than per task, which scales much better.
:::

## Topics

The essentials of this area, one topic at a time.

### Transactional producer: `transactional.id`, `initTransactions`, `beginTransaction`, `commitTransaction`

A stable `transactional.id` identifies the producer across restarts; writes between begin and commit become visible atomically.

### Transaction coordinator and `__transaction_state`

A broker-side coordinator tracks each transaction's state in an internal topic.

### Producer epochs and zombie fencing

`initTransactions` bumps the epoch for the transactional id; any older producer instance with the same id is fenced and its writes rejected.

### Transaction markers, last stable offset (LSO), `isolation.level=read_committed`

On commit or abort the coordinator writes markers into each partition. read_committed consumers read only up to the LSO, the first offset of a still-open transaction, and skip aborted records.

### Consume-transform-produce with `sendOffsetsToTransaction`

Committing the input offsets inside the same transaction as the output makes the read-process-write loop exactly-once.

### Transactions server-side defense (KIP-890) and transaction version 2

Brokers verify that a transaction is ongoing before accepting writes, closing gaps that could leave hanging transactions.

### Consistent transaction error handling (KIP-1050)

Kafka 4.1 groups transaction errors into clear categories so applications know whether to retry, abort or restart.

### Exactly-once in Kafka Streams (`processing.guarantee=exactly_once_v2`)

Kafka Streams uses transactions internally; v2 needs only one producer per thread, scaling better.

### Why exactly-once stops at Kafka's boundary; end-to-end needs idempotent sinks

Transactions cover Kafka topics and offsets. Writing to a database or file system needs idempotent writes or a two-phase commit with that system.
