import ast, io, contextlib, os, re, sys
import anthropic

# ---- the course's small shop dataset (same rows as the text-to-SQL topic) ----
customers = [{"customer_id": 1, "name": "Acme", "region": "EMEA"},
             {"customer_id": 2, "name": "Globex", "region": "AMER"},
             {"customer_id": 3, "name": "Initech", "region": "EMEA"}]
orders = [{"order_id": 10, "customer_id": 1, "status": "completed", "amount_eur": 120.0},
          {"order_id": 11, "customer_id": 2, "status": "completed", "amount_eur": 80.0},
          {"order_id": 12, "customer_id": 3, "status": "refunded",  "amount_eur": 50.0},
          {"order_id": 13, "customer_id": 3, "status": "completed", "amount_eur": 200.0},
          {"order_id": 14, "customer_id": 1, "status": "completed", "amount_eur": 40.0}]

# ---- a restricted sandbox: one namespace that lives across tool calls ----
import builtins
SAFE = {n: getattr(builtins, n) for n in ("len", "sum", "min", "max", "sorted", "round", "range", "enumerate", "zip",
        "print", "abs", "float", "int", "str", "list", "dict", "set", "tuple", "any", "all")}

def check_code(code):
    for node in ast.walk(ast.parse(code)):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            raise ValueError("imports are not allowed in this sandbox")
        if isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            raise ValueError("attributes starting with an underscore are not allowed")
        if isinstance(node, ast.Name) and node.id in {"open", "eval", "exec", "compile", "__import__", "globals", "getattr"}:
            raise ValueError(f"the name {node.id} is not allowed")

class Sandbox:
    def __init__(self, **data):
        self.ns = {"__builtins__": SAFE, **data}      # state survives between runs
    def run(self, code):
        buf = io.StringIO()
        try:
            check_code(code)
            with contextlib.redirect_stdout(buf):
                exec(compile(code, "<agent>", "exec"), self.ns)
            return buf.getvalue()[:2000] or "(no output)", False
        except Exception as e:
            return f"{type(e).__name__}: {e}", True

TOOLS = [{"name": "run_python", "description": "Run Python in a sandbox. Variables `orders` and `customers` (lists of dicts) "
          "exist, and variables you set stay for later calls. No imports. Use print to see values.",
          "input_schema": {"type": "object", "properties": {"code": {"type": "string"}}, "required": ["code"]}}]

def analyse(question, scenario):
    client = anthropic.Anthropic(base_url=f"http://127.0.0.1:29011/s/{scenario}", api_key="dummy")
    box = Sandbox(orders=orders, customers=customers)
    messages = [{"role": "user", "content": question}]
    for step in range(1, 7):                              # step cap
        r = client.messages.create(model="claude-sonnet-5-6", max_tokens=1024, tools=TOOLS, messages=messages)
        if r.stop_reason != "tool_use":
            return "".join(b.text for b in r.content if b.type == "text"), box
        messages.append({"role": "assistant", "content": r.content})
        results = []
        for b in r.content:
            if b.type == "tool_use":
                out, is_err = box.run(b.input["code"])
                print(f"step {step}: {'ERROR ' if is_err else ''}{out.strip()[:90]}")
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": out, "is_error": is_err})
        messages.append({"role": "user", "content": results})
    raise RuntimeError("step cap reached")

def verified(reply):
    expected = sum(o["amount_eur"] for o in orders if o["status"] == "completed"
                   and {c["customer_id"]: c["region"] for c in customers}[o["customer_id"]] == "EMEA")
    claimed = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", reply.replace(",", ""))]
    return expected, expected in claimed

for scenario in ("analysis_loop", "analysis_wrong"):
    print("==", scenario)
    reply, box = analyse("What was the revenue from completed EMEA orders?", scenario)
    expected, ok = verified(reply)
    print("reply:", reply); print("independent check:", expected, "-> match" if ok else "-> MISMATCH, do not report")
