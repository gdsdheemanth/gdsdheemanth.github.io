Object.assign(FIGS, {
 product_tree:{ t:"A metric tree for one feature", cap:"One north star sits on top, input metrics are the levers under it, guardrails and a counter-metric sit beside it so that a win on the top number cannot hide a loss elsewhere.",
  svg:S("pt1",270,"Metric tree with north star, input metrics, guardrails and counter-metric",
   B(250,16,260,50,"okf",["North star","messages sent per weekly active user"],true)+
   B(20,110,170,56,"sp",["Input: adoption","share of users who try it"])+B(210,110,170,56,"sp",["Input: frequency","sessions using it per week"])+B(400,110,170,56,"sp",["Input: completion","sends that succeed"])+
   A("pt1","M335 66 L105 108","ln")+A("pt1","M375 66 L295 108","ln")+A("pt1","M415 66 L485 108","ln")+
   B(590,16,160,50,"pr",["Counter-metric","spam and reports per send"])+A("pt1","M510 41 L588 41","ln dash")+
   B(20,200,230,50,"fill",["Guardrail: latency","p95 send time must not rise"])+B(265,200,230,50,"fill",["Guardrail: crashes","crash-free sessions"])+B(510,200,240,50,"fill",["Guardrail: other revenue","ads and subscriptions"])+
   A("pt1","M105 168 L105 198","ln dash")+A("pt1","M380 168 L380 198","ln dash")+A("pt1","M485 168 L600 198","ln dash")) },
 product_drop:{ t:"Investigating a metric drop", cap:"Rule out the pipeline first, then confirm the drop is real, then cut by one dimension at a time until one slice explains most of the loss, then match that slice to a change.",
  svg:S("pd1",250,"Five step flow for diagnosing a metric drop",
   B(10,20,130,64,"st",["1. Data right?","pipeline, logging"])+B(160,20,130,64,"box",["2. Real?","same weekday, season"])+B(310,20,130,64,"sp",["3. Where?","OS, version, geo"])+B(460,20,130,64,"ka",["4. What changed?","release, test, outage"])+B(610,20,130,64,"okf",["5. Act","fix, monitor, tell"])+
   A("pd1","M140 52 L158 52")+A("pd1","M290 52 L308 52")+A("pd1","M440 52 L458 52")+A("pd1","M590 52 L608 52")+
   B(10,130,280,50,"fill",["Stop here if the pipeline is wrong:","fix the data, restate the number"])+A("pd1","M75 86 L75 128","ln dash")+
   B(310,130,280,50,"fill",["Split numerator and denominator,","then one dimension at a time"])+A("pd1","M375 86 L375 128","ln dash")+
   B(10,200,730,38,"okf",["Answer shape: where it is, how much of the drop it explains, what changed there, what to do"])) }
});
Object.assign(FIGS, {
 product_ab:{ t:"Assignment and exposure logging", cap:"The randomiser logs every assignment; the product logs an exposure only when the changed experience runs. The experiment table keeps exposed units, and the split of exposed units is checked against the design.",
  svg:S("pa1",250,"Assignment and exposure logs feed a unit level table and a sample ratio check",
   B(10,20,150,64,"fill",["Randomiser","hash(user, experiment)","assignment log"])+B(190,20,150,64,"ka",["Product","logs exposure when","the change renders"])+
   B(10,130,330,50,"st",["Join: exposed units only","one row per unit with variant"])+A("pa1","M85 86 L85 128")+A("pa1","M265 86 L265 128")+
   B(400,20,340,64,"sp",["Unit-level metric table","variant, first exposure, metrics"])+A("pa1","M340 155 L400 70","ln")+
   B(400,130,340,50,"pr",["SRM gate: chi-square on counts","blocks the readout if p < 0.001"])+A("pa1","M570 86 L570 128","ln dash")+
   B(10,200,730,36,"okf",["Same logging in both variants; compare assigned counts against exposed counts to find loss"])) },
 product_speeds:{ t:"Two speeds, one definition", cap:"Both paths read the same cleaned events and the same metric definition; the fast path is early and provisional, the slow path is late and final, and a reconciliation job watches the gap.",
  svg:S("ps1",260,"Fast streaming path and slow batch path with reconciliation",
   B(10,100,130,56,"st",["Silver events","one definition"])+
   B(210,20,200,60,"ka",["Fast path: streaming","minutes, short watermark"])+B(210,180,200,60,"sp",["Slow path: batch","daily, last 3 days redone"])+
   A("ps1","M140 118 L208 60")+A("ps1","M140 140 L208 200")+
   B(480,20,260,60,"fill",["Provisional number","monitoring, launch watching"])+B(480,180,260,60,"okf",["Final number","dashboards, experiments, finance"])+
   A("ps1","M410 50 L478 50")+A("ps1","M410 210 L478 210")+
   B(480,100,260,56,"pr",["Reconcile hourly","alert if fast drifts from slow"])+A("ps1","M610 82 L610 98","ln dash")+A("ps1","M610 178 L610 158","ln dash")) }
});
