This section is where the course turns from "how networks work" to "how networks are defended". It is written for a data engineer who has read the earlier sections: you know how packets, TCP, DNS and TLS work (netintro to transport, appnet), how cloud networks are laid out (cloudnet), the basic security vocabulary (secfund), cryptography and identity (crypto, iam), and the web attacks of the previous section (websec). Here you meet the controls that sit between machines: firewalls, segmentation, intrusion detection, web application firewalls, VPNs and DNS security. Then you meet the network attacks those controls exist for, and, for each one, how a defender sees it.

**What you will be able to do afterwards**

- Write and test a stateful firewall policy with `iptables` and `nftables`, and explain why connection tracking, default-deny and rule order matter.
- Design zones (internet, DMZ, application, data, management), explain why flat networks are dangerous, and sketch micro-segmentation for a cloud or Kubernetes platform.
- Explain how signature-based and behaviour-based detection differ, read an IDS alert, and describe what Snort, Suricata and Zeek each do.
- Describe how reconnaissance, ARP spoofing, rogue DHCP, TLS interception, DoS and Wi-Fi attacks work, at concept level, and name the log line, counter or control that reveals or stops each one.
- Build baselines and simple detectors (scan, beaconing, exfiltration, DNS tunnelling) and talk through four famous breaches as a defender.

**The big picture.** Defence on a network is **layers plus visibility**. Layers: a perimeter firewall, segmentation inside, a WAF in front of web apps, strong remote access, and protected DNS. Visibility: logs, flow records, alerts and packet captures that tell you when a layer failed. No single control is enough, and every control also produces data. The attacker's job is to find the flat, unwatched path; yours is to make every path narrow and noisy.

