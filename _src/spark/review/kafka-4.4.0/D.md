# Agent D findings: kver and sparkkafka (Kafka 4.4.0 verification)

Setup: Kafka 4.4.0 single node KRaft (ports 49092/49093, plus a SASL_PLAINTEXT listener 49094 with StandardAuthorizer for the ACL test), confluent-kafka 2.16.2 in a throwaway venv for client tests. Spark cannot be run (no PySpark): every Spark-side statement was checked only against the Spark source/docs at /private/tmp/claude-501/s/350029621502/scratchpad/trees/spark and not executed. Broker stopped, data dir and venv deleted.

## Fixes: kver (7 edits)
1. Streams EOS names (2.5/2.6). Text said KIP-447 `exactly_once_beta` applied "in 2.5 and 2.6". Docs/site-docs/streams/upgrade-guide.md line 64: `exactly_once_beta` is for Streams 2.6 to 2.8, needs brokers 2.5+; `exactly_once_v2` from 3.0. Also the guide (4.0 section) and `StreamsConfig.java` (only `EXACTLY_ONCE_V2` remains) show 4.0 removed the old modes. Changed prose, check answer and cheat-sheet row; added the 4.0 removal.
2. KIP-1237 mischaracterised ("4.3 begins retiring the classic configuration surface"). Upgrade notes 4.3.0 and kafka_config.html: KIP-1237 only deprecates `group.coordinator.rebalance.protocols` (removed in 5.0, protocols then controlled by `group.version`/`streams.version`/`share.version`). Rewrote the sentence.
3. Share groups on fewer than 3 brokers: named the real configs `share.coordinator.state.topic.replication.factor` and `.min.isr` (upgrade notes 4.2.0). Ran it: on a 1-broker 4.4.0, auto-creation of `__share_group_state` failed with `INVALID_REPLICATION_FACTOR` (replication factor 3), and after setting both to 1 the topic was created (RF 1, 50 partitions) and `kafka-console-share-consumer.sh` read records.
4. ELR: 4.0 bullet implied it was on; docs/operations/eligible-leader-replicas.md line 41 says off by default in 4.0 (feature `eligible.leader.replicas.version`), on by default for new clusters from 4.1. Added.
5. 0.10 timestamps: "time-based retention" was made possible by timestamps is imprecise (time retention existed earlier on file mtime). Reworded to retention based on record timestamps (KIP-32 design).
6. 0.9 consumer: "offsets in ZooKeeper" for the old consumer; 0.8.2 added Kafka-based offset storage. Added that qualifier.
7. (counted in 1) check-answer and table row.

