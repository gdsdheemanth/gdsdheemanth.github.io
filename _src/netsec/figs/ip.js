Object.assign(FIGS, {
ip_subnet:{ t:"A prefix splits an address into network and host", cap:"192.168.10.77/26 has 26 network bits and 6 host bits. The six host bits give blocks of 64 addresses inside the /24, and 77 falls into the block that starts at 64.",
  svg:S("ip1", 230, "A 32-bit address split into a 26-bit network part and a 6-bit host part, and the four /26 blocks of a /24 with the second block highlighted",
    T(380, 22, "192.168.10.77/26 as 32 bits", "b", "middle") +
    B(40, 34, 590, 50, "sp", ["Network part: 26 bits", "192.168.10 plus the first 2 bits of the last octet"]) +
    B(640, 34, 80, 50, "pr", ["Host part", "6 bits"]) +
    A("ip1", "M680 86 L680 124", "ln") +
    T(380, 116, "the last octet picks one of four blocks of 64 addresses", "sm", "middle") +
    B(40, 136, 160, 56, "box", ["192.168.10.0/26", "hosts .1 to .62"]) +
    B(210, 136, 160, 56, "okf", ["192.168.10.64/26", "hosts .65 to .126"]) +
    B(380, 136, 160, 56, "box", ["192.168.10.128/26", "hosts .129 to .190"]) +
    B(550, 136, 170, 56, "box", ["192.168.10.192/26", "hosts .193 to .254"]) +
    T(290, 212, "77 lies in this block: network .64, broadcast .127", "sm", "middle")) },

ip_nat:{ t:"PAT: many inside hosts behind one public address", cap:"The router rewrites the source address and port of outgoing packets and remembers the pair in its table. Replies match the table and are rewritten back, so the server only ever sees the router's public address.",
  svg:S("ip2", 250, "A laptop sends a packet through a NAT router to a server; the router rewrites the source address and port and stores the mapping in a translation table",
    B(30, 50, 170, 60, "box", ["Laptop", "192.168.1.5:51000"]) +
    B(300, 36, 180, 88, "ka", ["NAT router", "inside 192.168.1.1", "outside 198.51.100.7"]) +
    B(580, 50, 160, 60, "st", ["Server", "203.0.113.10:443"]) +
    A("ip2", "M200 72 L300 72") + A("ip2", "M300 90 L200 90") +
    A("ip2", "M480 72 L580 72") + A("ip2", "M580 90 L480 90") +
    T(115, 140, "sends from 192.168.1.5:51000", "sm", "middle") +
    T(660, 140, "sees 198.51.100.7:40001", "sm", "middle") +
    A("ip2", "M390 126 L390 168", "dash") +
    B(190, 170, 400, 56, "fill", ["Translation table", "192.168.1.5:51000 <-> 198.51.100.7:40001"])) },

ip_lab:{ t:"The two-network lab used in this section", cap:"A client, a router and a server in two Docker networks. Both ends point their default route at the router, which forwards between the networks. Every command in the routing topics ran on this layout.",
  svg:S("ip3", 210, "A client in network 10.77.1.0/24 and a server in 10.77.2.0/24, connected by a router container with an address in each network",
    B(30, 50, 150, 60, "box", ["ip-cli", "10.77.1.2"]) +
    B(300, 40, 160, 80, "ka", ["ip-rtr", "10.77.1.3 | 10.77.2.3", "ip_forward = 1"]) +
    B(580, 50, 150, 60, "st", ["ip-srv", "10.77.2.2"]) +
    A("ip3", "M180 72 L300 72") + A("ip3", "M300 90 L180 90") +
    A("ip3", "M460 72 L580 72") + A("ip3", "M580 90 L460 90") +
    T(240, 140, "10.77.1.0/24", "sm", "middle") + T(520, 140, "10.77.2.0/24", "sm", "middle") +
    T(105, 172, "default via 10.77.1.3", "mono", "middle") + T(655, 172, "default via 10.77.2.3", "mono", "middle") +
    T(380, 172, "connected routes on both sides", "sm", "middle")) },

ip_header:{ t:"The IPv4 header (20 bytes, no options)", cap:"Each row is 32 bits. Routers read the destination address, subtract one from the TTL and recompute the checksum. The protocol field tells the receiver what the payload is.",
  svg:S("ip4", 330, "The fields of an IPv4 header in five rows of 32 bits: version, header length, DSCP and ECN, total length, identification, flags, fragment offset, TTL, protocol, header checksum, source address and destination address",
    T(60, 16, "bit 0", "sm", "start") + T(700, 16, "bit 31", "sm", "end") +
    B(60, 24, 80, 44, "box", ["Version", "4 bits"]) + B(140, 24, 80, 44, "box", ["IHL", "4 bits"]) + B(220, 24, 160, 44, "box", ["DSCP and ECN", "8 bits"]) + B(380, 24, 320, 44, "box", ["Total length", "16 bits"]) +
    B(60, 72, 320, 44, "box", ["Identification", "16 bits"]) + B(380, 72, 70, 44, "box", ["Flags", "3 bits"]) + B(450, 72, 250, 44, "box", ["Fragment offset", "13 bits"]) +
    B(60, 120, 160, 44, "ka", ["TTL", "8 bits"]) + B(220, 120, 160, 44, "ka", ["Protocol", "8 bits"]) + B(380, 120, 320, 44, "box", ["Header checksum", "16 bits"]) +
    B(60, 168, 640, 44, "sp", ["Source address", "32 bits"]) +
    B(60, 216, 640, 44, "sp", ["Destination address", "32 bits"]) +
    B(60, 264, 640, 40, "fill", ["Options (only if IHL is above 5), then the payload", "TCP, UDP or ICMP data"])) },

ip_bgp:{ t:"BGP: announcements carry an AS path", cap:"The prefix travels from its origin, and each AS prepends its own number. A more specific announcement from the wrong AS wins by longest-prefix match, which is why hijacks work and why origin validation (RPKI) matters.",
  svg:S("ip5", 270, "Three autonomous systems in a row passing a route announcement with a growing AS path, and a fourth AS announcing a more specific prefix that wins",
    B(30, 40, 170, 64, "st", ["AS64500 (origin)", "owns 198.51.100.0/23"]) +
    B(295, 40, 170, 64, "box", ["AS64510", "transit provider"]) +
    B(560, 40, 170, 64, "ka", ["AS64520 (you)", "picks one route"]) +
    A("ip5", "M200 72 L295 72", "stc") + A("ip5", "M465 72 L560 72", "stc") +
    T(248, 62, "path: 64500", "sm", "middle") + T(512, 62, "path: 64510 64500", "sm", "middle") +
    B(295, 170, 170, 64, "pr", ["AS64666 (wrong)", "announces /24 inside it"]) +
    A("ip5", "M465 202 L645 202 L645 106", "dash") +
    T(560, 190, "198.51.100.0/24 is longer", "sm", "middle") +
    T(380, 140, "/23 via AS path 64510 64500", "sm", "middle") +
    T(380, 258, "Longest prefix wins, so the /24 attracts the traffic unless it is rejected", "sm", "middle")) },
});
