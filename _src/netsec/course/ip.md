This section is the network layer, layer 3 of the stack. It assumes you have read the introduction and the section on the physical and link layer, so you know that a frame moves between two devices on the same local network using MAC addresses, and that a switch forwards frames inside one LAN. What frames cannot do is cross from one network to another. That is the job of the **Internet Protocol** (IP): give every interface an address that says which network it belongs to, and let routers pass packets from network to network until they arrive. If you have ever debugged a Kafka broker that "is up but unreachable", a Spark driver that cannot be reached from executors, or a Cloud SQL instance with the wrong authorised network, you were debugging this layer.

**What you will be able to do afterwards**

- Read any IPv4 or IPv6 address, say whether it is private, loopback, link-local, shared (carrier-grade NAT) or public, and explain why the special ranges exist.
- Split a network into subnets by hand (a /16 into /24s, a /24 into uneven pieces), and work out the network address, broadcast address and usable hosts of any prefix.
- Explain DHCP, SLAAC, NAT and PAT, including what NAT breaks and how applications work around it.
- Read an IPv4 header, follow a packet's TTL and fragmentation, and explain path MTU discovery and why blocking ICMP causes mysterious hangs.
- Read `ip route` and `netstat -rn` output, predict which route wins (longest prefix match), and build a tiny two-network router with containers.
- Explain how RIP, OSPF and BGP differ, how the Internet finds paths, and how a route leak or hijack happens and is prevented.
- Explain multicast, broadcast and anycast, and the basics of QoS (DSCP, queues, token bucket).

**The big picture.** Every host has one or more **IP addresses**. Each address has two parts: a **network part** (which network am I on?) and a **host part** (which machine inside it?). A **prefix length** such as `/24` says where the split is. To send a packet, a host asks one question: "is the destination on my own network?" If yes, it sends the frame straight to that machine. If not, it sends the frame to its **default gateway**, a router, which asks the same question with a bigger table and forwards the packet one **hop** closer. Routers do not know the whole path. Each one only picks the **next hop**, using the most specific matching route (**longest prefix match**). Routes come from people (static routes), from protocols inside one organisation (OSPF), and between organisations (BGP). Everything else in this section is detail around that loop: how addresses are handed out, how they are saved (NAT), what travels in the packet, and how the routing tables get filled in.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Keep a terminal open and try the commands as you read. Every example here ran on a Mac, or in a throwaway Linux container with no internet access needed. Where a tool was not available, the text says so and shows no made-up output.

## Addressing

Before a packet can go anywhere, both ends need addresses, and the network needs a way to tell "same network" from "different network". This group starts with IPv4, the address format that still carries most traffic, then shows how a prefix length splits an address into network and host parts (subnetting). After that come IPv6, which fixes IPv4's shortage of addresses, DHCP, which hands addresses to hosts automatically, and NAT, the trick that let IPv4 survive long past its expected end.

### IPv4 addresses, classes, private ranges and special addresses

::: plain
An IPv4 address is like a postal address with two parts: the street (the network) and the house number (the host). Postal workers do not know every house in the country; they first route the letter to the right street, and only there look for the number. Some addresses are special, like "this house" (loopback) or "everyone on this street" (broadcast). And some streets (private ranges) are reused in every town, so a letter addressed to one of them is never delivered across town borders.
:::

**What an address is.** An IPv4 address is a 32-bit number, written as four **octets** (8-bit groups) in decimal, separated by dots: `192.168.1.5`. That gives 2^32, about 4.3 billion addresses, which sounded like plenty in 1981 and ran out at the top level (IANA handed its last free blocks to the regional registries in 2011). Every address splits into a **network part** and a **host part**. Which bits belong to which is not visible in the number itself; it comes from the **subnet mask** or **prefix length** next to it, covered in the next topic.

**Classes: history you still hear about.** The original scheme fixed the split by the first bits of the address:

| Class | First octet | Default split | Used for |
|---|---|---|---|
| A | 1 to 126 | /8 (16 million hosts) | very large networks |
| B | 128 to 191 | /16 (65,534 hosts) | medium networks |
| C | 192 to 223 | /24 (254 hosts) | small networks |
| D | 224 to 239 | none | multicast |
| E | 240 to 255 | none | reserved |

Classful addressing wasted huge blocks (a company needing 2,000 addresses got a 65,534-address class B). **CIDR** (Classless Inter-Domain Routing, RFC 4632) replaced it in the 1990s: the prefix can be any length, so a network can be `/22` or `/27`. Nobody allocates by class any more, but class words survive in exam questions, in "class C" as slang for a /24, and in old documentation.

**Private ranges (RFC 1918).** Three blocks are reserved for use inside organisations and are never routed on the public Internet:

| Block | Prefix | Addresses | Typical use |
|---|---|---|---|
| `10.0.0.0` to `10.255.255.255` | `10.0.0.0/8` | 16,777,216 | big organisations, cloud VPCs |
| `172.16.0.0` to `172.31.255.255` | `172.16.0.0/12` | 1,048,576 | Docker's default bridge uses `172.17.0.0/16` |
| `192.168.0.0` to `192.168.255.255` | `192.168.0.0/16` | 65,536 | home routers |

Anyone can use them, so two companies can both have a `10.1.2.3`. That is why merging networks, connecting a VPC to an office, or peering two VPCs fails when the ranges overlap. Plan ranges early.

**Special addresses you must recognise.**

| Range | Meaning |
|---|---|
| `127.0.0.0/8` | Loopback. Traffic never leaves the machine. `127.0.0.1` is `localhost`. |
| `0.0.0.0` | "Any" or "unspecified". A server bound to `0.0.0.0` listens on every interface; as a source, a host that has no address yet. |
| `169.254.0.0/16` | Link-local (RFC 3927). A host that asked for an address and got no answer gives itself one here. Seeing `169.254.x.x` means DHCP failed. Cloud metadata services also live at `169.254.169.254`. |
| `100.64.0.0/10` | Shared address space for **carrier-grade NAT** (RFC 6598). Your ISP may put you behind it. |
| `255.255.255.255` | Limited broadcast: every host on the local network. |
| `224.0.0.0/4` | Multicast. `224.0.0.251` is mDNS. |
| `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` | Documentation examples (RFC 5737). Safe to use in tutorials. |

The full list is the IANA special-purpose registry (RFC 6890).

**Checking an address in code.** Python's `ipaddress` module knows these ranges, which is handy when you need to validate a URL's target (for example to stop a service from fetching internal addresses):

```python
import ipaddress as ip
for a in ["10.1.2.3", "172.16.0.1", "172.32.0.1", "100.64.0.7", "169.254.10.20", "127.0.0.1", "8.8.8.8", "224.0.0.251"]:
    x = ip.ip_address(a)
    print(f"{a:14} private={x.is_private!s:5} global={x.is_global!s:5} link_local={x.is_link_local!s:5} multicast={x.is_multicast}")
```

```text
10.1.2.3       private=True  global=False link_local=False multicast=False
172.16.0.1     private=True  global=False link_local=False multicast=False
172.32.0.1     private=False global=True  link_local=False multicast=False
100.64.0.7     private=False global=False link_local=False multicast=False
169.254.10.20  private=True  global=False link_local=True  multicast=False
127.0.0.1      private=True  global=False link_local=False multicast=False
8.8.8.8        private=False global=True  link_local=False multicast=False
224.0.0.251    private=False global=True  link_local=False multicast=True
```

Note `172.32.0.1`: the private block ends at `172.31.255.255`, so it is public. Note also that `100.64.0.7` is neither private nor global, and that multicast prints `global=True`: the flags answer narrow questions, so do not treat `is_global` as "safe to contact".

**Your own machine.** On macOS, `ifconfig en0` shows the address and mask. The output below is from the author's Mac (the `en0` name is the Wi-Fi interface on most laptops):

```bash
ifconfig en0 | grep 'inet '
```

```text
	inet 192.168.1.5 netmask 0xffffff00 broadcast 192.168.1.255
```

`0xffffff00` is `255.255.255.0`, a `/24`; the broadcast address is the last address of the block.

> **Pitfall:** "Private" does not mean "secure". A private address only means the address is not routable on the public Internet. Anything on the same network, or anything that can reach it through a VPN or peering, can still connect.

> **Tip:** When you choose ranges for a new cloud network, avoid `192.168.0.0/24` and `10.0.0.0/24`. Those are the ones every home router and lab already uses, so they clash the first time someone connects from home over a VPN. Pick something like `10.42.0.0/16`.

::: deeper
**Why the Internet still works with few addresses.** Three things stretched IPv4: CIDR (allocating exactly what is needed), private ranges with NAT (many hosts behind one public address, see the NAT topic), and address markets where leftover blocks are bought and sold. Carrier-grade NAT adds a second layer: the ISP gives you `100.64.0.0/10` and translates again at its edge. Two consequences for engineers: you cannot host anything reachable from outside behind CGNAT without a relay, and many users share one public IP, so IP-based rate limits and bans can hit innocent users.

**What a subnet's first and last address mean.** In a normal subnet the all-zeros host part is the **network address** (it names the network) and the all-ones host part is the **directed broadcast** address. Neither is given to a host, so a `/24` has 254 usable addresses, not 256. Cloud providers reserve more: a Google Cloud VPC subnet reserves four addresses in each primary IPv4 range (network, gateway, a spare and broadcast), so a `/24` gives 252 usable addresses. Always check the provider's page before sizing small subnets.

**Loopback is a whole /8.** Everything in `127.0.0.0/8` loops back, not just `127.0.0.1`. You can bind several local services on `127.0.0.2`, `127.0.0.3` and so on, which is a quick way to run multiple copies of the same port on one laptop.

> **Interview:** "What is `169.254.x.x` and why would a machine have it?" It is the IPv4 link-local range. An operating system assigns itself an address from it when it is configured for DHCP but no DHCP server answered. The machine can talk to other link-local hosts on the same LAN but is not reachable beyond it. In practice it points to a DHCP problem (server down, wrong VLAN, relay missing).

> **Interview:** "Why are there private addresses, and how do private hosts reach the Internet?" Public IPv4 addresses are scarce, so RFC 1918 reserves three ranges that organisations reuse internally. Those addresses are not routed on the Internet. A NAT device at the edge rewrites the source address of outgoing packets to its own public address and keeps a table to translate replies back.
:::

::: check
?? Which of these are private addresses: `172.15.4.1`, `172.20.4.1`, `192.169.0.1`, `10.200.1.1`?
`172.20.4.1` and `10.200.1.1` only. The 172 private block is `172.16.0.0/12`, which covers `172.16.x.x` to `172.31.x.x`, so `172.15.4.1` is public. `192.169.0.1` is outside `192.168.0.0/16`, so it is public too.

?? What is the difference between `127.0.0.1` and `0.0.0.0` for a server?
Binding to `127.0.0.1` accepts connections only from the same machine. Binding to `0.0.0.0` listens on every interface, so other machines can connect (if no firewall blocks them). Accidentally binding a database to `0.0.0.0` is a classic exposure mistake.

?? Your laptop suddenly shows `169.254.37.8`. What happened?
It asked for an address by DHCP and got no reply, so it gave itself a link-local address. Check the Wi-Fi or cable, the VLAN, and whether the DHCP server or relay is reachable.
:::

