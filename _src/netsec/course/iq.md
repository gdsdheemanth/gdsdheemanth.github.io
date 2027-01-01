Model answers to the networking and security questions that come up most often in interviews for data, platform, cloud and security-minded backend roles. Read the question, answer it out loud first, then open the answer. The answers follow what the rest of this guide teaches, so when one feels thin, the section named in the heading has the full story.

**How to answer**

- **Lead with the one-line definition, then the mechanism.** "A stateful firewall remembers connections, so replies to an allowed request are allowed without a second rule." Two sentences like that beat a long tour.
- **Name the layer.** Most networking answers improve when you say where something happens: link, network, transport or application; client, proxy or server; control plane or data plane.
- **Follow one packet.** For "what happens when..." questions, walk the path in order: name to address (DNS), address to route (IP), connection (TCP or QUIC), trust (TLS), request (HTTP). Interviewers listen for whether you know where the time and the failures go.
- **For "it is broken" questions, show a method, not a guess.** Confirm the symptom and its scope, work from the outside in (name, route, port, TLS, request), say what each result would mean and what you would do next. Separate "refused", "timed out" and "reset": they point at different places.
- **Say what you would run.** Name the command (`dig`, `curl -v`, `ss -ltn`, `nc -vz`, `traceroute`, `tcpdump`) and what to look for in its output.
- **For security questions, say attacker, weakness, control, detection.** What is being abused, why it works, the fix that removes the class of bug, and how you would notice an attempt. Mention defence in depth and least privilege where they fit, and never describe testing on systems you do not own.
- **Use numbers you can defend.** Round-trip times, window sizes and key lengths are better than "fast" and "big". Say "roughly" and stay within orders of magnitude.
- **Admit limits.** "It depends on the vendor, version and configuration; on a typical current setup the default is..." is a strong answer. Inventing a number is not. Where an answer below depends on context, it says so.

## Networking fundamentals

?? What is packet switching and why does the Internet use it?
Data is split into packets, each carrying its own addressing, and routers forward every packet independently over shared links. It uses capacity efficiently for bursty traffic, needs no set-up before sending, and survives link failures by re-routing. The cost is variable delay and possible loss, which higher layers (TCP, retries) handle.

?? Explain OSI versus TCP/IP.
OSI is a seven-layer reference model from ISO. TCP/IP is the four-layer model that matches the protocols the Internet really uses: application, transport, internet and link. OSI's application, presentation and session layers are one application layer in TCP/IP, and its data link and physical layers form the link layer. In practice people use TCP/IP to describe what runs and OSI numbers ("layer 2", "layer 7") as shared vocabulary.

?? At which layer do a switch, a router, a firewall and a load balancer work?
A switch works at layer 2, a router at layer 3, and a traditional firewall at layers 3 and 4. A next-generation firewall or a WAF also inspects layer 7. A load balancer works at layer 4 or layer 7, depending on whether it looks inside the request.

?? What is the difference between a MAC address and an IP address?
A MAC address identifies an interface on one link and is used to deliver a frame to the next hop. An IP address identifies a host's place in the wider network and is used to route across many links. At each router the frame is rebuilt with new MAC addresses while the IP addresses normally stay the same.

?? How is a switch different from a hub and from a router?
A hub repeats bits to every port. A switch learns source MAC addresses and forwards each frame only to the right port, at layer 2. A router works at layer 3: it forwards packets between networks using IP addresses and does not forward broadcasts.

?? What happens when a switch receives a frame for an unknown destination MAC?
It floods the frame out of every port in the same VLAN except the one it arrived on. If the destination exists, its reply teaches the switch the port, and later frames go only there.

?? Explain VLANs and trunks. What is the native VLAN risk?
A VLAN is a logical broadcast domain created by tagging frames with a 12-bit ID. Access ports belong to one VLAN; trunk ports carry several using 802.1Q tags. Hosts in different VLANs need a router or layer-3 switch, which is where policy is enforced. The native VLAN crosses a trunk untagged; mismatches leak traffic between VLANs and double tagging abuses it, so use an unused VLAN as native and keep users out of it.

?? What is a broadcast storm and how do you prevent it?
A loop in a layer-2 network makes broadcast frames circulate and multiply, because Ethernet frames have no TTL, until links and switches saturate. Prevent it with Spanning Tree (ideally RSTP), BPDU Guard on edge ports, storm control, or by using routed links instead of layer-2 loops.

?? How does a host find the MAC address for an IP address?
It checks its ARP cache; on a miss it broadcasts an ARP request on the local link, the owner replies directly with its MAC, and the answer is cached. For an address outside the subnet it resolves the MAC of the default gateway instead.

?? What is ARP spoofing and how do you defend against it?
ARP has no authentication, so an attacker on the same segment sends forged replies that bind the gateway's IP to the attacker's MAC, to intercept or disrupt traffic. Defend with Dynamic ARP Inspection and DHCP snooping on switches, port security or 802.1X, and end-to-end encryption so interception does not expose data.

?? Latency versus bandwidth?
Latency is the delay for one packet (or one round trip); bandwidth is the maximum data per second. Small interactive requests are latency-bound and bulk transfers are bandwidth-bound. A long, fast link needs a large TCP window as well, which is why bandwidth alone does not shorten a round trip.

?? What is the bandwidth-delay product and why does it matter?
Bandwidth multiplied by round-trip time: the amount of data that must be in flight to keep a link full. The guide's example is 1 Gbit/s at 100 ms RTT, which is 12.5 MB. If the TCP window is smaller than that, throughput is window divided by RTT, not the link speed.

## IP and routing

?? How many hosts are in a /27, and what is the network of `172.16.5.200/27`?
A /27 has 32 addresses, so 30 usable. Blocks in the last octet start at 0, 32, ..., 192, 224, and 200 falls in the block starting at 192. Network `172.16.5.192`, broadcast `172.16.5.223`, hosts `.193` to `.222`. I checked this with Python's `ipaddress` module (the code is in the whiteboard questions at the end).

?? Split `192.168.1.0/24` into four equal subnets.
Four subnets need two extra bits, so /26: `192.168.1.0/26`, `.64/26`, `.128/26` and `.192/26`, each with 62 usable hosts. Confirmed with `ipaddress`.

?? Why are there private addresses, and how do private hosts reach the Internet?
Public IPv4 addresses are scarce, so RFC 1918 reserves three ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) that organisations reuse internally. They are not routed on the Internet. A NAT device at the edge rewrites the source of outgoing packets to its own public address and keeps a table to translate replies back.

?? Describe what happens from plugging in a laptop until it has an address.
It broadcasts a DHCP Discover (UDP 68 to 67). A server replies with an Offer containing an address and options. The laptop broadcasts a Request for that offer and the server sends an ACK. The laptop configures address, mask, gateway and DNS, and renews at half the lease time. If no server answers, it falls back to `169.254.0.0/16`.

?? Two routes match a destination: `10.0.0.0/8` and `10.1.0.0/16`. Which is used?
The `/16`. Routers choose the longest (most specific) matching prefix; the shorter route applies only to destinations the longer one does not cover. It is also how a hijacker's more specific announcement, or a more specific internal route, overrides a general one.

?? What changes in a packet as it crosses a router?
The TTL goes down by one, the header checksum changes, and the Ethernet frame is rebuilt with the router's MAC as source and the next hop's MAC as destination. The IP source and destination stay the same unless NAT rewrites them.

