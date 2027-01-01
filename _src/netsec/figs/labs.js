Object.assign(FIGS, {
labs_topology:{ t:"The lab network", cap:"Two internal Docker networks joined only by the router container. The proxy, DNS server and client sit on the front subnet; the web servers and database sit on the back subnet. The firewall rules of phase 5 live on the router.",
  svg:S("labs1", 290, "Three containers on subnet 10.77.1.0/24 connect through a router to three containers on subnet 10.77.2.0/24",
    T(20, 24, "labs-front  10.77.1.0/24", "b") + T(740, 24, "labs-back  10.77.2.0/24", "b", "end") +
    B(20, 44, 170, 50, "box", ["client", "10.77.1.10"]) +
    B(20, 114, 170, 50, "sp", ["proxy (TLS, balancer)", "10.77.1.3"]) +
    B(20, 184, 170, 50, "box", ["dns", "10.77.1.4"]) +
    B(295, 99, 170, 80, "st", ["router + firewall", "10.77.1.2 and 10.77.2.2"]) +
    B(570, 44, 170, 50, "pr", ["web1", "10.77.2.20"]) +
    B(570, 114, 170, 50, "pr", ["web2", "10.77.2.21"]) +
    B(570, 184, 170, 50, "box", ["db", "10.77.2.30"]) +
    A("labs1", "M190 69 L293 125") + A("labs1", "M190 139 L293 139") + A("labs1", "M190 209 L293 153") +
    A("labs1", "M467 125 L568 69") + A("labs1", "M467 139 L568 139") + A("labs1", "M467 153 L568 209") +
    T(380, 226, "no route to the Internet (--internal)", "sm", "middle") +
    T(380, 262, "iptables FORWARD: default drop, explicit allows", "sm", "middle"))
},
});
