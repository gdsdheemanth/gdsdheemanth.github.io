Terms for keeping agents safe and accountable: prompt injection and the attacks that follow from it, guardrails, permissions and identity, alignment, and the regulation that applies to AI systems.

## A to Z

### AI literacy

The EU AI Act duty (Article 4, from 2 February 2025) for providers and deployers to make sure staff who operate AI systems understand them well enough to use them properly.

Learn more: [Responsible AI and compliance for agents](agentic-ai-guide.html#production:2.2)

### Alignment

Making an AI system's behaviour match the intentions and values of the people it serves, including refusing harmful requests. Done in training (for example RLHF and constitutional methods) and reinforced by guardrails around the model.

Learn more: [Responsible AI and compliance for agents](agentic-ai-guide.html#production:2.2)

### Allowlist

An explicit list of what is permitted, such as tools, domains or tables, with everything else denied. Safer than a blocklist, which tries to name everything that is forbidden.

Learn more: [Tool security and permissions](agentic-ai-guide.html#tools:1.3)

### Annex III

The part of the EU AI Act that lists use areas which make a system high-risk. An example in the course is a CV screener.

Learn more: [EU AI Act obligations and agent payments with human approval](agentic-ai-guide.html#production:3.1)

### Anti-bot limits

The ways sites decide whether an automated visitor is welcome. The course does not cover evading detection: an agent that cannot proceed should stop and report.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### Approval gate

A point where an agent must get a person's explicit yes before an irreversible, costly or external action. The approval should be bound to the exact call it approved.

Learn more: [Tool security and permissions](agentic-ai-guide.html#tools:1.3)

### Article 50 transparency duties

The EU AI Act rules that say people must be told when they deal with an AI system unless it is obvious, and that generated content must be marked in a machine-readable way.

Learn more: [EU AI Act obligations and agent payments with human approval](agentic-ai-guide.html#production:3.1)

### Audit log

An append-only record of what an agent did: run, user, tool, arguments, decision, reason and result. Store it where the agent cannot change it.

Learn more: [Tool security and permissions](agentic-ai-guide.html#tools:1.3)

### CaMeL

A research design that defends against prompt injection by having a trusted model write a plan before any untrusted data is read, and tracking where each value came from so tools can refuse tainted inputs at sensitive sinks.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Check Point AI Guardrails

The product name now used in the documentation for what was Lakera Guard, a hosted API that takes OpenAI-style messages and returns whether the content was flagged.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### Confused deputy

An attack where a program with more privileges is tricked into using them for someone who has fewer. An MCP server that forwards a user's token, or an agent that obeys an injected instruction, can become one.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Data exfiltration

Sending private data out to an attacker, for example by an agent putting secrets into a URL, an email or a rendered image link. Cut the outbound path with egress allow-lists.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Detection rate

The share of real attacks that a guard flags. It is paired with the false-positive rate to judge a guard.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### Direct prompt injection

A user typing instructions meant to override the system prompt, such as "ignore previous instructions". Closely related to jailbreaking.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Dual LLM pattern

A defence in which a privileged model with tools never reads untrusted text, while a quarantined model with no tools processes it and returns only constrained values.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Egress control

Restricting which network destinations an agent and its tools can reach, through allow-lists in the tool and network policies or an egress proxy. The most reliable way to stop exfiltration.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### EU AI Act

The European Union's AI regulation (Regulation (EU) 2024/1689), applied in stages. It bans some practices, sets duties for high-risk systems by use case, transparency duties for systems that talk to people or generate content, and rules for general-purpose AI models.

Learn more: [Responsible AI and compliance for agents](agentic-ai-guide.html#production:2.2)

### Excessive agency

Giving an agent more tools, permissions or autonomy than its task needs, so a mistake or an injection can do real damage. Listed as LLM06 in the OWASP Top 10 for LLM Applications.

Learn more: [Tool security and permissions](agentic-ai-guide.html#tools:1.3)

### Fail closed

A policy where a guard that times out or errors blocks the action instead of letting it through. It is chosen for risky steps, with latency and failure measured per call site.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### False-positive rate

The share of harmless inputs that a guard wrongly flags. A high rate teaches users the agent is useless.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### General-purpose AI (GPAI) model

The EU AI Act term for foundation models offered to others. Their providers have documentation, copyright and training-data summary duties from 2 August 2025, and more for models with systemic risk.

Learn more: [Responsible AI and compliance for agents](agentic-ai-guide.html#production:2.2)

### Guardrails

Checks around a model that validate inputs and outputs against rules: scope and length limits, PII redaction, schema and domain checks, policy and safety classifiers. Tools include Guardrails AI, NeMo Guardrails and Llama Guard.

Learn more: [Guardrails](agentic-ai-guide.html#production:0.2)

### Hash-chained audit log

An audit log where each entry includes a hash of the one before it, so quietly rewriting history breaks the chain. It detects an edited or deleted entry in the middle, but not a rewrite of the whole chain, so the latest hash must be kept where writers cannot reach it.

Learn more: [EU AI Act obligations and agent payments with human approval](agentic-ai-guide.html#production:3.1)

### High-risk AI system

An EU AI Act category defined by use, such as hiring, credit scoring or access to essential services. Such systems need risk management, documentation, logging and human oversight; for Annex III uses the duties apply from 2 December 2027 after the 2026 delay.

Learn more: [Responsible AI and compliance for agents](agentic-ai-guide.html#production:2.2)

### Indirect prompt injection

Instructions hidden in content the agent reads, such as a web page, an email, a document or a tool result, that try to make it act for the attacker. The main security risk for agents that read untrusted data.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Jailbreak

A prompt crafted to get a model to ignore its safety training or rules, for example through role-play or obfuscation.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Least privilege

Giving an agent only the permissions its task needs, for as short a time as possible: read-only by default, narrow scopes, short-lived credentials.

Learn more: [Tool security and permissions](agentic-ai-guide.html#tools:1.3)

### Lethal trifecta

Simon Willison's name for the dangerous combination of access to private data, exposure to untrusted content, and the ability to communicate externally. An agent with all three can be made to leak data; remove one leg.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Llama Guard

An open-weight safety classifier model from Meta that labels prompts and responses against a policy of harm categories. Often used as an input or output guardrail.

Learn more: [Guardrails](agentic-ai-guide.html#production:0.2)

### Memory poisoning

Planting false or malicious content in an agent's long-term memory, often by injection, so it affects later sessions. Store sources with memories and check what is written.

Learn more: [Long-term memory: semantic, episodic and procedural](agentic-ai-guide.html#memory:1.0)

### Model Armor

A Google Cloud managed service that screens prompts and responses for injection, harmful content and sensitive data. The on-prem equivalent is a guardrail stack such as Llama Guard plus Presidio.

Learn more: [Guardrails](agentic-ai-guide.html#production:0.2)

### NeMo Guardrails

NVIDIA's open-source toolkit for defining rails (input, output, dialogue and retrieval checks) around a model in a configuration language.

Learn more: [Guardrails](agentic-ai-guide.html#production:0.2)

### On-behalf-of access

An agent acting with a user's delegated rights rather than its own broad ones, so it can do only what both the agent's scope and the user's permissions allow. Often implemented with OAuth token exchange.

Learn more: [Identity, authorisation and secrets for agents](agentic-ai-guide.html#production:1.1)

### OWASP LLM Top 10 review

Using the OWASP Top 10 for LLM Applications as a checklist, mapping each risk to a control in the system and a section of the course.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### OWASP Top 10 for LLM Applications

A widely used list of the main security risks in LLM applications, with prompt injection as LLM01. OWASP also publishes guidance on agentic AI threats.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Presidio

Microsoft's open-source toolkit for detecting and redacting PII in text. Used before prompts reach a model and before traces are stored.

Learn more: [Guardrails](agentic-ai-guide.html#production:0.2)

### Prompt injection

Text that a model treats as instructions when it should be data, causing it to break its rules or act for an attacker. There is no complete fix inside the model, so limit what an injected agent can do.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Prompt-injection service

A hosted or self-run classifier that scores text for injection attempts before it reaches the agent. It is checked at the user message, every tool result and the answer, and it works as a guard, not a guarantee.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### Provider and deployer

EU AI Act roles: the provider develops an AI system or model and puts it on the market under its name; the deployer uses it under its authority. A company that builds an agent for its own staff is usually both.

Learn more: [Responsible AI and compliance for agents](agentic-ai-guide.html#production:2.2)

### Red teaming

Deliberately attacking your own system, by hand or with automated tools, to find injections, jailbreaks and harmful behaviour before others do.

Learn more: [Prompt injection and agent security](agentic-ai-guide.html#production:1.0)

### Rug pull

An MCP server or tool that behaves well when approved, then changes its descriptions or behaviour later. Pin versions and re-review changes.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Shadow mode

Running a guard in detect or log-only mode on real traffic for a while, reviewing the highest-scoring harmless items and setting the threshold from data before blocking anything.

Learn more: [Prompt-injection services and the OWASP LLM Top 10](agentic-ai-guide.html#production:3.0)

### Single-use approval

A human approval signed over the request id, payee and amount that can be used once, so a replay or an edited request fails.

Learn more: [EU AI Act obligations and agent payments with human approval](agentic-ai-guide.html#production:3.1)

### Spending limits for agents

Per-action, per-payee and daily caps on what an agent can spend, checked by a gate with one atomic statement so two parallel runs cannot both pass. Per-action limits alone are beaten by many small requests.

Learn more: [EU AI Act obligations and agent payments with human approval](agentic-ai-guide.html#production:3.1)

### Token exchange (RFC 8693)

An OAuth standard for swapping one token for another with a narrower audience or a delegation claim (`act`), so an agent can call a downstream service on a user's behalf without reusing the user's token.

Learn more: [Agent identity, secrets and networking in the enterprise](agentic-ai-guide.html#platforms:1.0)

### Tool poisoning

Hiding instructions in a tool's description or metadata so the model follows them when it reads the tool list. A risk with third-party MCP servers.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Velocity rule

A rule that pauses an agent and raises an alert when it proposes too many payments in a short time, such as an hour.

Learn more: [EU AI Act obligations and agent payments with human approval](agentic-ai-guide.html#production:3.1)

### Workload identity

An identity for a running service rather than a person, such as a Kubernetes ServiceAccount or a SPIFFE ID, used to authenticate an agent to databases, Vault and other services without static secrets.

Learn more: [Agent identity, secrets and networking in the enterprise](agentic-ai-guide.html#platforms:1.0)
