# Figure review (Kafka and sparkkafka sections)
Checked all 55 keys (kLog, kLogConsumer, kGroups are Apache doc images, not editable; their captions are generic and correct).
Method: dumped title, caption and every text label of each figure and compared with the corrected section text and findings A to D.

## Changed
- kSegments (old.js): label said "retention deletes whole closed segments". Now "whole segments" (the active segment is rolled and deleted too).
- replication (old.js): caption said "NotEnoughReplicas"; now the protocol name NOT_ENOUGH_REPLICAS, as in the corrected krepl text.
- ktxn_epoch (ktxn.js): caption said coordinator and partition leader both reject with PRODUCER_FENCED. Now the coordinator answers PRODUCER_FENCED and the partition leader INVALID_PRODUCER_EPOCH (finding ktxn 1). Label "2. A wakes: PRODUCER_FENCED" now "2. A wakes: fenced".
- kcons_loop (kcons.js): note said both timeouts become broker-side under group.protocol=consumer. max.poll.interval.ms stays client-side; now "session and heartbeat timing are broker-side group settings".

## Checked and left alone (right)
kbasics_groups, kafkaArch, kbasics_path, kbasics_kraft, kbasics_compact (example and 1-day tombstone default correct), kstorage_lookup, kstorage_compact, kstorage_zerocopy, kstorage_request (3/8/500 defaults), krepl_hw, krepl_epoch, krepl_quorum, producerFlow, kprod_accum, kprod_part, kprod_timeline (30 s x attempts inside 120 s), kprod_idem (5 batches kept), kcons_commit, kcons_rebalance, groups, kcons_share (30 s lock, limit 5), txn, ktxn_lso, ktxn_boundary, kstreams_* (5), kops_sizing (91 TB, 48 partitions match text), kops_latency, kops_security, kfail_timeline (9 s fence already right), kfail_loss, kfail_storm, retryDlq, kfail_outbox, kafkaTimeline, kver_* (4), sparkKafka, sparkkafka_offsets, sparkkafka_plan, sparkkafka_dedupe.
No figure contained: old describe format, compression.level, 30 s ISR shrink, "active segment never deleted" (apart from the kSegments wording above), records-vs-offsets claim for maxOffsetsPerTrigger (labels say offsets).

## Keys changed
kSegments, replication, ktxn_epoch, kcons_loop
