This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### Sizing a cluster

::: plain
System design rounds often ask you to size Kafka. Work from requirements to numbers, stating assumptions.
:::

**Worked example.** 200,000 events per second at 1 KB, 7 days retention, replication factor 3, three consumer groups.

- Ingress: 200,000 × 1 KB ≈ **200 MB/s** (before compression; assume 4× compression gives 50 MB/s on disk and network).
- Storage: 50 MB/s × 86,400 s × 7 days × 3 replicas ≈ **91 TB**, plus 30-40% headroom: about 125 TB.
- Replication traffic: each byte is copied to 2 followers: 100 MB/s more between brokers.
- Egress: 3 consumer groups × 50 MB/s = 150 MB/s (more during catch-up after outages).
- Brokers: if one broker comfortably handles ~75-100 MB/s of combined traffic and ~12 TB of disk, about **12 brokers**, spread across 3 availability zones.

**Partitions.** Measure (or assume) per-partition throughput for producer and consumer, for example 10 MB/s for the consumer's processing. Target throughput 50 MB/s compressed (or the uncompressed rate if processing is the bottleneck) divided by that gives the minimum, then add headroom for growth because adding partitions later remaps keys. Also make the count at least the maximum consumer parallelism you want. Here: perhaps 48-96 partitions.

Too many partitions has costs: more open files and memory per broker, more metadata, slower leader elections and recovery, and more small batches. KRaft supports far more partitions than ZooKeeper-based clusters, but the per-partition costs remain.

### Day-two operations

- **Rolling restarts and upgrades.** One broker at a time; **controlled shutdown** moves leadership away first so clients see few errors. Wait for under-replicated partitions to return to zero before the next broker.
- **Partition reassignment.** Moving replicas between brokers (for new brokers, removing old ones, balancing disk) with `kafka-reassign-partitions.sh`, throttled so replication does not starve clients. **Cruise Control** automates balancing from load metrics.
- **Leader balance.** Preferred leader election keeps leadership spread evenly.
- **Cordoning log directories** (KIP-1066, Kafka 4.3) stops new partitions being placed on a disk you plan to remove.
- **Quotas** cap the bytes per second or request rate of individual clients so one runaway producer or backfill cannot hurt others.
- **Kubernetes**: operators such as **Strimzi** manage clusters, topics and users as Kubernetes resources.

### Metrics that matter

| Metric | Healthy value | If not |
|---|---|---|
| `UnderReplicatedPartitions` | 0 | A follower is slow or a broker is down |
| `UnderMinIsrPartitionCount` | 0 | `acks=all` writes to these partitions are failing |
| `OfflinePartitionsCount` | 0 | Partitions have no leader: data unavailable |
| `ActiveControllerCount` | Exactly 1 across controllers | Controller election problems |
| Request latency (produce, fetch), split into queue/local/remote/response | Stable | Remote time high: waiting on followers; queue time high: overloaded threads |
| Network and request handler idle ratio | Comfortably above 0.3 | Brokers saturated |
| Disk usage and I/O wait | Headroom | Retention or partition placement issues |
| Consumer lag per group and partition | Stable or shrinking | Consumers too slow, skew, rebalance loops |

**Lag monitoring**: `kafka-consumer-groups.sh --describe --group billing` shows current offset, log end offset and lag per partition. Tools such as **Burrow** evaluate lag trends per group (is it shrinking, stable or growing), which is more useful than raw thresholds.

### Command-line tools

```text
kafka-topics.sh --bootstrap-server b:9092 --create --topic orders --partitions 48 --replication-factor 3 \
  --config min.insync.replicas=2 --config retention.ms=604800000
kafka-configs.sh --bootstrap-server b:9092 --alter --entity-type topics --entity-name orders --add-config retention.ms=259200000
kafka-consumer-groups.sh --bootstrap-server b:9092 --describe --group billing
kafka-consumer-groups.sh --bootstrap-server b:9092 --group billing --topic orders --reset-offsets --to-datetime 2026-11-13T00:00:00.000 --dry-run
kafka-dump-log.sh --files /var/kafka-logs/orders-3/00000000000005242880.log --print-data-log
```

Offsets can only be reset for a group with no active members. Always run `--dry-run` before `--execute`. The **Admin API** offers the same operations programmatically for automation.

### Multi-region designs

- **Stretch cluster** across availability zones in one region (with rack awareness): the default for high availability.
- **Active-passive across regions** with MirrorMaker 2: a standby cluster replicates topics and translated consumer offsets; failover moves clients and accepts a small replication lag.
- **Active-active**: each region produces locally and replicates to the other, with region-prefixed topics to avoid loops; consumers must handle data from both. Conflict-free design (no two regions updating the same entity) matters more than the tooling.