## Verified correct: kver
- Dates: 4.0 18 Mar 2025, 4.1 4 Sep 2025 (announcement byline), 4.2 17 Feb 2026, 4.3 22 May 2026, 4.4 22 Oct 2026, 4.3.2 23 Oct 2026 (kafka.apache.org/community/downloads page); "25 KIPs" (4.4.0 announcement).
- 4.0 items against 4.0.0 upgrade notes: KRaft only, software and metadata >= 3.3.x, KIP-848 GA enabled on finalize, downgrade only to 3.4.1+ once used, KIP-890 enabled on finalize, Java 17 brokers / 11 clients, Scala 2.12 removed, Log4j2, old protocol versions (2.1+), MM1 removed, `poll(long)` removed, `DefaultPartitioner`/`UniformStickyPartitioner` removed, KIP-1030 defaults (`linger.ms` 0->5, `num.recovery.threads.per.data.dir` 1->2, `message.timestamp.after.max.ms` Long.MAX->1h, min `segment.bytes` 1MB; also confirmed in the KIP-1030 wiki table and kafka_config.html default 2).
- 4.1: share groups preview, Streams protocol early access (disabled by default), KIP-877, KIP-1050, KIP-1139 jwt-bearer (4.1.0 announcement), KAFKA-19748 memory leak fixed in 4.1.1.
- 4.2: share groups production-ready, Streams protocol production-ready core set, KIP-1034 DLQ, KIP-1222 renew, Java 25 (4.2.0 announcement + operations/java-version.md).
- 4.3: KIP-1066, KIP-1023 and `follower.fetch.last.tiered.offset.enable` default false, share configs, `dsl.store.format`, KIP-1258 OAuth client assertion, KIP-1237, streams-scala deprecated.
- 4.4: KIP-1191 (`share.version` 2), KAFKA-20169 (JIRA fixVersion 4.4.0; static membership for streams protocol, needs 4.4 brokers), KIP-1241 `remote.copy.lag.*`, KIP-1312, KIP-1232, KIP-1220; 4.3.2 KAFKA-20732.
- Commands run on 4.4.0: `kafka-features.sh describe` and `upgrade --release-version 4.4` (fresh cluster already finalized `group.version` 1, `share.version` 2, `transaction.version` 2, `eligible.leader.replicas.version` 1, `streams.version` 1), `kafka-cluster.sh api-versions`, deprecation warning printed by `kafka-broker-api-versions.sh` ("Use 'kafka-cluster.sh api-versions' instead").
- Idempotence rules: `ProducerConfig` throws "Must set acks to all in order to use the idempotent producer" and "max.in.flight.requests.per.connection must be set to at most 5" (ran both with the console producer); `ProducerStateEntry.NUM_BATCHES_TO_RETAIN = 5`.
- Release attributions via JIRA fixVersions: KAFKA-7018 (KIP-345) 2.4.0, KAFKA-8179 (KIP-429) 2.4.0, KAFKA-8443 (KIP-392) 2.4.0, KAFKA-8601 (KIP-480) 2.4.0, KAFKA-7739 (KIP-405) 3.6.0; KIP titles for 32, 82, 98, 101, 618, 679, 732, 794, 833 match their use.
- Tiered storage limits (no compacted topics) in operations/tiered-storage.md.
- All 20 links in kver return HTTP 200.

## Not tested: kver
- Anything before 3.x release attribution beyond the JIRA/KIP checks above (0.8 replication, 0.9 features, 0.10/0.11 dates) was taken from KIP titles and general knowledge, not from old upgrade notes.
- Behaviour claims (ISR/min.insync.replicas rejection, ZooKeeper-to-KRaft migration path, cooperative two-step roll, static membership timing) not run: the section is a version map, they are taught and belong to other sections.
- Figures (kafkaTimeline, kver_*) not edited or inspected.