**A note on the examples.** Everything that ran here ran on one Mac, in short-lived containers from the local `kindest/node` image (which has `iptables`, `nft`, `conntrack`, `ss`, `curl` and `perl`), or as small Python scripts working on `127.0.0.1` or on data the script generates. Nmap, Suricata, Snort, Zeek, ModSecurity and the commercial products are **not installed** on the machine used to write this, so their commands and rules are shown as documentation and are marked *not run*. Container and veth addresses such as `172.22.0.2` are throwaway values; public addresses use documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`). Nothing here targets any host that does not belong to you, and you should never scan, spoof, flood or probe a network you do not own or have written permission to test.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Practise only in containers or virtual machines you create. A Docker network with two or three containers is enough for every lab in this section, and deleting it afterwards leaves nothing behind.

## Defences

A defence is a rule about who may talk to whom, plus a record of what happened. The six topics in this group go from the oldest and most general control, the firewall, to the more specialised ones: segmentation to limit the blast radius, intrusion detection to watch what the firewall allows, a WAF for web traffic, VPNs for remote access, and DNS security. Read them as layers of one design, not six products.

As you read, keep asking two questions for every control: what does it see (a packet header, a whole connection, decrypted HTTP, a DNS name), and what does it decide (allow, drop, alert, rewrite)? A control can only defend what it can see, which is why encryption, cloud load balancers and tunnels keep changing where each control must sit.

### Firewalls: packet filters, stateful inspection, iptables, nftables and next-generation firewalls

::: plain
A firewall is a security guard at a door with a list. A simple guard checks each person against the list every time: "name on the list, in; not on the list, out". A smarter guard also remembers who went in, so when that person walks back out with a visitor, they are let through without re-checking the list. Most people also want the guard to refuse anyone not named, rather than let in everyone not banned.
:::

**Packet filters and stateful inspection.** A **packet filter** looks at each packet alone: source and destination IP address, protocol, port numbers and TCP flags. It decides from a rule list and has no memory. The problem is replies. If your server may receive connections on port 443, its reply packets go *out* from port 443 to a random high port on the client. A stateless filter needs rules for both directions and cannot tell a real reply from a forged packet that looks like one.

A **stateful firewall** keeps a **connection-tracking table** (on Linux, *conntrack*). The first packet of a connection (a TCP SYN) is checked against the rules. If it is allowed, the firewall records the connection. Later packets that belong to it are in state `ESTABLISHED`, and a single early rule accepts them without looking at the port rules again. Packets that fit no connection and are not valid starts are `INVALID` and are normally dropped. This gives you a much shorter rule list: rules describe *who may start connections*, and the table handles the rest.

[[fig:netsecdef_fwflow]]

**Default deny.** A firewall has a **default policy** for packets that match no rule. Set it to drop, then allow only what you need. The opposite (allow by default, block known bad) is a list of things you remembered to think of; default deny is a list of things you decided on.

**DROP versus REJECT.** `DROP` discards the packet silently, so the sender waits and times out. `REJECT` sends back an error (a TCP reset or an ICMP message), so the sender fails fast. DROP slows scanners and hides the host, but makes legitimate mistakes hard to debug. REJECT is friendlier inside your own networks.

**A real experiment with `iptables`.** The lab used two containers on a user-defined Docker network called `netsecdef`. The server container had `--cap-add NET_ADMIN` (needed to change firewall rules) and two tiny Perl listeners on ports 8080 and 9090. The rules below ran as the first step:

```bash
iptables -P INPUT DROP                                   # default deny
iptables -A INPUT -i lo -j ACCEPT                        # loopback is always fine
iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A INPUT -p tcp --dport 8080 -m conntrack --ctstate NEW -j ACCEPT
iptables -A INPUT -p tcp --dport 9090 -j REJECT --reject-with tcp-reset
iptables -S INPUT
```

Output of `iptables -S INPUT` (the tool normalises the rules it stored):

```text
-P INPUT DROP
-A INPUT -i lo -j ACCEPT
-A INPUT -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
-A INPUT -p tcp -m tcp --dport 8080 -m conntrack --ctstate NEW -j ACCEPT
-A INPUT -p tcp -m tcp --dport 9090 -j REJECT --reject-with tcp-reset
```

From the client container, three `curl` calls gave three different behaviours:

```text
8080 -> 200                  (allowed: HTTP 200)
9090 curl exit 7             (REJECT: connection refused at once)
7777 curl exit 28            (no rule matched, policy DROP: timed out after 3 s)
```

Exit code 7 means "failed to connect" and 28 means "operation timed out". That one difference is what a scanner sees: a closed port that answers with a reset, versus a filtered port that stays silent. The counters from `iptables -L INPUT -n -v` showed the policy had dropped 3 packets (the timed-out SYN and its retries).

**Why the `ESTABLISHED` rule matters.** The lab then deleted rule 2 and repeated the request to 8080. It timed out (exit 28), because the client's later packets (the ACK and the HTTP request) no longer matched any rule and fell to the default DROP. Re-adding the rule with `iptables -I INPUT 2 ...` made `curl` work again.

> **Pitfall:** Order matters. Rules are read top to bottom and the first match wins. Putting a broad `ACCEPT` above a specific `DROP` makes the drop unreachable. Always list with `-S` or `-L --line-numbers` after editing, and never test a remote firewall change without a way back in (a scheduled rule flush, or console access).

**The same policy in `nftables`.** `nftables` is the modern Linux replacement for the separate `iptables`, `ip6tables` and `ebtables` tools. One tool and one syntax cover IPv4, IPv6 and bridges, with sets and maps built in. The lab replaced the rules with this file (loaded by `nft -f`):

```text
flush ruleset
table inet filter {
  set allowed_admin { type ipv4_addr; elements = { 172.22.0.3 } }
  chain input {
    type filter hook input priority 0; policy drop;
    iif lo accept
    ct state established,related accept
    ct state invalid drop
    tcp dport 8080 ct state new limit rate 5/second burst 5 packets accept
    tcp dport 9090 ip saddr @allowed_admin accept
    counter comment "default drop"
  }
}
```

`nft list ruleset` printed it back, with `priority 0` shown as `priority filter`. `curl` to 8080 and to 9090 from the allowed address both returned 200. Then 30 quick new connections to 8080 were made in a loop: in that run 25 succeeded and 5 failed, and the final counter showed `packets 5 bytes 300` in the default-drop rule. The limit rule lets 5 new connections per second plus a burst of 5 through and the rest fall to the drop. The exact split changes from run to run with timing.

**Next-generation firewalls (NGFW).** A next-generation firewall adds application awareness (it identifies "this is Zoom, not just TCP 443"), user identity, TLS inspection, built-in intrusion prevention and threat feeds. It is a stateful firewall plus several of the controls in this section in one box or cloud service. The trade is cost, complexity and the privacy and trust issues of decrypting traffic. Cloud equivalents are security groups (stateful, allow-only, attached to instances) and network ACLs (often stateless, subnet level, with allow and deny), which you met in the cloudnet section.

> **Tip:** Log the drops, but rate-limit the log rule, otherwise a scan or flood fills your disk with log lines. In `nftables` add `limit rate 5/minute` before `log`.

::: deeper
**Netfilter hooks.** Both tools configure the same kernel framework, **netfilter**. A packet meets up to five hook points: *prerouting* (just arrived), *input* (for this host), *forward* (being routed through this host), *output* (created by this host) and *postrouting* (about to leave). A host firewall mostly uses input and output; a router or gateway uses forward. The segmentation lab in the next topic uses forward.

**`iptables` is often `nftables` underneath.** In the container, `iptables --version` reports `iptables v1.8.11 (nf_tables)`: the familiar command is a compatibility layer that writes `nftables` rules. The older backend is called `iptables-legacy`. Mixing tools that use different backends on one host is a classic source of "rules that are there but do nothing". Choose one.

**Docker and firewalls.** Docker manages its own `iptables` chains for published ports and bridge isolation. Rules you add to `INPUT` do not filter traffic to published container ports, because that traffic is forwarded. Docker provides a `DOCKER-USER` chain for your own forward rules. This surprises many people who "blocked" a port on the host and found it still reachable.

**Connection tracking limits.** The conntrack table has a maximum size. A flood of new connections can fill it, after which new legitimate connections are dropped and the kernel logs `nf_conntrack: table full, dropping packet`. Entries also have timers: `conntrack -L` in the lab listed a finished flow as `tcp 6 9 CLOSE ... [ASSURED]`, where 9 is the seconds left before it is removed. Tune size and timeouts on busy gateways, and for very high volume consider stateless rules for pure UDP services.

**Stateless still has a place.** Routers and cloud network ACLs use stateless rules because they are cheap to evaluate at line rate, and because a stateless rule is predictable. If you use them, remember to allow the return traffic (the ephemeral port range) explicitly.

> **Interview:** "What is the difference between a stateless and a stateful firewall?" A stateless filter judges every packet alone from header fields, so it needs rules for both directions and cannot tell a genuine reply from a crafted packet. A stateful firewall tracks connections: it checks the rules when a connection starts, records it, and accepts the matching replies automatically. That gives shorter rules, and it can drop invalid packets that do not belong to any connection.

> **Interview:** "Why default deny?" Because it inverts the failure mode. With default deny, a forgotten service is unreachable until someone decides to expose it. With default allow, a forgotten service is exposed until someone notices.

> **Interview:** "Security group versus network ACL in AWS?" Security groups are stateful, attached to instances or network interfaces, and only allow. Network ACLs are stateless, attached to subnets, and have numbered allow and deny rules for both directions. Use security groups as the main control and ACLs as a coarse extra layer.
:::

::: check
?? Why does a stateful firewall usually have a rule for `ESTABLISHED,RELATED` near the top?
It accepts all packets that belong to a connection the firewall already approved, so the replies of allowed connections pass without extra rules, and the port rules only have to describe who may start a connection. In the lab, deleting that rule made even an allowed port time out.

?? What does a client see when the firewall uses `REJECT` versus `DROP`, and why does it matter for a scanner?
`REJECT` answers straight away (a reset or ICMP error), so the port looks closed and fails fast (curl exit 7 in the lab). `DROP` stays silent, so the client waits and times out (exit 28), and a scanner reports the port as "filtered" and takes much longer.

?? Why might your `INPUT` rule not block a port published by a Docker container?
Published container ports are reached through the forward path (NAT to the container), not the host's input path, so `INPUT` rules never see that traffic. Use the `DOCKER-USER` chain or avoid publishing the port.
:::

::: resources
- Docs: [nftables wiki](https://wiki.nftables.org/wiki-nftables/index.php/Main_Page) · official quick reference, sets, maps and examples
- Docs: [iptables-extensions man page](https://man7.org/linux/man-pages/man8/iptables-extensions.8.html) · every match and target such as `conntrack` and `REJECT`
- Article: [What is a firewall?](https://www.cloudflare.com/learning/security/what-is-a-firewall/) · Cloudflare Learning Center overview of firewall types
- Article: [Nftables on the Arch wiki](https://wiki.archlinux.org/title/Nftables) · clear worked examples and a migration table from iptables
- Spec: [NIST SP 800-41 Rev. 1: Guidelines on Firewalls and Firewall Policy](https://csrc.nist.gov/pubs/sp/800/41/r1/final) · the government reference for policy design
- Video: [Stateful Firewall Explained: connection tracking](https://www.youtube.com/watch?v=Zk62_tVRAQo) · conntrack and stateful rules walked through
- Video: [Tutorial: Firewalls with nftables (The Linux Foundation)](https://www.youtube.com/watch?v=EGKhIljDPCw) · a conference talk on writing nftables rulesets
:::

### Network segmentation, DMZs and micro-segmentation

::: plain
Think of a ship with watertight compartments. If one compartment floods, the doors shut and the ship stays afloat. A **flat network** is a ship with no walls: one hole and everything goes under. Segmentation builds the walls, and a **DMZ** is the lobby of the building, where visitors meet your reception desk without ever walking into the offices.
:::

**The problem with flat networks.** On a flat network every machine can reach every other machine on every port. An attacker who compromises one laptop or one web server, through phishing or an unpatched app, can then scan and attack everything else. Security people call this **lateral movement**, and it is how many breaches turn from "one machine" into "the whole company". Segmentation is the main structural defence: it cannot stop the first compromise, but it limits what the second and third steps can reach.

**Zones.** A **zone** is a group of systems with the same trust level and the same rules. A common design:

| Zone | What lives there | Who may reach it |
|---|---|---|
| Internet | untrusted clients | reaches the DMZ on 80 and 443 only |
| DMZ | reverse proxy, WAF, public load balancer, mail gateway | reaches the app zone on specific ports |
| Application | web and API servers | reaches the data zone on database ports |
| Data | databases, Kafka, storage | only accepts from the app zone; no internet access |
| Management | bastion host, monitoring, logging | reaches other zones on admin ports; reachable only by MFA-protected VPN |

The name **DMZ** (demilitarised zone) comes from the military term: a buffer between two sides. Public-facing services live there because they are the ones most likely to be attacked. If the proxy is taken over, the attacker is still outside the application and data zones.

[[fig:netsecdef_zones]]

**How segments are enforced.** You can separate networks with **VLANs** (virtual LANs: separate broadcast domains on the same switches, covered in the link section) plus a router or firewall that controls traffic between them. In the cloud you use separate VPCs or subnets with route tables, security groups and network ACLs. In Kubernetes you use **network policies**. The critical point is that traffic between zones must pass through something that filters it. Two VLANs joined by a router that allows everything are still flat.

**A real lab.** Three containers and two Docker networks reproduce the idea: `netsecdef` (web tier) and `netsecdef-db` (data tier), joined by a router container that has `net.ipv4.ip_forward=1` and `NET_ADMIN`. The web and database containers got a static route to the other network through the router.

Step 1, with the router forwarding everything (a "flat" network): the web container reached the database container on both test ports, 5432 and 8000. Both `curl` calls returned `hi`.

Step 2, the router gets a forward policy:

```text
table inet seg {
  chain forward {
    type filter hook forward priority 0; policy drop;
    ct state established,related accept
    ct state invalid drop
    ip saddr 172.22.0.0/16 ip daddr 172.23.0.3 tcp dport 5432 accept
    log prefix "seg-drop " counter
  }
}
```

Results after loading it:

```text
web -> db :5432             hi, exit 0     (the one allowed path)
web -> db :8000             exit 28        (time out, dropped)
db  -> web (new connection) exit 28        (time out, dropped)
```

The rule counter showed `packets 6 bytes 360` dropped. Two things to notice. First, the allowed path is narrow: one source network, one destination host, one port. Second, the database cannot start connections to the web tier, so a compromised database cannot open a shell back to it or call out to a command server through that route. (A real design also blocks the database zone's route to the internet.)

> **Tip:** Write the zone matrix first, as a table of "from, to, port, reason". Every line becomes a rule, and every rule has a documented reason. A rule nobody can explain is a candidate for deletion.

**Micro-segmentation.** Classic zones are large: all web servers in one subnet. **Micro-segmentation** applies the same idea at the level of single workloads. Each workload gets its own policy ("the orders service may call the payments service on port 8443; nothing else may"), enforced on the host, in the virtual switch, by a service mesh or by a Kubernetes network policy. It follows the workload when it moves, and it fits **zero trust**: never trust a packet because of *where* it came from, only because of *what it is* and what it is allowed to do. For a data engineer this is the Airflow, Spark, Kafka and warehouse world: a Spark cluster may read from a Kafka cluster, but a notebook server should not reach the Kafka admin port, and nobody should reach the metadata database from a laptop directly.

> **Pitfall:** Segments defeated by one shared credential or one shared admin host are decoration. If the same jump box, service account or Ansible key can reach every zone, an attacker who gets it has walked around every wall. Treat management access as its own zone, with strong authentication and logging.

**Egress filtering.** Most teams filter inbound traffic carefully and outbound not at all. Malware needs to *call home* and data must leave somehow. Allow servers to reach only what they need (the package mirror, the API they call) and send everything else to a log. Egress rules give you one of the cheapest detection signals you can build.

::: deeper
**Network policies in Kubernetes.** By default every pod can reach every other pod. A `NetworkPolicy` selects pods by label and lists allowed ingress and egress. Policies are only enforced if the cluster's network plugin (the CNI) supports them, so check that before trusting one. A common starting point is a "default deny all" policy in each namespace, followed by explicit allow policies per service.

**East-west and north-south.** Traffic entering or leaving the network is *north-south*. Traffic between internal machines is *east-west*. Perimeter firewalls see mostly north-south; most breaches spend their time in east-west traffic, which is why flow logs and micro-segmentation matter.

**Private Access in the cloud.** On Google Cloud, VPC Service Controls and private service access keep access to managed services such as BigQuery or Cloud Storage inside a defined perimeter, and firewall rules with service accounts or tags act as workload-level policy. The principle is the same as in the lab: name who may talk to whom.

**Failure modes.** Segments often rot. New rules are added for "temporary" needs and never removed, an "any any" rule appears during an outage, and the zones slowly merge back into a flat network. Review rules on a schedule, attach an owner and an expiry date to each exception, and test reachability from outside each zone (a weekly job that tries forbidden paths and alerts when one succeeds).

> **Interview:** "What is a DMZ and why use one?" A DMZ is a separate network zone for services that must be reachable from the internet, such as reverse proxies and mail gateways. It sits between the internet and the internal network with firewalls on both sides. If a DMZ host is compromised, the attacker still faces a firewall before reaching internal systems.

> **Interview:** "How would you stop lateral movement?" Segment the network into zones with default-deny between them, allow only documented flows, use micro-segmentation for workloads, filter egress, keep admin access in its own protected zone with MFA, and monitor east-west flows so an unusual connection raises an alert.

> **Interview:** "What is micro-segmentation?" Policy at the workload level rather than the subnet level: each application or pod has its own allow-list of peers and ports, enforced by the host, the hypervisor, a mesh or a CNI. It limits blast radius much more tightly than subnets and moves with the workload.
:::

::: check
?? Why is a flat network dangerous even if the perimeter firewall is strong?
Once one machine is compromised the attacker can reach every other machine directly, so one foothold becomes a full breach. Segmentation limits what the foothold can reach.

?? In the lab, what three results showed that the segmentation policy worked?
Only web to database on 5432 succeeded, web to database on 8000 timed out, and the database could not start a new connection to the web tier (exit code 28 each time), while the drop counter rose to 6 packets.

?? What does egress filtering add that inbound rules do not?
It stops compromised machines from calling out to command servers or sending data out, and every blocked outbound attempt is a useful detection signal.
:::

::: resources
- Docs: [Kubernetes network policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/) · default deny and per-workload allow rules
- Spec: [NIST SP 800-207: Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final) · the reference model behind micro-segmentation
- Article: [What is network segmentation?](https://www.cloudflare.com/learning/access-management/what-is-network-segmentation/) · Cloudflare Learning Center primer
- Docs: [Google Cloud VPC firewall rules](https://cloud.google.com/firewall/docs/firewalls) · stateful rules, priorities and service-account targets
- Blog: [Google BeyondCorp research papers](https://research.google/pubs/beyondcorp-a-new-approach-to-enterprise-security/) · the zero-trust model applied inside a large company
- Video: [What is a DMZ? (PowerCert Animated Videos)](https://www.youtube.com/watch?v=dqlzQXo1wqo) · short animated explanation
- Video: [Firewalls and Network Segmentation Explained (DMZ, VLANs, Micro-segmentation)](https://www.youtube.com/watch?v=WH7TCDkRsO8) · the three levels compared
:::

### Intrusion detection and prevention: Snort, Suricata and Zeek

::: plain
A firewall is the lock on the door. An intrusion detection system (IDS) is the security camera with a person watching it: it does not stop anyone, but it notices a stranger trying every window, or a known burglar's tools. An intrusion *prevention* system (IPS) is the same camera wired to the door, so it can also slam the door shut when it sees trouble.
:::

**What they are.** An **IDS** inspects traffic (or logs) and raises alerts. An **IPS** sits *in the path* of the traffic and can also drop packets or reset connections. The same engine often does both jobs: the difference is placement and whether it is allowed to block. A **NIDS** watches the network; a **HIDS** runs on a host and watches files, processes and logs (the next section covers host tools such as Wazuh or OSSEC).

**How a network IDS sees traffic.** It needs a copy of the packets. You get one from a **SPAN** or **mirror port** on a switch, a network tap, or a virtual equivalent in the cloud (for example VPC Packet Mirroring on Google Cloud). The IDS then reassembles TCP streams, decodes protocols (HTTP, DNS, TLS) and checks the result against rules or models. Because most traffic is encrypted, a NIDS sees headers, sizes, timing, TLS handshake fields (the server name, the certificate, fingerprints of the client handshake) and DNS, but not the content of HTTPS.

**Signature-based detection.** A **signature** is a pattern that matches known-bad traffic: a byte string, a header combination, a URL path. It is precise, explains itself ("this matched rule 1000001"), and has few false alarms for what it covers. It cannot see attacks it has no rule for, and attackers change a byte to dodge an exact match.

**Anomaly and behaviour-based detection.** This approach learns what normal looks like (which hosts talk, how much, how often) and alerts on deviations: a database server that suddenly talks to the internet, a laptop that sends 10 GB out at 3 a.m., a host that contacts a new address every 60 seconds. It can catch unknown attacks, but needs a baseline, and it raises more false alarms.

| | Signature | Behaviour |
|---|---|---|
| Finds | known attacks and tools | unusual activity, new attacks |
| False alarms | low, if rules are tuned | higher, needs tuning and baselines |
| Explains itself | "rule X matched" | "this deviated from usual", harder to explain |
| Needs | fresh rule updates | good baseline data |

**The three tools.**

- **Snort** is the original open-source network IDS and IPS, first released in 1998 and now maintained by Cisco (Talos). Snort 3 is the current major version. It uses a rule language that became the common language of network detection.
- **Suricata** is an open-source engine from the Open Information Security Foundation (OISF). It is multi-threaded, reads Snort-style rules, and writes structured output in JSON (`eve.json`), which suits log pipelines. It can also extract files and log protocol metadata.
- **Zeek** (formerly Bro) is a different kind of tool. It does not lead with signatures; it turns traffic into rich logs of what happened (`conn.log` for every connection, `dns.log`, `http.log`, `ssl.log`, `files.log`) and has a scripting language for custom detection. Analysts search those logs. Many teams run Suricata for alerts and Zeek for evidence.

**Reading a rule.** A Suricata or Snort rule has a header (action, protocol, source, ports, direction, destination) and options in brackets. This one is for a toy internal policy, and it was *not run* (no IDS is installed here):

```text
alert http $HOME_NET any -> $EXTERNAL_NET any (msg:"LAB outbound request to example.invalid"; flow:established,to_server; http.host; content:"example.invalid"; sid:1000001; rev:1;)
```

Read it left to right: raise an alert for HTTP traffic from our network to anywhere outside, on an established connection going to the server, when the HTTP `Host` header contains `example.invalid`. `msg` is the alert text, `sid` is the rule ID (local rules conventionally start at 1,000,000) and `rev` the revision. Suricata would be started against a capture file with a command such as `suricata -r sample.pcap -l ./out` (not run here), and the matching alert would appear in `eve.json` as a record with `"event_type":"alert"` and the `signature` text.

**Reading an alert.** Whatever the tool, ask the same questions. *What fired* (rule ID and message, and who wrote the rule)? *Which direction* (an inbound attack against your web server, or an outbound call from your host, which is more worrying)? *Did it work* (did the server respond with the content the exploit wanted, or with a 404)? *Is the target vulnerable and exposed at all*? Then look at the surrounding flows: one alert in isolation is rarely the whole story.

**A detection you can run: scan detection on log data.** Because no IDS is installed, the lab used a small Python script on a firewall-log sample it generated itself (three normal clients on ports 443 and 8080, and one source touching 60 random ports in 12 seconds). It keeps, per source, the destination ports seen in the last 10 seconds, and alerts when there are more than 15. Real output:

```text
log lines: 313
ALERT possible port scan: 203.0.113.66 touched 16 distinct ports within 10s (at t=303.0s)
clean sources: ['198.51.100.10', '198.51.100.11', '198.51.100.12']
```

It fires as soon as the threshold is crossed (the 16th distinct port) and never flags the normal clients. It is the same idea as Zeek's scan-detection scripts and Suricata threshold rules, in 20 lines. The hard part in production is not the code, it is choosing the threshold and excluding known scanners such as your own vulnerability scanner.

> **Pitfall:** An IDS that nobody reads is worse than none, because it gives a false feeling of safety. Start with a small rule set, measure alerts per day, and tune or disable noisy rules before adding more. An alert must have an owner and a next step.

> **Tip:** Write down what you do when alert X fires (a short runbook). If you cannot write it, the alert is not ready for production.

::: deeper
**IPS placement and failure mode.** An inline IPS must not become the outage. If it fails, does traffic keep flowing (fail-open) or stop (fail-closed)? Many teams run it in alert-only mode first, then turn on blocking for a small set of high-confidence rules. Blocking on a noisy rule is a way to drop your own customers.

**Evasion and encryption.** Attackers split payloads across packets or fragments, use odd encodings or different TCP segment overlaps, and hide inside TLS. A good engine reassembles streams and normalises before matching. For TLS, choose between decrypting at a proxy or gateway (you gain content, you add risk and privacy burdens) and working from metadata such as SNI, certificate fields and handshake fingerprints such as JA3 and JA4.

**Performance.** Pattern matching at 10 Gbit/s needs multi-threading, fast multi-pattern algorithms and packet-capture methods that skip the normal kernel path (AF_PACKET, AF_XDP, DPDK). Dropped packets mean missed attacks, so monitor the sensor's own drop counters.

**Rule sources.** Suricata and Snort can load community rule sets (Emerging Threats Open is a widely used free set) and the commercial Talos and ET Pro feeds, updated by tools such as `suricata-update`. Keep them updated, but test before enabling new rules in blocking mode.

**Zeek in one example.** `conn.log` has one line per connection with fields such as timestamp, the two endpoints, protocol, duration, bytes each way and a connection-state code. Because every connection is logged, a hunt such as "which internal hosts sent more than 1 GB to one external address" is a one-line filter. That log is also the natural input for the beaconing and exfiltration checks in the monitoring topic later in this section.

> **Interview:** "IDS or IPS: what is the difference?" An IDS watches a copy of the traffic and alerts. An IPS sits inline and can block. Inline means it adds latency and can cause outages if it fails or mis-fires, so blocking is enabled only for high-confidence rules.

> **Interview:** "Signature versus anomaly detection?" Signatures match known attack patterns: precise and easy to explain, blind to new attacks. Anomaly detection compares activity with a learned baseline: it can find unknown activity but produces more false positives and needs good data. A mature setup uses both.

> **Interview:** "A Suricata alert says an internal host talked to a known command-and-control address. What next?" Confirm the alert (pull the flow and DNS records around it, check direction and bytes), isolate the host if it looks real, collect evidence (memory, process list, logs), look for other hosts contacting the same address, block the address and the domain, and then follow the incident process.
:::

::: check
?? What can a network IDS still see when almost all traffic is HTTPS?
Headers, sizes, timing, DNS queries, the TLS handshake (server name, certificate, handshake fingerprints) and connection patterns, but not the encrypted content.

?? What is the practical difference between Suricata and Zeek?
Suricata is mainly a rule-matching engine that raises alerts (and can block inline). Zeek mainly turns traffic into detailed logs of every connection and protocol transaction, with scripts for custom detection. Teams often run both.

?? In the scan-detection script, why is a distinct-port count a better signal than a request count?
A busy legitimate client makes many requests to the same few ports, while a scanner touches many different ports. Counting distinct destination ports in a window separates them.
:::

::: resources
- Docs: [Suricata user guide: rules](https://docs.suricata.io/en/latest/rules/index.html) · the rule language in full, with examples
- Docs: [Zeek documentation](https://docs.zeek.org/en/master/) · logs, scripting and the log reference
- Docs: [Snort documentation](https://docs.snort.org/) · Snort 3 manuals and rule writing
- Spec: [NIST SP 800-94: Guide to Intrusion Detection and Prevention Systems](https://csrc.nist.gov/pubs/sp/800/94/final) · concepts and deployment advice
- Article: [What is an intrusion detection system (IDS)?](https://www.ibm.com/think/topics/intrusion-detection-system) · IBM overview of network and host IDS
- Video: [Introduction to Suricata IDS (HackerSploit)](https://www.youtube.com/watch?v=91i7InHVOso) · what it does and how it is set up
- Video: [Introduction to Zeek Log Analysis (Black Hills Information Security)](https://www.youtube.com/watch?v=a2Cp6VYQuvU) · reading Zeek logs as a defender
:::

### Web application firewalls and bot management

::: plain
A network firewall checks the envelope: who sent it and where it is going. A web application firewall (WAF) opens the envelope and reads the letter, looking for things such as a request that says "give me all users where 1 equals 1". Bot management is a bouncer who cares less about what you say and more about whether you behave like a person or like a machine.
:::

**What a WAF is.** A **WAF** sits in front of a web application (as a reverse proxy, a module in the web server, or a cloud service) and inspects HTTP and HTTPS requests and responses. Because it terminates TLS, it sees decrypted URLs, headers, cookies and bodies. It matches them against rules for attacks such as SQL injection, cross-site scripting (XSS), path traversal and protocol abuse, and then allows, blocks, challenges or logs the request. You met the underlying bugs in the web security section; a WAF is a shield that buys time, not a cure.

> **Pitfall:** A WAF does not fix a vulnerable application. A rule can be bypassed with a different encoding or a logic flaw the rule does not know. Treat it as defence in depth and for **virtual patching** (blocking an attack on a known hole while the code fix is prepared), and still fix the code.

**ModSecurity and the OWASP Core Rule Set.** **ModSecurity** is the classic open-source WAF engine, used with Apache, nginx and others (version 3 is the libmodsecurity library; Coraza is a newer Go-based engine that reads the same rule language). Its rules are written in the `SecRule` language. The **OWASP Core Rule Set (CRS)** is a free, community-maintained set of generic attack-detection rules that works with them. This is a minimal configuration from the documentation style, *not run* (ModSecurity is not installed here):

```text
SecRuleEngine DetectionOnly          # log only; switch to On when tuned
SecRule ARGS "@rx (?i)union\s+select" \
  "id:100001,phase:2,deny,status:403,log,msg:'SQL injection attempt (lab rule)'"
