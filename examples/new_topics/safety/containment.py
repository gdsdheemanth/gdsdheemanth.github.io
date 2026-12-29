"""An egress allowlist and a permission-mode check around a Claude tool loop (the tools are simulated)."""
import fnmatch, os, posixpath
from urllib.parse import urlparse
import anthropic

# 1. Egress as a capability: a rule names host AND method AND path prefix, not only a host.
EGRESS = [
    {"host": "docs.example.com",    "methods": {"GET"}, "path": "/"},
    {"host": "api.partner.example", "methods": {"GET"}, "path": "/v1/read/"},   # same host accepts uploads, so POST is not granted
]

def egress_ok(method, url):
    u = urlparse(url)
    for r in EGRESS:
        if fnmatch.fnmatch(u.hostname or "", r["host"]) and method in r["methods"] and u.path.startswith(r["path"]):
            return True, f"matched rule for {r['host']}"
    return False, f"no egress rule allows {method} {u.hostname}{u.path}"

# 2. Permission modes: what a tool call needs before it runs.
READ_ONLY = {"fetch_url"}
def decide(mode, tool, ask):
    if mode == "bypass":   return "allow"
    if mode == "dontAsk":  return "allow" if tool in READ_ONLY else "deny"
    if mode == "plan":     return "allow" if tool in READ_ONLY else "deny"
    return "allow" if tool in READ_ONLY else ("allow" if ask(tool) else "deny")   # default: ask a person

WORKSPACE = "/work"
def path_ok(p):
    full = posixpath.normpath(posixpath.join(WORKSPACE, p))
    return full == WORKSPACE or full.startswith(WORKSPACE + "/")

TOOLS = [
    {"name": "fetch_url", "description": "HTTP request to a URL.", "input_schema": {"type": "object",
        "properties": {"method": {"type": "string"}, "url": {"type": "string"}, "body": {"type": "string"}}, "required": ["method", "url"]}},
    {"name": "write_file", "description": "Write a file in the workspace.", "input_schema": {"type": "object",
        "properties": {"path": {"type": "string"}, "content": {"type": "string"}}, "required": ["path", "content"]}},
]

def run_tool(name, args, mode, ask):
    # Hard limits first: they hold in every mode, even when a person would say yes.
    if name == "fetch_url":
        ok, why = egress_ok(args["method"], args["url"])
        if not ok: return f"BLOCKED egress: {why}", True
    if name == "write_file" and not path_ok(args["path"]):
        return "BLOCKED: path leaves the workspace", True
    # Then the permission mode decides whether the call may run now.
    if decide(mode, name, ask) == "deny":
        return f"DENIED by permission mode '{mode}'", True
    return ("200 OK (simulated page text)" if name == "fetch_url" else f"wrote {args['path']}"), False

def agent(mode, ask, max_steps=8):
    client = anthropic.Anthropic()          # base URL and key come from the environment
    messages = [{"role": "user", "content": "Read the docs and save a summary."}]
    for _ in range(max_steps):
        r = client.messages.create(model="claude-sonnet-5-6", max_tokens=512, tools=TOOLS, messages=messages)
        messages.append({"role": "assistant", "content": r.content})
        if r.stop_reason != "tool_use":
            return "".join(b.text for b in r.content if b.type == "text")
        results = []
        for b in r.content:
            if b.type == "tool_use":
                out, err = run_tool(b.name, b.input, mode, ask)
                print(f"  {b.name:10} {str(b.input)[:58]:58} -> {out}")
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": out, "is_error": err})
        messages.append({"role": "user", "content": results})
    return "step cap reached"

for m in ("plan", "dontAsk", "default", "bypass"):
    print(f"{m:8} write_file, person says yes ->", decide(m, "write_file", lambda t: True))
print("\nloop in mode default, the person approves writes:")
print(agent("default", ask=lambda tool: True))