?? Why does TTL exist, and how does traceroute use it?
Routing tables can briefly contain loops, and without a hop limit a looping packet would circulate forever. Each router decrements the TTL and drops the packet at zero, sending an ICMP time-exceeded message. Traceroute sends probes with TTL 1, 2, 3 and so on, so each router reveals itself; the destination answers differently (ICMP port unreachable for UDP probes, echo reply for ICMP probes), which ends the trace.

?? IPv6 has no NAT. Is that a problem, and is IPv6 more secure because of it?
No to both. With enough addresses for every device, translation is not needed and end-to-end connectivity returns. NAT was never a security boundary: security comes from a stateful firewall that denies unsolicited inbound traffic by default, and its rules must cover both address families. Prefix translation (NPTv6) exists for rare multi-homing cases.

?? How does the Internet decide how to reach a given IP?
Each AS announces the prefixes it owns to neighbours with BGP, and announcements spread with the AS path attached. Each router ends up with one best path per prefix, chosen by policy first (LOCAL_PREF, often reflecting customer, peer or provider) and then the shortest AS path. Forwarding uses longest-prefix match over these prefixes. There is no global map and no global shortest-path computation.

?? What is a BGP hijack, and how does it differ from a route leak?
A hijack is an AS announcing prefixes it does not own (or a more specific part of them), and traffic follows because of longest-prefix matching. A leak is a legitimate route re-advertised beyond its intended scope, such as a customer passing one provider's routes to another. Mitigate hijacks with RPKI route origin validation, prefix filters and max-prefix limits and monitoring; leaks with filtering and ASPA.

?? What is asymmetric routing and why does it hurt?
The forward and return paths differ. It is normal on the Internet but breaks stateful devices that must see both directions (firewalls, NAT, load balancers), and reverse-path filtering drops packets whose source does not match the arrival interface. Fix it by making both directions traverse the same device, by policy routing on multi-homed hosts, or by relaxing filters knowingly.

## TCP and UDP

?? Walk me through the TCP handshake and what `TIME_WAIT` is for.
SYN, SYN-ACK, ACK: the client proposes its initial sequence number and options, the server answers with its own and acknowledges the client's, and the client acknowledges. `TIME_WAIT` is held by the side that closed first, for two maximum segment lifetimes (60 seconds on Linux), so late duplicate segments from the old connection die out before the same five-tuple is reused.

?? Thousands of connections are in `TIME_WAIT`. Is that a problem?
Usually not by itself: on a server they cost a little memory, not a port, because the server's port is shared. It matters on a client or proxy that opens a new connection for every request to the same destination, because each one holds a source port for 60 seconds. Fix it with connection pooling and keep-alive rather than kernel tweaks.

?? How can a server handle 10,000 clients on port 443?
A connection is identified by the five-tuple (protocol, source and destination address and port). Clients differ in source address or port, so each gets its own socket. The real limits are file descriptors, memory per connection and CPU. The port ceiling bites only on the client side, when one client IP connects to one destination IP and port.

?? How does TCP detect and recover from packet loss?
Each byte is numbered and the receiver sends cumulative ACKs, optionally with SACK blocks for data beyond a gap. The sender retransmits when the retransmission timer expires or after three duplicate ACKs (fast retransmit). A timeout collapses the congestion window; a fast retransmit reduces it more gently.

?? What is the difference between flow control and congestion control?
Flow control stops a fast sender overrunning a slow receiver, using the window the receiver advertises. Congestion control stops the sender overrunning the network, using a congestion window the sender computes from loss and delay signals. The sender obeys the smaller of the two.

?? My 1 Gbit/s transatlantic transfer is slow. Why?
Compute the BDP: at 100 ms RTT it is 12.5 MB. If the effective window (after window scaling and buffer auto-tuning) is smaller, throughput is window divided by RTT. Check that window scaling is enabled and not stripped by a middlebox, that socket buffers can grow, and that loss is not shrinking the congestion window. Parallel streams or a model-based algorithm such as BBR can help.

?? A service sees about 40 ms extra latency on small requests. What is your theory?
Nagle's algorithm interacting with the peer's delayed ACK: the client sends a small header and then a small body as two writes, and the second write waits for an ACK the receiver delays. Fix it by coalescing into one write or by setting `TCP_NODELAY`; confirm in a capture by looking for a gap of about 40 ms before the second segment.

?? Pooled connections fail on first use after a quiet period. Why?
An idle timeout in a NAT, firewall or load balancer has silently dropped the flow while the client still thinks it is open. The first write gets a reset or hangs until a timeout. Enable TCP keepalive with an interval below the idle timeout, validate connections before use, or cap their lifetime below it.

?? TCP versus UDP: when would you choose UDP?
UDP when the application wants messages rather than a byte stream, tolerates or handles loss itself, or cannot afford a handshake or head-of-line blocking: DNS queries, real-time media, games, telemetry, multicast, and as the base for QUIC. TCP when you need ordered, reliable bytes and want the kernel to handle reliability and congestion control.

?? What does QUIC solve compared with TCP plus TLS, and why is it on UDP?
It combines the transport and TLS 1.3 handshakes (1 RTT, 0-RTT on resumption), removes head-of-line blocking with independent streams and per-stream recovery, survives network changes through connection IDs, and encrypts most headers so it can evolve in user space. It runs over UDP because routers, NATs and firewalls reliably pass only TCP and UDP, so a new IP protocol would be dropped.

?? Clients get connection timeouts but the server's CPU is idle. What do you check?
The listen queue: `ss -ltn` for Recv-Q near Send-Q, `nstat` for listen overflows and drops, whether the application accepts fast enough and whether it is at its file-descriptor limit. Then the SYN queue and SYN cookies, and any firewall or load-balancer limit in front.

?? How does a SYN flood work and how do SYN cookies help?
The attacker sends many SYNs, often with forged sources, and never completes the handshake, so the server fills its half-open queue. With SYN cookies the server stores nothing at first: it encodes the connection details in the sequence number of its SYN-ACK and rebuilds the state only when a valid final ACK comes back. Rate limiting and upstream scrubbing complement it.

## DNS and HTTP

?? What happens when you type a URL into a browser?
Parse the URL; resolve the hostname through DNS; open a TCP connection (or QUIC) to the IP and port; do the TLS handshake; send the HTTP request; read the response, then fetch sub-resources. Each step uses one identifier: name, IP address, port, certificate name, URL.

?? How does DNS resolution work?
The browser checks its cache, then the OS stub resolver asks the configured recursive resolver. If that has no cached answer it walks from the root servers to the TLD servers to the domain's authoritative servers following NS referrals, caches each answer for its TTL and returns the address. Only then does the browser connect.

?? Recursive resolver versus authoritative server?
An authoritative server holds the zone data and answers only for its zones, without looking anything up. A recursive resolver holds no zones; it does lookups for clients, follows referrals and caches. Keep them separate: the authoritative server must be reachable by anyone but never recurse, and the resolver must be reachable only by your clients.

?? I changed a DNS record but some users still hit the old server. Why?
Resolvers cache the old record for up to its TTL, counted from each resolver's own last fetch, so users see the change at different times. Confirm the authoritative servers return the new value, wait out the old TTL, and next time lower the TTL a full old-TTL in advance. Also check negative caching if the name did not exist before, and clients or connection pools that hold addresses longer than the TTL.

?? What are the downsides of DNS-based load balancing?
No health awareness, uneven distribution because of caching resolvers, slow reaction to failure because of TTLs, no connection draining, and GeoDNS sees only the resolver's location. Use it for coarse steering and put a real load balancer behind it.

