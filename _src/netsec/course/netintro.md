This is where the networking part of the course starts, and it is written for someone who has used networks all day but never looked inside one. You already move data between Spark, Kafka, BigQuery and Cloud Storage, so you have met IP addresses, ports and timeouts. Here you learn what actually happens between `curl https://example.com` and the page arriving. It assumes only the lab project you have just read about (the small secure network you will build piece by piece) and a Mac or Linux terminal. Nothing earlier in the course is required.

**What you will be able to do afterwards**

- Explain packet switching, and describe hosts, links, switches, routers and protocols in plain words.
- Name the layers of the OSI and TCP/IP models, say which is which, and place any protocol or device (switch, router, firewall, load balancer) on the right layer.
- Follow one HTTP request through encapsulation: which header is added at each layer, what a segment, packet and frame are, and what changes at every hop.
- Describe how the Internet is organised (ISPs, IXPs, autonomous systems, transit and peering), and look up who owns an address.
- Calculate propagation delay and the bandwidth-delay product, and tell latency, bandwidth, throughput, jitter and loss apart.
- Read an RFC, recognise the identifiers used at each layer, use the basic command-line tools, and build a safe sandbox of Docker networks for every later lab.

**The big picture.** A network is a set of machines (**hosts**) joined by **links**, with **switches** and **routers** in the middle that pass data along. Data does not travel as one stream. It is cut into small **packets**, each labelled with where it came from and where it is going, and every device forwards packets on its own. To keep this manageable, engineers split the job into **layers**: the bottom layers move bits over one cable or radio link, the middle layers get packets across many links to the right machine, and the top layers let programs talk to each other. Each layer wraps the data from the layer above in its own header (**encapsulation**) and trusts the layers below to deliver it. Hold on to that last sentence: almost every tool, attack and defence in the rest of this course works at one specific layer.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Keep a terminal open while you read. Every example here is a command you can run on your own Mac (or in a Linux container), against your own machine or a harmless public test site such as `example.com`. Never point these tools at a machine you do not own.

## The big picture

Before any protocol details you need a few pictures in your head: what a network is made of, how the layers divide the work, how a request gets wrapped, how the world's networks join into one Internet, and how to measure speed. This group builds those pictures in that order. Later sections (link layer, IP, transport, applications) each zoom into one band of the layer diagram you meet first.

[[fig:netintro_layers]]

The figure above is the map for the whole networking half of the course. Come back to it whenever a later topic feels lost: ask "which layer am I at?" and the answer usually tells you which tools and which attacks apply.

### What a network is: hosts, links, switches, routers and protocols

::: plain
Think of the postal system. You do not get a private road to your friend's house. You put the message in an envelope with an address, and many sorting offices pass it along until it arrives. A computer network works the same way: machines (**hosts**) hand labelled chunks of data (**packets**) to devices (**switches** and **routers**) that each decide where to send the next step. The rules everybody follows so that the envelopes make sense to every sorting office are called **protocols**.
:::

**The parts.**

| Part | What it is | Example |
|---|---|---|
| **Host** (end system) | A machine that sends or receives data for a program | your laptop, a web server, a Kafka broker, a phone |
| **Link** | The medium between two devices | an Ethernet cable, a Wi-Fi radio channel, an optical fibre |
| **Switch** | Forwards data inside one local network using link-layer addresses | the box your office cables plug into |
| **Router** | Forwards packets between networks using IP addresses | your home router, a cloud VPC router |
| **Middlebox** | A device that inspects or changes traffic on the way | firewall, NAT gateway, load balancer, proxy |
| **Protocol** | An agreed set of message formats and rules | IP, TCP, HTTP, DNS, TLS |

A **protocol** defines three things: the format of each message, the order in which messages are exchanged, and what each side must do when something goes wrong. HTTP, for example, says a request starts with a method and a path, the server answers with a status code, and a closed connection ends the conversation.

**Packet switching.** The Internet uses **packet switching**: the sender cuts a message into packets, each packet carries the destination address, and every router on the way looks at each packet separately. Packets of different conversations share the same links, taking turns. The older telephone network used **circuit switching**: before you talk, the network reserves a dedicated path for the whole call, and nobody else can use it even when you are silent.

| | Circuit switching | Packet switching |
|---|---|---|
| Setup | A path is reserved before data flows | None needed, send when ready |
| Capacity | Fixed share, wasted while idle | Shared, used only when there is data |
| Delay | Constant once the call is up | Varies with queues |
| Failure | Call drops if a link on the path dies | Packets can take another route |
| Overload | New calls are refused | Queues grow, packets may be dropped |
| Example | classic phone call | the Internet, Wi-Fi, your cloud network |

Here is the idea in a few lines of Python. The message is cut into numbered pieces, the "network" delivers them in a scrambled order, and the receiver puts them back:

```python
import random

MESSAGE = b"Packet switching splits a message into small numbered pieces."
SIZE = 16

# Sender: cut the message into numbered packets
packets = [(seq, MESSAGE[i:i + SIZE]) for seq, i in enumerate(range(0, len(MESSAGE), SIZE))]
print("sent:", [seq for seq, _ in packets])

# Network: each packet may take a different path, so order is not guaranteed
random.seed(4)
random.shuffle(packets)
print("arrived:", [seq for seq, _ in packets])

# Receiver: sort by sequence number and rebuild
rebuilt = b"".join(data for _, data in sorted(packets))
print(rebuilt.decode())
print("identical:", rebuilt == MESSAGE)
# Output:
# sent: [0, 1, 2, 3]
# arrived: [2, 0, 3, 1]
# Packet switching splits a message into small numbered pieces.
# identical: True
```

Sequence numbers are exactly what TCP adds later in the course: the network may reorder or lose packets, and a higher layer repairs that.

**The end-to-end principle.** Where should intelligence live: in the network or at the ends? The classic answer (Saltzer, Reed and Clark, 1981) is that a function such as reliable delivery can only be done completely by the two end hosts, because only they know whether the whole job succeeded. So the network core stays simple and fast (it just forwards packets on a best-effort basis), and the smart parts (retransmission, encryption, application logic) sit at the edges. This is why you can invent a new application without asking any router vendor for permission, and it is also why so many security controls have to be added at the ends (TLS, authentication) instead of being trusted from the network.

> **Pitfall:** "Best effort" does not mean "reliable". IP may drop, duplicate, delay or reorder packets, and it gives no warning. If you need an ordered, complete stream, something above IP (usually TCP) has to provide it.

> **Tip:** When a teammate says "the network is slow", ask which part: a link (bandwidth), a device (queueing or CPU), a protocol (handshakes, retransmits) or the application. Naming the part already halves the search.

::: deeper
**Store and forward.** A router receives a whole packet, checks it, looks up the next hop and only then starts sending it out. That costs one **transmission delay** (packet size divided by link speed) at every hop. A 1,500-byte packet takes 0.12 ms to put on a 100 Mbit/s link and 0.012 ms on a 1 Gbit/s link (computed in the latency topic).

**Statistical multiplexing.** Because most flows are bursty, a shared link carries far more users than a reserved circuit could, as long as not everybody speaks at once. The price is **queueing**: when packets arrive faster than the link can send them, they wait in a buffer, and when the buffer is full the router drops them. Dropped packets are the normal, built-in signal that the network is busy, and TCP's congestion control reacts to it.

**Where the intelligence sits today.** The pure end-to-end picture is simplified. Real paths contain NAT gateways, firewalls, proxies and load balancers that look inside traffic. They are useful, but they can also break new protocols, which is one reason QUIC encrypts almost everything above UDP.

> **Interview:** "What is packet switching and why does the Internet use it?" Data is split into packets, each carrying its own addressing, and routers forward every packet independently over shared links. It uses capacity efficiently for bursty traffic, it needs no set-up before sending, and it survives link failures by re-routing. The cost is variable delay and possible loss, which higher layers handle.

> **Interview:** "What is the end-to-end principle?" Functions that need the knowledge of the application (such as checking that a file arrived intact) can only be implemented correctly at the end hosts, so the network should stay simple and the ends should do the smart work. It explains why IP is best effort and TCP, TLS and retries live in the hosts. The original paper is "End-to-End Arguments in System Design".

**Architectural guidance.** RFC 1958 ("Architectural Principles of the Internet") records these design habits: keep it simple, expect heterogeneity, avoid options that are not needed, and be strict in what you send.
:::

::: check
?? What is the difference between a switch and a router?
A switch forwards frames inside one local network using link-layer (MAC) addresses. A router forwards packets between different networks using IP addresses and a routing table.

?? Why did the Internet choose packet switching over circuit switching?
Bursty traffic shares links efficiently, no path has to be reserved first, and packets can be re-routed when a link fails. The trade-off is queueing delay and packet loss, which end hosts handle.

?? In the Python example the packets arrived as 2, 0, 3, 1 and the message was still rebuilt correctly. What made that possible, and which real protocol does the same job?
The sequence numbers attached to each piece let the receiver sort them. TCP does this for real byte streams.
:::

