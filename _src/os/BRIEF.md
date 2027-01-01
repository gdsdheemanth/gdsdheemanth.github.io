# Brief: write one section of the "Operating systems: Linux, internals and containers" course in full depth

You are writing one section of a static, single-page study guide, "Operating systems: Linux, internals and containers". Reader: a working data engineer on a Mac (comfortable with SQL, Python, Spark and Kafka) who wants a solid operating-systems and Linux foundation for daily work and for interviews at product and data companies. Assume they know one programming language well and have little C or kernel background. The format is the one used by the finished Java guide: read `model_sample.md` (an intro, one complete topic and a wrap-up from a finished section) in full before writing and match its structure, tone and depth. Read it once; do not read other course files.

Working directory (W): `/Users/dheemanth/Desktop/projects/gdsdheemanth.github.io/_src/os`. Everything below is relative to it.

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

- **C programs:** write complete programs, compile with `clang -Wall -o t t.c` (or `cc`) in a temp folder such as `/tmp/oscheck/<sid>/`, run them and use the real output. macOS is not Linux: use only portable POSIX calls (fork, exec, pipe, signals, sockets, pthreads, mmap) in complete examples, and say in a note where Linux differs (for example `/proc`, `epoll`, `clone`, `futex`, `O_DIRECT`, cgroups).
- **Shell and text tools:** bash 3.2 and BSD tools are on the Mac; GNU behaviour differs. Show GNU/Linux commands as Linux commands. Python 3 is at `python3`.
- **Linux-only checks:** a Docker VM is running. The only Linux image available offline is the local `kindest/node` image (id `a1ed56cfb0e7`): use it with `docker run --rm --pull=never --entrypoint sh a1ed56cfb0e7 -c 'COMMAND'`. It has `ip`, `ss`, `iptables`, `nft`, `curl`, `openssl`, `ps`, `mount`, and `/proc`, `/sys`, cgroups; it has **no** gcc, make, gdb, strace, tcpdump, dig, nc or python3. Do **not** pull or install anything (no `docker pull`, no `apt`, no `brew install`, no `pip install`) and do not start long-running containers; always use `--rm` and short commands. Add `--privileged` only when a namespace or cgroup demo needs it, and never mount the host filesystem.
- - **The Docker VM itself is a real Ubuntu 24.04 Linux machine** (kernel 6.8, arm64): `colima ssh -- COMMAND` runs a command on it (read-only inspection such as `uname -r`, `cat /proc/...`, `ls /sys/fs/cgroup`, `systemctl status` is fine; do not change its configuration, do not install packages, do not stop or restart it, do not run anything long-lived). Check which tools it has before relying on them.
- Tools that do not exist on the Mac, in that VM or in that image (strace, perf, gdb on Linux, bpftrace, fio, sysbench) cannot be run: follow the honesty rule below.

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

- Correct for current mainstream Linux (systemd, cgroups v2; look up the current mainline and LTS kernel versions on kernel.org and state the date you checked, do not assume a version) and for POSIX generally; call out macOS/Windows differences where they matter. When a detail varies by distribution or kernel version, say so.
- Interview focus: each topic should leave the reader able to answer the common interview questions confidently, with `> **Interview:**` callouts giving model answers.
- Every URL must be real: open-check with `python3 linkcheck.py course/<sid>.md` and fix every link in `bad`. YouTube links are verified through oEmbed by that script, so use only videos and playlists it reports ok. Never guess a YouTube video id: find it on the playlist or channel page you fetched, or skip it. `blocked` links (403 from sites that refuse scripts) are fine only if you are confident the page exists. Do not cite a page you have not seen.
- Recommended, stable places to look first: OSTEP (https://pages.cs.wisc.edu/~remzi/OSTEP/), MIT 6.S081 xv6 course and book (https://pdos.csail.mit.edu/6.828/), UC Berkeley CS162 lectures on YouTube, MIT Missing Semester (https://missing.csail.mit.edu/), man7.org man pages and the Linux Programming Interface site, the kernel.org documentation, Brendan Gregg (https://www.brendangregg.com/), LWN.net, Julia Evans (https://jvns.ca/), Beej's Guides (https://beej.us/guide/), The Linux Command Line (https://linuxcommand.org/tlcl.php), Arch Wiki, Red Hat and Ubuntu docs, Computerphile, Ben Eater, Gate Smashers and Neso Academy for exam-style theory, Docker and OCI specs, Google's SRE books.
- Style: plain, direct English; short sentences; British spelling (as in the skeleton titles); no em dashes (use colons, commas or parentheses); no filler; no claims you did not check.
- Write the file in parts (append group by group) so nothing is lost if you are interrupted.

## Safety

This is a learning guide. Demonstrate kernel and process concepts only on the reader's own machine or containers. Do not include exploit code for real software or instructions for evading security controls; mention security consequences (for example use-after-free) conceptually and point to the networking and security course.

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

**`start`** (about 1,400 to 1,800 words): who this is for; how to use the guide (read in order, plain words first, Go deeper later, check yourself, search with `/`); **a 16-week roadmap table** (Weeks | Focus | Output by the end) that maps onto the section ids (osintro, linuxcli, cprog, procs, sched, sync, mem, fs, io, sysadmin, perf, containers, otheros, osdata, then iq and labs) at about 8 hours a week, with a lighter and a faster variant in two lines; a daily routine; how to build a practice environment on a Mac (Lima or Colima, Docker, a cheap cloud VM, Multipass) with commands you verified; and then **`## Learning resources hub`**, the most important part for this reader, written as `::: resources` blocks grouped by heading: *Free university courses and free books*, *YouTube channels and playlists* (at least 8, each with a one-line note on what it is best for), *Blogs, newsletters and reference sites*, *Hands-on labs and practice* (for example xv6 labs, OverTheWire Bandit, Linux Journey, Advent-of-style exercises, your own VM), *Books worth buying*, *Cheat sheets*. Every URL must pass linkcheck; channel pages are accepted, but never guess a channel handle: open the page.

**`labs`** (about 1,800 to 2,500 words): a hands-on project in 6 to 7 phases matched to the roadmap, for example: a tiny shell in C (fork, exec, pipes, redirection), a `ps`-like process viewer built on `/proc` (Linux) or `libproc` notes (Mac), a memory allocator (`malloc` clone over `mmap`/`sbrk`), a thread-pool with a bounded queue, a key-value store with a write-ahead log and `fsync`, an epoll/kqueue echo server, and a container from scratch with `unshare` and cgroups (Linux; explain what you cannot run on a Mac and how to do it in a Linux VM). For each phase: the goal, the concepts from the course it uses (name the section ids), a minimal working starting point that you compiled and ran, acceptance tests, and stretch ideas. End with "How to present it on a resume and in interviews". Also include a short repository layout.

**`iq`** (about 4,000 to 5,500 words, written last, after the other sections exist; you may skim the other sections' `::: check` blocks for topics): `?? question` + concise model answer pairs, grouped under `##` headings by section (Processes and threads, Scheduling, Synchronisation, Memory, File systems, I/O, Linux commands and troubleshooting, Containers and virtualisation, Data and AI infrastructure on the OS, Scenario questions such as "a server is slow", "a process is killed by the OOM killer", "disk is full but df and du disagree", and a few system-design-flavoured ones). About 120 to 150 questions in total, answers 2 to 6 sentences, accurate and checked.
