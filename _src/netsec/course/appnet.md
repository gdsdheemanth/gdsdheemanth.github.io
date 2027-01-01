This section is for you if you have already met the bottom of the stack: how bits become frames, how IP moves packets between networks, and how TCP, UDP and QUIC carry data between two programs. That is everything in the earlier sections of this course, up to **The transport layer: TCP, UDP and QUIC**. Now we climb to the **application layer**, the protocols that your programs and your browser actually speak: DNS to find things, HTTP to fetch and call them, SMTP to send mail, SSH to log in, NTP to agree on the time, and a handful of file and messaging protocols you will meet in data platforms. Nothing here needs security knowledge yet; where a protocol has a security story, we point at it and the later security sections pick it up.

**What you will be able to do afterwards**

- Explain the DNS resolution walk from stub resolver to root, TLD and authoritative server, read `dig` output, and predict how long a DNS change takes to show up.
- Read raw HTTP/1.1 with `curl` and `nc`, and say what HTTP/2 and HTTP/3 change for you as a developer.
- Use cookies, `Cache-Control`, `ETag` and conditional requests correctly, and know what a CDN does with them.
- Describe what REST, gRPC, GraphQL and WebSockets look like as network connections, and what proxies do to them.
- Follow an email from sender to mailbox, and read SPF, DKIM and DMARC records.
- Use SSH safely (host keys, agent forwarding), and explain why clocks and NTP matter in distributed systems.
- Say where FTP, SMB, NFS, MQTT and AMQP are used and how exposed each one is.

**The big picture.** Almost every application protocol is a **request and a response in plain, structured text or a compact binary format**, carried over a transport you already understand. DNS is a tiny question and answer over UDP (and TCP when needed). HTTP is a request line, headers and a body over TCP, TLS or QUIC. SMTP, IMAP and FTP are literally typed commands such as `EHLO` and `RETR`. Once you see that, debugging becomes the same routine everywhere: find the name, open the connection, send the request, read the answer, and look at the headers or codes that explain what went wrong. Most production incidents at this layer are one of three things: a **name** that resolves to the wrong place (or not at all), a **connection** that is reused, closed or buffered by a middlebox you forgot about, or a **cache** that holds an old answer for longer than you expected.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every example in this section was run on a Mac with the tools that ship with it (`dig`, `curl`, `nc`, `openssl`, `ssh-keygen`, `sntp`) plus small Python or Node programs shown in full. The toy servers bind only to `127.0.0.1`. Copy them, run them and change them: that is the fastest way to learn.

## DNS

Every network connection starts with a name. People type `example.com`; packets need an IP address. The Domain Name System (DNS) is the worldwide, distributed database that turns one into the other, and it also holds the records that route email, prove domain ownership and publish policies. This group builds DNS from the inside: what the records are and how a lookup walks the tree, why caching makes changes slow, how you run your own DNS, and the ways DNS fails in practice.

You will use a real tool throughout (`dig`) and a toy DNS server written in about 60 lines of Python, so you can see a zone, a record set and an `NXDOMAIN` without touching anybody's real domain.

[[fig:appnet_dnswalk]]

### DNS fundamentals: names, zones, records and the resolution walk

::: plain
Think of DNS as a giant phone book that no single company owns, split into thousands of small sections. Nobody knows every number, but everybody knows who to ask next. You ask a helpful librarian (the **recursive resolver**) for a number; the librarian asks the head office (the **root**), is pointed to the `.com` desk, then to the desk that keeps `example.com`, and finally gets the number. The librarian writes it down, so the next person who asks gets it instantly.
:::

**Names form a tree.** A domain name is read right to left: in `www.example.com.` the final dot is the **root**, `com` is a **top-level domain** (TLD), `example` is a domain registered under it and `www` is a host name inside that domain. Each dot is a boundary where control can be handed to someone else. Whoever runs `example.com` decides everything to the left of it.

**Zones and servers.** A **zone** is the part of the tree one organisation manages, stored as a **zone file** of **resource records** (RRs) on **authoritative name servers**. Authoritative means "I hold the truth for this zone", as opposed to a resolver that only remembers what it was told. A **recursive resolver** (your ISP's, your company's, or a public one such as 1.1.1.1 or 8.8.8.8) is the server that does the walking for you. The small client library in your operating system is the **stub resolver**: it knows only how to ask the recursive resolver one question.

**The records you must know.**

| Type | Holds | Example value |
|---|---|---|
| `A` | An IPv4 address | `172.66.147.243` |
| `AAAA` | An IPv6 address | `2606:4700:...` |
| `CNAME` | "This name is an alias for that name" | `www.lab.test. CNAME web.lab.test.` |
| `MX` | Mail servers for the domain, with a preference number (lower is tried first) | `10 mail.lab.test.` |
| `TXT` | Free text: SPF, DKIM keys, domain verification | `"v=spf1 -all"` |
| `NS` | The name servers for a zone (used for delegation) | `elliott.ns.cloudflare.com.` |
| `SOA` | "Start of authority": zone serial number, timers and the negative-caching TTL | see below |
| `PTR` | Reverse lookup from address to name | `dns.google.` |

Here is a real lookup. `dig` is the standard DNS query tool; `+noall +answer` trims its output to the answer section.

```bash
dig +noall +answer example.com A example.com NS example.com MX example.com SOA
```

```text
example.com.		184	IN	A	172.66.147.243
example.com.		184	IN	A	104.20.23.154
example.com.		41299	IN	NS	elliott.ns.cloudflare.com.
example.com.		41299	IN	NS	hera.ns.cloudflare.com.
example.com.		300	IN	MX	0 .
example.com.		1800	IN	SOA	elliott.ns.cloudflare.com. dns.cloudflare.com. 2424224917 10000 2400 604800 1800
```

Read a line left to right: name, **TTL** (time to live, in seconds: how long a cache may keep it), class (`IN` for Internet), type, data. The `MX 0 .` is the "null MX" of RFC 7505: this domain explicitly says it accepts no mail. The SOA line reads: primary server, responsible mailbox (the first dot stands for `@`), serial, refresh, retry, expire, and the last number (1800), which is the **negative-caching** time you will meet in the next topic. Your numbers will differ when you run it: TTLs count down and providers change addresses.

**A zone you can run yourself.** To see records without guessing, here is a toy authoritative server for a made-up zone `lab.test` (the `.test` TLD is reserved by RFC 6761 and never exists on the real internet). It builds DNS messages by hand with Python's `struct`; the full file is about 60 lines, and the three pieces that matter are the record table, the name-matching logic and the response header.

```python
# toydns.py (excerpt): the zone data. The server answers on 127.0.0.1:5300.
ZONE = "lab.test."
SOA = ("ns1.lab.test.", "admin.lab.test.", 2027010101, 3600, 600, 86400, 60)
RECORDS = {   # (name, type) -> (ttl, [values])
    ("www.lab.test.", "CNAME"): (300, ["web.lab.test."]),
    ("web.lab.test.", "A"):     (60,  ["10.0.0.11", "10.0.0.12", "10.0.0.13"]),
    ("lab.test.", "MX"):        (300, [(10, "mail.lab.test.")]),
    ("mail.lab.test.", "A"):    (300, ["10.0.0.25"]),
    ("lab.test.", "TXT"):       (300, ["v=spf1 ip4:10.0.0.25 -all"]),
}
# For a query: follow CNAMEs, return matching records with the "aa" (authoritative answer) flag,
# or reply NXDOMAIN / NODATA with the SOA record in the authority section.
```

Port 5353 is taken by mDNS on a Mac, which is why the server uses 5300. Start it in one terminal (`python3 toydns.py`) and query it from another:

```bash
dig @127.0.0.1 -p 5300 +noall +answer +comments www.lab.test A
dig @127.0.0.1 -p 5300 +noall +authority +comments nope.lab.test A
dig @127.0.0.1 -p 5300 +noall +authority +comments mail.lab.test TXT
```

```text
;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 8416
;; flags: qr aa; QUERY: 1, ANSWER: 4, AUTHORITY: 0, ADDITIONAL: 0
;; ANSWER SECTION:
www.lab.test.		300	IN	CNAME	web.lab.test.
web.lab.test.		60	IN	A	10.0.0.13
web.lab.test.		60	IN	A	10.0.0.11
web.lab.test.		60	IN	A	10.0.0.12

;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 34396
;; flags: qr aa; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 0
;; AUTHORITY SECTION:
lab.test.		60	IN	SOA	ns1.lab.test. admin.lab.test. 2027010101 3600 600 86400 60

;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 7199
;; flags: qr aa; QUERY: 1, ANSWER: 0, AUTHORITY: 1, ADDITIONAL: 0
;; AUTHORITY SECTION:
lab.test.		60	IN	SOA	ns1.lab.test. admin.lab.test. 2027010101 3600 600 86400 60
```

Three things to notice. The `aa` flag marks an authoritative answer. The CNAME came back together with the address records it points to. And there are two different "nothing" answers: **`NXDOMAIN`** means the name does not exist at all; **`NOERROR` with an empty answer** (often called NODATA) means the name exists but has no record of the type you asked for (`mail.lab.test` exists, but has no TXT). Confusing the two is a classic bug.

**The resolution walk** (the figure above). Suppose your laptop looks up `example.com` and the resolver's cache is empty:

1. The stub resolver sends one question, with the "recursion desired" flag, to the recursive resolver.
2. The resolver asks a **root server**: "who runs `.com`?" The root does not know the address, but replies with a **referral**: the NS records of the `.com` servers, plus their addresses as "glue".
3. The resolver asks a `.com` server the same question and gets a referral to the `example.com` name servers.
4. The resolver asks one of those. It is authoritative and returns the `A` record.
5. The resolver caches every step and answers your stub.

You can watch this with `dig +trace`, which does the walk itself instead of asking a resolver (output trimmed to the referrals; the 13 root servers and the 13 `.com` servers are shortened here):

```bash
dig +trace +nodnssec example.com A
```

```text
.			265890	IN	NS	a.root-servers.net.
 ... (12 more root servers)
;; Received 811 bytes from 2401:4900:50:9::7db#53(2401:4900:50:9::7db) in 5 ms

com.			172800	IN	NS	l.gtld-servers.net.
 ... (12 more .com servers)
;; Received 836 bytes from 192.112.36.4#53(g.root-servers.net) in 108 ms

example.com.		172800	IN	NS	hera.ns.cloudflare.com.
example.com.		172800	IN	NS	elliott.ns.cloudflare.com.
;; Received 359 bytes from 192.48.79.30#53(j.gtld-servers.net) in 124 ms

example.com.		300	IN	A	104.20.23.154
example.com.		300	IN	A	172.66.147.243
;; Received 72 bytes from 2a06:98c1:50::ac40:23e4#53(elliott.ns.cloudflare.com) in 6 ms
```

Each block is one hop: a referral comes from the server named in the "Received" line of the block above it.

**UDP, TCP and message size.** A DNS question is one small UDP datagram (a lookup for `example.com` is 29 bytes on the wire) and the answer usually fits in one datagram too. If a response is too big, the server sets the **truncated** flag and the client retries over TCP on port 53. DNS over TCP is also used for zone transfers. Modern DNS also exists inside TLS and HTTPS (DNS over TLS on port 853, DNS over HTTPS), which hide your questions from the local network; we cover the security angle in the later sections.

> **Pitfall:** A `CNAME` cannot sit at the same name as other records. At the **apex** of a zone (`example.com` itself) you already have `SOA` and `NS`, so a CNAME there is illegal. Cloud DNS providers work around it with non-standard "ALIAS" or "flattened CNAME" records that return `A` records on the fly.

> **Tip:** `dig +short name type` prints only the data, which is ideal in scripts. `dig -x 8.8.8.8` does a reverse lookup (it returned `dns.google.` here). `dig @1.1.1.1 example.com` asks a specific resolver instead of the system default.

::: deeper
**What `dig` does not use.** `dig` talks to DNS directly, but your programs call the operating system's resolver API (`getaddrinfo`), which also consults `/etc/hosts`, search domains, mDNS and per-interface resolver settings. On macOS, `scutil --dns` lists the resolvers in use (it showed my router and two IPv6 resolvers on `en0`, plus a separate `.local` resolver for mDNS). If `dig` works and your program fails, or the other way round, suspect that difference.

**A DNS message** is a 12-byte header (ID, flags, four counts) followed by question, answer, authority and additional sections. Names are stored as length-prefixed labels and can be **compressed** with pointers to earlier occurrences. The query for `example.com A` that I built by hand is `12 34 01 00 00 01 00 00 00 00 00 00 07 65 78 61 6d 70 6c 65 03 63 6f 6d 00 00 01 00 01`: ID `0x1234`, flags `0x0100` (recursion desired), one question, then `7 example 3 com 0`, type 1 (A), class 1 (IN).

**EDNS(0)** (RFC 6891) is an extension mechanism carried in a pseudo-record; you saw `EDNS: version: 0, udp: 4096` in the `dig` output. It lets clients advertise a UDP payload size larger than the original 512 bytes and is how DNSSEC flags travel. **DNSSEC** adds signatures (`RRSIG` records) so a validating resolver can prove an answer was not altered; a validated answer carries the `ad` (authentic data) flag. It protects integrity, not privacy.

**Glue records.** If `example.com` is served by `ns1.example.com`, the parent zone must also give that server's address, otherwise the lookup would loop. These extra addresses are glue, and you saw them in the additional section of the `.com` referral for the Cloudflare name servers.

**ANY queries.** Do not rely on `dig example.com ANY`: RFC 8482 lets servers answer with a minimal response, and many do.

> **Interview:** "What happens when you type a URL into the browser, as far as DNS is concerned?" The browser checks its own cache, then the OS resolver calls the stub resolver, which asks the configured recursive resolver. If that resolver has no cached answer, it walks from the root to the TLD servers to the domain's authoritative servers following NS referrals, caches each answer for its TTL and returns the address. Only then does the browser open a TCP or QUIC connection to that IP.

> **Interview:** "What is the difference between a recursive resolver and an authoritative server?" An authoritative server holds the zone data and answers only for the zones it serves, without looking anything up. A recursive resolver holds no zones; it does the lookups for clients, follows referrals and caches what it learns.
:::

::: check
?? What is the difference between `NXDOMAIN` and a `NOERROR` reply with no answer records?
`NXDOMAIN` means the queried name does not exist at all. `NOERROR` with an empty answer section (NODATA) means the name exists but has no record of the requested type.

?? Why can you not put a `CNAME` at the apex of a zone?
A `CNAME` must be the only record at its name, but the apex already holds `SOA` and `NS` records. Providers offer non-standard ALIAS or flattened-CNAME features that return address records instead.

?? In `dig +trace`, who provides the list of `.com` name servers, and who provides the address of `example.com`?
A root server answers with a referral to the `.com` servers. A `.com` server answers with a referral to the name servers of `example.com`, and one of those authoritative servers returns the actual `A` record.
:::

