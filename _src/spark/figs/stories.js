Object.assign(FIGS, {
 stories_star:{ t:"The STAR shape and where the time goes", cap:"A two-minute answer: numbers open and close the arc, and Action carries half the words.",
  svg:S("st1",240,"Situation, task, action and result with time shares",
   B(15,20,140,60,"fill",["Situation","about 15%","context, scale"])+B(175,20,120,60,"fill",["Task","about 10%","your ownership"])+B(315,20,270,60,"sp",["Action: about 50%","decisions, evidence,","rejected options"])+B(605,20,140,60,"okf",["Result","about 25%","numbers, lesson"])+
   A("st1","M155 50 L173 50")+A("st1","M295 50 L313 50")+A("st1","M585 50 L603 50")+
   B(15,115,330,44,"box",["Opening number: 4 hours, 7 a.m. SLA missed"])+B(415,115,330,44,"box",["Closing number: 38 min, cost down 70%"])+
   A("st1","M80 80 L80 113","ln dash")+A("st1","M675 80 L675 113","ln dash")+
   B(15,180,730,44,"pr",["Say the result sentence first when you prepare; it tells you what the story proves"])) },
 stories_arc:{ t:"From one story bank to many questions", cap:"A small set of stories, each mapped to several question types, covers a whole loop.",
  svg:S("st2",290,"Story bank mapped to common behavioural questions",
   B(15,20,170,44,"sp",["Optimization"])+B(15,80,170,44,"sp",["Incident"])+B(15,140,170,44,"sp",["Design trade-off"])+B(15,200,170,44,"sp",["Failure / conflict"])+
   B(290,20,200,44,"box",["Biggest challenge"])+B(290,80,200,44,"box",["Work under pressure"])+B(290,140,200,44,"box",["Decision, little data"])+B(290,200,200,44,"box",["Took ownership"])+
   B(590,60,155,60,"okf",["Follow-ups:","role, metric,","alternatives"])+
   A("st2","M185 42 L288 42")+A("st2","M185 102 L288 102")+A("st2","M185 162 L288 162")+A("st2","M185 222 L288 222")+
   A("st2","M185 102 L288 42","ln dash")+A("st2","M185 222 L288 102","ln dash")+A("st2","M185 162 L288 222","ln dash")+
   A("st2","M490 102 L588 90")) }
});
