import json, hashlib, anthropic

cl = anthropic.Anthropic(base_url="http://127.0.0.1:29211/s/release_eval", api_key="dummy")
MODEL = "claude-haiku-5-5"

# ---------- a tiny prompt registry: immutable versions + movable aliases ----------
class Registry:
    def __init__(self): self.versions = {}; self.aliases = {}; self.history = []
    def register(self, name, text):
        v = len([k for k in self.versions if k[0] == name]) + 1
        self.versions[(name, v)] = text; return v                 # a version never changes after this
    def set_alias(self, name, alias, version):
        self.aliases[(name, alias)] = version; self.history.append((alias, version))
    def load(self, name, alias): return self.aliases[(name, alias)], self.versions[(name, self.aliases[(name, alias)])]

# ---------- the eval gate: run the candidate prompt over a frozen set and score it ----------
CASES = [("I want a refund", "refund"), ("refund my order please", "refund"), ("where is my parcel", "shipping"),
         ("parcel is late", "shipping")] * 3
def score(prompt):
    ok = 0
    for q, want in CASES:
        out = cl.messages.create(model=MODEL, max_tokens=50, system=prompt, messages=[{"role": "user", "content": q}]).content[0].text
        try: ok += json.loads(out)["category"] == want
        except Exception: pass                                      # invalid JSON counts as a failure
    return ok / len(CASES)

def gate(reg, name, candidate_v, baseline_v, min_score=0.9):
    cand, base = score(reg.versions[(name, candidate_v)]), score(reg.versions[(name, baseline_v)])
    passed = cand >= min_score and cand >= base                    # absolute floor AND no regression
    print(f"  gate v{candidate_v}: score {cand:.2f} vs baseline v{baseline_v} {base:.2f} -> {'PASS' if passed else 'BLOCK'}")
    return passed

# ---------- routing: stable canary split by user id (the same user always gets the same version) ----------
def pick_alias(user_id, canary_pct):
    bucket = int(hashlib.sha256(user_id.encode()).hexdigest(), 16) % 100
    return "canary" if bucket < canary_pct else "production"

reg = Registry(); N = "ticket-router"
v1 = reg.register(N, "RETURN JSON like {\"category\": \"refund\"|\"shipping\"} for the ticket.")
reg.set_alias(N, "production", v1)
v2 = reg.register(N, "RETURN JSON like {\"category\": \"refund\"|\"shipping\"}. Pick refund only if money is mentioned.")
v3 = reg.register(N, "Be terse. Reply with one word.")
print("registered versions:", v1, v2, v3)

print("candidate v3:"); 
if gate(reg, N, v3, v1): reg.set_alias(N, "canary", v3)
print("candidate v2:")
if gate(reg, N, v2, v1): reg.set_alias(N, "canary", v2)

users = [f"user{i}" for i in range(1000)]
for pct in (5, 25, 100):
    share = sum(pick_alias(u, pct) == "canary" for u in users) / len(users)
    print(f"  canary at {pct}%: {share:.1%} of 1000 users get v{reg.load(N, 'canary')[0]}")

# live metric for the canary (a number you would take from traces); the rollback rule is code, not a meeting
live_error_rate = {"production": 0.01, "canary": 0.09}
if live_error_rate["canary"] > 2 * live_error_rate["production"] + 0.02:
    reg.set_alias(N, "canary", reg.load(N, "production")[0])      # roll back = move the alias, nothing is deleted
    print("rollback: canary alias moved back to v%d" % reg.load(N, "canary")[0])
else:
    reg.set_alias(N, "production", reg.load(N, "canary")[0]); print("promoted")
print("alias history:", reg.history)