```

The rule reads: in phase 2 (after the request body is read), look at all request arguments (`ARGS`); if they match the case-insensitive regular expression for `union select`, deny with HTTP 403, log it, and use the given message. `DetectionOnly` records what would have been blocked without blocking anything, which is how every new deployment should start.

**Anomaly scoring.** CRS does not usually block on one match. Each rule that fires adds points to a request score, and the request is blocked only when the total reaches a threshold (the *paranoia level* controls how many and how strict the rules are). This reduces the damage of a single noisy rule. To show the idea with real output, the lab ran a 25-line toy WAF in Python (`toywaf.py`, regular-expression rules with points, threshold 5). It is a teaching model, not a product:

```text
threshold 5, disabled rules: none
  normal search        score= 0 allow  []
  SQLi attempt         score= 4 allow  ['sqli-or-true']
  UNION attempt        score=10 BLOCK  ['sqli-union', 'sqli-comment', 'sql-keyword']
  XSS attempt          score= 5 BLOCK  ['xss-script']
  legit blog comment   score= 5 BLOCK  ['sqli-comment', 'sql-keyword']
```

Two lessons are visible. The `' OR '1'='1` attempt scored 4 and was **allowed** because the threshold was 5: a **false negative**, an attack let through. And the harmless blog comment "I tried to select a plan -- it was great" was **blocked**, because the words `select` and `--` fired two weak rules: a **false positive**, a real customer turned away.

**Tuning.** Removing the two weak rules (`sql-keyword` and `sqli-comment`) fixed the comment (score 0, allowed) and kept the UNION and XSS attacks blocked (5 each), but the OR-true attempt stayed at 4. Real tuning is this loop: run in detection mode, read the logs, find which rules fire on legitimate traffic, and add a narrow exclusion (for one rule ID on one URL or parameter, not a blanket rule removal), then raise enforcement. Lowering the threshold to 4 would catch the OR-true attempt, and would also raise false positives elsewhere. You are always trading false negatives against false positives.

**Managed WAFs.** Cloud providers and CDNs offer WAFs as a service: Cloudflare WAF, AWS WAF, Google Cloud Armor, Azure WAF, Akamai and others. They are easier to run (no engine to patch), they scale with traffic, and they ship managed rule sets and threat intelligence from traffic they see across many customers. The trade is less transparency about exactly what a rule does, and the need to verify that the origin server only accepts traffic from the WAF (otherwise attackers connect straight to the origin IP and skip it).

**Bot management.** Much web traffic is automated. Some bots are useful (search-engine crawlers), many are not: credential stuffing (trying leaked username and password pairs against your login), scraping, inventory hoarding, fake sign-ups and content farming. A signature for "SQL injection" does not catch a bot that sends perfectly valid requests, so bot management looks at **behaviour and identity**: request rate and pattern per client, browser and TLS fingerprints, JavaScript or device challenges, IP reputation, and proof of work or CAPTCHA as a last resort. Rate limiting is the simplest layer. The lab ran a token-bucket limiter on a virtual clock, allowing 5 requests per second per client with a burst of 10 (no real traffic):

```text
user      passed=  30 blocked=   0
attacker  passed= 159 blocked=2841
```

A real user making one request a second is never touched; a client making 100 requests a second gets about 5 a second after its burst is spent. Rate limits belong per client and per endpoint (a login URL deserves a much lower limit than a static image), and are often combined with account-level lockouts and MFA.

> **Tip:** Rate limit on more than the IP address. Attackers rotate addresses, and many real users share one (an office or mobile carrier network). Combine IP, account name, session and device signals.

::: deeper
**Where a WAF sits.** Three placements are common: a reverse proxy in your DMZ (full control), a module inside the web server (simple, shares resources with the app), or a CDN or cloud service (easiest, but you must lock the origin). Kubernetes ingress controllers can run ModSecurity or Coraza too.

**Negative and positive models.** The CRS is a **negative security model**: it blocks what looks bad. A **positive model** defines what is allowed (this endpoint takes a numeric `id` between 1 and 9999) and rejects everything else. Positive models block much more, but must be kept in step with the application. API gateways that validate requests against an OpenAPI schema are a positive model.

**Evasion.** Common bypass ideas are double encoding, mixed case, comments inside keywords, unusual whitespace, HTTP parameter pollution (same parameter twice) and content types the WAF does not parse. Good engines normalise input before matching, and the paranoia level, schema validation and fixing the code close the rest.

**Performance and privacy.** Body inspection costs CPU and memory, and large uploads need size limits. Decrypted bodies contain passwords and personal data, so WAF logs need the same protection as the application database: mask sensitive fields and restrict access.

**Good bots and verification.** Search engines publish ways to verify their crawlers (reverse DNS lookups or published address lists). Never trust a `User-Agent` string alone, since anyone can send it.

> **Interview:** "What does a WAF protect against, and what does it not?" It blocks common web attack patterns (injection, XSS, traversal, protocol abuse) and can provide virtual patching, rate limiting and bot defences. It does not fix the vulnerable code, it cannot see business-logic flaws such as broken access control, and it can be bypassed by encodings or unknown techniques.

> **Interview:** "How do you deploy a WAF without breaking the site?" Start in detection-only mode, review what would have blocked, tune out false positives with narrow exclusions per rule and path, enable blocking for high-confidence rules first, keep monitoring, and re-tune after each application release.

> **Interview:** "How do you stop credential stuffing?" Rate limit per account and per client, use breached-password checks, require MFA, add bot detection and challenges on login, alert on many failed logins across many accounts, and make login errors uniform so attackers cannot learn which accounts exist.
:::

::: check
?? What is a false positive and a false negative in WAF terms?
A false positive is a legitimate request that gets blocked, for example a comment containing the word `select`. A false negative is an attack that gets through, for example the toy WAF letting a score of 4 pass a threshold of 5.

?? Why start a WAF in detection-only mode?
You can see what it would have blocked, including legitimate requests, and tune before any customer is affected.

?? Why is a WAF not enough to protect a vulnerable app, and what is virtual patching?
Rules can be bypassed and cannot see logic flaws. Virtual patching means using a WAF rule to block exploitation of a known hole temporarily while the real fix is developed and deployed.
:::

::: resources
- Docs: [OWASP Core Rule Set](https://coreruleset.org/docs/) · concepts, paranoia levels, anomaly scoring and false-positive tuning
- Docs: [ModSecurity reference manual](https://github.com/owasp-modsecurity/ModSecurity/wiki/Reference-Manual-(v3.x)) · directives, phases and operators
- Article: [What is a WAF?](https://www.cloudflare.com/learning/ddos/glossary/web-application-firewall-waf/) · Cloudflare Learning Center introduction
- Article: [OWASP Cheat Sheet: Virtual Patching](https://cheatsheetseries.owasp.org/cheatsheets/Virtual_Patching_Cheat_Sheet.html) · when and how to use a WAF as a stop-gap
- Docs: [OWASP Automated Threats to Web Applications](https://owasp.org/www-project-automated-threats-to-web-applications/) · the catalogue of bot abuse types
- Video: [What is a Web Application Firewall? (F5 DevCentral)](https://www.youtube.com/watch?v=p8CQcF_9280) · clear vendor-neutral overview
- Video: [Web Application Firewalls Versus Bot Management Explained](https://www.youtube.com/watch?v=93bTptnjkhs) · how the two differ in practice
:::

### Secure VPN and remote access design

::: plain
A VPN is a private, sealed tube laid across the public internet. What you post into one end comes out of the other, and anyone watching the road sees only a sealed pipe. The tube protects the journey; it does not check who you are when you arrive, and it does not stop you carrying something nasty into the building. That is why good remote access adds identity checks and limits where the tube leads.
:::

**What a VPN does.** A **virtual private network** creates an encrypted tunnel between a device (or a whole site) and a gateway. Two jobs: **confidentiality and integrity** across untrusted networks, and **network membership**, so the remote device appears to be inside the private network. Two common shapes exist. **Remote access VPN** connects one user's laptop to the company network. **Site-to-site VPN** connects two networks (an office and a cloud VPC) through gateways at each end.

**IPsec.** **IPsec** is the long-standing standard suite. **IKE** (Internet Key Exchange, version 2 is current) authenticates both ends and negotiates keys and algorithms, creating a *security association*. **ESP** (Encapsulating Security Payload) then encrypts and authenticates the data packets. In *tunnel mode* the whole original packet is wrapped in a new one, which is what site-to-site links use; in *transport mode* only the payload is protected. IPsec is everywhere (routers, firewalls, cloud VPN gateways, phones), and it is flexible, but with many options and a large specification it is easy to misconfigure.

**WireGuard.** **WireGuard** is a modern VPN built into the Linux kernel (since version 5.6) and available for macOS, Windows, iOS and Android. It is deliberately small: a fixed set of modern cryptographic primitives (Curve25519 for key exchange, ChaCha20-Poly1305 for encryption, BLAKE2s for hashing) and no negotiation of algorithms. Each peer has a private key and a public key, and a peer is identified by its public key. A configuration is a short file. This example is in the documented format and was *not run as a working tunnel* (the WireGuard command-line tools are not installed here; keys are placeholders):

```ini
# /etc/wireguard/wg0.conf on the gateway (illustrative)
[Interface]
Address = 10.66.0.1/24
ListenPort = 51820
PrivateKey = <gateway private key>

