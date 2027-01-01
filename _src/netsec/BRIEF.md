# Brief: write one section of the "Networking and security: from packets to defence" course in full depth

You are writing one section of a static, single-page study guide, "Networking and security: from packets to defence". Reader: a working data engineer on a Mac (comfortable with SQL, Python, Spark, Kafka and Google Cloud) who wants solid networking and security knowledge for daily work, cloud and platform discussions and interviews. Assume no prior networking or security background. The format is the one used by the finished Java guide: read `model_sample.md` (an intro, one complete topic and a wrap-up from a finished section) in full before writing and match its structure, tone and depth. Read it once; do not read other course files.

Working directory (W): `/Users/dheemanth/Desktop/projects/gdsdheemanth.github.io/_src/netsec`. Everything below is relative to it.

## What to produce

For the section id `<sid>` you are given: `course/<sid>.md` (required) and `figs/<sid>.js` (2 to 5 diagrams where a picture genuinely helps). Do not edit any other file, do not run `build.py`, do not commit.

Get the plan with `python3 skel.py <sid>`: groups and the **exact** topic titles in order (match them character for character), a scope note for each topic, and the previous and next sections. The skeleton is fixed: do not add, remove, rename or reorder topics or groups.

## File format

1. **Section intro** (text before the first `##`): who it is for and what it assumes (earlier sections), "What you will be able to do afterwards" (bullets), the big-picture mental model. Then one line: "Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more."
2. **Groups**: `## <group title>` then a 1 to 3 paragraph bridge.
3. **Topics**: `### <topic title>`, then in this order:
   - `::: plain` ... `:::` everyday-language explanation with an analogy, 2 to 5 sentences. Required.
   - **The explanation**: what it is, why it exists, how it works inside, with examples that build from simple to realistic. Define jargon on first use. `> **Pitfall:**` and `> **Tip:**` callouts. Tables for comparisons.
   - `::: deeper` ... `:::` internals, edge cases, performance, version notes, and `> **Interview:**` callouts with model answers. Include in nearly every topic.
   - `::: check` ... `:::` 2 or 3 `?? question` lines, each followed directly by its answer (no blank line between them; a blank line between questions). Required.
   - `::: resources` ... `:::` **5 to 7 resources**, one per line: `- Type: [Title](https://url) · short note` with Type in `Book`, `Docs`, `Course`, `Video`, `Article`, `Blog`, `Repo`, `Spec`, `Lab`. **Every topic needs at least one `Video` (YouTube lecture, talk or playlist) and at least one `Article` or `Blog`**, and where a free book chapter, university course page, man page, RFC or hands-on lab exists, include it. The learner asked specifically for plenty of videos, blogs and free resources, so prefer free and stable pages. A book without a good URL may be `- Book: *Title* by Author · note`.
   - Length: about 1,000 to 1,300 words of prose per topic; code and output blocks come on top, but keep a topic under about 1,800 words in total.
4. **`## Wrap-up`** with `### Cheat sheet` (two-column table, 10 to 20 rows), `### Practice` (3 to 5 exercises in `::: try` blocks, each followed by `?? Answer to N` or `?? A solution to N`; at least one should be a typical interview task), and `### What comes next` (one paragraph naming the next section by its exact title; for the last data section, name the next one in the skeleton).

