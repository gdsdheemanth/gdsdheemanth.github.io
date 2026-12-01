Object.assign(FIGS, {
 compare_frame:{ t:"The five-step comparison answer", cap:"Each step names something concrete; the loop back from the last step shows that a new requirement re-runs the placement, not the whole answer.",
  svg:S("cmf1",230,"Five steps from requirement to what would change the pick",
   B(20,20,128,60,"fill",["1 Requirement","volume, latency"])+B(165,20,128,60,"sp",["2 Dimensions","two to four"])+B(310,20,128,60,"st",["3 Placement","with mechanism"])+B(455,20,128,60,"ka",["4 Pick","one sentence"])+B(600,20,140,60,"pr",["5 What changes","the input values"])+
   A("cmf1","M148 50 L163 50")+A("cmf1","M293 50 L308 50")+A("cmf1","M438 50 L453 50")+A("cmf1","M583 50 L598 50")+
   A("cmf1","M670 80 L670 120 L229 120 L229 82","dash")+T(450,114,"new requirement: re-place the options","sm","middle")+
   B(20,150,350,56,"box",["Weak: names a winner first","no mechanism, no cost"])+B(390,150,350,56,"okf",["Strong: cost stated before asked","pick tied to the requirement"])) },
 compare_ladder:{ t:"The latency ladder", cap:"Micro-batch, Real-Time Mode and continuous processing are three answers to how long a record waits; Flink and Kafka Streams process per record by design.",
  svg:S("cml1",270,"Four execution modes ordered from high to low latency with the engines that process per record",
   T(20,18,"higher latency, any sink","sm")+T(740,18,"lower latency, narrower support","sm","end")+
   B(20,30,165,76,"fill",["Batch job","minutes to hours","any source and sink"])+B(205,30,165,76,"sp",["Micro-batch","about 100 ms best case","usually seconds"])+B(390,30,165,76,"st",["Real-Time Mode","millisecond scale","Kafka in, listed ops"])+B(575,30,165,76,"pr",["Continuous","about 1 ms","experimental"])+
   A("cml1","M185 68 L203 68")+A("cml1","M370 68 L388 68")+A("cml1","M555 68 L573 68")+
   B(205,126,165,60,"box",["Per-batch cost","plan, launch, commit"])+A("cml1","M287 126 L287 108","dash")+
   B(390,126,165,60,"box",["Long batch","trigger = checkpoint"])+A("cml1","M472 126 L472 108","dash")+
   B(575,126,165,60,"box",["Map-like only","at-least-once"])+A("cml1","M657 126 L657 108","dash")+
   B(390,206,350,48,"ka",["Flink, Kafka Streams","per-record engines, no batch loop"])+T(20,236,"Choose by requirement, not by position on the ladder","sm")) },
 compare_stack:{ t:"Where each format sits", cap:"Engines read through a catalog and a table format down to files; Iceberg, Delta and Hudi differ in the middle layer, while Parquet and ORC differ in the layer below it.",
  svg:S("cms1",300,"Layers from engines through catalog, table format and file format to storage",
   B(20,16,300,46,"sp",["Engines","Spark, Trino, Flink, DuckDB"])+T(340,44,"choose by workload and latency","sm")+
   B(20,72,300,46,"st",["Catalog","pointer to the current table version"])+T(340,100,"REST or Hive metastore; Iceberg commits by swapping it","sm")+
   B(20,128,300,46,"ka",["Table format","Delta log, Iceberg tree, Hudi timeline"])+T(340,156,"versions, atomic commit, row-level changes","sm")+
   B(20,184,300,46,"fill",["File format","Parquet, ORC (columnar); Avro (row)"])+T(340,212,"layout, statistics, compression","sm")+
   B(20,240,300,46,"box",["Storage","HDFS or S3-compatible store"])+T(340,268,"immutable files, listing is slow","sm")+
   A("cms1","M170 62 L170 70")+A("cms1","M170 118 L170 126")+A("cms1","M170 174 L170 182")+A("cms1","M170 230 L170 238")) }
});