## Fixes: sparkkafka (7 edits, all Spark-side facts checked against source, not run)
1. `kafka.group.id` is not forbidden. The Tip and the cheat-sheet row listed `group.id` among settings that throw. `KafkaSourceProvider.scala` lines 297-303: `kafka.group.id` only logs a warning; the throwing ones are `auto.offset.reset`, key/value deserializer, `enable.auto.commit`, `interceptor.classes`. Fixed both places.
2. Group id naming: text said one per query "and per executor". Source (`streamingUniqueGroupId`, `kafkaParamsForExecutors`, `KafkaOffsetReaderConsumer.nextGroupId`): `<prefix>-<uuid>-<hash(metadataPath)>`, executors append `-executor`, legacy driver consumer `-driver-<n>`, batch prefix `spark-kafka-relation`. Rewrote. Also ran: an `assign` consumer with a `group.id` that never commits does not show up in `kafka-consumer-groups.sh --list` (4.4.0).
3. `maxOffsetsPerTrigger`/`minOffsetsPerTrigger` said "records"; Spark docs and `KafkaOffsetRange.size` comments say offsets. Ran a transactional producer (commit 3, abort 3, commit 2): 5 visible `read_committed` records span offsets 0 to 10, log end offset 11 (`kafka-get-offsets.sh`). Changed table text and added the note.
4. Added: driver offset reader passes `isolation.level` to ListOffsets (`KafkaOffsetReaderAdmin.scala` lines 82-92), so under `read_committed` "latest" is the last stable offset.
5. ACL paragraph. Ran on a SASL_PLAINTEXT listener with StandardAuthorizer: assign consumer with only DESCRIBE got `TOPIC_AUTHORIZATION_FAILED` on fetch; with READ+DESCRIBE and no group ACL it read; admin `kafka-get-offsets.sh` worked with DESCRIBE only (matches the Spark guide's offset-fetching section); producer with default (idempotent) config and WRITE (+DESCRIBE) delivered with no IDEMPOTENT_WRITE ACL; producing to a missing topic without CREATE gave `TOPIC_AUTHORIZATION_FAILED`, with CREATE on a prefix the topic was auto-created. `AclOperation.java` lines 33-35 and `StandardAuthorizerData.IMPLIES_DESCRIBE` confirm DESCRIBE is implied by READ/WRITE/ALTER/DELETE. Rewrote the paragraph; "group ACL needed" is now stated as policy-dependent, not a given.
6. Kafka client version: added that Spark master bundles kafka-clients 3.9.2 (`pom.xml` line 146) and that 4.x brokers accept clients 2.1+ (4.0 upgrade notes).
7. Resource links: kafka.apache.org/43 -> /44 for consumer configs, producer configs, security, delegation tokens (all HTTP 200).

## Verified correct: sparkkafka
- Kafka side, run on 4.4.0: `offsetsForTimes` returns the first offset with timestamp >= given (0->0, 1500->1, 9000->8, 9999->9, beyond the end -> none, matching the `error`/`latest` strategy text); `-2`/`-1` semantics via `kafka-get-offsets.sh --time`; after `kafka-delete-records.sh` (low watermark 5) a consumer assigned at offset 2 with `auto.offset.reset=error` got "Offset out of range" (the situation `failOnDataLoss` guards, executors set `auto.offset.reset=none`); a consumer group created by committing an end offset ("listener" monitoring pattern) shows CURRENT-OFFSET 6, LOG-END 10, LAG 4 in `kafka-consumer-groups.sh --describe`.
- Spark docs/source defaults: `failOnDataLoss` true, `kafkaConsumer.pollTimeoutMs` 120000, `fetchOffset.numRetries` 3, `retryIntervalMs` 10, `partition.metadata.cache.ttl.ms` -1, `maxTriggerDelay` 15m, `groupIdPrefix` spark-kafka-source, `startingOffsetsByTimestampStrategy` error, `spark.kafka.consumer.cache.capacity` 64, cache timeouts 5m, producer cache 10m with 1m evictor, precedence of starting options, `endingOffsets` rejects -2, sink topic option overrides topic column, sink partition column, delegation-token properties and defaults, broker 1.1.0 and 3.3.0 requirements (docs), `spark.sql.kafka.disallowedOptions`.
- Sink does not use Kafka transactions (no transactional producer in the connector source; grep for "transaction" finds only a comment in the range calculator).
- Rate-limit worked example arithmetic (3,1,1 million; cap 3 -> 1.8/0.6/0.6) and exercise 1 correct.
- All 13 links in sparkkafka return HTTP 200 (linkcheck clean).

## Not tested: sparkkafka
- Everything Spark executes (planning, `from_json`/`from_avro`/`from_protobuf` behaviour and output, `minPartitions` splitting, rate limiting, `foreachBatch`, Delta `txnAppId`/`txnVersion`, `Trigger.AvailableNow`): no PySpark/JVM Spark available; checked only against source and docs, not run.
- SASL_SSL/SCRAM, Kerberos and actual delegation-token issuance (only SASL_PLAINTEXT/PLAIN ACL behaviour was run); `CreateTokens` ACL command only confirmed to exist in `kafka-acls.sh --help` (`--user-principal`, operation CreateTokens).
- Confluent Schema Registry wire format and third-party libraries (docs only).
- Whether a cluster using a non-standard authorizer requires group ACLs for executor consumers (not testable here).
- Figures sparkKafka, sparkkafka_offsets, sparkkafka_plan, sparkkafka_dedupe not inspected.
