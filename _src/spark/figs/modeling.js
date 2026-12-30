Object.assign(FIGS, {
 modeling_method:{ t:"The grain-first method", cap:"Eight steps in order. The grain is step 3 and everything after it depends on it; the test queries from step 1 come back at step 7 to check the model.",
  svg:S("mm1",250,"Eight design steps from consumers and questions to scale and operations",
   B(20,20,160,50,"fill",["1 Consumers","and questions"])+B(200,20,160,50,"fill",["2 Business","process"])+B(380,20,160,50,"ka",["3 Declare","the grain"],true)+B(560,20,180,50,"sp",["4 Dimensions","who, what, where, when"])+
   A("mm1","M180 45 L198 45")+A("mm1","M360 45 L378 45")+A("mm1","M540 45 L558 45")+
   B(560,120,180,50,"sp",["5 Measures","additive or not"])+B(380,120,160,50,"st",["6 History","SCD type, keys"])+B(200,120,160,50,"okf",["7 Test queries","run step 1 questions"])+B(20,120,160,50,"pr",["8 Scale and ops","partitions, late data"])+
   A("mm1","M650 70 L650 118")+A("mm1","M560 145 L542 145")+A("mm1","M380 145 L362 145")+A("mm1","M200 145 L182 145")+
   A("mm1","M280 118 Q280 95 100 72","ln dash")+
   T(380,205,"A failed test query sends you back to step 3 or 4, never to patching a column","sm","middle")+
   T(380,225,"dashed arrow: the questions gathered in step 1 become the tests in step 7","sm","middle")) },
 modeling_scd2:{ t:"Slowly changing dimension type 2", cap:"Driver d7 has two versions with half-open validity ranges. Each trip joins the version valid at its request time, so a February trip sees bronze and a March trip sees gold.",
  svg:S("ms1",260,"Timeline of two dimension versions and two trips that join to the version valid at event time",
   B(60,30,330,50,"fill",["driver_key 1: tier bronze","valid_from 2026-01-01"])+B(390,30,330,50,"okf",["driver_key 2: tier gold","valid_from 2026-03-01, current"])+
   T(390,100,"valid_to of key 1 = valid_from of key 2","sm","middle")+
   A("ms1","M60 130 L720 130","ln")+
   T(60,150,"Jan","sm","middle")+T(225,150,"Feb","sm","middle")+T(390,150,"1 Mar","b","middle")+T(555,150,"Mar","sm","middle")+T(720,150,"Apr","sm","middle")+
   B(150,185,150,44,"sp",["trip t1","request 10 Feb"])+B(480,185,150,44,"sp",["trip t2","request 5 Mar"])+
   A("ms1","M225 185 L225 84","acc")+A("ms1","M555 185 L555 84","acc")+
   T(740,252,"interval: >= valid_from, < valid_to","sm","end")) },
 modeling_ride:{ t:"Ride-sharing model", cap:"Four fact tables at four grains share conformed dimensions. The payment, the driver snapshot and the offer are separate facts because their grain differs from the trip.",
  svg:S("mr1",300,"Ride-sharing schema with trip, payment and driver daily facts and shared dimensions",
   B(285,110,190,70,"ka",["fact_trip","one row per requested trip"],true)+
   B(20,20,150,44,"fill",["dim_rider"])+B(205,20,150,44,"st",["dim_driver","Type 2"])+B(405,20,150,44,"fill",["dim_city"])+B(590,20,150,44,"fill",["dim_date"])+
   A("mr1","M95 64 L300 108")+A("mr1","M280 64 L350 108")+A("mr1","M480 64 L420 108")+A("mr1","M665 64 L460 108")+
   B(20,225,200,54,"sp",["fact_payment","one row per payment attempt"])+B(280,225,200,54,"sp",["fact_driver_daily","one driver per day"])+B(540,225,200,54,"sp",["fact_offer","one row per offer sent"])+
   A("mr1","M120 225 L310 182","ln dash")+A("mr1","M380 225 L380 182","ln dash")+A("mr1","M640 225 L450 182","ln dash")+
   T(380,205,"joined by trip_id or driver_key and date","sm","middle")) }
});