::: resources
- Video: [How DNS Works, Computerphile](https://www.youtube.com/watch?v=uOfonONtIuk) · Mike Pound on the lookup walk in eight minutes
- Video: [How DNS works! by Julia Evans](https://www.youtube.com/watch?v=kV1u701wxgg) · a short, practical explanation of what your computer actually does
- Article: [What is DNS? Cloudflare Learning Center](https://www.cloudflare.com/learning/dns/what-is-dns/) · the walk with diagrams and the server types
- Blog: [Julia Evans, Mess With DNS](https://messwithdns.net/) · a free sandbox where you can create records on a practice domain and watch queries arrive
- Spec: [RFC 1034, Domain names: concepts and facilities](https://www.rfc-editor.org/rfc/rfc1034) · the original model of zones, resolvers and referrals
- Spec: [RFC 9499, DNS Terminology](https://www.rfc-editor.org/rfc/rfc9499) · the current, precise definition of every term used above
- Book: *DNS and BIND* by Cricket Liu and Paul Albitz · the classic book on running DNS
:::

### Caching, TTLs, negative caching and why DNS changes take time

::: plain
Imagine a shop that changes its opening hours. The change is posted on the shop door straight away, but everyone who wrote the old hours in their diary keeps using them until their own diary entry "expires". DNS works the same way. Every resolver in the world keeps a copy of each answer for the number of seconds the record's **TTL** says, and nobody can force them to forget early.
:::

**Where answers are cached.** A lookup can be answered from many places before it ever reaches the authoritative server: the browser's own cache, the operating system's cache, your router, your company or ISP resolver, and sometimes a library or runtime inside your program (the JVM, for example, has its own DNS caching settings). Each keeps a record until its TTL runs out. The **TTL** is set by the zone owner, per record set, in the record itself.

**Watching a TTL count down.** The first query below reached the resolver while the answer was cached, so the TTL was already below the published 300 seconds. Three seconds later the same record showed a TTL three lower:

```bash
dig example.com A | grep -A2 'ANSWER SECTION'
sleep 3
dig +noall +answer example.com A
```

```text
;; ANSWER SECTION:
example.com.		176	IN	A	172.66.147.243
example.com.		176	IN	A	104.20.23.154
...
example.com.		173	IN	A	172.66.147.243
example.com.		173	IN	A	104.20.23.154
```

The resolver is counting the remaining lifetime down. When it reaches zero, the record is dropped and the next query triggers a fresh walk. A second, useful trick is `+norecurse`, which asks the resolver to answer **only from its cache**: `dig +noall +answer +norecurse example.com` returned the record with a TTL of 18 when run a moment later, proving it was cached, and would return nothing for a name the resolver had not seen.

**Why a change takes time.** If you change the `A` record of `api.example.com` from the old server to a new one, resolvers that cached the old answer keep sending users to the old server until their copy expires. The worst case is roughly the **old** TTL, counted from the moment each resolver last fetched it. Setting a shorter TTL after the change does nothing for copies that are already out there. That is why the standard **migration plan** is:

1. A few days before the move, lower the TTL (say to 60 or 300 seconds) and wait at least the *old* TTL so every cache has picked up the short value.
2. Make the change. Within a minute or five, nearly every client follows.
3. Check with `dig @` each authoritative server and a few public resolvers.
4. Keep the old server running until traffic drains; raise the TTL again.

Changing **name servers** (NS records at the registrar) is slower, because those records live in the parent zone with a typical TTL of one or two days (the `.com` referral above carried 172800 seconds, two days).

**Negative caching.** Resolvers also cache **failures**. RFC 2308 says a negative answer (`NXDOMAIN` or NODATA) is cached for the smaller of the SOA record's own TTL and its **minimum** field (the last number of the SOA). That is why the SOA appears in the authority section of a negative answer, as in the toy server output above (TTL 60). A real example from a root-managed name that cannot exist:

```bash
dig nosuchname-appnet.invalid | grep -E 'status|SOA'
```

```text
;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 40132
invalid.		10800	IN	SOA	localhost. nobody.invalid. 1 3600 1200 604800 10800
```

The trap: if you query a name **before** you create it (a health check, an eager deployment script, a developer who tried the URL early), resolvers remember "does not exist" for up to the negative TTL. You then create the record and still get `NXDOMAIN` for minutes or hours. A domain whose SOA minimum is 86400 can stay "missing" for a day.

> **Pitfall:** Do not test a brand-new hostname against public resolvers until the record exists. Check the authoritative server first (`dig @ns1.yourdns.example name`), which never serves stale negative answers.

> **Tip:** Use `dig @<authoritative-server> name` to see the truth and `dig @1.1.1.1 name` to see what a big resolver has cached. If they disagree, you are waiting for a TTL.

**What a recursive resolver does beyond plain caching.** It also caches the NS and glue records it met on the walk, so the next lookup for any `.com` name starts at a `.com` server, not at the root. That is why the root servers, with only 13 addresses, are not overwhelmed. Many resolvers **prefetch** popular records just before expiry. Some **enforce a minimum or maximum TTL** regardless of what the zone says (a zone with TTL 5 may be held for 30 seconds or more by some resolvers), so "TTL 0 means instant" is never a promise.

::: deeper
**Serve stale.** RFC 8767 lets a resolver keep answering from an expired cache entry when the authoritative servers are unreachable. This turns a short authoritative outage into something users barely notice, and it is one reason some sites stayed partly reachable during DNS provider outages. The cost is that for a while a deleted record may still be answered.

**Choosing a TTL.** Short TTLs (30 to 60 seconds) give quick failover and more query load and latency (one extra round trip per expiry). Long TTLs (hours or a day) cut load and survive provider trouble better, but slow every change. A common compromise: 300 seconds for records you may need to move, an hour or more for records that almost never change, and lower it ahead of planned changes. Cloud load-balancer records often carry 60 seconds on purpose because the addresses behind them rotate.

**Clients that ignore TTLs.** Some applications resolve a name once at start-up and keep the address for the life of the process, or cache it in a library. Java's behaviour depends on a security-manager setting and the `networkaddress.cache.ttl` property; many HTTP connection pools also keep connections open long after the DNS record changed. After a failover, clients with long-lived pooled connections keep talking to the old server until the connection drops. The practical rule: to move traffic, change DNS **and** drain the old endpoint.

**Clearing caches.** On macOS you can flush the system cache with `sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder` (I do not run `sudo` commands in this course, so this one is shown but not executed). Flushing your laptop does nothing about the resolver in your data centre or your users' ISPs.

**Cache poisoning.** An attacker who convinces a resolver to store a forged answer redirects everyone who uses that resolver. Defences are random source ports and query IDs, 0x20 case randomisation and DNSSEC validation. We come back to it in the defence sections.

**`ndots` and search domains.** Inside Kubernetes, a pod's resolver is configured with search domains and `ndots:5`, so a lookup for `example.com` may first try several suffixed names (each a wasted query and a cached negative). That is a well-known source of slow lookups. The Docker embedded resolver in the next topic uses `ndots:0`.

> **Interview:** "I changed a DNS record, but some users still hit the old server. Why, and what do you do?" Resolvers cache the old record for up to its TTL, and the TTL counts from each resolver's last fetch, so users see the change at different times. Confirm the authoritative servers already return the new value, wait out the old TTL, and next time lower the TTL a full old-TTL in advance. Also check for negative caching if the name did not exist before, and for clients or connection pools that hold addresses or connections longer than the TTL.

> **Interview:** "What is negative caching?" Caching the fact that a name or record type does not exist. RFC 2308 bases its lifetime on the SOA record: the smaller of the SOA TTL and its minimum field.
:::

::: check
?? A record has a TTL of 3600. You change it at 10:00. By when are you guaranteed that every well-behaved resolver serves the new value?
By 11:00 at the latest, counting from the last time each resolver fetched it, so the last resolver that fetched at 09:59:59 expires at 10:59:59. Resolvers that enforce a minimum TTL can take longer.

?? Why should you lower a TTL before a planned migration instead of during it?
Caches that already hold the old record keep it for the old TTL, whatever you set afterwards. Lowering it in advance, and waiting one old TTL, means every cache picks up the short value before you make the change.

?? A new hostname gives `NXDOMAIN` for an hour after you created the record. What is the likely cause?
Negative caching: some resolver was asked for the name before it existed and stored the `NXDOMAIN` for the SOA-derived negative TTL.
:::

::: resources
- Video: [DNS Records, Professor S](https://www.youtube.com/watch?v=cQ0anQfsSOw) · the record types and what each is for
- Article: [Cloudflare Learning Center: DNS records](https://www.cloudflare.com/learning/dns/dns-records/) · each type with examples
- Article: [Cloudflare Learning Center: what is time-to-live (TTL)?](https://www.cloudflare.com/en-gb/learning/cdn/glossary/time-to-live-ttl/) · the TTL concept and how caches use it
- Spec: [RFC 2308, Negative Caching of DNS Queries](https://www.rfc-editor.org/rfc/rfc2308) · the rule for how long a failure is remembered
- Spec: [RFC 8767, Serving Stale Data to Improve DNS Resiliency](https://www.rfc-editor.org/rfc/rfc8767) · what resolvers may do when authoritative servers fail
- Lab: [Mess With DNS](https://messwithdns.net/) · create records, set TTLs and watch real queries come in
- Docs: [dig manual page (BIND 9)](https://bind9.readthedocs.io/en/latest/manpages.html) · the documented options, including `+trace` and `+norecurse`
:::

### Running DNS: BIND, Unbound, CoreDNS and cloud DNS services

::: plain
Most of the time you use other people's DNS. But a company also runs its own: one service that answers questions about public names for its staff, and another that knows the private names of its servers. Picking software is like picking staff: one specialist who keeps the official records (an authoritative server), one who fetches and remembers answers for everyone else (a resolver), and sometimes one person who does both for a small office.
:::

**Two jobs, often separated.** The first thing to decide is which job you need:

- **Authoritative server**: publishes your zones to the world, or privately inside your network. It answers only for its zones.
- **Recursive resolver** (with cache): answers clients' questions for any name.

Running one daemon for both jobs on an internet-facing address is a classic mistake, because an open resolver can be abused in amplification attacks (a small spoofed query triggers a large answer sent to a victim). Keep them on separate servers, or at least separate views.

| Software | Main role | Notes |
|---|---|---|
| **BIND 9** (`named`) | Authoritative and recursive | The reference implementation and the most widely documented; zone files, views, DNSSEC, dynamic updates. Big and configurable |
| **Unbound** | Recursive, validating resolver | Small, fast, secure by default; pairs with NSD for authoritative serving |
| **NSD, Knot DNS, PowerDNS** | Authoritative | High-performance authoritative servers; PowerDNS keeps zones in a database |
| **dnsmasq** | Small forwarder, DHCP | Typical in routers and dev machines; caches and serves local names |
| **CoreDNS** | Plugin-based, cloud native | The default cluster DNS in Kubernetes; a chain of plugins configured in a `Corefile` |
| **Cloud DNS** (Route 53, Google Cloud DNS, Azure DNS, Cloudflare) | Managed authoritative (and private zones) | You supply records; the provider runs anycast servers worldwide |

None of BIND, Unbound, CoreDNS or dnsmasq is installed on my Mac, so I show their configuration from their documentation and do not print any output for them. What I ran instead is the toy server from the first topic, which already behaves like a minimal authoritative server for one zone.

**A zone file in BIND syntax.** This is the same data as the toy zone, in the format BIND and most authoritative servers read:

```text
$TTL 300
@       IN SOA ns1.lab.test. admin.lab.test. (
            2027010101 ; serial (bump it on every change)
            3600       ; refresh: how often secondaries check for changes
            600        ; retry
            86400      ; expire
            60 )       ; negative-caching TTL
        IN NS  ns1.lab.test.
        IN MX  10 mail.lab.test.
        IN TXT "v=spf1 ip4:10.0.0.25 -all"
ns1     IN A   10.0.0.2
mail    IN A   10.0.0.25
web  60 IN A   10.0.0.11
     60 IN A   10.0.0.12
www     IN CNAME web
```

Names without a trailing dot are relative to the zone, so `www` means `www.lab.test.`. Forgetting a trailing dot on a fully qualified name (`mail.other.test` becomes `mail.other.test.lab.test.`) is the most common zone-file bug. Production setups run at least two authoritative servers: a **primary** holds the master copy and **secondaries** copy it by **zone transfer** (AXFR, or the incremental IXFR) when the SOA serial increases, or when they receive a NOTIFY. Forgetting to bump the serial is the second most common bug: secondaries think nothing changed.

**A small recursive resolver.** Unbound's configuration for an office resolver is short. The keys below are documented in its `unbound.conf` manual:

```text
server:
    interface: 10.0.0.2
    access-control: 10.0.0.0/24 allow      # only our own network may ask
    access-control: 0.0.0.0/0 refuse       # never an open resolver
    prefetch: yes                          # refresh popular names before they expire
    hide-identity: yes
    hide-version: yes
```

**Split-horizon DNS.** The same name can deserve different answers depending on who asks: `db.example.com` should be a private address `10.0.3.5` for staff and not resolve at all for the internet. **Split-horizon** (also "split-brain") DNS provides this: BIND does it with **views** chosen by the client's source address; cloud providers do it with **private zones** attached to a virtual network (Route 53 private hosted zones, Google Cloud DNS private zones). Two rules keep it safe: never put private addresses in the public zone, and remember that the private view must still contain every public name internal clients need, or those names vanish for them.

**Service discovery.** Inside a cluster or container platform, DNS is also how services find each other. Docker's user-defined networks run an embedded resolver at `127.0.0.11`. With two containers created using the same network alias `web`, a lookup returns both addresses, and the order rotates between lookups. I ran exactly that (two containers from the local `kindest/node` image on a throwaway network):

```bash
docker network create appnet-net
docker run -d --rm --name appnet-web1 --network appnet-net --network-alias web ... sleep 120
docker run -d --rm --name appnet-web2 --network appnet-net --network-alias web ... sleep 120
docker run --rm --network appnet-net ... sh -c 'cat /etc/resolv.conf; getent ahostsv4 web | grep STREAM'
```

```text
nameserver 127.0.0.11
options ndots:0
...
172.22.0.3      STREAM web
172.22.0.2      STREAM 
```

Running the lookup three times, the first run listed `.3` first and the next two listed `.2` first: the order changes, which is simple **DNS round-robin** load balancing. A lookup of a name that does not exist printed `curl: (6) Could not resolve host`, while a resolved name with nothing listening printed `curl: (7) Failed to connect`. Learn those two exit codes: **6 is DNS, 7 is the connection**. Kubernetes does the same at larger scale: CoreDNS answers `my-service.my-namespace.svc.cluster.local` with the service's cluster IP.

> **Pitfall:** Never expose a recursive resolver to the whole internet. Restrict it to your own address ranges (`access-control` in Unbound, `allow-recursion` in BIND) or you may become a tool in a DDoS attack.

> **Tip:** For managed DNS, put the zone definition in code (Terraform or the provider's API) and review changes like any other deployment. A DNS change is a production change.

::: deeper
**CoreDNS** is built from plugins chained in a `Corefile`. Kubernetes' default is approximately: the `kubernetes` plugin answers cluster names, `forward . /etc/resolv.conf` sends everything else to the node's resolvers, `cache 30` caches answers, `loop` detects forwarding loops and `health` and `ready` expose probe endpoints. When "DNS is slow in the cluster", the `ndots:5` behaviour from the previous topic and the CoreDNS pods' capacity are the first suspects.

**Anycast.** Big resolvers and authoritative providers announce the same IP address from many locations with BGP, and each client's packets reach the nearest one. That is how 1.1.1.1 and 8.8.8.8 stay fast and how a DNS provider absorbs attacks. It also means "which server answered me" depends on where you are.

**DNSSEC operations.** Signing a zone adds key management: a zone-signing key and a key-signing key, a `DS` record in the parent zone, and regular key rollovers. Mistakes (an expired signature, a wrong `DS`) make validating resolvers return `SERVFAIL` for the whole domain, which is worse than no DNSSEC. Managed providers automate most of it.

**DNS forwarding vs recursion.** A forwarder (dnsmasq, a router, CoreDNS `forward`) does not walk the tree; it passes the question to an upstream resolver and caches the reply. Many "DNS servers" in offices are forwarders.

**Cloud limits to know.** Managed DNS services throttle API calls and queries per second per zone or VPC resolver, and private resolvers inside a cloud network have a per-network-interface query limit. If a chatty workload hits it you see sporadic `SERVFAIL`s or timeouts, not a clean error.

> **Interview:** "How would you design DNS for a company with a private network and a public website?" Use two authoritative setups: a public zone at a managed DNS provider with only internet-facing records, and a private zone (or a BIND view) for internal names, attached to the internal network. Run a recursive resolver limited to company address ranges that forwards private zones to the private servers, with at least two of every server, and manage both zones as code.

> **Interview:** "Why not run one server for both authoritative and recursive service?" Their risks and exposure differ. The authoritative server must be reachable by anyone, but must never do recursion; the resolver must be reachable only by your clients. Combining them invites open-resolver abuse and cache poisoning of your own zone data.
:::

::: check
?? What is split-horizon DNS and why is it used?
It returns different answers for the same name depending on who asks, typically private addresses for internal clients and public ones (or nothing) for the internet. It keeps internal topology private while letting staff use the same names.

?? Secondary name servers are not picking up your zone change. What do you check first?
The SOA serial number. Secondaries transfer the zone only when the primary's serial is higher than theirs, so forgetting to increase it after an edit means no transfer.

?? What do curl exit codes 6 and 7 tell you?
6 means the host name could not be resolved (a DNS problem); 7 means the name resolved but the connection failed (nothing listening, a firewall, wrong port).
:::

::: resources
- Video: [What is DNS? NetworkChuck](https://www.youtube.com/watch?v=NiQTs9DbtW4) · a lively tour of resolvers, records and running your own
- Video: [How a DNS Server works, PowerCert](https://www.youtube.com/watch?v=mpQZVYPuDGU) · zones, servers and caching with animations
- Docs: [BIND 9 Administrator Reference Manual](https://bind9.readthedocs.io/) · zone files, views and transfers from the source
- Docs: [Unbound documentation](https://unbound.docs.nlnetlabs.nl/en/latest/) · the manual for the validating resolver
- Docs: [CoreDNS manual](https://coredns.io/manual/toc/) · plugins and the `Corefile`
- Docs: [Kubernetes: DNS for Services and Pods](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/) · names, search domains and `ndots` in a cluster
- Docs: [Google Cloud DNS overview](https://cloud.google.com/dns/docs/overview) · public and private zones, forwarding and peering
:::

### DNS problems and tricks: round-robin, GeoDNS, failover and outages

::: plain
Because every connection starts with a name, DNS is the front door of your service, so teams also use it as a steering wheel: send users to the nearest data centre, move them away from a broken one, spread them over several servers. The risk is the same as the benefit. If the front door disappears, nobody can reach anything else, even when every server behind it is perfectly healthy.
:::

**Round-robin.** Publish several `A` records for one name and resolvers return all of them, rotating the order. Clients usually try the first address, so load spreads roughly evenly. My toy server does this, and two queries one after the other showed the rotation:

```text
web.lab.test.   60  IN  A   10.0.0.11      web.lab.test.   60  IN  A   10.0.0.12
web.lab.test.   60  IN  A   10.0.0.12      web.lab.test.   60  IN  A   10.0.0.13
web.lab.test.   60  IN  A   10.0.0.13      web.lab.test.   60  IN  A   10.0.0.11
```

(first query on the left, second on the right). It is free and needs no extra hardware, but it is crude: DNS has no idea whether a server is alive, caches make the split uneven (one big office resolver caches one order for all its users), and there is no connection draining. A dead server keeps getting a share of the traffic until you remove its record and the TTL expires. Good clients hedge: they try the next address when one fails (the "happy eyeballs" behaviour of browsers and `curl` does this across IPv6 and IPv4).

**Weighted, latency-based and GeoDNS.** Smart authoritative services vary the answer by who asks. **GeoDNS** returns the address of the nearest region using the resolver's location; **latency-based** routing (Route 53) picks the region with the lowest measured latency; **weighted** records send 5 percent of traffic to a canary. The authoritative server sees only the **resolver's** address, not the end user's. Some resolvers pass a truncated client subnet in an EDNS option (EDNS Client Subnet, RFC 7871) so the answer can be more accurate, at a cost to privacy, and many privacy-focused resolvers leave it out. A user on a distant public resolver may get sent to a faraway region.

**Health-checked failover.** Managed DNS can run health checks against your endpoints and stop returning an unhealthy address, or switch a primary record to a standby. The reaction time is **health-check interval plus failure threshold plus the TTL** caches hold. With 30-second checks, three failures and a 60-second TTL, a full switch takes around two and a half minutes at best, and longer for resolvers that stretch TTLs. If you need faster failover, put a load balancer or anycast address in front, and use DNS only for coarse, regional steering.

**CDNs and CNAME chains.** A site often points `www.example.com` with a CNAME at the CDN's name, which itself is a CNAME to a regional name, which finally holds the `A` records. Every link adds lookups, and a long chain adds latency when the cache is cold. A subtle point: each link has its own TTL, and the answer is valid only until the shortest has expired.

**Common faults, and how to spot them.**

| Symptom | Likely cause | Check |
|---|---|---|
| `NXDOMAIN` for a name that should exist | Typo, record missing, or negative cache | Ask the authoritative server directly |
| `SERVFAIL` | Authoritative servers unreachable, lame delegation, or DNSSEC validation failure | `dig +trace`, then `dig +cd` (disable validation) to separate DNSSEC from the rest |
| Works on one network, not another | Different resolver, split-horizon, a stale cache | `dig @resolver` for each |
| Intermittent failures | One of several name servers is broken, or UDP responses are dropped and TCP is blocked | Query every NS listed with `dig @ns1 ...` |
| Slow first request | Cold cache plus a long CNAME chain, or search-domain expansion | `curl -w '%{time_namelookup}'` |
| Mail rejected | Missing MX, SPF or PTR records | See the email topic |

A quick measurement with `curl` shows DNS cost next to the rest of the connection. Running it twice against `example.com` on my machine:

```bash
curl -s -o /dev/null -w 'dns=%{time_namelookup} connect=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer}\n' https://example.com
```

```text
dns=0.010299 connect=0.016225 tls=0.027244 ttfb=0.038518
dns=0.002623 connect=0.009953 tls=0.023091 ttfb=0.033855
```

The cold lookup took about 10 ms and the cached one about 3 ms. The times are cumulative from the start of the request, so the connection itself took about 6 ms after DNS.

**Outages that teach.** Three well-documented DNS-related incidents show the patterns:

- **Facebook, 4 October 2021.** Facebook's own post explains that its DNS servers were designed to withdraw their BGP route advertisements if they lost contact with the data centres. When a maintenance command took down the backbone, the servers did exactly that. They were healthy, but the rest of the internet no longer had a route to them, so every Facebook name failed to resolve, and the engineers' own tools depended on the same network. **Lesson:** DNS health checks can turn a partial failure into a total one, and your recovery tools must not depend on the thing that broke.
- **AWS us-east-1, 19 to 20 October 2025.** AWS's post-event summary describes a latent race condition in the automation that manages the DNS records of the regional DynamoDB endpoint. It left the endpoint with an empty DNS record, so clients could not find the service; dependent services failed in turn. **Lesson:** automation that edits DNS needs safeguards (never apply a plan that leaves a name with no records, and make a manual recovery path) and a dependency on one regional endpoint spreads failures widely. I read the details in AWS's published summary and secondary reports; see the resources.
- **Dyn, October 2016.** A large botnet of compromised devices flooded Dyn, a managed DNS provider, with traffic. Sites whose DNS was hosted only there became unreachable for many users, even though their own servers were fine. **Lesson:** use more than one DNS provider for critical zones and keep TTLs long enough that cached answers survive a short outage.

> **Pitfall:** Do not assume round-robin means redundancy. If three of your five servers are down and you have not removed their records, 60 percent of first attempts go to dead addresses.

> **Tip:** For anything important, list name servers at **two independent providers** (it works because the NS set is just a list), keep your registrar account protected with multi-factor authentication, and monitor that `dig NS yourdomain` from outside still returns what you expect.

::: deeper
**Lame delegation.** A parent zone delegates to a name server that is not actually authoritative for the zone (it answers `REFUSED` or with no `aa` flag). Resolvers waste time on it and may time out if it is chosen. `dig +trace` and per-server `dig @ns` checks find it.

**Amplification and the open resolver problem.** DNS over UDP lets an attacker spoof a victim's address in a tiny query and get a big reply sent to the victim. Rate limiting (response rate limiting, RRL) on authoritative servers, closing open resolvers and source-address validation at the network edge are the countermeasures. RFC 8482's minimal `ANY` responses cut one amplification vector.

**Subdomain takeover.** A CNAME that still points to a deleted cloud resource (a storage bucket, an app platform host) can be claimed by an attacker, who then serves content on your domain. Audit dangling CNAMEs when you decommission anything.

**Failover with anycast and low TTL.** Large providers combine both: the DNS answer is a stable anycast address, and the failover happens in BGP, which converges in seconds, not in the caches of a million resolvers.

**DNS in incident response.** Build a habit: when a service "is down", run `dig` for the name, then `dig @authoritative`, then `curl -v --resolve name:443:IP` to test the server while bypassing DNS entirely. Three commands separate DNS, the network and the application.

> **Interview:** "A site is reachable by IP but not by name for some users. Walk me through it." Check which resolver those users use; query it and the authoritative server for the name. Look for an expired or mistyped record, a lame or down name server, negative caching, DNSSEC validation failure (`SERVFAIL` that goes away with `dig +cd`), or a split-horizon view missing the record. Then test with `curl --resolve` to confirm the server itself is fine.

> **Interview:** "What are the downsides of DNS-based load balancing?" No health awareness, unequal distribution because of caching resolvers, slow reaction to failure because of TTLs, no connection draining, and GeoDNS sees only the resolver's location. Use it for coarse steering and put a real load balancer behind it.
:::

::: check
?? Why is DNS round-robin not real load balancing?
It has no health checks, the split is uneven because resolvers cache one answer for many users, and changes take a whole TTL to take effect. It spreads first connections; it does not balance load or drain connections.

?? How long does DNS failover take with a 30-second health check, 3 failed checks and a 60-second TTL?
About 90 seconds to detect the failure plus up to 60 seconds for caches to expire, so roughly 2.5 minutes at best, and longer for resolvers that extend TTLs.

?? What did the Facebook outage of October 2021 teach about DNS?
DNS servers that withdrew their own routes when the backbone failed made a partial failure total, and the recovery tooling depended on the failed network. Health logic and recovery paths must not share the failure they are meant to survive.
:::

::: resources
- Video: [Learning DNS, Julia Evans at RubyConf Mini](https://www.youtube.com/watch?v=HoG2T0aJvfY) · how to debug DNS problems with curiosity and `dig`
- Video: [How DNS finds a website in 3 questions](https://www.youtube.com/watch?v=f_YVRvv7jX0) · a short recap of the walk
- Blog: [Cloudflare: details of the Facebook outage on 4 October 2021](https://blog.cloudflare.com/october-2021-facebook-outage/) · the BGP and DNS view from outside
- Blog: [Meta Engineering: more details about the October 4 outage](https://engineering.fb.com/2021/10/05/networking-traffic/outage-details/) · the company's own account
- Article: [AWS: summary of the Amazon DynamoDB service disruption in Northern Virginia](https://aws.amazon.com/message/101925/) · the post-event summary of the October 2025 DNS automation failure
- Article: [Cloudflare Learning Center: DNS server types](https://www.cloudflare.com/learning/dns/dns-server-types/) · recursive, root, TLD and authoritative servers
- Spec: [RFC 7871, Client Subnet in DNS Queries](https://www.rfc-editor.org/rfc/rfc7871) · how GeoDNS can see more than the resolver
:::

## HTTP and the web

HTTP is the protocol your data work touches most: REST APIs, cloud storage, notebooks, dashboards, webhooks, model endpoints. This group starts with the plain-text core (HTTP/1.1) because you can read it with your eyes, moves to how HTTP/2 and HTTP/3 carry the same meaning more efficiently, then covers the behaviours that often surprise people (cookies and caching), how API styles map onto connections, and what proxies do on the way.

A small Python server (`app.py`, shown in parts below) listens on `127.0.0.1:8081` and serves as the target for most examples; a Node HTTP/2 server and a toy proxy join it later.

[[fig:appnet_h123]]

### HTTP/1.1: requests, methods, status codes, headers and connections

::: plain
HTTP is a polite written conversation. The client sends a letter that says what it wants ("GET me `/items`") plus a few notes on the envelope (headers). The server replies with a letter that starts with a number saying how it went (200 good, 404 not found, 500 my fault) and then the content. The server never speaks first and keeps no memory of earlier letters unless a note in the envelope reminds it. That is what "stateless" means.
:::

**A request is text.** HTTP/1.1 (RFC 9112 for the message syntax, RFC 9110 for the meaning of methods, status codes and headers) sends a **request line**, **headers**, a blank line and an optional **body**, each line ending in CRLF (carriage return, line feed). You can type one by hand with `nc` (netcat), which opens a TCP connection and pipes bytes. With the toy server running:

```bash
printf 'GET /items HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' | nc 127.0.0.1 8081
```

```text
HTTP/1.1 200 OK
Server: toyapp/1.0 Python/3.15.3
Date: Fri, 01 Jan 2027 17:31:05 GMT
Content-Type: application/json
ETag: "850df44eced0"
Cache-Control: max-age=60
Content-Length: 21

{"items": [1, 2, 3]}
```

The first line of the response is the **status line**: version, status code, reason phrase. Headers follow as `Name: value`, then a blank line, then the body whose length the client learns from `Content-Length` (or from chunked encoding, described in the deeper block). `Host` is mandatory in HTTP/1.1, because one IP address often serves many sites, and it is how the server knows which one you mean. I sent a request without `Host` to `example.com` over the same `nc` approach and received `HTTP/1.1 400 Bad Request` from Cloudflare; my toy server, being lenient, accepted it. Real servers enforce the rule.

**A request with a body.** `POST` sends data. The length must be exact, because that is how the server knows where the body ends:

```bash
printf 'POST /items HTTP/1.1\r\nHost: localhost\r\nContent-Length: 7\r\nConnection: close\r\n\r\nname=ab' | nc 127.0.0.1 8081
```

```text
HTTP/1.1 201 Created
...
Location: /items/4
Content-Length: 16

created name=ab
```

`curl -v` shows the same conversation with `>` for what it sends and `<` for what it receives (I trimmed the trailing lines):

```text
> GET /nothing HTTP/1.1
> Host: 127.0.0.1:8081
> User-Agent: curl/8.7.1
> Accept: */*
>
< HTTP/1.1 404 Not Found
< Content-Type: text/plain
< Content-Length: 10
```

**Methods.** A method says what to do with the resource. The properties matter more than the names:

| Method | Meaning | Safe (no side effects) | Idempotent (repeat = same result) |
|---|---|---|---|
| `GET` | Fetch | yes | yes |
| `HEAD` | Like GET, headers only | yes | yes |
| `POST` | Submit or create; processing defined by the server | no | no |
| `PUT` | Replace a resource | no | yes |
| `PATCH` | Partial update | no | not necessarily |
| `DELETE` | Remove | no | yes |
| `OPTIONS` | Ask what is allowed (also used for CORS preflight) | yes | yes |

Idempotency decides what a client or proxy may **retry automatically** after a timeout: retrying a `GET` or `PUT` is harmless, retrying a `POST` can create two orders unless the API uses an idempotency key.

**Status codes** come in five classes:

| Class | Meaning | Common codes |
|---|---|---|
| 1xx | Informational | `100 Continue`, `101 Switching Protocols` (WebSocket upgrade) |
| 2xx | Success | `200 OK`, `201 Created`, `204 No Content` |
| 3xx | Redirect or "use your cache" | `301` permanent, `302`/`307` temporary, `304 Not Modified`, `308` permanent (method kept) |
| 4xx | The client is at fault | `400`, `401` (not authenticated), `403` (not allowed), `404`, `409`, `429` (slow down) |
| 5xx | The server is at fault | `500`, `502 Bad Gateway`, `503 Unavailable`, `504 Gateway Timeout` |

A redirect in action: my server answers `/old` with `301` and `Location: /items`. `curl -L` follows it:

```bash
curl -s -w '%{http_code} %{num_redirects} %{url_effective}\n' -o /dev/null -L http://127.0.0.1:8081/old
```

```text
200 1 http://127.0.0.1:8081/items
```

**Headers** you will meet daily: `Host`; `User-Agent`; `Accept` and `Content-Type` (media types such as `application/json`); `Content-Length`; `Authorization` (credentials); `Location` (redirect target); `Set-Cookie` and `Cookie` (next topic); `Cache-Control` and `ETag` (next topic too).

**Connections: the thing that made HTTP/1.1 usable.** HTTP/1.0 opened a new TCP connection for every request, paying the three-way handshake (and TLS handshake) each time. HTTP/1.1 made connections **persistent** by default (keep-alive): the client sends request after request on the same connection unless someone says `Connection: close`. I confirmed it with `curl` fetching the same URL twice:

```bash
curl -sv -o /dev/null -o /dev/null http://127.0.0.1:8081/items http://127.0.0.1:8081/items 2>&1 | grep -E 'Connected|Re-using|left intact|^< HTTP'
```

```text
* Connected to 127.0.0.1 (127.0.0.1) port 8081
< HTTP/1.1 200 OK
* Connection #0 to host 127.0.0.1 left intact
* Re-using existing connection with host 127.0.0.1
< HTTP/1.1 200 OK
* Connection #0 to host 127.0.0.1 left intact
```

One `Connected`, then `Re-using`: a single TCP connection served both requests.

**The limit: head-of-line blocking.** On one connection HTTP/1.1 answers requests in order. A slow response holds up every request queued behind it. HTTP/1.1 allows **pipelining** (sending the next request before the previous answer arrives) but it is effectively unused because of broken intermediaries. Browsers instead open several connections to the same host, typically about six. That is the design problem HTTP/2 solves in the next topic.

> **Pitfall:** `401 Unauthorized` means "I do not know who you are" (despite the name) and `403 Forbidden` means "I know who you are and the answer is no". APIs that return `200` with an error in the body, or `404` for an authorisation failure, confuse clients and monitoring.

> **Tip:** `curl -v` for the conversation, `curl -I` for headers only (it sends `HEAD`), `curl -i` for headers plus body, `curl -w` with variables for timing. Also try `curl --http1.1` to force the version when comparing.

::: deeper
**How a body ends.** Three ways: a `Content-Length` header; `Transfer-Encoding: chunked`, where the body is sent in pieces each preceded by its size in hexadecimal and ending with a zero-length chunk (used when the server does not know the total length up front, for streaming); or by closing the connection. My Server-Sent Events example later sends chunked data. Disagreements between a proxy and a server about where a body ends are the root of **request smuggling** attacks, which is why both `Content-Length` and `Transfer-Encoding` in one request should be rejected.

**Conditional and range requests.** `Range: bytes=0-99` asks for part of a resource (`206 Partial Content`), which is how download resume and video seeking work. The next topic covers conditional requests.

**Expect: 100-continue.** A client sending a large body can first send only the headers with `Expect: 100-continue` and wait for the server's `100 Continue` before sending the body, avoiding a wasted upload if the server will reject it.

**Connection limits and timeouts.** Servers close idle persistent connections after a timeout (often 5 to 75 seconds), and a client that reuses a connection at the moment the server closes it sees a reset. Robust clients retry **idempotent** requests on a fresh connection. Load balancers have their own idle timeouts (commonly 60 seconds); keep the application's keep-alive longer than the load balancer's so the balancer, not your server, decides when to close.

**The `Host` header and virtual hosting.** Because the request names the site in `Host`, one server and IP can host thousands of domains. With HTTPS the server must pick a certificate before it sees `Host`, which is why TLS has the **SNI** extension carrying the name in the handshake.

**Methods in practice.** `PUT` means "this is the full new state of the resource" and `PATCH` means "apply these changes". The word `POST` is a catch-all, and most RPC-style APIs use it for everything.

**Status code habits.** `429 Too Many Requests` often carries a `Retry-After` header; `503` with `Retry-After` signals planned unavailability; `502` and `504` come from a proxy or gateway that could not get a good answer from the server behind it, which tells you where to look.

> **Interview:** "What is the difference between `PUT` and `POST`?" `PUT` targets a specific URL and replaces the resource with the body, so repeating it gives the same state (idempotent). `POST` sends data to a resource for the server to process, for example creating a new item with a server-chosen ID, and repeating it can create duplicates.

> **Interview:** "What is HTTP keep-alive and why does it matter?" It keeps the TCP (and TLS) connection open for several request and response pairs. That avoids repeating the TCP and TLS handshakes for each request, which saves round trips and CPU. HTTP/1.1 does it by default; `Connection: close` turns it off.

> **Interview:** "What is the difference between 401 and 403?" 401 means the request lacks valid authentication; 403 means the server understood who you are but refuses the action.
:::

::: check
?? Why is the `Host` header required in HTTP/1.1?
Many sites share one IP address and port, so the server uses `Host` to decide which site the request is for. Requests without it get `400 Bad Request` from compliant servers.

?? Which of `GET`, `POST`, `PUT` and `DELETE` are safe to retry automatically after a timeout, and why?
`GET`, `PUT` and `DELETE` are idempotent: repeating them leaves the server in the same state. `POST` is not, so a retry can duplicate the effect unless the API uses an idempotency key.

?? What is head-of-line blocking in HTTP/1.1?
Responses on one connection are returned in the order of requests, so a slow response blocks those behind it. Browsers work around it with several parallel connections.
:::

::: resources
- Video: [Network Protocols: ARP, FTP, SMTP, HTTP, SSL, TLS, HTTPS, DNS, DHCP, Practical Networking](https://www.youtube.com/watch?v=E5bSumTAHZE) · where HTTP sits among the protocols you will meet
- Video: [TCP connection walkthrough, Ben Eater](https://www.youtube.com/watch?v=F27PLin3TV0) · the connection under an HTTP request, byte by byte
- Docs: [MDN: HTTP overview](https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview) · the friendliest reference for messages, methods, headers and status codes
- Docs: [MDN: HTTP response status codes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status) · every code with its meaning and use
- Spec: [RFC 9110, HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110) · the authoritative definition of methods, status codes and headers
- Spec: [RFC 9112, HTTP/1.1](https://www.rfc-editor.org/rfc/rfc9112) · message syntax, chunked encoding and connection management
- Book: [High Performance Browser Networking, HTTP/1.x chapter](https://hpbn.co/http1x/) · keep-alive, pipelining and the limits of HTTP/1.1
:::

### HTTP/2 and HTTP/3: multiplexing, header compression and server push

::: plain
HTTP/1.1 is a shop with one checkout lane per customer: you queue, or you open more lanes. HTTP/2 keeps one lane but packs many customers' items into shared trays, so nobody waits behind a single slow order. HTTP/3 goes one step further: the lane itself is rebuilt so that a dropped tray only delays the customer it belonged to. The conversation, with its methods and status codes, stays the same; only the way it is packed for the road changes.
:::

**What stayed the same.** HTTP/2 (RFC 9113) and HTTP/3 (RFC 9114) keep the semantics of RFC 9110: same methods, status codes, headers and bodies. Your application code and your `curl` commands do not change. What changes is **framing** (how messages are split for the wire), **connection use** and **transport**.

**HTTP/2 features.**

- **Binary framing.** Messages become **frames** with a small fixed header (length, type, flags, stream identifier), not text. You can no longer type a request with `nc`; you need `curl`, `nghttp` or a browser's developer tools.
- **Multiplexing.** Many request and response pairs, each a **stream** with its own number, share **one** TCP connection, and their frames interleave. Browsers and clients open one connection per origin, not six. Client-initiated streams use odd numbers.
- **Header compression (HPACK, RFC 7541).** HTTP headers repeat constantly (`User-Agent`, `Accept`, cookies). HPACK keeps a table of recently sent headers at both ends and sends only an index for a repeat, so the second request's headers cost a few bytes. It was designed to avoid the compression side-channel attacks that hit TLS-level compression.
- **Stream prioritisation and flow control.** Clients can hint which streams matter more; each stream and the whole connection have a flow-control window so a fast sender cannot flood a slow receiver.
- **Server push.** The server could send resources it predicted the client would need before being asked. It is described in the deeper block, because it is now effectively gone.

**Seeing multiplexing.** A small Node server speaks cleartext HTTP/2 (called `h2c`, normally HTTP/2 runs only inside TLS, but cleartext is convenient locally). Its `/slow` path answers after one second, all others immediately. The server is just:

```javascript
// h2srv.js
const http2 = require('http2');
const s = http2.createServer();
s.on('stream', (stream, headers) => {
  const path = headers[':path'];
  setTimeout(() => {
    stream.respond({ ':status': 200, 'content-type': 'text/plain' });
    stream.end(`${path} answered on stream ${stream.id}\n`);
  }, path === '/slow' ? 1000 : 0);
});
s.listen(8082, '127.0.0.1');
```

Ask for four resources in parallel with curl over one HTTP/2 connection:

```bash
time (curl -s --parallel --http2-prior-knowledge http://127.0.0.1:8082/slow http://127.0.0.1:8082/a http://127.0.0.1:8082/b http://127.0.0.1:8082/slow)
```

```text
/a answered on stream 3
/b answered on stream 5
/slow answered on stream 1
/slow answered on stream 7
...  1.011 total
```

Streams 1, 3, 5 and 7 are four requests on one connection. The fast answers came back first even though `/slow` was requested first, which HTTP/1.1 on one connection could not do, and the two slow requests together took one second, not two.

**HTTP/2 over the real internet** is negotiated during the TLS handshake with **ALPN** (application-layer protocol negotiation): the client lists `h2` and `http/1.1`, the server picks. `openssl s_client` shows it:

```bash
echo | openssl s_client -connect example.com:443 -servername example.com -alpn h2,http/1.1 2>/dev/null | grep -E 'ALPN|Protocol'
curl -s -o /dev/null -w '%{http_version}\n' https://example.com          # 2
curl -s -o /dev/null -w '%{http_version}\n' --http1.1 https://example.com # 1.1
```

```text
Protocol: TLSv1.3
ALPN protocol: h2
```

Offering only `http/1.1` made the server answer `ALPN protocol: http/1.1`.

**The limit: TCP head-of-line blocking.** HTTP/2 removed blocking at the HTTP level, but all streams share one TCP connection, which delivers bytes strictly in order. If one packet is lost, TCP holds back everything behind it, for every stream, until it is retransmitted. On a lossy mobile link, HTTP/2 can be worse than six HTTP/1.1 connections.

**HTTP/3.** HTTP/3 keeps HTTP/2's ideas but runs over **QUIC** (RFC 9000), a transport built on UDP that you met in the transport section. QUIC carries streams natively, so loss on one stream does not stall the others; it integrates TLS 1.3, so a new connection needs fewer round trips (one for a new connection, zero with a resumed session, for data the client sends early); and connections are identified by IDs, not by the address-and-port pair, so they survive a phone moving from Wi-Fi to mobile data. Headers use **QPACK** (RFC 9204), a variant of HPACK that tolerates out-of-order arrival.

**How a browser finds HTTP/3.** A client cannot know in advance that a server supports UDP and QUIC, so it starts with HTTP/2 or 1.1 over TCP. The server advertises HTTP/3 in an `Alt-Svc` response header, and the client tries QUIC next time (a DNS `HTTPS` record can also advertise it). `example.com` sends it:

```bash
curl -sI https://example.com | grep -i -E '^(HTTP|alt-svc)'
```

```text
HTTP/2 200 
alt-svc: h3=":443"; ma=86400
```

`h3=":443"` means "HTTP/3 is available on UDP port 443", valid for `ma` (86400 seconds). The `curl` that ships with macOS was built without HTTP/3 (`curl --http3` said the installed libcurl doesn't support it), so I could not complete an HTTP/3 request from this Mac. Use a browser's network panel (the protocol column shows `h3`) or a curl build with HTTP/3 support.

| | HTTP/1.1 | HTTP/2 | HTTP/3 |
|---|---|---|---|
| Transport | TCP | TCP | QUIC over UDP |
| Format | Text | Binary frames | Binary frames |
| Requests per connection | One at a time | Many streams | Many streams |
| Header compression | None | HPACK | QPACK |
| Head-of-line blocking | HTTP and TCP | TCP only | None across streams |
| Encryption | Optional | Optional in the spec, TLS in browsers | Always (TLS 1.3 inside QUIC) |

> **Pitfall:** Do not "optimise for HTTP/1.1" on an HTTP/2 or 3 site. Domain sharding (spreading assets over many host names) and bundling everything into one huge file were workarounds for six connections; with multiplexing, extra hosts cost you extra DNS, TCP and TLS setup.

> **Tip:** Every place that terminates HTTP can negotiate differently. Browser to CDN may be HTTP/3, CDN to your origin HTTP/1.1. Check each hop with `curl -v` or the server's access log, which usually records the protocol version.

::: deeper
**Server push is gone in practice.** HTTP/2 let a server send a resource the client had not asked for. Chrome disabled it by default in Chrome 106 in 2022, and the Chrome team's reasons were low adoption (about 1.25 percent of HTTP/2 sites used it), unreliable benefits that often turned into regressions, and poor support in HTTP/3. Browsers now rely on `103 Early Hints` (the server tells the client to start fetching a stylesheet while it prepares the page) and `<link rel=preload>`. If a tutorial tells you to use server push, it is out of date.

**HTTP/2 internals.** The client connection begins with a fixed preface and a `SETTINGS` frame exchange. Pseudo-headers start with a colon: `:method`, `:scheme`, `:authority` (the new home of `Host`), `:path`, and `:status` in responses; my `curl -v` log showed them as `[:method: GET]`, `[:path: /x]`. Other frame types: `DATA`, `HEADERS`, `RST_STREAM` (cancel one stream without closing the connection), `PING`, `GOAWAY` (graceful shutdown) and `WINDOW_UPDATE`. Because a server can reset one stream or send `GOAWAY`, HTTP/2 clients must handle a stream failing while the connection lives.

**HTTP/2 attacks.** The multiplexing design created new denial-of-service shapes: the "Rapid Reset" attack in 2023 (CVE-2023-44487) opened and instantly cancelled huge numbers of streams. Servers and CDNs responded by limiting stream creation and reset rates. Keep servers and proxies patched, and set sensible `MAX_CONCURRENT_STREAMS`.

**Priorities.** HTTP/2's original dependency-tree prioritisation was complex and little used. RFC 9218 defines a simpler "extensible priorities" scheme (a `Priority` header with urgency and incremental flags) for HTTP/2 and HTTP/3.

**QUIC deployment issues.** Some corporate networks block or throttle UDP 443, so clients must fall back to TCP, and UDP processing can cost more CPU on servers than TCP with hardware offload. The fallback is why HTTP/3 is always discovered through HTTP/2 or 1.1 first.

**gRPC** runs on HTTP/2; the next topic covers it.

> **Interview:** "What problem does HTTP/2 solve, and what does HTTP/3 solve that HTTP/2 does not?" HTTP/2 multiplexes many streams over one TCP connection and compresses headers, removing HTTP-level head-of-line blocking and the need for many connections. But TCP still delivers bytes in order, so one lost packet stalls all streams. HTTP/3 runs over QUIC, where each stream recovers independently, and where the handshake combines transport and TLS, so connections are set up faster and survive network changes.

> **Interview:** "How does a client decide to use HTTP/3?" It connects over TCP first, and the server advertises HTTP/3 with an `Alt-Svc` header (or a DNS `HTTPS` record). The client then tries QUIC on UDP and falls back to TCP if UDP is blocked.
:::

::: check
?? How does a browser choose between HTTP/1.1 and HTTP/2 on an HTTPS connection?
By ALPN during the TLS handshake: the client offers `h2` and `http/1.1` and the server selects one.

?? Why can HTTP/2 be slower than HTTP/1.1 on a lossy network?
All streams share one TCP connection, and TCP delivers bytes in order, so a single lost packet stalls every stream until it is retransmitted. HTTP/1.1 with several connections loses only one of them.

?? Why is HTTP/2 server push no longer recommended?
It saw little use and often hurt performance because servers cannot know what the client has cached, and Chrome turned it off by default from version 106. `103 Early Hints` and preload hints replaced it.
:::

::: resources
- Video: [HTTP/3 and QUIC: Who, what, where, when and WHY? by Robin Marx](https://www.youtube.com/watch?v=4rYPXgCKamM) · a conference talk that makes the design choices clear
- Video: [HTTP/3 and QUIC: the details, Daniel Stenberg](https://www.youtube.com/watch?v=mDc2kHPtavE) · from the author of curl, with the practical view
- Video: [Horrible, Helpful, http3 Hack (QUIC protocol), Computerphile](https://www.youtube.com/watch?v=wV9FSyFB8tk) · an accessible account of how HTTP evolved
- Book: [High Performance Browser Networking: HTTP/2](https://hpbn.co/http2/) · the free chapter on binary framing, multiplexing and HPACK
- Article: [Chrome: removing HTTP/2 Server Push](https://developer.chrome.com/blog/removing-push) · the reasons and the replacements
- Article: [Cloudflare Learning Center: What is HTTP/3?](https://www.cloudflare.com/learning/performance/what-is-http3/) · QUIC, streams and connection migration
- Spec: [RFC 9113, HTTP/2](https://www.rfc-editor.org/rfc/rfc9113) · frames, streams and settings
:::

### Cookies, caching, conditional requests and content negotiation

::: plain
HTTP forgets you between requests, so sites hand you a small ticket (a **cookie**) to show next time. Caching is the other half of the story: if you already have a copy of a page, you should not download it again. The server therefore tells everyone, including browsers and CDNs, how long a copy stays fresh and how to check whether it changed, like a shop that puts "use by" dates on its goods and lets you ask "has this changed since I bought it?" without buying again.
:::

**Cookies.** A server sets a cookie with a `Set-Cookie` response header; the browser stores it and sends it back in a `Cookie` request header on later requests to the matching site. My toy server's `/login` does exactly this:

```bash
curl -s -c jar.txt -D - -o /dev/null http://127.0.0.1:8081/login
curl -s -b jar.txt http://127.0.0.1:8081/whoami
```

```text
HTTP/1.1 204 No Content
Set-Cookie: sid=abc123; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600
Set-Cookie: theme=dark; Path=/

theme=dark; sid=abc123
```

`-c` saves cookies to a file (the "jar"), `-b` sends them. The second command shows the server received both. The attributes after the value control behaviour:

| Attribute | Effect |
|---|---|
| `Secure` | Sent only over HTTPS |
| `HttpOnly` | Hidden from JavaScript (`document.cookie`), which limits theft through cross-site scripting |
| `SameSite=Lax` or `Strict` or `None` | Whether the cookie travels on cross-site requests; `None` requires `Secure`; it is the main defence against cross-site request forgery. Browsers now treat a missing attribute as `Lax` |
| `Domain` and `Path` | Which hosts and paths receive it |
| `Max-Age` or `Expires` | Lifetime; without either it is a **session cookie**, deleted when the browser session ends |

A session cookie typically holds only a random **session ID**; the data lives on the server. Treat that ID like a password: anyone who steals it is logged in as you. The session-security details belong to the later IAM and web-security sections.

**The caching model.** HTTP caching is defined in RFC 9111. A cache (the browser's, a shared one in a CDN or proxy) stores a response and may reuse it without asking the server while it is **fresh**. Freshness is controlled by `Cache-Control` on the response:

| Directive | Meaning |
|---|---|
| `max-age=N` | Fresh for N seconds from when it was generated |
| `s-maxage=N` | Like `max-age`, but for shared caches (CDNs) only |
| `no-cache` | May be stored, but must be **revalidated** with the server before every reuse |
| `no-store` | Do not store at all (sensitive data) |
| `private` | Only the user's own browser may store it, not shared caches |
| `public` | Any cache may store it, even when the request had credentials |
| `immutable` | Will never change during its freshness, so skip revalidation on reload |

**Conditional requests.** When a cached copy goes stale, the client need not download it again if it has not changed. The server gives each version an **validator**: an `ETag` (an opaque version tag, often a content hash) or a `Last-Modified` date. The client revalidates with `If-None-Match: <etag>` (or `If-Modified-Since`), and the server replies `304 Not Modified` with no body if the copy is still good. Against my toy server, `/items` returned `ETag: "850df44eced0"`. Sending that tag back:

```bash
curl -s -D - -o /dev/null http://127.0.0.1:8081/items -H 'If-None-Match: "850df44eced0"'
```

```text
HTTP/1.1 304 Not Modified
ETag: "850df44eced0"
Cache-Control: max-age=60
Content-Length: 0
```

A 304 costs a round trip but no body. Conditional requests also protect **writes**: `PUT` with `If-Match: <etag>` fails with `412 Precondition Failed` if someone else changed the resource first, a simple optimistic-locking scheme for REST APIs.

**Content negotiation.** The same URL can serve different representations, selected by request headers: `Accept` (media type), `Accept-Language`, and `Accept-Encoding` (compression). The server tells caches which request headers influenced the choice with a `Vary` header. I asked `example.com` for both encodings:

```bash
curl -sI -H 'Accept-Encoding: identity' https://example.com | grep -i -E '^(content-encoding|age|cf-cache)'
curl -sI -H 'Accept-Encoding: gzip'     https://example.com | grep -i -E '^(content-encoding|age|cf-cache)'
```

```text
age: 3879 cf-cache-status: HIT
age: 3879 cf-cache-status: HIT content-encoding: gzip
```

With `gzip` offered, the reply was compressed (`content-encoding: gzip`); with `identity` it was not. In both cases the CDN served the same cached object (`HIT`, `age` in seconds since the CDN stored it), so it keeps separate stored variants or compresses on the fly.

**CDNs.** A CDN (content delivery network) is a worldwide set of shared caches in front of your origin. A CDN reads your `Cache-Control` (especially `s-maxage`), decides by URL and selected `Vary` headers whether it has a copy, and serves it from a nearby location. Response headers such as `age` and a vendor header (Cloudflare's `cf-cache-status: HIT` above; other CDNs have similar ones) tell you whether it was a hit or a miss. You purge or version content to update it.

> **Pitfall:** Caching personalised content in a shared cache. A page with `Cache-Control: public, max-age=3600` that shows "Hello Asha" will show Asha's page to the next user. Use `private` or `no-store` for anything user-specific, and never cache responses to requests carrying an `Authorization` header unless the response explicitly allows it.

> **Tip:** For static assets, put a content hash in the file name (`app.3f9a1c.js`) and send `Cache-Control: public, max-age=31536000, immutable`. For HTML, send `no-cache` with an `ETag` so browsers revalidate each time. Releasing a new version changes the name, and the old file is simply never requested again.

::: deeper
**Heuristic freshness.** If a response has no `Cache-Control` or `Expires` but does have `Last-Modified`, caches may estimate a freshness lifetime (commonly about 10 percent of the time since the last change). This is why "I never said to cache it" pages sometimes do get cached. Always state your intent explicitly.

**`no-cache` versus `no-store`.** Often confused. `no-cache` means "you may keep it, but ask me before you use it" (revalidation); `no-store` means "do not keep it". For confidential data such as bank statements use `no-store`.

**Strong and weak validators.** `ETag: "abc"` is strong (byte-for-byte identical); `ETag: W/"abc"` is weak (semantically the same, for example after compression differences). Range requests need strong ones.

**`stale-while-revalidate` and `stale-if-error`.** RFC 5861 extensions let a cache serve a stale copy while it refreshes in the background, or when the origin is failing. Widely supported by CDNs, and a big resilience win for pages that can tolerate slightly old data.

**Cookies and caches.** A response with `Set-Cookie` is cacheable only if allowed explicitly; many CDNs refuse to cache responses that set cookies, so a stray tracking cookie can quietly turn off your CDN cache hit rate. Conversely, if the cache key ignores the `Cookie` header, a personalised page can leak. Decide the cache key deliberately.

**Third-party cookies.** Cross-site tracking relied on cookies set by an embedded third party. Browsers restrict these through `SameSite` defaults and tracking protection, and the details vary by browser and change often; check current browser documentation before depending on a behaviour.

**Cookie prefixes.** `__Host-` and `__Secure-` name prefixes make browsers enforce `Secure` (and for `__Host-`, `Path=/` with no `Domain`), which blocks a class of cookie-injection attacks.

**Data engineering angle.** Pre-signed URLs to cloud storage, paginated APIs and dashboards behind a CDN all interact with caching. A signed URL in the cache key makes every request unique, so caching does nothing; an aggressive `max-age` on an API that returns freshly ingested data makes dashboards show stale numbers.

> **Interview:** "Explain `ETag` and `If-None-Match`." The server labels each version of a resource with an opaque tag. The client stores the tag with its cached copy and later sends it in `If-None-Match`. If the resource has not changed the server answers `304 Not Modified` with no body, so the client reuses its copy; otherwise it sends the new version and a new tag.

> **Interview:** "What is the difference between `no-cache` and `no-store`?" `no-cache` allows storing but forces revalidation before reuse. `no-store` forbids storing the response anywhere.

> **Interview:** "Which cookie attributes protect a session cookie?" `Secure` (HTTPS only), `HttpOnly` (not readable by scripts) and `SameSite` (limits cross-site sending), plus a sensible lifetime and a random unguessable value, ideally with a `__Host-` prefix.
:::

::: check
?? What does a `304 Not Modified` response contain, and what triggers it?
It has status and headers (such as `ETag` and `Cache-Control`) but no body. It is the server's answer to a conditional request (`If-None-Match` or `If-Modified-Since`) when the client's cached copy is still current.

?? Why is `Cache-Control: public, max-age=3600` dangerous on a personalised page?
A shared cache may store the page and serve it to other users, leaking one user's content. Use `private` or `no-store`.

?? What does `Vary: Accept-Encoding` tell a cache?
That the response depends on the request's `Accept-Encoding` header, so the cache must store separate variants (for example gzip and uncompressed) and only reuse one for a request with a matching header.
:::

::: resources
- Video: [HTTP caching, Cache-Control, ETag and conditional requests explained](https://www.youtube.com/watch?v=Cy2ZJOBgk84) · a developer-focused tour of the directives above
- Video: [ETag explained: HTTP caching and 304 Not Modified](https://www.youtube.com/watch?v=pcOD3sw2hAQ) · a short video on validators
- Docs: [MDN: HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching) · freshness, validation and the directive list
- Docs: [MDN: Using HTTP cookies](https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies) · attributes, `SameSite` and security
- Article: [web.dev: prevent unnecessary network requests with the HTTP cache](https://web.dev/articles/http-cache) · practical caching strategies
- Spec: [RFC 9111, HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111) · the rules caches must follow
- Spec: [RFC 6265, HTTP State Management Mechanism (cookies)](https://www.rfc-editor.org/rfc/rfc6265) · the cookie specification
:::

### REST, gRPC, GraphQL and WebSockets from a network point of view

::: plain
All four are ways for programs to talk over the web, and they differ mostly in how they use the road. REST is like mailing a letter for each question. gRPC is a phone line with an agreed script, good for quick repeated calls between your own services. GraphQL is a single order window where you write exactly what you want on the form. WebSockets is a phone call that stays open so either side can speak at any time.
:::

**REST** (representational state transfer) is a style, not a protocol: resources have URLs (`/orders/42`), HTTP methods express actions, status codes express results, and bodies are usually JSON. From the network's point of view it is ordinary HTTP: short request and response pairs, each cacheable if it is a `GET`, each independent, which is why REST scales behind a load balancer and a CDN. You have already seen it with `curl`. Keep-alive, HTTP/2 and connection pools determine its performance; the cost is in chatty clients that make many small calls (an "N+1" pattern over the network).

**gRPC** is a framework for remote procedure calls. You describe services and messages in a **Protocol Buffers** (`.proto`) file, and generated code in each language sends binary messages over **HTTP/2**. Its network behaviour is distinctive:

- **Long-lived HTTP/2 connections**, with many calls multiplexed as streams on one connection.
- Four call types: unary (one request, one response), server streaming, client streaming and bidirectional streaming.
- Responses end with **HTTP trailers**, headers sent after the body, which carry the gRPC status (`grpc-status`). Proxies that cannot pass trailers break gRPC.
- Binary, compact messages and deadlines that propagate across calls.

The consequence for infrastructure: a classic **layer 4** load balancer balances *connections*, and gRPC puts all calls of a client on one connection, so all of its traffic lands on one backend. To spread the calls you need a **layer 7** proxy that understands HTTP/2 (Envoy, NGINX, cloud application load balancers) or client-side load balancing. The gRPC content type is `application/grpc`. I did not run gRPC tooling here, because `grpcurl` and a gRPC server are not installed; the HTTP/2 multiplexing shown in the previous topic is exactly the mechanism it uses.

**GraphQL** exposes one endpoint, usually `POST /graphql`, and the client sends a **query** listing precisely the fields it wants; the server returns a JSON object of that shape. Network consequences: every request is a `POST` to the same URL, so ordinary HTTP caching and URL-based rate limiting do not help; the response code is usually `200` even when parts of the query failed (errors appear in an `errors` array); and one request can trigger a large amount of server work. Production deployments add query depth and cost limits, and use persisted queries (send an ID, not the text) to recover cacheability.

**WebSockets** (RFC 6455) give a two-way, message-based channel over one long-lived TCP connection. A connection starts as an ordinary HTTP/1.1 request asking to **upgrade**; after the server agrees with `101 Switching Protocols`, the same TCP connection carries WebSocket frames, not HTTP. To see the handshake, I wrote a small server (`ws.py`) that completes it and sends two messages. The `Sec-WebSocket-Accept` value is the base64 of the SHA-1 hash of the client's `Sec-WebSocket-Key` plus a fixed GUID from the RFC, which proves the server understood the upgrade:

```bash
curl -s -m 2 -i http://127.0.0.1:8083/ -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='
```

```text
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
```

That key is the example from RFC 6455, and the accept value is the one the RFC gives for it. What follows on the wire is binary frames (my server's first frame starts `81 06 ...`, a final text frame of 6 bytes). Node 22 and later include a built-in `WebSocket` client, so a full exchange is:

```javascript
const ws = new WebSocket('ws://127.0.0.1:8083/');
ws.onopen = () => console.log('open');
ws.onmessage = e => console.log('message:', e.data);
ws.onclose = e => console.log('close', e.code);
```

```text
open
message: tick 1
message: tick 2
close 1000
```

Code 1000 is a normal close.

**Server-Sent Events (SSE)** are the simple cousin: one long HTTP response, `Content-Type: text/event-stream`, chunked, where the server pushes lines of text and the browser's `EventSource` reconnects automatically. It is one-way (server to client), plain HTTP, and works with ordinary proxies. My server's `/events` sent three events 0.4 seconds apart:

```bash
curl -sN http://127.0.0.1:8083/events
```

```text
id: 0
data: update 0

id: 1
data: update 1

id: 2
data: update 2
```

`-N` turns off curl's output buffering so you see events as they arrive.

| | REST | gRPC | GraphQL | WebSocket | SSE |
|---|---|---|---|---|---|
| Transport | HTTP/1.1, 2, 3 | HTTP/2 | HTTP (usually POST) | TCP after HTTP upgrade | HTTP response stream |
| Connection | Short or pooled | Long-lived, multiplexed | Like REST | Long-lived | Long-lived |
| Direction | Request and response | Unary and streaming | Request and response (plus subscriptions) | Two-way | Server to client |
| HTTP caching | Yes, for `GET` | No | Hard | No | No |
| Proxy friendliness | Excellent | Needs HTTP/2 and trailers | Excellent | Needs upgrade support and long timeouts | Needs no buffering |

> **Pitfall:** Idle timeouts. Load balancers and proxies close connections with no traffic after a minute or so. Long-lived WebSockets, SSE and gRPC streams need **heartbeats** (WebSocket ping frames, periodic SSE comments, gRPC keepalive) or raised timeouts, and clients must reconnect with backoff.

> **Tip:** When a streaming endpoint "works locally but stalls in production", suspect **buffering**: a proxy collecting the response before sending it on. Disable response buffering for those routes (for NGINX, `proxy_buffering off`, or the `X-Accel-Buffering: no` response header).

::: deeper
**WebSockets through proxies.** A reverse proxy must forward the `Upgrade` and `Connection` headers (they are hop-by-hop, so proxies strip them by default; the next topic explains why) and keep the connection open much longer than usual. WebSockets over HTTP/2 exist (RFC 8441) but many deployments still use the HTTP/1.1 upgrade.

**WebSocket security.** The browser sends an `Origin` header with the handshake. Servers must check it, because WebSockets are not bound by the same-origin policy, and a malicious page could otherwise open a connection using the visitor's cookies (cross-site WebSocket hijacking). Authenticate the connection explicitly, and use `wss://` (over TLS), never `ws://`, on the internet.

**gRPC-Web and browsers.** Browsers cannot read HTTP trailers or control HTTP/2 frames, so gRPC cannot be called directly from JavaScript; gRPC-Web is a variant that a proxy translates. gRPC also has a reflection service and health-check protocol that Kubernetes and load balancers can use, and many service meshes balance gRPC at layer 7 by default.

**GraphQL over HTTP.** Queries may use `GET` for caching with short queries; mutations use `POST`. Introspection (asking the server for its schema) should usually be disabled on public production endpoints, and authorisation must be enforced per field, not per endpoint.

**Choosing.** Public, cacheable, widely consumed APIs: REST. Internal service-to-service calls with strict contracts, streaming and strong typing: gRPC. Many client types with different data needs, often mobile: GraphQL. Live dashboards and collaborative apps: WebSockets or SSE. For a data engineer, the most common surfaces are REST (cloud APIs, Airflow, Spark job submission), gRPC (Spark Connect, many Google Cloud client libraries use it underneath, TensorFlow Serving) and SSE or WebSockets (notebook kernels and live UIs).

**HTTP/3 and streaming.** On QUIC, a stalled stream no longer blocks others, which helps multiplexed gRPC-like use and WebTransport, a newer API for bidirectional streams and datagrams. Support is still uneven; check current documentation before relying on it.

> **Interview:** "Why does a gRPC service behind a plain layer 4 load balancer get unbalanced traffic?" gRPC keeps one long-lived HTTP/2 connection per client and multiplexes all calls on it. A layer 4 balancer distributes connections, so each client sticks to a single backend. Use a layer 7 HTTP/2-aware proxy or client-side balancing to distribute individual calls.

> **Interview:** "WebSocket or Server-Sent Events?" If the data flows only from server to client (notifications, live metrics, progress) SSE is simpler: plain HTTP, automatic reconnection, and friendly to proxies. Choose WebSocket when the client also sends frequent messages or you need binary data.
:::

::: check
?? Why can gRPC not simply be placed behind an HTTP/1.1-only proxy?
gRPC needs HTTP/2 (multiplexed streams and trailers for its status). An HTTP/1.1-only proxy cannot carry it.

?? How does a WebSocket connection begin?
As an HTTP/1.1 request with `Upgrade: websocket` and `Connection: Upgrade` headers and a `Sec-WebSocket-Key`. The server replies `101 Switching Protocols` with `Sec-WebSocket-Accept`, and the same TCP connection then carries WebSocket frames.

?? Why do long-lived streaming endpoints often fail in production but work locally?
Proxies and load balancers buffer responses or close idle connections on timeouts. Disable buffering on the route and send heartbeats or raise idle timeouts.
:::

::: resources
- Video: [WebSockets in 100 Seconds and Beyond with Socket.io, Fireship](https://www.youtube.com/watch?v=1BfCnjr_Vjg) · a fast introduction with code
- Video: [What is gRPC? IBM Technology](https://www.youtube.com/watch?v=hVrwuMnCtok) · remote procedure calls and where gRPC fits
- Video: [GraphQL Explained in 100 Seconds, Fireship](https://www.youtube.com/watch?v=eIQh02xuVw4) · the model in two minutes
- Docs: [gRPC: core concepts, architecture and lifecycle](https://grpc.io/docs/what-is-grpc/core-concepts/) · call types, deadlines and status
- Docs: [MDN: WebSockets API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API) · handshake, events and security notes
- Docs: [MDN: Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events) · the `EventSource` API and the event-stream format
- Spec: [RFC 6455, The WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455) · handshake and framing
:::

### Web proxies, forward and reverse, and the headers they add

::: plain
A proxy is a go-between. A **forward proxy** is like a company assistant who makes calls for you: the outside world sees the assistant, not you. A **reverse proxy** is like a receptionist at a company: visitors talk to the desk, which decides which employee actually handles the request. Both leave small notes on the message (headers) saying who it came from and which desks it passed, and understanding those notes is how you find out who the real caller was.
:::

**Forward versus reverse.**

| | Forward proxy | Reverse proxy |
|---|---|---|
| Sits in front of | Clients | Servers |
| Configured by | The client (or network policy) | The server owner |
| Typical jobs | Outbound filtering, caching, authentication, hiding client addresses | TLS termination, load balancing, caching, compression, WAF, routing by path or host |
| Examples | Squid, corporate web gateways, a `HTTPS_PROXY` setting | NGINX, HAProxy, Envoy, cloud load balancers, CDNs |

CDNs, API gateways and Kubernetes ingress controllers are all reverse proxies. A **transparent** proxy intercepts traffic without the client being configured; it is common in corporate and mobile networks. For HTTPS, a forward proxy usually uses the `CONNECT` method: the client asks the proxy to open a raw TCP tunnel to `host:443` and then performs TLS end to end through it, so the proxy sees the destination but not the content (unless the organisation deliberately intercepts TLS with its own trusted certificate authority).

**What the server sees.** Behind a reverse proxy, the TCP connection comes from the proxy, so the application's "client address" is the proxy's. The proxy passes on the real one in a header. The de facto standard is `X-Forwarded-For` (XFF), a comma-separated list where each proxy appends the address of whoever connected to it. Its relatives are `X-Forwarded-Proto` (was the original request `http` or `https`?) and `X-Forwarded-Host` (the original `Host`). The standardised replacement is `Forwarded` (RFC 7239), less widely used. `Via` (RFC 9110) records the protocol version and name of each proxy the message crossed.

**A toy reverse proxy.** The Python proxy below listens on 8080, forwards to the app on 8081 and adds the headers. It fits on one screen and shows exactly what a real one does:

```python
HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
       "te", "trailer", "transfer-encoding", "upgrade"}

def do_GET(self):
    hdrs = {k: v for k, v in self.headers.items() if k.lower() not in HOP}   # drop hop-by-hop
    prior = self.headers.get("X-Forwarded-For")
    hdrs["X-Forwarded-For"] = (prior + ", " if prior else "") + self.client_address[0]
    hdrs["X-Forwarded-Proto"] = "http"
    hdrs["X-Forwarded-Host"] = self.headers.get("Host", "")
    hdrs["Via"] = "1.1 toyproxy"
    # ... open a connection to 127.0.0.1:8081, send the request, copy the response back
```

The app's `/headers` endpoint echoes what it received. I called it through the proxy, pretending to be a client that already claims an address:

```bash
curl -s http://127.0.0.1:8080/headers -H 'X-Forwarded-For: 203.0.113.9' -H 'Connection: keep-alive, X-Secret' -H 'X-Secret: hop'
```

```text
{
 "Host": "127.0.0.1:8080",
 "User-Agent": "curl/8.7.1",
 "Accept": "*/*",
 "X-Secret": "hop",
 "X-Forwarded-For": "203.0.113.9, 127.0.0.1",
 "X-Forwarded-Proto": "http",
 "X-Forwarded-Host": "127.0.0.1:8080",
 "Via": "1.1 toyproxy"
}
```

(Trimmed of the `Accept-Encoding` line.) Two lessons in one run. First, the proxy **appended** the connecting address (`127.0.0.1`) after the value the client sent. The leftmost entry, `203.0.113.9`, is the client's own claim and was never checked. Second, my toy proxy has a bug that real proxies must avoid: the client listed `X-Secret` in its `Connection` header, which by RFC 9110 marks it as hop-by-hop, so a compliant proxy must remove `X-Secret` too. My code only dropped a fixed list, so `X-Secret` leaked through. That bug is an actual class of vulnerability.

**Hop-by-hop headers.** Most headers are **end-to-end**: they describe the message and must reach the final recipient. **Hop-by-hop** headers describe one connection only and must be removed by each proxy: `Connection`, `Keep-Alive`, `Transfer-Encoding`, `TE`, `Trailer`, `Upgrade`, `Proxy-Authenticate` and `Proxy-Authorization`, plus anything named in the `Connection` header. This is why a WebSocket upgrade through NGINX needs `proxy_set_header Upgrade $http_upgrade` and `Connection "upgrade"` set explicitly: the proxy stripped them, and must re-add them for its own connection to the backend.

[[fig:appnet_proxy]]

**Whom to trust.** The figure shows a chain: client, CDN, load balancer, app. Every entity in front can write the header, including a malicious client. The safe method: the **first proxy you control** should overwrite or set `X-Forwarded-For` from the real TCP peer, and the application should count from the right: skip the entries written by *your* trusted proxies (you know how many there are) and take the next one as the client address. A framework setting such as "number of trusted proxies" or a list of trusted proxy networks does this. If an application takes the leftmost entry, any visitor can pick their own IP address, which defeats rate limiting, IP allow-lists and audit logs.

**Other things reverse proxies do.** TLS termination (decrypt at the proxy, talk plain or re-encrypted HTTP to the backend), path- and host-based routing, request and response buffering, compression, caching, rate limiting, authentication, header rewriting, retries and health checks. Each one is a place where a request can be altered, delayed or blocked, so when something is odd you check the proxy's configuration and its logs along with the application's.

> **Pitfall:** Trusting `X-Forwarded-For` from the internet. Anyone can send it. Use it only from proxies you operate, and strip or overwrite it at your edge.

> **Tip:** When debugging, add a request ID at the edge (many proxies generate `X-Request-ID`) and log it at every hop. It turns "some requests fail" into a traceable path.

::: deeper
**The PROXY protocol.** A layer 4 load balancer cannot add HTTP headers, because it does not parse HTTP. The PROXY protocol (defined by HAProxy) prepends one small header with the original client address to the TCP stream. Both ends must agree to use it; if only one does, the connection breaks with garbled requests.

**Timeouts across hops.** Each hop has connect, read and idle timeouts. The shortest one wins, and `502`, `504` and 499-style (a client closed) entries in the proxy log tell you which side gave up. Retries at several layers can multiply load during an incident (three layers retrying three times is 27 attempts).

**Buffering and streaming.** Reverse proxies often read the entire request body before sending it on, and the entire response before returning it, to protect slow backends from slow clients. That breaks streaming uploads, SSE and large downloads; configure per route.

**Forward proxy configuration for tools.** Many tools honour `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` environment variables (`curl`, `pip`, most language runtimes), but behaviour differs in details such as case and wildcard support. Data tools inside a corporate network commonly fail first on proxy settings or on a TLS-intercepting proxy's custom CA certificate that the tool does not trust.

**Request smuggling.** When a front-end proxy and a back-end server disagree on where one request ends and the next begins (because of `Content-Length` versus `Transfer-Encoding` ambiguity), an attacker can make the back end see a hidden request. The defences are strict parsing, rejecting ambiguous messages, and using HTTP/2 or HTTP/3 consistently between hops. The later web-security section covers attack and defence.

**Host header trust.** Applications that build absolute URLs (password-reset links, redirects) from the `Host` or `X-Forwarded-Host` header can be tricked into generating links to an attacker's site. Configure an allow-list of host names.

**Service meshes and sidecars.** In Kubernetes, a sidecar proxy (for example Envoy) is added beside each service to handle retries, mutual TLS and metrics, moving those concerns out of application code. They add their own `x-` headers and hops, visible in `Via` and tracing headers.

> **Interview:** "What is the difference between a forward and a reverse proxy?" A forward proxy acts for clients: it makes outbound requests on their behalf, for filtering, caching or anonymity. A reverse proxy acts for servers: it receives client requests and forwards them to backends, for load balancing, TLS termination, caching and protection.

> **Interview:** "How does your application learn the real client IP behind a load balancer, and what can go wrong?" The proxy passes the original address in `X-Forwarded-For` (or the PROXY protocol or the standard `Forwarded` header). The risk is spoofing: clients can send their own value. Only trust entries added by known proxies, take the client address by counting from the right past your trusted hops, and have your edge overwrite the header.
:::

::: check
?? Why does the application see the proxy's IP address, not the client's?
The TCP connection to the application comes from the proxy. The client's address exists only in headers the proxy adds (`X-Forwarded-For`, `Forwarded`) or in the PROXY protocol.

?? What is a hop-by-hop header, and which are the common ones?
A header that applies to a single connection and must be removed by each proxy, for example `Connection`, `Keep-Alive`, `Transfer-Encoding`, `TE`, `Trailer`, `Upgrade` and `Proxy-Authorization` (plus anything listed in `Connection`).

?? A request arrives with `X-Forwarded-For: 203.0.113.9, 10.0.1.5`. Through one trusted proxy at `10.0.1.5`, which address is the client, and why is the leftmost not safe?
The proxy's peer is the client it saw, which is the last entry it appended; counting from the right past trusted proxies gives the address a trusted hop observed. The leftmost entry can be set by the client, so it is not trustworthy unless every hop before it is trusted.
:::

::: resources
- Video: [Proxy vs Reverse Proxy (real-world examples), ByteByteGo](https://www.youtube.com/watch?v=4NB0NDtOwIQ) · the two models with diagrams
- Video: [Proxy vs Reverse Proxy vs Load Balancer, TechWorld with Nana](https://www.youtube.com/watch?v=xo5V9g9joFs) · how the terms overlap in practice
- Docs: [MDN: Proxy servers and tunneling](https://developer.mozilla.org/en-US/docs/Web/HTTP/Proxy_servers_and_tunneling) · forward, reverse, `CONNECT` and the headers
- Docs: [MDN: X-Forwarded-For](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Forwarded-For) · the header, and the security warning about trusting it
- Docs: [NGINX reverse proxy guide](https://docs.nginx.com/nginx/admin-guide/web-server/reverse-proxy/) · a practical configuration reference
- Spec: [RFC 7239, Forwarded HTTP Extension](https://www.rfc-editor.org/rfc/rfc7239) · the standard replacement for the `X-Forwarded-*` family
- Article: [Cloudflare Learning Center: What is a reverse proxy?](https://www.cloudflare.com/learning/cdn/glossary/reverse-proxy/) · the concept and how it relates to CDNs and load balancers
:::

## Other protocols

HTTP and DNS are not the only things on the wire. Email still carries most account notifications and a lot of attacks. SSH is how engineers reach servers and Git repositories. NTP keeps distributed clocks honest. And older file and messaging protocols still hold up many data platforms. Each topic here covers the protocol's shape, how to try it safely, and its security posture in a few sentences; the defence sections later build on these.

[[fig:appnet_mail]]

### Email: SMTP, IMAP, SPF, DKIM and DMARC

::: plain
Email is postal mail with a twist. The **envelope** (who it is really from and to, used by the postal workers) and the **letter** (the From line you see) are written separately, and nothing in the original design checks that they match. Anyone can write any return address on the letter. SPF, DKIM and DMARC are the later add-ons: a list of which post offices may send for a company, a tamper-proof seal on the letter, and a rule that says what to do when they do not agree.
:::

**The roles.** A **mail user agent** (MUA) is your mail program. A **mail submission agent** takes outgoing mail from authenticated users (port 587, or 465 with TLS from the start). A **mail transfer agent** (MTA) moves mail between servers by **SMTP** (simple mail transfer protocol, RFC 5321, port 25 between servers). A **mail delivery agent** puts it into a mailbox, and you read it with **IMAP** (RFC 9051, port 143 or 993 with TLS), which keeps mail on the server and synchronises it across devices, or the older POP3, which downloads it.

**The journey** (figure above): your client submits to your provider's server after logging in; that server looks up the **MX** records of the recipient's domain in DNS; it connects to the listed server with the lowest preference number that answers and delivers by SMTP; the receiving server applies its checks and stores the message. If delivery is temporarily impossible, the sender retries for days; if permanently, it sends a **bounce**. I looked up a real domain's MX records:

```bash
dig +noall +answer gmail.com MX
```

```text
gmail.com.		1001	IN	MX	30 alt3.gmail-smtp-in.l.google.com.
gmail.com.		1001	IN	MX	10 alt1.gmail-smtp-in.l.google.com.
gmail.com.		1001	IN	MX	20 alt2.gmail-smtp-in.l.google.com.
gmail.com.		1001	IN	MX	5 gmail-smtp-in.l.google.com.
gmail.com.		1001	IN	MX	40 alt4.gmail-smtp-in.l.google.com.
```

Lower preference is tried first, so mail for gmail.com goes to `gmail-smtp-in.l.google.com` (5) unless it is down. SMTP itself is a conversation of text commands and three-digit reply codes (2xx fine, 4xx try again later, 5xx failed for good). To see it without mailing anyone, here is a **toy SMTP receiver** (`smtp.py`, about 25 lines of `asyncio`) that listens on `127.0.0.1:2525` and prints what it accepts. Talking to it with `nc`:

```bash
printf 'EHLO laptop.lab.test\r\nMAIL FROM:<asha@lab.test>\r\nRCPT TO:<ben@lab.test>\r\nDATA\r\nFrom: Asha <asha@lab.test>\r\nTo: Ben <ben@lab.test>\r\nSubject: Hello\r\n\r\nHi Ben,\r\nlunch?\r\n.\r\nQUIT\r\n' | nc 127.0.0.1 2525
```

```text
220 mx.lab.test ESMTP toy
250-mx.lab.test
250-SIZE 1048576
250 8BITMIME
250 2.1.0 OK
250 2.1.0 OK
354 End data with <CR><LF>.<CR><LF>
250 2.0.0 queued as 42
221 2.0.0 bye
```

`EHLO` introduces the client and lists the server's extensions; `MAIL FROM` and `RCPT TO` set the **envelope**; `DATA` starts the message (headers, blank line, body), which ends with a line containing just a dot. The headers inside the message are separate from the envelope, and the next run proves it. Python's `smtplib` sends a message whose envelope sender is `bounce@other.test` but whose visible `From` says `CEO <ceo@lab.test>`:

```python
import smtplib
from email.message import EmailMessage
m = EmailMessage(); m["From"] = "CEO <ceo@lab.test>"; m["To"] = "ben@lab.test"
m["Subject"] = "Urgent"; m.set_content("Please pay.\n")
with smtplib.SMTP("127.0.0.1", 2525) as s:
    s.sendmail("bounce@other.test", ["ben@lab.test"], m.as_string())
```

```text
envelope: mail from:<bounce@other.test> size=171 rcpt to:<ben@lab.test>
--- message received ---
From: CEO <ceo@lab.test>
To: ben@lab.test
Subject: Urgent
...
```

Nothing in SMTP stopped the two from differing, or stopped me writing any name in `From`. That is the spoofing problem.

**SPF** (Sender Policy Framework, RFC 7208) lets a domain publish, in a `TXT` record, which servers may send mail with that domain in the **envelope** sender. The receiver compares the connecting IP with the list. `v=spf1 ip4:10.0.0.25 -all` means "only this address; everything else fails". The qualifier `-all` is a hard fail, `~all` a soft fail. Real records are often long chains of `include:` entries for each service that sends on the domain's behalf. Here are real records:

```bash
dig +short TXT gmail.com | grep spf
dig +short TXT _dmarc.github.com
dig +short TXT _dmarc.example.com
```

```text
"v=spf1 redirect=_spf.google.com"
"v=DMARC1; p=quarantine; sp=reject; pct=100; rua=mailto:dmarc@github.com; ruf=mailto:dmarc@github.com; fo=1"
"v=DMARC1;p=reject;sp=reject;adkim=s;aspf=s"
```

**DKIM** (DomainKeys Identified Mail, RFC 6376) signs the message. The sending server computes a hash of the body and selected headers, signs it with a private key, and adds a `DKIM-Signature` header naming the domain (`d=`) and a **selector** (`s=`). The receiver fetches the public key from DNS at `selector._domainkey.domain` and verifies. It proves the signed parts were not changed and that the signing domain authorised the message. The body hash (`bh=` in the signature) changes with any edit. I computed it for the toy message body, then with one character changed:

```bash
printf 'Hi Ben,\r\nlunch?\r\n' | openssl dgst -sha256 -binary | openssl base64
printf 'Hi Ben,\r\nlunch!\r\n' | openssl dgst -sha256 -binary | openssl base64
```

```text
TWDFSdmyn0UT4Zbdu/8EXEcm5r5b3q1/20+SSIl2Bok=
V/VhPVW+UFenGvihXBHH1lqZHnCab441WQMMhKoX/Ww=
```

This is only the body-hash step, not a complete DKIM signature (which also canonicalises the body and signs headers with RSA or Ed25519); it shows why a single changed character breaks verification.

**DMARC** (RFC 7489) ties them to what the reader sees. The domain in the visible `From` header must **align** with the domain that passed SPF or the domain that passed DKIM. The owner's policy, in a TXT record at `_dmarc.domain`, says what to do when neither aligns: `p=none` (monitor only), `p=quarantine` (treat as suspicious, usually spam folder) or `p=reject` (refuse). `rua=` asks for daily aggregate reports, which is how you discover who sends mail as your domain. In the records above, `example.com` publishes `p=reject` with strict alignment, and `github.com` publishes `p=quarantine`.

| Check | Protects | Looks at | Lives in |
|---|---|---|---|
| SPF | Which servers may send for a domain | Envelope sender and connecting IP | `TXT` at the domain |
| DKIM | The message was not altered, and who signed it | Signature over headers and body | `TXT` at `selector._domainkey.domain`, plus a header |
| DMARC | What the visible From address means, and what to do on failure | Alignment of From with SPF or DKIM domains | `TXT` at `_dmarc.domain` |

**Transport security.** SMTP started in plain text. **STARTTLS** upgrades a connection to TLS, but between servers it is opportunistic and can be stripped by an attacker who blocks the upgrade. MTA-STS and DANE let a domain say "only deliver to me over verified TLS".

> **Pitfall:** Rolling out DMARC `p=reject` without first reading the reports. Newsletters, ticketing systems and CRM tools that send "as" your domain will be rejected unless they are in your SPF or sign with DKIM. Start at `p=none`, fix each sender, then move to `quarantine` and `reject`.

> **Tip:** Use `dig +short TXT _dmarc.example.org`, `dig +short TXT example.org` and (if you know the selector, which appears as `s=` in the `DKIM-Signature` header of a real message) `dig +short TXT selector._domainkey.example.org` to audit any domain in seconds. Viewing a message's "original" source in your mail client shows the receiver's verdicts in the `Authentication-Results` header.

::: deeper
**Why SPF breaks on forwarding.** A forwarding server resends the message from its own IP, which is not in the original domain's SPF list, so SPF fails at the final recipient. DKIM survives forwarding if the signed parts are untouched, which is why DMARC passes when either aligned check passes. Mailing lists that modify the subject or add footers break DKIM too; ARC (RFC 8617) lets intermediaries vouch for the original result.

**SPF limits.** SPF allows at most ten DNS-lookup mechanisms (`include`, `a`, `mx` and so on); more than ten gives a `permerror` and a failed check. Teams add one vendor after another until it breaks. "Flattening" the record or removing unused includes fixes it.

**Envelope versus header.** SPF authenticates the envelope sender (`MAIL FROM`, the bounce address) and the `HELO` name, not the visible `From`. That is why SPF alone does not stop display-name spoofing, and why DMARC's alignment requirement exists.

**Email today.** Large mailbox providers now expect SPF, DKIM and DMARC from bulk senders, and reject or junk unauthenticated mail. Other signals matter too: reverse DNS (a `PTR` record matching the sending host), a clean IP reputation, TLS and low complaint rates.

**Protocol status.** SMTP is RFC 5321, message format is RFC 5322, IMAP4rev2 is RFC 9051 (it replaced RFC 3501). DMARC's specification (RFC 7489) is an informational document; an updated standards-track revision has been in progress at the IETF, so check the RFC Editor for the current status.

**Attacks to know by name.** Phishing and business-email-compromise depend on look-alike domains and display names that authentication does not cover; open relays (servers that forward mail for anyone) get blocklisted; and **backscatter** (bounces sent to forged senders) arises when a server accepts mail and only later rejects it. Good practice is to reject bad mail during the SMTP conversation, not after.

> **Interview:** "How do SPF, DKIM and DMARC work together?" SPF checks that the connecting server is allowed to send for the envelope domain; DKIM checks a cryptographic signature that proves the message was not modified and which domain signed it; DMARC requires that the domain in the visible `From` aligns with a domain that passed SPF or DKIM, and tells receivers whether to monitor, quarantine or reject failures, with reports back to the owner.

> **Interview:** "Why can an attacker send a message that appears to come from your CEO?" SMTP does not verify the `From` header, and SPF and DKIM by themselves authenticate other domains. Only DMARC enforcement (with `p=reject`) on the company's own domain stops exact-domain spoofing. Look-alike domains (`examp1e.com`) are outside DMARC, so user training and filtering still matter.
:::

::: check
?? What is the difference between the SMTP envelope and the message headers?
The envelope (`MAIL FROM`, `RCPT TO`) drives delivery and bounces; the headers (`From`, `To`, `Subject`) are part of the message content and are what the reader sees. They can differ, and SMTP does not check them against each other.

?? What does a DKIM signature protect, and where does the receiver find the key?
It protects the signed headers and the body against modification and shows which domain signed it. The public key is a `TXT` record at `selector._domainkey.domain`.

?? What does `p=quarantine` in a DMARC record mean?
When a message fails DMARC (no aligned SPF or DKIM pass), receivers should treat it as suspicious, usually delivering it to the spam folder, instead of rejecting it outright.
:::

::: resources
- Video: [CertMike Explains DMARC, DKIM and SPF](https://www.youtube.com/watch?v=Q8NUW3CZRvw) · the three checks and how they fit together
- Video: [How DKIM, SPF and DMARC work to prevent email spoofing](https://www.youtube.com/watch?v=c9fLp5uIxp8) · the spoofing problem and the fixes
- Article: [Cloudflare Learning Center: What are DMARC, DKIM and SPF?](https://www.cloudflare.com/learning/email-security/dmarc-dkim-spf/) · concise, with record examples
- Docs: [Google: email sender guidelines](https://support.google.com/a/answer/81126) · what a major mailbox provider requires from senders
- Spec: [RFC 5321, Simple Mail Transfer Protocol](https://www.rfc-editor.org/rfc/rfc5321) · the command set and reply codes
- Spec: [RFC 7208, Sender Policy Framework](https://www.rfc-editor.org/rfc/rfc7208) · the SPF mechanisms and the ten-lookup limit
- Spec: [RFC 6376, DomainKeys Identified Mail Signatures](https://www.rfc-editor.org/rfc/rfc6376) · signing and verification
:::

### SSH, SFTP and remote access protocols

::: plain
SSH is a private, tamper-proof phone line to another computer. The first time you call, your phone shows the other side's "voiceprint" (the **host key**) and asks you to confirm it is really them; you note it down, and next time it warns you if the voiceprint changes. You then prove who you are with something only you have (a **private key**), and everything you say is scrambled so outsiders hear nothing useful.
:::

**What SSH does.** SSH (Secure Shell, defined in RFCs 4251 to 4254) gives you an encrypted, authenticated channel over TCP port 22, and runs several things through it: an interactive shell, single commands, file copying (SFTP and `scp`), and **port forwarding** (tunnelling other TCP connections). It replaced `telnet`, `rsh` and plain FTP, which sent everything, including passwords, in clear text. OpenSSH is the implementation on macOS and Linux; `ssh -V` on my Mac printed `OpenSSH_10.3p1`.

**Connection in three steps.**

1. **Transport and key exchange.** The two sides agree on algorithms and run a key exchange (a Diffie-Hellman variant) to derive fresh session keys, so later traffic is encrypted and integrity-protected. The server proves its identity by signing with its **host key**.
2. **Server authentication (you check the server).** The client compares the host key with the one it saved in `~/.ssh/known_hosts`. On first contact you are asked to trust it ("trust on first use"); if it later changes, SSH refuses and warns about a possible man-in-the-middle attack.
3. **User authentication (the server checks you).** Most commonly with a **public key**: you hold the private key, the server has your public key in `~/.ssh/authorized_keys`, and you prove possession by signing a challenge. Passwords also work, but should be switched off on servers you manage.

**Keys in practice.** Generate a modern key pair. Ed25519 keys are short and fast and are the usual choice:

```bash
ssh-keygen -t ed25519 -C appnet-demo -f k      # empty passphrase only because this one is a throwaway
ssh-keygen -lf k.pub
```

```text
256 SHA256:XBVNgii+Um0PMpwiU22M158mQQ3AIfVWX/eU32xQ6fw appnet-demo (ED25519)
```

The private key file `k` was created with mode `-rw-------`, readable only by you: SSH refuses keys with looser permissions. The fingerprint is a hash of the public key, used to compare keys by eye. **Use a passphrase on real keys** so a stolen laptop does not hand over access.

**Checking a host key.** Instead of blindly typing "yes" at the first-connection prompt, compare the fingerprint with one published through a separate channel. `ssh-keyscan` fetches a server's public host key without logging in, and `ssh-keygen -lf` prints its fingerprint:

```bash
ssh-keyscan -t ed25519 github.com > kh.txt
ssh-keygen -lf kh.txt
```

```text
256 SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU github.com (ED25519)
```

This matches the ED25519 fingerprint that GitHub publishes in its documentation (I checked the page), so I would accept it. Doing this comparison once, before the first connection, is what makes "trust on first use" trustworthy. `ssh -G host` prints the configuration `ssh` would use without connecting; for github.com my defaults were `port 22`, `stricthostkeychecking ask` and `forwardagent no`.

**Useful features.**

- **Config file.** `~/.ssh/config` stores `Host`, `HostName`, `User`, `IdentityFile` and `ProxyJump` entries, so `ssh prod-db` replaces a long command line.
- **Jump hosts.** `ssh -J bastion.example.com internal-host` connects through a bastion (a hardened entry server) in one step.
- **Port forwarding.** `ssh -L 5432:db.internal:5432 bastion` makes your local port 5432 lead to the database through the bastion, a common way to reach a private database for a quick query. `-R` does the reverse, and `-D` creates a SOCKS proxy.
- **SFTP and scp.** SFTP is a file-transfer protocol that runs inside SSH (it is unrelated to FTP). `scp` and `rsync -e ssh` also use SSH.

**Agent forwarding and its risk.** An **SSH agent** holds your unlocked private keys in memory so you type the passphrase once. **Agent forwarding** (`ssh -A`, or `ForwardAgent yes`) lets a remote machine use your local agent to authenticate onward to a third machine, without copying the key. The danger: anyone with root on that remote machine (or the same user) can talk to the forwarded agent socket and use your keys for as long as you are connected, to log in anywhere your keys work. The safer pattern is `ProxyJump`, which never exposes the agent to the intermediate host, and restricting forwarding to hosts you fully trust. OpenSSH's default is no forwarding, as `ssh -G` showed.

> **Pitfall:** Ignoring the "REMOTE HOST IDENTIFICATION HAS CHANGED" warning by deleting the `known_hosts` entry. Sometimes the server was simply rebuilt; sometimes someone is intercepting. Verify the new fingerprint through a second channel before you accept it.

> **Tip:** Put servers behind a bastion or a VPN, turn off password login and root login in `sshd_config` (`PasswordAuthentication no`, `PermitRootLogin no`), use keys with passphrases, and prefer short-lived certificates or your cloud provider's identity-aware access (Google Cloud IAP, OS Login) over long-lived keys.

::: deeper
**Host keys and certificates.** Instead of every user trusting every host key, an organisation can run an **SSH certificate authority**: it signs host keys (so clients trust the CA once) and user keys with short lifetimes and named principals (so servers trust the CA once). It removes both "trust on first use" prompts and `authorized_keys` sprawl, at the cost of running the CA.

**Algorithm choices.** Modern OpenSSH prefers Ed25519 and ECDSA host keys and key-exchange methods with forward secrecy. The `HostKeyAlgorithms` default list printed by `ssh -G` shows the order and includes the certificate variants. Old DSA keys and SHA-1-based RSA signatures are disabled in current releases; RSA keys still work with `rsa-sha2-256` or `rsa-sha2-512`, and 3072 bits or more is a sensible size. Recent OpenSSH releases also include post-quantum hybrid key exchange; check the release notes of your version for the current default.

**What is encrypted.** After the handshake, everything is encrypted: the commands you type, the output, and file contents. A passive observer still sees the addresses, timing and packet sizes. Keystroke timing once leaked through interactive sessions, and newer OpenSSH versions obscure it.

**Other remote-access protocols.** **Telnet** (port 23) is the clear-text ancestor; avoid it. **RDP** (Windows Remote Desktop, TCP 3389) is a common target of attacks when exposed to the internet; put it behind a VPN or gateway and enable network-level authentication. **VNC** is screen sharing, often unencrypted by default. **Cloud equivalents** such as Google Cloud IAP TCP forwarding, AWS Systems Manager Session Manager and Azure Bastion give shell access over an authenticated HTTPS channel with audit logs and no open port 22.

**Brute-force noise.** Any server with SSH open to the internet receives a constant stream of login attempts. Keys-only authentication makes them harmless, and tools such as `fail2ban` or rate limits reduce log noise, but the real control is not to expose port 22 broadly at all.

**Tunnels as a security risk.** Port forwarding lets a user create paths around firewall policy. Restrict `AllowTcpForwarding` and `PermitOpen` on servers where that matters.

> **Interview:** "How does SSH authenticate the server and the user?" The server proves its identity by signing the key exchange with its host key, which the client checks against `known_hosts` (or an SSH CA). The user then authenticates, typically by proving possession of a private key whose public half is in `authorized_keys`, without the private key ever leaving the client.

> **Interview:** "What is the risk of SSH agent forwarding?" A forwarded agent socket on the remote host can be used by anyone with sufficient privilege there (root, or your own user) to sign logins with your keys while you are connected. Prefer `ProxyJump` for bastions, forward the agent only to trusted hosts, and use confirmation or short-lived certificates.
:::

::: check
?? What does the first-connection "are you sure you want to continue connecting" prompt protect against, and how do you answer it safely?
It asks you to confirm the server's host key, which protects against connecting to an impostor. Answer it by comparing the displayed fingerprint with one obtained from a separate trusted source, such as the provider's documentation.

?? Why is `ProxyJump` safer than agent forwarding for going through a bastion?
`ProxyJump` opens an end-to-end SSH connection through the bastion, so the bastion sees only encrypted traffic and never has access to your agent. Agent forwarding exposes your agent to the intermediate host.

?? What is the difference between SFTP and FTPS?
SFTP is a file-transfer protocol that runs inside an SSH connection (port 22). FTPS is the old FTP protocol wrapped in TLS. They are unrelated protocols.
:::

::: resources
- Video: [How Secure Shell Works (SSH), Computerphile](https://www.youtube.com/watch?v=ORcvSkgdA58) · key exchange and authentication explained
- Video: [How SSH Really Works, ByteByteGo](https://www.youtube.com/watch?v=rlMfRa7vfO8) · a short animated walk through the handshake
- Docs: [OpenSSH manual pages (ssh, ssh_config, sshd_config)](https://www.openssh.com/manual.html) · authoritative options, including `ProxyJump` and forwarding
- Docs: [GitHub: SSH key fingerprints](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints) · published host-key fingerprints to check against
- Blog: [Julia Evans: a toy remote login server](https://jvns.ca/blog/2022/07/28/toy-remote-login-server/) · builds a tiny ssh-like server to show what a remote shell is
- Spec: [RFC 4253, The SSH Transport Layer Protocol](https://www.rfc-editor.org/rfc/rfc4253) · the handshake and host authentication
- Lab: [OverTheWire: Bandit](https://overthewire.org/wargames/bandit/) · a free game that teaches SSH and Linux by playing it
:::

### NTP and why clocks matter

::: plain
Imagine a team of people who must meet "at noon" but each wears a watch that drifts by a few seconds a day. Left alone, the watches soon disagree by minutes. Every so often, each person calls a better watch and corrects their own, taking into account how long the call took. That is NTP. Computers need it because so many things (logs, certificates, tokens, databases) depend on agreeing roughly what time it is.
:::

**Why time matters to you.** Clocks in computers are crystal oscillators that drift, typically tens of parts per million, about a second every day or so if never corrected. Problems that come from clock disagreement:

- **TLS certificates and tokens** have "not before" and "not after" times. A machine whose clock is a day off rejects valid certificates, and expired-looking JWTs or OAuth tokens fail authentication. Time-based one-time passwords (TOTP) fail with a few minutes of skew.
- **Kerberos** (and therefore Active Directory) rejects tickets if clocks differ by more than about five minutes by default.
- **Logs and traces** from different machines cannot be ordered, which wrecks incident investigation.
- **Distributed systems.** Databases that use time to order writes, leases for leader election, cache expiry and "last write wins" conflict resolution all depend on bounded clock error. Kafka and data-pipeline event-time logic are affected: events carry timestamps from many producers.
- **Scheduled jobs** (cron, Airflow) run at the wrong moment, or twice, if a clock jumps backwards.

**How NTP works.** The Network Time Protocol (version 4 is RFC 5905, UDP port 123) is organised in **strata**. Stratum 0 devices are reference clocks such as GPS receivers and atomic clocks; a **stratum 1** server is attached directly to one; a stratum 2 server synchronises with stratum 1 servers, and so on, up to stratum 15 (16 means unsynchronised). Stratum is a distance from the source, not a quality score. A client estimates its offset from a server using **four timestamps** in one exchange:

- T1: client sends the request (client clock)
- T2: server receives it (server clock)
- T3: server sends the reply (server clock)
- T4: client receives it (client clock)

The **round-trip delay** is `(T4 - T1) - (T3 - T2)` and the **offset** of the client's clock from the server's is estimated as `((T2 - T1) + (T3 - T4)) / 2`. The estimate assumes the outbound and return paths take the same time, which is why NTP's accuracy is limited by **asymmetric** delay. The client talks to several servers, discards outliers and **slews** its clock (speeds it up or slows it down slightly) instead of jumping, because jumps confuse software.

**Doing it by hand.** A 20-line Python program builds the 48-byte NTP request, sends one datagram and computes the offset and delay from the four timestamps. It queries a public NTP service, which is what these services are for, with a single packet (`ntpq.py` is mine; the name does not refer to the `ntpq` tool, which is not installed):

```python
pkt = b"\x23" + 47 * b"\0"                 # LI=0, version 4, mode 3 (client)
t1 = time.time(); s.sendto(pkt, (host, 123)); data, addr = s.recvfrom(512); t4 = time.time()
# parse the reply: stratum, and T2 (receive) and T3 (transmit) timestamps, which count
# seconds since 1900, so subtract 2208988800 to get the Unix epoch
offset = ((t2 - t1) + (t3 - t4)) / 2
delay  = (t4 - t1) - (t3 - t2)
```

```text
server 17.253.18.99 stratum 2 refid 17.253.68.125
offset +0.6 ms, round trip 29.0 ms
server 162.159.200.1 stratum 3 refid 10.118.8.83
offset -1.9 ms, round trip 7.9 ms
server 172.235.18.237 stratum 2 refid 14.139.60.107
offset +3.7 ms, round trip 20.4 ms
```

(`time.apple.com`, `time.cloudflare.com` and `pool.ntp.org`, in that order.) My Mac's clock was within a few milliseconds of each server. The `refid` of a stratum 2 or higher server is the address of its own upstream source. macOS offers a built-in client too: `sntp time.apple.com` printed `+0.003485 +/- 0.087451 time.apple.com` for offset and uncertainty in seconds (the tool can also set the clock, which needs `sudo`, so I only queried).

**On Linux.** The Docker VM on this machine is Ubuntu 24.04, and `timedatectl` reported `System clock synchronized: yes` and `NTP service: active`. `timedatectl timesync-status` showed the server (`ntp.ubuntu.com`), stratum 2, a polling interval of 8 minutes 32 seconds (it lengthens as the clock proves stable) and an offset of about -64 ms with a delay of about 312 ms. Ubuntu uses `systemd-timesyncd`, a simple SNTP client. Server fleets usually run **chrony**, which handles intermittent networks and VM clocks well, or the reference `ntpd`. Neither `chronyc` nor `ntpq` was present on the Docker VM and I made no changes there.

> **Pitfall:** Virtual machines and containers. A container uses its host's kernel clock, so it does not run NTP itself; fix the host. A VM that is paused or migrated can wake up with a clock that is minutes wrong until its client steps it.

> **Tip:** In the cloud, use the provider's time service rather than the public internet: AWS offers the Amazon Time Sync Service at `169.254.169.123`, and Google Cloud VMs use `metadata.google.internal`. Check your provider's current documentation for the address and settings.

::: deeper
**Accuracy.** Over the internet, NTP typically achieves a few to a few tens of milliseconds; in a data centre with good local servers, sub-millisecond. The **Precision Time Protocol** (PTP, IEEE 1588) uses hardware timestamping in network cards and switches for microsecond or better accuracy, used in finance and telecoms. Google's Spanner uses GPS and atomic clocks and exposes an uncertainty interval (TrueTime) so the database can wait out the error and order transactions globally.

**Leap seconds and smearing.** UTC occasionally inserts a leap second, which breaks software that assumes every minute has 60 seconds. Some providers (Google's public NTP service is a well-known example) **smear** the extra second over many hours so clocks never see 23:59:60. Mixing smearing and non-smearing servers in one fleet produces disagreement of up to half a second, so do not mix them.

**Wall clock versus monotonic clock.** Programs measuring durations should use a **monotonic** clock (Python `time.monotonic()`, Java `System.nanoTime()`), which never jumps backwards, not the wall clock, which NTP adjusts and which can step. Use wall-clock time only for timestamps to compare across machines.

**NTP security.** NTP over UDP has been abused for **amplification** DDoS attacks through the old `monlist` command (disabled in current servers), and unauthenticated NTP can be spoofed to shift a victim's clock, breaking certificate validation. **Network Time Security** (NTS, RFC 8915) adds authentication using TLS to set up keys; chrony and several public servers support it. Restrict which hosts can query or change your time servers, and point fleets at internal servers that sync upstream.

**Choosing sources.** Use at least three or four independent servers so outliers can be detected; two servers that disagree leave the client unable to tell which is wrong. Large organisations run their own stratum 1 (with a GPS receiver) or use cloud time services.

**Clock skew in data engineering.** Event-time processing (Spark Structured Streaming watermarks, Kafka timestamps, Flink) assumes producers' clocks are roughly right. A producer with a clock a day ahead can push a watermark forward and make the pipeline drop correct events as "late". Monitor producer clock offset, prefer ingestion timestamps assigned by a trusted server where it matters, and alert on events timestamped in the future.

> **Interview:** "Why do distributed systems care about NTP?" Without synchronised clocks, logs cannot be correlated, time-limited credentials (TLS certificates, Kerberos tickets, tokens) are rejected, and any protocol that orders events or grants leases by time can make wrong decisions. NTP keeps clocks within milliseconds, and systems that need stronger guarantees use hardware-assisted time or avoid depending on wall-clock ordering at all.

> **Interview:** "What is NTP stratum?" The number of hops from a reference clock. Stratum 0 is the reference clock itself, stratum 1 servers are directly attached to one, and each further level synchronises from the level above. Lower is closer to the source, not automatically better, because network path and stability matter as well.
:::

::: check
?? A client sends a request at its local time 10:00:00.000 (T1). The server receives it at 10:00:00.120 (T2) and replies at 10:00:00.121 (T3). The client receives the reply at 10:00:00.040 (T4). What are the offset and delay?
Offset is ((T2 - T1) + (T3 - T4)) / 2 = (0.120 + 0.081) / 2 = 0.1005 s: the client is about 100 ms behind the server. Delay is (T4 - T1) - (T3 - T2) = 0.040 - 0.001 = 0.039 s.

?? Why should a program use a monotonic clock to measure elapsed time?
The wall clock can be stepped or slewed by NTP, even backwards, so differences may be wrong or negative. A monotonic clock only moves forward at a steady rate.

?? Name two things that break when a server's clock is wrong by an hour.
TLS certificate and token validation (certificates and tokens look not yet valid or already expired), and log correlation or Kerberos authentication (tickets rejected beyond roughly five minutes of skew).
:::

::: resources
- Video: [Network Time Protocol (NTP), Computerphile](https://www.youtube.com/watch?v=BAo5C2qbLq8) · how clocks are synchronised and why it is harder than it sounds
- Video: [How Computers Synchronize Their Clocks: NTP and PTP, Gary Explains](https://www.youtube.com/watch?v=WX5E8x3pYqg) · NTP next to the higher-precision PTP
- Article: [Cloudflare Learning Center: What is NTP?](https://www.cloudflare.com/learning/ddos/ntp-amplification-ddos-attack/) · NTP and how it gets abused in amplification attacks
- Docs: [chrony documentation](https://chrony-project.org/documentation.html) · the modern time daemon, its configuration and comparison with ntpd
- Docs: [pool.ntp.org](https://www.ntppool.org/en/use.html) · how to use the volunteer NTP pool correctly
- Spec: [RFC 5905, Network Time Protocol Version 4](https://www.rfc-editor.org/rfc/rfc5905) · the protocol, including the four timestamps
- Spec: [RFC 8915, Network Time Security for NTP](https://www.rfc-editor.org/rfc/rfc8915) · authenticated time
:::

### File transfer and messaging protocols: FTP, SMB, NFS, MQTT and AMQP

::: plain
These are the specialised delivery services of the network. FTP, SMB and NFS are ways to treat someone else's disk as if it were yours: upload a file, or mount a shared folder. MQTT and AMQP are post offices for messages between programs: a sender drops a message at a counter, and the post office delivers it to whoever signed up for it. Each is good at its own job and has its own security baggage.
:::

**FTP** (file transfer protocol, RFC 959) is from 1971. It uses **two connections**: a control connection on port 21 carrying text commands (`USER`, `PASS`, `LIST`, `RETR`, `STOR`) and a separate **data connection** for each transfer. In **active mode** the server connects back to the client, which firewalls and NAT block. In **passive mode** the client connects to a port the server announces, which is the usual setup but forces servers to open a range of ports. Usernames and passwords travel in clear text. **FTPS** wraps FTP in TLS; **SFTP** (previous topic) is a different protocol over SSH and is the better choice today. Where you still meet FTP: legacy partner feeds and old data drops, often with files landing in a directory that an ingestion job reads. If you inherit one, put it behind SFTP or a managed transfer service, and restrict it by source address. curl speaks FTP too (`curl ftp://host/file`), but I did not run a server here.

**SMB** (server message block, also called CIFS in its old form) is the Windows file and printer sharing protocol, on TCP port 445 (the `microsoft-ds` entry in `/etc/services`). macOS mounts SMB shares and Linux uses Samba. Modern SMB 3 supports encryption and signing. Its security history is bad when exposed: the 2017 WannaCry ransomware worm spread through an SMB version 1 vulnerability. The rules: disable SMB 1, never expose port 445 to the internet, require SMB signing or encryption, and watch for NTLM relay attacks. Cloud equivalents include Azure Files (SMB) and Filestore.

**NFS** (network file system) is the Unix counterpart: a server exports a directory and clients mount it. NFSv3 needed several helper services on changing ports (RPC portmapper on port 111, `mountd`, `lockd`) and trusts the client's claim of user IDs, so security is mainly by network address: only export to specific hosts on a private network. **NFSv4** uses a single port, 2049, and supports Kerberos authentication and encryption. In data platforms NFS appears as shared home directories, Kubernetes persistent volumes and, in the cloud, managed services such as Google Filestore and Amazon EFS that present an NFS mount.

**MQTT** (message queuing telemetry transport) is a lightweight **publish and subscribe** protocol for small devices and bad networks, created for sensors and now used widely in IoT. Clients connect to a **broker**, **publish** messages to **topics** such as `plant/line1/temp`, and **subscribe** to topics (wildcards `+` and `#` are allowed). It runs over TCP, on port 1883, or 8883 with TLS. Its three **QoS** levels are 0 (at most once), 1 (at least once, with acknowledgement) and 2 (exactly once, four-step handshake). The packets are tiny. I built the bytes of a CONNECT and a QoS 0 PUBLISH by hand in Python to show the size (the packets were built, not sent):

```text
CONNECT 22 bytes: 10 14 00 04 4d 51 54 54 04 02 00 3c 00 08 73 65 6e 73 6f 72 2d 37
PUBLISH 24 bytes: 30 16 00 10 70 6c 61 6e 74 2f 6c 69 6e 65 31 2f 74 65 6d 70 32 31 2e 35
```

The first byte is the packet type and flags (`0x10` CONNECT, `0x30` PUBLISH QoS 0), the second the remaining length, then length-prefixed strings: `00 04 MQTT`, the client ID `sensor-7`, and for PUBLISH the topic `plant/line1/temp` (16 bytes) followed by the payload `21.5`. That is a two-byte fixed header for a 24-byte message, which is why it suits battery devices. Brokers to know: Eclipse Mosquitto, EMQX, HiveMQ, and cloud services such as AWS IoT Core. The current protocol version is MQTT 5.0, an OASIS standard. Security notes: default brokers allow anonymous access, so require authentication, use TLS, and restrict each client's topics with access control lists.

**AMQP** (advanced message queuing protocol) is a richer broker protocol for business messaging. The version most people use is **AMQP 0-9-1** (RabbitMQ's native protocol, port 5672; 5671 with TLS), with **exchanges** that route messages to **queues** by rules (direct, topic, fanout), **bindings**, acknowledgements, persistence and dead-letter queues. **AMQP 1.0** is a different, ISO-standardised protocol used by Azure Service Bus and ActiveMQ. Compared with MQTT, AMQP gives more routing and delivery control for server-side systems; MQTT wins for tiny clients. Kafka, which you know, has its own binary protocol (not AMQP) built around a replicated log that consumers read at their own pace, rather than a queue that deletes messages once acknowledged.

| Protocol | Default port | Used for | Encryption | Main risk |
|---|---|---|---|---|
| FTP | 21 (+ data ports) | Legacy file drops | None (FTPS adds TLS) | Clear-text credentials, firewall trouble |
| SFTP | 22 | File transfer over SSH | Yes | Key and account management |
| SMB | 445 | Windows file shares | Optional (SMB 3) | Exposure, SMB 1, relay attacks |
| NFS | 2049 (v4) | Unix shared storage | Kerberos (v4), otherwise none | Address-based trust |
| MQTT | 1883 / 8883 | IoT telemetry | TLS on 8883 | Anonymous brokers, open topics |
| AMQP 0-9-1 | 5672 / 5671 | Enterprise queues (RabbitMQ) | TLS on 5671 | Default credentials, exposed management UI |

> **Pitfall:** Exposing a broker, file share or database port to the internet "temporarily". Scanners find open ports within minutes, and default credentials on RabbitMQ (`guest`, limited to localhost in current versions), MQTT brokers and shares are tried constantly. Put these services on private networks and reach them through a VPN, bastion or private endpoint.

> **Tip:** Check a port's conventional service with `grep -w 5672 /etc/services` (on my Mac it lists `amqp`, `domain`, `microsoft-ds`, `ssh` and the others above). It is a hint, not proof: anything can run on any port.

::: deeper
**FTP's two connections and NAT.** Because the data connection's address is sent inside the control connection's text (`PORT` and `PASV` commands), NAT devices had to rewrite it (an "application-layer gateway"), which is why FTP is the textbook example of a protocol that fights firewalls. FTPS in implicit mode on port 990 and explicit mode with `AUTH TLS` both exist, and TLS on the control channel hides the addresses that firewall helpers need, causing more breakage.

**SMB and NTLM.** SMB authentication often falls back to NTLM, which can be relayed: an attacker tricks a machine into authenticating to them and forwards the exchange to a real server. Modern guidance is to prefer Kerberos, require SMB signing and restrict NTLM. The later security sections return to this.

**NFS semantics.** NFS clients cache attributes and data, so two clients may briefly see different states; locking is a separate mechanism. Running databases on NFS is possible on some products but needs care about durability and locking. Object storage (Cloud Storage, S3) is a better fit for most data-platform shared storage, with no mount semantics at all.

**MQTT features.** Retained messages (the broker keeps the last value for a topic for late subscribers), last-will messages (published if a client disconnects unexpectedly), persistent sessions and, in MQTT 5, shared subscriptions (a group of consumers splits a topic's messages). MQTT over WebSockets lets browsers subscribe.

**AMQP compared with Kafka and MQTT.** AMQP: queue semantics, broker routes and tracks acknowledgements; good for task distribution. Kafka: durable ordered log, high throughput, replay by offset, consumers track position. MQTT: thin device protocol, often bridged into Kafka or AMQP for back-end processing. Many IoT pipelines go device to MQTT broker to Kafka connector to the data platform.

**Other file-movement options for data work.** Cloud storage transfer services, `gsutil` and `gcloud storage`, `rsync` over SSH, and managed SFTP endpoints (AWS Transfer Family, or SFTP servers backed by object storage) cover most cases without running FTP yourself.

> **Interview:** "Why is FTP hard to use through firewalls?" It uses a control connection on port 21 plus separate data connections. In active mode the server connects back to the client, which NAT and firewalls block; in passive mode the server must open a range of high ports and the addresses are carried inside the control stream. Use SFTP, which needs one port.

> **Interview:** "MQTT or AMQP?" MQTT for many small, often unreliable-network devices needing a light publish and subscribe protocol. AMQP (for example via RabbitMQ) for server-side systems that need flexible routing, acknowledgements and queue semantics. For high-volume streaming with replay, Kafka.
:::

::: check
?? Why is SFTP preferred over FTP?
SFTP runs inside an SSH connection: one port, encrypted, with strong authentication. FTP sends credentials and data in clear text and needs separate data connections that complicate firewalls.

?? What are MQTT's three QoS levels?
0: at most once (no acknowledgement), 1: at least once (acknowledged, may duplicate), 2: exactly once (a four-step handshake, highest overhead).

?? What is the main security rule for SMB and NFS?
Never expose them to the internet; keep them on private networks, use current versions (no SMB 1; NFSv4 with Kerberos where possible), and require signing or encryption and restrict who can mount what.
:::

::: resources
- Video: [What Is MQTT and How It Works, Rui Santos](https://www.youtube.com/watch?v=EIxdz-2rhLs) · publish, subscribe and a broker in practice
- Video: [What Is MQTT and How It Works, RealPars](https://www.youtube.com/watch?v=EZAhu31jSUg) · topics, QoS and brokers with diagrams
- Docs: [MQTT Version 5.0 specification (OASIS)](https://docs.oasis-open.org/mqtt/mqtt/v5.0/mqtt-v5.0.html) · the standard, including the packet formats shown above
- Docs: [RabbitMQ: AMQP 0-9-1 model explained](https://www.rabbitmq.com/tutorials/amqp-concepts) · exchanges, queues and bindings
- Article: [Microsoft Learn: SMB security enhancements](https://learn.microsoft.com/en-us/windows-server/storage/file-server/smb-security) · SMB 3 encryption, signing and disabling SMB 1
- Spec: [RFC 959, File Transfer Protocol](https://www.rfc-editor.org/rfc/rfc959) · the control and data connections
- Spec: [RFC 7530, NFS version 4 protocol](https://www.rfc-editor.org/rfc/rfc7530) · the single-port, Kerberos-capable design
:::

## Wrap-up

### Cheat sheet

| Task | Command or rule |
|---|---|
| Look up a record | `dig +short name A` (or `AAAA`, `MX`, `TXT`, `NS`) |
| See the whole resolution walk | `dig +trace +nodnssec name` |
| See if a resolver cached it | `dig +norecurse name` (and watch the TTL count down) |
| Tell DNS failure from a connection failure | `curl` exit code 6 is DNS, 7 is connect |
| Change a DNS record safely | Lower the TTL one old TTL before the change, change, verify at the authoritative server |
| Name does not exist or has no such type | `NXDOMAIN` versus `NOERROR` with an empty answer; SOA minimum sets negative cache time |
| Read raw HTTP | `printf 'GET / HTTP/1.1\r\nHost: h\r\nConnection: close\r\n\r\n' \| nc host 80` |
| See a full request and response | `curl -v URL` (`>` sent, `<` received) |
| Headers only | `curl -I URL` (sends `HEAD`) |
| Test a server bypassing DNS | `curl --resolve name:443:IP https://name/` |
| Check the HTTP version | `curl -s -o /dev/null -w '%{http_version}\n' URL`; look for `alt-svc: h3=` |
| Cache static assets for a year | `Cache-Control: public, max-age=31536000, immutable` on hashed file names |
| Harden a session cookie | `Secure; HttpOnly; SameSite=Lax` (or `Strict`), random ID, `__Host-` prefix |
| Real client IP behind proxies | Count `X-Forwarded-For` from the right past your trusted proxies |
| Audit a mail domain | `dig +short TXT domain`, `dig +short TXT _dmarc.domain`, `dig MX domain` |
| New SSH key | `ssh-keygen -t ed25519 -C label`, with a passphrase |
| Check a host key | `ssh-keyscan -t ed25519 host > f; ssh-keygen -lf f`, compare with a trusted source |
| Go through a bastion | `ssh -J bastion target` (not agent forwarding) |
| Measure clock offset | `sntp server` on macOS; `chronyc tracking` or `timedatectl timesync-status` on Linux |

### Practice

::: try
**1. Diagnose from dig output.** A colleague says "the new API hostname does not work". You run `dig api.shop.example A` against your company resolver and see `status: NXDOMAIN` with an SOA in the authority section whose last number is 3600. The record was added to the zone 5 minutes ago. Explain what probably happened, how to confirm it in two commands, and what to do.
:::

?? Answer to 1
Almost certainly negative caching: somebody or something queried the name before the record existed, and the resolver cached the `NXDOMAIN` for up to the smaller of the SOA TTL and the SOA minimum field (here at most 3600 seconds). Confirm by asking the authoritative server directly, `dig @ns1.shop.example api.shop.example A`, which should return the record with the `aa` flag, and by checking a second resolver, `dig @1.1.1.1 api.shop.example A`. The fix is to wait out the negative TTL, or flush the cache on a resolver you control (for Unbound, `unbound-control flush api.shop.example`); in future create the record before anything queries it, and keep the SOA minimum low (300 to 3600) for zones that change often.

::: try
**2. Hand-made HTTP client.** Without `curl`, write a Python program that connects to `127.0.0.1:8081` (run `app.py` from this section or any HTTP server you have), sends a `GET /items` request with a `Host` header and `Connection: close`, and prints the status line, the `ETag` header and the body. Then extend it to send the ETag back in `If-None-Match` and print the new status line.
:::

?? A solution to 2

```python
import socket

def request(path, extra=""):
    s = socket.create_connection(("127.0.0.1", 8081))
    s.sendall(f"GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n{extra}\r\n".encode())
    data = b""
    while chunk := s.recv(4096):
        data += chunk
    s.close()
    head, _, body = data.partition(b"\r\n\r\n")
    lines = head.decode().split("\r\n")
    headers = {k.lower(): v for k, v in (l.split(": ", 1) for l in lines[1:])}
    return lines[0], headers, body

status, headers, body = request("/items")
print(status); print("etag:", headers["etag"]); print(body.decode().strip())
status2, _, body2 = request("/items", f"If-None-Match: {headers['etag']}\r\n")
print(status2, "body bytes:", len(body2))
# Output:
# HTTP/1.1 200 OK
# etag: "850df44eced0"
# {"items": [1, 2, 3]}
# HTTP/1.1 304 Not Modified body bytes: 0
```

`Connection: close` makes the server close the socket after the response, so reading until `recv` returns empty is a valid way to find the end of the body here. A real client should honour `Content-Length` or chunked encoding instead, which is how it keeps connections alive.

::: try
**3. Rotate a DNS-based service (typical interview task).** Your team must move `api.example.com` from the old load balancer (TTL 3600) to a new one with zero visible downtime. Describe the steps and the timeline. What could still go wrong, and what would you add to make the move safer?
:::

?? A solution to 3
Day 0: lower the TTL of the record to 60 seconds and wait at least the old TTL (one hour) so all caches hold the short TTL. Meanwhile bring the new load balancer up and test it directly (`curl --resolve api.example.com:443:NEWIP https://api.example.com/health`), with the same certificate and configuration. Then change the record (or use weighted records to shift 5, 25, 100 percent), and watch both load balancers' traffic and error rates. Because TTL is 60 seconds, most clients move within a couple of minutes. Keep the old load balancer serving until its traffic is near zero, including long-lived connection pools, which may hold connections far longer than DNS TTLs, and drain them gracefully. Afterwards raise the TTL again and decommission the old one. What can go wrong: resolvers and applications that ignore TTLs, pooled connections, a certificate missing on the new side, different health-check behaviour, and a rollback that is slow if you raised the TTL too early. Add monitoring from outside, a tested rollback (keep the old record value ready), and a change window with an owner.

::: try
**4. Spot the email problem.** A domain publishes `v=spf1 include:_spf.a.example include:_spf.b.example ~all` and `v=DMARC1; p=reject` with no `rua`. Marketing starts sending newsletters through a new vendor, which uses its own domain in the envelope sender and signs with the vendor's DKIM key. Recipients at big mailbox providers start rejecting newsletters. Why, and how do you fix it?
:::

?? A solution to 4
DMARC requires the domain in the visible `From` (the company's) to align with the domain that passed SPF or DKIM. The vendor's envelope sender domain passes SPF for the vendor's domain, and its DKIM signature is for the vendor's domain, so neither aligns with the company's `From` domain, and `p=reject` refuses the mail. Fix: have the vendor sign with a DKIM key under the company's domain (a CNAME or TXT record for a selector such as `vendor._domainkey.company.example` that the vendor provides), or set a custom return-path domain that aligns for SPF. Add the vendor to SPF only if it sends from shared IPs under the company's envelope domain, and watch the ten-lookup limit. The missing `rua` is the real mistake: without aggregate reports the team could not see which senders fail, so start with `p=none` and reports, and only then move to `reject`.

::: try
**5. Make a request log trustworthy.** Your web app sits behind a CDN and then an NGINX load balancer, and a rate limiter uses the leftmost `X-Forwarded-For` entry. An attacker bypasses it by sending a new fake `X-Forwarded-For` value with each request. Explain the flaw and the fix in the proxy and in the application.
:::

?? A solution to 5
Each proxy appends the address it saw to whatever the client sent, so the leftmost entry is attacker-controlled. Fix at the edge: the CDN (or first proxy) should overwrite the header with the real connecting address, or the CDN should pass its own trusted header (many CDNs provide one) that clients cannot set because the CDN replaces it. In NGINX, configure the real-IP module with `set_real_ip_from` for the CDN's address ranges only and `real_ip_recursive on`, so NGINX walks the header from the right, skipping trusted proxy addresses. In the application or rate limiter, use the client address the trusted proxy chain resolved (the first untrusted address counting from the right), and never the leftmost value. Also block direct access to the origin so requests cannot bypass the CDN with a forged header.

### What comes next

You can now follow a name through DNS, read and write raw HTTP, choose between HTTP/1.1, 2 and 3, reason about cookies, caches, CDNs and proxies, and explain how email, SSH, NTP and the older file and messaging protocols behave on the wire. The next section, **Network services and infrastructure**, moves from the protocols to the machines and services that run them: load balancers, reverse proxies and API gateways, CDNs, high availability and service discovery, then VPNs, tunnels, WAN links, egress control and reliable network design. Much of what you saw here (proxies, health checks, timeouts, TTLs and cache keys) is configured and operated there.
