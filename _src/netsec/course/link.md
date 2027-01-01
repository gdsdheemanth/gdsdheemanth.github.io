This section is about how data moves inside one local network, before any router is involved. It is written for a data engineer who has used networks all day (a laptop on Wi-Fi, servers in a cloud, a Kafka cluster talking across racks) without ever opening the box. It assumes the previous section, **How networks work: layers and the Internet**, so you already know what a layer, a packet and a protocol are. Here you go down to the bottom layers: the cable or radio, and the **frame** that carries a packet across one hop.

**What you will be able to do afterwards**

- Explain what a frame is, what is in an Ethernet header, and why a MAC address only matters on the local link.
- Describe how a switch learns, forwards and floods, and read a MAC address table (on Linux, with `bridge fdb show`).
- Explain VLANs, trunks and 802.1Q tags, why the native VLAN is a known weak spot, and how spanning tree stops a loop from bringing a network down.
- Read the ARP cache and IPv6 neighbour table on a Mac and on Linux, and explain what gratuitous ARP and ARP spoofing are.
- Compare Wi-Fi generations, pick sensible channels, and say why WEP and WPA/TKIP are broken, what WPA2 and WPA3 change, and what 802.1X adds.
- Explain why data centres use leaf-spine fabrics with ECMP, and diagnose link problems with `ethtool`, counters and MTU tests.

**The big picture.** A network at home or in an office is one or more **links** joined by **switches**. Every device has a network interface card (NIC) with a 48-bit **MAC address**. To send something to a neighbour, a device wraps the IP packet in an **Ethernet frame** (destination MAC, source MAC, a type field, the payload and a checksum) and puts it on the wire or into the air. A switch reads the destination MAC and forwards the frame only where it needs to go, learning locations as it goes. **VLANs** cut one physical switch into several logical networks, **spanning tree** keeps redundant cabling from creating loops, and **ARP** is the small protocol that turns an IP address into the MAC address the frame needs. Wi-Fi does the same job over radio, with extra rules for sharing the air and for security. Data centres scale the idea with a regular leaf-spine layout. Almost every cloud network concept you meet later (VPC subnets, security groups, overlay networks) is built on top of these ideas or is a software version of them.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Everything marked as Linux in this section was run on a real Linux machine, inside short-lived containers that built their own virtual switches with `ip` and `bridge`. You can repeat them on a Mac with Docker Desktop or Colima. The helper commands need `--privileged` (so the container may create network namespaces) and nothing else, and the container is destroyed when the command ends. Mac commands are marked as macOS.

## Ethernet and switching

A local network starts with a signal on a medium, a frame format that everyone agrees on, and a device (the switch) that connects many hosts without turning every frame into noise for everyone else. The first three topics go from the bottom up: cables and radio, then the Ethernet frame, then the switch. The next three add the things that make real networks work at scale: VLANs to segment them, spanning tree to make them safe to wire redundantly, and ARP to glue them to IP.

### Physical media: copper, fibre and wireless; encoding and signalling in brief

::: plain
Think of a long corridor between two people. They can shout (radio, open to everyone), pass notes through a narrow pipe (copper wire) or flash a torch (fibre). Whatever the method, they must agree on a code: a loud clap for 1, silence for 0, and how long each lasts. The **physical layer** is that agreement: what the signal looks like, how fast it changes, and how far it can travel before it fades. Speed and distance always trade off: the faster you signal, the shorter a cheap cable can be.
:::

**What the physical layer does.** It turns bits into something that can travel (voltage changes on copper, pulses of light in fibre, radio waves) and turns them back at the other end. It knows nothing about addresses. Every link has four properties that matter in practice: **bandwidth** (bits per second the link can carry, the "speed" on the box), **latency** (time for one bit to arrive), **distance** (how far before the signal is too weak) and **cost** (cable, transceivers, power).

**Copper: twisted pair.** The cable you plug into a laptop is **twisted pair**: four pairs of thin copper wires, each pair twisted around itself so that interference from outside hits both wires equally and cancels out. Ethernet over twisted pair uses an RJ45 connector, and the cable **category** says how fast and how far it can go.

| Category | Typical use | Notes |
|---|---|---|
| Cat5e | 1 Gbit/s (1000BASE-T) up to 100 m | Still common in old buildings; also carries 2.5 and 5 Gbit/s at shorter distances |
| Cat6 | 1 Gbit/s to 100 m, 10 Gbit/s to about 55 m | Thicker, better crosstalk control |
| Cat6a | 10 Gbit/s (10GBASE-T) to 100 m | The usual choice for new office runs |
| Cat8 | 25 and 40 Gbit/s to about 30 m | Data-centre patching, not office cabling |

The 100 m limit for the fixed run from wall socket to switch comes from the Ethernet standards (IEEE 802.3) and is not a suggestion: beyond it, signal loss and timing problems cause errors. Cheap or damaged cable often still "works" at 100 Mbit/s and fails at 1 Gbit/s, because gigabit uses all four pairs, while 100 Mbit/s uses only two.

**Fibre.** Fibre carries light through a glass core. It is immune to electrical interference, goes much further and carries far more. **Multimode** fibre (wide core, cheaper lasers) suits tens to hundreds of metres, for example inside a data centre. **Single-mode** fibre (very thin core, more expensive optics) reaches kilometres and is what carries traffic between buildings, cities and continents. Switches take fibre through pluggable transceivers (SFP for 1 Gbit/s, SFP+ for 10, SFP28 for 25, QSFP for 40 and above). A very short link inside a rack often uses a **DAC** (direct attach copper) cable instead, because it is cheap and needs no optics.

**Wireless.** Wi-Fi sends the same frames as radio waves. Radio is a shared medium, so everyone in range takes turns. It is also the least predictable medium, because walls, other networks and even microwave ovens affect it. The Wi-Fi topics below cover this.

**Speed names and duplex.** Ethernet names encode the speed and medium: `1000BASE-T` is 1 Gbit/s over twisted pair, `10GBASE-SR` is 10 Gbit/s over short-range multimode fibre. **Duplex** says whether a link can send and receive at the same time. Modern switched Ethernet is **full duplex**: separate wire pairs (or fibres) for each direction, so there are no collisions. Old hubs shared one wire and had to run **half duplex**. Two ends of a link first **auto-negotiate** speed and duplex by exchanging small pulses, then both use the best setting they share.

**Encoding, briefly.** A raw stream of 1s and 0s has a problem: a long run of identical bits looks like silence, so the receiver loses track of where each bit begins. Ethernet therefore **encodes** the data so that the signal changes often enough for the receiver to recover the clock. Early 10 Mbit/s Ethernet used Manchester encoding (every bit has a transition in the middle). Faster standards use more efficient block codes (for example 8b/10b at 1 Gbit/s on fibre, 64b/66b at 10 Gbit/s) and multi-level signalling on copper (PAM-5 for 1000BASE-T, PAM-16 for 10GBASE-T). You will not configure any of this, but it explains why a cable that is too long or badly terminated produces **CRC errors** rather than a clean "no signal".

**Checking a link from your machine.** On macOS, `ifconfig` shows the interface and its negotiated media, and `networksetup` lists the hardware ports. This is real output from a Mac on Wi-Fi (the Wi-Fi interface is `en0`):

```bash
ifconfig en0 | grep -E "mtu|ether|media|status"
```

```text
en0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
	ether 92:aa:bb:cc:dd:01
	media: autoselect
	status: active
```

Wi-Fi shows only `autoselect` because there is no cable to negotiate over; a wired port would show something like `1000baseT <full-duplex>`. On Linux, `ethtool eth0` prints `Speed`, `Duplex` and `Link detected`. Inside the containers used for this section, virtual Ethernet (`veth`) links report a made-up but readable speed:

```bash
ethtool ph1 | grep -E "Speed|Duplex|Auto-negotiation|Link detected"
```

```text
	Speed: 10000Mb/s
	Duplex: Full
	Auto-negotiation: off
	Link detected: yes
```

A virtual link has no wire, so `10000Mb/s` is just the value the Linux kernel reports for a veth pair; it does not limit throughput. It does show you the output format you will read on a real server NIC.

> **Pitfall:** "The cable is Cat6, so I get 10 Gbit/s" is wrong unless the switch port, the NIC and the run length all support it. A link runs at the best setting both ends and the cable can sustain. A port that negotiated 100 Mbit/s instead of 1 Gbit/s is a classic symptom of a damaged cable or a bad connector.

> **Tip:** Label which end of a fibre link is which. A transmit-only pair crossed the wrong way gives "link down" with no other clue, and swapping the two fibres at one end is the fix.

::: deeper
**Why the twist and the 100 m.** Each pair is twisted at a different rate so pairs do not interfere with each other (crosstalk). Shielded cable (STP, F/UTP) adds foil against outside noise; it only helps if the shield is grounded correctly. Signal **attenuation** grows with frequency and length, so faster Ethernet needs better cable for the same distance. That is the real reason for the category table.

**Auto-negotiation and its failure mode.** Twisted-pair ports advertise supported speeds and duplex through fast link pulses. If one side is hard-coded (for example "1000 full, no negotiation") and the other auto-negotiates, the auto side cannot see the advertisement and may fall back to half duplex. That mismatch is the best-known cause of a slow but apparently working link; see the troubleshooting topic. For gigabit and above, the standards require auto-negotiation on copper, so forcing settings is mostly an old habit.

**Power over Ethernet (PoE).** Some cables also carry power (IEEE 802.3af, at, bt) to phones, cameras and access points. It uses the same copper pairs, so a long or poor cable drops voltage too.

> **Interview:** "Why does Ethernet have a 100 m limit on copper?" Signal attenuation and timing. Over twisted pair the signal weakens with length and with frequency, and crosstalk grows, so beyond about 100 m the receiver can no longer tell bits apart reliably at gigabit speeds. Fibre has no such limit for the same distance because light loses far less energy.

> **Interview:** "Full duplex versus half duplex?" Full duplex sends and receives at the same time over separate paths, so there are no collisions and the full rate is available in both directions. Half duplex shares one path, so a device must listen before sending and retry after a collision. Switched Ethernet is full duplex; half duplex survives in hubs and in misconfigured links.
:::

::: check
?? Why is a Cat5e cable that works at 100 Mbit/s sometimes a problem at 1 Gbit/s?
Gigabit Ethernet over copper uses all four wire pairs at once, while 100 Mbit/s uses only two. A broken or badly terminated pair can therefore pass at 100 Mbit/s and fail at 1 Gbit/s, and the port then negotiates down or shows errors.

?? When would you choose single-mode fibre over multimode?
When the distance is beyond a few hundred metres, for example between buildings or sites. Single-mode carries light over kilometres at the cost of more expensive optics; multimode is cheaper and fine inside a building or data centre.

?? What problem does line encoding solve?
A long run of identical bits gives the receiver no signal changes, so it loses bit timing. Encoding adds transitions (or uses block codes) so the receiver can recover the clock from the data itself.
:::

