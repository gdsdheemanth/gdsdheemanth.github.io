How a model asks your code to do things, and the kinds of tools agents use: function calling, tool definitions and results, code execution, computer use, search, and the controls around them.

## A to Z

### Agent-computer interface (ACI)

The set of tools, descriptions and outputs an agent works through, treated with the same care as a user interface for people. Good ACI design (clear names, task-shaped tools, compact results) often matters more than the prompt.

Learn more: [Designing good tools](agentic-ai-guide.html#tools:0.1)

### Browser agent

An agent that operates a web browser to read pages, fill forms and click, usually through an automation library such as Playwright or through screenshots. Prefer an API, then the page structure (DOM), and use pixels only as a last resort.

Learn more: [Computer use and browser agents](agentic-ai-guide.html#tools:1.1)

### Chat Completions API

OpenAI's original chat API shape, also served by vLLM, Ollama and most gateways. Tool calls arrive as `tool_calls` on the assistant message and results go back as messages with role `tool`.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Citations

References from an answer back to the exact source passages it used. Search tools should return the ids and fields needed to cite, and code should check that every citation points to something actually retrieved.

Learn more: [Search and retrieval tools](agentic-ai-guide.html#tools:1.2)

### Code execution tool

A tool that runs code the model writes, such as Python for analysis or charts, and returns the output. Because the code is untrusted, it must run in a sandbox.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Computer use

A tool loop in which the model sees a screenshot, chooses a mouse or keyboard action, and sees the next screenshot. You host the desktop or browser; it is powerful but slower and less reliable than an API.

Learn more: [Computer use and browser agents](agentic-ai-guide.html#tools:1.1)

### Function calling

The model's ability to return a structured request to call a named function with JSON arguments, instead of plain text. Your code (or the provider, for server tools) runs it and sends the result back. Also called tool use or tool calling.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### gVisor

An open-source user-space kernel that sits between a container and the host kernel, so code inside cannot call the real kernel directly. A step up in isolation from a plain container for running model-written code.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Idempotent tool

A tool that can be called twice with the same input without doing the work twice, usually by taking an idempotency key. It makes retries and resumed runs safe for writes.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### is_error

The flag on a Claude `tool_result` block that tells the model the tool failed. Put an actionable message in the content so the model can fix its call instead of guessing.

Learn more: [Tool results, errors and retries](agentic-ai-guide.html#tools:0.2)

### MicroVM

A very small virtual machine, such as Firecracker, that starts in a fraction of a second and gives each sandbox its own kernel. The strongest common rung of the isolation ladder for untrusted code.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Parallel tool calls

Several tool calls returned by the model in one response. Run independent reads concurrently with a bound on fan-out, return all results in one message matched by id, and run writes one at a time.

Learn more: [Parallel and sequential tool calls](agentic-ai-guide.html#tools:0.3)

### Programmatic tool calling

A pattern where the model writes a short program that calls several tools in a sandbox, so loops and filtering happen in code instead of over many model turns. It cuts tokens and latency for data-heavy tasks.

Learn more: [Parallel and sequential tool calls](agentic-ai-guide.html#tools:0.3)

### Responses API

OpenAI's newer API shape, which the OpenAI Agents SDK uses by default for OpenAI models. Tool calls are `function_call` items and results are `function_call_output` items; local servers support it only partly.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Sandbox

An isolated environment with limits on CPU, memory, time and disk, no network by default and no credentials, where untrusted code runs. The isolation ladder runs from a process, through an OS sandbox and a container, to gVisor and microVMs.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Server tool

A tool that the model provider runs on its side, such as hosted web search or code execution, so your code never executes it. Client tools are the ones your code runs.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Strict mode

An option that makes the model's tool arguments match the JSON Schema exactly. It guarantees shape, not meaning: the tool must still check that a date is real and an id exists.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Tool

A capability an agent can invoke, described to the model by a name, a description and a parameter schema. Examples: `run_sql`, `search_docs`, `get_dag_run`.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Tool definition

The name, description and JSON Schema for parameters that you send with each request. Definitions cost input tokens on every call, and the description is the model's main guide to when to use the tool.

Learn more: [Designing good tools](agentic-ai-guide.html#tools:0.1)

### Tool result

What your code sends back after running a tool. On Claude it is a `tool_result` block with the matching `tool_use_id`, placed in the next user message; all results from one turn go in one message.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Tool search

Letting the model look up tool definitions on demand instead of loading hundreds up front. Claude's tool search tool, with `defer_loading` on rarely used tools, keeps the context small.

Learn more: [Designing good tools](agentic-ai-guide.html#tools:0.1)

### tool_choice

The request setting that controls whether the model must call a tool: `auto` (model decides), `any` or `required` (must call one), a named tool (must call that one), or `none`.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Toolformer

A 2023 research paper showing that a language model could teach itself when to call simple APIs such as a calculator or search. An early step toward today's function calling.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### tool_use block

The content block in a Claude response that requests a tool call: an id, the tool name and JSON input. The loop runs it and replies with a `tool_result` carrying the same id.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Web search and fetch tools

Tools that return search results (titles, snippets, URLs) and the content of a chosen page. Search first, fetch only what is needed, and treat everything fetched as untrusted input.

Learn more: [Search and retrieval tools](agentic-ai-guide.html#tools:1.2)
