# Agentic AI course audit and improvement plan

Audit date: 2026-12-21. Scope: `course/*.md` (15 sections, 255,728 words), `glossary/*.md`, `skeleton.json`. No course files were edited.

How the facts were checked: Claude platform pages (`platform.claude.com/docs`) fetched on this date (models overview, tool use overview and tool reference, thinking, effort, rate limits, context editing, Managed Agents overview); MCP versioning page; A2A site; PyPI JSON for current package versions. The `claude-platform` docs MCP server was refused in this session, so WebFetch was used instead. Anything not fetched is marked "not verified" below rather than guessed.

## 0. Summary

- Strong already: tool-use mechanics, MCP (spec 2026-07-28 matches the official versioning page), A2A 1.0, LangGraph/ADK/Agents SDK/MS Agent Framework, memory and RAG, multi-agent, OpenTelemetry tracing, production reliability, Claude basics with real code (realmodels).
- Biggest gaps: Claude platform features beyond the basics (Managed Agents, Files API, Batch API detail, usage/cost API, Claude Code plugins/headless, advisor tool, bash and text-editor tools, third-party clouds), the non-Anthropic provider ecosystem (OpenAI Responses/Realtime/Codex details, gateways and inference providers), AWS agent products, coding-agent and sandbox products, eval tools and benchmarks, voice, fine-tuning, low-code builders.
- Counts (see section 1): 53 NONE, 30 MENTION, 52 PARAGRAPH, 65 FULL TOPIC out of 200 items.
- Wrong or stale statements found: 10, plus 1 addition that is not an error (section 2.1, rows 1-8, 10, 11 stale; row 9 is an addition). None break the logic of an example; most are "a newer tool version or model exists" or "the pin is old".
- Code: about 200 Python blocks in the 12 original sections; only a handful call a real Claude model (section 3).

## 1. Coverage matrix

Depth is computed by script (`scratchpad/cov.py`): grep of regexes over `course/*.md` and `glossary/*.md`. NONE = no hit. MENTION = 1 to 3 hits in one place. PARAGRAPH = several hits or a bold paragraph. FULL TOPIC = a topic or sub-heading, or 15+ hits in one section. I corrected the rows where a loose regex gave a false hit (noted in the Depth column). "Course sections" shows section id:hit count for the top 5 sections; "Glossary" is the hit count over all glossary files. Matching is case-sensitive for names, so spelling variants may be undercounted by a few. Caveats: `Batch API` is a bold paragraph in `foundations` (treat as PARAGRAPH); `bash tool` and `text editor tool` appear only as plain words in `tools.md:192` (MENTION, no tool type string, no code); `MCP prompts` is one line.

### 1.1 Full matrix

