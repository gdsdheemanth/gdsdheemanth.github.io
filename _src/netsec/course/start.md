**Who this is for:** a working data engineer (SQL, Python, Spark, Kafka, some Google Cloud) who uses networks every day without knowing what happens between `curl` and the answer, and who wants enough networking and security knowledge for daily work, cloud and platform discussions, and interviews. You need a terminal and one programming language. You do not need a networking or security background: every term is defined where it first appears.

**The one-line promise:** by the end you can explain what happens on the wire when your Spark job reads from a Kafka broker over TLS, say why a security group blocks a connection that a firewall rule would allow, read a packet capture, and find, exploit and fix a web vulnerability in an application you run yourself.

## How to use this guide

- **Read in order the first time.** The networking half builds from cables to applications (`netintro` to `nettools`), and the security half builds on it (`secfund` to `secops`). Security topics such as TLS and firewalls make little sense without the layers underneath.
- **Every topic has the same shape.** A short "plain words" box (an everyday analogy), then the explanation with examples, then **Go deeper** (internals, edge cases and interview answers), then **Check yourself** (two or three questions with answers), then resources. Do the first two parts on a first pass and come back to Go deeper when you prepare for interviews.
- **Run everything.** A packet capture teaches more than a diagram of one. Every command in the guide was run on a real machine, or is labelled as not run.
- **Search with `/`.** Press `/` anywhere to search topic titles and text.
- **Mac or Linux?** macOS has `curl`, `dig`, `nc`, `tcpdump`, `openssl`, `netstat` and `ifconfig`. Linux-only tools (`ip`, `ss`, `iptables`, `nft`) need a Linux machine, which the practice section below shows how to get. The guide says which is which.
- **Write answers down.** Answer the Check yourself questions on paper before you look at the answers.
- **Security is learned by doing, but only on your own things.** Read the rules in "A safe practice environment" before you run any scanner or attack tool.

## The 20-week roadmap

About 8 hours a week: three weekday sessions of 1 hour, and one 4 to 5 hour weekend block for the lab. Section ids are in backticks so you can search for them. The lab project has seven phases (see the last section of the guide, `labs`) and you build them as the matching theory arrives.

| Weeks | Focus | Output by the end |
|---|---|---|
| 1 | `netintro`: layers, encapsulation and how the Internet is organised | You can draw the TCP/IP layers and trace a `curl` request through them; `dig`, `curl -v` and `traceroute` are familiar |
| 2 | `link`: Ethernet, switching, VLANs, ARP and Wi-Fi | You can explain how a frame crosses a switch; lab phase 1 started (containers on Docker networks) |
| 3 to 4 | `ip`: addressing, subnetting, routing, NAT and DHCP | You can subnet by hand, read a routing table, and explain NAT; lab phase 1 done (client, router, app, database) |
| 5 | `transport`: TCP, UDP and QUIC | You have watched a handshake in a capture (lab phase 2) and can explain congestion control in two minutes |
| 6 to 7 | `appnet`: DNS, HTTP 1.1 to 3, APIs, email, SSH | You can follow a DNS lookup from resolver to root, and explain what HTTP/2 and HTTP/3 change |
| 8 | `netinfra`: load balancers, proxies, CDNs, VPNs | A reverse proxy and a load balancer in front of two containers (lab phase 4 started) |
| 9 | `cloudnet`: VPCs, Kubernetes networking, private connectivity | A one-page diagram of the network path of your own data platform |
| 10 | `nettools`: method and packet capture | A written troubleshooting playbook; you can filter a capture in Wireshark or `tcpdump` (lab phase 2 done) |
| 11 | `secfund`: threat thinking, risk, frameworks | A threat model (STRIDE) for a system you know, with ranked risks |
| 12 to 13 | `crypto`: hashing, encryption, signatures, TLS, PKI | A local certificate authority and TLS in front of your app (lab phase 3); you can explain the TLS 1.3 handshake |
| 14 | `iam`: passwords, MFA, sessions, tokens, OAuth, cloud IAM | You can explain OAuth 2.0 with PKCE and decode a JWT safely |
| 15 to 16 | `websec`: the OWASP Top 10 with safe demos | Three vulnerabilities found and fixed in a local vulnerable app (lab phase 6) |
| 17 | `netsecdef`: firewalls, IDS, segmentation, DDoS defence | Firewall rules in a container (lab phase 5); a segmentation design for a data platform |
| 18 | `hostsec`: hardening, malware basics, containers | A hardened container image and a checklist for a Linux host |
| 19 | `cloudsec`: shared responsibility, Google Cloud controls, data protection | A least-privilege IAM review of a project and an encryption plan for a warehouse |
| 20 | `secops`, then `iq` and `labs`: detection, incident response, interviews | Lab phase 7 (detection and an incident write-up); two mock interviews; a lab repository with a README |

