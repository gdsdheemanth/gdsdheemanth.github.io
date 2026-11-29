Terms for systems in which several agents cooperate: how work and control pass between them, how they share state, how they reach agreement, and how such systems fail.

## A to Z

### Agent as a tool

Wrapping an agent so another agent can call it like a function and get its result back, while the caller stays in control. In the OpenAI Agents SDK it is `agent.as_tool()`; in Google ADK, `AgentTool`.

Learn more: [Supervisor and hierarchical architectures](agentic-ai-guide.html#multiagent:0.1)

### Blackboard architecture

A shared workspace where agents post partial results and each agent runs when the inputs it needs appear. Writes should be versioned and carry their author.

Learn more: [Shared state, blackboards and message passing](agentic-ai-guide.html#multiagent:1.0)

### Context isolation

Giving each agent or subagent its own fresh context with only what it needs, so one long task does not fill a single window with everything. The main reason multi-agent systems help.

Learn more: [Subagents and context isolation](agentic-ai-guide.html#multiagent:0.3)

### Correlation id

An id carried on every message that belongs to the same piece of work, so logs, traces and replies across agents can be joined back together.

Learn more: [Shared state, blackboards and message passing](agentic-ai-guide.html#multiagent:1.0)

### Dead letter queue

A place where messages that fail processing repeatedly are parked for inspection instead of being retried forever. Borrowed from messaging systems such as Kafka and RabbitMQ.

Learn more: [Shared state, blackboards and message passing](agentic-ai-guide.html#multiagent:1.0)

### Effort scaling

Telling a lead agent how many subagents and tool calls a task deserves, so a simple question does not spawn ten researchers.

Learn more: [Subagents and context isolation](agentic-ai-guide.html#multiagent:0.3)

### Error compounding

Small error rates multiplying across many steps or agents: ten steps that are each 95% reliable succeed together only about 60% of the time.

Learn more: [How multi-agent systems fail](agentic-ai-guide.html#multiagent:1.2)

### Group chat

A multi-agent style, popularised by AutoGen, in which agents take turns in a shared conversation and a selector picks the next speaker. Good for exploration, hard to test in production.

Learn more: [Microsoft Agent Framework (AutoGen and Semantic Kernel)](agentic-ai-guide.html#frameworks:2.1)

### Handoff

Passing control of a conversation from one agent to another, usually through a tool such as `transfer_to_billing`. The new agent then talks to the user directly; persist which agent is active.

Learn more: [Handoffs and swarm architectures](agentic-ai-guide.html#multiagent:0.2)

### Hierarchical agents

Teams of agents under managers, where each team looks like a single agent to the level above. Keep it to about two levels.

Learn more: [Supervisor and hierarchical architectures](agentic-ai-guide.html#multiagent:0.1)

### Message passing

Agents communicating by sending messages through a queue or bus rather than sharing memory. Messages need ids, schemas and idempotent handlers.

Learn more: [Shared state, blackboards and message passing](agentic-ai-guide.html#multiagent:1.0)

### Multi-agent debate

Several agents argue for answers over a few rounds and a judge or vote decides. It can help when agents bring different evidence, but often does no better than simple voting at equal cost.

Learn more: [Debate, voting and consensus](agentic-ai-guide.html#multiagent:1.1)

### Multi-agent system

A system in which several agents, each with its own prompt, tools and context, work together on a task. It costs far more tokens than one agent, so use it for parallel, separable work.

Learn more: [Why and when to use multiple agents](agentic-ai-guide.html#multiagent:0.0)

### Multi-Agent System Failure Taxonomy (MAST)

A research taxonomy of 14 ways multi-agent systems fail, grouped into system design issues, inter-agent misalignment and task verification. Useful as a checklist when reading traces.

Learn more: [How multi-agent systems fail](agentic-ai-guide.html#multiagent:1.2)

### Separation of duties

Giving different agents different permissions, for example one that writes SQL and another that approves it, so no single agent can do harm alone.

Learn more: [Why and when to use multiple agents](agentic-ai-guide.html#multiagent:0.0)

### Shared state

One state object that several agents read and write, such as a LangGraph state schema. Use reducers where many agents write the same key and one owner per key otherwise.

Learn more: [Shared state, blackboards and message passing](agentic-ai-guide.html#multiagent:1.0)

### Subagent

A helper agent spawned by a lead agent with a fresh context and a detailed brief, which works on one focused job and returns a summary instead of its full transcript.

Learn more: [Subagents and context isolation](agentic-ai-guide.html#multiagent:0.3)

### Supervisor

A manager agent whose tools are other agents: it delegates tasks, receives the results and decides what happens next. Validate its targets and cap delegations.

Learn more: [Supervisor and hierarchical architectures](agentic-ai-guide.html#multiagent:0.1)

### Swarm

A multi-agent style without a central manager, in which agents hand control directly to one another based on capability. Needs allow-lists of who may hand off to whom and a cap per turn.

Learn more: [Handoffs and swarm architectures](agentic-ai-guide.html#multiagent:0.2)

### Sycophancy and conformity

Models tending to agree with what they are shown or with the majority. In debates and reviews it makes agents give in rather than catch errors.

Learn more: [Debate, voting and consensus](agentic-ai-guide.html#multiagent:1.1)
