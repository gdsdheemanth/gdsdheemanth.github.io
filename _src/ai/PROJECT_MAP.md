# Project map: course topics vs projects

Scope: 113 topics in 13 sections (the sections `projects`, `roles`, `interview` are excluded; the real count is 113, not about 134). Existing projects P1 to P9 are in `course/projects.md`: P1 Customer support, P2 Document Q and A, P3 Research agent, P4 Coding agent, P5 SQL analyst, P6 Incident triage, P7 Browser automation, P8 Back-office workflow, P9 Content pipeline.

Method note: coverage was judged from keyword counts and the `#section` links in each project plus targeted reads (for example P3 uses Google ADK and SearXNG, P4 uses a hand-written Anthropic loop plus a short Agent SDK variant and a Docker sandbox). F = the project builds it, P = used lightly or only mentioned. Some PARTIAL calls are judgement calls.

## 1. Result for the current nine projects

| Status | Topics |
|---|---|
| FULL | 27 |
| PARTIAL | 42 |
| NONE | 44 |

The nine projects cover the core (tools, loop, approval, RAG, SQL, LangGraph, ADK, sandbox, browser, roles). They do not touch: MCP, A2A, Claude platform features (Managed Agents, Skills, Claude Code, Batch, Files, caching, thinking), long-term memory, GraphRAG, evaluation tooling, observability, deployment, identity, durable execution, the non-Claude frameworks, data-engineering agents.

## 2. Matrix (P10 to P21 are the proposed new projects, section 4)

