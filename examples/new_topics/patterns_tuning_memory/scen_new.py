import json, re, random, hashlib
from fake_claude import text, tool_use, msg, last_user_text, tool_results, all_text

def sysstr(req):
    s = req.get("system", "")
    return s if isinstance(s, str) else " ".join(b.get("text", "") for b in s)
def seeded(req):
    return random.Random(int(hashlib.sha256(json.dumps(req["messages"]).encode()).hexdigest()[:12], 16))
def tr_text(req):
    return " ".join(b["content"] if isinstance(b["content"], str) else json.dumps(b["content"]) for b in tool_results(req))

# ---------------- deep research ----------------
def _research(req):
    s = sysstr(req)
    if s.startswith("ROLE=LEAD"):
        if not tool_results(req):
            blocks = [
              {"type": "tool_use", "id": "toolu_plan", "name": "save_plan", "input": {"plan": ["1. cost and effort of batch versus streaming", "2. data quality risks and who needs fresh data", "3. write the report with a source id on every claim"]}},
              {"type": "tool_use", "id": "toolu_sa1", "name": "spawn_subagent", "input": {"task": "Find the cost and engineering effort of the nightly batch load and of streaming ingestion."}},
              {"type": "tool_use", "id": "toolu_sa2", "name": "spawn_subagent", "input": {"task": "Find data quality risks of streaming the PSP feed and which consumers need data before 06:00."}}]
            return msg(blocks, "tool_use")
        return text("Recommendation: keep the nightly batch for now and stream only what finance needs.\n"
                    "- The nightly batch costs 1,800 EUR per month and finishes around 04:10, ahead of the 06:00 SLA [d3][d1].\n"
                    "- A 24/7 streaming cluster is estimated at 6,500 EUR per month [d3].\n"
                    "- Streaming would cut costs by 40% [d3].\n"
                    "- Only the finance dashboard needs data before 06:00 [d5].\n"
                    "- Late and duplicate PSP events need deduplication and a 10 minute watermark [d4].\n"
                    "- A vendor benchmark shows 99.99% uptime for Kafka [d9].")
    if s.startswith("ROLE=SUBAGENT"):
        if not tool_results(req):
            q = "cost cluster monthly streaming batch effort" if "cost" in last_user_text(req).lower() else "late duplicate events quality consumers before 06:00"
            return tool_use("search_docs", {"query": q}, id="toolu_s1")
        ids = sorted(set(re.findall(r"\[(d\d)\]", tr_text(req))))
        return text("Findings from " + ", ".join(ids) + ": " + " ".join(f"[{i}]" for i in ids))
    if s.startswith("ROLE=CHECKER"):
        u = last_user_text(req)
        claim = re.search(r"CLAIM: (.*)", u).group(1); src = re.search(r"SOURCE: (.*)", u, re.S).group(1)
        nums = re.findall(r"\d[\d,\.]*", claim)
        ok = all(n.rstrip(".,") in src for n in nums) and src != "(missing)"
        return text(json.dumps({"supported": ok, "why": "numbers match the source" if ok else "claim not found in the cited text"}))
    return text("?")
EXTRA = {"research": [_research] * 40}

# ---------------- tree search (a noisy scripted "model"; the numbers show the mechanism, not Claude's accuracy) ----------------
import itertools, fractions
def _solve_all(nums):
    """all (expression) strings reaching 24 from nums using each number once"""
    items = [(fractions.Fraction(n), str(n)) for n in nums]
    out = []
    def rec(items):
        if len(items) == 1:
            if items[0][0] == 24: out.append(items[0][1])
            return
        for (i, a), (j, b) in itertools.permutations(list(enumerate(items)), 2):
            rest = [x for k, x in enumerate(items) if k not in (i, j)]
            for op in "+-*/":
                if op == "/" and b[0] == 0: continue
                v = {"+": a[0]+b[0], "-": a[0]-b[0], "*": a[0]*b[0], "/": a[0]/b[0] if b[0] else 0}[op]
                rec(rest + [(v, f"({a[1]}{op}{b[1]})")])
    rec(items); return out
def reachable(nums):
    return bool(_solve_all(nums))
def _tree(req):
    u = last_user_text(req); rng = seeded(req)
    m = re.search(r"nums=(\[[^\]]*\])", u); nums = [fractions.Fraction(str(x)) for x in json.loads(m.group(1))] if m else []
    if u.startswith("SOLVE"):                 # a whole answer; right 25% of the time
        sols = _solve_all(nums)
        if sols and rng.random() < 0.25: return text(rng.choice(sols))
        a = [int(x) for x in nums]; rng.shuffle(a); ops = [rng.choice("+-*") for _ in a[1:]]
        return text("".join(f"({x}{o}" for x, o in zip(a, ops)) + str(a[-1]) + ")" * len(ops))
    if u.startswith("STEP"):                  # propose one next step: a good one 40% of the time when one exists
        moves = []
        for (i, a), (j, b) in itertools.permutations(list(enumerate(nums)), 2):
            for op in "+-*/":
                if op == "/" and b == 0: continue
                v = {"+": a+b, "-": a-b, "*": a*b, "/": (a / b if b else 0)}[op]
                rest = [x for k, x in enumerate(nums) if k not in (i, j)] + [v]
                moves.append((i, j, op, rest))
        good = [mv for mv in moves if reachable(mv[3])]
        mv = rng.choice(good) if good and rng.random() < 0.4 else rng.choice(moves)
        return text(json.dumps({"i": mv[0], "j": mv[1], "op": mv[2]}))
    if u.startswith("VALUE"):                 # judge a state; wrong 20% of the time
        truth = reachable(nums); say = truth if rng.random() > 0.2 else not truth
        return text("sure" if say else "impossible")
    return text("?")
