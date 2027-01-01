This section is for the moment when something on the network does not work and you have to find out why. It assumes the earlier sections: you know what an IP address, a port, DNS, TCP and TLS are, and roughly how a request travels from a client to a service (Cloud, container and data-platform networking finished that story). Nothing here needs a lab of real routers. Every example was run on a Mac, in a few throwaway Docker containers, or on the small Linux virtual machine that Docker Desktop-style tools run behind the scenes; where a tool could not be run, the text says so and shows only the command.

**What you will be able to do afterwards**

- Apply a fixed method to any network complaint: name the symptom, pick a layer, test one thing at a time, and write down what each test proved.
- Read `ping`, `traceroute` and `mtr` output without over-reading it, and explain why a lossy middle hop is often not a problem.
- Test DNS, TCP, TLS and HTTP by hand with `dig`, `nc`, `openssl s_client` and `curl`, and split a slow request into its phases.
- Find what is listening on a port and which connections are open, using `ss`, `netstat`, `lsof` and `nc`, and recognise a leaked connection from its state.
- Capture packets with `tcpdump` and BPF filters, read them in Wireshark or `tshark`, and decrypt your own TLS traffic with a key log.
- Measure bandwidth and latency honestly (percentiles, not averages), choose what to monitor and alert on, and diagnose five classic faults: an MTU black hole, a DNS timeout, asymmetric routing, NAT table exhaustion and a TCP reset.

**The big picture.** A network fault is a claim that two things cannot talk, and the claim is almost always too vague to act on. Troubleshooting is the craft of turning it into a specific, testable statement, such as "the client gets a SYN-ACK but the server never sees the final ACK". Every layer you met earlier has a cheap test: the link has an address, IP has a route, TCP has a port that accepts connections, DNS has an answer, TLS has a certificate, HTTP has a status. You test them in an order that halves the search, and when the cheap tests all pass but the symptom remains, you look at the packets themselves, because packets do not lie. Measurement and monitoring are the same skill applied ahead of time and over time. Hold on to one rule: **change one thing, then test again, and keep notes**.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Privacy matters when you share output. Captures and command output contain your addresses, Wi-Fi details and sometimes passwords. Every output in this section that came from the author's Mac has the home router, ISP hops and resolver replaced by documentation addresses (`192.0.2.x` and `198.51.100.x`) or removed, and the text says where. Do the same before you paste output into a ticket or a chat.

## Tools and method

Before any tool, you need a habit: decide what you are testing and what result would change your mind. This group gives you that method first, then the everyday tools in the order you would reach for them: reachability and path (`ping`, `traceroute`, `mtr`), the application protocols by hand (`dig`, `curl`, `openssl s_client`), and the local view of sockets (`ss`, `netstat`, `lsof`, `nc`).

[[fig:nettools_ladder]]

### A troubleshooting method: isolate the layer, then the hop

::: plain
A good mechanic does not replace parts at random. They ask "does it start? does it idle? does it move?" and each answer rules out half the car. Network troubleshooting is the same: a web page that will not load could be a dead cable, a wrong address, a closed door on the server, a missing name, a bad certificate or a bug in the app. You ask one cheap question per layer, in a sensible order, and the first "no" tells you where to dig.
:::

**Start with the symptom, in exact words.** "The network is down" is not a symptom. "`curl https://api.example.com/` from the batch node waits 30 seconds and then fails, while the same command from my laptop returns in 80 ms" is one. Write down four facts before you touch anything: what fails (which client, which destination, which port), what works (a useful contrast), when it started, and what changed recently (a deploy, a firewall rule, a certificate renewal, a route, a DNS record). Most outages are caused by a change, and the contrast between a working and a failing client usually halves the search by itself.

**Three ways to walk the layers.**

| Approach | You start at | Good when |
|---|---|---|
| **Bottom-up** | The link: is the interface up, does it have an address and a gateway? | Nothing works at all, or the machine is new or moved |
| **Top-down** | The application: run the real request with `curl -v` and read where it stops | One service fails and the rest of the network is fine |
| **Divide and conquer** | The middle: test DNS, or test the TCP port, then move up or down depending on the answer | You have no strong hint (the usual case) |

Divide and conquer is the default. A sound order is: resolve the name, connect to the port, complete the TLS handshake, make the HTTP request. That is four tests, each one a single command, and each depends on the one before. The script below walks that ladder for any host and stops at the first failure. It was run on a Mac; `nc -z` only checks that the port accepts a connection, and the TLS lines are filtered from `openssl s_client -brief`.

```bash
#!/bin/sh
# rungs.sh host [port]   walk the ladder from DNS upwards and stop at the first failure
host=$1; port=${2:-443}
echo "1 DNS     $(dig +short +time=2 +tries=1 "$host" | head -1)"
ip=$(dig +short +time=2 +tries=1 "$host" | grep -E '^[0-9.]+$' | head -1)
[ -n "$ip" ] || { echo "FAIL at DNS: no A record"; exit 1; }
nc -z -G 3 "$ip" "$port" 2>/dev/null && echo "2 TCP     $ip:$port accepts connections" || { echo "FAIL at TCP: $ip:$port"; exit 2; }
echo | openssl s_client -connect "$ip:$port" -servername "$host" -brief 2>&1 | grep -E 'Protocol version|Verification' | sed 's/^/3 TLS     /'
curl -sS -o /dev/null -m 5 -w '4 HTTP    status=%{http_code} ttfb=%{time_starttransfer}s\n' "https://$host/" || exit 4
```

```text
$ ./rungs.sh example.com
1 DNS     104.20.23.154
2 TCP     104.20.23.154:443 accepts connections
3 TLS     Protocol version: TLSv1.3
3 TLS     Verification: OK
4 HTTP    status=200 ttfb=0.031034s

$ ./rungs.sh nonexistent.invalid
1 DNS     
FAIL at DNS: no A record
```

The second run stops on rung one, which is exactly the information you want: the problem is the name, so nothing higher can be blamed. (`example.com` may return a different address when you run it, because it sits behind a content delivery network.)

**Read the error, not just the failure.** Each failure has a fingerprint. These are real `curl` results from the same Mac, each produced on purpose:

| What I ran | What `curl` said | Exit code | What it means |
|---|---|---|---|
| `curl http://127.0.0.1:9/` | `Failed to connect ... Couldn't connect to server` | 7 | Host reachable, nothing listening: an immediate refusal (a TCP RST came back) |
| `curl -m 3 http://192.0.2.1/` | `Connection timed out after 3006 milliseconds` | 28 | Packets vanish: no route, a firewall dropping silently, or a dead host |
| `curl https://nonexistent.invalid/` | `Could not resolve host` | 6 | DNS failed |
| `curl https://expired.badssl.com/` | `SSL certificate problem: certificate has expired` | 60 | TCP and DNS fine; TLS verification failed |

"Refused" and "timed out" are the most useful pair. A refusal is fast and means the destination host is alive and answered with a reset. A timeout is slow and means you heard nothing, so the packet was dropped somewhere, or the reply was. Different causes, different next steps.

**From the layer to the hop.** Once you know the layer, find where along the path it breaks. If DNS fails, is it your resolver, or the authoritative server? If TCP times out, do packets die at your gateway, at the provider, or at the destination's firewall? Compare a client that works with one that fails, run the same test from a third place, and use `traceroute` or a packet capture at each end to see where the packet last appeared. A capture on both sides answers the question "did it arrive?" with certainty, which no amount of guessing can.

> **Pitfall:** Changing several things at once. If you restart the service, flush DNS and reconfigure a route in one go and the problem disappears, you have learned nothing and it will come back. Change one thing, retest, and note the result.

> **Tip:** Keep a scratch log with the time, the command and the result. It shortens the post-incident write-up to copying your notes, and it stops you repeating tests.

::: deeper
**Write the hypothesis before the test.** "If the problem is MTU, a small request will succeed and a large one will hang." "If it is DNS, `dig` will be slow or fail while connecting by IP works." A test whose outcome could not change your mind is a waste of time. This is the scientific method, and the habit of stating the prediction is what separates a quick diagnosis from wandering.

**Use the contrast.** The single most powerful move is a controlled comparison: working client versus failing client, working destination versus failing destination, before versus after. Differences in path, resolver, source address, MTU, proxy settings, IPv4 versus IPv6 and client library all show up this way. Remember that many clients prefer IPv6 when it is available: `curl -4` and `curl -6` are quick experiments, because an IPv6 path that silently fails makes things slow even when IPv4 works.

**Know what each tool trusts.** `ping` uses ICMP, which firewalls often treat differently from your real traffic. `dig` asks a resolver directly and ignores `/etc/hosts`, while `curl` and most programs use the operating system's resolver and do read it. (On the Mac used here, `dig localhost` printed nothing, while `curl` reaches `localhost` happily.) `nc -z` tests a single TCP port, not a protocol. A test passing with one tool does not prove the application is happy: check with the application's own client too.

**Layers are a model, not a law.** Real faults cross layers: an MTU limit (layer 2 and 3) shows up as a hung TLS transfer (layer 6), and a full NAT table (layer 3 and 4) looks like random timeouts. When the ladder gives contradictory answers, suspect something in the middle that treats packets differently by size, protocol or state.

> **Interview:** "A user says the site is down. What do you do?" Model answer: confirm the symptom and its scope (who, where, since when, what changed). Test from the outside in: resolve the name, connect to the port, check the TLS handshake, then send the real request and read the status and timings. Compare with a working client. Once the layer is known, find the hop: traceroute or a capture on both ends. Fix one thing, retest, and write down what the evidence showed.

> **Interview:** "Connection refused versus timeout: what is the difference?" Refused means the packet reached a host that answered with a TCP reset: the host is up but no process listens on that port, or a firewall rejects actively. A timeout means no answer came back: the packet or its reply was dropped, or the host is down. Refused is fast; a timeout takes as long as the client waits.
:::

::: check
?? Why start with a contrast (a working client versus a failing one) rather than a fix?
It shows what differs (path, resolver, address family, size of packets) and so narrows the layer and the hop in one step, without changing anything. Changing things first destroys evidence.

?? `curl` reports exit code 28 for one host and 7 for another. What does each tell you?
28 is a timeout: no answer arrived, so something dropped the packets or the host is silent. 7 is a failed connection, in practice an immediate refusal: the host is alive and actively rejected the port.

?? Why is `dig example.com` working not enough to say "DNS is fine" for an application?
`dig` queries a resolver directly and bypasses the operating system's resolver settings, search domains and `/etc/hosts`. The application may use a different resolver or a cached or overridden answer.
:::