| Group | Item | Course sections (hits) | Glossary | Depth |
|---|---|---|---|---|
| Anthropic | Messages API | realmodels:14, foundations:10, interview:9, tools:7, frameworks:5 | 0 | PARAGRAPH |
| Anthropic | tool use client tools | tools:58, interview:57, foundations:43, realmodels:34, memory:27 | 6 | FULL TOPIC |
| Anthropic | server tool web search | tools:6 | 0 | PARAGRAPH |
| Anthropic | server tool web fetch | tools:2 | 0 | MENTION |
| Anthropic | server tool code execution | tools:13 | 0 | PARAGRAPH |
| Anthropic | memory tool | memory:18 | 2 | FULL TOPIC |
| Anthropic | bash tool | - | 0 | NONE |
| Anthropic | text editor tool | - | 0 | NONE |
| Anthropic | computer use tool | tools:15, projects:2, eval:1 | 1 | FULL TOPIC |
| Anthropic | tool search tool | production:2, tools:2 | 1 | PARAGRAPH |
| Anthropic | programmatic tool calling | tools:5 | 0 | PARAGRAPH |
| Anthropic | structured outputs | patterns:12, foundations:10, frameworks:9, production:5, projects:4 | 6 | PARAGRAPH |
| Anthropic | extended thinking | foundations:6, interview:1, patterns:1, tools:1 | 4 | PARAGRAPH (within 'Reasoning models' topic) |
| Anthropic | adaptive thinking | realmodels:4, foundations:3, production:3 | 2 | PARAGRAPH |
| Anthropic | prompt caching | realmodels:8, foundations:7, production:7, memory:6, patterns:2 | 1 | PARAGRAPH |
| Anthropic | Batch API | foundations:1 | 1 | MENTION |
| Anthropic | Files API | - | 0 | NONE |
| Anthropic | citations | tools:17, memory:15, projects:7, interview:3, dataagents:1 | 2 | FULL TOPIC |
| Anthropic | context editing | memory:10 | 0 | FULL TOPIC |
| Anthropic | compaction | memory:30, frameworks:5, production:2, foundations:1, interview:1 | 4 | FULL TOPIC |
| Anthropic | MCP connector | frameworks:2, mcp:2, realmodels:2 | 0 | PARAGRAPH |
| Anthropic | Agent Skills | mcp:18, frameworks:1 | 3 | PARAGRAPH |
| Anthropic | Managed Agents | - | 0 | NONE |
| Anthropic | Managed Agents vaults/outcomes/environments | platforms:8, production:5, interview:3, tools:3, dataagents:2 | 0 | NONE (hits were Vault secrets / generic 'outcomes') |
| Anthropic | Claude Agent SDK | frameworks:30, realmodels:21, multiagent:12, projects:8, tools:6 | 10 | FULL TOPIC |
| Anthropic | Claude Code | frameworks:10, realmodels:6, mcp:4, multiagent:3, projects:2 | 4 | PARAGRAPH |
| Anthropic | Claude Code hooks | frameworks:16, interview:2, realmodels:2, platforms:1, tools:1 | 2 | PARAGRAPH |
| Anthropic | Claude Code subagents | multiagent:49, frameworks:5, interview:4 | 2 | PARAGRAPH |
| Anthropic | Claude Code slash commands | mcp:2 | 1 | MENTION |
| Anthropic | Claude Code plugins | - | 0 | NONE |
| Anthropic | Claude Code headless | frameworks:1 | 0 | MENTION |
| Anthropic | Bedrock | realmodels:2 | 0 | MENTION |
| Anthropic | Vertex AI | memory:4, frameworks:3, platforms:3, realmodels:2, eval:1 | 3 | PARAGRAPH |
| Anthropic | Microsoft Foundry (Claude) | frameworks:2 | 0 | MENTION |
| Anthropic | rate limits | foundations:22, platforms:11, production:9, realmodels:8, patterns:4 | 1 | FULL TOPIC |
| Anthropic | usage and cost API | - | 0 | NONE |
| Anthropic | model lifecycle/deprecations | mcp:11, dataagents:5, patterns:4, frameworks:3, interview:1 | 3 | PARAGRAPH |
| OpenAI | Responses API | tools:4, foundations:2, frameworks:2 | 1 | FULL TOPIC |
| OpenAI | Agents SDK | frameworks:27, multiagent:18, tools:12, mcp:5, interview:2 | 5 | FULL TOPIC |
| OpenAI | Realtime API | frameworks:1 | 0 | MENTION |
| OpenAI | function calling | foundations:4, interview:4, patterns:4, roles:4, tools:4 | 12 | FULL TOPIC |
| OpenAI | structured outputs (OpenAI) | eval:4, foundations:3, tools:2, frameworks:1, production:1 | 0 | PARAGRAPH |
| OpenAI | Codex | foundations:1 | 0 | MENTION |
| Google | Gemini API | realmodels:33, projects:11, platforms:8, frameworks:6, interview:5 | 4 | FULL TOPIC |
| Google | ADK | frameworks:43, patterns:35, realmodels:27, memory:23, multiagent:23 | 16 | FULL TOPIC |
| Google | A2A | mcp:49, interview:8, multiagent:8, frameworks:4, eval:1 | 14 | FULL TOPIC |
| Google | Gemini Enterprise Agent Platform/Agent Runtime | platforms:34, frameworks:11, interview:10, memory:10, production:5 | 13 | FULL TOPIC |
| Google | Genkit | - | 0 | NONE |
| Microsoft | Microsoft Agent Framework | frameworks:28, multiagent:1 | 7 | FULL TOPIC |
| Microsoft | AutoGen | frameworks:16, multiagent:3 | 7 | FULL TOPIC |
| Microsoft | Semantic Kernel | frameworks:11 | 7 | FULL TOPIC |
| Microsoft | Copilot Studio | - | 0 | NONE |
| Microsoft | Azure AI Foundry | frameworks:2 | 0 | MENTION |
| AWS | Strands Agents | - | 0 | NONE |
| AWS | Bedrock AgentCore | - | 0 | NONE |
| AWS | Bedrock Agents | - | 0 | NONE |
| Frameworks | LangChain | frameworks:29, realmodels:19, memory:8, multiagent:8, projects:7 | 5 | FULL TOPIC |
| Frameworks | LangGraph | frameworks:55, memory:20, multiagent:20, patterns:19, realmodels:17 | 16 | FULL TOPIC |
| Frameworks | LangSmith | eval:10, frameworks:1 | 1 | PARAGRAPH |
| Frameworks | LlamaIndex | frameworks:17, platforms:2, eval:1, mcp:1, multiagent:1 | 4 | FULL TOPIC |
| Frameworks | CrewAI | frameworks:20, multiagent:6, platforms:2 | 2 | FULL TOPIC |
| Frameworks | Pydantic AI | frameworks:29, eval:1, foundations:1, interview:1, multiagent:1 | 4 | FULL TOPIC |
| Frameworks | DSPy | frameworks:29, eval:1, foundations:1, multiagent:1 | 4 | FULL TOPIC |
| Frameworks | Haystack | - | 0 | NONE |
| Frameworks | smolagents | - | 0 | NONE |
| Frameworks | Mastra | - | 0 | NONE |
| Frameworks | Vercel AI SDK | multiagent:1 | 0 | MENTION |
| Frameworks | OpenHands | eval:1 | 0 | MENTION |
| Frameworks | Letta | memory:5 | 0 | PARAGRAPH |
| Frameworks | Mem0 | memory:16 | 1 | FULL TOPIC |
| Frameworks | Zep | memory:2 | 0 | MENTION |
| Frameworks | Agno | - | 0 | NONE |
| Frameworks | Atomic Agents | - | 0 | NONE |
| Frameworks | Instructor | - | 0 | NONE |
| Frameworks | Outlines | - | 0 | NONE |
| Frameworks | Guidance | foundations:4, production:3, tools:3, frameworks:2, memory:2 | 2 | NONE (word 'guidance' only) |
| Protocols | MCP tools | mcp:180, interview:19, frameworks:18, dataagents:12, tools:12 | 76 | FULL TOPIC |
| Protocols | MCP resources | mcp:35, tools:12, dataagents:11, frameworks:11, memory:11 | 12 | FULL TOPIC |
| Protocols | MCP prompts | mcp:1 | 1 | MENTION |
| Protocols | MCP sampling | eval:12, foundations:8, mcp:5, roles:2, interview:1 | 12 | MENTION (mcp:5; other hits are trace/token sampling) |
| Protocols | MCP elicitation | mcp:16 | 8 | FULL TOPIC |
| Protocols | MCP roots | mcp:4, interview:1, multiagent:1 | 0 | PARAGRAPH |
| Protocols | MCP auth (OAuth) | mcp:15, production:8, platforms:5, tools:1 | 6 | FULL TOPIC |
| Protocols | MCP registry | platforms:7, interview:6, mcp:6, memory:1, tools:1 | 1 | PARAGRAPH |
| Protocols | MCP spec version | mcp:56, patterns:50, dataagents:28, tools:14, eval:11 | 8 | FULL TOPIC (2026-07-28 covered) |
| Protocols | AP2 | - | 0 | NONE |
| Protocols | AG-UI | production:2 | 1 | MENTION |
| Protocols | ACP | - | 1 | MENTION (glossary only) |
| Protocols | llms.txt | - | 0 | NONE |
| Protocols | OpenAPI | mcp:26 | 7 | FULL TOPIC |
| Obs/Evals | Langfuse | eval:26, interview:8, frameworks:7, platforms:3, dataagents:2 | 2 | FULL TOPIC |
| Obs/Evals | Arize Phoenix | eval:34, frameworks:10, interview:3, dataagents:2, platforms:2 | 3 | FULL TOPIC |
| Obs/Evals | OpenTelemetry GenAI | eval:128, frameworks:10, platforms:6, interview:5, mcp:4 | 11 | FULL TOPIC |
| Obs/Evals | Braintrust | - | 0 | NONE |
| Obs/Evals | W&B Weave | - | 0 | NONE |
| Obs/Evals | promptfoo | - | 0 | NONE |
| Obs/Evals | DeepEval | - | 0 | NONE |
| Obs/Evals | Ragas | memory:2, projects:1 | 0 | MENTION |
| Obs/Evals | Inspect (UK AISI) | - | 0 | NONE |
| Obs/Evals | OpenAI Evals | - | 0 | NONE |
| Obs/Evals | LLM-as-judge | eval:4, interview:2, patterns:2, multiagent:1 | 5 | FULL TOPIC |
| Obs/Evals | SWE-bench | eval:11, projects:2 | 2 | PARAGRAPH |
| Obs/Evals | tau-bench | eval:18 | 1 | PARAGRAPH |
| Obs/Evals | GAIA | eval:3 | 1 | PARAGRAPH |
| Obs/Evals | BFCL | eval:4, tools:2 | 2 | PARAGRAPH |
| Obs/Evals | AgentBench | eval:1 | 0 | MENTION |
| Obs/Evals | WebArena | eval:3, projects:2, tools:2 | 2 | PARAGRAPH |
| Security | NeMo Guardrails | production:9 | 2 | PARAGRAPH |
| Security | Llama Guard | production:20, interview:1 | 3 | FULL TOPIC |
| Security | Guardrails AI | production:14 | 1 | PARAGRAPH |
| Security | Lakera | - | 0 | NONE |
| Security | prompt injection | production:10, mcp:6, interview:4, memory:4, roles:3 | 5 | PARAGRAPH |
| Security | OWASP LLM Top 10 | production:4, projects:3, roles:2, tools:2, dataagents:1 | 3 | PARAGRAPH |
| Security | E2B | - | 0 | NONE |
| Security | Modal | - | 0 | NONE |
| Security | Daytona | - | 0 | NONE |
| Security | gVisor | tools:10, projects:1 | 2 | PARAGRAPH |
| Security | Firecracker | tools:3, projects:1 | 1 | PARAGRAPH |
| Security | Vault secrets | platforms:25, production:10, mcp:6, interview:5, eval:3 | 1 | PARAGRAPH |
| Serving | vLLM | platforms:60, frameworks:28, interview:27, tools:18, production:17 | 28 | FULL TOPIC |
| Serving | SGLang | platforms:4 | 3 | PARAGRAPH |
| Serving | TGI | platforms:9, frameworks:2, interview:2, tools:2 | 20 | FULL TOPIC |
| Serving | Ollama | frameworks:38, realmodels:24, foundations:15, memory:15, platforms:15 | 25 | FULL TOPIC |
| Serving | llama.cpp | platforms:9, interview:3, tools:2 | 2 | PARAGRAPH |
| Serving | LM Studio | - | 0 | NONE |
| Serving | LiteLLM | platforms:26, realmodels:11, interview:7, production:5, frameworks:3 | 4 | FULL TOPIC |
| Serving | OpenRouter | - | 0 | NONE |
| Serving | Together | memory:1 | 0 | MENTION |
| Serving | Fireworks | - | 0 | NONE |
| Serving | Groq | - | 0 | NONE |
| Serving | NVIDIA NIM | - | 0 | NONE |
| Serving | Hugging Face | platforms:4, foundations:1, memory:1, tools:1 | 1 | PARAGRAPH |
| Models | Claude | realmodels:54, frameworks:41, tools:37, foundations:19, memory:17 | 24 | FULL TOPIC |
| Models | Gemini | realmodels:33, projects:11, platforms:8, frameworks:6, interview:5 | 4 | FULL TOPIC |
| Models | GPT | eval:3, platforms:3 | 1 | MENTION |
| Models | Llama | production:25, frameworks:18, platforms:11, foundations:2, eval:1 | 8 | FULL TOPIC |
| Models | Qwen | foundations:9, platforms:8 | 1 | FULL TOPIC |
| Models | Mistral | foundations:2, platforms:2 | 0 | PARAGRAPH |
| Models | DeepSeek | foundations:3, platforms:2 | 1 | PARAGRAPH |
| Models | Gemma | platforms:4, foundations:2 | 1 | PARAGRAPH |
| Models | gpt-oss | platforms:3 | 1 | PARAGRAPH |
| Models | reasoning models | foundations:15, dataagents:3, interview:2, patterns:1 | 1 | FULL TOPIC |
| Vectors | pgvector | memory:38, dataagents:12, interview:9, projects:5, tools:4 | 9 | FULL TOPIC |
| Vectors | Qdrant | memory:33, interview:5, dataagents:1, frameworks:1, tools:1 | 7 | FULL TOPIC |
| Vectors | Milvus | memory:21, interview:3 | 6 | FULL TOPIC |
| Vectors | Weaviate | - | 0 | NONE |
| Vectors | Chroma | memory:2 | 0 | MENTION |
| Vectors | OpenSearch | memory:17, interview:3, dataagents:2, projects:1, tools:1 | 6 | FULL TOPIC |
| Vectors | Pinecone | - | 0 | NONE |
| Vectors | LanceDB | - | 0 | NONE |
| Vectors | FAISS | - | 0 | NONE |
| Vectors | Voyage | memory:1 | 0 | MENTION |
| Vectors | Cohere | memory:1 | 0 | MENTION |
| Vectors | BGE | memory:4 | 0 | PARAGRAPH |
| Vectors | rerankers | memory:43, interview:3, projects:2, dataagents:1, tools:1 | 8 | FULL TOPIC |
| Browser | Playwright | projects:8, tools:4 | 1 | PARAGRAPH |
| Browser | Browserbase | - | 0 | NONE |
| Browser | browser-use | tools:1 | 0 | MENTION |
| Browser | Stagehand | - | 0 | NONE |
| Browser | computer use | tools:18, projects:2, eval:1 | 6 | FULL TOPIC |
| Coding | Claude Code | frameworks:10, realmodels:6, mcp:4, multiagent:3, projects:2 | 4 | PARAGRAPH |
| Coding | Codex CLI | foundations:1 | 0 | MENTION |
| Coding | Cursor | - | 0 | NONE |
| Coding | Copilot agent | - | 0 | NONE |
| Coding | Aider | - | 0 | NONE |
| Coding | Cline | - | 0 | NONE |
| Coding | OpenHands | eval:1 | 0 | MENTION |
| Coding | SWE-agent | projects:2, tools:2, eval:1 | 0 | PARAGRAPH |
| Workflow | Temporal | production:25, interview:7, memory:3, frameworks:1, patterns:1 | 2 | FULL TOPIC |
| Workflow | Airflow | dataagents:20, interview:17, production:9, frameworks:8, multiagent:7 | 1 | FULL TOPIC |
| Workflow | Prefect | mcp:1 | 0 | MENTION |
| Workflow | Dagster | frameworks:1, production:1 | 0 | MENTION |
| Workflow | n8n | - | 0 | NONE |
| Workflow | Dify | - | 0 | NONE |
| Workflow | Flowise | - | 0 | NONE |
| Workflow | Langflow | - | 0 | NONE |
| Workflow | Zapier | - | 0 | NONE |
| Topics | context engineering | memory:6, roles:6, foundations:3, interview:3, multiagent:1 | 2 | PARAGRAPH |
| Topics | long-term memory | memory:11, production:4, multiagent:1, platforms:1 | 3 | PARAGRAPH |
| Topics | agentic RAG | memory:9, interview:3 | 0 | PARAGRAPH |
| Topics | GraphRAG | memory:23, interview:1 | 7 | FULL TOPIC |
| Topics | planning | patterns:55, multiagent:5, production:5, projects:4, mcp:3 | 4 | FULL TOPIC |
| Topics | reflection | patterns:40, memory:3, interview:2, projects:2, frameworks:1 | 1 | FULL TOPIC |
| Topics | multi-agent patterns | multiagent:153, interview:24, frameworks:17, projects:5, patterns:3 | 2 | FULL TOPIC |
| Topics | human-in-the-loop | frameworks:11, patterns:8, realmodels:7, projects:6, production:3 | 1 | FULL TOPIC (patterns topic) |
| Topics | voice agents | frameworks:2 | 0 | MENTION |
| Topics | multimodal agents | mcp:8, projects:5, platforms:3, interview:2, patterns:2 | 6 | FULL TOPIC |
| Topics | fine-tuning for tool use | memory:3, production:3, foundations:2, frameworks:2, patterns:2 | 2 | PARAGRAPH |
| Topics | distillation | dataagents:1 | 1 | MENTION |
| Topics | cost control | platforms:30, memory:27, production:27, multiagent:23, eval:22 | 8 | FULL TOPIC |
| Topics | latency | eval:29, memory:18, interview:17, foundations:13, production:12 | 15 | FULL TOPIC |
| Topics | caching | platforms:48, memory:36, production:29, interview:10, realmodels:10 | 5 | FULL TOPIC |
| Topics | Docker | platforms:7, eval:3, tools:3, projects:2, frameworks:1 | 0 | PARAGRAPH |
| Topics | Kubernetes | platforms:48, eval:6, frameworks:5, interview:5, tools:5 | 4 | FULL TOPIC |
| Topics | serverless | platforms:17 | 2 | FULL TOPIC |
| Topics | identity/permissions for agents | platforms:11, interview:4, tools:4, dataagents:2, production:2 | 0 | FULL TOPIC (production topic) |
| Topics | audit logs | production:24, dataagents:19, multiagent:18, projects:14, interview:12 | 0 | PARAGRAPH |
| Topics | EU AI Act | production:6, dataagents:1, interview:1 | 6 | PARAGRAPH |
| Topics | agent payments | memory:30, realmodels:3, production:1, tools:1 | 0 | NONE (generic 'payments' in examples) |
| Topics | UX patterns for agents | production:3, interview:1 | 2 | PARAGRAPH (production 'Agent UX' topic) |