::: resources
- Docs: [RFC 1918: Address allocation for private internets](https://www.rfc-editor.org/rfc/rfc1918) · the three private blocks and the rules for using them
- Spec: [RFC 6890: Special-purpose IP address registries](https://www.rfc-editor.org/rfc/rfc6890) · every reserved range in one list
- Spec: [RFC 6598: IANA-reserved IPv4 prefix for shared address space](https://www.rfc-editor.org/rfc/rfc6598) · where `100.64.0.0/10` comes from
- Video: [Network Devices - Hosts, IP Addresses, Networks (Practical Networking)](https://www.youtube.com/watch?v=bj-Yfakjllc) · a calm first lesson on addresses and networks
- Video: [The Internet Protocol (Ben Eater)](https://www.youtube.com/watch?v=rPoalUa4m8E) · what an IP packet looks like and why addresses are hierarchical
- Article: [What is an IP address? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/dns/glossary/what-is-my-ip-address/) · short explainer with public and private addresses
- Docs: [Google Cloud VPC subnets](https://cloud.google.com/vpc/docs/subnets) · valid ranges, reserved addresses and expansion rules in a real cloud
:::

### Subnetting and CIDR: masks, prefix lengths and worked examples

::: plain
Imagine a big office building. You give each department its own floor, so that mail for "floor 3" goes to one mailroom instead of being searched for in the whole building. Subnetting does the same with a block of addresses: you cut it into smaller blocks, one per team, site or security zone, and routers only need to know "this block is that way". The prefix length (`/24`) is just the number of bits that name the floor; the rest of the bits name the desk.
:::

**Prefix length and mask.** A `/24` means "the first 24 bits are the network part". The equivalent **subnet mask** has 24 ones followed by 8 zeros: `255.255.255.0`. The two notations are the same thing:

| Prefix | Mask | Host bits | Addresses | Usable hosts |
|---|---|---|---|---|
| /8 | 255.0.0.0 | 24 | 16,777,216 | 16,777,214 |
| /16 | 255.255.0.0 | 16 | 65,536 | 65,534 |
| /24 | 255.255.255.0 | 8 | 256 | 254 |
| /25 | 255.255.255.128 | 7 | 128 | 126 |
| /26 | 255.255.255.192 | 6 | 64 | 62 |
| /27 | 255.255.255.224 | 5 | 32 | 30 |
| /28 | 255.255.255.240 | 4 | 16 | 14 |
| /30 | 255.255.255.252 | 2 | 4 | 2 |
| /31 | 255.255.255.254 | 1 | 2 | 2 (point-to-point, RFC 3021) |
| /32 | 255.255.255.255 | 0 | 1 | a single host |

The formula is short: addresses = 2^(32 - prefix), usable hosts = that minus 2 (network and broadcast), except on /31 and /32.

**The three questions.** For any `address/prefix`, you can answer: which network am I in, what is its broadcast address, and what is the usable range. The quick method uses the "interesting octet" (the octet where the mask is neither 255 nor 0). The **block size** is 256 minus the mask value in that octet.

Example: `192.168.10.77/26`. The mask is `255.255.255.192`, the interesting octet is the fourth, and the block size is 256 - 192 = 64. The blocks start at 0, 64, 128, 192. The address 77 lies in the block that starts at 64. So:

- network address: `192.168.10.64`
- broadcast: `192.168.10.127` (the next block start, 128, minus 1)
- usable hosts: `192.168.10.65` to `192.168.10.126`, which is 62 hosts

Python agrees:

```python
import ipaddress as ip
h = ip.ip_network("192.168.10.77/26", strict=False)
print(h, h.broadcast_address, h.num_addresses - 2, next(h.hosts()), list(h.hosts())[-1])
```

```text
192.168.10.64/26 192.168.10.127 62 192.168.10.65 192.168.10.126
```

**Same network or not?** A host uses the mask to decide. It does a bitwise AND of its own address and the destination with the mask; if the results match, the destination is on the same network and the frame goes direct. Otherwise the packet goes to the gateway. A wrong mask on one host is a classic cause of "it can reach some machines but not others".

**Carving a /16 into subnets.** Suppose a project has `10.20.0.0/16`. Borrowing 8 bits from the host part gives 256 subnets of /24, each with 254 hosts:

```python
import ipaddress as ip
n = ip.ip_network("10.20.0.0/16")
subs = list(n.subnets(new_prefix=24))
print(len(subs), subs[0], subs[1], subs[-1])
```

```text
256 10.20.0.0/24 10.20.1.0/24 10.20.255.0/24
```

The rule: each extra prefix bit halves the block and doubles the number of subnets. A /16 holds 2 /17s, 4 /18s, 8 /19s and so on.

**Uneven subnets (VLSM).** Real sites need different sizes. **Variable-length subnet masks** (VLSM) means using a different prefix for each subnet. Method: sort the needs from largest to smallest, give each the smallest block that fits (hosts + 2 must be at most the block size), and place the blocks one after another so they do not overlap. For `10.20.0.0/24` with 100 user hosts, 50 servers, 20 management devices and one point-to-point link:

```text
users     needs 100 -> 10.20.0.0/25 (126 usable)
servers   needs  50 -> 10.20.0.128/26 (62 usable)
mgmt      needs  20 -> 10.20.0.192/27 (30 usable)
p2p-link  needs   2 -> 10.20.0.224/30 (2 usable)
```

(That output came from a ten-line Python loop using `ipaddress`.) Placing the largest first keeps every block aligned on its own size boundary; placing small ones first can make big ones impossible to align.

[[fig:ip_subnet]]

**Summarisation.** The reverse of subnetting is **supernetting** or route aggregation: two adjacent blocks of the same size and correct alignment merge into one shorter prefix. `10.0.0.0/24` and `10.0.1.0/24` become `10.0.0.0/23`. Aggregation keeps routing tables small, which matters most at Internet scale. Python does it with `ipaddress.collapse_addresses`.

> **Pitfall:** A block must start on a boundary that is a multiple of its size. `10.0.1.0/23` is not a valid network: a /23 spans two /24s, and must start at an even third octet (`10.0.0.0/23` or `10.0.2.0/23`). Python with `strict=True` (the default) raises an error for it.

> **Tip:** Leave room. Give each environment or team a generous block (a /20 or /16) even if you only use a fraction. Renumbering a live network later is painful, and you cannot resize a subnet in some clouds without recreating resources.

::: deeper
**Binary view.** `192.168.10.77` is `11000000.10101000.00001010.01001101`. A /26 mask is 26 ones, so the last 6 bits are host bits: `01001101` has host part `001101` = 13 within the block that starts at `01000000` = 64. Network address = all host bits zeroed; broadcast = all host bits one. The interesting-octet method is just this arithmetic done in decimal.

**Wildcard masks.** Cisco ACLs and OSPF commands use the inverse of the mask (`0.0.0.255` for a /24), called a wildcard mask. It is the same information, flipped.

**Non-contiguous masks** (ones and zeros mixed) were once legal but are not valid in CIDR and are not supported by modern routing. You will not meet them.

**Cloud subnets.** In a Google Cloud VPC, a subnet is regional and its range can be expanded (made shorter-prefix) but not shrunk, and it cannot overlap any other subnet in the same VPC or in a peered VPC. Secondary ranges serve GKE pods and services. Sizing is the same arithmetic as above, minus the reserved addresses.

> **Interview:** "How many hosts in a /27, and what is the network of `172.16.5.200/27`?" A /27 has 32 addresses, so 30 usable. The block size is 32 in the fourth octet, blocks start at 0, 32, ..., 192, 224; 200 falls in the block starting at 192. Network `172.16.5.192`, broadcast `172.16.5.223`, hosts `.193` to `.222`.

> **Interview:** "Split `192.168.1.0/24` into four equal subnets." Four subnets need 2 extra bits, so /26: `192.168.1.0/26`, `.64/26`, `.128/26` and `.192/26`, each with 62 usable hosts.
:::

::: check
?? What are the network address, broadcast address and usable range of `10.4.9.130/25`?
A /25 has blocks of 128 in the fourth octet: 0 to 127 and 128 to 255. `.130` is in the second block. Network `10.4.9.128`, broadcast `10.4.9.255`, usable `10.4.9.129` to `10.4.9.254` (126 hosts).

?? Why is `10.0.1.0/23` not a valid network?
A /23 covers two /24 blocks and must start at an even value of the third octet. `10.0.1.0` is odd, so the host bits are not all zero. The valid /23 containing it is `10.0.0.0/23`.

?? A host with address `192.168.1.10/24` cannot reach `192.168.2.20`, although both are in the same office. What does the host do with the packet, and what should you check?
The AND with the /24 mask shows `192.168.2.20` is on a different network, so the host sends the frame to its default gateway. Check that a gateway is configured, that it is reachable, and that it has a route to `192.168.2.0/24` (and a way back).
:::

::: resources
- Video: [What is Subnetting? - Subnetting Mastery, Part 1 (Practical Networking)](https://www.youtube.com/watch?v=BWZ-MHIhqjM) · the best free subnetting series; watch parts 1 to 3
- Video: [How to solve ANY subnetting problem in 60 seconds (Practical Networking)](https://www.youtube.com/watch?v=5-wlfAdcmFQ) · the block-size method used above
- Spec: [RFC 4632: Classless Inter-domain Routing (CIDR)](https://www.rfc-editor.org/rfc/rfc4632) · the address assignment and aggregation plan
- Docs: [Python `ipaddress` module](https://docs.python.org/3/library/ipaddress.html) · check your hand calculations in code
- Article: [Subnets and CIDR (Cloudflare Learning Center)](https://www.cloudflare.com/learning/network-layer/what-is-a-subnet/) · plain-English summary
- Lab: [Subnet calculator (jodies.de)](https://jodies.de/ipcalc) · type any address and prefix to check your answer
- Docs: [Google Cloud: VPC subnets](https://cloud.google.com/vpc/docs/subnets) · regional subnets, expansion, reserved addresses
:::

### IPv6: addresses, autoconfiguration and coexistence with IPv4

::: plain
IPv4 is a town that ran out of house numbers, so people share one house number between many families and keep a register to sort the post. IPv6 is a new country with so many numbers that every grain of sand can have one, so sharing is no longer needed. The catch is that the new country uses a different numbering system, and for years the two have to run side by side, with translators at the border.
:::

**The address.** An IPv6 address is 128 bits, written as eight groups of four hexadecimal digits separated by colons. Two rules shorten it: drop leading zeros in a group, and replace one run of all-zero groups with `::` (once per address). So `2001:0db8:0000:0000:0000:ff00:0042:8329` becomes `2001:db8::ff00:42:8329`. Python confirms: its `compressed` form printed exactly that. A prefix works as in IPv4: `2001:db8:1:1::/64`.

The usual plan: the **last 64 bits** are the **interface identifier** (which host), and the **first 64 bits** are the **network prefix** (provider, site, subnet). A normal LAN is always a `/64`; a site typically receives a `/48` or `/56` from its provider, giving 65,536 or 256 subnets. You no longer count hosts, because a `/64` holds 2^64 addresses.

| Range | Meaning |
|---|---|
| `::1/128` | Loopback (like `127.0.0.1`) |
| `::/128` | Unspecified |
| `fe80::/10` | **Link-local**: valid only on one link, always present, used by neighbour discovery and routing protocols |
| `fc00::/7` (in practice `fd00::/8`) | **Unique local addresses** (ULA, RFC 4193): private, like RFC 1918 but with random 40-bit site IDs so ranges rarely clash |
| `2000::/3` | **Global unicast**: the public Internet (today's addresses start with `2`) |
| `ff00::/8` | Multicast (`ff02::1` is all nodes on the link) |
| `2001:db8::/32` | Documentation (RFC 3849) |
| `::ffff:0:0/96` | IPv4-mapped addresses, used inside sockets |

**There is no broadcast and no ARP.** IPv6 replaces broadcast with multicast, and ARP with **Neighbour Discovery** (NDP, RFC 4861), which runs over ICMPv6. A host that needs the MAC address for `fe80::1` sends a Neighbour Solicitation to a **solicited-node multicast** address built from the last 24 bits of the target, so only a few hosts even look at the packet. On a Mac, `netstat -gn` lists them as `33:33:ff:...` link-layer groups.

**Autoconfiguration (SLAAC).** A host can build its own global address with no server. **Stateless address autoconfiguration** (SLAAC, RFC 4862) works like this:

1. The host creates a link-local address (`fe80::...`) and checks nobody else uses it (duplicate address detection).
2. It sends a **Router Solicitation** to `ff02::2`; routers answer with a **Router Advertisement** (RA) carrying the `/64` prefix, flags and the gateway (the router's own link-local address).
3. The host appends its interface identifier to the prefix and has a global address.

The old way to build the identifier, **EUI-64**, inserts `ff:fe` into the middle of the MAC address and flips one bit. Python shows it for the made-up MAC `00:1a:2b:3c:4d:5e` under the documentation prefix `2001:db8:1:1::/64`:

```text
EUI-64 address: 2001:db8:1:1:21a:2bff:fe3c:4d5e
solicited-node: ff02::1:ff3c:4d5e
```

EUI-64 leaks the hardware address, so it lets a device be tracked across networks. Modern systems use **stable opaque identifiers** (RFC 7217), a hash that stays constant on one network but differs on others, plus **temporary privacy addresses** (RFC 4941) that change regularly for outgoing connections. Your Mac shows both. `ifconfig en0` lists an address marked `secured` (stable opaque) and another marked `temporary`:

```bash
ifconfig en0 | grep 'inet6 fe80'
```

```text
	inet6 fe80::87c:f68:4c33:3cf%en0 prefixlen 64 secured scopeid 0xb 
```

The `%en0` is a **zone identifier**: a link-local address is only meaningful together with the link it belongs to, so tools need it. Global addresses on the same interface appeared with `autoconf secured` and `autoconf temporary` flags (not printed here because they contain the author's ISP prefix).

**DHCPv6.** RA flags can tell a host to ask a DHCPv6 server (RFC 8415) for addresses (the M flag) or for extra settings such as DNS servers (the O flag). Android phones do not use DHCPv6 for addresses, so a network that relies on it alone leaves them without IPv6.

**Coexistence with IPv4.** Nobody switches off IPv4 overnight, so several mechanisms exist:

| Mechanism | What it does |
|---|---|
| **Dual stack** | Hosts run both protocols. Clients prefer IPv6 and fall back quickly ("Happy Eyeballs", RFC 8305). The most common approach. |
| **Tunnels** (6in4, and others) | Carry IPv6 packets inside IPv4 packets across networks that lack IPv6. Older automatic schemes such as 6to4 are deprecated (RFC 7526). |
| **NAT64 and DNS64** | An IPv6-only client reaches IPv4-only servers: DNS64 invents an IPv6 address for the server inside `64:ff9b::/96` (RFC 6052), and a NAT64 gateway translates. Used by mobile networks. |

Python shows the embedding of `192.0.2.33` in the well-known NAT64 prefix:

```text
NAT64: 64:ff9b::c000:221
```

(`c000:0221` is `192.0.2.33` in hexadecimal.)

You can test your own connectivity: `curl -6 -sS -o /dev/null -w '%{remote_ip}\n' https://example.com` printed an IPv6 address on the author's network; if yours has no IPv6 it fails with a connect error, which is fine.

> **Pitfall:** Do not "compress" twice. `2001:db8::1::2` is invalid because `::` may appear only once; the parser could not know how many zero groups each stands for.

> **Pitfall:** IPv6 is not "IPv4 with longer addresses, and a firewall is optional". Every device with a global address is reachable from the Internet unless a stateful firewall blocks it. NAT happened to give IPv4 hosts accidental protection; IPv6 has no NAT, so you need explicit firewall rules.

::: deeper
**Header differences.** The IPv6 header is a fixed 40 bytes with no header checksum and no fragmentation fields in the base header. Routers never fragment IPv6 packets; only the sending host may, using a Fragment extension header. The minimum MTU every link must support is 1280 bytes. The field called TTL in IPv4 is named **hop limit**. Extension headers (hop-by-hop, routing, fragment) chain through the **next header** field.

**Privacy and operations trade-off.** Temporary addresses help users but make logs harder to correlate, so operators usually rely on DHCPv6 or on mapping a device to its stable prefix and neighbour-table entries.

**Cloud.** Google Cloud VPC supports dual-stack subnets and IPv6-only subnets, and external IPv6 addresses for VMs and load balancers; check the current page for region and product limits. Many managed services remain IPv4 only, so plan for dual stack, not pure IPv6.

**Adoption.** Google publishes a live statistic of the share of its users arriving over IPv6; it has been rising year by year and varies greatly by country. Check the page for the current figure rather than trusting a number in a book.

> **Interview:** "IPv6 has no NAT. Is that a problem?" Address translation is no longer needed because there are enough addresses for every device, and that restores end-to-end connectivity. Hiding internal structure is a weak reason for NAT anyway. Security comes from a stateful firewall that blocks unsolicited inbound traffic by default. Prefix translation (NPTv6, RFC 6296) exists for rare multi-homing cases.

> **Interview:** "How does a host get an IPv6 address without a server?" SLAAC: it forms a link-local address, receives a Router Advertisement with the `/64` prefix, and combines the prefix with an interface identifier (derived from the MAC via EUI-64 in old systems, or random or hashed today), after checking for duplicates.
:::

::: check
?? Shorten `2001:0db8:0000:0000:0000:0000:0000:0001`.
`2001:db8::1`. Leading zeros drop, and the longest run of zero groups becomes `::`.

?? What replaces ARP and broadcast in IPv6?
Neighbour Discovery over ICMPv6, which uses multicast (solicited-node addresses) to learn link-layer addresses, and multicast groups such as `ff02::1` instead of broadcast.

?? What is the difference between a link-local address and a unique local address?
Link-local (`fe80::/10`) is valid only on one link and is never routed. Unique local (`fc00::/7`, typically `fd..`) is a private but routable address inside an organisation, like RFC 1918 space. Neither is reachable from the public Internet.
:::

::: resources
- Video: [IPv6 from scratch (OneMarcFifty)](https://www.youtube.com/watch?v=oItwDXraK1M) · a 15-minute tour of address types and SLAAC
- Spec: [RFC 8200: IPv6 specification](https://www.rfc-editor.org/rfc/rfc8200) · the header and extension headers
- Spec: [RFC 4291: IPv6 addressing architecture](https://www.rfc-editor.org/rfc/rfc4291) · address types and notation
- Spec: [RFC 4862: IPv6 stateless address autoconfiguration](https://www.rfc-editor.org/rfc/rfc4862) · exactly how SLAAC works
- Article: [IPv6 address (Wikipedia)](https://en.wikipedia.org/wiki/IPv6_address) · address types, notation and autoconfiguration in one reference page
- Docs: [Google IPv6 statistics](https://www.google.com/intl/en/ipv6/statistics.html) · live adoption data by country
- Docs: [Google Cloud: IP addresses in VPC](https://cloud.google.com/vpc/docs/ip-addresses) · internal, external and IPv6 addresses on Google Cloud
:::

### DHCP: how a host gets an address

::: plain
When you arrive at a hotel you do not pick your own room number. You go to the front desk, say "I need a room", and they give you a room, a key valid for your stay and directions to the lift and the restaurant. DHCP is that front desk: a newly connected device shouts "anyone there?", a server answers with an address, the router to use, the DNS servers and how long the address is its own. If you do not come back to extend the stay, the room is given to someone else.
:::

**Why it exists.** Typing an address, mask, gateway and DNS server into every laptop, phone and VM does not scale and invites mistakes. The **Dynamic Host Configuration Protocol** (DHCP, RFC 2131) lets a server hand out these settings automatically. A client has no address yet, so it cannot use normal unicast, and the exchange uses UDP: the server listens on port 67 and the client on port 68.

**The four-step exchange (DORA).**

1. **Discover**: the client broadcasts from `0.0.0.0` to `255.255.255.255`: "I need configuration" (carrying its MAC address and a transaction ID).
2. **Offer**: a server replies with an address it proposes, plus options (mask, gateway, DNS, lease time).
3. **Request**: the client broadcasts that it accepts this offer. It is a broadcast so that other servers that also made offers learn their offers were declined.
4. **Acknowledge**: the server confirms and the lease starts. The client now configures the interface.

| Step | From | To | Carries |
|---|---|---|---|
| Discover | `0.0.0.0` | `255.255.255.255` | client MAC, transaction ID |
| Offer | server | client (broadcast or unicast) | offered address, options |
| Request | `0.0.0.0` | `255.255.255.255` | chosen offer, server ID |
| Acknowledge | server | client | final lease |

Before using the address, many clients probe with ARP to check that nobody else holds it, and they send a **DHCPDECLINE** if somebody does.

**What a lease contains.** The ACK carries **options**: subnet mask (option 1), router (3), DNS servers (6), domain name (15), **lease time** (51), the DHCP message type (53), and many more, for instance option 121 for classless static routes and 66 and 67 for network boot. macOS lets you read your current lease:

```bash
ipconfig getpacket en0 | sed -n '/options:/,$p'
```

```text
options:
Options count is 8
dhcp_message_type (uint8): ACK 0x5
lease_time (uint32): 0x15180
subnet_mask (ip): 255.255.255.0
router (ip_mult): {192.168.1.1}
domain_name_server (ip_mult): {192.168.1.1}
nb_over_tcpip_name_server (ip_mult): {192.168.1.1}
end (none): 
```

`0x15180` is 86,400 seconds: a 24-hour lease. The router at `192.168.1.1` hands out its own address as gateway and DNS server, which is typical for a home network. (Your own output will contain your addresses.)

**Renewing.** A lease is temporary. At half the lease time (T1) the client asks the same server to renew, by unicast. If that fails, at 87.5% of the lease (T2) it broadcasts to any server (rebinding). If the lease expires, the client must stop using the address and start again from Discover. Short leases suit guest Wi-Fi, where many devices come and go; long leases suit stable offices. Servers can also hold **reservations**, always giving one MAC the same address, which is the usual way to get a "fixed" IP for a printer or lab machine without setting it on the device.

**Relay agents.** Broadcasts do not cross routers, but a company does not run a DHCP server on every subnet. A router configured as a **DHCP relay** listens for the broadcast on one subnet, wraps it as a unicast packet to the central server and sets the **giaddr** field to its own address on that subnet. The server uses giaddr to choose the right address pool, then replies via the relay. If a new VLAN has no relay configured, its clients end up with `169.254.x.x` addresses.

> **Pitfall:** Two DHCP servers on one network (for instance a home router plugged into an office LAN by accident, a "rogue" server) give out conflicting settings, often a wrong gateway. Managed switches use **DHCP snooping** to allow server replies only from trusted ports.

> **Tip:** Containers and cloud VMs rarely run a DHCP client in the classic sense. Docker assigns addresses itself, and cloud platforms serve DHCP from the virtual network so that the VM sees an ordinary lease, while the address is fixed by the platform's API. If a VM must keep its address, reserve it in the cloud console, not with `ip addr add`.

::: deeper
**Capturing DORA.** On a Linux or Mac machine with the right permission you can watch the exchange: `sudo tcpdump -ni en0 port 67 or port 68`, then renew the lease. Capturing needs root, so this course does not show a capture; look for four packets with the same transaction ID. In Wireshark the display filter is `dhcp` (or `bootp` in old versions).

**DHCP and security.** DHCP has no authentication. Attackers on the LAN can run a rogue server (to set themselves as gateway and DNS, a man-in-the-middle) or exhaust the pool with forged discovers (**starvation**). Defences are DHCP snooping, dynamic ARP inspection and port security on switches, and 802.1X where possible. DHCPv6 works similarly but uses UDP 546 and 547 and multicast to `ff02::1:2`.

**DHCP and DNS.** Many servers update DNS when they give a lease, and DNS names for VMs in the cloud come from the platform, not from DHCP. The DNS option is how a host learns its resolver; a VPN client often overrides it, which is why internal names fail after connecting to some VPNs.

> **Interview:** "Describe what happens from the moment you plug in a laptop until it has an address." The laptop broadcasts a DHCP Discover (UDP 68 to 67). A server replies with an Offer containing an address and options. The laptop broadcasts a Request for that offer, and the server sends an ACK. The laptop configures address, mask, gateway and DNS, and renews the lease at half its lifetime. If no server answers, it falls back to `169.254.0.0/16`.

> **Interview:** "Clients on VLAN 20 get no address but VLAN 10 is fine. Where do you look?" Broadcasts do not cross routers, so VLAN 20 needs either its own server or a DHCP relay (`ip helper-address` on Cisco-style gear) pointing to the server, and the server needs a scope for VLAN 20's subnet matching the relay's giaddr. Check the relay, the scope, and firewall rules for UDP 67 and 68.
:::

::: check
?? Why are the DHCP Discover and Request messages broadcasts?
The client has no address yet and does not know the server's address, so it cannot unicast. The Request is also broadcast so all servers that made an offer learn which one was chosen.

?? What is a DHCP relay agent for?
It forwards DHCP broadcasts from a subnet to a DHCP server on another subnet as unicast and sets giaddr, so one central server can serve many subnets.

?? A lease is 8 hours. When does the client first try to renew?
At half the lease time, 4 hours, by unicast to the server that gave the lease. If that fails, it broadcasts at 87.5% (7 hours).
:::

::: resources
- Video: [DHCP (Professor Messer, Network+)](https://www.youtube.com/watch?v=b7fiXM3vO18) · a short walkthrough of scopes, leases and reservations
- Video: [DHCP explained: DORA (NETWORKING WITH H)](https://www.youtube.com/watch?v=kS42C3vqFco) · the four messages, step by step
- Spec: [RFC 2131: Dynamic Host Configuration Protocol](https://www.rfc-editor.org/rfc/rfc2131) · the protocol, including T1 and T2
- Spec: [RFC 2132: DHCP options](https://www.rfc-editor.org/rfc/rfc2132) · option numbers and formats
- Article: [Dynamic Host Configuration Protocol (Wikipedia)](https://en.wikipedia.org/wiki/Dynamic_Host_Configuration_Protocol) · operation, options and security in one page
- Docs: [Wireshark: DHCP sample captures](https://wiki.wireshark.org/DHCP) · download and open a real DORA exchange
- Spec: [RFC 8415: DHCP for IPv6](https://www.rfc-editor.org/rfc/rfc8415) · the IPv6 version
:::

### NAT and PAT: how many hosts share one address, and what it breaks

::: plain
A company has one phone number at the front desk and many employees. When an employee phones out, the switchboard makes the call under the company number and notes "line 4 is calling this customer". When the customer calls back, the switchboard looks at the note and connects line 4. Strangers who ring the front desk unprompted just get the receptionist. **Network address translation** is that switchboard for IP packets: the outside world sees one address, and inside, the table remembers who asked for what.
:::

**Why it exists.** IPv4 addresses ran short, and private ranges (RFC 1918) cannot be routed on the Internet. **NAT** rewrites addresses in packet headers as they pass through a router, so private hosts can use the Internet through one or few public addresses (RFC 3022).

**Kinds of NAT.**

| Kind | What it does | Typical use |
|---|---|---|
| **Static NAT** | One private address maps to one public address, permanently | Publish an internal server |
| **Dynamic NAT** | A pool of public addresses is handed out first come, first served | Rare today |
| **PAT** (port address translation), also called NAT overload or masquerade | Many private hosts share one public address; the router also rewrites the **source port** to keep connections apart | Home routers, cloud NAT gateways, almost all "NAT" you meet |

**How PAT works.** A laptop `192.168.1.5` opens a connection from port 51000 to `203.0.113.10:443`. The router picks a free public port, for example 40001, rewrites the packet to come from `198.51.100.7:40001`, and stores this mapping in its translation table:

| Inside | Outside (translated) | Remote |
|---|---|---|
| `192.168.1.5:51000` | `198.51.100.7:40001` | `203.0.113.10:443` |

The reply from `203.0.113.10:443` to `198.51.100.7:40001` matches the table and is rewritten back to `192.168.1.5:51000`. Entries appear when an outgoing connection starts and expire after a timeout (TCP connections that are idle too long disappear from the table).

[[fig:ip_nat]]

**Try it with containers.** The lab has a client `ip-cli` (10.77.1.2) in one Docker network, a server `ip-srv` (10.77.2.2) in another, and a router container `ip-rtr` connected to both. The router forwards packets (`net.ipv4.ip_forward=1`) and, in this demo, masquerades traffic to the server side. The full set-up commands appear in the topic on how a router forwards, but the NAT rules are these, run on the router:

```bash
iptables -t nat -A POSTROUTING -s 10.77.1.0/24 -o eth1 -j MASQUERADE
```

To see the rewritten source, the server counts packets by source address before and after. The client connects to the server's port 8080 where nothing is listening; the refusal (`Connection refused`, the TCP reset) proves the packet arrived:

```text
$ curl -sS -m 3 http://10.77.2.2:8080/        # run in ip-cli
curl: (7) Failed to connect to 10.77.2.2 port 8080 after 0 ms: Could not connect to server
$ iptables -L INPUT -v -n                       # run in ip-srv
 pkts bytes target     prot opt in     out     source               destination         
    0     0            tcp  --  *      *       10.77.1.2            0.0.0.0/0            tcp dpt:8080
    1    60            tcp  --  *      *       10.77.2.3            0.0.0.0/0            tcp dpt:8080
```

The packet counter for the client's own address is 0; the server saw the request from `10.77.2.3`, the router's address on the server side. That is source NAT at work. The router's own counters agree: `iptables -t nat -L POSTROUTING -n -v` showed `1 60 MASQUERADE` against the `10.77.1.0/24` rule.

**Port forwarding** is the reverse: **destination NAT** (DNAT). The router rewrites the *destination* of an incoming packet so that an outside connection to `router:9090` reaches `10.77.2.2:8080`. On the router:

```bash
iptables -t nat -A PREROUTING -p tcp --dport 9090 -j DNAT --to-destination 10.77.2.2:8080
```

The client then ran `curl http://10.77.1.3:9090/`, and the server's counter for source `10.77.2.3` went from 0 to 1 on port 8080: the request had been redirected. (Home routers call this "port forwarding", Docker calls it `-p`, Kubernetes NodePort and cloud load balancers do it at scale.)

**What NAT breaks.**

- **Inbound connections.** With no table entry, a packet from the Internet has nowhere to go. You cannot run a server behind NAT without port forwarding, and not at all behind carrier-grade NAT.
- **Protocols that carry addresses inside the payload**, such as active-mode FTP and SIP/VoIP, need an application-layer helper (ALG) to rewrite them.
- **Peer-to-peer and real-time apps** (video calls, games) need **NAT traversal**: STUN (learn your public address and port, RFC 8489), TURN (relay when direct fails, RFC 8656), and ICE (try all options, RFC 8445). **UPnP**, **NAT-PMP** and **PCP** let an application ask the router to open a port. "Hole punching" makes two NATed peers send to each other at the same time so both tables get entries.
- **Hairpinning** (NAT loopback): a host inside the network connects to the public address of a server that is also inside. The router must translate both the destination and the source, or the server replies directly and the client rejects the answer. Some routers do not support it, so "works from mobile data but not from home Wi-Fi" is a classic symptom.
- **Logs and security.** Many users share one public address, so a public IP in a log does not identify a machine. NAT is also not a firewall, though it blocks unsolicited inbound traffic as a side effect.

> **Pitfall (cloud data pipelines):** A cloud NAT gateway gives each VM a limited slice of source ports per external destination. A Spark or Airflow job opening thousands of short connections to the same API can run out and fail with timeouts. Look for port-exhaustion or "dropped" counters in the provider's NAT metrics, reuse connections (HTTP keep-alive, connection pools), or allocate more ports per VM or more NAT addresses.

::: deeper
**Connection tracking.** Linux NAT builds on `conntrack`, a table keyed by the five-tuple (source address and port, destination address and port, protocol). The first packet of a flow creates an entry and the NAT rule chooses a mapping; later packets simply look up the entry. The table has a size limit and per-state timeouts. A full table drops new flows ("nf_conntrack: table full, dropping packet" in the kernel log), which is a real failure mode on busy NAT boxes. The Linux image used for this course has no `conntrack` tool and `/proc/net/nf_conntrack` was not present in it, so no table listing is shown here.

**NAT behaviour types.** The old terms "full cone, restricted cone, port-restricted cone, symmetric" describe how strictly a NAT filters inbound packets and whether it reuses the same external port for different destinations. Symmetric NAT (a different external port per destination) defeats simple hole punching and pushes traffic to a TURN relay. RFC 4787 (UDP) and RFC 5382 (TCP) define better behaviours that a well-behaved NAT should follow.

**Carrier-grade NAT (CGNAT, RFC 6888 requirements).** The ISP translates again, usually with `100.64.0.0/10` between you and the ISP. Users get limited ports, port forwarding is impossible, and a single public address can represent hundreds of customers.

**Google Cloud.** Cloud NAT provides outbound translation for private VMs without external addresses; it is software-defined (no single gateway VM), and it does not do inbound connections initiated from the Internet. Its port allocation per VM is configurable. Use Private Google Access to reach Google APIs without NAT at all.

> **Interview:** "What is the difference between NAT and PAT?" NAT is the general idea of rewriting addresses. PAT is the many-to-one form: it also rewrites the port so that many private hosts can share one public address, and the translation table is keyed by address and port.

> **Interview:** "A service in a private subnet times out calling an external API, but only under load. Why?" Probably source port exhaustion on the NAT gateway: each outbound connection to the same destination needs a unique source port, the VM's slice is limited, and short connections stay in the table for their timeout. Fix by reusing connections, increasing ports per VM or the number of NAT IPs, and spreading destinations.
:::

::: check
?? What does PAT add to plain NAT?
It also rewrites the TCP or UDP source port, so many internal hosts can share a single public address, and replies are matched to the right host by the port in the translation table.

?? Why can you not host a web server behind your home router without configuration?
The router has no translation entry for an unsolicited inbound packet, so it drops it (or answers itself). You need port forwarding (a static DNAT rule), or a tunnel or relay that starts the connection from inside.

?? What does "hairpin NAT" solve?
It lets an inside client reach an inside server by the server's public address. The router translates both destination and source so the reply returns via the router instead of directly, which the client would reject.
:::

::: resources
- Video: [NAT vs PAT, Static vs Dynamic demystified (Practical Networking)](https://www.youtube.com/watch?v=KA56kj23RPU) · the clearest 7-minute explanation
- Video: [Network Address Translation (Kurose & Ross, 4.3 part 2)](https://www.youtube.com/watch?v=H9DivCEFuUg) · university lecture covering NAT and IPv6
- Spec: [RFC 3022: Traditional IP Network Address Translator](https://www.rfc-editor.org/rfc/rfc3022) · NAT and NAPT as originally defined
- Spec: [RFC 4787: NAT behavioural requirements for UDP](https://www.rfc-editor.org/rfc/rfc4787) · what "good" NAT behaviour means
- Article: [Network address translation (Wikipedia)](https://en.wikipedia.org/wiki/Network_address_translation) · types, behaviours and problems
- Blog: [How NAT traversal works (Tailscale)](https://tailscale.com/blog/how-nat-traversal-works) · an in-depth, readable tour of hole punching, STUN and relays
- Docs: [Google Cloud NAT overview](https://cloud.google.com/nat/docs/overview) · ports, addresses and limits in a real cloud NAT
:::

## Routing

Addressing says who is where; routing says how to get there. This group starts with the packet itself (what the header carries, and what happens when a packet is too big), then the control messages that report problems (ICMP, the protocol behind `ping` and `traceroute`). It moves on to how a single router chooses a path, how administrators steer it by hand, and how routers learn paths automatically: inside an organisation with RIP and OSPF, and between organisations with BGP. The group ends with the special delivery modes (multicast, broadcast, anycast) and with quality of service, which decides whose packets wait when a link is busy.

To make the ideas concrete, several topics use the same tiny network built from containers, described in the forwarding topic: a client, a router and a server on two networks.

[[fig:ip_lab]]

### The IP packet: header fields, TTL, fragmentation and path MTU discovery

::: plain
An IP packet is a parcel with a label on the front. The label says where it came from, where it is going, how many handovers it may survive before it is thrown away (so a lost parcel cannot circle forever), and what is inside (a TCP envelope, a UDP envelope, a ping). If a parcel is too big for one road on the way, it must be cut into pieces, or the sender has to be told to use smaller parcels. The second method is the healthy one.
:::

**The IPv4 header.** Every IPv4 packet starts with at least 20 bytes of header, followed by the payload (the TCP or UDP segment, or an ICMP message). The diagram below shows the layout. The fields you should know:

[[fig:ip_header]]


| Field | Size | Meaning |
|---|---|---|
| Version | 4 bits | 4 for IPv4 |
| IHL | 4 bits | header length in 32-bit words; 5 means 20 bytes; larger when options are present |
| DSCP and ECN | 6 + 2 bits | traffic class for QoS, and congestion notification |
| Total length | 16 bits | header plus payload in bytes, at most 65,535 |
| Identification, flags, fragment offset | 16 + 3 + 13 bits | fragmentation bookkeeping |
| **TTL** (time to live) | 8 bits | hop counter; each router subtracts 1, and at 0 the packet is dropped |
| **Protocol** | 8 bits | what the payload is: 1 ICMP, 6 TCP, 17 UDP, 41 IPv6-in-IPv4, 47 GRE, 50 ESP |
| Header checksum | 16 bits | covers the header only |
| Source and destination address | 32 + 32 bits | who and to whom |

You can build and read a header yourself. This Python script packs a header for a 84-byte ping packet from `192.168.1.5` to `10.77.2.2` with DSCP 46, the DF flag and TTL 64, computes the checksum, and then parses it back (the checksum is the ones'-complement sum of the 16-bit words):

```python
import struct, socket
def checksum(b):
    s = sum(struct.unpack("!%dH" % (len(b)//2), b))
    while s >> 16: s = (s & 0xffff) + (s >> 16)
    return ~s & 0xffff
src, dst = socket.inet_aton("192.168.1.5"), socket.inet_aton("10.77.2.2")
hdr = struct.pack("!BBHHHBBH4s4s", (4<<4)|5, 0xb8, 84, 0x1c46, 0x4000, 64, 1, 0, src, dst)
hdr = hdr[:10] + struct.pack("!H", checksum(hdr)) + hdr[12:]
print(hdr.hex(" "))
```

```text
45 b8 00 54 1c 46 40 00 40 01 4f af c0 a8 01 05 0a 4d 02 02
```

Read it byte by byte: `45` is version 4 and IHL 5 (20 bytes); `b8` is DSCP 46 (binary 101110, "expedited forwarding") and ECN 0; `0054` is length 84; `1c46` the identification; `4000` sets the DF flag with offset 0; `40` is TTL 64; `01` is protocol ICMP; `4faf` is the checksum; then the two addresses `c0a80105` and `0a4d0202`. When a router forwards the packet it must subtract one from the TTL and recompute the checksum. Doing that in the script gave TTL 63 and checksum `0x50af`, and summing the whole header again gives 0, which is how a receiver validates it. (IPv6 dropped the header checksum to make routers faster, because link layers and transport layers already check the data.)

**TTL in action.** TTL stops routing loops from making packets live forever, and it is the trick behind `traceroute`. You can see it on the Mac: `ping -c 1 -m 1 example.com` sets TTL 1, so the first router must discard the packet and answer:

```text
PING example.com (172.66.147.243): 56 data bytes
92 bytes from 192.168.1.1: Time to live exceeded
Vr HL TOS  Len   ID Flg  off TTL Pro  cks      Src      Dst
 4  5  00 5400 329e   0 0000  01  01 8528 192.168.1.5  172.66.147.243 
```

The reply came from the home router `192.168.1.1`, and the dump shows the packet that expired: version 4, header length 5, TTL 01, protocol 01. (macOS prints `Len` with its bytes swapped: `5400` is `0x0054` = 84 bytes.)

**Fragmentation and MTU.** Every link has a **maximum transmission unit** (MTU): the largest IP packet it can carry, 1500 bytes on standard Ethernet. If a packet is bigger than the next link's MTU, a router may **fragment** it (IPv4 only). Each fragment repeats the header and has its own offset, counted in units of 8 bytes. The **MF** (more fragments) flag is set on every fragment except the last. A 4,020-byte packet crossing a 1500-byte link splits like this (computed from the rules):

| Fragment | Data bytes | Offset field | MF | Total length |
|---|---|---|---|---|
| 1 | 1480 | 0 | 1 | 1500 |
| 2 | 1480 | 185 | 1 | 1500 |
| 3 | 1040 | 370 | 0 | 1060 |

The receiving host reassembles them using source, destination, protocol and identification. Fragmentation is a last resort: losing any one fragment loses the whole packet, reassembly costs memory, and firewalls struggle to inspect fragments. So modern stacks avoid it.

**Path MTU discovery (PMTUD).** Instead of letting routers fragment, the sender sets the **DF** (don't fragment) flag. A router that cannot forward such a packet drops it and returns an ICMP message, "fragmentation needed" (type 3, code 4, RFC 1191) carrying the next-hop MTU. The sender lowers its packet size and retries. IPv6 always works this way (ICMPv6 "Packet Too Big", RFC 8201). On the author's Mac, a DF ping with a full 1500-byte packet shows the mechanism live (`ping -D` sets DF, `-s 1472` gives 1472 + 8 + 20 = 1500 bytes):

```bash
ping -c1 -D -s 1472 example.com
```

```text
PING example.com (172.66.147.243): 1472 data bytes
556 bytes from 192.168.1.1: frag needed and DF set (MTU 1480)
```

The router on this network reported a path MTU of 1480, smaller than Ethernet's 1500, so a full-size packet cannot pass. Raising `-s` to 1473 made the Mac itself fail with `ping: sendto: Message too long`. The same discovery happens silently for every TCP connection; TCP also announces a **maximum segment size** (MSS) in its handshake, normally MTU minus 40 bytes, so that segments fit.

> **Pitfall:** Blocking all ICMP at a firewall breaks PMTUD. Small packets work (the TCP handshake, ping) but large ones (TLS certificates, big responses, file uploads) hang forever. This "PMTUD black hole" is a classic cause of "the site loads halfway" over VPNs and tunnels. Allow ICMP type 3 (and ICMPv6 type 2), or clamp the MSS on the tunnel.

> **Tip:** On Google Cloud the default VPC MTU is 1460, not 1500 (you can configure 1500 or larger). Traffic between a VPC and an on-premises network, or across a VPN, should agree on a value, or MSS clamping must hide the difference. Check the provider's MTU page when a VPN "connects but hangs".

::: deeper
**Options and extension headers.** IPv4 options (record route, timestamps, source routing) exist but most routers drop or slow-path packets that carry them; source routing is disabled because it can bypass firewalls. IPv6 moved these features to extension headers, and the base header stays fixed at 40 bytes.

**Fragments and security.** Overlapping or tiny fragments have been used to evade intrusion detection and to crash old stacks (teardrop, ping of death). Modern systems drop them, and firewalls reassemble before inspecting. IPv6 forbids routers from fragmenting, which removes a class of problems.

**Packetization layer PMTUD.** When ICMP is unreliable, TCP and QUIC can probe sizes themselves (PLPMTUD, RFC 4821 and RFC 8899), and Linux can enable it with `net.ipv4.tcp_mtu_probing`. QUIC sets DF and starts at a conservative packet size of 1200 bytes.

**Jumbo frames.** Data-centre networks often use MTU 9000 to cut per-packet overhead. Every device on the path must agree, or large packets are dropped or fragmented. Google Cloud supports larger VPC MTUs up to a documented maximum.

> **Interview:** "A site works for small requests but hangs on big responses over the VPN. What do you suspect?" A path MTU problem: the VPN's MTU is lower than the endpoints assume, DF packets are too big, and the ICMP "fragmentation needed" messages are filtered, so PMTUD fails. Confirm with `ping -D -s <size>` (Mac) or `ping -M do -s <size>` (Linux) to find the largest size that passes, then lower the MTU or clamp the TCP MSS.

> **Interview:** "Why does TTL exist?" Routing tables can briefly contain loops while the network converges. Without a hop limit a looping packet would circulate forever and add to congestion. The TTL is decremented at each router, the packet is dropped at zero, and the router reports it with an ICMP "time exceeded" message, which is also what `traceroute` uses.
:::

::: check
?? Which header field tells the receiver whether the payload is TCP, UDP or ICMP?
The **protocol** field: 6 for TCP, 17 for UDP, 1 for ICMP.

?? What does a router do to a packet's TTL, and what does it then have to do to the header?
It subtracts one from the TTL (and drops the packet at zero), and because the TTL is part of the header, it recomputes the header checksum.

?? What is the DF flag for, and what happens if a router cannot forward a DF packet because it is too big?
DF forbids fragmentation. The router drops the packet and sends an ICMP type 3 code 4 (fragmentation needed) message with the next-hop MTU, so the sender can use smaller packets. That is path MTU discovery.
:::

::: resources
- Video: [The Internet Protocol (Ben Eater)](https://www.youtube.com/watch?v=rPoalUa4m8E) · the header fields, drawn out and explained on real packets
- Video: [How IP fragmentation works (Chris Greer)](https://www.youtube.com/watch?v=vdajb14Lcu0) · fragmentation seen in Wireshark
- Video: [How TCP works: MTU vs MSS (Chris Greer)](https://www.youtube.com/watch?v=XMcYwr-yJGA) · why segments are 1460 bytes
- Spec: [RFC 791: Internet Protocol](https://www.rfc-editor.org/rfc/rfc791) · the original, short and readable specification
- Spec: [RFC 1191: Path MTU discovery](https://www.rfc-editor.org/rfc/rfc1191) · the DF and ICMP mechanism
- Article: [What is MTU? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/network-layer/what-is-mtu/) · MTU, MSS and fragmentation in one page
- Docs: [Google Cloud: VPC MTU](https://cloud.google.com/vpc/docs/mtu) · MTU values and VPN considerations
:::

### ICMP: ping, traceroute and error messages

::: plain
ICMP is the network's own messaging system: the polite notes routers and hosts leave for each other. "That address does not exist here." "Your parcel was too big." "Your parcel ran out of time at my desk." "Are you alive?" `ping` asks the last question and waits for an answer; `traceroute` deliberately sends parcels that will expire, so each router along the way hands back a note saying who it is.
:::

**What ICMP is.** The **Internet Control Message Protocol** (RFC 792) rides directly inside IP (protocol number 1), with no ports. It reports problems and carries simple diagnostics. The message is identified by a **type** and a **code**:

| Type | Code | Meaning | Typical cause |
|---|---|---|---|
| 0 | 0 | Echo reply | answer to ping |
| 8 | 0 | Echo request | `ping` |
| 3 | 0 | Network unreachable | router has no route |
| 3 | 1 | Host unreachable | ARP for the destination failed |
| 3 | 3 | Port unreachable | nothing listening on that UDP port |
| 3 | 4 | Fragmentation needed and DF set | path MTU too small |
| 3 | 13 | Administratively prohibited | firewall rule with a reject |
| 5 | | Redirect | "a better gateway exists" |
| 11 | 0 | Time exceeded (TTL expired) | hop limit reached zero |

IPv6 has ICMPv6 (RFC 4443) for the same errors, and it also carries neighbour discovery and router advertisements, so it cannot be blocked casually.

**ping.** `ping` sends Echo requests and prints each reply with its round-trip time and TTL. On the Mac:

```bash
ping -c 3 127.0.0.1
```

```text
64 bytes from 127.0.0.1: icmp_seq=2 ttl=64 time=0.146 ms

--- 127.0.0.1 ping statistics ---
3 packets transmitted, 3 packets received, 0.0% packet loss
round-trip min/avg/max/stddev = 0.069/0.130/0.175/0.045 ms
```

(The first reply line is left out here; it looked the same as this one.) Reading ping output: `time` is the round-trip latency; `ttl=64` is the remaining hop limit of the reply, which hints at the sender's starting value (64 on macOS and Linux, 128 on Windows, 255 on many routers) and therefore roughly how many hops the reply crossed; packet loss shows problems. No reply does not always mean "down": many hosts and all major cloud VMs block or deprioritise ICMP, so test the real service port instead (`nc -vz host 443` or `curl`).

**traceroute.** `traceroute` discovers the routers between you and a destination using TTL:

1. Send a probe with TTL 1. The first router subtracts 1, gets 0, drops the packet and sends back ICMP "time exceeded" (type 11). Its source address reveals the first hop.
2. Send a probe with TTL 2. It survives the first router and dies at the second, which reveals hop two.
3. Continue until the destination answers. With UDP probes to an unused high port (the macOS and Linux default), the destination replies with "port unreachable"; with ICMP echo probes it replies with an echo reply.

```bash
traceroute -n -m 8 -q 1 -w 2 example.com
```

```text
traceroute to example.com (172.66.147.243), 8 hops max, 40 byte packets
 1  192.168.1.1  3.156 ms
 (hops 2 to 5 omitted: they are the author's provider routers)
 6  172.66.147.243  6.375 ms
```

Hop 1 is the home router. The destination answered at hop 6. On a Mac, `-I` sends ICMP echo probes instead of UDP (see `traceroute -h` for the rest); Linux traceroute also has `-I` for ICMP and `-T` for TCP. A line of `* * *` means no answer was received within the wait time, and it often does not mean trouble: the router may simply not send ICMP replies.

**Reading results carefully.** Do not panic about a single slow hop. Routers answer ICMP from their control plane at low priority, so a hop can show 200 ms while traffic through it is fast; what matters is whether latency or loss **persists in later hops**. The path shown may also differ from the reverse path, because routing is often asymmetric, and with load balancing (ECMP) successive probes can take different routes.

**Why not block ICMP?** Because the network needs it: PMTUD (type 3 code 4), diagnostics, and for IPv6 neighbour discovery. A sensible policy allows echo, time exceeded, destination unreachable and (for IPv6) packet too big and neighbour messages, while rate-limiting them against floods.

> **Pitfall:** `ping` working does not prove a service works, and ping failing does not prove it is down. It tests only ICMP reachability. Confirm with a TCP connection on the real port.

> **Tip:** In a container network, a missing command is common: the Linux image used in this course has neither `ping` nor `traceroute`. The TCP check still works: `curl -sS -m 3 http://10.77.2.2:8080/` returning "Connection refused" instantly means the host is reachable and the port is closed, while a timeout means packets are being dropped, and "Network is unreachable" means no route.

::: deeper
**ICMP security.** ICMP has been abused for floods (ping flood), amplification (smurf: echo requests to a directed broadcast address), redirects that poison routing (hosts should ignore them), and covert channels that tunnel data in echo payloads. Defences: ignore redirects, drop directed broadcasts (default on modern routers), rate-limit ICMP, and inspect payload sizes.

**Rate limiting and latency.** Linux limits outgoing ICMP errors (`net.ipv4.icmp_ratelimit`). That is why some traceroute hops appear lossy while traffic flows normally.

**MTR and friends.** `mtr` combines ping and traceroute and shows loss per hop continuously; it is not installed on this machine, so no output is shown. Its interpretation rule is the same as above: loss that continues to the last hop is real, loss only at one hop is usually rate limiting.

**Five-tuple probes.** On paths with ECMP, classic traceroute changes the UDP destination port per probe, so probes can hash onto different paths. Paris traceroute keeps the flow identifiers constant to follow one path.

> **Interview:** "Explain how traceroute works." It sends probes with increasing TTL starting at 1. Each router that decrements TTL to zero drops the packet and returns an ICMP time-exceeded message, revealing its address. When a probe finally reaches the destination, the destination answers differently (ICMP port unreachable for UDP probes, echo reply for ICMP probes), which ends the trace. Timings are round trips to each router.

> **Interview:** "You can ping a server but cannot connect to port 443. What next?" ICMP works, so routing and the host are up. Check whether the service is listening (`ss -ltn` on the server), a host firewall or security group rule, a network ACL, and test from another source. `curl -v` tells whether it is a timeout (dropped), a reset or refusal (rejected or nothing listening), or a TLS error.
:::

::: check
?? Which ICMP message makes traceroute work?
Time exceeded (type 11, code 0), sent by a router when it drops a packet whose TTL reached zero.

?? What does `Destination host unreachable` mean compared with `Request timeout`?
Unreachable is an explicit ICMP error (a router or the last-hop router reports it, for instance when ARP for the host fails). A timeout means no answer came back, which may be a dropped packet, a firewall that silently discards, or a host that does not reply.

?? Why should you not block all ICMP?
It carries path MTU discovery, error reporting and (in IPv6) neighbour discovery. Blocking it causes hangs and breaks IPv6.
:::

::: resources
- Video: [Traceroute (tracert) explained (PowerCert)](https://www.youtube.com/watch?v=up3bcBLZS74) · animated walk through TTL and time-exceeded replies
- Video: [Looking at ARP and ping packets (Ben Eater)](https://www.youtube.com/watch?v=xNbdeyEI-nE) · ping seen at packet level
- Spec: [RFC 792: Internet Control Message Protocol](https://www.rfc-editor.org/rfc/rfc792) · the short original
- Article: [What is ICMP? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/ddos/glossary/internet-control-message-protocol-icmp/) · purpose and the attacks that abuse it
- Blog: [Julia Evans: tcpdump is amazing](https://jvns.ca/blog/2016/03/16/tcpdump-is-amazing/) · watch ICMP and other packets yourself with `tcpdump`
- Docs: [macOS `traceroute` man page](https://www.manpagez.com/man/8/traceroute/) · all options, including probe types
- Docs: [Linux `ping` man page](https://man7.org/linux/man-pages/man8/ping.8.html) · flags such as `-M do` for DF tests
:::

### How a router forwards: routing tables, longest-prefix match and next hops

::: plain
A router is a traffic policeman at a junction with a sign list: "Everything for the north goes left", "Everything for the town hall goes straight", "Everything else goes to the motorway". When a parcel arrives, he looks for the most specific line that matches the address, sends it that way, and never asks where the parcel ends up. Each router does only its small part, and the journey happens because every junction along the way does the same.
:::

**The decision.** A router (or any host) keeps a **routing table**: a list of destination prefixes, each with a **next hop** (the neighbouring router's address) and an outgoing interface. For each packet it takes the destination address and picks the matching route with the **longest prefix**. That is the rule that holds the Internet together. The steps:

1. Receive the frame, check the header.
2. Look up the destination in the table (the **FIB**, forwarding information base).
3. Decrement the TTL and fix the checksum (drop at zero, send ICMP time exceeded).
4. Find the next hop's MAC address (ARP or NDP) and rewrite the frame's addresses: **the MAC addresses change at every hop, the IP addresses do not** (except with NAT).
5. Send it out of the chosen interface.

**Reading a table.** On Linux, `ip route` prints it. In the containers described below, the client starts like this:

```text
default via 10.77.1.1 dev eth0 
10.77.1.0/24 dev eth0 proto kernel scope link src 10.77.1.2 
```

The second line is a **connected route**: the kernel adds it automatically because the interface has address `10.77.1.2/24`. "dev eth0 scope link" means the destination is reachable directly on that link, no gateway. The first line is the **default route**, `0.0.0.0/0`: anything not matched elsewhere goes `via` the gateway at `10.77.1.1`. Every host has this pair: "my own network is direct, everything else goes to the gateway."

On macOS, `netstat -rn -f inet` shows the same idea:

```text
Destination        Gateway            Flags               Netif Expire
default            192.168.1.1        UGScg                 en0       
127                127.0.0.1          UCS                   lo0       
169.254            link#11            UCS                   en0      !
192.168.1          link#11            UCS                   en0      !
```

(Rows for individual hosts were left out.) `link#11` means "directly on this link", the same as Linux's `scope link`. Flags: `U` up, `G` gateway, `C` cloning (per-host routes are created on demand), `S` static. The command `route -n get example.com` asks which route a given destination would use; its output listed `gateway: 192.168.1.1` and `interface: en0`.

**Longest-prefix match in a lab.** Here is a router container given overlapping routes on purpose. These are the `ip route show` output and the answers from `ip route get`, which asks the kernel "which route would you use for this destination?":

```bash
ip route add 10.0.0.0/8 via 10.77.1.2
ip route add 10.20.0.0/16 via 10.77.2.2
ip route add 10.20.30.0/24 dev eth0
ip route add 10.20.30.128/25 via 10.77.2.2 metric 50
ip route add 10.20.30.128/25 via 10.77.1.2 metric 100
ip route add unreachable 10.99.0.0/16
for d in 10.20.30.200 10.20.30.5 10.20.99.1 10.5.5.5 8.8.8.8 10.99.1.1; do ip route get $d 2>&1 | head -1; done
```

```text
10.20.30.200 via 10.77.2.2 dev eth1 src 10.77.2.3 uid 0 
10.20.30.5 dev eth0 src 10.77.1.3 uid 0 
10.20.99.1 via 10.77.2.2 dev eth1 src 10.77.2.3 uid 0 
10.5.5.5 via 10.77.1.2 dev eth0 src 10.77.1.3 uid 0 
8.8.8.8 via 10.77.1.1 dev eth0 src 10.77.1.3 uid 0 
RTNETLINK answers: No route to host
```

Read them like a router:

- `10.20.30.200` matches `/8`, `/16`, `/24` and `/25`. The `/25` is longest, so it wins, and among the two identical `/25` routes the lower **metric** (50) wins.
- `10.20.30.5` matches up to the `/24` (the `/25` starts at `.128`), so it goes directly out `eth0`.
- `10.20.99.1` matches `/8` and `/16`; the `/16` wins.
- `10.5.5.5` matches only the `/8`.
- `8.8.8.8` matches nothing specific, so it takes the default route.
- `10.99.1.1` hits the `unreachable` route, which returns an error immediately instead of forwarding.

Routes can also be `blackhole` (drop silently) or `prohibit`. They are useful for summarising and for stopping leaks.

**A router from containers.** Here is the small network used throughout the section. Two Docker networks, `10.77.1.0/24` and `10.77.2.0/24`, a client on the first, a server on the second, and a router container on both. The image only needs `iproute2` and `curl`; the author used the `kindest/node` image already on the machine.

```bash
docker network create --subnet 10.77.1.0/24 ip-neta
docker network create --subnet 10.77.2.0/24 ip-netb
IMG=kindest/node   # any small Linux image with ip, iptables and curl
docker run -d --name ip-srv --network ip-netb --cap-add NET_ADMIN --entrypoint sh $IMG -c 'sleep 600'
docker run -d --name ip-cli --network ip-neta --cap-add NET_ADMIN --entrypoint sh $IMG -c 'sleep 600'
docker run -d --name ip-rtr --network ip-neta --cap-add NET_ADMIN \
  --sysctl net.ipv4.ip_forward=1 --entrypoint sh $IMG -c 'sleep 600'
docker network connect ip-netb ip-rtr
```

Docker gave the containers these addresses: `ip-cli` 10.77.1.2, `ip-rtr` 10.77.1.3 and 10.77.2.3, `ip-srv` 10.77.2.2. Each container's default gateway is Docker's own bridge (`.1`), which does not forward between the two networks, so at first the client cannot reach the server: `curl -sS -m 3 http://10.77.2.2:8080/` timed out (`curl: (28) Connection timed out after 3010 milliseconds`). Point both ends at the router:

```bash
docker exec ip-cli ip route replace default via 10.77.1.3
docker exec ip-srv ip route replace default via 10.77.2.3
docker exec ip-cli ip route get 10.77.2.2
docker exec ip-cli curl -sS -m 3 http://10.77.2.2:8080/
```

```text
10.77.2.2 via 10.77.1.3 dev eth0 src 10.77.1.2 uid 0 
    cache 
curl: (7) Failed to connect to 10.77.2.2 port 8080 after 0 ms: Could not connect to server
```

Now the result is `Connection refused`, immediately: the SYN reached the server through the router, and the server's kernel answered with a TCP reset because nothing listens on 8080. The path works. (No web server was needed for the test; the reset is proof.) To see the TTL change, the server counted arriving packets with `iptables -A INPUT -p tcp --dport 8080 -m ttl --ttl-eq 63` and a second rule for 64. After one attempt, the TTL 63 rule showed `1 60` (one packet, 60 bytes) and the TTL 64 rule showed 0: Linux starts packets at TTL 64 and the router subtracted one.

> **Pitfall:** A machine only forwards packets for other machines if forwarding is on: `sysctl net.ipv4.ip_forward=1` on Linux (off by default on hosts, on in the router container above). Without it, the machine receives transit packets and drops them. Return routes matter too: the server needed a route back to `10.77.1.0/24` via the router, and a missing return route is the most common reason for "packets go out but nothing comes back".

> **Tip:** Use `ip route get <address>` before guessing. It answers "which route, which gateway, which source address would be used?" exactly as the kernel will decide. On a Mac use `route -n get <address>`.

::: deeper
**Tie-breaking.** Order of decisions: (1) longest prefix, (2) for equal prefixes, the route source's trustworthiness (Cisco calls it **administrative distance**: connected 0, static 1, eBGP 20, OSPF 110, RIP 120; Linux uses the route's protocol and **metric**), (3) the lowest metric. Equal-cost routes can be used together (**ECMP**), spreading flows by hashing the five-tuple so that packets of one connection stay in order.

**Forwarding and control plane.** Routers separate the **control plane** (running protocols, building the RIB, routing information base) from the **data plane** (forwarding at line rate from the FIB, often in hardware tables called TCAM). Packets that need the control plane (ICMP to the router, routing protocol packets) are slow-pathed, which is why pinging a router shows odd latency.

**Reverse path filtering.** Linux's `rp_filter` drops packets whose source address would not be routed back out of the interface they arrived on. It stops spoofed sources but breaks legitimate asymmetric paths on multi-homed machines.

**Redirects and ARP.** Before sending to a next hop, the router needs its MAC address: ARP on IPv4, Neighbour Discovery on IPv6. If the next hop does not answer ARP, the sender reports "host unreachable".

**Clouds.** In Google Cloud, VPC routes are a distributed, software-defined table: the most specific destination wins, and among equal prefixes the lower priority number wins (default 1000). Custom routes can point to VMs, VPN tunnels or internal load balancers. There is no router to log in to, but the logic is the same.

> **Interview:** "Two routes match a destination: `10.0.0.0/8` and `10.1.0.0/16`. Which is used, and why?" The `/16`. Routers choose the longest (most specific) matching prefix. The shorter route only applies to destinations the longer one does not cover. That is also how a hijacker or a more specific internal route overrides a general one.

> **Interview:** "What changes in a packet as it crosses a router?" The TTL goes down by one, the header checksum changes, and the Ethernet frame is rebuilt with the router's MAC as source and the next hop's MAC as destination. The IP source and destination stay the same, unless NAT rewrites them.
:::

::: check
?? A host has routes `10.0.0.0/16 dev eth0`, `10.0.5.0/24 via 10.0.0.1` and `default via 10.0.0.254`. Where does a packet for `10.0.5.9` go?
To `10.0.0.1`. Both the `/16` and the `/24` match, and the `/24` is more specific.

?? What is in the routing table before you add any routes to a newly configured interface `10.77.1.2/24`?
Only the connected route `10.77.1.0/24 dev eth0`, added by the kernel when the address is configured, plus a default route if a gateway was configured or learned.

?? Packets leave the client, cross the router and reach the server, but the client shows nothing coming back. Name two causes.
A missing return route (the server has no route to the client's network, or points its default gateway elsewhere), and a firewall or NAT rule dropping replies. Asymmetric paths with reverse-path filtering can also drop them.
:::

::: resources
- Video: [Hop-by-hop routing (Ben Eater)](https://www.youtube.com/watch?v=VWJ8GmYnjTs) · routing tables and next hops built up from scratch
- Video: [4.1 Introduction to the network layer (Jim Kurose)](https://www.youtube.com/watch?v=olbr3WZwrdU) · forwarding versus routing, from the textbook author
- Video: [Route precedence: how does a router choose a path? (Practical Networking)](https://www.youtube.com/watch?v=PDcwijVC4XE) · prefix length, then distance, then metric
- Docs: [`ip-route` man page](https://man7.org/linux/man-pages/man8/ip-route.8.html) · every route type and option
- Article: [Container networking is simple (iximiuz)](https://iximiuz.com/en/posts/container-networking-is-simple/) · build routers from namespaces and bridges on your own Linux
- Docs: [Linux ip-sysctl reference](https://www.kernel.org/doc/html/latest/networking/ip-sysctl.html) · `ip_forward`, `rp_filter` and every other knob
- Docs: [Google Cloud VPC routes](https://cloud.google.com/vpc/docs/routes) · route selection order in a cloud network
:::

### Static routes, default gateways and policy routing

::: plain
A static route is a hand-written direction on a signpost: "For the harbour, go via the bridge." It does not change unless a person changes it. That is perfect for small, stable networks and for special cases, and poor when roads close, because the sign keeps pointing at the closed bridge. Policy routing adds a second rule book: instead of looking only at where the parcel is going, you also look at who sent it, and choose a different road for them.
:::

**The default gateway.** The simplest route of all: `default via <router>`. A host with one interface and one gateway needs nothing else. Usually DHCP sets it (the router option you saw in the lease). If a host has a wrong or missing gateway it can talk to its own subnet but nothing else: the classic "I can ping the neighbour but not the Internet".

**Static routes.** When a network sits behind a router other than the default gateway, you add an explicit route. On Linux:

```bash
ip route add 10.20.0.0/16 via 10.77.1.3          # reach that network through this router
ip route add 192.0.2.0/24 dev eth0               # directly attached, no gateway
ip route replace default via 10.77.1.3           # change the default gateway
ip route del 10.20.0.0/16
```

On macOS the equivalent is `sudo route -n add -net 10.20.0.0/16 192.168.1.1`. Routes added this way disappear at reboot unless written into the system's network configuration (netplan, NetworkManager, or the cloud image's configuration).

Where static routes are the right tool:

- A small office with one or two routers, or a lab.
- Stub networks with one way out, where the default route is enough.
- VPN and cloud connections, for example a route telling the VPC that an on-premises range is reached through a VPN tunnel.
- **Floating static routes**: a backup route with a higher metric that is used only when the primary route disappears, for example an LTE link behind a fibre link.
- **Null routes** (`blackhole`) to absorb traffic for a prefix, for aggregation or a quick block.

Static routes scale badly: every change has to be made by hand on every router, and nothing notices a failed next hop unless you add monitoring or a tracking mechanism (BFD, IP SLA).

**Multi-homed hosts.** A machine with two interfaces (for example a database server with a public network and a management network, or a laptop on Wi-Fi and a VPN) must decide which way traffic leaves. With one default gateway and one routing table, everything not on a directly attached network leaves by the default route. Connections to the second network's gateway from outside then get answers sent out of the wrong interface, and the replies are dropped by a stateful firewall or reverse path filtering. That is **asymmetric routing**: the request arrived one way and the reply left another.

**Policy routing.** On Linux you can have several routing tables and rules that choose which table to use, based on source address, incoming interface, firewall mark or other fields. In the router container, this sequence sends anything from the client `10.77.1.2` out through the server-side path by a separate table:

```bash
ip route add default via 10.77.2.2 table 100
ip rule add from 10.77.1.2 lookup 100 priority 1000
ip rule show
```

```text
0:	from all lookup local
1000:	from 10.77.1.2 lookup 100
32766:	from all lookup main
32767:	from all lookup default
```

Rules are evaluated in priority order (lowest number first); the first rule that matches picks the table. The default three rules are `local` (addresses of this machine, priority 0), `main` (the normal table, 32766) and `default`. `ip route get` now shows the effect, because the answer depends on the source:

```bash
ip route get 8.8.8.8 from 10.77.1.2 iif eth0
ip route get 8.8.8.8
```

```text
8.8.8.8 from 10.77.1.2 via 10.77.2.2 dev eth1 table 100 
    cache iif eth0 
8.8.8.8 via 10.77.1.1 dev eth0 src 10.77.1.3 uid 0 
    cache 
```

Traffic from the client goes via table 100 and the server side; traffic originating on the router itself still uses the main table. The standard fix for the multi-homed server above is exactly this: one table per interface, and a rule "from the address of interface B, use table B".

**Cloud routes and VPNs.** In Google Cloud, a route has a destination range, a next hop and a priority. You create static routes to send a range through a VPN tunnel or an appliance VM. Cloud Router uses BGP to learn on-premises ranges dynamically, which avoids keeping static lists in sync.

> **Pitfall:** Two interfaces in the same subnet (or two gateways in the main table) cause unpredictable results: routes with the same prefix and metric are tie-broken by order. Give one a worse metric, or use separate tables.

> **Pitfall:** `ip route add` changes live routing and vanishes on reboot. Test with it, then persist it with the system's own configuration tool. Doing it over SSH on the interface you are connected through can cut you off: add the new route first, remove the old one after.

::: deeper
**Administrative distance and metrics.** On Cisco-style routers, static routes have distance 1 by default, so they beat dynamic routes (OSPF 110). A floating static route sets a distance above the dynamic protocol's (for example 200) so that it applies only when the dynamic route is gone. On Linux a lower metric wins among routes to the same prefix.

**ECMP.** Adding two routes to the same prefix with `nexthop` entries (`ip route add 10.0.0.0/8 nexthop via A nexthop via B`) gives equal-cost multipath: flows are hashed over both. Asymmetric hashing can reorder packets if the hash ignores ports; Linux has a `fib_multipath_hash_policy` setting to choose which fields to hash.

**Source-based routing in the cloud.** A VM with multiple network interfaces on different VPCs needs policy routing inside the guest: the cloud does not decide which interface the guest uses for outgoing packets. Check your image's documentation for how secondary interfaces are configured, and verify with `ip rule` and `ip route get`.

**Return traffic and stateful firewalls.** A stateful firewall sees the first packet of a connection and expects the replies to pass back through the same firewall. If the return path bypasses it (asymmetric routing), the replies are dropped as "invalid". In cloud VPCs the fabric is stateful on the host, so the issue shows up with appliances and on-premises firewalls.

> **Interview:** "What is asymmetric routing and why does it hurt?" The forward and return paths differ. It is normal on the Internet, but it breaks stateful devices that must see both directions (firewalls, NAT, load balancers), and reverse-path filtering drops packets whose source does not match the arrival interface. Fix it by making both directions traverse the same device, by policy routing on multi-homed hosts, or by relaxing the filters knowingly.

> **Interview:** "When would you use a floating static route?" As a backup path that should apply only when the primary route (static or learned) is gone, for example a 4G link behind a fibre link. It has the same prefix but a higher metric or distance, so it stays out of the table until the primary disappears.
:::

::: check
?? A server has interfaces on `10.0.0.0/24` and `192.168.5.0/24` and one default gateway on the first. Clients on the second network connect but never get replies. Why?
Replies go out through the default gateway on the first interface, so the path back is asymmetric and the client's network or a firewall drops them. Fix with a policy rule and a separate route table for the second interface, or a static route for that client network.

?? What is the difference between `ip route add default via X` and `ip route add 10.5.0.0/16 via X`?
The first catches every destination not matched by a more specific route. The second affects only destinations in `10.5.0.0/16`, and wins over the default for them because it is more specific.

?? What happens to routes added with `ip route add` after a reboot?
They are gone. They live in the running kernel only, and must be stored in the system's network configuration to persist.
:::

::: resources
- Video: [Free CCNA: Static Routing (Jeremy's IT Lab)](https://www.youtube.com/watch?v=YCv4-_sMvYE) · static and default routes, then floating routes in the lab video
- Video: [Linux IP routing basics: routes, tables and policy-based routing](https://www.youtube.com/watch?v=zstdOS_6ajY) · `ip rule` and multiple tables explained
- Docs: [`ip-rule` man page](https://man7.org/linux/man-pages/man8/ip-rule.8.html) · the syntax for policy rules
- Docs: [Linux Advanced Routing & Traffic Control HOWTO](https://lartc.org/howto/) · the classic guide to `ip rule`, multiple uplinks and `tc`
- Article: [Arch Wiki: Network configuration](https://wiki.archlinux.org/title/Network_configuration) · static addresses, routes and making them persistent
- Docs: [Google Cloud: Routes overview](https://cloud.google.com/vpc/docs/routes) · static, dynamic and policy-based routes in VPC
- Docs: [Google Cloud Router overview](https://cloud.google.com/network-connectivity/docs/router/concepts/overview) · dynamic routing between a VPC and on-premises by BGP
:::

### Dynamic routing: distance vector, link state, RIP and OSPF

::: plain
Static routes are like giving every driver a printed map that never updates. Dynamic routing is like every junction's policeman phoning his neighbours: "I can reach the harbour in 3 minutes", "I just lost the bridge". The information spreads, everyone's signs update themselves, and when a road closes the traffic finds another way. The two big styles differ in what the policemen say. In **distance vector** they only tell neighbours their own distances ("rumour"). In **link state** every policeman tells everyone exactly which roads he has, and everyone then draws the same full map and works out the best route alone.
:::

**Why routers talk to each other.** In a network with many routers and redundant links, hand-written routes are too many and too slow to fix when a link fails. A **dynamic routing protocol** lets routers discover neighbours, exchange reachability information, compute the best path and react to failures. The time until every router agrees again after a change is the **convergence time**. Protocols that run inside one organisation are **interior gateway protocols** (IGPs: RIP, OSPF, IS-IS, EIGRP). The one between organisations is BGP, which is the next topic.

**Distance vector.** Each router knows only its directly connected networks and its neighbours. It periodically sends its table ("I can reach network X at cost 3") to neighbours. A router that hears this adds the cost of the link to that neighbour, and keeps the route if it is better than what it has. This is the **Bellman-Ford** algorithm spread across the network. Here is a toy run: five routers A to E, link costs `A-B 1, B-C 2, A-D 4, C-D 1, D-E 3, C-E 10`. Each round, every router reads its neighbours' previous tables. The listing shows what A knows after each round (from a 30-line Python script):

```text
round 1: A's table {'A': 0, 'B': 1, 'D': 4}
round 2: A's table {'A': 0, 'B': 1, 'C': 3, 'D': 4, 'E': 7}
round 3: A's table {'A': 0, 'B': 1, 'C': 3, 'D': 4, 'E': 7}
converged: no change in round 4
A next hops: {'B': 'B', 'D': 'D', 'C': 'B', 'E': 'D'}
```

A learned about C (cost 3 through B) and E (cost 7 through D) only after its neighbours had learned them. Information travels one hop per round, which is why distance vector converges slowly in big networks, and why the algorithm works with partial knowledge ("routing by rumour"): a router does not know the path, only which neighbour to use.

**The classic flaw: counting to infinity.** Suppose A, B, C are in a line, and the link B-C fails. A still believes "C is 2 away, via B". B asks A, and hears that A can reach C at 2, so B decides C is 3 away (via A), which then raises A's view to 4 and so on. The simulation prints the endless climb:

```text
B-C fails. A believes 2, B has lost C.
step 1: B hears from A  -> A says  2, B says  3
step 2: A hears from B  -> A says  4, B says  3
step 3: B hears from A  -> A says  4, B says  5
step 4: A hears from B  -> A says  6, B says  5
step 5: B hears from A  -> A says  6, B says  7
step 6: A hears from B  -> A says  8, B says  7
```

Protocols cap this with a maximum: **RIP** (Routing Information Protocol) treats a hop count of **16 as infinity**, so a network more than 15 hops away is unreachable. It also uses **split horizon** (do not advertise a route back out of the interface you learned it on), **route poisoning** (advertise a dead route with cost 16) and hold-down timers.

**RIP in one paragraph.** RIP (RIPv2, RFC 2453) uses hop count as the metric, sends its table every 30 seconds to multicast `224.0.0.9` and is simple to configure. Its limits (15 hops, slow convergence, no awareness of bandwidth) mean it appears mainly in exams and small legacy networks.

**Link state.** Each router describes its own links ("I connect to B at cost 1 and to D at cost 4") in a **link-state advertisement** (LSA) and floods it to every router. All routers end up with the same **link-state database** (a complete map), and each runs **Dijkstra's shortest path first** algorithm on it, with itself as root. The same toy network gives the same shortest paths:

```text
A 0 A
B 1 A-B
C 3 A-B-C
D 4 A-D
E 7 A-D-E
```

These match the distance vector answers because both compute shortest paths; what differs is how they learn them and how quickly they react. Link state converges faster (a change is flooded immediately), has no counting to infinity, and lets each router see the full topology, at the cost of more memory and CPU.

**OSPF.** **Open Shortest Path First** (OSPFv2, RFC 2328; OSPFv3 for IPv6) is the common link-state IGP in enterprises. Key facts:

- It runs directly on IP (protocol number 89), using multicast `224.0.0.5` (all OSPF routers) and `224.0.0.6` (designated routers).
- Routers become neighbours by exchanging **Hello** packets (default every 10 seconds on broadcast networks; a neighbour is declared dead after 40 seconds without hellos), then synchronise their databases.
- The **cost** of a link is derived from its bandwidth (by default the reference bandwidth, 100 Mbit/s on many implementations, divided by the link speed). That makes 10-gigabit and 100-megabit links look the same unless you raise the reference bandwidth, a well-known trap.
- On shared segments (like Ethernet) a **designated router** (DR) and backup (BDR) are elected so that every router need not peer with every other.
- **Areas** keep the database small: the network is divided into areas, all connected to **area 0**, the backbone. Routers at the border (ABRs) summarise routes between areas. Different area types (stub, NSSA) limit what is injected.
- Routes are put in the table as they are computed: a link failure triggers fresh LSAs, a short delay, and a new Dijkstra run.

Other protocols: **IS-IS** (another link-state protocol, used by many large ISPs and data-centre fabrics), **EIGRP** (a Cisco protocol usually described as an advanced distance vector), and in modern data centres, BGP itself is often used as the fabric's routing protocol.

**Fast failure detection.** Hello timers are slow for modern needs. **BFD** (bidirectional forwarding detection) sends lightweight probes every few tens of milliseconds and tells the routing protocol immediately when a link dies.

> **Pitfall:** Distance vector protocols trust neighbours. A misconfigured or hostile router can advertise routes that attract traffic. Protect routing protocols with authentication and passive interfaces (do not send updates out of user-facing ports).

> **Tip:** When a link or route "flaps", the protocol's own log messages (neighbour up, down, or SPF run) tell you the time and cause. Frequent SPF runs mean an unstable link somewhere in the area.

::: deeper
**Split horizon with poison reverse** is the stronger variant: advertise the route back to the neighbour you learned it from, but with infinite cost, so the neighbour knows not to rely on you. It fixes two-router loops but not larger ones, hence the need for a maximum metric and timers.

**Convergence numbers.** RIP's updates come every 30 s, and a route is invalidated after 180 s without refresh. OSPF with default timers detects a dead neighbour in 40 s, unless BFD or fast hello timers are used; with tuned timers, convergence is sub-second. Precise figures vary by vendor and configuration, so check the implementation's documentation.

**LSA types.** In OSPFv2, type 1 (router LSA) and type 2 (network LSA) describe topology within an area; type 3 summarises routes between areas; type 5 carries external routes redistributed from another protocol; type 7 does the same inside NSSA areas. You need the names for interviews, not for everyday cloud work.

**Redistribution.** Routers can inject routes learned from one protocol into another (for example static into OSPF, or BGP into OSPF). It is powerful and dangerous: mismatched metrics cause loops, and two redistribution points can feed each other's routes back. Use route tags and filters.

**Where a data engineer meets this.** In the cloud you rarely run OSPF, but the ideas return: Google Cloud Router speaks BGP to your on-premises routers, Kubernetes CNI plugins such as Calico can use BGP to advertise pod ranges, and data-centre spine-leaf fabrics often run eBGP. Knowing convergence and failure detection helps read incident reports.

> **Interview:** "Distance vector versus link state?" Distance vector routers share their routing table (distances) only with neighbours and learn paths second-hand, so they converge slowly and can count to infinity; RIP is the example. Link-state routers flood their own link information to all routers so everyone builds the same map and runs Dijkstra; OSPF and IS-IS are examples. Link state converges faster and scales better, with more CPU and memory used.

> **Interview:** "Why does OSPF have areas?" To keep databases and SPF calculations small and to contain the impact of changes. A link flap in one area triggers SPF only in that area, and area border routers summarise routes towards area 0, which keeps routing tables small in large networks.
:::

::: check
?? What metric does RIP use and what is its maximum?
Hop count; a route of 16 hops means unreachable, so the longest usable path is 15 hops.

?? Which algorithm does a link-state router run on its link-state database?
Dijkstra's shortest path first algorithm, with itself as the source.

?? What is the "count to infinity" problem and one way to limit it?
In distance vector routing, after a failure routers keep feeding each other stale, slowly increasing distances to an unreachable destination. Limiting the maximum metric (RIP uses 16), split horizon with poison reverse and hold-down timers all reduce it.
:::

::: resources
- Video: [4.4 Routing algorithms and OSPF (Jim Kurose)](https://www.youtube.com/watch?v=iUQmn3nNjaI) · the textbook author on OSPF
- Video: [OSPF area types (Practical Networking)](https://www.youtube.com/watch?v=78x7_7og9XA) · stub, NSSA and totally stubby areas explained clearly
- Video: [Free CCNA: OSPF Part 1 (Jeremy's IT Lab)](https://www.youtube.com/watch?v=pvuaoJ9YzoI) · a full lesson with labs
- Video: [Distance vector routing algorithm (Gate Smashers)](https://www.youtube.com/watch?v=5ZuP5qjbKSI) · worked examples of the tables
- Spec: [RFC 2328: OSPF version 2](https://www.rfc-editor.org/rfc/rfc2328) · the full protocol (long; skim the introduction and section 4)
- Spec: [RFC 2453: RIP version 2](https://www.rfc-editor.org/rfc/rfc2453) · short and readable
- Article: [Computer Networking: A Top-Down Approach, companion site](https://gaia.cs.umass.edu/kurose_ross/) · chapter 5 slides and interactive exercises on routing
:::

### BGP and how the Internet finds paths

::: plain
The Internet is not one network but about a hundred thousand independently run ones (phone companies, universities, clouds, content providers), each with its own rules. They need a way to say to each other: "I can get you to these addresses, and here is the list of networks the parcel passes through." The **Border Gateway Protocol** is that conversation. It is less like a map and more like neighbours swapping postcodes and rumours: each network tells its neighbours "I can reach these addresses", passes on what it heard from others, and chooses the route that suits its own business deals, not necessarily the shortest one.
:::

**Autonomous systems.** An **autonomous system** (AS) is a network (or group of networks) under one administrative control with a common routing policy. Each has a globally unique **AS number** (ASN), for example AS13335 (Cloudflare) or AS15169 (Google). BGP (version 4, RFC 4271) is the only protocol used between ASes. It runs over TCP port 179 between two routers called **peers** or neighbours, and exchanges **prefixes** with **path attributes**.

You can look at real data with DNS queries to the Team Cymru service, which maps an address to the prefix and AS that announce it (a harmless public lookup):

```bash
dig +short TXT 1.1.1.1.origin.asn.cymru.com
dig +short TXT AS13335.asn.cymru.com
dig +short TXT 8.8.8.8.origin.asn.cymru.com
```

```text
"13335 | 1.1.1.0/24 | AU | apnic | 2011-08-11"
"13335 | US | arin | 2010-07-14 | CLOUDFLARENET - Cloudflare, Inc., US"
"15169 | 8.8.8.0/24 | US | arin | 2023-12-28"
```

So `1.1.1.1` is inside a `/24` announced by AS13335, and `8.8.8.8` by AS15169, which is Google. The country code is where the registry assigned the prefix, not where the servers are.

**What BGP carries.** Each announcement is "prefix X can be reached via this path": the **AS_PATH** is the list of ASes the announcement has crossed, newest first. A network that receives an announcement prepends its own ASN before passing it on. For example, a prefix originated by AS64500 and passed through AS64510 to you appears as `AS_PATH: 64510 64500`. The AS path gives two things: a rough distance (shorter is usually preferred) and **loop prevention** (a router discards an announcement that already contains its own ASN).

[[fig:ip_bgp]]

**Two kinds of session.** **eBGP** runs between routers in different ASes; **iBGP** runs between routers in the same AS so they share the routes learned at the edges. iBGP routers must not re-advertise to each other by default, so large networks use route reflectors.

**Choosing a path.** A router may hear the same prefix from several neighbours. BGP uses policy first and distance last. In simplified order, it prefers: the highest **LOCAL_PREF** (a value the operator sets inside an AS to express "use this provider first"), then the shortest AS path, then the lowest origin type, then the lowest **MED** (a hint from the neighbouring AS about which of its entry points to use), then eBGP over iBGP, then the lowest IGP cost to the next hop, and finally tie-breakers such as router ID. Because LOCAL_PREF comes before the AS path length, money and agreements decide routes more than geography does.

**Business relationships.** The shape of the Internet follows contracts:

- **Customer to provider** (transit): the customer pays to reach everywhere. The provider announces the customer's prefixes to everyone.
- **Peer to peer**: two networks exchange traffic for their own customers only, usually free, often at an **Internet exchange point** (IXP).
- A network should announce **its own and its customers'** prefixes to peers and providers, but never a prefix learned from one provider or peer to another provider or peer. Doing so is a **route leak**, because it turns the network into unpaid, unintended transit for traffic.

**The problem: BGP trusts what it is told.** By default, a neighbour's announcement is believed. There are two failure types:

- A **hijack**: an AS announces a prefix it does not own (or a more specific part of it). Because routers prefer the **longest prefix**, a more specific announcement wins everywhere it spreads, even if the legitimate owner has a better path. In the 2008 YouTube incident, Pakistan Telecom (AS17557) announced `208.65.153.0/24` while YouTube announced the larger `208.65.152.0/22`; the more specific one attracted YouTube's traffic until the announcement was withdrawn (RIPE NCC published the timeline). You can reproduce the principle in the router container from the forwarding topic: adding a `/24` route next to a `/16` pulled matching traffic to the `/24`'s next hop.
- A **route leak**: a legitimate route spreads beyond its intended audience, attracting traffic into a network that cannot carry it. In June 2024 Cloudflare reported that 1.1.1.1 was disrupted by a combination of a hijack of `1.1.1.1/32` and a leak of `1.1.1.0/24`, by two unrelated networks, even though the prefix was signed (RPKI).
- Not every outage is an attack: in October 2021 Facebook's own networks withdrew the routes to their DNS servers after a faulty configuration change, and their services vanished from the Internet for hours (Cloudflare's write-up shows the BGP updates).

**Defences.**

| Defence | What it does |
|---|---|
| **IRR filters** (Internet Routing Registry) | Providers build prefix lists from registered route objects for each customer. Old and often inaccurate, but widely used. |
| **RPKI and ROV** (RFC 6811) | The owner of a prefix signs a **ROA** (route origin authorisation): "AS X may originate this prefix, up to length N". Routers using route origin validation mark an announcement valid, invalid or not found, and drop invalids. It stops many mistakes and simple hijacks by the wrong origin, but not forged paths. |
| **Max-prefix limits** | Drop or shut the session when a neighbour sends far more prefixes than expected. |
| **ASPA** | A newer RPKI object in which an AS lists its authorised providers, making route leaks and forged paths detectable. Standardisation and deployment are still progressing; check current status. |
| **MANRS** | Industry programme of operator actions (filtering, anti-spoofing, coordination, validation). |
| **Monitoring** | Alerts when your prefixes are announced by a new origin. |

> **Pitfall:** Publishing a ROA with a maximum length too loose (or forgetting a more specific you announce) can make your own announcements "invalid" or leave room for forged more-specific ones. Set max length to exactly what you announce.

> **Tip:** For a cloud customer, BGP appears as **Cloud Router** (Google Cloud), Direct Connect gateways (AWS) and similar: you give your on-premises router an ASN, the cloud side learns your prefixes and you learn the VPC's. Private ASNs (64512 to 65534 for 16-bit numbers) are used for these private sessions.

::: deeper
**Scale and speed.** The global table holds on the order of a million IPv4 prefixes, which is why large routers need special memory for lookups, and why operators filter `/24` and shorter (a longer IPv4 prefix is usually dropped by others). BGP convergence after a failure takes seconds to minutes because updates propagate through rate-limited timers and path exploration, unlike an IGP's sub-second recovery.

**More attributes.** **Communities** are tags attached to routes to signal policy ("do not export to peers", "lower preference in Europe", "blackhole this prefix"). **Prepending** (repeating your own ASN in the path) makes a path look longer to steer inbound traffic away. Remotely triggered blackholing (RTBH) uses communities to drop DDoS traffic at the provider.

**Anycast depends on BGP** (next topic): the same prefix is announced from many places and routers send each user to the nearest announcement.

**Security beyond ROV.** BGPsec signs every hop of the AS path but has seen almost no deployment because of its cost. ASPA and other proposals aim at the leak problem at lower cost. Whatever the tool, all of them depend on operators actually publishing and enforcing data.

**Tools.** Public looking glasses and route collectors (RIPE RIS, RouteViews) show what the Internet saw; `bgp.he.net` and `bgp.tools` show prefixes per AS. This course does not run a BGP speaker on the practice machine, so no session output is shown.

> **Interview:** "How does the Internet decide how to reach a given IP?" Each AS announces the prefixes it owns to its neighbours with BGP, and those announcements spread with the AS path attached. Every router ends up with one best path per prefix, chosen by policy (LOCAL_PREF, often reflecting who is a customer, peer or provider), then shortest AS path, and the forwarding step uses longest-prefix match over these prefixes. There is no global map and no shortest-path computation.

> **Interview:** "What is a BGP hijack and how do you mitigate it?" An AS announces prefixes it does not own, or a more specific part of them, and traffic follows it because of longest-prefix matching. Mitigate by signing the prefixes with RPKI ROAs and getting upstreams to validate them (ROV), strict prefix filtering and max-prefix limits from customers, announcing your own most specific prefixes during an attack, and monitoring for unexpected origins.

> **Interview:** "Route leak versus hijack?" A hijack is an illegitimate origin announcing a prefix. A leak is a legitimate route re-advertised beyond its intended scope, such as a customer passing a provider's routes to another provider. Both cause traffic to take wrong or overloaded paths; ROV helps with the first, and ASPA and filtering with the second.
:::

::: check
?? What does the AS_PATH attribute contain and what is it used for?
The ordered list of ASNs an announcement has passed through. It is used to prefer shorter paths and to prevent loops (a router rejects a route that already contains its own ASN).

?? Why does announcing a more specific prefix attract traffic?
Forwarding uses longest-prefix match, so the route with the longer prefix always beats a shorter one covering the same addresses, regardless of which announcement was "first" or has the shorter AS path.

?? What does RPKI route origin validation protect against, and what does it not?
It lets routers check that the origin AS is authorised to announce a prefix (and within the allowed length), which stops many accidental and simple hijacks. It does not verify the whole path, so it cannot by itself stop route leaks or forged paths that keep the right origin.
:::

::: resources
- Video: [5.4 BGP: the Border Gateway Protocol (Jim Kurose)](https://www.youtube.com/watch?v=2rV4tJkP-CQ) · the textbook explanation, clear and short
- Video: [How Pakistan accidentally took down YouTube (Hop by Hop)](https://www.youtube.com/watch?v=h0oWG89pU6s) · the 2008 hijack in five minutes
- Blog: [Understanding how Facebook disappeared from the Internet (Cloudflare)](https://blog.cloudflare.com/october-2021-facebook-outage/) · the BGP updates seen from outside
- Blog: [Cloudflare 1.1.1.1 incident on June 27, 2024](https://blog.cloudflare.com/cloudflare-1111-incident-on-june-27-2024/) · a hijack and a leak, and why RPKI alone was not enough
- Article: [YouTube hijacking: a RIPE NCC RIS case study](https://www.ripe.net/about-us/news/youtube-hijacking-a-ripe-ncc-ris-case-study/) · the 2008 timeline with prefixes
- Article: [What is BGP? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/security/glossary/what-is-bgp/) · short introduction and BGP hijacking
- Spec: [RFC 4271: A Border Gateway Protocol 4](https://www.rfc-editor.org/rfc/rfc4271) · the protocol; section 9 is the decision process
:::

### Multicast, anycast and broadcast

::: plain
There are four ways to address a message. **Unicast** is a letter to one person. **Broadcast** is a shout across the whole room: everybody hears it, wanted or not. **Multicast** is a radio station: only the people who tuned in to that channel listen, and the sender transmits once. **Anycast** is a chain of shops with one phone number: you ring, and the nearest shop answers. The number is the same everywhere; who picks up depends on where you are calling from.
:::

**Unicast** is the normal case: one sender, one receiver. The other three exist to reach several receivers, or the nearest of several, efficiently.

**Broadcast.** A **limited broadcast** (`255.255.255.255`) reaches every host on the local network and is never forwarded by routers. A **directed broadcast** uses the subnet's last address, such as `192.168.1.255`, to reach every host of that subnet from outside; routers disable forwarding it by default, because it enables amplification attacks (smurf). Broadcast is how ARP asks "who has 192.168.1.5?" and how a DHCP client first speaks. Every host has to process every broadcast, so big flat networks slow down, which is one reason for subnetting. **IPv6 has no broadcast**; it uses multicast instead.

**Multicast.** One packet, sent to a **group address**, is delivered to all hosts that joined the group, and the network copies the packet only where the path splits. IPv4 multicast uses `224.0.0.0/4`:

| Address | Use |
|---|---|
| `224.0.0.1` | all hosts on this link |
| `224.0.0.2` | all routers on this link |
| `224.0.0.5` and `.6` | OSPF routers and designated routers |
| `224.0.0.251` | mDNS (Bonjour, `.local` names, AirPlay discovery) |
| `224.0.0.18` | VRRP (router failover) |
| `239.0.0.0/8` | administratively scoped: free to use inside an organisation |

Hosts join groups with **IGMP** (Internet Group Management Protocol; IGMPv3 is RFC 3376; IPv6 uses MLD). Switches with **IGMP snooping** send the traffic only to ports that joined. Routers build distribution trees with **PIM** (Protocol Independent Multicast). On Ethernet, a group address maps to a multicast MAC that starts `01:00:5e` and ends with the low 23 bits of the group address. Your Mac shows it for mDNS:

```bash
netstat -gn -f inet | sed -n '1,5p'
```

```text
Link-layer Multicast Group Memberships
Group               	Link-layer Address	Netif
1:80:c2:0:0:3       	<none>          	en3
1:80:c2:0:0:3       	<none>          	en4
1:0:5e:0:0:fb       	<none>          	en0
```

`1:0:5e:0:0:fb` is `01:00:5e:00:00:fb`: the multicast MAC of `224.0.0.251` (`0xfb` = 251). The other entries (`33:33:...`) are the IPv6 equivalents.

You can also use it from code. This short Python program joins the group `239.1.2.3` on the loopback interface, sends one datagram to the group and reads it back:

```python
import socket, struct
G, P = "239.1.2.3", 5007
rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
rx.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
rx.bind(("", P))
rx.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP,
              struct.pack("4s4s", socket.inet_aton(G), socket.inet_aton("127.0.0.1")))
rx.settimeout(2)
tx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
tx.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton("127.0.0.1"))
tx.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
tx.sendto(b"hello group", (G, P))
data, addr = rx.recvfrom(100)
print(data, "from", addr[0])
```

```text
b'hello group' from 127.0.0.1
```

(That works on a Mac without extra permissions. The group join is what tells the network "deliver this group to me". The TTL of 1 keeps the packet on the local link.)

Multicast is used for service discovery (mDNS, SSDP), routing protocols (OSPF), cluster heartbeats, and market data and IPTV inside controlled networks. Across the public Internet it is essentially unavailable, and public clouds generally do not offer multicast inside a VPC, so distributed systems that use it on-premises (some discovery and cluster protocols) need a unicast alternative in the cloud; check your provider's current documentation.

**Anycast.** The same IP address is announced from several places, and routing delivers each packet to the **topologically nearest** one. It is not a separate packet type: it is a routing trick, usually with BGP (several sites announce the same prefix) or inside an IGP. Uses: DNS root servers and public resolvers, CDNs, DDoS absorption (attack traffic is spread over many sites), and global load balancer addresses (Google Cloud's global external load balancers give one anycast address for all regions). You can see it answering. DNS servers can be asked for their identity with a `CHAOS`-class query, and different sites reply differently:

```bash
dig +short TXT id.server CH @1.1.1.1
dig +short TXT hostname.bind CH @k.root-servers.net
```

```text
"blr02"
"ns1.in-mai.k.ripe.net"
```

The first answer is a Cloudflare data-centre code as seen from this machine (`blr02`); someone elsewhere gets a different site for the same `1.1.1.1`. The second is an instance of root server K, named by the operator (RIPE NCC). Each server operator chooses how to answer such queries, so the format differs.

**The catch with anycast and TCP.** Routing can change mid-connection and send later packets to another site, which has no state for the connection and resets it. In practice routes are stable enough for short web and DNS exchanges, operators announce carefully, and long-lived connections use anycast only to find the nearest front door before handing off to a unicast address or a stateless protocol.

| | Sender | Receivers | Crosses routers | Typical use |
|---|---|---|---|---|
| Unicast | 1 | 1 | yes | everything normal |
| Broadcast | 1 | all on the link | no (limited) | ARP, DHCP discover |
| Multicast | 1 | group members | yes (with PIM) | mDNS, OSPF, IPTV |
| Anycast | many share one address | the nearest one | yes | DNS, CDN, global load balancers |

> **Pitfall:** Running a service that is discovered by multicast or broadcast (some cluster and discovery libraries do) in a cloud VPC, or across VLANs, silently finds nothing. Use explicit seed addresses or a discovery service.

> **Pitfall:** Enabling directed broadcast forwarding on a router lets outsiders send a packet that every host on your subnet answers to the victim: a reflection attack. It is off by default on modern equipment; keep it off.

::: deeper
**IPv6 multicast.** The scope is in the address: `ff02::` is link-local (for example `ff02::1` all nodes, `ff02::2` all routers), `ff05::` site-local, `ff0e::` global. Solicited-node groups `ff02::1:ffXX:XXXX` replace ARP broadcasts, so the IPv6 neighbour lookup wakes only the few hosts that share the last 24 bits.

**Multicast trees.** PIM sparse mode builds a shared tree around a rendezvous point (RP) and can switch to a shortest-path tree per source. Source-specific multicast (SSM, group range `232.0.0.0/8`) avoids the RP by naming both source and group. These details matter in media and finance networks, not in most data platforms.

**Anycast in DNS.** The root servers are 13 named services (A to M), but each is anycast from many sites, so far more than 13 machines answer. The same trick lets a resolver like `8.8.8.8` or `1.1.1.1` be fast almost everywhere.

> **Interview:** "What is anycast and how is it different from multicast?" Anycast gives many servers the same address and routing delivers each packet to one, the closest. Multicast delivers a copy to every member of a group. Anycast is used for resilience and latency (DNS, CDN), multicast for one-to-many distribution.

> **Interview:** "Why does IPv6 have no broadcast?" Broadcast makes every host process every packet. IPv6 uses multicast groups instead, so only interested hosts receive a message; for example neighbour discovery uses solicited-node multicast, and "all nodes" is the group `ff02::1`.
:::

::: check
?? Why are directed broadcasts disabled on routers by default?
A single packet to the broadcast address makes every host on that subnet reply to the (spoofed) source, which amplifies attacks (smurf).

?? How does a host receive multicast traffic for `239.1.2.3`?
It joins the group (IGMP, or the application's socket option `IP_ADD_MEMBERSHIP`), the network forwards that group's packets to its port, and its network card accepts the matching multicast MAC address.

?? How can one IP address like `1.1.1.1` be served from hundreds of places?
It is anycast: each site announces the same prefix by BGP, and every router on the Internet picks the nearest announcement, so users reach the closest site.
:::

::: resources
- Video: [Unicast, multicast, and broadcast (Professor Messer)](https://www.youtube.com/watch?v=J3W2BAoI3vI) · a short comparison for exams
- Video: [How one IP exists everywhere: anycast routing explained (ScaleKraft)](https://www.youtube.com/watch?v=I-tkFL9EDCQ) · anycast with BGP and CDN examples
- Article: [What is anycast? (Cloudflare Learning Center)](https://www.cloudflare.com/learning/cdn/glossary/anycast-network/) · how anycast networks route and absorb attacks
- Blog: [A brief primer on anycast (Cloudflare)](https://blog.cloudflare.com/a-brief-anycast-primer/) · the catch with TCP, and how CDNs handle it
- Spec: [RFC 4786: Operation of anycast services](https://www.rfc-editor.org/rfc/rfc4786) · operational guidance from the root-server world
- Spec: [RFC 5771: IANA guidelines for IPv4 multicast address assignments](https://www.rfc-editor.org/rfc/rfc5771) · what each multicast block is for
- Docs: [Python `socket` module](https://docs.python.org/3/library/socket.html) · the options used in the multicast example
:::

### Quality of service and traffic shaping

::: plain
A motorway has a fast lane for ambulances, and a toll booth that lets cars through at a steady rate so the road beyond is not flooded. **Quality of service** is the same idea for packets: when a link is busy, something must wait, and QoS decides whose packets jump the queue (a voice call) and whose wait (a big file copy). **Shaping** smooths traffic to a chosen rate before it enters a narrower road; **policing** simply throws away what exceeds the rate.
:::

**Why it matters.** Networks are cheap when they are mostly idle and painful when a link is full. Without any rules, packets queue first-come, first-served. A large transfer fills the queue and every small, delay-sensitive packet (a video call, a database query, a heartbeat) waits behind it. The extra delay caused by oversized queues is **bufferbloat**. QoS tools manage three things: **bandwidth** (who gets how much), **delay** and **jitter** (variation in delay), and **loss** (what is dropped first).

**Marking with DSCP.** The IP header's **DSCP** field (6 bits, RFC 2474) labels a packet's class. Routers configured to trust it apply a per-hop behaviour:

| Class | DSCP name (value) | Typical use |
|---|---|---|
| Default | CS0 or BE (0) | ordinary traffic |
| Expedited forwarding | EF (46) | voice: low delay, low loss |
| Assured forwarding | AF11 to AF43 | business classes with drop priorities |
| Class selector | CS1 (8), CS6 (48) | scavenger traffic, network control |

The packet header you built earlier used `b8` in the second byte: `0xb8` is binary `10111000`, which is DSCP `101110` = 46 (EF) followed by ECN bits `00`. The Linux firewall can set and match it. In the lab, the client marked its TCP traffic to port 8080 as EF, and the server counted:

```bash
# on the client
iptables -t mangle -A OUTPUT -p tcp --dport 8080 -j DSCP --set-dscp-class EF
iptables -t mangle -S OUTPUT
# on the server
iptables -A INPUT -p tcp --dport 8080 -m dscp --dscp-class EF
iptables -A INPUT -p tcp --dport 8080 -m dscp --dscp 0
```

```text
-P OUTPUT ACCEPT
-A OUTPUT -p tcp -m tcp --dport 8080 -j DSCP --set-dscp 0x2e
```

After one connection attempt from the client (through the router), the server's listing showed `1 60` on the rule `DSCP match 0x2e` and `0 0` on the rule for DSCP 0: the marking (0x2e is 46) survived the router hop. **On the public Internet you cannot rely on it:** many providers clear or ignore DSCP at their border. Marks work inside networks you control (a corporate WAN, a data centre) and in clouds that honour them where documented.

**Queues and schedulers.** When a link is congested, a **queueing discipline** (qdisc on Linux) decides the order: plain FIFO; strict priority queues (voice always first, which can starve others); weighted fair queueing, which shares bandwidth by weight; and smart queue managers such as **fq_codel** that keep queues short and fair between flows. On a Linux host, `tc qdisc show` lists them. In the container network, a single interface had this:

```bash
tc qdisc show dev eth0
```

```text
qdisc noqueue 0: root refcnt 2 
```

`noqueue` is a virtual interface that hands packets straight on. Physical network cards usually have a real queue discipline (often `fq_codel` or `mq`).

**Shaping with a token bucket.** A **token bucket** is the standard way to limit a rate while still allowing short bursts: tokens arrive at the chosen rate into a bucket of limited size; each packet needs tokens equal to its size; with an empty bucket the packet waits (shaping) or is dropped (policing). The bucket size sets the **burst**. Linux's `tc` implements it as `tbf`:

```bash
tc qdisc add dev eth1 root tbf rate 1mbit burst 10kb latency 50ms
tc qdisc show dev eth1
```

```text
qdisc tbf 8002: root refcnt 5 rate 1Mbit burst 10Kb lat 50ms 
```

The link is now limited to 1 Mbit/s with a 10 kB burst, and packets may wait at most 50 ms in the queue before being dropped. (The command worked in the container; no bulk transfer was run to measure throughput.)

**Emulating bad networks.** The `netem` queueing discipline adds delay, jitter, loss and reordering. It is the right tool to test how a service copes with latency. On the server container, a 100 ms delay:

```bash
tc qdisc add dev eth0 root netem delay 100ms
```

```text
total=0.110378
total=0.000217
```

The first number is the time (in seconds) for the client's `curl` to the server, whose outgoing interface had the delay, so the reset came back about 100 ms late; the second is the time to the router container, which was not delayed. Remove the rule with `tc qdisc del dev eth0 root`.

**Shaping versus policing.**

| | Shaping | Policing |
|---|---|---|
| Excess traffic | queued (delayed) | dropped or re-marked |
| Effect on TCP | smooth, fewer retransmissions | causes loss and sawtooth throughput |
| Where | at the egress, before a slower link | often at an ingress boundary |
| Needs a buffer | yes | no |

**Cloud notes.** Cloud providers enforce per-VM and per-flow bandwidth limits by machine type, and you generally cannot configure queues inside the VPC fabric. Limits show up as throttled throughput or retransmissions, not as queues you can tune. For shared links to on-premises (VPN, Interconnect), you shape egress at your own edge.

> **Pitfall:** QoS helps only at the point of congestion. Marking packets EF everywhere does nothing if the bottleneck link does not honour the mark, and "priority for everything" is no priority. Shape on the egress of the slowest link.

> **Tip:** On a home or office link that is saturated by uploads, apply a shaper slightly below the line rate (for example 90 to 95%) with fq_codel or CAKE. That moves the queue from the modem to your own router, where it is managed, and restores low latency.

::: deeper
**ECN.** Two bits of the same byte (explicit congestion notification, RFC 3168) let a router mark packets as "congested" instead of dropping them; TCP then slows down without losing data. Most modern stacks support it, with deployment varying by network.

**Traffic classes and models.** **IntServ** reserved resources per flow (RSVP) and did not scale; **DiffServ** (RFC 2474 and RFC 2475) marks classes and applies per-hop behaviours, and is what runs in practice. **Hierarchical token bucket** (`htb`) in Linux builds classes with guaranteed and borrowable rates. `ifb` devices let you shape incoming traffic by redirecting it through an egress qdisc.

**Latency under load.** A link at 100% utilisation with a large buffer adds as much delay as the buffer holds. A 1 MB buffer on a 10 Mbit/s link adds about 800 ms. Modern queue managers (CoDel, PIE, CAKE, fq_codel) measure queueing delay and drop packets early to keep it around a few milliseconds.

**Kubernetes and data tools.** Network policies do not give bandwidth control, but the CNI bandwidth plugin and some annotations can limit pod rates with `tbf`. Data pipelines copying large volumes across a WAN often set transfer rate limits (`rclone --bwlimit`, `gsutil` or `gcloud storage` throttles) so that they do not starve interactive traffic.

> **Interview:** "Shaping versus policing?" Shaping buffers excess traffic and sends it later at the allowed rate, which smooths bursts and works well with TCP but adds delay. Policing drops or re-marks excess packets immediately, using no buffer, and is blunter. Shape on the egress toward a slower link; police at a boundary where you must enforce a contract.

> **Interview:** "What is a token bucket?" A counter of tokens that refills at a fixed rate up to a maximum. Sending a packet consumes tokens equal to its size. If enough tokens are present, the packet goes immediately (so bursts up to the bucket size pass); otherwise it is delayed or dropped. The refill rate is the long-term rate, and the bucket size is the allowed burst.
:::

::: check
?? What does DSCP do, and why might it not survive the Internet?
It marks a packet's traffic class in the IP header so congested routers can treat it differently (for example EF for voice). Network operators often clear or ignore marks from other networks at their borders, so it is reliable only inside networks that agree to honour it.

?? What is bufferbloat?
Excessive queueing delay caused by large buffers on a congested link: throughput looks fine, but every packet waits in the queue, making interactive traffic slow. Active queue management (fq_codel, CAKE) and shaping slightly below line rate fix it.

?? What do the token bucket's rate and size control?
The rate is the sustained average throughput; the bucket size is the largest burst that can go out at line speed before the rate limit applies.
:::

::: resources
- Video: [QoS, DSCP and LLQ visually explained (Visual Net)](https://www.youtube.com/watch?v=ii7SxMSms80) · markings, classes and queues in seven minutes
- Video: [TC explained: Linux traffic control, qdiscs and netem (NovatronIT)](https://www.youtube.com/watch?v=jwAe8bP8Dp4) · quick Linux demo of `tc`
- Video: [Shaping Linux traffic with tc (octetz)](https://www.youtube.com/watch?v=Ylf4J736JIg) · a longer hands-on session
- Docs: [`tc` man page](https://man7.org/linux/man-pages/man8/tc.8.html) · the command reference; `tc-tbf` and `tc-netem` pages have details
- Article: [Bufferbloat.net: What is bufferbloat?](https://www.bufferbloat.net/projects/bloat/wiki/Introduction/) · the background and the fixes
- Spec: [RFC 2474: Definition of the DS field](https://www.rfc-editor.org/rfc/rfc2474) · DSCP values and per-hop behaviours
- Docs: [Linux Advanced Routing & Traffic Control HOWTO](https://lartc.org/howto/) · qdiscs, classes and filters with many examples
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Show my addresses (macOS / Linux) | `ifconfig en0` / `ip -br addr` |
| Show the routing table (macOS / Linux) | `netstat -rn -f inet` / `ip route` |
| Which route is used for a destination? | `route -n get 8.8.8.8` (macOS), `ip route get 8.8.8.8` (Linux) |
| Private IPv4 ranges | `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`; shared (CGNAT) `100.64.0.0/10` |
| Special ranges | loopback `127.0.0.0/8`, link-local `169.254.0.0/16`, multicast `224.0.0.0/4` |
| Addresses in a prefix | 2^(32 - prefix); usable hosts = that minus 2 |
| Block size trick | 256 minus the mask value in the interesting octet |
| Split a network | each extra prefix bit halves the block and doubles the count |
| IPv6 types | `fe80::/10` link-local, `fc00::/7` ULA, `2000::/3` global, `ff00::/8` multicast |
| DHCP steps | Discover, Offer, Request, Acknowledge; UDP 67 (server) and 68 (client); renew at 50% of the lease |
| Read your lease (macOS) | `ipconfig getpacket en0` |
| PAT | source NAT that also rewrites the port; table keyed by address and port |
| Port forward (Linux) | `iptables -t nat -A PREROUTING -p tcp --dport 9090 -j DNAT --to-destination 10.0.0.5:8080` |
| TTL and traceroute | each router subtracts 1; at 0 it sends ICMP time exceeded |
| Test path MTU (macOS / Linux) | `ping -D -s 1472 host` / `ping -M do -s 1472 host` |
| Route choice order | longest prefix, then distance or preference, then lowest metric |
| Routing protocols | RIP (hops, max 15), OSPF (link state, cost, areas), BGP (AS path and policy) |
| BGP lookups | `dig +short TXT <reversed-ip>.origin.asn.cymru.com` |
| Forwarding on (Linux) | `sysctl net.ipv4.ip_forward=1` |
| Policy routing | `ip rule add from 10.0.0.2 lookup 100` plus `ip route add ... table 100` |
| Rate limit or delay (Linux) | `tc qdisc add dev eth0 root tbf ...`, `tc qdisc add dev eth0 root netem delay 100ms` |

### Practice

::: try
**1. Subnetting drill.** Without a calculator, give the network address, broadcast address and number of usable hosts of `172.16.45.200/21`. Then carve `10.50.0.0/22` into four equal subnets and list them. Check both answers with Python's `ipaddress` module.
:::

?? Answer to 1
A /21 has a block size of 8 in the third octet (256 minus 248). The third octet 45 lies in the block that starts at 40, so the network is `172.16.40.0`, the broadcast is `172.16.47.255` and there are 2^11 - 2 = 2,046 usable hosts. A /22 split into four equal parts needs two more bits: `10.50.0.0/24`, `10.50.1.0/24`, `10.50.2.0/24` and `10.50.3.0/24`. To check:

```python
import ipaddress as ip
n = ip.ip_network("172.16.45.200/21", strict=False)
print(n, n.broadcast_address, n.num_addresses - 2)
print(list(ip.ip_network("10.50.0.0/22").subnets(new_prefix=24)))
```

```text
172.16.40.0/21 172.16.47.255 2046
[IPv4Network('10.50.0.0/24'), IPv4Network('10.50.1.0/24'), IPv4Network('10.50.2.0/24'), IPv4Network('10.50.3.0/24')]
```

::: try
**2. Which route wins?** A router has these routes: `0.0.0.0/0 via A`, `10.0.0.0/8 via B`, `10.1.0.0/16 via C`, `10.1.2.0/24 via D`, and a second `10.1.2.0/24 via E` with a higher metric. Where do packets for `10.1.2.9`, `10.1.9.9`, `10.9.9.9` and `192.0.2.1` go?
:::

?? Answer to 2
`10.1.2.9` goes to D: the `/24` is the longest match, and D has the better metric than E. `10.1.9.9` goes to C (`/16`). `10.9.9.9` goes to B (`/8`). `192.0.2.1` matches only the default route, so it goes to A. If D disappeared, E would take over for `10.1.2.0/24`, a floating backup.

::: try
**3. Interview task: "Instances in a private subnet cannot reach the Internet."** Design a checklist of what you would check, in order, for a VM in a cloud VPC with no external address that cannot download a package.
:::

?? A solution to 3
Work from the VM outwards. (1) Does it have an address and a default route (`ip addr`, `ip route`)? (2) Can it resolve names (`dig example.com`), or does DNS fail first? (3) Is there a VPC route for `0.0.0.0/0` whose next hop is the default Internet gateway, and does the VM have a way out: an external address, or a NAT gateway (Cloud NAT) covering its subnet? (4) Do egress firewall rules or security groups allow the port? (5) Is a network ACL or a firewall appliance in the path dropping it? (6) Is the NAT out of ports or addresses (check the NAT's metrics for dropped connections)? (7) Test with `curl -v` to separate timeout (dropped), reset (rejected) and TLS errors. For Google APIs specifically, Private Google Access avoids needing NAT at all. The key reasoning: a private VM has an RFC 1918 address, so without NAT the Internet cannot route replies to it.

::: try
**4. Build and test a two-network router.** Using Docker, create two networks, a client, a server and a router as in the forwarding topic. Prove (a) the client cannot reach the server before the routes exist, (b) it can after, using the `Connection refused` reset as evidence, and (c) after adding a MASQUERADE rule the server sees the router's address as the source. Clean up everything afterwards.
:::

?? A solution to 4
Commands (the image needs `ip`, `iptables` and `curl`; replace `IMG`):

```bash
IMG=kindest/node
docker network create --subnet 10.77.1.0/24 ip-neta
docker network create --subnet 10.77.2.0/24 ip-netb
docker run -d --name ip-srv --network ip-netb --cap-add NET_ADMIN --entrypoint sh $IMG -c 'sleep 600'
docker run -d --name ip-cli --network ip-neta --cap-add NET_ADMIN --entrypoint sh $IMG -c 'sleep 600'
docker run -d --name ip-rtr --network ip-neta --cap-add NET_ADMIN --sysctl net.ipv4.ip_forward=1 --entrypoint sh $IMG -c 'sleep 600'
docker network connect ip-netb ip-rtr

docker exec ip-cli curl -sS -m 3 http://10.77.2.2:8080/     # (a) times out
docker exec ip-cli ip route replace default via 10.77.1.3
docker exec ip-srv ip route replace default via 10.77.2.3
docker exec ip-cli curl -sS -m 3 http://10.77.2.2:8080/     # (b) Connection refused
docker exec ip-rtr iptables -t nat -A POSTROUTING -s 10.77.1.0/24 -o eth1 -j MASQUERADE
docker exec ip-srv iptables -A INPUT -p tcp --dport 8080 -s 10.77.2.3
docker exec ip-cli curl -sS -m 3 http://10.77.2.2:8080/
docker exec ip-srv iptables -L INPUT -v -n                  # (c) the counter on 10.77.2.3 is 1

docker rm -f ip-cli ip-srv ip-rtr
docker network rm ip-neta ip-netb
```

When the author ran this, (a) printed `curl: (28) Connection timed out after 3010 milliseconds`, (b) printed `curl: (7) Failed to connect to 10.77.2.2 port 8080 after 0 ms: Could not connect to server`, and (c) showed one packet from `10.77.2.3` (the router) and none from `10.77.1.2` (the client). The timeout in (a) happens because Docker's own gateway for each network does not forward between the two networks, so the SYN is dropped. Without the return route on the server, (b) would also time out, because the replies would go to the wrong gateway.

::: try
**5. Explain an outage.** A colleague reads: "Users in one country cannot reach our API, while everyone else can. Our prefix `203.0.113.0/24` was also seen announced by an unknown AS." Explain the likely cause, how the traffic was attracted, and what you would put in place to prevent and detect it.
:::

?? A solution to 5
This matches a BGP hijack or leak. Another AS announced the same prefix or a more specific one; networks that heard it (topologically close to that AS, hence one country) prefer it because routers choose the longest prefix, or because its AS path or local preference looked better. Mitigation right now: announce more specific prefixes yourself (for example two `/25`s if you announced a `/24`; beware that most networks filter longer than `/24`), contact the offending AS and its upstreams, and ask your transit providers to filter it. Prevention: publish RPKI ROAs with an exact maximum length, make sure your upstreams do route origin validation, ask them to use IRR filters and max-prefix limits, and consider ASPA as it becomes available. Detection: subscribe to a BGP monitoring service that alerts on new origins for your prefixes, and watch public route collectors.

### What comes next

You can now read addresses and prefixes, subnet by hand, explain how a host gets its settings (DHCP, SLAAC), how NAT and PAT share addresses, what an IP packet carries, how routers choose paths, and how the Internet agrees on them with BGP. An IP packet still offers only a best-effort delivery: it can be lost, duplicated, reordered or delayed, and it does not say which program should receive it. The next section, **The transport layer: TCP, UDP and QUIC**, adds ports to find the right application, and for TCP adds the handshake, reliable ordered delivery, flow control and congestion control, plus UDP for fast unreliable messages and QUIC, which combines transport and encryption over UDP. Every problem you meet there, a slow transfer, a reset, a timeout under load, starts with the routes and packets you learned here.
