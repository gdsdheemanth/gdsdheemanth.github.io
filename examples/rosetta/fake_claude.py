"""A scripted local server that speaks the Anthropic Messages API.

Every framework's real client library talks to it through a base URL, so no key and no paid call
is needed.  A scenario is a list in scenarios.py; item i answers the i-th call of that scenario.
An item is either a response dict (see msg/tool_use/text helpers) or a function f(request) -> dict.

Use:
    python3 fake_claude.py            # serve on 127.0.0.1:8799
    ANTHROPIC_BASE_URL=http://127.0.0.1:8799/s/support_refund ANTHROPIC_API_KEY=dummy python3 yourscript.py

or in a test:
    from fake_claude import FakeClaude
    with FakeClaude() as fc:
        os.environ["ANTHROPIC_BASE_URL"] = fc.url("support_refund")
        ...
        assert [r["body"]["model"] for r in fc.log] ...

The scenario is the first path segment after /s/.  Requests to /s/<name>/v1/messages with
"stream": true get server-sent events built from the same scripted message.
Requests that are not real agent turns (max_tokens <= 1, or a model name containing "haiku"
that is not the scripted one) get a plain reply and do not use up a script item.
Endpoints: POST /s/<name>/v1/messages, POST .../v1/messages/count_tokens, GET /_log, POST /_reset.
"""
import json, threading, itertools
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

_ids = itertools.count(1)

def msg(content, stop_reason="end_turn", model="claude-sonnet-5-6", usage=None):
    return {"id": f"msg_fake{next(_ids):04d}", "type": "message", "role": "assistant", "model": model,
            "content": content, "stop_reason": stop_reason, "stop_sequence": None,
            "usage": usage or {"input_tokens": 25, "output_tokens": 12}}

def text(t):
    return msg([{"type": "text", "text": t}])

def tool_use(name, input, id=None, preamble=None):
    blocks = ([{"type": "text", "text": preamble}] if preamble else [])
    blocks.append({"type": "tool_use", "id": id or f"toolu_{next(_ids):04d}", "name": name, "input": input})
    return msg(blocks, "tool_use")

def last_user_text(req):
    """Text of the last user message (string content or text blocks)."""
    for m in reversed(req["messages"]):
        if m["role"] == "user":
            c = m["content"]
            if isinstance(c, str): return c
            return " ".join(b.get("text", "") for b in c if b.get("type") == "text")
    return ""

def tool_results(req):
    out = []
    for m in req["messages"]:
        if m["role"] == "user" and isinstance(m["content"], list):
            out += [b for b in m["content"] if b.get("type") == "tool_result"]
    return out

def all_text(req):
    return json.dumps(req["messages"])

