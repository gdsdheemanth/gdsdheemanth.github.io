import json, os, re, subprocess, sys, tempfile, textwrap
import anthropic
client = anthropic.Anthropic()
MODEL = "claude-sonnet-5-6"
LIB = "skills.json"

SUBMIT = {"name": "submit_skill", "description": "Submit one Python function as a reusable skill.",
          "input_schema": {"type": "object", "required": ["name", "description", "code"],
                           "properties": {"name": {"type": "string"}, "description": {"type": "string"}, "code": {"type": "string"}}}}

# ---------- the library: description, code, and the tests that proved it
def load(): return json.load(open(LIB)) if os.path.exists(LIB) else {}
def save(lib): json.dump(lib, open(LIB, "w"), indent=1)

def tokens(t): return set(re.findall(r"[a-z]+", t.lower()))
def retrieve(task, lib, k=2):
    """Rank skills by word overlap between the task and the skill description. Use embeddings in production."""
    scored = sorted(((len(tokens(task) & tokens(s["description"] + " " + n.replace("_", " "))), n) for n, s in lib.items()), reverse=True)
    return [(n, sc) for sc, n in scored[:k] if sc > 0]

def verify(skill, tests, lib):
    """Run the skill and its tests in a separate process with a timeout (a stand-in for a real sandbox)."""
    prelude = "\n".join(s["code"] for s in lib.values())
    prog = prelude + "\n" + skill["code"] + "\n" + "\n".join(tests) + "\nprint('ALL TESTS PASSED')"
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False) as f: f.write(prog)
    try:
        p = subprocess.run([sys.executable, "-I", f.name], capture_output=True, text=True, timeout=5)
    except subprocess.TimeoutExpired:
        return False, "timeout"
    finally: os.unlink(f.name)
    return p.returncode == 0, (p.stderr.strip().splitlines() or [""])[-1]

def solve(task, tests, max_tries=3):
    lib = load(); shown = retrieve(task, lib)
    print(f"TASK {task!r}: retrieved {shown}")
    context = "\n\n".join(f"# skill {n}: {lib[n]['description']}\n{lib[n]['code']}" for n, _ in shown)
    prompt = f"TASK: {task}\n\nSkills you may call (already verified):\n{context or '(none)'}\n\nSubmit one new function."
    for attempt in range(1, max_tries + 1):
        r = client.messages.create(model=MODEL, max_tokens=800, tools=[SUBMIT], messages=[{"role": "user", "content": prompt}])
        sk = next(b.input for b in r.content if b.type == "tool_use")
        ok, err = verify(sk, tests, lib)
        print(f"  attempt {attempt}: {sk['name']} -> {'pass' if ok else 'FAIL ' + err}")
        if ok:
            lib[sk["name"]] = {"description": sk["description"], "code": sk["code"], "tests": tests, "uses": [n for n, _ in shown if n in sk["code"]]}
            save(lib); return sk["name"]
        prompt += f"\n\nTEST FAILED: {err}\nFix it and submit again."
    print("  gave up; nothing stored")

if os.path.exists(LIB): os.remove(LIB)
solve("normalise phone numbers", ["assert normalise_phone('0151 234-567') == '+49151234567'", "assert normalise_phone('+49 151 234567') == '+49151234567'", "assert normalise_phone('0049151234567') == '+49151234567'"])
solve("clean contact rows: tidy names and normalise phone numbers", ["assert clean_contacts([{'name': ' ana MEYER ', 'phone': '0151 234-567'}]) == [{'name': 'Ana Meyer', 'phone': '+49151234567'}]"])
lib = load()
print("\nlibrary:", {n: {"uses": s["uses"], "tests": len(s["tests"])} for n, s in lib.items()})
print("retrieve('normalise a phone number'):", retrieve("normalise a phone number", lib))