| Section | Topic | Today (P1..P9) | Status | After new projects |
|---|---|---|---|---|
| foundations | What an AI agent is | P1 (P), P3 (P) | PARTIAL | - |
| foundations | LLM fundamentals for agent builders | P1 (P) | PARTIAL | P16 (F) |
| foundations | Working with model APIs | P1 (P), P4 (P) | PARTIAL | P16 (F) |
| foundations | Prompting for agents | P1 (F), P9 (P) | FULL | - |
| foundations | The agent loop: observe, think, act | P4 (F), P7 (F) | FULL | - |
| foundations | Structured outputs and JSON schemas | P6 (F), P8 (F) | FULL | P10 (F) |
| foundations | Reasoning models and adaptive thinking | - | NONE | P16 (F) |
| foundations | Workflows vs agents: when not to build an agent | P2 (F), P8 (F), P9 (P) | FULL | - |
| tools | How function calling works | P1 (F), P4 (F) | FULL | - |
| tools | Designing good tools | P1 (F), P5 (P) | FULL | - |
| tools | Tool results, errors and retries | P1 (P), P4 (P) | PARTIAL | - |
| tools | Parallel and sequential tool calls | - | NONE | P13 (F), P16 (P) |
| tools | Code execution and sandboxes | P4 (F) | FULL | P13 (F) |
| tools | Computer use and browser agents | P7 (F) | FULL | - |
| tools | Search and retrieval tools | P3 (F) | FULL | - |
| tools | Tool security and permissions | P1 (F), P7 (F), P8 (F) | FULL | P17 (F) |
| mcp | MCP architecture: hosts, clients and servers | - | NONE | P12 (F) |
| mcp | MCP primitives: tools, resources, prompts, sampling and elicitation | - | NONE | P12 (F) |
| mcp | MCP transports, authorization and security | - | NONE | P12 (F), P17 (P) |
| mcp | Building an MCP server in Python | - | NONE | P12 (F) |
| mcp | MCP for data platforms | P5 (P) | PARTIAL | P12 (F), P19 (P) |
| mcp | Agent2Agent protocol (A2A) | - | NONE | P21 (F) |
| mcp | Other standards: agent skills, AGENTS.md and OpenAPI tools | - | NONE | P12 (F), P14 (P) |
| patterns | Prompt chaining | P8 (P), P9 (F) | FULL | - |
| patterns | Routing | P1 (P), P6 (P) | PARTIAL | P16 (F) |
| patterns | Parallelization: sectioning and voting | - | NONE | P18 (F), P20 (P) |
| patterns | Orchestrator-workers | P3 (P), P9 (P) | PARTIAL | P20 (P) |
| patterns | Evaluator-optimizer | P9 (F) | FULL | - |
| patterns | ReAct: reasoning and acting | P1 (P), P4 (P) | PARTIAL | - |
| patterns | Plan-and-execute | P3 (F) | FULL | - |
| patterns | Reflection and self-correction | P4 (F), P9 (P) | FULL | - |
| patterns | Human-in-the-loop | P1 (F), P6 (F), P8 (F) | FULL | - |
| memory | Context engineering | P3 (P) | PARTIAL | P11 (F) |
| memory | Context window management: compaction, summarisation and caching | - | NONE | P11 (F), P16 (F) |
| memory | Short-term memory and conversation state | P1 (F), P6 (P) | FULL | - |
| memory | Long-term memory: semantic, episodic and procedural | - | NONE | P11 (F) |
| memory | Memory systems in practice | - | NONE | P11 (F) |
| memory | RAG fundamentals for agents | P2 (F) | FULL | - |
| memory | Agentic RAG | P3 (P) | PARTIAL | P18 (F) |
| memory | Hybrid search, reranking and evaluation of retrieval | P2 (F) | FULL | P18 (F) |
| memory | GraphRAG and knowledge graphs for agents | - | NONE | P18 (F) |
| memory | Vector databases for agents: pgvector, Qdrant, Milvus and OpenSearch | P2 (P) | PARTIAL | P11 (F), P18 (P) |
| multiagent | Why and when to use multiple agents | P9 (P) | PARTIAL | P20 (F) |
| multiagent | Supervisor and hierarchical architectures | P9 (P) | PARTIAL | P20 (F) |
| multiagent | Handoffs and swarm architectures | P1 (P), P9 (P) | PARTIAL | P20 (F) |
| multiagent | Subagents and context isolation | P3 (P) | PARTIAL | P14 (F) |
| multiagent | Shared state, blackboards and message passing | P3 (P), P6 (P) | PARTIAL | P20 (F) |
| multiagent | Debate, voting and consensus | - | NONE | P20 (F), P18 (P) |
| multiagent | How multi-agent systems fail | - | NONE | P20 (F), P21 (P) |
| frameworks | Choosing an agent framework | P4 (P) | PARTIAL | P20 (F) |
| frameworks | LangGraph | P1 (F), P6 (F), P8 (F) | FULL | - |
| frameworks | LangChain core concepts for agents | P1 (P) | PARTIAL | - |
| frameworks | Google Agent Development Kit (ADK) | P3 (F) | FULL | P21 (P) |
| frameworks | Claude Agent SDK | P4 (P) | PARTIAL | P14 (F) |
| frameworks | OpenAI Agents SDK | - | NONE | P20 (F) |
| frameworks | CrewAI | - | NONE | P20 (F) |
| frameworks | Microsoft Agent Framework (AutoGen and Semantic Kernel) | - | NONE | P20 (F) |
| frameworks | PydanticAI, DSPy and LlamaIndex | - | NONE | P20 (F), P19 (P) |
| platforms | Serving open-weight models on-prem: vLLM, Ollama and TGI | P1 (P) | PARTIAL | P16 (F), P21 (P) |
| platforms | LLM gateways and model routing: LiteLLM and alternatives | P3 (P) | PARTIAL | P16 (F) |
| platforms | Deploying agents with Docker and Kubernetes | P4 (P) | PARTIAL | P21 (F) |
| platforms | Agent identity, secrets and networking in the enterprise | - | NONE | P21 (F), P17 (P) |
| platforms | Running agents on Google Cloud | - | NONE | P21 (F) |
| dataagents | Text-to-SQL agents | P5 (F) | FULL | P19 (P) |
| dataagents | Semantic layers and metadata for agents | P5 (P) | PARTIAL | P19 (F) |
| dataagents | Data agents on open-source and cloud warehouses | P5 (P) | PARTIAL | P19 (F) |
| dataagents | Building an end-to-end data analyst agent | P5 (F) | FULL | - |
| dataagents | Agents for pipeline operations | P6 (P) | PARTIAL | P19 (F) |
| dataagents | Data quality, documentation and lineage agents | - | NONE | P19 (F) |
| dataagents | Unstructured data pipelines for agents | P2 (P) | PARTIAL | P10 (F) |
| dataagents | Embedding pipelines and keeping knowledge fresh | - | NONE | P19 (F) |
| dataagents | Governance and access control for agents on data | P5 (P) | PARTIAL | P10 (F), P19 (F) |
| eval | Why agent evaluation is hard | P1 (P) | PARTIAL | P15 (F) |
| eval | Building evaluation datasets | P1 (P), P2 (P) | PARTIAL | P15 (F) |
| eval | LLM-as-a-judge | - | NONE | P15 (F) |
| eval | Trajectory and tool-call evaluation | P1 (P) | PARTIAL | P15 (F) |
| eval | Agent benchmarks | P4 (P), P5 (P) | PARTIAL | P15 (F), P19 (P) |
| eval | Tracing agents with OpenTelemetry | - | NONE | P15 (F) |
| eval | Observability platforms | - | NONE | P15 (F) |
| eval | Eval frameworks: promptfoo, DeepEval, Ragas, Inspect and OpenAI Evals | P2 (P) | PARTIAL | P15 (F) |
| eval | One 20-case suite in promptfoo, DeepEval, Ragas and Inspect | - | NONE | P15 (F) |
| eval | Platforms: Braintrust and W&B Weave beside Langfuse, Phoenix and LangSmith | - | NONE | P15 (F) |
| eval | More agent benchmarks: GAIA, BFCL, AgentBench, WebArena, tau-bench in practice | - | NONE | P15 (F) |
| eval | Anthropic's agent-eval guidance | - | NONE | P15 (F) |
| production | Reliability patterns for agents | P4 (P), P7 (P) | PARTIAL | P21 (F) |
| production | Durable execution and long-running agents | - | NONE | P21 (F) |
| production | Guardrails | P1 (F), P5 (F), P7 (F), P8 (F) | FULL | P17 (F) |
| production | Prompt injection and agent security | P1 (P), P3 (P), P7 (P) | PARTIAL | P17 (F) |
| production | Identity, authorisation and secrets for agents | - | NONE | P17 (F), P21 (F) |
| production | Cost and latency optimisation | - | NONE | P16 (F), P10 (P) |
| production | Agent UX: streaming, progress and trust | P1 (P) | PARTIAL | P11 (F) |
| production | Responsible AI and compliance for agents | - | NONE | P17 (F), P10 (P) |
| claudeplatform | Models, ids and the model lifecycle | - | NONE | P16 (F) |
| claudeplatform | Messages, blocks and stop reasons | P4 (P) | PARTIAL | P16 (F) |
| claudeplatform | Thinking, effort and task budgets | - | NONE | P16 (F) |
| claudeplatform | Prompt caching in practice | - | NONE | P16 (F), P10 (F) |
| claudeplatform | Batch, Files and the usage and cost APIs | - | NONE | P10 (F) |
| claudeplatform | Client tools and the tool runner | P4 (P) | PARTIAL | P13 (F) |
| claudeplatform | Server tools: search, fetch and code execution | - | NONE | P13 (F) |
| claudeplatform | Scaling tool use: tool search and programmatic tool calling | - | NONE | P13 (F) |
| claudeplatform | Anthropic-schema client tools | P7 (P) | PARTIAL | P11 (F), P14 (P) |
| claudeplatform | Structured outputs, context editing and compaction | P6 (P) | PARTIAL | P10 (F), P11 (F) |
| claudeplatform | The MCP connector and Agent Skills | - | NONE | P12 (F) |
| claudeplatform | Claude Managed Agents | - | NONE | P13 (F) |
| claudeplatform | The Claude Agent SDK | P4 (P) | PARTIAL | P14 (F) |
| claudeplatform | Claude Code as an agent platform | - | NONE | P14 (F) |
| claudeplatform | Claude on Bedrock, Google Cloud, Microsoft Foundry and AWS | - | NONE | P16 (F) |
| realmodels | Choosing and calling a model: Claude, Gemini and local models | P1 (F), P3 (F), P4 (F) | FULL | P16 (F) |
| realmodels | A tool-using agent with the Claude API | P4 (F) | FULL | - |
| realmodels | The same agent in LangChain and LangGraph | P1 (F), P6 (F) | FULL | - |
| realmodels | The same agent in Google ADK and the Claude Agent SDK | P3 (F), P4 (F) | FULL | P14 (P) |
| realmodels | Swapping models and running locally | P1 (P), P3 (P) | PARTIAL | P16 (F) |
| realmodels | Testing agents that call real models | P1 (P), P2 (P) | PARTIAL | P15 (F) |

