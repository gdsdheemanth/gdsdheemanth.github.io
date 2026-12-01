Object.assign(FIGS, {
kver_guarantees:{ t:"How the delivery guarantees stack up", cap:"Each layer adds to the one before. Idempotence and transactions arrived in 0.11, the safe defaults in 3.0 and the hardened protocol in 4.0.",
svg:S("kver1", 200, "Five boxes from acks=all to transaction defense, left to right",
 B(10,50,135,80,"ka",["acks=all","0.8 replication","3.0 default"]) +
 B(165,50,135,80,"box",["Idempotent","producer (0.11)","PID + sequence"]) +
 B(320,50,135,80,"st",["Transactions","(0.11, KIP-98)","atomic + offsets"]) +
 B(475,50,135,80,"sp",["One producer","per thread","KIP-447, 2.5/2.6"]) +
 B(630,50,120,80,"okf",["Server defense","KIP-890","4.0"]) +
 A("kver1","M145,90 L163,90","kac")+A("kver1","M300,90 L318,90","kac")+A("kver1","M455,90 L473,90","kac")+A("kver1","M610,90 L628,90","kac")+
 T(77,40,"durable","sm","middle")+T(232,40,"no retry duplicates","sm","middle")+T(387,40,"all or nothing","sm","middle")+T(542,40,"cheaper exactly-once","sm","middle")+T(690,40,"stricter fencing","sm","middle")+
 T(380,170,"Consumers add isolation.level=read_committed to honour the commit","sm","middle")) },

kver_rebalance:{ t:"Three generations of consumer rebalancing", cap:"Classic eager rebalancing pauses everyone, cooperative rebalancing (2.4) pauses only moved partitions, and the KIP-848 protocol (GA in 4.0) lets the broker hand over partitions one member at a time.",
svg:S("kver2", 270, "Three rows comparing eager, cooperative and broker-side rebalancing",
 B(10,20,150,60,"fill",["Eager (0.9 on)","group protocol"]) +
 B(180,20,170,60,"box",["All members revoke","every partition"]) + B(370,20,170,60,"box",["Rejoin, new","assignment"]) + B(560,20,190,60,"pr",["Everyone resumes","long pause"]) +
 A("kver2","M350,50 L368,50")+A("kver2","M540,50 L558,50")+
 B(10,105,150,60,"fill",["Cooperative","2.4, KIP-429"]) +
 B(180,105,170,60,"box",["Round 1: release","only moved ones"]) + B(370,105,170,60,"box",["Round 2: assign","freed partitions"]) + B(560,105,190,60,"okf",["Others never stop","short pause"]) +
 A("kver2","M350,135 L368,135")+A("kver2","M540,135 L558,135")+
 B(10,190,150,60,"fill",["Broker-side","KIP-848, 4.0 GA"]) +
 B(180,190,170,60,"ka",["Heartbeat carries","subscription"]) + B(370,190,170,60,"ka",["Broker computes","target per member"]) + B(560,190,190,60,"okf",["One member at a","time, no barrier"]) +
 A("kver2","M350,220 L368,220","kac")+A("kver2","M540,220 L558,220","kac")) },

kver_path:{ t:"Upgrade path from ZooKeeper to Kafka 4.x", cap:"3.9 is the last release with ZooKeeper, so ZooKeeper clusters migrate to KRaft there. KRaft clusters at 3.3 or newer can go straight to 4.x.",
svg:S("kver3", 250, "Flow from ZooKeeper cluster to 3.9 to KRaft migration to 4.x, with a shortcut for existing KRaft clusters",
 B(10,30,150,70,"fill",["ZooKeeper cluster","3.x"]) + B(200,30,150,70,"box",["Roll to 3.9","last ZooKeeper release"]) + B(390,30,170,70,"st",["Migrate to KRaft","dual-write mode"]) + B(600,30,150,70,"okf",["KRaft cluster","3.3 or newer"]) +
 A("kver3","M160,65 L198,65")+A("kver3","M350,65 L388,65")+A("kver3","M560,65 L598,65")+
 B(600,150,150,70,"sp",["Upgrade clients","to 2.1 or newer"]) + B(390,150,170,70,"box",["Roll brokers","one at a time"]) + B(200,150,150,70,"ka",["Finalize with","kafka-features.sh"]) + B(10,150,150,70,"okf",["Kafka 4.x","KRaft only"]) +
 A("kver3","M600,185 L562,185")+A("kver3","M390,185 L352,185")+A("kver3","M200,185 L162,185")+
 A("kver3","M675,100 L675,148","kac")+T(690,128,"then","sm")) },

kver_eras:{ t:"Four eras of Kafka", cap:"Each era had one theme: make it durable, make groups stable, replace ZooKeeper, then finish the cleanup and add queues.",
svg:S("kver4", 230, "Four columns listing the themes of Kafka release eras",
 B(10,20,170,40,"ka",["0.8 to 0.11"]) + B(200,20,170,40,"st",["2.x"]) + B(390,20,170,40,"sp",["3.x"]) + B(580,20,170,40,"pr",["4.x"]) +
 B(10,70,170,140,"box",["Durability","replication, security","new consumer","Streams, timestamps","exactly-once"],false) +
 B(200,70,170,140,"box",["Stability","static membership","cooperative rebalance","follower fetching","KIP-447, KRaft preview"],false) +
 B(390,70,170,140,"box",["Safe and simple","acks=all default","KRaft production-ready","tiered storage","3.9 bridge release"],false) +
 B(580,70,170,140,"box",["Cleanup and queues","KRaft only, KIP-848","KIP-890, share groups","Streams protocol","cordoned log dirs"],false)) }
});
