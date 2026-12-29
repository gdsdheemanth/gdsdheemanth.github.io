This section is for the reader who has built the agent loop with a mock model ([Agentic AI foundations](#foundations)), knows the tool and pattern ideas ([Tools and function calling](#tools), [Agent design patterns](#patterns)) and has seen the framework tour ([Agent frameworks compared](#frameworks)). Until now the examples ran on scripted replies so they were free and exact. Here the model is real. You need Python 3.11 or newer and one of three things: an Anthropic API key, a free Gemini key from Google AI Studio, or [Ollama](https://ollama.com) running a local model. The free paths are first-class: every example below runs end to end on Gemini or a local model by changing one line in `config.toml`.

**What you will be able to do afterwards**

- Pick a model tier and a provider for a job, and explain the cost, rate limit and privacy trade-offs.
- Write the Claude tool-use loop by hand with the Anthropic SDK, then replace it with the tool runner, and add streaming, structured output, adaptive thinking and prompt caching.
- Build the same agent in LangChain, LangGraph, Google ADK and the Claude Agent SDK, and say what each one does for you.
- Keep keys in `.env` and model names in `config.toml`, switch providers without touching agent code, and add retries and fallbacks.
- Test an agent offline with scripted and recorded replies, run a small live eval set, control cost, and wire both into CI.

**The big picture**

One agent, built five ways. It is a small **ops assistant** for a data platform with three tools: `count_rows` (rows in a CSV file), `run_sql` (a read-only `SELECT` on a DuckDB table of pipeline runs) and `lookup_runbook` (text for a known incident type). The tools live in one module, `ops.py`, and never change. Only the code around the model changes: a hand-written loop on the Anthropic SDK, LangChain's `create_agent`, a LangGraph `StateGraph` with a human approval step, a Google ADK `Agent`, and the Claude Agent SDK. A sixth version is a provider-agnostic router with retries and fallbacks.

[[fig:realmodels_providers]]

The project layout is the same in every example. It mirrors the practice folder that goes with this course, where `common/llm.py` exposes `ask()`, `chat_model()` and `embed()` and reads `config.toml` and `.env`:

```text
ops-assistant/
  .env              # keys only: ANTHROPIC_API_KEY, GOOGLE_API_KEY (never committed)
  config.toml       # model names, provider chain, limits (committed)
  ops.py            # the three tools and a tiny sample dataset
  claude_loop.py    # hand-written loop, tool runner, streaming
  lc_agent.py       # LangChain create_agent
  lg_graph.py       # LangGraph StateGraph with approval
  adk_agent.py      # Google ADK
  cas.py            # Claude Agent SDK
  router.py         # provider-agnostic loop, retries, fallbacks
  tests/            # offline tests, recorded replies, live eval set
```

If you use the practice folder, the one-line import is `from common.llm import ask, chat_model, embed`; the files here are standalone so you can read each one without it.

> **Tip:** How the examples were checked. Every file was imported and built with `anthropic` 2.14.0, `langchain` 1.5.2, `langchain-anthropic` 1.9.1, `langchain-google-genai` 4.5.3, `langchain-ollama` 1.2.0, `langgraph` 1.2.24, `google-adk` 2.15.1, `claude-agent-sdk` 0.2.189, `litellm` 1.111.1, `openai` 3.60.0, `duckdb` 2.0.1, `tenacity` 9.1.4 and `pytest` 9.2.0. The Anthropic code ran against a scripted HTTP transport (real SDK, no key). LangChain, LangGraph and ADK agents ran with scripted models, and the router ran against a scripted server plus one real Gemini call. The Claude Agent SDK objects were built and its tools called directly; the agent itself needs the Claude Code runtime and a Claude key, so it was not run. No Claude API call was made anywhere: Claude behaviour is described from the documentation. Checked with these versions; newer releases exist, so read the changelog before upgrading.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

## Calling real models

This group starts with the choices you make before writing code: which model, from which provider, with what key and limits. Then it writes the full agent on the Claude API, because the Messages API is the plainest view of what every framework wraps. Read that topic even if you plan to use a framework; every framework bug you will meet is easier to find when you know the raw messages.

The two topics after it build the same agent in LangChain and LangGraph, and in Google ADK and the Claude Agent SDK. Compare them against the hand-written loop: each one removes some code and takes away some control.

### Choosing and calling a model: Claude, Gemini and local models

::: plain
Choosing a model is like choosing a database engine for a job. A big, expensive one is right for hard, rare questions. A small, fast one is right for the thousands of simple calls. A local one is right when the data must not leave the building or when the budget is zero. You rarely pick one forever; you pick per task and keep the choice in a config file so you can change it later.
:::

**Model tiers.** Providers sell the same model family in sizes. Anthropic's current line is Fable 5.2 (`claude-fable-5-2`, $8 in / $40 out per million tokens, for demanding reasoning and long-horizon agentic work; adaptive thinking is always on and effort defaults to `high`), Opus 5.6 (`claude-opus-5-6`, $4 / $20, for long-running agentic coding and knowledge work, and the docs' suggested starting point for most workloads; effort defaults to `medium`), Sonnet 5.6 (`claude-sonnet-5-6`, $2 / $10, the best mix of speed and intelligence; effort defaults to `medium`) and Haiku 5.5 (`claude-haiku-5-5`, from $0.10 / $0.50, the fastest and cheapest, for routing, extraction and simple tool calls; effort defaults to `medium`). All four have a 1M-token context window and 128K max output (see the [models overview](https://platform.claude.com/docs/en/models/overview)); Mythos 5.x models also exist but have limited availability. Google's free-tier Gemini models in this course are `gemini-3.6-flash` (the default) and `gemini-3.5-flash-lite` (cheaper and faster), with `gemini-embedding-2` for embeddings. Local open-weight models run through Ollama or vLLM; this course uses `qwen3:8b`, which fits on a laptop with 16 GB of memory and handles simple tool calls, but is clearly weaker than a hosted model on multi-step work.

Start with the middle tier, write a small eval set (see "Testing agents that call real models"), and move a call down a tier when the eval stays green and up only when a failing case proves it must. It is sizing a cluster: measure, then resize.

**Keys and config files.** Secrets and settings change for different reasons, so they live in different files.

| File | Holds | Committed? | Example |
|---|---|---|---|
| `.env` | API keys, tokens | Never | `ANTHROPIC_API_KEY=...`, `GOOGLE_API_KEY=...` |
| `config.toml` | Model names, provider order, limits | Yes | `model = "claude-sonnet-5-6"` |

Both SDKs read their key from the environment (`ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`), so `load_dotenv()` from `python-dotenv` at the top is enough. On a server use your secret store (Vault, Kubernetes secrets) with the same variables. Never put a key in code, a notebook or a prompt; see [Production engineering, security and cost](#production).

**Two API shapes.** Almost every provider offers one of two request shapes, and knowing which you are talking to explains most compatibility problems.

| | Anthropic Messages API | OpenAI-compatible Chat Completions |
|---|---|---|
| Who speaks it | Claude (also through Bedrock and Vertex AI) | OpenAI, Ollama, vLLM, and Gemini's compatibility endpoint |
| Tool request | `tool_use` block in `content` | `tool_calls` list on the message |
| Tool answer | `tool_result` block in a user message | A message with role `tool` |
| Stop signal | `stop_reason` (`end_turn`, `tool_use`, `refusal`...) | `finish_reason` (`stop`, `tool_calls`...) |

The practical consequence: one `openai` client class with a different `base_url` reaches Gemini (`https://generativelanguage.googleapis.com/v1beta/openai/`), Ollama (`http://localhost:11434/v1`) and vLLM (`http://localhost:8000/v1`). Claude needs the `anthropic` client because its tools and content blocks are different. The router in "Swapping models and running locally" wraps exactly this split.

> **Note:** Gemini has two native interfaces: `generateContent` (`generate_content` in the Python SDK, used in many older examples) and the Interactions API. Google now recommends the Interactions API for new projects (generally available since June 2026), while `generateContent` is legacy but fully supported; the topic "Google Gemini API" in [Other models and providers](#models) shows the Interactions API with its tool-calling steps.

Here is the smallest real call in the Messages shape; the OpenAI shape appears in the router later:

```python
import anthropic
client = anthropic.Anthropic()                      # reads ANTHROPIC_API_KEY
reply = client.messages.create(
    model="claude-sonnet-5-6", max_tokens=300,       # no temperature: current Claude models set sampling themselves
    system="Answer in one sentence.",
    messages=[{"role": "user", "content": "What is a dead-letter queue?"}])
if reply.stop_reason == "refusal":
    print("declined")
else:
    print(reply.content[0].text)
```

**Cost and rate limits.** APIs bill per token, with output priced above input. An agent multiplies the cost because every turn re-sends the whole conversation, so a ten-turn run costs the sum of ten growing inputs. Smaller models for easy steps, prompt caching and hard caps on turns and `max_tokens` keep it sane. Rate limits (requests and tokens per minute) return HTTP 429. The Gemini free tier has low limits and sometimes answers 503 "high demand", so retries and fallbacks are required there.

**Free options.** The Gemini free tier needs only a Google AI Studio key. Ollama needs a download and `ollama pull qwen3:8b`. Both run every example here, and local models keep data on your machine; see [Platforms and serving](#platforms) for vLLM and gateways.

> **Pitfall:** A local model that does not support tools. Tool calling needs a model trained for it and a server that passes tool definitions through. If `qwen3:8b` answers in prose instead of calling `run_sql`, check that the model's Ollama page lists "tools", and that you are using the `/v1/chat/completions` endpoint, not the plain completions one.

::: deeper
> **Interview:** "How do you choose a model for an agent?" Start from the task, not the leaderboard: what is the cost of a wrong answer, how many calls per day, what latency, can the data leave the network. Begin with a mid-tier model, build a 20-case eval, then try one tier down and one tier up and keep the cheapest that passes. Put the model name in a config file, not in code. Route easy steps to a small model and hard ones to a large one. Keep a local model as a fallback for outages and for private data.
:::

::: check
?? Why are API keys in `.env` and model names in `config.toml`?
Keys are secrets and must never be committed; model names are ordinary settings that the team reviews and changes in version control. Splitting them lets you commit `config.toml` and ignore `.env`.

?? One `openai` client class can talk to Gemini, Ollama and vLLM but not to Claude. Why?
The first three expose the OpenAI Chat Completions shape; you only change `base_url` and the key. Claude uses the Messages API with content blocks, so it needs the `anthropic` client (or a gateway that translates).

?? Why does an agent cost more than the sum of its answers?
Each loop turn re-sends the whole conversation as input, so input tokens grow every turn. Caching the stable prefix and capping turns and `max_tokens` are the main controls.
:::

::: resources
- Docs: [Claude API overview](https://platform.claude.com/docs/en/api/overview) · Messages API, models, SDKs and rate limits
- Docs: [Gemini API: OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai) · the base URL and what is supported
- Docs: [Gemini API pricing and free tier](https://ai.google.dev/gemini-api/docs/pricing) · current limits and models
- Docs: [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility) · endpoints and tool support
- Docs: [vLLM OpenAI-compatible server](https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html) · serving open-weight models
- Blog: [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) · Anthropic's guidance on loops and tools
- Video: [Build an AI Agent with Gemini 3](https://www.youtube.com/watch?v=9EGtawwvlNs) · Google for Developers, building an agent with Gemini 3
:::

### A tool-using agent with the Claude API

::: plain
The Claude API is a conversation by mail. You send the whole conversation so far plus a list of tools. Claude replies either with an answer or with a note saying "please run this tool with these arguments". You run the tool, add the result to the conversation, and send it all again. You repeat until Claude answers. Everything an agent framework does is a more convenient version of that letter exchange.
:::

**The tools.** A tool is a name, a description and a JSON Schema for its input. The description is the most important field, because the model decides from it when to call the tool. The Python functions live in `ops.py`, shared by every example. Two of them guard themselves: `count_rows` refuses any path outside the data folder, and `run_sql` accepts one `SELECT` only and opens DuckDB read-only with external file access off, so even a bad query cannot write or read other files.

```python
# ops.py (excerpt: count_rows and lookup_runbook are plain functions of the same kind)
import duckdb

def run_sql(query: str) -> str:
    """Run one read-only SELECT on the jobs table (columns: pipeline, status, rows_loaded, run_date)."""
    q = query.strip().rstrip(";")
    if not q.lower().startswith("select") or ";" in q:
        return "error: only a single SELECT statement is allowed"
    con = duckdb.connect(str(DB_PATH), read_only=True, config={"enable_external_access": False})
    try:
        return "\n".join(str(r) for r in con.execute(q).fetchmany(50)) or "(no rows)"
    except duckdb.Error as e:
        return f"error: {e}"
    finally:
        con.close()

TOOLS = [count_rows, run_sql, lookup_runbook]
```

With the sample data loaded, `count_rows("orders_2026-12-15.csv")` returns `orders_2026-12-15.csv: 1200 rows`, `run_sql("DROP TABLE jobs")` returns the single-SELECT error, and `run_sql("select * from read_csv('data/orders_2026-12-15.csv')")` is refused by DuckDB itself with a permission error. Here are the three tool definitions in the Messages API shape:

```python
TOOLS = [
    {"name": "count_rows", "description": "Count data rows in a CSV file in the data folder.",
     "input_schema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "run_sql", "description": "Run one read-only SELECT on the jobs table "
     "(pipeline, status, rows_loaded, run_date). Returns at most 50 rows.",
     "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "lookup_runbook", "description": "Get the runbook for a topic: late_load or schema_drift.",
     "input_schema": {"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]}},
]
```

**The loop.** One request is one turn. The reply carries `content` (a list of blocks: `text`, `tool_use`, and with thinking enabled `thinking`) and a `stop_reason` that tells you why the model stopped.

[[fig:realmodels_claudeloop]]

```python
import anthropic
import ops

MODEL = "claude-sonnet-5-6"
SYSTEM = "You are an ops assistant for a data platform. Use tools for facts. Never guess numbers."
DISPATCH = {f.__name__: f for f in ops.TOOLS}


def run_agent(question: str, client: anthropic.Anthropic, max_turns: int = 8) -> str:
    messages = [{"role": "user", "content": question}]
    for _ in range(max_turns):
        reply = client.messages.create(model=MODEL, max_tokens=2048, system=SYSTEM,
                                       tools=TOOLS, messages=messages)
        if reply.stop_reason == "refusal":
            return "The model declined this request."
        if reply.stop_reason == "max_tokens":
            raise RuntimeError("answer was cut off; raise max_tokens")
        messages.append({"role": "assistant", "content": reply.content})   # keep tool_use blocks
        if reply.stop_reason != "tool_use":                                 # end_turn: we are done
            return "".join(b.text for b in reply.content if b.type == "text")
        results = []
        for block in reply.content:
            if block.type == "tool_use":
                try:
                    out, is_error = DISPATCH[block.name](**block.input), False
                except Exception as e:                                      # tell the model, do not crash
                    out, is_error = f"{type(e).__name__}: {e}", True
                results.append({"type": "tool_result", "tool_use_id": block.id,
                                "content": out, "is_error": is_error})
        messages.append({"role": "user", "content": results})
    return "Stopped: too many turns."
```

Against a scripted transport (first reply asks for `run_sql`, second answers) this printed `orders failed and payments was late on 2026-12-14.`, and the second request carried back `{'type': 'tool_result', 'tool_use_id': 'toolu_1', 'content': "('orders', 'failed')\n('payments', 'late')", 'is_error': False}`.

Four rules make the loop correct:

1. Append the assistant's `content` exactly as received, including `tool_use` blocks. The next request must contain the `tool_use` that each `tool_result` answers.
2. Return all results for one reply in a single user message, each with the matching `tool_use_id`. The model may ask for several tools at once.
3. Set `is_error: True` and return the error text when a tool fails. The model often fixes its own mistake, such as a wrong column name, on the next turn.
4. Always cap the loop (`max_turns`) and the output (`max_tokens`).

**Stop reasons.**

| `stop_reason` | Meaning | What your code does |
|---|---|---|
| `end_turn` | The model finished | Return the text |
| `tool_use` | It wants tools run | Run them, send `tool_result` blocks, loop |
| `max_tokens` | Output hit your cap | Raise the cap or continue; do not run a cut-off tool call |
| `refusal` | The model declined for safety | Show a safe message; do not retry the same input |

**The tool runner.** Writing the loop once is instructive; writing it in every project is waste. The SDK's tool runner does it for you. `beta_tool` builds the schema from the type hints and the docstring, and the runner calls the tools and loops:

```python
from anthropic import beta_tool

@beta_tool
def count_rows(path: str) -> str:
    """Count data rows in a CSV file in the data folder.

    Args:
        path: file name, for example orders_2026-12-15.csv
    """
    return ops.count_rows(path)

def run_with_runner(client, question):
    runner = client.beta.messages.tool_runner(
        model=MODEL, max_tokens=2048, tools=[count_rows],  # add run_sql the same way
        messages=[{"role": "user", "content": question}], max_iterations=8)
    final = None
    for message in runner:          # one iteration per model call; tools run between iterations
        final = message
    return "".join(b.text for b in final.content if b.type == "text")
```

The scripted run returned `1200 rows.`, and the generated schema took each parameter's description from the docstring. Iterating over the runner gives you each model reply, so you can log, count tokens or stop early. Use the runner when you want the standard loop, and the hand-written loop when you need approval steps, custom budgets or special error handling.

**Streaming.** For a chat interface you want words as they arrive. `client.messages.stream` is a context manager; `text_stream` yields text pieces and `get_final_message()` gives the complete message with `stop_reason` and usage:

```python
def stream_answer(client, question):
    with client.messages.stream(model=MODEL, max_tokens=1024,
                                messages=[{"role": "user", "content": question}]) as stream:
        for text in stream.text_stream:
            print(text, end="", flush=True)
        return stream.get_final_message()
```

**Structured output.** When the result goes into a pipeline, not a chat window, ask for a validated shape. `client.messages.parse` takes a Pydantic model as `output_format` and returns the parsed object:

```python
from pydantic import BaseModel

class Incident(BaseModel):
    pipeline: str
    severity: str          # "low" | "medium" | "high"
    next_step: str

def classify(client, text) -> Incident:
    parsed = client.messages.parse(model=MODEL, max_tokens=1024, output_format=Incident,
                                   messages=[{"role": "user", "content": f"Classify this incident: {text}"}])
    return parsed.parsed_output
```

The scripted check printed `pipeline='orders' severity='high' next_step='rerun'`, and the request carried the model's JSON Schema.

**Adaptive thinking and prompt caching.** Two options matter for agents. `thinking={"type": "adaptive"}` lets the model decide how much to reason before answering; do not set a token budget for it. `cache_control` on a stable prefix, such as a long system prompt of runbooks, lets later calls read that prefix from the cache at a fraction of the input cost:

```python
def cached_call(client, runbooks_text, question):
    return client.messages.create(
        model=MODEL, max_tokens=4096, thinking={"type": "adaptive"},
        system=[{"type": "text", "text": runbooks_text, "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content": question}])
```

Put the stable content first (tools, system prompt, runbooks) and the changing content last (the user question), because the cache matches on an exact prefix. Check `reply.usage.cache_read_input_tokens` to confirm hits. Very short prompts are below the minimum cacheable size, so caching only pays on long prefixes.

> **Tip:** Tools receive model-written arguments, so treat them as untrusted input: `run_sql` checks for a single `SELECT`, and the read-only connection enforces it even if that check has a bug. See [Tools and function calling](#tools).

::: deeper
**Parallel tool calls.** One reply can hold several `tool_use` blocks. Run slow ones concurrently, and keep the `tool_result` blocks in the same order. See [Tools and function calling](#tools). Cap tool output (the SQL tool returns 50 rows at most), because every result stays in `messages`; see [Memory and context](#memory). `anthropic.RateLimitError` and its siblings are raised by the SDK, which retries a few times by default (`max_retries`). With thinking on, pass the assistant `content` back unchanged so thinking blocks travel with it.

> **Interview:** "Walk me through a tool call in the Messages API." The request carries `messages` and a `tools` list. If the model needs a tool, the reply has `stop_reason` `tool_use` and one or more `tool_use` blocks with an id, a name and an input object. My code runs the tools, appends the assistant content, then appends one user message with a `tool_result` block per call, matched by `tool_use_id`, with `is_error` set on failures. I loop until `end_turn`, with a turn cap, and I handle `refusal` and `max_tokens` separately.
:::

::: check
?? What happens if you send a `tool_result` without the preceding assistant `tool_use` block?
The API rejects the request with a 400 error. Every `tool_result` must answer a `tool_use` block in the previous assistant message, so append the assistant content before the results.

?? When would you use the hand-written loop instead of the tool runner?
When you need control inside the loop: approval before a tool runs, per-tool timeouts, custom cost budgets, or special error handling. For a plain loop the runner is less code and has fewer bugs.

?? Where do you put the long runbook text so prompt caching helps?
At the start of the request (in `system`, after the tools) with `cache_control` on it, and put the changing user question last. The cache matches on an exact prefix, and it only pays when the prefix is long and reused.
:::

::: resources
- Docs: [Tool use with Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) · tool definitions, `tool_use`, `tool_result`, runner
- Docs: [Streaming Messages](https://platform.claude.com/docs/en/build-with-claude/streaming) · events and the SDK helpers
- Docs: [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) · prefix rules, minimum sizes, usage fields
- Docs: [Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) · JSON Schema output and Pydantic parsing
- Repo: [anthropic-sdk-python](https://github.com/anthropics/anthropic-sdk-python) · SDK source, helpers and examples
- Blog: [Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents) · naming, descriptions and error messages
:::

### The same agent in LangChain and LangGraph

::: plain
LangChain is a toolbox with one plug shape for every model: swap Claude for Gemini or a local model and the rest of the program does not change. LangGraph is the workshop around it: you draw the agent as boxes and arrows, and it saves the state after each box, so a run can stop for a human and continue tomorrow. Use `create_agent` when you want the standard loop in one call, and a `StateGraph` when you want to own the steps.
:::

**One model interface.** In LangChain 1.x, `init_chat_model` returns a chat model for any provider from a name and a provider string. The provider packages (`langchain-anthropic`, `langchain-google-genai`, `langchain-ollama`) must be installed, and the keys are read from `ANTHROPIC_API_KEY` and `GOOGLE_API_KEY`. This function is the only place where the three paths differ:

```python
from langchain.agents import create_agent
from langchain.chat_models import init_chat_model
from langgraph.checkpoint.memory import InMemorySaver
import ops

SYSTEM = "You are an ops assistant for a data platform. Use tools for facts. Never guess numbers."

def make_model(provider: str):
    if provider == "claude":
        return init_chat_model("claude-sonnet-5-6", model_provider="anthropic")
    if provider == "gemini":
        return init_chat_model("gemini-3.6-flash", model_provider="google_genai")
    return init_chat_model("qwen3:8b", model_provider="ollama")          # local, needs `ollama serve`
```

The three calls returned `ChatAnthropic`, `ChatGoogleGenerativeAI` and `ChatOllama` objects. All three implement the same `invoke` and `bind_tools` methods and return the same `AIMessage`, with tool requests in `.tool_calls` as a list of `{"name", "args", "id"}` dictionaries.

**`create_agent`.** The standard loop is one call. Plain Python functions with type hints and a docstring are valid tools; LangChain builds the schema from them. The checkpointer stores the conversation per `thread_id`, so a second call with the same thread continues the same chat:

```python
def agent(model):
    return create_agent(model, tools=ops.TOOLS, system_prompt=SYSTEM, checkpointer=InMemorySaver())

def ask(model, question, thread="t1"):
    result = agent(model).invoke({"messages": [{"role": "user", "content": question}]},
                                 config={"configurable": {"thread_id": thread}})
    return result["messages"][-1].content
```

Run with a scripted chat model (first reply calls `run_sql`, second answers), the agent called the real tool against DuckDB and returned `orders failed.` The result is a dictionary whose `messages` list holds the whole exchange: the human message, the `AIMessage` with `tool_calls`, a `ToolMessage` with the tool's output, and the final `AIMessage`.

**Human approval with middleware.** In LangChain 1.x, `create_agent(..., middleware=[HumanInTheLoopMiddleware(interrupt_on={"run_sql": True})], checkpointer=InMemorySaver())` pauses before `run_sql` and returns the pending call in `__interrupt__`; resume with `Command(resume={"decisions": [{"type": "approve"}]})` on the same `thread_id`. A decision can also be `edit`, `reject` or `respond`. The scripted run printed the pending query, then the final answer.

**`StateGraph`: the loop as a graph.** `create_agent` hides the loop. When you want to see and change it, build the same thing by hand. The state is a dictionary type with a `messages` list and the `add_messages` reducer, which appends instead of replacing. Nodes are functions from state to a partial update. A conditional edge decides between the tools node and the end:

[[fig:realmodels_graph]]

```python
from typing import Annotated, TypedDict
from langchain_core.messages import AnyMessage, SystemMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.types import Command, interrupt
import ops

class State(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]

TOOLS = {f.__name__: f for f in ops.TOOLS}
NEEDS_APPROVAL = {"run_sql"}

def build(model):
    llm = model.bind_tools(ops.TOOLS)

    def call_model(state: State):
        return {"messages": [llm.invoke([SystemMessage("You are an ops assistant.")] + state["messages"])]}

    def run_tools(state: State):
        out = []
        for call in state["messages"][-1].tool_calls:
            if call["name"] in NEEDS_APPROVAL:
                answer = interrupt({"tool": call["name"], "args": call["args"]})   # pauses the graph here
                if answer != "yes":
                    out.append(ToolMessage("The operator rejected this call.", tool_call_id=call["id"]))
                    continue
            out.append(ToolMessage(TOOLS[call["name"]](**call["args"]), tool_call_id=call["id"]))
        return {"messages": out}

    def route(state: State):
        return "tools" if state["messages"][-1].tool_calls else END

    g = StateGraph(State)
    g.add_node("model", call_model)
    g.add_node("tools", run_tools)
    g.add_edge(START, "model")
    g.add_conditional_edges("model", route, ["tools", END])
    g.add_edge("tools", "model")
    return g.compile(checkpointer=InMemorySaver())
```

Usage is two calls on one `thread_id`: `app.invoke({"messages": [("user", "Which jobs failed?")]}, cfg)` stops at the interrupt, and `app.invoke(Command(resume="yes"), cfg)` resumes it; the resume value becomes the return value of `interrupt(...)`. With the scripted model, the first call returned an `Interrupt` holding the tool name and query, and the second returned the tool's real answer (`('orders',)`) followed by `orders failed.` on the same thread.

> **Pitfall:** Code before `interrupt()` in a node runs again on resume, because LangGraph re-runs the node from its start and returns the resume value at the `interrupt` call. Keep side effects (writes, emails) after the interrupt, or make them idempotent. This is the same rule as retries in an Airflow task.

> **Tip:** Use `InMemorySaver` for tests; for restarts use a database-backed checkpointer such as `langgraph-checkpoint-postgres`. Only the `checkpointer` argument changes ([Production engineering, security and cost](#production)).

::: deeper
**What `create_agent` is.** It is a prebuilt LangGraph graph with middleware hooks around the model and tool calls, not a separate engine. When you outgrow it, move to `StateGraph` and keep your tools, models and checkpointer. Keep tool schemas simple and validate arguments inside tools, because small local models may send malformed arguments.

> **Interview:** "When do you use `create_agent` and when a `StateGraph`?" `create_agent` when the standard model-tools loop fits and I only need middleware such as approval, summarisation or retries. `StateGraph` when the flow has its own shape: a planner node, a validation node, a fixed sequence before the loop, parallel branches, or custom routing. Either way I add a checkpointer, because approval, resumption and debugging all depend on saved state.
:::

::: check
?? What does the `add_messages` reducer do?
It tells LangGraph how to merge a node's returned `messages` into the state: append new messages (and replace one with the same id) instead of overwriting the list.

?? Why does `interrupt()` need a checkpointer and a `thread_id`?
Pausing means saving the graph state and finding it again. The checkpointer stores the state, and the `thread_id` in the config identifies which saved run to resume.

?? Why should side effects go after `interrupt()` in a node?
The node runs again from the start on resume, so anything before the interrupt can run twice.
:::

::: resources
- Docs: [LangChain agents](https://docs.langchain.com/oss/python/langchain/agents) · `create_agent`, tools, middleware
- Docs: [LangGraph interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) · pause, resume, `Command(resume=...)`
- Docs: [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence) · checkpointers and threads
- Docs: [LangChain human-in-the-loop](https://docs.langchain.com/oss/python/langchain/human-in-the-loop) · `HumanInTheLoopMiddleware` decisions
- Docs: [Chat models in LangChain](https://docs.langchain.com/oss/python/integrations/chat) · providers and `init_chat_model`
- Repo: [langgraph](https://github.com/langchain-ai/langgraph) · source and examples
- Video: [Building Effective Agents with LangGraph](https://www.youtube.com/watch?v=aHCDrAbH_go) · LangChain, building agents with LangGraph
:::

### The same agent in Google ADK and the Claude Agent SDK

::: plain
These two are "bring your own loop" turned off. With Google's Agent Development Kit (ADK) you describe the agent (name, model, instructions, tools) and a Runner plays it, keeping each conversation in a session. With the Claude Agent SDK you do not even run the loop: you start the engine that powers Claude Code, give it your tools and your permission rules, and read the messages it streams back. The first is like a framework you import. The second is like hiring a worker and handing over a toolbox.
:::

**Google ADK 2.x.** An ADK `Agent` takes a model, an instruction and tools. A Gemini model is a plain string. Models from other vendors go through `LiteLlm`, a wrapper around the LiteLLM gateway, with a model name in LiteLLM's `provider/model` form. Plain Python functions with docstrings become tools:

```python
import asyncio
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types
import ops

INSTRUCTION = "You are an ops assistant for a data platform. Use tools for facts. Never guess numbers."

def make_agent(provider: str) -> Agent:
    model = {"gemini": "gemini-3.6-flash",                                   # native Gemini
             "claude": LiteLlm(model="anthropic/claude-sonnet-5-6"),         # through LiteLLM
             "local":  LiteLlm(model="ollama_chat/qwen3:8b"),                # Ollama through LiteLLM
             }[provider]
    return Agent(name="ops_assistant", model=model, instruction=INSTRUCTION, tools=ops.TOOLS)
```

The `Agent` does not run itself. A `Runner` runs it against a session service, which stores the conversation per user and session id. `run_async` yields events; the final one carries the answer:

```python
async def ask(agent: Agent, question: str, user="u1", session="s1") -> str:
    sessions = InMemorySessionService()
    await sessions.create_session(app_name="ops", user_id=user, session_id=session)
    runner = Runner(agent=agent, app_name="ops", session_service=sessions)
    answer = ""
    async for event in runner.run_async(user_id=user, session_id=session,
                                        new_message=types.Content(role="user", parts=[types.Part(text=question)])):
        if event.is_final_response() and event.content:
            answer = "".join(p.text or "" for p in event.content.parts)
    return answer

# asyncio.run(ask(make_agent("gemini"), "How many rows are in orders_2026-12-15.csv?"))
```

All three `make_agent` variants built with the three tools attached. With a scripted model class in place of Gemini, the runner called the real `count_rows`, received `{'result': 'orders_2026-12-15.csv: 1200 rows'}` and produced a final answer. ADK wraps a function's return value in a `result` field.

For approval, wrap a function in `FunctionTool(func, require_confirmation=True)`; ADK pauses before running it and asks the client to confirm. In ADK 2.x, multi-step flows are built with `google.adk.workflow.Workflow`; the older `SequentialAgent`, `ParallelAgent` and `LoopAgent` are deprecated (see [Agent frameworks compared](#frameworks)).

**The Claude Agent SDK.** `claude-agent-sdk` (0.2.x) runs the same engine as Claude Code: it starts it as a child process, which holds the loop, the context management, the permission system and Claude's built-in tools (files, shell, search). Your own tools are served to it through an in-process MCP server. Because it is the Claude Code engine, it needs the Claude Code runtime available and a Claude key, and it only talks to Claude (directly, or through Bedrock or Vertex AI). There is no Gemini or Ollama path.

```python
import anyio
from claude_agent_sdk import (ClaudeAgentOptions, create_sdk_mcp_server, query, tool,
                              AssistantMessage, ResultMessage, TextBlock)
import ops

@tool("count_rows", "Count data rows in a CSV file in the data folder", {"path": str})
async def count_rows(args):
    return {"content": [{"type": "text", "text": ops.count_rows(args["path"])}]}

@tool("run_sql", "Run one read-only SELECT on the jobs table", {"query": str})
async def run_sql(args):
    return {"content": [{"type": "text", "text": ops.run_sql(args["query"])}]}

@tool("lookup_runbook", "Runbook text for late_load or schema_drift", {"topic": str})
async def lookup_runbook(args):
    return {"content": [{"type": "text", "text": ops.lookup_runbook(args["topic"])}]}

server = create_sdk_mcp_server(name="ops", version="1.0.0", tools=[count_rows, run_sql, lookup_runbook])

options = ClaudeAgentOptions(
    model="claude-sonnet-5-6",
    system_prompt="You are an ops assistant for a data platform. Use tools for facts.",
    mcp_servers={"ops": server},
    allowed_tools=["mcp__ops__count_rows", "mcp__ops__run_sql", "mcp__ops__lookup_runbook"],  # auto-approved
    disallowed_tools=["Bash", "Write", "Edit"],          # the agent cannot touch the machine
    permission_mode="default", max_turns=8)

async def main(question: str):
    async for message in query(prompt=question, options=options):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    print(block.text)
        elif isinstance(message, ResultMessage):
            print(f"cost: ${message.total_cost_usd}")

# anyio.run(main, "Which pipelines failed on 2026-12-14?")
```

Tool names reach the model as `mcp__<server>__<tool>`, which is why the allow-list uses that form. I built the server and options and called the `run_sql` tool directly, which returned `{'content': [{'type': 'text', 'text': '(4,)'}]}` for a row count; the full agent run was not executed here, because it needs the Claude Code runtime and a key.

**Permissions.** This is where the SDK differs most. Tools in `allowed_tools` run without asking; everything else goes through the permission mode and an optional callback. `can_use_tool` is an async function that returns `PermissionResultAllow()` or `PermissionResultDeny(message=...)`, so a policy lives in your code:

```python
from claude_agent_sdk import PermissionResultAllow, PermissionResultDeny

async def gate(tool_name, input_data, context):
    if tool_name == "mcp__ops__run_sql" and "jobs" not in input_data.get("query", ""):
        return PermissionResultDeny(message="Only the jobs table is allowed.")
    return PermissionResultAllow()

options = ClaudeAgentOptions(can_use_tool=gate, mcp_servers={"ops": server}, permission_mode="default")
```

The options object built with this callback. Hooks (`HookMatcher`) can also run code before and after tools. For safety, deny what the agent does not need: here the shell and file-writing tools are off, so a prompt injection has nothing dangerous to reach. See [Production engineering, security and cost](#production).

[[fig:realmodels_harness]]

**The model line in every framework.** Each tab keeps the agent the same and changes only the function that returns the model: Claude, or a local Ollama model with the tag `qwen3:8b`.

::: tabs
@@ Claude SDK
Claude only. Ollama also serves the Messages API at `/v1/messages`, so the same client works with a local model by changing the base URL and the model name; other vendors need their own SDK.

```python
import anthropic

def make_client(provider: str):
    if provider == "claude":
        return anthropic.Anthropic(), "claude-sonnet-5-6"             # reads ANTHROPIC_API_KEY
    # Ollama serves the Messages API itself, so only the base URL and the model name change
    return anthropic.Anthropic(base_url="http://localhost:11434", api_key="ollama"), "qwen3:8b"

for provider in ("claude", "local"):
    print(provider, "->", make_client(provider)[1])

client, model = make_client("claude")
reply = client.messages.create(model=model, max_tokens=256, system="You are an ops assistant for a data platform.",
                               messages=[{"role": "user", "content": "Which jobs failed?"}])
print(reply.content[0].text)
# claude -> claude-sonnet-5-6
# local -> qwen3:8b
# Four jobs failed: orders, payments, users and events.
```
@@ Claude Agent SDK
No equivalent: the engine is Claude Code, and Anthropic states that routing it to non-Claude models through a gateway is not supported. The closest honest approach is a gateway that serves Claude through an Anthropic-format endpoint, set with `ANTHROPIC_BASE_URL`. The gateway route was constructed, not called.

```python
import anyio
from claude_agent_sdk import AssistantMessage, ClaudeAgentOptions, TextBlock, query

def make_options(route: str) -> ClaudeAgentOptions:
    options = ClaudeAgentOptions(model="claude-sonnet-5-6", tools=[],
                                 system_prompt="You are an ops assistant for a data platform.")
    if route == "gateway":      # a gateway that exposes an Anthropic-format endpoint, still serving a Claude model
        options.env = {"ANTHROPIC_BASE_URL": "https://gateway.example.com"}
    return options

for route in ("claude", "gateway"):
    print(route, "->", make_options(route).model)

async def main():
    async for message in query(prompt="Which jobs failed?", options=make_options("claude")):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    print(block.text)

anyio.run(main)
# claude -> claude-sonnet-5-6
# gateway -> claude-sonnet-5-6
# Four jobs failed: orders, payments, users and events.
```
@@ LangGraph
`init_chat_model` picks the class from `model_provider`; Ollama needs `pip install langchain-ollama`.

```python
from langchain.agents import create_agent
from langchain.chat_models import init_chat_model

def make_model(provider: str):
    if provider == "claude":
        return init_chat_model("claude-sonnet-5-6", model_provider="anthropic")
    return init_chat_model("qwen3:8b", model_provider="ollama")       # needs langchain-ollama and `ollama serve`

for provider in ("claude", "local"):
    print(provider, "->", type(make_model(provider)).__name__)

agent = create_agent(make_model("claude"), tools=[], system_prompt="You are an ops assistant for a data platform.")
result = agent.invoke({"messages": [{"role": "user", "content": "Which jobs failed?"}]})
print(result["messages"][-1].content)
# claude -> ChatAnthropic
# local -> ChatOllama
# Four jobs failed: orders, payments, users and events.
```
@@ Google ADK
Both routes go through `LiteLlm`; only the LiteLLM model string changes. A Gemini model would be a plain string.

```python
import asyncio
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import InMemoryRunner
from google.genai import types

def make_model(provider: str) -> LiteLlm:
    name = {"claude": "anthropic/claude-sonnet-5-6",        # reads ANTHROPIC_API_KEY
            "local": "ollama_chat/qwen3:8b"}[provider]      # needs `ollama serve`
    return LiteLlm(model=name)

for provider in ("claude", "local"):
    print(provider, "->", make_model(provider).model)

agent = Agent(name="ops_assistant", model=make_model("claude"), instruction="You are an ops assistant for a data platform.")

async def main():
    runner = InMemoryRunner(agent=agent, app_name="ops")
    session = await runner.session_service.create_session(app_name="ops", user_id="u1")
    msg = types.Content(role="user", parts=[types.Part(text="Which jobs failed?")])
    async for event in runner.run_async(user_id="u1", session_id=session.id, new_message=msg):
        if event.is_final_response():
            print(event.content.parts[0].text)

asyncio.run(main())
# claude -> anthropic/claude-sonnet-5-6
# local -> ollama_chat/qwen3:8b
# Four jobs failed: orders, payments, users and events.
```
@@ OpenAI Agents SDK
Claude goes through `LitellmModel`; any OpenAI-compatible server goes through `OpenAIChatCompletionsModel` with an `AsyncOpenAI` client, because most such servers have no Responses API.

```python
import asyncio
from agents import Agent, AsyncOpenAI, OpenAIChatCompletionsModel, Runner, set_tracing_disabled
from agents.extensions.models.litellm_model import LitellmModel

set_tracing_disabled(True)

def make_model(provider: str):
    if provider == "claude":
        return LitellmModel(model="anthropic/claude-sonnet-5-6")            # reads ANTHROPIC_API_KEY
    client = AsyncOpenAI(base_url="http://localhost:11434/v1", api_key="ollama")   # Ollama's OpenAI-compatible endpoint
    return OpenAIChatCompletionsModel(model="qwen3:8b", openai_client=client)

for provider in ("claude", "local"):
    print(provider, "->", type(make_model(provider)).__name__)

agent = Agent(name="Ops assistant", instructions="You are an ops assistant for a data platform.", model=make_model("claude"))

async def main():
    print((await Runner.run(agent, "Which jobs failed?")).final_output)

asyncio.run(main())
# claude -> LitellmModel
# local -> OpenAIChatCompletionsModel
# Four jobs failed: orders, payments, users and events.
```
@@ CrewAI
One `LLM` class for every route; the `provider/model` string and `base_url` select it.

```python
from crewai import Agent, Crew, LLM, Task

def make_llm(provider: str) -> LLM:
    if provider == "claude":
        return LLM(model="anthropic/claude-sonnet-5-6")                              # reads ANTHROPIC_API_KEY
    return LLM(model="ollama/qwen3:8b", base_url="http://localhost:11434")          # needs `ollama serve`

for provider in ("claude", "local"):
    print(provider, "->", make_llm(provider).model)

ops = Agent(role="Ops assistant", goal="Answer questions about the data platform.",
            backstory="You work on a data platform team.", llm=make_llm("claude"))
task = Task(description="Which jobs failed?", expected_output="One sentence.", agent=ops)
print(Crew(agents=[ops], tasks=[task]).kickoff().raw)
# claude -> claude-sonnet-5-6
# local -> qwen3:8b
# Four jobs failed: orders, payments, users and events.
```
@@ PydanticAI
A model string for Claude, an `OllamaModel` with `OllamaProvider` for Ollama; `Agent("ollama:qwen3")` also works with `OLLAMA_BASE_URL` set.

```python
from pydantic_ai import Agent
from pydantic_ai.models.ollama import OllamaModel
from pydantic_ai.providers.ollama import OllamaProvider

def make_model(provider: str):
    if provider == "claude":
        return "anthropic:claude-sonnet-5-6"                                         # reads ANTHROPIC_API_KEY
    return OllamaModel("qwen3:8b", provider=OllamaProvider(base_url="http://localhost:11434/v1"))

for provider in ("claude", "local"):
    model = make_model(provider)
    print(provider, "->", model if isinstance(model, str) else type(model).__name__)

agent = Agent(make_model("claude"), instructions="You are an ops assistant for a data platform.")
print(agent.run_sync("Which jobs failed?").output)
# claude -> anthropic:claude-sonnet-5-6
# local -> OllamaModel
# Four jobs failed: orders, payments, users and events.
```
@@ Microsoft Agent Framework
A different client class per vendor: `AnthropicClient` or `OllamaChatClient` (`pip install agent-framework-ollama --pre`). `OpenAIChatClient` with a `base_url` is the OpenAI-compatible route.

```python
import asyncio
from agent_framework import Agent
from agent_framework.anthropic import AnthropicClient
from agent_framework.ollama import OllamaChatClient

def make_client(provider: str):
    if provider == "claude":
        return AnthropicClient(model="claude-sonnet-5-6")                  # reads ANTHROPIC_API_KEY
    return OllamaChatClient(model="qwen3:8b")                              # host from OLLAMA_HOST, default localhost:11434

for provider in ("claude", "local"):
    print(provider, "->", type(make_client(provider)).__name__)

agent = Agent(client=make_client("claude"), name="ops_assistant", instructions="You are an ops assistant for a data platform.")

async def main():
    print((await agent.run("Which jobs failed?")).text)

asyncio.run(main())
# claude -> AnthropicClient
# local -> OllamaChatClient
# Four jobs failed: orders, payments, users and events.
```
:::

> **Tip:** How the framework tabs were checked. The Claude route in all eight tabs ran against the scripted local Messages API server from [Same task, every framework](#rosetta) (no key, no paid call), so the final line is a scripted reply. The local routes were only constructed, with the class names printed, because no Ollama server was running; they are checked against the documentation, not run. Checked against the official documentation on 2026-12-29: the Ollama Anthropic compatibility page, the Claude Code gateway page, Microsoft Learn "Ollama", the CrewAI "Connect to any LLM" page, the PydanticAI Ollama page, the OpenAI Agents SDK "Models" page and the LangChain Ollama page. Python 3.12.13 with `anthropic` 2.25.0, `claude-agent-sdk` 0.2.205, `langchain` 1.7.1, `langchain-anthropic` 1.9.3, `langchain-ollama` 1.2.0, `google-adk` 2.17.1, `litellm` 1.115.1, `openai-agents` 0.30.0, `pydantic-ai` 2.85.0, `agent-framework-core` 1.29.0 and `agent-framework-ollama` 1.0.0b261112; CrewAI 1.15.56 ran in its own environment.

**The four builds side by side.** All four answered the same question with the same three tools. What differs is who owns the loop and what you get without writing it.

| | Claude API (hand loop) | LangChain / LangGraph | Google ADK | Claude Agent SDK |
|---|---|---|---|---|
| Lines for the agent | about 30 | 3 (`create_agent`) or about 35 (`StateGraph`) | about 20 | about 25 |
| Models | Claude only | Claude, Gemini, Ollama, many more | Gemini native, others via LiteLLM | Claude only |
| Free path | No | Yes (Gemini, Ollama) | Yes (Gemini, Ollama) | No |
| Tools | JSON schemas you write | Python functions | Python functions | `@tool` plus in-process MCP |
| Conversation state | You keep `messages` | Checkpointer per `thread_id` | Session service | Managed by the engine |
| Human approval | You write it | `interrupt`, middleware | `require_confirmation` | `can_use_tool`, permission modes |
| Where the loop runs | Your code | Your process | Your process | Child process |
| Best when | You need exact control, or a small agent | You need graphs, resume and many providers | You target Gemini or Google Cloud | The agent needs files, code and a tuned loop |


::: deeper
**Which one for which job.** ADK fits teams that want Gemini, Google Cloud's managed session and memory services, and graph workflows. The Claude Agent SDK fits agents that need a computer: files, code and a repository, with Claude's tuned loop. The decision table is in [Agent frameworks compared](#frameworks). The SDK's final `ResultMessage` reports `total_cost_usd`, which suits a budget alarm; in ADK and LangChain read usage from model responses or a tracer such as Langfuse ([Evaluation and observability](#eval)).

> **Interview:** "Why did you pick ADK (or the Claude Agent SDK) over writing the loop yourself?" Because of what it gives for free: sessions, tool plumbing, permissions, streaming and tracing. I check what I give up: with the Agent SDK I lose model choice and run a child process; with ADK I accept its abstractions and release pace. If the agent is three tools and one loop, I would write the loop, as the first topic shows.
:::

::: check
?? How does a non-Gemini model run inside an ADK `Agent`?
Wrap it in `LiteLlm(model="provider/name")`, for example `anthropic/claude-sonnet-5-6` or `ollama_chat/qwen3:8b`. LiteLLM translates ADK's requests to that provider's API.

?? Why does the Claude Agent SDK allow-list say `mcp__ops__run_sql`?
Custom tools are served through an MCP server named `ops`, and tool names are prefixed `mcp__<server>__`. The allow-list uses the full name.

?? What does `can_use_tool` give you that `allowed_tools` does not?
A decision in code per call, with the tool name and arguments, so you can allow, deny with a message, or apply a policy such as "only the jobs table".
:::

::: resources
- Docs: [Agent Development Kit](https://adk.dev/) · agents, tools, runners, sessions
- Docs: [ADK models and LiteLLM](https://adk.dev/agents/models/litellm/) · non-Gemini models
- Docs: [Claude Agent SDK overview](https://platform.claude.com/docs/en/agent-sdk/overview) · install, `query`, options
- Docs: [Agent SDK custom tools](https://platform.claude.com/docs/en/agent-sdk/custom-tools) · `@tool` and in-process MCP servers
- Docs: [Agent SDK permissions](https://platform.claude.com/docs/en/agent-sdk/permissions) · modes, `can_use_tool`, hooks
- Docs: [LiteLLM providers](https://docs.litellm.ai/docs/providers) · model name formats
- Video: [Getting started with Agent Development Kit](https://www.youtube.com/watch?v=44C8u0CDtSo) · Google for Developers, getting started with the Agent Development Kit
- Video: [Claude Agent SDK (Full Workshop) - Thariq Shihipar, Anthropic](https://www.youtube.com/watch?v=TqC1qOfiVcQ) · AI Engineer, a full Claude Agent SDK workshop
:::

## From prototype to reliable agent

An agent that works once on your laptop is a prototype. A reliable agent survives a rate limit, a provider outage, a model change and a code change, and you can prove it still works. This group adds the pieces that make that true: a provider-agnostic layer with retries and fallbacks, and a test setup that does not need a paid call on every commit.

### Swapping models and running locally

::: plain
Think of the model as a database connection string. The pipeline code should not care whether it points at Postgres in the cloud or SQLite on a laptop, and changing it should be one line in a config file. The same applies here. A router reads the provider list from `config.toml`, tries the first, and when that one is down or throttled it quietly tries the next, ending at a local model that is always available.
:::

**Config and keys.** The provider chain and the model names are in `config.toml`. Each provider has a `kind`: `anthropic` for the Messages API, `openai` for anything OpenAI-compatible. The key variable name, not the key, is in the config; the key itself is in `.env`:

```toml
[agent]
chain = ["claude", "gemini", "local"]   # tried in this order; the first that answers wins
max_turns = 8

[providers.claude]
kind = "anthropic"
model = "claude-sonnet-5-6"

[providers.gemini]
kind = "openai"
base_url = "https://generativelanguage.googleapis.com/v1beta/openai/"
model = "gemini-3.6-flash"
key_env = "GOOGLE_API_KEY"

[providers.local]
kind = "openai"
base_url = "http://localhost:11434/v1"      # Ollama; vLLM is http://localhost:8000/v1
model = "qwen3:8b"
key_env = ""                                 # no key needed
```

```text
# .env (not committed; add it to .gitignore)
ANTHROPIC_API_KEY=your-key-here
GOOGLE_API_KEY=your-key-here
```

To run for free, set `chain = ["gemini", "local"]` (or just `["local"]`). That is the one-line change the rest of the course relies on.

**The router.** It has three parts: tool schemas built once from the shared functions, one step function per API shape wrapped in a retry policy, and a loop over the chain. The schema builder reads each tool's signature and the first docstring line, so adding a tool to `ops.TOOLS` adds it to every provider:

```python
import inspect, json, os, tomllib
import anthropic, openai
from dotenv import load_dotenv
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_random_exponential
import ops

load_dotenv()
CFG = tomllib.load(open("config.toml", "rb"))
TRANSIENT = (anthropic.RateLimitError, anthropic.APIConnectionError, anthropic.InternalServerError,
             openai.RateLimitError, openai.APIConnectionError, openai.InternalServerError)

def schemas():
    out = []
    for f in ops.TOOLS:
        params = {n: {"type": "string"} for n in inspect.signature(f).parameters}
        out.append({"name": f.__name__, "description": f.__doc__.split("\n")[0],
                    "schema": {"type": "object", "properties": params, "required": list(params)}})
    return out

def call_tool(name, args):
    try:
        return {f.__name__: f for f in ops.TOOLS}[name](**args)
    except Exception as e:
        return f"error: {type(e).__name__}: {e}"
```

Retries are declared once per step. `tenacity` waits a random, growing time between tries (random exponential backoff, which avoids a thundering herd when many clients are throttled at once), gives up after three attempts and re-raises the last error:

```python
@retry(retry=retry_if_exception_type(TRANSIENT), stop=stop_after_attempt(3),
       wait=wait_random_exponential(min=1, max=20), reraise=True)
def step_anthropic(client, model, messages, system):
    tools = [{"name": s["name"], "description": s["description"], "input_schema": s["schema"]} for s in schemas()]
    return client.messages.create(model=model, max_tokens=2048, system=system, tools=tools, messages=messages)
```

`run_anthropic` is the hand-written loop from the previous topic, calling `step_anthropic` instead of `client.messages.create` and building the client with `anthropic.Anthropic(max_retries=0)`, so the SDK does not retry inside our retries.

The OpenAI-compatible runner is the same loop in the other shape. One function serves Gemini, Ollama and vLLM, because only `base_url`, `model` and the key differ:

```python
@retry(retry=retry_if_exception_type(TRANSIENT), stop=stop_after_attempt(3),
       wait=wait_random_exponential(min=1, max=20), reraise=True)
def step_openai(client, model, messages):
    tools = [{"type": "function", "function": {"name": s["name"], "description": s["description"],
              "parameters": s["schema"]}} for s in schemas()]
    return client.chat.completions.create(model=model, messages=messages, tools=tools).choices[0].message

def run_openai(p, question, system, max_turns):
    key = os.getenv(p["key_env"]) if p.get("key_env") else "not-needed"
    if not key:
        raise RuntimeError(f"{p['key_env']} is not set")
    client = openai.OpenAI(base_url=p["base_url"], api_key=key, max_retries=0, timeout=60)
    messages = [{"role": "system", "content": system}, {"role": "user", "content": question}]
    for _ in range(max_turns):
        m = step_openai(client, p["model"], messages)
        messages.append(m.model_dump(exclude_none=True))
        if not m.tool_calls:
            return m.content or ""
        for c in m.tool_calls:
            messages.append({"role": "tool", "tool_call_id": c.id,
                             "content": call_tool(c.function.name, json.loads(c.function.arguments))})
    raise RuntimeError("too many turns")

RUNNERS = {"anthropic": run_anthropic, "openai": run_openai}

def ask(question, chain=None, system="You are an ops assistant. Use tools for facts."):
    errors = []
    for name in chain or CFG["agent"]["chain"]:
        p = CFG["providers"][name]
        try:
            return name, RUNNERS[p["kind"]](p, question, system, CFG["agent"]["max_turns"])
        except Exception as e:                              # auth, outage, bad key: try the next one
            errors.append(f"{name}: {type(e).__name__}: {e}")
    raise RuntimeError("all providers failed: " + "; ".join(errors))
```

[[fig:realmodels_fallback]]

This was run three ways. With the Gemini key missing and the chain `["gemini", "local"]`, the router skipped Gemini and answered from a scripted OpenAI-compatible server standing in for Ollama: `('local', '1200 rows.')`. With a scripted 429 followed by a good reply, the retry policy recovered on the second try (shown in the testing topic). And with a real Gemini key, one live call through the `gemini` entry made two tool calls (`count_rows`, then `run_sql`) and answered `1,200` rows and that `orders` failed on 2026-12-14, mentioning the late `payments` run as well. The Claude entry was not called.

**Running a local model.** With Ollama, `ollama pull qwen3:8b` and `ollama serve` expose `http://localhost:11434/v1`. For a shared GPU server use vLLM with tool calling enabled (`--enable-auto-tool-choice` and a `--tool-call-parser` that matches the model family; see the vLLM docs), then set `base_url`. LangChain uses `ChatOllama`; ADK uses `ollama_chat/<model>` through LiteLLM.

> **Pitfall:** Falling back silently hides a regression. If Claude is down for a day, the local model answers every request, quality drops, and nobody notices. Log which provider answered (the router returns its name), count fallbacks, and alert when the share is above a threshold.

::: deeper
**Where to put the router.** For many services, run a gateway such as LiteLLM proxy: it holds the keys, applies budgets, routes and falls back by config, and logs every call. Agents then use one `base_url`; see [Platforms and serving](#platforms). Retry model calls and read-only tools freely; give write tools an idempotency key and approval ([Production engineering, security and cost](#production)).

> **Interview:** "How do you make an agent resilient to model outages?" Three layers. Retry transient errors on the same model with random exponential backoff and a cap. Fall back down an ordered chain from config, ending at a local model. Make the loop safe to repeat: read-only tools, idempotency keys on writes, checkpointed state. And measure: log the provider, count fallbacks, run the same eval set on every model in the chain.
:::

::: check
?? Why does the router create the Anthropic client with `max_retries=0`?
So retry logic lives in one place (tenacity), with one policy and visible attempts. Otherwise the SDK would retry inside our retries and the waits would multiply.

?? Which errors does the router retry, and which does it send to the next provider?
It retries rate limits, 5xx errors and connection errors on the same model, up to three attempts. Any other error, such as a missing key or a 400, ends that provider's turn and the router moves to the next one in the chain.

?? What changes in `config.toml` to run the whole agent on a local model only?
Set `chain = ["local"]`. The `local` entry already points at Ollama's OpenAI-compatible endpoint.
:::

::: resources
- Docs: [Ollama](https://github.com/ollama/ollama) · running open-weight models locally
- Docs: [vLLM tool calling](https://docs.vllm.ai/en/latest/features/tool_calling.html) · enabling tools on a served model
- Docs: [LiteLLM proxy](https://docs.litellm.ai/docs/simple_proxy) · a gateway with fallbacks and budgets
- Docs: [tenacity](https://tenacity.readthedocs.io/) · retry and backoff for Python
- Docs: [python-dotenv](https://saurabh-kumar.com/python-dotenv/) · loading `.env`
- Docs: [Claude API errors](https://platform.claude.com/docs/en/api/errors) · status codes and which are retryable
- Video: [Fully local tool calling with Ollama](https://www.youtube.com/watch?v=Nfk99Fz8H9k) · LangChain, tool calling fully local with Ollama
:::

### Testing agents that call real models

::: plain
A real model call is slow, costs money and gives slightly different answers each time. A test suite that depends on it is slow, expensive and flaky, and people stop running it. So test in layers, like a data pipeline: unit-test the transforms with fake data on every commit, replay a captured sample of real data in a second layer, and run the full pipeline on real data on a schedule.
:::

**Layer 1: mock first.** Most agent bugs are in your code, not in the model: a wrong `tool_use_id`, a missing assistant block, a tool that crashes on bad input, a loop that never ends. All of that is testable with scripted replies. The Anthropic SDK takes an HTTP client, so a scripted transport feeds the real SDK code path (with the real parsing of content blocks) without a network. Note that the SDK expects the `httpx2` client class its own version bundles:

```python
import httpx2 as httpx, anthropic
import claude_loop, router
from tenacity import wait_none

def scripted(replies):
    it = iter(replies)
    def handler(request):
        status, body = next(it)
        return httpx.Response(status, json=body)
    return anthropic.Anthropic(api_key="t", max_retries=0, http_client=httpx.Client(transport=httpx.MockTransport(handler)))

def msg(stop, content):
    return (200, {"id": "m", "type": "message", "role": "assistant", "model": "x", "content": content,
                  "stop_reason": stop, "stop_sequence": None, "usage": {"input_tokens": 9, "output_tokens": 9}})

def test_agent_calls_sql_then_answers():
    use = {"type": "tool_use", "id": "t1", "name": "run_sql", "input": {"query": "SELECT count(*) FROM jobs"}}
    client = scripted([msg("tool_use", [use]), msg("end_turn", [{"type": "text", "text": "There are 4 runs."}])])
    assert "4" in claude_loop.run_agent("How many runs?", client)

def test_retry_on_rate_limit():
    router.step_anthropic.retry.wait = wait_none()           # do not sleep in tests
    rate = (429, {"type": "error", "error": {"type": "rate_limit_error", "message": "slow down"}})
    client = scripted([rate, msg("end_turn", [{"type": "text", "text": "ok"}])])
    reply = router.step_anthropic(client, "claude-sonnet-5-6", [{"role": "user", "content": "hi"}], "sys")
    assert reply.content[0].text == "ok"
```

Alongside these, plain tests check the tools (`count_rows("../secrets.csv")` and `run_sql("DROP TABLE jobs")` must return errors). Six offline tests passed in about two seconds, with three live tests deselected. For LangGraph, test with a fake chat model whose `bind_tools` returns itself and whose `_generate` pops scripted `AIMessage` objects; for ADK, subclass `BaseLlm` and yield scripted `LlmResponse` objects.

**Layer 2: recorded replies.** Scripts you write by hand drift from what the real API returns. A recorder fixes that: run once against the real API with `RECORD=1`, save each reply (status and JSON body) to `tests/cassettes/<name>.json`, and replay the files in tests. The replay half is a scripted transport that returns the saved replies in order:

```python
def client_for(name: str) -> anthropic.Anthropic:
    replies = iter(json.loads((CASSETTES / f"{name}.json").read_text()))
    def replay(request):
        r = next(replies)
        return httpx.Response(r["status"], json=r["body"])
    return anthropic.Anthropic(api_key="test", http_client=httpx.Client(transport=httpx.MockTransport(replay)))
```

The replay was checked with a hand-written cassette: the agent returned the saved text with no key and no network. The record half, a transport that forwards the request to the real API and saves the reply, needs a key and was not run. Commit the cassettes, review them like code, and re-record when the prompt, tools or model change. The libraries `vcrpy` and `pytest-recording` do this for HTTP in general.

**Layer 3: a small live eval set.** A few real calls tell you whether the model still does the right thing. Ten to thirty cases are enough to start, each with a question, the tool that must be called and a fact the answer must contain. Mark them so they run only on request:

```python
CASES = [("How many rows are in orders_2026-12-15.csv?", "count_rows", "1200"),
         ("Which pipelines failed on 2026-12-14?", "run_sql", "orders"),
         ("What is the runbook for a late load?", "lookup_runbook", "Airflow")]

@pytest.mark.live                      # run only with: pytest -m live  (costs a few cents)
@pytest.mark.parametrize("question,tool,word", CASES)
def test_live(question, tool, word, tool_log):
    answer = claude_loop.run_agent(question, anthropic.Anthropic())
    assert tool in tool_log and word in answer
```

The `tool_log` fixture (in `conftest.py`) wraps each function in `claude_loop.DISPATCH` with `monkeypatch.setitem` so it appends the tool name to a list before running it. The `pytest.ini` file declares the marker and excluding it by default (`addopts = -m "not live"`). Check the tool calls, not only the words: "right answer by luck" and "right answer through the wrong tool" are different results. Run the same cases against each provider in your chain (the router accepts `chain=["local"]`), so you know what each fallback is worth. For larger sets, scoring and LLM judges, see [Evaluation and observability](#eval).

**Cost control and CI.** Three habits keep the bill small:

- Default to offline tests; live tests need a marker and a key.
- Cap every live call (`max_tokens`, `max_turns`) and fail a run that passes a token budget built from `reply.usage`.
- Run the live set nightly and before a release, on the cheapest model that passes. Use the free tier or a local model for CI smoke tests.

A CI job has two steps: `pytest -q` on every pull request (offline layers only), and `pytest -q -m live` on a nightly schedule with `ANTHROPIC_API_KEY` taken from the CI secret store.

[[fig:realmodels_testing]]

> **Pitfall:** Asserting on exact model text. The answer wording changes between runs and versions. Assert on facts (a number, a name), on which tools were called and with what arguments, and on structure (valid JSON that matches a schema), not on sentences.

> **Tip:** Save the tool-call trace of each live eval run (question, tool names, arguments, final text, token counts) as a JSON file. When a case fails after a model or prompt change, the diff of two traces shows what moved. This is the cheapest form of observability and the start of the practice in [Evaluation and observability](#eval).

::: deeper
**Flakiness.** A live case may pass 9 times in 10, so treat it as a rate: run each case three times and require two passes, or track the pass rate over time. Do not retry until green. Every real failure in production becomes a new case.

**Safety rails.** Test what must never happen (a `DROP TABLE`, a path outside the data folder) in layer 1; they are deterministic. Injection attempts belong in the live set ([Production engineering, security and cost](#production)).

> **Interview:** "How do you test an agent when the model is non-deterministic and costs money?" In layers. Unit tests with scripted replies for the loop, the tools and the failure paths, on every commit. Recorded real replies for parsing and shape, also on every commit. A small live eval set with checks on tool calls and facts, run nightly and before releases, with a token budget. I track pass rates, not single runs, and I add each production failure as a new case.
:::

::: check
?? Why use a scripted HTTP transport instead of mocking `client.messages.create`?
The scripted transport exercises the real SDK: request building, response parsing, error classes and retries. A mock of `create` skips all of that, so tests pass while the real code path is broken.

?? What should a live eval case assert?
The tool or tools that must be called, ideally with arguments, and a fact or structure in the answer, not exact wording. It should also stay under a token budget.

?? Why run the live set nightly and not on every push?
It costs money, takes minutes and is somewhat flaky. Offline layers catch code bugs on every push; the live set catches model and prompt regressions, which change on a slower clock.
:::

::: resources
- Docs: [pytest](https://docs.pytest.org/) · fixtures, markers, parametrize
- Docs: [httpx MockTransport](https://www.python-httpx.org/advanced/transports/#mock-transports) · scripted HTTP responses
- Docs: [LangGraph testing](https://docs.langchain.com/oss/python/langgraph/test) · testing graphs and agents
- Blog: [Your AI product needs evals](https://hamel.dev/blog/posts/evals/) · Hamel Husain on eval sets and error analysis
- Blog: [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) · Anthropic on graders and agent evals
- Repo: [vcrpy](https://github.com/kevin1024/vcrpy) · record and replay HTTP in tests
:::

## Wrap-up

### Cheat sheet

| Idea | Remember |
|---|---|
| Model tiers | Start mid-tier, build a small eval, then move one tier down or up |
| Claude model ids | `claude-fable-5-2`, `claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5`; no `temperature` |
| Free paths | Gemini free tier (`gemini-3.6-flash`) and Ollama (`qwen3:8b`) |
| Keys and settings | Keys in `.env`, model names and provider chain in `config.toml` |
| Two API shapes | Messages API (Claude) and OpenAI-compatible (Gemini, Ollama, vLLM) |
| Messages loop | Append assistant content, then one user message of `tool_result` blocks |
| `stop_reason` | `end_turn` answer, `tool_use` run tools, `refusal` and `max_tokens` handle separately |
| Tool runner | `beta_tool` plus `client.beta.messages.tool_runner` replaces the loop |
| Thinking and caching | `thinking={"type": "adaptive"}`; `cache_control` on a long stable prefix |
| LangChain | `init_chat_model` per provider, `create_agent` for the standard loop |
| LangGraph | `StateGraph`, checkpointer plus `thread_id`, `interrupt` and `Command(resume=...)` |
| Google ADK | `Agent` plus `Runner` plus session service; `LiteLlm` for non-Gemini models |
| Claude Agent SDK | `query`, `@tool` plus in-process MCP, `allowed_tools`, `can_use_tool` |
| Resilience | Retry transient errors with backoff, fall back down a chain, log the provider |
| Testing | Scripted transport, recorded replies, small live set with tool-call checks |

### Practice

::: try
**1. Free path.** Set up `config.toml` and `.env` for the router with `chain = ["gemini", "local"]`. Break the Gemini key on purpose and confirm the answer comes from the local entry, then print which provider answered.
:::

?? A solution to 1
Remove or blank `GOOGLE_API_KEY`. `run_openai` raises `RuntimeError("GOOGLE_API_KEY is not set")`, the router records it and moves on, and `ask` returns `("local", "...")`. Print the first element of the tuple to see the provider. With Ollama stopped as well, the `RuntimeError` lists both errors, which is the message you want in logs.

::: try
**2. Add a tool.** Add `list_tables()` to `ops.py` that returns the table names in the DuckDB file, and make it available in the hand-written loop, the router and LangChain without writing a second schema.
:::

?? A solution to 2
```python
def list_tables() -> str:
    """List the tables in the ops database."""
    con = duckdb.connect(str(DB_PATH), read_only=True)
    try:
        return ", ".join(r[0] for r in con.execute("SHOW TABLES").fetchall())
    finally:
        con.close()

TOOLS = [count_rows, run_sql, lookup_runbook, list_tables]
```
LangChain, ADK and the router read `ops.TOOLS` and the docstring. The router's `schemas()` builds a schema from the signature (no parameters here, so an empty properties object). In `claude_loop.py` add one dictionary to `TOOLS`; `DISPATCH` picks the function up from `ops.TOOLS` automatically.

::: try
**3. Approval for writes.** Add a tool `requeue_job(pipeline)` that would restart a pipeline. Put it behind approval in the LangGraph version and write a test that proves it does not run without a `"yes"`.
:::

?? A solution to 3
Add `"requeue_job"` to `NEEDS_APPROVAL`. In the test, build the graph with a scripted model that calls `requeue_job`, invoke it, and assert the result has `__interrupt__` and that a counter in the stub tool is still zero. Then resume with `Command(resume="no")` and assert the counter is still zero and the message list holds the rejection `ToolMessage`. Resume with `"yes"` in a second test and assert the counter is one.

::: try
**4. Cost guard.** Add a token budget to the hand-written loop that raises an error when the total of `usage.input_tokens + usage.output_tokens` over all turns passes a limit from `config.toml`.
:::

?? A solution to 4
Keep `used = 0` before the loop, then after each reply do `used += reply.usage.input_tokens + reply.usage.output_tokens` and `if used > BUDGET: raise RuntimeError(f"token budget exceeded: {used}")`. Test it with the scripted transport by returning large `usage` numbers in the first reply.

### What comes next

The next section, [Agent project blueprints across domains](#projects), turns this toolkit into nine complete projects, each with an architecture, a build plan, the core code on a real model with a free path, guardrails, an evaluation plan and deployment notes.
