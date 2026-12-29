"""Teaching model of an agentic checkout: a mock merchant API, a human approval step and a signed
spending mandate that the merchant verifies. Not any vendor's wire format and no real payment."""
import base64, json, os, sys, time
import anthropic
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

def canon(d): return json.dumps(d, sort_keys=True, separators=(",", ":")).encode()

# ---- the user's side: a trusted surface signs a mandate with a throwaway key ----
user_sk = Ed25519PrivateKey.generate()
USER_PK = user_sk.public_key()          # the merchant is assumed to hold this (registered at sign-up)

def human_approves(summary: str) -> bool:
    answer = os.environ.get("APPROVAL", "approve")      # scripted stand-in for a button on a trusted screen
    print(f"  [human] {summary} -> {answer}")
    return answer == "approve"

def sign_mandate(checkout: dict):
    """Called only after a human said yes. Binds the mandate to one checkout, one merchant and a limit."""
    body = {"merchant_id": "merchant_demo", "checkout_id": checkout["id"],
            "max_amount": checkout["total"], "currency": checkout["currency"],
            "expires_at": int(time.time()) + 300}
    return {"body": body, "sig": base64.b64encode(user_sk.sign(canon(body))).decode()}

# ---- the merchant's side: tiny stand-in for POST /checkout_sessions and /complete ----
CATALOG = {"book-de-1": {"name": "Data Engineering Book", "unit": 3190}}     # minor units (cents)
SESSIONS, ORDERS, SEEN_KEYS = {}, {}, {}

def merchant(method, path, body, idem_key=None):
    if method == "POST" and path == "/checkout_sessions":
        item = CATALOG[body["item_id"]]
        sid = f"cs_{len(SESSIONS)+1:03d}"
        SESSIONS[sid] = {"id": sid, "status": "ready_for_payment", "currency": "EUR",
                         "total": item["unit"] * body["quantity"], "name": item["name"]}
        return 201, SESSIONS[sid]
    if method == "POST" and path.endswith("/complete"):
        if idem_key in SEEN_KEYS: return 200, SEEN_KEYS[idem_key]          # same key, same answer
        s = SESSIONS[path.split("/")[2]]
        m = body["mandate"]; b = m["body"]
        try: USER_PK.verify(base64.b64decode(m["sig"]), canon(b))
        except InvalidSignature: return 403, {"error": "mandate signature invalid"}
        checks = [(b["merchant_id"] == "merchant_demo", "mandate is for another merchant"),
                  (b["checkout_id"] == s["id"], "mandate is for another checkout"),
                  (b["currency"] == s["currency"], "currency differs from the mandate"),
                  (time.time() < b["expires_at"], "mandate expired"),
                  (s["total"] <= b["max_amount"], f"total {s['total']} is over the mandate limit {b['max_amount']}")]
        for ok, why in checks:
            if not ok: return 402, {"error": why}
        oid = f"ord_{len(ORDERS)+1:03d}"; ORDERS[oid] = s["id"]; s["status"] = "completed"
        r = {"order_id": oid, "status": "completed", "charged": s["total"]}
        SEEN_KEYS[idem_key] = r; return 200, r

# ---- the agent's tools: they cannot sign; only the human step can make a mandate ----
PENDING = {}
def run_tool(name, a):
    if name == "search_products":
        return {"results": [{"item_id": k, "name": v["name"], "unit_price": v["unit"]} for k, v in CATALOG.items()]}
    if name == "create_checkout":
        code, s = merchant("POST", "/checkout_sessions", a); PENDING[s["id"]] = s; return s
    if name == "complete_checkout":
        s = PENDING[a["checkout_id"]]
        if not human_approves(f"Pay EUR {s['total']/100:.2f} to merchant_demo for '{s['name']}'?"):
            return {"error": "the person did not approve"}
        mandate = sign_mandate(s)
        if os.environ.get("PRICE_CHANGE"): s["total"] += 6380       # the merchant changes the cart after approval
        code, r = merchant("POST", f"/checkout_sessions/{s['id']}/complete", {"mandate": mandate},
                           idem_key=f"idem-{s['id']}")
        return {"http": code, **r}

TOOLS = [{"name": n, "description": d, "input_schema": {"type": "object", "properties": p, "required": list(p)}}
         for n, d, p in [("search_products", "Search the merchant catalog.", {"query": {"type": "string"}}),
                         ("create_checkout", "Open a checkout for an item.", {"item_id": {"type": "string"}, "quantity": {"type": "integer"}}),
                         ("complete_checkout", "Ask the person to approve, then pay.", {"checkout_id": {"type": "string"}})]]

client = anthropic.Anthropic()
msgs = [{"role": "user", "content": "Buy me the data engineering book."}]
while True:
    r = client.messages.create(model="claude-sonnet-5-6", max_tokens=1024, tools=TOOLS, messages=msgs)
    msgs.append({"role": "assistant", "content": r.content})
    uses = [b for b in r.content if b.type == "tool_use"]
    if not uses: print("agent:", r.content[0].text); break
    out = []
    for u in uses:
        res = run_tool(u.name, u.input); print(f"tool {u.name}{json.dumps(u.input)} -> {json.dumps(res)}")
        out.append({"type": "tool_result", "tool_use_id": u.id, "content": json.dumps(res)})
    msgs.append({"role": "user", "content": out})

if os.environ.get("CHECKS"):
    print("-- merchant-side checks, run directly --")
    s = SESSIONS["cs_001"]; good = sign_mandate(dict(s, total=s["total"]))
    bad = json.loads(json.dumps(good)); bad["body"]["max_amount"] = 999999
    other = sign_mandate(dict(s, id="cs_999"))
    old = sign_mandate(s); old["body"]["expires_at"] -= 1000   # edited after signing, so also invalid
    for label, m in [("edited limit", bad), ("other checkout", other), ("edited expiry", old)]:
        print(f"{label:15}:", merchant("POST", "/checkout_sessions/cs_001/complete", {"mandate": m}, idem_key="k-"+label))
    print("retry same key :", merchant("POST", "/checkout_sessions/cs_001/complete", {"mandate": good}, idem_key="idem-cs_001"))