::: resources
- Video: [Professor Messer: Network Troubleshooting Methodology](https://www.youtube.com/watch?v=dovuPm3dGhc) · the standard CompTIA steps in 10 minutes
- Video: [Chris Greer: The OSI Model Makes Sense When You See the Packets](https://www.youtube.com/watch?v=PD0cNPpYmng) · each layer seen in a capture
- Article: [Julia Evans: tcpdump is amazing](https://jvns.ca/blog/2016/03/16/tcpdump-is-amazing/) · a friendly case for looking at the packets
- Article: [Cloudflare Learning Center: What is the OSI model?](https://www.cloudflare.com/learning/ddos/glossary/open-systems-interconnection-model-osi/) · layers with examples
- Docs: [Everything curl: exit codes](https://everything.curl.dev/cmdline/exitcode.html) · what each curl exit code means
- Book: [Computer Networking: A Top-Down Approach, companion site](https://gaia.cs.umass.edu/kurose_ross/) · the layers explained, with Wireshark labs
- Lab: [TryHackMe: Wireshark: The Basics](https://tryhackme.com/room/wiresharkthebasics) · hands-on reading of captures
:::

### ping, traceroute, mtr and what the output really tells you

::: plain
`ping` is shouting "hello?" into a tunnel and timing the echo. `traceroute` is the same shout with a twist: you ask each junction along the tunnel to shout back its own name by making your message "expire" one junction further each time. Both tell you useful things, but a junction that is quiet or slow to answer is not necessarily broken: some junctions simply do not like answering questions while they are busy carrying traffic.
:::

**ping: one question, three answers.** `ping` sends ICMP echo requests (a small control protocol carried in IP) and waits for echo replies. Each reply line gives the sequence number, the TTL (time to live: a counter that routers decrement, described below) and the round-trip time. The summary gives loss and the minimum, average, maximum and standard deviation of the round trip.

```bash
ping -c 3 127.0.0.1
```

```text
PING 127.0.0.1 (127.0.0.1): 56 data bytes
64 bytes from 127.0.0.1: icmp_seq=0 ttl=64 time=0.147 ms
64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.197 ms
64 bytes from 127.0.0.1: icmp_seq=2 ttl=64 time=0.135 ms

--- 127.0.0.1 ping statistics ---
3 packets transmitted, 3 packets received, 0.0% packet loss
round-trip min/avg/max/stddev = 0.135/0.160/0.197/0.027 ms
```

Pinging yourself proves only that the IP stack works. Pinging a real public test site (`example.com` here) gave a round trip of about 5 to 7 ms from this Mac, with a TTL of 60: the reply started at a typical 64 and lost four hops on the way back, which is a rough hop count. A TTL near 64, 128 or 255 hints at the sender's operating system default; do not lean on it.

An address nobody answers for shows what loss looks like. `192.0.2.1` is in the documentation range (TEST-NET-1) and is never assigned, so the result is a safe example of total silence:

```text
$ ping -c 2 -t 3 192.0.2.1
PING 192.0.2.1 (192.0.2.1): 56 data bytes
Request timeout for icmp_seq 0

--- 192.0.2.1 ping statistics ---
2 packets transmitted, 0 packets received, 100.0% packet loss
```

**What ping cannot tell you.** A reply proves the destination answers ICMP. A missing reply proves much less: many hosts and firewalls drop ICMP echo on purpose while serving web traffic happily. Conversely, a reply does not mean your application works. So use `ping` for three things: is the host alive, what is the base latency, and (with `-D` on macOS or `-M do` on Linux, which set the "do not fragment" bit, plus `-s` for the size) can a packet of a given size get through. Finding the largest size that passes is the classic MTU test, used in the case studies.

**traceroute: the TTL trick.** Every IP packet carries a TTL. Each router decrements it; when it reaches zero the router drops the packet and sends an ICMP "time exceeded" message to the sender. `traceroute` sends probes with TTL 1, then 2, then 3, and so on, and records which router answered each time and how long it took. On macOS and Linux the probes are UDP datagrams to high ports by default (`-I` uses ICMP on both; Linux also has `-T` for TCP); Windows `tracert` uses ICMP.

[[fig:nettools_traceroute]]

Here is a real run against `example.com`. The first hop is the home router, the next three belong to the internet provider, and the last is the destination, so I replaced every address on the way with documentation values (`192.0.2.1`, `198.51.100.x`) and kept the timings and the shape exactly as printed. The destination address is public and is left as it was.

```text
$ traceroute -n -q 3 -w 2 -m 12 example.com
traceroute to example.com (104.20.23.154), 12 hops max, 40 byte packets
 1  192.0.2.1  2.978 ms  1.993 ms  1.949 ms
 2  198.51.100.1  4.137 ms  6.369 ms  4.744 ms
 3  198.51.100.2  6.204 ms  6.395 ms
    198.51.100.3  5.627 ms
 4  198.51.100.4  38.492 ms
    198.51.100.5  8.019 ms
    198.51.100.6  6.024 ms
 5  104.20.23.154  6.118 ms
    198.51.100.5  6.686 ms
    104.20.23.154  6.784 ms
```

Three things to read here. First, three probes per hop (`-q 3`) can be answered by different routers, as in hop 3 and hop 4: the provider balances traffic across several equal paths (ECMP, equal-cost multi-path), so consecutive probes take different routes. Second, hop 4 shows 38 ms once and 6 to 8 ms for the others; a single slow reply is noise, because the router answered the probe slowly (see below), not because traffic through it was slow. Third, hop 5 is the destination, yet one probe there was answered by `198.51.100.5`: a late reply from the earlier hop. Seeing the real thing teaches that traceroute output is a sample, not a map.

On the loopback address, where nothing private can leak, the trace has a single hop:

```text
$ traceroute -m 3 -w 1 127.0.0.1
traceroute to 127.0.0.1 (127.0.0.1), 3 hops max, 40 byte packets
 1  localhost (127.0.0.1)  0.844 ms  0.134 ms  0.095 ms
```

**The stars and the lies.** A `* * *` line means no answer within the wait time. It can mean the router is configured not to send ICMP time-exceeded, or that a firewall drops probes, or that replies are rate-limited. It does not mean traffic stops there: if later hops answer, traffic passed. Only if every hop from some point on is silent *and* the destination is unreachable do you have a real break.

**mtr: traceroute and ping in a loop.** `mtr` (my traceroute) keeps probing every hop and reports loss and latency statistics per hop, which is far more reliable than one traceroute run. It is not installed on the Mac used here, so there is no output to show; the command is `mtr -rwn -c 100 example.com` (`-r` report mode, `-w` wide, `-n` no DNS lookups, `-c 100` a hundred probes per hop; on macOS it usually needs `sudo`, and you install it with Homebrew). The report has columns `Loss%`, `Snt` (probes sent), `Last`, `Avg`, `Best`, `Wrst` and `StDev`.

Read it with one rule: **loss at a hop that does not continue to the end is not a problem.** If hop 5 shows 40% loss but hops 6, 7 and the destination show 0%, hop 5 is merely rate-limiting its ICMP replies while forwarding traffic normally. Real loss on the path appears at a hop and *persists in every hop after it*. The same rule applies to latency: a slow hop 5 followed by fast hop 6 means hop 5 was slow to answer, not slow to forward.

> **Pitfall:** Blaming the first router that shows high latency or loss in `traceroute`. The control plane of a router (which generates ICMP replies) is separate from its forwarding plane (which moves your traffic), and it is deliberately low priority. Look at the *destination's* numbers and at whether problems persist downstream.

> **Tip:** When a provider asks for evidence, send an `mtr` report in both directions (from you to them and from them to you), taken over a few minutes, with the time. Paths can differ by direction (see asymmetric routing in the case studies).

::: deeper
**ICMP in detail.** Echo request is ICMP type 8 and echo reply type 0 (for IPv4); time exceeded is type 11; destination unreachable is type 3, with codes such as 3 (port unreachable) and 4 (fragmentation needed and DF set). IPv6 uses ICMPv6, and it is *required* for the protocol to work (neighbour discovery and path MTU discovery depend on it), so blanket-dropping ICMPv6 breaks IPv6. Traceroute finishes when the destination answers: with UDP probes, the destination replies with ICMP port unreachable (type 3 code 3), which is the end signal.

**Why ICMP is rate-limited.** Routers handle ICMP generation on a slow path and protect it. Linux, for example, limits ICMP error messages with `net.ipv4.icmp_ratelimit` and related settings. That is why a report run at a very high probe rate shows fake loss.

**Equal-cost paths.** A router picks a path for a flow by hashing fields (typically source and destination address and port and protocol). `traceroute` varies the destination port per probe and so can see different paths for one run; Paris traceroute and `mtr` with fixed flow identifiers hold the flow constant to follow one path. TCP-based probes (`traceroute -T` on Linux, or `mtr --tcp`) can pass firewalls that block UDP and ICMP, and better represent web traffic.

**Asymmetry.** Forward and return paths are often different. Traceroute shows only the forward path. Latency at a hop includes the *return* path of the ICMP reply, which may differ.

> **Interview:** "How does traceroute work?" It sends probes with increasing TTL. Each router that decrements the TTL to zero drops the packet and returns an ICMP time-exceeded message, revealing its address and the round trip. The trace ends when the destination replies (ICMP port unreachable for UDP probes, an echo reply for ICMP probes, a SYN-ACK or RST for TCP probes).

> **Interview:** "Hop 6 shows 50% loss in mtr. Is that your problem?" Only if the loss continues at later hops, and above all at the destination. Loss at a single hop that disappears afterwards is ICMP rate-limiting on that router. Persistent loss from one hop onwards means that hop or its next link is dropping real traffic.
:::

::: check
?? What does a TTL of 60 in a ping reply from a public site suggest?
The reply left the server with an initial TTL (commonly 64) and was decremented by each router on the way back, so roughly four hops were crossed. It is a rough hint only; initial values differ by operating system.

?? In an `mtr` report, hop 7 shows 30% loss but hops 8 to 10 (the destination) show 0%. Is there a fault?
No. That hop rate-limits the ICMP replies it generates while still forwarding traffic. Genuine loss on the path shows up at a hop and stays in every later hop, including the destination.

?? Why can `traceroute` show different routers for the three probes of one hop?
Routers spread traffic across equal-cost paths by hashing packet fields, and traceroute changes the destination port per probe, so probes can take different paths.
:::

::: resources
- Video: [PowerCert Animated Videos: Traceroute (tracert) Explained](https://www.youtube.com/watch?v=up3bcBLZS74) · TTL and ICMP shown step by step
- Video: [Chris Greer: How TCP Works, MTU vs MSS](https://www.youtube.com/watch?v=XMcYwr-yJGA) · why packet size matters to path tests
- Article: [Cloudflare Learning Center: What is ICMP?](https://www.cloudflare.com/learning/ddos/glossary/internet-control-message-protocol-icmp/) · message types in plain words
- Spec: [RFC 792: Internet Control Message Protocol](https://www.rfc-editor.org/rfc/rfc792) · the original definition
- Docs: [mtr home page](https://www.bitwizard.nl/mtr/) · the tool, options and a report example
- Docs: [Linux man page: ping(8)](https://man7.org/linux/man-pages/man8/ping.8.html) · every option, including the do-not-fragment mode
:::

### dig, curl and openssl s_client: testing DNS, HTTP and TLS by hand

::: plain
When a web request fails, it is like a delivery that did not arrive. `dig` checks the address book (did the name turn into a street address?), `openssl s_client` checks the front-door ID check (does the building show valid credentials?), and `curl` makes the delivery itself and times every stage. Used together, they tell you which stage of the delivery went wrong instead of just "it failed".
:::

**dig: ask the resolver the question.** `dig` sends a DNS query and prints the full reply, including the status and TTL. A compact form for daily use:

```bash
dig example.com +noall +answer +ttlid
```

```text
; <<>> DiG 9.10.6 <<>> example.com +noall +answer +ttlid
;; global options: +cmd
example.com.		61	IN	A	172.66.147.243
example.com.		61	IN	A	104.20.23.154
```

The number is the remaining TTL in seconds: how long a resolver may cache the answer. (The macOS version here is BIND's `dig` 9.10.6; newer versions print a little differently.) Use `+short` for just the values. Three questions you will ask often: who answers (`dig @1.1.1.1 example.com` queries a specific resolver and is the way to separate "my resolver is broken" from "the record is wrong"), what record type (`dig example.com MX`, `TXT`, `AAAA`, `CNAME`, `NS`), and what status came back. The status is in the header: `NOERROR` (fine, though the answer may be empty), `NXDOMAIN` (the name does not exist), `SERVFAIL` (the resolver could not get an answer, often a broken or unreachable authoritative server or a DNSSEC failure) and `REFUSED`. For example:

```text
$ dig nonexistent.invalid +noall +comments | grep status
;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 21836
```

`dig +trace example.com` walks from the root servers down the delegation chain itself, so it shows which step breaks. It also prints the address of the resolver you used on the "Received" lines, so blank that before sharing it. If a query gets no answer at all, `dig` says so after its timeout:

```text
$ dig @127.0.0.1 -p 5399 example.com +time=1 +tries=1
;; connection timed out; no servers could be reached
```

(Nothing listened on that port on purpose. A server that is up but not listening would normally give an immediate refusal for TCP; for UDP, the common case, the silence is the normal symptom.)

**curl: make the real request and time it.** Three options cover most work: `-v` shows the conversation, `-I` fetches only headers, and `-w` prints timing variables after the transfer. The variables are cumulative, each measured from the start of the command:

```bash
curl -sS -o /dev/null -w 'dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total} code=%{http_code} ver=%{http_version}\n' https://example.com/
```

```text
dns=0.010331 connect=0.017397 tls=0.029541 ttfb=0.040683 total=0.040847 code=200 ver=2
```

[[fig:nettools_curltime]]

Subtract neighbours: DNS took 10 ms, the TCP handshake 7 ms (`connect - dns`), TLS 12 ms, and the wait for the first byte (the server thinking plus one round trip) 11 ms. If `dns` is large, the resolver is slow. If `connect - dns` is large, the network path is slow or the server is distant. If `tls - connect` is large, suspect the handshake (an extra round trip, a slow certificate check, or a big hello being dropped). If `ttfb - tls` is large, the server or something behind it (an upstream call, a database) is slow. That one line of output tells you which team to call.

For the conversation itself, `curl -sv https://example.com/ -o /dev/null` prints lines starting with `*` (the connection and TLS), `>` (what you sent) and `<` (what came back). The lines worth scanning, from a real run (the resolved addresses are public and unchanged):

```text
* IPv6: 2606:4700:9765:72db:f276:80e:ef6b:ff98
* IPv4: 172.66.147.243, 104.20.23.154
* ALPN: curl offers h2,http/1.1
* SSL connection using TLSv1.3 / AEAD-CHACHA20-POLY1305-SHA256 / [blank] / UNDEF
* ALPN: server accepted h2
> GET / HTTP/2
> Host: example.com
< HTTP/2 200
```

Useful flags for experiments: `-4` or `-6` (force an address family), `--resolve example.com:443:192.0.2.10` (pretend DNS returned a chosen address, to test one backend or a new server before switching DNS; the address here is a placeholder), `--connect-timeout 3 -m 10` (timeouts), `-H 'Host: name'` (test a virtual host by address) and `--http1.1` or `--http2` (force a protocol). Note that the macOS `curl` in use here is built on Apple's TLS library (`curl -V` said SecureTransport); it does not write the `SSLKEYLOGFILE` key log that later topics use, while Homebrew's `curl` or Python's `ssl` module do.

**openssl s_client: the handshake up close.** It opens a TLS connection and shows what the server offered:

```bash
echo | openssl s_client -connect example.com:443 -servername example.com -brief
```

```text
CONNECTION ESTABLISHED
Protocol version: TLSv1.3
Ciphersuite: TLS_AES_256_GCM_SHA384
Peer certificate: CN=example.com
Hash used: SHA256
Signature type: ecdsa_secp256r1_sha256
Verification: OK
Negotiated TLS1.3 group: X25519MLKEM768
DONE
```

`-servername` sets the SNI (server name indication), the name the client tells the server it wants; without it, a server hosting many sites returns the wrong certificate. `echo |` closes the input so the command exits. This was OpenSSL 4.1.1 from Homebrew (`openssl version`), and the last but one line shows a hybrid post-quantum key exchange was negotiated, which the server and a recent client now support. To read the certificate itself, pipe the output into `openssl x509`:

```text
$ echo | openssl s_client -connect example.com:443 -servername example.com 2>/dev/null | openssl x509 -noout -subject -issuer -dates -ext subjectAltName
subject=CN=example.com
issuer=C=US, O=SSL Corporation, CN=Cloudflare TLS Issuing ECC CA 3
notBefore=Nov 24 23:48:34 2026 GMT
notAfter=Feb 22 23:53:08 2027 GMT
X509v3 Subject Alternative Name: 
    DNS:example.com, DNS:*.example.com
```

The four facts to check on every certificate are: the name you asked for is in the subject alternative names, today lies between `notBefore` and `notAfter`, the issuer is one your client trusts, and the chain is complete. Forcing an old protocol version shows a policy refusal: `openssl s_client -connect example.com:443 -tls1_1` failed here with `no protocols available` because this OpenSSL build no longer offers TLS 1.1 at all, a client-side refusal rather than a server answer.

**A checklist for a service that is down.**

| Step | Command | Healthy result | If it fails |
|---|---|---|---|
| 1. Name | `dig +short name` | One or more addresses you expect | Resolver or record problem; try `dig @resolver` |
| 2. Port | `nc -vz address 443` | `succeeded` | Refused: nothing listens. Timeout: firewall, route or host down |
| 3. TLS | `openssl s_client -connect address:443 -servername name -brief` | `Verification: OK` | Expired, wrong name, missing chain, protocol mismatch |
| 4. HTTP | `curl -sv https://name/ -o /dev/null` | 200 (or the expected status) | 4xx: request or permission; 5xx: server or upstream |
| 5. Timing | `curl -w` timers | Each phase plausible | The fat phase names the layer to inspect |

> **Pitfall:** Testing by IP address only. With `curl https://203.0.113.10/` you send the wrong Host header and SNI (the address is a documentation value), so a shared server may give a default site or a certificate error. Use `--resolve` to keep the real name while choosing the address.

> **Tip:** `curl -sS -o /dev/null -w '%{http_code} %{time_total}\n' URL` in a loop is a poor man's monitor: run it once a second from a failing client and you can watch the problem start and stop.

::: deeper
**DNS is cached at many levels.** Browser, operating system, local stub resolver, corporate resolver and the recursive resolver may each hold an answer for its TTL. `dig` bypasses the first three. After changing a record, `dig @authoritative-server` shows the truth, while clients see the old value until the TTL expires. Lower the TTL *before* a planned change, not during it. Negative answers (NXDOMAIN) are cached too.

**DNS over TCP and EDNS.** Large answers (DNSSEC, many records) can exceed the UDP size a path will carry; the server sets the truncation bit and the client retries over TCP. Firewalls that block TCP port 53 cause intermittent resolution failures for large answers only. `dig +tcp` tests that path and `dig +bufsize=1232` tests a safe UDP size.

**TLS versions and policy.** TLS 1.0 and 1.1 were formally deprecated in RFC 8996 (2021), and major browsers removed them. TLS 1.2 and 1.3 are the norm. OpenSSL's `-tls1_2` and `-tls1_3` flags test each; `-showcerts` prints the whole chain; `-alpn h2` tests protocol negotiation; `-starttls smtp` tests mail servers. `openssl s_client` does not verify the host name by default; add `-verify_hostname name` (or `-verify_return_error`) when you need it to fail on a mismatch.

**HTTP versions.** `ver=2` in the timing line means HTTP/2. `curl --http3` works only if curl was built with HTTP/3 support (the Mac build used here is not guaranteed to have it). HTTP/3 runs on UDP port 443 (QUIC), so a firewall that allows TCP 443 but drops UDP 443 silently pushes clients back to HTTP/2 after a delay.

> **Interview:** "Where would you look if a page loads slowly?" Split the request with `curl -w`: DNS, TCP connect, TLS, time to first byte and download. A long DNS phase points at the resolver, a long connect at the network or distance, a long TLS phase at handshake problems, a long time to first byte at the server or its dependencies, and a long download at bandwidth or size. Then go deeper in the phase that stands out.

> **Interview:** "A certificate error appears only for some users." Possible causes: an incomplete chain (some clients have the intermediate cached, others do not), the wrong certificate chosen without SNI (old clients), a load balancer with one stale node, or a client clock that is wrong. Test with `openssl s_client -showcerts` against each backend address, with and without `-servername`.
:::

::: check
?? `dig example.com` returns an address but `curl https://example.com/` fails to resolve. Name two reasons.
`dig` queries a resolver directly; the application uses the operating system resolver, which may have a different server, a search domain, a stale cache or a `/etc/hosts` override. A split-horizon setup (different answers inside and outside) also causes this.

?? In `curl -w`, `time_connect` is 0.017 and `time_namelookup` is 0.010. How long did the TCP handshake take?
The timers are cumulative, so the handshake took 0.017 minus 0.010, about 7 ms: roughly one round trip to the server.

?? Why does `openssl s_client` need `-servername`?
It sets the SNI field so that a server hosting many sites on one address knows which certificate to present. Without it you may get a default certificate and a misleading name mismatch.
:::

::: resources
- Video: [Learn Linux TV: How to Use the dig Command in Linux](https://www.youtube.com/watch?v=_6aL4m8aDjc) · query types and reading the reply
- Video: [Chris Greer: How DNS Works Under the Hood (Packet by Packet)](https://www.youtube.com/watch?v=3FPaTvCJojQ) · the same lookup seen in a capture
- Article: [Julia Evans: Some ways DNS can break](https://jvns.ca/blog/2022/01/15/some-ways-dns-can-break/) · real failure stories
- Docs: [Everything curl](https://everything.curl.dev/) · the free book from curl's author
- Docs: [curl manual: --write-out variables](https://curl.se/docs/manpage.html) · every timing variable
- Docs: [OpenSSL manual: openssl-s_client](https://docs.openssl.org/master/man1/openssl-s_client/) · all options
- Spec: [RFC 8996: Deprecating TLS 1.0 and TLS 1.1](https://www.rfc-editor.org/rfc/rfc8996) · the decision and the reasons
:::

### ss, netstat, lsof and nc: what is listening and who is connected

::: plain
A building has doors (ports), and behind some of them a receptionist (a program) waits for visitors. `ss`, `netstat` and `lsof` are the guest book: they list which doors have a receptionist and which visitors are inside right now. `nc` (netcat) is you walking up and knocking on a door to see whether anyone answers. Together they settle "is my program actually listening?" and "who is holding all these connections?".
:::

**Listening versus connected.** A TCP socket is either **listening** (waiting for incoming connections on an address and port) or part of a **connection** (a pair of addresses and ports, with a state). A service must be listening on the right *address* as well as the right port: listening on `127.0.0.1` means only the same machine can connect; listening on `0.0.0.0` (all IPv4 addresses) or `::` (all IPv6) means the network can. "Works on my machine but not from outside" is very often a service bound to `127.0.0.1`.

**On the Mac: lsof, netstat and nc.** macOS has no `ss`. I started Python's built-in web server bound to `127.0.0.1` on port 8765 (a toy server for this test) and looked at it three ways. The username column is replaced with `you`.

```bash
python3 -m http.server 8765 --bind 127.0.0.1 &
lsof -nP -iTCP:8765 -sTCP:LISTEN
netstat -an -p tcp | grep -E 'Proto|\.8765 '
```

```text
COMMAND   PID      USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
Python  35825       you    3u  IPv4 0xa5e51634bed09809      0t0  TCP 127.0.0.1:8765 (LISTEN)

Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)
tcp4       0      0  127.0.0.1.8765         *.*                    LISTEN
```

`lsof` (list open files; a socket is a file in Unix) is the one that names the **process**: command, PID and user. The flags `-n` and `-P` stop it turning addresses and ports into names, which is faster and less confusing; `-i` selects network files. Note that macOS `netstat` writes the port after a dot (`127.0.0.1.8765`), Linux `ss` and `netstat` use a colon, and macOS `netstat` does not show the process. To find who is using a port on a Mac, use `lsof -nP -i :8765`.

`nc` tests whether a port accepts connections: `-z` means connect and close without sending, `-v` prints the result, `-w 1` sets a one-second timeout.

```text
$ nc -vz 127.0.0.1 8765
Connection to 127.0.0.1 port 8765 [tcp/ultraseek-http] succeeded!
$ nc -vz -w 1 127.0.0.1 8766
nc: connectx to 127.0.0.1 port 8766 (tcp) failed: Connection refused
```

(The name in brackets comes from the system's service list and is not authoritative: `ultraseek-http` is just whatever is registered for port 8765.) Starting a second copy of the same server while the first runs shows the classic port conflict, straight from Python:

```text
OSError: [Errno 48] Address already in use
```

That is errno 48 on macOS; on Linux it is errno 98 with the same text. The fix is to find the holder with `lsof -nP -i :8765`, then stop it or choose another port.

**On Linux: ss.** `ss` (socket statistics) replaced `netstat` on modern Linux; it reads kernel data directly and is faster. I ran a TLS test listener (`openssl s_server`, bound to loopback) inside a throwaway container from the Docker image used for these checks, then looked at it. (The process id is replaced with `N`.)

```text
$ ss -tlnp
State  Recv-Q Send-Q Local Address:Port Peer Address:PortProcess
LISTEN 0      4096       127.0.0.1:4433      0.0.0.0:*    users:(("openssl",pid=N,fd=3))
```

The options compose: `-t` TCP, `-u` UDP, `-l` listening only, `-n` numeric, `-p` show the process (needs root for other users' processes), `-a` all states, `-o` timers, `-i` internal TCP details (RTT, congestion window, retransmissions). After one `curl -k` request to it:

```text
$ ss -tan
State     Recv-Q Send-Q Local Address:Port  Peer Address:Port
LISTEN    0      4096       127.0.0.1:4433       0.0.0.0:*
TIME-WAIT 0      0          127.0.0.1:46392    127.0.0.1:4433
TIME-WAIT 0      0          127.0.0.1:4433     127.0.0.1:46392
```

`TIME-WAIT` is the normal leftover of a closed connection (more below). Filters are easy to read: `ss -tn state established '( dport = :443 )'` lists established connections to a remote port 443, and `ss -s` prints totals by state.

**Reading states: what a leak looks like.** Every TCP connection moves through states. The ones you need:

| State | Meaning | Healthy? |
|---|---|---|
| `LISTEN` | Waiting for connections | Yes |
| `ESTABLISHED` | Open, data can flow | Yes |
| `TIME_WAIT` | Closed by us, kept a while to absorb stray packets | Normal; thousands may appear on a busy client |
| `CLOSE_WAIT` | The other side closed; **our program has not closed its end** | A bug if it persists |
| `FIN_WAIT_2` | We closed and are waiting for the other side to close | Short-lived, unless the peer leaks |
| `SYN_RECV` / `SYN_SENT` | Handshake half-open | Many of them: a flood, a firewall or asymmetry |

To see a leak for real, I ran a tiny Python server that accepts connections and never closes them (a deliberate bug), and a client that connected three times and closed each time. Here is the server, with its accept loop limited to six seconds so it cleans up after itself:

```python
import socket, time
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", 8770)); srv.listen()
held = []
deadline = time.time() + 6
srv.settimeout(1)
while time.time() < deadline:
    try:
        c, _ = srv.accept(); held.append(c)   # bug: accepted, never closed
    except socket.timeout:
        pass
```

After the client closed its three connections, `netstat` on the Mac showed (counts per state pair, with the client ports from that run):

```text
tcp4  127.0.0.1.51378  127.0.0.1.8770  FIN_WAIT_2
tcp4  127.0.0.1.51379  127.0.0.1.8770  FIN_WAIT_2
tcp4  127.0.0.1.51380  127.0.0.1.8770  FIN_WAIT_2
tcp4  127.0.0.1.8770   *.*             LISTEN
tcp4  127.0.0.1.8770   127.0.0.1.51378 CLOSE_WAIT
tcp4  127.0.0.1.8770   127.0.0.1.51379 CLOSE_WAIT
tcp4  127.0.0.1.8770   127.0.0.1.51380 CLOSE_WAIT
```

Three matching pairs: the client side sits in `FIN_WAIT_2` (it said goodbye and waits), the server side in `CLOSE_WAIT` (it was told goodbye and never answered). And `lsof` pointed at the guilty process, with three file descriptors (`4u`, `5u`, `6u`) stuck in `CLOSE_WAIT`. In production the same pattern appears as a growing count of `CLOSE_WAIT` sockets on a service, ending in "too many open files". The fix is in the program: close sockets in a `finally` block or a context manager.

> **Pitfall:** Treating `TIME_WAIT` as a leak. It is the normal, temporary state after an active close. Only `CLOSE_WAIT` that keeps growing, or `ESTABLISHED` connections that never end, point to bugs.

> **Tip:** `ss -tan state established | wc -l` (or `netstat -an -p tcp | grep -c ESTABLISHED` on a Mac) gives a quick connection count you can watch before and after a change.

::: deeper
**Recv-Q and Send-Q.** For a `LISTEN` socket, `Recv-Q` is the current size of the accept queue (connections waiting for the application to call `accept`) and `Send-Q` is its maximum (the backlog). A `Recv-Q` at the limit means the application is too slow to accept and new connections are being dropped or delayed. For an established connection, `Recv-Q` is bytes received but not yet read by the application and `Send-Q` is bytes sent but not yet acknowledged. A large `Recv-Q` means the program is not reading; a large `Send-Q` means the network or the peer is slow.

**Bind address.** `ss -tlnp` shows `127.0.0.1:4433` for a loopback-only service, `0.0.0.0:4433` or `*:4433` for all IPv4 (and on Linux `*:4433` commonly covers IPv6 too, as it did in the lab later in this section). In containers, a service bound to `127.0.0.1` inside is unreachable through a published port, which is a frequent Docker mistake. I did not start any wildcard-bound listeners on the Mac while preparing this section, to keep the test machine closed; in a container on a private network the same comparison is safe to make.

**UDP has no connections.** `ss -ulnp` lists UDP sockets that are bound; there is no state. A port that nothing listens on answers a UDP packet with an ICMP "port unreachable", which is how `nc -uz` decides, with weak reliability: firewalls that drop silently make UDP scans unreliable.

**nc beyond port tests.** `nc -l 9000` listens (BSD netcat on macOS; some Linux builds want `-l -p 9000`), and a second `nc host 9000` chats with it, which is a quick way to test a firewall rule without a real service. Netcat options differ between implementations, so check `man nc`.

**Tool generations.** `netstat`, `ifconfig`, `route` and `arp` are the old net-tools set; `ss`, `ip addr`, `ip route` and `ip neigh` (iproute2) are their Linux successors, and only the latter are installed in many minimal containers (the image used for this section has `ss` and `ip`, but no `netstat`, `nc` or `lsof`). Know both, because interviews and old servers use the old names.

> **Interview:** "A service is running but clients cannot connect. How do you check?" First, is it listening, and on which address? `ss -tlnp` (Linux) or `lsof -nP -iTCP -sTCP:LISTEN` (macOS). A loopback bind explains remote failures. Then test from a client with `nc -vz host port`: refused means nothing listens at that address, a timeout means a firewall, security group or route. Then check the application's own logs.

> **Interview:** "What does a pile of CLOSE_WAIT sockets mean?" The peer has closed its side, and the local application has not closed its own socket, usually because of a bug (an unclosed connection, a missing `finally` or a blocked thread). It is not a kernel or network problem and will not clear without a fix in the program.
:::

::: check
?? A web service works with `curl localhost:8080` on the server but not from another host. What do you check first?
The listening address: `ss -tlnp` or `lsof` will show whether it is bound to `127.0.0.1` only. Then check the firewall or security group.

?? What is the difference between `CLOSE_WAIT` and `TIME_WAIT`?
`TIME_WAIT` is the normal state of the side that closed first, kept briefly after the close. `CLOSE_WAIT` is the state of the side that received the close and has not closed its own socket yet; if it lingers, the application is leaking it.

?? Which command tells you the process that holds port 8765 on a Mac?
`lsof -nP -i :8765`. macOS `netstat` does not show processes.
:::

::: resources
- Video: [Learn Linux TV: How to Use the ss Command](https://www.youtube.com/watch?v=phY8Q7Woxsw) · the flags and filters with live output
- Video: [PowerCert Animated Videos: NETSTAT Command Explained](https://www.youtube.com/watch?v=8UZFpCQeXnM) · reading states and columns
- Article: [Julia Evans: Some ways DNS can break](https://jvns.ca/blog/2022/01/15/some-ways-dns-can-break/) · a reminder that the fault is often not where the symptom is
- Docs: [Linux man page: ss(8)](https://man7.org/linux/man-pages/man8/ss.8.html) · every option and the filter syntax
- Docs: [lsof manual](https://man7.org/linux/man-pages/man8/lsof.8.html) · selecting by port, process and state
- Article: [Cloudflare blog: This is strictly a violation of the TCP specification](https://blog.cloudflare.com/this-is-strictly-a-violation-of-the-tcp-specification/) · a Linux TCP stack puzzle debugged from socket state
- Book: [Beej's Guide to Network Programming](https://beej.us/guide/bgnet/) · what `listen`, `accept` and `close` really do
:::

## Capture and analysis

When the cheap tests pass and the symptom remains, read the packets. This group teaches capture and analysis in the order you would use them: record traffic with `tcpdump`, study it in Wireshark or `tshark`, then measure performance and set up monitoring so the next incident is visible earlier, and finally apply all of it to five classic faults that you can reproduce yourself.

### Packet capture with tcpdump and BPF filters

::: plain
A packet capture is a security camera for a network cable. Instead of asking a device what it thinks happened, you record what actually went past and replay it slowly. `tcpdump` is the camera, and a BPF filter is the rule that says "only record the door I care about", so you do not drown in footage or keep more personal data than you need.
:::

**What tcpdump does.** `tcpdump` asks the operating system for copies of the frames that cross a network interface, decodes the headers and prints one line per packet. It can also save the raw packets to a file (a **pcap** file) that Wireshark and other tools read. It uses libpcap, and the filter language is **BPF** (Berkeley Packet Filter): your filter is compiled to a small program that runs inside the kernel and discards unwanted packets before they are copied to user space, which is why a tight filter is both faster and safer than capturing everything and filtering later.

**Permission.** Reading raw packets is privileged. On a Mac, running it as a normal user fails with a clear message, which I got on the loopback interface:

```text
$ tcpdump -i lo0 -c 1
tcpdump: lo0: You don't have permission to capture on that device
((cannot open BPF device) /dev/bpf0: Permission denied)
```

So the live capture commands below need `sudo` (macOS, Linux) or a capability such as `CAP_NET_RAW` on Linux. I did not run `sudo` for this guide. Instead, to show real captures, I recorded packets of my own test traffic (a toy web server and a client talking over the loopback interface, plus one connection to a closed port) on the Linux virtual machine behind Docker, using a twenty-line Python script on a raw socket, saved them as a standard pcap file, and read that file on the Mac with the Mac's own `tcpdump -r`. Every output below came from that file. The commands for live capture are shown as commands only, because they could not be run here.

**The live commands you will use.**

```bash
sudo tcpdump -D                              # list interfaces
sudo tcpdump -i en0 -nn -c 20 'tcp port 443' # first 20 packets of HTTPS, no name lookups
sudo tcpdump -i any -nn 'host 192.0.2.10 and port 5432'   # Linux: all interfaces, one database client
sudo tcpdump -i en0 -nn -w web.pcap 'port 80 or port 443' # save instead of printing
tcpdump -nn -r web.pcap                      # read a saved file (no sudo needed)
```

The flags worth memorising: `-i` the interface (`any` on Linux), `-n` no address-to-name lookups and `-nn` also no port names (lookups are slow and send their own DNS traffic into your capture), `-c N` stop after N packets, `-w file` write raw packets, `-r file` read a file, `-s N` snapshot length (bytes kept per packet; the default since libpcap 1.x is 262144, so full packets), `-v` `-vv` more header detail, `-e` print link-layer (MAC) headers, `-A` show the payload as ASCII, `-X` hex and ASCII, `-S` absolute rather than relative TCP sequence numbers, `-tttt` readable timestamps.

**Reading a line.** This is the opening of the toy web request, with the real first lines of the file (timestamps trimmed):

```text
$ tcpdump -nn -r demo.pcap
IP 127.0.0.1.57450 > 127.0.0.1.8081: Flags [S],  seq 21689494, win 65495, options [mss 65495,sackOK,TS val 1893205278 ecr 0,nop,wscale 7], length 0
IP 127.0.0.1.8081 > 127.0.0.1.57450: Flags [S.], seq 767624484, ack 21689495, win 65483, options [mss 65495,sackOK,TS val 1893205278 ecr 1893205278,nop,wscale 7], length 0
IP 127.0.0.1.57450 > 127.0.0.1.8081: Flags [.],  ack 1, win 512, ... length 0
IP 127.0.0.1.57450 > 127.0.0.1.8081: Flags [P.], seq 1:76, ack 1, win 512, ... length 75
IP 127.0.0.1.8081 > 127.0.0.1.57450: Flags [.],  ack 76, win 511, ... length 0
IP 127.0.0.1.8081 > 127.0.0.1.57450: Flags [P.], seq 1:113, ack 76, win 512, ... length 112
IP 127.0.0.1.8081 > 127.0.0.1.57450: Flags [P.], seq 113:139, ack 76, win 512, ... length 26
IP 127.0.0.1.57450 > 127.0.0.1.8081: Flags [F.], seq 76, ack 139, win 512, ... length 0
IP 127.0.0.1.8081 > 127.0.0.1.57450: Flags [F.], seq 139, ack 77, win 512, ... length 0
IP 127.0.0.1.57450 > 127.0.0.1.8081: Flags [.],  ack 140, win 512, ... length 0
```

(The file has 14 packets; the `...` stands for the repeated timestamp options that I cut for width.) Each line is `source.port > destination.port: Flags [...]`. The flag letters are `S` SYN, `.` ACK, `P` PSH (push data now), `F` FIN and `R` RST; so `[S]` is the client's opening, `[S.]` is SYN plus ACK from the server, and `[P.]` carries data. You can read the whole story: the three-way handshake (lines 1 to 3), a 75-byte request, a reply sent as two pieces (112 bytes of headers and 26 of body, because Python's toy server writes them separately), and a graceful close with a FIN from each side. The last two packets of the file are a different connection, to a port where nothing listens:

```text
IP 127.0.0.1.43270 > 127.0.0.1.8082: Flags [S],  seq 3803417049, win 65495, ... length 0
IP 127.0.0.1.8082 > 127.0.0.1.43270: Flags [R.], seq 0, ack 3803417050, win 0, length 0
```

A SYN answered by `[R.]` (RST plus ACK) is the "connection refused" you met with `curl` exit code 7, now visible as a packet.

**BPF filters.** A filter is a boolean expression. The building blocks are `host A`, `net 10.0.0.0/8`, `port N`, `portrange 8000-8100`, the protocols `tcp`, `udp`, `icmp`, `arp`, the direction words `src` and `dst`, and the operators `and`, `or`, `not` with parentheses (quote the whole expression so the shell does not eat them). Examples:

| Goal | Filter |
|---|---|
| One client talking to one service | `host 192.0.2.10 and port 5432` |
| DNS only | `udp port 53 or tcp port 53` |
| Everything except your own SSH session | `not port 22` |
| Only connection starts and resets | `'tcp[tcpflags] & (tcp-syn\|tcp-rst) != 0'` |
| Packets with data (PSH flag) | `'tcp[tcpflags] & tcp-push != 0'` |
| ICMP errors such as "fragmentation needed" | `icmp[icmptype] == 3` |

(The `\|` is only how a pipe is written inside a table; in the shell type a plain `|`.) Here is the SYN and RST filter applied to the file, showing exactly the four packets that start or refuse a connection:

```text
$ tcpdump -nn -r demo.pcap 'tcp[tcpflags] & (tcp-syn|tcp-rst) != 0'
IP 127.0.0.1.57450 > 127.0.0.1.8081: Flags [S], ...
IP 127.0.0.1.8081 > 127.0.0.1.57450: Flags [S.], ...
IP 127.0.0.1.43270 > 127.0.0.1.8082: Flags [S], ...
IP 127.0.0.1.8082 > 127.0.0.1.43270: Flags [R.], ...
```

A "capture filter" (this BPF syntax, applied while recording) is different from a Wireshark "display filter" (a richer syntax applied afterwards); the next topic covers the second. **Capture filters cannot be corrected after the fact**: if you filtered out the packet you needed, it is gone.

**Seeing the data.** `-A` prints payloads as text. On the data packets only:

```text
$ tcpdump -nn -A -r demo.pcap 'tcp port 8081 and (tcp[tcpflags] & tcp-push != 0)' | grep -E 'GET|HTTP|hello'
...GET /demo?x=1 HTTP/1.1
... HTTP/1.0 200 OK
...hello from the toy server
```

This is why plain HTTP, FTP, Telnet and old database protocols are unsafe: anyone on the path reads them this way. With TLS, the same capture shows only handshake metadata and encrypted bytes.

**Capture safely, and keep it small.** A capture is personal data. It may hold passwords, session cookies, names and messages. Rules that keep you out of trouble: capture only on networks and hosts you own or are authorised to inspect (in a company, follow the written policy; wiretapping laws are strict); filter as tightly as possible; limit the snapshot length with `-s 96` when you need only headers (it keeps the headers and drops most payload); store files on encrypted disk with restricted access; delete them when the investigation ends; and scrub or avoid sharing them (see the privacy tip at the start of this section).

For long-running captures, rotate files so the disk never fills. These are documented options, shown without output because they need `sudo`:

```bash
# a new file every 5 minutes (-G 300), keep 12 files (-W 12); %-codes are strftime
sudo tcpdump -i en0 -nn -s 96 -w 'cap-%Y%m%d-%H%M%S.pcap' -G 300 -W 12 'port 443'
# or cap the size: 100 MB per file (-C 100), keep 10 files in a ring (-W 10)
sudo tcpdump -i en0 -nn -s 96 -w cap.pcap -C 100 -W 10 'port 443'
# drop root privileges after opening the interface
sudo tcpdump -i en0 -Z nobody -w cap.pcap 'port 443'
```

> **Pitfall:** Forgetting `-nn` and then finding your capture full of DNS queries made by `tcpdump` itself, or waiting while it resolves thousands of addresses.

> **Pitfall:** Capturing on the wrong interface. On a laptop, Wi-Fi is usually `en0` on a Mac, but containers, VPNs and bridges each have their own interface. On Linux, `-i any` captures everywhere (but with a "cooked" header format and no MAC headers).

> **Tip:** Start a capture *before* you reproduce the problem, stop it right after, and note the time. A 30-second capture of the failure is far easier to read than a 30-minute one.

::: deeper
**Where the filter runs.** The kernel runs the compiled BPF program on each packet. You can see it without capturing: `tcpdump -r demo.pcap -d 'tcp port 8081'` prints the instructions. The output starts with a check of the Ethernet type field and ends with a return of the number of bytes to keep (`ret #65535`) or zero to drop:

```text
(000) ldh      [12]
(001) jeq      #0x86dd          jt 2	jf 8
(002) ldb      [20]
(003) jeq      #0x6             jt 4	jf 19
...
(017) jeq      #0x1f91          jt 18	jf 19
(018) ret      #65535
(019) ret      #0
```

`0x1f91` is 8081 in hexadecimal. The first branch handles IPv6 (`0x86dd`), the second IPv4, and the last two lines are "keep the packet" and "drop it". Modern Linux also has eBPF, a far more general in-kernel virtual machine used by tools such as `bpftrace`, Cilium and Falco; classic BPF filters are translated to it.

**Offload can mislead you.** Network cards and the kernel merge or split packets (GRO, GSO, TSO) and compute checksums in hardware. A capture on the sending host may show packets larger than the MTU (for example 64 KB) or "bad checksum" warnings that are harmless artefacts; capture on the other side, or disable offload on a test machine, to see real wire sizes. The loopback file here shows `mss 65495` for the same reason: loopback has a huge MTU.

**Capturing in containers and clouds.** A packet capture from inside one container sees only that container's interfaces. In Kubernetes, tools such as `kubectl debug` with a troubleshooting image, or a node-level capture, are used; I did not run any of those here. In cloud networks, VPC flow logs show metadata only, and packet mirroring (AWS Traffic Mirroring, Google Cloud Packet Mirroring) copies real packets to an analysis host. Mind the cost and the privacy implications.

**Time.** pcap timestamps come from the capturing machine's clock. When comparing captures from two hosts, clock skew of even 10 ms ruins one-way delay calculations, but round-trip measurements from one host remain valid.

> **Interview:** "How would you check whether a packet leaves a server and reaches another?" Capture on both ends with a narrow filter on the address and port (`tcpdump -i eth0 -nn 'host A and port 443'`), reproduce the problem, and compare. If the sender shows a SYN and the receiver never does, the packet was lost between them (firewall, routing, MTU); if the receiver sees it but the sender never gets the answer, the return path is the problem.

> **Interview:** "What is a BPF filter and why use one?" It is a small program, compiled from an expression such as `tcp port 443`, that runs in the kernel and keeps only matching packets. It avoids copying unwanted traffic to user space (saves CPU, disk and memory, and limits exposure of private data).
:::

::: check
?? Why does tcpdump need elevated privileges?
It reads raw frames from the network interface, which would expose other users' traffic. The operating system restricts it to root or a process with a capability such as `CAP_NET_RAW`.

?? What does the line `Flags [S.]` mean?
It is a packet with the SYN and ACK flags set: the server's reply in the TCP three-way handshake.

?? What is the difference between `-w` and `-r`?
`-w file` writes the captured raw packets to a file; `-r file` reads a saved file and prints it (or applies a filter to it) without capturing anything live.
:::

::: resources
- Video: [HackerSploit: tcpdump, Traffic Capture and Analysis](https://www.youtube.com/watch?v=1lDfCRM6dWk) · flags and filters in a 20-minute walkthrough
- Video: [Chris Greer: Everyone Should Have One of These, Easy Packet Capture](https://www.youtube.com/watch?v=LPz3qKjUVvY) · getting a capture when you cannot install software on the target
- Article: [Julia Evans: tcpdump is amazing](https://jvns.ca/blog/2016/03/16/tcpdump-is-amazing/) · why and how, with a gentle tone
- Article: [Daniel Miessler: A tcpdump Tutorial with Examples](https://danielmiessler.com/p/tcpdump/) · a long list of commands with explanations
- Docs: [tcpdump man page](https://www.tcpdump.org/manpages/tcpdump.1.html) · every option, including rotation and privilege dropping
- Spec: [pcap-filter man page](https://www.tcpdump.org/manpages/pcap-filter.7.html) · the full filter syntax
- Lab: [TryHackMe: Tcpdump, The Basics](https://tryhackme.com/room/tcpdump) · guided practice on captures
:::

### Analysing captures in Wireshark and tshark

::: plain
If `tcpdump` is the security camera, Wireshark is the video editor: it lays the footage out on a timeline, colours the suspicious moments, lets you jump to any conversation and replay it as a story. `tshark` is the same editor driven by command-line instructions, which is what you use on a server with no screen or when you want to script the analysis.
:::

**What Wireshark shows.** Open a pcap and you see three panes: the **packet list** (one row per packet with time, addresses, protocol and a summary), the **packet details** (every header decoded and expandable: Ethernet, IP, TCP, TLS, HTTP...) and the **packet bytes** (the raw hex). Rows are coloured by rule: by default, dark rows flag problems such as retransmissions, resets and bad checksums. Wireshark is free and open source, and it was not installed on the machine used for this guide, so I cannot show screenshots or its output; the filters and commands below are the documented ones, shown without output. (`tshark` is installed with Wireshark; neither was available here.)

**Display filters.** These are applied after capture, use a different and richer syntax than BPF, and you type them into the bar above the packet list. Fields are named `protocol.field`.

| Goal | Display filter |
|---|---|
| Connection attempts | `tcp.flags.syn == 1 && tcp.flags.ack == 0` |
| Resets | `tcp.flags.reset == 1` |
| Anything Wireshark thinks is wrong with TCP | `tcp.analysis.flags` |
| Retransmissions only | `tcp.analysis.retransmission` |
| One conversation | `tcp.stream eq 3` |
| A host | `ip.addr == 192.0.2.10` |
| DNS errors | `dns.flags.rcode != 0` |
| HTTP requests | `http.request` |
| TLS ClientHello (handshake type 1) | `tls.handshake.type == 1` |
| Gaps of more than a second | `frame.time_delta > 1` |

A green bar means Wireshark accepted the filter; red means a syntax error. "Capture filters" (BPF, the previous topic) and "display filters" are not interchangeable: `port 443` is BPF, `tcp.port == 443` is a display filter.

**Follow a stream.** Right-click a packet and choose *Follow, TCP Stream* to see the whole conversation reassembled as text: a request and a response read like a chat. For plain HTTP you see the headers and body; for TLS you see encrypted bytes unless you decrypt (below). The equivalent on the command line is the `follow` statistic.

**Statistics that answer questions.** *Statistics, Conversations* lists each flow with packets, bytes and duration, which finds the talkative pair at a glance. *Statistics, I/O Graphs* plots traffic over time, so a stall shows as a gap. *Analyze, Expert Information* lists warnings (retransmissions, zero windows, resets, out-of-order packets), which is the fastest way into a capture you did not record. *Statistics, TCP Stream Graphs* draws round-trip time and throughput for a flow.

**tshark.** These are the common commands (documented, not run here):

```bash
tshark -r demo.pcap                                   # print like tcpdump
tshark -r demo.pcap -Y 'tcp.flags.syn==1 && tcp.flags.ack==0'   # display filter (-Y)
tshark -r demo.pcap -T fields -e frame.time_relative -e ip.src -e ip.dst -e tcp.dstport
tshark -r demo.pcap -q -z conv,tcp                    # conversation table
tshark -r demo.pcap -q -z io,stat,1                   # packets and bytes per second
tshark -r demo.pcap -q -z follow,tcp,ascii,0          # follow TCP stream number 0
tshark -i en0 -f 'tcp port 443' -w out.pcap           # live capture with a capture filter (-f)
```

In `tshark`, `-f` is the capture (BPF) filter and `-Y` is the display filter; mixing them up is the commonest mistake.

**No Wireshark? A tiny analyser.** The ideas behind `-z conv,tcp` are simple enough to write yourself, and the result is a real check of my capture file. This script reads a classic pcap and prints, per connection, the packet count, payload bytes, handshake time (SYN to SYN-ACK) and whether a reset occurred:

```python
import struct, sys
data = open(sys.argv[1], "rb").read()
pos, flows, t0 = 24, {}, None            # skip the 24-byte pcap file header
while pos < len(data):
    sec, usec, caplen, _ = struct.unpack("<IIII", data[pos:pos + 16]); pos += 16
    pkt, pos = data[pos:pos + caplen], pos + caplen
    t = sec + usec / 1e6; t0 = t0 or t
    if pkt[12:14] != b"\x08\x00" or pkt[23] != 6: continue      # IPv4 + TCP only
    ihl = (pkt[14] & 0xF) * 4; tcp = pkt[14 + ihl:]
    sport, dport = struct.unpack("!HH", tcp[:4]); flags = tcp[13]
    payload = caplen - 14 - ihl - (tcp[12] >> 4) * 4
    key = tuple(sorted([sport, dport]))
    f = flows.setdefault(key, {"pkts": 0, "bytes": 0, "syn": None, "synack": None, "rst": False})
    f["pkts"] += 1; f["bytes"] += payload
    if flags & 0x12 == 0x02: f["syn"] = t
    elif flags & 0x12 == 0x12: f["synack"] = t
    if flags & 0x04: f["rst"] = True
for key, f in flows.items():
    rtt = f"{(f['synack'] - f['syn']) * 1000:.3f} ms" if f["syn"] and f["synack"] else "no SYN-ACK"
    print(f"ports {key}: {f['pkts']} packets, {f['bytes']} payload bytes, handshake {rtt}, reset={f['rst']}")
```

```text
$ python3 pcapstat.py demo.pcap
ports (8081, 57450): 12 packets, 213 payload bytes, handshake 0.283 ms, reset=False
ports (8082, 43270): 2 packets, 0 payload bytes, handshake no SYN-ACK, reset=True
```

213 bytes is 75 (request) plus 112 (response headers) plus 26 (body), matching the `tcpdump` output above. The second flow is the refused connection: a SYN and a reset, no handshake. Reading code like this once makes every Wireshark field less mysterious.

**Decrypting your own TLS with a key log.** A capture of HTTPS shows only encrypted records. To read your *own* traffic, ask the client to write the session secrets to a file and give that file to Wireshark. The convention is the `SSLKEYLOGFILE` environment variable, honoured by Firefox, Chrome and curl builds using OpenSSL or similar libraries, and by Python through `ssl.SSLContext.keylog_filename`. I tested the Python way against `example.com`, and printed only the label of each line, never the secrets:

```python
import ssl, socket, collections
ctx = ssl.create_default_context(); ctx.keylog_filename = "keys.log"
with socket.create_connection(("example.com", 443)) as s, ctx.wrap_socket(s, server_hostname="example.com") as t:
    t.sendall(b"GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n"); t.recv(100)
    print(t.version())
print(dict(collections.Counter(l.split()[0] for l in open("keys.log"))))
```

```text
TLSv1.3
{'#': 1, 'SERVER_HANDSHAKE_TRAFFIC_SECRET': 1, 'EXPORTER_SECRET': 1, 'SERVER_TRAFFIC_SECRET_0': 1, 'CLIENT_HANDSHAKE_TRAFFIC_SECRET': 1, 'CLIENT_TRAFFIC_SECRET_0': 1}
```

The file holds one line per secret for the TLS 1.3 session. In Wireshark, set *Preferences, Protocols, TLS, (Pre)-Master-Secret log filename* to this file, or pass it to `tshark` with `-o tls.keylog_file:keys.log` (in older Wireshark releases the preference was named `ssl.keylog_file`). The same capture then shows decrypted HTTP/2 or HTTP/1.1 inside the TLS records. Note that the macOS system `curl` used here is built on Apple's TLS library and did not write a key log, while Python's `ssl` did.

> **Pitfall:** Forgetting that a key log is a **skeleton key**. Anyone holding both the capture and the key log can read those sessions. Use a throwaway file, delete it when finished, and never commit it or attach it to a ticket. The method works on your own clients; you cannot use it to read other people's traffic, and you must not try.

> **Pitfall:** Trusting coloured rows blindly. Wireshark's "retransmission" or "out of order" flags are inferences from one capture point; if the capture was taken on a sender with offload, or the packet was dropped before the capture point, the flag can be wrong or missing.

> **Tip:** Right-click a field in the details pane and choose *Apply as Column* to add things like `tcp.stream`, `frame.time_delta_displayed` or `tls.handshake.extensions_server_name` to the list. A well-chosen set of columns makes a 10,000-packet file readable.

::: deeper
**Reassembly and dissectors.** Wireshark chooses a decoder (dissector) by port and by heuristics. If a service runs on an unusual port (for example HTTP on 8081), use *Analyze, Decode As*. TCP reassembly joins segments into messages; turn it off when you need to see the packets as they were.

**Things Wireshark infers.** `tcp.analysis.retransmission`, `duplicate_ack`, `zero_window`, `window_full` and `out_of_order` are computed by tracking sequence and acknowledgement numbers. A burst of duplicate ACKs (three triggers fast retransmit) means the receiver saw a gap; a zero window means the receiver's application is not reading. Recognising these four explains most "slow transfer" captures. Round-trip time per stream is estimated from data and ACK pairs (`tcp.analysis.ack_rtt`).

**Privacy and large files.** For big files, use `tshark` or `editcap` (shipped with Wireshark) to cut by time or count; use `-s` at capture time to limit size. Before sharing a file, consider removing payloads or using an anonymiser; sample captures meant for sharing (the Wireshark wiki hosts many) are the safe alternative for learning.

**Alternatives.** `tcpdump -r` plus `awk` for quick counts, Zeek for structured logs from a capture, `ngrep` for pattern matching, `termshark` for a terminal UI, and Stratoshark (from the Wireshark project) for system calls in cloud workloads. None were run here.

> **Interview:** "How would you investigate a slow file transfer using a capture?" Filter to the stream, open the TCP stream graphs and Expert Information. Look for retransmissions and duplicate ACKs (packet loss), a zero or shrinking window (slow receiver), long gaps before the server responds (application latency), and the handshake and ACK round-trip times (distance). Each pattern points at a different owner: network, receiver application, server application, or geography.

> **Interview:** "How can you inspect HTTPS traffic of your own application?" Use a key log: set `SSLKEYLOGFILE` (or configure the TLS library to write one), capture the traffic, and load the log file in Wireshark's TLS preferences. Alternatively, put an intercepting proxy in the path with a certificate you trust for testing. Both work only on clients you control.
:::

::: check
?? What is the difference between a capture filter and a display filter?
A capture filter is BPF, applied while recording, and discards packets for good. A display filter is Wireshark's own syntax, applied to an already recorded file, and can be changed at any time.

?? Why does a TLS 1.3 capture need a key log to be readable, even if you know the server's private key?
TLS 1.3 uses ephemeral key exchange (forward secrecy), so the session keys cannot be derived from the server's long-term key; the client or server must export the per-session secrets.

?? In `tshark`, what is the difference between `-f` and `-Y`?
`-f` is the capture (BPF) filter used on a live capture; `-Y` is the display filter applied when reading or after capture.
:::

::: resources
- Video: [Chris Greer: How to DECRYPT HTTPS Traffic with Wireshark](https://www.youtube.com/watch?v=5qecyZHL-GU) · key log walk-through
- Video: [Chris Greer: Troubleshooting with Wireshark, Analyzing TCP Resets](https://www.youtube.com/watch?v=t5OJephyw8I) · a reset hunt
- Video: [Chris Greer: 3 Tips for Wireshark Beginners](https://www.youtube.com/watch?v=Ch7wbgK6xb4) · columns, profiles and filters
- Docs: [Wireshark User's Guide](https://www.wireshark.org/docs/wsug_html_chunked/) · the free, complete manual
- Docs: [Wireshark display filter reference](https://www.wireshark.org/docs/dfref/) · every field by protocol
- Docs: [Wireshark wiki: TLS](https://wiki.wireshark.org/TLS) · key logs and decryption settings
- Lab: [Wireshark wiki: Sample Captures](https://wiki.wireshark.org/SampleCaptures) · public files safe to practise on
:::

### Measuring performance: iperf3, latency percentiles and bandwidth tests

::: plain
Measuring a network is like testing a road. You can ask "how many cars fit per hour?" (bandwidth) and "how long does one car take?" (latency), and the honest answer to the second is not one number but a spread: most cars take 10 minutes, a few take 30. Reporting only the average hides the unlucky drivers, and those are the ones who complain. A good test also checks the right road: a test on an empty private lane tells you nothing about the motorway.
:::

**Bandwidth, latency and the product of the two.** **Bandwidth** (or throughput) is how much data per second the path carries, in bits per second. **Latency** is how long one packet (or one request) takes. **Loss** is the share of packets dropped. **Jitter** is the variation of latency. TCP couples them: one connection can carry at most one *window* of data per round trip, so throughput is at most window divided by round-trip time. With a 64 KB window and a 50 ms round trip: 65,535 bytes times 8 is 524,280 bits, divided by 0.05 s is about 10.5 Mbit/s, however fast the link. Modern TCP scales the window, but the principle explains why long, fat paths (high bandwidth, high delay) need large buffers, multiple streams or tuning. The amount that must be in flight to fill a path is the **bandwidth-delay product**: 1 Gbit/s times 50 ms is 6.25 MB.

**iperf3.** `iperf3` is the standard tool to measure the TCP and UDP throughput between two machines you control. One side runs a server, the other a client. It was not installed here, so these are the documented commands, shown without output:

```bash
iperf3 -s                       # on the server (listens on TCP port 5201 by default)
iperf3 -c SERVER -t 10          # client: send for 10 seconds, report each second
iperf3 -c SERVER -t 10 -R       # reverse: the server sends (tests the other direction)
iperf3 -c SERVER -t 10 -P 4     # four parallel streams
iperf3 -c SERVER -u -b 100M     # UDP at 100 Mbit/s: reports loss and jitter
```

Test both directions (they can differ), try several parallel streams (one stream may be limited by window size or a single core), and run it long enough to get past slow start. Run it only between machines you own: `iperf3` floods the path on purpose. Its result is the *capacity of the path for that test*, not what your application will see.

**Test the right thing.** Here is a deliberate example of measuring the wrong road. I wrote a Python program that sends 1 GB between two sockets on the same Mac over the loopback interface and divides bytes by time:

```python
import socket, threading, time
N = 1_000_000_000            # bytes to send
srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen()
port = srv.getsockname()[1]
def sink():
    c, _ = srv.accept()
    got = 0
    while got < N:
        b = c.recv(1 << 20)
        if not b: break
        got += len(b)
    c.sendall(b"k")                  # tell the sender we have everything
threading.Thread(target=sink, daemon=True).start()
cli = socket.create_connection(("127.0.0.1", port))
chunk = b"x" * (1 << 20)
t0 = time.perf_counter()
sent = 0
while sent < N:
    cli.sendall(chunk); sent += len(chunk)
cli.recv(1)                      # wait for the sink's acknowledgement
dt = time.perf_counter() - t0
print(f"{sent * 8 / dt / 1e9:.1f} Gbit/s over loopback in {dt:.2f} s")
```

```text
58.5 Gbit/s over loopback in 0.14 s
60.2 Gbit/s over loopback in 0.13 s
```

Two runs gave about 60 Gbit/s. That number says nothing about any network: no cable, no router, no loss, only the kernel copying memory. Measurements on loopback (or between containers on one host) test the CPU and the kernel; they are useful for checking software overhead and useless for capacity planning. A test is valid only if it crosses the path you care about, with traffic that looks like your workload, at the time of day you care about.

**Latency: use percentiles.** A **percentile** is the value below which a given share of the measurements fall: p50 (the median) is the typical case, p90 means 90% were faster, p99 means 99% were faster. Averages hide tails, and tails are what users feel, because one page or one job makes many requests and is as slow as its slowest one.

To show this with real numbers I built a small lab (described in the case studies) of four containers on private Docker networks, and used `tc netem` (Linux traffic control, with a network emulator) on the router to add delay and loss on purpose. Then I made 100 HTTPS requests to a small file through it, recorded `time_total` for each, and computed percentiles with this script:

```python
import sys, statistics
xs = sorted(float(l) * 1000 for l in sys.stdin if l.strip())
def p(q): return xs[min(len(xs) - 1, int(q / 100 * len(xs)))]
print(f"n={len(xs)} min={xs[0]:.1f} p50={p(50):.1f} p90={p(90):.1f} p99={p(99):.1f} max={xs[-1]:.1f} mean={statistics.mean(xs):.1f} ms")
```

The emulation was one command on the router container, and removing it one more:

```bash
tc qdisc add dev eth0 root netem delay 20ms 5ms          # 20 ms delay, plus or minus 5 ms of jitter
tc qdisc add dev eth0 root netem delay 20ms 5ms loss 2%  # the same with 2% random loss
tc qdisc del dev eth0 root                               # remove the emulation
```

```text
clean:            n=100 min=1.7  p50=1.8  p90=1.9   p99=2.5    max=2.5    mean=1.8 ms
delay 20ms:       n=100 min=56.1 p50=75.6 p90=83.2  p99=86.8   max=86.8   mean=75.4 ms
delay + 2% loss:  n=100 min=58.9 p50=77.0 p90=113.6 p99=1381.3 max=1381.3 mean=119.7 ms
```

[[fig:nettools_percentiles]]

Read the third line. The median barely moved (77 ms against 75.6 ms), but the p99 jumped to 1.38 seconds and the mean (119.7 ms) described nobody: no request actually took 120 ms. The slow ones were dropped packets waiting for a TCP retransmission timer. With 2% loss on each direction and several packets per request, a few requests lose a critical packet and wait more than a second. A dashboard showing only the mean would have looked mild. (With only 100 samples, p99 is the maximum, a weak estimate; use thousands of samples for real work.) The delay is per direction on the router's egress, so the ping-pong of a TLS handshake pays it several times, which is why 20 ms of emulated delay made requests take about 75 ms.

**Other tools.** `ping` gives latency and jitter for ICMP only. `curl -w` gives per-request phases. For servers, load generators such as `wrk`, `hey`, `ab` and `k6` measure requests per second and latency under concurrent load (none were run here). Browsers' developer tools show the timing waterfall. Public speed-test sites measure the path to one of their servers, at a moment, using many streams; they are a quick check, not proof of your application's path.

> **Pitfall:** Comparing a result from one tool setting with another. The same link shows different numbers with one stream or eight, with TCP or UDP, with a long or short test, and at different hours. Record the command line, the direction and the time with every result.

> **Pitfall:** Reporting only the average. Report p50, p95 or p99 and the maximum, with the sample size, and state what was measured (connection time, time to first byte, full request).

> **Tip:** For a baseline, measure when things are healthy and keep the numbers. "200 ms is slow" means little; "it was 40 ms last Tuesday" means everything.

::: deeper
**Coordinated omission.** A load tester that waits for each response before sending the next hides queueing: when the server stalls for a second, the test stops sending, so only one slow sample is recorded instead of the hundreds that real users would have suffered. Good tools send at a fixed schedule and account for the delay. Gil Tene's talk "How NOT to Measure Latency" (linked below) explains it well.

**Tail latency at scale.** If a request fans out to 100 backends and each is slow 1% of the time, most user requests hit at least one slow backend. This is the argument of the paper "The Tail at Scale" (Dean and Barroso, Google), and it is why p99 matters more as systems get more distributed. It is also why data engineers see stragglers in Spark stages: the job is as slow as its slowest task.

**What bandwidth tests do not see.** TCP congestion control (CUBIC by default on Linux, BBR as an option) shapes throughput; a shallow buffer causes loss under a burst, a deep buffer causes **bufferbloat**, where the queue fills and latency under load shoots up. Test latency *while* a transfer runs (`iperf3` in one window, `ping` in another) to see it. Wi-Fi adds its own variable delay and loss.

**Measuring bandwidth for cloud.** Instance types have network caps, often with a burst allowance that runs out; a short test can overstate sustained speed. Traffic to the same zone, another zone, another region and the internet has different limits and prices. Flow logs and provider metrics show actual usage; a synthetic test shows the possible.

> **Interview:** "Why not use the average latency?" Because the distribution has a long tail, and an average blends fast and slow requests into a number that matches neither. Users and downstream services experience the slow ones, and systems that fan out to many backends meet the slowest almost every time. Report percentiles (p50, p95, p99) and the maximum.

> **Interview:** "Throughput on a 1 Gbit/s link with 100 ms latency is only 5 Mbit/s for one transfer. Why, and what do you do?" The single TCP connection is limited by its window: throughput is at most window divided by round-trip time. Check the window scaling and buffer sizes, use parallel streams, or use a protocol designed for long paths; also check for loss, which collapses TCP's window.
:::

::: check
?? Why is a 60 Gbit/s result from a test over the loopback interface useless for capacity planning?
It never touches a network card or a cable; it measures the CPU and the kernel copying memory. Only a test across the real path shows what the path can carry.

?? A service shows a mean response time of 120 ms and a p99 of 1.4 s. Which number describes the user experience better?
Neither alone: the median (p50) shows the typical request and the p99 shows the unlucky ones. The mean often describes no actual request, and the tail is what triggers timeouts and complaints.

?? What limits the throughput of a single TCP connection on a long path?
Its window size divided by the round-trip time (and loss, which shrinks the window). More bandwidth does not help if the window is small.
:::

::: resources
- Video: [Learn Linux TV: How to Test Your Network Speed on Linux with iPerf3](https://www.youtube.com/watch?v=kGaD6KwyihA) · setup and reading results
- Video: [Gil Tene: How NOT to Measure Latency (Strange Loop)](https://www.youtube.com/watch?v=lJ8ydIuPFeU) · percentiles, coordinated omission and honest measurement
- Article: [The Tail at Scale (Dean and Barroso, Google)](https://research.google/pubs/the-tail-at-scale/) · why the slow few dominate large systems
- Docs: [iperf3 documentation](https://software.es.net/iperf/) · options and use cases from its maintainers
- Docs: [Linux man page: tc-netem(8)](https://man7.org/linux/man-pages/man8/tc-netem.8.html) · delay, loss and reordering emulation for tests
- Article: [Cloudflare Learning Center: What is latency?](https://www.cloudflare.com/learning/performance/glossary/what-is-latency/) · latency versus bandwidth in plain words
- Book: [High Performance Browser Networking by Ilya Grigorik](https://hpbn.co/) · free online; latency, TCP and TLS effects on real pages
:::

### Monitoring networks: SNMP, flow data, Prometheus and synthetic checks

::: plain
Troubleshooting is what you do after the alarm; monitoring is the alarm and the flight recorder. A good setup answers three questions without a human looking: is the service working right now (a robot keeps trying it), how much traffic and how many errors are there (counters), and who was talking to whom when it broke (flow records). The art is in choosing what should wake someone up: pain that users feel, not every twitch of a graph.
:::

**Four kinds of signal.**

| Signal | Answers | Examples |
|---|---|---|
| **Synthetic checks** (probes) | "Does it work from the outside, right now?" | An HTTP request every 30 s from several places; a DNS lookup; a certificate expiry check |
| **Device and host counters** | "How busy is it, and is it erroring?" | SNMP interface counters, `node_exporter` network metrics, TCP retransmits, conntrack usage |
| **Flow records** | "Who talked to whom, and how much?" | NetFlow, IPFIX, sFlow, cloud VPC flow logs |
| **Packets and logs** | "What exactly happened?" | Targeted captures, proxy and load balancer logs, DNS logs |

Google's site reliability book names four "golden signals" for any service: **latency**, **traffic**, **errors** and **saturation** (how full the most constrained resource is). They map neatly onto networks: latency is the percentile round trip or request time, traffic is bits and requests per second, errors are drops, resets and failed probes, and saturation is link utilisation, connection table usage, ephemeral ports or queue depth.

**Synthetic checks.** A probe behaves like a user and records success and timing. Below is a small Python probe I wrote and ran against a toy web server on `127.0.0.1:8765` and a port where nothing listens (`8766`). It measures DNS, TCP connect and the HTTP request separately, prints one JSON line per target, and exits non-zero if any check failed, which is all a scheduler or alerting system needs:

```python
import json, socket, sys, time, urllib.request, urllib.error

def probe(url, host, port, slow_ms=200):
    out = {"url": url, "ok": False}
    t0 = time.perf_counter()
    try:
        socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        out["dns_ms"] = round((time.perf_counter() - t0) * 1000, 1)
        t1 = time.perf_counter()
        socket.create_connection((host, port), timeout=2).close()
        out["connect_ms"] = round((time.perf_counter() - t1) * 1000, 1)
        t2 = time.perf_counter()
        with urllib.request.urlopen(url, timeout=3) as r:
            out["status"] = r.status
            r.read()
        out["http_ms"] = round((time.perf_counter() - t2) * 1000, 1)
        out["ok"] = out["status"] == 200 and out["http_ms"] < slow_ms
    except (OSError, urllib.error.URLError) as e:
        out["error"] = type(e).__name__ + ": " + str(getattr(e, "reason", e))
    return out

bad = 0
for url, host, port in [("http://127.0.0.1:8765/", "127.0.0.1", 8765), ("http://127.0.0.1:8766/", "127.0.0.1", 8766)]:
    r = probe(url, host, port)
    print(json.dumps(r))
    bad += not r["ok"]
sys.exit(1 if bad else 0)
```

```text
{"url": "http://127.0.0.1:8765/", "ok": true, "dns_ms": 1.5, "connect_ms": 0.2, "status": 200, "http_ms": 13.1}
{"url": "http://127.0.0.1:8766/", "ok": false, "dns_ms": 0.0, "error": "ConnectionRefusedError: [Errno 61] Connection refused"}
exit=1
```

Note how the failing probe says *where* it failed: DNS worked, then the connection was refused. A probe that only returns "failed" wastes the first ten minutes of the incident.

In production use a maintained prober instead of your own script. The Prometheus **blackbox exporter** runs HTTP, TCP, ICMP and DNS probes on request and exposes metrics such as `probe_success`, `probe_duration_seconds`, `probe_http_status_code` and `probe_ssl_earliest_cert_expiry`. It is not installed here, so the following is documented configuration, not something I ran:

```yaml
# blackbox.yml
modules:
  http_2xx:
    prober: http
    timeout: 5s
    http:
      preferred_ip_protocol: ip4

# prometheus.yml (scrape section)
scrape_configs:
  - job_name: blackbox-http
    metrics_path: /probe
    params: {module: [http_2xx]}
    static_configs:
      - targets: ['https://example.com/']
    relabel_configs:
      - source_labels: [__address__]
        target_label: __param_target
      - source_labels: [__param_target]
        target_label: instance
      - target_label: __address__
        replacement: 127.0.0.1:9115     # where the blackbox exporter listens
```

The relabelling turns each target into a query parameter of the exporter, a pattern that confuses newcomers but is the documented one.

**Counters: SNMP and host metrics.** **SNMP** (Simple Network Management Protocol) is how switches, routers, firewalls and printers expose counters and state. Each value has an **OID** (object identifier, a dotted number path) defined in a **MIB** (a catalogue). The useful ones live in the standard interface table: `ifHCInOctets` and `ifHCOutOctets` (64-bit byte counters, `1.3.6.1.2.1.31.1.1.1.6` and `.10`), `ifInErrors`, `ifInDiscards` and `ifOperStatus`. Counters only grow; a monitoring system reads them every 30 to 60 seconds and computes the rate (bytes now minus bytes before, divided by seconds, times 8 for bits per second). Use the 64-bit counters: a 32-bit counter wraps in under a minute on a 1 Gbit/s link at full speed.

SNMP versions 1 and 2c authenticate with a **community string** sent in clear text, which is a password anyone on the path can read and which is often left as `public`; SNMPv3 adds real authentication and encryption. Use v3 and restrict who may query. Example commands (net-snmp tools, not installed here, so shown without output; the user name and secrets are placeholders):

```bash
snmpget  -v3 -l authPriv -u monitor -a SHA -A 'AUTH_SECRET' -x AES -X 'PRIV_SECRET' 192.0.2.1 1.3.6.1.2.1.1.3.0   # sysUpTime
snmpwalk -v3 -l authPriv -u monitor -a SHA -A 'AUTH_SECRET' -x AES -X 'PRIV_SECRET' 192.0.2.1 1.3.6.1.2.1.31.1.1.1.6  # ifHCInOctets per interface
```

On Linux hosts and containers, Prometheus `node_exporter` publishes network counters such as `node_network_receive_bytes_total`, `node_network_receive_errs_total`, `node_network_transmit_drop_total`, TCP retransmissions (`node_netstat_Tcp_RetransSegs`) and, when the conntrack collector is available, `node_nf_conntrack_entries` against `node_nf_conntrack_entries_limit`. For network devices, the Prometheus `snmp_exporter` translates SNMP into metrics. On Google Cloud, Cloud Monitoring and VPC metrics play the same role. For rates, use the query function `rate(...)`, and for saturation use a ratio, for example conntrack entries divided by its limit.

**Flow data.** A **flow** is a summary of a conversation: source and destination address and port, protocol, bytes, packets, start and end time, and (in cloud logs) whether it was accepted or rejected. **NetFlow** (Cisco, versions 5 and 9), its standard successor **IPFIX** (RFC 7011) and **sFlow** (which samples packets rather than tracking every flow) are exported by routers, switches and firewalls to a collector. Cloud equivalents are VPC Flow Logs on Google Cloud and AWS. Flows answer "which host is sending 2 TB to the internet?", "who is talking to the database?" and "what did the rejected traffic look like?", with no payloads, so they are cheap and lower risk than captures. They are also the main raw material for security detection, which later sections use. Flow logs are sampled and delayed by minutes, so they are for investigation and trends, not for second-by-second alarms.

**What to alert on.** Page people for symptoms users feel, and keep cause-level signals as dashboards or tickets.

| Alert | Why it is worth waking someone |
|---|---|
| Synthetic check fails from two or more locations for 2 to 5 minutes | The service is down or unreachable for users |
| p99 latency above its objective for 10 minutes | Users are slow, even if nothing is down |
| Error rate (5xx, resets, failed DNS) above a threshold | A dependency or path is failing |
| TLS certificate expires in under 14 days | It will become an outage; cheap to prevent |
| Link, NAT or connection-table usage above 80% and rising | Saturation is coming; fix before it drops packets |
| Interface errors or discards growing | A cable, duplex, MTU or queue problem |

Use a **duration** (`for: 5m`) so one lost probe does not page anyone, alert on a ratio or rate rather than a raw count, and attach a link to the runbook. Measure *from outside* the thing you monitor: a monitor on the same host as the service dies with it.

> **Pitfall:** Alerting on a single ping loss or on one hop in a traceroute. Those are noisy, rarely user-visible and teach people to ignore the pager. Alert on the outcome (can a user do the thing) and on saturation that predicts failure.

> **Pitfall:** Leaving SNMP v2c with the community `public` reachable from untrusted networks. It leaks device details, and write-enabled communities have led to device takeovers. Use v3, restrict sources by firewall, and disable SNMP where it is not used.

> **Tip:** Keep one tiny dashboard per service with the four golden signals. When something breaks, you want the answer to "what changed?" on one screen.

::: deeper
**Pull or push.** Prometheus pulls (scrapes) metrics from targets, which makes "is the target alive" a built-in signal (`up`). SNMP polling is pull as well; flow export and syslog are push. Pull models need network access to every target, which matters across firewalls and in Kubernetes.

**Counters and rates.** Rate calculations must handle counter resets (device reboot). Prometheus `rate()` does; a hand-written script must too. Averages over long windows hide bursts: a link showing 40% utilisation averaged over 5 minutes can be at 100% in one-second bursts and dropping packets. For microbursts look at drop counters and queue metrics, not just utilisation.

**Cardinality and cost.** Flow logs and per-connection metrics can generate enormous volumes. Sample, aggregate, and keep detail for a short time. Cloud flow logs are billed per volume.

**Tracing the path.** Synthetic traceroutes or `mtr` reports taken every few minutes, stored with a timestamp, let you answer "was the path different when it broke?" after the event. Services such as RIPE Atlas and commercial path-monitoring products do this from many vantage points.

**Security view.** The same data feeds detection: a host suddenly contacting thousands of addresses, beaconing at fixed intervals, large uploads at night, DNS queries to strange names. Monitoring the network for threats is taken up in the later sections on security operations.

> **Interview:** "What would you monitor for a network-dependent service?" The four golden signals: latency percentiles and error rates from synthetic and real requests, traffic volume, and saturation (bandwidth, connection tables, ephemeral ports, queue drops). Add certificate expiry and DNS resolution checks, alert on symptoms with a duration, and keep cause-level metrics on dashboards.

> **Interview:** "Why is SNMP v2c considered weak?" Its only authentication is a shared community string sent in clear text, with no encryption, so anyone who can sniff the traffic or guess the string can read (and sometimes write) device data. SNMPv3 provides per-user authentication and encryption.
:::

::: check
?? Why should synthetic checks run from outside the service they monitor?
A monitor on the same host, network or availability zone fails with it and reports nothing. An external probe sees what users see, including DNS, routing and certificate problems.

?? What is the difference between NetFlow/IPFIX data and a packet capture?
Flow records are summaries (addresses, ports, bytes, times), small and cheap, with no payload. A capture holds the actual packets and is large and sensitive, but shows exactly what happened.

?? Why use 64-bit interface counters from SNMP?
A 32-bit byte counter wraps around in under a minute at 1 Gbit/s line rate, making rate calculations wrong; the 64-bit counters wrap effectively never.
:::

::: resources
- Video: [NetworkChuck: What is SNMP?](https://www.youtube.com/watch?v=_ZdeEQ8BeJk) · the protocol, OIDs and MIBs explained simply
- Video: [Tech on Target: Prometheus Blackbox Exporter Demo/Lab Tutorial](https://www.youtube.com/watch?v=wtEksl387MY) · probing HTTP endpoints step by step
- Video: [Epic Networks Lab: How does NetFlow (IPFIX) work?](https://www.youtube.com/watch?v=IhJwbrpHxqM) · flow export and collection
- Article: [Google SRE book: Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) · the four golden signals and alerting philosophy
- Docs: [Prometheus blackbox exporter](https://github.com/prometheus/blackbox_exporter) · probers, modules and metrics
- Spec: [RFC 7011: IPFIX protocol specification](https://www.rfc-editor.org/rfc/rfc7011) · the flow export standard
- Docs: [Google Cloud: VPC Flow Logs](https://cloud.google.com/vpc/docs/flow-logs) · what cloud flow records contain and cost
:::

### Case studies: five classic network faults diagnosed end to end

::: plain
These are five faults that turn up again and again, each one reproduced here in a small lab so you can see the evidence, not only read about it. In each case the symptom is vague ("it hangs", "it is slow", "it times out"), and the method from the start of this section turns it into a precise cause with a tool that proves it.
:::

**The lab.** Four throwaway containers built from the local Linux image, on three private Docker networks created with `--internal` (so they have no route outside): a client, two routers and a server, with the middle link set to an MTU of 1400. The container and network names all began with `nettools`, and I removed every one of them when I had finished. Addresses are private Docker ranges and safe to show. The server ran `openssl s_server` to serve a small page and a 300,000-byte file over TLS; the client used `curl`.

[[fig:nettools_lab]]

```bash
docker network create --internal --subnet 10.231.1.0/24 nettools-a
docker network create --internal --subnet 10.231.3.0/24 nettools-c
docker network create --internal --subnet 10.231.2.0/24 nettools-b
# four containers with --cap-add NET_ADMIN; routers also --sysctl net.ipv4.ip_forward=1
# routes: client and server default via their router; r1 and r2 route to each other's side
docker exec nettools-r1 ip link set eth1 mtu 1400     # the middle link, both ends
docker exec nettools-r2 ip link set eth0 mtu 1400
```

**Case 1: the MTU black hole**

**Symptom.** Small things work, big things hang. **Background.** The **MTU** (maximum transmission unit) is the largest packet a link carries; the **MSS** (maximum segment size) is the TCP payload a sender puts in one packet. Hosts learn the smallest MTU on the path by **path MTU discovery** (PMTUD): a packet too big for a link is dropped and the router sends back ICMP "fragmentation needed" (type 3 code 4), and the sender shrinks its packets. If a firewall blocks those ICMP messages, the sender never learns and keeps sending packets that die silently: a **black hole**.

**Reproduce.** First, with ICMP allowed, a request over the 1400-byte link works, and the server has learned the smaller size, which `ip route get` shows as a cached exception:

```text
$ docker exec nettools-srv ip route get 10.231.1.10
10.231.1.10 via 10.231.2.2 dev eth0 src 10.231.2.10 uid 0
    cache expires 599sec mtu 1400
```

Then I dropped those ICMP errors on both routers, cleared the learned sizes (by deleting and re-adding each host's default route), and repeated the request with `curl -w` timers:

```bash
iptables -A OUTPUT -p icmp --icmp-type fragmentation-needed -j DROP    # on both routers
```

```text
# default curl: the first flight is a 1546-byte ClientHello (post-quantum key share)
tls=0.000000 code=000 bytes=0 total=4.003451        # curl exit code 28 (timeout)

# force a small hello (--curves P-256), ask for the 300 KB file
tls=0.002088 code=000 bytes=0 total=4.003045        # handshake done in 2 ms, then silence

# same small hello, a 282-byte page
tls=0.002247 code=200 bytes=282 total=0.002390      # works
```

Two variants of the same fault. In the first, the TLS handshake never completes, because the client's opening message, at 1546 bytes, is too big to fit in one 1400-byte packet and the second half is lost. (This is a real, current trap: post-quantum key shares make ClientHello messages larger than one packet.) In the second, the handshake (small packets) succeeds and small replies work, but a large download stalls as soon as the server sends a full-sized packet. "TLS connects, big response hangs" is the textbook signature.

**Prove it.** The router's drop counter shows the ICMP messages it tried to send and dropped, and the server sees only part of the client's data:

```text
$ docker exec nettools-r1 iptables -L OUTPUT -n -v
Chain OUTPUT (policy ACCEPT ...)
 pkts bytes target  prot opt in out source      destination
   15  8640 DROP    icmp --  *  *   0.0.0.0/0   0.0.0.0/0    icmptype 3 code 4
```

On the server, `ss -tin` showed the half-open connection with `data_segs_in:1` and `rcv_ooopack:2`: one data segment arrived and later ones arrived out of order with a gap. A size test finds the limit from the client: with `ping -D -s SIZE` on a Mac (or `ping -M do -s SIZE` on Linux) the largest size that passes, plus 28 bytes of headers, is the path MTU.

**Fix.** Best: allow ICMP type 3 code 4 (and for IPv6, ICMPv6 "packet too big"). If you cannot, clamp the MSS on the routers so TCP never sends packets that are too big; I confirmed both:

```bash
iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
```

```text
tls=0.002199 code=200 bytes=300000 total=0.002635      # with MSS clamping, ICMP still blocked
tls=0.002388 code=200 bytes=300000 total=0.002841      # with ICMP allowed again
```

**Where it happens in real life:** VPNs and tunnels (an extra header lowers the MTU), PPPoE links (1492), cloud overlays, Kubernetes networks with encapsulation, and firewalls that "block all ICMP".

**Case 2: the DNS timeout**

**Symptom.** Everything is slow to start: connections, package installs, API calls; a few seconds to half a minute before the first byte. **Hypothesis.** A resolver in `resolv.conf` does not answer, so each lookup waits for the timeout before trying the next.

**Reproduce.** I started a container whose only nameserver was `192.0.2.53`, a documentation address that answers nothing, and timed `getent hosts example.com` (which uses the C library resolver, as most programs do). Then I changed the resolver options and added a working second server:

```text
# default options, dead resolver only
rc=2 default: 20029 ms
# options timeout:1 attempts:1
rc=2 timeout1/attempts1: 2003 ms
# first server dead, second (a public resolver) alive, timeout:1 attempts:1
second server answers: 1008 ms
```

`curl` in the same container reported `Could not resolve host: example.com` after about 9.9 seconds. The exact numbers depend on the library and the options (the glibc defaults are a 5-second timeout and 2 attempts per server, and a lookup may ask for both IPv4 and IPv6 addresses); the pattern is what matters: a dead resolver costs seconds on every lookup, and the second server only helps after the first has timed out.

**Prove it.** `curl -w` shows `time_namelookup` carrying the delay. `dig @192.0.2.53 example.com +time=1 +tries=1` reports `connection timed out; no servers could be reached`, and the same query against a working resolver answers in milliseconds. In a capture you would see the same query sent repeatedly with no answer.

**Fix.** Repair or replace the resolver; list a working one first; keep `timeout` and `attempts` sensible; use a local caching resolver. In Kubernetes, check the cluster DNS service and the `ndots` setting, which multiplies lookups for short names.

**Case 3: asymmetric routing**

**Symptom.** TCP connects, then nothing; some flows through a firewall work and others do not. **Background.** Replies do not have to return along the path the request took. That is fine for a plain router but fatal for a **stateful firewall**, which only allows a packet if it belongs to a connection it has seen in *both* directions.

**Reproduce.** I gave the server a second interface on the network between the routers, and a route that sent replies to the client directly through router 1, while requests still went through router 2. On router 2 I set a typical stateful policy: drop by default, accept established traffic, accept new TCP connections (SYN) and ICMP:

```bash
iptables -P FORWARD DROP
iptables -A FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A FORWARD -p tcp --syn -j ACCEPT
iptables -A FORWARD -p icmp -j ACCEPT
```

The paths for one connection:

```text
$ docker exec nettools-cli ip route get 10.231.2.10 | head -1
10.231.2.10 via 10.231.1.2 dev eth0 src 10.231.1.10 uid 0          # out through router 1, then router 2
$ docker exec nettools-srv ip route get 10.231.1.10 | head -1
10.231.1.10 via 10.231.3.2 dev eth1 src 10.231.3.10 uid 0          # back direct to router 1, bypassing router 2
```

The request timed out (`code=000 total=4.006834`, exit code 28). The evidence on each side is the proof:

```text
-- client: the connection looks open, but 1551 bytes (the ClientHello) are never acknowledged
State  Recv-Q Send-Q Local Address:Port  Peer Address:Port
ESTAB  0      1551   10.231.1.10:33682   10.231.2.10:4433
-- server: the handshake never completed
State     Recv-Q Send-Q Local Address:Port        Peer Address:Port
SYN-RECV  0      0      [::ffff:10.231.2.10]:4433 [::ffff:10.231.1.10]:33682
-- router 2 connection tracking: it saw the SYN and never a reply
tcp 6 117 SYN_SENT src=10.231.1.10 dst=10.231.2.10 sport=33682 dport=4433 [UNREPLIED] ...
-- router 2 firewall counters: the SYN passed, everything after it was dropped
Chain FORWARD (policy DROP 20 packets, 16680 bytes)
  2   120 ACCEPT  tcp  --  ... tcp flags:0x17/0x02
```

Read it together: the client got the server's SYN-ACK (it came back by the other router) and considers itself connected, but its ACK and data crossed router 2, whose table knows only a half-open connection, so the firewall dropped them. The server, which never received the final ACK, sits in `SYN-RECV`. With the firewall's default policy set to accept, the same asymmetric path worked (I tested that too), which shows the path itself was legal.

**Fix.** Make forward and return paths cross the same stateful device (fix routing, remove the stray route), or move state to a device that sees both directions. After I deleted the extra route on the server, the request returned `code=200 total=0.002710`. Asymmetry is common with multi-homed servers, cloud route tables, policy routing and VPNs; it is the reason to check both directions of the path.

**Case 4: NAT exhaustion**

**Symptom.** Intermittent timeouts and failed new connections under load, while existing ones work; the cause is on the NAT device, not in the service. **Background.** **NAT** (network address translation) lets many private hosts share addresses. The device keeps a **connection tracking** table (conntrack on Linux) mapping each private flow to a translated one, and for many-to-one translation (source NAT, or "masquerade") it must allocate a unique source port per flow to each destination. Two limits exist: the table size, and the ports available per translated address and destination (at most about 64,000 flows to one destination address and port from one public address).

**Look at it.** I turned on masquerading on router 2 for the client network, made one request, and looked at the table:

```bash
iptables -t nat -A POSTROUTING -s 10.231.1.0/24 -o eth1 -j MASQUERADE
conntrack -F        # start with an empty table
```

```text
$ docker exec nettools-r2 conntrack -L -p tcp
tcp 6 119 TIME_WAIT src=10.231.1.10 dst=10.231.2.10 sport=58664 dport=4433 src=10.231.2.10 dst=10.231.2.2 sport=4433 dport=58664 [ASSURED] mark=0 use=1
$ docker exec nettools-r2 conntrack -C
1
$ docker exec nettools-r2 cat /proc/sys/net/netfilter/nf_conntrack_max
262144
```

The first half of the line is the original direction (client to server); the second half is what the server's replies look like: they are addressed to `10.231.2.2`, the router, not the client. That rewriting is the NAT. The entry lingers in `TIME_WAIT` for 120 seconds (`nf_conntrack_tcp_timeout_time_wait`) after the flow ends, and established idle flows are kept for up to five days by default (`nf_conntrack_tcp_timeout_established` read 432000 seconds here), so a busy gateway can fill its table with dead flows.

**What exhaustion looks like.** I did not fill the table: the limit is a kernel-wide setting of the shared virtual machine and I did not change system settings. The documented signs are: the kernel log line `nf_conntrack: table full, dropping packet`, rising `drop` and `insert_failed` counters in `conntrack -S` (all zero in my lab), the ratio of `conntrack -C` to the maximum approaching 1, new connections timing out while old ones live on, and, for port exhaustion, many flows to one destination from one translated address failing intermittently.

```text
$ docker exec nettools-r2 conntrack -S | head -2
cpu=0   found=0 invalid=0 insert=0 insert_failed=0 drop=0 early_drop=0 error=0 search_restart=0 clash_resolve=0 chaintoolong=0
cpu=1   found=0 invalid=0 insert=0 insert_failed=0 drop=0 early_drop=0 error=0 search_restart=0 clash_resolve=0 chaintoolong=0
```

**Fix.** Watch utilisation (`node_nf_conntrack_entries / node_nf_conntrack_entries_limit`), raise the table size if memory allows, shorten timeouts for dead flows, reuse connections (HTTP keep-alive, connection pools) instead of opening one per request, add more translated addresses, or avoid NAT for heavy flows. In Kubernetes and on cloud NAT gateways, the same pattern appears as "SNAT port exhaustion" when many pods share a few addresses; the managed services publish port-allocation metrics and settings.

**Case 5: the TCP reset**

**Symptom.** A connection is established and then dies with "Connection reset by peer" (`curl` exit code 56), often at an odd moment: after an idle period, on a long request, or only through some path. **Background.** A **reset** (RST) tears a connection down at once, with no goodbye. Legitimate causes: the port is closed (a reset in reply to a SYN, as in the capture earlier), the application crashed or called close with unsent data, a server restarted, or a device in the middle forgot the connection (a load balancer or NAT device with an idle timeout) and answers the next packet with a reset. Illegitimate causes: a middlebox injecting resets to block traffic.

**Reproduce.** A toy server that reads the request and then closes with a zero linger time, which makes the operating system send a reset instead of a normal close:

```python
import socket, struct, threading
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(("127.0.0.1", 8771)); srv.listen()
def serve():
    c, _ = srv.accept()
    c.recv(1024)                                        # read the request...
    c.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    c.close()                                           # ...then close with linger 0: sends RST, not FIN
threading.Thread(target=serve, daemon=True).start()
```

```text
$ curl -sS http://127.0.0.1:8771/        # exit code 56
curl: (56) Recv failure: Connection reset by peer
```

**Tell resets apart.**

| What you see | Meaning |
|---|---|
| `[R.]` in reply to a SYN (capture), curl exit 7 | Nothing listens on the port, or a firewall rejects actively |
| RST after data was exchanged, curl exit 56 | The peer (or something in the middle) aborted the connection |
| Silence, retransmissions, curl exit 28 | Packets dropped; not a reset |

**Prove who sent it.** Capture on both ends with a filter like `tcp[tcpflags] & tcp-rst != 0`. If the RST has the server's address and arrives on the client but never appears in a capture on the server, a device in the middle forged it. Compare the IP TTL of the reset with that of normal packets from the server: a different TTL suggests another sender. If the server does send it, look at its logs (a crash, a worker restart, a timeout) and at the application's close behaviour.

**Fix.** Depends on the source: correct the port or the firewall rule, fix the application's shutdown, align idle timeouts (keep-alives shorter than the load balancer's idle timeout, or retry on reset for idempotent requests), or remove the device that interferes.

**Cleaning up.** Each container and network used above was named `nettools-...` and removed after the last command: `docker rm -f nettools-cli nettools-r1 nettools-r2 nettools-srv` and `docker network rm nettools-a nettools-b nettools-c`.

> **Pitfall:** Fixing the symptom's layer instead of the cause's. Raising the HTTP timeout in the case of an MTU black hole only makes the hang longer. The ladder and the counters tell you the layer; use them before editing configuration.

> **Tip:** For each of these, write the *test that would have caught it*: a probe with a large download, a resolver health check, a two-sided capture in the runbook, a conntrack ratio alert, a reset counter. Incidents are cheapest the second time.

::: deeper
**PMTUD and the modern internet.** ICMP "fragmentation needed" filtering is common enough that RFC 4821 (packetization-layer PMTUD) and RFC 8899 (DPLPMTUD) let transports probe the path size themselves, and Linux can enable black-hole detection for TCP with `net.ipv4.tcp_mtu_probing`. QUIC sets its packet size conservatively for the same reason. IPv6 routers never fragment, so ICMPv6 "packet too big" is essential and must not be blocked.

**Why DNS defaults are slow.** Resolver libraries try servers in order with timeouts, may try both address families, and walk `search` domains; `ndots:5` in Kubernetes turns one lookup into several. `resolv.conf` options such as `timeout`, `attempts`, `rotate` and `single-request` change this. Many environments run a local caching resolver so a failing upstream costs one wait, not one per process.

**Asymmetry is not always a fault.** Large networks use hot-potato routing, so forward and return paths differ by design. Reverse-path filtering (`rp_filter`, strict or loose) on Linux drops packets whose source would not be routed back out of the arriving interface; in this lab it was in the loose mode (value 2), which is why the asymmetric path itself worked. Strict mode (value 1) is another classic cause of "works one way only".

**NAT and connection tracking in nftables and the cloud.** `conntrack` is shared by `iptables` and `nftables`; flowtables can bypass it for fast paths. Cloud NAT services allocate ports per virtual machine and per destination, and document limits you can raise. UDP flows, including DNS, age out on much shorter timers.

**Resets and middleboxes.** Some stateful devices and censorship systems inject RSTs to both ends. The telltale signs are an RST with a different TTL or IP ID pattern from the peer's real packets, arriving faster than the peer could have answered. TCP keep-alives (`SO_KEEPALIVE`, with `tcp_keepalive_time`) keep idle flows alive in middlebox tables.

> **Interview:** "A site loads but large downloads or uploads hang. What is the likely cause and how do you confirm it?" Suspect a path MTU problem: ICMP "fragmentation needed" being blocked, a tunnel that lowers the MTU, or a wrong MTU on one link. Confirm with a do-not-fragment ping of increasing size to find the largest size that passes, and watch for the handshake succeeding and the transfer stalling. Fix by allowing ICMP, correcting the MTU or clamping the MSS.

> **Interview:** "Connections through a firewall sometimes hang after the SYN. What is your hypothesis?" Asymmetric routing with a stateful firewall: the SYN crosses the firewall, the SYN-ACK returns by another path, so the firewall never sees a reply and drops the rest of the flow. Check the routing in both directions, and the firewall's connection table for half-open entries.

> **Interview:** "What is the difference between 'connection refused', 'timed out' and 'reset by peer'?" Refused: the host answered a SYN with a reset, so nothing listens. Timed out: no reply at all, so packets or replies are dropped. Reset by peer: an established connection was aborted by the other end or by a device in between.
:::

::: check
?? Why does an MTU black hole show a working TLS handshake but a hanging large download?
Handshake packets are small and fit the link, while full-sized data packets exceed the path MTU and are dropped; because the ICMP "fragmentation needed" message is blocked, the sender never reduces its packet size.

?? A client shows `ESTAB` with unacknowledged data in `Send-Q`, and the server shows `SYN-RECV` for the same flow. What does it suggest?
The final ACK of the handshake (and the data) is not reaching the server, for example because a stateful firewall dropped it after seeing only one direction (asymmetric routing), or a filter drops non-SYN packets.

?? Name two ways to relieve conntrack table exhaustion on a NAT gateway.
Connection reuse (keep-alive, pooling) to reduce the number of flows, and shorter timeouts for dead flows; raising the table size (memory permitting) or spreading flows over more translated addresses also helps.
:::

::: resources
- Video: [Chris Greer: How TCP Works, MTU vs MSS](https://www.youtube.com/watch?v=XMcYwr-yJGA) · the mechanics behind case 1
- Video: [Chris Greer: AWS Went Down... It was DNS](https://www.youtube.com/watch?v=UjNQT63PLiQ) · DNS failure as a cause of wide outages
- Video: [Jeremy's IT Lab: Free CCNA, NAT (Part 1)](https://www.youtube.com/watch?v=2TZCfTgopeg) · NAT and PAT from the ground up
- Article: [Cloudflare blog: Path MTU discovery in practice](https://blog.cloudflare.com/path-mtu-discovery-in-practice) · black holes and fixes in a large network
- Article: [ipSpace.net: TCP MSS clamping, what is it and why do we need it](https://blog.ipspace.net/2013/01/tcp-mss-clamping-what-is-it-and-why-do/) · why clamping exists
- Docs: [Linux kernel: nf_conntrack sysctl reference](https://www.kernel.org/doc/html/latest/networking/nf_conntrack-sysctl.html) · table size and timeouts
- Spec: [RFC 1191: Path MTU Discovery](https://www.rfc-editor.org/rfc/rfc1191) · the original mechanism
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Walk the ladder | DNS `dig +short`, port `nc -vz`, TLS `openssl s_client -brief`, HTTP `curl -sv` |
| Refused or timeout? | Refused (curl 7) is a fast reset: nothing listens. Timeout (curl 28) is silence: dropped packets |
| Time each phase of a request | `curl -sS -o /dev/null -w 'dns=%{time_namelookup} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' URL` |
| Test one backend with the real name | `curl --resolve name:443:ADDRESS https://name/` |
| Query a chosen resolver | `dig @RESOLVER name +time=2 +tries=1` |
| Certificate facts | `openssl s_client ... \| openssl x509 -noout -subject -issuer -dates -ext subjectAltName` |
| Who listens on a port (Linux) | `ss -tlnp` |
| Who holds a port (macOS) | `lsof -nP -i :PORT` |
| Count or find stuck sockets | `ss -tan state close-wait`, `netstat -an -p tcp \| grep CLOSE_WAIT` |
| Path MTU test | `ping -D -s SIZE host` (macOS) or `ping -M do -s SIZE host` (Linux); add 28 bytes |
| Reading mtr | Loss that does not persist to the destination is ICMP rate-limiting |
| Live capture, one service | `sudo tcpdump -i IFACE -nn -w f.pcap 'host A and port P'` |
| Read a capture, refusals and starts only | `tcpdump -nn -r f.pcap 'tcp[tcpflags] & (tcp-syn\|tcp-rst) != 0'` |
| Capture filter vs display filter | `tcpdump` and `tshark -f` use BPF; Wireshark and `tshark -Y` use `tcp.port == 443` syntax |
| Decrypt your own TLS | `SSLKEYLOGFILE` (or Python `keylog_filename`), then the key log in Wireshark TLS settings |
| Bandwidth between two hosts you own | `iperf3 -s` then `iperf3 -c SERVER -t 10 -P 4` and `-R` |
| Report latency | p50, p95, p99 and max with the sample size, never only the mean |
| Emulate a bad network (test only) | `tc qdisc add dev eth0 root netem delay 20ms loss 2%` |
| What to page on | Failing external probe, p99 over objective, error rate, cert expiry, saturation |

### Practice

::: try
**1. Predict the diagnosis.** A colleague reports three failures from the same laptop. For each, say which rung of the ladder failed and what to try next. (a) `curl: (6) Could not resolve host`. (b) `curl: (7) Failed to connect ... Couldn't connect to server`. (c) `curl: (28) Connection timed out after 5001 milliseconds`.
:::

?? Answer to 1
(a) DNS: test with `dig @another-resolver name` and check the resolver settings and the spelling. (b) TCP, refused: the host answered, but nothing listens on that port or it is rejected; check `ss -tlnp` on the server, the port number and the bind address. (c) TCP, silence: packets are dropped; test the route with `traceroute`/`mtr`, check security groups and firewalls, and compare with a working client.

::: try
**2. Find the port conflict (typical interview task).** Start `python3 -m http.server 8765 --bind 127.0.0.1` in one terminal. In another, start the same command again and read the error, then find out which process holds the port and stop only that process. Use only loopback.
:::

?? A solution to 2

```bash
python3 -m http.server 8765 --bind 127.0.0.1 &       # first copy
python3 -m http.server 8765 --bind 127.0.0.1         # fails
# OSError: [Errno 48] Address already in use          (Errno 98 on Linux)
lsof -nP -iTCP:8765 -sTCP:LISTEN                     # shows COMMAND, PID and USER
kill PID                                             # replace PID with the number shown
```

On Linux use `ss -tlnp 'sport = :8765'` instead of `lsof`. Check the PID first so that you do not stop an unrelated process.

::: try
**3. Write a one-minute probe.** Extend the synthetic probe in this section so that it also records the TLS version and the days until certificate expiry for an HTTPS target, and exits 1 when fewer than 14 days remain. Test it on `example.com` only.
:::

?? A solution to 3

```python
import socket, ssl, time

def cert_days(host, port=443):
    ctx = ssl.create_default_context()
    with socket.create_connection((host, port), timeout=3) as s, ctx.wrap_socket(s, server_hostname=host) as t:
        not_after = ssl.cert_time_to_seconds(t.getpeercert()["notAfter"])
        return t.version(), int((not_after - time.time()) / 86400)

version, days = cert_days("example.com")
print(version, days, "days left")
raise SystemExit(1 if days < 14 else 0)
```

The standard library decodes the certificate's `notAfter` field into seconds, so the arithmetic is one line. The default context verifies the chain and the host name, so an untrusted or mismatched certificate raises an error, which a real probe would report as a failure too. The printed values depend on when you run it (the certificate seen during this section ran to February 2027, which will have changed).

::: try
**4. Read a hang.** A client reports that `curl https://intranet.example/report` connects instantly but a 5 MB download freezes after a few kilobytes, while a 2 KB page is fine. Name the most likely fault, three commands that would confirm it, and two fixes.
:::

?? Answer to 4
Most likely a path MTU problem (a black hole where ICMP "fragmentation needed" is blocked, or a tunnel with a smaller MTU). Confirm with: `ping -D -s 1472 host` on a Mac (or `ping -M do -s 1472 host` on Linux), reducing the size until replies return, to find the path MTU; `curl -w` timers (handshake fast, transfer stalls); and a capture on both ends showing full-sized segments leaving the server and never arriving, with no ICMP coming back. Fixes: allow ICMP type 3 code 4 (ICMPv6 "packet too big") through the firewalls, or correct the MTU on the offending link, or clamp the TCP MSS on the router or tunnel endpoint.

::: try
**5. Percentiles by hand.** Write a function that, given a list of response times in milliseconds, returns p50, p95 and p99, and use it on `[12, 13, 12, 14, 13, 12, 15, 13, 12, 900]`. Explain what the mean hides.
:::

?? A solution to 5

```python
def percentiles(xs, qs=(50, 95, 99)):
    xs = sorted(xs)
    return {q: xs[min(len(xs) - 1, int(q / 100 * len(xs)))] for q in qs}

times = [12, 13, 12, 14, 13, 12, 15, 13, 12, 900]
print(percentiles(times), sum(times) / len(times))
# {50: 13, 95: 900, 99: 900} 101.6
```

The median is 13 ms, but the mean is 101.6 ms, a value no request had; one 900 ms request in ten dominates it. With only ten samples, p95 and p99 both equal the maximum, so a real test needs many more samples.

### What comes next

You can now take a vague network complaint, turn it into a testable statement, walk the layers with `dig`, `nc`, `openssl s_client` and `curl`, read sockets with `ss` and `lsof`, capture and read packets, measure with percentiles, monitor with probes and counters, and diagnose the five classic faults. The next section, **Security fundamentals and threat thinking**, turns the same eye on adversaries: it introduces the core ideas (confidentiality, integrity and availability, threat models, attack surface and risk) and shows how the networking knowledge you now have, from open ports to captures and flow data, becomes the raw material for both attack and defence.