[Peer]                       # one laptop
PublicKey = <laptop public key>
AllowedIPs = 10.66.0.2/32    # this peer may only source packets from this address
```

What the lab could check: inside a container with `NET_ADMIN`, `ip link add wg0 type wireguard` succeeded on the Linux 6.8 kernel of the Docker VM and `ip -d link show wg0` listed it as a `wireguard` interface with MTU 1420, so the kernel support exists. It also showed that `openssl genpkey -algorithm X25519` can produce a Curve25519 key of the same kind WireGuard uses. Nothing was tunnelled.

**`AllowedIPs` is the policy.** In WireGuard `AllowedIPs` does two jobs: it is a routing table (send packets for these addresses to this peer) and an access filter (accept packets from this peer only if they carry these source addresses). Keep each peer to a single `/32` so one stolen key cannot impersonate another user's address.

**Hardening checklist for remote access.**

1. **MFA on the edge.** A VPN password alone is the weak point attackers hit most: stolen credentials, password spraying and phishing. Require multi-factor authentication, preferably phishing-resistant methods (FIDO2 or passkeys), using SAML or OIDC from your identity provider (covered in the iam section). Certificates on the device are a good second factor ("this is a managed laptop").
2. **Least privilege after the tunnel.** Do not drop a remote user onto the whole network. Give each group access only to the segments they need, enforced by firewall rules keyed to user or group. Split-tunnelling (only company traffic goes through the VPN) reduces load, but make it a deliberate decision.
3. **Strong cryptography.** Use IKEv2 with AES-GCM or ChaCha20-Poly1305, modern Diffie-Hellman groups (for example ECP256 or Curve25519) and no legacy options (no IKEv1 aggressive mode with pre-shared keys, no 3DES, no SHA-1 based signatures where avoidable). For WireGuard the algorithms are fixed, so there is little to get wrong.
4. **Patch the gateway.** VPN gateways and remote-access appliances are exposed to the whole internet and have been the entry point for many serious incidents, often through unauthenticated flaws. Track vendor advisories, patch fast, minimise the exposed management interface, and log all sign-ins.
5. **Device posture.** Check that the device is managed, encrypted and patched before it joins.
6. **Log and alert.** Record who connected, from where and when. Alert on impossible travel, new devices and unusual hours.

> **Pitfall:** A pre-shared key shared by everyone is a single password for the whole company. It cannot be revoked for one person, it is never rotated in practice, and anyone who leaves keeps it. Use per-user identities or per-device certificates and keys.

**Beyond VPNs: zero-trust access.** A classic VPN gives "inside the network" status. **Zero-trust network access** (ZTNA) gives an authenticated user access to one application at a time, checking identity and device health on every request, through an identity-aware proxy. Google's BeyondCorp was the model that made this popular; Google Cloud's Identity-Aware Proxy (IAP) and Cloudflare Access are examples. For a data engineer, the practical version is: reach the Airflow UI or a notebook through an identity-aware proxy instead of putting every analyst on a flat VPN, and reach servers through a bastion or IAP TCP forwarding with short-lived credentials, not long-lived SSH keys.

> **Tip:** Do not forget the admin path. The way your own engineers reach production (SSH, kubectl, database consoles) is remote access too. Put it behind MFA, log it, and keep it in the management zone from the segmentation topic.

::: deeper
**IKEv2 phases.** IKE_SA_INIT exchanges nonces and Diffie-Hellman values and sets up an encrypted channel; IKE_AUTH then proves identity (certificates, EAP or pre-shared keys) and creates the first child SA for ESP traffic. Diffie-Hellman gives **perfect forward secrecy**: later theft of a long-term key does not decrypt recorded old sessions. NAT traversal wraps ESP in UDP port 4500.

**WireGuard details.** It uses the Noise protocol framework (the `Noise_IKpsk2` handshake), runs over UDP only, rekeys about every two minutes, and stays silent to unauthenticated packets, so it does not answer port scans. An optional pre-shared key adds a layer against future quantum attackers. It has no built-in user directory or dynamic address assignment, so larger deployments add a control plane (for example Tailscale or Netbird) or their own tooling.

**MTU and performance.** Tunnels add headers, so the effective MTU shrinks (WireGuard's default of 1420 above). Wrong MTU shows up as connections that start but hang on large transfers, a classic VPN debugging story (see the transport section on path MTU).

**Site-to-site in the cloud.** Cloud VPN gateways (for example Cloud VPN on Google Cloud) build IPsec tunnels to your office or another cloud, often with BGP to exchange routes. HA VPN uses two tunnels for redundancy. For high throughput or private paths, dedicated connections exist (Cloud Interconnect, Direct Connect), which are private but not encrypted by default, so layer encryption on top if data requires it.

> **Interview:** "IPsec versus WireGuard?" IPsec is the mature, widely supported standard with many options and interoperability across vendors, but complex to configure. WireGuard is small, fast and simple, with fixed modern cryptography and a kernel implementation, but has fewer enterprise features out of the box (user management, dynamic addressing) and less vendor support in older hardware.

> **Interview:** "How would you secure remote access for 500 employees?" Use an identity provider with phishing-resistant MFA, device certificates and posture checks, give access per application or per segment rather than the whole network, patch and monitor the gateway, log all sessions, and prefer identity-aware proxies for web apps. Review access regularly.

> **Interview:** "What is split tunnelling and what is the risk?" Only traffic for company networks goes through the VPN, everything else goes out directly. It saves bandwidth, but the device is on two networks at once and the internet traffic is not inspected by company controls.
:::

::: check
?? What does `AllowedIPs` do in WireGuard?
It is both a routing rule (send packets for these addresses to this peer) and an access filter (accept packets from this peer only if their source address is in the list). A peer limited to a `/32` cannot impersonate other addresses.

?? Why is MFA on the VPN edge so important?
The gateway is reachable from the whole internet, so stolen or guessed passwords are the easiest way in. A second factor (ideally phishing-resistant) stops a password on its own from being enough.

?? Why is a single shared pre-shared key a bad design?
It cannot be revoked for one person, it usually never gets rotated, and everyone who ever had it can still connect. Per-user or per-device credentials fix that.
:::

::: resources
- Docs: [WireGuard: quick start and conceptual overview](https://www.wireguard.com/quickstart/) · keys, peers and `AllowedIPs` by the authors
- Spec: [RFC 7296: Internet Key Exchange Protocol Version 2 (IKEv2)](https://www.rfc-editor.org/rfc/rfc7296) · the IKEv2 specification
- Spec: [NIST SP 800-77 Rev. 1: Guide to IPsec VPNs](https://csrc.nist.gov/pubs/sp/800/77/r1/final) · planning and configuration guidance
- Article: [What is a VPN?](https://www.cloudflare.com/learning/access-management/what-is-a-vpn/) · Cloudflare Learning Center, including why zero trust differs
- Docs: [Google Cloud Identity-Aware Proxy overview](https://cloud.google.com/iap/docs/concepts-overview) · access per application instead of per network
- Video: [IPsec Explained (PowerCert Animated Videos)](https://www.youtube.com/watch?v=xTH1ZA_qUvA) · tunnels, IKE and ESP in a short animation
- Video: [What is WireGuard? (All Things Secured)](https://www.youtube.com/watch?v=mxpHRdO4rDU) · design and comparison with OpenVPN
:::

### DNS security: DNSSEC, DNS over HTTPS and DNS-based attacks

::: plain
DNS is the internet's phone book. Anyone who can slip a false entry into the book, or who can read who you look up, has power over you: the false entry sends you to the wrong shop, and the reading reveals where you go. DNSSEC is a signature on each entry that proves the publisher wrote it. DNS over HTTPS is a sealed envelope around your lookup so the neighbours cannot read it.
:::

**Why DNS is attractive to attackers.** Almost every connection starts with a DNS lookup, it is usually allowed through every firewall, and classic DNS was designed without authentication or encryption. You met how DNS works in the appnet section; this topic covers how it is attacked and protected.

**Cache poisoning.** A recursive resolver caches answers. In a **cache poisoning** attack a forger races the real server with a fake reply for a name, and if the fake arrives first and matches the resolver's open question, the resolver caches the lie and gives it to every user until the record expires. The resolver accepts a reply only if it matches the query, so the attacker must guess the 16-bit transaction ID. In 2008 Dan Kaminsky showed that the guess could be repeated quickly using made-up names, which made poisoning practical. The fix was to add randomness: a **random source port** for every query as well as the random ID. The lab calculated the odds (simple arithmetic, no traffic):

```text
16-bit txid only: 1 in 65,536 per forged reply; at 1,000 forged replies per race, 1.53e-02 chance per race
txid + ~16-bit random source port: 1 in 4,294,967,296 per forged reply; at 1,000 forged replies per race, 2.33e-07 chance per race
```

About 1.5 percent per race with the ID alone is easy to win by repeating; about two in ten million with port randomisation makes it impractical. (Real source-port ranges are a little under 16 bits, so treat the second number as approximate.) Further defences are 0x20 case randomisation of the query name, DNS cookies, and above all DNSSEC.

**DNSSEC.** **DNSSEC** adds digital signatures to DNS data. Each zone has keys; the zone signs its record sets, producing `RRSIG` records; a `DNSKEY` record publishes the public key; and the parent zone vouches for the child with a `DS` record (a hash of the child key). Validation follows a **chain of trust** from the root zone down to the name, so a validating resolver can prove an answer is genuine and unmodified. It does *not* encrypt anything and it does not hide what you look up.

Real checks, run from the Mac against a public validating resolver. A signed name (the `ad` flag means "authenticated data": the resolver validated it, and the `RRSIG` record is the signature):

```bash
dig @1.1.1.1 example.com A +dnssec +noall +comments +answer
```

```text
;; flags: qr rd ra ad; QUERY: 1, ANSWER: 3, AUTHORITY: 0, ADDITIONAL: 1
; EDNS: version: 0, flags: do; udp: 1232
example.com.		128	IN	A	172.66.147.243
example.com.		128	IN	A	104.20.23.154
example.com.		128	IN	RRSIG	A 13 2 300 20270102202123 20261231182123 34505 example.com. fQSuywk1...
```

(The RRSIG line is shortened here. The addresses and the time to live change over time.) Then a domain that is deliberately signed wrongly, run by the DNSSEC community for testing:

```bash
dig @1.1.1.1 dnssec-failed.org A +noall +comments     # validation fails: SERVFAIL
dig @1.1.1.1 dnssec-failed.org A +cd +short           # +cd = checking disabled: the answer appears
```

The first gave `status: SERVFAIL` with no `ad` flag, and the second, with checking disabled, returned an address. That is DNSSEC doing its job: a validating resolver refuses to hand out data whose signature does not verify, and the user sees a failure instead of a forged answer. The trade-off is operational: a DNSSEC mistake (an expired signature, a wrong `DS`) takes the domain offline for validating users, so automate signing and key rollovers.

**DNS over HTTPS (DoH) and DNS over TLS (DoT).** These protect the conversation between the client and its resolver. **DoT** uses TLS on its own port (853). **DoH** sends DNS queries inside ordinary HTTPS on port 443 (RFC 8484). Both stop other people on the network from reading or altering your queries. A real DoH request from the lab, using the JSON form some providers offer:

```bash
curl -s -H 'accept: application/dns-json' 'https://cloudflare-dns.com/dns-query?name=example.com&type=A'
```

```text
{"Status":0,"TC":false,"RD":true,"RA":true,"AD":true,"CD":false,"Question":[{"name":"example.com","type":1}],"Answer":[{"name":"example.com","type":1,"TTL":132,"data":"172.66.147.243"},{"name":"example.com","type":1,"TTL":132,"data":"104.20.23.154"}]}
```

Note what each technology protects. DNSSEC gives **authenticity** of the data; DoH and DoT give **privacy and integrity on one hop**. They are complementary, and neither hides the lookup from the resolver itself. For an enterprise there is a tension: DoH inside browsers can bypass your corporate resolver and its filtering and logging, so many organisations point browsers at a managed DoH resolver or block outside ones.

**DNS tunnelling.** Because DNS passes through nearly all firewalls, attackers can hide data in it: the client encodes stolen bytes into long random-looking subdomains (`<data>.t.bad.example`), which travel as ordinary queries to a name server the attacker controls, and replies carry commands back. Detect it with features: unusually long names, high **entropy** (randomness) in the labels, a huge number of unique subdomains under one domain, many `TXT` or `NULL` queries, and high query volume from one host. The lab generated sample names (random bytes encoded as base32, standing in for stolen data) and scored them:

```text
name                                                                       len entropy  verdict
www.example.com                                                             15    0.00  ok
mail.example.com                                                            16    2.00  ok
api.internal.example.com                                                    24    1.58  ok
cdn-7.static.example.net                                                    24    2.32  ok
p6xmbcscuu3q4fjlhs2siriyuwoou22sno5eug5j.dqnmkig5.t.bad.example             63    4.39  SUSPECT
3q4fjlhs2siriyuwoou22sno5eug5jdqnmkig5.p6xmbcscuu.t.bad.example             63    4.29  SUSPECT
```

Entropy is measured in bits per character. Ordinary words score low, and random base32 scores near the maximum. Real detectors add per-domain counts and volume, because a few CDN names also look random.

**Sinkholes and response policy zones.** A **DNS sinkhole** is a resolver that answers queries for known-bad domains with a harmless address (or no answer), so infected machines cannot reach their command server, and a log shows which machines asked. Enterprises implement it with **RPZ** (Response Policy Zones) on BIND or Unbound, with protective DNS services, or with Pi-hole style filtering. It is a cheap, effective control and also a detection source: the list of internal hosts that asked for a sinkholed name is your list of infected machines.

> **Pitfall:** Do not run an open resolver on the internet. It can be used for reflection and amplification attacks (see the DoS topic) and for cache snooping. Restrict recursion to your own networks.

> **Tip:** Log DNS queries from internal resolvers. It is some of the most valuable security data you can collect, and it is small: almost every compromise, phishing visit and malware callback leaves a DNS trail.

::: deeper
**Kinds of DNS attack beyond poisoning.** Registrar or account hijack (stealing the login of the domain owner to change name servers: protect with registry lock and MFA), **dangling DNS and subdomain takeover** (a `CNAME` pointing to a deleted cloud resource that an attacker can re-register: audit records when you delete resources), typosquatting, domain shadowing, DNS rebinding (a name that first resolves to a public address and later to an internal one, to bypass browser same-origin checks), and DDoS against name servers.

**DNSSEC details.** Keys come in two kinds: a key-signing key (KSK, referenced by the parent's `DS`) and a zone-signing key (ZSK, signs the data). Non-existence is proven by `NSEC` or `NSEC3` records. Signatures have validity windows (visible in the RRSIG above as two timestamps), so signing must be renewed automatically. Elliptic-curve algorithms (algorithm 13, ECDSA P-256, as in the output above) give small answers. Larger signed answers are one reason DNSSEC can increase amplification potential.

**Encrypted DNS deployment.** Android, iOS, Windows and browsers support DoH or DoT. Discovery of designated resolvers (DDR) lets a client upgrade from a plain resolver to its encrypted endpoint. Enterprises can use canary domains such as `use-application-dns.net` to tell Firefox not to enable DoH by default.

> **Interview:** "Explain DNS cache poisoning and how it was fixed." An attacker races the real answer with a forged reply that matches the resolver's query (name, ID, address, port). If the forgery is accepted, it is cached and served to all clients. Randomising both the transaction ID and the UDP source port makes the guess space about 2^32 instead of 2^16, and DNSSEC allows the resolver to reject unsigned forgeries altogether.

> **Interview:** "DNSSEC versus DoH?" DNSSEC proves that DNS data is authentic and unmodified (it does not encrypt). DoH encrypts the channel between client and resolver (it does not prove the data is authentic at the source). They solve different problems and are used together.

> **Interview:** "How would you detect DNS tunnelling?" Look at query length and label entropy, the number of unique subdomains per parent domain, volume per host, unusual record types (`TXT`, `NULL`), and destination domains that are new or rare. Combine with a baseline per host, and block or sinkhole confirmed domains.
:::

::: check
?? What is the difference between what DNSSEC and DoH protect?
DNSSEC proves answers are genuine (signed by the zone owner) but does not encrypt. DoH encrypts the query and answer between client and resolver but does not prove the data came from the real zone.

?? Why did adding a random source port make cache poisoning so much harder?
The forger must match the transaction ID and the source port of the resolver's outstanding query. With only the 16-bit ID there are 65,536 possibilities; with a roughly 16-bit random port as well, about four billion.

?? What makes a DNS query name look like tunnelling?
Long names, high-entropy labels (random-looking), many unique subdomains under one parent, unusual record types such as `TXT`, and high volume from a single host.
:::

::: resources
- Docs: [Cloudflare Learning Center: What is DNSSEC?](https://www.cloudflare.com/learning/dns/dns-security/) · the chain of trust explained simply
- Spec: [RFC 8484: DNS Queries over HTTPS (DoH)](https://www.rfc-editor.org/rfc/rfc8484) · the DoH specification
- Spec: [RFC 4033: DNS Security Introduction and Requirements](https://www.rfc-editor.org/rfc/rfc4033) · the DNSSEC overview RFC
- Article: [Kaminsky's DNS bug explained (Cloudflare Learning Center: DNS cache poisoning)](https://www.cloudflare.com/learning/dns/dns-cache-poisoning/) · how spoofed answers reach a resolver cache
- Article: [DNSSEC Analyzer (Verisign Labs)](https://dnssec-analyzer.verisignlabs.com/) · test the chain of trust of your own domain
- Video: [DNS Cache Poisoning (Computerphile)](https://www.youtube.com/watch?v=7MT1F0O3_Yw) · a clear university-style explanation
- Video: [What is DNSSEC? (IBM Technology)](https://www.youtube.com/watch?v=Fk2oejzgSVQ) · short whiteboard walk-through
:::

## Attacks and how to detect them

The second group flips the viewpoint. For each common network attack you see how it works in principle, what a **defender** sees while it happens, and which control prevents it. The demonstrations are deliberately safe: the only real network activity is against `127.0.0.1` or your own containers, and everything else (ARP tables, Wi-Fi frames, flow records) is **sample data generated by the script itself**. This course does not provide working tools for man-in-the-middle, ARP spoofing, flooding or wireless attacks, and you should not build them against networks you do not own: in most countries that is a crime, whatever your intent.

The pattern to remember is the same each time: an attack is a change from normal. A scanner touches many ports, a spoofer changes an address binding, a flood changes a rate, a tunnel changes the shape of a query, a beacon changes the rhythm of a connection. Once you have a baseline, each of those is a number you can watch.

### Reconnaissance and scanning: what Nmap shows and how defenders see it

::: plain
Before a burglar breaks in, they walk down the street, checking which doors are locked, which windows are open and which houses have lights on. **Reconnaissance** is the digital version of walking the street, and a **port scan** is trying every door handle. A good neighbour (the defender) notices the person who tries all the handles on one house, and a good house only has the doors it needs.
:::

**Why attackers scan.** A machine exposes services on **ports**. Each open port is a program listening, and each program may have bugs or weak settings. Scanning finds which hosts are alive, which ports are open, and which software and versions answer. It is step one of most attacks (MITRE ATT&CK calls the tactic *Reconnaissance*), and it is also what defenders do to their own networks to find exposure before others do.

**Authorisation comes first.** Scanning a network you do not own or have written permission to test can break computer misuse laws, and can crash fragile devices. Scan only your own machines, your own lab, or targets that explicitly invite it (Nmap's project site offers a test host for this). In a company, get written scope and dates before running a scan, and tell the security team.

**Nmap.** **Nmap** is the standard port scanner. It is not installed on the machine used to write this, so the commands below are from its documentation and were *not run*:

```bash
nmap -sn 192.168.56.0/24            # host discovery only ("ping scan"), no ports
nmap -sT -p 1-1024 127.0.0.1        # TCP connect scan of your own machine
nmap -sS -p 22,80,443 10.0.0.5      # SYN ("half-open") scan; needs root; your own lab host only
nmap -sV --top-ports 100 10.0.0.5   # also probe service names and versions
```

The scan types differ in how much they complete. A **connect scan** (`-sT`) asks the operating system to make a full TCP connection (the three-way handshake from the transport section) and then closes it, so it needs no special rights and the target application sees (and usually logs) each connection. A **SYN scan** (`-sS`) sends a SYN, and reads the answer: SYN-ACK means open (Nmap then sends a reset instead of completing), a reset means closed, and silence means filtered. It is faster and less likely to show up in application logs, but firewalls and IDS sensors see it clearly.

Nmap reports one of six **port states**: *open* (something accepts connections), *closed* (reachable, but nothing listens: a reset comes back), *filtered* (a firewall or filter drops the probes, so Nmap cannot tell), *unfiltered*, *open|filtered* and *closed|filtered* (when it cannot decide between two). That maps exactly onto the firewall experiment earlier: the REJECT rule gave "closed" behaviour (exit 7, immediate), and the default DROP gave "filtered" behaviour (exit 28, time out).

**A scanner you can run safely.** To show what a connect scan does, and to prove that it can be kept on a leash, the lab wrote a 30-line Python connect scanner that **refuses any target except `127.0.0.1`**. It starts three listeners of its own (ports 40001, 40003 and 40007) and scans ports 40000 to 40009:

```python
def scan(host, ports, timeout=0.3):
    if host != "127.0.0.1":
        sys.exit(f"refusing to scan {host}: this toy only targets 127.0.0.1")
    results = {}
    for p in ports:
        s = socket.socket(); s.settimeout(timeout)
        code = s.connect_ex((host, p))          # 0 = handshake completed
        results[p] = "open" if code == 0 else "closed"
        s.close()
    return results
