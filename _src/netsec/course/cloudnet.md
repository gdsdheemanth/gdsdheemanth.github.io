This section takes everything you learned about addresses, routes, firewalls and load balancers in the earlier sections and puts it on someone else's hardware. You already know how an IP packet finds its way (sections on IP, transport and network services); here you learn what a cloud provider does with those ideas, with Google Cloud as the main example because it is the cloud you use. It is written for a data engineer who builds pipelines on Google Cloud, runs containers and has been in meetings where someone says "the pods cannot reach Kafka" or "why is our egress bill so high?" and nobody could explain why.

**What you will be able to do afterwards**

- Design a Google Cloud VPC: pick subnet ranges that will never overlap, explain routes, Cloud NAT and Private Google Access, and recognise when Shared VPC is the right structure.
- Write and debug firewall rules (direction, priority, targets, statefulness) and explain why tags and service accounts behave differently.
- Choose between VPC peering, Cloud VPN, Cloud Interconnect and Private Service Connect, and explain why peering is not transitive.
- Name the Google Cloud load balancers, say which are proxies and which pass packets through, and explain what "global anycast front end" really means.
- Estimate the network part of a cloud bill, and spot the designs that silently move data across zones and regions.
- Describe what Docker and Kubernetes do to Linux networking (bridges, veth pairs, iptables, DNAT, CNI, kube-proxy, eBPF), and write a NetworkPolicy.
- Fix the classic data-platform mistakes: Kafka advertised listeners, Spark driver ports, private access to BigQuery and Cloud Storage.
- Talk sensibly about IPv6, dual-stack and address plans that span several clouds.

**The big picture.** A cloud network is the same packet-switching world you already know, but **virtualised and programmable**. There are no cables you can touch: the provider runs an overlay on top of its own physical network, and gives you API objects instead. A **VPC** (virtual private cloud) is your private address space and routing table. **Subnets** carve it up. **Firewall rules** filter traffic at each virtual machine (VM) network interface rather than at a central box. **Gateways** (internet gateway, Cloud NAT, VPN, Interconnect) connect it to the outside. Containers repeat the same pattern one level down, on a single host: a virtual bridge, virtual cables (veth pairs) and iptables rules. Kubernetes adds a third layer of addresses for pods and services. Everything in this section is a variation on one question: **which address is the packet going to, which route does it match, which rule lets it through, and what does the path cost?**

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Many commands in this section were run for real on a Mac with Docker (the containers and their addresses are throwaway test values). Google Cloud commands are shown but not run, because they need a billing project; I checked every flag against `gcloud ... --help`, and every fact about Google Cloud against the current documentation pages listed in the resources. Where a number comes from a pricing or limits page, the text says so, because those pages change.

## Cloud networks

Start with the cloud itself. The first topics cover the objects you will create in every project (VPCs, subnets, routes, NAT, firewall rules), how to join networks together, how public traffic enters, and what it all costs. The big mental shift from a data centre is that the network is **software-defined**: a route or a firewall rule is a line in an API, applied in seconds, with no device to log in to.

As you read, keep the earlier sections in mind. CIDR notation, private address ranges, NAT and stateful firewalls are not re-explained here; they are used. The new material is how Google Cloud names and scopes them.

[[fig:cloudnet_vpc]]

### Virtual private clouds: subnets, route tables, gateways and NAT on Google Cloud

::: plain
Think of a VPC as a private office building that you rent inside a huge shared skyscraper. The building has its own numbering for rooms (your IP addresses), its own internal corridors (routes) and its own front desk rules, and no other tenant can wander into it. Subnets are the floors: each floor belongs to one city (region) but the whole building is one organisation. If a room has no door to the street, staff can still order a courier service to go out for them (NAT) without anyone outside learning where the room is.
:::

**What a VPC is.** In Google Cloud a **VPC network** is a *global* resource: one VPC spans every region, and the routing table and firewall rules apply to all of it. A **subnet** is a *regional* resource: it belongs to one region (for example `europe-west1`) and has one or more IP ranges, and its zones all share that one range. This is different from some other clouds, where a VPC is regional and subnets are tied to a zone, so be careful when you compare them in interviews.

A VPC is created in **custom mode** (you create every subnet yourself, with ranges you choose) or **auto mode** (Google creates one `/20` subnet per region from `10.128.0.0/9`). Use custom mode for anything real: auto-mode ranges collide with your data centre and with every other auto-mode network, and two auto-mode networks cannot be peered at all.

**Reserved addresses.** Google Cloud reserves four addresses in every primary IPv4 subnet range: the network address, the default gateway (the second address), the second-to-last address (held for future use) and the broadcast address (the last one). A `/20` has 4,096 addresses and 4,092 usable ones. The smallest subnet is a `/29` (eight addresses). I checked this on the subnets documentation page.

**Plan ranges before you create anything.** Once resources use a range, you can expand it but not shrink or move it, and overlapping ranges block peering, VPN routes and Interconnect. The Python standard library can check a plan. Run this on any machine:

```python
import ipaddress as ip

subnets = {
    "prod-eu-app":   "10.10.0.0/20",
    "prod-eu-data":  "10.10.16.0/20",
    "prod-us-app":   "10.20.0.0/20",
    "dev-eu-app":    "10.30.0.0/22",
    "onprem":        "10.10.8.0/24",   # deliberately overlaps prod-eu-app
}
nets = {k: ip.ip_network(v) for k, v in subnets.items()}

for name, n in nets.items():
    usable = n.num_addresses - 4          # Google Cloud reserves 4 per primary range
    print(f"{name:14} {str(n):15} addresses={n.num_addresses:5} usable={usable}")

names = list(nets)
for i, a in enumerate(names):
    for b in names[i+1:]:
        if nets[a].overlaps(nets[b]):
            print("OVERLAP:", a, nets[a], "<->", b, nets[b])

n = nets["prod-eu-app"]
print("gateway:", n.network_address + 1, " last:", n.broadcast_address)
# Output:
# prod-eu-app    10.10.0.0/20    addresses= 4096 usable=4092
# prod-eu-data   10.10.16.0/20   addresses= 4096 usable=4092
# prod-us-app    10.20.0.0/20    addresses= 4096 usable=4092
# dev-eu-app     10.30.0.0/22    addresses= 1024 usable=1020
# onprem         10.10.8.0/24    addresses=  256 usable=252
# OVERLAP: prod-eu-app 10.10.0.0/20 <-> onprem 10.10.8.0/24
# gateway: 10.10.0.1  last: 10.10.15.255
```

**Routes.** Every VPC has a routing table of **routes**: a destination range plus a next hop. Google Cloud creates a **subnet route** for each subnet range automatically (so every subnet can reach every other subnet in the VPC, subject to firewall rules), and a **default route** `0.0.0.0/0` with the *default internet gateway* as next hop. You add **static routes** yourself (for example a next hop that is a firewall appliance VM) and **dynamic routes** arrive from a Cloud Router over BGP (the protocol that carries routes between networks). When several routes match, the most specific destination wins (longest prefix match, as in the IP section), exactly like a home router.

**Getting out without a public address.** A VM with only an internal address cannot use the internet gateway directly, because nothing on the internet can route a reply to `10.x.x.x`. Two services fix the two common cases:

- **Cloud NAT** gives outbound internet access to VMs with no external address. It is a managed, software NAT: no VM to patch, and it allows only *replies* to connections the VM started. It is configured on a **Cloud Router** in a region.
- **Private Google Access**, enabled per subnet, lets VMs with no external address reach Google APIs (Cloud Storage, BigQuery and so on) using Google's own addresses. No NAT and no internet needed.

The commands below create a custom VPC, one subnet with Private Google Access and a NAT. They are shown but not run (no billing project here); every flag was confirmed with `gcloud ... --help`.

```bash
gcloud compute networks create prod-vpc --subnet-mode=custom

gcloud compute networks subnets create prod-eu-app \
  --network=prod-vpc --region=europe-west1 \
  --range=10.10.0.0/20 --enable-private-ip-google-access

gcloud compute routers create eu-router --network=prod-vpc --region=europe-west1

gcloud compute routers nats create eu-nat \
  --router=eu-router --region=europe-west1 \
  --auto-allocate-nat-external-ips --nat-all-subnet-ip-ranges
```

**Shared VPC.** Large organisations use many Google Cloud *projects* (one per team or environment) but want one network team and one set of address ranges. With **Shared VPC**, a **host project** owns the VPC and its subnets, and **service projects** are attached to it and can place resources in selected subnets. Network and security administrators work in the host project; application teams create VMs in their own projects. It differs from peering: there is one network, not two joined ones.

> **Pitfall:** Overlapping ranges cannot be fixed by a flag later. If `10.0.0.0/8` is already used by your data centre and every team took a `/16` from it without asking, the eventual VPN will not route. Keep a single address register (even a spreadsheet or a Git file checked by a script like the one above) and allocate from it.

> **Tip:** Use a generous block per region and a small subnet per tier, but leave gaps. Expanding a subnet later is allowed if the new range does not collide with anything; a second subnet elsewhere is not the same thing.

::: deeper
**Routing details worth knowing.** Routes are global across the VPC for subnet routes, but dynamic routes learned from Cloud Router follow the VPC's **dynamic routing mode**: *regional* (learned routes apply only in the region of the router) or *global* (they apply in every region). The default for a new network is regional, so a VPN in Europe does not automatically serve VMs in the US unless you set `--bgp-routing-mode=global`. The documentation lists about a dozen steps for route selection; the practical order is: subnet routes first, then the most specific destination among static and dynamic routes, then priority, then equal-cost multipath.

**The gateway is not a machine.** The `.1` default gateway in a subnet does not answer ping and does not decrement TTL. There is no hop you can trace; the provider's virtual network just delivers the packet. That surprises people who run `traceroute` inside a VPC and see nothing.

**Cloud NAT port maths.** Each NAT external IP provides 64,512 usable TCP source ports and 64,512 UDP ports (ports 0 to 1023 are not used). Each VM gets a minimum number of ports (64 by default with static allocation). A NAT connection is identified by the destination IP, destination port and protocol, so one NAT port can be reused for connections to *different* destinations, but a VM that opens thousands of connections to the same destination (for example one API endpoint) can exhaust its ports even when the NAT IP has plenty. Closed connections hold the port for the TCP TIME_WAIT period. The fix is more minimum ports per VM, more NAT IPs, dynamic port allocation, or connection pooling in the client. Spark executors calling the same REST API at high concurrency are a classic victim.

> **Interview:** "Is a VPC regional or global in Google Cloud?" The VPC and its routes and firewall rules are global; subnets are regional. Because of that, VMs in different regions of the same VPC communicate over internal addresses with no peering or VPN, provided a firewall rule allows it.

> **Interview:** "A VM has no external IP. How does it reach the internet and Google APIs?" Internet: Cloud NAT on a Cloud Router. Google APIs: Private Google Access on the subnet (or a Private Service Connect endpoint for Google APIs). Without either, outbound connections fail.

**IPv6.** A subnet can be dual-stack (IPv4 plus IPv6) in a custom-mode VPC; the IPv6 details are in the last topic of this section.
:::

::: check
?? Why are there 4,092 usable addresses in a `/20` subnet on Google Cloud?
A `/20` has 4,096 addresses. Google Cloud reserves four in each primary IPv4 range: the network address, the default gateway, the second-to-last address and the broadcast address.