?? `PUT` versus `POST`, and what does idempotent mean?
`PUT` targets a specific URL and replaces the resource with the body, so repeating it gives the same state: it is idempotent. `POST` sends data for the server to process, such as creating an item with a server-chosen ID, and repeating it can create duplicates. Idempotency matters because clients and proxies retry.

?? What does HTTP/2 solve, and what does HTTP/3 solve that HTTP/2 does not?
HTTP/2 multiplexes many streams over one TCP connection and compresses headers, removing HTTP-level head-of-line blocking. But TCP still delivers bytes in order, so one lost packet stalls all streams. HTTP/3 runs over QUIC, where each stream recovers independently and the transport and TLS handshakes are combined. A client learns about HTTP/3 from an `Alt-Svc` header (or a DNS `HTTPS` record) and falls back to TCP if UDP is blocked.

?? Explain `ETag` and `If-None-Match`, and `no-cache` versus `no-store`.
The server labels each version of a resource with an `ETag`; the client sends it back in `If-None-Match`, and if nothing changed the server answers `304 Not Modified` with no body. `no-cache` allows storing but forces revalidation before reuse; `no-store` forbids storing the response at all.

?? Which cookie attributes protect a session cookie?
`Secure` (HTTPS only), `HttpOnly` (not readable by scripts) and `SameSite` (limits cross-site sending), plus a sensible lifetime and a random unguessable value, ideally with the `__Host-` prefix.

?? Forward proxy versus reverse proxy?
A forward proxy acts for clients: it makes outbound requests on their behalf for filtering, caching or anonymity. A reverse proxy acts for servers: it receives client requests and forwards them to backends for load balancing, TLS termination, caching and protection.

?? How does an application learn the real client IP behind a load balancer, and what can go wrong?
The proxy passes it in `X-Forwarded-For`, the standard `Forwarded` header or the PROXY protocol. The risk is spoofing, because clients can send their own value. Trust only entries added by known proxies, count from the right past your trusted hops, and have your edge overwrite the header.

?? How do SPF, DKIM and DMARC work together, and why can someone still spoof your CEO?
SPF checks that the sending server is allowed for the envelope domain; DKIM checks a signature showing the message was not modified and which domain signed it; DMARC requires that the visible `From` domain aligns with one that passed and tells receivers to monitor, quarantine or reject. Only enforced DMARC (`p=reject`) stops exact-domain spoofing. Look-alike domains are outside DMARC, so filtering and training still matter.

## Load balancing and cloud networking

?? L4 versus L7 load balancer: when do you choose each?
An L4 balancer decides from addresses and ports and does not parse the payload, so it is fast and protocol-agnostic: good for databases, streaming and very high connection rates. An L7 balancer parses HTTP, so it can route by host or path, terminate TLS, retry and add headers, at the cost of CPU. Many designs use both: L4 for scale in front of L7 for routing.

?? Why is `hash(key) % N` a bad way to shard a cache, and what do you do instead?
When N changes almost every key maps to a different node, so the cache is effectively flushed and the database behind it is overwhelmed. Consistent hashing places each node at many points on a ring, so adding or removing a node moves only about 1/N of the keys.

?? Reverse proxy, load balancer and API gateway: how do they differ?
A reverse proxy stands in for the servers and forwards requests to them. A load balancer is a reverse proxy (or an L4 forwarder) whose main job is spreading load across backends. An API gateway is a reverse proxy with API-specific policy: authentication, rate limiting, transformation and metering. One product, such as nginx or Envoy, can play all three roles.

?? Why does a gRPC service behind a plain L4 balancer get unbalanced traffic?
gRPC keeps one long-lived HTTP/2 connection per client and multiplexes all calls on it. An L4 balancer distributes connections, so each client sticks to one backend. Use an HTTP/2-aware L7 proxy or client-side balancing to distribute individual calls.

?? A user updated their profile photo but still sees the old one. Walk me through the caches.
There may be three: the browser cache, the CDN edge (and shield) and the application cache. Check `Cache-Control`, `Age` and the CDN's hit or miss header. Best fix: version the file name or URL. Otherwise purge that URL at the CDN and shorten the TTL, and make sure the browser copy also expires or is revalidated.

?? Is a VPC regional or global in Google Cloud?
The VPC, its routes and its firewall rules are global; subnets are regional. So VMs in different regions of the same VPC talk over internal addresses with no peering or VPN, provided a firewall rule allows it.

?? A VM has no external IP. How does it reach the Internet and Google APIs?
Internet: Cloud NAT on a Cloud Router. Google APIs: Private Google Access on the subnet, or a Private Service Connect endpoint. Without either, outbound connections fail.

?? What does stateful mean for a cloud firewall, and security group versus network ACL?
It tracks connections: when a request is allowed in one direction, the replies are allowed without a separate rule, so you write one ingress rule for 443 and none for ephemeral reply ports. In AWS, security groups are stateful, attached to instances and allow-only; network ACLs are stateless, attached to subnets, with numbered allow and deny rules for both directions.

?? Why is VPC peering non-transitive, and what do you do about it?
Each peering imports only the peer's own subnet routes and does not re-export routes learned from other peerings, so A cannot reach C through B. Use direct peerings, a hub (Network Connectivity Center or a routing appliance), or Private Service Connect when only a service must be shared.

?? What happens when a container connects to the Internet, and how does `-p 8080:80` work?
The packet leaves the container's `eth0` (one end of a veth pair), crosses the host bridge and is routed by the host, where a MASQUERADE rule rewrites the private source to the host's address; connection tracking maps replies back. `-p 8080:80` adds a DNAT rule that rewrites traffic arriving on host port 8080 to the container's address and port 80.

?? How does a request to a Kubernetes ClusterIP reach a pod, and Ingress versus a LoadBalancer Service?
Nothing owns the ClusterIP. kube-proxy (or an eBPF CNI) on the client's node rewrites the destination to a ready pod IP from the EndpointSlice, and connection tracking undoes it on replies; CoreDNS turns the service name into the ClusterIP. A LoadBalancer Service gives one external L4 load balancer per service; an Ingress or Gateway gives one entry point for many services with host and path routing at L7.

?? Our Kafka clients connect but then time out. Why?
The bootstrap address works, but the metadata returns broker addresses from `advertised.listeners` that the client cannot resolve or reach. Fix the advertised listener for the network the client is on (one listener per network) and make each broker's advertised address reachable.

?? A Spark job submitted from a laptop hangs. Why?
Executors connect back to the driver on its host and port; behind NAT or a firewall they never register. Run the driver inside the cluster network, or set `spark.driver.host` and fixed driver and block manager ports and open them.

## Troubleshooting scenarios

?? A user says the site is down. What do you do?
Confirm the symptom and its scope: who, where, since when, what changed. Test from the outside in: resolve the name (`dig`), connect to the port (`nc -vz` or `curl -v`), check the TLS handshake, then send the real request and read the status and timing. The first layer that fails tells you where to look; compare with a second network and with a colleague to separate "them" from "us".

?? Connection refused, timed out and reset by peer: what is the difference?
Refused: the host answered the SYN with a reset, so it is up but nothing listens on that port (or a firewall rejects actively). Timed out: no reply at all, so packets or replies are dropped (firewall drop, routing, host down). Reset by peer: an established connection was aborted by the other side, for example a crash, a proxy timeout or a policy device.

?? A site is slow. How do you find out where the time goes?
Split one request with `curl -w` timing variables: DNS lookup, TCP connect, TLS, time to first byte, total. A long DNS phase points at the resolver, a long connect at distance or the network, a long TLS phase at handshake problems, a long time to first byte at the server or something behind it, and a long download at bandwidth or the window. Then test from another location, and remember that one request says little about the tail: look at p95 and p99 latency from monitoring.