### Coverage summary by group (items at NONE or MENTION)

| Group | NONE | MENTION |
|---|---|---|
| Anthropic | Managed Agents (whole product), Files API, bash tool, text editor tool, Claude Code plugins, usage and cost API | Batch API, web fetch, Bedrock, Foundry, headless, slash commands |
| OpenAI | none | Realtime, Codex |
| Google/Microsoft/AWS | Genkit, Copilot Studio, Strands, AgentCore, Bedrock Agents | Azure AI Foundry |
| Frameworks | Haystack, smolagents, Mastra, Agno, Atomic Agents, Instructor, Outlines, Guidance | Vercel AI SDK, OpenHands, Zep |
| Protocols | AP2, llms.txt (ACP glossary only) | MCP prompts, MCP sampling, AG-UI |
| Evals | Braintrust, W&B Weave, promptfoo, DeepEval, Inspect, OpenAI Evals, GAIA | Ragas, AgentBench |
| Security | Lakera, E2B, Modal, Daytona | (gVisor and Firecracker are PARAGRAPH only, in tools) |
| Serving | LM Studio, OpenRouter, Fireworks, Groq, NVIDIA NIM | Together |
| Vectors | Weaviate, Pinecone, LanceDB, FAISS | Chroma, Voyage, Cohere |
| Browser/coding | Browserbase, Stagehand, Cursor, Copilot agent, Aider, Cline | browser-use, Codex CLI, OpenHands |
| Workflow | n8n, Dify, Flowise, Langflow, Zapier | Prefect, Dagster |
| Topics | agent payments | voice agents, distillation, fine-tuning for tool use (PARAGRAPH) |

Items I added to the list you gave: Advisor tool, async tools and the wait tool, effort and per-message effort, task budgets, fast mode, Claude Platform on AWS, Claude Managed Agents scheduled deployments and self-hosted sandboxes, MCP tunnels, the Models API capabilities object, `anthropic-version` header. All of these are NONE except effort (FULL, in foundations).

## 2. Anthropic accuracy and freshness check

Source of truth: pages listed in the headers above. Line numbers are in `course/`.

### 2.1 Statements that are wrong or stale

| # | File:line | Course says | Correct fact | Source |
|---|---|---|---|---|
| 1 | `realmodels.md:51` | "Anthropic's current line is Opus 5.5, Sonnet 5.5 and Haiku 5.5" | The current line also has Claude Fable 5.2 (`claude-fable-5-2`, $8 in / $40 out per MTok, adaptive thinking always on, default effort `high`), described as the model for demanding reasoning and long-horizon agentic work. Opus 5.5 is $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 from $0.10/$0.50, all 1M context, 128K max output. Mythos 5.x exists but is limited availability. | https://platform.claude.com/docs/en/models/overview |
| 2 | `foundations.md:1149` (also glossary `llm.md:171` context) | Link "Building with extended thinking" at `/build-with-claude/extended-thinking` | That page is now the deprecated manual `budget_tokens` mode. The main page is `/build-with-claude/thinking`; effort is `/build-with-claude/effort`. | https://platform.claude.com/docs/en/build-with-claude/thinking |
| 3 | `foundations.md:1132` and interview Q text using "extended thinking" | Uses "extended thinking" as the name of the current feature | Docs call the current feature "thinking" (adaptive). "Extended thinking" now means the old `type: "enabled"` plus `budget_tokens` mode, not accepted on later models. Rename the topic "Reasoning models and thinking". | same |
| 4 | `foundations.md:1040,1054` | Effort `low … max` | Correct values are `low`, `medium`, `high`, `xhigh`, `max`. Defaults differ per model: Opus 5.5 and Haiku 5.5 default `medium`; Sonnet 5.5 and Fable 5.2 default `high`. The course never says Opus 5.5 defaults to `medium`, which matters for cost sweeps. Also missing: per-message effort (cache-preserving) and `thinking: {"type":"between_tools"}` on Sonnet 5.5. | https://platform.claude.com/docs/en/build-with-claude/effort |
| 5 | `tools.md:1025,1036` | `web_search_20260209` "in the current docs" | `web_search_20260318` is newer (adds response-inclusion control); `20260209` and `20250305` stay available. Say "dated versions; use the newest your model supports". | https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-reference |
| 6 | `tools.md:1038` | `web_fetch_20250910` | Oldest of four versions. Newer: `web_fetch_20260209` (dynamic content filtering), `20260309` (cache bypass), `20260318`. | same |
| 7 | `tools.md:681,685,754,760` | Code execution versions `20250825` and `20260120` only | `code_execution_20260521` exists (discloses per-cell time limit). `allowed_callers` accepts both `code_execution_20260120` and `code_execution_20260521`. | same |
| 8 | `tools.md:192` | Server tools: "web search, web fetch and code execution" | Server tools also include the Advisor tool (`advisor_20260301`, beta header `advisor-tool-2026-03-01`), tool search, and the MCP connector (`mcp_toolset`, beta header `mcp-client-2026-11-21` or earlier). The wait tool and async tools (`wait_20261101`) are new client-side. | same |
| 9 | `tools.md:881` | Computer use: "current type `computer_toolset_20260801`, stable successor to `computer_20251124`" | Correct. But the docs list `computer_20250124` too, and the browser toolset `browser_toolset_20260801`; neither takes `strict`, `input_examples` or code-execution callers. Add these limits. (Course is right; this is an addition, not an error.) | same |
| 10 | `realmodels.md:35`, `memory.md:266,948`, `multiagent.md:628,853`, `projects.md:375`, `mcp.md:575`, `production.md:1259` | Pinned: anthropic 2.13.0/2.14.0, langchain 1.5.2, ADK 2.15, mcp 2.3.0 | Latest on PyPI today: anthropic 2.23.0, claude-agent-sdk 0.2.200, langchain 1.7.1, langgraph 1.3.5, google-adk 2.17.1, mcp 2.4.0, a2a-sdk 1.4.1, openai-agents 0.28.0, crewai 1.15.54, pydantic-ai 2.83.0, dspy 3.5.1, llama-index-core 0.14.26, agent-framework 1.29.0, strands-agents 1.70.0. "Checked with X" statements are honest, but re-run the examples and bump the pins in one pass. | https://pypi.org (JSON API) |
| 11 | `memory.md:235,250` | Context editing is beta, header `context-management-2025-06-27`; compaction `compact_20260112` | Header and `clear_tool_uses_20250919` confirmed. Missing: `clear_thinking_20251015` edit (list it first when combined), `clear_tool_inputs`, default trigger 100,000 tokens, and that the SDK-side `compaction_control` is deprecated (removed in Python SDK v1.0). Compaction status itself: not verified (page text beyond 100k chars not read). | https://platform.claude.com/docs/en/build-with-claude/context-editing |

### 2.2 Confirmed correct (no change)

- Model ids `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` and the $4/$20 price used in the cost example (`foundations.md:1352`).
- `thinking={"type":"adaptive"}` with `display: "summarized"`; `budget_tokens` described as the old mode.
- `memory_20250818` is client-side, GA, no beta header. Bash tool `bash_20250124` and text editor `text_editor_20250728` exist, but the course never uses them.
- Prompt caching multipliers in `production.md:1182,1194` (write 1.25 for the default TTL, read 0.10 on most models, lower on newer ones: docs say 5% on Opus 5.5 and Sonnet 5.5, 2.5% on Fable 5.2). Batch at 50%.
- Rate limit prose (`foundations.md:402`): per model, per tier, input and output tokens separately, `retry-after`. Missing detail worth adding: cache reads do not count toward ITPM; ramp limits (`ramp_limit_exceeded`); spend caps (Start $500, Build $1,000, Scale $200,000 per month) give a 429 with `enforced_spend_limit_reached` and no `retry-after`; Opus 5.5 at Start tier is 4,000 RPM, 2,000,000 ITPM, 400,000 OTPM. Managed Agents has its own limits: 300 create and 1,200 read requests per minute.
- MCP: current revision is 2026-07-28, stateless, every request carries `io.modelcontextprotocol/protocolVersion` in `_meta`, `server/discover` RPC; `initialize` handshake is the 2025-11-25-and-earlier model. Course matches (`mcp.md:5,52,63`). Source: https://modelcontextprotocol.io/specification/versioning
- A2A: v1.0 specification, Linux Foundation / AAIF, SDKs for Python, Go, Java, JavaScript, .NET, Rust. Course matches (`mcp.md:1068-1097`). Source: https://a2a-protocol.org/latest/
- LangGraph 1.x and ADK 2.x naming are right. Not verified in docs this pass: API names inside LangGraph (`interrupt`, `Command`) and ADK (`task`, `single_turn` modes) beyond the existence of the major versions.

### 2.3 Not verified (do not edit until checked)

`temperature` rejection on Claude 5.x (course says current models set sampling themselves; the models page did not state it); `output_config` structured-output JSON-schema shape; Agent Skills API beta header; Claude Code CLI flags and hook event names; Bedrock/Vertex model-id strings in `platforms.md:242`.

