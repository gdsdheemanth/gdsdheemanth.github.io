/* v4 section diagrams */
Object.assign(FIGS, {
v4_timeline: { t: "Spark 4.x release timeline", cap: "Headline features per release from the official release notes. 4.0 makes SQL strict and Python first-class, 4.1 adds pipelines and Real-Time Mode, 4.2 adds CDC and SQL features, 4.3 makes Real-Time Mode stateful and starts quarterly releases.",
  svg: S("v4t1", 300, "Timeline of Spark releases 4.0 to 4.3 with headline features",
    (function(){
      var rel = [
        ["4.0","23 May 2025","ANSI on, VARIANT","Python data source"],
        ["4.1","16 Dec 2025","Declarative Pipelines","Real-Time Mode"],
        ["4.2","14 Jul 2026","CDC, QUALIFY","Arrow UDFs default"],
        ["4.3","30 Oct 2026","Stateful RTM","SCD Type 2, ASOF"]
      ];
      var s = '<path class="ln" d="M20 150 L740 150"/>';
      rel.forEach(function(r,i){
        var x = 120 + i*173, up = (i%2===0), cls = ["sp","pr","st","ka"][i];
        s += B(x-24,138,48,24,"box",[r[0]]);
        if (up) { s += A("v4t1","M"+x+" 138 L"+x+" 104","ln") + B(x-72,38,144,66,cls,[r[2],r[3],r[1]]); }
        else { s += A("v4t1","M"+x+" 162 L"+x+" 196","ln") + B(x-72,196,144,66,cls,[r[2],r[3],r[1]]); }
      });
      s += T(380,288,"From 4.3 the project releases a new minor version every quarter","sm","middle");
      return s;
    })()
  ) },
v4_rtm: { t: "Micro-batch versus Real-Time Mode", cap: "Micro-batch runs one stage after another and commits per batch. Real-Time Mode runs all stages at once and passes rows through a pipelined shuffle, so a record can reach the sink while later records are still being read.",
  svg: S("v4r1", 290, "Comparison of micro-batch and real-time stage scheduling",
    T(20,24,"Micro-batch (one batch at a time)","b","start") +
    B(20,36,150,40,"sp",["Stage 1: read, map"]) + A("v4r1","M170 56 L220 56","ln") +
    B(220,36,150,40,"pr",["Shuffle to disk"]) + A("v4r1","M370 56 L420 56","ln") +
    B(420,36,150,40,"st",["Stage 2: aggregate"]) + A("v4r1","M570 56 L620 56","ln") +
    B(620,36,120,40,"box",["Commit batch"]) +
    T(20,100,"A record waits for the next batch boundary: seconds","sm","start") +
    T(20,140,"Real-Time Mode (stages run concurrently)","b","start") +
    B(20,152,150,40,"sp",["Stage 1 tasks"]) + A("v4r1","M170 172 L300 172","acc") +
    B(300,152,170,40,"okf",["Pipelined shuffle"]) + A("v4r1","M470 172 L520 172","acc") +
    B(520,152,130,40,"st",["Stage 2 tasks"]) + A("v4r1","M650 172 L680 172","acc") +
    B(680,152,60,40,"box",["Sink"]) +
    T(20,216,"Rows flow through as they arrive: milliseconds (stateless), about 100 ms (stateful, 4.3)","sm","start") +
    T(20,250,"Cost: slots for every stage are reserved at once; recovery restarts from the checkpoint","sm","start")
  ) },
v4_upgrade: { t: "3.5 to 4.x upgrade path", cap: "Fix the platform, then data correctness, then diff the outputs, then streaming state, then operations. Adopt new features only after the upgrade is stable.",
  svg: S("v4u1", 230, "Flow of upgrade steps from Spark 3.5 to 4.x",
    (function(){
      var st = [["1 Runtime","JDK 17+, Scala 2.13","Python, Arrow"],["2 ANSI","run with ANSI on","try_* or quarantine"],["3 Diff","old vs new","counts, checksums"],["4 Streaming","copy checkpoint","restart each query"],["5 Operate","logs, event log","S3 committer"],["6 Adopt","VARIANT, Connect","SDP, RTM"]];
      var s = "";
      st.forEach(function(r,i){
        var x = 10 + i*125;
        s += B(x,60,110,90,["sp","pr","st","ka","fill","okf"][i],r,true);
        if (i<5) s += A("v4u1","M"+(x+110)+" 105 L"+(x+125)+" 105","ln");
      });
      s += T(380,30,"Upgrade steps, in order","b","middle") + T(380,190,"Each step has a cheap test on a copy of production data","sm","middle");
      return s;
    })()
  ) }
});