::: resources
- Video: [Sending digital information over a wire (Ben Eater, networking tutorial 1 of 13)](https://www.youtube.com/watch?v=XaGXPObx2Gs) · builds the physical layer from scratch with a breadboard
- Video: [Intro to fiber optics and RF encoding (Ben Eater, 2 of 13)](https://www.youtube.com/watch?v=lUo45NqPyq8) · light, radio and line encoding
- Course: [Computer Networking: A Top-Down Approach, companion site](https://gaia.cs.umass.edu/kurose_ross/) · chapter 6 covers the link layer; slides and Wireshark labs are free
- Article: [Ethernet on Wikipedia](https://en.wikipedia.org/wiki/Ethernet) · speeds, media names and history in one page
- Docs: [ethtool(8) manual page](https://man7.org/linux/man-pages/man8/ethtool.8.html) · every option for reading link speed and duplex on Linux
- Article: [What is a LAN? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/network-layer/what-is-a-lan/) · a short plain-language overview of local networks
:::

### Ethernet frames, MAC addresses and collision domains

::: plain
A frame is like an envelope for one hop of a journey. The IP packet is the letter; the envelope says which house on this street it goes to (the **destination MAC address**), who sent it (the **source MAC address**) and what kind of letter is inside. Once the letter reaches the next post office, the envelope is thrown away and a new one is written for the next street. A **MAC address** is a name tag burned into each network card, and it only means something on the street (the local link) you are standing on.
:::

**The frame.** An Ethernet II frame (the form used for IP) has these fields, in order:

| Field | Size | Purpose |
|---|---|---|
| Destination MAC | 6 bytes | Who should receive this frame |
| Source MAC | 6 bytes | Who sent it |
| EtherType | 2 bytes | What is inside: `0x0800` IPv4, `0x0806` ARP, `0x86DD` IPv6, `0x8100` a VLAN tag follows |
| Payload | 46 to 1500 bytes | The packet (padded up to 46 bytes if shorter) |
| FCS | 4 bytes | Frame Check Sequence: a CRC-32 checksum over the rest |

Before the frame, the hardware sends a 7-byte preamble and a 1-byte start delimiter so the receiver can synchronise, and after it the link stays idle for at least 12 byte-times (the inter-frame gap). Software never sees those. The smallest legal frame (without preamble) is **64 bytes** and the largest normal one is **1518 bytes** (1522 with a VLAN tag). The 1500-byte payload limit is the **MTU** (maximum transmission unit) of standard Ethernet: the biggest packet a link will carry in one frame.

[[fig:link_frame]]

**MAC addresses.** A MAC address is 48 bits, written as six pairs of hex digits (`02:00:5e:10:12:34`). The first three bytes are the **OUI** (Organisationally Unique Identifier), assigned to a manufacturer; the last three are the manufacturer's serial. Two bits in the first byte carry meaning:

- **Bit 0 (I/G)**: 0 for unicast (one receiver), 1 for multicast (a group). The all-ones address `ff:ff:ff:ff:ff:ff` is **broadcast**: every device on the link accepts it.
- **Bit 1 (U/L)**: 0 for a universally administered (factory) address, 1 for a locally administered one. Virtual machines, containers and phones that use **private Wi-Fi addresses** set this bit. The Mac in this section has a Wi-Fi address starting `92`, which is binary `10010010`: the U/L bit is 1, so it is a locally administered (randomised) address, not the factory one.

**Build and read a frame yourself.** This Python program builds a real ARP request frame, adds the CRC, and decodes it again. It runs anywhere with Python 3:

```python
import struct, zlib

def mac(b): return ":".join(f"{x:02x}" for x in b)

dst = bytes.fromhex("ffffffffffff")            # broadcast
src = bytes.fromhex("02005e101234")            # made-up, locally administered
ethertype = 0x0806                             # ARP
# ARP request: who has 192.168.1.1? tell 192.168.1.5
arp = struct.pack("!HHBBH6s4s6s4s", 1, 0x0800, 6, 4, 1,
                  src, bytes([192,168,1,5]), bytes(6), bytes([192,168,1,1]))
payload = arp.ljust(46, b"\x00")               # pad to the 46-byte minimum
header = dst + src + struct.pack("!H", ethertype)
fcs = zlib.crc32(header + payload) & 0xffffffff
frame = header + payload + struct.pack("<I", fcs)   # FCS goes out least-significant byte first
print("frame length on the wire (without preamble):", len(frame))

d, s, et = frame[:6], frame[6:12], struct.unpack("!H", frame[12:14])[0]
print("dst", mac(d), "| broadcast" if d == b"\xff"*6 else "")
print("src", mac(s), "| multicast bit:", s[0] & 1, "| locally administered bit:", (s[0] >> 1) & 1)
print("ethertype", hex(et))
print("payload is", len(frame) - 18, "bytes")
ok = zlib.crc32(frame[:-4]) & 0xffffffff == struct.unpack("<I", frame[-4:])[0]
print("FCS ok:", ok)
bad = bytearray(frame); bad[20] ^= 1
print("FCS ok after flipping one bit:", zlib.crc32(bytes(bad[:-4])) & 0xffffffff == struct.unpack("<I", bytes(bad[-4:]))[0])
```

```text
frame length on the wire (without preamble): 64
dst ff:ff:ff:ff:ff:ff | broadcast
src 02:00:5e:10:12:34 | multicast bit: 0 | locally administered bit: 1
ethertype 0x806
payload is 46 bytes
FCS ok: True
FCS ok after flipping one bit: False
```

The 64 bytes are 14 bytes of header, 46 of padded payload and 4 of FCS. The last two lines show what the FCS is for: a single flipped bit makes the receiver drop the frame. Ethernet does **not** retransmit: a damaged frame is simply discarded, and TCP above it notices the missing data and resends.

**Collision domains and broadcast domains.** Two terms you must be able to define:

- A **collision domain** is the set of devices whose frames can collide because they share a medium. On old shared Ethernet (coax, then hubs) every device was in one domain and used **CSMA/CD** (carrier sense multiple access with collision detection): listen, send, and if two send at once, back off a random time and retry. A **hub** simply repeats every bit to all ports, so all its ports share one collision domain.
- A **broadcast domain** is the set of devices that receive a frame sent to `ff:ff:ff:ff:ff:ff`. A **switch** gives every port its own collision domain (with full duplex there are no collisions at all), but all its ports are still one broadcast domain unless you split it with VLANs. A **router** is what separates broadcast domains.

| Device | Layer | Collision domains | Broadcast domains |
|---|---|---|---|
| Hub | 1 | One for all ports | One |
| Switch | 2 | One per port | One (per VLAN) |
| Router | 3 | One per port | One per interface |

> **Pitfall:** A MAC address is not a security feature. It can be changed in software in seconds, so "allow only these MACs" filtering stops accidents, not attackers. It is also only useful on the local link: routers replace both MAC addresses at every hop, and your laptop's MAC is never visible to a server on the Internet.

> **Tip:** On a Mac, `ifconfig en0 | grep ether` shows the address the interface uses now. If the address looks random and the second hex digit is `2`, `6`, `a` or `e`, it is a locally administered address.

::: deeper
**Jumbo frames and MTU.** A frame carries at most `MTU` bytes of payload. Many data centres use an MTU of about 9000 ("jumbo frames") to cut per-packet overhead for bulk transfers, but every device on the path must agree: one 1500-byte link in the middle forces fragmentation or drops. You can test your own interface with a "do not fragment" ping. On macOS, `ping -D -s 1472 192.168.1.1` (1472 bytes of data plus 8 of ICMP and 20 of IP makes 1500) gets a reply, while `-s 1473` fails immediately on this Mac with `ping: sendto: Message too long`, because the packet no longer fits its own interface's MTU. `networksetup -listvalidMTUrange en0` reports `Valid MTU Range: 1280-1500` on this Wi-Fi interface.

**Type versus length.** The two bytes after the source address are an EtherType if their value is 1536 (`0x0600`) or more, and a length if less (the older IEEE 802.3 form, used with LLC headers by protocols such as spanning tree). IP networks use EtherType.

**Why the minimum is 64 bytes.** On half-duplex Ethernet a sender must still be transmitting when a collision signal returns from the far end of the segment, otherwise it would not know its frame was lost. 64 bytes at 10 Mbit/s took long enough for that. It is a legacy, but the padding rule stays.

**Checksums are not security.** The FCS catches noise, not tampering: anyone who can modify a frame can recompute the CRC.

> **Interview:** "What is the difference between a MAC address and an IP address?" A MAC address identifies a network interface on one link and is used to deliver a frame to the next hop. An IP address identifies a host's place in the wider network and is used to route packets across many links. At each router the frame is stripped off and rebuilt with new MAC addresses, while the IP addresses normally stay the same.

> **Interview:** "Collision domain versus broadcast domain?" A collision domain is where two simultaneous transmissions can collide (each port on a switch is its own). A broadcast domain is where a broadcast frame is delivered (a whole VLAN, stopped at routers).
:::

::: check
?? What are the fields of an Ethernet II frame, and how big is the smallest one?
Destination MAC, source MAC, EtherType, payload (46 to 1500 bytes) and a 4-byte FCS. With the 14-byte header and 4-byte FCS, the smallest frame is 64 bytes.

?? What does `ff:ff:ff:ff:ff:ff` mean, and who reads frames sent to it?
It is the broadcast address. Every device on the same broadcast domain (the same VLAN) accepts the frame, and routers do not forward it.

?? Does a switch make a network one collision domain or many? And broadcast domains?
Many collision domains (one per port, none at full duplex) but still one broadcast domain per VLAN. Only a router, or a VLAN boundary, splits a broadcast domain.
:::

::: resources
- Video: [The Data Link Layer, MAC Addressing, and the Ethernet Frame (danscourses)](https://www.youtube.com/watch?v=_b4dXKB8Pt8) · a walk through the frame fields
- Video: [Free CCNA, Ethernet LAN Switching Part 1 (Jeremy's IT Lab)](https://www.youtube.com/watch?v=u2n762WG0Vo) · frame format, MAC addresses and the switch, at CCNA level
- Article: [What is a MAC address? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/network-layer/what-is-a-mac-address/) · short, plain explanation
- Spec: [RFC 894: A Standard for the Transmission of IP Datagrams over Ethernet Networks](https://www.rfc-editor.org/rfc/rfc894) · the one-page rule for putting IP in an Ethernet II frame
- Article: [Ethernet frame (Wikipedia)](https://en.wikipedia.org/wiki/Ethernet_frame) · every field, the VLAN tag and jumbo frames
- Course: [Computer Networking: A Top-Down Approach, companion site](https://gaia.cs.umass.edu/kurose_ross/) · chapter 6 and the Ethernet Wireshark lab
:::

### Switches: MAC learning, forwarding and flooding

::: plain
A switch is a receptionist with a notebook. Every time a frame arrives on a door, the receptionist writes down "the sender of this frame is behind door 3". When a frame comes in for someone already in the notebook, it is sent straight to that door. If the name is not in the notebook yet, the receptionist asks every door (floods), and whoever answers gets written down. Over a few seconds the notebook fills itself in without anyone configuring it.
:::

**What a switch does.** A **switch** is a layer-2 device that forwards frames between ports using the **destination MAC address**. Three rules define it:

1. **Learn.** For every frame received, record *source MAC → ingress port* (and VLAN) in the **MAC address table**, also called the **CAM table** (content-addressable memory, the fast hardware that stores it) or the forwarding database (FDB). Each entry has an **ageing timer**; the default on most switches and on Linux is 300 seconds, and the entry is refreshed whenever that source is seen again.
2. **Forward.** If the destination MAC is in the table, send the frame out of that one port only (and do nothing if it is the port it came in on).
3. **Flood.** If the destination is unknown, or is broadcast or (without snooping) multicast, send the frame out of every port except the one it arrived on.

[[fig:link_switch]]

**Watch it happen.** This small Python model applies exactly those rules; it is a teaching model, not a real switch:

```python
class Switch:
    def __init__(self, ports):
        self.ports, self.table = ports, {}
    def receive(self, in_port, src, dst):
        self.table[src] = in_port                      # learn where src lives
        if dst in self.table and dst != "ff:ff":       # known unicast
            out = [self.table[dst]] if self.table[dst] != in_port else []
            kind = "forward"
        else:                                          # unknown or broadcast
            out = [p for p in self.ports if p != in_port]
            kind = "flood"
        print(f"{src} -> {dst} in port {in_port}: {kind} to {out}")

sw = Switch([1, 2, 3, 4])
sw.receive(1, "aa", "bb")       # bb unknown
sw.receive(2, "bb", "aa")       # aa was learned
sw.receive(1, "aa", "bb")       # now bb is known
sw.receive(3, "cc", "ff:ff")    # broadcast
print(sw.table)
```

```text
aa -> bb in port 1: flood to [2, 3, 4]
bb -> aa in port 2: forward to [1]
aa -> bb in port 1: forward to [2]
cc -> ff:ff in port 3: flood to [1, 2, 4]
{'aa': 1, 'bb': 2, 'cc': 3}
```

The first frame floods because `bb` is unknown. The reply from `bb` teaches the switch where `bb` is and is forwarded to exactly one port because `aa` was already learned. From then on, traffic between `aa` and `bb` never reaches ports 3 and 4.

**A real switch on Linux.** A Linux **bridge** is a software switch, and the same mechanism runs in the kernel. The following commands ran in a throwaway privileged container: they create a bridge `br0`, three network namespaces (`h1`, `h2`, `h3`, each a separate virtual host) joined to the bridge by virtual cables, give the hosts addresses, and have `h1` try to open a web connection to `h2` (nothing listens there, so curl fails, but the ARP exchange it triggers is what teaches the switch):

```bash
ip link add br0 type bridge && ip link set br0 up
for h in h1 h2 h3; do
  ip netns add $h
  ip link add v$h type veth peer name p$h
  ip link set p$h netns $h
  ip link set v$h master br0 up
  ip -n $h link set p$h up
done
ip -n h1 addr add 10.0.0.1/24 dev ph1      # likewise 10.0.0.2 on h2, 10.0.0.3 on h3
ip netns exec h1 curl -s -m 2 http://10.0.0.2/ ; echo "curl rc=$?"
ip -n h1 neigh
bridge fdb show br br0 | grep -v "33:33\|01:00:5e"
```

```text
curl rc=7
10.0.0.2 dev ph1 lladdr 5a:33:6d:c6:b6:f5 REACHABLE
5e:8a:72:f5:3e:42 dev vh1 master br0 
06:45:da:f6:a4:7a dev vh1 vlan 1 master br0 permanent
06:45:da:f6:a4:7a dev vh1 master br0 permanent
5a:33:6d:c6:b6:f5 dev vh2 master br0 
d2:c1:6d:ac:10:c1 dev vh2 vlan 1 master br0 permanent
d2:c1:6d:ac:10:c1 dev vh2 master br0 permanent
6a:01:41:09:84:a1 dev vh3 master br0 
8a:56:57:4e:60:d1 dev vh3 vlan 1 master br0 permanent
8a:56:57:4e:60:d1 dev vh3 master br0 permanent
```

`curl rc=7` means "could not connect" (exit code 7), which is expected: there is no web server. Read the table: lines without `permanent` are **learned** entries. `5e:8a:...` is `h1`'s MAC, seen on port `vh1`; `5a:33:...` is `h2`, seen on `vh2`. `h3` also appears (`6a:01:...` on `vh3`), learned from the IPv6 housekeeping traffic its interface sends when it comes up, even though it never spoke IPv4. The `permanent` lines are the bridge's own port addresses. The bridge's ageing timer is visible with `ip -d link show br0`, which prints `ageing_time 30000` (in hundredths of a second, so 300 s).

On a real Cisco-style switch the equivalent is `show mac address-table`; the output has the same columns: VLAN, MAC, type (dynamic or static) and port.

**Hub, bridge, switch.** A **hub** repeats every frame to every port (layer 1). A **bridge** learns and forwards by MAC, in software, with a few ports. A **switch** is a multi-port bridge with the forwarding done in dedicated hardware (ASICs), so it runs at line rate on every port. Linux calls its software switch a "bridge" for historical reasons. Many switches also go beyond layer 2: a **layer-3 switch** can also route between VLANs in hardware.

**Forwarding modes.** *Store-and-forward* switches receive the whole frame, check the FCS and forward only good frames (the common choice). *Cut-through* switches start forwarding as soon as the destination MAC is read, which lowers latency by microseconds but can pass on damaged frames; you see it in low-latency data-centre and trading networks.

> **Pitfall:** The CAM table has a fixed size. **MAC flooding** attacks send frames with thousands of random source addresses to fill it, after which the switch floods all traffic out of all ports and an attacker on one port can watch other people's frames. The defence is **port security** (limit the number of MACs per port) on managed switches.

> **Tip:** When a switch "stops working" for one host after you move it to another port, suspect a stale CAM entry: the switch still thinks the MAC is on the old port until the ageing timer expires or the host sends a frame from the new port (a gratuitous ARP does this on purpose).

::: deeper
**Why the table entry ages out.** Ageing keeps the table small and lets the network recover when a device moves. 300 seconds is a long-standing default, and a change in the network topology (see spanning tree) makes switches temporarily shorten it so that stale entries vanish fast.

**Unknown unicast flooding and asymmetry.** If traffic between two hosts is asymmetric (A talks to B, but B's replies take another path and never cross a given switch), that switch never learns B and keeps flooding A's frames to B. Unicast flooding can quietly saturate links. Watch for it when a link carries far more traffic than the hosts behind it could produce.

**Multicast and IGMP snooping.** Without help, a switch treats multicast like broadcast and floods it. **IGMP snooping** lets the switch listen to group-join messages and forward multicast only to ports with interested receivers. The Linux bridge output above shows `mcast_snooping 1`, so it does this by default.

**One table per VLAN.** Switches keep one forwarding table per VLAN (the `vlan 1` in the Linux output), so the same MAC can exist in two VLANs without a conflict.

> **Interview:** "What happens when a switch receives a frame for an unknown destination MAC?" It floods the frame out of every port in the same VLAN except the one it arrived on. If the destination exists, its reply teaches the switch the port, and later frames are forwarded only there.

> **Interview:** "How is a switch different from a hub, and from a router?" A hub repeats bits to every port. A switch learns MAC addresses and forwards each frame only to the right port, working at layer 2. A router works at layer 3: it forwards packets between different networks using IP addresses and stops broadcasts.
:::

::: check
?? What three things does a switch do with every frame?
It learns the source MAC and ingress port, looks up the destination MAC, and then forwards (known unicast), floods (unknown unicast, broadcast) or filters (destination on the same port).

?? Why does an attacker flood a switch with fake source MAC addresses?
To fill the CAM table so the switch can no longer learn real addresses and starts flooding all frames, which lets a host on any port see other hosts' traffic. Port security limits the MACs allowed per port.

?? In the Linux output, what do the `permanent` entries in `bridge fdb show` mean?
They are static entries for the bridge's own port addresses. The entries without `permanent` are dynamic ones, learned from the frames seen on the ports, and they age out.
:::

::: resources
- Video: [Everything Switches do, Part 1 (Practical Networking)](https://www.youtube.com/watch?v=AhOU2eOpmX0) · learning, forwarding and flooding with clear animations
- Video: [How does a switch learn MAC addresses (NetworkLessons)](https://www.youtube.com/watch?v=TIHvWb-gruc) · the CAM table step by step
- Article: [Switch (Wikipedia)](https://en.wikipedia.org/wiki/Network_switch) · hardware, forwarding modes and the CAM table
- Docs: [bridge(8) manual page](https://man7.org/linux/man-pages/man8/bridge.8.html) · `bridge fdb`, `bridge vlan` and `bridge link` reference
- Docs: [Linux bridge, kernel documentation](https://docs.kernel.org/networking/bridge.html) · how the in-kernel software switch is built
- Course: [Stanford CS144: Introduction to Computer Networking](https://cs144.github.io/) · free lectures and labs that cover link-layer switching
:::

### VLANs, trunks and 802.1Q tagging

::: plain
Imagine one big open-plan office where everyone hears everyone's conversations. A **VLAN** (virtual LAN) is like putting up invisible walls: finance sits in one room and engineering in another, even though they share the same floor, the same cables and the same switches. People in different rooms cannot talk directly; a message has to go out through a door where a guard (a router or firewall) decides whether to let it pass. The walls are made of software settings, so you can move a desk to another room without moving any cable.
:::

**Why VLANs exist.** One switch is one broadcast domain: a broadcast from any device reaches every device. That is fine for 20 machines and a problem for 2,000. It is also poor for security, because every host can reach every other host at layer 2. A VLAN splits one physical switch (or a whole switched network) into several separate **logical** broadcast domains. Each VLAN normally carries one IP subnet, and traffic between VLANs must go through a router, which is where firewall rules are applied. Typical uses: separate VLANs for staff, servers, guests, voice phones, printers and management.

**VLAN IDs.** A VLAN is identified by a 12-bit number, the **VLAN ID** or VID. Usable values run from 1 to 4094 (0 and 4095 are reserved). VLAN 1 is the default on most switches: every port starts there.

**Access ports and trunk ports.** A switch port is one of two kinds:

| Port type | What it carries | Frames on the wire | Typical device |
|---|---|---|---|
| **Access** | Exactly one VLAN | Untagged (normal Ethernet) | Laptop, server, printer |
| **Trunk** | Many VLANs | Tagged with the VLAN ID | Link between switches, or to a router, hypervisor or firewall |

An access port assigns every untagged frame it receives to its VLAN and strips the tag on the way out, so the host never knows VLANs exist. A **trunk** keeps several VLANs on one cable so you do not need one cable per VLAN.

[[fig:link_vlan]]

**The 802.1Q tag.** IEEE 802.1Q marks which VLAN a frame belongs to by inserting a **4-byte tag** between the source MAC and the EtherType:

| Part | Size | Meaning |
|---|---|---|
| TPID | 16 bits | Tag protocol identifier, always `0x8100` for a normal VLAN tag |
| PCP | 3 bits | Priority (class of service, used for QoS) |
| DEI | 1 bit | Drop eligible |
| VID | 12 bits | The VLAN ID |

The tag makes the maximum frame 1522 bytes. Because the frame has changed, the FCS is recalculated when a tag is added or removed. Tagging is why switch-to-switch links (trunks) and links to virtualisation hosts can carry several networks at once.

**Try it on Linux.** The Linux bridge supports VLAN filtering. The script below builds a bridge with three hosts. `vh1` and `vh2` are access ports in VLAN 10 and `vh3` is an access port in VLAN 20, but all three hosts have addresses in the same subnet `10.0.0.0/24`. Host `h1` then tries to reach both neighbours. The `curl` commands fail because nothing listens, but they force `h1` to send ARP requests, and the neighbour table shows which ones were answered:

```bash
ip link add br0 type bridge vlan_filtering 1 && ip link set br0 up
# ... same three namespaces, veth pairs and 10.0.0.x addresses as in the switching topic ...
for p in vh1 vh2; do bridge vlan del dev $p vid 1; bridge vlan add dev $p vid 10 pvid untagged; done
bridge vlan del dev vh3 vid 1; bridge vlan add dev vh3 vid 20 pvid untagged
bridge vlan show | grep -v br0
ip netns exec h1 curl -s -m 2 http://10.0.0.2/ ; ip netns exec h1 curl -s -m 2 http://10.0.0.3/
sleep 3; ip -n h1 neigh
```

```text
port              vlan-id  
vh1               10 PVID Egress Untagged
vh2               10 PVID Egress Untagged
vh3               20 PVID Egress Untagged
10.0.0.3 dev ph1 FAILED 
10.0.0.2 dev ph1 lladdr 6a:d1:44:8d:ce:f5 REACHABLE 
```

`PVID` is the **port VLAN ID**: the VLAN given to untagged frames that arrive. `Egress Untagged` means frames leave the port without a tag. The result is the whole point of VLANs: `h2` (same VLAN) answered the ARP request and shows `REACHABLE`; `h3` (same subnet, different VLAN) never saw the request, so its entry is `FAILED`. Identical IP subnet, but no layer-2 path.

A host or server that wants to join several VLANs itself creates a tagged **sub-interface**. On Linux:

```bash
ip link add link ph1 name ph1.10 type vlan id 10
ip -d link show ph1.10 | sed -n 3p
```

```text
    vlan protocol 802.1Q id 10 <REORDER_HDR> addrgenmode eui64 numtxqueues 1 numrxqueues 1 gso_max_size 65536 gso_max_segs 65535 tso_max_size 524280 tso_max_segs 65535 gro_max_size 65536 gso_ipv4_max_size 65536 gro_ipv4_max_size 65536
```

The important part is `vlan protocol 802.1Q id 10`. This is how a Docker host, a Kubernetes node or a hypervisor joins several VLANs over one physical NIC.

**Routing between VLANs.** Hosts in different VLANs talk through a layer-3 device. Two classic designs: **router-on-a-stick** (one trunk link to a router with a sub-interface per VLAN) and a **layer-3 switch** with a **switched virtual interface** (SVI) per VLAN, which routes in hardware. The firewall rules between VLANs are where segmentation becomes security.

**The native VLAN and its pitfalls.** On a trunk, one VLAN can be configured as the **native VLAN**: its frames are sent **without** a tag, and untagged frames received on the trunk are put into it. Default is VLAN 1. This convenience causes two well-known problems:

- **Mismatch.** If the two ends of a trunk disagree about the native VLAN, frames leak from one VLAN into another and switches log warnings.
- **VLAN hopping by double tagging.** An attacker on an access port in the native VLAN sends a frame with *two* tags. The first switch removes the outer tag (it matches the native VLAN, which is untagged on the trunk) and forwards the frame, with the inner tag still on it, onto the trunk. The next switch sees the inner tag and delivers the frame into the target VLAN. It is one-way (no reply comes back), but it breaks the wall. The other hopping trick, **switch spoofing**, makes a port negotiate itself into a trunk using a dynamic trunking protocol.

**Defences.** Set every user port to access mode and turn off trunk negotiation; use an unused VLAN as the native VLAN on trunks (so no host is ever in it) or tag the native VLAN; prune trunks to carry only VLANs that are needed; keep users out of VLAN 1 and shut unused ports. In the cloud you do not see 802.1Q at all, but the same ideas return as subnets, security groups and network ACLs.

> **Pitfall:** "VLAN equals security" is half true. VLANs stop broadcasts and direct layer-2 contact, but the boundary is only as strong as the switch configuration and the firewall at the router. A VLAN is a segmentation tool, and a misconfigured trunk defeats it.

> **Tip:** When a host "has the right IP but cannot reach its gateway", check the VLAN of its port first (`show vlan brief` on a Cisco-style switch, `bridge vlan show` on Linux). It is one of the most common faults.

::: deeper
**Q-in-Q (802.1ad).** Providers stack a second tag (an outer "service tag") on top of the customer's tag, so that customers can keep their own VLAN numbering. The Linux `ip -d link show br0` output contains `vlan_protocol 802.1Q`, which is the setting that would switch to `802.1ad`.

**Not enough VLANs.** 4094 VLANs is too few for a large multi-tenant data centre, which is why overlays such as **VXLAN** (24-bit ID, about 16 million segments, carried in UDP packets over a layer-3 network) are used there. Kubernetes CNI plugins and cloud virtual networks use the same trick.

**Voice VLANs.** Phones often plug into a desk port and the PC into the phone. The switch port carries the PC as an untagged access VLAN and the phone on a tagged "voice VLAN" at the same time.

**Private VLANs.** A further split inside one VLAN: isolated ports can talk only to the gateway, not to each other. It is used for hosting and guest networks.

> **Interview:** "Explain VLANs and trunks." A VLAN is a logical broadcast domain created on switches by tagging frames with a 12-bit ID. Access ports belong to one VLAN and send untagged frames; trunk ports carry several VLANs using 802.1Q tags. Hosts in different VLANs need a router or layer-3 switch to communicate, which is where policy is enforced.

> **Interview:** "What is the native VLAN and why is it risky?" It is the VLAN whose frames cross a trunk without a tag. Mismatched native VLANs leak traffic between VLANs, and double-tagging attacks abuse it to inject frames into other VLANs. Use an unused VLAN as native, and never put users in it.
:::

::: check
?? What is the difference between an access port and a trunk port?
An access port carries one VLAN and sends ordinary untagged frames to a host. A trunk port carries many VLANs on one link, marking each frame with an 802.1Q tag (except the native VLAN).

?? In the Linux experiment, why did `h1` fail to reach `h3` even though both were in `10.0.0.0/24`?
Their switch ports were in different VLANs (10 and 20), so `h3` never received `h1`'s ARP broadcast. The IP subnet is the same, but the layer-2 broadcast domains are separate.

?? How does a double-tagging attack work and how do you prevent it?
The attacker, in the native VLAN, sends a frame with two tags. The first switch strips the outer tag and the next switch acts on the inner one, so the frame lands in another VLAN. Prevent it by keeping hosts out of the native VLAN, making the native VLAN an unused one, and making user ports access-only.
:::

::: resources
- Video: [What are VLANs? The simplest explanation (Practical Networking)](https://www.youtube.com/watch?v=MmwF1oHOvmg) · access ports, tags and the reason VLANs exist
- Video: [Native VLAN, the definitive illustration (Practical Networking)](https://www.youtube.com/watch?v=Fmq1E1Qr2W4) · what "untagged on a trunk" really means
- Video: [VLANs and Trunking, Network+ N10-009 (Professor Messer)](https://www.youtube.com/watch?v=ATbzbST_OIw) · short exam-style summary
- Docs: [ip-link(8) manual page, VLAN devices](https://man7.org/linux/man-pages/man8/ip-link.8.html) · the `type vlan` options used above
- Article: [Virtual LAN (Wikipedia)](https://en.wikipedia.org/wiki/VLAN) · the tag format, Q-in-Q and attacks in one page
- Article: [IEEE 802.1Q (Wikipedia)](https://en.wikipedia.org/wiki/IEEE_802.1Q) · the tag format, native VLAN and Q-in-Q
:::

### Spanning Tree Protocol and loop prevention

::: plain
Picture a town where every road has a one-way sign that nobody updates and someone has just built a circular road. A delivery van that cannot find its destination keeps driving round the ring, and because every junction also sends a copy of every van down every other road, the number of vans grows until the whole town is gridlocked. **Spanning tree** is the town planner who closes some roads on the map (keeps them as spares) so that there is exactly one route between any two places. If a road fails, a spare is opened.
:::

**Why loops melt networks.** Redundancy is good: two cables between switches mean one can fail. But a switch floods broadcasts and unknown-destination frames out of every port, and an Ethernet frame has **no hop counter** (IP has a TTL, Ethernet does not). With a physical loop, a broadcast goes round and round forever, and every switch copies it again at each junction, so the number of copies grows exponentially. That is a **broadcast storm**. It fills links in seconds, crashes switch CPUs and also confuses MAC tables, because the same source MAC keeps appearing on different ports (**MAC flapping**). One wrong patch cable can take down an office floor.

**What STP does.** The **Spanning Tree Protocol** (IEEE 802.1D) lets switches find loops automatically and block redundant links, leaving a loop-free tree. Switches send small control frames, **BPDUs** (bridge protocol data units), to each other every two seconds. They then:

1. **Elect a root bridge.** Every switch has a **bridge ID**: a priority (default 32768) followed by its MAC address. The lowest bridge ID wins, so you must set the priority on the switch you *want* as root; if not, the oldest switch (lowest MAC) may win.
2. **Choose one root port per switch.** On each non-root switch, the port with the lowest total path cost to the root becomes the **root port** (the forwarding link towards the root). Cost is based on link speed: faster links cost less.
3. **Choose one designated port per segment.** On each link, the side closer to the root forwards; the other end is set to **blocking**.

Blocked ports still receive BPDUs so they notice if the active path dies, but they do not forward user frames.

[[fig:link_stp]]

**See it work on Linux.** The Linux bridge can run STP in the kernel. In this throwaway container, two bridges `brA` and `brB` are joined by **two** virtual cables, which is a loop. STP is enabled on both, and `brA` is given a low priority (4096) so that it wins the root election:

```bash
ip link add brA type bridge stp_state 1 forward_delay 200
ip link add brB type bridge stp_state 1 forward_delay 200
ip link set brA type bridge priority 4096
for i in 1 2; do
  ip link add a$i type veth peer name b$i
  ip link set a$i master brA up
  ip link set b$i master brB up
done
ip link set brA up; ip link set brB up
sleep 8
bridge link show | grep "master brA"
bridge link show | grep "master brB"
ip -d link show brB | grep -o "designated_root [^ ]*\|root_port [0-9]*\|root_path_cost [0-9]*"
```

```text
6: a1@b1: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master brA state forwarding priority 32 cost 2 
8: a2@b2: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master brA state forwarding priority 32 cost 2 
5: b1@a1: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master brB state forwarding priority 32 cost 2 
7: b2@a2: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 master brB state blocking priority 32 cost 2 
designated_root 1000.ae:7e:4b:5f:3b:ea
root_port 1
root_path_cost 2
```

(The `forward_delay 200` shortens the timers to two seconds so the demo settles in a few seconds; the real default is 15 seconds.) Read it: `brA` is the root (`designated_root 1000.` is its priority 4096 in hex, followed by its MAC). `brB` chose port `b1` as its root port (`root_port 1`) at a cost of 2, and the second link has one end in state `blocking`: `b2`. Exactly one of the two parallel cables carries traffic, and there is no loop. If `a1` failed, `b2` would move to forwarding. Without STP, a single broadcast on this topology would circle forever.

**Port states and timing.** Classic STP ports move through **blocking** (20 s "max age" wait), **listening** (15 s), **learning** (15 s) and **forwarding**, so a topology change can take about 30 to 50 seconds to recover. During that time the network is down. That is why people say old STP "converges slowly".

**RSTP and friends.** **Rapid Spanning Tree Protocol** (802.1w, now part of 802.1D-2004 and 802.1Q) replaces the timers with a handshake between neighbouring switches, so that recovery takes about a second or less. It has fewer states (discarding, learning, forwarding) and new roles (alternate and backup ports, which are pre-computed spares). Cisco's PVST+ and Rapid PVST+ run one instance per VLAN; **MSTP** (802.1s) maps groups of VLANs to a few instances. Modern networks run RSTP or MSTP, not the original STP.

**Protecting the tree.** Configure these on access switches:

- **PortFast** (or "edge port"): a port facing a host goes straight to forwarding instead of waiting through the states.
- **BPDU Guard**: if a BPDU arrives on an edge port (someone plugged in a switch), shut the port down, so users cannot take over the root role or create loops.
- **Root Guard**: stop a port from accepting a better root bridge than the one you chose.
- **Loop guard and storm control**: detect a link that stopped sending BPDUs, and rate-limit broadcast, multicast and unknown-unicast frames.

**Link aggregation.** Instead of blocking a second cable, you can combine several physical links into one logical link: a **LAG** (link aggregation group), also called EtherChannel or a bond. It uses **LACP** (Link Aggregation Control Protocol, IEEE 802.1AX, formerly 802.3ad) to negotiate members. STP sees one link, so nothing is blocked and the bandwidth adds up. Each frame picks one member by hashing addresses (and sometimes ports), which keeps the frames of one conversation in order, but also means a single flow can never exceed one member's speed. On Linux this is the `bond` driver with mode `802.3ad`. Multi-chassis LAG (MLAG or vPC) allows the two ends of a LAG to be two different switches, which removes the switch as a single point of failure.

> **Pitfall:** A user plugs a small home switch into two wall sockets. Without BPDU Guard and storm control, the result is a loop that only STP can stop, and a cheap unmanaged switch does not run STP at all. It is a standard cause of "the whole floor went down at 09:05".

> **Tip:** Always choose the root bridge deliberately: lower the priority on your core switch and set a backup one slightly higher. An accidental root in a far-off closet forces traffic along bad paths.

::: deeper
**Why not simply remove the redundant link?** You could, but then any single cable or switch failure splits the network. STP trades some capacity (a blocked link carries nothing) for self-healing. That wasted capacity is the main reason large data centres avoid layer-2 loops and use routed fabrics with ECMP (see the last group).

**BPDU contents.** A BPDU carries the root bridge ID, the sender's bridge ID, the cost to the root and the port ID. They go to the reserved multicast address `01:80:c2:00:00:00` (the Linux output above shows this as `group_address 01:80:c2:00:00:00`), which switches never forward as ordinary traffic.

**TRILL and SPB** are layer-2 routing protocols that replace STP in some designs. **Shortest-path bridging** and TRILL use IS-IS to compute multiple active paths. In practice, most operators have moved to layer-3 fabrics instead.

> **Interview:** "What is a broadcast storm and how do you prevent it?" A loop in a layer-2 network makes broadcast frames circulate and multiply because Ethernet frames have no TTL, saturating the links and switches. Prevent it with Spanning Tree (ideally RSTP) to block redundant links, BPDU Guard on edge ports, storm control, or by avoiding layer 2 loops with routed links and LAGs.

> **Interview:** "How does STP pick the root bridge?" Each switch advertises a bridge ID (priority then MAC). The lowest value wins. Since the default priority is the same everywhere, the lowest MAC wins by default, so operators set the priority on their intended root.
:::

::: check
?? Why do Ethernet loops cause broadcast storms when IP loops do not?
IP packets have a TTL that decreases at each router and eventually kills them. Ethernet frames have no hop limit, and switches flood broadcasts, so frames circulate forever and multiply.

?? What is a root bridge and how is it chosen?
The switch that acts as the tree's centre. Switches compare bridge IDs (priority, then MAC) and the lowest wins. The others find their lowest-cost path to it and block any other redundant links.

?? What is the advantage of a LAG over just relying on STP for two parallel links?
STP blocks one of the two links, wasting it. A LAG (LACP) presents both as one logical link, so STP sees no loop, the bandwidth adds up and the link survives a member failure.
:::

::: resources
- Video: [Spanning Tree Protocol, CCNA Explained (PowerCert Animated Videos)](https://www.youtube.com/watch?v=6MW5P6Ci7lw) · short animated walk through roots, ports and blocking
- Video: [STP: Why STP, root bridge election, root and designated ports (PM Networking)](https://www.youtube.com/watch?v=qYqsB8eNBt0) · the election step by step
- Article: [Spanning Tree Protocol (Wikipedia)](https://en.wikipedia.org/wiki/Spanning_Tree_Protocol) · the algorithm, RSTP and MSTP
- Article: [Introduction to Spanning Tree (NetworkLessons)](https://networklessons.com/tag/stp/introduction-to-spanning-tree) · the port roles with worked topologies
- Docs: [bridge(8) manual page, stp and link options](https://man7.org/linux/man-pages/man8/bridge.8.html) · how to read the port states used above
- Docs: [Linux kernel bonding documentation](https://docs.kernel.org/networking/bonding.html) · link aggregation modes including 802.3ad (LACP)
:::

### ARP and neighbour discovery: mapping IP to MAC

::: plain
You know your colleague's name (the IP address) but to hand over a letter you need to know which desk they sit at (the MAC address). So you stand up and shout to the whole office, "Who is Priya? Tell me your desk!" Priya shouts back. You write her desk number on a sticky note, and for the next few minutes you do not ask again. That shout is an **ARP request**, and the sticky notes are your **ARP cache**.
:::

**The problem ARP solves.** Your program connects to `192.168.1.1`. IP knows the destination address, but the Ethernet frame needs a destination **MAC** address, and nothing in the IP header supplies it. **ARP** (Address Resolution Protocol, RFC 826) finds the MAC that owns an IPv4 address on the local link. It only ever works within one broadcast domain: to reach a host on another network, your machine resolves the MAC of its **default gateway** and sends the frame there.

**How it works.**

1. The host checks whether the destination IP is in its own subnet. If not, it uses the gateway's IP instead.
2. It looks in its ARP cache. On a hit, it uses the stored MAC.
3. On a miss it broadcasts an **ARP request** (destination `ff:ff:ff:ff:ff:ff`, EtherType `0x0806`): "Who has 192.168.1.1? Tell 192.168.1.5." The Python frame built earlier is exactly this packet.
4. The owner replies with an **ARP reply**, a unicast frame saying "192.168.1.1 is at f4:aa:bb:cc:dd:02". Everyone else ignores the request (and they may refresh an entry they already had for the sender).
5. The requester stores the mapping with a timeout and sends the waiting frame.

**Reading the ARP cache.** On macOS:

```bash
arp -n 192.168.1.1
```

```text
? (192.168.1.1) at f4:aa:bb:cc:dd:02 on en0 ifscope [ethernet]
```

`arp -an` lists the whole cache; on a Mac it also includes permanent entries for multicast groups such as `224.0.0.251` (mDNS). On Linux the modern tool is `ip neigh`, which shows a **state** for each entry. From the VLAN experiment earlier:

```text
10.0.0.3 dev ph1 FAILED 
10.0.0.2 dev ph1 lladdr 6a:d1:44:8d:ce:f5 REACHABLE 
```

`REACHABLE` means confirmed recently. After a while an entry becomes `STALE` (kept, but to be re-verified by a quiet unicast probe before next use), then `DELAY` and `PROBE` while it is re-checked. `FAILED` means nobody answered, which is the first thing you see when a host is down or on another VLAN. `INCOMPLETE` means a request is in flight. In the host experiment, `curl` to `10.0.0.2` was refused (nothing listened) yet produced a `REACHABLE` entry, which proves layer 2 worked and the fault was above it.

**IPv6 does not use ARP.** IPv6 replaces ARP with **Neighbour Discovery Protocol** (NDP, RFC 4861), built on ICMPv6 rather than a separate link-layer protocol. A **Neighbour Solicitation** (ICMPv6 type 135) asks for a MAC, and a **Neighbour Advertisement** (type 136) answers. Instead of a broadcast, the solicitation goes to a **solicited-node multicast** address derived from the last 24 bits of the target IP, so only a few hosts even wake up. NDP also handles router discovery (routers advertise prefixes), duplicate address detection and reachability checks. On a Mac, `ndp -an` lists the IPv6 neighbour cache with a state column (`R` reachable, `S` stale) in the same spirit; on Linux, `ip -6 neigh` does.

**Gratuitous ARP.** A **gratuitous ARP** is an ARP message nobody asked for, in which a host announces its own IP and MAC (it sets sender and target IP to its own address). It has three honest uses:

- **Announce a new address** or check for a **duplicate IP**: if someone replies, two machines have the same address (RFC 5227 describes address conflict detection using a probe).
- **Update caches after failover.** When a virtual IP moves to a standby server (keepalived, VRRP, a cluster), the new owner sends gratuitous ARP so that neighbours and switches immediately learn the new MAC and port.
- **Refresh switch tables** after a VM live-migrates to another host.

**ARP spoofing.** ARP has **no authentication**: a host accepts a reply whether or not it asked. On a local network an attacker can send forged replies saying "the gateway's IP is at *my* MAC", so victims send their traffic to the attacker (a **man-in-the-middle** position) or into a black hole. It only works on the same layer-2 segment, and is the reason untrusted Wi-Fi is risky. Defences are layered:

- **Dynamic ARP Inspection (DAI)** on managed switches checks ARP packets against a trusted table built by DHCP snooping, and drops forged ones.
- **Port security and 802.1X** stop unknown devices from joining.
- **Encryption above** (TLS, SSH, VPN) keeps a man-in-the-middle from reading or changing the data, which is the real fix. Certificate warnings are your alarm.
- **Detection**: tools like `arpwatch` log changes in IP-to-MAC mappings. A sudden change of the gateway's MAC is a red flag.

Demonstrate spoofing only on a lab network you own (for example two containers of your own); it is never acceptable on a network you do not control.

> **Pitfall:** "I changed the server's network card and now it is unreachable for a minute." Neighbours (and switches) still hold the old MAC until their cache entries age out. A gratuitous ARP from the server, or clearing the cache, fixes it at once.

> **Tip:** When two hosts on one subnet cannot talk, look at the ARP table before anything else. An `INCOMPLETE` or `FAILED` entry means the fault is at layer 2 (wrong VLAN, cable, switch port), not in routing or firewalls.

::: deeper
**Proxy ARP.** A router answers ARP requests for addresses that are beyond it, pretending to be them. Old designs used it to make two subnets look like one; today it is mostly a source of confusion and is often disabled. Some cloud and Kubernetes networks use it on purpose.

**ARP timeouts differ.** Linux ages entries based on reachability probing (tens of seconds to minutes, tunable under `net.ipv4.neigh.default.*`), while many switches and routers default to around four hours for their ARP tables. A mismatch can cause odd asymmetries after a failover.

**ARP and the cloud.** In a cloud VPC you do not run real layer 2. The virtual network answers ARP requests itself (and usually does not allow broadcast or gratuitous-ARP tricks), which is why a floating IP on Google Cloud, AWS or Azure moves through the platform's API rather than by gratuitous ARP. Details vary per provider, so read the provider's documentation before designing failover.

**ARP cache limits.** On busy subnets (a /16 with thousands of hosts), routers and Linux nodes can exhaust the neighbour table, which shows up as `neighbour table overflow` kernel messages and random connectivity loss. The thresholds `gc_thresh1/2/3` under `net.ipv4.neigh.default` control this.

> **Interview:** "How does a host find the MAC address for an IP address?" It checks its ARP cache; on a miss it broadcasts an ARP request on the local link asking who owns the IP, the owner replies unicast with its MAC, and the answer is cached. For an address outside the subnet it resolves the MAC of the default gateway instead.

> **Interview:** "What is ARP spoofing and how do you defend against it?" An attacker on the same segment sends forged ARP replies that map a victim's gateway IP to the attacker's MAC, to intercept or disrupt traffic. Defend with Dynamic ARP Inspection and DHCP snooping on switches, port security or 802.1X, and end-to-end encryption so that interception does not expose data.
:::

::: check
?? Why does a host ARP for its gateway and not for a remote server?
MAC addresses only work on the local link. For a destination outside the subnet the frame must go to the next hop, so the host resolves the gateway's MAC and leaves the IP destination unchanged.

?? What is a gratuitous ARP used for?
A host announces its own IP-to-MAC mapping without being asked. It is used to detect duplicate IPs, and after failover or VM migration to make neighbours and switches update their caches.

?? What replaces ARP in IPv6?
Neighbour Discovery Protocol, using ICMPv6 Neighbour Solicitation and Advertisement messages, sent to a solicited-node multicast address rather than broadcast.
:::

::: resources
- Video: [Address Resolution Protocol (ARP) in less than 5 minutes (Practical Networking)](https://www.youtube.com/watch?v=QPi5Nvxaosw) · the request and reply with a clean diagram
- Video: [ARP Explained (PowerCert Animated Videos)](https://www.youtube.com/watch?v=cn8Zxh9bPio) · animated walkthrough of the cache and the broadcast
- Spec: [RFC 826: An Ethernet Address Resolution Protocol](https://www.rfc-editor.org/rfc/rfc826) · the original, short and readable
- Spec: [RFC 4861: Neighbor Discovery for IP version 6](https://www.rfc-editor.org/rfc/rfc4861) · the IPv6 replacement for ARP
- Spec: [RFC 5227: IPv4 Address Conflict Detection](https://www.rfc-editor.org/rfc/rfc5227) · probes and gratuitous announcements
- Docs: [ip-neighbour(8) manual page](https://man7.org/linux/man-pages/man8/ip-neighbour.8.html) · the neighbour states and how to edit the table
- Article: [ARP spoofing (Wikipedia)](https://en.wikipedia.org/wiki/ARP_spoofing) · how the attack works and the defences, for the defender's view
:::

## Wireless and data-centre links

The first group was about wires. This one covers the two places where the basic Ethernet ideas are stretched: the air, where everyone shares one medium and anyone can listen, and the data centre, where thousands of servers must talk to each other at full speed and the classic tree of switches no longer fits. The last topic is the practical one: how to tell what is wrong when a link misbehaves.

### Wi-Fi: 802.11 standards, channels, SSIDs and roaming

::: plain
Wi-Fi is a group conversation in a room with a single shared line. Everyone who wants to speak must first listen; if the room is quiet they talk, and if two people talk at once the words are lost and both try again after a random pause. The access point is the person at the front who relays everything. More people in the room, or another group talking at the same volume in the next room on the same channel, means everyone takes longer to get a word in.
:::

**The basics.** Wi-Fi is the trade name for wireless LANs built on the **IEEE 802.11** family of standards. Frames look much like Ethernet frames (with more address fields), and the access point (AP) bridges them onto the wired network. Terms you will hear:

- **SSID**: the network name you see (for example "Office-Guest"). Several APs can share one SSID.
- **BSSID**: the MAC address of one AP's radio, which identifies that particular AP.
- **BSS / ESS**: a *basic service set* is one AP and its clients; an *extended service set* is several APs with the same SSID, joined by a wired network, so that clients can move between them.
- **Station (STA)**: any Wi-Fi client.

**Sharing the air: CSMA/CA.** Radios cannot detect collisions while they transmit (their own signal drowns out everything else), so Wi-Fi uses **collision avoidance**: listen until the channel is free, wait a random back-off, send, and expect an acknowledgement. No ACK means retry. The result: Wi-Fi is effectively **half duplex** and shared, and all devices on a channel share its airtime. This is also why one very slow client (far away, low data rate) hurts everyone: its frames take more airtime.

**Generations.** The Wi-Fi Alliance gives simple numbers to the IEEE standards. Rates are the theoretical maximum PHY (physical-layer) rates; real throughput is often a third to half of that.

| Name | Standard | Bands | Theoretical maximum | Main ideas |
|---|---|---|---|---|
| Wi-Fi 4 | 802.11n (2009) | 2.4 and 5 GHz | about 600 Mbit/s | MIMO (several antennas), 40 MHz channels |
| Wi-Fi 5 | 802.11ac (2013) | 5 GHz | about 6.9 Gbit/s | Wider channels (up to 160 MHz), downlink multi-user MIMO |
| Wi-Fi 6 | 802.11ax (IEEE standard 2021) | 2.4 and 5 GHz | about 9.6 Gbit/s | OFDMA (split a channel among clients), better efficiency in crowds |
| Wi-Fi 6E | 802.11ax in 6 GHz | adds 6 GHz | same as Wi-Fi 6 | A large block of new, clean spectrum |
| Wi-Fi 7 | 802.11be (2024) | 2.4, 5 and 6 GHz | about 23 Gbit/s | 320 MHz channels, multi-link operation |

The generation names, years and maximum rates come from the Wikipedia Wi-Fi page (checked on the day of writing). Treat the rates as ceilings for marketing comparisons, not as what you will measure.

**Bands and channels.** A **channel** is a slice of radio spectrum. Each band has different properties:

| Band | Range and walls | Crowding | Notes |
|---|---|---|---|
| 2.4 GHz | Travels furthest, passes walls best | Very crowded (also Bluetooth, microwave ovens, baby monitors) | Only three non-overlapping 20 MHz channels in most regions: 1, 6 and 11 |
| 5 GHz | Shorter range | Many more channels | Some channels need **DFS** (dynamic frequency selection): the AP must leave if it detects radar |
| 6 GHz | Shortest range | Almost empty so far | Wi-Fi 6E and 7 only; requires WPA3 |

Channel width matters: 20, 40, 80 or 160 MHz. Wider means faster per client, but fewer channels and more interference. In a building with many APs, 20 MHz channels on 2.4 GHz and 20 to 80 MHz on 5 GHz usually give the best overall result.

**What your own Mac sees.** This macOS command prints the link details of the network the Mac is on (the SSID is left out here because it is a private name):

```bash
system_profiler SPAirPortDataType | awk '/Current Network Information/{f=1} /Other Local Wi-Fi Networks/{f=0} f' \
  | grep -E "PHY Mode|Channel|Security|Signal|Transmit Rate|MCS"
```

```text
              PHY Mode: 802.11ac
              Channel: 157 (5GHz, 80MHz)
              Security: WPA/WPA2 Personal
              Signal / Noise: -62 dBm / -90 dBm
              Transmit Rate: 260
              MCS Index: 3
```

This Mac is on Wi-Fi 5 (`802.11ac`) on 5 GHz channel 157 with an 80 MHz channel, negotiating 260 Mbit/s. **Signal / Noise** is measured in **dBm**: the closer to zero, the stronger. The gap between the two numbers is the **signal-to-noise ratio** (SNR): -62 minus -90 is 28 dB, which is good. The **MCS index** is the modulation and coding scheme in use: higher means denser encoding and more speed, but it needs better SNR, so the rate drops as you walk away from the AP. The Mac's own radio supports `802.11 a/b/g/n/ac/ax`, so it could use Wi-Fi 6 on a newer AP. The security line shows `WPA/WPA2 Personal`, a mixed mode; the next topic explains why that is worth changing.

**Roaming.** A client decides when to move from one AP to another in the same ESS, typically when the signal drops below a threshold. The client chooses, and many clients cling to a distant AP ("sticky clients"). Three amendments help: **802.11k** (the AP gives the client a neighbour list), **802.11v** (the AP can suggest a move) and **802.11r** (fast transition: pre-computed keys that cut the handshake so that a voice call does not drop). Enterprise systems use **controllers** or cloud management to coordinate channels and power between APs. **Mesh** systems link APs wirelessly, which is easy but costs throughput on each extra wireless hop unless a separate backhaul radio is used.

**Site surveys and placement.** A **site survey** measures signal, noise and interference across a building (with a survey tool, or just a laptop and a floor plan) to place APs so that coverage overlaps a little at the edges. Rules of thumb: put APs on the ceiling in the middle of rooms; do not turn power to the maximum (clients then hear the AP but the AP cannot hear the client); plan channels so that neighbouring APs do not share one; and design for capacity (clients per AP), not only coverage.

> **Pitfall:** "Wi-Fi 6 router, slow Wi-Fi." Speed is limited by the slowest part: the client's radio (often one or two antennas), the channel width, distance, and interference. A 2.4 GHz link to a distant room will not be rescued by a newer standard.

> **Tip:** On a Mac, hold Option and click the Wi-Fi icon in the menu bar to see channel, RSSI, noise and the transmit rate without any command. The `system_profiler` command above gives the same data in a script.

::: deeper
**OFDMA vs MU-MIMO.** OFDM (used since 802.11a/g) divides a channel into many narrow subcarriers. Wi-Fi 6 adds **OFDMA**: the AP assigns groups of subcarriers (resource units) to different clients in the same transmission, which helps when many clients send small packets (IoT sensors, chat, ACKs). **MU-MIMO** instead uses several antennas to send separate streams to several clients at once. Wi-Fi 6 also adds **BSS colouring** to let neighbouring cells reuse the same channel more safely, and **target wake time** to save battery.

**Wi-Fi 7 features.** **Multi-link operation** (MLO) lets a device use two bands at once, and **320 MHz** channels exist only in 6 GHz. Support in real products and regulators differs by country, so check local rules.

**Airtime, not bandwidth.** Because everyone shares the channel, capacity planning uses airtime. Beacons sent at the lowest rate consume airtime; disabling the slowest "basic rates" on an enterprise network improves everyone's performance.

**Regulatory limits.** Channels, power and DFS rules depend on the country; the Mac's full `system_profiler` output includes a `Country Code` line that the radio uses to choose the allowed set.

> **Interview:** "Why does Wi-Fi use CSMA/CA instead of CSMA/CD?" A radio cannot listen while it is transmitting, so it cannot detect collisions. Wi-Fi avoids them with listen-before-talk and random back-off, and relies on acknowledgements to discover lost frames.

> **Interview:** "Which 2.4 GHz channels do you use and why?" 1, 6 and 11, because 20 MHz channels are wider than the 5 MHz spacing between channel numbers, so these are the three that do not overlap. Using others makes neighbouring channels interfere with each other.
:::

::: check
?? What is the difference between an SSID and a BSSID?
The SSID is the human-readable network name, shared by all APs of the network. The BSSID is the MAC address of one specific AP radio.

?? Why are channels 1, 6 and 11 recommended on 2.4 GHz?
They are the only three 20 MHz channels that do not overlap. Other choices overlap neighbours and raise interference.

?? Name two things that improve roaming and what they do.
802.11k gives the client a list of nearby APs, 802.11v lets the AP suggest a move, and 802.11r makes the key exchange fast so that the move is quick enough for voice calls.
:::

::: resources
- Video: [Understanding Wireless Channels in 2.4 GHz and 5 GHz (PM Networking)](https://www.youtube.com/watch?v=kni1OXPafEk) · channel overlap and width
- Video: [OFDMA vs. MU-MIMO in Wi-Fi 6 (Eye on Tech)](https://www.youtube.com/watch?v=jU_hacMiUAc) · what changed with Wi-Fi 6
- Video: [OFDMA: The Key Technology of 802.11ax (Extreme Networks)](https://www.youtube.com/watch?v=owBrkFk9afM) · a vendor explanation of the main Wi-Fi 6 idea
- Article: [Wi-Fi (Wikipedia)](https://en.wikipedia.org/wiki/Wi-Fi) · the generations table, bands and history
- Docs: [Wi-Fi Alliance: discover Wi-Fi](https://www.wi-fi.org/discover-wi-fi) · official descriptions of each generation
- Course: [Computer Networking: A Top-Down Approach, companion site](https://gaia.cs.umass.edu/kurose_ross/) · chapter 7 (wireless) and the 802.11 Wireshark lab
:::

### Wi-Fi security: WEP, WPA2, WPA3 and enterprise authentication

::: plain
Wired networks have a natural lock: someone has to plug in. Radio has no such lock, so anyone in range can listen. Wi-Fi security is therefore about two things: proving who you are before you join, and scrambling everything so that eavesdroppers on the same air hear only noise. The history of Wi-Fi security is a series of locks that were found to be pickable, and each new one (WEP, WPA, WPA2, WPA3) fixed the flaws of the last.
:::

**WEP: broken by design.** **WEP** (Wired Equivalent Privacy, 1997) used the RC4 stream cipher with a short **24-bit initialisation vector** (IV) sent in clear with each frame. With only 16 million IVs, they repeat within hours on a busy network, and weaknesses in how RC4 keys were built let researchers recover the key from captured traffic (shown publicly in 2001, and made practical in minutes in later years). WEP must never be used; some routers still list it.

**WPA and TKIP.** **WPA** (2003) was a stop-gap that ran on old WEP hardware, using **TKIP** (Temporal Key Integrity Protocol) with per-packet keys and a message integrity check. TKIP also has known weaknesses and is deprecated. Treat "WPA" and "TKIP" as "do not use".

**WPA2 and CCMP.** **WPA2** (2004, from IEEE 802.11i) uses **AES** in **CCMP** mode for both encryption and integrity, and is still the most common security in use. It comes in two flavours:

- **WPA2-Personal** (PSK, pre-shared key): everyone uses the same passphrase. The keys for each session are derived from the passphrase and the network name in a **4-way handshake**.
- **WPA2-Enterprise**: each user authenticates separately through 802.1X (below).

WPA2-Personal has two well-known weaknesses. First, an attacker in range can record the 4-way handshake (or force a new one) and then try passphrases **offline** at enormous speed on their own hardware, so a short or common passphrase falls quickly; a long random passphrase does not. Second, someone who knows the passphrase and captured another user's handshake can decrypt that user's traffic. In 2017 the **KRACK** research (key reinstallation attacks) showed flaws in the 4-way handshake itself; vendors issued patches, which is why updating client devices and APs matters.

**WPA3 (announced in January 2018; mandatory for Wi-Fi CERTIFIED devices since July 2020).** WPA3 keeps AES but changes the handshake and several defaults:

| Feature | What it does |
|---|---|
| **SAE** (Simultaneous Authentication of Equals) | Replaces the PSK handshake with a password-authenticated key exchange (a "Dragonfly" exchange, RFC 7664). An eavesdropper cannot test guesses offline; each guess needs a live exchange with the AP |
| **Forward secrecy** | Capturing traffic today and learning the password later does not decrypt it |
| **Protected management frames (PMF, 802.11w)** | Required: forged "disconnect" frames (deauthentication attacks) stop working |
| **Enhanced Open (OWE)** | Encrypts traffic on open networks (like coffee shops) without a password, so passive eavesdropping no longer works; it does not prove who the AP is |
| **192-bit mode for Enterprise** | A stronger suite (AES-256-GCM with SHA-384) for high-security networks |

WPA3 was not flawless: the **Dragonblood** research (April 2019) found design and implementation weaknesses in early SAE deployments, and vendors patched them. That is the reason to keep firmware current. In practice, networks often run **transition mode** (WPA2 and WPA3 together) for compatibility; it is only as strong as the weaker option for clients that choose it. I checked these dates and features against the Wikipedia article on Wi-Fi Protected Access; the Wi-Fi Alliance security page is the primary source.

**What to choose in practice.** WPA3-Personal if all clients support it, else WPA2/WPA3 transition with a long random passphrase (20 or more characters), and **WPA2/WPA3-Enterprise** for offices. Disable WEP and TKIP, keep WPS (push-button and PIN setup, which has a PIN-guessing flaw) off, and update firmware. The Mac in the previous topic shows `WPA/WPA2 Personal` for its network, which means the router is still offering the older WPA as well: that is worth turning off.

**802.1X and enterprise authentication.** A shared passphrase does not scale: when an employee leaves, you change it for everyone, and you cannot tell users apart. **IEEE 802.1X** is *port-based network access control*. It has three roles:

- **Supplicant**: the client (laptop or phone).
- **Authenticator**: the AP (or a switch port on a wired network), which blocks all traffic except authentication messages until the client is approved.
- **Authentication server**: a **RADIUS** server (RFC 2865) that checks credentials, often against a directory such as Active Directory.

The supplicant and server speak **EAP** (Extensible Authentication Protocol, RFC 3748), with the authenticator relaying. Common EAP methods:

| Method | Proves identity with | Notes |
|---|---|---|
| **EAP-TLS** | Client and server certificates | Strongest; no passwords to phish; needs a certificate for every device (device management can push them) |
| **PEAP / EAP-TTLS** | Server certificate, then a username and password inside a TLS tunnel | Common; security depends on clients *validating* the server certificate |

A successful login gives each user a unique session key, so users cannot read each other's traffic even though they share an SSID. The server can also put the user in a VLAN based on their group. The classic enterprise failure is a client that does not verify the RADIUS server's certificate, so an attacker's **evil twin** AP (same SSID) collects usernames and password hashes. Configure clients to trust only your CA and server name, or better, use EAP-TLS.

**Other defences.** Separate guest and staff networks on different VLANs; use client isolation on guest SSIDs; monitor for rogue APs (a wireless intrusion detection system does this); and keep TLS or a VPN on top, because Wi-Fi encryption ends at the AP.

> **Pitfall:** Hiding the SSID and filtering MAC addresses are not security. The SSID appears in other frames anyway and MAC addresses are visible and copyable. Use strong encryption and authentication instead.

> **Tip:** Test only your own network. Tools that record handshakes or send deauthentication frames are legitimate for auditing your own equipment and illegal against networks you do not own or have written permission to test.

::: deeper
**Why WEP fell, in detail.** RC4 combines the key with the 24-bit IV to make the keystream. IV reuse means two packets use the same keystream, and XORing them cancels it. Certain IV patterns also leak key bytes (the FMS attack, 2001). Later attacks needed only tens of thousands of packets. The lesson: never reuse a keystream, and never let a small counter be the only per-message randomness.

**The 4-way handshake.** Both sides derive a **PMK** (pairwise master key) from the passphrase (PBKDF2 with the SSID as salt and 4096 iterations in WPA2-PSK) or from the 802.1X exchange, exchange nonces, and derive a fresh **PTK** (pairwise transient key) for the session. The handshake proves each side knows the PMK without sending it. Because the SSID is the salt, precomputed tables exist for common SSIDs; use a unique SSID and a long passphrase.

**SAE in one paragraph.** Each side turns the password into a point on an elliptic curve and both run a Diffie-Hellman-style exchange that commits to it. If a guess is wrong, the exchange fails without leaking anything useful for offline testing, and the session key is derived from fresh random values, which gives forward secrecy.

> **Interview:** "What is the difference between WPA2-Personal and WPA2-Enterprise?" Personal uses one shared passphrase for all users; session keys derive from it, so a leaked passphrase affects everyone and an offline attack is possible against a captured handshake. Enterprise uses 802.1X with a RADIUS server: each user or device authenticates individually (ideally with certificates) and gets unique keys, and access can be revoked per user.

> **Interview:** "What does WPA3 improve?" SAE removes offline dictionary attacks on the handshake and gives forward secrecy, protected management frames are mandatory, Enhanced Open encrypts open networks, and a 192-bit mode exists for enterprises. Transition modes and implementation flaws (Dragonblood) mean patching still matters.
:::

::: check
?? Why is WEP considered broken?
It used RC4 with a 24-bit IV sent in clear. IVs repeat quickly, and structural weaknesses let an attacker recover the key from captured packets.

?? What attack does SAE in WPA3 prevent that WPA2-PSK allows?
Offline passphrase guessing from a captured handshake. With SAE, every guess needs an interactive exchange with the AP, and past traffic stays safe even if the password leaks later (forward secrecy).

?? In 802.1X, what are the supplicant, authenticator and authentication server?
The supplicant is the client device; the authenticator is the AP or switch port that blocks traffic until approved; the authentication server (RADIUS) checks credentials and tells the authenticator to allow or deny.
:::

::: resources
- Video: [Next-Gen Wi-Fi Security, WPA3 Explained (Techquickie)](https://www.youtube.com/watch?v=aPoe4WtX2mU) · a short overview of what changed
- Video: [How 802.1X works (CBT Nuggets)](https://www.youtube.com/watch?v=SdC3ppnanAE) · supplicant, authenticator and RADIUS
- Video: [802.1X/EAP-TLS, a deep dive (Gjermund's WiFi Channel)](https://www.youtube.com/watch?v=4zkedEkwPBM) · packet-level view of certificate authentication
- Article: [KRACK Attacks: Breaking WPA2](https://www.krackattacks.com/) · the original research page with the paper and FAQ
- Article: [Wi-Fi Protected Access (Wikipedia)](https://en.wikipedia.org/wiki/Wi-Fi_Protected_Access) · the history of WEP, WPA, WPA2 and WPA3 in one place
- Spec: [RFC 3748: Extensible Authentication Protocol (EAP)](https://www.rfc-editor.org/rfc/rfc3748) · the framework behind 802.1X methods
- Docs: [NIST SP 800-153: Guidelines for Securing Wireless Local Area Networks](https://csrc.nist.gov/pubs/sp/800/153/final) · government advice for WLAN design and hardening
:::

### Data-centre networking: leaf-spine, ECMP and top-of-rack switches

::: plain
The old data-centre network was like a city with one giant highway that every street fed into: fine when most traffic went in and out of town, terrible when most went between neighbourhoods. A **leaf-spine** network is a grid with a regular pattern: every neighbourhood (leaf) has a direct road to every one of several big junctions (spines). Any two neighbourhoods are exactly two hops apart, and traffic can use all the junctions at once. Add capacity by adding more of the same pieces.
:::

**Why the three-tier model stopped fitting.** Enterprise networks were built in three tiers: **access** switches (one per rack), **aggregation** (distribution) switches and a **core**. Traffic mostly went "north-south" (users to servers). That design relied on spanning tree, which blocks redundant links, so upper links were often half idle and the path between two servers depended on where they sat. Modern data engineering (Spark shuffles, Kafka replication, distributed storage, microservices) produces mostly **east-west** traffic, server to server. A shuffle between two Spark executors in different racks should not have to climb through an oversubscribed core.

**Leaf-spine (Clos) fabric.** Two layers:

- **Leaf** switches connect servers. Each rack usually has one (or two, for redundancy) **top-of-rack (ToR)** switches: short, cheap cables from server to switch, and one set of uplinks to the spines.
- **Spine** switches connect only to leaves, never to each other or to servers. Every leaf connects to every spine.

[[fig:link_leafspine]]

The shape is a folded **Clos network**, named after Charles Clos, who analysed multi-stage switching for telephone exchanges in the 1950s. Properties that matter:

- Every leaf-to-leaf path has the same length: leaf, spine, leaf. Latency is predictable.
- With *n* spines there are *n* equal-cost paths between any two leaves.
- You scale **bandwidth** by adding spines and **ports** by adding leaves. A failed spine removes only 1/*n* of the capacity.
- It uses no spanning tree: links are **routed** (layer 3) and every link is in use.

**Oversubscription.** A leaf has downlinks to servers and uplinks to spines. The **oversubscription ratio** is the downlink capacity divided by the uplink capacity. With 48 ports at 25 Gbit/s down (1,200 Gbit/s) and 6 uplinks at 100 Gbit/s (600 Gbit/s), the ratio is 2:1: if every server sent at line rate to other racks, each would get half. Many fabrics accept 2:1 or 3:1 for general workloads and aim for 1:1 (non-blocking) for storage or machine-learning clusters.

**ECMP: using all the paths.** **Equal-cost multipath** routing lets a router keep several next hops for one destination and spread traffic over them. The router picks the next hop by hashing packet fields, so that all packets of one flow stay on one path (keeping them in order, which TCP likes) while different flows spread out. Here is a Linux router with two equal next hops, run in a throwaway container. With the default hash policy (layer 3 only: source and destination IP), two different TCP flows to the same server use the same path; with policy 1 (layer 4 included: ports too) the flows spread:

```bash
ip route add 10.9.0.0/24 nexthop via 10.1.1.2 dev l1 nexthop via 10.1.2.2 dev l2
ip route show 10.9.0.0/24
sysctl net.ipv4.fib_multipath_hash_policy
for sp in 40001 40005; do ip route get 10.9.0.7 ipproto tcp sport $sp dport 443 | head -1; done
sysctl -w net.ipv4.fib_multipath_hash_policy=1
for sp in 40001 40002 40003 40004 40005 40006; do
  echo -n "sport $sp: "; ip route get 10.9.0.7 ipproto tcp sport $sp dport 443 | head -1
done
```

```text
10.9.0.0/24 
	nexthop via 10.1.1.2 dev l1 weight 1 
	nexthop via 10.1.2.2 dev l2 weight 1 
net.ipv4.fib_multipath_hash_policy = 0
10.9.0.7 via 10.1.2.2 dev l2 src 10.1.2.1 uid 0 
10.9.0.7 via 10.1.2.2 dev l2 src 10.1.2.1 uid 0 
net.ipv4.fib_multipath_hash_policy = 1
sport 40001: 10.9.0.7 via 10.1.1.2 dev l1 src 10.1.1.1 uid 0 
sport 40002: 10.9.0.7 via 10.1.1.2 dev l1 src 10.1.1.1 uid 0 
sport 40003: 10.9.0.7 via 10.1.1.2 dev l1 src 10.1.1.1 uid 0 
sport 40004: 10.9.0.7 via 10.1.1.2 dev l1 src 10.1.1.1 uid 0 
sport 40005: 10.9.0.7 via 10.1.2.2 dev l2 src 10.1.2.1 uid 0 
sport 40006: 10.9.0.7 via 10.1.2.2 dev l2 src 10.1.2.1 uid 0 
```

(The `l1` and `l2` interfaces were set up with addresses beforehand; only the routing lines are shown.) Read it: with hash policy 0 both flows (source ports 40001 and 40005) take `l2`. With policy 1, the same destination is reached over `l1` for ports 40001 to 40004 and over `l2` for 40005 and 40006. A given flow always maps to the same path. This is also the limit: one big flow (a single long TCP transfer) can never use more than one path's bandwidth, and unlucky hashing can put two large flows on one link while others sit idle.

**Routing in the fabric.** Each leaf-to-spine link is a routed point-to-point link. A common choice is **BGP** (RFC 7938 describes its use in large data centres), because it is simple, scales and supports policy; others use OSPF or IS-IS. Because the fabric is routed, a VLAN normally ends at the leaf: the ToR is the default gateway for its rack (a "routed access" design).

**Overlays: VXLAN.** If virtual machines or containers need to keep the same IP address and appear on one layer-2 network across racks, the fabric carries an **overlay**: **VXLAN** wraps the original Ethernet frame in a UDP packet between leaf switches or hypervisors, with a 24-bit network identifier instead of the 12-bit VLAN ID. The layer-3 fabric underneath only sees normal IP/UDP packets and can use ECMP as usual; the UDP source port is derived from a hash of the inner flow to give ECMP something to spread on. **EVPN** (BGP-based) distributes the MAC and IP information for the overlay.

**What this means for you.** Cloud virtual networks such as Google Cloud VPC run on fabrics like this (Google has published papers on its data-centre network, named Jupiter), even though you never see a switch. When a provider says flows are hashed across paths, or that a VM has a per-flow throughput cap, it is this design showing through. A Spark job that opens many parallel TCP connections uses ECMP well; a single-stream copy does not.

> **Pitfall:** "Our network is 100 Gbit/s, so my single transfer should reach 100 Gbit/s." A single flow is pinned to one path and one NIC queue, and faces oversubscription. Use parallel connections or a tool designed for it.

> **Tip:** For a fabric you can reason about, keep it symmetric: the same number of uplinks on every leaf, the same speed on every spine link, and one failure domain per rack (or a ToR pair with each server connected to both).

::: deeper
**Three-tier numbers.** Spanning tree blocks redundant uplinks, so an access switch with two uplinks uses one. Leaf-spine with ECMP uses all of them, which is why large operators moved from big chassis switches to many small identical ones (Meta's engineering blog describes such a fabric, linked below).

**Multi-chassis LAG at the ToR.** Servers often attach to two ToR switches with a LAG via MLAG or vPC, so a switch can fail or be upgraded without downtime. Large cloud fabrics often connect the server to one ToR and push redundancy to the application or orchestrator.

**Fat-tree variant.** The *fat-tree* (Al-Fares et al., 2008) is a three-layer Clos built from identical *k*-port switches: *k* pods, each with *k*/2 edge and *k*/2 aggregation switches, supporting *k*³/4 servers at full bisection bandwidth. It is the reference design in research papers.

**Lossless Ethernet for storage and AI.** RDMA over Ethernet (RoCE) wants a network that does not drop frames, configured with priority flow control and explicit congestion notification. It is a specialised job, and a badly tuned lossless network can stall.

**Speeds change each generation.** Ports of 100, 400 and 800 Gbit/s exist in new fabrics; verify numbers against the vendor data sheets before quoting them.

> **Interview:** "Why did data centres move from three-tier to leaf-spine?" Traffic became mostly east-west, and the three-tier design depended on spanning tree, which blocks redundant links, and on oversubscribed aggregation and core layers. Leaf-spine gives equal, predictable paths, uses all links with ECMP, scales by adding switches, and routes at layer 3 so there are no layer-2 loops.

> **Interview:** "What is ECMP and what is its weakness?" Equal-cost multipath spreads traffic across several equal routes by hashing flow fields so that each flow stays on one path. The weakness is that one large flow cannot use more than one path, and hash collisions can overload a link while others are idle.
:::

::: check
?? In a leaf-spine fabric with 4 spines, how many paths exist between two leaves, and how many hops?
Four equal-cost paths (one through each spine), each two hops long: leaf, spine, leaf.

?? A leaf has 32 server ports at 10 Gbit/s and 4 uplinks at 40 Gbit/s. What is the oversubscription?
Downlink capacity is 320 Gbit/s and uplink capacity is 160 Gbit/s, so the ratio is 2:1.

?? Why does ECMP hash on the flow, not on individual packets?
Sending packets of one connection over different paths would reorder them, which hurts TCP. Hashing keeps all packets of a flow on one path while spreading different flows.
:::

::: resources
- Video: [What is Spine-Leaf Architecture? (PM Networking)](https://www.youtube.com/watch?v=-4zEmkI7CMY) · the topology and why it replaced three-tier
- Video: [Data Center Network Topologies: Spine-Leaf, Three-Tier, Fat-Tree and Dragonfly (GuiNet)](https://www.youtube.com/watch?v=futhzKmz-1A) · compares the common designs
- Spec: [RFC 7938: Use of BGP for Routing in Large-Scale Data Centers](https://www.rfc-editor.org/rfc/rfc7938) · how large operators route a Clos fabric
- Article: [Introducing data center fabric (Engineering at Meta)](https://engineering.fb.com/2014/11/14/production-engineering/introducing-data-center-fabric-the-next-generation-facebook-data-center-network/) · a real design explained by its builders
- Article: [Jupiter Rising: a decade of Clos topologies in Google's data-centre network](https://research.google/pubs/jupiter-rising-a-decade-of-clos-topologies-and-centralized-control-in-googles-datacenter-network/) · Google's paper, for depth
- Docs: [ip-route(8) manual page, multipath routes](https://man7.org/linux/man-pages/man8/ip-route.8.html) · the `nexthop` syntax used above
:::

### Link-layer troubleshooting: duplex mismatches, errors and MTU problems

::: plain
When a network feels slow, the fault is often at the bottom, in the plumbing. A kinked hose does not stop the water entirely; it just makes the flow weak and uneven, which is confusing because the tap still works. Link problems behave the same way: the connection is "up", small things work, and large transfers crawl. The skill is to read the meters (the counters) on each end of the pipe before you look anywhere else.
:::

**Work bottom-up.** The quickest way to locate a fault is to check the layers in order, and stop at the first failure:

1. **Physical**: is the link up, and at which speed and duplex? Is the cable, transceiver or port bad?
2. **Link**: are there errors? Is the right VLAN configured? Is the MAC learned? Is there a loop?
3. **Network**: does ARP resolve? Is there an IP and a route?
4. Only then look at transport, TLS and the application.

**Step 1: the link itself.** On Linux, `ethtool eth0` shows `Speed`, `Duplex`, `Auto-negotiation` and `Link detected`. `ip -br link` gives a one-line summary for every interface. On the Colima VM that runs Docker on this Mac, `ethtool eth0` reports `Speed: Unknown!`, `Duplex: Unknown! (255)` and `Port: Other`: a virtual NIC has no physical negotiation, so it reports nothing. That is normal on virtual machines and many cloud instances, but on a physical server, `Unknown` or a speed lower than you paid for is a fault. On macOS, use `ifconfig en0` (the `media:` line) for the link state, and `networksetup -listallhardwareports` to map port names to devices.

**Step 2: counters.** Every interface counts frames and errors, and the counters tell you what kind of fault it is. On Linux:

```bash
ip -s link show x1
```

```text
7: x1@x2: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc noqueue state UP mode DEFAULT group default qlen 1000
    link/ether ba:4e:be:d2:c5:31 brd ff:ff:ff:ff:ff:ff
    RX:  bytes packets errors dropped  missed   mcast           
             0       0      0       0       0       0 
    TX:  bytes packets errors dropped carrier collsns           
             0       0      0       0       0       0 
```

(This is a brand-new virtual pair, so everything is zero; the columns are what matter.) `ethtool -S eth0` prints the driver's detailed counters, with names that vary by NIC; on a physical NIC look for names such as `rx_crc_errors`, `rx_length_errors` and `tx_carrier_errors` (I could not run those on a physical NIC here). On macOS, `netstat -I en0 -b` prints `Ierrs` and `Oerrs`:

```text
Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
en0        1500  <Link#11>   92:aa:bb:cc:dd:01   406319     0  404261925   144107     0   45301162     0
```

Here both error columns are zero, which is what you want. What the counters mean:

| Counter | Usual cause |
|---|---|
| **CRC / FCS errors** (input) | Bad cable, dirty fibre, failing transceiver, interference, duplex mismatch |
| **Runts** (frames under 64 bytes), **giants** (over the MTU) | Collisions, a faulty NIC, or an MTU mismatch |
| **Late collisions**, **collisions** | Duplex mismatch (half duplex on one side) or a cable that is too long |
| **Drops** (input/output) | Congestion: a queue overflowed. Not a fault in the cable |
| **Carrier errors, link flaps** | Loose connector, bad port, failing transceiver |

Note when counters were last cleared and compare before and after a test: a big number from last year tells you nothing. On a switch, the same data is in `show interfaces` (Cisco-style) with input errors, CRC and collisions per port.

**Duplex mismatch.** If one side is set to full duplex with auto-negotiation off and the other side auto-negotiates, the auto side cannot hear the other's advertisement and falls back to **half duplex**. The full-duplex side then sends whenever it likes, and the half-duplex side sees "collisions" and backs off. Symptoms: the link is up and ping works, but throughput is poor (often worse under load), with **late collisions** and **runts** on the half-duplex side and **CRC errors** on the full-duplex side. The cure is to auto-negotiate on both ends (required anyway for gigabit copper) or to hard-code both ends identically.

**MTU problems.** If a path has a link with a smaller MTU than the sender assumes, large packets need fragmenting or are dropped. The classic symptom: small requests (DNS, `ping`) work, while large transfers stall. Typical causes: VPN or tunnel overhead (VXLAN, GRE, WireGuard reduce the usable MTU), jumbo frames enabled on some devices only, and firewalls that drop the ICMP "fragmentation needed" messages that path MTU discovery depends on. Test with a ping that forbids fragmentation and find the largest size that passes:

```bash
ping -c1 -D -s 1472 192.168.1.1     # macOS: -D sets "do not fragment"
ping -c1 -D -s 1473 192.168.1.1
```

```text
1 packets transmitted, 1 packets received, 0.0% packet loss
ping: sendto: Message too long
```

(Excerpt: the first command's statistics line, then the error from the second.) On this Mac, 1472 bytes of data (plus 28 bytes of headers makes 1500) reach the router, and 1473 fails at once because it exceeds the local interface MTU. On Linux the flag is `ping -M do -s 1472 host`; the small Linux image used here has no `ping`, so I did not run that form. What I did run in the container is setting the MTU on a virtual link, which works up to the device limit and is refused beyond it:

```bash
ip link set dev x1 mtu 9000; ip -br link show x1
ip link set dev x1 mtu 70000
```

```text
x1@x2            UP             ba:4e:be:d2:c5:31 <BROADCAST,MULTICAST,UP,LOWER_UP> 
Error: mtu greater than device maximum.
```

**Other link-layer suspects.** If one host cannot reach its neighbours, check its VLAN and ARP entry (`FAILED` or `INCOMPLETE`). If the whole network slows and switch lights blink constantly, suspect a loop or broadcast storm (see spanning tree). If a host works for a while and then loses connectivity, look for an IP conflict (a duplicate address makes ARP answers alternate between two MACs; switch logs and ARP watchers show it). If a Wi-Fi client is slow, check SNR and channel utilisation (previous topics). If a port keeps going up and down (flapping), replace the cable and the transceiver first.

> **Pitfall:** Quoting error counts without saying when they were cleared. "200 CRC errors" is alarming after a day and meaningless after a year.

> **Tip:** Change one thing at a time and compare. A known-good cable and a known-good port are the cheapest diagnostics you have: swap each in turn and see whether the fault follows the cable, the port or the device.

::: deeper
**Path MTU discovery.** IPv4 hosts set the "don't fragment" bit; a router that cannot forward the packet drops it and returns an ICMP "fragmentation needed" message with the next hop's MTU (RFC 1191). IPv6 routers never fragment and signal with ICMPv6 "packet too big". Blocking ICMP at a firewall creates "PMTU black holes", the most famous cause of "it works until the file is big". **MSS clamping** (rewriting the TCP maximum segment size in the handshake) is the usual workaround on tunnels.

**Pause frames and congestion.** Ethernet flow control (802.3x pause frames) and priority flow control tell the sender to stop briefly. They can hide or cause stalls across a network, and in lossless fabrics a pause storm can freeze many links. `ethtool -a eth0` shows the pause settings.

**Offload surprises.** NICs do checksum and segmentation work (TSO, GRO). A packet capture on the sending host may show frames larger than the MTU because the NIC has not yet split them. `ethtool -k eth0` lists the offload settings.

**A method for interviews.** Describe a bottom-up sequence out loud: link state, speed and duplex; counters; VLAN and MAC table; ARP; IP and route; only then the application. It shows structure, and interviewers prefer it to a guess.

> **Interview:** "A user says the network is slow, but ping is fine. What do you check?" Small ping packets prove very little. I check the link speed and duplex at both ends for a mismatch, the interface error counters (CRC, collisions, drops), and the MTU along the path with a do-not-fragment ping at full size. If the link layer is clean, I move up to congestion, DNS and the application.

> **Interview:** "What is a duplex mismatch and how do you recognise it?" One end runs half duplex and the other full duplex, usually because one end was hard-coded and the other auto-negotiated. The link is up but slow under load, with late collisions and runts on the half-duplex side and CRC errors on the full-duplex side. Fix it by setting both ends to auto-negotiate (or identically fixed).
:::

::: check
?? Which counters point to a bad cable, and which to congestion?
CRC/FCS errors, runts and carrier errors suggest a physical problem (cable, connector, transceiver, duplex). Drops point to congestion: a queue overflowed while the link itself was healthy.

?? A large file transfer over a VPN stalls, but small web pages load. What is the likely cause and how do you test it?
An MTU problem: the tunnel reduces the usable MTU and big packets are dropped while ICMP "fragmentation needed" messages are blocked. Test with do-not-fragment pings of decreasing size to find the largest that passes, then lower the MTU or clamp the TCP MSS.

?? Why might `ethtool` on a cloud VM show `Speed: Unknown!`?
A virtual NIC has no physical link to negotiate, so the driver does not report speed or duplex. It is normal for virtual machines.
:::

::: resources
- Video: [Free CCNA, Switch Interfaces (Jeremy's IT Lab)](https://www.youtube.com/watch?v=cCqluocfQe0) · speed, duplex, auto-negotiation and interface status on a switch
- Video: [Ethernet LAN Switching Part 2 (Jeremy's IT Lab)](https://www.youtube.com/watch?v=5q1pqdmdPjo) · reading the MAC table and interface status
- Article: [Duplex mismatch (Wikipedia)](https://en.wikipedia.org/wiki/Duplex_mismatch) · symptoms and causes in one short page
- Blog: [Path MTU discovery in practice (Cloudflare blog)](https://blog.cloudflare.com/path-mtu-discovery-in-practice/) · why large packets vanish and what to do
- Docs: [ethtool(8) manual page](https://man7.org/linux/man-pages/man8/ethtool.8.html) · `-S` counters, `-a` pause, `-k` offloads
- Docs: [ip-link(8) manual page](https://man7.org/linux/man-pages/man8/ip-link.8.html) · `ip -s link`, MTU and interface settings
- Spec: [RFC 1191: Path MTU Discovery](https://www.rfc-editor.org/rfc/rfc1191) · the IPv4 mechanism and its ICMP message
:::

## Wrap-up

### Cheat sheet

| Task | Command or fact |
|---|---|
| Link speed and duplex (Linux) | `ethtool eth0` (`Speed`, `Duplex`, `Link detected`) |
| Interface counters (Linux) | `ip -s link show eth0`, `ethtool -S eth0` |
| Interface counters (macOS) | `netstat -I en0 -b` (`Ierrs`, `Oerrs`) |
| Media and MTU (macOS) | `ifconfig en0`, `networksetup -listvalidMTUrange en0` |
| Switch MAC table (Linux bridge) | `bridge fdb show br br0` |
| Switch MAC table (Cisco-style) | `show mac address-table` |
| Ethernet frame | dst MAC 6, src MAC 6, EtherType 2, payload 46 to 1500, FCS 4 (minimum 64 bytes) |
| Broadcast MAC | `ff:ff:ff:ff:ff:ff` (one broadcast domain per VLAN) |
| VLAN IDs and tag | 1 to 4094; 802.1Q adds 4 bytes (TPID `0x8100`, PCP, DEI, 12-bit VID) |
| VLAN port check (Linux) | `bridge vlan show` |
| VLAN sub-interface (Linux) | `ip link add link eth0 name eth0.10 type vlan id 10` |
| Trunk risk | native VLAN: use an unused VLAN, never put users in it |
| Spanning tree port states (Linux) | `bridge link show` (`forwarding`, `blocking`) |
| STP root election | lowest priority, then lowest MAC; RSTP converges in about a second |
| ARP cache (macOS / Linux) | `arp -an` / `ip neigh` (IPv6: `ndp -an` / `ip -6 neigh`) |
| ARP protection | DHCP snooping plus Dynamic ARP Inspection, TLS on top |
| Non-overlapping 2.4 GHz channels | 1, 6 and 11 |
| Wi-Fi security to use | WPA3 (SAE); WPA2-AES with a long passphrase; Enterprise with EAP-TLS; never WEP or TKIP |
| Leaf-spine | every leaf to every spine; *n* spines give *n* equal paths of 2 hops |
| ECMP tuning (Linux) | `net.ipv4.fib_multipath_hash_policy=1` includes ports in the hash |
| MTU test (macOS) | `ping -D -s 1472 host` (1472 + 28 = 1500) |

### Practice

::: try
**1. Predict the table.** A switch with ports 1 to 4 starts with an empty MAC table. Host A (port 1) sends to B (port 2), then B replies to A, then C (port 3) sends a broadcast, then A sends to C. For each frame write down whether the switch floods or forwards, to which ports, and the table after the last frame. Then check it with the `Switch` model from the switching topic.
:::

?? Answer to 1
Frame 1 (A to B): B unknown, so flood to ports 2, 3, 4; table `A:1`. Frame 2 (B to A): A is known, so forward to port 1 only; table `A:1, B:2`. Frame 3 (C broadcast): flood to ports 1, 2, 4; table adds `C:3`. Frame 4 (A to C): C is known, so forward to port 3 only. Final table: `A:1, B:2, C:3`.

::: try
**2. VLAN lab (typical interview task).** In a privileged Linux container, build a bridge with VLAN filtering and four hosts. Put two in VLAN 10 and two in VLAN 20, give all of them addresses in one /24 and show with `ip neigh` that only same-VLAN pairs resolve. Then explain in two sentences what you would change to let the VLANs talk to each other.
:::

?? A solution to 2

```bash
docker run --rm -i --pull=never --privileged --entrypoint sh IMAGE -s <<'SCRIPT'
ip link add br0 type bridge vlan_filtering 1 && ip link set br0 up
i=0
for h in h1 h2 h3 h4; do
  i=$((i+1))
  ip netns add $h
  ip link add v$h type veth peer name p$h
  ip link set p$h netns $h
  ip link set v$h master br0 up
  ip -n $h link set p$h up
  ip -n $h addr add 10.0.0.$i/24 dev p$h
  bridge vlan del dev v$h vid 1
  if [ $i -le 2 ]; then V=10; else V=20; fi
  bridge vlan add dev v$h vid $V pvid untagged
done
sleep 1
ip netns exec h1 curl -s -m 2 http://10.0.0.2/ ; ip netns exec h1 curl -s -m 2 http://10.0.0.3/
ip netns exec h3 curl -s -m 2 http://10.0.0.4/
sleep 3; ip -n h1 neigh; ip -n h3 neigh
SCRIPT
# Output (MAC addresses differ on every run):
# 10.0.0.2 dev ph1 lladdr 92:0d:d5:3c:7e:f0 REACHABLE
# 10.0.0.3 dev ph1 FAILED
# 10.0.0.4 dev ph3 lladdr 5a:1d:33:03:85:24 REACHABLE
```

Replace `IMAGE` with any Linux image that has `ip`, `bridge` and `curl`. Hosts 1 and 2 (VLAN 10) and hosts 3 and 4 (VLAN 20) resolve each other, and nobody resolves across the VLANs. To let the VLANs talk you need a layer-3 hop: give each VLAN its own subnet and route between them on a router or layer-3 switch (one SVI or router sub-interface per VLAN), which is also where firewall policy between the VLANs belongs.

::: try
**3. Add an 802.1Q tag.** Modify the frame-building Python program so that it adds a VLAN tag for VLAN 20 (priority 0) after the source MAC, and prints the frame length and the tag bytes. What is the smallest legal tagged frame?
:::

?? A solution to 3

```python
import struct, zlib
dst = bytes.fromhex("ffffffffffff"); src = bytes.fromhex("02005e101234")
tag = struct.pack("!HH", 0x8100, (0 << 13) | (0 << 12) | 20)   # TPID, then PCP=0, DEI=0, VID=20
inner = struct.pack("!H", 0x0806) + bytes(46)                   # EtherType and a padded dummy payload
body = dst + src + tag + inner
frame = body + struct.pack("<I", zlib.crc32(body) & 0xffffffff)
print(len(frame), tag.hex(), struct.unpack("!H", tag[2:])[0] & 0x0fff)
# Output:
# 68 81000014 20
```

The tag is `81000014`: TPID `0x8100`, then a 16-bit field holding priority 0, DEI 0 and VID 20 (`0x014`). This program pads the payload to 46 bytes, so the frame is 68 bytes. The 64-byte minimum counts the tag, so on the wire a tagged frame needs only 42 bytes of payload, and the smallest legal tagged frame is still 64 bytes.

::: try
**4. Explain it: the slow copy.** A data centre has a leaf-spine fabric with four spines. A data engineer copies one 2 TB file between racks with a single `scp` stream and sees about 9 Gbit/s at best, while a parallel copy with 16 streams reaches 35 Gbit/s. Give three possible reasons for the single-stream limit and how you would check each.
:::

?? A solution to 4
(1) ECMP pins the single flow to one path, so it cannot use more than that path's share: confirm by running parallel streams, as they did. (2) A single CPU core limit, because `scp` encrypts on one core: check per-core CPU use during the copy. (3) A TCP window or latency limit (the bandwidth-delay product), loss, or an MTU problem: check window sizes, retransmissions and a do-not-fragment ping at full MTU. The interview answer shows a method: link counters first, then the path, then the host and the application.

### What comes next

You now know how frames move inside one network: signals on copper, fibre and radio, Ethernet frames and MAC addresses, switches that learn and flood, VLANs that divide a network, spanning tree that keeps redundant cabling safe, ARP that links IP to MAC, Wi-Fi and its security, leaf-spine data-centre fabrics and how to read link counters. The next section, **The network layer: IP addressing and routing**, takes the next step up: how a packet finds its way across many networks. It builds directly on this one. The "default gateway" that your host resolves with ARP becomes a router, subnets replace the flat broadcast domains you saw here, and the ECMP routes from the data-centre topic become a normal part of routing tables.
