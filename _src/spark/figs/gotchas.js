Object.assign(FIGS, {
 gotchas_recompute:{ t:"Each action replays the lineage", cap:"Without cache every action runs the read and the UDF again (accumulator 100, then 200); with cache the second action reads stored partitions (accumulator stays 100).",
  svg:S("gtr1",290,"Two actions recompute the lineage; a cached plan runs it once",
   T(20,22,"No cache: two actions","b","start")+
   B(20,32,130,44,"fill",["Read","spark.range"])+B(190,32,130,44,"sp",["UDF","adds 1 to acc"])+B(360,32,150,44,"st",["Action 1","collect()"])+B(550,32,190,44,"box",["acc = 100"])+
   A("gtr1","M150 54 L188 54")+A("gtr1","M320 54 L358 54")+A("gtr1","M510 54 L548 54","ln dash")+
   B(20,92,130,44,"fill",["Read","again"])+B(190,92,130,44,"sp",["UDF","again"])+B(360,92,150,44,"st",["Action 2","collect()"])+B(550,92,190,44,"pr",["acc = 200"])+
   A("gtr1","M150 114 L188 114")+A("gtr1","M320 114 L358 114")+A("gtr1","M510 114 L548 114","ln dash")+
   T(20,170,"With cache: second action reads stored partitions","b","start")+
   B(20,182,110,44,"fill",["Read"])+B(160,182,110,44,"sp",["UDF"])+B(300,182,130,44,"ka",["cache","4 partitions"])+B(470,182,120,44,"st",["Action 1","fills cache"])+B(620,182,120,44,"okf",["Action 2","acc stays 100"])+
   A("gtr1","M130 204 L158 204")+A("gtr1","M270 204 L298 204")+A("gtr1","M430 204 L468 204")+A("gtr1","M365 228 C365 262 680 262 680 228","acc")+
   T(520,278,"reads cache, no UDF","sm","middle")) },
 gotchas_coalesce:{ t:"coalesce(1) versus repartition(1)", cap:"coalesce(1) merges partitions without a shuffle, so the whole upstream stage becomes one task; repartition(1) adds an Exchange, so the upstream keeps 8 tasks and only the write is single.",
  svg:S("gtc1",280,"coalesce keeps one stage with one task; repartition adds a shuffle and keeps eight upstream tasks",
   T(20,22,"coalesce(1): one stage","b","start")+
   B(20,36,330,66,"pr",["Stage 1: 1 task","reads, runs the UDF and writes","all 8 input partitions in sequence"])+
   B(20,116,330,40,"box",["No Exchange: parallelism drops to 1 for everything"])+
   T(400,22,"repartition(1): two stages","b","start")+
   B(400,36,100,30,"st",["task 1"])+B(510,36,100,30,"st",["task 2"])+B(620,36,100,30,"st",["... task 8"])+
   T(560,84,"Stage 1: 8 tasks compute in parallel","sm","middle")+
   B(400,96,320,30,"ka",["Exchange SinglePartition (shuffle)"])+
   A("gtc1","M560 68 L560 94","ln")+A("gtc1","M560 128 L560 150","ln")+
   B(400,152,320,30,"fill",["Stage 2: 1 task writes the file"])+
   B(20,196,720,50,"okf",["Both write one file. Only repartition keeps the expensive work parallel; use coalesce for cheap final merges"])) }
});