### Security

- **Encryption**: TLS on listeners (remember it disables zero-copy and costs CPU).
- **Authentication**: SASL mechanisms PLAIN, SCRAM, GSSAPI (Kerberos) and OAUTHBEARER; Kafka 4.1 added the OAuth jwt-bearer grant and 4.3 client assertions for client credentials.
- **Authorization**: ACLs per principal on topics, groups, transactional ids and the cluster.

### Check yourself

::: check
?? Size storage for 80 MB/s compressed ingress, 3 days retention, RF 3.
80 MB/s × 86,400 × 3 days × 3 ≈ 62 TB, plus headroom.

?? Why choose partition counts with growth headroom?
Adding partitions later changes key-to-partition mapping and breaks per-key ordering during the transition.

?? `UnderMinIsrPartitionCount` is 4. What does it mean for producers?
acks=all producers writing to those four partitions get NotEnoughReplicas errors until enough replicas are back in sync.

?? How do you reset a consumer group to replay from midnight?
Stop all members, then use kafka-consumer-groups with reset-offsets to-datetime, first with dry-run, then execute.

?? What is the difference between active-passive and active-active multi-region Kafka?
Active-passive replicates to a standby used only on failover; active-active produces in both regions and replicates both ways, requiring loop prevention and conflict-free data ownership.
:::

## Sizing

The essentials of this area, one topic at a time.

### Choosing partition count: target throughput ÷ per-partition throughput, consumer parallelism, future growth

Measure throughput per partition for producers and consumers, divide the target by the smaller one, and leave headroom because adding partitions later changes key mapping.

### Costs of too many partitions: metadata, open files, recovery time

Each partition has segments, file handles and replication work; very high counts slow leader elections and recovery.

### Adding partitions breaks key-to-partition mapping

Existing keys may hash to different partitions after the change, breaking per-key ordering for in-flight data.

### Disk sizing from throughput × retention × replication factor

For example 50 MB/s × 7 days × RF 3 is about 90 TB across the cluster, plus headroom.

### Network as the common bottleneck

Replication multiplies inbound traffic and every consumer group adds outbound traffic.

## Operations

The essentials of this area, one topic at a time.

### Partition reassignment and Cruise Control

Move partitions between brokers to balance load; Cruise Control automates balancing from metrics.

### Rolling restarts and controlled shutdown

Restart one broker at a time; controlled shutdown moves leadership away first to avoid errors.

### Key metrics: UnderReplicatedPartitions, UnderMinIsrPartitionCount, OfflinePartitionsCount, ActiveControllerCount, request latency, consumer lag

Under-replicated partitions signal a slow or dead broker; offline partitions mean data is unavailable; exactly one active controller should exist.

### Lag monitoring tools: Burrow, kafka-consumer-groups, exporters

Burrow evaluates lag trends per group; Prometheus exporters feed dashboards and alerts.

### Quotas for producers and consumers

Byte-rate and request quotas protect the cluster from noisy clients.

### Cordoning log directories (KIP-1066, 4.3)

Stop new partitions from being placed on a log directory, for example before decommissioning a disk.

### Multi-region: MirrorMaker 2, stretch clusters, active-active vs active-passive

Replicate between regional clusters, or stretch one cluster across zones; active-active needs conflict-free topic design.

## Tooling

The essentials of this area, one topic at a time.

### `kafka-topics.sh`, `kafka-configs.sh`, `kafka-reassign-partitions.sh`

Create and describe topics, change configs dynamically, and move partitions.

### `kafka-consumer-groups.sh`: describe lag, reset offsets

Shows per-partition lag and resets a group's offsets (with `--dry-run` first).

### Console producer and consumer, `kafka-dump-log.sh` for inspecting segments

Quick testing tools; `kafka-dump-log.sh` prints batches and records from segment files.

### Admin client API for automation

Programmatic topic, config, ACL and group management.

### Kafka on Kubernetes with Strimzi

An operator that manages Kafka clusters, topics and users as Kubernetes resources.

## Security

The essentials of this area, one topic at a time.

### TLS encryption, SASL (PLAIN, SCRAM, GSSAPI, OAUTHBEARER)

TLS encrypts traffic; SASL authenticates clients with passwords, Kerberos or OAuth tokens.

### OAuth jwt-bearer and client assertion grants (4.1, 4.3)

Newer OAuth flows for clients that authenticate with signed assertions instead of shared secrets.

### ACLs and authorizers

Allow or deny operations per principal on topics, groups and the cluster.
