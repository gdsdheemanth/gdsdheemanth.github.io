"""python3 scaffold_course.py os|netsec   -> clones the Java guide's build pipeline into _src/<course>/ with this course's branding.
Re-run any time after changing BRAND below (it overwrites shell.html, app.js, build.py, decheck.py, linkcheck.py, skel.py, figs_helpers.js).
Never touches skeleton.json, skel_src.py, course/, figs/ or the briefs."""
import json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "java")

BRAND = {
 "os": dict(
   out="operating-systems-guide.html", key="os-guide-v1", emoji="🐧", first="osintro", first_label="Jump to the first section",
   title="Operating systems: Linux, internals and containers",
   short="Operating systems", small="Linux, internals and containers", suffix="Operating systems guide",
   meta="An operating systems course for engineers: Linux from the command line, C and system calls, processes, scheduling, memory, file systems, I/O, administration, performance troubleshooting, containers and virtualisation, with diagrams, runnable examples, self-tests and free learning resources.",
   eyebrow="Operating systems course · 16-week plan",
   h1="Operating systems, <em>from the shell to the kernel</em>",
   blurb="A complete course on how computers and operating systems work: Linux from the command line, C and system calls, processes, scheduling, memory, file systems, I/O, administration, performance troubleshooting, containers and virtualisation, other operating systems, and how all of it shapes data and AI platforms. Every topic opens in plain words, explains how it really works with examples you can run, keeps internals and interview angles in an optional &quot;Go deeper&quot; panel, ends with questions to check yourself and lists free videos, books and blogs to learn more. Mark sections as read as you go; progress is saved in this browser.",
   foot="Explanations, examples and diagrams written for this page. Commands and programs were run on macOS and in Linux containers; facts were checked against kernel, man-page and vendor documentation.",
   desc="Linux, processes, memory, file systems, containers and kernel internals, with runnable examples and free learning resources: {s} sections and {t} topics."),
 "netsec": dict(
   out="networking-security-guide.html", key="netsec-guide-v1", emoji="🛡️", first="netintro", first_label="Jump to networking",
   title="Networking and security: from packets to defence",
   short="Networking and security", small="From packets to defence", suffix="Networking and security guide",
   meta="A networking and security course for engineers: TCP/IP, routing, DNS, HTTP, load balancers and cloud networks, then cryptography, identity, web and application security, network and host defence, cloud and data security and incident response, with diagrams, safe labs, self-tests and free learning resources.",
   eyebrow="Networking and security course · 20-week plan",
   h1="Networking and security, <em>from packets to defence</em>",
   blurb="A complete course on how networks work and how to secure them: the layers, IP routing, TCP and QUIC, DNS and HTTP, load balancers, cloud networking and packet capture, then security thinking, cryptography and TLS, authentication and authorisation, web and application security, network and host defence, cloud and data platform security, and incident response. Every topic opens in plain words, explains how it really works with examples you can run on your own machine, keeps internals and interview angles in an optional &quot;Go deeper&quot; panel, ends with questions to check yourself and lists free videos, books and blogs to learn more. Security demos run only against local practice targets. Mark sections as read as you go; progress is saved in this browser.",
   foot="Explanations, examples and diagrams written for this page. Commands were run on macOS and in local Linux containers; attack demonstrations run only against intentionally vulnerable local practice targets; facts were checked against RFCs, vendor and OWASP documentation.",
   desc="TCP/IP, routing, DNS, HTTP, cloud networking, cryptography, identity, web security and defence, with safe labs and free learning resources: {s} sections and {t} topics."),
}

def counts(c):
    sk = json.load(open(os.path.join(HERE, c, "skeleton.json")))
    return len(sk), sum(len(g["topics"]) for s in sk for g in s["groups"])

def courses_js(current):
    """The list shown under 'All courses' and in the side nav. Edit here when a course is added."""
    items = [
     ("de", "index.html", "🗄️", "Data engineering course (Google Cloud edition)", "SQL to petabyte-scale platforms on Google Cloud, with diagrams and self-tests: 30 sections and 412 topics."),
     ("ai", "agentic-ai-guide.html", "🤖", "Agentic AI course (with glossary)", "Agents, tool use, MCP, memory and RAG, multi-agent systems, evaluation and security, plus a glossary of agentic AI terms."),
     ("py", "python-end-to-end-topic-map.html", "🐍", "Python guide", "The language, CPython internals, concurrency, and data structures and algorithms: 48 sections and 976 topics."),
     ("spark", "pyspark-streaming-kafka-topic-map.html", "⚡", "PySpark + Kafka guide", "Spark internals, tuning, Structured Streaming and Kafka for data engineering work and interviews: 79 sections and 444 topics."),
     ("java", "java-fullstack-guide.html", "☕", "Java full stack guide", "A 24-week plan and Core Java in depth, then Spring Boot, React, microservices and interviews: 18 sections and 333 topics."),
    ]
    for k in ("os", "netsec"):
        s, t = counts(k) if os.path.exists(os.path.join(HERE, k, "skeleton.json")) else (0, 0)
        b = BRAND[k]
        items.append((k, b["out"], b["emoji"], b["short"] + " guide" if k == "os" else b["short"] + " guide", b["desc"].format(s=s, t=t)))
    items.append(("calc", "spark-config-calculator.html", "🧮", "Spark sizing calculator (tool)", "Work out how many Spark executors you need, whether it fits your YARN, Kubernetes or Google Cloud cluster, and what is wrong with an existing config."))
    return items