## 3. NONE topics grouped by theme


**Claude platform features (Managed Agents, Skills, Claude Code, Batch, Files, caching, thinking, cloud platforms)**

- foundations: Reasoning models and adaptive thinking
- tools: Parallel and sequential tool calls
- claudeplatform: Models, ids and the model lifecycle
- claudeplatform: Thinking, effort and task budgets
- claudeplatform: Prompt caching in practice
- claudeplatform: Batch, Files and the usage and cost APIs
- claudeplatform: Server tools: search, fetch and code execution
- claudeplatform: Scaling tool use: tool search and programmatic tool calling
- claudeplatform: The MCP connector and Agent Skills
- claudeplatform: Claude Managed Agents
- claudeplatform: Claude Code as an agent platform
- claudeplatform: Claude on Bedrock, Google Cloud, Microsoft Foundry and AWS

**MCP building and A2A**

- mcp: MCP architecture: hosts, clients and servers
- mcp: MCP primitives: tools, resources, prompts, sampling and elicitation
- mcp: MCP transports, authorization and security
- mcp: Building an MCP server in Python
- mcp: Agent2Agent protocol (A2A)
- mcp: Other standards: agent skills, AGENTS.md and OpenAPI tools

**Long-term memory, context, GraphRAG**

- memory: Context window management: compaction, summarisation and caching
- memory: Long-term memory: semantic, episodic and procedural
- memory: Memory systems in practice
- memory: GraphRAG and knowledge graphs for agents

