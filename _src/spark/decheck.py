"""python3 decheck.py [sid ...] -> structure check of rewritten course/<sid>.md (sections listed in QUEUE as done or given)."""
import json, re, sys, os, glob
V = os.path.dirname(os.path.abspath(__file__))
sk = {s["id"]: s for s in json.load(open(os.path.join(V, "skeleton.json")))}
FIGKEYS = set()
for f in glob.glob(os.path.join(V, "figs", "*.js")):
    FIGKEYS |= set(re.findall(r'^\s*"?([A-Za-z_][\w]*)"?\s*:\s*\{', open(f).read(), re.M))
sids = sys.argv[1:]
problems = 0; tot_t = tot_w = 0
def P(*a):
    global problems; problems += 1; print("  PROBLEM", *a)
for sid in sids:
    if sid not in sk: P(sid, "unknown section"); continue
    t = open(os.path.join(V, "course", sid + ".md")).read()
    if len(re.findall(r"^```", t, re.M)) % 2: P(sid, "unclosed code fence")
    if "</script" in t.lower(): P(sid, "script terminator")
    if "—" in t: P(sid, "em dash present")
    for k in re.findall(r"\[\[fig:([\w-]+)\]\]", t):
        if k not in FIGKEYS: P(sid, "missing figure", k)
    fence = False; o = c = 0
    for l in t.split("\n"):
        if l.startswith("```"): fence = not fence
        if fence: continue
        if re.match(r"^:::\s*\w+\s*$", l): o += 1
        elif re.match(r"^:::\s*$", l): c += 1
    if o != c: P(sid, "unbalanced ::: blocks", o, c)
    groups = []; cur = top = None; fence = False
    for l in t.split("\n"):
        if l.startswith("```"): fence = not fence
        if not fence and l.startswith("## "): cur = {"t": l[3:].strip(), "items": []}; groups.append(cur); top = None; continue
        if not fence and l.startswith("### ") and cur is not None: top = {"t": l[4:].strip(), "body": ""}; cur["items"].append(top); continue
        if top is not None: top["body"] += l + "\n"
    data = [g for g in groups if g["t"] != "Wrap-up"]
    if not groups or groups[-1]["t"] != "Wrap-up": P(sid, "last group must be ## Wrap-up")
    else:
        wt = [x["t"] for x in groups[-1]["items"]]
        for need in ("Cheat sheet", "Practice", "What comes next"):
            if need not in wt: P(sid, "Wrap-up missing", need)
    if not data: P(sid, "no data groups")
    for g in data:
        if not g["items"]: P(sid, "group without topics", g["t"])
        for d in g["items"]:
            b = d["body"]
            for k in ("plain", "deeper", "check", "resources"):
                if not re.search(r"^:::\s*" + k + r"\s*$", b, re.M): P(sid, "missing", k, "in", d["t"][:50])
            if "> **Interview:**" not in b: P(sid, "no Interview callout in", d["t"][:50])
            m = re.search(r"^:::\s*resources\s*$(.*?)^:::\s*$", b, re.M | re.S)
            if m and len(re.findall(r"^\s*-\s+", m.group(1), re.M)) < 4: P(sid, "fewer than 4 resources in", d["t"][:50])
            w = len(b.split()); tot_t += 1; tot_w += w
            if w < 800: P(sid, "short topic", w, "words:", d["t"][:50])
    for r in sk[sid].get("links", []):
        if r[1] and r[1] not in t: P(sid, "original link missing:", r[1])
    print(f"{sid}: {len(data)} groups, {sum(len(g['items']) for g in data)} topics, {len(t.split())} words")
print(json.dumps({"topics": tot_t, "words": tot_w, "problems": problems}))
