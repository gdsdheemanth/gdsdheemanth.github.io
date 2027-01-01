Object.assign(FIGS, {
netinfra_l4l7:{ t:"Layer 4 versus layer 7 load balancing", cap:"The layer 4 balancer chooses a backend from the addresses and ports of the connection. The layer 7 balancer reads the HTTP request, so it can send different paths to different pools.",
  svg:S("netinfra1", 290, "A layer 4 balancer forwards connections to two backends; a layer 7 proxy routes web and api paths to two pools",
    T(20, 22, "Layer 4: decides from the connection", "b") +
    B(20, 42, 110, 50, "box", ["Client"]) +
    B(240, 36, 220, 62, "sp", ["L4 balancer", "sees IP addresses and ports"]) +
    B(570, 30, 170, 34, "st", ["backend 1"]) + B(570, 76, 170, 34, "st", ["backend 2"]) +
    A("netinfra1", "M130 67 L238 67") + A("netinfra1", "M460 55 L568 47") + A("netinfra1", "M460 80 L568 93") +
    T(350, 118, "TLS passes through; any TCP or UDP protocol", "sm", "middle") +
    T(20, 162, "Layer 7: decides from the request", "b") +
    B(20, 182, 110, 50, "box", ["Client"]) +
    B(240, 176, 220, 62, "pr", ["L7 balancer / proxy", "reads host, path, cookies"]) +
    B(570, 170, 170, 34, "okf", ["web pool"]) + B(570, 216, 170, 34, "okf", ["api pool"]) +
    A("netinfra1", "M130 207 L238 207") + A("netinfra1", "M460 195 L568 187") + A("netinfra1", "M460 220 L568 233") +
    T(520, 182, "/", "sm", "middle") + T(520, 248, "/api/", "sm", "middle") +
    T(350, 268, "terminates TLS, can retry, rewrite headers and rate-limit", "sm", "middle")) },

netinfra_cdn:{ t:"A CDN with an origin shield", cap:"A hit is answered at the nearest edge. A miss goes to the shield, and only a miss at the shield reaches your origin, so the origin sees one request per object instead of one per edge.",
  svg:S("netinfra2", 250, "Users reach an edge cache; edge misses go to an origin shield and then to the origin",
    B(20, 70, 110, 56, "box", ["Users", "Bengaluru"]) +
    B(200, 70, 140, 56, "sp", ["Edge cache", "HIT: answer here"]) +
    B(410, 70, 140, 56, "st", ["Origin shield", "one tier up"]) +
    B(620, 70, 120, 56, "okf", ["Origin", "your servers"]) +
    A("netinfra2", "M130 98 L198 98") + A("netinfra2", "M340 98 L408 98", "dash") + A("netinfra2", "M550 98 L618 98", "dash") +
    T(374, 62, "miss", "sm", "middle") + T(584, 62, "miss", "sm", "middle") +
    B(200, 166, 140, 50, "sp", ["Edge cache", "Frankfurt"]) +
    A("netinfra2", "M340 184 L430 128", "dash") +
    T(20, 190, "Other edges ask the same shield.", "sm") + T(20, 206, "Solid line: the request. Dashed: only on a miss.", "sm") +
    T(480, 190, "Purge calls remove copies from all tiers.", "sm")) },

netinfra_mesh:{ t:"A service mesh with sidecar proxies", cap:"Each application talks to its local proxy. The proxies encrypt the traffic with mutual TLS, and a control plane hands them routes, policy and certificates.",
  svg:S("netinfra3", 290, "Two pods each with an application and a sidecar proxy, connected by mutual TLS, configured by a control plane",
    B(280, 16, 200, 52, "pr", ["Control plane", "config and certificates"]) +
    '<rect class="fill" x="30" y="130" width="250" height="120" rx="10"/>' +
    '<rect class="fill" x="480" y="130" width="250" height="120" rx="10"/>' +
    T(155, 150, "Pod: orders", "b", "middle") + T(605, 150, "Pod: payments", "b", "middle") +
    B(45, 165, 100, 64, "box", ["app"]) + B(165, 165, 100, 64, "sp", ["sidecar", "proxy"]) +
    B(495, 165, 100, 64, "sp", ["sidecar", "proxy"]) + B(615, 165, 100, 64, "box", ["app"]) +
    A("netinfra3", "M145 197 L163 197") + A("netinfra3", "M265 197 L493 197", "acc") + A("netinfra3", "M595 197 L613 197") +
    T(380, 186, "mutual TLS", "sm", "middle") + T(380, 214, "both sides show certificates", "sm", "middle") +
    A("netinfra3", "M320 68 L230 163", "dash") + A("netinfra3", "M440 68 L530 163", "dash") +
    T(380, 276, "Dashed: the control plane pushes routes, policy and certificates.", "sm", "middle")) },

netinfra_vxlan:{ t:"VXLAN: a frame inside a UDP packet", cap:"The inner Ethernet frame is wrapped in VXLAN, UDP and IP headers. The wrapping costs 50 bytes, so the overlay MTU is 1450 on a 1500-byte underlay.",
  svg:S("netinfra4", 270, "Nested headers of a VXLAN packet: outer IP, UDP, VXLAN, inner Ethernet, inner IP and payload",
    T(20, 24, "On the wire between the two hosts (the underlay)", "b") +
    B(20, 44, 110, 56, "fill", ["Outer IP", "20 bytes"]) +
    B(130, 44, 90, 56, "fill", ["UDP", "8 bytes"]) +
    B(220, 44, 110, 56, "fill", ["VXLAN", "8 bytes, VNI 42"]) +
    B(330, 44, 130, 56, "fill", ["Inner Ethernet", "14 bytes"]) +
    B(460, 44, 280, 56, "sp", ["Inner IP packet: 1450 bytes at most", "your container traffic"]) +
    '<path class="ln" d="M20 116 L330 116"/>' + '<path class="ln" d="M460 116 L740 116"/>' +
    T(175, 134, "50 bytes of overhead", "sm", "middle") + T(600, 134, "what the container sees", "sm", "middle") +
    T(20, 176, "Host A", "b") + T(20, 194, "vxlan42 10.99.0.1", "mono") + T(20, 212, "eth0 172.22.0.3", "mono") +
    T(330, 176, "UDP port 4789", "b") + T(330, 194, "the underlay only routes on outer IP and UDP", "sm") +
    T(600, 176, "Host B", "b") + T(600, 194, "vxlan42 10.99.0.2", "mono") + T(600, 212, "eth0 172.22.0.2", "mono") +
    A("netinfra4", "M160 200 L320 200") + A("netinfra4", "M580 200 L440 200") +
    T(380, 250, "Measured: vxlan MTU 1450, GRE MTU 1476, on a 1500-byte eth0", "sm", "middle")) },

netinfra_failure:{ t:"Failure domains in a reliable design", cap:"Each layer has two copies in different failure domains. Losing one zone, one load balancer or one server leaves a working path.",
  svg:S("netinfra5", 330, "Two availability zones, each with a load balancer and two servers, sharing a replicated database and a DNS or anycast front",
    B(250, 14, 260, 44, "pr", ["Anycast or DNS front", "health-checked"]) +
    '<rect class="fill" x="30" y="90" width="330" height="170" rx="10"/>' +
    '<rect class="fill" x="400" y="90" width="330" height="170" rx="10"/>' +
    T(195, 110, "Zone A (own power and network)", "b", "middle") + T(565, 110, "Zone B (own power and network)", "b", "middle") +
    B(120, 122, 150, 36, "sp", ["Load balancer A"]) + B(490, 122, 150, 36, "sp", ["Load balancer B"]) +
    B(50, 184, 140, 34, "st", ["app server 1"]) + B(200, 184, 140, 34, "st", ["app server 2"]) +
    B(420, 184, 140, 34, "st", ["app server 3"]) + B(570, 184, 140, 34, "st", ["app server 4"]) +
    B(50, 226, 140, 26, "okf", ["database primary"]) + B(420, 226, 140, 26, "okf", ["database replica"]) +
    A("netinfra5", "M330 60 L195 120") + A("netinfra5", "M430 60 L565 120") +
    A("netinfra5", "M195 160 L120 182") + A("netinfra5", "M195 160 L270 182") +
    A("netinfra5", "M565 160 L490 182") + A("netinfra5", "M565 160 L640 182") +
    A("netinfra5", "M190 239 L418 239", "dash") +
    T(300, 230, "replication", "sm", "middle") +
    T(380, 296, "Size each zone so the survivor carries the full load (N+1 across zones).", "sm", "middle") +
    T(380, 314, "Not shown: second carrier, second firewall pair, a tested failover runbook.", "sm", "middle")) },
});
