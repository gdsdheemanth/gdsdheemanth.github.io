import json, time, collections
import anthropic

# ---- stand-in for Kafka: a plain generator of events (one JSON-like dict per message) ----
def scripted_stream():
    rows = [("e1", 1, "completed", 120.0), ("e2", 2, "completed", 80.0), ("e3", 3, "refunded", 50.0),
            ("e4", 3, "refunded", 65.0), ("e5", 1, "completed", 40.0), ("e4", 3, "refunded", 65.0),  # e4 delivered twice
            ("e6", 2, "completed", 410.0), ("e7", 3, "refunded", 30.0), ("e8", 1, "completed", 95.0)]
    for event_id, customer, status, amount in rows:
        yield {"event_id": event_id, "customer_id": customer, "status": status, "amount_eur": amount}

client = anthropic.Anthropic(base_url="http://127.0.0.1:29011/s/event_agent", api_key="dummy")
PRICE_IN, PRICE_OUT = 3.0, 15.0     # placeholder dollars per million tokens: use your real price page

seen, refunds = set(), collections.Counter()           # state, kept per customer key
stats = {"events": 0, "duplicates": 0, "rule_only": 0, "model_calls": 0, "in_tok": 0, "out_tok": 0, "latency_s": 0.0}

def worth_a_model_call(ev):
    """Cheap rules first: only these cases need judgement."""
    if ev["status"] == "refunded" and refunds[ev["customer_id"]] >= 2:
        return "repeat refunds"
    if ev["status"] == "completed" and ev["amount_eur"] > 300:
        return "large order"
    return None

def ask_claude(ev, why):
    t0 = time.perf_counter()
    r = client.messages.create(model="claude-haiku-5-5", max_tokens=200, messages=[{"role": "user", "content":
        f"Event {json.dumps(ev)}. Reason it was selected: {why}; refunds so far for this customer: {refunds[ev['customer_id']]}. "
        'Reply with JSON only: {"action": "flag" or "hold_for_review", "reason": "..."}'}])
    stats["latency_s"] += time.perf_counter() - t0
    stats["model_calls"] += 1; stats["in_tok"] += r.usage.input_tokens; stats["out_tok"] += r.usage.output_tokens
    return json.loads(r.content[0].text)

for ev in scripted_stream():
    stats["events"] += 1
    if ev["event_id"] in seen:                 # at-least-once delivery: skip repeats
        stats["duplicates"] += 1; continue
    seen.add(ev["event_id"])
    if ev["status"] == "refunded":
        refunds[ev["customer_id"]] += 1
    why = worth_a_model_call(ev)
    if why is None:
        stats["rule_only"] += 1; continue
    print(ev["event_id"], "->", ask_claude(ev, why))

cost = (stats["in_tok"] * PRICE_IN + stats["out_tok"] * PRICE_OUT) / 1e6
print({k: (round(v, 4) if isinstance(v, float) else v) for k, v in stats.items()}, "cost_usd", round(cost, 6))
