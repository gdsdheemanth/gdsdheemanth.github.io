Object.assign(FIGS, {
appnet_dnswalk:{ t:"The DNS resolution walk", cap:"Your program asks a recursive resolver once. The resolver does the legwork: root, then the .com servers, then the servers that own example.com, and caches every answer for its TTL.",
  svg:S("appnet1", 290, "A stub resolver asks a recursive resolver, which queries the root, the com servers and the example.com authoritative server in turn",
    B(20, 110, 120, 64, "sp", ["Your program", "stub resolver"]) +
    B(210, 110, 130, 64, "st", ["Recursive", "resolver + cache"]) +
    B(430, 20, 130, 46, "fill", ["Root servers"]) + B(430, 122, 130, 46, "fill", [".com servers"]) + B(430, 224, 130, 46, "okf", ["example.com", "authoritative"]) +
    A("appnet1", "M140 142 L208 142") + T(174, 104, "1 and 8", "sm", "middle") +
    A("appnet1", "M340 124 L428 48") + A("appnet1", "M340 142 L428 145") + A("appnet1", "M340 160 L428 240") +
    T(580, 40, "2 who runs .com?", "sm") + T(580, 55, "answer: referral (NS)", "sm") +
    T(580, 142, "4 who runs example.com?", "sm") + T(580, 157, "answer: referral (NS)", "sm") +
    T(580, 244, "6 A record for example.com?", "sm") + T(580, 259, "answer: 7 the address", "sm") +
    T(20, 220, "3, 5 and 7 are the replies. Step 8 returns the address to your program.", "sm") +
    T(20, 240, "Every reply is cached for its TTL, so later lookups skip steps.", "sm")) },

appnet_h123:{ t:"HTTP/1.1, HTTP/2 and HTTP/3 on the wire", cap:"HTTP/1.1 needs several connections to fetch several files at once. HTTP/2 multiplexes streams on one TCP connection, but one lost packet stalls them all. HTTP/3 runs streams over QUIC, so a loss only stalls its own stream.",
  svg:S("appnet2", 330, "Three rows comparing how requests share connections in HTTP/1.1, HTTP/2 and HTTP/3",
    T(20, 22, "HTTP/1.1: many TCP connections, one request at a time on each", "b") +
    B(20, 34, 90, 28, "fill", ["conn 1: a.css"]) + B(114, 34, 90, 28, "fill", ["conn 1: b.js"]) +
    B(20, 66, 90, 28, "fill", ["conn 2: c.png"]) + B(114, 66, 90, 28, "fill", ["conn 2: d.png"]) +
    T(230, 54, "browsers open about six per host", "sm") +
    T(20, 126, "HTTP/2: one TCP connection, frames of many streams interleaved", "b") +
    B(20, 138, 60, 28, "sp", ["s1"]) + B(84, 138, 60, 28, "st", ["s3"]) + B(148, 138, 60, 28, "sp", ["s1"]) + B(212, 138, 60, 28, "ka", ["s5"]) + B(276, 138, 60, 28, "st", ["s3"]) +
    T(360, 157, "a lost TCP segment holds back every stream behind it", "sm") +
    T(20, 220, "HTTP/3: one QUIC connection over UDP, each stream recovers alone", "b") +
    B(20, 232, 120, 28, "sp", ["stream 0"]) + B(20, 264, 120, 28, "st", ["stream 4"]) + B(20, 296, 120, 28, "ka", ["stream 8"]) +
    A("appnet2", "M140 246 L330 246") + A("appnet2", "M140 278 L330 278 ", "dash") + A("appnet2", "M140 310 L330 310") +
    T(350, 282, "loss here delays only this stream", "sm")) },

appnet_proxy:{ t:"Headers added along a proxy chain", cap:"Each hop sees only the address of the hop before it. X-Forwarded-For and Via carry the earlier story, but only the entries written by proxies you trust can be believed.",
  svg:S("appnet3", 250, "Client, CDN, load balancer and app server with the forwarding headers each hop adds",
    B(20, 40, 120, 56, "sp", ["Client", "203.0.113.9"]) + B(210, 40, 120, 56, "st", ["CDN edge", "198.51.100.4"]) +
    B(400, 40, 120, 56, "ka", ["Load balancer", "10.0.1.5"]) + B(590, 40, 140, 56, "okf", ["App server", "10.0.2.7"]) +
    A("appnet3", "M140 68 L208 68") + A("appnet3", "M330 68 L398 68") + A("appnet3", "M520 68 L588 68") +
    T(20, 140, "CDN adds:  X-Forwarded-For: 203.0.113.9", "mono") +
    T(20, 162, "LB adds:   X-Forwarded-For: 203.0.113.9, 198.51.100.4     Via: 1.1 cdn", "mono") +
    T(20, 184, "App sees: peer address 10.0.1.5 (the LB), so it must read the header", "mono") +
    T(20, 216, "Rule: trust an X-Forwarded-For entry only if it was appended by a proxy you run.", "sm")) },

appnet_mail:{ t:"How an email travels, and where SPF, DKIM and DMARC act", cap:"The sender submits the message, the sending server finds the recipient's MX in DNS and delivers by SMTP. The receiving server checks SPF and DKIM against DNS records and applies the DMARC policy.",
  svg:S("appnet4", 270, "Mail client to submission server to sending MTA, DNS MX lookup, receiving MTA checks, mailbox and IMAP reader",
    B(20, 30, 110, 56, "sp", ["Mail client", "Asha"]) + B(170, 30, 120, 56, "st", ["Submission", "port 587"]) +
    B(330, 30, 120, 56, "st", ["Sending MTA", "looks up MX"]) + B(490, 30, 120, 56, "ka", ["Receiving MTA", "port 25"]) +
    B(650, 30, 90, 56, "okf", ["Mailbox"]) +
    A("appnet4", "M130 58 L168 58") + A("appnet4", "M290 58 L328 58") + A("appnet4", "M450 58 L488 58") + A("appnet4", "M610 58 L648 58") +
    T(150, 106, "SMTP + login", "sm", "middle") + T(470, 106, "SMTP", "sm", "middle") +
    B(330, 140, 120, 44, "fill", ["DNS", "MX, TXT"]) + A("appnet4", "M390 86 L390 138", "dash") + A("appnet4", "M540 86 L454 162", "dash") +
    T(560, 150, "SPF: is this IP allowed?", "sm") + T(560, 168, "DKIM: does the signature verify?", "sm") + T(560, 186, "DMARC: do they align with From?", "sm") +
    B(650, 150, 90, 44, "pr", ["Ben reads", "via IMAP"]) + A("appnet4", "M695 88 L695 148") +
    T(20, 236, "Envelope addresses drive delivery. The From header is what people see. DMARC ties the two together.", "sm")) },
});