**Multi-agent depth and non-Claude frameworks**

- patterns: Parallelization: sectioning and voting
- multiagent: Debate, voting and consensus
- multiagent: How multi-agent systems fail
- frameworks: OpenAI Agents SDK
- frameworks: CrewAI
- frameworks: Microsoft Agent Framework (AutoGen and Semantic Kernel)
- frameworks: PydanticAI, DSPy and LlamaIndex

**Evaluation tooling and observability**

- eval: LLM-as-a-judge
- eval: Tracing agents with OpenTelemetry
- eval: Observability platforms
- eval: One 20-case suite in promptfoo, DeepEval, Ragas and Inspect
- eval: Platforms: Braintrust and W&B Weave beside Langfuse, Phoenix and LangSmith
- eval: Anthropic's agent-eval guidance
- eval: More agent benchmarks: GAIA, BFCL, AgentBench, WebArena, tau-bench in practice

**Deployment, identity, durability, cost, compliance**

- platforms: Agent identity, secrets and networking in the enterprise
- platforms: Running agents on Google Cloud
- production: Durable execution and long-running agents
- production: Identity, authorisation and secrets for agents
- production: Cost and latency optimisation
- production: Responsible AI and compliance for agents

**Data engineering agents**

- dataagents: Data quality, documentation and lineage agents
- dataagents: Embedding pipelines and keeping knowledge fresh

Also PARTIAL but important (candidates the new projects deepen): vector databases (P2 uses only pgvector), agentic RAG (P3), hybrid search at scale, subagents (P3), shared state and supervisor (P9 uses roles but no supervisor), Claude Agent SDK (P4 shows a short variant only), client tools and tool runner, structured outputs and context editing, guardrails as a tested layer, unstructured pipelines (P2), governance (P5), semantic layers and warehouses (P5), pipeline operations (P6), serving open-weight models and LiteLLM (P1, P3 only config lines), Docker (P4 sandbox only), benchmarks (mentions only).

## 4. Proposed new projects (12)

Shared rules: Claude first (`claude-sonnet-5-5`, `claude-haiku-5-5` for cheap steps), every project also runs on a free path (Gemini free tier or Ollama `qwen3:8b`) through the same `config.toml` helper, and all components are open source or have a free tier. Role tags: AIE = AI engineer, FDE = forward deployed engineer.

