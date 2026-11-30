This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The arc of Kafka

::: plain
Kafka was built at LinkedIn around 2010 as a high-throughput log for activity data and open-sourced through Apache. Its history is a steady march from "fast but loose" to strong guarantees and simpler operations: replication, then security, then exactly-once, then cooperative rebalancing, then removing ZooKeeper, then queues.
:::

[[fig:kafkaTimeline]]

### The milestones that matter in interviews

| Version | What arrived | Why it matters |
|---|---|---|
| 0.8 | Intra-cluster **replication** | Before it, a broker failure lost its partitions |
| 0.9 | New Java consumer, **Kafka Connect**, **security** (TLS, SASL, ACLs), quotas | The modern consumer group protocol and data integration |
| 0.10 | **Kafka Streams**, message timestamps | Stream processing as a library; time-based lookups |
| 0.11 | **Idempotent producer**, **transactions** (KIP-98), headers, v2 message format | Exactly-once semantics |
| 2.4 | **Static membership** (KIP-345), **incremental cooperative rebalancing** (KIP-429), **follower fetching** (KIP-392), sticky partitioner (KIP-480) | Far fewer and cheaper rebalances; cheaper cross-zone reads |
| 2.5-2.6 | Scalable exactly-once (KIP-447), Streams `exactly_once_beta` | One producer per thread instead of per task |
| 2.8 | **KRaft** early access | First step to removing ZooKeeper |
| 3.0 | `acks=all` and **idempotence on by default** (KIP-679); `exactly_once_v2` naming (KIP-732) | Safe defaults |
| 3.3 | **KRaft production-ready** for new clusters (KIP-833); strictly uniform sticky partitioner (KIP-794); exactly-once source connectors (KIP-618) | ZooKeeper-free production clusters |
| 3.6 | **Tiered storage** early access | Retention decoupled from broker disks |
| 3.7 | New consumer rebalance protocol (**KIP-848**) early access | Broker-side assignment previewed |
| 3.9 | Tiered storage production-ready; **last release with ZooKeeper** | The migration bridge |

### Kafka 4.x

**4.0 (18 March 2025)**: the biggest release in years.
- **KRaft only**: ZooKeeper removed. Clusters must migrate on 3.x first.
- **KIP-848 GA**: the new consumer rebalance protocol (`group.protocol=consumer`).
- **Share groups** (Queues for Kafka, KIP-932) early access; **Eligible Leader Replicas** (KIP-966) preview; transactions server-side defense (KIP-890).
- Java 17 for brokers, Connect and tools; Java 11 for clients and Streams.
- Old message formats (v0/v1) and old protocol versions removed; **MirrorMaker 1 removed**.
- New defaults (KIP-1030), notably **`linger.ms` from 0 to 5 ms**; duration-based `auto.offset.reset` (KIP-1106).

**4.1 (4 September 2025)**: share groups preview; Streams rebalance protocol (KIP-1071) early access; consistent transaction error handling (KIP-1050); plugin metrics (KIP-877); OAuth jwt-bearer grant.

**4.2 (17 February 2026)**: **share groups production-ready**, with RENEW acknowledgements (KIP-1222) and lag metrics; the Streams rebalance protocol GA (limited features); Streams **dead letter queues** (KIP-1034); Java 25 support.

**4.3 (22 May 2026, current)**: cordoned log directories (KIP-1066); follower fetch from tiered offsets (KIP-1023); more share group configuration; OAuth client assertions; headers in Streams state stores; the classic consumer rebalance protocol begins deprecation (warning logged).

### Upgrade notes worth knowing

- **ZooKeeper to KRaft** must happen on 3.x (3.9 is the last bridge) before moving to 4.0.
- **Client compatibility**: Kafka 4.0 removed very old protocol versions, so ancient clients must be upgraded before brokers.
- **Default changes** such as `linger.ms=5` slightly change latency and batching behaviour of producers that relied on defaults.
- **Moving consumers to KIP-848** is an opt-in client setting; test rebalance behaviour and remember session timeouts become broker-side settings.

### Check yourself

::: check
?? Which version introduced exactly-once semantics, and which made idempotence the default?
0.11 introduced idempotence and transactions; 3.0 made idempotence and acks=all the default.

?? What did Kafka 2.4 contribute to consumer stability?
Static membership and incremental cooperative rebalancing (plus follower fetching and the sticky partitioner).

?? Can you upgrade a ZooKeeper-based 3.6 cluster directly to 4.0?
No; migrate to KRaft on a 3.x release (3.9 is the last with ZooKeeper support) first, then upgrade to 4.0.

?? When did share groups become production-ready?
Kafka 4.2 (early access in 4.0, preview in 4.1).

?? Which producer default changed in 4.0?
linger.ms changed from 0 to 5 ms (KIP-1030).
:::

## 0.x to 3.x

The essentials of this area, one topic at a time.

### 0.8: intra-cluster replication

Before 0.8, a broker failure lost its partitions.

### 0.9: new Java consumer, Kafka Connect, security (TLS, SASL, ACLs), quotas

The modern consumer and Connect framework arrived.

### 0.10: Kafka Streams, message timestamps

Stream processing as a library.

### 0.11: idempotent producer, transactions and exactly-once, record headers, message format v2

Exactly-once semantics (KIP-98).

### 2.4: static membership (KIP-345), incremental cooperative rebalancing (KIP-429), follower fetching (KIP-392), sticky partitioner (KIP-480)

A big release for consumer stability and cost.

### 2.5-2.6: scalable exactly-once (KIP-447; Streams `exactly_once_beta`), renamed `exactly_once_v2` in 3.0 (KIP-732)

Reduced the producers needed for exactly-once in Streams.

### 2.8: KRaft early access

First release able to run without ZooKeeper, not for production.

### 3.0: idempotence and `acks=all` on by default (KIP-679)

Strongest producer guarantees became default.

### 3.3: KRaft production-ready for new clusters (KIP-833), strictly uniform sticky partitioner (KIP-794), exactly-once source connectors (KIP-618)

KRaft became usable in production.

### 3.6: tiered storage early access

Remote storage for older segments.

### 3.7: new consumer rebalance protocol (KIP-848) early access

Server-side assignment previewed.

### 3.9: tiered storage production-ready; last release supporting ZooKeeper

The bridge release for ZooKeeper migration.

## 4.x

The essentials of this area, one topic at a time.

### 4.0 (Mar 2025): KRaft only, ZooKeeper removed; KIP-848 GA; share groups early access; ELR preview; transactions server-side defense; Java 17 brokers, Java 11 clients; old message formats and protocol versions removed; MirrorMaker 1 removed; `linger.ms` default 0 → 5 ms (KIP-1030)

The biggest Kafka release in years.

### 4.1 (Sep 2025): share groups preview; Streams rebalance protocol early access; consistent transaction errors; plugin metrics; OAuth jwt-bearer

Incremental improvements.

### 4.2 (Feb 2026): share groups (Queues) production-ready with RENEW acks and lag metrics; Streams rebalance protocol GA (limited); Streams dead letter queues; Java 25 support

Kafka Queues became production-ready.

### 4.3 (May 2026): cordoned log directories, follower fetch from tiered offsets, more share group configs, OAuth client assertions, Streams headers in state stores, classic rebalance protocol deprecation begins

The latest release.
