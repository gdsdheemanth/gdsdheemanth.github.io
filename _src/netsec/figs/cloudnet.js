/* cloudnet: Cloud, container and data-platform networking diagrams (original drawings) */
Object.assign(FIGS, {
cloudnet_vpc:{ t:"A Google Cloud VPC: one global network, regional subnets", cap:"The VPC and its routes are global; each subnet lives in one region. Subnet routes let every subnet reach every other one. VMs with only internal addresses leave through Cloud NAT, and reach Google APIs through Private Google Access.",
  svg:S("cloudnet1", 330, "A global VPC contains two regional subnets and a route table; private VMs reach the internet through Cloud NAT",
    B(20, 20, 720, 200, "fill", [" "]) +
    T(34, 42, "VPC network (global): one routing domain, one firewall rule set", "b") +
    B(40, 60, 200, 130, "sp", [" "]) + T(140, 82, "subnet-eu  europe-west1", "b", "middle") + T(140, 100, "10.10.0.0/20", "sm", "middle") +
    B(55, 124, 80, 50, "box", ["vm-a", "10.10.0.2"]) + B(145, 124, 80, 50, "box", ["vm-b", "10.10.0.3"]) +
    B(270, 60, 200, 130, "sp", [" "]) + T(370, 82, "subnet-us  us-central1", "b", "middle") + T(370, 100, "10.20.0.0/20", "sm", "middle") +
    B(285, 124, 80, 50, "box", ["vm-c", "10.20.0.2"]) + B(375, 124, 80, 50, "box", ["vm-d", "10.20.0.3"]) +
    B(500, 60, 220, 130, "pr", [" "]) + T(610, 82, "Routes", "b", "middle") + T(516, 108, "10.10.0.0/20  subnet-eu", "sm") + T(516, 130, "10.20.0.0/20  subnet-us", "sm") + T(516, 152, "0.0.0.0/0  internet gateway", "sm") +
    A("cloudnet1", "M240 140 L268 140", "acc") + A("cloudnet1", "M270 150 L242 150", "acc") +
    B(40, 250, 200, 56, "ka", ["Cloud Router + Cloud NAT", "outbound only"]) +
    B(300, 250, 170, 56, "st", ["Internet gateway", "public addresses"]) +
    B(540, 250, 200, 56, "okf", ["Google APIs", "Private Google Access"]) +
    A("cloudnet1", "M140 190 L140 248") + A("cloudnet1", "M240 278 L298 278") +
    A("cloudnet1", "M470 278 L538 278", "dash") +
    T(150, 225, "no external IP", "sm")) },

cloudnet_peering:{ t:"Peering is not transitive; Private Service Connect is one-way", cap:"Top: A peers with B and B peers with C, but A cannot reach C through B. Bottom: a consumer reaches a published service through one internal address, with no need to share or coordinate whole address ranges.",
  svg:S("cloudnet2", 300, "Three VPC networks in a row: A to B and B to C are peered, A to C has no route. Below, a consumer reaches a producer service through a Private Service Connect endpoint",
    T(20, 24, "VPC Network Peering", "b") +
    B(30, 44, 160, 54, "sp", ["VPC A", "10.10.0.0/16"]) + B(300, 44, 160, 54, "sp", ["VPC B", "10.20.0.0/16"]) + B(570, 44, 160, 54, "sp", ["VPC C", "10.30.0.0/16"]) +
    A("cloudnet2", "M190 64 L298 64", "acc") + A("cloudnet2", "M298 80 L192 80", "acc") +
    A("cloudnet2", "M460 64 L568 64", "acc") + A("cloudnet2", "M568 80 L462 80", "acc") +
    T(244, 56, "peered", "sm", "middle") + T(514, 56, "peered", "sm", "middle") +
    A("cloudnet2", "M110 44 C110 10 650 10 650 42", "dash") +
    T(380, 16, "A to C: no route (not transitive)", "tR", "middle") +
    T(20, 154, "Private Service Connect", "b") +
    B(30, 174, 200, 60, "box", ["Consumer VPC", "any address plan"]) +
    B(300, 174, 170, 60, "ka", ["PSC endpoint", "one internal IP"]) +
    B(540, 174, 190, 60, "okf", ["Producer service", "in its own VPC"]) +
    A("cloudnet2", "M230 204 L298 204") + A("cloudnet2", "M470 204 L538 204") +
    T(380, 268, "connections start at the consumer; the producer cannot browse the consumer network", "sm", "middle")) },

cloudnet_lb:{ t:"Global anycast front end", cap:"One anycast address is announced from many Google edge locations. Each user's packets enter Google's network at a nearby edge, and the proxy there sends the request over the backbone to the closest backend with spare capacity.",
  svg:S("cloudnet3", 290, "Users in three continents reach one anycast IP at nearby edges, and the front end forwards over the backbone to backends in two regions",
    B(20, 30, 130, 44, "box", ["User in Tokyo"]) + B(20, 110, 130, 44, "box", ["User in London"]) + B(20, 190, 130, 44, "box", ["User in Ohio"]) +
    B(250, 30, 150, 44, "sp", ["Edge: Asia"]) + B(250, 110, 150, 44, "sp", ["Edge: Europe"]) + B(250, 190, 150, 44, "sp", ["Edge: US"]) +
    A("cloudnet3", "M150 52 L248 52") + A("cloudnet3", "M150 132 L248 132") + A("cloudnet3", "M150 212 L248 212") +
    T(200, 20, "same IP  203.0.113.10", "sm", "middle") +
    B(540, 50, 200, 56, "okf", ["Backends europe-west1", "healthy, has capacity"]) +
    B(540, 160, 200, 56, "okf", ["Backends us-central1", "healthy, has capacity"]) +
    A("cloudnet3", "M400 52 L538 72", "acc") + A("cloudnet3", "M400 132 L538 90", "acc") + A("cloudnet3", "M400 212 L538 190", "acc") +
    T(470, 266, "Google backbone: proxy picks the closest healthy backend", "sm", "middle")) },

cloudnet_kubeproxy:{ t:"How a Kubernetes Service reaches a pod", cap:"The ClusterIP is not a real interface. Rules on every node (iptables from kube-proxy, or eBPF programs in Cilium) rewrite the destination to one ready pod chosen at random.",
  svg:S("cloudnet4", 270, "A client pod calls a ClusterIP; node rules rewrite the destination to one of three pod IPs",
    B(20, 100, 140, 56, "box", ["Client pod", "10.4.1.7"]) +
    B(230, 100, 160, 56, "st", ["Service web", "ClusterIP 10.96.0.10"]) +
    B(460, 100, 120, 56, "ka", ["Node rules", "DNAT"]) +
    B(630, 30, 110, 44, "okf", ["pod 10.4.2.3"]) + B(630, 106, 110, 44, "okf", ["pod 10.4.3.8"]) + B(630, 182, 110, 44, "okf", ["pod 10.4.1.9"]) +
    A("cloudnet4", "M160 128 L228 128") + A("cloudnet4", "M390 128 L458 128") +
    A("cloudnet4", "M580 118 L628 56") + A("cloudnet4", "M580 128 L628 128") + A("cloudnet4", "M580 138 L628 204") +
    T(110, 190, "connects to the name web", "sm", "middle") +
    T(310, 190, "stable address, no owner", "sm", "middle") +
    T(520, 190, "picked per connection", "sm", "middle") +
    T(380, 252, "EndpointSlices list the ready pods; the rules are rebuilt when they change", "sm", "middle")) },

cloudnet_kafka:{ t:"Why the advertised listener matters", cap:"The bootstrap address only gets the client to the cluster. The broker then tells the client which address to use for each partition leader, and the client must be able to reach exactly that address.",
  svg:S("cloudnet5", 290, "A Kafka client contacts a bootstrap address, receives metadata containing advertised addresses, then connects to the leader at the advertised address",
    B(20, 110, 130, 56, "box", ["Client", "outside the VPC"]) +
    B(290, 24, 270, 74, "sp", ["Bootstrap broker", "1  client asks for metadata", "2  reply: leader is broker-1:9093"]) +
    B(290, 176, 270, 74, "okf", ["Partition leader", "3  client connects to", "broker-1:9093 (the advertised name)"]) +
    A("cloudnet5", "M150 122 L288 66") + A("cloudnet5", "M288 80 L152 134", "dash") +
    A("cloudnet5", "M150 154 L288 206", "acc") +
    B(610, 100, 140, 74, "pr", ["If broker-1 only", "resolves inside the", "cluster, step 3 fails"]) +
    A("cloudnet5", "M560 206 L640 176", "kac") +
    T(380, 276, "bootstrap works, produce and fetch fail: the classic symptom", "sm", "middle")) },
});