?? Only users far from the server find the page slow.
Check round-trip time (physical distance, so add a CDN or a closer region), and the number of round trips per page (connection reuse, HTTP/2 or HTTP/3, TLS resumption). The fix for distance is to move the data closer; the fix for round trips is to make fewer of them. More bandwidth does not shorten a round trip.

?? DNS works but the page does not load.
Name resolution is fine, so the fault is after it. Try `curl -v` against the IP (or `--resolve`) to separate DNS from the server. Check that the right address is being returned (stale record, split-horizon view), then whether the port answers (listener bound only to loopback, firewall, security group), whether TLS completes (wrong or expired certificate, missing SNI, incomplete chain), and whether the application returns an error. Also try IPv4 and IPv6 separately: a broken AAAA path makes a name "work" in one tool and hang in another.

?? A site is reachable by IP but not by name for some users.
Find which resolver those users use, and query it and the authoritative servers for the name. Look for an expired or mistyped record, a lame or down name server, negative caching, a DNSSEC validation failure (`SERVFAIL` that disappears with `dig +cd`), or a split-horizon view missing the record. Then confirm the server itself with `curl --resolve`.

?? Connections time out from one subnet only.
Something differs for that source range. Compare routing (is there a return route to that subnet? asymmetric paths?), firewall, security group and network ACL rules (an allow-list missing the range), NAT or proxy configuration for it, and the DHCP and DNS settings that subnet hands out. Test from a host in that subnet with `traceroute` and `curl -v`, and capture on both sides: if the SYN arrives and no reply leaves, it is the server side; if the SYN never arrives, it is on the path.

?? You can ping a server but cannot connect to port 443.
ICMP works, so routing and the host are up. Check that the service is listening (`ss -ltn` on the server), a host firewall or security group, a network ACL, and test from another source. `curl -v` tells you whether it was a timeout (dropped), a reset or refusal (rejected or nothing listening) or a TLS error.

?? A page works for small requests but large responses hang over the VPN.
Suspect a path MTU problem: the tunnel's MTU is lower than the endpoints assume and the ICMP "fragmentation needed" messages are filtered, so path MTU discovery fails. Find the largest size that passes with `ping -D -s <size>` on macOS or `ping -M do -s <size>` on Linux, then lower the interface MTU or clamp the TCP MSS, and allow the needed ICMP.

?? A user says the network is slow but ping is fine.
Small pings prove very little. Check link speed and duplex at both ends for a mismatch, interface error counters (CRC, collisions, drops) and the MTU along the path with a full-size do-not-fragment ping. If the link layer is clean, move up to congestion, DNS and the application.

?? What does a pile of `CLOSE_WAIT` sockets mean?
The peer has closed its side and the local application has not closed its own socket, usually a bug: an unclosed connection, a missing `finally`, a blocked thread. It is not a network problem and will not clear by itself; fix the code or restart.

?? A service in a private subnet times out calling an external API, but only under load.
Probably source-port exhaustion on the NAT gateway: each outbound connection to the same destination needs a unique source port, each VM has a limited slice, and short connections linger in the table. Reuse connections, raise ports per VM or the number of NAT IPs, and spread destinations.

?? Connections through a firewall sometimes hang after the SYN.
Suspect asymmetric routing with a stateful firewall: the SYN crosses it, the SYN-ACK returns another way, so the firewall never sees a reply and drops the rest. Check the routing on both directions, and capture on each interface to see which packets pass.

?? A TLS certificate error appears only for some users.
Possible causes: an incomplete chain (some clients have the intermediate cached, others do not), the wrong certificate without SNI on old clients, a load balancer with one stale node, or a wrong client clock. Test with `openssl s_client -connect host:443 -servername host`, against each backend, and compare.

?? How would you check whether a packet leaves one server and reaches another?
Capture on both ends with a narrow filter on address and port (`tcpdump -i eth0 -nn 'host A and port 443'`), reproduce the problem and compare. If the sender shows a SYN and the receiver never does, the loss is on the path; if the receiver sees it and answers but the sender does not, the return path is the problem. A capture needs authorisation on that host.

?? How would you use a packet capture to find out why a service call is slow?
Capture at the client (and the server if possible), filter to the flow and check in order: handshake RTT (network latency), retransmissions or repeated SYNs (loss), window values and zero-window events (slow receiver), and the gap between the last byte of the request and the first byte of the response (server time). The pattern tells you whether it is network, receiver or application.

## Cryptography and TLS

?? What is the difference between a hash, a MAC and a signature?
A hash has no key: it detects accidental change and anyone can compute it. A MAC uses a shared secret key, so only key holders can create or verify the tag (integrity and authenticity between two parties). A signature uses a private key to sign and a public key to verify, so anyone can verify but only the owner can sign, and it gives non-repudiation.

?? Why not use `SHA256(key + message)` as a MAC?
Length extension: the digest exposes the hash's internal state, so an attacker can append data and compute a valid tag without the key. Use HMAC, which is designed to avoid this.

?? Why is ECB insecure, and what should you use?
ECB encrypts identical blocks identically, so it leaks structure. Use an AEAD mode, AES-GCM or ChaCha20-Poly1305, with a unique nonce per message; it provides confidentiality and integrity together.

?? What happens if you reuse a nonce in AES-GCM?
The keystream repeats, so XORing two ciphertexts gives the XOR of the plaintexts, and GCM's authentication key can be recovered, which allows forgeries. Use a counter or fresh random nonces, or a nonce-misuse-resistant mode such as GCM-SIV.

?? Explain Diffie-Hellman.
Each side picks a private value, sends a public value computed from a shared generator, and combines the other's public value with its own private value. Both reach the same secret, and an eavesdropper would have to solve the discrete logarithm problem. It gives key agreement but no authentication, so it needs signatures or certificates to stop a man-in-the-middle.

?? How should passwords be stored?
Never in plaintext or reversibly encrypted. Use a memory-hard, salted, slow password hash (Argon2id first; scrypt or bcrypt where Argon2 is unavailable; PBKDF2 for FIPS), with a unique random salt per password and parameters tuned to take roughly 100 ms or more per check, stored with the hash so they can be upgraded. Add rate limiting, MFA and breached-password checks.

?? Why is salted SHA-256 not good enough for passwords?
The salt defeats rainbow tables and hides duplicates, but SHA-256 is so fast that an attacker still tries billions of guesses per second per GPU. A password hash needs a work factor (and memory cost) that makes each guess expensive.

?? Why not use `random` or `Math.random()` to generate tokens?
They are built for speed and distribution, not secrecy; their internal state can be recovered from outputs and seeds are often guessable. Use the OS-backed CSPRNG: `secrets`, `crypto.randomBytes`, `SecureRandom`.

?? How does a browser decide to trust a certificate?
It builds a chain from the server's certificate through intermediates to a root in its trust store, verifying each signature, validity period and CA constraint. It checks that the name matches the SAN, that key usage allows TLS server authentication, that the certificate is not revoked (or is short-lived) and, in major browsers, that it carries valid Certificate Transparency SCTs.

?? Walk me through a TLS 1.3 handshake.
The client sends ClientHello with supported suites and an ephemeral key share. The server replies with ServerHello (chosen suite and its key share), and both derive handshake keys through ECDHE and HKDF. The server then sends, encrypted, its certificate, a CertificateVerify signature over the transcript and Finished. The client validates the chain and name, sends Finished, and both switch to traffic keys: one round trip, forward secret, and the certificate is hidden from eavesdroppers.

