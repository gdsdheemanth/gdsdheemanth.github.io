Agent frameworks and SDKs and the key concepts in each, plus the managed platforms that run agents, including the current Google Cloud names.

## A to Z

### Advisor tool

A server-side tool in which a cheaper executor model asks a stronger advisor model for a plan within one request. It suits long agent work where most turns are routine and the plan matters.

Learn more: [Anthropic-schema client tools](agentic-ai-guide.html#claudeplatform:1.3)

### Agent Bricks

The Databricks agent developer platform for building and deploying agents. Its pieces include a CLI, a runtime that hosts agents from any framework, durable execution, a sandbox for code the agent writes, memory and sessions, MCP tools and tracing.

Learn more: [Databricks Agent Bricks, Genie and Unity governance](agentic-ai-guide.html#dataplatforms:0.1)

### Agent framework

A library that provides the agent loop, tool handling, state, multi-agent wiring and tracing so you do not write them yourself. Choose one whose main abstraction (graph, tree, harness, crew, typed agent) matches your design.

Learn more: [Choosing an agent framework](agentic-ai-guide.html#frameworks:0.0)

### Agent Graph

What Salesforce says Agent Script is compiled into. Each turn walks the graph from session state, with deterministic nodes running as code.

Learn more: [Salesforce Agentforce and other enterprise SaaS agent platforms](agentic-ai-guide.html#agentbuilders:3.0)

### Agent harness

The runtime around a model that turns it into a working agent: the loop, built-in tools, permissions, context management and session handling. Claude Code is a harness; the Claude Agent SDK exposes it as a library.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### Agent Platform Memory Bank

The Google Cloud managed long-term memory service on Gemini Enterprise Agent Platform. It extracts and recalls memories per user from conversation events.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Agent Platform Sessions

The Google Cloud managed service that stores agent conversation sessions and state on Gemini Enterprise Agent Platform, used by ADK's `VertexAiSessionService`.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Agent Runtime

The managed runtime for deploying and scaling agents on Gemini Enterprise Agent Platform, formerly called Agent Engine. ADK agents deploy to it with `adk deploy agent_engine`.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Agent Script

The file format behind an Agentforce agent, kept in a local .agent file under version control. Instructions are either deterministic logic with -> or prompt text with |, so code decides which message applies.

Learn more: [Salesforce Agentforce and other enterprise SaaS agent platforms](agentic-ai-guide.html#agentbuilders:3.0)

### Agent Search

Google Cloud's managed search and retrieval service, formerly Vertex AI Search, which can run a whole RAG pipeline with grounding.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### Agent test spec

A YAML file for the Salesforce CLI naming an agent and its test cases, each with an utterance and an expected topic. It reruns after every change, unlike a person trying the agent in preview.

Learn more: [Salesforce Agentforce and other enterprise SaaS agent platforms](agentic-ai-guide.html#agentbuilders:3.0)

### AgentCore Gateway

The AgentCore service that turns APIs and Lambda functions into MCP tools that agents can call.

Learn more: [AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents](agentic-ai-guide.html#agentbuilders:1.0)

### AgentCore managed harness

A way to build on AgentCore by declaring the model, system prompt and tools in configuration and letting AgentCore run the loop in a microVM per session. The course notes it is powered by Strands and can be exported to Strands code.

Learn more: [AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents](agentic-ai-guide.html#agentbuilders:1.0)

### AgentCore Runtime

The serverless hosting service of AgentCore, with session isolation, that runs agent code written with any framework. It is the choice when a team wants to own the loop.

Learn more: [AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents](agentic-ai-guide.html#agentbuilders:1.0)

### Agno

A small open-source Python agent framework where tools are plain functions and the docstring is the description. A call to `agent.run(...)` returns an object with the answer and the tool calls.

Learn more: [smolagents, Haystack and Agno](agentic-ai-guide.html#agentbuilders:0.1)

### AI SDK UI

The front-end half of the Vercel AI SDK: framework-agnostic hooks useChat, useCompletion and useObject, shipped as packages such as @ai-sdk/react. AI SDK Core is the server side.

Learn more: [Generative UI and agent front-ends](agentic-ai-guide.html#interfaces:0.0)

### Aider

An open-source terminal coding agent that works with almost any model, including local ones. It documents repository maps and a choice of edit formats.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### Amazon Bedrock AgentCore

The managed layer for running agents on AWS, made of services that can be used together or alone: Runtime, Memory, Gateway, Identity, Code Interpreter and observability. It accepts agents written in any framework.

Learn more: [AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents](agentic-ai-guide.html#agentbuilders:1.0)

### Apache Airflow

A widely used scheduler where pipelines are written as DAGs of tasks, for example with the TaskFlow API. If a company already runs it, the course advises putting the agent in a task and keeping its tools small.

Learn more: [Orchestrators for agent jobs: Prefect and Dagster beside Temporal and Airflow](agentic-ai-guide.html#agentbuilders:2.1)

### assistant-ui

A library of editable chat thread and composer components with a runtime for streaming, tool calls, attachments and thread history, across React, React Native, Vue, Solid and Svelte.

Learn more: [Generative UI and agent front-ends](agentic-ai-guide.html#interfaces:0.0)

### Atlas Reasoning Engine

The reasoning engine in Salesforce Agentforce, which breaks a request into smaller tasks, evaluates each step and plans until the job is done.

Learn more: [Salesforce Agentforce and other enterprise SaaS agent platforms](agentic-ai-guide.html#agentbuilders:3.0)

### AutoGen

Microsoft's research framework for multi-agent conversations. It has been succeeded, together with Semantic Kernel, by Microsoft Agent Framework.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Bedrock Agents Classic

The older Amazon Bedrock Agents service. Existing agents keep working, but its model catalogue is frozen and new models arrive only through AgentCore.

Learn more: [AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents](agentic-ai-guide.html#agentbuilders:1.0)

### ChatKit

OpenAI's embeddable chat UI with file attachments, interactive widgets and tool calls, backed by your own server using the ChatKit Python SDK. The docs say to keep the OpenAI key on the server and authenticate every user.

Learn more: [Generative UI and agent front-ends](agentic-ai-guide.html#interfaces:0.0)

### Checkpointer

The LangGraph component that saves graph state after every step to a store such as PostgreSQL, keyed by `thread_id`. It enables resume, interrupts and time travel.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Claude Agent SDK

Anthropic's library that exposes the Claude Code harness for your own agents: built-in tools, in-process MCP tools, subagents, hooks, permissions and sessions.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### Claude Code

Anthropic's agentic coding tool that runs in a terminal or IDE, reads and edits files and runs commands under permission rules. The Claude Agent SDK is built on the same harness.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### Claude Code plugin

A bundle of skills, agents, hooks and MCP servers described by a `plugin.json` manifest and shared through marketplaces.

Learn more: [Claude Code as an agent platform](agentic-ai-guide.html#claudeplatform:2.2)

### Claude Managed Agents

A pre-built agent harness that runs on Anthropic's infrastructure and gives a team the agent loop, tool execution and a sandboxed environment. It is built from agents, environments, sessions and events.

Learn more: [Claude Managed Agents](agentic-ai-guide.html#claudeplatform:2.0)

### Claude Platform on AWS

A way to use Claude on AWS with near parity with the Claude API, taking beta features through the `anthropic-beta` header.

Learn more: [Claude on Bedrock, Google Cloud, Microsoft Foundry and AWS](agentic-ai-guide.html#claudeplatform:2.3)

### Claude Projects

Claude workspaces with their own chat histories, project instructions and a knowledge base of files. On paid plans retrieval is used when knowledge nears the context limit, and sharing is limited to Team and Enterprise plans.

Learn more: [No-code assistants: Claude Projects, custom GPTs and Gemini Gems](agentic-ai-guide.html#interfaces:0.2)

### CLAUDE.md

The file that holds standing instructions for Claude Code, at the project root or in the user's home folder. Files can import other files.

Learn more: [Claude Code as an agent platform](agentic-ai-guide.html#claudeplatform:2.2)

### Cline

An open-source coding agent for VS Code, JetBrains and the command line that uses the reader's own provider and key.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### Code agent

An agent whose action is a short piece of Python that calls its tools like functions, so one step can do what a tool-calling agent needs several calls for. Every step runs model-written code, so it must run in a sandbox.

Learn more: [smolagents, Haystack and Agno](agentic-ai-guide.html#agentbuilders:0.1)

### CodeAgent

The smolagents agent type that writes its actions as Python code instead of JSON tool calls. Code composes functions, keeps objects between steps and can run in an executor such as blaxel, E2B, Modal or Docker.

Learn more: [Data-science and notebook agents](agentic-ai-guide.html#dataplatforms:1.0)

### Codex

OpenAI's coding agent, offered as a CLI, IDE extension, desktop app and cloud service. It reads `AGENTS.md` files and its CLI is Apache-2.0.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### CopilotKit

A front-end library for chat, generative UI and human approvals, with shared state and threads, across React, Vue, Angular and React Native. It connects to many agent frameworks.

Learn more: [Generative UI and agent front-ends](agentic-ai-guide.html#interfaces:0.0)

### CrewAI

A framework built around role-playing agents with goals, tasks assigned to them, and crews that run the tasks sequentially or under a manager. Flows add structured, event-driven control.

Learn more: [CrewAI](agentic-ai-guide.html#frameworks:2.0)

### Cursor

A coding product with a desktop Agents Window, a terminal CLI and cloud agents, with a picker over several providers' models and support for rules, MCP and hooks.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### Custom GPT

A customised ChatGPT with instructions, up to 20 knowledge files and optional actions that call APIs you define. The OpenAI page read says custom GPTs are retiring and gives a standard retirement date of December 11, 2026.

Learn more: [No-code assistants: Claude Projects, custom GPTs and Gemini Gems](agentic-ai-guide.html#interfaces:0.2)

### Dagster

An orchestrator that models the data a job produces: an `@asset` is a named result, with retry policies, asset checks and schedules. It fits work where the question is which table is stale.

Learn more: [Orchestrators for agent jobs: Prefect and Dagster beside Temporal and Airflow](agentic-ai-guide.html#agentbuilders:2.1)

### Deep Agents

LangChain's agent harness built on LangChain and LangGraph, created with create_deep_agent. It adds a write_todos planning tool, a virtual file system, summarisation and a task tool for subagents.

Learn more: [Harness engineering for long-running agents](agentic-ai-guide.html#production:4.2)

### Dify

A low-code app builder with workflows, chatflows, agents and knowledge (RAG), run with Docker Compose.

Learn more: [n8n, Dify, Flowise, Langflow and Zapier](agentic-ai-guide.html#agentbuilders:2.0)

### DSPy

A framework that treats prompts as programs: you declare signatures (inputs and outputs) and modules, and optimisers such as MIPROv2 and GEPA tune the prompts and examples against a metric.

Learn more: [PydanticAI, DSPy and LlamaIndex](agentic-ai-guide.html#frameworks:2.2)

### Fabric data agent

A Microsoft Fabric feature for conversational question answering over data in OneLake, generally available according to the docs. It works from up to five sources, answers with read queries only and runs with the asking user's own permissions.

Learn more: [Microsoft Fabric data agents and Purview](agentic-ai-guide.html#dataplatforms:0.2)

### Fireworks AI

A hosted inference service for open models that takes the OpenAI `tools` parameter with `tool_choice` set to auto, none, required or a named function.

Learn more: [Hosted open-model inference](agentic-ai-guide.html#models:2.1)

### Flow (Genkit)

The unit of work in Genkit: a function with input and output schemas, so each run is a typed call that traces cleanly and is easy to test.

Learn more: [Google: Genkit and the agent platform in practice](agentic-ai-guide.html#agentbuilders:1.2)

### Foundry Agent Service

The Microsoft Foundry service that hosts agents. It supports prompt agents and hosted agents.

Learn more: [Microsoft: Copilot Studio and Microsoft Foundry](agentic-ai-guide.html#agentbuilders:1.1)

### Gemini Enterprise Agent Platform

Google Cloud's AI platform, formerly Vertex AI, for models, agent building, the managed Agent Runtime, sessions, memory and search. In this course it is the optional managed path.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Gemini Gems

Saved custom versions of Gemini with a name, instructions and optional knowledge files. The docs read describe a transition to skills on personal accounts.

Learn more: [No-code assistants: Claude Projects, custom GPTs and Gemini Gems](agentic-ai-guide.html#interfaces:0.2)

### Gemini Interactions API

Google's newer Gemini interface, where the server keeps history by default and a request sends only new input plus the previous interaction id.

Learn more: [Google Gemini API](agentic-ai-guide.html#models:0.2)

### Gemini Live API

Google's API for voice and video sessions with Gemini over WebRTC or WebSocket, with session length limits unless session management is used.

Learn more: [Google Gemini API](agentic-ai-guide.html#models:0.2)

### Genkit

An open-source framework for AI apps and agents with TypeScript, Go and Python support, a developer UI and traces. Its unit of work is a flow with schemas, and it can deploy to Firebase, Cloud Run, AWS Lambda or any host.

Learn more: [Google: Genkit and the agent platform in practice](agentic-ai-guide.html#agentbuilders:1.2)

### GitHub Copilot cloud agent

The Copilot agent that runs on GitHub's side, rather than on the developer's machine, and works on tasks that start in GitHub. It sits beside Copilot CLI and IDE agents.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### Google Agent Development Kit (ADK)

Google's open-source agent framework. Agents with tools run through a `Runner` that emits events and keeps session state; agents form trees with `sub_agents`. In ADK 2.x, graph `Workflow`s replace the older Sequential, Parallel and Loop agents.

Learn more: [Google Agent Development Kit (ADK)](agentic-ai-guide.html#frameworks:1.2)

### Google Kubernetes Engine (GKE)

Google Cloud's managed Kubernetes, the path for agents and self-served models that need GPUs or full control on Google Cloud. Cloud Run is the simpler serverless option for containers.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Groq

A hosted inference service that separates local tools, which you run and loop on, from built-in tools that it runs itself.

Learn more: [Hosted open-model inference](agentic-ai-guide.html#models:2.1)

### Guidance

A small language where text, choices and generation mix in one program, using calls such as `select`, `gen(regex=...)` and a JSON schema. It controls decoding, so it needs local weights or a supported backend.

Learn more: [Typed-output libraries: Instructor, Outlines and Guidance](agentic-ai-guide.html#agentbuilders:0.2)

### Haystack

An open-source framework from deepset built around the `Pipeline`, a set of components with named inputs and outputs that are connected together. It suits steps such as retrieve, build a prompt and generate, and a pipeline does not loop unless the `Agent` component is used.

Learn more: [smolagents, Haystack and Agno](agentic-ai-guide.html#agentbuilders:0.1)

### Headless mode

Running Claude Code once from a script with `claude -p`, with output as text, JSON or a stream, which is how it is used in CI. Permissions must never be bypassed on a runner that holds secrets and untrusted input.

Learn more: [Claude Code as an agent platform](agentic-ai-guide.html#claudeplatform:2.2)

### Hooks

Code that runs at fixed points in an agent's life, such as before a tool call, to log, modify or block it. In the Claude Agent SDK, hooks are the first layer of permission checks.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### Hosted agent

A Foundry agent that runs the team's own code or framework, such as Microsoft Agent Framework or LangGraph, on Foundry's hosting.

Learn more: [Microsoft: Copilot Studio and Microsoft Foundry](agentic-ai-guide.html#agentbuilders:1.1)

### Hugging Face Inference Providers

A router over several inference providers, charging the provider's price with no markup. Suffixes such as `:cheapest` and `:fastest` change the provider per request, so the same model name can behave differently.

Learn more: [Hosted open-model inference](agentic-ai-guide.html#models:2.1)

### Instructor

A library that wraps a provider client and adds a `response_model`, so the reply is validated against a Pydantic type and retried when it does not fit. It works with any hosted model because it validates after the fact.

Learn more: [Typed-output libraries: Instructor, Outlines and Guidance](agentic-ai-guide.html#agentbuilders:0.2)

### LangChain

A Python and JavaScript library of model, tool and retriever integrations. Its `create_agent` builds an agent that compiles to a LangGraph graph, with middleware for things like summarisation and approvals.

Learn more: [LangChain core concepts for agents](agentic-ai-guide.html#frameworks:1.1)

### Langflow

A visual builder for agent flows, saved as JSON files, with an `lfx` package that can run a flow without the editor. Nodes hold Python, so an imported flow is untrusted code.

Learn more: [n8n, Dify, Flowise, Langflow and Zapier](agentic-ai-guide.html#agentbuilders:2.0)

### LangGraph

A low-level framework for agents as state graphs: a typed state, nodes that update it and edges that choose the next node, with checkpoints after every step, interrupts and time travel.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Letta

A memory-focused agent framework that began as the MemGPT research project, in which the model manages its own memory the way an operating system manages RAM. The product has changed shape over time, so older tutorials may not match it.

Learn more: [Memory frameworks: Letta, Mem0 and Zep](agentic-ai-guide.html#agentbuilders:0.3)

### LiteLlm (ADK)

The ADK model wrapper that routes calls through LiteLLM, letting ADK agents use local models on vLLM or Ollama and non-Google providers.

Learn more: [Google Agent Development Kit (ADK)](agentic-ai-guide.html#frameworks:1.2)

### LiteLLM Router

The library part of LiteLLM, where each `model_list` entry is a deployment with an alias, and routing, retries and fallbacks are handled in code. The proxy offers the same ideas as a shared service configured in `config.yaml`.

Learn more: [Gateways: LiteLLM and OpenRouter](agentic-ai-guide.html#models:2.0)

### LiveKit Agents

An open-source framework for voice agents where a worker runs an `AgentSession` with an `Agent` that holds instructions and tools. It can use a realtime model in place of the whole pipeline and supports SIP telephony and pytest-based tests.

Learn more: [Realtime APIs and voice frameworks](agentic-ai-guide.html#multimodal:0.1)

### LlamaIndex

A data-first framework for building retrieval and agents over documents: readers, indexes and query engines, which can be exposed as tools, plus event-driven workflows and a `FunctionAgent`.

Learn more: [PydanticAI, DSPy and LlamaIndex](agentic-ai-guide.html#frameworks:2.2)

### LM Studio

A desktop app that runs local models and serves them through an OpenAI-compatible server, suited to a developer laptop.

Learn more: [Local runtimes beyond Ollama and vLLM](agentic-ai-guide.html#models:2.2)

### Low-code builder

A visual tool for assembling agents and workflows from nodes and connectors instead of code. It wins when the flow is mostly connectors, the owner is not a developer and the risk is low, and code wins when logic branches a lot or needs unit tests.

Learn more: [n8n, Dify, Flowise, Langflow and Zapier](agentic-ai-guide.html#agentbuilders:2.0)

### Managed Agents environment

The container configuration a Managed Agent runs in, including whether the network is limited to an allowlist of hosts. It can be cloud-hosted or self-hosted, where the tools run in a worker the team operates.

Learn more: [Claude Managed Agents](agentic-ai-guide.html#claudeplatform:2.0)

### Mastra

A TypeScript agent framework whose tools are made with `createTool` and whose typed workflows chain steps that you draw instead of letting the model decide. Its default storage is in memory, so memory and workflow suspension need a real storage adapter in production.

Learn more: [Vercel AI SDK and Mastra for TypeScript agents](agentic-ai-guide.html#agentbuilders:0.0)

### MCP connector

A beta feature that lets the Messages API connect to a remote MCP server for you, so no MCP client has to be written. The server must be public and speak Streamable HTTP or SSE, and local stdio servers cannot be reached.

Learn more: [The MCP connector and Agent Skills](agentic-ai-guide.html#claudeplatform:1.5)

### Microsoft Agent Framework

Microsoft's open-source successor to AutoGen and Semantic Kernel, with agents, sessions and typed graph workflows with checkpoints, plus prebuilt orchestrations such as handoff and group chat.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Microsoft Copilot Studio

A low-code Microsoft product for business teams, with agents, workflows and agent flows that work with Microsoft 365 data and connectors.

Learn more: [Microsoft: Copilot Studio and Microsoft Foundry](agentic-ai-guide.html#agentbuilders:1.1)

### Microsoft Foundry

Microsoft's platform for building and governing agents, formerly called Azure AI Foundry. Its real product is governance: identity, role-based access, network isolation, policy and tracing.

Learn more: [Microsoft: Copilot Studio and Microsoft Foundry](agentic-ai-guide.html#agentbuilders:1.1)

### Middleware

Code that wraps each model or tool call in a framework to add behaviour such as summarisation, retries, guardrails or human approval without changing the agent itself. Used heavily in LangChain 1.x.

Learn more: [LangChain core concepts for agents](agentic-ai-guide.html#frameworks:1.1)

### Mutable and linked variables

The two kinds of Agent Script variable: a mutable variable can be changed by the agent, and a linked variable is read only and bound to session data, so the agent knows who it is talking to.

Learn more: [Salesforce Agentforce and other enterprise SaaS agent platforms](agentic-ai-guide.html#agentbuilders:3.0)

### n8n

A workflow automation tool with AI agent nodes and more than 1,500 integrations. A workflow is stored as JSON, and credentials are separate records that anyone who can edit the project's workflows can usually use.

Learn more: [n8n, Dify, Flowise, Langflow and Zapier](agentic-ai-guide.html#agentbuilders:2.0)

### No-code assistant

A chat assistant built from standing instructions and reference files in a vendor's app, with no code. It suits answering from documents in a given tone, and an agent is needed for your own tools, channel, schedule, logs or stability.

Learn more: [No-code assistants: Claude Projects, custom GPTs and Gemini Gems](agentic-ai-guide.html#interfaces:0.2)

### NVIDIA NIM

A container, not a shared API, that packages one model with an inference engine (vLLM or SGLang) and NVIDIA optimisations so a team can run it on its own GPUs.

Learn more: [Hosted open-model inference](agentic-ai-guide.html#models:2.1)

### OpenAI Agents SDK

OpenAI's lightweight framework: agents with instructions and tools, a `Runner`, handoffs between agents, guardrails that trip on bad input or output, sessions and built-in tracing. Local models work through its Chat Completions model class.

Learn more: [OpenAI Agents SDK](agentic-ai-guide.html#frameworks:1.4)

### OpenAI Realtime API

OpenAI's API for voice agents over one long-lived connection, with WebRTC from browsers and WebSocket from servers. A server mints a short-lived client secret so the real key never reaches the browser.

Learn more: [Realtime APIs and voice frameworks](agentic-ai-guide.html#multimodal:0.1)

### OpenHands

An open-source coding agent platform with a local web workspace, a cloud service and a Python SDK, which can use any LLM.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### OpenRouter

A hosted gateway that reaches many models through one API using `provider/model` slugs. Without preferences it weighs price, throughput and latency, and `require_parameters` stops it choosing a provider that would ignore tools.

Learn more: [Gateways: LiteLLM and OpenRouter](agentic-ai-guide.html#models:2.0)

### Outlines

A library that builds a grammar from a Pydantic model, a regular expression or a context-free grammar and applies it during decoding on a model server that supports it. It guarantees the output parses, not that it is correct.

Learn more: [Typed-output libraries: Instructor, Outlines and Guidance](agentic-ai-guide.html#agentbuilders:0.2)

### PEFT

The Hugging Face library of parameter-efficient fine-tuning methods, which includes LoRA. `get_peft_model` wraps a base model so only the small adapter is trained.

Learn more: [Fine-tuning for tool use with LoRA](agentic-ai-guide.html#tuning:0.1)

### Permission mode

A setting in the Claude Agent SDK and Claude Code that sets the default for tool approval, for example asking before every edit or accepting edits automatically. Hooks, deny and ask rules are checked before it.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### Pipecat

An open-source voice agent framework where a bot is a `Pipeline` of processors in order: transport input, speech to text, user aggregator, LLM, text to speech and transport output.

Learn more: [Realtime APIs and voice frameworks](agentic-ai-guide.html#multimodal:0.1)

### Prefect

A Python orchestrator where decorators turn functions into tracked flows and tasks with retries, timeouts, scheduling and a pause step for human approval. It is the shortest route to making one Python script reliable.

Learn more: [Orchestrators for agent jobs: Prefect and Dagster beside Temporal and Airflow](agentic-ai-guide.html#agentbuilders:2.1)

### Prompt agent

A declarative Foundry agent made of a model, instructions and tools, which Foundry hosts with no code for the team to maintain.

Learn more: [Microsoft: Copilot Studio and Microsoft Foundry](agentic-ai-guide.html#agentbuilders:1.1)

### PydanticAI

A typed Python agent framework from the Pydantic team: dependencies are injected through `RunContext`, outputs are validated with retries, and `TestModel` lets you test agents without a real model.

Learn more: [PydanticAI, DSPy and LlamaIndex](agentic-ai-guide.html#frameworks:2.2)

### Reducer

A function that says how to merge a new value into a state key, such as appending to a list instead of replacing it. LangGraph uses reducers when several nodes write the same key.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Runner

The object in ADK and the OpenAI Agents SDK that executes an agent: it runs the loop, calls tools, manages session state and streams events.

Learn more: [Google Agent Development Kit (ADK)](agentic-ai-guide.html#frameworks:1.2)

### Salesforce Agentforce

Salesforce's agent platform, with an Agent Builder where you configure an agent, its subagents and actions. It suits cases where the data and automations already live in Salesforce and administrators own the agent.

Learn more: [Salesforce Agentforce and other enterprise SaaS agent platforms](agentic-ai-guide.html#agentbuilders:3.0)

### Semantic Kernel

Microsoft's earlier SDK for adding AI to applications with plugins and planners, now folded into Microsoft Agent Framework.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Send (LangGraph)

A LangGraph API that starts one run of a node per item, for map-style fan-out such as one worker per document, with a reducer collecting the results.

Learn more: [Orchestrator-workers](agentic-ai-guide.html#patterns:0.3)

### smolagents

A small Hugging Face library with two agent classes: `ToolCallingAgent`, which makes one JSON tool call per step, and `CodeAgent`, which writes its action as Python code. It has the least ceremony of the frameworks covered, but code actions need an execution sandbox.

Learn more: [smolagents, Haystack and Agno](agentic-ai-guide.html#agentbuilders:0.1)

### Snowflake Cortex Agents

Snowflake's fully managed agent platform that runs inside its governed environment, looping through plan, use tools, reflect and respond. An agent is a schema-level object bundling the model, tools, orchestration settings and instructions, and the model value auto lets Snowflake pick the best available model.

Learn more: [Snowflake Cortex Agents](agentic-ai-guide.html#dataplatforms:0.0)

### StateGraph

The LangGraph class for defining a graph: you give it a state schema, add nodes and edges (including conditional edges), and compile it, optionally with a checkpointer.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Strands Agents

An open-source Python package from AWS with a model-driven loop: an `Agent` gets a model, a system prompt and tools, and the model decides which tool to call until it answers. It runs anywhere, including on AgentCore Runtime.

Learn more: [AWS: Strands Agents, Bedrock AgentCore and Bedrock Agents](agentic-ai-guide.html#agentbuilders:1.0)

### SWE-agent

A research coding agent configured by one YAML file and run from the command line. Its repository says development has moved to mini-swe-agent.

Learn more: [The products: Claude Code, Codex, Cursor, Copilot, Aider, Cline, OpenHands, SWE-agent](agentic-ai-guide.html#codingagents:0.1)

### Time travel

Going back to an earlier checkpoint of a LangGraph thread to inspect it, or to change the state and run forward again from there. Handy for debugging agent runs.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Together AI

A hosted inference service for open models with chat completions, streaming, tools and `response_format`.

Learn more: [Hosted open-model inference](agentic-ai-guide.html#models:2.1)

### ToolLoopAgent

The agent class of the Vercel AI SDK. It takes a model, instructions, tools and a stop rule, then calls tools until the model answers or the step cap is reached.

Learn more: [Vercel AI SDK and Mastra for TypeScript agents](agentic-ai-guide.html#agentbuilders:0.0)

### TRL

The Hugging Face library for training language models after pretraining. It provides `SFTTrainer` for supervised fine-tuning and `GRPOTrainer` for reinforcement learning from outcomes.

Learn more: [Fine-tuning for tool use with LoRA](agentic-ai-guide.html#tuning:0.1)

### Vault (Managed Agents)

A store of credentials for one end user, so a Managed Agent can call tools on that person's behalf without the secrets sitting in the prompt.

Learn more: [Claude Managed Agents](agentic-ai-guide.html#claudeplatform:2.0)

### Vercel AI SDK

A TypeScript library, installed as the npm package `ai`, whose agent class `ToolLoopAgent` runs the tool loop for you from a model, instructions, tools and a stop rule. It streams to chat pages through helpers for the React `useChat` hook.

Learn more: [Vercel AI SDK and Mastra for TypeScript agents](agentic-ai-guide.html#agentbuilders:0.0)

### Zapier MCP

A server from Zapier that exposes its apps and actions to any MCP client over Streamable HTTP, so an agent can use hosted automations as tools.

Learn more: [n8n, Dify, Flowise, Langflow and Zapier](agentic-ai-guide.html#agentbuilders:2.0)

### Zep

A hosted memory service built around a temporal context graph. Messages go into a thread that belongs to a user, and Zep extracts entities and facts and records when each fact was true.

Learn more: [Memory frameworks: Letta, Mem0 and Zep](agentic-ai-guide.html#agentbuilders:0.3)
