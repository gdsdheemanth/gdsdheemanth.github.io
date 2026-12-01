Object.assign(FIGS, {
 coding_method:{ t:"The six-step method for a coding round", cap:"Each step produces something you say or write. The last two steps, edge cases and cost, are where most candidates stop early and where interviewers award the senior signal.",
  svg:S("cdm1",250,"Six steps from restating the problem to discussing cost, with the questions asked at each step",
   B(10,20,112,64,"fill",["1 Restate","grain, ties,","nulls, time zone"])+
   B(136,20,112,64,"sp",["2 Sketch","3 to 4 rows and","the output rows"])+
   B(262,20,112,64,"st",["3 Pattern","rank, lag, join,","explode, island"])+
   B(388,20,112,64,"pr",["4 Write","name each","intermediate step"])+
   B(514,20,112,64,"ka",["5 Edge cases","empty, null, tie,","one-row group"])+
   B(640,20,112,64,"okf",["6 Cost","shuffles, skew,","one-task window"])+
   A("cdm1","M122 52 L134 52","acc")+A("cdm1","M248 52 L260 52","acc")+A("cdm1","M374 52 L386 52","acc")+A("cdm1","M500 52 L512 52","acc")+A("cdm1","M626 52 L638 52","acc")+
   T(10,118,"Pattern chooser: what the question word usually means","b","start")+
   B(10,130,176,52,"box",["top N, second highest","rank window + filter"])+
   B(196,130,176,52,"box",["latest, first, dedup","row_number, tiebreaker"])+
   B(382,130,176,52,"box",["running, moving, previous","frame or lag"])+
   B(568,130,184,52,"box",["consecutive, session, gap","lag flag + cumulative sum"])+
   B(10,192,176,52,"box",["never, missing, not in","left anti join"])+
   B(196,192,176,52,"box",["history, as of, versions","SCD2 close and insert"])+
   B(382,192,176,52,"box",["wide to long and back","pivot, unpivot, stack"])+
   B(568,192,184,52,"box",["unbounded input","watermark + state"])) },
 coding_islands:{ t:"Gaps and islands, and sessions from gaps", cap:"Top: subtracting the row number from each distinct date gives the same anchor to every day of a streak. Bottom: a new-session flag is 1 when the gap to the previous event exceeds 30 minutes, and a running sum of the flag numbers the sessions.",
  svg:S("cdi1",330,"Date minus row number forms islands; gap flags and a running sum form sessions",
   T(10,18,"Islands: distinct logins of one user, date minus row_number","b","start")+
   B(10,28,136,70,"st",["Mar 1","row_number 1","anchor Feb 28"])+
   B(156,28,136,70,"st",["Mar 2","row_number 2","anchor Feb 28"])+
   B(302,28,136,70,"st",["Mar 3","row_number 3","anchor Feb 28"])+
   B(448,28,136,70,"pr",["Mar 7","row_number 4","anchor Mar 3"])+
   B(594,28,136,70,"pr",["Mar 8","row_number 5","anchor Mar 3"])+
   T(150,118,"group by anchor: start Mar 1, streak 3","sm","middle")+
   T(588,118,"group by anchor: start Mar 7, streak 2","sm","middle")+
   T(10,160,"Sessions: 30 minute inactivity gap, same user","b","start")+
   B(10,172,160,64,"fill",["10:00","gap: none","new = 1"])+
   B(200,172,160,64,"fill",["10:20","gap: 20 min","new = 0"])+
   B(390,172,160,64,"sp",["11:00","gap: 40 min","new = 1"])+
   B(580,172,160,64,"sp",["11:10","gap: 10 min","new = 0"])+
   A("cdi1","M170 204 L198 204","acc")+A("cdi1","M360 204 L388 204","acc")+A("cdi1","M550 204 L578 204","acc")+
   B(10,256,160,40,"okf",["session 1"])+B(200,256,160,40,"okf",["session 1"])+B(390,256,160,40,"okf",["session 2"])+B(580,256,160,40,"okf",["session 2"])+
   T(380,318,"session number = running sum of new, ordered by ts, per user","sm","middle")) }
});