Markdown supported: `##`/`###`/`####`, paragraphs, `- ` and `1. ` lists, fenced code with a language (```bash, ```c, ```python, ```text ...), `|` tables (escape a literal pipe as `\|`), callouts, `?? question` + answer, `::: plain|deeper|check|try|resources` blocks closed by `:::`, `[[fig:key]]` alone on a line, inline `code`, **bold**, *italic*, [links](https://...). Nothing else: no HTML. In prose, write anything with angle brackets inside backticks. Never write the literal text `</script`.

## Honesty about examples (most important rule)

Every command, program and output you show must be real. Verify examples before writing them down, then paste the true output.

- **Mac tools you can use directly:** `curl`, `dig`, `nc`, `tcpdump` (capture on `lo0` needs sudo: avoid it, or capture your own loopback traffic only if it works without sudo; otherwise describe it), `traceroute`, `netstat`, `ifconfig`, `arp`, `openssl` (OpenSSL from Homebrew: check `openssl version`), `python3` (sockets, ssl, http.server, scapy is not installed), `node`, `clang`. Show macOS-only commands as such (`ifconfig`, `networksetup`, `scutil --dns`) and Linux commands as Linux commands.
- **Linux checks:** a Docker VM is running. The only Linux image available offline is the local `kindest/node` image (id `a1ed56cfb0e7`): use it with `docker run --rm --pull=never --entrypoint sh a1ed56cfb0e7 -c 'COMMAND'`. It has `ip`, `ss`, `iptables`, `nft`, `curl`, `openssl`, `ps`; it has **no** tcpdump, dig, nc, python3 or gcc. Do **not** pull or install anything (no `docker pull`, no `apt`, no `brew install`, no `pip install`) and do not start long-running containers; use `--rm`, short commands, and user-defined networks you remove afterwards. Containers you run may reach each other on a Docker network: that is a fine place to demonstrate `ip route`, `iptables` rules and `curl` between containers.
- **Network targets:** only `127.0.0.1`, your own containers and a few stable public test sites (for example `example.com`, `httpbin.org`) for harmless `curl`/`dig` lookups. Never scan, probe or attack any host you do not own.
- **The Docker VM itself is a real Ubuntu 24.04 Linux machine** (arm64): `colima ssh -- COMMAND` runs a command on it (read-only inspection such as `ip addr`, `ip route`, `ss -tan`, `cat /proc/net/...`, `sysctl net.ipv4...` is fine; do not change its configuration or network, do not install packages, do not stop or restart it). Check which tools it has before relying on them.
- Tools that are not installed (Wireshark/tshark, nmap, Suricata, Snort, Zeek, Burp, ZAP, Metasploit, hashcat, mtr) cannot be run here: explain them with their documented commands, and follow the honesty rule below for output.

- **Never invent output.** If you could not run something (for example a Linux-only tool on the Mac), do not print made-up output. Either show the command alone and describe in words what to look for, or label a block exactly `Typical output (illustrative, not captured on the author's machine):`. Use that label sparingly.
- **Privacy (the guide is published on a public website):** never print the author's real MAC addresses, public IP address, Wi-Fi name, router or computer hostname, username, home-directory paths, ISP hops or serial numbers. Replace them with placeholders or documentation values (for example `192.0.2.10`, `aa:bb:cc:dd:ee:01`, `you`) and say in the text that you did. Throwaway container and veth addresses are fine.
- Comments that show output must match what you saw, exactly. If an example fails on purpose, say so and confirm the error text.
- Version facts (kernel versions, protocol versions, default settings, CVE numbers, dates) must come from a source you checked. When unsure, omit the number or check the official page. Never invent APIs, flags, RFC numbers or defaults.

## Diagrams

`figs/<sid>.js`:

```js
Object.assign(FIGS, {
<sid>_name:{ t:"Short title", cap:"One or two sentences on what the reader should see.", svg:S("<sid>1", 260, "aria label",
  B(20, 40, 160, 50, "sp", ["Box title", "small second line"]) + A("<sid>1", "M180 65 L300 65") + T(380, 30, "label", "sm", "middle")) },
});
```

Helpers (see `figs_helpers.js`): `S(markerId, height, ariaLabel, body)` 760-wide SVG; `B(x, y, w, h, cls, [lines], bold)` box; `A(markerId, "M.. L..", cls)` arrow (`ln`, `acc`, `kac`, `stc`, plus `dash`); `T(x, y, text, cls, anchor)` text (`sm`, `b`, `mono`, `tR`, `tA`, `tK`, `tS`, `tP`). Box classes `box`, `fill`, `sp`, `st`, `ka`, `pr`, `okf`. Unique marker id per figure (`<sid>1`, `<sid>2`...). Keys start with `<sid>_`; reference each exactly once with `[[fig:<sid>_name]]` on its own line. Keep box text short (about 7 px per character; check that text fits its box). Load test: `node -e "eval(require('fs').readFileSync('figs_helpers.js','utf8')+require('fs').readFileSync('figs/<sid>.js','utf8')); console.log(Object.keys(FIGS))"`.

## Quality rules

- Correct against the RFCs, current browser and vendor documentation and the current OWASP editions. Where the best practice has changed (TLS 1.0/1.1 deprecation, SHA-1, WPA3, OWASP 2021 vs newer lists), say which version you mean and how you checked.
- Interview focus: each topic should leave the reader able to answer the common interview questions confidently, with `> **Interview:**` callouts giving model answers.
- Every URL must be real: open-check with `python3 linkcheck.py course/<sid>.md` and fix every link in `bad`. YouTube links are verified through oEmbed by that script, so use only videos and playlists it reports ok. Never guess a YouTube video id: find it on the playlist or channel page you fetched, or skip it. `blocked` links (403 from sites that refuse scripts) are fine only if you are confident the page exists. Do not cite a page you have not seen.
- Recommended, stable places to look first: Computer Networking: A Top-Down Approach (https://gaia.cs.umass.edu/kurose_ross/), Stanford CS144, Beej's Guide to Network Programming (https://beej.us/guide/bgnet/), High Performance Browser Networking (https://hpbn.co/), Cloudflare Learning Center and blog (https://www.cloudflare.com/learning/), Julia Evans (https://jvns.ca/), the RFC Editor (https://www.rfc-editor.org/), Wireshark docs, Professor Messer, Practical Networking, NetworkChuck and Ben Eater on YouTube, OWASP (https://owasp.org/ cheat sheets and Top 10), PortSwigger Web Security Academy (https://portswigger.net/web-security), Crypto101 (https://www.crypto101.io/), Cryptopals, Bruce Schneier and Krebs on Security blogs, LiveOverflow and IppSec on YouTube, TryHackMe, Hack The Box, OverTheWire, picoCTF, NIST and CISA publications, Google Cloud security docs and the BeyondCorp papers.
- Style: plain, direct English; short sentences; British spelling (as in the skeleton titles); no em dashes (use colons, commas or parentheses); no filler; no claims you did not check.
- Write the file in parts (append group by group) so nothing is lost if you are interrupted.

## Safety rules for security content (strict)

This is a defensive and educational course. Explain how attacks work so the reader can detect and prevent them, and demonstrate only against the reader's own machine, own containers or intentionally vulnerable practice targets (OWASP Juice Shop, DVWA, WebGoat, a toy program you wrote). Do not write working exploits or payloads for real products or real CVEs, ransomware or other malware, credential-stuffing or phishing kits, or instructions for attacking third parties, evading detection or bypassing authorisation on systems the reader does not own. Conceptual descriptions, safe toy demonstrations (for example SQL injection against a tiny local SQLite app you create, or a deliberately flawed local HTTP handler), detection rules and defences are exactly right. State authorisation and legal limits where tools like scanners come up.

## Checks before finishing

1. `python3 decheck.py <sid>`: 0 problems.
2. `python3 linkcheck.py course/<sid>.md`: no `bad` links.
3. Figures load with the node command; each key referenced exactly once.
4. Every complete example was run, and output comments match.
5. `grep -c "—" course/<sid>.md` is 0 (no em dashes).

## Report back (short)

Topics, words, figures, check results (including how many programs or commands you actually ran), blocked links kept, examples you could not run and how you labelled them, anything unresolved.

## Hand-written sections: `start`, `labs`, `iq`

These have no topics in the skeleton (`python3 skel.py <sid>` shows only the title and description). Read the finished Java equivalents for shape only: `../java/course/start.md`, `../java/course/projects.md`, `../java/course/iq.md` (skim headings, not the content). Write plain markdown with `##` groups and `###` items; `::: resources` blocks and tables work as above; no `::: plain` or `::: check` needed, but `?? question` + answer pairs are used in `iq`.

**`start`** (about 1,400 to 1,800 words): who this is for; how to use the guide; **a 20-week roadmap table** (Weeks | Focus | Output by the end) mapped to the section ids (netintro, link, ip, transport, appnet, netinfra, cloudnet, nettools, secfund, crypto, iam, websec, netsecdef, hostsec, cloudsec, secops, then iq and labs) at about 8 hours a week, with a faster variant in two lines; a daily routine; **a safe practice environment** (Docker networks, a home lab, intentionally vulnerable apps, legal and ethical rules, never testing systems you do not own); and then **`## Learning resources hub`**, the most important part for this reader, written as `::: resources` blocks grouped by heading: *Free university courses and free books*, *YouTube channels and playlists* (at least 10, each with a one-line note: for networking, for security, for hands-on hacking, for certifications), *Blogs, newsletters and reference sites*, *Hands-on labs and capture-the-flag practice*, *Certifications and what each proves* (CompTIA Network+/Security+, CCNA, cloud security certificates, OSCP) with an honest note on value and cost, *Books worth buying*, *Cheat sheets*. Every URL must pass linkcheck; channel pages are accepted, but never guess a channel handle: open the page.

**`labs`** (about 2,000 to 2,800 words): one connected project in 7 phases matched to the roadmap: build a small network of containers (client, router, web app, database) with Docker networks; capture and read the traffic with tcpdump/Wireshark and explain each protocol seen; put a reverse proxy with TLS (a local certificate authority you create with openssl) in front of the app; add DNS (a local resolver zone) and a load balancer; add firewall rules (`iptables` or `nftables` in a container you verified); deploy an intentionally vulnerable app (Juice Shop) on an isolated network, find and fix three vulnerabilities (injection, broken access control, XSS) and add a WAF rule; finally write detection (log collection, a simple alert) and an incident write-up. For each phase: the goal, the course sections it uses (by id), a minimal working starting point that you ran where possible (mark the parts you could only document), acceptance tests and stretch ideas. End with "How to present it on a resume and in interviews".

**`iq`** (about 4,500 to 6,000 words, written last, after the other sections exist; you may skim their `::: check` blocks): `?? question` + concise model answer pairs, grouped under `##` headings (Networking fundamentals, IP and routing, TCP and UDP, DNS and HTTP, Load balancing and cloud networking, Troubleshooting scenarios such as "a site is slow", "DNS works but the page does not load", "connections time out from one subnet", Cryptography and TLS, Authentication and OAuth, Web vulnerabilities, Network and host defence, Cloud and data security, Incident response, and Scenario and design questions). About 130 to 160 questions in total, answers 2 to 6 sentences, accurate and checked.
