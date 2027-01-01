"""Source of truth for the Networking and security course skeleton. Run: python3 skel_src.py  -> writes skeleton.json
Section = (id, title, description, part index, [ (group title, [ (topic title, scope note), ... ]), ... ])
Topic titles are used as exact headings by decheck.py, so edit them here, never only in a course file."""
import json, os

PARTS = [
    ("Start here", "spark", "The study plan, the free learning resources, the hands-on lab project and how to use this guide."),
    ("Networking", "stream", "From bits on a wire to HTTP and DNS, load balancers and cloud networks, plus the tools to debug them."),
    ("Security foundations", "kafka", "Security thinking, cryptography and identity: the ideas every later topic builds on."),
    ("Applied security", "prep", "Securing web apps, networks, hosts, cloud and data platforms, and running security operations."),
    ("Interview prep", "prep", "A question bank with model answers."),
]

SECS = [
("start", "The plan: 20-week roadmap and free resources",
 "How to use this guide, a week-by-week plan, the best free videos, books, labs and blogs, and the safe way to practise security skills.", 0, []),
("labs", "The lab project: a secure small network",
 "A hands-on project that uses the whole course: build a network of containers, capture its traffic, put TLS, a firewall and a WAF in front of an app, then attack and defend it.", 0, []),

("netintro", "How networks work: layers and the Internet",
 "The layered models, how data is wrapped at each layer, how the Internet is organised, and the standard tools you will use throughout.", 1, [
 ("The big picture", [
  ("What a network is: hosts, links, switches, routers and protocols", "Packet switching vs circuit switching, the end-to-end principle"),
  ("The OSI and TCP/IP models and what each layer is responsible for", "Which model is used when, and why both are taught"),
  ("Encapsulation: following one web request through every layer", "Headers added at each hop, frames, packets and segments"),
  ("How the Internet is organised: ISPs, IXPs, autonomous systems and the tiers", "Who owns what, how traffic crosses providers"),
  ("Latency, bandwidth, throughput, jitter and packet loss", "Propagation delay maths, bandwidth-delay product"),
 ]),
 ("Getting started", [
  ("Standards bodies and documents: IETF, RFCs, IEEE and how to read an RFC", "Reading RFC 791 and RFC 9293 for the first time"),
  ("Addresses and identifiers at a glance: MAC, IP, port, hostname and URL", "Which identifier is used at which layer"),
  ("A first tour of the toolbox: ping, traceroute, dig, curl, nc and tcpdump", "One command per layer, run on your own machine"),
  ("Building a practice network: Docker networks, Linux namespaces and Mininet", "A safe sandbox for every later lab"),
 ]),
]),

("link", "Physical and link layer: Ethernet, switching and Wi-Fi",
 "How frames move inside one network: cabling, Ethernet, MAC addresses, switches, VLANs, ARP and wireless.", 1, [
 ("Ethernet and switching", [
  ("Physical media: copper, fibre and wireless; encoding and signalling in brief", "Speeds, duplex, why cable categories matter"),
  ("Ethernet frames, MAC addresses and collision domains", "Frame layout, broadcast, MTU"),
  ("Switches: MAC learning, forwarding and flooding", "CAM tables, switch vs hub vs bridge"),
  ("VLANs, trunks and 802.1Q tagging", "Segmentation and the native VLAN pitfalls"),
  ("Spanning Tree Protocol and loop prevention", "Why loops melt networks, RSTP, link aggregation"),
  ("ARP and neighbour discovery: mapping IP to MAC", "Reading the ARP cache, gratuitous ARP"),
 ]),
 ("Wireless and data-centre links", [
  ("Wi-Fi: 802.11 standards, channels, SSIDs and roaming", "Wi-Fi 5, 6 and 7, interference, site surveys"),
  ("Wi-Fi security: WEP, WPA2, WPA3 and enterprise authentication", "Why old modes fail; 802.1X basics"),
  ("Data-centre networking: leaf-spine, ECMP and top-of-rack switches", "Why flat fabrics replaced the three-tier model"),
  ("Link-layer troubleshooting: duplex mismatches, errors and MTU problems", "ethtool, counters, reading switch statistics"),
 ]),
]),

("ip", "The network layer: IP addressing and routing",
 "IPv4 and IPv6 addressing, subnetting, how routers decide, NAT, DHCP and the protocols that carry routes across the Internet.", 1, [
 ("Addressing", [
  ("IPv4 addresses, classes, private ranges and special addresses", "RFC 1918, loopback, link-local, CGNAT"),
  ("Subnetting and CIDR: masks, prefix lengths and worked examples", "Carving a /16 into subnets; quick binary methods"),
  ("IPv6: addresses, autoconfiguration and coexistence with IPv4", "SLAAC, dual stack, tunnels, NAT64"),
  ("DHCP: how a host gets an address", "The four-step exchange, leases, relay agents"),
  ("NAT and PAT: how many hosts share one address, and what it breaks", "Port forwarding, hairpinning, NAT traversal"),
 ]),
 ("Routing", [
  ("The IP packet: header fields, TTL, fragmentation and path MTU discovery", "Reading a header in a capture"),
  ("ICMP: ping, traceroute and error messages", "How traceroute really works"),
  ("How a router forwards: routing tables, longest-prefix match and next hops", "Reading ip route output"),
  ("Static routes, default gateways and policy routing", "Multi-homed hosts, asymmetric routing"),
  ("Dynamic routing: distance vector, link state, RIP and OSPF", "Convergence, areas, cost"),
  ("BGP and how the Internet finds paths", "AS paths, peering, route leaks and hijacks"),
  ("Multicast, anycast and broadcast", "Where each is used: mDNS, CDN, root DNS"),
  ("Quality of service and traffic shaping", "Queues, DSCP, token bucket, tc on Linux"),
 ]),
]),

("transport", "The transport layer: TCP, UDP and QUIC",
 "Ports and sockets, TCP's handshake, reliability, flow and congestion control, UDP, and QUIC.", 1, [
 ("TCP in depth", [
  ("Ports, sockets and the socket API", "Five-tuple, listening vs connected sockets, ephemeral ports"),
  ("The TCP three-way handshake, connection teardown and the state machine", "TIME_WAIT, SYN queues, RST and FIN"),
  ("Reliable delivery: sequence numbers, acknowledgements and retransmission", "Fast retransmit, SACK, timeouts"),
  ("Flow control and the sliding window", "Receive window, window scaling, zero-window"),
  ("Congestion control: slow start, AIMD, CUBIC and BBR", "Why throughput depends on latency and loss"),
  ("TCP tuning and common problems: Nagle, delayed ACK, buffers and keepalives", "Latency spikes explained, sysctl settings"),
 ]),
 ("UDP, QUIC and designing on top", [
  ("UDP: datagrams, when to choose it and how to make it reliable", "DNS, video, games, DIY reliability"),
  ("QUIC and HTTP/3: streams over UDP with built-in TLS", "Head-of-line blocking, connection migration, 0-RTT"),
  ("Reading TCP in a packet capture: a guided walkthrough", "Spotting retransmits, resets and zero windows"),
  ("Load, connection limits and the C10K problem from the network side", "Backlog, file descriptors, SYN floods in brief"),
 ]),
]),

("appnet", "Application layer: DNS, HTTP and the protocols you use daily",
 "DNS in depth, HTTP from 1.1 to 3, modern API styles, email, SSH and time: what actually runs on top of TCP and UDP.", 1, [
 ("DNS", [
  ("DNS fundamentals: names, zones, records and the resolution walk", "A, AAAA, CNAME, MX, TXT, NS, SOA; recursive vs authoritative"),
  ("Caching, TTLs, negative caching and why DNS changes take time", "Resolver behaviour, dig +trace"),
  ("Running DNS: BIND, Unbound, CoreDNS and cloud DNS services", "Split-horizon, internal zones, service discovery"),
  ("DNS problems and tricks: round-robin, GeoDNS, failover and outages", "Famous DNS outages and what they teach"),
 ]),
 ("HTTP and the web", [
  ("HTTP/1.1: requests, methods, status codes, headers and connections", "Reading raw HTTP with curl and netcat"),
  ("HTTP/2 and HTTP/3: multiplexing, header compression and server push", "What changes for developers"),
  ("Cookies, caching, conditional requests and content negotiation", "Cache-Control, ETag, CDN interaction"),
  ("REST, gRPC, GraphQL and WebSockets from a network point of view", "Connection behaviour, streaming, proxies"),
  ("Web proxies, forward and reverse, and the headers they add", "X-Forwarded-For, Via, hop-by-hop headers"),
 ]),
 ("Other protocols", [
  ("Email: SMTP, IMAP, SPF, DKIM and DMARC", "How mail flows and how spoofing is fought"),
  ("SSH, SFTP and remote access protocols", "The SSH protocol, host keys, agent forwarding risks"),
  ("NTP and why clocks matter", "Time in distributed systems, stratum, chrony"),
  ("File transfer and messaging protocols: FTP, SMB, NFS, MQTT and AMQP", "Where each is used and their security posture"),
 ]),
]),

("netinfra", "Network services and infrastructure",
 "Load balancers, reverse proxies, CDNs, VPNs, gateways and the design of reliable network paths.", 1, [
 ("Traffic management", [
  ("Load balancing: layer 4 vs layer 7, algorithms and health checks", "Round robin, least connections, consistent hashing"),
  ("Reverse proxies and API gateways: nginx, HAProxy and Envoy", "A working nginx config, TLS termination"),
  ("CDNs and caching at the edge", "How a CDN works, cache keys, purging, origin shield"),
  ("High availability: VRRP, anycast, failover and DNS-based traffic steering", "Active-active vs active-passive"),
  ("Service discovery and service meshes", "Consul, Kubernetes DNS, sidecars, mTLS"),
 ]),
 ("Connecting networks", [
  ("VPNs: site-to-site, remote access, IPsec and WireGuard", "Tunnels, MTU effects, split tunnelling"),
  ("Tunnelling and overlays: GRE, VXLAN and SSH tunnels", "How container and cloud networks are built"),
  ("WAN technologies: MPLS, SD-WAN, leased lines and the move to the cloud", "When each is used"),
  ("Proxies for outbound traffic, egress control and bastion hosts", "Secure administrative access patterns"),
  ("Capacity planning and designing a reliable network", "Redundancy, failure domains, SLOs"),
 ]),
]),

("cloudnet", "Cloud, container and data-platform networking",
 "Virtual private clouds, Kubernetes networking, private connectivity and how networking shapes data pipelines.", 1, [
 ("Cloud networks", [
  ("Virtual private clouds: subnets, route tables, gateways and NAT on Google Cloud", "VPC design, regions, shared VPC"),
  ("Firewalls, security groups and network tags in the cloud", "Stateful rules, default deny, ordering"),
  ("Connecting networks in the cloud: peering, VPN, interconnect and Private Service Connect", "Choosing a connectivity option, transitive routing limits"),
  ("Cloud load balancers and global anycast front ends", "Google Cloud load balancing family"),
  ("Cost and performance: egress charges, cross-zone traffic and latency", "Why network design is a cost decision"),
 ]),
 ("Containers and data platforms", [
  ("Container networking: bridges, veth pairs, iptables and CNI plugins", "What Docker does to your host network"),
  ("Kubernetes networking: pods, services, ingress, network policies and DNS", "kube-proxy, Cilium, eBPF dataplanes"),
  ("Networking for data platforms: Kafka listeners, Spark shuffles and BigQuery private access", "Advertised listeners and other classic mistakes"),
  ("IPv6, dual-stack and multi-cloud networking in practice", "Adoption reality, addressing plans across clouds"),
 ]),
]),

("nettools", "Observing and troubleshooting networks",
 "A methodical approach to network problems and the tools for every layer, with packet capture as the main skill.", 1, [
 ("Tools and method", [
  ("A troubleshooting method: isolate the layer, then the hop", "Bottom-up, top-down and divide-and-conquer"),
  ("ping, traceroute, mtr and what the output really tells you", "Reading loss and latency per hop"),
  ("dig, curl and openssl s_client: testing DNS, HTTP and TLS by hand", "A checklist for a service that is down"),
  ("ss, netstat, lsof and nc: what is listening and who is connected", "Finding port conflicts and leaked connections"),
 ]),
 ("Capture and analysis", [
  ("Packet capture with tcpdump and BPF filters", "Capturing safely, rotating files, privacy"),
  ("Analysing captures in Wireshark and tshark", "Filters, follow stream, decrypting TLS with key logs"),
  ("Measuring performance: iperf3, latency percentiles and bandwidth tests", "Testing the right thing"),
  ("Monitoring networks: SNMP, flow data, Prometheus and synthetic checks", "What to alert on"),
  ("Case studies: five classic network faults diagnosed end to end", "MTU black hole, DNS timeout, asymmetric routing, NAT exhaustion, TCP reset"),
 ]),
]),

("secfund", "Security fundamentals and threat thinking",
 "The vocabulary and mindset of security: what to protect, from whom, and how risk is reasoned about.", 2, [
 ("Concepts", [
  ("The CIA triad, AAA and the language of security", "Confidentiality, integrity, availability, plus non-repudiation"),
  ("Threats, vulnerabilities, exploits and risk", "How they relate, risk = likelihood x impact"),
  ("Threat modelling: STRIDE, attack trees and data-flow diagrams", "Modelling a small web app step by step"),
  ("Defence in depth, least privilege and secure design principles", "Saltzer and Schroeder, fail secure, minimise attack surface"),
  ("The attack lifecycle: kill chain and MITRE ATT&CK", "Reading an ATT&CK matrix"),
 ]),
 ("Practice and governance", [
  ("Vulnerabilities and scoring: CVE, CWE, CVSS and EPSS", "Reading an advisory, prioritising patches"),
  ("Security frameworks and standards: NIST CSF, ISO 27001, CIS Controls and SOC 2", "What each is for, how audits work"),
  ("Security roles and career paths: blue, red and purple teams, GRC and engineering", "Skills and certifications, honestly compared"),
  ("Security culture for engineers: secure defaults, reviews and shared responsibility", "Embedding security in a normal team"),
  ("Ethics, law and safe practice for learners", "Authorisation, responsible disclosure, building a home lab legally"),
 ]),
]),

("crypto", "Cryptography that engineers use",
 "The building blocks, how they combine in TLS, and the mistakes that break real systems. No heavy maths, lots of working examples.", 2, [
 ("Primitives", [
  ("Symmetric encryption: AES, modes of operation and authenticated encryption", "ECB vs CBC vs GCM, nonce reuse"),
  ("Hash functions, HMAC and integrity", "SHA-2, SHA-3, length extension, timing-safe compare"),
  ("Public-key cryptography: RSA, elliptic curves and key exchange", "Diffie-Hellman, X25519, why ECC is smaller"),
  ("Digital signatures and certificates: RSA, ECDSA and Ed25519", "Signing vs encrypting, what a certificate proves"),
  ("Randomness and key generation", "CSPRNGs, entropy, famous failures"),
 ]),
 ("Putting it together", [
  ("PKI and X.509: certificate authorities, chains, revocation and Certificate Transparency", "Reading a certificate with openssl"),
  ("The TLS 1.3 handshake, step by step", "What each message does, forward secrecy, 0-RTT"),
  ("Using TLS in practice: certificates, Let's Encrypt, mTLS and pinning", "Automating renewal, debugging handshake errors"),
  ("Passwords: salting, bcrypt, scrypt, Argon2 and credential storage", "Why fast hashes are wrong for passwords"),
  ("Secrets and key management: KMS, HSMs, envelope encryption and rotation", "Where keys live and who can read them"),
  ("Modern and post-quantum cryptography", "What changes, what to do now"),
 ]),
 ("Mistakes", [
  ("Common cryptography mistakes and how to avoid them", "Home-made crypto, ECB, static IVs, weak randomness, key in the repo"),
  ("Hands-on: encrypt, sign and verify with openssl and Python", "A complete lab of small exercises"),
 ]),
]),

("iam", "Authentication, authorisation and identity",
 "How systems decide who you are and what you may do: passwords, MFA, sessions, tokens, OAuth, OpenID Connect, SAML and cloud IAM.", 2, [
 ("Authentication", [
  ("Passwords, MFA, passkeys and WebAuthn", "Phishing-resistant factors, recovery flows"),
  ("Sessions, cookies and token-based authentication", "Cookie flags, session fixation, server vs client state"),
  ("JSON Web Tokens: structure, signing and the classic mistakes", "alg none, key confusion, revocation"),
  ("OAuth 2.0 and OpenID Connect: flows, scopes and tokens", "Authorisation code with PKCE, client credentials"),
  ("SAML, SSO and federation", "Identity providers, service providers, when SAML still appears"),
 ]),
 ("Authorisation and enterprise identity", [
  ("Authorisation models: ACL, RBAC, ABAC and policy engines", "Designing permissions; OPA and Cedar examples"),
  ("Directory services: LDAP, Active Directory and Kerberos", "Tickets, single sign-on inside a company, typical attacks"),
  ("Zero trust: identity-aware access instead of the trusted network", "BeyondCorp, device posture, micro-segmentation"),
  ("Cloud IAM: roles, service accounts, least privilege and workload identity", "Google Cloud IAM in practice"),
  ("Privileged access, secrets for services and just-in-time access", "Vaults, short-lived credentials"),
 ]),
]),

("websec", "Web and application security",
 "The OWASP Top 10 explained with safe demos against a local vulnerable app, and the defences that actually work.", 3, [
 ("Injection and browser attacks", [
  ("How web attacks work and the OWASP Top 10", "A map of the list and how it changes each edition"),
  ("SQL injection and other injection attacks", "Parameterised queries, NoSQL and command injection"),
  ("Cross-site scripting: stored, reflected and DOM-based", "Output encoding, Content Security Policy"),
  ("Cross-site request forgery, SameSite cookies and clickjacking", "Tokens, headers, framing rules"),
  ("Server-side request forgery, path traversal and file upload flaws", "Cloud metadata attacks, safe file handling"),
 ]),
 ("Logic, APIs and the build process", [
  ("Broken access control, IDOR and insecure design", "The number one weakness, with examples and tests"),
  ("API security: authentication, rate limits, mass assignment and the OWASP API Top 10", "Securing REST and GraphQL endpoints"),
  ("Security headers, CORS and browser protections", "HSTS, CSP, CORS explained properly"),
  ("Deserialization, XXE and other parser-based flaws", "Java, Python and YAML examples"),
  ("Dependencies and supply-chain security: SBOMs, pinning and provenance", "Log4Shell, typosquatting, SLSA"),
  ("Secure development lifecycle: code review, SAST, DAST and secrets scanning", "Adding checks to CI/CD"),
 ]),
 ("Practice", [
  ("Setting up a safe lab: OWASP Juice Shop, DVWA and WebGoat in containers", "Network isolation, rules of engagement"),
  ("Testing tools: Burp Suite, ZAP, curl and browser developer tools", "Intercepting and replaying requests"),
 ]),
]),

("netsecdef", "Network security and defence",
 "Firewalls, intrusion detection, segmentation, VPN security, DDoS defence and the common network attacks explained safely.", 3, [
 ("Defences", [
  ("Firewalls: packet filters, stateful inspection, iptables, nftables and next-generation firewalls", "Writing and testing rules in a container"),
  ("Network segmentation, DMZs and micro-segmentation", "Designing zones; flat networks as the enemy"),
  ("Intrusion detection and prevention: Snort, Suricata and Zeek", "Signatures vs behaviour, reading alerts"),
  ("Web application firewalls and bot management", "ModSecurity and managed WAFs, tuning false positives"),
  ("Secure VPN and remote access design", "IPsec and WireGuard hardening, MFA on the edge"),
  ("DNS security: DNSSEC, DNS over HTTPS and DNS-based attacks", "Cache poisoning, tunnelling, sinkholes"),
 ]),
 ("Attacks and how to detect them", [
  ("Reconnaissance and scanning: what Nmap shows and how defenders see it", "Scanning only your own lab, reading logs"),
  ("Spoofing and man-in-the-middle: ARP spoofing, rogue DHCP and TLS interception", "Lab demos, defences: DAI, HSTS, pinning"),
  ("Denial of service: volumetric, protocol and application-layer attacks and mitigation", "Anycast scrubbing, rate limiting, SYN cookies"),
  ("Wireless attacks and defences", "Evil twin, deauth, WPA3"),
  ("Network monitoring for defenders: NetFlow, full capture and anomaly detection", "Baselines, beaconing, exfiltration patterns"),
  ("Case studies: famous network-level breaches and what failed", "Target, Equifax, SolarWinds, Mirai in a defender's view"),
 ]),
]),

("hostsec", "Host, operating system and container security",
 "Hardening Linux and Windows, malware basics, and securing containers and Kubernetes.", 3, [
 ("Hardening hosts", [
  ("Linux hardening: accounts, SSH, services, patching and the CIS Benchmarks", "A practical hardening script, auditing with Lynis"),
  ("Mandatory access control: SELinux, AppArmor and Linux capabilities", "Reading denials, writing a small policy"),
  ("Auditing and integrity: auditd, file integrity monitoring and logging", "What to log and why"),
  ("Windows and Active Directory security basics", "Group policy, common privilege escalation routes at concept level"),
  ("Malware types, persistence and how endpoint detection finds them", "Viruses, ransomware, RATs, EDR and YARA at concept level"),
  ("Backups, ransomware resilience and disaster recovery", "3-2-1 rule, immutable backups, restore drills"),
 ]),
 ("Containers and orchestration", [
  ("Container security: images, registries, scanning and running as non-root", "Trivy, distroless, read-only filesystems"),
  ("Runtime isolation: seccomp, capabilities, gVisor and rootless containers", "Reducing the syscall surface"),
  ("Kubernetes security: RBAC, pod security, network policies and secrets", "A cluster hardening checklist"),
  ("Infrastructure as code security: Terraform scanning and policy as code", "tfsec, Checkov, OPA Gatekeeper"),
  ("Privilege escalation concepts and how to prevent them", "SUID, sudo misconfiguration, kernel exploits at concept level"),
 ]),
]),

("cloudsec", "Cloud and data platform security",
 "The shared responsibility model, Google Cloud security controls, and protecting data in warehouses, lakes and pipelines.", 3, [
 ("Securing the cloud", [
  ("The shared responsibility model and cloud attack surface", "What you own vs the provider; common breach causes"),
  ("Google Cloud security foundations: organisation policy, IAM, VPC Service Controls and audit logs", "Landing-zone basics"),
  ("Encryption in the cloud: KMS, CMEK, envelope encryption and Confidential computing", "Who holds keys, rotation"),
  ("Secrets management: Secret Manager, Vault and workload identity", "Getting secrets out of code and environment files"),
  ("Cloud misconfigurations: public buckets, open ports and over-privileged roles", "Scanning with Security Command Center and open-source tools"),
 ]),
 ("Protecting data", [
  ("Data classification, retention and discovery", "Finding sensitive data before an attacker does"),
  ("Protecting data in warehouses and lakes: row and column security, masking and tokenisation", "BigQuery policy tags and authorised views"),
  ("Securing pipelines: Kafka, Spark and Airflow security settings", "TLS, SASL, Kerberos, connection secrets, RBAC"),
  ("Privacy and compliance: GDPR, CCPA, PCI DSS and HIPAA for engineers", "Right to erasure in a data lake, audit evidence"),
  ("Data loss prevention, insider risk and exfiltration detection", "Egress controls, DLP, monitoring"),
  ("Security for AI and agent systems: prompt injection, data leakage and model supply chain", "Bridges to the Agentic AI course"),
 ]),
]),

("secops", "Security operations, incident response and ethical hacking",
 "How defenders detect and respond, how penetration tests are run legally, and where to practise for free.", 3, [
 ("Detect and respond", [
  ("Logging and monitoring: what to collect and where it goes", "Central logging, retention, time sync"),
  ("SIEM, detection engineering and Sigma rules", "From a log line to an alert; reducing noise"),
  ("Incident response: the lifecycle, runbooks and communication", "NIST 800-61, severity levels, war-room habits"),
  ("Digital forensics basics: evidence, memory and disk, timelines", "Preserving evidence, triage tools"),
  ("Vulnerability management: scanning, patching and prioritisation", "Nessus and OpenVAS concepts, SLAs"),
  ("Threat intelligence and learning from public post-mortems", "IOCs, feeds, reading breach reports critically"),
 ]),
 ("Offence for defenders, and practice", [
  ("Penetration testing methodology: scope, rules of engagement and reporting", "PTES, OWASP testing guide, writing a good report"),
  ("Exploitation concepts without the weapons: buffer overflows, ROP and memory safety", "Why memory-safe languages help; lab on a toy program"),
  ("Red team, blue team and purple team exercises", "Adversary emulation, tabletop exercises"),
  ("Free places to practise: OverTheWire, picoCTF, TryHackMe, Hack The Box and PortSwigger Academy", "A learning ladder from beginner to advanced"),
  ("Bug bounties and a security portfolio", "Reading programs, writing reports, building a public profile"),
  ("Security certifications and a 12-month plan", "Security+, CCNA, CySA+, OSCP, cloud security certificates compared"),
 ]),
]),

("iq", "Interview Q&A",
 "Networking and security interview questions with short model answers, grouped by topic, plus scenario and design questions.", 4, []),
]

def build():
    out = []
    for sid, t, d, pi, groups in SECS:
        pn, pk, pdsc = PARTS[pi]
        out.append({"part": [pn, pk, pdsc], "id": sid, "t": t, "d": d,
                    "groups": [{"t": gt, "topics": [{"t": tt, "sub": sub} for tt, sub in ts]} for gt, ts in groups]})
    return out

if __name__ == "__main__":
    sk = build()
    here = os.path.dirname(os.path.abspath(__file__))
    json.dump(sk, open(os.path.join(here, "skeleton.json"), "w"), indent=1, ensure_ascii=False)
    n = sum(len(g["topics"]) for s in sk for g in s["groups"])
    print(len(sk), "sections,", n, "topics")
    for s in sk:
        print(f"  {s['id']:10} {sum(len(g['topics']) for g in s['groups']):3}  {s['t']}")
