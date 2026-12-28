"""Build index.html (Data engineering course) from skeleton.json, course/*.md and figs/*.js."""
import glob, os, html, json
V = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(V, "..", "..", "agentic-ai-guide.html"))
shell = open(os.path.join(V, "shell.html")).read()
sk = json.load(open(os.path.join(V, "skeleton.json")))
PK = {}
parts = []
for s in sk:
    pn, pk, pi = s["part"]
    if pn not in PK:
        PK[pn] = len(parts); parts.append({"n": pn, "k": pk, "i": pi, "s": []})
    parts[PK[pn]]["s"].append({"id": s["id"], "t": s["t"], "lv": ["Course"], "d": s["d"], "f": [],
        "g": [[g["t"], [[t["t"], t.get("sub", "")] for t in g["topics"]], [], []] for g in s["groups"]], "r": []})
order = json.load(open(os.path.join(V, "gloss_order.json")))
gsecs, gblobs, nterms, nlearn = [], "", 0, 0
for cid, title, d in order:
    p = os.path.join(V, "glossary", cid + ".md")
    if not os.path.exists(p): continue
    t = open(p).read(); assert "</script" not in t.lower(), "script terminator in glossary " + cid
    groups = []
    for line in t.split("\n"):
        if line.startswith("## "): groups.append([line[3:].strip(), [], [], []])
        elif line.startswith("### ") and groups: groups[-1][1].append([line[4:].strip(), ""]); nterms += 1
    groups = [g for g in groups if g[0] != "Wrap-up"]
    nlearn += t.count("](agentic-ai-guide.html#")
    t = t.replace("](agentic-ai-guide.html#", "](#")  # in-page links: no reload
    gsecs.append({"id": "gloss-" + cid, "t": title, "lv": ["Glossary"], "d": d, "f": [], "g": groups, "r": []})
    gblobs += '<script type="text/plain" data-course="gloss-%s">\n%s\n</script>\n' % (cid, t)
parts.append({"n": "Glossary", "k": "kafka", "i": "Every agentic AI term, explained in plain words.", "gloss": True, "s": gsecs})
data = "var PARTS = " + json.dumps(parts, ensure_ascii=False) + ";\n"
js = open(os.path.join(V, "figs_helpers.js")).read()
for f in sorted(glob.glob(os.path.join(V, "figs", "*.js"))):
    js += "\n" + open(f).read()
js += "\n" + data + open(os.path.join(V, "app.js")).read()
assert "</script" not in js.lower(), "script terminator inside JS"
blobs, n = "", 0
for f in sorted(glob.glob(os.path.join(V, "course", "*.md"))):
    sid = os.path.splitext(os.path.basename(f))[0]
    text = open(f).read()
    assert "</script" not in text.lower(), "script terminator in course " + sid
    blobs += '<script type="text/plain" data-course="%s">\n%s\n</script>\n' % (html.escape(sid), text); n += 1
out = shell + blobs + gblobs + "<script>\n" + js + "\n</script>\n</body>\n</html>\n"
open(OUT, "w").write(out)
print("wrote", OUT, len(out), "bytes,", n, "course sections of", len(sk), "+", len(gsecs), "glossary categories,", nterms, "terms,", nlearn, "learn-more links")
