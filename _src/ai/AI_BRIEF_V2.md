# Addendum to AI_BRIEF.md: three new sections with REAL model code

Read `AI_BRIEF.md` first (format, quality rules, checks) and calibrate on one finished section, `course/frameworks.md` (skim intro and one topic). This addendum changes only what is listed here. New sections: `realmodels`, `projects`, `roles` (see `python3 skel.py <sid>`; topic titles must match exactly). Do not edit other files, do not run `build.py`, do not commit.

## Real model code (the user's request)

The earlier sections use a mock model. In these sections show the **actual model and framework code**:
- Claude through the Anthropic SDK (`anthropic` 2.14: Messages API, `tools`, `tool_use`/`tool_result`, tool runner, streaming, structured output, prompt caching). Current model ids: Opus 5.5 `claude-opus-5-5`, Sonnet 5.5 `claude-sonnet-5-5`, Haiku 5.5 `claude-haiku-5-5`. No `temperature`; check `stop_reason == "refusal"`; thinking is `thinking={"type":"adaptive"}`, never `budget_tokens`.
- LangChain 1.x and LangGraph 1.x (`langchain-anthropic`, `langchain-google-genai`, `langchain-ollama`, `create_agent`, `StateGraph`, checkpointers, `interrupt`), Google ADK 2.x (Gemini native, other models through LiteLLM), Claude Agent SDK (`claude-agent-sdk` 0.2.x), OpenAI-compatible endpoints for Ollama/vLLM.
- Free options the reader actually has: Gemini free tier (`gemini-3.6-flash`, `gemini-3.5-flash-lite`, embeddings `gemini-embedding-2`) and local Ollama (`qwen3:8b`). Many readers cannot pay for Claude, so every project must run end to end on a free model by changing one config line, and say so. Keys live in `.env`, model names and settings in `config.toml` (the practice folder `/Users/dheemanth/Desktop/code/agentic_ai` has `common/llm.py` with `ask()`, `chat_model()`, `embed()`, and `config.toml`; mirror that pattern in the text: `from common.llm import ...`).

Verification (no paid calls): packages are in `/Users/dheemanth/Desktop/code/agentic_ai/.venv` (anthropic 2.14.0, langchain 1.5.2, langchain-anthropic 1.9.1, langgraph 1.2.24, google-adk 2.15.1, claude-agent-sdk 0.2.189, litellm, langchain-google-genai, langchain-ollama). For EVERY framework snippet: import every name, construct the objects with a fake or dummy key where possible (compile a LangGraph graph with a fake chat model, define an ADK `Agent`, build tool schemas, create the SDK client), and run what needs no network. A live Gemini call is allowed at most a few times in total (key is in that folder's `.env`; read it only via `common.config`, never print it) to confirm one end-to-end example. Never print keys. State package versions in the text.

## Pictures (the user's request)

Each topic should have a diagram where it helps: aim for 4 to 6 new figures per section in `figs/<sid>.js` (architecture, sequence, state machine, data flow, comparison). Projects: one architecture diagram and one "how a request flows" or "build order" diagram per project where it fits. Use the existing helpers, render every figure in light and dark mode with headless Chrome, fix clipped or overlapping text. Reuse existing figure keys with `[[fig:key]]` when a figure already exists in `figs/` (do not redraw it).

## Reuse and cost

Do not re-teach what other sections cover: link to them (`#tools`, `#mcp`, `#patterns`, `#memory`, `#multiagent`, `#frameworks`, `#platforms`, `#dataagents`, `#eval`, `#production`, `#interview`, glossary `#glossary`). Prefer assembling answers from material already in those sections plus new, working code. Read each input once, write the file in 3 or 4 appends, run code in one batch, render figures once, run linkcheck once.

## Section-specific

- `realmodels`: 6 topics, 6,000 to 7,500 words. One running agent (a small "ops assistant" with two or three tools: get a file/row count, run a read-only SQL query on a tiny DuckDB table, look up a runbook) built the same way in each framework so the reader compares them side by side; a comparison table at the end of the group. Include provider-agnostic helper code and fallbacks/retries.
- `projects`: 9 topics (one per project), 900 to 1,300 words each, about 9,000 to 11,000 words total. Each project: goal and users, architecture diagram, tech stack (open source first, free model path, Claude/Gemini/ADK/LangGraph variants), step-by-step build plan with a repository layout, the core code (real model, short, runnable where possible: at least the tool definitions and the agent loop or graph), guardrails and failure modes, an evaluation plan with sample test cases, deployment and cost notes, and "extend it" ideas. Safe by design: read-only access by default, human approval for side effects, no real credentials.
- `roles`: 6 topics, 5,500 to 7,000 words. Role definitions grounded in how job posts and teams describe them (stay general, do not claim specifics of a named company's internal process), skills matrix by level, a 12-week learning path that maps to course sections by `#id`, discovery and scoping templates (a one-page agent project brief, success metrics, risk register), customer rollout checklist, portfolio guidance, and three worked case studies (invented but realistic, labelled as examples) with diagrams.

Plain English, no em dashes, no hype. Report back in under 100 words: topics, words, figures, what code was run or construct-checked, anything unverified.

## Format reminders learned the hard way
- A `[[fig:key]]` tag must be on a line of its own with blank lines around it. Written at the end of a sentence it shows as raw text.
- AWS and Microsoft documentation links are allowed in this course (Bedrock, AgentCore and Foundry are topics). Microsoft's product is now called "Microsoft Foundry" (formerly Azure AI Foundry).

## Code tabs

To show the same example in several frameworks, use a `tabs` block (the reader's choice is remembered and applies to every tab group on the page with that label):

```
::: tabs
@@ Claude SDK
Optional intro line.

(fenced python code)
@@ LangGraph
(fenced python code)
:::
```

Each `@@ Label` line starts a panel; any normal markdown works inside. At least 2 tabs, non-empty labels, closing `:::`. Use these label names exactly: `Claude SDK`, `Claude Agent SDK`, `LangGraph`, `Google ADK`, `OpenAI Agents SDK`, `CrewAI`, `PydanticAI`, `Microsoft Agent Framework`. The saved choice is in `localStorage` key `agentic.codeTab`. `decheck.py` enforces the structure.

## Glossary

The glossary is part of `agentic-ai-guide.html` (`#glossary`, sections `#gloss-<category>`), built by `build.py` from `glossary/*.md` and `gloss_order.json`. Learn-more links are written as `agentic-ai-guide.html#sid:g.t` and are rewritten to in-page links at build time.