## 3. Code audit (12 original sections)

Method: Python fenced blocks counted per section. "Real SDK" = imports anthropic, openai, langchain*, langgraph, google.genai/adk, claude_agent_sdk, ollama, litellm, mcp, agents, crewai, pydantic_ai, dspy, llama_index, autogen, semantic_kernel. Many "real SDK" blocks in frameworks and multiagent still use a scripted fake chat model (`FakeModel(GenericFakeChatModel)`), so they run offline but do not call a model. "Mock" = block defines or uses `mock_*`, scripted or fake models without a real SDK import. "Other" = pure Python helpers (parsers, cost maths, graders).

| Section | Python blocks | Real SDK imports | of which Anthropic | Mock-model blocks | Other |
|---|---|---|---|---|---|
| foundations | 21 | 7 | 5 | 7 | 7 |
| tools | 18 | 7 | 5 | 2 | 9 |
| mcp | 15 | 6 (official mcp SDK) | 0 | 3 | 6 |
| patterns | 22 | 10 (mostly fake LangGraph models) | 0 | 9 | 3 |
| memory | 23 | 7 | 0 | 7 | 9 |
| multiagent | 21 | 9 | 1 | 4 | 8 |
| frameworks | 16 | 12 | 1 | 0 (but scripted fake models in `FakeModel` classes at `frameworks.md:191,325,424`) | 4 |
| platforms | 12 | 3 | 0 | 1 | 8 |
| dataagents | 16 | 0 | 0 | 3 | 13 |
| eval | 12 | 0 | 0 | 5 | 7 |
| production | 18 | 2 | 1 | 5 | 11 |
| interview | 11 | 2 | 1 | 5 | 4 |
| Total | 205 | 65 | 18 | 51 | 89 |

Reading: the mock-model helper appears 40+ times (`mock_model`, `mock_llm`, `mock_create`, `mock_judge`, `mock_summarize`, `ScriptedModel`). `realmodels.md` already holds the real Claude loop, tool runner, streaming, structured output, thinking and caching, plus a provider router with a Gemini free tier and Ollama path (`realmodels.md:708`). The plan below reuses that router so every conversion has a free path.

### 3.1 Top 10 examples to convert to real Claude code (keep existing logic)

Each keeps its own control flow and tests; only the model function changes. Pattern: `make_model(provider)` from `realmodels` returns a callable with the same signature as the mock; Claude = `anthropic` SDK, free path = Gemini `gemini-3.6-flash` or Ollama `qwen3:8b` through the OpenAI-compatible endpoint.

| # | Where | Mock now | Convert to |
|---|---|---|---|
| 1 | `foundations.md:333` (`mock_create`, Working with model APIs) | Fake `messages.create` | Real `client.messages.create` with `usage` logging and `stop_reason` check; keep the retry/backoff wrapper. |
| 2 | `foundations.md:669` (`mock_model`, agent loop) | Scripted observe-think-act loop | The same loop on `tools=[...]` with `tool_use`/`tool_result` blocks; keep the max-steps and stuck-detection logic. |
| 3 | `foundations.md:896` (structured outputs) | Mock JSON replies, retry on invalid | `output_config` JSON schema (verify shape first) with the validation-retry loop kept as the fallback for models without constrained decoding. |
| 4 | `patterns.md:252` (`mock_llm(prompt, model="small")`, routing) | Small/large mock | Haiku 5.5 classifier routes to Sonnet 5.5 or Opus 5.5; log cost per route using the pinned prices. |
| 5 | `patterns.md:591` (orchestrator-workers) | Mock planner and workers | Orchestrator on Opus 5.5 returns a JSON subtask list; workers on Haiku 5.5 run in parallel with `asyncio.gather`. |
| 6 | `patterns.md:936` (ReAct `mock_model`) | Scripted thought/action text | Native tool use with adaptive thinking (`display: "summarized"`) as the "thought"; keep the parser for the open-model path. |
| 7 | `memory.md:204` (`mock_summarize`, compaction) | String-slicing summary | Real summarisation call on Haiku 5.5, then the server-side `compact_20260112` / context-editing variant side by side (already in `memory.md:235-262` as a comment block: make it runnable). |
| 8 | `memory.md:1063` (`mock_model`, RAG generation) | Canned answer | Answer with the `search_result` content blocks or the citations feature so citations come back structured; keep the retrieval code. |
| 9 | `eval.md:390` (`mock_judge`) | Rule-based fake judge | LLM judge on a different model family than the agent under test, structured verdict, plus a kappa check against the human labels already in the example. |
| 10 | `dataagents.md:702` (`mock_model(messages, tools)`, text-to-SQL agent) | Scripted SQL steps | Claude tool loop with `run_sql` and `describe_table` against the same SQLite/DuckDB fixture; keep the read-only guard and row caps. |

Runners-up: `mcp.md:146` (client loop against the real MCP server using the Claude MCP connector as an alternative), `production.md:566` (guardrail with a Haiku classifier), `multiagent.md:527` (swap `FakeModel` for `init_chat_model`), `interview.md:207`.

## 4. Proposed plan

Rules: reuse and link, do not repeat. Every new fact is checked against the official page listed under the topic. Every code example has a Claude version and a free-model path (Gemini free tier or Ollama). Sizes are in words. Total new text is about 105,000 words: six new sections (about 83,000) plus two large additions and small additions.

### 4.1 Priority P1 (do first)

**P1-A. Fixes** (about 1 day, no new text): items 1 to 11 in section 2.1; re-pin versions; rerun examples; bump to Fable tier mention; fix thinking terminology; add effort defaults.

**P1-B. New section `claudeplatform`** (about 24,000 words). Depends on foundations, tools, mcp. Place after `mcp`.

**P1-C. Addition to `eval`: evaluation tools and benchmarks** (about 8,000 words, new group). Placed in `eval`.

**P1-D. Convert the 10 examples in 3.1** (about 6,000 words of change, mostly code).

### 4.2 Priority P2

**P2-A. New section `models`** (about 14,000 words), after `claudeplatform`.
**P2-B. New section `codingagents`** (about 12,000 words), after `platforms`.
**P2-C. New section `agentbuilders`** (about 14,000 words), after `frameworks`.
**P2-D. Addition to `memory`: vector stores, embeddings and rerankers** (about 5,000 words).

### 4.3 Priority P3

**P3-A. New section `multimodal`** (about 10,000 words), after `production`.
**P3-B. New section `tuning`** (about 9,000 words), after `eval` additions.
**P3-C. Small additions** (about 6,000 words total): AP2, AG-UI, ACP, llms.txt (new group in `mcp`); Lakera and a "secrets and sandboxes" note (in `production`); MCP prompts and sampling topic (in `mcp`); agent payments (in `production`).

### 4.4 Suggested section order after the plan

foundations, tools, mcp, **claudeplatform**, **models**, patterns, memory, multiagent, frameworks, **agentbuilders**, platforms, **codingagents**, dataagents, eval, production, **multimodal**, **tuning**, realmodels, projects, roles, interview.

Each depends only on sections to its left: `claudeplatform` uses foundations/tools/mcp; `models` uses foundations/tools and links to `claudeplatform` for comparison; `agentbuilders` uses frameworks and memory; `codingagents` uses tools (sandboxes), platforms and `claudeplatform` (Claude Code); `multimodal` uses models and production; `tuning` uses eval.

### 4.5 New section specs (same shape as `skeleton.json`)