?? What is forward secrecy, and why is 0-RTT risky?
Forward secrecy means a later theft of the server's long-term key does not decrypt recorded sessions, because each session key came from an ephemeral exchange. 0-RTT early data can be replayed, since the server cannot tell a replay from a retransmission before the handshake completes, and it lacks forward secrecy. Use it only for idempotent requests, or disable it.

?? What is mTLS and where would you use it?
Both sides present certificates and validate each other. It authenticates clients strongly without passwords or tokens, so it suits service-to-service calls, internal APIs and zero-trust setups. The cost is issuing, distributing and rotating client certificates, which a service mesh or internal CA automates.

?? How would you set up TLS for a new service and keep it from expiring?
Get a certificate through ACME (Let's Encrypt or a cloud-managed certificate), serve the full chain with TLS 1.2 and 1.3 only, and automate issuance and renewal (certbot, cert-manager or the load balancer's managed certificates). Monitor expiry from outside and alert well before the deadline, and turn on HSTS after testing.

?? What is envelope encryption and why use it?
Data is encrypted with a per-object data key, and that key is wrapped by a key-encryption key in a KMS. Bulk data never travels to the KMS, a leaked data key exposes one object, rotation means re-wrapping keys rather than re-encrypting data, and access control and auditing are centralised on the KEK.

?? A secret was committed to a public repository. What do you do?
Treat it as compromised: revoke or rotate it at once, check logs for use by anyone else, then remove it from the code and history (which alone is not enough, because copies exist), and add secret scanning and push protection to prevent a repeat. Rotation comes first.

?? What does quantum computing break, and what should a company do now?
Shor's algorithm would break the maths behind RSA, Diffie-Hellman and elliptic curves (key exchange and signatures). It only weakens symmetric ciphers and hashes through Grover's algorithm, so AES-256 and SHA-256 remain fine. The urgent risk is harvest-now-decrypt-later. Inventory where public-key cryptography is used, enable hybrid post-quantum key exchange where supported, prioritise data with a long secrecy lifetime, and make systems crypto-agile.

?? Name common cryptography mistakes and the fix for each.
Rolling your own algorithm (use a vetted library); ECB or unauthenticated modes (AEAD); nonce reuse (fresh nonces); weak randomness (a CSPRNG); hard-coded keys (a secrets manager); fast hashes for passwords (Argon2id); disabling certificate validation (never do it); accepting the algorithm named in the message (pin it).

## Authentication and OAuth

?? Authentication versus authorisation?
Authentication establishes who the caller is; authorisation decides what that identity may do. Authorisation must be checked on every request, on the server, for the specific resource. Passing authentication never implies permission.

?? How would you store and verify passwords, and why do we compare in constant time?
Store a unique salt and a slow, memory-hard hash (Argon2id, or scrypt, bcrypt or PBKDF2 with current OWASP parameters), tuned to around 100 ms, and support upgrading the hash on next login. Comparing with an ordinary equality check can leak how many leading bytes matched through timing, so use a constant-time compare. A worked example is in the whiteboard questions.

?? Why is a passkey more secure than a password plus TOTP?
A password and a TOTP code are secrets the user can be tricked into typing into a fake site, and an attacker can replay them. A passkey is a private key that never leaves the authenticator, and the browser binds each signature to the real origin, so a look-alike domain gets nothing usable. The server stores only public keys, so a database breach yields no secrets.

?? What is session fixation and how do you prevent it?
The attacker gets the victim to use a session ID the attacker already knows; if the server keeps it through login, the attacker is logged in too. Prevent it by issuing a new session ID at login and on privilege change, invalidating the old one, and never accepting IDs from URLs.

?? Cookies or tokens for a web app?
For a first-party browser app with one backend, a server-side session in a `Secure`, `HttpOnly`, `SameSite` cookie plus CSRF protection. Tokens in headers fit APIs used by mobile apps and other services; in a browser, keep them out of `localStorage` if XSS is a concern, and plan for revocation and short lifetimes. Many systems use a cookie session for the browser and JWTs between services.

?? A service accepts JWTs signed with RS256. What can go wrong, and what is the validation checklist?
If the verifier trusts the header, an attacker can choose `none` or `HS256` with the public key as the secret. Checklist: pin the allowed algorithm in code, verify the signature with a key from a configured JWKS (using `kid` for rotation), check `exp` (and `nbf`), `iss` and `aud`, require the claims you depend on, keep lifetimes short, and plan revocation because the token is valid until it expires.

?? Explain the authorisation code flow with PKCE.
The client sends the user to the authorisation server with a hashed secret (the code challenge). After login the server returns a one-time code through the browser. The client exchanges the code at the token endpoint and proves it started the flow by sending the original secret (the verifier), so an intercepted code is useless. The result is an access token for the API, plus an ID token if OpenID Connect was requested.

?? OAuth versus OpenID Connect?
OAuth 2.0 authorises an app to access resources; it says nothing standard about who the user is. OpenID Connect adds an ID token and a standard userinfo endpoint so the app learns the user's identity in a verifiable way.

?? Walk me through SAML SSO, and why would you still use it?
The user visits the service provider, which redirects them to the identity provider with an authentication request. The IdP authenticates them and returns a signed assertion through the browser to the SP, which validates signature, audience, destination and time window, then starts a session. You still meet SAML because an enterprise customer or vendor supports only it; new applications should prefer OIDC.

?? RBAC or ABAC?
RBAC is simple and auditable and fits coarse job functions, but cannot express ownership or context and tends to role explosion. ABAC decides from attributes and handles context, at the price of complexity. In practice combine them: roles to enter a feature, ownership or attribute checks for the specific record.

?? How does Kerberos work, and what is Kerberoasting?
The client authenticates once to the KDC and receives a TGT, then uses it to request service tickets encrypted with each target service's key; the service decrypts the ticket itself and trusts the identity inside, so passwords are never sent. In Kerberoasting any authenticated user requests tickets for accounts with an SPN and cracks the password offline. Defend with long random or managed (gMSA) passwords, AES-only encryption types, least privilege and monitoring for bursts of ticket requests.

?? What is zero trust, and how is BeyondCorp different from a VPN?
No request is trusted because of where it comes from: every access is authenticated, authorised from user identity, device health and context, encrypted and limited to the minimum. A VPN puts you on the internal network and trusts you broadly; BeyondCorp keeps applications behind an access proxy that checks user, device and policy for each request to each application.

?? How do you give a CI pipeline access to Google Cloud without a service account key?
Use Workload Identity Federation: trust the CI system's OIDC provider in a workload identity pool, restrict it with an attribute condition to the exact repository and branch, and let the job exchange its short-lived OIDC token for a short-lived Google token. Nothing long-lived is stored.

?? What does least privilege mean on Google Cloud, concretely?
A dedicated service account per workload, predefined or custom roles instead of basic roles, granted at the narrowest resource (dataset, bucket) and not the project, groups instead of individuals, conditions and expiry for temporary access, and regular clean-up guided by IAM Recommender and audit logs. Roles such as `serviceAccountUser` and `serviceAccountTokenCreator` are as powerful as the service account they let you act as.

?? How should an application get its database password?
Not from source code or a baked-in file. Store it in a secrets manager; the workload authenticates with its platform identity, fetches the secret or a short-lived credential at start-up and renews it. Prefer dynamic per-instance credentials with a lease, so each can be revoked and leaks expire on their own.

