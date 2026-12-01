Object.assign(FIGS, {
 loops_loop:{ t:"A typical loop, stage by stage", cap:"Stages from first contact to decision, and the slice each round samples; the debrief combines the slices.",
  svg:S("lp1",270,"Stages of a hiring loop and the skill each samples",
   B(15,20,110,52,"fill",["Recruiter","screen"])+B(140,20,110,52,"fill",["Technical","screen"])+B(265,20,250,52,"sp",["Onsite: 3 to 6 rounds","45 to 60 min each"])+B(530,20,100,52,"st",["Hiring","manager"])+B(645,20,100,52,"okf",["Debrief","decision"])+
   A("lp1","M125 46 L138 46")+A("lp1","M250 46 L263 46")+A("lp1","M515 46 L528 46")+A("lp1","M630 46 L643 46")+
   B(15,110,110,44,"box",["SQL"])+B(135,110,110,44,"box",["Coding"])+B(255,110,110,44,"box",["Modeling"])+B(375,110,110,44,"box",["Design"])+B(495,110,120,44,"box",["Deep dive"])+B(625,110,120,44,"box",["Behavioural"])+
   A("lp1","M390 72 L390 108","ln dash")+
   T(380,185,"Each round: rating plus evidence notes","sm","middle")+
   B(15,205,730,44,"pr",["Confirm rounds, language and tools with the recruiter before you plan"])) },
 loops_levels:{ t:"What changes with level", cap:"The same loop at three levels: scope of ownership grows, and so does the unprompted depth expected in each answer.",
  svg:S("lp2",260,"Mid, senior and staff expectations as widening scope",
   B(15,20,230,70,"fill",["Mid-level","a task or one pipeline","correct, needs clear scope"])+B(265,20,230,70,"sp",["Senior","a system, a quarter","edge cases, failures, trade-offs"])+B(515,20,230,70,"st",["Staff","several systems or teams","picks the problem, sets standards"])+
   A("lp2","M245 55 L263 55")+A("lp2","M495 55 L513 55")+
   B(15,120,230,44,"box",["Story: I fixed it"])+B(265,120,230,44,"box",["Story: I chose and led"])+B(515,120,230,44,"box",["Story: direction changed"])+
   B(15,185,730,50,"okf",["Same prompt, higher bar: add numbers, failure handling, cost, then migration and consumers"])) }
});