Use `iq` (interview Q&A) as a weekly quiz from week 8 onwards, not only at the end.

**Lighter variant (about 4 hours a week, 36 to 40 weeks):** keep the order, one section at a time, skip the Go deeper boxes until a second pass, and build lab phases 1, 2, 3 and 6 only.

**Faster variant (about 15 hours a week, 10 to 12 weeks):** pair sections (`netintro` with `link`, `ip` with `transport`, `appnet` with `netinfra`, `nettools` with `secfund`, `iam` with `websec`), do labs on weekends, and start `iq` in week 5.

**Do not wait to be finished to interview.** After week 12 you know enough for most networking questions, and after week 16 for most application-security ones.

## A daily routine that works

- **20 minutes:** answer five questions from a finished section out loud. Spaced review beats rereading.
- **40 to 60 minutes:** the current topic. Read, type the examples, change them until they break, and read the error.
- **20 minutes:** one small command, one capture, or one step of the lab project.
- **Weekend:** the bigger lab phase, plus one "explain it to a rubber duck" session: pick a topic and explain it in five minutes without notes.
- **Once a week:** read one real incident write-up or security advisory (see the blogs below) and ask: which layer failed, and which control would have caught it?

## A safe practice environment

Networking and security are learned by breaking things, so build a place where breaking things is allowed. I checked what was installed on the author's Mac and ran the commands marked "ran"; everything marked "not run" comes from tool documentation, not from my machine. Where a value depends on your machine, the guide uses documentation addresses such as `192.0.2.10` and `198.51.100.0/24`.

### Your lab: Docker and a Linux VM

A Mac cannot run Linux network tools (`ip`, `iptables`, `nft`, `ss`) natively. Colima starts a small Linux VM with a Docker daemon in it; Docker Desktop does the same. Install with `brew install colima docker` (not run, already installed), then `colima start`.

```bash
docker version --format '{{.Client.Version}} {{.Server.Version}}'   # ran: 29.10.2 29.5.2
colima ssh -- uname -sr                                              # ran: Linux 6.8.0-117-generic
```

`colima ssh` opens a shell inside the VM, which is a real Linux machine with its own kernel and network stack. Your versions will differ.

**A network with no way out.** The most useful safety feature for a security lab is a Docker network that cannot reach the Internet. Create it with `--internal`, and containers on it can talk to each other but not to the outside. I ran this with a throwaway network and removed it afterwards:

```bash
docker network create --internal startcheck-net
docker network inspect startcheck-net --format '{{.Name}} internal={{.Internal}}'
docker run --rm --network startcheck-net IMAGE sh -c 'curl -s -m 3 http://example.com; echo curl-exit=$?'
docker network rm startcheck-net
```

What I saw: the network reported `startcheck-net internal=true`, the container got an address in a private range (`172.22.0.2/16`, a throwaway Docker address), and `curl` to a public site failed with exit code 6 (could not resolve the host). `IMAGE` stands for any image that has `curl` (I used a local image); the guide's own labs name the image they use. Remove the network afterwards with `docker network rm`, as above.

More commands you will use in the labs (from the Docker documentation; not run unless marked in the lab itself):

```bash
docker network create --subnet 10.10.1.0/24 lab-front    # a network with an address range you choose
docker network ls                                        # list networks
docker run --rm -p 127.0.0.1:3000:3000 bkimminich/juice-shop   # publish a vulnerable app on YOUR loopback only
```

> **Pitfall:** `-p 3000:3000` publishes a port on every interface of your machine, so anyone on your Wi-Fi can reach a deliberately vulnerable app. Always write `-p 127.0.0.1:3000:3000` for intentionally vulnerable software.

> **Tip:** Keep a repository called `netsec-lab` with one folder per lab phase and a `notes.md` where you paste commands and what they printed. You will reuse it in interviews.

### Other places to practise

