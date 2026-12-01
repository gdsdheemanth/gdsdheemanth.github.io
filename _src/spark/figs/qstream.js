Object.assign(FIGS, {
 qstream_replay:{ t:"One micro-batch and where a crash replays it", cap:"Offsets are logged before work and the commit is logged after the sink write; a crash between them re-runs the same batch with the same offsets, so the sink must absorb the replay.",
  svg:S("qsm1",250,"Timeline of a micro-batch: offsets log, read, state, sink write, commit, with the crash window marked",
   B(20,24,120,56,"fill",["1. offsets/N","planned range"])+B(165,24,120,56,"sp",["2. Read","exact range"])+B(310,24,120,56,"st",["3. State","version N"])+B(455,24,120,56,"ka",["4. Sink","write batch N"])+B(600,24,140,56,"okf",["5. commits/N","batch done"])+
   A("qsm1","M140 52 L163 52")+A("qsm1","M285 52 L308 52")+A("qsm1","M430 52 L453 52")+A("qsm1","M575 52 L598 52")+
   B(90,120,580,44,"pr",["Crash anywhere in 1 to 5: offsets/N exists, commits/N does not"])+
   A("qsm1","M370 120 L370 84","ln dash")+
   B(20,186,350,44,"okf",["Restart: re-run N, same offsets, same batch_id"])+B(390,186,350,44,"box",["Sink must be idempotent: MERGE or batch_id check"])+
   A("qsm1","M300 164 L200 184","ln dash")) },
 qstream_lag:{ t:"Diagnosing a query that falls behind", cap:"Compare the two rates, then read the batch duration breakdown; each branch points at a different cause and a different fix.",
  svg:S("qsl1",270,"Decision tree from processed versus input rate to the cause",
   B(250,14,260,44,"fill",["processed rate < input rate?","over many batches"])+
   B(20,100,170,56,"sp",["latestOffset / walCommit","slow metadata, checkpoint"])+B(215,100,150,56,"st",["addBatch: tasks","skew or too few"])+B(390,100,150,56,"ka",["addBatch: idle","slow sink / MERGE"])+B(565,100,175,56,"pr",["state rows grow","no watermark / key"])+
   A("qsl1","M330 58 L110 98")+A("qsl1","M360 58 L290 98")+A("qsl1","M400 58 L465 98")+A("qsl1","M440 58 L650 98")+
   B(20,190,170,56,"okf",["Faster checkpoint","store, fewer calls"])+B(215,190,150,56,"okf",["Fix key, add slots","minPartitions"])+B(390,190,150,56,"okf",["Batch, upsert,","prune the MERGE"])+B(565,190,175,56,"okf",["Add cleanup rule,","new checkpoint"])+
   A("qsl1","M105 156 L105 188")+A("qsl1","M290 156 L290 188")+A("qsl1","M465 156 L465 188")+A("qsl1","M652 156 L652 188")) },
 qstream_acks:{ t:"When a produce request counts as durable", cap:"With acks=all the leader answers only when every in-sync replica has the record; min.insync.replicas sets how small the ISR may shrink before writes are refused.",
  svg:S("qsa2",250,"Producer sends to leader, followers fetch, high watermark moves, acknowledgement returned",
   B(20,40,120,56,"fill",["Producer","acks=all"])+B(210,40,140,56,"sp",["Leader","appends, LEO"])+B(430,12,140,44,"st",["Follower 1","in ISR"])+B(430,84,140,44,"st",["Follower 2","in ISR"])+B(620,40,120,56,"okf",["High watermark","readable"])+
   A("qsa2","M140 68 L208 68")+A("qsa2","M430 34 L352 56","ln dash")+A("qsa2","M430 106 L352 80","ln dash")+A("qsa2","M570 34 L618 60")+A("qsa2","M570 106 L618 76")+
   T(175,60,"1 send","sm","middle")+T(390,26,"2 fetch","sm","middle")+
   B(20,160,350,56,"box",["RF 3, min.insync.replicas 2: one broker may fail","ISR below 2: NotEnoughReplicas, write refused"])+B(390,160,350,56,"pr",["acks=1 or min.insync 1: ack before copies","unclean election: committed tail truncated"])) }
});