## Web vulnerabilities

?? What is the OWASP Top 10 and how would you use it?
It is a community-produced awareness list of the most critical web application risks, ranked by data on frequency and severity. Use it as shared vocabulary and a guide for training and code review, not as a complete checklist or a compliance standard. Say which edition you mean; this guide uses the 2021 list and notes the 2025 edition where it differs.

?? Which risk is number one and why?
Broken access control, in both the 2021 and 2025 editions. Every application has many places where the server must decide whether this user may do this action on this object, and each is a chance to forget. Scanners are poor at finding it because the rule exists only in the business logic.

?? How do you prevent SQL injection, and why doesn't escaping quotes work?
Use parameterised queries or prepared statements everywhere, including ORM raw-SQL escape hatches, so values are never part of the SQL text. Allow-list anything that cannot be a parameter (table names, sort direction), and run the application with a least-privilege database account. Escaping depends on knowing every special character for the exact database and context, and one missed case reintroduces the flaw.

?? Stored, reflected and DOM-based XSS, and how do you stop them?
Stored XSS is saved on the server and served to every viewer; reflected XSS bounces from the request into the response, so the victim must open a crafted link; DOM-based XSS happens in client-side script that writes untrusted data into the page. The fix is context-aware output encoding (or frameworks that do it by default), avoiding `innerHTML`, and a Content-Security-Policy as a second line of defence.

?? How does CSP help and what are its limits?
It restricts which scripts can run, so an injected inline script is blocked. It is a second line of defence: a weak policy (`unsafe-inline`, wildcard hosts, an allowed host that serves user-controlled scripts) can be bypassed, and it does not fix the injection itself.

?? How does CSRF work and how do you stop it?
A malicious page makes the victim's browser send a state-changing request to a site where they are logged in, and the browser attaches the session cookie automatically. Stop it with `SameSite=Lax` or `Strict` cookies, anti-CSRF tokens on state-changing requests, and checking `Origin` or `Fetch-Metadata` headers. A JSON API that takes a bearer token in the `Authorization` header is not exposed to classic CSRF, because the browser does not add that header itself; if it also accepts a session cookie, it is.

?? What is SSRF and why is it dangerous in the cloud?
Making a server send requests on an attacker's behalf, so the attacker reaches things only the server can reach. In the cloud the prize is the instance metadata service, which hands out the machine role's temporary credentials. Defend with allow-lists of destinations, blocking link-local and private ranges after DNS resolution, IMDSv2 or equivalent metadata protections, and least-privilege roles.

?? What is IDOR or BOLA and how do you prevent it?
The app exposes an object reference (an ID in a URL or body) and returns or changes the object without checking the caller's right to it, so changing the ID reaches someone else's data. Enforce ownership or role checks on the server for every object access, using the authenticated identity; unguessable IDs are only a secondary measure. Test it with two users: replay user A's request with user B's token.

?? How would you protect a public REST API from abuse?
Authenticate callers with short-lived tokens, authorise every object and function, validate requests against a schema, apply rate limits and quotas per identity and route (stricter on login), cap payload and page sizes, add timeouts, log and alert on anomalies, and put a gateway or WAF in front for coarse filtering.

?? What is CORS and does it protect my API?
CORS is a browser mechanism that relaxes the same-origin policy: a server lists which other origins may read its responses from script. It does not protect the API, because non-browser clients ignore it; the API still needs authentication and authorisation. Use an exact allow-list, never a reflected origin with credentials.

