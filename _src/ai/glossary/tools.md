How a model asks your code to do things, and the kinds of tools agents use: function calling, tool definitions and results, code execution, computer use, search, and the controls around them.

## A to Z

### Accessibility tree

A compact list of the elements on a page, such as `button "Search" [ref_2]`, that a model can act on by naming a reference. It is cheaper than a screenshot and survives layout shifts, but it cannot see anything drawn rather than marked up.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### Agent-computer interface (ACI)

The set of tools, descriptions and outputs an agent works through, treated with the same care as a user interface for people. Good ACI design (clear names, task-shaped tools, compact results) often matters more than the prompt.

Learn more: [Designing good tools](agentic-ai-guide.html#tools:0.1)

### Anthropic-schema tool

A tool whose definition Anthropic provides and Claude is trained on, such as memory, bash, text editor, computer use and browser use. The application must still implement what it does.

Learn more: [Anthropic-schema client tools](agentic-ai-guide.html#claudeplatform:1.3)

### Async tools

Tools whose result can arrive later, so a long test run does not block Claude from receiving faster results in the same turn. Late results are treated as untrusted outside data.

Learn more: [Client tools and the tool runner](agentic-ai-guide.html#claudeplatform:1.0)

### Browser agent

An agent that operates a web browser to read pages, fill forms and click, usually through an automation library such as Playwright or through screenshots. Prefer an API, then the page structure (DOM), and use pixels only as a last resort.

Learn more: [Computer use and browser agents](agentic-ai-guide.html#tools:1.1)

### Browser toolset

A single entry such as `browser_toolset_20260801` in `tools` that gives Claude member tools such as `navigate`, `read_page` and `find`. The application supplies the executor, for example one built on Playwright.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### Browserbase

A hosted service for headless browsers with live view and session replay, reached by connecting Playwright to a session.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### browser-use

A Python library for browser agents that takes a task and a model and drives the browser, with a cloud service as well.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### Chat Completions API

OpenAI's original chat API shape, also served by vLLM, Ollama and most gateways. Tool calls arrive as `tool_calls` on the assistant message and results go back as messages with role `tool`.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Citations

References from an answer back to the exact source passages it used. Search tools should return the ids and fields needed to cite, and code should check that every citation points to something actually retrieved.

Learn more: [Search and retrieval tools](agentic-ai-guide.html#tools:1.2)

### Code execution tool

A tool that runs code the model writes, such as Python for analysis or charts, and returns the output. Because the code is untrusted, it must run in a sandbox.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Coding agent

An agent that reads, edits and tests code in a repository using a harness around a model. Its parts are tools that see code, tools that change it, a test tool, a permission gate, context handling and a budget.

Learn more: [Anatomy of a coding agent](agentic-ai-guide.html#codingagents:0.0)

### Computer use

A tool loop in which the model sees a screenshot, chooses a mouse or keyboard action, and sees the next screenshot. You host the desktop or browser; it is powerful but slower and less reliable than an API.

Learn more: [Computer use and browser agents](agentic-ai-guide.html#tools:1.1)

### Computer-use loop

The loop the application implements for computer use: send the request, perform each `tool_use` action on a screen it owns, and answer with a `tool_result`, usually a new screenshot. The API itself never acts.

Learn more: [Computer use with Claude](agentic-ai-guide.html#codingagents:1.2)

### Daytona

A hosted sandbox service with auto-stop and auto-delete timers, network allow lists and a documented dedicated kernel.

Learn more: [Sandboxes for agent code: E2B, Modal, Daytona, gVisor and Firecracker](agentic-ai-guide.html#codingagents:1.0)

### Dynamic filtering

A newer version of web search and web fetch in which Claude writes code that trims results before they reach the context window.

Learn more: [Server tools: search, fetch and code execution](agentic-ai-guide.html#claudeplatform:1.1)

### E2B

A hosted sandbox service where an SDK creates a short-lived Linux machine, with options to block the internet or allow only listed hosts, and a time limit.

Learn more: [Sandboxes for agent code: E2B, Modal, Daytona, gVisor and Firecracker](agentic-ai-guide.html#codingagents:1.0)

### Edit format

The way a coding agent expresses a change, such as a whole file, a diff or a search and replace. Replacing one exact, unique piece of text fails loudly if the model's picture of the file is stale.

Learn more: [Anatomy of a coding agent](agentic-ai-guide.html#codingagents:0.0)

### Files API

An API for uploading a file once and referring to it by `file_id` in later requests, instead of resending the bytes. Files are per workspace.

Learn more: [Batch, Files and the usage and cost APIs](agentic-ai-guide.html#claudeplatform:0.4)

### Firecracker

An open-source virtual machine monitor that runs lightweight microVMs on KVM through a REST API, with a jailer program as a second barrier. Its page claims a boot in under 125 milliseconds.

Learn more: [Sandboxes for agent code: E2B, Modal, Daytona, gVisor and Firecracker](agentic-ai-guide.html#codingagents:1.0)

### Frame sampling

Turning a video into still frames for a model that has no video input, either at a fixed rate or when the screen changes. Frames are sent in time order, each labelled with its second.

Learn more: [Multimodal agent patterns](agentic-ai-guide.html#multimodal:1.1)

### Function calling

The model's ability to return a structured request to call a named function with JSON arguments, instead of plain text. Your code (or the provider, for server tools) runs it and sends the result back. Also called tool use or tool calling.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Generative UI

Letting an agent decide what appears on screen. The common safe form has the agent call a tool naming a component your front-end already has, and your code draws it from a fixed list; rendering model-written HTML is riskier.

Learn more: [Generative UI and agent front-ends](agentic-ai-guide.html#interfaces:0.0)

### Grounding with Google Search

A Gemini feature turned on with a `google_search` tool, where answers come with sources from Google Search.

Learn more: [Google Gemini API](agentic-ai-guide.html#models:0.2)

### gVisor

An open-source user-space kernel that sits between a container and the host kernel, so code inside cannot call the real kernel directly. A step up in isolation from a plain container for running model-written code.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Idempotent tool

A tool that can be called twice with the same input without doing the work twice, usually by taking an idempotency key. It makes retries and resumed runs safe for writes.

Learn more: [Reliability patterns for agents](agentic-ai-guide.html#production:0.0)

### Image content block

The Claude API block that carries a picture, with a source that is base64 data, a URL or a file id. A PDF or text file goes in a `document` block.

Learn more: [Images, PDFs and documents as inputs](agentic-ai-guide.html#multimodal:1.0)

### is_error

The flag on a Claude `tool_result` block that tells the model the tool failed. Put an actionable message in the content so the model can fix its call instead of guessing.

Learn more: [Tool results, errors and retries](agentic-ai-guide.html#tools:0.2)

### LocalPythonExecutor

The smolagents executor that walks the code's syntax tree and runs it one operation at a time, refusing imports unless authorised and capping operations. It is a first layer, and a container is still needed for real isolation.

Learn more: [Data-science and notebook agents](agentic-ai-guide.html#dataplatforms:1.0)

### MicroVM

A very small virtual machine, such as Firecracker, that starts in a fraction of a second and gives each sandbox its own kernel. The strongest common rung of the isolation ladder for untrusted code.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Modal Sandboxes

The sandbox feature of Modal, created from an app and an image, with a network block, a time limit and gVisor containers or microVMs as the documented isolation.

Learn more: [Sandboxes for agent code: E2B, Modal, Daytona, gVisor and Firecracker](agentic-ai-guide.html#codingagents:1.0)

### Parallel tool calls

Several tool calls returned by the model in one response. Run independent reads concurrently with a bound on fan-out, return all results in one message matched by id, and run writes one at a time.

Learn more: [Parallel and sequential tool calls](agentic-ai-guide.html#tools:0.3)

### Playwright

A browser automation library that drives Chromium and other browsers, and the engine under most browser agent products. It can save signed-in state to a file, which must be protected like a password.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### Programmatic tool calling

A pattern where the model writes a short program that calls several tools in a sandbox, so loops and filtering happen in code instead of over many model turns. It cuts tokens and latency for data-heavy tasks.

Learn more: [Parallel and sequential tool calls](agentic-ai-guide.html#tools:0.3)

### Provider adapter

One class per model provider with the same `send` method, so an agent loop is written once. It cannot hide server-side tools, which differ in kind between providers.

Learn more: [Comparing tool calling across providers](agentic-ai-guide.html#models:0.3)

### Reasoning round trip

The need to send a model's hidden reasoning items back together with the tool results, so the model keeps its chain of thought across a tool call.

Learn more: [Comparing tool calling across providers](agentic-ai-guide.html#models:0.3)

### Repository map

A compact list of the files, classes and functions in a repository that lets a model find the right place and read only what it needs, instead of pasting the whole repository.

Learn more: [Anatomy of a coding agent](agentic-ai-guide.html#codingagents:0.0)

### Responses API

OpenAI's newer API shape, which the OpenAI Agents SDK uses by default for OpenAI models. Tool calls are `function_call` items and results are `function_call_output` items; local servers support it only partly.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Sandbox

An isolated environment with limits on CPU, memory, time and disk, no network by default and no credentials, where untrusted code runs. The isolation ladder runs from a process, through an OS sandbox and a container, to gVisor and microVMs.

Learn more: [Code execution and sandboxes](agentic-ai-guide.html#tools:1.0)

### Sandbox policies

The four questions every sandbox answers: which files the code can touch, which network hosts it can reach, how much time and resources it gets, and which secrets it sees. Nothing is passed in that the task does not need.

Learn more: [Sandboxes for agent code: E2B, Modal, Daytona, gVisor and Firecracker](agentic-ai-guide.html#codingagents:1.0)

### Screenshot coordinates

How computer use works: Claude names pixel positions in the screenshots the application returns. The API does not shrink images, so an oversized screenshot must be resized and the coordinates scaled back.

Learn more: [Computer use with Claude](agentic-ai-guide.html#codingagents:1.2)

### Seatbelt and bubblewrap

The operating-system sandbox tools Claude Code uses on the user's machine: Seatbelt on macOS and bubblewrap on Linux. They restrict file and network access for commands, but the documentation says a container or virtual machine is needed for a hard security boundary.

Learn more: [Containing agents: sandbox layers, network egress and permission modes](agentic-ai-guide.html#safety:0.0)

### Server tool

A tool that the model provider runs on its side, such as hosted web search or code execution, so your code never executes it. Client tools are the ones your code runs.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Stagehand

A browser automation framework that adds `act`, `extract` and `observe` calls to ordinary code, so a redesign breaks one natural-language step instead of a selector.

Learn more: [Browser agents: Playwright, Browserbase, browser-use and Stagehand](agentic-ai-guide.html#codingagents:1.1)

### Strict mode

An option that makes the model's tool arguments match the JSON Schema exactly. It guarantees shape, not meaning: the tool must still check that a date is real and an id exists.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Test loop

The cycle where a coding agent runs the tests, reads the failure and edits again. A failing test turns a vague task into a precise one.

Learn more: [Anatomy of a coding agent](agentic-ai-guide.html#codingagents:0.0)

### Thought signature

An encrypted field on each Gemini thought step. The server manages it in stateful mode, and in stateless mode the client must send it back.

Learn more: [Google Gemini API](agentic-ai-guide.html#models:0.2)

### Tool

A capability an agent can invoke, described to the model by a name, a description and a parameter schema. Examples: `run_sql`, `search_docs`, `get_dag_run`.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Tool definition

The name, description and JSON Schema for parameters that you send with each request. Definitions cost input tokens on every call, and the description is the model's main guide to when to use the tool.

Learn more: [Designing good tools](agentic-ai-guide.html#tools:0.1)

### Tool result

What your code sends back after running a tool. On Claude it is a `tool_result` block with the matching `tool_use_id`, placed in the next user message; all results from one turn go in one message.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Tool runner

The SDK helper that writes the tool loop for you, in Python as `client.beta.messages.tool_runner`, with a decorator that builds the schema from a function.

Learn more: [Client tools and the tool runner](agentic-ai-guide.html#claudeplatform:1.0)

### Tool search

Letting the model look up tool definitions on demand instead of loading hundreds up front. Claude's tool search tool, with `defer_loading` on rarely used tools, keeps the context small.

Learn more: [Designing good tools](agentic-ai-guide.html#tools:0.1)

### Tool-call parser

The part of a model server that turns a model's raw tool-call text back into structured calls. It must match the model family, and new model releases often need a newer parser.

Learn more: [Local runtimes beyond Ollama and vLLM](agentic-ai-guide.html#models:2.2)

### tool_choice

The request setting that controls whether the model must call a tool: `auto` (model decides), `any` or `required` (must call one), a named tool (must call that one), or `none`.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Toolformer

A 2023 research paper showing that a language model could teach itself when to call simple APIs such as a calculator or search. An early step toward today's function calling.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### tool_use block

The content block in a Claude response that requests a tool call: an id, the tool name and JSON input. The loop runs it and replies with a `tool_result` carrying the same id.

Learn more: [How function calling works](agentic-ai-guide.html#tools:0.0)

### Visual tokens

What an image costs on Claude: it is split into 28 by 28 pixel patches, and the count of patches after any shrinking is the token cost.

Learn more: [Images, PDFs and documents as inputs](agentic-ai-guide.html#multimodal:1.0)

### Web search and fetch tools

Tools that return search results (titles, snippets, URLs) and the content of a chosen page. Search first, fetch only what is needed, and treat everything fetched as untrusted input.

Learn more: [Search and retrieval tools](agentic-ai-guide.html#tools:1.2)
