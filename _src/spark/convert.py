"""One-off: turn the old lesson-based PySpark + Kafka page into course sources (course/*.md, skeleton.json, figs/old.js)."""
import json, re, os
V = os.path.dirname(os.path.abspath(__file__))
h = open(os.path.join(V, "original.html")).read()
L = dict(re.findall(r'<script type="text/plain" data-lesson="([^"]+)">\n?(.*?)</script>', h, re.S))
old = json.load(open(os.path.join(V, "old.json")))
FIG = old["FIGS"]
fj = "Object.assign(FIGS, " + json.dumps(FIG, ensure_ascii=False, indent=0) + ");\n"
open(os.path.join(V, "figs", "old.js"), "w").write(fj)

def split(text):
    """lesson -> (lead paragraphs before first ##, [(title, body)], test-yourself body)"""
    text = re.sub(r"^### ", "#### ", text, flags=re.M)
    parts = re.split(r"^## (.*)$", text, flags=re.M)
    lead, rest = parts[0].strip(), parts[1:]
    secs = [(rest[i].strip(), rest[i + 1].strip()) for i in range(0, len(rest), 2)]
    test = ""
    if secs and secs[-1][0].lower().startswith("test yourself"):
        test = secs.pop()[1]
    return lead, secs, test

def first_para(body):
    """pull the first plain paragraph out of a body (for the 'In plain words' box)"""
    blocks = body.split("\n\n")
    for i, b in enumerate(blocks):
        if b and not re.match(r"^(```|#|>|\?\?|\||- |\d+\.\s|\[\[fig:|:::)", b):
            return b, "\n\n".join(blocks[:i] + blocks[i + 1:])
        if b.startswith("```"):
            break
    return "", body

sk, nw = [], 0
for p in old["PARTS"]:
    part = [p["n"], p["k"], p["i"]]
    for s in p["s"]:
        lead, secs, test = split(L.get(s["id"], ""))
        plainp = ""
        if lead:
            plainp = lead
        elif secs:
            p0, b0 = first_para(secs[0][1])
            if p0: secs[0] = (secs[0][0], "::: plain\n" + p0 + "\n:::\n\n" + b0)
        groups, md = [], []
        intro = []
        if plainp: intro.append("::: plain\n" + plainp + "\n:::")
        intro.append("" if plainp else "This section is explained step by step first; then each area is summarised topic by topic, ready for revision.")
        md.append("\n\n".join(x for x in intro if x).strip() + "\n")
        # group 1: the explained lesson
        topics = [[t, ""] for t, _ in secs]
        md.append("## How it works, step by step\n\nRead these in order: each part builds on the one before.\n")
        for t, b in secs:
            md.append("### " + t + "\n\n" + b + "\n")
        if test:
            topics.append(["Check yourself", ""])
            md.append("### Check yourself\n\n::: check\n" + test.strip() + "\n:::\n")
        groups.append(["How it works, step by step", topics, [], []])
        # groups 2..: the original topic checklist, one short article per item
        for g in s["g"]:
            title, items = g[0], g[1]
            refs = g[2] if len(g) > 2 else []
            gf = g[3] if len(g) > 3 else []
            groups.append([title, [[it[0], ""] for it in items], refs, gf])
            md.append("## " + title + "\n\nThe essentials of this area, one topic at a time.\n")
            for it in items:
                md.append("### " + it[0] + "\n\n" + (it[1] or "") + "\n")
        text = "\n".join(md)
        assert "</script" not in text.lower()
        nw += len(text.split())
        open(os.path.join(V, "course", s["id"] + ".md"), "w").write(text)
        sk.append({"part": part, "id": s["id"], "t": s["t"], "lv": s.get("lv", ["Core"]), "d": s["d"],
                   "f": s.get("f", []), "r": s.get("r", []), "g": groups})
json.dump(sk, open(os.path.join(V, "skeleton.json"), "w"), ensure_ascii=False, indent=1)
print(len(sk), "sections,", nw, "words,", len(FIG), "figures")