?? Which security headers would you add to a new web app?
HSTS, a CSP (including `frame-ancestors`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` and secure cookie attributes; CORS only with an exact allow-list and where needed; `Cache-Control: no-store` on sensitive responses.

?? Why is `pickle.loads` on user input dangerous, and what is XXE?
Unpickling can call arbitrary callables while rebuilding an object, so the byte stream effectively contains instructions; use a data-only format such as JSON or Parquet. XXE is an XML parser resolving external entities, which can be made to read local files or fetch URLs; disable DTDs and external entities, or prefer JSON.

?? SAST, DAST and SCA, and what is an SBOM?
SAST analyses source code without running it and finds insecure patterns early, with many false positives. DAST tests the running application from outside and finds runtime and configuration issues. SCA inventories dependencies and matches them to known vulnerabilities. An SBOM is a machine-readable inventory of every component and version in an artefact (CycloneDX or SPDX), so a new advisory can be matched to affected services quickly.

?? How do you defend a build pipeline against a compromised dependency?
Pin and hash dependencies from a lock file, install from a controlled mirror, review updates before merging, build in ephemeral runners with minimal permissions and no long-lived secrets, generate an SBOM and sign the artefacts, and verify signatures at deploy.

?? How do you practise web security testing legally?
Use intentionally vulnerable applications such as Juice Shop, DVWA and WebGoat in containers on your own machine, bound to loopback on an isolated network, plus free legal labs such as PortSwigger's Web Security Academy. Never point tools at a system you do not own or have written permission to test, and do not expose a deliberately vulnerable app on a public server.


## Network and host defence

?? Stateless versus stateful firewall, and why default deny?
A stateless filter judges every packet alone from header fields, so it needs rules for both directions and cannot tell a genuine reply from a crafted packet. A stateful firewall tracks connections, checks the rules when a connection starts and lets replies through. Default deny inverts the failure mode: a forgotten service is unreachable until someone exposes it, instead of exposed until someone notices.

?? What is a DMZ, and how would you stop lateral movement?
A DMZ is a separate zone for services that must be reachable from the Internet, with firewalls on both sides, so a compromised host there still faces a barrier to the internal network. To stop lateral movement, segment into zones with default deny between them, allow only documented flows, use micro-segmentation at the workload level, filter egress, keep admin access in its own protected zone with MFA, and monitor east-west flows.

?? IDS or IPS, and signature versus anomaly detection?
An IDS watches a copy of the traffic and alerts; an IPS sits inline and can block, so it adds latency and can cause an outage if it fails or mis-fires, and blocking is enabled only for high-confidence rules. Signatures are precise and easy to explain but blind to new attacks; anomaly detection can find unknown activity but produces more false positives. A mature set-up uses both.

?? What does a WAF protect against, and how do you deploy one without breaking the site?
It blocks common web attack patterns (injection, XSS, traversal, protocol abuse) and can give virtual patching, rate limiting and bot defences. It does not fix vulnerable code and cannot see business-logic flaws such as broken access control. Start in detection-only mode, review what would have blocked, tune with narrow exclusions per rule and path, enable blocking for high-confidence rules first, and re-tune after each application release.

?? Explain DNS cache poisoning. How do DNSSEC and DoH differ?
An attacker races the real answer with a forged reply matching the resolver's query (name, ID, address, port); if accepted, it is cached and served to all clients. Randomising the transaction ID and source port made this far harder. DNSSEC proves that DNS data is authentic and unmodified but does not encrypt; DoH encrypts the channel between client and resolver but does not prove the data is authentic at source. They solve different problems.

?? How does a SYN scan work and how would you detect one? Open, closed and filtered?
The scanner sends a SYN to each port: a SYN-ACK means open, a RST means closed, silence means filtered, and it never completes the handshake. Detect one source touching many destination ports quickly with many unfinished handshakes. Scan only systems you own or have written permission to test.

?? You find port 3306 open to the Internet on a production database. What do you do?
Confirm ownership and impact, restrict the port at the firewall or security group to the application subnet immediately, check logs for connections from unknown addresses, rotate credentials if any access looks suspicious, and add a policy check so the rule cannot return. The longer-term fix is a private address with no public route.

?? Can a man-in-the-middle read HTTPS traffic, and what does HSTS protect against?
Not without a certificate the client trusts for that name; with proper validation the attacker sees only encrypted bytes and the server name. They can read it if the client trusts a CA they control, such as a corporate inspection proxy. HSTS makes the browser refuse plain HTTP to the site for its max-age, defeating downgrade and SSL-stripping attacks and certificate-error click-through.

?? You are under an application-layer DDoS. What do you do?
Confirm with metrics which endpoint and which clients; enable CDN or WAF rate limiting and challenges for those paths; cache what can be cached; shed expensive features; block abusive addresses or fingerprints; and contact the provider. For reflection attacks such as DNS amplification (small forged queries to open resolvers that send large answers to the victim), the fix is not to run open resolvers and to filter spoofed sources.

?? You are handed a fresh Linux server. What do you do first?
Update packages and enable automatic security updates; create named admin accounts with SSH keys and disable root and password login; configure a default-deny firewall and close unused ports; remove unneeded services; forward logs off the host; then scan against a CIS profile and record exceptions. Measure first, change second.

?? DAC versus MAC, and what do you do when SELinux blocks your app?
In DAC the resource owner decides access (`chmod`), so a compromised owner can give everything away; in MAC a central policy that users and processes cannot override decides. Do not disable SELinux: read the AVC denial, check labels with `ls -Z`, fix with `restorecon` or `semanage fcontext`, look for a boolean, and only then write a minimal custom module.

?? Why are SUID binaries risky, and is `sudo vim` a problem?
SUID programs run with the owner's privileges, often root, so any flaw or shell escape gives root; `find / -perm -4000 -type f` lists them, and `nosuid` mounts help. `sudo vim` is a problem because vim can run shell commands as root; use `sudoedit` instead.

?? How would you secure a container image pipeline, and why not run containers as root?
Minimal pinned base, multi-stage build, non-root user, no secrets in layers, scan in CI and in the registry, sign images and verify at deploy, generate an SBOM and rebuild often. Root in the container is root on the shared kernel, so a misconfiguration or kernel bug can become host root; non-root limits the blast radius and is required by restricted Kubernetes policies.

?? Antivirus versus EDR, and how is ransomware detected and survived?
Antivirus mostly matches files against signatures; EDR records endpoint activity continuously, detects behaviour, allows searching history and supports remote response such as isolation. Ransomware shows as many files rewritten quickly, changing extensions, high-entropy output and deleted backups. The real defence is prevention plus immutable, tested backups: 3-2-1 (three copies, two media, one off-site) extended with an offline or immutable copy and verified restores.

## Cloud and data security

?? Explain the shared responsibility model.
The provider secures the cloud itself: facilities, hardware, virtualisation and the managed-service code. The customer secures what they put in it: identities and access, configuration, network exposure, guest operating systems where they manage them, and above all the data. The boundary moves with the service, and the provider's compliance certificates do not cover the customer's side.

?? What are the most common causes of cloud data breaches, and how would you reduce them?
Stolen or leaked credentials, misconfigured storage or network exposure, and over-privileged identities. Reduce them with keyless or short-lived credentials, organisation policies that block public access by default, least-privilege roles, continuous configuration scanning, and audit logs with alerts.

?? How would you stop a compromised service account copying data out of BigQuery to an attacker's bucket?
Layer the controls. Least-privilege roles limit what it can read; a VPC Service Controls perimeter blocks calls that move data to resources outside it even with valid credentials; an organisation policy can forbid service account keys so the credential cannot leave the platform; Data Access audit logs with alerts show unusual exports. No single control is enough because each answers a different question.

?? How would you find and prevent public buckets across hundreds of projects?
Prevent with the public access prevention constraint at the organisation or folder, and with IaC scanning in pull requests so a misconfigured bucket never deploys. Detect with Security Command Center or a scanner using read-only roles across the organisation, and alert on new public IAM bindings through audit-log sinks.

?? Tokenisation versus encryption, and how do you honour an erasure request in a data lake?
Encryption is reversible by anyone with the key; tokenisation replaces the value with a random token and stores the mapping in a vault, which shrinks compliance scope (for example card data under PCI DSS). For erasure, find the subject in the data map, delete rows in mutable tables and table formats with row-level delete (then compact so old files go), remove derived features and exports, use crypto-shredding for immutable archives and backups by destroying the user's key, and log the request. Check legal retention exceptions first.

?? How would you secure a Kafka cluster used by several teams?
TLS on every listener and between brokers, client authentication with SCRAM, mutual TLS or OAuth, the authorizer enabled with default deny, ACLs per team on topic prefixes and consumer groups, credentials in a secret manager, brokers on private networks, and audited ACL changes.

?? What is indirect prompt injection and how do you defend against it?
Malicious instructions hidden in content a model retrieves, such as a web page or email, which the model may follow because it cannot reliably tell data from instructions. Limit the impact: least-privilege tools and identities, allow-listed tool calls and destinations checked in code, human approval for sensitive actions, retrieval filtered by the user's permissions, and isolation of untrusted content from private data and outbound channels. Filtering prompts helps but is not sufficient.

## Incident response

?? Walk me through how you would handle a suspected compromised server.
Confirm the alert and scope it (what else did that account and host touch?); declare an incident at the right severity and assign roles; contain by isolating the host and disabling exposed credentials without powering off, so memory is kept; collect evidence; eradicate and recover from a known-good build; then write a blameless review and fix the detection gap.

?? What is the order of volatility, and why hash a disk image?
Collect the most short-lived evidence first: CPU registers and cache, memory and network state, temporary files, disk, remote logs, then archives. Powering off first would lose the most valuable data. A hash taken at acquisition goes in the chain of custody so anyone can later show the image is unchanged; work on verified copies.

?? You have 5,000 scanner findings. Where do you start?
Not by CVSS alone. Filter to assets that are reachable from the Internet or hold sensitive data; put known-exploited (CISA KEV) and high-EPSS items first; then high CVSS on critical assets; fix whole classes with one change (a base image, a shared library); set SLAs. CVSS measures technical severity; EPSS estimates the chance of exploitation in the next 30 days.

?? A developer pushed a cloud access key to a public repository. What do you do?
Revoke it and issue a replacement, because it must be assumed stolen. Review the provider's audit logs for use since the commit, then remove it from the history and add secret scanning and push protection. Rotation comes first, because rewriting history does not recall copies.

?? You find a vulnerability on a company's website as a customer. What do you do, and what makes a pentest legal?
Stop testing, make no further access, look for `security.txt` or a disclosure programme, report privately with reproducible steps, impact and contact details, and give the company time to fix. A penetration test is legal only with written authorisation from the asset owner that defines scope, timing and allowed techniques, plus permission from any third party hosting the systems; the same actions without it are unauthorised access, whatever the intent.

## Scenario and design questions

?? Design DNS for a company with a private network and a public website.
Two authoritative set-ups: a public zone at a managed provider with only Internet-facing records, and a private zone (or a view) for internal names attached to the internal network. Run a recursive resolver limited to company ranges that forwards private zones to the private servers, with at least two of every server, and manage both zones as code.

?? How would you connect three clouds and a data centre without overlapping addresses?
Start with a central address plan carved from one large block, one slice per cloud and region. Use a hub (a transit network or Network Connectivity Center) because peering is not transitive, BGP over VPN or Interconnect for dynamic routes, and DNS forwarding between the private zones. Watch egress costs for any cross-cloud data flow.

?? How would you secure remote access for 500 employees?
An identity provider with phishing-resistant MFA, device certificates and posture checks, access per application or segment rather than the whole network, a patched and monitored gateway, full session logging, and a preference for zero-trust access proxies over a flat VPN. Split tunnelling saves bandwidth but puts the device on two networks at once and leaves the Internet traffic uninspected, so decide it deliberately.

?? How would you threat-model a new REST API?
Draw a data-flow diagram with client, gateway, service and data stores, mark the trust boundaries, and go through each element and flow with STRIDE: spoofing at the gateway (authenticate every call), tampering in transit (TLS), repudiation (audit logs), information disclosure (authorise each object, encrypt at rest), denial of service (rate limits) and elevation of privilege (least privilege, input validation). Rank the results by risk and turn the top ones into tickets and tests.

?? A user in one region reports that API calls time out, others are fine. You have ten minutes. What is your plan?
Reproduce from that region if possible, then split by layer: DNS answer (is the right regional address returned?), TCP connect time, TLS, time to first byte. Check recent changes and the health of that region's backends and load balancer, and look at error and latency dashboards for that region. Mitigate first (shift traffic away, roll back), then find the cause. This depends on what the monitoring already shows; I would not guess before looking.

?? Walk me through a public breach and what would have broken the chain.
Pick one you know well: say how the attacker got in, how they moved, what left and how it was found, then name two or three controls that break the chain and where they sit. For the Equifax breach, for example: asset inventory and patching for the initial flaw, segmentation and least privilege for movement, and egress monitoring for the data leaving. Segmentation appears in many reports because the first compromise is often unavoidable and what turns it into a catastrophe is the attacker's reach.

?? Why do you want a security role, coming from data engineering?
Because security work is largely data work: collecting, modelling and analysing logs at scale, building reliable pipelines and measuring detection quality, and you already build and operate the systems that hold the data. Point to something concrete you built or hardened. Say honestly what you are still learning.

### Whiteboard and coding questions

?? Coding: given a CIDR block, find the network, broadcast and usable host count. Split a block. How big must a subnet be for 500 hosts?
Use the mask to find the block size, or the standard library. Python's `ipaddress` does it; I ran this and pasted the output. A /23 has 512 addresses and 510 usable, which is the smallest that fits 500 (a /24 has 254).

```python
import ipaddress as ip
n = ip.ip_network("172.16.5.200/27", strict=False)
print(n.network_address, n.broadcast_address, n.num_addresses - 2)
print([str(s) for s in ip.ip_network("192.168.1.0/24").subnets(new_prefix=26)])
need = 500
for p in range(32, 0, -1):
    if 2 ** (32 - p) - 2 >= need:
        print("500 hosts needs /%d (%d usable)" % (p, 2 ** (32 - p) - 2)); break
print(ip.ip_address("10.1.2.3") in ip.ip_network("10.1.0.0/16"))
```

```text
172.16.5.192 172.16.5.223 30
['192.168.1.0/26', '192.168.1.64/26', '192.168.1.128/26', '192.168.1.192/26']
500 hosts needs /23 (510 usable)
True
```

?? Coding: implement a rate limiter.
A token bucket: keep the token count and the time of the last update; on each request add `elapsed * rate` tokens up to the capacity, then take one token if available. It allows bursts up to the capacity and a long-term average of `rate`, uses O(1) memory per client, and needs a clock you can fake in tests. In a distributed service keep the state in a shared store with atomic updates, or accept per-node limits; say which trade-off you chose. This output is from a run with a fake clock.

```python
class TokenBucket:
    def __init__(self, rate, capacity, now):
        self.rate, self.cap, self.tokens, self.last = rate, capacity, capacity, now
    def allow(self, now, cost=1):
        self.tokens = min(self.cap, self.tokens + (now - self.last) * self.rate)
        self.last = now
        if self.tokens >= cost:
            self.tokens -= cost
            return True
        return False

b = TokenBucket(rate=2, capacity=5, now=0.0)          # 2 per second, burst of 5
print([b.allow(0.0) for _ in range(7)])               # burst then refusals
print(b.allow(0.5), b.allow(0.5))                     # 0.5 s later: 1 token back
print(b.allow(10.0), round(b.tokens, 1))              # long idle: capped at capacity
```

```text
[True, True, True, True, True, False, False]
True False
True 4
```

?? Coding: write a safe password hash and verify function.
Generate a fresh random salt per password, derive the key with a slow memory-hard function, store the algorithm, parameters, salt and hash together so they can be upgraded, and compare with a constant-time function. This uses scrypt from the standard library with example parameters (`N=2**14`, `r=8`, `p=1`); in production prefer Argon2id from a vetted library and take the parameters from the current OWASP cheat sheet. Tested: the right password verifies, a wrong one does not, and hashing the same password twice gives different strings.

```python
import hashlib, hmac, os, base64
N, R, P = 2**14, 8, 1
def hash_password(pw: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(pw.encode(), salt=salt, n=N, r=R, p=P, dklen=32)
    return "scrypt$%d$%d$%d$%s$%s" % (N, R, P, base64.b64encode(salt).decode(), base64.b64encode(dk).decode())
def verify_password(pw: str, stored: str) -> bool:
    _, n, r, p, salt, dk = stored.split("$")
    cand = hashlib.scrypt(pw.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p), dklen=32)
    return hmac.compare_digest(cand, base64.b64decode(dk))
```

?? Coding: write the checks for validating a JWT.
Split into three parts; read the header only to confirm the algorithm is the one you expect (never to choose it); verify the signature with a constant-time compare; then check the claims: `iss`, `aud` and `exp` at minimum. Reject anything that fails. The sketch below is HS256 with a shared key, and I ran it against good, expired, wrong-audience, `none`-algorithm and tampered tokens. For RS256 or ES256 the structure is the same but the key comes from the issuer's JWKS, selected by `kid`. In production use a maintained library with these checks switched on, not hand-written code.

```python
import base64, hashlib, hmac, json, time
def unb64u(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
def verify(token, key, iss, aud, now=None):
    now = now or time.time()
    h, p, s = token.split(".")
    if json.loads(unb64u(h)).get("alg") != "HS256": raise ValueError("alg not allowed")   # pin the algorithm
    good = hmac.new(key, f"{h}.{p}".encode(), hashlib.sha256).digest()
    if not hmac.compare_digest(good, unb64u(s)): raise ValueError("bad signature")
    c = json.loads(unb64u(p))
    if c.get("iss") != iss: raise ValueError("bad iss")
    if aud not in ([c["aud"]] if isinstance(c.get("aud"), str) else c.get("aud", [])): raise ValueError("bad aud")
    if "exp" not in c or c["exp"] <= now: raise ValueError("expired")
    return c
```

```text
u1
expired -> expired
wrong aud -> bad aud
none alg -> alg not allowed
tampered -> bad signature
```

## Wrap-up

### How to practise these answers

Pick ten questions at random, answer each out loud in under a minute, then compare with the model answer. Mark the ones where you missed the mechanism (not just a word) and reread the section named in the heading. For the troubleshooting questions, reproduce the commands against your own machine or a local container (`dig`, `curl -v -w`, `nc -vz`, `ss -ltn`) so that you have seen what refused, timed out and reset look like. For the coding questions, type the code yourself, then extend it: a sliding window limiter, an upgrade path for old password hashes, RS256 with a key set.

### What comes next

This is the last question bank. Turn the answers into muscle memory by building the connected project in the hands-on labs section, and keep the cheat sheets at the end of each earlier section for a last read before an interview.