```

```text
{40001: 'open', 40003: 'open', 40007: 'open'}
closed: 7
guard: refusing to scan 192.0.2.1: this toy only targets 127.0.0.1
```

It found exactly the three ports it had opened, counted seven closed, and the guard refused the documentation address `192.0.2.1`. The point is the mechanism: `connect_ex` returns 0 only if the handshake completes, so "open" is simply "the handshake worked". A real scanner adds parallelism, timing control and many more probe types, but nothing else conceptually.

**How defenders see a scan.** A scan is loud in the right place:

- **Firewall logs** show one source address hitting many different destination ports (or many hosts on one port) in a short time, with many drops. The detector in the IDS topic found the scanner in that pattern: 16 distinct ports in under 10 seconds from one source, while normal clients hit two ports repeatedly.
- **Connection logs** (Zeek `conn.log`) show many short connections with no data transferred and connection states that indicate refused or unanswered attempts.
- **Host logs** show bursts of refused connections or authentication failures.
- **Honeypots and canaries** (a fake service that no legitimate client uses) give an alert with almost no false positives: any touch is suspicious.

Detection has to allow for **slow scans**, which space probes out over hours to stay below a threshold, and **distributed scans**, which spread them across many source addresses. The answer is a longer window and aggregation per target (many distinct sources touching the same rare port), not a lower threshold.

**Defensive moves.** Close or firewall everything not needed (the default-deny topic); hide internal services behind VPN or identity-aware proxies; remove banners that reveal exact versions; keep software patched, since finding a version only matters if it is vulnerable; and scan yourself regularly (with Nmap, or a vulnerability scanner such as OpenVAS) so you see what the attacker sees. Rate-limiting new connections and blocking sources that trip a threshold (tools such as fail2ban or CrowdSec do this from log files) stop casual scanners.

> **Pitfall:** Do not rely on hiding. Changing the SSH port to 2222 stops nothing that scans all ports, and "security through obscurity" is only a speed bump. Use it, if you like, as noise reduction in logs, and use real controls (keys, MFA, patching) for the actual protection.

> **Tip:** Internet-facing scanning is constant. Any public address is probed within minutes by research engines and criminals alike. Treat scan alerts from the internet as background, and focus on *internal* scans (a laptop scanning the server network), which are far more meaningful.

::: deeper
**Host discovery on a local network.** On a local subnet, scanners use ARP requests to find live hosts, because ARP cannot be blocked by host firewalls (a machine must answer ARP to communicate). Across routers they use ICMP echo, TCP SYN to common ports or other probes. If you ping-scan your own subnet, expect your monitoring to see a burst of ARP requests from one machine.

**Timing and stealth.** Nmap's timing templates (`-T0` to `-T5`) trade speed for noise. Fragmenting packets, decoys and spoofed source addresses exist to confuse defenders. Their existence is why you detect on *behaviour across many events* rather than on one packet.

**Service and OS fingerprinting.** `-sV` sends protocol-specific probes and matches replies against a database, and `-O` compares the TCP/IP stack's quirks (initial TTL, window size, option order) with known systems. Defenders can reduce leakage with consistent stack settings and generic banners, but accurate fingerprinting mostly cannot be fully hidden.

**Internet-wide scanners.** Services such as Shodan and Censys scan the whole IPv4 space continuously and publish what they find, and tools such as ZMap and masscan can scan the whole internet in minutes from one fast connection. Use these search engines to see what *you* expose, and remember that an exposed database or admin panel will be found within hours.

**The NSE.** Nmap's scripting engine (`--script`) runs scripts for discovery and vulnerability checks. Some scripts are intrusive or can crash services; run only categories such as `default` and `safe` on your own systems unless you know what the others do.

> **Interview:** "How does a SYN scan work, and how would you detect it?" The scanner sends a SYN to each port. A SYN-ACK means open, a RST means closed, silence means filtered, and it never completes the handshake. Detect it as one source touching many destination ports quickly with many unfinished or refused connections, in firewall logs, flow data or an IDS; tune for slow and distributed variants.

> **Interview:** "Open, closed and filtered: what is the difference?" Open: a service accepted the probe. Closed: the host answered with a reset, so nothing listens. Filtered: no answer (or an ICMP error) because a firewall dropped it, so the port state is unknown.

> **Interview:** "You find port 3306 open to the internet on a production database. What do you do?" Confirm ownership and impact, restrict the port at the firewall or security group to the application subnet immediately, check the logs for connections from unknown addresses, rotate credentials if access could have happened, and add a scheduled external scan so it is noticed next time.
:::

::: check
?? What is the difference between a connect scan and a SYN scan?
A connect scan completes the TCP handshake through the operating system (no special privileges, visible in application logs). A SYN scan sends a SYN and reads the reply without completing the handshake, which needs raw packet rights and is quicker, but firewalls and an IDS still see it.

?? Which port state does a firewall `DROP` rule produce, and which does `REJECT` with a reset produce?
`DROP` produces "filtered" (silence, time out). `REJECT` with a TCP reset looks like "closed" (an immediate refusal).

?? Why does the toy scanner refuse any host except `127.0.0.1`?
So it cannot be pointed at a network you do not own by accident. Scanning without permission can be illegal and can disrupt systems, so a safe lab tool enforces its own scope.
:::

::: resources
- Book: [Nmap Network Scanning (free online edition)](https://nmap.org/book/toc.html) · the official book by the author of Nmap
- Docs: [Nmap reference guide (man page)](https://nmap.org/book/man.html) · every option and scan type
- Docs: [Nmap: port scanning basics and the six port states](https://nmap.org/book/man-port-scanning-basics.html) · exact meanings of open, closed and filtered
- Docs: [Nmap: legal issues](https://nmap.org/book/legal-issues.html) · what is and is not acceptable to scan
- Article: [MITRE ATT&CK: Reconnaissance (TA0043)](https://attack.mitre.org/tactics/TA0043/) · the attacker's view of this phase
- Video: [Nmap Tutorial to find Network Vulnerabilities (NetworkChuck)](https://www.youtube.com/watch?v=4t4kBkMsDbQ) · scans shown on a home lab
- Lab: [TryHackMe: Nmap room](https://tryhackme.com/room/furthernmap) · practise Nmap on targets made for it
:::

### Spoofing and man-in-the-middle: ARP spoofing, rogue DHCP and TLS interception

::: plain
Imagine a post office where anyone may shout "I am the one to deliver to number 5!" and the sorting clerk believes the last voice. A **man-in-the-middle** (MITM) attacker shouts that claim, receives the letters, reads or changes them, and passes them on so nobody notices. **Spoofing** is the lie; the MITM position is what the lie buys. Defences work by making the clerk stop believing unchecked shouts, and by sealing the letters so reading them is useless.
:::

**Why these attacks work.** Several local-network protocols were designed for trust: anyone on the segment can answer, and the listener believes. The attacks are only possible from a **position on the local network segment** (or by controlling a device on the path), so they matter most on shared Wi-Fi, flat office networks and badly isolated cloud networks. You should only study them in your own lab.

**ARP spoofing (ARP poisoning).** **ARP** (Address Resolution Protocol, in the link section) maps an IP address to a MAC address on a local network. A host asks "who has 192.0.2.1?" and believes the reply, and it also accepts unsolicited "gratuitous" replies. An attacker on the same segment sends false ARP replies claiming that the gateway's IP address belongs to the attacker's MAC address (and the reverse to the gateway), so traffic between the victim and the gateway flows through the attacker. It is cheap, needs no credentials, and works on ordinary switches, because the victim sends frames to the forged MAC. This course gives no tool for it. What matters is how to see it.

**Detecting it, on data the lab generated.** The lab wrote a detector that takes a baseline of trusted IP to MAC bindings and a stream of observed ARP replies (made-up documentation addresses and `aa:bb:cc:dd:ee:xx` MACs), and reports changes. The scenario: at t=60 the gateway `192.0.2.1` starts being claimed by `aa:bb:cc:dd:ee:66`; at t=61 the same MAC claims `192.0.2.30`; at t=62 the real gateway answers again.

```text
t=60: 192.0.2.1 was aa:bb:cc:dd:ee:01, now claimed by aa:bb:cc:dd:ee:66  (binding changed)
t=61: 192.0.2.30 was aa:bb:cc:dd:ee:30, now claimed by aa:bb:cc:dd:ee:66  (binding changed)
192.0.2.1 has 2 different MACs: flapping, possible spoofing
aa:bb:cc:dd:ee:66 answers for 2 IPs: ['192.0.2.1', '192.0.2.30']
```

Three tell-tale signs are visible: a **binding that changes** for a critical address such as the gateway, **one MAC answering for several IPs**, and **flapping** between two MACs. On your own machine you can look at the ARP table yourself with `arp -a` (macOS and Linux). The output lists real MAC addresses, so it is not shown here; what to look for is two different IP addresses with the same MAC address, and a gateway MAC that changes. Tools such as `arpwatch` (Linux) keep a database of bindings and mail you about changes, and Wireshark's expert information flags "duplicate IP address detected".

**Defences against ARP spoofing.**

- **Dynamic ARP Inspection (DAI)** on managed switches checks each ARP packet against a trusted binding table (built by DHCP snooping) and drops the ones that do not match.
- **Port security** limits how many MAC addresses may appear on a switch port.
- **Static ARP entries** for critical addresses (the gateway) on important servers.
- **Segmentation and small broadcast domains**, so an attacker has few victims in reach. In the cloud, virtual networks do not forward ARP between tenants at all, which removes this attack between customers.
- **End-to-end encryption** (TLS, SSH), so a machine in the middle sees only ciphertext and any tampering is detected. This is the most important defence, because it works even when the network is hostile.

A DAI and DHCP snooping configuration on a Cisco-style switch looks like this. It is from vendor documentation style and was *not run* (no switch here):

```text
ip dhcp snooping
ip dhcp snooping vlan 10
ip arp inspection vlan 10
interface GigabitEthernet0/1        ! uplink to the real DHCP server / router
 ip dhcp snooping trust
 ip arp inspection trust