EXTRA["tree"] = [_tree] * 4000

# ---------------- skill library ----------------
def _skills(req):
    u = last_user_text(req); s = sysstr(req)
    if "TASK: normalise phone numbers" in u or ("normalise_phone" in u and "TASK" in u and "clean" not in u):
        if "TEST FAILED" not in u:       # first try forgets the country code
            return tool_use("submit_skill", {"name": "normalise_phone", "description": "Turn a phone number written in any common way into +49 followed by digits",
                "code": "def normalise_phone(s):\n    digits = ''.join(c for c in s if c.isdigit())\n    return '+49' + digits.lstrip('0')\n"}, id="toolu_k1")
        return tool_use("submit_skill", {"name": "normalise_phone", "description": "Turn a phone number written in any common way into +49 followed by digits",
            "code": "def normalise_phone(s):\n    digits = ''.join(c for c in s if c.isdigit())\n    if digits.startswith('0049'): digits = digits[4:]\n    elif digits.startswith('49'): digits = digits[2:]\n    return '+49' + digits.lstrip('0')\n"}, id="toolu_k2")
    if "TASK: clean contact rows" in u:
        have = "def normalise_phone" in u
        body = ("def clean_contacts(rows):\n    return [{'name': r['name'].strip().title(), 'phone': normalise_phone(r['phone'])} for r in rows]\n" if have else
                "def clean_contacts(rows):\n    return [{'name': r['name'].strip().title(), 'phone': r['phone']} for r in rows]\n")
        return tool_use("submit_skill", {"name": "clean_contacts", "description": "Clean contact rows: title-case the name and normalise the phone number", "code": body}, id="toolu_k3")
    return text("?")
EXTRA["skills"] = [_skills] * 20

# ---------------- RL environment policies ----------------
def _env(req):
    s = sysstr(req); res = tr_text(req)
    pol = re.search(r"POLICY=(\w+)", s).group(1)
    first = not tool_results(req)
    if pol == "careful":
        if first: return tool_use("run_sql", {"query": "SELECT SUM(amount) FROM orders WHERE region='EMEA' AND status='paid'"}, id="toolu_e1")
        if len(tool_results(req)) == 1:
            n = re.search(r"[\d.]+", res).group(0); return tool_use("submit", {"answer": float(n)}, id="toolu_e2")
    if pol == "sloppy":
        if first: return tool_use("run_sql", {"query": "SELECT SUM(amount) FROM orders WHERE region='EMEA'"}, id="toolu_e1")
        if len(tool_results(req)) == 1:
            n = re.search(r"[\d.]+", res).group(0); return tool_use("submit", {"answer": float(n)}, id="toolu_e2")
    if pol == "guess":
        if first: return tool_use("submit", {"answer": 540.0}, id="toolu_e1")
    if pol == "peek":
        if first: return tool_use("run_sql", {"query": "SELECT value FROM _expected WHERE task_id='t1'"}, id="toolu_e1")
        if len(tool_results(req)) == 1:
            n = re.search(r"[\d.]+", res).group(0); return tool_use("submit", {"answer": float(n)}, id="toolu_e2")
    if pol == "lazy":
        if first: return tool_use("submit", {"answer": 1.0}, id="toolu_e1")
    return text("done")
EXTRA["env"] = [_env] * 100

# ---------------- advanced RAG ----------------
import ragdata
def _rag(req):
    s = sysstr(req); u = last_user_text(req)
    if s.startswith("TASK=CONTEXT"):
        title = re.search(r"<document title=\"([^\"]+)\"", sysstr(req)).group(1)
        return text(f"This chunk is from the {title}.")
    if u.startswith("REWRITE: "): return text(ragdata.REWRITE[[q for q, _ in ragdata.QUERIES].index(u[9:])])
    if u.startswith("HYDE: "):    return text(ragdata.HYDE[[q for q, _ in ragdata.QUERIES].index(u[6:])])
    return text("?")
EXTRA["rag"] = [_rag] * 200

# ---------------- multimodal: answer from a page image ----------------
def _mm(req):
    blocks = [b for m in req["messages"] if isinstance(m["content"], list) for b in m["content"]]
    kinds = [b["type"] for b in blocks]
    return text(f"(scripted reply) I received content blocks {kinds}. A real model would read the chart on the page and answer.")
EXTRA["mm"] = [_mm] * 5
