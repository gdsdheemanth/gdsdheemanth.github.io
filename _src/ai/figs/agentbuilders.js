/* agentbuilders: more agent frameworks, cloud platforms and low-code builders, original drawings */
Object.assign(FIGS, {

agentbuilders_map:{ t:"The agent tooling landscape in four layers", cap:"Each band answers one question. Teal boxes are covered in this group, white boxes in the later groups of this section, and the grey box points back to the earlier frameworks section. Most real projects pick one tool per band and write the rest as ordinary code.",
  svg:S("ab1", 336, "Four horizontal bands: build the loop, shape the output, remember, host and schedule, each with the tools that belong to it",
  B(20, 24, 170, 56, "pr", ["Build the loop", "who calls model and tools"]) +
  B(215, 24, 120, 56, "fill", ["LangGraph, ADK", "see #frameworks"]) +
  B(345, 24, 120, 56, "ka", ["TypeScript", "AI SDK, Mastra"]) +
  B(475, 24, 120, 56, "ka", ["Lean Python", "smolagents, Agno"]) +
  B(605, 24, 120, 56, "ka", ["Pipelines", "Haystack"]) +
  B(20, 100, 170, 56, "pr", ["Shape the output", "typed, valid results"]) +
  B(215, 100, 160, 56, "ka", ["Instructor", "validate and retry"]) +
  B(385, 100, 160, 56, "ka", ["Outlines", "constrained decoding"]) +
  B(555, 100, 170, 56, "ka", ["Guidance", "grammars and control"]) +
  B(20, 176, 170, 56, "pr", ["Remember", "across sessions"]) +
  B(215, 176, 160, 56, "ka", ["Letta", "agent-edited memory"]) +
  B(385, 176, 160, 56, "ka", ["Mem0", "extract and search"]) +
  B(555, 176, 170, 56, "ka", ["Zep", "temporal graph"]) +
  B(20, 252, 170, 56, "pr", ["Host and schedule", "run it for real"]) +
  B(215, 252, 160, 56, "box", ["Cloud platforms", "AWS, Microsoft, Google"]) +
  B(385, 252, 160, 56, "box", ["Low-code builders", "n8n, Dify, Flowise"]) +
  B(555, 252, 170, 56, "box", ["Orchestrators", "Prefect, Dagster"]) +
  A("ab1", "M105 80 L105 98") + A("ab1", "M105 156 L105 174") + A("ab1", "M105 232 L105 250") +
  T(380, 328, "read top to bottom: the loop calls the model, the output layer checks it, memory feeds it, the platform runs it", "sm", "middle")) },

agentbuilders_tsloop:{ t:"A TypeScript agent behind a chat UI", cap:"The browser sends the message list to a route handler. The handler runs the agent loop, which calls the model and your tools until the model stops asking for tools, and streams the answer back as it is produced. In the AI SDK the handler helper is createAgentUIStreamResponse; Mastra serves the same shape through its own server.",
  svg:S("ab2", 250, "A browser sends messages to a route handler, which runs an agent loop that calls a model and tools, and streams text back",
  B(20, 40, 150, 64, "fill", ["Browser", "chat component"]) +
  B(210, 40, 150, 64, "box", ["Route handler", "POST /api/chat"]) +
  B(400, 14, 150, 120, "ka", ["Agent loop", "ToolLoopAgent or Agent"]) +
  B(590, 14, 150, 52, "okf", ["Model", "Claude, Gemini, Ollama"]) +
  B(590, 82, 150, 52, "sp", ["Tools", "zod schema + execute"]) +
  A("ab2", "M170 72 L204 72") + A("ab2", "M360 72 L394 72") +
  A("ab2", "M550 32 L584 32") + A("ab2", "M584 48 L550 48", "ln dash") +
  A("ab2", "M550 100 L584 100") + A("ab2", "M584 116 L550 116", "ln dash") +
  A("ab2", "M285 104 L285 170 L95 170 L95 110", "ln dash") +
  T(190, 192, "text and tool events stream back as they happen", "sm", "middle") +
  T(380, 232, "solid arrows ask, dashed arrows return; the loop repeats until the model answers without a tool call", "sm", "middle")) },

agentbuilders_codeact:{ t:"Tool calls as JSON or as code", cap:"For the refund task, a tool-calling agent spends one model call per tool call. A code agent can write one short program that calls both tools and prints the result, so it may finish in fewer model calls. The price is that generated code must run somewhere safe.",
  svg:S("ab3", 300, "Left, three model calls each making one JSON tool call; right, one model call writing code that calls two tools, then a final answer",
  T(20, 22, "ToolCallingAgent: one JSON call per step", "b") +
  B(20, 36, 330, 46, "box", ["Step 1  get_order_status", "{\"order_id\": \"A-1042\"}"]) +
  B(20, 108, 330, 46, "box", ["Step 2  refund_order", "{\"order_id\": ..., \"reason\": ...}"]) +
  B(20, 180, 330, 46, "okf", ["Step 3  final_answer", "the text the user sees"]) +
  A("ab3", "M185 82 L185 106") + A("ab3", "M185 154 L185 178") +
  T(410, 22, "CodeAgent: one program per step", "b") +
  B(410, 36, 330, 118, "ka", ["Step 1  the model writes code", "info = get_order_status(order_id=...)", "if \"delivered\" in info:", "    refund_order(order_id=..., reason=...)"]) +
  B(410, 180, 330, 46, "okf", ["Step 2  final_answer", "the text the user sees"]) +
  A("ab3", "M575 154 L575 178") +
  T(185, 252, "3 model calls", "b", "middle") + T(575, 252, "2 model calls", "b", "middle") +
  T(380, 284, "the code runs in an executor: the local one is restricted, Docker, E2B, Modal or Blaxel isolate it", "sm", "middle")) },

agentbuilders_pipeline:{ t:"Pipeline, agent and team", cap:"A pipeline has fixed edges that you draw. An agent decides at run time which tool to call. A team adds a leader that either routes a request to one member or coordinates several. Haystack offers the first two; Agno offers the second and third.",
  svg:S("ab4", 384, "Three rows: a fixed pipeline, a tool loop, and a team with a leader and two members",
  T(20, 22, "Pipeline (Haystack): edges are fixed", "b") +
  B(20, 34, 190, 50, "box", ["Retriever", "InMemoryBM25Retriever"]) +
  B(285, 34, 190, 50, "box", ["Prompt builder", "ChatPromptBuilder"]) +
  B(550, 34, 190, 50, "box", ["Chat generator", "any model component"]) +
  A("ab4", "M210 59 L279 59") + A("ab4", "M475 59 L544 59") +
  T(20, 118, "Agent (Haystack Agent, Agno Agent): the model picks the next step", "b") +
  B(20, 130, 190, 50, "ka", ["Chat generator", "decides: answer or tool"]) +
  B(285, 130, 190, 50, "sp", ["Tools", "your functions"]) +
  B(550, 130, 190, 50, "okf", ["Final text", "no tool call left"]) +
  A("ab4", "M210 148 L279 148") + A("ab4", "M279 164 L210 164", "ln dash") +
  A("ab4", "M115 180 L115 198 L645 198 L645 186") +
  T(380, 214, "when the model asks for no tool, the loop ends", "sm", "middle") +
  T(20, 246, "Team (Agno Team): a leader and members", "b") +
  B(20, 274, 190, 66, "ka", ["Team leader", "mode: route or coordinate"]) +
  B(285, 258, 190, 44, "box", ["Member: Status", "reads orders"]) +
  B(285, 312, 190, 44, "box", ["Member: Refunds", "issues refunds"]) +
  B(550, 285, 190, 44, "okf", ["Answer", "to the user"]) +
  A("ab4", "M210 290 L279 282") + A("ab4", "M210 324 L279 332") +
  A("ab4", "M475 282 L544 298") + A("ab4", "M475 334 L544 318") +
  T(380, 376, "route sends the request to one member; coordinate lets the leader delegate and then write the answer", "sm", "middle")) },

agentbuilders_typed:{ t:"Two ways to get valid structured output", cap:"Validate and retry lets the model write anything, checks the result and asks again on failure, so a bad answer costs another call. Constrained decoding removes illegal tokens before each choice, so the text cannot break the format, but it needs a server that exposes the decoding step.",
  svg:S("ab5", 300, "Top lane: the model writes JSON, Pydantic validates it, and failures are sent back. Bottom lane: a grammar masks illegal tokens at every step",
  T(20, 22, "Validate and retry (Instructor)", "b") +
  B(20, 36, 190, 56, "box", ["Model writes JSON", "any provider"]) +
  B(285, 36, 190, 56, "ka", ["Pydantic validates", "types and your rules"]) +
  B(550, 36, 190, 56, "okf", ["Typed object", "returned to your code"]) +
  A("ab5", "M210 64 L279 64") + A("ab5", "M475 64 L544 64") +
  A("ab5", "M380 92 L380 126 L115 126 L115 98", "ln dash") +
  T(247, 120, "error text goes back, then retry", "sm", "middle") +
  T(20, 168, "Constrained decoding (Outlines, Guidance)", "b") +
  B(20, 182, 190, 56, "box", ["Next-token scores", "from the model"]) +
  B(285, 182, 190, 56, "ka", ["Grammar mask", "illegal tokens removed"]) +
  B(550, 182, 190, 56, "okf", ["Pick a legal token", "valid by construction"]) +
  A("ab5", "M210 210 L279 210") + A("ab5", "M475 210 L544 210") +
  A("ab5", "M645 238 L645 266 L115 266 L115 244", "ln dash") +
  T(380, 284, "repeat for every token until the grammar says the output is complete", "sm", "middle")) },

agentbuilders_memory:{ t:"Three ways a memory framework fits around an agent", cap:"Letta keeps memory inside the agent and lets it edit its own files. Mem0 sits beside the agent: an LLM extracts facts from chats and a vector store finds them again. Zep keeps facts as edges in a temporal graph, each with the time it was true, and returns a ready-made context block.",
  svg:S("ab6", 320, "Three rows: Letta memory files in the prompt, Mem0 extract and search, Zep graph and context block",
  T(20, 22, "Letta: the agent edits its own memory", "b") +
  B(20, 34, 200, 52, "sp", ["Memory files", "system/ files in the prompt"]) +
  B(280, 34, 200, 52, "ka", ["Agent", "reads and rewrites them"]) +
  B(540, 34, 200, 52, "box", ["Other files", "read when needed"]) +
  A("ab6", "M220 60 L274 60") + A("ab6", "M274 70 L220 70", "ln dash") + A("ab6", "M480 60 L534 60") +
  T(20, 120, "Mem0: extract, store, search", "b") +
  B(20, 132, 200, 52, "box", ["Chat messages", "add(messages, user_id)"]) +
  B(280, 132, 200, 52, "ka", ["LLM extracts facts", "short memory texts"]) +
  B(540, 132, 200, 52, "sp", ["Vector store", "search(query, filters)"]) +
  A("ab6", "M220 158 L274 158") + A("ab6", "M480 158 L534 158") +
  T(20, 218, "Zep: temporal graph and context block", "b") +
  B(20, 230, 200, 52, "box", ["Thread messages", "thread.add_messages"]) +
  B(280, 230, 200, 52, "ka", ["Context graph", "facts with valid dates"]) +
  B(540, 230, 200, 52, "okf", ["Context block", "thread.get_context"]) +
  A("ab6", "M220 256 L274 256") + A("ab6", "M480 256 L534 256") +
  T(380, 310, "in all three the result ends up as text in the next prompt; they differ in who decides what to keep", "sm", "middle")) },

agentbuilders_strands:{ t:"The Strands loop", cap:"The Agent sends the prompt, the tool descriptions and the history to the model. If the model asks for a tool, Strands runs the matching decorated function and sends the result back. The loop ends when the model answers in text. The model object is the only part that changes between Claude on Anthropic, Claude on Bedrock and a local model.",
  svg:S("ab7", 250, "A Strands Agent loops between a model object and decorated tool functions until the model answers in text",
  B(20, 40, 130, 60, "fill", ["Prompt", "user message"]) +
  B(190, 24, 190, 92, "ka", ["Agent", "system prompt", "message history"]) +
  B(440, 14, 150, 56, "okf", ["Model object", "swap one line"]) +
  B(440, 86, 150, 56, "sp", ["@tool functions", "docstring = description"]) +
  B(630, 14, 110, 56, "box", ["AnthropicModel", "BedrockModel"]) +
  B(630, 86, 110, 56, "box", ["OllamaModel", "free path"]) +
  A("ab7", "M150 70 L184 70") + A("ab7", "M380 42 L434 42") + A("ab7", "M434 58 L380 58", "ln dash") +
  A("ab7", "M380 98 L434 106") + A("ab7", "M434 126 L380 112", "ln dash") +
  A("ab7", "M590 42 L624 42") + A("ab7", "M590 114 L624 114") +
  A("ab7", "M285 116 L285 180 L85 180 L85 106", "ln dash") +
  T(185, 202, "final text answer goes back to the caller", "sm", "middle") +
  T(380, 236, "solid arrows ask, dashed arrows return; the loop repeats while the model asks for tools", "sm", "middle")) },

agentbuilders_agentcore:{ t:"Where AgentCore services sit around an agent", cap:"The agent code is yours and can use any framework. Runtime hosts it and isolates each session. Gateway, Memory, Identity, Code Interpreter and Browser are services the agent calls; Observability records the whole run. The managed harness replaces the code box with configuration.",
  svg:S("ab8", 300, "An agent hosted in AgentCore Runtime calls Gateway, Memory, Identity, Code Interpreter and Browser services while Observability records the run",
  B(20, 30, 130, 60, "fill", ["Client", "agentcore invoke"]) +
  B(190, 20, 270, 200, "pr", []) + T(325, 44, "AgentCore Runtime", "b", "middle") + T(325, 60, "one isolated session per user", "sm", "middle") +
  B(215, 76, 220, 56, "ka", ["Your agent code", "Strands, LangGraph, ..."]) +
  B(215, 148, 220, 56, "box", ["or: managed harness", "model, prompt, tools as config"]) +
  B(520, 14, 220, 46, "sp", ["Gateway", "APIs and Lambda as MCP tools"]) +
  B(520, 72, 220, 46, "sp", ["Memory", "short and long term"]) +
  B(520, 130, 220, 46, "sp", ["Identity", "who the agent acts as"]) +
  B(520, 188, 105, 46, "sp", ["Code", "Interpreter"]) +
  B(635, 188, 105, 46, "sp", ["Browser", "managed"]) +
  A("ab8", "M150 60 L184 60") +
  A("ab8", "M435 90 L514 40") + A("ab8", "M435 104 L514 96") + A("ab8", "M435 118 L514 150") +
  B(190, 244, 550, 40, "okf", ["Observability: OpenTelemetry traces and logs for every step, in CloudWatch"]) +
  A("ab8", "M325 220 L325 240", "ln dash")) },

agentbuilders_msmap:{ t:"Microsoft agent tools from click to code", cap:"Left to right, the builder changes from a business user to a developer and control grows. Copilot Studio and Foundry prompt agents are hosted and declarative. Hosted agents and Agent Framework run your own code, and Agent Framework can use Claude directly or through Foundry.",
  svg:S("ab9", 250, "Four Microsoft options in a row from low-code Copilot Studio to Foundry prompt agents, Foundry hosted agents and Agent Framework code",
  B(20, 30, 160, 84, "pr", ["Copilot Studio", "agents, workflows", "Teams, web, channels"]) +
  B(205, 30, 160, 84, "ka", ["Foundry prompt agent", "model, instructions,", "tools: no code"]) +
  B(390, 30, 160, 84, "sp", ["Foundry hosted agent", "your code or", "framework, managed"]) +
  B(575, 30, 165, 84, "st", ["Agent Framework", "Python, .NET, Go", "open source"]) +
  A("ab9", "M180 72 L199 72") + A("ab9", "M365 72 L384 72") + A("ab9", "M550 72 L569 72") +
  T(100, 140, "business user", "sm", "middle") + T(285, 140, "developer, portal", "sm", "middle") +
  T(470, 140, "developer, CI", "sm", "middle") + T(657, 140, "developer, any host", "sm", "middle") +
  B(20, 160, 160, 48, "okf", ["Claude: external", "model, admin enables"]) +
  B(390, 164, 350, 40, "okf", ["Claude: AnthropicFoundryClient or AnthropicClient"]) +
  T(380, 234, "less code and less control on the left; more code and more control on the right", "sm", "middle")) },

agentbuilders_genkit:{ t:"A Genkit flow from test to deploy", cap:"A flow wraps ai.generate and its tools in typed input and output. During development the Developer UI runs the flow and shows each model and tool step as a trace. For production the same flow is served over HTTP with startFlowServer on Cloud Run or another host. Model plugins decide which provider the flow calls.",
  svg:S("ab10", 290, "A Genkit flow with tools is run in the Developer UI during development and served by startFlowServer in production, calling a model plugin",
  B(20, 20, 170, 66, "fill", ["Developer UI", "genkit start", "playground, traces"]) +
  B(230, 20, 250, 112, "ka", ["Flow: supportFlow", "input and output schemas", "ai.generate, maxTurns"]) +
  B(230, 150, 250, 50, "sp", ["Tools", "get_order_status, refund_order"]) +
  B(520, 20, 220, 50, "okf", ["Model plugin", "anthropic, googleAI, ollama"]) +
  B(520, 86, 220, 46, "box", ["vertexModelGarden", "Claude on Google Cloud"]) +
  B(20, 150, 170, 50, "box", ["startFlowServer", "POST /supportFlow"]) +
  B(20, 226, 170, 50, "pr", ["Cloud Run, Firebase,", "Lambda, any host"]) +
  A("ab10", "M190 53 L224 53") + A("ab10", "M480 45 L514 45") + A("ab10", "M480 100 L514 108") +
  A("ab10", "M355 132 L355 144") + A("ab10", "M230 132 L196 150") + A("ab10", "M105 200 L105 222") +
  T(480, 250, "write and test with the UI, then serve the same flow over HTTP", "sm", "middle")) },

agentbuilders_n8n:{ t:"An n8n agent workflow as nodes and typed ports", cap:"The trigger and the Set node pass the question to the AI Agent node. The model and the tools are not in the main line: they plug into the agent's own ports, ai_languageModel and ai_tool. The credential is a separate record that the model node only points to, so the exported workflow file holds no key.",
  svg:S("ab11", 290, "An n8n workflow: manual trigger, a Set node and an AI Agent node, with a Claude chat model and two code tools plugged into the agent and a separate credential store",
  B(20, 30, 130, 56, "fill", ["Manual Trigger", "or chat, schedule"]) +
  B(190, 30, 130, 56, "box", ["Set node", "chatInput"]) +
  B(360, 14, 190, 88, "ka", ["AI Agent node", "agent 3.1", "maxIterations 5"]) +
  B(590, 30, 150, 56, "okf", ["Output", "text answer"]) +
  A("ab11", "M150 58 L184 58") + A("ab11", "M320 58 L354 58") + A("ab11", "M550 58 L584 58") +
  B(190, 150, 170, 52, "okf", ["Claude", "lmChatAnthropic"]) +
  B(380, 150, 160, 52, "sp", ["get_order_status", "toolCode"]) +
  B(560, 150, 180, 52, "sp", ["refund_order", "toolCode"]) +
  A("ab11", "M275 150 L400 108", "ln dash") + A("ab11", "M460 150 L455 108", "ln dash") + A("ab11", "M650 150 L520 108", "ln dash") +
  B(20, 226, 340, 44, "pr", ["Credential record anthropicApi", "apiKey, url: stored encrypted"]) +
  A("ab11", "M190 188 L100 188 L100 220", "ln dash") +
  T(560, 252, "workflow JSON keeps only the credential id", "sm", "middle")) },

agentbuilders_orch:{ t:"One agent job, two orchestrators", cap:"The agent function is plain Python and knows nothing about the scheduler. Prefect wraps it in a retried task and pauses the flow for approval before the refund. Dagster stores the proposals as an asset, checks them, and leaves the refund asset to be started by a person.",
  svg:S("ab12", 270, "A schedule starts either a Prefect flow with a retried review task, a pause for approval and a refund task, or a Dagster proposals asset with a check and a manual refund asset, both calling the same agent function",
  T(150, 20, "Prefect flow: nightly_refunds", "b", "start") +
  B(150, 28, 150, 56, "box", ["review_order", "retries=2"]) +
  B(320, 28, 150, 56, "st", ["pause_flow_run", "waits for Approval"]) +
  B(490, 28, 150, 56, "box", ["refund", "no retries"]) +
  A("ab12", "M300 56 L314 56") + A("ab12", "M470 56 L484 56") +
  B(20, 100, 110, 56, "fill", ["Schedule", "cron 0 2 * * *"]) +
  A("ab12", "M130 112 L144 70") + A("ab12", "M130 144 L144 206") +
  B(320, 104, 170, 48, "pr", ["agent_job.propose", "Claude, read-only"]) +
  T(510, 124, "the agent function does not know", "sm", "start") + T(510, 140, "which scheduler runs it", "sm", "start") +
  A("ab12", "M280 84 L280 122 L314 122") + A("ab12", "M280 180 L280 136 L314 136", "ln dash") +
  T(150, 172, "Dagster job", "b", "start") +
  B(150, 180, 150, 56, "box", ["refund_proposals", "RetryPolicy"]) +
  B(320, 180, 150, 56, "okf", ["asset check", "format is valid"]) +
  B(490, 180, 150, 56, "st", ["approved_refunds", "started by hand"]) +
  A("ab12", "M300 208 L314 208") + A("ab12", "M470 208 L484 208")) },

agentbuilders_agentforce_script:{ t:"Agent Script: code decides, the model words it", cap:"Per Salesforce's architecture guide, Agent Script is compiled into an Agent Graph that the Atlas engine walks each turn. Deterministic nodes run as code, and the model is called only where a node has prompt text. Rules that must hold belong in the code path.", svg:S("ab13", 300, "Agent Script compiled into an agent graph with deterministic and model nodes",
  B(10, 20, 150, 56, "sp", ["Agent Script", ".agent file"]) +
  B(200, 20, 150, 56, "fill", ["Agent Graph", "compiled, not edited"]) +
  B(390, 20, 170, 56, "pr", ["Atlas engine", "walks the graph per turn"]) +
  A("ab13", "M160 48 L194 48") + A("ab13", "M350 48 L384 48") +
  B(40, 130, 200, 56, "st", ["before_reasoning", "deterministic: checks"]) +
  B(280, 130, 200, 56, "ka", ["reasoning", "mixed: | text + actions"]) +
  B(520, 130, 200, 56, "st", ["after_reasoning", "deterministic: updates"]) +
  A("ab13", "M240 158 L274 158") + A("ab13", "M480 158 L514 158") +
  A("ab13", "M475 76 L380 124", "ln dash") +
  B(130, 220, 230, 52, "box", ["available when flag", "set in code, not by the model"], false) +
  B(400, 220, 230, 52, "okf", ["model call", "only where prompt text exists"], false) +
  A("ab13", "M380 186 L260 214") + A("ab13", "M380 186 L500 214")) },

agentbuilders_agentforce_lifecycle:{ t:"From script to a tested agent with the sf agent commands", cap:"Commands as listed in the plugin-agent README (checked against the documentation, not run). Validate and publish come first, an agent must be active to be previewed, and a stored test spec lets a pipeline rerun the same cases after every change.", svg:S("ab14", 270, "Lifecycle: generate, validate, publish, activate, preview, test",
  B(10, 24, 110, 56, "sp", ["generate", "authoring-bundle"]) + B(140, 20, 110, 56, "fill", ["validate", "script compiles"]) +
  B(270, 20, 110, 56, "fill", ["publish", "deploys bundle"]) + B(400, 20, 110, 56, "st", ["activate", "required to preview"]) +
  B(530, 20, 110, 56, "ka", ["preview", "start, send, end"]) +
  A("ab14", "M120 48 L134 48") + A("ab14", "M250 48 L264 48") + A("ab14", "M380 48 L394 48") + A("ab14", "M510 48 L524 48") +
  B(10, 150, 140, 56, "sp", ["generate test-spec", "YAML test cases"]) + B(180, 150, 140, 56, "fill", ["test create", "--spec, --api-name"]) +
  B(350, 150, 140, 56, "pr", ["test run --wait", "junit or json"]) + B(520, 150, 140, 56, "okf", ["test results", "--job-id"]) +
  A("ab14", "M150 178 L174 178") + A("ab14", "M320 178 L344 178") + A("ab14", "M490 178 L514 178") +
  T(10, 130, "Test loop, rerun after every change", "b") + T(10, 14, "Build loop", "b")) }

});