```

**Rogue DHCP.** **DHCP** hands out IP addresses, a gateway and DNS servers. A client broadcasts "I need an address" and takes the first offer. A rogue DHCP server (often an employee's home router plugged into the office network by mistake, and occasionally an attacker) can give clients a wrong gateway or wrong DNS server, sending their traffic through the attacker. A related attack, **DHCP starvation**, exhausts the real server's address pool with fake requests. The defence is **DHCP snooping** on switches: only ports marked *trusted* (toward the real server) may send DHCP offers; offers from any other port are dropped and logged. Monitoring can also look for a second DHCP server answering on a segment.

**TLS interception.** TLS protects against the MITM by two checks: the server's certificate must chain to a CA the client trusts, and the name must match. An interceptor therefore needs a certificate the client will accept. There are two situations. First, **legitimate inspection**: companies install their own CA certificate on managed devices, and a proxy presents forged certificates for every site, signed by that CA, to inspect traffic. Second, **malicious interception**: the attacker needs a rogue or stolen CA trusted by the client, which is why users clicking through browser certificate warnings is so dangerous, and why a malware-installed root certificate is so serious.

The lab showed the mechanism safely on `127.0.0.1`, with a throwaway local CA made with `openssl`, a certificate for `bank.test` signed by it, and a local `openssl s_server` with that certificate. A client that does not trust the CA refuses to connect:

```text
curl: (60) SSL certificate problem: unable to get local issuer certificate
```

And the same request succeeds when the client is told to trust that CA (`curl --cacert ca.crt ...`):

```text
with CA trusted: 200
```

Everything depends on the client's trust store. Inspection works exactly when the client trusts the inspecting CA, which is why a managed-device CA is legitimate and an unknown one is an incident. (The keys were created in a scratch folder for this demonstration and are not used anywhere.)

**HSTS and certificate pinning.** **HSTS** (HTTP Strict Transport Security, RFC 6797) is a response header that tells browsers to use only HTTPS for a site for a stated time, and to refuse to continue on certificate errors. It stops **SSL stripping**, where a MITM downgrades a user from HTTPS to HTTP. A real check:

```bash
curl -sI https://github.com | grep -i strict-transport
# strict-transport-security: max-age=31536000; includeSubdomains; preload
```

`max-age` is in seconds (31,536,000 is one year), `includeSubdomains` extends it, and `preload` says the site is in the list built into browsers, so even the first visit is safe. **Pinning** means an app accepts only certain public keys or certificates for a server, rather than any certificate from any trusted CA. It defeats rogue CAs, but is fragile: a certificate change breaks the app. Browsers dropped HTTP public key pinning in favour of **Certificate Transparency** logs, which make every issued public certificate visible so misissued ones can be spotted. Mobile apps still use pinning, and it also stops your own inspection proxy, which is a consideration for testers.

> **Pitfall:** Never tell users to "just click through" a certificate warning, and never disable certificate verification in code (`verify=False`, `curl -k`) outside a throwaway test. That setting turns off exactly the check that defeats a man-in-the-middle, and it has a habit of reaching production.

> **Tip:** Use a VPN or HTTPS-only mode on untrusted Wi-Fi, and prefer applications that verify certificates. On your own network, turn on DHCP snooping and DAI where switches support them.

::: deeper
**Other spoofing attacks.** IP spoofing (forging the source address, essential to reflection floods; defeated by ingress filtering, BCP 38), MAC spoofing (changing an interface address to evade filters or impersonate a device), DNS spoofing (covered in the DNS topic), NDP spoofing in IPv6 (the equivalent of ARP poisoning, defended by RA Guard and SEND or by first-hop security features) and rogue router advertisements in IPv6, which work similarly to rogue DHCP.

**Where MITM also happens.** Captive portals, malicious or compromised Wi-Fi access points (an evil twin, see the wireless topic), compromised routers, and BGP or DNS manipulation far from you. TLS, with correct certificate validation, protects against all of them in the same way.

**Certificate Transparency.** Public CAs must log certificates to public append-only logs, and browsers require a proof of logging. Domain owners can watch the logs for certificates they did not request (services such as crt.sh search them). It does not stop a misissued certificate, but it makes it visible, often within minutes.

**Mutual TLS.** In mTLS the *client* also presents a certificate, so both sides authenticate. It is the standard for service-to-service traffic in zero-trust networks and service meshes, and it makes a network-position attacker far less useful.

> **Interview:** "How does ARP spoofing work, and how do you defend against it?" ARP has no authentication, so an attacker on the same segment sends forged replies that bind the victim's idea of the gateway IP to the attacker's MAC, and traffic flows through the attacker. Defend with Dynamic ARP Inspection backed by DHCP snooping, port security, smaller segments, static entries for critical hosts, and encryption end to end so intercepted traffic is useless. Detect with arpwatch or monitoring for changed bindings and duplicate IPs.

> **Interview:** "Can a man-in-the-middle read HTTPS traffic?" Not without a certificate the client trusts for that name. With valid certificate verification, the attacker only sees encrypted bytes and the server name. They can read it if the client trusts a CA they control (a corporate inspection proxy, a malware-installed root) or if the user ignores warnings or the app disables verification.

> **Interview:** "What does HSTS protect against?" Downgrade and SSL-stripping attacks, and click-through of certificate errors. After the first visit (or immediately with preload) the browser refuses plain HTTP to that site for the max-age period.
:::

::: check
?? Why does ARP spoofing only work from the same local network segment?
ARP is a local broadcast protocol that is not routed, so the forged replies must reach the victim on the same segment (broadcast domain).

?? What two signs in a table of ARP replies suggest spoofing?
A trusted IP, especially the gateway, whose MAC address changes (or flaps between two values), and one MAC address answering for several IP addresses.

?? In the local CA demonstration, why did `curl` fail at first and then succeed?
The certificate was signed by a CA the client did not trust, so verification failed (error 60). When the client was told to trust that CA with `--cacert`, the chain validated and the request succeeded. TLS interception works only when the client trusts the interceptor's CA.
:::

::: resources
- Article: [What is a man-in-the-middle attack?](https://www.cloudflare.com/learning/security/threats/man-in-the-middle-attack/) · Cloudflare Learning Center
- Spec: [RFC 6797: HTTP Strict Transport Security](https://www.rfc-editor.org/rfc/rfc6797) · the HSTS specification
- Docs: [MDN: Strict-Transport-Security header](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security) · directives and deployment advice
- Docs: [Certificate Transparency: how it works](https://certificate.transparency.dev/howctworks/) · logs, monitors and how misissued certificates are found
- Spec: [RFC 826: An Ethernet Address Resolution Protocol](https://www.rfc-editor.org/rfc/rfc826) · the original ARP specification
- Video: [Catch a MiTM ARP Poison Attack with Wireshark (Chris Greer)](https://www.youtube.com/watch?v=Evb1x3FJjEo) · what the attack looks like in a capture, for defenders
- Video: [ARP Poisoning and Defense Strategies (Kevin Wallace)](https://www.youtube.com/watch?v=93WDiQj0F4c) · DAI and DHCP snooping explained
:::

### Denial of service: volumetric, protocol and application-layer attacks and mitigation

::: plain
A shop has a fixed number of tills. A denial-of-service attack does not steal anything, it just fills the shop with people who never buy, so real customers cannot get to a till. Volumetric attacks block the road to the shop; protocol attacks tie up every till with half-finished orders; application attacks send people who ask the assistant one exhausting question after another.
:::

**What DoS and DDoS are.** A **denial-of-service** (DoS) attack tries to make a service unavailable by exhausting a resource: bandwidth, connection state, CPU, memory or database capacity. A **distributed** DoS (DDoS) uses many machines (often a **botnet** of hacked devices) so blocking one source does nothing. Availability is one of the three security goals (confidentiality, integrity, availability), and outages cost money directly, so this is a standing risk for any public service. It is illegal to launch against anyone else's systems, including "stress testing" services sold online. Test capacity only on your own systems, with permission from your cloud provider where its rules require it.

| Class | What it exhausts | Examples |
|---|---|---|
| **Volumetric** | network bandwidth | UDP floods, reflection and amplification (DNS, NTP, memcached) |
| **Protocol** | state in servers and network devices | SYN flood, fragmented packets, connection-table exhaustion |
| **Application layer** | CPU, memory, database, threads | HTTP request floods, expensive search queries, slow connections (Slowloris) |

**Reflection and amplification.** Some UDP services answer a small request with a big reply. An attacker sends requests with the **source address forged to be the victim's**, so the replies go to the victim. The **amplification factor** is reply size divided by request size. The lab calculated a hypothetical case with example sizes (a 64-byte request and a 3,000-byte answer, not measurements of any real server):

```text
DNS ANY-style, small query big answer: factor 47x, so 100 Mbit/s of spoofed queries -> 4688 Mbit/s at the victim
simple echo: factor 1x, so 100 Mbit/s of spoofed queries -> 100 Mbit/s at the victim
```

The attacker needs only modest bandwidth and stays hidden behind the reflectors. Real memcached amplification in 2018 was reported by Cloudflare as up to tens of thousands of times, and produced a record 1.35 Tbit/s attack on GitHub. The root cause is that networks let forged source addresses leave them, so the structural fix is **ingress and egress filtering** (BCP 38, RFC 2827: a network should drop outgoing packets whose source is not one of its own addresses), plus not exposing such services to the internet (open resolvers, NTP monlist, memcached on UDP).

**SYN flood.** The TCP handshake (transport section) makes a server allocate state when it gets a SYN and wait for the final ACK. A **SYN flood** sends many SYNs, with forged source addresses so the ACK never comes, filling the server's queue of half-open connections until real clients are refused. The arithmetic is small: the lab's calculation shows that a queue of 4,096 half-open entries held for 60 seconds fills at only about **68 SYN packets per second**. The defence is **SYN cookies**: when the queue is full, the server does not store state; it encodes the needed information into the initial sequence number of its SYN-ACK, and rebuilds the connection only if a valid ACK returns. On Linux this is controlled by `net.ipv4.tcp_syncookies`. In the Docker VM the value read `1`, meaning cookies are sent when the queue overflows. Other protections: larger backlogs, shorter SYN-ACK retries and firewall rate limits on new connections (the `limit rate 5/second` rule in the firewall topic passed 25 of 30 quick attempts and dropped five).

**Application-layer attacks.** A flood of *valid-looking* HTTP requests to an expensive endpoint (search, login, report generation) can take down a server with far less traffic than a volumetric attack, because each request costs real work. **Slowloris** opens many connections and sends headers very slowly, holding threads. They are hardest to filter because each request looks legitimate. Defences: caching, **rate limiting**, timeouts, request-size limits, queueing, authentication or a challenge before the expensive step, and a WAF or bot manager. The token bucket from the WAF topic is the core mechanism: the lab limiter allowed a steady 1 request per second without blocking anything, and cut a 100-per-second client to about 5 per second after its burst.

**Rate limiting, properly.** Choose a key (client address, API key, account), a rate (tokens per second) and a burst size. Tokens refill over time; each request uses one; with no tokens the request is rejected (HTTP 429 with a `Retry-After` header) or queued. Apply limits at several layers: the edge, the load balancer, and the application, with a lower limit on expensive or sensitive routes.

**Large-scale mitigation.** Attacks larger than your link cannot be absorbed at your own edge, so the defence is upstream:

- **Anycast.** Announce the same IP address from many data centres worldwide. Traffic goes to the nearest one, so an attack is split across all of them and each site absorbs a share.
- **Scrubbing centres.** Traffic is diverted (by changing DNS or BGP routes) to a provider that filters out the attack and forwards clean traffic to you.
- **CDN and reverse proxy.** The origin is hidden behind a network with far more capacity, and cached content never reaches the origin.
- **Cloud services.** Google Cloud Armor, AWS Shield, Azure DDoS Protection and Cloudflare sit in front of cloud load balancers.
- **Blackholing.** As a last resort, the provider drops all traffic to the attacked address (which finishes the attacker's job for them, but protects the rest of the network).

> **Pitfall:** Keep your origin address private. If the real server IP is known, attackers bypass the CDN and hit it directly. Allow only the provider's address ranges (or use a private connection) at the origin firewall, and change the address if it leaked.

> **Tip:** Write the DDoS runbook before you need it: who calls the provider, which traffic you can shed (turn off expensive features first), where the status page lives, and how to fail over. The first attack is a bad time to discover who owns the DNS account.

::: deeper
**Kinds of volumetric traffic.** UDP floods, ICMP floods and reflection attacks fill links. Measured in bits per second (Gbit/s, Tbit/s). Defences need capacity and upstream filtering. **Protocol attacks** are measured in packets per second, and stress firewalls and load balancers, whose limits are often packet rate and connection-table size, not bandwidth. **Application attacks** are measured in requests per second.

**HTTP/2 and HTTP/3 floods.** Newer protocols multiplex many requests in one connection. The "HTTP/2 Rapid Reset" technique, disclosed in October 2023, opened and instantly cancelled huge numbers of streams, creating record request rates from few connections, and was fixed by limits in servers and proxies. Lesson: a new protocol feature is a new amplifier, and per-connection limits (not only per-IP limits) matter.

**Detection.** Watch traffic rate per second, new connections per second, half-open connection count, response latency, error rate and the top sources and destinations. Flow data (next topic) shows a volumetric attack in seconds. Set alerts on rate of change, not only on absolute values, and compare against the same hour last week.

**Resource design.** Make work cheap to refuse: check authentication and cheap limits before expensive queries, put queues between the web tier and the database, set per-user quotas, and use autoscaling carefully (it can turn an attack into a large bill, so cap it). For data platforms, a public Kafka or Spark UI or an unauthenticated query API is both a data leak and a DoS opportunity.

> **Interview:** "How does a SYN flood work and how do SYN cookies help?" The attacker sends many SYNs (often with forged addresses) and never completes the handshake, so the server fills its half-open queue with state. With SYN cookies the server stores nothing at first: it encodes the connection details in the sequence number of its SYN-ACK, and builds the connection only when a valid ACK returns, so forged SYNs cost it no memory.

> **Interview:** "What is a DNS amplification attack?" The attacker sends small DNS queries to open resolvers with the source address forged as the victim. The resolvers send much larger answers to the victim. The amplification factor is the answer size over the query size. Defences: do not run open resolvers, apply BCP 38 so forged packets cannot leave networks, rate-limit responses, and use upstream scrubbing for the victim.

> **Interview:** "You are under an application-layer DDoS. What do you do?" Confirm with metrics which endpoint and which clients; enable the CDN or WAF rate limiting and challenge for those paths; cache what can be cached; shed expensive features; block abusive addresses or fingerprints; contact the provider if capacity is the issue; keep a timeline for the post-incident review.
:::

::: check
?? Why do reflection attacks need forged source addresses?
The replies are sent to the source address of the request. Forging it as the victim's address makes the reflectors send their big replies to the victim, and hides the attacker.

?? How many SYN packets per second fill a 4,096-entry queue when entries live 60 seconds?
About 68 per second (4,096 divided by 60), which is why floods are cheap and SYN cookies matter.

?? Why is an application-layer attack harder to stop than a volumetric one?
The requests are valid and low-rate, so simple volume filters cannot tell them from real users. You need per-client limits, caching, challenges or bot detection and cheaper handling of expensive requests.
:::

::: resources
- Article: [What is a DDoS attack?](https://www.cloudflare.com/learning/ddos/what-is-a-ddos-attack/) · Cloudflare Learning Center with attack types and mitigation
- Article: [SYN flood attack](https://www.cloudflare.com/learning/ddos/syn-flood-ddos-attack/) · the protocol attack explained step by step
- Blog: [Memcrashed: major amplification attacks from UDP port 11211](https://blog.cloudflare.com/memcrashed-major-amplification-attacks-from-port-11211/) · Cloudflare's write-up of the 2018 record attacks
- Spec: [RFC 2827 (BCP 38): Network Ingress Filtering](https://www.rfc-editor.org/rfc/rfc2827) · the anti-spoofing practice that would stop reflection
- Docs: [Google Cloud Armor overview](https://cloud.google.com/armor/docs/cloud-armor-overview) · DDoS protection and rate limiting on Google Cloud
- Video: [Anatomy of a DDoS Attack (Cloudflare)](https://www.youtube.com/watch?v=xZNiCr4XaD0) · how attacks are built and stopped
- Video: [SYN Flood Attack Explained (Hussein Nasser)](https://www.youtube.com/watch?v=tClcCMrXzek) · handshake state and SYN cookies
:::

### Wireless attacks and defences

::: plain
Wired networks carry the conversation down a cable that you must physically reach. Wi-Fi shouts the conversation into the air, so anyone within range hears every word and can even imitate the person you are talking to. The defence is to lock the conversation with keys that the eavesdropper cannot derive, and to check that the access point you join is really yours.
:::

**What is different about wireless.** Radio needs no physical access, so an attacker in the car park can listen, and can send frames that pretend to come from a legitimate device. Wi-Fi security therefore rests on three things: a strong way to **authenticate** the network and user, **encryption** of the data frames, and protection of the **management frames** that run the network. Wi-Fi is also used in offices and homes and data engineers often work on it: a laptop on the wrong network is the weak link.

**The WPA family.** **WEP** (1997) is completely broken and must not be used. **WPA** was a stop-gap. **WPA2** (2004, AES-CCMP encryption) has been the standard for about two decades. **WPA3** (announced 2018) is the current standard and is required for devices carrying Wi-Fi Alliance certification on newer equipment. Each comes in two flavours: **Personal** (a shared passphrase, for homes and small offices) and **Enterprise** (each user or device authenticates with 802.1X and a RADIUS server, with an individual key).

**Why WPA2-Personal can be attacked offline.** In WPA2-Personal the pairwise master key (PMK) is derived from the passphrase and the network name (SSID) with PBKDF2 (4,096 rounds of HMAC-SHA1). When a device joins, the four-way handshake proves that both sides know the PMK, without sending it. Someone who captures that handshake can **test passphrase guesses offline**: derive the PMK from a guess, check it against the captured handshake, repeat. No further contact with the network is needed, and no rate limit applies. The lab checked the derivation in Python against the official test vector from the 802.11 standard (passphrase `password`, SSID `IEEE`):

```text
f42c6fc52df0ebef9ebb4b90b38a5f902e83fe1b135a70e23aed762e9710a12e
True
```

`True` means the value matches the published vector, so the key derivation is the one real devices use. The point for defenders is the cost model: the protection of a WPA2-Personal network is the **strength of the passphrase**, because an attacker's guessing speed is limited only by their hardware (a laptop CPU in the lab does roughly 1,000 derivations per second; graphics cards do vastly more). A random passphrase of 16 or more characters is out of reach; a dictionary word with a digit is not. The lab does not include any cracking tool, and capturing others' handshakes is illegal.

**WPA3 fixes that.** WPA3-Personal replaces the handshake with **SAE** (Simultaneous Authentication of Equals, a form of the Dragonfly password-authenticated key exchange). Each guess must be made against a live access point, so **offline dictionary attacks stop working** and a captured handshake is useless. It also gives **forward secrecy**: recording traffic today and learning the passphrase later does not decrypt it. **WPA3-Enterprise** can require stronger 192-bit cryptographic suites. **Enhanced Open (OWE)** gives encryption on open networks such as cafés (no password, but no passive eavesdropping). WPA3 also requires **Protected Management Frames**.

**Deauthentication and Protected Management Frames.** In Wi-Fi, management frames such as "deauthenticate" (disconnect this client) were historically unauthenticated and unencrypted, so anyone could forge them and kick clients off. Repeated deauth floods deny service to a network, and were also used to force clients to reconnect so a handshake could be captured, or to push them toward a rogue access point. **802.11w (PMF)** protects management frames with cryptography; it is mandatory in WPA3 and optional (better "required" if all clients support it) in WPA2.

**Detecting a deauth flood, on sample frames.** A wireless intrusion detection system (WIDS) counts management frames. The lab generated two minutes of synthetic frame records (an access point beaconing, a rare normal deauth, and one forged burst of 40 deauth frames per second for 8 seconds) and counted deauths per second:

```text
seconds with >=10 deauth frames: [70, 71, 72, 73, 74, 75, 76, 77]
normal background: 2 deauth frames in 120 s
ALERT deauth flood from aa:bb:cc:dd:ee:10 to broadcast, t=70-77s
```

A burst to the broadcast address, at a rate far above background, is the signature. In a real deployment the frames come from a monitor-mode radio on an access point or sensor (Kismet, or a controller's built-in WIDS), and the same rule (rate per second per transmitter) applies.

**Evil twin and rogue access points.** An **evil twin** is an access point that copies the name of a real network (for example the office or café SSID), usually with a stronger signal. Devices with saved networks may join automatically. The attacker then relays or captures traffic, or shows a fake login page. A **rogue access point** is any unauthorised access point on your network, for example a cheap one an employee plugged in. Enterprise defences:

- **802.1X with certificate validation.** Clients check the RADIUS server's certificate, so a copy of the SSID without the right certificate is refused. The most common real-world weakness is clients that do not validate the server certificate, so enforce it in the device profile.
- **WIDS/WIPS** (wireless intrusion detection or prevention): detect unknown access points using your SSID, deauth floods and unexpected BSSIDs; controllers can locate rogue devices.
- **Network access control** and switch port security, so a rogue access point plugged into the wall gets no access.
- **PMF and WPA3**, as above.

For home and small office: use WPA3 (or WPA2-AES with a long random passphrase), turn off WPS (an old push-button and PIN setup with known weaknesses), keep router firmware updated, use a guest network for visitors and IoT devices, change the default admin password, and do not trust open Wi-Fi without a VPN or HTTPS.

> **Pitfall:** Hiding the SSID and filtering MAC addresses are not security. Both are trivially bypassed, because the name is in many frames and MACs are sent in clear. Use strong authentication and encryption.

> **Tip:** Treat a saved Wi-Fi name as a credential. Clear old networks from laptops and phones, and disable auto-join for open networks so a device does not connect to any access point that uses a familiar name.

::: deeper
**KRACK and Dragonblood.** In 2017 the KRACK attacks showed that the WPA2 four-way handshake could be tricked into reinstalling an already-used key, resetting nonces and allowing replay or decryption; it was fixed by client patches, so WPA2 devices with current updates are protected. In 2019 the "Dragonblood" research found side-channel and downgrade weaknesses in early WPA3 SAE implementations, which were fixed in updates and later specification changes. Both episodes show that the protocol design and its implementations are separate risks, and that firmware updates are part of wireless security.

**WPA3 transition mode.** Networks that serve old and new devices offer WPA2 and WPA3 together. Downgrade attacks target that mode, because a client can be pushed to the weaker protocol. Use WPA3-only where all clients support it.

**Enterprise details.** 802.1X uses EAP methods: EAP-TLS (client certificates, the strongest), PEAP and EAP-TTLS (tunnel a password exchange inside a TLS tunnel, safe only if the client validates the server). A client that accepts any server certificate will send its credential hash to an evil twin. Configure profiles through MDM with the RADIUS CA pinned.

**Other wireless risks.** Bluetooth and BLE pairing weaknesses, rogue cellular base stations (IMSI catchers), Zigbee and other IoT radios, and RFID. The general rules apply: authenticate, encrypt, update firmware and keep devices off the main network.

**Radio monitoring.** A monitor-mode adapter lets a defender survey the air (channels, SSIDs, signal strength, security mode) and find unknown access points. Do this only on your own premises: capturing data frames of networks you do not own raises legal issues.

> **Interview:** "WPA2 versus WPA3?" WPA2-Personal can be attacked offline by capturing the handshake and guessing the passphrase, and has no forward secrecy. WPA3 uses SAE, so each guess needs a live exchange, gives forward secrecy, and requires protected management frames. WPA3 also adds Enhanced Open for encrypted open networks.

> **Interview:** "What is an evil twin and how do you defend?" A rogue access point copying a legitimate SSID to lure clients. Defend with 802.1X and server certificate validation, WIDS to detect the duplicate SSID from an unknown radio, PMF, user education on untrusted networks, and a VPN or HTTPS so intercepted traffic is protected anyway.

> **Interview:** "Why is a deauthentication attack possible?" Classic 802.11 management frames are unauthenticated, so anyone can forge a deauth frame from the access point's address. 802.11w (Protected Management Frames) signs them, which WPA3 requires.
:::

::: check
?? Why is the passphrase the whole defence of WPA2-Personal?
A captured four-way handshake lets an attacker test guesses offline at the speed of their hardware. Only a long random passphrase makes that infeasible.

?? What does SAE in WPA3 change?
Each guess must go through a live exchange with the access point, so offline dictionary attacks against a captured handshake stop working, and traffic has forward secrecy.

?? What pattern would a WIDS use to detect a deauth flood?
A much higher than normal rate of deauthentication frames per second from or to one transmitter, often aimed at the broadcast address.
:::

::: resources
- Docs: [Wi-Fi Alliance: Security](https://www.wi-fi.org/discover-wi-fi/security) · WPA3, Enhanced Open and what is mandatory
- Spec: [NIST SP 800-153: Guidelines for Securing Wireless Local Area Networks](https://csrc.nist.gov/pubs/sp/800/153/final) · risks and controls for enterprise WLANs
- Blog: [KRACK attacks: breaking WPA2](https://www.krackattacks.com/) · the researcher's own page, useful for how the handshake works
- Blog: [Dragonblood: analysing WPA3's Dragonfly handshake](https://wpa3.mathyvanhoef.com/) · what went wrong in early WPA3 implementations
- Spec: [RFC 7664: Dragonfly Key Exchange](https://www.rfc-editor.org/rfc/rfc7664) · the key exchange behind SAE
- Video: [WiFi Password Security: WEP, WPA, WPA2, WPA3, WPS Explained (PowerCert)](https://www.youtube.com/watch?v=WZaIfyvERcA) · the whole family compared
- Video: [Evil Twin Attack Explained (CompTIA Network+)](https://www.youtube.com/watch?v=ZFxI_BZ_a6U) · short explanation of the attack and its signs
:::

### Network monitoring for defenders: NetFlow, full capture and anomaly detection

::: plain
A shop can keep a full video recording of every aisle, or just a ledger noting who came in, when, and how much they carried out. The video is detailed and huge. The ledger is small and tells you, at a glance, that one customer has visited every night at 3 a.m. and left with a lot. Good network monitoring uses both: a ledger of every conversation, video only where it matters, and someone who knows what a normal day looks like.
:::

**Three levels of network data.**

| Level | What it holds | Size | Good for |
|---|---|---|---|
| **Logs** (firewall, DNS, proxy, auth) | events chosen by each system | small | policy decisions, user activity, quick search |
| **Flow records** (NetFlow, IPFIX, cloud flow logs) | one record per conversation: endpoints, ports, protocol, bytes, packets, times | small | who talked to whom, how much, when; scanning, exfiltration, beaconing |
| **Full packet capture** (pcap) | every packet, often with payload | huge | deep investigation, proof, reconstructing an attack |

**Flow records.** A **flow** is a set of packets that share the same 5-tuple (source address, destination address, source port, destination port, protocol) within a time window. A router, switch, firewall or cloud network exports one record per flow: no payload, just the summary. **NetFlow** is Cisco's format (version 5 records are 48 bytes; version 9 is template-based), **IPFIX** (RFC 7011) is the IETF standard, and **sFlow** samples packets. Cloud equivalents are VPC Flow Logs (Google Cloud and AWS). Flow data is cheap, survives encryption, and is the backbone of network detection.

You can see a flow table yourself. Linux keeps a connection-tracking table, and `conntrack -L` in the lab container listed one finished connection:

```text
tcp      6 9 CLOSE src=172.22.0.4 dst=172.22.0.2 sport=57748 dport=8080 src=172.22.0.2 dst=172.22.0.4 sport=8080 dport=57748 [ASSURED] mark=0 use=1
```

It shows protocol 6 (TCP), the state, the 5-tuple in the original direction, then the reply direction. A flow exporter is the same idea with byte counts, timestamps and an export step.

**Full packet capture.** Tools such as `tcpdump`, Wireshark and dedicated capture appliances record raw packets. The cost is storage. The lab calculated it:

```text
1 Gbit/s full capture per day: 10.8 TB
10 Gbit/s at 30% load per day: 32 TB
flow record ~ 50 B per flow; 2,000,000 flows/day = 100 MB
```

(Lines one and two assume the link is fully used, or 30 percent used, all day. The third uses the 48-byte NetFlow v5 record size, rounded.) The difference is about five orders of magnitude, so teams keep flows for months and full capture for hours or days, or capture selectively: around critical servers, triggered by an alert, or only headers and the first kilobytes of each flow. A capture on macOS or Linux looks like `sudo tcpdump -i en0 -w out.pcap` (not run here, because it needs administrator rights and would capture real network traffic). Only capture traffic you are authorised to see; payloads can contain passwords and personal data, so store and share pcaps carefully.

**Baselines.** Detection by deviation needs a definition of normal. Build baselines per host or role: which destinations, ports and protocols it uses, how many bytes per day, at which hours. A database server should talk to a handful of application servers and nothing else; a build server talks to a package mirror; a laptop is messy. The simplest useful statistic is the **z-score**, the number of standard deviations a value is from the mean of history. The lab used it on made-up daily outbound volume:

```text
outbound today 3100 MB, baseline mean 307 MB, z-score 200  -> ALERT
```

A value 200 standard deviations away is extreme because the history was very stable. Real data is noisier, so use medians and robust measures, account for weekly patterns, and start with thresholds set high.

**Beaconing.** Malware often **calls home** at regular intervals to ask for instructions (a *beacon*). Humans are irregular; machines are regular. One measure is the **coefficient of variation** (CV): standard deviation of the gaps divided by their mean. The lab fed it three generated hosts: a browsing host (random gaps), a beacon (60 seconds plus or minus 2), and a nightly backup (exactly hourly):

```text
host        gaps mean gap s    CV  verdict
10.0.0.21     40       42.5  0.96  ok   (browsing)
10.0.0.34     40       59.9  0.02  BEACON-LIKE   (beacon)
10.0.0.50      6     3600.0  0.00  ok   (nightly backup)
```

The beacon's CV is 0.02, against 0.96 for browsing. The backup is just as regular but was not flagged, for two reasons the script encodes: it has fewer than 20 connections, and in practice you would exclude known jobs by allow-list. This is also the limit of the method: attackers add random **jitter** to their beacon interval, which pushes the CV up, so the best detectors combine regularity with other features (small and similar payload sizes, a rare destination, a domain that was registered recently, time of day). Open-source tools such as RITA (Real Intelligence Threat Analytics) work on Zeek logs to score beacons this way.

**Exfiltration patterns.** Data leaving the network shows up as: unusual volume to one destination (the z-score above), transfers at odd hours, large uploads to new cloud storage or file-sharing domains, many small uploads that add up ("low and slow"), DNS tunnelling (previous group), and traffic on unexpected ports or protocols. Compare bytes out and in: a normal client downloads much more than it uploads, so a host with a reversed ratio deserves a look.

**A monitoring pipeline.** Sensors (firewalls, Zeek or Suricata on a mirror port, flow exporters, cloud flow logs, DNS logs) send data to a central store. A **SIEM** (security information and event management: Splunk, Elastic Security, Google SecOps and others) or a data lake (BigQuery works well for flow logs) stores and searches it, and detection rules produce alerts for analysts. You know this shape from data engineering: it is an ingestion pipeline with a time-series store and a scheduled query layer, and the same disciplines apply (schema, retention, timestamps in UTC, late data, cost).

[[fig:netsecdef_sensors]]

> **Pitfall:** Clocks and identity. If the logs of different systems disagree on time by a minute, timelines are unreadable, so run NTP everywhere. And an IP address is not a person or a machine: DHCP and NAT reassign them, so record the lease and NAT mapping, or you will accuse the wrong host.

> **Tip:** Write each detection as a hypothesis with a test: "if a host is beaconing, its connection gaps will have a CV below 0.1 over at least 20 connections". Then replay last month's data to see how many alerts it would have produced before turning it on.

::: deeper
**Sampling.** On fast links sFlow and sampled NetFlow (one packet in N) keep load low. Sampling keeps elephant flows visible and can miss small scans, so pair it with unsampled logs for critical segments.

**Encrypted traffic analysis.** With little payload visible, features such as packet sizes, timing, the TLS handshake fingerprint (JA3 or JA4) and certificate details can still separate normal from suspect. They produce candidates for investigation, not proof.

**Cloud.** VPC Flow Logs have a sampling and aggregation interval, exclude some traffic (for example metadata server traffic), and are delayed by minutes. Packet Mirroring (Google Cloud) and Traffic Mirroring (AWS) give a packet copy for IDS. Check what your provider's logs do not record before relying on them.

**Metrics for the detection programme.** Track the alert volume, false-positive rate, time to detect and time to respond; map coverage to the MITRE ATT&CK techniques you can actually detect. Untested detections tend not to work when needed, so run controlled simulations (purple-team exercises) against your own environment.

**Retention and privacy.** Flow and DNS logs show who contacted what, which is personal data in many regimes. Set retention, access control and a purpose, and keep them separate from content.

> **Interview:** "NetFlow versus full packet capture?" NetFlow or IPFIX stores a summary per conversation (endpoints, ports, bytes, times) with no payload: small, cheap and good for long retention and for spotting scans, beacons and large transfers. Full capture stores every packet: the highest detail and proof, but huge, so it is kept briefly or for selected segments.

> **Interview:** "How would you detect beaconing?" Look for connections from one host to one destination at regular intervals (low coefficient of variation of the gaps), with small and consistent payload sizes, over a long period, to rare or new destinations. Attackers add jitter, so combine with other features and allow-list known regular jobs.

> **Interview:** "How would you detect data exfiltration?" Baseline normal outbound volume and destinations per host, alert on large deviations, uploads to rare or new destinations, odd hours, reversed upload and download ratios, and DNS or ICMP patterns that suggest tunnelling. Use DLP and egress controls as prevention.
:::

::: check
?? Why keep flow records for months but full packet captures for days?
A flow record is a summary of a conversation (tens of bytes) and a capture contains every packet (terabytes per day on a busy link), so long retention of captures is too costly.

?? What does a low coefficient of variation of connection gaps suggest?
Very regular timing, typical of automated beaconing, because human activity is irregular. It needs other evidence too, since backup jobs and monitoring checks are also regular.

?? What is a baseline and why do you need one?
A record of what normal looks like for a host or role (destinations, ports, volumes, hours). Without it you cannot tell an unusual event from an ordinary one.
:::

::: resources
- Spec: [RFC 7011: IPFIX protocol specification](https://www.rfc-editor.org/rfc/rfc7011) · the standard flow-export format
- Docs: [Zeek: conn.log reference](https://docs.zeek.org/en/master/logs/conn.html) · fields of the connection log
- Docs: [Wireshark user guide](https://www.wireshark.org/docs/wsug_html_chunked/) · capturing, filtering and reading pcaps
- Repo: [RITA: beacon and DNS-tunnel analysis on Zeek logs](https://github.com/activecm/rita) · open-source example of the methods above
- Docs: [Google Cloud VPC Flow Logs](https://cloud.google.com/vpc/docs/flow-logs) · what is logged, sampling and export to BigQuery
- Book: *The Practice of Network Security Monitoring* by Richard Bejtlich · the standard book on collecting and analysing network data
- Video: [What is NetFlow? (PM Networking)](https://www.youtube.com/watch?v=_cGTPnZO-Gw) · how flows are exported and collected
:::

### Case studies: famous network-level breaches and what failed

::: plain
Airline crashes are studied so the next flight is safer. Breaches deserve the same treatment: not "who was the villain", but "which of the small gaps lined up". In almost every famous case, a boring control failed: a shared network, an unpatched server, an expired certificate, a default password, an alert nobody read. Reading the cases is the fastest way to see why the controls in this section exist.
:::

**How to read a case study.** Use the **kill chain** as a frame: *initial access* (how they got in), *foothold and privilege* (how they stayed and gained rights), *lateral movement* (how they reached the valuable data), *command and control* (how they talked to the attacker), *exfiltration or impact* (what they took or broke) and *detection* (how it was finally found). For each stage ask which control from this section would have broken the chain. The summaries below rest on public reports, cited in the resources; details in public reports sometimes differ slightly between sources, so treat figures as approximate.

**Target (2013): a flat network and an ignored alert.** Attackers first stole credentials from a **heating and ventilation contractor** that had access to Target's vendor systems, and used them to get in. From there they reached the payment network and installed malware on **point-of-sale (POS) terminals** that copied card data from memory. About 40 million payment cards and the personal details of around 70 million customers were reported affected. Security tools had actually raised alerts about the malware, and they were not acted on. What failed: **segmentation** (a vendor-facing system should never have had a route to POS machines), **least privilege for third parties** (the contractor needed billing access, not the network), **egress filtering** (stolen data left to external servers for weeks), and **alert triage** (detection worked, response did not). Defender takeaways: treat suppliers as an attack path, isolate payment systems, and make someone own every high-severity alert.

**Equifax (2017): a patch and a certificate.** The attackers exploited a flaw in **Apache Struts** (CVE-2017-5638) in a public-facing web application. A fix had been available for months before the attack. The US House Oversight Committee report of 2018 found that the vulnerability scan did not find the system, that the web application sat on a network where attackers could move to many databases, that they found credentials stored in the open on internal systems, and that a **security certificate on the traffic-inspection device had expired about 19 months earlier**, so the device was not decrypting and inspecting outbound encrypted traffic, which is how the data left unseen. Information on roughly 147 million people was taken. What failed: **patching and asset inventory**, **segmentation** (one foothold reached dozens of databases), **secrets management**, **monitoring** (an inspection control silently stopped working) and **egress visibility**. Defender takeaways: track certificate expiry on security devices as seriously as on websites, and test that your detections still work.

**SolarWinds (2020): supply chain and DNS.** Attackers broke into the software vendor's build system and inserted a backdoor (known as SUNBURST) into signed updates of the **Orion** network-management product. SolarWinds reported that about 18,000 customers installed the affected versions, and a much smaller number were then actively worked on. The backdoor waited about two weeks before acting, then used **DNS** to communicate, with victim information encoded in subdomain names of an attacker domain, before moving to other channels. The intrusion was discovered by a security company (FireEye) which noticed attackers registering a device on its own systems with stolen credentials. What failed: **build-pipeline integrity** (covered in the secops and cloud sections), **trust in a management tool that had broad network reach** (Orion needed wide access, so its compromise was a shortcut past the segments), and **egress control**: servers that manage networks rarely need to reach the open internet, so blocking their outbound traffic would have stopped the command channel. Defender takeaways: restrict outbound DNS and HTTP from management systems, log DNS, apply the DNS tunnelling checks from this section, and treat tools with domain-wide access as high-value targets.

**Mirai (2016): default passwords at scale.** Mirai was malware that scanned the internet for devices with open remote-login (Telnet and SSH) ports, tried a short list of **factory-default usernames and passwords** (cameras, DVRs, home routers), and added them to a botnet. It launched record attacks: one of around 620 Gbit/s against a security journalist's website (in September 2016), and in October 2016 an attack on the DNS provider **Dyn**, which made major sites such as Twitter, Netflix and GitHub unreachable for many users for hours. Its source code was later published and spawned many variants. What failed: vendors shipping **default credentials**, devices exposed directly to the internet, **no egress filtering** at ISPs and homes (the attacks also used forged sources in some modes), and **concentration risk**: many services depended on one DNS provider. Defender takeaways: change defaults, do not expose management services, apply BCP 38, split DNS across providers, and plan for large-scale DDoS with an upstream provider.

**Patterns across the four.**

| Case | Entry | Missing layer | Detection gap |
|---|---|---|---|
| Target | third-party credentials | segmentation, least privilege | alerts not acted on |
| Equifax | unpatched public web app | patching, segmentation, secrets | inspection device blind for months |
| SolarWinds | trojanised update | supply-chain integrity, egress control | DNS command channel unnoticed |
| Mirai | default passwords | device hygiene, ingress filtering | scanning and floods visible, no owner |

Three points repeat: **the first foothold is nearly unavoidable**, so limit what it reaches; **the data has to leave**, so watch the exits; and **detection without a response is decoration**. Notice that none of these breaches needed advanced techniques at the network layer: each used the absence of the basics covered in this section.

> **Pitfall:** Do not read case studies as "they were careless". Each organisation had security staff, budget and tools. The lesson is how ordinary complexity (thousands of assets, expiring certificates, contractors, alert volume) defeats good intentions, and why you need inventories, automation, ownership and tests.

> **Tip:** Build your own short case file: one page per incident with the chain, the failed controls and the control that would have helped. It is excellent interview preparation, because it turns abstract controls into stories.

::: deeper
**Map to ATT&CK.** Each stage corresponds to MITRE ATT&CK tactics: Initial Access, Execution, Persistence, Privilege Escalation, Lateral Movement, Command and Control, Exfiltration and Impact. Mapping a case to techniques shows which detections you have and which you lack.

**The cost of the basics.** In all four cases the missing control was well known and not expensive in principle. What is expensive is doing it everywhere, continuously: keeping asset inventories accurate, patching within days, renewing every certificate, auditing every third-party path. Security engineering is largely the work of automating that.

**Regulation and reporting.** Breaches like these led to regulation and reporting duties: payment-card standards (PCI DSS requires segmenting the cardholder environment), breach notification laws, and supply-chain guidance from national agencies. Your own systems that store personal data are in scope of similar rules.

**Related later material.** The kill chain continues after network entry: host compromise and containers are in the next section (hostsec), cloud-specific failures in cloudsec, and detection and incident response in secops.

> **Interview:** "Walk me through a breach you know and what you would have done differently." Pick one, say how they got in, how they moved, what left and how it was found, then name two or three controls that break the chain and where they sit: for example for Equifax, patch and asset inventory for the initial flaw, segmentation and secrets management for lateral movement, and certificate-expiry monitoring for the blind inspection device.

> **Interview:** "Why does segmentation appear in so many post-breach reports?" Because the first compromise is often unavoidable and what turns it into a catastrophe is the attacker's ability to reach everything else. Segmentation and least privilege limit that reach and give monitoring fewer paths to watch.

> **Interview:** "What is a supply-chain attack?" The attacker compromises something the victim trusts (a vendor, an update mechanism, a library, a contractor) rather than attacking the victim directly, so the malicious code or access arrives through a trusted path. SolarWinds is the standard example; Target's contractor credentials is a lighter one.
:::

::: check
?? What was the common network-level weakness in the Target and Equifax breaches?
Too little segmentation: one foothold (a contractor login, a web application) could reach payment systems or many databases, which turned a small compromise into a major breach.

?? Why did an expired certificate matter in the Equifax case?
The traffic-inspection device needed that certificate to decrypt and inspect encrypted traffic. With it expired, outbound encrypted data could leave without being inspected.

?? Which single control would have limited the SolarWinds command channel, and why?
Egress filtering on the management servers: they had no need to contact arbitrary internet hosts, so blocking outbound DNS and HTTP except to approved destinations would have cut off the backdoor's communication.
:::

::: resources
- Blog: [Target hackers broke in via HVAC company (Krebs on Security)](https://krebsonsecurity.com/2014/02/target-hackers-broke-in-via-hvac-company/) · early reporting on the contractor route
- Article: [The Equifax Data Breach: majority staff report (US House Oversight Committee)](https://oversight.house.gov/wp-content/uploads/2018/12/Equifax-Report.pdf) · detailed findings including the expired certificate
- Blog: [Highly evasive attacker leverages SolarWinds supply chain to compromise multiple global victims with SUNBURST backdoor (Mandiant)](https://cloud.google.com/blog/topics/threat-intelligence/evasive-attacker-leverages-solarwinds-supply-chain-compromises-with-sunburst-backdoor) · the original technical analysis
- Blog: [Hacked cameras, DVRs powered today's massive internet outage (Krebs on Security)](https://krebsonsecurity.com/2016/10/hacked-cameras-dvrs-powered-todays-massive-internet-outage/) · the Dyn attack as it happened
- Article: [What is the Mirai botnet?](https://www.cloudflare.com/learning/ddos/glossary/mirai-botnet/) · Cloudflare Learning Center summary
- Video: [The Cheap Cameras That Broke the Internet (Mirai)](https://www.youtube.com/watch?v=pX89hL7IqTY) · the story of the botnet and the Dyn attack
- Video: [The SolarWinds Hack Explained (CBT Nuggets)](https://www.youtube.com/watch?v=jD02Q3RStaM) · how a trojanised update spread
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Default-deny inbound policy (iptables) | `iptables -P INPUT DROP` then allow `-i lo` and `ESTABLISHED,RELATED` first |
| Allow new connections to one port | `iptables -A INPUT -p tcp --dport 8080 -m conntrack --ctstate NEW -j ACCEPT` |
| Refuse fast or stay silent | `-j REJECT --reject-with tcp-reset` (client sees exit 7) or `-j DROP` (client times out) |
| nftables stateful input chain | `table inet filter { chain input { type filter hook input priority 0; policy drop; ct state established,related accept } }` |
| Rate limit new connections (nft) | `tcp dport 8080 ct state new limit rate 5/second burst 5 packets accept` |
| Inspect rules and counters | `iptables -S`, `iptables -L -n -v --line-numbers`, `nft list ruleset` |
| View tracked connections (Linux) | `conntrack -L` |
| Filter between zones | use the `forward` hook on the router, policy drop, allow one source, one destination, one port |
| Default Kubernetes isolation | a `NetworkPolicy` that denies all ingress and egress, then explicit allows |
| IDS alert vs prevention | IDS watches a copy (SPAN or mirror port); IPS sits inline and can drop |
| Suricata rule skeleton | `alert http $HOME_NET any -> $EXTERNAL_NET any (msg:"..."; content:"..."; sid:1000001; rev:1;)` |
| Run a WAF safely | `SecRuleEngine DetectionOnly`, tune false positives, then `On` |
| Check a DNSSEC answer | `dig @1.1.1.1 example.com A +dnssec` and look for the `ad` flag and `RRSIG` |
| Read your own ARP table | `arp -a`, look for duplicate MACs and a changing gateway MAC |
| HSTS header check | `curl -sI https://example.com \| grep -i strict-transport` |
| SYN flood protection (Linux) | `sysctl net.ipv4.tcp_syncookies` should be `1` |
| Rate limiting formula | token bucket: rate tokens per second, burst size, reject when empty (HTTP 429) |
| Scan your own lab (not run here) | `nmap -sT -p 1-1024 127.0.0.1` |
| Beacon check | coefficient of variation of connection gaps below about 0.1 over 20 or more connections |
| Wi-Fi choice | WPA3 (or WPA2-AES with a long random passphrase), PMF on, WPS off |

