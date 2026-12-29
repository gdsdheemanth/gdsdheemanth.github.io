The standards that connect agents to tools, data and each other: the Model Context Protocol (current revision 2026-07-28) and its parts, Agent2Agent (A2A 1.0), and lighter conventions such as Agent Skills and AGENTS.md.

## A to Z

### A2A artifact

An output that a remote agent produces for a task, such as a report or a file, made of parts. Artifacts are the deliverables; messages are the conversation around them.

Learn more: [Agent2Agent protocol (A2A)](agentic-ai-guide.html#mcp:1.0)

### A2A task

The unit of work in A2A, with an id and a state such as working, input required, completed or failed. Clients poll it with `GetTask`, stream it with `SubscribeToTask` or stop it with `CancelTask`.

Learn more: [Agent2Agent protocol (A2A)](agentic-ai-guide.html#mcp:1.0)

### Agent Card

A JSON document, served at `/.well-known/agent-card.json`, that describes an A2A agent: name, endpoint, skills, supported features and how to authenticate. Clients read it to decide whether and how to call the agent.

Learn more: [Agent2Agent protocol (A2A)](agentic-ai-guide.html#mcp:1.0)

### Agent Communication Protocol (ACP)

An agent-to-agent protocol started by IBM's BeeAI project that merged into A2A under the Linux Foundation in 2025. You may still see the name in older articles.

Learn more: [Agent2Agent protocol (A2A)](agentic-ai-guide.html#mcp:1.0)

### Agent Skills

A packaging format for know-how: a folder with a `SKILL.md` file (a name, a description and instructions) plus optional scripts and files. The agent sees only the metadata until a task needs the skill, then loads the rest (progressive disclosure).

Learn more: [Other standards: agent skills, AGENTS.md and OpenAPI tools](agentic-ai-guide.html#mcp:1.1)

### Agent2Agent protocol (A2A)

An open protocol, now at version 1.0 under the Linux Foundation, for one agent to delegate work to another agent it does not control. Agents publish an Agent Card, exchange messages with parts, and track work as tasks with artifacts. Methods are named `SendMessage`, `GetTask` and so on.

Rule of thumb: use an MCP tool for an exact operation you control, A2A for an outcome owned by another agent.

Learn more: [Agent2Agent protocol (A2A)](agentic-ai-guide.html#mcp:1.0)

### Agentic Commerce Protocol (ACP)

An open standard from OpenAI and Stripe for how shoppers, their agents and businesses complete purchases together. It shares its letters with the Agent Communication Protocol and nothing else.

Learn more: [Agentic commerce protocols beyond AP2](agentic-ai-guide.html#mcp:3.0)

### AGENTS.md

A plain Markdown file at the root of a repository with instructions for coding agents: how to build, test, lint and follow house conventions. Many coding agents read it automatically.

Learn more: [Other standards: agent skills, AGENTS.md and OpenAPI tools](agentic-ai-guide.html#mcp:1.1)

### AG-UI

An open protocol for the events an agent backend streams to a front end: run started, text content, tool call start and end, state changes. Use it to standardise agent UIs rather than inventing event types.

Learn more: [Agent UX: streaming, progress and trust](agentic-ai-guide.html#production:2.1)

### AP2 (Agent Payments Protocol)

An open protocol for agent payments, offered as an extension to A2A. It lets a person authorise spending through signed mandates, approved on a trusted surface outside the model.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### Capability negotiation

How an MCP client and server agree on optional features. Up to revision 2025-11-25 this happened once in the `initialize` handshake; from 2026-07-28 the version and capabilities travel in each request's `_meta`, and `server/discover` lists what a server offers.

Learn more: [MCP architecture: hosts, clients and servers](agentic-ai-guide.html#mcp:0.0)

### Checkout Mandate

The AP2 mandate that goes to the merchant and covers what is being bought. It is kept apart from the Payment Mandate so the merchant never sees payment details.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### Client ID Metadata Document

The preferred way for an MCP client to identify itself to an authorization server: the client ID is an HTTPS URL where the client publishes its details. It replaces Dynamic Client Registration, deprecated in 2026-07-28.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Credential provider

In AP2, the role that verifies the payment mandate and creates a payment token for the merchant's processor.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### Discovery is not trust

The point that a format or registry only says where something is, not whether to use it. The MCP Registry verifies who owns a namespace, not whether the server is safe.

Learn more: [ACP, llms.txt and OpenAPI as discovery formats](agentic-ai-guide.html#mcp:2.2)

### Elicitation

An MCP feature that lets a server ask the user for input in the middle of a request. Form mode collects non-sensitive fields; URL mode sends the user to a web page for sign-ins and secrets. The answer is accept, decline or cancel.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### Enterprise tool catalog

An organisation's own list of approved servers and tools, where admins decide which groups may use which. A listing says what exists, admin approval says what is allowed and a gateway enforces it at call time.

Learn more: [Registries, catalogs and discovery for agents and tools](agentic-ai-guide.html#mcp:3.1)

### Human present and not present flows

The two AP2 flows. With the human present, the person approves the mandates as they shop, and with the human not present the agent acts later under an open mandate that must be specific about amount, payee and timing.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### JSON-RPC 2.0

The simple message format MCP and A2A use: requests with a method, params and an `id`, responses with a result or an error and the same `id`, and notifications with no `id` and no reply.

Learn more: [MCP architecture: hosts, clients and servers](agentic-ai-guide.html#mcp:0.0)

### llms.txt

A proposal for websites to publish a Markdown file at the site root that gives a model a short, curated entry point to the site's content. It is a convention, not a standard that every model reads.

Learn more: [ACP, llms.txt and OpenAPI as discovery formats](agentic-ai-guide.html#mcp:2.2)

### Mandate (AP2)

A signed statement of what the user authorises an agent to buy or pay. AP2 has a Checkout Mandate and a Payment Mandate, and each has an open form and a closed form.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### MCP Apps

An MCP extension that lets a server provide interactive user interface components the host renders inline in the chat, such as a chart or a form.

Learn more: [Other standards: agent skills, AGENTS.md and OpenAPI tools](agentic-ai-guide.html#mcp:1.1)

### MCP client

The component inside a host that holds the connection to one MCP server. A host that uses five servers runs five clients.

Learn more: [MCP architecture: hosts, clients and servers](agentic-ai-guide.html#mcp:0.0)

### MCP host

The AI application the user works in, such as an IDE or a chat app. It runs the model loop, owns permissions and consent, and creates one MCP client per server.

Learn more: [MCP architecture: hosts, clients and servers](agentic-ai-guide.html#mcp:0.0)

### MCP Inspector

The official developer tool for connecting to an MCP server, listing its tools, resources and prompts, and calling them by hand while you build or debug.

Learn more: [Building an MCP server in Python](agentic-ai-guide.html#mcp:0.3)

### MCP prompt

A reusable prompt template a server offers, chosen by the user (for example as a slash command) rather than by the model.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### MCP Registry

The official public catalogue of MCP servers, with metadata other registries and clients can build on. Treat any listed server as third-party code to review before use.

Learn more: [Other standards: agent skills, AGENTS.md and OpenAPI tools](agentic-ai-guide.html#mcp:1.1)

### MCP resource

Read-only data a server exposes by URI, such as a file, a table schema or a document, which the host application decides to put in context.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### MCP server

A program that exposes tools, resources and prompts over MCP, such as a PostgreSQL server offering schema and read-only query tools. It is written once and works with any MCP host.

Learn more: [MCP architecture: hosts, clients and servers](agentic-ai-guide.html#mcp:0.0)

### MCP tool

A function a server exposes for the model to call, with a name, description and input schema, and optionally an output schema and annotations. Tools are model-controlled; resources are application-controlled; prompts are user-controlled.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### MCPServer (FastMCP)

The high-level Python class for building MCP servers with decorators such as `@mcp.tool()`. It was called FastMCP before version 2 of the official Python SDK, and the name FastMCP is still common.

Learn more: [Building an MCP server in Python](agentic-ai-guide.html#mcp:0.3)

### Model Context Protocol (MCP)

An open standard for connecting AI applications to tools and data, so a server written once works with any MCP host. It uses JSON-RPC 2.0 over stdio or Streamable HTTP. The current revision, 2026-07-28, is stateless: no sessions or handshake, with version and capabilities sent in every request.

Learn more: [MCP architecture: hosts, clients and servers](agentic-ai-guide.html#mcp:0.0)

### Multi round-trip request

The 2026-07-28 way for a server to need more input mid-call: it returns `resultType: "input_required"` with input requests and an opaque request state, and the client retries the call with the answers. It replaced server-to-client requests over a held-open session.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### Namespace verification

Proving you own a server's name before publishing it to the MCP Registry. Names are reverse DNS, such as io.github.alice/weather-server, verified through GitHub or a domain.

Learn more: [Registries, catalogs and discovery for agents and tools](agentic-ai-guide.html#mcp:3.1)

### OAuth 2.1

The authorization standard MCP uses over HTTP. The MCP server acts as an OAuth resource server; clients get tokens from an authorization server with PKCE and a `resource` parameter that binds the token to that server.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Open and closed mandate

In AP2, an open mandate is signed by the user and sets constraints such as an amount range, a budget or allowed payees. A closed mandate is signed by the agent and tied to one finalised checkout.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### OpenAPI tools

Turning an existing REST API described by an OpenAPI document into agent tools. Curate the operations, rewrite descriptions for the model, and gate writes, rather than exposing every endpoint.

Learn more: [Other standards: agent skills, AGENTS.md and OpenAPI tools](agentic-ai-guide.html#mcp:1.1)

### Payment Mandate

The AP2 mandate that goes to the credential provider and covers how to pay. It is kept apart from the Checkout Mandate so the payment side does not learn what was bought.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### Proof Key for Code Exchange (PKCE)

An OAuth extension in which the client proves that the party finishing a sign-in is the one that started it, which stops stolen authorization codes being used. Required by MCP authorization.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Protected Resource Metadata

A document an MCP server publishes (RFC 9728) that tells clients which authorization server to use. A 401 response points the client to it, which starts the OAuth flow.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Roots

An MCP feature that told servers which directories or URIs they may work in. Deprecated in 2026-07-28 together with sampling and logging; deprecated features keep working for at least twelve months.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### Sampling

An MCP feature that let a server ask the host's model to generate text on its behalf. Deprecated in revision 2026-07-28; new servers should not rely on it.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### server.json

The metadata file for a server in the MCP Registry. It holds a reverse-DNS name, where to find the server (a package or a remote URL), how to run it and a description.

Learn more: [ACP, llms.txt and OpenAPI as discovery formats](agentic-ai-guide.html#mcp:2.2)

### Shared Payment Token (SPT)

A Stripe scoped grant from the agent to a seller's Stripe profile, with usage limits for currency, maximum amount and expiry, and optionally a recurring interval. The seller uses it to create a PaymentIntent.

Learn more: [Agentic commerce protocols beyond AP2](agentic-ai-guide.html#mcp:3.0)

### State snapshot and delta (AG-UI)

In AG-UI, a snapshot sends the whole shared state and a delta sends a JSON Patch with only the changes. It works like a full load followed by change data capture.

Learn more: [AG-UI for agent to user interfaces](agentic-ai-guide.html#mcp:2.0)

### stdio transport

The MCP transport for local servers: the host starts the server as a subprocess and they exchange JSON-RPC messages over standard input and output. Nothing but protocol messages may be written to stdout.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Streamable HTTP

The MCP transport for remote servers: each message is an HTTP POST, with `Mcp-Method` and `Mcp-Name` headers so gateways can route and filter. It replaced the older HTTP+SSE transport, now deprecated.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Subregistry

A downstream registry that pulls data from the official MCP Registry and adds ratings, scan results or curation. The documentation says hosts should consume subregistries and not the official registry.

Learn more: [Registries, catalogs and discovery for agents and tools](agentic-ai-guide.html#mcp:3.1)

### Token passthrough

An MCP server accepting a token issued for someone else, or forwarding the client's token to downstream APIs. The spec forbids it because it breaks audience checks and enables confused deputy attacks.

Learn more: [MCP transports, authorization and security](agentic-ai-guide.html#mcp:0.2)

### Tool annotations

Hints on an MCP tool such as `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`. Hosts can use them to decide on approval prompts, but they are claims by the server, not guarantees.

Learn more: [MCP primitives: tools, resources, prompts, sampling and elicitation](agentic-ai-guide.html#mcp:0.1)

### Trusted Agent Protocol

Visa's scheme about identity, not payment: an approved agent signs each request with HTTP message signatures (RFC 9421), and the merchant checks the signature against the agent's public key.

Learn more: [Agentic commerce protocols beyond AP2](agentic-ai-guide.html#mcp:3.0)

### Trusted surface

In AP2, the place that shows the content of a mandate and collects the person's authentication and consent. It sits outside the model, so an injected prompt cannot approve a payment.

Learn more: [AP2 and agent payments](agentic-ai-guide.html#mcp:2.1)

### Universal Commerce Protocol (UCP)

An open Apache 2.0 standard with building blocks for catalog, cart, checkout, identity linking and order management. A business publishes a profile at /.well-known/ucp.

Learn more: [Agentic commerce protocols beyond AP2](agentic-ai-guide.html#mcp:3.0)

### User-controlled prompt

How MCP describes server prompts: a server offers them so a person picks one explicitly, usually as a slash command, rather than the model choosing.

Learn more: [MCP prompts and sampling in practice](agentic-ai-guide.html#mcp:2.3)

### Version pinning for tools

Naming a version or digest in an allowlist entry and alerting when a server's tool list changes. A namespace owner can publish a new version at any time.

Learn more: [Registries, catalogs and discovery for agents and tools](agentic-ai-guide.html#mcp:3.1)

### x402

An open standard for internet-native payments over HTTP: a server answers an unpaid request with 402 Payment Required, the client pays and retries.

Learn more: [Agentic commerce protocols beyond AP2](agentic-ai-guide.html#mcp:3.0)
