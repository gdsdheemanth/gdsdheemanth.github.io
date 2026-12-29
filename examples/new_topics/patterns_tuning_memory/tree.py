import ast, json, random, itertools
from fractions import Fraction
from concurrent.futures import ThreadPoolExecutor
import anthropic
client = anthropic.Anthropic(max_retries=3)
MODEL = "claude-sonnet-5-6"
calls = 0
def ask(prompt):
    global calls; calls += 1
    return client.messages.create(model=MODEL, max_tokens=60, messages=[{"role": "user", "content": prompt}]).content[0].text

# ---- the verifier is plain code: parse safely, use each number once, equal 24 exactly
def verify(expr, nums):
    try:
        tree = ast.parse(expr, mode="eval"); used = []
        def ev(n):
            if isinstance(n, ast.Constant): used.append(n.value); return Fraction(n.value)
            if isinstance(n, ast.BinOp):
                a, b = ev(n.left), ev(n.right)
                if isinstance(n.op, ast.Add): return a + b
                if isinstance(n.op, ast.Sub): return a - b
                if isinstance(n.op, ast.Mult): return a * b
                if isinstance(n.op, ast.Div): return a / b
            raise ValueError("not allowed")
        return ev(tree.body) == 24 and sorted(used) == sorted(nums)
    except Exception:
        return False

rng = random.Random(7)
PUZZLES = [sorted(rng.randint(1, 13) for _ in range(4)) for _ in range(40)]

def best_of(nums, n):
    """n independent whole answers, the verifier keeps one that passes"""
    for k in range(n):
        if verify(ask(f"SOLVE nums={nums} sample={k}"), nums): return True
    return False

def fmt(state): return json.dumps([str(x) for x in state])

def beam(nums, width=3, branch=4):
    """expand each kept state with `branch` proposed steps, judge every new state, keep the best `width`"""
    states = [[Fraction(x) for x in nums]]
    for _ in range(len(nums) - 1):
        cand = []
        for s in states:
            for k in range(branch):
                st = json.loads(ask(f"STEP nums={fmt(s)} sample={k}"))
                i, j, op = st["i"], st["j"], st["op"]; a, b = s[i], s[j]
                v = {"+": a + b, "-": a - b, "*": a * b, "/": a / b if b else None}[op]
                if v is None: continue
                nxt = [x for q, x in enumerate(s) if q not in (i, j)] + [v]
                if nxt not in cand: cand.append(nxt)
        scored = [(0 if len(c) == 1 and c[0] == 24 else 1 if ask(f"VALUE nums={fmt(c)}") == "sure" else 2, c) for c in cand if len(c) > 1 or c[0] == 24]
        states = [c for _, c in sorted(scored, key=lambda t: t[0])[:width]]
        if not states: return False
    return any(len(s) == 1 and s[0] == 24 for s in states)

def run(label, fn):
    global calls; calls = 0
    with ThreadPoolExecutor(3) as pool: solved = sum(pool.map(fn, PUZZLES))
    print(f"{label:28} solved {solved:2}/{len(PUZZLES)}   model calls {calls:4}   calls per solved puzzle {calls / max(solved, 1):5.1f}")

for n in (1, 4, 16): run(f"best-of-{n}", lambda p, n=n: best_of(p, n))
run("beam (width 3, 4 per state)", beam)
