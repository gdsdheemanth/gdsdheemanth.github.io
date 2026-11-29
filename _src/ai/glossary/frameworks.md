Agent frameworks and SDKs and the key concepts in each, plus the managed platforms that run agents, including the current Google Cloud names.

## A to Z

### Agent framework

A library that provides the agent loop, tool handling, state, multi-agent wiring and tracing so you do not write them yourself. Choose one whose main abstraction (graph, tree, harness, crew, typed agent) matches your design.

Learn more: [Choosing an agent framework](agentic-ai-guide.html#frameworks:0.0)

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

### Agent Search

Google Cloud's managed search and retrieval service, formerly Vertex AI Search, which can run a whole RAG pipeline with grounding.

Learn more: [RAG fundamentals for agents](agentic-ai-guide.html#memory:2.0)

### AutoGen

Microsoft's research framework for multi-agent conversations. It has been succeeded, together with Semantic Kernel, by Microsoft Agent Framework.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Checkpointer

The LangGraph component that saves graph state after every step to a store such as PostgreSQL, keyed by `thread_id`. It enables resume, interrupts and time travel.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Claude Agent SDK

Anthropic's library that exposes the Claude Code harness for your own agents: built-in tools, in-process MCP tools, subagents, hooks, permissions and sessions.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### Claude Code

Anthropic's agentic coding tool that runs in a terminal or IDE, reads and edits files and runs commands under permission rules. The Claude Agent SDK is built on the same harness.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### CrewAI

A framework built around role-playing agents with goals, tasks assigned to them, and crews that run the tasks sequentially or under a manager. Flows add structured, event-driven control.

Learn more: [CrewAI](agentic-ai-guide.html#frameworks:2.0)

### DSPy

A framework that treats prompts as programs: you declare signatures (inputs and outputs) and modules, and optimisers such as MIPROv2 and GEPA tune the prompts and examples against a metric.

Learn more: [PydanticAI, DSPy and LlamaIndex](agentic-ai-guide.html#frameworks:2.2)

### Gemini Enterprise Agent Platform

Google Cloud's AI platform, formerly Vertex AI, for models, agent building, the managed Agent Runtime, sessions, memory and search. In this course it is the optional managed path.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Google Agent Development Kit (ADK)

Google's open-source agent framework. Agents with tools run through a `Runner` that emits events and keeps session state; agents form trees with `sub_agents`. In ADK 2.x, graph `Workflow`s replace the older Sequential, Parallel and Loop agents.

Learn more: [Google Agent Development Kit (ADK)](agentic-ai-guide.html#frameworks:1.2)

### Google Kubernetes Engine (GKE)

Google Cloud's managed Kubernetes, the path for agents and self-served models that need GPUs or full control on Google Cloud. Cloud Run is the simpler serverless option for containers.

Learn more: [Running agents on Google Cloud](agentic-ai-guide.html#platforms:1.1)

### Hooks

Code that runs at fixed points in an agent's life, such as before a tool call, to log, modify or block it. In the Claude Agent SDK, hooks are the first layer of permission checks.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### LangChain

A Python and JavaScript library of model, tool and retriever integrations. Its `create_agent` builds an agent that compiles to a LangGraph graph, with middleware for things like summarisation and approvals.

Learn more: [LangChain core concepts for agents](agentic-ai-guide.html#frameworks:1.1)

### LangGraph

A low-level framework for agents as state graphs: a typed state, nodes that update it and edges that choose the next node, with checkpoints after every step, interrupts and time travel.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### LiteLlm (ADK)

The ADK model wrapper that routes calls through LiteLLM, letting ADK agents use local models on vLLM or Ollama and non-Google providers.

Learn more: [Google Agent Development Kit (ADK)](agentic-ai-guide.html#frameworks:1.2)

### LlamaIndex

A data-first framework for building retrieval and agents over documents: readers, indexes and query engines, which can be exposed as tools, plus event-driven workflows and a `FunctionAgent`.

Learn more: [PydanticAI, DSPy and LlamaIndex](agentic-ai-guide.html#frameworks:2.2)

### Microsoft Agent Framework

Microsoft's open-source successor to AutoGen and Semantic Kernel, with agents, sessions and typed graph workflows with checkpoints, plus prebuilt orchestrations such as handoff and group chat.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Middleware

Code that wraps each model or tool call in a framework to add behaviour such as summarisation, retries, guardrails or human approval without changing the agent itself. Used heavily in LangChain 1.x.

Learn more: [LangChain core concepts for agents](agentic-ai-guide.html#frameworks:1.1)

### OpenAI Agents SDK

OpenAI's lightweight framework: agents with instructions and tools, a `Runner`, handoffs between agents, guardrails that trip on bad input or output, sessions and built-in tracing. Local models work through its Chat Completions model class.

Learn more: [OpenAI Agents SDK](agentic-ai-guide.html#frameworks:1.4)

### Permission mode

A setting in the Claude Agent SDK and Claude Code that sets the default for tool approval, for example asking before every edit or accepting edits automatically. Hooks, deny and ask rules are checked before it.

Learn more: [Claude Agent SDK](agentic-ai-guide.html#frameworks:1.3)

### PydanticAI

A typed Python agent framework from the Pydantic team: dependencies are injected through `RunContext`, outputs are validated with retries, and `TestModel` lets you test agents without a real model.

Learn more: [PydanticAI, DSPy and LlamaIndex](agentic-ai-guide.html#frameworks:2.2)

### Reducer

A function that says how to merge a new value into a state key, such as appending to a list instead of replacing it. LangGraph uses reducers when several nodes write the same key.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Runner

The object in ADK and the OpenAI Agents SDK that executes an agent: it runs the loop, calls tools, manages session state and streams events.

Learn more: [Google Agent Development Kit (ADK)](agentic-ai-guide.html#frameworks:1.2)

### Semantic Kernel

Microsoft's earlier SDK for adding AI to applications with plugins and planners, now folded into Microsoft Agent Framework.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Send (LangGraph)

A LangGraph API that starts one run of a node per item, for map-style fan-out such as one worker per document, with a reducer collecting the results.

Learn more: [Orchestrator-workers](agentic-ai-guide.html#patterns:0.3)

### StateGraph

The LangGraph class for defining a graph: you give it a state schema, add nodes and edges (including conditional edges), and compile it, optionally with a checkpointer.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)

### Time travel

Going back to an earlier checkpoint of a LangGraph thread to inspect it, or to change the state and run forward again from there. Handy for debugging agent runs.

Learn more: [LangGraph](agentic-ai-guide.html#frameworks:1.0)
