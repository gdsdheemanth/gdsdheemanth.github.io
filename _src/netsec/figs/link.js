/* link section diagrams, original drawings */
function lkLine(d, cls){ return '<path class="' + (cls || "ln") + '" d="' + d + '"/>'; }

Object.assign(FIGS, {
link_frame:{ t:"An Ethernet II frame", cap:"Fourteen bytes of header, the payload and a four-byte checksum. A VLAN tag, when present, is inserted between the source address and the type field.",
  svg:S("link1", 230, "Boxes in a row showing destination MAC, source MAC, EtherType, payload and FCS fields of an Ethernet frame, with an optional 802.1Q tag above",
    B(20, 90, 130, 56, "sp", ["Destination MAC", "6 bytes"]) + B(150, 90, 130, 56, "st", ["Source MAC", "6 bytes"]) +
    B(280, 90, 90, 56, "ka", ["EtherType", "2 bytes"]) + B(370, 90, 230, 56, "fill", ["Payload (IP packet)", "46 to 1500 bytes"]) +
    B(600, 90, 140, 56, "pr", ["FCS (CRC-32)", "4 bytes"]) +
    B(200, 18, 140, 40, "okf", ["802.1Q tag", "4 bytes, optional"]) + A("link1", "M270 60 L270 88") +
    T(85, 176, "who receives it", "sm", "middle") + T(215, 176, "who sent it", "sm", "middle") + T(325, 176, "IPv4, ARP, IPv6, VLAN", "sm", "middle") +
    T(485, 176, "the packet from the layer above", "sm", "middle") + T(670, 176, "detects damage", "sm", "middle") +
    T(380, 212, "Smallest frame 64 bytes, largest 1518 bytes (1522 with a tag)", "sm", "middle")) },

link_switch:{ t:"A switch learns, then forwards", cap:"Host A sends to B. The switch learns A on port 1, does not know B yet, so it floods. B's reply teaches it port 2, and later frames go straight there.",
  svg:S("link2", 300, "Three hosts connected to ports 1, 2 and 3 of a switch, with a MAC table listing A on port 1 and B on port 2",
    B(20, 20, 120, 50, "sp", ["Host A", "MAC aa"]) + B(320, 20, 120, 50, "sp", ["Host B", "MAC bb"]) + B(170, 230, 120, 50, "sp", ["Host C", "MAC cc"]) +
    B(150, 110, 160, 70, "ka", ["Switch", "ports 1, 2, 3"]) +
    lkLine("M80 70 L80 140 L150 140") + lkLine("M380 70 L380 140 L310 140") + lkLine("M230 180 L230 230") +
    T(110, 128, "port 1", "sm") + T(316, 128, "port 2", "sm") + T(238, 206, "port 3", "sm") +
    A("link2", "M60 72 L60 110 L60 120", "acc") + T(20, 100, "1: A to B", "sm") +
    A("link2", "M360 104 L360 72", "dash") + T(366, 96, "2: flood", "sm") +
    B(500, 40, 240, 150, "fill", ["MAC table", "after A to B:  aa, port 1", "after B to A:  bb, port 2", "ages out after 300 s"]) +
    T(620, 220, "known unicast: one port", "sm", "middle") + T(620, 240, "unknown or broadcast: flood", "sm", "middle")) },

link_vlan:{ t:"Two VLANs over one trunk", cap:"Each switch has access ports in VLAN 10 and VLAN 20. The trunk between them carries both, each frame tagged with its VLAN ID.",
  svg:S("link3", 280, "Two switches joined by a trunk link, each with one host in VLAN 10 and one in VLAN 20",
    B(30, 30, 100, 44, "sp", ["Host 1", "VLAN 10"]) + B(30, 190, 100, 44, "st", ["Host 2", "VLAN 20"]) +
    B(630, 30, 100, 44, "sp", ["Host 3", "VLAN 10"]) + B(630, 190, 100, 44, "st", ["Host 4", "VLAN 20"]) +
    B(200, 100, 130, 80, "ka", ["Switch 1", "access + trunk"]) + B(430, 100, 130, 80, "ka", ["Switch 2", "access + trunk"]) +
    lkLine("M130 52 L200 125", "ln") + lkLine("M130 212 L200 155", "ln") + lkLine("M630 52 L560 125", "ln") + lkLine("M630 212 L560 155", "ln") +
    lkLine("M330 140 L430 140", "acc") + T(380, 128, "trunk", "b", "middle") + T(380, 162, "tags 10 and 20", "sm", "middle") +
    T(380, 40, "untagged on access ports", "sm", "middle") + T(380, 60, "tagged on the trunk", "sm", "middle") +
    T(380, 262, "VLAN 10 and VLAN 20 cannot talk without a router", "sm", "middle")) },

link_stp:{ t:"Spanning tree blocks one link of a loop", cap:"Three switches wired in a triangle form a loop. They elect the lowest bridge ID as root, and one port on the far link is blocked so frames cannot circle.",
  svg:S("link4", 290, "Three switches in a triangle; the top one is the root bridge and the link between the two lower switches has one blocked port",
    B(300, 20, 160, 56, "okf", ["Switch A (root)", "priority 4096"]) +
    B(80, 190, 160, 56, "sp", ["Switch B", "priority 32768"]) + B(520, 190, 160, 56, "sp", ["Switch C", "priority 32768"]) +
    lkLine("M330 76 L190 190", "acc") + lkLine("M430 76 L570 190", "acc") + lkLine("M240 218 L388 218", "ln") + lkLine("M388 218 L520 218", "dash") +
    T(230, 124, "forwarding", "sm", "middle") + T(530, 124, "forwarding", "sm", "middle") +
    T(314, 206, "forwarding", "sm", "middle") + T(452, 206, "blocked", "tR", "middle") + T(388, 262, "one end of this link blocks user frames", "sm", "middle")) },

link_leafspine:{ t:"A leaf-spine fabric", cap:"Every leaf connects to every spine, so any two racks are two hops apart and there is one equal-cost path per spine. ECMP spreads flows over all of them.",
  svg:S("link5", 320, "Two spine switches on top, four leaf switches below, each leaf connected to both spines, with servers under each leaf",
    B(180, 20, 160, 44, "ka", ["Spine 1"]) + B(420, 20, 160, 44, "ka", ["Spine 2"]) +
    B(30, 150, 140, 44, "sp", ["Leaf 1 (ToR)"]) + B(220, 150, 140, 44, "sp", ["Leaf 2 (ToR)"]) + B(410, 150, 140, 44, "sp", ["Leaf 3 (ToR)"]) + B(600, 150, 140, 44, "sp", ["Leaf 4 (ToR)"]) +
    lkLine("M260 64 L100 150") + lkLine("M260 64 L290 150") + lkLine("M260 64 L480 150") + lkLine("M260 64 L670 150") +
    lkLine("M500 64 L100 150") + lkLine("M500 64 L290 150") + lkLine("M500 64 L480 150") + lkLine("M500 64 L670 150") +
    B(30, 250, 140, 40, "fill", ["Rack 1 servers"]) + B(220, 250, 140, 40, "fill", ["Rack 2 servers"]) + B(410, 250, 140, 40, "fill", ["Rack 3 servers"]) + B(600, 250, 140, 40, "fill", ["Rack 4 servers"]) +
    lkLine("M100 194 L100 250") + lkLine("M290 194 L290 250") + lkLine("M480 194 L480 250") + lkLine("M670 194 L670 250") +
    T(380, 310, "routed links, no spanning tree, leaf to leaf is always leaf, spine, leaf", "sm", "middle")) },
});