| # | Title | Domain | Level | Role | Stack (Claude, free path, open source) | What you will have built |
|---|---|---|---|---|---|---|
| P10 | Insurance claims intake pipeline with the Batch and Files APIs | healthcare-style documents | intermediate | FDE | Claude Messages + Files API + Batch API + prompt caching + structured outputs; free: Gemini + Docling/pypdf + Ollama; PostgreSQL, Presidio for PII masking | A pipeline that parses hundreds of claim PDFs overnight at batch prices, extracts typed fields, masks personal data, and routes doubtful claims to a reviewer |
| P11 | Personal chief-of-staff agent with long-term memory | personal productivity | intermediate | AIE | Claude memory tool + context editing + streaming; free: Gemini/Ollama; Mem0, Qdrant, SQLite, FastAPI | An assistant that remembers your preferences, people and tasks across weeks, compacts long chats, and streams its steps to a small web UI |
| P12 | Finance ledger MCP server with Agent Skills | finance | intermediate | AIE, FDE | FastMCP (Python), MCP Inspector, Claude MCP connector, Agent Skills, AGENTS.md; free: any MCP-capable client with Ollama; PostgreSQL | A secure MCP server (tools, resources, prompts, OAuth over Streamable HTTP) plus a Skill that teaches month-end close, used from Claude and from a local model |
| P13 | Release engineer on Claude Managed Agents | DevOps | advanced | AIE | Claude Managed Agents, server tools (web search, fetch, code execution), tool search, programmatic tool calling, bash and text editor tools; free: same logic on Agent SDK + Ollama + Docker sandbox; GitHub CLI | A cloud-hosted agent with its own environment that reads changelogs, runs checks in a sandbox, calls many tools from code, and drafts release notes |
| P14 | Pull-request reviewer with Claude Code headless, hooks and subagents | security and DevOps | intermediate | AIE | Claude Code headless mode, hooks, subagents, slash commands, Skills, Claude Agent SDK; free: Agent SDK-style loop on Ollama; GitHub Actions | A CI bot that reviews diffs with a security subagent, blocks unsafe commands through hooks, and posts a structured review |
| P15 | Agent evaluation lab with CI gates and observability | support (reuses P1) | intermediate | AIE | Claude as judge, promptfoo, DeepEval, Ragas, Inspect, OpenTelemetry, Langfuse, Phoenix, Braintrust or W&B Weave notes, GitHub Actions; free: Ollama judge; BFCL/tau-bench as reference | A 20-case suite for the P1 agent in four frameworks, an LLM judge calibrated by hand labels, traces in Langfuse, and a CI gate that fails on regression |
| P16 | Sales call-prep agent with routing, caching and a cost dashboard | sales | intermediate | FDE | Claude model tiers, adaptive thinking and effort, prompt caching, Bedrock or Vertex model ids, LiteLLM gateway, vLLM or Ollama backend; free: Gemini + Ollama; Prometheus, Grafana | An agent that routes cheap and hard questions to different models, reports cost per task, fails over between providers, and runs on a local server too |
| P17 | Prompt-injection red team and guardrail lab | security | advanced | AIE | promptfoo red teaming, guardrail layers in code, scoped OAuth tokens, tool allowlists, EU AI Act style documentation; Claude + Ollama; open-source guardrail library | An attack suite against P1 and P12, a layered defence (input checks, tool permissions, output checks) and a model card with measured attack success rates |
| P18 | Contract review agent with agentic RAG and GraphRAG | legal-style review | advanced | FDE | Claude, hybrid search with rerank, Qdrant (Milvus or OpenSearch as options), a knowledge graph library; free: Gemini embeddings or Ollama; reviewer panel with voting | An agent that decides when to retrieve, follows clause references through a graph, runs three reviewers in parallel with a vote, and cites every clause |
| P19 | Data platform agent suite: semantic layer, pipeline ops and data quality | data engineering | advanced | AIE, FDE | Claude, PydanticAI or DSPy, dbt, Airflow, DuckDB and Trino, OpenMetadata or similar catalog, CDC to Qdrant; free: Ollama; BIRD or Spider subset for scoring | Four small agents: metric-aware SQL over a semantic layer, an Airflow failure helper, a data-test generator with lineage answers, and an embedding refresher |
| P20 | Study-coach squad: the same multi-agent game in four frameworks | education and game or simulation | intermediate | AIE | OpenAI Agents SDK, CrewAI, Microsoft Agent Framework, LangGraph (supervisor, swarm handoff, shared blackboard, debate); Claude + Gemini + Ollama | A tutoring game with a supervisor, specialist tutors and a debating grader, built in four frameworks with a failure log (loops, cost blowups) and a framework decision table |
| P21 | Capstone: smart-building operations desk | IoT and operations | advanced | AIE, FDE | MCP server for sensors (P12) + A2A specialist agents + Google ADK agent on Cloud Run + durable execution with Temporal + eval gate (P15) + OpenTelemetry + Docker, Kubernetes, Vault, vLLM; Claude + Ollama | A deployed multi-service system where a coordinator agent talks to specialist agents over A2A, survives restarts, passes an eval gate in CI and runs on Kubernetes with scoped identities |

