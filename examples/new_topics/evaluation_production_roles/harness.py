import json, os, tempfile, anthropic

cl = anthropic.Anthropic(base_url="http://127.0.0.1:29211/s/harness", api_key="dummy")
MODEL = "claude-sonnet-5-6"
TABLES = ["customers", "orders", "payments", "shipments", "returns", "reviews"]
WORK = tempfile.mkdtemp(); PROGRESS = os.path.join(WORK, "progress.json")
TOOLS = [{"name": "migrate_table", "description": "Copy one table to the new warehouse and check row counts.",
          "input_schema": {"type": "object", "properties": {"table": {"type": "string"}}, "required": ["table"]}}]

# ---------- the progress file: the only memory that survives a crash or a fresh session ----------
def load_progress():
    if os.path.exists(PROGRESS): return json.load(open(PROGRESS))
    return {"done": [], "notes": "", "session": 0}              # an "initializer" session would create this and the todo list
def save_progress(p): json.dump(p, open(PROGRESS + ".tmp", "w")); os.replace(PROGRESS + ".tmp", PROGRESS)   # atomic write

def system_prompt(p):
    todo = "\n".join(f"TODO: {t}" for t in TABLES if t not in p["done"])
    return f"You migrate tables one at a time.\nDONE: {', '.join(p['done']) or 'nothing'}\nNOTES: {p['notes']}\n{todo}"

def size(messages): return len(json.dumps(messages, default=str))     # crude token proxy: characters

def compact(messages, p):
    """Replace the whole transcript with a summary the model wrote, and keep the notes in the progress file."""
    r = cl.messages.create(model=MODEL, max_tokens=300, system=system_prompt(p),
                           messages=messages + [{"role": "user", "content": "SUMMARISE the work so far in two sentences."}])
    p["notes"] = r.content[0].text; save_progress(p)
    return [{"role": "user", "content": "Continue. Summary of earlier work: " + p["notes"]}]

def session(max_steps, limit_chars=1500):
    p = load_progress(); p["session"] += 1; save_progress(p)
    messages = [{"role": "user", "content": "Migrate the remaining tables."}]
    for step in range(max_steps):
        if size(messages) > limit_chars:
            messages = compact(messages, p); print(f"  session {p['session']} step {step}: compacted to {size(messages)} chars")
        r = cl.messages.create(model=MODEL, max_tokens=300, system=system_prompt(p), tools=TOOLS, messages=messages)
        messages.append({"role": "assistant", "content": r.content})
        if r.stop_reason != "tool_use":
            print(f"  session {p['session']} ends: {r.content[0].text}"); return p
        results = []
        for b in r.content:
            if b.type == "tool_use":
                p["done"].append(b.input["table"]); save_progress(p)        # write BEFORE moving on
                print(f"  session {p['session']} step {step}: migrated {b.input['table']}")
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": f"{b.input['table']}: 100000 rows copied, counts match"})
        messages.append({"role": "user", "content": results})
    print(f"  session {p['session']} killed after {max_steps} steps (budget or crash)")

print("session A (dies after 3 steps):"); session(3)
print("progress file on disk:", open(PROGRESS).read())
print("session B (fresh context, starts from the file):"); session(20, limit_chars=700)
print("final:", load_progress()["done"])
