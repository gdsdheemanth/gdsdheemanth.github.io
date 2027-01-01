function niLine(d, cls){ return '<path class="' + (cls || "ln") + '" d="' + d + '"/>'; }

Object.assign(FIGS, {
netintro_layers:{ t:"The OSI model next to the TCP/IP model", cap:"OSI has seven layers and TCP/IP has four. Both describe the same job: the top layers serve programs, the middle layers move data between hosts, the bottom layers move bits over one link.",
  svg:S("netintro1", 345, "Seven OSI layers on the left mapped to four TCP/IP layers in the middle, with example protocols on the right",
    T(140, 22, "OSI model (teaching)", "b", "middle") + T(390, 22, "TCP/IP model (what runs)", "b", "middle") + T(630, 22, "Examples", "b", "middle") +
    B(40, 34, 200, 36, "fill", ["7  Application"]) + B(40, 76, 200, 36, "fill", ["6  Presentation"]) + B(40, 118, 200, 36, "fill", ["5  Session"]) +
    B(40, 160, 200, 36, "st", ["4  Transport"]) + B(40, 202, 200, 36, "ka", ["3  Network"]) +
    B(40, 244, 200, 36, "pr", ["2  Data link"]) + B(40, 286, 200, 36, "pr", ["1  Physical"]) +
    B(290, 34, 200, 120, "sp", ["Application", "HTTP, DNS, TLS, SSH"]) +
    B(290, 160, 200, 36, "st", ["Transport"]) + B(290, 202, 200, 36, "ka", ["Internet"]) +
    B(290, 244, 200, 78, "pr", ["Link", "Ethernet, Wi-Fi"]) +
    T(540, 102, "HTTP, DNS, TLS, SSH, SMTP", "sm") + T(540, 182, "TCP, UDP, QUIC", "sm") + T(540, 224, "IP, ICMP", "sm") + T(540, 268, "Ethernet, Wi-Fi, ARP", "sm") + T(540, 304, "cables, radio, light", "sm")) },

netintro_encap:{ t:"One HTTP request, wrapped layer by layer", cap:"Each layer adds its own header in front of what it receives from the layer above. The receiver strips the headers in the opposite order. The byte counts match the Python example in this topic.",
  svg:S("netintro2", 215, "An Ethernet frame containing an IP header, a TCP header and an HTTP request, with brackets naming the segment, packet and frame",
    T(80, 24, "layer 2", "sm", "middle") + T(184, 24, "layer 3", "sm", "middle") + T(293, 24, "layer 4", "sm", "middle") + T(492, 24, "layer 7", "sm", "middle") + T(683, 24, "layer 2", "sm", "middle") +
    B(30, 32, 100, 70, "pr", ["Eth header", "14 bytes"]) + B(134, 32, 100, 70, "ka", ["IP header", "20 bytes"]) + B(238, 32, 110, 70, "st", ["TCP header", "20 bytes"]) +
    B(352, 32, 280, 70, "sp", ["HTTP request", "GET / HTTP/1.1 ..."]) + B(636, 32, 94, 70, "pr", ["Trailer", "FCS, 4 bytes"]) +
    niLine("M238 116 L238 122 L632 122 L632 116") + T(435, 140, "TCP segment (57 bytes)", "sm", "middle") +
    niLine("M134 150 L134 156 L632 156 L632 150") + T(383, 174, "IP packet (77 bytes)", "sm", "middle") +
    niLine("M30 184 L30 190 L730 190 L730 184") + T(380, 207, "Ethernet frame (91 bytes, plus the 4-byte FCS on the wire)", "sm", "middle")) },

netintro_internet:{ t:"How the Internet is organised", cap:"The Internet is thousands of independent networks (autonomous systems). Smaller networks pay larger ones for transit (solid lines). Networks that swap traffic directly peer with each other, often at an Internet exchange point (dashed lines). The AS numbers are reserved for documentation.",
  svg:S("netintro3", 330, "Large transit networks at the top, regional ISP, exchange point and cloud provider in the middle, home and server at the bottom",
    B(110, 24, 150, 44, "sp", ["Large transit AS", "global backbone"]) + B(305, 24, 150, 44, "sp", ["Large transit AS", "global backbone"]) + B(500, 24, 150, 44, "sp", ["Large transit AS", "global backbone"]) +
    niLine("M260 46 L305 46", "dash") + niLine("M455 46 L500 46", "dash") + T(283, 40, "peer", "sm", "middle") + T(478, 40, "peer", "sm", "middle") +
    B(30, 140, 190, 50, "ka", ["Regional ISP", "AS 64496"]) + B(285, 140, 190, 50, "st", ["Internet exchange point", "shared switch fabric"]) + B(540, 140, 190, 50, "pr", ["Cloud provider", "AS 64497"]) +
    niLine("M125 140 L185 68") + T(108, 108, "transit", "sm", "middle") + niLine("M635 140 L575 68") + T(652, 108, "transit", "sm", "middle") +
    niLine("M220 165 L285 165", "dash") + niLine("M475 165 L540 165", "dash") + T(252, 158, "peer", "sm", "middle") + T(508, 158, "peer", "sm", "middle") +
    B(30, 250, 190, 50, "box", ["Home or office LAN", "your laptop"]) + B(540, 250, 190, 50, "box", ["Web server", "in a data centre"]) +
    niLine("M125 250 L125 190") + niLine("M635 250 L635 190") +
    T(380, 290, "A request from the laptop crosses the ISP, the exchange and the cloud network.", "sm", "middle")) },

netintro_lab:{ t:"A routed sandbox with Docker", cap:"Two Docker networks joined by a router container. The client reaches the server only after it learns a route that points at the router. The Python and shell commands in the last topic build exactly this.",
  svg:S("netintro4", 220, "A client on network A, a router container on both networks, and a server on network B",
    B(20, 60, 160, 70, "sp", ["client", "172.30.0.20"]) + B(280, 60, 200, 70, "ka", ["router", "172.30.0.30 / 172.31.0.30"]) + B(580, 60, 160, 70, "okf", ["server", "172.31.0.10:8443"]) +
    A("netintro4", "M180 95 L280 95", "acc") + A("netintro4", "M480 95 L580 95", "acc") +
    niLine("M10 165 L380 165", "dash") + T(20, 184, "network A: 172.30.0.0/24", "sm") + niLine("M380 165 L750 165", "dash") + T(750, 184, "network B: 172.31.0.0/24", "sm", "end") +
    T(230, 50, "route via router", "mono", "middle") + T(530, 50, "forwarded", "mono", "middle") +
    niLine("M100 130 L100 165") + niLine("M380 130 L380 165") + niLine("M660 130 L660 165") + T(380, 210, "ip_forward=1 inside the router", "sm", "middle")) },
});
