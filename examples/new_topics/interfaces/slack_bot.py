import hmac, hashlib, time, json, anthropic

client = anthropic.Anthropic()
MODEL = "claude-sonnet-5-6"
SIGNING_SECRET = b"test-secret"                       # test value, never a real secret
ROLES = {"U_LEAD": {"refund"}, "U_NEW": set()}       # per-user permissions, looked up by Slack user id
TOOLS = [{"name": "refund_order", "description": "Refund one delivered order.",
          "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}, "reason": {"type": "string"}},
                           "required": ["order_id", "reason"]}}]
THREADS, SEEN, OUTBOX = {}, set(), []                # thread state, event ids already handled, messages "sent"

def verify(headers, raw_body):                       # the v0 scheme from the Slack docs
    ts = headers["X-Slack-Request-Timestamp"]
    if abs(time.time() - int(ts)) > 300:
        return False
    base = b"v0:" + ts.encode() + b":" + raw_body
    want = "v0=" + hmac.new(SIGNING_SECRET, base, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, headers["X-Slack-Signature"])

def post(channel, thread_ts, text):                  # stands in for chat.postMessage; no real call
    OUTBOX.append({"channel": channel, "thread_ts": thread_ts, "text": text})

def run_tool(user, name, args):
    if name == "refund_order" and "refund" not in ROLES.get(user, set()):
        return None                                  # the permission check is in code, not in the prompt
    return f"refund R-1 issued for {args['order_id']}"

def handle(payload):
    ev = payload["event"]
    if payload["event_id"] in SEEN:                  # Slack retries; do the work once
        return "duplicate"
    SEEN.add(payload["event_id"])
    key = (ev["channel"], ev.get("thread_ts", ev["ts"]))   # one conversation per Slack thread
    st = THREADS.setdefault(key, {"messages": [], "human": False})
    if st["human"]:
        return "ignored: a person owns this thread"
    st["messages"].append({"role": "user", "content": ev["text"]})
    for _ in range(4):
        r = client.messages.create(model=MODEL, max_tokens=512, tools=TOOLS, messages=st["messages"])
        st["messages"].append({"role": "assistant", "content": [b.model_dump(exclude_none=True) for b in r.content]})
        if r.stop_reason != "tool_use":
            post(ev["channel"], key[1], r.content[0].text)
            return "replied"
        results = []
        for b in r.content:
            if b.type == "tool_use":
                out = run_tool(ev["user"], b.name, b.input)
                if out is None:                      # denied: hand over to a human and stop
                    st["human"] = True
                    results.append({"type": "tool_result", "tool_use_id": b.id, "is_error": True,
                                    "content": "Not permitted for this user."})
                else:
                    results.append({"type": "tool_result", "tool_use_id": b.id, "content": out})
        st["messages"].append({"role": "user", "content": results})
    return "step cap"

def event(eid, user, ts, text, thread_ts=None):
    ev = {"type": "message", "user": user, "channel": "C1", "ts": ts, "text": text}
    if thread_ts: ev["thread_ts"] = thread_ts
    return {"type": "event_callback", "event_id": eid, "event": ev}

# 1. a signed request is accepted, a tampered one is not
raw = json.dumps(event("Ev1", "U_LEAD", "100.1", "refund A-1042, it arrived damaged")).encode()
ts = str(int(time.time()))
sig = "v0=" + hmac.new(SIGNING_SECRET, b"v0:" + ts.encode() + b":" + raw, hashlib.sha256).hexdigest()
hdr = {"X-Slack-Request-Timestamp": ts, "X-Slack-Signature": sig}
print("signature ok:", verify(hdr, raw), "| tampered:", verify(hdr, raw + b" "))

print(handle(json.loads(raw)))                                                       # lead refunds
print(handle(event("Ev1", "U_LEAD", "100.1", "refund A-1042, it arrived damaged")))  # Slack retry
print(handle(event("Ev2", "U_LEAD", "100.2", "thanks", thread_ts="100.1")))          # same thread
print(handle(event("Ev3", "U_NEW", "200.1", "refund A-1042 please")))                # not allowed
print(handle(event("Ev4", "U_NEW", "200.2", "hello?", thread_ts="200.1")))           # human owns it
post("C1", "200.1", "A person from support will pick this up.")                       # the handover notice
print("messages kept in thread 100.1:", len(THREADS[("C1", "100.1")]["messages"]))
for m in OUTBOX: print(m)
