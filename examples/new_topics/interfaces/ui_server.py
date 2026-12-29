import json, anthropic
from fastapi import FastAPI
from fastapi.responses import StreamingResponse

app = FastAPI()
client = anthropic.Anthropic()          # ANTHROPIC_BASE_URL points at the scripted server here
MODEL = "claude-sonnet-5-6"
ORDERS = {"A-1042": {"status": "delivered", "amount": 42.5}}
TOOLS = [
    {"name": "get_order_status", "description": "Look up one order.",
     "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}},
    {"name": "refund_order", "description": "Refund one delivered order.",
     "input_schema": {"type": "object", "properties": {"order_id": {"type": "string"}, "reason": {"type": "string"}},
                      "required": ["order_id", "reason"]}},
]
NEEDS_APPROVAL = {"refund_order"}
THREADS = {}                            # threadId -> {"messages": [...], "pending": tool_use block or None}

def run_tool(name, args):
    if name == "get_order_status":
        return json.dumps(ORDERS.get(args["order_id"], "unknown order"))
    return f"refund R-1 issued for {args['order_id']}"

def sse(event):                         # one server-sent event: a line "data: <json>" and a blank line
    return f"data: {json.dumps(event)}\n\n"

@app.post("/agent")
def agent(body: dict):
    thread = THREADS.setdefault(body["threadId"], {"messages": [], "pending": None})
    run_id = f"run-{len(thread['messages'])}"

    def events():
        yield sse({"type": "RUN_STARTED", "threadId": body["threadId"], "runId": run_id})
        msgs = thread["messages"]
        if body.get("resume") and thread["pending"]:            # the person answered the pause
            block, answer = thread["pending"], body["resume"][0]
            thread["pending"] = None
            out = run_tool(block["name"], block["input"]) if answer["approved"] else "The person rejected this call."
            msgs.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": block["id"], "content": out}]})
            yield sse({"type": "TOOL_CALL_RESULT", "messageId": "m-res", "toolCallId": block["id"], "content": out})
        else:
            msgs.append({"role": "user", "content": body["message"]})
        for _ in range(6):                                      # step cap
            with client.messages.stream(model=MODEL, max_tokens=1024, tools=TOOLS, messages=msgs) as stream:
                final = stream.get_final_message()
            msgs.append({"role": "assistant", "content": [b.model_dump(exclude_none=True) for b in final.content]})
            results = []
            for b in final.content:
                if b.type == "text":
                    yield sse({"type": "TEXT_MESSAGE_START", "messageId": final.id, "role": "assistant"})
                    yield sse({"type": "TEXT_MESSAGE_CONTENT", "messageId": final.id, "delta": b.text})
                    yield sse({"type": "TEXT_MESSAGE_END", "messageId": final.id})
                if b.type == "tool_use":
                    yield sse({"type": "TOOL_CALL_START", "toolCallId": b.id, "toolCallName": b.name})
                    yield sse({"type": "TOOL_CALL_ARGS", "toolCallId": b.id, "delta": json.dumps(b.input)})
                    yield sse({"type": "TOOL_CALL_END", "toolCallId": b.id})
                    if b.name in NEEDS_APPROVAL:                # pause: nothing runs until a person answers
                        thread["pending"] = {"id": b.id, "name": b.name, "input": b.input}
                        yield sse({"type": "RUN_FINISHED", "outcome": {"type": "interrupt", "interrupts": [
                            {"id": b.id, "reason": "approval", "toolCallId": b.id}]}})
                        return
                    out = run_tool(b.name, b.input)
                    yield sse({"type": "TOOL_CALL_RESULT", "messageId": f"m-{b.id}", "toolCallId": b.id, "content": out})
                    results.append({"type": "tool_result", "tool_use_id": b.id, "content": out})
            if final.stop_reason != "tool_use":
                break
            msgs.append({"role": "user", "content": results})
        yield sse({"type": "RUN_FINISHED", "outcome": {"type": "success"}})

    return StreamingResponse(events(), media_type="text/event-stream")
