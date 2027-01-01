/* nettools section diagrams, original drawings */
function ntBar(x, y, w, cls){ return '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + Math.max(w, 2) + '" height="16" rx="3"/>'; }

Object.assign(FIGS, {
nettools_ladder:{ t:"The troubleshooting ladder", cap:"Each rung is one question and one tool. Walk up from the bottom until a rung fails, then stay on that rung; or start in the middle and halve the search.",
  svg:S("nettools1", 370, "Six stacked boxes from link at the bottom to HTTP at the top, each with the question it answers and the tool that answers it",
    B(20, 20, 150, 44, "pr", ["HTTP", "the application"]) + T(190, 46, "Does the request return the right status and body?   curl -v", "sm") +
    B(20, 70, 150, 44, "ka", ["TLS", "certificate, protocol"]) + T(190, 96, "Does the handshake finish and the certificate verify?   openssl s_client", "sm") +
    B(20, 120, 150, 44, "st", ["DNS", "name to address"]) + T(190, 146, "Does the name resolve to the address you expect?   dig", "sm") +
    B(20, 170, 150, 44, "sp", ["Transport", "TCP port"]) + T(190, 196, "Is something listening, and can I connect?   nc -vz, ss, lsof", "sm") +
    B(20, 220, 150, 44, "fill", ["IP and routing", "path"]) + T(190, 246, "Can I reach the host, and where do packets stop?   ping, traceroute, ip route", "sm") +
    B(20, 270, 150, 44, "okf", ["Link", "local network"]) + T(190, 296, "Is the interface up, with an address and a gateway?   ifconfig, ip addr, arp", "sm") +
    T(20, 345, "Bottom-up: start at the link. Top-down: start at curl. Divide and conquer: start at DNS or the port test and move toward the failure.", "sm"))},

nettools_traceroute:{ t:"How traceroute finds each hop", cap:"The sender raises the TTL by one for each probe. The router that sees the TTL reach zero drops the packet and answers with an ICMP time-exceeded message, which reveals its address.",
  svg:S("nettools2", 240, "A host sends probes with TTL 1, 2 and 3 through two routers to a server; each router that sees TTL expire sends an ICMP time exceeded message back",
    B(20, 70, 110, 56, "sp", ["Your machine", "sends probes"]) + B(240, 70, 110, 56, "fill", ["Router 1", "hop 1"]) +
    B(440, 70, 110, 56, "fill", ["Router 2", "hop 2"]) + B(630, 70, 110, 56, "okf", ["Server", "hop 3"]) +
    A("nettools2", "M130 88 L238 88") + T(184, 80, "TTL=1", "sm", "middle") +
    A("nettools2", "M130 98 L438 98", "dash") + T(300, 112, "TTL=2", "sm", "middle") +
    A("nettools2", "M130 108 L628 108", "dash") + T(560, 124, "TTL=3", "sm", "middle") +
    A("nettools2", "M240 150 L132 150", "acc") + T(186, 170, "ICMP time exceeded", "sm", "middle") +
    T(380, 200, "Each reply names the router that sent it, and the time it took is that hop's round trip.", "sm", "middle"))},

nettools_curltime:{ t:"Where curl spends its time", cap:"The four timers in curl -w are cumulative: each one includes everything before it. The numbers are from one real request to example.com; subtract neighbours to get the time of each phase.",
  svg:S("nettools3", 210, "A timeline of five phases of an HTTPS request: DNS lookup, TCP connect, TLS handshake, waiting for the first byte, and download, with the curl timer name under each boundary",
    B(20, 50, 130, 50, "st", ["DNS lookup", "about 10 ms"]) + B(150, 50, 140, 50, "sp", ["TCP connect", "about 7 ms"]) +
    B(290, 50, 150, 50, "ka", ["TLS handshake", "about 12 ms"]) + B(440, 50, 170, 50, "fill", ["Request and wait", "about 11 ms"]) +
    B(610, 50, 130, 50, "okf", ["Download", "under 1 ms"]) +
    T(150, 130, "time_namelookup", "mono", "middle") + T(150, 148, "10 ms", "sm", "middle") +
    T(290, 130, "time_connect", "mono", "middle") + T(290, 148, "17 ms", "sm", "middle") +
    T(440, 130, "time_appconnect", "mono", "middle") + T(440, 148, "30 ms", "sm", "middle") +
    T(610, 130, "time_starttransfer", "mono", "middle") + T(610, 148, "41 ms", "sm", "middle") +
    T(740, 130, "time_total", "mono", "end") + T(740, 148, "41 ms", "sm", "end") +
    T(380, 190, "A long bar that is not the one you expected is the lead: slow DNS, slow network, or slow server.", "sm", "middle"))},

nettools_lab:{ t:"The practice network for the case studies", cap:"Four throwaway containers on three private Docker networks. The middle link has an MTU of 1400; the dashed arrow is the second path the server uses in the asymmetric routing case.",
  svg:S("nettools4", 250, "Four boxes in a row: client, router 1, router 2, server, joined by three networks; the link between the routers has MTU 1400 and a dashed arrow shows a second return path from the server to router 1",
    B(20, 100, 120, 56, "sp", ["client", "10.231.1.10"]) + B(220, 100, 120, 56, "fill", ["router 1", "a and c"]) +
    B(420, 100, 120, 56, "fill", ["router 2", "c and b"]) + B(620, 100, 120, 56, "okf", ["server", "10.231.2.10"]) +
    A("nettools4", "M140 128 L218 128") + A("nettools4", "M340 128 L418 128") + A("nettools4", "M540 128 L618 128") +
    T(180, 118, "net a", "sm", "middle") + T(380, 118, "net c", "sm", "middle") + T(580, 118, "net b", "sm", "middle") +
    T(380, 178, "MTU 1400 on both ends of this link", "sm", "middle") +
    A("nettools4", "M690 98 L690 50 L290 50 L290 98", "dash") + T(490, 42, "second return path (net c)", "sm", "middle"))},

nettools_percentiles:{ t:"The same requests, three views of latency", cap:"Bars show p50, p90 and p99 in milliseconds for 100 requests in each run. Loss leaves the median almost unchanged and makes the p99 about sixteen times the delay-only p99.",
  svg:S("nettools5", 270, "Grouped horizontal bars of p50, p90 and p99 latency for three runs: clean network, 20 ms delay, and 20 ms delay with 2 percent loss; the p99 bar of the lossy run is far longer than the others",
    T(20, 30, "clean network", "b") +
    ntBar(150, 40, 1.8 * 0.36, "sp") + T(162, 53, "p50 1.8", "sm") + ntBar(150, 60, 1.9 * 0.36, "st") + T(162, 73, "p90 1.9", "sm") + ntBar(150, 80, 2.5 * 0.36, "pr") + T(162, 93, "p99 2.5", "sm") +
    T(20, 125, "delay 20 ms", "b") +
    ntBar(150, 135, 75.6 * 0.36, "sp") + T(150 + 75.6 * 0.36 + 8, 148, "p50 75.6", "sm") + ntBar(150, 155, 83.2 * 0.36, "st") + T(150 + 83.2 * 0.36 + 8, 168, "p90 83.2", "sm") + ntBar(150, 175, 86.8 * 0.36, "pr") + T(150 + 86.8 * 0.36 + 8, 188, "p99 86.8", "sm") +
    T(20, 220, "delay and 2% loss", "b") +
    ntBar(150, 205, 77.0 * 0.36, "sp") + T(150 + 77 * 0.36 + 8, 218, "p50 77.0", "sm") + ntBar(150, 225, 113.6 * 0.36, "st") + T(150 + 113.6 * 0.36 + 8, 238, "p90 113.6", "sm") + ntBar(150, 245, 1381.3 * 0.36, "pr") + T(150 + 1381.3 * 0.36 + 8, 258, "p99 1381.3", "sm"))},
});