?? A VM with no external IP needs to download a package from the internet and read a Cloud Storage bucket. Which two features do you configure?
Cloud NAT (on a Cloud Router in the VM's region) for the package download, and Private Google Access on the subnet for Cloud Storage. With Private Google Access you do not need NAT for Google APIs.

?? What is the difference between Shared VPC and VPC peering?
Shared VPC is one network owned by a host project, with subnets shared to service projects, so everything uses one address plan and one set of rules. Peering joins two separate networks, each with its own rules and admins, and their ranges must not overlap.
:::

::: resources
- Docs: [VPC networks and subnets](https://docs.cloud.google.com/vpc/docs/subnets) · ranges, reserved addresses, IPv6, allowed ranges
- Docs: [Routes overview](https://docs.cloud.google.com/vpc/docs/routes) · route types and how a route is chosen
- Docs: [Shared VPC](https://docs.cloud.google.com/vpc/docs/shared-vpc) · host and service projects, roles, subnet sharing
- Docs: [Cloud NAT ports and addresses](https://docs.cloud.google.com/nat/docs/ports-and-addresses) · port counts, reuse and exhaustion
- Video: [Getting Started with VPC Networking and Google Compute Engine](https://www.youtube.com/watch?v=cJuCnRypcKE) · a walkthrough of creating networks and subnets
- Video: [Implement Private Google Access and Cloud NAT](https://www.youtube.com/watch?v=mjmS_e2Amls) · a hands-on lab session for private VMs
- Article: [Private Google Access](https://docs.cloud.google.com/vpc/docs/configure-private-google-access) · how it works and the private and restricted VIPs
:::

### Firewalls, security groups and network tags in the cloud

::: plain
A cloud firewall is a set of door rules that travel with each machine, like a bouncer standing at every individual room rather than only at the building entrance. The rules say who may come in or go out, and a rule can point at a *label* on a room ("web servers") instead of a room number. If you let a visitor in, the bouncer remembers them and lets them leave through the same door without asking again, because the reply is part of the same visit.
:::

**What it is.** A **VPC firewall rule** allows or denies traffic to or from VM network interfaces. It is enforced **at the VM**, in Google's virtual network, not on a central appliance, so traffic between two VMs in the same subnet is still filtered. Rules are **stateful**: if a connection is allowed in one direction, the reply packets are allowed automatically, and you cannot write a rule to block them. Google tracks the connection while at least one packet is seen every 10 minutes.

**The parts of a rule** (this is also what every cloud's "security group" looks like, in different words):

| Part | Meaning | Example |
|---|---|---|
| Direction | `INGRESS` (into the VM) or `EGRESS` (out of it) | `INGRESS` |
| Action | `allow` or `deny` | `allow` |
| Priority | 0 to 65,535, lower number wins; default 1000 | `1000` |
| Match | Protocol and ports, plus source (ingress) or destination (egress) ranges | `tcp:5432` from `10.10.0.0/20` |
| Target | Which VMs the rule applies to: all in the VPC, or by network tag or service account | tag `db` |

**Implied rules.** Every VPC has two rules you cannot delete: an implied **deny all ingress** and an implied **allow all egress**, both at the lowest priority. So the starting point is "nothing can get in, everything can get out". A network created as `default` also ships with pre-made ingress rules at priority 65534: allow all TCP, UDP and ICMP from `10.128.0.0/9`, plus SSH (22), RDP (3389) and ICMP from anywhere. A custom-mode network you create yourself has none of these, which is why a new VPC looks "broken" until you add rules.

**Priority and ties.** The highest-priority matching rule (lowest number) decides, regardless of how specific it is. If an `allow` and a `deny` have the same priority, the deny wins. The best practice is to leave gaps (100, 200, 300) so you can insert rules later.

**Targets: tags or service accounts.** A **network tag** is a free-text label on a VM (`web`, `db`). A rule with `--target-tags=db` applies to every VM carrying that tag. A **service account** target matches VMs running as a given service account. You cannot mix the two in one rule. The difference is about trust:

| Target | Who can change it | Good for |
|---|---|---|
| Network tag | Anyone who can edit the VM, even while it runs | Quick separation inside a trusted team |
| Service account | Needs permission to use the service account, and a VM restart to change | Real boundaries: "only the `etl` identity may reach the database" |

Tags are convenient but they are not an identity. Anyone who can add the `db-client` tag to their VM inherits that access. Service accounts tie firewall policy to IAM (the permissions section of the security part of this course).

```bash
# Shown, not run (needs a Google Cloud project). Flags checked with --help.
# Let the app tier reach Postgres in the data tier, and nothing else.
gcloud compute firewall-rules create allow-app-to-db \
  --network=prod-vpc --direction=INGRESS --priority=1000 \
  --allow=tcp:5432 \
  --source-service-accounts=app@PROJECT_ID.iam.gserviceaccount.com \
  --target-service-accounts=db@PROJECT_ID.iam.gserviceaccount.com
```

**See the behaviour with Linux.** You cannot run Google's firewall locally, but you can reproduce its logic (default deny in, allow return traffic, allow one source) with `iptables` in a container. The test below used two throwaway containers on a Docker network I created (`172.31.30.0/24`); the server runs a small HTTPS server from `openssl s_server`, and both clients use `curl`. Abridged (container creation and the certificate are omitted):

```bash
# on the server container, cloudnet-srv (172.31.30.10):
iptables -P INPUT DROP                                              # implied deny ingress
iptables -A INPUT -i lo -j ACCEPT
iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT   # stateful replies
iptables -A INPUT -p tcp -s 172.31.30.11 --dport 8443 -j ACCEPT          # the one allow rule

docker exec cloudnet-web   curl -sk --max-time 3 https://172.31.30.10:8443/index.html
docker exec cloudnet-other curl -sk --max-time 3 https://172.31.30.10:8443/index.html
docker exec cloudnet-srv iptables -L INPUT -v -n
# Output:
# db says hi                       <- from cloudnet-web (allowed source), exit 0
#                                  <- cloudnet-other prints nothing, curl exit 28 (timed out)
# Chain INPUT (policy DROP 3 packets, 180 bytes)
#  pkts bytes target  prot opt in  out  source         destination
#     0     0 ACCEPT  all  --  lo  *    0.0.0.0/0      0.0.0.0/0
#     9  2236 ACCEPT  all  --  *   *    0.0.0.0/0      0.0.0.0/0     ctstate RELATED,ESTABLISHED
#     1    60 ACCEPT  tcp  --  *   *    172.31.30.11   0.0.0.0/0     tcp dpt:8443
```

Read the counters: the single packet on the third rule is the first SYN (connection request) from the allowed client. Every later packet of that connection matched the `ESTABLISHED` rule, which is what statefulness means. The blocked client sent SYNs that fell through to the policy and were dropped silently: three of them here (retries), with no "connection refused" message. That is why a blocked cloud connection **hangs until it times out** instead of failing fast, and it is the first clue when debugging: a timeout usually means a firewall or route, a refusal means the port is closed on a reachable host.

> **Pitfall:** "My rule is allow, but it does not work." Check, in order: the direction (ingress or egress), the priority (a deny at a lower number wins), the target (is the tag on the VM? did the service account match?), the source range, and whether the OS firewall inside the VM also blocks it. Also remember rules apply per VPC: a rule in one VPC does not follow traffic into a peered VPC.

> **Tip:** Turn on firewall rules logging (`--enable-logging`) for the few rules that matter most (the allow rule to the database, a broad deny at the end). Logging every rule costs money and buries the signal.

::: deeper
**Layers of policy.** Besides VPC firewall rules, Google Cloud has **hierarchical firewall policies** attached to an organisation or folder, and network firewall policies attached to a VPC. The hierarchy lets a central security team write rules that project owners cannot override (for example "never allow SSH from the internet"), and a rule can also *delegate* a decision to the next level down. The evaluation order across these layers is documented on the "firewall rule evaluation" page; read it before designing an enterprise policy rather than relying on memory.

**Egress is open by default.** The implied allow egress rule means a compromised VM can send data anywhere. Data-sensitive environments add a broad low-priority egress deny plus explicit allows, often combined with Private Google Access and VPC Service Controls (a perimeter around Google APIs that stops data leaving the project by API calls).

**Statefulness limits.** For fragmented packets only the first return fragment is matched by connection tracking. Idle connections older than ten minutes without a packet lose their tracking entry, so a long-lived idle database connection can appear to "die" after a quiet period; enable TCP keepalives shorter than that.

**Other clouds.** AWS **security groups** are stateful, allow-only and attach to network interfaces; **network ACLs** are stateless and per-subnet (you must allow the reply ports yourself). Azure **NSGs** have priorities like Google's rules. In an interview, the useful contrast is stateful versus stateless, and allow-only versus allow-and-deny.

> **Interview:** "What does stateful mean for a cloud firewall?" It tracks connections: when a packet is allowed in one direction, the replies in the other direction are allowed without a separate rule. That is why you write one ingress rule for port 443 and never a rule for the ephemeral ports of the reply.

> **Interview:** "Would you use network tags or service accounts for firewall targets?" Service accounts for anything security-sensitive, because changing them needs IAM permission; tags for convenience where everyone with edit access to VMs is already trusted.
:::

::: check
?? A new custom-mode VPC has a VM, but you cannot SSH to it from the internet. Why?
Custom-mode networks only have the implied rules: deny all ingress and allow all egress. You must create an ingress allow rule for `tcp:22` with a suitable source range (better: use Identity-Aware Proxy ranges or a bastion, not `0.0.0.0/0`).

?? Two rules match a packet: `deny` at priority 900 and `allow` at priority 1000. What happens?
The deny wins, because the lower number has higher priority. If both had the same priority, the deny would still win.

?? A client connecting to a blocked port hangs for a minute and then times out. Why is it not refused immediately?
The firewall drops the packets silently instead of sending a reset, so the client waits and retries the SYN until its timeout. A quick "connection refused" means the host answered and nothing listens on that port.
:::

::: resources
- Docs: [VPC firewall rules](https://docs.cloud.google.com/firewall/docs/firewalls) · implied rules, priorities, statefulness, tags and service accounts
- Docs: [netfilter and iptables documentation](https://www.netfilter.org/documentation/) · how the Linux packet filter behind many firewalls works
- Article: [The Linux iptables tutorial by Oskar Andreasson](https://www.frozentux.net/iptables-tutorial/iptables-tutorial.html) · a long, classic explanation of chains, tables and connection tracking
- Video: [Stop Using GCP Firewall Rules Wrong (3 Critical Mistakes)](https://www.youtube.com/watch?v=fYXk_Kck074) · how Google Cloud evaluates rules and common mistakes
- Video: [How to use Network Tags for VMs in Google Cloud](https://www.youtube.com/watch?v=BaElRyC9bbM) · tags as rule targets
- Blog: [Julia Evans: how do firewalls and iptables work](https://jvns.ca/blog/2017/06/07/iptables-basics/) · the friendliest short introduction to iptables
- Docs: [AWS security groups compared with network ACLs](https://docs.aws.amazon.com/vpc/latest/userguide/infrastructure-security.html) · the same ideas in the other big cloud
:::

### Connecting networks in the cloud: peering, VPN, interconnect and Private Service Connect

::: plain
Imagine several offices that each have their own internal mail system. You can build a private tunnel along a public road (a VPN), rent a dedicated private road (Interconnect), open a door between two neighbouring buildings (peering), or install a single service hatch so that one office can use another's canteen without entering the rest of the building (Private Service Connect). Each choice has a different price, speed and set of rules about who can walk where.
:::

**The decision in one table.**

| Option | Connects | Path | Typical use | Key limit |
|---|---|---|---|---|
| **VPC Network Peering** | Two VPCs (same or different projects or organisations) | Google's internal network | Two teams' networks that need full private routing | No overlapping ranges; **not transitive** |
| **Cloud VPN (HA VPN)** | A VPC and an on-premises or other-cloud network | Encrypted IPsec tunnels over the internet | Quick hybrid link, backup path | Bandwidth per tunnel is limited; needs BGP via Cloud Router |
| **Cloud Interconnect** | A VPC and your data centre | Dedicated or partner-provided private circuit | Steady high bandwidth, low and predictable latency | Setup time and cost; not encrypted by default |
| **Private Service Connect (PSC)** | A consumer VPC and a *service* (Google API or a producer's service) | One internal IP in the consumer VPC | Consuming SaaS or shared services without merging networks | One-way, service-level, not general routing |

**VPC Network Peering.** Two VPCs exchange their subnet routes and then VMs talk over internal addresses. The rules to memorise, all checked on Google's peering page: no subnet range may exactly match, contain or lie inside a range in the other network; firewall rules are **not** exchanged (each side controls its own ingress); internal DNS names of one network do not resolve in the other unless you add Cloud DNS peering; and custom static or dynamic routes are exchanged only if you turn on export and import.

**Peering is not transitive.** If `net-a` peers with `net-b` and `net-b` peers with `net-c`, `net-a` and `net-c` cannot talk. Routes learned over a peering are not re-advertised to other peers. The fix is either a direct peering A to C, a design with a hub and a routing appliance, or a different product (Network Connectivity Center, or Private Service Connect for service-level access). The first figure below shows this.

[[fig:cloudnet_peering]]

**Cloud VPN.** **HA VPN** creates IPsec tunnels (encrypted, authenticated, in tunnel mode) between a Google gateway with two interfaces and your peer gateway, and uses BGP through a Cloud Router to exchange routes. With the recommended topology it carries a 99.99% availability SLA. Each tunnel is limited (the documentation quotes a limit of 250,000 packets per second, which is roughly 1 to 3 Gbps depending on packet size), and you scale by adding tunnels. The older Classic VPN (single interface, static routing, 99.9% SLA) is not the recommended choice.

**Cloud Interconnect.** **Dedicated Interconnect** is a physical connection you order in a colocation facility where Google is present. **Partner Interconnect** goes through a service provider that already has a link; each VLAN attachment supports 50 Mbps to 50 Gbps in the sizes available. **Cross-Cloud Interconnect** links Google to another cloud provider's network. Latency is low and stable because the path avoids the public internet. **Interconnect does not encrypt traffic by default**: add MACsec where supported, or run HA VPN over Interconnect, when policy requires encryption in transit.

**Private Service Connect.** PSC publishes a **service** into someone else's VPC as a single internal IP address. A consumer creates an *endpoint* (a forwarding rule with an internal IP) that reaches a published service, or a Google API (`Private Service Connect for Google APIs`), over Google's network. The consumer sees only that service's address, not the producer's whole network, and the two address plans do not need to be coordinated. Connections from an endpoint start at the consumer. That is the reason large SaaS vendors and platform teams choose PSC: peering exposes a network, PSC exposes a service.

> **Pitfall:** Peering two VPCs that both used `10.0.0.0/16` "because it was the default in our template" fails at creation, and you cannot renumber a running environment cheaply. Allocate ranges centrally (see the previous topic) before the first peering request.

> **Tip:** Decide by what you must expose. Whole-network routing between trusted teams: peering or Shared VPC. A database or API for many outside consumers: PSC. A connection to your data centre: HA VPN first, Interconnect when bandwidth or latency justify the cost.

**Check the overlap before you click.** The same Python `ipaddress` module from the first topic works for a peering pre-check:

```python
import ipaddress as ip
mine   = [ip.ip_network(x) for x in ("10.10.0.0/20", "10.10.16.0/20", "10.20.0.0/20")]
theirs = [ip.ip_network(x) for x in ("10.10.8.0/24", "192.168.0.0/16")]
clashes = [(a, b) for a in mine for b in theirs if a.overlaps(b)]
print("peering possible" if not clashes else f"blocked by: {clashes}")
# Output:
# blocked by: [(IPv4Network('10.10.0.0/20'), IPv4Network('10.10.8.0/24'))]
```

**Transitive routing, shown with Linux.** To see *why* a middle network does not automatically forward, I built three containers: `x` on network A, `z` on network B, and `y` attached to both. With only directly connected routes, `x` could not reach `z` (curl timed out with exit code 28), while `y` reached `z` fine. Then I added a route on `x` (`via y`) and a return route on `z`, and it worked. Output, abridged:

```bash
docker exec cloudnet-x curl -sk --max-time 3 https://172.31.20.21:8443/index.html; echo "exit=$?"
# exit=28          (x has no route to 172.31.20.0/24 except its default gateway)
docker exec cloudnet-x ip route add 172.31.20.0/24 via 172.31.10.2
docker exec cloudnet-z ip route add 172.31.10.0/24 via 172.31.20.2
docker exec cloudnet-x ip route get 172.31.20.21
docker exec cloudnet-x curl -sk --max-time 3 https://172.31.20.21:8443/index.html
# Output:
# 172.31.20.21 via 172.31.10.2 dev eth0 src 172.31.10.11 uid 0
# hello from z
```

In this test `y` already had IP forwarding switched on (Docker enables it in its network namespaces), so it only needed both sides to know the route. In a peering, Google controls both of those things for you and does not install the "via B" route, so the equivalent of my last two commands is not available. That is the honest reason peering is not transitive: the routes are simply never created.

::: deeper
**Network Connectivity Center (NCC).** NCC is Google's hub-and-spoke service: VPC spokes, VPN and Interconnect spokes attach to a hub, which can exchange routes between them. It is the usual answer to "I need transitive connectivity between many networks and my data centre without a full mesh of peerings". Confirm current feature limits on the NCC page before a design review.

**Private Service Connect interfaces.** PSC has three main shapes: *endpoints* (consumer to service), *backends* (a load balancer in your VPC that fronts a published service or Google API) and *interfaces* (which let a producer initiate connections into a consumer network, so they are transitive and need more care).

**Hybrid DNS.** Hybrid links are useless if names do not resolve. Use Cloud DNS forwarding zones (to on-premises DNS) and inbound server policies (so on-premises hosts resolve private zones), as covered in the DNS topics of the services section.

**BGP basics.** A Cloud Router speaks BGP, the routing protocol of the internet. Your on-premises router and the Cloud Router exchange prefixes; you control which prefixes are advertised and at what preference (MED, AS-path prepending). A typical failure is advertising `0.0.0.0/0` by accident and pulling all internet traffic over the VPN.

> **Interview:** "Why is VPC peering non-transitive, and what do you do about it?" Each peering only imports the peer's own subnet routes and does not re-export routes learned from other peerings, so A cannot use B to reach C. Use direct peerings, Network Connectivity Center with a hub, a routing appliance in a hub VPC, or PSC when only a service must be shared.

> **Interview:** "HA VPN or Interconnect?" HA VPN is fast to set up, encrypted and cheap, but limited per tunnel and over the public internet, so latency varies. Interconnect gives dedicated capacity and predictable latency at higher cost and lead time. Many organisations start with VPN and add Interconnect (keeping VPN as backup).
:::

::: check
?? A peers with B and B peers with C. Can A reach C?
No. Peering is not transitive: routes learned from one peer are not passed to another. You need a direct peering, Network Connectivity Center, or a different design.

?? Why does Private Service Connect work when two networks both use `10.0.0.0/16`?
The consumer only sees a single internal address in its own range for the service, so the producer's address plan does not appear in the consumer's routing table and no ranges need to be coordinated.

?? Is traffic over Cloud Interconnect encrypted by default?
No. It is a private circuit, not an encrypted one. Use MACsec where supported or HA VPN over Interconnect if you must encrypt.
:::

::: resources
- Docs: [VPC Network Peering](https://docs.cloud.google.com/vpc/docs/vpc-peering) · overlap rules, route exchange, restrictions
- Docs: [Private Service Connect](https://docs.cloud.google.com/vpc/docs/private-service-connect) · endpoints, backends and interfaces
- Docs: [Cloud VPN overview](https://docs.cloud.google.com/network-connectivity/docs/vpn/concepts/overview) · HA VPN, SLA, IPsec details
- Docs: [Cloud Interconnect overview](https://docs.cloud.google.com/network-connectivity/docs/interconnect/concepts/overview) · Dedicated, Partner and Cross-Cloud
- Video: [Understanding and Deploying VPC Network Peering](https://www.youtube.com/watch?v=6fRJuSWmMCs) · a peering walkthrough
- Video: [Google Cloud Network Connectivity Options Explained](https://www.youtube.com/watch?v=MZhJHVE4r0s) · choosing between VPN, Interconnect and peering
- Spec: [RFC 1918: Address Allocation for Private Internets](https://www.rfc-editor.org/rfc/rfc1918) · why private ranges overlap so easily
:::

### Cloud load balancers and global anycast front ends

::: plain
A load balancer is the maître d' of a restaurant chain. Guests always phone one number; the maître d' looks at which branch is open, healthy and not full, and sends each guest to a table. A *global* load balancer is a maître d' with a desk at the door of every city's airport: you are greeted at the nearest desk, and only then carried by the company's private shuttle to the right branch, instead of wandering across town on public roads.
:::

**What it does.** A cloud load balancer spreads client traffic across healthy backends (VM groups, containers, serverless services, or endpoints outside the cloud), gives clients one stable address, and removes unhealthy backends. In the earlier services section you met layer 4 and layer 7 balancing; Google Cloud offers both in one family.

**Two axes to sort the family.** First, **proxy or passthrough**. A *proxy* balancer terminates the client's connection and opens a new one to the backend. It can read HTTP, terminate TLS, retry, and it sees the client address only in a header (`X-Forwarded-For`). A *passthrough* balancer forwards packets and does not terminate anything: the backend sees the original client IP, and it works for any IP protocol. Second, **scope**: global, regional or (for some internal ones) cross-region; and **external** or **internal** (internal ones serve clients inside your VPC or connected networks).

The Google Cloud documentation currently lists these types (I read the "choosing a load balancer" page; names change, so recheck before an exam or design review):

| Family | Proxy or passthrough | Scope | Protocols |
|---|---|---|---|
| Application Load Balancer, global external | Proxy | Global, external | HTTP, HTTPS |
| Application Load Balancer, regional external | Proxy | Regional, external | HTTP, HTTPS |
| Application Load Balancer, regional internal | Proxy | Regional, internal | HTTP, HTTPS |
| Application Load Balancer, cross-region internal | Proxy | Cross-region, internal | HTTP, HTTPS |
| Proxy Network Load Balancer (external global or regional, internal regional or cross-region) | Proxy | Varies | TCP (with optional TLS offload on the global external and classic ones) |
| Passthrough Network Load Balancer, external (regional) | Passthrough | Regional | TCP, UDP, ESP, GRE, ICMP |
| Passthrough Network Load Balancer, internal | Passthrough | Regional | TCP, UDP, ICMP, SCTP, ESP, AH, GRE |
| Classic Application and Proxy Network Load Balancers | Proxy | Global (Premium tier) or regional (Standard tier) | Older generation, kept for existing setups |

**Global anycast.** The global external Application Load Balancer gives you **one anycast IP address**, announced from Google's points of presence all over the world using BGP (the same address is advertised from many places and the internet's routing sends each client to the nearest one). The request enters Google's network at an edge near the user. The proxy (an Envoy-based Google Front End) terminates TCP and TLS there, so the slow handshakes happen over a short round trip, then forwards the request over Google's private backbone to a backend in the closest healthy region that has capacity. If a region fails its health checks, traffic shifts to another region with **no DNS change**, because the address did not change. This is the big difference from DNS-based global load balancing, where clients cache answers and failover waits for the TTL. It needs **Premium Tier** networking (traffic rides Google's backbone); the global external balancers are not available in Standard Tier.

[[fig:cloudnet_lb]]

**The moving parts of an HTTP(S) load balancer.** Learn the chain, because the console, Terraform and `gcloud` all expose it: a **forwarding rule** (IP address and port) points to a **target proxy** (which holds the TLS certificate), which uses a **URL map** (host and path rules) to pick a **backend service**, which holds **backends** (instance groups or network endpoint groups, NEGs) and a **health check**. The sequence, shown but not run (flags checked with `--help`):

```bash
gcloud compute health-checks create http web-hc --port=8080 --request-path=/healthz
gcloud compute backend-services create web-be --global \
  --load-balancing-scheme=EXTERNAL_MANAGED --protocol=HTTP --health-checks=web-hc --global-health-checks
gcloud compute backend-services add-backend web-be --global \
  --instance-group=web-ig --instance-group-zone=europe-west1-b \
  --balancing-mode=UTILIZATION --max-utilization=0.8
gcloud compute url-maps create web-map --default-service=web-be
gcloud compute target-https-proxies create web-proxy --url-map=web-map --ssl-certificates=web-cert
gcloud compute forwarding-rules create web-fr --global \
  --load-balancing-scheme=EXTERNAL_MANAGED --address=web-ip --target-https-proxy=web-proxy --ports=443
```

**Health checks and the firewall.** Health check probes come from Google-owned ranges, not from your VPC. Your VPC firewall must **allow ingress from those ranges** to the backend port, or every backend looks unhealthy and the balancer returns errors. The ranges differ by balancer type (for external Application Load Balancers the list includes `35.191.0.0/16`); take them from the health check documentation page. The default probe interval and timeout are 5 seconds, and a backend needs two consecutive passes or failures to change state.

> **Pitfall:** "Backends are UNHEALTHY but the app works when I curl it from inside." The probe arrives from a Google range, and the default-deny ingress rule drops it. Add an allow rule for the probe ranges and the health check port. The same mistake applies to a passthrough balancer, where the backend also needs to accept traffic to the balancer's IP (the VM must be configured to serve that destination address).

> **Tip:** Put TLS termination and Cloud Armor (Google's WAF and DDoS filter) on the global front end, and keep backends private (no external IPs). Users reach one hardened edge; the backends are reachable only from Google's health check and proxy ranges.

**A fair-distribution experiment.** How does a balancer pick a backend, and what happens when one disappears? I ran a small simulation: 10,000 made-up client flows (source IP, source port, destination, protocol) hashed onto four backends, then one backend was removed. With plain `hash mod N`, most flows move to a different backend; with rendezvous hashing (one of several consistent hashing families), only the flows that lived on the removed backend move.

```python
import hashlib, random
def h(flow): return int(hashlib.sha256(repr(flow).encode()).hexdigest(), 16)
random.seed(1)
flows = [("198.51.100.%d" % random.randint(1,250), random.randint(1024,65535),
          "203.0.113.10", 443, "tcp") for _ in range(10000)]

def modulo(flow, backends): return backends[h(flow) % len(backends)]
def rendezvous(flow, backends):           # highest-random-weight hashing
    return max(backends, key=lambda b: h((flow, b)))

before = ["b1","b2","b3","b4"]
after  = ["b1","b2","b3"]                 # b4 fails its health check
for name, f in [("hash mod N", modulo), ("rendezvous hash", rendezvous)]:
    moved = sum(f(x, before) != f(x, after) for x in flows)
    dist = {b: sum(f(x, before) == b for x in flows) for b in before}
    print(f"{name:16} spread={dist}")
    print(f"{'':16} flows that changed backend when b4 left: {moved} of {len(flows)} ({100*moved/len(flows):.1f}%)")
# Output:
# hash mod N       spread={'b1': 2548, 'b2': 2545, 'b3': 2483, 'b4': 2424}
#                  flows that changed backend when b4 left: 7452 of 10000 (74.5%)
# rendezvous hash  spread={'b1': 2441, 'b2': 2557, 'b3': 2538, 'b4': 2464}
#                  flows that changed backend when b4 left: 2464 of 10000 (24.6%)
```

Both spread flows evenly (about 2,500 each). The difference is disruption: losing one of four backends moved 74.5% of flows with modulo, against 24.6% (exactly the flows that lived on `b4`) with rendezvous hashing. Google's Maglev (its software network load balancer, published as a paper) uses a related consistent hashing table for the same reason: backend changes should not reshuffle every connection.

::: deeper
**What "anycast" does and does not guarantee.** Anycast means routers pick the *topologically* nearest announcement, which is not always the geographically nearest, and a route change mid-connection can send later packets to a different edge. That is harmless for a connection terminated at the edge proxy, but it is why anycast is harder for a raw UDP service; Google's proxy design avoids the issue by terminating the client connection at whichever edge it lands on. Cloudflare's learning pages explain anycast clearly if this is new.

**Proxy effects you must handle.** Because a proxy makes a new backend connection, client IP addresses arrive in `X-Forwarded-For`, your backend sees the proxy's address in the TCP layer, and protocols such as gRPC or WebSockets depend on balancer timeouts (the backend service timeout defaults to 30 seconds for HTTP(S) and can silently cut long streams). If you need the true client address at layer 4 (for example to allow-list it), a passthrough balancer or the PROXY protocol is the answer.

**Session affinity and connection draining.** Affinity (by client IP, cookie or header) pins a client to a backend, useful for stateful apps but it unbalances load. Connection draining lets in-flight requests finish when a backend is removed during a deployment; set it to at least your longest normal request.

**Tiers.** Premium Tier uses Google's backbone from the edge to the region. Standard Tier hands traffic to the public internet earlier and is cheaper but regional and with a smaller feature set.

> **Interview:** "Explain the difference between a proxy and a passthrough load balancer." A proxy terminates the client connection and starts a new one to the backend: it can route on HTTP content, terminate TLS, retry and cache, but the backend sees the proxy's address unless headers are used. A passthrough balancer forwards packets unchanged, so the backend sees the client IP and any IP protocol works, but it cannot route on URLs.

> **Interview:** "How does a global load balancer fail over faster than DNS?" It keeps one anycast IP address, so clients never need a new answer. Health checks mark a region unhealthy and the proxies stop sending there immediately; with DNS the client must wait for cached answers to expire.
:::

::: check
?? Why does a new Google Cloud load balancer show all backends unhealthy even though the app answers?
Health check probes come from Google's probe ranges, and the VPC's implied deny-ingress rule drops them. Add a firewall rule that allows those ranges to the backend's health check port.

?? Which balancer would you choose for a TCP service that must see the real client IP, with no TLS termination?
A passthrough Network Load Balancer (external if the clients are on the internet, internal if they are inside the VPC), because it forwards the original packets.

?? Name the chain of objects behind an HTTPS load balancer.
Forwarding rule (IP and port), target HTTPS proxy (certificate), URL map (host and path rules), backend service (with health check), and the backends (instance groups or NEGs).
:::

::: resources
- Docs: [Choose a load balancer](https://docs.cloud.google.com/load-balancing/docs/choosing-load-balancer) · the current table of load balancer types
- Docs: [Health check concepts](https://docs.cloud.google.com/load-balancing/docs/health-check-concepts) · probe source ranges, defaults, firewall rules
- Docs: [Cloud Load Balancing overview](https://docs.cloud.google.com/load-balancing/docs/load-balancing-overview) · anycast, Google Front Ends, tiers
- Video: [Google Cloud Load Balancers Explained](https://www.youtube.com/watch?v=yb21q9dabXM) · the load balancer family in one sitting
- Article: [What is anycast?](https://www.cloudflare.com/learning/cdn/glossary/anycast-network/) · Cloudflare's plain explanation
- Article: [Maglev: a fast and reliable software network load balancer](https://research.google/pubs/maglev-a-fast-and-reliable-software-network-load-balancer/) · Google's paper on consistent hashing at the edge
- Docs: [Envoy load balancing overview](https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/overview) · algorithms used by the proxy that Google's front ends are built on
:::

### Cost and performance: egress charges, cross-zone traffic and latency

::: plain
Moving goods by road, rail or plane costs differently. Carrying boxes between two rooms on the same floor is free, moving them to another floor of the same building costs a little, shipping them to another city costs more, and sending them out to customers costs most of all. Cloud networks are billed in the same spirit: the farther and the more "public" the route, the higher the price. A data pipeline that happily copies a table three times across buildings can cost more to move than to store.
:::

**The basic pricing shape.** Google Cloud's network pricing depends on **where the traffic goes** and **which addresses it uses**. From the network pricing page, as read when this guide was written (always recheck: rates change and vary by region and currency):

| Traffic | Charged? |
|---|---|
| Inbound from the internet (ingress) | Free (services such as load balancers and Cloud NAT that process it may charge their own fee) |
| VM to VM in the **same zone** over internal IPs | Free |
| VM to VM in the **same region, different zone** | Charged per GiB (the page lists about 0.01 USD per GiB) |
| VM to VM in **different regions** | Charged per GiB, rate depends on the source and destination geography |
| **Internet egress** | Charged per GiB, tiered by destination and volume; Premium Tier is dearer than Standard |
| Using a **public (external) IP** inside Google Cloud | Bills as if the traffic left the zone, even if both ends are in the same zone |
| Cloud NAT, load balancers, Private Service Connect | Hourly charges plus per-GiB data processing |
| Interconnect | Discounted egress rates from the attachment's region; ingress is free |
| Most traffic to Google Cloud services in the same region | Usually free, with exceptions (for example Cloud SQL, GKE, Filestore and Memorystore are priced like VM traffic) |

Two lessons follow. **Zones matter**: spreading a cluster across three zones for availability makes some traffic billable. **Use internal addresses**: two VMs in the same zone talking through external IPs are billed as internet traffic.

**Estimate before you deploy.** Here is a rough model for a three-zone Kafka cluster with replication factor 3 (a common production setup), 1 TiB of producer data per day, and one consumer group reading everything. Replication alone crosses zones twice per record. The cost rate is the documented cross-zone figure; treat it as an assumption to check, not a quote.

```python
RATE = 0.01          # USD per GiB, same-region cross-zone, assumption to check
ingest_gib_day = 1024
rf, zones = 3, 3

producer_cross    = ingest_gib_day * (zones - 1) / zones   # leader is in another zone
replication_cross = ingest_gib_day * (rf - 1)              # two follower copies, other zones
consumer_cross    = ingest_gib_day * (zones - 1) / zones   # consumer reads from leader

for label, gib in [("producers -> leaders", producer_cross),
                   ("replication", replication_cross),
                   ("one consumer group, leader fetch", consumer_cross)]:
    print(f"{label:34} {gib:8.0f} GiB/day  {gib*30*RATE:8.0f} USD/month")
tot = producer_cross + replication_cross + consumer_cross
print(f"{'total':34} {tot:8.0f} GiB/day  {tot*30*RATE:8.0f} USD/month")
print(f"{'total with rack-aware consumers':34} {tot-consumer_cross:8.0f} GiB/day  {(tot-consumer_cross)*30*RATE:8.0f} USD/month")
# Output:
# producers -> leaders                    683 GiB/day       205 USD/month
# replication                            2048 GiB/day       614 USD/month
# one consumer group, leader fetch        683 GiB/day       205 USD/month
# total                                  3413 GiB/day      1024 USD/month
# total with rack-aware consumers        2731 GiB/day       819 USD/month
```

Replication is the largest line, and it is the price of surviving a zone failure, so you usually keep it. The line you *can* remove is consumer traffic: Kafka's follower fetching (KIP-392) lets a consumer read from a replica in its own zone when the broker and consumer are configured with matching rack or zone labels. The model assumes one consumer group and even spread, so real bills will differ; the method (list every flow, multiply by the share that crosses a boundary) is what to learn.

**Latency is physics first.** Light in optical fibre travels at about 200,000 km/s, so distance sets a floor on round-trip time (RTT). Real paths are longer than the straight line and add equipment delay, so real RTTs are higher. The table is computed, not measured:

```python
FIBRE_KM_PER_S = 200_000
for label, km in [("same region, between zones (about 50 km)", 50),
                  ("London to Frankfurt (about 640 km)", 640),
                  ("London to New York (about 5,570 km)", 5570),
                  ("London to Tokyo (about 9,560 km)", 9560)]:
    print(f"{label:45} min RTT {2*km/FIBRE_KM_PER_S*1000:6.1f} ms")
# Output:
# same region, between zones (about 50 km)      min RTT    0.5 ms
# London to Frankfurt (about 640 km)            min RTT    6.4 ms
# London to New York (about 5,570 km)           min RTT   55.7 ms
# London to Tokyo (about 9,560 km)              min RTT   95.6 ms
```

Why this matters for data work: a chatty protocol that makes 1,000 sequential requests pays the RTT a thousand times. Across continents at about 100 ms, that is 100 seconds of pure waiting. Batch requests, use connection reuse and keep a service next to its database.

**Bandwidth is the second constraint.** Moving 1 TiB at a sustained 1 Gbit/s takes 146.6 minutes; at 10 Gbit/s, 14.7 minutes (computed the same way). Real transfers run slower because of protocol overhead and contention.

> **Pitfall:** Putting a BigQuery dataset in `US`, the processing cluster in `europe-west1` and the source bucket in `asia-northeast1` means every job moves data across regions, slowly and at a charge. Keep the compute, the bucket and the dataset in the same region (or the same multi-region) unless there is a reason.

> **Tip:** Look at the bill by SKU, not just by service. Network lines such as "Network Inter Zone Egress" and "Network Inter Region Egress" point to architecture problems that no query tuning will fix. Network intelligence and VPC flow logs show which pairs of workloads generate the traffic.

::: deeper
**Where hidden egress comes from.** Cross-zone replication (Kafka, HDFS, databases), cross-zone load balancing to backends in other zones, pods talking to pods on other nodes across zones, NAT data processing for everything a private VM downloads, logging and metrics sent to a remote region, and on-premises tools pulling large exports over the internet. Data leaving to another cloud always counts as internet egress unless you use a discounted private path.

**Reducing cost without reducing safety.** Zone-aware routing (Kubernetes topology-aware routing, Kafka follower fetching), pulling container images from a registry in the same region, using Private Google Access for Google APIs, compressing at rest and in transit (Parquet or Avro with compression, gzip on HTTP), caching with a CDN so that repeated public downloads do not hit the origin, and co-locating chatty services.

**Performance levers beyond distance.** TCP needs a handshake (one RTT) plus TLS (one more round trip with TLS 1.3), and a new connection starts with a small congestion window, so many short connections are slower than a few reused ones. HTTP/2 and HTTP/3 multiplex requests on one connection; terminating near the user (the global front end) shortens the slow handshakes. For large copies, parallel streams or multipart transfers raise throughput over high-latency paths, because one TCP stream is limited by window size divided by RTT.

**Tier choice.** Premium Tier traffic travels on Google's backbone for most of the journey; Standard Tier hands it to the public internet earlier and costs less, at the price of variable latency and regional-only front ends.

> **Interview:** "Our data pipeline has a surprising network bill. Where do you look?" Break the bill down by SKU, find the big flows (inter-zone, inter-region, internet egress, NAT processing), map them to workloads with flow logs, then fix placement: same region for data and compute, internal IPs between VMs, follower fetching or zone-aware routing for replicated systems, Private Google Access for Google APIs.

> **Interview:** "Why is a cross-continent API call slow even with plenty of bandwidth?" Because latency is bounded by the speed of light in fibre, and protocols multiply it by the number of round trips (TCP and TLS handshakes, sequential requests). More bandwidth does not shorten a round trip.
:::

::: check
?? Two VMs in the same zone talk using their external IP addresses. How is the traffic billed?
As traffic leaving the zone, at internet egress rates, not as free same-zone traffic. Use the internal IP addresses.

?? Why does a three-zone Kafka cluster with replication factor 3 generate cross-zone charges even when producers and consumers are perfectly placed?
Each record is copied from the leader to two followers in other zones, so replication alone crosses zone boundaries twice per record.

?? A service makes 500 sequential calls to a database 80 ms away. Why does doubling the bandwidth not help?
Total time is mostly 500 times the 80 ms round trip, about 40 seconds. Bandwidth does not reduce round-trip time; batching the calls or moving the service next to the database does.
:::

::: resources
- Docs: [VPC network pricing](https://cloud.google.com/vpc/network-pricing) · data transfer, NAT, load balancer and Private Service Connect pricing
- Docs: [Google Cloud Pricing Calculator](https://cloud.google.com/products/calculator/) · estimate before you deploy
- Article: [AWS's Egregious Egress (Cloudflare blog)](https://blog.cloudflare.com/aws-egregious-egress/) · an argument about egress pricing, useful as a discussion of why it matters
- Video: [Cloud Data Transfer Costs Explained](https://www.youtube.com/watch?v=roR1ThvwYDo) · where transfer charges come from
- Video: [Slash Your Cloud Network Costs with eBPF Network Monitoring](https://www.youtube.com/watch?v=X44Ql0L9Lp8) · finding cross-zone traffic in a real cluster
- Spec: [KIP-392: allow consumers to fetch from the closest replica](https://cwiki.apache.org/confluence/display/KAFKA/KIP-392%3A+Allow+consumers+to+fetch+from+closest+replica) · the design behind follower fetching
- Book: [High Performance Browser Networking](https://hpbn.co/) · free online; latency, handshakes and why round trips dominate
:::

## Containers and data platforms

A cloud VM is one layer of virtual networking. Inside it, containers add another layer with the same building blocks on a smaller scale, and Kubernetes adds a third: pod addresses, service addresses and DNS names that exist only inside the cluster. If you have ever seen a connection work from a laptop and fail from a pod (or the other way round), the reason sits in these layers.

The last two topics apply all of this to the systems a data engineer runs: Kafka, Spark and BigQuery, plus the address-space question that arrives once you use more than one cloud or run out of IPv4 addresses. The failures in this group are some of the most common in real incidents, and nearly all are "the address the client was told to use is not reachable from where the client is".

### Container networking: bridges, veth pairs, iptables and CNI plugins

::: plain
A container is a sealed flat with its own front door and its own street numbers. Docker builds a small private street (a bridge), gives each flat a doorway onto it (a virtual cable), and puts a gatekeeper at the end of the street (iptables) who swaps the flat's private address for the building's address when a resident posts a letter outside, and who forwards visitors to the right flat when you publish a port. Nothing magical is involved: it is the same Linux networking you learned, wired up by a tool.
:::

**The ingredients.** Linux gives every container its own **network namespace**: a private copy of the network stack with its own interfaces, routing table and firewall rules (this is what "isolated" means for networking). To connect the container to anything, Docker creates a **veth pair**: two virtual Ethernet interfaces joined like the ends of a cable. One end goes inside the container's namespace (it appears as `eth0`); the other stays on the host and is plugged into a **Linux bridge**, a virtual switch that works at layer 2. The bridge itself has an IP address (the container's default gateway) on the host. All of this is the link layer and IP layer material from the earlier sections, built in software.

**See it for real.** I created a user-defined network `172.31.40.0/24`, started two containers, and looked at both sides. On the Mac, Docker runs inside a small Linux VM (Colima here), so the "host" side is that VM; I ran read-only commands there. The VM's own details are not shown; the veth and bridge names are throwaway identifiers.

```bash
docker network create --subnet 172.31.40.0/24 cloudnet-br
docker run -d --rm --name cloudnet-c1 --network cloudnet-br --ip 172.31.40.5 ...   # a container
docker run -d --rm --name cloudnet-c2 --network cloudnet-br --ip 172.31.40.6 \
    -p 127.0.0.1:18443:8443 ...                                                   # publishes a port

docker exec cloudnet-c1 ip -br addr show eth0
docker exec cloudnet-c1 ip route
docker exec cloudnet-c1 cat /sys/class/net/eth0/iflink       # index of the other end of the cable: 396
colima ssh -- ip -o link                                      # on the Docker host: find interface 396
# Output (abridged, only the relevant lines):
# eth0@if396       UP             172.31.40.5/24
# default via 172.31.40.1 dev eth0
# 172.31.40.0/24 dev eth0 proto kernel scope link src 172.31.40.5
# 396: vethe8ed8d4@if5: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc noqueue master br-53b8465d8084
```

Read this carefully. Inside the container, `eth0@if396` says "my cable's other end is interface number 396". On the host, interface 396 is `vethe8ed8d4`, and it says `master br-53b8465d8084`: it is plugged into that bridge. The container's default gateway `172.31.40.1` is the bridge's own address:

```bash
colima ssh -- ip -br addr show br-53b8465d8084
# br-53b8465d8084 UP 172.31.40.1/24
```

Two containers on the same bridge talk directly at layer 2, through the bridge, without any routing.

**Leaving the host: NAT.** A packet from `172.31.40.5` to the internet has a private source address, so the host rewrites it. Docker adds a `MASQUERADE` rule (source NAT using the host's outgoing address) in the `nat` table, and connection tracking un-does the rewrite for the replies. **Publishing a port** (`-p 127.0.0.1:18443:8443`) adds the opposite rule: a **DNAT** (destination NAT) that rewrites the destination to the container. Both rules are visible:

```bash
colima ssh -- sudo iptables -t nat -S | grep -E "172.31.40|18443"
# Output:
# -A POSTROUTING -s 172.31.40.0/24 ! -o br-53b8465d8084 -j MASQUERADE
# -A DOCKER -d 127.0.0.1/32 ! -i br-53b8465d8084 -p tcp -m tcp --dport 18443 -j DNAT --to-destination 172.31.40.6:8443
```

The first rule says: traffic from this subnet that is *not* leaving via its own bridge gets masqueraded. The second says: a connection to `127.0.0.1:18443` is redirected to `172.31.40.6:8443`. Finally the two user-facing behaviours, both tested:

```bash
docker exec cloudnet-c1 curl -sk https://cloudnet-c2:8443/index.html    # by name, inside the network
curl -sk https://127.0.0.1:18443/index.html                              # from the Mac, via the published port
# Output:
# hello from c2
# hello from c2
```

The name `cloudnet-c2` resolved because user-defined networks provide an embedded DNS server at `127.0.0.11` (the container's `/etc/resolv.conf` shows it). The default `bridge` network does not give container-name DNS; that is one good reason to always create your own network.

**Network drivers at a glance.**

| Driver | What it does | Use |
|---|---|---|
| `bridge` (user-defined) | Private bridge, NAT to the outside, name resolution | Default choice on one host |
| `host` | Container shares the host's network stack, no isolation, no port mapping | Maximum speed, or tools that need the host network |
| `none` | Only a loopback interface | Batch jobs that need no network |
| `macvlan` / `ipvlan` | Container gets its own address on the physical LAN | Legacy apps that must look like real hosts |
| `overlay` | VXLAN tunnels between hosts (Swarm) | Multi-host networking without Kubernetes |

**On a Mac, remember the VM.** Docker Desktop and Colima run Linux containers in a virtual machine, so a container is *not* reachable at its `172.x` address from macOS. That is why you publish ports, and why "host networking" on a Mac means the VM's network, not your Mac's.

**CNI: the same job for Kubernetes.** The **Container Network Interface (CNI)** is a small specification: when a container runtime creates a pod's network namespace, it calls a CNI **plugin** with "add this sandbox to the network", and the plugin creates the veth pair, assigns an address from a pool, and installs routes. Different plugins make different choices (bridge plus overlay, routed with BGP, or eBPF with no bridge at all), but the contract is the same. The next topic builds on this.

> **Pitfall:** A container "can't reach the database on my Mac" because `localhost` inside a container is the container itself. On Docker Desktop use `host.docker.internal`; with Colima, check the documentation for the host address. Better: run the database as another container on the same network and use its name.

> **Tip:** Publish a port to `127.0.0.1` (as above) unless you really want the whole LAN to reach it. `-p 8443:8443` without an address binds all interfaces. Docker also edits iptables itself, so `ufw`-style host firewalls often do not block a published port the way people expect.

::: deeper
**Docker's firewall hooks.** Docker creates chains such as `DOCKER`, `DOCKER-USER` and isolation chains in the `FORWARD` path. `DOCKER-USER` is the chain you are supposed to edit to filter container traffic, because Docker recreates its own chains. The `FORWARD` policy was `DROP` on the Docker host in my test (`-P FORWARD DROP`), with Docker's own chains (`DOCKER-USER`, `DOCKER-FORWARD`) deciding what is accepted, which is why containers on *different* user-defined networks cannot reach each other unless you connect them to a common network.

**Why ip_forward matters.** Routing between interfaces needs IP forwarding enabled in the kernel. On the Docker host it is on; in my routing test above the intermediate container also had forwarding on (`cat /proc/sys/net/ipv4/ip_forward` printed `1`), so a container with two networks behaves as a router once both sides know the routes.

**Performance.** The veth plus bridge plus netfilter path adds some overhead per packet (conntrack lookups, NAT). For most workloads it is invisible. Very high packet rates push people towards host networking, SR-IOV or eBPF-based CNIs that skip iptables.

**Rootless and user-space networking.** Rootless container engines cannot create veth pairs as an unprivileged user, so they use user-space network stacks (`slirp4netns`, `pasta`). They are slower and change what source address services see.

> **Interview:** "What happens when a container connects to the internet?" The packet leaves its `eth0` (one end of a veth pair), crosses the host bridge, is routed by the host, and a MASQUERADE rule in the `nat` table rewrites the private source address to the host's address. Connection tracking maps the replies back.

> **Interview:** "How does `-p 8080:80` work?" Docker adds a DNAT rule (and a userland proxy for some cases) that rewrites traffic arriving on host port 8080 to the container's address and port 80. The container keeps its private address; only the host port is visible outside.
:::

::: check
?? What is a veth pair, and where do the two ends go?
A pair of virtual Ethernet interfaces connected like a cable: whatever enters one comes out of the other. One end is placed inside the container's network namespace as `eth0`, the other stays on the host, usually attached to a bridge.

?? How can you find which host interface is connected to a container's `eth0`?
Read the container's `/sys/class/net/eth0/iflink` (or the number after `@if` in `ip link`), then find that interface index on the host with `ip link`.

?? Why can a container reach another container by name on a user-defined network but not on the default bridge?
User-defined networks include an embedded DNS server (`127.0.0.11`) that resolves container names. The default bridge network does not provide name resolution.
:::

::: resources
- Docs: [Docker networking overview](https://docs.docker.com/engine/network/) · drivers, published ports, DNS
- Docs: [Container Network Interface specification](https://github.com/containernetworking/cni/blob/main/SPEC.md) · what a CNI plugin must do
- Article: [Julia Evans: container networking is complicated](https://jvns.ca/blog/2016/12/22/container-networking/) · a friendly walk through namespaces and bridges
- Video: [Linux Bridges, IP Tables, and CNI Plug-Ins: A Container Networking Deepdive](https://www.youtube.com/watch?v=z-ITjDQT7DU) · Cisco DevNet session with live commands
- Video: [Deep Dive in Docker Overlay Networks](https://www.youtube.com/watch?v=b3XDl0YsVsg) · Docker's own talk on VXLAN and namespaces
- Docs: [ip-link(8) and ip-netns(8) manual pages](https://man7.org/linux/man-pages/man8/ip-netns.8.html) · the namespace tool used behind the scenes
- Blog: [Red Hat: introduction to Linux interfaces for virtual networking](https://developers.redhat.com/blog/2018/10/22/introduction-to-linux-interfaces-for-virtual-networking) · bridge, veth, macvlan and more explained side by side
:::

### Kubernetes networking: pods, services, ingress, network policies and DNS

::: plain
Kubernetes is a city where every resident (pod) gets a permanent-looking street address, but residents move house constantly. So the city also runs phone-book entries called Services: you call "the billing desk" and a switchboard quietly connects you to whichever clerk is on shift. The switchboard lives as rules on every street corner, the city's phone book is DNS, the front gate for outsiders is an Ingress, and neighbourhood rules say which residents may knock on which doors.
:::

**The model.** Kubernetes asks every network implementation to satisfy a simple model: **every pod gets its own IP address, and any pod can reach any other pod directly at that address without NAT**, across nodes. How that is achieved (overlay tunnels, routed pod ranges, cloud-native routing) is left to the **CNI plugin**. In Google Kubernetes Engine (GKE) a *VPC-native* cluster gives nodes addresses from a subnet's primary range and gives pods addresses from a **secondary range** of the same subnet (alias IPs), so pod addresses are real VPC addresses that routes, firewall rules and peering understand. By default a Standard cluster allows 110 pods per node and reserves a `/24` per node (the block is at least twice the maximum pods), so pod ranges must be sized for the node count and max pods you expect.

**Services.** Pods are ephemeral and their IPs change, so a **Service** gives a stable virtual IP (the **ClusterIP**) and a DNS name to a set of pods selected by labels. Types:

| Type | What you get | Use |
|---|---|---|
| `ClusterIP` | Stable virtual IP reachable inside the cluster | Service-to-service calls |
| Headless (`clusterIP: None`) | No virtual IP; DNS returns each pod's IP | StatefulSets, Kafka brokers, clients that need every pod |
| `NodePort` | A port opened on every node that forwards to the service | Simple exposure, or as a building block |
| `LoadBalancer` | A cloud load balancer in front of the service | External TCP/UDP exposure |

[[fig:cloudnet_kubeproxy]]

**How a ClusterIP works.** The ClusterIP is not attached to any interface; nothing listens on it. Instead, on every node, rules rewrite packets whose destination is the ClusterIP. The Kubernetes component **kube-proxy** watches Services and their **EndpointSlices** (the list of ready pod IPs) and programs the node's kernel; in the default `iptables` mode it installs DNAT rules that choose a backend pod at random for each new connection. Other modes are `ipvs` and `nftables`; some CNIs (such as Cilium) replace kube-proxy altogether with eBPF programs. The Kubernetes documentation recommends setting the mode explicitly so an upgrade does not change it.

I reproduced the mechanism with plain iptables, because I cannot run a cluster here. Three containers play the pods, and a fourth is the client with a fake ClusterIP `10.96.0.10`. The rules have the same structure kube-proxy uses: a service chain that picks one endpoint chain with decreasing probabilities, and endpoint chains that DNAT. Only the rule names are mine.

```bash
# inside the client container (it needs NET_ADMIN); pods are 172.31.50.11-13:8443
iptables -t nat -N SVC-WEB; iptables -t nat -N EP-1; iptables -t nat -N EP-2; iptables -t nat -N EP-3
iptables -t nat -A OUTPUT  -d 10.96.0.10/32 -p tcp --dport 443 -j SVC-WEB
iptables -t nat -A SVC-WEB -m statistic --mode random --probability 0.33333 -j EP-1
iptables -t nat -A SVC-WEB -m statistic --mode random --probability 0.50000 -j EP-2
iptables -t nat -A SVC-WEB -j EP-3
iptables -t nat -A EP-1 -p tcp -j DNAT --to-destination 172.31.50.11:8443
iptables -t nat -A EP-2 -p tcp -j DNAT --to-destination 172.31.50.12:8443
iptables -t nat -A EP-3 -p tcp -j DNAT --to-destination 172.31.50.13:8443

for i in $(seq 1 30); do curl -sk https://10.96.0.10/index.html; done | sort | uniq -c
# Output (each pod's index.html says pod-1, pod-2 or pod-3):
#       8 pod-1
#       8 pod-2
#      14 pod-3
```

Thirty connections to an address that exists nowhere were spread across the three "pods". The probabilities are 1/3, then 1/2 of the remainder, then the rest, which gives each pod one third in the long run; with only 30 samples the counts are uneven, as random choice is. I then flushed the service chain and installed two endpoints (the equivalent of a pod leaving the EndpointSlice) and got `11 pod-1` and `19 pod-2`. That is all "service load balancing" is: rules on the *client's* node, no central balancer, which is why it scales, and why it balances per connection, not per request (a long-lived gRPC connection sticks to one pod).

**DNS.** Clusters run **CoreDNS**. A service `web` in namespace `data` is `web.data.svc.cluster.local`. Each pod's `/etc/resolv.conf` (written by the kubelet) lists the cluster DNS server, the search domains `<namespace>.svc.cluster.local svc.cluster.local cluster.local`, and `options ndots:5`. A name with fewer than five dots is tried against the search domains *first*. A small script that implements that documented rule shows the effect:

```python
def candidates(name, search, ndots=5):
    if name.endswith("."):
        return [name]
    expanded = [f"{name}.{s}" for s in search]
    return ([name] + expanded) if name.count(".") >= ndots else (expanded + [name])

search = ["data.svc.cluster.local", "svc.cluster.local", "cluster.local"]
for n in ["kafka", "bigquery.googleapis.com", "bigquery.googleapis.com."]:
    print(n, "->", candidates(n, search))
# Output:
# kafka -> ['kafka.data.svc.cluster.local', 'kafka.svc.cluster.local', 'kafka.cluster.local', 'kafka']
# bigquery.googleapis.com -> ['bigquery.googleapis.com.data.svc.cluster.local', 'bigquery.googleapis.com.svc.cluster.local', 'bigquery.googleapis.com.cluster.local', 'bigquery.googleapis.com']
# bigquery.googleapis.com. -> ['bigquery.googleapis.com.']
```

Short names like `kafka` resolve to the service in your own namespace first, which is convenient. External names with few dots waste three failed lookups before the real one, which adds latency and load on CoreDNS; a trailing dot (a fully qualified name) skips the search list.

**Ingress and Gateway API.** A Service of type `LoadBalancer` exposes one service per load balancer. An **Ingress** describes HTTP routing (host and path to service) for many services behind one entry point, implemented by an **ingress controller** (on GKE, a Google Cloud load balancer; or NGINX, Envoy and others). The newer **Gateway API** splits the roles (infrastructure owner, cluster operator, app developer), supports traffic splitting and header matching, and is where new features go.

**NetworkPolicy.** By default pods are *non-isolated*: all traffic is allowed. A **NetworkPolicy** selects pods and turns on isolation for the listed directions; after that only traffic matched by some policy is allowed. Policies are **allow-only and additive** (the allowed traffic is the union of all policies that select a pod), and a connection needs the sender's egress and the receiver's ingress to allow it. Crucially, enforcement needs a network plugin that implements policy; without one, the objects do nothing. A namespace starter set (not applied to a cluster here because none was available; the structure follows the `networking.k8s.io/v1` schema and the default-deny example in the Kubernetes documentation):

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: default-deny-ingress, namespace: data}
spec:
  podSelector: {}            # every pod in the namespace
  policyTypes: ["Ingress"]   # isolate for ingress, with no allow rules yet
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-ingest-to-kafka, namespace: data}
spec:
  podSelector:
    matchLabels: {app: kafka}
  policyTypes: ["Ingress"]
  ingress:
    - from:
        - podSelector:
            matchLabels: {app: ingest}
      ports:
        - {protocol: TCP, port: 9092}
```

> **Pitfall:** Adding a default-deny *egress* policy also blocks DNS. Allow egress to the cluster DNS (port 53, UDP and TCP) or every service name stops resolving and the outage looks like a DNS problem.

> **Pitfall:** "I created a NetworkPolicy and nothing changed." Check that your CNI or dataplane enforces policy. The objects are accepted either way.

::: deeper
**eBPF dataplanes.** **eBPF** lets small verified programs run inside the Linux kernel. **Cilium** uses it to implement pod networking, service load balancing (replacing kube-proxy), NetworkPolicy and observability (Hubble) without long iptables chains, whose rule count and update time grow with services. **GKE Dataplane V2** is implemented with Cilium and eBPF, replaces kube-proxy and always enforces Kubernetes NetworkPolicy; it is the default for new Autopilot clusters.

**kube-proxy details.** In `iptables` mode the rules are evaluated linearly, so clusters with many thousands of services see slower updates; `ipvs` uses hash tables; `nftables` is the newer netfilter front end; eBPF avoids the problem. New connections are balanced, existing ones stay on their pod, and source IPs can be lost through SNAT for NodePort and LoadBalancer traffic unless `externalTrafficPolicy: Local` is used.

**Headless services and StatefulSets.** A headless service returns the pod IPs themselves, and a StatefulSet pod gets a stable DNS name (`kafka-0.kafka.data.svc.cluster.local`). That stable name is what makes clustered systems such as Kafka workable, and it is also the name that leaks out as an "advertised" address in the next topic.

**Debugging order.** Check: does the name resolve (`nslookup` from a debug pod)? Does the Service have endpoints (`kubectl get endpointslices`)? Are the pods ready (readiness gates endpoints)? Does a NetworkPolicy or firewall block it? Does it work pod to pod by IP? Each question removes a layer.

> **Interview:** "How does a request to a ClusterIP reach a pod?" Nothing owns the ClusterIP. kube-proxy (or Cilium's eBPF) on the client's node rewrites the destination to a ready pod IP chosen from the EndpointSlice, and connection tracking un-does the rewrite on replies. CoreDNS turns the service name into the ClusterIP.

> **Interview:** "Ingress versus Service type LoadBalancer?" A LoadBalancer Service gives one external load balancer per service at layer 4. An Ingress (or Gateway) gives one entry point for many services with host and path routing at layer 7, handled by an ingress controller.
:::

::: check
?? Why can't you ping a Kubernetes ClusterIP, even when the service works?
The ClusterIP is a virtual address handled by DNAT rules for the service's TCP and UDP ports (and it does not answer ICMP). Nothing is listening on the address itself.

?? You apply a default-deny egress policy and every service name stops resolving. Why?
DNS queries to the cluster DNS service are egress traffic, and the policy now blocks them. Add an allow rule for UDP and TCP port 53 to the DNS pods.

?? What does `ndots:5` do to a lookup of `api.example.com`?
The name has fewer than five dots, so the resolver tries it with each search domain appended first (`api.example.com.data.svc.cluster.local` and so on) and only then tries the name as it was written. A trailing dot avoids this.
:::

::: resources
- Docs: [Kubernetes Service](https://kubernetes.io/docs/concepts/services-networking/service/) · service types, EndpointSlices, headless services
- Docs: [Virtual IPs and service proxies](https://kubernetes.io/docs/reference/networking/virtual-ips/) · kube-proxy modes and how backends are chosen
- Docs: [Network Policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/) · isolation rules and examples
- Docs: [GKE Dataplane V2](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/dataplane-v2) · Cilium and eBPF on GKE
- Video: [Understanding Kubernetes Networking in 30 Minutes](https://www.youtube.com/watch?v=Mj04QOqAaJ8) · KubeCon talk: pod CIDRs, services, CNI, kube-proxy
- Repo: [Kubernetes Network Policy Recipes](https://github.com/ahmetb/kubernetes-network-policy-recipes) · copy-ready policies with explanations
- Lab: [kind quick start](https://kind.sigs.k8s.io/docs/user/quick-start/) · run a throwaway cluster in Docker and try the policies yourself
:::

### Networking for data platforms: Kafka listeners, Spark shuffles and BigQuery private access

::: plain
Imagine a courier company. You phone the head office (the bootstrap address), and the clerk says "your parcel is handled by the depot at 14 Station Road, go there". If 14 Station Road is a private staff-only street that you cannot enter, the phone call worked but the delivery fails. Data systems behave like this: a first connection hands out *other* addresses, and those addresses are where the real traffic goes. Most data-platform network bugs are an address handed out by one side that the other side cannot reach.
:::

**Kafka: listeners and advertised listeners.** A Kafka client does not talk only to the address you gave it. The `bootstrap.servers` address is used for the first connection, which returns **metadata**: the list of brokers and which broker leads each partition. The client then connects to each leader **at the address the broker advertises**. Two broker settings decide this:

- `listeners`: the interfaces and ports the broker **binds** to (for example `0.0.0.0:9092`).
- `advertised.listeners`: the addresses the broker **tells clients** to use.

If the advertised address is not resolvable or reachable from the client, the bootstrap step succeeds and then produce and fetch fail. This is the classic symptom: "it connects, but then times out or says it cannot resolve a broker name".

A small toy shows the mechanism. It is **not** the Kafka protocol (I cannot run Kafka here): a one-line "metadata" call returns an advertised address, and the client then connects to it. Run on a Mac, it prints:

```python
import socket, threading

def serve(listen_port, advertised):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", listen_port)); s.listen()
    def loop():
        while True:
            c, _ = s.accept(); data = c.recv(100)
            if data == b"METADATA": c.sendall(advertised.encode())   # "connect to me HERE"
            elif data == b"PRODUCE": c.sendall(b"ok")
            c.close()
    threading.Thread(target=loop, daemon=True).start()

def client(bootstrap):
    host, port = bootstrap.split(":")
    with socket.create_connection((host, int(port)), timeout=2) as c:
        c.sendall(b"METADATA"); adv = c.recv(100).decode()
    print("bootstrap ok, broker says to use:", adv)
    h, p = adv.split(":")
    try:
        with socket.create_connection((h, int(p)), timeout=2) as c:
            c.sendall(b"PRODUCE"); print("produce:", c.recv(10).decode())
    except OSError as e:
        print("produce FAILED:", type(e).__name__, "-", e)

print("== advertised = an internal-only name")
serve(19092, "kafka-0.internal.invalid:19092"); client("127.0.0.1:19092")
print("== advertised = an address the client can reach")
serve(19093, "127.0.0.1:19093"); client("127.0.0.1:19093")
# Output:
# == advertised = an internal-only name
# bootstrap ok, broker says to use: kafka-0.internal.invalid:19092
# produce FAILED: gaierror - [Errno 8] nodename nor servname provided, or not known
# == advertised = an address the client can reach
# bootstrap ok, broker says to use: 127.0.0.1:19093
# produce: ok
```

(`.invalid` is a reserved top-level domain that never resolves, so the failure is guaranteed and safe.) The same thing happens with real Kafka when a broker advertises `kafka-0.kafka.data.svc.cluster.local` or an EC2-style internal hostname and the client sits outside that network.

[[fig:cloudnet_kafka]]

**The fix: one listener per network.** Kafka lets a broker have several named listeners, each with its own advertised address, and the listener you connect on determines which advertised address you get back. A typical setup for a broker reachable from inside a cluster and from outside:

```properties
# server.properties (pattern; names and hosts are examples)
listeners=INTERNAL://0.0.0.0:9092,EXTERNAL://0.0.0.0:9093
advertised.listeners=INTERNAL://kafka-0.kafka.data.svc.cluster.local:9092,EXTERNAL://kafka-0.example.com:9093
listener.security.protocol.map=INTERNAL:PLAINTEXT,EXTERNAL:SSL
inter.broker.listener.name=INTERNAL
```

Inside the cluster, clients bootstrap on port 9092 and get the internal names back; outside clients bootstrap on 9093 and get `kafka-0.example.com`, which must resolve publicly and lead to that broker (one address per broker, not one load balancer in front of all of them, because a client must reach the *specific* leader). `inter.broker.listener.name` chooses the listener used for replication. The Kafka documentation defines all four settings, and Robin Moffatt's article (in the resources) walks through the Docker and cloud cases in detail. Exposing Kafka outside a network also means you must add authentication and TLS; do not publish a plaintext listener to the internet.

> **Pitfall:** Putting a single TCP load balancer in front of a multi-broker Kafka cluster and using its address in `advertised.listeners` for every broker. Clients then send leader-specific requests to whichever broker the balancer chose. Advertise a distinct, reachable address per broker (or use a Kafka-aware proxy or gateway).

**Spark: the driver is a server too.** In Spark, executors connect **back** to the driver to register and report results, and executors also fetch **shuffle blocks** from each other. Spark's security documentation lists the ports: the driver listens on `spark.driver.port` (random by default), each block manager on `spark.blockManager.port` (random by default), and the UI on 4040 (`spark.ui.port`) with the history server on 18080. Consequences:

- **Client mode from a laptop** against a cluster: the executors must reach the laptop's driver port. Behind NAT or a VPN they cannot, and the job hangs at "waiting for executors". Run the driver inside the cluster network (cluster mode, a notebook server in the VPC, or a Dataproc/Kubernetes driver) or set `spark.driver.host` to an address the executors can reach and pin `spark.driver.port` and `spark.blockManager.port` so that firewall rules can allow them.
- **Shuffles are all-to-all.** Every executor may connect to every other executor. Firewalls and security groups around a Spark cluster must allow the nodes to talk to each other on all those ports, and a multi-zone cluster pays the cross-zone rate on shuffle traffic. Keeping executors in one zone, or enabling zone-aware placement, often makes shuffle-heavy jobs both faster and cheaper than maximum availability.
- **Pinned ports.** Because random ports make firewall rules impossible, set them explicitly:

```properties
# spark-defaults.conf (pattern; values are examples, not recommendations)
spark.driver.bindAddress   0.0.0.0
spark.driver.host          10.10.0.7        # an address executors can reach
spark.driver.port          40000
spark.blockManager.port    40010
```

On Google Cloud, **Dataproc** clusters are commonly created with no external IP (`gcloud dataproc clusters create ... --no-address`, a flag I confirmed in the help output). Their subnet then needs Private Google Access so that nodes can reach Cloud Storage and other Google APIs, and a firewall rule that allows all traffic between the cluster nodes.

**BigQuery and Cloud Storage: private access.** BigQuery and Cloud Storage are reached through Google API endpoints (`bigquery.googleapis.com`, `storage.googleapis.com`), which normally resolve to public Google addresses. A workload without an external IP can still use them in three ways, in increasing order of control:

1. **Private Google Access** on the subnet: the VM sends traffic to Google's normal API addresses and the VPC routes it to Google without leaving Google's network.
2. **private.googleapis.com or restricted.googleapis.com**: special virtual IP ranges (`199.36.153.8/30` and `199.36.153.4/30`), reached by pointing DNS for `*.googleapis.com` at them. **restricted.googleapis.com** only serves APIs that **VPC Service Controls** supports (BigQuery is one), which helps stop data being copied to non-supported services. I confirmed both names resolve:

```bash
dig +short A restricted.googleapis.com
dig +short A private.googleapis.com
# Output (the answer order varies between runs; this is one real run):
# 199.36.153.7
# 199.36.153.6
# 199.36.153.4
# 199.36.153.5
# 199.36.153.9
# 199.36.153.10
# 199.36.153.11
# 199.36.153.8
```

3. **Private Service Connect endpoint for Google APIs**: a private IP of your choosing inside your own VPC that maps to Google APIs, which works from on-premises networks too (over VPN or Interconnect) and avoids depending on the fixed VIP ranges.

**VPC Service Controls** add a *perimeter* around Google-managed services: API calls that cross the perimeter (for example copying a BigQuery table to a project outside it) are blocked even if IAM would allow them. It complements, and does not replace, network controls. Note that the VIP ranges cannot be used as your own subnet ranges (Google lists them as prohibited), which is another reason to keep an address register.

> **Tip:** From a network point of view, data engineers usually meet three questions: "can the client reach the address it was handed?" (Kafka), "can my nodes reach each other and can the workers reach the driver?" (Spark), and "does this traffic stay private, and what does it cost?" (BigQuery and Cloud Storage). Ask them in that order when something times out.

::: deeper
**Kafka in Kubernetes.** Brokers are StatefulSet pods with stable names. Internal clients use the headless-service names. For external access, each broker gets its own `LoadBalancer`, `NodePort` or Gateway route with a distinct advertised address. Operators such as Strimzi generate these for you, including the per-broker `advertised.listeners`. Doing it by hand is where the mistakes happen.

**KRaft and the controller listener.** In clusters that use KRaft instead of ZooKeeper, controllers have their own listener (`controller.listener.names`) and their own network path. Check your Kafka version's documentation before copying an older `server.properties`.

**Consumers and zones.** Follower fetching (KIP-392) lets consumers read from a replica in their own zone, which cuts the cross-zone traffic estimated in the cost topic. It needs `broker.rack` on the brokers, `replica.selector.class=org.apache.kafka.common.replica.RackAwareReplicaSelector` in the broker configuration, and a matching `client.rack` on the consumer.

**Spark shuffle networking.** The block transfer service streams shuffle files between executors; its throughput depends on network bandwidth and on the number of connections (`spark.shuffle.io.numConnectionsPerPeer`). An external shuffle service or remote shuffle storage moves that traffic off the executors. On Kubernetes, executors are pods reaching the driver through a headless service or pod IP.

**Latency and private endpoints.** Private Google Access and PSC change the route, not the distance: BigQuery in `US` and compute in Europe is still a long round trip with a per-GiB charge. Private access is about *exposure*, not speed.

> **Interview:** "Our Kafka clients connect but then time out. Why?" The bootstrap address works, but the metadata returns broker addresses from `advertised.listeners` that the client cannot resolve or reach. Fix the advertised listener for the network the client is on (use one listener per network) and make sure each broker's advertised address is reachable.

> **Interview:** "Why does a Spark job started from a laptop hang after submitting?" Executors connect back to the driver on its host and port; if the laptop is behind NAT or a firewall they never register. Run the driver inside the cluster network, or set `spark.driver.host` and fixed driver and block manager ports and open them.
:::

::: check
?? What is the difference between `listeners` and `advertised.listeners`?
`listeners` is what the broker binds to. `advertised.listeners` is what clients are told to connect to. Clients must be able to resolve and reach the advertised addresses.

?? Executors can reach the Spark master but the job never starts, and the driver runs on a laptop. Why?
Executors must open connections back to the driver's host and port. A laptop behind NAT or a VPN without those ports open is not reachable, so no executor registers.

?? Which virtual IP name would you use so that BigQuery is reachable privately and only VPC Service Controls-supported APIs can be used?
`restricted.googleapis.com` (199.36.153.4/30), with DNS for `*.googleapis.com` pointing to it.
:::

::: resources
- Article: [Kafka listeners explained (Robin Moffatt)](https://rmoff.net/2018/08/02/kafka-listeners-explained/) · the clearest walkthrough of advertised listeners
- Docs: [Kafka broker configuration](https://kafka.apache.org/documentation/#brokerconfigs) · `listeners`, `advertised.listeners`, `listener.security.protocol.map`
- Docs: [Spark security: configuring ports for network security](https://spark.apache.org/docs/latest/security.html) · every Spark port and config key
- Docs: [Private Google Access](https://docs.cloud.google.com/vpc/docs/configure-private-google-access) · VIPs, DNS records, enabling per subnet
- Docs: [Set up private connectivity to Google APIs](https://docs.cloud.google.com/vpc-service-controls/docs/set-up-private-connectivity) · VPC Service Controls with private access
- Video: [Kafka server configuration: listeners vs advertised.listeners](https://www.youtube.com/watch?v=FaO-066VuO4) · a short worked example
- Video: [Spark Shuffle Deep Dive](https://www.youtube.com/watch?v=sCwcatoLquE) · what moves across the network during a shuffle
:::

### IPv6, dual-stack and multi-cloud networking in practice

::: plain
IPv4 is a town that ran out of house numbers, so everyone shares front doors (NAT) and squeezes new houses into spare plots. IPv6 is a new country with so many house numbers that every device can have its own. The catch is that both countries exist at once for decades, so most places keep two road systems (dual-stack) or build bridges between them (translation), and every company that owns several clouds has to make sure the street numbering never clashes.
:::

**Why IPv6.** IPv4 has about 4.3 billion addresses, and the registries that hand them out have run out of new blocks. **IPv6** uses 128-bit addresses (written in hex, for example `2001:db8::1`; `2001:db8::/32` is the range reserved for documentation) and a standard subnet is a `/64`. You met the basics in the IP section; here is what matters operationally.

**Dual-stack.** A **dual-stack** host or network runs IPv4 and IPv6 at the same time, with an address of each kind and a route for each. Clients prefer IPv6 when both work, and the **Happy Eyeballs** algorithm (RFC 8305) starts an IPv4 attempt shortly after the IPv6 one, so users do not wait long if one family is broken. Most public services you use are dual-stack. I checked this machine against `example.com`:

```bash
dig +short AAAA example.com          # the IPv6 address(es)
curl -4 -s -o /dev/null -w 'v4 http=%{http_code}\n' https://example.com
curl -6 -s -o /dev/null -w 'v6 http=%{http_code}\n' https://example.com
# Output:
# 2606:4700:9765:72db:f276:80e:ef6b:ff98     <- an AAAA record exists (a public address)
# v4 http=200
# v6 http=200
```

The `-4` and `-6` flags force the address family, which is the quickest way to find out whether an outage is IPv6-only. Whether the last line works for you depends on your own network; many home and office networks still have no IPv6.

**Addressing in the cloud.** Google Cloud supports dual-stack subnets in custom-mode VPCs: each subnet gets a `/64`, and each VM interface receives a `/96` out of it. Addresses are **internal** (unique local addresses, ULA, from a `/48` that Google assigns within `fd20::/20`, not routable on the internet) or **external** (global unicast addresses that are internet-routable). The gcloud flags exist (`--stack-type=IPV4_IPV6`, `--ipv6-access-type=INTERNAL|EXTERNAL` on subnets; `--enable-ula-internal-ipv6` on networks; I confirmed all three in the help output), but I did not run them. Other clouds differ in detail, but the design ideas carry over: a `/64` per subnet, no NAT for IPv6 by default, and the firewall is the only thing that stops inbound connections, because there is no NAT to hide behind.

> **Pitfall:** "IPv6 has no NAT, so it is less secure." Not true: NAT is not a security feature. But it is true that an IPv6 host with a public address and no firewall is directly reachable. Check that firewall rules and security groups cover IPv6 as well as IPv4. Many incidents come from a locked-down IPv4 rule set and an open IPv6 one.

**Unique local addresses for private networks.** RFC 4193 defines ULA: the prefix `fd00::/8` plus 40 random bits gives your organisation a `/48` that is almost certainly unique, the IPv6 equivalent of RFC 1918 private ranges, without the collision problem (random bits replace the "everyone picks 10.0.0.0/8" habit). Python's `ipaddress` module is enough to try it, and to plan a multi-cloud IPv4 space too:

```python
import ipaddress as ip, secrets

raw = int.from_bytes(b"\xfd" + secrets.token_bytes(5) + bytes(10), "big")
ula = ip.IPv6Network((raw, 48))
print("your own ULA /48 (random each run):", ula)
print("first three /64 subnets:", [str(s) for s in list(ula.subnets(new_prefix=64))[:3]])
print("/64 subnets in a /48:", 2**16)
print("addresses in one /64:", 2**64)

pool = ip.ip_network("10.64.0.0/12")
blocks = pool.subnets(new_prefix=16)
plan = {name: next(blocks) for name in
        ["gcp-eu", "gcp-us", "aws-eu", "aws-us", "azure-eu", "onprem-dc1"]}
for k, v in plan.items():
    print(f"{k:12} {v}")
print("unused /16 blocks left:", sum(1 for _ in blocks))
vals = list(plan.values())
print("any overlap:", any(a.overlaps(b) for i, a in enumerate(vals) for b in vals[i+1:]))
# Output (the ULA prefix is random, so yours differs):
# your own ULA /48 (random each run): fd0a:4619:4369::/48
# first three /64 subnets: ['fd0a:4619:4369::/64', 'fd0a:4619:4369:1::/64', 'fd0a:4619:4369:2::/64']
# /64 subnets in a /48: 65536
# addresses in one /64: 18446744073709551616
# gcp-eu       10.64.0.0/16
# gcp-us       10.65.0.0/16
# aws-eu       10.66.0.0/16
# aws-us       10.67.0.0/16
# azure-eu     10.68.0.0/16
# onprem-dc1   10.69.0.0/16
# unused /16 blocks left: 10
# any overlap: False
```

A `/48` holds 65,536 subnets of `/64`, each with more addresses than the whole IPv4 internet squared, so IPv6 planning is about tidy hierarchy, not conserving addresses. The IPv4 half of the script is the multi-cloud lesson: reserve one big block, hand each cloud and region a fixed-size slice, and keep the register in version control.

**Multi-cloud in practice.** Connecting clouds uses the tools from earlier topics: HA VPN between Google Cloud and AWS or Azure gateways (BGP over IPsec), Cross-Cloud Interconnect, or a colocation facility with links to each cloud. What bites teams:

- **Overlapping ranges**, again. Three teams each took `10.0.0.0/16` in their own cloud; the merger cannot connect them.
- **Non-transitive connectivity.** Peering in each cloud is not transitive, so a hub (a transit network, Network Connectivity Center, AWS Transit Gateway) is needed to join more than two networks.
- **DNS.** Each cloud has its own private DNS. Use forwarding between them, or one authoritative system with conditional forwards.
- **Egress cost.** Data leaving any cloud is billed as egress. Replicating a warehouse across clouds continuously can cost more than the storage. Design data gravity: keep compute next to data.
- **Identity and policy.** Firewall rule models differ (tags in Google Cloud, security groups in AWS), so a single policy language or a shared controller helps.
- **Public IPv4 now has a price.** AWS has charged for every public IPv4 address since 1 February 2024, at a published hourly rate, so removing needless public IPv4 addresses and using IPv6 or private connectivity is also a cost topic.

**Living with IPv4-only systems.** When an IPv6-only network must reach IPv4-only services, **NAT64** with **DNS64** synthesises IPv6 addresses for IPv4 destinations (RFC 6052, 6146 and 6147) so an IPv6-only client can reach them through a translator. It is mainly found in mobile networks and some cloud designs. Inside Kubernetes, dual-stack clusters give pods and services both address families, which is supported by Kubernetes and by GKE; test every component (ingress, policies, monitoring) because support is uneven.

> **Tip:** Adopt IPv6 at the edge first: a dual-stack global load balancer gives users IPv6 without changing your backends (the proxy terminates IPv6 and talks IPv4 to the backends). Move inward only when you have a reason.

::: deeper
**The adoption reality.** IPv6 traffic share has grown steadily for years, but it varies greatly by country, ISP and type of network, and enterprise networks and many cloud-internal designs remain IPv4. Google publishes measured adoption statistics; look at the live page rather than remembering a percentage.

**Addressing details.** An IPv6 interface normally has several addresses (link-local `fe80::/10`, a global or unique local one, and possibly temporary privacy addresses). **SLAAC** (stateless address autoconfiguration) lets hosts build their own address from a router advertisement; **DHCPv6** can hand out addresses or other settings. In cloud VPCs the platform assigns addresses to VM interfaces, so you rarely run these yourself.

**Fragmentation and MTU.** IPv6 routers never fragment packets; only the sender does, after Path MTU Discovery. ICMPv6 "Packet Too Big" messages must not be blocked by firewalls, or large transfers stall, a classic IPv6-only outage. Tunnels (VPN, overlay networks, cloud gateways) reduce the usable MTU, so check the MTU on hybrid links.

**Happy Eyeballs and debugging.** When "the site is slow only for some users", the cause is sometimes a broken IPv6 path that each client falls back from after a delay. `curl -4` versus `curl -6`, and comparing `dig A` and `dig AAAA`, narrows it.

**Address selection.** Hosts choose source and destination addresses with the rules in RFC 6724; a dual-stack host with a ULA address generally prefers global addresses for internet destinations but may prefer the ULA for another ULA.

> **Interview:** "Is IPv6 more secure than IPv4 because there is no NAT?" No. NAT is not a security boundary. Security comes from the stateful firewall that denies inbound connections by default. IPv6 removes NAT, so the firewall rules matter even more, and they must cover both address families.

> **Interview:** "How would you connect three clouds and a data centre without overlapping addresses?" Start with a central address plan carved from one large block, one slice per cloud and region. Use a hub (transit network or Network Connectivity Center) because peering is not transitive, BGP over VPN or Interconnect for dynamic routes, DNS forwarding between the private zones, and watch egress costs for any cross-cloud data flow.
:::

::: check
?? What is a `/64` in IPv6 and why is it the normal subnet size?
It is a prefix of 64 bits, leaving 64 bits for the host part. The standard subnet size is a `/64` because mechanisms such as SLAAC assume a 64-bit interface identifier.

?? A service works over IPv4 but times out for some users. How do you test whether IPv6 is involved?
Compare `curl -4` and `curl -6`, and `dig A` against `dig AAAA`. A missing or broken AAAA path makes dual-stack clients wait for a fallback to IPv4.

?? Why does peering three clouds in a chain not give full connectivity?
Peering and similar links are usually not transitive, so the middle network does not forward between the outer two. Use a hub with routing between all of them.
:::

::: resources
- Docs: [Google Cloud VPC subnets: IPv6](https://docs.cloud.google.com/vpc/docs/subnets) · internal and external IPv6, the `/64` per subnet and ULA ranges
- Spec: [RFC 4193: Unique Local IPv6 Unicast Addresses](https://www.rfc-editor.org/rfc/rfc4193) · how to generate a ULA prefix
- Spec: [RFC 8305: Happy Eyeballs Version 2](https://www.rfc-editor.org/rfc/rfc8305) · how clients choose between IPv6 and IPv4
- Spec: [RFC 6052: IPv6 Addressing of IPv4/IPv6 Translators](https://www.rfc-editor.org/rfc/rfc6052) · the address format behind NAT64
- Video: [IPv6 Buzz: Are We Stuck With Dual-Stack Forever?](https://www.youtube.com/watch?v=zIk7H_x5oq8) · a Packet Pushers discussion of transition
- Video: [IPv6 Lessons, Lecture 01: Dual Stack](https://www.youtube.com/watch?v=Tta62idDrkM) · a university-style introduction
- Article: [Google IPv6 adoption statistics](https://www.google.com/intl/en/ipv6/statistics.html) · live measured adoption
:::

## Wrap-up

### Cheat sheet

| Topic | Remember |
|---|---|
| VPC scope on Google Cloud | VPC, routes and firewall rules are global; subnets are regional |
| Reserved addresses | 4 per primary IPv4 subnet range: network, gateway, second-to-last, broadcast |
| Private VM to the internet | Cloud NAT (on a Cloud Router); to Google APIs: Private Google Access |
| Address planning | One register, no overlaps, custom-mode VPCs; check with Python `ipaddress.overlaps` |
| Firewall defaults | Implied deny ingress and allow egress; rules are stateful; lower priority number wins; deny wins a tie |
| Firewall targets | Service accounts for real boundaries; network tags are editable by anyone with VM edit rights |
| Blocked connection symptom | Hangs then times out (dropped); "refused" means a reachable host with nothing listening |
| Peering | Private routing between two VPCs, no overlap, not transitive, firewall rules not shared |
| Hybrid links | HA VPN (IPsec, BGP, quick); Interconnect (dedicated or partner, not encrypted by default) |
| Service sharing | Private Service Connect: one internal IP, consumer-initiated, no range coordination |
| Load balancer choice | Proxy (HTTP, TLS, retries) versus passthrough (client IP kept, any protocol); global external uses one anycast IP |
| Health checks | Probes come from Google ranges; allow them in the firewall or backends look unhealthy |
| Cost shape | Ingress and same-zone free; cross-zone, cross-region, internet egress, NAT and load balancer data charged |
| Container networking | Namespace plus veth pair plus bridge; MASQUERADE for outbound, DNAT for published ports |
| Kubernetes Service | ClusterIP is virtual: kube-proxy or eBPF rewrites it to a ready pod; balances per connection |
| NetworkPolicy | Allow-only, additive; pods open until selected; needs an enforcing CNI; allow DNS with egress deny |
| ndots:5 | Names with fewer than 5 dots try search domains first; add a trailing dot to skip |
| Kafka | Bootstrap returns advertised listeners; clients must reach those exact addresses |
| Spark | Executors connect back to the driver; pin `spark.driver.port` and `spark.blockManager.port` behind firewalls |
| IPv6 | `/64` per subnet, ULA `fd00::/8` for private use, firewall both families, use `curl -4` and `-6` to debug |

### Practice

::: try
**1. Plan a subnet layout (typical design task).** Your VPC uses the pool `10.0.0.0/16`, and `10.0.0.0/20` is already taken by an on-premises network that will connect later. Write a function that allocates non-overlapping subnets for: `gke-nodes` (200 hosts), `gke-pods` (3,000 addresses), `data` (500 hosts) and `bastion` (6 hosts), remembering that Google Cloud reserves four addresses in each range and that the smallest subnet is a `/29`. Print each subnet and its usable count.
:::

?? A solution to 1

```python
import ipaddress as ip, math

def allocate(pool, existing, requests):
    used = [ip.ip_network(x) for x in existing]
    result = {}
    for name, hosts in sorted(requests.items(), key=lambda kv: -kv[1]):   # largest first
        need = hosts + 4
        prefix = 32 - max(3, math.ceil(math.log2(need)))                  # /29 is the smallest
        for cand in ip.ip_network(pool).subnets(new_prefix=prefix):
            if not any(cand.overlaps(u) for u in used):
                result[name] = cand
                used.append(cand)
                break
        else:
            raise ValueError(f"no room for {name}")
    return result

plan = allocate("10.0.0.0/16", ["10.0.0.0/20"],
                {"gke-nodes": 200, "gke-pods": 3000, "data": 500, "bastion": 6})
for k, v in plan.items():
    print(f"{k:10} {str(v):16} usable={v.num_addresses-4}")
# Output:
# gke-pods   10.0.16.0/20     usable=4092
# data       10.0.32.0/23     usable=508
# gke-nodes  10.0.34.0/24     usable=252
# bastion    10.0.35.0/28     usable=12
```

Allocating the largest blocks first keeps them aligned and leaves small gaps at the end, and every candidate is checked against the on-premises range. (In a real GKE cluster the pod range is a secondary range, and its size follows max pods per node times the node count, so check that arithmetic too.)

::: try
**2. Predict the firewall verdict.** An ingress rule set has: priority 1000 allow `tcp:5432` from `10.10.0.0/20`; priority 900 deny `tcp:5432` from `10.10.4.0/24`; priority 1000 deny `tcp:22` from `10.10.0.0/20`; and the implied deny. What happens to (a) `10.10.1.5` to port 5432, (b) `10.10.4.9` to 5432, (c) `10.10.1.5` to 22, (d) `192.0.2.7` to 5432? Then write a 10-line evaluator to confirm.
:::

?? A solution to 2

```python
import ipaddress as ip
rules = [(1000, "allow", "10.10.0.0/20", 5432),
         (900,  "deny",  "10.10.4.0/24", 5432),
         (1000, "deny",  "10.10.0.0/20", 22),
         (65535, "deny", "0.0.0.0/0", None)]      # implied deny ingress
def verdict(src, port):
    hits = [r for r in rules if ip.ip_address(src) in ip.ip_network(r[2]) and r[3] in (port, None)]
    best = min(h[0] for h in hits)
    tier = [h for h in hits if h[0] == best]
    return "deny" if any(h[1] == "deny" for h in tier) else "allow"
for src, port in [("10.10.1.5", 5432), ("10.10.4.9", 5432), ("10.10.1.5", 22), ("192.0.2.7", 5432)]:
    print(src, port, verdict(src, port))
# Output:
# 10.10.1.5 5432 allow
# 10.10.4.9 5432 deny
# 10.10.1.5 22 deny
# 192.0.2.7 5432 deny
```

(a) Only the allow matches, so it is allowed. (b) Both the allow at 1000 and the deny at 900 match; 900 is the lower number, so the deny wins. (c) The deny for port 22 matches, and nothing allows port 22. (d) No explicit rule matches, so the implied deny applies.

::: try
**3. Interview: "Kafka clients from outside our VPC connect but cannot produce."** Describe the cause, and write the listener configuration that fixes it for one broker that serves internal clients on port 9092 and external clients on port 9093 with TLS.
:::

?? A solution to 3
The bootstrap connection returns metadata with the broker's advertised address, which is an internal name that external clients cannot resolve or reach. The fix is a separate listener per network, each with an advertised address valid for that network:

```properties
listeners=INTERNAL://0.0.0.0:9092,EXTERNAL://0.0.0.0:9093
advertised.listeners=INTERNAL://kafka-0.kafka.data.svc.cluster.local:9092,EXTERNAL://kafka-0.example.com:9093
listener.security.protocol.map=INTERNAL:PLAINTEXT,EXTERNAL:SSL
inter.broker.listener.name=INTERNAL
```

External clients bootstrap on `kafka-0.example.com:9093`, so they receive external addresses. Each broker needs its own externally reachable name (not one shared load balancer address), a firewall rule that allows the external port, and TLS plus authentication on the external listener.

::: try
**4. Interview: "A pod cannot reach a service by name. Walk me through debugging."** Give the order of checks.
:::

?? A solution to 4
Work from the name downwards. (1) From a debug pod in the same namespace, run `nslookup web.data.svc.cluster.local` (or `dig`). If it fails, look at CoreDNS pods and at any NetworkPolicy that blocks port 53. (2) If the name resolves, check that the Service has endpoints (`kubectl get endpointslices -l kubernetes.io/service-name=web`); no endpoints means the selector does not match ready pods or the pods are failing readiness. (3) Try the pod IP directly with `curl`; if that fails the problem is the pod, a container port mismatch, or a NetworkPolicy. (4) Try the ClusterIP and port; if that fails but the pod IP works, inspect kube-proxy or the CNI dataplane. (5) Check NetworkPolicies on both ends (the sender's egress and the receiver's ingress) and the cloud firewall for node-to-node traffic. (6) For external clients, check the Ingress or load balancer and its health checks. Each step removes one layer, and the order matches how the packet is processed.

::: try
**5. Estimate and reduce a bill.** A Kafka cluster in three zones (replication factor 3) ingests 2 TiB per day with one consumer group, and the cross-zone rate is the documented figure of about 0.01 USD per GiB. Using the model in the cost topic, what is the approximate monthly cross-zone cost, and what single change removes the largest avoidable part?
:::

?? A solution to 5
Doubling the 1 TiB example gives about twice its figures: producers to leaders about 1,365 GiB per day, replication 4,096 GiB per day, consumers about 1,365 GiB per day, total about 6,827 GiB per day, or roughly 2,048 USD per month at the assumed rate. The avoidable part is the consumer traffic (about 410 USD per month in this model): enable follower fetching so consumers read from a replica in their own zone, by setting `broker.rack` and `replica.selector.class=org.apache.kafka.common.replica.RackAwareReplicaSelector` on the brokers and `client.rack` on the consumer. Replication stays, because it is what protects you from a zone failure. The numbers are an estimate from an assumed rate; check the pricing page and your actual billing data before acting.

### What comes next

You can now plan a Google Cloud network, write and debug firewall rules, choose between peering, VPN, Interconnect and Private Service Connect, pick a load balancer, read the network part of a cloud bill, explain what Docker and Kubernetes do with bridges, iptables and DNS, and avoid the Kafka, Spark and BigQuery address mistakes. The next section, **Observing and troubleshooting networks**, turns to the question you will face in every incident: something is slow or broken, and you must find where. It covers the tools that show what is really on the wire (`ping`, `traceroute`, `curl`, `dig`, `ss`, packet capture with `tcpdump` and Wireshark) and a method for narrowing a problem down layer by layer, using many of the commands that appeared in this section.
