This section is for the reader who has built agents on Claude ([The Claude platform for agent builders](#claudeplatform)) and now has to work with other models. Real projects rarely stay on one provider. A team may use OpenAI because a customer asked for it, Gemini because the free tier makes prototypes cheap, an open-weight model because the data cannot leave the building, and a gateway in front of all of them so that the code does not care. The ideas are the ones from [Tool use and function calling](#tools), [Model Context Protocol and agent interoperability](#mcp) and [Building agents with real models](#realmodels). This section is about the differences that bite when you switch: field names, state handling, limits, prices and which features exist at all.

The method is the same in every topic: show the idea with Claude first, then show what the other provider calls it, and then a table that maps one to the other. You need Python 3.11 or newer and the `anthropic`, `openai` and `google-genai` packages. You do not need any key to read, because every code block here was run against a scripted fake server using the real SDK classes. The platforms group (this part of the section) covers OpenAI and Google. Later groups cover open-weight models and the gateways, hosted services and local runtimes that serve them. The Claude platform and the open-source serving tools in [Deploying and serving agents: on-prem and cloud](#platforms) are linked, not repeated.

**What you will be able to do afterwards**

- Write the same tool-calling agent against Claude, the OpenAI Responses API and the Gemini Interactions API, and say what changes between them.
- Map a Claude concept (content block, `tool_result`, `output_config`, adaptive thinking, server tool) to its OpenAI and Gemini equivalent.
- Choose between the Responses API and Chat Completions, and between the Agents SDK and your own loop.
- Explain what the Realtime API and Codex are for and how they differ from Claude's offerings.
- Pick a model for an agent step on capability, cost, latency and tool-calling reliability, run it through a gateway, and serve open-weight models yourself (later groups).
- Answer interview questions about provider differences with real field names.

**The big picture**

Every provider now offers the same core loop: send messages and tool definitions, receive a request to call a tool, run it, send the result back. The differences are in the packaging. Claude and OpenAI return typed lists (content blocks, output items). Gemini returns a list of typed steps. All three give you JSON Schema for tool inputs, a way to force or forbid tools, a way to control reasoning effort, and some tools that run on their servers. A neutral internal format and a thin adapter per provider is therefore a sound design, and the last topic of this group builds one. The expensive differences are not in the loop. They are in state (who stores the history), reasoning (what you must send back unchanged), limits and prices, and data handling.

> **Tip:** How the examples were checked. The official pages on developers.openai.com, aistudio.google.com (the Gemini API documentation), adk.dev and the Claude pages used in [The Claude platform for agent builders](#claudeplatform) were read on 2026-12-21, and ids, field names and limits were copied from them. Code was run with `anthropic` 2.14.0, `openai` 3.60.0, `openai-agents` 0.26.0, `google-genai` 3.6.1 and `google-adk` 2.15.1 against scripted HTTP transports (real SDK request building and response parsing, no network, no key, no paid call). A line says where something was checked only by reading, or only against the installed SDK types. Model names, prices and limits change often. The model lists below are a snapshot of one day.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Proprietary model platforms

This group covers the two largest hosted alternatives to Claude. The first topic is OpenAI's main API, the Responses API, with its function calling, structured outputs and Agents SDK. The second covers two products that are easy to confuse with it: the Realtime API for voice agents and Codex, OpenAI's coding agent. The third is the Gemini API, which has recently changed its default interface.

The fourth topic puts the three side by side and builds a small adapter, so that your agent loop does not depend on one provider. A data engineer will recognise the idea: it is the same job as a database abstraction layer, where one query goes in and three dialects come out, and the dialects are close enough to make it work but different enough to cause bugs.

### OpenAI: Responses API, function calling and structured outputs

::: plain
Think of two shipping companies that carry the same parcels but use different labels. Claude's Messages API and OpenAI's Responses API both carry a conversation, tool requests and tool results. They use different words for the same things, and they disagree about who keeps the conversation.
:::

**Responses versus Chat Completions.** OpenAI has two main chat endpoints. Chat Completions (`POST /v1/chat/completions`) is the older one and is still supported. Its request shape is copied by vLLM, Ollama and many gateways, which is why [Tool use and function calling](#tools) covers it. The Responses API (`POST /v1/responses`) is the newer one, and the migration guide says it is recommended for all new projects. The Assistants API was sunset on August 26, 2026 and is no longer available.

| | Chat Completions | Responses |
| --- | --- | --- |
| Input | `messages` array | `input` (a string or a list of items), plus `instructions` |
| Output | `choices[]` | `output[]` of typed items, and the SDK helper `output_text` |
| Function tool shape | nested `function` object | fields at top level: `type`, `name`, `description`, `parameters`, `strict` |
| Structured output | `response_format` | `text.format` |
| Stored by default | depends on project settings | yes, set `store: false` to turn it off |
| Built-in tools | none | `web_search`, `file_search`, `code_interpreter`, computer use, remote MCP, `image_generation` |
| Streaming | `delta` chunks | typed events such as `response.output_text.delta` |

[[fig:models_responses]]

**The same loop, twice.** The tool, the handler and the question are identical. The Claude loop keeps the assistant's content blocks and answers every `tool_use` with a `tool_result` in one user message.

```python
import json, anthropic
client = anthropic.Anthropic()

TOOLS = [{"name": "get_row_count", "description": "Row count of one table.", "strict": True,
          "input_schema": {"type": "object", "properties": {"table": {"type": "string"}},
                           "required": ["table"], "additionalProperties": False}}]
HANDLERS = {"get_row_count": lambda table: 1204}

def run(question, model="claude-sonnet-5-6"):
    messages = [{"role": "user", "content": question}]
    while True:
        r = client.messages.create(model=model, max_tokens=1024, system="You are an ops assistant.",
                                   tools=TOOLS, messages=messages, thinking={"type": "adaptive"},
                                   output_config={"effort": "low"})
        messages.append({"role": "assistant", "content": r.content})
        calls = [b for b in r.content if b.type == "tool_use"]
        if not calls:
            return "".join(b.text for b in r.content if b.type == "text")
        messages.append({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": c.id, "content": json.dumps(HANDLERS[c.name](**c.input))}
            for c in calls]})
```

The OpenAI loop appends every output item to `input`, in order, and answers each `function_call` with a `function_call_output` item. `arguments` is a JSON string, so it needs `json.loads`.

```python
import json
from openai import OpenAI
client = OpenAI()

TOOLS = [{"type": "function", "name": "get_row_count", "description": "Row count of one table.",
          "parameters": {"type": "object", "properties": {"table": {"type": "string"}},
                         "required": ["table"], "additionalProperties": False},
          "strict": True}]

def run(question, model="gpt-6.2-sol"):
    items = [{"role": "user", "content": question}]
    while True:
        r = client.responses.create(model=model, instructions="You are an ops assistant.",
                                    tools=TOOLS, input=items, reasoning={"effort": "low"}, store=False)
        items += r.output                       # keep every output item, in order
        calls = [i for i in r.output if i.type == "function_call"]
        if not calls:
            return r.output_text
        for c in calls:
            out = HANDLERS[c.name](**json.loads(c.arguments))
            items.append({"type": "function_call_output", "call_id": c.call_id, "output": json.dumps(out)})
```

Both scripts were run with scripted replies (a tool call, then a text answer) and printed `sales.orders has 1204 rows.`. The second OpenAI request ended with `{'type': 'function_call_output', 'call_id': 'call_a', 'output': '1204'}`.

**Models.** The models page lists four flagship ids, all with 1.05M tokens of context and 128K tokens of output: `gpt-6.3-astra` ($8 input / $40 output per million tokens, the hardest projects), `gpt-6.2-sol` ($2 / $10, the everyday model for work, coding and agents), `gpt-6.1-terra` ($1 / $5, fast, visual reasoning and computer use) and `gpt-6-luna` ($0.10 / $0.50, high-volume focused tasks). One trap: other pages use other ids in their examples (the Codex configuration example uses `gpt-6.1-sol`), so read the models page and pin the id you tested.

**Function calling details.** Strict mode needs `additionalProperties: false` on every object and every property listed in `required`. An optional field stays in `required` and adds `"null"` to its type. In Responses, leaving `strict` out makes the API try strict form and fall back to non-strict, so set it explicitly. `tool_choice` takes `"auto"`, `"required"`, `"none"`, `{"type": "function", "name": ...}` and `allowed_tools` (a restricted subset with a `mode`). `parallel_tool_calls: false` limits a turn to zero or one call.

**Structured outputs.** For a final answer that must match a schema, put it in `text.format` as `{"type": "json_schema", "name": ..., "schema": ..., "strict": True}`. In Python, pass a Pydantic class to `client.responses.parse(..., text_format=Triage)` and read `output_parsed`. With a scripted reply this returned `severity='high' summary='disk full'`. A refusal need not follow your schema, so check the message content for a `refusal` part and check `status` for `incomplete` before parsing. The Claude mirror is `output_config.format` with `messages.parse` ([The Claude platform for agent builders](#claudeplatform)).

**Reasoning effort.** OpenAI sets it with `reasoning={"effort": ...}`. The documented values are `none`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`, with `medium` as the default, but each model accepts a subset (some reject `none` or `minimal`). Add `"summary": "auto"` to get summaries in the `reasoning` item. Claude's equivalent is `thinking={"type": "adaptive"}` plus `output_config={"effort": ...}`. OpenAI's `max_output_tokens` includes reasoning tokens.

**Mapping from Claude to OpenAI.**

| Claude Messages API | OpenAI Responses API |
| --- | --- |
| `messages` and `system` | `input` items and `instructions` |
| `content` blocks | `output` items (`message`, `reasoning`, `function_call`) |
| `tool_use` (`id`, `input` as object) | `function_call` (`call_id`, `arguments` as JSON string) |
| `tool_result` in a user message | `function_call_output` item |
| `input_schema` | `parameters` |
| `output_config.format` | `text.format` |
| `thinking` adaptive and `effort` | `reasoning.effort` and `reasoning.summary` |
| web search server tool | `{"type": "web_search"}` |
| stateless (you resend history) | stateful by default: `previous_response_id` or `store: false` |

**Built-in tools.** Adding `{"type": "web_search"}` to `tools` lets the model search on OpenAI's side. The output then holds `web_search_call` items and a `message` whose text carries `url_citation` annotations. The guide states: a 128k-token search context window even when the model's window is larger, `max_tool_calls` to cap built-in calls in one response, up to 100 `allowed_domains` or `blocked_domains`, and `search_context_size` of `low`, `medium` or `high`. This is the same idea as Claude's server tools in [The Claude platform for agent builders](#claudeplatform): the provider runs the tool, and the citation shapes differ.

**The Agents SDK.** The Agents SDK (`pip install openai-agents`) runs this loop for you. It uses the Responses API by default for OpenAI models and can reach other providers through adapters. The full comparison with other frameworks is in [Agent frameworks](#frameworks).

```python
from agents import Agent, Runner, function_tool, ModelSettings
from openai.types.shared import Reasoning

@function_tool
def get_row_count(table: str) -> int:
    """Row count of one table."""
    return 1204

agent = Agent(name="Ops assistant", instructions="Answer with the tools.", model="gpt-6.2-sol",
              tools=[get_row_count], model_settings=ModelSettings(reasoning=Reasoning(effort="low")))
print(Runner.run_sync(agent, "How many rows in sales.orders?").final_output)
```

With a scripted Responses transport this printed `1204 rows.`. The schema generated from the type hints was sent with `strict: true`. Call `set_tracing_disabled(True)` in tests that must not touch the network.

> **Tip:** Checked against the official documentation on 2026-12-21: migrate to Responses, function calling, structured outputs, reasoning, web search, the models page and the Agents SDK home page. Schema size limits were not read, so none are stated. Code ran with `openai` 3.60.0, `openai-agents` 0.26.0 and `anthropic` 2.14.0 against scripted transports. No live OpenAI call was made.

::: deeper
**State and data retention.** Responses stores by default. You continue a chat with `previous_response_id`, replay the output items yourself, or use the Conversations API. Prior input tokens in a chain are still billed, so chaining saves bandwidth, not money. For stateless or zero data retention use, set `store: false` and keep the returned reasoning items: they carry `encrypted_content` by default, and you pass them back in later requests, in the original order. Claude is simpler: the API is stateless and thinking blocks are part of the assistant content you send back.

**Reasoning items and function calls.** Send back the reasoning items that came with the calls together with the tool outputs, or use `previous_response_id`. The Claude parallel is returning thinking blocks unchanged in the assistant turn.

**Chat Completions is not going away.** Open-weight servers copy it, so code that must also run against vLLM, Ollama or a gateway should keep a Chat Completions path.

> **Interview:** "Your team has an agent on Claude and wants to try OpenAI. What changes?" The loop does not change. The field names do: `input_schema` becomes `parameters`, `tool_use` becomes a `function_call` item with a JSON string `arguments`, and the result goes back as a `function_call_output` item with `call_id`. Structured output moves from `output_config.format` to `text.format`, and effort from `output_config.effort` to `reasoning.effort`. The behaviours I would test are state (Responses stores by default, so I set `store` on purpose), strict mode on schemas, and whether reasoning items are passed back. I would keep one neutral tool spec and write a small adapter, then run my evaluation set on both before switching.
:::

::: check
?? Which field carries the tool's arguments in a Responses `function_call` item, and what type is it?
`arguments`, a JSON string that you parse with `json.loads`. Claude's `tool_use` block has `input`, already an object.

?? What must be true of a schema for `strict: true` on a function tool?
`additionalProperties` must be `false` on every object and every property must be listed in `required`. Optional values stay in `required` with `"null"` added to their type.

?? You set `max_output_tokens` low on a reasoning model and get no visible text. Why?
The cap includes reasoning tokens, so the response is `incomplete` with reason `max_output_tokens`.
:::

::: resources
- Docs: [Migrate to the Responses API](https://developers.openai.com/api/docs/guides/migrate-to-responses) · differences from Chat Completions, state, status
- Docs: [Function calling](https://developers.openai.com/api/docs/guides/function-calling) · tool shape, strict mode, tool_choice, streaming events
- Docs: [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · text.format, parse helper, refusals
- Docs: [Reasoning models](https://developers.openai.com/api/docs/guides/reasoning) · effort, summaries, reasoning items
- Docs: [Web search](https://developers.openai.com/api/docs/guides/tools-web-search) · the built-in tool and its limits
- Docs: [Models](https://developers.openai.com/api/docs/models) · current ids, context and prices
- Docs: [OpenAI Agents SDK for Python](https://openai.github.io/openai-agents-python/) · agents, runner, tools, handoffs
- Video: [Build Hour: Responses API](https://www.youtube.com/watch?v=hNr5EebepYs) · OpenAI, OpenAI Build Hour on the Responses API
:::

### OpenAI Realtime and Codex

::: plain
These are two different products that share a company name. The Realtime API is a phone line to a model: audio goes in, audio comes out, and the model can pick up your tools in the middle of the call. Codex is a software engineer you hand a ticket to: it reads the repository, edits files, runs commands and brings back a diff. One is for talking to users, the other is for working on code.
:::

**The Realtime API.** A text agent works in turns. A voice agent cannot wait: people interrupt and pause, and a delay of a second feels broken. The Realtime API keeps one session open and streams audio both ways. The alternative is a pipeline of three services, which is easier to log and test but adds a delay at each hop.

[[fig:models_voice]]

The guides give these facts:

| Item | Value |
| --- | --- |
| Model id used in the examples | `gpt-realtime-2.1` |
| Browser or mobile transport | WebRTC, session set up through `/v1/realtime/calls` |
| Server transport | WebSocket at `wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1`, header `Authorization: Bearer $OPENAI_API_KEY` |
| Browser credentials | your server calls `POST /v1/realtime/client_secrets` and hands the browser a short-lived key |
| Audio formats | `audio/pcm` at 24000 Hz (default) or 16000 Hz, mono, signed 16-bit little-endian; `audio/pcmu` and `audio/pcma` at 8000 Hz (G.711) |
| Events named in the guides | `session.created`, `session.update`, `session.updated`, `response.output_audio.delta`, `response.output_audio_transcript.delta`, `response.output_text.delta`, `error` |

Never put the real API key in browser code. The guide also describes a second WebSocket product, "GPT-Live", at `wss://api.openai.com/v1/live/sessions`, with its own event names (`session.start`, `session.input_audio.append`, `session.output_audio.delta`).

The easiest way in from Python is the Agents SDK, which has a realtime flavour. Tools attach to the agent exactly as in a text agent, and the audio transport stays in the session layer:

```python
from agents import function_tool
from agents.realtime import RealtimeAgent, RealtimeRunner

@function_tool
def get_row_count(table: str) -> int:
    """Row count of one table."""
    return 1204

agent = RealtimeAgent(name="Voice ops", instructions="Give short spoken answers.", tools=[get_row_count])
runner = RealtimeRunner(agent, config={"model_settings": {
    "model_name": "gpt-realtime-2.1", "turn_detection": {"type": "semantic_vad"}}})
# session = await runner.run()   # opens the connection: needs a key and a microphone, not run here
```

This was constructed but not connected: the agent held the tool `get_row_count` and `runner.run` has the signature `(*, context, model_config)`. The installed SDK types list `server_vad` and `semantic_vad` as turn detection types (the realtime guide itself does not name them), and the `openai` package exposes the client events `SessionUpdateEvent`, `InputAudioBufferAppendEvent`, `InputAudioBufferCommitEvent`, `ConversationItemCreateEvent` and `ResponseCreateEvent`. No live session was opened.

The Claude pages read for this course describe text and image input and no audio endpoint, so a Claude voice agent is a pipeline with speech services from elsewhere. Gemini's Live API is in the next topic.

**Codex.** Codex is OpenAI's coding agent, and the docs list it as several surfaces over one service: the ChatGPT desktop and mobile apps and the web, the Codex CLI, the Codex IDE extension and Codex Cloud. The docs now live on `learn.chatgpt.com`.

The CLI installs with `curl -fsSL https://chatgpt.com/codex/install.sh | sh` (the docs also have npm and Homebrew tabs whose commands were not read). Run `codex` in a project directory and sign in with ChatGPT. Slash commands include `/init` (creates an `AGENTS.md`), `/status`, `/permissions`, `/model` (model and reasoning effort) and `/review`. `codex exec` runs it non-interactively in scripts and pipelines, and `codex mcp` manages MCP servers. Configuration lives in `~/.codex/config.toml`, and `.codex/config.toml` in a repository loads only for trusted projects:

```toml
model = "gpt-6.2-sol"
approval_policy = "on-request"     # the page also mentions "never"; "untrusted" is retired
sandbox_mode = "workspace-write"   # "danger-full-access" also exists
```

The keys and example values are from the configuration page, which does not list every allowed value. The TOML was parsed with `tomllib`. Named permission profiles (`:read-only`, `:workspace`, `:danger-full-access`) are selected with `default_permissions`.

**AGENTS.md.** Codex reads instruction files before it starts work. In the global folder (`~/.codex`, or `CODEX_HOME`) it takes the first non-empty of `AGENTS.override.md` and `AGENTS.md`. Then it walks from the project root down to the current folder, takes at most one file per folder (override first, then `AGENTS.md`, then any names in `project_doc_fallback_filenames`), and joins them root first with blank lines between. Files nearer to your work come later, so they win. Discovery runs once per run, and the combined text is capped at 32 KiB by default (`project_doc_max_bytes`). [Other standards: agent skills, AGENTS.md and OpenAPI tools](#mcp) covers the format itself.

[[fig:models_agentsmd]]

The function below is a small model of those documented rules, not Codex code. With a global `AGENTS.md`, a repository `AGENTS.md` and a service folder holding both an override and a normal file, it printed the global file, the repository file and only the override, in that order.

```python
from pathlib import Path

def first_file(folder, names=("AGENTS.override.md", "AGENTS.md")):
    for n in names:
        p = folder / n
        if p.is_file() and p.read_text().strip():
            return p

def load_instructions(codex_home, project_root, cwd, limit=32 * 1024):
    files = [f for f in [first_file(codex_home)] if f]
    folders = [project_root] + [d for d in reversed(cwd.parents) if project_root in d.parents]
    folders += [cwd] if cwd != project_root else []
    files += [f for f in map(first_file, folders) if f]
    out, size = [], 0
    for f in files:
        text = f.read_text()
        if size + len(text.encode()) > limit:
            break
        out.append((str(f), text)); size += len(text.encode())
    return out
```

**Codex Cloud.** Cloud tasks run in their own workspace and keep running while your computer sleeps. An environment holds the repositories, install script, network settings, secrets and who may use it. Network options are all public internet, package manager domains only, or extra allowed domains, and the page recommends limiting destinations. You review the changes and then commit or open a pull request.

| | Codex | Claude |
| --- | --- | --- |
| Terminal agent | Codex CLI | Claude Code |
| Instructions file | `AGENTS.md` | `CLAUDE.md` (can import `@AGENTS.md`) |
| Non-interactive | `codex exec` | `claude -p` |
| Config | `~/.codex/config.toml`, `.codex/config.toml` | `.claude/settings.json` and others |
| Permissions | `approval_policy`, `sandbox_mode` | `permission_mode`, allow and deny rules |
| MCP | `codex mcp` | `claude mcp add` |
| Hosted | Codex Cloud environments | Managed Agents environments |

The full Claude side is in [The Claude platform for agent builders](#claudeplatform).

> **Pitfall:** A cloud agent with open internet access and secrets can be steered by text in a web page or an issue. Start with package-manager-only network access, keep secrets out of the environment unless a task needs them, and read every diff before you merge.

> **Tip:** Checked against the official documentation on 2026-12-21: the Realtime guide and its WebSocket page, and the Codex CLI, configuration, AGENTS.md and cloud pages. Install commands for Windows, npm and Homebrew, the `codex exec` flags and the approval and sandbox value lists were not on the pages read, so none is given. The Agents SDK code ran with `openai-agents` 0.26.0 and the TOML with Python's `tomllib`.

::: deeper
**Why Realtime is stateful in a different way.** A Realtime session is a long-lived connection with server-side voice activity detection, so the server decides when the user has finished speaking and can cut the model off when the user interrupts. That is why you need an output guardrail on the spoken answer. The Agents SDK's realtime config has fields for `output_guardrails`, `async_tool_calls` and `turn_detection`.

**What is the same as Claude Code.** Both are loops of model calls and tool calls with a permission layer, both read a repository instruction file, both can run headless in CI and both speak MCP. The real differences are the model behind them, the sandbox defaults and the hosted offering. Compare them on your own repository with the same task, as in [Evaluation and observability](#eval).

**Instruction files are code.** A hostile `AGENTS.md` is a prompt injection you installed. Review files from third-party repositories before running any coding agent in them.

> **Interview:** "A customer wants a voice agent that can look up orders. How do you build it?" Either a pipeline or a realtime model session. I would start with the pipeline if I need transcripts, per-step logging and tests, and use a realtime session when response time matters most. In both cases the tools are normal function tools with the same schemas and permissions as a text agent, and an ephemeral key keeps the real API key on my server. Spoken output needs its own guardrail because the user cannot scroll back.
:::

::: check
?? Why does your server call `/v1/realtime/client_secrets`?
To create a short-lived credential for a browser or mobile client, so the real API key never leaves the server.

?? In which order does Codex combine instruction files, and which wins?
The global file first, then the project root down to the current folder, joined with blank lines. Later files, nearer to the work, override earlier ones. Each folder gives at most one file, and `AGENTS.override.md` is checked before `AGENTS.md`.

?? Name two things a Codex Cloud environment configures.
Any two of: repositories, install script, network settings, environment variables and secrets, who can use it.
:::

::: resources
- Docs: [Realtime API](https://developers.openai.com/api/docs/guides/realtime) · connection methods, session, client secrets
- Docs: [Realtime with WebSocket](https://developers.openai.com/api/docs/guides/realtime-websocket) · endpoint, headers, audio formats
- Docs: [Codex CLI](https://developers.openai.com/codex/cli) · install, slash commands, MCP
- Docs: [Codex AGENTS.md guide](https://developers.openai.com/codex/agent-configuration/agents-md) · discovery order and size limit
- Docs: [Codex configuration basics](https://developers.openai.com/codex/config-file/config-basic) · config.toml keys and profiles
- Docs: [Codex cloud](https://learn.chatgpt.com/docs/cloud) · environments and network access
- Spec: [AGENTS.md](https://agents.md/) · the open instruction-file convention
- Video: [Build Hour: GPT-Realtime-2](https://www.youtube.com/watch?v=qGS9Ghnq1RU) · OpenAI, OpenAI Build Hour on GPT-Realtime-2
:::

### Google Gemini API

::: plain
The Gemini API is like a database that has just shipped a second query interface. The old one, `generateContent`, still works and is fully supported. The new one, the Interactions API, is where new features arrive first. You choose one for new code, and you need to be able to read the other because most examples on the internet use it. Gemini also has the one thing Claude does not: a free tier, which is why so many prototypes start there.
:::

**Two interfaces.** The Interactions API (`POST https://generativelanguage.googleapis.com/v1beta/interactions`, Python `client.interactions.create`) became generally available in June 2026. The docs recommend it for all new development and call `generateContent` "legacy" but "fully supported". One catch: the Batch API still uses `generateContent`. The Python package is `google-genai` (2.3.0 or later for Interactions; 3.6.1 was used here). The installed SDK posted to `/v1/interactions`, so the version segment differs from the doc's REST example. The core object is an `Interaction`: one complete turn holding a list of typed `steps` (`thought`, `function_call`, `function_result`, `model_output`, and server tool steps such as `google_search_call`). The SDK helper `output_text` joins the text.

[[fig:models_interaction]]

**Models, prices and the free tier.** The models page lists these text and agent ids; the pricing page gives the standard price per million tokens (input / output):

| Model id | Price | Free tier |
| --- | --- | --- |
| `gemini-4-carbon` (strongest reasoning) | $4 / $20 | not available |
| `gemini-4-neon` | $3 / $15 | not available |
| `gemini-helium` (speed and parallel subagents) | $1.50 / $7.50 | free of charge |
| `gemini-3.6-flash` | $0.75 / $3.75 until Dec 31, 2026, then $1.50 / $7.50 | free of charge |
| `gemini-3.5-flash-lite` | $0.30 / $2.50 | free of charge |

The first three have a 1M-token context. `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.1-flash-lite` also exist. Free means free of charge for input and output, but the pricing page says free-tier content is used to improve Google's products and paid-tier content is not. Never send customer data through the free tier. Limits are counted per project, not per key, in requests per minute, input tokens per minute and requests per day. There are four tiers (Free, Tier 1, 2, 3) tied to billing, and the exact numbers per model are shown in AI Studio and are not guaranteed. Claude has no free tier ([The Claude platform for agent builders](#claudeplatform)).

**Function calling.** The shape is closest to OpenAI's. Tools are dicts with `type`, `name`, `description` and `parameters`. Calls come back as `function_call` steps and results go in as `function_result` steps. Three details differ. `arguments` is already an object, not a JSON string. Tool declarations are not stored with the interaction, so resend `tools` on every request. And the status is `requires_action` while a call waits for you.

```python
import json
from google import genai
client = genai.Client()                      # reads GEMINI_API_KEY from the environment

TOOLS = [{"type": "function", "name": "get_row_count", "description": "Row count of one table.",
          "parameters": {"type": "object", "properties": {"table": {"type": "string"}},
                         "required": ["table"]}}]
HANDLERS = {"get_row_count": lambda table: 1204}

def run(question, model="gemini-helium"):
    kw = dict(model=model, system_instruction="You are an ops assistant.", tools=TOOLS,
              generation_config={"thinking_level": "low"})
    i = client.interactions.create(input=question, **kw)
    while i.status == "requires_action":
        results = []
        for step in i.steps:
            if step.type == "function_call":
                out = HANDLERS[step.name](**step.arguments)
                results.append({"type": "function_result", "name": step.name, "call_id": step.id,
                                "result": [{"type": "text", "text": json.dumps(out)}]})
        i = client.interactions.create(input=results, previous_interaction_id=i.id, **kw)
    return i.output_text
```

With scripted replies this printed `sales.orders has 1204 rows.`. The second request carried `previous_interaction_id` `int_1` and the result's `call_id` `fc_1`. `tool_choice` lives in `generation_config` (`auto`, `any`, `none`, `validated`).

**Structured output.** Pass `response_format={"type": "text", "mime_type": "application/json", "schema": ...}`, for example `Triage.model_json_schema()` from Pydantic, and validate with `model_validate_json(interaction.output_text)`. Supported types are `string`, `number`, `integer`, `boolean`, `object`, `array` and `null` (inside a type array). The docs say `minLength`, `maxLength`, `minProperties`, `maxProperties` and `uniqueItems` are silently ignored, `allOf` is ignored, and `oneOf` behaves like `anyOf`. Validate those in your own code. Too large or deep a schema can fail with `400 INVALID_ARGUMENT`. A scripted reply parsed to `severity='high' summary='disk full'`. Claude's strict mode rejects some of these keywords instead of ignoring them.

**Grounding, thinking and reasoning.** `tools=[{"type": "google_search"}]` turns on grounding with Google Search. The answer comes in `google_search_call` and `model_output` steps, and citations are `url_citation` annotations with `url`, `title`, `start_index` and `end_index`. For Gemini 3 and newer, billing counts every unique non-empty query the model runs, including uncited ones, so the queries shown can undercount. The pricing page lists 5,000 free search requests a month (shared across Gemini 3 and newer), then $14 per 1,000, a default of 1,500 a day, and no free-tier grounding for most Gemini 3 models.

Thinking is set with `generation_config={"thinking_level": ...}` (`minimal`, `low`, `medium`, `high`, `xhigh`; support varies by model) and `"thinking_summaries": "auto"` for summaries in `thought` steps. Thinking is on by default and thinking tokens are billed (`usage.total_thought_tokens`). The scripted run parsed the steps, the `url_citation` annotation and `total_thought_tokens`.

**Live API.** For voice and video, the Live Interactions API runs over WebRTC (`/v1beta/interactions/{id}:webrtc`) or WebSocket (`wss://generativelanguage.googleapis.com/v1beta/interactions/live`); the older BidiGenerateContent Live API is WebSocket only. Model ids include `gemini-live-1` (GA) and `gemini-live-duplex-1` (v1beta). Input is Opus over WebRTC or 16 kHz 16-bit PCM and output is 24 kHz 16-bit PCM. Your backend mints ephemeral tokens for browsers, as with OpenAI's Realtime API.

**Embeddings.** `client.models.embed_content(model="gemini-embedding-2", contents=..., config=types.EmbedContentConfig(output_dimensionality=768))`. The default size is 3072 and the range is 128 to 3072. `gemini-embedding-2` takes no `task_type`: you put the task in the text, such as `task: search result | query: ...` for queries and `title: none | text: ...` for documents. Input is limited to 8,192 tokens and longer inputs are silently truncated. Embedding storage and search belong to the data engineering course on [RAG and vector databases](index.html#aiml).

**ADK.** ADK (`pip install google-adk`) is an open-source, Apache 2.0 agent framework "tuned first for Gemini". `from google.adk import Agent` with `model="gemini-helium"` and plain Python functions as `tools` constructed correctly. Claude and GPT have dedicated connectors, and LiteLLM reaches 100+ models. See [Agent frameworks](#frameworks).

| Claude Messages API | Gemini Interactions API |
| --- | --- |
| `system` | `system_instruction` |
| `messages` | `input`, plus `previous_interaction_id` |
| `content` blocks | `steps` |
| `tool_use`, `input` object | `function_call` step, `id`, `name`, `arguments` object |
| `tool_result` | `function_result` step, `call_id`, `result` |
| `input_schema` | `parameters` |
| `output_config.format` | `response_format` |
| adaptive thinking, `effort` | `generation_config.thinking_level` |
| `stop_reason: tool_use` | `status: requires_action` |
| web search tool | `{"type": "google_search"}` |

> **Tip:** Checked against the official documentation on 2026-12-21: Interactions overview, function calling, structured output, thinking, Google Search, streaming, Live API, models, pricing, rate limits, embeddings and the adk.dev home page. `google-genai` 3.6.1 sent every request here to a scripted transport and parsed the scripted replies. Rate limit numbers, the `generateContent` code path and live behaviour were not checked.

::: deeper
**State.** By default (`store: true`) the server keeps the history and you send only new input plus `previous_interaction_id`. With `store: false` you resend everything, including `thought` and `function_call` steps exactly as received. Stateless mode cannot be combined with background execution. Retention is 55 days on the paid tier and 1 day on the free tier. Claude is stateless by default, so this is the biggest design difference.

[[fig:models_geministate]]

**Thought signatures.** Each `thought` step carries an encrypted `signature`. In stateful mode the server manages it. In stateless mode you return the steps unchanged, and the docs say a missing signature on tool-search steps fails with 400. The Claude parallel is returning thinking blocks unchanged.

**Legacy code.** Most older Gemini examples use `client.models.generate_content` with `types.FunctionDeclaration` and `function_response` parts, as sketched in [Tool use and function calling](#tools). That path keeps working. The migration guide maps `contents` to `input`, structured output settings to a top-level `response_format`, and `function_response` to `function_result`.

> **Interview:** "Why would you prototype on Gemini and ship on something else?" The free tier gives cheap experiments, but it is rate limited and free-tier content may be used to improve Google's products, so no customer data goes through it. I keep the model behind my adapter, use a paid tier or another provider for production, and rerun my evaluation set on each model. I also watch the stateful default: the Interactions API stores history on Google's side, so I set `store` on purpose.
:::

::: check
?? What does `status: requires_action` mean on an Interaction?
The model asked for a client function call. Run it and send a `function_result` step with `previous_interaction_id`.

?? Why must you resend `tools` on every Interactions request?
Tool declarations are not stored with the interaction.

?? Which `gemini-embedding-2` setting replaces `task_type`?
The task is written into the text itself, for example `task: search result | query: ...`.
:::

::: resources
- Docs: [Interactions API overview](https://aistudio.google.com/docs/interactions-overview) · steps, state, status of generateContent
- Docs: [Function calling](https://aistudio.google.com/docs/function-calling) · tools, steps, tool_choice
- Docs: [Structured outputs](https://aistudio.google.com/docs/structured-output) · response_format and supported keywords
- Docs: [Grounding with Google Search](https://aistudio.google.com/docs/google-search) · citations and billing
- Docs: [Live API](https://aistudio.google.com/docs/live-api) · transports, models, audio formats
- Docs: [Pricing](https://aistudio.google.com/docs/pricing) · free tier and paid tiers
- Docs: [Rate limits](https://aistudio.google.com/docs/rate-limits) · limits per tier
- Docs: [Agent Development Kit](https://adk.dev/) · Gemini-first agent framework
- Video: [Function calling with the Gemini API](https://www.youtube.com/watch?v=mVXrdvXplj0) · Google Cloud Tech, function calling with the Gemini API
- Video: [Build agents with Gemini API](https://www.youtube.com/watch?v=OdrOmc_RX8A) · Google for Developers, building agents with the Gemini API
:::

### Comparing tool calling across providers

::: plain
Every provider speaks the same sentence: "please run this function with these arguments, and tell me what happened". They differ in grammar. One sends the arguments as an object, another as a string. One wants the results in a single message, another wants separate items. If you write your agent in the neutral sentence and keep three small translators at the edge, a provider switch becomes a config change instead of a rewrite.
:::

This topic puts the three providers from this group side by side on the five places where tool calling actually differs, then builds the translators. 

**1. Schema dialects.** All three take a JSON Schema for the arguments, but the wrapper and the strict rules differ.

| | Claude | OpenAI Responses | Gemini Interactions |
| --- | --- | --- | --- |
| Definition | `name`, `description`, `input_schema` | `type: "function"`, `name`, `description`, `parameters`, `strict` | `type: "function"`, `name`, `description`, `parameters` |
| Strictness | `strict: true`; `additionalProperties: false`; no recursion, `oneOf`, `minimum` or `maxLength` | `strict: true`; `additionalProperties: false`; every property in `required` | no strict flag on the page; `tool_choice` mode `validated` |
| Stored by the server | no, send every time | no, send every time | no, send every time |

A neutral spec of `name`, `description` and a JSON Schema with `additionalProperties: false` and all properties required works on all three. Keep it inside that intersection. Keywords such as `minLength` are rejected by Claude's strict mode and ignored by Gemini's structured output, so enforce them in your handler.

**2. Parallel calls.** One reply can contain several calls. Claude returns several `tool_use` blocks, OpenAI several `function_call` items and Gemini several `function_call` steps. Run independent ones concurrently, and answer all of them before the model continues: one `tool_result` per `tool_use_id` in one user message for Claude, one `function_call_output` per `call_id` for OpenAI, and one `function_result` step per `call_id` in the next `input` for Gemini. A scripted two-call reply made all three adapters below return both results. To prevent parallel calls, OpenAI has `parallel_tool_calls: false`. Claude has a `disable_parallel_tool_use` option on `tool_choice` (see [The Claude platform for agent builders](#claudeplatform)), which was not re-checked for this topic.

**3. Forcing a tool.**

| Meaning | Claude `tool_choice` | OpenAI `tool_choice` | Gemini `generation_config.tool_choice` |
| --- | --- | --- | --- |
| Model decides | `auto` | `"auto"` | `auto` |
| Must call some tool | `any` (a 400 on current Fable, Mythos, Opus and Sonnet; Haiku 5.5 accepts it) | `"required"` | `any` |
| Must call this one | `tool` and a name (same limit as `any`) | `{"type": "function", "name": ...}` | `allowed_tools` with mode `any` |
| No tools | `none` | `"none"` | `none` |

**4. Result formats.**

| | Claude | OpenAI | Gemini |
| --- | --- | --- | --- |
| Where it goes | `tool_result` block in a `user` message | `function_call_output` item in `input` | `function_result` step in `input` |
| Link to the call | `tool_use_id` | `call_id` | `call_id` (and `name`) |
| Content | string or blocks | string (an array for images or files) | list of text parts holding JSON |
| Error flag | `is_error: true` | none, say so in the text | the installed SDK type has `is_error` (not shown in the guide) |
| Call arguments | `input`, an object | `arguments`, a JSON string | `arguments`, an object |

**5. Streaming arguments.** Partial arguments arrive as text fragments of JSON that you concatenate and parse only at the end. Claude sends `input_json_delta` events with `partial_json`, keyed by the block `index`. OpenAI sends `response.function_call_arguments.delta` events keyed by `output_index`, followed by `.done` with the full string. Gemini sends `step.delta` events with `delta.type` of `arguments_delta`, after a `step.start` that carries the call's `id` and `name`. One scripted stream per provider, split in the middle of `"sales.orders"`, rebuilt `{'table': 'sales.orders'}` through the real SDK stream parsers in all three cases.

**6. Reasoning round trips.** With reasoning on, the model's hidden reasoning must travel with the tool call.

| | What to send back |
| --- | --- |
| Claude | the assistant `content` unchanged, thinking blocks included |
| OpenAI | the `reasoning` output items together with the tool outputs, or `previous_response_id`; with `store: false`, keep `encrypted_content` |
| Gemini | `thought` and `function_call` steps unchanged in stateless mode, or `previous_interaction_id` |

The adapters below handle this the lazy and safe way: the Claude adapter stores `r.content` as received, the OpenAI adapter appends `r.output`, and the Gemini adapter uses the server-side state.

**The adapter.** One class per provider with the same `send` method. It takes either the user's text or the results of the previous calls, and returns the list of calls as `(id, name, arguments dict)` plus the text. The loop at the end knows nothing about any provider.

```python
import json

SPEC = {"name": "get_row_count", "description": "Row count of one table.",
        "parameters": {"type": "object", "properties": {"table": {"type": "string"}},
                       "required": ["table"], "additionalProperties": False}}
HANDLERS = {"get_row_count": lambda table: 1204}

class Claude:
    model = "claude-sonnet-5-6"
    def __init__(self, client): self.c, self.msgs = client, []
    def tools(self): return [{"name": SPEC["name"], "description": SPEC["description"],
                              "input_schema": SPEC["parameters"], "strict": True}]
    def send(self, user=None, results=None):
        if user: self.msgs.append({"role": "user", "content": user})
        if results: self.msgs.append({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": i, "content": out} for i, out in results]})
        r = self.c.messages.create(model=self.model, max_tokens=1024, tools=self.tools(), messages=self.msgs)
        self.msgs.append({"role": "assistant", "content": r.content})
        return ([(b.id, b.name, b.input) for b in r.content if b.type == "tool_use"],
                "".join(b.text for b in r.content if b.type == "text"))

class OpenAIResponses:
    model = "gpt-6.2-sol"
    def __init__(self, client): self.c, self.items = client, []
    def tools(self): return [{"type": "function", **SPEC, "strict": True}]
    def send(self, user=None, results=None):
        if user: self.items.append({"role": "user", "content": user})
        for i, out in results or []:
            self.items.append({"type": "function_call_output", "call_id": i, "output": out})
        r = self.c.responses.create(model=self.model, tools=self.tools(), input=self.items, store=False)
        self.items += r.output
        return ([(o.call_id, o.name, json.loads(o.arguments)) for o in r.output if o.type == "function_call"],
                r.output_text)

class GeminiInteractions:
    model = "gemini-helium"
    def __init__(self, client): self.c, self.prev = client, None
    def tools(self): return [{"type": "function", **SPEC}]
    def send(self, user=None, results=None):
        inp = user or [{"type": "function_result", "name": n, "call_id": i,
                        "result": [{"type": "text", "text": out}]} for i, n, out in results]
        r = self.c.interactions.create(model=self.model, input=inp, tools=self.tools(),
                                       previous_interaction_id=self.prev)
        self.prev = r.id
        return ([(s.id, s.name, s.arguments) for s in r.steps if s.type == "function_call"],
                r.output_text or "")

def run(p, question):
    calls, text = p.send(user=question)
    while calls:
        res = []
        for call_id, name, args in calls:
            out = json.dumps(HANDLERS[name](**args))
            res.append((call_id, name, out) if isinstance(p, GeminiInteractions) else (call_id, out))
        calls, text = p.send(results=res)
    return text
```

[[fig:models_adapter]]

With a scripted reply per provider (a call for `sales.orders`, then text), all three adapters printed `1204 rows.` through the same `run`. The captured second requests showed each provider's result shape: `{'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': 'toolu_1', 'content': '1204'}]}` for Claude, `{'type': 'function_call_output', 'call_id': 'call_1', 'output': '1204'}` for OpenAI, and a `function_result` step with `previous_interaction_id: 'int_1'` for Gemini. Retries, refusals and cost tracking are left out on purpose: add them once, in the loop.

> **Pitfall:** A neutral spec hides differences you still have to test. Claude gets the arguments as an object and OpenAI as a string. A tool that works with one can break with another when a model sends a number as `"2"`. Strict mode removes most of that on Claude and OpenAI; on Gemini, validate arguments in the handler and return the error as the tool result.

> **Tip:** Checked against the official documentation on 2026-12-21: the OpenAI function calling and migration guides, the Gemini function calling, streaming and structured output pages, and the Claude facts checked in [The Claude platform for agent builders](#claudeplatform). The adapters and the three stream parsers ran with `anthropic` 2.14.0, `openai` 3.60.0 and `google-genai` 3.6.1 against scripted transports. The OpenAI and Gemini stream bodies were written from the documented event names, so a live stream may carry extra fields.

::: deeper
**Where adapters stop working.** Server-side tools differ in kind: Claude's web search, OpenAI's `web_search` and Gemini's `google_search` each return their own result items and citation shapes, and the server decides how many searches run. Keep them outside the neutral spec. Reasoning controls differ too: effort runs `low` to `max` on Claude, `none` to `max` on OpenAI and `minimal` to `xhigh` on Gemini, and models accept different subsets.

**A gateway is the other way to do this.** LiteLLM and OpenRouter (third group) translate the shapes for you, usually into the Chat Completions format. That is quicker than writing adapters, but provider-specific parts (reasoning items, built-in tools, thought signatures) can be lost on the way.

**Test the seams.** Write one scripted test per provider for two parallel calls, a tool that raises, a refusal and a truncated reply. [Evaluation and observability](#eval) shows how to run one task set across models.

> **Interview:** "How would you make an agent portable across model providers?" I would keep one internal tool spec and one loop, and put the provider shape in a small adapter: render the tool, parse calls into id, name and a dict, and build the result. The traps are arguments as string or object, parallel results that must all be answered together, and reasoning state: Claude wants its thinking blocks sent back, OpenAI wants reasoning items or `previous_response_id`, Gemini wants thought steps or a stored interaction. I would test each adapter with scripted replies, run one evaluation set on every model, and keep provider-only features outside the portable core.
:::

::: check
?? Which of the three providers sends call arguments as a JSON string?
OpenAI: `arguments` on a `function_call` item. Claude's `tool_use.input` and Gemini's `function_call` step `arguments` are objects.

?? A reply has two tool calls. What must the next request contain on Claude?
One user message with two `tool_result` blocks, one per `tool_use_id`, before any other content.

?? Why should you concatenate streamed argument fragments before parsing?
Each fragment is partial JSON, such as `{"table": "sal`, which does not parse alone. Parse after the stop event.
:::

::: resources
- Docs: [Parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use) · Claude side
- Docs: [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling) · calls, outputs, streaming events
- Docs: [Gemini function calling](https://aistudio.google.com/docs/function-calling) · steps, modes, stateless mode
- Docs: [Gemini streaming](https://aistudio.google.com/docs/streaming) · step events and arguments_delta
- Docs: [Gemini thought signatures](https://aistudio.google.com/docs/thought-signatures) · reasoning state across turns
- Docs: [Define tools (Claude)](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) · descriptions and tool_choice
- Repo: [LiteLLM](https://github.com/BerriAI/litellm) · one interface over many providers
:::


## Open-weight models

An open-weight model is one whose trained weights you can download and run yourself. That is not the same as open source: the weights come with a licence, and the training data and code are usually not released. For an on-prem team this is the group that matters most. Data that cannot leave the building, a fixed monthly GPU bill instead of a per-token bill, and the freedom to pin an exact model version for years are all reasons to run weights yourself.

The first topic is a map of the main families and how to read a model card without being fooled by a headline number. The second is about choosing a model for each step of an agent, because an agent is not one call but many, and the best model for planning is rarely the best value for classifying a file name. Claude stays the reference point: the question is always which steps can move to something cheaper or local without breaking the loop from [Tool use and function calling](#tools).

### The open-weight families for agents

::: plain
Buying a car and renting one are different decisions. A hosted model is a rental: someone else keeps it running, and you pay by the mile. An open-weight model is a purchase: you carry the garage, the fuel and the repairs, but the car never changes under you, and nobody else sees where you drive. The model card is the sales sheet. It tells you the size, the fuel it needs and, in the fine print, who is allowed to drive it and for what.
:::

Six families cover most of what teams run for agents. The table is a snapshot read from each model card on 2026-12-23. Names, sizes and licences change within weeks, so treat the rows as examples of what to read, not as a ranking.

| Family | Card read | Licence | Size (total / active) | Context | Reasoning control |
| --- | --- | --- | --- | --- | --- |
| gpt-oss | `openai/gpt-oss-120b` | Apache-2.0 | 117B / 5.1B | not stated on the card | Low, Medium, High, set in the system prompt (`Reasoning: high`) |
| Qwen | `Qwen/Qwen4-35B-A3B` | apache-2.0 | 35B / 3B (plus 20B n-gram embedding and 2B for multi-token prediction) | 1,048,576 tokens | `reasoning_effort`: `xhigh`, `high`, `low`, `off` |
| DeepSeek | `deepseek-ai/DeepSeek-V4.1-Flash` | MIT License | 763B listed, 552B backbone / 8B per token in prefill, 16B in decode | up to 1M tokens | effort as an integer from 1 to 100 |
| Gemma | `google/gemma-4-31B-it` | Apache 2.0 | 31B dense (30.7B) | 256K tokens | `<|think|>` token in the system prompt |
| Mistral | `mistralai/NemoChonk-Flash-422B-A24B-Preview` | Mistral 5 Ecosystem Open-Weight License | 422.1B / 24.1B | 1M tokens | `reasoning_effort`: Low, High (default), Max |
| Llama | `meta-llama/Llama-4-Scout-17B-16E-Instruct` | Llama 4 Community License | 109B / 17B (16 experts) | 10M tokens | no reasoning mode stated |

[[fig:models_card]]

**Reading a card for an agent.** Five lines decide whether a model fits, and each maps to a deployment decision.

1. **Licence.** Apache-2.0 and MIT allow commercial use without further agreement. The Llama 4 licence has conditions: a company whose products had more than 700 million monthly active users in the preceding month must ask Meta for a licence, "Built with Llama" must be shown, and a distributed model built with Llama outputs must have a name that begins with "Llama". The Mistral card says Model-as-a-Service use, or use by organisations with annual revenue above $1B, needs a separate agreement. For an internal agent most of these do not bite, but legal should read them before you ship to customers.
2. **Total versus active parameters.** The models above are mostly mixture-of-experts: a router sends each token through a few experts, so only the active parameters do work. The total decides how much GPU memory the weights need; the active count decides how fast a token is produced. As arithmetic, the weights alone need about `parameters × bits per weight ÷ 8` bytes, so 117B at 4 bits is about 59 GB before the KV cache. The gpt-oss card says the model is designed to run on a single 80 GB GPU through MXFP4 quantisation of the expert weights.
3. **Context length.** A long context window is a limit on what the model accepts, not a promise that it uses the whole window well. Test your own long inputs.
4. **Chat template and tool format.** Each family writes tool calls differently, and the server must parse them back. gpt-oss was trained on the harmony response format and the card says it will not work correctly without it. The Hugging Face chat template applies it, but a hand-rolled prompt will not.
5. **Reasoning switch.** Reasoning models spend tokens thinking before they answer. The knob differs per family (see the last column), and the server may return the thinking in a separate field. Together's compatibility page names the field `reasoning` or `reasoning_content` depending on the model; Ollama's native chat puts it in `message.thinking`. Your loop must not mistake it for the answer.

**Tool-calling quality is a property of the whole stack.** The model, its chat template and the server's parser must agree. vLLM selects a parser with `--tool-call-parser`; its tool-calling page lists, among others, `mistral`, `llama3_json` and `llama4_pythonic` (Llama), `deepseek_v41`, `openai` (gpt-oss) and `qwen4`. SGLang uses the same flag with its own spellings, such as `gpt-oss`, `mistral`, `qwen` and `llama3`. A model served with the wrong parser looks like a bad model: the calls are written correctly but never parsed. The flags are covered later in this section, and the platform view in [Deploying and serving agents: on-prem and cloud](#platforms).

Here is the Claude loop's counterpart: the same call, once against Claude and once against an open-weight model served with vLLM. Only the client class and the tool wrapper change.

```python
# Claude: tools use input_schema, the reply holds tool_use blocks
import anthropic
r = anthropic.Anthropic().messages.create(
    model="claude-sonnet-5-6", max_tokens=1024, messages=msgs,
    tools=[{"name": "count_rows", "description": "Row count of one table.",
            "input_schema": schema}])

# Open weights behind vLLM: same schema, wrapped in a function object, arguments come back as a string
from openai import OpenAI
client = OpenAI(base_url="http://localhost:8000/v1", api_key="-")
r = client.chat.completions.create(
    model="openai/gpt-oss-120b", messages=msgs,
    tools=[{"type": "function", "function": {"name": "count_rows",
            "description": "Row count of one table.", "parameters": schema}}])
```

> **Pitfall:** Do not pick a model by size alone. A 35B model with 3B active parameters can need more memory than a 14B dense model and still run faster per token. Read both numbers, then measure on your own tasks (next topic).

> **Tip:** Checked against the official documentation on 2026-12-23: the model cards named in the table on huggingface.co, the vLLM tool calling page and the SGLang tool parser page. Where a card did not state a value (the gpt-oss context length, tool-call parser flags for Qwen), the table says so instead of guessing. The code blocks were checked as payloads and against a scripted OpenAI-compatible server with `openai` 3.60.0 and `anthropic` 2.14.0; no model was downloaded and no paid call was made.

::: deeper
**Dense versus mixture-of-experts.** A dense model uses all of its parameters for every token. A mixture-of-experts model has many expert blocks and a router that picks a few per token. The cost is memory (all experts must be loaded) and a more complex serving path; the gain is quality per unit of compute. Multi-token prediction heads, which the Qwen and Mistral cards mention, let the server draft several tokens at once and verify them, which speeds up decoding when the server supports it.

**Quantisation.** Quantised weights use fewer bits per parameter. The cards above show several forms: FP8 builds for Qwen, MXFP4 for gpt-oss, and quantised-aware-trained builds for Gemma in formats such as `q4_0-gguf`. A quantised model is a different model: its tool-call accuracy can drop more than its chat quality does, so evaluate the exact file you will serve, not the original.

**Reasoning variants.** Some families ship one model with an effort setting, others ship separate "thinking" and "instruct" builds. More reasoning usually means more output tokens, so higher latency and cost per step. Use low or off for routing and extraction steps, and high for planning.

> **Interview:** "We want to replace Claude with an open-weight model to keep data on-prem. What do you check first?" I check the licence for our use, then the model card for total and active parameters, context and the tool-call format. Then I check that the server has a matching parser, because a mismatch makes a good model look broken. I run our own tool-calling test set against the exact quantised build, compare it with Claude on the same cases, and only then decide which steps move. Steps that need strong planning may stay on Claude if policy allows, and the rest go to the local model.
:::

::: check
?? Why can a model with 3B active parameters still need a large GPU?
Memory holds all the experts, so it depends on the total parameter count (35B for Qwen4-35B-A3B), not the active count. The active count only sets compute per token.

?? A team serves a model and the tool calls arrive as plain text in `content`. What is the most likely cause?
The server's tool-call parser does not match the model's format (or auto tool choice is not enabled), so calls written by the model are never parsed into `tool_calls`.

?? Which licence line differs most between Llama 4 and gpt-oss?
Llama 4 uses a custom community licence with a 700 million monthly-active-user threshold, an attribution line and a naming rule. gpt-oss is Apache-2.0.
:::

::: resources
- Docs: [vLLM tool calling](https://docs.vllm.ai/en/latest/features/tool_calling/) · parser names and limits per model family
- Docs: [SGLang tool parser](https://docs.sglang.io/advanced_features/tool_parser.html) · its parser names
- Docs: [gpt-oss-120b model card](https://huggingface.co/openai/gpt-oss-120b) · harmony format, reasoning levels, serving commands
- Docs: [Qwen4-35B-A3B model card](https://huggingface.co/Qwen/Qwen4-35B-A3B) · thinking toggle and context
- Docs: [Gemma 4 31B model card](https://huggingface.co/google/gemma-4-31B-it) · thinking and tool use
- Docs: [Llama 4 Scout model card](https://huggingface.co/meta-llama/Llama-4-Scout-17B-16E-Instruct) · licence terms
- Video: [Gemma, DeepMind's Family of Open Models - Omar Sanseviero, Google DeepMind](https://www.youtube.com/watch?v=_gVFUEdhCyI) · AI Engineer, the Gemma family of open models
- Video: [Understand the Gemma 4 model family](https://www.youtube.com/watch?v=4oxA9o_OmWo) · Google for Developers, overview of the Gemma 4 model family
- Video: [Llama: The Open-Weight AI Model that's Changing How We Think About AI](https://www.youtube.com/watch?v=8c2LnKNoSmg) · IBM Technology, Llama as an open-weight model
:::


### Choosing a model for an agent step

::: plain
A kitchen does not use the head chef to wash vegetables. One agent run is many small jobs: read the request, pick a tool, fill in its arguments, check the result, write the answer. Some jobs need the best cook, most do not. The trick is to know which is which by tasting the output, not by guessing from the menu.
:::

An agent is a loop of model calls ([Tool use and function calling](#tools)), and each call has its own needs. Choosing one model for the whole agent means paying for the hardest step on every step. Choosing per step means you must be able to measure each step. The method has four parts.

**1. Name the steps and what each needs.**

| Step | What decides success | Usual fit |
| --- | --- | --- |
| Classify or route a request | latency, cost, a closed set of labels | small local model, structured output |
| Choose a tool and fill its arguments | tool-call reliability, valid JSON | mid-size model, strict schema if the server supports it |
| Plan a multi-step task | reasoning depth, long context | strongest model you may use, reasoning effort high |
| Summarise or rewrite | fluency, context length | mid-size model |
| Final answer with citations | faithfulness to retrieved text | model that follows instructions tightly |

[[fig:models_pickstep]]

**2. Build a small evaluation set from your own tasks.** Twenty to fifty cases are enough to see large gaps. Each case holds the user request, the expected tool and the expected arguments (or `None` when no tool should be called). [Evaluation and observability](#eval) covers larger suites and graders; this is the minimum that is worth running before any switch.

**3. Score what breaks agents, not only what reads well.** Three numbers per model: the arguments parse as JSON, the right tool was chosen, and the arguments match. Add latency per call and the failure count. The harness below talks to any OpenAI-compatible endpoint, so the same code scores Claude through a gateway, a hosted open model and a local one.

```python
import json, time
from openai import OpenAI

CASES = [("How many rows are in orders?", "count_rows", {"table": "orders"}),
         ("Rows in payments?", "count_rows", {"table": "payments"}),
         ("Which pipeline failed last?", "run_sql", None),   # args not checked
         ("Say hello.", None, None)]                        # no tool expected

def evaluate(base_url, model, tools, api_key="none"):
    client = OpenAI(base_url=base_url, api_key=api_key, max_retries=0)
    rows = []
    for question, tool, args in CASES:
        t0 = time.perf_counter()
        m = client.chat.completions.create(
            model=model, messages=[{"role": "user", "content": question}], tools=tools
        ).choices[0].message
        ms = (time.perf_counter() - t0) * 1000
        calls = m.tool_calls or []
        try:
            got = json.loads(calls[0].function.arguments) if calls else None
            valid = True
        except json.JSONDecodeError:
            got, valid = None, False
        rows.append({"valid": valid, "ms": ms,
                     "tool": (calls[0].function.name if calls else None) == tool,
                     "args": args is None or got == args})
    n = len(rows)
    return {k: sum(r[k] for r in rows) / n for k in ("valid", "tool", "args")} | {"ms": sum(r["ms"] for r in rows) / n}
```

Run against two scripted servers (a good one and one that mangled arguments, misnamed a table and truncated a JSON string), the harness printed `{'valid': 1.0, 'tool': 1.0, 'args': 1.0}` for the first and `{'valid': 0.75, 'tool': 0.75, 'args': 0.75}` for the second. The scripts only prove the scoring works; real numbers come from real endpoints.

**4. Escalate instead of choosing once.** A cascade tries the cheapest tier first, checks the reply with code, and moves to the next tier only when the check fails. The check must be cheap and objective, such as "one call to a known tool whose argument names match the schema".

```python
def valid_call(m, allowed):
    """allowed maps tool name to its argument names."""
    if not m.tool_calls:
        return False
    t = m.tool_calls[0].function
    try:
        args = json.loads(t.arguments)
    except json.JSONDecodeError:
        return False
    return t.name in allowed and set(args) == set(allowed[t.name])

def cascade(question, tiers, tools, allowed):
    for label, client, model in tiers:          # cheapest first
        m = client.chat.completions.create(
            model=model, messages=[{"role": "user", "content": question}], tools=tools
        ).choices[0].message
        if valid_call(m, allowed):
            return label, m
    raise RuntimeError("no tier produced a valid call")
```

With a small tier that returned empty arguments and a larger tier that returned `{"table": "orders"}`, `cascade` returned the second tier after one request to each. Log the tier that answered. If the share of escalations rises, the cheap tier has regressed or the traffic has changed.

**A decision guide.** Four questions, asked in this order, narrow the field quickly.

| Question | If yes | If no |
| --- | --- | --- |
| Must the data stay inside your network? | open weights on your own servers (third group) | hosted models are possible |
| Must a contract cover retention and region? | provider with a data processing agreement, or self-host | check the provider's policy for each model |
| Is the step latency-critical and simple? | small local or fast hosted model | a larger model is affordable |
| Does the step plan or reason over long context? | strongest permitted model, effort high | mid-size model is usually enough |

> **Pitfall:** Public benchmarks measure other people's tasks. A model near the top of a leaderboard can still emit tool arguments as prose on your schema. Your own 30 cases beat any table.

> **Tip:** Checked against the official documentation on 2026-12-23: the vLLM tool calling page (limits such as no parallel calls for Llama 3, and constrained calls being valid but not high quality) and the Fireworks and Groq function calling pages (parallel calling depends on the model). The harness and the cascade ran with `openai` 3.60.0 against scripted local HTTP servers; no real model was scored, and no latency in this topic is a real measurement.

::: deeper
**Reliability is not accuracy.** A model that is right 95% of the time and wrong in a way your validator catches is cheaper to run than one that is right 97% of the time and fails silently. Prefer failures that are loud: invalid JSON, unknown tool, missing argument. Tool arguments that parse but name the wrong table are the dangerous ones, so score arguments, not only syntax.

**Constrained decoding helps syntax, not judgement.** vLLM's page says constrained tool calls are "validly-parsable" but not necessarily good, and that with `tool_choice="auto"` arguments can be malformed unless the tool sets `strict: true` or the server sets `--tool-strict-level`. Use it to remove parse errors, then score the rest.

**Fallbacks and routing live in code you already have.** The router in [Building agents with real models](#realmodels) retries and falls back along a provider chain, and a gateway such as LiteLLM does the same from configuration (next group). A cascade is different: it moves up when the answer is wrong, not only when the call fails.

**Watch drift.** Hosted open models change underneath you when a provider swaps the quantisation or the serving stack. Re-run the evaluation set on a schedule and keep the provider and model id in the log of every call.

> **Interview:** "How do you decide which model runs each step of an agent?" I split the agent into steps and write what each needs. I build a small test set from real requests with expected tools and arguments, then score each candidate on valid JSON, right tool, right arguments, latency and cost. Cheap tiers go first with a code check, and a failed check escalates to a stronger model. I log which tier answered and rerun the set when a model or provider changes.
:::

::: check
?? Why score argument values and not only whether the tool call parsed?
A call can parse and still name the wrong table or leave out a filter. Those failures pass a syntax check and cause wrong results, so the expected arguments must be compared.

?? What makes a cascade check usable?
It must be cheap, objective and run in code, such as a schema or known-tool check. If the check needs another model call, the saving shrinks.

?? A cheap tier answers 40% of requests correctly and escalates the rest. When is the cascade still worth it?
When the cost of the failed cheap attempt plus the strong call is lower than always calling the strong model, which holds when the cheap call costs much less than the strong one and the pass rate is high enough.
:::

::: resources
- Docs: [vLLM tool calling](https://docs.vllm.ai/en/latest/features/tool_calling/) · parsers, tool choice and limits
- Docs: [vLLM structured outputs](https://docs.vllm.ai/en/latest/features/structured_outputs/) · constrained decoding backends
- Docs: [Fireworks function calling](https://docs.fireworks.ai/guides/function-calling) · tool choice values and model caveats
- Docs: [Groq tool use](https://console.groq.com/docs/tool-use) · which models support parallel calls
- Docs: [LiteLLM routing](https://docs.litellm.ai/docs/routing) · routing strategies, retries and fallbacks
:::


## Gateways, hosted inference and local runtimes

Once a team uses more than one model, a new layer appears between the agent and the models. This group walks that layer from the top. Gateways such as LiteLLM and OpenRouter give you one API in front of many models. Hosted inference services run open-weight models for you. Local runtimes run them on your own machine or GPU server. All three lean on one convention: the OpenAI-compatible endpoint, a URL that accepts the Chat Completions request shape. That convention is why a model swap can be one config line, and also why swaps still break in small ways: tool-call formats, structured outputs and streaming are where servers differ.

A data engineer will recognise the pattern. It is a JDBC or ODBC driver layer: the same query goes in, and the quirks of each engine decide what comes out. The topics below name the quirks, show code that runs the same agent on Claude, a hosted open model and a local model by changing one config value, and finish with a table of which runtime fits which job. The serving platforms themselves (Ollama, vLLM, Kubernetes) are in [Deploying and serving agents: on-prem and cloud](#platforms), and the Claude side is in [The Claude platform for agent builders](#claudeplatform).

### Gateways: LiteLLM and OpenRouter

::: plain
A hotel concierge takes your request in one language and phones the right restaurant, taxi or theatre in theirs. If the restaurant is full, the concierge tries another one. You do not need to know any of their numbers. A gateway does that for model calls: your agent speaks one dialect, and the gateway deals with the many providers, their keys, their limits and their failures.
:::

There are two kinds. **LiteLLM** is open source: a Python library with a `Router`, and a proxy server (the "AI gateway") that you run yourself. **OpenRouter** is a hosted service: you send requests to `https://openrouter.ai/api/v1` with `Authorization: Bearer <OPENROUTER_API_KEY>`, and it forwards them to providers.

| | LiteLLM Router (library) | LiteLLM proxy (server) | OpenRouter |
| --- | --- | --- | --- |
| Where it runs | inside your Python process | your server, Postgres for keys and spend | hosted by OpenRouter |
| Client talks to | `router.completion(...)` | any OpenAI client, `base_url` pointing at the proxy | any OpenAI client, `base_url` `https://openrouter.ai/api/v1` |
| Model names | aliases you choose (`model_name`) | the same aliases | `provider/model` slugs, listed by `GET /api/v1/models` |
| Keys | provider keys in your config | virtual keys per user or team, provider keys stay on the server | one OpenRouter key |
| Data path | your network to each provider | your network to each provider | through OpenRouter, then the provider |

[[fig:models_gateway]]

**LiteLLM Router.** Each `model_list` entry is one deployment: `model_name` is the alias callers use, and `litellm_params` holds the real model and endpoint. Entries that share a `model_name` are load-balanced together; the default `routing_strategy` is `"simple-shuffle"`, which the docs recommend for production. `num_retries` retries a failed call, and `fallbacks` names a different model group to try when a group fails. Here is the whole idea against two scripted servers, the first always returning HTTP 500:

```python
from litellm import Router

model_list = [
    {"model_name": "agent-main",
     "litellm_params": {"model": "openai/primary-model", "api_base": "http://primary/v1", "api_key": "k"}},
    {"model_name": "agent-backup",
     "litellm_params": {"model": "openai/backup-model", "api_base": "http://backup/v1", "api_key": "k"}},
]
router = Router(model_list=model_list,
                fallbacks=[{"agent-main": ["agent-backup"]}], num_retries=0)
out = router.completion(model="agent-main", messages=[{"role": "user", "content": "hi"}])
print(out.choices[0].message.content)     # from backup
```

In the run, the primary server received one request, answered 500, and the backup received one request and answered `from backup`. The `openai/` prefix tells LiteLLM to speak the OpenAI-compatible protocol to `api_base`; for a local Ollama model the same file would use `ollama_chat/<model>`. `context_window_fallbacks` works the same way but triggers on context-length errors, so a long prompt can move to a larger-context model.

**LiteLLM proxy.** The same ideas live in a `config.yaml`. The shape below was loaded into a `Router` in the check run to confirm the keys; the proxy itself was not started.

```yaml
model_list:
  - model_name: agent-main
    litellm_params:
      model: openai/gpt-oss-120b
      api_base: http://vllm:8000/v1
      api_key: none
  - model_name: agent-backup
    litellm_params:
      model: ollama_chat/qwen3:8b
      api_base: http://localhost:11434
router_settings:
  fallbacks: [{"agent-main": ["agent-backup"]}]
  num_retries: 2
general_settings:
  master_key: os.environ/LITELLM_MASTER_KEY
```

Virtual keys need a Postgres database (`DATABASE_URL`) and a master key that starts with `sk-`. `POST /key/generate`, called with the master key as a Bearer token, takes `models` (what the key may call), `max_budget`, `duration` and `budget_duration`. Clients use the virtual key as their API key and the proxy as `base_url`; the docs example uses `http://localhost:4000`. Budgets and per-team keys are the reason to run the proxy rather than the library: they let you govern model access the way you govern database access.

**OpenRouter routing.** The model is a `provider/model` slug. Without preferences, OpenRouter weighs price, throughput, time to first token, rate limits, reliability and tool-call quality from recent traffic and picks among the providers serving the model. You steer it with a `provider` object and a top-level `models` array. The fields below are copied from the provider routing page:

| Field | Meaning |
| --- | --- |
| `order` | provider slugs to try in order |
| `allow_fallbacks` | default `true`; `false` stops fallback to other providers |
| `require_parameters` | default `false`; only providers that support every request parameter |
| `data_collection` | `"allow"` (default) or `"deny"` |
| `zdr` | restrict routing to Zero Data Retention endpoints |
| `only`, `ignore` | allow or skip providers |
| `sort` | `"price"`, `"latency"` or `"throughput"` |
| `max_price` | an object such as `{"prompt": 1, "completion": 2}` |

A model slug can also end in `:nitro` (highest-throughput endpoints) or `:floor` (least expensive endpoints). With the OpenAI SDK, the extra fields go in `extra_body`:

```python
from openai import OpenAI
client = OpenAI(base_url="https://openrouter.ai/api/v1", api_key=OPENROUTER_API_KEY)
client.chat.completions.create(
    model="vendor/primary-model:floor",
    messages=[{"role": "user", "content": "hi"}],
    extra_body={"provider": {"require_parameters": True, "data_collection": "deny", "zdr": True},
                "models": ["vendor/primary-model", "vendor/backup-model"]})
```

Against a scripted server, the request body arrived with `provider` and `models` as top-level JSON fields, which is what `extra_body` is for. The slugs here are placeholders; take real ones from `GET /api/v1/models`.

**Why `require_parameters` matters for agents.** A provider that does not support `tools` or `response_format` may ignore them and still answer, so the agent sees plain text where it expects a tool call. Setting `require_parameters` makes OpenRouter skip such providers. The OpenRouter tool calling page says to find tool-capable models with `openrouter.ai/models?supported_parameters=tools`.

**One config line.** With a gateway in place, the agent is the same for every model. The sketch below is the agent from [Building agents with real models](#realmodels) cut to its core: one tool, one loop, and a `config.toml` that picks the provider. It was run three times against scripted servers (one speaking Anthropic Messages, two speaking Chat Completions) and printed `('claude', 'orders has 1200 rows.')`, `('hosted', ...)` and `('local', ...)` with only `provider` changed.

```toml
[llm]
provider = "claude"            # claude | hosted | local  (the one line to change)

[claude]
model = "claude-sonnet-5-6"
key_env = "ANTHROPIC_API_KEY"

[hosted]                        # Hugging Face Inference Providers, OpenAI-compatible
base_url = "https://router.huggingface.co/v1"
model = "deepseek-ai/DeepSeek-V4.1-Flash"
key_env = "HF_TOKEN"

[local]                         # Ollama, OpenAI-compatible
base_url = "http://localhost:11434/v1"
model = "gpt-oss:20b"
api_key = "ollama"
```

```python
import json, os, tomllib
import anthropic
from openai import OpenAI

TOOLS = [{"name": "count_rows", "description": "Row count of one table.",
          "parameters": {"type": "object", "properties": {"table": {"type": "string"}},
                         "required": ["table"], "additionalProperties": False}}]
ROWS = {"orders": 1200, "payments": 980}

def count_rows(table: str) -> str:
    return str(ROWS[table]) if table in ROWS else f"error: unknown table {table}"

def claude_step(c, msgs):
    client = anthropic.Anthropic(api_key=os.environ[c["key_env"]])
    tools = [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in TOOLS]
    r = client.messages.create(model=c["model"], max_tokens=1024, tools=tools, messages=msgs)
    msgs.append({"role": "assistant", "content": r.content})
    return ([(b.id, b.input) for b in r.content if b.type == "tool_use"],
            "".join(b.text for b in r.content if b.type == "text"))

def openai_step(c, msgs):
    client = OpenAI(base_url=c["base_url"], api_key=os.environ.get(c.get("key_env", ""), c.get("api_key", "none")))
    tools = [{"type": "function", "function": t} for t in TOOLS]
    m = client.chat.completions.create(model=c["model"], messages=msgs, tools=tools).choices[0].message
    msgs.append(m.model_dump(exclude_none=True))
    return ([(t.id, json.loads(t.function.arguments or "{}")) for t in m.tool_calls or []], m.content or "")

def run(question, cfg):
    provider = cfg["llm"]["provider"]
    msgs = [{"role": "user", "content": question}]
    for _ in range(5):
        calls, text = (claude_step if provider == "claude" else openai_step)(cfg[provider], msgs)
        if not calls:
            return provider, text
        out = [(i, count_rows(**args)) for i, args in calls]
        if provider == "claude":
            msgs.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": i, "content": o} for i, o in out]})
        else:
            msgs += [{"role": "tool", "tool_call_id": i, "content": o} for i, o in out]
    raise RuntimeError("too many turns")

cfg = tomllib.load(open("config.toml", "rb"))
print(run("How many rows are in orders?", cfg))
```

Behind a gateway, the `hosted` and `local` sections collapse into one: `base_url` is the gateway and `model` is the alias.

**What you lose.** A gateway translates everything into one shape, so features that exist on one provider only go first: Claude's thinking blocks, server tools and cache controls, OpenAI's built-in tools. It also adds a hop and another place that sees your prompts. OpenRouter's privacy page says it does not store prompts or responses unless you opt in, and always stores metadata such as token counts and latency.

> **Pitfall:** A fallback that works is also a fallback you will not notice. If `agent-main` fails over to a weaker model for a week, quality drops silently. Log which deployment answered (the response carries the model name) and alert on the fallback share, as in [Building agents with real models](#realmodels).

> **Tip:** Checked against the official documentation on 2026-12-23: LiteLLM routing, reliability and virtual keys pages, and the OpenRouter quickstart, provider routing, tool calling and data collection pages. Code ran with `litellm` 1.111.1, `openai` 3.60.0 and `anthropic` 2.14.0 against scripted local servers; the proxy server, a real gateway account and live OpenRouter calls were not tried. The model ids in the config sketch come from model cards and provider docs read the same day.

::: deeper
**Library or proxy?** Use the Router library when one service owns its model calls. Use the proxy when many services share models and you need central keys, budgets and logs. The proxy needs a database and becomes a dependency of every agent, so run it like one: health checks, two replicas, an outage plan.

**Retries.** The LiteLLM routing page says `RateLimitError` gets exponential backoff and generic errors are retried immediately. Retrying a model call is safe; retrying a tool with side effects is not, so use idempotency keys ([Production engineering, security and cost](#production)).

**State across models.** After a fallback, the history must be valid for the second model. Thinking blocks and reasoning items from one provider mean nothing to another, so resend plain messages and tool results only.

> **Interview:** "Why put a gateway in front of model providers?" One API for the agents, so a provider swap is configuration. Central keys and budgets so no service holds a provider key. Retries and fallbacks in one place. One log of every call for cost and audit. The costs are an extra hop, a new component to run, and the loss of provider-specific features, so I keep those outside the portable path and test fallbacks with scripted failures.
:::

::: check
?? Two LiteLLM entries share the same `model_name`. What happens?
They form one group, and the router load-balances calls among them (default `simple-shuffle`).

?? What is the difference between `fallbacks` and `context_window_fallbacks`?
`fallbacks` triggers when a group fails after retries. `context_window_fallbacks` triggers on context-length errors and sends the request to a model group with a larger window.

?? Which OpenRouter field stops a request from reaching a provider that ignores `tools`?
`require_parameters: true` inside the `provider` object.
:::

::: resources
- Docs: [LiteLLM routing](https://docs.litellm.ai/docs/routing) · Router, strategies, retries
- Docs: [LiteLLM proxy reliability](https://docs.litellm.ai/docs/proxy/reliability) · fallbacks in config.yaml
- Docs: [LiteLLM virtual keys](https://docs.litellm.ai/docs/proxy/virtual_keys) · keys, budgets, requirements
- Docs: [OpenRouter quickstart](https://openrouter.ai/docs/quickstart) · base URL, headers, model slugs
- Docs: [OpenRouter provider routing](https://openrouter.ai/docs/guides/routing/provider-routing) · the `provider` object
- Docs: [OpenRouter data collection](https://openrouter.ai/docs/guides/privacy/data-collection) · logging and ZDR
- Video: [What is LiteLLM and Why it is the Leading Open Source LLM Gateway?](https://www.youtube.com/watch?v=KKM2MjznzYk) · LiteLLM AI Gateway, LiteLLM as an open-source LLM gateway
- Video: [Fun stories from building OpenRouter and where all this is going - Alex Atallah, OpenRouter](https://www.youtube.com/watch?v=84Vtz2IL1Ug) · AI Engineer, building OpenRouter and where it is going
:::


### Hosted open-model inference

::: plain
Not everyone who wants to eat from a farm wants to own a farm. Hosted inference is the farm shop: someone else runs the GPUs and keeps the open-weight model loaded, and you pay for what you take. You get the open model without the hardware, and you give up some control over where the food, and your data, travels.
:::

A hosted open-model service runs open-weight models on its own GPUs and exposes them through an API, almost always the OpenAI Chat Completions shape. You choose it when you want an open model but not the operations work, or when you want to try several models before buying hardware. This topic covers five services read from their own documentation on 2026-12-23, then the places where "OpenAI-compatible" stops being true.

| Service | Base URL | Key | Model id format |
| --- | --- | --- | --- |
| Together | `https://api.together.ai/v1` (US-only processing: `https://us-api.together.ai/v1`, select models) | `TOGETHER_API_KEY` | `<provider>/<model_name>`; OpenAI-style names such as `gpt-4o` return 404 |
| Fireworks | `https://api.fireworks.ai/inference/v1` | Fireworks API key | `accounts/fireworks/models/<model-name>` |
| Groq | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` | ids as listed in the Groq console, such as `openai/gpt-oss-120b` |
| Hugging Face Inference Providers | `https://router.huggingface.co/v1` | `HF_TOKEN` (fine-grained, "Make calls to Inference Providers") | the Hub id, e.g. `deepseek-ai/DeepSeek-V4.1-Flash`, with an optional suffix |
| NVIDIA NIM | your own container, e.g. `http://localhost:8000/v1` | none locally; NGC key only for some images | `NIM_SERVED_MODEL_NAME`, e.g. `meta/llama-3.1-8b-instruct` |

[[fig:models_hosted]]

**What each one adds.**

- **Together** supports `chat.completions` with streaming, tools and `response_format`, plus `responses.create`. Its page lists what does not work: no serverless embeddings, no `images.generate` or `moderations.create`, no Assistants API, and OpenAI-shaped Batch and Files APIs are missing (Together has its own).
- **Fireworks** takes the OpenAI `tools` parameter with `tool_choice` set to `auto` (default), `none`, `required` or a named function. Parallel calling depends on the model. Its structured-output page says the same JSON Schema support applies to tool `parameters` and `response_format`, and that only in-document `#/...` references resolve.
- **Groq** supports the Responses API as well. Its tool use page separates **local** tools (you run them and loop) from **built-in** tools, which run on Groq's side and are available only on `openai/gpt-oss-20b` and `openai/gpt-oss-120b`. The same page says parallel tool use is not supported on those two models.
- **Hugging Face Inference Providers** is a router over several providers, "at the provider's price with no markup". Each request goes to a provider serving the model and switches to another if one is down or rate limited. The model id takes a suffix: `:fastest` (highest throughput), `:cheapest` (lowest price) or a provider name such as `:novita`. `GET /v1/models` lists providers with pricing, context length and supported parameters.
- **NVIDIA NIM** is a container, not a shared API. Each NIM image packages one inference engine, vLLM or SGLang, with NVIDIA optimisations and exposes its OpenAI-compatible endpoints. The quickstart runs `nvcr.io/nim/meta/llama-3.1-8b-instruct:2.1.8` with `--gpus=all` and maps port 8000, then posts to `http://localhost:8000/v1/chat/completions`. For tool calling, the NIM docs say to pass the engine's own flags at startup: `--enable-auto-tool-choice --tool-call-parser <parser>` for vLLM images, and `--tool-call-parser <parser>` alone for SGLang. NIM suits teams that want an NVIDIA-supported container on their own GPUs; check its licence terms in the NIM legal page first.

**Pricing models.** The documents read describe three shapes and no prices were copied: pay per token on shared (serverless) capacity, pay for reserved capacity (dedicated endpoints on Together and on Hugging Face Inference Endpoints), and bring your own GPUs (NIM, vLLM). Hugging Face is pay-as-you-go and says PRO, Team and Enterprise plans include monthly credits. Compare options per million tokens for your own input and output sizes, and re-check the price page before a decision, because prices change.

**Data handling.** The compatibility pages above do not state retention or training policies, so this topic does not either. For each provider, read its privacy terms and, if you handle regulated data, get a signed agreement. Hugging Face and OpenRouter add a router hop, so two companies see the request. Together documents a US-only endpoint for select models, which is the kind of control a residency requirement needs. If the data may not leave your network at all, run it yourself (next topic).

**Where "compatible" breaks.** The same client works everywhere, but servers differ on the same few points. Each row below comes from the documentation read.

| Point | What the documentation says |
| --- | --- |
| Unsupported fields | Groq returns 400 for `logprobs`, `logit_bias`, `top_logprobs`, `messages[].name`, and for `n` other than 1. Ollama's compatibility page lists `tool_choice`, `logit_bias`, `user` and `n` as unsupported. |
| Ignored fields | Together accepts but ignores `service_tier`, `store`, `metadata` and `prediction`; `reasoning_effort` works only on GPT-OSS models. |
| Reasoning text | Together uses `reasoning` or `reasoning_content` depending on the model. |
| Usage | Fireworks returns `usage` in the final streaming chunk; Together's cached and reasoning token counts sit in different places by model. |
| Errors | Together's error `type` and `code` differ from OpenAI's, so match on the HTTP status. |
| Context overflow | Fireworks lowers `max_tokens` by default (`context_length_exceeded_behavior` set to `truncate`); set it to `error` to match OpenAI. |
| Tool calls | Parallel calls depend on the model; arguments in streams arrive in fragments. |

[[fig:models_compat]]

Three small helpers absorb most of it. The first drops fields a provider rejects. The second reads a reply from any server, taking the thinking text from either field name and the tool arguments from either a string or an object. The third joins streamed tool-call fragments by `index` and parses only after the stream ends.

```python
import json

DROP = {"groq": {"n", "logprobs", "top_logprobs", "logit_bias"},
        "ollama": {"tool_choice", "logit_bias", "user", "n"}}

def create(client, provider, **kw):
    kw = {k: v for k, v in kw.items() if k not in DROP.get(provider, ())}
    return client.chat.completions.create(**kw)

def normalise(msg):
    extra = msg.model_extra or {}
    reasoning = extra.get("reasoning") or extra.get("reasoning_content") or ""
    calls = []
    for t in msg.tool_calls or []:
        a = t.function.arguments
        calls.append((t.id, t.function.name, a if isinstance(a, dict) else json.loads(a or "{}")))
    return msg.content or "", reasoning, calls

def stream_calls(stream):
    calls = {}
    for ch in stream:
        for choice in ch.choices:
            for d in choice.delta.tool_calls or []:
                slot = calls.setdefault(d.index, {"id": None, "name": None, "args": ""})
                slot["id"] = d.id or slot["id"]
                if d.function:
                    slot["name"] = d.function.name or slot["name"]
                    slot["args"] += d.function.arguments or ""
    return [(v["id"], v["name"], json.loads(v["args"])) for _, v in sorted(calls.items())]
```

Run against scripted servers with `openai` 3.60.0, `create` sent only `messages`, `model` and `temperature` when `n`, `logprobs` and `top_logprobs` were passed for `"groq"`, and only `messages` and `model` when `tool_choice` was passed for `"ollama"`. `normalise` returned `('ok', 'think A', [])` and `('ok', 'think B', [])` for the two field names. A 400 for `n=2` raised `BadRequestError` with status 400. A stream split mid-word, with two calls interleaved, came back as `('call_a', 'count_rows', {'table': 'sales'})` and `('call_b', 'count_rows', {'table': 'payments'})`.

> **Pitfall:** Silently dropping `tool_choice` changes behaviour. If Ollama ignores a forced tool call, the model may answer in text. Keep a validation step ([Choosing a model for an agent step](#models)) so a missing call is caught in your code, not in production.

> **Tip:** Checked against the official documentation on 2026-12-23: the Together OpenAI compatibility and function calling pages, the Fireworks compatibility and function calling pages, the Groq OpenAI compatibility and tool use pages, the NVIDIA NIM quickstart and tool calling pages (version 2.1.8), and the Hugging Face Inference Providers page. The helpers ran with `openai` 3.60.0 against scripted local servers. No hosted service was called, so latency, availability and prices were not measured, and the NIM container was not started.

::: deeper
**Structured outputs differ most.** Fireworks and vLLM accept `response_format` with a JSON schema; vLLM also takes `extra_body={"structured_outputs": {...}}` (its older `guided_json` field was removed in v0.12.0). Ollama uses a native `format` field and says it also works through `response_format`. Treat the schema subset as a lowest common denominator, validate the reply in your code, and retry once on a parse failure.

**The router adds its own policy.** On Hugging Face, `:cheapest` and `:fastest` change the provider per request, so the same model id can behave differently from one call to the next (different quantisation, different tool-call parser). For agents, pin a provider by name once you have tested it.

**Dedicated endpoints trade price for predictability.** A shared endpoint can throttle you when another customer is busy. Reserved capacity gives steady latency and a stable model build, but you pay when it is idle, the same trade as a reserved database instance.

**Which one first?** For a quick comparison across many open models, use Hugging Face Inference Providers or OpenRouter. For lowest latency on a supported model, test Groq or Fireworks with your own prompts. For on-prem with vendor support, NIM. For full control, the runtimes in the next topic.

> **Interview:** "Is an OpenAI-compatible endpoint a drop-in replacement?" For simple chat, yes. For agents, no: tool-call parsing, `tool_choice`, structured output, streamed arguments, reasoning fields, usage and error codes all vary, and some fields are rejected or silently ignored. I keep a small adapter that drops unsupported fields and normalises replies, and I run my tool-calling test set against every new endpoint before trusting it.
:::

::: check
?? Groq returns a 400 on a request that works on OpenAI. Name two fields that could cause it.
`logprobs`, `logit_bias`, `top_logprobs`, `messages[].name`, or `n` set above 1.

?? What does the `:cheapest` suffix on a Hugging Face model id do?
It tells the router to pick the lowest-priced provider serving that model for each request. `:fastest` picks the highest throughput, and a provider name pins one provider.

?? Why join streamed tool-call fragments by `index` instead of by arrival order?
Fragments of two parallel calls can interleave, and each fragment carries only its call's `index`. Joining by index keeps each call's arguments together, and the JSON can be parsed once the stream ends.
:::

::: resources
- Docs: [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers/index) · router, suffixes, billing
- Docs: [Together OpenAI compatibility](https://docs.together.ai/docs/openai-api-compatibility) · endpoints and limitations
- Docs: [Fireworks OpenAI compatibility](https://docs.fireworks.ai/tools-sdks/openai-compatibility) · differences from OpenAI
- Docs: [Groq OpenAI compatibility](https://console.groq.com/docs/openai) · unsupported fields
- Docs: [NVIDIA NIM quickstart](https://docs.nvidia.com/nim/large-language-models/2.1.8/get-started/quickstart.md) · container run and request
- Docs: [NVIDIA NIM tool calling](https://docs.nvidia.com/nim/large-language-models/2.1.8/advanced-use-cases/tool-calling-and-mcp.md) · parser flags at startup
:::


### Local runtimes beyond Ollama and vLLM

::: plain
Two garages, two kinds of cars. A laptop-friendly runtime is a small garage at home: easy to start, fits one car, good for trying things. A GPU-server runtime is a depot: it takes more setup, but it serves many drivers at once. This topic is about choosing the right garage, and about the flags that make the car's tool-calling dashboard light up.
:::

[Deploying and serving agents: on-prem and cloud](#platforms) covers Ollama and vLLM as platforms. Four more runtimes show up in real projects: **llama.cpp**, **LM Studio**, **SGLang** and **TGI**. They split into two families. llama.cpp and LM Studio run quantised models in the GGUF format on a laptop or a modest server. SGLang and TGI (like vLLM) are GPU-server engines that serve Hugging Face model weights to many clients at once.

[[fig:models_runtimes]]

| Runtime | Best for | Starts with | Tool calling | Structured decoding |
| --- | --- | --- | --- | --- |
| llama.cpp (`llama-server`) | one machine, CPU or modest GPU, full control of flags | `llama-server --jinja -fa -hf bartowski/Qwen2.5-7B-Instruct-GGUF:Q4_K_M` | `--jinja` (the README says enabled by default), `--chat-template-file` to override | `--grammar`, `--grammar-file`, `-j` or `--json-schema` |
| LM Studio | a desktop GUI, quick trials, non-engineers | Developer tab, "Start server", or `lms server start` | native or default tool use, depends on the model | see its Structured Output page |
| SGLang | GPU server, many clients, tool-heavy traffic | `python3 -m sglang.launch_server --model-path "<model>" --host 0.0.0.0 --port 30000` | `--tool-call-parser <name>` | `--grammar-backend`: xgrammar (default), outlines, llguidance |
| TGI | existing deployments only | its launcher | "Guidance": schema-forced output for tool use | "Guidance" |

**llama.cpp.** `llama-server` exposes an OpenAI-compatible server, with `-m` for a local file or `-hf <user>/<model>[:quant]` to download from Hugging Face. The README read lists `-c` for the context size, `-ngl` for how many layers go to the GPU, `--api-key` (default: none) and `--host` with the default `127.0.0.1`. The default port in the README read is 9931, so check `--port` in your build rather than assuming 8080. `/health` is public and returns 503 while the model loads and 200 when it is ready, which makes it a good readiness probe. Tool calling needs a chat template that supports tools. The function calling page lists native formats for Llama 3.1, 3.2 and 3.3, Hermes 2 and 3 and Qwen 2.5, Mistral Nemo, Command R7B and GPT-OSS (harmony), and says DeepSeek R1 support is a work in progress. Parallel calls are supported on some models but off by default: pass `"parallel_tool_calls": true` in the request. For structured output, `--grammar` takes a GBNF grammar and `--json-schema` takes a JSON Schema, both applied at decode time.

**LM Studio.** The server speaks `GET /v1/models`, `/v1/chat/completions`, `/v1/responses`, `/v1/completions` and `/v1/embeddings`; the docs examples use `http://localhost:1234/v1`. Tool use has two modes. *Native* tool use needs a chat template with tool support and a format LM Studio understands, and the app shows a hammer badge on such models. *Default* tool use is a fallback: LM Studio injects its own system prompt, converts `tool` messages to `user` messages and converts `tool_calls` into a default format. The docs say the default format "is subject to change", and that malformed output comes back in `message.content` instead of `tool_calls`. For an agent, that means checking `finish_reason` and `tool_calls` and treating a reply that looks like a call but sits in `content` as a failure.

**SGLang.** Tool calling is `--tool-call-parser` with a name for the model family, for example `gpt-oss`, `mistral`, `qwen`, `llama3`, `pythonic`, `deepseekv31` or `deepseekv32`; the parser list in the docs read on 2026-12-23 ends at `deepseekv32` for DeepSeek, so check the current page for newer families. `tool_choice` set to `required` or a named function is fully supported with the default Xgrammar backend, and the docs warn it may not be with others such as `outlines`. For structured output, choose a backend with `--grammar-backend outlines` or `--grammar-backend llguidance`. A request takes one of `json_schema`, `regex` or `ebnf`, and through the OpenAI API `regex` and `ebnf` travel in `extra_body`. When streaming, the docs say to collect arguments by tool call `index` and wait for the final `finish_reason`, which is the same rule as the fragment joiner earlier in this group.

**TGI.** Hugging Face's page says text-generation-inference is in maintenance mode: it takes minor bug fixes and documentation work, and recommends vLLM, SGLang, and local engines such as llama.cpp or MLX going forward. Keep it where it already runs; do not start new projects on it.

**vLLM and Ollama in one place.** For completeness, the rows to compare with the table. vLLM needs `--enable-auto-tool-choice` and `--tool-call-parser <name>` for `auto`, `required` and named tool choice (without a loaded parser, the latter two return HTTP 400); its structured output backends are `xgrammar` and `guidance`. Ollama's native chat takes tools as a list and returns `message.tool_calls` with `function.name` and `function.arguments` as an object; you answer with a `role: "tool"` message carrying `tool_name`. Its OpenAI-compatible mode does not support `tool_choice`. The native client below ran against a scripted `/api/chat` server with `ollama` 0.6.3 and printed `count_rows {'table': 'orders'}`, then the final text `orders has 1200 rows.`

```python
import ollama

def count_rows(table: str) -> str:
    """Row count of one table.

    Args:
        table: table name
    """
    return "1200"

client = ollama.Client(host="http://localhost:11434")
msgs = [{"role": "user", "content": "rows in orders?"}]
r = client.chat(model="qwen3:8b", messages=msgs, tools=[count_rows])   # the SDK builds the schema
call = r.message.tool_calls[0]
msgs += [r.message, {"role": "tool", "tool_name": call.function.name,
                     "content": count_rows(**call.function.arguments)}]
print(client.chat(model="qwen3:8b", messages=msgs, tools=[count_rows]).message.content)
```

**A readiness check before the agent starts.** Ollama, vLLM, LM Studio and llama.cpp all list `GET /v1/models` in their docs. Calling it with the same OpenAI client tells you whether the server is up and whether it serves the model your config names, which turns "the agent hangs" into a clear start-up error. Against a scripted server it printed `ok`, then `model 'other' not served; server has ['gpt-oss-20b']`, and `down: APIConnectionError` for a closed port.

```python
from openai import OpenAI

def check(base_url, wanted, api_key="none"):
    try:
        ids = [m.id for m in OpenAI(base_url=base_url, api_key=api_key, max_retries=0, timeout=3).models.list().data]
    except Exception as e:
        return f"down: {type(e).__name__}"
    return "ok" if wanted in ids else f"model {wanted!r} not served; server has {ids}"
```

> **Pitfall:** A quantised GGUF file is not the same model as its original weights. Evaluate the exact file you will serve with your tool-calling test set from [Choosing a model for an agent step](#models), and record the quantisation in the model name you log.

> **Tip:** Checked against the official documentation on 2026-12-23: the llama.cpp server README and function calling page, the LM Studio OpenAI compatibility, server and tool use pages, the SGLang tool parser and structured outputs pages (docs.sglang.io), the vLLM tool calling and structured outputs pages, the TGI index page and the Ollama tool calling and OpenAI compatibility pages. The Ollama client and the readiness check ran with `ollama` 0.6.3 and `openai` 3.60.0 against scripted servers. No runtime was installed, no model was loaded and no launch command in this topic was executed.

::: deeper
**Which runtime for which job.** For a developer laptop, Ollama or LM Studio. For a single box with a mixed workload and tight flag control, llama.cpp. For a shared GPU server with many agents calling it, vLLM or SGLang, because they batch requests continuously. For an NVIDIA-supported container on your own GPUs, the NIM images from the previous topic wrap vLLM or SGLang. If you outgrow one box, [Deploying and serving agents: on-prem and cloud](#platforms) covers Kubernetes and autoscaling.

**Grammar-constrained decoding is a safety net, not a skill.** A grammar forces the output to match a schema, so a weak model produces valid JSON that can still be wrong. The cost is some extra decoding work. Use it for the tool-argument step and for classifiers, and still validate values in code.

**Concurrency decides the engine.** A runtime built for one user, such as a desktop app, serves one request at a time or a few. When ten agent workers call it, queueing grows quickly. The GPU-server engines batch requests as they arrive. Measure with your agent's actual concurrency, not with a single prompt.

**Parser drift.** New model releases often need a newer parser. If calls stop parsing after a model upgrade, check the runtime's changelog for a parser change before blaming the model.

> **Interview:** "How would you serve an open-weight model on-prem for an agent team?" I would choose by load. For one or two developers, Ollama or llama.cpp. For a shared service, vLLM or SGLang on GPUs, with the right `--tool-call-parser` for the model and structured output on for tool arguments. I would put a gateway in front for keys and fallbacks, check readiness with `/v1/models` and `/health`, and run my tool-calling test set against the exact quantised build before go-live.
:::

::: check
?? Which flag turns on automatic tool choice in vLLM, and what else is needed?
`--enable-auto-tool-choice`, together with `--tool-call-parser <name>` matching the model family.

?? A LM Studio reply has `finish_reason: "stop"` and a JSON blob in `content` that looks like a tool call. What happened?
The model's output did not match a format LM Studio could parse, so it was returned as ordinary text. Treat it as a failed call and retry or escalate.

?? Why not start a new project on TGI?
Its documentation says it is in maintenance mode and recommends vLLM, SGLang and local engines such as llama.cpp or MLX.
:::

::: resources
- Repo: [llama.cpp server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) · flags, endpoints, health
- Docs: [llama.cpp function calling](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md) · native formats, `--jinja`
- Docs: [LM Studio tool use](https://lmstudio.ai/docs/developer/openai-compat/tools) · native versus default
- Docs: [SGLang tool parser](https://docs.sglang.io/advanced_features/tool_parser.html) · parsers and `tool_choice`
- Docs: [SGLang structured outputs](https://docs.sglang.io/advanced_features/structured_outputs.html) · grammar backends
- Docs: [Text Generation Inference](https://huggingface.co/docs/text-generation-inference/index) · maintenance mode notice
- Docs: [Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling) · native chat loop
- Video: [What Is Llama.cpp? The LLM Inference Engine for Local AI](https://www.youtube.com/watch?v=P8m5eHAyrFM) · IBM Technology, what llama.cpp is
- Video: [Llama.cpp vs vLLM: Which Local LLM Engine Actually Scales?](https://www.youtube.com/watch?v=0ujh7hfutq0) · IBM Technology, llama.cpp compared with vLLM
- Video: [LM Studio Full Tutorial - The BEST Way to Run Local Models](https://www.youtube.com/watch?v=XpPtfB2pdio) · Tech With Tim, a full LM Studio tutorial for local models
:::


## Wrap-up

### Cheat sheet

| Topic | What to remember |
| --- | --- |
| Open weights | Weights you can download and run. Read the licence: Apache-2.0 and MIT are permissive, the Llama 4 and Mistral licences have conditions. |
| Total versus active parameters | Total sets GPU memory; active sets compute per token. Weights need about `parameters × bits ÷ 8` bytes. |
| Model card, five lines | Licence, total and active size, context, chat template and tool format, reasoning switch. |
| Reasoning switch | Differs per family: `reasoning_effort` levels, an integer 1 to 100, a `<|think|>` token, or a system prompt line. |
| Tool-call parser | vLLM and SGLang both use `--tool-call-parser`; the name must match the model family. vLLM also needs `--enable-auto-tool-choice`. |
| Choosing per step | Split the agent into steps, score candidates on valid JSON, right tool and right arguments, plus latency and cost. |
| Cascade | Cheapest tier first, a code check, escalate on failure, log the tier that answered. |
| LiteLLM Router | `model_list` with `model_name` and `litellm_params`; `routing_strategy` default `simple-shuffle`; `num_retries`, `fallbacks`, `context_window_fallbacks`. |
| LiteLLM proxy | `config.yaml`, master key starting `sk-`, Postgres for virtual keys, `/key/generate` with `models`, `max_budget`, `duration`. |
| OpenRouter | `https://openrouter.ai/api/v1`, `provider/model` slugs, `provider` object (`order`, `require_parameters`, `data_collection`, `zdr`), `models` array, `:nitro`, `:floor`. |
| Hugging Face Inference Providers | `https://router.huggingface.co/v1`, `HF_TOKEN`, suffix `:fastest`, `:cheapest` or a provider name, no markup on provider prices. |
| Hosted services | Together `api.together.ai/v1`, Fireworks `api.fireworks.ai/inference/v1`, Groq `api.groq.com/openai/v1`. |
| NIM | A container per model, port 8000, tool flags passed as startup arguments. |
| What breaks | `tool_choice`, tool-call format, structured output, streaming fragments, reasoning field names, usage, error codes. |
| Unsupported fields | Groq: `logprobs`, `logit_bias`, `top_logprobs`, `messages[].name`, `n` above 1. Ollama compat: `tool_choice`, `logit_bias`, `user`, `n`. |
| Streamed tool calls | Join fragments by `index`, parse JSON after the final `finish_reason`. |
| llama.cpp | `llama-server -hf <user>/<model>[:quant]`, `--jinja`, `--grammar`, `--json-schema`, `/health`. |
| LM Studio | Port 1234 in the docs, native or default tool use, malformed calls land in `content`. |
| TGI | Maintenance mode; use vLLM, SGLang or llama.cpp for new work. |
| Gemini API | Interactions API is recommended for new projects; `generateContent` is legacy but supported. |

### Practice

::: try
**1. One config line.** Take the `config.toml` and agent code from "Gateways: LiteLLM and OpenRouter". Write a scripted fake server for each of the three providers (one Anthropic Messages server, two Chat Completions servers) and show that changing only `provider` runs the same question on all three. Then add a fourth section, `gateway`, that points at a LiteLLM proxy URL.
:::

?? A solution to 1

Reuse the `serve` helper below for the fake servers, point `claude.base_url`, `hosted.base_url` and `local.base_url` at them, and loop over the three provider names. The gateway section is a copy of `hosted` with a different `base_url` and `model`, and the code needs no change because `openai_step` reads whatever section the provider names.

```python
import json, threading
from http.server import BaseHTTPRequestHandler, HTTPServer

def serve(script):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            self.rfile.read(int(self.headers.get("content-length", 0)))
            data = json.dumps(script.pop(0)).encode()
            self.send_response(200); self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_port}"

oa_call = {"id": "c", "object": "chat.completion", "created": 0, "model": "m", "choices": [{"index": 0, "finish_reason": "tool_calls",
    "message": {"role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function",
    "function": {"name": "count_rows", "arguments": "{\"table\": \"orders\"}"}}]}}]}
oa_text = {"id": "c", "object": "chat.completion", "created": 0, "model": "m", "choices": [{"index": 0, "finish_reason": "stop",
    "message": {"role": "assistant", "content": "orders has 1200 rows."}}]}
hosted_url = serve([oa_call, oa_text]) + "/v1"
```

In the check run, all three providers printed `orders has 1200 rows.`, and the second request to each server held the tool result (`tool_result` for Claude, `role: "tool"` for the other two).

::: try
**2. Score two models.** Using the `evaluate` function from "Choosing a model for an agent step", write two scripted servers: one that always answers correctly, and one that misnames a table, returns truncated JSON, and calls a tool for "Say hello." Print both score dictionaries and say which failures the `valid`, `tool` and `args` scores each catch.
:::

?? A solution to 2

Use the scripts from the topic. The good server scores `1.0` on all three. The weak server scores `0.75` on each: the truncated JSON fails `valid` only (that case has no expected arguments), the extra tool call on "Say hello." fails `tool` only, and the misnamed table fails `args` only. Add a fourth case that needs no tool and a fifth with two tools to see how scores shift as the set grows; real decisions need 20 to 50 cases.

::: try
**3. A cascade with a logging tier.** Extend `cascade` to return a dict with `tier`, `latency_ms` and `escalations`, and write a test where the first tier fails twice in a row. Why does the share of escalations matter more than the average latency?
:::

?? A solution to 3

Time each `create` call with `time.perf_counter()`, count how many tiers failed the check before one passed, and return `{"tier": label, "latency_ms": ms, "escalations": n}`. The escalation share shows the cheap tier's real pass rate. If it climbs after a model or provider change, the cheap tier has regressed, and average latency can hide that because a fast, wrong answer followed by a slow, right one still averages out.

::: try
**4. Make a provider safe to swap.** Write a `create_for(provider, client, **kw)` wrapper that drops fields a provider rejects (Groq and Ollama sets from "Hosted open-model inference"), and a `normalise` function that reads thinking text from `reasoning` or `reasoning_content` and tool arguments from a string or an object. Test both against a scripted server and prove with a request log that the dropped fields never reached it.
:::

?? A solution to 4

Start from the `DROP`, `create` and `normalise` code in "Hosted open-model inference". The check is `sorted(set(server.seen[0][1]))`: for the Groq case it holds `messages`, `model` and `temperature` only, with `n`, `logprobs` and `top_logprobs` removed before sending.

### What comes next

You can now run an agent on Claude, a hosted open model or a local server by changing one config line, score models on your own tasks, and say where compatible endpoints differ. The next section, [More agent frameworks, cloud agent platforms and low-code builders](#agentbuilders), widens the toolbox from models to the frameworks and managed products that wrap them: more code-first libraries, the agent platforms of the large clouds, and low-code tools for teams that do not write Python.
