Object.assign(FIGS, {
 predict_counting:{ t:"Counting jobs, stages and tasks", cap:"The same query on four CSV files with shuffle.partitions=8 and AQE off. With inferSchema the read adds two small jobs before the query job; with an explicit schema only the query job remains. Totals come from a real run on PySpark 4.3.0.",
  svg:S("pdc1",340,"Three jobs with inferSchema versus one job with a schema, listing stages and task counts",
   T(20,22,"inferSchema=True, then groupBy, orderBy, show(3)","b","start")+
   B(20,36,150,96,"fill",["Job 0","first line of the files","1 stage, 1 task"])+
   B(190,36,150,96,"sp",["Job 1","inferSchema scan","1 stage, 4 tasks"])+
   B(360,36,380,96,"box",[""])+T(376,56,"Job 2: the query itself","b","start")+
   B(372,66,150,56,"st",["Stage 2","scan + partial agg","4 tasks"])+
   B(590,66,140,56,"pr",["Stage 3","final + top 3","8 tasks"])+
   A("pdc1","M522 100 L588 100","acc")+T(555,92,"Exchange","sm","middle")+
   T(20,152,"Total: 3 jobs, 4 stages, 17 tasks (1 + 4 + 4 + 8)","sm","start")+
   T(20,184,"explicit schema: .schema(\"city int, amount int, country string\")","b","start")+
   B(20,198,340,96,"box",[""])+T(36,218,"Job 0: the query itself","b","start")+
   B(32,228,150,56,"st",["Stage 0","scan + partial agg","4 tasks"])+
   B(204,228,144,56,"pr",["Stage 1","final + top 3","8 tasks"])+
   A("pdc1","M182 256 L202 256","acc")+
   B(400,198,340,96,"okf",["Rule of thumb","jobs = actions + hidden jobs","stages = Exchanges + 1 per job","tasks = partitions per stage"])+
   T(20,322,"Skipped stages (AQE reuse) show in the UI as grey and add no tasks.","sm","start")) },
 predict_plan:{ t:"Reading an explain() plan bottom-up", cap:"A broadcast-join aggregation on 4.3.0. Read from the leaves up: every Exchange is a stage boundary, a BroadcastExchange is a separate small job, and *(n) is a code-generation id, not a Spark stage.",
  svg:S("pdp1",340,"Plan nodes grouped into stages with exchange boundaries and a broadcast side branch",
   B(20,30,250,60,"fill",["Broadcast side","FileScan small, Filter","BroadcastExchange *(1)"])+
   T(145,108,"own job: 4 tasks, result goes to the driver","sm","middle")+
   B(20,150,250,100,"st",["Stage A: 4 tasks (one per file)","FileScan big, Filter","BroadcastHashJoin BuildRight","partial HashAggregate *(2)"])+
   A("pdp1","M145 92 L145 148","acc")+
   B(330,150,170,100,"pr",["Exchange","hashpartitioning(v, 8)","ENSURE_REQUIREMENTS","stage boundary"])+
   B(560,150,180,100,"sp",["Stage B: 8 tasks","final HashAggregate","*(3), one per","shuffle partition"])+
   A("pdp1","M270 200 L328 200","acc")+A("pdp1","M500 200 L558 200","acc")+
   B(330,30,410,90,"okf",["What to read in a plan","Exchange: shuffle, new stage","BroadcastExchange: collect, ship, own job","AQEShuffleRead coalesced / local: runtime reader","Sort before SortMergeJoin: two shuffles"])+
   T(20,290,"Tasks: stage A = input files or splits, stage B = shuffle partitions (8 here, fewer after AQE coalescing).","sm","start")+
   T(20,312,"Data flows bottom to top in the printed plan; the stage that ends at an Exchange runs first.","sm","start")) }
});
