/* realmodels: real models, original drawings */
Object.assign(FIGS, {

realmodels_providers:{ t:"One agent, three kinds of model server", cap:"The agent code talks to a small interface. Which model answers is decided by one entry in config.toml. Claude uses the Messages API. Gemini and local models (Ollama, vLLM) can be reached through the OpenAI-compatible API, so one client class covers both. Keys live in .env, never in config.toml.", svg:S("rm1", 330, "On the left, an ops assistant agent with its three tools. In the middle, a router that reads config.toml and .env. On the right, three model servers: Claude through the Messages API, Gemini through the OpenAI compatible endpoint or google-genai, and Ollama or vLLM through an OpenAI compatible endpoint on your own machine.",
  B(20, 40, 190, 150, "ka", ["Ops assistant", "system prompt", "count_rows", "run_sql (read only)", "lookup_runbook"]) +
  B(270, 40, 200, 150, "sp", ["Router", "reads config.toml", "reads .env keys", "retries, fallbacks"]) +
  B(540, 20, 200, 70, "box", ["Claude", "Messages API (cloud)"]) +
  B(540, 110, 200, 70, "box", ["Gemini", "free tier (cloud)"]) +
  B(540, 200, 200, 70, "st", ["Ollama or vLLM", "your machine, free"]) +
  A("rm1", "M210 115 L264 115") + A("rm1", "M470 90 L534 60") + A("rm1", "M470 115 L534 145") + A("rm1", "M470 140 L534 235") +
  B(20, 230, 190, 60, "fill", ["config.toml", "model names, chain"]) + B(270, 230, 200, 60, "fill", [".env", "API keys only"]) +
  A("rm1", "M115 230 L115 196", "ln dash") + A("rm1", "M370 230 L370 196", "ln dash") +
  T(380, 318, "change one line in config.toml to move the whole agent to another model", "sm", "middle")) },

realmodels_claudeloop:{ t:"The Claude tool-use loop", cap:"Each pass through the loop is one request. The model answers with stop_reason tool_use when it wants a tool, and your code runs the tool and sends the result back in the next user message. end_turn means a final answer. refusal and max_tokens need their own handling.", svg:S("rm2", 360, "A sequence between your code, the Messages API and a tool. Request one with messages and tools returns tool_use blocks. Your code runs the tool and sends tool_result. Request two returns end_turn with text.",
  T(110, 24, "Your code", "b", "middle") + T(380, 24, "Messages API", "b", "middle") + T(650, 24, "Tool (Python)", "b", "middle") +
  '<path class="ln dash" d="M110 34 L110 275"/><path class="ln dash" d="M380 34 L380 275"/><path class="ln dash" d="M650 34 L650 275"/>' +
  A("rm2", "M110 62 L374 62", "acc") + T(245, 54, "1. messages + tools", "sm", "middle") +
  A("rm2", "M374 100 L116 100") + T(245, 92, "2. stop_reason tool_use", "sm", "middle") +
  T(245, 114, "content: [tool_use id, name, input]", "sm", "middle") +
  A("rm2", "M116 140 L644 140") + T(515, 132, "3. run_sql(query)", "sm", "middle") +
  A("rm2", "M644 172 L116 172") + T(515, 164, "4. result text", "sm", "middle") +
  A("rm2", "M110 208 L374 208", "acc") + T(245, 200, "5. assistant block + tool_result", "sm", "middle") +
  A("rm2", "M374 246 L116 246") + T(245, 238, "6. stop_reason end_turn", "sm", "middle") +
  T(245, 260, "content: [text]", "sm", "middle") +
  B(430, 285, 300, 56, "fill", ["Also check each time:", "refusal, max_tokens, pause_turn"]) +
  B(20, 285, 380, 56, "okf", ["Append the assistant content unchanged,", "then one user message with all tool_results"])) },

realmodels_graph:{ t:"The agent as a LangGraph with an approval pause", cap:"The model node and the tools node loop until the model stops asking for tools. The approval check inside the tools node calls interrupt, which saves the state in the checkpointer and stops the run. A later call with Command(resume=...) and the same thread_id continues from that exact point.", svg:S("rm3", 300, "A state graph. START goes to the model node. A conditional edge goes to the tools node if there are tool calls, or to END. The tools node goes back to the model node. Inside the tools node an approval check can pause the run and save state to a checkpointer. A human resumes it.",
  B(20, 110, 90, 44, "box", ["START"]) + B(170, 100, 150, 64, "ka", ["model node", "bind_tools"]) +
  B(430, 100, 150, 64, "sp", ["tools node", "run each call"]) + B(640, 110, 100, 44, "box", ["END"]) +
  A("rm3", "M110 132 L164 132") + A("rm3", "M320 120 L424 120") + T(372, 112, "tool_calls", "sm", "middle") +
  A("rm3", "M430 150 L326 150") + T(378, 170, "results", "sm", "middle") +
  A("rm3", "M245 100 L245 50 L690 50 L690 104", "ln dash") + T(470, 42, "no tool calls", "sm", "middle") +
  B(430, 215, 150, 52, "st", ["interrupt()", "ask a human"]) + A("rm3", "M505 164 L505 209", "acc") +
  B(170, 215, 200, 52, "fill", ["checkpointer", "state saved per thread_id"]) + A("rm3", "M424 241 L376 241", "ln dash") +
  B(620, 215, 120, 52, "okf", ["Command(", "resume=yes)"]) + A("rm3", "M620 241 L586 241", "acc")) },

realmodels_harness:{ t:"Where the loop runs in each of the four builds", cap:"The same three tools, four places for the loop. In the Messages API you write it. LangChain and ADK run it in your Python process. The Claude Agent SDK starts the Claude Code engine as a child process and talks to it, so your tools are served over an in-process MCP server.", svg:S("rm4", 330, "Four rows. Claude API: your loop calls the API. LangChain and LangGraph: library loop calls a chat model. ADK: Runner and session service call Gemini or LiteLLM. Claude Agent SDK: your process starts the Claude Code engine which calls Claude and calls back into your tools over MCP.",
  T(20, 24, "Build", "b") + T(190, 24, "Who runs the loop", "b") + T(470, 24, "Model reached through", "b") +
  B(20, 36, 150, 52, "box", ["Claude API"]) + B(190, 36, 250, 52, "ka", ["your while loop", "you handle stop_reason"]) + B(470, 36, 270, 52, "fill", ["anthropic SDK, Messages API"]) +
  B(20, 100, 150, 52, "box", ["LangChain,", "LangGraph"]) + B(190, 100, 250, 52, "ka", ["create_agent or StateGraph", "in your process"]) + B(470, 100, 270, 52, "fill", ["init_chat_model", "Claude, Gemini, Ollama"]) +
  B(20, 164, 150, 52, "box", ["Google ADK"]) + B(190, 164, 250, 52, "ka", ["Runner + session service", "in your process"]) + B(470, 164, 270, 52, "fill", ["Gemini native, others via LiteLLM"]) +
  B(20, 228, 150, 52, "box", ["Claude Agent SDK"]) + B(190, 228, 250, 52, "sp", ["Claude Code engine", "child process, built-in loop"]) + B(470, 228, 270, 52, "fill", ["Claude (Anthropic, Bedrock, Vertex)"]) +
  A("rm4", "M440 62 L464 62") + A("rm4", "M440 126 L464 126") + A("rm4", "M440 190 L464 190") + A("rm4", "M440 254 L464 254") +
  T(380, 310, "tools: plain Python functions in the first three, an in-process MCP server in the last", "sm", "middle")) },

realmodels_fallback:{ t:"Retries first, then the next model", cap:"A transient error (429, 5xx, timeout) is retried on the same model with random exponential backoff. When the retries run out, or the error is permanent for that provider (no key, 401), the router moves to the next entry in the chain. The local model is the last stop, so the agent still answers during a cloud outage.", svg:S("rm5", 300, "A request enters the router and goes to Claude. On a transient error it retries up to three times with backoff. If that still fails it goes to Gemini with the same policy, then to a local Ollama model. Any provider that answers returns the result. If all fail an error is raised.",
  B(20, 100, 110, 60, "ka", ["Request", "question"]) +
  B(190, 100, 140, 60, "box", ["Claude", "3 tries"]) + B(380, 100, 140, 60, "box", ["Gemini", "3 tries"]) + B(570, 100, 140, 60, "st", ["Ollama", "3 tries"]) +
  A("rm5", "M130 130 L184 130") + A("rm5", "M330 130 L374 130", "kac") + A("rm5", "M520 130 L564 130", "kac") +
  T(352, 122, "fail", "sm", "middle") + T(542, 122, "fail", "sm", "middle") +
  A("rm5", "M260 100 L260 50 L450 50 L450 30", "ln dash") +
  B(350, 8, 200, 24, "okf", ["answer returned"], false) +
  A("rm5", "M640 160 L640 214", "kac") + B(520, 214, 220, 48, "st", ["RuntimeError: all failed", "list each error"]) +
  B(170, 200, 330, 70, "fill", ["Retry: 429, 5xx, timeout", "No retry: 400, 401, 403, refusal", "wait: random exponential, 1 to 20 s"]) ) },

realmodels_testing:{ t:"Test levels for an agent that calls real models", cap:"Most tests run offline in milliseconds against scripted or recorded replies. A small eval set runs against the real model on demand and before a release. Cost and flakiness grow as you go up, so the number of tests shrinks.", svg:S("rm6", 310, "A pyramid with three levels. Bottom: unit tests for tools and the loop with scripted replies, run on every commit. Middle: replay of recorded real responses, run on every commit. Top: a small live eval set, run nightly or before release. Right side shows cost and speed.",
  '<path class="box" d="M60 280 L700 280 L560 200 L200 200 Z"/>' + '<path class="fill" d="M200 200 L560 200 L480 130 L280 130 Z"/>' + '<path class="ka" d="M280 130 L480 130 L420 60 L340 60 Z"/>' +
  T(380, 248, "Tools and loop with scripted replies", "b", "middle") + T(380, 268, "every commit, no network, free", "sm", "middle") +
  T(380, 164, "Recorded real replies", "b", "middle") + T(380, 184, "every commit, free", "sm", "middle") +
  T(380, 98, "Live eval set", "b", "middle") + T(380, 118, "nightly, 10 to 30 cases", "sm", "middle") +
  T(20, 70, "few, slow, costs money", "sm") + T(20, 300, "many, fast, free", "sm")) }
});