def nav_html(current_file):
    parts = []
    for k, f, e, t, d in courses_js(None):
        here = ' class="here" aria-current="page"' if f == current_file else ""
        parts.append('<a href="%s"%s>%s %s</a>' % (f, here, e, t))
    parts.append('<a href="practice-lab.html">💻 Practice lab commands (tool)</a>')
    return '<div class="guides" aria-label="All courses">' + "".join(parts) + "</div>"

def main(course):
    b = BRAND[course]
    dst = os.path.join(HERE, course)
    os.makedirs(os.path.join(dst, "course"), exist_ok=True); os.makedirs(os.path.join(dst, "figs"), exist_ok=True)
    for f in ("decheck.py", "skel.py", "figs_helpers.js"):
        shutil.copy(os.path.join(SRC, f), os.path.join(dst, f))
    shutil.copy(os.path.join(HERE, "linkcheck_course.py"), os.path.join(dst, "linkcheck.py"))
    dc = open(os.path.join(dst, "decheck.py")).read()          # the Java/DE AWS-Azure link rule does not apply here
    dc = "\n".join(l for l in dc.split("\n") if "aws\\.amazon" not in l and "AWS/Azure link" not in l)
    open(os.path.join(dst, "decheck.py"), "w").write(dc)
    bp = open(os.path.join(SRC, "build.py")).read()
    bp = bp.replace("java-fullstack-guide.html", b["out"]).replace("Build index.html (Data engineering course)", "Build " + b["out"])
    open(os.path.join(dst, "build.py"), "w").write(bp)

    sh = open(os.path.join(SRC, "shell.html")).read()
    sh = sh.replace("<title>Java full stack: career switch guide</title>", "<title>%s</title>" % b["title"])
    sh = re.sub(r'(<meta name="description" content=")[^"]*(")', lambda m: m.group(1) + b["meta"] + m.group(2), sh, count=1)
    sh = sh.replace('<span class="logo">☕</span><span class="txt">Java full stack<small>Career switch guide</small></span>',
                    '<span class="logo">%s</span><span class="txt">%s<small>%s</small></span>' % (b["emoji"], b["short"], b["small"]))
    sh, n = re.subn(r'<div class="guides" aria-label="All courses">.*?</div>', lambda m: nav_html(b["out"]), sh, count=1, flags=re.S)
    assert n == 1, "guides nav not found"
    open(os.path.join(dst, "shell.html"), "w").write(sh)

    js = open(os.path.join(SRC, "app.js")).read()
    js = js.replace('var KEY = "java-fs-guide-v1";', 'var KEY = "%s";' % b["key"])
    cs = json.dumps([{"k": k, "f": f, "e": e, "t": t, "d": d} for k, f, e, t, d in courses_js(None)], ensure_ascii=False)
    js, n = re.subn(r"var cs = \[.*?\], here = \"[^\"]*\";", lambda m: "var cs = %s, here = \"%s\";" % (cs, b["out"]), js, count=1, flags=re.S)
    assert n == 1, "course list not found"
    hero = '<section class="hero"><p class="eyebrow">%s</p><h1>%s</h1><p>%s</p></section>' % (b["eyebrow"], b["h1"], b["blurb"])
    js, n = re.subn(r'<section class="hero">.*?</section>', lambda m: hero, js, count=1, flags=re.S)
    assert n == 1, "hero not found"
    js = js.replace('<a class="btn" href="#corebasics">Jump to Core Java</a>', '<a class="btn" href="#%s">%s</a>' % (b["first"], b["first_label"]))
    js = js.replace('document.title = "Java full stack: career switch guide"', 'document.title = "%s"' % b["title"])
    js = js.replace('" · Java full stack guide"', '" · %s"' % b["suffix"])
    js, n = re.subn(r"(function foot\(\)\{ return '<footer class=\"foot\">).*?(</footer>'; \})", lambda m: m.group(1) + b["foot"] + m.group(2), js, count=1, flags=re.S)
    assert n == 1, "foot not found"
    open(os.path.join(dst, "app.js"), "w").write(js)
    left = [l for l in (sh + js).split("\n") if re.search(r"Java|corebasics|ShopSphere|IntelliMatch", l) and "java-fullstack-guide.html" not in l and '"k": "java"' not in l]
    print(course, "scaffolded; remaining Java mentions:", len(left))
    for l in left[:6]: print("   ", l.strip()[:160])

if __name__ == "__main__":
    for c in (sys.argv[1:] or list(BRAND)):
        main(c)