Exact topics per new project (section id: topic):

- P10: claudeplatform: Batch, Files and the usage and cost APIs; claudeplatform: Prompt caching in practice; claudeplatform: Structured outputs, context editing and compaction; dataagents: Unstructured data pipelines for agents; dataagents: Governance and access control for agents on data; foundations: Structured outputs and JSON schemas; production: Responsible AI and compliance for agents (partial); production: Cost and latency optimisation (partial).
- P11: memory: Context engineering; memory: Context window management; memory: Long-term memory; memory: Memory systems in practice; memory: Vector databases for agents; claudeplatform: Anthropic-schema client tools (memory tool); claudeplatform: Structured outputs, context editing and compaction; production: Agent UX: streaming, progress and trust.
- P12: mcp: all five MCP topics and Other standards (agent skills, AGENTS.md); claudeplatform: The MCP connector and Agent Skills; dataagents: MCP for data platforms (with mcp); production: Tool security (transports, OAuth).
- P13: claudeplatform: Claude Managed Agents; Server tools; Scaling tool use; Client tools and the tool runner; Anthropic-schema client tools; tools: Parallel and sequential tool calls; tools: Code execution and sandboxes.
- P14: claudeplatform: Claude Code as an agent platform; The Claude Agent SDK; frameworks: Claude Agent SDK; multiagent: Subagents and context isolation; mcp: Other standards (skills, AGENTS.md); realmodels: The same agent in Google ADK and the Claude Agent SDK (the SDK half).
- P15: all eval topics (Why hard, datasets, LLM-as-a-judge, trajectory, benchmarks, OpenTelemetry, observability platforms, frameworks, 20-case suite, Braintrust and Weave, more benchmarks, Anthropic guidance); realmodels: Testing agents that call real models.
- P16: claudeplatform: Models, ids and the model lifecycle; Thinking, effort and task budgets; Prompt caching; Claude on Bedrock, Google Cloud, Microsoft Foundry and AWS; foundations: Reasoning models and adaptive thinking; LLM fundamentals; Working with model APIs; patterns: Routing; platforms: LLM gateways and model routing; Serving open-weight models; production: Cost and latency optimisation; memory: Context window management; realmodels: Swapping models and running locally; Choosing and calling a model.
- P17: production: Guardrails; Prompt injection and agent security; Identity, authorisation and secrets; Responsible AI and compliance; tools: Tool security and permissions; mcp: MCP transports, authorization and security (tool poisoning); platforms: Agent identity, secrets and networking.
- P18: memory: Agentic RAG; Hybrid search, reranking and evaluation; GraphRAG; Vector databases; patterns: Parallelization; multiagent: Debate, voting and consensus.
- P19: dataagents: Semantic layers; Data agents on open-source and cloud warehouses; Agents for pipeline operations; Data quality, documentation and lineage agents; Embedding pipelines and keeping knowledge fresh; Governance; Text-to-SQL (BIRD/Spider scoring); frameworks: PydanticAI, DSPy and LlamaIndex; mcp: MCP for data platforms.
- P20: multiagent: Why and when; Supervisor; Handoffs and swarm; Shared state; Debate; How multi-agent systems fail; frameworks: Choosing an agent framework; OpenAI Agents SDK; CrewAI; Microsoft Agent Framework; LangChain core (partial); patterns: Orchestrator-workers, Parallelization.
- P21: mcp: Agent2Agent protocol; production: Durable execution; Reliability patterns; Identity, authorisation and secrets; platforms: Deploying agents with Docker and Kubernetes; Agent identity, secrets and networking; Running agents on Google Cloud; frameworks: Google ADK; multiagent: How multi-agent systems fail; eval: Tracing agents with OpenTelemetry.

Platform feature check: Managed Agents P13, Skills P12 and P14, Agent SDK P14, Claude Code headless and hooks P14, Batch pipeline P10, Files API P10. After these 12 projects every one of the 113 topics has at least one project at F.