### Practice

::: try
**1. Write and prove a firewall policy.** Using only a Linux container with `NET_ADMIN` (for example your own throwaway container on a user-defined Docker network), write a default-deny `nftables` ruleset for a server that must accept SSH only from one admin address and HTTPS from anywhere, must allow its own replies, and must log and count everything else. Describe three tests (one allowed, two denied) and what each should show, including exit codes from `curl`.
:::

?? A solution to 1

```text
flush ruleset
table inet filter {
  set admin { type ipv4_addr; elements = { 172.22.0.3 } }
  chain input {
    type filter hook input priority 0; policy drop;
    iif lo accept
    ct state established,related accept
    ct state invalid drop
    tcp dport 22 ip saddr @admin accept
    tcp dport 443 ct state new accept
    limit rate 5/minute log prefix "fw-drop " counter
  }
}
```

This is the structure that was run in the lab for ports 8080 and 9090 (the exact text above with ports 22 and 443 was not run). Tests: (1) from the admin address, connect to port 22 and expect success; (2) from another address, connect to 22 and expect a time-out (`curl` exit 28 or an SSH time-out), because the policy drops; (3) connect to an unused port and expect the same time-out and the `counter` to rise in `nft list ruleset`. Remember to state that `DROP` gives timeouts, while `REJECT` would give instant refusals.

