import json, re, os, urllib.request, concurrent.futures as cf
import anthropic

client = anthropic.Anthropic()            # base URL and key come from the environment
LEAD, SUB = "claude-opus-5-6", "claude-sonnet-5-6"

DOCS = {   # an invented document set standing in for your wiki, tickets and runbooks
 "d1": "The nightly orders load runs on Spark and finishes around 04:10. The reporting SLA is 06:00. Late PSP files delayed it twice this quarter.",
 "d2": "A Kafka topic for orders already exists. Streaming ingestion would give freshness under 5 minutes. A Flink job needs two engineers for one quarter.",
 "d3": "The nightly Spark cluster costs 1,800 EUR per month. A 24/7 streaming cluster is estimated at 6,500 EUR per month.",
 "d4": "Late and duplicate events are common in the PSP feed. Streaming needs deduplication by event_id and a watermark of 10 minutes.",
 "d5": "Only the finance dashboard needs data before 06:00. Marketing uses the daily numbers and reads them after 09:00.",
 "d6": "The office move is planned for March. Parking passes are handed out by facilities.",
}
STOP = {"the","a","of","and","for","to","in","is","are","before","by"}
def words(t): return {w for w in re.findall(r"[a-z0-9_]+", t.lower()) if w not in STOP}

def search_docs(query, k=3):
    q = words(query)
    hits = sorted(((len(q & words(t)), i) for i, t in DOCS.items()), reverse=True)
    return [f"[{i}] {DOCS[i]}" for s, i in hits[:k] if s > 0]

SEARCH_TOOL = {"name": "search_docs", "description": "Keyword search over the internal documents. Returns up to 3 passages, each starting with its [id].",
               "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}

def run_subagent(task):
    """A fresh context per subagent: its own system prompt, its own loop, one short findings message back."""
    msgs = [{"role": "user", "content": task}]
    for _ in range(5):                                           # step cap
        r = client.messages.create(model=SUB, max_tokens=1024, system="ROLE=SUBAGENT. Research one task with search_docs. Report findings with [id] on each.",
                                   tools=[SEARCH_TOOL], messages=msgs)
        if r.stop_reason != "tool_use":
            return "".join(b.text for b in r.content if b.type == "text")
        msgs.append({"role": "assistant", "content": r.content})
        out = [{"type": "tool_result", "tool_use_id": b.id, "content": "\n".join(search_docs(**b.input)) or "no hits"}
               for b in r.content if b.type == "tool_use"]
        msgs.append({"role": "user", "content": out})
    return "step cap reached"

LEAD_TOOLS = [
  {"name": "save_plan", "description": "Write the research plan to external memory.", "input_schema": {"type": "object", "properties": {"plan": {"type": "array", "items": {"type": "string"}}}, "required": ["plan"]}},
  {"name": "spawn_subagent", "description": "Run a research subagent on one self-contained task. Several calls in one turn run in parallel.", "input_schema": {"type": "object", "properties": {"task": {"type": "string"}}, "required": ["task"]}}]

def lead(question):
    msgs = [{"role": "user", "content": question}]
    while True:
        r = client.messages.create(model=LEAD, max_tokens=2048, system="ROLE=LEAD. Plan, save the plan, delegate, then write a report with [id] after every claim.",
                                   tools=LEAD_TOOLS, messages=msgs)
        if r.stop_reason != "tool_use":
            return "".join(b.text for b in r.content if b.type == "text")
        msgs.append({"role": "assistant", "content": r.content})
        calls = [b for b in r.content if b.type == "tool_use"]
        def run(b):
            if b.name == "save_plan":
                json.dump(b.input["plan"], open("plan.json", "w")); return "plan saved"
            print("  subagent starts:", b.input["task"])
            return run_subagent(b.input["task"])
        with cf.ThreadPoolExecutor(max_workers=4) as pool:     # parallel tool calls
            results = list(pool.map(run, calls))
        msgs.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": b.id, "content": res} for b, res in zip(calls, results)]})

def check_citations(report):
    verdicts = []
    for line in report.splitlines():
        ids = re.findall(r"\[(d\d)\]", line)
        if not ids: continue
        claim = re.sub(r"\[d\d\]", "", line).strip("- .")
        src = " ".join(DOCS.get(i, "") for i in ids) or "(missing)"
        if any(i not in DOCS for i in ids):                      # code check first: does the id exist?
            verdicts.append((claim, False, "cited id does not exist")); continue
        r = client.messages.create(model=SUB, max_tokens=200, system="ROLE=CHECKER. Say whether the source supports the claim.",
                                   messages=[{"role": "user", "content": f"CLAIM: {claim}\nSOURCE: {src}"}])
        v = json.loads(r.content[0].text); verdicts.append((claim, v["supported"], v["why"]))
    return verdicts

if __name__ == "__main__":
    q = "Should we replace the nightly orders batch load with streaming ingestion? Cover cost and data quality."
    report = lead(q)
    print("plan on disk:", json.load(open("plan.json")))
    print("\nREPORT\n" + report + "\n\nCITATION CHECK")
    for claim, ok, why in check_citations(report):
        print(("ok   " if ok else "DROP ") + claim[:60].ljust(60), "|", why)
    log = json.load(urllib.request.urlopen(os.environ["ANTHROPIC_BASE_URL"].rsplit("/s/", 1)[0] + "/_log"))   # the scripted server's request log
    print("\nmodel calls:", len([r for r in log if r["index"] is not None]))
