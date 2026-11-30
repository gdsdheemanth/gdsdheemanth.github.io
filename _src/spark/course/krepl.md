This section is explained step by step first; then each area is summarised topic by topic, ready for revision.

## How it works, step by step

Read these in order: each part builds on the one before.

### The durability question

::: plain
"Can Kafka lose data?" is the most common Kafka interview question. The honest answer is "only under certain configurations and failure combinations", and to say which ones you need the replication model.
:::



### Leaders, followers and the ISR

Each partition has one **leader** and, with replication factor 3, two **followers**. Followers continuously **fetch** from the leader, much like consumers, and append what they receive to their own log.

The **in-sync replica set (ISR)** is the leader plus every follower that has kept up: a follower that has not caught up to the leader's end within `replica.lag.time.max.ms` is removed from the ISR, and re-added once it catches up. The ISR is recorded in the cluster metadata by the controller.

### LEO and the high watermark

[[fig:replication]]

- The **log end offset (LEO)** of a replica is the offset of the next record it will write.
- The **high watermark (HW)** is the highest offset that every member of the ISR has replicated. Records below the HW are **committed**.

Consumers can only read up to the high watermark. That rule is what prevents a consumer from reading a record that could later disappear if the leader failed before followers copied it.

### acks and min.insync.replicas

The producer's `acks` setting decides when a write counts as successful:

| `acks` | Leader responds when | Risk |
|---|---|---|
| `0` | Never waits | Loses data silently on any failure |
| `1` | Leader has written it | Lost if the leader dies before followers copy it |
| `all` (`-1`), the default since 3.0 | Every current ISR member has it | Safe, as long as the ISR is large enough |

`acks=all` alone has a gap: if followers drop out, the ISR may shrink to just the leader, and "all" means one copy. **`min.insync.replicas`** closes it: with RF=3 and `min.insync.replicas=2`, an `acks=all` write is accepted only if at least two replicas have it. If the ISR shrinks below 2, the broker rejects writes with `NotEnoughReplicasException` rather than accepting data that could be lost. Reads continue.

> **Interview:** The standard durable configuration is RF=3, `min.insync.replicas=2`, producer `acks=all` with idempotence. It tolerates one broker failure with no data loss and no write outage.

### Leader failure and election

When a leader's broker fails, the controller picks a new leader **from the ISR**, so it has every committed record. Followers then **truncate** any records they have beyond the new leader's log (records above the old high watermark that never became committed), using **leader epochs** to find exactly where their logs diverged. Producers that had not received acknowledgements retry; with idempotence enabled, retries do not create duplicates.

**Unclean leader election.** If every ISR member is down, the partition is offline. With `unclean.leader.election.enable=true` (false by default), an out-of-sync replica may become leader, restoring availability but losing whatever it never received. This is the classic availability-versus-durability trade-off.

**Eligible Leader Replicas** (KIP-966, previewed in 4.0) track which replicas are still safe to elect even after the ISR shrinks below `min.insync.replicas`, reducing the situations where only an unclean election would restore availability.

### Where data loss actually comes from

1. `acks=0` or `acks=1` with a leader failure before replication.
2. `min.insync.replicas=1` (or RF=1) with `acks=all`, so a single copy satisfies "all".
3. Unclean leader election enabled.
4. Consumers committing offsets before processing (at-most-once on the consumer side).
5. Retention deleting data that a consumer had not read yet.

### Placement and locality

- **Rack awareness** (`broker.rack`) spreads a partition's replicas across racks or availability zones, so losing one zone does not lose all copies.
- **Preferred leaders**: the first replica in the assignment; periodic leader rebalancing moves leadership back to keep load even.
- **Follower fetching** (KIP-392, Kafka 2.4): consumers can read from a replica in their own zone (`client.rack` plus a replica selector), cutting cross-zone network cost, which is a large bill item in cloud deployments.

### KRaft

