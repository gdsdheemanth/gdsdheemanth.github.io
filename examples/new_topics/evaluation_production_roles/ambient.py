import json, queue, anthropic

cl = anthropic.Anthropic(base_url="http://127.0.0.1:29211/s/ambient", api_key="dummy")
MODEL = "claude-sonnet-5-6"
TOOLS = [{"name": "get_run_status", "description": "Status of a pipeline run.",
          "input_schema": {"type": "object", "properties": {"dag": {"type": "string"}}, "required": ["dag"]}}]

def get_run_status(dag): return json.dumps({"dag": dag, "state": "waiting", "reason": "input file not found"})

INBOX = []                                                   # stands in for Slack, email or an agent inbox UI
def notify(mode, event_id, text): INBOX.append({"mode": mode, "event": event_id, "text": text})

def run_agent(prompt):
    messages = [{"role": "user", "content": prompt}]
    for _ in range(5):                                       # step limit
        r = cl.messages.create(model=MODEL, max_tokens=300, system="You watch data pipelines. Be brief.", tools=TOOLS, messages=messages)
        messages.append({"role": "assistant", "content": r.content})
        if r.stop_reason != "tool_use": return "".join(b.text for b in r.content if b.type == "text")
        messages.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": b.id, "content": get_run_status(**b.input)}
                                                     for b in r.content if b.type == "tool_use"]})
    return "stopped: step limit"

# ---------- the queue: events carry an id so a redelivery is not handled twice ----------
events, seen = queue.Queue(), set()
def handle(ev):
    if ev["id"] in seen: print(f"  skip duplicate {ev['id']}"); return
    seen.add(ev["id"])
    answer = run_agent(f"Event: late file for orders_daily ({ev['detail']}). What should happen?")
    notify("review", ev["id"], answer)                       # a person approves the suggested re-run

# ---------- a cron-style scheduler on a fake clock (minutes since midnight), no sleeping ----------
class Scheduler:
    def __init__(self): self.jobs = []
    def every(self, minutes, fn, name): self.jobs.append((minutes, fn, name))
    def tick(self, now):
        for minutes, fn, name in self.jobs:
            if now > 0 and now % minutes == 0:
                if name != "poll queue" or not events.empty(): print(f"t={now:4d} min  job {name}")
                fn()

def drain():
    while not events.empty(): handle(events.get())
def digest(): notify("notify", "digest", run_agent("Write the nightly digest line."))

sched = Scheduler()
sched.every(15, drain, "poll queue")                         # a webhook would put events on the queue at any time
sched.every(1440, digest, "nightly digest")
events.put({"id": "evt-1", "detail": "expected 02:00, now 02:20"})
events.put({"id": "evt-1", "detail": "expected 02:00, now 02:20"})   # the same webhook delivered twice
for now in range(0, 1441, 15): sched.tick(now)
for m in INBOX: print(m)