## 5. Recommended learning path (all 21)

1. Beginner: P1 Support, P2 Document Q and A, P3 Research, P5 SQL analyst.
2. Beginner to intermediate: P4 Coding agent, P8 Back-office, P6 Incident triage, P9 Content pipeline, P7 Browser automation.
3. Intermediate: P11 Memory assistant, P12 MCP ledger server, P10 Claims batch pipeline, P16 Sales cost and routing, P14 PR reviewer, P15 Eval lab, P20 Study-coach squad.
4. Advanced: P13 Managed Agents release engineer, P18 Contract review, P17 Red team lab, P19 Data platform suite, P21 Capstone.

Role tracks: AI engineer track = P1, P2, P4, P11, P12, P14, P15, P17, P20, P21. Forward deployed engineer track = P1, P8, P10, P16, P18, P19, P21 (add discovery notes from `#roles`).

## 6. Proposed `skeleton.json` entries

Replace the `projects` entry `d` with: "Twenty-one end-to-end agent projects across domains, each with an architecture diagram, a build plan, real-model code, evaluation and deployment notes." Keep the three existing groups and append these groups after "Automation and multi-agent":

```json
{
 "t": "Claude platform projects",
 "topics": [
  {"t": "Claims intake pipeline with the Batch and Files APIs", "sub": "Files API upload, Message Batches at half price, prompt caching, structured extraction, PII masking, reviewer queue"},
  {"t": "Finance ledger MCP server with Agent Skills", "sub": "FastMCP tools, resources and prompts, Streamable HTTP with OAuth, Inspector tests, MCP connector, a month-end Skill, AGENTS.md"},
  {"t": "Release engineer on Claude Managed Agents", "sub": "agent and environment setup, sessions and events, server tools, tool search, programmatic tool calling, sandboxed checks"},
  {"t": "Pull-request reviewer with Claude Code headless, hooks and subagents", "sub": "headless runs in CI, permission hooks, a security subagent, slash commands, Agent SDK, structured review output"}
 ]
},
{
 "t": "Memory, retrieval and multi-agent projects",
 "topics": [
  {"t": "Personal chief-of-staff agent with long-term memory", "sub": "memory tool, Mem0 and Qdrant, compaction, context editing, preferences across sessions, streamed web UI"},
  {"t": "Contract review agent with agentic RAG and GraphRAG", "sub": "when to retrieve, hybrid search and rerank, clause graph, parallel reviewers with voting, cited findings"},
  {"t": "Study-coach squad in four agent frameworks", "sub": "supervisor, swarm handoffs, shared blackboard, debate grader, OpenAI Agents SDK, CrewAI, Microsoft Agent Framework, LangGraph, failure log"}
 ]
},
{
 "t": "Data, evaluation and cost projects",
 "topics": [
  {"t": "Data platform agent suite: semantic layer, pipeline ops and data quality", "sub": "metric-aware SQL, Airflow and dbt helper, test generation and lineage, embedding refresh from CDC, BIRD or Spider scoring"},
  {"t": "Agent evaluation lab with CI gates and observability", "sub": "20-case suite in four frameworks, calibrated LLM judge, OpenTelemetry traces, Langfuse and Phoenix, regression gate in GitHub Actions"},
  {"t": "Sales call-prep agent with routing, caching and a cost dashboard", "sub": "model tiers, adaptive thinking and effort, LiteLLM gateway, Bedrock or Vertex ids, vLLM or Ollama fallback, cost per task"}
 ]
},
{
 "t": "Security and production capstone",
 "topics": [
  {"t": "Prompt-injection red team and guardrail lab", "sub": "attack suite, layered guardrails, scoped tokens and allowlists, measured attack success, compliance notes"},
  {"t": "Capstone: smart-building operations desk", "sub": "sensor MCP server, A2A specialists, Google ADK on Cloud Run, Temporal durability, eval gate, OpenTelemetry, Docker and Kubernetes with Vault"}
 ]
}
```

Also update in `course/projects.md` (when the other agent is done): the intro table, the count "nine" wording and the `#section` cross-links of each new project. Section ids to link: mcp, memory, multiagent, frameworks, platforms, dataagents, eval, production, claudeplatform, realmodels.
