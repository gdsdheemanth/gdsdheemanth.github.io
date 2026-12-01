Object.assign(FIGS, {
 qspark_rubric:{ t:"How a conceptual answer is scored", cap:"The four axes of the rubric and the answer frame that covers them; a first answer takes 60 to 90 seconds, then the interviewer picks a follow-up.",
  svg:S("qsr1",250,"Four rubric axes mapped to the claim, mechanism, trade-off, evidence frame",
   B(20,20,160,56,"fill",["1. Claim","one sentence"])+B(210,20,160,56,"sp",["2. Mechanism","3 to 5 sentences"])+B(400,20,160,56,"st",["3. Trade-off","helps / hurts"])+B(590,20,150,56,"ka",["4. Evidence","a real case"])+
   A("qsr1","M180 48 L208 48")+A("qsr1","M370 48 L398 48")+A("qsr1","M560 48 L588 48")+
   T(100,104,"scored on","sm","middle")+T(290,104,"mechanism + precision","sm","middle")+T(480,104,"trade-offs","sm","middle")+T(665,104,"evidence","sm","middle")+
   B(20,126,720,44,"box",["Stop after 60 to 90 seconds: the pause hands the follow-up to the interviewer"])+
   B(20,186,350,44,"okf",["Too shallow: they ask why"])+B(390,186,350,44,"pr",["Too deep: you run out of time"])) },
 qspark_action:{ t:"Answering: what happens on an action", cap:"The ordered chain a strong answer follows, naming the component at each step; the cluster manager appears only as the source of executors.",
  svg:S("qsa1",250,"Chain from action to tasks running on executors",
   B(20,20,130,56,"fill",["Action","count / write"])+B(175,20,130,56,"sp",["Catalyst","physical plan"])+B(330,20,130,56,"st",["DAGScheduler","stages at shuffles"])+B(485,20,120,56,"ka",["TaskScheduler","1 task / partition"])+B(630,20,110,56,"pr",["Executors","run tasks"])+
   A("qsa1","M150 48 L173 48")+A("qsa1","M305 48 L328 48")+A("qsa1","M460 48 L483 48")+A("qsa1","M605 48 L628 48")+
   B(630,120,110,50,"box",["Cluster mgr","only grants","executors"])+A("qsa1","M685 120 L685 78","ln dash")+
   B(20,120,430,50,"box",["Between stages: shuffle files on local disk","map side writes, next stage fetches"])+
   B(20,190,720,40,"okf",["Closing hook: AQE can re-plan at each stage boundary using real sizes"])) },
 qspark_diagnose:{ t:"Diagnosing a slow job", cap:"The method interviewers want to hear: observe, classify the bottleneck, change one thing, measure again.",
  svg:S("qsd1",250,"Diagnosis loop with bottleneck classes",
   B(20,20,140,50,"fill",["Observe","UI: stages, tasks"])+B(190,20,150,50,"sp",["Classify","bottleneck type"])+B(370,20,150,50,"st",["Change one lever","config or code"])+B(550,20,190,50,"ka",["Measure again","runtime, shuffle bytes"])+
   A("qsd1","M160 45 L188 45")+A("qsd1","M340 45 L368 45")+A("qsd1","M520 45 L548 45")+A("qsd1","M645 72 C645 110 90 110 90 72","ln dash")+
   B(20,140,110,44,"box",["Skew","max vs median"])+B(145,140,110,44,"box",["Shuffle","bytes, spill"])+B(270,140,110,44,"box",["Small files","tasks, listing"])+B(395,140,110,44,"box",["GC / OOM","memory layout"])+B(520,140,110,44,"box",["Bad plan","explain()"])+B(645,140,95,44,"box",["Scan","pruning"])+
   T(380,210,"Name the evidence before naming the fix","sm","middle")) },
 qspark_design:{ t:"Design answer frame", cap:"Five steps for staff-level design questions; each step has a visible output the interviewer can check.",
  svg:S("qsg1",230,"Five-step design answer frame",
   B(15,20,135,60,"fill",["1. Clarify","scale, SLA, tenants"])+B(160,20,135,60,"sp",["2. Constraints","assumptions"])+B(305,20,135,60,"st",["3. Design","components"])+B(450,20,135,60,"ka",["4. Failures","what breaks"])+B(595,20,150,60,"pr",["5. Cost and ops","metrics, tags"])+
   A("qsg1","M150 50 L158 50")+A("qsg1","M295 50 L303 50")+A("qsg1","M440 50 L448 50")+A("qsg1","M585 50 L593 50")+
   B(15,120,730,44,"box",["Say what you would not build, and how you would know the design works"])+
   B(15,176,730,40,"okf",["Tools come last: requirements and trade-offs carry the answer"])) }
});