Reference URLs below all resolved (HTTP 2xx/3xx) with `python3 linkcheck.py` on a scratch file of 160 URLs: 158 good; two failed and were replaced (Flowise docs host did not respond, use https://github.com/FlowiseAI/Flowise; the Sierra tau-bench blog 404s, use https://arxiv.org/abs/2406.12045 and https://github.com/sierra-research/tau-bench). A resolving link proves the page exists, not that the claim is correct: the writer must still read each page. Pages I read in full this pass are marked (read).

#### N1. `claudeplatform` — "The Claude platform for agent builders" (about 24,000 words, P1)

Part: "Claude and the model ecosystem" (new part, `spark`-style icon free to choose). Description: "Every Claude API feature an agent builder needs, with real code, plus Claude Managed Agents, the Agent SDK and Claude Code."

```json
{"part":["Claude and the model ecosystem","stream","Claude first, then every other model and provider an agent builder meets."],
 "id":"claudeplatform","t":"The Claude platform for agent builders",
 "d":"The Claude API and its agent features with real code, then Managed Agents, the Agent SDK and Claude Code.",
 "groups":[
 {"t":"The Messages API in depth","topics":[
  {"t":"Models, ids and the model lifecycle","sub":"Fable, Opus, Sonnet, Haiku tiers, pinned ids, context and output limits, pricing, deprecations and retirement dates, the Models API capabilities object, choosing a tier"},
  {"t":"Messages, blocks and stop reasons","sub":"content block types, stop_reason values including tool_use and refusal, streaming events, token counting, errors, the anthropic-version header, SDK retries"},
  {"t":"Thinking, effort and task budgets","sub":"adaptive thinking, thinking display, between_tools, effort levels and per-model defaults, per-message effort, fast mode, task budgets, cost of thinking"},
  {"t":"Prompt caching in practice","sub":"cache_control breakpoints, TTLs, prefix rules, tool and thinking interactions, reading usage fields, cache-aware rate limits, a measured before and after"},
  {"t":"Batch, Files and the usage and cost APIs","sub":"Message Batches, 50% discount, batch limits, Files API upload and reuse, usage and cost reporting, workspaces and spend limits, ramp limits and 429 handling"}]},
 {"t":"Tools and features Claude brings","topics":[
  {"t":"Client tools and the tool runner","sub":"tool definitions, strict tool use, tool_choice, parallel calls, input examples, the SDK tool runner, async tools and the wait tool"},
  {"t":"Server tools: search, fetch and code execution","sub":"web search and web fetch versions and filters, code execution container and files, citations and search results, pricing of server tools, which models accept which"},
  {"t":"Scaling tool use: tool search and programmatic tool calling","sub":"defer_loading, regex and BM25 search, allowed_callers, calling tools from code, token savings, cache interaction"},
  {"t":"Anthropic-schema client tools","sub":"memory, bash, text editor, computer use and browser use toolsets, what you must implement, safety limits, the advisor tool for executor and advisor pairs"},
  {"t":"Structured outputs, context editing and compaction","sub":"JSON schema outputs, tool result clearing, thinking block clearing, server-side compaction, the memory tool together with them"},
  {"t":"The MCP connector and Agent Skills","sub":"mcp_toolset and its beta header, remote servers from the Messages API, Agent Skills format and loading, when to use skills, MCP or tools"}]},
 {"t":"Managed Agents, the Agent SDK and Claude Code","topics":[
  {"t":"Claude Managed Agents","sub":"agents, environments, sessions and events, built-in tools, cloud and self-hosted sandboxes, scheduled deployments, rate limits, beta header, data retention limits, when to choose it over your own loop"},
  {"t":"The Claude Agent SDK","sub":"query and client APIs, tools and in-process MCP servers, permissions, hooks, subagents, sessions, cost and token tracking"},
  {"t":"Claude Code as an agent platform","sub":"settings and permissions, hooks, subagents, slash commands and skills, plugins and marketplaces, MCP servers, headless mode, CI use, the Agent SDK relation"},
  {"t":"Claude on Bedrock, Google Cloud, Microsoft Foundry and AWS","sub":"which platform serves which models and features, model id differences, beta feature gaps, Managed Agents on each, picking a platform and compliance"}]}]}
```

References (all resolve): Models https://platform.claude.com/docs/en/models/overview (read); Pricing https://platform.claude.com/docs/en/about-claude/pricing; Deprecations https://platform.claude.com/docs/en/about-claude/model-deprecations; Messages https://platform.claude.com/docs/en/build-with-claude/working-with-messages; Thinking https://platform.claude.com/docs/en/build-with-claude/thinking (read); Effort https://platform.claude.com/docs/en/build-with-claude/effort (read); Task budgets https://platform.claude.com/docs/en/build-with-claude/task-budgets; Fast mode https://platform.claude.com/docs/en/build-with-claude/fast-mode; Caching https://platform.claude.com/docs/en/build-with-claude/prompt-caching; Batch https://platform.claude.com/docs/en/build-with-claude/batch-processing; Files https://platform.claude.com/docs/en/build-with-claude/files; Rate limits https://platform.claude.com/docs/en/api/rate-limits (read) and https://platform.claude.com/docs/en/manage-claude/rate-limits-api; Errors https://platform.claude.com/docs/en/api/errors; Tool reference https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-reference (read); How tool use works .../tool-use/how-tool-use-works; Tool runner .../tool-use/tool-runner; Strict .../tool-use/strict-tool-use; Async .../tool-use/async-tools; Web search .../tool-use/web-search-tool; Web fetch .../tool-use/web-fetch-tool; Code execution .../tool-use/code-execution-tool; Tool search .../tool-use/tool-search-tool; Programmatic .../tool-use/programmatic-tool-calling; Memory .../tool-use/memory-tool; Bash .../tool-use/bash-tool; Text editor .../tool-use/text-editor-tool; Computer use .../tool-use/computer-use-tool; Browser use .../tool-use/browser-use-tool; Advisor .../tool-use/advisor-tool; Citations https://platform.claude.com/docs/en/build-with-claude/citations; Search results https://platform.claude.com/docs/en/build-with-claude/search-results; Structured outputs https://platform.claude.com/docs/en/build-with-claude/structured-outputs; Context editing https://platform.claude.com/docs/en/build-with-claude/context-editing (read); Compaction https://platform.claude.com/docs/en/build-with-claude/compaction; MCP connector https://platform.claude.com/docs/en/agents-and-tools/mcp-connector; Managed Agents https://platform.claude.com/docs/en/managed-agents/overview (read), /quickstart, /sessions, /tools, /choosing-an-environment, /self-hosted-sandboxes, /scheduled-deployments, /reference; Agent SDK https://code.claude.com/docs/en/agent-sdk/overview; Claude Code https://code.claude.com/docs/en/overview, /hooks, /sub-agents, /slash-commands, /plugins, /headless, /skills, /mcp; Agent Skills open spec https://agentskills.io/home; Platforms https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock, .../claude-in-microsoft-foundry, .../claude-platform-on-aws, .../claude-models-on-google-cloud/google-managed.

Open points to verify while writing (do not guess): vaults and outcomes in Managed Agents (not on the overview page; check the Managed Agents sub-pages before naming them), exact `output_config` structured-output shape, Skills beta header, Claude Code hook event names and CLI flags, per-model support for each server tool via the Models API `capabilities` object.

#### N2. `models` — "Other models and providers" (about 14,000 words, P2)

```json
{"part":["Claude and the model ecosystem","stream",""],"id":"models","t":"Other models and providers",
 "d":"OpenAI, Google and open-weight models for agents, and the gateways, hosted inference and local runtimes that serve them.",
 "groups":[
 {"t":"Proprietary model platforms","topics":[
  {"t":"OpenAI: Responses API, function calling and structured outputs","sub":"Responses versus Chat Completions, built-in tools, function calling and strict schemas, reasoning effort, Agents SDK relation, mapping each concept to Claude"},
  {"t":"OpenAI Realtime and Codex","sub":"Realtime API for voice agents, Codex CLI and cloud agent, AGENTS.md, what each is for and how it differs from Claude Code"},
  {"t":"Google Gemini API","sub":"function calling, structured output, grounding with Google Search, Live API, free tier limits, embeddings, ADK relation"},
  {"t":"Comparing tool calling across providers","sub":"schema dialects, parallel calls, tool result formats, streaming of arguments, reasoning round trips, a side by side adapter in Python"}]},
 {"t":"Open-weight models","topics":[
  {"t":"The open-weight families for agents","sub":"Llama, Qwen, Mistral, DeepSeek, Gemma, gpt-oss: sizes, licences, tool calling quality, reasoning variants, how to read model cards"},
  {"t":"Choosing a model for an agent step","sub":"capability, cost, latency, context, tool-calling reliability, evaluation on your own tasks, routing and fallback"}]},
 {"t":"Gateways, hosted inference and local runtimes","topics":[
  {"t":"Gateways: LiteLLM and OpenRouter","sub":"one API for many models, routing, fallbacks, budgets, keys, logging, what you lose by going through a gateway"},
  {"t":"Hosted open-model inference","sub":"Together, Fireworks, Groq, NVIDIA NIM and Hugging Face inference: what each offers, OpenAI-compatible endpoints, pricing models, data handling"},
  {"t":"Local runtimes beyond Ollama and vLLM","sub":"llama.cpp, LM Studio, SGLang and TGI: quantisation formats, structured decoding, tool-call parsers, when each fits, links to the platforms section"}]}]}
```

References: OpenAI https://platform.openai.com/docs/guides/migrate-to-responses, /function-calling, /structured-outputs, /realtime, https://openai.github.io/openai-agents-python/, https://developers.openai.com/codex; Gemini https://ai.google.dev/gemini-api/docs, /function-calling, /live; LiteLLM https://docs.litellm.ai/; OpenRouter https://openrouter.ai/docs; Together https://docs.together.ai/; Fireworks https://docs.fireworks.ai/; Groq https://console.groq.com/docs; NIM https://docs.nvidia.com/nim/; vLLM https://docs.vllm.ai/; SGLang https://docs.sglang.ai/; TGI https://huggingface.co/docs/text-generation-inference; llama.cpp https://github.com/ggml-org/llama.cpp; LM Studio https://lmstudio.ai/docs. Model-family facts (versions, licences) must come from each lab's model card on the day of writing; none was checked in this audit.

#### N3. `agentbuilders` — "More agent frameworks, cloud agent platforms and low-code builders" (about 14,000 words, P2)

```json
{"part":["Frameworks and platforms","prep",""],"id":"agentbuilders","t":"More frameworks, cloud agent platforms and low-code builders",
 "d":"The remaining agent frameworks, the managed agent products of AWS, Microsoft and Google, and low-code tools.",
 "groups":[
 {"t":"More code-first frameworks","topics":[
  {"t":"Vercel AI SDK and Mastra for TypeScript agents","sub":"tool loops in TypeScript, streaming to UIs, workflows, memory, evals, choosing TypeScript over Python"},
  {"t":"smolagents, Haystack and Agno","sub":"code agents, pipelines and components, lightweight multi-agent teams, how each compares with the frameworks already covered"},
  {"t":"Typed-output libraries: Instructor, Outlines and Guidance","sub":"validated structured output, constrained decoding, grammar-based generation, use with local models, comparison with provider structured outputs"},
  {"t":"Memory frameworks: Letta, Mem0 and Zep","sub":"memory blocks and archival memory, extraction and retrieval, temporal knowledge graphs, when to adopt one, links to the memory section"}]},
 {"t":"Cloud and vendor agent platforms","topics":[
  {"t":"AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents","sub":"Strands model-driven loop, AgentCore runtime, memory, identity, gateway and observability, how Bedrock Agents differs"},
  {"t":"Microsoft: Copilot Studio and Azure AI Foundry","sub":"low-code agents, Foundry agent service, links to Microsoft Agent Framework, Claude on Foundry"},
  {"t":"Google: Genkit and the agent platform in practice","sub":"Genkit flows and tools, relation to ADK, deploying to the managed runtime, when each fits"}]},
 {"t":"Low-code and workflow builders","topics":[
  {"t":"n8n, Dify, Flowise, Langflow and Zapier","sub":"visual agent builders, self-hosting, connectors, limits, security of shared credentials, when low-code beats code"},
  {"t":"Orchestrators for agent jobs: Prefect and Dagster beside Temporal and Airflow","sub":"scheduling agent runs, retries, assets, human approval, choosing among four orchestrators"}]}]}
```

References: https://strandsagents.com/latest/; https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/what-is-bedrock-agentcore.html; https://docs.aws.amazon.com/bedrock/latest/userguide/agents.html; https://learn.microsoft.com/en-us/microsoft-copilot-studio/; https://learn.microsoft.com/en-us/azure/ai-foundry/; https://genkit.dev/; https://ai-sdk.dev/docs; https://mastra.ai/docs; https://huggingface.co/docs/smolagents; https://docs.haystack.deepset.ai/docs/intro; https://docs.agno.com/; https://python.useinstructor.com/; https://dottxt-ai.github.io/outlines/; https://docs.letta.com/; https://docs.mem0.ai/; https://help.getzep.com/; https://docs.n8n.io/; https://docs.dify.ai/; https://github.com/FlowiseAI/Flowise; https://docs.langflow.org/; https://docs.temporal.io/. Atomic Agents and Guidance: find the official docs while writing (not checked here).

#### N4. `codingagents` — "Coding, browser and computer-use agents" (about 12,000 words, P2)

```json
{"part":["Frameworks and platforms","prep",""],"id":"codingagents","t":"Coding, browser and computer-use agents",
 "d":"How coding agents, browser agents and sandboxes work, and the products you will meet.",
 "groups":[
 {"t":"Coding agents","topics":[
  {"t":"Anatomy of a coding agent","sub":"repo map, search, edit tools, test loop, context handling, permissions, why agent-computer interface design matters"},
  {"t":"The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent","sub":"how each works, where it runs, extension points, rules files, licence and data handling, a feature table"},
  {"t":"Measuring coding agents","sub":"SWE-bench variants, contamination, cost per resolved task, internal task suites, links to the eval section"}]},
 {"t":"Sandboxes and browsers","topics":[
  {"t":"Sandboxes for agent code: E2B, Modal, Daytona, gVisor and Firecracker","sub":"isolation levels, start-up time, file and network policy, hosted versus self-hosted, secrets handling"},
  {"t":"Browser agents: Playwright, Browserbase, browser-use and Stagehand","sub":"DOM versus screenshot control, session handling, login and secrets, anti-bot limits, failure handling"},
  {"t":"Computer use with Claude","sub":"the computer and browser toolsets, the loop you implement, screenshots scaling, safety limits, prompt injection from pages"}]}]}
```

References: https://code.claude.com/docs/en/overview; https://developers.openai.com/codex; https://docs.cursor.com/; https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent; https://aider.chat/docs/; https://docs.cline.bot/; https://docs.all-hands.dev/; https://github.com/SWE-agent/SWE-agent; https://www.swebench.com/; https://e2b.dev/docs; https://modal.com/docs; https://www.daytona.io/docs; https://gvisor.dev/docs/; https://firecracker-microvm.github.io/; https://playwright.dev/docs/intro; https://docs.browserbase.com/; https://docs.browser-use.com/; https://docs.stagehand.dev/; https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool.

#### N5. `multimodal` — "Voice and multimodal agents" (about 10,000 words, P3)

```json
{"part":["Build real agents","stream",""],"id":"multimodal","t":"Voice and multimodal agents",
 "d":"Agents that hear, speak and see: voice pipelines, realtime APIs, documents, images and video.",
 "groups":[
 {"t":"Voice agents","topics":[
  {"t":"Voice agent architectures","sub":"speech to text, model, text to speech cascade versus speech-to-speech, turn taking, interruption, telephony"},
  {"t":"Realtime APIs and voice frameworks","sub":"OpenAI Realtime, Gemini Live API, LiveKit Agents, Pipecat, latency budgets, tool calls during a call"},
  {"t":"Testing and operating voice agents","sub":"latency metrics, scripted call tests, recording consent, handoff to humans"}]},
 {"t":"Vision and documents","topics":[
  {"t":"Images, PDFs and documents as inputs","sub":"Claude vision and PDF input, Files API reuse, Gemini multimodal input, extraction pipelines, citations on documents"},
  {"t":"Multimodal agent patterns","sub":"screenshot understanding, charts and tables, video, cost per image, evaluating multimodal outputs"}]}]}
```

References: https://platform.openai.com/docs/guides/realtime; https://ai.google.dev/gemini-api/docs/live; https://docs.livekit.io/agents/; https://docs.pipecat.ai/; https://platform.claude.com/docs/en/build-with-claude/files; https://platform.claude.com/docs/en/build-with-claude/citations. Claude vision and PDF pages: locate in the docs navigation first (not fetched here).

#### N6. `tuning` — "Fine-tuning, distillation and prompt optimisation for agents" (about 9,000 words, P3)

```json
{"part":["Quality, production and security","spark",""],"id":"tuning","t":"Fine-tuning, distillation and prompt optimisation for agents",
 "d":"When and how to improve a model or prompt for tool use, and when not to.",
 "groups":[
 {"t":"Improving the model","topics":[
  {"t":"When to fine-tune an agent model","sub":"prompt, retrieval or tuning decision, tool-call error analysis, data needed, cost, what providers allow"},
  {"t":"Fine-tuning for tool use with LoRA","sub":"building tool-call training data from traces, PEFT and TRL basics, evaluating before and after, serving adapters on vLLM"},
  {"t":"Distillation and small models","sub":"teacher traces, filtering by outcome, small model routers, quality and cost trade-offs"}]},
 {"t":"Improving prompts and programs","topics":[
  {"t":"Automatic prompt optimisation with DSPy","sub":"signatures, optimisers, metrics from your eval set, when it beats hand editing, links to the frameworks section"},
  {"t":"Reinforcement learning from outcomes","sub":"verifiable rewards, trajectory data, what is practical for a small team, risks"}]}]}
```

References: https://huggingface.co/docs/peft; https://huggingface.co/docs/trl; https://platform.openai.com/docs/guides/fine-tuning; https://docs.vllm.ai/. Anthropic fine-tuning availability (e.g. on Bedrock): not verified, check before claiming.

### 4.6 Large additions to existing sections

**A1. `eval` new group "Evaluation tools and benchmarks" (about 8,000 words, P1).** Topics: "Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals" (running the same 20-case suite in each, scoring, CI use); "Platforms: Braintrust and W&B Weave beside Langfuse, Phoenix and LangSmith" (comparison table, tracing, datasets, online evals); "More agent benchmarks: GAIA, BFCL, AgentBench, WebArena, tau-bench in practice" (what each measures, how to read a leaderboard, contamination); "Anthropic's agent-eval guidance" (link to https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents, already cited in the course). References: https://www.promptfoo.dev/docs/intro/, https://deepeval.com/docs/getting-started, https://docs.ragas.io/, https://inspect.aisi.org.uk/, https://www.braintrust.dev/docs, https://weave-docs.wandb.ai/, https://langfuse.com/docs, https://arize.com/docs/phoenix, https://opentelemetry.io/docs/specs/semconv/gen-ai/, https://gaia-benchmark-leaderboard.hf.space/, https://gorilla.cs.berkeley.edu/leaderboard.html, https://arxiv.org/abs/2406.12045, https://github.com/sierra-research/tau-bench, https://www.swebench.com/.

**A2. `memory` new group "Vector stores, embeddings and rerankers beyond the big four" (about 5,000 words, P2).** Topics: "Weaviate, Pinecone, Chroma, LanceDB and FAISS" (when each fits, filter support, hybrid search, hosting; link back to the pgvector/Qdrant/Milvus/OpenSearch topic); "Embedding and reranker models: Voyage, Cohere and BGE" (choosing, dimensions, cost, evaluating retrieval on your data). References: https://docs.weaviate.io/, https://docs.pinecone.io/, https://docs.trychroma.com/, https://lancedb.github.io/lancedb/, https://faiss.ai/, https://docs.voyageai.com/, https://docs.cohere.com/, https://huggingface.co/BAAI/bge-m3.

**A3 (small, P3). `mcp` new group "Other agent protocols and conventions" (about 3,000 words).** Topics: "AG-UI for agent to user interfaces", "AP2 and agent payments", "ACP, llms.txt and OpenAPI as discovery formats", "MCP prompts and sampling in practice" (both only one-line mentions today; sampling is in `mcp.md` at 5 hits). References: https://ag-ui.com/, https://ap2-protocol.org/, https://agentcommunicationprotocol.dev/, https://llmstxt.org/, https://registry.modelcontextprotocol.io/, https://modelcontextprotocol.io/specification/2026-07-28.

**A4 (small, P3). `production` additions (about 3,000 words).** Lakera and other prompt-injection services beside NeMo Guardrails and Llama Guard (https://docs.nvidia.com/nemo/guardrails/latest/, https://www.llama.com/docs/model-cards-and-prompt-formats/llama-guard-4/); OWASP LLM Top 10 as a checklist with course cross-references (https://genai.owasp.org/llm-top-10/); EU AI Act obligations for agents with dates (https://artificialintelligenceact.eu/, https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai: read the current timeline, it has been amended); agent payments with human approval.

### 4.7 Priority and size summary

| Priority | Item | Words |
|---|---|---|
| P1 | Fixes (2.1) | 0 new |
| P1 | N1 `claudeplatform` | 24,000 |
| P1 | A1 eval tools and benchmarks | 8,000 |
| P1 | Convert 10 mock examples (3.1) | about 6,000 changed |
| P2 | N2 `models` | 14,000 |
| P2 | N3 `agentbuilders` | 14,000 |
| P2 | N4 `codingagents` | 12,000 |
| P2 | A2 memory additions | 5,000 |
| P3 | N5 `multimodal` | 10,000 |
| P3 | N6 `tuning` | 9,000 |
| P3 | A3, A4 small additions | 6,000 |
| | Total new | about 102,000 (6 new sections, 2 large additions, 2 small) |

### 4.8 Writing rules for every new topic

1. Fetch the official page listed, copy exact identifiers (type strings, beta headers, model ids), and put "checked on 2026-MM-DD" in the section tip.
2. Claude code first; free-model path second (Gemini free tier or Ollama via the `realmodels` router); one runnable block per concept.
3. Link to existing topics instead of re-explaining (agent loop, MCP, caching, evals).
4. Run `python3 linkcheck.py` on each finished section, and `decheck.py` per existing build rules.
5. Update the glossary for each new term (glossary files live per area in `glossary/`).

### 4.9 Order of work

1. P1 fixes (1 day). 2. `claudeplatform` (largest value; every later section links to it). 3. Eval additions and the 10 conversions (they reuse the `claudeplatform` examples). 4. `models`. 5. `agentbuilders`. 6. `codingagents`. 7. Memory additions. 8. `multimodal`. 9. `tuning`. 10. Small additions and a final version-pin sweep.

## Fixes applied on 2026-12-21

Each 2.1 row was re-checked against the official page before editing. Rows 1 to 8 and 11 confirmed; row 9 was already correct (only the added limits were written); row 10 got the "checked with" sentence and no version changes.

- `course/realmodels.md`: model line-up now includes Fable 5.2 (`claude-fable-5-2`, $8/$40), prices, per-model effort defaults, 1M context, 128K output, Mythos note; id list in the summary table includes Fable 5.2.
- `course/foundations.md`, `skeleton.json`, `skeleton_src.py`, `glossary/llm.md`: topic renamed "Reasoning models and adaptive thinking" (all references and glossary links); glossary entry renamed "Adaptive thinking"; "extended thinking" described as the older `budget_tokens` mode; docs link now points to `/build-with-claude/thinking`; effort values written out (`low`, `medium`, `high`, `xhigh`, `max`); per-model defaults, per-message effort and `between_tools` added.
- `course/interview.md`, `course/patterns.md`, `course/tools.md`: "extended thinking" wording changed to adaptive thinking; forced tool choice note reworded to match the thinking docs.
- `course/tools.md`: web search, web fetch and code execution version lists added (code examples keep the verified older types); server tools list extended with Advisor (`advisor_20260301`, `advisor-tool-2026-03-01`), tool search, MCP connector (`mcp_toolset`, `mcp-client-2026-11-21`); wait tool `wait_20261101`; "use the newest version your model supports"; computer and browser toolset limits.
- `course/memory.md`: context editing default trigger (100,000) and keep (3), `clear_thinking_20251015` listed first when combined, `clear_tool_inputs` default, `compaction_control` deprecation.
- Version pins: sentence "Checked with these versions; newer releases exist, so read the changelog before upgrading." added to the tip in `realmodels.md`, `memory.md`, `multiagent.md`, `projects.md`, `mcp.md`, `production.md`. Numbers unchanged.
- Not changed: 2.3 items (not verified), compaction status, Bedrock/Vertex ids in `platforms.md`. `production.md` has an existing dead link (`https://docs.guardrailsai.com/`, 404) not touched in this pass.

## Progress log (updated 2026-12-21)

Done and pushed (commit 973ef34): P1 fixes (section 2.1); new section `claudeplatform` (15 topics, 21 figures, checked 2026-12-21).
Done, built locally, not yet pushed: group "Evaluation tools and benchmarks" in `eval` (5 topics, 5 figures; promptfoo, DeepEval, Ragas, Inspect, Braintrust, Weave, Langfuse, Phoenix, LangSmith, benchmarks, Anthropic eval guidance); 10 glossary terms. Suite code lives in `/Users/dheemanth/Desktop/code/agentic_ai/evalsuite`.

Still to do, in this order (each: skeleton entry, section text written one group at a time, figures rendered in light and dark, decheck 0, linkcheck once, then a bounding-box figure check in the browser):
1. P1: convert the 10 mock-model examples in section 3.1 to real Claude code (keep logic, add free-model path).
2. P2: `models` (N2), `agentbuilders` (N3), `codingagents` (N4), memory additions (A2: vector stores and rerankers).
3. P3: `multimodal` (N5), `tuning` (N6), protocols (A3), guardrail services (A4).
4. Final pass: home page text, glossary terms for every new tool, version-claim spot check, link check, push.

Reminders for whoever continues: copy identifiers from the official docs (no guessing); tip "Checked against the official documentation on <date>" in each topic; Claude-first code with a free-model path (Gemini free tier or Ollama via the router in `#realmodels`); never print keys; the user is on the Pro plan, so write one group at a time and check usage between pieces.

## Project coverage plan (added 2026-12-21; details in PROJECT_MAP.md)

Mapping result: of 113 topics outside `projects`, `roles` and `interview`, the 9 current projects build 27 fully, 42 partly, 44 not at all. Plan: add 12 projects (P10 to P21) so every topic is built by at least one project, in 3 groups of about 4, each written with the usual checks (official docs for identifiers, offline code runs, figures in light and dark, decheck, linkcheck, bounding-box figure check):
P10 claims intake with Batch and Files APIs; P11 chief-of-staff with long-term memory; P12 finance MCP server and Skills; P13 Managed Agents release engineer; P14 PR reviewer with Claude Code headless and hooks; P15 eval lab with CI gates and observability; P16 sales call-prep with routing, caching and cost dashboard; P17 red-team and guardrail lab; P18 contract review with agentic RAG and GraphRAG; P19 data platform agent suite; P20 study-coach squad in four frameworks; P21 capstone smart-building operations desk (MCP, A2A, Temporal, evals, Kubernetes).
Order: write after the mock-example conversion finishes (both touch course files). The `skeleton.json` entries for the new projects are in PROJECT_MAP.md.

## Mock examples converted (2026-12-21)

All run with `anthropic` 2.14.0 against a scripted HTTP transport (no key, no paid call). Live behaviour of the models was not tested.

| # | File, function | What changed |
|---|---|---|
| 1 | `foundations.md`, `handle` and `call_with_backoff` | Real `client.messages.create` on `claude-haiku-5-5`, `stop_reason` match, `usage` logged; backoff now catches `anthropic.RateLimitError`, reads `retry-after`, uses `max_retries=0` |
| 2 | `foundations.md`, `run_agent` | Mock model removed; loop calls `client.messages.create(tools=...)` on `claude-sonnet-5-5`; max-steps and budget kept; step-limit demo uses a scripted client; duplicate "real API" loop replaced by a short note |
| 3 | `foundations.md`, `extract` | `output_config.format` `json_schema` call on Haiku 5.5; validation-retry loop kept (schema cannot express 1 to 5) |
| 4 | `patterns.md`, `route` / `classify` | Haiku 5.5 classifier with enum schema, routes to Sonnet 5.5 or Opus 5.5, `cost_usd` per call from pinned prices |
| 5 | `patterns.md`, `orchestrate` | Async: Opus 5.5 plan as JSON schema, Haiku 5.5 workers with `asyncio.gather`; plan gates kept |
| 6 | `patterns.md`, `react` / `react_native` | Text ReAct parser kept with a real Haiku call and `stop_sequences`; new native version with `thinking={"type":"adaptive","display":"summarized"}` |
| 7 | `memory.md`, `summarize` / `compact` | Real Haiku summary call; context editing, on-demand `compaction={"type":"summarize"}` and `compact_20260112` made runnable functions |
| 8 | `memory.md`, `answer_question` | `search_result` blocks with `citations: {"enabled": true}`; `search_result_location` citations checked in code |
| 9 | `eval.md`, `judge` / `pairwise` | Sonnet 5.5 judge with structured verdict; kappa check and position swap kept; note to use another model family than the agent |
| 10 | `dataagents.md`, `run_agent` | Claude tool loop with `TOOL_SPECS` over the same SQLite fixture; read-only guard and row cap kept (tool names unchanged: `search_schema`, `run_sql`, `make_chart`, no new `describe_table`) |

Printed outputs come from scripted replies (examples 2, 3, 4, 5, 6, 8, 9, 10 mirror the old mock behaviour). Not verified live: model wording, whether Claude makes the same mistakes, beta header acceptance for examples 7.

### Progress update 2026-12-21 (evening)
Pushed (15f8ff0): mock-example conversion, PROJECT_MAP.md. In `course/projects.md` (written, built locally, NOT yet pushed because decheck fails until all groups exist): groups "Claude platform projects" (4) and "Memory, retrieval and multi-agent projects" (3). Still to write: "Data, evaluation and cost projects" (3), "Security and production capstone" (2). After that: update the intro table and "nine" wording and cross-links in `course/projects.md` (Wrap-up too), run decheck, linkcheck, build, figure bounding-box check, then push. Then P2/P3 sections from section 4 of this file.

### Progress update 2026-12-21 (night)
Pushed (8c3fd8b): all 21 projects. Registered in `skeleton.json` (text NOT yet written; build/decheck will show missing topics until written): `models` (3 groups: 4+2+3 topics), `agentbuilders` (3 groups: 4+3+2), `codingagents` (2 groups: 3+3), each with scope notes from the N2/N3/N4 specs above. Write each section one group at a time into `course/<id>.md` (intro with group 1; Wrap-up with the last group), figures in `figs/<id>.js`, same checks as `claudeplatform`. Do not push until a section passes decheck (or push only after all three are written). Then memory additions (A2), P3 sections `multimodal`, `tuning`, A3, A4, final pass.

### Progress update 2026-12-21 (late)
Written, local only (not pushed): `course/models.md` intro + group 1 "Proprietary model platforms" (4 topics, 7 figures; linkcheck clean; needs dark/light re-render of `models_agentsdk` after four arrows were reversed). Remaining for `models`: group 2 "Open-weight models" (2 topics), group 3 "Gateways, hosted inference and local runtimes" (3 topics), Wrap-up. Then `agentbuilders`, `codingagents`, memory additions A2, P3 sections, final pass.
TO FIX (verified 2026-12-21 on ai.google.dev): Gemini's recommended interface for new projects is now the Interactions API (GA June 2026); `generateContent` is called legacy but remains fully supported. `realmodels.md` and `claudeplatform`-adjacent text use `generate_content` for Gemini: add a short note there pointing to `#models` (Gemini topic), and keep the code (it still works).

Note 2026-12-23: `models` is complete (9 topics, 13 figures). `agentbuilders` and `codingagents` entries are parked in `skeleton_pending.json` (so the page never shows placeholders); move them back into `skeleton.json` when starting to write them.

Progress 2026-12-23: pushed 6c28480 (models). `agentbuilders` back in `skeleton.json`; written locally: intro + group 1 (4 topics, 6 figures). Next: groups 2 (cloud and vendor platforms, 3 topics) and 3 (low-code and workflow builders, 2 topics) + Wrap-up, then decheck/linkcheck/figures, push. `codingagents` still parked in `skeleton_pending.json`.

Progress 2026-12-23 (later): `agentbuilders` complete (9 topics, 12 figures, links to official AWS, Microsoft and Google docs), "Microsoft Foundry" naming applied course-wide, decheck no longer forbids AWS/Azure links. Local only until pushed. Next: `codingagents` (in `skeleton_pending.json`), memory additions A2 (vector stores and rerankers), then P3: `multimodal`, `tuning`, A3 protocols, A4 guardrail services, final pass.

Progress 2026-12-23 (night): pushed 2d2dca9 (`agentbuilders`). `codingagents` moved back into `skeleton.json` (2 groups: "Coding agents" 3 topics, "Sandboxes and browsers" 3 topics); writing in progress: step 1 intro + group 1, step 2 group 2 + Wrap-up + checks (figures in `figs/codingagents.js`, keys `codingagents_*`). Then A2 vector stores and rerankers (memory section), P3 sections, final pass. Reminder: figure tags on their own lines; AWS/Azure links allowed; run decheck, linkcheck, build, browser figure check before every push, and ask before pushing.

Progress 2026-12-23 (night): `codingagents` complete locally (6 topics, 9 figures, 37 links ok, decheck 0 problems, figures pass bbox and contrast in both themes). Not pushed yet. Next: A2 vector stores and rerankers (memory), P3 sections (`multimodal`, `tuning`), A3 protocols, A4 guardrail services, final pass.

Progress 2026-12-23 (night): memory group "Vector stores, embeddings and rerankers beyond the big four" (A2) written locally: 2 topics, 2 figures, 77 links ok, decheck 0 problems, figures pass in both themes. Chroma, LanceDB, FAISS ran offline; Weaviate, Pinecone, Voyage, Cohere, BGE docs-only. Next: P3 `multimodal`, `tuning`, A3 protocols, A4 guardrail services, final pass.

Progress 2026-12-23 (night): `multimodal` complete locally (5 topics, 9 figures, 50 links ok, decheck 0 problems, figures pass both themes). `tuning` parked again in `skeleton_pending.json` (unwritten; move back into `skeleton.json` after `production` when starting). Not pushed. Next: `tuning` (N6), A3 protocols, A4 guardrail services, final pass.

Note 2026-12-23: Opus and Sonnet moved from 5.5 to 5.6 across `course/*.md` and `figs/*.js` (ids `claude-opus-5-6`, `claude-sonnet-5-6`; Haiku 5.5 and Fable 5.2 unchanged). Checked against the models overview, the Opus 5.6 and Sonnet 5.6 overview, what's-new and migration pages, effort, per-message effort, thinking configuration, fast mode, task budgets, define-tools, web search, web fetch, code execution, tool search, programmatic tool calling, memory, the Bedrock mantle page and the deprecations page. Prices are unchanged ($4/$20 and $2/$10, cache read 5 percent). Changes written into the course: Sonnet default effort `high` to `medium`; Sonnet 5.6 and Opus 5.6 reject `thinking: disabled` and Sonnet 5.6 rejects `between_tools` (only Sonnet 5.5 accepted it); retirement not sooner than December 21, 2027; 300K batch output (`output-300k-2026-03-24`) does not apply to the 5.6 models; fast mode is not offered for Opus 5.6 on the Claude API (snippet keeps `claude-opus-5-5`); Opus 5.6 needs 30-day data retention; editing earlier turns returns a 400 when thinking blocks are sent back; no context-editing warning on 5.6; Bedrock ids are `global.anthropic.claude-opus-5-6` and `global.anthropic.claude-sonnet-5-6` on the `bedrock-runtime` endpoint (`AnthropicBedrock`), not on bedrock-mantle; advisor pairs updated; forced `tool_choice` returns 400 on both 5.5 and 5.6 (claim added to the tool_choice paragraph); Opus 4.5 and Sonnet 4.5 replacements per the deprecations page. Not rechecked: citations, search results, tool reference and pricing pages (their 2026-12-21 tips stand), and third-party framework registries (LiteLLM, Mastra, Strands and others) for the new ids.

Progress 2026-12-23 (night): `tuning` complete locally (5 topics, 10 figures, 44 links ok). Models moved to Opus 5.6 and Sonnet 5.6 across the course (see note above). Checked: decheck 0 problems (182 topics, ~356k words); 85 figures across tuning, claudeplatform, models and projects pass bbox + contrast in both themes; all 21 sections render. Not pushed. Next: A3 protocols (AG-UI, AP2, ACP, llms.txt, MCP prompts/sampling), A4 guardrail services, final pass (home text, glossary, version spot check, linkcheck).

Progress 2026-12-29: A3 (mcp group "Other agent protocols and conventions": 4 topics, 4 figures) and A4 (production group "Guardrail services, checklists and regulation": 2 topics, 3 figures) written locally; decheck 0 problems (188 topics, ~370k words); 7 new figures pass in both themes; all 21 sections render. Not pushed. Unconfirmed items stated in text: OWASP 2026 list date, Lakera field names and rename, EU AI Act omnibus details. Next: final pass (home page text, glossary terms for new tools, version spot check, linkcheck).

Progress 2026-12-29: final pass done locally. Home page hero updated (new sections, 21 project blueprints). Glossary 363 to 550 terms (187 new, 549 Learn-more links all resolve and titles match). Full linkcheck: 816 links, 811 ok, 0 bad, 5 blocked (vLLM x2 and llama.cpp 429, ISO and themuse 403). Version spot check: Claude models and prices unchanged (Fable 5.2, Opus 5.6, Sonnet 5.6, Haiku 5.5), MCP spec 2026-07-28 still current, A2A v1.0.1 latest. decheck 0 problems (188 topics, ~370k words). Not pushed until the owner says so.

Progress 2026-12-29 (engine): code tabs (`::: tabs` with `@@ Label` panels, global choice in localStorage `agentic.codeTab`, checked by decheck.py) and glossary merged into `agentic-ai-guide.html` (new last part, `#glossary` and `#gloss-<id>`; 550 terms, 549 Learn-more links all resolve in-page; excluded from progress, still 0/21; searchable with a Glossary label). `build_gloss.py`, `shell_gloss.html`, `app_gloss.js` removed; `agentic-ai-glossary.html` is now a redirect. Not committed.

Progress 2026-12-29 (final): section `rosetta` ("Same task, every framework") written: 3 groups, 10 topics, 16 tab blocks of 8 tabs, 10 figures (`rosetta_*`), all tabs run against `examples/rosetta/fake_claude.py` (published in the repo; versions in each Tip). 32 mock-model examples in foundations, tools, patterns, memory, multiagent, frameworks, mcp, eval, production, dataagents and interview converted to real Claude SDK calls (outputs re-run offline against scripted transports). Forced `tool_choice` claims in `tools.md` corrected (400 on Fable/Mythos/Opus/Sonnet 5.5-5.6). Course: 22 sections, 198 topics; glossary inside the course (550 terms); all-courses cards on every course home. Still to recheck every few months: model ids, prices, package versions.

Progress 2026-12-29 (tabs everywhere): code tabs added to 14 sections, 51 tab blocks (408 tabs) in total: rosetta 16, patterns 8, projects 7, memory 4, dataagents 3, multiagent 3, foundations 2, tools 2, eval 1, production 1, mcp 1, interview 1, multimodal 1, realmodels 1. All tabs ran against `examples/rosetta/fake_claude.py` except the Ollama routes in `realmodels.md` (built, not run, labelled in its Tip). Left single on purpose: Claude-only features (memory tool, strict, thinking, server tools, caching), protocol code (MCP server, A2A, AG-UI), training code (PEFT, TRL, DSPy), vendor platforms and low-code builders, statistics demos, deliberate fakes. Those link to `#rosetta` where useful.

Progress 2026-12-29 (coverage sweep): a read-only source sweep (vendor docs, OWASP, Berkeley and Hugging Face syllabi, data-platform agent products) against the 198 topics found 29 gaps (13 absent, 16 passing mentions); all added. New sections `safety`, `dataplatforms`, `interfaces`; new groups in eval, production, roles, patterns, tuning, memory, mcp, agentbuilders. Course: 25 sections, 227 topics; glossary 681 terms. Example scripts and scripted replies are in `examples/new_topics/`. Out of scope by owner decision: agents over spreadsheets and BI dashboards. Thin or unverified sources are stated on the pages: ServiceNow and Mastercard Agent Pay (403), ISO/IEC 42001 (403), IoT (no source), Teams thread identity, Slack button approvals, OpenAI Instant Checkout status, Salesforce trust-layer pages. Next sweep: re-run the same source list in a few months and diff against `skeleton.json`.

Progress 2026-12-29 (prerequisites and video courses): new first part "Prerequisites" with 5 sections and 29 topics: `learnpath` (Start here: learning path, verified university courses on YouTube, agent courses, researchers; 5 topics, 6 figures), `mlbasics` (8 topics, 10 figures), `deeplearning` (7 topics, 12 figures), `transformers` (5 topics, 9 figures), `rlbasics` (4 topics, 5 figures). Course now 30 sections, 256 topics. All code was run on CPU (Python 3.12.13, numpy 2.6.0, scikit-learn 1.10.0, torch 2.16.0, tokenizers 0.23.3); printed outputs on the pages are the real outputs. Video catalog: 98 entries and 29 people, every URL checked with YouTube's oembed lookup (all 200), university courses cross-checked against official course pages; a link was dropped when its page or video could not be verified (CS229 2018, CS224N 2023, CS330 playlists, one CME295 lecture). No video was watched; the pages say so. No Stanford course is named "Agentic Engineering": the pages list CS329Z Engineering AI Agents (Autumn 2026), CS329A Self-Improving AI Agents (Autumn 2025) and CS193T Thinking with AI (Autumn 2026). Roles of several educators (Manning, Neubig, Starmer, Harrison Chase, Jerry Liu, Umar Jamil, Jay Alammar, Lilian Weng) were not verified and the pages give only what was verified. 126 video links added to 67 topics in 20 sections. Glossary 681 to 807 terms (new category "Machine learning and deep learning basics", 126 terms). Fixes found on the way: 89 resource lines used labels the page cannot render (Course page, Book chapter, Research and others) and showed as raw text and widened phone screens; mapped to the supported labels, the resource parser now accepts nested brackets and in-site links, and `decheck.py` now fails any resource line the page cannot render. Two figures fixed (KV cache bars now drawn to scale, vectors labels). Sources not read in full are named in each topic's resources; Sutton and Barto site and some PDFs could not be read. Checks: decheck 256 topics 0 problems; 42 new figures clean in light and dark; all 30 sections fit at 375px; no console errors.

Progress 2026-12-29 (videos in the last nine sections, source retry): 66 oembed-verified videos added to dataagents 3, dataplatforms 10, multimodal 8, interview 2, interfaces 5, models 12, agentbuilders 16, realmodels 5, rosetta 5; every section now has video resources (199 video links render across the course; Start here carries its videos in its tables). Titles with em dashes were written with hyphens. Retry of unverified sources: verified from primary pages: Teams thread identity (chat or channel id plus replyChain.id), Slack `block_actions` and Teams `Action.Execute`, custom GPTs retirement date passed, IoT design points from AWS and Azure general IoT docs (no vendor page covers IoT agents); high level only: Salesforce Trust Layer (Trusted AI page), ISO/IEC 42001 (scope; clauses are paid). Still unverified (403): Mastercard Agent Pay, ServiceNow, Instant Checkout status, Salesforce Trust Layer help page. Checks: decheck 256 topics 0 problems; 30 sections fit 375px; 1,813 resource lines all render as links; no console errors.

Progress 2026-12-29 (independent rerun): all 34 Python listings in mlbasics, deeplearning, transformers and rlbasics re-run by the maintainer in throwaway venvs (Python 3.12.13, numpy 2.6.0, scikit-learn 1.10.0, torch 2.16.0, tokenizers 0.23.3); 23 listings that show output print identically to the page. Defect found and fixed: rlbasics never said to save its first listing as grid.py although three later listings import it.