::: try
**2. Design segmentation (interview task).** A company runs a public website (CDN, web servers), an API, a PostgreSQL database, an Airflow and Spark data platform, and an office network with 200 laptops. Draw the zones, list the allowed flows as a table (from, to, port, reason), and name three controls that stop an attacker who owns one web server from reaching the database and the data platform.
:::

?? A solution to 2
Zones: internet, DMZ (reverse proxy and WAF), web and API zone, data zone (PostgreSQL), data-platform zone (Airflow, Spark, object storage), office, management (bastion, logging). Allowed flows: internet to DMZ on 443; DMZ to web and API on the application port; API to database on 5432 (only the API hosts); data platform to database on 5432 read-only replica (separate credentials); office to data platform UI through an identity-aware proxy; management to each zone on the admin port with MFA; all zones to the log collector on its port. Everything else is denied and logged. Three controls: default-deny forward rules between zones, with no route from the web zone to the data platform; per-service database accounts with least privilege and no shared admin credentials; egress filtering and flow monitoring so a web server that starts scanning or calling out raises an alert.

::: try
**3. Find the scanner (log analysis).** The script in the IDS topic found a scanner that touched 16 distinct ports within 10 seconds. Write (or adapt) a function in Python that also catches a **slow scan** that touches one new port every 2 minutes for 3 hours from one source. Explain what you changed and what new false positives it may create.
:::

?? A solution to 3
Use a long window and a lower per-window threshold, and count distinct ports over the window per source:

```python
from collections import defaultdict
def slow_scan(events, window=3*3600, limit=30):
    by_src = defaultdict(list)
    alerts = {}
    for ts, src, dport in sorted(events):
        q = by_src[src]; q.append((ts, dport))
        while q and q[0][0] < ts - window: q.pop(0)
        if len({p for _, p in q}) > limit and src not in alerts:
            alerts[src] = ts
    return alerts
```

This sketch was not run. The loop itself is the same structure as the tested `detect_scan.py`, with a 3-hour window and a limit of 30 distinct ports. One new port every 2 minutes gives about 90 distinct ports in 3 hours, so it would alert. The cost is more false positives: a health checker, a vulnerability scanner or a busy NAT gateway (many users behind one address) may touch many ports over hours, so add an allow-list for known scanners and count only denied or unanswered connections.

::: try
**4. Spot the beacon.** You have a table of connections from `10.0.0.34` to `203.0.113.9` with gaps (seconds) of 60, 58, 61, 59, 62, 60, 59, 61, 60, 58. Compute the mean, standard deviation and coefficient of variation, and say what you would check next before calling it malicious.
:::

?? Answer to 4
The mean is 59.8 seconds and the (population) standard deviation is about 1.25, so the coefficient of variation is about 0.02: very regular, like the beacon in the lab. Before calling it malicious, check the destination (new or rare domain, reputation, registration date), the payload sizes (small and constant?), the process on the host that makes the connections, and whether a legitimate job (a monitoring agent, a software updater, a keep-alive) explains it. Ten samples is also small; look at a longer window.

::: try
**5. DoS arithmetic.** A service has a SYN queue of 1,024 entries and a half-open timeout of 30 seconds. How many SYN packets per second fill it? An attacker has 50 Mbit/s of upload bandwidth and uses open resolvers that amplify 40 times. How much traffic can reach the victim, and which two measures reduce the risk?
:::

?? Answer to 5
The queue fills at 1,024 / 30, about 34 SYN packets per second, a trivially small rate, which is why SYN cookies matter. The amplified traffic is about 50 x 40 = 2,000 Mbit/s, or 2 Gbit/s. Measures: the victim-side measure is upstream scrubbing, anycast or a CDN with enough capacity; the structural measures are not running open resolvers and ingress filtering (BCP 38) so forged packets cannot leave networks. For the SYN queue, enable SYN cookies and rate-limit new connections.

### What comes next

You can now describe and test the main network controls (stateful firewalls, segmentation, IDS, WAF, VPN and DNS security), explain how the common network attacks work and what they look like in logs, flows and captures, and reason about real breaches as chains of missing basics. The next section, **Host, operating system and container security**, moves from the wire to the machine: once an attacker is past the network layers, what stops them on the host itself? It covers hardening Linux, users and privileges, patching, auditing, host-based detection, and isolating workloads with containers, which are a kind of micro-segmentation at the process level.
