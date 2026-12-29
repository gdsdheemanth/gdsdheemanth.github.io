This section is for engineers who can already explain how Kafka stores and replicates data and who now have to run it: size a cluster on a whiteboard, keep it healthy, change it without downtime and lock it down. It assumes the storage and replication model from [Kafka basics](#kbasics), the producer and consumer settings from [Producers and consumers in depth](#kprod) and [Consumer groups and offsets](#kcons), and the replication rules (in-sync replicas, `min.insync.replicas`) from [Replication and the controller](#krepl). It is also the section that system design rounds lean on: "design a pipeline for 200,000 events per second" is a sizing question, and "what do you alert on?" is a monitoring question. Everything targets Kafka 4.x in KRaft mode on your own hardware or on Kubernetes; there is no ZooKeeper step anywhere.

**What you will be able to do afterwards**

- Turn a requirement (events per second, size, retention, replication factor, consumer groups) into disk, network, partition and broker numbers, and say which of them is the binding constraint.
- Choose a partition count with reasons, and explain the real costs of too few and too many partitions.
- Name the broker metrics that matter, give their healthy values, and read request latency broken into queue, local, remote and response time.
- Run a rolling restart, a throttled partition reassignment, a quota change and a log directory cordon without hurting clients.
- Configure TLS, SASL (SCRAM or OAUTHBEARER) and ACLs on a listener, and explain how a principal is built.
- Describe what an operator such as Strimzi does that a shell script does not.

**The mental model.** A Kafka cluster is limited by four resources: disk space (retention times throughput times replication), disk and network throughput (replication multiplies writes, consumer groups multiply reads), partitions (each has a fixed cost in files, memory and recovery time) and request-handling threads. Sizing is arithmetic on the first three. Operations is keeping those resources balanced across brokers while changing the cluster one broker at a time. Monitoring is watching a handful of counters that say "a replica is behind", "a partition is unavailable" and "a thread pool is saturated". Security is three gates on every connection: encrypt, authenticate, authorize.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Capacity planning

Sizing has a reputation for being guesswork, but most of it is multiplication. The two topics below do the multiplication in the order an interviewer expects: first the partition count, which is the one decision that is hard to undo, then the physical resources (disks, network, memory) that decide how many brokers you buy.

[[fig:kops_sizing]]

### Choosing the partition count

::: plain
A partition is a checkout lane. Too few lanes and the queue backs up at peak; too many and you need a cashier for each one, most of them idle, and closing the shop takes forever because every lane has to be shut down one by one. You also cannot move a customer from lane 3 to lane 7 without breaking the promise that one customer is always served in order.
:::

**What the partition count controls.** A partition is the unit of parallelism, of ordering and of storage placement. Producers write to one partition leader at a time, so throughput for a topic scales with the number of partitions spread over brokers. A consumer group has at most one active member per partition, so the partition count is also the ceiling on consumer parallelism (see [Consumer groups and offsets](#kcons)). Per-key ordering holds only inside one partition, so the count is tied to the key-to-partition mapping too.

**The calculation.** Take the target throughput for the topic and divide by the throughput one partition can sustain, for producers and for consumers separately. The larger result is the lower bound. Producer-side numbers depend on batching, compression and acknowledgements, so measure with `kafka-producer-perf-test.sh` on your hardware rather than quote a figure from memory. Consumer-side numbers depend on how slow your processing is; a consumer that calls a database for every record may manage only a few MB/s per partition while a stateless forwarder manages far more. Then apply three adjustments:

1. Growth: choose a count that still works at two to three times today's traffic, because changing it later is disruptive (below).
2. Consumer parallelism: the count must be at least the number of consumers you will want to run in the biggest group. A topic with 12 partitions cannot feed 24 consumers.
3. Evenness: pick a count that spreads evenly over your brokers, for example a multiple of the broker count, so no broker leads many more partitions than the rest.

**Worked example.** 200,000 events per second at 1 KB is about 200 MB/s raw. With 4x compression the wire and disk rate is about 50 MB/s. If a consumer handles 10 MB/s of compressed data per partition, the lower bound is 5 partitions for the processing side. The producer side is nowhere near the limit. That small number is misleading, because the consumers will fall behind during any catch-up and the topic will grow. Planning for 3x growth, for a 12-broker cluster and for up to 48 parallel consumers during backfills lands on 48 partitions, perhaps 96 if backfills must finish fast. The reasoning, not the exact figure, is what an interviewer wants to hear.

**Why not simply choose thousands.** Every partition is a directory with segment files, offset and time indexes, and a leader election to run when its broker fails. Costs show up in several places:

| Resource | Effect of many partitions |
|---|---|
| Open file handles and memory maps | Each segment holds a log file and two index files; the broker's file descriptor limit and `vm.max_map_count` must scale with the partition count |
| Replication | Each follower runs a fetch per partition; more partitions mean smaller batches per fetch and more request overhead |
| Failure recovery | When a broker dies, leaders are elected partition by partition; the more partitions it led, the longer clients see errors or retries |
| Metadata | Every broker caches the full partition metadata; changes propagate through the metadata log |
| End-to-end latency | Small batches spread over many partitions raise the effective latency of acks=all |

KRaft raised the number of partitions a cluster can carry because metadata is replicated through a log instead of loaded from ZooKeeper at controller failover, but the per-partition costs on the brokers remain. A common rule is to keep partitions per broker in the low thousands to tens of thousands depending on hardware, and to treat the exact limit as something you load-test.

**Adding partitions later.** Kafka lets you increase the partition count of a topic (`kafka-topics.sh --alter --partitions N`) but never decrease it. The default partitioner hashes the key and takes it modulo the partition count, so after growth the same key may land in a different partition. New records for key K then go to a partition that holds none of K's older records, and a consumer that relies on per-key order sees K's events split across two logs; stateful consumers (aggregations, compacted topics) get two partial states for one key. The safe options are to over-provision at creation, or to create a new topic with more partitions, dual-write or migrate, and cut consumers over.

> **Pitfall:** Raising the partition count of a compacted or keyed topic in place silently breaks per-key ordering and compaction guarantees for the keys that move. Do it only for topics whose consumers do not depend on key placement.

> **Tip:** Write the assumption down with the number: "48 partitions: 5 needed for 50 MB/s at 10 MB/s per consumer, tripled for growth, rounded up to a multiple of 12 brokers, matching the largest group we expect".

::: deeper
**Where the limits come from.** The broker keeps an open file handle per log segment and, for the indexes, memory maps. The operations documentation recommends at least 100,000 allowed file descriptors for the broker process as a starting point and warns that `vm.max_map_count` (often about 65,535 by default) is consumed at two map areas per segment, so tens of thousands of partitions can exhaust it (the documentation's own example is 50,000 partitions, which needs 100,000 map areas) and crash the broker with `OutOfMemoryError: Map failed`. Raise it with `sysctl` before you reach that count. Both numbers scale with partitions times (partition size divided by `segment.bytes`), so tiny segments make the problem worse.

**Leader election at scale.** When a broker fails, the controller (the active KRaft quorum leader) picks a new leader from each affected partition's in-sync replicas and records the change in `__cluster_metadata`. Brokers then apply the metadata delta. With tens of thousands of led partitions, the window between failure and a stable leader for every partition is measurable in seconds, and clients see `NOT_LEADER_OR_FOLLOWER` and retry during it. Controlled shutdown avoids this by moving leaders away before the process stops, which is why the rolling restart procedure below always uses it. See [Replication and the controller](#krepl) for the election rules.

**Key hashing detail.** The default partitioner uses murmur2 on the serialised key bytes, so the mapping is deterministic across producers written in different languages as long as their client implements the same hash. A producer in another language that hashes differently will send the same key to a different partition; this is a classic source of "ordering broke after we added a Python producer".

> **Interview:** "You started with 12 partitions and now need 48. What do you do?" A senior answer: for an unkeyed or order-insensitive topic, alter the topic in place, because only the distribution changes. For a keyed topic whose consumers hold per-key state, create a new topic with 48 partitions, mirror or dual-write from the old one, let consumers drain the old topic and switch, and keep the old topic until retention expires. Mention that in-place growth sends the same key to a different partition and that compacted topics may end up with two live copies of a key, one in each partition.
:::

::: check
?? A topic needs 120 MB/s of compressed ingest. Producers manage 25 MB/s per partition and consumers 8 MB/s per partition. What is the minimum partition count, and what would you actually create?
The consumer side dominates: 120 / 8 = 15, so at least 15 partitions. In practice add growth and parallelism headroom and round to a multiple of the broker count, for example 24 or 48.

?? A consumer group has 10 members on a topic with 6 partitions. What happens, and what is the fix?
Only 6 members get a partition; 4 sit idle. Increase the partitions (accepting the key mapping change) or run 6 members.

?? Why can you grow a topic's partition count but not shrink it?
Shrinking would require merging logs and would break offsets and ordering; Kafka only appends new empty partitions, which is also why existing keys may remap.
:::

::: resources
- Blog: [How to choose the number of partitions](https://www.confluent.io/blog/how-choose-number-topics-partitions-kafka-cluster/) · Confluent's classic throughput and latency reasoning for partition counts
- Docs: [Kafka operations](https://kafka.apache.org/43/operations/) · official operations guide: hardware, OS limits, basic operations, monitoring
- Docs: [Hardware and OS](https://kafka.apache.org/44/operations/hardware-and-os/) · file descriptor and `vm.max_map_count` guidance
- Docs: [Kafka topic configuration](https://kafka.apache.org/44/configuration/topic-configs/) · `segment.bytes`, `retention.ms`, `min.insync.replicas`
- Repo: [Kafka source, `Partitioner` and `Utils.murmur2`](https://github.com/apache/kafka) · the default key hashing in the clients module
:::

### Disks, network and the page cache

::: plain
A broker is mostly a very disciplined file clerk: it appends to the end of a file and later reads from near the end. Everything it does well comes from letting the operating system's memory act as a big desk where the recent pages already lie open. Sizing a broker means making sure the desk is large enough for the recent pages, the filing cabinet (disks) is big enough for retention, and the hallway (network) can carry the copies sent to other offices.
:::

**Disk space.** Take the compressed ingress rate and multiply by the retention window and the replication factor, then add headroom. With 50 MB/s, seven days and RF 3 the arithmetic is 50 MB/s times 86,400 seconds is 4.32 TB a day; times 7 days is 30.2 TB; times 3 copies is about 91 TB across the cluster. Add 30 to 40 percent headroom for uneven partitions, for the segment that is still open, for log cleaner space on compacted topics and so the cluster can absorb a broker failure by rebuilding its replicas elsewhere. That is about 125 TB, or roughly 10 TB per broker on 12 brokers. Note what is being assumed: 4x compression is a guess to be replaced with a measurement on real messages, and retention may be set by size (`retention.bytes`, per partition) as well as time.

**Network.** For the same example, per second the cluster receives 50 MB/s from producers, sends 100 MB/s of replication traffic (each byte copied to RF minus 1 = 2 followers) and serves 150 MB/s to three consumer groups, 300 MB/s in total, or about 25 MB/s per broker on 12 brokers. That is trivial for 10 Gbit/s links, which is the point of working it out: with this profile disk space, not bandwidth, sets the broker count. The network becomes the binding constraint when consumer fan-out is large (20 groups instead of 3), when data is not compressed, when consumers catch up after an outage (all lagging groups read at full speed at once) or when a rebalance or reassignment copies terabytes. The formula to remember: outbound traffic per broker is roughly inbound times (RF minus 1 plus number of consumer groups reading live), spread across brokers.

| Quantity | Formula | Example |
|---|---|---|
| Disk, cluster | compressed MB/s × retention seconds × RF × (1 + headroom) | 50 × 604,800 × 3 × 1.35 ≈ 122 TB |
| Replication traffic | ingress × (RF − 1) | 100 MB/s |
| Consumer egress | ingress × number of groups (live) | 150 MB/s |
| Brokers (disk bound) | cluster disk / usable disk per broker | 125 / 10 ≈ 12 |
| Brokers (network bound) | total MB/s / per-broker MB/s you trust | 300 / 12 = 25 MB/s each |

**Disks and layout.** The Kafka hardware guide says disk throughput is usually the bottleneck and that more drives help; do not share the data drives with the application log or other heavy OS activity. You can either RAID the drives into one volume or give each drive its own entry in `log.dirs` (JBOD). With JBOD, partitions are assigned round-robin and each partition lives wholly on one disk, so one busy or full disk is possible; RAID balances better but usually costs write throughput and capacity, and a RAID rebuild is so I/O heavy that the broker is effectively unavailable, so replication remains the real redundancy. EXT4 and XFS are the common filesystems; the documentation reports XFS performing better for Kafka with less variability, and recommends mounting data directories with `noatime`.

**The page cache is the second half of the design.** Kafka writes through the operating system page cache and does not call fsync per message by default; it relies on replication for durability and lets the OS flush in the background. Reads of recent data, which is what almost every live consumer does, are served from memory, and with plaintext listeners the broker can hand file pages to the socket without copying them into the JVM (zero-copy through `sendfile`). So the broker's JVM heap should stay modest (a few GB is common) and the rest of RAM should be left free for the cache. The operations guide estimates the memory needed for buffering as write throughput times about 30 seconds; for a cluster that must also serve slow readers from memory, size RAM so the hot window you care about fits: at 50 MB/s across 12 brokers each broker takes about 4 MB/s of leader traffic and about 12 MB/s of writes once the follower copies it holds for other brokers are counted (50 MB/s times RF 3, divided by 12), so even an hour of hot data per broker is only about 45 GB.

**Rack awareness.** Setting `broker.rack` lets Kafka place a partition's replicas in different racks (or availability zones), so losing a rack does not lose a partition. A partition spans min(number of racks, replication factor) racks; keep the broker count per rack equal so replicas spread evenly. With RF 3 and 3 racks, `min.insync.replicas=2`, one whole rack can fail without losing availability or acknowledged data.

> **Pitfall:** Sizing for the steady state only. Plan for the day a broker is replaced: its data (about 10 TB in the example) has to be copied over the network while production traffic continues, which can take many hours even at several hundred MB/s and is limited by the reassignment throttle you set.

> **Tip:** Keep disks below about 70 to 75 percent full in steady state. A full log directory takes that disk offline, and recovering means moving partitions under pressure.

::: deeper
**Why TLS changes the performance model.** Encrypting a listener means every byte passes through the JVM's TLS engine, so the kernel `sendfile` shortcut cannot be used for those connections and the broker spends CPU on encryption. Brokers with TLS listeners need more cores and often a lower network target per broker than plaintext ones; benchmark with the real listener configuration.

**Flush behaviour.** The documentation recommends not setting application-level fsync (`log.flush.interval.messages`, `log.flush.interval.ms`) and relying on background OS flushing plus replication, calling replication a stronger guarantee than a local flush. The corollary for sizing is that an unclean power loss of all replicas at once can lose acknowledged data that was not yet flushed; spreading replicas across racks with separate power is the mitigation, not frequent fsync.

**Tiered storage.** KIP-405 adds a remote tier so that older segments move to object storage (for example an S3-compatible store such as MinIO) while recent segments stay on local disks. It decouples retention from local disk size and changes the disk formula: local disk covers `local.retention.ms` and the remote tier covers the rest. Fetches of old data then read from the remote tier, which is slower than the page cache.

> **Interview:** "Your Kafka cluster is at 85 percent disk. Options?" A senior answer lists, in order of risk: shorten retention for low-value topics (immediate, reversible with a topic config change), delete or compact topics that are not consumed, check for skew and move large partitions to emptier brokers with a throttled reassignment, add brokers and rebalance (slow, needs headroom to do), enable compression if producers send uncompressed data, and move cold data to tiered storage. State that adding brokers alone does nothing until partitions are moved onto them.
:::

::: check
?? Size the cluster disk for 80 MB/s compressed ingress, 3 days retention, RF 3, 30 percent headroom.
80 MB/s × 86,400 × 3 days × 3 ≈ 62 TB, times 1.3 ≈ 81 TB.

?? Why leave most of the RAM unassigned to the broker's JVM heap?
Kafka reads and writes through the OS page cache; free memory is the cache that serves recent reads without disk I/O.

?? With 3 racks and RF 3, what does `broker.rack` achieve?
Each partition gets one replica per rack, so a whole rack failing leaves two replicas in the in-sync set.
:::

::: resources
- Docs: [Hardware and OS](https://kafka.apache.org/44/operations/hardware-and-os/) · disk, filesystem, page cache, file descriptor and memory-map guidance
- Docs: [Kafka operations](https://kafka.apache.org/43/operations/) · official operations guide, includes rack awareness and basic operations
- Spec: [KIP-405: Kafka Tiered Storage](https://cwiki.apache.org/confluence/display/KAFKA/KIP-405%3A+Kafka+Tiered+Storage) · the remote tier design
- Blog: [How to choose the number of partitions](https://www.confluent.io/blog/how-choose-number-topics-partitions-kafka-cluster/) · replication cost and latency in partition planning
:::

## Running the cluster

Once the cluster exists, the work is observation and change. The first topic below is about what to watch, because every change in the second topic (restarts, reassignments, quotas, cordons) is judged by those same counters: you wait for them to return to normal before you take the next step.

### Monitoring and the metrics that matter

::: plain
Think of the dashboard of a car, not the engine diagram. You do not read every sensor; you want a few lights that mean "a cylinder is misfiring" (an under-replicated partition), "the road is closed" (an offline partition) and "the engine is overheating" (threads that are never idle). Consumer lag is the distance behind the car in front: a long gap is only a problem if it keeps growing.
:::

**Where the metrics come from.** Kafka brokers expose metrics over JMX; in practice you run the JMX exporter (a Prometheus Java agent) or a similar agent and graph them in Grafana, or scrape them into whatever monitoring stack you already run on premises. Consumers and producers publish their own client-side metrics (the broker cannot know a consumer's position in flight, only its committed offset). The official Monitoring page lists every metric with its MBean name; the ones below are the set to memorise.

| Metric (MBean) | Healthy value | What it means when it is not |
|---|---|---|
| `kafka.server:type=ReplicaManager,name=UnderReplicatedPartitions` | 0 | A partition has fewer in-sync replicas than its replica set: a follower is slow, a broker is down or the network is saturated |
| `kafka.server:type=ReplicaManager,name=UnderMinIsrPartitionCount` | 0 | In-sync replicas fell below `min.insync.replicas`; `acks=all` writes to those partitions are rejected |
| `kafka.controller:type=KafkaController,name=OfflinePartitionsCount` | 0 | Partitions with no leader: reads and writes fail until a replica returns |
| `kafka.controller:type=KafkaController,name=ActiveControllerCount` | exactly one broker reports 1 in the cluster | 0 means no active controller; more than one is a split-brain symptom |
| `kafka.server:type=ReplicaManager,name=IsrShrinksPerSec`, `IsrExpandsPerSec` | 0 except around a broker going down or recovering | Repeated shrink and expand cycles mean a flapping follower |
| `kafka.server:type=ReplicaManager,name=LeaderCount` and `kafka.controller:type=KafkaController,name=PreferredReplicaImbalanceCount` | leaders roughly even across brokers | Skewed leadership overloads one broker |
| `kafka.server:type=KafkaRequestHandlerPool,name=RequestHandlerAvgIdlePercent` | ideally above 0.3 | Request handler threads are saturated |
| `kafka.network:type=SocketServer,name=NetworkProcessorAvgIdlePercent` | ideally above 0.3 | Network threads are saturated |
| `kafka.network:type=RequestMetrics,name=TotalTimeMs,request=Produce` (and `FetchConsumer`, `FetchFollower`) | stable 99th percentile | See the breakdown below |

The documentation states normal values of 0 for under-replicated partitions and under-min-ISR partitions, and "ideally above 0.3" for the two idle percentages; it gives no numeric alert thresholds, so alerts are your decision. A practical rule: page on offline partitions above 0, on under-min-ISR above 0 for more than a minute or two, and on no active controller; ticket on under-replicated partitions that persist for more than several minutes, because brief spikes occur during every restart.

**Reading request latency.** `RequestMetrics` exposes `TotalTimeMs` and its components for each request type. The components say where the time went, and that is what turns "latency is high" into a diagnosis.

[[fig:kops_latency]]

- `RequestQueueTimeMs`: waiting for a free request handler thread. High means handlers are saturated (check the idle ratio) or a few expensive requests are blocking the pool.
- `LocalTimeMs`: processing at the leader, mainly appending to the log or reading it. High points to a slow disk or page cache misses.
- `RemoteTimeMs`: waiting for other brokers; for produce with `acks=all` this is the follower replication wait and is non-zero by design. A rise means a slow follower or network. For fetch requests it is the long-poll wait for data and is not a problem.
- `ResponseQueueTimeMs` and `ResponseSendTimeMs`: waiting for a network thread and sending the bytes; high values suggest saturated network threads or slow clients and links.

**Consumer lag.** Lag is the log end offset of a partition minus the group's committed (or current) offset. Three sources exist. The command-line tool `kafka-consumer-groups.sh --describe --group billing` prints current offset, log end offset and lag per partition on demand. The consumer publishes `records-lag-max` (and a per-partition variant) in `kafka.consumer:type=consumer-fetch-manager-metrics`, measured from its current fetch position rather than its committed offset. External monitors read the committed offsets and the end offsets from the cluster: **Burrow** (from LinkedIn) evaluates a group's lag over a sliding window and reports a status such as OK, warning (offsets advance but lag does not shrink) or error (offsets stalled or stopped), which is more meaningful than a fixed threshold; exporters such as the Prometheus Kafka lag exporters expose lag as a metric for Grafana. A group that is "behind by 1 million" but shrinking is catching up; a group behind by 1,000 and growing is the real alarm. Lag in time (how old is the oldest unprocessed record) is often more useful to business owners than lag in messages.

**KRaft metrics.** On the controller side, watch the quorum metrics (`kafka.server:type=raft-metrics`: current state, leader, epoch, high watermark, commit latency) and the controller counters (`FencedBrokerCount`, `MetadataErrorCount`, `LastAppliedRecordLagMs`, which is 0 on the active controller). On the brokers, `kafka.server:type=broker-metadata-metrics` reports metadata load and apply errors, which should stay at zero.

> **Pitfall:** Alerting on `UnderReplicatedPartitions` greater than 0 with no delay. A planned broker restart makes it non-zero for minutes. Alert on persistence, and keep a separate, stricter alert on `UnderMinIsrPartitionCount` because that one means producers are failing now.

> **Tip:** Put these four on the first dashboard row: offline partitions, under-min-ISR partitions, active controller count and the 99th percentile of produce `TotalTimeMs`. Everything else is diagnosis.

::: deeper
**How the numbers are produced.** `ReplicaManager` (the broker class that owns replicas, handles produce and fetch and maintains the ISR) computes under-replicated and under-min-ISR counts from its partition objects each time the gauge is read. `OfflinePartitionsCount` is a controller metric: it counts partitions the controller sees without a live leader, so only the active controller reports non-zero. That is why a dashboard sums or maxes `ActiveControllerCount` across brokers rather than reading one broker.

**Why a slow follower becomes an incident.** A follower leaves the ISR when it has not caught up to the leader within `replica.lag.time.max.ms`. If the ISR drops below `min.insync.replicas`, `acks=all` produce requests fail with `NotEnoughReplicas`, and `UnderMinIsrPartitionCount` rises. If a leader fails when the ISR holds only itself, no clean replica remains, the partition goes offline, and `unclean.leader.election.enable` (default false) decides whether data loss is accepted in exchange for availability. See [Kafka failure scenarios and errors](#kfail) for these cases end to end.

**Lag of followers versus lag of consumers.** `FetcherLagMetrics` (`ConsumerLag` with client, topic and partition tags) measures a follower's lag behind its leader and is the number to watch while a reassignment is running with a throttle: it should decrease; if it never does, the throttle is below the produce rate and the move will not finish.

> **Interview:** "Latency on produce has doubled. How do you find out why?" A senior answer starts from `TotalTimeMs` for the Produce request at the 99th percentile and splits it: queue time high means handler threads are saturated, so check the idle percentage and look for a hot broker or a request flood from one client (quota metrics, per-client throttle time); local time high points to disk, page cache or GC on that broker; remote time high points to a slow follower or network between brokers, so check IsrShrinks and follower lag; response time high points to network threads or the client side. Then isolate by broker: one broker implies hardware or skew, all brokers implies load or configuration.
:::

::: check
?? `UnderMinIsrPartitionCount` is 4 with `acks=all` producers. What do producers see?
Writes to those four partitions fail with `NotEnoughReplicas` until enough replicas are back in sync.

?? Why is `RemoteTimeMs` of a produce request not a problem by itself?
With `acks=all` it is the time waiting for followers and is expected to be non-zero; only a rise is meaningful.

?? A group's lag is 500,000 and falling. Alert or not?
Not by itself: lag shrinking means the group is catching up. Alert on lag that is growing or stuck, which is the trend Burrow evaluates.
:::

::: resources
- Docs: [Kafka monitoring](https://kafka.apache.org/44/operations/monitoring/) · every broker, controller and client metric with MBean names and normal values
- Docs: [Kafka operations](https://kafka.apache.org/43/operations/) · overview of the operations guide, including consumer group tooling
- Repo: [Burrow](https://github.com/linkedin/Burrow) · consumer lag evaluation by trend, with an HTTP API
- Repo: [Cruise Control](https://github.com/linkedin/cruise-control) · collects broker load metrics that also feed rebalancing decisions
- Docs: [Kafka broker configuration](https://kafka.apache.org/44/configuration/broker-configs/) · `replica.lag.time.max.ms`, `min.insync.replicas`, `unclean.leader.election.enable`
:::

### Changing a live cluster: restarts, reassignment, quotas and regions

::: plain
Renovating a hotel while guests are staying: you close one room at a time, move guests to the neighbouring room first, check they are settled before touching the next room, and put a speed limit on the corridor trolley so room service still reaches everyone. Quotas are the per-guest limits that stop one noisy party using all the hot water.
:::

**Rolling restart and rolling upgrade.** To change a broker setting that needs a restart, or to upgrade the software, restart brokers one at a time and wait for the cluster to settle before starting the next. The procedure per broker is:

1. Check the cluster is healthy: zero under-replicated partitions, zero offline partitions.
2. Stop the broker with a normal `SIGTERM`, not `kill -9`. With `controlled.shutdown.enable=true` the broker asks the controller to move its partition leaders to other in-sync replicas first, and it syncs its logs on any shutdown other than a hard kill, so restart recovery is fast and clients see few errors. Controlled shutdown only works for partitions with replication factor above 1 and at least one other live replica.
3. Start the broker. It fetches what it missed and rejoins the ISR of each partition; wait until `UnderReplicatedPartitions` is back to 0 on every broker.
4. Bring leaders back: with `auto.leader.rebalance.enable=true` the controller restores preferred leaders in the background; with it disabled run `kafka-leader-election.sh --election-type preferred --all-topic-partitions`.
5. Next broker. Do the controller nodes (in a dedicated quorum) one at a time too, and keep a majority of the quorum running.

For upgrades, read the upgrade notes for your target version before starting. They list the compatibility steps and which configs changed, and a rolling upgrade is done by replacing software on one broker at a time, then enabling new features (such as the new metadata version) only after every node runs the new code. Treat the upgrade notes on kafka.apache.org as the source of truth for a given release.

**Partition reassignment.** Reassignment moves replicas between brokers: after adding brokers, before removing one, or to even out disk use. `kafka-reassign-partitions.sh` has three modes: `--generate` produces a candidate plan from a topics file and a list of target brokers, `--execute` applies a plan file, and `--verify` reports progress and, once finished, removes the throttles. A reassignment creates a new replica, copies the whole partition through normal replication, and then drops the old replica once the new one joins the ISR. Copying terabytes competes with production traffic, so always set a throttle in bytes per second.

```bash
bin/kafka-reassign-partitions.sh --bootstrap-server b1:9092 \
  --reassignment-json-file plan.json --execute --throttle 50000000
bin/kafka-reassign-partitions.sh --bootstrap-server b1:9092 \
  --reassignment-json-file plan.json --verify
```

The throttle limits both leader and follower replication for the moving replicas (the dynamic broker configs `leader.replication.throttled.rate` and `follower.replication.throttled.rate`, plus per-topic `*.replication.throttled.replicas`). `--replica-alter-log-dirs-throttle` limits moves between disks on one broker. If the produce rate into the moving partitions exceeds the throttle, the new replica never catches up, so watch follower lag fall. Run `--verify` at the end: it is what clears the throttles, and a forgotten throttle slows normal replication later.

**Cruise Control.** Planning moves by hand does not scale beyond a few topics. Cruise Control (open source from LinkedIn) collects per-partition load metrics, builds a model of the cluster and proposes or runs rebalances against goals such as rack awareness, disk and network capacity, replica count and leader distribution, and handles adding and removing brokers. It runs as a separate service next to the brokers. You review a proposal, then execute it with throttling.

**Quotas.** Quotas limit what a client can use so one runaway producer or a backfill job cannot hurt others. They are set with `kafka-configs.sh` against a user, a client id or both (user and client id is the most specific): `producer_byte_rate` and `consumer_byte_rate` in bytes per second, and `request_percentage` for the share of network and I/O thread time. By default clients have no limit. When a client exceeds its quota the broker does not reject the request; it delays the response by a throttle time, and the client's throttle metrics (`produce-throttle-time-avg`, and on the broker `throttle-time` in the `Produce`, `Fetch` and `Request` metric groups, ideally 0) show it. That makes a quota a rate limiter rather than an error source.

**Cordoning log directories.** To retire a disk, you want new partitions to stop landing on it before you move the existing ones. The 4.4 operations documentation describes cordoning (KIP-1066): a broker config `cordoned.log.dirs` lists directories (or `*` for all) that must not receive new partitions or replicas; you then reassign the existing partitions away, remove the directory from `log.dirs` and restart. Every entry must already be listed in the broker's `log.dirs`: on a 4.4.0 test cluster, cordoning `/data/disk2` on a broker that did not have it was rejected (`All entries in cordoned.log.dirs must be present in log.dirs or log.dir`), and after cordoning a broker's only directory, a new topic with replication factor 2 was placed on the other two brokers only, while replication factor 3 failed. The example below assumes `/data/disk2` is one of broker 1's `log.dirs`.

```bash
bin/kafka-configs.sh --bootstrap-server b1:9092 --alter --entity-type brokers --entity-name 1 \
  --add-config cordoned.log.dirs=/data/disk2
bin/kafka-configs.sh --bootstrap-server b1:9092 --alter --entity-type users --entity-name etl \
  --add-config 'producer_byte_rate=20971520,consumer_byte_rate=41943040'
```

**Everyday tooling.** `kafka-topics.sh` creates, describes and alters topics; `kafka-configs.sh` changes dynamic configs for topics, brokers, users and client ids without a restart; `kafka-consumer-groups.sh` lists groups, describes members and lag, and resets offsets (dry run by default, `--execute` to apply, and only when the group has no active members; the 4.4.0 tool warns that Kafka 5.0 will require either `--dry-run` or `--execute`; choose a reset like `--to-earliest`, `--to-datetime`, `--shift-by` or `--by-duration`); `kafka-dump-log.sh` prints the batches and records inside a segment file for debugging; the console producer and consumer test a topic by hand. The Admin client API (Java, and `confluent-kafka` in Python) does the same programmatically, which is how teams automate topic provisioning and ACLs.

**Multi-region.** A **stretch cluster** puts one cluster's brokers in several availability zones of one region with rack awareness; it needs low latency between sites because `acks=all` waits on replicas in other zones, and it is the default high-availability design. For separate regions use **MirrorMaker 2**, which is built on Kafka Connect and replicates topics, configs and consumer group offset checkpoints between clusters. In an **active-passive** design a standby cluster replicates the primary and takes over after failover; clients switch bootstrap servers and resume from translated offsets, accepting that the most recent records may not have been replicated. In an **active-active** design each region produces locally and replicates to the other, with source-cluster-prefixed topic names to prevent infinite loops; consumers must read both, and the data model must ensure two regions never update the same entity concurrently, because Kafka does not resolve conflicts.

> **Pitfall:** Starting the next broker as soon as the previous one reports "started". Started is not caught up: until the ISRs are full again a second restart can push a partition below `min.insync.replicas` and make it unavailable for writes.

::: deeper
**What reassignment does in the log.** The controller records the target replica set in the metadata log as adding and removing replicas; the new replicas fetch from the leader like followers, join the ISR, and then the controller completes the move and leadership may change. Because the old replica remains until the new one is in sync, a reassignment briefly increases the replica count (RF plus the number being added), which affects disk and network math; plan temporary headroom.

**Dynamic configs.** Broker, topic, user and client-id configs set through `kafka-configs.sh` live in the cluster metadata and take effect without a restart for dynamically updatable settings; the broker configuration reference marks which settings are `per-broker`, `cluster-wide` or `read-only`. Anything marked read-only needs a rolling restart.

**Quota enforcement.** Quotas use a windowed rate; the broker computes the time a client must wait to bring its average back under the limit and delays the response (and mutes the channel) by that time. The client library records it as throttle time. Because the penalty is a delay, a quota protects the brokers' threads without losing data, but it also means a quota set too low shows up as consumer lag rather than errors.

**MirrorMaker 2 internals.** MirrorMaker 2 runs as source connectors for data, checkpoints (consumer group offsets translated between clusters) and heartbeats (to check connectivity), see [Kafka Streams, Connect and the ecosystem](#kstreams). Offset translation is approximate by design, so a failed-over consumer may reprocess a small window of records: consumers must be idempotent.

> **Interview:** "You must move 30 percent of the data to three new brokers with no customer impact. Walk through it." A strong answer: add the brokers and confirm they register; generate or compute a plan (or run Cruise Control with rack and capacity goals); execute in batches with `--throttle` set below spare network and disk capacity; watch follower lag, under-replicated partitions and produce latency; run `--verify` to clear the throttles; check leader balance and re-run preferred leader election; keep producers' quotas unchanged. Mention that the old replicas are only dropped after the new ones are in sync, so peak disk use is temporarily higher, and that you pause the move if latency climbs.
:::

::: check
?? Why use `controlled.shutdown.enable=true` during a rolling restart?
The broker hands its partition leadership to other in-sync replicas before stopping, so clients see few errors and the restart is fast.

?? A reassignment has run for hours and followers never catch up. Likely cause?
The throttle is lower than the produce rate into the moving partitions, so the new replicas cannot close the gap; raise the throttle with `--additional --execute --throttle` or reduce the batch.

?? What happens when a client exceeds its `producer_byte_rate`?
The broker delays its responses by a throttle time; the client is slowed, not rejected.
:::

::: resources
- Docs: [Kafka operations](https://kafka.apache.org/43/operations/) · basic operations: reassignment, throttles, quotas, cordoning, consumer groups
- Docs: [Basic Kafka operations](https://kafka.apache.org/44/operations/basic-kafka-operations/) · the exact commands for reassignment, quotas and rack awareness
- Repo: [Cruise Control](https://github.com/linkedin/cruise-control) · load-aware rebalancing goals and broker add or remove
- Spec: [KIP-1066: Mechanism to cordon brokers and log directories](https://cwiki.apache.org/confluence/display/KAFKA/KIP-1066%3A+Mechanism+to+cordon+brokers+and+log+directories) · the proposal for cordoning
- Docs: [Geo-replication (MirrorMaker 2)](https://kafka.apache.org/44/operations/geo-replication-cross-cluster-data-mirroring/) · cross-cluster mirroring
:::

## Security and Kubernetes

The last group covers who may connect and what they may do, and then how teams that already run Kubernetes avoid doing all of the above by hand.

### Securing a cluster: TLS, SASL and ACLs

::: plain
A building with three checks. The door is locked and the corridor is private (TLS: nobody can listen in or impersonate the building). At reception you show an ID (SASL: the broker learns who you are). Then each room has a guest list (ACLs: whether you may read, write or administer that specific topic or group). Skipping any one check leaves a hole.
:::

[[fig:kops_security]]

**Listeners.** Security is set per listener. A listener has a name, a protocol (`PLAINTEXT`, `SSL`, `SASL_PLAINTEXT`, `SASL_SSL`) and a port, so you can expose one authenticated, encrypted listener to clients and another for inter-broker traffic. `SASL_SSL` is the usual choice for clients.

**Encryption and certificates (TLS).** Each broker has a keystore with its certificate and a truststore with the certificate authority that signed the clients' or brokers' certificates (`ssl.keystore.location`, `ssl.truststore.location` and their passwords). Clients verify the broker's host name against the certificate (`ssl.endpoint.identification.algorithm`, which is `https` by default in current clients), so the certificate must name the host clients use. `ssl.client.auth` set to `required` makes the broker demand a client certificate (mutual TLS), in which case the certificate's distinguished name becomes the principal. Certificates expire, so rotation (dynamic keystore reload with `kafka-configs.sh`) belongs in your runbook.

**Authentication (SASL).** Kafka supports these mechanisms, enabled with `sasl.enabled.mechanisms`:

| Mechanism | How it authenticates | Use when |
|---|---|---|
| `PLAIN` | Username and password sent as-is | Only inside TLS; the default implementation keeps passwords in a JAAS file, so it suits tests or a custom callback backed by a secret store |
| `SCRAM-SHA-256` / `SCRAM-SHA-512` | Salted challenge-response; the password is never sent | Self-managed clusters: credentials are stored in the cluster metadata |
| `GSSAPI` | Kerberos tickets | Organisations with Kerberos or Active Directory |
| `OAUTHBEARER` | A signed token (JWT) from an identity provider | Central identity, short-lived credentials, many clients |

SCRAM credentials are created with `kafka-configs.sh --alter --add-config 'SCRAM-SHA-256=[iterations=8192,password=...]' --entity-type users --entity-name alice` after the cluster is running, and in KRaft the first credentials (including the one used between brokers) are bootstrapped when formatting storage with `kafka-storage.sh format --add-scram`. The credential used between brokers must exist before the brokers start; client credentials can be added or changed later with `kafka-configs.sh`, which was tested on 4.4.0 (a single-node cluster formatted with `--standalone --add-scram`, then `alice` added at run time). The listener's login module is set per listener and mechanism, for example `listener.name.sasl_ssl.scram-sha-256.sasl.jaas.config`, and `sasl.mechanism.inter.broker.protocol` sets the mechanism between brokers.

**OAUTHBEARER in practice.** The client fetches a token from the identity provider's token endpoint (`sasl.oauthbearer.token.endpoint.url`) and presents it; the broker validates its signature against the provider's JWKS endpoint (`listener.name.<listener>.oauthbearer.sasl.oauthbearer.jwks.endpoint.url`). The documentation lists two grant types: `client_credentials`, which authenticates with a client secret or with a client assertion (RFC 7523), and the `urn:ietf:params:oauth:grant-type:jwt-bearer` grant, which must be selected explicitly. Both let a client authenticate with a signed assertion instead of a long-lived shared secret. The default OAUTHBEARER implementation that accepts unsecured tokens is only for non-production use and must be replaced in production.

**Authorization (ACLs).** With KRaft the authorizer is `org.apache.kafka.metadata.authorizer.StandardAuthorizer`, set in `authorizer.class.name` on every broker and controller. By default only super users (`super.users=User:admin;User:broker1`, separated by semicolons) can touch a resource that has no ACL; `allow.everyone.if.no.acl.found=true` opens unlabelled resources, which is rarely what you want. An ACL says: principal P is allowed (or denied) operation O on resource R from host H. Resources are topics, consumer groups, the cluster, transactional ids and delegation tokens; resource names can be literal or prefixed.

```bash
bin/kafka-acls.sh --bootstrap-server b1:9094 --command-config admin.properties --add \
  --allow-principal User:orders-svc --producer --topic orders- --resource-pattern-type prefixed
bin/kafka-acls.sh --bootstrap-server b1:9094 --command-config admin.properties --add \
  --allow-principal User:billing --consumer --topic orders --group billing
```

The `--producer` and `--consumer` shortcuts expand to the set of operations those roles need (write, describe and create for producers; read and describe on the topic plus read on the group for consumers). Idempotent producers need the right cluster or topic permissions, and transactional producers need access to their `transactional.id`, so a role-based ACL set is easier than hand-picking operations.

**Principals.** The principal is what ACLs match. With SASL it is the authenticated user name (for Kerberos, by default the primary part of the principal, adjustable with `sasl.kerberos.principal.to.local.rules`). With mutual TLS it is the certificate's full distinguished name unless you shorten it with `ssl.principal.mapping.rules`, which are evaluated in order, first match wins.

> **Pitfall:** Turning on TLS but leaving a `PLAINTEXT` listener reachable, or leaving `allow.everyone.if.no.acl.found=true`. Both look secure in a test and open the data in production.

> **Tip:** Order the rollout: add the new secure listener alongside the old one, migrate clients, add ACLs (start permissive for known principals, then tighten), and only then remove the old listener, with rolling restarts at each step.

::: deeper
**Where authorization runs.** Every request handler asks the `Authorizer` to approve the operation on the resource for the session's principal before executing, so ACL changes in the metadata log take effect cluster-wide without restarts. Denies are evaluated alongside allows; with no match the default is to deny unless the principal is a super user. Controller listeners must also be secured, because controllers hold the metadata including SCRAM credentials; the documentation notes SCRAM should be used only where the controllers are secure and on a private network.

**Delegation tokens** give short-lived credentials (default renewal every 24 hours up to a maximum of 7 days) for jobs that cannot hold a long-term secret; they are authenticated through SCRAM and need a shared `delegation.token.secret.key` on every broker and controller.

**Cost model.** TLS removes zero-copy for those connections and adds CPU; SCRAM adds a handshake per connection, so connection pooling and long-lived producers matter more with authentication on; ACL lookups are in-memory and cheap.

> **Interview:** "How do you secure Kafka for a multi-team platform?" A senior answer: separate listeners for clients, brokers and controllers; `SASL_SSL` with SCRAM or OAUTHBEARER (OAUTHBEARER if there is a central identity provider, for short-lived tokens and no shared secrets); one principal per application; prefixed ACLs per team (for example topics prefixed `teamA.`) created by automation from a reviewed file; super users limited to the platform team and the brokers; quotas per user to stop noisy neighbours; certificate and secret rotation tested.
:::

::: check
?? Which SASL mechanism sends no password over the wire, and what must still wrap it?
SCRAM, a salted challenge-response; TLS should still protect the channel against interception.

?? A client authenticates but gets `TOPIC_AUTHORIZATION_FAILED`. Which gate failed?
Authorization: the principal has no ACL allowing that operation on the topic.

?? Why does `ssl.principal.mapping.rules` exist?
Mutual TLS principals are long distinguished names; rules shorten them so ACLs can be written in short, stable names.
:::

::: resources
- Docs: [Kafka security](https://kafka.apache.org/43/security/) · overview of listeners, TLS, SASL and ACLs
- Docs: [Authentication using SASL](https://kafka.apache.org/44/security/authentication-using-sasl/) · mechanisms, SCRAM setup, OAUTHBEARER grants, delegation tokens
- Docs: [Authorization and ACLs](https://kafka.apache.org/44/security/authorization-and-acls/) · `StandardAuthorizer`, `kafka-acls.sh`, principal mapping
- Docs: [Encryption and authentication using SSL](https://kafka.apache.org/44/security/encryption-and-authentication-using-ssl/) · keystores, truststores and client authentication
:::

### Kafka on Kubernetes with Strimzi

::: plain
Running Kafka by hand is like looking after a herd of animals yourself: feeding, moving and healing each one. An operator is a trained keeper who lives in the barn: you describe the herd you want and the keeper does the rolling restarts, certificate renewals and moves to get there.
:::

**What an operator does.** Kafka brokers are stateful: each has an identity, a disk and a role, and restarts must be sequenced. Strimzi is an open source operator that turns this operational knowledge into Kubernetes custom resources. You declare a `Kafka` resource (version, listeners with their authentication type, storage, configuration) together with node pools (`KafkaNodePool`) for the brokers and controllers, and the Cluster Operator creates the pods, services, persistent volume claims and certificates and keeps them in line with the declaration. Topics are `KafkaTopic` resources and clients are `KafkaUser` resources (authentication type plus ACLs), reconciled by the Topic and User Operators; the User Operator creates the secrets that applications mount to get their credentials. Because they are plain Kubernetes objects, topics, users and ACLs can live in Git and go through review.

**What it automates and what it does not.** The operator performs rolling restarts with checks (it waits for partitions to be in sync before it proceeds), renews cluster certificates, rolls configuration changes and supports Kafka upgrades by changing the declared version. It integrates with Cruise Control through a rebalance resource, so scaling brokers up or down can trigger proposed and approved reassignments. It does not remove the need to size: persistent volumes, storage class performance, CPU and memory requests, anti-affinity so brokers are on different nodes or racks, and network bandwidth between nodes are still your decisions, and everything in the previous topics (monitoring, partition counts, quotas) still applies. Use local or fast SSD-backed volumes on premises, keep brokers away from noisy neighbours, and expose listeners deliberately (internal cluster service, node ports, load balancers or ingress) because each choice changes how clients find brokers.

**Security and sizing on Kubernetes.** Listener authentication is declared per listener in the `Kafka` resource (TLS, SCRAM or OAuth, with the authorization type), and the same three gates from the previous topic apply. The operator generates a cluster certificate authority and broker certificates and renews them, and the User Operator issues per-user credentials, so most of the manual certificate work disappears. The sizing arithmetic does not change: each broker pod still needs the disk, memory and network the calculation gave. Give each broker a dedicated persistent volume from a fast storage class, set memory requests so the JVM heap is small and the rest remains for the page cache, set CPU requests high enough for TLS, and use rack awareness mapped to the node topology label so replicas are spread across zones. On premises, local persistent volumes give the best disk throughput but tie a broker to a node, so a node loss means re-replicating that broker's data; network-attached volumes survive node loss but add latency. Pick consciously.

> **Pitfall:** Treating pods as disposable. Deleting a broker pod without regard to partition replication, or running all brokers on one node, turns a routine Kubernetes drain into an outage. Respect pod disruption budgets and spread brokers across nodes and racks.

::: deeper
**Why operators beat charts for Kafka.** A Helm chart renders YAML once; it cannot decide that broker 3 must wait until the ISR is full. The operator is a control loop that reconciles the declared state with the observed state and acts in sequence. Its restarts use the same rules as the manual procedure: one at a time, after the cluster is healthy.

**Failure modes.** Stuck rolling updates caused by an unhealthy partition, volumes that cannot be re-attached on another node, certificate expiry on listeners and misconfigured advertised listeners (clients connect to the bootstrap address, receive broker addresses they cannot reach) are the usual ones. The last is a networking problem, not a Kafka problem, and is the first thing to check when clients on one side of the cluster boundary fail.

> **Interview:** "Why not run Kafka as a plain StatefulSet?" A senior answer: a StatefulSet gives stable identities and volumes but knows nothing about ISR, controller quorum or certificate management; an operator encodes the runbook, so restarts wait for health, topics and users become declarative resources, and certificates and upgrades are managed; you still own sizing and storage.
:::

::: check
?? Which Strimzi resource describes an application's credentials and ACLs?
`KafkaUser`, reconciled by the User Operator, which creates a secret for the application.

?? Why can Kubernetes node drains be dangerous for Kafka?
Draining evicts broker pods; if replicas are not spread across nodes or restarts ignore partition health, partitions can drop below `min.insync.replicas`.
:::

::: resources
- Docs: [Strimzi documentation](https://strimzi.io/documentation/) · deploying and operating Kafka on Kubernetes: custom resources, listeners, rolling updates, Cruise Control
- Repo: [Strimzi Kafka operator](https://github.com/strimzi/strimzi-kafka-operator) · source of the operators and example manifests
- Docs: [Kafka operations](https://kafka.apache.org/43/operations/) · the procedures the operator automates
- Repo: [Cruise Control](https://github.com/linkedin/cruise-control) · the rebalancing engine Strimzi integrates with
:::

## Wrap-up

### Cheat sheet

| Topic | Rule to remember |
|---|---|
| Partition count | max(target / per-partition producer rate, target / per-partition consumer rate), then growth and parallelism headroom |
| Growing a topic | Allowed, never shrinks; keys may remap, so keyed topics need a new topic instead |
| Disk | compressed MB/s × retention × RF × 1.3 to 1.4 |
| Replication traffic | ingress × (RF − 1) |
| Consumer egress | ingress × live consumer groups |
| Page cache | Small JVM heap, leave the RAM for the OS cache |
| Page on | Offline partitions, under-min-ISR, no active controller |
| Idle ratios | Request handler and network processor idle percent ideally above 0.3 |
| Latency breakdown | Queue, local, remote, response queue, send: each points to a different cause |
| Lag | Trend matters more than the number; Burrow evaluates trends |
| Rolling restart | One broker, controlled shutdown, wait for under-replicated = 0 |
| Reassignment | `--execute --throttle`, then `--verify` to clear throttles |
| Quotas | `producer_byte_rate`, `consumer_byte_rate`, `request_percentage`; clients are delayed, not rejected |
| Cordon | `cordoned.log.dirs` stops new partitions on a directory before retirement |
| Security gates | TLS listener, SASL principal, ACL authorizer |
| KRaft authorizer | `StandardAuthorizer`, `super.users`, avoid `allow.everyone.if.no.acl.found` |
| Strimzi | `Kafka`, `KafkaNodePool`, `KafkaTopic`, `KafkaUser` resources reconciled by operators |

### Practice

::: try
**1. Size it.** 100,000 events per second at 2 KB, 14 days retention, RF 3, 5 consumer groups, assume 3x compression. Give disk, replication traffic, consumer egress and a partition count with reasons.
:::
?? A solution to 1
Raw 200 MB/s, compressed about 67 MB/s. Disk: 67 × 86,400 × 14 × 3 ≈ 243 TB, with 35 percent headroom about 330 TB. Replication traffic 67 × 2 = 134 MB/s. Consumer egress 5 × 67 = 335 MB/s, so total about 536 MB/s; across 20 brokers that is 27 MB/s each, so disk, not network, decides the broker count. At roughly 12 to 16 TB usable per broker that is 20 to 28 brokers; choose 24 across 3 racks. Partitions: a consumer handling 10 MB/s needs 7; choose 72 for growth and parallelism, divisible by 24.

::: try
**2. Alert design.** List four alerts for a production cluster with their severity and a first diagnostic step for each.
:::
?? An answer to 2
Page: offline partitions above 0 (look at which brokers are down and the controller log); page: under-min-ISR above 0 for 2 minutes (find the slow or dead follower via IsrShrinks and follower lag); page: active controller count not 1 (quorum health metrics); ticket: under-replicated partitions for over 10 minutes or consumer lag growing for 15 minutes (check idle ratios and request time components; check consumer processing).

::: try
**3. Production task.** A team must retire a failing disk on broker 4 without downtime. Give the steps.
:::
?? A solution to 3
Cordon the directory with `cordoned.log.dirs`, so no new partitions land there; build a reassignment plan moving its partitions to other brokers or directories; execute with a throttle and watch follower lag and request latency; verify to clear throttles; remove the directory from `log.dirs` and restart broker 4 with controlled shutdown, waiting for under-replicated partitions to return to 0.

::: try
**4. Interview.** A client team asks for a new topic with 6 partitions, then three months later needs 30 consumers. What do you tell them up front?
:::
?? An answer to 4
Choose the count from the expected consumer parallelism and growth, not today's load, because partitions can only be added, and adding them remaps keys. If they must start small, agree a migration plan to a new topic. Mention quotas and ACL conventions for the topic at the same time.

### What comes next

The next section, [Kafka failure scenarios and errors](#kfail), uses the metrics and procedures above as its working vocabulary: it walks through what actually happens, and how the metrics look, when brokers die, disks fill, leaders flap and consumers fall behind.