The controller quorum stores metadata in the `__cluster_metadata` log, replicated with Raft. One controller is active; the others are voters ready to take over within seconds. Brokers replay the metadata log (with periodic snapshots) to learn about leaders and ISR changes. **Pre-vote** (KIP-996, 4.0) prevents a temporarily isolated controller from disrupting the quorum with needless elections, and newer versions support adding and removing controllers dynamically. Clusters must migrate from ZooKeeper on Kafka 3.x (3.9 is the last version with ZooKeeper) before upgrading to 4.0.

### Check yourself

::: check
?? Define the high watermark and why consumers stop there.
The highest offset replicated to all ISR members; consumers read only committed records so they never see data that might vanish after a leader failure.

?? With RF=3, `acks=all` and `min.insync.replicas=1`, can you lose acknowledged data?
Yes; if the ISR shrinks to the leader alone, acks=all is satisfied by one copy, which is lost if that broker then fails.

?? What happens to a producer when the ISR drops below `min.insync.replicas`?
acks=all writes fail with NotEnoughReplicas; reads continue.

?? Why do followers truncate their logs after a leader change?
They may hold records beyond the new leader's log that were never committed; leader epochs identify the divergence point so logs become consistent.

?? What is the trade-off of unclean leader election?
It restores availability when no in-sync replica is alive but loses records the new leader never received.

?? How does follower fetching save money in the cloud?
Consumers read from a replica in their own availability zone, avoiding cross-zone data transfer charges.
:::

## Replication

The essentials of this area, one topic at a time.

### Replication factor, leader, followers, fetch-based replication

Followers continuously fetch from the leader like consumers. A replication factor of 3 is standard for production.

### In-sync replicas (ISR), `replica.lag.time.max.ms`, ISR shrink and expand

A follower stays in the ISR while it keeps up with the leader within `replica.lag.time.max.ms`; otherwise the leader removes it until it catches up.

### Log end offset (LEO) vs high watermark (HW); consumers only read up to HW

LEO is the next offset a replica will write. HW is the highest offset replicated to all ISR members; records above it are not yet committed and not visible to consumers.

### Leader epochs and truncation after leader change

Each new leader increments the epoch; followers use epochs to truncate any uncommitted records that diverged, avoiding inconsistent logs.

### `acks=0/1/all` and `min.insync.replicas` together

`acks=all` waits for all ISR members. With `min.insync.replicas=2` and RF 3, a write succeeds only if at least two replicas have it, so one broker failure cannot lose acknowledged data.

### Unclean leader election: availability vs durability

If no in-sync replica is available, an out-of-sync replica can become leader only if `unclean.leader.election.enable` is true (false by default), trading data loss for availability.

### Eligible Leader Replicas (KIP-966)

Tracks replicas that are safe to elect even after the ISR shrinks below the minimum, reducing the need for unclean elections. Previewed in 4.0.

### Preferred leader election and leader imbalance

The first replica in the assignment is the preferred leader; periodic rebalancing moves leadership back to keep load even.

### Rack awareness and follower fetching from closest replica (KIP-392)

Replicas are spread across racks or zones, and consumers can read from a replica in their own zone to cut cross-zone traffic and cost.

## KRaft

The essentials of this area, one topic at a time.

### Controller quorum with Raft; active controller and voters

Several controllers form a Raft quorum; one is active and writes metadata changes, which voters replicate.

### Metadata log, snapshots and broker metadata caches

Brokers replay the metadata log (with periodic snapshots) to build their local view of the cluster.

### Combined vs dedicated controller nodes

Small clusters can run controller and broker roles in one process; larger ones use dedicated controllers.

### Pre-vote (KIP-996) and dynamic quorum membership

Pre-vote prevents disruptive elections from isolated nodes; dynamic quorums allow adding and removing controllers without downtime.

### Migrating from ZooKeeper (only possible through 3.9)

Migration happens on 3.x; Kafka 4.0 cannot run with ZooKeeper, so clusters must migrate before upgrading.