| Option | Good for | Cost |
|---|---|---|
| Docker on Colima or Docker Desktop | Networks, firewalls, proxies, vulnerable apps | Free |
| A home lab (an old PC or a Raspberry Pi, a managed switch, a second router) | VLANs, real Wi-Fi, a firewall such as OPNsense, DNS with Pi-hole or Unbound | Low, one-off |
| A small cloud VM and project | VPC networking, security groups, IAM, logging | A few dollars a month; set a budget alert and delete what you create |
| Intentionally vulnerable apps: OWASP Juice Shop, DVWA, WebGoat | Web attacks and fixes, run locally | Free |
| Online labs (PortSwigger Academy, TryHackMe, Hack The Box, OverTheWire) | Attack practice on targets built for it | Free tiers exist |

### The rules: legal and ethical

Attacking a system you do not own, or have no written permission to test, is illegal in most countries, even when you "only look". Examples are the Computer Fraud and Abuse Act in the United States, the Computer Misuse Act 1990 in the United Kingdom and the Information Technology Act in India. Good intentions are not a defence. Follow these rules for the whole course:

1. **Only test what you own or are explicitly authorised to test.** That means your own machine, your own containers, and targets built for practice. Authorisation must be written, name the systems, and state the dates and the allowed methods (a "scope" and "rules of engagement").
2. **Never scan the Internet, your neighbours, your school, your employer's network or a cloud provider's address ranges** without written permission. A port scan is not harmless: it is noise for the defender and can break fragile devices. Your home router is yours; the other devices on shared Wi-Fi may not be.
3. **Keep vulnerable software away from the Internet.** Bind it to `127.0.0.1` or to an internal Docker network, never to a public address.
4. **Capture only your own traffic.** Sniffing other people's traffic on a shared network is interception. Capture in your own containers or on your own interface.
5. **Use no real data.** Use made-up users and test credentials. Never paste real passwords, keys or tokens into a lab, a capture file or a notes repository.
6. **Read the programme rules for bug bounties and cloud testing.** A bug bounty lists what is in scope; anything else is out of bounds. Cloud providers publish what testing they allow on their own platform: read that page before you test anything there.
7. **Disclose responsibly.** If you find a flaw in something that is not yours, stop, do not extract data, and report it to the owner privately, using their security contact or `security.txt`.
8. **This guide shows attacks only so you can detect and prevent them.** It contains no exploits for real products and no malware. Do not adapt its demos against anyone else's system.

**Privacy when you share your work.** If you publish screenshots, captures or notes, remove your username, hostname, home-directory paths, public IP address, Wi-Fi name, MAC addresses and any tokens. The guide uses placeholders such as `192.0.2.10` and `aa:bb:cc:dd:ee:01`, and so should you.

## Learning resources hub

Use these beside the guide, not instead of it. Where two resources overlap, pick the one whose style you like. Channel pages were opened and their titles read; video and article links were checked by the guide's link checker.

### Free university courses and free books