def sse(message):
    """Turn a scripted message into the Anthropic streaming event sequence."""
    ev = []
    start = dict(message); start["content"] = []; start["stop_reason"] = None
    start["usage"] = {"input_tokens": message["usage"]["input_tokens"], "output_tokens": 1}
    ev.append(("message_start", {"type": "message_start", "message": start}))
    for i, b in enumerate(message["content"]):
        if b["type"] == "text":
            ev.append(("content_block_start", {"type": "content_block_start", "index": i, "content_block": {"type": "text", "text": ""}}))
            t = b["text"]; step = max(1, len(t) // 3 + 1)
            for k in range(0, len(t), step):
                ev.append(("content_block_delta", {"type": "content_block_delta", "index": i, "delta": {"type": "text_delta", "text": t[k:k + step]}}))
        else:
            ev.append(("content_block_start", {"type": "content_block_start", "index": i, "content_block": {"type": "tool_use", "id": b["id"], "name": b["name"], "input": {}}}))
            j = json.dumps(b["input"]); step = max(1, len(j) // 2 + 1)
            for k in range(0, len(j), step):
                ev.append(("content_block_delta", {"type": "content_block_delta", "index": i, "delta": {"type": "input_json_delta", "partial_json": j[k:k + step]}}))
        ev.append(("content_block_stop", {"type": "content_block_stop", "index": i}))
    ev.append(("message_delta", {"type": "message_delta", "delta": {"stop_reason": message["stop_reason"], "stop_sequence": None},
                                 "usage": {"output_tokens": message["usage"]["output_tokens"]}}))
    ev.append(("message_stop", {"type": "message_stop"}))
    return "".join(f"event: {n}\ndata: {json.dumps(d)}\n\n" for n, d in ev).encode()


def _resolve_tool_names(reply, req):
    """A real model can only call tools it was offered. Frameworks rename tools (an MCP prefix such as
    mcp__support__get_order_status), so map a scripted name to the offered tool whose name ends with it."""
    offered = [t.get("name", "") for t in req.get("tools", [])]
    reply = json.loads(json.dumps(reply))
    for b in reply["content"]:
        if b["type"] == "tool_use" and b["name"] not in offered:
            for n in offered:
                if n.endswith("__" + b["name"]) or n.endswith("_" + b["name"]) or n.endswith("." + b["name"]):
                    b["name"] = n; break
    return reply


class _State:
    def __init__(self):
        self.lock = threading.Lock(); self.counts = {}; self.log = []

    def reset(self):
        with self.lock: self.counts.clear(); self.log.clear()


def make_handler(state):
    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def log_message(self, *a): pass

        def _send(self, code, body, ctype="application/json"):
            self.send_response(code); self.send_header("content-type", ctype)
            self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)

        def do_GET(self):
            if self.path == "/_log": return self._send(200, json.dumps(state.log).encode())
            if self.path.split("?")[0].endswith("/v1/models"):
                return self._send(200, json.dumps({"data": [], "has_more": False, "first_id": None, "last_id": None}).encode())
            self._send(404, b'{"error":"not found"}')

        def do_POST(self):
            n = int(self.headers.get("content-length") or 0)
            raw = self.rfile.read(n) if n else b""
            if self.path == "/_reset":
                state.reset(); return self._send(200, b"{}")
            try: req = json.loads(raw or b"{}")
            except Exception: req = {}
            parts = self.path.split("?")[0].strip("/").split("/")
            name = parts[1] if len(parts) > 1 and parts[0] == "s" else "default"
            tail = "/" + "/".join(parts[2:] if parts[0] == "s" else parts)
            if tail.endswith("/count_tokens"):
                return self._send(200, b'{"input_tokens": 25}')
            if not tail.endswith("/v1/messages"):
                return self._send(404, json.dumps({"type": "error", "error": {"type": "not_found_error", "message": tail}}).encode())
            import scenarios
            script = scenarios.SCENARIOS.get(name)
            side = req.get("max_tokens", 99) <= 1
            with state.lock:
                if side or script is None:
                    idx = None
                else:
                    idx = state.counts.get(name, 0); state.counts[name] = idx + 1
                hdr = {k.lower(): v for k, v in self.headers.items() if k.lower() not in ("x-api-key", "authorization")}
                state.log.append({"scenario": name, "index": idx, "path": tail, "headers": hdr, "body": req})
            if script is None:
                err = {"type": "error", "error": {"type": "not_found_error", "message": f"no scenario {name}"}}
                return self._send(404, json.dumps(err).encode())
            if idx is None:
                reply = text("ok")
            elif idx >= len(script):
                err = {"type": "error", "error": {"type": "api_error", "message": f"scenario {name} has only {len(script)} responses, call {idx} unexpected"}}
                return self._send(500, json.dumps(err).encode())
            else:
                item = script[idx]
                reply = item(req) if callable(item) else item
            reply = _resolve_tool_names(reply, req)
            reply["model"] = req.get("model", reply["model"])
            if req.get("stream"): return self._send(200, sse(reply), "text/event-stream")
            self._send(200, json.dumps(reply).encode())
    return H


class FakeClaude:
    """In-process server for tests: `with FakeClaude() as fc:`; fc.url(name); fc.log; fc.calls(name)."""
    def __init__(self, port=0):
        self.state = _State()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", port), make_handler(self.state))
        self.port = self.httpd.server_address[1]
    def __enter__(self):
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start(); return self
    def __exit__(self, *a): self.httpd.shutdown()
    def url(self, scenario="default"): return f"http://127.0.0.1:{self.port}/s/{scenario}"
    @property
    def log(self): return self.state.log
    def calls(self, scenario=None): return [r for r in self.log if r["index"] is not None and (scenario is None or r["scenario"] == scenario)]
    def reset(self): self.state.reset()

if __name__ == "__main__":
    import scenarios
    import os; fc = FakeClaude(int(os.environ.get("PORT", 8799)))
    print("fake Claude on http://127.0.0.1:8799  scenarios:", ", ".join(scenarios.SCENARIOS))
    fc.httpd.serve_forever()
