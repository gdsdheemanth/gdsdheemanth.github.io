/* models: other models and providers, original drawings */
Object.assign(FIGS, {

models_responses:{ t:"One tool round trip: Claude Messages and OpenAI Responses", cap:"Both are stateless when you resend the history. Claude returns typed content blocks and you answer with a tool_result block. Responses returns typed output items and you answer with a function_call_output item. The id field differs: tool_use_id for Claude, call_id for OpenAI.",
  svg:S("mo1", 270, "Two rows of three boxes: the Claude Messages tool round trip and the OpenAI Responses tool round trip",
  T(20, 24, "Claude Messages API  POST /v1/messages", "b") +
  B(20, 36, 215, 62, "ka", ["messages + tools", "input_schema"]) +
  B(272, 36, 215, 62, "ka", ["content: tool_use block", "stop_reason: tool_use"]) +
  B(525, 36, 215, 62, "ka", ["user message with", "tool_result (tool_use_id)"]) +
  A("mo1", "M235 67 L266 67") + A("mo1", "M487 67 L519 67") +
  T(20, 150, "OpenAI Responses API  POST /v1/responses", "b") +
  B(20, 162, 215, 62, "okf", ["input items + tools", "parameters, strict"]) +
  B(272, 162, 215, 62, "okf", ["output: function_call", "call_id, arguments (string)"]) +
  B(525, 162, 215, 62, "okf", ["input item", "function_call_output (call_id)"]) +
  A("mo1", "M235 193 L266 193") + A("mo1", "M487 193 L519 193") +
  T(380, 252, "then the model answers again, or asks for more calls", "sm", "middle")) },

models_agentsdk:{ t:"Where the Agents SDK sits", cap:"The Agents SDK is a Python library that runs the loop for you on top of the Responses API by default. The Claude column shows the same layers. Model names are examples of the layer, not a recommendation.",
  svg:S("mo2", 280, "Layers: model, API, agent library, for OpenAI and for Claude",
  T(20, 24, "OpenAI", "b") + T(400, 24, "Claude", "b") +
  B(20, 36, 340, 54, "okf", ["Agents SDK  (openai-agents)", "Agent, Runner, tools, handoffs, guardrails"]) +
  B(20, 108, 340, 54, "okf", ["Responses API  /v1/responses", "items, built-in tools, reasoning"]) +
  B(20, 180, 340, 54, "okf", ["Models", "ids from the models page"]) +
  B(400, 36, 340, 54, "ka", ["Claude Agent SDK, tool runner", "your loop or a library's loop"]) +
  B(400, 108, 340, 54, "ka", ["Messages API  /v1/messages", "content blocks, server tools, thinking"]) +
  B(400, 180, 340, 54, "ka", ["Models", "claude-sonnet-5-6 and others"]) +
  A("mo2", "M190 90 L190 106") + A("mo2", "M190 162 L190 178") +
  A("mo2", "M570 90 L570 106") + A("mo2", "M570 162 L570 178") +
  T(380, 262, "each layer calls the one below it; you can start at any layer", "sm", "middle")) },

models_voice:{ t:"Two ways to build a voice agent", cap:"A pipeline chains speech to text, a text model and text to speech, so each hop adds delay. A realtime model takes audio in and sends audio out over one session, and can call your tools in the middle of the conversation.",
  svg:S("mo3", 260, "A three step voice pipeline above a single realtime model session",
  T(20, 24, "Pipeline: three services, three hops", "b") +
  B(20, 36, 130, 54, "fill", ["Microphone"]) +
  B(190, 36, 150, 54, "box", ["Speech to text"]) +
  B(380, 36, 150, 54, "ka", ["Text model", "and your tools"]) +
  B(570, 36, 170, 54, "box", ["Text to speech"]) +
  A("mo3", "M150 63 L184 63") + A("mo3", "M340 63 L374 63") + A("mo3", "M530 63 L564 63") +
  T(20, 134, "Realtime: one session, audio in and audio out", "b") +
  B(20, 146, 130, 54, "fill", ["Microphone"]) +
  B(190, 146, 340, 54, "okf", ["Realtime model session", "turn detection, tools, interruption"]) +
  B(570, 146, 170, 54, "fill", ["Speaker"]) +
  A("mo3", "M150 173 L184 173") + A("mo3", "M530 173 L564 173") +
  T(380, 236, "the pipeline is easier to log and test; the realtime session is faster to respond", "sm", "middle")) },

models_agentsmd:{ t:"How Codex reads AGENTS.md", cap:"Codex checks the global folder first, then walks from the project root down to the folder you run in. Files are joined root first, so the file nearest to your work comes last and wins. The default size cap is 32 KiB for the combined text.",
  svg:S("mo4", 270, "Three AGENTS.md files joined from the global folder, the repo root and a service folder into one prompt",
  B(20, 30, 200, 56, "fill", ["~/.codex/AGENTS.md", "global, personal"]) +
  B(20, 108, 200, 56, "fill", ["repo/AGENTS.md", "project rules"]) +
  B(20, 186, 200, 56, "fill", ["repo/service/AGENTS.md", "closest to the work"]) +
  B(310, 78, 190, 96, "ka", ["joined in this order", "blank line between", "later text overrides"]) +
  B(570, 78, 170, 96, "okf", ["Codex prompt", "read once at start", "cap: 32 KiB"]) +
  A("mo4", "M220 58 L304 110") + A("mo4", "M220 136 L304 128") + A("mo4", "M220 214 L304 148") +
  A("mo4", "M500 126 L564 126") +
  T(380, 262, "in each folder: AGENTS.override.md first, then AGENTS.md", "sm", "middle")) },

models_interaction:{ t:"A Gemini Interaction is a list of steps", cap:"One interactions.create call returns one Interaction with a list of typed steps. When the last step is a function_call the status is requires_action, and you answer with a function_result step in the next call, linked by previous_interaction_id.",
  svg:S("mo5", 280, "A request, an interaction with steps and status requires_action, then a second request with a function result",
  B(20, 90, 150, 80, "fill", ["Your request", "model, input", "tools, config"]) +
  B(230, 20, 260, 232, "pr", []) + T(360, 42, "Interaction  int_1", "b", "middle") +
  B(250, 60, 220, 34, "box", ["thought  (summary)"]) +
  B(250, 104, 220, 34, "box", ["google_search_call"]) +
  B(250, 148, 220, 34, "box", ["function_call  (id, name)"]) +
  B(250, 196, 220, 34, "st", ["status: requires_action"]) +
  B(550, 90, 190, 80, "fill", ["Next request", "function_result", "call_id = step id"]) +
  A("mo5", "M170 130 L224 130") + A("mo5", "M490 130 L544 130") +
  T(645, 196, "+ previous_interaction_id", "sm", "middle") +
  T(645, 214, "+ the same tools list", "sm", "middle")) },

models_geministate:{ t:"Stateful or stateless Gemini conversations", cap:"With store true (the default) the server keeps the history and you send only the new input. With store false you keep the history and resend it, including thought and function_call steps unchanged. Retention figures are from the Interactions overview page.",
  svg:S("mo6", 250, "Stateful sends previous_interaction_id; stateless resends the full history",
  T(20, 24, "Stateful  (store: true)", "b") +
  B(20, 36, 170, 60, "pr", ["turn 2 request", "new input only"]) +
  B(240, 36, 230, 60, "pr", ["previous_interaction_id", "server finds the history"]) +
  B(520, 36, 220, 60, "fill", ["kept 55 days paid", "1 day on the free tier"]) +
  A("mo6", "M190 66 L234 66") + A("mo6", "M470 66 L514 66") +
  T(20, 146, "Stateless  (store: false)", "b") +
  B(20, 158, 170, 60, "pr", ["turn 2 request", "full history"]) +
  B(240, 158, 230, 60, "pr", ["thought + function_call", "steps sent unchanged"]) +
  B(520, 158, 220, 60, "st", ["no previous_interaction_id", "no background mode"]) +
  A("mo6", "M190 188 L234 188") + A("mo6", "M470 188 L514 188")) },

models_adapter:{ t:"A neutral tool spec and one adapter per provider", cap:"Your code holds one tool spec and one loop. Each adapter renders the spec in its provider's shape, parses calls into (id, name, dict) and builds the result item. The three adapters in the text are about 15 lines each.",
  svg:S("mo7", 290, "A neutral spec feeds three adapters for Claude, OpenAI and Gemini, which feed one agent loop",
  B(20, 100, 150, 80, "fill", ["Neutral tool spec", "name, description,", "JSON schema"]) +
  B(250, 20, 230, 66, "ka", ["Claude adapter", "tool_use / tool_result"]) +
  B(250, 112, 230, 66, "okf", ["OpenAI adapter", "function_call / _output"]) +
  B(250, 204, 230, 66, "pr", ["Gemini adapter", "function_call / _result"]) +
  B(560, 100, 180, 80, "sp", ["One agent loop", "calls, run, results"]) +
  A("mo7", "M170 125 L244 66") + A("mo7", "M170 140 L244 145") + A("mo7", "M170 155 L244 224") +
  A("mo7", "M480 53 L554 125") + A("mo7", "M480 145 L554 140") + A("mo7", "M480 237 L554 156")) },

models_card:{ t:"What to read on a model card", cap:"Five lines decide whether an open-weight model fits an agent. Each one maps to a deployment decision, so read them before you download anything.",
  svg:S("mo8", 250, "Five model card fields in a row, each pointing to the decision it drives",
  B(20, 30, 128, 60, "ka", ["Licence", "terms of use"]) +
  B(167, 30, 128, 60, "ka", ["Total and", "active size"]) +
  B(314, 30, 128, 60, "ka", ["Context", "length"]) +
  B(461, 30, 128, 60, "ka", ["Chat template", "and tool format"]) +
  B(608, 30, 132, 60, "ka", ["Reasoning", "switch"]) +
  A("mo8", "M84 90 L84 140") + A("mo8", "M231 90 L231 140") + A("mo8", "M378 90 L378 140") + A("mo8", "M525 90 L525 140") + A("mo8", "M674 90 L674 140") +
  B(20, 142, 128, 70, "okf", ["Who may use it", "and for what"]) +
  B(167, 142, 128, 70, "okf", ["GPU memory", "and speed"]) +
  B(314, 142, 128, 70, "okf", ["What input", "it accepts"]) +
  B(461, 142, 128, 70, "okf", ["Server flag:", "tool-call parser"]) +
  B(608, 142, 132, 70, "okf", ["Tokens spent,", "latency, cost"]) +
  T(380, 238, "read all five, then test the exact build you will serve", "sm", "middle")) },

models_pickstep:{ t:"A cascade: cheap tier first, code checks the reply", cap:"Each tier answers, and a check in code decides whether the reply is good enough. Only a failed check moves the request to the next tier. Log which tier answered.",
  svg:S("mo9", 270, "Three tiers with a code check after each; a passing check returns the reply and a failing one moves up",
  B(20, 40, 108, 60, "pr", ["Tier 1", "local, small"]) +
  B(177, 40, 108, 60, "st", ["Check", "in code"]) +
  B(334, 40, 108, 60, "pr", ["Tier 2", "hosted open"]) +
  B(491, 40, 108, 60, "st", ["Check", "in code"]) +
  B(648, 40, 108, 60, "ka", ["Tier 3", "Claude"]) +
  A("mo9", "M128 70 L171 70") + A("mo9", "M285 70 L328 70", "ln") + A("mo9", "M442 70 L485 70") + A("mo9", "M599 70 L642 70") +
  T(306, 62, "fail", "sm", "middle") + T(620, 62, "fail", "sm", "middle") +
  B(177, 170, 422, 56, "okf", ["Use the reply", "and log which tier answered"]) +
  A("mo9", "M231 100 L231 164") + A("mo9", "M545 100 L545 164") + A("mo9", "M702 100 L702 198 L605 198") +
  T(250, 138, "pass", "sm") + T(564, 138, "pass", "sm") +
  T(380, 256, "the check must be cheap and objective: known tool, valid JSON, expected argument names", "sm", "middle")) },

models_gateway:{ t:"A gateway between agents and models", cap:"Agents speak one API to the gateway. The gateway holds the provider keys, picks a deployment, retries, falls back and logs each call. LiteLLM runs on your own server; OpenRouter is hosted.",
  svg:S("mo10", 280, "Agents call a gateway that routes to Claude, a hosted open model or a local server",
  B(20, 100, 140, 80, "fill", ["Agents", "one base_url,", "one API shape"]) +
  B(240, 40, 220, 200, "pr", []) + T(350, 66, "Gateway", "b", "middle") +
  B(260, 78, 180, 32, "box", ["keys and budgets"]) +
  B(260, 116, 180, 32, "box", ["routing strategy"]) +
  B(260, 154, 180, 32, "box", ["retries, fallbacks"]) +
  B(260, 192, 180, 32, "box", ["logs and cost"]) +
  B(540, 30, 200, 60, "ka", ["Claude", "Messages API"]) +
  B(540, 110, 200, 60, "okf", ["Hosted open model", "OpenAI-compatible"]) +
  B(540, 190, 200, 60, "fill", ["Local server", "Ollama, vLLM, llama.cpp"]) +
  A("mo10", "M160 140 L234 140") + A("mo10", "M460 120 L534 62") + A("mo10", "M460 140 L534 140") + A("mo10", "M460 160 L534 220")) },

models_oneline:{ t:"Same agent, three backends, one config line", cap:"The loop and the tools never change. The provider value in config.toml selects which step function runs and which section of the file is read. Claude uses the Messages API; the other two use the Chat Completions shape.",
  svg:S("mo11", 270, "config.toml provider line selects one of three backends for the same agent loop",
  B(20, 90, 170, 70, "st", ["config.toml", "provider = ..."]) +
  B(250, 90, 170, 70, "sp", ["Agent loop", "same tools"]) +
  B(500, 20, 240, 60, "ka", ["claude_step", "Messages API"]) +
  B(500, 105, 240, 60, "okf", ["openai_step: hosted", "router.huggingface.co/v1"]) +
  B(500, 190, 240, 60, "fill", ["openai_step: local", "localhost:11434/v1"]) +
  A("mo11", "M190 125 L244 125") + A("mo11", "M420 112 L494 50") + A("mo11", "M420 125 L494 135") + A("mo11", "M420 140 L494 220")) },

models_hosted:{ t:"Where a hosted open-model request travels", cap:"Direct providers answer from their own GPUs. A router such as Hugging Face Inference Providers or OpenRouter forwards to one of several providers and can switch if one fails. A NIM container runs on GPUs you control.",
  svg:S("mo12", 280, "An application sends requests directly to a provider, through a router to providers, or to a container on its own GPUs",
  B(20, 100, 130, 80, "fill", ["Your agent", "base_url + key"]) +
  B(260, 20, 200, 56, "okf", ["Provider API", "Together, Fireworks, Groq"]) +
  B(260, 112, 200, 56, "pr", ["Router", "Hugging Face, OpenRouter"]) +
  B(260, 204, 200, 56, "fill", ["NIM container", "your GPUs, port 8000"]) +
  B(560, 20, 180, 56, "box", ["Provider GPUs"]) +
  B(560, 112, 180, 56, "box", ["Several providers"]) +
  B(560, 204, 180, 56, "box", ["Your network"]) +
  A("mo12", "M150 130 L254 52") + A("mo12", "M150 140 L254 140") + A("mo12", "M150 150 L254 230") +
  A("mo12", "M460 48 L554 48") + A("mo12", "M460 140 L554 140") + A("mo12", "M460 232 L554 232")) },

models_compat:{ t:"Four places where compatible servers differ", cap:"The same OpenAI client runs against every server, but behaviour differs at these seams. Test each one with your own tool-calling cases before you rely on an endpoint.",
  svg:S("mo13", 250, "Four columns: tool choice, tool call parsing, structured output and streaming, each with a typical difference",
  B(20, 30, 166, 50, "ka", ["tool_choice"]) +
  B(206, 30, 166, 50, "ka", ["Tool-call format"]) +
  B(392, 30, 166, 50, "ka", ["Structured output"]) +
  B(578, 30, 162, 50, "ka", ["Streaming, usage"]) +
  B(20, 96, 166, 110, "box", ["unsupported on", "Ollama compat;", "required needs", "a parser on vLLM"]) +
  B(206, 96, 166, 110, "box", ["parser must match", "the model family;", "arguments string", "or object"]) +
  B(392, 96, 166, 110, "box", ["response_format,", "extra_body or", "a native field;", "schema subsets"]) +
  B(578, 96, 162, 110, "box", ["arguments arrive", "in fragments by", "index; usage in", "the last chunk"]) +
  T(380, 236, "one client, four seams to test", "sm", "middle")) },

models_runtimes:{ t:"Which runtime for which job", cap:"Quantised GGUF files run well on one machine. Hugging Face weights on a GPU server need an engine that batches many requests. TGI still runs in many places, but it is in maintenance mode.",
  svg:S("mo14", 290, "An agent calls either a one-machine runtime or a GPU-server engine; TGI is shown as legacy",
  B(20, 100, 130, 80, "fill", ["Your agent", "OpenAI client,", "one base_url"]) +
  B(250, 20, 230, 100, "okf", ["One machine, GGUF", "Ollama", "LM Studio", "llama.cpp"]) +
  B(250, 150, 230, 100, "pr", ["GPU server, batching", "vLLM", "SGLang", "NIM container"]) +
  B(560, 20, 180, 100, "box", ["Dev laptop", "one or two users,", "full flag control"]) +
  B(560, 150, 180, 100, "box", ["Shared service,", "many agents,", "tool parsers"]) +
  B(250, 262, 230, 24, "st", ["TGI: maintenance mode"], false) +
  A("mo14", "M150 130 L244 80") + A("mo14", "M150 150 L244 200") + A("mo14", "M480 70 L554 70") + A("mo14", "M480 200 L554 200")) }

});