::: resources
- Book: [Computer Networking: A Top-Down Approach (companion site)](https://gaia.cs.umass.edu/kurose_ross/) · Kurose and Ross; lecture videos, slides and Wireshark labs are free on the site
- Course: [Stanford CS144: Introduction to Computer Networking](https://cs144.github.io/) · Lectures and the famous "build your own TCP" projects
- Book: [Beej's Guide to Network Programming](https://beej.us/guide/bgnet/) · Free; sockets in C explained with humour
- Book: [High Performance Browser Networking](https://hpbn.co/) · Ilya Grigorik's free book on TCP, TLS, HTTP/2 and Wi-Fi from a web engineer's view
- Book: [Crypto 101](https://www.crypto101.io/) · A free introductory book on cryptography for programmers
- Course: [MIT OpenCourseWare: Computer Systems Security (6.858)](https://ocw.mit.edu/courses/6-858-computer-systems-security-fall-2014/) · Lectures and notes on how real systems get attacked and defended
- Course: [Stanford CS253: Web Security](https://web.stanford.edu/class/cs253/) · A full university web-security course with free notes
- Book: [Security Engineering by Ross Anderson](https://www.cl.cam.ac.uk/~rja14/book.html) · The whole book is free online; the best long read on why systems fail
:::

### YouTube channels and playlists

::: resources
- Video: [Practical Networking](https://www.youtube.com/@PracticalNetworking) · Clear whiteboard lessons on subnetting, switching, routing and NAT; the best first channel for networking
- Video: [Professor Messer](https://www.youtube.com/@professormesser) · Free, complete video courses for CompTIA Network+, Security+ and more; for certifications
- Video: [Jeremy's IT Lab](https://www.youtube.com/@JeremysITLab) · The full free CCNA course, with labs; for networking and certifications
- Video: [NetworkChuck](https://www.youtube.com/@NetworkChuck) · Energetic beginner videos on networking, Linux and security; good for motivation
- Video: [David Bombal](https://www.youtube.com/@DavidBombal) · Interviews and tutorials on networking, Wireshark and security careers
- Video: [Ben Eater](https://www.youtube.com/@BenEater) · Builds networking hardware from scratch on breadboards; unmatched intuition for the physical and link layers
- Video: [Computerphile](https://www.youtube.com/@Computerphile) · Short expert talks on cryptography, the Internet and security ideas
- Video: [LiveOverflow](https://www.youtube.com/@LiveOverflow) · Patient hacking and reverse-engineering videos; for hands-on security thinking
- Video: [IppSec](https://www.youtube.com/@ippsec) · Walkthroughs of practice machines, explaining the reasoning; for hands-on hacking
- Video: [John Hammond](https://www.youtube.com/@_JohnHammond) · Malware analysis, CTF solutions and security news
- Video: [The Cyber Mentor](https://www.youtube.com/@TCMSecurityAcademy) · Free full-length ethical-hacking and network-pentest courses
- Video: [NahamSec](https://www.youtube.com/@NahamSec) · Bug-bounty methodology and web-hacking sessions
- Video: [The XSS Rat](https://www.youtube.com/@TheXSSrat) · Short, practical web-vulnerability lessons
- Video: [PwnFunction](https://www.youtube.com/@PwnFunction) · Animated explanations of web attacks such as XSS, CSRF and SSRF
- Video: [Cloudflare](https://www.youtube.com/@Cloudflare) · Talks from an engineering team that runs a large share of the Internet's edge
- Video: [Google Cloud Tech](https://www.youtube.com/@GoogleCloudTech) · Official talks on VPCs, IAM, security tooling and architecture; for cloud security
- Video: [OWASP Foundation](https://www.youtube.com/@OWASPGLOBAL) · Conference talks on application security
- Video: [DEF CON Conference](https://www.youtube.com/@DEFCONConference) · Talks from the hacker conference, for depth after the basics
:::

### Blogs, newsletters and reference sites

::: resources
- Blog: [Julia Evans](https://jvns.ca/) · Friendly deep dives into DNS, TCP, tcpdump and debugging; her zines are linked below
- Blog: [The Cloudflare blog](https://blog.cloudflare.com/) · Engineering write-ups on DDoS attacks, DNS, TLS, QUIC and outages
- Article: [Cloudflare Learning Center](https://www.cloudflare.com/learning/) · Short, accurate primers on most topics in this guide
- Blog: [Krebs on Security](https://krebsonsecurity.com/) · Investigative reporting on breaches and cybercrime
- Blog: [Schneier on Security](https://www.schneier.com/) · Bruce Schneier on security, cryptography and policy
- Blog: [PortSwigger Research](https://portswigger.net/research) · New web-attack techniques, explained clearly
- Article: [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) · Concise, practical defences for every common web problem
- Article: [Google Cloud security blog](https://cloud.google.com/blog/products/identity-security) · Cloud security announcements and design guidance
- Spec: [RFC Editor](https://www.rfc-editor.org/) · The real protocol specifications; read the introductions, skip the rest
- Docs: [MDN Web Docs: HTTP](https://developer.mozilla.org/en-US/docs/Web/HTTP) · The clearest reference for HTTP, CORS and cookies
:::

### Hands-on labs and capture-the-flag practice

::: resources
- Lab: [PortSwigger Web Security Academy](https://portswigger.net/web-security) · Free, excellent web-security lessons with vulnerable labs you can run in a browser
- Lab: [OWASP Juice Shop](https://owasp.org/www-project-juice-shop/) · A deliberately insecure modern web app; run it locally (see above)
- Lab: [OverTheWire](https://overthewire.org/wargames/) · Free wargames that teach the shell first, then security
- Lab: [CTFtime](https://ctftime.org/) · Calendar and write-ups of capture-the-flag events; read the write-ups of beginner events, and look up picoCTF (Carnegie Mellon's beginner CTF) by name
- Lab: [TryHackMe](https://tryhackme.com/) · Guided, browser-based rooms for networking, Wireshark and security; a free tier exists
- Lab: [Hack The Box](https://www.hackthebox.com/) · Harder machines and a learning academy; a free tier exists
- Lab: [Cryptopals](https://cryptopals.com/) · Crypto challenges that teach by breaking flawed constructions
- Lab: [Wireshark sample captures](https://wiki.wireshark.org/SampleCaptures) · Real capture files to practise reading, safe to open
- Lab: [Cisco Packet Tracer (Networking Academy)](https://www.netacad.com/courses/packet-tracer) · A free network simulator for routing and switching practice
:::

### Certifications and what each proves

::: resources
- Article: [CompTIA Network+](https://www.comptia.org/certifications/network) · Vendor-neutral networking basics; an exam fee of a few hundred US dollars; useful as a structured syllabus, little weight for a data engineer's hiring
- Article: [CompTIA Security+](https://www.comptia.org/certifications/security) · Broad security fundamentals; widely requested in government and defence jobs; a good vocabulary check
- Article: [Cisco CCNA](https://learningnetwork.cisco.com/s/ccna-exam-topics) · Routing, switching and IP services on Cisco terms; respected and demanding; worth it only if you want network engineering
- Article: [Google Cloud certifications](https://cloud.google.com/learn/certification) · Includes Professional Cloud Network Engineer and Professional Cloud Security Engineer; the most relevant for your stack, and they prove cloud design skill
- Article: [OffSec OSCP](https://www.offsec.com/courses/pen-200/) · A 24-hour practical penetration-testing exam; expensive and hard; it proves offensive skill, and is more than you need unless you want to become a penetration tester
- Article: [ISC2 CISSP](https://www.isc2.org/certifications/cissp) · A management-level security credential that needs years of experience; not for beginners
:::

Honest advice: none of these is needed to learn the material, and for a data engineer a cloud certificate plus a lab repository you can explain usually says more than a general one. Prices and exam formats change, so read the vendor page before you pay.

### Books worth buying

::: resources
- Book: *Computer Networking: A Top-Down Approach* by Kurose and Ross · The standard university textbook, with the free companion site above
- Book: *TCP/IP Illustrated, Volume 1* by W. Richard Stevens and Kevin Fall · The classic on how the protocols really behave, packet by packet
- Book: *The Web Application Hacker's Handbook* by Stuttard and Pinto · Older, but still the best explanation of how web attacks work; pair it with the PortSwigger labs
- Book: *Serious Cryptography* by Jean-Philippe Aumasson · A practical, modern tour of the primitives engineers actually use
- Book: *Practical Packet Analysis* by Chris Sanders · Wireshark from first capture to real troubleshooting
- Book: *Security Engineering* by Ross Anderson · Also free online (linked above); the print edition is worth owning
- Book: *Building Secure and Reliable Systems* by Google · Free to read at [sre.google/books](https://sre.google/books/); how security and operations work together at scale
:::

### Cheat sheets

::: resources
- Article: [OWASP Top 10](https://owasp.org/www-project-top-ten/) · The standard list of web risks; the guide says which edition it uses
- Article: [tldr pages](https://tldr.sh/) · Short practical examples for `tcpdump`, `curl`, `dig`, `nmap` and thousands of other commands
- Article: [Wireshark display filter reference](https://www.wireshark.org/docs/dfref/) · Every filter field, searchable
- Article: [Julia Evans' zines](https://wizardzines.com/) · Illustrated one-topic cheat sheets on networking, HTTP, DNS and debugging
- Article: [MITRE ATT&CK](https://attack.mitre.org/) · The shared vocabulary for attacker behaviour, used in detection and incident reports
- Article: [explainshell](https://explainshell.com/) · Paste a command and see what every part means
:::

## Wrap-up

You now have the plan, the tools and the places to look things up. Start this week with `How networks work: layers and the Internet`: start Colima (or Docker), run the commands in the practice section, and write down what `docker network create --internal` does and why it matters for a security lab. Then read the rules once more, because they apply to every page that follows. When you finish the last section, take on `The lab project: a secure small network`, and use `Interview Q&A` as your weekly quiz.