::: resources
- Book: [Computer Networking: A Top-Down Approach](https://gaia.cs.umass.edu/kurose_ross/) · Kurose and Ross, chapter 1; companion site with slides and labs
- Video: [Kurose and Ross, Computer Networking Lecture 1](https://www.youtube.com/watch?v=ywSAEPmAOVs) · the authors' first lecture: what is the Internet, packet vs circuit switching
- Video: [Network Layers Model (Networking Basics), Computerphile](https://www.youtube.com/watch?v=eelvWAURfdI) · short, clear tour of why networks are layered
- Video: [Computer Networks: Crash Course Computer Science #28](https://www.youtube.com/watch?v=3QhU9jd03a0) · packet switching and the early network history in 12 minutes
- Article: [How does the Internet work?](https://www.cloudflare.com/learning/network-layer/how-does-the-internet-work/) · Cloudflare Learning Center overview
- Spec: [RFC 1958: Architectural Principles of the Internet](https://www.rfc-editor.org/rfc/rfc1958) · the design habits behind the end-to-end idea
- Article: [End-to-End Arguments in System Design](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf) · the original paper, readable and short
:::

### The OSI and TCP/IP models and what each layer is responsible for

::: plain
Sending a parcel abroad involves many specialists: you pack it, a courier collects it, a sorting centre picks the route, a truck drives it and a pilot flies it. None of them needs to know the others' jobs, only how to hand the parcel over. Network **layers** are the same idea. Each layer does one job, offers a simple service to the layer above and uses the service of the layer below. The **OSI model** (seven layers) is the teaching chart; the **TCP/IP model** (four layers) is the one the Internet actually follows.
:::

**The two models side by side.**

| OSI layer | TCP/IP layer | Job | Unit of data | Examples |
|---|---|---|---|---|
| 7 Application | Application | What programs say to each other | message or data | HTTP, DNS, SMTP, SSH, gRPC |
| 6 Presentation | Application | Encoding, compression, encryption | message | TLS (loosely), JSON, UTF-8 |
| 5 Session | Application | Opening, keeping and closing dialogues | message | sessions, RPC handshakes |
| 4 Transport | Transport | Delivery between two programs | segment (TCP) or datagram (UDP) | TCP, UDP, QUIC |
| 3 Network | Internet | Delivery between two hosts across networks | packet | IP, ICMP, routing |
| 2 Data link | Link | Delivery across one link | frame | Ethernet, Wi-Fi, ARP |
| 1 Physical | Link | Bits as signals | bits | copper, fibre, radio |

**Layer by layer, in plain words.**

- **Physical** turns bits into voltage, light or radio waves. It knows nothing about addresses.
- **Data link** moves a frame to the next device on the same link and detects damage. Addresses here are **MAC addresses**, which only matter on one local network.
- **Network** gives every host a global address (IP) and chooses the path across many networks. It does not promise delivery.
- **Transport** connects **programs**, using port numbers. TCP adds ordering, retransmission and flow control; UDP adds almost nothing.
- **Application** is the conversation itself: a web request, a DNS question, a Kafka produce call.

**Which model to use when.** OSI (ISO/IEC 7498-1) was designed as a reference before the protocols existed, and the protocols built for it mostly lost to TCP/IP. The TCP/IP model, described in RFC 1122, came from the protocols that won. In practice you use **both**: the TCP/IP model describes what runs, and the OSI numbers are the common vocabulary. When someone says "layer 7 load balancer" or "layer 3 firewall", they mean OSI numbers. Kurose and Ross teach a five-layer hybrid (application, transport, network, link, physical), so expect to see that too.

You can see several layers in one `curl` call to a local test server (the server is Python's built-in `http.server` on your own machine):

```bash
curl -v http://127.0.0.1:8765/index.html
```

```text
*   Trying 127.0.0.1:8765...
* Connected to 127.0.0.1 (127.0.0.1) port 8765
> GET /index.html HTTP/1.1
> Host: 127.0.0.1:8765
> User-Agent: curl/8.7.1
> Accept: */*
>
< HTTP/1.0 200 OK
< Server: SimpleHTTP Python/3.15.3
< Content-Length: 6
```

(Some lines are trimmed.) "127.0.0.1" is a layer 3 address, "port 8765" and "Connected" are layer 4 (the TCP handshake finished), and `GET ... HTTP/1.1` and `200 OK` are layer 7.

**Where devices sit.**

| Device | Works at | Decides using |
|---|---|---|
| Hub, repeater (obsolete) | 1 | nothing, repeats bits |
| Switch | 2 | destination MAC address |
| Router | 3 | destination IP address |
| Packet-filter firewall, security group | 3 and 4 | IP addresses, ports, protocol |
| Layer 4 load balancer | 4 | IP and port, no look inside the data |
| Layer 7 load balancer, proxy, WAF | 7 | URL, headers, cookies |

> **Pitfall:** The OSI session and presentation layers do not exist as separate pieces in real stacks. Do not look for a "layer 5 protocol": TLS, for instance, runs above TCP and below HTTP and people argue about whether to call it 5, 6 or "4.5". Say that plainly in an interview instead of forcing it.

> **Tip:** To remember the OSI order from the bottom, use "Please Do Not Throw Sausage Pizza Away" (Physical, Data link, Network, Transport, Session, Presentation, Application). Rehearse it once, then forget the phrase and remember the jobs.

::: deeper
**Layering is a convention, not a law.** Real protocols cross layers. NAT (network address translation) rewrites layer 3 addresses and layer 4 ports in one device. TLS sits between TCP and HTTP. QUIC implements transport features (streams, loss recovery) in user space on top of UDP and carries encryption inside the same handshake. ARP is described as layer 2 or 2.5 because it maps a layer 3 address to a layer 2 address. Treat the layers as a way to ask questions, not as a strict classification.

**Why layering pays off.** Each layer can change without breaking the others. Wi-Fi replaced Ethernet on laptops and web pages still loaded. HTTP/3 replaced TCP with QUIC underneath and applications still speak HTTP semantics. The cost is overhead (every layer adds a header) and some lost information: a layer 7 program does not see Wi-Fi signal strength unless something passes it up.

**Peer-to-peer view.** Logically, layer N on one host talks to layer N on the other host (a "peer conversation"). Physically, the data goes down the stack, across the wire and up the other stack. Headers of layer N are only read by layer N. That is why a router never needs to understand HTTP.

> **Interview:** "Explain OSI versus TCP/IP." OSI is a seven-layer reference model from ISO; TCP/IP is the four-layer model that matches the protocols the Internet really uses, with application, transport, internet and link layers. OSI's application, presentation and session layers are all one application layer in TCP/IP, and its data link and physical layers form the link layer. We use TCP/IP to describe what runs and OSI numbers as shared vocabulary.

> **Interview:** "At which layer does a switch, a router, a firewall, a load balancer work?" A switch at layer 2, a router at layer 3, a traditional firewall at layers 3 and 4 (a next-generation firewall or WAF also inspects layer 7), and load balancers at layer 4 or layer 7 depending on whether they look inside the request.
:::

::: check
?? Which OSI layers collapse into the TCP/IP application layer?
Application, presentation and session (layers 7, 6 and 5).

?? Your cloud team asks for a "layer 7 load balancer". What can it do that a layer 4 one cannot?
It understands the application protocol, so it can route on URL path, host header or cookie, terminate TLS, rewrite headers and retry requests. A layer 4 balancer only sees IP addresses and ports.

?? In the `curl -v` output, which line shows layer 4 finishing its work and which shows layer 7 starting?
`Connected to 127.0.0.1 ... port 8765` means the TCP connection (layer 4) is established; `GET /index.html HTTP/1.1` is the first layer 7 message.
:::

::: resources
- Video: [OSI Model: A Practical Perspective, Practical Networking](https://www.youtube.com/watch?v=LkolbURrtTs) · the layers explained with real devices, not just definitions
- Video: [Lower layers of the OSI model, Ben Eater](https://www.youtube.com/watch?v=MGAaTqFct_I) · builds the first layers on a real wire
- Video: [Network Layers Model (Networking Basics), Computerphile](https://www.youtube.com/watch?v=eelvWAURfdI) · why the stack is layered
- Article: [What is the OSI model?](https://www.cloudflare.com/learning/ddos/glossary/open-systems-interconnection-model-osi/) · Cloudflare, with an attack example at each layer
- Spec: [RFC 1122: Requirements for Internet Hosts, Communication Layers](https://www.rfc-editor.org/rfc/rfc1122) · the TCP/IP four-layer model stated by the IETF
- Book: [Computer Networking: A Top-Down Approach](https://gaia.cs.umass.edu/kurose_ross/) · chapter 1.5, protocol layers and their service models
:::

### Encapsulation: following one web request through every layer

::: plain
Imagine mailing a letter inside a chain of envelopes. You write the letter (your data) and put it in an envelope addressed to the right person at a company (transport). That goes into a bigger envelope with the street address (network). That goes into a courier bag labelled for the next depot only (link). At each depot the bag is opened, the next bag is chosen, and the envelopes inside never change. That wrapping is **encapsulation**; the receiver unwraps it in reverse order (**decapsulation**).
:::

**The steps for one request.** Your program calls `curl https://example.com/`. After the connection is set up, the HTTP request is the data. This is what each layer does with it:

1. **Application (layer 7).** HTTP produces bytes such as `GET / HTTP/1.1` plus headers (with TLS, these bytes are encrypted first).
2. **Transport (layer 4).** TCP cuts the stream into **segments** and adds a header: source port, destination port (80 or 443), sequence and acknowledgement numbers, flags, window size, checksum.
3. **Network (layer 3).** IP wraps each segment into a **packet** with a header: source and destination IP address, TTL (time to live), protocol number (6 for TCP), header checksum.
4. **Link (layer 2).** Ethernet wraps the packet into a **frame** with a header (destination MAC, source MAC, type) and a trailer (frame check sequence, FCS).
5. **Physical (layer 1).** The frame is sent as signals.

The names matter in interviews: **segment** (TCP) or **datagram** (UDP) at layer 4, **packet** at layer 3, **frame** at layer 2. People often say "packet" for all of them, which is fine in conversation but wrong when the question is precise.

[[fig:netintro_encap]]

**Prove it with real bytes.** This Python program builds that frame by hand for a small HTTP request, checks the IP checksum, peels the layers off again, and writes the frame as a capture file. It sends nothing on the network. The addresses are private and documentation addresses (`203.0.113.0/24` is reserved for examples by RFC 5737):

```python
import struct

def checksum(data):
    """Internet checksum (RFC 1071): ones' complement sum of 16-bit words."""
    if len(data) % 2:
        data += b"\x00"
    total = sum(struct.unpack("!%dH" % (len(data) // 2), data))
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return ~total & 0xFFFF

payload = b"GET / HTTP/1.1\r\nHost: example.com\r\n\r\n"                 # layer 7: HTTP
src, dst = bytes([192, 168, 1, 10]), bytes([203, 0, 113, 5])            # documentation address

def tcp_segment():                                                      # layer 4
    hdr = struct.pack("!HHIIBBHHH", 50000, 80, 1, 0, 5 << 4, 0x18, 65535, 0, 0)
    pseudo = src + dst + struct.pack("!BBH", 0, 6, len(hdr) + len(payload))
    csum = checksum(pseudo + hdr + payload)
    return hdr[:16] + struct.pack("!H", csum) + hdr[18:] + payload

segment = tcp_segment()
ip = struct.pack("!BBHHHBBH4s4s", (4 << 4) | 5, 0, 20 + len(segment), 0x1234, 0, 64, 6, 0, src, dst)
ip = ip[:10] + struct.pack("!H", checksum(ip)) + ip[12:]                # layer 3
packet = ip + segment
eth = bytes.fromhex("aabbccddeeff") + bytes.fromhex("112233445566") + struct.pack("!H", 0x0800)
frame = eth + packet                                                    # layer 2

print("HTTP payload :", len(payload), "bytes")
print("TCP segment  :", len(segment), "bytes (20 header + payload)")
print("IP packet    :", len(packet), "bytes (20 header + segment)")
print("Eth frame    :", len(frame), "bytes (14 header + packet, before the 4-byte FCS)")

# Receiver: peel the layers off again
ethertype = struct.unpack("!H", frame[12:14])[0]
ip_hdr = frame[14:34]
ver_ihl, _, total_len, _, _, ttl, proto, _, s, d = struct.unpack("!BBHHHBBH4s4s", ip_hdr)
print("EtherType    :", hex(ethertype), "(IPv4)")
print("IP           :", ".".join(map(str, s)), "->", ".".join(map(str, d)), "ttl", ttl, "protocol", proto, "(TCP)")
print("IP checksum valid:", checksum(ip_hdr) == 0)
sport, dport = struct.unpack("!HH", frame[34:38])
print("TCP ports    :", sport, "->", dport)
print("Application  :", frame[54:].split(b"\r\n")[0].decode())

# Save the frame as a capture file that tcpdump and Wireshark can open
with open("request.pcap", "wb") as f:
    f.write(struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1))   # global header, link type 1 = Ethernet
    f.write(struct.pack("<IIII", 1767286800, 0, len(frame), len(frame)) + frame)
print("wrote request.pcap")
# Output:
# HTTP payload : 37 bytes
# TCP segment  : 57 bytes (20 header + payload)
# IP packet    : 77 bytes (20 header + segment)
# Eth frame    : 91 bytes (14 header + packet, before the 4-byte FCS)
# EtherType    : 0x800 (IPv4)
# IP           : 192.168.1.10 -> 203.0.113.5 ttl 64 protocol 6 (TCP)
# IP checksum valid: True
# TCP ports    : 50000 -> 80
# Application  : GET / HTTP/1.1
# wrote request.pcap
```

Now let a real analyser judge your work. `tcpdump` can **read** a capture file without any special rights (only live capture needs root), so on a Mac:

```bash
tcpdump -nn -e -r request.pcap
```

```text
reading from file request.pcap, link-type EN10MB (Ethernet)
22:30:00.000000 11:22:33:44:55:66 > aa:bb:cc:dd:ee:ff, ethertype IPv4 (0x0800), length 91: 192.168.1.10.50000 > 203.0.113.5.80: Flags [P.], seq 1:38, ack 0, win 65535, length 37: HTTP: GET / HTTP/1.1
```

(The time is shown in the author's local time zone, so yours will differ.) Every layer is visible in one line: the MACs and EtherType (layer 2), the IP addresses (layer 3), the ports, flags and sequence numbers (layer 4), and the HTTP text (layer 7). Adding `-v` makes tcpdump verify the checksums, and it printed `cksum 0xa5a8 (correct)` for this frame, so the hand-built headers are valid. Open `request.pcap` in Wireshark, if you install it, to see the same fields in a tree.

**What changes at every hop.** The frame is rebuilt at each router; the packet is mostly kept.

| Field | Changes per hop? | Why |
|---|---|---|
| Source and destination MAC | Yes | MACs only make sense on one link |
| Source and destination IP | No (unless NAT) | They name the end hosts |
| TTL | Yes, minus 1 | Stops packets looping forever; at 0 the router drops it and sends an ICMP error |
| IP header checksum | Yes | Recomputed because TTL changed |
| TCP ports, sequence numbers | No (unless NAT) | Only the end hosts read them |
| Payload | No | Routers do not open it |

> **Pitfall:** The destination MAC of a packet for a faraway server is your **router's** MAC, not the server's. Your laptop only needs a MAC address for the next hop. If you capture traffic and are surprised that the MAC is not the server's, this is why.

> **Tip:** The overhead is easy to remember: Ethernet 14 bytes + IPv4 20 + TCP 20 = 54 bytes of headers before any data, and the most data a normal Ethernet frame carries is 1,500 bytes (the **MTU**, maximum transmission unit). Subtract the IP and TCP headers and you get the usual **MSS** (maximum segment size) of 1,460 bytes.

::: deeper
**Fragmentation and MTU.** If a packet is larger than the link's MTU, IPv4 routers may **fragment** it unless the "don't fragment" bit is set, in which case they drop it and return an ICMP "fragmentation needed" message. IPv6 routers never fragment: only the sender may. TCP avoids the problem by choosing segments that fit (MSS) and by path MTU discovery. Tunnels (VPN, VXLAN, GRE) add their own header and shrink the usable MTU, a classic cause of "small requests work, big ones hang".

**Headers on the wire.** On a real Ethernet link the frame is preceded by a preamble and start delimiter (8 bytes) and followed by a gap of 12 byte-times, and the 4-byte FCS at the end is checked by the network card, which is why a capture on your own machine usually does not show it. Capture tools also show frames before segmentation offload: a capture may show one giant "packet" of 60,000 bytes because the network card cuts it into real frames later.

**VLAN tags and tunnels.** An 802.1Q VLAN tag adds 4 bytes inside the Ethernet header. Tunnelling repeats the whole encapsulation: a VPN packet is an IP packet inside another IP packet, and cloud overlays such as VXLAN put a whole Ethernet frame inside a UDP datagram.

> **Interview:** "Walk me through what happens at each layer when you load a web page." Application: the browser writes an HTTP request (over TLS). Transport: TCP splits it into segments with ports and sequence numbers. Network: IP wraps each segment in a packet with source and destination IP. Link: Ethernet or Wi-Fi wraps the packet in a frame addressed to the next hop's MAC. At each router the frame is stripped and rebuilt, TTL goes down by one, and the packet is forwarded. The server reverses the process up its own stack.

> **Interview:** "What is the difference between a segment, a packet and a frame?" A segment is a TCP unit (layer 4), a packet is an IP unit (layer 3), and a frame is a link-layer unit (layer 2). Each is the payload of the one below it.

> **Interview:** "Does a router change the IP address?" Normally no: it lowers TTL and rewrites the MAC addresses. Only NAT changes IP addresses and ports.
:::

::: check
?? How many bytes of headers does a plain IPv4 TCP segment on Ethernet carry before the data?
54: 14 for Ethernet, 20 for IPv4 and 20 for TCP (without options).

?? Which address in a frame changes at every router hop and which does not?
The MAC addresses change at every hop; the source and destination IP addresses stay the same (unless NAT rewrites them).

?? Why can `tcpdump -r request.pcap` run without `sudo` while `tcpdump -i lo0` cannot?
Reading a file needs no privileges. Live capture opens a packet-capture device (BPF on macOS), which is restricted to administrators because it can see other users' traffic. On the author's Mac, `tcpdump -i lo0` answered "You don't have permission to capture on that device".
:::

::: resources
- Video: [Frame formats, Ben Eater](https://www.youtube.com/watch?v=1XrRT0CmzYw) · Ethernet frame bit by bit
- Video: [The Internet Protocol, Ben Eater](https://www.youtube.com/watch?v=rPoalUa4m8E) · the IP header fields explained
- Video: [OSI Model Layers 5, 6 and 7, Practical Networking](https://www.youtube.com/watch?v=2iFFRqzX3yE) · what the upper layers do with your data
- Article: [What is the maximum transmission unit (MTU)?](https://www.cloudflare.com/learning/network-layer/what-is-mtu/) · Cloudflare on MTU and fragmentation
- Docs: [tcpdump man page](https://www.tcpdump.org/manpages/tcpdump.1.html) · every flag, including `-r`, `-e`, `-nn` and `-X`
- Docs: [Wireshark User's Guide](https://www.wireshark.org/docs/wsug_html_chunked/) · the tool for reading capture files like `request.pcap`
- Spec: [RFC 791: Internet Protocol](https://www.rfc-editor.org/rfc/rfc791) · section 3.1 is the IPv4 header you just built
:::

### How the Internet is organised: ISPs, IXPs, autonomous systems and the tiers

::: plain
The Internet is not one network owned by one company. It is like the world's road system: each country, region and town runs its own roads, and agreements decide where they join and who pays for traffic that crosses a border. Each independently run network is an **autonomous system** (AS). Small networks pay bigger ones to carry their traffic, and networks of similar size often swap traffic for free at meeting points called **internet exchange points** (IXPs).
:::

**Who is who.**

| Term | Meaning |
|---|---|
| **ISP** (internet service provider) | A company that sells Internet access to homes, businesses or other networks |
| **Autonomous system (AS)** | A network (or group of networks) under one administration with one routing policy, identified by an **AS number** (ASN) |
| **Transit** | Paying a larger network to carry your traffic to the whole Internet |
| **Peering** | Two networks exchanging traffic directly, usually only for their own customers' traffic, often for free |
| **IXP** | A shared switch fabric (often in a data centre) where many networks connect and peer |
| **Tier 1** | An informal name for the networks that reach the whole Internet through peering alone and buy no transit |
| **Regional internet registry (RIR)** | One of five bodies that hand out IP blocks and ASNs: ARIN, RIPE NCC, APNIC, LACNIC, AFRINIC |
| **CDN** and **cloud network** | Large content and cloud networks (Google, Cloudflare, AWS, Microsoft) with their own backbones that connect straight to ISPs |

[[fig:netintro_internet]]

**How traffic crosses providers.** Your home router hands a packet to your ISP. If the destination is on the same ISP, it stays inside. Otherwise the ISP passes it to a network it has an agreement with: a **transit** provider (it pays), or a **peer** (often a swap, directly or at an IXP). Routers inside one AS use an interior routing protocol (such as OSPF); the ASes themselves exchange reachability with **BGP** (the Border Gateway Protocol, RFC 4271), which is the "routing protocol of the Internet". Each AS announces "I can reach these IP blocks" and its neighbours pass that on, with the path of AS numbers attached.

**The business rule.** A provider sends traffic where it is cheapest: to a customer (it earns money), then to a peer (free), and only last to a transit provider (it pays). This shapes real routes more than distance does, which is why a packet between two nearby cities can sometimes leave the country.

**Look up who owns an address.** The Team Cymru project answers ASN questions through DNS, which you can query with `dig`. First an address of `example.com` from the earlier `dig`, then a lookup of the ASN it returns:

```bash
dig +short TXT 154.23.20.104.origin.asn.cymru.com     # the address 104.20.23.154, digits reversed
dig +short TXT AS13335.asn.cymru.com
```

```text
"13335 | 104.20.16.0/20 | US | arin | 2014-03-28"
"13335 | US | arin | 2010-07-14 | CLOUDFLARENET - Cloudflare, Inc., US"
```

The first line says the address belongs to a block announced by AS 13335 and registered with ARIN. The second names the owner. One more, for Google's public DNS address `8.8.8.8`:

```bash
dig +short TXT 8.8.8.8.origin.asn.cymru.com
dig +short TXT AS15169.asn.cymru.com
```

```text
"15169 | 8.8.8.0/24 | US | arin | 2023-12-28"
"15169 | US | arin | 2000-03-30 | GOOGLE - Google LLC, US"
```

These are harmless DNS lookups about public addresses. The dates are registration dates and can change over time, so your own run may differ.

**See the path.** `traceroute` lists the routers between you and a destination. On the author's Mac, a trace to `example.com` showed five hops: the home router (a private `192.168.x.x` address), two ISP routers, a router belonging to the destination's network, and the destination itself. Yours will show your own ISP. The simplest trace is to your own machine:

```bash
traceroute -m 3 -q 1 127.0.0.1
```

```text
traceroute to 127.0.0.1 (127.0.0.1), 3 hops max, 40 byte packets
 1  localhost (127.0.0.1)  0.220 ms
```

> **Pitfall:** Lines of stars (`* * *`) in a traceroute do not always mean a failure. Many routers rate-limit or ignore the probe packets, yet still forward your traffic. Judge by whether later hops answer.

> **Tip:** Cloud networking is this picture in miniature. Your VPC is a private network; traffic to a Google or AWS service usually enters the provider's backbone near you, stays on it, and exits near the destination. That is why cross-region traffic inside one cloud is often faster and steadier than a path over the public Internet.

::: deeper
**Tiers are informal.** "Tier 1" is not a formal status. It describes a handful of very large networks that interconnect by settlement-free peering and can reach every destination without buying transit. Tier 2 networks peer widely but still buy some transit; tier 3 mostly buy transit. Today large content networks and clouds build their own global backbones and peer directly with ISPs, so traffic is flatter than the old three-tier picture.

**ASNs and registries.** Originally ASNs were 16 bits; RFC 6793 extended them to 32 bits. Some ASNs are reserved for documentation (64496 to 64511, RFC 5398), which is why the figure uses 64496 and 64497. IANA gives blocks of addresses and ASNs to the five RIRs, and the RIRs give them to organisations.

**BGP is built on trust.** A BGP speaker believes what its neighbours announce. A mistake or a malicious announcement can pull traffic toward the wrong network (a **route leak** or **hijack**). A well-known case: in February 2008 an ISP in Pakistan announced a more specific route for YouTube's addresses to block it locally, and it leaked worldwide, making YouTube unreachable for a while. The main defence is **RPKI** (RFC 6480): owners sign statements about which AS may announce their prefixes, and networks drop announcements that do not match. Later in the course we come back to this in the security sections.

**Why this matters to you.** "The site is slow only from one ISP" is often a peering or transit problem, not your application. A data engineer copying terabytes between clouds pays for egress because it crosses an AS boundary. And knowing your provider's ASN helps when reading firewall allow-lists, since many services publish their ranges per ASN.

> **Interview:** "What is the difference between transit and peering?" In transit, a customer pays a larger network to carry its traffic to the whole Internet. In peering, two networks exchange traffic for their own customers directly, usually without payment, because both benefit. An IXP lets many networks peer over one shared switch.

> **Interview:** "What is an autonomous system and how do they talk?" A network or group of networks under one administration with a single routing policy and an AS number. ASes exchange reachability for IP prefixes using BGP, announcing which prefixes they can reach and the AS path to get there.
:::

::: check
?? What is an IXP and why do networks join one?
An Internet exchange point is a shared switch fabric where many networks connect. Joining lets a network peer with many others over one connection, which cuts transit cost and usually reduces latency.

?? Which protocol do autonomous systems use to exchange routes, and what does it announce?
BGP. Each AS announces the IP prefixes it can reach, with the list of ASes the traffic would cross.

?? Use the `dig` lookups above to find which AS announces the block containing `8.8.8.8`.
AS 15169, which the second lookup names as Google LLC; the block announced is `8.8.8.0/24`.
:::

::: resources
- Video: [BGP: Border Gateway Protocol, Computerphile](https://www.youtube.com/watch?v=O6tCoD5c_U0) · how networks announce routes to each other
- Video: [What is an Internet Exchange Point (IXP)?](https://www.youtube.com/watch?v=bJG3UFpaqmE) · what happens inside the building
- Video: [The Internet: Crash Course Computer Science #29](https://www.youtube.com/watch?v=AEaKrq3SpW8) · IP addresses, DNS, routes in one short video
- Article: [What is an autonomous system?](https://www.cloudflare.com/learning/network-layer/what-is-an-autonomous-system/) · Cloudflare Learning Center
- Article: [What is BGP?](https://www.cloudflare.com/learning/security/glossary/what-is-bgp/) · Cloudflare, including route leaks and hijacks
- Lab: [PeeringDB](https://www.peeringdb.com/) · the public database of networks, IXPs and their connections: search for your ISP
- Spec: [RFC 4271: A Border Gateway Protocol 4 (BGP-4)](https://www.rfc-editor.org/rfc/rfc4271) · the protocol itself
:::

### Latency, bandwidth, throughput, jitter and packet loss

::: plain
Picture a water pipe. **Bandwidth** is how wide the pipe is, **latency** is how long the first drop takes to get from one end to the other, and **throughput** is how much water you actually get per second in practice. A wide pipe can still be slow to start, which is why a satellite link with high bandwidth still feels sluggish when you type. **Jitter** is how uneven the delay is, and **packet loss** is water leaking out on the way.
:::

**The five measures.**

| Measure | Meaning | Unit | Typical tool |
|---|---|---|---|
| **Latency** | Time for one packet to travel from A to B (one-way) | ms | `ping` gives the round trip |
| **RTT** (round-trip time) | Time to go there and back | ms | `ping`, `curl -w` |
| **Bandwidth** | Maximum rate the link can carry | bit/s (Mbit/s, Gbit/s) | link speed, provider plan |
| **Throughput** | Rate you really achieve | bit/s | a transfer test, `iperf3` |
| **Jitter** | Variation of delay between packets | ms | the `stddev` figure of `ping` |
| **Packet loss** | Share of packets that never arrive | % | `ping` statistics |

Careful with units. Network speeds are in **bits** per second (a "100 Mbit/s" link), file sizes in **bytes**. Divide by 8: 100 Mbit/s is at most 12.5 MB/s, less after header overhead.

**Where latency comes from.** A packet's delay on one hop is the sum of four parts:

1. **Propagation delay**: the time the signal needs to cross the distance. Light in optical fibre travels at about two-thirds of the speed of light in vacuum (glass has a refractive index near 1.47), roughly 200,000 km/s. This one cannot be improved by buying a bigger pipe.
2. **Transmission delay**: packet size divided by link bandwidth.
3. **Queueing delay**: time waiting in a router buffer. It varies, so it creates jitter.
4. **Processing delay**: the router looking up the next hop (microseconds).

Run the numbers. This script uses the fibre speed and approximate great-circle distances to give the **physical minimum** round trip, which no engineering can beat:

```python
C = 299_792_458          # speed of light in vacuum, m/s
FIBRE = C / 1.47         # light in glass fibre (refractive index about 1.47)

def one_way_ms(km):
    return km * 1000 / FIBRE * 1000

for name, km in [("same city", 50), ("Mumbai - Singapore", 3900), ("Mumbai - Frankfurt", 6600), ("New York - London", 5570)]:
    print(f"{name:20s} {km:5d} km  one-way {one_way_ms(km):5.1f} ms  minimum RTT {2 * one_way_ms(km):5.1f} ms")

def transmit_ms(size_bytes, bits_per_s):
    return size_bytes * 8 / bits_per_s * 1000

print()
print("1500-byte packet on 100 Mbit/s:", round(transmit_ms(1500, 100e6), 3), "ms")
print("1500-byte packet on 1 Gbit/s  :", round(transmit_ms(1500, 1e9), 3), "ms")
# Output:
# same city               50 km  one-way   0.2 ms  minimum RTT   0.5 ms
# Mumbai - Singapore    3900 km  one-way  19.1 ms  minimum RTT  38.2 ms
# Mumbai - Frankfurt    6600 km  one-way  32.4 ms  minimum RTT  64.7 ms
# New York - London     5570 km  one-way  27.3 ms  minimum RTT  54.6 ms
#
# 1500-byte packet on 100 Mbit/s: 0.12 ms
# 1500-byte packet on 1 Gbit/s  : 0.012 ms
```

Real cables are not straight lines, and routers add delay, so measured RTTs are higher than these minimums.

**Measure it.** Round trip to your own machine, then to a public site:

```bash
ping -c 3 127.0.0.1
```

```text
64 bytes from 127.0.0.1: icmp_seq=0 ttl=64 time=0.063 ms
64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.229 ms
64 bytes from 127.0.0.1: icmp_seq=2 ttl=64 time=0.330 ms

--- 127.0.0.1 ping statistics ---
3 packets transmitted, 3 packets received, 0.0% packet loss
round-trip min/avg/max/stddev = 0.063/0.207/0.330/0.110 ms
```

The last line gives min, average, maximum and standard deviation (a rough jitter measure), and the line before it gives packet loss. Against `example.com`, `ping -c 2 example.com` gave `round-trip min/avg/max/stddev = 6.126/6.313/6.500/0.187 ms` from the author's location: a nearby CDN server. For one web request, `curl` can split the time into stages:

```bash
curl -s -o /dev/null -w 'dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' https://example.com
```

```text
dns=0.002726 tcp=0.008356 tls=0.019849 ttfb=0.030661 total=0.030858
```

The times are cumulative, in seconds: DNS was answered after 2.7 ms, the TCP connection was open at 8.4 ms (one round trip more), TLS finished at 19.8 ms, and the first byte of the answer arrived at 30.7 ms. Your numbers will differ, but the shape is the lesson: each setup step costs at least one round trip, so **latency, not bandwidth, dominates small requests**.

**Bandwidth-delay product.** A link is like a pipe with a length (delay) and a width (bandwidth). The amount of data "in flight" when the pipe is full is the **bandwidth-delay product** (BDP):

`BDP = bandwidth × round-trip time`

A sender must keep at least a BDP of unacknowledged data outstanding to fill the pipe; otherwise it idles waiting for acknowledgements. The same script style shows the consequence for a single TCP connection with a small window:

```python
for mbps, rtt in [(100, 20), (1000, 100), (10_000, 150)]:
    bdp = mbps * 1e6 * rtt / 1000 / 8
    print(f"{mbps:6d} Mbit/s x {rtt:3d} ms RTT -> bandwidth-delay product {bdp / 1e6:.2f} MB")

window = 64 * 1024      # a 64 KiB window, no scaling
for rtt in (1, 20, 100):
    print(f"64 KiB window, RTT {rtt:3d} ms -> max {window * 8 / (rtt / 1000) / 1e6:8.1f} Mbit/s")
# Output:
#    100 Mbit/s x  20 ms RTT -> bandwidth-delay product 0.25 MB
#   1000 Mbit/s x 100 ms RTT -> bandwidth-delay product 12.50 MB
#  10000 Mbit/s x 150 ms RTT -> bandwidth-delay product 187.50 MB
#
# 64 KiB window, RTT   1 ms -> max    524.3 Mbit/s
# 64 KiB window, RTT  20 ms -> max     26.2 Mbit/s
# 64 KiB window, RTT 100 ms -> max      5.2 Mbit/s
```

A connection limited to a 64 KiB window on a 100 ms path cannot exceed about 5 Mbit/s, however fast the link is. That is why modern TCP uses window scaling and why cross-region copies are often sped up by using several parallel connections.

> **Pitfall:** Bandwidth is not speed. Upgrading a 100 Mbit/s link to 1 Gbit/s does nothing for the time of a small request to a server 150 ms away.

> **Tip:** For a quick feel, remember that light in fibre needs about 5 ms per 1,000 km one way, so about 1 ms of round trip per 100 km. The script above gives 38 ms minimum between Mumbai and Singapore, and real paths add routing detours and queues on top.

::: deeper
**Throughput is below bandwidth.** Headers take space (about 5% on a 1,500-byte frame), retransmissions waste capacity, and protocol windows limit rates. **Goodput** is the useful application data per second, excluding headers and retransmitted copies. A commonly quoted estimate for TCP throughput under random loss (Mathis et al.) is rate ≈ MSS / (RTT × √loss) with a constant near 1.2, so both higher RTT and even 1% loss hurt a lot. Treat it as an order-of-magnitude guide, not a promise.

**Jitter and real-time traffic.** Video calls and gaming care about jitter more than average latency, so receivers buffer a little to smooth it. **Bufferbloat** is the name for oversized router buffers: they avoid loss, but a full buffer adds hundreds of milliseconds of queueing delay, so a big upload makes your video call stutter. Active queue management (fq_codel, CAKE) is the fix.

**Measuring properly.** `ping` uses ICMP, which some networks rate-limit or deprioritise, so its RTT can differ from TCP's. `traceroute` shows where delay grows. `iperf3` (needs a server at the other end you control) measures throughput. In clouds, measure between your own instances, never run load tests against hosts you do not own.

**For a data engineer.** Kafka replication across regions, Spark shuffles across zones, and bulk loads from on-premises to Cloud Storage are all bound by RTT and window size before they are bound by the link. Typical fixes: larger TCP buffers, parallel streams or multipart upload, compression, and keeping chatty components in one zone.

> **Interview:** "Latency versus bandwidth?" Latency is the delay for one packet (or round trip); bandwidth is the maximum data per second. A truck of hard disks has huge bandwidth and terrible latency. Small interactive requests are latency-bound; bulk transfers are bandwidth-bound, and long fat links also need a large window.

> **Interview:** "What is the bandwidth-delay product and why does it matter?" Bandwidth multiplied by round-trip time: the amount of data that must be in flight to keep a link full. If the TCP window is smaller than the BDP, the sender waits for acknowledgements and throughput is window divided by RTT, not the link speed.

> **Interview:** "A page is slow only for users far from the server. What do you check?" RTT (physical distance, so add a CDN or a closer region), the number of round trips per request (connection reuse, HTTP/2 or HTTP/3, TLS resumption), and then throughput. The fix for distance is to move the data closer; the fix for round trips is to make fewer of them.
:::

::: check
?? A link has 1 Gbit/s bandwidth and 80 ms round-trip time. What is the bandwidth-delay product?
1 Gbit/s × 0.08 s = 80 Mbit = 10 MB. A sender needs about 10 MB in flight to fill the link.

?? Why does the TCP connection setup matter more than bandwidth for a tiny request to a far server?
Each step (DNS, TCP handshake, TLS handshake, the request itself) costs at least one round trip, and the payload is too small to be limited by bandwidth. The `curl -w` output shows this.

?? What does the `stddev` number in the `ping` summary tell you?
It is a rough measure of jitter: how much the round-trip times vary around their average.
:::

::: resources
- Book: [High Performance Browser Networking: Primer on latency and bandwidth](https://hpbn.co/primer-on-latency-and-bandwidth/) · Ilya Grigorik, free online, the best short chapter on this topic
- Video: [RTT and Bandwidth Delay Product Explained](https://www.youtube.com/watch?v=LsmMeENVORI) · network performance fundamentals for engineers
- Video: [Traceroute Explained, real world examples](https://www.youtube.com/watch?v=HgYuBN0ZYu0) · finding where delay is added
- Article: [What is latency?](https://www.cloudflare.com/learning/performance/glossary/what-is-latency/) · Cloudflare Learning Center
- Article: [Latency Numbers Every Programmer Should Know](https://colin-scott.github.io/personal_website/research/interactive_latency.html) · an interactive table of typical delays, from a CPU cache to a round trip between continents
- Docs: [ping man page (macOS)](https://ss64.com/mac/ping.html) · flags differ between macOS and Linux
- Docs: [curl: the `--write-out` variables](https://everything.curl.dev/usingcurl/verbose/writeout.html) · every timing variable used above
:::

## Getting started

The second group is practical. Networking is full of names, numbers and documents, so first you learn where the rules are written and how to read them, then the identifiers that appear in every tool, then the commands that show you what is happening, and finally a sandbox where you can break things safely.

### Standards bodies and documents: IETF, RFCs, IEEE and how to read an RFC

::: plain
Everyone can build a chair, but to make sure doors, plugs and screws fit together, people publish specifications. Networking has the same need: a laptop from one company must talk to a router from another. The specifications are written by open groups: the **IETF** writes the Internet's protocols as numbered documents called **RFCs** (Requests for Comments), and the **IEEE** writes standards for Ethernet and Wi-Fi. Reading the original document settles arguments that blog posts cannot.
:::

**Who writes what.**

| Body | What it standardises | Where to find it |
|---|---|---|
| **IETF** (Internet Engineering Task Force) | IP, TCP, UDP, DNS, HTTP, TLS, BGP, QUIC, and most of the Internet's protocols | RFCs at `rfc-editor.org` |
| **IEEE** 802 committees | Ethernet (802.3), Wi-Fi (802.11), VLAN tags (802.1Q) | `standards.ieee.org`; the older 802 standards are free through the IEEE "Get Program" |
| **W3C** and **WHATWG** | Web formats: HTML, the DOM, Fetch, CSS | `w3.org`, `spec.whatwg.org` |
| **ISO/IEC** and **ITU-T** | The OSI model (ISO/IEC 7498-1), many telecom standards | paid, mostly |
| **IANA** and **ICANN** | The registries: protocol numbers, port numbers, the DNS root, IP address blocks (through the RIRs) | `iana.org` |

The IETF has no members and no voting. It works by "rough consensus and running code": anyone can join mailing lists, proposals are written as **Internet-Drafts**, and a draft that is accepted becomes an RFC with a permanent number.

**RFC types.** Look at the header of any RFC.

- **Standards Track** (Proposed Standard, then Internet Standard): the real protocol specifications.
- **Best Current Practice (BCP)**: operational advice, such as RFC 8174 (how to read MUST and SHOULD).
- **Informational** and **Experimental**: useful descriptions and trials.
- Old RFCs are **obsoleted** by newer ones. RFC 793 (the original TCP) was obsoleted by RFC 9293 in August 2022, so learn from the new one. RFCs never change once published: a fix is a new RFC or an **erratum**.

**Read an RFC header.** Fetch one and look at its first lines (the RFC Editor serves plain text):

```bash
curl -s https://www.rfc-editor.org/rfc/rfc9293.txt | sed -n 1,9p
```

```text
Internet Engineering Task Force (IETF)                      W. Eddy, Ed.
STD: 7                                                       MTI Systems
Request for Comments: 9293                                   August 2022
Obsoletes: 793, 879, 2873, 6093, 6429, 6528,                            
           6691                                                         
Updates: 1011, 1122, 5961                                               
Category: Standards Track                                               
ISSN: 2070-1721                                                         
```

Read it like this: RFC 9293 is the TCP specification (its title, Transmission Control Protocol, follows a few lines later), it is **Standard 7** (STD 7), it replaces seven older RFCs, and it updates three others. The stale RFC 793 now points you here.

**How to read one, for the first time.**

1. **Start with the abstract and the introduction.** Skip the rest if they answer your question.
2. **Find the figures.** Headers are drawn as 32-bit-wide boxes; in RFC 9293 the TCP header is in section 3.1 and in RFC 791 the IPv4 header is in section 3.1. Find them with `grep`:

```bash
curl -s https://www.rfc-editor.org/rfc/rfc9293.txt | grep -n "^3\.1\."
curl -s https://www.rfc-editor.org/rfc/rfc791.txt | grep -n "^3\.1\."
```

```text
277:3.1.  Header Format
831:3.1.  Internet Header Format
```

3. **Learn the key words.** "MUST", "MUST NOT", "SHOULD", "MAY" have exact meanings, defined in RFC 2119 and clarified in RFC 8174 (they mean this only in capital letters). A MUST is a requirement for every implementation, a SHOULD allows deviations if you understand the consequence.
4. **Read the state machine or the algorithm sections** only after you understand the fields.
5. **Check "Obsoleted by" and "Updated by".** The RFC Editor page for an RFC, or the IETF datatracker, shows them at the top. Reading an outdated RFC is the commonest mistake.

> **Pitfall:** Search results often lead to old RFCs. TCP is not RFC 793 any more, and HTTP semantics are not RFC 2616 any more (they are RFC 9110). Always open the RFC's page and look for "Obsoleted by".

> **Tip:** `https://www.rfc-editor.org/rfc/rfcNNNN` always works, for example `.../rfc791`, and the search form on the RFC Editor site filters by keyword and status. Bookmark the RFC index.

::: deeper
**Numbers you will meet.** IPv4 is RFC 791 (STD 5). IPv6 is RFC 8200 (STD 86). TCP is RFC 9293 (STD 7). UDP is RFC 768. HTTP semantics are RFC 9110, HTTP/2 is RFC 9113, HTTP/3 is RFC 9114, and QUIC is RFC 9000. The old DNS specifications are RFC 1034 and 1035. Learning which number belongs to which protocol pays off in interviews, but do not memorise them all: know where to look them up.

**Process and status.** A draft becomes a Proposed Standard after working-group and IESG review. Few RFCs ever advance to "Internet Standard" because Proposed Standard is treated as good enough. RFC numbers are assigned in order and never reused, and the prefix STD, BCP or FYI groups documents under a stable name that always points at the latest RFC.

**Standards versus reality.** Implementations differ. Real TCP stacks follow RFCs with local tuning (congestion control algorithms such as CUBIC, BBR), and security behaviour often matters more than wording: many attacks exploit places where two implementations read a "SHOULD" differently. When you debug a protocol, read the RFC, then test the real server with `curl -v` or a capture.

**IEEE and Wi-Fi.** The Wi-Fi Alliance names versions for marketing (Wi-Fi 6 is 802.11ax, Wi-Fi 7 is 802.11be), while the technical text is in the IEEE standard. Wireshark's documentation and vendor guides usually summarise them better than the standard.

> **Interview:** "What is an RFC?" A numbered document from the IETF and RFC Editor that describes Internet protocols, practices or experiments. Standards Track RFCs are the protocol specifications; RFCs are permanent and are superseded by newer ones rather than edited. MUST and SHOULD in capitals have defined meanings (RFC 2119 and RFC 8174).

> **Interview:** "Where is the TCP header defined, and what are its fields?" In RFC 9293 (which replaced RFC 793): source port, destination port, sequence number, acknowledgement number, data offset, flags (SYN, ACK, FIN, RST, PSH, URG and others), window, checksum, urgent pointer and options.
:::

::: check
?? What does "Obsoletes: 793" in the header of RFC 9293 tell you?
RFC 9293 replaces RFC 793, so 9293 is the current TCP specification and 793 should be treated as historical.

?? What is the difference between MUST and SHOULD in an RFC?
MUST is an absolute requirement. SHOULD allows an implementation to deviate when there is a good reason and the consequences are understood. Both carry this meaning only when written in capital letters (RFC 8174).

?? Which body standardises Wi-Fi, and which standardises TCP?
The IEEE (802.11) standardises Wi-Fi. The IETF standardises TCP, in RFC 9293.
:::

::: resources
- Video: [RFC (Request For Comment) Explained, Computerphile](https://www.youtube.com/watch?v=8IXLpoN8Xj0) · what RFCs are and how they came about
- Video: [Understanding IETF RFCs: The Good, The Bad and The Ugly](https://www.youtube.com/watch?v=nm_doy-1VFk) · tips on reading them critically
- Docs: [RFC Editor: search and index](https://www.rfc-editor.org/search/rfc_search_detail.php) · find any RFC, see its status and what obsoletes it
- Article: [How the IETF works](https://www.ietf.org/about/introduction/) · the IETF's own introduction
- Spec: [RFC 2119: Key words for use in RFCs](https://www.rfc-editor.org/rfc/rfc2119) · MUST, SHOULD and MAY defined
- Spec: [RFC 8174: Ambiguity of uppercase vs lowercase in RFC 2119 key words](https://www.rfc-editor.org/rfc/rfc8174) · the clarification
- Spec: [RFC 9293: Transmission Control Protocol](https://www.rfc-editor.org/rfc/rfc9293) · read section 3.1 today
:::

### Addresses and identifiers at a glance: MAC, IP, port, hostname and URL

::: plain
Reaching a person in a big company needs several pieces: a country and a street (which building), a floor and desk number (which room), and a name (which person). A network works the same way. A **MAC address** says which network card on this local link, an **IP address** says which machine on the Internet, a **port** says which program on that machine, and a **hostname** or **URL** is the human-friendly name you type, which gets translated into the numbers.
:::

**Which identifier lives at which layer.**

| Identifier | Layer | Example | Scope | Who assigns it |
|---|---|---|---|---|
| **MAC address** | 2 | `aa:bb:cc:dd:ee:ff` (48 bits) | One local link | The card's maker (first 3 bytes name the vendor), or software |
| **IP address** | 3 | `203.0.113.5` (IPv4, 32 bits), `2001:db8::1` (IPv6, 128 bits) | Global, or private inside a network | Your network (DHCP, static) from a block given by the RIRs |
| **Port** | 4 | `443` (16 bits, 0 to 65535) | One machine | The program or the operating system |
| **Hostname** | 7 (DNS) | `shop.example.com` | Global, through DNS | The domain owner |
| **URL** | 7 (web) | `https://shop.example.com:8443/orders/42?sort=date#reviews` | Global | The site's owner |

A conversation is identified by five values, the **5-tuple**: protocol, source IP, source port, destination IP, destination port. Firewalls, NAT tables and load balancers all track flows by it. A server at port 443 can hold thousands of connections because each client has a different source IP or source port.

**Ports.** Ports are numbered 0 to 65535. **Well-known ports** (0 to 1023) are for standard services: 22 SSH, 53 DNS, 80 HTTP, 443 HTTPS. **Registered ports** (1024 to 49151) are assigned by IANA on request (5432 PostgreSQL, 9092 Kafka by convention). The rest are **ephemeral** ports that the operating system hands to clients for the source side of a connection. The exact ephemeral range is an operating system choice:

```bash
sysctl net.inet.ip.portrange.first net.inet.ip.portrange.last     # macOS
```

```text
net.inet.ip.portrange.first: 49152
net.inet.ip.portrange.last: 65535
```

The same question inside a Linux container (`cat /proc/sys/net/ipv4/ip_local_port_range`) gives `32768	60999`, the Linux default, so the ranges differ. Python reads the standard service names from the system database:

```python
import socket
print(socket.getservbyname("https"), socket.getservbyname("ssh"), socket.getservbyport(53, "udp"))
# Output:
# 443 22 domain
```

**Break a URL apart.** A URL is a structured string. `urllib` in Python's standard library splits it:

```python
from urllib.parse import urlsplit
u = urlsplit("https://user@shop.example.com:8443/orders/42?sort=date&page=2#reviews")
print(u.scheme, u.username, u.hostname, u.port, u.path, u.query, u.fragment, sep="\n")
# Output:
# https
# user
# shop.example.com
# 8443
# /orders/42
# sort=date&page=2
# reviews
```

The scheme (`https`) picks the protocol and default port; the host is resolved by DNS to IP addresses; the port overrides the default; the path and query are sent to the server inside the HTTP request; and the **fragment** (`#reviews`) never leaves your browser.

**See the addresses on your own Mac.** Your loopback interface and the local neighbour (ARP) table show layers 3 and 2 together:

```bash
ifconfig lo0 | head -4
arp -an | head -3
```

```text
lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384
	options=1203<RXCSUM,TXCSUM,TXSTATUS,SW_TIMESTAMP>
	inet 127.0.0.1 netmask 0xff000000
	inet6 ::1 prefixlen 128 
? (192.168.1.1) at <mac> on en0 ifscope [ethernet]
? (192.168.1.3) at <mac> on en0 ifscope [ethernet]
? (192.168.1.4) at <mac> on en0 ifscope [ethernet]
```

The MAC addresses in the second command are replaced by `<mac>` here for privacy; on your screen you see six pairs of hex digits. `ifconfig`, `arp` and `networksetup` are macOS commands (Linux uses `ip addr`, `ip neigh` and `nmcli`).

**Special addresses to recognise.**

| Range | Meaning |
|---|---|
| `127.0.0.0/8`, `::1` | Loopback: this machine only |
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | Private IPv4 (RFC 1918), not routed on the public Internet |
| `169.254.0.0/16` | Link-local: self-assigned when DHCP fails |
| `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` | Documentation only (RFC 5737) |
| `100.64.0.0/10` | Carrier-grade NAT (RFC 6598) |

> **Pitfall:** A MAC address is not a secure identity. It is sent in the clear and can be changed by software, and modern phones randomise it per Wi-Fi network on purpose. Never use MAC filtering as your only access control.

> **Tip:** When a service "is not reachable", ask four separate questions in order: does the name resolve (hostname to IP)? Is the IP reachable (routing)? Is the port open (transport)? Does the application answer (layer 7)? Each identifier matches one question.

::: deeper
**Why both MAC and IP?** The MAC only needs to be unique on one link and lets the switch deliver a frame to the right port. The IP gives hierarchical structure (a prefix names a whole network), so routers can hold one entry for millions of hosts. ARP connects them: "who has 192.168.1.1? tell me your MAC". IPv6 uses Neighbour Discovery instead.

**NAT and the 5-tuple.** Home and cloud networks usually use private IPs behind a NAT gateway that rewrites the source IP and port of outgoing packets and remembers the mapping. From the outside, thousands of hosts share one public address and are told apart by source port. That is also why an inbound connection to a private host does not work unless you forward a port.

**Names and resolution.** A hostname is a DNS name. `localhost` resolves to `127.0.0.1` or `::1` (Python's `getaddrinfo("localhost", 80)` returned the IPv6 `::1` first on the author's Mac, which is why a server bound only to IPv4 can seem unreachable as `localhost`). A reverse lookup maps an IP back to a name: `dig +short -x 8.8.8.8` returned `dns.google.`.

**Sockets.** A **socket** is the operating system object a program uses for one endpoint, identified by IP and port. A listening server keeps a socket bound to a port, and each accepted connection gets its own socket tied to one 5-tuple.

> **Interview:** "What is the difference between a MAC address and an IP address?" A MAC is a layer 2 hardware address, meaningful only on one local link, used by switches. An IP is a layer 3 logical address, structured by network, used by routers across the Internet. A frame's MACs change at each hop; the IPs stay the same end to end.

> **Interview:** "How does a server handle thousands of clients on port 443?" Each connection is identified by the full 5-tuple, so many clients (different source IPs and ports) can talk to the same destination IP and port. The server's operating system keeps one socket per connection.

> **Interview:** "What happens when you type a URL?" Parse the URL; resolve the hostname through DNS; open a TCP connection to the IP and port (443 for HTTPS); do the TLS handshake; send the HTTP request; read the response. Each step uses one identifier from this topic.
:::

::: check
?? Which identifier lets one machine run a web server and an SSH server at the same time?
The port number (layer 4). Both use the same IP address but different ports (443 or 80, and 22).

?? In `https://user@shop.example.com:8443/orders/42?sort=date#reviews`, which parts are sent to the server in the HTTP request?
The path and query (`/orders/42?sort=date`), plus the host in the Host header. The fragment `#reviews` stays in the browser, and the username is not sent in the request line.

?? Is `172.20.5.9` a public address?
No. It is inside `172.16.0.0/12`, one of the private ranges in RFC 1918.
:::

::: resources
- Video: [ARP: Mapping between IP and Ethernet, Ben Eater](https://www.youtube.com/watch?v=aamG4-tH_m8) · how an IP address becomes a MAC address
- Video: [Kurose and Ross, Computer Networking Lecture 1](https://www.youtube.com/watch?v=ywSAEPmAOVs) · the addressing ideas in context
- Article: [What is an IP address?](https://www.cloudflare.com/learning/dns/glossary/what-is-my-ip-address/) · Cloudflare Learning Center
- Article: [What is a URL?](https://developer.mozilla.org/en-US/docs/Learn_web_development/Howto/Web_mechanics/What_is_a_URL) · MDN, every part of a URL
- Docs: [IANA Service Name and Transport Protocol Port Number Registry](https://www.iana.org/assignments/service-names-port-numbers/service-names-port-numbers.xhtml) · the official list of ports
- Spec: [RFC 1918: Address Allocation for Private Internets](https://www.rfc-editor.org/rfc/rfc1918) · the private ranges
- Spec: [RFC 5737: IPv4 Address Blocks Reserved for Documentation](https://www.rfc-editor.org/rfc/rfc5737) · safe addresses for examples
:::

### A first tour of the toolbox: ping, traceroute, dig, curl, nc and tcpdump

::: plain
A mechanic does not guess why the engine is loud; they listen with a stethoscope, check the oil, and read the error codes. Network engineers do the same with a small set of command-line tools, each one asking a different question about a different layer. You do not need to memorise dozens of tools: learn one per layer, and use them in order from the bottom up.
:::

**One command per layer.**

| Question | Layer | Tool | Example |
|---|---|---|---|
| Is the link up, what are my addresses? | 1 to 3 | `ifconfig` (macOS), `ip addr` (Linux) | `ifconfig en0` |
| Who is my neighbour on this link? | 2 | `arp -a`, `ip neigh` | `arp -an` |
| Is the host reachable, how fast? | 3 | `ping` | `ping -c 3 example.com` |
| Which route do packets take? | 3 | `traceroute` (macOS, Linux), `mtr` | `traceroute example.com` |
| Is the port open? | 4 | `nc` (netcat) | `nc -zv 127.0.0.1 8765` |
| Which programs are listening? | 4 | `lsof -i`, `netstat`, `ss` (Linux) | `lsof -nP -iTCP -sTCP:LISTEN` |
| Does the name resolve? | 7 (DNS) | `dig`, `nslookup` | `dig +short example.com` |
| Does the application answer? | 7 (HTTP) | `curl` | `curl -v https://example.com` |
| What is really on the wire? | all | `tcpdump`, Wireshark | `sudo tcpdump -i en0 -nn port 53` |

**Try them, on your own machine.** Start a throwaway web server on the loopback address only, serving a folder with one small file, then ask it questions:

```bash
echo hello > index.html
python3 -m http.server 8765 --bind 127.0.0.1 &
```

Layer 4, is the port open, and which program owns it:

```bash
nc -zv 127.0.0.1 8765
nc -zv -w 2 127.0.0.1 8799        # a port nothing listens on
lsof -nP -iTCP:8765 -sTCP:LISTEN
```

```text
Connection to 127.0.0.1 port 8765 [tcp/ultraseek-http] succeeded!
nc: connectx to 127.0.0.1 port 8799 (tcp) failed: Connection refused
COMMAND  PID      USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
Python  5403 you         3u  IPv4 0x21623809afd74e5a      0t0  TCP 127.0.0.1:8765 (LISTEN)
```

(The user name column was replaced with `you`.) `-z` means "just connect, send nothing", `-v` adds a message. The label `ultraseek-http` is only the name your system database gives to port 8765, not what runs there. Layer 7, ask it properly, with a timing breakdown:

```bash
curl -s -o /dev/null -w 'connect=%{time_connect}s total=%{time_total}s code=%{http_code}\n' http://127.0.0.1:8765/index.html
```

```text
connect=0.000317s total=0.005768s code=200
```

You can also speak HTTP by hand with `nc`, which shows there is no magic:

```bash
printf 'GET /index.html HTTP/1.0\r\nHost: localhost\r\n\r\n' | nc 127.0.0.1 8765
```

```text
HTTP/1.0 200 OK
Server: SimpleHTTP Python/3.15.3
Date: Fri, 01 Jan 2027 17:13:35 GMT
Content-type: text/html
Content-Length: 6
Last-Modified: Fri, 01 Jan 2027 17:13:34 GMT

hello
```

Stop the server when you finish: `kill %1`. Layer 7 name resolution, and what failure looks like:

```bash
dig +short example.com A
curl -sS -m 3 http://no-such-host.invalid/
curl -sS -m 3 http://127.0.0.1:8799/
```

```text
104.20.23.154
172.66.147.243
curl: (6) Could not resolve host: no-such-host.invalid
curl: (7) Failed to connect to 127.0.0.1 port 8799 after 0 ms: Couldn't connect to server
```

The error text tells you which layer failed. `(6) Could not resolve host` is DNS; `(7) Failed to connect ... Connection refused` means the name and the route worked but nothing listens on that port (a quick "refused" is a reply; a long wait and then a timeout would mean something is dropping packets silently, a very different problem). The IP addresses returned by `dig` for `example.com` can change over time.

**Capturing packets.** `tcpdump` prints packets as they cross an interface. Live capture needs administrator rights, so you run it with `sudo` (I did not run a live capture for this course page; I showed reading a saved capture file in the encapsulation topic):

```bash
sudo tcpdump -i lo0 -nn port 8765        # macOS loopback; use -i en0 for Wi-Fi or Ethernet
sudo tcpdump -i any -nn port 53          # Linux: every interface, DNS traffic only
sudo tcpdump -i en0 -w web.pcap host example.com    # save to a file, open later in Wireshark
```

`-nn` stops name and port-name lookups (which would generate their own traffic), and the expression at the end is a **BPF filter**. Only capture on networks and machines you own or are authorised to inspect. **Wireshark** is the graphical version; `tshark` is its command-line form. Neither is installed on the machine used to write this topic, so their commands are documented, not run.

> **Pitfall:** `nc` is not the same everywhere. macOS ships a BSD netcat; many Linux distributions ship a different one with other flags (for example `-q`, `-p`, `-e`). `ping` too: on macOS `-W` is in milliseconds, on Linux in seconds. When a tutorial's command fails, check which operating system it was written for.

> **Tip:** Work from the bottom up. If `ping 127.0.0.1` works the network stack is fine; if `ping` to your gateway works the link is fine; if `ping 8.8.8.8` works routing is fine; if `dig` works DNS is fine; then test the port with `nc`, and only then blame the application.

::: deeper
**Scanning and the law.** Tools such as `nmap` probe many ports to map a network. Port scanning hosts you do not own, or have no written permission to test, can break the law and your cloud provider's terms. In this course you scan only your own machine, your own containers and deliberately vulnerable practice targets. `nmap` is not installed here, so it is introduced later with its documented commands only.

**What `ping` really sends.** `ping` uses ICMP echo request and reply (RFC 792). Firewalls often block ICMP, so a failed `ping` does not prove that the host is down. `traceroute` sends probes with increasing TTL (1, 2, 3 and so on) and reads the ICMP "time exceeded" answer from each router that drops the packet at TTL 0. That is the TTL mechanism from the encapsulation topic used as a measuring tool. Some routers answer probes slowly or not at all, hence the stars.

**`curl` flags worth knowing.** `-v` (verbose, shows request and response headers), `-I` (send a HEAD request), `-L` (follow redirects), `-m 3` (give up after 3 seconds), `--resolve host:port:ip` (pretend a name points to an IP), `-w` (print timings and details), `-k` (skip certificate checks: only against your own test servers, never for real services). `dig` flags: `+short`, `+trace` (follow the delegation from the root), `@server` (ask a specific server), `-x` (reverse lookup).

**Reading connection states.** `netstat -an -p tcp` on macOS listed `127.0.0.1.8765 ... LISTEN` while the server ran and, after the test requests, `TIME_WAIT` entries for the finished connections. `TIME_WAIT` is a normal state that holds a closed connection's 5-tuple for a short time; many of them are not a problem by themselves. The transport section explains the full state machine.

> **Interview:** "A service is not responding. How do you troubleshoot from the command line?" Go up the stack: check the local interface and address (`ifconfig`), ping the gateway and a public IP, resolve the name (`dig`), test the port (`nc -zv`), then the application (`curl -v`); use `traceroute` for path problems and `tcpdump` when the tools disagree. "Connection refused" means the host answered and nothing listens; a timeout means packets are dropped or lost.

> **Interview:** "How does traceroute work?" It sends packets with TTL 1, 2, 3 and so on. Each router decrements the TTL, drops the packet when it reaches zero and returns an ICMP time-exceeded message, which reveals that router. The last hop answers because the packet reaches the destination itself.
:::

::: check
?? What is the difference between "connection refused" and a timeout?
Refused means the destination host (or a firewall that rejects) answered with a reset: the route works but nothing accepts connections on that port. A timeout means no answer came back: packets are dropped by a firewall, lost, or the host is down.

?? Which command would you use to see whether port 5432 is open on a host you own, and what does the `-z` flag mean?
`nc -zv host 5432`. The `-z` flag makes `nc` only attempt the connection and report the result without sending data.

?? Why can `tcpdump -r file.pcap` run as a normal user but a live capture cannot?
Reading a file needs no device access. Live capture opens the packet capture device, which is restricted to administrators because it can see other users' traffic.
:::

::: resources
- Video: [TCPDUMP Crash Course for Network Engineer and Security Analyst](https://www.youtube.com/watch?v=Ueiv3VxQd4k) · filters and output explained
- Video: [Traceroute Explained, real world examples](https://www.youtube.com/watch?v=HgYuBN0ZYu0) · reading the hop list
- Video: [TCP connection walkthrough, Ben Eater](https://www.youtube.com/watch?v=F27PLin3TV0) · a real connection seen in a capture, end of his networking series
- Article: [Everything curl](https://everything.curl.dev/) · the free book by curl's author
- Blog: [Examples for the tcpdump and dig man pages, Julia Evans](https://jvns.ca/blog/2026/03/10/examples-for-the-tcpdump-and-dig-man-pages/) · the commands you actually need, with examples
- Docs: [tcpdump man page and filter syntax](https://www.tcpdump.org/manpages/pcap-filter.7.html) · the BPF filter language
- Docs: [dig man page](https://linux.die.net/man/1/dig) · every option of the DNS lookup tool
:::

### Building a practice network: Docker networks, Linux namespaces and Mininet

::: plain
A flight simulator lets pilots crash as many times as they like without hurting anyone. A practice network is the same for networking and security: a private set of virtual machines or containers that you can connect, break, attack and repair without touching anyone else's systems. Containers are ideal because each one gets its own private network stack, and Docker can join them in minutes.
:::

**Why containers work for this.** Linux has a feature called **network namespaces**: each namespace has its own interfaces, IP addresses, routing table and firewall rules, invisible to the others. A container is, network-wise, a process in its own namespace. Docker connects namespaces with virtual cables (`veth` pairs) and a virtual switch (a **bridge**) on the host. On a Mac, Docker Desktop runs these inside a small Linux virtual machine, so everything below happens in that VM and not on macOS itself.

| Tool | What it gives you | Runs on |
|---|---|---|
| **Docker networks** | Isolated bridge networks, container-to-container DNS, easy firewalling | Mac (in a VM), Linux, Windows |
| **Linux network namespaces** (`ip netns`) | The raw building block: build routers and switches by hand | Linux only (use a VM or container on a Mac) |
| **Mininet** | Emulated networks of virtual hosts and switches in one command, used in teaching | Linux only |

**Docker networks, in practice.** The important facts: the default `bridge` network gives containers addresses but no name-based lookup; a **user-defined** bridge network does add DNS by container name; `--internal` makes a network with no route to the outside; and `--subnet` fixes the address range so examples are repeatable.

The script below builds the layout of the last figure: a client on network A, a server on network B and a router container on both. (The server is a tiny HTTPS listener made with `openssl s_server`, so no extra software is needed.) I ran it with the local `kindest/node` image, which has `ip`, `curl` and `openssl`; any small image with those three tools works (the `nicolaka/netshoot` image is a popular network toolbox image, which I did not run here). `docker run --rm` deletes each container when it stops.

[[fig:netintro_lab]]

```bash
IMG=a1ed56cfb0e7      # any image that has ip, curl and openssl will do
docker network create --subnet 172.30.0.0/24 lab-a
docker network create --subnet 172.31.0.0/24 lab-b

# server on network B: a tiny HTTPS listener built from openssl itself
docker run -d --rm --pull=never --name lab-srv --network lab-b --ip 172.31.0.10 \
  --cap-add NET_ADMIN --entrypoint sh $IMG -c '
  cd /tmp && openssl req -x509 -newkey rsa:2048 -nodes -keyout k.pem -out c.pem -subj /CN=lab-srv -days 1 2>/dev/null
  ip route add 172.30.0.0/24 via 172.31.0.30          # the way back to network A
  exec openssl s_server -accept 8443 -key k.pem -cert c.pem -www -quiet'

# router: starts on network A, then also joins network B
docker run -d --rm --pull=never --name lab-router --network lab-a --ip 172.30.0.30 \
  --entrypoint sh $IMG -c 'sleep 90'
docker network connect --ip 172.31.0.30 lab-b lab-router
sleep 3

# client on network A
docker run --rm --pull=never --network lab-a --ip 172.30.0.20 --cap-add NET_ADMIN \
  --entrypoint sh $IMG -c '
  echo "--- without a route"; ip route
  curl -sk -m 3 -o /dev/null -w "code=%{http_code}\n" https://172.31.0.10:8443/; echo "curl exit=$?"
  ip route add 172.31.0.0/24 via 172.30.0.30
  echo "--- with a route"; ip route
  curl -sk -m 5 -o /dev/null -w "code=%{http_code} remote=%{remote_ip}\n" https://172.31.0.10:8443/; echo "curl exit=$?"
  echo "--- neighbour table"; ip neigh'

docker exec lab-router ip -4 -br addr
docker exec lab-router cat /proc/sys/net/ipv4/ip_forward

docker rm -f lab-srv lab-router
docker network rm lab-a lab-b
```

The output I got (the network IDs and MAC addresses are omitted):

```text
--- without a route
default via 172.30.0.1 dev eth0 
172.30.0.0/24 dev eth0 proto kernel scope link src 172.30.0.20 
code=000
curl exit=28
--- with a route
default via 172.30.0.1 dev eth0 
172.30.0.0/24 dev eth0 proto kernel scope link src 172.30.0.20 
172.31.0.0/24 via 172.30.0.30 dev eth0 
code=200 remote=172.31.0.10
curl exit=0
--- neighbour table
172.30.0.1 dev eth0 lladdr <mac> REACHABLE 
172.30.0.30 dev eth0 lladdr <mac> REACHABLE 
lo               UNKNOWN        127.0.0.1/8 
eth0@if55        UP             172.30.0.30/24 
eth1@if56        UP             172.31.0.30/24 
1
```

Read it as a routing lesson. **Without a route**, the client's only rule for unknown networks is "send it to the default gateway" (`172.30.0.1`, Docker's bridge), which does not know network B, so the request times out (curl exit code 28). **With one added route** ("for 172.31.0.0/24 ask 172.30.0.30") the packet goes to the router, which has two interfaces (`eth0` on A, `eth1` on B) and forwarding turned on (`ip_forward` is `1`), so it delivers the packet and the HTTPS reply returns (`code=200`). The server needed the return route too: without the line `ip route add 172.30.0.0/24 via 172.31.0.30`, the reply would go to its default gateway and be lost. Notice the last detail: the client's neighbour table lists its gateway and the router, but **not** the server. The client never learned the server's MAC because the server is not on its link, exactly as the encapsulation topic said.

> **Pitfall:** Forgetting to clean up. Containers and networks left behind keep addresses in use and make the next run fail with "Pool overlaps with other one". Use `--rm`, pick a subnet no other network uses (`docker network ls`, `docker network inspect`) and finish scripts with `docker network rm`. Never delete networks or containers that belong to other projects.

> **Tip:** Give every lab its own `172.x.0.0/24` block from the private `172.16.0.0/12` range and write the address plan down. Later labs add a reverse proxy, DNS, a firewall and an intentionally vulnerable app to this same layout.

::: deeper
**Namespaces by hand (Linux).** The commands behind Docker are plain `ip` commands. On a Linux machine or in a VM with root:

```bash
sudo ip netns add red
sudo ip netns add blue
sudo ip link add veth-red type veth peer name veth-blue
sudo ip link set veth-red netns red
sudo ip link set veth-blue netns blue
sudo ip -n red addr add 10.0.0.1/24 dev veth-red
sudo ip -n blue addr add 10.0.0.2/24 dev veth-blue
sudo ip -n red link set veth-red up
sudo ip -n blue link set veth-blue up
sudo ip netns exec red ping -c 2 10.0.0.2
```

These commands are Linux-only, and I did not run them here, so the output is not shown. They create two isolated network stacks joined by a virtual cable, the same building block Docker uses. Remove them with `sudo ip netns delete red` and `sudo ip netns delete blue`.

**Mininet.** Mininet builds a whole virtual topology with one command, for example `sudo mn --topo single,3 --test pingall` (three hosts on one switch, then a ping between every pair), or `sudo mn --topo tree,depth=2,fanout=2` for a small tree. It is excellent for studying switching, routing and software-defined networking. It needs Linux with root, so on a Mac run it inside a Linux virtual machine. It was not installed and not run here; use the official walkthrough linked below.

**Isolation and safety.** Containers share the host kernel, so they isolate the network view but are not a strong security boundary against a hostile workload. For this course that is fine, because you run your own code. Keep lab networks away from real ones: prefer `--internal` for networks that host vulnerable apps so they cannot reach the Internet, do not publish their ports on `0.0.0.0` (publish to `127.0.0.1` only: `-p 127.0.0.1:3000:3000`), and never connect a vulnerable container to your home network.

**Other sandboxes.** Lightweight virtual machines (Multipass, Lima, UTM), and the cloud's own free tiers, are useful when you need a real kernel, a second operating system or a different CPU architecture. A home lab of a cheap router, a switch and a spare machine teaches the physical side, which is the next section's topic.

> **Interview:** "How would you set up an isolated environment to test a network change?" With user-defined Docker networks (or network namespaces) with a fixed subnet plan: a client, a router or firewall container and a server on separate networks, forwarding enabled on the router, then tests with `curl` and `tcpdump`. The environment is disposable and cannot affect production or other people's systems.

> **Interview:** "What is a network namespace?" A Linux kernel feature that gives a process group its own network stack: interfaces, IP addresses, routing table, firewall rules and ports. Containers use it to have a private network, and virtual Ethernet pairs connect namespaces to each other or to a bridge.
:::

::: check
?? Why did the client's request time out before the route was added and succeed after?
Network B was unknown to the client, so its packets went to the default gateway and were dropped. After the route, they went to the router container, which has an interface in network B and forwards packets.

?? What does a user-defined Docker bridge network give you that the default bridge does not?
Automatic DNS resolution between containers by name, plus better isolation and the option to choose the subnet.

?? Why must the practice network for a deliberately vulnerable app be `--internal`, or at least not published on all interfaces?
So the weak application cannot be reached from other machines and cannot reach the Internet. Otherwise you expose a known-vulnerable service to your real network.
:::

::: resources
- Docs: [Docker networking overview](https://docs.docker.com/engine/network/) · bridge, host, none, user-defined networks
- Docs: [ip-netns man page](https://man7.org/linux/man-pages/man8/ip-netns.8.html) · the tool for namespaces
- Docs: [network_namespaces(7)](https://man7.org/linux/man-pages/man7/network_namespaces.7.html) · what a namespace isolates
- Docs: [Mininet walkthrough](http://mininet.org/walkthrough/) · the official first steps
- Video: [Network Namespaces Basics Explained in 15 Minutes](https://www.youtube.com/watch?v=j_UUnlVC2Ss) · builds the red and blue example by hand
- Video: [Introduction to Mininet](https://www.youtube.com/watch?v=jmlgXaocwiE) · a short first look
- Blog: [A container networking overview, Julia Evans](https://jvns.ca/blog/2016/12/22/container-networking/) · namespaces, bridges and veth pairs explained simply
:::

## Wrap-up

### Cheat sheet

| Task | Command or idea |
|---|---|
| Name the layers (top to bottom, TCP/IP) | Application, Transport, Internet, Link |
| Name the data units | Layer 4 segment (TCP) or datagram (UDP), layer 3 packet, layer 2 frame |
| Header overhead on Ethernet with TCP | 14 + 20 + 20 = 54 bytes; MTU 1,500, MSS 1,460 |
| What changes at each router hop | MAC addresses, TTL (minus 1), IP header checksum; IPs stay (without NAT) |
| Who decides what at each device | Switch: MAC. Router: IP. Firewall: IP and port. L7 balancer: URL and headers |
| Round-trip time to a host | `ping -c 3 host` (macOS `-W` in ms, Linux `-W` in s) |
| Path to a host | `traceroute host` |
| Who owns an address | `dig +short TXT 8.8.8.8.origin.asn.cymru.com` (digits reversed), then `AS15169.asn.cymru.com` |
| Resolve a name | `dig +short example.com A` |
| Is a port open | `nc -zv host port` |
| Who listens on a port (macOS) | `lsof -nP -iTCP:PORT -sTCP:LISTEN` |
| One HTTP request with timings | `curl -s -o /dev/null -w 'total=%{time_total}\n' URL` |
| Read a capture without root | `tcpdump -nn -e -r file.pcap` (add `-v` to check checksums, `-X` for hex) |
| Live capture (needs root) | `sudo tcpdump -i en0 -nn port 53` |
| Bandwidth-delay product | bandwidth (bit/s) × RTT (s) ÷ 8 = bytes in flight |
| Single-connection limit | window size ÷ RTT |
| Minimum RTT over fibre | about 1 ms per 100 km (5 ms per 1,000 km each way) |
| Read an RFC | abstract, figures, MUST and SHOULD; check "Obsoleted by" |
| Private IPv4 ranges | `10/8`, `172.16/12`, `192.168/16`; loopback `127/8` |
| Throwaway lab network | `docker network create --subnet 172.30.0.0/24 lab-a` |

### Practice

::: try
**1. Decode a header.** The line below is the first 20 bytes of an IPv4 header in hexadecimal. Without running anything, work out the protocol, the TTL, the source and destination addresses and the total length. Then check with Python.

`45 00 00 4d 12 34 00 00 40 06 6a bf c0 a8 01 0a cb 00 71 05`
:::

?? Answer to 1
The first byte `45` is version 4 with a header length of 5 words (20 bytes). Total length is `004d` = 77. The TTL is `40` = 64, the protocol is `06` = TCP, the checksum is `6abf`, the source is `c0 a8 01 0a` = 192.168.1.10 and the destination is `cb 00 71 05` = 203.0.113.5. That is the packet from the encapsulation topic (its `tcpdump -X` dump starts with exactly these bytes). To check:

```python
import struct
h = bytes.fromhex("4500004d1234000040066abfc0a8010acb007105")
v, tos, length, ident, frag, ttl, proto, csum, src, dst = struct.unpack("!BBHHHBBH4s4s", h)
print(v >> 4, (v & 15) * 4, length, ttl, proto, ".".join(map(str, src)), ".".join(map(str, dst)))
# Output:
# 4 20 77 64 6 192.168.1.10 203.0.113.5
```

::: try
**2. Why is it slow? (interview classic).** A user in Singapore reports that a page hosted in Frankfurt takes 3 seconds to load although their connection is 500 Mbit/s. The page needs a DNS lookup, a TCP handshake, a TLS handshake and 8 sequential requests on one connection. Using a round trip time of 160 ms, estimate the time spent only on round trips, and say what you would change.
:::

?? A solution to 2
Counting round trips: DNS 1 (if not cached), TCP handshake 1, TLS 1.3 handshake 1, and 8 sequential requests 8, so 11 round trips × 160 ms = 1.76 s before any bandwidth effect. The 500 Mbit/s link is not the problem. The fixes are to reduce distance (a CDN or a region near Singapore), reduce round trips (HTTP/2 or HTTP/3 multiplexing so requests are not sequential, connection reuse, TLS session resumption, DNS caching) and only then bandwidth. In the interview, say the numbers out loud: it shows you think in round trips.

::: try
**3. Bandwidth-delay product.** A nightly job copies 200 GB from an on-premises server to Cloud Storage over a 1 Gbit/s link with an RTT of 40 ms, and a single TCP connection with a 256 KiB window. What is the BDP, what is the best throughput of that one connection, and how long does the copy take at that rate? Write it in Python.
:::

?? A solution to 3

```python
bw = 1e9            # bit/s
rtt = 0.040         # s
window = 256 * 1024 # bytes
bdp = bw * rtt / 8
rate = window * 8 / rtt            # bit/s, limited by the window
size = 200e9 * 8                   # bits
print(f"BDP {bdp / 1e6:.1f} MB, window {window / 1e6:.2f} MB")
print(f"single connection {rate / 1e6:.1f} Mbit/s, copy takes {size / rate / 3600:.1f} hours")
print(f"if the link were filled: {size / bw / 3600:.2f} hours")
# Output:
# BDP 5.0 MB, window 0.26 MB
# single connection 52.4 Mbit/s, copy takes 8.5 hours
# if the link were filled: 0.44 hours
```

The window (0.26 MB) is far below the BDP (5 MB), so one connection uses only about 5% of the link. Raise the window (window scaling and larger buffers) or copy with about 20 parallel streams or multipart uploads; then the time approaches half an hour.

::: try
**4. Read an address.** Use `dig` and the Team Cymru DNS service to find the ASN and owner of the address returned by `dig +short example.com A`, then explain in two sentences what you learned about who carries the traffic. (Only query public addresses through DNS, and never scan them.)
:::

?? A solution to 4
Reverse the four numbers of the first address returned and query `dig +short TXT <d>.<c>.<b>.<a>.origin.asn.cymru.com`; the answer begins with the ASN. Then `dig +short TXT AS<number>.asn.cymru.com` names the owner. For the address `104.20.23.154` the first answer gave AS 13335 and the second named Cloudflare, Inc. It means the traffic to `example.com` is carried and answered by a CDN network, not a server at a single site, which is why the ping time was only about 6 ms from the author's location.

::: try
**5. Build your own sandbox.** Re-create the routed lab from the last topic with your own subnets (for example `10.50.1.0/24` and `10.50.2.0/24`), add a second server, and write down for each hop which header fields change. Prove by a test that removing the return route on the server breaks the reply.
:::

?? A solution to 5
Copy the script, change the subnets and addresses consistently (client, router and server addresses in the right networks, `ip route add` lines with the new ranges), start a second server container on another address, and run the client test. To prove the return route matters, start the server without the line `ip route add <client network> via <router address>`: the request leaves the client and reaches the server, but the reply goes to the server's default gateway and never arrives, so `curl` times out (exit code 28). The table in the encapsulation topic gives the changing fields: MAC addresses, TTL and the IP header checksum at each router; the IPs and ports stay the same. Clean up with `docker rm -f` and `docker network rm`.

### What comes next

You now have the map: what a network is made of, how the seven OSI and four TCP/IP layers divide the work, how a request is wrapped into segments, packets and frames, how the Internet joins thousands of autonomous systems, how to measure latency and bandwidth, how to read an RFC, and a practice network for everything that follows. The next section, **Physical and link layer: Ethernet, switching and Wi-Fi**, goes to the bottom of the stack you just met: how bits become signals on copper, fibre and radio, how Ethernet frames and MAC addresses work, how a switch learns where hosts are, what VLANs do, and how Wi-Fi and its security work. The frame header and the ARP table you saw here are exactly what it explains in detail.
