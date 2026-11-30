Object.assign(FIGS, {
  joinphys_pick:{ t:"How the planner picks a join", cap:"Selection order for an equi-join, then the fallback for joins without an equality key. AQE can still revise the result at runtime.", svg:S("jp1", 330, "Join selection flow",
    B(20,20,150,48,"fill",["Valid hint?","BROADCAST, MERGE, ..."]) +
    A("jp1","M170 44 L215 44","ln") +
    B(215,20,170,48,"sp",["Equality keys?","equi-join"]) +
    A("jp1","M385 44 L430 44","ln") + T(405,36,"yes","sm","middle") +
    B(430,20,150,48,"box",["Side small enough","and broadcastable?"]) +
    A("jp1","M580 44 L620 44","ln") + T(600,36,"yes","sm","middle") +
    B(620,20,120,48,"okf",["BroadcastHash","Join"]) +
    A("jp1","M505 68 L505 110","ln") + T(520,92,"no","sm","start") +
    B(430,110,150,48,"box",["SHJ allowed and","build side small?"]) +
    A("jp1","M580 134 L620 134","ln") + T(600,126,"yes","sm","middle") +
    B(620,110,120,48,"st",["ShuffledHash","Join"]) +
    A("jp1","M505 158 L505 200","ln") + T(520,182,"no","sm","start") +
    B(430,200,150,48,"box",["Keys sortable?"]) +
    A("jp1","M580 224 L620 224","ln") + T(600,216,"yes","sm","middle") +
    B(620,200,120,48,"sp",["SortMerge","Join"]) +
    A("jp1","M300 68 L300 270 L205 270","ln") + T(312,160,"no equality","sm","start") +
    B(20,246,185,48,"ka",["Broadcast one side?","BNLJ, else Cartesian"]) +
    T(20,318,"Hints are checked per side; an invalid hint is ignored and the order continues.","sm","start")) },
  joinphys_move:{ t:"Data movement in the three equi-join algorithms", cap:"Broadcast moves only the small table; hash and sort-merge shuffle both sides, sort-merge also sorts and can spill.", svg:S("jm1", 300, "Data movement comparison",
    T(130,22,"Broadcast hash","b","middle") + T(380,22,"Shuffle hash","b","middle") + T(630,22,"Sort-merge","b","middle") +
    B(30,36,90,40,"fill",["Big table","stays put"]) + B(140,36,70,40,"ka",["Small"]) +
    A("jm1","M175 76 L175 110","acc") + B(30,110,190,44,"okf",["Hash table copy per","executor, probe in place"]) +
    B(280,36,90,40,"fill",["Big table"]) + B(390,36,90,40,"fill",["Other side"]) +
    A("jm1","M325 76 L325 110","acc") + A("jm1","M435 76 L435 110","acc") +
    B(260,110,230,32,"st",["Shuffle both by key"]) +
    A("jm1","M375 142 L375 170","ln") + B(260,170,230,44,"box",["Hash build side per","partition, probe other"]) +
    B(530,36,90,40,"fill",["Big table"]) + B(640,36,90,40,"fill",["Big table"]) +
    A("jm1","M575 76 L575 110","acc") + A("jm1","M685 76 L685 110","acc") +
    B(520,110,220,32,"st",["Shuffle both by key"]) +
    A("jm1","M630 142 L630 170","ln") + B(520,170,220,32,"sp",["Sort each partition"]) +
    A("jm1","M630 202 L630 228","ln") + B(520,228,220,44,"box",["Merge two sorted","streams, spill if needed"]) +
    T(130,190,"No shuffle of big side","sm","middle")) },
  joinphys_rtf:{ t:"Runtime filters on a star schema", cap:"The filtered dimension feeds the fact scan before it reads or shuffles: DPP prunes partitions, a bloom filter drops rows.", svg:S("jr1", 270, "Dynamic partition pruning and bloom filter",
    B(20,100,160,56,"fill",["Dimension","filter: region = 'EU'"]) +
    A("jr1","M180 128 L260 128","acc") +
    B(260,100,150,56,"okf",["Distinct keys","or bloom filter"]) +
    A("jr1","M335 100 L335 70 L470 70","acc") + T(400,60,"DPP: partition values","sm","middle") +
    A("jr1","M335 156 L335 200 L470 200","acc") + T(400,222,"bloom: might_contain","sm","middle") +
    B(470,40,270,56,"box",["Fact scan (partitioned by date key)","reads only matching partitions"]) +
    B(470,172,270,56,"box",["Fact rows after scan","non-matching rows removed pre-shuffle"]) +
    T(20,40,"Build side runs first","sm","start") + T(20,58,"(or is reused broadcast)","sm","start")) }
});
