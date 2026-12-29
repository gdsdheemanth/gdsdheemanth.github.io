This section is for the reader who has built an agent that works in a terminal or a notebook and now has to put it in front of people. It assumes the agent loop from [Tool use and function calling](#tools), the AG-UI paragraph in [Model Context Protocol and agent interoperability](#mcp) and the cost and trust ideas in [More frameworks, cloud agent platforms and low-code builders](#agentbuilders). The earlier sections are about what the agent does inside. This one is about the surface around it: the web page that shows its work, the chat app where people already talk, the no-code builders that need no code at all, and the phone, the gadget or the thermostat where the agent runs next to the thing it controls.

**What you will be able to do afterwards**

- Say what generative UI is, name the main open front-end libraries and what each one gives you, and stream an agent's work to a screen with an approval pause.
- Put an agent behind a chat channel with the checks that matter: a verified sender, one conversation per thread, a permission check in code and a clean handover to a person.
- Explain what Claude Projects, custom GPTs and Gemini Gems are, where they stop, and when to build an agent instead.
- Describe what changes when the model runs on the device, and when a request should go to the cloud instead.
- Design the tool layer for a physical system, with limits, rate limits, a dry run and a human override, and test it against a simulation.

**What was checked, and what was not.** Product pages in this area change quickly and some products named here are being retired. Every product fact in this section comes from an official page that was opened and read on 2026-12-29, and each topic says in one sentence where the page was thin or could not be read. Where a page did not say, the text says so instead of filling the gap. The three code examples were run against a small scripted server that speaks the Anthropic Messages API (see the tip in each topic); no key was used and no paid call was made.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Interfaces and channels

The first group is about where users meet the agent. A web front-end can show far more than text: tool cards, forms, charts, a button that approves a refund. A chat platform such as Slack or WhatsApp brings the agent to where people already are, at the price of someone else's rules about identity, threads, retries and rate limits. And a no-code builder lets a person make a useful assistant without writing code, which is the right answer more often than engineers like to admit. The three topics go from the most control to the least.

### Generative UI and agent front-ends

::: plain
A chat bubble can only show words. But an agent that looks up an order, finds a refund and needs a yes from a person wants to show a card with the order, and two buttons. Generative UI means the agent chooses what to show and the screen draws it with real components, not only text. The streaming part is the same idea as a live sports ticker: the page does not wait for the whole answer, it receives small events and draws each one as it comes.
:::

**Three ways to put something on a screen.** The first is text, which every model does. The second is a component your own front-end already has, such as an order card. The agent does not write HTML. It calls a tool with a name and arguments, and your code maps that call to a component and passes the arguments in as properties. CopilotKit documents this as the simplest form of generative UI: `useComponent({ name, description, parameters, render })` registers a React component, CopilotKit exposes it to the agent as a tool, and the tool arguments arrive as typed props. The `parameters` field takes a Zod schema, and without it the model has no arguments to fill in. The same docs describe a second kind, tool rendering, which wraps a real backend tool in custom UI so the user can see the call happen (`useRenderToolCall()` in a headless chat, or `CopilotChatToolCallsView` for the tool calls of an assistant message). A tool registered with `useFrontendTool` reaches the model by name in the same way.

The third way is an **MCP App**. The Model Context Protocol docs describe it as an extension in which a tool declares a `_meta.ui.resourceUri` pointing to a `ui://` resource, the host fetches that HTML, and the host renders it in a sandboxed iframe inside the conversation. The app and the host talk over `postMessage` using a JSON-RPC dialect, the app can call tools on the server, and the sandbox stops it reading the parent page or its cookies. Host support varies by client, so check the client matrix before relying on it. The MCP side is covered in [Model Context Protocol and agent interoperability](#mcp).

[[fig:interfaces_genui]]

**The libraries.** Four projects came up in the sources, and they overlap less than their names suggest.

| Project | What the docs say it is | Runs against |
|---|---|---|
| CopilotKit | Chat, generative UI and human approvals for your frontend; also shared state and threads. Frontends: React, Vue, Angular, React Native | A long list of agent frameworks, including LangChain (LangGraph), Google ADK, OpenAI Agents SDK, Claude Agent SDK, Microsoft Agent Framework and PydanticAI |
| assistant-ui | A library for AI chat interfaces: editable thread and composer components plus a runtime for streaming, tool calls, attachments and thread history. Surfaces: React, React Native, React Ink (terminal), Vue, Solid, Svelte | AI SDK, LangGraph, AG-UI, Google ADK, A2A, LangChain, or your own server |
| AI SDK UI | Framework-agnostic hooks `useChat`, `useCompletion` and `useObject`, shipped as `@ai-sdk/react`, `@ai-sdk/vue` and others. AI SDK Core is the server side (`streamText`, `generateText`) | Models through AI SDK Core |
| ChatKit (OpenAI) | An embeddable chat UI with file attachments, interactive widgets and tool calls | Your own server using the ChatKit Python SDK, with an agent built on the Agents SDK |

ChatKit is embedded with the `ChatKit` component and `useChatKit` hook from `@openai/chatkit-react`, with `api.url` set to your server endpoint. The docs are firm about the server side: keep the OpenAI key on the server, authenticate every user, and restrict access to their threads and files. The ChatKit page also says Agent Builder shuts down on November 30, 2026, ChatKit itself remains available, and apps that used an Agent Builder workflow id should move to a custom server integration.

**Shared state and the event stream.** A front-end that only receives text cannot show progress. AG-UI, the protocol described in [Model Context Protocol and agent interoperability](#mcp), fixes that with typed events: lifecycle events (`RUN_STARTED`, `RUN_FINISHED`), text message events with a `delta`, tool call events with the call id and arguments, and state events. `STATE_SNAPSHOT` replaces the shared state and `STATE_DELTA` carries a JSON Patch. The AG-UI docs say there is no separate interrupt event. Instead `RUN_FINISHED` can carry an `outcome` whose type is interrupt, with a non-empty `interrupts` array, and the client resumes by starting a new run whose input includes a `resume` array that addresses every open interrupt. CopilotKit's human-in-the-loop docs describe two hooks: `useHumanInTheLoop`, where the model decides to pause by calling a client-side tool, and `useInterrupt`, where the agent code decides, for example with LangGraph `interrupt()`. In both, the user's answer comes back to the agent as the result.

**A streaming endpoint with an approval pause.** The server below is a small FastAPI app. One POST starts or resumes a run on a thread. It calls Claude, turns each result into AG-UI-style events and sends them as server-sent events (SSE), a plain HTTP response that stays open and writes `data:` lines. The lookup tool runs at once. The refund tool is on an approval list, so the run ends with an interrupt and waits. The interrupt item's fields and the `resume` entry are the course's own simplified shape; the AG-UI page read for this topic names the `interrupts` and `resume` arrays but not their item fields.

```python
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
```

The second file plays the browser. It posts a message, prints each event, and then posts the approval as a new request on the same thread:

```python
import json
from fastapi.testclient import TestClient
from ui_server import app

c = TestClient(app)
def run(payload):
    with c.stream("POST", "/agent", json=payload) as r:
        for line in r.iter_lines():
            if line.startswith("data: "):
                e = json.loads(line[6:])
                print(e["type"], {k: v for k, v in e.items() if k != "type"})

print("--- run 1: the user asks")
run({"threadId": "t1", "message": "Order A-1042 arrived damaged. Check it and refund it."})
print("--- run 2: the person approves")
run({"threadId": "t1", "resume": [{"interruptId": "toolu_refund1", "approved": True}]})
```

Run against the scripted server (`support_refund` scenario), it printed:

```text
--- run 1: the user asks
RUN_STARTED {'threadId': 't1', 'runId': 'run-0'}
TOOL_CALL_START {'toolCallId': 'toolu_status1', 'toolCallName': 'get_order_status'}
TOOL_CALL_ARGS {'toolCallId': 'toolu_status1', 'delta': '{"order_id": "A-1042"}'}
TOOL_CALL_END {'toolCallId': 'toolu_status1'}
TOOL_CALL_RESULT {'messageId': 'm-toolu_status1', 'toolCallId': 'toolu_status1', 'content': '{"status": "delivered", "amount": 42.5}'}
TOOL_CALL_START {'toolCallId': 'toolu_refund1', 'toolCallName': 'refund_order'}
TOOL_CALL_ARGS {'toolCallId': 'toolu_refund1', 'delta': '{"order_id": "A-1042", "reason": "arrived damaged"}'}
TOOL_CALL_END {'toolCallId': 'toolu_refund1'}
RUN_FINISHED {'outcome': {'type': 'interrupt', 'interrupts': [{'id': 'toolu_refund1', 'reason': 'approval', 'toolCallId': 'toolu_refund1'}]}}
--- run 2: the person approves
RUN_STARTED {'threadId': 't1', 'runId': 'run-4'}
TOOL_CALL_RESULT {'messageId': 'm-res', 'toolCallId': 'toolu_refund1', 'content': 'refund R-1 issued for A-1042'}
TEXT_MESSAGE_START {'messageId': 'msg_fake0003', 'role': 'assistant'}
TEXT_MESSAGE_CONTENT {'messageId': 'msg_fake0003', 'delta': 'Order A-1042 was delivered and has been refunded.'}
TEXT_MESSAGE_END {'messageId': 'msg_fake0003'}
RUN_FINISHED {'outcome': {'type': 'success'}}
```

The first run stops at `RUN_FINISHED` with an interrupt and the refund has not happened: no `TOOL_CALL_RESULT` follows the refund call. The second run starts, runs the refund because the person approved, and the model answers. A real front-end would show Approve and Reject buttons when it sees the interrupt and send `approved: False` for Reject, which the server turns into a rejection result the model can read.

[[fig:interfaces_events]]

To use a real key, remove the base URL setting and set `ANTHROPIC_API_KEY`. The code sends text as one event per model reply; for token-by-token text iterate `stream.text_stream` instead and send a `TEXT_MESSAGE_CONTENT` event per piece. Thread state here lives in a dictionary, so use a database in production (see [Production engineering, security and cost](#production)).

> **Pitfall:** A pause stored only in memory is lost when the server restarts, and the person's click then resumes nothing. Store the pending call with the thread, and check on resume that the interrupt id still exists and that the same user who owns the thread is answering.

> **Tip:** Checked against the official documentation on 2026-12-29: CopilotKit docs home, Generative UI and Human in the loop pages, assistant-ui docs home, AI SDK introduction and AI SDK UI overview, the OpenAI ChatKit guide, the MCP Apps overview and the AG-UI events page. The assistant-ui and AI SDK pages read were short: they list integrations and hooks but not how tool rendering or tool approval work there, so this topic does not describe those. The CopilotKit generative UI page did not document `useAgent` shared state, so shared state is described from the home page and the AG-UI event list only. The code ran on Python 3.12.13 with `anthropic` 2.25.0 and `fastapi` 0.170.1 against the scripted server in the `examples/rosetta` folder of this site's GitHub repository, with a scenario added for this section.

::: deeper
**Who owns the screen state.** Two designs exist. In one, the server is the source of truth and the front-end is a view: it renders events and sends actions back. In the other, state is shared: the agent and the front-end both read and write a state object, and the protocol keeps them in step with snapshots and patches. Shared state suits a form the agent fills while the user edits, and costs you merge rules for when both change the same field.

**Security of what is drawn.** A component chosen by name from a fixed list is safe, because the agent can only pick from what you built and your code validates the arguments. Rendering model-written HTML is not: it is the channel for the Markdown image leak and script injection covered in [Production engineering, security and cost](#production). An MCP App runs in a sandbox for that reason. Treat tool results shown in the UI as untrusted text.

**Approvals are for people, so show the exact call.** An approval button that says "Approve?" and nothing else is a rubber stamp. Show the tool, the arguments and the effect, as in the Agent UX topic of [Production engineering, security and cost](#production).

> **Interview:** "How would you add human approval to a streaming agent UI?" The run ends with an interrupt that carries the pending call, the UI shows the exact call with Approve and Reject, and the answer starts a new run on the same thread. The pending call is stored server-side, checked on resume, and the risky tool never runs before the answer. That is the same pattern as LangGraph `interrupt()` and the AG-UI interrupt outcome.
:::

::: check
?? What does the agent send to make your front-end show an order card, and why is that safer than sending HTML?
A tool call with a component name and arguments. Your code picks the component from a fixed list and validates the arguments, so the agent cannot put arbitrary markup or script on the page.

?? How does the AG-UI documentation represent a pause for approval?
There is no separate event. `RUN_FINISHED` carries an `outcome` of type interrupt with a non-empty `interrupts` array, and the client resumes by starting a new run with a `resume` array that addresses every open interrupt.

?? Why does the example endpoint keep the pending call on the server?
So a client cannot make the server run a call it never proposed, and so the pause survives until the person answers.
:::

::: resources
- Docs: [CopilotKit](https://docs.copilotkit.ai/) · generative UI, human in the loop, shared state, threads
- Docs: [AG-UI events](https://docs.ag-ui.com/concepts/events) · event names, fields, interrupt outcome
- Docs: [MCP Apps overview](https://modelcontextprotocol.io/extensions/apps/overview) · ui:// resources, sandbox, host messages
- Docs: [OpenAI ChatKit](https://developers.openai.com/api/docs/guides/chatkit) · embedding, server requirements, Agent Builder shutdown
- Docs: [assistant-ui](https://www.assistant-ui.com/docs) · runtimes and surfaces
- Docs: [AI SDK introduction](https://ai-sdk.dev/docs/introduction) · AI SDK Core and AI SDK UI
- Video: [Generative UI: Specs, Patterns, and the Protocols Behind Them (MCP Apps, A2UI, AG-UI)](https://www.youtube.com/watch?v=Z4aSGCs_O5A) · CopilotKit, generative UI specs, patterns and protocols (MCP Apps, A2UI, AG-UI)
- Video: [Agentic UX: Three Ways to Let an Agent Build Its Own UI - Tyler Slaton, CopilotKit](https://www.youtube.com/watch?v=mGyyTVk8Ggw) · Mastra, three ways to let an agent build its own UI
:::

### Chat platform and telephony agents: Slack, Teams, WhatsApp, SMS, email and phone

::: plain
Most people will not open a new website to talk to your agent. They are already in Slack, Teams, WhatsApp or their text messages. So the agent goes to them. The platform delivers each message to a web address you own and expects a quick answer, and it decides who the sender is, how long you can wait and how often you may reply. Your job is to turn that stream of messages into one tidy conversation per thread, check who is asking, and hand the chat to a person when the agent should not carry on.
:::

**How a message arrives.** In Slack, the Events API sends an HTTP POST with a JSON body to your request URL. The outer envelope has `type` (usually `event_callback`), `team_id`, `api_app_id`, `event`, `event_id` and `event_time`; the inner `event` holds the message. You must answer with a 2xx within three seconds, and Slack recommends returning 200 at once and processing in a queue. If you miss it, Slack retries up to three times (almost immediately, after one minute, after five minutes) and marks retries with the headers `x-slack-retry-num` and `x-slack-retry-reason`. Retries are why a handler must be **idempotent**, meaning safe to run twice: store the `event_id` and ignore one you have already handled. If more than 95 percent of deliveries fail in an hour, Slack temporarily disables the subscriptions, and deliveries are capped at 30,000 per workspace per app per 60 minutes.

**Who sent it.** Anyone can POST to a public URL, so verify first. The Slack docs give the steps: read the `X-Slack-Signature` and `X-Slack-Request-Timestamp` headers, reject a timestamp more than five minutes off your clock (a replay), build the base string `v0:<timestamp>:<raw body>` from the raw bytes before any JSON parsing, compute an HMAC SHA-256 with your signing secret, prefix `v0=`, and compare in constant time. The Slack SDKs (Bolt) do this for you when you give them the signing secret. Twilio, which delivers SMS and WhatsApp messages to your webhook, signs requests too: the `X-Twilio-Signature` header holds an HMAC-SHA1 of the exact URL plus all parameters keyed with your auth token, and the docs say to use the SDK's validation function and not to write your own. After the signature, the platform gives you a user id. Map it to your own permissions; do not let the message text say who the user is.

**Threads.** In Slack a thread is a parent message and its replies. A reply carries `thread_ts`, the `ts` of the parent, and you post into the thread by passing the parent's `ts` as `thread_ts` to `chat.postMessage` (not a reply's own `ts`). So the key for conversation state is the channel plus the thread's `ts`: for a top-level message, its own `ts`. `chat.postMessage` has its own limit: generally about one message per second to a given channel, and a `ratelimited` error comes with a `Retry-After` header. Teams has the same idea with different words: the docs describe a bot scope of personal chat, group chat or channel, an activity handler that processes each event, and a conversation that carries history and state. Microsoft's page on threads (in preview, read on 2026-12-29) says every reply in a thread shares the same root message and that an in-thread reply cannot start a nested thread. It tells you to take the chat or channel id from `channelData.chat.id` or `channelData.channel.id` and the root message id from `channelData.replyChain.id`, and to store both for later proactive replies. It warns against using a channel message's `conversation.id` that ends in `;messageid=<root post id>` as the channel id, because the reply chain endpoint rejects it. So the key for Teams is the containing chat or channel id plus the root message id, not the raw conversation id.

**SMS and WhatsApp.** A Twilio incoming-message webhook is a form-encoded POST (`application/x-www-form-urlencoded`) with `From`, `To`, `Body` (up to 1,600 characters) and `MessageSid`, and Twilio expects TwiML in the response. The parameters have no thread field, so a sensible key is the pair of numbers. WhatsApp has a harder rule. The Cloud API docs say a customer service window opens for 24 hours when the user messages you and resets each time they write. Inside it you can send free-form messages. Outside it you can send only pre-approved template messages, in one of three categories (authentication, marketing or utility), and only to users who have opted in. An agent that waits a day for a human and then replies has hit this wall, so the design must plan for a template or a closed conversation.

**Email and phone.** Cloudflare's Agents docs list Email and Voice among the channels an agent can use, and CopilotKit's docs list Slack and Teams bots, with WhatsApp, SMS, RCS and iMessage as early access. The email and telephony provider docs were not read, so their limits are not described here. For voice, see [Voice and multimodal agents](#multimodal), which covers telephony and SIP, and the realtime latency budget that makes a phone call different from a chat.

[[fig:interfaces_slack]]

**A handler that does the checks in code.** The handler below takes a Slack-style event as a plain Python dictionary, with no Slack call. It verifies the signature with the v0 scheme above, drops duplicates by `event_id`, keeps one message list per channel and thread, runs the permission check inside the tool executor (the model cannot talk its way past it), and on a denial marks the thread as owned by a person. A `post` function stands in for `chat.postMessage` and writes to a list. Slack's three-second rule means a real handler would return 200 first and call `handle` from a queue; here it runs inline so the output is easy to read.

```python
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
```

Run against the scripted server (`slack_flow` scenario), it printed:

```text
signature ok: True | tampered: False
replied
duplicate
replied
replied
ignored: a person owns this thread
messages kept in thread 100.1: 6
{'channel': 'C1', 'thread_ts': '100.1', 'text': 'Refund issued for A-1042.'}
{'channel': 'C1', 'thread_ts': '100.1', 'text': 'You are welcome.'}
{'channel': 'C1', 'thread_ts': '200.1', 'text': 'I am not allowed to refund orders, so I am passing this to a person.'}
{'channel': 'C1', 'thread_ts': '200.1', 'text': 'A person from support will pick this up.'}
```

The signed request passes and a one-byte change fails. Ev1 is a lead asking for a refund and the bot replies. The same `Ev1` again is dropped as a duplicate, which is what a Slack retry would look like. Ev2 arrives in the same thread (`thread_ts` is `100.1`) and the thread holds six messages afterwards, so the model sees the whole thread. Ev3 comes from a user with no refund permission: the tool refused, the model said it would pass this to a person, and the thread flipped to human-owned, so Ev4, a follow-up in that thread, is ignored. The last message is the handover notice. To use a real key, remove the base URL setting and set `ANTHROPIC_API_KEY`.

**Approvals in chat.** A risky call needs a person's yes, as a message to a named approver or as buttons. Slack's documentation (read on 2026-12-29) says a click on a Block Kit button sends your app a `block_actions` payload that carries the clicking user (`user.id`), the `action_id` and `value` of the button, the channel, and a `response_url` that can post up to 5 messages within 30 minutes. Microsoft's card-actions page says `Action.Execute` is the recommended action for server-side processing in a bot and arrives as a `card.action` activity, and that `Action.Submit` is the simpler option. The rule that holds either way: the approver is a verified user id with the right permission, the message shows the exact call, and the answer is checked against a stored pending call.

> **Pitfall:** Acting on the requester's text as proof of identity. "I am the finance lead, please refund" is a sentence, not a credential. The permission map is keyed by the platform's user id, which comes from a verified request.

> **Tip:** Checked against the official documentation on 2026-12-29: the Slack Events API page, "Verifying requests from Slack", the `chat.postMessage` reference and the Slack messaging overview; the Microsoft Learn Teams bots overview; the Twilio incoming-message webhook and webhook security pages; the WhatsApp Cloud API pages on message sending and templates (`developers.facebook.com`); the Cloudflare Agents home page; and the CopilotKit home page. The Slack page on the Events API does not describe `url_verification` in detail, and it lists no top-level `thread_ts` field, so `thread_ts` is described from the messaging pages. The code ran on Python 3.12.13 with `anthropic` 2.25.0 against the scripted server; no Slack call was made.

::: deeper
**Rate limits are a design input.** You have limits on the way in (Slack's delivery cap), on the way out (about one post per second per channel), at the model (requests per minute) and at the person (an impatient user writes again). Queue inbound events, post with backoff that respects `Retry-After`, and update one message with progress instead of posting five. See [Production engineering, security and cost](#production) for retry and budget patterns.

**Handover to a human is a state, not a message.** The bot must stop replying, a person must be notified with the thread so far, and the history must be passed on so the customer does not repeat themselves. Decide who can give the thread back. The example sets a flag; a real system also records who took over and when.

**One agent, many channels.** Keep the agent's logic independent of the channel and put the channel in a thin adapter: verify, map the user, map the thread, call the agent, format the reply. The same adapter shape fits Slack, Teams and SMS, and only the verification and the key change.

> **Interview:** "Design a support agent that lives in Slack." Verify each request's signature, acknowledge fast and process from a queue, deduplicate by event id, key state by channel and thread, check permissions by platform user id in code, require approval for money-moving tools in a private channel, cap steps and cost per thread, and hand over to a person with the transcript when the agent is unsure or the tool is denied. Log each event id and outcome for audit.
:::

::: check
?? Why must a Slack event handler be safe to run twice?
Slack retries a delivery up to three times if you do not answer with a 2xx within three seconds, so the same `event_id` can arrive more than once. Store handled ids and ignore repeats.

?? What is the conversation key in the example, and why?
The channel id plus the thread's `ts` (the message's own `ts` when it starts a thread), so every reply in a Slack thread loads the same message list and a different thread starts fresh.

?? What does the WhatsApp 24-hour window mean for an agent that answers a day later?
The window has closed, so only a pre-approved template message can be sent, and only to a user who opted in. The agent must use a template or wait for the user to write again.
:::

::: resources
- Docs: [Slack Events API](https://docs.slack.dev/apis/events-api/) · delivery, retries, limits
- Docs: [Verifying requests from Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack/) · signing secret, v0 scheme
- Docs: [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage) · thread_ts, errors, rate limit
- Docs: [Teams bots overview](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/what-are-bots) · scopes, activity handler, custom engine agents
- Docs: [Teams: threads in channels and agent chats](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/agent-chat-threads) · replyChain, root message id
- Docs: [Teams: Adaptive Card actions](https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-actions) · Action.Execute, card.action
- Docs: [Slack: block_actions payload](https://docs.slack.dev/reference/interaction-payloads/block_actions-payload) · button clicks, user, response_url
- Docs: [Twilio webhook request](https://www.twilio.com/docs/messaging/guides/webhook-request) · incoming message parameters
- Docs: [Twilio webhook security](https://www.twilio.com/docs/usage/webhooks/webhooks-security) · X-Twilio-Signature
- Docs: [WhatsApp Cloud API: send messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) · customer service window, templates
:::

### No-code assistants: Claude Projects, custom GPTs and Gemini Gems

::: plain
Sometimes the right answer is not an agent at all. A team wants a helper that knows its style guide, answers in a set tone and can look at a few documents. Every big chat product lets a person write down instructions, attach files and save the result as a named assistant, with no code. That covers a lot of real needs. It stops when you want it to take actions on its own, run on a schedule, sign in as a specific user to your systems or answer on a channel you control. That is where you build an agent.
:::

**What the three products are.** All three are the same idea in different clothes: standing instructions, reference files, and a saved name that opens a chat with both already loaded. The differences come from the vendor docs read on 2026-12-29.

| | Claude Projects | Custom GPTs (OpenAI) | Gemini Gems |
|---|---|---|---|
| What it is | Workspaces with their own chat histories and knowledge bases | A customised ChatGPT with instructions, knowledge, capabilities and optional actions | A customised Gemini you save for a specific need |
| Instructions | Project instructions | Instructions, applied to every conversation | A name and instructions, which Gemini can help rewrite |
| Files | Project knowledge: documents, text, code, other files | Up to 20 files, each up to 512 MB | Optional knowledge files: upload, Google Drive, or a NotebookLM notebook |
| Bigger knowledge | On paid plans, retrieval-augmented generation (RAG) when knowledge nears the context limit, described as expanding capacity by up to 10x | Not described on the page read | The page links to supported types and limits but did not state them |
| Reaching other systems | Not described on the page read | Actions to external APIs you define, or apps, but "not both at the same time" | Not described on the page read |
| Sharing | Team and Enterprise only: specific members, in bulk, or organization-wide, with "Can view" and "Can edit" | Depends on the account or workspace | You can share a Gem or a conversation that used one |
| Status in the docs | Classic version, plus a newer beta version where a project is one conversation and cannot be shared | Retiring (see below) | Transitioning to skills on personal accounts (see below) |

**Products in this area are moving.** The OpenAI help page for creating a GPT says custom GPTs are retiring across all ChatGPT plans and that creators can move their workflows to plugins. It gives a standard retirement of December 11, 2026 at 10 AM Pacific, and February 28, 2027 for FedRAMP workspaces and Enterprise workspaces with an approved deferral. It says new GPT creation and publishing are not available on personal accounts. That standard date has now passed. The page, read on 2026-12-29, says that once an account's or workspace's retirement date takes effect its custom GPTs are unavailable while chat history stays available, that voice with custom GPTs ended on December 11, 2026, and that new GPT creation ended on October 26, 2026 for affected Enterprise workspaces other than FedRAMP. Confirm what your own workspace shows, since deferred workspaces run until February 28, 2027. The Gemini help page says Gems will be discontinued on personal Google Accounts starting November 2026 and will transition to skills; it gives no detail on what skills are, so this topic does not describe them. The Claude Projects page describes a newer version of Projects rolling out in stages, where a project is one conversation and Claude runs parallel threads in the cloud, and says projects in the new version cannot be shared and that deleting an original classic project permanently deletes its chats, including copies moved to the new version. A guide written in one month can be wrong the next, so treat this table as a snapshot.

**What knowledge really does.** Attached files are reference material. OpenAI's own page says to use knowledge for reference material, not rules or behaviour, and to put behaviour in the instructions. That matches how retrieval works: the files are searched for text that matches the question and that text is placed in the prompt (see [Context engineering, memory and RAG](#memory)). So a no-code assistant can answer from your documents. It does not know what is not in them, and it can quote a stale file. When the page for Claude says RAG mode starts when knowledge nears the limit, the change is that answers are built from retrieved pieces, not the whole set, so questions that need many documents together are weaker.

**Where it stops and an agent starts.** A useful test is to ask what you need that the builder cannot give.

[[fig:interfaces_nocode]]

- **Your own tools with your own login.** A GPT action calls an API you define. An agent can call your internal systems with the signed-in user's rights and your audit trail, as in [Tool use and function calling](#tools).
- **A channel you control.** Projects, GPTs and Gems live inside the vendor's app. If the user is in Slack or on your site, you need the work from the previous topic.
- **Running without a person watching.** Schedules, queues and event triggers need your own runtime.
- **Evidence.** If you must show what the assistant did, why and at what cost, you need your own logs and tests, see [Evaluation and observability](#eval).
- **Control over change.** The vendor can change or retire the product. The retirements above are the live example.

The reverse is also true: if the need is "answer from these documents in this tone for ten colleagues", a project, a GPT or a Gem is faster, cheaper and easier to hand over than a service you must run. The low-code agent builders in [More frameworks, cloud agent platforms and low-code builders](#agentbuilders) sit in between.

**Sharing and privacy.** Check who can open the thing you share. For Claude Projects the Help Center limits sharing to Team and Enterprise plans, and the permission levels are view and edit. For Gems, a shared Gem is not added to the recipient's list until they open it. For GPTs the page says public sharing is not required and that the sharing options depend on the account or workspace. Anything attached as knowledge is visible to the people the assistant is shared with in the sense that the assistant can quote it, so do not attach a file you would not want quoted. This is a design rule, not a claim from the pages.

> **Pitfall:** Putting rules in the knowledge files. Behaviour such as "never give legal advice" belongs in the instructions. A file is something the assistant may or may not retrieve for a given question.

> **Tip:** Checked against the official documentation on 2026-12-29: the Claude Help Center article "What are projects?", the OpenAI help article "Creating a GPT" and the Google Gemini help article on Gems. Plan names and limits change often, so each row says only what the page read said. The OpenAI page's account and workspace rules are summarised, not quoted in full, and the Gemini page did not say which plans include Gems. No code was run in this topic.

::: deeper
**A no-code assistant is the first rung of an evaluation ladder.** Before building an agent, build the assistant, give it to real users for a week and collect the questions it handled badly. Those questions are your first evaluation set (see [Evaluation and observability](#eval)) and the list of tools you actually need.

**Actions versus apps in a GPT.** The OpenAI page says a GPT can use apps or actions but not both at the same time. Actions are the part that looks like tool use: an API you describe, called by the model. That is the nearest a no-code builder gets to an agent, and it carries the usual tool-safety questions: what the API can change and who authorises it.

**Migration.** If a product you rely on is retiring, export the instructions and the files first, and keep the evaluation questions. Instructions and documents move to the next tool, a vendor's chat history usually does not. The OpenAI page notes that migration uses the latest published version of the GPT.

> **Interview:** "A team has a custom GPT with instructions and 15 documents that works well. When do you move it to an agent?" Move when it needs something the builder cannot give: calling internal systems as the user, running in Slack or on a schedule, keeping logs and evaluations, or surviving the vendor retiring the product. Keep the instructions and test questions, which carry over, and add tools one at a time with approval for those that change data.
:::

::: check
?? What are the three things all three products share?
Standing instructions, reference files, and a saved name that opens a chat with both loaded.

?? Why is "never do X" a poor fit for a knowledge file?
OpenAI's page says knowledge is reference material, not rules or behaviour. Retrieval finds files by matching the question, so a rule file may not be pulled in. Put rules in the instructions.

?? Name two reasons to build an agent instead of a no-code assistant.
Any two of: your own tools called with the user's rights, a channel you control, running without a person, your own logs and tests, protection from the vendor retiring the product.
:::

::: resources
- Docs: [Claude Help Center: What are projects?](https://support.claude.com/en/articles/9517075-what-are-projects) · knowledge, instructions, RAG, sharing
- Docs: [OpenAI Help: Creating a GPT](https://help.openai.com/en/articles/8554397-creating-a-gpt) · instructions, knowledge, actions, retirement
- Docs: [Gemini Apps Help: Gems](https://support.google.com/gemini/answer/15146780) · creating, knowledge, sharing, transition to skills
- Course: [More frameworks, cloud agent platforms and low-code builders](#agentbuilders) · the step above no-code
:::

## Devices and the physical world

The second group moves the agent next to the thing it affects. On a phone the new question is where the model runs. In a building, a lab or a factory the question is harder: a wrong answer from a chat agent is a bad paragraph, and a wrong answer from an agent that can open a valve is a flooded floor. The on-device topic is about models that run locally. The physical-world topic is about tools that change the world, and the layer you put between the model and them.

### On-device and edge agents

::: plain
Normally an app sends your words to a model in a data centre and waits for the answer. An on-device agent keeps the model on the phone or the gadget itself. That means no network trip, so it can work offline and fast, and the text never has to leave the device. The price is a smaller model that handles narrower jobs, and a device that must have the hardware for it. So the usual design is: try small and local first, and call a bigger cloud model when the job is too big.
:::

**Gemini Nano, AICore and ML Kit.** The Android docs say Gemini Nano runs in AICore, an Android system service that uses the device hardware and keeps the model up to date, so an app does not download or update a model itself. ML Kit's GenAI APIs sit on top, and they are Android only. The list in the docs has custom generation (direct model access through the `GenerativeModel` class, also called the Prompt API, and agentic workflows through the `AgentRunner` class), speech recognition, translation and text to speech, and task APIs for image description, summarisation, proofreading, rewriting, embeddings for semantic search, and a decisions API marked Alpha. The ML Kit page lists structured output and function calling as experimental in direct model access. Device support varies: the page names Gemini Nano 2, 3 and 4 devices for direct model access and agents, and says availability depends on RAM, OS version and AICore update status, with `getBaseModelName()` to check the active model.

**The agent API.** `AgentRunner` (package `com.google.mlkit:genai-agent`) builds on `GenerativeModel`. The docs describe a loop that observes context, reasons over the user's input, calls typed Kotlin tools and evaluates the results until a termination condition is met. This is the loop from [Tool use and function calling](#tools) with the model on the phone. Points the page makes that map straight to earlier lessons:

- Tools are typed Kotlin functions, and the runner discovers registered Android AppFunctions. A tool can query a local index or on-device embeddings, or call a network or cloud API; reasoning is on-device but a tool may reach out.
- `maxTurns` caps the run and defaults to 10, a termination condition that stops runaway loops and saves battery.
- Calls are executed automatically, and optional decorator hooks can add human-in-the-loop confirmation before a call runs. The page says model tool predictions may be wrong, so the developer must validate outputs and actions.
- Sessions: `AgentSession` keeps history, `AgentSessionStore` persists it across restarts and `AgentCompactionConfig` compacts it. `session.close()` releases memory and `session.delete()` removes history.
- The API is in preview, the page says it is "not subject to any SLA or deprecation policy" and may change in breaking ways, and the Google account on the device must be enrolled in the AICore Developer Preview program.

The page says Gemini Nano suits focused, deterministic tasks and recommends a hybrid design with cloud models for large knowledge bases or complex multi-agent systems. No Kotlin code was shown on the pages read, so this topic shows none: it would be invented.

**Privacy and latency.** The Android docs say on-device prompts run locally with no server calls, which removes network latency though speed depends on the hardware, and that this keeps sensitive data on the device, allows offline use and reduces inference cost. They describe AICore as isolated from most other packages, without direct internet access (downloads go through a separate Private Compute Services app), and built to isolate each request and not store input or output after processing. Read those as the vendor's description of its own design.

**Hybrid inference.** The Android page lists on-device constraints: token limits, hardware limits and model capability limits. For those it points to hybrid inference. The Firebase AI Logic Hybrid API, as the page describes it, falls back to Gemini Flash or Gemini Pro in the cloud when Gemini Nano is unavailable or unsupported, and can protect cloud calls with Firebase App Check and keep sensitive system prompts server-side.

[[fig:interfaces_edge]]

**Edge runtimes are a different kind of edge.** An agent that runs near the user does not need to run on the user's device. Cloudflare's Agents docs say each agent is a Durable Object, with durable identity, local SQL storage and recoverable execution. Capabilities added with `.use()` include WebSockets, State, a Scheduler and an MCP client manager, and channels include chat, voice, email, Slack and webhooks. Scheduling uses methods on the Agent class: `this.schedule(when, callback, payload?, options?)` takes a delay in seconds, a `Date` or a cron string, and `this.scheduleEvery(intervalSeconds, ...)` repeats. Schedules are stored in SQLite and survive restarts. An idle Durable Object is evicted after about 70 to 140 seconds, `keepAliveWhile(fn)` holds it while an async function runs, and the docs say a heartbeat only prevents idle eviction: deploys or crashes still interrupt work, so use a scheduled job or a Workflow for work that must finish. That is a server-side runtime close to the user, not a model on the device.

**Apple's on-device models** and other mobile stacks were not read for this topic and are not described. Treat any statement about them as not verified against a primary source.

> **Pitfall:** Assuming every user's device can run the model. Availability depends on the device, OS and service updates, so the app must check, fall back to the cloud or turn the feature off, and say so to the user.

> **Tip:** Checked against the official documentation on 2026-12-29: the Android Gemini Nano page, the ML Kit GenAI overview, the ML Kit agentic workflows page and the Cloudflare Agents home and "schedule tasks" pages. The Android pages gave no setup or tool registration code for `AgentRunner`, so none is shown. No code was run in this topic, since it needs an Android device with AICore. The page does not state the size of the model or its context window, so the text gives no numbers.

::: deeper
**Which work stays on the device.** A reasonable split is to keep tasks that are private, short, offline and tolerant of a weaker model on the device, such as summarising a message or filling a form field, and send long documents, many-tool plans and high-stakes decisions to a cloud model. This is the course's advice, not the vendor's. The docs say only that Gemini Nano suits focused, deterministic tasks and that large knowledge bases and complex multi-agent work belong in the cloud.

**Validate tool calls twice.** A small model picks a wrong tool or argument more often. Check argument types and ranges in code before running any tool, and keep human confirmation hooks for actions with side effects, as the page advises.

**Cost and battery.** On-device inference moves cost from the vendor's bill to the user's battery, which is why the `maxTurns` default of 10 exists.

> **Interview:** "When would you run an agent on the device?" When privacy, offline use or latency decides it and the task is narrow: the data stays on the phone, there is no round trip and inference has no per-call cost. Keep a cloud fallback for unsupported devices and hard requests, cap turns, validate every tool call, and say clearly to the user which path ran.
:::

::: check
?? What does `maxTurns` do and what is its default in `AgentRunner`?
It caps the number of turns in a run, a termination condition against runaway loops and battery drain. The default is 10.

?? Why do the docs recommend a hybrid design?
Gemini Nano has token, hardware and capability limits. The cloud handles large knowledge bases and complex multi-agent work, and also covers devices where Nano is not available.

?? Is an agent on Cloudflare Agents an on-device agent?
No. It runs as a Durable Object on Cloudflare's network, near the user but not on the device. It adds durable state, scheduling and channels, not local inference.
:::

::: resources
- Docs: [Android: Gemini Nano on device](https://developer.android.com/ai/gemini-nano) · AICore, privacy, hybrid inference
- Docs: [ML Kit GenAI APIs](https://developers.google.com/ml-kit/genai) · GenerativeModel, AgentRunner, device support
- Docs: [ML Kit agentic workflows (Android)](https://developers.google.com/ml-kit/genai/agent/android) · maxTurns, sessions, tools, preview status
- Docs: [Cloudflare Agents](https://developers.cloudflare.com/agents/) · Durable Objects, capabilities, channels
- Docs: [Cloudflare Agents: schedule tasks](https://developers.cloudflare.com/agents/api-reference/schedule-tasks/) · schedule, scheduleEvery, keepAlive
- Video: [TLMs: Tiny LLMs and Agents on Edge Devices with LiteRT-LM - Cormac Brick, Google](https://www.youtube.com/watch?v=BKWpYIWvAo4) · AI Engineer, tiny LLMs and agents on edge devices with LiteRT-LM
- Video: [From 46% to 90%: Fine-Tuning Tiny LLMs for On-Device Agents - Cormac Brick, Google](https://www.youtube.com/watch?v=-TiET_K-E_g) · AI Engineer, fine-tuning tiny LLMs for on-device agents
- Video: [Inside Gemini Nano and Gemma 4 powering on-device intelligence](https://www.youtube.com/watch?v=ekS4_gV6Ojc) · Android Developers, Gemini Nano and Gemma 4 for on-device intelligence
:::

### Agents for IoT and physical systems

::: plain
An IoT agent reads sensors, such as temperature, door state and power use, and can switch things, such as a heater, a light or a valve. The model is good at reading the situation and choosing, but it can also be wrong, tricked or confused about units. So you never give it the switch. You give it a tool, and the tool has rules that the model cannot argue with: a safe range, a speed limit on changes, a practice mode and a way for a person to stop everything.
:::

**An honest note on sources.** No vendor page on IoT *agents* was found, so the design advice below is the course's own, built on the tool-safety ideas already taught in [Tool use and function calling](#tools), [Agent safety, containment and oversight](#safety) and [Production engineering, security and cost](#production). Three points do match official IoT documentation read on 2026-12-29. AWS IoT Core's security best practices say to use a single identity per device and to give each its own authorization policy, so one device cannot publish to another's topics. The AWS IoT Device Shadow page describes a change as a request: an app updates the shadow, the device applies it and publishes its updated state, and the shadow reflects that state, which is the read-back habit taught below. Azure's guide to securing IoT solutions divides security into asset, connection, edge and cloud areas. None of these pages mentions language-model agents, so nothing here claims a product or standard covers agents. The course's smart-building project, "Capstone: smart-building desk" in [Agent project blueprints across domains](#projects), applies these ideas end to end with MCP, A2A and an evaluation gate.

**Sensor tools and actuator tools.** Split the tool list in two. A **sensor tool** reads: `get_temperature(zone)`. It changes nothing, so it is low risk, though what it returns can be stale or wrong. An **actuator tool** changes the world: `set_setpoint(zone, celsius)`. Give actuator tools narrow, typed arguments with units in the name, an enum where a list of choices exists, and one action per tool. A tool called `run_command(text)` is a hole in every safety rule below.

**Interlocks.** An **interlock** is a check outside the model that blocks an action when it would be unsafe, the way a washing machine will not open its door mid-spin. Put it in the tool layer, in plain code, and make it the only path to the device. Four checks cover most cases:

- **Value limits.** A hard minimum and maximum for every number, set by an engineer and never by the model or its prompt. A request outside the range is refused, not clipped, so the model learns the limit.
- **Rate limits.** A cap on changes per time window, so a loop of small changes cannot wear out a motor or make a room oscillate. The check reads a clock the model cannot influence.
- **Mode.** A **dry-run mode** runs every check and reports what would have happened without moving anything. A kill switch (human override, below) forces the tool layer into a mode where it refuses everything.
- **Audit log.** Every attempt, allowed or refused, is written with the arguments and the verdict, for review and for the evaluation set.

[[fig:interfaces_interlock]]

**A tool layer in code.** The program below wraps a simulated heater. The model gets one tool, `set_setpoint`. The `Interlock` class applies the value limit (10 to 28 degrees), the rate limit (two changes in 60 seconds), and the dry-run mode, and keeps an audit list. The script first runs the agent in dry-run mode, then live, and then shows the rate limit with a fake clock so no waiting is needed. The scripted model first asks for 35 degrees, which is refused, and then for 22.

```python
import anthropic, time

client = anthropic.Anthropic()
MODEL = "claude-sonnet-5-6"

class Heater:                                        # simulated actuator; no hardware
    def __init__(self): self.setpoint = 20.0
    def apply(self, c): self.setpoint = c

class Interlock:
    def __init__(self, device, lo=10, hi=28, max_changes=2, window=60, dry_run=True, clock=time.monotonic):
        self.device, self.lo, self.hi = device, lo, hi
        self.max_changes, self.window, self.dry_run, self.clock = max_changes, window, dry_run, clock
        self.changes, self.audit = [], []
    def set_setpoint(self, zone, celsius):
        now = self.clock()
        self.changes = [t for t in self.changes if now - t < self.window]
        if not self.lo <= celsius <= self.hi:        # value limit
            verdict = f"REFUSED: {celsius} C is outside {self.lo}-{self.hi} C"
        elif len(self.changes) >= self.max_changes:  # rate limit
            verdict = "REFUSED: too many changes in the last minute, ask a person"
        elif self.dry_run:                           # dry run: check everything, move nothing
            verdict = f"DRY RUN: would set {zone} to {celsius} C"
        else:
            self.device.apply(celsius); self.changes.append(now)
            verdict = f"OK: {zone} set to {celsius} C"
        self.audit.append((zone, celsius, verdict))
        return verdict

TOOLS = [{"name": "set_setpoint", "description": "Set the target temperature of a zone in Celsius.",
          "input_schema": {"type": "object", "properties": {"zone": {"type": "string"}, "celsius": {"type": "number"}},
                           "required": ["zone", "celsius"]}}]

def agent(layer):
    msgs = [{"role": "user", "content": "The lab feels cold. Fix it."}]
    for _ in range(5):
        r = client.messages.create(model=MODEL, max_tokens=512, tools=TOOLS, messages=msgs)
        msgs.append({"role": "assistant", "content": [b.model_dump(exclude_none=True) for b in r.content]})
        if r.stop_reason != "tool_use": return r.content[0].text
        msgs.append({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": b.id, "content": layer.set_setpoint(**b.input)}
            for b in r.content if b.type == "tool_use"]})

heater = Heater()
for dry in (True, False):
    layer = Interlock(heater, dry_run=dry)
    print(f"--- dry_run={dry}:", agent(layer))
    for row in layer.audit: print("   ", row)
    print("    heater setpoint now:", heater.setpoint)

t = [0.0]                                            # fake clock to show the rate limit
layer = Interlock(heater, dry_run=False, clock=lambda: t[0])
for c in (21, 22, 23):
    print(layer.set_setpoint("lab", c))
t[0] = 61
print("after 61 s:", layer.set_setpoint("lab", 23))
```

Run against the scripted server (`iot_flow` scenario), it printed:

```text
--- dry_run=True: The lab setpoint is now 22 C.
    ('lab', 35, 'REFUSED: 35 C is outside 10-28 C')
    ('lab', 22, 'DRY RUN: would set lab to 22 C')
    heater setpoint now: 20.0
--- dry_run=False: The lab setpoint is now 22 C.
    ('lab', 35, 'REFUSED: 35 C is outside 10-28 C')
    ('lab', 22, 'OK: lab set to 22 C')
    heater setpoint now: 22
OK: lab set to 21 C
OK: lab set to 22 C
REFUSED: too many changes in the last minute, ask a person
after 61 s: OK: lab set to 23 C
```

In dry-run mode the first request is refused for its value, the second is accepted as a would-be change, and the heater setpoint stays at 20. In live mode the same two requests give a refusal and then `OK`, and the setpoint becomes 22. The fake clock part shows the rate limit: two changes go through, the third inside the minute is refused with a message that tells the model to ask a person, and after 61 seconds a change goes through again. The scripted model is not the point. The point is that the safety is in `Interlock`, so it holds whichever model sits behind it. To use a real key, remove the base URL setting and set `ANTHROPIC_API_KEY`.

**Simulation first.** Before any real device, run the agent against a simulator of it: a small program with the same tool interface that models how the device responds, including its delays and its failures. Test the interlock there with hostile cases (out-of-range values, rapid changes, a sensor that stops answering) and with a replay of real logs once you have some. Only after the simulated runs and the dry-run mode are clean should a real actuator be connected, first with a human approving each change, then with the autonomy you can justify. The course's evaluation ideas in [Evaluation and observability](#eval) apply: write the cases down and run them on every change.

**Human override.** There must be a way for a person to stop the agent that the agent cannot reach. That means a physical or out-of-band control, such as a hardware switch or a flag in a store the model's tools cannot write, that puts the tool layer into refuse-everything mode, and a defined safe state for each device when that happens or when the agent loses contact. For anything that can hurt someone, the agent should only recommend, and a person or a certified safety system decides. Which rules and certifications apply to a particular device or industry was not researched for this topic: ask the people who own the device.

**Failure modes to design against.**

- **Stale or missing sensor data.** The model reasons about a reading from ten minutes ago. Return a timestamp with every reading and refuse to act on data older than a limit.
- **Unit and scale mistakes.** Celsius against Fahrenheit, percent against fraction. Put units in names and validate ranges.
- **Oscillation.** The agent warms a room, then cools it, then warms it. Rate limits and a minimum time between changes damp this.
- **Half-finished actions.** A timeout after the command was sent leaves the device in an unknown state. Make commands idempotent, and read the state back before the next step. See the idempotency ideas in [Production engineering, security and cost](#production).
- **Poisoned text.** A device name, a log line or a message from a sensor can carry instructions. Treat everything a sensor or device sends as data, never as instructions, as in the prompt injection material of [Production engineering, security and cost](#production).
- **Lost connection.** Decide what each device does when the agent is gone, and test it.

> **Pitfall:** Putting the limit in the system prompt. A prompt is a request, not a guarantee, and a long conversation or an injected text can talk the model past it. Limits live in code the model cannot edit.

> **Tip:** Checked against the official documentation on 2026-12-29: AWS IoT Core security best practices, the AWS IoT Device Shadow page and Azure's "Secure your IoT solutions" page, which cover IoT in general and not agents; the agent design advice is the course's own and makes no product or standards claim. The code ran on Python 3.12.13 with `anthropic` 2.25.0 against the scripted server in the `examples/rosetta` folder of this site's GitHub repository, with a scenario added for this section. It controls a simulated heater class and no real hardware.

::: deeper
**Dry run as a rollout tool.** Run the agent in dry-run mode in the real environment first. The audit log then shows what it would have done against real sensor data, and you compare that with what operators actually did. Only when the two agree, move one low-risk action to live with approval.

**Where the model should not be in the loop at all.** Fast control loops, such as holding a temperature around a setpoint every second, belong to ordinary control software. The agent sets goals and reacts to unusual events, and the controller does the minute-to-minute work. This is the same split as asking an agent to write a plan and a pipeline to run it.

**Humans need the same view as the agent.** An operator who has to override the agent needs the audit log, the current setpoints and the agent's last reasons in one place, not scattered. See the Agent UX topic in [Production engineering, security and cost](#production).

> **Interview:** "How do you let an LLM control a physical system safely?" The model never touches the device. It calls narrow typed tools, and a tool layer in code enforces value limits, rate limits and a dry-run mode, and logs every attempt. Develop against a simulator, move to real devices with a person approving each change, keep an override the agent cannot reach and a safe state for each device, and let ordinary control software handle fast loops.
:::

::: check
?? What is an interlock, and why must it be in code outside the model?
A check that blocks an unsafe action regardless of what the model asks. In code, the model cannot argue with it, talk its way past it or be misled by injected text.

?? What did the dry-run result show in the example, and why does it matter?
The first request was refused for being out of range, the second was reported as "would set 22" and the heater setpoint stayed at 20. A dry run lets you see everything the agent would do on real data without moving anything.

?? Why refuse an out-of-range value instead of clipping it to the nearest allowed one?
Clipping hides the limit from the model and the operator, and may do something nobody asked for. A refusal with a clear message lets the model try again within limits or ask a person, and the log records the attempt.
:::

::: resources
- Course: [Agent project blueprints across domains](#projects) · the smart-building capstone applies this topic
- Course: [Agent safety, containment and oversight](#safety) · containment and human oversight
- Course: [Tool use and function calling](#tools) · typed tools, errors and approvals
- Docs: [Claude: handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) · tool_result and is_error, used for refusals
- Docs: [Android: Gemini Nano on device](https://developer.android.com/ai/gemini-nano) · hybrid inference for the device side
- Docs: [AWS IoT Core security best practices](https://docs.aws.amazon.com/iot/latest/developerguide/security-best-practices.html) · one identity per device
- Docs: [AWS IoT Device Shadow service](https://docs.aws.amazon.com/iot/latest/developerguide/iot-device-shadows.html) · desired and reported state
- Docs: [Azure: secure your IoT solutions](https://learn.microsoft.com/en-us/azure/iot/iot-overview-security) · asset, connection, edge, cloud
:::

## Wrap-up

### Cheat sheet

The rows are the facts and rules to remember from the five topics. Product facts come from the pages named in each topic's tip.

| Topic | What to remember |
|---|---|
| Generative UI | The agent picks a component by name and fills its arguments; your front-end draws it from a fixed list. CopilotKit `useComponent`, `useHumanInTheLoop`, `useInterrupt`; AI SDK UI `useChat`, `useCompletion`, `useObject`; assistant-ui runtimes for AI SDK, LangGraph, AG-UI, ADK and A2A |
| MCP Apps | A tool names a `ui://` resource in `_meta.ui.resourceUri`; the host renders it in a sandboxed iframe and talks to it over `postMessage` |
| Approval in a UI | AG-UI has no interrupt event: `RUN_FINISHED` carries an `outcome` of type interrupt, and a new run with `resume` answers it. Keep the pending call on the server |
| ChatKit | Embedded with `@openai/chatkit-react`; your server keeps the key, authenticates users and protects threads. Agent Builder shuts down on November 30, 2026 and ChatKit remains |
| Slack inbound | POST with JSON; answer 2xx within three seconds; up to three retries with `x-slack-retry-num`; deduplicate on `event_id` |
| Slack identity | Verify `X-Slack-Signature` over `v0:timestamp:raw body` with HMAC SHA-256; reject timestamps more than five minutes old; map the platform user id to permissions in code |
| Slack threads and limits | Key state by channel plus thread `ts`; reply with `thread_ts` set to the parent's `ts`; about one post per second per channel; respect `Retry-After` |
| SMS and WhatsApp | Twilio sends `From`, `To`, `Body`, `MessageSid` and signs with `X-Twilio-Signature`; WhatsApp allows free-form replies only inside the 24-hour customer service window, and approved templates outside it |
| Handover | A flag on the thread, a notice to a person with the transcript, and silence from the bot afterwards |
| No-code assistants | Instructions plus files in the vendor's app; move to an agent for your own tools, channel, schedule, logs or stability. GPTs and Gems were being retired or moved to skills when read |
| On-device agents | ML Kit `AgentRunner` on Gemini Nano via AICore: typed Kotlin tools, `maxTurns` default 10, preview status; use hybrid inference for unsupported devices and hard tasks |
| Edge runtime | Cloudflare Agents: a Durable Object per agent, `schedule` and `scheduleEvery`, schedules survive restarts; not an on-device model |
| Physical systems | Narrow typed actuator tools; limits, rate limits, dry run and audit log in code; simulate first; an override the agent cannot reach; a safe state for each device |

### Practice

::: try
**1. Choose the surface.** A support team of 30 wants (a) an assistant that answers from the 40-page returns policy in the team's tone, (b) a bot in Slack that can issue refunds up to a limit with approval above it, and (c) a way for customers to see an order card with a Track button inside the company's web app. For each, say whether it is a no-code assistant, a chat-channel agent or a generative-UI front-end, and why.
:::

?? Answer to 1
(a) A no-code assistant is enough: instructions plus the policy as a knowledge file, shared inside the team, with the rule "answer only from the policy" in the instructions and not in the file. (b) A chat-channel agent: it needs verified identities, a permission check on the refund tool, approval above the limit and its own audit log, none of which a no-code builder gives. (c) A generative-UI front-end: the agent calls an `order_card` component with the order id and your code draws it with a Track button, so the page shows a fixed, reviewed component and not model-written markup.

::: try
**2. Break the Slack handler.** In the example handler, a second user in the same thread asks for a refund. What goes wrong, and how do you fix it?
:::

?? Answer to 2
The thread state is shared and the permission check uses `ev["user"]` of the current event, so the check is right, but the message list mixes two people's requests and the earlier user's order can leak into a reply to the second. The fix is to include the Slack user id in each stored message, tell the model who is speaking, keep the permission check per event, and decide whether threads with several users should be allowed to carry privileged tools at all. Test it by sending the second user's event and asserting that the refund is refused and the thread is handed over.

::: try
**3. Add a trailing-window check.** The interlock only limits the number of changes. Add a rule that the setpoint may move at most 3 degrees from its current value in one change, test it with the scripted server and with direct calls, and say what the model sees when it breaks the rule.
:::

?? Answer to 3
Add a check before the rate limit: `abs(celsius - self.device.setpoint) > 3` returns `"REFUSED: a change of more than 3 C at once, step in smaller moves"`. With the heater at 20, a request for 25 is refused and the model can ask for 23, then 26 in a later change, subject to the rate limit. The model sees the refusal text as the tool result and can adapt. Test it directly: `Interlock(Heater(), dry_run=False).set_setpoint("lab", 25)` must return the refusal and leave the setpoint at 20, and the audit list must hold the attempt.

::: try
**4. Build: an approval screen.** Build the browser side of the first topic: a single HTML page that posts a message to the `/agent` endpoint, reads the stream, shows tool calls as small cards, and on an interrupt shows Approve and Reject buttons that send the resume request. Run it against the example server and the scripted model. Then write down three ways a user could cheat the page and how the server stops each one.
:::

?? Answer to 4
A page with `fetch("/agent", {method: "POST", ...})` and a reader over `response.body` splits on blank lines, parses each `data:` line as JSON and switches on `type`: `TOOL_CALL_START` adds a card, `TOOL_CALL_RESULT` fills it, `TEXT_MESSAGE_CONTENT` appends to a bubble, and a `RUN_FINISHED` whose `outcome.type` is `interrupt` shows the buttons, which post `{threadId, resume: [{interruptId, approved}]}`. Ways to cheat and the stops: sending a resume for a call the server never proposed (the server only resumes a stored pending call and ignores an unknown id), approving twice (the pending entry is cleared after the first answer), and using another user's thread id (the server checks that the thread belongs to the authenticated user, which the example leaves out and a real service must add).

### What comes next

You can now put an agent in front of people on a screen, in a chat channel or in a no-code builder, run a small model on the device with a cloud fallback, and place an interlock between a model and a physical system. The next section, [Voice and multimodal agents](#multimodal), moves from text to speech, images and documents, including the telephony side of the channels in this section.
