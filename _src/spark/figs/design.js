Object.assign(FIGS, {
 design_clickstream:{ t:"Design: real-time clickstream analytics", cap:"One Kafka topic feeds three streaming queries, one per layer, each with its own checkpoint; every layer is a table on MinIO or HDFS, and bronze is the replay source.",
  svg:S("dc1",260,"Clickstream architecture from collectors through Kafka and three layers to ClickHouse and Trino",
   B(20,20,120,56,"fill",["Collectors","web, mobile"])+B(165,20,120,56,"ka",["Kafka clicks","48 partitions"])+B(310,20,120,56,"st",["Bronze","raw, append"])+B(455,20,120,56,"sp",["Silver","parsed, deduped"])+B(600,20,140,56,"okf",["Gold","1-min windows"])+
   A("dc1","M140 48 L163 48")+A("dc1","M285 48 L308 48")+A("dc1","M430 48 L453 48")+A("dc1","M575 48 L598 48")+
   B(310,120,265,44,"box",["Iceberg on MinIO or HDFS","bronze, silver, gold tables"])+A("dc1","M370 76 L370 118","ln dash")+A("dc1","M515 76 L515 118","ln dash")+
   B(600,120,140,44,"pr",["ClickHouse","dashboards"])+A("dc1","M670 76 L670 118")+
   B(310,190,265,44,"fill",["Trino","ad hoc SQL over a year"])+A("dc1","M442 190 L442 166","ln dash")+
   B(20,120,260,44,"box",["Dead-letter table","bad records with reason"])+B(20,190,260,44,"okf",["Replay: bronze rebuilds silver and gold"])) },
 design_cdc:{ t:"Design: CDC from PostgreSQL into a lakehouse", cap:"Debezium reads the write-ahead log, Kafka carries one topic per table, and Spark keeps a change log and a current-state table; the log position decides every conflict.",
  svg:S("dd1",260,"CDC architecture from PostgreSQL through Debezium and Kafka to bronze and silver Iceberg tables",
   B(20,20,120,56,"fill",["PostgreSQL","WAL + slot"])+B(165,20,140,56,"ka",["Debezium","Kafka Connect"])+B(330,20,140,56,"ka",["Kafka","topic per table"])+B(495,20,245,56,"sp",["Structured Streaming","append + foreachBatch MERGE"])+
   A("dd1","M140 48 L163 48")+A("dd1","M305 48 L328 48")+A("dd1","M470 48 L493 48")+
   B(20,120,290,44,"pr",["Replication slot","a stalled connector fills the WAL disk"])+A("dd1","M80 76 L80 118","ln dash")+
   B(330,120,180,44,"st",["Bronze: change log","audit and replay"])+A("dd1","M540 76 L440 118")+
   B(535,120,205,44,"okf",["Silver: current state","MERGE guarded by LSN"])+A("dd1","M640 76 L640 118")+
   B(535,190,205,44,"fill",["Trino","analysts, marts"])+A("dd1","M637 190 L637 166","ln dash")+
   B(20,190,290,44,"box",["Snapshot rows and live changes","ordered by log position, not time"])) },
 design_fraud:{ t:"Design: low-latency fraud and alerting", cap:"A fast path answers within the latency budget while a slow path lands everything in Iceberg for audit and training; the decision id makes the at-least-once Kafka sink safe.",
  svg:S("df1",260,"Fraud architecture with a Real-Time Mode fast path and a micro-batch slow path",
   B(20,20,120,56,"fill",["Payment svc","timeout + default"])+B(165,20,120,56,"ka",["Kafka","payments, by card"])+B(310,20,180,56,"sp",["Real-Time Mode","rules + model score"])+B(515,20,120,56,"ka",["Kafka","decisions"])+B(660,20,80,56,"pr",["Alerts","cases"])+
   A("df1","M140 48 L163 48")+A("df1","M285 48 L308 48")+A("df1","M490 48 L513 48")+A("df1","M635 48 L658 48")+
   A("df1","M575 78 L575 98 L80 98 L80 78","ln dash")+T(330,92,"decision id: consumer ignores repeats","sm","middle")+
   B(20,130,250,44,"st",["Slow path: micro-batch","Iceberg for audit and training"])+A("df1","M200 76 L150 128","ln dash")+
   B(310,130,180,44,"box",["RocksDB state","per-card counters"])+A("df1","M400 78 L400 128")+
   B(515,130,225,44,"box",["Model and rule versions","id stamped on each decision"])+
   B(20,200,720,44,"okf",["p99 budget under 300 ms: broker 20 + engine 60 + model 50 + sink 20 + service 50 ms"])) }
});
